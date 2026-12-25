import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Lightbulb,
  Play,
  RotateCcw,
  ScanLine,
  Star,
  XCircle,
} from 'lucide-react'
import { MISSIONS } from '@/game/content/missions'
import type { MissionDefinition, ObjectiveProgress } from '@/game/model'
import { formatObjectiveValue, objectiveRatio } from './format'
import { useUi } from './uiContext'
import { FoldCard, InlineNotice, Meter } from './uiPrimitives'

function ObjectiveRow({ item }: { item: ObjectiveProgress }) {
  const scopeLabel = item.scope === 'live' ? '实时' : item.scope === 'validation' ? '验收' : item.scope === 'flag' ? '里程碑' : '策略'
  const pendingValidation = item.scope === 'validation' && !item.hasData
  return (
    <div className={`fl-obj-row ${item.passed ? 'is-passed' : ''}`}>
      <div className="fl-obj-row__head">
        <span className="fl-obj-row__icon">
          {item.passed ? <CheckCircle2 size={14} /> : pendingValidation ? <CircleAlert size={13} /> : <span className="fl-radio-dot" />}
        </span>
        <span className="fl-obj-row__label" title={item.metric}>{item.label}</span>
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
                <strong>{m.title}</strong>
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
  const { controller, snapshot, pushNotice } = useUi()
  const [hintText, setHintText] = useState('')
  const missionId = snapshot.mission.missionId
  const missionDef: MissionDefinition | undefined = (MISSIONS as MissionDefinition[]).find((m) => m.id === missionId)

  useEffect(() => {
    setHintText('')
  }, [missionId])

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
  const validationLabel = isVerbsCheck ? '检查任务完成 / 验收' : missionDef.validation.label || '运行验收测试'
  const passedCount = snapshot.mission.objectives.filter((o) => o.passed).length

  return (
    <div className="fl-stack">
      <section className="fl-card fl-mission-brief">
        <div className="fl-mission-meta">
          <span className="fl-mode-badge fl-mode-badge--mission">第 {missionDef.index} / {MISSIONS.length} 关</span>
          <span className="fl-difficulty" title={`难度 ${missionDef.difficulty} / 3`}>
            {[1, 2, 3].map((d) => <Star key={d} size={11} fill={d <= missionDef.difficulty ? 'currentColor' : 'none'} className={d <= missionDef.difficulty ? 'is-filled' : ''} />)}
          </span>
          <span className="fl-mission-score">{snapshot.mission.score} 分</span>
        </div>
        <h3 className="fl-mission-title">{missionDef.title}</h3>
        <div className="fl-mission-subtitle">{missionDef.subtitle}</div>
        <div className="fl-tag-row">{missionDef.tags.map((t) => <span key={t} className="fl-tag">{t}</span>)}</div>
        <p className="fl-body-text">{missionDef.briefing}</p>
        <details className="fl-story-details">
          <summary>背景故事与工程现场</summary>
          <p>{missionDef.story}</p>
        </details>
        {missionDef.goalsText.length > 0 && (
          <div className="fl-goals-box">
            <div className="fl-mini-label">目标清单</div>
            <ol>
              {missionDef.goalsText.map((g, i) => <li key={i}>{g}</li>)}
            </ol>
          </div>
        )}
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

      <section className="fl-validation-box">
        {snapshot.validation.active ? (
          <>
            <div className="fl-validation-running">
              <span className="fl-spinner" /> 验收压测中 {Math.round(snapshot.validation.progress * 100)}%
            </div>
            <Meter ratio={snapshot.validation.progress} tone="cyan" />
            <div className="fl-validation-sub">{snapshot.validation.label || '正在采集稳态指标，请保持流量与拓扑稳定…'}</div>
            <button type="button" className="fl-btn fl-btn--danger-ghost fl-btn--block" onClick={controller.cancelValidation}>
              <XCircle size={14} /> 中止验收
            </button>
          </>
        ) : (
          <button type="button" className="fl-btn fl-btn--primary fl-btn--validate" onClick={controller.runMissionValidation} title="运行关卡验收流程并检查全部目标条件">
            <Play size={16} fill="currentColor" /> {validationLabel}
          </button>
        )}

        <div className="fl-btn-row fl-btn-row--spaced">
          <button
            type="button"
            className="fl-btn fl-btn--secondary fl-flex-1"
            onClick={() => {
              const text = controller.useHint()
              setHintText(text)
            }}
            title="消耗一次提示次数，显示针对当前关卡的调优提示"
          >
            <Lightbulb size={13} /> 使用提示 ({snapshot.mission.hintsUsed})
          </button>
          <button type="button" className="fl-btn fl-btn--secondary" onClick={controller.restartMission} title="按关卡初始预设重置拓扑与策略">
            <RotateCcw size={13} /> 重置本关
          </button>
        </div>
        {hintText && <InlineNotice tone="info"><Lightbulb size={13} /> <span>{hintText}</span></InlineNotice>}

        <div className="fl-btn-row fl-btn-row--spaced">
          <button type="button" className="fl-btn fl-btn--ghost fl-flex-1" onClick={() => prev && controller.loadMission(prev.id)} title={`上一关：${prev?.title}`}>
            <ChevronLeft size={13} /> 上一关
          </button>
          <button type="button" className="fl-btn fl-btn--ghost fl-flex-1" onClick={() => next && controller.loadMission(next.id)} title={`下一关：${next?.title}`}>
            下一关 <ChevronRight size={13} />
          </button>
        </div>
        {snapshot.mission.failureReason && <InlineNotice tone="warn">{snapshot.mission.failureReason}</InlineNotice>}
        <div className="fl-center-link">
          <button type="button" className="fl-link-btn" onClick={controller.exitToTitle}>返回标题界面</button>
        </div>
      </section>

      <MissionMap />
      <DiagnosisCard />
    </div>
  )
}
