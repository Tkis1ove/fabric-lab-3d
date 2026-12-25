import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Activity,
  ArrowLeftRight,
  BookOpen,
  Box,
  Cable,
  ChevronRight,
  Cpu,
  Crosshair,
  Flame,
  Focus,
  Layers,
  Link2,
  Network,
  PackageSearch,
  Radar,
  Pin,
  Radio,
  Send,
  ShieldAlert,
  Unplug,
  Wrench,
} from 'lucide-react'
import { DEVICE_KIND_LABELS, DEVICE_KIND_SHORT, LAYER_LABELS, MEDIUM_COLORS, MEDIUM_LABELS, formatGbps, formatNum, safePct } from './format'
import { HARDWARE_SECTION_ID_BY_KIND } from '@/game/content/hardwareIds'
import { explodeLayerKeysForDevice, getExplodedPartSpec, variantKeyForDeviceModel } from '@/game/content/explodedParts'
import type { Device } from '@/game/model'
import { useUi } from './uiContext'
import { ConfirmButton, FoldCard, InlineNotice, Meter } from './uiPrimitives'
import SoloFlowPathCard from './SoloFlowPathCard'

export default function RightInspector() {
  const { snapshot } = useUi()
  return (
    <div style={{ paddingBottom: 76 }}>
      {snapshot.soloFlowId && snapshot.soloFlowPath && <SoloFlowPathCard />}
      <RightInspectorBody />
    </div>
  )
}

function IdentityRow({ label, value, title }: { label: string; value: ReactNode; title?: string }) {
  return (
    <div style={{ gridTemplateColumns: '96px minmax(0, 1fr)', gap: '4px 8px' }} title={title ?? (typeof value === 'string' ? value : undefined)}>
      <span>{label}</span>
      <code>{value}</code>
    </div>
  )
}

function RightInspectorBody() {
  const { snapshot, setRightTab } = useUi()
  const packetSelected = snapshot.selection.packetId !== null && snapshot.packetDetail
  const detailDeviceId = snapshot.selection.deviceId
  const detailLinkId = snapshot.selection.linkId

  if (packetSelected && snapshot.packetDetail) {
    const p = snapshot.packetDetail
    return (
      <div className="fl-stack">
        <section className="fl-card">
          <div className="fl-card-kicker">PACKET TOKEN · #{p.id}</div>
          <h3 className="fl-inspector-title">{p.title}</h3>
          <p className="fl-note-text">{p.srcLabel} → {p.dstLabel} · {p.opcode}</p>
          <div className="fl-kv-list">
            <div><span>字节数</span><strong>{p.sizeBytes} B</strong></div>
            <div><span>QP / PSN</span><strong>0x{p.qpNum.toString(16)} / {p.psn}</strong></div>
            <div><span>ECN / FECN</span><strong>{p.ce ? 'CE 已标记' : '未标 CE'} / {p.fecN ? 'FECN' : '—'}</strong></div>
          </div>
          <button type="button" className="fl-btn fl-btn--primary fl-btn--block fl-mt" onClick={() => setRightTab('protocol')}>
            <PackageSearch size={14} /> 完整报文解剖见「协议栈」Tab
          </button>
          {snapshot.flags.inspectedHeader ? <InlineNotice tone="success">已触发「解剖报文头部」任务里程碑。</InlineNotice> : <p className="fl-note-text">切换到「协议栈」查看逐段字段解析，选中飞行包会自动记录解剖里程碑。</p>}
        </section>
      </div>
    )
  }

  if (detailLinkId && snapshot.linkDetail && snapshot.linkDetail.link.id === detailLinkId) {
    return <LinkInspector key={detailLinkId} />
  }
  if (detailDeviceId && snapshot.deviceDetail && snapshot.deviceDetail.device.id === detailDeviceId) {
    return <DeviceInspector key={detailDeviceId} />
  }
  return <InspectorEmpty />
}

