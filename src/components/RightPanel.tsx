import { useEffect, useRef } from 'react'
import { Cpu, PanelRightClose, PanelRightOpen, Radio, Braces } from 'lucide-react'
import { isNarrowViewport, useUi } from './uiContext'
import RightInspector from './RightInspector'
import ProtocolPanel from './ProtocolPanel'
import VerbsPanel from './VerbsPanel'

export default function RightPanel() {
  const { rightTab, setRightTab, rightOpen, setRightOpen, openRight, snapshot } = useUi()
  const prevPacketRef = useRef<number | null>(snapshot.selection.packetId)
  const prevDeviceRef = useRef<string | null>(snapshot.selection.deviceId)
  const prevLinkRef = useRef<string | null>(snapshot.selection.linkId)
  const bodyRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 })
  }, [rightTab, snapshot.selection.packetId, snapshot.selection.deviceId, snapshot.selection.linkId])

  useEffect(() => {
    const prev = prevPacketRef.current
    const cur = snapshot.selection.packetId
    if (prev === null && cur !== null) {
      openRight('protocol')
    }
    prevPacketRef.current = cur
  }, [snapshot.selection.packetId, openRight])

  useEffect(() => {
    const dChanged = prevDeviceRef.current !== snapshot.selection.deviceId
    const lChanged = prevLinkRef.current !== snapshot.selection.linkId
    prevDeviceRef.current = snapshot.selection.deviceId
    prevLinkRef.current = snapshot.selection.linkId
    if (!isNarrowViewport() && snapshot.selection.packetId === null) {
      if ((dChanged && snapshot.selection.deviceId) || (lChanged && snapshot.selection.linkId)) {
        setRightTab('inspect')
        setRightOpen(true)
      }
    }
  }, [snapshot.selection.deviceId, snapshot.selection.linkId, snapshot.selection.packetId, setRightTab, setRightOpen])

  if (!rightOpen) {
    return (
      <button type="button" className="fl-edge-handle fl-edge-handle--right" onClick={() => openRight()} title="展开右侧检查器 / 协议栈 / Verbs">
        <PanelRightOpen size={16} />
        <span>检查 · 协议 · Verbs</span>
      </button>
    )
  }

  return (
    <aside className="fl-side-panel fl-right-panel" aria-label="右侧检查与实验面板">
      <div className="fl-panel-tabs">
        <button type="button" className={`fl-panel-tab ${rightTab === 'inspect' ? 'is-active' : ''}`} onClick={() => setRightTab('inspect')}>
          <Cpu size={14} /> 检查
          {(snapshot.selection.deviceId || snapshot.selection.linkId) && <i className="fl-tab-dot" />}
        </button>
        <button type="button" className={`fl-panel-tab ${rightTab === 'protocol' ? 'is-active' : ''}`} onClick={() => setRightTab('protocol')}>
          <Braces size={14} /> 协议栈
          {snapshot.selection.packetId !== null && <i className="fl-tab-dot fl-tab-dot--cyan" />}
        </button>
        <button type="button" className={`fl-panel-tab ${rightTab === 'verbs' ? 'is-active' : ''}`} onClick={() => setRightTab('verbs')}>
          <Radio size={14} /> Verbs
          {snapshot.verbs.b.state === 'RTS' && <i className="fl-tab-dot fl-tab-dot--green" />}
        </button>
        <button type="button" className="fl-panel-collapse" onClick={() => setRightOpen(false)} title="收起右侧面板" aria-label="收起右侧面板">
          <PanelRightClose size={15} />
        </button>
      </div>
      <div ref={bodyRef} className="fl-panel-body fl-scroll">
        <div className="fl-tab-page" hidden={rightTab !== 'inspect'}><RightInspector /></div>
        <div className="fl-tab-page" hidden={rightTab !== 'protocol'}><ProtocolPanel /></div>
        <div className="fl-tab-page" hidden={rightTab !== 'verbs'}><VerbsPanel /></div>
      </div>
    </aside>
  )
}
