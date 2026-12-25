import { PanelLeftClose, PanelLeftOpen, ListChecks, Wrench, Activity } from 'lucide-react'
import { useUi } from './uiContext'
import MissionPanel from './MissionPanel'
import BuildPanel from './BuildPanel'
import TrafficPanel from './TrafficPanel'

export default function LeftPanel() {
  const { leftTab, setLeftTab, leftOpen, setLeftOpen, openLeft, snapshot } = useUi()
  const passed = snapshot.mission.objectives.filter((o) => o.passed).length
  const total = snapshot.mission.objectives.length
  const activeFlows = snapshot.flows.filter((f) => f.status === 'active').length

  if (!leftOpen) {
    return (
      <button type="button" className="fl-edge-handle fl-edge-handle--left" onClick={() => openLeft()} title="展开左侧控制面板">
        <PanelLeftOpen size={16} />
        <span>任务 · 搭建 · 流量</span>
      </button>
    )
  }

  return (
    <aside className="fl-side-panel fl-left-panel" aria-label="左侧实验面板">
      <div className="fl-panel-tabs">
        <button type="button" className={`fl-panel-tab ${leftTab === 'mission' ? 'is-active' : ''}`} onClick={() => setLeftTab('mission')}>
          <ListChecks size={14} /> 任务
          {snapshot.mode === 'mission' && total > 0 && <span className="fl-tab-badge">{passed}/{total}</span>}
        </button>
        <button type="button" className={`fl-panel-tab ${leftTab === 'build' ? 'is-active' : ''}`} onClick={() => setLeftTab('build')}>
          <Wrench size={14} /> 搭建
          {snapshot.topologyIssues.some((i) => i.severity === 'error') && <i className="fl-tab-alert" title="拓扑存在错误级问题" />}
        </button>
        <button type="button" className={`fl-panel-tab ${leftTab === 'traffic' ? 'is-active' : ''}`} onClick={() => setLeftTab('traffic')}>
          <Activity size={14} /> 流量
          {activeFlows > 0 && <span className="fl-tab-badge fl-tab-badge--cyan">{activeFlows}</span>}
        </button>
        <button type="button" className="fl-panel-collapse" onClick={() => setLeftOpen(false)} title="收起左侧面板" aria-label="收起左侧面板">
          <PanelLeftClose size={15} />
        </button>
      </div>
      <div className="fl-panel-body fl-scroll">
        <div className="fl-tab-page" hidden={leftTab !== 'mission'}><MissionPanel /></div>
        <div className="fl-tab-page" hidden={leftTab !== 'build'}><BuildPanel /></div>
        <div className="fl-tab-page" hidden={leftTab !== 'traffic'}><TrafficPanel /></div>
      </div>
    </aside>
  )
}
