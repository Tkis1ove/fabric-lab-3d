import { useMemo, useState } from 'react'
import { Activity, ChevronDown, ChevronUp, Eraser, ExternalLink, Terminal, X } from 'lucide-react'
import type { EventLogEntry } from '@/game/model'
import { TelemetryChart, type ChartSeries } from './charts'
import { formatGbs, formatNum } from './format'
import { useUi } from './uiContext'

const THROUGHPUT_SERIES: ChartSeries[] = [
  { key: 'goodput', label: '有效', color: '#38f2d0' },
  { key: 'busbw', label: 'busbw', color: '#a78bfa' },
]

const CONGESTION_SERIES: ChartSeries[] = [
  { key: 'queue', label: '队列MB', color: '#58a6ff' },
  { key: 'pfc', label: 'PFC/s', color: '#fb7185' },
  { key: 'ecn', label: 'ECN%', color: '#fbbf24' },
]

const EVENT_FILTERS: { value: string; label: string }[] = [
  { value: 'all', label: '全部事件' },
  { value: 'verbs', label: 'Verbs' },
  { value: 'qp', label: 'QP 状态' },
  { value: 'pfc', label: 'PFC' },
  { value: 'ecn', label: 'ECN / CC' },
  { value: 'ib', label: 'InfiniBand' },
  { value: 'nccl', label: 'NCCL' },
  { value: 'sm', label: 'SM' },
  { value: 'fault', label: '故障' },
  { value: 'network', label: '网络路由' },
  { value: 'pcie', label: 'PCIe' },
  { value: 'system', label: '系统' },
]

function eventCategoryMatches(e: EventLogEntry, filter: string): boolean {
  if (filter === 'all') return true
  if (filter === 'ecn') return e.category === 'ecn' || e.category === 'network'
  if (filter === 'qp') return e.category === 'qp' || e.category === 'verbs'
  return e.category === filter
}

