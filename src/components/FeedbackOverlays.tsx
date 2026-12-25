import { useEffect, useRef } from 'react'
import { Check, Compass, Crosshair, Lightbulb, PackageSearch, SlidersHorizontal, X } from 'lucide-react'
import Modal from './Modal'
import type { NoticeTone } from './uiContext'
import { useUi } from './uiContext'

export interface LocalNotice {
  id: number
  text: string
  tone: NoticeTone
}

export function TutorialOverlay() {
  const { controller, snapshot, openLeft, openRight, pushNotice } = useUi()
  const t = snapshot.tutorial
  const scrollTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current)
    }
  }, [])

  if (!t.active) return null
  const step = t.steps[t.stepIndex]

  const locateGatePanel = () => {
    openLeft('traffic')
    if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current)
    scrollTimerRef.current = window.setTimeout(() => {
      scrollTimerRef.current = null
      const heads = Array.from(document.querySelectorAll<HTMLButtonElement>('.fl-left-panel .fl-fold__head'))
      const gateHead = heads.find((el) => el.textContent?.includes('高级机内门禁'))
      const target = gateHead || document.querySelector<HTMLElement>('[data-acs-gate]')
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 150)
  }

  const captureActivePacket = () => {
    const ok = controller.inspectFlowPacket(snapshot.soloFlowId)
    if (ok) {
      openRight('protocol')
    } else {
      pushNotice('当前没有在途数据包可抓：请先发起一条流量，或点「打开协议栈抓包」在手动组包里点击任意字节段查看字段。', 'warn')
    }
  }

  return (
    <aside className="fl-tutorial-card" aria-live="polite">
      <div className="fl-tutorial-head">
        <span className="fl-tutorial-kicker"><Compass size={14} /> 交互式导览</span>
        <span className="fl-badge fl-badge--cyan">第 {t.stepIndex + 1} / {Math.max(1, t.steps.length)} 步</span>
      </div>
      {step && (
        <>
          <h3 className="fl-tutorial-title">{step.title}</h3>
          <p className="fl-tutorial-body">{step.body}</p>
        </>
      )}
      {t.stepIndex === 2 && (
        <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid rgba(120,170,255,.14)' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <button
              type="button"
              className="fl-btn fl-btn--tiny fl-btn--secondary"
              onClick={() => controller.updatePolicy({ acsRedirect: !snapshot.topology.policy.acsRedirect })}
              title={`当前 ACS Redirect：${snapshot.topology.policy.acsRedirect ? '开启（点击关闭观察绕路）' : '关闭（再次点击重新开启完成对比）'}`}
            >
              <SlidersHorizontal size={11} /> 切换 ACS Redirect 开关
            </button>
            <button type="button" className="fl-btn fl-btn--tiny fl-btn--ghost" onClick={locateGatePanel}>
              <Crosshair size={11} /> 定位门禁面板
            </button>
          </div>
          <div style={{ marginTop: 5, fontSize: 10, lineHeight: 1.45, color: '#9db5d8' }}>
            当前 ACS Redirect：{snapshot.topology.policy.acsRedirect ? '开启 — 先点一次关闭看绕路，再点一次开启即可完成本步' : '已关闭 — 再点一次重新开启即可完成本步'}
          </div>
        </div>
      )}
      {t.stepIndex === 3 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          <button type="button" className="fl-btn fl-btn--tiny fl-btn--secondary" onClick={() => openRight('protocol')}>
            <PackageSearch size={11} /> 打开协议栈抓包
          </button>
          <button type="button" className="fl-btn fl-btn--tiny fl-btn--primary" onClick={captureActivePacket}>
            直接帮我抓一个包
          </button>
        </div>
      )}
      <div className="fl-tutorial-dots" aria-label="导览步骤进度">
        {t.steps.map((s, i) => (
          <span key={i} className={`fl-tutorial-dot ${s.done ? 'is-done' : ''} ${i === t.stepIndex ? 'is-current' : ''}`} title={`第 ${i + 1} 步：${s.title}${s.done ? '（已完成）' : ''}`}>
            {s.done && <Check size={9} />}
          </span>
        ))}
      </div>
      <div className="fl-tutorial-foot">
        <span><Lightbulb size={11} /> 完成当前操作后自动进入下一步</span>
        <button type="button" className="fl-btn fl-btn--tiny fl-btn--ghost" onClick={controller.skipTutorial}>跳过导览</button>
      </div>
    </aside>
  )
}

