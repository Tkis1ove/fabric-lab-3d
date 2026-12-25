import type { Device, Topology } from '../model';

/**
 * explodedParts.ts — 爆炸拆解（Exploded View）逐层部件知识库。
 * 每个 variant 家族 + 层 key 对应一条面向 AI Infra 工程师的部件说明：
 * name/en 名称、summary 一句话职责、detail 深入机理、tip 与游戏内参数/故障实验的关联、
 * sectionId 对应百科专章、keyword 用于在百科正文中定位并高亮该部件段落（有单测保证 keyword 必命中）。
 */

export interface ExplodedPartSpec {
  name: string;
  en: string;
  summary: string;
  detail: string;
  tip: string;
  sectionId: string;
  keyword: string;
  accent: string;
}

const SPECS: Record<string, ExplodedPartSpec> = {
  /* ===================== GPU · SXM 模组 ===================== */
  'gpu-sxm:pcb': {
    name: 'SXM 模组 PCB 与板对板连接器',
    en: 'SXM Module Board & Mezzanine Connectors',
    summary: '把裸封装变成可插拔 SXM 模组的转接板，承载 NVLink 与供电连接',
    detail: 'SXM 模组不是一张带风扇的显卡，而是一块贴装在 HGX 基板上的高密度模组板。底部通过板对板连接器与 HGX 母板相连：NVLink 高速差分信号在母板 PCB 上直奔 NVSwitch（不经过 PCIe Switch），PCIe 信号则送给本机 CPU/PCIe Switch 用于管理、初始化与非 NVLink 兜底通信。模组周边大量 MLCC 电容负责高频去耦，平抑数百瓦功耗瞬间波动。',
    tip: '在游戏里看 SXM 卡两侧青绿色灯线即 NVLink 通道；用 `nvidia-smi topo -m` 看 GPU 之间显示 NV#（走 NVSwitch）而不是 PIX/PHB。',
    sectionId: 'hw-gpu',
    keyword: 'SXM',
    accent: '#22f3c5',
  },
  'gpu-sxm:package': {
    name: '封装基板与 CoWoS 中介层',
    en: 'Package Substrate & CoWoS Silicon Interposer',
    summary: '把 GPU Die 与 6 颗 HBM 并排互联在微米级布线层上的 2.5D 底座',
    detail: 'Die 和 HBM 之间每颗需要数千根超窄间距连线（互连间距是微米级），普通 PCB 走线密度根本做不到。CoWoS 在有机封装基板上方加一片带高密度重布线（RDL）和硅通孔（TSV）的硅中介层（Interposer），让计算 Die 与周围 HBM 以超宽位宽、极低功耗点对点直连。这也是为什么先进 GPU 封装产能（CoWoS 产能）会直接影响算力卡出货。',
    tip: '注意内存语义：跨 NVLink 的远端显存访问建立在硬件高速互连之上，而 PCIe 路径受 MPS/ACS/IOMMU 约束，两者尺度完全不同。',
    sectionId: 'hw-gpu',
    keyword: '中介层',
    accent: '#4ade80',
  },
  'gpu-sxm:hbm': {
    name: 'HBM3 / HBM3e 显存堆栈组',
    en: 'High Bandwidth Memory Stacks (6×)',
    summary: '3D TSV 垂直堆叠的超宽位宽显存，决定模型权重与 KV Cache 能否放下',
    detail: '6 颗 HBM 环绕 GPU Die 排布，每颗内部由多层 DRAM 裸片通过 TSV 硅通孔垂直堆叠而成，单颗接口位宽高达 1024 bit。靠「超宽位宽 × 适中频率」而非 GDDR 的「窄位宽 × 极高频率」堆出数 TB/s 显存带宽（H100 SXM 公开参考约 3.35 TB/s）。大模型推理的 Decode 阶段往往受限于 HBM 带宽（memory-bound），训练则还受限于显存容量墙（权重 + 梯度 + 优化器状态 + KV Cache）。',
    tip: '右侧检查器里的「SM 占用 / HBM 利用率」可对比观察：NCCL 协议档 `LL`（低延迟小数据包）与 `Simple`（大块搬运）对 SM 占用和带宽的影响不同。',
    sectionId: 'hw-gpu',
    keyword: 'HBM3',
    accent: '#38bdf8',
  },
  'gpu-sxm:die': {
    name: 'GPU 计算核心 Die（硅片）',
    en: 'GPU Compute Die (CUDA & Tensor Cores)',
    summary: '真正的矩阵乘与并行计算引擎：CUDA Core、Tensor Core 与片上 L2',
    detail: '这块深色硅片集成了大量流式多处理器（SM），SM 内的 Tensor Core 专门做矩阵乘加（GEMM）。训练大模型矩阵算力极强，但矩阵算力再强，若数据（权重、激活值、梯度）不能及时从 HBM 或远端 GPU 搬到 SM 寄存器，算力就会空转——这就是「算力与互联匹配」的核心矛盾：TP（张量并行）层内通信频繁必须走机内 NVLink，PP/DP 跨节点通信走 Scale-out 网络。',
    tip: '切到「流量」Tab 对比 `LL` / `LL128` / `Simple` 档位跑 NVLS，观察左侧 `SM 占用` 百分比变化——协议越精细，GPU SM 被通信任务占用越多。',
    sectionId: 'hw-gpu',
    keyword: 'Tensor Core',
    accent: '#8ce63b',
  },
  'gpu-sxm:stiffener': {
    name: '金属加强框（Stiffener）',
    en: 'Package Stiffener & Mounting Frame',
    summary: '给超大封装抗翘曲的刚性骨架，同时提供散热器压接定位基准',
    detail: 'SXM 封装面积远大于普通芯片（Die + 6 颗 HBM + 中介层），高温下硅、中介层与有机基板热膨胀系数不同，封装很容易弯曲（Warpage）。金属加强框通过四角螺丝柱固定在模组上，既约束翘曲，又提供平整、受控压力的接触面，让上方散热器或冷板把压力均匀压到 Die 与 HBM 上而不压碎硅片。四角螺丝紧固顺序和预紧力在真机维修中是严格规范的。',
    tip: '在 3D 里点右侧「进入机箱解剖」并隐藏机箱顶盖，可以更清楚地看到每块 SXM 模组四周的金属外框。',
    sectionId: 'hw-gpu',
    keyword: '加强框',
    accent: '#cbd5e1',
  },

  /* ===================== GPU · PCIe 插卡 ===================== */
  'gpu-pcie:pcb': {
    name: 'PCIe 板卡 PCB、金手指与尾挡',
    en: 'PCIe Card PCB, Edge Fingers & Bracket',
    summary: '承载 x16 高速信号与板载供电的卡板本体，通过金手指插入 PCIe 插槽',
    detail: 'PCIe 卡通过底部金手指插入主板的 PCIe 插槽（PCIe Gen5 x16 单向理论线速约 63 GB/s），12V-2x6 高功率供电插座提供超出插槽供电之外的核心电力（H100 PCIe 整卡功耗可达 300–350W+，风扇全速也依赖它）。尾部金属挡板上有显示接口（消费卡）或固定螺丝孔，服务器里 PCIe 卡通常靠挡板螺丝与导风罩固定。',
    tip: '终端执行 `lspci -tv` 看这卡挂在哪个 PCIe Switch 下游；执行 `lspci -vvv` 看 `LnkSta` 是否跑在 `Gen5 x16`（降速到 Gen4 或 x8 会直接砍半带宽）。',
    sectionId: 'hw-gpu',
    keyword: 'PCIe',
    accent: '#f5a623',
  },
  'gpu-pcie:package': {
    name: 'GPU 封装（Die + HBM）',
    en: 'GPU Package (Die + Memory)',
    summary: 'PCIe 卡上的算力核心封装，计算与显存能力同 SXM 接近但供电/散热受限',
    detail: '与 SXM 模组的核心差异不在「是不是同一种 GPU 芯片」，而在**对外扩展接口**：PCIe 版没有大面积 NVSwitch 底座接口（部分型号保留有限桥接或仅靠 PCIe P2P），跨卡数据只能走 PCIe P2P 或绕主机内存，多卡 AllReduce 延迟与带宽因此明显弱于 HGX SXM。PCIe 版功耗上限更紧，持续高负载更容易触发功耗墙降频。',
    tip: '载入标题页「PCIe 双路迷宫」与「HGX H100 单机解剖」分别跑 `Ring` AllReduce 对比 `algbw`/`busbw` 差距，再开 `nvidia-smi topo -mp` 看纯 PCIe 路径差异。',
    sectionId: 'hw-gpu',
    keyword: '显存',
    accent: '#8ce63b',
  },
  'gpu-pcie:heatsink': {
    name: '热管与鳍片散热模组',
    en: 'Heat Pipes & Fin Array',
    summary: '用相变热管把核心热量均摊到整个金属鳍片阵，再靠风扇气流带走',
    detail: '铜热管内部抽真空并封装少量工质：靠近 GPU Die 的热端蒸发吸热，蒸汽流到远端冷端冷凝放热，液体靠毛细结构回流——热导效率远超纯铜块。蒸汽把热量传给成片薄铝鳍片（图中银灰色薄片阵列），增大与空气接触的表面积。若风扇停转或风道堵塞，鳍片温度会迅速逼近降频阈值。',
    tip: '显卡在服务器里长时压测最怕风道串联加热（上一张卡的热风喂给下一张卡）。在仿真里可用右侧「故障注入」观察设备异常时的吞吐变化。',
    sectionId: 'hw-gpu',
    keyword: '散热',
    accent: '#d4873f',
  },
  'gpu-pcie:shroud': {
    name: '导流外罩与涡轮风扇',
    en: 'Shroud & Blower / Axial Fans',
    summary: '把冷空气定向压过鳍片风道的外壳与风扇总成',
    detail: '开放式双轴流风扇外罩负责聚拢气流并挡住热回流；服务器级 PCIe 卡也常见涡轮离心风扇把热空气直接从尾部挡板排出机外（避免热风在机箱内循环加热邻卡）。侧面细灯带与接口状态指示灯用来辅助机柜现场定位识别卡位。',
    tip: '在 3D 里旋转到 PCIe 卡侧面或尾部看风扇位置；按 `F` 聚焦选中显卡并滚轮拉近，可以看到风扇转子持续转动。',
    sectionId: 'hw-gpu',
    keyword: 'PCIe',
    accent: '#93c5fd',
  },

  /* ===================== CPU、NUMA 与内存 ===================== */
  'cpu:socket': {
    name: 'LGA 插槽与锁扣机构',
    en: 'LGA Socket & Retention Lever',
    summary: 'CPU 与主板之间的电气连接底座，带压紧杆保证触点均匀接触',
    detail: '现代服务器 CPU（LGA 封装）的针脚做在主板插槽里（弹性触针），CPU 底部是平整的金色触点焊盘。压杆与金属扣具（ILM）以数百牛顿的均匀压力把 CPU 压在底座上，保证上千个电源/地/高速信号触点可靠接触。底座周边小电容负责核心电压稳压滤波。',
    tip: 'CPU 本身也是 PCIe Root Complex 的所在位置；看右侧「地址身份与硬件能力」里的 PCIe Gen 代数。',
    sectionId: 'hw-cpu',
    keyword: 'LGA',
    accent: '#b6c2cf',
  },
  'cpu:package': {
    name: 'CPU 有机封装基板',
    en: 'Organic Package Substrate',
    summary: '承载 CPU 裸片并把上千个微凸点引到 LGA 触点的多层基板',
    detail: '服务器 CPU 通常由多块芯粒（Chiplet，如计算 CCD + IO Die）封装在同一块有机基板上：计算芯粒通过 IO Die 连接内存控制器与 PCIe Root Complex。跨芯粒内部通信也有内部互联开销（如 Infinity Fabric），所以「同 Socket 内跨 CCD」与「同 CCD 内」的内存访问延迟也有差异。',
    tip: 'CPU 内部结构细节可结合百科 CPU 专章「数据如何流过它」一节理解 Root Complex 的位置。',
    sectionId: 'hw-cpu',
    keyword: 'Root Complex',
    accent: '#4ade80',
  },
  'cpu:ihs': {
    name: '镍金属顶盖（IHS）',
    en: 'Integrated Heat Spreader',
    summary: '盖住裸片的镀镍铜顶盖，保护芯片并扩散热量到上方散热器',
    detail: 'IHS（Integrated Heat Spreader，集成散热顶盖）是一大块镀镍纯铜盖，底部与 CPU 裸片之间涂导热界面材料（TIM）。它把点状热源扩散成均匀热面，同时防止散热器扣具直接压碎裸硅片。IHS 顶面的细纹是激光刻蚀的型号与批次标识。注意：CPU 本身就在主板平面上，内存条在它两侧，并不是叠在 IHS 上面——爆炸图把 DIMM 上移只是方便分层展示。',
    tip: '选中 CPU 后点「设为流量源」做跨 NUMA 测试，再执行 `nvidia-smi topo -mp` 看对端是否标 `SYS`（跨 UPI）。',
    sectionId: 'hw-cpu',
    keyword: 'IHS',
    accent: '#e2e8f0',
  },
  'cpu:dimm': {
    name: 'DDR5 内存模组（DIMM 阵列）',
    en: 'DDR5 DIMM Memory Channels',
    summary: '插在 CPU 两侧内存通道里的 DRAM 条，是主机内存 MR 与 DRAM staging 的载体',
    detail: '左右两排竖立的条条是 DDR5 内存条：每条绿色/深蓝色细板是内存 PCB，上面贴的一排排黑色小方块就是 DRAM 颗粒芯片，银灰色半包边是散热马甲，底部金齿插入内存插槽。当 IOMMU 处于 `translated`（非 1:1）或 ACS 开启、GDR 关闭时，GPU/NIC 之间的数据会被迫先由 CPU 复制到这些 DIMM 的主机 DRAM 里中转（bounce buffer），产生两次内存拷贝，吞吐骤降。',
    tip: '第 1 关就是经典的「ACS 重定向 + IOMMU translated 导致 P2P 回退 DRAM staging」案例——在终端跑 `ib_write_bw --use_cuda=0` 与不带 `--use_cuda` 对比，或看 `hostStagingRatio`。',
    sectionId: 'hw-cpu',
    keyword: 'DIMM',
    accent: '#38bdf8',
  },

  /* ===================== NIC / HCA ===================== */
  'nic:pcb': {
    name: '网卡 PCB 与 PCIe 金手指',
    en: 'NIC PCB & PCIe Interface',
    summary: '网卡插进服务器 PCIe 插槽的物理载体，GDR 数据流的第一段通路',
    detail: '网卡通过 PCIe 金手指与服务器内部互连。开启 GPUDirect RDMA（GDR）时，NIC 作为主设备（Bus Master）发起 PCIe 事务（MRd/MWr TLP）直接读写本机 GPU 的 BAR1 显存地址，CPU 不搬数据；若 GPU 与 NIC 分属不同 PCIe Switch（PXB）甚至跨 Socket（SYS），数据就要穿过更多上游链路甚至 UPI。此外金手指所在链路的代次与宽度（Gen5 x16 vs Gen4 x8）直接封顶网络吞吐。',
    tip: '在「流量」Tab 点「跨机 GDR 测试」，再用一键 A/B「GDR 开/关」或终端 `ib_write_bw` 与 `ib_write_bw`（去掉 `--use_cuda` 用主机内存）对比主机 DRAM staging 代价。',
    sectionId: 'hw-nic',
    keyword: 'PCIe',
    accent: '#f5a623',
  },
  'nic:passive': {
    name: '时钟晶振与电源去耦网络',
    en: 'Oscillator & Power Decoupling',
    summary: '给高速 SerDes 提供低抖动参考时钟，稳定主控芯片核心电压',
    detail: '银色小金属盒通常是高精度参考时钟晶振：800G 网络的 PAM4 高速 SerDes 波特率极高，对时钟抖动（Jitter）极其敏感，时钟相噪差会直接拉高误码率（BER）。旁边的贴片电容与供电芯片构成多路电压转换（VRM）与去耦网络，为 ASIC 和光模块的 DSP 芯片提供干净稳定的电流。',
    tip: '链路误码率（BER）在游戏里可通过链路检查器底部「误码劣化」故障注入模拟，观察重传率与吞吐变化。',
    sectionId: 'hw-nic',
    keyword: '误码',
    accent: '#cbd5e1',
  },
  'nic:asic': {
    name: 'RDMA 主控 ASIC（传输引擎核心）',
    en: 'RDMA Transport ASIC',
    summary: '把 Verbs、QP 状态机、DMA 搬运、重传与拥塞控制全部硬化在硬件里的核心芯片',
    detail: '这是网卡的「大脑」，包含多块硬核模块：① PCIe DMA 引擎（拉取 WQE、搬运数据、回写 CQE）；② 队列与上下文管理器（片上缓存常驻 QP/CQ 上下文，超出的放进主机内存 ICM，命中缓存才能零内核旁路低延迟）；③ PD/MR 权限与地址翻译（MTT，校验 lkey/rkey、PD 是否匹配，这就是错 rkey 触发 `IBV_WC_REM_ACCESS_ERR` 的地方）；④ RDMA 传输引擎（BTH 封装解包、PSN 序号、ACK/NAK、超时重传、RC GBN 回退 N 惩罚）与拥塞控制逻辑（RoCE 的 DCQCN RP 限速或 IB 的 CCA）；⑤ UAR Doorbell 门铃 MMIO 页（用户态写一次 MMIO 就敲门通知 NIC 有新 WQE）。顶部银色鳍片负责给这颗高功耗 ASIC 散热。',
    tip: '切右侧「Verbs」Tab 试：不预投 Recv 发 Send 触发 RNR，或用 `rkey 错误` 权限故障观察 `ERR` 状态并恢复；再回来看上面的 BTH/权限逻辑。',
    sectionId: 'hw-nic',
    keyword: 'BTH',
    accent: '#38f2d0',
  },
  'nic:osfp': {
    name: 'OSFP 屏蔽笼与光模块组件',
    en: 'OSFP Cage & Optical Transceiver',
    summary: '网卡与外部光纤/DAC 线缆之间的物理光电接口',
    detail: '银色金属外壳是 OSFP 屏蔽笼，顶部一排散热齿用来给插进去的光模块散热（800G 光模块功耗可达 15–20W，不散热会严重降速或烧坏）。右侧突出的金属鼻端与彩色拉环就是插入的光模块（DAC 铜缆插头也有类似外壳但无激光器）。光模块内部完成电信号与光信号的转换、CDR 时钟恢复与 FEC 前向纠错。IB 链路里光模块只能连 IB 交换机/HCA 的 IB 物理口，RoCE 连以太网交换机的 ETH 口——物理接口形状相近不代表二层/三层协议互通！',
    tip: '左下角「链路负载 Top 5 热点」或检查器里看网卡出端口链路速率；拓扑连错介质时可用 `set fabric` 或搭建面板的介质选择检查。',
    sectionId: 'hw-nic',
    keyword: 'OSFP',
    accent: '#a78bfa',
  },

  /* ===================== PCIe Switch ===================== */
  'pcieSwitch:pcb': {
    name: '交换板卡 PCB 与边缘端口槽',
    en: 'Switch Board & Edge Connectors',
    summary: 'PCIe 交换子卡的电路板底座，承载 USP 上行与多路 DSP 下行物理接口',
    detail: 'PCIe Switch 在系统拓扑里是一颗树状分支芯片：一个上行端口（USP）接上游 Root Port，多个下行端口（DSP）接 GPU、NIC 等 Endpoint。它在 PCI 配置空间里表现为「1 个上游 Type 1 桥 + N 个内部虚拟 PCI-to-PCI 桥」，通过 Bus 号窗口把下游设备隔在一个总线号区间里。',
    tip: '终端执行 `lspci -tv` 可以清楚看到这棵桥树：每个 `-[xxxx:xx]----xx` 括号就是 Switch 的内部桥窗口。',
    sectionId: 'hw-pcie-switch',
    keyword: 'USP',
    accent: '#4ade80',
  },
  'pcieSwitch:trace': {
    name: '板级高速差分扇出走线',
    en: 'High-Speed Differential Traces',
    summary: '把端口信号从 ASIC 扇出到各个插槽的成对铜走线（差分对）',
    detail: 'PCIe 每个 lane 用一对差分线传输（一进一出一对电压相反的信号抗共模干扰），Gen5 速率 32 GT/s 时对走线长度匹配、阻抗连续性和过孔（Via）损耗极其敏感。图中的铜金色细条示意从中央芯片向四周扇出的信号线束。距离拉长或连接器阻抗不连续时，主板厂商需要加 Retimer（重定时器芯片）来恢复信号眼图——注意 Retimer 是物理层透明器件，不会像 Switch 那样产生新的 PCI 桥！',
    tip: '在搭建面板把 PCIe 链路代次从 `Gen5` 改成 `Gen4` 再执行 `lspci -vvv`，对比 `LnkSta` 速率变化。',
    sectionId: 'hw-pcie-switch',
    keyword: 'Bus 号',
    accent: '#d4873f',
  },
  'pcieSwitch:vrm': {
    name: 'VRM 供电电感与电容',
    en: 'Voltage Regulator Power Stage',
    summary: '把主板 12V 输入降压成 Switch ASIC 核心所需的低电压大电流',
    detail: '灰色小方块是功率电感，黑身银顶圆柱是铝壳固态电容。Switch ASIC 在交换大量 128B/256B 数据包时电流变化极快（di/dt 大），没有低 ESR 电容就近储能，核心电压跌落会造成链路重训练（Link Retrain）甚至掉链。',
    tip: '虽然仿真聚焦协议与带宽机理，但链路 Flap 故障注入模拟的就是这类物理/链路层不稳导致的反复重训练。',
    sectionId: 'hw-pcie-switch',
    keyword: 'PCIe',
    accent: '#fbbf24',
  },
  'pcieSwitch:asic': {
    name: 'PCIe Switch 交换芯片（Crossbar 核心）',
    en: 'PCIe Switch ASIC & Crossbar',
    summary: 'PCIe 树的非叶分叉节点：负责端口间包路由、P2P 直转与 TLP 包转发',
    detail: '芯片核心是一个包交换 Crossbar：收到 TLP 后根据地址窗口（存储器读 MRd/写 MWr 的地址路由）或 Requester/Completer ID（CplD 完成包的 ID 路由）查内部路由表，决定从哪个 DSP/USP 转发。两个下游端口之间的 P2P（如同 Switch 下两张 GPU 互发）可以直接在 Switch 内部直转（PIX），不占上联口与 CPU 时间——前提是 ACS 的 `ReqRedir`（P2P Request Redirect）关闭！',
    tip: '载入第 1 关（`m1-pcie-p2p`）或双路 PCIe 预设，终端跑 `set acs on` 与 `set acs off` 并执行 `lspci -vvv` 看 `ACSCtl: ReqRedir` 的变化，同时用「本机 P2P 测试」对比吞吐。',
    sectionId: 'hw-pcie-switch',
    keyword: 'ReqRedir',
    accent: '#f5a623',
  },

  /* ===================== 机内 NVSwitch ===================== */
  'nvs-chip:pcb': {
    name: 'NVLink 基板 PCB',
    en: 'NVSwitch Baseboard PCB',
    summary: 'HGX 基板上承载 NVSwitch 芯片的高多层高速印制板',
    detail: '这块深青色电路板就是 HGX 母板中专门布置 NVSwitch 交换芯片的区域。由于单颗 GPU 有多条 NVLink 高速链路需要汇聚到 NVSwitch，基板内部需要极高布线密度与严格差分阻抗控制。它的职能与 PCIe Switch 板完全不同：PCIe Switch 桥接 PCIe 树，而 NVSwitch 在 NVLink 域里建立任意 GPU 到任意 GPU 的内存语义无阻塞通路。',
    tip: '看右侧 GPU 检查器中的 `GPU:NVL` 提示，说明它通过 NVLink 接入 NVSwitch 域。',
    sectionId: 'hw-nvswitch',
    keyword: 'NVLink',
    accent: '#2b8c85',
  },
  'nvs-chip:trace': {
    name: 'NVLink 高速扇出铜走线',
    en: 'NVLink Differential Fan-out',
    summary: '从 ASIC 四向扇出到各个 GPU 方向的并行高速差分走线束',
    detail: '这一束束平行细铜线示意 NVSwitch 端口到各 GPU 之间的多 lane 并行差分通道。H100 的 NVLink 4 每条 GPU 对 NVSwitch 方向聚合出单向 450 GB/s（双向合计 900 GB/s）的带宽，靠大量 lane 条带化并发传输（Striping）摊薄延迟。走线损耗与等长控制在 HGX 基板设计中处于物理极限边缘。',
    tip: '跑 NVLS 时左侧勾选/取消「NVLS 硬件卸载」切换，观察左侧面板 `线速 wire` 与 `busbw` 口径的差异。',
    sectionId: 'hw-nvswitch',
    keyword: 'NVLink',
    accent: '#d4873f',
  },
  'nvs-chip:asic': {
    name: 'NVSwitch 交换 ASIC（Crossbar）',
    en: 'NVSwitch Switching ASIC',
    summary: '实现多 GPU 间无阻塞任意互连与在网归约（NVLS）的专用交换硅片',
    detail: 'NVSwitch 内部是一个非阻塞 Crossbar 交换矩阵：只要同时通信的对不相冲突（或多链路调度公平），任意一对 GPU 都能以满速同时收发数据。它与 PCIe Switch 的本质区别是：NVLink 原生支持 GPU 用 Load/Store 内存指令直接读写对端 HBM（以及显存一致性域支持），而 PCIe 主要靠 DMA 描述符搬运。带 SHARP 能力的 NVSwitch（金色灯标版本）还内置归约计算单元，支持 NVLS（NVLink SHARP）在交换芯片内直接完成 AllReduce 求和！',
    tip: '在「流量」Tab 选 `NVLS` 算法并开启「NVLS 硬件卸载」跑集合通信，与 `Ring` 对比 `busbw` 和 `线速 wire GB/s`（注意 NVLS 下 busbw 逻辑归一化可超物理线速，要看 wire 真实链路流量）。',
    sectionId: 'hw-nvswitch',
    keyword: 'NVLS',
    accent: '#22f3c5',
  },
  'nvs-chip:heatsink': {
    name: 'NVSwitch 散热鳍片组',
    en: 'NVSwitch Heatsink Fins',
    summary: '给高带宽交换芯片降温的散热模组',
    detail: 'NVSwitch 交换 ASIC 功耗可达数百瓦级别（单颗 NVSwitch 功耗百瓦级），两侧铝挤鳍片配合服务器风道气流排热。若 NVSwitch 过热降频，同基板上的多对 GPU 通信都会受到非对称影响——这是机内「隐性慢节点」的一种物理来源。',
    tip: '在右侧选中 NVSwitch 点「链路利用率」热力图观察与它相连的链路负载分布。',
    sectionId: 'hw-nvswitch',
    keyword: 'NVSwitch',
    accent: '#94a3b8',
  },
  'nvs-chip:osfp': {
    name: '管理/带外接口笼与框线灯环',
    en: 'OSFP-style Cages & Status Halo',
    summary: '基板边缘的笼式接口与 NVLink 状态指示（游戏模型中的可视标识）',
    detail: '模型两端银色笼子示意基板上的高速接口/管理连接器封装，外围青色细环灯环用来标识这是一块 NVSwitch 交换节点。提醒：真实 HGX 基板内部 NVLink 走 PCB 铜走线直连各 SXM 插座，不经过网口式 OSFP 光模块；只有跨机架（如 NVL72 机架交换托盘）才走铜缆背板或光链路。游戏在模型上用统一的笼式接口做视觉标识，教学时以拓扑连线（NVLink medium）为准。',
    tip: '单机解剖模式下旋转视角看两端 OSFP 风格接口与中央青色灯环的位置关系，对应拓扑上的 `nvlink` 介质连线。',
    sectionId: 'hw-nvswitch',
    keyword: '域',
    accent: '#22f3c5',
  },

  /* ===================== 机架级 NVSwitch ===================== */
  'nvs-rack:chassis': {
    name: '交换托盘机箱与铜背板连接器',
    en: 'NVLink Switch Tray Chassis & Backplane Connectors',
    summary: 'NVL72 机架级交换托盘的外壳与成排高速铜背板插头',
    detail: '正面这 8 组带铜触点的金属框不是普通网口，而是模拟 NVL72 铜互联背板上的高密度盲插/快锁 NVLink 连接器组！NVL72 在单机架内把 72 颗 GPU 放进同一个 NVLink 域，为什么坚持用铜不用光？核心原因是**功耗与故障率**：短距离铜互连每比特能耗（pJ/bit）远低于光模块激光器，且没有光模块、光纤跳线带来的大量故障点和散热负担。这也是机架级 Scale-up 域「以铜代光」的典型工程逻辑。',
    tip: '载入「NVL72 机架域」预设拉近视角看交换托盘正面，和旁边的 IB/ETH 叶交换机 OSFP 端口做外观对比。',
    sectionId: 'hw-nvswitch',
    keyword: '铜',
    accent: '#d4873f',
  },
  'nvs-rack:board': {
    name: '机架交换托盘基板盖板',
    en: 'Switch Tray Top Cover Board',
    summary: '承载托盘内 NVSwitch ASIC 散热与屏蔽结构的金属顶盖',
    detail: '深青色金属盖板下是托盘的计算/交换主板。它在组装态下把中央 ASIC 护在下方，爆炸拉开后你可以把它移开看下面的核心芯片。',
    tip: '想要快速看机内细节，平时也可以用顶部「图层 → 机箱顶盖」开关或右侧「进入机箱解剖」隐藏顶盖。',
    sectionId: 'hw-nvswitch',
    keyword: '交换托盘',
    accent: '#38bdf8',
  },
  'nvs-rack:trace': {
    name: 'NVLink 扇出高速差分铜线束',
    en: 'NVLink Fan-out Interconnect',
    summary: '连接交换 ASIC 与背板连接器阵列的高速并行线束',
    detail: '从中央交换 ASIC 向四周放射出去的铜色走线代表进入背板连接器的高速 SerDes 通道。NVLink 5（Blackwell 代）把每条链路的速率再往上提一代，背板铜连接器与正交中板的信号完整性设计难度也随之陡增。',
    tip: '在 `nvidia-smi topo -m` 中，NVL72 同域的任意两颗 GPU 之间都会显示 NVLink 互连标识，而跨 NVLink 域必须走 NIC。',
    sectionId: 'hw-nvswitch',
    keyword: '域边界',
    accent: '#d4873f',
  },
  'nvs-rack:asic': {
    name: '机架级 NVSwitch 交换 ASIC',
    en: 'Rack-scale NVSwitch ASIC',
    summary: '跨机架铜背板互连核心，把数十颗 GPU 缝合进同一个 NVLink 显存域',
    detail: '这是 NVL72「机架即巨型 GPU」愿景的核心硅片：多颗 NVSwitch ASIC 协同把 72 颗 Blackwell GPU 织成单一非阻塞 NVLink 域，使跨托盘（跨 18 个 Compute Tray）的 GPU 间带宽与域内通信保持统一，支撑超大 TP（张量并行）或大规模专家并行（MoE EP）低延迟 All-to-All。注意游戏在模型里把 18 颗物理 ASIC 聚合抽象成少量交换平面节点以便看清全局拓扑（百科专章对此有诚实说明）。',
    tip: '载入「NVL72 机架域」跑 `NVLS` 或 `NVLSTree` 集合算法，对比普通 HGX 节点 + RoCE Clos 跨机互连的 `algbw` 差距。',
    sectionId: 'hw-nvswitch',
    keyword: 'NVL72',
    accent: '#22f3c5',
  },
  'nvs-rack:cooling': {
    name: '托盘风冷散热模组',
    en: 'Cooling Fan Module',
    summary: '为交换 ASIC 和高速 SerDes 强制排热的模组',
    detail: '高密交换托盘内部空间极其紧凑，前面板留给高速连接器后，风道主要从前部或两侧进风直吹 ASIC 散热鳍片。风扇模块通常支持热插拔维护（Hot-swap Fan Module），坏一个风扇时其他风扇会提速补偿。',
    tip: '右侧故障注入可模拟链路/设备异常，观察跨托盘链路在部分平面异常时的吞吐变化。',
    sectionId: 'hw-nvswitch',
    keyword: '带宽',
    accent: '#93c5fd',
  },

  /* ===================== 存储 NVMe ===================== */
  'storage:chassis': {
    name: '存储机箱底座与盘位隔板',
    en: 'Storage Chassis & Drive Bays',
    summary: '提供 4 盘位安装空间与供电/散热通道的存储节点底座',
    detail: '存储服务器或 NVMe JBOF（Just a Bunch of Flash）盘柜需要稳固的盘位框架与前置散热风道：SSD 在持续大带宽写入（如数千张 GPU 同时写 Checkpoint）时功耗与发热很大。底座上的金属隔板把 4 个托架分隔开并辅助导热与电磁屏蔽。',
    tip: '点击其中一个硬盘位置下方的存储设备本体，可在检查器里查看它作为 PCIe 端点挂接的位置。',
    sectionId: 'hw-storage',
    keyword: 'U.2',
    accent: '#94a3b8',
  },
  'storage:backplane': {
    name: '存储背板（Backplane PCB）',
    en: 'Storage Backplane PCB',
    summary: '把每个 NVMe 盘位的 PCIe x4 信号汇集到上游控制器的电路背板',
    detail: '硬盘托架推入盘位后，尾部金手指直接插在背板的 SFF-8639/U.3 连接器上（热插拔！）。背板上的 PCIe 走线把 4 个 U.2 盘的 x4 lane 汇聚引出到主板或 PCIe Switch。通过背板 PCIe 通道，存储控制器/网卡可以绕过 CPU 内存直接读取 SSD 数据（GDS 路径）。',
    tip: 'GDS（GPUDirect Storage）的关键就是让 NIC 或存储路径的数据不落地 CPU 内存缓冲，详情见百科存储专章第 2 节。',
    sectionId: 'hw-storage',
    keyword: 'GDS',
    accent: '#4ade80',
  },
  'storage:drives': {
    name: '4 组 NVMe SSD 硬盘模组',
    en: '4× NVMe U.2 SSD Drive Modules',
    summary: '高吞吐非易失闪存盘，内部靠 NVMe SQ/CQ 队列与 NAND 颗粒存数据',
    detail: '这 4 个带 U 形提手的银灰方块就是 2.5 寸 NVMe SSD：面板带散热细槽与状态 LED（绿色常亮正常、琥珀闪烁告警）。每块盘内部有一颗 NVMe 控制器加多片 NAND Flash 颗粒，使用 NVMe 协议的多队列 SQ/CQ 提交读写命令（一个盘可有数十个队列并行，远强于单队列的 SATA AHCI）。训练里 Checkpoint 洪峰与数据预取的主要瓶颈往往在共享存储网络与并发随机写放大。',
    tip: '在「搭建」页添加 NVMe 存储，选中它后点检查器「设为流量源」，固定一台远端 GPU 为对端发包，观察存储到跨机网络产生的流量。',
    sectionId: 'hw-storage',
    keyword: 'NVMe',
    accent: '#cbd5e1',
  },

  /* ===================== Subnet Manager ===================== */
  'sm:base': {
    name: '六边形管理控制台底座',
    en: 'Management Console Base',
    summary: 'SM 管理节点的物理基座——它只是网络中的普通控制面节点',
    detail: 'Subnet Manager 在物理上通常就是一台普通 x86 服务器（或核心交换机内置的一个 CPU 进程）。它通过普通 IB 端口接入子网，本身**不需要、也不能**作为数据转发的必经一跳。底座用于标示这个控制面实体在 3D 拓扑中的位置，而不是数据面硬件交换机。',
    tip: '试着观察拓扑连线：SM 不承载主机业务流量（数据流直接从 HCA→Leaf→Spine 走），数据包不会先进 SM。',
    sectionId: 'hw-sm',
    keyword: '控制面',
    accent: '#fbbf24',
  },
  'sm:frame': {
    name: '控制台支撑框架与状态灯',
    en: 'Console Frame & Status Beacons',
    summary: '环绕核心的金色立柱与框架灯点，模拟控制面心跳与发现报文广播',
    detail: '外围框架上的灯点模拟 SM 周期性向子网发出的管理报文心跳（如 Subnet Administration 查询、Trap 订阅与周期性 Sweep）。IB 里这些管理报文走特殊的专用队列（VL15）与端口 0（SMP，Subnet Management Packet），和普通用户数据包走的队列隔离，避免拥塞时连网管都失联。',
    tip: '按 `U` 或终端输入 `opensm` 触发扫描时，观察 3D 里飞出的金色 `SMP (VL15)` 管理包，并在右侧「协议栈」查看其 `VL=15`。',
    sectionId: 'hw-sm',
    keyword: 'VL15',
    accent: '#fbbf24',
  },
  'sm:core': {
    name: '拓扑计算核心（OpenSM 引擎）',
    en: 'Topology Discovery & LFT Engine',
    summary: '执行拓扑发现、LID 分配、LFT 路由表生成与下发的管理逻辑核心',
    detail: '核心内部运行着 OpenSM 的核心循环：① 通过 Directed Route SMP 逐端口询问「你的邻居 GUID 和端口能力是什么」，拼出整张拓扑图；② 给每个 CA 与交换机端口分配子网内唯一 LID（本地标识，0xffff 代表未分配），指定自己的 SM LID；③ 按选路算法（minhop / Up*/Down* / fat-tree 等）计算无死锁路由，生成每台交换机的 LFT（LID→出端口线性转发表）和 SL2VL 映射；④ 通过 SA 管理帧把表项下发给交换机，并把端口状态推进到 `Active`。注意：SM 一旦下发完毕，数据包转发全部由交换机硬件查 LFT 线速完成，不再问 SM；SM 短时宕机存量业务不断，但拓扑变动无法自愈。',
    tip: '按 `U` 扫描后看 `ibstat` 从 `Init / lid=0xffff` 变成 `Active`；然后手工增一根新线，观察「存量流量照常、新流暂停，按 `U` 重扫后恢复」的真实控制面特性。',
    sectionId: 'hw-sm',
    keyword: 'LFT',
    accent: '#fde68a',
  },

  /* ===================== IB / RoCE 机架交换机 ===================== */
  'switch:chassis': {
    name: '交换机金属机箱与结构横梁',
    en: 'Switch Chassis & Structural Rails',
    summary: '标准机架安装的外壳底座（下壳与内部支撑结构）',
    detail: '1U/2U 机架式交换机的下壳体与前面板横梁提供电磁屏蔽（EMI）、结构强度和精确的安装基准。机架挂耳两侧的螺丝孔把交换机锁进 19 英寸标准机柜立柱，防止沉重的光纤线缆拉扯导致端口松动。下壳内部就是承载交换主板的空腔。',
    tip: '在搭建页选中交换机点「删除此设备」或「禁用该设备」，对比 Leaf 宕机与 Spine 宕机的爆炸半径（影响范围）差别。',
    sectionId: 'hw-eth-leaf',
    keyword: '交换机',
    accent: '#64748b',
  },
  'switch:board': {
    name: '内部交换主板（Switch PCB）',
    en: 'Internal Switch Mainboard',
    summary: '承载交换 ASIC、CPU 控制模块与端口 SerDes 布线的主电路板（平时藏在壳内）',
    detail: '掀开上盖看到的这块绿色板卡就是交换机的核心主板：一端连接器对接着前面板的端口笼子，中间焊着大块交换 ASIC 与本地管理 CPU/内存子系统。前面板端口进来的高速 SerDes 电信号通过主板差分走线直接进入交换 ASIC 的 PHY 层。注意区分两类「大脑」：主板上的小管理 CPU 跑交换机操作系统与协议栈（IB 交换机配合外部 SM，RoCE 交换机跑 BGP/OSPF 等 IP 控制面或静态路由），而每包高速转发由下面的交换 ASIC 独立完成。',
    tip: '平时想直接看交换机内部，也可以用顶部「图层 → 机箱顶盖」隐藏顶盖——但对封闭式交换机本体的爆炸拆解是看清内部板级结构的最好方式。',
    sectionId: 'hw-eth-leaf',
    keyword: '端口',
    accent: '#4ade80',
  },
  'switch:asic': {
    name: '核心交换 ASIC 与散热模组',
    en: 'Switching ASIC & Heatsink',
    summary: '整台交换机的心脏：数十个高速端口间做线速包转发、队列调度与拥塞标记',
    detail: '这块带银色鳍片散热器的方形金属封装就是交换 ASIC（如 IB Quantum 系或以太网 Spectrum 系交换芯片，具体名字仅作技术教学指代）。内部包含：端口 SerDes/MAC、共享或分布式的数据包缓冲区（Buffer Memory）、包解析与转发表引擎、输出调度器（优先级/加权公平调度）与拥塞管理单元。IB 交换 ASIC 查 **LFT 线性转发表**（按目标 LID 找出端口）并管理按 SL/VL 划分的信用队列；RoCE 以太网交换 ASIC 做三层 IP 查表与五元组 **ECMP 哈希选路**，同时在出口队列执行 **RED/ECN 标记**（阈值 `kminMb`/`kmaxMb`/`pmax`）。',
    tip: 'IB 交换机选中后在右侧看「转发表 / 路由表」里的 LFT（若为空按 `U` 运行 SM 扫描下发）；RoCE 交换机切热力图「队列深度」或「ECN 标记」观察出口拥塞点。',
    sectionId: 'hw-eth-leaf',
    keyword: 'ASIC',
    accent: '#38f2d0',
  },
  'switch:ports': {
    name: '前面板端口阵列、光模块与管理口',
    en: 'Front Panel Ports, Optics & Management',
    summary: '物理线缆插拔与光电转换入口；左侧小块是带外管理网口与状态屏',
    detail: '整齐排列的银色方框是一个个 OSFP/QSFP-DD 端口笼，里面凸起、带紫色（IB）或天蓝色（ETH）拉环的是已插入的光模块/光跳线头，空黑框则是未插模块或 Down 状态口。左上侧那个独立小块是网管运维区：RJ45 带外管理网口（接企业带外管理网，与业务数据面完全分离！）、USB 口、Console 串口、UID 蓝色定位灯（机房现场一按灯就亮方便找机器）和微型 OLED 屏幕。在 IB Leaf 上这些业务口连服务器 HCA；在 Spine 上这些口用来下联各 Leaf。',
    tip: '用终端 `ibstat` 或右侧检查器看端口状态（Down / Init / Active），IB 链路灯若未分配 LID 会停在 Init 状态。',
    sectionId: 'hw-ib-leaf',
    keyword: 'OSFP',
    accent: '#a78bfa',
  },
  'switch:fans': {
    name: '顶部风冷风扇模组',
    en: 'Top Air-Cooling Fans',
    summary: '在前进后出或侧进侧出风道里提供强制对流，抽走 ASIC 与光模块热量',
    detail: '这两个带轴承环的圆盘就是可插拔风扇框的转子位置（爆炸时转子会随这一层一起升起来并继续转动）。交换机面板空间大部分被光模块占满，而满插 64 个高速光模块的发热量极其惊人（光模块总功耗常达数百瓦），所以风扇墙必须提供强大静压把冷空气压过 ASIC 鳍片和光模块金属笼鳍片。',
    tip: '旋转镜头到爆炸后的风扇层近处，可以看到风扇叶片在持续高速旋转。',
    sectionId: 'hw-cables',
    keyword: '散热',
    accent: '#38bdf8',
  },
  'switch:lid': {
    name: '金属顶部上盖（Top Cover）',
    en: 'Top Lid with Ventilation Louvers',
    summary: '保护内部电路并提供空气流道约束的上盖板（爆炸最顶层的盖子）',
    detail: '顶部的深灰蓝金属板是上盖，上面的两条长条百叶窗是进风/排风散热格栅。上盖在风道里还承担「导风罩」职责：强迫风扇抽入的冷空气贴着 ASIC 散热鳍片和光模块顶部流过，而不是从机箱缝隙短路溜走。这也是服务器/交换机不能随便开着盖满负荷跑的原因——开盖短路风道会让局部热点过热降频！',
    tip: '对比「爆炸拆解」与顶部「图层 → 机箱顶盖」两种视角：爆炸拆解把上盖、风扇、端口、ASIC 和主板一次性分层展开，适合学习层级构成。',
    sectionId: 'hw-cables',
    keyword: '光模块',
    accent: '#94a3b8',
  },
};

