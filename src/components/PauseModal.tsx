import { BookOpen, Home, PauseCircle, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react'
import type { Quality } from '@/game/model'
import { formatSimTime } from './format'
import Modal from './Modal'
import { useUi } from './uiContext'

export default function PauseModal() {
  const { controller, snapshot, openHandbook } = useUi()

  return (
    <Modal
      title="已暂停 · 实验状态已保留"
      subtitle="游戏菜单暂停不会清空拓扑、队列或策略配置；仿真运输暂停是另一套独立控制"
      icon={<PauseCircle size={20} />}
      onClose={controller.resumeGame}
      width={500}
      className="fl-pause-modal"
    >
      <div className="fl-pause-status-box">
        <div className="fl-pause-status-row">
          <div>
            <span>游戏菜单状态</span>
            <strong>菜单暂停（按 Esc 或点击继续恢复）</strong>
          </div>
          <span className="fl-badge fl-badge--amber">MENU PAUSED</span>
        </div>
        <div className="fl-pause-status-row">
          <div>
            <span>仿真运输开关 simPaused</span>
            <strong>{snapshot.simPaused ? '模拟时间运输处于暂停档（即使关菜单也不推进模拟时钟）' : `模拟运输档位 ${snapshot.timeScale}× · 模拟时钟 ${formatSimTime(snapshot.simTimeSec)}`}</strong>
          </div>
          <button type="button" className="fl-btn fl-btn--tiny fl-btn--secondary" onClick={() => controller.setSimPaused(!snapshot.simPaused)}>
            {snapshot.simPaused ? '切到运行档' : '切到暂停档'}
          </button>
        </div>
      </div>

      <div className="fl-pause-actions">
        <button type="button" className="fl-btn fl-btn--primary fl-btn--hero-pause" onClick={controller.resumeGame}><Play size={17} fill="currentColor" /> 继续游戏</button>
        <div className="fl-btn-row fl-btn-row--spaced">
          <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={controller.restartMission}><RotateCcw size={14} /> 重新开始本关</button>
          <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={() => openHandbook()}><BookOpen size={14} /> 打开百科手册</button>
        </div>
        <button type="button" className="fl-btn fl-btn--ghost fl-btn--block" onClick={controller.exitToTitle}><Home size={14} /> 返回标题界面</button>
      </div>

      <div className="fl-pause-settings">
        <div className="fl-pause-setting-row">
          <span>声音与音效</span>
          <button type="button" className={`fl-btn fl-btn--secondary fl-btn--tiny ${snapshot.muted ? '' : 'is-active'}`} onClick={controller.toggleMute}>
            {snapshot.muted ? <VolumeX size={13} /> : <Volume2 size={13} />} {snapshot.muted ? '已静音 · 点击开启' : '声音已开启'}
          </button>
        </div>
        <div className="fl-pause-setting-row">
          <span>3D 渲染画质</span>
          <div className="fl-seg">
            {(['low', 'medium', 'high'] as Quality[]).map((q) => (
              <button key={q} type="button" className={snapshot.quality === q ? 'is-active' : ''} onClick={() => controller.setQuality(q)}>
                {q === 'low' ? 'Low' : q === 'medium' ? 'Medium' : 'High'}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="fl-note-text fl-text-center">提示：在百科手册中按 Esc 只会关闭手册并回到本暂停菜单，不会意外恢复游戏。</p>
    </Modal>
  )
}
