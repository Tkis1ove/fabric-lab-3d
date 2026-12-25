import type { DeviceKind, FabricKind, LinkMedium, NetworkPolicy } from '@/game/model'

export type BandwidthUnit = 'GB/s' | 'Gb/s'

export const DEVICE_KIND_LABELS: Record<DeviceKind, string> = {
  gpu: 'GPU 加速卡',
  cpu: 'CPU / RC',
  pcieSwitch: 'PCIe Switch',
  nvSwitch: 'NVSwitch',
  nic: 'HCA / NIC',
  storage: 'NVMe 存储',
  ibLeaf: 'IB Leaf',
  ibSpine: 'IB Spine',
  ethLeaf: 'ETH Leaf',
  ethSpine: 'ETH Spine',
  sm: 'Subnet Manager',
}

export const DEVICE_KIND_SHORT: Record<DeviceKind, string> = {
  gpu: 'GPU',
  cpu: 'CPU',
  pcieSwitch: 'PCIe SW',
  nvSwitch: 'NVSW',
  nic: 'HCA',
  storage: 'NVMe',
  ibLeaf: 'IB Leaf',
  ibSpine: 'IB Spine',
  ethLeaf: 'ETH Leaf',
  ethSpine: 'ETH Spine',
  sm: 'SM',
}

export const MEDIUM_LABELS: Record<LinkMedium, string> = {
  pcie: 'PCIe',
  nvlink: 'NVLink',
  smp: 'SMP',
  ib: 'InfiniBand',
  eth: 'Ethernet',
}

export const MEDIUM_COLORS: Record<LinkMedium, string> = {
  pcie: '#58a6ff',
  nvlink: '#4ade80',
  smp: '#94a3b8',
  ib: '#a78bfa',
  eth: '#38f2d0',
}

export const LAYER_LABELS: Record<string, string> = {
  internal: '机内互连',
  'fabric-down': 'Fabric 下行',
  'fabric-up': 'Fabric 上联',
  peer: '点对点直连',
}

export function formatNum(value: number | undefined | null, digits = 1): string {
  if (value === undefined || value === null || !Number.isFinite(value)) return '—'
  return value.toFixed(digits)
}

export function formatInt(value: number | undefined | null): string {
  if (value === undefined || value === null || !Number.isFinite(value)) return '—'
  return Math.round(value).toLocaleString('zh-CN')
}

export function formatSimTime(simTimeSec: number): string {
  if (!Number.isFinite(simTimeSec)) return '0.0 µs'
  const abs = Math.abs(simTimeSec)
  if (abs < 1e-9) return '0.0 ns'
  if (abs < 1e-6) return `${(simTimeSec * 1e9).toFixed(1)} ns`
  if (abs < 1e-3) return `${(simTimeSec * 1e6).toFixed(2)} µs`
  if (abs < 1) return `${(simTimeSec * 1e3).toFixed(3)} ms`
  return `${simTimeSec.toFixed(3)} s`
}

/** Convert decimal GB/s to display string in selected unit. */
export function formatGbs(gbs: number, unit: BandwidthUnit, withUnit = true): string {
  const v = unit === 'GB/s' ? gbs : gbs * 8
  const digits = Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 100 ? 1 : 2
  return `${formatNum(v, digits)}${withUnit ? ` ${unit}` : ''}`
}

/** Convert decimal Gb/s to display string in selected unit. */
export function formatGbps(gbps: number, unit: BandwidthUnit, withUnit = true): string {
  return formatGbs(gbps / 8, unit, withUnit)
}

export function formatLid(lid: number, fabric: FabricKind): string {
  if (fabric !== 'ib') return lid ? `0x${lid.toString(16)}（非 IB 保留值）` : '0（RoCE/以太网无 SM LID）'
  if (!lid || lid === 0xffff) return '未分配 (0xffff)'
  return `0x${lid.toString(16).toUpperCase()} (${lid})`
}

export function formatObjectiveValue(value: number, unit: string): string {
  if (!Number.isFinite(value)) return '—'
  const u = unit.trim()
  if (u === '%' || u === 'pct') return `${value.toFixed(1)}%`
  if (u === 'bool') return value ? '是' : '否'
  const digits = Math.abs(value) > 0 && Math.abs(value) < 1 ? 3 : Math.abs(value) >= 100 ? 1 : 2
  return `${Number(value.toFixed(digits))}${u ? ` ${u}` : ''}`
}

export function objectiveRatio(current: number, target: number, op: string, passed: boolean): number {
  if (passed) return 1
  if (!Number.isFinite(current) || !Number.isFinite(target)) return 0
  if (op === '>=') return target === 0 ? 0 : Math.max(0, Math.min(0.98, current / target))
  if (op === '<=') {
    if (target <= 0) return current <= target ? 1 : 0
    return Math.max(0.04, Math.min(0.98, target / Math.max(current, target * 1.02)))
  }
  return Math.max(0.05, Math.min(0.95, target === 0 ? 0 : 1 - Math.abs(current - target) / Math.max(Math.abs(target), 1)))
}

export function pcieRawGbpsPerLane(gen: number): number {
  if (gen <= 4) return 16
  if (gen === 5) return 32
  if (gen === 6) return 64
  return 128
}

export const PCIE_SPEED_DEFAULTS: Record<4 | 5 | 6 | 7, number> = {
  4: 256,
  5: 512,
  6: 1024,
  7: 2048,
}

export function safePct(numerator: number, denominator: number): number {
  if (!denominator || !Number.isFinite(denominator)) return 0
  return Math.max(0, Math.min(100, (numerator / denominator) * 100))
}

export function fabricLabel(fabric: FabricKind): string {
  if (fabric === 'ib') return 'InfiniBand'
  if (fabric === 'rocev2') return 'RoCEv2 (UDP/IP)'
  if (fabric === 'rocev1') return 'RoCEv1 (Eth)'
  return 'UEC / UET'
}

export function getPolicySummary(policy: NetworkPolicy): string {
  return `${fabricLabel(policy.fabric)} · ${policy.routing.toUpperCase()} · QP×${policy.qpPerConn}`
}

export async function toggleFullscreen(): Promise<boolean> {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen()
      return false
    }
    await document.documentElement.requestFullscreen()
    return true
  } catch {
    return Boolean(document.fullscreenElement)
  }
}