// IB 交换机的 chassis / board / asic / ports 专属补充（把 sectionId 精确指到 IB 专章）
const IB_SWITCH_OVERRIDES: Record<string, Partial<ExplodedPartSpec>> = {
  chassis: {
    sectionId: 'hw-ib-leaf',
    summary: 'IB 机架交换机的金属下壳与结构横梁（19 英寸标准机架安装底座）',
  },
  board: {
    sectionId: 'hw-ib-leaf',
    detail: '掀开顶盖看到的这块主板承载 IB 交换 ASIC、子网管理代理（SMA）处理单元与端口 SerDes 布线。外部 SM（OpenSM）发来的管理报文（SMP MAD，走 QP0 / VL15）由端口物理层送入 SMA 代理处理：响应拓扑查询、接收 LID 分配和 LFT 转发表下发。真正每微秒转发海量数据包的并不是这块板上的小管理 CPU，而是它上面的交换 ASIC 硬件。',
    tip: '选中这台 IB 交换机后在右侧「转发表 / 路由表」看 LFT 内容；如果显示空表，点下方「运行 SM 扫描下发 LFT」或按 `U`。',
    keyword: 'SMA',
  },
  asic: {
    sectionId: 'hw-ib-leaf',
    summary: '原生基于信用流控（Credit-Based）与 LFT 线性查表的 IB 交换核心',
    detail: 'IB 交换 ASIC 工作方式是**二层本地标识（LID）路由**：报文进来读取 LRH 头的目标 LID（DLID），查 **LFT（Linear Forwarding Table，线性转发表）** 直接得到出端口号——注意它转发时不改写 LID（整个子网内 DLID 端到端保持不变！），也不改 SL，只可能按 SL2VL 映射调整本地 VL。队列缓冲采用**链路信用机制**：接收端先通告自己有多少可用 Buffer 信用（以 64B block 为单位，绝对额度概念），发送端没信用坚决不发包，因此 IB 天然在链路层保证不丢包，不需要 PFC Pause 帧。',
    tip: '切热力图「IB 信用」观察链路上的信用剩余比例；对比「队列深度」热力图理解 IB 无丢包背后的反压传导。',
    keyword: 'LFT',
    accent: '#a78bfa',
  },
  ports: {
    sectionId: 'hw-ib-leaf',
    summary: 'IB HCA 上联插口：紫色拉环光模块端口与管理面板组件',
    detail: 'IB 交换机前面板接入的是服务器 IB HCA（NDR 400G 等）的 IB 物理口。图中紫色光模块拉环代表 IB 域内链路（模型上色编码，真实光模块拉环颜色是厂商/运维习惯而非强制协议标准）。每个端口在扫描前处于 Down/Init 状态，只有 SM 扫描给端口分配了非 `0xffff` 的 LID 并下发转发表后才进入 Active 正常转发业务数据。左侧 RJ45/USB/UID 灯为带外运维口，不跑 InfiniBand 业务数据。',
    tip: '终端执行 `ibstat` 看端口 `State`、`Base lid` 与 `SM lid`；新接入未扫描的 HCA 会显示 `lid=0xffff`。',
    keyword: 'OSFP',
    accent: '#a78bfa',
  },
};

