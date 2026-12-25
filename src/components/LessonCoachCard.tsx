import type { CSSProperties } from 'react'
import { ArrowRight, BookOpen, Check, GraduationCap, Map as MapIcon, RotateCcw, Sparkles, X } from 'lucide-react'
import { ENCYCLOPEDIA_SECTIONS } from '@/game/content/encyclopedia'
import { LESSONS, getLessonById, getNextLessonId } from '@/game/content/lessons'
import { useUi } from './uiContext'

export default function LessonCoachCard() {
  const { controller, snapshot, openHandbook, openLessonMap, dockCollapsed } = useUi()
  const lesson = snapshot.lesson
  if (!lesson || !lesson.active || !lesson.lessonId) return null
  const def = getLessonById(lesson.lessonId)
  if (!def) return null

  const bottomPx = dockCollapsed ? 52 : 140
  const cardStyle: CSSProperties = {
    position: 'fixed',
    left: '50%',
    transform: 'translateX(-50%)',
    bottom: bottomPx,
    width: 'min(520px, calc(100vw - 40px))',
    zIndex: 45,
    pointerEvents: 'auto',
    borderRadius: 14,
    padding: '13px 16px 11px',
    background: 'linear-gradient(165deg, rgba(10, 24, 40, 0.96), rgba(7, 17, 30, 0.95))',
    backdropFilter: 'blur(14px)',
    WebkitBackdropFilter: 'blur(14px)',
    border: lesson.completedLesson ? '1px solid rgba(52, 211, 153, 0.55)' : '1px solid rgba(56, 242, 208, 0.45)',
    boxShadow: lesson.completedLesson
      ? '0 18px 50px rgba(0,0,0,.5), 0 0 32px rgba(52,211,153,.14)'
      : '0 18px 50px rgba(0,0,0,.5), 0 0 28px rgba(56,242,208,.1)',
  }

  if (lesson.completedLesson) {
    const nextId = getNextLessonId(def.id)
    const nextDef = nextId ? getLessonById(nextId) : undefined
    return (
      <section style={cardStyle} data-testid="lesson-complete-card" aria-label="本课实践完成">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 800, color: '#34d399' }}>
            <GraduationCap size={16} /> 第 {def.index} 课实践毕业 · 已点亮百科图鉴
          </span>
          <button
            type="button"
            className="fl-btn fl-btn--tiny fl-btn--ghost"
            onClick={() => controller.exitLesson()}
            title="关闭教练卡，在当前场景中自由探索"
          >
            <X size={12} /> 自由探索
          </button>
        </div>

        <h3 style={{ margin: '8px 0 6px', fontSize: 15, fontWeight: 800, color: '#f2f8ff' }}>
          你已经亲手验证了「{def.componentTag}」——不用先背百科
        </h3>
        <ul style={{ margin: '0 0 9px', padding: 0, listStyle: 'none', display: 'grid', gap: 4 }}>
          {def.knowledgeGained.map((k, i) => (
            <li key={i} style={{ display: 'flex', gap: 7, alignItems: 'flex-start', fontSize: 12, lineHeight: 1.5, color: '#d5f5e8' }}>
              <Check size={13} style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }} />
              <span>{k}</span>
            </li>
          ))}
        </ul>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 10 }}>
          <span style={{ fontSize: 11, color: '#94b4d8', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <BookOpen size={12} /> 已点亮（原文选读）：
          </span>
          {def.encyclopediaIds.map((secId) => {
            const sec = (ENCYCLOPEDIA_SECTIONS as { id: string; title: string }[]).find((s) => s.id === secId)
            if (!sec) return null
            return (
              <button
                key={secId}
                type="button"
                className="fl-btn fl-btn--tiny fl-btn--secondary"
                style={{ borderColor: 'rgba(52,211,153,.45)', color: '#a7f3d0' }}
                onClick={() => openHandbook(secId)}
                title="打开百科章节查看实践心得与选读原文"
                data-testid={`lesson-open-enc-${secId}`}
              >
                <Sparkles size={11} /> {sec.title.length > 14 ? `${sec.title.slice(0, 13)}…` : sec.title}
              </button>
            )
          })}
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {nextDef ? (
            <button
              type="button"
              className="fl-btn fl-btn--primary"
              style={{ flex: 1, justifyContent: 'center', minHeight: 36, fontSize: 12.5 }}
              onClick={() => controller.startLesson(nextDef.id)}
              data-testid="lesson-next"
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>下一课：{nextDef.title}</span>
              <ArrowRight size={14} style={{ flexShrink: 0 }} />
            </button>
          ) : (
            <button
              type="button"
              className="fl-btn fl-btn--primary"
              style={{ flex: 1, justifyContent: 'center', minHeight: 36, fontSize: 12.5 }}
              onClick={() => { controller.exitLesson(); controller.loadMission('m1-pcie-p2p') }}
              data-testid="lesson-finish-campaign"
            >
              11 课全部完成！去挑战经典八关 <ArrowRight size={14} />
            </button>
          )}
          <button type="button" className="fl-btn fl-btn--secondary" onClick={() => controller.startLesson(def.id)} title="重新练习本课">
            <RotateCcw size={13} /> 再练
          </button>
          <button type="button" className="fl-btn fl-btn--secondary" onClick={openLessonMap} data-testid="lesson-complete-map">
            <MapIcon size={13} /> 学习地图
          </button>
        </div>
      </section>
    )
  }

  const stepIndex = Math.min(lesson.stepIndex, def.steps.length - 1)
  const step = def.steps[stepIndex]
  if (!step) return null

  return (
    <section style={cardStyle} data-testid="lesson-coach-card" aria-label="研习教练卡">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 800, color: '#38f2d0', letterSpacing: 0.3 }}>
          <GraduationCap size={14} /> 研习第 {def.index}/{LESSONS.length} 课 · {def.componentTag}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }} aria-label={`第 ${stepIndex + 1} 步，共 ${def.steps.length} 步`}>
          {def.steps.map((s, i) => (
            <span
              key={i}
              title={s.title}
              style={{
                width: i === stepIndex ? 18 : 7,
                height: 7,
                borderRadius: 999,
                background: i < stepIndex ? '#38f2d0' : i === stepIndex ? '#fbbf24' : 'rgba(148,180,216,.28)',
                transition: 'all .2s',
              }}
            />
          ))}
        </div>
      </div>

      <div style={{ marginTop: 7, display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <strong style={{ fontSize: 14, color: '#f2f8ff' }}>{step.title}</strong>
        <span style={{ fontSize: 10.5, color: '#94b4d8' }}>步骤 {stepIndex + 1}/{def.steps.length}</span>
      </div>
      <p style={{ margin: '5px 0 10px', fontSize: 12.5, lineHeight: 1.65, color: '#d3e3f8' }}>{step.coach}</p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {step.action && (
          <button
            type="button"
            className="fl-btn fl-btn--primary"
            style={{ minHeight: 34, fontSize: 12.5, flex: '1 1 auto', justifyContent: 'center' }}
            onClick={() => controller.runLessonPrimaryAction()}
            data-testid="lesson-primary-action"
          >
            <Sparkles size={13} /> {step.actionLabel || '帮我做这一步'}
          </button>
        )}
        {step.secondary && (
          <button
            type="button"
            className="fl-btn fl-btn--secondary"
            style={{ minHeight: 34, fontSize: 12 }}
            onClick={() => controller.runLessonSecondaryAction()}
            data-testid="lesson-secondary-action"
          >
            {step.secondary.label}
          </button>
        )}
      </div>

      <div style={{ marginTop: 9, paddingTop: 8, borderTop: '1px solid rgba(120,170,255,.12)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 10.5, color: '#8ea8cc' }}>金色菱形指向目标 · 自己在面板/3D 操作也同样过关</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <button type="button" className="fl-btn fl-btn--tiny fl-btn--ghost" onClick={() => controller.skipLessonStep()} data-testid="lesson-skip-step">跳过本步</button>
          <button type="button" className="fl-btn fl-btn--tiny fl-btn--ghost" onClick={() => controller.startLesson(def.id)}>重学</button>
          <button type="button" className="fl-btn fl-btn--tiny fl-btn--ghost" onClick={openLessonMap} data-testid="lesson-open-map">学习地图</button>
          <button type="button" className="fl-btn fl-btn--tiny fl-btn--ghost" onClick={() => controller.exitLesson()} title="退出研习引导，保留当前拓扑自由探索">自由探索</button>
        </div>
      </div>
    </section>
  )
}
