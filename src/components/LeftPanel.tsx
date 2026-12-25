import { useEffect, useRef } from 'react'
import { PanelLeftClose, PanelLeftOpen, ListChecks, Wrench, Activity } from 'lucide-react'
import { useUi, type LeftTab } from './uiContext'
import MissionPanel from './MissionPanel'
import BuildPanel from './BuildPanel'
import TrafficPanel from './TrafficPanel'

export default function LeftPanel() {
  const { leftTab, setLeftTab, leftOpen, setLeftOpen, openLeft, snapshot } = useUi()
  const passed = snapshot.mission.objectives.filter((o) => o.passed).length
  const total = snapshot.mission.objectives.length
  const activeFlows = snapshot.flows.filter((f) => f.status === 'active').length

  const bodyRef = useRef<HTMLDivElement | null>(null)
  const scrollMapRef = useRef<Record<string, number>>({})
  const prevTabRef = useRef<string>(leftTab)
  const prevPhaseRef = useRef<string>(snapshot.phase)
  const prevOpenRef = useRef<boolean>(leftOpen)
  const restoringRef = useRef<boolean>(false)

  const missionKey = `${snapshot.mode}:${snapshot.mission.missionId}`
  const prevMissionKeyRef = useRef<string>(missionKey)

  const saveCurrentScroll = () => {
    const el = bodyRef.current
    // Ignore programmatic clamping while restoring or while hidden by pause/collapse (offsetHeight === 0)
    if (!el || restoringRef.current || el.offsetHeight === 0) return
    scrollMapRef.current[prevTabRef.current] = el.scrollTop
  }

  const changeLeftTab = (tab: LeftTab) => {
    if (tab !== leftTab) saveCurrentScroll()
    setLeftTab(tab)
  }

  useEffect(() => {
    const el = bodyRef.current
    const missionChanged = prevMissionKeyRef.current !== missionKey
    if (missionChanged) {
      prevMissionKeyRef.current = missionKey
      scrollMapRef.current.mission = 0
    }
    const phaseChanged = prevPhaseRef.current !== snapshot.phase
    prevPhaseRef.current = snapshot.phase
    if (!leftOpen || !el) {
      prevOpenRef.current = leftOpen
      return
    }
    if (snapshot.phase !== 'playing') {
      // Keep remembered scroll positions untouched while hidden under pause/result overlays
      prevOpenRef.current = leftOpen
      return
    }
    const justResumed = phaseChanged && snapshot.phase === 'playing'
    const justReopened = !prevOpenRef.current && leftOpen
    prevOpenRef.current = leftOpen
    const tabChanged = prevTabRef.current !== leftTab

    if (tabChanged || missionChanged || justResumed || justReopened) {
      const targetTop = leftTab === 'mission' && missionChanged ? 0 : (scrollMapRef.current[leftTab] ?? 0)
      restoringRef.current = true
      el.scrollTop = targetTop
      prevTabRef.current = leftTab
      const raf = window.requestAnimationFrame(() => {
        restoringRef.current = false
      })
      return () => {
        window.cancelAnimationFrame(raf)
        restoringRef.current = false
      }
    }
    prevTabRef.current = leftTab
  }, [leftTab, leftOpen, snapshot.phase, missionKey])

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
        <button type="button" className={`fl-panel-tab ${leftTab === 'mission' ? 'is-active' : ''}`} onClick={() => changeLeftTab('mission')}>
          <ListChecks size={14} /> 任务
          {snapshot.mode === 'mission' && total > 0 && <span className="fl-tab-badge">{passed}/{total}</span>}
        </button>
        <button type="button" className={`fl-panel-tab ${leftTab === 'build' ? 'is-active' : ''}`} onClick={() => changeLeftTab('build')}>
          <Wrench size={14} /> 搭建
          {snapshot.topologyIssues.some((i) => i.severity === 'error') && <i className="fl-tab-alert" title="拓扑存在错误级问题" />}
        </button>
        <button type="button" className={`fl-panel-tab ${leftTab === 'traffic' ? 'is-active' : ''}`} onClick={() => changeLeftTab('traffic')}>
          <Activity size={14} /> 流量
          {activeFlows > 0 && <span className="fl-tab-badge fl-tab-badge--cyan">{activeFlows}</span>}
        </button>
        <button
          type="button"
          className="fl-panel-collapse"
          onClick={() => {
            saveCurrentScroll()
            setLeftOpen(false)
          }}
          title="收起左侧面板"
          aria-label="收起左侧面板"
        >
          <PanelLeftClose size={15} />
        </button>
      </div>
      <div
        ref={bodyRef}
        className="fl-panel-body fl-scroll"
        onScroll={() => {
          if (!restoringRef.current) saveCurrentScroll()
        }}
      >
        <div className="fl-tab-page" hidden={leftTab !== 'mission'}><MissionPanel /></div>
        <div className="fl-tab-page" hidden={leftTab !== 'build'}><BuildPanel /></div>
        <div className="fl-tab-page" hidden={leftTab !== 'traffic'}><TrafficPanel /></div>
      </div>
    </aside>
  )
}
