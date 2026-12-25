# AI Infra 网络与互联深度调研报告
### —— 面向算子 / 框架工程师的“可触摸”网络心智模型与 3D 交互沙盒设计依据

> 调研与核验日期：2026-12-25  
> 资料优先级：PCI-SIG、IBTA、IEEE、IETF、Linux 内核源码与 man-pages、NVIDIA 官方文档/白皮书、UALink/UEC 联盟现行规范与发布公告、SIGCOMM/NSDI 论文。  
> 数值约定：全文 `GB/s` 为十进制 $10^9$ B/s，`Gb/s` 为十进制 $10^9$ bit/s，两者相差 8 倍；`GT/s` 是每 lane 传输率，换算字节带宽务必区分编码与调制口径，且明确写“单向”还是“双向合计”。

---

## 0. 为什么懂算子和框架的人，仍会觉得网络很“虚”？

熟悉 CUDA kernel、算子融合、TensorRT-LLM 或 vLLM 的工程师通常对**显存层级、SM occupancy、tile、shared memory、L2 cache、计算强度（arithmetic intensity）**有肌肉记忆。但网络性能不好靠直觉估算，因为真正决定行为的四张图经常叠在一起却没人同时给你看：

1. **物理拓扑图**：谁和谁有真实链路？PCIe Switch 在哪里？NIC 挂在哪个 Root Port / NUMA 下？Leaf 和 Spine 之间几条上行？
2. **地址与权限图**：数据在 GPU HBM、Host DRAM、NIC BAR 还是远端注册的 MR？`lkey/rkey` 属于哪个 `PD`，`access_flags` 有没有开？
3. **队列与信用图**：每一跳的接收 buffer 有多少空间？是“发送前必须有信用”（IB Credit）还是“先收，涨到 XOFF 再叫停”（PFC）？出口队列什么时候开始涂 ECN？
4. **状态机与依赖汇合图**：QP 到 `RTR/RTS` 了吗？PSN 对上了吗？NCCL 的哪个 rank / chunk 还没到？后续 GEMM 在等哪一份分片？

由此引出两条最核心的心智转变：

- **网络时延/吞吐不是单纯“链路带宽”函数，而是 $\alpha$（启动/往返固定开销）+ 排队等待 + 序列化 + 协议/重传 + 同步汇合共同决定的。**
- **集合通信与并行训练里，决定速度的是最慢分片/最慢流（$\max$），不是平均值。** 一条链路降半速、8 条大象流随机哈希撞车、一条控制包被堵，都会让几千块 GPU 空转。

本游戏（Fabric Lab 3D）的设计目标就是把这四张图叠进一个**可拆解、可接线、可敲命令、可改配置、可抓包、可注入故障**的 3D 场景里，让你亲手制造因果，而不是背名词。

---

## 1. 全局分层地图：先把四张网、三种平面分开

### 1.1 AI 集群里的四张物理网络

在一套现代大模型集群里，“网络”通常同时指四张完全不同的网：

| 网络 | 典型介质与协议 | 作用域 | 承载流量 | 关键约束 |
|---|---|---|---|---|
| **Scale-up（纵向扩展 / 超节点内存域）** | NVLink + NVSwitch（或 NVLink-C2C、UALink、xGMI） | 单机 8 卡、单机架 72 卡（NVL72），特定方案更大 | TP 张量并行、EP 专家并行、机内 KV Cache 交换、NVSHMEM | 极高带宽（每 GPU 单向数百 GB/s 至 TB/s 级）、极低延迟、load/store/原子语义 |
| **Scale-out 计算后端网（Backend Fabric）** | InfiniBand（NDR 400G / XDR 800G）或 RoCEv2 以太网（400GbE / 800GbE） | 数十到数十万 GPU | DP/FSDP 梯度 AllReduce/RS/AG、PP 跨 stage P2P、跨节点 All-to-All | RDMA kernel bypass、GPUDirect、低抖动、拥塞控制与负载均衡 |
| **存储 / 前端业务网** | 以太网（RoCE / TCP）或 IB | 存储集群、数据加载、Checkpoint、推理请求入口 | 训练样本读取、Checkpoint 写入、推理请求 | 吞吐、多租户隔离、与计算网物理或逻辑隔离（避免 Checkpoint incast 冲击梯度同步） |
| **带外 / 带内管理网** | BMC 专用以太网（IPMI/Redfish）、SSH 管理网、IB SM 管理通道 | 所有节点与交换机 | 开关机、固件、温度/电源遥测、配置下发、IB 子网管理 | 可靠性、与业务大流量隔离 |

> **常见误区 1**：把 IB 交换机和 NVSwitch 画成一回事。  
> NVSwitch 承载 NVLink（GPU 内存语义域），外部 IB/RoCE 交换机承载机间网络（HCA/NIC 端口）；NIC 本身通过 **PCIe**（或特定平台的 PCIe P2P 变体）连接 GPU/CPU 子树，再经光模块/线缆连到外部 IB 或以太网交换机。标准 HGX H100 上**不存在**“服务器之间直接拉跨机 NVLink 线”，NVL72/GH200 等机架级域是专门的 NVLink Switch 系统。

### 1.2 控制面、数据面、同步依赖面

- **控制面（慢路径，进内核/管理进程）**：创建 PD/MR/CQ/QP、`ibv_modify_qp`、内存注册 pin 页、`opensm` 拓扑发现与下发 LFT、IP/BGP/ARP 路由收敛、NCCL communicator 初始化与拓扑搜索。
- **数据面（快路径，硬件 offload）**：稳态时 `ibv_post_send` 写 WQE、更新 Doorbell Record、写 UAR MMIO Doorbell（**kernel bypass，无系统调用**），随后由 NIC/HCA 硬件完成 DMA 读数、按 Path MTU 切包、BTH 封装、PSN/ACK/重传、拥塞限速；接收端 HCA 直接 DMA 写目标 MR 并写 CQE。
- **同步依赖面（决定训练步时间）**：NCCL collective 随 CUDA stream 异步提交，调用返回不等于完成。但后续 GEMM / Optimizer 需要归约结果，因此在数据依赖上形成**隐式同步汇合点**。文案说“Barrier”方便理解，但严谨说法是**数据依赖汇合（等最慢分片）**。

---

## 2. PCIe：一切机内 I/O 与 GDR 的地基

### 2.1 物理拓扑：点到点树，不是共享广播总线

```text
CPU Socket 0 (NUMA 0)                         CPU Socket 1 (NUMA 1)
 ├─ Root Complex (RC) / Host Bridge            ├─ Root Complex (RC)
 │   ├─ Root Port A (domain/hierarchy 根)       │   ├─ Root Port C
 │   │    └─ PCIe Switch USP                    │   │    └─ PCIe Switch USP
 │   │         ├─ DSP0 → GPU0 (Endpoint, Type 0)│   │         ├─ DSP0 → GPU4
 │   │         ├─ DSP1 → GPU1                   │   │         ├─ DSP1 → GPU5
 │   │         └─ DSP2 → NIC0 (mlx5_0)          │   │         └─ DSP2 → NIC2
 │   └─ Root Port B                             │   └─ Root Port D
 └──────────────── UPI / Infinity Fabric ───────┘  （CPU↔CPU SMP 互连，跨 NUMA）
```

不能画错的结构事实：

- **Root Complex（RC）** 内含一个或多个 **Root Port（RP）**。每个 Root Port 定义独立的 hierarchy domain；规范规定跨层级域（跨 RP）转发 P2P 是**可选、实现相关**的（Linux 内核 `p2pdma` 默认阻止未经 allow-list 验证的跨 Host Bridge P2P）。
- **PCIe Switch** 对配置软件呈现为 **“一个上游端口 USP + 一组虚拟 PCI-to-PCI Bridge + 多个下游端口 DSP”**，不是一颗芯片只有一个 Type 1 配置头。
- 术语方向：`Downstream` 是朝远离 CPU/RC 的方向；`Switch Downstream Port (DSP)` 指连向 GPU/NIC 的那个口本身。Endpoint（EP）自己的 PCIe 接口是它的上游端口。
- **Linux `lspci` BDF** 形如 `0000:17:00.0`（domain:bus:device.function）；64-bit BAR 会消耗两个连续 BAR 寄存器。MMIO/BAR 是 CPU 或第三方设备访问设备寄存器/显存窗口的机制。
- **PCIe Switch 不允许把一个 TLP 拆成更小的 TLP**，但 RC 在跨层级域转发 P2P 时规范允许拆包，增加头部开销。

### 2.2 三层协议与 Posted / Non-Posted / Completion

| 层 | 产物 | 职责 |
|---|---|---|
| Transaction Layer | **TLP**（请求/完成） | 地址/ID 路由、Tag 匹配、MPS/RCB 切片、6 类信用流控计数 |
| Data Link Layer | **DLLP**、Seq/LCRC | **逐跳（相邻两端口）**可靠传输、Replay Buffer、ACK/NAK、UpdateFC 信用通告 |
| Physical Layer | 编码块、Ordered Set | LTSSM 训练、lane striping、加扰、8b/10b / 128b/130b / PAM4+FLIT |

三类事务流控与完成行为（经典 VC0）：

| 类别 | 包含 | 是否带 payload | 事务层回程 | 信用消耗（Header 粒度 1 槽，Data 粒度 16B） |
|---|---|---|---|---|
| **Posted (P)** | Memory Write (`MWr`)、Message | 是 | **无事务层 Cpl**（Completer 不回复 Cpl） | `1 PH + ceil(P/16) PD` |
| **Non-Posted (NP)** | Memory Read (`MRd`)、IO/Cfg 写、AtomicOp | `MRd` **0B payload**（Length 字段声明要读多少！）；Atomic/IO/CfgWr 带数据 | 返回 `Cpl` 或 `CplD` | `MRd` **只耗 `1 NPH`（0 NPD！）**；Atomic 耗 NPH+NPD |
| **Completion (Cpl)** | `Cpl` / `CplD` | 成功读返回带数据 `CplD` | 按 **`Requester ID + Tag`**（ID 路由，不是地址路由！）匹配原请求 | `1 CPLH (+ ceil(P/16) CPLD)` |

关键细节（都很容易在网上二手资料里写错）：

- **Cpl/CplD 头是 3DW = 12B**（即使读的是 64-bit 地址空间；头里是 Requester ID 而不是 64-bit 地址）。32-bit 地址请求用 3DW（12B），64-bit 地址用 4DW（16B）；规范要求地址低于 4GB 必须用 32-bit 格式。Completion Header 中的 `Byte Count` 是**该请求剩余总字节数**，不是本 CplD 包的字节数。
- **三种“完成”必须分开看**：
  1. `Link-ACKed`：链路层 ACK DLLP 到了，只代表到**相邻下一跳**（本地 Replay Buffer 释放）；
  2. `FC-Credit-Returned`：下一跳 buffer 腾出，信用通过 `UpdateFC` 返回——规范原文明确警告**信用返回不代表事务完成或获得系统可见性**；
  3. `Completed / Visible`：收到完整 Cpl，或软件通过 flag/fence + memory scope 同步确认可见。**Posted `MWr` 本身没有 Cpl**，判断“先写数据后写 flag”靠 PCIe producer-consumer 排序规则（B1a/C1a：NP/Cpl 推动先前 Posted 写），而不是给 MWr 画一条回程 Cpl。反过来，为避免死锁，`Posted` 又允许越过 `Non-Posted`（规则 A3/A4），所以 PCIe 队列不是死板全局 FIFO。
- **6 类信用池逐链路、逐 VC 独立**：`PH/PD`、`NPH/NPD`、`CPLH/CPLD`。LCRC、成帧 Token、DLLP 本身**不占信用**。`MRd` 只占 NPH，因此“NPD 耗尽”不挡读请求，但“CPLD 耗尽”会挡住对方返回读数据。

### 2.3 线上字节开销：纠正最常见的“22/26B”错算

**Gen3 / Gen4 / Gen5（128b/130b）**：

- 规范原文：4 保留位 + 12-bit Sequence Number **已经封装进 4B STP Token**，线上不再单发 2B Seq，好的 TLP 后面也没有 `END` 符号。
- 数据块内字节数 = `4B(STP Token) + Prefix(0/4n) + H(12或16) + Payload P + ECRC(0或4) + 4B(LCRC)`，即固定非头非载荷开销是 **8B**，加 3DW 头共 **20B**、加 4DW 头共 **24B**（无 ECRC/Prefix 时）。
- 然后每 16B 数据加 2-bit Sync Header（编码效率 `128/130`）。注意 x16 宽链路上还有 Token lane 对齐产生的 `IDL` 槽位空隙，小包实际效率会更低。
- DLLP 在 Gen3–5 占 `2B SDP Token + 6B DLLP` = 8B 数据块字节。

**Gen6 / Gen7（PAM4 + FLIT Mode）完全不同**：

- 移除 Sync Header、每包 STP/SDP Framing Token、每 TLP 的 LCRC；改为固定 **256B FLIT**：
  - **236B** TLP 区（`236/256 = 92.1875%`）
  - **6B** DLP（内嵌 ACK/NAK 槽位与链路控制，不另发独立 DLLP 抢带宽）
  - **8B** CRC（64-bit，保护前 242B）
  - **6B** FEC（3-way interleaved 轻量前向纠错）
- **1 FLIT ≠ 1 TLP**：一个 TLP 可跨多个 FLIT，一个 FLIT 也可装多个 TLP（无包时填 NOP 才独占）。重传粒度是 **FLIT（Go-Back-N replay）**。链路一旦以 Flit Mode 训练起来，只要 LinkUp，即使降速也保持 Flit Mode。

### 2.4 Gen4 / Gen5 / Gen6 / Gen7 x16 带宽精确口径

| 代际 | 信令 | 调制/编码 | x16 单向 Raw GB/s | x16 单向编码后 / FLIT 前 GB/s | 官方宣传双向合计口径 | 典型理论载荷上界（无 Prefix/ECRC，不计 ACK/FC/SKP） |
|---|---|---|---|---|---|---|
| PCIe 4.0 | 16 GT/s/lane | NRZ, 128b/130b | **32.00** | **31.51**（×128/130） | 64 GB/s（四舍五入；精确编码后 63.02） | MWr 64b 头 MPS=256：约 **28.81 GB/s**；CplD RCB=64：约 **24.01 GB/s** |
| PCIe 5.0 | 32 GT/s/lane | NRZ, 128b/130b | **64.00** | **63.02** | 128 GB/s（精确编码后 126.03） | MWr 64b 头 MPS=256：约 **57.61 GB/s**；MPS=512：约 **60.19 GB/s**；CplD RCB=64：约 **48.01 GB/s** |
| PCIe 6.0 | 64 GT/s/lane（32 GBd PAM4） | PAM4 + FLIT + FEC | **128.00** | FLIT 物理即 128（其中 TLP 区 `128×236/256 = 118.0 GB/s`，还含 TLP 头） | 256 GB/s（双向 raw） | 需再扣 TLP 头与 NOP/重传；实际视 MPS/outstanding |
| PCIe 7.0（2025-06-11 正式规范发布） | 128 GT/s/lane | PAM4 + FLIT | **256.00** | 256.00（TLP 区比例同 FLIT） | **512 GB/s（双向 raw）** | 面向 AI/800G 网络等，生态逐步落地 |

> **PAM4 数学陷阱**：PCIe 6.0 的 `64 GT/s` 已经是每 lane 每秒 64 Giga-transfer（PAM4 每 UI 2 bit，符号率 32 GBd），所以 `64 × 16 / 8 = 128 GB/s` 单向 raw。**千万不要再把 64 GT/s 乘一次 2**，否则会错算成单向 256、双向 512。

**组包效率算例（Gen4/5）**：
$$C = R_{GT} \times \frac{128}{130} / 8 \times W,\qquad BW_{payload} = C \times \frac{P}{H + P + 8}$$
读方向常比写方向慢的原因一目了然：
1. `MRd` 请求本身 100% 是非载荷开销（正向链路要跑 `H+8` 字节的空包）；
2. 返回 `CplD` 受 **RCB** 切分：RC 的 RCB 常为 **64B**（64B 数据配 12B 头 + 8B 封装，效率仅 76.2%），EP 作为 Completer 的 RCB 为 **128B**；
3. **MPS 限制带数据 TLP（MWr/CplD），MRRS 限制 `MRd` 请求长度（不受 MPS 限！）**；一切 Memory 请求**不能跨 4KB 地址边界**；
4. **Little's Law**：可达读吞吐 $\le$ 最大在途字节数 / 端到端 RTT。Tag 数（默认非扩展 Tag 每 Function 32 个未完成 NP，开 Extended Tag 256 个）、Completer 接收信用与 RC 处理配额都会限制 outstanding。因此跨 Switch/RC/UPI 拉长 RTT 后，如果 outstanding 配额没跟上，读吞吐会明显下滑。

### 2.5 IOMMU、ACS、CPU 拷贝是三件完全不同的事

