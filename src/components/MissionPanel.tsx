import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Lightbulb,
  Play,
  RotateCcw,
  ScanLine,
  Sliders,
  Star,
  XCircle,
} from 'lucide-react'
import { MISSIONS, stripMissionOrdinal } from '@/game/content/missions'
import type { MissionDefinition, ObjectiveProgress } from '@/game/model'
import { formatObjectiveValue, objectiveRatio } from './format'
import { useUi } from './uiContext'
import { FoldCard, InlineNotice, Meter } from './uiPrimitives'
import { requestTrafficPolicySectionOpen } from './TrafficPolicySection'

const STRONG_STYLE = { color: '#e2f5ff', fontWeight: 600 } as const
const CODE_STYLE = {
  fontSize: '0.92em',
  padding: '0 4px',
  borderRadius: 4,
  background: 'rgba(56,189,248,0.12)',
  color: '#7dd3fc',
  fontFamily: 'ui-monospace, SFMono-Regular, monospace',
} as const

function renderCodeSpans(chunk: string, keyBase: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const codeRe = /`([^`]+)`/g
  let last = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = codeRe.exec(chunk)) !== null) {
    if (m.index > last) {
      nodes.push(<Fragment key={`${keyBase}-t${i}`}>{chunk.slice(last, m.index)}</Fragment>)
    }
    nodes.push(<code key={`${keyBase}-c${i}`} style={CODE_STYLE}>{m[1]}</code>)
    last = codeRe.lastIndex
    i++
  }
  if (last < chunk.length) {
    nodes.push(<Fragment key={`${keyBase}-tend`}>{chunk.slice(last)}</Fragment>)
  }
  return nodes
}

/** Render inline Markdown (**bold**, `code`, including backticks nested inside bold) without dangerouslySetInnerHTML. */
export function renderInlineMd(text: string, keyPrefix: string): ReactNode {
  if (!text) return null
  const nodes: ReactNode[] = []
  const boldRe = /\*\*([\s\S]+?)\*\*/g
  let last = 0
  let m: RegExpExecArray | null
  let k = 0
  while ((m = boldRe.exec(text)) !== null) {
    if (m.index > last) {
      nodes.push(<Fragment key={`${keyPrefix}-p${k}`}>{renderCodeSpans(text.slice(last, m.index), `${keyPrefix}-p${k}`)}</Fragment>)
    }
    nodes.push(<strong key={`${keyPrefix}-b${k}`} style={STRONG_STYLE}>{renderCodeSpans(m[1], `${keyPrefix}-b${k}`)}</strong>)
    last = boldRe.lastIndex
    k++
  }
  if (last < text.length) {
    nodes.push(<Fragment key={`${keyPrefix}-pend`}>{renderCodeSpans(text.slice(last), `${keyPrefix}-pend`)}</Fragment>)
  }
  return nodes
}

function ObjectiveRow({ item }: { item: ObjectiveProgress }) {
  const scopeLabel = item.scope === 'live' ? '实时' : item.scope === 'validation' ? '验收' : item.scope === 'flag' ? '里程碑' : '策略'
  const pendingValidation = item.scope === 'validation' && !item.hasData
  return (
    <div className={`fl-obj-row ${item.passed ? 'is-passed' : ''}`}>
      <div className="fl-obj-row__head">
        <span className="fl-obj-row__icon">
          {item.passed ? <CheckCircle2 size={14} /> : pendingValidation ? <CircleAlert size={13} /> : <span className="fl-radio-dot" />}
        </span>
        <span className="fl-obj-row__label" title={item.metric}>{renderInlineMd(item.label, `obj-${item.metric}`)}</span>
        <span className="fl-obj-scope">{scopeLabel}</span>
      </div>
      <div className="fl-obj-row__status">
        {item.scope === 'flag' ? (
          <span className={`fl-badge ${item.passed ? 'fl-badge--green' : 'fl-badge--muted'}`}>{item.passed ? '已完成' : '未完成'}</span>
        ) : pendingValidation ? (
          <span className="fl-badge fl-badge--amber">待验收</span>
        ) : item.scope === 'policy' ? (
          <span className="fl-policy-obj-status">
            <span className={`fl-badge ${item.passed ? 'fl-badge--green' : 'fl-badge--muted'}`}>{item.passed ? '即时已满足' : '即时未满足'}</span>
            <span className="fl-obj-values">{formatObjectiveValue(item.current, item.unit)} <em>{item.op}</em> {formatObjectiveValue(item.target, item.unit)}</span>
          </span>
        ) : (
          <span className="fl-obj-values">{formatObjectiveValue(item.current, item.unit)} <em>{item.op}</em> {formatObjectiveValue(item.target, item.unit)}</span>
        )}
      </div>
      <Meter ratio={objectiveRatio(item.current, item.target, item.op, item.passed)} tone={item.passed ? 'green' : item.scope === 'policy' ? 'blue' : 'cyan'} />
    </div>
  )
}

function MissionMap({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const { controller, snapshot } = useUi()
  const sorted: MissionDefinition[] = [...MISSIONS].sort((a, b) => a.index - b.index)
  return (
    <FoldCard title="八关任务地图" subtitle="全部开放选学 · 星级自动存档" defaultOpen={defaultOpen} badge={<span className="fl-count-pill">{sorted.length}</span>}>
      <div className="fl-mission-map">
        {sorted.map((m: MissionDefinition) => {
          const rec = snapshot.missionRecords[m.id]
          const active = snapshot.mode === 'mission' && snapshot.mission.missionId === m.id
          return (
            <button
              key={m.id}
              type="button"
              className={`fl-mission-map-item ${active ? 'is-active' : ''}`}
              onClick={() => controller.loadMission(m.id)}
              title={`${m.subtitle}\n点击进入该关（当前策略拓扑将按关卡预设重置）`}
            >
              <span className="fl-mission-num">{String(m.index).padStart(2, '0')}</span>
              <span className="fl-mission-map-text">
                <strong>{stripMissionOrdinal(m.title)}</strong>
                <small>{m.subtitle}</small>
              </span>
              <span className="fl-mini-stars">
                {[1, 2, 3].map((s) => <Star key={s} size={10} className={rec && rec.stars >= s ? 'is-filled' : ''} fill={rec && rec.stars >= s ? 'currentColor' : 'none'} />)}
              </span>
            </button>
          )
        })}
      </div>
    </FoldCard>
  )
}

function DiagnosisCard() {
  const { controller, snapshot } = useUi()
  return (
    <div className="fl-subcard">
      <div className="fl-subcard__head">
        <strong><ScanLine size={13} /> 拓扑诊断扫描</strong>
        <span className="fl-mono-dim">{snapshot.flags.diagScanned ? '已扫描' : '未运行'}</span>
      </div>
      <p className="fl-note-text">自动检查断链、孤立 GPU/HCA、LFT 缺失与路由可达性，对应部分关卡里程碑。</p>
      <button type="button" className="fl-btn fl-btn--secondary fl-btn--block" onClick={controller.runDiagnosticScan}>
        <ScanLine size={13} /> 运行 ibdiagnet / 拓扑诊断
      </button>
      {snapshot.diagnosisProgress > 0 && snapshot.diagnosisProgress < 1 && (
        <div className="fl-mini-progress"><span style={{ width: `${snapshot.diagnosisProgress * 100}%` }} /></div>
      )}
      {snapshot.diagnosisReport && <pre className="fl-report-box">{snapshot.diagnosisReport}</pre>}
    </div>
  )
}

export default function MissionPanel() {
  const { controller, snapshot, openLeft, openRight } = useUi()
  const [hints, setHints] = useState<string[]>([])
  const hintText = hints[hints.length - 1] ?? ''
  const scrollTimersRef = useRef<number[]>([])
  const missionId = snapshot.mission.missionId
  const missionDef: MissionDefinition | undefined = (MISSIONS as MissionDefinition[]).find((m) => m.id === missionId)

  useEffect(() => {
    setHints([])
  }, [missionId])

  useEffect(() => {
    const timers = scrollTimersRef.current
    return () => {
      timers.forEach((id) => window.clearTimeout(id))
      timers.length = 0
    }
  }, [])

  if (snapshot.mode !== 'mission' || !missionDef) {
    return (
      <div className="fl-stack">
        <div className="fl-card fl-mission-brief">
          <div className="fl-card-kicker">SANDBOX MODE</div>
          <h3>自由拓扑沙盒进行中</h3>
          <p className="fl-body-text">沙盒内可自由搭建拓扑、压测 P2P 与集合通信、注入故障和实验 RDMA Verbs。选择下方任一关卡即可进入带验收条件的任务模式。</p>
          <div className="fl-btn-row">
            <button type="button" className="fl-btn fl-btn--primary" onClick={() => controller.enterPlay('mission', MISSIONS[0]?.id)}>
              <Play size={14} /> 从第 1 关开始
            </button>
          </div>
        </div>
        <MissionMap defaultOpen />
        <DiagnosisCard />
      </div>
    )
  }

  const sorted: MissionDefinition[] = [...MISSIONS].sort((a, b) => a.index - b.index)
  const idx = Math.max(0, sorted.findIndex((m: MissionDefinition) => m.id === missionDef.id))
  const prev = sorted[(idx + sorted.length - 1) % sorted.length]
  const next = sorted[(idx + 1) % sorted.length]
  const allFlag = missionDef.objectives.length > 0 && missionDef.objectives.every((o) => o.scope === 'flag')
  const isVerbsCheck = missionDef.id === 'm3-verbs-ignite' || missionDef.validation.kind === 'verbs' || allFlag
  const rawValidationLabel = missionDef.validation.label || '运行验收测试'
  const validationLabel = isVerbsCheck
    ? '检查任务完成 / 验收'
    : rawValidationLabel.includes('验收') ? rawValidationLabel : `运行验收：${rawValidationLabel}`
  const passedCount = snapshot.mission.objectives.filter((o) => o.passed).length

  const policyObjectiveBlob = [
    ...missionDef.objectives.map((o) => `${o.metric} ${o.label}`),
    ...snapshot.mission.objectives.map((o) => `${o.metric} ${o.label}`),
  ].join(' ')
  const showPolicyShortcut =
    missionId === 'm4-pfc-dcqcn' ||
    missionId === 'm5-ecmp-entropy' ||
    missionId === 'm8-diy-architect' ||
    /pfcEnabled|ecnEnabled|kmin|xoff/i.test(policyObjectiveBlob)

  const openPolicyPanel = () => {
    scrollTimersRef.current.forEach((id) => window.clearTimeout(id))
    scrollTimersRef.current = []
    requestTrafficPolicySectionOpen()
    openLeft('traffic')
    const t1 = window.setTimeout(() => {
      document.querySelector('[data-policy-section]')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 120)
    // Safety net: if smooth scroll was interrupted or panel mounted late, snap it into view before user looks away
    const t2 = window.setTimeout(() => {
      const head = Array.from(document.querySelectorAll('.fl-left-panel .fl-fold__head')).find((el) => el.textContent?.includes('路由、拥塞与网络制式'))
      if (head) {
        const r = head.getBoundingClientRect()
        if (r.top < 60 || r.top > 700) {
          document.querySelector('[data-policy-section]')?.scrollIntoView({ behavior: 'auto', block: 'start' })
        }
      }
    }, 650)
    scrollTimersRef.current.push(t1, t2)
  }

  const openBackboneBuilder = () => {
    openLeft('build')
    const t = window.setTimeout(() => {
      document.querySelector('[data-backbone-builder]')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 150)
    scrollTimersRef.current.push(t)
  }

  const isDiagnosisMission = missionId === 'm6-fail-slow' || missionDef.objectives.some((o) => o.metric === 'flag.diagScanned')
  const abnormalLinks = snapshot.topology.links.filter((l) => l.status !== 'up' || l.health < 0.99 || (l.ber ?? 0) > 1e-6)

  return (
    <div className="fl-stack">
      <section className="fl-card fl-mission-brief" style={{ padding: '8px 10px' }}>
        <div className="fl-mission-meta">
          <span className="fl-mode-badge fl-mode-badge--mission">第 {missionDef.index} / {MISSIONS.length} 关</span>
          <span className="fl-difficulty" title={`难度 ${missionDef.difficulty} / 3`}>
            {[1, 2, 3].map((d) => <Star key={d} size={11} fill={d <= missionDef.difficulty ? 'currentColor' : 'none'} className={d <= missionDef.difficulty ? 'is-filled' : ''} />)}
          </span>
          <span className="fl-mission-score">{snapshot.mission.score} 分</span>
        </div>
        <h3 className="fl-mission-title" style={{ margin: '5px 0 2px', fontSize: 14 }}>{stripMissionOrdinal(missionDef.title)}</h3>
        <div className="fl-mission-subtitle">{renderInlineMd(missionDef.subtitle, 'mission-subtitle')}</div>
        <div className="fl-tag-row" style={{ marginTop: 5 }}>{missionDef.tags.map((t) => <span key={t} className="fl-tag">{t}</span>)}</div>

        <div className="fl-validation-box" style={{ marginTop: 8, padding: 8 }}>
          {snapshot.validation.active ? (
            <>
              <div className="fl-validation-running">
                <span className="fl-spinner" /> 验收压测中 {Math.round(snapshot.validation.progress * 100)}%
              </div>
              <Meter ratio={snapshot.validation.progress} tone="cyan" />
              <div className="fl-validation-sub">{renderInlineMd(snapshot.validation.label || '正在采集稳态指标，请保持流量与拓扑稳定…', 'val-label')}</div>
              <button type="button" className="fl-btn fl-btn--danger-ghost fl-btn--block" onClick={controller.cancelValidation}>
                <XCircle size={14} /> 中止验收
              </button>
            </>
          ) : (
            <button
              type="button"
              className="fl-btn fl-btn--primary fl-btn--validate"
              style={{ width: '100%', whiteSpace: 'normal', lineHeight: 1.3 }}
              onClick={controller.runMissionValidation}
              title="运行关卡验收流程并检查全部目标条件"
            >
              <Play size={15} fill="currentColor" /> {validationLabel}
            </button>
          )}

          <div className="fl-btn-row fl-btn-row--spaced" style={{ marginTop: 7 }}>
            <button
              type="button"
              className="fl-btn fl-btn--secondary fl-flex-1"
              onClick={() => {
                const text = controller.useHint()
                setHints((prev) => (prev[prev.length - 1] === text ? prev : [...prev, text]))
              }}
              title="消耗一次提示次数，显示针对当前关卡的调优提示"
            >
              <Lightbulb size={13} /> 使用提示 ({snapshot.mission.hintsUsed})
            </button>
            <button type="button" className="fl-btn fl-btn--secondary" onClick={controller.restartMission} title="按关卡初始预设重置拓扑与策略">
              <RotateCcw size={13} /> 重置本关
            </button>
          </div>
          {hintText && (
            <InlineNotice tone="info">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
                {hints.map((h, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                    <Lightbulb size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                    <span>{renderInlineMd(h, `hint-${i}`)}</span>
                  </div>
                ))}
              </div>
            </InlineNotice>
          )}
          {snapshot.mission.failureReason && <InlineNotice tone="warn">{renderInlineMd(snapshot.mission.failureReason, 'failure-reason')}</InlineNotice>}
        </div>

        {missionDef.costBudget !== undefined && (
          <div className="fl-budget-row" title="拓扑成本积分预算，超过预算可能影响星级或验收条件">
            <span>成本预算</span>
            <strong className={snapshot.topologySummary.costCredits > missionDef.costBudget ? 'fl-text-red' : ''}>
              {snapshot.topologySummary.costCredits} / {missionDef.costBudget}
            </strong>
          </div>
        )}
      </section>

      <section className="fl-card">
        <div className="fl-card-head">
          <strong>实时目标进度</strong>
          <span className={`fl-badge ${passedCount === snapshot.mission.objectives.length ? 'fl-badge--green' : 'fl-badge--cyan'}`}>
            {passedCount} / {snapshot.mission.objectives.length}
          </span>
        </div>
        <div className="fl-obj-list">
          {snapshot.mission.objectives.map((item, i) => <ObjectiveRow key={`${item.metric}-${i}`} item={item} />)}
        </div>
      </section>

      {isDiagnosisMission && (
        <section className="fl-card" style={{ borderColor: 'rgba(56, 242, 210, 0.4)' }} data-testid="diagnosis-quick-card">
          <div className="fl-card-head"><strong>故障定位与链路修复</strong><ScanLine size={14} /></div>
          <p className="fl-note-text" style={{ margin: '4px 0 8px' }}>① 点下方按钮完成扫描（点亮里程碑）→ ② 点黄色异常链路 chip 打开检查器 → ③ 点顶部主色「立即恢复健康」按钮。</p>
          <button type="button" className="fl-btn fl-btn--primary fl-btn--block" onClick={controller.runDiagnosticScan}>
            <ScanLine size={13} /> 运行诊断扫描定位故障链路
          </button>
          {snapshot.diagnosisProgress > 0 && snapshot.diagnosisProgress < 1 && (
            <div className="fl-mini-progress" style={{ marginTop: 6 }}><span style={{ width: `${snapshot.diagnosisProgress * 100}%` }} /></div>
          )}
          {abnormalLinks.length > 0 ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              {abnormalLinks.map((l) => {
                const la = snapshot.topology.devices.find((d) => d.id === l.a)?.label || l.a
                const lb = snapshot.topology.devices.find((d) => d.id === l.b)?.label || l.b
                return (
                  <button key={l.id} type="button" className="fl-btn fl-btn--tiny fl-btn--secondary" style={{ borderColor: 'rgba(251,191,36,0.6)', color: '#fcd34d' }}
                    onClick={() => { controller.selectLink(l.id); openRight('inspect'); }}
                    title={`打开 ${la} ↔ ${lb} 链路检查器并恢复健康`}>
                    ⚠ {la} ↔ {lb}（health {Math.round(l.health * 100)}%）
                  </button>
                )
              })}
            </div>
          ) : (
            <InlineNotice tone="success"><span style={{ fontSize: 11 }}>当前异常链路数 = 0（所有链路 health 与状态正常）。</span></InlineNotice>
          )}
          {snapshot.diagnosisReport && (
            <pre className="fl-report-box" style={{ maxHeight: 200, overflowY: 'auto', marginTop: 8, fontSize: 10.5, whiteSpace: 'pre-wrap' }}>{snapshot.diagnosisReport}</pre>
          )}
        </section>
      )}

      {missionId === 'm8-diy-architect' && (
        <button
          type="button"
          className="fl-btn fl-btn--secondary fl-btn--block"
          style={{ fontWeight: 600, borderColor: 'rgba(56, 242, 208, 0.45)', background: 'rgba(56, 242, 208, 0.10)', color: '#a7f3d0' }}
          onClick={openBackboneBuilder}
          title="切换到搭建页并滚到「骨干拓扑一键构建」卡片"
        >
          <Sliders size={14} /> 去搭建页一键生成骨干
        </button>
      )}

      {showPolicyShortcut && missionId !== 'm8-diy-architect' && (
        <button
          type="button"
          className="fl-btn fl-btn--secondary fl-btn--block"
          style={{ fontWeight: 600, borderColor: 'rgba(56, 242, 208, 0.45)', background: 'rgba(56, 242, 208, 0.10)', color: '#a7f3d0' }}
          onClick={openPolicyPanel}
          title={missionId === 'm5-ecmp-entropy' ? '展开路由模式、QP 数与 Hash Seed 参数区域' : '切换到流量页并展开 PFC / ECN / DCQCN 拥塞控制参数面板'}
        >
          <Sliders size={14} /> {missionId === 'm5-ecmp-entropy' ? '打开路由与 ECMP / QP 熵设置' : '打开 PFC / ECN / DCQCN 参数面板'}
        </button>
      )}

      <FoldCard title="详细目标说明与背景故事" subtitle="任务简报 · 背景故事 · 目标清单" defaultOpen={false}>
        <div className="fl-mini-label">任务简报</div>
        <p className="fl-body-text" style={{ margin: '4px 0 6px' }}>{renderInlineMd(missionDef.briefing, 'briefing')}</p>
        <details className="fl-story-details">
          <summary>背景故事与工程现场</summary>
          <p>{renderInlineMd(missionDef.story, 'story')}</p>
        </details>
        {missionDef.goalsText.length > 0 && (
          <details className="fl-story-details" style={{ marginTop: 8 }}>
            <summary>目标清单（{missionDef.goalsText.length} 条详细说明）</summary>
            <div className="fl-goals-box">
              <ol>
                {missionDef.goalsText.map((g, i) => <li key={i}>{renderInlineMd(g, `goal-${i}`)}</li>)}
              </ol>
            </div>
          </details>
        )}
      </FoldCard>

      <section className="fl-validation-box" style={{ background: 'rgba(15, 23, 42, 0.45)', borderColor: 'rgba(120, 170, 255, 0.14)' }}>
        <div className="fl-btn-row fl-btn-row--spaced" style={{ marginTop: 0 }}>
          <button type="button" className="fl-btn fl-btn--ghost fl-flex-1" onClick={() => prev && controller.loadMission(prev.id)} title={`上一关：${prev?.title}`}>
            <ChevronLeft size={13} /> 上一关
          </button>
          <button type="button" className="fl-btn fl-btn--ghost fl-flex-1" onClick={() => next && controller.loadMission(next.id)} title={`下一关：${next?.title}`}>
            下一关 <ChevronRight size={13} />
          </button>
        </div>
        <div className="fl-center-link">
          <button type="button" className="fl-link-btn" onClick={controller.exitToTitle}>返回标题界面</button>
        </div>
      </section>

      <MissionMap />
      <DiagnosisCard />
    </div>
  )
}
