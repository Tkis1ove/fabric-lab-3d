import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import {
  ArrowRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Compass,
  Cpu,
  GraduationCap,
  Layers,
  Map as MapIcon,
  Maximize2,
  Network,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { MISSIONS, stripMissionOrdinal } from '@/game/content/missions'
import { LESSONS } from '@/game/content/lessons'
import type { MissionDefinition } from '@/game/model'
import { QUICK_SCENE_CARDS, RED_LINE_FACTS } from './presetData'
import { toggleFullscreen } from './format'
import { useUi } from './uiContext'

export default function TitleScreen() {
  const { controller, snapshot, openHandbook, openLessonMap, setPresetOpen, setShortcutsOpen, pushNotice } = useUi()
  const [factIndex, setFactIndex] = useState(0)
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement))

  useEffect(() => {
    const timer = window.setInterval(() => setFactIndex((i) => (i + 1) % RED_LINE_FACTS.length), 6500)
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFs)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('fullscreenchange', onFs)
    }
  }, [])

  const nextMission = useMemo(() => {
    const sorted: MissionDefinition[] = [...(MISSIONS as MissionDefinition[])].sort((a, b) => a.index - b.index)
    return sorted.find((m) => !snapshot.missionRecords[m.id]?.completed) || sorted[0]
  }, [snapshot.missionRecords])

  const completedCount = Object.values(snapshot.missionRecords).filter((r) => r.completed).length
  const totalStars = Object.values(snapshot.missionRecords).reduce((sum, r) => sum + (r.stars || 0), 0)
  const fact = RED_LINE_FACTS[factIndex]
  const lessonsDone = LESSONS.filter((l) => snapshot.lesson?.completedLessons?.includes(l.id)).length
  const nextLesson = LESSONS.find((l) => !snapshot.lesson?.completedLessons?.includes(l.id)) ?? LESSONS[0]
  const masteredTopics = Object.keys(snapshot.practiceMastery || {}).length

  const loadQuickScene = (id: string, name: string) => {
    controller.loadPreset(id)
    if (controller.getUiSnapshot().phase === 'title') controller.enterPlay('sandbox')
    pushNotice(`已载入「${name}」并进入自由沙盒`, 'success')
  }

  return (
    <div className="fl-title-screen">
      <div className="fl-title-utility">
        <button type="button" className="fl-btn fl-btn--glass" onClick={() => setPresetOpen(true)} title="打开拓扑预设与参数生成器">
          <SlidersHorizontal size={14} /> 预设生成
        </button>
        <button id="fl-handbook-open" type="button" className="fl-btn fl-btn--glass" onClick={() => openHandbook()} title="打开协议百科手册（快捷键 ?）">
          <BookOpen size={14} /> 百科手册
        </button>
        <button type="button" className="fl-btn fl-btn--glass fl-btn--icon-only" onClick={controller.toggleMute} title={snapshot.muted ? '取消静音' : '静音'}>
          {snapshot.muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
        </button>
        <button
          type="button"
          className="fl-btn fl-btn--glass fl-btn--icon-only"
          onClick={() => void toggleFullscreen()}
          title={fullscreen ? '退出全屏' : '进入全屏'}
          aria-label="切换全屏"
        >
          <Maximize2 size={15} />
        </button>
      </div>

      <section className="fl-hero-card" aria-label="游戏主菜单">
        <div className="fl-hero-glow" />
        <div className="fl-eyebrow"><Network size={13} /> AI INFRA INTERCONNECT SANDBOX</div>
        <h1 className="fl-hero-title">FABRIC <span>LAB</span><sup>3D</sup></h1>
        <div className="fl-hero-subtitle">互联深潜 · 3D 网络与协议实验室</div>
        <p className="fl-hero-slogan">把 PCIe、NVLink、RDMA、InfiniBand、RoCE 从名词变成看得见的数据流</p>

        <div className="fl-hero-stats">
          <div><Trophy size={14} /><span>任务进度</span><strong>{completedCount} / {MISSIONS.length}</strong></div>
          <div><Sparkles size={14} /><span>累计星级</span><strong>{totalStars} ★</strong></div>
          <div><Cpu size={14} /><span>实时场景</span><strong>{snapshot.fps} FPS</strong></div>
        </div>

        <div className="fl-hero-actions">
          <button
            type="button"
            className="fl-btn fl-btn--primary fl-btn--hero"
            onClick={() => controller.startLesson(nextLesson.id)}
            title="从一块 GPU 起步，11 课循序渐进动手掌握网络组件与协议，无需先读百科"
            data-testid="start-learning-path"
          >
            <GraduationCap size={20} />
            <span>{lessonsDone > 0 ? `继续动手研习之路（已学 ${lessonsDone}/${LESSONS.length} 课）` : '动手研习之路：从一块 GPU 开始'}<small>不用先读百科 · 做会一个组件就点亮一页百科图鉴{lessonsDone > 0 ? ` · 下一课：${nextLesson.title}` : ''}</small></span>
            <ArrowRight size={18} className="fl-hero-arrow" />
          </button>

          <div className="fl-hero-secondary">
            <button type="button" className="fl-btn fl-btn--secondary" onClick={openLessonMap} data-testid="title-open-lesson-map">
              <MapIcon size={16} /> 学习地图（自由选课）{lessonsDone > 0 ? ` · ${lessonsDone}/11` : ''}
            </button>
            <button
              type="button"
              className="fl-btn fl-btn--secondary"
              onClick={() => nextMission && controller.enterPlay('mission', nextMission.id)}
              title={nextMission ? `经典任务生涯：第 ${nextMission.index} 关 · ${stripMissionOrdinal(nextMission.title)}` : '8 关完整实验生涯'}
            >
              <Play size={15} /> 经典八关挑战{completedCount > 0 ? `（${completedCount}/8）` : ''}
            </button>
          </div>

          <div className="fl-hero-secondary">
            <button type="button" className="fl-btn fl-btn--secondary" onClick={() => controller.enterPlay('sandbox')}>
              <Layers size={16} /> 自由拓扑沙盒
            </button>
            <button
              type="button"
              className="fl-btn fl-btn--secondary"
              onClick={() => {
                controller.startTutorial()
              }}
            >
              <Compass size={16} /> 交互式 3 分钟导览
            </button>
          </div>
          <div className="fl-key-hint"><kbd>Space</kbd> 快速进入经典任务生涯{masteredTopics > 0 ? ` · 已通过实践点亮 ${masteredTopics} 个百科主题` : ''}</div>
        </div>

        <div className="fl-quick-heading">
          <span><Layers size={13} /> 快捷场景直达 · 载入即进沙盒</span>
          <button type="button" className="fl-link-btn" onClick={() => setShortcutsOpen(true)}>鼠标与快捷键</button>
        </div>
        <div className="fl-quick-grid">
          {QUICK_SCENE_CARDS.map((card) => (
            <button
              key={card.id}
              type="button"
              className="fl-quick-card"
              style={{ '--card-accent': card.accent } as CSSProperties}
              onClick={() => loadQuickScene(card.id, card.name)}
              title={card.description}
            >
              <span className="fl-quick-card__tag">{card.tag}</span>
              <strong>{card.name}</strong>
              <span className="fl-quick-card__arrow"><ArrowRight size={13} /></span>
            </button>
          ))}
        </div>
      </section>

      <aside className="fl-title-fact-card">
        <div className="fl-title-fact-head">
          <span><ShieldCheck size={14} /> 已核验协议红线</span>
          <div className="fl-title-fact-nav">
            <button type="button" onClick={() => setFactIndex((factIndex + RED_LINE_FACTS.length - 1) % RED_LINE_FACTS.length)} aria-label="上一条协议红线"><ChevronLeft size={14} /></button>
            <span>{factIndex + 1}/{RED_LINE_FACTS.length}</span>
            <button type="button" onClick={() => setFactIndex((factIndex + 1) % RED_LINE_FACTS.length)} aria-label="下一条协议红线"><ChevronRight size={14} /></button>
          </div>
        </div>
        <div className="fl-title-fact-tag">{fact.tag}</div>
        <p className="fl-title-fact-text">{fact.text}</p>
        <div className="fl-title-fact-dots">
          {RED_LINE_FACTS.map((f, i) => (
            <button key={f.tag} type="button" className={i === factIndex ? 'is-active' : ''} onClick={() => setFactIndex(i)} aria-label={`查看第 ${i + 1} 条`} />
          ))}
        </div>
        <div className="fl-title-render-info" title={snapshot.rendererString}>
          <span className="fl-dot fl-dot--green" /> {snapshot.rendererString || 'WebGL2 Renderer'} · {snapshot.drawCalls} draws · {snapshot.fps} fps
        </div>
      </aside>
    </div>
  )
}