| 机制 | 本质 | 是否搬数据 | 对 P2P / GPUDirect 的影响 |
|---|---|---|---|
| **IOMMU**（VT-d / AMD-Vi / SMMU） | DMA 地址翻译（IOVA→PA）与权限隔离（IOTLB） | **不复制 payload** | 非 1:1 翻译时，CUDA/GDR 假设“各设备看到的物理地址一致”被打破。x86 裸金属 translated IOMMU 下 CUDA PCIe P2P 不受支持；GDR 官方要求 IOMMU 关闭或 `passthrough`（1:1）。VM 直通（VFIO）必须开 IOMMU，配 NIC **ATS**（Address Translation Services）恢复高效翻译 |
| **ACS**（Access Control Services） | 端口上的路由/隔离控制（Source Validation、P2P Request Redirect、Completion Redirect、Egress Control、Translation Blocking） | **不复制 payload，但会强制改路由或丢弃** | 开启 Switch DSP 的 `ACS P2P Request Redirect`（`ReqRedir+`）会把本可在 Switch 内部直转的 P2P **强制上行推到 RC**，形成 U 形绕路，挤爆 USP/RC 上联并降低对分带宽 |
| **CPU 数据拷贝 / Bounce Buffer / NCCL SHM** | 软件或 DMA 把 payload 搬进 Host DRAM 中转再搬出 | **真的多搬 1–2 次 payload** | 额外两次 PCIe 往返 + 主存带宽占用。`PHB` 流量“穿过 CPU”指的是穿 CPU SoC 的 Host Bridge / 内部 I/O fabric，**不是 CPU 核心用寄存器 memcpy** |

排障命令陷阱：
- `nvidia-smi topo -p2p` 显示 `OK` **不等于**裸金属 IOMMU 模式没问题，必须另查 `/proc/cmdline`（`iommu=`）与 `dmesg`。
- `lspci -vvv` 里只看 `ACSCtl: SrcValid+` 不够：决定 P2P 是否被强制上行的是 **`ReqRedir+`（bit 2）** 和 `CmpltRedir+`（bit 3），另有 `Upstream Forwarding`（bit 4）。
- 安全与性能的张力：不开 ACS 时设备可绕过 IOMMU 互访，**IOMMU group 变大、虚拟化隔离变差**。所以 VM 直通常要求“**开 ACS + 开 IOMMU + NIC 开 ATS**”，而不是粗暴装 `nvidia-acs-disable` 全清零。
- 现代特例：**Grace Blackwell + ConnectX-8 Data Direct**。官方指南中 CX8 的普通网络接口 `NET-PF`（如 `0000:03:00.0`）与执行 GPU P2P DMA 的 `Data Direct` 独立 PCIe function（如 `0009:03:00.0`）**位于不同 PCIe 树**，后者才与 Blackwell GPU（如 `0009:06:00.0`）同树走 Gen6 x16 P2P，以绕开 Grace 不支持 ATS 的限制；ACS 要按官方 `rdma_topo` / `config_acs` 按桥角色精细配置，不能一刀切清零。

### 2.6 GPUDirect P2P 与 GPUDirect RDMA 的精确路径

先澄清两个正交概念：
- **RDMA** 是网络传输层/verbs 远程内存访问语义（IB 原生、RoCE 跑在以太网上）。
- **GPUDirect RDMA（GDR）** 是机器内部 **NIC 通过 PCIe 直接 DMA 读写 GPU BAR1 显存**的能力，与跑的是 IB 还是 RoCE 无关（甚至非 RDMA 的 GPU 直发网络框架也能用 GDR）。**GDR 只省 payload 的主机 DRAM 中转，不等于 CPU 完全不参与控制**：默认 NCCL NET 传输里 CPU proxy 线程仍负责投 WR、敲 doorbell、poll CQ 并与 GPU kernel 同步。

**GDR 发送方向（NIC 从 GPU 读数据）**：
1. 准备（慢路径，可达毫秒级）：GPU `cudaMalloc` → 页 pin 住并映射到 GPU **BAR1** → `nvidia-peermem` 或现代内核 **DMA-BUF** 把 GPU 页的总线地址暴露给 NIC → NIC 建页表（MTT）与 QP/MR。生产库用 **Registration Cache + lazy unpin** 避免每次 pin/unpin 毫秒级开销。
2. 稳态数据流：
   `NIC` 作为 PCIe Requester 向 GPU BAR 发 **`MRd`（小请求，上行）** → GPU 作为 Completer 回 **`CplD`（带数据，下行到 NIC）** → NIC 按**网络 MTU**（如 IB 4096B）把读出的数据切成 IB/RoCE 包发出去。
   - 注意这里有**两次独立切片**：PCIe 侧受 MPS/RCB/4KB 边界约束，网络侧受 Path MTU 约束，两边包大小和数量**不同**！
   - 因为 NIC 读 GPU 走 Non-Posted `MRd→CplD`，受 outstanding / RTT 影响大，所以某些平台 **NIC 从 GPU 读的带宽明显低于往 GPU 写的带宽**。
   - 若队列在主机内存，NIC 还要先 PCIe DMA 读 WQE（BlueFlame 把小 WQE 随 MMIO doorbell 直接推给 NIC 可省这一步；`IBV_SEND_INLINE` 把 payload 内联进 WQE 可省 payload DMA gather）。

**GDR 接收方向（NIC 往 GPU 写数据）**：接收 NIC 把网络包重组后，用 **Posted `MWr`** 写到 GPU BAR1 → 无事务层 Cpl → 对 Send / Write-Imm 生成 RQ CQE。

**非 GDR（Staging）对比路径**：
`GPU_A HBM ─DMA→ Host DRAM_A ─DMA→ NIC_A ─网络→ NIC_B ─DMA→ Host DRAM_B ─DMA→ GPU_B HBM`。多了主机 DRAM 往返与额外 PCIe 穿越，跨 NUMA 放置错误时更糟。

**内存可见性红线（GPUDirect RDMA 官方文档 §3.7）**：第三方设备 PCIe 写到达 HBM，**不保证正在运行的 GPU kernel 立刻看到完整、有序的新数据**。并发 kernel 直接读 NIC 正在覆写的 buffer 属于 **data race**，可能读到部分新、部分旧的撕裂数据。正确做法是靠 flag/fence（如 NCCL LL/Simple 协议内部机制，或 CPU 同步后下发 CUDA stream/event）在 `system` scope 建立可见性。

`nvidia-smi topo -m` 代号速记（从近到远）：
`NV#`（NVLink 绑定，# 为绑定 NVLink 数）→ `PIX`（同一 PCIe Switch 下）→ `PXB`（经过多个 PCIe Switch，但不穿 Host Bridge）→ `PHB`（同一 PCIe Host Bridge 下）→ `NODE`（同一 NUMA 节点内跨 Host Bridge）→ `SYS`（跨 NUMA，穿 UPI/QPI/Infinity Fabric）。

---

## 3. NVLink、NVSwitch 与 Scale-up 开放标准

### 3.1 代际参数与最容易偷换的口径

| 代际 | 代表平台 | 单条 NVLink（单向 / 双向合计） | 每 GPU 最大链路数 | 每 GPU 总带宽（单向 / 双向合计） | 典型域规模 |
|---|---|---|---|---|---|
| NVLink 3 | A100 SXM | 25 / 50 GB/s（4 对差分线/向） | 12 | 300 / 600 GB/s | 本机 8 GPU（HGX A100） |
| **NVLink 4** | **H100 SXM（HGX/DGX）** | **25 / 50 GB/s**（减为 **2 对**差分线/向！） | **18** | **450 / 900 GB/s** | **典型本机 8 GPU**（4 颗 3代 NVSwitch，链路按 4/4/5/5 分布） |
| NVLink 4（H100 PCIe 卡） | PCIe 形态 + 可选桥 | 依桥配置 | — | 桥接最高 300 / 600 GB/s | 通常双卡桥；无桥纯 PCIe P2P 回落到 PCIe Gen5 x16 |
| **NVLink 5** | **B200 / B300（Blackwell）** | **50 / 100 GB/s** | **18**（每 GPU 对 2 颗板载 NVSwitch 各 9 条） | **900 / 1,800 GB/s** | HGX 单机 8；GB200 NVL72 机架 **72 GPU** |
| **NVLink 6（当前官方页口径，Preliminary）** | **Vera Rubin NVL72** | —（官网按 GPU 总带宽列出） | **36** | **1,500 / 3,000 GB/s（3 TB/s）** | **NVL72：72 GPU 全互联，整机架 216 TB/s 双向聚合** |

> **重要版本核验（截至 2026-12-25 实查官网）**：
> - NVIDIA NVLink 官网规格表现在写的是第六代 **3,000 GB/s（3 TB/s）/ GPU、36 条链路、NVL72 216 TB/s**，并明确标注 `Preliminary specifications; may be subject to change`。
> - 而 2026 年 1 月 CES 新闻稿等早期材料写的是 `3.6 TB/s`、`260 TB/s`。这不是简单的算术错误，而是**早期 preliminary 目标与后续更新规格并存**的真实案例——读硬件宣传务必看**页面更新时间、是否写 preliminary、单向还是双向、端口注入总和还是任意两点带宽**。
> - 同理，NVL72 宣传的整机架 `216 TB/s` 是 $72 \times 3\text{ TB/s} \approx 216\text{ TB/s}$ **全部 GPU 双向端口带宽加总**，不是任意两块 GPU 之间有 216 TB/s。

### 3.2 NVSwitch 与 NVLink 机制红线

- **NVSwitch 是 non-blocking crossbar，不是给每对 GPU 拉一根物理直连线**：两 GPU 通信物理路径是 `GPU_A NVLink → NVSwitch（交换芯片内部 crossbar）→ NVLink → GPU_B`。各 GPU 的多条 NVLink 分到不同交换芯片上，NCCL/驱动会把多条 stream/channel **条带化（striping）**分发到多个交换芯片。`4/5/5/4` 布线分配**不是**把 8 张卡隔成 4 个小簇。
- **NVLink 不是“没有包的裸内存”**：它有自己的包/FLIT 格式、CRC 校验、链路级 replay 重传与基于信用的流控（CBFC），但**不走 PCIe 的 TLP/DLLP/BDF/BAR 枚举体系**。
- **NVLink 域大小不是永远 8**：HGX H100 基板本身不能把两块 H100 基板直接用 NVLink 拼成 16 卡域；GH200 NVL256、GB200 NVL72 属于专门带外部 NVLink Switch 托盘的更大域。跨 OS 实例在同一物理 NVLink 域里做内存共享，需要 **IMEX** 与 fabric handle（NCCL `MNNVL` 要求配置好 IMEX 域）。
- **地址空间与一致性**：常规机内 NVLink 使用共享地址空间/GPU 物理地址路由；NVLink Network 引入独立网络地址空间与地址转换隔离各 GPU 地址空间。物理连线通≠任意指针可解引用（仍需 `cudaDeviceEnablePeerAccess` / IPC / VMM 映射），P2P 仍需 `thread_scope_system` 级同步，不是无条件强一致 SMP。
- **NVLink-C2C ≠ GPU-GPU NVSwitch**：Grace↔Hopper、Vera↔Rubin 的 CPU-GPU 一致性互连走 NVLink-C2C（硬件一致性、支持扩展一致性内存），不要和普通 PCIe 或 GPU 间 NVLink 混为一谈。

### 3.3 UALink 与开放 Scale-up（截至 2026-12）

- **UALink 200G 1.0**（2025-04-08 正式批准公开）：
  - 定位低延迟开放 scale-up，200G/lane（212.5 GT/s 信令），端口 x1/x2/x4，单端口可达 800 Gbps、每加速器可多端口，单 AI pod 支持**最多 1,024 个加速器**。
  - 协议分层含 **UPLI**（加速器间请求/响应：Read、Write、Atomic 等内存操作语义）；TL Flit 为 64B（16×4B sector，分上下两个 32B half-flit，压缩请求 8B / 非压缩 16B，官方示例有效效率 92.3% / 95.2%）；DL Flit 为 **640B**（3B flit header + 5B segment header + 628B payload + 4B CRC，效率 `628/640 = 98.125%`），支持 link-level replay 与 Tx pacing。
- **UALink 2.0 规范族**（官网 specification 页现行列出）：
  - `UALink Common 2.0`：引入 **In-Network Compute（网内计算）**与集中控制/管理平面（gNMI、YANG、SAI、Redfish）。
  - `Data Link / Physical Layers 2.0`：把 DL/PL 从 Common 规范拆出，便于物理层速率独立演进（另有 128G DL/PL、Chiplet、Manageability 1.0 等）。
- 其他机内/超节点互连：AMD Infinity Fabric / xGMI（MI300/MI325 平台）、以及 NVIDIA **NVLink Fusion**（向自研 ASIC/第三方 CPU 生态开放 NVLink 体系）。开放标准的价值在于多供应商互通与超节点规模，落地节奏取决于芯片与交换硬件量产。

---

## 4. RDMA Verbs：把“状态、权限、队列、完成”变成肌肉记忆

### 4.1 核心对象关系与生命周期

```text
ibv_open_device → Device Context (port_num 从 1 开始)
   ├─ PD (Protection Domain，隔离命名空间：QP/AH/MR/WQ/SRQ 只能同 PD 内协作)
   │    ├─ MR (addr/length/access, lkey 本地用 / rkey 交给远端, pin 页 + 页表给 HCA)
   │    ├─ QP (SQ + RQ, qp_num, RC/UC/UD, sq_sig_all；可关联 SRQ 替代自身 RQ)
   │    ├─ AH (地址向量：dlid/sl 或 GRH/dgid/sgid_index/hop_limit/traffic_class；UD 逐 WR 指定)
   │    └─ SRQ (可选，多 QP 共享接收队列，省预投最坏情况内存，但可能被突发抽空殃及所有 QP)
   └─ CQ (完成队列，多个 QP 的 SQ/RQ 可共享 CQ；绑定 comp_channel 可做事件通知)
```

- **销毁顺序必须逆创建依赖**：停业务 → 销毁 QP（及解绑组播） → 销毁 CQ / SRQ → `ibv_dereg_mr` → `ibv_dealloc_pd` → close device。QP 还引用 CQ 时销毁 CQ 会失败。
- **Pinning 与“零拷贝”**：MR 注册把页 pin 住防 swap 并把 VA→PA 页表交给 HCA，pin 太多会减少 OS 可分页内存；GPU 显存 pin 涉及 BAR 映射可达毫秒级，所以要缓存注册。“零拷贝”**不是字节不动**，而是 payload 不经过 CPU `memcpy` 与内核 socket buffer，由 HCA DMA 直接在用户预注册 MR（或映射的 GPU HBM）与网卡间搬运。
- **权限多重闸门（缺一不可）**：
  1. QP 处于允许该操作的合法状态；
  2. `INIT→RTR` 时 QP 的 `qp_access_flags` 开了对应 `REMOTE_*`；
  3. MR 注册 `access` 开了对应 `REMOTE_*`（**`REMOTE_WRITE` 或 `REMOTE_ATOMIC` 必须同时设 `LOCAL_WRITE`**；规范强制）；
  4. **Receive WQE 的 SGE 与 RDMA Read 的本地落点 SGE 也必须开 `LOCAL_WRITE`**（因为是本地 HCA 往这块内存 DMA 写！本地读权限默认总有，但“HCA 写入”需要 LOCAL_WRITE）；
  5. QP 与 MR 在**同一个 PD**；
  6. `rkey` 有效匹配、地址+长度在 MR 范围内。
  - 失败后果：rkey/PD/权限/范围问题通常触发 **Remote Access NAK** 并使发起方 QP 进 `ERR`；而 RQ 没预投接收缓冲是 **RNR NAK**（可重试），两者完全不是一回事！

### 4.2 WR → WQE → Doorbell → HCA → CQE/WC

1. 用户态填 `ibv_send_wr`（opcode、sg_list、remote_addr/rkey 或 imm_data、send_flags）并写入 SQ 环形队列对应的 **WQE**（教学简化为 1 WR = 1 队列项；真实 mlx5 复杂 WR 可占多个 64B WQEBB 槽位）。
2. 更新 Doorbell Record（DBR，主机内存中的 producer counter，先内存屏障保证 WQE 完整可见），把 WQE 所有权移交 HCA——移交后软件不能再改 WQE 或其数据缓冲，直到完成归还所有权。
3. 敲 **UAR（User Access Region）MMIO Doorbell**：用户态映射的 PCI BAR 页写寄存器，**无 syscall / kernel bypass**。不同进程映射不同 UAR 页做硬件隔离。RQ 侧通常以更新 DBR 移交所有权为主（不必每次 RQ 都敲 MMIO doorbell）。
4. HCA 硬件执行：读 WQE（BlueFlame 随 doorbell 推入可省 PCIe 读）→ 查 MTT/lkey（miss 要 DMA 读页表）→ 按 Path MTU 切包加 BTH/扩展头 → RC 层管 PSN/ACK/重传/限速 → PCIe DMA 读 payload（inline 免）→ 网络发出。
5. 完成：HCA 往 CQ ring 写 **CQE**；用户 `ibv_poll_cq` 取出呈现为 **WC（`ibv_wc`）**。错误 WC 中只有 `wr_id, status, qp_num, vendor_err` 保证有效（`opcode/byte_len/imm_data` 仅成功时有效；`src_qp` 只对 UD 有效）。