export default function BottomDock() {
  const {
    controller, snapshot, dockCollapsed, setDockCollapsed, bandwidthUnit, setBandwidthUnit,
    terminalOpen, setTerminalOpen, inspectDevice, inspectLink,
  } = useUi()
  const [eventFilter, setEventFilter] = useState('all')
  const stats = snapshot.stats

  const filteredEvents = useMemo(() => {
    return [...snapshot.events]
      .sort((a, b) => b.id - a.id)
      .filter((e) => eventCategoryMatches(e, eventFilter))
      .slice(0, 6)
  }, [snapshot.events, eventFilter])

  const chartSamples = useMemo(() => {
    if (bandwidthUnit === 'GB/s') return snapshot.timeSeries
    return snapshot.timeSeries.map((s) => ({ ...s, goodput: s.goodput * 8, busbw: s.busbw * 8 }))
  }, [snapshot.timeSeries, bandwidthUnit])

  if (dockCollapsed) {
    return (
      <div className="fl-dock-strip">
        <button type="button" className="fl-dock-strip__expand" onClick={() => setDockCollapsed(false)} title="展开底部遥测与协议事件 Dock">
          <ChevronUp size={14} /> <strong>遥测与事件</strong>
        </button>
        <span className="fl-dock-strip__stat">Goodput <b>{formatGbs(stats.goodputGBs, bandwidthUnit)}</b></span>
        <span className="fl-dock-strip__stat">JFI <b>{formatNum(stats.jainFairness, 2)}</b></span>
        <span className="fl-dock-strip__stat">队列峰值 <b>{formatNum(stats.maxQueueMb, 1)} MB</b></span>
        <span className={`fl-dock-strip__stat ${stats.pfcPausePerSimSec > 1 ? 'is-danger' : ''}`}>PFC <b>{formatNum(stats.pfcPausePerSimSec, 1)}/s</b></span>
        <button type="button" className={`fl-dock-strip__btn ${terminalOpen ? 'is-active' : ''}`} onClick={() => setTerminalOpen(!terminalOpen)}>
          <Terminal size={12} /> 终端
        </button>
      </div>
    )
  }

  return (
    <section className="fl-bottom-dock" aria-label="实时遥测与协议事件 Dock">
      <div className="fl-dock-kpis">
        <div className="fl-dock-kpis__head">
          <span><Activity size={11} /> 实时 KPI · 延迟 {formatNum(stats.latencyUsAvg, 1)} µs (P99 {formatNum(stats.latencyUsP99, 1)})</span>
          <div className="fl-dock-head-btns">
            <button type="button" className="fl-unit-btn" onClick={() => setBandwidthUnit(bandwidthUnit === 'GB/s' ? 'Gb/s' : 'GB/s')} title="切换带宽单位 GB/s（字节/秒）与 Gb/s（比特/秒）">{bandwidthUnit}</button>
            <button type="button" className="fl-icon-btn fl-icon-btn--xs" onClick={() => setDockCollapsed(true)} title="收起底部 Dock" aria-label="收起底部 Dock"><ChevronDown size={13} /></button>
          </div>
        </div>
        <div className="fl-kpi-grid">
          <div className="fl-kpi-card" title="有效载荷吞吐 Goodput 与线上总字节吞吐 Wire（含头部/重传开销）">
            <span>有效 Goodput</span>
            <strong className="fl-text-cyan">{formatGbs(stats.goodputGBs, bandwidthUnit, false)}<small> {bandwidthUnit}</small></strong>
            <small>Wire {formatGbs(stats.wireGBs, bandwidthUnit)}</small>
          </div>
          <div className="fl-kpi-card" title="集合通信 algbw 算法带宽与 busbw 总线带宽">
            <span>集合 busbw / algbw</span>
            <strong>{formatNum(stats.busbwGBs, 1)}<small> GB/s</small></strong>
            <small>algbw {formatNum(stats.algbwGBs, 1)} · {(stats.collectiveProgress * 100).toFixed(0)}%</small>
          </div>
          <div className="fl-kpi-card" title="Jain's Fairness Index（越接近 1 越公平）与 Max/Min Ratio（越接近 1 越公平）">
            <span>公平性 Jain JFI</span>
            <strong className={stats.jainFairness < 0.8 ? 'fl-text-amber' : 'fl-text-green'}>{formatNum(stats.jainFairness, 2)}</strong>
            <small>MMR {formatNum(stats.mmr, 2)}</small>
          </div>
          <div className="fl-kpi-card" title="全网最大端口缓冲队列深度与瓶颈链路">
            <span>队列峰值</span>
            <strong className={stats.maxQueueMb > 16 ? 'fl-text-amber' : ''}>{formatNum(stats.maxQueueMb, 1)}<small> MB</small></strong>
            <small className="fl-ellipsis" title={stats.bottleneckLabel}>{stats.bottleneckLabel || '无显著瓶颈'}</small>
          </div>
          <div className="fl-kpi-card" title="ECN CE 标记比例与 CNP 拥塞通知包速率">
            <span>ECN / CNP</span>
            <strong>{formatNum(stats.ecnMarkPct, 1)}<small>% CE</small></strong>
            <small>CNP {formatNum(stats.cnpPerSimSec, 0)}/s</small>
          </div>
          <div className={`fl-kpi-card ${stats.pfcPausePerSimSec > 5 ? 'fl-kpi-card--danger' : ''}`} title="PFC 暂停帧速率与数据包重传比例">
            <span>PFC 暂停与重传</span>
            <strong className={stats.pfcPausePerSimSec > 5 ? 'fl-text-red' : ''}>{formatNum(stats.pfcPausePerSimSec, 1)}<small>/s</small></strong>
            <small>重传 {formatNum(stats.retransPct, 1)}%</small>
          </div>
        </div>
      </div>

      <div className="fl-dock-charts">
        <TelemetryChart title="吞吐趋势" unit={bandwidthUnit} samples={chartSamples} series={THROUGHPUT_SERIES} />
        <TelemetryChart title="拥塞压力" unit="混合刻度" samples={snapshot.timeSeries} series={CONGESTION_SERIES} />
      </div>

      <div className="fl-dock-events">
        <div className="fl-dock-events__head">
          <span className="fl-events-title">协议事件流 <em>{snapshot.events.length}</em></span>
          <select aria-label="事件分类筛选" value={eventFilter} onChange={(e) => setEventFilter(e.target.value)} title="按协议子系统筛选事件日志">
            {EVENT_FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
          <button type="button" className="fl-icon-btn fl-icon-btn--xs" onClick={controller.clearEvents} title="清空事件缓冲区" aria-label="清空事件"><Eraser size={11} /></button>
          <button type="button" className={`fl-icon-btn fl-icon-btn--xs ${terminalOpen ? 'is-active' : ''}`} onClick={() => setTerminalOpen(!terminalOpen)} title="打开完整仿真终端（` 反引号）" aria-label="打开终端"><Terminal size={11} /></button>
          <button type="button" className="fl-icon-btn fl-icon-btn--xs fl-dock-collapse-xs" onClick={() => setDockCollapsed(true)} title="收起 Dock" aria-label="收起 Dock"><X size={12} /></button>
        </div>
        <div className="fl-event-list">
          {filteredEvents.length === 0 ? (
            <div className="fl-event-empty">暂无该类别事件。发起流量、切换策略或注入故障即可产生协议事件。</div>
          ) : filteredEvents.map((e) => {
            const clickable = Boolean(e.deviceId || e.linkId)
            return (
              <div
                key={e.id}
                className={`fl-event-row fl-event-row--${e.severity} ${clickable ? 'is-clickable' : ''}`}
                onClick={() => {
                  if (e.linkId) inspectLink(e.linkId)
                  else if (e.deviceId) inspectDevice(e.deviceId)
                }}
                title={`${e.detail || e.text}${clickable ? '\n点击定位到相关设备/链路' : ''}`}
              >
                <span className="fl-event-cat">{e.category}</span>
                <span className="fl-event-text">{e.text}</span>
                {clickable && <ExternalLink size={10} className="fl-event-link-icon" />}
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
