import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Loader2, Network } from 'lucide-react'
import { startGame, stopGame } from '@/game/boot'
import type { IGameController } from '@/game/contracts'
import type { UiSnapshot } from '@/game/model'
import TitleScreen from '@/components/TitleScreen'
import TopBar from '@/components/TopBar'
import LeftPanel from '@/components/LeftPanel'
import RightPanel from '@/components/RightPanel'
import BottomDock from '@/components/BottomDock'
import TerminalDrawer from '@/components/TerminalDrawer'
import HandbookModal from '@/components/HandbookModal'
import PresetModal from '@/components/PresetModal'
import LessonCoachCard from '@/components/LessonCoachCard'
import LessonMapModal from '@/components/LessonMapModal'
import PauseModal from '@/components/PauseModal'
import ResultModal from '@/components/ResultModal'
import { ShortcutsModal, ToastViewport, TutorialOverlay, type LocalNotice } from '@/components/FeedbackOverlays'
import {
  UiContext,
  isNarrowViewport,
  type LeftTab,
  type NoticeTone,
  type RightTab,
  type UiContextValue,
} from '@/components/uiContext'
import type { BandwidthUnit } from '@/components/format'

const noopSubscribe = () => () => {}
const getNullSnapshot = () => null

function useGameSnapshot(controller: IGameController | null): UiSnapshot | null {
  const subscribe = controller ? controller.subscribe : noopSubscribe
  const getSnapshot = controller ? controller.getUiSnapshot : getNullSnapshot
  return useSyncExternalStore(subscribe, getSnapshot)
}

