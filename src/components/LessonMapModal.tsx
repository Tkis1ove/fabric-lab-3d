import { BookOpen, Check, GraduationCap, Play, Sparkles } from 'lucide-react'
import Modal from './Modal'
import { ENCYCLOPEDIA_SECTIONS } from '@/game/content/encyclopedia'
import { LESSONS, type LessonDefinition } from '@/game/content/lessons'
import { useUi } from './uiContext'

const GROUPS: { key: LessonDefinition['group']; subtitle: string }[] = [
  { key: '机内核心组件', subtitle: '先认识机箱里的 GPU、CPU/内存、PCIe Switch 与网卡：数据还没出机箱之前发生了什么。' },
  { key: '跨机网络硬件', subtitle: '把两台机器连起来：IB Leaf、Subnet Manager（LID/LFT）到 Leaf-Spine 多跳组网。' },
  { key: '协议与拥塞控制', subtitle: '看懂为什么拥塞、为什么丢包：RoCE 无损三件套、RDMA QP/Verbs 到 NCCL 机内集合通信。' },
]

export default function LessonMapModal({ onClose }: { onClose: () => void }) {
  const { controller, snapshot, openHandbook } = useUi()
  const completed = new Set(snapshot.lesson?.completedLessons ?? [])
  const masteryCount = Object.keys(snapshot.practiceMastery || {}).length
  const encCount = (ENCYCLOPEDIA_SECTIONS as { id: string }[]).length
  const nextRecommended = LESSONS.find((l) => !completed.has(l.id)) ?? LESSONS[0]

  const start = (id: string) => {
    controller.startLesson(id)
    onClose()
  }

  return (
    <Modal
      title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><GraduationCap size={20} /> 动手研习之路 · 学习地图</span>}
      subtitle="不用先读百科：一课只学一个组件/机制，在 3D 场景里亲手做会它，自动点亮对应的百科图鉴"
      onClose={onClose}
      width={960}
      headerExtra={<span className="fl-badge fl-badge--cyan">已通过实践点亮 {masteryCount} 个百科主题</span>}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap', padding: '11px 14px', borderRadius: 11, background: 'rgba(56,242,208,.06)', border: '1px solid rgba(56,242,208,.24)', marginBottom: 16 }}>
        <div style={{ fontSize: 12.5, color: '#d6e6ff', lineHeight: 1.6 }}>
          <strong style={{ color: '#38f2d0' }}>规则只有一条：动手做，而不是先背。</strong>
          <div style={{ color: '#9fbad9', fontSize: 12 }}>
            每步只有一两句提示，可点按钮也可自己在 3D/面板里操作；推荐顺序进阶，也可以直接挑感兴趣的课。当前已通过实践点亮 {masteryCount} 个百科章节（全书共 {encCount} 章，原文随时可查）。
          </div>
        </div>
        <button type="button" className="fl-btn fl-btn--primary" onClick={() => start(nextRecommended.id)} data-testid="lesson-map-continue">
          <Play size={14} fill="currentColor" /> {completed.size === 0 ? '从第 1 课：一块 GPU 开始' : `继续研习：第 ${nextRecommended.index} 课`}
        </button>
      </div>

      {GROUPS.map((g) => {
        const list = LESSONS.filter((l) => l.group === g.key)
        if (!list.length) return null
        return (
          <section key={g.key} style={{ marginBottom: 16 }}>
            <div style={{ marginBottom: 8 }}>
              <h3 style={{ margin: 0, fontSize: 13.5, color: '#ecf4ff', fontWeight: 800 }}>{g.key}</h3>
              <p style={{ margin: '3px 0 0', fontSize: 11.5, color: '#94b4d8' }}>{g.subtitle}</p>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(285px, 1fr))', gap: 10 }}>
              {list.map((l) => {
                const done = completed.has(l.id)
                return (
                  <div
                    key={l.id}
                    data-testid={`lesson-card-${l.id}`}
                    style={{
                      display: 'flex', flexDirection: 'column', gap: 7, padding: '11px 12px', borderRadius: 11,
                      background: done ? 'linear-gradient(160deg, rgba(16,48,44,.5), rgba(10,22,36,.9))' : 'rgba(14,26,44,.86)',
                      border: done ? '1px solid rgba(52,211,153,.38)' : '1px solid rgba(120,170,255,.16)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span style={{ fontFamily: 'var(--fl-mono)', fontSize: 11, fontWeight: 700, color: done ? '#34d399' : '#38f2d0' }}>
                        第 {String(l.index).padStart(2, '0')} 课 · {l.componentTag}
                      </span>
                      {done && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 10.5, fontWeight: 700, color: '#34d399' }}>
                          <Check size={12} /> 已掌握
                        </span>
                      )}
                    </div>
                    <strong style={{ fontSize: 13.5, color: '#f0f7ff', lineHeight: 1.35 }}>{l.title}</strong>
                    <p style={{ margin: 0, fontSize: 11.5, color: '#b7cbe8', lineHeight: 1.55, flex: 1 }}>{l.tagline}</p>
                    <div style={{ fontSize: 11, color: done ? '#a7f3d0' : '#8ea8cc', lineHeight: 1.45 }}>
                      {done ? `✓ ${l.knowledgeGained[0]}` : `学完点亮：${l.encyclopediaIds.length} 个百科图鉴章节`}
                    </div>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 2 }}>
                      <button
                        type="button"
                        className={`fl-btn fl-btn--tiny ${done ? 'fl-btn--secondary' : 'fl-btn--primary'}`}
                        style={{ flex: 1, justifyContent: 'center', minHeight: 28, fontSize: 12 }}
                        onClick={() => start(l.id)}
                        data-testid={`lesson-start-${l.id}`}
                      >
                        <Play size={12} fill="currentColor" /> {done ? '再练一次' : '开始这一课'}
                      </button>
                      {l.encyclopediaIds[0] && (
                        <button
                          type="button"
                          className="fl-btn fl-btn--tiny fl-btn--ghost"
                          title="查看本课关联的百科章节（选读参考）"
                          onClick={() => { onClose(); openHandbook(l.encyclopediaIds[0]) }}
                        >
                          <BookOpen size={12} /> {done ? '看已点亮图鉴' : '百科参考'}
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#8ea8cc', paddingTop: 4 }}>
        <Sparkles size={13} style={{ color: '#fbbf24' }} />
        喜欢挑战？标题页「经典任务生涯」的 8 个综合故障/架构关卡与自由沙盒全部保留，研习课里学到的每个组件都会在那里用上。
      </div>
    </Modal>
  )
}
