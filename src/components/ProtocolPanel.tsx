import { useMemo, useState } from 'react'
import { Braces, Camera, Crosshair, Layers3, Package, Sparkles } from 'lucide-react'
import { buildPacketHeader } from '@/game/content/headers'
import type { HeaderExplanation, PacketHeaderInput } from '@/game/contracts'
import type { FabricKind, LinkMedium } from '@/game/model'
import { formatNum } from './format'
import { useUi } from './uiContext'
import { FoldCard, InlineNotice, Meter } from './uiPrimitives'

function shortSegmentName(name: string): string {
  const cleaned = name.replace(/Ethernet|以太网|Header|头部|扩展/g, '').trim()
  return (cleaned || name).slice(0, 7)
}

export function ByteStrip({ exp, selected, onSelect }: { exp: HeaderExplanation; selected: number; onSelect: (idx: number) => void }) {
  return (
    <div className="fl-byte-strip-scroll">
      <div className="fl-byte-strip" role="list" aria-label="报文字节分段条">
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
                flexGrow: Math.max(8, seg.bytes),
                minWidth: seg.bytes < 8 ? 42 : seg.bytes < 20 ? 56 : 68,
              }}
              onClick={() => onSelect(i)}
              title={`${seg.name} · ${seg.bytes} Bytes · ${seg.layer}\n点击查看字段详情`}
            >
              <span className="fl-byte-seg__name">{shortSegmentName(seg.name)}</span>
              <span className="fl-byte-seg__bytes">{seg.bytes}B</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function HeaderExplanationView({ exp }: { exp: HeaderExplanation }) {
  const [selected, setSelected] = useState(0)
  const activeIdx = Math.min(selected, Math.max(0, exp.segments.length - 1))
  const active = exp.segments[activeIdx]

  return (
    <div className="fl-header-exp">
      <div className="fl-pkt-title-block">
        <h3>{exp.title}</h3>
        <p>{exp.subtitle}</p>
      </div>
      <div className="fl-pkt-stats">
        <div><span>总线帧字节</span><strong>{exp.totalWireBytes} B</strong></div>
        <div><span>协议头(不含FCS)</span><strong>{exp.headersBytes} B</strong></div>
        <div><span>有效载荷</span><strong>{exp.payloadBytes} B</strong></div>
        <div><span>载荷效率</span><strong className="fl-text-cyan">{formatNum(exp.efficiencyPct, 1)}%</strong></div>
      </div>
      <Meter ratio={exp.efficiencyPct / 100} tone="cyan" />
      <ByteStrip exp={exp} selected={activeIdx} onSelect={setSelected} />

      {active && (
        <div className="fl-seg-detail-card">
          <div className="fl-seg-detail-head">
            <span className="fl-seg-color-dot" style={{ background: active.color }} />
            <strong>{active.name}</strong>
            <span className="fl-badge fl-badge--blue">{active.layer}</span>
            <span className="fl-mono-dim">{active.bytes} Bytes</span>
          </div>
          <div className="fl-field-table-wrap">
            <table className="fl-field-table">
              <thead><tr><th>字段</th><th>值</th><th>工程含义 / 备注</th></tr></thead>
              <tbody>
                {active.fields.map((f, i) => (
                  <tr key={`${f.label}-${i}`}>
                    <td>{f.label}</td>
                    <td><code>{f.value}</code></td>
                    <td className="fl-field-note">{f.note || '—'}</td>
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
            <summary onClick={() => setSelected(i)}>
              <span className="fl-seg-color-dot" style={{ background: seg.color }} />
              <strong>{seg.name}</strong>
              <span className="fl-layer-badge">{seg.layer}</span>
              <span className="fl-mono-dim">{seg.bytes} B</span>
            </summary>
            <div className="fl-seg-details-body">
              <table className="fl-field-table">
                <tbody>
                  {seg.fields.map((f, fi) => (
                    <tr key={`${f.label}-${fi}`}><td>{f.label}</td><td><code>{f.value}</code></td><td className="fl-field-note">{f.note || ''}</td></tr>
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

const MANUAL_OPCODES = [
  'RDMA_WRITE', 'RDMA_WRITE_IMM', 'RDMA_SEND', 'RDMA_SEND_IMM', 'RDMA_READ', 'ATOMIC_FA', 'ATOMIC_CAS',
  'ACK', 'CNP', 'PFC', 'FCP', 'TCP_SEND', 'SMP', 'MWr', 'MRd', 'CplD',
]

const INITIAL_MANUAL: PacketHeaderInput = {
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

export default function ProtocolPanel() {
  const { controller, snapshot } = useUi()
  const [mode, setMode] = useState<'live' | 'manual'>('live')
  const [flowId, setFlowId] = useState<string | null>(null)
  const [manual, setManual] = useState<PacketHeaderInput>(INITIAL_MANUAL)
  const [immDraft, setImmDraft] = useState('0x12345678')

  const policy = snapshot.topology.policy
  const selectedToken = snapshot.selection.packetId !== null && snapshot.packetDetail ? snapshot.packetDetail : null
  const activeFlows = snapshot.flows.filter((f) => f.status === 'active')
  const effectiveFlow = snapshot.flows.find((f) => f.id === flowId)
    || activeFlows[0]
    || snapshot.flows[0]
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
    if (effectiveFlow) {
      const srcDev = snapshot.topology.devices.find((d) => d.id === effectiveFlow.srcId)
      const hopLink = snapshot.topology.links.find((l) =>
        (l.a === srcDev?.id || l.b === srcDev?.id) && (l.medium === 'ib' || l.medium === 'eth'))
      const medium: LinkMedium = hopLink?.medium || (policy.fabric === 'ib' ? 'ib' : 'eth')
      return {
        fabric: medium === 'ib' ? 'ib' : policy.fabric === 'ib' ? 'rocev2' : policy.fabric,
        medium,
        opcode: effectiveFlow.opcode || 'RDMA_WRITE',
        srcLabel: effectiveFlow.srcLabel,
        dstLabel: effectiveFlow.dstLabel,
        sizeBytes: 1024,
        dscp: policy.dscp,
        ecn: 2,
        priority: policy.pfcPriority,
        psn: 1,
        destQpn: 0x100,
      }
    }
    const gpu0 = snapshot.topology.devices.find((d) => d.kind === 'gpu')
    const gpu1 = snapshot.topology.devices.filter((d) => d.kind === 'gpu')[1]
    return {
      fabric: policy.fabric,
      medium: policy.fabric === 'ib' ? 'ib' : 'eth',
      opcode: 'RDMA_WRITE',
      srcLabel: gpu0?.label || 'SRC GPU',
      dstLabel: gpu1?.label || 'DST GPU',
      sizeBytes: 1024,
      dscp: policy.dscp,
      ecn: 2,
      psn: 1,
      destQpn: 0x101,
    }
  }, [selectedToken, effectiveFlow, policy.dscp, policy.fabric, policy.pfcPriority, snapshot.topology.devices, snapshot.topology.links])

  const manualInput = useMemo<PacketHeaderInput>(() => ({
    ...manual,
    sizeBytes: manual.payloadBytes ?? manual.sizeBytes ?? 1024,
  }), [manual])

  const liveBuilt = useMemo(() => safeBuild(liveInput), [liveInput])
  const manualBuilt = useMemo(() => safeBuild(manualInput), [manualInput])

  const setManualField = <K extends keyof PacketHeaderInput>(key: K, value: PacketHeaderInput[K]) => {
    setManual((prev) => ({ ...prev, [key]: value }))
  }

  const applyQuickPreset = (kind: 'ib' | 'rocev1' | 'rocev2' | 'pcie') => {
    const base = { ...manual, opcode: 'RDMA_WRITE', payloadBytes: 1024, sizeBytes: 1024, segmentPart: 'ONLY' as const }
    if (kind === 'ib') setManual({ ...base, medium: 'ib', fabric: 'ib', dlid: 16, slid: 4, ecn: 0 })
    if (kind === 'rocev1') setManual({ ...base, medium: 'eth', fabric: 'rocev1', ecn: 2, dscp: 0 })
    if (kind === 'rocev2') setManual({ ...base, medium: 'eth', fabric: 'rocev2', ecn: 2, dscp: 26 })
    if (kind === 'pcie') setManual({ ...base, medium: 'pcie', opcode: 'MWr', sizeBytes: 256, payloadBytes: 256 })
  }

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
                <div className="fl-card-head">
                  <strong>{effectiveFlow ? `主流量包构造预览 · ${effectiveFlow.label}` : '默认 RDMA Write 示例包'}</strong>
                  <span className="fl-badge fl-badge--blue">{effectiveFlow ? effectiveFlow.kind : 'SYNTHETIC'}</span>
                </div>
                <p className="fl-note-text">提示：直接在 3D 中点击发光的飞行数据块即可捕获真实包；未选中时按所选活跃流构造典型报文。</p>
                {snapshot.flows.length > 0 && (
                  <label className="fl-field fl-field--mb">
                    <span>从当前流列表构造</span>
                    <select value={effectiveFlow?.id || ''} onChange={(e) => setFlowId(e.target.value)}>
                      {snapshot.flows.slice(0, 40).map((f) => <option key={f.id} value={f.id}>[{f.status}] {f.label} ({f.srcLabel}→{f.dstLabel})</option>)}
                    </select>
                  </label>
                )}
                <button
                  type="button"
                  className="fl-btn fl-btn--secondary fl-btn--block"
                  onClick={() => {
                    if (activeFlows[0]) setFlowId(activeFlows[0].id)
                    else controller.selectPacket(null)
                  }}
                ><Camera size={13} /> 捕获 / 构造当前主流量包</button>
              </>
            )}
          </section>
          {liveBuilt.exp ? <HeaderExplanationView key={`live-${liveBuilt.exp.title}`} exp={liveBuilt.exp} /> : <InlineNotice tone="warn">无法构造该报文：{liveBuilt.err}</InlineNotice>}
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
            <p className="fl-note-text">里程碑提示：「解剖报文头部 / 抓包」任务旗标在 3D 中点选一枚飞行数据块时点亮；手动台参数会保留，可随时切回「实时飞行包」查看刚捕获的包。</p>
            <div className="fl-form-grid fl-form-grid--2 fl-mt-sm">
              <label className="fl-field">
                <span>物理承载 medium</span>
                <select value={manual.medium} onChange={(e) => {
                  const medium = e.target.value as LinkMedium
                  setManual((prev) => ({
                    ...prev,
                    medium,
                    fabric: medium === 'ib' ? 'ib' : prev.fabric === 'ib' ? 'rocev2' : prev.fabric,
                  }))
                }}>
                  <option value="ib">IB · InfiniBand 链路层</option>
                  <option value="eth">eth · 以太网链路层</option>
                  <option value="pcie">pcie · PCIe TLP/DLLP</option>
                </select>
              </label>
              <label className="fl-field">
                <span>网络制式 fabric</span>
                <select value={manual.fabric} onChange={(e) => setManualField('fabric', e.target.value as FabricKind)}>
                  <option value="ib">ib · InfiniBand</option>
                  <option value="rocev2">rocev2 · UDP/IP (dport 4791)</option>
                  <option value="rocev1">rocev1 · Ethertype 0x8915</option>
                  <option value="uet">uet · UEC 传输</option>
                </select>
              </label>
            </div>
            <label className="fl-field fl-field--mb">
              <span>Opcode 报文/操作类型</span>
              <select value={manual.opcode} onChange={(e) => setManualField('opcode', e.target.value)}>
                {MANUAL_OPCODES.map((op) => <option key={op} value={op}>{op}</option>)}
              </select>
            </label>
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
              <label className="fl-field">
                <span>ECN 2-bit 位（IP TOS 低位）</span>
                <select value={manual.ecn ?? 2} onChange={(e) => setManualField('ecn', Number(e.target.value))}>
                  <option value={0}>0 · Not-ECT（不支持 ECN）</option>
                  <option value={1}>1 · ECT(1)</option>
                  <option value={2}>2 · ECT(0)（RoCE 默认）</option>
                  <option value={3}>3 · CE（已标记拥塞！）</option>
                </select>
              </label>
            </div>
            <div className="fl-form-grid fl-form-grid--3 fl-mt-sm">
              <label className="fl-field fl-field--num"><span>DSCP (0~63)</span><input type="number" min={0} max={63} value={manual.dscp ?? 26} onChange={(e) => setManualField('dscp', Number(e.target.value))} /></label>
              <label className="fl-field fl-field--num"><span>Prio / SL (0~15)</span><input type="number" min={0} max={15} value={manual.priority ?? 3} onChange={(e) => { const v = Number(e.target.value); setManual((p) => ({ ...p, priority: v, vl: v })) }} /></label>
              <label className="fl-field fl-field--num"><span>MTU Bytes</span><input type="number" min={256} max={16384} step={256} value={manual.mtuBytes ?? 4096} onChange={(e) => setManualField('mtuBytes', Number(e.target.value))} /></label>
            </div>
            <label className="fl-slider-field fl-mt-sm">
              <span>消息载荷 payloadBytes <strong>{manual.payloadBytes ?? 1024} B</strong></span>
              <input type="range" min={64} max={8192} step={64} value={manual.payloadBytes ?? 1024} onChange={(e) => setManualField('payloadBytes', Number(e.target.value))} />
            </label>
            <div className="fl-form-grid fl-form-grid--3">
              <label className="fl-field fl-field--num" title="InfiniBand 目的 LID"><span>DLID</span><input type="number" min={0} value={manual.dlid ?? 2} onChange={(e) => setManualField('dlid', Number(e.target.value))} /></label>
              <label className="fl-field fl-field--num" title="InfiniBand 源 LID"><span>SLID</span><input type="number" min={0} value={manual.slid ?? 1} onChange={(e) => setManualField('slid', Number(e.target.value))} /></label>
              <label className="fl-field fl-field--num" title="BTH Packet Sequence Number"><span>PSN</span><input type="number" min={0} value={manual.psn ?? 1001} onChange={(e) => setManualField('psn', Number(e.target.value))} /></label>
            </div>
            <div className="fl-field-inline fl-mt-sm">
              <label className="fl-inline-check"><input type="checkbox" checked={Boolean(manual.hasImm)} onChange={(e) => {
                const hasImm = e.target.checked
                setManual((p) => ({ ...p, hasImm, opcode: hasImm && p.opcode === 'RDMA_WRITE' ? 'RDMA_WRITE_IMM' : !hasImm && p.opcode === 'RDMA_WRITE_IMM' ? 'RDMA_WRITE' : p.opcode }))
              }} /><span>携带 Imm Data（8B ImmDt 扩展头，触发 RQ CQE）</span></label>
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
          </section>
          {manualBuilt.exp ? <HeaderExplanationView exp={manualBuilt.exp} /> : <InlineNotice tone="warn">当前字段组合无法组包：{manualBuilt.err}。试着调整 medium / fabric / opcode 组合。</InlineNotice>}
        </>
      )}
    </div>
  )
}