export default function Home() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [controller, setController] = useState<IGameController | null>(null)
  const [bootError, setBootError] = useState<string | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let cancelled = false
    try {
      const ctl = startGame(canvas) as unknown as IGameController
      if (!cancelled) setController(ctl)
    } catch (err) {
      if (!cancelled) setBootError(err instanceof Error ? err.message : String(err))
    }
    return () => {
      cancelled = true
      stopGame()
      setController(null)
    }
  }, [])

  const snapshot = useGameSnapshot(controller)

  const [leftTab, setLeftTab] = useState<LeftTab>('mission')
  const [leftOpen, setLeftOpen] = useState(() => !isNarrowViewport())
  const [rightTab, setRightTab] = useState<RightTab>('inspect')
  const [rightOpen, setRightOpen] = useState(() => !isNarrowViewport())
  const [dockCollapsed, setDockCollapsed] = useState(false)
  const [bandwidthUnit, setBandwidthUnit] = useState<BandwidthUnit>('GB/s')
  const [presetOpen, setPresetOpen] = useState(false)
  const [handbookOpen, setHandbookOpen] = useState(false)
  const [handbookSectionId, setHandbookSectionId] = useState<string | null>(null)
  const [handbookHighlight, setHandbookHighlight] = useState<string | null>(null)
  const [terminalOpen, setTerminalOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [lessonMapOpen, setLessonMapOpen] = useState(false)
  const [trafficEndpoints, setTrafficEndpointsState] = useState<{ srcId: string | null; dstId: string | null }>({ srcId: null, dstId: null })
  const [notices, setNotices] = useState<LocalNotice[]>([])

  const noticeIdRef = useRef(1)
  const noticeTimersRef = useRef<Set<number>>(new Set())
  const prevMissionKeyRef = useRef<string>('')
  const narrowRef = useRef(isNarrowViewport())

  useEffect(() => {
    const timers = noticeTimersRef.current
    return () => {
      timers.forEach((id) => window.clearTimeout(id))
      timers.clear()
    }
  }, [])

  // Default left/right tab follows mode/mission transitions only — never override user's manual tab clicks on 5Hz snapshots.
  useEffect(() => {
    if (!snapshot) return
    if (snapshot.lesson?.active) {
      prevMissionKeyRef.current = `${snapshot.mode}:${snapshot.mission.missionId}`
      return
    }
    const key = `${snapshot.mode}:${snapshot.mission.missionId}`
    if (prevMissionKeyRef.current !== key) {
      prevMissionKeyRef.current = key
      setLeftTab(snapshot.mode === 'mission' ? 'mission' : 'traffic')
      if (snapshot.mode === 'mission') {
        setRightTab(snapshot.mission.missionId === 'm3-verbs-ignite' ? 'verbs' : 'inspect')
        if (!isNarrowViewport()) setRightOpen(true)
      } else {
        setRightTab('inspect')
      }
    }
  }, [snapshot])

  // Responsive drawers are mutually exclusive below 1100px.
  useEffect(() => {
    const onResize = () => {
      const narrow = isNarrowViewport()
      if (narrow && (!narrowRef.current || leftOpen)) {
        setRightOpen(false)
      }
      narrowRef.current = narrow
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [leftOpen])

  const openLeft = useCallback((tab?: LeftTab) => {
    if (tab) setLeftTab(tab)
    setLeftOpen(true)
    if (isNarrowViewport()) setRightOpen(false)
  }, [])

  const openRight = useCallback((tab?: RightTab) => {
    if (tab) setRightTab(tab)
    setRightOpen(true)
    if (isNarrowViewport()) setLeftOpen(false)
  }, [])

  const openHandbook = useCallback((sectionId?: string | null, highlightKeyword?: string | null) => {
    setHandbookSectionId(sectionId ?? null)
    setHandbookHighlight(highlightKeyword ?? null)
    setHandbookOpen(true)
  }, [])

  const closeHandbook = useCallback(() => {
    setHandbookOpen(false)
    setHandbookHighlight(null)
  }, [])

  const openLessonMap = useCallback(() => setLessonMapOpen(true), [])
  const closeLessonMap = useCallback(() => setLessonMapOpen(false), [])

  // Controller lesson actions request specific inspector/traffic tabs via window CustomEvent.
  useEffect(() => {
    const onOpenPanel = (e: Event) => {
      const detail = (e as CustomEvent<{ side?: string; tab?: string }>).detail
      if (!detail) return
      if (detail.side === 'left' && (detail.tab === 'mission' || detail.tab === 'build' || detail.tab === 'traffic')) {
        openLeft(detail.tab)
      } else if (detail.side === 'right' && (detail.tab === 'inspect' || detail.tab === 'protocol' || detail.tab === 'verbs')) {
        openRight(detail.tab)
      }
    }
    window.addEventListener('fl-open-panel', onOpenPanel)
    return () => window.removeEventListener('fl-open-panel', onOpenPanel)
  }, [openLeft, openRight])

  const setTrafficEndpoints = useCallback((patch: Partial<{ srcId: string | null; dstId: string | null }>) => {
    setTrafficEndpointsState((prev) => ({ ...prev, ...patch }))
  }, [])

  const inspectDevice = useCallback((id: string | null) => {
    if (!controller) return
    controller.selectDevice(id)
    if (id) openRight('inspect')
  }, [controller, openRight])

  const inspectLink = useCallback((id: string | null) => {
    if (!controller) return
    controller.selectLink(id)
    if (id) openRight('inspect')
  }, [controller, openRight])

  const pushNotice = useCallback((text: string, tone: NoticeTone = 'info') => {
    const id = noticeIdRef.current++
    setNotices((prev) => [...prev.slice(-5), { id, text, tone }])
    const timer = window.setTimeout(() => {
      noticeTimersRef.current.delete(timer)
      setNotices((prev) => prev.filter((n) => n.id !== id))
    }, 4600)
    noticeTimersRef.current.add(timer)
  }, [])

  // Local H shortcut + terminal Escape handling without colliding with modal Escape stack or controller WASD.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const inInput = Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable))
      if (e.key === 'Escape' && !inInput) {
        if (document.querySelector('.modal-backdrop')) return
        if (terminalOpen) {
          e.preventDefault()
          e.stopPropagation()
          setTerminalOpen(false)
        }
        return
      }
      if (e.code === 'Space' && target?.tagName === 'BUTTON') {
        e.stopPropagation()
        return
      }
      if (inInput || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key.toLowerCase() === 'h') {
        if (document.querySelector('.modal-backdrop') && !shortcutsOpen) return
        e.preventDefault()
        setShortcutsOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [terminalOpen, shortcutsOpen])

  const ctxValue = useMemo<UiContextValue | null>(() => {
    if (!controller || !snapshot) return null
    return {
      controller,
      snapshot,
      leftTab,
      setLeftTab,
      leftOpen,
      setLeftOpen,
      rightTab,
      setRightTab,
      rightOpen,
      setRightOpen,
      dockCollapsed,
      setDockCollapsed,
      bandwidthUnit,
      setBandwidthUnit,
      openLeft,
      openRight,
      presetOpen,
      setPresetOpen,
      handbookOpen,
      handbookSectionId,
      handbookHighlight,
      openHandbook,
      closeHandbook,
      lessonMapOpen,
      openLessonMap,
      closeLessonMap,
      terminalOpen,
      setTerminalOpen,
      shortcutsOpen,
      setShortcutsOpen,
      trafficEndpoints,
      setTrafficEndpoints,
      inspectDevice,
      inspectLink,
      pushNotice,
    }
  }, [
    controller, snapshot, leftTab, leftOpen, rightTab, rightOpen, dockCollapsed, bandwidthUnit,
    presetOpen, handbookOpen, handbookSectionId, handbookHighlight, openHandbook, closeHandbook, terminalOpen, shortcutsOpen,
    trafficEndpoints, setTrafficEndpoints, inspectDevice, inspectLink, pushNotice, openLeft, openRight,
    lessonMapOpen, openLessonMap, closeLessonMap,
  ])

  const ready = Boolean(controller && snapshot && ctxValue)
  const inTitle = snapshot?.phase === 'title'

  return (
    <div id="game-root" className={ready ? 'is-ready' : ''}>
      <canvas id="game-canvas" ref={canvasRef} />

      {!ready && (
        <div className="fl-boot-layer" aria-live="polite">
          <div className="fl-boot-card">
            {bootError ? (
              <>
                <Network size={24} className="fl-text-red" />
                <strong>3D 引擎启动失败</strong>
                <p>{bootError}</p>
              </>
            ) : (
              <>
                <Loader2 size={24} className="fl-spin fl-text-cyan" />
                <strong>FABRIC LAB 正在点亮集群…</strong>
                <p>初始化 WebGL 渲染器、拓扑模型与协议仿真引擎</p>
              </>
            )}
          </div>
        </div>
      )}

      {snapshot && ctxValue && (
        <UiContext.Provider value={ctxValue}>
          <div
            id="ui-overlay"
            className={`${dockCollapsed ? 'fl-dock-collapsed' : ''} ${inTitle ? 'fl-overlay-title' : ''}`}
            onContextMenu={(e) => e.preventDefault()}
            onMouseUpCapture={(e) => {
              const target = e.target as HTMLElement | null
              const btn = target?.closest('button') as HTMLButtonElement | null
              if (btn && document.activeElement === btn) btn.blur()
            }}
          >
            {inTitle ? (
              <TitleScreen />
            ) : (
              <>
                <TopBar />
                {/* Keep panels mounted & laid out across Esc pause / result overlays (visibility, not display:none, so browser never clamps scrollTop) */}
                <div
                  style={{ display: 'contents', visibility: snapshot.phase === 'playing' ? 'visible' : 'hidden' }}
                  aria-hidden={snapshot.phase !== 'playing'}
                  {...(snapshot.phase !== 'playing' ? { inert: true } : {})}
                >
                  <LeftPanel />
                  <RightPanel />
                  <BottomDock />
                  <TerminalDrawer />
                  <TutorialOverlay />
                </div>
                {!inTitle && snapshot.phase === 'playing' && snapshot.selection.pendingConnectSourceId && (
                  <div style={{ position: 'fixed', top: 58, left: 318, zIndex: 60, display: 'flex', alignItems: 'center', gap: 10, padding: '7px 12px', borderRadius: 999, background: 'rgba(8, 22, 38, 0.96)', border: '1px solid rgba(56,189,248,0.6)', boxShadow: '0 6px 24px rgba(0,0,0,0.4)', fontSize: 12, color: '#e2f5ff', pointerEvents: 'auto' }}>
                    <span>正在连线：源 = <strong style={{ color: '#7dd3fc' }}>{snapshot.topology.devices.find((d) => d.id === snapshot.selection.pendingConnectSourceId)?.label || '已选设备'}</strong> → 点目标设备 B（Esc 取消）</span>
                    <button type="button" className="fl-btn fl-btn--tiny fl-btn--secondary" onClick={() => controller?.clearSelection()}>取消连线</button>
                  </div>
                )}
              </>
            )}

            <LessonCoachCard />
            {lessonMapOpen && <LessonMapModal onClose={closeLessonMap} />}
            {presetOpen && <PresetModal onClose={() => setPresetOpen(false)} />}
            {snapshot.phase === 'paused' && <PauseModal />}
            {(snapshot.phase === 'gameover' || (snapshot.resultModal !== null && snapshot.phase !== 'title')) && <ResultModal />}
            {handbookOpen && <HandbookModal initialSectionId={handbookSectionId} highlightKeyword={handbookHighlight} onClose={closeHandbook} />}
            {shortcutsOpen && <ShortcutsModal />}
            <ToastViewport notices={notices} />
          </div>
        </UiContext.Provider>
      )}
    </div>
  )
}
