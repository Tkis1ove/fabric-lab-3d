import { useEffect, useMemo, useState } from 'react'
import { Braces, Camera, Crosshair, Layers3, Package, Sparkles } from 'lucide-react'
import { buildPacketHeader } from '@/game/content/headers'
import type { HeaderExplanation, PacketHeaderInput } from '@/game/contracts'
import type { FabricKind, FlowSummary, LinkMedium, NetworkPolicy, Topology } from '@/game/model'
import { formatNum } from './format'
import { useUi } from './uiContext'
import { InlineNotice, Meter } from './uiPrimitives'

function shortSegmentName(name: string): string {
  const head = name.split(/[（(]/)[0].trim()
  // 常见头/尾段的精确短名：保证 LRH/BTH/ICRC/VCRC/LCRC/FCS 等缩写完整显示
  if (/Ethernet FCS/i.test(name)) return 'FCS'
  if (/最小帧填充|^Pad（/.test(name)) return 'Pad'
  if (/Ethernet Header/i.test(name)) return 'Eth'
  if (/IPv4/.test(head)) return 'IPv4'
  if (/IPv6/.test(head)) return 'IPv6'
  if (/UDP/.test(head)) return 'UDP'
  if (/TCP/.test(head)) return 'TCP'
  if (/STP Token/.test(head)) return 'STP'
  if (/SDP Token/.test(head)) return 'SDP'
  if (/TLP Base Header/.test(head)) return 'TLP头'
  if (/VCRC/.test(head)) return 'VCRC'
  if (/ICRC/.test(head)) return 'ICRC'
  if (/LCRC/.test(head)) return 'LCRC'
  if (/NVLink 包/.test(head)) return 'NVLink'
  if (/NVLink 链路完整性/.test(head)) return 'CRC'
  if (/UPI/.test(head) && /Flit/.test(head)) return 'UPI'
  if (/CRC/.test(head)) return 'CRC'
  if (/MAD 公共头/.test(head)) return 'MAD'
  if (/SMP 专用固定字段/.test(head)) return 'M_Key'
  if (/SMP Attribute Data/.test(head)) return 'Data'
  if (/Directed Route/.test(head)) return 'DR路径'
  if (/Doorbell MMIO 数据/.test(head)) return 'Doorbell'
  if (/FLIT 共享开销/.test(head)) return 'FLIT'
  if (/^Payload/.test(head) || /Data Payload/.test(head) || /Application Payload/.test(head)
    || /NVLink Payload/.test(head) || /UET Payload/.test(head) || /承载数据/.test(head)) {
    return 'Payload'
  }
  if (/UET SES/.test(head)) return 'SES'
  if (/UET PDS/.test(head)) return 'PDS'
  if (/^CMS /.test(head)) return 'CMS'
  if (/UFH_32/.test(head)) return 'UFH'

  // 兜底：取括号前 ASCII 缩写字（去掉 Header/Token 尾巴），不截断 2~8 字符的缩写
  const asciiToken = head.match(/^[A-Za-z0-9_+/-]+/)?.[0]
  if (asciiToken) {
    const cleaned = asciiToken.replace(/Header$/i, '').replace(/Token$/i, '')
    const out = cleaned || asciiToken
    return out.length <= 8 ? out : out.slice(0, 8)
  }
  return head.slice(0, 5) || name.slice(0, 5)
}

export function ByteStrip({ exp, selected, onSelect }: { exp: HeaderExplanation; selected: number; onSelect: (idx: number) => void }) {
  return (
    <div className="fl-byte-strip-scroll" style={{ width: '100%', overflowX: 'auto', maxWidth: '100%' }}>
      <div
        className="fl-byte-strip"
        role="list"
        aria-label="报文字节分段条"
        style={{ display: 'flex', flexWrap: 'wrap', width: '100%', maxWidth: '100%', gap: 4, boxSizing: 'border-box' }}
      >
        {exp.segments.map((seg, i) => {
          const isSel = i === selected
          return (
            <button
              key={`${seg.name}-${i}`}
              type="button"
              role="listitem"
              className={`fl-byte-seg ${isSel ? 'is-selected' : ''} ${seg.highlight ? 'is-highlight' : ''}`}
              style={{
                backgroundColor: seg.color,
                flex: `0 1 ${Math.max(12, Math.min(100, Math.round((seg.bytes / Math.max(1, exp.totalWireBytes)) * 100)))}%`,
                minWidth: seg.bytes < 8 ? 38 : 46,
                maxWidth: '100%',
                boxSizing: 'border-box',
                padding: '3px 2px',
              }}
              onClick={() => onSelect(i)}
              title={`${seg.name} · ${seg.bytes} Bytes · ${seg.layer}\n点击查看字段详情`}
            >
              <span
                className="fl-byte-seg__name"
                style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%', fontSize: 10, lineHeight: 1.15 }}
              >
                {shortSegmentName(seg.name)}
              </span>
              <span className="fl-byte-seg__bytes" style={{ fontSize: 9.5, lineHeight: 1.1 }}>{seg.bytes}B</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

const fieldColStyle = { whiteSpace: 'normal', overflowWrap: 'anywhere', wordBreak: 'normal', minWidth: 0 } as const
const codeCellStyle = { fontSize: 10.5, whiteSpace: 'normal', wordBreak: 'break-all' } as const

export function HeaderExplanationView({
  exp,
  onInspectSegment,
  totalLabel,
}: {
  exp: HeaderExplanation
  onInspectSegment?: (segIndex: number) => void
  totalLabel?: string
}) {
  const [selected, setSelected] = useState(0)
  const activeIdx = Math.min(selected, Math.max(0, exp.segments.length - 1))
  const active = exp.segments[activeIdx]

  const isPcieExp = exp.title.includes('PCIe') || exp.title.includes('TLP')
  const statTotalLabel = totalLabel ?? '帧 / TLP 总字节'
  const statTotalTitle = isPcieExp
    ? 'PCIe 口径：Gen3–5 为 STP(4B)+TLP头+Payload+LCRC(4B)（FLIT 模式见副标题）；不含 IB/RoCE 的 ICRC/VCRC，也不含 DLLP/SKP 与 128b/130b 编码开销'
    : exp.title.includes('InfiniBand')
      ? 'IB 逻辑包口径：LRH 至 ICRC + VCRC 总长，含端到端 ICRC 与逐跳 VCRC，不含物理层起止定界与线路编码开销'
      : exp.title.includes('RoCE') || exp.title.includes('TCP') || exp.title.includes('UEC')
        ? '以太网线帧口径：含 FCS(4B)，不含前导码(8B) 与帧间隙 IFG(12B)'
        : '逻辑块口径：教学示意封装各段字节合计（详见副标题说明）'

  return (
    <div className="fl-header-exp">
      <div className="fl-pkt-title-block">
        <h3>{exp.title}</h3>
        <p>{exp.subtitle}</p>
      </div>
      <div className="fl-pkt-stats">
        <div title={statTotalTitle}>
          <span style={{ whiteSpace: 'normal', lineHeight: 1.2, textAlign: 'center' }}>{statTotalLabel}</span>
          <strong>{exp.totalWireBytes} B</strong>
        </div>
        <div><span style={{ whiteSpace: 'normal', lineHeight: 1.2, textAlign: 'center' }}>协议头(不含FCS)</span><strong>{exp.headersBytes} B</strong></div>
        <div><span style={{ whiteSpace: 'normal', lineHeight: 1.2, textAlign: 'center' }}>有效载荷</span><strong>{exp.payloadBytes} B</strong></div>
        <div><span style={{ whiteSpace: 'normal', lineHeight: 1.2, textAlign: 'center' }}>载荷效率</span><strong className="fl-text-cyan">{formatNum(exp.efficiencyPct, 1)}%</strong></div>
      </div>
      <Meter ratio={exp.efficiencyPct / 100} tone="cyan" />
      <ByteStrip
        exp={exp}
        selected={activeIdx}
        onSelect={(idx) => {
          setSelected(idx)
          onInspectSegment?.(idx)
        }}
      />

      {active && (
        <div className="fl-seg-detail-card">
          <div className="fl-seg-detail-head" style={{ flexWrap: 'wrap', minWidth: 0 }}>
            <span className="fl-seg-color-dot" style={{ background: active.color }} />
            <strong style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', wordBreak: 'normal', minWidth: 0 }}>{active.name}</strong>
            <span className="fl-badge fl-badge--blue" style={{ flexShrink: 0 }}>{active.layer}</span>
            <span className="fl-mono-dim" style={{ flexShrink: 0 }}>{active.bytes} Bytes</span>
          </div>
          <div className="fl-field-table-wrap" style={{ width: '100%', maxWidth: '100%', overflowX: 'auto' }}>
            <table className="fl-field-table" style={{ tableLayout: 'fixed', width: '100%' }}>
              <colgroup><col style={{ width: '26%' }} /><col style={{ width: '34%' }} /><col style={{ width: '40%' }} /></colgroup>
              <thead><tr><th>字段</th><th>值</th><th>工程含义 / 备注</th></tr></thead>
              <tbody>
                {active.fields.map((f, i) => (
                  <tr key={`${f.label}-${i}`}>
                    <td style={fieldColStyle}>{f.label}</td>
                    <td style={fieldColStyle}><code style={codeCellStyle} title={f.value}>{f.value}</code></td>
                    <td className="fl-field-note" style={{ ...fieldColStyle }}>{f.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="fl-seg-accordions">
        {exp.segments.map((seg, i) => (
          <details key={`${seg.name}-acc-${i}`} className="fl-seg-details">
            <summary onClick={() => { setSelected(i); onInspectSegment?.(i) }}>
              <span className="fl-seg-color-dot" style={{ background: seg.color }} />
              <strong>{seg.name}</strong>
              <span className="fl-layer-badge">{seg.layer}</span>
              <span className="fl-mono-dim">{seg.bytes} B</span>
            </summary>
            <div className="fl-seg-details-body">
              <table className="fl-field-table" style={{ tableLayout: 'fixed', width: '100%' }}>
                <colgroup><col style={{ width: '26%' }} /><col style={{ width: '34%' }} /><col style={{ width: '40%' }} /></colgroup>
                <tbody>
                  {seg.fields.map((f, fi) => (
                    <tr key={`${f.label}-${fi}`}>
                      <td style={fieldColStyle}>{f.label}</td>
                      <td style={fieldColStyle}><code style={codeCellStyle} title={f.value}>{f.value}</code></td>
                      <td className="fl-field-note" style={{ ...fieldColStyle }}>{f.note || ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ))}
      </div>

      {exp.notes.length > 0 && (
        <div className="fl-notes-card">
          <div className="fl-mini-label">协议教学要点</div>
          {exp.notes.map((n, i) => <div key={i} className="fl-note-item"><Sparkles size={12} /> <span>{n}</span></div>)}
        </div>
      )}
    </div>
  )
}

function safeBuild(input: PacketHeaderInput): { exp: HeaderExplanation | null; err: string } {
  try {
    return { exp: buildPacketHeader(input), err: '' }
  } catch (err) {
    return { exp: null, err: err instanceof Error ? err.message : String(err) }
  }
}

const PCIE_OPCODES = ['MWr', 'MRd', 'CplD']
const IB_OPCODES = [
  'RDMA_WRITE', 'RDMA_WRITE_IMM', 'RDMA_SEND', 'RDMA_SEND_IMM', 'RDMA_READ', 'ATOMIC_FA', 'ATOMIC_CAS',
  'ACK', 'PFC', 'FCP', 'SMP',
]
const ETH_OPCODES = [
  'RDMA_WRITE', 'RDMA_WRITE_IMM', 'RDMA_SEND', 'RDMA_SEND_IMM', 'RDMA_READ', 'ATOMIC_FA', 'ATOMIC_CAS',
  'ACK', 'CNP', 'PFC', 'TCP_SEND',
]
const INTERCONNECT_OPCODES = [
  'RDMA_WRITE', 'RDMA_WRITE_IMM', 'RDMA_SEND', 'RDMA_SEND_IMM', 'RDMA_READ', 'ATOMIC_FA', 'ATOMIC_CAS',
]

const INTERNAL_MEDIA: readonly LinkMedium[] = ['pcie', 'nvlink', 'smp']

type ManualHeaderInput = PacketHeaderInput & { pcieGen?: 4 | 5 | 6 | 7 }

const INITIAL_MANUAL: ManualHeaderInput = {
  fabric: 'rocev2',
  medium: 'eth',
  opcode: 'RDMA_WRITE',
  srcLabel: 'GPU0 / HCA0',
  dstLabel: 'GPU8 / HCA8',
  sizeBytes: 1024,
  payloadBytes: 1024,
  mtuBytes: 4096,
  dscp: 26,
  ecn: 2,
  priority: 3,
  vl: 0,
  dlid: 2,
  slid: 1,
  destQpn: 1201,
  srcQpn: 201,
  psn: 1001,
  segmentPart: 'ONLY',
  hasImm: false,
  immData: 0x12345678,
}

interface PreviewSegmentSpec {
  key: string
  medium: LinkMedium
  fabric: FabricKind
  label: string
  isNetwork: boolean
}

function pickLocalMedium(topology: Topology, srcId?: string, dstId?: string): LinkMedium {
  const direct = topology.links.find((l) =>
    INTERNAL_MEDIA.includes(l.medium) && ((l.a === srcId && l.b === dstId) || (l.a === dstId && l.b === srcId)))
  if (direct) return direct.medium
  const localLinks = topology.links.filter((l) => INTERNAL_MEDIA.includes(l.medium) && (l.a === srcId || l.b === srcId))
  for (const pref of ['nvlink', 'pcie', 'smp'] as const) {
    if (localLinks.some((l) => l.medium === pref)) return pref
  }
  return 'pcie'
}

function findHostNetworkMedium(topology: Topology, hostId: string | null, fabric: FabricKind): 'ib' | 'eth' {
  if (hostId !== null) {
    const nicIds = new Set(
      topology.devices.filter((d) => d.hostId === hostId && d.kind === 'nic').map((d) => d.id),
    )
    // 看本机 NIC 自身的出机网络链路介质（不是机箱上随便一条 ib/eth 链路）
    const nicUplink = topology.links.find((l) =>
      (l.medium === 'ib' || l.medium === 'eth') && (nicIds.has(l.a) || nicIds.has(l.b)))
    if (nicUplink) return nicUplink.medium as 'ib' | 'eth'
  }
  return fabric === 'ib' ? 'ib' : 'eth'
}

/** 依据流真实路径链路（pathLinkIds）推导该流包含的封装介质段；缺失时按同 host 退化判断。 */
function buildPreviewSegments(flow: FlowSummary | null, topology: Topology, policy: NetworkPolicy): PreviewSegmentSpec[] {
  const linkById = new Map(topology.links.map((l) => [l.id, l]))
  const devById = new Map(topology.devices.map((d) => [d.id, d]))
  const pathIds = flow?.pathLinkIds ?? []
  const pathLinks = pathIds.map((id) => linkById.get(id)).filter((l): l is Topology['links'][number] => Boolean(l))

  const pathMedia: LinkMedium[] = []
  for (const l of pathLinks) {
    if (!pathMedia.includes(l.medium)) pathMedia.push(l.medium)
  }

  const srcDev = flow ? devById.get(flow.srcId) : undefined
  const dstDev = flow ? devById.get(flow.dstId) : undefined
  const sameHost = Boolean(srcDev?.hostId && dstDev?.hostId && srcDev.hostId === dstDev.hostId)

  let internalMedia: LinkMedium[] = pathMedia.filter((m) => INTERNAL_MEDIA.includes(m))
  let hasNetIb = pathMedia.includes('ib')
  let hasNetEth = pathMedia.includes('eth')

  if (pathLinks.length === 0) {
    if (sameHost) {
      // 源和目的 hostId 相同且非 null：纯机内流
      internalMedia = [pickLocalMedium(topology, flow?.srcId, flow?.dstId)]
      hasNetIb = false
      hasNetEth = false
    } else if (flow) {
      internalMedia = [pickLocalMedium(topology, flow.srcId)]
      const netMedium = findHostNetworkMedium(topology, srcDev?.hostId ?? null, policy.fabric)
      hasNetIb = netMedium === 'ib'
      hasNetEth = netMedium === 'eth'
    } else {
      internalMedia = []
      hasNetIb = policy.fabric === 'ib'
      hasNetEth = policy.fabric !== 'ib'
    }
  } else if (sameHost && !pathMedia.includes('ib') && !pathMedia.includes('eth')) {
    hasNetIb = false
    hasNetEth = false
  }

  const specs: PreviewSegmentSpec[] = []
  // 内部段按路径行进顺序放在按钮左侧（GPU → NIC），网络段放右侧
  for (const m of internalMedia) {
    if (m === 'pcie') specs.push({ key: 'local:pcie', medium: 'pcie', fabric: policy.fabric, label: '机内 PCIe 段 · TLP', isNetwork: false })
    else if (m === 'nvlink') specs.push({ key: 'local:nvlink', medium: 'nvlink', fabric: policy.fabric, label: '机内 NVLink 段 · 事务', isNetwork: false })
    else if (m === 'smp') specs.push({ key: 'local:smp', medium: 'smp', fabric: policy.fabric, label: '跨 Socket 段 · UPI/xGMI', isNetwork: false })
  }

  if (hasNetIb) {
    specs.push({ key: 'net:ib', medium: 'ib', fabric: 'ib', label: '网络段 · InfiniBand', isNetwork: true })
  }
  if (hasNetEth) {
    const ethFabric: FabricKind = policy.fabric === 'ib' ? 'rocev2' : policy.fabric
    const label = ethFabric === 'rocev1' ? '网络段 · RoCEv1' : ethFabric === 'uet' ? '网络段 · UET' : '网络段 · RoCEv2'
    specs.push({ key: `net:${ethFabric}`, medium: 'eth', fabric: ethFabric, label, isNetwork: true })
  }
  return specs
}

function totalLabelForMedium(m: LinkMedium): string {
  if (m === 'pcie') return 'TLP 包字节'
  if (m === 'ib') return '线上包字节'
  if (m === 'eth') return '线上帧字节'
  return '逻辑块字节'
}

export default function ProtocolPanel() {
  const { controller, snapshot, pushNotice } = useUi()
  const [mode, setMode] = useState<'live' | 'manual'>('live')
  const [flowId, setFlowId] = useState<string | null>(null)
  const [previewSegKey, setPreviewSegKey] = useState<string | null>(null)
  const [captureFailed, setCaptureFailed] = useState(false)
  const [manual, setManual] = useState<ManualHeaderInput>(INITIAL_MANUAL)
  const [immDraft, setImmDraft] = useState('0x12345678')

  const policy = snapshot.topology.policy
  const packetId = snapshot.selection.packetId
  const selectedToken = packetId !== null && snapshot.packetDetail ? snapshot.packetDetail : null

  // 3D 点包或捕获按钮选中真实飞行包时，立刻切回实时模式展示真实包详情
  useEffect(() => {
    if (packetId !== null) {
      setMode('live')
      setCaptureFailed(false)
    }
  }, [packetId])

  // 只保留 src/dst 都属于当前拓扑设备的流，避免上一关残留 stopped 流污染默认预览
  const deviceIdSet = useMemo(() => new Set(snapshot.topology.devices.map((d) => d.id)), [snapshot.topology.devices])
  const topologyFlows = useMemo(
    () => snapshot.flows.filter((f) => deviceIdSet.has(f.srcId) && deviceIdSet.has(f.dstId)),
    [snapshot.flows, deviceIdSet],
  )
  const activeFlows = useMemo(() => topologyFlows.filter((f) => f.status === 'active'), [topologyFlows])
  const historyFlows = useMemo(() => topologyFlows.filter((f) => f.status !== 'active'), [topologyFlows])
  const effectiveFlow = useMemo(
    () => topologyFlows.find((f) => f.id === flowId) || activeFlows[0] || topologyFlows[0] || null,
    [topologyFlows, flowId, activeFlows],
  )

  const previewSegments = useMemo(
    () => buildPreviewSegments(effectiveFlow, snapshot.topology, policy),
    [effectiveFlow, snapshot.topology, policy],
  )
  const defaultPreviewSegKey = (previewSegments.find((s) => s.isNetwork) || previewSegments[0])?.key || ''
  const activePreviewSeg = previewSegments.find((s) => s.key === previewSegKey)
    || previewSegments.find((s) => s.key === defaultPreviewSegKey)
    || null

  const liveInput = useMemo<PacketHeaderInput>(() => {
    if (selectedToken) {
      return {
        fabric: selectedToken.fabric,
        medium: selectedToken.linkMedium,
        opcode: selectedToken.opcode,
        srcLabel: selectedToken.srcLabel,
        dstLabel: selectedToken.dstLabel,
        sizeBytes: selectedToken.sizeBytes,
        dscp: policy.dscp,
        ecn: selectedToken.ce ? 3 : 2,
        psn: selectedToken.psn,
        destQpn: selectedToken.qpNum,
        priority: selectedToken.priority,
      }
    }

    const gpuDevs = snapshot.topology.devices.filter((d) => d.kind === 'gpu')
    const srcLabel = effectiveFlow?.srcLabel || gpuDevs[0]?.label || 'SRC GPU'
    let dstLabel = effectiveFlow?.dstLabel || gpuDevs[1]?.label || 'DST GPU'
    const flowOpcode = effectiveFlow?.opcode || 'RDMA_WRITE'

    if (activePreviewSeg) {
      const { medium, fabric } = activePreviewSeg
      if (medium === 'pcie') {
        // 跨机 RDMA 流的机内段通常是 GPU → 本机 HCA/NIC 的 PCIe DMA；纯机内流则是流的目的端
        if (previewSegments.some((s) => s.isNetwork) && effectiveFlow) {
          const srcDev = snapshot.topology.devices.find((d) => d.id === effectiveFlow.srcId)
          const hostNic = srcDev?.hostId != null
            ? snapshot.topology.devices.find((d) => d.kind === 'nic' && d.hostId === srcDev.hostId)
            : undefined
          if (hostNic) dstLabel = hostNic.label
        }
        const opcode = flowOpcode === 'RDMA_READ' ? 'MRd' : 'MWr'
        return {
          fabric: policy.fabric,
          medium: 'pcie',
          opcode,
          srcLabel,
          dstLabel,
          sizeBytes: 256,
          payloadBytes: 256,
        }
      }
      if (medium === 'nvlink' || medium === 'smp') {
        return {
          fabric: policy.fabric,
          medium,
          opcode: flowOpcode,
          srcLabel,
          dstLabel,
          sizeBytes: 256,
          payloadBytes: 256,
        }
      }
      return {
        fabric: medium === 'ib' ? 'ib' : fabric,
        medium,
        opcode: flowOpcode,
        srcLabel,
        dstLabel,
        sizeBytes: 1024,
        payloadBytes: 1024,
        mtuBytes: 4096,
        dscp: medium === 'ib' ? undefined : policy.dscp,
        ecn: medium === 'ib' || fabric === 'rocev1' ? 0 : 2,
        priority: effectiveFlow?.priority ?? policy.pfcPriority,
        vl: 0,
        dlid: 0x1002,
        slid: 0x1001,
        psn: 1,
        destQpn: 0x100,
        segmentPart: 'ONLY',
      }
    }

    return {
      fabric: policy.fabric,
      medium: policy.fabric === 'ib' ? 'ib' : 'eth',
      opcode: 'RDMA_WRITE',
      srcLabel,
      dstLabel,
      sizeBytes: 1024,
      payloadBytes: 1024,
      dscp: policy.dscp,
      ecn: 2,
      psn: 1,
      destQpn: 0x101,
    }
  }, [selectedToken, effectiveFlow, activePreviewSeg, previewSegments, policy, snapshot.topology.devices])

  const manualInput = useMemo<PacketHeaderInput>(() => {
    if (manual.medium === 'pcie') {
      return {
        ...manual,
        sizeBytes: manual.sizeBytes ?? manual.payloadBytes ?? 256,
        payloadBytes: manual.opcode === 'MRd' ? undefined : (manual.payloadBytes ?? manual.sizeBytes ?? 256),
      }
    }
    return {
      ...manual,
      sizeBytes: manual.payloadBytes ?? manual.sizeBytes ?? 1024,
    }
  }, [manual])

  const liveBuilt = useMemo(() => safeBuild(liveInput), [liveInput])
  const manualBuilt = useMemo(() => safeBuild(manualInput), [manualInput])

  const setManualField = <K extends keyof PacketHeaderInput>(key: K, value: PacketHeaderInput[K]) => {
    setManual((prev) => ({ ...prev, [key]: value }))
  }

  const applyQuickPreset = (kind: 'ib' | 'rocev1' | 'rocev2' | 'pcie') => {
    const base: ManualHeaderInput = { ...manual, opcode: 'RDMA_WRITE', payloadBytes: 1024, sizeBytes: 1024, segmentPart: 'ONLY', hasImm: false }
    if (kind === 'ib') setManual({ ...base, medium: 'ib', fabric: 'ib', dlid: 16, slid: 4, ecn: 0 })
    if (kind === 'rocev1') setManual({ ...base, medium: 'eth', fabric: 'rocev1', ecn: 0, dscp: 0 })
    if (kind === 'rocev2') setManual({ ...base, medium: 'eth', fabric: 'rocev2', ecn: 2, dscp: 26 })
    if (kind === 'pcie') {
      setManual({
        ...base,
        medium: 'pcie',
        opcode: 'MWr',
        sizeBytes: 256,
        payloadBytes: 256,
        pcieGen: 4,
        remoteAddr: '0x0000003870000000',
      })
    }
  }

  const onManualMediumChange = (nextMedium: LinkMedium) => {
    setManual((prev) => {
      const curOp = prev.opcode
      if (nextMedium === 'pcie') {
        return {
          ...prev,
          medium: 'pcie',
          opcode: PCIE_OPCODES.includes(curOp) ? curOp : 'MWr',
          sizeBytes: 256,
          payloadBytes: 256,
          hasImm: false,
        }
      }
      if (nextMedium === 'ib') {
        return {
          ...prev,
          medium: 'ib',
          fabric: 'ib',
          opcode: IB_OPCODES.includes(curOp) ? curOp : 'RDMA_WRITE',
          ecn: 0,
        }
      }
      if (nextMedium === 'eth') {
        const nextFabric: FabricKind = prev.fabric === 'ib' ? 'rocev2' : prev.fabric
        return {
          ...prev,
          medium: 'eth',
          fabric: nextFabric,
          opcode: ETH_OPCODES.includes(curOp) ? curOp : 'RDMA_WRITE',
          ecn: prev.ecn === 0 ? 2 : prev.ecn,
        }
      }
      // nvlink / smp 内部互连介质
      return {
        ...prev,
        medium: nextMedium,
        opcode: INTERCONNECT_OPCODES.includes(curOp) && curOp !== 'SMP' ? curOp : 'RDMA_WRITE',
        sizeBytes: 256,
        payloadBytes: 256,
        hasImm: false,
      }
    })
  }

  const handleCaptureRealPacket = () => {
    const ok = controller.inspectFlowPacket(effectiveFlow?.id ?? null)
    if (ok) {
      setCaptureFailed(false)
      setMode('live')
      pushNotice('已捕获真实在途数据包', 'success')
    } else {
      // 不调用 selectPacket(null)，保留当前已有选择
      setCaptureFailed(true)
    }
  }

  // 手动表单介质分组标志
  const isPcie = manual.medium === 'pcie'
  const isIb = manual.medium === 'ib'
  const isEth = manual.medium === 'eth'
  const isInterconnect = manual.medium === 'nvlink' || manual.medium === 'smp'
  const isNetworkMedium = isIb || isEth

  const manualOpcodeOptions = isPcie ? PCIE_OPCODES : isIb ? IB_OPCODES : isEth ? ETH_OPCODES : INTERCONNECT_OPCODES
  const shownManualOpcodes = manualOpcodeOptions.includes(manual.opcode)
    ? manualOpcodeOptions
    : [manual.opcode, ...manualOpcodeOptions]

  const fabricOptions: FabricKind[] = isIb ? ['ib'] : isEth ? ['rocev2', 'rocev1', 'uet'] : []
  const shownFabrics = fabricOptions.includes(manual.fabric) ? fabricOptions : [manual.fabric, ...fabricOptions]

  return (
    <div className="fl-stack">
      <div className="fl-seg fl-seg--full">
        <button type="button" className={mode === 'live' ? 'is-active' : ''} onClick={() => setMode('live')}><Package size={13} /> 实时飞行包</button>
        <button type="button" className={mode === 'manual' ? 'is-active' : ''} onClick={() => setMode('manual')}><Braces size={13} /> 手动组包实验台</button>
      </div>

      {mode === 'live' ? (
        <>
          <section className="fl-card fl-packet-source-card">
            {selectedToken ? (
              <>
                <div className="fl-card-head">
                  <strong>正在解剖选中飞行包 #{selectedToken.id}</strong>
                  <span className="fl-badge fl-badge--green">LIVE TOKEN</span>
                </div>
                <div className="fl-packet-status-note">{selectedToken.statusNote || '点击「镜头跟随」可追踪此数据块穿越每一跳交换机与队列。'}</div>
                <div className="fl-btn-row fl-btn-row--spaced">
                  <button
                    type="button"
                    className={`fl-btn fl-flex-1 ${snapshot.selection.chasePacketId === selectedToken.id ? 'fl-btn--primary' : 'fl-btn--secondary'}`}
                    onClick={() => controller.setChasePacket(snapshot.selection.chasePacketId === selectedToken.id ? null : selectedToken.id)}
                  >
                    <Crosshair size={13} /> {snapshot.selection.chasePacketId === selectedToken.id ? '正在跟随 · 点击取消' : '镜头跟随此数据块'}
                  </button>
                  <button type="button" className="fl-btn fl-btn--ghost" onClick={() => { controller.selectPacket(null); controller.setChasePacket(null) }}>看主流示例</button>
                </div>
                {selectedToken.pathLabels.length > 0 && (
                  <div className="fl-path-hops">
                    <div className="fl-mini-label">完整路径节点序列 ({selectedToken.pathLabels.length} 跳)</div>
                    <div className="fl-path-chips">
                      {selectedToken.pathLabels.map((label, i) => <span key={i} className="fl-path-chip" title={`第 ${i + 1} 站：${label}`}><b>{i + 1}</b>{label}</span>)}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="fl-card-head" style={{ flexWrap: 'wrap', gap: 4 }}>
                  <strong>{effectiveFlow ? `构造预览（非实时抓包）· ${effectiveFlow.label}` : '构造预览（非实时抓包）· 默认 RDMA Write 示例'}</strong>
                  <span className="fl-badge fl-badge--blue">{effectiveFlow ? effectiveFlow.kind : 'SYNTHETIC'}</span>
                </div>
                <p className="fl-note-text">下方为按该流路径介质构造的典型报文预览；点上方「捕获该流真实数据包」或在 3D 中点击彩色流线上的发光圆点可抓真实在途包</p>
                {previewSegments.length > 0 && (
                  <div style={{ margin: '4px 0 6px' }}>
                    {previewSegments.length > 1 && <div className="fl-mini-label" style={{ marginBottom: 3 }}>路径分段介质对比（点击切换同一操作在不同介质上的封装）：</div>}
                    <div className="fl-chip-wrap" style={{ marginTop: 0, flexWrap: 'wrap', gap: 4 }}>
                      {previewSegments.map((seg) => {
                        const active = activePreviewSeg?.key === seg.key
                        return (
                          <button
                            key={seg.key}
                            type="button"
                            className={`fl-chip ${active ? 'is-active' : ''}`}
                            style={{ fontSize: 10.5, whiteSpace: 'normal' }}
                            onClick={() => setPreviewSegKey(seg.key)}
                          >
                            {seg.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
                {activePreviewSeg?.medium === 'pcie' && effectiveFlow && previewSegments.some((s) => s.isNetwork) && (
                  <p className="fl-note-text" style={{ margin: '2px 0 4px' }}>当前为机内 PCIe 段：GPU↔本机 NIC 之间跑 PCIe TLP（STP+TLP+LCRC），并不会把 IB 的 LRH/BTH/ICRC/VCRC 套进 PCIe 总线。</p>
                )}
                {topologyFlows.length > 0 && (
                  <label className="fl-field fl-field--mb">
                    <span>从当前拓扑流列表构造</span>
                    <select value={effectiveFlow?.id || ''} onChange={(e) => setFlowId(e.target.value)}>
                      {activeFlows.length > 0 && (
                        <optgroup label="当前拓扑 · 活跃流">
                          {activeFlows.slice(0, 40).map((f) => <option key={f.id} value={f.id}>{f.label} ({f.srcLabel}→{f.dstLabel})</option>)}
                        </optgroup>
                      )}
                      {historyFlows.length > 0 && (
                        <optgroup label="当前拓扑 · 历史已停止/已结束">
                          {historyFlows.slice(0, 40).map((f) => <option key={f.id} value={f.id}>[{f.status}] {f.label} ({f.srcLabel}→{f.dstLabel})</option>)}
                        </optgroup>
                      )}
                    </select>
                  </label>
                )}
                <button
                  type="button"
                  className="fl-btn fl-btn--secondary fl-btn--block"
                  onClick={handleCaptureRealPacket}
                ><Camera size={13} /> 捕获该流真实数据包</button>
                {captureFailed && (
                  <div style={{ marginTop: 6 }}>
                    <InlineNotice tone="info">当前这一帧没有在途数据包可抓（可能流量刚结束或处于发送间隙）。请确认流量正在跑后再点，或查看下方构造预览。</InlineNotice>
                  </div>
                )}
              </>
            )}
          </section>
          {liveBuilt.exp ? (
            <HeaderExplanationView
              key={`live-${liveBuilt.exp.title}`}
              exp={liveBuilt.exp}
              totalLabel={totalLabelForMedium(liveInput.medium)}
            />
          ) : <InlineNotice tone="warn">无法构造该报文：{liveBuilt.err}</InlineNotice>}
        </>
      ) : (
        <>
          <section className="fl-card">
            <div className="fl-card-head"><strong>同一语义 · 四种承载封装对比</strong><Layers3 size={14} /></div>
            <div className="fl-four-presets">
              <button type="button" className="fl-btn fl-btn--secondary fl-btn--tiny" onClick={() => applyQuickPreset('ib')}>IB 原生包</button>
              <button type="button" className="fl-btn fl-btn--secondary fl-btn--tiny" onClick={() => applyQuickPreset('rocev1')}>RoCEv1 封装</button>
              <button type="button" className="fl-btn fl-btn--secondary fl-btn--tiny" onClick={() => applyQuickPreset('rocev2')}>RoCEv2 封装</button>
              <button type="button" className="fl-btn fl-btn--secondary fl-btn--tiny" onClick={() => applyQuickPreset('pcie')}>PCIe TLP 对比</button>
            </div>
            <p className="fl-note-text">里程碑提示：「抓包解剖」旗标可在 3D 中点选飞行数据块点亮，也可在下方手动台点击任意字节段 / 字段组点亮；手动台参数会保留。</p>
            <div className="fl-form-grid fl-form-grid--2 fl-mt-sm" style={isNetworkMedium ? undefined : { gridTemplateColumns: '1fr' }}>
              <label className="fl-field">
                <span>物理承载 medium</span>
                <select value={manual.medium} onChange={(e) => onManualMediumChange(e.target.value as LinkMedium)}>
                  <option value="ib">ib · InfiniBand 链路层</option>
                  <option value="eth">eth · 以太网链路层</option>
                  <option value="pcie">pcie · PCIe TLP/DLLP</option>
                  <option value="nvlink">nvlink · NVLink 互连</option>
                  <option value="smp">smp · 跨 Socket UPI/xGMI</option>
                </select>
              </label>
              {isNetworkMedium && (
                <label className="fl-field">
                  <span>{isIb ? '网络制式 fabric（原生 IB）' : '网络制式 fabric'}</span>
                  <select
                    value={manual.fabric}
                    disabled={isIb}
                    onChange={(e) => setManualField('fabric', e.target.value as FabricKind)}
                  >
                    {shownFabrics.map((f) => (
                      <option key={f} value={f}>
                        {f === 'ib' ? 'ib · InfiniBand' : f === 'rocev2' ? 'rocev2 · UDP/IP (dport 4791)' : f === 'rocev1' ? 'rocev1 · Ethertype 0x8915' : 'uet · UEC 传输'}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <label className="fl-field fl-mt-sm">
              <span>{isPcie ? 'TLP 类型 opcode（PCIe 事务层包型）' : 'Opcode 报文/操作类型'}</span>
              <select value={manual.opcode} onChange={(e) => setManualField('opcode', e.target.value)}>
                {shownManualOpcodes.map((op) => <option key={op} value={op}>{op}</option>)}
              </select>
            </label>

            {isPcie && (
              <>
                <p className="fl-note-text">PCIe TLP 不包含 IP DSCP/ECN 或 IB LID/PSN 字段，封装差异请看上方字节条</p>
                <div className="fl-form-grid fl-form-grid--2 fl-mt-sm">
                  <label className="fl-field">
                    <span>地址宽度（3DW / 4DW 头）</span>
                    <select
                      value={(manual.remoteAddr ?? '').replace(/^0x/i, '').length > 8 ? '64' : '32'}
                      onChange={(e) => setManualField('remoteAddr', e.target.value === '64' ? '0x0000003870000000' : '0x70000000')}
                    >
                      <option value="32">32-bit 地址 → 3DW (12B) 头</option>
                      <option value="64">64-bit 地址 → 4DW (16B) 头</option>
                    </select>
                  </label>
                  <label className="fl-field">
                    <span>PCIe 代次 / 成帧模式</span>
                    <select
                      value={manual.pcieGen ?? 4}
                      onChange={(e) => setManual((p) => ({ ...p, pcieGen: Number(e.target.value) as 4 | 5 | 6 | 7 }))}
                    >
                      <option value={4}>Gen4 · STP+LCRC</option>
                      <option value={5}>Gen5 · STP+LCRC</option>
                      <option value={6}>Gen6 · FLIT 模式</option>
                      <option value={7}>Gen7 · FLIT 模式</option>
                    </select>
                  </label>
                </div>
                <label className="fl-field fl-mt-sm">
                  <span>TLP 目的地址 remoteAddr（MWr/MRd 用，CplD 按 BDF 路由）</span>
                  <input
                    type="text"
                    value={manual.remoteAddr ?? '0x0000003870000000'}
                    onChange={(e) => setManualField('remoteAddr', e.target.value)}
                  />
                </label>
                <label className="fl-slider-field fl-mt-sm">
                  <span>
                    {manual.opcode === 'MRd' ? 'MRd 声明读取长度 sizeBytes' : 'TLP 数据载荷 payloadBytes'}{' '}
                    <strong>{(manual.opcode === 'MRd' ? (manual.sizeBytes ?? 256) : (manual.payloadBytes ?? 256))} B</strong>
                  </span>
                  <input
                    type="range"
                    min={4}
                    max={2048}
                    step={4}
                    value={manual.opcode === 'MRd' ? (manual.sizeBytes ?? 256) : (manual.payloadBytes ?? 256)}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      setManual((p) => ({ ...p, sizeBytes: v, payloadBytes: v }))
                    }}
                  />
                </label>
                {manual.opcode === 'MRd' && <p className="fl-note-text">MRd 自身 Payload = 0B（Non-Posted 请求），上方长度只写入 Length[9:0] 字段；数据由对端 CplD 返回。</p>}
              </>
            )}

            {isInterconnect && (
              <>
                <p className="fl-note-text">
                  {manual.medium === 'nvlink'
                    ? 'NVLink 段承载 GPU load/store/atomic 与归约事务，不包含 IP DSCP/ECN 或 IB LID/PSN 字段。'
                    : '跨 Socket SMP（UPI/xGMI）互连段不是 IB SMP 管理包，也不包含 IP DSCP/ECN 或 PCIe TLP 完整头字段。'}
                </p>
                <label className="fl-slider-field fl-mt-sm">
                  <span>承载载荷 payloadBytes <strong>{manual.payloadBytes ?? 256} B</strong></span>
                  <input type="range" min={64} max={8192} step={64} value={manual.payloadBytes ?? 256} onChange={(e) => setManualField('payloadBytes', Number(e.target.value))} />
                </label>
              </>
            )}

            {isNetworkMedium && (
              <>
                <div className="fl-form-grid fl-form-grid--2">
                  <label className="fl-field">
                    <span>分段位置 segmentPart</span>
                    <select value={manual.segmentPart || 'ONLY'} onChange={(e) => setManualField('segmentPart', e.target.value as PacketHeaderInput['segmentPart'])}>
                      <option value="ONLY">ONLY · 单包完整消息</option>
                      <option value="FIRST">FIRST · 首包（含 RETH/Imm）</option>
                      <option value="MIDDLE">MIDDLE · 中间包（剥扩展头）</option>
                      <option value="LAST">LAST · 末包</option>
                    </select>
                  </label>
                  {isEth && (
                    <label className="fl-field">
                      <span>ECN 2-bit 位（IP TOS 低位）</span>
                      <select value={manual.ecn ?? 2} onChange={(e) => setManualField('ecn', Number(e.target.value))}>
                        <option value={0}>0 · Not-ECT（不支持 ECN）</option>
                        <option value={1}>1 · ECT(1)</option>
                        <option value={2}>2 · ECT(0)（RoCE 默认）</option>
                        <option value={3}>3 · CE（已标记拥塞！）</option>
                      </select>
                    </label>
                  )}
                </div>
                {isIb && (
                  <p className="fl-note-text">IB 原生链路不使用 IP DSCP / IP ECN：拥塞感知走 BTH byte4 的 FECN(F) / BECN(B) 位（IBA CCA），链路层防丢走逐跳信用与 FCP 信用通告。</p>
                )}
                <div className={`fl-form-grid ${isEth ? 'fl-form-grid--3' : 'fl-form-grid--2'} fl-mt-sm`}>
                  {isEth && (
                    <label className="fl-field fl-field--num"><span>DSCP (0~63)</span><input type="number" min={0} max={63} value={manual.dscp ?? 26} onChange={(e) => setManualField('dscp', Number(e.target.value))} /></label>
                  )}
                  <label className="fl-field fl-field--num"><span>{isIb ? 'SL / Prio (0~15)' : 'Prio / PCP (0~15)'}</span><input type="number" min={0} max={15} value={manual.priority ?? 3} onChange={(e) => { const v = Number(e.target.value); setManual((p) => ({ ...p, priority: v, vl: v })) }} /></label>
                  <label className="fl-field fl-field--num"><span>MTU Bytes</span><input type="number" min={256} max={16384} step={256} value={manual.mtuBytes ?? 4096} onChange={(e) => setManualField('mtuBytes', Number(e.target.value))} /></label>
                </div>
                <label className="fl-slider-field fl-mt-sm">
                  <span>消息载荷 payloadBytes <strong>{manual.payloadBytes ?? 1024} B</strong></span>
                  <input type="range" min={64} max={8192} step={64} value={manual.payloadBytes ?? 1024} onChange={(e) => setManualField('payloadBytes', Number(e.target.value))} />
                </label>
                {isIb ? (
                  <div className="fl-form-grid fl-form-grid--3">
                    <label className="fl-field fl-field--num" title="InfiniBand 目的 LID"><span>DLID</span><input type="number" min={0} value={manual.dlid ?? 2} onChange={(e) => setManualField('dlid', Number(e.target.value))} /></label>
                    <label className="fl-field fl-field--num" title="InfiniBand 源 LID"><span>SLID</span><input type="number" min={0} value={manual.slid ?? 1} onChange={(e) => setManualField('slid', Number(e.target.value))} /></label>
                    <label className="fl-field fl-field--num" title="BTH Packet Sequence Number"><span>PSN</span><input type="number" min={0} value={manual.psn ?? 1001} onChange={(e) => setManualField('psn', Number(e.target.value))} /></label>
                  </div>
                ) : (
                  <div className="fl-form-grid fl-form-grid--2">
                    <label className="fl-field fl-field--num" title="BTH Packet Sequence Number"><span>PSN</span><input type="number" min={0} value={manual.psn ?? 1001} onChange={(e) => setManualField('psn', Number(e.target.value))} /></label>
                    <label className="fl-field fl-field--num" title="目的 Queue Pair Number"><span>DestQP</span><input type="number" min={0} value={manual.destQpn ?? 1201} onChange={(e) => setManualField('destQpn', Number(e.target.value))} /></label>
                  </div>
                )}
                <div className="fl-field-inline fl-mt-sm">
                  <label className="fl-inline-check"><input type="checkbox" checked={Boolean(manual.hasImm)} onChange={(e) => {
                    const hasImm = e.target.checked
                    setManual((p) => ({ ...p, hasImm, opcode: hasImm && p.opcode === 'RDMA_WRITE' ? 'RDMA_WRITE_IMM' : !hasImm && p.opcode === 'RDMA_WRITE_IMM' ? 'RDMA_WRITE' : p.opcode }))
                  }} /><span>携带 Imm Data（4B IMMDT 扩展头，触发 RQ CQE）</span></label>
                </div>
                {manual.hasImm && (
                  <label className="fl-field fl-mt-sm">
                    <span>imm_data（支持 0x 十六进制，32-bit 大端线序）</span>
                    <input
                      type="text"
                      value={immDraft}
                      onChange={(e) => {
                        const raw = e.target.value
                        setImmDraft(raw)
                        const n = Number(raw)
                        if (Number.isFinite(n) && n >= 0 && n <= 0xffffffff) {
                          setManualField('immData', n >>> 0)
                        }
                      }}
                      onBlur={() => setImmDraft(`0x${(manual.immData ?? 0).toString(16)}`)}
                    />
                  </label>
                )}
              </>
            )}
          </section>
          {controller && (
            <p className="fl-note-text" style={{ margin: '2px 0 0' }}>提示：点击任意字节段查看字段详情即可完成导览「抓包解剖」里程碑。</p>
          )}
          {manualBuilt.exp ? (
            <HeaderExplanationView
              exp={manualBuilt.exp}
              totalLabel={totalLabelForMedium(manualInput.medium)}
              onInspectSegment={() => controller.markHeaderInspected()}
            />
          ) : <InlineNotice tone="warn">当前字段组合无法组包：{manualBuilt.err}。试着调整 medium / fabric / opcode 组合。</InlineNotice>}
        </>
      )}
    </div>
  )
}