// ETH（RoCE）交换机的专属补充
const ETH_SWITCH_OVERRIDES: Record<string, Partial<ExplodedPartSpec>> = {
  chassis: {
    sectionId: 'hw-eth-leaf',
    summary: 'RoCE 以太网交换机金属机箱（承载无损队列与三层 IP 转发硬件）',
  },
  board: {
    sectionId: 'hw-eth-leaf',
    detail: '这是一块以太网交换机的内部主板。RoCE 与 IB 的一个重大运维差异在控制面：以太网网络**没有 SM**（不需要中央扫描分配 LID），它跑标准的 IP/以太网配置（静态路由、ECMP 或 BGP 动态路由），交换机之间通过三层 IP 互通。主板管理 CPU 负责下发路由表/转发表（FIB）到交换 ASIC 硬件，业务 RDMA 包由 ASIC 在数据面独立线速转发。',
    tip: '在 ETH Leaf 上执行 `ibstat` 会显示以太网没有 SM（`SM lid` 为 0 或提示无 SM），而 `show gid` 可看本端 RoCE GID 类型（RoCE v2）。',
    keyword: 'DSCP',
  },
  asic: {
    sectionId: 'hw-eth-leaf',
    detail: '以太网交换 ASIC 在承载 RoCEv2 时同时做两件事：① 标准三层转发——按目的 IP 查路由表、用**五元组哈希做 ECMP**（注意 RoCEv2 的 UDP 目的端口恒为 4791，五元组里的哈希熵主要来自源 UDP 端口 sport 或不同 QP 映射！）；② 无损与拥塞控制硬件流水线——按 DSCP/优先级把包放进不同出口/入口队列，入口维护 PFC XOFF/XON 水线（防丢包兜底），出口队列按 RED 算法在 `kminMb` 与 `kmaxMb` 之间以概率给 IP 头 ECN 位打 CE 标记，触发下游回 CNP 通知源端 DCQCN 降速。',
    tip: '第 4 关与第 5 关正是这两部分的实战：M4 练 PFC/ECN/DCQCN 参数配合，M5 练 ECMP/E-ECMP 哈希熵与多 QP。切「协议栈」Tab 发 RoCE 包可看 Ethernet/IPv4/UDP(4791)/BTH 逐层字节。',
    keyword: 'ECMP',
    accent: '#38bdf8',
  },
  ports: {
    sectionId: 'hw-eth-leaf',
    summary: '以太网/RoCE 端口阵列：天青拉环光模块口与带外管理网口分区',
    detail: '这里接入的是服务器的 RoCE 网卡（以太网 NIC）光口或来自其他 Leaf 的上联光纤。虽然物理笼子形状（OSFP/QSFP-DD）与 IB 交换机相似、连的是同一种 400G 光模块，但链路层协议与网络配置完全不同：以太网口默认靠 MAC/IP 转发、ARP/邻居发现找下一跳，无需 SM 分配 LID。左侧独立区域的 RJ45 是带外管理网口（接机房 OOB 管理交换机），Console 口用于命令行初始化配置（防止设备网段配错把自己锁在外面进不去）。',
    tip: '在终端执行 `show pfc` 和 `show ecn` 查看端口级的 PFC Pause 统计与 ECN/CNP 三段计数变化。',
    keyword: 'PFC',
    accent: '#38bdf8',
  },
};

