import * as THREE from 'three';
import type { Device, DeviceKind, LinkMedium, Topology } from '../model';

/** Unified semantic protocol colors — shared by cables, ribbons, tokens, labels and tooltips. */
export const SEM = {
  pcie: '#f5a623',
  nvlink: '#22f3c5',
  nvlinkAlt: '#2dd4bf',
  smp: '#7dd3fc',
  ib: '#a78bfa',
  ibDeep: '#8b5cf6',
  eth: '#38bdf8',
  ethDeep: '#0ea5e9',
  ecn: '#fb923c',
  cnp: '#f472d0',
  pfc: '#fb4d6d',
  fcp: '#4ade80',
  sm: '#fbbf24',
  drop: '#ef4444',
  uec: '#a3e635',
  white: '#f8fafc',
  cyan: '#22d3ee',
} as const;

export const MEDIUM_FLOW_HEX: Record<LinkMedium, string> = {
  pcie: SEM.pcie,
  nvlink: SEM.nvlink,
  smp: SEM.smp,
  ib: SEM.ib,
  eth: SEM.eth,
};

export const MEDIUM_CABLE_HEX: Record<LinkMedium, string> = {
  pcie: '#9c6b38',
  nvlink: '#27857d',
  smp: '#5d9bc2',
  ib: '#5d4aa8',
  eth: '#2872b0',
};

export const MEDIUM_FLOW_RADIUS: Record<LinkMedium, number> = {
  pcie: 0.034,
  nvlink: 0.036,
  smp: 0.05,
  ib: 0.105,
  eth: 0.1,
};

export const MEDIUM_CABLE_RADIUS: Record<LinkMedium, number> = {
  pcie: 0.022,
  nvlink: 0.026,
  smp: 0.032,
  ib: 0.046,
  eth: 0.044,
};

export const MEDIUM_FLOW_NUM: Record<LinkMedium, number> = {
  pcie: new THREE.Color(MEDIUM_FLOW_HEX.pcie).getHex(),
  nvlink: new THREE.Color(MEDIUM_FLOW_HEX.nvlink).getHex(),
  smp: new THREE.Color(MEDIUM_FLOW_HEX.smp).getHex(),
  ib: new THREE.Color(MEDIUM_FLOW_HEX.ib).getHex(),
  eth: new THREE.Color(MEDIUM_FLOW_HEX.eth).getHex(),
};

export function mediumColorNum(m: LinkMedium): number {
  return MEDIUM_FLOW_NUM[m];
}

export function fabricAccentHex(fabric: string): string {
  if (fabric === 'ib') return SEM.ib;
  if (fabric === 'uet') return SEM.uec;
  return SEM.eth;
}

export function deviceAccentHex(kind: DeviceKind, topology?: Topology | null, nicRole?: string): string {
  switch (kind) {
    case 'gpu':
      return '#76b900';
    case 'cpu':
      return SEM.smp;
    case 'pcieSwitch':
      return SEM.pcie;
    case 'nvSwitch':
      return SEM.nvlink;
    case 'nic':
      if (nicRole === 'supernic') return SEM.cyan;
      return fabricAccentHex(topology?.policy.fabric ?? 'rocev2');
    case 'storage':
      return '#cbd5e1';
    case 'ibLeaf':
    case 'ibSpine':
      return SEM.ib;
    case 'ethLeaf':
    case 'ethSpine':
      return SEM.eth;
    case 'sm':
      return SEM.sm;
    default:
      return '#94a3b8';
  }
}

export function kindShortLabel(kind: DeviceKind): string {
  switch (kind) {
    case 'gpu':
      return 'GPU';
    case 'cpu':
      return 'CPU/NUMA';
    case 'pcieSwitch':
      return 'PCIe SW';
    case 'nvSwitch':
      return 'NVSwitch';
    case 'nic':
      return 'HCA/NIC';
    case 'storage':
      return 'NVMe';
    case 'ibLeaf':
      return 'IB Leaf';
    case 'ibSpine':
      return 'IB Spine';
    case 'ethLeaf':
      return 'RoCE Leaf';
    case 'ethSpine':
      return 'RoCE Spine';
    case 'sm':
      return 'Subnet Mgr';
    default:
      return String(kind);
  }
}

export function isExternalRackKind(kind: DeviceKind): boolean {
  return kind === 'ibLeaf' || kind === 'ibSpine' || kind === 'ethLeaf' || kind === 'ethSpine';
}

export function isSwitchKind(kind: DeviceKind): boolean {
  return isExternalRackKind(kind) || kind === 'nvSwitch';
}

/** Formats a Gb/s number compactly. */
export function formatRateGbps(gbps: number): string {
  if (!Number.isFinite(gbps)) return '0 Gb/s';
  if (gbps >= 1000) return `${(gbps / 1000).toFixed(2)} Tb/s`;
  if (gbps >= 100) return `${Math.round(gbps)} Gb/s`;
  if (gbps >= 10) return `${gbps.toFixed(1)} Gb/s`;
  return `${gbps.toFixed(2)} Gb/s`;
}

// Reusable scratch colors for ramp evaluation (never held across calls that overwrite them).
const _cA = new THREE.Color();
const _cB = new THREE.Color();

function lerpHex(a: string, b: string, t: number, out: THREE.Color): THREE.Color {
  _cA.set(a);
  _cB.set(b);
  out.copy(_cA).lerp(_cB, Math.max(0, Math.min(1, t)));
  return out;
}

/** Cyan -> yellow -> orange -> red utilization ramp. */
export function writeUtilColor(u: number, out: THREE.Color): THREE.Color {
  const v = Math.max(0, u);
  if (v < 0.4) return lerpHex('#22d3ee', '#38bdf8', v / 0.4, out);
  if (v < 0.65) return lerpHex('#38bdf8', '#facc15', (v - 0.4) / 0.25, out);
  if (v < 0.88) return lerpHex('#facc15', '#fb923c', (v - 0.65) / 0.23, out);
  return lerpHex('#fb923c', '#ef4444', Math.min(1, (v - 0.88) / 0.2), out);
}

/** Queue depth ramp (queueMb): cool cyan -> yellow -> red. */
export function writeQueueColor(qMb: number, out: THREE.Color): THREE.Color {
  const t = Math.max(0, Math.min(1, qMb / 20));
  if (t < 0.5) return lerpHex('#22d3ee', '#facc15', t / 0.5, out);
  return lerpHex('#facc15', '#ef4444', (t - 0.5) / 0.5, out);
}

/** IB credit availability (0 depleted = red, 100 full = green). */
export function writeCreditColor(pct: number, out: THREE.Color): THREE.Color {
  const t = Math.max(0, Math.min(1, pct / 100));
  if (t < 0.5) return lerpHex('#ef4444', '#facc15', t / 0.5, out);
  return lerpHex('#facc15', '#4ade80', (t - 0.5) / 0.5, out);
}

/** Short label text for devices in 3D DOM overlay. */
export function deviceShortText(d: Device, metricLoad?: number): string {
  switch (d.kind) {
    case 'gpu':
      return `${d.label} · NUMA${d.numa}`;
    case 'nic':
      return `${d.label}${d.rail ? ` · rail${d.rail}` : ''}`;
    case 'ibLeaf':
    case 'ibSpine':
    case 'ethLeaf':
    case 'ethSpine':
      return metricLoad !== undefined ? `${d.label} · ${metricLoad}%` : d.label;
    case 'nvSwitch':
      return d.hostId ? `${d.label} · NVL` : (metricLoad !== undefined ? `${d.label} · ${metricLoad}%` : d.label);
    default:
      return d.label;
  }
}
