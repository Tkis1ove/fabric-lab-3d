import { Fragment, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeftRight,
  BellRing,
  CheckCircle2,
  Cpu,
  DoorOpen,
  FlaskConical,
  Layers,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Settings2,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { OPCODE_LABELS, OPCODE_SUPPORT } from '@/game/content/headers'
import type {
  AccessFlags,
  EndpointVerbsState,
  QPState,
  QpType,
  VerbFaultKind,
  VerbOpcode,
  VerbsLabConfig,
} from '@/game/model'
import { formatNum, safePct } from './format'
import { useUi } from './uiContext'
import { ConfirmButton, FoldCard, InlineNotice, Meter } from './uiPrimitives'

const ALL_OPCODES: VerbOpcode[] = [
  'RDMA_WRITE', 'RDMA_WRITE_IMM', 'RDMA_SEND', 'RDMA_SEND_IMM', 'RDMA_READ', 'ATOMIC_FA', 'ATOMIC_CAS', 'TCP_SEND',
]

const QP_ORDER: QPState[] = ['RESET', 'INIT', 'RTR', 'RTS']

const FAULT_ITEMS: { kind: VerbFaultKind; label: string; hint: string }[] = [
  { kind: 'rkey', label: 'rkey 错误', hint: '远端访问携带错误的 rkey，应触发 IBV_WC_REM_ACCESS_ERR' },
  { kind: 'pd', label: '跨 PD', hint: 'QP 与 MR 属于不同 Protection Domain，保护域隔离拦截' },
  { kind: 'qpAccess', label: 'QP 权限缺失', hint: 'QP 未开启对应 REMOTE_WRITE / READ / ATOMIC 权限' },
  { kind: 'mrAccess', label: 'MR 权限缺失', hint: '内存注册权限不含远端写/读/原子操作' },
  { kind: 'psn', label: 'PSN 错乱', hint: '破坏 PSN 连续性，触发序列号失配、NAK 与重传' },
  { kind: 'qpn', label: 'QPN 错误', hint: 'dest_qp_num 指向不存在的 QP，报文被丢弃/超时重传' },
  { kind: 'pkey', label: 'P_Key 隔离', hint: 'IB 子网分区密钥 P_Key 不匹配，管理/数据报文被拒' },
  { kind: 'offset', label: '地址越界', hint: '远端地址超出 MR 注册范围，触发 Remote Access Error' },
  { kind: 'noRecv', label: 'RQ 无接收 WQE', hint: '清空接收端 RQ 后再发 Send，观察 RNR NAK 与 RNR Retry' },
  { kind: 'notRtrB', label: 'B 卡在 INIT', hint: '强制/保持接收端未进入 RTR，无法接收数据包' },
  { kind: 'cqNotPolled', label: '不轮询 CQ', hint: '停止 CQ 消费轮询，让 CQE 堆积直至 CQ Overrun' },
  { kind: 'linkLoss', label: '链路丢包/拥塞', hint: '注入链路丢包与拥塞，观察重传计数与超时恢复' },
]

const MR_KEYS: { key: keyof AccessFlags; label: string }[] = [
  { key: 'localWrite', label: 'LOCAL_WRITE' },
  { key: 'remoteWrite', label: 'REMOTE_WRITE' },
  { key: 'remoteRead', label: 'REMOTE_READ' },
  { key: 'remoteAtomic', label: 'REMOTE_ATOMIC' },
]

const QP_KEYS: { key: keyof AccessFlags; label: string }[] = [
  { key: 'remoteWrite', label: 'REMOTE_WRITE' },
  { key: 'remoteRead', label: 'REMOTE_READ' },
  { key: 'remoteAtomic', label: 'REMOTE_ATOMIC' },
]

function opcodeLabel(op: string): string {
  const raw = (OPCODE_LABELS as unknown as Record<string, unknown>)[op]
  return typeof raw === 'string' && raw ? raw : op
}

function isOpcodeSupported(qpType: QpType, op: VerbOpcode): boolean {
  const table = OPCODE_SUPPORT as unknown as Record<string, unknown>
  const row = table?.[qpType]
  if (Array.isArray(row)) return row.includes(op)
  if (row instanceof Set) return row.has(op)
  if (row && typeof row === 'object') {
    const val = (row as Record<string, unknown>)[op]
    if (typeof val === 'boolean') return val
    if (typeof val === 'string') return val !== 'no' && val !== 'none'
    return Boolean(val)
  }
  return true
}

function stateBadgeClass(state: QPState): string {
  if (state === 'RTS') return 'fl-badge--green'
  if (state === 'RTR') return 'fl-badge--violet'
  if (state === 'INIT') return 'fl-badge--blue'
  if (state === 'ERR') return 'fl-badge--red fl-badge--pulse'
  return 'fl-badge--muted'
}

function cqRingCells(used: number, depth: number, isError: boolean) {
  const cells = Math.max(1, Math.min(32, depth || 1))
  const filled = used <= 0 ? 0 : Math.min(cells, Math.max(1, Math.round((used / Math.max(1, depth)) * cells)))
  return Array.from({ length: cells }, (_, i) => (
    <span
      key={i}
      className={`fl-slot-cell ${i < filled ? (isError || used >= depth ? 'is-error' : 'is-cq') : ''}`}
      title={`CQ Ring 槽位 ${i + 1}/${cells}（硬件深度 ${depth}）`}
    />
  ))
}

export default function VerbsPanel() {
  const { controller, snapshot, openLeft, setLeftTab, pushNotice } = useUi()
  const v = snapshot.verbs
  const policy = snapshot.topology.policy
  const [opcode, setOpcode] = useState<VerbOpcode>('RDMA_WRITE_IMM')
  const [cmMode, setCmMode] = useState<'oob' | 'cm'>('oob')
  const [immDraft, setImmDraft] = useState(() => `0x${(v.config.immData >>> 0).toString(16)}`)
  const [statusMsg, setStatusMsg] = useState<{ tone: 'info' | 'success' | 'warn' | 'error'; text: string } | null>(null)

  const endpointDevices = snapshot.topology.devices.filter((d) => d.kind === 'nic' || d.kind === 'gpu')

  const advanceSide = (side: 'a' | 'b') => {
    let cur: QPState = v[side].state
    if (cur === 'ERR') {
      controller.verbsModifyQp(side, 'RESET')
      cur = 'RESET'
    }
    const sequence: QPState[] = ['INIT', 'RTR', 'RTS']
    for (const target of sequence) {
      if (cur !== target) {
        controller.verbsModifyQp(side, target)
        cur = target
      }
    }
  }

  const renderEndpoint = (side: 'a' | 'b') => {
    const ep: EndpointVerbsState = v[side]
    const qpIdx = QP_ORDER.indexOf(ep.state)
    const shortNicLabel = (ep.nicLabel || '网卡').replace(/\s*[（(][^）)]*[）)]\s*$/, '').trim() || ep.nicLabel
    const paramItems = [
      { label: 'SQ PSN', value: String(ep.sqPsn), hint: `SQ PSN（发送队列下一序列号）：${ep.sqPsn}` },
      { label: 'RQ PSN', value: String(ep.rqPsn), hint: `RQ PSN（接收队列期望序列号）：${ep.rqPsn}` },
      { label: 'PD', value: ep.pdId, hint: `Protection Domain（保护域）：${ep.pdId}` },
      { label: '路径 MTU', value: `${ep.pathMtu}B`, hint: `路径 MTU：${ep.pathMtu} 字节` },
    ]
    return (
      <div className={`fl-qp-card fl-qp-card--${ep.state.toLowerCase()}`} key={side} style={{ padding: '7px 6px' }}>
        <div className="fl-qp-card__head" style={{ flexWrap: 'nowrap', gap: 5 }}>
          <span className="fl-side-tag">{side.toUpperCase()}</span>
          <strong
            title={`${side.toUpperCase()} · ${ep.nicLabel}`}
            style={{ whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip', wordBreak: 'break-word', lineHeight: 1.25, fontSize: 10.5 }}
          >
            {shortNicLabel}
          </strong>
        </div>
        <div className="fl-qp-meta">
          <span>QP 类型 <b>{ep.qpType}</b></span>
          <span>QPN <code>0x{ep.qpNum.toString(16)}</code></span>
          <span>→ {`0x${ep.destQpn.toString(16)}`}</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4, marginTop: 7, fontSize: 10, color: 'var(--fl-muted)' }}>
          <span style={{ whiteSpace: 'nowrap' }}>QP 状态（只读）</span>
          <span className={`fl-badge ${stateBadgeClass(ep.state)}`} style={{ fontSize: 9, padding: '0 5px', lineHeight: '16px' }}>{ep.state}</span>
        </div>
        <div className="fl-qp-sm" style={{ flexWrap: 'nowrap', justifyContent: 'space-between', gap: 1, margin: '4px 0 5px', width: '100%' }} aria-label={`QP 当前状态 ${ep.state}`}>
          {QP_ORDER.map((s, i) => (
            <Fragment key={s}>
              <div
                className={`fl-qp-sm-node ${ep.state === s ? 'is-current' : qpIdx > i && ep.state !== 'ERR' ? 'is-past' : ''} ${ep.state === 'ERR' ? 'is-dimmed' : ''}`}
                style={{ padding: '2px 2px', minWidth: 0, flexShrink: 0, fontSize: 9.5, letterSpacing: '-0.3px', cursor: 'default' }}
                aria-current={ep.state === s ? 'step' : undefined}
              >{s}</div>
              {i < QP_ORDER.length - 1 && <span className="fl-qp-sm-arrow" style={{ flexShrink: 0, fontSize: 8 }}>→</span>}
            </Fragment>
          ))}
        </div>
        {ep.state === 'ERR' && (
          <div style={{ fontSize: 9.5, color: 'var(--fl-red)', marginBottom: 4 }}>↳ 当前处于 ERR：请先点下方 RESET 复位，再依次迁移 INIT → RTR → RTS</div>
        )}
        <div style={{ fontSize: 9, color: 'var(--fl-dim)', marginBottom: 3 }}>手动迁移（教学直迁）</div>
        <div className="fl-qp-state-btns" style={{ gap: 2 }}>
          {QP_ORDER.map((s) => (
            <button
              key={s}
              type="button"
              className={`fl-btn fl-btn--tiny ${ep.state === s ? 'fl-btn--secondary is-active' : 'fl-btn--ghost'}`}
              style={{ padding: '2px 0', fontSize: 9, letterSpacing: '-0.3px', minWidth: 0 }}
              onClick={() => {
                controller.verbsModifyQp(side, s)
                setStatusMsg({ tone: 'info', text: `已对 ${side.toUpperCase()} 请求 QP 状态迁移 → ${s}（结果见事件与状态徽章）` })
              }}
              title={`手动迁移 QP 状态到 ${s}（教学直迁，常规流程建议用上方引导或状态机规则）`}
            >{s}</button>
          ))}
          {ep.state === 'ERR' && (
            <button type="button" className="fl-btn fl-btn--tiny fl-btn--secondary fl-btn--block" onClick={() => {
              controller.verbsModifyQp(side, 'RESET')
              setStatusMsg({ tone: 'warn', text: `已对 ${side.toUpperCase()} 执行 ERR → RESET 恢复，请重新走 INIT → RTR → RTS。` })
            }}>ERR → RESET 恢复</button>
          )}
        </div>

        <div className="fl-qp-nums" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 8px', marginTop: 6, fontSize: 10.5 }}>
          {paramItems.map((item) => (
            <div
              key={item.label}
              title={item.hint}
              style={{ display: 'flex', flexDirection: 'column', gap: 1, padding: '3px 5px', borderRadius: 4, background: 'rgba(4,10,20,.55)', minWidth: 0 }}
            >
              <span style={{ fontSize: 9.5, color: 'var(--fl-muted)' }}>{item.label}</span>
              <b style={{ fontFamily: 'var(--fl-mono)', fontWeight: 600, fontSize: 10.5, color: '#e4f1ff', overflow: 'visible', textOverflow: 'clip', whiteSpace: 'normal', wordBreak: 'break-all' }}>{item.value}</b>
            </div>
          ))}
        </div>
        <div
          className="fl-qp-peer-line"
          title={`peerGid=${ep.peerGid} peerIp=${ep.peerIp} peerLid=${ep.peerLid}`}
          style={{ whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip', wordBreak: 'break-all' }}
        >
          {ep.peerIp || ep.peerGid || (ep.peerLid ? `LID ${ep.peerLid}` : '对端地址未交换')}
        </div>

        <div className="fl-rq-counter-row">
          <span>预投递 Recv WQE</span>
          <strong className={ep.recvWqes === 0 ? 'fl-text-red' : ep.recvWqes <= 2 ? 'fl-text-amber' : 'fl-text-green'}>{ep.recvWqes} / {ep.maxRecvWqes}</strong>
        </div>
        {ep.recvWqes === 0 && (
          <div className="fl-rq-warning">RQ 空 → Send 将触发 RNR！纯 Write 不消耗 RQ</div>
        )}
        <div className="fl-btn-row fl-btn-row--tight fl-rq-post-row">
          <button type="button" className="fl-btn fl-btn--tiny fl-btn--secondary fl-flex-1" onClick={() => {
            const before = controller.getUiSnapshot().verbs[side].recvWqes
            controller.verbsPostRecv(side, 1)
            const after = controller.getUiSnapshot().verbs[side].recvWqes
            setStatusMsg(after > before
              ? { tone: 'success', text: `已向 ${side.toUpperCase()} RQ 实际投递 1 个 Recv WQE（当前 ${after}）` }
              : { tone: 'warn', text: `投递未成功：当前 QP 状态/权限不允许（RESET 请先推进 INIT；ERR 需先回 RESET）` })
          }}>+1 Recv</button>
          <button type="button" className="fl-btn fl-btn--tiny fl-btn--secondary fl-flex-1" onClick={() => {
            const before = controller.getUiSnapshot().verbs[side].recvWqes
            controller.verbsPostRecv(side, 8)
            const after = controller.getUiSnapshot().verbs[side].recvWqes
            setStatusMsg(after > before
              ? { tone: 'success', text: `已向 ${side.toUpperCase()} RQ 实际投递 8 个 Recv WQE（当前 ${after}）` }
              : { tone: 'warn', text: `投递未成功：当前 QP 状态/权限不允许（RESET 请先推进 INIT；ERR 需先回 RESET）` })
          }}>+8 Recv</button>
          <button type="button" className="fl-btn fl-btn--tiny fl-btn--secondary fl-flex-1" onClick={() => { controller.verbsPollCq(side); setStatusMsg({ tone: 'success', text: `已手动调用 ibv_poll_cq(${side.toUpperCase()}) 取出可用 CQE` }) }}>ibv_poll_cq</button>
        </div>

        <div className="fl-cq-box">
          <div className="fl-cq-head">
            <span>CQ Ring（硬件队列）</span>
            <b className={ep.cqError || ep.cqUsed >= ep.cqDepth ? 'fl-text-red' : ''}>{ep.cqUsed} / {ep.cqDepth}</b>
            <span className="fl-badge fl-badge--muted">{ep.cqMode}</span>
          </div>
          <Meter ratio={ep.cqDepth ? ep.cqUsed / ep.cqDepth : 0} tone={ep.cqError || ep.cqUsed >= ep.cqDepth ? 'red' : 'violet'} />
          <div className="fl-slot-grid">{cqRingCells(ep.cqUsed, ep.cqDepth, ep.cqError)}</div>
        </div>

        <div className="fl-slot-block">
          <div className="fl-cq-head"><span>RQ 接收缓冲格</span><small>Send 消耗 1 格 · Write 不消耗</small></div>
          <div className="fl-slot-grid">
            {Array.from({ length: Math.max(4, Math.min(24, ep.maxRecvWqes || 16)) }, (_, i) => (
              <span key={i} className={`fl-slot-cell ${i < ep.recvWqes ? 'is-rq' : ''}`} title={i < ep.recvWqes ? `已投递 Recv WQE #${i + 1}` : '空闲 RQ 槽位'} />
            ))}
          </div>
          {ep.recvWqes > 24 && <div className="fl-more-hint">+{ep.recvWqes - 24} 个已投递 WQE 未逐格绘制</div>}
          <div className="fl-cq-head fl-mt-xs"><span>SQ 未完成 WR</span><b>{ep.sqOutstanding} / {ep.sqCapacity}</b></div>
          <Meter ratio={ep.sqCapacity ? ep.sqOutstanding / ep.sqCapacity : 0} tone="blue" />
        </div>

        <details className="fl-access-details">
          <summary>MR / QP 权限位与内存属性</summary>
          <div className="fl-access-group">
            <div className="fl-mini-label">MR（已注册：{ep.mrRegistered ? '是' : '否'} · 长度 {formatNum(ep.mrLengthBytes / 1024, 0)} KB）</div>
            <div className="fl-access-check-grid">
              {MR_KEYS.map((k) => (
                <label key={`mr-${k.key}`} className="fl-mini-check" title={`MR 访问权限 ${k.label}`}>
                  <input type="checkbox" checked={ep.mrAccess[k.key]} onChange={(e) => controller.verbsSetAccess(side, 'mr', k.key, e.target.checked)} />
                  <span>{k.label}</span>
                </label>
              ))}
            </div>
            <div className="fl-mini-label fl-mt-xs">QP（PD {ep.pdId} · MR 在 GPU HBM：{ep.mrPinnedOnGpu ? '是' : '否'}）</div>
            <div className="fl-access-check-grid">
              {QP_KEYS.map((k) => (
                <label key={`qp-${k.key}`} className="fl-mini-check" title={`QP 访问权限 ${k.label}`}>
                  <input type="checkbox" checked={ep.qpAccess[k.key]} onChange={(e) => controller.verbsSetAccess(side, 'qp', k.key, e.target.checked)} />
                  <span>{k.label}</span>
                </label>
              ))}
            </div>
          </div>
        </details>
      </div>
    )
  }

  const qpType = policy.qpType || v.a.qpType
  const selectedSupported = isOpcodeSupported(qpType, opcode)
  const cfg = v.config
  const counters = v.counters

  const setCfgBool = (key: 'inline' | 'signaled' | 'solicited' | 'fence' | 'blueFlame' | 'ibgda', value: boolean) => {
    controller.verbsUpdateConfig({ [key]: value })
  }

  const ibNicDevices = policy.fabric === 'ib'
    ? snapshot.topology.devices.filter((d) => d.kind === 'nic' && snapshot.topology.links.some((l) => (l.a === d.id || l.b === d.id) && l.medium === 'ib'))
    : []
  const allIbNicLidsAssigned = ibNicDevices.length > 0 && ibNicDevices.every((d) => d.lid > 0 && d.lid !== 0xffff)
  const selectedIbMetric = snapshot.deviceDetail && (
    snapshot.deviceDetail.device.kind === 'ibLeaf' || snapshot.deviceDetail.device.kind === 'ibSpine' || snapshot.deviceDetail.device.kind === 'nic'
  ) ? snapshot.deviceDetail.metric : null
  const smConfirmedReady = Boolean(snapshot.flags.smSweepDone) || Boolean(selectedIbMetric && selectedIbMetric.smReady !== false && selectedIbMetric.lftReady)
  const bothRts = v.a.state === 'RTS' && v.b.state === 'RTS'
  const guideHint = policy.fabric !== 'ib'
    ? '当前为以太网/RoCE 制式，无需运行 SM：依次点 ② 交换名片 → ③ 两端到 RTS → ④ 投递 Recv 即可。'
    : !allIbNicLidsAssigned
      ? 'IB 第一次点火顺序：先点 ① 启动 SM 分配 LID（等约 3 秒出现 SUBNET UP）→ ② 交换名片 → ③ 两端到 RTS → ④ 投递 Recv。'
      : bothRts && v.b.recvWqes > 0
        ? '子网与 QP 已就绪（两端 RTS、B 已有 Recv WQE），可直接在下方选择 Write+Imm 发起压测。'
        : smConfirmedReady
          ? '子网已就绪（LID 已分配），可直接交换名片（②），再推进两端到 RTS（③）并投递 Recv（④）。'
          : '请确认 SM 扫描已完成（出现 SUBNET UP、LFT 已下发），再执行 ② 交换名片 → ③ 两端到 RTS → ④ 投递 Recv。'

  return (
    <div className="fl-stack">
      <section className="fl-card fl-verbs-top">
        <div className="fl-card-head">
          <strong><FlaskConical size={14} /> RDMA Verbs 实验台</strong>
          <span className={`fl-badge ${v.oobExchanged ? 'fl-badge--green' : 'fl-badge--muted'}`}>{v.oobExchanged ? (v.cmMode === 'cm' ? 'CM 已建连' : '名片已交换') : '未交换名片'}</span>
        </div>
        <div className="fl-verbs-bind">
          <label className="fl-field">
            <span>A 端点 · 主动方 / 请求端</span>
            <select value={v.a.deviceId} onChange={(e) => controller.verbsSetEndpoints(e.target.value, v.b.deviceId)}>
              {!endpointDevices.some((d) => d.id === v.a.deviceId) && <option value={v.a.deviceId}>{v.a.nicLabel}</option>}
              {endpointDevices.map((d) => <option key={d.id} value={d.id}>{d.label} ({d.kind === 'gpu' ? 'GPU' : 'HCA'})</option>)}
            </select>
          </label>
          <button type="button" className="fl-btn fl-btn--secondary fl-verbs-swap" onClick={() => { controller.verbsSwap(); setStatusMsg({ tone: 'info', text: '已交换 A/B 端点角色与连接方向。' }) }} title="交换 A 与 B 端点方向（verbsSwap）">
            <ArrowLeftRight size={14} />
          </button>
          <label className="fl-field">
            <span>B 端点 · 被动方 / 响应端</span>
            <select value={v.b.deviceId} onChange={(e) => controller.verbsSetEndpoints(v.a.deviceId, e.target.value)}>
              {!endpointDevices.some((d) => d.id === v.b.deviceId) && <option value={v.b.deviceId}>{v.b.nicLabel}</option>}
              {endpointDevices.map((d) => <option key={d.id} value={d.id}>{d.label} ({d.kind === 'gpu' ? 'GPU' : 'HCA'})</option>)}
            </select>
          </label>
        </div>
        <div className="fl-qp-type-row">
          <span>QP Service Type</span>
          <div className="fl-seg">
            {(['RC', 'UC', 'UD'] as QpType[]).map((q) => (
              <button key={q} type="button" className={qpType === q ? 'is-active' : ''} onClick={() => controller.updatePolicy({ qpType: q })} title={q === 'RC' ? 'Reliable Connection：可靠连接、ACK/重传、支持 Read/Atomic/Write/Send' : q === 'UC' ? 'Unreliable Connection：无 ACK 重传，支持 Write/Send，不支持 Read/Atomic' : 'Unreliable Datagram：无连接数据报，仅支持 Send/Recv 与多播'}>{q}</button>
            ))}
          </div>
        </div>

        <div className="fl-guide-box" style={{ borderColor: 'rgba(56,242,208,.42)', background: 'rgba(56,242,208,.08)', boxShadow: 'inset 0 0 0 1px rgba(56,242,208,.06)' }}>
          <div className="fl-guide-title" style={{ fontWeight: 700, fontSize: 11 }}><Sparkles size={12} /> 分步建连引导（新手推荐按 ①→④ 顺序点击）</div>
          <p style={{ margin: '0 0 7px', fontSize: 10, lineHeight: 1.5, color: '#b8d8d4' }}>{guideHint}</p>
          <div className="fl-guide-grid">
            <button type="button" className="fl-guide-step" style={{ minHeight: 32 }} onClick={() => {
              if (policy.fabric === 'ib') {
                controller.runSmSweep()
                setStatusMsg({ tone: 'info', text: '已启动 Subnet Manager（约 3s 扫描），完成后 LID 与 LFT 就绪，再执行第 ② 步。' })
              } else {
                setStatusMsg({ tone: 'success', text: '当前为 RoCE/以太网制式，无需 Subnet Manager，可直接执行第 ② 步带外交换。' })
              }
            }}>
              <b>①</b><span style={{ whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip', lineHeight: 1.25 }}>启动 SM{policy.fabric === 'ib' ? ' (IB)' : ' (非IB跳过)'}</span>
            </button>
            <button type="button" className="fl-guide-step" style={{ minHeight: 32 }} onClick={() => {
              const wasDone = controller.getUiSnapshot().verbs.oobExchanged
              controller.verbsOobExchange(cmMode)
              const ok = controller.getUiSnapshot().verbs.oobExchanged
              setStatusMsg(ok && (!wasDone || ok)
                ? { tone: 'success', text: `已完成${cmMode === 'oob' ? '带外 Socket 名片交换' : ' RDMA-CM 连接管理握手'}：LID/GID/QPN/PSN/rkey 已写入两端上下文。` }
                : { tone: 'warn', text: `名片交换未完成（检查端口 IP/LID 可达性或链路状态，详情见底部事件流）。` })
            }}>
              <b>②</b><span style={{ whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip', lineHeight: 1.25 }}>交换名片 ({cmMode.toUpperCase()})</span>
            </button>
            <button type="button" className="fl-guide-step" style={{ minHeight: 32 }} onClick={() => {
              advanceSide('a')
              advanceSide('b')
              setStatusMsg({ tone: 'info', text: '已按当前状态依次请求两端 INIT → RTR → RTS（引擎会校验前置条件，若失败请看错误提示）。' })
            }}>
              <b>③</b><span style={{ whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip', lineHeight: 1.25 }}>两端到 RTS</span>
            </button>
            <button type="button" className="fl-guide-step" style={{ minHeight: 32 }} onClick={() => {
              const before = controller.getUiSnapshot().verbs.b.recvWqes
              controller.verbsPostRecv('b', 8)
              const after = controller.getUiSnapshot().verbs.b.recvWqes
              setStatusMsg(after > before
                ? { tone: 'success', text: `已向 B 端 RQ 实际投递 8 个 Recv WQE（当前 ${after}），现在可以测试 Send / Write+Imm。` }
                : { tone: 'warn', text: `B 端投递未成功：请确认 B 已处于 INIT/RTR/RTS（不在 RESET 或 ERR）。` })
            }}>
              <b>④</b><span style={{ whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip', lineHeight: 1.25 }}>投递 B 的 Recv</span>
            </button>
          </div>
          <div className="fl-cm-mode-line">
            <span>第 ② 步模式：</span>
            <button type="button" className={`fl-chip fl-chip--small ${cmMode === 'oob' ? 'is-active' : ''}`} onClick={() => setCmMode('oob')} title="Out-of-Band：模拟通过管理 Socket 交换 QPN/LID/GID/rkey，绕过 CM">OOB 带外</button>
            <button type="button" className={`fl-chip fl-chip--small ${cmMode === 'cm' ? 'is-active' : ''}`} onClick={() => setCmMode('cm')} title="RDMA-CM：基于 IPoIB/以太网地址的连接管理协议自动协商 QP">RDMA-CM</button>
          </div>
        </div>
        {statusMsg && <InlineNotice tone={statusMsg.tone}>{statusMsg.text}</InlineNotice>}
      </section>

      <section className="fl-qp-pair-grid">
        {renderEndpoint('a')}
        {renderEndpoint('b')}
      </section>

      <FoldCard title="WR 构造器与 Doorbell" subtitle={`A → B · 当前 ${qpType} QP`} defaultOpen>
        <div className="fl-toggle-wrap-compact">
          <label className="fl-mini-check fl-mini-check--warn" title="开启后 CQ 不再自动消费轮询，CQE 将堆积在硬件 CQ Ring 中；配合 ibv_poll_cq 按钮体验 CQ Overrun">
            <input type="checkbox" checked={Boolean(cfg.faults.cqNotPolled)} onChange={(e) => controller.verbsSetFault('cqNotPolled', e.target.checked)} />
            <span>模拟停止自动轮询 CQ（测 CQ Overrun）</span>
          </label>
        </div>
        <label className="fl-field fl-field--mb">
          <span>工作请求 Opcode（不支持的组合也可点发，观察引擎报错原因）</span>
          <select className={!selectedSupported ? 'is-warn-select' : ''} value={opcode} onChange={(e) => setOpcode(e.target.value as VerbOpcode)}>
            {ALL_OPCODES.map((op) => (
              <option key={op} value={op}>
                {opcodeLabel(op)} ({op}){!isOpcodeSupported(qpType, op) ? ` · ${qpType} 不支持` : ''}
              </option>
            ))}
          </select>
        </label>
        {!selectedSupported && (
          <InlineNotice tone="warn">{qpType} QP 类型不支持 {opcode}！仍可点击「写入 WQE + 敲 Doorbell」让引擎给出具体 IBV 错误说明。</InlineNotice>
        )}

        <div className="fl-slider-field">
          <span>消息大小 <strong>{cfg.messageKb >= 1024 ? `${formatNum(cfg.messageKb / 1024, 2)} MB` : `${cfg.messageKb} KB`}</strong></span>
          <input
            type="range"
            min={0}
            max={14}
            step={0.25}
            value={Math.log2(Math.max(1, cfg.messageKb))}
            onChange={(e) => controller.verbsUpdateConfig({ messageKb: Math.round(Math.pow(2, Number(e.target.value))) })}
          />
        </div>
        <div className="fl-chip-wrap fl-chip-wrap--tight">
          {[4, 64, 256, 1024, 4096].map((kb) => (
            <button key={kb} type="button" className={`fl-chip fl-chip--small ${cfg.messageKb === kb ? 'is-active' : ''}`} onClick={() => controller.verbsUpdateConfig({ messageKb: kb })}>
              {kb >= 1024 ? `${kb / 1024}M` : `${kb}K`}
            </button>
          ))}
          <label className="fl-mini-number"><input type="number" min={1} max={16384} value={cfg.messageKb} onChange={(e) => {
            const n = Number(e.target.value)
            if (Number.isFinite(n) && n >= 1) controller.verbsUpdateConfig({ messageKb: Math.min(16384, Math.round(n)) })
          }} title="自定义消息大小（KB，1~16384）" />KB</label>
        </div>

        <div className="fl-field-inline fl-mt-sm">
          <span className="fl-mono-dim">imm_data</span>
          <input
            type="text"
            aria-label="Immediate Data 数值"
            value={immDraft}
            onChange={(e) => {
              const raw = e.target.value
              setImmDraft(raw)
              const n = Number(raw)
              if (Number.isFinite(n) && n >= 0 && n <= 0xffffffff) controller.verbsUpdateConfig({ immData: n >>> 0 })
            }}
            onBlur={() => setImmDraft(`0x${(cfg.immData >>> 0).toString(16)}`)}
            title="32-bit Immediate Data（支持 0x 十六进制），Write+Imm / Send+Imm 会随包送达接收端 WC"
          />
          <span className="fl-mono-dim">32-bit</span>
        </div>

        <div className="fl-wr-flags-grid">
          {([
            { key: 'inline', label: 'Inline', hint: 'IBV_SEND_INLINE：小消息直接嵌入 WQE 拷贝到 NIC，省去一次 HBM DMA 读' },
            { key: 'signaled', label: 'Signaled', hint: 'IBV_SEND_SIGNALED：为此 WR 生成本地 SQ CQE（否则 SQ 按 SQ Sig 策略只部分完成）' },
            { key: 'solicited', label: 'Solicited', hint: 'IBV_SEND_SOLICITED：接收端成功时触发 solicited 事件通知' },
            { key: 'fence', label: 'Fence', hint: 'IBV_SEND_FENCE：强制等待此前 RDMA Read/Atomic 完成后再执行此 WR' },
            { key: 'blueFlame', label: 'BlueFlame', hint: 'BlueFlame：CPU 直接将 WQE 数据写入 NIC 门铃映射区（MMIO Write Combining）' },
            { key: 'ibgda', label: 'IBGDA', hint: 'InfiniBand GPU Direct Async：GPU kernel 直接写 Doorbell，绕过 CPU 提交路径' },
          ] as const).map((f) => (
            <label key={f.key} className={`fl-wr-flag ${cfg[f.key] ? 'is-on' : ''}`} title={f.hint}>
              <input type="checkbox" checked={cfg[f.key]} onChange={(e) => setCfgBool(f.key, e.target.checked)} />
              <span>{f.label}</span>
            </label>
          ))}
        </div>

        <button type="button" className="fl-btn fl-btn--primary fl-btn--send" onClick={() => {
          controller.verbsSend(opcode)
          setStatusMsg({ tone: 'info', text: `已写入 ${opcodeLabel(opcode)} WQE 并敲 Doorbell（${cfg.messageKb} KB）。异步协议结果请看状态机、计数器与下方 WC/CQE 流水。` })
        }}>
          <BellRing size={16} /> 写入 WQE + 敲 Doorbell
        </button>
      </FoldCard>

      <FoldCard title="故意配错，再看报错：故障注入" subtitle="把抽象错误码变成可反复玩的实验" defaultOpen badge={Object.values(cfg.faults).filter(Boolean).length ? <span className="fl-badge fl-badge--amber">{Object.values(cfg.faults).filter(Boolean).length} 开启</span> : undefined}>
        <div className="fl-fault-matrix">
          {FAULT_ITEMS.map((f) => (
            <label key={f.kind} className={`fl-fault-switch ${cfg.faults[f.kind] ? 'is-on' : ''}`} title={f.hint}>
              <input type="checkbox" checked={Boolean(cfg.faults[f.kind])} onChange={(e) => controller.verbsSetFault(f.kind, e.target.checked)} />
              <span className="fl-fault-switch__box" />
              <span className="fl-fault-switch__label">{f.label}</span>
            </label>
          ))}
        </div>
        <div className="fl-inline-hint"><AlertTriangle size={12} /><span>提示：制造 QP ERR 后需先点 ERR → RESET，再重新 INIT → RTR → RTS；WR_FLUSH_ERR 是后续排入 SQ 的 WR 被连带冲刷的结果。</span></div>
      </FoldCard>

      <FoldCard title="引擎计数器与重传统计" subtitle="实时 VerbsCounters" defaultOpen={false}>
        <div className="fl-counter-grid">
          <div><span>投递 WR</span><strong>{counters.wrPosted}</strong></div>
          <div><span>Doorbell</span><strong>{counters.doorbells}</strong></div>
          <div><span>SQ CQE 成功</span><strong>{counters.sqCqeOk}</strong></div>
          <div><span>RQ CQE 成功</span><strong>{counters.rqCqeOk}</strong></div>
          <div><span>ACK</span><strong>{counters.acks}</strong></div>
          <div><span>RNR NAK</span><strong className={counters.rnrNaks > 0 ? 'fl-text-amber' : ''}>{counters.rnrNaks}</strong></div>
          <div><span>重传次数</span><strong className={counters.retries > 0 ? 'fl-text-amber' : ''}>{counters.retries}</strong></div>
          <div><span>权限 NAK</span><strong className={counters.remAccessNaks > 0 ? 'fl-text-red' : ''}>{counters.remAccessNaks}</strong></div>
          <div><span>Flush 错误</span><strong className={counters.flushErrors > 0 ? 'fl-text-red' : ''}>{counters.flushErrors}</strong></div>
          <div><span>QP ERR 迁移</span><strong>{counters.qpTransitionsErr}</strong></div>
          <div><span>CQ Overrun</span><strong className={counters.cqOverruns > 0 ? 'fl-text-red' : ''}>{counters.cqOverruns}</strong></div>
          <div><span>干净 Write+Imm</span><strong className="fl-text-green">{counters.cleanWriteImmCompleted}</strong></div>
        </div>
        <div className="fl-metric-foot">Inline 省去 HBM DMA 读取次数：{counters.inlineSavesDma} 次</div>
      </FoldCard>

      <section className="fl-card fl-cqe-card">
        <div className="fl-card-head">
          <strong>WC / CQE 实时流水 ({v.recentCqes.length})</strong>
          <ConfirmButton label={<><RotateCcw size={11} /> 重置实验台</>} confirmLabel="确认清空 QP / CQ / 统计？" onConfirm={() => {
            controller.verbsResetAll()
            const freshImm = controller.getUiSnapshot().verbs.config.immData >>> 0
            setImmDraft(`0x${freshImm.toString(16)}`)
            setStatusMsg({ tone: 'success', text: 'Verbs 实验台已重置到初始未建连状态。' })
          }} className="fl-btn fl-btn--tiny fl-btn--ghost" />
        </div>
        <p className="fl-science-note">点击上方「ibv_poll_cq」可将硬件 CQ 中的 CQE 取到用户态 WC（来源标记 poll）；未轮询的 CQE 会一直占用 CQ 槽位。纯 RDMA Write 只产生请求端 SQ CQE（Signaled 时），接收端不产生 CQE。</p>
        {v.recentCqes.length === 0 ? (
          <div className="fl-empty-inline">暂无 CQE 记录。先完成建连并发送一次 Write + Imm 或 Send。</div>
        ) : (
          <div className="fl-cqe-list">
            {v.recentCqes.slice(0, 10).map((c) => {
              const ok = c.status === 'IBV_WC_SUCCESS'
              return (
                <div key={c.id} className={`fl-cqe-row ${ok ? 'is-ok' : 'is-err'}`}>
                  <div className="fl-cqe-row__head">
                    <span className="fl-side-badge">{c.side.toUpperCase()}</span>
                    <b className={ok ? 'fl-text-green' : 'fl-text-red'}>{c.status}</b>
                    <span className="fl-badge fl-badge--muted">{c.source}</span>
                    <code>{c.opcode}</code>
                  </div>
                  <div className="fl-cqe-row__meta">
                    <span>wr_id={c.wrId}</span>
                    <span>byte_len={c.byteLen}</span>
                    {(c.hasImm || c.immData !== undefined) && (
                      <span className="fl-imm-badge" title="Immediate Data 按 32-bit 大端字节序随报文传输">
                        imm_data = 0x{((c.immData ?? 0) >>> 0).toString(16).toUpperCase().padStart(8, '0')} (32-bit BE)
                      </span>
                    )}
                  </div>
                  <div className="fl-cqe-note">{c.note || c.vendorErr}</div>
                </div>
              )
            })}
          </div>
        )}
        <div className="fl-btn-row fl-btn-row--spaced fl-mt">
          <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={() => controller.verbsPollCq('a')}><RefreshCw size={12} /> poll A CQ</button>
          <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={() => controller.verbsPollCq('b')}><RefreshCw size={12} /> poll B CQ</button>
        </div>
        <div className="fl-verbs-link-traffic">
          <Cpu size={12} /> 想对比 NCCL 如何使用这些 QP？
          <button type="button" className="fl-link-btn" onClick={() => { openLeft('traffic'); setLeftTab('traffic') }}>去集合通信面板 →</button>
        </div>
      </section>
    </div>
  )
}
