import type { MissionDefinition, PresetParams } from '../model';

/**
 * 预设目录（id 必须与 createPreset 支持的固定集合完全一致）。
 * oversubscription 统一为「下行容量 : 上行容量」的比值：1 = 1:1 非阻塞，2 = 2:1。
 * networkSpeedGbps 为单向链路速率（Gb/s）；验收指标中的 *_GBs / GBs 均为十进制字节速率（GB/s）。
 */
export const PRESET_CATALOG: { id: string; name: string; category: string; description: string; defaultParams: Partial<PresetParams> }[] = [
  {
    id: "hgx-h100-single",
    name: "单机 HGX H100（8×SXM + NVSwitch）",
    category: "单机 Scale-up",
    description: "1 台 8 卡 H100 SXM 节点，4 颗三代 NVSwitch（NVLink 4，单 GPU 双向 900 GB/s / 单向 450 GB/s），PCIe Gen5 接 CX-7 400G。适合观察 NVLS 与机内 NVSwitch 路径。",
    defaultParams: { nodeCount: 1, gpusPerNode: 8, nicsPerNode: 8, formFactor: 'sxm', pcieGen: 5, nvlinkGen: 4, networkSpeedGbps: 400, oversubscription: 1 }
  },
  {
    id: "hgx-b200-single",
    name: "单机 HGX B200（8×Blackwell + 2×NVSwitch）",
    category: "单机 Scale-up",
    description: "1 台 HGX B200 8 卡节点，NVLink 5（18 链路、单 GPU 双向 1.8 TB/s / 单向 900 GB/s），2 颗四代 NVSwitch（经 CX7 Bridge 管理，不作为普通 PCIe 数据桥）。网络默认 800G 配置尺度。",
    defaultParams: { nodeCount: 1, gpusPerNode: 8, nicsPerNode: 8, formFactor: 'sxm', pcieGen: 5, nvlinkGen: 5, networkSpeedGbps: 800, oversubscription: 1 }
  },
  {
    id: "pcie-4-single",
    name: "单机 4 卡 PCIe Gen4（无 NVLink）",
    category: "机内 PCIe",
    description: "4 张 PCIe 形态 GPU 挂 PCIe Gen4 Switch/Root Port，无 NVLink，GPU 间只能靠 PCIe P2P 或主机 DRAM staging。适合看 PIX/PXB 与 MPS/ACS 对吞吐的影响。",
    defaultParams: { nodeCount: 1, gpusPerNode: 4, nicsPerNode: 2, formFactor: 'pcie', pcieGen: 4, networkSpeedGbps: 200, oversubscription: 1 }
  },
  {
    id: "dual-socket-pcie-8",
    name: "双路 8 卡 PCIe Gen5 机（双 NUMA）",
    category: "机内 PCIe",
    description: "1 台双 CPU Socket（NUMA 0/1）8 卡 PCIe Gen5 服务器，多组 PCIe Switch 分挂两个 Root Complex，跨 Socket 流量需穿 UPI/xGMI（SYS）。是第 1 关的基准机型。",
    defaultParams: { nodeCount: 1, gpusPerNode: 8, nicsPerNode: 4, formFactor: 'pcie', pcieGen: 5, networkSpeedGbps: 400, oversubscription: 1 }
  },
  {
    id: "nvl72-rack",
    name: "NVL72 机架（18 Tray × 4 GPU = 72 GPU）",
    category: "机架级 Scale-up",
    description: "按 18 个 compute tray、每 tray 4 GPU 建模 72 GPU 单 NVLink 域（NVLink 5，1.8 TB/s 双向/GPU；18 颗 NVLink 交换 ASIC 铜背板连接），计算网络按 4 NIC/tray 400G/800G 参数化接入。",
    defaultParams: { nodeCount: 18, gpusPerNode: 4, nicsPerNode: 4, formFactor: 'sxm', pcieGen: 6, nvlinkGen: 5, networkSpeedGbps: 800, oversubscription: 1 }
  },
  {
    id: "two-node-ib",
    name: "双机直连 InfiniBand（NDR 400G）",
    category: "双机直连",
    description: "2 台 HGX（NVLink 4 + PCIe Gen5），IB HCA 直连或通过极简 IB 交换链路互通；用于练 Subnet Manager sweep、QP 状态机与 GPUDirect RDMA。",
    defaultParams: { nodeCount: 2, gpusPerNode: 8, nicsPerNode: 8, formFactor: 'sxm', pcieGen: 5, nvlinkGen: 4, networkSpeedGbps: 400, oversubscription: 1 }
  },
  {
    id: "two-node-roce",
    name: "双机 RoCEv2（400GbE）",
    category: "双机直连",
    description: "2 台 GPU 节点通过 400GbE（单向线速 50 GB/s）RoCEv2 链路相连，默认 GID type 为 RoCE v2（UDP dport 4791）。适合练 GDR、GID index、PFC/ECN 基础。",
    defaultParams: { nodeCount: 2, gpusPerNode: 8, nicsPerNode: 8, formFactor: 'sxm', pcieGen: 5, nvlinkGen: 4, networkSpeedGbps: 400, oversubscription: 1 }
  },
  {
    id: "cluster-ib-clos",
    name: "多机 InfiniBand Clos（SHARP Capable）",
    category: "集群 Fabric",
    description: "多台 HGX H100（每节点 NVSwitch 域 + IB HCA）接入支持 SHARP 的 Quantum 系 IB Leaf/Spine Clos；SM 控制面与 LFT 可完整演示，支持 IB AR、SHARP 与 fail-slow 实验。",
    defaultParams: { nodeCount: 8, gpusPerNode: 8, nicsPerNode: 8, formFactor: 'sxm', pcieGen: 5, nvlinkGen: 4, networkSpeedGbps: 400, oversubscription: 1, leafRadix: 64 }
  },
  {
    id: "cluster-roce-clos",
    name: "多机 RoCEv2 Clos（Leaf–Spine）",
    category: "集群 Fabric",
    description: "多台 GPU 服务器通过以太网 Leaf–Spine Clos 互联，支持 PFC（802.1Qbb）、IP ECN、CNP、DCQCN 与 ECMP/E-ECMP/逐包路由实验。默认 2:1 收敛比，可由关卡覆盖。",
    defaultParams: { nodeCount: 8, gpusPerNode: 8, nicsPerNode: 8, formFactor: 'sxm', pcieGen: 5, nvlinkGen: 4, networkSpeedGbps: 400, oversubscription: 2, leafRadix: 64 }
  },
  {
    id: "cluster-roce-rail",
    name: "多机 RoCE Rail-optimized Clos",
    category: "集群 Fabric",
    description: "按 NIC 的 rail 0..N-1 轨道对齐接入各轨 Leaf 组的以太网 Clos：同轨跨机在 Leaf 覆盖组内一跳直达，跨轨流量走 Spine 或借 PXN 经机内 NVLink 换轨。",
    defaultParams: { nodeCount: 8, gpusPerNode: 8, nicsPerNode: 8, formFactor: 'sxm', pcieGen: 5, nvlinkGen: 4, networkSpeedGbps: 400, oversubscription: 1, leafRadix: 64 }
  },
  {
    id: "bare-servers",
    name: "裸服务器堆（无外部交换机与跨机连线）",
    category: "自定义搭建",
    description: "只生成指定数量的 GPU 服务器（含机内 PCIe/NVLink 与每张 NIC 的端口），不生成外部 Leaf/Spine，也不自动拉跨机线缆。用于第 8 关从零规划骨干、控制预算。",
    defaultParams: { nodeCount: 8, gpusPerNode: 4, nicsPerNode: 4, formFactor: 'pcie', pcieGen: 5, networkSpeedGbps: 400, oversubscription: 1 }
  }
];

/**
 * 8 个教学关卡。
 * ObjectiveCondition 规则：
 * - scope 与前缀严格一致：policy.* → policy，val.* → validation，flag.* → flag，live.* → live。
 * - policy 布尔项用 op:'=='，target 为 1（开）或 0（关）；flag 里程碑同理。
 * - val.* 由控制器 runMissionValidation() 在 validation.kind 对应的压测中采样后写入 ValidationMetrics。
 */