export const EXPLODED_PART_SPECS: Record<string, ExplodedPartSpec> = (() => {
  const out: Record<string, ExplodedPartSpec> = {};
  for (const [k, v] of Object.entries(SPECS)) {
    if (k.startsWith('switch:')) {
      out[`switch-ib:${k.slice(7)}`] = { ...v, ...IB_SWITCH_OVERRIDES[k.slice(7)] };
      out[`switch-eth:${k.slice(7)}`] = { ...v, ...ETH_SWITCH_OVERRIDES[k.slice(7)] };
    } else {
      out[k] = v;
    }
  }
  return out;
})();

export function resolveExplodeFamily(variantKey: string): string {
  const v = variantKey || '';
  if (v === 'gpu-sxm' || v === 'gpu-pcie' || v === 'cpu' || v === 'pcieSwitch' || v === 'storage' || v === 'sm' || v === 'nvs-rack') return v;
  if (v === 'nvs-chip' || v === 'nvs-chip-sharp') return 'nvs-chip';
  if (v.startsWith('nic-')) return 'nic';
  if (v.startsWith('ibLeaf') || v.startsWith('ibSpine')) return 'switch-ib';
  return 'switch-eth';
}

const HERO_PART_BY_FAMILY: Record<string, string> = {
  'gpu-sxm': 'die',
  'gpu-pcie': 'package',
  cpu: 'ihs',
  nic: 'asic',
  pcieSwitch: 'asic',
  'nvs-chip': 'asic',
  'nvs-rack': 'asic',
  storage: 'drives',
  sm: 'core',
  'switch-ib': 'asic',
  'switch-eth': 'asic',
};