**`Inline` ≠ `Immediate`（高频混淆点）**：

| 特性 | `IBV_SEND_INLINE` | `imm_data`（Immediate Data） |
|---|---|---|
| 本质 | 把 payload **拷进 WQE** 一起交给网卡 | **32-bit（`__be32` 网络字节序）** 的带外小整数，走 **IMMDT (4B)** 头 |
| 写进接收数据 buffer 吗 | 否（它就是发送数据本身） | **不写进 MR 数据区**！只在接收端 `WC.imm_data` 交付（`wc_flags & IBV_WC_WITH_IMM`） |
| 本地好处 | 省一次 HCA 从源内存 PCIe DMA gather；**`lkey` 不检查**；`ibv_post_send` 返回后源 buffer 即可复用（不等 CQE） | 附带传一个槽位号/序号/标志（仅 4 字节） |
| 对端 RQ WQE | Send 系消耗；纯 Write 不消耗（inline 只改变本地取数方式） | 只有 **Send-Imm / Write-Imm** 才消耗接收 WQE 并产生接收端 CQE |

### 4.3 Opcode × QP 类型矩阵与五种操作语义（背下这张表）

| verbs 操作 | UD | UC | RC | 远端需预投 Recv？ | 消耗远端 RQ WQE | 远端 RQ CQE？ | 远端应用能收到通知吗 |
|---|:---:|:---:|:---:|---|---|---|---|
| **Send / Send with Imm** | ✅ | ✅ | ✅ | **必须** | **消耗** | ✅ (`IBV_WC_RECV`) | 能（poll/event 到 RQ CQE） |
| **RDMA Write**（纯写） | ❌ | ✅ | ✅ | **不需要** | **不消耗** | **❌ 无！** | **完全无 CQE/事件通知**，需应用层另行同步 |
| **RDMA Write with Imm** | ❌ | ✅ | ✅ | **必须**（否则 RNR） | **消耗** | ✅ (`IBV_WC_RECV_RDMA_WITH_IMM` + `imm_data`) | 能（经典的“写数据 + 按门铃通知”一体操作） |
| **RDMA Read** | ❌ | **❌** | ✅ | 不需要 | 不消耗 | ❌ 无（HCA 直接响应） | 远端无 CQE；**发起端收 SQ CQE**（读到的数据已写本地 SGE） |
| **Atomic FetchAdd / CmpSwap** | ❌ | **❌** | ✅ | 不需要 | 不消耗 | ❌ 无 | 远端无 CQE；返回**修改前原值**（8B）给发起端本地 SGE + SQ CQE |

补充细节：
- **纯 Write 的“本地 SQ CQE ≠ 远端应用已知”**：NVIDIA DOCA 明确警告，即使 Write-Imm 在发起端完成成功，也不能单凭它保证数据已完全写入远端目标地址；通知远端应用靠接收端 CQE 或应用协议同步。`sq_sig_all=0` 且 WR 未设 `IBV_SEND_SIGNALED` 时不单独产生 SQ CQE，但后续 signaled WR 的完成代表排在前面的 WR 也已完成。
- **RDMA Write 网络包扩展头顺序（极易写错）**：
  - `ONLY`（单包 `0x0A` / `0x0B`）：`BTH → RETH(16B) → [IMMDT(4B)] → Payload`（**RETH 在前，IMMDT 在后**！）
  - `FIRST`（`0x06`）：带 `RETH`；`MIDDLE`（`0x07`）与 `LAST`（`0x08`）：**不带 RETH**（responder 上下文自动累加 VA 偏移）；
  - **`LAST WITH IMMEDIATE`（`0x09`）不带 RETH，只带 `IMMDT(4B)`**！
- **Atomic 边界**：固定 8B（64-bit）且远端地址必须 **8B 对齐**；CAS 无论交换成功与否都返回原值 `old`（比较 `old == compare` 判断抢锁成败）。man 原文明确：**RDMA Atomic 只在“所有写都经由同一 RDMA 硬件”时原子，不与对端 CPU 普通 store 或其他 RDMA 硬件互斥**。
- **UD**：仅 Send/Send-Imm、**单包消息不能跨 MTU 切分**、无连接多对多（逐 WR 用 AH + `remote_qpn` + `remote_qkey`，DETH 8B）、支持组播（`ibv_attach_mcast` 只允许 UD QP）；UD 接收 buffer **前 40 字节保留给 GRH**，用户数据从偏移 40B 开始。

### 4.4 QP 状态机与建连握手（精确到必填字段）

| 转换 | RC 必填属性 | 进入后可做什么 |
|---|---|---|
| 新建 → `RESET` | `ibv_create_qp` 默认即 RESET | 仅可配置属性或销毁，不能收发 |
| `RESET → INIT` | `STATE, PKEY_INDEX, PORT, ACCESS_FLAGS`（UD 填 QKEY） | **可以 `ibv_post_recv` 投递接收缓冲**；不能主动发请求 |
| `INIT → RTR`（Ready To Receive） | `STATE, AV(ah_attr), PATH_MTU, DEST_QPN, RQ_PSN, MAX_DEST_RD_ATOMIC, MIN_RNR_TIMER` | **responder 就绪**：能收对端请求并回 ACK/Read Resp/Atomic Ack；本端 SQ 仍不发 |
| `RTR → RTS`（Ready To Send） | `STATE, SQ_PSN, MAX_RD_ATOMIC, RETRY_CNT, RNR_RETRY, TIMEOUT` | **双向就绪**：SQ 向外发请求，同时收响应 |

- **配对红线**：
  - A 的 `dest_qp_num` = **B 的 `qp_num`**；
  - A 的 `sq_psn` = **B 的 `rq_psn`**（本端发出第一个序号 = 对端期望收到的初始序号），反向同理；A 的 `sq_psn` 与 A 自己的 `rq_psn` 不必相等。PSN 线上是 24-bit。
- **超时与重试参数**：
  - ACK 超时基准 = `4.096 µs × 2^timeout`（例如 `timeout=14` ≈ **67.11 ms**，现代 NCCL 常用 `timeout=18` ≈ **1.07 s**）；
  - `retry_cnt`：超时无 ACK 重传次数（耗尽报 `IBV_WC_RETRY_EXC_ERR`）；
  - `rnr_retry`：收到 RNR NAK 后重试次数，**`7` 表示无限重试**（耗尽报 `IBV_WC_RNR_RETRY_EXC_ERR`）。
- **ERR 状态陷阱**：`IBV_QPS_ERR` 枚举值排在 `RTS/SQD/SQE` 之后（数值大于 RTS）！代码里**绝不能用 `if (state >= RTR)` 判断可收**，要用显式状态判断。QP 进 `ERR` 后队列未完成 WR 全部以 **`IBV_WC_WR_FLUSH_ERR`** 冲刷，恢复必须 **`ERR → RESET → INIT → RTR → RTS`**，不能直接 `ERR → RTS`。若重新注册了 MR，`rkey` 变了还需重换远端 `rkey`。
- `ibv_modify_qp` **原子修改**：属性或 mask 任一非法则全部不生效、状态不变。
- 手动 verbs 建连经典顺序（带外 TCP socket 传“名片”）：
  两端 `create_qp(RESET)` → `modify(INIT)` → `post_recv` → socket 互发 `(QPN, LID/GID/IP, 初始 PSN, MTU, SL, addr, rkey)` → 各自 `modify(RTR)` → 各自 `modify(RTS)` → 再 `sock_sync_data` 确保双方均 RTS 后才发业务数据（避免一方 RTS 对另一端还在 INIT 的包被丢弃/超时）。
  **RDMA-CM（`librdmacm`）** 自动处理地址/路由解析（IB 下向 SA 查 PathRecord，RoCE 下借 OS 路由/ARP）并自动推进 QP 状态机，RoCE 官方推荐用 RDMA-CM。

### 4.5 常见 WC 错误码对照

| WC status | 典型根因 | 走向 |
|---|---|---|
| `IBV_WC_LOC_PROT_ERR` | 本地 lkey 错、SGE 越界、Receive/Read 落点 SGE 未开 `LOCAL_WRITE` | 本地保护错，QP 可进 ERR |
| `IBV_WC_LOC_LEN_ERR` | 请求长度超 SGE / UD 超 MTU | 本地长度错 |
| `IBV_WC_REM_ACCESS_ERR` | rkey 无效、QP/MR 未开 `REMOTE_*`、跨 PD、写超 MR 范围 | 对端 NAK Remote Access（AETH `0x62`），发起端 SQ 报错并转 ERR |
| `IBV_WC_REM_INV_REQ_ERR` | 请求非法（消息超接收缓冲、类型不支持、Atomic 未对齐等） | AETH `0x61` Invalid Request |
| `IBV_WC_RNR_RETRY_EXC_ERR` | 对端 RQ/SRQ 空，RNR NAK（`0x20 | timer`）重试达上限（`rnr_retry`） | QP 转 ERR |
| `IBV_WC_RETRY_EXC_ERR` | 长时间收不到 ACK（丢包/对端未就绪），超时重传达 `retry_cnt` | QP 转 ERR |
| `IBV_WC_WR_FLUSH_ERR` | QP 已因别的原因进 ERR，队列里剩余未执行 WR 被批量冲刷 | 清理性错误（只有 `wr_id/status/qp_num/vendor_err` 可信） |

### 4.6 CQ Overrun 与 Polling / Event 的反直觉因果

- **忙轮询**：用户态死循环 `ibv_poll_cq`（看 CQE owner 位翻转，内存屏障，读走并推进 consumer counter），最低延迟但烧一个 CPU 核；每次 `ibv_poll_cq` 取出的 CQE 即从 CQ 移除，不会再次返回。
- **事件通知**：必须先 `ibv_req_notify_cq`（**一次性 arm**，发出一次事件后自动 disarm）再阻塞 `ibv_get_cq_event`；收到后 `ibv_ack_cq_events` → `ibv_poll_cq` 排空 CQE → **重新 `ibv_req_notify_cq` arm**。省 CPU 但延迟高。
- **CQ Overrun 最反直觉的地方**（NVIDIA PRM 原文）：CQ 写满后若再产生 CQE 且开启溢出检测，CQ 与关联 QP 进错误状态、报 `IBV_EVENT_CQ_ERR`。而 CQ 错误检测与 WQE 执行异步——**对端发起方可能已经收到 ACK、甚至拿到本地 SQ CQE 成功，而接收端应用却因 CQ 溢出没拿到正常完成、QP 进 ERR！**

### 4.7 内存可见性与 Relaxed Ordering

- `IBV_ACCESS_RELAXED_ORDERING`（或 UNORDERED）开启后，尾字节可能先于前面的数据落地：man 明确警告**“轮询 buffer 最后一个字节”不再保证前面数据已写好**，必须靠 completion 或显式协议保证。默认情况下也不能让并发 GPU kernel 无同步地轮询 NIC 正在写的 HBM（见 §2.6 data race）。

---

## 5. InfiniBand：子网管理、信用制与传输服务

### 5.1 地址、标识符与包格式

- **拓扑角色**：HCA（Host Channel Adapter，主机端；port 从 1 编号）、TCA（Target Channel Adapter，存储目标端）、Switch（**单一子网内按 LID 查 LFT 做二层交换**，通常 cut-through，历史型号端口延迟百 ns 量级）、Router（跨 **IB 子网**按 GRH 中 GID 路由：剥旧 LRH → 按 DGID 查路由并递减 Hop Limit → 封装新 LRH）。
- **子网（Subnet）**：共享 64-bit Subnet Prefix（默认 `fe80::/64`），正常初始化至少需要一个 **SM**。
- **线上字节布局**：`LRH(8B) | [GRH(40B，跨子网或需 GRH 时)] | BTH(12B) | [扩展头] | Payload | ICRC(4B,32-bit) | VCRC(2B,16-bit)`。
  - **VCRC 逐跳重算**（覆盖含可变字段的链路包，每跳交换机重算替换）；**ICRC 端到端不变**（只覆盖跨跳不变字段，防中间错误被逐跳重算“洗白”）。
  - Path MTU 枚举为 `256/512/1024/2048/4096`；verbs 层一条消息可达 GB 级（远小于 2GB 上限量级），由 HCA 自动分段重组。

| 标识符 | 位宽 | 分配者 | 作用域与易错点 |
|---|---|---|---|
| **GUID** | 64-bit | 厂商出厂（EUI-64） | 硬件/端口永久身份；不是子网内交换转发键 |
| **LID** | 16-bit | **SM 分配**（重配可变） | 仅本子网有效，LRH `SLID/DLID`；`0` 不分配给普通单播端口；`LMC>0` 可给单端口分 $2^{LMC}$ 个连续 LID 做多路径 |
| **GID** | 128-bit | 子网前缀(64b) + Interface ID(64b) 或映射 IP | GRH `SGID/DGID` 跨子网路由、SA PathRecord 查询；**LID 重分不会改变 GID** |
| **P_Key** | 16-bit | 分区配置（SM 写入端口表） | BTH 内逻辑分区隔离（**不是 VLAN tag**）；默认分区 `0x7fff`；不匹配丢弃并计 `bad_pkey_cntr`；RoCE 的 BTH 里也校验 P_Key！ |
| **QPN** | 24-bit | HCA 创建分配 | BTH `DestQP` 指定目的 QP；**QP0 = 子网管理 SMP，QP1 = 通用管理服务 GSI/SA**；组播 QPN `0xFFFFFF`；RoCEv2 收到 `DestQP=QP0` 须静默丢弃 |

### 5.2 SM / SMA / SA 与 QP0-VL15、QP1 的区别

- **SM（Subnet Manager）**：主动发现拓扑、初始化端口、分配 LID、算路由并下发 LFT 的控制大脑（可主备选举：SM Priority 0–15 高者优先，同级比 GUID）。
- **SMA（Subnet Management Agent）**：**每个 HCA 和每台交换机内嵌的代理**，接收执行 SM 发来的 SMP。
- **SA（Subnet Administrator）**：响应客户端**查询**的逻辑服务（通常与 Master SM 同部署）：PathRecord（返回 DLID/SL/Path MTU/Rate/Hop Limit/TClass 等填 AV 的参数）、GID/服务记录、多播组成员加入与组播转发树配置。

| 通道 | 承载 | QP | VL 与流控 |
|---|---|---|---|
| **SMP** | SM ↔ 各设备 SMA（拓扑发现、设 LID/LFT） | **QP0** | ** exclusively VL15**；最高优先级，**不受普通 VL 链路信用流控限制**（防数据面拥塞把管理面憋死，故限制在途 SMP 数） |
| **GMP** | 主机向 SA 查 PathRecord、加多播组 | **QP1**（GSI） | 普通数据 VL，**遵循正常链路信用流控** |

**SM 七步因果链**：主 SM 选举 → 通过 Directed Route / LID Route SMP 发现拓扑 → 初始化端口（Down→Init→Armed→Active）与子网前缀 → 分配 LID（默认尽量保留旧 LID；`opensm -r` 强重分可能打断业务）→ 分区 P_Key / QoS（**OpenSM `-Q` 默认关闭**）/ CCA（**`--congestion-control` 默认关闭**）参数 → 计算路由（`minhop` 默认，及 `updn`/`ftree`/`lash` 等，注意死锁自由约束）并下发 **LFT** → 周期 sweep（默认 **10s**）+ 事件重扫。OpenSM 默认事务超时 200ms、重试 3 次、**VL15 同时最多 4 个未完成的 SMP**。

> **关键认知：SM 短暂停顿 ≠ 立刻断网。** 数据面稳态转发靠**已写进交换机 ASIC 的 LFT** 和已建好的 QP 进行；SM 进程卡住时已有流继续跑，但新端口无法初始化、新链路没人分 LID、链路 flap 或 LID 变动后没人重算 LFT——问题在拓扑变化时爆发。这是本游戏专门设计的实验点。

### 5.3 SL 与 VL、LFT 转发

- 包在子网内同网段转发：`LRH.DLID → 查交换机 LFT → 出端口`（或 MLID 查组播表扇出）。**普通 IB 交换机不像以太网那样学习源 MAC 自学习**，而是按 SM 预计算的 LFT 转发。
- **SL（Service Level，4 bit，0–15）**：端到端 QoS 意图，**整个子网路径中 SL 保持不变**。
- **VL（Virtual Lane，LRH 字段，VL0–14 为数据 VL + VL15 管理）**：物理链路上**独立的缓冲队列与信用计数**，**VL 可逐跳改变**（出端口查 `SL2VL` 表，可依赖 SL、入端口、出端口）。
  - 最小硬件要求支持 **VL0 + VL15**（Mellanox 商用常见数据 VL 0–7）。
  - 作用：一条 VL 信用耗尽停发时，**其它 VL 若有信用仍可调度发送**，减少队头阻塞；同物理出端口多 VL 由 **VL Arbiter**（双优先级加权轮询，weight 以 64B 单元计）分配带宽。
  - 陷阱：多个 SL 映射进同一 VL（SL2VL 多对一）会共享缓冲与信用，若路由/映射不慎构成循环缓冲依赖（credit loop）仍可能死锁，所以 UPDN/LASH 等路由算法要保证死锁自由。