export const MISSIONS: MissionDefinition[] = [
  {
    id: "m1-pcie-p2p",
    index: 1,
    title: "第一关：被绕远的机内直连",
    subtitle: "修好双路 PCIe 机的 P2P 路径：PIX/PXB、ACS ReqRedir 与 IOMMU 模式",
    difficulty: 1,
    tags: ['PCIe P2P', 'ACS ReqRedir', 'IOMMU', 'NUMA', 'PXB/PHB'],
    presetId: "dual-socket-pcie-8",
    presetParams: { nodeCount: 1, gpusPerNode: 8, nicsPerNode: 4, formFactor: 'pcie', pcieGen: 5, networkSpeedGbps: 400 },
    initialPolicy: { gdr: true, acsRedirect: true, iommuMode: 'translated', virtualMachine: false, atsEnabled: false },
    briefing: "这台双路 8 卡 PCIe 服务器没有跨卡 NVLink，所有 GPU↔GPU 与 NIC↔GPU 数据都要走 PCIe。管理员打开了大包 P2P 开关（gdr=true），但 BIOS/内核留下两个坑：交换机下游口启用了 ACS P2P Request Redirect（ReqRedir），把本来能在同一 PCIe Switch 内部直转的流量强制上拉到 Root Complex；同时裸金属 IOMMU 处于 translated（非 1:1）地址翻译模式，导致 P2P/GDR 被驱动限制或回退到主机 DRAM staging。你要把它调成真正能跑满机内直连的状态。",
    story: "凌晨 02:14，值班群弹出训练告警：8 卡单机 `p2p_bandwidth` 压测从基线 30+ GB/s 跌到个位数，NCCL 日志里满屏 `via SHM/direct` 回退提示。硬件厂商说“PCIe Switch 没问题”，驱动同学甩来一句“看看 ACS 和 IOMMU”。今晚值班 AI Infra 工程师是你——先看清机器拓扑和当前配置，再决定是改物理接线、改 ACS 重定向还是调整 IOMMU 模式。",
    goalsText: [
      "在右侧策略/机内配置面板查看当前 P2P 与 GDR 状态；运行终端 `nvidia-smi topo -mp` 或 `lspci -tv` 看清各 GPU 与 NIC 分别挂在哪棵 PCIe Switch 下（纯 PCIe 视图，不被 NVLink 干扰）。",
      "点击任意飞行 TLP/数据块或协议栈查看按钮打开报文详情（可选观察动作，非本关硬门槛），理解 MWr Posted 写与 MRd/CplD 读返回的区别。",
      "关闭会把 P2P 强制上拉到 Root Complex 的 ACS 重定向（将 `policy.acsRedirect` 设为关闭 / `ReqRedir-`），并把裸金属 IOMMU 从 `translated` 改成 `pt`（1:1 passthrough）或 `off`；若 NIC/GPU 物理位置跨域太远，可在连接模式下把同组 NIC/GPU 调整到同一 PCIe Switch 下（或改连线实现 PIX/PXB 就近直连）。",
      "点击“运行验收压测”（本关执行 `gdr-pair` 验收，测量机内 P2P 有效载荷吞吐与 PCIe 直连比例），观察 `p2pGoodputGBs`、`pcieDirectFraction` 与 `hostStagingRatio`。",
      '达标条件（两档性能口径取可达成的一组，外加零中转约束）：P2P 吞吐达到基础线（`>= 22 GB/s`，冲击理想 `>= 28 GB/s`）且 `pcieDirectFraction >= 0.85`，同时主机 DRAM 中转比 `hostStagingRatio <= 0.2`（0 表示零主机中转）。'
    ],
    hints: [
      "提示 1（先看面板与命令）：点顶部“终端”，运行 `nvidia-smi topo -mp` 看 PXB/PHB/SYS，运行 `lspci -vvv` 或快捷命令里的 ACSCtl 过滤版——重点看 `ACSCtl` 里的 `ReqRedir+`（不是只看 `SrcValid+`）。左下/右侧“网络与机内策略”面板里直接有 `ACS Redirect` 开关与 `IOMMU Mode` 下拉框。",
      "提示 2（改两个核心开关）：把 `ACS Redirect`（`policy.acsRedirect`）关掉（变为 0/false）；把 `IOMMU Mode`（`policy.iommuMode`）从 `translated` 改为 `pt`（裸金属 1:1 映射）或 `off`。注意当前 `virtualMachine` 为 false（裸金属），裸金属 CUDA PCIe P2P 不支持非 1:1 翻译的 IOMMU。",
      "提示 3（如果吞吐仍卡在 22 GB/s 以下）：有些 GPU/NIC 物理链路本身跨了不同 Root Port（PHB）或跨 Socket（SYS）。切到顶部“连接（Connect）”模式，或选中链路后编辑连接，把通信配对里的 GPU 与 NIC 接到同一台 `pcieSwitch` 的下游口（PIX），或至少同一 RP 层级域内（PXB），避免跨 Socket SYS。",
      '提示 4（验收与排错）：点“运行验收”（Run Validation）按钮并等进度条走完（6 秒加速压测）。若 `hostStagingRatio` 仍高，说明系统认为 P2P/GDR 不可用而回退主机内存中转——检查 `policy.gdr` 是否仍为 true、ACS 是否真正关掉、IOMMU 是否为 `pt`/`off`；验收只统计 `gdr-pair` 压测产生的指标，光改配置不点验收不会刷新 `val.*` 条件。'
    ],
    referenceSolution: "标准参考路径：① 载入预设 `dual-socket-pcie-8` 后先跑 `nvidia-smi topo -mp` 与 `lspci -vvv`（置 inspectedHeader 非硬条件，可顺手点一个飞行块看 MRd/CplD）。② 在策略面板执行 `updatePolicy({ acsRedirect: false, iommuMode: 'pt' })`（裸金属 `iommuMode:'off'` 也可），保持 `gdr:true, virtualMachine:false`。③ 若该预设部分 NIC/GPU 默认分布在不同 Switch 下导致 P2P 绕 PHB，进入连接模式将目标 GPU 与同组 NIC 调整至同一 PCIe Switch 下（PIX/PXB，不跨 Host Bridge），或对高通信对换线。④ 点击“运行验收压测”（`validation.kind = \"gdr-pair\"`，messageMb=256，durationRealSec=6）。预期路径绕开 RC hairpin/跨 socket 且不中转主机 DRAM，`pcieDirectFraction` 接近 1、`hostStagingRatio` 接近 0，`p2pGoodputGBs` 达到 22 GB/s 基础门槛（理想拓扑与 MPS 下可达 28+ GB/s）。",
    knowledge: [
      "PCIe 不是共享总线而是点到点树；同一 Switch 下直转（PIX）不经过 USP 上联与 Root Port，不会占用昂贵的上联链路，也不依赖 RC 是否支持跨域 P2P。",
      "ACS 的 `ReqRedir`（bit2）才是把 P2P 请求强制推往 RC 的开关；`SrcValid`（bit0）只做源 Bus 校验。开 ReqRedir 会把本可直通的流量变成 U 形绕路，挤爆 Switch 上联并降低对分带宽。",
      "IOMMU 本身做 IOVA→PA 硬件翻译而不复制数据；CPU/SWIOTLB/SHM bounce 才是真正复制 payload 的主机中转。Linux 裸金属 CUDA PCIe P2P 要求 IOMMU `off` 或 1:1 `pt`；虚拟机直通（VFIO）则要开 IOMMU 和 ACS，并靠 ATS 缓解翻译开销。",
      'A/B 对比 P2P 必须看 `hostStagingRatio` 与 `pcieDirectFraction`，不能只看吞吐偶然达标：NCCL/驱动回退 SHM staging 时流量表面上仍在“通信”，实际上主机 DRAM 已被搬了两遍。'
    ],
    objectives: [
      { metric: 'val.p2pGoodputGBs', op: '>=', target: 22, label: '机内 P2P 有效载荷吞吐（基础线；理想 ≥28）', unit: 'GB/s', scope: 'validation' },
      { metric: 'val.pcieDirectFraction', op: '>=', target: 0.85, label: '避开主机 DRAM 中转的 PCIe 直连字节占比（≥0.85）', scope: 'validation' },
      { metric: 'val.hostStagingRatio', op: '<=', target: 0.2, label: '主机 DRAM 中转开销比（≤0.2，0=零中转）', scope: 'validation' }
    ],
    validation: { kind: 'gdr-pair', label: '机内 P2P / GDR 路径压测（gdr-pair）', messageMb: 256, durationRealSec: 6 }
  },
  {
    id: "m2-gdr-path",
    index: 2,
    title: "第二关：跨过机箱，显存直达",
    subtitle: "让跨机流量真正走 GPUDirect RDMA，并消除 NIC 与 GPU 之间的绕路",
    difficulty: 1,
    tags: ['GPUDirect RDMA', '零拷贝', 'PXN', 'PCIe GDR', '400GbE'],
    presetId: "two-node-roce",
    presetParams: { nodeCount: 2, gpusPerNode: 8, nicsPerNode: 8, networkSpeedGbps: 400, pcieGen: 5, nvlinkGen: 4 },
    initialPolicy: { fabric: 'rocev2', gdr: false, pxn: false, pxnLevel: 2, virtualMachine: false, iommuMode: 'pt', acsRedirect: false },
    briefing: "两台 400GbE 节点之间跑着跨机集合通信，但当前策略关闭了 GPUDirect RDMA（`gdr:false`）：每张 GPU 的梯度先被 Copy Engine 搬进主机 pinned DRAM，NIC 再从主机内存 DMA 读走；对端收到后又要先写进主机缓冲，再二次 DMA 回 HBM。即便打开 GDR，如果发送端选错了 NIC（跨 PCIe Root Port 或跨 NUMA Socket 去读远端的 HCA），PCIe 路径仍可能变成瓶颈。你的任务是让跨机 payload 直接从源 HBM 到目的 HBM。",
    story: "上周刚上的双机 400G RoCE 验证环境，perftest 跑主机内存能到 46+ GB/s，一换框架跑 GPU 梯度同步就掉到 20 GB/s 出头，CPU 占用和主机内存带宽却飙高。性能组长画了一条线：“找出每一次 payload 落地主机 DRAM 的地方，把它们消灭掉。记住，40 GB/s 等于 320 Gb/s，别把 Gb/s 和 GB/s 看混了。”",
    goalsText: [
      "在策略面板打开 GPUDirect RDMA（`policy.gdr` 设为 true），保持通信制式为 `rocev2`（400G 线速上限为单向 50 GB/s）。",
      "用终端 `nvidia-smi topo -mp` 或点击源 GPU 查看其 NIC 亲和：让发送/接收选用的 NIC 与对应 GPU 位于同一 PCIe Switch（PIX/PXB）或近端 NUMA，避免跨 socket SYS 读显存。",
      "若某条跨机流必须从非本地 NIC 出线（跨轨或路由组映射要求），开启 `policy.pxn`（PCI × NVLink）让数据先走机内 NVLink 到目标 NIC 旁的中间 GPU，再由该 NIC 以 GDR 读显存出线，而不是跨 CPU/跨主机内存中转。",
      "保持 IOMMU 为 `pt`（或 `off`）并确认 ACS 未强制上拉，然后点击“运行验收压测”执行 `gdr-pair` 跨机验收。",
      '硬目标：`policy.gdr == 1`、跨机 GDR 有效载荷吞吐 `val.gdrGoodputGBs >= 38 GB/s`、无主机中转的 GDR 载荷占比 `val.gdrPayloadShare >= 0.95`、`val.hostStagingRatio <= 0.2`。'
    ],
    hints: [
      "提示 1（先开总开关）：右侧“网络与 RDMA 策略”里把 `GPUDirect RDMA`（`policy.gdr`）打开——这是 `policy.gdr == 1` 硬条件，不开它后面调得再好跨机流仍会走主机 staging。",
      "提示 2（看选中了哪张 NIC）：点击参与通信的 GPU，Inspector 里有“NIC 选择/路径解释”与本地链路信息；或在终端运行 `nvidia-smi topo -mp`。如果源 GPU 选中的 NIC 跨 PHB/SYS，打开 `PXN`（`policy.pxn = true`，`pxnLevel` 保持 2）或选择与本 GPU 同 PCIe Switch 的 NIC 做绑定/选路。",
      "提示 3（区分 GDR 与网络 RDMA 协议）：GPUDirect RDMA 是“本机 NIC 通过 PCIe 直接读写 GPU BAR1/HBM”的能力，和线上跑 RoCEv2 的 RDMA Write 协议是正交的两件事。验收里 `gdrPayloadShare` 统计的就是“未在主机 DRAM 做 bounce 的跨机载荷字节占比”，达到 ≥0.95 才算基本零拷贝。",
      '提示 4（验收读数）：点击“运行验收”（kind=`gdr-pair`，6 秒）。400GbE 单方向理论线速为 50 GB/s（400/8），扣掉以太网/IP/UDP/BTH/ICRC/FCS 与协议开销后，拓扑合理的单流有效吞吐约 40–45 GB/s；要求 ≥38 GB/s 意味着 PCIe 侧也不能成为低于 38 GB/s 的窄瓶颈。'
    ],
    referenceSolution: "参考路径：① 调用 `updatePolicy({ gdr: true, pxn: true, pxnLevel: 2, iommuMode: 'pt', acsRedirect: false })`（保持 `fabric: \"rocev2\"`）。② 在拓扑检查器确认两端通信 GPU 到所选 NIC 的 `RouteResult` 优先为 `direct-local` 或 `pxn`，不经过 `staging`（即 `hostDramBytesFactor = 0`），且不跨 NUMA SYS。若个别 NIC 物理位置离目标 GPU 过远，可将通信对对应到同 Switch 下的 NIC，或保留 PXN 走本机 NVLink 换到直连 NIC。③ 点击“运行验收”（`validation.kind=\"gdr-pair\"`，messageMb=256，durationRealSec=6），等待 `val.gdrGoodputGBs`、`val.gdrPayloadShare`、`val.hostStagingRatio` 刷新。在 400G 链路与合理 PCIe 拓扑下，跨机 GDR 有效吞吐可达约 40–43 GB/s，满足 ≥38 GB/s 与 payload share ≥0.95。",
    knowledge: [
      "GPUDirect RDMA ≠ RDMA 网络协议：前者是 PCIe 层面的第三方设备（NIC/NVMe）直接 DMA GPU 显存（BAR1）能力，后者是 IB/RoCE 网络的传输语义；普通 UDP/DOCA GPUNetIO 也能用 GDR，线上并不跑 RDMA Write。",
      "GDR 发送方向的物理动作是 NIC 主动发 PCIe `MRd` 去 GPU BAR 读数据、GPU 回 `CplD`（不是 GPU 主动把数据 push 给 NIC）；接收方向是 NIC 发 Posted `MWr` 写进 GPU HBM。PCIe MPS 切片和网络 MTU 切片是两次独立切片。",
      "关闭 GDR 的传统 staging 路径要经历 GPU→Host DRAM（发送侧一次 DMA 写）、NIC 从 Host DRAM 读、网络到对端 NIC 写 Host DRAM、Host DRAM 再 DMA 到 GPU 的多次主机内存往返，`hostStagingRatio` 显著大于 0。",
      '开 GDR 不代表控制面零 CPU：默认 NCCL `NET` 仍有 host proxy 写 WQE、敲 doorbell MMIO、轮询主机内存 CQ；把控制面也下放到 GPU kernel 的是 GPUDirect Async / IBGDA / GPUNetIO。'
    ],
    objectives: [
      { metric: 'policy.gdr', op: '==', target: 1, label: '开启 GPUDirect RDMA（policy.gdr = true）', scope: 'policy' },
      { metric: 'val.gdrGoodputGBs', op: '>=', target: 38, label: '跨机 GDR 有效载荷吞吐（≥38，线速 50）', unit: 'GB/s', scope: 'validation' },
      { metric: 'val.gdrPayloadShare', op: '>=', target: 0.95, label: '不经主机 DRAM bounce 的载荷比例（≥0.95）', scope: 'validation' },
      { metric: 'val.hostStagingRatio', op: '<=', target: 0.2, label: '主机 DRAM 中转开销比（≤0.2）', scope: 'validation' }
    ],
    validation: { kind: 'gdr-pair', label: '跨机 GPUDirect RDMA 压测（gdr-pair）', messageMb: 256, durationRealSec: 6 }
  },
  {
    id: "m3-verbs-ignite",
    index: 3,
    title: "第三关：RDMA 点火仪式",
    subtitle: "从 SM 未就绪、QP RESET 到一次干净的 RDMA Write with Immediate",
    difficulty: 2,
    tags: ['Verbs', 'OpenSM', 'QP State Machine', 'RTR/RTS', 'Write+Imm', 'RNR'],
    presetId: "two-node-ib",
    presetParams: { nodeCount: 2, gpusPerNode: 2, nicsPerNode: 2, networkSpeedGbps: 400, pcieGen: 5, nvlinkGen: 4 },
    initialPolicy: { fabric: 'ib', smEnabled: true, gdr: true, qpType: 'RC' },
    briefing: "欢迎来到 Verbs 点火台。本关载入后控制器会刻意布置一套“半初始化”运行时现场：虽然策略里 `smEnabled=true`（SM 服务开着），但 **SM sweep/LFT 尚未下发完成（子网路由 `lftReady/ready=false`）**；两端 QP 还停在 `RESET / INIT` 附近（A 未推进到 RTS，B 未进入 RTR 且 **B 尚未投递任何接收 WQE**）；两端的 QPN、LID/GID、初始 PSN、rkey 等“对端名片”也**尚未通过带外（OOB）交换**。请依次完成子网初始化、带外名片交换、QP 状态推进与接收缓冲投递，最终打出一发干净的 `RDMA Write with Immediate`。进阶玩家可以尝试故意制造一次 RNR 或权限错并亲手恢复。",
    story: "新机房一套 2 节点 IB 测试床交付验收，厂商脚本只做了 `modprobe` 和拉起 `opensm` 进程就宣布“RDMA 就绪”。你的应用一启动就报 `ibv_modify_qp` 或 WR 超时，监控里 `LFT ready` 是红的，两个节点的 QP 状态还停在初始态。组长给了你一张经典排障纸条：“先确认子网通了没有，再确认双方名片换过没有，然后看两端 QP 各自走到哪一步、B 的信箱里有没有放接收单。”",
    goalsText: [
      "在 Verbs 实验台顶部「分步建连引导」点击 **① 启动 SM (IB)**（或在终端输入 `opensm` / 按快捷键 U）启动 OpenSM 扫描；扫描异步进行约 3 秒，请等状态提示 LID 与 LFT 就绪（SUBNET UP）后再做下一步（达成 `flag.smSweepDone == 1`）。",
      "确认「第 ② 步模式」选中 **OOB 带外**（默认即 OOB），点击 **② 交换名片 (OOB)**（调用 `verbsOobExchange('oob')`），让 A、B 交换 QPN、LID/GID、初始 PSN、MTU 以及单边所需的 `remote_addr/rkey`（`flag.oobDone == 1`）。",
      "点击引导区 **③ 两端到 RTS**（一次点击会按 `RESET → INIT → RTR → RTS` 顺序为 A、B 依次请求 INIT/RTR/RTS；也可在下方 A/B 卡片手动点状态按钮），确保两端都停在 RTS（`flag.qpBothRts == 1`）。",
      "点击引导区 **④ 投递 B 的 Recv**（或 B 卡片「+1 Recv / +8 Recv」，对应 `verbsPostRecv('b', 8)`）；在下方「WR 构造器与 Doorbell」的 Opcode 下拉框选 **`RDMA_WRITE_IMM`**，点击蓝色发送按钮 **「写入 WQE + 敲 Doorbell」**，再点 `ibv_poll_cq` / `poll A CQ` / `poll B CQ` 查看完成项（自动轮询开启时会自动收 CQE）。",
      "本关硬条件只有 4 个里程碑：`smSweepDone`、`oobDone`、`qpBothRts`、`verbsCleanWriteImm` 均为 1。**进阶挑战（不计入硬通关条件）**：先把 B 的 recv 留空发一次 Write+Imm 观察 `verbsSawRnr` 与 RNR NAK 重试，或关闭 `REMOTE_WRITE` 权限看 `verbsSawAccessErr` 和 ERR→RESET 恢复；点击任意飞行数据包查看 BTH `0x0B` 与 IMMDT（`inspectedHeader`）。"
    ],
    hints: [
      "提示 1（先让子网就绪，务必等 3 秒）：切到 Verbs 标签页，在「分步建连引导」点 **① 启动 SM (IB)**（终端输入 `opensm` 或按 U 效果相同）。扫描需要约 3 秒真实时间——看到「SUBNET UP / LID 与 LFT 就绪」后再做第②③步！在 SM 未完成时强行推进 RTR 会因子网未就绪而失败。终端 `ibstat` 可查看 LID 是否已分配。",
      "提示 2（名片 → RTS 的顺序）：第②步模式保持 **OOB 带外**，点 **② 交换名片 (OOB)**（`verbsOobExchange('oob')`）。完成后点 **③ 两端到 RTS**（按钮内部对 A、B 各循环执行 INIT→RTR→RTS，`verbsModifyQp` 会自动校验必填 attr_mask）。如果状态栏提示缺少参数或前置条件失败，先看提示是 SM 未就绪还是未交换名片，解决后重点一次③即可。",
      "提示 3（Write 和 Write+Imm 的差别）：**纯 `RDMA_WRITE` 不消耗对端 RQ WQE，也不会在对端产生 CQE**；但本关要求的是 `RDMA_WRITE_IMM`——它携带 4B IMMDT，**必须消耗 B 端一个接收 WQE** 并给 B 产生 `IBV_WC_RECV_RDMA_WITH_IMM` 完成项。所以发送前先点 B 的“Post Recv（投递接收）”。别忘了把 `verbsLabConfig.signaled` 保持开启以便 A 端收到 SQ CQE。",
      "提示 4（出错恢复与通关判定）：若 B 端没投接收就发 Write+Imm，会看到 RNR NAK 重试甚至 QP 进 ERR。ERR 态可点 A/B 卡片的 **「ERR → RESET 恢复」** 按钮（或手动点 `RESET`）再走 `INIT → RTR → RTS`，补投 Recv 后重发 `RDMA_WRITE_IMM`。最终请让两端**保持在 RTS** 不要又改回 RESET（否则 `flag.qpBothRts` 会掉回 0）；四个条件同时满足会自动通关。进阶挑战 `verbsSawRnr` 和 `inspectedHeader` 可在通关前顺手完成。"
    ],
    referenceSolution: "标准点火序列：① 确保 A 端选择 GPU 节点（`verbsSetEndpoints(aGpuId, bGpuId)` 使用预设节点内 GPU/NIC，保持 `policy.fabric=\"ib\"`、`smEnabled=true`）。② 执行 `runSmSweep()` 并等待 `getSmStatus().ready === true`，获得 `flag.smSweepDone=1`。③ 执行 `verbsOobExchange('oob')` 获得 `flag.oobDone=1`（交换 destQpn、LID/GID、PSN、rkey/remoteAddr）。④ 确认 MR/QP 权限（默认或显式调用 `verbsSetAccess('b','mr','remoteWrite',true)` 与 `verbsSetAccess('b','qp','remoteWrite',true)`，本关未强制制造权限故障时默认通常已开）。⑤ 按顺序 `verbsModifyQp(side,'INIT') → verbsModifyQp(side,'RTR') → verbsModifyQp(side,'RTS')`（side 分别为 `'a'` 与 `'b'`，PSN 自动交叉配对：`A.sq_psn = B.rq_psn`），达成 `flag.qpBothRts=1`。⑥ 执行 `verbsPostRecv('b', 4)`。⑦ 保持 `verbsUpdateConfig({ signaled: true, messageKb: 64 })`（可选 inline=false 观察 RETH），执行 `verbsSend('RDMA_WRITE_IMM')` 并 `verbsPollCq('a')` / `verbsPollCq('b')`（或开自动轮询），看到 A 侧 `IBV_WC_RDMA_WRITE` 成功、B 侧 `IBV_WC_RECV_RDMA_WITH_IMM` 成功（`wc_flags` 含 WITH_IMM），引擎置 `flag.verbsCleanWriteImm=1`。其中 `smSweepDone`、`oobDone` 与干净完成记录在本次尝试内保持；最终请确保 A、B 两端 QP 稳定在 RTS（不中途退回 RESET/ERR），使 `flag.qpBothRts` 保持为 1，四项同时满足即自动通关。",
    knowledge: [
      "QP 必须显式白名单判断状态（`RTR/RTS`），不能用数值枚举 `state >= RTR` 比较：C 语言的 `enum ib_qp_state` 中 `IBV_QPS_ERR` 声明排在 `RTR/RTS` 之后，映射成数值后 `ERR` 会大于 `RTR/RTS`，导致把错误状态误判为可收发。",
      "`RESET→INIT` 要 `PKEY_INDEX/PORT/ACCESS_FLAGS`（INIT 后即可投 recv）；`INIT→RTR` 要 `AV/PATH_MTU/DEST_QPN/RQ_PSN/MAX_DEST_RD_ATOMIC/MIN_RNR_TIMER`；`RTR→RTS` 要 `SQ_PSN/MAX_QP_RD_ATOMIC/RETRY_CNT/RNR_RETRY/TIMEOUT`。`A.sq_psn` 必须等于 `B.rq_psn`，`ibv_modify_qp` 任一项非法则整步原子失败。",
      "Inline 和 Immediate Data 是两回事：Inline 把 payload 拷进发送 WQE、省一次 PCIe DMA gather、不查该数据 lkey、post 后源 buffer 立即可复用；`imm_data` 是 32-bit 网络字节序、走线上 IMMDT 头、不写进接收数据区而写进接收 WC，并让 Write+Imm 消耗对端 RQ WQE（无接收 WQE 时 RNR）。",
      'RC 进 ERR 后未完成 WR 会以 `IBV_WC_WR_FLUSH_ERR` 批量冲刷；恢复必须 `ERR→RESET→INIT→RTR→RTS` 并视情况重换 rkey。纯 RDMA Write 对端永远没有 CQE，想要“写数据+可靠通知”一体就用 Write with Immediate（并接受 RQ WQE 管理责任）。'
    ],
    objectives: [
      { metric: 'flag.smSweepDone', op: '==', target: 1, label: '完成 SM Sweep 并下发子网 LFT', scope: 'flag' },
      { metric: 'flag.oobDone', op: '==', target: 1, label: '完成带外（OOB）对端名片交换', scope: 'flag' },
      { metric: 'flag.qpBothRts', op: '==', target: 1, label: 'A、B 两端 QP 均进入 RTS 状态', scope: 'flag' },
      { metric: 'flag.verbsCleanWriteImm', op: '==', target: 1, label: '完成一次干净的 RDMA Write with Imm', scope: 'flag' }
    ],
    validation: { kind: 'verbs', label: 'Verbs 点火与消息验证', durationRealSec: 5 }
  },
  {
    id: "m4-pfc-dcqcn",
    index: 4,
    title: "第四关：在无损与公平之间走钢丝",
    subtitle: "保留 PFC 安全网，用 ECN/DCQCN 与 CNP 优先级救回 victim flow",
    difficulty: 2,
    tags: ['PFC', 'ECN', 'DCQCN', 'CNP', 'Incast', 'Victim Flow'],
    presetId: "cluster-roce-clos",
    presetParams: { oversubscription: 2, networkSpeedGbps: 400 },
    initialPolicy: {
      fabric: 'rocev2', pfcEnabled: true, ecnEnabled: false, ccEnabled: false, ibCcaEnabled: false,
      cnpBlocked: false, pfcPriority: 3, dscp: 26, cnpPriority: 6,
      kminMb: 0.05, kmaxMb: 2, pmax: 0.01, xoffMb: 8, xonMb: 6, gAlpha: 1 / 256, cnpIntervalUs: 50
    },
    briefing: "这是一个 2:1 收敛（下行:上行 = 2:1）的 RoCEv2 Clos。网络上正在同时发生两件事：一群发送端向同一热点目的端口发起多对一 **incast** 大象流冲击；与此同时，一条本来不走热点出口的 **victim flow** 正在跨网络传输。当前交换机只开了 PFC（优先级 3），关掉了 ECN 和拥塞控制（DCQCN）：PFC 确实把包顶住了少丢，但它按“端口+优先级”一刀切暂停，反压沿交换机级联扩散，把完全无辜的 victim flow 也掐得只剩一半不到，同时 Pause 帧满天飞。",
    story: "多租户训练集群的 SRE 大屏报警：租户 A 的 AllReduce 每次梯度同步时，隔壁租户 B 的一条独立数据流吞吐从 100% 公平份额跌到 30%，全链路 PFC pause 计数像心电图一样狂跳。有人提议“直接把 PFC 全关了，一了百了”。你敢直接关 PFC 吗？本关规则明确：**必须保持 PFC 开启作为最后防丢安全网**，用真正的端到端拥塞控制把根因压下去。",
    goalsText: [
      "先点“运行验收”观察基线（若未达标弹出失败结算框，点击 **「返回继续调优」** 即可保留当前拓扑、参数和上次验收读数继续改；请勿点「重置本关再试」，那会清空现场）：在 `incast` 验收（6 秒）下记录 victim flow 公平份额百分比 `victimFairSharePct`、PFC Pause 频率 `pfcPausePerSimSec` 和重传率 `retransPct` 的初始惨状。",
      "开启交换机出口 ECN 标记（`policy.ecnEnabled = true`）并开启端侧拥塞控制/DCQCN 反应闭环（`policy.ccEnabled = true`）。**不要关闭 `policy.pfcEnabled`**——本关硬条件要求 `policy.pfcEnabled == 1`。",
      "调节 DCQCN/ECN 参数面板：`kminMb` 与 `kmaxMb`（单位是十进制 MB，1 KB = 0.001 MB）调低让 ECN 提前在出口队列触发，`pmax` 建议从论文参考 `0.01`（1%）附近试起；保持 `kminMb < kmaxMb < xonMb < xoffMb` 的阈值顺序直觉，并保证 `xoffMb` 留出足够 headroom。`gAlpha` 参考论文最终值 `1/256 ≈ 0.0039`，`cnpIntervalUs` 可试 50 µs（或现代更小的间隔预设）。",
      "确保 CNP 反馈通道不被堵死：保持 `cnpBlocked = false`，把 CNP 放在独立高优先级（`cnpPriority = 6`，对应 DSCP 48 → SP6，严格优先且**不在 priority 6 上开 PFC 暂停**），RoCE 数据在 `pfcPriority = 3`（DSCP 26，traffic_class=106 含 ECT(0)）开 PFC。若有普通 TCP/存储背景流，在 QoS/优先级映射里把它们与无损 RoCE 隔离开，避免共享同一个 PFC 优先级被一起误伤。",
      '确认实时队列/ECN 曲线与策略已调好后点击“运行验收压测”跑 `incast`（若仍未达标，继续点结算框里的「返回继续调优」迭代参数），直到全部硬条件同时满足：PFC 保持开启、`victimFairSharePct >= 80%`、`pfcPausePerSimSec <= 2`、`retransPct <= 5%`。'
    ],
    hints: [
      "提示 1（为什么不能直接关 PFC）：把 `pfcEnabled` 关掉确实立刻没有 Pause 帧，但本关第一条硬条件 `policy.pfcEnabled == 1` 直接判失败；而且在“无慢启动、线速起跑”的 incast 第一反馈窗口里，失去 PFC 兜底会带来丢包和 RC GBN 重传风暴。正解是 **PFC 兜底 + ECN/DCQCN 主调**。",
      "提示 2（先打通闭环四个开关）：在拥塞控制面板把 `ECN`（`ecnEnabled`）和 `拥塞控制 / DCQCN`（`ccEnabled`）都打开，检查 `CNP 阻断`（`cnpBlocked`）必须是 false（false 表示允许 CNP 通过）。如果 CNP 被阻断，接收端收到 CE 也发不出反馈，或者发送端根本不降速，表现就和没开 DCQCN 一样。",
      "提示 3（阈值与队列调优）：`kminMb/kmaxMb` 是出口 ECN 阈值，设得太高（例如默认 5–10 MB 级）时队列早已触发 PFC（入口 PG 的 XOFF）才刚开始标 CE。试着把 `kminMb` 调到 `0.05–0.3` MB（即约 50–300 KB，论文 40G 参考更是 0.005 MB = 5 KB）、`kmaxMb` 调到 `0.5–2` MB 且大于 kmin；保持 `pfcPriority = 3`、`cnpPriority = 6`（CNP 优先级数值高于数据优先级，走独立高优先级队列且不被 priority 3 的 Pause 卡住）。",
      '提示 4（为什么允许偶发 1~2 次稳态兜底）：验收指标 `pfcPausePerSimSec` 统计的是本次验收压测**剔除前 0.8 秒线速起跑爬坡（warmup）后的稳态窗口内**“新增的 XOFF 暂停事件次数”（IEEE 802.1Qbb 周期续发的刷新 PAUSE 帧和 XON 恢复帧不计入，避免刷新刷屏放大频率，与 perftest 的 margin 概念一致）。DCQCN 没有慢启动，开局第一个反馈 RTT 内偶发 1 次 PFC 兜底是设计本意；进入稳态后若 ECN/CC 真正生效，队列应保持浅水位、不再反复触发 XOFF（稳态新增次数 ≤2，通常 =0）。若仍 >2，说明在持续 PFC 振荡，优先检查 `kminMb < xoffMb`、CNP 是否走高优先级 6 且未被 `cnpBlocked` 阻断。'
    ],
    referenceSolution: "参考解路径：① 打开 `pfcEnabled` 保持 true（勿动），设置 `ecnEnabled: true, ccEnabled: true, cnpBlocked: false, pfcPriority: 3, cnpPriority: 6, dscp: 26`。② 在 ECN/DCQCN 参数区设置参考组：`kminMb: 0.05`（50 KB，若引擎默认偏好更小可降至 0.02–0.05）、`kmaxMb: 1`（1 MB）、`pmax: 0.01`、`gAlpha: 1/256`（约 0.00390625）、`cnpIntervalUs: 50`（若现代固件预设更快可用引擎推荐值），PFC 阈值 `xoffMb: 6–8`、`xonMb: 4–6`（保证 XOFF 高于 Kmax 对应出口压力并留足 Headroom，XON<XOFF）。③ 若背景流/TCP 与 RoCE 同优先级，用 QoS/优先级面板把普通背景流放到非 PFC 优先级。④ 点击“运行验收压测”（`incast`，durationRealSec=6）。预期 ECN 标记先到、CNP 走高优先级 6 快速回程、DCQCN 让各发送 QP 按 α 收敛到公平速率，victim flow 不再被同优先级 PAUSE 树误伤，`victimFairSharePct ≥ 80`（通常 90+），验收窗口内新增 XOFF 触发次数降到 ≤2 次，重传率 ≤5%。",
    knowledge: [
      "PFC 是逐跳、按端口+优先级的**流量控制（防溢出兜底）**，不是端到端、按流的拥塞控制；DCQCN 的 CP（交换机出口队列标 CE）→ NP（接收 HCA 限频发 CNP）→ RP（发送 HCA 按 `RC = RC×(1−α/2)` 降速）闭环才是按流调速的主力。",
      "DCQCN 流**没有慢启动、线速起跑**，所以从 0 到反馈生效的第一个窗口仍可能产生突发排队；这就是必须保留 PFC（或等效防丢机制）兜底、同时让 ECN 在 PFC 之前触发的物理原因。",
      "CNP 报文 BTH OpCode 是 `0x81`，后跟 16B 全 0 Reserved，UDP Length=40B、IP Total Length=60B、线帧 78B（IPv4 无 VLAN 含 FCS）；其 `BTH.DestQP` 填的是**发送端本地待限速的那条发起流 QP 的 QPN**，PSN=0，且 dport 仍为 4791。",
      '排障 CNP 断环按 `np_ecn_marked_roce_packets → np_cnp_sent → rp_cnp_handled` 三段计数器定位：第一段不动是 ECN/队列映射问题，第二段不动是 NP 开关问题，第三段不动是 CNP 回程优先级/阻塞/RP 开关问题。'
    ],
    objectives: [
      { metric: 'policy.pfcEnabled', op: '==', target: 1, label: '保持无损兜底 PFC 开启（禁止关 PFC 取巧）', scope: 'policy' },
      { metric: 'val.victimFairSharePct', op: '>=', target: 80, label: 'Victim flow 获得的公平带宽份额（≥80%）', unit: '%', scope: 'validation' },
      { metric: 'val.pfcPausePerSimSec', op: '<=', target: 2, label: '稳态 PFC 新增 XOFF 次数（剔除 0.8s 爬坡后 ≤2 次）', unit: '次', scope: 'validation' },
      { metric: 'val.retransPct', op: '<=', target: 5, label: '重传率（≤5%，5 表示 5%）', unit: '%', scope: 'validation' }
    ],
    validation: { kind: 'incast', label: 'Incast 多对一 + Victim Flow 压测', messageMb: 64, durationRealSec: 6 }
  },
  {
    id: "m5-ecmp-entropy",
    index: 5,
    title: "第五关：大象流撞车与熵的游戏",
    subtitle: "跨 Leaf 低熵大象流下的哈希碰撞、极化与多路径均衡",
    difficulty: 2,
    tags: ['ECMP', 'E-ECMP', 'QP Scaling', 'Hash Polarization', 'DDP', 'Permutation'],
    presetId: "cluster-roce-clos",
    presetParams: { oversubscription: 2, networkSpeedGbps: 400 },
    initialPolicy: {
      fabric: 'rocev2', routing: 'ecmp', qpPerConn: 1, hashSeedPerTier: false, superNicReorder: false,
      topoAwareRankMap: false, pfcEnabled: true, ecnEnabled: true, ccEnabled: true, dscp: 26, pfcPriority: 3
    },
    briefing: "本关流量模式是跨 Leaf 置换（permutation）：多组源–目的节点同时对彼此发送线速大象流，每条源–目的流默认只建 **1 条 QP（`qpPerConn=1`）**，路由走标准五元组 ECMP。RoCEv2 的 UDP 目的端口恒为 **4791**，标准五元组哈希的熵主要来自 SIP/DIP/UDP sport；大象流数量少、体量大，随机哈希经常把 2–3 条大象流塞进同一条 Spine 上行，而旁边链路空着。若再加上多级相同 seed 的哈希，还会出现级联哈希极化。",
    story: "同样的机房布线、同样的对分容量，隔壁团队跑 AllReduce 能跑满标称带宽的九成，你们组一跑就掉到一半。网络组丢给你一张 Spine 端口利用率截图：16 条等价上行里，有的打到 90%+ 排队发红，有的只有 40% 悠哉闲逛，整体 Jain 公平指数惨不忍睹。“五元组哈希对 TCP 好用，不代表对你们的 RoCE 好用——去把熵、哈希种子和端侧重排玩明白。”",
    goalsText: [
      "保持当前 `routing=ecmp`、`qpPerConn=1` 先跑一次“运行验收”（`permutation` 模式，6 秒；若未达标弹出结算框，点 **「返回继续调优」** 保留现场与基线数据继续调整），观察 `jainFairness`、`goodputGBs`、`mmr` 与重传率基线；在拓扑上切到热力图 `utilization` 看哪些 Spine 上行被挤红。",
      "增加有效哈希熵：把路由模式切到 **E-ECMP（`routing: \"eecmp\"`，即 UDF 提取 BTH DestQP 加入哈希，使 `policy.routingEnhanced = 1`）**，并把每连接 QP 数 `qpPerConn` 从 1 提到 **4 或 16**（对应 `NCCL_IB_QPS_PER_CONNECTION`）。",
      "治理多级哈希极化：打开“不同层级使用不同哈希种子”（`hashSeedPerTier = true`），让 Leaf 层与 Spine 层的哈希输入不再强相关。",
      "或者走“细粒度自适应路由 / 喷洒 + 端侧智能重排”路线：将 `routing` 设为 `adaptive`（自适应路由）或 `spray`（逐包喷洒），**同时把 `superNicReorder` 打开（`true`，模拟 Spectrum-X / SuperNIC DDP 硬件乱序重排与直接放置）**，让乱序到达的包在网卡内重排后再交给 RC，避免传统 GBN 重传雪崩。",
      '再次运行 `permutation` 验收，硬条件为：`val.jainFairness >= 0.85`、`val.goodputGBs >= 32`（GB/s，不是 Gb/s）、`val.retransPct <= 3`（≤3%）。解法不唯一，鼓励对比不同组合的吞吐与重传权衡。'
    ],
    hints: [
      "提示 1（看懂 ECMP 死穴）：点左侧「流量」下方的「路由、拥塞与网络制式」面板，初始是 `ecmp`（普通五元组）。因为 RoCEv2 `dport` 永远是 4791，只看五元组的交换机根本不知道 BTH 里 DestQP 不同；把路由改成 **`eecmp`（Enhanced ECMP）** 就能用 UDF 把 BTH Destination QP 算进哈希。",
      "提示 2（最稳的纯路由配方 A）：选 `routing = eecmp`，设 `qpPerConn = 4`（不够再试 8 或 16），勾选 **`分层独立 Hash Seed`**（`hashSeedPerTier`，防多层同种子哈希极化）。保持 `superNicReorder` 不开也能测，看看仅靠 QP Scaling + E-ECMP 能把 JFI 推到多少。参数修改后对新建立的连接流生效；若旧持续流仍按旧 QP 数哈希，可点流量页的「停止全部流量」后重新点「运行验收」。",
      "提示 3（另一条路配方 B：先散再重排）：如果你直接把 `routing` 改成 `spray` 但忘了开 `superNicReorder`，粒子确实均匀撒满所有链路（JFI 很高），但传统 RoCE GBN 会把乱序当成丢包疯狂重传，`retransPct` 轻松冲破 3% 硬线、goodput 反而下跌！正确搭配是 **`spray` 或 `adaptive` + `superNicReorder: true`**（DDP 硬件按序落盘/落显存吸收乱序）。",
      '提示 4（两个指标不要只看一个）：Jain 公平指数高只说明各链路“均匀”，不保证绝对吞吐达标——例如所有链路一起拥塞丢包时 JFI 也可能是 1.0。本关同时考核 `goodputGBs >= 32` 和 `retransPct <= 3`，所以调好后要点“运行验收”（不要只看 live 面板瞬时值）；若弹出失败结算框，点「返回继续调优」即可带着上次验收指标接着改。'
    ],
    referenceSolution: "参考路径 A（Meta E-ECMP 路线）：执行 `updatePolicy({ routing: \"eecmp\", qpPerConn: 4, hashSeedPerTier: true, superNicReorder: false })`（参数对新流生效；持续旧流可按「停止全部流量」后重启）。这会把 `policy.routingEnhanced` 置 1（eecmp 属增强路由），DestQP 参与哈希 + 多 QP 分流 + 各层不同 seed 消除极化，通常可将 JFI 提升到 0.85 以上、goodputGBs 推到 32 GB/s 以上且重传接近 0；若个别种子组合 JFI 仍在边界，把 `qpPerConn` 提到 16 再验收。参考路径 B（AR/Spray + 智能 SuperNIC 路线）：执行 `updatePolicy({ routing: 'adaptive', superNicReorder: true, hashSeedPerTier: true, qpPerConn: 4 })（或将 routing 改为 'spray'）`，端侧硬件重排（DDP）消除乱序对 RC 的重传误伤，跑 `permutation` 验收（6 秒）同样可达 JFI ≥0.85、goodputGBs ≥32、retransPct ≤3%。纯 `spray` 而 `superNicReorder:false` 是教学预设的反面教材，会因乱序重传导致 `retransPct` 超标。",
    knowledge: [
      "哈希碰撞与哈希极化是两个不同层次的问题：碰撞是单层球箱随机多对一（8 流 8 路完美不撞概率仅 `8!/8^8≈0.24%`，期望空闲链路 `8(7/8)^8≈2.75` 条）；极化是多层交换机用相同 seed/字段导致跨级选择相关。前者靠增熵，后者靠各层不同 seed/offset/字段或互质成员数。",
      "QP Scaling 必须与交换机能感知新熵配合：NCCL 默认 `NCCL_IB_QPS_PER_CONNECTION=1`；仅把 QP 从 1 加到 16，若交换机仍只哈希固定 dport=4791 等五元组且 sport 映射不变，收益有限；E-ECMP 用 UDF 哈希 BTH DestQP 直接利用 24-bit QP 空间。",
      "盲目逐包喷洒（oblivious spray）只优化链路字节均匀度，不解决 RC 保序语义：传统 Go-Back-N 会把路径时延差造成的乱序误判为丢包并重传整段，导致重传率暴涨。DDP/硬件重排、选择性重传（SACK）或 UET 的 RUD/SACK 模型才是“喷洒而不崩”的前提。",
      '评估负载均衡要同时看 JFI/MMR 与绝对 goodput：JFI=1 可以是“所有链路都空了一半”，MMR 高则明确指出最拥挤链路偏离平均值多少倍。'
    ],
    objectives: [
      { metric: 'val.jainFairness', op: '>=', target: 0.85, label: '链路吞吐 Jain 公平指数（≥0.85，1 为完全均匀）', scope: 'validation' },
      { metric: 'val.goodputGBs', op: '>=', target: 32, label: '主被测流验收 goodput（≥32 GB/s）', unit: 'GB/s', scope: 'validation' },
      { metric: 'val.retransPct', op: '<=', target: 3, label: '重传率（≤3%，防止盲目喷洒 GBN 崩塌）', unit: '%', scope: 'validation' }
    ],
    validation: { kind: 'permutation', label: '跨 Leaf Permutation 大象流压测', messageMb: 128, durationRealSec: 6 }
  },
  {
    id: "m6-fail-slow",
    index: 6,
    title: "第六关：沉默的半速链路",
    subtitle: "Fail-slow 灰度故障：界面显示 Up 的光链路如何把全组 AllReduce 拖垮",
    difficulty: 2,
    tags: ['Fail-slow', 'Straggler', 'BER', 'ibdiagnet', 'recover', 'AllReduce'],
    presetId: "cluster-ib-clos",
    presetParams: { nodeCount: 8, gpusPerNode: 8, nicsPerNode: 8, networkSpeedGbps: 400 },
    initialPolicy: { fabric: 'ib', smEnabled: true, gdr: true, routing: 'ecmp', ibCcaEnabled: false, collectiveAlgo: 'ring' },
    briefing: "本关载入完成后，控制器会在后台悄悄把 **2 条 fabric 链路**置为亚健康慢链状态：`status` 仍然显示 **`up`**（看起来灯是亮的、邻居也在），但 `health` 被设为 **`0.5`**（有效带宽打半折甚至更低），同时 `ber`（纠错前误码率）升高。这就是最折磨人的 **Fail-slow / Gray Failure**：交换机不报 Link Down，普通连通性 ping 也能通，但慢链路上的包要么排队翻倍耗时，要么因误码/FEC 压力导致吞吐下滑。集合通信是木桶——一条慢链路就能把几千块健康 GPU 拖成陪跑。",
    story: "训练平台晨会汇报：过去 24 小时集群 MFU 无缘无故掉了 12%，没有任何节点掉线，没有 NCCL timeout，没有 GPU Xid 致命错误。重启训练脚本也没用，因为调度器又把任务分到了同一批机架。Meta Llama 3 报告里那句话被贴在故障单上：“Still-functioning but slow stragglers… even a single straggler can slow down thousands of other GPUs.” 你的任务是用诊断工具找出这两条“装健康”的慢链，把它们修好并恢复同步步进一致性。",
    goalsText: [
      "运行一次**诊断扫描**：点击左侧任务页目标下方的「运行诊断扫描定位故障链路」按钮（对应 `runDiagnosticScan()`），或在终端执行 `ibdiagnet`（会触发完整扫描并置 `flag.diagScanned == 1`）。扫描报告会列出 `health` 下降、BER 超阈值或带宽异常的嫌疑链路。",
      "在拓扑上点击被标红/标黄的嫌疑 fabric 链路，查看右侧链路 Inspector：对比标称 `speedGbps` 与实际吞吐/利用率、`health`（正常应为 1.0，故障为 0.5）与误码/光功率/温度备注。注意区分 fail-slow（状态 up 但 health/BER 异常）与 fail-stop（status=down）以及正常链路被拥塞反压波及的间接降速。",
      "**物理修复全部慢链**：点击任务页黄色异常链路 chip（或搭建页 WARN 项）打开链路检查，点顶部主色按钮「立即恢复健康（更换光模块 / 恢复 100% 速率）」（对应 `injectFault({ linkId }, \"recover\")`），直到所有链路 `health` 恢复 1.0、误码回到正常水平，即 `val.unhealthyLinks == 0`。",
      "（重要规则说明）你也可以临时开启 IB 自适应路由绕开坏链观察业务改善，但**本关硬条件要求 `val.unhealthyLinks == 0`**——只绕开不修线不会让故障链路恢复健康计数，必须对故障链路执行 recover/更换模块。",
      '点击“运行验收压测”执行 `fail-slow` 集体通信验收（AllReduce，6 秒），确认 `flag.diagScanned == 1`、`val.unhealthyLinks == 0`，且最慢 rank 与 median rank 步时间之比 `val.slowestRankRatio <= 1.25`。'
    ],
    hints: [
      "提示 1（先扫描留证据）：直接点左侧任务页「实时目标进度」下方的「运行诊断扫描定位故障链路」按钮，等进度条从 0 走到 1——它会置 `flag.diagScanned = 1` 并弹出诊断报告。终端玩家输入 `ibdiagnet` 或 `ibdiagnet -ber` 同样能触发诊断。只凭肉眼扫几百条线很难找全两条 health=0.5 的链路。",
      "提示 2（fail-slow 怎么看出来）：选中链路看 Inspector 的 `Health` 和 `BER`（以及有效吞吐估算），不要只看 `Status: up`。本关引擎语义里 `unhealthyLinks` 统计的是 `status == down` 或 `health < 0.99` 或 BER 超阈值的链路（正常未连外部网络的内部 PCIe/NVLink 链路不算，本集群也不存在那种干扰）。",
      "提示 3（一键修复两条故障链）：点击任务页黄色异常链路 chip 打开链路详情，点顶部主色「立即恢复健康」按钮（对应 `injectFault({ linkId: 当前选中链路ID }, \"recover\")`）。如果报告列了 2 个 linkId，就分别选中它们各修一次。修完后再跑一次诊断确认报告里无剩余降速项。",
      '提示 4（为什么开了 AR 仍要修线）：把 `routing` 切到 `adaptive` 能让 NCCL/网络流绕开半速链路、改善 `slowestRankRatio`，这在真实集群是优秀的“先保业务”临时止血手段；但本关为了训练完整运维闭环，硬条件写了 `val.unhealthyLinks == 0`，所以止血后请回到物理层把脏光端面/坏模块用 `recover` 真正修好，最后跑“运行验收”更新 `val.slowestRankRatio`（≤1.25）。'
    ],
    referenceSolution: "标准修复闭环：① 载入后控制器注入 2 条 fabric 链路 `health=0.5` 且 BER 抬升（status 仍 up）。② 调用 `runDiagnosticScan()`（或终端执行 `ibdiagnet` / `ibdiagnet -ber`），等待扫描完成，`flag.diagScanned` 变为 1，并从 `getDiagnosisState().report` 中取得两条异常链路的 linkId。③ 对每条异常链路调用 `injectFault({ linkId }, \"recover\")`（在 UI 上就是选中链路→点“更换光模块/恢复链路”按钮），将 `health` 恢复为 1、BER 恢复正常、保持 `status=\"up\"`。④（可选验证因果）修线前先跑 `fail-slow` 验收能看到 `slowestRankRatio > 1.25`；修线后点击“运行验收”（`validation.kind=\"fail-slow\"`，内部跑 collective AllReduce，messageMb=256，durationRealSec=6），验证 `unhealthyLinks === 0`（val 值，注意 `op: \"==\"`, `target: 0`）且 `slowestRankRatio <= 1.25`。",
    knowledge: [
      "Fail-stop 是链路状态直接 Down，监控告警显眼；Fail-slow 是链路仍 Up 但协商带宽减半、光端面脏污导致 pre-FEC BER/FEC correctable 飙升或信号劣化，业务表现为“通信正常但就是慢”，最难定位。",
      "集合通信的完成时间取决于最慢依赖路径而不是平均链路速率：Ring 上所有字节都必须流过慢链路时，链路带宽减半直接让该环的带宽时间项翻倍，其余健康 rank 早早算完也只能空转等待。",
      "只看 FEC 纠错计数不能单独断定是光纤、光模块还是交换机端口坏（需结合收发光功率、偏置电流、温度与 pre-FEC BER 趋势/同批 Z-score）；但在游戏里链路检查器给出 health/BER 异常后，执行 recover（更换光模块/线缆并恢复端口参数）即可清除故障。",
      '临时绕行（AR / 自适应路由 / 重路由）与物理修复是运维的两个阶段：前者先把 step time 救回来，后者消除根因。验收指标 `val.unhealthyLinks` 在验收压测或结算采样时统计物理链路状态。'
    ],
    objectives: [
      { metric: 'flag.diagScanned', op: '==', target: 1, label: '已完成至少一次诊断扫描（diagScanned）', scope: 'flag' },
      { metric: 'val.unhealthyLinks', op: '==', target: 0, label: '未修复的 down/降速/高 BER 链路数 = 0', unit: '条', scope: 'validation' },
      { metric: 'val.slowestRankRatio', op: '<=', target: 1.25, label: '最慢 rank 步时 / 中位 rank 步时（≤1.25）', scope: 'validation' }
    ],
    validation: { kind: 'fail-slow', label: '慢链路背景下的 AllReduce 同步验收', messageMb: 256, algo: 'ring', durationRealSec: 6 }
  },
  {
    id: "m7-in-network",
    index: 7,
    title: "第七关：让交换机替 GPU 做加法",
    subtitle: "Ring vs NVLS / NVLSTree / IB SHARP：网内聚合如何砍掉一半物理流量",
    difficulty: 3,
    tags: ['IB SHARP', 'NVLS', 'NVLSTree', 'In-Network Collective', 'busbw', 'SM Occupancy'],
    presetId: "cluster-ib-clos",
    presetParams: { nodeCount: 8, gpusPerNode: 8, nicsPerNode: 8, networkSpeedGbps: 400 },
    initialPolicy: {
      fabric: 'ib', sharp: false, nvls: false, collectiveAlgo: 'ring', ncclProto: 'Simple',
      messageMb: 256, gdr: true, smEnabled: true, pxn: true, pxnLevel: 2
    },
    briefing: "本集群每个计算节点都是带 NVSwitch 的 HGX 节点，跨机 IB 交换机是 **SHARP Capable（支持 SHARP）** 的 Quantum 系设备。初始状态策略运行在普通端侧 **Ring AllReduce**：所有加法都在 GPU SM 上算，数据沿环一步一步传，8 个 rank 时每 rank 收发各约 `1.75×S`，端点进出网络合计约 `3.5×S`（渐近 `4S`），SM 还要花大量周期做归约和同步。本关给你 256 MB 的大消息 AllReduce 预算，让你对比端侧算法与在网聚合算法，把线上物理流量和 SM 占用一起压下来。",
    story: "架构评审会上，网络团队申请采购一批支持 SHARP 的新款 IB 交换机，算力团队负责人质疑：“交换机不就是转发包的吗？把加法搬到交换机里，难道能把一根 400G 网线变成 800G？”请你用这台仿真器做一组无可辩驳的对照实验：同一组 GPU、同一个 256 MB AllReduce，先跑 Ring 基线，再开在网归约，把 `wireReductionRatio`、物理 wire 字节和 SM 占用并排展示给评审看。",
    goalsText: [
      "先用默认配置（`collectiveAlgo = ring`、`sharp = false`）点击“运行验收”跑一次 Ring 基线（`collective` 验收，固定 `S = 256 MB`，6 秒；基线通常达不到硬指标，弹出结算框后点 **「返回继续调优」** 即可保留拓扑与参数继续实验），记下基准的 `busbwGBs`、`wireGBs`、`wireReductionRatio` 和 `smOccupancyPct`（Ring 的 `wireReductionRatio` 相对自身为 1）。",
      "在左侧「流量 → NCCL 集合通信」面板把算法 `policy.collectiveAlgo` 选为 **`sharp`**，同时打开左侧「IB SHARP 卸载」开关（**`policy.sharp = true`**） 并确认 **`policy.fabric = \"ib\"`**（SHARP 卸载要求 IB 交换网络，RoCE 交换机没有 IB SHARP）。",
      "也可以对比 `collectiveAlgo` 为 `nvlstree` 或 NVLS 组合：NVLS/NVLSTree 在机内 NVSwitch 域内做 NVLink SHARP，但跨机若是普通 Tree（`nvlstree`）跨机线上字节不会降到全 SHARP 水平。本关跨机验收硬指标是**线上物理字节比 `wireReductionRatio <= 0.6`**（相对同组 Ring 线上字节至少减少 40%），推荐用 **IB SHARP（`sharp`）或机内 NVLS + 跨机 SHARP 组合**达标。",
      "若日志提示 SHARP 缓冲注册与 PXN 冲突再关闭 `policy.pxn`（默认 pxn=true 实测通常也能达标，不必强行关）；保证 `policy.gdr = true`（SHARP 数据进出 NIC 仍走 GPUDirect RDMA 读写 HBM）。",
      '运行验收直到三个硬条件同时满足：`val.wireReductionRatio <= 0.6`、`val.busbwGBs >= 20 GB/s`、`val.smOccupancyPct <= 35%`。同时观察 HUD 上 `busbw` 与 `wireGBs` 的差异。'
    ],
    hints: [
      "提示 1（三个开关位置缺一不可）：想让 `collectiveAlgo = \"sharp\"` 真正生效，在左侧 NCCL 算法卡片里选 `sharp` 还不够——确认下方 **`IB SHARP 卸载` 开关（`policy.sharp`）已打开**、以及 **`fabric` 是否等于 `ib`**。若你切到了 `rocev2`，IB SHARP 会自动不可用；RoCE 上只能单机内 NVLS 或 NVLSTree，跨机 `wireReductionRatio` 可能停在 ~0.65 以上，过不了本关 ≤0.6 的门槛。",
      "提示 2（SHARP 省的是什么）：SHARP 并没有把单根 400G 光纤变粗，而是把“4 份数据在路上分别跑、到 GPU 再加”改成“到第一级支持 SHARP 的交换机里就把 4 份加总成 1 份再往上送，结果再沿树组播分发”。因此每个端点只需上行发一份 S、下行收一份结果 S（合计约 2S），物理共享链路上的重复字节被消掉，线上 `wireGBs` 和 `wireReductionRatio` 应声下降。",
      "提示 3（为什么 busbw 还是 ≥20 GB/s 而且 SM 占用变低）：验收里的 `busbwGBs` 是按集合通信逻辑完成时间归一化（AllReduce 乘 `2(N−1)/N`）算出的等效总线带宽，在大消息全带宽模型下 NDR 400G（50 GB/s 线速）可轻松超过 20 GB/s；而交换机 AN 替你做了加法后，GPU SM 不必反复做多步读写归约，`smOccupancyPct` 会显著低于 Ring 基线（轻松低于 35%）。",
      '提示 4（NVLSTree 为什么常常过不了这一关）：`NVLSTree` = 机内 NVLink SHARP + 跨机普通 Tree。它省掉了机内 NVLink 的字节和 SM，但**跨机那一段网络仍是普通 Tree 逐份传数据**，相对纯 Ring 的跨机物理字节缩减有限（本关提示中典型约 0.65，> 0.6）。本关验收统计的是跨机 fabric 线上的字节缩减比，所以请优先选 `sharp`（IB SHARP），或 `nvls` 配合跨机 SHARP（若引擎的 `nvls` 实现走 CollNet+IB SHARP，也可实测对比）。'
    ],
    referenceSolution: "参考路径：① 先保持 `collectiveAlgo: \"ring\"` 跑一次验收得到 Ring 基线（`wireReductionRatio = 1`，`smOccupancyPct` 较高）。② 调用 `updatePolicy({ fabric: \"ib\", collectiveAlgo: \"sharp\", sharp: true, nvls: true, messageMb: 256, gdr: true, pxn: false })`（`nvls: true` 可同时允许机内 NVSwitch SHARP；`pxn: false` 对应 `NCCL_PXN_DISABLE=1`，避免与 SHARP 网络缓冲注册互斥，即便不注册开启也无副作用）。确认拓扑中 IB Leaf/Spine 设备的 `sharpCapable` 为 true（预设已具备）。③ 验收配置 `validation.kind = \"collective\"`，`messageMb = 256`，不固定 `validation.algo`，由控制器读取当前 `policy.collectiveAlgo`（因此玩家选 `sharp` 就跑 SHARP）。④ 点击“运行验收压测”（durationRealSec=6）。理想聚合树下 `wireReductionRatio ≈ 0.5`（≤0.6 达标），大消息归一化 `busbwGBs` ≥20 GB/s，`smOccupancyPct` 降到 35% 以下（并置 `flag.usedNvlsOrSharp = 1`，该 flag 可作额外里程碑观察但不作为硬条件）。",
    knowledge: [
      "IB SHARP 只在支持 SHARP 的 InfiniBand 交换机上工作（Quantum 系等，配 `sharp_am` Aggregation Manager 与端侧 `libsharp`/CollNet 插件）；RoCE/以太网交换机没有 IB SHARP，但可以在机内 NVSwitch 域用 NVLS（三代 NVSwitch / NVLink4 起）。",
      "`NVLS` 与 `NVLSTree` 的区别在跨机段：`NVLSTree` 是“机内 NVLS + 跨机普通 Tree”，因此 RoCE 也能用但跨机物理流量不归约减半；`NVLS`（配 CollNet/IB SHARP）或纯 `SHARP`（CollNet）能把跨机网内聚合也用起来，端点进出网络合计从约 4S 降到约 2S（`wireReductionRatio ≈ 0.5`）。",
      "SHARP 代际差异：SHARPv2（HDR）同一时刻只支持单个作业在网归约，SHARPv3（NDR）起支持多租户/多作业；SHARPv4 对应 XDR Quantum-X800。不是所有包都会自动被加法——只支持特定集合原语、数据类型与预分配的聚合树组。",
      'NVLS/SHARP 下 `busbw` 会“虚高”甚至超过物理线速，因为它用逻辑完成时间乘归一化因子换算，而实际搬运的物理字节变少了；排查物理链路瓶颈要看 `wireGBs`（或 wire_bps）和链路真实占用。'
    ],
    objectives: [
      { metric: 'val.wireReductionRatio', op: '<=', target: 0.6, label: '线上物理字节相对 Ring 基线比值（≤0.6，即省 ≥40%）', scope: 'validation' },
      { metric: 'val.busbwGBs', op: '>=', target: 20, label: '归一化总线带宽 busbw（≥20 GB/s）', unit: 'GB/s', scope: 'validation' },
      { metric: 'val.smOccupancyPct', op: '<=', target: 35, label: '集合通信 SM 占用率（≤35%）', unit: '%', scope: 'validation' }
    ],
    validation: { kind: 'collective', label: '256MB AllReduce 网内聚合验收（算法随策略选择）', messageMb: 256, durationRealSec: 6 }
  },
  {
    id: "m8-diy-architect",
    index: 8,
    title: "第八关：从零设计 32 卡 AI 后端网",
    subtitle: "预算 360 积分内为 8 台 4-GPU 裸服务器搭建可跑 AllReduce 的骨干",
    difficulty: 3,
    tags: ['拓扑搭建', 'Rail-Clos', '预算优化', 'applyFabric', 'DIY'],
    presetId: "bare-servers",
    presetParams: { nodeCount: 8, gpusPerNode: 4, nicsPerNode: 4, networkSpeedGbps: 400, oversubscription: 1 },
    initialPolicy: { fabric: 'ib', gdr: true, smEnabled: true, routing: 'eecmp', qpPerConn: 4, hashSeedPerTier: true, collectiveAlgo: 'ring', ncclProto: 'Simple' },
    briefing: "你面前只有 8 台裸服务器（每台 4 张 GPU，4 张 NIC 按 `rail = 0, 1, 2, 3` 分轨分布），加起来 **32 块 GPU**，但它们之间目前没有任何外部交换机、也没有任何跨机链路——每块 GPU 出不了机箱。你的预算上限是 **`costBudget = 360` 积分**。参考预算量级：一台 Leaf 约 20 分、一台 Spine 约 30 分、一条 fabric 链路约 2 分（精确成本以左侧面板 `TopologyCapacitySummary.costCredits` 实时计算为准）。请搭出一套 1:1 或合理收敛的骨干，让跨机 AllReduce 跑出达标的 `busbw`，且不超预算、不留故障链。",
    story: "实验室拿到一批拆机裸服务器（8 节点 × 4 卡），财务只批了 360 积分的二手交换机和线缆预算，让你在一周内把它们变成一台能跑 32 卡 AllReduce 的训练小集群。师兄提醒：“别一上来全互联拉 32×31 根线，也别只给 0 号卡接线让剩下 3 张 NIC 看戏。看清每台机器有 4 个 rail 的 NIC——按轨道接还是直接一键生成 Rail-Clos，先算成本再动手。”",
    goalsText: [
      "先在拓扑面板点击任意服务器的 NIC 查看它的 `rail` 属性（0..3）与速率（400 Gb/s），确认机内 PCIe/GPU 链路已就绪；注意左侧面板实时显示的 GPU 总数、交换机数、链路数和 `costCredits`（预算积分）。",
      "最快路线：打开左侧「搭建」面板的骨干生成卡片，模式选择 **`轨道优化 Rail-Clos`**（`rail-clos`）或 `标准 Clos / Fat-tree`，点击按钮 **「在当前服务器上生成 / 重建骨干」**（对应 `applyFabric`），建议参数 `oversubscription: 1`（1:1 非阻塞，若超预算再试 2 或增大 leafRadix 减少交换机台数）和 `speedGbps: 400`，点击应用生成 Leaf/Spine 与连线。",
      "手动路线（理解物理连接）：用添加设备放置 **8 台 `ibLeaf`**（每个 rail 2 台，每台覆盖 4 个节点的同轨 NIC）和 **4 台 `ibSpine`**；用“连接（Connect）”模式把每台服务器的第 `r` 张 NIC（rail r）连到该 rail 对应的 Leaf（每台 Leaf 下挂 4 个节点同轨 NIC = 4 条下行），再把每台 Leaf 连到全部 4 台 Spine（每台 Leaf 4 条上行 = 4 条，**下行:上行 = 4:4 = 1:1**）。",
      "预算核对：上面手动配方交换机成本约 `8×20 + 4×30 = 280` 分；链路共 32 条服务器下行 + 32 条 Leaf–Spine 上行 = 64 条，按每条约 2 分估算约 128 分，总计约 **320 分**（远低于 360 上限）！连完后确认没有误连的 `down`/降速链路，所有外部链路 `up` 且 `health = 1`。",
      '点击“运行验收压测”执行 `collective` AllReduce 验收（6 秒），同时满足硬条件：`val.gpuCount >= 32`、`val.unhealthyLinks == 0`、`val.costCredits <= 360`、`val.busbwGBs >= 18 GB/s`。'
    ],
    hints: [
      "提示 1（最省事的一键配方）：左侧「搭建」面板找到骨干生成卡片，模式下拉选 **`轨道优化 Rail-Clos`**（`rail-clos`），收敛比下拉务必手动选 **`1 : 1`**（面板默认可能是 2:1，2:1 过不了本关收敛比目标）（对应 `oversubscription: 1`），Fabric 链路速率选 **`400 Gb/s`**，点 **「在当前服务器上生成 / 重建骨干」** 按钮（`applyFabric`）。生成后立刻看左侧容量面板的 `costCredits`：若大于 360，撤销（Undo）后把 `oversubscription` 改成 `2`（减少 Spine/上行链路数，400G 下跑 ≥18 GB/s 的 AllReduce 仍绰绰有余）或调大 `leafRadix` 减少 Leaf 台数再生成。",
      "提示 2（手动连线时别漏 NIC）：初始每台 4-GPU 服务器有 **4 张 NIC**，`rail` 分别是 0、1、2、3。如果你把 4 张 NIC 全插到同一台普通交换机，或者只接了 rail 0，跨机带宽和 `crossLeafTrafficRatio` 都会难看。按 rail 分开接 Leaf（第 r 张 NIC 进 Rail-r Leaf）最贴合 NCCL 多通道条带化。",
      "提示 3（预算怎么算最直观）：点左侧面板查看 `costCredits` 明细（`computeTopologyCapacity` 计算）。1 台 Leaf ≈20 分、1 台 Spine ≈30 分、1 条 fabric 链路 ≈2 分。360 分预算非常宽裕——参考解只花约 400 多分。如果超支，优先合并冗余 Leaf 台数、减少 Spine 台数或把 `oversubscription` 从 1 调到 2，**不要乱拔服务器到 Leaf 的下行线导致节点失联**。",
      '提示 4（为什么 `busbwGBs` 不达标）：如果 `gpuCount=32`、`unhealthyLinks=0`、成本也低于 360，唯独验收 `busbwGBs < 18`，通常是：① 只给部分节点接了外部骨干，其他节点跨机不可达；② 外部链路被建成了低速（如误选 100G/PCIe 链路而非 400G IB fabric 链路）；③ IB SM 尚未 sweep 就绪（点一次“SM Sweep”或检查 `smEnabled:true` 下 `ibstat` 是否有 LID）；④ 收敛比被超订得太狠且流量跨轨挤在一根上联。修好连接后重新点“运行验收”更新 `val.*`。'
    ],
    referenceSolution: "一键参考解：确认 `policy.fabric = \"ib\"`、`gdr = true`、`collectiveAlgo = \"ring\"`（或让 validation 跑 Ring），执行 `applyFabric(\"rail-clos\", { oversubscription: 1, speedGbps: 400 })`（若该生成器对 8×4 拓扑计算出的 `costCredits` 超 360，改为 `applyFabric(\"rail-clos\", { oversubscription: 2, speedGbps: 400 })` 或调大 `leafRadix`）。随后执行 `runSmSweep()`（确保 IB LFT 就绪），点击“运行验收”（`validation.kind = \"collective\"`, `algo = \"ring\"`, messageMb=128, durationRealSec=6）。手动等价解（成本最清晰）：建 8 台 ibLeaf（每 rail 2 台，各接 4 台服务器同 rail NIC）+ 4 台 ibSpine，每台 Leaf 4 条下行（到 4 个节点的对应 rail NIC）+ 4 条上行（到 4 台 Spine 各 1 条），总 fabric 链路 64 条，按参考成本约 320 积分，远低于 360；1:1 收敛与 400G 链路下 AllReduce busbw 可轻松超过 18 GB/s。引擎的 `unhealthyLinks` 只统计 `status=down` 或 `health<0.99`/BER 超阈值的异常链路，正常未接外部网的内部 PCIe/NVLink 链路不会被误算。",
    knowledge: [
      "拓扑成本主要来自**交换机台数（ASIC/机箱）与跨层光链路/光模块数**，而不只是服务器内部连线；用收敛比换成本时，下行:上行从 1:1 放宽到 2:1 意味着跨层可用上行减半，省 Spine 的同时降低了跨 Leaf 最坏对分带宽。",
      "Rail-Clos 让每台服务器第 `r` 张 NIC 进同一 rail 的 Leaf：只要 Leaf 覆盖全部或成组节点，同轨跨机流不必跨 Spine；配合 NCCL 多通道把不同 channel 分布到不同 rail，可以并行吃满多路 NIC 带宽。",
      "`val.gpuCount` 只是物理装机 GPU 数，连通性由 `findPath`/`route` 与验收负载共同检验——装机 32 块 GPU 不代表它们在网络里互相可达；搭建后必须用端到端集合通信验收验证真实可达带宽。",
      '工程上先在预算约束内满足无阻塞（或低收敛）和全节点可达，再用 `routing=eecmp` + `qpPerConn` 或合理多通道减少剩余哈希碰撞——比盲目堆 Spine 台数更有效。'
    ],
    objectives: [
      { metric: 'val.gpuCount', op: '>=', target: 32, label: '集群物理 GPU 总数（≥32）', unit: '块', scope: 'live' },
      { metric: 'val.unhealthyLinks', op: '==', target: 0, label: 'down 或亚健康物理链路数 = 0', unit: '条', scope: 'live' },
      { metric: 'val.costCredits', op: '<=', target: 360, label: '骨干搭建预算成本（≤360 积分）', unit: '积分', scope: 'live' },
      { metric: 'val.oversubscriptionWorst', op: '<=', target: 1.25, label: 'Leaf 最坏收敛比（≤1.25，默认 2:1 需切 1:1）', scope: 'live' },
      { metric: 'val.busbwGBs', op: '>=', target: 18, label: '跨机 AllReduce 归一化带宽 busbw（≥18 GB/s）', unit: 'GB/s', scope: 'validation' }
    ],
    costBudget: 360,
    validation: { kind: 'collective', label: '自建骨干上的 32 卡 AllReduce 验收', messageMb: 128, algo: 'ring', durationRealSec: 6 }
  }
];


/** Strip leading Chinese ordinal prefix like 「第一关：」 so UI can render 「第 N 关 · <clean title>」 without duplication. */
export function stripMissionOrdinal(title: string): string {
  return title.replace(/^\s*第\s*[一二三四五六七八九十百0-9]+\s*关\s*[:：]?\s*/, '').trim() || title;
}