export function heroPartKeyForVariant(variantKey: string): string {
  return HERO_PART_BY_FAMILY[resolveExplodeFamily(variantKey)] || 'asic';
}

/** Frozen bottom-to-top layer key order produced by buildExplodedLayers (must match builders.ts). */
export const EXPLODED_LAYER_KEYS_BY_VARIANT: Record<string, string[]> = {
  'gpu-sxm': ['pcb', 'package', 'hbm', 'die', 'stiffener'],
  'gpu-pcie': ['pcb', 'package', 'heatsink', 'shroud'],
  cpu: ['socket', 'package', 'ihs', 'dimm'],
  'nic-supernic': ['pcb', 'passive', 'asic', 'osfp'],
  'nic-hca': ['pcb', 'passive', 'asic', 'osfp'],
  pcieSwitch: ['pcb', 'trace', 'vrm', 'asic'],
  'nvs-chip': ['pcb', 'trace', 'asic', 'heatsink', 'osfp'],
  'nvs-chip-sharp': ['pcb', 'trace', 'asic', 'heatsink', 'osfp'],
  'nvs-rack': ['chassis', 'board', 'trace', 'asic', 'cooling'],
  storage: ['chassis', 'backplane', 'drives'],
  sm: ['base', 'frame', 'core'],
};

