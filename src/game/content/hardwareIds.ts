import type { DeviceKind } from '../model';

/** 3D 设备类别 -> 百科「硬件图鉴」专章 ID 的唯一映射。 */
export const HARDWARE_SECTION_ID_BY_KIND: Record<DeviceKind, string> = {
  gpu: 'hw-gpu',
  cpu: 'hw-cpu',
  pcieSwitch: 'hw-pcie-switch',
  nvSwitch: 'hw-nvswitch',
  nic: 'hw-nic',
  storage: 'hw-storage',
  ibLeaf: 'hw-ib-leaf',
  ibSpine: 'hw-ib-spine',
  ethLeaf: 'hw-eth-leaf',
  ethSpine: 'hw-eth-spine',
  sm: 'hw-sm',
};

/** 百科硬件图鉴全部 12 个章节 ID（11 种 DeviceKind + 线缆/光模块介质）。 */
export const HARDWARE_GUIDE_SECTION_IDS = [
  'hw-gpu',
  'hw-cpu',
  'hw-pcie-switch',
  'hw-nvswitch',
  'hw-nic',
  'hw-storage',
  'hw-ib-leaf',
  'hw-ib-spine',
  'hw-eth-leaf',
  'hw-eth-spine',
  'hw-sm',
  'hw-cables',
] as const;

/** 百科所有可用 SVG 矢量插画 ID 列表（由 EncyclopediaFigure 组件库渲染）。 */
export const ENCYCLOPEDIA_FIGURE_IDS = [
  ...HARDWARE_GUIDE_SECTION_IDS,
  'concept-landscape',
  'concept-pcie-tree',
  'concept-verbs-queues',
  'concept-nvlink-fabric',
  'concept-clos-topology',
] as const;

export type EncyclopediaFigureId = (typeof ENCYCLOPEDIA_FIGURE_IDS)[number];