### 5.4 IB 信用流控 vs PFC：先拿票上车 vs 先挤上去再拉闸

- **IB 链路信用（发送前许可）**：
  - 发送方维护累计已发块数 `FCTBS`（Flow Control Total Blocks Sent）；接收方维护调整后累计接收块数 `ABR` 与可用缓冲，通告**绝对信用上限 `FCCL = ABR + Available Buffer Space`**。
  - 发送条件：`FCTBS + 待发包块数 ≤ FCCL`。单位为 **64B block**；FCP（Flow Control Packet）在相邻两端口间带内传递，不跨交换机转发。
  - **绝对上限抗丢包**：万一一张 FCP 丢了，下一张 FCP 带的仍是最新累计上限 `FCCL`，自动纠偏；如果是“增量加减 token”模型，丢一张 token 就永久漏额度假死（这也是做简化仿真时绝不能把 FCP 当普通可丢包的原因）。
  - 因此正常无硬件故障时 **IB 是 lossless fabric**（交换机不靠 tail-drop 做流控）。但**链路信用只防相邻一跳缓冲溢出，不消除全网拥塞**——多条流仍可合法持有各自下一跳的部分信用，把包堆在交换机内部形成长队和跨跳反压。
- **PFC（事后反压）**：先把包发给下游，下游入口队列涨到 XOFF 才向上游发 PAUSE 叫停；叫停生效前已在路上的包靠预留 **Headroom** 吸收（详见 §6）。

### 5.5 IB CCA（拥塞控制架构）：与 RoCE 信号完全不同

**不要把 IB CCA 和 RoCE 的 PFC/ECN 混用**：
- **IB 链路层信用**（FCP/FCCL）逐跳防溢出，与拥塞控制正交。
- **IB CCA**（OpenSM 中 `--congestion-control` 默认关闭、标注 EXPERIMENTAL，具体部署依实现与代际）三段式：
  1. **FECN（Forward ECN）**：交换机监测某 `(出端口, VL)` 队列超过 CCM 阈值（阈值档位 0–15），把转发包 **BTH 的 F 位（FECN）** 置 1；
  2. **BECN（Backward ECN）**：目的 HCA 收到 FECN 后，向源 HCA 回带 **B 位（BECN）** 的响应（RC 下可**捎带在正常 ACK 包上**，无需额外 CN 包）；
  3. **CCT / CCTI**：源 HCA 为被限速流维护 CCT 表索引 **CCTI**，每收到 BECN 索引增加 `CCTI_Increase`；CCT 每个表项定义**包间时延 IPD（Inter-Packet Delay）**，索引越大插入间隔越长、注入速率越低；定时器到期无持续压力则按 `CCTI_Decrease` 减小 CCTI，回到 `CCTI=0`（IPD=0 恢复线速）。
  - 对比 RoCEv2：RoCEv2 **忽略 BTH 的 F/B 位**，改用 **IP ECN + CNP + DCQCN**。游戏切制式时会同步切换信号与仪表盘。

### 5.6 RC / UC / UD 与 IB SHARP

| 服务 | 连接拓扑 | 可靠性/顺序 | 支持操作 | 大消息跨 MTU | 多播 |
|---|---|---|---|---|---|
| **RC** | 1 对 1 | 可靠有序（硬件 ACK/重传） | 全部 verbs（Write/Read/Atomic/Send） | 支持 | ❌ |
| **UC** | 1 对 1 | 不可靠（不重传） | Send 系 + Write 系（**无 Read/Atomic**） | 支持 | ❌ |
| **UD** | 无连接多对多 | 不可靠、不保证顺序（可能丢弃） | **仅 Send/Send-Imm** | **单包消息（≤ Path MTU）** | ✅（需先 SA join + `ibv_attach_mcast`） |

**IB SHARP（Scalable Hierarchical Aggregation and Reduction Protocol）**：
- 把归约计算从 GPU/CPU 卸载到 **IB 交换机 ASIC 内的聚合节点（Aggregation Nodes）**。组件包括运行在 UFM/管理侧的资源与拓扑管理 `sharp_am`（构建并预约 **Aggregation Trees**）与链接到应用的 `libsharp`（经 MPI/UCC 或 NCCL 插件/CollNet 接入）。
- 动画因果链：
  1. 上行 Reduce：每个叶子端点把自己的 `S` 发往父聚合交换机；父节点收齐其 `k` 个子分支数据后，在 ASIC 内逐元素规约成 **1 份** `S` 再向上一级发——**越靠近树根，外部链路传输份数越少**（数据在交换芯片内部消化掉多份）；
  2. 下行 Broadcast：根得到结果后沿树向下复制分发（interior nodes replicate received result to children），每个端点收 1 份 `S`。
- 流量账：Ring AllReduce 每端发送约 `2S`、接收约 `2S`（进出网络合计约 `4S`）；理想在网归约树每端**上行发 `S`、下行收 `S`**（进出约 `2S`），官方“减少一半传输数据”与此吻合，同时延迟跳数变成树的 `O(log N)` 层级、GPU SM 归约负担大降。
- 代际与边界：SHARPv1（EDR，偏 MPI 小消息）、SHARPv2（HDR，支持 AI 大消息，但**同一时刻单作业**）、SHARPv3（NDR Quantum-2，支持多租户/多作业）、SHARPv4（XDR Quantum-X800，扩展新集合/数据类型）。进 GPU HBM 仍依赖 GDR。**IB SHARP 仅在支持的 IB 交换机上，RoCE/以太网交换机没有 IB SHARP**（以太网阵营对应的是新 UEC 1.1 INC 或 Spectrum-X 遥测方案，后面区分讲）。

---

## 6. RoCE、PFC、ECN/DCQCN 与 Spectrum-X

### 6.1 RoCE v1 vs v2 逐字节封装

**RoCE v1（IBTA Annex A16）**：
```text
Ethernet(14B，带 VLAN 则 18B: TPID 0x8100 + PCP 3b + VID 12b + 内层 EtherType 0x8915)
  └─ EtherType = 0x8915
GRH (40B)                  ← 注意：v1 的 0x8915 后面紧跟 40B GRH，不是直接 BTH！
BTH (12B)
[RETH 16B / DETH 8B / ATMEth 28B / IMMDT 4B / AETH 4B ...]
Payload + Pad(0~3B 对齐) + ICRC(4B) + FCS(4B)
```
- 只在同一个 **L2 广播域/VLAN** 内跑：**没有 IP 头**，普通 IP 路由器不会路由 EtherType `0x8915`；受普通以太网 MTU 约束。
- 没有 IP TOS/ECN 字段，QoS 主要靠 VLAN **PCP**（`PCP = SL & 7`，**只有带 VLAN tag 的帧才携带 PCP**）。

**RoCE v2（IBTA Annex A17，Routable RoCE）**：
```text
Ethernet(14B，带 VLAN 则 18B)
  └─ EtherType = 0x0800 (IPv4) / 0x86DD (IPv6)
IPv4 Header (20B, IHL=5 禁 options)  或  IPv6 基本头 (40B)
  ├─ DS 字节 = DSCP(6b) + ECN(2b：ECT 初始 01/10，拥塞被交换机改 CE=11)
  ├─ Total Length = IP头20 + UDP头8 + BTH/扩展头/Payload/Pad + ICRC(4)（到并含 ICRC！）
  ├─ Flags = DF=1（禁止 IP 分片！必须由 HCA 事先按 Path MTU 切好）
  └─ TTL = AV.hop_limit，Protocol = 17 (0x11 UDP)
UDP Header (8B)
  ├─ Destination Port = 4791 (0x12B7，双向所有 RoCEv2 包 dport 都是 4791)
  ├─ Source Port = 流熵标识（同一有序 QP 序列应固定，供 ECMP 五元组哈希保序）
  ├─ Length = 8(UDP头) + ... + 4(ICRC)（同样含 ICRC）
  └─ Checksum = 0（规范建议置 0，端到端由 ICRC 保护）
BTH (12B)   ← 网线上下一个直接就是 BTH！没有 40B GRH！
[扩展头...] + Payload + Pad(0~3B) + ICRC(4B) + FCS(4B)
```

关键运维事实：
- **封装版本由 GID 表的 GID Type 决定**：同一块支持 v1/v2 的 HCA，在 `INIT→RTR` 用 `ah_attr.sgid_index` 选定 GID 表项，该项标 `RoCE v1` 还是 `RoCE v2 (UDP encapsulation)` 就决定 QP 封装。**`NCCL_IB_GID_INDEX` 指错（指到 v1 或 IPv6 link-local GID）是 RoCE 最经典排障坑之一**。
- IPv4 GID 形式 `::ffff:<IPv4>`；RoCE 上 `ibv_query_port` 的 `lid=0`，**没有 IB SM**，无 SM PathRecord 查询、无 RC APM 备用路径迁移；`SL 0–7` 直接映射以太网优先级 0–7（8–15 保留），`traffic_class` 决定 IP DSCP/ECN（`DSCP = traffic_class >> 2`）。例：NVIDIA 常见 `traffic_class=106`（`0x6A`），`106>>2 = 26` 即 DSCP 26，`26>>3 = priority 3`（Cumulus RoCE 默认数据优先级 3）。
- **ICRC 为什么不在 ECN 修改后出错**：ICRC 计算时用全 1 替换易变字段（IPv4 的 `TTL`、`Header Checksum`、`ToS(DSCP+ECN)`，IPv6 的 `Traffic Class`、`Flow Label`、`Hop Limit`，以及 `UDP Checksum`）。因此交换机把 ECN 改成 CE 并更新 IP 校验和，端到端 ICRC 依然匹配！

### 6.2 BTH OpCode 速查（经 Linux `ib_pack.h` / `rxe_opcode.c` 核对）

`OpCode = 传输基值 + 操作后缀`：RC 基值 `0x00`、UC `0x20`、UD `0x60`、CNP 空间 `0x80`。

| 值 | 含义 | 值 | 含义 |
|---|---|---|---|
| `0x00/0x01/0x02` | RC SEND FIRST / MIDDLE / LAST | `0x06/07/08` | RC WRITE FIRST / MIDDLE / LAST |
| `0x03` | RC SEND LAST WITH IMM（+IMMDT 4B） | `0x09` | RC WRITE LAST WITH IMM（**仅 +IMMDT 4B，无 RETH**） |
| `0x04` / `0x05` | RC SEND ONLY / ONLY WITH IMM | `0x0A` / `0x0B` | RC WRITE ONLY / ONLY WITH IMM（`RETH → IMMDT`） |
| `0x0C` | RC READ REQUEST（BTH+RETH 16B，无 payload） | `0x0D..0x10` | READ RESPONSE FIRST / MIDDLE / LAST / ONLY（FIRST/LAST/ONLY 带 AETH 4B） |
| `0x11` | RC ACKNOWLEDGE（BTH 12B + AETH 4B） | `0x12` | ATOMIC ACK（BTH + AETH + ATMACK 8B，**AETH 在前**） |
| `0x13` / `0x14` | CMP & SWAP / FETCH & ADD（BTH + ATMEth 28B） | `0x2A` | UC RDMA WRITE ONLY（`0x20+0x0A`，不是网上误传的 `0x44`） |
| `0x64` / `0x65` | UD SEND ONLY / ONLY WITH IMM（DETH 8B，后者再加 IMMDT 4B） | `0x65`（不是 `0x68`！） | `0x60 + 0x05` |
| `0x81` | **RoCEv2 CNP**（BTH 12B + 16B Reserved 全 0） | AETH syndrome | `0x00` ACK / `0x20` RNR NAK / `0x60` PSN Seq Err / `0x61` Invalid Req / `0x62` Remote Access Err |

### 6.3 PFC（IEEE 802.1Qbb）：精确帧格式、Headroom 与为什么它不是拥塞控制

**PFC PAUSE 帧**（L2 MAC Control，64B 含 FCS、不含前导码/IFG；带 VLAN 则 68B）：
```text
DMAC 6B = 01:80:C2:00:00:01 (保留 MAC Control 组播地址，任何 Bridge 都不转发，只在相邻两端口终止！)
SMAC 6B
EtherType = 0x8808 (MAC Control)
Opcode = 0x0101 (PFC；传统 802.3x 全链路 PAUSE 是 0x0001)
priority_enable_vector = 2B (低 8 位 bit e[0]..e[7] 对应 priority 0..7)
time[0..7] = 16B (8 个 16-bit quanta)
Pad 26B + FCS 4B
```
- **1 pause quanta = 发送 512 bit 的时间（不是 512 字节！）**：10G 下 51.2ns，100G 下 5.12ns，**400G 下 1 quanta = 1.28ns**，65535 quanta ≈ 83.88µs。`time=0` 立即解除该优先级暂停。
- **Link Pause（802.3x 全链路暂停）与 PFC 在同一端口互斥**：PFC 只停指定 priority，其它优先级（如 CNP、管理、普通 TCP）仍可走。
- **XOFF / XON / Headroom**：
  - PFC 依据**入口（ingress）缓冲按端口+优先级（PG）占用**触发 XOFF（不是只看某一个出口队列长度）。
  - 发出 PAUSE 到上游真正停止发包之间存在时间差（本端计算与发送决策 + PFC 帧排队等前序大包发完 + 链路往返传播 + 上游解码与发完当前最大帧），这段窗口内到达的包必须由预留的 **Headroom** 装下：`Headroom ≥ 链路速率 × 有效停止往返延迟`。线缆长度参数填小了会少留 Headroom → 停之前先溢出丢包；填太大浪费 buffer 提前触发 PFC。
  - 队列降到 **XON**（低于 XOFF 形成迟滞，防抖）发 `time=0` 恢复。

**为什么 PFC 是流量控制（Flow Control），不是拥塞控制（Congestion Control）？**
1. **粒度粗**：作用在逐跳端口+优先级上，完全不区分流（一个优先级混着几十条源/目的不同的流），更不会按公平份额分配速率。
2. **目标只是不溢出**：它不在乎队列积多深、排队延迟多大（只要没撑爆）。
3. **逐跳接力反压，扩散而非治本**：PFC 帧本身不跨桥转发，但上游被 Pause 后自己入口缓冲也会涨，涨到自己的 XOFF 再向它的上游发新的 PAUSE——像接力一样向上游蔓延，最后传到主机 NIC。
4. **由此产生三种经典病理**（要严格区分）：
   - **Head-of-Line Blocking（队头阻塞）与 Victim Flow**：某目的出口堵死，同优先级 FIFO/共享缓冲里排在后面、本来要去**不堵出口**的流也被挡住；上游端口按优先级被暂停时，走该端口其它优先级的流量若映射到同队列（混 PFC 与非 PFC 优先级进同队列是标准明确不推荐做法）也会受牵连，产生“受害者流（victim flow）”与不公平。
   - **PFC Storm（暂停风暴）**：异常节点/慢接收端持续狂发 PFC PAUSE，使大面积网络反复停摆、吞吐崩塌；工业交换机用 **PFC Watchdog（看门狗）** 检测长时间持续 Pause，采取断链隔离等“受控丢包”自救——这不是纯软件 bug，而是防死机制的真实行为。
   - **PFC Deadlock（死锁）**：拓扑与流量形成**循环缓冲依赖（CBD，Circular Buffer Dependency）**，各节点都在等对方释放缓冲，谁都发不出 PAUSE 解除或数据。**CBD 是死锁的必要非充分条件**（还需要路由与 VL/PG 映射让循环实际占满互等）。即便修好路由或停掉源头，已经互等的缓冲链不一定自动解开（需 Watchdog/断链重置）。

**与 IB 信用制的本质对比一句话**：IB 是“**没拿到对方空闲 buffer 许可就不发**”（发送前额度约束）；PFC 是“**先收，快撑爆再叫上游停**”（事后暂停，靠 Headroom 吸收在途包）。

### 6.4 ECN、RoCEv2 CNP 与断环排障三计数器

**RFC 3168 IP ECN 2-bit 编码**：`00 Not-ECT`、`01 ECT(1)`、`10 ECT(0)`、`11 CE`。交换机只在队列出现早期/持续拥塞且包支持 ECT 时把 `ECT` 改为 `CE(11)` **替代丢包**（**队列真满了照样 tail-drop，ECN 不是绝对不丢包保证**）；已被标 CE 的包后续跳保持 CE。

RoCEv2 没有 TCP 头的 ECE/CWR，所以定义了独立的 **CNP（Congestion Notification Packet）**，三角色全在 **NIC 硬件**里实现：
- **CP（Congestion Point）**：发生拥塞的**交换机出口队列**，按 ECN 阈值把数据包 IP ECN 改为 CE；
- **NP（Notification Point）**：**接收端 HCA**，收到 `ECN=11` 的有效 RoCEv2 包后向数据源回送 CNP（规范允许对同 QP 多个 CE 包合批发一个 CNP 防反馈风暴）；
- **RP（Reaction Point）**：**发送端 HCA**，收到 CNP 后对该 QP 降注入速率；间隔可配置时间/字节无新 CNP 则逐步恢复速率。

