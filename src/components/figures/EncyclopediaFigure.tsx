import { useId, type ReactElement } from 'react';
import {
  HwCpuFigure,
  HwGpuFigure,
  HwNicFigure,
  HwNvSwitchFigure,
  HwPcieSwitchFigure,
  HwStorageFigure,
} from './HardwareFigures1';
import {
  HwCablesFigure,
  HwEthLeafFigure,
  HwEthSpineFigure,
  HwIbLeafFigure,
  HwIbSpineFigure,
  HwSmFigure,
} from './HardwareFigures2';
import { ConceptLandscapeFigure, ConceptPcieTreeFigure, ConceptVerbsQueuesFigure } from './ConceptFigures1';
import { ConceptClosTopologyFigure, ConceptNvlinkFabricFigure } from './ConceptFigures2';
import { C } from './Primitives';

export const AVAILABLE_FIGURE_IDS = [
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
  'concept-landscape',
  'concept-pcie-tree',
  'concept-verbs-queues',
  'concept-nvlink-fabric',
  'concept-clos-topology',
] as const;

export type EncyclopediaFigureId = (typeof AVAILABLE_FIGURE_IDS)[number];

function FallbackFigure({ id }: { id: string }): ReactElement {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <svg
      viewBox="0 0 720 340"
      style={{ display: 'block', width: '100%', height: 'auto' }}
      role="img"
      aria-label="示意图暂未收录"
      fontFamily='"Inter", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
    >
      <defs>
        <linearGradient id={`fl-fallback-bg-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={C.bg0} />
          <stop offset="100%" stopColor={C.bg1} />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="720" height="340" fill={`url(#fl-fallback-bg-${uid})`} />
      <rect x="236" y="108" width="248" height="112" rx="12" fill="#132034" stroke="#3b5275" strokeWidth="1.2" strokeDasharray="6 4" />
      <text x="360" y="158" textAnchor="middle" fill={C.text} fontSize="14" fontWeight="600">
        示意图暂未收录
      </text>
      <text x="360" y="186" textAnchor="middle" fill={C.muted} fontSize="11">
        {id}
      </text>
    </svg>
  );
}

export function EncyclopediaFigure({ id }: { id: string }): ReactElement {
  switch (id) {
    case 'hw-gpu':
      return <HwGpuFigure />;
    case 'hw-cpu':
      return <HwCpuFigure />;
    case 'hw-pcie-switch':
      return <HwPcieSwitchFigure />;
    case 'hw-nvswitch':
      return <HwNvSwitchFigure />;
    case 'hw-nic':
      return <HwNicFigure />;
    case 'hw-storage':
      return <HwStorageFigure />;
    case 'hw-ib-leaf':
      return <HwIbLeafFigure />;
    case 'hw-ib-spine':
      return <HwIbSpineFigure />;
    case 'hw-eth-leaf':
      return <HwEthLeafFigure />;
    case 'hw-eth-spine':
      return <HwEthSpineFigure />;
    case 'hw-sm':
      return <HwSmFigure />;
    case 'hw-cables':
      return <HwCablesFigure />;
    case 'concept-landscape':
      return <ConceptLandscapeFigure />;
    case 'concept-pcie-tree':
      return <ConceptPcieTreeFigure />;
    case 'concept-verbs-queues':
      return <ConceptVerbsQueuesFigure />;
    case 'concept-nvlink-fabric':
      return <ConceptNvlinkFabricFigure />;
    case 'concept-clos-topology':
      return <ConceptClosTopologyFigure />;
    default:
      return <FallbackFigure id={id} />;
  }
}

export default EncyclopediaFigure;
