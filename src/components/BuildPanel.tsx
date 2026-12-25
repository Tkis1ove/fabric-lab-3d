import { useEffect, useRef, useState } from 'react'
import {
  Box,
  Cpu,
  Crosshair,
  Download,
  EthernetPort,
  Eye,
  Focus,
  FolderDown,
  FolderUp,
  Gpu,
  HardDrive,
  Link2,
  Maximize2,
  MousePointerClick,
  Move,
  Network,
  Redo2,
  Route,
  Save,
  Server,
  Shield,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import type { DeviceKind, InteractionMode, LinkMedium, TopologyPattern } from '@/game/model'
import { DEVICE_KIND_LABELS, formatGbps, pcieRawGbpsPerLane } from './format'
import { useUi } from './uiContext'
import { ConfirmButton, FoldCard, InlineNotice, Meter } from './uiPrimitives'

type LucideIcon = typeof Cpu

const DEVICE_ICONS: Record<DeviceKind, LucideIcon> = {
  gpu: Gpu,
  cpu: Cpu,
  pcieSwitch: Network,
  nvSwitch: Box,
  nic: EthernetPort,
  storage: HardDrive,
  ibLeaf: Network,
  ibSpine: Route,
  ethLeaf: Network,
  ethSpine: Route,
  sm: Shield,
}

const PALETTE: { kind: DeviceKind; sub: string; internal: boolean }[] = [
  { kind: 'gpu', sub: 'NVLink / PCIe 端点', internal: true },
  { kind: 'cpu', sub: 'Root Complex', internal: true },
  { kind: 'pcieSwitch', sub: '机内 PCIe 交换', internal: true },
  { kind: 'nvSwitch', sub: 'NVLink Fabric', internal: true },
  { kind: 'nic', sub: 'HCA / SuperNIC', internal: true },
  { kind: 'storage', sub: 'NVMe 存储端点', internal: true },
  { kind: 'ibLeaf', sub: 'InfiniBand 接入', internal: false },
  { kind: 'ibSpine', sub: 'InfiniBand 核心', internal: false },
  { kind: 'ethLeaf', sub: '以太网 ToR', internal: false },
  { kind: 'ethSpine', sub: '以太网汇聚', internal: false },
  { kind: 'sm', sub: 'opensm 管理节点', internal: false },
]

const PATTERNS: { value: TopologyPattern; label: string; hint: string }[] = [
  { value: 'clos', label: '标准 Clos / Fat-tree', hint: '经典多级 Leaf-Spine Clos 交换层' },
  { value: 'rail-clos', label: '轨道优化 Rail-Clos', hint: '同号 GPU Rail 优先同轨汇聚，跨轨流量走 Spine' },
  { value: 'rail-only', label: '纯轨道 Rail-only', hint: '无跨轨 Spine，同轨直连平面，跨轨依赖机内/NVLink' },
  { value: 'fat-tree-3', label: '三层胖树 Fat-tree-3', hint: 'Core-Aggregation-Edge 三层胖树结构' },
  { value: 'dragonfly', label: 'Dragonfly 分组', hint: '组内高带宽全连、组间稀疏全局链路的低直径拓扑' },
  { value: 'torus-2d', label: '二维 Torus', hint: '二维环绕网格直连，节省全局光模块但直径较大' },
  { value: 'back-to-back', label: '双机/多机直连', hint: '服务器网卡点对点直连，不经外部交换层' },
]

export default function BuildPanel() {
  const { controller, snapshot, inspectLink, inspectDevice, pushNotice } = useUi()
  const { selection, topology } = snapshot
  const [speedGbps, setSpeedGbps] = useState(400)
  const [lanes, setLanes] = useState(16)
  const [pcieGen, setPcieGen] = useState<4 | 5 | 6 | 7>(5)
  const [targetHost, setTargetHost] = useState('__auto__')
  const [pattern, setPattern] = useState<TopologyPattern>('rail-clos')
  const [oversub, setOversub] = useState(2)
  const [fabricSpeed, setFabricSpeed] = useState(400)
  const [leafRadix, setLeafRadix] = useState('')
  const [fabricMsg, setFabricMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [showAllIssues, setShowAllIssues] = useState(false)
  const [slotName, setSlotName] = useState(snapshot.topologyName)
  const [jsonDraft, setJsonDraft] = useState('')
  const [ioMsg, setIoMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const exportTimerRef = useRef<number | null>(null)

  useEffect(() => {
    setSlotName(snapshot.topologyName)
  }, [snapshot.topology.id, snapshot.topologyName])

  useEffect(() => () => {
    if (exportTimerRef.current !== null) window.clearTimeout(exportTimerRef.current)
  }, [])

  const modeTips: Record<InteractionMode, string> = {
    inspect: '单击 3D 中的设备、链路或飞行数据块进行查看；F 聚焦选中对象。',
    connect: '依次点击设备 A 和设备 B；支持自动识别 PCIe / NVLink / IB / ETH。Esc 取消本次连线。',
    move: '按住 3D 中的设备拖动到新位置；也可用工具栏「自动重排」整理布局。',
    delete: '点击设备或链路立即从拓扑中删除（可点击「撤销」恢复）。',
  }

  const mediumValue: LinkMedium | 'auto' = selection.pendingLinkMedium

  const setSpecSpeed = (v: number) => {
    if (!Number.isFinite(v) || v <= 0) return
    setSpeedGbps(v)
    controller.setLinkSpec({ speedGbps: v })
  }

  const setSpecGen = (gen: 4 | 5 | 6 | 7) => {
    const raw = pcieRawGbpsPerLane(gen) * lanes
    setPcieGen(gen)
    // PCIe Gen chips apply ONLY to PCIe links — never overwrite network link speed templates with PCIe GT/s values
    controller.setLinkSpec({ pcieGen: gen })
    controller.clearLinkSpeedOverride()
    if (mediumValue === 'pcie') setSpeedGbps(raw)
  }

  const setSpecLanes = (nextLanes: number) => {
    const raw = pcieRawGbpsPerLane(pcieGen) * nextLanes
    setLanes(nextLanes)
    controller.setLinkSpec({ lanes: nextLanes })
    controller.clearLinkSpeedOverride()
    if (mediumValue === 'pcie') setSpeedGbps(raw)
  }

  const addPaletteDevice = (kind: DeviceKind, internal: boolean) => {
    const hostId = internal
      ? targetHost === '__auto__' ? undefined : targetHost === '__new__' ? null : targetHost
      : null
    const id = controller.addDevice(kind, { hostId, fabric: topology.policy.fabric })
    if (id) controller.selectDevice(id)
    pushNotice(`已添加 ${DEVICE_KIND_LABELS[kind]}，已放入拓扑并选中`, 'success')
  }

  const selectedDevice = selection.deviceId ? topology.devices.find((d) => d.id === selection.deviceId) : undefined
  const selectedLink = selection.linkId ? topology.links.find((l) => l.id === selection.linkId) : undefined
  const firstHost = topology.hosts[0]
  const summary = snapshot.topologySummary
  const issues = showAllIssues ? snapshot.topologyIssues : snapshot.topologyIssues.slice(0, 4)

  const exportJson = () => {
    const text = controller.exportTopologyJson()
    try {
      const blob = new Blob([text], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `fabric-lab-${Date.now()}.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      exportTimerRef.current = window.setTimeout(() => {
        URL.revokeObjectURL(url)
        exportTimerRef.current = null
      }, 1500)
      setIoMsg({ ok: true, text: '已导出 JSON 文件到浏览器下载目录。' })
    } catch {
      setIoMsg({ ok: false, text: '浏览器阻止了文件下载，可改用「复制 JSON」。' })
    }
  }

  const copyJson = () => {
    const text = controller.exportTopologyJson()
    setJsonDraft(text)
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(
        () => setIoMsg({ ok: true, text: '拓扑 JSON 已复制到剪贴板。' }),
        () => setIoMsg({ ok: true, text: '已生成 JSON 到下方文本框（剪贴板权限受限，可手动全选复制）。' }),
      )
    } else {
      setIoMsg({ ok: true, text: '已生成 JSON 到下方文本框，请手动复制保存。' })
    }
  }

  const doImport = (text: string) => {
    if (!text.trim()) {
      setIoMsg({ ok: false, text: '请先选择 JSON 文件或粘贴拓扑 JSON 文本。' })
      return
    }
    const res = controller.importTopologyJson(text)
    setIoMsg({ ok: res.ok, text: res.message })
  }

  return (
    <div className="fl-stack">
      <section className="fl-card">
        <div className="fl-card-head"><strong>编辑交互模式</strong><span className="fl-kbd-hint">Esc 取消连线</span></div>
        <div className="fl-mode-grid">
          {([
            { id: 'inspect', label: '观察', icon: Eye },
            { id: 'connect', label: '连线', icon: Link2 },
            { id: 'move', label: '移动', icon: Move },
            { id: 'delete', label: '删除', icon: Trash2 },
          ] as { id: InteractionMode; label: string; icon: LucideIcon }[]).map((m) => {
            const Icon = m.icon
            return (
              <button
                key={m.id}
                type="button"
                className={`fl-mode-btn ${selection.interactionMode === m.id ? 'is-active' : ''} ${m.id === 'delete' ? 'fl-mode-btn--danger' : ''}`}
                onClick={() => controller.setInteractionMode(m.id)}
              >
                <Icon size={14} /> {m.label}
              </button>
            )
          })}
        </div>
        <p className="fl-note-text">{modeTips[selection.interactionMode]}</p>
        {/* Pending connect source is shown in a fixed top-center HUD chip (see Home.tsx) so it never scrolls off-screen */}

        {selectedLink && (
          <div style={{ marginBottom: 8, padding: 8, borderRadius: 6, border: '1px solid rgba(56,189,248,0.38)', background: 'rgba(56,189,248,0.08)' }}>
            <label className="fl-field">
              <span>当前选中链路速率 (Gb/s) · 即时生效</span>
              <input type="number" min={1} step={50} value={selectedLink.speedGbps} onChange={(e) => { const v = Number(e.target.value); if (v > 0) controller.updateLinkSpeed(selectedLink.id, v) }} />
            </label>
            <div className="fl-chip-wrap fl-chip-wrap--tight" style={{ marginTop: 6 }}>
              {[100, 200, 400, 800].map((s) => (
                <button key={s} type="button" className={`fl-chip ${selectedLink.speedGbps === s ? 'is-active' : ''}`} onClick={() => controller.updateLinkSpeed(selectedLink.id, s)}>{s}G</button>
              ))}
            </div>
            <p className="fl-note-text" style={{ marginTop: 4 }}>上方修改的是这条已有链路本身；下方「新连线默认速率」只作用于之后新建的线。</p>
          </div>
        )}
        <div className="fl-form-grid fl-form-grid--2">
          <label className="fl-field">
            <span>连线介质识别</span>
            <select value={mediumValue} onChange={(e) => controller.setPendingLinkMedium(e.target.value as LinkMedium | 'auto')}>
              <option value="auto">auto · 自动识别</option>
              <option value="pcie">PCIe</option>
              <option value="nvlink">NVLink</option>
              <option value="smp">SMP 节点内</option>
              <option value="ib">InfiniBand</option>
              <option value="eth">Ethernet / RoCE</option>
            </select>
          </label>
          <label className="fl-field">
            <span>新连线默认速率 (Gb/s)</span>
            <input type="number" min={1} step={50} value={speedGbps} onChange={(e) => setSpecSpeed(Number(e.target.value))} />
          </label>
        </div>
        <div className="fl-chip-wrap fl-chip-wrap--tight">
          {[200, 400, 800].map((s) => (
            <button key={s} type="button" className={`fl-chip ${speedGbps === s ? 'is-active' : ''}`} onClick={() => setSpecSpeed(s)}>{s}G</button>
          ))}
          <span className="fl-inline-sep" />
          {([4, 5, 6, 7] as const).map((g) => (
            <button key={g} type="button" className={`fl-chip ${pcieGen === g ? 'is-active' : ''}`} onClick={() => setSpecGen(g)} title={`PCIe Gen${g} 原始信令速率`}>Gen{g}</button>
          ))}
        </div>
        <div className="fl-field-inline">
          <span>PCIe lanes / 链路宽度</span>
          <div className="fl-chip-wrap fl-chip-wrap--tight">
            {[8, 16].map((l) => (
              <button key={l} type="button" className={`fl-chip ${lanes === l ? 'is-active' : ''}`} onClick={() => setSpecLanes(l)}>x{l}</button>
            ))}
          </div>
        </div>
      </section>

      <FoldCard title="设备调色板" subtitle="点击立即添加到拓扑 · 切「移动」模式可拖动位置" defaultOpen>
        <label className="fl-field fl-field--mb">
          <span>目标机箱（机内组件归属）</span>
          <select value={targetHost} onChange={(e) => setTargetHost(e.target.value)}>
            <option value="__auto__">自动挂到当前选中机箱 / 首台机箱</option>
            <option value="__new__">新建服务器机箱（自动创建新 Server）</option>
            {topology.hosts.map((h) => <option key={h.id} value={h.id}>{h.label} · {h.model}</option>)}
          </select>
        </label>
        <div className="fl-palette-grid">
          {PALETTE.map((item) => {
            const Icon = DEVICE_ICONS[item.kind]
            return (
              <button
                key={item.kind}
                type="button"
                className="fl-palette-card"
                onClick={() => addPaletteDevice(item.kind, item.internal)}
                title={`添加 ${DEVICE_KIND_LABELS[item.kind]}（${item.sub}）到拓扑`}
              >
                <Icon size={17} />
                <span className="fl-palette-text"><strong>{DEVICE_KIND_LABELS[item.kind]}</strong><small>{item.sub}</small></span>
              </button>
            )
          })}
        </div>
      </FoldCard>

      {(selectedDevice || selectedLink) && (
        <section className="fl-card fl-selection-quick">
          <div className="fl-card-head"><strong>当前选中快捷编辑</strong><MousePointerClick size={14} /></div>
          {selectedDevice && (
            <div className="fl-stack-sm">
              <div className="fl-sel-title">{selectedDevice.label} <span className="fl-badge fl-badge--blue">{DEVICE_KIND_LABELS[selectedDevice.kind]}</span></div>
              <div className="fl-mono-line">id={selectedDevice.id} · host={selectedDevice.hostId || '外部'}</div>
              <div className="fl-btn-row">
                <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={() => controller.focusDevice(selectedDevice.id)}><Focus size={13} /> 聚焦</button>
                {selectedDevice.hostId && (
                  <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={() => controller.setFocusHost(selectedDevice.hostId)} title="进入该服务器单机解剖视角">
                    <Box size={13} /> 单机解剖
                  </button>
                )}
              </div>
              <div className="fl-note-text">机内槽位与 hostId 绑定；跨机箱调整请在移动模式下重摆，并用连线重建外部链路。</div>
              <ConfirmButton label={<><Trash2 size={13} /> 删除设备</>} confirmLabel="确认删除该设备及相连链路？" onConfirm={() => controller.removeDevice(selectedDevice.id)} className="fl-btn fl-btn--danger fl-btn--block" />
            </div>
          )}
          {selectedLink && (
            <div className="fl-stack-sm">
              <div className="fl-sel-title">{selectedLink.label || `${selectedLink.a} ↔ ${selectedLink.b}`}</div>
              <div className="fl-mono-line">{selectedLink.medium} · {formatGbps(selectedLink.speedGbps, 'Gb/s')} · health {selectedLink.health}</div>
              <div className="fl-btn-row">
                <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={() => inspectLink(selectedLink.id)}>链路详情在右侧 →</button>
                <ConfirmButton label="删除链路" onConfirm={() => controller.removeLink(selectedLink.id)} />
              </div>
            </div>
          )}
        </section>
      )}

      <div data-backbone-builder="true"><FoldCard title="骨干拓扑一键构建" subtitle="保留机内硬件，替换外部交换层" defaultOpen>
        <label className="fl-field fl-field--mb">
          <span>交换骨干模式</span>
          <select value={pattern} onChange={(e) => setPattern(e.target.value as TopologyPattern)}>
            {PATTERNS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </label>
        <p className="fl-note-text">{PATTERNS.find((p) => p.value === pattern)?.hint}</p>
        <div className="fl-form-grid fl-form-grid--2">
          <label className="fl-field">
            <span>收敛比 (下行:上行)</span>
            <select value={oversub} onChange={(e) => setOversub(Number(e.target.value))}>
              <option value={1}>1 : 1 非阻塞</option>
              <option value={1.5}>1.5 : 1</option>
              <option value={2}>2 : 1 收敛</option>
              <option value={4}>4 : 1 高收敛</option>
            </select>
          </label>
          <label className="fl-field">
            <span>Fabric 链路速率</span>
            <select value={fabricSpeed} onChange={(e) => setFabricSpeed(Number(e.target.value))}>
              <option value={200}>200 Gb/s</option>
              <option value={400}>400 Gb/s</option>
              <option value={800}>800 Gb/s</option>
            </select>
          </label>
        </div>
        <label className="fl-field fl-field--mb">
          <span>Leaf 基数（留空自动推算）</span>
          <input type="number" min={2} max={512} placeholder="auto" value={leafRadix} onChange={(e) => setLeafRadix(e.target.value)} />
        </label>
        <button
          type="button"
          className="fl-btn fl-btn--secondary fl-btn--block fl-btn--accent-border"
          onClick={() => {
            const radix = Number(leafRadix)
            const res = controller.applyFabric(pattern, {
              oversubscription: oversub,
              speedGbps: fabricSpeed,
              ...(leafRadix.trim() && Number.isFinite(radix) && radix > 1 ? { leafRadix: radix } : {}),
            })
            setFabricMsg({ ok: res.ok, text: res.message })
          }}
        >
          <Sparkles size={14} /> 在当前服务器上生成 / 重建骨干
        </button>
        {fabricMsg && <InlineNotice tone={fabricMsg.ok ? 'success' : 'warn'}>{fabricMsg.text}</InlineNotice>}
      </FoldCard></div>

      <section className="fl-card">
        <div className="fl-card-head"><strong>拓扑整理与视角</strong></div>
        <div className="fl-tool-grid">
          <button type="button" className="fl-btn fl-btn--secondary" onClick={controller.undo} title="撤销上一次拓扑编辑"><Undo2 size={13} /> 撤销</button>
          <button type="button" className="fl-btn fl-btn--secondary" onClick={controller.redo} title="重做拓扑编辑"><Redo2 size={13} /> 重做</button>
          <button type="button" className="fl-btn fl-btn--secondary" onClick={controller.autoLayout} title="自动排列服务器与交换机的空间坐标"><Maximize2 size={13} /> 自动重排</button>
          <ConfirmButton label={<><Trash2 size={13} /> 清空画布</>} confirmLabel="确认清空全部拓扑？" onConfirm={controller.clearTopology} className="fl-btn fl-btn--danger-ghost" />
          <button
            type="button"
            className={`fl-btn fl-btn--secondary ${selection.focusHostId ? 'is-active' : ''}`}
            onClick={() => {
              if (selection.focusHostId) controller.setFocusHost(null)
              else if (firstHost) controller.setFocusHost(firstHost.id)
              else pushNotice('当前拓扑没有服务器机箱可解剖', 'warn')
            }}
            title="隐藏其他机箱，近距离观察单机内部 PCIe / NVLink 拓扑"
          >
            <Box size={13} /> {selection.focusHostId ? '退出解剖' : '单机解剖'}
          </button>
          <button type="button" className="fl-btn fl-btn--secondary" onClick={controller.focusOverview}><Crosshair size={13} /> 全景镜头</button>
          {selection.focusHostId && (
            <button type="button" className="fl-btn fl-btn--ghost fl-span-2" onClick={() => controller.setFocusHost(null)}>退出单机解剖（显示全部机箱）</button>
          )}
        </div>
      </section>

      <section className="fl-card">
        <div className="fl-card-head"><strong>拓扑体检摘要</strong><span className="fl-mono-dim">rev {snapshot.topologyVersion}</span></div>
        <div className="fl-stat-mini-grid">
          <div><span>GPU</span><strong>{summary.gpuCount}</strong></div>
          <div><span>服务器</span><strong>{summary.hostCount}</strong></div>
          <div><span>HCA/NIC</span><strong>{summary.nicCount}</strong></div>
          <div><span>交换机</span><strong>{summary.switchCount}</strong></div>
          <div><span>链路</span><strong>{summary.linkCount}<small> ({summary.fabricLinkCount}外)</small></strong></div>
          <div><span>成本积分</span><strong className={summary.issueCountError ? 'fl-text-amber' : ''}>{summary.costCredits}</strong></div>
        </div>
        <div className="fl-kv-list">
          <div><span>最差收敛比</span><strong>{summary.oversubscriptionLabel} ({formatNumSafe(summary.oversubscriptionWorst)}:1)</strong></div>
          <div><span>双向对分带宽估算</span><strong>{formatGbps(summary.bisectionEstimateGbps * 2, 'Gb/s')}</strong></div>
          <div><span>NVLink 域规模</span><strong>{summary.nvlinkDomains.length ? summary.nvlinkDomains.join(', ') : '无 NVLink 域'}</strong></div>
        </div>

        <div className="fl-issue-summary">
          <span className="fl-text-red">错误 {summary.issueCountError}</span>
          <span className="fl-text-amber">警告 {summary.issueCountWarn}</span>
          <span className="fl-mono-dim">共 {snapshot.topologyIssues.length} 项</span>
        </div>
        {issues.length === 0 ? (
          <InlineNotice tone="success">未发现拓扑结构问题，可以继续压测与验收。</InlineNotice>
        ) : (
          <div className="fl-issue-list">
            {issues.map((issue) => {
              const clickable = Boolean(issue.linkIds?.length || issue.deviceIds?.length)
              return (
                <div key={issue.id}>
                  <button
                    type="button"
                    className={`fl-issue-item fl-issue-item--${issue.severity}`}
                    disabled={false}
                    style={{ cursor: clickable ? 'pointer' : 'default', width: '100%' }}
                    onClick={() => {
                      if (issue.linkIds?.[0]) inspectLink(issue.linkIds[0])
                      else if (issue.deviceIds?.[0]) inspectDevice(issue.deviceIds[0])
                    }}
                    title={`${issue.code}${clickable ? ' · 点击定位相关设备/链路' : ''}`}
                  >
                    <span className="fl-issue-code">{issue.severity.toUpperCase()}</span>
                    <span>{issue.message}</span>
                  </button>
                  {issue.code === 'fabric-medium-mismatch' && (
                    <button type="button" className="fl-btn fl-btn--tiny fl-btn--primary fl-btn--block" style={{ marginTop: 4 }}
                      onClick={() => controller.fixAllFabricMismatches()}>
                      一键把不匹配的线缆与交换机统一为当前网络制式
                    </button>
                  )}
                  {issue.code === 'lid-unassigned' && (
                    <button type="button" className="fl-btn fl-btn--tiny fl-btn--secondary fl-btn--block" style={{ marginTop: 4 }}
                      onClick={controller.runSmSweep}>
                      立即运行 SM 扫描下发 LID（快捷键 U）
                    </button>
                  )}
                </div>
              )
            })}
            {snapshot.topologyIssues.length > 4 && (
              <button type="button" className="fl-link-btn" onClick={() => setShowAllIssues((v) => !v)}>
                {showAllIssues ? '收起问题列表' : `展开全部 ${snapshot.topologyIssues.length} 个问题`}
              </button>
            )}
          </div>
        )}
      </section>

      <FoldCard title="保存 / 导入 / 导出" subtitle={`${snapshot.savedSlots.length} 个本地存档`} defaultOpen={false}>
        <div className="fl-field-inline">
          <input type="text" aria-label="拓扑名称" value={slotName} onChange={(e) => setSlotName(e.target.value)} placeholder="拓扑名称" />
          <button type="button" className="fl-btn fl-btn--secondary" onClick={() => {
            const name = slotName.trim() || snapshot.topologyName
            controller.saveTopologySlot(name)
            setIoMsg({ ok: true, text: `已保存本地拓扑「${name}」。` })
          }}><Save size={13} /> 保存到本地</button>
        </div>
        {snapshot.savedSlots.length > 0 && (
          <div className="fl-slot-list">
            {snapshot.savedSlots.map((slot) => (
              <div key={slot.name} className="fl-slot-row">
                <div className="fl-slot-info">
                  <strong>{slot.name}</strong>
                  <small>{new Date(slot.savedAt).toLocaleTimeString()}</small>
                </div>
                <button type="button" className="fl-btn fl-btn--tiny fl-btn--secondary" onClick={() => controller.loadTopologySlot(slot.name)}><FolderDown size={12} /> 载入</button>
                <ConfirmButton label="删除" onConfirm={() => controller.deleteTopologySlot(slot.name)} className="fl-btn fl-btn--tiny fl-btn--danger-ghost" />
              </div>
            ))}
          </div>
        )}
        <div className="fl-btn-row fl-btn-row--spaced">
          <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={exportJson}><Download size={13} /> 导出 JSON</button>
          <button type="button" className="fl-btn fl-btn--ghost fl-flex-1" onClick={copyJson}>复制 JSON</button>
          <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={() => fileRef.current?.click()}><FolderUp size={13} /> 导入 JSON</button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) {
                void file.text().then(doImport).catch(() => setIoMsg({ ok: false, text: '文件读取失败，请确认是 UTF-8 JSON 文件。' }))
              }
              e.target.value = ''
            }}
          />
        </div>
        <details className="fl-story-details">
          <summary>粘贴 JSON 文本导入 / 查看当前 JSON</summary>
          <textarea rows={5} value={jsonDraft} onChange={(e) => setJsonDraft(e.target.value)} placeholder='粘贴 controller 导出的拓扑 JSON...' aria-label="拓扑 JSON 文本" />
          <div className="fl-btn-row fl-btn-row--spaced">
            <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={() => doImport(jsonDraft)}>导入文本框内容</button>
            <button type="button" className="fl-btn fl-btn--ghost" onClick={() => setJsonDraft(controller.exportTopologyJson())}>填入当前拓扑</button>
          </div>
        </details>
        {ioMsg && <InlineNotice tone={ioMsg.ok ? 'success' : 'warn'}>{ioMsg.text}</InlineNotice>}
      </FoldCard>
      <div className="fl-build-footer-hint"><Server size={12} /> <span>提示：外部交换机默认可用「骨干拓扑一键构建」自动成对布线。</span><Meter ratio={1} tone="cyan" /></div>
    </div>
  )
}

function formatNumSafe(v: number): string {
  return Number.isFinite(v) ? v.toFixed(2) : '—'
}
