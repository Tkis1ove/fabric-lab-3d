import type { EncyclopediaSection } from '../contracts';

/**
 * Fabric Lab 百科内容。
 * 面向熟悉算子、PyTorch/NCCL 调用但对网络抽象不够具体的 AI Infra 工程师。
 * 约定：GB/s 为十进制字节带宽（10^9 B/s），Gb/s 为十进制比特速率（10^9 bit/s）。
 */
/**
 * 游戏仿真终端快捷命令（与 TerminalDrawer / runCli 约定的命令集合一致）。
 * 排序前 8 条全部为只读巡检命令，方便终端侧栏直接点击执行而不改变策略状态。
 */
const GAME_TERMINAL_COMMANDS: { cmd: string; desc: string }[] = [
  { cmd: 'nvidia-smi topo -m', desc: 'GPU/NIC 优先互连矩阵（NV# / PIX / PXB / PHB / NODE / SYS）' },
  { cmd: 'lspci -tv', desc: '以树状显示 PCIe Root Port、Switch USP/DSP 桥与 EP 拓扑' },
  { cmd: 'lspci -vvv', desc: '查看 LnkSta 当前速率、DevCtl MaxPayload 与 ACSCtl（ReqRedir）' },
  { cmd: 'ibstat', desc: '查看 HCA 端口 State、Rate、Base lid 与 SM lid（判断 SM 是否就绪）' },
  { cmd: 'show gid', desc: '查看当前网卡 GID 表索引与 RoCE v1/v2 类型映射（排查 GID index）' },
  { cmd: 'show pfc', desc: '查看 PFC 各优先级暂停状态、XOFF/XON 水线与 Pause 统计' },
  { cmd: 'show ecn', desc: '查看 ECN 标记与 CNP 三段计数：np_ecn_marked → np_cnp_sent → rp_cnp_handled' },
  { cmd: 'ibdiagnet', desc: '运行全网链路诊断扫描（定位 health/BER 异常慢链并完成 diagScanned）' },
  { cmd: 'help', desc: '列出仿真终端支持的全部 CLI 命令与用法说明' },
  { cmd: 'nvidia-smi topo -mp', desc: '查看 PCIe 拓扑视角矩阵，排除 NVLink 对路径距离的掩盖' },
  { cmd: 'nvidia-smi topo -p2p r', desc: '查看 GPU 间 P2P 读能力参考（仍需结合 IOMMU/ACS 配置判断）' },
  { cmd: 'nvidia-smi topo -p2p w', desc: '查看 GPU 间 P2P 写能力参考矩阵' },
  { cmd: 'ibv_devinfo -v', desc: '查看端口能力、MTU、atomic 支持与 GID 表详情' },
  { cmd: 'show counters', desc: '查看综合端口与诊断计数器（PFC、ECN、丢包、重传等）' },
  { cmd: 'opensm', desc: '运行 Subnet Manager（OpenSM）扫描：分配 LID 并下发 LFT（等价快捷键 U）' },
  { cmd: 'ib_write_bw', desc: 'perftest RDMA Write 压测对照（按当前 GDR 策略与路径执行）' },
  { cmd: 'ib_write_bw --use_cuda=0', desc: 'perftest 参数对照：引擎以 use_cuda=0 演示强制主机内存 staging 中转路径' },
  { cmd: 'ib_read_bw', desc: 'perftest RDMA Read 压测（观察读方向在途配额与 RTT 限制）' },
  { cmd: 'nccl-tests', desc: '运行 NCCL 集合通信基准测试，查看 algbw / busbw 与协议耗时' },
  { cmd: 'nccl env', desc: '查看当前拓扑/policy 映射出的 NCCL 关键环境变量与算法配置' },
  { cmd: 'set pfc on', desc: '开启 PFC（优先级以 policy.pfcPriority 为准）' },
  { cmd: 'set pfc off', desc: '关闭 PFC 做有损对照实验（注意第 4 关要求 PFC 必须保持开启）' },
  { cmd: 'set ecn on', desc: '开启交换机出口 ECN 标记' },
  { cmd: 'set ecn off', desc: '关闭 ECN 标记（用于对比只开 PFC 时的拥塞反压）' },
  { cmd: 'set cc on', desc: '开启端侧拥塞控制闭环（如 DCQCN RP 限速与恢复）' },
  { cmd: 'set cnp-blocked off', desc: '解除 CNP 黑洞阻断（cnpBlocked=false），恢复拥塞反馈链路' },
  { cmd: 'set routing ecmp', desc: '将路由切换为标准五元组 ECMP' },
  { cmd: 'set routing eecmp', desc: '将路由切换为增强 E-ECMP（结合 BTH DestQP 熵）' },
  { cmd: 'set routing adaptive', desc: '将路由切换为自适应路由（按队列/链路状态选路）' },
  { cmd: 'set routing spray', desc: '将路由切换为逐包喷洒（未开重排时观察 GBN 重传代价）' },
];

