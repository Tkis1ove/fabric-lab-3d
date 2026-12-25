import { createContext, useContext } from 'react'
import type { IGameController } from '@/game/contracts'
import type { UiSnapshot } from '@/game/model'
import type { BandwidthUnit } from './format'

export type LeftTab = 'mission' | 'build' | 'traffic'
export type RightTab = 'inspect' | 'protocol' | 'verbs'
export type NoticeTone = 'info' | 'success' | 'warn' | 'error'

export interface UiContextValue {
  controller: IGameController
  snapshot: UiSnapshot
  leftTab: LeftTab
  setLeftTab: (tab: LeftTab) => void
  leftOpen: boolean
  setLeftOpen: (open: boolean) => void
  rightTab: RightTab
  setRightTab: (tab: RightTab) => void
  rightOpen: boolean
  setRightOpen: (open: boolean) => void
  dockCollapsed: boolean
  setDockCollapsed: (open: boolean) => void
  bandwidthUnit: BandwidthUnit
  setBandwidthUnit: (unit: BandwidthUnit) => void
  openLeft: (tab?: LeftTab) => void
  openRight: (tab?: RightTab) => void
  presetOpen: boolean
  setPresetOpen: (open: boolean) => void
  handbookOpen: boolean
  handbookSectionId: string | null
  handbookHighlight: string | null
  openHandbook: (sectionId?: string | null, highlightKeyword?: string | null) => void
  closeHandbook: () => void
  lessonMapOpen: boolean
  openLessonMap: () => void
  closeLessonMap: () => void
  terminalOpen: boolean
  setTerminalOpen: (open: boolean) => void
  shortcutsOpen: boolean
  setShortcutsOpen: (open: boolean) => void
  trafficEndpoints: { srcId: string | null; dstId: string | null }
  setTrafficEndpoints: (patch: Partial<{ srcId: string | null; dstId: string | null }>) => void
  inspectDevice: (id: string | null) => void
  inspectLink: (id: string | null) => void
  pushNotice: (text: string, tone?: NoticeTone) => void
}

export const UiContext = createContext<UiContextValue | null>(null)

export function useUi(): UiContextValue {
  const ctx = useContext(UiContext)
  if (!ctx) throw new Error('useUi must be used inside UiContext.Provider')
  return ctx
}

export function isNarrowViewport(): boolean {
  return typeof window !== 'undefined' && window.innerWidth < 1100
}