const SWITCH_LAYER_KEYS = ['chassis', 'board', 'asic', 'ports', 'fans', 'lid'];

export function explodeLayerKeysForVariant(variantKey: string): string[] {
  const known = EXPLODED_LAYER_KEYS_BY_VARIANT[variantKey];
  if (known) return known;
  const k = variantKey.split('-')[0];
  if (k === 'ibLeaf' || k === 'ibSpine' || k === 'ethLeaf' || k === 'ethSpine') return SWITCH_LAYER_KEYS;
  return LAYER_FALLBACK_KEYS();
}
function LAYER_FALLBACK_KEYS(): string[] { return EXPLODED_LAYER_KEYS_BY_VARIANT['nvs-chip']; }

/** Mirrors SceneManager.variantKeyFor(d) using topology host formFactor. */
export function variantKeyForDeviceModel(d: Device, topology?: Topology | null): string {
  switch (d.kind) {
    case 'gpu': {
      const h = d.hostId && topology ? topology.hosts.find((x) => x.id === d.hostId) : undefined;
      const form = h ? h.formFactor : d.nvlinkGen > 0 ? 'sxm' : 'pcie';
      return form === 'pcie' ? 'gpu-pcie' : 'gpu-sxm';
    }
    case 'nic':
      return d.nicRole === 'supernic' ? 'nic-supernic' : 'nic-hca';
    case 'nvSwitch':
      if (!d.hostId) return 'nvs-rack';
      return d.sharpCapable ? 'nvs-chip-sharp' : 'nvs-chip';
    case 'ibLeaf':
    case 'ibSpine':
    case 'ethLeaf':
    case 'ethSpine': {
      const pb = d.portCount <= 16 ? 'p16' : d.portCount <= 32 ? 'p32' : 'p64';
      return `${d.kind}-${pb}`;
    }
    default:
      return d.kind;
  }
}

export function explodeLayerKeysForDevice(d: Device, topology?: Topology | null): string[] {
  return explodeLayerKeysForVariant(variantKeyForDeviceModel(d, topology));
}

export function heroPartKeyForDevice(d: Device, topology?: Topology | null): string {
  return heroPartKeyForVariant(variantKeyForDeviceModel(d, topology));
}

export function getExplodedPartSpec(variantKey: string, layerKey: string): ExplodedPartSpec {
  const k = `${resolveExplodeFamily(variantKey)}:${layerKey}`;
  const hit = EXPLODED_PART_SPECS[k];
  if (hit) return hit;
  return {
    name: layerKey,
    en: layerKey,
    summary: '该硬件的内部组成部件',
    detail: '此部件属于当前硬件内部结构的一部分。爆炸拆解用于将层叠或包裹在一起的功能模块沿垂直轴展开，方便观察层级归属与空间关系。',
    tip: '可在百科对应硬件专章查看完整的部件说明与实验方法。',
    sectionId: 'landscape',
    keyword: '硬件',
    accent: '#38bdf8',
  };
}