**CNP 精确报文格式**（IBTA A17 Figure 6）：
```text
Ethernet(14B) + IPv4(20B，常配 DSCP 48，IPv4 Total Length = 60B) 或 IPv6(40B，Payload Length = 40B)
UDP(8B，dport = 4791，UDP Length = 40B = 8 + 12 + 16 + 4，Checksum 0)
BTH(12B)：OpCode = 0x81，DestQP = 要限速的那条发起侧本地 QP（源端需控制的 QPN），PSN = 0，P_Key 与原包一致
Reserved = 16B 全 0
ICRC(4B) + FCS(4B)
→ 不带 VLAN 的 IPv4 线帧总长 = 14 + 20 + 8 + 12 + 16 + 4 + 4 = 78B（payloadBytes = 0）
```

**CNP 必须走高优先级，不被 PFC 卡住**：Cumulus 常见默认 CNP 映射 `PCP/prio 6、DSCP 48 → switch-prio 6 → TC 6`（严格优先级调度，**PFC 只对 priority 3 开，不对 priority 6 开**）；NIC 侧常见 `cnp_dscp=48`、`cnp_802p_prio=6`。CNP 发送最小间隔 `min_time_between_cnps` 论文 2015 为 50µs，现代 ConnectX 固件实测默认常为 **4µs**（默认值随固件版本变化，不要写死唯一值）。

**真实硬件排障三计数器（游戏终端 `show ecn` 内置同款逻辑）**：
1. `np_ecn_marked_roce_packets`（NP 收到带 CE 的包数）：若它**不涨** → 交换机上没标 CE（ECN 没开或阈值没触发）或包根本没到；
2. `np_cnp_sent`（NP 发出的 CNP 数）：若第 1 个涨而它**不涨** → NP 生成开关没开（`roce_np/enable`）；
3. `rp_cnp_handled`（RP 实际用于降速处理的 CNP 数）：若第 2 个涨而它**不涨** → CNP 在回程被堵/丢（没走 prio 6 高优先级，被 PFC 暂停在大象流后面！）、或 RP 未开启。另有 `rp_cnp_ignored`。

### 6.5 DCQCN（SIGCOMM 2015）端到端闭环与参数纠偏

**一句话闭环**：交换机出口队列先把 CE 涂在数据包上（CP）→ 接收端网卡不丢这个包、用品红 CNP 走优先通道反射回发送端网卡（NP）→ 发送端网卡按 QP 的 `α` 降速，并按 timer/byte counter 逐步恢复（RP）。PFC 退居**防溢出的最后兜底安全网**。

三个角色的精确算法：
1. **CP（RED-ECN 标记概率）**：队列 `q ≤ Kmin` 概率 0；`Kmin < q ≤ Kmax` 线性斜坡 `p(q) = (q-Kmin)/(Kmax-Kmin) × Pmax`；`q > Kmax` 概率 `Pmax`。
2. **NP（限频发 CNP）**：首次收到 CE 立即发一个 CNP 并启动 `N` 微秒计时器；窗口内再见 CE 只记标志；计时器到期时仅当窗口内见过 CE 才补发一个 CNP。因此**每流最多每 N 微秒 1 个 CNP**，无拥塞时零 CNP。
3. **RP（限速与 α、恢复）**：
   - 收到 CNP：`RT = RC`（记目标速率）；`RC = max(Rmin, RC × (1 - α/2))`；重置恢复计时器与字节计数。
   - `α` 平滑：周期 `K`（必须 `K > N`）内见过反馈按 `α = (1-g)α + g·F`，无反馈衰减 `α = (1-g)α`。
   - 恢复由 Timer（周期 `T`）与 ByteCounter（每 `B` 字节）**双驱动**（谁先到都推进，`max(T_count, BC_count)`），防止低速时按字节攒太慢：
     - 前 `F` 次 **Fast Recovery**：`RC = (RC + RT)/2`（5 次快速逼近原目标）；
     - **Additive Increase**：`RT = RT + RAI`，`RC = (RC + RT)/2`（`RAI = 40 Mbps`）；
     - 久未拥塞还有 **Hyper Increase** 超加性拉升。
   - **无慢启动（No Slow Start）**：DCQCN 流一启动就**以线速起跑**！这就是第一个反馈往返窗口内突发可能撑爆 buffer、仍然需要 PFC 兜底的根本原因。

**论文数据中心最终部署参数（Figure 14） vs 网传错误**：

| 参数 | 论文最终值（40G 环境） | 纠偏提醒 |
|---|---|---|
| `N`（CNP 最小间隔） | **50 µs** | 现代固件常见默认 4µs（不同版本不同） |
| `K`（α 更新）/ Timer `T` | **55 µs** / **55 µs** | K 要略大于 N，防两次 CNP 之间误衰减 |
| ByteCounter `B` | **10 MB** | 故意设大，避免字节计数主导不公平 |
| `Kmin` / `Kmax` | **5 KB / 200 KB** | 出口队列标记阈值，追求浅队列低延迟 |
| `Pmax` | **1%（0.01）** | **不是 100%！** 小 RED 概率按比例给流反馈，收敛更公平 |
| `g`（α 增益） | **`1/256`** | **纠正最常误传**：`g=1/16` 在论文里只是照搬 QCN/DCTCP 的初始 strawman 对照组，会导致两流不收敛！ |
| `F` / `RAI` | **5 次** / **40 Mbps** | Fast Recovery 步数与加性增速步长 |

**为什么 ECN 阈值必须在 PFC 之前触发（以及入口/出口位置差异）**：
- ECN 看的是**出口队列（egress）**，PFC 看的是**入口 PG（ingress）**，二者测量位置不同，但物理目标一致：必须在缓冲涨到 PFC 一刀切停整个优先级之前，让 ECN→CNP→RP 闭环把源端注入速率调下来。
- NVIDIA 工程师给出的经验顺序是 **`Kmin < Kmax < Xon < Xoff`**（概念上 ECN 先于 PFC 工作）。DCQCN 论文 §4 还指出最坏多出口扇出下纯静态小阈值难同时满足，因此实际交换机常用**动态共享缓冲阈值**（随当前空闲缓冲余量动态伸缩 PFC 阈值）。

### 6.6 Lossless vs Lossy：不是“一个用 PFC、一个用 ECN”二选一

| 维度 | Lossless RoCE（经典生产基线） | Lossy / Resilient RoCE |
|---|---|---|
| PFC | RoCE 优先级（如 prio 3）开 PFC + 足够 Headroom | **关闭** RoCE 优先级的 PFC（其它管理/普通队列自管） |
| ECN / CC | **仍然开启 ECN + 拥塞控制**（DCQCN 或厂商方案） | **也开启 ECN**（Cumulus lossy 模式同样配置 ECN），靠 CC 与传输层重传韧性 |
| 微突发超出反馈能力时 | 先 PFC 顶住上游（正常 0 丢包），代价是潜在 HoL/反压扩散/storm/deadlock 风险 | buffer 满后丢包，靠 RC PSN NAK / GBN 或选择性重传恢复；**无 PFC 风暴与死锁** |
| 普通 TCP 共存 | 放独立不开 PFC 的优先级（避免殃及 TCP） | 可按 ETS 权重共享但注意不同 CC 公平性 |
| 稳态目标 | ECN/CC 主调使队列浅，**PFC PAUSE 计数稳态应接近 0**（只在突发起跑瞬间短暂兜底） | 极低丢包与低尾延迟 |

> **一个重要的“反单一结论”平衡（体现调研交叉核对）**：经典 DCQCN 论文与 Cumulus 参考方案主张“PFC 兜底 + DCQCN 主调”；但 **Meta SIGCOMM 2024 生产实践**在自研接收端驱动（receiver-driven CTS）+ 深缓冲交换机（CTSW，VOQ 空载 RTT 可达 ~22µs）的特定架构下，发现把 DCQCN 默认 ECN 阈值调得很紧反而让 AllReduce 变差，因此他们长期跑在 **PFC + 较宽松 ECN + 集合库接收端准入（CTS 限速）** 的组合上（同时强调 CTS 小包给高 QoS 优先级后，发送方等 CTS 的 **P90 延迟从 43µs 降到 4µs**）。这两者不矛盾：它们说明了**传输准入机制、交换缓冲架构、RTT 与端侧协议是协同设计的**，不能把某个特定集群的最优参数当全行业唯一答案。

### 6.7 Spectrum-X 与传统以太网 RoCE 的差异

- 硬件组合：Spectrum 系列以太网交换 ASIC（如 Spectrum-4 51.2T，51.2Tb/s 交换容量、64×800G 或 128×400G、全共享缓冲）+ BlueField / ConnectX SuperNIC（如 BlueField-3 或 CX-8 SuperNIC，硬件卸载 RoCE、遥测、重排）。
- 关键能力（厂商官方口径，数值为其特定条件数据）：
  - **自适应路由（AR）**：交换机基于实时拥塞做细粒度（逐包/细粒度）分散流量绕开碰撞热点，SuperNIC 硬件重排（**DDP，Direct Data Placement**）把乱序到达的数据按正确顺序直接写入主机/GPU buffer，应用无感——解决传统 RoCE 逐包喷洒怕 GBN 的痛点。
  - **遥测拥塞控制与性能隔离（Noise Isolation）**：交换机把实时拥塞遥测信息反馈给 SuperNIC，由端侧控制注入速率。NVIDIA 官方架构文档特别强调：**RoCE Adaptive Routing 解决不了多对一 incast（终点最后一跳没法绕路）**，必须由端到端 congestion control / metering 分配速率，避免“邻居吵闹租户（noisy neighbor）”拖垮别人。

### 6.8 官方 perftest README 核对：真机压测命令与高频误区

对照 `linux-rdma/perftest` 官方 README（现行版本，含 25.07+ 自动 CUDA 检测与 26.x 数据校验说明）核实：

- **`--use_cuda=<gpu index>` 是选择第几块 GPU 显存，不是“0 表示关闭”**：`--use_cuda=0` 表示选 CUDA device 0（官方输出日志为 `Picking device No. 0 ... creating CUDA Ctx ... cuMemAlloc()`）；也支持 `--use_cuda_bus_id=<BDF>`。**不加 `--use_cuda` 时默认使用主机内存（Host DRAM）缓冲**；DMA-BUF 方式加 `--use_cuda_dmabuf`（要求 CUDA ≥11.7、开源内核模块 ≥515）。对比“主机内存 vs GPU 显存”时，真机做法是**去掉 `--use_cuda`**，不要把 `=0` 当布尔假值。游戏内仿真 CLI 完全按此官方语义实现，并额外提供沙盒专用 `--no-gdr` 参数用于显式模拟“想用 GPU 缓冲但 GDR 失效回退 DRAM bounce”的对照。
- **ib_write_bw 的 GDR 内存 vs RoCE/IB verbs 本身**：perftest 不带 `--use_cuda` 跑的就是主机 MR 上的 RDMA Write——它依然是 RDMA，只是 payload 在主机内存而非 GPU 显存（和本报告 GDR 对比表对应）。
- **测试前必须满足的前提**：README 明确强调 IB 网络上跑 benchmark 前**必须先有 Subnet Manager（SM）运行**（交换机内置或某台主机上 OpenSM）。客户端和服务器两端参数要一致（`The SAME OPTIONS must be passed to both server and client`）。
- **纯 RDMA Write 延迟测试的测量方式**：官方 README 写明纯 WRITE 延迟基准**需要 CPU 轮询目的端缓冲区**（因为纯 Write 对端无 CQE！），`ib_write_lat` 用 `--write_with_imm` 可改用 Write with Immediate。这也是“纯 Write 对端无通知”的最直接实证。
- **延迟报表口径**：perftest 延迟基准测的是往返时间但**默认报表输出一半作为单向延迟**（README：measure round-trip time but report half of that as one-way）——所以报表延迟与链路 RTT 比较时先确认口径，且非对称路径下除以 2 只是近似。
- **常用参数真名**：`-d <ib-dev>`、`-i <port>`、`-c RC/UC/UD`、`-m <MTU>`、`-n <iters>`（默认 1000）、`-D <sec>`（按时长测）、`-q <QP数>`（默认 1）、`-x / --gid-index`（指定 GID index，RoCE 务必核对 v2 项）、`-I / --inline_size`、`-r / --rx-depth`、`-u / --qp-timeout`（默认 14）、`-b`（双向）、`-R`（RDMA-CM 建连）、`--report_gbits`（**不加该参数时带宽报表常见列单位是 `MB/sec`，换算 GB/s 或 Gb/s 要看清表头！**）。`algbw/busbw` 是 **nccl-tests** 报表的列，perftest 原生报表不打印这两个名字。
- **GDR `Couldn't allocate MR` 排查技巧（README Known Issues #8）**：GDR 注册 MR 失败（如 Scatter to CQE 写进非兼容内存）可试 `MLX5_SCATTER_TO_CQE=0` 环境变量关闭 Scatter-to-CQE；同时检查 `nvidia-peermem` 或 DMA-BUF 内核支持、IOMMU 1:1、IOMMU group/ACS 配置。
- **2025–2026 新特性（README 实载）**：
  - perftest **25.07** 起构建系统自动检测 `cuda.h`（更早版本才需手动 `CUDA_H_PATH`）。
  - **`--data_validation` 在线数据校验**：支持 Host 与 `--use_cuda` GPU 内存（CUDA 插件 `libperftest_kernels.so` 自动检测加载），运行时校验 payload，区分 `errors`（真正数据损坏）、`races`（checker 与写入时序造成的临时不一致）与 `skips/retries`；注意它**只能配 RC + 带宽测试**且要求 `tx_depth ≥ 32`（`-t`）两端一致，同时**不能与 `-a`（全尺寸）、`--use-null-mr`、双端 post list 等组合**。

---

## 7. 集群拓扑：Clos、收敛比、Rail-optimized 与替代拓扑

### 7.1 Clos / Fat-tree 规模与收敛比口径

- 两层 **folded-Clos / spine-leaf**（文献常与 Fat-tree 同义使用；严格三层 Fat-tree 对应 Al-Fares 模型）：
  - 若 leaf 固定端口基数 `r`，下行 `D`、上行 `U` 且 `D+U ≤ r`，全二分要求 `L ≤ r`、`S ≤ U`，最大端点数 `N = L·D ≤ r·D`；非阻塞 `D=U=r/2, L=r, S=r/2` 时 **`N_max = r²/2`**（`r=64` 时 `N=2048` 端点，64 leaf + 32 spine = 96 台交换机）。
  - Al-Fares `k` 叉三层 Fat-tree（偶数 `k`）：`k` 个 pod，每 pod `k/2` edge + `k/2` agg，core 数 `(k/2)² = k²/4`，总端点 **`N = k³/4`**（`k=64` → 65,536 端点）。
- **收敛比（Oversubscription Ratio）方向写法的坑**：
  - 本文与游戏统一记 `OSR = 下行容量 / 上行容量`（`2:1` = 下行是上行 2 倍，上行只有下行 50%），按带宽算 `k = (ΣD·b_down) / (ΣU·b_up)` 而不只是根数（例如 400G 拆两条 200G 时按实际带宽）。
  - 文献里 Meta RoCE 论文把“上行富余 2×”写成 `1:2 under-subscribed`，Llama 3 论文里出现 `1:7` 且句内未注明分子方向——所以**游戏里内部只存数值比值，UI 同时写出“下行:上行”文字解释**，绝不只放一个 `1:7` 字符串。
- **对分带宽（Bisection Bandwidth）**：任取把端点均分两等份的切面，最小割容量（按方向求和）是对分带宽；**必须区分单向 vs 双向合计**（全双工下双向合计是单向的 2 倍）。同时单流/少数流还可能受多径哈希不均限制，达不到理论 min-cut。

### 7.2 Rail-optimized、Multi-plane、Rail-only 与替代拓扑

- **Rail（轨道）**：一台 8 卡服务器里 GPU `i` 对应的那张 NIC 属于第 `i` 轨（rail `i`）。
- **Rail-optimized**：把**不同服务器中相同序号的 GPU/NIC（同 rail）**优先接入同一个轨内 leaf（或同轨 leaf 组）——这样 DP 梯度同步等同轨跨机 Ring 的大流量只需经过 **1 个 leaf 跳**（不必跨 spine），而跨轨流量留给机内 NVLink 或少量 spine。
- **Multi-plane（多平面）**：文献中有三种用法，游戏里要分开属性理解：
  1. 多 NIC / 多端口连接多张并行物理平面网（每 GPU 接多张平面卡）；
  2. 交换网络拆成多个独立 plane（单平面故障不瘫痪全网，如 B300 twin-planar 双平面各 400G）；
  3. 拓扑平面化拆分（控制/转发域分平面）。
