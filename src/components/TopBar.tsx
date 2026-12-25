import { useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  Compass,
  Crosshair,
  GraduationCap,
  Keyboard,
  Layers,
  Maximize2,
  Minimize2,
  Network,
  Pause,
  Play,
  RotateCw,
  ScanLine,
  SkipForward,
  SlidersHorizontal,
  Square,
  Target,
  Terminal,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { MISSIONS, stripMissionOrdinal } from '@/game/content/missions'
import { getLessonById } from '@/game/content/lessons'
import type { HeatmapMode, LayerVisibility, MissionDefinition, Quality } from '@/game/model'
import { formatSimTime, toggleFullscreen } from './format'
import { useUi } from './uiContext'

const LAYER_ITEMS: { key: keyof LayerVisibility; label: string; hint: string }[] = [
  { key: 'links', label: '链路几何', hint: '显示或隐藏 3D 线缆与链路高亮' },
  { key: 'labels', label: '设备标签', hint: '设备名称与关键指标浮签' },
  { key: 'packets', label: '飞行报文', hint: '沿链路移动的数据包 token 动画' },
  { key: 'feedbackPackets', label: 'ACK / 信用包', hint: '显示常规 ACK 确认与 IB FCP 信用回包（数量极多，默认关闭以保持画面干净；PFC 暂停、CNP 拥塞通知、SM 管理包不受此开关影响）' },
  { key: 'chassisRoof', label: '机箱顶盖', hint: '隐藏顶盖可看清服务器内部 PCIe/NVSwitch' },
  { key: 'queues', label: '队列柱', hint: '在端口旁显示实时排队深度柱' },
  { key: 'flowRibbons', label: '流量光带', hint: '按流着色模式下显示半透明流通道与沿通道走一遍的粒子；热力图模式下显示链路光带' },
  { key: 'internals', label: '机内组件', hint: 'GPU、HCA、PCIe/NVSwitch 等内部器件' },
]

const HEATMAP_ITEMS: { value: HeatmapMode; label: string }[] = [
  { value: 'flow', label: '按流着色' },
  { value: 'none', label: '介质基础色' },
  { value: 'utilization', label: '链路利用率' },
  { value: 'queue', label: '队列深度' },
  { value: 'pfc', label: 'PFC 暂停' },
  { value: 'ecn', label: 'ECN 标记' },
  { value: 'credit', label: 'IB 信用' },
]

export default function TopBar() {
  const { controller, snapshot, setPresetOpen, openHandbook, openLessonMap, terminalOpen, setTerminalOpen, openLeft, leftOpen, leftTab, setShortcutsOpen } = useUi()
  const activeLessonDef = snapshot.lesson?.active ? getLessonById(snapshot.lesson.lessonId) : undefined
  const [layerOpen, setLayerOpen] = useState(false)
  const [tutorialConfirmOpen, setTutorialConfirmOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement))
  const layerRef = useRef<HTMLDivElement>(null)
  const tutorialRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  useEffect(() => {
    if (!layerOpen) return
    const onDown = (e: PointerEvent) => {
      if (layerRef.current && !layerRef.current.contains(e.target as Node)) setLayerOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [layerOpen])

  useEffect(() => {
    if (!tutorialConfirmOpen) return
    const onDown = (e: PointerEvent) => {
      if (tutorialRef.current && !tutorialRef.current.contains(e.target as Node)) setTutorialConfirmOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [tutorialConfirmOpen])

  const missionDef = (MISSIONS as MissionDefinition[]).find((m) => m.id === snapshot.mission.missionId)
  const isTutorialMission = snapshot.mode === 'mission' && snapshot.mission.missionId === 'm1-pcie-p2p'

  const startTutorialNow = () => {
    setTutorialConfirmOpen(false)
    setLayerOpen(false)
    controller.startTutorial()
  }

  const handleTutorialClick = () => {
    setLayerOpen(false)
    if (isTutorialMission) {
      startTutorialNow()
      return
    }
    setTutorialConfirmOpen((v) => !v)
  }

  return (
    <header className="fl-topbar">
      <div className="fl-topbar__brand">
        <div className="fl-brand-mark"><Network size={18} /></div>
        <div className="fl-brand-text">
          <strong>FABRIC LAB</strong>
          <span>{snapshot.mode === 'mission' ? (
            <em
              className="fl-mode-badge fl-mode-badge--mission"
              style={{ maxWidth: 230 }}
              title={missionDef ? `第 ${missionDef.index} 关 · ${stripMissionOrdinal(missionDef.title)}` : snapshot.mission.missionId}
            >
              第 {missionDef?.index ?? '—'} 关 · {missionDef ? stripMissionOrdinal(missionDef.title) : snapshot.mission.missionId}
            </em>
          ) : activeLessonDef ? (
            <em className="fl-mode-badge" style={{ color: '#38f2d0', borderColor: 'rgba(56,242,208,.4)' }}>研习 · 第 {activeLessonDef.index} 课</em>
          ) : (
            <em className="fl-mode-badge">自由沙盒</em>
          )}</span>
        </div>
        <span className="fl-topo-name fl-hide-md" title={snapshot.topologyName}>{snapshot.topologyName}</span>
      </div>

      <div className="fl-transport" role="group" aria-label="仿真运输控制">
        <button
          type="button"
          className={`fl-icon-btn ${snapshot.simPaused ? 'is-warn' : ''}`}
          onClick={() => controller.setSimPaused(!snapshot.simPaused)}
          title={snapshot.simPaused ? '继续仿真时间推进（Space）' : '暂停仿真时间推进（Space）'}
        >
          {snapshot.simPaused ? <Play size={15} fill="currentColor" /> : <Pause size={15} fill="currentColor" />}
        </button>
        <button type="button" className="fl-icon-btn" onClick={controller.stepSimulation} title="单步推进一个固定步长，便于看清报文交互">
          <SkipForward size={15} />
        </button>
        <div className="fl-seg fl-seg--speed">
          {[0.25, 1, 4, 16].map((s) => (
            <button
              key={s}
              type="button"
              className={snapshot.timeScale === s ? 'is-active' : ''}
              onClick={() => controller.setTimeScale(s)}
              title={`仿真速度 ${s}×（模拟时间流速倍率，不改变物理模型本身）`}
            >
              {s}×
            </button>
          ))}
        </div>
        <div className={`fl-clock ${snapshot.simPaused ? 'is-paused' : ''}`} title="模拟时钟（simTimeSec 单位为模拟秒，非现实墙钟时间）">
          <i /> <span>{formatSimTime(snapshot.simTimeSec)}</span>
        </div>
        {snapshot.soloFlowId && (
          <button
            type="button"
            className="fl-solo-pill"
            onClick={() => controller.toggleSoloFlow(null)}
            title="当前处于单流聚焦模式：仅显示这一条点对点流的路径与数据流。点击退出并恢复显示全部流。"
          >
            <Crosshair size={12} />
            <span>单流聚焦：{(() => { const sf = snapshot.flows.find((f) => f.id === snapshot.soloFlowId); return sf ? `${sf.srcLabel} → ${sf.dstLabel}` : '当前流'; })()}</span>
            <b>×</b>
          </button>
        )}
        <button type="button" className="fl-icon-btn fl-hide-xs" onClick={controller.stopAllTraffic} title="停止所有流量（保留拓扑与策略配置）">
          <Square size={13} /> <span className="fl-btn-text-sm">停止流量</span>
        </button>
      </div>

      <div className="fl-topbar__actions">
        <button type="button" className="fl-top-btn" onClick={() => setPresetOpen(true)} title="拓扑预设与参数生成器">
          <SlidersHorizontal size={14} /><span>预设</span>
        </button>
        <button type="button" data-testid="open-lesson-map" className={`fl-top-btn ${snapshot.lesson?.active ? 'is-active' : ''}`} onClick={openLessonMap} title="动手研习之路：从一块 GPU 开始循序进阶（学习地图）">
          <GraduationCap size={14} /><span>研习</span>
        </button>
        <button id="fl-handbook-open" type="button" className="fl-top-btn" onClick={() => openHandbook()} title="百科手册（快捷键 ?）">
          <BookOpen size={14} /><span>百科</span>
        </button>
        <button
          id="fl-terminal-toggle"
          type="button"
          className={`fl-top-btn ${terminalOpen ? 'is-active' : ''}`}
          onClick={() => setTerminalOpen(!terminalOpen)}
          title="仿真终端（快捷键 ` 反引号）"
        >
          <Terminal size={14} /><span>终端</span>
        </button>
        <button
          type="button"
          className="fl-top-btn"
          onClick={() => {
            if (!leftOpen || leftTab !== 'mission') openLeft('mission')
          }}
          title="打开左侧任务面板与八关地图"
          aria-expanded={leftOpen && leftTab === 'mission'}
        >
          <Target size={14} /><span>任务</span>
        </button>
        <div className="fl-popover-anchor" ref={tutorialRef}>
          <button
            type="button"
            className={`fl-top-btn ${tutorialConfirmOpen ? 'is-active' : ''}`}
            onClick={handleTutorialClick}
            title="开启交互式新手导览（非教学任务拓扑时会先确认）"
            aria-expanded={isTutorialMission ? undefined : tutorialConfirmOpen}
            aria-haspopup={isTutorialMission ? undefined : 'dialog'}
          >
            <Compass size={14} /><span>导览</span>
          </button>
          {tutorialConfirmOpen && !isTutorialMission && (
            <div className="fl-popover" role="dialog" aria-label="开启交互导览确认" style={{ width: 332, zIndex: 120 }}>
              <div className="fl-popover__title" style={{ fontSize: 12 }}>开启交互导览？</div>
              <p style={{ margin: '6px 0 10px', fontSize: 11.5, lineHeight: 1.65, color: '#c7d8f2' }}>
                交互导览会载入第 1 关『PCIe 机内直连』教学拓扑，并引导你完成 5 步操作（选硬件 → 发流 → 对比路径 → 抓包 → 终端）。你当前的沙盒改动会重置（可在左栏存档后重开）。
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button type="button" className="fl-btn fl-btn--primary fl-btn--block" onClick={startTutorialNow}>
                  开始导览（载入第 1 关）
                </button>
                <button type="button" className="fl-btn fl-btn--ghost fl-btn--block" onClick={() => setTutorialConfirmOpen(false)}>
                  取消
                </button>
              </div>
            </div>
          )}
        </div>
        <button type="button" className="fl-top-btn" onClick={controller.focusOverview} title="复位镜头到拓扑全景（F 聚焦选中对象）">
          <Crosshair size={14} /><span>复位</span>
        </button>

        <div className="fl-popover-anchor" ref={layerRef}>
          <button
            type="button"
            className={`fl-top-btn ${layerOpen ? 'is-active' : ''}`}
            onClick={() => setLayerOpen((v) => !v)}
            title="3D 图层、热力图、画质与拓扑诊断扫描"
            aria-expanded={layerOpen}
          >
            <Layers size={14} /><span>图层</span>
          </button>
          {layerOpen && (
            <div className="fl-popover fl-layer-popover">
              <div className="fl-popover__title">3D 图层开关</div>
              <div className="fl-layer-grid">
                {LAYER_ITEMS.map((item) => (
                  <label key={item.key} className="fl-check-row" title={item.hint}>
                    <input
                      type="checkbox"
                      checked={snapshot.layerVisibility[item.key]}
                      onChange={(e) => controller.setLayerVisibility({ [item.key]: e.target.checked })}
                    />
                    <span>{item.label}</span>
                  </label>
                ))}
              </div>
              <div className="fl-popover__title">链路热力图着色</div>
              <div className="fl-chip-wrap">
                {HEATMAP_ITEMS.map((h) => (
                  <button
                    key={h.value}
                    type="button"
                    className={`fl-chip ${snapshot.heatmapMode === h.value ? 'is-active' : ''}`}
                    onClick={() => controller.setHeatmapMode(h.value)}
                  >
                    {h.label}
                  </button>
                ))}
              </div>
              <div className="fl-popover__title">渲染画质</div>
              <div className="fl-seg fl-seg--full">
                {(['low', 'medium', 'high'] as Quality[]).map((q) => (
                  <button key={q} type="button" className={snapshot.quality === q ? 'is-active' : ''} onClick={() => controller.setQuality(q)}>
                    {q === 'low' ? 'Low 流畅' : q === 'medium' ? 'Medium 均衡' : 'High 精细'}
                  </button>
                ))}
              </div>
              <div className="fl-popover__title">拓扑连通诊断</div>
              <button type="button" className="fl-btn fl-btn--secondary fl-btn--block" onClick={controller.runDiagnosticScan} title="扫描拓扑中的断连、孤立节点与路由异常">
                <ScanLine size={14} /> 运行诊断扫描
              </button>
              {snapshot.diagnosisProgress > 0 && snapshot.diagnosisProgress < 1 && (
                <div className="fl-mini-progress"><span style={{ width: `${snapshot.diagnosisProgress * 100}%` }} /></div>
              )}
              {snapshot.diagnosisReport && <pre className="fl-report-mini">{snapshot.diagnosisReport}</pre>}
            </div>
          )}
        </div>

        <button type="button" className="fl-top-btn fl-top-btn--icon" onClick={controller.toggleMute} title={snapshot.muted ? '取消静音' : '关闭音效'} aria-label="切换声音">
          {snapshot.muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
        </button>
        <button
          type="button"
          className={`fl-top-btn fl-top-btn--icon ${snapshot.autoRotate ? 'is-active' : ''}`}
          onClick={controller.toggleAutoRotate}
          title="自动旋转环绕镜头"
          aria-label="自动旋转镜头"
        >
          <RotateCw size={14} />
        </button>
        <button type="button" className="fl-top-btn fl-top-btn--icon" onClick={() => setShortcutsOpen(true)} title="快捷键与鼠标指南（H）" aria-label="快捷键指南">
          <Keyboard size={14} />
        </button>
        <button
          type="button"
          className="fl-top-btn fl-top-btn--icon"
          onClick={() => void toggleFullscreen()}
          title={fullscreen ? '退出全屏' : '进入全屏'}
          aria-label="切换全屏"
        >
          {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
      </div>
    </header>
  )
}