export function ToastViewport({ notices }: { notices: LocalNotice[] }) {
  const { snapshot } = useUi()
  const engineItems = snapshot.toasts.slice(-3).map((t) => ({ id: `e-${t.id}`, text: t.text, tone: t.tone as NoticeTone }))
  const localItems = notices.slice(-3).map((t) => ({ id: `l-${t.id}`, text: t.text, tone: t.tone }))
  const merged = [...engineItems, ...localItems].slice(-5)
  if (!merged.length) return null
  return (
    <div className="fl-toast-viewport" aria-live="polite">
      {merged.map((item) => (
        <div key={item.id} className={`fl-toast fl-toast--${item.tone}`}>
          <span className="fl-toast__bar" />
          <span>{item.text}</span>
        </div>
      ))}
    </div>
  )
}

export function ShortcutsModal() {
  const { setShortcutsOpen } = useUi()
  const rows: { key: string; action: string; detail: string }[] = [
    { key: 'Space', action: '开始生涯 / 模拟暂停切换', detail: '标题屏快速进入未完成任务；游戏中暂停或继续仿真时间（区别于菜单暂停）' },
    { key: 'Esc', action: '取消连线 / 暂停菜单 / 关闭浮层', detail: '连线模式先取消本次连线；模态框打开时只关闭最上层模态；否则打开暂停菜单' },
    { key: 'W A S D', action: '平移观察镜头', detail: '在 3D 场景中沿视线水平面平移视点' },
    { key: 'Q / E', action: '旋转镜头朝向', detail: '围绕垂直轴左旋 / 右旋观察视角' },
    { key: '鼠标左键拖动', action: '旋转 3D 视角', detail: '在留空的中央 3D 舞台拖动；单击设备/线缆/飞行包选中并检查' },
    { key: '鼠标右键拖动 / 滚轮', action: '平移 / 缩放', detail: '右键拖动平移镜头焦点，滚轮推拉镜头距离' },
    { key: '1 / 2 / 3', action: '切换观察 / 连线 / 移动模式', detail: '数字键 1 观察选择、2 依次点两台设备连线、3 移动设备位置（仅 playing 态）' },
    { key: 'F', action: '聚焦选中对象', detail: '将镜头平滑对准当前选中的设备或链路；未选中时复位全景' },
    { key: 'U', action: '运行 Subnet Manager', detail: '在 IB 网络中扫描子网、分配 LID 并下发 LFT 转发表' },
    { key: 'X', action: '爆炸拆解 / 合拢选中硬件', detail: '按物理部件把选中硬件分层拆开；点击拆开的层或右侧部件列表查看内部原理并直达百科' },
    { key: '` 反引号', action: '打开 / 关闭仿真终端', detail: '终端输入框聚焦时也可按反引号或 Esc 关闭' },
    { key: '? (Shift + /)', action: '打开百科手册', detail: '查阅 PCIe、NVLink、RDMA、IB、RoCEv2 与拥塞控制核验资料' },
    { key: 'H', action: '快捷键与鼠标指南', detail: '打开或关闭本帮助卡片' },
  ]
  return (
    <Modal
      title="快捷键与鼠标操作指南"
      subtitle="所有快捷键在输入框聚焦时自动失效，避免与终端输入冲突"
      icon={<Lightbulb size={18} />}
      onClose={() => setShortcutsOpen(false)}
      width={680}
      className="fl-shortcuts-modal"
    >
      <div className="fl-shortcut-table">
        {rows.map((r) => (
          <div key={r.key} className="fl-shortcut-row">
            <kbd>{r.key}</kbd>
            <div><strong>{r.action}</strong><small>{r.detail}</small></div>
          </div>
        ))}
      </div>
      <div className="fl-shortcut-tip"><X size={11} /> 也可点击顶部「终端」「百科」按钮，或使用左右面板边缘把手折叠面板。</div>
    </Modal>
  )
}