- **Rail-only（纯轨道、无 Spine，MIT CSAIL + Meta 研究）**：去掉跨轨 spine 层，只保留轨内交换网；**网络层跨轨对分带宽为 0**，跨轨流量必须靠**机内 NVLink 中转（NCCL PXN / 集合库映射）**换到对应轨的 NIC 再走轨内网络。
  - 优势：省掉大量 spine 交换机和跨轨光模块，成本最低一档；适合流量高度轨对齐的 LLM（TP 锁在 NVLink 域，DP/PP 按 rail 对齐）。
  - 代价：跨轨多一次机内中转（论文给出约 4%–11% 量级开销区间）；对**非轨对齐混合并行、MoE All-to-All、多租户碎片作业打包和单卡故障替补**不友好。MoE EP 的随机专家跨轨 All-to-All 在纯轨网络上会集中吃机内中转带宽税。

| 维度 | Rail-optimized Clos | 纯 Rail-only | Dragonfly / Dragonfly+ | 3D Torus |
|---|---|---|---|---|
| 结构 | 轨内 leaf + 跨轨 spine（分层收敛比可调） | 每轨独立交换网，无跨轨 spine | `a` 路由器/group，`p` 端点、`h` 组内通道、`h` 全局通道；`g ≤ ah+1`，`N = ap(ah+1)` | 直接互连网格加环绕，节点度固定 `2d`（3D 为 6），无外部核心交换机 |
| 跨组/跨轨路径 | 跨轨过 spine 3 交换机跳；同轨 1 跳 | 网络层跨轨不通，必须 NVLink 本机中转换轨 | 最小路径**最多 1 条全局通道**，网络直径 3 路由跳量级 | 最大直径 `d·⌊k/2⌋`（如 16³ 三维 Torus 最远 24 邻居跳） |
| 带宽瓶颈 | 超订层收敛比；放置破坏 locality 时超订反噬 | 轨内满带宽，跨轨受机内 NVLink 中转带宽税 | 全局链路少，极度依赖全局自适应路由 UGAL（本地队列信息不足判断远端全局拥塞） | 单向跨切链路 `O(N^{2/3})`，每端点份额随 `N^{-1/3}` 下降（16³=4096 例：单向跨切 25.6 TB/s vs Fat-tree 102.4 TB/s） |
| 成本与弹性 | 交换机/光模块多但通用性、any-to-any、故障重排最好 | 最低交换机成本，跨轨重映射与故障替补差 | 全局光缆少，2008 论文模型比 folded-Clos 成本低约 52%（特定假设）；扩容按 group 整体设计 | 短距链路成本低；拓扑/切片敏感，需编译器与调度全栈协同 |
| 代表应用 | 现代商用大模型训练主流（IB / RoCE） | 特定稠密 LLM、自研调度栈集群 | Cray Aries、HPE Slingshot（Frontier、El Capitan） | Google TPU v4（4096 芯片 = 64 个 `4×4×4` cube 经 **OCS 光路交换** 动态重构 3D/Twisted Torus；OCS 成本<5%、功耗<3%，靠 XLA 编译器维度 ring 与切片协同弥补二分带宽劣势） |

**为什么现代 GPU 大模型集群偏爱 Rail-optimized Clos**（综合 Meta、Llama 3、MLSys Book）：
1. LLM 通信模式稀疏且可预测：TP/CP 最内层高带宽锁在 NVLink 域，DP/FSDP 跨机主要在同序号 rank（同 rail）间，PP 也可同轨对齐；
2. 与 NCCL 多通道 Ring / 分层 Tree / PXN 天然协同；
3. 确定性低延迟低抖动，避免少流大象流互相踩踏；
4. **分层超订省钱**：把 1:1 留给关键近端层，高层只在有调度放置保证时适度超订（如 Llama 3 Aggregation 层高收敛比写法案例、HPN Agg–Core 15:1）；一旦碎片放置破坏 locality（如 Meta Path Pinning 在部分机架混部时训练性能下降 >30%）或链路故障，超订层立刻反噬。

---

## 8. 负载均衡与路由：ECMP 为什么害惨大象流

### 8.1 AI 流量三大特征与 RoCEv2 熵陷阱

1. **低熵（流数少）**：不像通用云服务器有百万并发五元组，一台训练 GPU 的 NCCL 集合通信并发流常常只有几十到几百条。
2. **大象流**：单流就能瞬间打满 400G/800G NIC 线速，持续数百 ms 到秒级周期性重复。
3. **同步突发 + 尾流决定进度**：反向传播梯度同步同一时刻齐发，集合通信完成时间取决于**最慢那条流（tail FCT）**。

**RoCEv2 五元组 ECMP 的熵陷阱**：
- RoCEv2 封装 `IP / UDP(dport 恒为 4791) / BTH(DestQP, PSN...) / payload`。
- 传统交换机五元组哈希只看 `(SIP, DIP, sport, dport=4791, proto=17)`：目的 UDP 端口**永远是 4791**，IB 的 `DestQP` 藏在 UDP payload 深处交换机默认哈希根本看不见！熵主要来自 `SIP/DIP/sport`。
- 如果 QP 数只有 1（注意：**NCCL 的 `NCCL_IB_QPS_PER_CONNECTION` 默认是 1**，不要想当然以为默认就有很多 QP！），两个 NIC 间一条大象流只能落在一个 ECMP 路径上。

### 8.2 Hash Collision（碰撞）≠ Hash Polarization（极化）

- **Collision（单级随机多对一，生日问题）**：`k` 条独立流哈希到 `m` 条等价路径：
  - 某路径为空的概率 `(1 - 1/m)^k`，期望空闲路径数 `E[空链数] = m(1 - 1/m)^k`；
  - `k` 条流恰好各占一条（单射不碰撞）的概率 `∏_{i=0}^{k-1}(1 - i/m)`。
  - **震撼算例 `k=m=8`（8 条大象流、8 条上行）**：期望空闲上行数 `8×(7/8)^8 ≈ 2.75` 条（平均约 **34% 的上行完全空闲**！）；8 条流恰好完美各占一条的概率仅 **`8!/8^8 ≈ 0.24%`**！
  - 撞上同一链路的 `c` 条大象流理想公平共享带宽 `B` 时各得 `B/c`，完成时间被拉长 `c` 倍，而集合通信整阶段被最挤的那条链路锁死。
- **Polarization（多级同 seed 相关性级联放大）**：Clos 多级交换机逐跳输入的五元组完全不变，如果各层用**相同哈希算法 + 相同 seed/offset**，第一级选中的下一跳组合与第二级选择强相关，某些链路组合永远不被选中，流量被级联挤压到少数 spine（HPN 论文称之为 cascading hashing / hash polarization）。
  - 工程对策：不同层级配不同 **hash seed / hash offset / 哈希字段**、相邻级 ECMP 成员数取互质（coprime）数破周期、或把 RoCE BTH DPQ 等字段纳入 UDF 哈希。

**量化指标（游戏 HUD 直接显示）**：
- **JFI（Jain's Fairness Index）**：`JFI = (Σ T_i)² / (m · Σ T_i²)`，取值 `[1/m, 1]`，`1.0` 完美均匀。
- **MMR（Max-Mean Ratio）**：最大链路负载 / 平均负载（越接近 1 越均衡）。注意单看平均 JFI 不够，还要结合 `max_l(Tx_l)`（最挤关键链路）和重传率一起看。

### 8.3 路由与负载均衡方案全景对比

| 方案 | 粒度 | 拥塞感知 | 抗碰撞/熵 | 乱序与端侧代价 | 代表实践/局限 |
|---|---|---|---|---|---|
| **标准 ECMP** | 流（5-tuple） | 无 | 差（碰撞+极化） | 无乱序（单流固定路径） | 默认基线；少流大象流最差 |
| **E-ECMP + QP Scaling** | 子流 / QP | 无（概率） | 中～较好 | 单 QP 内保序；QP 资源消耗增加 | Meta 用交换机 **UDF** 把 BTH DestQP 纳入哈希 + QP Scaling（LLM 用 16，Ranking 用 4）。相比不带 QP scaling 基线 **AllReduce 最高 +40%**，但 16-uplink 测试链路利用率仍 **40%–90%** 波动（概率性不均仍在）。Meta 集合库定制 QP=16 **不等于**开源 NCCL 默认（默认 1；`NCCL_IB_SPLIT_DATA_ON_QPS` 2.20+ 默认 0 按消息 round-robin） |
| **Path Pinning / TE 集中算路** | 预定路径 / 周期 CSPF | 离线/周期（如 30s） | 规整放置时好 | 保序 | TE 利用率均匀（~80%），比 E-ECMP 快 5–10%，但多链路故障退化明显、依赖控制器与硬件 Exact Match 表；Meta DC-scale 最终仍选运维更稳的 E-ECMP，TE 主要用于 Ranking 集群 |
| **Flowlet** | 流片（空闲间隙切分） | 本地/远端（CONGA、LetFlow） | 好 | 低，但要求 `T_gap > 最大路径时延差 Δd` | 线速 RDMA 太“平滑”缺天然间隙；Meta 200G 实测 flowlet interval 设 **256–512µs** 时乱序 `< 1 packet/s`；超时太大会退化成静态 ECMP |
| **Adaptive Routing (AR)** | 流/流片/逐包（取决于实现） | 本地队列或全局状态 | 好，能绕开故障/慢链 | 逐包 AR 有乱序，需要网卡/传输配合 | NCCL `NCCL_IB_ADAPTIVE_ROUTING`：**IB 默认 1、RoCE 默认 0**，`NCCL_IB_AR_THRESHOLD` 默认 **8192 B**。注意**纯局部 AR 有下游盲区与振荡，且 AR 解决不了终点最后一跳 incast** |
| **盲目 Packet Spraying（逐包换随机熵）** | 逐包 | 无（oblivious） | 概率改善但仍碰撞 | **极高乱序 → 传统 RoCE Go-Back-N 灾难** | 多路径时延差与带宽不对称下会把慢路径包拖给整流；INFOCOM'13 案例中健康流吞吐从 **407 Mbps 掉到 155 Mbps** |
| **AR / Spray + 硬件重排或新传输** | 逐包 + 拥塞/ECN 自适应避障 | 遥测/ECN/RTT | 极好，逼近满对分 | **由网卡/传输吸收乱序**：SuperNIC DDP 硬件重排直接落缓冲；或 STrack（SACK 选择性重传 + ECN 熵位图避障 + RTT 信号，论文特定仿真 max FCT 最高改善 6.3×）；或 UEC UET RUD | Spectrum-X、STrack、UEC UET 代表的方向 |

---

## 9. NCCL 集合通信、PXN、在网计算与慢故障放大

### 9.1 原语与数据量公式（统一 `S` 符号约定）

设通信组 rank 数为 `N`：
- **AllReduce**：每 rank 输入 `S` 字节向量，输出为所有 rank 逐元素求和的 `S` 字节向量到**每个 rank**。
- **ReduceScatter**：每 rank 输入 `S`，归约后每个 rank 拿自己负责的 `S/N` 分片。
- **AllGather**：每 rank 贡献分片 `s`，最终每 rank 得到按 rank index 拼接的全输出 `S_full = N·s`（nccl-tests 报表中 AllGather/ReduceScatter 的 `size` 列就是全输入/全输出聚合大小 `N·s`，不是单分片 `s`）。
- **AlltoAll**：每 rank 输入总长 `M` 均分 `N` 块发给对应目标，各块内容不同、**不能用求和归约合并**，消息数 `O(N²)`（MoE EP 核心通信）。
- **API 硬约束**：NCCL 要求 collective 在每个 rank 上用**相同 `count`、相同 `datatype`、相同调用顺序**调用，否则属于未定义行为（可能 **hang、crash 或静默数据损坏**）。

**单逻辑 Ring 的精确流量账**：
- 分两阶段各 `N-1` 步：Reduce-Scatter（`N-1` 步，每步每 rank 发/收 `S/N` 字节）+ All-Gather（`N-1` 步）。
- 每 rank 总发送 = 总接收 = **`2(N-1)/N · S`**（收发合计 `4(N-1)/N · S ≈ 4S`）；全网发送总字节 `2(N-1)S`。
- 渐近 `2(N-1)/N → 2`（每 rank 单向发/收约 `2S`），与 `N` 基本无关 → **带宽最优**。
- **多通道（`C` 条并行 channel）不变量**：若 `C` 条逻辑 ring 平分数据但**共享同一物理瓶颈上联**，总字节不变且时间不降反升；只有 `C` 条通道真正映射到独立 NIC/物理链路时，有效带宽才变成 `C·β`（字节不变、并行度提升）。这正是“逻辑 ring 映射到物理拓扑”的重要性。

### 9.2 `nccl-tests` 的 `algbw` 与 `busbw`（以及为什么 SHARP 下会“虚高”）

按 `nccl-tests` 源码 `getBw()` 核对：
- `algbw = size / t`（用户算法视角带宽）；
- `busbw = algbw × 修正因子`：
  - AllReduce：`2(N-1)/N`
  - AllGather / ReduceScatter / AlltoAll：`(N-1)/N`
  - Broadcast / Reduce：`1`
- 物理含义：`busbw` 归一化到瓶颈链路带宽口径（对 AllReduce，`busbw` 约等于每 rank 单向链路有效吞吐），与 rank 数基本无关，方便对照硬件链路峰值。
- **官方维护者明确提醒的坑**：Hopper 上 AllReduce 默认可能选 **NVLink SHARP（NVLS）**，归约发生在 NVSwitch 芯片里，线上物理字节少了，导致 **`algbw` / `busbw` 不再对应真实物理链路字节率，`busbw` 甚至可能高于线速标称**（维护者举例 NVLink 标称 450 GB/s，有效约 370 GB/s，而 NVLS 下 busBw 可出现 ~480 GB/s）。所以游戏中 HUD **同时展示 `algbw`、`busbw` 和真实物理线上 `wire GB/s`（wire_bps）三个量**！

### 9.3 α–β 模型、Ring vs Tree 与 NCCL 协议档位

单次传输代价 Hockney 模型：`T(n) = α + n/β`（`α` 固定启动/往返开销，`β` 单向持续带宽），**临界消息大小 `n* = α·β`**。判断 Ring 是否 latency-bound 时，要拿**单步 chunk 大小 `S/N`** 和 `n*` 比，而不是拿整包 `S` 比！教材参考（NVLink4 `α≈1–2µs, β≈450GB/s` → `n*≈0.7MB`；IB NDR 400G `α≈1–3µs, β≈50GB/s` → `n*≈75KB`）。

| 算法模型 | 依赖级数/延迟项 | 带宽项与特点 |
|---|---|---|
| **经典 Ring AllReduce** | `2(N-1)` 步，`2(N-1)·α`（随 N **O(N) 线性增长**） | `2(N-1)/N · S/β → 2S/β`（带宽最优）。延迟与带宽交点 `S_cross ≈ N·α·β`（即单步 chunk 达 `αβ`） |
| **朴素二叉树（未流水）** | `2 log₂N`（`O(log N)` 小包延迟好） | 逐层串行不重叠近似 `2 log₂N · S/β`，各 rank 收发极不均、根附近并发链路少，链路大量闲置 |
| **NCCL Double Binary Tree（2.4+）** | 两棵互补二叉树（角色翻转），`O(log₂N)` | 每棵树传一半数据（`S/2`）并行流水重叠，兼顾**对数延迟与接近全带宽**；维护者经验模型跨机延迟项 `2·(G-1)·l + 2·log₂(N)·L`，algbw 约 `network_bw/2`。NCCL 内部性能模型按消息大小自动在 Ring/Tree 等间选 |

NCCL 协议三档（权衡延迟与有效载荷/带宽）：
- `LL`（Low Latency）：数据内嵌 flag 免内存屏障，延迟最低（维护者参考测量 NVLink ~0.6µs / 网络 ~5µs），有效载荷比例低；
- `LL128`：折中（约 120/128B 载荷，NVLink ~1.2µs / 网络 ~8.5µs），要求路径满足有序性（差的 PCIe 路径常被 NCCL 禁用）；
- `Simple`：大数据块 + 独立 flag/fence，单步启动开销高（NVLink ~4µs / 网络 ~14µs）但大消息带宽最高。

### 9.4 四大加速机制对照：Ring/Tree、NVLS、IB SHARP、PXN

