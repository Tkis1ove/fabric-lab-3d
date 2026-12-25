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
  { cmd: 'ib_write_bw --use_cuda=0', desc: 'perftest 参数对照：0 是 GPU 序号（选 0 号卡显存），不带 --use_cuda 才是主机内存缓冲' },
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
    related: ['hw-gpu', 'hw-nic', 'nvlink', 'verbs'],
    blocks: [
      {
        heading: '为什么 AI 集群里同时存在“很多张网”',
        paragraphs: [
          'PyTorch 里一句 `all_reduce` 看起来只有一个集合通信原语，落到硬件却跨越多个物理与逻辑层级：服务器内部的 NVLink/NVSwitch 负责 GPU 间高带宽内存语义互连，PCIe 负责 CPU/DRAM、GPU、NIC、NVMe 之间的通用 I/O 与 DMA，跨服务器的 InfiniBand 或 RoCE 负责把梯度/参数分片送出机箱，存储/前端以太网负责数据加载与 checkpoint，BMC 带外管理网负责开关机、固件与硬件遥测。',
          'Scale-up（纵向扩展）与 Scale-out（横向扩展）不是营销口号，而是延迟、带宽、一致性和故障域的分界线。H100 SXM 单方向 NVLink 端口理论带宽是 450 GB/s（双向合计 900 GB/s），而 400 Gb/s 的 IB/RoCE 网口单方向只有 50 GB/s 线速；GB200 NVL72 把 NVLink 域扩到机架 72 个 GPU，跨出机架进入计算以太网/IB 时仍会遇到约一个数量级的带宽悬崖。把紧耦合的 TP 组拆到不同 NVLink 域，就是把每层多次同步硬推到慢速 Scale-out 上。'
        ],
        figure: 'concept-landscape',
        caption: '图：AI 集群四张网分层地图——机内 NVLink/NVSwitch Scale-up 域、PCIe 主机 I/O 域、跨机 IB/RoCE Scale-out 后端网、存储前端网与顶部独立 BMC 带外管理网的关系。',
      },
      {
        callout: {
          tone: 'cyan',
          title: '特色交互：硬件爆炸拆解（Exploded View，快捷键 X）',
          text: '在 3D 场景里单击任意硬件（GPU、CPU、网卡、PCIe Switch、NVSwitch、交换机、存储、SM 均可），点击右侧检查器顶部的「爆炸拆解此硬件」或直接按键盘 **X**：设备会按真实物理部件分层悬浮拉开。你可以直接点击 3D 中拆开的零件层、旁边的层级标签或右侧部件列表——每一层都有专属的结构与机理说明，还能一键跳到百科对应段落高亮精读；拖动「展开度」滑块可半拆解观察层级关系，再按 X 平滑合拢复原。',
        },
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
    id: 'hw-gpu',
    category: '硬件图鉴',
    title: 'GPU（SXM 模组与 PCIe 卡）',
    subtitle: 'HBM 带宽墙、Tensor Core、NVLink 内存语义与 PCIe DMA 的两条硬件路线',
    tags: ['GPU', 'HBM', '显存', 'SXM', 'PCIe 显卡', 'NVLink', '风扇'],
    related: ['nvlink', 'pcie-perf', 'hw-nvswitch', 'hw-pcie-switch', 'nccl'],
    blocks: [
      {
        heading: '速览：定位与典型参考量级',
        specs: [
          {
            label: '核心算力',
            value: 'SM + Tensor Core',
            hint: '矩阵乘主力在 Tensor Core，SIMT 核做通用并行',
          },
          {
            label: '显存带宽',
            value: '~3.35 TB/s 级',
            hint: 'H100 SXM HBM3 典型参考值，PCIe 版更低',
          },
          {
            label: 'Scale-up 口',
            value: '900 GB/s 双向',
            hint: 'H100 SXM NVLink4 双向合计参考值',
          },
          {
            label: '通用 I/O 口',
            value: '63 GB/s 单向',
            hint: 'PCIe Gen5 x16 128b/130b 编码后上界量级',
          },
        ],
        paragraphs: [
          '以上速率为数据中心旗舰 GPU 的公开典型参考量级（十进制，1 GB/s = 10⁹ B/s），用于建立「NVLink 比 PCIe 快一个量级、HBM 又比 NVLink 快数倍」的数量级直觉；具体机型（SXM vs PCIe、A100/H100/B200 等）与游戏内实际仿真能力，一律以设备检查器里的 PCIe Gen / NVLink Gen 与链路 `speedGbps` 参数为准。',
        ],
      },
      {
        figure: 'hw-gpu',
        caption: '图：SXM 裸封装模组（中央 GPU Die + 6 颗 HBM + 加强框 + 青色 NVLink 灯）与 PCIe 插卡（散热罩、双风扇热管、挡板与金手指）结构对照。',
        paragraphs: [
          '在游戏 3D 场景里，GPU 有两种一眼可辨的形体。服务器形态为 SXM（或 NVL72 的 tray 托盘）时，机箱内左右排布的是裸封装模组：深绿/金属基板中央是黑色方形 GPU Die，上下各 3 颗银色小方块是 HBM 显存堆栈，外圈有金属加强框，两侧青色小灯代表 NVLink 链路。服务器为 PCIe 形态时，看到的则是竖插的长条 PCIe 插卡：金属散热外罩、双风扇与铝鳍片/铜热管，尾部有挡板接口，底部插槽处是金手指。',
          '对照右侧插画记住一个关键辨识点：HGX 机型里 GPU 之间那片深青色的狭长交换卡是 NVSwitch，不是 GPU；GPU 本身不会直接长出网线口，跨机通信必须经过 PCIe 找到 HCA/网卡。点击 GPU 后右侧「检查」Tab 顶部会显示 `HBM xx GB · PCIe Genx · NVLink Geny` 的型号摘要。',
        ],
      },
      {
        heading: '1. 内部结构与关键部件',
        bullets: [
          '`GPU Die`（流处理器集群）：Die 上密布 SM（Streaming Multiprocessor），SM 内的 CUDA Core 负责通用浮点/整数运算，Tensor Core 专做矩阵乘加（HMMA/MMA），共享 L2 Cache 与 HBM 控制器承担数据供给。它决定了峰值 FLOPS 与 kernel 并发度：当算力远超数据供给速度时（如小 batch GEMM 或通信 kernel），瓶颈不在 Die 算力而在显存或互联带宽。',
          '`HBM3 / HBM3e 显存堆栈`：6 颗银色堆栈通过硅中介层（CoWoS 等 2.5D 封装）以超宽位宽（H100 SXM 总线宽 5120-bit）贴近 Die，换来 TB/s 级带宽（H100 SXM HBM3 参考约 3.35 TB/s，HBM3e 版更高）。显存容量（如 80 GB / 141 GB 参考档）决定「权重 + KV Cache + 激活」能否驻留：容量不够就得靠 TP/FSDP 切分到多卡，从而把压力推给 NVLink 或跨机网络。游戏内 `HBM 利用率` 反映显存子系统繁忙程度，不等于显存已用容量。',
          '`SXM 基板接口 vs PCIe 金手指`：SXM 模组通过底板高密板对板连接器把供电与多组 NVLink 高速差分对引出，直连机内 NVSwitch，因此能获得满血 NVLink 域带宽（H100 SXM 18 条 NVLink4 双向约 900 GB/s、单向约 450 GB/s）；PCIe 插卡形态靠金手指插在 PCIe 插槽上，供电受插槽与辅助供电线限制、散热受双风扇风冷上限约束，H100 PCIe 版的 NVLink 桥带宽参考仅约 600 GB/s 双向（且通常仅支持有限卡间桥接），主力机内通信常退回 PCIe。',
          '`NVLink 内存语义 vs PCIe DMA 语义`：NVLink 让 GPU 线程可以像访问本地显存一样用 load/store/atomic 指令直接读写对端 GPU 显存（需先经 UVA `cudaDeviceEnablePeerAccess`、CUDA IPC 或 VMM `cuMemMap` 建立地址映射），硬件按地址把请求路由到对端 HBM；PCIe 则由 DMA 引擎发出 MRd（Memory Read）/ MWr（Memory Write）TLP，以 BDF 标识请求方、以 BAR1 窗口地址寻址目标显存。两者都能搬显存数据，但指令路径、地址映射、包格式与流控信用体系完全不同。',
          '`IOMMU / ATS 在 DMA 路径上的位置`：当 GPU 或第三方设备（如 HCA）跨 PCIe 做 P2P DMA 访问 BAR1 时，TLP 携带的是总线地址（IOVA/PCI 总线地址）。若 IOMMU 处于严格翻译模式，地址要经过 IOMMU 页表转换（配合 IOTLB 缓存）；设备支持 ATS（Address Translation Services）时可先向 IOMMU 请求翻译并缓存在设备端 ATC 中，后续发出带 `AT=Translated` 标记的 TLP，避免每个包都卡在集中查表。这也是 GDR 对 `iommu=pt`（1:1 透传）或关闭翻译有强依赖、虚拟机里又必须配合 ATS 的原因。',
          '`游戏内的 SM 占用与 HBM 利用率指标`：右侧检查器选中 GPU 时可见 `SM 占用 / HBM 利用率`（对应 `smBusyPct` / `hbmUtilPct`）。在传统 NCCL kernel 模式下，通信本身是一段跑在 GPU SM 上的 CUDA kernel，线程执行 load/store、加法归约与轮询 flag，会占用 SM 与 HBM 带宽——消息越小或协议 flag 越重（如 LL），单位字节吃掉的 SM 越多；大消息 Simple 协议与部分 Copy Engine（CE）路径则把 SM 占用压得更低，让计算 kernel 少受干扰。',
        ],
      },
      {
        heading: '2. 数据面与控制面：数据如何流过它',
        paragraphs: [
          '以一次跨机 GPUDirect RDMA Write 为例，看数据如何从这块 GPU 出发：发送端 GPU 的 SM（或 NCCL 通信线程）先把梯度分片写进本机 HBM 的发送缓冲区并更新同步标志 → 本地 HCA 发起 PCIe Non-Posted 请求 `MRd` 经 PCIe Switch（若 PIX/PXB 直达则不碰 CPU DRAM） → GPU 的 PCIe 控制器从 HBM 取出数据，按 `MPS` 切成多个 `CplD` 返回给 HCA → HCA 完成协议封装后经 OSFP 光模块送进 IB/RoCE 网络 → 对端 HCA 收包后向对端 GPU 的 BAR1 发出 Posted `MWr` → 对端 GPU 把数据写入目标 HBM 地址。在这条链路上，GPU 侧「数据面每包都做的高速硬件动作」是 PCIe 控制器响应 MRd / 接收 MWr 以及 HBM 读写；若两端 GPU 都在同一个 NVLink 域内，则把 PCIe 段换成「GPU 线程发出 NVLink load/store 请求 → NVSwitch crossbar 交换 → 对端 HBM 响应」，完全绕开 PCIe 树。',
          '与数据面相对的是慢速但决定性的「控制面建表与映射」：开机时 BIOS/OS 枚举 PCIe、给 GPU 分配 BDF 与 BAR1 窗口、训练链路速率宽度（LnkSta）；IOMMU 驱动配置 IOVA 映射与 ATS；CUDA 运行时在首次 P2P 前建立对端显存地址映射（UVA peer access / IPC handle）；HCA 侧执行 `ibv_reg_mr` 锁定内存页并写 MTT 页表、把 QP 推进到 RTS；NCCL 在建通信子时探测 `NV#` / `PIX` / `PXB` / `SYS` 距离决定拓扑环。一旦这些控制面动作完成，稳态传输的 payload 流动不再需要 CPU 逐包插手——但若 ACS 重定向或 IOMMU 翻译把 P2P 挡回 Root Complex，数据面路径就会在运行期被改写，吞吐立刻跳水。',
        ],
      },
      {
        heading: '3. 在游戏里如何观察与动手实验',
        bullets: [
          '外观与机内布局对照：点顶栏「预设」打开「拓扑预设与参数化生成器」，分别选「HGX H100 单机解剖」与「PCIe 双路迷宫」点「载入此预设到沙盒」。选中任意 GPU 按 `F` 聚焦，点右侧「检查」Tab 的「进入机箱解剖」；再打开顶栏「图层」，切换关闭/开启「机箱顶盖」（提示即「隐藏顶盖可看清服务器内部 PCIe/NVSwitch」）与「机内组件」，对比裸封装 6 颗银色 HBM 模组与带双风扇/金手指的 PCIe 卡。',
          'NVLink 掩盖效应实验：在 SXM 拓扑左侧「流量」Tab 点「本机 P2P 测试」，再按反引号键（Esc 键下方）打开终端依次执行 `nvidia-smi topo -m` 与 `nvidia-smi topo -mp`。观察 `-m` 里显示的 `NV#`（NVLink 优先路径）在 `-mp`（纯 PCIe 视角）下变成什么代号；点选一条飞行数据块并点右侧「协议栈」里的「镜头跟随此数据块」，看它走的是青色 NVLink 光路还是琥珀色 PCIe。',
          'P2P 门禁三件套（IOMMU / ACS / RC）实操：用 PCIe 多卡拓扑在「流量」→「高级机内门禁（IOMMU / ACS / VM）」里先把 `ACS P2P Request Redirect` 打开并观察「本机 P2P 测试」路径从直转变绕；再切换 `IOMMU 模式` 为 `translated`（对比打开「NIC ATS 地址翻译缓存」前后的差别）和 `pt`。终端同步跑 `set acs on` / `set acs off` 与 `lspci -vvv`，看 `ACSCtl` 的 `ReqRedir` 与 `LnkSta`。',
          'SM 占用与协议档位 A/B：左侧「流量」→「NCCL 集合通信」保持算法 `Ring` 与消息 `64M`，分别切 `NCCL 协议档位` 为 `LL`、`LL128`、`Simple` 各点一次「启动集合通信」，记录下方 `SM 占用` 与选中 GPU 检查器的 `SM 占用 / HBM 利用率`；随后在有 NVSwitch 的拓扑勾选「NVLS 硬件卸载」、算法选 `NVLS` 再测，对比 `busbw` 与「线速 wire」的分离。',
          '显存驻留与 HBM 路径压测：终端先跑 `ib_write_bw --use_cuda=0`（指定 CUDA 0 号 GPU 显存作为缓冲；注意 `0` 是设备序号不是布尔 false），再跑不带 `--use_cuda` 的 `ib_write_bw`（使用主机 DRAM 缓冲），以及沙盒专用对照 `ib_write_bw --use_cuda=0 --no-gdr`（强制模拟回退主机内存 bounce）。配合底部「有效 Goodput」与事件流提示观察三次结果差异，测完点「停止全部流量」或按 `Space` 暂停观察定格拓扑。',
        ],
      },
      {
        callout: {
          tone: 'amber',
          title: '误区：GPU 之间有 NVLink 或写着「P2P OK」，就等于通信一定不碰 CPU 内存',
          text: '错在把「硬件能力矩阵」当成「实际数据面路径」。`nvidia-smi topo -p2p r/w` 只回答能力层面是否支持 P2P，ACS `ReqRedir` 重定向、跨 Root Complex 路由限制、IOMMU `translated` 模式未开 ATS、以及 NCCL/应用自身的 SHM 回退策略，都可能让真实 payload 改走主机 DRAM staging。同样，SXM 模组侧面的青色灯或 HBM 高利用率也不等于跨机网络没有瓶颈——跨机出口带宽往往只有机内 NVLink 的十分之一左右。',
        },
        bullets: [
          '常见误判 ①：只看 `nvidia-smi topo -m` 里的 `NV#` 就以为 GDR 跨机也走 NVLink——出了本机 NVLink 域，跨机流量仍必须落到 PCIe 上的 HCA。',
          '常见误判 ②：把 HBM「容量占满」与「带宽打满」混为一谈——权重常驻显存会让占用率很高，但通信时真正决定快慢的是 HBM 带宽与 NVLink/PCIe 供给速率。',
          '常见误判 ③：把 PCIe Gen5 x16 的「128 GB/s」当单向——128 GB/s 是双向合计宣传口径，单向编码后上界约 63 GB/s，再扣 TLP 头与 MPS 切片后更低。',
        ],
      },
    ],
    sources: [
      {
        label: 'NVIDIA NVLink 官方规格页',
        url: 'https://www.nvidia.com/en-us/data-center/nvlink/',
        note: '查看 NVLink4/5 各代链路数与单双向带宽口径',
      },
      {
        label: 'NVIDIA 官方文档门户（CUDA / HGX / Hopper 架构文档入口）',
        url: 'https://docs.nvidia.com/',
        note: '检索关键词：CUDA Programming Guide Multi-GPU Systems、H100 Tensor Core GPU、HBM3、ATS',
      },
      {
        label: 'PCI-SIG 官方规范入口',
        url: 'https://pcisig.com/specifications',
        note: 'PCI Express Base Specification：BAR、TLP、ATS 与 IOMMU 相关定义',
      },
    ],
  },
  {
    id: 'hw-cpu',
    category: '硬件图鉴',
    title: 'CPU、NUMA 与内存子系统',
    subtitle: 'LGA 插槽、DDR5 通道、Root Complex、UPI 跨路互联与 IOMMU 门禁',
    tags: ['CPU', 'NUMA', '内存', 'DDR5', 'Root Complex', 'UPI', 'IOMMU'],
    related: ['pcie-arch', 'pcie-perf', 'hw-pcie-switch', 'hw-storage'],
    blocks: [
      {
        heading: '速览：定位与典型参考量级',
        specs: [
          {
            label: '核心角色',
            value: 'PCIe Root Complex',
            hint: '服务器 PCIe 树的根，兼管内存与系统调度',
          },
          {
            label: '内存通道',
            value: '8 通道 DDR5 级',
            hint: '双路平台每路 8 通道参考量级（以机型为准）',
          },
          {
            label: '跨路互联',
            value: 'UPI / xGMI（SMP）',
            hint: 'Socket 间缓存一致性与远端访存通道',
          },
          {
            label: '跨 NUMA 代号',
            value: 'SYS（慢路径）',
            hint: 'nvidia-smi topo 跨 socket 标记',
          },
        ],
        paragraphs: [
          '在 AI 训练服务器里，CPU 最重要的职责不是「帮 GPU 算矩阵」（CPU 算力相对 GPU 微不足道），而是充当 PCIe 树的根（Root Complex）、管理内存映射与 IOMMU 地址翻译、发起配置与门铃 MMIO，并通过 UPI/xGMI 把两颗 CPU Socket 缝合成一个双路 NUMA 系统。通道数与互联规格为服务器典型参考量级，游戏内数值以链路与策略参数为准。',
        ],
      },
      {
        figure: 'hw-cpu',
        caption: '图：LGA 插槽与金属 IHS 顶盖、四角锁扣机构，以及左右两侧各 4 条竖立的 DDR5 DIMM 内存插槽与下方 PCIe Root Port 引出示意。',
        paragraphs: [
          '把顶栏「图层」里的「机箱顶盖」关掉后，在每块服务器主板上最显眼的金属方块就是 CPU：方形金属顶盖（IHS，Integrated Heat Spreader）压在 LGA 插槽内，四周能看到插槽边框与锁扣压杆；它的左右两侧各排着 4 条竖立的细长条，那就是 DDR5 内存条（DIMM）。双路服务器里通常有上下/左右两组这样的「CPU + 8 内存条」组合，各自就是一个 NUMA 节点。',
          '连接两颗 CPU 之间、标为浅蓝色（`SEM.smp = #7dd3fc`）的粗链路就是 SMP 互联（UPI / xGMI），它不是 PCIe 总线！而从 CPU 向下连到 PCIe Switch、NIC 或直连 GPU 的琥珀色线路，才是从 Root Complex 发出的 PCIe 链路。点选 CPU 后右侧「检查」Tab 顶部的标签会写明 `NUMA 0` 或 `NUMA 1` 以及型号。',
        ],
      },
      {
        heading: '1. 内部结构与关键部件',
        bullets: [
          '`CPU Core、缓存层级与内存控制器`：Core 内嵌 L1/L2 私有缓存，多核共享大容量 LLC（L3 Cache）并通过片内 Mesh/Ring 总线连接内存控制器（IMC）。内存控制器决定该 Socket 能插多少通道、支持什么 DDR5 速率；CPU 访问「挂在本地 IMC 上的内存」是 NUMA local 访问，延迟最低；访问挂在另一颗 CPU 上的内存则要走跨 Socket 互联，延迟与带宽都要打折扣。',
          '`LGA 封装与 IHS 金属顶盖`：LGA（Land Grid Array）指 CPU 底部是平整金属触点阵列、针脚在主板插槽内（与早期 PGA 针脚在 CPU 上相反）；安装时锁扣杆压紧插槽扣具，使上千个触点与主板焊盘可靠接触。IHS 是焊接或涂在 Die 上方的镀镍铜盖，作用是把点热源热量摊平传给散热器并保护脆弱硅片——IHS 本身不参与电气功能，但接触不良会导致过热降频，间接拖慢 CPU proxy 处理 doorbell/CQ 的速度。',
          '`DDR5 DIMM 通道与带宽账`：图中左右各 4 条竖立的内存条对应多通道内存控制器（典型双路服务器每路 8 通道参考量级，每通道 64-bit 数据位宽，DDR5 条内还拆成两个 32-bit 子通道提升并发效率）。理论内存带宽 ≈ `通道数 × 每通道位宽 / 8 × 有效传输速率`：通道插不满（例如 8 通道只插 2 条）会让主机内存带宽直接腰斩，NCCL Host Staging、Pinned Memory DMA 与存储读写都会因此受害。内存条属于易失性 DRAM，断电即失，且设备 DMA 访问它必须使用锁页（Pinned）物理页。',
          '`PCIe Root Complex（RC）与 Root Port（RP）`：RC 是 CPU 内部连接内存控制器与 PCIe 子系统的硬件枢纽，每个 Root Port 在软件眼里表现为一个 PCI-to-PCI Host Bridge，其下构成一个独立的 PCIe 层级域（Hierarchy Domain）。同一 PCIe Switch 下的 P2P 最理想（PIX，不经过 RC）；但若 P2P 流量走到 Root Port（跨 RP 或同 RP 回折），规范并不保证 RC 一定支持转发——这取决于 CPU/芯片组实现（游戏内对应「Root Complex 支持 P2P」开关 `rcP2pSupported`）。',
          '`UPI / xGMI 跨 Socket 互联与 NUMA`：两颗 CPU 之间通过 UPI（Intel Ultra Path Interconnect，早期为 QPI）或 xGMI / Infinity Fabric（AMD）相连，维护跨 Socket 的缓存一致性并承载远端内存/远端 PCIe 访问。在游戏拓扑里这条链路介质是 `smp`（只允许 CPU↔CPU 连接）。一旦 GPU0（NUMA 0）要和挂在 CPU1 下的 NIC1 做 DMA，流量就得穿越 UPI/xGMI，对应 `nvidia-smi topo -m` 里的 `SYS` 标记：不仅延迟显著增加，还会和其他跨 socket 内存流量争抢 UPI 带宽。',
          '`IOMMU 三档模式与 Pinned Memory`：IOMMU（Intel VT-d / AMD-Vi）位于 RC/Host Bridge 数据通路上，把设备发出的 DMA 总线地址（IOVA）翻译为物理地址（PA）并做权限隔离。`off` 表示关闭 IOMMU，设备直接用物理地址寻址；`pt`（Passthrough）让 IOMMU 硬件处于 1:1 恒等映射透传，几乎无额外查表开销；`translated` 则启用真正的多级页表翻译，DMA 需查 IOTLB/页表，TLB miss 时延迟陡增，且在裸金属非 1:1 映射下常直接阻断 PCIe P2P / GDR（虚拟机 VFIO 直通场景则靠 ATS 缓解）。Pinned Memory（锁页内存）是操作系统承诺「绝不换出到磁盘」的物理内存页，HCA/GPU DMA 前必须注册锁定，否则 DMA 中途页面被换走就会造成数据损坏。',
        ],
      },
      {
        heading: '2. 数据面与控制面：数据如何流过它',
        paragraphs: [
          '沿着两条路径看 CPU/NUMA 如何左右性能。路径 A（理想的本机 PCIe P2P）：`GPU0 → PCIe Switch → NIC0`，数据面只经过 Switch 内部 crossbar，Root Complex 完全不碰 payload，CPU Core 只需事先把 QP 建好并写一次 doorbell。路径 B（跨 NUMA 或 GDR 被禁时的 staging）：`GPU0 → PCIe Switch → RC0 →（跨 UPI/xGMI SMP 链路）→ RC1 / DRAM1 → 再经 PCIe 读出 → NIC1`——同一份 payload 在主机内存里被反复读写，消耗 DDR5 带宽并占用 UPI 链路；若使用的是远端 NUMA 内存页，内存控制器还要跨 socket 转发一致性请求。在这条慢路径里，数据面每包/每块都要做的硬件动作变成了 RC 的地址译码、跨 UPI 的一致性包封装与 DDR 控制器调度，而不是单纯的线速转发。',
          '控制面在 CPU 上干得最多、也最「隐形」：BIOS 在开机枚举 PCIe 树、给每个 Root Port / Bridge 写入 Bus Number、分配 BAR 地址窗口并设置 `MPS`；OS 决定内存页的 NUMA 分配策略（first-touch 优先落本地 DRAM）并建立 IOMMU 页表；RDMA 驱动通过内核命令通道创建 QP/CQ、注册 MR 并把页表写入 HCA 的 MTT；NCCL 的 CPU proxy 线程负责向 HCA 写 WQE、敲 doorbell、poll CQ 与同步通知。这些动作都发生在毫秒到微秒级，但只要某一步把内存页分配到了错误的 NUMA 节点、或把 IOMMU 配成非 1:1 翻译，数据面就会被永久推向慢速硬件路径。',
        ],
      },
      {
        heading: '3. 在游戏里如何观察与动手实验',
        bullets: [
          '双路 NUMA 与内存条观察：顶栏「预设」载入「PCIe 双路迷宫」，在顶栏「图层」关闭「机箱顶盖」、开启「设备标签」；点选两颗 CPU 分别看「检查」Tab 上的 `NUMA 0` / `NUMA 1` 标签，再点两颗 CPU 之间标 `smp` 的浅蓝链路，看右侧的 `标称速率 × health` 与双向利用率。',
          '`nvidia-smi topo` 里的 SYS 现形记：在同一双路机内找到分属两颗 CPU 的两块 GPU，左侧「流量」→「点对点压测 / 报文发送」选好这对 SRC/DST 点「RDMA Write 压测」。终端执行 `nvidia-smi topo -m` 与 `nvidia-smi topo -mp`，找到这对 GPU 交叉格中的 `SYS`；再打开右侧「协议栈」→「手动组包实验台」选「PCIe TLP 对比」对照 TLP 结构。',
          'Root Complex P2P 门禁开关：选中「高级机内门禁」里的 `Root Complex 支持 P2P`（`rcP2pSupported`），在关闭与开启两种状态下各发起一次跨 Root Port 的本机 P2P 测试（可点「检查」Tab 底部的 `本机 P2P 测试` 或选好端点后点「RDMA Write 压测」），观察事件流里路径解释从直转/回折变为 `Host DRAM 中转（staging/SHM）` 的提示。',
          'IOMMU 三档 × ATS 联动实验：终端依次执行 `set iommu off`、`set iommu pt`、`set iommu translated`（或在「流量」→「高级机内门禁」下拉切换 `IOMMU 模式`），每改一次重跑一次「跨机 GDR 测试」。在 `translated` 下先不开再打开「NIC ATS 地址翻译缓存」对比 GDR 恢复情况，并用 `set acs on` / `set acs off` 观察上层门禁叠加时的路径变化。',
          'NUMA 标签与 CPU 故障注入：选中一颗 CPU，在右侧「检查」Tab 底部「故障注入实验室」点「禁用该设备」，观察挂在它下面的 PCIe 子树/链路报错与流量中断（或点「下联/上联降速 50%」看带宽折减）；实验后点「恢复启用设备」并在键盘按 `Ctrl+Z` 撤销此前的误改策略、`Ctrl+Y` 重做。',
        ],
      },
      {
        callout: {
          tone: 'red',
          title: '误区：「开了 IOMMU 就等于开了虚拟化」或「同一台服务器内就算同一个 NUMA」',
          text: 'IOMMU 只是内存地址翻译与 DMA 隔离硬件，裸金属上也会开启它；「虚拟机 VFIO 直通」（`policy.virtualMachine`）是另一层运行模式——VM 内的 GPA（客户机物理地址）还要经 IOMMU 二级页表翻译成宿主机 PA。另一个高频错误是看到两台 GPU 在同一个机箱里就默认它们同 NUMA：双路主板有两套独立 RC 与 DDR 控制器，跨 Socket 访问要走 UPI/xGMI（`SYS`），IOMMU `translated` 与非 1:1 映射在裸金属下还可能让本来直连的 P2P 直接失效。',
        },
        bullets: [
          '常见误判 ①：把 `off`（关 IOMMU）当成生产环境通用解——虚拟机多租户场景关闭 IOMMU 会破坏内存隔离安全，正确姿势是 VFIO 开启 IOMMU 并配合 NIC ATS。',
          '常见误判 ②：以为 Pinned Memory 只是「把内存锁住不让别人用」——它的核心是锁定物理页不被 OS 换页/迁移，使设备 DMA 的物理地址在传输期间恒定有效。',
          '常见误判 ③：看到 CPU 利用率高就以为网络慢是 CPU 算力不够——RDMA kernel bypass 下 CPU 只处理少量 proxy/控制任务，高占用常来自 TCP Socket 对照流的拷贝与中断，或轮询线程忙等。',
        ],
      },
    ],
    sources: [
      {
        label: 'Linux 内核官方文档门户',
        url: 'https://www.kernel.org/doc/html/latest/',
        note: '检索关键词：DMA API、IOMMU、VFIO、pci p2pdma、NUMA memory policy',
      },
      {
        label: 'PCI-SIG 官方规范入口',
        url: 'https://pcisig.com/specifications',
        note: 'PCI Express Base Specification：Root Complex、Hierarchy Domain 与 ACS',
      },
      {
        label: 'NVIDIA GPUDirect RDMA 官方文档',
        url: 'https://docs.nvidia.com/gpudirect/',
        note: '查找 GPUDirect RDMA 文档：IOMMU passthrough（iommu=pt）要求与 NUMA 亲和性建议',
      },
    ],
  },
  {
    id: 'hw-pcie-switch',
    category: '硬件图鉴',
    title: 'PCIe Switch（PCIe 交换芯片）',
    subtitle: 'USP/DSP 虚拟桥、TLP 路由、PIX/PXB 与 ACS ReqRedir 重定向陷阱',
    tags: ['PCIe Switch', '交换芯片', 'USP', 'DSP', 'ACS', 'PIX', 'MPS'],
    related: ['pcie-arch', 'pcie-perf', 'hw-cpu', 'hw-gpu', 'ops'],
    blocks: [
      {
        heading: '速览：定位与典型参考量级',
        specs: [
          {
            label: '桥接结构',
            value: '1 USP + N DSP',
            hint: '每个端口在配置空间表现为 Type 1 虚拟桥',
          },
          {
            label: '最佳 P2P',
            value: 'PIX 同片直转',
            hint: '只跨一台 Switch，不走上联口与 Root Port',
          },
          {
            label: '重定向杀手',
            value: 'ACS ReqRedir',
            hint: '开启后同 Switch P2P 被强推回 RC',
          },
          {
            label: '载荷参考上界',
            value: '~57.6 GB/s 载荷',
            hint: 'MPS=256B 无 ECRC 参考载荷上界，非裸线速',
          },
        ],
        paragraphs: [
          'PCIe Switch 扩展了单颗 CPU Root Port 能连接的 GPU/NVMe/NIC 数量，并让挂在它下面的端点有机会在本地完成 P2P 而不惊动主机内存。载荷上界按 Gen5 x16（编码效率 128/130）在 MPS=256B 下估算约 `256/(16+256+8) ≈ 91.43%`，再乘 63.02 GB/s 得约 57.6 GB/s；实际仿真速率以链路 `mpsBytes` 与 `pcieGen` 为准。',
        ],
      },
      {
        figure: 'hw-pcie-switch',
        caption: '图：PCIe Switch 子卡与中央交换 ASIC（镍色封装盖），四周琥珀色差分对扇出走线连接 USP 上联口与各 DSP 下游插槽（GPU / HCA / NVMe）。',
        paragraphs: [
          '在 3D 机箱内部，PCIe Switch 常呈现为绿色 PCB 子卡或板载交换芯片模组：中央有一颗镍色方形金属封装盖（下面压着交换 ASIC），四周是四向铜色扇出的高速差分走线，点缀琥珀色细节，附近能看到连向 GPU、NIC 的琥珀色 PCIe 线缆。它不像 NVSwitch 那样接 NVLink，也不像 CPU 那样带着 8 条内存条——它的「触角」全是 PCIe 差分对。',
          '点选一台 PCIe Switch 后，右侧「检查」Tab 的角色说明会直接写着 `PCIe Switch（逻辑上 1 个 USP + 多个虚拟 PCI-to-PCI 桥 DSP）`。你可以把光标移到它周围的「端口与连接」列表：朝 CPU/Root Complex 方向的那条是 USP 上联，其余朝 GPU/HCA/NVMe 的链路挂在它的 DSP 下。',
        ],
      },
      {
        heading: '1. 内部结构与关键部件',
        bullets: [
          '`Upstream Port（USP）与 Downstream Port（DSP）`：USP 朝向 Root Complex（上游），一台普通 Switch 有 1 个 USP；DSP 朝向 Endpoint（如 GPU、NIC、NVMe）或下一级 Switch，可以有十几个到几十个。配置软件枚举时看到的不是「一个交换芯片设备」，而是 `1 个 USP 桥 + 每个 DSP 一个 Type 1 PCI-to-PCI Bridge`——所以 `lspci -tv` 里会看到一串嵌套的桥方括号，每个桥有自己的 Bus/Device 编号与窗口寄存器。',
          '`内部 Crossbar 与端口转发队列`：Switch ASIC 内部是端口间交叉开关（Crossbar）加输入/输出缓冲队列。当 GPU0 向 GPU1 发 TLP 时，入端口按 TLP 类型与目的查内部路由表，直接把包转发到目的 DSP，**不需要先送到 USP 再回来**；但如果 4 个 DSP 同时向同一个目的 DSP 发送，出口带宽收敛会让内部队列积压。Switch 只做转发，不能把一个大 TLP 拆小（拆包只可能由源 Requester 按 MPS 或 RC 跨域转发时执行）。',
          '`Bus 号与两种 TLP 路由方式`：PCIe 路由分两套逻辑——**地址路由（Address Routing）**用于 Memory Read/Write TLP，每个桥配置空间里有 `Memory Base / Memory Limit` 窗口寄存器，入站 TLP 地址落在本桥下某 DSP 的窗口内就往该 DSP 转（CPU/其他设备访问 GPU BAR1 就靠这个）；**ID 路由（ID Routing）**用于 Configuration TLP 和 Completion（Cpl/CplD），按目的 `Bus:Device.Function`（BDF）比对桥的 `Secondary / Subordinate Bus Number` 区间决定转发方向——所以 NIC 读 GPU 后，GPU 回的 CplD 是凭 Requester ID（NIC 的 BDF）沿 ID 路由回到 NIC 的。',
          '`PIX / PXB / PHB：三种 PCIe 拓扑距离`：同为「没走 NVLink」，距离差一级性能差一截。**PIX** 表示两端只跨 1 台 PCIe Switch，不经 USP 上联与 Root Port，是最理想的 PCIe P2P；**PXB** 表示跨多台 PCIe Switch 但没跨 Host Bridge（同一 Root Complex 层级域内），可能走上联链路带宽；**PHB** 表示路径穿过 PCIe Host Bridge（Root Port 一侧），是否支持跨桥 P2P 取决于 RC 实现。下面用一条从本机 NIC 到本机 GPU 的 TLP 旅程对比这几种走法。',
          '`ACS 与 ACSCtl 各位的区别（排障头号大坑）`：Access Control Services（ACS）是一组端口能力/控制位。**SrcValid（Source Validation，bit0）只是校验上游发来的 TLP 源 Bus 号是否合法**，**ReqRedir（P2P Request Redirect，bit2）才是把下游口收到的 P2P 请求强制重定向回上游 RC** 的开关（另有 `CmpltRedir` bit3 重定向完成包）。当 `ReqRedir+` 生效时，原本 PIX 直转的 `GPU0 → NIC0` 被硬件强制推上 USP 到 Root Complex「转一圈再回来」（U 形绕路），直接吞掉 Root Port 带宽并把延迟翻倍。虚拟化平台开 ACS 是为了安全隔离，但在裸金属训练机上乱开就会误伤 P2P。',
          '`MPS / MRRS 决定包切多碎`：`MPS`（Max Payload Size，`DevCtl: MaxPayload`）限制带数据 TLP（如 MWr、CplD）单包最大 payload；`MRRS`（Max Read Request Size，`MaxReadReq`）限制 NIC/GPU 单个 MRd 一次请求多少字节（MPS 并不限制 MRd 长度）。MPS 只有 128B 时，同样搬 1 MB 数据要发 8192 个带数据 TLP 而不是 256B 下的 4096 个，头开销占比从约 8.6% 涨到 13.5%，有效带宽显著缩水。查配置要看 `DevCtl` 实际生效值，不能只看 `DevCap` 能力值。',
        ],
      },
      {
        heading: '2. 数据面与控制面：数据如何流过它',
        paragraphs: [
          '跟一条本机 NIC 从 GPU 搬数据的旅程走一遍：NIC 要做 RDMA Write，其 DMA 引擎生成一条 Memory Read TLP（`MRd`，Length 按 MRRS 切片，payload=0），从连接 NIC 的 DSP 进入 PCIe Switch → Switch 入端口做 ACS 检查（若无 `ReqRedir`）→ 按 GPU BAR1 地址窗口把 MRd 从连着 GPU 的 DSP 送出 → GPU 收到 MRd，从 HBM 读数据并按 MPS/RCB 切出若干 `CplD` → `CplD` 带着目的 `Requester ID = NIC 的 BDF` 进入 Switch，这次改走 **ID 路由** 直接从 NIC 所在 DSP 送出 → NIC 收齐 CplD 把显存数据交给网络发送引擎。整条旅程里 Switch 每包都在做的高速数据面动作只有三件：ACS/路由匹配、Crossbar 转发、逐跳链路层 ACK/信用记账（TLP 的 LCRC/Seq 在 Switch 出口链路上重新生成，信用则按端口逐跳释放）；没有任何 CPU 内存拷贝。',
          '再看数据面被改写与慢速控制面的对照：如果开启 ACS `ReqRedir`，上面第 2 步的 MRd 会被 Switch 改从 USP 上行发到 Root Complex，RC 若支持 P2P 再把它从同一个 USP 发回来——多走了两趟上联链路；若 RC 不支持跨桥 P2P 或 IOMMU `translated` 拦截，驱动干脆在控制面建流时把路径规划成 `GPU → CPU DRAM staging → NIC` 的两段 DMA。控制面的动作则是慢速建表：BIOS/OS 扫描枚举给每台桥的 Secondary/Subordinate Bus 号、Memory Base/Limit 与 BAR 赋值、配置 `MPS` 与 ACS 控制位；驱动加载时配置 IOMMU 页表与 `p2pdma` 白名单判定。这些寄存器一旦写好，稳态转发全由 Switch 硬件在几十到几百纳秒内完成。',
        ],
      },
      {
        heading: '3. 在游戏里如何观察与动手实验',
        bullets: [
          'PIX 与 ReqRedir U 形绕路对照（第 1 关核心）：在第 1 关「第一关：被绕远的机内直连」（`m1-pcie-p2p`）或自建 PCIe 拓扑中，点选本机一对 GPU/ NIC 按 `F` 聚焦，点「本机 P2P 测试」；然后在「流量」→「高级机内门禁」打开 `ACS P2P Request Redirect`（或终端 `set acs on`），重跑测试，看 3D 路径是否从 Switch 内部直达变成上绕 CPU/RC 方向，底部「有效 Goodput」显著下降；再 `set acs off` 并点 `Ctrl+Z` 对比撤销/重做效果。',
          '用 lspci 认准 ReqRedir 而非 SrcValid：按反引号键（Esc 键下方）打开仿真终端执行 `lspci -tv` 画出桥树，再执行 `lspci -vvv` 查看 `LnkSta`（当前协商速率/宽度，低于 `LnkCap` 说明掉速）、`DevCtl` 的 `MaxPayload / MaxReadReq` 以及 `ACSCtl` 行里的 `ReqRedir+` 与 `SrcValid+`；配合切换「高级机内门禁」的 ACS 开关再跑一次 `lspci -vvv` 看哪个位真的变了。',
          '拓扑距离代号四连看：在「双路迷宫」拓扑下终端依次跑 `nvidia-smi topo -mp`、`nvidia-smi topo -p2p r`、`nvidia-smi topo -p2p w`。选中同 Switch 下的两块 GPU（若 PCIe 卡无 NVLink）看 `PIX`，选跨 Switch 不跨 RP 的看 `PXB`，再对比跨 Socket 的 `SYS`；右侧选中 GPU 时「检查」Tab 里还会直接显示该设备对应的 `nvidia-smi topo` 行（`pcieTopoRow`）。',
          'PCIe 理论带宽拆解读数：点击 PCIe Switch 下方连着 GPU 的那条琥珀色 `pcie` 链路（或在 Switch「端口与连接」里点击一条链路），右侧切到链路检查视图，阅读底部的「PCIe 理论带宽拆解」卡片：`Raw 原始信号 → 编码后线侧 → 组包理论载荷上界 → 实际估算单向` 四级递减数字与公式说明，理解 MPS 切片与编码开销。',
          'Fail-slow 慢链如何拖垮 P2P：选中 PCIe Switch，在「故障注入实验室」点「下联/上联降速 50%」，或点「链路断开」再点「恢复该链路 / 全部连接」；用顶栏「图层」开启「队列柱」与热力图「链路利用率」，看剩余健康上联是否出现排队热点。',
        ],
      },
      {
        callout: {
          tone: 'amber',
          title: '误区：看到 `ACSCtl` 里 `SrcValid+` 就以为「ACS 已开启重定向、P2P 被挡了」',
          text: '`SrcValid` 只是源 Bus 号合法性检查，它不会把同 Switch 的 P2P 流量推向 Root Complex；真正造成 U 形绕路的是 `ReqRedir+`（以及 `CmpltRedir+`）。反过来，即便 `ReqRedir-`（关重定向），若路径本身跨了两个 Root Port（PHB/NODE/SYS）且 RC 不支持 P2P 转发，P2P 依然不通。此外，PCIe Retimer（重定时器）常被误当成小型 Switch：它只在物理层重做信号整形、均衡与重定时，用来延长高速走线距离，不产生 Type 1 桥、不改 BDF、不做 TLP 路由，对枚举完全透明。',
        },
        bullets: [
          '常见误判 ①：把 Switch 上联口带宽当成每台下游 GPU 独享——4 块 GPU 共享 1 个 x16 USP 上联时，一旦流量被赶出 Switch 或发往主机内存，4 家要分这 63 GB/s。',
          '常见误判 ②：只看 `DevCap` 支持 MaxPayload 512B 就以为链路跑在 512B——桥与对端最小公共值才生效，实际看 `DevCtl: MaxPayload`（游戏链路检查器里的 `MPS` 字段）。',
          '常见误判 ③：在虚拟机里为了跑分把 ACS 全关——ACS 承担 VFIO 隔离边界，生产 VM 环境应保留必要隔离并优先用 ATS 解决性能问题。',
        ],
      },
    ],
    sources: [
      {
        label: 'PCI-SIG 官方规范入口',
        url: 'https://pcisig.com/specifications',
        note: 'PCI Express Base Specification：PCI-to-PCI Bridge、ACS、Flow Control 与 TLP 路由章节',
      },
      {
        label: 'Linux 内核官方文档门户',
        url: 'https://www.kernel.org/doc/html/latest/',
        note: '检索关键词：PCI Peer-to-Peer DMA（p2pdma）、ACS override 风险、IOMMU groups',
      },
      {
        label: 'NVIDIA 官方文档门户',
        url: 'https://docs.nvidia.com/',
        note: '检索关键词：NVIDIA-SMI nvidia-smi topo -mp、GPUDirect RDMA ACS、NCCL Troubleshooting ACS',
      },
    ],
  },
  {
    id: 'hw-nvswitch',
    category: '硬件图鉴',
    title: 'NVSwitch（NVLink 交换芯片与交换托盘）',
    subtitle: '机内基板与机架交换托盘两种形态、无阻塞 Crossbar、NVLS 归约与域边界',
    tags: ['NVSwitch', 'NVLink', 'NVLS', 'NVL72', '背板', '交换托盘', 'SHARP'],
    related: ['nvlink', 'hw-gpu', 'nccl', 'hw-cables'],
    blocks: [
      {
        heading: '速览：定位与典型参考量级',
        specs: [
          {
            label: '核心职责',
            value: 'NVLink 域内交换',
            hint: '让所有接入 GPU 共享高速显存语义互联',
          },
          {
            label: '交换结构',
            value: 'Non-blocking Xbar',
            hint: '内部无阻塞交叉矩阵，瓶颈在入/出端口注入',
          },
          {
            label: '机内形态',
            value: 'HGX 基板 NVSwitch 卡',
            hint: '本机 8 GPU 域，如 H100 配 4 颗三代芯片',
          },
          {
            label: '机架形态',
            value: 'NVL72 交换托盘',
            hint: '正面铜色背板连接器矩阵，扩至 72 GPU 域',
          },
        ],
        paragraphs: [
          'NVSwitch 是 NVIDIA Scale-up 领域的交换芯片：机内 HGX SXM 机型用它把 8 块 GPU 缝成一个全互联域，GB200/GB300 NVL72 机架则把多颗 NVSwitch ASIC 装进独立的 Switch Tray（交换托盘），配合铜背板把 NVLink 域扩到单机架 72 块 GPU。下面所有带宽数字均为对应代际公开典型量级，游戏内以 `nvlinkGen` 与 `lanes` 为准。',
        ],
      },
      {
        figure: 'hw-nvswitch',
        caption: '图：机内 NVSwitch 基板卡（深青 PCB、中央方形金属盖、四向铜色 NVLink 扇出走线、两端 OSFP 管理笼与青色灯环）与机架级 Switch Tray 的铜背板连接器矩阵对照。',
        paragraphs: [
          '游戏里的 `nvSwitch` 设备有**两种物理形态**，看它在不在服务器机箱内就能区分。第一种在 SXM 机箱内部：是一块狭长的深青色 NVLink 基板卡，中央一个方形金属封装盖，向四周扇出铜色 NVLink 走线，两端有 OSFP 笼子和青色灯环（支持 SHARP 的版本还会有金色/琥珀色 SHARP 灯标），位置就在左右两排 GPU 模组之间。第二种在机架级场景（如预设「NVL72 机架域」）：它不属于单个机箱（`hostId` 为空），模型正面是成排的大型铜色 NVLink 背板连接器矩阵，配青色 NVLink 灯带，而不是普通网口。',
          '最关键的排障常识：**NVSwitch 上插的不是以太网线，跑的也不是以太网帧或 PCIe TLP**。在游戏里给 NVSwitch 连线时你会发现它只能接受 `nvlink` 介质（连 GPU 或另一台 NVSwitch），如果试图拿 PCIe 线去插它，拓扑规则会直接报错拒绝。',
        ],
      },
      {
        heading: '1. 内部结构与关键部件',
        bullets: [
          '`机内 NVSwitch ASIC vs 机架级 Switch Tray`：机内形态（如 HGX H100 的 4 颗 NVSwitch3、HGX B200 的 2 颗 NVSwitch4）焊在或插在 SXM 基板上，服务于本机 8 GPU 域；机架级形态（NVLink Switch Tray / NVLink Switch System）把交换芯片独立成 1U/2U 托盘插进机架，正面用高密度铜缆连接器接 NVLink 铜背板。游戏「NVL72 机架域」预设为了画面与建模简洁，会把 18 颗物理 ASIC 聚合抽象成 2 个 `NVL-Plane` 交换平面设备（`model` 标 `NVLink Switch Plane (9 ASIC 聚合)`，每个 GPU 用链路连到各平面），教学时要知道这是「多颗物理 ASIC 的聚合视图」，不是机架里真的只有两颗芯片。',
          '`Non-blocking Crossbar 与端口带宽聚合`：NVSwitch 内部是无阻塞交叉矩阵——只要目的 GPU 的出端口没被占满，任意输入端口到任意输出端口都能同时线速转发。单块 GPU 不是只拉一根线到某一颗 NVSwitch，而是把多条 NVLink 链路（如 HGX H100 的 18 条 NVLink4 按约 `4/4/5/5` 或 `5/4/4/5` 分到 4 颗交换芯片）条带化（striping）并联工作，聚合出整卡 450 GB/s 单向 / 900 GB/s 双向（NVLink4）的峰值。注意：crossbar 无阻塞指的是「交换矩阵内部不拥塞」，多张源 GPU 同时猛打同一块目的 GPU（incast）时，瓶颈仍会出现在目的端 NVLink 端口注入/接收容量并触发排队。',
          '`与 PCIe Switch 的本质区别`：① 协议与语义不同：PCIe Switch 转发 TLP（MRd/MWr 请求-完成语义、按 BAR/BDF 路由、六池信用）；NVSwitch 承载 NVLink 包/flit，服务 GPU 原生 load/store/atomic 与多播语义、走 CBFC 信用流控与链路重传。② 带宽不在一个量级：单机内 NVSwitch 提供的聚合 GPU 间带宽比 PCIe Gen5 树高一个数量级。③ PCIe 管理口 ≠ 数据口：HGX H100 的主机 PCIe 树上确实能看到 NVSwitch 的 Bridge 设备，但那只是管理/控制接口，GPU 间 NVLink 数据绝不沿 PCIe 树穿过那个 bridge；B200 代起 NVSwitch 甚至不再出现在主机 PCIe 树上，改由基板桥片管理。',
          '`路由寻址、隔离与 IMEX 管理`：机内单 OS 场景下，NVLink 路由建立在物理 GPU 地址映射之上，应用需先通过 UVA/IPC 获得对端显存访问权；当 NVLink 域跨多个 OS 节点（NVLink Network / MNNVL，如 NVL72 或外部 NVLink Switch System）时，系统会划分独立网络地址空间与分区（PKEY），由 Fabric Manager / NVLink Subnet Manager（NVLSM）负责拓扑发现、分配 LID 与下发交换转发表，跨 OS 指针互访还需运行 **IMEX** 服务配合 Fabric Handle——「物理上插在同一套 NVSwitch 背板上」不等于「不同服务器进程天然能互解指针」。',
          '`NVLS（NVLink SHARP）在网归约与多播`：支持 NVLink SHARP 的 NVSwitch（三代起，对应 Hopper / NVLink4+）芯片内部集成了归约运算单元和硬件多播引擎：各 GPU 把 partial 结果发进 NVSwitch，交换芯片在内部把多份输入求和合并成一份，再一次性组播/分发回各 GPU，省掉 GPU SM 反复做加法和重复收发的字节。这解释了为什么游戏开启「NVLS 硬件卸载」后 `algbw / busbw` 可能**超过 NVLink 物理线速**——因为归约发生在交换机里，物理线上跑的 `wire` 字节变少了，逻辑带宽不再等于线上带宽！',
          '`NVLink 域边界`：NVSwitch 的交换世界止步于 NVLink 域边界。普通 HGX 8 卡机的域就是这台机箱本身（8 GPU），跨到另一台 HGX 服务器**绝不能画一条 NVLink 线过去**——出了机内 NVLink 域，数据必须先交给某块 GPU/缓冲区，再经 PCIe 由 HCA/NIC 转换成 IB 或 RoCE 包发出（例外是 NVIDIA 专门的 NVLink Switch System / MNNVL 多节点 NVLink 系统与 Grace C2C 架构）。这也是 TP（张量并行）必须尽量锁死在 NVLink 域内、跨机只能放 DP/PP 的物理根因。',
        ],
      },
      {
        heading: '2. 数据面与控制面：数据如何流过它',
        paragraphs: [
          '看一次机内 NVLS AllReduce 中数据怎样穿过 NVSwitch：8 块 GPU 的通信 kernel 各自从本地 HBM 取出本份数据块（大小记为 `S` 的相关切片），通过本机 18 条 NVLink 链路并行发出写/归约请求 → 这些请求按布线落点进入不同的 NVSwitch ASIC → NVSwitch 入端口识别出这是属于某个 NVLS 组播/归约资源的流量，在芯片内部归约单元中对到达的多份 partial 执行浮点/整型加法 → 归约结果进入交换芯片的组播复制引擎，一份结果同时向多个目的端口复制下发 → 经各 GPU 的 NVLink 端口写回各卡指定的接收 HBM 缓冲区。全程数据面都是硬件流水动作：NVLink 链路层信用校验、crossbar 选路、SHARP 归约算术与组播复制，不碰 PCIe Root Complex，也不把中间结果写回源 GPU 的 SM 寄存器再算一遍。若做普通 Ring AllReduce（不开 NVLS），NVSwitch 就只做纯 crossbar 转发，环形路径上每一跳相邻 GPU 之间经 NVSwitch 点对点传输，网络总搬运字节明显更大。',
          '控制面则在流量起跑前把「地址、资源和拓扑表」铺好：单机内，NVIDIA 驱动/Fabric Manager 在初始化时探测 NVSwitch 拓扑、建立 GPU 到交换端口的映射、为 NVLS 分配片内归约资源与组播组（multicast group），CUDA/NCCL 侧完成通信缓冲的注册与映射（大消息场景常配合 `ncclMemAlloc` + `ncclCommRegister` 用户缓冲注册减少内部拷贝）；跨 OS 的 NVLink Network 则由 Fabric Manager / NVLSM 分配节点 LID、计算并下发交换芯片转发表、划分 Partition，IMEX 守护进程在节点间同步导出内存句柄权限。一旦这些表项就绪，NVSwitch 在数据面转发时不再询问 CPU 或 SM——这也是为什么 NVSwitch 的控制面配置错了会导致整个 NVLink 域初始化失败，而稳态运行期它不消耗任何主机网络带宽。',
        ],
      },
      {
        heading: '3. 在游戏里如何观察与动手实验',
        bullets: [
          '机内 vs 机架双形态巡游：先在顶栏「预设」载入「HGX H100 单机解剖」，关闭顶栏「图层」→「机箱顶盖」并开启「机内组件」，在左右 GPU 阵列之间找到深青色的机内 NVSwitch 卡；再载入「NVL72 机架域」预设，选中标签为 `NVL-Plane-...`（`model` 注明 `9 ASIC 聚合`）的独立交换平面设备，按 `F` 聚焦观察它的铜色背板连接器矩阵与 `hostId` 为「外部独立」的标签。',
          '验证「NVSwitch 不能插 PCIe」连线门禁：在左侧「搭建」Tab 的「设备调色板」里点一个 `NVSwitch` 加入拓扑，按 `2` 切到连线模式尝试用 PCIe 连向 NIC 或 PCIeSwitch，观察拓扑体检报错提示（`NVSwitch 交换矩阵只跑 NVLink 协议`）；再尝试用 `nvlink` 连向 NVLink 代际不同的 GPU，看代际不匹配告警；按 `1` 返回观察模式。',
          'NVLS / NVLSTree 逻辑带宽与物理 wire 对比：载入带 NVSwitch 的 SXM 预设，左侧「流量」→「NCCL 集合通信」先用 `Ring`、关闭「NVLS 硬件卸载」跑 256 MB 消息，记下 `busbw` 与「线速 wire」；再勾选「NVLS 硬件卸载」、算法切到 `NVLS` 重跑——你会看到 `busbw` 上升甚至超过线速标称，而「线速 wire」（物理线上字节）显著下降，底部出现科学提示「busbw 是逻辑归一化带宽」。',
          'NVLS vs NVLSTree 跨机差异：载入「IB Fat-tree 集群」或切到 RoCE 多机拓扑，在「NCCL 集合通信」勾选「NVLS 硬件卸载」，分别在 `NVLS` 与 `NVLSTree` 算法下运行并配合 `nccl-tests` 终端命令查看报表；注意提示 `NVLS` 跨机部分依赖 CollNet/IB SHARP，而 `NVLSTree` 跨机走普通 Tree，因此 RoCE 网络上也能用 `NVLSTree` 吃到机内归约收益。',
          '一键「集合算法」A/B 与 NVLink 热力：点击「NCCL 集合通信」里的「一键 A/B 对比」→「集合算法」按钮，在弹出的基准测试结果表（`方案 / algbw / busbw / time / wire / 说明`）里对比 Ring / Tree / NVLS / SHARP 等行；同时把顶栏「图层」热力图切到「链路利用率」，看机内 NVSwitch 到各 GPU 的青色链路是否均匀分担流量。',
        ],
      },
      {
        callout: {
          tone: 'amber',
          title: '误区：NVSwitch 名字里也有 Switch，就把它当成「更快的以太网/IB 交换机」或「PCIe Switch 加强版」',
          text: 'NVSwitch 既不能插网线跑 IB/RoCE（不能给 NIC 连 NVLink 出线），也不转发 PCIe TLP；它是专门服务 GPU 显存地址/多播语义的 Scale-up crossbar。另一个常见误读是看到 `busbw` 变成 480 GB/s（高于 450 GB/s 线速）就以为链路突破了物理极限——那是 NVLS 在交换机内部完成归约后少传了字节，逻辑带宽口径变了，判断物理端口是否打满永远要看 `wire` 指标与链路利用率。',
        },
        bullets: [
          '常见误判 ①：把「NVL72 逻辑平面数」当成「物理 ASIC 颗数」——游戏里 `NVL-Plane` 是为可视化把 9 颗 ASIC 聚成一个节点，实物 NVL72 用 9 个 Switch tray 共 18 颗交换 ASIC。',
          '常见误判 ②：把 `4/4/5/5` 布线比例理解成「8 张卡被隔成 4 个小簇」——所有 GPU 都连到全部 NVSwitch，条带化后仍是统一的 8 卡全互联域。',
          '常见误判 ③：以为机内 HGX 8 卡之间天然可以跨机箱拉 NVLink 铜线——标准 HGX NVLink 域不出机箱；跨机必须走 HCA，跨域内存访问还有 Fabric Manager / IMEX 隔离门槛。',
        ],
      },
    ],
    sources: [
      {
        label: 'NVIDIA NVLink 官方规格页',
        url: 'https://www.nvidia.com/en-us/data-center/nvlink/',
        note: 'NVLink4/5/6 链路带宽与 NVLink Switch System 定位',
      },
      {
        label: 'NVIDIA NCCL 官方文档入口',
        url: 'https://docs.nvidia.com/deeplearning/nccl/',
        note: '查阅 User Guide：Collectives / Environment Variables（NCCL_NVLS_ENABLE）/ Buffer Registration',
      },
      {
        label: 'NVIDIA 官方文档门户',
        url: 'https://docs.nvidia.com/',
        note: '检索关键词：Fabric Manager User Guide（NVSwitch 拓扑与 NVLSM）、IMEX、NVLink SHARP',
      },
    ],
  },
  {
    id: 'hw-nic',
    category: '硬件图鉴',
    title: 'HCA / NIC 与 SuperNIC（RDMA 网卡）',
    subtitle: 'RDMA 卸载大脑：DMA/GDR、QP 上下文与 ICM、MR/MTT、UAR 门铃与传输引擎',
    tags: ['网卡', 'HCA', 'SuperNIC', 'RDMA', 'NIC', 'GDR', '光模块'],
    related: ['verbs', 'infiniband', 'roce', 'pcie-perf', 'hw-cables'],
    blocks: [
      {
        heading: '速览：定位与典型参考量级',
        specs: [
          {
            label: '核心使命',
            value: 'Kernel Bypass 卸载',
            hint: 'RDMA 协议栈在网卡硬件里跑，绕过内核',
          },
          {
            label: '网络侧接口',
            value: '400G / 800G 级',
            hint: 'IB NDR/XDR 或以太网 400G/800G 参考量级',
          },
          {
            label: '主机侧接口',
            value: 'PCIe Gen5/6 x16',
            hint: 'Gen5 x16 单向编码后约 63 GB/s 参考上界',
          },
          {
            label: '零拷贝关键',
            value: 'GPUDirect RDMA',
            hint: '直接 DMA 读写 GPU BAR1 显存免主机中转',
          },
        ],
        paragraphs: [
          '网卡（在游戏里统称 `HCA / NIC`）是服务器内部 PCIe 世界与外部 IB / RoCE 网络世界之间的「翻译官兼搬运工」。端口速率为当前 AI 集群主流 400G / 800G 参考量级（400 Gb/s = 50 GB/s 单向线速），但能否真跑满 50 GB/s，还取决于本机 PCIe 代数宽度、P2P 门禁与网络拥塞。',
        ],
      },
      {
        figure: 'hw-nic',
        caption: '图：窄长 RDMA 网卡外形解剖——左端 PCIe 金手指、中部带散热鳍片的 ASIC 与板载元件、右端银色 OSFP 光模块笼与已插入的光模块拉环（紫环 IB / 蓝环 RoCE / 青环 SuperNIC）。',
        paragraphs: [
          '在 3D 机箱尾部附近找一块窄长、方向与 GPU 卡类似的板子，它就是 `nic`：朝向主板插槽的一端是金属 PCIe 金手指，板子中央是一颗顶着密集金属散热鳍片的 ASIC 芯片（RDMA 协议卸载引擎就在这里），靠近机箱尾部挡板的位置立着一个银灰色金属方笼子——OSFP 光模块笼，里面插着的光模块露出一截拉环。拉环颜色是 3D 里分辨它属于哪张网的捷径：**IB 是紫色光环、RoCE 以太网是蓝色光环、SuperNIC 则是青色**。网卡本身插在 PCIe 树上，外部再用 `ib`（紫）或 `eth`（蓝）链路连到对应 Leaf 交换机。',
          '点选网卡后，右侧「检查」Tab 的 `地址身份与硬件能力` 卡片会列出它的 GUID、LID（IB 下由 SM 分配，未分配为 `0xffff`；RoCE 下为 0）、GID、IP、MAC 与 PCIe BDF——这几个地址分别对应不同层的寻址，别混为一谈。',
        ],
      },
      {
        heading: '1. 内部结构与关键部件',
        bullets: [
          '`HCA、以太 NIC、SuperNIC 与 DPU 的关系`：**HCA（Host Channel Adapter，主机通道适配器）** 是 IB 语境下的 RDMA 网卡，原生实现 IB 链路层（LRH/LID）、传输层（BTH/PSN/ACK）与 verbs offload；**以太网 NIC** 承载 RoCEv2 时是在 UDP/IP 封装里跑同样的 BTH 传输语义（IB over Ethernet）；**SuperNIC**（如 ConnectX-8 系列定位）在传统 HCA/NIC 之上强化了面向 AI 集合通信的遥测拥塞控制、乱序包接收处理（配合交换机的自适应路由/逐包喷洒）与更高端口速率；**DPU**（如 BlueField 系列）则额外集成多核 CPU、内存控制器与可编程基础设施卸载能力，可独立运行网络/存储/安全控制面。在游戏模型里它们统一是 `kind: "nic"`，用字段 `nicRole`（`"hca" | "supernic" | "dpu"`）区分角色，用 `sharpCapable` / `atsCapable` 标记硬件能力。',
          '`PCIe 接口与 DMA 引擎（GDR vs Staging 的分水岭）`：主机侧金手指把网卡挂到 PCIe Switch 或 RC 下。网卡的 **DMA 引擎**负责不经过 CPU 拷贝地搬运数据：当 GPUDirect RDMA（`policy.gdr`）生效且路径门禁放行时，网卡 DMA 直接通过 PCIe 向 GPU 的 **BAR1** 显存窗口发 `MRd`（发送方向读 GPU HBM）或 `MWr`（接收方向写 GPU HBM），payload 不落地主机 DRAM；当 GDR 关闭、跨 NUMA/ACS/IOMMU 受限或驱动回退时，payload 必须先由 GPU DMA 拷进主机 Pinned DRAM，网卡再从这块 DRAM 搬出（staging/bounce buffer），同一份数据多走好几趟 PCIe 与内存总线。网卡 DMA 读速率还受 MRRS 单请求长度、outstanding Tag 配额与 RTT 乘积（Little’s Law）约束。',
          '`QP / CQ 上下文与 ICM 缓存`：每条 QP 在硬件眼里有一组状态上下文（QPC：当前状态、SQ/RQ 指针、本端与对端 PSN、重传定时器、拥塞控制速率变量 `RC/RT/α` 等）和 CQ 上下文（CQC）。一个数据中心节点可能有成千上万条 QP，网卡片上 SRAM 放不下全部上下文，于是把它们放在主机 DRAM 的 **ICM（Interface Context Memory，接口上下文内存）**区域，网卡用片上高速缓存缓存活跃的 QP/CQ 上下文——这套机制与 CPU 的 TLB/Cache 思路一模一样。当你把「每连接 QP 数」（`qpPerConn`）从 1 拉到 16 或 32 时，虽然哈希熵增加了，但活跃 QP 数成倍膨胀，一旦超过片上缓存容量就会频繁发生 **ICM cache miss**，网卡不得不跨 PCIe 去 DRAM 读写上下文，导致处理延迟尖刺甚至触发 PFC 反压。',
          '`PD / MR / MTT：内存注册与权限三件套`：**PD（Protection Domain，保护域）**是一个隔离命名空间：只有挂在同一个 PD 下的 QP、MR、AH、SRQ 才能互相协作，QP 引用别的 PD 的 `rkey` 会报权限错误。**MR（Memory Region）**是 `ibv_reg_mr` 注册的一段连续虚拟地址缓冲区，注册时驱动锁定物理页并建立 **MTT（Memory Translation Table，内存转换表，俗称 HCA 页表）**映射到物理/总线地址。**lkey** 是本端 HCA 校验本地 SGE 地址越界与写权限用的钥匙；**rkey** 是交给对端、允许它对本 MR 做远程读写/原子操作的令牌——对端单边操作要同时闯过「MR access flags 放行」与「对端 QP `INIT` 阶段配置的 `ACCESS_FLAGS` 放行」两道门，而且设置 `REMOTE_WRITE` 必须连带 `LOCAL_WRITE`，接收 SGE 也必须开 `LOCAL_WRITE`（因为是本端 HCA 把网络字节写进内存）。',
          '`UAR Doorbell MMIO 页与 BlueFlame`：应用 `ibv_post_send` 不发系统调用，而是走三步硬件约定：① 把 WQE（描述 opcode、SGE 列表、远端地址/rkey 等）写进用户态映射的 SQ 环形缓冲；② 写内存屏障后更新主机内存里的 Doorbell Record（DBR，生产者计数器）；③ 向映射到用户态的 **UAR（User Access Region）Doorbell 寄存器页** 做一次 MMIO 写——这次 MMIO 写经 PCIe 变成一个 Posted Memory Write TLP 直达网卡 BAR。网卡核对 UAR 页归属后才启动取指执行，这就是「Doorbell（敲门）」和 Kernel Bypass（绕过的是每次收发包的内核陷入，不是绕过驱动初始化）的物理本质。片上 **BlueFlame** 缓冲进一步优化小包：CPU 直接用写合并（Write-Combining）把小型 WQE 本身随门铃 MMIO 写进网卡，省去网卡再发 PCIe MRd 回主机内存读 WQE 的往返延迟。',
          '`传输引擎：可靠送达、拥塞闭环与 OSFP 物理出口`：网卡传输引擎把消息按 Path MTU 切片，填上 12B 的 **BTH**（Base Transport Header：OpCode、`P_Key`、24-bit `DestQP`、24-bit `PSN` 包序号）以及扩展头（单边写的 `RETH` 16B 含 VA/rkey/长度、完成通知的 `IMMDT` 4B、响应包的 `AETH` 4B），按 RC 规则维护 `PSN`、收 `ACK`（AETH syndrome 携带状态）、处理 `NAK`（`0x20` 起始 RNR NAK、`0x60` PSN Sequence Error 等）、在超时未收到 ACK 时重传，并执行传统 Go-Back-N（从丢失包起全部重发，所以乱序代价大）。同时它还跑拥塞控制反应端：**RoCE** 收 CNP 后由 DCQCN RP 对 QP 执行乘性降速与快慢恢复；**IB** 则处理 `FECN/BECN` 反馈、查 CCT 表调 `CCTI` 包间延迟（IPD）做注入限速（`policy.ibCcaEnabled`）。所有线上字节最终经尾部 **OSFP 光模块笼**里的光模块完成 SerDes 电信号 ↔ 光信号转换与 FEC 编码发出。',
        ],
      },
      {
        heading: '2. 数据面与控制面：数据如何流过它',
        paragraphs: [
          '以一条跨机 **RDMA Write** 的完整旅程把上下游串起来（假设 GDR 开启、IOMMU `pt`、ACS 不重定向）：① CPU 用户态 proxy 把 WQE 写进 SQ 环并敲 UAR Doorbell（这是一次 4B 的 PCIe Posted MWr TLP）；② 本端 HCA 解析 WQE，若 WQE 不是 Inline 则从 SQ 把请求上下文读进片内并查 MTT 把本地 VA 翻成 GPU BAR1 地址；③ HCA DMA 引擎向 GPU 发 PCIe `MRd`，GPU 回若干 `CplD` 把 HBM 中的 payload 交给 HCA；④ HCA 传输引擎切 MTU、加 BTH/RETH/PSN 与 ICRC（IB 还加 LRH/VCRC，RoCEv2 则加 IPv4/UDP(4791) 头），在链路信用充足（IB 查 FCCL）或 PFC 未暂停（RoCE）时从 OSFP 端口发出；⑤ 沿途 Leaf / Spine 只做逐跳转发（IB 查 LFT 改 VCRC，RoCE 改外层 MAC/TTL 并按需标 CE），**不改 BTH.DestQP**；⑥ 对端 HCA 收包校验 ICRC/VCRC、检查 `rkey` 与 QP 权限、核对 PSN，若全部通过则发 PCIe Posted `MWr` 把数据直接 DMA 进对端 GPU 的 BAR1 HBM，随后按规则回 ACK——纯 RDMA Write 在**对端应用侧不产生任何 CQE 通知**（除非用 Write with Imm 耗一个对端 RQ WQE 发 `RDMA_WITH_IMM` CQE）。',
          '在这条链路里，「数据面每包都做的高速硬件动作」包括：WQE 字段解析（硬件卸载在片内缓存命中时）、MTT 地址翻译、DMA 请求发起、报头封装/解封、ICRC/VCRC 校验、PSN 序号核对与重排缓冲、链路信用/PFC 状态机以及 QP 级拥塞限速器执行。「控制面慢速但关键的动作」则是：开机 PCIe 枚举与 BAR 分配、IOMMU 映射、驱动 `ibv_open_device` / `ibv_alloc_pd` / `ibv_reg_mr`（锁页建 MTT 可能耗时毫秒级）与 `ibv_create_qp/cq`（分配 ICM 上下文空间）、QP 状态机从 `RESET → INIT → RTR → RTS` 的原子推进与参数交叉配对（`A.sq_psn = B.rq_psn`），以及对端 `QPN / LID / GID / PSN / rkey / addr` 名片的带外（OOB TCP Socket 或 RDMA-CM）交换。若换成 **RDMA Read**，发起端 HCA 发的是不带 payload 的 Read Request，远端 HCA 要自己从本地内存/GPU 显存 DMA 读出数据、分多个 Read Response 包回传——所以 Read 方向额外吃「在途 outstanding Read 配额 × RTT」的带宽积上限，且发起端必须给自己的落点 SGE 开 `LOCAL_WRITE`。',
        ],
      },
      {
        heading: '3. 在游戏里如何观察与动手实验',
        bullets: [
          'GDR 直通 vs 主机内存中转 A/B：选多机拓扑（如顶栏「预设」载入「双机 RDMA 直连」或「8 机 Rail 集群」），左侧「流量」点「跨机 GDR 测试」记录底部「有效 Goodput」；然后点「一键 A/B 对比」里的「GDR 开/关」（或手动切换「GPUDirect RDMA」开关 / 终端 `set gdr off` 再 `set gdr on`），观察基准表中两行的 `time` 与 `wire` 以及事件流里 `GPUDirect RDMA 直通` 与 `Host DRAM 暂存 staging` 的切换日志。配合 `nvidia-smi topo -mp` 看两机 GPU 到各自 NIC 的 PCIe 距离。',
          'perftest 四命令辨内存与语义：按反引号键（Esc 键下方）打开仿真终端依次执行：① `ib_write_bw --use_cuda=0`（`--use_cuda` 指定 CUDA 0 号 GPU 显存缓冲，注意 `0` 是 GPU 序号不是 false）；② `ib_write_bw`（不带 `--use_cuda` 时与真机一致使用主机内存 MR，游戏 `startP2p` 走 `forceStaging`）；③ `ib_write_bw --use_cuda=0 --no-gdr`（沙盒专用参数，强制模拟 GDR 失效回退 DRAM bounce）；④ `ib_read_bw` 与 `ib_send_bw`（分别观察读方向往返配额限制与 Send 消耗 RQ 的行为）。每次跑完用 `show counters` 看吞吐/重传/PFC 汇总，点「停止全部流量」清空再测下一项。',
          'Verbs 状态机与 RNR / 权限 / CQ 溢出亲手造错：右侧切到「Verbs」Tab，先用各端 QP 卡片上的 `INIT` / `RTR` / `RTS` 按钮手动推进（或对端未就绪直接发观察报错）。在「故意配错，再看报错：故障注入」区分别勾选 `RQ 无接收 WQE`（配 Send 观察 RNR NAK 与重试）、`rkey 错误` 或 `QP 权限缺失`（观察 Remote Access Error 使 QP 进 `ERR` 与后续 WR 连带 `WR_FLUSH_ERR`），取消故障后严格按提示先点 `ERR → RESET` 再 `INIT → RTR → RTS` 恢复。再勾上「模拟停止自动轮询 CQ（测 CQ Overrun）」连续点「写入 WQE + 敲 Doorbell」，看 `CQ Ring` 槽位填满溢出，最后取消勾选并点 `ibv_poll_cq` 手动排空。',
          '第 3 关官方点火仪式全流程：进入第 3 关「RDMA 点火仪式」（`m3-verbs-ignite`）。先在左侧「任务」Tab 看通关条件（该关载入时 SM 未扫完、LID 未分配、QP 停在初始态）。在右侧「Verbs」Tab 顶部「分步建连引导」依次点击：**① 启动 SM (IB)**（等约 3 秒扫描完成）→ **② 交换名片**（先选 `OOB 带外`，熟悉后可重开切 `RDMA-CM` 对比）→ **③ 两端到 RTS**（观察 PSN 交叉配对）→ **④ 投递 B 的 Recv**；然后在下方「WR 构造器与 Doorbell」把 `工作请求 Opcode` 下拉选为 `RDMA_WRITE_IMM`（可调 `imm_data` 十六进制值与 `Inline`/`BlueFlame`/`IBGDA` 开关），点「写入 WQE + 敲 Doorbell」并用 `ibv_poll_cq` 或自动轮询确认 A 收到 SQ CQE、B 收到带 `WITH_IMM` 的 RQ CQE，最后点左侧「任务」Tab 的「检查任务完成 / 验收」。',
          '追包解剖 BTH 头与多 QP 负载散开：左侧「流量」发一条「RDMA Write 压测」，在 3D 场景中点击一个正在飞的青色/紫色数据块——右侧会自动跳到「协议栈」Tab，点击「镜头跟随此数据块」开启 Chase Cam 跟拍，看顶部 `QP / PSN`、逐跳路径芯片 `pathLabels` 与报文逐段字节条（点击 BTH 段查看 `DestQP`、PSN 与 FECN/ECN 字段；用「实时飞行包」列表可切换观察 CNP 包）。随后到「路由、拥塞与网络制式」把「每连接 QP 数」从 `1` 改成 `16` 重新发流，观察子流数分裂与路径分散效果。',
        ],
      },
      {
        callout: {
          tone: 'red',
          title: '误区：「开启 GDR 就等于 CPU 完全不参与」「RDMA Write 拿到本地 CQE 就是对端应用已经读完」',
          text: 'GDR（GPUDirect RDMA）只承诺 **payload 不在主机 DRAM 做中转拷贝**，并不承诺 CPU 完全消失：CPU proxy 仍要建 QP、写 SQ WQE、敲 doorbell、处理完成通知（IBGDA 可让 GPU kernel 直接写门铃进一步绕开 CPU 提交，但控制面初始化仍在）。另外发起端 `ibv_poll_cq` 轮询到本地 SQ CQE 只说明本地 WR 已执行完；对纯 RDMA Write 而言，远端应用没有收到任何 RQ CQE，必须靠协议级 flag/fence 或 Write with Imm 才能安全通知对端。把 GID index 指到 RoCE v1 或 `fe80::` link-local 上，还会出现「同交换机直连能通、跨 Leaf 必挂」的经典假象。',
        },
        bullets: [
          '常见误判 ①：以为 RoCE 的 GID 就是 IP 字符串——一张网卡 GID 表里同时有 `RoCE v1`、IPv4-mapped `RoCE v2` 和 IPv6 link-local 多条索引，选错 `sgid_index`（或 `NCCL_IB_GID_INDEX`）封装格式就变了。',
          '常见误判 ②：为了摊平 ECMP 哈希无上限加 QP——QP 上下文存在主机 DRAM 里，超出 HCA 片上缓存后 ICM miss 与 MTT 缓存压力反而吃掉省下来的带宽。',
          '常见误判 ③：QP 进 ERR 后看到满屏 `WR_FLUSH_ERR` 就以为网络全断了——`FLUSH` 只是排在前面的第一条出错 WR 把 QP 打进 ERR 后的连带冲刷，要找第一条非 FLUSH 错误码（如 `REM_ACCESS` / `LOC_PROT` / `RNR_RETRY_EXC`）。',
        ],
      },
    ],
    sources: [
      {
        label: 'NVIDIA Networking 官方文档门户',
        url: 'https://docs.nvidia.com/networking/',
        note: '检索关键词：ConnectX-8、BlueField-3 SuperNIC、RDMA Aware Networks Programming、PRM（QPC/MTT/UAR/BlueFlame）',
      },
      {
        label: 'NVIDIA GPUDirect 官方文档入口',
        url: 'https://docs.nvidia.com/gpudirect/',
        note: 'GPUDirect RDMA：BAR1、IOMMU/ACS 要求与内存可见性顺序保证',
      },
      {
        label: 'OpenFabrics Alliance 社区',
        url: 'https://www.openfabrics.org/',
        note: 'libibverbs / rdma-core 生态与 perftest 测试套件（ib_write_bw / ib_read_bw / ib_send_bw）',
      },
    ],
  },
  {
    id: 'hw-storage',
    category: '硬件图鉴',
    title: '存储节点与 NVMe 阵列',
    subtitle: 'NVMe SQ/CQ 与 NAND/FTL、U.2 热插拔背板、GDS 与 NVMe-oF、Checkpoint 风暴',
    tags: ['存储', 'NVMe', 'NVMe-oF', 'SSD', 'GDS', 'Checkpoint', '背板'],
    related: ['pcie-arch', 'hw-pcie-switch', 'hw-nic', 'roce'],
    blocks: [
      {
        heading: '速览：定位与典型参考量级',
        specs: [
          {
            label: '总线协议',
            value: 'NVMe over PCIe',
            hint: '高深度多队列 PCIe 固态存储协议，非 SATA/AHCI',
          },
          {
            label: '盘位形态',
            value: '4× U.2 / U.3 托架',
            hint: '带提手金属热插拔托架与绿/琥珀指示灯',
          },
          {
            label: '跨机承载',
            value: 'NVMe-oF（IB/RoCE）',
            hint: 'NVMe 队列映射到 RDMA Fabrics 上跨机读写',
          },
          {
            label: '零拷贝进阶',
            value: 'GDS 绕过 CPU 缓冲',
            hint: 'GPUDirect Storage 让存储数据直达 GPU 显存',
          },
        ],
        paragraphs: [
          '存储子系统是大模型训练里「喂数据」与「救命回档」的两条生命线：数据集分片读取（DataLoader）与周期性 Checkpoint（模型权重 + 优化器状态，轻松达到 TB 级）都要穿过 PCIe 与网络到达 SSD 介质。在 Fabric Lab 3D 中，`storage` 设备是一个机内 PCIe 端点/存储目标抽象，用来观察存储流量在机内与 Fabric 上的走向与争用，不逐位仿真 NAND 闪存颗粒内部擦写时序。',
        ],
      },
      {
        figure: 'hw-storage',
        caption: '图：存储节点的 4 盘位 U.2/U.3 NVMe 托架特写（金属提手、绿/琥珀双色状态指示灯）与机箱内 PCIe 接口、后端连接 HCA/网络出口的数据通路。',
        paragraphs: [
          '在游戏 3D 模型中，`storage` 设备一眼就能认出来：它是一个扁平的金属存储模组，正面并排装着 **4 个带金属提手的矩形盘位托架**（U.2 / U.3 SSD 托架造型），每个托架角上都有绿色或琥珀色的 LED 小灯（绿色常代表在线/活动正常，琥珀色常用于告警、定位或读写活动指示，具体语义由厂商背板定义）。它的标签前缀通常带 `NVMe` 或 `Storage`，检查器型号字段会显示 `NVMe Storage`（默认模型名为 `NVMe-oF Storage Array`）。',
          '千万不要把它跟外部 Leaf 交换机搞混：存储模组不直接长 `ib` 或 `eth` 网口插在接入交换机上——在游戏连线规则里它属于**机内 PCIe 设备**，先用琥珀色的 `pcie` 线挂在 PCIe Switch / CPU 下，或者通过本机 HCA/NIC 桥接到外部网络。',
        ],
      },
      {
        heading: '1. 内部结构与关键部件',
        bullets: [
          '`NVMe 协议队列（SQ/CQ）与 NAND Flash`：NVMe SSD 的核心是「主控 SoC + DRAM 缓存（或 HMB 借用主机内存）+ 多通道 NAND Flash 颗粒阵列」。NVMe 协议抛弃了 SATA AHCI 的单队列瓶颈，原生支持最多 64K 条命令的**提交队列（SQ）/ 完成队列（CQ）**队列对——主机驱动在内存里写 SQ 项、敲 PCIe MMIO Doorbell，SSD 主控通过 PCIe DMA 主动把命令和主机数据取走，写完后把 CQE 写到主机内存并触发 MSI-X 中断。正是这种「海量队列深度 + 多 Die 并行闪存通道 + 无锁多核提交」让一块 NVMe SSD 就能把 PCIe x4 带宽吃到接近满速。',
          '`FTL 闪存翻译层与写放大 / 磨损`：NAND 物理特性很「拧巴」——读和编程（写）以 **Page（页，如 16 KB）** 为单位，**擦除却只能以 Block（块，几百个页）** 为单位，而且已写过的页不能直接覆盖写，必须先整块擦除。SSD 主控里的 **FTL（Flash Translation Layer）**维护 LBA 逻辑地址到闪存物理页的映射表，用垃圾回收（GC）把有效页搬走再擦除整块。这就产生了**写放大（Write Amplification）**：主机写 1 GB 数据，闪存实际写入量可能是 2–4 GB；写放大不仅消耗 PCIe/NAND 带宽，还直接消耗有限的 P/E（编程/擦除）寿命（企业盘用 DWPD 每天整盘写入次数衡量耐久度）。训练高频 Checkpoint 混合随机小写时，FTL 映射表缓存miss和 GC 抖动是尾延迟尖刺的主要来源。',
          '`4 盘位 U.2 / U.3 托架与热插拔背板`：U.2 / U.3（SFF-TA-1001 系列接口）是 2.5 英寸企业级 NVMe SSD 的主流形态，连接器在一个物理接口上同时承载 **PCIe x4 高速差分信号、12V/3.3V 供电与热插拔管理信号**。托架的金属提手不只是为了好拔——按下提手解锁卡扣时，先断开电源引脚再分离高速信号触点（分阶引脚长度设计），实现带电插拔；推入到底后信号先接触、电源后接通，由背板与主板热插拔控制器依次上电与复位。新一代高密度服务器也常用 E1.S / E3.S（EDSFF）规格提升每 U 盘位密度与散热。',
          '`为什么 Checkpoint 与数据加载能打爆存储和共享网络`：一个大模型训练任务保存 Checkpoint 时，不只是写模型权重 `P` 字节——Adam 等优化器的一阶/二阶动量往往还要额外存 `2P` 甚至 `4P` 字节，叠加混合精度 master weights 后总状态可达参数量的数倍！当几十上百个训练 rank 在同一时间步结束反向后**同时**向共享并行文件系统（或 NFS/对象存储网关）倾泻数百 GB 到数 TB 的 Checkpoint 分片，就形成典型的**周期性存储 Incast 洪峰**：存储前端网络端口、Leaf 上行链路与存储控制器的写带宽瞬间被打满。如果存储流量和训练梯度 RDMA 流量**挤在同一个网络、同一个无损优先级队列**里，PFC 反压或 ECN 降速会直接殃及梯度 AllReduce，把一次存盘放大成整集群训练步长卡顿（这也是生产上强调存储网与训练后端网物理隔离或严格 QoS 队列隔离的原因）。',
          '`GDS（GPUDirect Storage）与 NVMe-oF 路径对比`：传统加载路径是 `SSD → PCIe → CPU DRAM bounce buffer →（CPU/GPU 拷贝）→ PCIe → GPU HBM`，同一份数据在 PCIe 上跑两遍、还在主机内存落一次脚。**GDS（GPUDirect Storage，cuFile API 底层）**让数据通路变成 `NVMe SSD（或 NVMe-oF 存储目标）→ PCIe P2P 直传（或经 NIC DMA）→ GPU HBM 显存`，绕过 CPU bounce buffer 与昂贵的 CPU memcpy，大幅降低 DataLoader CPU 占用与加载延迟。**NVMe-oF（NVMe over Fabrics）**解决的则是「SSD 不在本机插槽里」的问题：它把 NVMe 的 SQ/CQ 提交与完成机制封装到网络 Fabric 上——跑在 IB 上叫 NVMe/IB，跑在 RoCE 上叫 NVMe/RoCE——远端存储服务器上的 SSD 因此能像本地盘一样被挂载访问。组合起来，「NVMe-oF 跨机运输 + GDS 直达 GPU 显存」就是现代 AI 数据湖直通显存的完整拼图。',
          '`游戏内 storage 设备的定位与行为`：在本游戏模型中，`storage` 设备的职责是充当**存储/数据流量的源（Source）或汇（Sink）**参与路径规划与链路负载计算。它在拓扑上属于 PCIe 设备（`isPcieDeviceKind` 包含 `storage`），可通过 `pcie` 介质连到 `PCIeSwitch / CPU / NIC / GPU`（不能直接拿 `ib`/`eth` 线插外部交换机）。当流量从一台服务器的 `storage` 发往远端节点时，仿真路由会计算它经本机 PCIe 路径直达本机出口 NIC 的代价（对应 `hostCpuOrStorageToNicCost`）：优先选 PCIe 距离近的本地 NIC，`hostDram` 标记为 `false`（存储控制器/主机 I/O 直接 DMA 给 NIC，不套用 GPU 的 GDR bounce 惩罚）；但如果存储离出口 NIC 跨了 Socket（走 UPI/SMP），吞吐系数会明显折减（`capFactor` 从约 0.9 降到约 0.35），这正好复现了真实服务器「NVMe 盘跨 NUMA 访问远端网卡掉速」的现象。',
        ],
      },
      {
        heading: '2. 数据面与控制面：数据如何流过它',
        paragraphs: [
          '用一次「远端存储阵列 → 训练 GPU 显存」的数据读取旅程看清全链路：远端存储节点的 `storage`（NVMe 阵列）收到读请求后，本地 NVMe 主控从 NAND 读出数据块、经背板 PCIe x4 进入存储节点本机的 PCIe Switch → 若存储节点通过 NIC 对外提供存储服务，数据经本机 PCIe（或 NIC 的 DMA 引擎）送上 NIC → 封装成 NVMe-oF / RDMA Read Response（或 Write）报文经 OSFP 光模块进入存储前端网络（IB Leaf/Spine 或 ETH Leaf/Spine）→ 跨 Spine 到达训练服务器接入的 Leaf → 到达训练服务器的 HCA/NIC → 若走 GDS，NIC 直接发 PCIe Posted MWr 到训练 GPU 的 BAR1 把数据写进 HBM；若不启用 GDS 或 P2P 受限路径，数据先落主机 Pinned DRAM bounce buffer，再由 GPU 发起 CUDA memcpy 搬入显存。在这条旅程中，**数据面每包/每块都做的硬件动作**是：NVMe 控制器闪存读取与 DMA 发包、PCIe Switch 地址路由与 crossbar 转发、NIC 传输层序号/重传与 PCIe DMA 读写、交换机逐跳队列调度与转发。NVMe SSD 在这条链路上的持续吞吐上限 = `min(本机 PCIe x4 带宽, NVMe 队列并发 IOPS 上限, NIC 网络带宽, 路径收敛后可用带宽)`——任何一环缩水都会让整体掉到短板水位。',
          '「控制面慢速但关键」的工作发生在数据流动之前和故障之后：OS 内核 PCIe 枚举发现 NVMe 控制器（分配 BAR0）、下发 `NVMe Identify Controller / Identify Namespace` 管理命令摸清盘容量与命名空间结构、创建 I/O SQ/CQ 队列对（`Create I/O Submission/Completion Queue`）并绑定 MSI-X 中断向量；如果是 NVMe-oF，initiator（发起端）还要先建立 `Admin Queue` 连接到远端存储子系统（subsystem NQN 认证/发现）、再为每个 I/O 队列建立 RDMA QP 并推进到 RTS；文件系统（如并行文件系统客户端或 ext4/XFS）挂载与块分配、以及 GDS 所需的 `cuFile` 句柄与缓冲区 DMA-BUF/MR 注册也都在控制面完成。稳态大批量读数据时，NVMe 驱动和 RDMA 一样采用 kernel bypass 直接提交 SQ 项，不需要每个 I/O 都陷入内核控制面。游戏里 `storage` 设备正是把这段「PCIe 机内段 + NIC 出口段 + 外部 Fabric 段」拼成一条完整可观测的存储流量路径。',
        ],
      },
      {
        heading: '3. 在游戏里如何观察与动手实验',
        bullets: [
          '添加 NVMe 存储并观察自动 PCIe 接线：进入任意带服务器的沙盒拓扑，左侧「搭建」Tab 找到「设备调色板」，确认「目标机箱（机内组件归属）」下拉选为 `自动挂到当前选中机箱 / 首台机箱`（或指定某台 Server），点击 `NVMe 存储（NVMe 存储端点）`。添加后它会被选中并自动用 `pcie` 线挂到该机箱的 PCIe Switch（没有 Switch 则挂 CPU）。点右侧「检查」Tab 的「进入机箱解剖」，关闭顶栏「图层」→「机箱顶盖」看清 4 个盘位托架，并在「地址身份与硬件能力」里记下它的 `BDF`。',
          '让存储作为流量源发起跨机传输：选中刚加好的 `NVMe 存储`，在右侧「检查」Tab 底部点「设为流量源」，再在「通信对端」下拉框里选另一台服务器的 GPU（或另一台存储设备）点「固定为对端」，然后点击「RDMA Write 压测」（或点「发 PING」做轻量可达性探测）。观察左侧「流量」Tab「活跃流」列表里新出现的流与 3D 路径：它会先走琥珀色 PCIe 到本机出口 NIC，再变紫（IB）或蓝（RoCE）穿过网络，最后到对端。注意左侧「流量」下拉里默认只列 GPU 和 NIC，给存储设流要用检查器的「设为流量源/目的」按钮。',
          '验证「存储不能直接插 IB/ETH 交换机」规则：按 `2` 切到连线模式（或选中存储后使用连接工具），尝试从 `NVMe 存储` 拉一条 `ib` 线到 `IB Leaf`（或拉 `eth` 线到 `ETH Leaf`），观察规则拒绝提示（IB/以太网链路两端必须是 NIC 或对应交换机）；再改用 `pcie` 介质把它连到本机另一颗 CPU 下的 PCIe Switch，完成接线后按 `1` 回到观察模式。终端跑 `lspci -tv` 确认它的 BDF 出现在新的桥层级下。',
          '存储跨 NUMA 选路折减观察：在双 Socket 机箱里添加一个存储设备并确保它挂在 NUMA 0 的 PCIe 子树下，本机 NUMA 0 与 NUMA 1 下各有 NIC 时，选中存储点「发 PING」或向远端发一条「RDMA Write 压测」。阅读事件流里存储源路径解释（`源 ... 经本机 PCIe 路径直达 NIC ...`）：比较它优先直连同 NUMA 侧 NIC 与被迫跨 Socket 走 SMP（UPI）时的吞吐差异，点中那条 `smp` 浅蓝链路看其利用率被抬高。',
          'Checkpoint 式突发洪峰与无损队列争用：在左侧「流量」→「路由、拥塞与网络制式」中先把「背景噪声流强度」拉到 `60%` 或打开「多对一 Incast 攻击流」，模拟多节点同时向存储/热点出口倾泻数据；开启顶栏「图层」→「队列柱」并把热力图切到「队列深度」与「PFC 暂停」，同时启动「NCCL 集合通信」`Ring` 观察「线速 wire」与 `busbw` 是否被反压拖垮。接着用预设按钮「仅 PFC 无损（无 ECN）」与「PFC 兜底 + ECN/DCQCN 主调」做切换对比，配合终端 `show pfc` 和 `show ecn` 看暂停与 CE 计数变化。',
        ],
      },
      {
        callout: {
          tone: 'amber',
          title: '误区：「GDS 可以绕过 CPU 就直接连到 Leaf 交换机」「存储带宽只看 SSD 标称读写速度」',
          text: 'GDS（GPUDirect Storage）绕过的只是**主机 CPU 内存 bounce buffer 与 CPU 拷贝**，物理链路依然要经由网卡 NIC 或本机 PCIe 拓扑走到存储端点——不是让 SSD 插根网线直接连交换机。而且 SSD 宣传页的「14 GB/s 顺序读」是理想大队列纯读峰值：真实 Checkpoint 是多节点并发、混有文件系统元数据更新与 FTL 垃圾回收的负载，跨机后还会被 NVMe-oF 网络带宽、Leaf 收敛比与无损反压进一步压缩，木桶效应极其明显。',
        },
        bullets: [
          '常见误判 ①：用 `TrafficPanel` 的 SRC 下拉框找不到存储就以为游戏不支持存储流量——下拉框只过滤了 `gpu` 和 `nic`，选中存储设备后点检查器的「设为流量源」即可把它设为端点。',
          '常见误判 ②：在 IB 网络下把 `policy.fabric` 切来切去以为会自动把存储链路变成 `ib`——`set fabric` 只改协议制式绝不改物理线缆 `medium`，存储到 PCIe Switch 的连线永远是 `pcie`。',
          '常见误判 ③：以为存储读写只是「后台小事」不会影响训练——共享队列下存储洪峰触发的 PFC Pause 会把同优先级梯度同步一并按住，造成几百张卡同时空等。',
        ],
      },
    ],
    sources: [
      {
        label: 'PCI-SIG 官方规范入口',
        url: 'https://pcisig.com/specifications',
        note: 'NVMe 底层承载 PCIe 接口规范（队列、MSI-X、热插拔相关基础）',
      },
      {
        label: 'Open Compute Project（OCP）官方站',
        url: 'https://www.opencompute.org/',
        note: '检索关键词：NVMe、EDSFF、存储硬件规范与数据中心存储模块',
      },
      {
        label: 'NVIDIA GPUDirect 官方文档入口',
        url: 'https://docs.nvidia.com/gpudirect/',
        note: '查找 GPUDirect Storage（GDS / cuFile）与 GPUDirect RDMA 文档入口',
      },
    ],
  },
  {
    id: 'hw-ib-leaf',
    category: '硬件图鉴',
    title: 'InfiniBand Leaf 接入交换机',
    subtitle: 'LID/LFT 转发、SL→VL 队列隔离、绝对信用防丢与 SMA 代理响应',
    tags: ['IB Leaf', 'InfiniBand', '接入交换机', 'LID', 'LFT', '光模块', '信用流控'],
    related: ['infiniband', 'hw-sm', 'hw-nic', 'hw-ib-spine', 'verbs'],
    blocks: [
      {
        heading: '速览：定位与典型参考量级',
        specs: [
          {
            label: '网络层级',
            value: '接入层第一跳',
            hint: '直接承接服务器 HCA 与存储/网关节点流量',
          },
          {
            label: '转发依据',
            value: 'DLID 查 LFT',
            hint: '线性转发表给出目的 LID 对应的出端口',
          },
          {
            label: '端口参考速率',
            value: '400G NDR 级',
            hint: 'NDR 400G 主流；XDR 800G 新一代',
          },
          {
            label: '防丢机制',
            value: '逐 VL 信用流控',
            hint: '先拿 FCCL 额度再发包，链路级预防丢包',
          },
        ],
        paragraphs: [
          'IB Leaf（接入交换机 / 叶交换机）是每台服务器 HCA 插进 InfiniBand 子网后遇到的**第一台交换机**。与以太网交换机不同，它工作在 IB 链路层，按目的 LID 查硬件 LFT 做低延迟直通转发，并用每条 VL 独立的绝对信用额度保证「没有缓冲空间就绝不往链路上发」，从机制源头避免缓冲溢出丢包。端口速率为典型参考量级，游戏内以链路 `speedGbps` 为准。',
        ],
      },
      {
        figure: 'hw-ib-leaf',
        caption: '图：IB Leaf 机架交换机外观——深灰金属机箱、前面板多排 OSFP 端口笼（部分插入带紫色拉环的光模块）、紫色链路指示灯，以及左侧管理网口与小尺寸 OLED 状态屏。',
        paragraphs: [
          '在 3D 全景里，IB 交换机群通常架在服务器上方或后方的交换机层：Leaf 处于较低层、直接引出紫色 `ib` 线缆连向各台服务器机箱尾部 HCA 的紫色 OSFP 光模块。它是一台深色金属机架式交换机，前面板密布多排银色 OSFP 端口笼子，插着的光模块拉环和面板链路 LED 都是**紫色系**（`SEM.ib = #a78bfa`），最左侧能看到一个单独的 RJ45/管理口区域和一块很小的深色 OLED 状态显示屏。',
          '和以太网 Leaf 并排摆放时一眼就能区分：**IB Leaf 是紫色灯/紫拉环，ETH Leaf 是天青/蓝色灯与蓝色拉环**，而且两者之间绝不能拉直连线——游戏连线规则规定 IB 端口不能直连以太网交换机。点选 IB Leaf 后，右侧「检查」Tab 的角色标签写着 `InfiniBand 叶交换机（LID LFT 二层转发）`，并多出「转发表 / 路由表」卡片。',
        ],
      },
      {
        heading: '1. 内部结构与关键部件',
        bullets: [
          '`Leaf 接入角色与局部接入域`：Leaf（边缘/接入层）的核心职责是把下挂的多个服务器端口汇聚起来接入 IB 子网。一台 Leaf 下挂的所有主机端口构成一个局部接入单元：在 Rail-optimized 或单层小集群中，若源与目的接在同一台 Leaf 下，流量只需经过这 1 台交换机就能直达（1 跳），完全不惊动上层 Spine；只有跨 Leaf 的流量才需要从 Leaf 上行端口送往 Spine 层再转去目的 Leaf。因此 Leaf 的下联端口数（接服务器）与上联端口数（接 Spine）之比直接决定了这台接入交换机的收敛比。',
          '`前面板 OSFP 端口笼与内部交换 ASIC`：所有光模块/铜缆信号汇聚到机箱内一颗大容量 IB 交换 ASIC 上。IB 交换机默认采用 **Cut-through（直通式）转发**：包还没收完，只要头部的 DLID 与 VL 字段到达并查好 LFT、确认下一跳链路有信用，就开始往出端口转发，把单跳转发延迟压到百纳秒量级。在逐跳完整性上，IB 用**双 CRC 分工**：`VCRC`（16-bit Variant CRC）覆盖每跳会变的字段（如 VL），**每台交换机每转发一跳都会重算 VCRC**；`ICRC`（32-bit Invariant CRC）只覆盖端到端不变字段，穿过多台 IB 交换机保持不变，直到目的 HCA 才验证——中间的以太网式 TTL 递减、IP 路由查找在普通 IB Leaf 上根本不存在。',
          '`LID（Local Identifier）与 LFT（Linear Forwarding Table）`：LID 是 **16-bit 子网内本地地址**，由 SM 在初始化时统一分配给端口（未分配常显示 `0xffff`，普通单播常用范围 `0x0001–0xBFFF`），写在 LRH 头的 `DLID / SLID` 字段里。IB Leaf 查的是 **LFT**：以目的 `DLID` 为线性下标的硬件表项，内容就是「出端口号」（部分实现还支持一个 LID 对应多个候选端口配合 LMC/AR 做分流）。普通 IB 交换机转发时**绝不修改包的 DLID 或 SLID**，也不做源 LID 自学习或未知目的洪泛——这点和以太网 MAC 学习截然不同。另外当 SM 配置了 `LMC > 0` 时，一个物理端口可以分到 `2^LMC` 个连续 LID，应用用不同目的 LID 即可让同一对端口的流量分散到多条物理路径。',
          '`SL → VL 映射与虚拟通道（VL）缓冲队列`：包在源端被赋予 `SL`（Service Level，4-bit 0–15，代表优先级/QoS 意图），`SL` 在整条子网路径中**保持不变**；但物理链路上跑的是 `VL`（Virtual Lane，VL0–VL14 共 15 个数据 VL，加 VL15 专用管理通道），**VL 可以逐跳改变**：Leaf 出端口查 `SL2VL` 映射表决定这个 SL 在本条出链路上走哪个 VL。关键在于每个 VL 都有**独立的接收缓冲队列和独立的信用计数**，出端口由一个 VL Arbiter（仲裁器）按权重（WRR，以 64B 单元计）在不同 VL 间调度发送。这样，某一条低优先级或拥塞的 VL 缓冲满了、信用耗尽发不出包时，**不会把另一个有信用、不拥塞的 VL 堵死**——这是 IB 链路层对抗队头阻塞的重要设计。',
          '`基于信用的链路层流控（Credits / FCP 绝对额度）`：IB 不丢包的物理根基是信用制而非事后 Pause。接收端实时统计已接收块数 `ABR` 与当前空闲缓冲空间，算出**绝对信用上限 FCCL = ABR + Available Buffer**，通过反向链路上的 **FCP（Flow Control Packet）**发给上游发送端口；发送端维护累计已发块数 `FCTBS`，**只有当 FCTBS + 本包块数 ≤ FCCL 才允许发包**（1 个 credit block = 64B，单次最大窗口 2048 credits = 128 KB，12-bit 字段模 4096 计数）。因为发送前已经拿到了接收方空闲缓冲的「预授权」，接收缓冲理论上永远不会被灌爆。代价是：当下游拥塞吃光信用时，上游只能停发等待 FCP 更新，压力沿链路逐级向上游传导（信用反压/拥塞扩散）。',
          '`SMA 管理代理与 MAD/SMP（QP0/VL15）及 IB CCA`：每台 IB 交换机和 HCA 内部都内嵌一个 **SMA（Subnet Management Agent，子网管理代理）**，它不是独立主机进程，而是设备固件里的管理状态机。SMA 在保留的 **QP0 + VL15** 通道上接收 SM 发来的 **SMP（Subnet Management Packet，属于 MAD 管理包族）**，按 `AttributeID`（如 `NodeInfo 0x0011`、`PortInfo 0x0015`、`SwitchInfo 0x0012`、`LinearForwardTable`）读取或修改本机端口属性、LID 与 LFT 表项并回 SMP 响应。VL15 是最高优先级的管理通道，**不受普通数据 VL 信用流控限制**（因此 OpenSM 用 `maxsmps` 限制同时在网的 SMP 数量防管理洪泛）。此外，IB 的拥塞管理（IB CCA）与信用流控正交：交换机在拥塞 VL 上给数据包 BTH 标 **FECN（前向拥塞通知）**，目的 HCA 收到后向源 HCA 回 **BECN（反向拥塞通知）**，源 HCA 据此增大 `CCTI` 索引、按 CCT 表插入更大的 `IPD`（包间延迟）主动降注入速率（游戏内开关 `policy.ibCcaEnabled` / 终端 `set ib-cca on`）。',
        ],
      },
      {
        heading: '2. 数据面与控制面：数据如何流过它',
        paragraphs: [
          '跟一条从服务器 A 的 HCA 到另一机架服务器 B 的 HCA 的 **RDMA Write** 包走一遍 Leaf 路径（假设子网已完成 SM 初始化）：包从 HCA 的 OSFP 光模块以光信号发出，经光纤进入源 IB Leaf 的某个下联端口 → Leaf 接收端口做链路层解码与 VCRC 校验、确认本 VL 缓冲空间足够（此前已通告给上游 FCP 额度）把包写入对应 VL 的入口缓冲 → 查该出方向映射的 `SL2VL` 表确定本跳 `VL`（写入帧的 VL 字段）→ 用 LRH 中的 **DLID 查 LFT** 得出唯一出端口（假设是通往某台 IB Spine 的上联口）→ 进入该上联端口的对应 VL 输出队列等待 VL Arbiter 调度 → 出端口发送引擎检查本端口在该 VL 上的剩余信用 `FCTBS + blocks ≤ FCCL`，**信用不够就在队列里等上游发来新 FCP**，够了才组帧发出并给本地 VCRC 重算签名 → 包到达 IB Spine，再由 Spine 查 LFT 转到目的 IB Leaf，目的 Leaf 同样查 LFT 把包从挂着 B 机 HCA 的下联口送出，B 的 HCA 收包验 ICRC、解 BTH 后 DMA 落显存。全程 IB Leaf 每包做的都是纳秒级硬件动作：信用块计数、SL2VL/LFT 查表、crossbar 交换与 VCRC 重算，**不查 IP、不改 LID、不需要询问 SM**。',
          '「控制面慢速但关键」的工作则由 SM 与 SMA 在后台完成：SM（OpenSM 或 UFM 托管）先通过 VL15 / QP0 上的 Directed Route SMP 扫描全网拓扑，给每个 HCA 端口和交换机端口分配 LID、写入子网前缀与 P_Key、把端口状态从 `Down` 一路推到 `Active`；然后运行路由引擎（默认 `minhop`，或 `ftree` / `updn` / `lash`）算好全网任意 LID 之间的路径，用 SMP 把 LFT 表项逐块写进每台 IB Leaf 和 Spine 的交换 ASIC，同时下发 SL2VL 映射与 P_Key 分区表。只有等这些表项落地、端口进入 `Active`，HCA 才能把 QP 推进到可发包的 RTS 态跑业务。数据面与控制面的解耦带来了极高韧性：一旦 SM 进程暂时卡住，已经写进 Leaf ASIC 的 LFT 和已分配的 LID 不会凭空消失，存量 QP 流量照样线速转发；代价是**任何拓扑改动（插拔线缆、新增 HCA）都不会自动反映到旧 LFT 里**——新端口拿不到 LID，新链路进不了转发表，必须由 SM 重新扫描（sweep）刷新 LFT 才能恢复全网可达。',
        ],
      },
      {
        heading: '3. 在游戏里如何观察与动手实验',
        bullets: [
          '直接翻看 Leaf 的 LFT 表：顶栏「预设」载入「IB Fat-tree 集群」，点击一台 `IB Leaf`，在右侧「检查」Tab 找到「转发表 / 路由表」（副标题 `LFT (IB) · ECMP 下一跳`）：表里的 `Key` 就是目的 LID，`下一跳` 与 `详情` 给出出端口信息；点击任意一行可以直接跳到对应的物理链路检查视图。若表为空，该卡片里会出现「运行 SM 扫描下发 LFT」按钮，点一下即可触发扫描。',
          '亲眼看到 SMP 管理包跑 VL15：确保当前没有正在跑的干扰流量或按 `Space` 慢看动画，按 `U` 触发一次 SM 扫描（约 3 秒）。在扫描进行中观察 3D 场景：会出现标注为 `SMP (VL15)` / `QP0 SMP` 的琥珀色管理小包（`SEM.sm = #fbbf24`），从管理起点（拓扑中的 SM 设备，没有 SM 设备时回退用 IB Spine/Leaf 作为可视化起点）沿着 IB 链路发向各台交换机和 HCA；同时开启右侧「协议栈」Tab 点击其中一颗管理包，看 LRH 的 `VL=15`、`DestQP=QP0` 等字段说明。',
          '`ibstat` 前后对照：用「搭建」Tab「设备调色板」新加一台 `HCA / NIC` 并用 `ib` 链路（按 `2` 连线）接到这台 IB Leaf 的空余端口上，先运行 `ibstat`，观察新 HCA 端口 `LID=0xffff`（未分配）、`State` 处于非 Active 状态；随后按 `U` 或终端执行 `opensm` 等待约 3 秒扫描结束（事件流打印 `SUBNET UP`），再跑一次 `ibstat`，确认 `State: Active`、`Base lid` 变为非 0 有效值、`SM lid` 已写入，再跑「跨机 GDR 测试」验证新节点可达。',
          '热力图「IB 信用」与「队列柱」看反压传导：发起一条跨机 `RDMA Write 压测`（或在「路由、拥塞与网络制式」勾选「多对一 Incast 攻击流」制造多打一拥塞），在顶栏「图层」里把链路热力图切到「IB 信用」并打开「队列柱」开关。点击一条拥塞的 Leaf 上联 `ib` 链路，右侧链路视图的「双向全双工通道」里会出现 IB 专属的 `信用剩余` 百分比——拥塞方向上信用百分比掉得越低，说明下游不给额度、本端口越发不出去；随后打开「IB CCA 注入限速」（或终端 `set ib-cca on`）观察队列深度回落。',
          'IB Leaf 与 ETH Leaf 物理域互斥验证：在拓扑里放一台 `ETH Leaf`，尝试用连线模式 `2` 从 `IB Leaf` 拉线到 `ETH Leaf`，阅读拓扑拒绝理由（IB 端口不能直连以太网交换机、IB 交换机不转发以太网帧）。再试试把「流量」→「路由、拥塞与网络制式」顶部的网络传输制式切成 `RoCEv2`（物理链路仍是紫色 `ib`）：注意界面立即提示「物理链路介质仍需与制式匹配」，跑 `set fabric rocev2` 也会打印「严重警告：物理线缆介质与制式不匹配」——改回 `InfiniBand` 并 `U` 重扫即可恢复。',
        ],
      },
      {
        callout: {
          tone: 'amber',
          title: '误区：「IB 不会丢包，所以 IB Leaf 永远不会堵」——无丢包 ≠ 无拥塞',
          text: '信用流控只是保证接收缓冲不溢出、包不因队列满被丢弃，它**完全不管公平与延迟**：当 8 个输入端口同时向一个 400G 出端口灌流量时，超出的流量照样在输出队列里排成长龙，信用一耗尽就逐跳向上游按住发送端，把拥塞扩散到本来不相干的源端口上（队头阻塞与慢流尾延迟）。此外 IB Leaf 不是靠 MAC 自学习转发，LFT 必须由 SM 下发——没有运行 SM 的 IB 网络，链路物理指示灯可能是亮的（Link Up），但 `ibstat` 端口状态停在 `Init`、`lid=0xffff`，跨机 RDMA 根本发不出去。',
        },
        bullets: [
          '常见误判 ①：把 LID 当成以太网 MAC 或 IP——LID 只有 16-bit、仅在当前子网内有效、由 SM 分配且重配可变，跨子网通信要靠 GRH 的 GID 与 IB Router。',
          '常见误判 ②：以为开了 SL（比如 `NCCL_IB_SL`）就自动做了流量隔离——SL 只是端到端标签，真正给缓冲隔离的是逐跳映射到的 VL；多个 SL 映射到同一 VL 仍然共享同一个队列。',
          '常见误判 ③：把 VL15 当普通业务通道用——VL15 + QP0 专属于子网管理 SMP，不受普通 VL 信用约束，业务 RDMA 走 VL0–VL14 的数据 VL。',
        ],
      },
    ],
    sources: [
      {
        label: 'InfiniBand Trade Association（IBTA）官方站',
        url: 'https://www.infinibandta.org/',
        note: '查阅 IBTA Specification：Link Layer（LRH/VCRC）、VL/Credit Flow Control（FCP/FCCL）与 Subnet Management（LFT/SMP）卷册',
      },
      {
        label: 'NVIDIA Networking 官方文档门户',
        url: 'https://docs.nvidia.com/networking/',
        note: '检索关键词：InfiniBand Switch（Quantum-2 / Quantum-X800）、UFM、Subnet Manager、InfiniBand Congestion Control',
      },
      {
        label: 'NVIDIA 官方文档门户',
        url: 'https://docs.nvidia.com/',
        note: '检索关键词：Introduction to InfiniBand 白皮书、OpenSM 路由引擎与 SL2VL QoS',
      },
    ],
  },
  {
    id: 'hw-ib-spine',
    category: '硬件图鉴',
    title: 'InfiniBand Spine 核心交换机',
    subtitle: '高基数 Clos 骨干、多路径/Up-Down 无死锁路由、故障域边界与 SHARP 聚合树',
    tags: ['IB Spine', '核心交换机', 'InfiniBand', 'Clos', 'Fat-tree', 'SHARP', '自适应路由'],
    related: ['infiniband', 'topology', 'routing', 'hw-ib-leaf', 'nccl'],
    blocks: [
      {
        heading: '速览：定位与典型参考量级',
        specs: [
          {
            label: '网络层级',
            value: '骨干核心层',
            hint: '连接各 Leaf 上联口，承担跨 Leaf 任意到任意流量',
          },
          {
            label: '端口参考速率',
            value: '400G / 800G',
            hint: 'NDR 400G 主力、XDR 800G 新一代参考量级',
          },
          {
            label: '路由机制',
            value: 'LFT + AR 多路径',
            hint: '目的 LID 查表，配合自适应路由绕开热点',
          },
          {
            label: '特色卸载',
            value: 'SHARP 在网归约',
            hint: '聚合树通常在 Spine/汇聚层设根节点',
          },
        ],
        paragraphs: [
          'IB Spine（核心/脊交换机）是 InfiniBand Clos 网络的「十字路口总枢纽」：服务器之间只要不在同一台 Leaf 下，跨机流量几乎都要爬到 Spine 再走下。因此 Spine 层的总带宽、端口基数、路由规划与 SHARP 聚合能力，直接决定了整个集群「跨 Leaf 对分带宽」和「全局集合通信」的天花板。速率为行业典型参考量级，游戏内数值以链路 `speedGbps` 与拓扑收敛参数为准。',
        ],
      },
      {
        figure: 'hw-ib-spine',
        caption: '图：IB Spine 高层核心交换机——更高密度多排 OSFP 端口矩阵（插满紫色光模块或上联光纤）、成排紫色状态 LED 与左侧 OLED 管理屏，向下连接各台 Leaf 的上行口。',
        paragraphs: [
          '在 3D 场景里，`ibSpine` 和 `ibLeaf` 长得像是「同一个家族的大家伙」：深色金属机架式机箱、密集的多排 OSFP 端口笼、紫色光模块拉环与紫色指示灯、左侧的管理口与小 OLED 屏。区分它们主要看**位置与接线关系**：Spine 摆在网络拓扑更高的一层（3D 场景里通常在 Leaf 的后方/上方远处），它的端口几乎不直接连服务器 HCA，而是向下呈扇形连接几十台 `IB Leaf` 的上联口；而 Leaf 的线往下扎向各个服务器的 HCA。点选一台 `ibSpine`，「检查」Tab 的角色标签写的是 `InfiniBand 脊交换机（LFT / 自适应路由核心）`。',
          '在大型机架预设（如「IB Fat-tree 集群」）中，你会看到从每台 Leaf 伸出多条紫色光纤汇聚到一排 Spine 设备上，形成一个全互联的交叉网状结构——这就是 Clos 骨干的典型几何形状。',
        ],
      },
      {
        heading: '1. 内部结构与关键部件',
        bullets: [
          '`Spine 核心层角色与非阻塞 Clos 骨干`：Spine 的首要任务是把不同 Leaf 下的流量无损汇聚并分发出去，让任意两台服务器之间都能以接近线速通信。在标准两层 Clos 里，每台 Leaf 都有一条链路连到每一台 Spine：源 Leaf 收到跨 Leaf 包后任选一台可达 Spine 上行，Spine 再转发到目的 Leaf（Leaf → Spine → Leaf 共 3 个交换机跳）。要达到 **1:1 非阻塞收敛**，每台 Leaf 的上联总带宽必须等于下联服务器端口的总带宽，因此需要的 Spine 数量 `S` 必须满足每台 Leaf 的上联口数（典型 `r` 口交换机在 1:1 下用 `r/2` 口接服务器、`r/2` 口上联，配 `S = r/2` 台 Spine 全互联）。',
          '`高基数端口与 400G NDR / 800G XDR 物理层`：核心交换机必须接入尽可能多的 Leaf，因此端口基数（radix）和单端口速率远高于普通设备：主流 Quantum-2 平台为 **400G NDR**（单端口 4×100G SerDes，即 NDR 单 lane 100G 量级），新一代 Quantum-X800 平台为 **800G XDR**（单逻辑端口 4×200G SerDes 量级）。这里有个实物布线细节极易看错：以 NVIDIA Quantum-X800 Q3400-RA 官方规格作参考，前面板是 **72 个物理 OSFP 笼位**，但通过双端口 breakout 支持 **144 个逻辑 XDR 800G 端口**（双向聚合吞吐 115.2 Tb/s = 144×800G）——**物理笼子数不等于逻辑端口数**。游戏「搭建」Tab 重建骨干时可选 `200 / 400 / 800 Gb/s` 的 `Fabric 链路速率` 模拟这一代际带宽量级。',
          '`多路径路由：IB 自适应路由（AR）与多 LID / LMC 分流`：在 Clos 里，源 Leaf 到目的 Leaf 之间有多台 Spine 提供了多条等价路径。IB 提供两层分流手段：① **基于路由表的多路径配置**——SM 路由引擎（`minhop` 或 LMC 多 LID 分配）在计算 LFT 时让同一目的 LID 的不同源或不同 LID 别名映射到不同出端口，或结合 LMC 让一个端口拥有多个 LID 引导流量走不同 Spine；② **IB 自适应路由（Adaptive Routing, AR）**——交换机实时监测本机各候选上行/下行出端口的队列拥塞状态，动态把包或突发流量切到当前最空闲的路径上，遇到慢链/热点能自动绕行。注意 NCCL 官方默认值：环境变量 `NCCL_IB_ADAPTIVE_ROUTING` 在 **IB 网络默认是开启（1）**的，而在 **RoCE 网络默认关闭（0）**，且需要 SL 配置支持；AR 分流可能引入包级乱序，依赖 HCA 的乱序吸收/重排能力配合。',
          '`Fat-tree 上下行规则（Up*/Down*）与无死锁约束`：在多级 IB 网络里，如果路由允许包「先下行再上行、反复横跳」，缓冲与信用依赖图就可能出现环（Cyclic Buffer Dependency, CBD）——A 交换机占着 B 需要的缓冲等 B，B 又占着 C 的缓冲等 C，形成即使撤掉源头也解不开的死锁。`Up*/Down*`（上行-下行）路由约束强制包在树形 Clos 里**先沿上行方向爬到某个共同祖先（Spine/Aggregation），之后严格沿下行方向到达目的 Leaf**，单调的方向变化杜绝了循环等待。OpenSM 可选的路由引擎包括默认的 `minhop`（最小跳数优先）、`updn`、`ftree`（胖树无死锁路由）、`lash` 等；在生产网上强行走捷径破坏 Up/Down 单调性，是引发 IB 信用环死锁的经典人祸。',
          '`Spine 与 Leaf 的故障域完全不同`：一台接入 Leaf 宕机（或被禁用），影响范围被限制在**挂在它下面的那些服务器/轨道**上——它们要么彻底断网，要么通过多平面冗余 NIC 切到另一平面，集群其他部分基本无感；但**一台 Spine 宕机**，所有 Leaf 都失去一条到全局核心的路径：如果剩余带宽还够，流量会绕行到其余 Spine 上、瞬间抬高其他上联链路利用率（等效收敛比从 1:1 恶化成 `(S-1):S` 的超订）；如果拓扑路由没有自动绕开故障点或 SM 未及时重扫，跨 Leaf 的新流甚至会直接不可达。在 IB 中，端口断开触发 Trap 通知 SM，或由 SM 周期性 sweep（默认 10 秒）发现拓扑变化后重算并下发新 LFT——收敛速度取决于 SM 拓扑感知与重路由速度，而不是以太网式的 BGP 收敛。',
          '`SHARP 聚合树与 Fabric 级拥塞反压`：InfiniBand 独家的 **SHARP（Scalable Hierarchical Aggregation and Reduction Protocol）在网计算**通常把 **Aggregation Tree（聚合树）的 Root（根节点）部署在 Spine 层（或最顶层 Aggregation 交换机）**，根下挂各个 Leaf 交换机的 Aggregation Node（AN）作为枝干/叶子聚合点（由 `sharp_am` Aggregation Manager 负责建树、分配树资源并配置交换机内的 SHARP 引擎）。执行 AllReduce 时，各 Leaf AN 先收齐本叶服务器的 partial 做本地求和，再把部分和沿聚合树上传到 Spine Root 做全局归约，Root 算出最终结果后沿树下行广播分发——原本要在网络上反复穿梭求和的 `N` 份数据在枝干上被逐级合并成 1 份。但普通流量若缺乏调度，多个 Leaf 的上联同时把流量灌向 Spine 的同一条下行链路，就会形成 **Fabric 级（网络核心内部）拥塞**：这种拥塞不像单台 Leaf 出口热点只影响局部，它会通过 IB 信用耗尽沿「Spine 出口 → Spine 入口队列满 → 停止给各 Leaf 发 FCP → Leaf 上联堵死 → Leaf 反过来给源 HCA 断信用」的链条向上蔓延，拖慢全网多条流（配合 IB CCA / CCTI 源端降速才能治本）。',
        ],
      },
      {
        heading: '2. 数据面与控制面：数据如何流过它',
        paragraphs: [
          '以一次跨 Leaf 的普通 Ring AllReduce 数据块过 Spine 的旅程为例：源服务器 HCA 在拿到上联链路的信用后把数据帧发给源 Leaf → 源 Leaf 查 LFT，看到目的 LID 需要从某个上联口（比如连到 Spine-2 的端口）转出，在源 Leaf 的上联 VL 队列拿到前往 Spine-2 链路的信用后发出 → 光信号跨机柜进入 **Spine-2** 的某个入端口 → Spine 芯片校验 VCRC、按本端口 SL2VL 映射分配 VL 缓冲 → 用包的 `DLID` 在 Spine 自己的 **LFT** 里查出连向「目的 Leaf」的那个特定出端口（如果开启了 AR 自适应路由，还会参考各候选端口实时队列状态辅助选择最优等价出口）→ 在 Spine 出口等待目的方向的链路信用（若目的 Leaf 入口因拥塞扣住信用，包就留在 Spine 的这个出口队列里排队）→ 一旦拿到信用立即发给目的 Leaf → 目的 Leaf 查自己的 LFT 从对应服务器下联口转给目的 HCA。在这条普通转发旅程里，Spine **只做一件事：按 DLID 查表 + 交换转发 + 信用流控**，不修改包内业务地址（LID 不变），不在乎这个包是哪个 QP 发的（除了按 SL/VL 和路由规则处理）。如果是启用了 **SHARP** 的集合流量，Spine 的角色则从「搬运工」升级为「算术工厂」：它的 AN 引擎把各 Leaf 上传的 partial 在芯片内相加归约成一份，再写多播分发回各 Leaf，数据面物理字节数因此大幅减少。',
          '控制面在 Spine 上铺设的则是「地图与交通规则」：Master SM（或其 Standby 接管者）周期/事件驱动地发现全网 Spine–Leaf 连边、端口速率与状态，运行 `minhop` / `ftree` / `updn` 路由引擎算出所有 `(源 LID → 目的 LID)` 经过每台 Spine 时该走哪个出端口（以及是否启用多路径/AR），再把每台 Spine 的 LFT 表项通过 SMP 下发写入硬件；QoS 开启时还要下发各端口的 SL2VL 表与 VL 仲裁权重；IB 拥塞管理开启时下发 CCT/CCTI 参数与 FECN 阈值。对于 SHARP，控制面还多一个角色——**Aggregation Manager（sharp_am）**：它不跑在数据包转发路径上，而是负责把物理拓扑映射成多棵逻辑聚合树、选定 Spine 层的树 Root 位置、给每棵树分配合适的组播/树 ID，并通过管理接口配置每台相关 IB 交换机内部的 Aggregation Node 参与哪棵树。当 Spine 链路故障或带宽降级时，存量已建立且路径完好的连接继续跑；受影响路径的新建连接必须等 SM 重算 LFT（以及 SHARP AM 必要时重构聚合树）后才能恢复正常性能。',
        ],
      },
      {
        heading: '3. 在游戏里如何观察与动手实验',
        bullets: [
          '收敛比 1:1 vs 4:1 一键生成对比：左侧「搭建」Tab 找到「骨干拓扑一键构建」，`交换骨干模式` 选 `标准 Clos / Fat-tree` 或 `轨道优化 Rail-Clos`，`Fabric 链路速率` 选 `400 Gb/s`。先把 `收敛比 (下行:上行)` 设为 `1 : 1 非阻塞` 点「在当前服务器上生成 / 重建骨干」（系统会自动触发一次 SM 扫描），启动「流量」Tab 的「跨机 GDR 测试」或 `Ring` 集合通信记下「有效 Goodput」/ `busbw`；再改成 `4 : 1 高收敛` 重建骨干，观察 Spine 数量减少、跨 Leaf 带宽被砍到四分之一量级后的指标变化。',
          'Spine 宕机 vs Leaf 宕机爆炸半径实验：在全互联 IB 拓扑下持续跑着跨机流量，点选一台 `ibSpine` 按 `F` 聚焦，在右侧「检查」Tab 的「故障注入实验室」点「禁用该设备」：观察剩余 Spine 上联链路在顶栏「图层」热力图「链路利用率」下迅速变红、集合通信吞吐下跌；点「恢复启用设备」恢复后，改选一台 `ibLeaf` 点「禁用该设备」对比——它下联的服务器受影响，但不挂这台 Leaf 的其他服务器之间若仍有完整 Spine 路径则相对安然。注意禁用/启用设备属于结构变更，若事件流提示 LFT 与拓扑不同步，按 `U` 重新运行 SM 下发新转发表。',
          'Spine 半速上行（Fail-slow）揪凶与诊断扫描：选中一条 Leaf 到 Spine 的上联 `ib` 链路，在右侧链路检查视图的「链路健康度与故障注入」里点击 `50% Fail-slow`（链路状态仍显示 `up`，但 `health` 掉到 50%、「当前单向有效速率」减半）。此时跑 `nccl-tests` 或观察集合 `step 实测` 明显变慢，接着按反引号键开终端运行 `ibdiagnet`（也可点顶栏「图层」底部的「运行诊断扫描」按钮）生成诊断报告定位健康度异常链路；定位后点链路视图上的 `100% 正常` 恢复。',
          'SHARP 在网归约对比 Ring：在支持 SHARP 的 IB 拓扑（如「IB Fat-tree 集群」预设或自建带 SHARP 能力的 IB 交换机）中，左侧「流量」→「NCCL 集合通信」先以算法 `Ring` 跑 `256 MB` 消息，记下 `algbw`、`busbw` 与「线速 wire」；然后勾选「IB SHARP 卸载」（`policy.sharp`）、算法切到 `SHARP` 再点「启动集合通信」（也可在终端跑 `set sharp on` 后配合集合测试）。对比 `wire` 是否大幅低于 Ring 的线上字节，并选中 Spine 观察 3D 上汇聚/分发的动画特效。若返回提示硬件不支持，检查设备 `sharpCapable` 与制式是否为 `ib`。',
          '自适应路由（AR）与 E-ECMP 思路对照：在「路由、拥塞与网络制式」区把路由模式在 `ECMP` 与 `自适应路由`（对应 `policy.routing = adaptive`）之间切换，同时开关「分层独立 Hash Seed」（`hashSeedPerTier`），点「一键 A/B 对比」→「路由策略」查看弹出的基准测试表（对比各策略的 `busbw` 与 `wire`）。终端可执行 `nccl env` 查看当前拓扑/策略映射出的 `NCCL_IB_ADAPTIVE_ROUTING` 等环境变量参考值。',
        ],
      },
      {
        callout: {
          tone: 'red',
          title: '误区：「Clos 有 Spine 多路径，所以挂一条 Spine 上行线或一台 Spine 完全无所谓」',
          text: '多路径冗余只在「带宽有富余 + 路由确实避开故障」时成立。在 1:1 全互联 Clos 中，每台 Leaf 只留 `r/2` 条上联，挂掉 1 台 Spine 就等于所有 Leaf 集体少了 `1/S` 的上行容量——跨 Leaf 的集合通信 `busbw` 立刻掉一档。更严重的是，IB 的转发表 LFT 由 SM 静态/半静态预计算下发：如果只是链路坏了而没有触发 SM 重扫更新 LFT，旧 LFT 里的表项仍指向已经不通的端口，包会照样往黑洞里送。另外记住 IB SHARP 是 InfiniBand 专属能力，别指望搬到 RoCE 交换机上用。',
        },
        bullets: [
          '常见误判 ①：把「72 个 OSFP 物理笼子」当成「72 个 800G 逻辑口」——像 Q3400 这类双口 OSFP 设计靠 breakout 拆出 144 个逻辑 800G 端口，数端口必须看逻辑端口定义。',
          '常见误判 ②：以为 IB 自适应路由开启后就不需要无死锁路由设计——基础转发表与信用依赖若形成循环缓冲依赖（CBD），盲目选路一样会触发自锁。',
          '常见误判 ③：看到 Spine 队列堆积就只会怪交换机——Spine 拥塞多半是多个 Leaf 超订涌入同一目的 Leaf（incast）或哈希/路由集中导致的，根源常在流量矩阵与 Leaf 上联分配。',
        ],
      },
    ],
    sources: [
      {
        label: 'NVIDIA Networking 官方文档门户',
        url: 'https://docs.nvidia.com/networking/',
        note: '检索关键词：Quantum-2 NDR、Quantum-X800 XDR（Q3400 72 OSFP / 144 ports）、SHARP Aggregation Manager、Adaptive Routing',
      },
      {
        label: 'InfiniBand Trade Association（IBTA）官方站',
        url: 'https://www.infinibandta.org/',
        note: 'IBTA 规范：Subnet Management（Trap/Sweep/LFT）、QoS/SL-VL 与路由相关章节',
      },
      {
        label: 'NVIDIA NCCL 官方文档入口',
        url: 'https://docs.nvidia.com/deeplearning/nccl/',
        note: '查阅 Environment Variables：NCCL_IB_ADAPTIVE_ROUTING、NCCL_COLLNET_ENABLE、NCCL_IB_SL',
      },
    ],
  },
  {
    id: 'hw-eth-leaf',
    category: '硬件图鉴',
    title: '以太网 / RoCE Leaf 接入交换机',
    subtitle: 'L3 以太网转发与 RDMA 无损承载叠加：DSCP 映射、PFC、ECN 与 GID',
    tags: ['RoCE', '接入交换机', 'PFC', 'ECN', 'DSCP', 'GID', 'CNP'],
    related: ['roce', 'congestion', 'hw-nic', 'hw-eth-spine', 'verbs'],
    blocks: [
      {
        heading: '速览：定位与典型参考量级',
        specs: [
          {
            label: '承载制式',
            value: 'RoCEv2（UDP 4791）',
            hint: '把 RDMA BTH 封装进 IP/UDP 跨三层转发',
          },
          {
            label: '防丢兜底',
            value: 'PFC（802.1Qbb）',
            hint: '按优先级发暂停帧，逐跳反压不跨桥转发',
          },
          {
            label: '拥塞主调',
            value: 'ECN → CNP → DCQCN',
            hint: '出口标 CE、收端发 CNP、源端硬件降速',
          },
          {
            label: '端口参考速率',
            value: '400G / 800G 级',
            hint: 'Spectrum 系列以太网主流端口参考量级',
          },
        ],
        paragraphs: [
          'RoCE 以太网 Leaf（接入交换机 / ToR）承担着「用开放以太网跑 RDMA」的双重要求：底层按普通以太网 MAC 和三层 IP 包做转发（没有 IB 的 SM 和 LID），上层又必须给对丢包极其敏感的 RDMA 流量提供浅队列、低丢包甚至无损的运行环境。这靠的不是单一魔法开关，而是 DSCP/优先级映射、PFC 兜底与 ECN/DCQCN 主动降速的配合。',
        ],
      },
      {
        figure: 'hw-eth-leaf',
        caption: '图：RoCE 以太网 Leaf 机架交换机——深色金属机身、多排 OSFP 端口笼（插蓝色系拉环光模块）、天青/蓝色链路 LED 与左侧管理口和 OLED 屏（与紫色 IB Leaf 区分）。',
        paragraphs: [
          '在 3D 场景中，`ethLeaf` 和 `ibLeaf` 都是机架式金属交换机造型：多排银色 OSFP 端口笼、左侧的管理网口和小 OLED 显示屏。但颜色编码把它们彻底分开：**RoCE 以太网 Leaf 的链路指示灯是天青/蓝色，光模块拉环也是蓝色系**（对应 `SEM.eth = #38bdf8`），从它连向服务器 HCA 的线缆和飞行数据块也是蓝色的 `eth` 介质；而 IB Leaf 是紫色 LED、紫拉环、紫色 `ib` 介质。',
          '把「机箱顶盖」关掉可以看到服务器里连出来的 HCA 拉的是蓝色网口线进这台 Leaf。点选一台 `ethLeaf`，右侧「检查」Tab 的角色标签会写 `以太网叶交换机（RoCEv2 L3 ECMP / PFC / ECN）`——注意这里的「L3」二字：RoCEv2 可以在普通三层 IP 网络里跨子网转发，不像 IB 普通交换机那样只在单一子网里查 LID。',
        ],
      },
      {
        heading: '1. 内部结构与关键部件',
        bullets: [
          '`IP/以太网转发 + RDMA 承载的两层叠加`：以主流 **RoCEv2** 为例，线上帧格式是 `Ethernet → IPv4/IPv6 → UDP(目的端口固定 4791) → BTH(12B) → [扩展头] → Payload → ICRC → FCS`（注意 UDP 后**没有** 40B 的 GRH 头！）。Leaf 作为三层交换机看到的是一个普通 IP 包：它按目的 IP 查路由/FIB 或 ECMP 表选下一跳，**重写外层目的/源 MAC、把 IP TTL（或 IPv6 Hop Limit）减 1 并重算 IP Header Checksum、重算以太网 FCS**。这之所以能安全进行而不破坏 RDMA 完整性校验，是因为 RoCEv2 的 `ICRC` 在计算时把 `ToS(含 DSCP/ECN)`、`TTL`、`Header Checksum` 和 `UDP Checksum` 统一按全 1 处理——中间改 ECN、减 TTL 都不会算坏 ICRC。RoCE Leaf **没有 SM、不分配 LID（LID=0）、收到目的 QP0 的管理包直接丢弃**，也不会去维护 QP 状态机。',
          '`DSCP ↔ SP ↔ 优先级队列映射链`：RDMA 流量进 Leaf 后第一件事是「站队」。RoCEv2 用 IP 头 ToS 字节的高 6 位 `DSCP`（0–63）表达优先级意图（完整字节 `traffic_class = (DSCP << 2) | ECN`，例如 NVIDIA 经典配置 DSCP 26 加 ECT(0)=2 得到 `106`）。交换机按 `trust` 模式（`dscp` 查 DSCP→优先级表，或 `pcp` 查 VLAN 802.1p 优先级位）把包归入一个 **Switch Priority（SP，0–7）**，再由 SP 映射到两类内部队列资源：入口侧映射到 **PG（Priority Group，优先级缓冲组）**——这是 **PFC 水线**监控的地方；出口侧映射到 **TC（Traffic Class，出口队列）**——这里做 ETS 权重或 Strict Priority 严格优先级调度，同时挂载 **ECN 阈值**。游戏里的 `policy.dscp`（DSCP 值）、`policy.pfcPriority`（PFC 作用的无损优先级队列）与 `policy.cnpPriority`（CNP 包走的优先级）就是这条链路的旋钮；常见断链是网卡发了 DSCP 26 但交换机没做 DSCP→SP3 映射或 `trust` 设成了 `pcp`（无 VLAN 帧没有 PCP），包全掉进不开 PFC 的默认队列。',
          '`PFC（IEEE 802.1Qbb）按优先级暂停与 XOFF/XON 水线`：当 Leaf 的某个入口优先级缓冲组（PG）占用量涨到 **XOFF** 阈值（对应 `policy.xoffMb`）时，它会向**直连的上游邻居端口**发一帧 PFC Pause 帧——这是一种 64B 的二层 MAC Control 帧（目的 MAC `01:80:C2:00:00:01`、EtherType `0x8808`、Opcode `0x0101`），里面用 8 个 `time[n]` 字段分别指定优先级 `0–7` 暂停多少个 **quantum**（1 quantum = 512 bit 发送时间，在 400G 下约 1.28 ns，`time[n]=0` 代表立即恢复的 XON）。等入口占用回落到 **XON**（`policy.xonMb`）以下时发送 `time=0` 解除暂停，XOFF 与 XON 之间的差值形成迟滞区间防止频繁抖动开关。**PFC 的关键性质：① 按「端口 + 优先级」暂停，同一端口可以停优先级 3 同时放行优先级 6；② 目的 MAC 是保留组播地址，交换机绝不把 PFC 帧转发到下一跳**——它只能让隔壁那台设备停嘴，邻居感受到拥塞后缓冲自己涨满再向上发自己的 PFC，逐跳接力；③ PFC 是事后反压不是端到端流控，所以入口必须在 XOFF 之上预留 **Headroom（余量缓冲）** 来装下「发出 Pause → 上游真正停嘴」这段延迟里已经在途飞过来的数据包。',
          '`ECN → CNP → 源端 DCQCN 降速闭环`：比 PFC 更早介入、负责把队列压浅的才是主调。在 Leaf 的**出口队列（egress queue）**上，RED-ECN 算法监控排队长度：低于 `kminMb` 不标，处于 `kminMb` 与 `kmaxMb` 之间时按 `((q−kmin)/(kmax−kmin))×pmax` 的概率把 IP 头 ECN 两位改成 **CE(11)**（`policy.pmax` 是达到 kmax 时的最大标记概率），高于 `kmaxMb` 按 `pmax` 概率标记——**标 CE 不是丢包，包继续正常发给接收端**（只有队列彻底塞满才会丢包，ECN 救不了真满）。接收端 HCA（Notification Point，NP）收到 CE 包后，按最小间隔（`cnpIntervalUs`）向这条流的发送端 HCA 回发 **CNP（Congestion Notification Packet，BTH OpCode = 0x81）**；CNP 走独立高优先级（`cnpPriority`，经典配置优先级 6 映射 Strict TC6，且**不对 CNP 优先级开 PFC**）以免被拥塞反压卡住。源端 HCA（Reaction Point，RP）收到 CNP 后执行 **DCQCN** 降速：记下目标速率 `RT = RC`，按 `RC = RC × (1 − α/2)` 乘性降速并定期更新平滑系数 `α`（`policy.gAlpha`，经典值 `1/256`），随后按 Timer 与 ByteCounter 双驱动做快速恢复、加性增与超增，把注入速率压回瓶颈容量。工程调参牢记次序原则 **Kmin < Kmax < Xon < Xoff**——让 ECN 在队列尚浅时先触发，PFC 只在高水位兜底（注意严格说 Kmin/Kmax 在出口队列、XON/XOFF 在入口 PG，二者计量位置不同不能当完全同一把尺上的字节刻度）。',
          '`只开 PFC 不开 ECN 的风险：HoL、拥塞扩散与 Storm/Deadlock`：PFC 只认端口优先级、不认「哪条流制造了拥塞」。如果不开 ECN/DCQCN 做主动降速，多条入端口流量挤爆一个出口时，Leaf 入口 PG 会长期压在 XOFF 水位反复发 Pause：① **队头阻塞（HoL）与拥塞扩散（Congestion Spreading）**——某入端口里有去健康目的地的包排在去热点目的地的包后面，或上游入口共享缓冲被一条堵死的输出拖满，反压像树一样一级级向全网蔓延；② **Victim Flow（受害者流）**——与瓶颈毫不相干的其他服务器流量因为路径上经过了被 Pause 的优先级而平白降速。极端情况下还有两种灾难：**PFC Storm**（暂停帧风暴，不需要环路：比如某坏 NIC 收包流水线 bug 死住不停发 Pause，扇出把整片网络按停）与 **PFC Deadlock**（死锁：交换机之间形成**循环缓冲依赖 CBD** 且互相等对方释放缓冲，严格 0 转发，即使源头停流也**不会自愈**，只能靠 PFC Watchdog 超时后故意丢包打破无损来救场；环路路由、故障瞬态重路由或未知单播洪泛进 lossless 类都是常见诱因）。既然 PFC 这么危险为什么还要留着它？因为 DCQCN 新流是**线速起跑、没有 TCP 慢启动**，第一个反馈 RTT 内多对一 incast 洪峰必须靠 PFC 兜底防丢！所以正解是「PFC 兜底 + ECN/DCQCN 主调」，同时让普通 TCP/存储流量走独立**不开 PFC** 的优先级队列。',
          '`VLAN / VXLAN 与 RoCE GID 的关系`：带 VLAN Tag（`EtherType 0x8100`）的二层帧里有 3 位 `PCP` 优先级与 12 位 `VID` 网段号；在 RoCE v1（纯二层以太网帧，内层 EtherType `0x8915`、后接 40B GRH，**没有 IP 头所以不能用 IP DSCP/ECN 也不能跨普通 L3 路由器**）中 `PCP = SL & 7`；在 RoCEv2 中 PCP 通常由 VLAN/SL 映射决定，主流三层无损设计更常直接 `trust dscp`。**VXLAN** 是另一层网络虚拟化封装（把以太网帧包进 UDP `dport=4789` 穿越三层 Underlay 组建大二层 overlay），游戏中未模拟 VXLAN 隧道封装，但在真机混跑时 VXLAN 外层 IP 头若未继承内层 DSCP/ECN 会破坏无损映射。**RoCE 的 GID（Global ID）**则是 verbs 层面给网卡端口分配的全局地址：在 RoCEv2 下由 IPv4/IPv6 地址映射生成（IPv4 常映射成 IPv4-mapped 形式 `::ffff:a.b.c.d`，IPv6 直接用对应地址），写在网卡驱动的 GID 表里并带一个类型字段（`RoCE v1` 还是 `RoCE v2`）。建 QP 时 `ah_attr.grh.sgid_index` 选的就是这个 **GID 表索引（GID index）**——选错成 v1 项或 IPv6 link-local（`fe80::`）项，QP 封装出来的包格式或目的地址就不对了。',
        ],
      },
      {
        heading: '2. 数据面与控制面：数据如何流过它',
        paragraphs: [
          '拿一条从 RoCE 服务器 A 发往服务器 B 的 RoCEv2 `RDMA_WRITE` 包，和它在 IB Leaf 里的遭遇做对照：包从 A 的网卡（源 HCA 按 QP 的 `sgid_index` 选定本地 IPv4 源地址，生成 UDP `sport` 作为流熵，填 `dport=4791` 与 BTH.DestQP）发出进入 RoCE Leaf 入口端口 → **以太网 FCS 校验**、剥掉旧外层头信息（更新端口统计）→ 按 IP 头 `ToS` 里的 `DSCP`（在 trust dscp 模式下）映射到 `SP` 再映射到**入口 PG 和出口 TC**，计入该入口 PG 的字节占用（若此时 PG 占用超过 `xoffMb` 且 PFC 开启，Leaf 就会向 A 发 PFC Pause）→ 按目的 IP 查 L3 路由/ECMP 表选出上联口（若只有一条直连目的或走 Spine 则由路由/哈希决定下一跳）→ 在选定**出口队列 TC** 中排队，此时检查队列深度是否落入 `[kminMb, kmaxMb]`，若落入则按概率把 IP ECN 标记为 `CE`（若开关 `ecnEnabled` 开着）→ 重写目的 MAC 为本跳下一跳（Spine 或目的 Leaf）的 MAC、源 MAC 为本 Leaf 端口 MAC、TTL 减 1、重算 IP Header Checksum 与 FCS 后从 OSFP 口发出 → 经 Spine 到目的 Leaf 重复「查 IP 路由、重写 MAC、TTL-1、查队列 ECN/入口 PG PFC」→ 抵达 B 的网卡，B 的 HCA 验 FCS/ICRC、看 ECN 是否为 `CE`（若是则生成 CNP 发回 A 的网卡给对应 QP 降速）、查 BTH.DestQP 把 payload 经 PCIe 写进 GPU。对比 **IB Leaf** 的旅程可以一眼看清本质差异：IB Leaf 只查 `DLID → LFT`，**不改源目地址（LID 不变）**、用逐 VL **信用额度**事前拦截发包、每跳重算 **VCRC**；RoCE Leaf 查的是 **目的 IP → 路由/ECMP**，**每跳都改外层 MAC、减 TTL**，用 **PFC（入口 PG）+ ECN（出口 TC）事后/事中反压**，外层 FCS 每跳重算而内层 **ICRC 端到端不变**。',
          '那这台 Leaf 上的「数据面」与「控制面」分别是谁在干活？**数据面（每个包都在做的微秒/纳秒级硬件动作）**：入口 MAC/PHY 收包与 FCS 校验、DSCP/PCP 到 SP/PG/TC 的查表分类、入口 PG 计数器更新与 XOFF/XON 阈值比较器（触发 PFC 状态机）、L3 最长前缀匹配（LPM）或 ECMP 哈希选下一跳、出口队列 RED 随机数与 CE 标记位翻转、队列调度器（Strict Priority / DWRR）出队、MAC 重写与 TTL 递减以及新 FCS 计算。**控制面（慢速但决定能不能通、往哪走、按什么规则限速的动作）**：在 RoCE 网络里**没有 SM**，取而代之的是 IP 网络的邻居与路由协议——ARP/NDP 解析下一跳 IP 对应的 MAC 地址（或用 EVPN/BGP/静态路由下发 FIB 与 ECMP 成员组），运维侧（或 Cumulus/SONiC 的 `nv show qos` / `mlnx_qos` 配置体系）设定 `trust dscp` 映射表、每个优先级的 PFC 使能开关、PFC 缓冲区 `xoff/xon` 与 Headroom 水线、ECN `kmin/kmax/pmax` 与 CNP 队列映射；端侧则由 **RDMA-CM**（`rdma_resolve_addr → rdma_resolve_route → rdma_connect/accept`）或应用手动 AV 负责把本地 GID/IP、对端 IP（DGID）与 `sgid_index` 解析好交给 QP。控制面把 FIB 与 QoS 模板一配好，Leaf 的 ASIC 就在数据面按这套规则全速转发，哪怕配置 DHCP/BGP 的控制进程短暂重启，已下发到 ASIC 的转发表照样转发流量。',
        ],
      },
      {
        heading: '3. 在游戏里如何观察与动手实验',
        bullets: [
          '三个 QoS 预设按钮做现场对照（第 4 关核心玩法）：顶栏「预设」载入「8 机 Rail 集群」（或进入第 4 关「在无损与公平之间走钢丝」），确认传输制式为 `RoCEv2` 且物理链路是蓝色 `eth` 介质。打开左侧「流量」→「路由、拥塞与网络制式」：先点预设「仅 PFC 无损（无 ECN）」（自动关掉 ECN 和 CC），勾选底部的「多对一 Incast 攻击流」或跑几条 `RDMA Write 压测` 观察热点队列与 PFC 暂停频率；再点「PFC 兜底 + ECN/DCQCN 主调」（自动设 `kmin=1, kmax=8, xoff=20, xon=10` 并开 ECN/CC）对比稳态队列深度和底部「有效 Goodput」是否改善、PFC 新增暂停是否收敛到接近 0；还可以点「DCQCN 论文比例预设」看 `gAlpha` 变成 `1/256 ≈ 0.0039`。',
          '用 show ecn 三段计数器抓「CNP 黑洞」：在压测进行中按反引号键（Esc 键下方）打开终端跑 `show ecn`，阅读它输出的 `np_ecn_marked → np_cnp_sent → rp_cnp_handled` 三段计数与阈值次序提示。接着打开「路由、拥塞与网络制式」里的「故障注入：CNP 反馈阻断」开关（或终端执行 `set cnp-blocked on`）再跑一次 `show ecn`——你会看到前两级计数继续增长，但 `rp_cnp_handled` 不再增长，终端直接指出断环位置在 CNP 回程/阻断；执行 `set cnp-blocked off` 解除后再跑 `show ecn` 确认三段链路恢复畅通。配合 `show counters` 与 `show pfc` 交叉验证丢包/重传/PFC 变化。',
          '亲手制造「CNP 被自己的 PFC 卡死」事故：在「路由、拥塞与网络制式」里把 `CNP 优先级` 从默认的高优先级改成与 `PFC 优先级`（在「高级机内门禁」里查看，常用 3）**相同**的值，开启 PFC 并制造多对一拥塞。当无损优先级触发 PFC Pause 时，连救命用的 CNP 调速包也排在这个被暂停的队列里发不出去——观察底部吞吐剧烈抖动/崩塌、`show ecn` 中 CNP 三段链条迟滞；随后把 `CNP 优先级` 改回 `6`（并确认 `cnpBlocked` 关闭）让 CNP 走高优先级严格队列恢复调速。',
          'DSCP 与 PFC 优先级错位 + GID 表查询排障：展开「流量」最下方的「高级机内门禁（IOMMU / ACS / VM）」，把 `DSCP` 改成一个与 `PFC 优先级` 映射不对应的值（例如保持 `PFC 优先级 = 3` 而把 `DSCP` 改为 `0`），发一条压测流后运行 `show pfc` 观察 PFC 使能优先级与暂停统计是否与预期错位；改回匹配值（例如 `DSCP = 26`）。终端再执行 `show gid` 与 `ibv_devinfo -v` 查看 GID 表：对比游戏文本指出的 `index 0（RoCE v1）/ index 1（RoCE v2）` 映射与建议的 `NCCL_IB_GID_INDEX`，再把「高级机内门禁」里的 `Ethernet MTU` 从 `9600` 调到较小值重新跑流对比效率。',
          '在检查器里看 ECMP 路由表与三色热力图：点选拓扑里的一台 `ETH Leaf`（右侧「检查」Tab），打开「转发表 / 路由表」卡片——这里列的是以太网的 `ECMP 下一跳` 条目（而不是 IB 的 LFT LID），点击某一行可直接跳转检查对应的上联物理链路。随后在顶栏「图层」中打开「队列柱」，把热力图依次切换为「队列深度」「PFC 暂停」「ECN 标记」，对比拥塞时**红色队列/紫色或青色 CE 标记出现在哪些上联出口**，以及 PFC 暂停徽标在哪台设备上亮起，直观验证「ECN 在出口、PFC 在入口」的空间位置差异。',
        ],
      },
      {
        callout: {
          tone: 'red',
          title: '误区：「PFC 和 ECN 二选一（PFC 管无损、ECN 管有损）」——这是最常见的错配',
          text: '正确的现代 RoCE 实践里，Lossless 模式（开 PFC）**同样必须开启 ECN**：PFC 是防缓冲爆掉的最后一道逐跳保险丝，ECN/DCQCN 才是平时主动压低队列、防止拥塞扩散的主力。只开 PFC 不开 ECN 会导致队列长期顶在 XOFF 水位，反压树不断向上蔓延伤及无辜（Victim Flow）；只开 ECN 不开 PFC（Lossy RoCE）也可以工作，但必须接受超出反馈速度的突发会丢包并触发 RC 重传（经典 Go-Back-N 代价很大）。另外切勿把普通 TCP 流量也塞进同一个开 PFC 的优先级——PFC 一旦暂停或发生拥塞扩散，TCP 会被 RDMA 流量活活拖死。',
        },
        bullets: [
          '常见误判 ①：把 `traffic_class = 106` 当成 DSCP 是 106——`106` 是放进 IP ToS 整字节的值（`26 << 2 | 2`），DSCP 本身是 26，游戏界面「DSCP」输入框范围是 0–63。',
          '常见误判 ②：看到 PFC Pause 计数上涨就以为是交换机 bug——Pause 是下游（对端入口）发上来的信号，先查接收端是不是消费慢或热点 incast，而不是怪发 Pause 的本端口。',
          '常见误判 ③：以为 `ibstat` 在 RoCE 下 `LID=0`、`SM lid=0` 是故障——RoCE 跑在以太网 IP 网络上，本来就没有 LID 和 SM，判断连通性应看 IP/GID 与链路 Up 状态。',
        ],
      },
    ],
    sources: [
      {
        label: 'IEEE 802.1 Working Group 官方网站',
        url: 'https://1.ieee802.org/',
        note: '查找 IEEE 802.1Qbb Priority-based Flow Control（PFC）与 802.1Q 桥接/优先级规范资料',
      },
      {
        label: 'NVIDIA Networking 官方文档门户',
        url: 'https://docs.nvidia.com/networking/',
        note: '检索关键词：RDMA over Converged Ethernet RoCE（MLNX_OFED / Cumulus Linux）、DSCP trust、PFC、ECN、CNP、QoS',
      },
      {
        label: 'Ultra Ethernet Consortium 官方网站',
        url: 'https://ultraethernet.org/',
        note: '了解传统 RoCEv2 无损网络向 UEC 新一代拥塞管理/无损链路层机制演进的目标与背景',
      },
    ],
  },
  {
    id: 'hw-eth-spine',
    category: '硬件图鉴',
    title: '以太网 / RoCE Spine 核心交换机',
    subtitle: 'IP/ECMP 骨干、UDP 熵陷阱、大象流碰撞与 DDP 重排协同',
    tags: ['ETH Spine', '核心交换机', 'RoCE', 'ECMP', 'E-ECMP', '哈希极化', 'DDP'],
    related: ['roce', 'routing', 'topology', 'hw-eth-leaf', 'congestion'],
    blocks: [
      {
        heading: '速览：定位与典型参考量级',
        specs: [
          {
            label: '核心职责',
            value: 'L3 IP 路由骨干',
            hint: '连接各以太 Leaf，按目的 IP 做跨 Leaf 转发',
          },
          {
            label: '多路径算法',
            value: 'ECMP / E-ECMP',
            hint: '按流哈希分摊多条 Spine 路径，不看实时带宽',
          },
          {
            label: '管理平面',
            value: '无 SM · 无 LID',
            hint: '靠 IP 路由协议/邻居表收敛，不发 SM 扫描',
          },
          {
            label: '关键熵源',
            value: 'UDP sport / QP',
            hint: 'RoCEv2 dport 恒为 4791，熵主要靠源端口',
          },
        ],
        paragraphs: [
          '在 RoCE 架构里，`ethSpine` 与 `ibSpine` 虽然都叫「核心交换机」、都在 3D 里摆在高处的核心层，但它们的灵魂完全不同：以太网 Spine 是一个纯粹的 IP 三层路由骨干（或 EVPN-VXLAN 网关角色），它按目的 IP 与等价多路径（ECMP）下一跳转发以太网帧，既不需要也不认识 IB 的 Subnet Manager。它的全部挑战都围绕一个字：**熵**——怎么把少量但极其粗壮的 RDMA 大象流均匀摊到多条 Spine 路径上。',
        ],
      },
      {
        figure: 'hw-eth-spine',
        caption: '图：RoCE 以太网 Spine 高层核心交换机——天青/蓝色系 LED 与蓝色拉环 OSFP 光模块、多排高密度端口，向下扇出以太网链路连接各台 ETH Leaf 上联口。',
        paragraphs: [
          '在 3D 场景里，`ethSpine` 位于所有 `ethLeaf` 汇聚的上方/后方高层，用蓝色系的 `eth` 链路与各台以太网 Leaf 互连。设备外形同样是深色机架式金属箱体、多排 OSFP 光模块笼（蓝色拉环）和左侧管理口/OLED 屏，指示灯为天青/蓝色——与顶层紫色的 `ibSpine` 在色彩上泾渭分明。',
          '点选 `ethSpine` 后，右侧「检查」Tab 顶部角色标签写着 `以太网脊交换机（L3 路由 / ECMP / ECN）`；在下方「转发表 / 路由表」卡片里，你看到的不再是 IB 那种按 `LID` 索引的线性 LFT，而是以 IP/前缀或 ECMP 组为键、指向多个等价下一跳接口的转发表项。',
        ],
      },
      {
        heading: '1. 内部结构与关键部件',
        bullets: [
          '`IP/ECMP 核心角色与「RoCE 不需要 SM」的控制面边界`：以太网 Spine 的数据转发逻辑非常经典——收帧、验 FCS、剥二层头、按目的 IP 查 FIB/路由表选下一跳、如果下一跳是 ECMP 组则哈希挑一个成员接口、重写源/目 MAC、TTL-1 重算校验和、从对应出端口发出。**它不承担「识别每条 QP 并给 QP 建路由表」的控制面职责**：BTH 头里的 `DestQP` 对转发引擎而言只是普通 payload 开头的一段字节，两端 HCA 才知道 QP 状态机在哪、对端是谁。在 RoCE 下运行 `ibstat`，网卡 `Base lid` 是 `0`、`SM lid` 显示 `0x0（以太网无 SM）`，因为 RoCE 网络的连通性由 IP 地址、ARP/邻居发现与路由协议（或静态配置）保证，根本不需要一个中心大脑去分配 LID 和下发 LFT。',
          '`ECMP 等价多路径与五元组哈希（RoCEv2 的熵陷阱）`：从一台 Leaf 到同一目的 Leaf 有多条等价路径（分别经过 Spine-1、Spine-2…）时，以太网用 **ECMP（Equal-Cost Multi-Path）** 按流的**五元组哈希**（`srcIP` 源 IP、`dstIP` 目的 IP、`srcPort` 源端口、`dstPort` 目的端口、`protocol` 协议号）取模选择下一跳，保证**同一条五元组的包始终走同一条物理路径**从而不乱序。这里藏着 RoCEv2 最经典的物理/协议陷阱：RoCEv2 的 `dstPort`（目的 UDP 端口）**永远是 4791**，`protocol` 永远是 `17`（UDP）！如果源和目的服务器 IP 固定（一对一 Ring 通信），整条流唯一的可变字段就只剩 **UDP 源端口 sport**——HCA 通常按 QP 号或子流映射 `sport`，所以流数量（QP 数量）直接决定了能有多少种哈希输入。当每对节点只有 1 个 QP（NCCL 默认 `NCCL_IB_QPS_PER_CONNECTION = 1`）时，源目的 IP 固定的一对 GPU 之间全部流量五元组完全相同，**永远挤在同一台 Spine、同一条物理路径上**，开 64 台 Spine 也白搭！',
          '`哈希碰撞、哈希极化与大象流热点`：AI 训练流量天生「反 ECMP」：流数少（低熵）、每条流都是持续打满网口的**大象流**、且所有 rank 在反向传播结束瞬间**同步齐射**。球箱数学给出冷酷现实：把 `k=8` 条大象流随机哈希到 `m=8` 条等价上行链路，能做到 8 条流两两不撞（完美均分）的概率只有 `8!/8^8 ≈ 0.24%`，平均会有约 `8×(7/8)^8 ≈ 2.75` 条链路完全闲置、而另一些链路挤了 2 条甚至更多大象流——撞在一起的链路各自分半带宽，整个同步步被最慢的那条链路决定（长尾 FCT 支配）。如果网络有多级（Leaf→Spine→Core 三层），而各级交换机用**相同的哈希算法、相同 seed 和相同输入字段**，还会发生**哈希极化（Hash Polarization）**：第一级选中的哈希分支组合在第二级被相关性地重复选中，流量逐级向少数链路叠加集中。游戏里「分层独立 Hash Seed」（`policy.hashSeedPerTier`）就是给不同层级设置独立哈希种子打破这种同余共振。评估均衡度常用 `MMR = max负载/平均负载`（越接近 1 越均匀）与 `JFI`（Jain 公平指数，0~1）。',
          '`E-ECMP / 多 QP / 逐包喷洒与 DDP 硬件乱序重排`：为了把大象流摊开，工程上有三条递进武器：① **E-ECMP（增强 ECMP）**——利用交换机 ASIC 的 **UDF（User-Defined Field，自定义字段偏移提取）** 能力，除了五元组还把 RoCEv2 BTH 头里的 **DestQP（目的 QP 号）** 抓出来一起喂给哈希函数（游戏对应 `routing: "eecmp"`，终端 `set routing eecmp`），让同一对源目 IP 下不同 DestQP 的包能散到不同 Spine；② **多 QP per connection（policy.qpPerConn / set qp <n>）**——每条逻辑连接拆成 `N` 条 QP 并发传输，增加 `sport` 与 DestQP 熵（但注意前面 HCA 章节讲的 ICM 上下文缓存代价，QP 太多反而增加网卡负担）；③ **逐包喷洒（Packet Spraying，routing: "spray"）**——同一个流的不同包改不同熵值，均匀撒向所有等价路径，链路利用率理论上最均匀，但它必然制造**包乱序**！传统 RoCEv2 RC 把乱序缺口当成丢包触发 **Go-Back-N** 重传大片已到达数据，吞吐直接雪崩；解法是配合 **SuperNIC 的 DDP（Direct Data Placement，硬件乱序放置与重排）**（游戏开关 `superNicReorder` / `set reorder on`）：SuperNIC 接收侧在硬件里把乱序到达的包按原消息顺序直接摆放写入目标主机/GPU 缓冲区（DDP），上层应用和 RC 语义无感；更彻底的做法是采用 UEC/UET 原生支持无序多路径投递的传输协议。',
          '`收敛比（下行:上行）与 Spine 数量的硬关系`：收敛比统一按 **下行容量 : 上行容量** 定义（本百科与游戏一致）：`1:1` 表示 Leaf 所有下联服务器端口的总带宽等于它所有上联到 Spine 的总带宽（无超订）；`2:1` 表示上联容量只有下联的一半（跨 Leaf 平均每端点分到的单向带宽减半）。在 Leaf 端口数和速率固定时，总上行容量 = `上联口数 × 单口速率`，而这个上联口数又直接受 Spine 台数约束（每台 Spine 给每台 Leaf 提供 1 条上联，或按链路聚合比例提供若干条）。所以**减少 Spine 数量就是在砍全网跨 Leaf 对分带宽**，Spine 越多、每台 Leaf 上联越充足，跨 Leaf 带宽上限才越接近非阻塞。但要警惕「纸面 1:1 陷阱」：即便拓扑容量是 1:1，只要 ECMP 哈希不均把流挤到部分 Spine 上联，实测有效带宽依然远小于 1:1 容量——「容量 1:1」不等于「负载 1:1」。',
          '`Spine 故障时的路由收敛与多路径冗余`：以太网 Spine 故障或某条 Spine–Leaf 光缆断开时，以太网**不需要 SM 来重新计算全网转发**——链路断开或路由协议（BGP/OSPF 等 IGP，配合 BFD 快速探测毫秒级发现邻居失联）会通知各台 Leaf 把失效的下一跳从 ECMP 成员组里剔除，流量自动改走剩余的可用 Spine。这个收敛过程比等 SM sweep 快得多，但有两个以太网特有的坑：① **ECMP Rehash 扰动**——当 ECMP 组从 `N` 个成员变成 `N−1` 个成员时，取模结果变化会让**原本走健康 Spine 的流也被重新哈希换路**，引发大面积流量改道与瞬间乱序重传；② **瞬态路由环路风险**——三层收敛不一致的毫秒级窗口内可能出现短时路由回环，如果这部分流量落在开了 PFC 的无损优先级队列里，瞬态环叠加缓冲占满正是触发 **PFC Deadlock** 的经典诱因之一。生产架构因此强调多平面独立故障域（如把一台 NIC 的两个端口分别接到两套完全独立的 Leaf–Spine 平面）以及严格的 lossless 域防环控制。',
        ],
      },
      {
        heading: '2. 数据面与控制面：数据如何流过它',
        paragraphs: [
          '跟着一条跨 Leaf 的 RoCEv2 大象流经过 `ETH Leaf → ETH Spine → ETH Leaf` 走一遍完整 IP 路由旅程：源服务器 HCA 封装 `Eth / IPv4(srcIP, dscp/ECN, TTL) / UDP(sport, dport=4791) / BTH(DestQP, PSN) / Payload` 从蓝色 OSFP 光口发出，进入源 `ethLeaf` → Leaf 在入口做 DSCP 分类（映射到 SP3/PG3），查 L3 路由表发现目的 IP 网段的下一跳是一个包含 `S` 台 `ethSpine` 的 **ECMP 组**，哈希引擎对 `(srcIP, dstIP, sport, 4791, 17)`（若开了 E-ECMP 还会拼上 UDF 提取的 `DestQP`）计算哈希值，从 `S` 个成员里选出比如 Spine-3，把包从连向 Spine-3 的上联口发出（此步重写外层 MAC，TTL-1，出口若拥塞按 ECN 标 CE）→ 包到达 **Spine-3**，Spine 检查 FCS、查自己的 IP 路由表找到目的 Leaf 所在网段（在这个目的下一跳上通常只有唯一一条直连目的 Leaf 的链路，所以 Spine 不再跨 Spine 转发！），重写外层源 MAC 为 Spine 端口 MAC、目的 MAC 为目的 Leaf 接口 MAC、TTL-1 后从对应的蓝色 OSFP 口发给目的 `ethLeaf` → 目的 `ethLeaf` 查 ARP/邻居表找到目的服务器 NIC 的 IP/MAC 映射，从对应下联口转给目的 HCA → 目的 HCA 剥掉 UDP/IP 头、验 ICRC、按 BTH.DestQP 把数据 DMA 进 GPU 显存，若收到带 CE 的包则回 CNP。请特别注意这个分工细节：**以太网交换机转发时看的只是外层 IP（和可选 UDF 哈希熵），包到了 HCA 才会解析 BTH 里的 QP 信息做 RDMA 传输控制**。在这条旅程里，Spine 数据面每包做的是 FCS 校验、FIB/ECMP 查表、队列调度与 ECN 标记、MAC 重写、TTL-1 和新 FCS；它与 IB Spine 的最大数据面区别是**每一跳都改外层 MAC 并递减 TTL**，而且防丢靠 PFC/Headroom 而不是信用额度。',
          '「控制面慢速但关键」的工作在以太网侧是多层协同的：① 网络控制面——运维或控制器通过 BGP / OSPF 等路由协议（或 SDN 集中下发路由）在 Leaf 和 Spine 上建立 IP 前缀路由表（FIB）与 ECMP 下一跳组，通过 ARP/NDP（或 EVPN 控制面同步 MAC/IP 绑定）建立下一跳 IP 到物理 MAC、出接口的映射；QoS 模板（`trust dscp`、DSCP→SP 表、PFC 使能优先级、xoff/xon 与 ECN 水线）也在控制面配置并下发到交换机 ASIC 与端口寄存器。② 端侧连接控制面——应用建连时 **RDMA-CM**（或 NCCL 内部的 socket bootstrap + 自定义 AV 构造）在源端发起地址与路由解析（`rdma_resolve_addr`、`rdma_resolve_route`），确定本地出口网卡 IP、`sgid_index`、对端 DGID 以及初始 PSN 等参数，把 QP 推进到 RTS。③ 负载均衡控制面——运维根据流量特征在 Spine/Leaf 上选择开启标准 ECMP、E-ECMP（配置 UDF 提取偏移指向 BTH byte5–7）或 AR/Spraying，同时在 SuperNIC 侧使能遥测拥塞控制与 DDP 乱序重排能力。一旦控制面把 FIB、ECMP 组与 QoS 下发完毕，稳态流量转发完全由硬件 ASIC 自主完成——即便网络里一个像 SM 那样的中心节点都没有，成百上千台以太网 Spine 和 Leaf 照样靠去中心化的 IP 路由表协同工作。',
        ],
      },
      {
        heading: '3. 在游戏里如何观察与动手实验',
        bullets: [
          '第 5 关大象流撞车全景体验：进入第 5 关「大象流撞车与熵的游戏」（`m5` 关卡系列，在左侧「任务」Tab 选第五关或直接在预设「8 机 Rail 集群」上手动实验）。打开左侧「流量」→「路由、拥塞与网络制式」，确认制式为 `RoCEv2`、路由模式为 `ECMP`、「每连接 QP 数」为 `1`、`分层独立 Hash Seed` 关闭；算法选 `All-to-All` 启动集合通信（或发起跨机压测），观察顶栏「图层」热力图「链路利用率」下部分 Spine 上联红得发紫而旁边兄弟链路几乎全黑。点击「一键 A/B 对比」里的「路由策略」按钮，直接阅读基准结果表对比 ECMP、E-ECMP、自适应路由与逐包喷洒四种策略的 `busbw`、`time` 与 `wire`。',
          'QP 阶梯与 E-ECMP 熵源拆解实验：保持在 `ECMP` 路由模式，在「每连接 QP 数」下拉框依次切换 `1 QP` → `4 QP` → `16 QP`（等价终端 `set qp 1` / `set qp 4` / `set qp 16`），每换一档重新发起跨机 `RDMA Write 压测` 并观察 3D 中分叉出的子流路径条数与右侧「检查」Tab 的「链路负载 Top 5 热点」列表。接着把路由模式切为 `E-ECMP`（或终端 `set routing eecmp`）在相同 QP 数下再测——对比开启 UDF 哈希 BTH `DestQP` 后路径是否比之前纯五元组更分散。跑完一条 `nccl env` 看看当前 `NCCL_IB_QPS_PER_CONNECTION` 等效值。',
          '「盲目喷洒雪崩」与「SuperNIC DDP 救赎」经典对照：确认制式是 `RoCEv2`（不要切 UET，否则会掩盖问题），在「路由、拥塞与网络制式」中先关闭「SuperNIC DDP 乱序重排」，再把 `路由模式` 点成 `逐包喷洒`（或终端 `set routing spray`）——面板底部会立刻弹出黄色警告框：「传统 RoCE RC 对乱序敏感，盲目喷洒可能触发 Go-Back-N 重传崩塌！建议开启 SuperNIC 重排或改用 E-ECMP」。点「RDMA Write 压测」发起流量，按反引号键（Esc 键下方）打开终端运行 `show counters` 记录重传与吞吐，然后**保持喷洒不变**，只勾选打开「SuperNIC DDP 乱序重排」（或 `set reorder on`）观察有效 Goodput 飙升、重传占比断崖下降。这个 A/B 只需点一个开关，最能证明「传输层乱序重排能力是网络层随意撒包的前提」。',
          'Spine 数量增减与收敛比容量实验：在左侧「搭建」→「骨干拓扑一键构建」选择 `标准 Clos / Fat-tree`（确保当前为以太网拓扑），`Fabric 链路速率` 选 `400 Gb/s`，`收敛比 (下行:上行)` 先设 `1 : 1 非阻塞` 点「在当前服务器上生成 / 重建骨干」，打开左侧「搭建」下方的「拓扑体检摘要」卡片记录「最差收敛比」「双向对分带宽估算」与「成本积分」；再改成 `2 : 1 收敛` 或 `4 : 1 高收敛` 重建一次——对比 Spine 台数减少后「双向对分带宽估算」减半以及跨 Spine 压测吞吐的下滑。也可以用「故障注入」点选一台 `ethSpine` 点「禁用该设备」模拟单 Spine 宕机后的等效收敛恶化（用 `1` 返回观察模式，点「恢复启用设备」还原）。',
          '哈希极化开关与分层种子对照：在三层或多层 Clos 拓扑下，关闭「分层独立 Hash Seed」（`hashSeedPerTier=false`）跑 `All-to-All` 或 permutation 型跨 Leaf 压测，观察流量是否因为各层哈希同余而逐级向固定少数几条 Spine 链路集中；随后勾选打开「分层独立 Hash Seed」（终端或 UI 改回 `true`）重新运行，配合热力图「链路利用率」对比跨层链路的均匀度变化。',
        ],
      },
      {
        callout: {
          tone: 'amber',
          title: '误区：「以太网 Spine 也会像 SM 一样算出全局最优路由」「开了 8 个 QP 就一定能把 8 条链路铺满」',
          text: '以太网 Spine 既不运行 OpenSM，也不会为了你的训练集合通信去「理解 QP 拓扑」——它只按目的 IP 查 FIB 并对五元组（或加了 UDF 的字段）做哈希。**哈希是静态概率分流，不是按需带宽分配**：即使网络里还有 50% 的 Spine 链路在睡大觉，哈希结果选中的那条 Spine 也不会因为「它太忙了」就自动换一条（除非切到基于实时队列的 `自适应路由` 或重路由机制）。而且只加 `qpPerConn` 不一定解决熵问题——如果底层是标准五元组 ECMP、UDP 源端口映射又不够离散，16 个 QP 照样可能成堆撞进同一台 Spine；E-ECMP 把 BTH `DestQP` 显式纳入哈希才是治本之一。',
        },
        bullets: [
          '常见误判 ①：试图在 RoCE 网络里按 `U` 跑 SM 来解决 ECMP 拥塞——跑 `U` 在非 IB 制式下只会提示「RoCE/以太网通过 IP/ARP/ECMP 路由，不需要 SM」，不会改任何以太网转发表。',
          '常见误判 ②：把「逐包喷洒」当成免费午餐——没有 DDP 硬件重排或 UET 类无序传输支持时，经典 RoCEv2 RC 的 Go-Back-N 会把乱序放大成巨额重传与超时。',
          '常见误判 ③：看到哈希碰撞导致某链路 100% 就以为网络超订了——先看「最差收敛比」是否为 1:1：很多 M5 式撞车发生在 1:1 拓扑上，问题出在熵与哈希而非物理容量不足。',
        ],
      },
    ],
    sources: [
      {
        label: 'Ultra Ethernet Consortium 官方网站',
        url: 'https://ultraethernet.org/',
        note: '了解 UET 面向多路径喷洒（Spraying）、乱序交付 RUD 与新一代拥塞管理的规范设计',
      },
      {
        label: 'NVIDIA Networking 官方文档门户',
        url: 'https://docs.nvidia.com/networking/',
        note: '检索关键词：Spectrum-X、Adaptive Routing、RoCE ECMP / Enhanced ECMP（UDF）、QoS ECN Cumulus Linux',
      },
      {
        label: 'NVIDIA NCCL 官方文档入口',
        url: 'https://docs.nvidia.com/deeplearning/nccl/',
        note: '查阅 Environment Variables：NCCL_IB_QPS_PER_CONNECTION、NCCL_IB_SPLIT_DATA_ON_QPS、NCCL_IB_GID_INDEX',
      },
    ],
  },
  {
    id: 'hw-sm',
    category: '硬件图鉴',
    title: 'Subnet Manager（IB 子网管理器）',
    subtitle: 'IB 子网控制面大脑：拓扑发现、LID 分配、LFT 路由下发与端口状态机',
    tags: ['Subnet Manager', 'SM', 'OpenSM', 'LID', 'LFT', 'InfiniBand', 'SMP'],
    related: ['infiniband', 'hw-ib-leaf', 'hw-ib-spine', 'verbs', 'ops'],
    blocks: [
      {
        heading: '速览：定位与典型参考量级',
        specs: [
          {
            label: '平面归属',
            value: '控制面 · 不转发数据',
            hint: '只管分配地址与下发路由表，不搬业务 payload',
          },
          {
            label: '管理协议',
            value: 'SMP over QP0/VL15',
            hint: 'MAD 管理包走专用队列对 0 与 VL15 通道',
          },
          {
            label: '游戏扫描周期',
            value: '~3 秒 sweep',
            hint: '按 U 或 opensm 触发一次完整子网扫描动画',
          },
          {
            label: 'RoCE 是否需要',
            value: '完全不需要',
            hint: 'RoCE 靠 IP 路由/ARP，无 LID 与 SM 概念',
          },
        ],
        paragraphs: [
          'Subnet Manager（子网管理器，最常见的开源实现叫 **OpenSM**）是 InfiniBand 子网的「控制面大脑」和「户籍警兼交通规划师」。没有 SM 的 IB 子网就像一座没有路牌、没有门牌号、红绿灯也没编程的新城：物理电缆插得好好的，端口灯也可能是亮的，但端口状态停在 `Init`、没有 LID 地址、交换机转发表 LFT 是空的，跨机业务数据一个包也走不通。',
        ],
      },
      {
        figure: 'hw-sm',
        caption: '图：Subnet Manager 在拓扑上方悬浮的控制台实体——六边形金属底座、琥珀金色悬浮核心与圆环结构（识别色 SEM.sm = #fbbf24），示意它悬浮于数据面之上而非串联其中。',
        paragraphs: [
          'SM 在 3D 场景里的造型是所有设备里最「科幻」、最不像硬件机箱的一个：**一个六边形金属控制台底座，上方悬浮着发光的琥珀金色核心与旋转/层叠的圆环结构**（对应语义色 `SEM.sm = #fbbf24` 琥珀金）。它通常悬浮在网络交换层附近，不是在机柜里插网线的 1U 铁盒子——美术造型就在暗示你：**它飘在数据面之上，数据转发根本不经过它！**',
          '在游戏里选中一个 SM 设备（标签前缀通常是 `SM` / `Subnet Manager`，检查器角色写着 `Subnet Manager（子网控制面：拓扑发现、LID 分配、LFT 下发）`），按 `2` 尝试给它连一根物理网线到任何设备，拓扑规则都会直接拒绝并告诉你：**SM 是逻辑/带外管理节点，不占用物理数据链路端口，通过管理接口下发 LFT，无需连接数据网线**。在扫描动画里，这个琥珀色实体（如果拓扑里没有放 SM 设备，仿真会自动借用一台 IB Spine 或 IB Leaf 作为可视化的发包起点）就是金色 SMP 波纹向外扩散的起点。',
        ],
      },
      {
        heading: '1. 内部结构与关键部件',
        bullets: [
          '`运行实体与主备高可用（Master / Standby SM）`：SM 的软件本体是一个运行在用户态（或交换机系统内）的进程——典型形态有三种：① 跑在独立管理服务器上的 `opensm` 守护进程（或通过 **UFM** 这类集中式 Fabric 管理平台托管）；② 内嵌在一台或多台 InfiniBand 交换机操作系统里的 SM 实例；③ 测试/小网环境手动跑一次的 OpenSM。由于 SM 挂了会影响新拓扑发现与故障收敛，生产子网通常部署多个 SM 实例实现高可用：它们通过 SM 间的专用通信做 **Master 选举**——优先级范围 **0–15（数值越大越优先，OpenSM 默认是 0 最低）**，优先级相同时比 GUID 大小；选出唯一 Master SM 负责全网管理，其余 Standby SM 保持热备监听，Master 失联时由 Standby 接管，避免多主同时乱改全网 LID。注意区分主机侧另一个名字相近的 **SA（Subnet Administrator）**：SA 主要是响应客户端 QP1/GSI 查询（PathRecord、多播组等）的数据库查询服务，通常与 Master SM 共享数据库部署，但职责不是主动扫网下 LFT。',
          '`职责一：拓扑发现（Topology Discovery）`：SM 醒来后的第一件事是搞清楚「这台子网里到底有哪些设备、谁接了谁、链路是几 lane 多快」。它向端口发出 **SMP（Subnet Management Packet）**——SMP 属于 MAD（Management Datagram）管理报文家族，在传输上跑 **UD（Unreliable Datagram）语义、目的端口为保留的 QP0**；发现初期还不知道对端 LID 时，SM 用 **Directed Route（定向路由）SMP**（在 SMP 里直接列出「从源出发第 1 跳走交换机几号口、第 2 跳走几号口…」的端口序列让沿途交换机代为转发）沿着物理链路一跳跳探测到所有未被 LID 覆盖的角落；拿到初步 LID 后则可用 LID Routed SMP。沿途每台设备和交换机的 **SMA（Subnet Management Agent）** 收到 SMP 后，把 `NodeInfo`（GUID、类型、端口数）、`PortInfo`（物理状态、链路速率/宽度能力、LID 配置）、`SwitchInfo` 等属性打包进响应 SMP 还给 SM，SM 据此在内存里拼出一张带权重的**全网拓扑图**。',
          '`职责二：分配 LID、设 SM LID 与 Subnet Prefix / GID / P_Key`：拿到拓扑后 SM 给每个 CA（Channel Adapter，HCA 端口）端口和交换机端口分配 **16-bit LID**（Local ID，子网内唯一，如 `0x0001` 起递增），同时指定**本 SM 自己的 SM LID** 写进各端口属性，让全网设备都知道「有事把管理包往哪个 LID 寄」。OpenSM 默认维护 `guid2lid` 缓存并**尽量保留已有合法 LID**（`reassign_lids=false`），只有新端口或被强制参数 `-r` 指定时才重新分配——这能减少重扫时对存量连接的扰动（开启 `LMC > 0` 时还会给每个端口分配 `2^LMC` 个连续 LID 供多路径分流）。同时 SM 给端口设置 **Subnet Prefix（子网前缀）**（默认 link-local 前缀 `0xfe80000000000000` 即 `fe80::/64`），配合各端口 GUID 派生出 **GID**（128-bit Global ID），并把分区隔离密钥 **P_Key** 表下发到端口（默认分区常见 `P_Key = 0x7fff`，配 full/limited 成员权限）。',
          '`职责三：计算路由、生成并下发 LFT（以及 SL2VL / QoS）`：有了拓扑图和 LID 分配，SM 内部的**路由引擎**开始算路：从任意源 LID 到任意目的 LID 该经过哪些交换机端口？OpenSM 默认路由引擎是 **minhop**（最小跳数优先），也可配置 `updn`（Up/Down 单调路由）、`ftree`（Fat-tree 专用无死锁路由）、`lash` 等算法保证路径短且不形成信用死锁环。算好路径后，SM 把每台交换机自己需要的那张 **LFT（Linear Forwarding Table：目的 LID → 出端口）** 拆成表块，封装成 `AttributeID` 指向 LFT 的 Set SMP 发给对应交换机的 SMA；交换机的 SMA 收到后把表项写进交换 ASIC 的转发表存储区，并回复响应 SMP。除了 LFT，SM 还会（在开启相应选项时）下发端口 **P_Key 表**、**SL2VL 映射表**、VL 仲裁权重与拥塞控制参数（注意 OpenSM 的 QoS `-Q` 与标准 `--congestion-control` 选项在默认配置下都是**关闭**的，其中 CC 在标准 OpenSM 里还标为 EXPERIMENTAL，现网常以 UFM/CCM 配置为准）。',
          '`职责四：端口状态机控制与周期 / 事件监控`：SM 直接决定一个 IB 端口能不能进入工作状态。IB 链路端口状态机主要经历 **Down → Initializing → Armed → Active**（初始化阶段 SM 设置子网前缀、LID 与链路参数，链路训练完成并收到配置后进入 `Armed` 武装态——可以转发 SMP 管理包，再推进到 `Active` 激活态——允许收发普通业务数据包）。这就是为什么你跑 `ibstat` 排障时最关注四行：`State: Active`（若卡在 `Init` 说明端口完成了物理链路初始化但 SM 还没把它推到 Active 或没给 LID）、`Physical state`、`Rate`（如 400 Gb/s）以及 `Base lid` 与 `SM lid`。日常运行期 Master SM 也不会睡觉：它会按**周期 sweep**（OpenSM 默认 `-s` 是 **10 秒**，设 `-s 0` 关闭周期扫描）定期复核拓扑，同时监听设备发来的 **Trap（陷阱通知）** 异步事件（如端口 Link Down/Up），一旦发现拓扑变化就重跑受影响区域的发现、路由计算与 LFT 更新。由于管理 SMP 跑在 **VL15**（不受普通数据 VL 信用流控限制），OpenSM 专门用 `--maxsmps`（默认 `4`）限制同时在网未完成的 SMP 数，防止海量 SMP 挤爆子网管理通道。',
          '`数据面独立性：SM 不在转发路径上，以及游戏内 policy.smEnabled 的真实规则`：SM 是控制面而**不是数据面一跳**——这是理解 IB 高可用最重要的一条。当 LFT 和 LID 已经写进各交换机 ASIC 之后，哪怕 Master SM 进程暂时卡死或重启，**已经在跑、且物理路径完好的 RDMA 连接仍然按已下发的 LFT 满速转发**，新包根本不需要去问 SM 该走哪个端口；真正受影响的是「增量和变化」：新加的设备分不到 LID、未扫过的端口无法 Active、断链后 LFT 无人更新导致原本走坏链路的路径变黑。映射到游戏里的精确逻辑：① `policy.smEnabled` 默认 `true`；当切换制式到 `RoCEv2 / RoCEv1 / UET`（界面按钮或 `set fabric`）时 `smEnabled` 会自动变成 `false`（因为以太网不需要 SM），切回 `InfiniBand` 时自动恢复为 `true`；② 若从未完成过 SM 扫描（`smReady=false`、NIC 的 `lid=0xffff`），跨机 IB 路径无法建立；③ 当拓扑连线/设备结构发生编辑改动后，仿真内核检测到结构签名变化会把 `smReady` 置为 `false` 并在事件流提示「存量已建连接在已下发到 ASIC 的 LFT 上可继续运行；但新 QP/新路径需要 SM 重新扫描拓扑并下发 LFT」；④ 按 `U`、跑 `opensm`、点「运行 Subnet Manager」按钮（或点 IB 交换机检查器里的「运行 SM 扫描下发 LFT」）会把 `smEnabled` 置回 `true` 并启动一次约 **3 秒** 的完整 sweep，扫描中约 1.2 秒后开始渐进分配 LID，满 3 秒打印 `SUBNET UP` 完成 LFT 下发。',
        ],
      },
      {
        heading: '2. 数据面与控制面：数据如何流过它',
        paragraphs: [
          '先看 SM 自己的「流量旅程」——注意它全程都是**管理报文**而不是业务数据：假设 SM 刚计算好目的 LID `0x0023` 应该从 Leaf-5 的端口 8 出去，SM 在内存中构造一条 SMP MAD（OpCode 为 Set、Management Class 为 Subnet Management、`AttributeID` 为 LinearForwardTable、`AttributeModifier` 指明 LFT 块偏移、数据区填 16-bit 端口号 `8`），打上 SM 自己的 LID 作为 `SLID`、目标 Leaf-5 的 LID 作为 `DLID`、`VL` 设为 **15**（若跨未知 LID 区域则先用 Directed Route 指定端口路径）→ 包进入子网，沿途 IB 交换机看到 `VL=15` 时**按最高优先级处理并且不做普通数据 VL 的链路信用检查**（这就是管理包能穿透拥塞子网送达的原因，也是为什么需要 `maxsmps` 限速）→ 到达 Leaf-5，Leaf-5 看到目的 `QP0` 且不查业务 LFT 转发到外部，而是把包递交给内部的 **SMA 状态机** → SMA 解析 MAD 头部与 AttributeID，把 `LFT[0x0023] = 8` 写入 ASIC 的线性转发表对应偏移 → 生成响应 SMP 沿原路或目的 LID 路由回传给 SM，SM 确认该表项写入成功。除了写表，SM 还会通过写 `PortInfo` 的 `PortState` / `SubnetPrefix` / `P_Key` 等属性把端口状态一步步从 `Initializing` 推到 `Armed` 再推到 `Active`。',
          '再看业务数据的旅程——**它从起点到终点一次都不碰 SM**：服务器 A 的应用在 `Verbs` 建连阶段（控制面）已经拿到了目的地址信息（例如通过 RDMA-CM、SA PathRecord 查询 QP1/GSI，或者应用手动 OOB 交换拿到了 `DLID` 与 `dgid`），把本端 QP 推进到 `RTS` 后发起一条 `RDMA_WRITE`。业务数据包带着 `LRH(DLID=0x0023, SLID=A 的 LID, VL=映射后的 VLx)` 从 A 的 HCA 发出 → 进入源 IB Leaf 数据面端口 → Leaf ASIC **查自己已经存好的硬件 LFT**，查得 `LID 0x0023` 对应出端口 8 → 放入端口 8 的 VLx 队列，拿到该 VL 的链路信用后发出（重算 VCRC）→ 经过 IB Spine（同样查自己的硬件 LFT）→ 到达目的 IB Leaf（同样查 LFT 从接 B 的端口送出）→ B 的 HCA 按 BTH.DestQP 接收并 DMA 落内存。整条数据面里没有任何一个包去问 SM「请问我该怎么走」——**SM 只在慢速管理通道上负责写地图（LFT），司机（交换机 ASIC）一旦拿到地图就自己开车**。把这个原理吃透，你就能一眼看穿「SM 卡了一下，训练为什么没立刻挂」「拔了一根线，为什么老流还在跑、新建流却失败了」这两类看似矛盾的现象。',
        ],
      },
      {
        heading: '3. 在游戏里如何观察与动手实验',
        bullets: [
          '从零未初始化子网看到 SUBNET UP：用「搭建」Tab 搭一个小型纯 IB 网络（放一台 `IB Leaf`、一台 `IB Spine`，用「编辑交互模式」里 `连线` 拉 `ib` 线连接它们，并给两台服务器 HCA 各拉一条 `ib` 线到 Leaf）。此时运行 `ibstat` 看端口 `State`（非 Active）与 `Base lid: 0xffff`、`SM lid: 0x0`；点选任意 HCA 或 Leaf 在右侧「检查」Tab 看「端口 LFT / 转发表」显示 `未下发`，尝试发起「跨机 GDR 测试」观察它因未分配 LID 失败。随后按 `U` 键（或按 反引号键 输入 `opensm`，或去「流量」→「路由、拥塞与网络制式」点「运行 Subnet Manager」按钮），观察 3 秒扫描动画（金色 `SMP (VL15)` 包从 SM 悬浮控制台飞向各设备）后重跑 `ibstat`，看到 `State: Active`、非 0 的 LID 和 `SUBNET UP` 事件日志，再重跑刚才失败的 GDR 测试确认打通。',
          '「存量照跑、新流暂停」LFT 独立性实验（强烈推荐）：在完成一次 SM 扫描（IB 网络已通）后发起一条持续跨机 `RDMA Write 压测`。然后按 `2` 切到连线模式，**在不拔掉当前活跃流所在线的前提下**给拓扑增加一根新的 IB 链路（例如把另一台空闲 HCA 连到某台 IB Leaf）——观察事件流立刻弹出警告：「拓扑连线已变更：IB 子网 LFT 与新物理拓扑不同步，新网络流暂停建立」，并注明存量已建连接在已下发到 ASIC 的 LFT 上可继续运行！此时你去左侧「流量」新发起一条跨机流会失败/受阻，而老流还在跑；按 `U` 等 3 秒完成新扫描后，新流即可正常建立（`Ctrl+Z` 可撤销刚才的连线编辑）。',
          '第 3 关「RDMA 点火仪式」第 ① 步与 SM 联动：进入第 3 关 `m3-verbs-ignite`。进入瞬间观察事件流中的警告「IB 子网尚未运行 Subnet Manager」，终端跑 `ibstat` 确认 LID 为 `0xffff`（游戏控制器在载入此关时特意把子网打成未初始化现场）。在右侧切到「Verbs」Tab，尝试手动把两端 QP 点按钮推进到 RTR，阅读弹出的提示（`推进 RTR 前必须先运行 SM 使端口 Active`）；随后点击该 Tab 顶部「分步建连引导」区的 **① 启动 SM (IB)** 按钮，等状态提示扫描完成（约 3 秒、`LID 与 LFT 就绪`）后，再按顺序点 **② 交换名片**、**③ 两端到 RTS**、**④ 投递 B 的 Recv**（其中第 ② 步默认是 `OOB 带外` 模式，可切 `RDMA-CM` 对比），最后在下方「WR 构造器与 Doorbell」选 `RDMA_WRITE_IMM` 点「写入 WQE + 敲 Doorbell」，去左侧「任务」Tab 点「检查任务完成 / 验收」。',
          'SM 悬浮实体与「不插网线」规则验证：在「搭建」→「设备调色板」里点击 `Subnet Manager`（`opensm 管理节点`）向拓扑添加一个 `sm` 设备并选中它，按 `F` 聚焦镜头，近距离看它的琥珀金六边形底座与悬浮圆环造型（顶栏「图层」开启「设备标签」可看到它的名称与标签）。按 `2` 或点击「连线」按钮尝试从它拉线到任意 Leaf 或 NIC，阅读规则拦截提示（SM 不占用物理数据链路端口、无需连接数据网线）。再在「编辑交互模式」切到 `删除` 按钮（或「检查」Tab 底部「删除此设备」二次确认）把这个 SM 模型删掉后按 `U`：你会发现扫描照样顺利完成，金色 SMP 动画自动改用一台 IB Spine 或 IB Leaf 作为可视起点向外发散——直观证明**真正干活的是扫描/管理逻辑（SM 进程），而不是 3D 里那个六边形底座在转发数据包**（按 `Ctrl+Z` 可撤销删除恢复模型）。',
          'SM 扫描与 ibdiagnet 诊断的边界对比：在已配置好的 IB 子网中，按反引号键（Esc 键下方）打开仿真终端依次执行 `opensm`（或 `sm scan`）、`ibstat`、`ibdiagnet`（也可点顶栏「图层」→「拓扑连通诊断」的「运行诊断扫描」按钮）。对比三者行为：`opensm` 是管理控制动作（重新发现并下发 LID/LFT、约 3 秒完成 sweep），`ibstat` 是只读查看端口当前地址与状态快照，`ibdiagnet` 则运行约 2.2 秒的全网链路与 BER/FEC 诊断扫描并生成健康报告（只读诊断不改路由配置）。观察它们各自在事件流里打出的日志类型（`sm` 类与诊断类）。',
        ],
      },
      {
        callout: {
          tone: 'red',
          title: '误区：「SM 是数据包必须经过的一台中心交换机」或「IB 网络和 RoCE 一样，没跑 SM 也能跨机传」',
          text: 'SM 不在任何业务 RDMA 包的逐跳转发路径上，把它想象成「所有包都要先发给 SM 问下一跳」是经典的概念混淆——IB 交换机查的是自己本地 ASIC 里的 **LFT**。另一个方向的误区同样致命：以为物理链路亮灯（`Link Up`）就代表 IB 网络可用——IB 与以太网不同，**没有 SM 分配 LID 并把端口推到 Active，跨机 IB 通信就是不通的**（端口停在 `Init`、`lid=0xffff`）。而 RoCE 则反过来：RoCE 跑在 IP 以太网上，根本没有也不需要 SM，你在 RoCE 网络里按 `U` 只会收到一条「无需运行 SM」的提示。',
        },
        bullets: [
          '常见误判 ①：以为 SM 宕机 = 全网训练立刻中断——只要拓扑不变，已经下发到交换机的 LFT 会继续转发存量数据流；真正的风险是新流无法寻址、故障无人重路由和端口状态无法更新。',
          '常见误判 ②：改了拓扑连线却不重新跑 SM——IB 的 LFT 不会自动跟着物理插拔学习更新，游戏内结构变更后系统会把 `smReady` 置回 `false` 并暂停新网络流建立，必须按 `U` 重新扫描。',
          '常见误判 ③：把 SMA 和 SM 当成同一个东西——SM 是全网只有 Master 在发号施令的控制者；SMA（Subnet Management Agent）是**每一台** HCA 和 IB 交换机里都内嵌的、负责收 SMP 并执行本地改 LID/写 LFT 的代理。',
        ],
      },
    ],
    sources: [
      {
        label: 'InfiniBand Trade Association（IBTA）官方站',
        url: 'https://www.infinibandta.org/',
        note: '查阅 IBTA Volume 1 中 Subnet Management（SM/SMA、SMP/MAD、LID、LFT、Port State Machine）章节',
      },
      {
        label: 'OpenFabrics Alliance 社区',
        url: 'https://www.openfabrics.org/',
        note: 'OpenSM（linux-rdma/opensm）开源实现与 rdma-core / 管理工具生态入口',
      },
      {
        label: 'NVIDIA Networking 官方文档门户',
        url: 'https://docs.nvidia.com/networking/',
        note: '检索关键词：UFM（Unified Fabric Manager）、OpenSM 配置、InfiniBand Subnet Manager 部署与主备冗余',
      },
    ],
  },
  {
    id: 'hw-cables',
    category: '硬件图鉴',
    title: '线缆、光模块与链路介质',
    subtitle: '五种 LinkMedium 物理形态：铜走线、背板、DAC/AOC、光模块拉环与 SEM 颜色编码',
    tags: ['线缆', '光模块', 'DAC', 'AOC', '背板', '铜互联', 'LinkMedium'],
    related: ['nvlink', 'infiniband', 'roce', 'topology', 'frontier'],
    blocks: [
      {
        heading: '速览：定位与典型参考量级',
        specs: [
          {
            label: '介质枚举',
            value: '5 种 LinkMedium',
            hint: '涵盖机内与跨机的五类物理链路',
          },
          {
            label: '铜互联主场',
            value: '板内与机柜短距',
            hint: 'PCIe/NVLink 背板与 DAC，低功耗低延迟低成本',
          },
          {
            label: '光互联主场',
            value: '跨机柜中长距',
            hint: '光模块 + 光纤突破铜的插损与距离天花板',
          },
          {
            label: '流光颜色',
            value: '琥珀/青/浅蓝/紫/天蓝',
            hint: '游戏 SEM 语义色分别对应五种 LinkMedium',
          },
        ],
        paragraphs: [
          '线缆和光模块在仿真建模里常被当成一根「没有损耗的抽象边」，但在真实机房里它们往往占掉半个网络硬件预算和大部分故障工单：一根插损超标的铜线、一个端面脏污的光模块、一个错配的 DAC 速率等级，就能把 800G 端口压成半速甚至让整条链路反复 `Flap`。在游戏里，物理连接由 `Link.medium`（5 种 `LinkMedium` 之一）与 `speedGbps`、`lanes`、`health`、`ber` 等字段共同描述——**协议制式（policy.fabric）和物理线缆介质（link.medium）是两回事，改制式不会替你换线！**',
        ],
      },
      {
        figure: 'hw-cables',
        caption: '图：五种链路介质对照图——机内 PCIe/NVLink 铜走线与背板连接器、CPU 间 UPI 片间链路，以及外部 DAC 铜缆、AOC 有源光缆与插着彩色拉环 OSFP 光模块的光纤跳线。',
        paragraphs: [
          '把这张介质图和游戏 3D 场景对照着看，你会发现游戏里把「看得见的外线」分成了两大类画风。第一类是**藏在服务器机箱里面的细线/走线**：琥珀色的 `pcie` 线（连接 GPU、CPU、PCIe Switch、NIC、Storage）、青绿色的 `nvlink` 线（连接 SXM GPU 与 NVSwitch 的基板/背板走线）以及两颗 CPU 之间的浅蓝色 `smp` 线（UPI/xGMI 片间互联）——它们默认在关闭「机箱顶盖」后看得最清楚。第二类是**暴露在机箱外部、横跨机架空间的粗线缆**：紫色的 `ib` 线（从 HCA 尾部紫色光模块拉到 IB Leaf）和天蓝色的 `eth` 线（从网卡拉到 ETH Leaf，链路里还能看到蓝色拉环的光模块笼）。',
          '点选任意一根线缆（点击链路或检查器里「端口与连接」的某一行），右侧链路详情视图顶部的彩色徽标会写明介质类型（`PCIe`、`NVLink`、`SMP`、`InfiniBand`、`Ethernet`），中间大字给出「当前单向有效速率」（= 标称速率 × `health`），下方列出 `lanes / 代次`（如 `16 · PCIe Gen5` 或 `4 · NVLink Gen4`）以及 `MPS / MTU` 和 `BER`——物理层信息全集中在这里。',
        ],
      },
      {
        heading: '1. 内部结构与关键部件',
        bullets: [
          '`pcie` 介质：PCIe 板级铜走线与高速铜缆（琥珀色）：在服务器主板上，PCIe 信号通过 PCB 上的**高速差分微带/带状铜走线**连接 CPU Root Port、PCIe Switch 与各插槽金手指；在大型 8 卡 PCIe 机型里，为了把 PCIe Switch 和远离主板的 GPU/NIC 连起来，也会使用**机内 PCIe 高速铜线缆 / 飞线模组**（对应 3D 里琥珀色 `pcie` 线，`SEM.pcie = #f5a623` 琥珀、线缆本体色 `#9a6430`）。PCIe 是一种点对点串行链路，一条 lane 就是一对独立 TX/RX 差分线（`x16` 即 16 lane 条带化），Gen5 达 `32 GT/s` NRZ、Gen6/7 进入 PAM4 + FLIT/FEC。随着信号频率翻倍，PCB 介质损耗（介电损耗）与铜箔趋肤效应、连接器插损随距离急剧上升——这就是为什么 PCIe 信号在机箱内几厘米到几十厘米走线就到了极限，稍远就需要 **PCIe Retimer（重定时器，把衰减抖动的信号在物理层恢复成干净时钟数据重新发出，还能支持更长铜缆甚至光延伸）**。在游戏规则里，`pcie` 介质只允许连接机内 PCIe 设备（GPU/CPU/PCIeSwitch/NIC/Storage）。',
          '`nvlink` 介质：NVLink 机内走线与机架铜互联背板（青绿色）：NVLink 互连追求的是极致的短距高带宽与低延迟（NVLink4 每条链路双向 50 GB/s、单向 25 GB/s，单 GPU 18 条聚合成 450 GB/s 单向；NVLink5 翻倍到 900 GB/s 单向）。它用高通道密度的差分对跑在 **SXM 基板高速走线、GPU↔NVSwitch 板内连接器、以及 NVL72 机架的 NVLink 铜缆背板**上（游戏 `SEM.nvlink = #22f3c5` 青绿色，线缆本体 `#1d6f6c` 深青）。**GB200 NVL72 之所以在机架内死磕铜互联背板而不全上光纤，核心是一笔物理与经济性账**：单机架 72 GPU 距离近（背板/铜缆几米内可达），而铜链路的**每比特能耗（pJ/bit）比可插拔光模块低一个数量级、延迟更低（省去电→光→电转换与 DSP 开销）、成本和故障点更少**——72 GPU 全互联若用光模块需要成千上万根光纤和海量激光器，光电转换功耗与光模块失效率会直接吃掉 NVLink 扩展性的红利。游戏连线规则限定 `nvlink` 只能连接 `GPU↔NVSwitch`、`NVSwitch↔NVSwitch` 或 `GPU↔GPU`，且两端 `nvlinkGen` 必须一致。',
          '`smp` 介质：CPU 间 UPI / xGMI 片间高速链路（浅蓝色）：`smp` 链路在物理上是两颗 CPU Socket 之间的**板级高速差分走线**（双路服务器同一块主板上走线直连），在刀片/多板系统中也可能通过背板连接器延伸到另一块主板；它承载的是 Intel **UPI（早期 QPI）** 或 AMD **Infinity Fabric / xGMI** 协议，负责跨 Socket 的缓存一致性目录/侦听（snoop）同步、远端内存读写转发和跨 socket 的 PCIe MMIO/DMA 转发（游戏 `SEM.smp = #7dd3fc` 浅蓝色）。SMP 带宽比内存控制器本地 DDR5 带宽低、延迟也更高，这就是为什么跨 Socket 的 PCIe P2P 被标成 `SYS`、吞吐大打折扣的原因。在游戏连线规则里，`smp` 是**唯一一种严格限制两端只能是 CPU ↔ CPU** 的介质（规则原话：smp 链路仅允许连接两个 CPU Socket）。',
          '`ib` 介质：DAC 铜缆、AOC 有源光缆与光模块 + MPO/光纤（紫色）：外部 InfiniBand 链路（游戏 `medium = "ib"`，`SEM.ib = #a78bfa` 紫色流光、线缆本体 `#3b2d6b` 深紫，只允许 NIC 与 `ibLeaf`/`ibSpine` 之间互连，含 NIC↔NIC 背对背直连）在物理层主要有三种选择：① **无源 DAC（Direct Attach Copper，直连铜缆）**——铜缆两头直接焊/压着无源的 QSFP/OSFP 接头，**里面没有激光器和 DSP**，所以功耗极低（线端功耗几乎为零，只有主机 SerDes 耗电）、价格最便宜、延迟最低；代价是又粗又硬（高速率下直径大、弯曲半径受限）且信号衰减快，只适合机柜内部或相邻机柜 **1–3 米级** 的短距离跳线。② **AOC（Active Optical Cable，有源光缆）**——把 VCSEL 激光器和光接收引擎直接集成在线缆两端接头的壳子里，光纤与接头做成不可拆分的一体线：比 DAC 轻得多、细得多、抗电磁干扰且能跑几十米，但光纤或接头坏了得整根更换。③ **可插拔光模块（如 QSFP112 / OSFP）+ 独立光纤跳线**——交换机面板上插可热插拔的 OSFP 模块（IB 常用紫色拉环标识），再插 MPO 多芯光纤连接器或双工 LC 跳线：光纤部分坏了只换跳线、模块坏了只拔模块，布线距离从几十米到数百米/公里级。**光纤接口小知识**：800G SR8 等多模模块以及 DR8 等并行单模模块常用 **MPO-16 / MPO-12** 多芯并排接口（一芯收/一发按 lane 分配），而 FR4/2×FR4 等波分复用单模模块把多波长复用到一根纤芯对上，因此用**双工 LC** 接口——看到 MPO 头别以为「线粗就是多模」，并行单模 DR 同样用 MPO！',
          '`eth` 介质：同物理层趋势下的 RoCE 链路、SerDes 速率、FEC 与 800G 散热挑战（天蓝色）：以太网物理链路（游戏 `medium = "eth"`，`SEM.eth = #38bdf8` 天蓝色流光、线缆本体 `#163c66` 深蓝，只允许 NIC 与 `ethLeaf`/`ethSpine` 之间互连）在布线介质选择上**和 IB 高度同源**：同机柜短距用 DAC、跨相邻柜用 AOC、跨机房主干用 OSFP/QSFP-DD 可插拔光模块加光纤。400G 以太网主流是 `4×100G` PAM4 SerDes（400GAUI-4），800G 走向 `8×100G` 或新一代 `4×200G` PAM4 SerDes——在 100G/lane 和 200G/lane PAM4 这一层，**IB NDR/XDR 与以太网 400G/800G 共享几乎相同的物理层 SerDes 速率演进和 RS-FEC（Reed-Solomon 前向纠错）开销**：PAM4 眼图只有 NRZ 的三分之一高、信噪比严苛，必须依赖 FEC 把原始误码率（`ber` 字段，pre-FEC）纠正到系统可接受的极低水平，但 FEC 解码也带来固定的额外延迟与功耗。真正头疼的工程挑战是**功耗与散热**：400G 光模块单只功耗常在 8–12W 级，800G OSFP 光模块功耗普遍跳到 **15–20W+** 量级——一台 64 口满插 800G 光模块的交换机，光模块功耗加起来就能超过 1 kW（快赶上一颗 CPU 的功耗）！这迫使交换机面板把 OSFP 笼子做成带密集散热鳍片的「riding heatsink（骑乘式散热器）」并加大系统风扇风量（甚至推动 LPO 线性直驱光模块、CPO 光电共封装路线，在游戏百科「前沿」章节也有延伸）。',
          '`拉环颜色的工程意义与游戏内颜色 / 粗细双编码`：在真实机房，可插拔光模块末端那个塑料或金属小拉手叫 **拉环（pull tab / bail latch）**——拔模块时拉它解锁卡扣，日常运维人员更把它当「**一眼识别链路用途的色标**」：不同网络域（如 IB 计算网、RoCE 计算网、存储网、管理网）在布线规范里规定使用不同颜色的拉环、标签或扎带（例如本项目设定的 IB 紫、RoCE 蓝、SuperNIC 青），在几百根外观一模一样的黑色光纤里巡检时能大幅降低插错口的概率。**但要注意：拉环颜色是厂商/数据中心的工程与运维管理惯例，不是 IEEE 802.3 或 IBTA 强制规定的协议标准**——不同厂商默认配色可能不同，真机核对身份永远以端口标签、光模块 EEPROM 型号（查询 DOM/模块信息）与交换机端口状态为准。在游戏里则有一套严格统一的**双层视觉编码**：① **颜色编码（语义色 SEM）**：流动的数据包与流光严格按 `LinkMedium` 上色——`pcie` 琥珀 `#f5a623`、`nvlink` 青绿 `#22f3c5`、`smp` 浅蓝 `#7dd3fc`、`ib` 紫 `#a78bfa`、`eth` 天蓝 `#38bdf8`（线缆静态本体色则比流光更深暗，突出「管子里的光在跑」）；② **粗细编码（几何半径）**：游戏给不同介质的线缆本体与流光管道设置了不同粗细档位（源码 `MEDIUM_CABLE_RADIUS` 中机内细线 `pcie ≈ 0.028`、`nvlink ≈ 0.034` 较纤细，外部网络线 `smp ≈ 0.055`、`eth ≈ 0.066`、`ib ≈ 0.07` 明显更粗更醒目），方便你在复杂全景里一眼区分「机箱里的细铜线」和「连接服务器的骨干网线」——不过**具体速率数值请以链路检查器的 speedGbps（标称速率）为准**，粗细不是线性的 Gb/s 刻度尺。',
        ],
      },
      {
        heading: '2. 数据面与控制面：数据如何流过它',
        paragraphs: [
          '不论走铜还是走光，一串 0/1 比特从源芯片发到目的芯片都要走完一条「物理层接力」旅程：源端 ASIC / HCA / GPU 的 **SerDes** 把并行数据流转成高速串行符号流（NRZ 或 PAM4）并插入编码/FEC 冗余 → 驱动器把电信号注入物理介质：板内 `pcie` / `nvlink` / `smp` 走 PCB 铜走线与连接器（有介质损耗与反射），DAC 走双轴铜缆（Twinax），而 AOC 或光模块+光纤则由激光器把电比特调制成**光脉冲**在纤芯内靠全反射低损耗传输、到对端再由光电探测器还原成电流 → 目的端口 SerDes 接收、CDR 时钟恢复、FEC 纠错后解串出链路层帧交给 ASIC。在这条物理旅程里，**数据面每一比特都在做的硬件动作**是编码/调制、驱动放大、介质传播、光电转换（光链路专属）、时钟恢复与 FEC 纠错；一旦介质弯折过度、端面脏污或老化导致误码率（`ber`）上升，纠错与重传开销立刻反映在 `health` 和吞吐上。与之对应的「控制面慢速但关键动作」则是链路的**初始化训练与监控**：PCIe 靠 LTSSM 状态机互发 TS1/TS2 训练序列谈出 `LnkSta` 的实际速率与宽度（谈崩了就从 Gen5 x16 掉到 Gen4 x8），网络端口上电做 PAM4 SerDes 均衡训练并由交换机读取光模块 EEPROM 识别类型、通过 DOM 实时监控温度与收发光功率——握手成功后链路才进入稳定的 `up` 状态持续跑数据。下表把 4 种典型物理承载放到一起对照。',
        ],
        table: {
          headers: ['物理承载形式', '典型应用场景', '距离 / 功耗 / 成本特征', '游戏中对应与注意点'],
          rows: [
            [
              '板级 PCB 铜走线 / 背板连接器',
              '机内 PCIe 插槽、SXM GPU↔NVSwitch 基板、CPU 间 UPI 与 NVL72 铜背板',
              '厘米到数米级；功耗最低（无模块耗电）、延迟最低；随速率升高插损急剧上升',
              '游戏内 `pcie`（琥珀）、`nvlink`（青绿）、`smp`（浅蓝）链路原型；NVSwitch 不可插 PCIe',
            ],
            [
              '无源 DAC 直连铜缆',
              '同机柜内服务器 HCA → ToR/Leaf 或相邻柜极短距离 400G/800G 互连',
              '常见 1–3 m 级短距；线端无激光器、功耗近零、成本最低；线身粗硬弯曲半径大',
              '外部 `ib` / `eth` 短链路的现实原型；不同速率档位需匹配 DAC 等级',
            ],
            [
              'AOC 有源光缆',
              '跨机柜中短距预端接互连（机房不希望现场熔纤/配模块时）',
              '常见数米到数十米；两端光引擎与线一体，比 DAC 轻、抗电磁干扰；坏了整根换',
              '外部 `ib` / `eth` 链路的现实原型；同样占一个完整的交换机 OSFP/QSFP 端口',
            ],
            [
              '可插拔 OSFP 光模块 + 光纤跳线',
              '跨机柜 / 跨机房主干布线，机房结构化布线标准方案',
              '数十米到数公里；模块可单独热插拔更换；800G 模块单只功耗 15–20W+，前面板散热压力大',
              '对应 3D 模型里的银色 OSFP 笼子与紫/蓝拉环；SR 多模/DR 并行单模常用 MPO，FR 常用双工 LC',
            ],
          ],
        },
      },
      {
        heading: '3. 在游戏里如何观察与动手实验',
        bullets: [
          '五种颜色介质逐个认亲：顶栏「预设」分别载入「HGX H100 单机解剖」（看机内 `pcie` 与 `nvlink`）和「PCIe 双路迷宫」（额外看两颗 CPU 之间 `smp` 浅蓝线）以及「IB Fat-tree 集群」（看外部 `ib` 紫色线），也可切到 RoCE 看 `eth` 蓝色线。顶栏「图层」里开启「链路几何」「设备标签」「流量光带」，关闭「机箱顶盖」，点击每种颜色的线，在右侧链路详情顶部核对介质徽标与 `MPS / MTU`：你会发现只有 `PCIe` 介质下方会多出「PCIe 理论带宽拆解」卡片，而 `InfiniBand` 介质在「双向全双工通道」里显示的是 `VL` 与 `信用剩余`。',
          '亲手改链路速率与 PCIe 宽度看协商与带宽变化：左侧切到「搭建」Tab 顶部的「编辑交互模式」卡片，下面有「链路速率 (Gb/s)」输入框与 `200G / 400G / 800G` 芯片、`Gen4 / Gen5 / Gen6 / Gen7` 芯片以及 `PCIe lanes / 链路宽度` 的 `x8 / x16` 芯片。选中一条机内 PCIe 链路后先点 `Gen5` + `x16` 看右侧链路的 `speedGbps` 与「PCIe 理论带宽拆解」Raw 值，再改点 `Gen4` 或 `x8`，对比原始速率如何按 `GT/s × lanes / 8` 成倍变化；终端跑 `lspci -vvv` 对照 `LnkCap` 与 `LnkSta` 的差异（选中的链路配置与设备链路协商的区别以仿真提示为准）。实验完按 `Ctrl+Z` 一键撤销恢复。',
          '误码劣化、抖动 Flap 与半速链路注入：点选一条外部 `ib` 或 `eth` 光纤链路，在右侧「链路健康度与故障注入」里依次试验：`误码劣化`（BER 显著恶化，观察 `BER / 优先级` 一行与重传占比上升）、`抖动 Flap`（链路状态在 `UP / DOWN / FLAPPING` 间跳动——若发生在 IB 网络，拓扑可用性变化后可能需按 `U` 重新确认子网状态）、`50% Fail-slow`（`health` 变成 50%，「当前单向有效速率」减半）和 `链路断开`（`status` 变 `down` 红标）。每次注入后跑 `ibdiagnet`（或点顶栏「图层」底部的「运行诊断扫描」按钮）体验诊断工具如何揪出坏线，最后点 `100% 正常` 恢复全部健康状态。',
          '物理介质与协议制式不匹配排雷：先在「IB Fat-tree 集群」预设下进入「流量」→「路由、拥塞与网络制式」，把网络传输制式点成 `RoCEv2`（或在终端执行 `set fabric rocev2`）。观察界面立刻提示「注意：物理链路介质仍需与制式匹配（IB 介质跑 IB，以太介质跑 RoCE/UEC）」，终端里 `set fabric` 的返回值更详细——它会列出当前 `ib` medium 有多少条、`eth` medium 有多少条并给出「严重警告：物理线缆介质与制式不匹配！本仿真不会篡改物理 medium 假装正常！」。此时用左侧「搭建」的「骨干拓扑一键构建」重新生成对应介质的外部骨干（按钮会「保留机内硬件，替换外部交换层」自动换线），再 `set fabric rocev2` 跑一次看到「物理链路介质检查：与当前制式匹配」的确认。',
          '布线介质成本账与连线介质规则训练营：在「搭建」→「编辑交互模式」里把「连线介质识别」从默认的 `auto · 自动识别` 手动改成 `PCIe`、`NVLink`、`SMP 节点内`、`InfiniBand` 或 `Ethernet / RoCE`，进入 `连线` 模式故意拿错介质去连不同设备，验证 5 条硬规则（如 PCIe 不能接外部交换机、NVLink 只能接 GPU/NVSwitch 且代际须一致、SMP 只能 CPU↔CPU、IB 和 ETH 交换机不能互插对方介质、SM 不能拉任何数据线，随时按 `Esc` 取消连线）。另外用「骨干拓扑一键构建」在 `Fabric 链路速率` 为 `200 / 400 / 800 Gb/s` 时各生成一次相同收敛比的骨干，观察「拓扑体检摘要」里「成本积分」与生成通知里的「网络预算积分变化」差异——体会高速光互联硬件与线缆的造价梯度。',
        ],
      },
      {
        callout: {
          tone: 'amber',
          title: '误区：「只要接口能插上 / 把协议制式切过去，IB 光纤就能跑 RoCE，PCIe 也能拉去连 Leaf」',
          text: '物理介质（`link.medium`）、接口电气/光学标准与协议制式（`policy.fabric`）是三件绑死的事：IB 交换机端口运行 IB 链路层（LRH/LID/LFT），根本不认识以太网帧；PCIe 差分对不能插到外部交换机的 OSFP 光口上；SMP 是 CPU 专用一致性链路。游戏把这条物理定律做成了硬规则——连线介质不兼容时拓扑校验直接拒绝，`set fabric` 只改协议层标志并大声警告物理介质不匹配，绝不会「贴心地」帮你把线偷偷换掉。选错线，数据面一定不通。',
        },
        bullets: [
          '常见误判 ①：只看拉环颜色就断定对面是什么网——拉环色是运维管理惯例，工程上要靠 `link.medium`、端口配置和标签确认（游戏里则严格以 `SEM` 介质色为准）。',
          '常见误判 ②：以为 DAC 铜缆便宜就全屋铺满 DAC——400G/800G DAC 又粗又硬且距离超过 3 米左右信号眼图就崩了，跨机柜还得靠 AOC 或光模块+光纤。',
          '常见误判 ③：看到链路 `status = up` 就以为它能跑满标称带宽——链路可以同时满足 `up` 但 `health = 0.5`（Fail-slow 半速）或 `ber` 超标，永远结合「当前单向有效速率 = 标称 × health」一起看。',
        ],
      },
    ],
    sources: [
      {
        label: 'NVIDIA Networking 官方文档门户',
        url: 'https://docs.nvidia.com/networking/',
        note: '检索关键词：InfiniBand / Ethernet Cables and Transceivers、OSFP、QSFP112、DAC、AOC、NDR、XDR、800G 光模块功耗',
      },
      {
        label: 'PCI-SIG 官方规范入口',
        url: 'https://pcisig.com/specifications',
        note: 'PCI Express Base Specification 物理层 LTSSM、链路均衡与 Retimer / Optical Aware 扩展规范',
      },
      {
        label: 'IEEE 802.1 / 802.3 相关标准入口（IEEE 802 官方站）',
        url: 'https://www.ieee802.org/',
        note: '以太网物理层（802.3）400G/800G PAM4、FEC 与光纤介质标准工作组入口',
      },
    ],
  },
  {
    id: 'pcie-arch',
    category: '机内互连',
    title: 'PCIe 树与 TLP：从 RC 到信用池',
    subtitle: '点对点树、虚拟桥、BAR/IOVA、Posted/Non-Posted 与三种“完成”',
    tags: ['PCIe', 'TLP', 'BAR', 'IOVA', 'Posted', 'Credit', 'Replay'],
    related: ['hw-pcie-switch', 'hw-cpu', 'hw-gpu', 'pcie-perf'],
    blocks: [
      {
        heading: 'PCIe 是点到点链路组成的树，不是共享广播总线',
        paragraphs: [
          '每条 PCIe 链路只连接两个端口（上游口与下游口），一条 lane 是一对差分信号（独立 TX/RX，全双工），`x16` 就是 16 条 lane 条带化并行。Root Complex（RC）连接 CPU/内存子系统与 I/O 树；Root Port（RP）定义一个独立的 hierarchy domain。PCIe 规范只保证交换机层级内的 P2P 路由明确，跨 Root Port/跨 hierarchy domain 的 P2P 是否由 RC 转发是实现相关的（optional and implementation dependent）。',
          'PCIe Switch 在配置软件眼里不是一个单设备，而是“1 个上游端口（USP）+ 若干下游端口（DSP）+ 一组虚拟 PCI-to-PCI Bridge（Type 1）”。USP 朝 RC 方向，DSP 朝 Endpoint（EP）方向；EP（GPU、NIC、NVMe）是 Type 0 Function，既当 Requester 也当 Completer。交换机不能把一个 TLP 拆成更小的 TLP，但 RC 跨域转发 P2P 时允许拆包。Retimer 只在物理层重做信号整形与重定时，对枚举透明，不产生 Type 1 桥，也不做 TLP 路由。'
        ],
        figure: 'concept-pcie-tree',
        caption: '图：双路服务器 PCIe 树拓扑——CPU Root Complex / Root Port、PCIe Switch（1 USP + 多 DSP 虚拟桥）与下游 GPU / NIC 端点的连接关系，跨 Socket 经 UPI/xGMI 升级为 SYS 路径。',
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
    related: ['hw-pcie-switch', 'hw-gpu', 'pcie-arch', 'ops'],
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
    related: ['hw-nvswitch', 'hw-gpu', 'nccl'],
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
        figure: 'concept-nvlink-fabric',
        caption: '图：NVLink / NVSwitch 域拓扑对照——左：普通 HGX 本机 8 GPU 经多颗机内 NVSwitch 条带化互联；右：NVL72 通过机架 Switch Tray 与铜背板把 72 GPU 纳入同一 NVLink 域，跨域必须经 NIC/HCA 走 Scale-out。',
        paragraphs: [
          '把这张图与上面的参数表对照看：图左是普通 HGX 8 卡 SXM 机型，每台 GPU 的多条 NVLink 链路分散连到机内几颗 NVSwitch 上，形成封闭的「本机 NVLink 域」；跨出这台机箱，即便机柜里还有别的服务器，普通 HGX 也不能直接拉一根 NVLink 互联，必须落到网卡（HCA/NIC）转成 IB 或 RoCE 报文。图右是 NVL72 这类机架级 NVLink Switch System：交换芯片集中装在独立的 Switch Tray（交换托盘）里，GPU 通过机架铜背板把链路分到各交换平面，使 72 块 GPU 在同一套高带宽显存语义域内通信。看到图中两条域之间画的网卡与以太网/IB 交换机，就记住那条线才是真正的「跨域带宽悬崖」——机内 NVLink 是数百 GB/s 级单向，而单口 400G NIC 只有 50 GB/s 单向。',
        ],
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
    related: ['hw-nic', 'infiniband', 'roce'],
    blocks: [
      {
        heading: '对象关系与销毁逆序：谁引用谁，谁最后死',
        figure: 'concept-verbs-queues',
        caption: '图：RDMA Verbs 核心对象层级与队列模型——PD 保护域下的 MR（lkey/rkey）、AH、QP（SQ/RQ）与 CQ、SRQ 的引用关系及严格按依赖逆序销毁顺序。',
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
    related: ['hw-ib-leaf', 'hw-ib-spine', 'hw-sm', 'hw-nic'],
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
    related: ['hw-eth-leaf', 'hw-nic', 'congestion'],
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
    related: ['hw-eth-leaf', 'roce', 'routing'],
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
    related: ['hw-ib-spine', 'hw-eth-spine', 'hw-cables', 'routing'],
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
        figure: 'concept-clos-topology',
        caption: '图：两层 Folded-Clos（Spine–Leaf）与 Rail-optimized 布线对照——每台 Leaf 的一半端口下行接服务器 NIC、另一半上行全连所有 Spine；同色 Rail 轨号对应同组 Leaf。',
        paragraphs: [
          '对照上面 r²/2 的规模算式看这张 Clos 图：每一台下层 Leaf（叶交换机）并不和别的 Leaf 直接拉线，而是把所有上行口分别插到每一台 Spine（脊交换机）上——因此任意两台挂在不同 Leaf 下的服务器通信，路径都是固定的「源服务器 → 源 Leaf → 某一台 Spine → 目的 Leaf → 目的服务器」（跨 Leaf 必走 3 个交换机跳）。图中不同颜色的服务器接入线代表不同的 Rail（轨道）：如果第 0 号 GPU 对应的 NIC 都接进 Rail-0 的一组 Leaf，那么同轨通信在 Leaf 覆盖范围内甚至不用爬 Spine；只有跨轨流量才必须穿过中间的 Spine 骨干。这也直观解释了为什么「Leaf 下行口数 : 上行口数」就是本层收敛比——把图上 Leaf 到 Spine 的线抽掉一半，所有跨 Leaf 流量能走的独木桥立刻少一半。',
        ],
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
    related: ['hw-eth-leaf', 'hw-ib-leaf', 'topology'],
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
    related: ['hw-gpu', 'hw-nvswitch', 'nvlink'],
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
    related: ['hw-nic', 'hw-cables', 'roce'],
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
    related: ['hw-nic', 'hw-sm', 'verbs'],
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