function DeviceInspector() {
  const { controller, snapshot, inspectLink, setTrafficEndpoints, openLeft, pushNotice, openHandbook } = useUi()
  const detail = snapshot.deviceDetail!
  const { device, metric } = detail
  const fabric = snapshot.topology.policy.fabric
  const [peerDraft, setPeerDraft] = useState('')
  const [pinnedPeerId, setPinnedPeerId] = useState<string | null>(null)
  const [faultLinkId, setFaultLinkId] = useState('')
  const [actionMsg, setActionMsg] = useState<string | null>(null)

  const otherDevices = snapshot.topology.devices.filter((d) => d.id !== device.id)
  const defaultPeer = otherDevices.find((d) => d.kind === device.kind)?.id || otherDevices[0]?.id || ''
  const effectivePeerDraft = peerDraft && otherDevices.some((d) => d.id === peerDraft) ? peerDraft : defaultPeer
  const peerId = pinnedPeerId && pinnedPeerId !== device.id && otherDevices.some((d) => d.id === pinnedPeerId) ? pinnedPeerId : effectivePeerDraft
  const peerDevice = snapshot.topology.devices.find((d) => d.id === peerId)
  const effectiveFaultLink = faultLinkId && detail.portLinks.some((p) => p.linkId === faultLinkId)
    ? faultLinkId
    : detail.portLinks[0]?.linkId || ''

  useEffect(() => {
    setPinnedPeerId(null)
    setPeerDraft('')
    setFaultLinkId('')
    setActionMsg(null)
  }, [device.id])

  const devQps = snapshot.qps.filter((q) => q.deviceId === device.id).slice(0, 8)
  const isIbSwitch = device.kind === 'ibLeaf' || device.kind === 'ibSpine'
  const isEthSwitch = device.kind === 'ethLeaf' || device.kind === 'ethSpine'
  const isNvSwitch = device.kind === 'nvSwitch'
  const isLocalBusDevice = device.kind === 'gpu' || device.kind === 'cpu' || device.kind === 'pcieSwitch' || device.kind === 'storage' || isNvSwitch
  const nicNetLink = device.kind === 'nic'
    ? snapshot.topology.links.find((l) => (l.a === device.id || l.b === device.id) && (l.medium === 'ib' || l.medium === 'eth'))
    : undefined
  const isIbNic = device.kind === 'nic' && (nicNetLink
    ? nicNetLink.medium === 'ib'
    : fabric === 'ib')
  const hasValidLid = device.lid > 0 && device.lid !== 0xffff
  const ibLidText = (pendingText: string) => hasValidLid ? `0x${device.lid.toString(16).toUpperCase()} (${device.lid})` : pendingText
  const showPortLftRow = isIbSwitch || isIbNic
  const ibInitPending = isIbNic && (!hasValidLid || metric.smReady === false)

  const identityTitle = isLocalBusDevice
    ? '身份与 PCIe / 总线参数'
    : device.kind === 'nic'
      ? (isIbNic ? '端口地址身份（IB HCA）' : '端口地址身份（以太网 NIC）')
      : (isIbSwitch || isEthSwitch ? '交换机身份与端口' : '设备身份与参数')
  const identitySubtitle = isLocalBusDevice
    ? (isNvSwitch ? 'BDF · NVLink 域 · NUMA' : 'BDF · PCIe · NUMA')
    : device.kind === 'nic'
      ? (isIbNic ? 'LID · GID · GUID · MAC · BDF' : 'IP · MAC · BDF')
      : isIbSwitch
        ? 'LID · GUID · 端口数 · LFT'
        : isEthSwitch
          ? 'IP · MAC · 端口数'
          : 'BDF · MAC · IP'

  return (
    <div className="fl-stack">
      <section className="fl-card">
        <div className="fl-inspector-top">
          <span className="fl-badge fl-badge--cyan">{DEVICE_KIND_LABELS[device.kind]}</span>
          <span className={`fl-badge ${!device.enabled || metric.hasError ? 'fl-badge--red' : ibInitPending ? 'fl-badge--amber' : 'fl-badge--green'}`}>
            {!device.enabled ? '设备 DOWN' : metric.hasError ? '异常' : ibInitPending ? 'Init · 待 SM' : 'UP'}
          </span>
        </div>
        <h3 className="fl-inspector-title">{device.label}</h3>
        <div className="fl-role-text">{detail.roleText}</div>
        <div className="fl-chip-wrap fl-chip-wrap--tight">
          <span className="fl-tag">机箱 {device.hostId || '外部独立'}</span>
          <span className="fl-tag">NUMA {device.numa}</span>
          {device.rail > 0 && <span className="fl-tag">Rail {device.rail}</span>}
          <span className="fl-tag">{device.model}</span>
        </div>

        <div className="fl-metric-quad">
          <div><span>TX</span><strong>{formatGbps(metric.txGbps, 'Gb/s')}</strong></div>
          <div><span>RX</span><strong>{formatGbps(metric.rxGbps, 'Gb/s')}</strong></div>
          <div><span>利用率</span><strong>{(metric.utilization * 100).toFixed(0)}%</strong></div>
          <div><span>队列</span><strong>{formatNum(metric.queueMb, 1)} MB</strong></div>
        </div>
        <Meter ratio={metric.utilization} tone={metric.utilization > 0.95 ? 'red' : metric.utilization > 0.8 ? 'amber' : 'cyan'} />
        <div className="fl-kv-list fl-mt-sm">
          {device.kind === 'gpu' && <div><span>SM 占用 / HBM 利用率</span><strong>{formatNum(metric.smBusyPct, 0)}% / {formatNum(metric.hbmUtilPct, 0)}%</strong></div>}
          <div><span>活跃流数</span><strong>{metric.activeFlows}</strong></div>
          {showPortLftRow && (
            <div>
              <span>端口 LFT / 转发表</span>
              <strong>{isIbNic && !hasValidLid ? '待 SM 分配 LID' : metric.lftReady ? '已就绪' : '未下发'}</strong>
            </div>
          )}
        </div>
        {detail.pcieTopoRow && <pre className="fl-code-mini" title="nvidia-smi topo -m 对应行">{detail.pcieTopoRow}</pre>}
        <button
          type="button"
          className="fl-btn fl-btn--secondary fl-btn--block fl-mt-sm"
          onClick={() => openHandbook(HARDWARE_SECTION_ID_BY_KIND[device.kind])}
          title="打开百科「硬件图鉴」中该硬件的专属结构插画、部件拆解与实验指南"
        >
          <BookOpen size={13} /> 硬件图鉴 · 结构解剖与原理
        </button>
      </section>

      <ExplodeCard device={device} />

      <FoldCard title={identityTitle} subtitle={identitySubtitle} defaultOpen>
        <div className="fl-identity-grid">
          {isLocalBusDevice ? (
            isNvSwitch ? (
              <>
                <IdentityRow label="BDF (PCIe 地址)" value={device.bdf || '—'} />
                <IdentityRow label="NVLink 域" value={`NVLink 域交换${device.nvlinkGen > 0 ? ` · Gen${device.nvlinkGen}` : ''}`} />
                <IdentityRow label="NUMA 节点" value={`NUMA ${device.numa}`} />
              </>
            ) : (
              <>
                <IdentityRow label="BDF (PCIe 地址)" value={device.bdf || (device.kind === 'cpu' ? `NUMA ${device.numa} 域` : '—')} />
                <IdentityRow label="PCIe 接口" value={`PCIe Gen${device.pcieGen} ×${device.pcieLanes}`} />
                {device.kind === 'cpu' ? (
                  <IdentityRow label="Socket / NUMA" value={`CPU 插槽 · NUMA ${device.numa}`} />
                ) : (
                  <IdentityRow label="NUMA 节点" value={`NUMA ${device.numa}`} />
                )}
                {device.kind === 'gpu' && device.memoryGb > 0 && <IdentityRow label="HBM 显存" value={`${device.memoryGb} GB`} />}
              </>
            )
          ) : device.kind === 'nic' && isIbNic ? (
            <>
              <IdentityRow label="介质" value="HCA · InfiniBand" />
              <IdentityRow label="GUID" value={device.guid || '—'} />
              <IdentityRow label="LID" value={ibLidText('未分配（待 SM）')} />
              <IdentityRow label="GID" value={device.gid || '待 LID 分配后生成'} title={device.gid || 'SM 分配 LID 后可生成对应的子网 GID'} />
              {device.ip && <IdentityRow label="IP" value={device.ip} />}
              <IdentityRow label="MAC" value={device.mac || '—'} />
              <IdentityRow label="BDF" value={device.bdf || '—'} />
            </>
          ) : device.kind === 'nic' ? (
            <>
              <IdentityRow label="介质" value={fabric === 'uet' ? 'NIC · 以太网' : 'NIC · RoCE 以太网'} />
              <IdentityRow label="IP" value={device.ip || '未配置'} />
              <IdentityRow label="MAC" value={device.mac || '—'} />
              <IdentityRow label="BDF" value={device.bdf || '—'} />
            </>
          ) : isIbSwitch ? (
            <>
              <IdentityRow label="介质" value="InfiniBand" />
              <IdentityRow label="LID" value={ibLidText('未分配（运行 SM 后分配）')} />
              <IdentityRow label="GUID" value={device.guid || '—'} />
              <IdentityRow label="端口数" value={String(device.portCount)} />
              <IdentityRow label="LFT 状态" value={metric.lftReady ? '已就绪' : '未下发（运行 SM）'} />
            </>
          ) : isEthSwitch ? (
            <>
              <IdentityRow label="介质" value="以太网 / RoCE" />
              <IdentityRow label="IP" value={device.ip || '—'} />
              <IdentityRow label="MAC" value={device.mac || '—'} />
              <IdentityRow label="端口数" value={String(device.portCount)} />
            </>
          ) : (
            <>
              {device.ip && <IdentityRow label="IP" value={device.ip} />}
              {device.mac && <IdentityRow label="MAC" value={device.mac} />}
              {device.bdf && <IdentityRow label="BDF" value={device.bdf} />}
              {device.portCount > 0 && <IdentityRow label="端口数" value={String(device.portCount)} />}
            </>
          )}
        </div>
        <div className="fl-tag-row">
          {device.sharpCapable && <span className="fl-tag fl-tag--violet">SHARP</span>}
          {device.nicRole === 'supernic' && <span className="fl-tag fl-tag--cyan">SuperNIC</span>}
          {device.nicRole === 'dpu' && <span className="fl-tag fl-tag--blue">DPU</span>}
          {device.kind === 'nic' && device.nicRole === 'hca' && <span className="fl-tag">{isIbNic ? 'HCA' : 'NIC'}</span>}
          {device.atsCapable && <span className="fl-tag fl-tag--green">ATS</span>}
          {device.nvlinkGen > 0 && <span className="fl-tag fl-tag--green">NVLink Gen{device.nvlinkGen}</span>}
          <span className="fl-tag">PCIe Gen{device.pcieGen} x{device.pcieLanes}</span>
          {device.memoryGb > 0 && <span className="fl-tag">{device.memoryGb} GB {device.kind === 'cpu' ? 'DRAM' : 'HBM/DRAM'}</span>}
        </div>
      </FoldCard>

      {detail.notes.length > 0 && (
        <section className="fl-notes-card">
          <div className="fl-mini-label">引擎智能诊断备注</div>
          {detail.notes.map((n, i) => <div key={i} className="fl-note-item"><Wrench size={12} /> <span>{n}</span></div>)}
        </section>
      )}

      <FoldCard title={`端口与连接 (${detail.portLinks.length})`} subtitle="点击任意链路在下方/右侧检查链路详情" defaultOpen>
        {detail.portLinks.length === 0 ? (
          <div className="fl-empty-inline">该设备当前没有任何物理连接。切到「搭建 → 连线」为它接线。</div>
        ) : (
          <div className="fl-port-list">
            {detail.portLinks.map((p) => (
              <button key={p.linkId} type="button" className="fl-port-row" onClick={() => inspectLink(p.linkId)} title={`点击检查链路 ${p.linkId}`}>
                <span className="fl-port-dot" style={{ background: MEDIUM_COLORS[p.medium], opacity: p.status === 'up' ? 1 : 0.35 }} />
                <span className="fl-port-main">
                  <strong>{p.peerLabel}</strong>
                  <small>{MEDIUM_LABELS[p.medium]} · {formatGbps(p.speedGbps, 'Gb/s')}</small>
                  <Meter ratio={p.utilPct / 100} tone={p.status === 'down' ? 'red' : p.utilPct > 90 ? 'amber' : 'cyan'} />
                </span>
                <span className={`fl-badge ${p.status === 'up' ? 'fl-badge--green' : p.status === 'flapping' ? 'fl-badge--amber' : 'fl-badge--red'}`}>{p.status}</span>
              </button>
            ))}
          </div>
        )}
      </FoldCard>

      {(detail.switchRows.length > 0 || isIbSwitch || device.kind === 'ethLeaf' || device.kind === 'ethSpine') && (
        <FoldCard title="转发表 / 路由表" subtitle={isIbSwitch ? 'LFT (IB) · 线性转发表' : 'ECMP 下一跳 · 路由表'} defaultOpen={detail.switchRows.length > 0}>
          {detail.switchRows.length === 0 ? (
            <div className="fl-stack-sm">
              <div className="fl-empty-inline">当前尚无转发表项。{fabric === 'ib' || isIbSwitch ? 'IB 交换机需要先运行 Subnet Manager 扫描下发 LID/LFT。' : '确认交换机已连接到端点或上联。'}</div>
              {isIbSwitch && <button type="button" className="fl-btn fl-btn--secondary fl-btn--block" onClick={controller.runSmSweep}>运行 SM 扫描下发 LFT</button>}
            </div>
          ) : (
            <div className="fl-table-scroll">
              <table className="fl-table fl-table--compact">
                <thead><tr><th>Key</th><th>下一跳</th><th>详情</th></tr></thead>
                <tbody>
                  {detail.switchRows.slice(0, 40).map((r, i) => (
                    <tr key={`${r.key}-${i}`} className={r.linkId ? 'is-clickable' : ''} onClick={() => r.linkId && inspectLink(r.linkId)}>
                      <td title={r.label}><code>{r.key}</code></td>
                      <td>{r.nextHop}</td>
                      <td className="fl-td-note" title={r.detail}>{r.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </FoldCard>
      )}

      {devQps.length > 0 && (
        <FoldCard title={`本设备 QP (${devQps.length})`} subtitle="QP 状态 · 类型 · 速率">
          <div className="fl-kv-list">
            {devQps.map((q) => <div key={q.id}><span>0x{q.qpNum.toString(16)} → 0x{q.destQpn.toString(16)}</span><strong>{q.qpType} · {q.state} · {formatNum(q.txGbps, 1)}G</strong></div>)}
          </div>
        </FoldCard>
      )}

      <section className="fl-card">
        <div className="fl-card-head"><strong>视角与快捷发包</strong><Focus size={14} /></div>
        <div className="fl-btn-row fl-btn-row--spaced">
          <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={() => controller.focusDevice(device.id)}><Crosshair size={13} /> 镜头聚焦</button>
          <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={() => device.hostId ? controller.setFocusHost(device.hostId) : controller.setFocusHost(null)}>
            <Box size={13} /> {device.hostId ? '进入机箱解剖' : '恢复全景视角'}
          </button>
        </div>
        <div className="fl-btn-row fl-btn-row--spaced">
          <button type="button" className="fl-btn fl-btn--ghost fl-flex-1" onClick={() => { setTrafficEndpoints({ srcId: device.id }); openLeft('traffic') }}>设为流量源</button>
          <button type="button" className="fl-btn fl-btn--ghost fl-flex-1" onClick={() => { setTrafficEndpoints({ dstId: device.id }); openLeft('traffic') }}>设为流量目的</button>
        </div>
        <label className="fl-field fl-mt-sm">
          <span>通信对端（选择后点击「固定为对端」）</span>
          <select value={effectivePeerDraft} onChange={(e) => setPeerDraft(e.target.value)}>
            {otherDevices.map((d) => <option key={d.id} value={d.id}>{d.label} · {DEVICE_KIND_SHORT[d.kind]}{d.hostId ? ` @${d.hostId}` : ''}</option>)}
          </select>
        </label>
        <div className="fl-btn-row fl-btn-row--spaced">
          <button
            type="button"
            className={`fl-btn fl-btn--tiny fl-flex-1 ${pinnedPeerId === effectivePeerDraft ? 'fl-btn--secondary is-active' : 'fl-btn--ghost'}`}
            onClick={() => { setPinnedPeerId(effectivePeerDraft); pushNotice(`已固定对端为 ${otherDevices.find((d) => d.id === effectivePeerDraft)?.label}`, 'info') }}
          ><Pin size={11} /> {pinnedPeerId === effectivePeerDraft ? '已固定对端' : '固定为对端'}</button>
        </div>
        {peerDevice && (
          <div className="fl-pair-banner">互发方向：<strong>{device.label}</strong> → <strong>{peerDevice.label}</strong></div>
        )}
        <div className="fl-btn-row fl-btn-row--spaced">
          <button
            type="button"
            className="fl-btn fl-btn--primary fl-flex-1"
            onClick={() => {
              const res = controller.startP2p({ srcId: device.id, dstId: peerId, opcode: 'RDMA_WRITE', continuous: true, label: `${device.label}→对端 Write` })
              setActionMsg(res.message)
            }}
          ><Send size={12} /> RDMA Write 压测</button>
          <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={() => { controller.sendPing(device.id, peerId); setActionMsg(`已向 ${peerDevice?.label} 发出 Ping 探测。`) }}><Radar size={12} /> 发 PING</button>
        </div>
        {actionMsg && <InlineNotice tone="info">{actionMsg}</InlineNotice>}
      </section>

      <section className="fl-fault-card">
        <div className="fl-fault-head"><ShieldAlert size={14} /><strong>故障注入实验室</strong></div>
        <p className="fl-note-text">真实复现 Fail-slow、误码、抖动与设备宕机对 PFC/ECN/集合通信的影响。</p>
        <div className="fl-btn-row fl-btn-row--spaced">
          <button
            type="button"
            className={`fl-btn fl-btn--tiny fl-flex-1 ${device.enabled ? 'fl-btn--danger-ghost' : 'fl-btn--secondary'}`}
            onClick={() => controller.injectFault({ deviceId: device.id }, device.enabled ? 'down' : 'recover')}
          ><Unplug size={11} /> {device.enabled ? '禁用该设备' : '恢复启用设备'}</button>
          <button
            type="button"
            className="fl-btn fl-btn--tiny fl-btn--danger-ghost fl-flex-1"
            onClick={() => {
              const targets = detail.portLinks.slice(0, 4)
              targets.forEach((p) => controller.injectFault({ linkId: p.linkId }, 'half'))
              pushNotice(`已对该设备 ${targets.length} 条连接注入 50% 降速 Fail-slow`, 'warn')
            }}
          >下联/上联降速 50%</button>
        </div>
        {detail.portLinks.length > 0 && (
          <>
            <label className="fl-field fl-mt-sm">
              <span>选择链路做精确故障注入</span>
              <select value={effectiveFaultLink} onChange={(e) => setFaultLinkId(e.target.value)}>
                {detail.portLinks.map((p) => <option key={p.linkId} value={p.linkId}>{p.peerLabel} · {MEDIUM_LABELS[p.medium]}</option>)}
              </select>
            </label>
            <div className="fl-fault-btn-grid">
              <button type="button" className="fl-btn fl-btn--danger-ghost fl-btn--tiny" onClick={() => effectiveFaultLink && controller.injectFault({ linkId: effectiveFaultLink }, 'down')}>拔线 Down</button>
              <button type="button" className="fl-btn fl-btn--danger-ghost fl-btn--tiny" onClick={() => effectiveFaultLink && controller.injectFault({ linkId: effectiveFaultLink }, 'half')}>降速 50%</button>
              <button type="button" className="fl-btn fl-btn--danger-ghost fl-btn--tiny" onClick={() => effectiveFaultLink && controller.injectFault({ linkId: effectiveFaultLink }, 'flap')}>抖动 Flap</button>
              <button type="button" className="fl-btn fl-btn--danger-ghost fl-btn--tiny" onClick={() => effectiveFaultLink && controller.injectFault({ linkId: effectiveFaultLink }, 'ber')}>高误码 BER</button>
              <button type="button" className="fl-btn fl-btn--secondary fl-btn--tiny fl-span-2" onClick={() => {
                detail.portLinks.forEach((p) => controller.injectFault({ linkId: p.linkId }, 'recover'))
                pushNotice('已恢复该设备全部连接链路', 'success')
              }}>恢复该链路 / 全部连接</button>
            </div>
          </>
        )}
      </section>
      <ConfirmButton label="删除此设备" confirmLabel="再次点击确认删除设备及所有连线" onConfirm={() => controller.removeDevice(device.id)} className="fl-btn fl-btn--danger-ghost fl-btn--block" />
    </div>
  )
}

function inlineRich(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return <code key={i}>{part.slice(1, -1)}</code>
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={i} className="fl-md-strong">{part.slice(2, -2)}</strong>
    }
    return <span key={i}>{part}</span>
  })
}

function ExplodeCard({ device }: { device: Device }) {
  const { controller, snapshot, openHandbook, setRightTab, setRightOpen } = useUi()
  const keys = explodeLayerKeysForDevice(device, snapshot.topology)
  const variantKey = variantKeyForDeviceModel(device, snapshot.topology)
  const isThisExploded = snapshot.explode.open && snapshot.explode.deviceId === device.id
  const selectedKey = isThisExploded ? snapshot.explode.partKey : null
  const selectedSpec = selectedKey ? getExplodedPartSpec(variantKey, selectedKey) : null
  const topDownKeys = [...keys].reverse()
  const inlineDetailRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!selectedKey) return
    setRightTab('inspect')
    setRightOpen(true)
    const timer = window.setTimeout(() => {
      inlineDetailRef.current?.scrollIntoView({ behavior: 'auto', block: 'nearest' })
    }, 20)
    return () => window.clearTimeout(timer)
  }, [selectedKey, isThisExploded, setRightTab, setRightOpen])

  return (
    <section className="fl-card fl-explode-toggle-card" data-testid="explode-card">
      <div className="fl-card-head"><strong>硬件爆炸拆解（Exploded View）</strong><Layers size={14} /></div>
      <button
        type="button"
        className={`fl-btn fl-btn--block ${isThisExploded ? 'fl-btn--primary' : 'fl-btn--secondary'}`}
        onClick={() => controller.toggleExplode(device.id)}
        aria-pressed={isThisExploded}
      >
        <Layers size={13} /> {isThisExploded ? '合拢还原此硬件（X）' : '爆炸拆解此硬件（X）'}
      </button>

      {!isThisExploded ? (
        <>
          <p className="fl-explode-hint">
            将这块硬件拆成 <strong>{keys.length}</strong> 个可独立点选的物理层，拆开后直接点零件看内部原理。
          </p>
          <p className="fl-explode-hint" style={{ opacity: 0.85 }}>
            {keys.map((k) => getExplodedPartSpec(variantKey, k).name.split(/[（(]/)[0]).join(' → ')}
          </p>
        </>
      ) : (
        <>
          <div className="fl-explode-slider-row">
            <span style={{ fontSize: 11, color: '#8ea9cf' }}>展开度</span>
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={snapshot.explode.amount}
              aria-label="爆炸拆解展开度"
              onChange={(e) => controller.setExplodeAmount(Number(e.target.value))}
            />
            <span className="fl-explode-slider-val">{Math.round(snapshot.explode.amount * 100)}%</span>
          </div>

          {selectedSpec ? (
            <div className="fl-explode-hint" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span>当前选中「{selectedSpec.name.split(/[（(]/)[0]}」，说明已展开在下方对应列表项下。</span>
              <button type="button" className="fl-btn fl-btn--tiny fl-btn--ghost" onClick={() => controller.selectExplodePart(null)}>取消单选</button>
            </div>
          ) : (
            <p className="fl-explode-hint">点击下方任意部件层（或直接点 3D 中浮起的零件），详细解释会就地展开在该项正下方。</p>
          )}

          <div className="fl-mini-label" style={{ marginTop: 8 }}>分层部件列表（从上到下 · 点击切换单层高亮与就地详情）</div>
          <div className="fl-part-list" role="listbox" aria-label="爆炸拆解部件列表" style={{ maxHeight: 'none', overflowY: 'visible' }}>
            {topDownKeys.map((k, idx) => {
              const levelNum = keys.length - idx
              const spec = getExplodedPartSpec(variantKey, k)
              const active = selectedKey === k
              return (
                <div key={k} style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                  <button
                    type="button"
                    className={`fl-part-row ${active ? 'is-active' : ''}`}
                    onClick={() => {
                      setRightTab('inspect')
                      setRightOpen(true)
                      controller.selectExplodePart(active ? null : k)
                    }}
                    aria-pressed={active}
                    title={`查看部件：${spec.name}`}
                    style={active ? { borderColor: spec.accent, boxShadow: `0 0 0 1px ${spec.accent}44`, background: 'rgba(56,242,208,.14)' } : undefined}
                  >
                    <span className="fl-part-row__idx">L{levelNum}</span>
                    <span className="fl-part-row__dot" style={{ background: spec.accent }} />
                    <span className="fl-part-row__main">
                      <strong>{spec.name}</strong>
                      <small>{inlineRich(spec.summary)}</small>
                    </span>
                    <ChevronRight size={12} style={{ flexShrink: 0, transform: active ? 'rotate(90deg)' : undefined, transition: 'transform .14s' }} />
                  </button>
                  {active && (
                    <div
                      ref={inlineDetailRef}
                      className="fl-part-detail"
                      data-testid="part-detail"
                      style={{
                        marginTop: 0,
                        marginBottom: 2,
                        padding: 8,
                        borderRadius: 6,
                        fontSize: 11.5,
                        border: `1px solid ${spec.accent}66`,
                        background: 'rgba(9, 20, 35, 0.96)',
                      }}
                    >
                      <div className="fl-part-detail__kicker" style={{ marginBottom: 3 }}>
                        <span>{spec.en}</span>
                        <span style={{ color: spec.accent, fontFamily: 'var(--fl-mono)' }}>L{levelNum}</span>
                      </div>
                      <div className="fl-part-detail__title" style={{ fontSize: 12.5, marginBottom: 5, borderLeft: `3px solid ${spec.accent}`, paddingLeft: 7 }}>{spec.name}</div>
                      <div className="fl-part-detail__sum" style={{ fontSize: 11.5, lineHeight: 1.55, marginBottom: 5 }}>{inlineRich(spec.summary)}</div>
                      <div className="fl-part-detail__body" style={{ fontSize: 11.5, lineHeight: 1.65, marginBottom: 6 }}>{inlineRich(spec.detail)}</div>
                      <div className="fl-part-detail__tip" style={{ fontSize: 11, lineHeight: 1.55, marginBottom: 8, padding: '5px 7px' }}>
                        <strong>动手实验提示：</strong>{inlineRich(spec.tip)}
                      </div>
                      <button
                        type="button"
                        className="fl-btn fl-btn--secondary fl-btn--block"
                        onClick={() => openHandbook(spec.sectionId, spec.keyword)}
                      >
                        <BookOpen size={12} /> 百科查看原理 / 定位「{spec.keyword}」
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </>
      )}
    </section>
  )
}

function LinkInspector() {
  const { controller, snapshot, inspectDevice, openHandbook } = useUi()
  const detail = snapshot.linkDetail!
  const { link, metric } = detail
  const effGbps = link.speedGbps * link.health
  const [msg, setMsg] = useState<string | null>(null)

  return (
    <div className="fl-stack">
      <section className="fl-card">
        <div className="fl-inspector-top">
          <span className="fl-badge" style={{ borderColor: MEDIUM_COLORS[link.medium], color: MEDIUM_COLORS[link.medium] }}>{MEDIUM_LABELS[link.medium]}</span>
          <span className={`fl-badge ${link.status === 'up' ? 'fl-badge--green' : link.status === 'flapping' ? 'fl-badge--amber' : 'fl-badge--red'}`}>{link.status.toUpperCase()}</span>
          <span className="fl-badge fl-badge--muted">{LAYER_LABELS[link.layer] || link.layer}</span>
        </div>
        <h3 className="fl-inspector-title">{detail.labelA} <span className="fl-dim">↔</span> {detail.labelB}</h3>
        <div className="fl-role-text">{link.label || link.id} · Tier {link.tier}</div>

        <div className="fl-link-speed-hero">
          <span>当前单向有效速率</span>
          <strong>{formatGbps(effGbps, 'Gb/s')} <small>= {formatGbps(effGbps, 'GB/s')}</small></strong>
          <small>标称 {formatGbps(link.speedGbps, 'Gb/s')} × health {(link.health * 100).toFixed(0)}%</small>
        </div>
        {(link.health < 0.99 || link.status !== 'up' || link.ber > 1e-6) && (
          <button type="button" className="fl-btn fl-btn--primary fl-btn--block fl-mt-sm" style={{ marginTop: 8, marginBottom: 8, fontWeight: 700 }}
            onClick={() => { controller.injectFault({ linkId: link.id }, 'recover'); setMsg(`已执行 recover：${link.label || link.id} 恢复健康（health 100%、BER 正常）。`) }}>
            立即恢复健康（更换光模块 / 恢复 100% 速率）
          </button>
        )}
        <label className="fl-field" style={{ marginTop: 8 }}>
          <span>修改标称链路速率 (Gb/s) · 即时生效</span>
          <input type="number" min={1} step={50} value={link.speedGbps} onChange={(e) => { const v = Number(e.target.value); if (v > 0) controller.updateLinkSpeed(link.id, v) }} />
        </label>
        <div className="fl-chip-wrap fl-chip-wrap--tight" style={{ marginTop: 5, marginBottom: 6 }}>
          {[100, 200, 400, 800].map((s) => (
            <button key={s} type="button" className={`fl-chip ${link.speedGbps === s ? 'is-active' : ''}`} onClick={() => controller.updateLinkSpeed(link.id, s)}>{s}G</button>
          ))}
        </div>
        <div className="fl-kv-list">
          <div><span>lanes / 代次</span><strong>{link.lanes}{link.pcieGen ? ` · PCIe Gen${link.pcieGen}` : ''}{link.nvlinkGen ? ` · NVLink Gen${link.nvlinkGen}` : ''}</strong></div>
          <div><span>MPS / MTU</span><strong>{link.mpsBytes} B / {link.mtuBytes} B</strong></div>
          <div><span>BER / 优先级</span><strong>{link.ber.toExponential(1)} / {link.medium === 'ib' ? `VL ${link.vl}` : `Prio ${link.priority}`}</strong></div>
        </div>
        <button
          type="button"
          className="fl-btn fl-btn--ghost fl-btn--block fl-mt-sm"
          onClick={() => openHandbook('hw-cables')}
          title="在百科硬件图鉴中查看线缆、DAC/AOC 与光模块介质详解"
        >
          <BookOpen size={12} /> 链路介质百科（线缆 / 光模块）
        </button>
      </section>

      <section className="fl-card">
        <div className="fl-card-head"><strong>双向全双工通道</strong><ArrowLeftRight size={14} /></div>
        <div className="fl-duplex-grid">
          {([
            { title: `${detail.labelA} → ${detail.labelB}`, util: metric.abUtil, queue: metric.abQueueMb, paused: metric.abPaused, prios: metric.pausedPrioritiesAb, credits: metric.abCreditsPct },
            { title: `${detail.labelB} → ${detail.labelA}`, util: metric.baUtil, queue: metric.baQueueMb, paused: metric.baPaused, prios: metric.pausedPrioritiesBa, credits: metric.baCreditsPct },
          ]).map((dir) => (
            <div key={dir.title} className="fl-dir-card">
              <div className="fl-dir-title" title={dir.title}>{dir.title}</div>
              <div className="fl-dir-big">{formatNum(dir.util * 100, 0)}%</div>
              <Meter ratio={dir.util} tone={dir.paused ? 'red' : dir.util > 0.9 ? 'amber' : 'cyan'} />
              <div className="fl-dir-rows">
                <div><span>队列</span><b>{formatNum(dir.queue, 2)} MB</b></div>
                <div><span>ECN 标记</span><b>{formatNum(metric.ecnPct, 1)}%</b></div>
                {link.medium === 'ib' && <div><span>信用剩余</span><b>{formatNum(dir.credits, 0)}%</b></div>}
              </div>
              {dir.paused && <div className="fl-pause-badge">PFC PAUSED {dir.prios.length ? `[${dir.prios.join(',')}]` : ''}</div>}
            </div>
          ))}
        </div>
        <div className="fl-kv-list fl-mt-sm">
          <div><span>链路总吞吐</span><strong>{formatGbps(metric.throughputGbps, 'Gb/s')}</strong></div>
          <div><span>PFC / CNP / 丢包速率</span><strong>{formatNum(metric.pfcPerSimSec, 1)} / {formatNum(metric.cnpPerSimSec, 1)} / {formatNum(metric.dropPerSimSec, 1)} s⁻¹</strong></div>
          <div><span>重传占比</span><strong className={metric.retransPct > 5 ? 'fl-text-red' : ''}>{formatNum(metric.retransPct, 2)}%</strong></div>
        </div>
      </section>

      {detail.pcieEstimate && (
        <section className="fl-card fl-pcie-card">
          <div className="fl-card-head"><strong>PCIe 理论带宽拆解</strong><Cable size={14} /></div>
          <div className="fl-kv-list">
            <div><span>Raw 原始信号</span><strong>{formatNum(detail.pcieEstimate.rawGBs, 2)} GB/s</strong></div>
            <div><span>编码后线侧</span><strong>{formatNum(detail.pcieEstimate.codedGBs, 2)} GB/s</strong></div>
            <div><span>组包理论载荷上界</span><strong>{formatNum(detail.pcieEstimate.payloadIdealGBs, 2)} GB/s</strong></div>
            <div><span>实际估算单向</span><strong className="fl-text-cyan">{formatNum(detail.pcieEstimate.realisticEstimateGBs, 2)} GB/s</strong></div>
          </div>
          <p className="fl-science-note">{detail.pcieEstimate.formulaNote}</p>
          <p className="fl-note-text">注意：以上为单向载荷估算。标称 x16 双向带宽 ≠ 单方向可持续 DMA 带宽；MPS 越小，TLP 头部摊销越重。</p>
        </section>
      )}

      {detail.notes.length > 0 && (
        <section className="fl-notes-card">
          <div className="fl-mini-label">链路诊断备注</div>
          {detail.notes.map((n, i) => <div key={i} className="fl-note-item"><Activity size={12} /> <span>{n}</span></div>)}
        </section>
      )}

      <section className="fl-fault-card">
        <div className="fl-fault-head"><Flame size={14} /><strong>链路健康度与故障注入</strong></div>
        <div className="fl-fault-btn-grid fl-fault-btn-grid--5">
          <button type="button" className="fl-btn fl-btn--secondary fl-btn--tiny" onClick={() => controller.injectFault({ linkId: link.id }, 'recover')} title="恢复正常 100% 速率">100% 正常</button>
          <button type="button" className="fl-btn fl-btn--danger-ghost fl-btn--tiny" onClick={() => controller.injectFault({ linkId: link.id }, 'half')} title="Fail-slow：有效带宽降至 50%">50% Fail-slow</button>
          <button type="button" className="fl-btn fl-btn--danger-ghost fl-btn--tiny" onClick={() => controller.injectFault({ linkId: link.id }, 'ber')} title="注入高误码率，触发重传/FEC 开销">误码劣化</button>
          <button type="button" className="fl-btn fl-btn--danger-ghost fl-btn--tiny" onClick={() => controller.injectFault({ linkId: link.id }, 'flap')} title="链路反复 Up/Down 抖动">抖动 Flap</button>
          <button type="button" className="fl-btn fl-btn--danger fl-btn--tiny" onClick={() => controller.injectFault({ linkId: link.id }, 'down')} title="链路物理断开 Down">链路断开</button>
        </div>
        <div className="fl-btn-row fl-btn-row--spaced fl-mt-sm">
          <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={() => controller.focusLink(link.id)}><Crosshair size={13} /> 聚焦此链路</button>
          <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={() => { controller.sendPing(link.a, link.b); setMsg(`已沿链路两端发起 PING：${detail.labelA} ↔ ${detail.labelB}，结果见事件流。`) }}><Radar size={13} /> 测试连通 Ping</button>
        </div>
        <div className="fl-btn-row fl-btn-row--spaced">
          <button type="button" className="fl-btn fl-btn--ghost fl-flex-1" onClick={() => inspectDevice(link.a)}>查看端 A</button>
          <button type="button" className="fl-btn fl-btn--ghost fl-flex-1" onClick={() => inspectDevice(link.b)}>查看端 B</button>
        </div>
        {msg && <InlineNotice tone="info">{msg}</InlineNotice>}
      </section>

      <ConfirmButton label="删除此链路" confirmLabel="再次点击确认删除链路" onConfirm={() => controller.removeLink(link.id)} className="fl-btn fl-btn--danger-ghost fl-btn--block" />
    </div>
  )
}

function InspectorEmpty() {
  const { controller, snapshot, inspectDevice, inspectLink } = useUi()
  const firstGpu = snapshot.topology.devices.find((d) => d.kind === 'gpu')
  const firstLeaf = snapshot.topology.devices.find((d) => d.kind === 'ibLeaf' || d.kind === 'ethLeaf')
  const fabricLink = snapshot.links.find((l) => l.a && l.b && (l.medium === 'ib' || l.medium === 'eth'))
  const hotspots = [...snapshot.links].sort((a, b) => (b.queueMb * 2 + b.utilPct) - (a.queueMb * 2 + a.utilPct)).slice(0, 5)

  return (
    <div className="fl-stack">
      <section className="fl-card fl-empty-inspector">
        <div className="fl-empty-icon"><Layers size={24} /></div>
        <strong>点击 3D 中的对象开始解剖</strong>
        <p className="fl-note-text">单击设备、线缆或飞行数据块查看实时指标；滚轮缩放、左键旋转、右键平移，F 聚焦选中对象。</p>
        <div className="fl-quick-select-grid">
          <button type="button" className="fl-quick-select" onClick={() => { if (firstGpu) { controller.selectDevice(firstGpu.id); controller.focusDevice(firstGpu.id) } }} title={firstGpu ? `选中并聚焦 ${firstGpu.label}` : '当前拓扑没有 GPU'}>
            <Cpu size={15} /><span>选一块 GPU</span><small>{firstGpu?.label || '无 GPU'}</small>
          </button>
          <button type="button" className="fl-quick-select" onClick={() => { if (firstLeaf) controller.selectDevice(firstLeaf.id) }} title={firstLeaf ? `选中 ${firstLeaf.label}` : '当前拓扑没有叶交换机'}>
            <Network size={15} /><span>选一台 Leaf</span><small>{firstLeaf?.label || '无 Leaf'}</small>
          </button>
          <button type="button" className="fl-quick-select" onClick={() => { if (fabricLink) inspectLink(fabricLink.id) }} title="选中一条网络 Fabric 链路">
            <Link2 size={15} /><span>选上联链路</span><small>{fabricLink ? MEDIUM_LABELS[fabricLink.medium] : '无链路'}</small>
          </button>
          <button type="button" className="fl-quick-select" onClick={() => {
            if (snapshot.qps[0]) inspectDevice(snapshot.qps[0].deviceId)
          }} title="查看 QP 列表并定位第一个 QP 所在网卡">
            <Radio size={15} /><span>查看 QP</span><small>{snapshot.qps.length} 个 QP</small>
          </button>
        </div>
      </section>

      {snapshot.qps.length > 0 && (
        <FoldCard title={`QP 队列对速览 (${snapshot.qps.length})`} subtitle="点击行定位所属 HCA/NIC" defaultOpen>
          <div className="fl-qp-mini-list">
            {snapshot.qps.slice(0, 10).map((q) => (
              <button key={q.id} type="button" className="fl-qp-mini-row" onClick={() => inspectDevice(q.deviceId)}>
                <code>0x{q.qpNum.toString(16)}</code>
                <span>{q.qpType}</span>
                <b className={`qp-state qp-state--${q.state.toLowerCase()}`}>{q.state}</b>
                <span>{formatGbps(q.txGbps, 'Gb/s')}</span>
              </button>
            ))}
          </div>
        </FoldCard>
      )}

      <section className="fl-card">
        <div className="fl-card-head"><strong>链路负载 Top 5 热点</strong><Activity size={13} /></div>
        {hotspots.length === 0 ? (
          <div className="fl-empty-inline">暂无链路。可在「搭建」页载入预设或一键生成骨干。</div>
        ) : (
          <div className="fl-hotspot-list">
            {hotspots.map((l, i) => (
              <button key={l.id} type="button" className="fl-hotspot-row" onClick={() => inspectLink(l.id)} title={`点击查看链路 ${l.labelA} ↔ ${l.labelB}`}>
                <span className="fl-rank-num">#{i + 1}</span>
                <span className="fl-hotspot-main">
                  <strong>{l.labelA} ↔ {l.labelB}</strong>
                  <small>{MEDIUM_LABELS[l.medium]} · 队列 {formatNum(l.queueMb, 1)} MB</small>
                  <Meter ratio={l.utilPct / 100} tone={l.pausedPriorities.length ? 'red' : l.utilPct > 85 ? 'amber' : 'cyan'} />
                </span>
                <b className={l.utilPct > 95 ? 'fl-text-amber' : ''}>{Math.round(l.utilPct)}%</b>
              </button>
            ))}
          </div>
        )}
      </section>
      <div className="fl-inspector-tip"><Crosshair size={12} /><span>提示：点中任何飞行中的发光数据块，会自动跳到「协议栈」做逐字节解剖。</span></div>
    </div>
  )
}