export const ENCYCLOPEDIA_SECTIONS: EncyclopediaSection[] = [
  {
    id: 'landscape',
    category: '全局认知',
    title: '全局分层地图：四张网与三种平面',
    subtitle: '先分清数据走哪张网、谁做转发决策、谁在等最后一个字节',
    tags: ['Scale-up', 'Scale-out', '四张网', '控制面', '数据面', '同步依赖面'],
    blocks: [
      {
        heading: '为什么 AI 集群里同时存在“很多张网”',
        paragraphs: [
          'PyTorch 里一句 `all_reduce` 看起来只有一个集合通信原语，落到硬件却跨越多个物理与逻辑层级：服务器内部的 NVLink/NVSwitch 负责 GPU 间高带宽内存语义互连，PCIe 负责 CPU/DRAM、GPU、NIC、NVMe 之间的通用 I/O 与 DMA，跨服务器的 InfiniBand 或 RoCE 负责把梯度/参数分片送出机箱，存储/前端以太网负责数据加载与 checkpoint，BMC 带外管理网负责开关机、固件与硬件遥测。',
          'Scale-up（纵向扩展）与 Scale-out（横向扩展）不是营销口号，而是延迟、带宽、一致性和故障域的分界线。H100 SXM 单方向 NVLink 端口理论带宽是 450 GB/s（双向合计 900 GB/s），而 400 Gb/s 的 IB/RoCE 网口单方向只有 50 GB/s 线速；GB200 NVL72 把 NVLink 域扩到机架 72 个 GPU，跨出机架进入计算以太网/IB 时仍会遇到约一个数量级的带宽悬崖。把紧耦合的 TP 组拆到不同 NVLink 域，就是把每层多次同步硬推到慢速 Scale-out 上。'
        ],
        ascii: [
          '                    ┌────────────── 带外管理：BMC / OOB（IPMI、Redfish、SSH）──────────────┐',
          '                    │  独立故障域；数据面全挂时仍应能登录交换机/BMC 看遥测与隔离端口       │',
          '                    └──────────────────────────────────────────────────────────────┘',
          '',
          ' 节点 A（1 个 NVLink 域 / HB 域）                         节点 B',
          '  GPU0 ──NVLink──► NVSwitch ◄──NVLink── GPU1               GPU0 ──NVLink──► NVSwitch',
          '  │PCIe（BAR1 DMA）           │PCIe                       │PCIe',
          '  ▼                           ▼                           ▼',
          ' NIC0 / CX7 ◄── IB / RoCE Leaf ──► IB / RoCE Spine ──► Leaf ──► NIC0 / CX7',
          '  │                           │      Scale-out 计算后端网     │',
          '  └── PCIe ── CPU/DRAM ── NIC 存储口 ──► 存储/前端以太网（NFS/并行文件系统/S3）',
          '',
          ' 机架级例外：GB200/GB300 NVL72、Rubin NVL72 用 NVLink Switch tray 把域扩到 72 GPU；',
          ' 普通 HGX H100/B200 基板默认仍是本机 8 GPU 域，不要给普通 8 卡 H100 之间画跨机 NVLink。'
        ].join('\n')
      },
      {
        heading: '四张网各自解决什么问题',
        table: {
          headers: ['网络', '典型物理连接', '承载流量', '常见误判'],
          rows: [
            ['Scale-up 计算后端（NVLink/NVSwitch、NVLink-C2C、UALink/xGMI 等）', 'GPU↔NVSwitch、机架铜背板；CPU↔GPU C2C', 'TP/EP 紧耦合通信、机内 AllReduce/RS/AG、NVLS 多播与归约、CPU 一致性内存访问（仅 C2C 等平台支持）', '把 NVSwitch 当成跨机以太网/IB 交换机，或把 NVSwitch 的 PCIe 管理桥当成 GPU 数据通路'],
            ['Scale-out 计算后端（IB NDR/XDR、RoCEv2、UEC/UET）', 'NIC/HCA/SuperNIC → Leaf → Spine（→ Core）', '跨机 DP/FSDP 梯度 RS/AR、PP 激活 P2P、跨节点 TP/EP、集合通信消息', '以为“有 RDMA 就自动无损、自动负载均衡、自动走 GPUDirect”'],
            ['存储 / 前端网络', '存储 NIC/DPU → 以太网/IB → 存储阵列或并行文件系统', 'DataLoader、数据集分片读取、checkpoint 写入与恢复', '与训练后端共享端口/队列时，突发 checkpoint 触发拥塞反压殃及梯度同步'],
            ['BMC / 带内管理网', 'BMC 专用 RJ45 或 NC-SI、OOB 管理交换机', '开关机、固件、SEL、温度/功耗、Redfish、串口 Console；带内管理则与业务共享以太网', '只配 OOB 就能修所有数据面 hang；实际上 GPUDirect/RDMA 数据面故障常需带内接口或 UFM/带内遥测配合']
          ]
        }
      },
      {
        heading: '控制面、数据面、同步依赖面：三套因果不要揉成一团',
        paragraphs: [
          '控制面决定“能不能通信、往哪走”：PCIe 枚举与 BAR 分配、IOMMU/ACS 配置、IB 的 Subnet Manager（SM）发现拓扑并下发 LID 与 LFT、RoCE 的 IP/ARP/BGP/ECMP 与 RDMA-CM 建连、NCCL bootstrap 交换 rank/NIC/拓扑信息、SHARP Aggregation Manager 分配聚合树。控制面慢通常是毫秒到秒级，但不在稳态每个数据包的必经路径上——IB 的 SM 短暂停顿时，已下发 LFT 的交换机仍能继续转发。',
          '数据面是 payload 实际流动的逐跳路径：例如跨机 GPUDirect RDMA Write 的数据面为 `GPU_A HBM →（本地 PCIe Switch，NIC 发 MRd、GPU 回 CplD）→ NIC_A → IB/RoCE 网络 → NIC_B →（PCIe Posted MWr）→ GPU_B HBM`。控制面中 CPU proxy 写 WQE、敲 doorbell、轮询 CQE 可以仍在主机 DRAM 上活动；GDR 只承诺 payload 不在主机 DRAM 做中转拷贝，不等于 CPU 完全不参与控制。',
          '同步依赖面决定“什么时候才算完”：NCCL 集合通信的下一步计算依赖最慢 rank、最慢 channel、最慢链路上的最后一个必要字节；RDMA 本地 CQE 只证明本地 WR 完成（对 Write 而言甚至不承诺对端应用已看到数据，需按 verbs/平台可见性规则同步）。因此一条半带宽链路或一条被哈希碰撞的大象流，会把几千张健康 GPU 拖成“看起来都在跑、实际步长变慢”的 straggler 放大器。'
        ],
        callout: {
          tone: 'cyan',
          title: '读图与排障的第一反应',
          text: '看到任何通信异常，先问三件事：① payload 走的是哪条物理路径（NVLink、机内 PCIe P2P、主机 DRAM staging、还是跨机 NIC）？② 路径由谁规划（BIOS/IOMMU/ACS、OpenSM/LFT、BGP/ECMP、NCCL tuning）？③ 谁在等谁（本地 CQE、对端 RQ CQE、集合通信 barrier、还是 optimizer 消费梯度）？'
        }
      },
      {
        heading: '源码与命令入口对照',
        code: [
          '# 看 GPU/NIC 优先路径与纯 PCIe 路径（-mp 排除 NVLink 干扰）',
          'nvidia-smi topo -m',
          'nvidia-smi topo -mp',
          '# 看 PCIe 树、桥与链路当前状态',
          'lspci -tv',
          'lspci -vvv',
          '# 看 IB 端口状态、速率、LID 与 SM',
          'ibstat',
          'ibv_devinfo -v',
          '# NCCL 调试：INFO 日志 + INIT/NET/GRAPH 子系统看建图与选路',
          'NCCL_DEBUG=INFO NCCL_DEBUG_SUBSYS=INIT,GRAPH,NET python train.py'
        ].join('\n')
      }
    ],
    sources: [
      { label: 'NVIDIA HGX AI Factory 参考架构：网络物理拓扑', url: 'https://docs.nvidia.com/reference-architectures/hgx-ai-factory/networking-physical-topologies' },
      { label: 'NVIDIA NVLink 官方页面', url: 'https://www.nvidia.com/en-us/data-center/nvlink/' },
      { label: 'NVIDIA GPUDirect RDMA 官方文档', url: 'https://docs.nvidia.com/cuda/gpudirect-rdma/' },
      { label: 'NCCL 官方文档：Overview', url: 'https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/overview.html' },
      { label: 'Linux 内核官方文档：PCI Peer-to-Peer DMA', url: 'https://docs.kernel.org/driver-api/pci/p2pdma.html' }
    ]
  },
  {
    id: 'pcie-arch',
    category: '机内互连',
    title: 'PCIe 树与 TLP：从 RC 到信用池',
    subtitle: '点对点树、虚拟桥、BAR/IOVA、Posted/Non-Posted 与三种“完成”',
    tags: ['PCIe', 'TLP', 'BAR', 'IOVA', 'Posted', 'Credit', 'Replay'],
    blocks: [
      {
        heading: 'PCIe 是点到点链路组成的树，不是共享广播总线',
        paragraphs: [
          '每条 PCIe 链路只连接两个端口（上游口与下游口），一条 lane 是一对差分信号（独立 TX/RX，全双工），`x16` 就是 16 条 lane 条带化并行。Root Complex（RC）连接 CPU/内存子系统与 I/O 树；Root Port（RP）定义一个独立的 hierarchy domain。PCIe 规范只保证交换机层级内的 P2P 路由明确，跨 Root Port/跨 hierarchy domain 的 P2P 是否由 RC 转发是实现相关的（optional and implementation dependent）。',
          'PCIe Switch 在配置软件眼里不是一个单设备，而是“1 个上游端口（USP）+ 若干下游端口（DSP）+ 一组虚拟 PCI-to-PCI Bridge（Type 1）”。USP 朝 RC 方向，DSP 朝 Endpoint（EP）方向；EP（GPU、NIC、NVMe）是 Type 0 Function，既当 Requester 也当 Completer。交换机不能把一个 TLP 拆成更小的 TLP，但 RC 跨域转发 P2P 时允许拆包。Retimer 只在物理层重做信号整形与重定时，对枚举透明，不产生 Type 1 桥，也不做 TLP 路由。'
        ],
        ascii: [
          'CPU Socket 0 (NUMA 0)                         CPU Socket 1 (NUMA 1)',
          '  DRAM ◄──► RC ── Root Port (Host Bridge)        RC ── Root Port (跨 Socket 走 UPI / xGMI)',
          '                │ Gen5 x16（点到点链路）              │',
          '        ┌───────▼────────┐                    ┌─────▼────────┐',
          '        │ PCIe Switch    │                    │ PCIe Switch  │',
          '        │ USP + 虚拟桥   │                    │ USP + DSP×N  │',
          '        │ DSP0  DSP1 DSP2│                    └──┬─────┬─────┘',
          '        └───┬────┬────┬──┘                       │     │',
          '            │    │    └── DSP2 ──► NIC (EP, Type 0)   GPU   NIC',
          '            │    └──────────► GPU0 (EP, BAR0/BAR1)',
          '            └───────────────► GPU1',
          '  注：跨 Socket 的 PCIe DMA 若穿过 UPI/xGMI，路径从“纯交换机”升级为跨 RC / 跨 NUMA。'
        ].join('\n')
      },
      {
        heading: 'BDF、BAR、MMIO 与 IOVA：四种地址各归谁用',
        bullets: [
          '`BDF`（`domain:bus:device.function`，如 `0000:17:00.0`）是配置空间里的拓扑坐标。BIOS/OS 枚举时给每条总线分配 Bus 号，并写入上游桥的 Secondary/Subordinate Bus Number。Requester ID / Completer ID 用 BDF 编码。',
          '`BAR`（Base Address Register，Type 0 配置头 `0x10–0x24`）声明设备需要的 MMIO 窗口，BIOS/OS 给 BAR 分配主机物理地址窗口，并同步到上游桥的 Memory Base/Limit。NVIDIA GPU 的 **BAR1 映射显存（FB/HBM）**，是 PCIe P2P 与 GPUDirect RDMA 的目标窗口；BAR0 通常映射设备寄存器。支持 Resizable BAR 的平台 BAR1 可达数十到数百 GB，不要写死大小。',
          '`MMIO`：CPU 或另一台 PCIe 设备访问 BAR 地址，被 RC/Switch 按地址转成 Memory TLP。CPU 写 NIC 的 doorbell 寄存器就是一次普通的 Posted Memory Write TLP（常见 4B payload）；MSI/MSI-X 中断在 PCIe 上也是 Memory Write TLP。',
          '`IOVA` / DMA 地址（`dma_addr_t`）是**设备 DMA 看到的总线地址**，不保证等于 CPU 物理地址。IOMMU 开启翻译时，IOVA 经 IOMMU 页表翻译成物理地址；Linux 驱动应使用 DMA API 获得 `dma_addr_t`，不能直接拿 CPU 指针或物理地址喂给设备。'
        ]
      },
      {
        heading: '三层协议栈与 TLP 封装（Gen3/4/5 最容易抄错的字节）',
        paragraphs: [
          '事务层（TL）产生 TLP 并管理六类信用与排序；数据链路层（DLL）负责相邻两端口的可靠传输（Sequence Number、LCRC、Replay Buffer、ACK/NAK 与 UpdateFC 信用通告）；物理层（PHY）负责 LTSSM 训练、lane striping、加扰与编码。TLP 的 Sequence Number 和 LCRC 是**逐跳**的：经过 Switch 后会在出口链路重新生成；可选 ECRC（4B）才是端到端摘要。',
          'Gen3/4/5 使用 128b/130b 编码。4B 的 STP Token 已经包含 12-bit Sequence Number、11-bit TLP Length（单位 DW，**包含 1DW STP Token 自身、TLP 头、TLP 数据与 1DW LCRC**）、FCRC 与 Parity；线上不再单独发 2B Seq，正常 TLP 后面也没有 END 符号。数据块内非头非载荷开销为 `4B STP + 4B LCRC = 8B`（无 ECRC、无 Prefix），所以 3DW 无 ECRC TLP 固定开销是 `12+8=20B`，4DW 是 `24B`——不是误传的 22B。外层每 128 bit（16B）数据加 2-bit Sync Header，编码效率 `128/130≈98.46%`。x16 上 Token 按 Lane `0/4/8/12` 对齐，小 TLP 还会受 lane 槽位空隙影响。',
          'Gen6/7（64/128 GT/s PAM4）强制进入 FLIT Mode：取消 2-bit Sync Header、逐 TLP 的 STP/SDP Token 和逐 TLP/DLLP 的 LCRC/CRC，改成固定 **256B FLIT = 236B TLP 区 + 6B DLP（含固定 ACK/NAK 槽位与信用信息）+ 8B CRC + 6B FEC**。TLP 区物理上界为 `128×236/256 = 118.0 GB/s`（Gen6 x16，且还未扣 TLP 头）。1 FLIT 可以装多个 TLP，1 个 TLP 也可以跨多个 FLIT；链路一旦以 Flit Mode 训练成功，只要 LinkUp 保持，降速后也不会退回非 Flit Mode。'
        ],
        code: [
          'Gen3/4/5 单条 TLP（数据块字节视角）：',
          '  [4B STP Token（含 Seq[11:0]、Length、FCRC、Parity）]',
          '+ [可选 Prefix，每个 4B]',
          '+ [TLP Base Header：3DW=12B（地址<4GB 必须用它）或 4DW=16B]',
          '+ [Data Payload：按 DW 计槽位，First/Last DW Byte Enable 标尾字节]',
          '+ [可选 ECRC 4B] + [LCRC 4B]',
          '',
          'Gen6/7 FLIT（256B 固定）：',
          '  [236B TLP 区：连续拼接完整或部分 TLP（重格式化）] + [6B DLP] + [8B CRC] + [6B FEC]'
        ].join('\n')
      },
      {
        heading: 'Posted、Non-Posted、Completion：谁会回来',
        table: {
          headers: ['类别', '典型请求', '请求是否带数据', '是否返回事务层 Cpl/CplD', '地址/ID 路由'],
          rows: [
            ['Posted（P）', 'Memory Write（MWr）、多数 Message', '是（MWr 带 payload）', '**不返回 Cpl**。Completer 只按逐跳链路规则收包', '按 Address 路由（查桥 Memory Base/Limit / BAR）'],
            ['Non-Posted（NP）', 'Memory Read（MRd）、AtomicOp、I/O 与 Cfg 读写', 'MRd **payload=0**（Length 写想读的字节数）；AtomicOp 带操作数；IOWr/CfgWr 最多 1 DW', '**返回 Cpl 或 CplD**。一次 MRd 可对应多个 CplD，不同 Request 的完成不能合并', '请求按 Address 路由'],
            ['Completion（Cpl/CplD）', '对 NP 的响应', 'CplD 带数据；Cpl 无数据（错误状态或 IO/Cfg 写完成）', '完成本身就是响应；按 **ID 路由**回原始 Requester ID', '目的为原请求 `Requester ID`，用 `Requester ID + Tag` 匹配在途请求（Transaction ID）']
          ]
        },
        paragraphs: [
          'Cpl/CplD 头固定为 **3DW（12B）**，即使总线是 64-bit 地址也不用 4DW。字段含 `Completer ID`、`Completion Status`、`Byte Count[11:0]`（注意：**是该请求尚未完成的剩余字节数，不是本 CplD 包字节数**）、`Requester ID`、`Tag`、`Lower Address[6:0]`（本包首字节地址低 7 位）。默认未启用 Extended Tag 时每 Function 最多 32 个 outstanding NP 请求，启用后最多 256 个。Completion Timeout 是错误兜底阈值，绝不能拿来估算正常往返延迟。'
        ]
      },
      {
        heading: '六个信用池与 UpdateFC：逐跳门控，不是端到端确认',
        table: {
          headers: ['流控类别', 'Header 信用', 'Data 信用', '谁消耗'],
          rows: [
            ['Posted（P）', 'PH', 'PD', 'MWr、带数据 Message：`1 PH + ceil(payload/16) PD`'],
            ['Non-Posted（NP）', 'NPH', 'NPD', 'MRd：**仅 1 NPH，0 NPD**；AtomicOp / IOWr / CfgWr 另耗 NPD'],
            ['Completion（Cpl）', 'CPLH（CplH）', 'CPLD（CplD）', 'CplD：`1 CPLH + ceil(payload/16) CPLD`；无数据 Cpl 仅 `1 CPLH`']
          ]
        },
        bullets: [
          '1 个 Data Credit = **4 DW = 16 字节**接收缓冲空间；同一 TLP 的尾段不足 16B 也独占 1 个 credit，绝不与另一个 TLP 拼信用。1 个 Header Credit = 1 个能容纳最大规格头部（含 Digest/允许的 Prefix）的槽位，不是 1 字节。',
          'LCRC、成帧 Token/符号、DLLP 本身、链路层 ACK/重传都**不消耗**这六个 TLP 信用池。每个 VC（VC0 必有）独立维护六池；`InitFC1/InitFC2` 初始化，接收缓冲释放后用 `UpdateFC` DLLP 通告**模 2^8（头）/ 2^12（数据）累计信用上限**。PCIe 4.0+ 可用 Scaled Flow Control（×1/×4/×16）扩大可通告额度。',
          '发送 TLP 必须同时有足够 H 与 D 信用，否则 `Blocked_NoCredit`。MRd 只查 NPH，所以“NPD 耗尽”挡不住 MRd，但“对端 CPLD 耗尽”会让对端发不出读数据。'
        ]
      },
      {
        heading: 'ACK/NAK/Replay 与三种“完成”严格分开',
        paragraphs: [
          'Gen1–5 发送方把带 Seq 和 LCRC 的 TLP 放进本链路 `Replay Buffer`；相邻接收端口校验通过则择机回 ACK DLLP（可累积确认：确认 Seq=5 隐含 1–4 也已收到），失败或乱序回 NAK DLLP 触发重传。ACK 太迟导致 Replay Buffer 满，或信用耗尽，都会阻塞新 TLP；连续 4 次 replay 会发生 `Replay Number Rollover` 并使链路进入 Recovery 重训练。Gen6/7 FLIT Mode 改为 FLIT 粒度的 CRC 校验与重放（利用 DLP 内固定 ACK/NAK 槽位）。',
          '排序上也不是一条傻 FIFO：生产者-消费者规则要求同一通路上的后续 NP/Cpl 推动先前的 Posted 写（保证先写数据、后写 flag 时 flag 先被看到意味着数据已到）；但为防止死锁，Posted 必须能越过被堵住的 Non-Posted（规范 A3/A4）。`Relaxed Ordering` 允许特定写/完成越过无关写，带 RO 的 flag 写仍需推动前面的数据写。'
        ],
        callout: {
          tone: 'amber',
          title: '三个指示灯必须分开：Link-ACKed ≠ Credit-Returned ≠ Visible/Completed',
          text: '① `Link-ACKed`：相邻下一跳端口确认收到，本链路 Replay Buffer 释放——只代表到下一跳。② `FC-Credit-Returned`：下一跳接收缓冲腾出来了，UpdateFC 已回收信用——规范明确写信用返还不代表事务完成或达到系统可见性。③ `Completed / Visible`：NP 请求收齐全部 Cpl（按 Requester ID+Tag 匹配）或上层通过带正确 memory scope 的同步/fence 确认数据对目标 GPU/CPU 可见。Posted MWr 没有自己的 Cpl，要靠后续 NP/Cpl 的推进关系、doorbell 同步或 CUDA stream/event 确认。'
        },
        code: [
          '# 看设备能力（DevCap）与实际配置（DevCtl）的区别，看 ACS 与当前链路状态',
          'sudo lspci -vvv',
          '# 重点 grep：DevCtl 的 MaxPayload / MaxReadReq、ACSCtl 的 ReqRedir、LnkCap 与 LnkSta',
          "sudo lspci -vvv | grep -i -E 'ACSCtl|LnkCap|LnkSta|MaxPayload|MaxReadReq'"
        ].join('\n')
      }
    ],
    sources: [
      { label: 'PCI-SIG：PCIe 6.0 规范演进白皮书（256B FLIT、去逐包 CRC/Token）', url: 'https://pcisig.com/blog/evolution-pci-express-specification-its-sixth-generation-third-decade-and-still-going-strong' },
      { label: 'PCI-SIG：PCIe 6.0 Flit Mode / PAM4 / FEC Webinar Q&A', url: 'https://pcisig.com/blog/pcie%C2%AE-60-specification-webinar-qa-deeper-dive-flit-mode-pam4-and-forward-error-correction-fec' },
      { label: 'AMD/Xilinx WP350：Understanding Performance of PCI Express Systems', url: 'https://docs.amd.com/api/khub/documents/4uw~7uS2eK5x7lKbNdxWlw/content' },
      { label: 'Linux 内核官方文档：DMA API（dma_addr_t 与 IOMMU）', url: 'https://docs.kernel.org/core-api/dma-api.html' },
      { label: 'NVIDIA-SMI 官方文档（BAR1、链路 Current/Max、Replay Rollover）', url: 'https://docs.nvidia.com/deploy/nvidia-smi/index.html' }
    ]
  },
  {
    id: 'pcie-perf',
    category: '机内互连',
    title: 'PCIe 带宽、P2P 门禁与 IOMMU/ACS',
    subtitle: '把 Gen4/5/6/7 单向口径、读延迟瓶颈、PIX/PXB 与三种隔离机制算清楚',
    tags: ['PCIe Gen5', 'PAM4', 'Little Law', 'nvidia-smi topo', 'IOMMU', 'ACS', 'Data Direct'],
    blocks: [
      {
        heading: 'PCIe 精确带宽表：先问单向还是双向，再问 raw 还是编码后',
        paragraphs: [
          '统一公式：单向 raw 字节带宽 `BW_raw(GB/s) = 速率(GT/s) × lanes / 8`。Gen4/Gen5 是 NRZ（1 bit/UI），编码后再乘 `128/130`；Gen6/Gen7 是 PAM4（2 bit/UI，符号率减半，因此 GT/s 数字本身已经是每秒传输的比特数）。**PAM4 下绝对不要再把 64 GT/s 乘 2**——64 GT/s 表示每 lane 64 Gb/s（32 GBd × 2 bit/UI），x16 单向 raw 就是 `64×16/8 = 128 GB/s`，256 GB/s 是双向合计。'
        ],
        table: {
          headers: ['代际', '速率与编码', 'x16 单向 raw', 'x16 单向编码/FLIT 上界', 'x16 双向合计 raw（宣传口径）', '常见误写纠正'],
          rows: [
            ['PCIe 4.0', '16 GT/s NRZ，128b/130b', '32.00 GB/s', '31.51 GB/s（×128/130）', '63.02 GB/s（官方常四舍五入写 64 GB/s）', '“Gen4 x16 有 64 GB/s 单向”错；64 是双向合计约数'],
            ['PCIe 5.0', '32 GT/s NRZ，128b/130b', '64.00 GB/s', '63.02 GB/s（×128/130，精确 63.0154）', '126.03 GB/s（官方常写 128 GB/s）', 'NVLink 900 双向与 PCIe 128 双向比才是约 7× 的同口径对比'],
            ['PCIe 6.0', '64 GT/s PAM4，FLIT+FEC（32 GBd）', '128.00 GB/s', 'TLP 区字节流上界 118.0 GB/s（×236/256，未扣 TLP 头）', '256.00 GB/s（PCI-SIG 官方明确是 bidirectional）', '把 256 GB/s 当单向，或对 64 GT/s 再乘 2'],
            ['PCIe 7.0', '128 GT/s PAM4（64 GBd），FLIT+FEC；2025-06-11 正式规范', '256.00 GB/s', '若沿用 236/256 TLP 区则上界 236.0 GB/s（未扣 TLP 头）', '512.00 GB/s（1 TB/s 级双向宣传口径的精确值）', '“PCIe 7 x16 双向 1 TB/s”属于 512+512≈1.024 TB/s 量级四舍五入'],
            ['PCIe 8.0（开发中）', '目标 256 GT/s，计划 2028 发布', '目标 512.00 GB/s', '目标/草案阶段，不作当前硬件实测值', '目标 1.0 TB/s 双向（PCI-SIG 目标口径）', '截至 2026-12 仍处规范草案演进阶段，不能当现网普及带宽']
          ]
        }
      },
      {
        heading: 'MPS、MRRS、RCB 与 4KB 边界：两次独立切片',
        bullets: [
          '**MPS（Max Payload Size）**：限制发送方单个带数据 TLP 的 payload（128/256/512…4096B），路径共同编程值取最小公共上限。看 `lspci -vv` 要看 `DevCtl: MaxPayload`（实际配置），不能只看 `DevCap`（硬件能力）。',
          '**MRRS（Max Read Request Size）**：限制请求方单个 MRd 的读取长度（最大 4096B）。**MPS 不限制 MRd 长度**——MPS=128B 的设备仍可发 512B MRd，只是 Completer 要回多个 ≤MPS 的 CplD。',
          '**RCB（Read Completion Boundary）**：Completer 切分读完成的对齐边界。Root Complex 的 RCB 常为 **64B 或 128B**，其他元素（如 Endpoint GPU）固定 **128B**。同一请求的所有 CplD 之和等于请求字节数，且不同请求不能合并完成。',
          '**4KB 边界**：任何 Memory 请求都不能跨越 4KB 页边界，切片长度必须取 `min(MPS 或 MRRS, 4096 - (addr mod 4096))`，首/尾不足整 DW 用 Byte Enable。'
        ],
        table: {
          headers: ['Gen4/Gen5 组包上界算例（无 ECRC/Prefix）', '头 H', 'P', '数据块效率 P/(H+P+8)', 'Gen4 x16 载荷上界', 'Gen5 x16 载荷上界'],
          rows: [
            ['MWr 3DW，MPS=128B', '12B', '128B', '86.49%', '27.25 GB/s', '54.50 GB/s'],
            ['MWr 4DW，MPS=128B', '16B', '128B', '84.21%', '26.53 GB/s', '53.07 GB/s'],
            ['MWr 4DW，MPS=256B', '16B', '256B', '91.43%', '28.81 GB/s', '57.61 GB/s'],
            ['MWr 4DW，MPS=512B', '16B', '512B', '95.52%', '30.10 GB/s', '60.19 GB/s'],
            ['CplD（RCB=64）', '12B', '64B', '76.19%', '24.01 GB/s', '48.01 GB/s'],
            ['CplD（RCB=128）', '12B', '128B', '86.49%', '27.25 GB/s', '54.50 GB/s']
          ]
        }
      },
      {
        heading: '为什么读方向经常比写方向慢：Little’s Law 与 100% 纯开销 MRd',
        paragraphs: [
          '写方向主要是 Posted MWr：payload 大（MPS 可到 256/512B），反向只需要在全双工反方向链路上跑轻量 ACK/UpdateFC DLLP，不直接挤占正向 MWr 字节。读方向完全不同：MRd 本身 **payload=0**，每个 MRd 在 Gen4/5 数据块里也要占 `STP 4B + 头 12/16B + LCRC 4B = 20/24B`，是 100% 协议开销；返回数据又可能被 RC 的 `RCB=64B` 切成小包 CplD（开销占 23.8%，还没扣 MRd、SKP、UpdateFC 和 lane 空隙）。',
          '更关键的是读需要“用并发掩盖延迟”。Little’s Law 给出硬上限：`可达读吞吐 ≤ 允许的最大在途字节数 / 端到端往返时间 RTT`。例如链路往返+排队 RTT=2 µs，若 outstanding 配额只允许 64 KB 在途，则吞吐上限只有 `64 KB / 2 µs ≈ 32 GB/s`；跨 Root Port 或跨 UPI 后 RTT 拉长到 6 µs，在途配额不涨，吞吐立刻掉 3 倍。同时受限于扩展 Tag 数（32/256）、NIC/GPU DMA 引擎队列深度、RC/completer 的 NP 接收窗口以及 IOTLB miss 页表遍历延迟。'
        ],
        code: [
          '# 概念算式（单位先统一成字节与秒）',
          'B_dp <= min(B_coded_link, B_switch_fabric, OutstandingBytes / RTT)',
          '# 例：MRRS=512B，在途 Tag=64 → OutstandingBytes≈32KB；RTT=1us 时理论读上限仅 32GB/s',
          '# 同机 GDR 发送（NIC 读 GPU HBM）：NIC_A 发 PCIe MRd → GPU 回 CplD → NIC 按网络 MTU 再切包',
          '# 跨机 GDR 接收（NIC 写 GPU HBM）：网络包到 NIC_B → NIC_B 按 PCIe MPS 发 Posted MWr → GPU BAR1'
        ].join('\n')
      },
      {
        heading: '`nvidia-smi topo -m` 代号逐个核准（含容易被漏掉的 NODE）',
        table: {
          headers: ['代号', 'NVIDIA 官方定义', '物理路径与性能含义'],
          rows: [
            ['NV#', '连接跨过 `#` 条绑定的 NVLink', '走 NVLink/NVSwitch，不经过 PCIe；`NV18` 常见 HGX H100 满配 18 链路。`-m` 优先显示 NVLink，会掩盖 PCIe 距离'],
            ['PIX', 'Connection traversing a single PCIe switch', '只跨 1 个 PCIe Switch，**不经过 USP 上联和 Root Port/Host Bridge**，不抢占上联带宽，是最佳 PCIe P2P'],
            ['PXB', 'Connection traversing multiple PCIe switches, without crossing a PCIe Host Bridge', '跨多个 PCIe Switch，但不跨 PCIe Host Bridge（同一 Root Complex 层级域内，仍可能走 USP 上联）'],
            ['PHB', 'Connection traversing PCIe as well as the PCIe Host Bridge', '跨 PCIe 与 PCIe Host Bridge（通常即 CPU/RC 一侧 Host Bridge）。指穿过 Host Bridge 硬件路径，**不是 CPU 核心做 memcpy**'],
            ['NODE', 'Connection traversing PCIe as well as the interconnect between PCIe Host Bridges within a NUMA node', '跨 PCIe 以及**同一 NUMA 节点内部** PCIe Host Bridge 之间的互连；说明“同 NUMA”也不等于 PIX/PXB'],
            ['SYS', 'Connection traversing PCIe as well as the SMP interconnect between NUMA nodes', '跨 PCIe 以及跨 NUMA 节点的 SMP 互连（Intel UPI/QPI、AMD xGMI/Infinity Fabric），延迟高且与跨 socket 访存争用'],
            ['LOC', '（设备自身）', '设备与自身（本卡自测）；`NCCL_P2P_LEVEL` 中另有 LOC/NVL/PIX/PXB/PHB/NODE/SYS 距离门槛']
          ]
        },
        code: [
          'nvidia-smi topo -m        # 优先路径（有 NVLink 时显示 NV#）',
          'nvidia-smi topo -mp       # 只看 PCI 连接，排除 NVLink 掩盖',
          'nvidia-smi topo -p2p r    # PCIe P2P 读能力矩阵',
          'nvidia-smi topo -p2p w    # PCIe P2P 写能力矩阵',
          'nvidia-smi topo -p2p p    # PCIe P2P 能力（官方提醒：显示 OK 不等于 IOMMU 模式一定安全）',
          'nvidia-smi topo -p2p n    # NVLink P2P 能力矩阵',
          '# 官方完整矩阵还区分 PIX/PXB/PHB/NODE/SYS；NCCL 的 NCCL_P2P_LEVEL 默认策略按距离选择 P2P 或 SHM 回退'
        ].join('\n')
      },
      {
        heading: 'IOMMU、ACS、Host Bounce 是三种完全不同的机制',
        table: {
          headers: ['机制', '本质与位置', '是否复制 payload', '对 P2P / GDR 的影响'],
          rows: [
            ['IOMMU（VT-d / AMD-Vi / SMMU）', 'RC/Host Bridge 侧硬件地址翻译（IOVA→PA）与权限隔离（IOTLB 缓存页表）', '**不复制数据**', 'DMA TLP 需到翻译代理；1:1（`iommu=pt`）与翻译模式的性能/兼容性不同。IOMMU 映射与 SWIOTLB bounce buffer 是两回事'],
            ['ACS（Access Control Services）', 'Switch DSP / Root Port / 多功能设备上的路由与隔离控制位', '**不复制数据，但强制改路由或拦截**', '`ReqRedir`（bit2）把同交换机内本可直转的 P2P 强推上游到 RC；`CmpltRedir`（bit3）重定向 Cpl；`SrcValid`（bit0）只是源总线校验，不等于 P2P 被重定向'],
            ['CPU / SWIOTLB Bounce / SHM Staging', '软件或 DMA 把 payload 先搬进主机 DRAM 暂存区，再二次搬出', '**真复制 1~2 次 payload**，消耗 DRAM 带宽', '零拷贝变两跳主机内存中转（`hostStagingRatio` 可到 2），跨 NUMA 时更糟']
          ]
        },
        paragraphs: [
          'Linux `p2pdma` 默认规则：P2P 路径若只经过 PCIe Switch 且不越过 Host Bridge，并且 ACS 未阻止/重定向，内核允许 P2P；一旦到达 Host Bridge（跨 Root Port 或同 RP hairpin 回折），规范不保证跨域路由，内核默认阻止，除非平台在 allow-list（已知可靠 Host Bridge）。',
          'NVIDIA CUDA / GDR 官方规则要分开记：① Linux **裸金属**上 CUDA/display 驱动不支持处于地址翻译模式的 IOMMU 下的 PCIe P2P（需 `iommu=off` 或 `iommu=pt` 1:1 透传；驱动可能禁 P2P 回退 SHM 或警告静默数据损坏风险）；Windows 无此限制，Grace 等平台 SMMU 规则按平台指南执行。② **虚拟机 PCIe 直通（VFIO）**时 IOMMU 应开启，VM 内需要 ACS 维持隔离（“关 ACS 扩容 IOMMU group”会削弱隔离）；NCCL 官方明确写 VM 里要发挥 P2P 性能需网卡支持并开启 **ATS（Address Translation Services）**——设备侧先向 IOMMU 请求地址翻译缓存（ATC），发出带 `AT=Translated` 的 TLP，避免每个 P2P 包都卡在集中翻译瓶颈。③ GDR 官方文档要求 GPUDirect RDMA 所见的物理地址在各 PCI 设备视角一致，传统模式下不兼容非 1:1 翻译的 IOMMU（关闭或 passthrough）。',
          '裸金属上关 ACS ReqRedir（如内核参数 `disable_acs_redir=`）能恢复 PIX 直转，但代价是扩大 IOMMU group、削弱虚拟机/多租户隔离；生产虚拟化不能为了跑分粗暴全局关 ACS。'
        ],
        callout: {
          tone: 'violet',
          title: '现代特例：Grace Blackwell + ConnectX-8 的 Data Direct（DD）独立 PCIe Function',
          text: 'GB200 等平台 GPU 与 CX8 之间通过 PCIe Gen6 x16 做 P2P DMA。Grace CPU 不支持 PCIe ATS，因此 CX8 提供 Data Direct Interface，并把真正做 P2P DMA 的逻辑放在独立于主 NIC `NET-PF` 的另一个 PCIe function（DD）里，且 DD 与 GPU 位于同一棵 PCIe 子树。官方实测样例中 `NET-PF = 0000:03:00.0`（对外网络端口与主 RDMA 控制接口在 0000 域），而 `RDMA DMA Function (DD) = 0009:03:00.0` 与 `GPU = 0009:06:00.0` 同在 0009 子树。排障时只按 `ibv_devices` 看到的 NET-PF BDF 去 `lspci` 找 GPU，会误判为跨域；同时 ACS 也不能一刀切全关，NVIDIA 指南要求用官方 `rdma_topo topo` / `rdma_topo check` 生成并校验按桥角色区分的 `config_acs`（不同桥分别组合 Source Validation、Upstream Forwarding、ReqRedir 等位），并移除冲突的旧 `nvidia-acs-disable` 包。'
        },
        code: [
          '# 平台与 IOMMU / P2P 排障命令组合',
          'lspci -tv',
          "sudo lspci -vvv | grep -i -E 'ACSCtl|LnkCap|LnkSta|MaxPayload|MaxReadReq'",
          'cat /proc/cmdline',
          "dmesg | grep -i -E 'iommu|dmar|default domain'",
          'lsmod | grep nvidia-peermem   # 新内核 + 开源驱动走 DMA-BUF 时可不需要该模块',
          '# 查 GPU / NIC 的 NUMA 亲和与 IOMMU group（BDF 换成实际设备）',
          'cat /sys/bus/pci/devices/0000:17:00.0/numa_node',
          'readlink /sys/bus/pci/devices/0000:17:00.0/iommu_group',
          '# GDR 与 P2P 微基准',
          'ib_write_bw --use_cuda=0 <peer_ip>',
          'nvbandwidth'
        ].join('\n')
      }
    ],
    sources: [
      { label: 'PCI-SIG：PCIe 6.0 规范发布说明（明确 256 GB/s 为双向）', url: 'https://pcisig.com/blog/pcie%C2%AE-60-specification-released-members-double-bandwidth-next-generation-applications' },
      { label: 'PCI-SIG：PCIe 7.0 正式规范于 2025-06-11 发布（128 GT/s）', url: 'https://pcisig.com/pcie-70-specification-now-available-pci-sig-members' },
      { label: 'NVIDIA GPUDirect RDMA 官方文档（IOMMU 1:1、PCIe Switch/CPU/QPI 路径、BAR1）', url: 'https://docs.nvidia.com/cuda/gpudirect-rdma/' },
      { label: 'CUDA Programming Guide：Multi-GPU Systems（裸金属 IOMMU、VM/VFIO/ATS、ACS、Scope）', url: 'https://docs.nvidia.com/cuda/cuda-programming-guide/03-advanced/multi-gpu-systems.html' },
      { label: 'NVIDIA Grace Blackwell + CX8 Data Direct GPUDirect RDMA 官方指南', url: 'https://docs.nvidia.com/multi-node-nvlink-systems/grace-blackwell-cx8-gpudirect-rdma-guide/platform_software_and_configuration.html' },
      { label: 'NVIDIA NCCL Troubleshooting：GPU Direct（ACS、VM、ATS、nvbandwidth）', url: 'https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/troubleshooting/gpu_troubleshooting.html' }
    ]
  },
  {
    id: 'nvlink',
    category: 'Scale-up 互连',
    title: 'NVLink / NVSwitch / C2C 与开放 Scale-up',
    subtitle: '双向口径、crossbar 条带化、NVLink 网络隔离、NVLS 与 UALink 全景',
    tags: ['NVLink 4/5/6', 'NVSwitch', 'IMEX', 'NVLink-C2C', 'UALink', 'xGMI'],
    blocks: [
      {
        heading: '代际参数表：所有数字同时写清单向与双向',
        table: {
          headers: ['代际 / 代表平台', '单条 NVLink（双向 / 单向）', '每 GPU 链路数', '每 GPU 端口总带宽（双向 / 单向）', '典型物理 NVLink 域', '关键细节'],
          rows: [
            ['NVLink 3（A100 SXM）', '50 / 25 GB/s', '12', '600 / 300 GB/s', 'HGX/DGX A100 本机 8 GPU（6 颗二代 NVSwitch）', '每向 4 对差分线；NVSwitch 只在本机域'],
            ['NVLink 4（H100 SXM，HGX/DGX）', '50 / 25 GB/s', '18', '900 / 450 GB/s', '本机 8 GPU；特殊外部 NVLink Switch System / DGX GH200 可扩到 256 GPU（2:1 taper）', '**单条带宽与 NVLink3 相同（25 GB/s/向）**，但每向差分对从 4 减到 2，靠链路数 12→18 把总量从 600 提到 900 GB/s；H100 PCIe 卡版本标称 600 GB/s 双向而非 900'],
            ['NVLink 5（B200/B300、GB200/GB300 NVL72）', '100 / 50 GB/s', '18', '1,800 / 900 GB/s（1.8 TB/s 双向）', 'HGX B200 本机 8 GPU；GB200 NVL72 机架 72 GPU（NVL36 为 36）', 'GB200 NVL72 用 9 个 Switch tray（共 18 颗交换 ASIC）、铜背板，每 GPU 18 链路各连一颗 ASIC；72×1.8≈130 TB/s 是所有端口双向注入加总'],
            ['NVLink 6（Rubin 代平台，官方页标 Preliminary）', '按 3,000 GB/s 总量与 36 链路折算约 83.3 GB/s 双向 / 41.7 GB/s 单向（端口总量口径优先）', '36', '3,000 / 1,500 GB/s（3 TB/s 双向）', 'Vera Rubin NVL72：72 GPU', 'NVIDIA NVLink 当前官方页写 NVLink6 `3,000 GB/s`、最大链路数 `36` 并标 `Preliminary specifications`；NVL72 Rubin 官方页当前写机架总 NVLink `216 TB/s`（=72×3 TB/s）']
          ]
        },
        callout: {
          tone: 'amber',
          title: '规格口径课：为什么早期新闻稿写 3.6 TB/s / 260 TB/s，现在官网写 3.0 TB/s / 216 TB/s？',
          text: 'CES 2026 早期 Vera Rubin 新闻稿曾给每 GPU 3.6 TB/s 双向、NVL72 总 260 TB/s（72×3.6=259.2 TB/s 四舍五入）的旧 preliminary 目标；截至 2026-12，NVIDIA NVLink 官方页与 Vera Rubin NVL72 页面给出的是 3,000 GB/s（3 TB/s）双向、36 链路、整机架 216 TB/s（仍带 Preliminary 标记）。这不是“矛盾就任选喜欢的数字”，而是工程查规格的三条纪律：① 看页面/文档的发布或更新日期与产品状态（正式量产 vs preliminary）；② 确认单向还是双向、单链路还是每 GPU 端口总和、单 GPU 注入加总还是任意一对可用带宽；③ 引用时写明出处版本，建模与压测按同一口径对比。同样，“NVLink 比 PCIe Gen5 快 14×”常拿 NVLink 双向 1.8 TB/s 去比 PCIe 双向 128 GB/s 或单向 64 GB/s 的混口径，严谨比较应双向对双向（1.8 TB/s vs ~126 GB/s ≈ 14.3× 或 Gen5 raw 双向 128 → 14.1×）且明确写出。'
        }
      },
      {
        heading: 'NVSwitch 是 non-blocking crossbar，不是 8 卡两两拉直连线',
        paragraphs: [
          '物理拓扑不是“GPU0 拉 7 根线直连其他 7 张卡”，而是 `GPU_A NVLink 端口 → NVSwitch ASIC 内部 crossbar → NVLink → GPU_B`。HGX H100 的 18 条链路按约 `5/4/4/5` 或 `4/4/5/5` 分布到 4 颗三代 NVSwitch，HGX B200/B300 的 18 条按 `9+9` 连到 2 颗四代 NVSwitch；驱动/NCCL 把多条 stream/channel 条带化（striping）到不同链路与不同交换芯片上，获得整机无阻塞聚合带宽。`4/4/5/5` 是到各交换芯片的布线数，不是把 8 张卡隔成四个小簇。',
          'PCIe 树上的可见性随代次变化：HGX H100 的 4 颗 NVSwitch 在主机 PCIe 树上以 Bridge（示例 Device 22a3）出现，但它们的 PCIe 接口只用于管理/控制，**GPU 间 NVLink 数据绝不沿 PCIe 树穿过 NVSwitch PCI bridge**；HGX B200/B300 的 NVSwitch 不再作为 PCIe 设备出现在主机 PCIe 树上，而是通过基板上的 CX7 Bridge 设备管理。',
          'NVSwitch 是 crossbar 也不代表多对一不排队：多张 GPU 同时向同一目的 GPU 发送时，仍受目的端 NVLink 端口注入/接收容量和内部仲裁约束。'
        ]
      },
      {
        heading: 'NVLink 也有包/flit、信用流控和重传；但不是 PCIe TLP',
        paragraphs: [
          '“NVLink 是内存语义所以没有包”是误区。NVIDIA Hopper 官方博客明确把 NVLink 定义为包含链路错误检测与 packet replay 机制的 lossless GPU-to-GPU 互连；DCGM 计数器里长期存在 CRC FLIT、CRC data、replay、recovery 计数。NVLink 有自有包/flit 格式、地址/端口路由和 CBFC（Credit-Based Flow Control）：发送端只有持有下一跳可用缓冲信用才注入包（`持有 credit → 发包 → 对端消费并回收信用`），避免以太网 PFC 那种队列先涨满再事后叫停的反压；NVLink 6 官方弹性博客也专门讲 CBFC 与多层重传/隔离机制。',
          '对比 PCIe：NVLink 承载 GPU 线程原生 load/store/atomic、CUDA P2P 指针、NVSHMEM PGAS put/get/atomic 与 multicast（`multimem` 类操作）；寻址不走 BDF/BAR/六信用池（PH/PD/NPH/NPD/CPLH/CPLD），也不走 PCIe DLLP。普通 GPU 间 NVLink 也不是 CPU cache-coherent SMP：CUDA P2P 访问要先通过 UVA peer access、CUDA IPC 或 VMM `cuMemMap` 建映射，跨设备线程同步与原子操作必须遵守 CUDA memory model 的 `thread_scope_system` 等规则。'
        ]
      },
      {
        heading: 'NVLink Network、地址隔离、IMEX/MNNVL 与 NVLink-C2C',
        bullets: [
          '**单机常规 NVLink vs NVLink Network**：单机常规 NVLink 使用共享地址空间/GPU 物理地址路由；跨 OS 节点的 NVLink Network（NVLink Switch System / MNNVL）引入独立网络地址空间与地址转换硬件，把网络地址空间与各 GPU 私有地址空间相互隔离，并支持分区（PKEY/Partition）隔离。4 代 NVSwitch 起由 NVLink Subnet Manager（NVLSM）/Fabric Manager 分配 LID、计算并下发交换转发表、管理 Partition。',
          '**物理连通 ≠ 跨 OS 指针可解引用**：在同一物理 NVLink 域但跨不同 OS 实例访问内存，需要 **IMEX**（NVIDIA IMEX 守护服务，`nvidia-imex`）配合 VMM Fabric Handle（`CU_MEM_HANDLE_TYPE_FABRIC`）；NCCL 官方要求 MNNVL（Multi-Node NVLink）所在全部节点处于已正确配置且运行正常的 IMEX 域。单机内进程间则常用 CUDA IPC 或 UVA `cudaDeviceEnablePeerAccess`。',
          '**NVLink-C2C（Chip-to-Chip）不是 GPU-GPU NVSwitch 链路**：Grace Hopper / Grace Blackwell 中 Grace CPU 与其直连 GPU 之间走 NVLink-C2C，标称 900 GB/s 双向（450 GB/s/向），是硬件一致性（hardware-coherent）互连，支撑 Grace 的 coherent CPU memory 扩展等能力。GB200 compute tray 内是 1 个 Grace CPU 通过 C2C 分别直连本 Superchip 的 2 个 Blackwell GPU（每 tray 2 Grace + 4 GPU），不要画成两颗 Grace 之间靠 C2C 互连。'
        ]
      },
      {
        heading: 'NVLS 与 NVLSTree：一字之差，跨机路径完全不同',
        table: {
          headers: ['算法名', 'NVLink 域内', '跨节点部分', '硬件前提与带宽口径'],
          rows: [
            ['NVLS（NCCL 算法）', 'NVSwitch 内 NVLink SHARP 归约 + 硬件 multicast', '通常配合 CollNet / **IB SHARP** 在 IB 网络内继续归约分发', '需三代 NVSwitch+（NVLink4 / Hopper 起）做域内卸载；跨机走 CollNet/IB SHARP 时跨机部分需 IB SHARP 环境'],
            ['NVLSTree', 'NVLink SHARP（域内归约与多播分发）', '普通跨节点 **Tree**（Reduce/Broadcast 树），**不依赖 IB SHARP**', '可在 RoCE 以太网上用机内 NVLS + 跨机 Tree；跨机部分仍占网络链路，不会像全 SHARP 那样把跨机物理字节也归约成 1 份']
          ]
        },
        paragraphs: [
          'NVSwitch 内做 NVLS 时，每个端点向 NVSwitch 发一次输入（约 `S`）并接收一次归约结果（约 `S`），进出端点合计约 `2S`，而 Ring AllReduce 端点发送与接收各约 `2(N-1)/N·S`（合计约 `4(N-1)/N·S`）。收益来自少传重复数据、一次多播分发多方和交换机内并行归约省 SM，**不是把 NVLink 物理端口线速乘 2**。NCCL ≥2.17 的 `NVLS`、`NVLSTree` 都使用 NVLink SHARP，`NCCL_NVLS_ENABLE` 默认 `2`（自动检测）。'
        ]
      },
      {
        heading: '开放 Scale-up：UALink 1.0 / 2.0 与 AMD xGMI / Infinity Fabric',
        paragraphs: [
          'UALink（Ultra Accelerator Link）是面向多厂商 AI 加速器的开放 Scale-up 互连标准。UALink 1.0（200G）规范于 **2025-04-08** 批准公开：信令速率 200G/lane（物理信令 212.5 GT/s PAM4 编码后有效 200G 口径），端口宽度支持 `x1 / x2 / x4`，单端口可达 **800 Gbps**（x4×200G），单个 pod 最多连接 **1024 个加速器**，一个加速器可通过多个端口扩展带宽。协议栈上层为 UPLI（UALink Protocol Layer Interface），承载内存语义 load/store/atomic 类请求。'
        ],
        table: {
          headers: ['UALink 1.0 机制', '精确参数与效率', '为什么这样设计'],
          rows: [
            ['TL（Transaction Layer）flit', '64B TL flit = 16 个 4B sector，可拆成两个 32B half-flit；压缩请求 8B、非压缩请求 16B；官方 webinar 示例效率 **92.3% / 95.2%**', '请求头压缩 + half-flit 打包减少小包头部浪费，提高小内存事务有效载荷比例'],
            ['DL（Data Link）flit', '固定 **640B** = 3B FLIT header + 5B segment header + 628B 数据 + 4B CRC；数据区效率 `628/640 = 98.125%`', '链路层以 segment 聚合 TL 流量，固定大 flit 提升链路效率并配合链路级重传'],
            ['可靠性与流控', 'link-level replay（链路级重放）+ 信用/链路层重传机制', 'Scale-up 内存语义不能靠“丢包后上层重算”兜底，需要在相邻链路快速纠错恢复']
          ]
        },
        bullets: [
          '**UALink 2.0 家族（截至 2026-12 官网规范列表）**：官网 `ualinkconsortium.org/specification/` 当前列出 **UALink Common 2.0**——引入 In-Network Compute（在网计算）能力，并定义集中管理平面（使用 gNMI / YANG / SAI / Redfish 等标准管理接口）；同时把链路/物理规范拆分为独立的 **Data Link 2.0** 与 **Physical 2.0** 文档演进，便于支持新物理层与更高速率演进。引用 2.0 特性时要区分 Common、Data Link、Physical 哪一份文档，以及设备固件实际支持的版本。',
          '**xGMI / Infinity Fabric（AMD）**：AMD 的 GPU 间 scale-up 链路常以 xGMI（eXternal Global Memory Interconnect，MI250/MI300 系列 OAM 模组间的 xGMI 链路）或 CPU 间/SoC 级 Infinity Fabric 称呼。它与 Infinity Fabric 架构同源但定位不同：CPU socket 间 Infinity Fabric/xGMI 也承担 NUMA 一致性互连，不能看到 `SYS` 或 Infinity Fabric 字样就当成与 NVLink Switch 相同的 GPU 专用交叉开关；带宽取决于具体 MI 系列与链路数配置（如 MI300X 平台 8 卡 OAM 互联拓扑）。'
        ],
        code: [
          '# 查 NVLink 状态与错误/重传计数（NVIDIA-SMI / DCGM 视角）',
          'nvidia-smi topo -m',
          'nvidia-smi nvlink --status',
          'nvidia-smi -q -d NVLINK',
          '# 注意：nvidia-smi -q 里 Tx/Rx 字节速率与链路重放计数要按时间差分求速率，不看累计快照值下结论'
        ].join('\n')
      }
    ],
    sources: [
      { label: 'NVIDIA NVLink 官方规格页（NVLink4/5/6 带宽与链路数、Preliminary 标注）', url: 'https://www.nvidia.com/en-us/data-center/nvlink/' },
      { label: 'NVIDIA Vera Rubin NVL72 官方页（当前 216 TB/s 机架 NVLink）', url: 'https://www.nvidia.com/en-us/data-center/vera-rubin-nvl72/' },
      { label: 'NVIDIA Hopper Architecture In-Depth（NVLink4 25 GB/s/向×18、NVLink Network 地址隔离、无损 replay）', url: 'https://developer.nvidia.com/blog/nvidia-hopper-architecture-in-depth/' },
      { label: 'NVIDIA Fabric Manager 用户指南（NVSwitch 拓扑、H100/B200 PCIe 可见性、NVLSM 与 Partition）', url: 'https://docs.nvidia.com/datacenter/tesla/fabric-manager-user-guide/index.html' },
      { label: 'UALink Consortium 官方规范列表（1.0、Common 2.0、Data Link/Physical 2.0）', url: 'https://ualinkconsortium.org/specification/' },
      { label: 'UALink 1.0 Specification Webinar（官方 UPLI / TL flit / DL flit 参数与效率）', url: 'https://ualinkconsortium.org/wp-content/uploads/2025/04/UALink-1.0-Specification-Webinar_FINAL.pdf' }
    ]
  },

  {
    id: 'verbs',
    category: '传输与编程接口',
    title: 'RDMA Verbs 完全指南',
    subtitle: '对象生命周期、WQE/Doorbell、Inline 与 imm_data、QP 状态机、重试与可见性',
    tags: ['ibverbs', 'QP 状态机', 'MR 权限', 'Inline', 'imm_data', 'RNR', 'CQ Overrun'],
    blocks: [
      {
        heading: '对象关系与销毁逆序：谁引用谁，谁最后死',
        ascii: [
          'Device Context（ibv_open_device；端口 port_num 从 1 开始）',
          ' ├── PD（ibv_alloc_pd：保护域 / 隔离命名空间）',
          ' │    ├── MR（ibv_reg_mr：addr/length/access → lkey 本地用、rkey 给对端用）',
          ' │    ├── AH（ibv_create_ah：AV 路径属性；RC/UC 在 RTR 绑入 QP，UD 每个 Send WR 指定）',
          ' │    ├── SRQ（ibv_create_srq：可选，多个 QP 共享接收缓冲池）',
          ' │    └── QP（ibv_create_qp：SQ + RQ，qp_num，qp_type=RC/UC/UD，cap，sq_sig_all）',
          ' └── CQ（ibv_create_cq：可绑 completion channel；QP 的 SQ→send_cq、RQ→recv_cq，可多 QP 共享）',
          '',
          '安全销毁顺序（严格按依赖逆序，且先停在途业务）：',
          ' 停发并收完在途 CQE → 销毁 QP（必要时先退出多播组）→ 销毁 CQ 与 SRQ → dereg MR → dealloc PD → close context'
        ].join('\n'),
        table: {
          headers: ['对象', '关键职责', '最容易踩的规则'],
          rows: [
            ['PD', '限制 QP、MR、AH、SRQ 只能在同一保护域内协作', 'rkey/lkey 数值碰巧对但跨 PD 仍报 `LOCAL_PROT` / `REM_ACCESS` 类错误；PD 还有子对象关联时 `ibv_dealloc_pd` 失败'],
            ['MR', '把用户虚拟地址范围注册给 HCA：pin 页、固定 VA→PA/总线映射、写 MTT 页表、赋权限', 'lkey 用于本地 SGE 地址检查；rkey 是交给对端的访问令牌，不是地址本身；pin 太多耗尽可分页内存，GPU BAR pin 单次可达毫秒级，框架用注册缓存 + lazy unpin'],
            ['QP', 'SQ（发请求）+ RQ（收请求/落点描述），创建后处于 RESET；容量 cap 会被驱动上调到实际分配值', '一旦关联 SRQ，QP 自带 RQ 不再使用，必须改用 `ibv_post_srq_recv`，否则行为未定义'],
            ['CQ', '接收 CQE，用户用 `ibv_poll_cq` 取走后即移除；可共享（靠 WC 的 `qp_num` 区分本地哪条 QP）', 'QP 还引用 CQ 时不能销毁 CQ；消费不及时会 CQ overrun，CQ 及关联队列进入错误状态'],
            ['SRQ', '按所有连接“总体的最坏并发”预投缓冲，省掉每 QP 各投一份最坏内存', '一个突发对端会抽空共享池使所有挂该 SRQ 的 QP 面临 RNR；`srq_limit` 低水位事件触发后自动 disarm，补货后须重新设置'],
            ['AH', '封装路径属性 AV：port_num、dlid/sl、is_global、GRH（dgid、sgid_index、hop_limit、traffic_class、flow_label）', '有未完成 WR 引用某 AH 时不能修改或销毁它；UD 每个 Send WR 还要填 `remote_qpn` 与 `remote_qkey`']
          ]
        }
      },
      {
        heading: 'MR access 权限矩阵：LOCAL_WRITE 比直觉更重要',
        paragraphs: [
          'MR 本地读权限始终开启；需要显式授予的是 `LOCAL_WRITE`、`REMOTE_WRITE`、`REMOTE_READ`、`REMOTE_ATOMIC`。`ibv_reg_mr(3)` 铁律：**只要设置 `REMOTE_WRITE` 或 `REMOTE_ATOMIC`，就必须同时设置 `LOCAL_WRITE`**（否则注册/权限组合非法）。但还有两类高频遗漏：',
          '① 接收端 `ibv_post_recv` 给出的本地落点 SGE（包括承接对端 Send 和对端 Write-with-Imm 本地通知关联的缓冲，以及 UC/UD Send 接收）必须开 `LOCAL_WRITE`——因为**本端 HCA** 要把网络数据 DMA 写进这块内存；② `RDMA_READ` 的本地结果 SGE 也是本端 HCA 的写入目标，同样必须开 `LOCAL_WRITE`，尽管操作名叫“读远端”。给只读权限的 buffer 投接收 WQE，典型结果是 `IBV_WC_LOC_PROT_ERR`。对端单边访问还需要目标 QP 在 INIT 时配置 `IBV_QP_ACCESS_REMOTE_WRITE / REMOTE_READ / REMOTE_ATOMIC` 与 MR 权限同时放行（两道门）。'
        ],
        code: [
          '// 正确示例：对端可写、可原子，本地接收/HCA 也可写',
          'ibv_mr *mr = ibv_reg_mr(pd, buf, size,',
          '    IBV_ACCESS_LOCAL_WRITE | IBV_ACCESS_REMOTE_WRITE | IBV_ACCESS_REMOTE_ATOMIC);',
          '// RDMA Read 本地落点：SGE 用 mr->lkey，远端地址用对端 VA + mr->rkey；',
          '// 若本端 buf 没 LOCAL_WRITE → IBV_WC_LOC_PROT_ERR。'
        ].join('\n')
      },
      {
        heading: '从 ibv_post_send 到 HCA：WQE、DBR、UAR、Doorbell 三步链',
        paragraphs: [
          '慢路径（`ibv_open_device`、`ibv_reg_mr`、`ibv_create_qp/cq`、`ibv_modify_qp`）经 libibverbs 进内核驱动与固件命令通道，建立 QPC/CQC/MTT 并 mmap UAR；稳态数据面在硬件 HCA 内 offload 执行，**kernel bypass 指的是每次发包/收完成不再陷入内核系统调用**，而不是“从不打开内核驱动”。',
          'Mellanox PRM 的发包投递三步：① 顺序把 WQE 写入用户态映射的 SQ 环形缓冲（填 opcode、SGE `addr/length/lkey`、remote_addr/rkey 或 UD 的 ah/qpn/qkey、`wr_id`、send_flags）；② 写内存屏障（确保 WQE 各字段对设备可见），更新该队列在主机内存中的 Doorbell Record（producer counter）；③ 向映射到用户态的 UAR Doorbell 寄存器做一次 MMIO 写。Doorbell 写经 PCIe 变成 Posted Memory Write TLP 到 NIC BAR，HCA 核对 UAR 页归属后才启动执行，保证看到门铃时一定能看到完整 WQE。',
          '所有权与两个硬件优化：一旦更新 Doorbell Record（发布 DBR），WQE 及其关联数据缓冲所有权就移交 HCA，在收到对应成功 CQE 归还所有权前软件不得修改。接收方向（RQ/SRQ）在 PRM 中以更新 DBR 移交所有权为主，并不要求每次 RQ 投递都产生 MMIO doorbell。**BlueFlame** 在 UAR 中提供 Write-Combining 的小 WQE 直推缓冲，小 WQE 随门铃 MMIO 直接送入 NIC，省去 HCA 再 DMA Read 到主机内存取 WQE；复杂大 WR 在 mlx5 上可占多个 64B WQEBB 槽位，DBR 计的是 `wqebb_counter`。'
        ]
      },
      {
        heading: 'Inline ≠ imm_data：一个省本地 DMA，一个跨网络送通知',
        table: {
          headers: ['维度', 'Inline（`IBV_SEND_INLINE`）', 'Immediate Data（`imm_data` / Send·Write with Imm）'],
          rows: [
            ['数据放在哪', '发送端把 payload 直接拷进 WQE 本身', '32-bit（4B）固定字段放进线上扩展头 **IMMDT(4B)**'],
            ['线上 payload', '仍然是正常 Payload 区发送，对端落在正常接收缓冲/MR', '**不写进数据 MR 区**，而是写进接收端完成项 WC 的 `imm_data` 字段'],
            ['省掉什么', '省一次 HCA 到源数据 buffer 的 PCIe DMA gather（小消息延迟利器）', '把 4B 元数据（槽位号、序号、flag）与写操作原子绑定交付，省一次单独控制消息'],
            ['lkey 检查', '不通过 lkey 查源数据区，因此**不做该数据区的 lkey 权限/边界检查**', '与源 SGE lkey 无关；Write+Imm 仍需校验远端 rkey/地址和接收端 RQ WQE'],
            ['源 buffer 何时可复用', '`ibv_post_send` 返回后即可复用/修改源 buffer（已被拷入 WQE）', 'imm 是值参数不存在源 buffer 复用问题；但 Write 的数据源 buffer 仍须等成功 SQ CQE（除非同时 inline）'],
            ['对端 RQ / CQE', '不改变双边/单边语义：Send 耗 RQ；Write 不耗 RQ；Write+Inline 也仍不耗 RQ', 'Send+Imm 耗对端 RQ 并产 `IBV_WC_RECV`；**Write+Imm 也耗对端 RQ/SRQ 一个 WQE**，产 `IBV_WC_RECV_RDMA_WITH_IMM`（对端 RQ 空会触发 RNR！）'],
            ['字节序与检查', '无特殊端序，长度受 QP `max_inline_data` 上限限制', '**32-bit 网络字节序（`__be32`）**，读取前必须检查 `wc_flags & IBV_WC_WITH_IMM` 并 `ntohl`/`be32toh`；`wc.byte_len` 不含 imm']
          ]
        }
      },
      {
        heading: 'Opcode × QP 类型支持矩阵与完成语义',
        table: {
          headers: ['verbs 操作', 'RC', 'UC', 'UD', '是否耗对端 RQ/SRQ', '接收端 CQE 与完成通知'],
          rows: [
            ['Send / Send with Imm（`IBV_WR_SEND[_WITH_IMM]`）', '✅', '✅', '✅（仅这两种）', '**消耗 1 个**', '对端收完产生 RQ CQE（`IBV_WC_RECV`）；带 Imm 时 `WC_WITH_IMM` 有效。对端 RQ 空触发 RNR'],
            ['RDMA Write / Write with Imm', '✅', '✅', '❌', '纯 Write **不耗**；Write+Imm **耗 1 个**', '纯 Write：远端应用**无 CQE/无事件通知**；Write+Imm：远端产生 `IBV_WC_RECV_RDMA_WITH_IMM` 并携带 `imm_data`。发起端 signaled 时只有 SQ CQE'],
            ['RDMA Read（`IBV_WR_RDMA_READ`）', '✅', '❌', '❌', '不消耗', '远端 HCA 回 Read Response（可跨 MTU 多包），发起端写入本地 SGE 后产 `IBV_WC_RDMA_READ` SQ CQE；远端应用无 CQE'],
            ['Atomic：Fetch&Add / Cmp&Swap', '✅', '❌', '❌', '不消耗', '固定 **8B / 64-bit**，远端地址必须 **8B 对齐**；对端回 Atomic Ack 携带修改前原值 `old` 写入本地 8B result SGE，发起端产 `IBV_WC_FETCH_ADD` / `IBV_WC_COMP_SWAP` SQ CQE']
          ]
        },
        bullets: [
          '**纯 RDMA Write 为什么“发出去了对端却不知道”**：它不查接收 RQ、不消耗 RQ WQE，因此不会仅因对端没投 recv 而 RNR；但写数据落到对端地址和可见顺序不等于“应用收到通知”。正确通知模式是 `Write` 数据 + 有序同步/fence 协议，或直接 `Write with Imm`（注意它重新引入了“接收 WQE 必须充足”的 RNR 约束）。',
          '**Atomic 的原子域边界**：`ibv_wr_atomic` 手册原文强调原子性只在**所有写入都经过同一个 RDMA 硬件（HCA）**时成立；它与对端 CPU 普通 store、或另一块 RDMA NIC 的普通写**不互斥**。`Fetch&Add` 返回旧值，`Cmp&Swap` 无论交换是否发生都返回旧值 `old`（比较返回值与 compare 是否相等判断抢锁是否成功）。Mellanox 硬件返回的原子结果默认大端序，小端 CPU 需转换或配置原子回复端序选项。发送端 `Fence`（`IBV_SEND_FENCE`）只约束**同一 QP** 内先前 WR 完成后才启动本 WR，不跨 QP 保序。'
        ]
      },
      {
        heading: 'QP 状态机：`RESET → INIT → RTR → RTS` 精确必填参数（以 RC 为主）',
        table: {
          headers: ['转换', 'RC 必填 `attr_mask`（ibv_modify_qp 原表）', '参数意义与对端配对关系', '进入后能做什么'],
          rows: [
            ['新建 → RESET', '创建即处于 RESET', '仅分配队列结构，未绑定端口、权限、路由与对端', '不能收发；可配置属性或销毁'],
            ['RESET → INIT', '`STATE`、`PKEY_INDEX`、`PORT`、`ACCESS_FLAGS`（UD 改为 `QKEY`，不填 ACCESS_FLAGS）', '`port_num` 从 1 开始；`pkey_index` 选端口 P_Key 表项；`qp_access_flags` 声明**本端允许远端对本地内存做什么**', '进入 INIT 后即可 `ibv_post_recv`（挂 SRQ 则 `ibv_post_srq_recv`）；官方流程建议进 RTR 前先投接收缓冲；本端 SQ 还不能主动发请求'],
            ['INIT → RTR（Ready To Receive）', '`STATE`、`AV`、`PATH_MTU`、`DEST_QPN`、`RQ_PSN`、`MAX_DEST_RD_ATOMIC`、`MIN_RNR_TIMER`', '`ah_attr` 填路由（IB 的 dlid/sl，跨子网或 RoCE 的 GRH/dgid/sgid_index/hop_limit/tc）；`dest_qp_num` 填**对端 QPN**；`rq_psn` 是本端期望收到的对端初始 PSN，**必须等于对端 `sq_psn`**', 'responder 就绪：能处理对端请求并回 ACK/Read/Atomic 响应，但本端 SQ 仍不主动发起请求'],
            ['RTR → RTS（Ready To Send）', '`STATE`、`SQ_PSN`、`MAX_QP_RD_ATOMIC`、`RETRY_CNT`、`RNR_RETRY`、`TIMEOUT`', '`sq_psn` 是本端发送起始 PSN，**必须等于对端 `rq_psn`**；`max_rd_atomic` 是本端 initiator 在途 Read/Atomic 上限；`timeout` 基准 `4.096 µs × 2^timeout`；`rnr_retry=7` 表示无限 RNR 重试', '双向完全就绪：SQ 可发请求，也能收响应；两侧都到 RTS 后业务畅通']
          ]
        },
        paragraphs: [
          'PSN 交叉配对公式：`A.sq_psn = B.rq_psn`，且 `B.sq_psn = A.rq_psn`。BTH 中 PSN 为 24-bit（模 2^24 环绕比较）。`ibv_modify_qp` 是**原子修改**：只要 mask 中任一必填项缺失或任一属性非法，`none of the attributes will be modified`——状态也停在原状态，不会“半改成功”。',
          '手动建连标准节奏（NVIDIA 手册 §8 `connect_qp`）：两端各自 INIT → `post_receive` → 通过普通 TCP socket 带外互发“对端名片”（QPN、LID、GID/IP、初始 PSN、MTU、SL、lkey 不用给对方，单边才给对方 `addr` 与 `rkey`）→ 各自 RTR → 各自 RTS → 再互发一次 socket 同步字节确认双方都 RTS 后才发业务数据。另一条路线是 RDMA-CM（`rdma_resolve_addr/route` + `rdma_connect/accept`），自动解析路径并推进 QP。'
        ],
        callout: {
          tone: 'red',
          title: '为什么代码里写 `state >= RTR` 判断“可收发”是严重 Bug',
          text: "两个原因：① 在 libibverbs / Linux `enum ib_qp_state` 中枚举值顺序是 `IB_QPS_RESET=0, INIT=1, RTR=2, RTS=3, SQD=4, SQE=5, ERR=6`——**ERR(6) 比 RTR(2) 和 RTS(3) 都大**！用 `state >= RTR` 会把 ERR 态甚至 SQE 态误判为可接收/可发送（在内核 rxe 里虽有内部状态枚举辅助区分 SQD/SQE 等上下文，但业务层绝不能照抄裸枚举比较）。② 在本游戏 `QPState` 是字符串联合类型，JS 字符串比较 `'ERR' >= 'RTR'` 因字典序同样为 true！正确写法是显式白名单：接收请求 responder 检查 `state === 'RTR' || state === 'RTS'`（内核 rxe 发送路径同样区分：请求包发送要求本地 `state === 'RTS'`，响应包发送要求 `state === 'RTR' || state === 'RTS'`），应用主动 post send 要求 `state === 'RTS'`。"
        }
      },
      {
        heading: 'RC 可靠传输：RNR NAK、ACK Timeout、PSN 错误与 ERR 恢复',
        table: {
          headers: ['事件', '线协议信号与触发条件', '本地重试参数与后果'],
          rows: [
            ['RNR NAK（接收端没准备好接收缓冲）', 'Send / Write+Imm 到达时对端 RQ/SRQ 空（或对端 QP 尚未 RTR 可收）；AETH syndrome 高 3 位 `0x20`，低 5 位携带 timer 编码（`0x20–0x3F`）', '发送端按对端 `min_rnr_timer` 建议等待后重试，最多按本地 QP `rnr_retry`（`7` 为无限次）重发；耗尽后报 `IBV_WC_RNR_RETRY_EXC_ERR` 并使 RC QP 进 ERR'],
            ['PSN Sequence Error NAK（丢包/乱序缺口）', '接收端发现包 PSN ≠ 期望 `rq_psn`，回 syndrome `0x60` 的 NAK（Class B 可重试 NAK）', '发送端重传缺失区间；经典 RoCE 采用 Go-Back-N（从丢失包起重传其后已到达包），早期 go-back-0 在 `1/256` 丢包下可使 4MB 消息 goodput=0 livelock。现代部分 NIC 支持选择性重传/乱序放置，能力依代际与配置'],
            ['ACK Timeout（收不到 ACK）', '发出请求在 `4.096 µs × 2^timeout` 内未收到预期 ACK（链路丢包、对端未到可收状态、ACK 被丢等）', '按 `retry_cnt` 重传，耗尽报 `IBV_WC_RETRY_EXC_ERR` 并转 ERR。注意 timeout 若取 14 约 67ms、取 18 约 1.07s，远大于微秒级正常 RTT'],
            ['Class C 不可简单重试 NAK / 本地保护错', '`0x61` Invalid Request、`0x62` Remote Access Error（错 rkey、超 MR 边界、远端未开 REMOTE_WRITE 等）、`0x63` Remote Operation Error；本地 lkey 错产 `LOC_PROT_ERR`', '不走普通超时自愈：回报错误 CQE 并直接触发 QP→ERR']
          ]
        },
        paragraphs: [
          'RC QP 进入 `ERR` 后，队列中尚未正常完成的 WR 会被冲刷并以 `IBV_WC_WR_FLUSH_ERR` 批量回报。此时你 poll 到的一串 `WR_FLUSH_ERR` **不一定是根因**，只是“排在前面的某个 WR 已经把 QP 打进 ERR”的连带清理；要找第一条非 FLUSH 错误 CQE 或异步事件。',
          '恢复流程固定为 **`ERR → RESET → INIT → RTR → RTS`**，不能从 ERR 直接跳回 RTR/RTS。进 RESET 前软件应确保错误处理完成；重新注册 MR 或换对端时必须通过 OOB/CM 重新交换新的 `addr/rkey/QPN/PSN`（旧 rkey 已注销则必报 REM_ACCESS）。错误 CQE 只有 **`wr_id`、`status`、`qp_num`、`vendor_err`** 四个字段保证有效（`byte_len`、`imm_data`、`opcode` 在失败时不可信）。'
        ]
      },
      {
        heading: 'Polling vs Event、CQ Overrun 与 Relaxed Ordering / GDR 可见性',
        bullets: [
          '**Polling（忙轮询）**：循环调用 `ibv_poll_cq` 或检查 CQE owner bit（硬件翻转 owner 位交给 SW，SW 读后做内存屏障再消费、推进 CQ consumer DBR），延迟最低，代价是长期烧满一个 CPU 核。非 signaled WR（未设 `IBV_SEND_SIGNALED` 且 QP `sq_sig_all=0`）不产生 SQ CQE——正确不等于有完成项。',
          '**Event（事件通知）**：标准五步——先 `ibv_req_notify_cq(cq, solicited_only)` **arm 一次** → 阻塞在 completion channel fd 上 `ibv_get_cq_event` → `ibv_ack_cq_events` 确认事件计数 → 循环 `ibv_poll_cq` **排空所有 CQE** → **重新 `ibv_req_notify_cq` arm**。`req_notify` 是**一次性**机制，触发后自动 disarm；漏掉重新 arm 就会永远睡死。SRQ `srq_limit` 同理一次性。',
          '**CQ Overrun 的反直觉因果**：接收侧 CQE 产生速度超过应用 poll 速度，CQ 环写满溢出后 CQ 与关联 QP 进入错误状态并触发 `IBV_EVENT_CQ_ERR`。NVIDIA PRM §7.12.5 明确指出：**接收端可以先向对端发出正向 ACK，随后才发现 CQ overrun**——所以对端发起端可能已看到 SQ CQE 成功，而本端应用却因 CQ 错误丢通知、QP 进 ERR。队列深度、CQ 深度与消费速度必须配套规划。',
          '**Relaxed Ordering 下“轮询最后一个字节”失效**：开启 `IBV_ACCESS_RELAXED_ORDERING` / Unordered 后，PCIe/网络写可不按序落地，尾字节可能先于前面的数据写入 MR。`ibv_reg_mr(3)` 原文明确警告此时 polling last byte 不再保证其余数据已到，必须依赖完成事件（或明确协议级 fence/序列号同步）判断。一般性原则是：`Data placed by an operation is guaranteed present only once a completing event has occurred.`',
          '**GDR 内存可见性（CPU 同步与 system scope）**：NVIDIA GDR 文档 §3.7 强调，**只有 CPU 发起的 CUDA 工作提交或同步 API 才向运行中的 GPU kernel 提供 RDMA 写操作的顺序保证**。正在常驻运行的 GPU kernel 可能观察到 NIC 刚写入 HBM 的数据处于旧值、部分写、乱序到达状态（并发读写属于 data race）。正确做法是 NIC 先写 payload、再按顺序约束写通知 flag/由接收 CPU proxy 收到 CQE 后通过 CUDA event/stream 下发同步，GPU kernel 用 `thread_scope_system`（或系统级原子 acquire/release、fence）读取通知标志后再消费 payload；NCCL 的 LL/LL128/Simple 协议内部正是用内嵌 flag/fence/系统级原子同步解决这个问题。'
        ],
        code: [
          '// 事件驱动循环骨架（顺序不能乱）',
          'while (running) {',
          '  if (ibv_req_notify_cq(cq, 0)) die("arm");   // 1. arm（一次性）',
          '  struct ibv_cq *ev_cq; void *ev_ctx;',
          '  if (ibv_get_cq_event(comp_channel, &ev_cq, &ev_ctx)) die("get");',
          '  ibv_ack_cq_events(ev_cq, 1);                // 2. ack event',
          '  while ((n = ibv_poll_cq(ev_cq, 16, wc)) > 0) { handle(wc, n); } // 3. 排空 CQE',
          '}                                             // 循环回 1 重新 arm'
        ].join('\n')
      }
    ],
    sources: [
      { label: 'man7：ibv_post_send(3)（WR/SGE、RC/UC/UD 矩阵、INLINE/SIGNALED/FENCE、复用规则）', url: 'https://man7.org/linux/man-pages/man3/ibv_post_send.3.html' },
      { label: 'man7：ibv_reg_mr(3)（LOCAL_WRITE 约束、权限、Relaxed Ordering 与轮询尾字节警告）', url: 'https://man7.org/linux/man-pages/man3/ibv_reg_mr.3.html' },
      { label: 'man7：ibv_modify_qp(3)（RESET/INIT/RTR/RTS 各 QP 类型最小 attr_mask 与原子失败）', url: 'https://man7.org/linux/man-pages/man3/ibv_modify_qp.3.html' },
      { label: 'man7：ibv_poll_cq(3)（WC 字段、错误时仅四字段有效、CQ overrun）', url: 'https://man7.org/linux/man-pages/man3/ibv_poll_cq.3.html' },
      { label: 'man7：ibv_wr_atomic_cmp_swp(3)（8B 原子、原子域不与 CPU 普通写互斥、inline 复用）', url: 'https://man7.org/linux/man-pages/man3/ibv_wr_atomic_cmp_swp.3.html' },
      { label: 'NVIDIA RDMA Aware Networks Programming User Manual v1.7（OOB 建连、错误恢复、事件流程）', url: 'https://docs.nvidia.com/rdma-aware-networks-programming-user-manual-1-7.pdf' }
    ]
  },
  {
    id: 'infiniband',
    category: '网络制式',
    title: 'InfiniBand 架构：子网、管理面、VL 与信用流控',
    subtitle: 'LRH/GRH/BTH、双 CRC、OpenSM 七步、SL/VL、绝对信用与 CCA',
    tags: ['InfiniBand', 'OpenSM', 'LID', 'GID', 'LFT', 'VL', 'FCCL', 'FECN/BECN'],
    blocks: [
      {
        heading: '设备角色与一张 IB 子网的边界',
        paragraphs: [
          'IB 子网（Subnet）是一组通过点对点 IB 链路互连的 HCA、交换机（及 IB Router 接口），共享一个 **64-bit 子网前缀**（默认 `fe80::/64` 前缀 `0xfe80000000000000`），并由至少一个 Subnet Manager（SM）完成初始化与地址/路由管理。HCA（Host Channel Adapter）装在主机里执行 verbs offload；TCA（Target Channel Adapter）是存储/目标侧通道适配器的架构称谓。',
          'IB Switch 在**单一子网内**按 `DLID` 查 LFT 做链路层交换（典型 cut-through 低延迟直通，不把 LID 改掉）；**IB Router** 才跨子网工作：剥掉当前子网 LRH、按 **GRH 的 DGID** 查路由表、把 Hop Limit 递减，再为目标子网构建新的 LRH（DLID/SLID）发出。普通 IB 交换机内部没有“按 IP 查路由、TTL 减一”的三层转发。'
        ],
        table: {
          headers: ['标识符', '位宽', '分配者与生命周期', '作用域与易错点'],
          rows: [
            ['GUID（Node / Port / System Image）', '64-bit', '厂商出厂 EUI-64，不变', '硬件身份标识；默认 link-local GID 的后 64 bit 由 Port GUID 派生，但不直接拿 GUID 做普通单播转发查表键'],
            ['LID（Local ID）', '16-bit', '**由 SM 分配**，子网重配可变', '仅本子网有效，写在 LRH `DLID/SLID`。普通单播常用 `0x0001–0xBFFF`；`LMC>0` 时每端口获 `2^LMC` 个连续 LID 做多路径分流'],
            ['GID（Global ID）', '128-bit', '子网前缀 + Interface ID（常由 GUID 派生）或静态配置', '放 GRH 的 SGID/DGID 或组播 MGID；跨子网路由、SA PathRecord 查询使用；独立于 LID，LID 重分不改变 GID'],
            ['P_Key（Partition Key）', '16-bit', 'SM 写入端口 P_Key 表，随包放在 **BTH.P_Key**', '逻辑分区隔离（作用像 VLAN 分区但不是以太网 VLAN Tag）；默认分区 P_Key = **`0x7fff`**（OpenSM 配置只用低 15 位，成员分 full/limited；`0xffff` 为带 full 标志形式）。不匹配端口表则丢弃并计 P_Key 违例'],
            ['QPN（QP Number）', '24-bit（BTH 有效位）', 'HCA 创建 QP 分配', '定位目的 HCA 上的 QP。**QP0** 专属子网管理 SMP；**QP1** 是 GSI（General Services Interface）供 SA/CM 等通用管理包；`0xFFFFFF` 保留给组播地址上下文（具体组由 MGID 标识）']
          ]
        }
      },
      {
        heading: '逐字节封装与 VCRC / ICRC 双 CRC',
        code: [
          'LRH (8B) | [GRH (40B，跨子网或 is_global 时使用)] | BTH (12B) | [扩展头] | [IMMDT 4B]',
          '         | Payload | Pad (0~3B，凑 4B 对齐) | ICRC (4B) | VCRC (2B)',
          '',
          'LRH(8B)：VL(4b) | LVer(4b) | SL(4b) | Res(2b) | LNH(2b: 2=IBA_LOCAL 后接 BTH，3=IBA_GLOBAL 后接 GRH，1=IP)',
          '         DLID(16b) | Res(5b)+PktLen(11b) | SLID(16b)',
          '         ★ PktLen 单位是 4-byte word（DW），范围从 LRH 第 1 字节到 VCRC 前最后一字节（含 LRH，不含 VCRC）！',
          'GRH(40B)：IPv6 风格头（IPVer/TClass/FlowLabel/PayloadLength/NextHeader/HopLimit + SGID 16B + DGID 16B）',
          'BTH(12B)：byte0 OpCode；byte1 SE/M/PadCnt(2b)/TVer(4b)；byte2..3 P_Key；',
          '          byte4..7 = F(FECN,bit7)/B(BECN,bit6)/Res6 + DestQP(24b，在 byte5..7)；',
          '          byte8..11 = AckReq(bit7 of byte8)/Res7 + PSN(24b，在 byte9..11)'
        ].join('\n'),
        paragraphs: [
          '**VCRC（16-bit Variant CRC）**覆盖包含每跳可变字段的整条链路包（如 VL、Hop Limit、LRH 内可变项），**每一跳 IB 交换机与路由器都重新计算并替换 VCRC**。**ICRC（32-bit Invariant CRC）**只覆盖端到端不变字段（计算时把可变字段按规范置全 1），穿过多台交换机和 IB Router 保持不变。分工意义：VCRC 抓逐跳链路误码（包括抓交换机 ASIC 出口重封装前的本地错误），ICRC 防止中间设备错误改写后再重算逐跳 CRC 把错误“洗白”成合法包。',
          'Path MTU 枚举值为 `256 / 512 / 1024 / 2048 / 4096` 字节（`IBV_MTU_256`…`IBV_MTU_4096`）。一条 verbs 消息最大可达 2GB 量级（`reth_len < 2^31`），RC/UC 由 HCA 硬件按 Path MTU 自动切片并重组，用户不需要手动拆包。'
        ]
      },
      {
        heading: 'SM、SMA、SA 与两条管理通道：QP0/VL15 vs QP1',
        table: {
          headers: ['角色 / 通道', '本质与位置', '走哪条 QP / VL', '流控与典型报文'],
          rows: [
            ['SM（Subnet Manager）', '子网控制平面大脑（OpenSM），主动发现拓扑、分配 LID、算路由、下发配置', '发出 **SMP**', 'Master/Standby 选举（优先级 0–15，默认 0；同级比 GUID）'],
            ['SMA（Subnet Management Agent）', '**每台 HCA 和每台交换机内都必须内嵌的代理**，接收并执行 SM 的 SMP（改 LID、读写 PortInfo、写 LFT）', '在 **QP0** 收 SMP，回复 SMP', 'SMA 不是独立进程主机服务，而是设备内管理状态机'],
            ['SA（Subnet Administrator）', '向客户端提供**查询数据库**的逻辑服务（PathRecord、GID、服务记录、多播组管理）；通常与 Master SM 同部署并共享数据库，但职责是应答查询而非主动扫网', '主机/CM 通过 **QP1（GSI）** 发 GMP/SA MAD 查询 SA', 'SA PathRecord 返回 DLID、SL、Path MTU、Rate、Hop Limit、Traffic Class 等供 `ah_attr` 使用'],
            ['SMP 通道（QP0 + VL15）', '子网管理包，UD 传输语义，收发对象是 SM ↔ SMA', '**QP0，exclusively VL15**', '最高优先级，**不受普通数据 VL 的链路信用流控限制**（因此用 maxsmps 限制在网 SMP 数防滥用）'],
            ['GMP 通道（QP1 + 普通 VL）', '通用管理服务包（SA PathRecord 查询、多播 join、CM 等）', '**QP1**，使用正常数据 VL（如 VL0 或映射后的 VL）', '**遵循普通链路信用流控要求**，会受数据网络拥塞/信用停顿影响']
          ]
        }
      },
      {
        heading: 'OpenSM 初始化七步链与真实默认参数',
        paragraphs: [
          '1）Master SM 选举（SM Priority 0–15，越大越优先，默认 0 最低；同优先级比 GUID）→ 2）通过 Directed Route / LID Routed SMP 做拓扑发现，向各 SMA 收集 GUID、邻居、速率宽度与能力 → 3）链路/端口初始化（设子网前缀，端口状态 `Down → Initialize → Armed → Active`，成功打印 `SUBNET UP`）→ 4）分配单播 LID 与多播 MLID（维护 guid2lid 缓存尽量保留旧 LID）→ 5）下发分区 P_Key、可选 QoS（SL2VL、VL Arbitration）与拥塞控制参数 → 6）运行路由引擎计算路径并下发各交换机 **LFT** 与多播转发表 → 7）周期 sweep 与 trap 驱动的变化监控，拓扑变化时重算受影响路由。'
        ],
        table: {
          headers: ['OpenSM 参数 / 行为', '真实默认值', '运维含义'],
          rows: [
            ['周期 sweep（`-s`）', '**10 s**（`-s 0` 关闭周期 sweep）', '拓扑插拔/掉链最坏等待一个 sweep 或 trap 触发重发现'],
            ['`--maxsmps`（同时在网未完成的 VL15 SMP 上限）', '**4**（设为 0 表示不限制）', '防止 VL15 不受普通信用流控而被 SMP 洪泛打爆'],
            ['事务超时与重试', '超时默认 **200 ms**，默认重试 **3 次**', 'SMA 响应慢时 SM 判定/重发节奏'],
            ['LMC 与 LID 保持', 'LMC 默认 **0**（每端口 1 个 LID）；默认尽量保留已有 LID', '`-r` / `--reassign_lids` 强制重分 LID 可能打断现有流量；LMC 范围为 0–7'],
            ['QoS（`-Q` / `--qos`）', '**默认关闭**，需显式开启', '未开 QoS 时不要想当然认为 SL→VL 自定义映射与 VL 权重已生效'],
            ['拥塞控制（`--congestion-control`）', 'OpenSM 标准实现中**默认关闭，且 man 标记 EXPERIMENTAL**', '不要声称“IB 默认开启 CCTI/CCA”；现代 IB 厂商也常有自家硬件拥塞管理配置，需核对 UFM/固件设置'],
            ['路由引擎（默认 `minhop`）', '可选 `minhop`、`updn`、`ftree`、`lash`、`dor` 等', 'Up/Down、Fat-tree、LASH 等通过单调方向约束避免 credit-loop 死锁；强行 `-z`（强制 updn/ftree 连所有 root）可能破坏无死锁性质']
          ]
        }
      },
      {
        heading: 'LFT 静态规划 vs 以太网 MAC 学习；SL 与 VL 严格分离',
        paragraphs: [
          'IB 子网内转发不靠“看源 MAC 自学习、目的未知就洪泛”，而是 SM 预先算出全网路由，把以 **DLID（线性 LID 索引）** 为键的 **LFT（Linear Forwarding Table）** 写进每台交换机硬件表项。普通 IB 单播包穿过交换机时 `DLID/SLID` 不变。数据面稳态只依赖交换机 ASIC 内 LFT 和已建 QP 上下文，所以 Master SM 进程短暂卡死，存量 RDMA 流仍可继续跑；但新端口无法 Active、链路断开后无人重路由、SA PathRecord 查询无人应答会在下一次拓扑变化时爆发。组播则查多播转发表（按 MLID 得到一组输出端口），且只有 UD QP 能 `ibv_attach_mcast`（先向 SA join 让 SA 配好组播树）。',
          '**SL（Service Level，4-bit，0–15）**是端到端 QoS 意图，在整个子网路径中**保持不变**；**VL（Virtual Lane，编号 VL0–VL14 共 15 个数据 VL + VL15 管理 VL）**是当前物理链路上的实际通道，可以**逐跳改变**。交换机出端口查 **SL2VL 表**（可按 SL、入端口、出端口映射）决定本跳走哪个 VL。每个 VL 有**独立的接收/发送缓冲与信用计数**，配合出口 VL Arbiter 做 dual-priority WRR（高优先级组、低优先级组 + High-Priority 发送额度上限，weight 表示轮到该 VL 时允许发送的 **64 字节单元数** 0–255）。',
          'IB 设备规范要求至少支持 **VL0 与 VL15**（商用 HCA/交换机常实现 8 个数据 VL，即 VL0–7，具体以 `ibv_query_port` / 端口属性 `max_vls` 为准）。多个 SL 可以映射进同一个 VL（多对一）；若路由或 SL2VL 设计让处于循环缓冲依赖上的流共用 VL，仍可能形成 credit loop，因此 SL/VL 规划必须与 updn/lash 等防死锁路由配合。'
        ],
        table: {
          headers: ['对比项', 'SL', 'VL'],
          rows: [
            ['取值与语义', '4-bit（0–15），请求的服务等级/优先级意图', '物理链路上的虚拟通道（VL0–14 数据 + VL15 管理；硬件实现子集）'],
            ['跨跳是否改变', '子网内端到端不变', '逐跳经出端口 SL2VL 映射，可改变'],
            ['资源隔离能力', '仅是标签，不自带缓冲', '独立接收缓冲队列与独立信用计数；某 VL 信用耗尽不阻塞有信用的其他 VL']
          ]
        }
      },
      {
        heading: 'IB 绝对信用流控：发包前先拿额度（FCP），不是事后急刹（PFC）',
        paragraphs: [
          'IB 链路信用流控按**每条链路的每个数据 VL**独立运行，核心是**绝对信用上限**而非增量 token。接收方计算 `FCCL = ABR + Available Buffer Space`（`ABR` = Adjusted Blocks Received，链路初始化以来调整后的累计接收块数；`FCCL` = Flow Control Credit Limit），通过反向链路控制包 **FCP（Flow Control Packet）** 通告对端。发送方维护 `FCTBS`（Flow Control Total Blocks Sent，累计已发块数），**仅当 `FCTBS + 待发包块数 ≤ 最近收到的 FCCL`**（按模 4096 语义与最大 2048 credit 窗口比较）才允许发包。'
        ],
        bullets: [
          '**FCP 精确字段（链路本地控制包，共 4B 信用域 + 2B LPCRC）**：前 2B 打包 `OP(4b，0x0 正常 FCP、0x1 初始化 FCP) + FCTBS(12b)`；次 2B 打包 `VL(4b) + FCCL(12b)`；最后 2B 为 **LPCRC（16-bit Link Packet CRC，覆盖前 4 字节）**。FCP 没有普通数据包的 LRH/BTH/ICRC，也不进入子网路由——它只被相邻链路的下一端口硬件消费。',
          '**单位与窗口**：1 个 Flow Control Block = **64 字节**，每个包按整数个 block 计费（不足 64B 尾段向上取整占用块）；12-bit 字段以模 4096 计，但单次最大有效窗口为 **2048 credits = 128 KB**；规范建议每 VL **每累计约 64 KB 或更早**发送信用更新，保证窗口周转不断流。',
          '**为什么抗 FCP 丢失**：FCTBS 反向捎带在 FCP 里（发送侧把自己已发总块数告诉对端），接收方据此把 ABR 与发送端对账同步。即使丢了一张携带旧 FCCL 的 FCP，下一张 FCP 仍携带最新的绝对上限和同步信息，**不会永久少几个 token**。如果在自研仿真里把它简化成“收到 FCP 就加 N 个可丢失 token”，就必须保证 FCP 不丢或周期重发绝对剩余额度，否则会模拟出真实 IB 不会发生的永久信用泄漏假死。',
          '**与 PFC 的本质对比**：IB 信用制是“接收方确认有缓冲空间后预先授权，发送方不超额度就发”的**预防式逐跳流量控制**；以太网 PFC 是“先往对方发，对方入口队列涨到 XOFF 再发 PAUSE 叫停”的**事后反压**，必须预留 Headroom 吸收在途包。两者目标都是防缓冲溢出，都不直接保证端到端公平或浅队列。'
        ]
      },
      {
        heading: '防溢出 ≠ 无拥塞：IB CCA（FECN → BECN → CCT/CCTI）',
        paragraphs: [
          '即使信用制让交换机不因队列满而 tail-drop，多条源向同一瓶颈端口发流时，包依然会在交换机出口按 VL 排长队，并通过信用暂停向上游扩散（拥塞扩散），导致大延迟和不公平。IB 的第二层拥塞控制（IBA CCA）用源端注入速率节流解决队列积压：',
          '① **CP/交换机检测与 FECN**：交换机在特定 `(出端口, VL)` 监测队列，超过 CCM 设置的相对阈值（范围 **0–15**：0 表示不标记，15 非常激进）时在数据包 **BTH 的 FECN（F）位**置 1。② **NP/目的 HCA 回 BECN**：目的端收到带 FECN 的包，向源 HCA/源 QP 回送带 **BECN（B）位**的包——RC 可搭正常 ACK 的 B 位捎带回程，非连接服务用专门 CN 包。③ **RP/源 HCA 按 CCT/CCTI 插入 IPD**：源 HCA 查 **CCT（Congestion Control Table，由 CCM 加载）**，用 **CCTI（表索引）** 索引到表项的 **IPD（Inter-Packet Delay，包间插入延迟）**。每收到 BECN，CCTI 按 `CCTI_Increase` 增加，包间间隔加大、注入速率连续下降；定时器到期且无持续新 BECN 时，CCTI 按 `CCTI_Decrease` 递减，最终回到 **`CCTI = 0`（IPD=0，恢复全速）**。CCTI 越大 IPD 越大（例如教学 8 档表 IPD 倍率 `[0,1,2,4,8,16,32,64]`，注明是教学档位而非规范定死档数）。',
          '作用粒度可细到特定源 QP，也可按端口上使用某 SL（映射到某 VL）的一组 QP。再次强调：标准 OpenSM 的 `--congestion-control` 默认关闭且标 EXPERIMENTAL，实际 IB 集群的拥塞管理以 UFM/CCM/固件配置为准。另外，**RoCEv2 明确忽略 BTH 的 F/B 位**（A17 CA17-29），RoCE 拥塞管理走 IP ECN + CNP，不要把 IB 的 FECN/BECN 位图直接套到 RoCE 上。'
        ]
      },
      {
        heading: 'RC / UC / UD 对比与 UD 的 40B GRH 偏移',
        table: {
          headers: ['维度', 'RC（Reliable Connection）', 'UC（Unreliable Connection）', 'UD（Unreliable Datagram）'],
          rows: [
            ['连接关系', '1 对 1 连接（QP 绑定对端 QPN）', '1 对 1 连接（QP 绑定对端 QPN）', '多对多无连接（逐 WR 指定 `wr.ud.ah`、`remote_qpn`、`remote_qkey`）'],
            ['可靠与顺序', '可靠、按序（ACK/NAK/PSN 重传）', '**不重传**，丢包/消息错靠上层处理，按消息边界跳过错误消息', '不保证到达、不保证顺序、可丢包'],
            ['支持 verbs', 'Send/Send-Imm、Write/Write-Imm、Read、Atomic 全支持', 'Send/Send-Imm、Write/Write-Imm；**不支持 Read/Atomic**', '**仅 Send / Send with Imm**；BTH opcode 为 `0x64` / `0x65`'],
            ['报文扩展头', '无 DETH（BTH 有 DestQP）', '无 DETH', 'BTH 后有 **DETH(8B：`Q_Key` 4B + `Source QPN` 4B)**，收端校验 Q_Key'],
            ['消息长度与 MTU', '跨 MTU 硬件分段/重组大消息', '同 RC，跨 MTU 分段', '**单包消息**：一条 UD 消息就是一个包，不能超过 Path MTU'],
            ['接收缓冲与 WC', '预投 RQ WQE 的 SGE 接收', '同 Send 接收', '接收 SGE 的**前 40 字节保留给 GRH**（即使网络封装未显式带 GRH，HCA 也会重建 GRH 放在前 40B），用户数据从偏移 **40B** 开始，`wc_flags & IBV_WC_GRH` 指示；不给够 40B 会长度错。`wc.src_qp` 也**仅对 UD 有效**'],
            ['多播', '不支持', '不支持', '**支持多播**（向 SA join 配置组播树后 `ibv_attach_mcast`；每个接收 QP 仍需各自有接收缓冲）']
          ]
        },
        code: [
          '# IB 子网与端口常用排障命令',
          'ibstat                    # 看 Port state ACTIVE、Rate、LID、SM LID',
          'ibv_devinfo -v            # 看端口能力、GID 表、max_vls、mtu_cap',
          'ibdiagnet                 # 全网拓扑/链路/端口计数健康扫描（需与 SM 配合）',
          '# 查 OpenSM 是否运行（生产集群通常由 UFM / 专用管理节点托管 SM）',
          'ps -ef | grep -E "opensm|ufmd" | grep -v grep'
        ].join('\n')
      }
    ],
    sources: [
      { label: 'NVIDIA / Mellanox《Introduction to InfiniBand》白皮书', url: 'https://network.nvidia.com/pdf/whitepapers/IB_Intro_WP_190.pdf' },
      { label: 'NVIDIA / Mellanox《Deploying QoS and Congestion Control in InfiniBand》白皮书', url: 'https://network.nvidia.com/pdf/whitepapers/deploying_qos_wp_10_19_2005.pdf' },
      { label: 'IEEE 802 官方 Mellanox 信用流控教程（FCCL/FCTBS/64B block/抗 FCP 丢失）', url: 'https://www.ieee802.org/1/files/public/docs2014/new-dcb-crupnicoff-ibcreditstutorial-0314.pdf' },
      { label: 'Linux 内核 OpenSM 上游仓库（opensm(8) 参数来源）', url: 'https://github.com/linux-rdma/opensm' },
      { label: 'IBTA 官方规范下载入口（IBA 链路层 LRH/LNH/PktLen/FCP 与 SMI）', url: 'https://www.infinibandta.org/ibta-specifications-download' },
      { label: 'NVIDIA InfiniBand FAQ（GUID/GID/LID 独立性与子网前缀）', url: 'https://network.nvidia.com/pdf/whitepapers/InfiniBandFAQ_FQ_100.pdf' }
    ]
  },
  {
    id: 'roce',
    category: '网络制式',
    title: 'RoCE v1 / v2 封装、GID 与逐字节排障',
    subtitle: 'v2 的 UDP 后绝不放 GRH；DSCP/PCP 映射、P_Key、ICRC 与 GID index 大坑',
    tags: ['RoCEv1', 'RoCEv2', 'UDP 4791', 'ICRC', 'GID Index', 'traffic_class', 'BTH'],
    blocks: [
      {
        heading: '逐字节封装对比：先认准 EtherType 和 UDP dport',
        code: [
          '【RoCE v1 —— IBTA Annex A16，纯二层以太网帧，不能跨普通 L3 路由器】',
          'Ethernet(14B，或带 802.1Q VLAN 时 18B：TPID=0x8100, PCP(3b), VID(12b), 内层 EtherType=0x8915)',
          '  EtherType = 0x8915（表示下一头就是 40B GRH！）',
          '  → GRH(40B) → BTH(12B) → [RETH 16B / DETH 8B / IMMDT 4B / AETH 4B 等扩展头]',
          '  → Payload → Pad(0~3B) → ICRC(4B) → FCS(4B)',
          '',
          '【RoCE v2 —— IBTA Annex A17，Routable RoCE，IPv4 或 IPv6 + UDP】',
          'Ethernet(14B，或 VLAN 18B；内层 EtherType IPv4=0x0800 / IPv6=0x86DD)',
          '  → IPv4(20B, IHL=5, 无 IP Options) 或 IPv6(40B 基本头, Next Header=0x11)',
          '  → UDP(8B, dport=4791(0x12B7), sport=流熵, Length=8B头到ICRC末尾, Checksum=0)',
          '  → ★ BTH(12B) —— 直接就是 BTH，绝没有 40B GRH！线上第 1 字节就是 BTH.OpCode',
          '  → [RETH / DETH / IMMDT / AETH 等] → Payload → Pad(0~3B) → ICRC(4B) → FCS(4B)'
        ].join('\n'),
        table: {
          headers: ['字段 / 行为', 'RoCE v1', 'RoCE v2（IPv4 示例）'],
          rows: [
            ['二层/三层标识', 'EtherType `0x8915`（带 VLAN 则外层 0x8100、内层 0x8915）；**后接 GRH 40B**', 'EtherType `0x0800`（IPv6 为 `0x86DD`）；UDP 后**直接 BTH，无线上 GRH**（AV 里 GRH 字段被映射进 IP 头）'],
            ['跨子网能力', '无 IP 头，**只能在同一 L2 广播域/VLAN 内**通信；普通 IP 路由器不路由它', '普通 IP 路由（L3 路由器改 MAC/TTL 并递减 Hop Limit），可跨三层子网'],
            ['DSCP / ECN', '**没有 IP 头，不能用 IP ECN 与 DSCP**；QoS 走 VLAN PCP（`PCP = SL & 7`），且**只有带 VLAN tag 的帧线上才有 PCP**；无 VLAN 时看端口默认优先级', 'IP DS 字节 = `DSCP(6b) + ECN(2b)`；支持 RCM 的 HCA 发 ECT（常用 ECT(0)=2），交换机拥塞时改 CE(3)'],
            ['IP/UDP 关键合规项', '受普通以太网 MTU 限制', 'IPv4 `IHL=5`、DF=1（Flags=`010`）、Fragment Offset=0（禁止靠 IP 分片解决过大）、`Protocol=0x11`、TTL=AV.hop_limit；`UDP dport=4791` 双向都是 4791，`sport` 作流标识（同一有序 QP 序列固定），`UDP Checksum=0`'],
            ['长度计算（含 ICRC！）', 'ICRC 在 FCS 前 4B', '`UDP Length = 8(UDP头) + BTH/扩展头/Payload/Pad + 4(ICRC)`；`IP Total Length = 20 + UDP Length`（IPv6 `Payload Length = UDP Length`；源码 `rxe_net.c` 证实从 UDP 头算，A17 CA17-15 括号注有笔误）'],
            ['管理面与地址', '无 IB SM，LID=0；GID 表项关联 MAC/VLAN 与 GID 类型', '无 IB SM，LID=0；GID 多为 IPv4-mapped（`::ffff:a.b.c.d`）或 IPv6 地址；`P_Key` 仍在 BTH 中校验；RoCEv2 收到 `DestQP=QP0` 静默丢弃；`SL 0–7` 直接映射优先级 `0–7`，`SL 8–15` 保留']
          ]
        },
        paragraphs: [
          '**封装由谁决定？GID 表项类型！**同一块支持 RoCE v1/v2 的 HCA 上，`INIT→RTR` 通过 `ah_attr.grh.sgid_index` 选择本地 GID 表索引，该索引对应的 **GID type（`IBV_GID_TYPE_ROCE` v1 还是 `IBV_GID_TYPE_ROCE_V2`）**决定这个 QP 在网线上发 v1 还是 v2。RoCE 没有 IB SM 查 PathRecord、没有 RC APM 自动路径迁移，路径记录与 AV 要由应用或 RDMA-CM 填好——NVIDIA 官方明确建议 RoCE 使用 **RDMA-CM** 建连（`rdma_resolve_addr → rdma_resolve_route → rdma_connect/accept`），由它借助 OS 路由/邻居解析填好 AV/PathRecord。注意一旦启用 RoCEv2 卸载，进入网卡的 UDP dport 4791 流量会被 HCA 当作 RoCEv2 处理，普通 UDP 测试流量别乱占 4791。'
        ]
      },
      {
        heading: 'BTH OpCode 与线序扩展头速查（以 Linux ib_pack.h / rxe_opcode.c 核准）',
        paragraphs: [
          '规则：`OpCode = 传输基值 + 操作后缀`。基值：**RC = `0x00`，UC = `0x20`，RD = `0x40`（旧 Reliable Datagram，不用作 UC），UD = `0x60`**；CNP 在 `0x80` 空间但具体值固定 **`0x81`**。网上常见的“UD Send Only Imm = `0x68`”（实为 `0x60+0x05=0x65`）与“UC Write Only = `0x44`”（实为 `0x20+0x0A=0x2A`，0x44 是旧 RD 空间）都是错抄。'
        ],
        table: {
          headers: ['线序头序列（紧跟在 UDP 或 GRH 后）', 'RC OpCode', 'UC OpCode（基值 0x20）', 'UD OpCode（基值 0x60）'],
          rows: [
            ['BTH + Payload（SEND FIRST）', '`0x00`', '`0x20`', 'UD 无多包分段'],
            ['BTH + Payload（SEND MIDDLE）', '`0x01`', '`0x21`', '—'],
            ['BTH + Payload（SEND LAST）', '`0x02`', '`0x22`', '—'],
            ['BTH + **IMMDT(4B)** + Payload（SEND LAST IMM）', '`0x03`', '`0x23`', '—'],
            ['BTH + Payload（SEND ONLY，单包消息）', '`0x04`', '`0x24`', '`0x60` 是保留基值；UD 发送用 `0x64`'],
            ['BTH + **DETH(8B)** + Payload（UD SEND ONLY）', '—', '—', '`0x64`'],
            ['BTH + DETH + **IMMDT** + Payload（UD SEND ONLY IMM）', '—', '—', '`0x65`（不是 0x68）'],
            ['BTH + IMMDT(4B) + Payload（SEND ONLY IMM，RC/UC）', '`0x05`', '`0x25`', 'UD 见 `0x65`（带 DETH）'],
            ['BTH + **RETH(16B)** + Payload（WRITE FIRST）', '`0x06`', '`0x26`', '不支持'],
            ['BTH + Payload（WRITE MIDDLE，**无 RETH**）', '`0x07`', '`0x27`', '不支持'],
            ['BTH + Payload（WRITE LAST，**无 RETH**）', '`0x08`', '`0x28`', '不支持'],
            ['BTH + **IMMDT(4B)** + Payload（WRITE LAST IMM，**无 RETH 只有 IMMDT**）', '`0x09`', '`0x29`', '不支持'],
            ['BTH + **RETH(16B)** + Payload（WRITE ONLY）', '`0x0A`', '`0x2A`', '不支持'],
            ['BTH + **RETH(16B)** + **IMMDT(4B)** + Payload（WRITE ONLY IMM，顺序 RETH 在前）', '`0x0B`', '`0x2B`', '不支持'],
            ['BTH + RETH(16B)（READ REQUEST，无 payload，DMALen=要读字节数）', '`0x0C`', '不支持', '不支持'],
            ['BTH + AETH(4B) + Payload（READ RESP FIRST / LAST / ONLY；MIDDLE 无 AETH）', '`0x0D` / `0x0F` / `0x10`（MIDDLE=`0x0E`）', '不支持', '不支持'],
            ['BTH + **AETH(4B)**（ACKNOWLEDGE：ACK 或 NAK，无 payload）', '`0x11`', '不支持', '不支持'],
            ['BTH + **AETH(4B)** + **ATMACK(8B)**（ATOMIC ACK，顺序 AETH 在前）', '`0x12`', '不支持', '不支持'],
            ['BTH + **ATMEth(28B)**（CMP_SWAP，无独立 Payload 段，操作数在 ATMEth）', '`0x13`', '不支持', '不支持'],
            ['BTH + **ATMEth(28B)**（FETCH_ADD，无独立 Payload 段）', '`0x14`', '不支持', '不支持'],
            ['BTH + **16B Reserved(全 0)** + ICRC（RoCEv2 CNP）', '`0x81`（CNP 专用空间）', '—', '—']
          ]
        },
        bullets: [
          '**RETH(16B)** = `VA(8B) + R_Key(4B) + DMALen(4B)`：只在 **WRITE FIRST / WRITE ONLY** 或 **READ REQUEST** 出现；MIDDLE 与 LAST（含 LAST IMM `0x09`）由 responder QP 上下文自动累加 VA 偏移，所以 **`0x09` 后面只有 4B IMMDT，没有 RETH**。',
          '**AETH(4B)** = `Syndrome(1B) + MSN(3B)`：`0x00` ACK、`0x20` 起始 RNR NAK（`0x20–0x3F` 带 timer）、`0x60` PSN Sequence Error、`0x61` Invalid Request、`0x62` Remote Access Error、`0x63` Remote Operation Error。ACK 包 BTH 里的 `apsn` 字段承载被确认的 PSN。',
          '**ATMEth(28B)** = `VA(8B) + R_Key(4B) + Swap/Add(8B) + Compare(8B)`：Fetch&Add 用 Swap/Add 字段放加数（Compare 字段保留/置 0），Cmp&Swap 两字段分别放 swap 值与 compare 值。DETH(8B) = `Q_Key(4B) + Source QPN(4B)`，在 UD 的 IMMDT **之前**。'
        ]
      },
      {
        heading: 'P_Key 与 ICRC：RoCE 里依然检查 P_Key，改 ECN 却不坏 ICRC',
        paragraphs: [
          '**P_Key 在 RoCE 里不会被忽略**：虽然 RoCE 没有 OpenSM 动态下发端口 P_Key 表，BTH 第 2–3 字节依然携带 `P_Key`（默认分区常见 `0x7fff` 或带 full 位的 `0xffff`），HCA/软件 responder 仍按 QP 的 `pkey_index` 对应表项做匹配，不匹配丢弃并计 `bad_pkey` / P_Key 违例计数。',
          '**ICRC（32-bit Invariant CRC）的“全 1 技巧”**是 RoCEv2 能在普通 IP 网络上改 TTL/ECN 而不触发端到端 CRC 错误的核心。按 A17 CA17-22：ICRC 计算以 64 位全 1 初始化，覆盖从 **IP 头第一个字节到 ICRC 前最后一个 payload 字节**；但计算时把以下沿途允许变化的字段统一替换成**全 1**：IPv4 的 `TOS 字节（含 DSCP+ECN）`、`TTL`、`Header Checksum`（或 IPv6 的 `Traffic Class`、`Flow Label`、`Hop Limit`），以及 `UDP Checksum` 字段。于是中间 L3 交换机/路由器做三件事——ECN 改成 CE(3)、TTL 减 1、重算 IPv4 Header Checksum——线上真实字节变了，ICRC 计算结果却不变！以太网 FCS(4B) 则是另一层：每一跳交换机都会剥离旧 FCS、改帧、算新 FCS。'
        ]
      },
      {
        heading: 'DSCP、traffic_class、PCP 与 PFC priority：一条链全对上才不丢包',
        code: [
          '【RoCEv2 线序字段换算】',
          'IP ToS / Traffic Class 字节 (8b) = DSCP(高 6b) << 2  |  ECN(低 2b: 00 Not-ECT, 01 ECT(1), 10 ECT(0), 11 CE)',
          'NVIDIA 常用：DSCP 26 → 26 << 2 = 104 (0x68)；开启 ECT(0) → 104 | 2 = 106 (0x6A)',
          '所以 sysctl/sysfs 的 traffic_class 写 106（不是 26，也不是 0x1A）；查询/配置 DSCP 时才是 26。',
          'trust dscp 下交换机做 DSCP → Switch Priority 映射：常用 DSCP 26 → SP 3（RoCE 数据），只对 priority 3 开 PFC。',
          'CNP 常用：DSCP 48（48 >> 3 = priority 6）→ SP 6 → TC 6 Strict Priority，priority 6 不开 PFC（不被 Pause）。',
          '',
          '【发送端 sysfs 映射链】verbs AV.traffic_class（8b） → IP 头 DS 字节；若带 VLAN，PCP 由 SL/映射决定（PCP = SL & 7）。',
          '【交换机分类链】trust = pcp（看 VLAN 802.1p，无 VLAN 落默认端口优先级）/ dscp（查 DSCP→SP 表）/ port（全按端口默认优先级）',
          '             → Switch Priority (0..7) → PFC 使能向量 + ingress PG/headroom + 出口 Traffic Class（ETS 权重/Strict）+ ECN 阈值挂载点'
        ].join('\n'),
        bullets: [
          'NVIDIA MLNX_OFED 经典无损示例：`mlnx_qos -i <iface> --trust dscp`、`mlnx_qos -i <iface> --pfc 0,0,0,1,0,0,0,0`（只在 priority 3 开 PFC）、`traffic_class` 写 `106`（`cma_roce_tos -t 106` 或对应 RoCE ToS 配置）。',
          '常见断链一：网卡设了 DSCP 26，但网卡或交换机 `trust` 配成 `pcp`，而帧**不带 VLAN**（PCP 不存在）→ 落到端口默认 priority 0，priority 3 的 PFC 计数永远 0，队列满了照样丢包重传。',
          '常见断链二：管理员把 PFC 和 ECN 配在 SP 3，但应用默认 `traffic_class=0`（DSCP 0）→ 包全进 SP 0。Cumulus 默认/示例把 TCP/存储普通流量放 TC 0（DWRR，不开 PFC），RoCE 数据放 SP 3/TC 3（lossless 时开 PFC + 开 ECN），CNP 放 SP 6/TC 6（Strict、不开 PFC）。'
        ]
      },
      {
        heading: 'GID Index 地狱与 `NCCL_IB_GID_INDEX`：为什么 NCCL 起不来或悄悄跑 v1/IPv6 link-local',
        paragraphs: [
          '一张现代 ConnectX 网卡每个端口有多条 GID 表项（例如 `ibv_devinfo -v` 输出 GID 0..N）：同一个 IPv4 地址可能同时存在 index 0 的 `RoCE v1` 项和 index 1/3 的 `RoCE v2` 项，此外还有 `::1`、IPv6 link-local（`fe80::...`，scope 本地链路）以及 IPv6 全局地址对应的 GID。若在 `ah_attr.grh.sgid_index` 或环境变量 `NCCL_IB_GID_INDEX` 里写错索引：'
        ],
        bullets: [
          '**指到 `RoCE v1` 项**：对端以为在跑 v2 而本地实际封装 EtherType `0x8915` + GRH，或者跨子网时 v1 根本路由不出去（v1 限制 L2）。',
          '**指到 IPv6 link-local GID（`fe80::...`）**：跨交换机 L3 路由无法转发 link-local 目的地址（路由器 Hop Limit 到 0 丢弃），跨机 QP 卡死或超时；同 L2 直连能通、跨 leaf 就挂，是最经典的假象。',
          '**GID index 跨机不一致或随重启漂移**：不同机器 OS 网卡命名/IP 配置顺序不同，硬编码全局统一的 `NCCL_IB_GID_INDEX=3` 可能在一台机器指 IPv4 v2、另一台指 IPv6。NCCL 在部分版本也提供自动选择逻辑（或按 RoCE 版本/子网匹配），但显式排障时要用 `NCCL_IB_GID_INDEX` 固定到目标 IP 对应的 **RoCE v2** GID，并用 `NCCL_DEBUG=INFO NCCL_DEBUG_SUBSYS=INIT,NET` 看 NCCL 实际选中的 GID 与 IP。',
          'RoCE v2 的 `is_global` 在 verbs AV 语义里总为真（线上总带 IP 头），但**千万不要因此在线上 UDP 后插一个 GRH**——AV 里的 GRH 只是参数结构体，RoCEv2 网线上由 IP 头承载全局寻址信息。Linux rxe 源码 `rxe_udp_encap_recv` 直接 `pkt->hdr = (u8 *)(udph + 1)` 从 UDP 后解析 BTH，铁证如山。'
        ],
        code: [
          '# 【真机宿主机 shell 脚本示例】1. 查 GID 表：找目标 IP 对应行 index，确认是 RoCE v2 而非 v1 / link-local（游戏终端对应命令为 `show gid` / `ibv_devinfo -v`）',
          'ibv_devinfo -v',
          'show_gids                   # MLNX_OFED 附带脚本，直接列出 DEV PORT INDEX GID IPv6 NETDEV 与类型',
          '# 2. 强制 perftest 使用指定 GID index 测连通（-x 指定 sgid_index）',
          'ib_write_bw -d mlx5_0 -i 1 -x 3 --use_cuda=0 <peer_ip>',
          '# 3. NCCL 指定 GID index 并打日志验证',
          'NCCL_IB_GID_INDEX=3 NCCL_IB_ROCE_VERSION_NUM=2 NCCL_DEBUG=INFO NCCL_DEBUG_SUBSYS=INIT,NET ./nccl_test',
          '# 4. 查网卡 trust 与 PFC 配置（NVIDIA 网卡）',
          'mlnx_qos -i eth0',
          'cat /sys/class/net/eth0/ecn/roce_rp/enable/3 /sys/class/net/eth0/ecn/roce_np/enable/3'
        ].join('\n'),
        callout: {
          tone: 'amber',
          title: 'perftest 输出与 nccl-tests 指标别混名',
          text: '`ib_write_bw` / `ib_read_bw` 属于 perftest，报告的是消息带宽（BW average / peak，单位 MB/sec 或 GB/sec 注意看表头）与延迟；`algbw` 和 `busbw` 是 **nccl-tests**（`all_reduce_perf` 等）的报表列名。排查“GDR 通不通”用 `ib_write_bw --use_cuda=0`（参数指定 GPU 号，0 通常指第一块可见 GPU；不带 CUDA 参数则走主机内存，恰好用来对比 staging 与 GDR）。'
        }
      }
    ],
    sources: [
      { label: 'IBTA 官方规范下载入口（Annex A16 RoCE、Annex A17 RoCEv2、RCM）', url: 'https://www.infinibandta.org/ibta-specifications-download' },
      { label: 'NVIDIA MLNX_OFED 官方文档：RDMA over Converged Ethernet (RoCE)', url: 'https://networking-docs.nvidia.com/mlnxofedswum/24.10-5.1.6.1lts/rdma-over-converged-ethernet-roce' },
      { label: 'Linux 内核 rxe 网络封装源码（rxe_net.c：UDP dport/Length/checksum=0/DF/IHL/Payload Length）', url: 'https://raw.githubusercontent.com/torvalds/linux/master/drivers/infiniband/sw/rxe/rxe_net.c' },
      { label: 'Linux 内核 ib_pack.h（IB_OPCODE 基值与 RC/UC/UD 精确 OpCode）', url: 'https://raw.githubusercontent.com/torvalds/linux/master/include/rdma/ib_pack.h' },
      { label: 'NVIDIA Cumulus Linux 官方文档：RDMA over Converged Ethernet (RoCE)', url: 'https://docs.nvidia.com/networking-ethernet-software/cumulus-linux-512/Layer-1-and-Switch-Ports/Quality-of-Service/RDMA-over-Converged-Ethernet-RoCE/' }
    ]
  },
  {
    id: 'congestion',
    category: '拥塞与无损',
    title: 'PFC、ECN、DCQCN、IB CCA 与无损/有损',
    subtitle: '逐字节 PFC、CNP 与 Headroom；DCQCN 状态机与论文最终参数纠偏；Storm ≠ Deadlock',
    tags: ['PFC', '802.1Qbb', 'Headroom', 'CNP', 'DCQCN', 'victim flow', 'PFC Storm', 'Deadlock'],
    blocks: [
      {
        heading: 'PFC（IEEE 802.1Qbb）逐字节帧格式：64B 的 L2 MAC Control 帧',
        code: [
          '偏移  长度  字段                        精确值 / 含义',
          '0     6B    Destination MAC             01:80:C2:00:00:01（IEEE 保留 MAC Control 组播地址，任何 Bridge 都不得转发！）',
          '6     6B    Source MAC                  发起暂停端口的源 MAC',
          '12    2B    EtherType                   0x8808（MAC Control；对比普通 IP 0x0800、RoCEv1 0x8915）',
          '14    2B    Opcode                      0x0101（PFC；传统 802.3x 全链路 Pause 是 0x0001）',
          '16    2B    priority_enable_vector      高 8 位保留为 0；低 8 位 e[0](LSB)..e[7] 对应 priority 0..7，1=对应 time[n] 生效',
          '18    16B   time[0]..time[7]            固定 8 个 uint16（各 2B，大端先发 MSB），无论 enable 位是否为 1 都全部发送',
          '34    26B   Pad                         全 0 填充到 MAC 数据区最小 60B（34+26=60）',
          '60    4B    FCS                         整帧总长 64B（含 FCS，不含 8B 前导码/SFD 与 12B IFG；无业务 VLAN Tag）'
        ].join('\n'),
        bullets: [
          '**`pause_quanta` 单位是 512 bit（比特），不是 512 字节！**1 quanta = 当前 MAC 速率发送 512 bit 所需时间：`T_quanta = 512 / R_bit`。所以 **400 Gb/s 下 1 quanta = 1.28 ns**（100G 下 5.12 ns、40G 下 12.8 ns、10G 下 51.2 ns），65535 quanta 在 400G 下约 83.88 µs。',
          '`time[n] = 0` 立即恢复（Resume / 相当于 XON）；`time[n] > 0` 让上游端口标记 `Priority_Paused[n]=TRUE`，在当前**正在串行化的那一帧发完后**停止从该 priority 调度新帧（不腰斩在发大包），计时器倒数到 0 或收到更新的 time 值为止。拥塞未解除时上游按刷新周期重发非零 PAUSE。',
          'PFC 只按 **端口 + 优先级（0–7）**暂停，同一端口可同时停 priority 3 而放行 priority 6（CNP）。传统 802.3x 全局 Link Pause 会停整条链路所有流量，与 PFC 在同端口互斥，不能同时开启。PFC 帧目的 MAC 是 `01:80:C2:00:00:01`，**不会跨桥转发到下一台交换机**；远端交换机感受到的是上游被停后本地缓冲堆积、触发自己的 XOFF 再向上发新的 PAUSE（逐跳接力）。'
        ]
      },
      {
        heading: '入口队列 XOFF / XON 与 Headroom：为什么是“先收后停”',
        paragraphs: [
          '关键位置区别：**PFC 的 XOFF/XON 看的是入端口（ingress）优先级缓冲组（Priority Group，PG）占用，而 ECN 看的是出口队列（egress queue）深度。**接收端某 lossless 优先级的入口 PG 占用达到 **XOFF** 阈值时，向上游邻居发送非零 quanta 的 PFC PAUSE；等入口 PG 占用回落到 **XON**（或 `XOFF - xon_delta` 滞后恢复点）以下时，发 `time=0` 恢复。`XOFF > XON` 的迟滞区间避免队列在阈值附近抖动导致 PAUSE/Resume 风暴。',
          '为什么还需要 **Headroom**：从“接收端决定发 PAUSE”到“上游真正停止发来该优先级数据”之间，存在接收端缓冲决策、PFC 帧生成、PFC 帧在上游出口排队（前面可能正有一个大包在发）、链路往返传播延迟、上游解码、上游当前帧收尾以及最后一波在途数据回传等一串延迟（IEEE Clause 36 拆成 a–k 共 11 项分量）。在这段时间里，上游仍在全速向接收端发数据！这部分在途包必须还有剩余缓冲空间装下：`Headroom ≈ 链路速率 × 有效停止往返时间`（还要考虑线缆长度配置）。所以 XOFF 阈值必须**低于** buffer 硬上限，差值就是预留 Headroom。Cumulus 文档强调 `cable-length` 配小了会少算 Headroom（PAUSE 生效前缓冲已撑爆丢包），配大了浪费共享缓冲提前触发 PFC。'
        ]
      },
      {
        heading: '为什么 PFC 是流量控制而不是拥塞控制；HoL、扩散与 Victim Flow',
        paragraphs: [
          'DCQCN 论文一句话点破：`It operates at port (or, port plus priority) level, and does not distinguish between flows.` PFC 的目标是“别撑爆接收缓存导致丢包”，既不识别哪条流制造了拥塞，也不按各流公平份额分配速率，更不在乎队列积了多深、排队时延有多高。反压逐跳向上游接力，像“暂停传播树”一样沿拓扑扩散——这和拥塞控制追求的目标（消除瓶颈队列、按流公平分配带宽、压低尾延迟）正交。因此 PFC 的定位是**最后一道防溢出安全网（last defense）**。'
        ],
        table: {
          headers: ['现象', '机制', '表现与经典实证'],
          rows: [
            ['同队列 HoL Blocking（队头阻塞）', '多条不同目的的流在同一优先级/队列排队；队头包目的出口堵死，后面去其他畅通出口的包也被挡住。IEEE 802.1Qbb 还警告：把 PFC 与非 PFC priority 合进**同一个出口队列 TC**，会互相误伤', '去健康目的地的流明明链路空闲，却因同队头有热点流而发不出去'],
            ['Congestion Spreading（拥塞扩散 / 跨端口反压传播）', '上游交换机某出端口优先级被下游 Pause → 上游来自**其他入端口**、本来要走**其他空闲出端口**的同优先级包也堵在入口/共享缓冲 → 入口 PG 涨过上游自己的 XOFF → 再向更上游发 PAUSE', '反压像树一样向源头发散，沿链路跨越多台交换机'],
            ['Victim Flow（受害者流）', '一条与热点瓶颈**完全不共享路径**的流，因共享上游端口优先级被 Pause 或被级联 PAUSE 波及而降速', 'DCQCN SIGCOMM 2015 实测：独立流 VS→VR 中位吞吐从 **20 Gb/s** 掉到 **10 Gb/s**；再加入两组与其路径无任何共同链路的发送端后，进一步跌到 **4.5 Gb/s**'],
            ['Parking-lot / 不公平', 'PFC 按端口+优先级公平停，不按流公平停；独占一条上游链路的流与多条流挤一条上游链路的流被同样比例暂停，独占端口那条流拿到更高份额', '4 流打 1 个 40G 接收端时，独占上游端口者实测最高可拿 **20 Gb/s** 而其余三流分享剩余部分']
          ]
        }
      },
      {
        heading: 'PFC Storm（暂停风暴）≠ PFC Deadlock（死锁）',
        table: {
          headers: ['维度', 'PFC Storm（Pause Frame Storm）', 'PFC Deadlock（死锁）'],
          rows: [
            ['核心形态', '异常源持续发送大量 PAUSE，或拥塞反压形成广泛扇出级联，大片端口被频繁/持续暂停、吞吐崩塌与剧烈抖动；仍可能有间歇性转发', '一组交换机形成**循环缓冲依赖（CBD, Cyclic Buffer Dependency）**且环上所有相关队列同时处于暂停：每台都占着下游需要的缓冲、等下游释放缓冲，严格 **0 转发**'],
            ['是否必须有环', '**不需要环路**。一个单点坏 NIC 通过树状向上游扇出就能波及全网', '存在循环缓冲依赖（CBD）通常是**必要条件，但不是充分条件**（HotNets 2016 证明有 CBD 也可能只是间歇暂停而不死锁）'],
            ['源头停掉/故障修好后', '若由瞬时突发引起，源头降速后可自行缓解；若由坏 NIC 固件 bug 停住收包流水线持续发 Pause，故障源不停则不会自行消失', '**不会自愈**。即使路由修好了、源头流量停了、甚至重启所有服务器，交换机之间的 Pause 环仍可能残留不解'],
            ['典型诱因', 'NIC 接收流水线 bug 停收 → 缓冲常满 → 不停发 Pause（Guo 2016 六步级联卡死全网）；慢接收端（如 MTT cache miss 拖慢 DMA，2MB 大页可缓解）持续触发 PFC', '路由环路（BGP 收敛瞬态环、SDN 更新）、链路故障后的 DOWN-UP 非最短重路由、**未知单播洪泛**破坏 Clos UP/DOWN 单调性'],
            ['防御与恢复', 'NIC PFC watchdog + Switch PFC watchdog；修复 NIC bug、MTT 大页与慢消费', '预防优先：严格无死锁路由（UP/DOWN、LASH）、禁止广播/多播/未知单播进 lossless 类；兜底靠 watchdog 超时后**主动打破无损（忽略 PAUSE、丢弃相关包）或端口复位**']
          ]
        },
        paragraphs: [
          '**两个教科书级真实案例**：① Guo et al. SIGCOMM 2016（Azure 生产经验）——ARP 表典型超时 **4 小时**、MAC 地址表超时 **5 分钟**。当 ARP 项还在而 MAC 表项老化消失，交换机知道 IP 对应 MAC 却不知道 MAC 在哪个口，形成“不完整 ARP 项”并按以太网规则**未知单播 Flooding**。若这些洪泛包属于 lossless 优先级，就会灌进跨层上行/回程链路，破坏 Clos 的 UP→DOWN 山谷路由，叠加业务拥塞形成跨 4 台交换机的 PFC 死锁。微软的对策：对 lossless 类流量在 ARP 项不完整（缺 MAC 表项）时**直接丢弃不洪泛**，并总结“广播和多播对无损网络是危险的，不应放进 lossless 类”。',
          '② CBD 必要非充分与速率阈值——HotNets 2016（`https://www.microsoft.com/en-us/research/wp-content/uploads/2016/11/rdmahotnets16.pdf`）推导单流路由环模型：环上 `n` 个节点、链路带宽 `B`、包初始有效 TTL，注入速率 `r` 形成自维持死锁的边界为 `r > r_d = n·B / TTL`。实测 `n=2, B=40 Gb/s, TTL=16` 时理论阈值 `2×40/16 = 5 Gb/s`——注入低于约 5 Gb/s 即使有环也不死锁，超过才进入死锁。若把 lossless 类的初始有效 TTL 限制到不超过环长 `N`，死锁阈值就 ≥ 链路带宽 `B`（注入率不可能超过 B），从数学上消除该类死锁。',
          '**Watchdog 的本质是“弃车保帅”**：Guo 2016 双看门狗中，NIC 侧检测收包流水线停止 **100 ms** 且正在发 PAUSE 时禁止 NIC 继续发 PAUSE（防害别人，但本机通常仍需重启恢复）；ToR 侧发现面向服务器端口有排队包发不走且持续收到 PAUSE 时关闭该端口 lossless 并丢包，PAUSE 消失持续 **200 ms** 后自动恢复 lossless。现代 Cumulus PFC Watchdog 默认轮询周期 `100 ms`、`robustness=3` 次，要求出口队列有积压 + 发送帧数低于阈值（无进展）+ 收到 Pause 时长超阈值（默认 `rx-pause-duration multiplier = 9900`，即周期时长的 99%，约 99ms）同时成立才触发：**停止处理该 TC 收到 PAUSE 并丢弃发往该出口队列的新入包**。它不是“保证无损恢复”，而是**故意破坏无损（受控丢包）来拯救全网不死**。'
        ]
      },
      {
        heading: 'RFC 3168 ECN 与 RoCEv2 RCM / CNP：信号怎么从出口队列回到源 QP',
        paragraphs: [
          'ECN 在 IPv4 `ToS` 或 IPv6 `Traffic Class` 低 2 位编码：`00` Not-ECT、`01` ECT(1)、`10` ECT(0)、`11` CE。路由器/交换机 AQM（如 RED 阈值标记）在**队列彻底满之前**检测到初起拥塞时，仅对 ECT 包把 ECN 改为 CE（替代丢包），后续路由器保持 CE 不抹掉；但**队列真满了 ECN 也救不了，照样 drop**。',
          '普通 TCP 收到 CE 后按 RFC 3168 在下一个 TCP ACK 里置 ECE，发送端降 cwnd 并置 CWR 回告（DCTCP RFC 8257 才改进了精确 CE 比例统计与 `Alpha` EWMA，且 DCTCP 仍是 TCP cwnd 控制，不是 CNP）。RoCEv2 数据面没有 TCP 头，RC 硬件 ACK 不承担拥塞反馈，因此 IBTA A17 §A17.9.3 定义 **RoCEv2 Congestion Management（RCM）**：接收端 HCA（NP, Notification Point）收到 ECN=`11` 的有效 RoCEv2 包时，向流的源端 HCA（RP, Reaction Point）发 **CNP（Congestion Notification Packet）**，HCA 收到 CNP 后对指定 QP 降速。',
          '**CNP 为什么要走高优先级且不被 PFC 暂停**：DCQCN 论文指出 `we send CNPs with high priority, to avoid missing the CNP deadline, and to enable faster convergence`——正常无拥塞时根本没有 CNP，拥塞时 CNP 是救命调速指令。若 CNP 排在拥塞数据流后面、或者被同一优先级的 PFC 一起 Pause 住，调速闭环就被自己的反压堵死了。Cumulus 默认/示例把 CNP 映射到 `PCP 6 / DSCP 48 → SP 6 → TC 6`（Strict Priority 严格优先调度，不跟 RoCE 数据 TC3 抢 DWRR），PFC 只对 SP3 开、不对 SP6 开。NIC 端常见参数 `cnp_dscp=48`、`cnp_802p_prio=6`、`min_time_between_cnps`（默认固件版本不一，示例有 4 µs，2015 论文用 50 µs，需标来源）。'
        ],
        code: [
          '【RoCEv2 CNP 精确线格式（IPv4，无 VLAN）】',
          'Ethernet(14B)：DMAC/SMAC，EtherType=0x0800',
          'IPv4(20B)：IHL=5，DSCP 常配 48（CNP 专用），Protocol=0x11(UDP)，TTL/HopLimit 合法，Total Length = 60B (0x003C)',
          'UDP(8B)：dport = 4791（双向都是 4791），sport 流熵，Length = 40B (0x0028)，Checksum=0',
          'BTH(12B)：OpCode = 0x81；byte1 = 0x00（SE=0, M=0, PadCnt=0）；P_Key = 与触发 CNP 的原标记包相同；',
          '          byte4 常见 0x40（B 位，部分抓包如此，但 A17 CA17-29 规定 RoCEv2 端口忽略 F/B 位）；',
          '          DestQP(24b) = ★ 发送端本地“待限速的那条发起流 QP”的 QPN（即原数据流在 A 侧的 QPA，而非 B 的 QPB）；',
          '          PSN = 0，AckReq = 0',
          'Reserved(16B)：发送端必须全 0（MUST be set to 0），接收端忽略',
          'ICRC(4B)：按 RoCEv2 ICRC 规则（ToS/TTL/HdrCsum/UDP Checksum 按全 1 计算）',
          'FCS(4B)',
          '长度核算：BTH 12 + Reserved 16 + ICRC 4 = UDP Payload 32B → UDP Length = 8+32 = 40B；',
          '         IP Total Length = 20+40 = 60B；线帧长（含 FCS、不含前导码/IFG、无 VLAN）= 14+60+4 = 78B。'
        ].join('\n'),

      },
      {
        heading: '三个硬件计数器的排障断链定位法',
        table: {
          headers: ['排查步骤', '计数器观测现象', '结论与下一步'],
          rows: [
            ['① 交换机有没有标 CE，包有没有到接收端？', '`np_ecn_marked_roce_packets` 在拥塞时**不涨**，或交换机端口 ECN 标记数不涨', '包没走到被标 CE 的队列：检查流量是否真的在预期优先级（DSCP/trust 映射错、流量走了别的优先级）、ECN 阈值是否太高/未在该 TC 开启、或根本没有拥塞（瓶颈其实在主机 PCIe/接收端处理慢）'],
            ['② 接收端 NP 有没有把 CE 变成 CNP？', '`np_ecn_marked_roce_packets` **在涨**，但 `np_cnp_sent` **不涨/极少**', 'CE 已经到接收 HCA，但 CNP 没发出来：检查 `roce_np` 对应 priority 的 `enable` 开关是否打开、`min_time_between_cnps` 是否过大、PFC/流控是否卡住 NP 处理'],
            ['③ 发送端 RP 有没有收到并执行降速？', '`np_cnp_sent` **在涨**，但发送端 `rp_cnp_handled` **不涨（或为 0）**', 'CNP 死在回程或被忽略：检查 CNP 是否被 PFC 同优先级暂停、回程队列是否拥塞丢 CNP（CNP 优先级/Strict 配置错）、DSCP 48 到 SP 6 映射是否被 L3 路由重写、发送端 `roce_rp` 开关是否关闭；另看 `rp_cnp_ignored` 区分“收到但因状态不符忽略”']
          ]
        },
        code: [
          '# ConnectX 系列 RoCE ECN/CNP 硬件计数器路径（在接收端查 np_*，在发送端查 rp_*）',
          'grep -H . /sys/class/net/eth0/ecn/roce_np/counter/* 2>/dev/null || true',
          '# 底层计数也暴露在 hw_counters / ethtool -S（名称随驱动版本在 hw_counters 或 sysfs 下）',
          'ethtool -S eth0 | grep -E "np_ecn_marked_roce_packets|np_cnp_sent|rp_cnp_handled|rp_cnp_ignored"',
          'cat /sys/class/net/eth0/ecn/roce_np/cnp_dscp /sys/class/net/eth0/ecn/roce_np/cnp_802p_prio',
          'cat /sys/class/net/eth0/ecn/roce_np/min_time_between_cnps'
        ].join('\n')
      },
      {
        heading: 'DCQCN 三状态机与公式（SIGCOMM 2015）',
        paragraphs: [
          'DCQCN 在 NIC 硬件中为**每条被限速流/QP**维护 `RC`（当前速率 Current Rate）、`RT`（目标速率 Target Rate）、`α`（拥塞削减因子，初始值 1），以及速率恢复 `Timer`、`ByteCounter` 和 `AlphaTimer`。它不是 QCN（无 quantized feedback），也不是 DCTCP（无 per-ACK 反馈），不能直接照搬 DCTCP/QCN 参数。'
        ],
        table: {
          headers: ['角色', '位置与输入', '精确行为 / 公式'],
          rows: [
            ['CP（Congestion Point）', '交换机**出口队列（egress queue）**；输入当前/平均队列长度 `q`', 'RED-ECN 概率函数：`q ≤ Kmin` 时 `p(q)=0`；`Kmin < q ≤ Kmax` 时 `p(q) = ((q - Kmin)/(Kmax - Kmin)) × Pmax`；`q > Kmax` 时 `p(q) = Pmax`。动作是把 IP ECN 改为 `CE(11)`，包继续发往接收端（不丢包）'],
            ['NP（Notification Point）', '接收端 HCA；输入带 CE 标记的数据包', '某流第一次收到 CE 包时**立即发 1 个 CNP** 并启动周期 `N` 的计时器；在 `N` 微秒窗口内若再收到该流 CE 包只记标志不重发；计时器到期时仅当窗口内见过 CE 才补发一个 CNP 并重启计时。效果：每流最多每 `N` 微秒 1 个 CNP（论文 `N = 50 µs`）'],
            ['RP 降速（CutRate）', '发送端 HCA 收到 CNP', '`RT = RC`（记下当前速率为目标速率）；`RC = RC × (1 − α/2)`（`α=1` 时乘性降到一半，`α=0.2` 时降到 0.9 倍）；并复位恢复计数（Timer/ByteCounter，T=0, BC=0）'],
            ['α 平滑更新', '按周期 `K` 更新（论文要求 `K > N`）', 'EWMA 语义：有拥塞反馈时 `α = (1−g)·α + g`（一般式 `(1−g)α + g·F`，`F` 为反馈比例）；在 `K` 内无反馈时 `α = (1−g)·α` 几何衰减趋向 0。注意避免“同一周期既在 on_cnp 更新 α 又在 AlphaTimer 叠加两次”的实现错误'],
            ['RP 恢复：Fast Recovery', '无新 CNP 时，Timer（每 `T` 到期，`T++`）与 ByteCounter（每发 `B` 字节，`BC++`）**双驱动赛跑**', '按 `max(T, BC)` 与快恢复阈值 `F = 5` 比较：前 5 次快速向目标速率靠拢：`RC = (RT + RC) / 2`（5 次迭代迅速逼近原速率）'],
            ['RP 恢复：Additive Increase', '超过 Fast Recovery 步数后', '目标速率本身按固定步长抬高：`RT = RT + RAI`，再执行 `RC = (RT + RC) / 2`（Table 2：`RAI = 40 Mbps`）'],
            ['RP 恢复：Hyper Increase', '`min(T, BC) > F`（既超时间隔又已发够字节阈值，久未遇拥塞）', '借用 QCN 的超快速率拉升阶段，使长期未拥塞的流迅速 ramp 回高带宽'],
            ['起跑行为：无慢启动', '新流启动时', '论文原文：`When a flow starts, it sends at full line rate`（**线速起跑，没有 TCP 慢启动**）！这正是为什么 DCQCN 不能取消 PFC——在第一个 RTT/CNP 反馈回来之前，多对一 incast 已经以线速冲进交换机，需要 PFC 吸收未降速前的突发']
          ]
        }
      },
      {
        heading: '论文最终参数 vs Strawman：g = 1/256，不是网上流传的 1/16',
        table: {
          headers: ['参数', 'DCQCN 2015 Figure 14 / Table 2 最终部署值', '常见误传与说明'],
          rows: [
            ['`g`（α 平滑增益）', '**`1/256`**', '**最高频误传 `g=1/16`**：论文 §5.2 里 `g=1/16` 只是照搬 QCN/DCTCP 的初始 strawman 对照值，会导致两流不收敛；经参数扫描后最终部署采用 `1/256`（`g=1/16` 也是 DCTCP RFC 8257 提到的部分实现参考值，别张冠李戴）'],
            ['`Kmin` / `Kmax`（ECN 阈值）', '`Kmin = 5 KB`、`Kmax = 200 KB`（十进制字节尺度，约 5 KB / 200 KB）', '极小阈值换低队列时延；注意现代固件默认阈值可能大得多（如 MB 级），需按端口速率/BDP 调'],
            ['`Pmax`（最大标记概率）', '`1%`（`0.01`）', '不是 100%！小 Pmax 按概率给高带宽流更多 CE 反馈，兼顾公平；截断模式（Kmin=Kmax, Pmax=1）是另一组对照'],
            ['`N`（CNP 最小间隔）', '`50 µs`（2015 论文 40G CX-3 Pro 环境）', '现代 NIC 固件常小得多（示例 4 µs），做成预设选择而非唯一常量'],
            ['`K` / `τ′`（α 更新周期）与 Timer `T`', '`K = 55 µs`（必须 > `N = 50 µs`，留 5 µs 余量防两次 CNP 间误衰减）；恢复 Timer `T = 55 µs`', 'Byte Counter `B = 10 MB`（故意设大避免字节计数主导超增导致不公平）'],
            ['`F` 与 `RAI`', '`F = 5`（Fast Recovery 固定步数）、`RAI = 40 Mbps`', '超加性 Hyper Increase 步长另由 QCN 式参数控制']
          ]
        },
        paragraphs: [
          '论文最终验证效果：在 40 Gb/s 链路上，`g=1/256`、55 µs Timer、RED-ECN 下，1:1 到 19:1 的 incast 总吞吐始终保持 **> 39 Gb/s**，交换机队列长度从未超过 **100 KB**（约 20 µs 排队时延）；PAUSE 帧数量从只开 PFC 时的十万量级降到接近零的极低量级。'
        ]
      },
      {
        heading: '`Kmin < Kmax < Xon < Xoff` 与入口/出口位置差异',
        paragraphs: [
          'NVIDIA 工程师在官方排障回复中给出的经验次序是 **`Kmin < Kmax < Xon < Xoff`**：让 ECN 的标记区间整体落在 PFC 恢复门限（XON）之下，从而 **ECN 先于 PFC 触发、PFC 在队列更高水位才兜底、回落时也先解除 PFC 再退出 ECN 区间**。但绝不能把四个数字当成同一把尺子上的字节刻度直接比：DCQCN §4 原文明确写 `ECN marking is done on egress queue while PAUSE messages are sent based on ingress queue`——Kmin/Kmax 作用在**每个出口队列**，XON/XOFF 作用在**每个入口 PG**。',
          'DCQCN §4 用 Arista 7050QX32（32×40G、12MB 共享缓冲、8 个 PFC 优先级、1500B MTU）算过静态阈值难题：最坏每端口每优先级 headroom `tflight ≈ 22.4 KB`，8 个优先级全静态无损时每入口队列静态 `tPFC ≤ 24.47 KB`；若一个入口扇出到 `n` 个出口同时拥堵（同一入口缓冲被 `n` 个出口队列一起抽水），要保证 `tECN` 在扇出总和之前触发，倒推出静态 `tECN < 0.85 KB`——比一个 1500B 包还小，物理上不可行。工程解法是用**动态共享缓冲阈值**（`tPFC` 随共享池剩余空闲量 `s` 动态调整，论文示例 `tPFC = β(B − 8n·tflight − s)/8`、`β = 8`）配合 ECN `Kmin/Kmax/Pmax`，同时用独立入口/出口模型记账：每个包既计入 `egress_queue[e]`（给 ECN 用），又计入 `ingress_pg[p]`（给 PFC XOFF/XON 与 headroom 用），出队发送后释放缓冲占用。'
        ]
      },
      {
        heading: 'Lossless 与 Lossy 都开 ECN；Spectrum-X 与 IB CCA 的位置',
        table: {
          headers: ['维度', 'Lossless RoCE（PFC 开 + ECN 开）', 'Lossy RoCE（PFC 关 + ECN 仍开）'],
          rows: [
            ['PFC 配置', '在 RoCE 优先级（如 SP3）开 PFC、配 lossless 缓冲池与 Headroom', '在 RoCE 优先级关闭 PFC（Cumulus `roce mode lossy` 默认 `Enable PFC on switch priority 3 = NO`）'],
            ['ECN / 拥塞控制', '**仍然开启 ECN**，配 DCQCN 或厂商 CC；稳态目标 PAUSE 计数接近 0', '**同样开启 ECN**（Cumulus lossy 文档直接写 `To enable RoCE with ECN`；Cisco 称 Resilient RoCE），靠端到端 CC 提前降速'],
            ['超出反馈能力的微突发', 'PFC 顶住上游，正常无竞争丢包；代价是潜在 HoL/victim/反压扩散、极端 Storm/Deadlock 风险', '缓冲满后 tail-drop/RED drop，靠 RC 硬件重传恢复：经典 GBN 放大重传、ACK 丢失触发毫秒级 LAT；现代选择性重传 NIC 韧性更强，但不是“随便丢都无感”'],
            ['优先级共存安全', 'TCP/存储普通流量必须放独立**不开 PFC** 的优先级（如 TC0），避免 RoCE 反压殃及 TCP', '无 PFC 风暴/死锁风险，但仍需防止 RoCE 大流把同队列 TCP 饿死或推入全局丢包'],
            ['一句话纠正误区', '**“Lossless 用 PFC、Lossy 用 ECN，二者二选一”是错的**：Cumulus 两种模式默认都开 ECN，区别在是否用 PFC 做逐跳防丢兜底。', '关 PFC 是选择用重传韧性/新传输换“无反压扩散与死锁免疫”，不是“开 ECN 的专属模式”。']
          ]
        },
        paragraphs: [
          '**Spectrum-X（遥测拥塞控制 + 自适应路由 + DDP 性能隔离）**：Spectrum-X 把 Spectrum-4 交换机与 BlueField-3 / ConnectX SuperNIC 协同，走以太网开放生态但不等于“裸 ECMP + 裸 RoCE”。交换机提供精细队列/拥塞遥测与细粒度逐包自适应路由（AR），SuperNIC 侧做遥测驱动的拥塞控制与**硬件重排（DDP, Direct Data Placement / 乱序包按序直接落盘落显存）**，使网络可以做逐包分散而应用仍看到按序交付、不用承受传统 RC GBN 重传惩罚；同时具备多作业/流量性能隔离。边界也很关键：**交换机自适应路由解决不了终点多对一（incast）本身**——几十条不同路径的包最后同时挤向同一个目的端口时，每条单播路径都不拥塞但终点出口超订，必须靠端到端 metering / 拥塞控制（SuperNIC 遥测 CC、接收端准入、DCQCN 类等）按目标速率限速。',
          '**IB 侧对照**：IB 默认用逐 VL 信用流控防溢出（先拿 FCCL 信用再发，非 PFC 事后 Pause），之上可选 CCA（FECN→BECN→CCT/CCTI 按 QP/SL 加大 IPD 注入间隔，标准 OpenSM 默认关闭且标 EXPERIMENTAL）。游戏中把 `fabric` 在 `ib` 与 `rocev2` 间切换时，仪表盘应同步切换“信用条（64B block）+ FECN/BECN/CCTI”与“PFC Pause/Resume + IP ECN CE/CNP/DCQCN α·RC”，不要两套混显。'
        ]
      }
    ],
    sources: [
      { label: 'DCQCN 原论文：Congestion Control for Large-Scale RDMA Deployments（SIGCOMM 2015）', url: 'https://conferences.sigcomm.org/sigcomm/2015/pdf/papers/p523.pdf' },
      { label: 'Guo et al.：RDMA over Commodity Ethernet at Scale（SIGCOMM 2016：GBN、Storm/Deadlock、Watchdog）', url: 'https://www.microsoft.com/en-us/research/wp-content/uploads/2016/11/rdma_sigcomm2016.pdf' },
      { label: 'RFC 3168：The Addition of Explicit Congestion Notification (ECN) to IP', url: 'https://www.rfc-editor.org/rfc/rfc3168.html' },
      { label: 'IEEE 802.1Q Clause 36 PFC 文本提案（01:80:C2:00:00:01、0x0101、512-bit quanta、Headroom）', url: 'https://www.ieee802.org/1/files/public/docs2024/dt-seaman-clause-36-proposal-0124-v1.pdf' },
      { label: 'NVIDIA Cumulus Linux 官方文档：RoCE（Lossless/Lossy 均开 ECN、SP3/SP6、TC6 Strict）', url: 'https://docs.nvidia.com/networking-ethernet-software/cumulus-linux-512/Layer-1-and-Switch-Ports/Quality-of-Service/RDMA-over-Converged-Ethernet-RoCE/' },
      { label: 'NVIDIA Spectrum-X 官方技术博客（遥测 CC、自适应路由与平台协同）', url: 'https://developer.nvidia.com/blog/optimize-large-scale-ai-workloads-with-nvidia-spectrum-x/' }
    ]
  },

  {
    id: 'topology',
    category: '集群拓扑',
    title: '拓扑与收敛比：Clos、Rail 与超订的代价',
    subtitle: 'r²/2 与 k³/4、下行/上行方向约定、对分带宽单向口径与 Rail-only 带宽税',
    tags: ['Clos', 'Fat-tree', '收敛比', '对分带宽', 'Rail-optimized', 'Rail-only', 'Dragonfly', 'Torus'],
    blocks: [
      {
        heading: '两层与三层 Clos 的规模上限公式（先数端口，再谈理想带宽）',
        paragraphs: [
          '数据中心里的 Spine-Leaf 是 folded-Clos（折叠 Clos），在 HPC/AI 语境常与 Fat-tree 混用。端口基数（radix）为 `r` 的同速率交换机搭两层全二分 Spine-Leaf：设每台 Leaf 下行 `D` 条、上行 `U` 条，则 `D + U ≤ r`；Leaf 要全连到全部 `S` 台 Spine（每对 Leaf–Spine 1 条线）要求 `S ≤ U`，Spine 的端口要接得下所有 `L` 台 Leaf 要求 `L ≤ r`。因此最大端点数 `N = L·D ≤ r·D`。',
          '1:1 非阻塞时 `D = U = r/2`、`S = r/2`，于是 **`N_max = r²/2`**（注意 Leaf 数量 `L=r`，Spine 数量 `S=r/2`）。以 64 口交换机为例：`r=64` → `N=2048` 端点，`64` 台 Leaf + `32` 台 Spine = `96` 台交换机。若放宽到下行:上行 = `k:1`，`D = r·k/(k+1)`，连续近似最大端点 `N_max ≈ r²·k/(k+1)`（整数端口向下取整），`k=2` 时约 `r²·2/3`，`k=4` 时约 `0.8r²`。'
        ],
        table: {
          headers: ['模型', '关键参数与公式', '规模算例', '代价/约束'],
          rows: [
            ['两层 Spine–Leaf（1:1）', 'Leaf `L ≤ r`、Spine `S ≤ U`、每 Leaf `D=U=r/2` → `N = L·D ≤ r²/2`', '`r=64`：2048 端点、96 台交换机', '跨 Leaf 必过 Spine；受交换机端口基数限制，再大必须上三层或扩平面'],
            ['两层放宽收敛 `k:1`（下行:上行）', '`D = r·k/(k+1)`，`U = r/(k+1)`，`N ≈ r²k/(k+1)`', '`r=64, k=4`：`U=12, D=48`（占 60 口），`L=64` 台 Leaf、`S=12` 台 Spine，端点 3072、共 76 台交换机', '每端点跨层平均分到的单向带宽降为 `B_inj/k`（400G 在 4:1 下跨层只剩 100G 量级）'],
            ['Al-Fares `k`-ary 三层 Fat-tree（`k` 为偶数，`k` 口交换机）', '`k` 个 pod，每 pod `k/2` edge + `k/2` aggregation；每 edge 接 `k/2` 服务器；core 数 **`(k/2)² = k²/4`**；端点总数 **`N = k³/4`**', '`k=64`：core `1024` 台，端点 `64³/4 = 65,536`', '架构容量可做到 1:1 全对分，但 ECMP 哈希不均与多层极化仍会让“容量 1:1”不等于“实测 1:1”']
          ]
        }
      },
      {
        heading: '收敛比方向统一：本百科与游戏一律写“下行容量 : 上行容量”',
        paragraphs: [
          '收敛比（oversubscription / 收敛比，有的文献也叫 subscription ratio）方向极易写反。本游戏统一约定 **`OSR = 下行总容量 / 上行总容量 = (D·b_d) / (U·b_u)`**：写成 `2:1` 表示下行是上行两倍、上行只有下行一半（跨层平均每端点单向带宽降为 `B_inj/2`）；`1:1` 表示上下行对称非阻塞。模型字段 `PresetParams.oversubscription` 和 `TopologyCapacitySummary.oversubscriptionWorst` 也遵循这个数值（`1` = 1:1，`2` = 2:1，`oversubscription: 1` 不是超订 1 倍欠账）。',
          '生产论文的写法并不统一，必须对照上下文：Meta Llama 3（24K H100 RoCE）论文 §3.3.1 原文写 pod 内（3,072 GPU、192 个机架各 16 GPU）full bisection，而 Aggregation 层连接同楼 8 个 pod（共 24K GPU）的 oversubscription ratio of **`1:7`**——原句没有在同一句内写清分子分母方向。按本百科“下行:上行”口径，`1:7` 字面若照抄会被误读成“上行是下行 7 倍（超额供给 7 倍）”，而实际上 Llama 3 想表达的是顶层跨 pod 带宽收敛（常见解读是上行/下行约 1:7 即约 7:1 下行超订）。所以引用 Llama 3 时必须保留原文写法并加粗提醒“原文方向未在句内注明，请结合拓扑容量或 `up:down` 定义核对”，不能直接塞进我们的 `down:up` 字段。'
        ],
        callout: {
          tone: 'amber',
          title: '对分带宽（Bisection Bandwidth）：先写清“单向”还是“双向合计”',
          text: '把 N 个端点均分成两半（各 N/2），所有均衡切面的最小跨切链路容量是对分带宽容量上界。全双工链路的“双向合计”数值是“单向”的 2 倍：例如 `r=64, 1:1`、400G 链路，单向对分带宽上界是 `32×32×400G = 409.6 Tb/s`（`N·B_inj/2 = 2048×400G/2`），双向合计加总则是 `819.2 Tb/s`。本游戏 `TopologyCapacitySummary.bisectionEstimateGbps` 注释明确为 unidirectional aggregate estimate（单向聚合估计）。均匀两层 Leaf–Spine 在 Leaf 层收敛比 `k:1` 时，单向跨切上界 `BW_bisect^(→) ≤ min(N·B_inj/2, (L/2)·U·b_u)`；多机实际流量还受多层最小割与哈希实际负载共同限制。'
        },
        code: [
          '# 固定 D=32 个下行端点（每台 400G，下行标称总容量 12.8 Tb/s）不变，砍上行看跨层能力变化：',
          '# 1:1 → U=32，占用 64 口，上行 12.8 Tb/s，跨层每端点份额 400G',
          '# 2:1 → U=16，占用 48 口，上行 6.4  Tb/s，跨层每端点份额 200G（-50%）',
          '# 4:1 → U=8 ，占用 40 口，上行 3.2  Tb/s，跨层每端点份额 100G（-75%）',
          '# 故障也算“降上行”：4 个 Spine 平面挂 1 个 → 可用上行变 3/4，等效收敛从 1:1 变 1.33:1'
        ].join('\n')
      },
      {
        heading: 'Rail-optimized、Multi-plane、Rail-only：三种常被混画的结构',
        paragraphs: [
          '**Rail（轨道）**是一个逻辑分组：8-GPU 服务器的 `local_rank = 0..7` 通常对应本机 `NIC_0..7`；所有服务器中 `local_rank = j` 的 NIC 接入 **Rail-j** 的 Leaf（组）。在 `rail_group_size`（同一 Leaf/Leaf 组覆盖的节点数）范围内，`Node A` 的 `GPU_j` 到 `Node B` 的 `GPU_j` 同轨只过 **1 台 Leaf（1 个交换机跳）**；超出该 Leaf 组覆盖范围、或跨到不同 `local_rank`（跨 rail），才走 Spine 层（Leaf–Spine–Leaf，3 个交换机跳）。rail 数不必死等于 8：4-way rail / rail-group 变体可把 8 个 NIC 两两一组接 4 台 Leaf（如部分 8 卡 PCIe 机每 2 个 rank 进一组），游戏用 `Device.rail` 表达逻辑轨号。',
          'NCCL 建多条并行 channel（逻辑 ring/tree）把梯度切块分给不同通道，若第 `i` 通道落在 `NIC_i / Rail_i`，流量天然分散在不同 Leaf 上、跨机同轨短跳，减少跨轨 Spine 争用。这就是 AI 训练偏爱 Rail-optimized Clos 的核心原因（配合 PXN 后还能在机内换轨）。',
          '**Rail-only 为什么对稠密 LLM 训练损失小**：LLM 并行中超过 75% 的通信字节是 TP 流量（留在 HB/NVLink 域内），网络域（NIC 域）主要是 DP 梯度同步和 PP 激活传递；只要调度器按同 `local_rank` 对齐 DP/PP，跨机流量就天然留在同轨。跨轨 AllGather 可改分层集合通信（HB 域内先归约 → 同轨 NIC 域跨机 → HB 域内分发）。MoE All-to-All 跨轨需 HB 转发：arXiv v4 版本正文给的开销约 **4.1%–5.6%**，而 HotI 2024 会议版 PDF 摘要写 **8.2%–11.2%**——两个公开版本数字不同，引用时必须注明版本，不可混写。',
          '**Rail-only 的容错软肋**：链/轨交换机坏掉时可用性边界与对应 rail 绑定，但交换机总数少使故障点更少；整台 HB 域（服务器）坏掉可整机迁移到同轨新服务器。最麻烦的是**单 GPU 坏掉且本机满载、必须从另一台服务器借一块 GPU 补位**：借来的 GPU 属于另一条 rail，跨轨通信全走异机 NVLink/HB 转发，既付带宽税又破坏 HB 域封闭性，形成新瓶颈（论文建议小 HB 域满载时**整台服务器迁移**，或用 OCS 光交换重构换入同位置健康 GPU）。'
        ],
        table: {
          headers: ['结构', '精确定义', '跨轨/跨平面路径', '优势与代价'],
          rows: [
            ['Rail-optimized Clos', '每台服务器第 `r` 张 NIC 优先接 `Rail r` Leaf/Leaf 组；各 rail 的 Leaf 仍通过 Spine 层互连成 any-to-any Clos（Spine 是共享的跨轨骨干）', '同轨且在 Leaf 覆盖组内：1 Leaf 跳；跨轨或超出 Leaf 组：走 Spine 或先用 PXN 在机内换轨', '主流量轨对齐、干扰少、延迟可预测；保留跨轨 any-to-any 兜底；仍要买 Spine 与跨轨光模块'],
            ['Multi-plane（多平面）——文献三种用法必须区分', '① **独立故障域双/多平面**：NIC 双端口分别进 Plane A、Plane B 两套完全独立 Leaf–Spine（如 DGX B300 twin-planar：每 GPU `2×400GbE` 分走蓝/绿平面，core 层互不连接）；Alibaba HPN dual-plane：NIC `2×200G` 分别到非堆叠 `ToR1/ToR2` 映射平面 0/1。② **每 GPU 单端口、多 NIC 分属多个独立 Fat-tree（MPFT）**：平面间物理隔离。③ **Clos 内部平行 Spine 平面**：仅指一组平行 spine 交换机，不是独立端到端故障域', '平面①内同端口 0 的流量只到对端端口 0，端口 1 走另一平面；跨平面切换发生在端侧（bond/平面负载均衡器），不是网络内部互通', '独立平面故障域：单台交换机/光模块/线缆故障时，twin-planar 架构可切到另一平面以**原始 1/2 带宽继续运行**（应用不收到 RDMA 连接中止）；HPN 双平面消除汇聚层哈希极化且保持 1:1，非堆叠 dual-ToR 避免堆叠控制面耦合级联故障。成本是更多 NIC 端口与布线'],
            ['Rail-only（纯轨道，无跨轨 Spine）', '保留机内 HB 域（NVLink/NVSwitch）+ 每轨独立非阻塞 Leaf/轨内网络，**彻底删掉跨轨 Spine 与跨轨网络链路**；不同 rail 在网络层互不相连', '跨轨流量必须借道机内 HB 域转发：`节点1 GPU_1 →(机内 NVLink/NVSwitch)→ 节点1 GPU_2（属 Rail 2）→ NIC_2 → Rail 2 网络 → 节点2 GPU_2`（与 PXN 思想同源）', '省掉 Spine 和大量跨轨光缆：论文报告网络成本降 **38%–77%**、功耗降 **37%–75%**；但产生 **bandwidth tax（带宽税）**（额外占用两端机内 NVLink 并增加本地转发跳）。']
          ]
        },

      },
      {
        heading: 'Dragonfly 与 Torus：为什么超算常用而通用 GPU 训练更多选 Clos',
        table: {
          headers: ['拓扑', '结构与规模公式', '跳数与对分带宽', '路由/拥塞痛点与适用场景'],
          rows: [
            ['Dragonfly / Dragonfly+（Kim, Dally et al., ISCA 2008）', '每组 `a` 个 `k` 口路由器：每路由器 `p` 个端点口、`h` 条组内通道、`h` 条全局通道（连其它组）；最大组数 `g ≤ a·h + 1`，最大端点 `N = a·p·(a·h + 1)`；带宽均衡参考 `a ≥ 2h, 2p ≥ 2h`。64 口路由器可达 >256K 端点', '网络直径仅 3 跳量级（最小路由最多经过 **1 条全局光链路**）；组内全连/1D flattened butterfly，组间全局链路少', '最大优势是省昂贵的长距全局光缆（2008 特定成本模型下比 folded-Clos 低约 52%，不是今天的通用报价）。阿喀琉斯之踵是**全局链路少导致热点**，高度依赖全局自适应路由 UGAL（最小路径 MIN 与非最小 Valiant 路径 VAL 间动态选择）；源路由器对**远端非直连全局链路**存在局部队列信息盲区，需要 VC 判别或 credit RTT 等全局状态估计。代表：Cray Aries、HPE Slingshot'],
            ['3D Torus（`k×k×k`，`N=k³`）', '直接互连网格加首尾环绕 wraparound，无外部核心交换机，**每节点固定 6 个邻居（度 6）**，包经中间节点转发（direct network）', '直径 `3·⌊k/2⌋`（固定 3 维随 `N^{1/3}` 增长）；跨半切链路 `O(k²)=O(N^{2/3})`，**每端点摊到的对分带宽随 `N^{-1/3}` 下降**', '省核心交换机成本；适合维度有序 ring/stencil，但 any-to-any/AlltoAll 易受对分带宽与距离限制。Google TPU v4 用 OCS（MEMS 光路交换，成本 <5%、功耗 <3%）把 64 个 `4×4×4` cube 重构成 4096 芯片 twisted 3D Torus 并绕开故障，靠的是芯片 ICI + OCS 重构 + XLA 编译器全栈垂直协同，不能直接推广到任意以太网 GPU 集群']
          ]
        },
        bullets: [
          '**现代 AI 训练偏爱 Rail-optimized Clos 的 6 条理由**：① LLM 通信稀疏且可预测（TP/SP 大流量留在 HB 域，DP/PP 跨机流量同轨对齐）与 rail 物理结构同构；② 与 NCCL 多通道 Ring/分层 Tree/PXN 协同最好，跨轨段可用 PXN 在机内换轨；③ 同轨跳数少、跨轨干扰少，尾延迟与同步步进可预测；④ 可在不承载大流量的层（跨 Pod/Core）按调度器放置安全超订省钱，把 1:1 留给关键 SU/Pod；⑤ 商用 IB/RoCE 交换生态、NCCL 自动拓扑检测、UFM/NetQ 运维和任意子集任务调度成熟；⑥ 是“分层分配带宽”而非“无脑全 1:1 全互联”——一旦任务放置破坏 locality 或多链路故障，高层超订会立刻反噬（如 HPN 只在跨 Pod Core 对稀疏 PP 流量放 `15:1` 下行:上行超订，释放 87.5% 端口换来 tier 规模翻倍，tier 内保持 1:1）。'
        ]
      }
    ],
    sources: [
      { label: 'Al-Fares et al.：A Scalable, Commodity Data Center Network Architecture（SIGCOMM 2008）', url: 'https://dl.acm.org/doi/10.1145/1402946.1402967' },
      { label: 'MLSys Book Vol.2：Network Fabrics（两层/三层规模与对分带宽公式）', url: 'https://mlsysbook.ai/vol2/network_fabrics/network_fabrics.html' },
      { label: 'NVIDIA HGX B300 网络物理拓扑（Rail-optimized 官方架构）', url: 'https://docs.nvidia.com/reference-architectures/hgx-ai-factory/networking-physical-topologies' },
      { label: 'Rail-only 原论文（MIT CSAIL + Meta，arXiv v4）', url: 'https://arxiv.org/pdf/2307.12169v4' },
      { label: 'Meta Llama 3 Herd of Models（§3.3.1 24K RoCE 三层 Clos 与 1:7 原文）', url: 'https://arxiv.org/abs/2407.21783' },
      { label: 'Alibaba HPN（SIGCOMM 2024：dual-plane、dual-ToR、Core 15:1 超订）', url: 'https://ennanzhai.github.io/pub/sigcomm24-hpn.pdf' }
    ]
  },
  {
    id: 'routing',
    category: '路由与负载均衡',
    title: 'ECMP 熵陷阱、哈希碰撞/极化与多路径均衡',
    subtitle: '为什么 8 流 8 路完美不撞只有 0.24%；E-ECMP、Flowlet、AR 与 Spraying 的真实代价',
    tags: ['ECMP', 'E-ECMP', 'QP Scaling', 'Hash Polarization', 'JFI', 'MMR', 'Flowlet', 'Adaptive Routing', 'Spraying'],
    blocks: [
      {
        heading: 'AI 流量为什么专门“克”传统 ECMP',
        paragraphs: [
          '传统 ECMP（Equal-Cost Multi-Path）在多条等价下一跳之间按五元组（src IP、dst IP、src port、dst port、protocol）做哈希取模选路。**它按“流”均分，不按“字节/带宽”均分**，也不看实时队列拥塞。通用云数据中心有数百万条大小不一的 TCP 流，大数定律把哈希方差抹平；AI 训练负载恰好反过来：'
        ],
        bullets: [
          '**低熵（Low entropy）**：每台主机同时活跃的集合通信流只有几十到几百条（远少于云 DC 数百万流），逻辑 Ring 每个 rank 只和环上邻居通信，路径选择空间本来就窄。',
          '**大象流（Elephant flows）**：集合通信子流轻松打满 NIC 线速并持续数秒到数十秒（HPN 实测训练 NIC `2×200G` 周期性瞬间打满 400G）。一旦两条大象流撞进同一条 400G 上行，理想公平共享下各得约 200G，这条链路耗时翻倍，整个集合通信被 `max(链路完成时间)` 拖慢。',
          '**同步与周期性突发（Synchronized & Bursty）**：反向传播到梯度同步边界时成千上万 GPU 同时发射流量，周期重复。尾流完成时间（tail FCT）决定全部 rank 何时进入下一层计算。'
        ],
        callout: {
          tone: 'red',
          title: 'RoCEv2 特殊熵陷阱：UDP dport 恒为 4791，BTH DestQP 不在标准五元组里',
          text: 'RoCEv2 封装是 `Eth / IPv4 / UDP(dport=4791) / BTH(DestQP, PSN) / Payload`。标准五元组 ECMP 只看 `SIP、DIP、sport、dport=4791、protocol=17`——目的 UDP 端口**永远是 4791**，完全提供不了流间差异！有效熵只剩 SIP、DIP、sport。HCA 通常按 QP 或流映射 sport，所以开多 QP（QP Scaling）能增加 sport 熵；但 Meta SIGCOMM 2024 实测发现，仅增加 QP 时有时低熵依旧，因为报文目的 UDP 端口仍是 4791、部分 NIC 的源端口映射或哈希输入没充分区分 QP，必须把 **BTH 的 Destination QP（BTH byte 5..7，24-bit DestQP）** 通过交换机 ASIC 的 **UDF（User-Defined Field，自定义字段偏移提取）** 显式纳入 Enhanced ECMP（E-ECMP）哈希。'
        }
      },
      {
        heading: 'Hash Collision（单级碰撞）vs Hash Polarization（多级极化）',
        paragraphs: [
          '**Hash Collision** 是单级球箱随机多对一问题：设有 `k` 条独立、等概率哈希到 `m` 条等价链路的流。某一条特定链路为空的概率是 `(1 − 1/m)^k`，因此**期望空闲链路数 `E[空链数] = m·(1 − 1/m)^k`**；当 `k ≤ m` 时，`k` 条流恰好两两不碰撞（全部各占一条链路）的概率为 **`P(injective) = ∏_{i=0}^{k-1} (1 − i/m) = m! / ((m−k)! · m^k)`**。',
          '**Hash Polarization（哈希极化）**不是单级随机运气差，而是**多级交换机之间哈希相关性导致的级联集中**：Clos 中 Leaf 哈希一次选上行、Spine 又哈希一次选下一跳，如果各级用**相同哈希算法、相同 seed/offset、相同五元组字段**，第一级选中的路径组合在第二级会高度相关地重复选择（输入字段逐跳不变），某些 Spine/核心链路组合几乎永远不会被选中，流量被逐级挤压到少数链路。Alibaba HPN §2.2 指出 3-tier Clos 中大象流跨 ToR→Agg→Core 经历三次哈希、五元组不变，cascading hashing 造成比单层更严重的生产负载不均。',
          '工程规避手段（游戏里 `hashSeedPerTier` 参数对应这项）：① 不同层级设置**不同 hash seed / hash offset / 哈希算法**；② 相邻级联哈希的**出接口/ECMP 成员数取互质（coprime）**（如一级 2 条聚合、下一级 3 条路径，破坏周期对齐）；③ 改变参与哈希的字段（加入 RoCE BTH DPQ、IPv6 Flow Label 等）。碰撞要用“一层球箱”演示，极化必须把每一级独立的 `hash(seed, offset, field_mask)` 画出来看路径重合。'
        ],
        table: {
          headers: ['算例（`k = m = 8`：8 条大象流、8 条等价上行）', '精确值', '直观冲击'],
          rows: [
            ['8 条流两两不撞（完美 injective）概率', '`8! / 8^8 = 40320 / 16777216 ≈ 0.002403` = **0.24%**', '平均抽一千次随机哈希，只有约 2.4 次能做到 8 流各占一条链路'],
            ['期望完全空闲的上行链路数', '`8 × (7/8)^8 ≈ 2.749` 条（约 **2.75** 条）', '平均 **34.36%**（2.75/8）的上行带宽完全闲置，而另一些上行挤了 2–4 条大象流'],
            ['对集合通信的影响', '撞了 `c` 条流的链路在公平共享下每流只得约 `B/c`', 'stage 时间 `T_stage ∝ max_l(载荷_l / 带宽_l)`（最拥挤链路支配），不是平均利用率']
          ]
        },

      },
      {
        heading: '量化失衡指标：MMR 与 Jain Fairness Index（JFI）',
        code: [
          '# MMR（Max-to-Mean Ratio，最大均值比）：衡量最拥挤链路偏离平均的程度，范围 >= 1.0',
          'MMR = max_i(L_i) / mean_i(L_i)          # L_i 为链路负载（bps、字节或流数，口径须一致）；完全均匀 = 1.0',
          '# Meta 仿真参考：1000 条流在 16 条链路上随机分流的平均 MMR 已 > 1.2，真实生产更高',
          '',
          '# Jain’s Fairness Index（JFI）：衡量吞吐在 m 条等价链路上的均匀性，范围 [1/m, 1.0]',
          'JFI = ( Σ_{i=1..m} T_i )² / ( m · Σ_{i=1..m} T_i² )',
          '# 全部相等时 JFI = 1.0；全挤在一条链路（m 很大）时 JFI → 1/m。注意 JFI 高不代表绝对带宽打满：',
          '# 若全网所有链路都只剩 50% 负载，JFI 照样等于 1.0！所以关卡同时考核 JFI、MMR 与 goodput。'
        ].join('\n')
      },
      {
        heading: 'Meta SIGCOMM 2024 实战演进线：每一步都解决了上一个问题、又暴露新问题',
        table: {
          headers: ['阶段', '做法', '实测效果与暴露的短板'],
          rows: [
            ['1. 默认 ECMP', '标准五元组哈希到 ECMP 成员', '低熵大象流碰撞，负载不均'],
            ['2. Path Pinning（按目的路径固定绑定）', '按目的 RTSW（机架/叶交换层）下行 slice 编号把流量固定到特定上行/路径', '机架完整归一个作业且无故障时有效；一旦**部分机架分给不同作业**（例如某台主机不用上行）或某条上行/CTSW 故障，剩余流重映射不均，**训练性能下降超过 30%**。短期救火曾把 RTSW 上行扩到下行容量的 2 倍（Meta 写作 `1:2 under-subscribed`，即上行超额配置 2×，注意方向措辞）——等于买 2 倍上行容量，成本昂贵'],
            ['3. Enhanced ECMP（E-ECMP）+ QP Scaling', '交换机用 UDF 把 **BTH 目的 QP** 纳入哈希；集合库在每对源–目的 NIC 之间建更多 QP 分流', 'QP 数：Meta Ranking（AlltoAll 本身熵高）用 QP=4，LLM（分层 AllReduce 熵低）用 **QP Scaling 16**；Llama 3 也用 16 条网络流。分发方式对比“按消息切分到多 QP（小包化、ACK 增多）”与“按消息轮询放到不同 QP（round-robin）”，Meta 在生产 NCCL 消息尺寸下效果更好的是 round-robin。**效果：E-ECMP + QP scaling 相比不带 QP scaling 的基线 ECMP，AllReduce 最高提升 40%**；但 16-uplink 基准中链路利用率仍在 **40%–90%** 大幅波动（概率均衡治标未根治）'],
            ['4. 集中式 Traffic Engineering（TE）', '控制器收拓扑（Open/R）+ 流量矩阵 + 调度放置，跑 CSPF 定期（如每 **30 s**）算路，在 RTSW 用硬件 **Exact Match 表**按 `<源端口, 目的前缀>` 覆盖默认 BGP 路由，BGP 作故障兜底', '16-uplink 实测链路利用率均匀在 **80%**（对比 E-ECMP 40–90%）；固定 128 节点时 AllReduce/AlltoAll 比 E-ECMP 快 **5%–10%**；仿真容量充足时可达 100%。**短板：多链路故障时退化明显**（真实故障比预期频繁），跨 ATSW 的 DC-scale 控制软件与可管理性复杂。Meta 最终 **Ranking 集群用 TE（E-ECMP 兜底故障流），DC-scale 主力选运维权衡更简单的 E-ECMP**']
          ]
        },
        paragraphs: [
          '**别把 Meta 定制 QP 数当成 NCCL 开箱默认值**：NCCL 官方文档 `NCCL_IB_QPS_PER_CONNECTION` 默认是 **1**（范围 1–128）；`NCCL_IB_SPLIT_DATA_ON_QPS` 默认 **0**（自 NCCL 2.20 起为按消息 round-robin 到各 QP，设 1 为把每条消息切分到多 QP；2.18/2.19 曾默认 1）。Meta 的 QP=16 来自其定制集合库与网络配置。QP 开太多还会消耗 NIC 的 QP context、MTT 缓存与门铃/cache 资源。'
        ]
      },
      {
        heading: 'Flowlet（流片切换）：利用足够大的空闲间隙换路而不乱序',
        paragraphs: [
          'Flowlet 把一条长流按“突发包群 + 空闲间隔”切成小段，只在 flowlet 间隙把后续包群改派到新路径。无乱序的核心理论条件是 **`T_gap > Δd_path,max`**（两条候选路径间的最大时延差）：必须保证旧路径最后一个包已经到达接收端之后，新路径第一个包才到达，否则新旧路径包相互超越。',
          '代表系统：**CONGA（SIGCOMM 2014）**结合 flowlet 切分与报文/ACK 携带的远端拥塞反馈，在源 Leaf 建立 **leaf-to-leaf 拥塞表（Congestion-To-Leaf Table）** 按远端拥塞选路，实测单链路故障下流完成时间比 ECMP 好 **5 倍**，incast 吞吐比 MPTCP 好 2–8 倍；**LetFlow（NSDI 2017）**不做拥塞表、每个 flowlet 纯随机选路径，靠“慢路径发送慢→更易出现超时缝隙→flowlet 切得更碎→更多流量自然转移到快路径”的自适应弹性接近 CONGA（测试床平均 FCT 在 CONGA 的 10%–20% 内，困难仿真约 2×），硬件更简单。'
        ],
        bullets: [
          '**Meta RoCE Flowlet 实测甜区（§4.5）**：Meta 在第一跳 RTSW 用硬件 flowlet 按端口负载重分配流，对 QP scaling 依赖降到只需 QP=4。但活跃流改派仍会产生乱序：理论间隔只需网络 RTT 一半量级，而在其 **200G 测试环境**中，把 flowlet interval 设为 **`256–512 µs`** 时乱序包降到 **`< 1 packet/second`**，A2A collective 性能在 256 µs 与 512 µs 间差异不显著。interval 太小→乱序非线性上升；interval 太大→流在生命周期内几乎不换口，退化成静态 ECMP。Meta 当时把 Flowlet 列为 Future Direction 而非 DC-scale 默认。',
          '**RoCE 下 Flowlet 比 TCP 难调**：RDMA RC 常线速平滑发包、不像 TCP 拥塞窗口那样天然留出大间隙；RC 对顺序敏感（经典 GBN 把乱序当丢包重传）；多流同时重选路径还会制造**新的哈希碰撞**。所以固定 timeout 很难同时兼顾不乱序与灵活均衡。'
        ]
      },
      {
        heading: 'Adaptive Routing（AR）与 Packet Spraying：先分清“粒度”和“决策依据”两个正交维度',
        paragraphs: [
          '“Adaptive Routing（自适应路由）”是依据实时拥塞/链路状态选路的总称，不要和 Flowlet、Packet Spraying 画成互斥同级概念。画成两个正交维度更清楚：维度 1 **调度粒度**（per-flow 流级 / per-flowlet 流片 / per-packet 逐包或小 chunk）；维度 2 **决策依据**（静态哈希 / 本地出端口队列长度 local AR / 远端全局拥塞信息 global AR，如 CONGA、UGAL-G / 集中控制器算路）。'
        ],
        table: {
          headers: ['方案', '均衡粒度与拥塞感知', '大象流表现', '乱序 / 重传 / 硬件代价'],
          rows: [
            ['IB AR（NCCL 默认配置有制式差异）', '交换机/子网配置的 AR 机制按队列状态在多条路径间分流；支持逐包或突发级', '能绕开碰撞热点、慢链路或故障链路，对无自然间隙的平滑线速 RDMA 流比 Flowlet 更抓得住', 'NCCL 官方 **`NCCL_IB_ADAPTIVE_ROUTING`：IB 网络默认开启（1），RoCE 网络默认关闭（0）**；需选系统配置的 AR-capable SL（`NCCL_IB_SL`）。**`NCCL_IB_AR_THRESHOLD` 默认 8192 字节**：超过该阈值的数据才通过可借 AR 的独立消息发送（设为大于 `NCCL_BUFFSIZE` 可完全禁用 AR）。乱序吸收依赖 IB HCA 的 AR/乱序处理能力'],
            ['盲目 Packet Spraying（Oblivious / Random Packet Spraying）', '每包改熵（如变 UDP sport）把同一流所有包均匀随机撒到所有路径；**不感知拥塞**', '对称理想拓扑下链路最均匀；但熵再多也仍可能哈希碰撞，且**路径不对称/降速/故障/超订**时把同样比例流量硬推上慢路径', '**传统 RoCEv2 RC 的 GBN 灾难**：不同路径时延差导致乱序，缺口被当作丢包触发 Go-Back-N 大批重传甚至 Local ACK Timeout，吞吐崩塌。INFOCOM 2013《On the Impact of Packet Spraying》实测：链路故障破坏对称性后，健康流 F2 因部分包走上变长的排队路径，吞吐从 **407 Mbps 暴跌到 155 Mbps**'],
            ['Spectrum-X：细粒度 AR + SuperNIC DDP 硬件重排', '交换机按遥测做细粒度逐包自适应路由，SuperNIC 接收侧硬件重排', '接近满对分利用、减少 ECMP 静态碰撞与 Flowlet 间隙不足限制；性能隔离减少多租户干扰', '乱序包由 **BlueField-3 / ConnectX SuperNIC 硬件重排（re-order）并 DDP（Direct Data Placement）直接按序写进 host/GPU buffer**，应用无感，不把乱序丢给 RC GBN。端侧仍需匹配 SuperNIC'],
            ['STrack（AMD + Microsoft, 2024）：Adaptive Packet Spray', '发送端维护**最多 256 个熵/路径 ID 的 ECN 标记 bitmap**：收到无 ECN 的 ACK 复用该熵发新包，有 ECN 的熵暂时回避，下轮清理', '主动避开正在拥塞的路径，而非盲目随机撒；仿真 8K 节点（400G 链路）合成 permutation max FCT 比 RoCEv2 最高改善 **6.3×**；自适应喷洒比盲目喷洒在 100MB 消息上最高改善 **33%**；集合通信负载最高提升 **27.4%**', '用 RTT 多比特信号调 cwnd（仅平均排队超目标才降窗，局部路径拥塞先换路不降全局窗）+ **SACK 位图选择性重传（替代 GBN）** + OOO 计数/探测/超时三层丢包检测，全在 NIC 硬件卸载，**不要求交换机支持 packet trimming**。小消息需等 1 RTT ECN 反馈才体现优势'],
            ['UEC / UET（Ultra Ethernet Transport）', '原生面向 sprayed transport 的多路径乱序交付传输（PDS 提供 RUD 可靠无序等模式）', '从协议层支持跨路径喷洒、SACK/选择性确认与多路径反馈', '可配合交换机 **packet trimming（拥塞时不丢整包而裁掉载荷保留头部通知，接收端立即感知拥塞/丢包而不等超时）** 与细粒度 **CSIG 拥塞信令**；需新端侧栈/生态']
          ]
        }
      },
      {
        heading: '给你的路由实验配方：先看链路与重传，再下结论',
        code: [
          '# 典型实验 A（RoCE 纯软件可解）：routing 切 eecmp + qpPerConn=4 或 16 + hashSeedPerTier=true',
          '# 典型实验 B（拥塞感知 + 硬件重排）：routing=adaptive 或 spray，同时 superNicReorder=true（DDP 重排）',
          '# 反例对照：routing=spray 但 superNicReorder=false → 观察 retransPct 飙升、goodputGBs 崩塌',
          '# NCCL / 系统侧真实环境变量参考：',
          'NCCL_IB_QPS_PER_CONNECTION=4 NCCL_IB_SPLIT_DATA_ON_QPS=0 ./all_reduce_perf -b 8M -e 512M -f 2 -g 8',
          'NCCL_IB_ADAPTIVE_ROUTING=1 NCCL_IB_AR_THRESHOLD=8192 NCCL_DEBUG=INFO ./all_reduce_perf -b 1M -e 64M -g 8'
        ].join('\n')
      }
    ],
    sources: [
      { label: 'Meta RoCE SIGCOMM 2024 原论文：RDMA over Ethernet for Distributed Training at Meta Scale', url: 'https://cs.stanford.edu/~keithw/sigcomm2024/sigcomm24-final246-acmpaginated.pdf' },
      { label: 'CONGA 原论文（SIGCOMM 2014：Flowlet、leaf-to-leaf 拥塞表）', url: 'https://people.csail.mit.edu/alizadeh/papers/conga-sigcomm14.pdf' },
      { label: 'STrack 原论文（arXiv 2407.15266：自适应喷洒、ECN bitmap、SACK 与 GBN 对比）', url: 'https://arxiv.org/pdf/2407.15266' },
      { label: 'INFOCOM 2013：On the Impact of Packet Spraying in Data Center Networks（407→155 Mbps 实测）', url: 'https://engineering.purdue.edu/~ychu/publications/infocom13_pktspray.pdf' },
      { label: 'NCCL 官方环境变量文档（QPS_PER_CONNECTION、ADAPTIVE_ROUTING、AR_THRESHOLD）', url: 'https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/env.html' },
      { label: 'NVIDIA Spectrum-X 官方博客（AR 与遥测拥塞控制）', url: 'https://developer.nvidia.com/blog/optimize-large-scale-ai-workloads-with-nvidia-spectrum-x/' }
    ]
  },
  {
    id: 'nccl',
    category: '集合通信',
    title: 'NCCL 集合通信与拓扑协同',
    subtitle: 'S 约定、algbw/busbw 换算、α–β 模型、Ring/DBT、NVLS/SHARP 与真正的 PXN',
    tags: ['NCCL', 'AllReduce', 'algbw', 'busbw', 'NVLS', 'SHARP', 'PXN', 'Double Binary Tree', 'MoE'],
    blocks: [
      {
        heading: '原语语义与硬约束：count、datatype、调用顺序错一个就可能 Hang',
        table: {
          headers: ['原语', '输入 → 输出语义', '每 rank 最终得到什么'],
          rows: [
            ['AllReduce', '各 rank 输入数组 `in_r[i]`，输出 `out[i] = reduce_r(in_r[i])`（sum/prod/min/max…）', '所有 rank 拿到**完全相同的全量归约结果 S**'],
            ['ReduceScatter', '各 rank 输入全量 `S` 向量，先按元素归约，再把结果均分成 `N` 块按 rank 分发', 'rank `i` 只拿到第 `i` 块归约结果（大小 `S/N`）'],
            ['AllGather', '每 rank 输入分片 `s = S_full/N`，收集所有 rank 输入并按 **rank index 顺序拼接**', '所有 rank 拿到拼接后的 `S_full = N·s`'],
            ['AlltoAll（All-to-All）', '每 rank 输入总大小 `M`（均分 `N` 块），第 `j` 块发给目的 rank `j`', '每 rank 收到来自各源的不同块，拼接成自己的输出；MoE Dispatch/Combine 核心'],
            ['Reduce / Broadcast', 'Reduce：各 rank 归约到 root；Broadcast：root 的数据发给所有 rank', '结果只在 root（Reduce）或全组各 rank（Broadcast）']
          ]
        },
        paragraphs: [
          'NCCL 官方 `collectives` 文档明确要求：同一个 communicator 内，所有参与 rank 必须以**相同的 `count` 和相同的 `datatype`** 调用集合操作，并且**集合调用顺序一致**；违反属于未定义行为（Undefined Behavior），表现为 **hang（卡死）、crash 或静默 data corruption**。`ncclGroupStart/End` 合并多个 p2p/group 调用时同样要求跨 rank 配对匹配。开启 CUDA Graph 捕获后， communicator、buffer 地址与拓扑配置也要匹配重放约束。'
        ]
      },
      {
        heading: '统一符号 S 与 Ring 数据量：别把全量、分片和收发合计混了',
        paragraphs: [
          '本百科统一：`N` 为参与当前逻辑 Ring 的 rank 数，`S` 为 **AllReduce / ReduceScatter 每 rank 的输入全张量字节数**；对 AllGather 同时记 `s = S_full/N` 为每 rank 贡献分片、`S_full = N·s` 为最终全量输出。Ring AllReduce（Patarasuk & Yuan 带宽最优算法）分两个阶段，每步每个 rank 向环上下一邻居发一个 chunk、从上一邻居收一个 chunk（全双工同时收发）：'
        ],
        bullets: [
          '**Reduce-Scatter 阶段（`N−1` 步）**：把 `S` 切成 `N` 个大小 `S/N` 的 chunk；每步每 rank 发 `S/N`、收 `S/N` 并与本地累加。`N−1` 步后，每个 rank 恰好持有一个**已完全归约**的分片（`S/N` 字节）。',
          '**AllGather 阶段（`N−1` 步）**：把已归约分片继续沿环传递，每步仍发 `S/N`、收 `S/N`；`N−1` 步后每 rank 收齐全部 `N` 个归约分片，拼成完整结果 `S`。',
          '**合计步数与每 rank 字节**：Ring AllReduce 共 **`2(N−1)` 步**，每 rank 发送 **`2(N−1)/N · S`**，接收也为 **`2(N−1)/N · S`**，收发相加（TX+RX）为 **`4(N−1)/N · S`**（N 大时接近发送 2S + 接收 2S）。`2(N−1)/N → 2` 与 rank 数近似无关，这就是“带宽最优（bandwidth-optimal）”的含义。',
          '单独跑 ReduceScatter（输入全量 `S`）或 AllGather（全输出 `S_full`）各为 **`N−1` 步**，每 rank 发送和接收各为 **`(N−1)/N · S`**（或 `(N−1)/N · S_full`）。全网总发送字节：AllReduce 为 `2(N−1)S`，ReduceScatter 为 `(N−1)S`，AllGather 为 `(N−1)·S_full`。',
          '**多通道（C 条并行 channel）不变量**：把数据平分给 C 条逻辑 Ring（每条传 `S/C`），只要 C 条 Ring 物理上落在独立 NIC/链路上，总发送字节仍是 `2(N−1)/N·S`，而并行带宽从 `β` 变成 `C·β`；如果 C 条逻辑 Ring 挤同一物理上联，总字节没少、链路还更挤。'
        ]
      },
      {
        heading: 'nccl-tests 的 `algbw` vs `busbw`（源码核对版，含 AG/RS 的 size 陷阱）',
        table: {
          headers: ['nccl-tests 操作', '报表中的 `size`（基准字节）', '`busbw = algbw × 修正因子` 的因子', '物理含义'],
          rows: [
            ['AllReduce（`all_reduce_perf`）', '`S`（每 rank 输入全量）', '`2(N−1)/N`', '`busbw ≈ (每 rank 发送字节 + 每 rank 接收字节)/t`（因 TX 与 RX 在全双工上同时发生，数值对应瓶颈单向链路带宽尺度）'],
            ['AllGather（`all_gather_perf`）', '`N·s = S_full`（**全量拼接输出大小，不是单 rank shard `s`！** 源码 `baseBw = count*typesize*nranks/sec`）', '` (N−1)/N `', '`busbw = (S_full/t)×(N−1)/N` = 每 rank 实际新收 `(N−1)s` 字节 / `t`'],
            ['ReduceScatter（`reduce_scatter_perf`）', '`N·r`（**每 rank 输出分片 `r` 乘 N 的全输入大小，不是 `r`！**）', '` (N−1)/N `', '与 AllGather 对称：`busbw` 对应每 rank 网络收发分片吞吐'],
            ['AlltoAll', '各 rank 输入总字节', '` (N−1)/N `', '扣除本 rank 本地自环部分'],
            ['Broadcast / Reduce', '`S`', '`1`', '瓶颈是 root 的出口（或入口）带宽，直接 `S/t`']
          ]
        },
        paragraphs: [
          '`algbw = size / t`（默认跨 rank 平均时间，可用 `-a` 改 max/min 聚合方式）；`busbw` 的设计目标是乘上算法修正系数后**与 rank 数 N 无关、可直接对照物理链路带宽**。因此拿 AllReduce 的 `busbw` 和网卡线速比较合理，拿 `algbw` 直接比会漏掉 `2(N−1)/N` 因子。',
          '**NVLS / SHARP 下 `busbw` 可以超过线速**：NCCL 维护者 sjeaugey 在 nccl-tests issue #212 解释，NVLink 标称 `450 GB/s` 是线速率（扣约 20% 协议开销后普通 Ring-Simple 可见有效带宽约 370 GB/s），而开启 NVLink SHARP（NVLS）后归约发生在 NVSwitch 里、网络搬运的物理字节减少，`algbw` 和 `busbw` 都**不再等于线上物理字节带宽**——他举过 8 卡大消息 `busbw` 约 **480 GB/s**（高于 450 GB/s 标称线速）的例子。所以游戏 HUD 同时给 `algbwGBs`、`busbwGBs` 和 **`wireGBs`（物理线上字节率）**，判断光模块/慢链路是否打满必须看 `wireGBs` 与物理链路占用，不能只看 busbw“虚高”。'
        ]
      },
      {
        heading: 'α–β 模型、临界消息 n* 与 Ring / 朴素树 / NCCL Double Binary Tree',
        paragraphs: [
          'Hockney α–β 模型：单步传输大小为 `n` 的消息耗时 **`T(n) = α + n/β`**，其中 `α` 是固定启动/往返/同步开销（软件栈、协议同步、NIC/PCIe/交换路径，不只是光传播时间），`β` 是单向持续带宽。**临界消息大小 `n* = α·β`**：当 `n < n*` 时 `α` 主导（latency-bound），当 `n > n*` 时 `n/β` 主导（bandwidth-bound）。**Ring 判断小消息看单步 chunk `S/N`，不是整包 `S`**！例如 NVLink4 `α≈1–2 µs, β≈450 GB/s`（单向）对应 `n*≈0.45–0.9 MB`（约 0.7 MB 量级）；IB NDR 400G `α≈1–3 µs, β≈50 GB/s` 对应 `n*≈50–150 KB`（约 75 KB 示例）。所以 256 MB 消息均分给 `N=64` rank 后单步 chunk 是 4 MB，仍远大于 NDR `n*`，单看 `S=256MB` 或直接看步数都会误判。',
          'NCCL 维护者 sjeaugey 在 issue #1049 给出的工程近似模型（`N` 个节点、每节点 `G` 个 GPU、机内 NVLink 延迟 `l`、跨机网络延迟 `L`）：Tree 延迟项 `T_lat,tree = 2(G−1)l + 2·log₂(N)·L`；Ring 延迟项近似 `N(G−1)l + N·L`（跨节点步随环长线性增长）。NCCL 内部用性能模型选算法，并通过 `ncclGroupSimulateEnd` API 程序化暴露模拟结果（不保证完美）。Meta 论文提醒：NCCL 静态 tuning 默认假设 fabric RTT 较低（如 `<10 µs`），而 Meta CTSW 采用 VOQ（虚拟输出排队）需信用交换导致空载 RTT 约 **22 µs**，因此需要调大消息/chunk 与中间缓冲/outstanding bytes 才能打满性能。'
        ],
        table: {
          headers: ['模型', '依赖步数 / 延迟项', '带宽项与字节分布', '适用判断'],
          rows: [
            ['单层 Ring AllReduce', '`2(N−1)` 步；延迟项 **`2(N−1)α`**（O(N) 线性增长）', '带宽项 **`[2(N−1)/N]·(S/β) ≈ 2S/β`**；每 rank 收发完全均匀', '**`T_ring ≈ 2(N−1)α + 2(N−1)S/(Nβ)`**。令延迟项=带宽项得整包交点 **`S_cross = N·α·β = N·n*`**（等价单步 chunk = `n*`）。大包大带宽主力；N 很大且消息小时启动步太多'],
            ['朴素二叉树（Binary Tree，全消息不跨层流水重叠）', 'Reduce 上行 `h=log₂N` 层 + Broadcast 下行 `h` 层 = **`2 log₂N`** 级依赖', '严格逐层串行模型：`T_tree ≈ 2 log₂N·α + 2 log₂N·(S/β)`。全网总字节仍各 `(N−1)S`，但各 rank 极不均（内部节点收 2 发 1），根附近同一时刻只有很少边在工作、大量链路闲置', '小包延迟 `O(log N)` 好，但非流水模型带宽项随 `log₂N` 放大、链路并发随树层递减'],
            ['NCCL Double Binary Tree（2.4+）', '建**两棵互补二叉树**：第二棵把第一棵的叶子当内部节点、内部节点当叶子（角色翻转），使每个 rank 至多在一棵树中做内部转发；两棵树**同时各处理一半数据（`S/2`）**跨层流水重叠', '兼具 **`O(log₂N)` 对数延迟与接近全带宽**（理想估算带宽时间接近 `~2S/β`，每 rank 字节接近 Ring 的均匀度）', 'NCCL 实际调优是 `(算法 Ring/Tree/CollNet/NVLS/NVLSTree/PAT) × 协议(LL/LL128/Simple) × 通道数 × 物理路径` 的联合搜索；跨多层交换机路由与树形不匹配时带宽可能略退化，NCCL 模型判断 Ring 更快时会自动切回 Ring']
          ]
        },

      },
      {
        heading: 'LL、LL128 与 Simple 协议权衡（占 SM 与 wire 开销的来源）',
        table: {
          headers: ['协议', '数据与 flag 打包方式', '有效载荷 / 带宽效率', '同步延迟（维护者实测参考量级，非通用常数）', '适用场景与禁用边界'],
          rows: [
            ['LL（Low Latency）', '8B 数据 + 8B flag 交错内联（共 16B 线元传 8B 数据），flag 与数据同写立即触发可见性，省显式内存栅栏', '有效载荷比例低（约 50% 级别开销），牺牲峰值带宽换最快首字节', '维护者当时测：NVLink 约 `0.6 µs`、网络约 `5 µs`', '极小消息（KB 级以下）延迟敏感，如推理 TP 小消息；大消息带宽浪费严重'],
            ['LL128', '128B 线元携带约 120B 数据 + flag/同步信息（约 120/128 效率），一次写带标志同步', '折中：较高载荷率 + 较低同步延迟', '维护者参考：NVLink 约 `1.2 µs`、网络约 `8.5 µs`', '中等消息与 NVLink 等满足有序性条件的路径；在 PCIe 等内存写顺序较差路径上 NCCL 常主动禁用/调低优先级（维护者官方 issue 确认 PCIe 路径会禁用 LL128）'],
            ['Simple', '纯数据 payload 大块搬运，完成后通过独立 flag / fence / 原子同步通知', '协议开销最低、大消息最接近线速', '维护者参考：NVLink 约 `4 µs`、网络约 `14 µs`', '大消息高吞吐主力；同步步固定成本高，小包不划算']
          ]
        },
        paragraphs: [
          'NCCL 经典执行方式是**一个融合通信与归约计算的 CUDA kernel 在 GPU SM 上运行**：SM 线程做 load/store 读写 NVLink/HBM、执行加法归约、轮询 flag，因此传统 NCCL 通信会占用 SM 与 HBM 带宽（`smOccupancyPct`），不只是“网卡后台搬数据”。新版本 NCCL 也引入部分 Copy Engine（CE）/zero-CTA 路径（如 NCCL 2.28 起 NVLink 上 CE Zero-CTA 支持），具体是否占 SM 取决于版本、协议、算法与缓冲注册方式。'
        ]
      },
      {
        heading: 'NVLS / NVLSTree 与 IB SHARP：在网归约不是魔法线速翻倍',
        table: {
          headers: ['机制', '归约发生位置与算法路径', '端点/网络字节账', '硬件与配置前提'],
          rows: [
            ['NVLS（NVLink SHARP）', '三代 NVSwitch+（NVLink4 / Hopper 起）交换芯片内部归约 + 硬件 multicast（write broadcast）；NCCL 算法 `NVLS`（配合跨机 CollNet/IB SHARP）或单机 NVLink 域内 NVLS', '机内每端点发约 `S`、收约 `S`（合计 `2S`），对比 Ring 收发各约 `2S`（TX+RX `4S`）；NVSwitch 内合并多份 partial、一次多播给多方', 'NVSwitch 硬件支持 + `NCCL_NVLS_ENABLE`（默认 `2` 自动检测；`1` 强制开启、多 rank 共享同 GPU 时不兼容/失败）。NVLS 用户缓冲注册（2.19+）要求 `ncclMemAlloc()` 或合规 VMM 分配器 + `ncclCommRegister`（各 rank 相对 offset 一致），减少内部拷贝'],
            ['NVLSTree', '**域内 NVLink SHARP + 跨节点普通 Tree**：先在每节点 NVSwitch 内归约成每节点少量代表份，跨机沿 Tree reduce/broadcast，回机内再经 NVSwitch 组播分发', '机内 NVLink 流量因 NVLS 大减；**跨机网络仍传普通 Tree 流量（跨机物理字节不会像 IB SHARP 那样在网内逐级归并）**', '**不依赖 IB SHARP 交换机**，因此在 **RoCE 以太网上也能用** `NVLSTree` 享受机内 NVLS 收益'],
            ['IB SHARP（网内聚合与分发）', 'IB 交换机 ASIC 内的 Aggregation Node（AN）按预建 **Aggregation Tree（聚合树）** 上行逐级归约（`k` 个孩子各来 `S` → 合并成 **1 份 `S`** 继续上行），根节点归约完成后下行复制分发（interior node 把父节点的结果复制给各孩子）', '端点进出 IB 网络变为**上行发一次 `S` + 下行收一次结果 `S` = `2S`**（相比 Ring 端点收发合计 `~4S` 减半），靠近汇聚层的共享上行链路重复字节大幅减少，步深 `O(log N)` 且 SM 归约负担大减', '仅支持 SHARP 的 **InfiniBand 交换机**（Quantum 系等，**RoCE/以太网没有 IB SHARP**）+ Aggregation Manager（`sharp_am`，跑在 UFM/管理节点）+ 端侧 `libsharp`。NCCL 经 CollNet/NCCL-SHARP 插件接入：`NCCL_COLLNET_ENABLE` 默认 `0`（设 1 开启），`NCCL_COLLNET_NODE_THRESHOLD` 默认 `2`']
          ]
        },
        bullets: [
          '**SHARP 代际演进**：**SHARPv1**（EDR 100G）面向小消息归约、支持多科学计算作业并行；**SHARPv2**（HDR 200G Quantum）支持 AI 大消息与更多数据类型，但**同一时刻只支持单个作业（single workload at a time）**在网归约；**SHARPv3**（Quantum-2 NDR 400G）支持**多租户/多作业并行在网计算**；**SHARPv4**（Quantum-X800 XDR）面向新 AI 集合通信算法（官方 Quantum-X800 发布材料还给出 SHARPv4 网内计算聚合性能 14.4 TFlops 的厂商指标）。',
          '**端点 `4S → 2S` 口径核对**：比较“每 rank TX+RX 字节合计”时，Ring AllReduce 约 `2(N−1)/N·S` 发 + `2(N−1)/N·S` 收 ≈ `4S`（N=8 时精确是 `3.5S`），理想在网归约树是 `S` 发 + `S` 收 = `2S`，所以本游戏 `val.wireReductionRatio`（相对同组 Ring 基线的线上字节比）在理想全 SHARP 下约 **0.5**（精确随 N 与树扇出变化）。注意 SHARP 只针对**受支持的集合原语、数据类型与归约操作**，不是任意点对点 RDMA Write 都会自动被交换机求和；交换机 AN 吞吐与物理端口上限仍然存在。',
          '**IB SHARP Buffer Registration 与 PXN 互斥（官方 bufferreg 文档明确）**：NCCL 2.21.x+ 支持 SHARP 用户缓冲注册，目前要求通信子**每节点 1 个 rank**，注册后 NCCL 占用 SM 数可降到 **1**（接近极低 SM 占用）。但开启 PXN 时即使调了 `ncclCommRegister` 也不会启用网络缓冲注册；要用网络缓冲注册（含 IB SHARP buffer reg）**必须设 `NCCL_PXN_DISABLE=1`**。'
        ]
      },
      {
        heading: 'PXN = PCI × NVLink（不是 Proxy Cross-NIC！）',
        callout: {
          tone: 'amber',
          title: '先把名字纠正过来',
          text: 'PXN 的全称是 **PCI × NVLink**（NCCL 2.12 官方博客原文写 “as PCI × NVLink”）。网上流传的 “Proxy Cross-NIC” 是错误展开。它的核心不是“跨 NIC 代理转发到另一张网卡”，而是**在节点内部借 NVLink（高速域）把数据送到紧邻目标 NIC 的那块 GPU 缓冲，再由那张本地 NIC 走 PCIe GDR 出线**。'
        },
        paragraphs: [
          '**要解决的问题**：在一台 1:1 GPU:NIC 绑定的 8 卡机里，GPU `g` 与通向目的 rail 的 NIC `k` 不在同一 PCIe Switch 下，甚至跨 CPU socket。如果 `g` 直接访问远端 NIC 或跨 QPI/UPI 收发，会走慢速跨 RC/跨 socket 路径；如果 ring 进节点的 NIC 和出节点的 GPU 不匹配，闭环也闭不好。'
        ],
        bullets: [
          '**发送侧精确路径**：源 `GPU_src` 不直接用远端/非本地 NIC，而是先**通过 NVLink（必要时经本地 PCIe switch）把数据写进本机离目标 NIC 最近的那块中间 GPU（`GPU_intermediate`）的缓冲区**；源侧通知**管理那块目标 NIC 的 CPU proxy** 数据已就绪；然后目标 `NIC_k` 通过 **GPUDirect RDMA（PCIe DMA 读中间 GPU 的缓冲）** 直接把数据发到网络上。博客特别强调：CPU proxy 的同步通知可能稍慢（甚至跨 socket），但**数据 payload 本身只走 NVLink 和 PCIe switch，不进主机 DRAM、不跨 QPI/UPI**。接收侧走对称的反向中转路径。',
          '**跨轨示例（NCCL 2.12 官方 Figure 2 剧本）**：`DGX-A 的 GPU0`（本机偏好 Rail 0 / NIC0）要给 `DGX-B 的 GPU3`（在 Rail 3）发消息。**无 PXN**：`GPU0(A) → NIC0(A) → Rail0 Leaf L0 → Spine S1 → Rail3 Leaf L3 → NIC3(B) → GPU3(B)`，穿过 **3 个网络交换机跳（L0、S1、L3）**，跨轨并争用 Spine。**有 PXN**：`GPU0(A)` 先经机内 **NVLink** 把数据写到同机属于目标轨（Rail 3）的 `GPU3(A)` → `NIC3(A)`（PCIe GDR）→ **直接沿 Rail 3 网络发往 `GPU3(B)`**（同 Leaf 覆盖组内只过同轨 Leaf，不再跨轨走 S1），目的端需要时再经机内 NVLink 交付目标 GPU。',
          '**消息聚合与 `multireceive`**：本机所有要发往**同一目的节点/目的连接**的多块 GPU 数据都汇聚到对应的中间 GPU 缓冲上，**多个源 GPU 共享同一条网络连接**。配合 **`multireceive`（多重接收）**：远端 CPU proxy 一次为多条消息做多缓冲接收，例如本机 8 块 GPU 都要给远端某目的发消息时，等齐后在网络层把**最多 8 条消息合并成 1 次发送**，大幅提高 message rate、降低 O(N²) 消息数带来的热点。这也是官方博客标题“Doubling all2all Performance”（特定测试条件下 All-to-All 翻倍）的来源之一。',
          '**对 Ring 闭环与子通信器的价值**：1:1 GPU:NIC 下 Ring 跨机段的“进节点 NIC”和“出节点 NIC”不同、或模型并行子通信器只含本机 `[0,4]` 号 GPU 时，PXN 用 NVLink 把出网数据转给紧邻目标 NIC 的 GPU 再出线，让 Ring 保持本地 PCIe switch 高速段闭环，模型并行切分位置更自由。',
          '**相关环境变量精确默认值**：`NCCL_PXN_DISABLE` 默认 **`0`**（开启；设 `1` 关闭）；`NCCL_P2P_PXN_LEVEL`（2.12+，控制 P2P send/recv 何时用 PXN）默认 **`2`**（总是使用 PXN，即使 NIC 可经 PCI switch 到达，也先把本节点所有 GPU 的数据存到中间 GPU 以最大化聚合；`1` 仅在目的偏好 NIC 不能经 PCI switch 到达时使用；`0` 禁用 P2P PXN）；`NCCL_NET_SHARED_COMMS`（2.12+）默认 **`1`**（PXN 上下文中复用共享连接实现消息聚合）。'
        ]
      },
      {
        heading: 'PXN 与负载均衡/缓冲注册的工程权衡',
        callout: {
          tone: 'violet',
          title: 'PXN 与 NCCL_NET_SHARED_COMMS 的双刃剑：省 Spine 跳数 vs 降低 ECMP 熵',
          text: 'PXN 通过共享中间 GPU 缓冲聚合流量并复用网络连接（`NCCL_NET_SHARED_COMMS` 默认 1），减少了流数量与消息数、避免跨轨 Spine 热点；但 NCCL 官方 env 文档明确警告这会 **“decrease the entropy of network packets”（降低网络包的哈希熵）**。流变粗变少之后，如果底层还是普通五元组 ECMP 且 QP 熵少，反而更容易撞车！所以 PXN 与路由优化要搭配：开 PXN 时配合 E-ECMP（UDF 哈希 BTH QP）/ 合理 QP scaling，或 AR / DDP 类方案。另外记住两条互斥：① PXN 与网络用户缓冲注册（含 IB SHARP 零拷贝 buffer reg）互斥，需 `NCCL_PXN_DISABLE=1`；② PXN 额外占用本机 NVLink 带宽与中间 GPU 缓冲容量，并多一次本地转发延迟。'
        }
      },
      {
        heading: 'TP / PP / DP / EP 放置与 MoE AlltoAll / DeepEP 通信特征',
        table: {
          headers: ['并行维度', '通信原语与频率', '单步数据量与延迟敏感度', '推荐物理放置与网络要求'],
          rows: [
            ['TP（张量并行）', '每层前向/反向多次 AllReduce（或 RS+AG 序列）', '高频、中等到大消息、**在 microbatch 关键路径上**（后续 GEMM 必须等全部 TP rank 部分结果到齐才能算），几乎无法被计算掩盖', '严格放在最高带宽最低延迟的 **NVLink/NVSwitch（或更大 NVL72 域）** 内；把 TP 跨出 NVLink 域到 400G/800G NIC 网会慢一个数量级'],
            ['PP（流水线并行）', '相邻 stage 间 P2P Send/Recv 传激活与梯度', '每 microbatch 一次点对面消息，带宽需求相对小但受 stage 依赖约束；慢 stage 或慢链路造成 pipeline bubble 阶梯放大（理想 interleaved 1F1B 气泡比 `(PP−1)/(V·M)`）', '可按同 `local_rank` 跨机对齐放到同 rail 或低成本跨 pod 链路；Megascale 经验用非阻塞异步 send/recv 解耦 warm-up/steady 重叠'],
            ['DP / FSDP（数据/分片并行）', 'DDP 梯度桶 AllReduce；FSDP/ZeRO 每层参数 AllGather 预取 + 梯度 ReduceScatter（每层可达 2 AG + 1 RS 量级）', 'DP 大消息 AllReduce 可与反向计算重叠；FSDP 拆成高频逐层通信（如 L 层约 `2NLα` 启动开销），**对 `α` 和预取延迟抖动比单次大 AR 更敏感**', '放最外层跨节点网络，用异步预取与梯度 bucket 重叠隐藏；拓扑感知把 DP group 约束在低收敛 Pod/SU 内，超订高层只放稀疏流量'],
            ['EP（专家并行，MoE）', 'MoE **Dispatch**（把 token 发给选中的专家所在 rank）和 **Combine**（把专家输出收回并按路由加权合并）——本质都是组内 **AlltoAll**', '消息块内容各不相同、**不能用归约消除字节**；流量受门控路由倾斜影响（hot expert 热点），组内任意一条慢流/热点流都会拖住整个 EP 组的同步点', '尽量让 EP 组落在拓扑近域或高带宽对称互联；需注意 any-to-any 流量对 ECMP 碰撞、Spine 超订与多轨路径极其敏感']
          ]
        },
        paragraphs: [
          '**DeepEP（DeepSeek 开源 MoE/EP 通信库）两类内核正好对应两种物理矛盾**（来源：`https://github.com/deepseek-ai/DeepEP` 官方 README）：① **高吞吐 kernels（High-throughput）**面向训练与推理 Prefill：利用**非对称域带宽转发（asymmetric-domain bandwidth forwarding，例如从 NVLink 域转发到 RDMA 域）**把机内 NVLink 高带宽与机间 RDMA 衔接起来，支持 FP8 低精度 dispatch，并支持控制占用 SM 数量以便计算-通信重叠。它的思想与 PXN/分层转发同源：先在机内高速域汇聚/换轨，再走对应 RDMA NIC。② **低延迟 kernels（Low-latency）**面向推理 **Decode**：为了最小化单 token 延迟，采用**纯 RDMA（pure RDMA）路径**减少中间转发环节，并提供 **hook-based（钩子式）通信-计算重叠方法，不占用 SM 资源**。排障 MoE 集群时不能只看平均带宽：Prefill 吞吐问题常出在高吞吐转发的 NVLink↔NIC 配比与 SM 配额，Decode 延迟尖刺常出在小消息启动 `α`、控制/门铃路径、ECMP 哈希碰撞、慢流尾延迟与网络抖动。'
        ],
        code: [
          '# nccl-tests 常用基准与 A/B 验证命令',
          './all_reduce_perf -b 8M -e 1G -f 2 -g 8                         # 单机 8 GPU AllReduce',
          './all_reduce_perf -b 256M -e 256M -g 8 -n 50 -w 10             # 固定大消息测稳态 busbw',
          'NCCL_DEBUG=INFO NCCL_DEBUG_SUBSYS=INIT,GRAPH,TUNING ./all_reduce_perf -b 16M -e 256M -g 8',
          'NCCL_ALGO=Ring NCCL_PROTO=Simple ./all_reduce_perf -b 8M -e 512M -f 2 -g 8',
          'NCCL_ALGO=NVLS NCCL_NVLS_ENABLE=1 ./all_reduce_perf -b 64M -e 512M -f 2 -g 8   # 需 NVSwitch3+',
          'NCCL_COLLNET_ENABLE=1 NCCL_PXN_DISABLE=1 ./all_reduce_perf -b 64M -e 512M -f 2 -g 8  # CollNet/SHARP 网络 buffer reg 需关 PXN'
        ].join('\n')
      }
    ],
    sources: [
      { label: 'NCCL 官方文档：Collective Operations（语义与 count/datatype/顺序约束）', url: 'https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/usage/collectives.html' },
      { label: 'NCCL 官方环境变量文档（NVLS、PXN、QPS、SHARP/CollNet、AR 默认值）', url: 'https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/env.html' },
      { label: 'NCCL 官方文档：User Buffer Registration（NVLS/SHARP 注册、PXN 与网络注册互斥）', url: 'https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/usage/bufferreg.html' },
      { label: 'NVIDIA nccl-tests 官方 PERFORMANCE.md（algbw/busbw 因子公式）', url: 'https://raw.githubusercontent.com/NVIDIA/nccl-tests/master/doc/PERFORMANCE.md' },
      { label: 'NVIDIA NCCL 2.12 官方博客：Doubling all2all Performance（PXN = PCI × NVLink 完整定义）', url: 'https://developer.nvidia.com/blog/doubling-all2all-performance-with-nvidia-collective-communication-library-2-12/' },
      { label: 'DeepSeek DeepEP 官方仓库（高吞吐 NVLink→RDMA 转发与纯 RDMA 低延迟内核）', url: 'https://github.com/deepseek-ai/DeepEP' }
    ]
  },
  {
    id: 'frontier',
    category: '前沿与演进',
    title: '2025–2026 新互联与协议前沿',
    subtitle: 'UEC 1.1（当前版）、UET 分层、UALink 1.0/2.0、PCIe 7.0/8.0、XDR 与 800G/1.6T 生态爬坡',
    tags: ['UEC 1.1', 'UET', 'UFH_32', 'CSIG', 'INC', 'UALink 2.0', 'PCIe 7.0', 'PCIe 8.0', 'XDR', 'ConnectX-9'],
    blocks: [
      {
        heading: '先把时间轴摆对：什么是“当前生产主流”，什么是“新规范生态爬坡”',
        table: {
          headers: ['技术族', '截至 2026-12 的规范状态', '现网部署成熟度定位（教学判断）'],
          rows: [
            ['InfiniBand NDR（400G）/ RoCEv2（200G/400G）', '规范与商用交换/HCA 多代成熟产品', '**当前生产主流**：H100/B200 集群主力，NCCL/SHARP/UFM 或成熟 RoCE PFC/ECN 工具链完备'],
            ['InfiniBand XDR（800G）/ Spectrum-X（800G）与 ConnectX-8', 'Quantum-X800（XDR 800G）与 ConnectX-8 SuperNIC（800G）已商用并形成 NVIDIA Validated Configuration', '**新一代生产爬坡/规模部署中**：Blackwell / GB300 等新平台逐步采用，800G 端到端生态与光模块/AOC 布线同步升级'],
            ['UEC Ultra Ethernet 1.0 → 1.1 / UET', '1.0（2025-06-11）正式发布，**当前版本 1.1（2026-10-12）**', '**标准已正式发布、产品与多厂商互通生态爬坡期**：部分机制（ spraying、新型 CC、packet trimming 等）先行在厂商方案落地，完整 1.1 特性需端网协同认证'],
            ['UALink 1.0（200G）/ UALink 2.0 家族', 'UALink 1.0（2025-04-08 批准公开）；官网已列出 Common 2.0 与拆分后的 Data Link/Physical 2.0', '**开放 Scale-up 新规范生态构建期**：面向 2026–2028 多厂商加速器系统芯片与交换产品落地，不等于今天所有服务器已插 UALink 交换机'],
            ['PCIe 7.0（128 GT/s）/ PCIe 8.0（256 GT/s）', 'PCIe 7.0 正式规范 2025-06-11 发布；PCIe 8.0 于 2025-08 启动开发，目标 2028 发布', '**PCIe 5.0/6.0 为当下服务器主力**（PCIe 6.0 用于部分新一代 CPU/GPU/NIC 平台）；PCIe 7.0 属于新规范向芯片 IP/早期平台演进，PCIe 8.0 属研发目标，勿当现网通用配置']
          ]
        }
      },
      {
        heading: 'UEC 版本历史（核准日期）与 1.0 分层骨架',
        table: {
          headers: ['UE Specification 版本', '官方发布日期', '定位'],
          rows: [
            ['UE 1.0', '2025-06-11', '首个正式版：定义面向 AI/HPC 的以太网全栈改造（UET 传输、拥塞管理、可选链路层机制等）'],
            ['UE 1.0.1', '2025-09-05', '1.0 维护修订'],
            ['UE 1.0.2', '2026-01-28', '1.0 维护修订'],
            ['UE 1.0.3', '2026-07-16', '1.0 系列维护修订'],
            ['**UE 1.1（当前最新版本）**', '**2026-10-12**', '大幅扩展 Scale-up（UFH_32、Unified Local profile）与网内集合（INC）、UET Verbs 兼容、CSIG 与 PCM 可编程拥塞管理']
          ]
        },
        paragraphs: [
          'UEC 1.0 的分层与机制栈先记牢，因为 1.1 是在这个骨架上加扩展而不是推倒重来：',
          '① **SES（Semantic Layer，语义层）**：面向应用/集合通信语义，把消息、操作（write/read/send/atomic、tag/match、同步与完成语义）映射到传输请求，支持 libfabric/UET Verbs 等上层接口。',
          '② **PDS（Packet Delivery Sublayer，包投递子层）**：负责网络包级投递模式——**ROD（Reliable Ordered Delivery，可靠有序）**、**RUD（Reliable Unordered Delivery，可靠无序，支持 spraying/乱序放置，按 message/tag 边界向 SES 交付保序语义）**、**RUDI（Reliable Unordered Idempotent，可靠无序幂等，重试/重传不会重复产生副作用，适合读或幂等写类语义）**、**UUD（Unreliable Unordered Delivery，不可靠无序）**。PDS 头/prologue 携带序列号（PSN）、SACK/选择性确认与重传所需元数据，熵值/Entropy Value 用于多路径负载分散。',
          '③ **CMS（Congestion Management Sublayer，拥塞管理子层）**：包含端点拥塞控制算法如 **NSCC**（窗口/拥塞控制类机制）与 **RCCC**（基于遥测/速率反馈的机制，具体规范分工以 UEC 1.x 对应章节为准），消费网络反馈信号（如 ECN/CN 或 CSIG）调节注入。',
          '④ **TSS（Transport Security Sublayer，传输安全子层）**：在传输层提供可扩展的加密与认证保护（避免逐包全加密不可扩展的握手开销，面向大规模 QP/上下文安全）。',
          '⑤ **链路层可选增强（可选部署，不强制全网开）**：**LLR（Link Layer Retry，链路层重传）**在相邻两跳快速重传出错帧，**CBFC（Credit-Based Flow Control，基于信用的链路流控）**按接收缓冲信用授权发包——两者可**联合使用或替代 PFC** 来构建无损/低丢包链路行为；网络层可选 **packet trimming（报文裁剪）**：拥塞交换机不直接丢弃整包，而是截掉部分/全部 payload 但保留头部与拥塞/序列信息转发给目的端，让接收端立刻知道“哪条消息哪个包因拥塞没到”，无需苦等毫秒级重传超时。'
        ]
      },
      {
        heading: 'UEC 1.1 六大亮点逐条精解（依据 2026-10-12 官方发布公告原文）',
        table: {
          headers: ['1.1 新特性', '官方机制与精确数字', '为什么重要'],
          rows: [
            ['UFH_32（Unified Forwarding Header）', 'UFH 是一种**叠在传统以太网头（Ethernet header）之上的新网络层转发头**；UFH_32 是其具体头格式。官方原文：相比传统 IP 包**节省 20 字节（saves 20 bytes compared to a traditional IP packet）**，同时**保留完整 IP 路由功能、完整线兼容互通（full wire interoperability），并可与传统以太网流量同时运行（simultaneous operation）**', 'Scale-up 大量小包/小事务场景下，20B 头部节省 + 官方另一项 scale-up 优化（**reduced inter-packet gap 减小包间隔，最多再省 11 字节空闲字节**）显著提高小包效率。不要凭“32”猜字节长度，具体编码查 1.1 规范 UFH_32 章节'],
            ['Unified Local profile（统一本地 profile）', '面向 **Scale-up 端点**的新 profile，包含精简的传输协议，支持 **write / read / atomic** 操作，使用优化的最小开销头部；同时保持与**所有 UET 标准线兼容（wire-compatible with all UET standards）**', '让 Scale-up 域内小消息既享受专用精简头效率，又能与通用 UET 生态在同一规范框架内互通，避免再造一套封闭私有协议'],
            ['UET Verbs 映射 + 灵活 MR + Synchronization Groups', '官方定义面向 UE 的 Verbs 映射（**UET Verbs**，支持 **AI Base profile**）；配套两项新传输能力：**更灵活的 Memory Region（MR）映射**（同一物理/逻辑内存区可在应用的不同逻辑服务间更高效复用映射资源）与 **Synchronization Groups（同步组）**', '现有 Verbs 生态里 responder 按序完成（in-order responder completion delivery）是大量应用隐含依赖。Synchronization Groups 让 UE 应用在基于无序投递的 UET 上**复现传统 Verbs responder 按序完成语义**，大幅降低存量应用迁移改造成本'],
            ['In-Network Collectives（INC，在网集合）', '把集合通信归约卸载进网络。官方算例：**1 GB 归约结果，传统方式每个端点要发送 2 GB 数据；开启 INC 后每个端点只需发送 1 GB**，最高可达 **2×** 带宽效率', '与 SHARP/NVLS 的“在交换/聚合节点合并多份 partial、减少端点重复发送”思想一致，但纳入 UEC 开放标准规范，具体支持操作与拓扑由 1.1 profile 与实现决定'],
            ['CSIG（Congestion Signaling，拥塞信令）', '使用 **4B 或 8B 的 L2 tag** 携带拥塞信息；交换机**沿途写入（in-band 写入）拥塞位置（拥塞交换/端口标识）、拥塞大小（contention/queue magnitude）和瓶颈排队时延（queuing delay at bottleneck）**等细粒度信息；端侧 **NSCC 与 RCCC** 拥塞算法消费 CSIG', '传统 ECN 只给一个 1-bit 的“经历拥塞了”布尔信号；CSIG 把“**在哪里拥、拥多少、瓶颈排队多久**”直接带给端侧 CC，让源端更精准地决定降多少速、绕哪条路。UEC 正与 IEEE 合作推进 CSIG 进一步标准化'],
            ['PCM（Programmable Congestion Management，可编程拥塞管理）', '为拥塞控制与负载均衡算法提供一套**统一语言与 API**：NIC 厂商通过这套 API 暴露可编程能力，用户/运维可把针对自身负载定制的 CC/LB 算法编译后运行在支持 PCM 的端点 NIC 上，算法可移植到不同厂商支持 PCM 的网卡', '过去 CC 算法焊死在 NIC 固件里（换 DCQCN/HPCC/TIMELY 参数或换协议受限于厂商发布周期）；PCM 把“算法策略迭代”从“换硬件/刷固件”变成受控的软件编译部署']
          ]
        }
      },
      {
        heading: 'UALink 1.0 与 2.0 家族：Scale-up 开放标准的两条演进线',
        paragraphs: [
          '**UALink 1.0（200G，2025-04-08 批准公开）**回顾核心指标：200G/lane（物理信令 212.5 GT/s），端口宽度 `x1/x2/x4`，单 pod 最多 **1024 个加速器**，每端口可达 **800 Gbps**（x4），每加速器可配多端口扩展带宽；协议层接口 **UPLI**；**TL flit = 64B**（16 个 4B sector，可拆成两个 32B half-flit；压缩请求 8B、非压缩请求 16B；官方 webinar 示例效率 **92.3% / 95.2%**）；**DL flit = 640B**（3B FLIT header + 5B segment header + 628B 数据 + 4B CRC，数据区效率 **628/640 = 98.125%**）；链路层采用 **link-level replay** 保证 Scale-up 内存事务可靠。',
          '**UALink 2.0 家族（截至 2026-12 官网规范列表 `https://ualinkconsortium.org/specification/`）**：',
          '① **UALink Common 2.0**：引入 **In-Network Compute（在网计算，集合归约卸载到交换/网络基础设施）**，并引入**集中管理平面**，采用数据中心成熟的标准管理协议栈 **gNMI / YANG / SAI / Redfish**（遥测配置走 gNMI/YANG 模型化接口，交换抽象走 SAI，平台/整机管理走 Redfish），使开放 Scale-up 交换机能像现代数据中心网络一样集中运维。② **Data Link 2.0 与 Physical 2.0 拆分演进**：官网将原先合在一起的下层规范拆成独立的 Data Link 与 Physical 2.0 文档，以支持新的物理层介质与更高速率路线独立演进。工程阅读 2.0 文档时必须指明看的是 Common、Data Link 还是 Physical，以及目标硅片实际支持的版本，不能把 Common 2.0 的 INC 当成所有 1.0 交换芯片刷固件就有的功能。'
        ]
      },
      {
        heading: 'NVLink 6 当前口径、PCIe 7.0 / 光互联 / PCIe 8.0 路线',
        bullets: [
          '**NVLink 6 与 Vera Rubin NVL72 的版本口径（截至 2026-12）**：NVIDIA NVLink 官方页（`https://www.nvidia.com/en-us/data-center/nvlink/`）当前写 NVLink6 双向带宽 **3,000 GB/s（3 TB/s）**、每 GPU 最大链路数 **36**，并标注 **Preliminary specifications**；Vera Rubin NVL72 官方页（`https://www.nvidia.com/en-us/data-center/vera-rubin-nvl72/`）当前总 NVLink 写 **216 TB/s**（`72 × 3 TB/s`）。CES 2026 早期新闻稿的旧 preliminary 数字是 **3.6 TB/s 每 GPU、260 TB/s 整机架**。教学上不是忽略差异，而是教你看发布日期、单向/双向、端口加总口径与 preliminary 标记。',
          '**PCIe 7.0（已发布正式规范）**：PCI-SIG 于 **2025-06-11** 正式发布 **128.0 GT/s** 规范（PAM4，实际 64 GBd），x16 单向 raw **256 GB/s**、双向 raw **512 GB/s**。官方页面同时说明后续有包含 7.0 勘误与已批准 ECN 的 7.1 修订工作（如页面列出的 Base Specification Revision 7.1 草案），引用时写清 7.0 正式版与后续维护修订。',
          '**PCIe over Optical（光互联路线）**：高速率（64/128 GT/s）下铜链路插损、串扰与均衡功耗随距离迅速恶化。PCI-SIG 在 PCIe 6.x 已批准 **Optical Aware Retimer ECN**（2025-06-11 列入规范库，定义链路扩展中部分由光介质构成的 Retimer，对具体光技术保持技术中立），PCIe 7.0 官方特性目标明确包含 **seamlessly enables various optical technologies**（让现有兼容 6.4/7.0 的 Switch、RC 与 EP 芯片无缝利用多种光技术），支持跨机架与跨 pod 延伸、电/光域复用映射。物理/链路灯泡意义：Retimer/光模块扩展距离仍保持 PCIe 协议包语义与枚举兼容，**光互联延伸了 PCIe 的 reach，但不会自动把它变成无损 RDMA 或 NVSwitch crossbar**；且光模块激光器功耗、散热与故障率也要计入总拥有成本。',
          '**PCIe 8.0（开发中目标）**：2025 年 8 月启动开发，目标 **256.0 GT/s**（PAM4，目标每 lane 256 Gb/s）与 x16 **1.0 TB/s 双向**（单向 raw 512 GB/s，512×2=1024 GB/s），计划 **2028** 正式发布；目标包括评估新连接器技术、达成延迟/FEC/可靠性指标、向后兼容与降低功耗。截至 2026-12，官方页面显示规范草案仍在推进（如 **Draft 0.5** 已于 **2026-05-01** 提供会员评审并维持 2028 发布目标，见 `https://pcisig.com/blog/pcier-80-specification-draft-05-now-available-track-2560-gts-transfer-speeds-2028`）。在仿真器中遇到 PCIe 8.0 链路只能作为前瞻配置项，必须标“规范目标/草案，非量产实测”。'
        ]
      },
      {
        heading: '800G / XDR 网络与 SuperNIC 现状：Quantum-X800、Spectrum-X800、CX-8 与 CX-9',
        table: {
          headers: ['平台 / 部件', '官方规格与已核验口径', '定位与注意事项'],
          rows: [
            ['NVIDIA Quantum-X800（InfiniBand XDR）', '端到端 **XDR 800 Gb/s**（单端口每向 800G 线速口径）。旗舰 **Q3400-RA**：Quantum-3 芯片，4U 机型，**144 个 XDR 端口、72 个 OSFP 笼位（72 双口 OSFP）**，厂商标称 **115.2 Tb/s 双向聚合吞吐**（`144 × 800 Gb/s = 115.2 Tb/s`）；支持 **SHARPv4**。配套 **ConnectX-8 SuperNIC 800G** 与 XDR 线缆/光模块。官方 Validated Configuration 列表见 `https://networking-docs.nvidia.com/nvidia-quantum-x800-xdr-clusters`，硬件手册见 `https://docs.nvidia.com/networking/display/nvidia-q32xx-and-q34xx-xdr-800gb-s-infiniband-switch-systems-user-manual.pdf`', '当前最新一代商用 IB AI 后端平台（面向 Blackwell Ultra / Rubin 代际的万亿参数模型）。注意“72 个物理 OSFP 笼位”通过双端口 breakout 提供“144 个逻辑 800G XDR 端口”，布线数端口时别把笼位数当逻辑端口数；SHARPv4 仍是 **IB 专属**，不能装在 RoCE 交换机上'],
            ['NVIDIA ConnectX-8 SuperNIC', '总网络带宽最高 **800 Gb/s**（支持 InfiniBand XDR 或以太网形态，具体 SKU 决定）；支持 PCIe Gen6 连接与 SuperNIC 级遥测/拥塞/乱序处理能力', '800G 代际主力 SuperNIC。Grace Blackwell 上另有 Data Direct PCIe Function（独立 P2P DMA function）特例，见 PCIe 章节'],
            ['NVIDIA Spectrum-X800 与 Spectrum-X 家族', 'Spectrum-X800 平台由 **Spectrum SN5600（800 Gb/s 端口级以太网交换机）+ BlueField-3 SuperNIC** 首发组合，后续 Spectrum-X 生态采用 Spectrum-4 交换芯片与 BlueField-3 或更新一代 **ConnectX SuperNIC**（如 CX-8）。核心机制：**遥测拥塞控制（telemetry-based CC）+ 自适应路由（AR）+ SuperNIC 硬件乱序重排（DDP）+ 多作业性能隔离**', '开放以太网协议栈上的端到端协同优化平台，不是“只换一台大带宽交换机”。自适应路由解决多路径分布，**终点多对一 incast 仍需端到端 metering/CC（如 SuperNIC 遥测限速）**；Spectrum-X 不是 IB，不能用 IB SHARP'],
            ['NVIDIA ConnectX-9 SuperNIC（截至 2026-11 官方手册已列出 SKU 规格）', '官方 SuperNIC 产品页（`https://www.nvidia.com/en-us/networking/products/ethernet/supernic/`）给出 ConnectX-9 组合宣传口径 **“最高 1.6 Tb/s per GPU throughput”**。具体硬件手册（`https://networking-docs.nvidia.com/connectx9hw/specifications`，最后更新 2026-11-18）按 SKU 区分：**C9180**：单 OSFP 笼位，`InfiniBand: XDR/NDR/NDR200/HDR/HDR100`（XDR 为 4 lanes×200Gb/s）、`Ethernet (Default): 800/400/200/100 Gb/s`，主机接口 **PCIe Gen6 x16（64 GT/s，兼容 Gen5）**，另提供可选辅助 PCIe x16 卡扩展；**C9240**：双 QSFP112，IB 最高 **NDR（400G 级）**、以太网 400/200/100G，**不要看到“CX-9”就默认每块卡每个口都是 1.6T**', 'CX-9 已进入官方硬件文档与产品组合阶段，但**组合页“每 GPU 最高 1.6 Tb/s 吞吐”与单个端口 800G 是两个不同口径**（每 GPU 可对应多端口/多卡聚合配置）。采购与建模一律按具体 OPN/SKU（如 C9180 vs C9240）查端口形态、速率列表与 PCIe 接口配置']
          ]
        }
      },
      {
        heading: '工程选型心法：不要因为“规范发布了”就替换“现网稳定主力”',
        bullets: [
          '算一笔端到端木桶账：800G/1.6T 网口若接在只有 PCIe Gen5 x16（单向编码后 63 GB/s ≈ 504 Gb/s）且共享上联的老服务器上，PCIe 侧根本喂不满单口 800G（100 GB/s）单向带宽；要么升级 PCIe Gen6/辅助直连通道/Data Direct，要么接受瓶颈在机内。',
          '新传输协议（UET RUD/spraying、packet trimming、CSIG）需要**端点 NIC 与沿途交换机协同**：只有一端支持不会自动获得跨路径乱序交付能力；混跑网络还要确认 PFC/ECN/优先级映射、QoS 信任模型与 ACL/MTU 不会截断新头部或阻断控制包。',
          '评估新特性时坚持 A/B 基线：同一份集合通信流量矩阵、同一拓扑规模，分别跑成熟 Ring/DCQCN（或 IB RC/CCA）与新机制，同时记录**有效 goodput、物理 wire 字节、尾延迟、SM 占用与重传率**，不被单一 busbw 宣传峰值误导。'
        ]
      }
    ],
    sources: [
      { label: 'UEC 官方规范历史页（1.0 → 1.0.1/1.0.2/1.0.3 → 1.1 发布日期）', url: 'https://ultraethernet.org/specification-history/' },
      { label: 'UEC 1.1 官方发布公告（2026-10-12：UFH_32、Unified Local、Verbs/Sync Groups、INC、CSIG、PCM）', url: 'https://ultraethernet.org/ultra-ethernet-consortium-releases-specification-1-1-advancing-ai-and-hpc-networking/' },
      { label: 'UALink Consortium 官方规范列表（1.0、Common 2.0 INC 与管理平面、Data Link/Physical 2.0）', url: 'https://ualinkconsortium.org/specification/' },
      { label: 'PCI-SIG 官方：PCIe 7.0 正式规范发布（2025-06-11，128 GT/s 与光技术目标）', url: 'https://pcisig.com/pcie-70-specification-now-available-pci-sig-members' },
      { label: 'NVIDIA Quantum-X800 (XDR) 官方集群与 Validated Configuration 页（Q3400-RA 144×800G/72 OSFP）', url: 'https://networking-docs.nvidia.com/nvidia-quantum-x800-xdr-clusters' },
      { label: 'NVIDIA SuperNIC 官方产品页（ConnectX-9 1.6 Tb/s/GPU 组合口径与 ConnectX-8 800G）', url: 'https://www.nvidia.com/en-us/networking/products/ethernet/supernic/' }
    ]
  },
  {
    id: 'ops',
    category: '实战运维',
    title: '实战排障命令手册与模拟器边界',
    subtitle: '每条命令看哪个字段、指标怎么换算，以及本游戏与 ns-3 / ASTRA-sim / SimAI 的分工',
    tags: ['nvidia-smi', 'lspci', 'ibstat', 'ibv_devinfo', 'ib_write_bw', 'ibdiagnet', 'PFC/ECN 计数器', 'ns-3', 'ASTRA-sim', 'SimAI', 'HTSim'],
    blocks: [
      {
        heading: '先声明边界：Fabric Lab 是“交互因果教学沙盒”，不是替代逐包仿真器',
        paragraphs: [
          '本游戏为了在浏览器里以 60 fps 支持玩家实时拖拽拓扑、改 ACS/IOMMU/路由/PFC/ECN 参数并立刻看到 3D 粒子流与指标反馈，仿真内核采用**拓扑路由图 + 解析模型（α–β、Little’s Law、PCIe/网络封装效率、带宽 share 与障碍瓶颈）+ 流级/事件级队列与反压近似 + 集合通信逻辑步时间模型**。`val.*` 验收指标（GB/s 是十进制字节速率，不是 Gb/s）是在逻辑/加速时间尺度上对这些模型积分与采样的结果，不是逐比特串行化、精确 ASIC pipeline cycle 或真实 NIC 固件时钟周期的测量。',
          '它的强项是**建立正确因果直觉与快速排除配置级错误**（例如 PFC 在入口、ECN 在出口；关 PFC 保不住本关无损要求；PXN 走 NVLink 换轨而非 Proxy Cross-NIC；CSIG/遥测解决什么、解决不了终点 incast）。当你的问题是“在某特定 ASIC 缓冲池、微秒级微突发、特定 DCQCN 固件参数下，8K 节点 30 秒流量的精确 FCT 分布是多少”，就应该用下面的专用工具，而不是拿游戏数值当采购验收报告。'
        ]
      },
      {
        heading: '工具地图与适用边界（每个工具最擅长回答的问题）',
        table: {
          headers: ['工具 / 平台', '类型与保真度', '最擅长回答的问题', '不适合 / 使用边界'],
          rows: [
            ['ns-3（含 HPCC / RoCE / UEC 扩展分支）+ NetAnim', '通用离散事件**逐包（packet-level）**网络模拟器；NetAnim 是读取 trace XML 的离线回放前端', '精确模拟队列、串行化、丢包、重传、ECN/PFC/DCQCN/TIMELY/HPCC 状态机与拓扑路由；学术新算法对照标准平台', '模拟 1 秒真实大集群流量可能要几分钟到几小时；协议栈细节要选对分支与模型实现（不同分支对 RoCE GBN/乱序/PFC 建模不同）'],
            ['HTSim（`htsim` / `htsim_uec`）', 'C++ 离散事件**专注传输/队列**的快速包级模拟器（预计算队列路径序列，缺少通用协议栈细节）', '大规模 ECMP/DCQCN/PFC/UEC 拥塞控制与负载均衡快速 A/B；SPCL 分支内置 Fat Tree、Dragonfly、SlimFly（MINIMAL/VALIANT/UGAL 路由）；`.tm` 文本流量矩阵极易生成', '基础版路由预计算，动态自适应路由需对应扩展；不模拟完整 OS/协议栈开销。配合 ATLAHS（GOAL trace）可加入计算与应用依赖'],
            ['ASTRA-sim（2.x / 3.0）', 'AI 训练软硬件协同模拟框架：Workload（Chakra `.et` 执行 DAG）+ System（并行策略与集合分解）+ 可插拔 Network（Analytical α–β / ns-3 / Garnet / HTSim）+ Compute/Memory 模型', '给定 Chakra trace 和并行策略，评估 Ring/Tree/Halving 等集合分解、计算通信重叠、网络拓扑与网内聚合对**训练迭代时间**的影响；多保真后端按需权衡速度', '网络后端选 Analytical 时看不到精细包级拥塞尾部（SimAI 论文曾指出原生 ASTRA-sim 在其对照场景下对 8MB AllGather 在 128/512 A100 上误差达 45.9%/530.2%，源于小消息与协议细节建模简化）；ns-3/Garnet 后端慢'],
            ['SimAI（Alibaba，NSDI 2025）', '全栈 AI 训练/推理模拟器：AICB（劫持 Megatron/DeepSpeed 生成细粒度 kernel 通信负载）+ SimCCL（在真实 NCCL 代码框架里模拟算法与 channel 选择，导出点对点流 `ncclFlowModel_detailed_flows.csv`）+ ns-3-alibabacloud 网络后端', '想模拟“真实 Megatron 并行配置 + 真实 NCCL 版本 channel/算法选择 + 包级网络拥塞”的综合结果；提供 Analytical / Simulation（包级）/ Physical（CPU RDMA 物理打流）三模式', '成本高；开源 Analytical 模式文档里某些自定义 `-busbw` 参数接线限制需注意（README 提示 `-busbw` 未完全按预期接线，需用自动计算参数）；论文自报平均精度 98.1% 是其在特定测试集上的结果'],
            ['NVIDIA UFM Enterprise（InfiniBand）', '现网/实验室 IB  fabric 管理平台（不是通用离线仿真器）', 'Network Map 拓扑发现与分层/折叠展示、Link Analysis 按最多 5 个计数器阈值染色、**Topology Compare（蓝图 `.topo` vs 现网差异：新增蓝、删除灰等）**、线缆信息、P_Key/Partition 与 SHARP AM 管理、遥测与告警', '主要面向 InfiniBand（以太网对应另看 NetQ/UFM 产品边界）；改线上配置有真实影响，先在测试环境验证'],
            ['NVIDIA NetQ（以太网 / Cumulus / Spectrum）', '现网以太网运维遥测与拓扑平台', '分层 Tiers 拓扑与 minimap、Link health view、Snapshot & Compare、配置/蓝图校验、**WJH（What Just Happened：给丢包原因码与上下文）**、路径 Trace', '依赖交换机 agent/遥测部署与许可；WJH 给出“为什么丢”的事件依据，但跨端主机 IOMMU/NCCL 内部状态仍需结合主机侧工具'],
            ['NVIDIA Air / DSX Air', '云端虚拟网络实验室（**Emulation 跑真实 Cumulus/SONiC 等网络 OS 镜像**，不是纯数学模拟）', '拖拽构建拓扑、JSON/DOT 导入导出、一键 OOB 管理网开关、双击节点开 Console 配 BGP/PFC/ECN，做**网络配置与协议收敛预演**；区分 `Rebuild`（恢复初始/黄金配置）与 `Reset`（只重启节点）', '虚拟数据面转发性能/时序不代表真实 ASIC 吞吐（跑真实 NOS 控制面是强项，包转发速率和队列微架构不能当物理芯片压测）；适合验证“配置对不对”，不适合测“光模块跑到多少 Gbps”'],
            ['Mininet + `tc/netem` / GNS3', '内核命名空间真实转发（Mininet）或 QEMU 真实网络 OS 仿真（GNS3）', '`tc netem` 精确注入带宽、时延、抖动、突发丢包（Gilbert-Elliott）、乱序与限速队列；GNS3 支持链路右键抓包 Wireshark', 'Linux 软件转发与真实 RDMA HCA 硬件 offload 差距大（内核 rxe 软件 RoCE 也不同于硬件 HCA 行为）；不能用 Mininet 测出真实 NIC 的 GDR 带宽']
          ]
        }
      },
      {
        heading: '机内 PCIe / P2P / GDR 排障命令：每条命令到底看哪一行',
        table: {
          headers: ['命令', '重点输出字段', '正常 / 异常判读'],
          rows: [
            ['`nvidia-smi topo -m`', 'GPU 对之间的 `NV#` / `PIX` / `PXB` / `PHB` / `NODE` / `SYS`，以及底部 NIC 行的亲和列', '有 NVLink 时优先显示 NV#，会掩盖 PCIe 距离；发现同机预期走 P2P 的对子显示 `SYS`/`NODE` 要警惕跨 socket。NCCL 通信落到 SHM/NET 时结合 `NCCL_DEBUG=INFO` 看是否回退'],
            ['`nvidia-smi topo -mp`', '排除 NVLink 后的纯 PCI 连接矩阵', '区分“NVLink 看起来很好”与“PCIe 实际跨 PHB/SYS”；GDR 走 PCIe 时必须看这张'],
            ['`nvidia-smi topo -p2p r` / `-p2p w`（及 `-p2p p` / `-p2p n`）', 'P2P Read（r）、Write（w）、PCIe P2P 能力（p）/ NVLink P2P（n）OK/CNS 矩阵', 'r/w 不对称或被禁说明平台/驱动限制读写方向；官方提醒 `-p2p` 显示 OK **不是**裸金属 IOMMU 模式的完整健全性检查，还要查 `iommu` 状态'],
            ['`lspci -tv` / `lspci -D -tv`', '树状 Bridge 层级、设备位置、BDF（`-D` 带 domain）', '看 NIC 与 GPU 是否挂在同一个 Switch 下（PIX）还是跨多个桥/Root Port；Grace Blackwell CX8 Data Direct 还要分清 NET-PF 与 DD Function 所在 domain'],
            ['`lspci -vvv`（或过滤管道）', '① `LnkCap:` 的 Speed/Width vs `LnkSta:` 的 Speed/Width；② `DevCap` vs `DevCtl` 的 MaxPayload/MaxReadReq；③ `ACSCtl:` 的位状态', '**`LnkSta` 低于 `LnkCap`** = 当前实际降速/窄化（如 Gen5 x16 掉到 Gen4 x8；空闲降速也会发生，需在压测负载下复查，必要时 `nvidia-smi -lgc` 锁频测试但注意散热功耗）。`ACSCtl` 重点看 **`ReqRedir+`（P2P Request Redirect）和 `CmpltRedir+`**，**不要只看 `SrcValid+`**——`SrcValid+` 只是源校验开启的提示，并不会把 P2P 流量重定向到 RC']
          ]
        },
        code: '# ===== 以下命令可直接在游戏终端执行（与下方 QUICK_COMMANDS 完全一致） =====\n' + GAME_TERMINAL_COMMANDS.map((c) => c.cmd).join('\n')
      },
      {
        heading: 'IB / RoCE 链路、GID 与 perftest 深度解读',
        bullets: [
          '**`ibstat`**：看每个 HCA 端口的 `State: Active`（若卡在 `Init` 或 `Down`：IB 常见原因是**没有运行 SM 或 SM 未完成 LID/LFT 下发**，RoCE 端口虽无 SM 但以太网链路本身要 up）、`Rate: 400`（Gb/s，若降到 200/100 检查线缆、光模块和端口速率协商）、`Base lid`（RoCE 为 0，IB 非 0；未分配 LID 常为 `0xffff`）、`SM lid`（本端口认识的 SM 地址）。',
          '**`ibv_devinfo -v`**：除端口 MTU、最大 QP/CQ/MR 容量、`max_vls`、atomic 支持能力外，最关键的是 **GID 表**——逐项列出 `GID[ i ]`、IPv4/IPv6 地址和 `RoCE v1` / `RoCE v2` 类型。NCCL/perftest 用的 GID index 必须指向目标业务 IP 对应的 **RoCE v2** 项，避开 v1 和 IPv6 `fe80::` link-local。',
          "**`ib_write_bw` 与 `--use_cuda` 的真机语法（极易写错）**：在 Linux perftest 官方语义中，`--use_cuda=<index>` 指定使用第 `index` 块 CUDA GPU 的**显存**做 RDMA 缓冲（`--use_cuda=0` 里的 0 是 **CUDA 设备号 0**，不是布尔 false！官方日志会打印 `Picking device No. 0`），`--use_cuda_dmabuf` 走 DMA-BUF 注册；**不带 `--use_cuda` 时才使用主机 DRAM 内存缓冲**——真机想对比“GPU 显存 vs 主机内存”就是带与不带 `--use_cuda` 各跑一次！本游戏终端 CLI 已按官方语义实现，同时额外提供一个沙盒专用的 `--no-gdr` 开关（如 `ib_write_bw --use_cuda=0 --no-gdr`）用来显式模拟“应用想用 GPU 显存缓冲、但因 GDR 配置失效而回退 Host DRAM bounce”的对照。读方向测试用 `ib_read_bw`（官方 README 还指出纯 WRITE 的 `ib_write_lat` 需要 CPU 轮询目的缓冲区，而 `--write_with_imm` 改用 Write with Immediate；延迟报表默认测 RTT 后取半作单向延迟）。",
          '**perftest 与 `algbw/busbw` 关系纠偏**：perftest（`ib_write_bw` 等）原生输出列是 `BW average[MB/sec]` / `BW peak`（新版也支持 `--report_gbits` 切到 Gb/s！**不加 `--report_gbits` 时常见表头是 MB/sec，乘 8/1000 才是 Gb/s、除 1000 是十进制 GB/s**），它**不打印 `algbw/busbw` 两列**。`algbw`（`size/t`）与 `busbw`（`algbw × 2(N−1)/N` 等因子）来自 **nccl-tests**（如 `./all_reduce_perf -b 8M -e 256M -f 2 -g 8`）。游戏中若终端显示派生的 busbw，是基于测得 algbw 按 NCCL 公式换算的逻辑指标，要看清标注。',
          '**`ibdiagnet`**：IB 全网诊断利器，基于 MAD/SM 拓扑发现检查链路速率/宽度是否符合预期、端口误码/计数错误、性能计数异常，输出汇总报告和 `.db_csv` / 拓扑文件供复查；加 `-ber` 做误码率检查。它是**主动发包与管理扫描工具**，生产大网运行需注意其对管理通道（SMP/GMP）的负载，避开极致压测尖峰或控制并发参数。',
          '**PFC / ECN / 重传计数器组合**：游戏终端里直接跑 `show pfc`、`show ecn` 与 `show counters` 查看当前策略下 PFC 优先级暂停计数、ECN 标记与三段 CNP 计数器（`np_ecn_marked_roce_packets`、`np_cnp_sent`、`rp_cnp_handled`）。真机 Linux 则看 `ethtool -S eth0` 与 `/sys/class/infiniband/<dev>/ports/1/hw_counters/` 的累计值——必须取时间窗口差分求速率；PFC Pause 计数上涨既可能是转发热点，也可能是接收端主机 PCIe/MTT 消费慢（slow receiver）引起的反压。IB 真机看 `perfquery` 或 `ibdiagnet` 报告的 `XmitDiscards`、`RcvErrors`、`LocalLinkIntegrityErrors` 与 `PortXmitWait`。'
        ],
        code: [
          '# 补充真机命令（在宿主机 shell 执行；本游戏终端支持上方代码块列出的命令集合）',
          '# 按优先级看 PFC pause 计数与增量：',
          "ethtool -S eth0 | grep -i -E 'pause|pfc'",
          '# ConnectX 硬件计数器：ECN/CNP 三段链与 RoCE 重传',
          'ls /sys/class/infiniband/mlx5_0/ports/1/hw_counters/ | grep -E "np_|rp_|retrans|timeout|nak"',
          'grep -H . /sys/class/infiniband/mlx5_0/ports/1/hw_counters/np_ecn_marked_roce_packets \\',
          '  /sys/class/infiniband/mlx5_0/ports/1/hw_counters/np_cnp_sent \\',
          '  /sys/class/infiniband/mlx5_0/ports/1/hw_counters/rp_cnp_handled',
          '# IB 端口计数（需网管权限/工具包）：',
          'perfquery -x <lid> <port>',
          '# Cumulus 交换机侧看 QoS / PFC / ECN（交换机 shell）：',
          'nv show qos',
          'nv show interface swp1 qos'
        ].join('\n')
      },
      {
        heading: '游戏内调试闭环：把命令行、3D 路径与指标联成一条证据链',
        paragraphs: [
          '推荐每次遇到关卡性能不达标时按固定顺序操作：① 在终端跑 `nvidia-smi topo -mp` 和 `lspci -vvv`（在输出里找 ACSCtl 的 ReqRedir 与 LnkSta）定位机内 P2P/ACS/掉速；② 在游戏终端 RoCE 场景跑 `ibv_devinfo -v` 与 `show gid` 核对 GID 类型、`show pfc` / `show ecn` 核对 PFC/ECN/CNP 状态（真机再用 `mlnx_qos` 核对 trust/PFC 优先级），IB 场景跑 `ibstat` 看 LID/Rate/SM 并用 `opensm` 触发子网扫描；③ 点工具栏“诊断扫描”（触发一次扫描会置 `flag.diagScanned=1`）或跑 `ibdiagnet` 找出 BER/health 异常的链路；④ 点击任意 3D 飞行数据块或协议栈面板查看逐字节封装（置 `flag.inspectedHeader=1`），确认它是 `0x0A/0x0B` RDMA Write、`0x0C` Read Request 还是 `0x81` CNP，IP ECN 是否 `CE(3)`，PCIe 段是 MRd 请求（无 payload）还是 CplD 数据返回；⑤ 最后点“运行验收压测（Run Validation）”让引擎在 `validation.kind` 指定的负载（`p2p`、`gdr-pair`、`incast`、`permutation`、`collective`、`fail-slow`、`verbs`）下采集 5–7 秒验收指标。',
          '阅读验收结果时牢记单位与方向：`GB/s` 是字节带宽（乘 8 得 `Gb/s`）；`hostStagingRatio=0` 才是零主机 DRAM 中转，`1` 表示每字节载荷在主机 DRAM 产生 1 次额外中转写入/读取尺度（按模型定义），`2` 表示两次主机拷贝级开销；`retransPct` 的 `2` 是 **2%** 而不是 0.02；`victimFairSharePct` 和 `jainFairness` 范围分别为 0–100 与 0–1；`wireReductionRatio` 越小代表线上物理字节相对 Ring 基线省得越多（0.5 表示减半）。'
        ]
      }
    ],
    sources: [
      { label: 'NVIDIA-SMI 官方文档（topo -m/-mp/-p2p、LnkCap/LnkSta、NVLink 计数）', url: 'https://docs.nvidia.com/deploy/nvidia-smi/index.html' },
      { label: 'NVIDIA GPUDirect RDMA 官方文档（GDR 带宽测试、IOMMU/ACS 与 nvidia-peermem）', url: 'https://docs.nvidia.com/cuda/gpudirect-rdma/' },
      { label: 'NVIDIA NCCL Troubleshooting：GPU Direct（perftest 与 nvidia-peermem/ACS/IOMMU 排查）', url: 'https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/troubleshooting/gpu_troubleshooting.html' },
      { label: 'NVIDIA UFM Enterprise Network Map 官方文档', url: 'https://networking-docs.nvidia.com/ufmenterprisearum/6180/network-map' },
      { label: 'NVIDIA NetQ 官方文档：Topology View', url: 'https://docs.nvidia.com/networking-ethernet-software/cumulus-netq-50/Monitor-Operations/Topology-View/' },
      { label: 'ASTRA-sim 官方文档站与 SimAI 开源仓库', url: 'https://astra-sim.github.io/', note: 'SimAI 仓库：https://github.com/aliyun/SimAI；ns-3：https://www.nsnam.org/；HTSim：https://github.com/Broadcom/csg-htsim' }
    ]
  }
];

/**
 * 游戏内终端快捷命令。字符串与上方 ops 章节「游戏终端可直接执行的基础巡检命令」代码块逐条一致。
 * 引擎 runCli 应按命令首段（及常见管道过滤）实现这些命令，使其点击即可运行。
 */
export const QUICK_COMMANDS: { cmd: string; desc: string }[] = GAME_TERMINAL_COMMANDS.map((item) => ({
  cmd: item.cmd,
  desc: item.desc,
}));