| 机制 | 位置与硬件前提 | 数据路径核心 | 核心收益 | 代价、限制与互斥 |
|---|---|---|---|---|
| **NVLS（NVLink SHARP）** | **NVSwitch 3代+（NVLink4 / Hopper 起）**芯片内部 | GPU → NVLink → **NVSwitch 内归约 + 硬件 multicast** → NVLink → GPU | 域内每端进出字节从约 `4S` 降到约 `2S`（官方口径最高 2× 域内 AllReduce 吞吐），大幅降低 SM 负载与小消息延迟 | 只在 NVLink 域内硬件可做；`NCCL_NVLS_ENABLE` 默认 2（自动）；用户缓冲注册要求 `ncclMemAlloc()`/合规 VMM allocator（2.19+）减少内部拷贝；多 rank 共享同一 GPU 时不兼容；开启后 busbw≠线速 |
| **NVLSTree** | 机内 NVLS + 跨机 Tree | 机内 NVSwitch 归约/组播，跨机普通 Tree（每节点只发约 1 份代表数据） | **可在 RoCE/以太网上用**（跨机不依赖 IB SHARP！），享受机内 NVLS 减流量与跨机树低延迟 | 跨机段本身仍占 Tree 网络带宽 |
| **IB SHARP** | **IB Quantum 系交换机** ASIC（不在以太网） | HBM → GDR/PCIe → HCA → IB 聚合交换机树状归约 → 组播回分发 | 端点/网络流量减半（~4S→2S），低延迟低抖动，释放 SM | NCCL 通过 CollNet / NCCL-SHARP 插件（`NCCL_COLLNET_ENABLE=1`）使用；SHARPv2 单作业、v3 起多租户；**网络用户缓冲注册（含 IB SHARP buffer reg）与 PXN 互斥**，需设 `NCCL_PXN_DISABLE=1`；部分代际 IB buffer reg 只支持每节点 1 rank 通信子（NCCL 2.21+ 特定条件下 SM 可降到 1） |
| **PXN（PCI × NVLink）** | **单机内**源 GPU + 中间 GPU + 目标 NIC（NCCL 2.12+ 默认开启） | 源 GPU 先经 **NVLink/PCI Switch** 把数据写进**靠近目标 NIC 的本机中间 GPU** buffer → 通知管理该 NIC 的 CPU proxy → 该 NIC 通过 **PCIe GDR** 直接读数据上线 | 数据**不经过 CPU DRAM、不跨 QPI/UPI**；避免跨轨走 Spine 或跨 NUMA 慢路径；帮 1:1 GPU:NIC 下 Ring 闭好本地环与任意模型并行子通信器；支持 **multireceive 消息聚合（最多 8 合 1）** 大幅提高消息率（官方标题即“Doubling all2all Performance”） | **准确全称是 PCI × NVLink，不是 Proxy Cross-NIC**（常见误传）；多一次机内中转占 NVLink 与中间缓冲；多 GPU 汇聚共享同一网络连接 → `NCCL_NET_SHARED_COMMS` 默认 1 复用连接时**官方明确警告会降低网络报文熵（decrease entropy）**，普通 ECMP 下更容易撞车，需配合 E-ECMP/QP scaling/AR！`NCCL_P2P_PXN_LEVEL` 默认 `2`（总是聚合），`1` 仅在 NIC 无法经 PCI switch 直达时用 |

**PXN 跨轨例**（8 卡 1:1 GPU:NIC）：DGX-A 的 GPU0 要给 DGX-B 的 GPU3 发数据。
- 无 PXN：`GPU0(A) → NIC0(A) → Rail0 Leaf → Spine → Rail3 Leaf → NIC3(B) → GPU3(B)`，穿越 3 个网络交换跳并跨轨争用 spine。
- 有 PXN：`GPU0(A)` 经 NVLink/NVSwitch 送到本机属于 Rail3 的 `GPU3(A)` → `NIC3(A)` 经 PCIe GDR 读数 → **直接走 Rail3 自己的网络**到 B，全程不跨轨、不进 Spine。

### 9.5 故障谱与慢故障（Fail-slow）对训练 Step 的非线性放大

四类链路状态（游戏里都可注入）：
1. **Fail-stop（硬断）**：激光器坏、掉电、拔线、端口故障 → 链路 Down，在传/排队包丢弃，QP/NCCL channel 收异步错误或超时。
2. **Flapping（闪断抖动）**：Down 几秒又 Up。MegaScale（NSDI'24）实测教训：**默认 NCCL 超时阈值太短**，会在 NIC 重新 Up 之前就 timeout 中止作业——需要调大超时与重传参数、开 NIC `adap_retrans` 并治理物理信号质量（AOC/光模块信号强度匹配）。
3. **Fail-slow / Gray Failure（亚健康仍 Up）**：速率/宽度协商降半（400G→200G、x16→x8）、breakout 子通道掉一半、或光纤**端面脏污/微弯/光模块过热**导致 pre-FEC BER 上升、FEC 纠错飙升进而丢包重传。OCP 高速互连研究提醒：**固定阈值上线测试可能漏掉热负载才暴露的边缘链路**，要看 pre-FEC BER 趋势、FEC 纠正率 CUSUM 变点检测与相对同批 Z-score，并结合温度/偏置电流/光功率定位是线缆、模块还是端口问题。
4. **间接拥塞扩散**：好链路被邻接半带宽故障挤出的 PFC PAUSE 殃及（victim flow）。

**为什么“8 张网卡坏了 1 张半”可能慢 2 倍，也可能只慢 6.7%？**
- 单逻辑 Ring 中**每条环上链路都必须流完全部 `(N-1)S/N` 字节**（RS 和 AG 各一遍），一条链路带宽从 `B` 降到 `B/2`，它的传输时间下界直接翻倍（木桶效应），其他 rank 早早传完只能在汇合点干等。
- 多 NIC/多通道场景：
  - **静态等分数据**：每通道固定 `V/8` 字节，1 个通道半速 → 该通道耗时 `2t₀`，其余 7 个通道空等 → **整组网络传输时间≈翻倍（2×）**！
  - **理想按当前链路速率比例 work-conserving 分配**：总容量 `7.5B` vs `8B`，时间只变 `8/7.5 = 1.067`（**只慢 6.7%**）。
  - 真实 NCCL 对应新特性 **（NCCL 2.31+，注意版本门槛）`NCCL_IB_EVENT_BASED_LB`**：官方文档说明默认对 fused device 各物理口**等分消息**；开启该变量后监听 `IBV_EVENT_DEVICE_SPEED_CHANGE`、用 `ibv_query_port_speed` 查速率按速度比例切分消息——**只针对“同一逻辑接口下部分平面降速但接口还活着”**，整块 NIC/接口 Down 走 failover-recovery，不靠它解决！

**慢链路穿透并行训练各层**（简式重叠模型：`T_step ≈ T_compute + max(0, T_comm_nonoverlap − T_overlap_window)`）：
- **TP（张量并行）**：每层 GEMM 前后都有 AG/RS/AR 且在关键路径上，通常必须锁在 NVLink 域内；一旦误跨到慢速网络/降速链路，延迟**几乎无法被计算掩盖，1:1 加进每个 microbatch**。
- **PP（流水并行）**：相邻 stage 激活/梯度 P2P 依赖形成**阶梯状停顿传播（ladder-shaped fail-slow）**；理想 interleaved 1F1B 气泡比 `(PP-1)/(V·M)` 只是无慢节点前提，慢 stage 会把气泡沿流水线放大。MegaScale 经验是把 send/recv 解耦为非阻塞异步以尽量重叠。
- **DP / FSDP**：DDP 梯度分桶 AllReduce 与反向重叠，超出剩余反向计算窗口的部分 1:1 变成 GPU 空转 stall；FSDP/ZeRO 每层高频参数 `AllGather` + 梯度 `ReduceScatter`（`reshard` 时每层约 2 AG + 1 RS），预取窗口被慢链路突破后 GPU“饿着等权重”，且对**启动延迟 α 与抖动**比单次大 AllReduce 更敏感。
- **MoE EP（专家并行）**：Dispatch/Combine All-to-All 受最慢目的 NIC/链路牵制；若叠加 **hot expert（专家路由倾斜）**，即使二分容量充足也会形成接收热点。

---

## 10. 2025–2026 前沿标准核验：UEC、UALink、PCIe 7.0、XDR

> 这一节全部按 2026-12-25 实际抓取到的官方现行页面/规范核对，专门区分“今天机房里的存量主力”与“刚发布、正在生态爬坡的标准”。

### 10.1 Ultra Ethernet（UEC）：从 1.0 到当前 1.1（2026-10-12）

**版本时间线（官方 Specification History 页）**：
- `1.0`：**2025-06-11** 初始公开发布（聚焦 scale-out backend 网络）；
- `1.0.1`：2025-09-05（编辑澄清与 RCCC source 算法修正）；
- `1.0.2`：2026-01-28（CMS 拥塞控制算法修正等）；
- `1.0.3`：2026-07-16；
- **`1.1`：2026-10-12（当前 published version）**。

