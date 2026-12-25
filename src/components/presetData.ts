export interface QuickSceneCard {
  id: string
  name: string
  tag: string
  description: string
  accent: string
}

export const QUICK_SCENE_CARDS: QuickSceneCard[] = [
  { id: 'hgx-h100-single', name: 'HGX H100 单机解剖', tag: 'NVLink · PCIe', description: '8-GPU SXM 基板、NVSwitch 与 PCIe RC 内部路径', accent: '#4ade80' },
  { id: 'dual-socket-pcie-8', name: 'PCIe 双路迷宫', tag: 'NUMA · IOMMU', description: '双 Socket Root Complex、跨 NUMA 与 P2P 门禁', accent: '#58a6ff' },
  { id: 'two-node-roce', name: '双机 RDMA 直连', tag: 'RoCEv2 · Verbs', description: '两台 HGX 直连 HCA，观察 QP、PSN 与 GDR', accent: '#38f2d0' },
  { id: 'cluster-roce-rail', name: '8 机 Rail 集群', tag: 'RoCEv2 · Rail', description: '轨道对齐 Leaf 与 Rail-Clos 跨轨流量对比', accent: '#a78bfa' },
  { id: 'nvl72-rack', name: 'NVL72 机架域', tag: 'Scale-up · NVL72', description: '72 GPU NVLink 域、铜互联背板与机架供电/托盘视角', accent: '#4ade80' },
  { id: 'cluster-ib-clos', name: 'IB Fat-tree 集群', tag: 'InfiniBand · SM', description: 'Subnet Manager、LID/LFT 与自适应路由/SHARP', accent: '#fbbf24' },
]

export const RED_LINE_FACTS = [
  { tag: 'RDMA 语义红线', text: '纯 RDMA Write 不消耗接收端 WQE，也不产生接收端 CQE；只有带 Immediate 的 Write 或 Send 才会敲醒接收端 RQ。' },
  { tag: 'RoCEv2 封装红线', text: 'RoCEv2 目的 UDP 端口恒为 4791，UDP 头之后直接是 BTH，没有 GRH；RoCEv1 则直接承载在以太网帧里。' },
  { tag: 'NVLink 带宽红线', text: 'NVLink 标称带宽常是双向合计：例如单向 450 GB/s、双向合计 900 GB/s。比较 PCIe 与 NVLink 时先统一单向/双向口径。' },
  { tag: '拥塞控制红线', text: 'ECN/DCQCN 必须早于 PFC 触发。只开 PFC 不开 ECN 能保住不丢包，却容易把拥塞扩散与队头阻塞带进全网。' },
  { tag: 'Verbs 队列红线', text: '接收端 RQ 没有预投递 Recv WQE 时收到 Send，会触发 RNR NAK 并耗尽 RNR Retry；纯 Write 即使 RQ 为空也能成功。' },
]