**UEC 1.0 整体架构**：
- 北向 API 选择 **libfabric**（贴近 MPI/*CCL 生态，保留现有以太网运维工具链），目标是多厂商互通的完整通信栈而非只改单一拥塞算法。
- UET（UE Transport）分层子层：
  - **SES（Semantic Sublayer，语义子层）**：面向 RMA/Send/Atomic 等语义，强调可扩展、低连接状态模型，避免传统每对 QP 海量连接上下文爆炸；
  - **PDS（Packet Delivery Sublayer，包投递子层）**：用轻量、临时的 **PDC（Packet Delivery Context）**；提供多种投递服务：**ROD**（Reliable Ordered Delivery，保序）、**RUD**（Reliable Unordered Delivery，可靠但允许乱序到达/灵活交付以支持 packet spraying，官方强调无需传统重排缓冲即可让多路径喷洒发挥高利用率）、**RUDI**（无序幂等写）、**UUD**（不可靠无序）；支持 SACK 位图选择性确认、NACK 与快速丢包检测；
  - **CMS（Congestion Management Sublayer，拥塞管理）**：支持 NSCC（基于网络信号的发送端 CC）与 RCCC（接收端信用 CC，防多对一 incast）等，配合端到端遥测；
  - **TSS（Transport Security Sublayer，传输安全）**：把安全作为一等公民内建进传输（secure domain、密钥生命周期/KDF、replay 保护、epoch 机制），而非外挂 IPSec/MACsec 拼凑。
- 网络/链路层配套（可选组合）：**Packet Trimming**（拥塞时不只丢整包，而截掉载荷保留头部/通知信息让接收端**立刻**知道丢包/拥塞，无需等毫秒级 RTO）、链路层 **LLR（Link Layer Retry，链路层本地重传纠错，防误码直接触发端到端重传）** 与可选 **CBFC（Credit-Based Flow Control，链路信用流控，替代/对比 PFC 实现无损）**、100G/200G lane PHY 与 FEC 误码预测链路质量。

**UEC 1.1 新增的硬核内容（官方 2026-10-12 发布公告实读）**：
1. **面向 Scale-up 的封装与传输优化**：
   - 减小 IPG（inter-packet gap）最多省 11B 空闲字节；
   - **UFH_32（Unified Forwarding Header）**：叠在传统以太网头之上的新网络头，比传统 IP 包**节省 20B 头部开销**，同时保留完整 IP 路由功能与全线兼容，可与传统以太网报文同时运行；
   - **Unified Local profile**：面向 scale-up 端点的精简传输 profile，支持 **write / read / atomic** 操作且头部开销更小，与所有 UET 标准保持线兼容。
2. **应用迁移兼容（UET Verbs）**：新增面向 **AI Base profile** 的 Verbs 映射（方便现有 Verbs 应用迁移），带来两项传输增强：更灵活的 MR 内存映射（跨逻辑服务复用 MR 资源）和 **Synchronization Groups（同步组）**——复现 Verbs 里 responder 端“按序完成交付”的语义。
3. **In-Network Collectives（INC，网内集合通信卸载）**：标准层面支持交换机做数据归约与广播——以产生 1GB 归约结果为例：传统 AllReduce 要把数据两次送入网络（先把初值送入网络做 reduce，再把归约结果广播到各节点），因此每端点需往网络发 2GB 数据；**INC 借助交换机在收包时归约并向端点广播结果，每端点只需发 1GB**（最高 2× 通信加速），同时网络广播减少逐跳树形延迟增量。（注意命名区分：NVIDIA 专有 IB SHARP / NVLS 与开放标准 UEC 1.1 INC 是不同标准体系里的在网计算。）
4. **CSIG（Congestion Signaling）**：紧凑的 **4B 或 8B Layer-2 tag**，包在沿途经过交换机时被实时更新为沿途最拥塞跳的**高保真拥塞大小与精确位置（瓶颈排队时延等）**；接收端获知拥塞发生在哪里、多大。NSCC 和 RCCC 都能消费 CSIG 遥测（NSCC 用瓶颈排队时延提升带宽公平；RCCC 用拥塞位置/深度决定发多少信用），并支持精细运维遥测。
5. **PCM（Programmable Congestion Management）**：统一的语言与 API 让 NIC 厂商把自定义拥塞控制与负载均衡算法编译运行在 NIC 端点上，算法可跨支持 PCM 的不同厂商 NIC 移植。

### 10.2 PCIe 7.0 正式规范、光互连与 PCIe 8.0 动向

- **PCIe 7.0 正式规范于 2025-06-11 发布给会员**：`128.0 GT/s` raw、PAM4、FLIT 模式，x16 双向最高 `512 GB/s`（单向 256 GB/s），向下兼容历代 PCIe。主要目标市场为超大规模云、AI/ML、800G 网络等，消费 PC 普及更晚。
- 同期 PCI-SIG 公布 **PCIe Optical Interconnect Solution**：基于 retimer 方案的 PCIe over fiber，把 PCIe 延伸到跨机柜距离并支持复用等特性（PCIe 本质上仍是链路状态与 TLP 协议，不等于变成 IP 路由网络）。
- **PCIe 8.0**：2025 年 8 月启动开发，目标 `256 GT/s`、x16 双向 `1 TB/s`，计划 2028 年发布（属于路线目标，非现有量产卡规格）。

### 10.3 现役高端交换与 SuperNIC 代际锚点

- **InfiniBand XDR**：NVIDIA **Quantum-X800**（如 Q3400-RA，`144 × 800 Gb/s`（72 个双端口 OSFP 笼）、双向聚合 `115.2 Tb/s`、SHARPv4、增强自适应路由与遥测拥塞控制、CPO 硅光版本等；NDR 400G 对应 Quantum-2）；端侧 **ConnectX-8 SuperNIC 800G**。
- **以太网**：**Spectrum-X800**（SN5600 800G 平台 + BlueField-3/CX 系 SuperNIC）；Rubin 代际平台搭配 ConnectX-9 SuperNIC 与 BlueField-4 DPU，Scale-out 走 Quantum-X800 IB 或 Spectrum-X 以太网。
- **Scale-up 格局**：NVLink（专有成熟、域内高带宽与 NVLS 生态） vs UALink（开放、1.0 目标 1024 加速器，2.0 引入 INC 与集中管理） vs 以太网阵营向 scale-up 延伸（UEC 1.1 Unified Local / UFH_32、OCP ESUN/SUE-T 协作）。

---

## 11. 模拟器与可视化工具地图：本游戏处在什么位置？

调研中对照了业界真实工具与教学游戏，提炼出可借鉴的交互机制（也给工程师指明“学完游戏之后去哪做严肃仿真”）：

| 工具 | 类型与强项 | 交互/设计上值得借鉴 | 与本游戏的差异 |
|---|---|---|---|
| **NVIDIA UFM Enterprise（Network Map）/ NetQ（Topology View）** | 生产网络管理可视化：拓扑图、链路颜色编码告警、流量热力、端口计数器下钻 | 拓扑即监控大盘；颜色语义统一；点设备直接看健康与计数器 | 它们是观测真实网络，不演示“包为什么这么走” |
| **NVIDIA Air / DSX Air** | 云端网络数字孪生仿真（可构建拓扑、跑真实网络 OS 配置与验证） | 拖拽构建拓扑、配置校验、故障注入与网络仿真 | 重网络配置与数字孪生验证，不提供 PCIe/NVLink/GPU 芯片微距和 verbs/QP 内部状态教学 |
| **Cisco Packet Tracer** | 教学仿真与 PDU 交互之王 | **Simulation Mode（模拟模式）**：时间步进、PDU 信封卡片逐层显示 OSI 各层封装变化、事件列表回放任意时刻 | 面向通用网络协议（Ethernet/IP/TCP/路由），不覆盖 NVLink/PCIe TLP/RDMA Verbs/QP/CNPs |
| **GNS3 / ns-3 + NetAnim / Mininet MiniEdit** | 真实系统 emulation 或离散事件 packet-level 仿真 | 拓扑自由连线、图上抓包、链路 `tc/netem` 限速限丢 | 学习曲线陡、搭建重，跑 400G 大规模训练 collective 需要专门扩展 |
| **HTSim**（UCL/Broadcom/UEC 生态；注意：用户常写的 “HSIM” 在 AI 网络仿真语境里大概率是指 `htsim`；同名 HSIM 多为电路 SPICE 或加速器论文工具） | C++ 离散事件网络仿真，研究拥塞控制/负载均衡/UEC 等 | 精确到包和队列的协议验证 | 命令行+实验脚本，非实时 3D 交互教学 |
| **ASTRA-sim（2.0/3.0）/ SimAI（NSDI 2025）/ ATLAHS / Meta Arcadia** | 面向大模型训练/推理的全栈性能模拟器（计算+集合通信+网络+调度协同） | 用真实 workload / trace / 并行策略评估端到端训练迭代时间与瓶颈 | 用于架构设计定量预测（数小时级实验），不适合用 3D 拖拽在 30 秒内建立第一直觉 |

**本游戏（Fabric Lab 3D）的定位与诚实边界**：
- **定位**：交互式**因果机理教学沙盒 + 可 DIY 的 3D 数字实验台**。借鉴 Packet Tracer 的“模拟模式/报文解剖/逐事件回看”，叠加它没有的机内 PCIe/NVLink/GPU 解剖、RDMA Verbs 实验台与 NCCL 拓扑映射。
- **模型简化（全部在游戏内明示，不把近似当真实测量）**：
  1. **聚合流体数据块**：在 400G/800G 真实物理速率下，逐 MTU 包每秒上千万个无法在屏幕上逐帧看清。游戏用逻辑聚合数据块（默认 256 KB 视觉块，代表若干 MTU 包）在真实带宽与全双工双向队列上排队与调度，同时按真实 MTU 与 PCIe MPS 计算并展示**真实的协议切片数量与线上字节开销**。
  2. **视觉传播时间放慢**：光速传播只有几 ns/m，但游戏给数据块在光缆/铜缆上 `~0.1–1s` 的可见运动轨迹与分道（lane offset），队列积压位置与排空速率由带宽和队列字节数物理驱动；超时重传等毫秒级等待在动画中压缩展示并标注原公式 `4.096µs × 2^timeout`。
  3. **缓冲阈值尺度**：教学默认用聚合尺度 MB 缓冲阈值（便于肉眼观察队列柱升降与反压传播），同时内置“论文 2015 参数预设”并在百科给出精确 KB 值与 RED 概率公式。
  4. **拓扑与协议覆盖边界**：聚焦主线 RC / QP 五态（省略 SQD/SQE 排水细节）、经典 VC0 PCIe（UIO 作为补充说明）、IB LFT/信用/CCA 主线、RoCEv2 PFC+ECN/CNP+DCQCN；真实硬件的复杂参数自动调优（NCCL tuning model）、ECMP 精确芯片实现细节与多租户 QoS 策略不在教学模型中逐项复刻。
- **严肃仿真延伸建议**：直觉建立后，做容量规划/算法对比可进一步跑 `ib_write_bw`/`nccl-tests` 实测（有条件摸硬件时）或 ASTRA-sim / SimAI / ns-3 / HTSim 定量复现。

---

## 12. 游戏关卡与调研知识点的映射（建议上手机动线）

游戏设计了 **8 个递进任务关卡 + 自由沙盒 + 交互导览**，全部可以在 3D 场景、右侧面板与底部 CLI 终端三条路径操作：

| 关卡 | 对应本章知识点 | 你将亲手制造的因果 |
|---|---|---|
| **M1 机内迷宫：PCIe P2P 与门禁** | §2.1–2.6（PIX/PXB/PHB/NODE/SYS、ACS ReqRedir、IOMMU 与 staging） | 先遭遇 IOMMU 非 1:1 + ACS 上拉导致的绕路/回退主机内存；通过改 ACS/IOMMU 或调整 PCIe 布线让 P2P 吞吐冲上目标，用 `nvidia-smi topo -m` 和 `lspci -vvv` 验证 |
| **M2 显存直达 vs 主存五道弯** | §2.6 GDR MRd/CplD/MWr、PCIe 切片 vs 网络 MTU、跨 NUMA NIC 选择 | 关闭 GDR 看数据真实画进 CPU/DRAM 折返与吞吐腰斩；开启 GDR 并搭配正确 NIC/PXN 路径，看 NIC 直接 DMA 读写 GPU HBM |
| **M3 QP 点火与空信箱** | §4 全部（SM 初始化、OOB 名片、QP 状态机、RNR/权限/PSN/CQ） | 初始 IB LID 未分配、QP 未连、B 没投接收 WQE。你可以故意发 Send 看 RNR NAK 重试，补投 Recv 后恢复；故意错 rkey 看 `REM_ACCESS_ERR` → `QP ERR` → `WR_FLUSH_ERR` → `RESET` 恢复；完成带 `imm_data` 的干净 Write+Imm |
| **M4 RoCE 拥塞风暴** | §6 PFC/ECN/DCQCN（保留 PFC 开启作为无损底线！） | 多对一 incast + 无辜 victim 流。只用 PFC 时红珊瑚色 PAUSE 逐跳扩散、victim 吞吐崩塌；开启 ECN/DCQCN 并保证阈值先于 XOFF、CNP 走高优先级不被堵后，队列变浅、CNP 品红反馈飞奔、PFC 触发趋近 0 |
| **M5 ECMP 撞车与熵** | §8（低熵大象流、E-ECMP、QP Scaling、极化、盲目 Spray 陷阱） | 跨 leaf 大象流在普通 1-QP ECMP 下撞车，空的上行空闲、挤的上行爆红；尝试 QP Scaling + E-ECMP、独立 hash seed、AR，或盲目开 Packet Spraying 亲眼看重排缺失引发的 GBN 重传灾难 |
| **M6 慢链路猎手（Fail-slow）** | §9.5 亚健康/降速/BER、诊断计数器与依赖汇合放大 | 表面 `up` 但半带宽/高 BER 的隐藏坏链把整组集合通信拖慢。用 `ibdiagnet`、链路遥测、拓扑定位找出坏缆/光模块，换线恢复或用路由绕开，观察最慢 rank 汇合时间恢复 |
| **M7 在网计算对比** | §3 NVLS、§5 IB SHARP、§9 busbw vs wire | 在支持 NVSwitch 的 IB 集群上对比 Ring、NVLS/NVLSTree、SHARP。亲眼看数据在交换机聚合节点里 `k→1` 归并、下行组播扇出，线上 wire 流量减半、SM 占用暴降，同时理解 busbw 指标口径 |
| **M8 DIY 架构师预算挑战** | §7 收敛比/对分带宽、§8 Rail 与 PXN、成本权衡 | 从只有 8 台裸服务器（32 GPU，无外部交换机）起步，在预算积分内用搭建器或手动连线设计骨干网络（Clos、Rail-Clos、纯 Rail-only 配合 PXN 等），通过集合通信带宽与非阻塞/收敛比验收 |

**终端可直接尝试的命令（与真实 Linux/NCCL 工具心智一致）**：
`help`、`nvidia-smi topo -m`、`nvidia-smi topo -p2p r`、`lspci -tv`、`lspci -vvv -s <bdf>`、`ibstat`、`ibv_devinfo -v`、`show gid`、`show qp`、`show pfc`、`show ecn`、`ibdiagnet`、`opensm`、`ib_write_bw`、`ping`、`nccl env`、`nccl-tests`、`set pfc off`、`set ecn on`、`set routing eecmp`、`set qp 16` 等。

---

## 13. 核心参考来源（全部为本次实际检索/核对过的官方或一手资料）

### PCIe 规范与官方资料
- PCI-SIG 官网与 PCIe 7.0 发布公告：`https://pcisig.com/`
- PCI-SIG《Announcing the PCIe 7.0 Specification》：`https://pcisig.com/blog/announcing-pcie%C2%AE-70-specification-doubling-data-rate-128-gts-next-generation-computing`
- PCI-SIG PCIe 7.0 Webinar Q&A（2025-09）：`https://pcisig.com/blog/pcie-70-specification-next-generation-performance-meet-needs-advanced-ai-applications-webinar`
- PCI-SIG《PCIe 6.0 Specification / PAM4 与带宽说明》：`https://pcisig.com/`
- Linux Kernel PCI P2PDMA 文档：`https://docs.kernel.org/driver-api/pci/p2pdma.html`
- Linux Kernel VFIO / IOMMU / ACS 说明：`https://docs.kernel.org/driver-api/vfio.html` 与内核 `Documentation/admin-guide/kernel-parameters.txt`（`config_acs`、`disable_acs_redir`）：`https://docs.kernel.org/admin-guide/kernel-parameters.html`

### NVIDIA GPUDirect、NVLink、NCCL、IB/RoCE 官方文档
- GPUDirect RDMA 官方文档（内存 pin/BAR、IOMMU 1:1 要求、数据可见性 §3.7）：`https://docs.nvidia.com/cuda/gpudirect-rdma/`
- CUDA Programming Guide（P2P、IOMMU、内存模型）：`https://docs.nvidia.com/cuda/cuda-c-programming-guide/`
- Grace Blackwell CX8 GPUDirect RDMA / Data Direct 官方指南：`https://docs.nvidia.com/multi-node-nvlink-systems/grace-blackwell-cx8-gpudirect-rdma-guide/index.html`
- NVIDIA NVLink 官方现行规格页（NVLink4/5/6 带宽与链路数）：`https://www.nvidia.com/en-us/data-center/nvlink/`
- NVIDIA Vera Rubin NVL72 官方页：`https://www.nvidia.com/en-us/data-center/vera-rubin-nvl72/`
- NVIDIA Hopper 架构与 NVLink4 技术博客：`https://developer.nvidia.com/blog/nvidia-hopper-architecture-in-depth/`
- NVIDIA NCCL 用户指南（collectives、env、bufferreg）：`https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/`
- NCCL 2.4 Double Binary Tree 博客：`https://developer.nvidia.com/blog/massively-scale-deep-learning-training-nccl-2-4/`
- NCCL 2.12 PXN（Doubling all2all Performance）官方博客：`https://developer.nvidia.com/blog/doubling-all2all-performance-with-nvidia-collective-communication-library-2-12/`
- nccl-tests 性能与 busbw 文档（源码口径）：`https://github.com/NVIDIA/nccl-tests/blob/master/doc/PERFORMANCE.md` 与 NVLS busbw 讨论 `https://github.com/NVIDIA/nccl-tests/issues/212`
- NCCL 维护者 Ring/Tree 性能模型回复：`https://github.com/NVIDIA/nccl/issues/1049`
- NVIDIA RDMA Aware Networks Programming User Manual（PDF）：`https://docs.nvidia.com/rdma-aware-networks-programming-user-manual-1-7.pdf`
- NVIDIA DOCA RDMA 文档（本地完成不保证远端已写入警告）：`https://docs.nvidia.com/doca/sdk/doca-rdma/index.html`
- Linux man-pages（精确 opcode/权限/attr_mask/CQ 表）：
  - `ibv_post_send(3)`：`https://man7.org/linux/man-pages/man3/ibv_post_send.3.html`
  - `ibv_reg_mr(3)`：`https://man7.org/linux/man-pages/man3/ibv_reg_mr.3.html`
  - `ibv_modify_qp(3)`：`https://man7.org/linux/man-pages/man3/ibv_modify_qp.3.html`
  - `ibv_poll_cq(3)`：`https://man7.org/linux/man-pages/man3/ibv_poll_cq.3.html`
- Linux Soft-RoCE（rxe）源码（交叉验证线序扩展头、权限、错误 syndrome）：
  - `rxe_opcode.c`：`https://raw.githubusercontent.com/torvalds/linux/master/drivers/infiniband/sw/rxe/rxe_opcode.c`
  - `rxe_hdr.h`：`https://raw.githubusercontent.com/torvalds/linux/master/drivers/infiniband/sw/rxe/rxe_hdr.h`
  - `rxe_resp.c`：`https://raw.githubusercontent.com/torvalds/linux/master/drivers/infiniband/sw/rxe/rxe_resp.c`
  - `ib_pack.h`：`https://raw.githubusercontent.com/torvalds/linux/master/include/rdma/ib_pack.h`
- NVIDIA IB Introduction / QoS 白皮书（SL/VL、信用流控、CCA、ICRC/VCRC）：
  - `https://network.nvidia.com/pdf/whitepapers/IB_Intro_WP_190.pdf`
  - `https://network.nvidia.com/pdf/whitepapers/deploying_qos_wp_10_19_2005.pdf`
  - IEEE 802 链路信用教程（FCCL/FCTBS 绝对信用）：`https://www.ieee802.org/1/files/public/docs2014/new-dcb-crupnicoff-ibcreditstutorial-0314.pdf`
- OpenSM man：`https://manpages.ubuntu.com/manpages/jammy/man8/opensm.8.html`
- Linux `perftest` 官方 README（参数、`--use_cuda` 含义、延迟口径、`--data_validation`、Scatter-to-CQE 故障）：`https://github.com/linux-rdma/perftest`（`https://raw.githubusercontent.com/linux-rdma/perftest/master/README`）
- NVIDIA MLNX_OFED RoCE 文档：`https://networking-docs.nvidia.com/mlnxofedswum/24.10-5.1.6.1lts/rdma-over-converged-ethernet-roce`
- NVIDIA Spectrum-X 官方页与开发者博客：
  - `https://www.nvidia.com/en-us/networking/spectrumx/`
  - `https://developer.nvidia.com/blog/turbocharging-ai-workloads-with-nvidia-spectrum-x-networking-platform/`
- NVIDIA SHARP 在网计算博客与 NCCL 缓冲注册文档：
  - `https://developer.nvidia.com/blog/advancing-performance-with-nvidia-sharp-in-network-computing/`
  - `https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/usage/bufferreg.html`
- NVIDIA Quantum-X800 官方页：`https://www.nvidia.com/en-us/networking/products/infiniband/quantum-x800/`
- Cumulus Linux RoCE / PFC / 缓冲文档：`https://docs.nvidia.com/networking-ethernet-software/cumulus-linux-512/Layer-1-and-Switch-Ports/Quality-of-Service/RDMA-over-Converged-Ethernet-RoCE/`

### IEEE / IETF / 论文与联盟规范
- RFC 3168（Explicit Congestion Notification）：`https://www.rfc-editor.org/rfc/rfc3168.html`
- RFC 8257（DCTCP，注意它是 TCP 拥塞控制，不是 RoCE CNP）：`https://www.rfc-editor.org/rfc/rfc8257.html`
- DCQCN（SIGCOMM 2015，`p523`）：`https://conferences.sigcomm.org/sigcomm/2015/pdf/papers/p523.pdf`
- Timely / PFC 相关研究（Guo et al., SIGCOMM 2016 RDMA）：`https://www.microsoft.com/en-us/research/wp-content/uploads/2016/11/rdma_sigcomm2016.pdf`
- Meta RDMA over Ethernet（SIGCOMM 2024，E-ECMP/QP scaling/Flowlet/CTS/DCQCN 实践）：`https://cs.stanford.edu/~keithw/sigcomm2024/sigcomm24-final246-acmpaginated.pdf`
- HPN（SIGCOMM 2024，阿里 Fat-tree / hash polarization）：`https://ennanzhai.github.io/pub/sigcomm24-hpn.pdf`
- CONGA（SIGCOMM 2014）：`https://people.csail.mit.edu/alizadeh/papers/conga-sigcomm14.pdf`
- STrack（SIGCOMM 2024，自适应喷洒与选择性重传）：`https://arxiv.org/pdf/2407.15266`
- Packet Spraying 影响（INFOCOM 2013）：`https://engineering.purdue.edu/~ychu/publications/infocom13_pktspray.pdf`
- Al-Fares Fat-tree（SIGCOMM 2008）：`http://ccr.sigcomm.org/online/files/p63-alfares.pdf`
- Dragonfly（ISCA 2008）：`https://static.googleusercontent.com/media/research.google.com/en//pubs/archive/34926.pdf`
- Google TPU v4（ISCA 2023）：`https://arxiv.org/abs/2304.01433`
- Llama 3 Herd of Models（网络拓扑与超订结构）：`https://arxiv.org/abs/2407.21783`
- MegaScale（NSDI 2024，故障与 flapping 工程）：`https://www.usenix.org/system/files/nsdi24-jiang-ziheng.pdf`
- Machine Learning Systems Book Vol.2（网络与集合通信模型）：`https://mlsysbook.ai/vol2/network_fabrics/network_fabrics.html` 与 `https://mlsysbook.ai/vol2/05_collective_communication/05_collective_communication.html`
- IETF AI 训练网络基准术语/方法草案（JFI/MMR 口径）：`https://www.ietf.org/archive/id/draft-calabria-bmwg-ai-fabric-terminology-03.html`

### UEC / UALink 官方现行规范与公告
- UEC 官网：`https://ultraethernet.org/`
- UEC Specification History（确认当前 1.1 版本及 1.0 时间线）：`https://ultraethernet.org/specification-history/`
- UEC 1.1 发布公告（UFH_32、INC、CSIG、PCM、UET Verbs）：`https://ultraethernet.org/ultra-ethernet-consortium-releases-specification-1-1-advancing-ai-and-hpc-networking/`
- UEC 1.0 规范 PDF：`https://ultraethernet.org/wp-content/uploads/sites/20/2025/06/UE-Specification-6.11.25.pdf`
- UEC 架构原则与设计论文：`https://arxiv.org/html/2508.08906v1`
- UALink 官方规范列表（1.0 与 2.0）：`https://ualinkconsortium.org/specification/`
- UALink 1.0 发布公告（2025-04-08）：`https://www.businesswire.com/news/home/20250408050548/en/`
- UALink 1.0 Specification Webinar：`https://ualinkconsortium.org/wp-content/uploads/2025/04/UALink-1.0-Specification-Webinar_FINAL.pdf`

### 仿真平台与可视化参考
- ASTRA-sim：`https://astra-sim.github.io/` 与 2.0 论文 `https://arxiv.org/pdf/2303.14006`
- SimAI（NSDI 2025）：`https://github.com/aliyun/SimAI` / `https://www.usenix.org/system/files/nsdi25-wang-xizheng-simai.pdf`
- HTSim：`https://github.com/Broadcom/csg-htsim`
- ATLAHS：`https://github.com/spcl/atlahs`
- ns-3：`https://www.nsnam.org/`
