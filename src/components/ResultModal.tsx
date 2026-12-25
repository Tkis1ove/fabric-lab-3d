import { useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  FlaskConical,
  Lightbulb,
  RotateCcw,
  Sparkles,
  Star,
  Trophy,
  Wrench,
  XCircle,
} from 'lucide-react'
import { MISSIONS } from '@/game/content/missions'
import { ENCYCLOPEDIA_SECTIONS } from '@/game/content/encyclopedia'
import type { EncyclopediaSection } from '@/game/contracts'
import type { MissionDefinition, ObjectiveProgress, ResultModalData } from '@/game/model'
import { formatObjectiveValue } from './format'
import Modal from './Modal'
import { useUi } from './uiContext'

function buildTuningTips(unmet: ObjectiveProgress[]): string[] {
  const tips: string[] = []
  for (const o of unmet) {
    const m = o.metric
    if (/gdr|staging|pcieDirect/i.test(m)) {
      tips.push('GDR / PCIe 直连占比不达标：在「流量 → NCCL」开启 GPUDirect (`gdr`)，检查 NIC 是否挂在与目标 GPU 同一 PCIe Switch / NUMA 下，并将 IOMMU 设为 `pt`、关闭不必要的 ACS Redirect 以消除主机内存 bounce。')
    } else if (/pxn/i.test(m) || m === 'policy.pxn') {
      tips.push('PXN 条件未满足：在 NCCL 开关中启用 `PXN`，让跨轨道流量先经本机 NVLink/NVSwitch 转到与目标 Rail 对齐的 HCA，避免跨 NUMA 与错误上行。')
    } else if (/smSweep|lft/i.test(m) || m === 'policy.smEnabled') {
      tips.push('IB 子网尚未完成 SM 扫描：按 `U` 或点「流量 → 路由与制式 → 运行 Subnet Manager」，等待 LID 分配和 LFT 转发表下发完成后再发流量。')
    } else if (/pfcPause|maxQueue/i.test(m)) {
      tips.push(`队列/PFC 指标偏高（当前 ${formatObjectiveValue(o.current, o.unit)}，目标 ${o.op} ${formatObjectiveValue(o.target, o.unit)}）：开启 ECN 与 DCQCN/CC 并让 kmax 小于 xoff（例如 kmin=1, kmax=8, xoff=20），避免纯 PFC 把拥塞扩散到无关端口。`)
    } else if (/jain|mmr|fairShare/i.test(m)) {
      tips.push('多流公平性不足：尝试提高每连接 QP 数（如 8~16）、启用分层独立 Hash Seed 与 E-ECMP 路由；若使用逐包喷洒请确认已开启 SuperNIC 乱序重排，避免 Go-Back-N 重传拉低慢流。')
    } else if (/retrans|cnp/i.test(m)) {
      tips.push('重传或拥塞反馈异常：检查是否误开了「CNP 反馈阻断」或链路 BER/Flap 故障；RoCE 下恢复 CNP 高优先级与 ECN/CC 闭环，必要时切换路由策略减少乱序。')
    } else if (/algbw|busbw|wireReduction|stepTime|smOccupancy/i.test(m)) {
      tips.push('集合通信带宽/线速缩减未达标：确认所选算法有硬件支撑（NVLS 需 NVSwitch 域、SHARP 需 IB 网络且开启 sharp），打开拓扑感知 Rank 排序，大消息切到 Simple 协议并观察 wire GB/s 是否真正下降。')
    } else if (/verbs|oob|qpBoth|verbsSaw|verbsClean|verbsRecovered/i.test(m)) {
      tips.push('Verbs 里程碑未完成：到右侧「Verbs」Tab 完成带外名片交换，确认 B 端 RQ 已投递 Recv WQE（Send 需要），再推进两端到 RTS；故意触发错误后要 ERR→RESET 并重新建连。')
    } else if (/unhealthyLinks|faultsFixed/i.test(m)) {
      tips.push('拓扑存在健康链路未恢复：在检查器故障卡片或搭建页问题列表逐一定位 status/health 异常的链路，执行「100% 正常 / recover」修复。')
    } else if (/costCredits/i.test(m)) {
      tips.push('成本积分超出目标：尝试用更高收敛比（如 2:1）或更少 Spine 层重建骨干，减少跨轨光模块与交换芯片数量，但注意同时满足带宽目标。')
    } else if (o.scope === 'validation' && !o.hasData) {
      tips.push('验收型指标还没有有效采样：先按任务设定的算法/消息大小发起流量，再点击「运行验收测试」，等待压测进度到 100%。')
    } else {
      tips.push(`条件「${o.label}」当前为 ${o.hasData ? formatObjectiveValue(o.current, o.unit) : '无数据'}，目标 ${o.op} ${formatObjectiveValue(o.target, o.unit)}：在左侧「搭建 / 流量」面板逐项调整对应策略与端点拓扑后重新测量。`)
    }
    if (tips.length >= 3) break
  }
  if (tips.length < 2) {
    const extra = '先对照「八关任务地图」旁的实时目标列表，把灰色/黄色项逐条变绿；只有 scope=验收 的指标需要点验收压测生成。'
    if (!tips.includes(extra)) tips.push(extra)
  }
  return tips.slice(0, 3)
}

function findRelatedSectionId(keywords: string[]): string | null {
  const sections = ENCYCLOPEDIA_SECTIONS as EncyclopediaSection[]
  if (!sections.length) return null
  const terms = keywords.map((k) => k.toLowerCase()).filter((k) => k.length >= 2)
  let best: EncyclopediaSection | null = null
  let bestScore = 0
  for (const s of sections) {
    const title = s.title.toLowerCase()
    const sub = s.subtitle.toLowerCase()
    const tags = s.tags.join(' ').toLowerCase()
    let score = 0
    for (const t of terms) {
      if (title.includes(t)) score += 5
      if (tags.includes(t)) score += 3
      if (sub.includes(t)) score += 2
    }
    if (score > bestScore) { bestScore = score; best = s }
  }
  return (best || sections[0]).id
}

export default function ResultModal() {
  const { controller, snapshot, openHandbook } = useUi()
  const [showRef, setShowRef] = useState(false)

  const missionDef: MissionDefinition | undefined = (MISSIONS as MissionDefinition[]).find((m) => m.id === snapshot.mission.missionId)
  const raw = snapshot.resultModal
  const fallback: ResultModalData = {
    outcome: snapshot.mission.status === 'success' ? 'victory' : 'failure',
    title: snapshot.mission.status === 'success' ? '任务验收通过' : '任务验收未达标',
    subtitle: snapshot.mission.failureReason || (snapshot.mission.status === 'success' ? '所有目标均已达成' : '部分目标尚未满足'),
    score: snapshot.mission.score,
    stars: snapshot.mission.stars,
    lessons: missionDef?.knowledge || [],
    objectives: snapshot.mission.objectives,
  }
  const data = raw || fallback
  const isVictory = data.outcome === 'victory' || data.outcome === 'sandbox'
  const unmet = data.objectives.filter((o) => !o.passed)
  const lessons = data.lessons.length ? data.lessons : (missionDef?.knowledge || [])
  const tuningTips = !isVictory ? buildTuningTips(unmet.length ? unmet : data.objectives) : []

  const keywords = [
    ...(missionDef?.tags || []),
    ...(missionDef?.title.split(/[\s·—-]+/) || []),
    missionDef?.presetId.replace(/-/g, ' ') || '',
  ]
  const relatedSectionId = findRelatedSectionId(keywords)

  return (
    <Modal
      title={data.title}
      subtitle={data.subtitle}
      icon={isVictory ? <Trophy size={22} /> : <AlertTriangle size={22} />}
      onClose={controller.closeResult}
      width={720}
      className={isVictory ? 'fl-result-modal fl-result-modal--win' : 'fl-result-modal fl-result-modal--fail'}
      footer={(
        <div className="fl-result-footer">
          {isVictory ? (
            <>
              <button type="button" className="fl-btn fl-btn--primary" onClick={controller.nextMission}><ArrowRight size={14} /> 下一关</button>
              <button type="button" className="fl-btn fl-btn--secondary" onClick={controller.closeResult}><FlaskConical size={14} /> 留在当前拓扑继续折腾</button>
              <button type="button" className="fl-btn fl-btn--ghost" onClick={controller.restartMission}><RotateCcw size={13} /> 重新挑战</button>
            </>
          ) : (
            <>
              <button type="button" className="fl-btn fl-btn--primary" onClick={controller.closeResult}><Wrench size={14} /> 返回继续调优</button>
              <button type="button" className="fl-btn fl-btn--secondary" onClick={controller.restartMission}><RotateCcw size={13} /> 重置本关再试</button>
            </>
          )}
          <button type="button" className="fl-btn fl-btn--ghost fl-result-handbook-btn" onClick={() => openHandbook(relatedSectionId)}><BookOpen size={14} /> 查看百科相关章节</button>
        </div>
      )}
    >
      {isVictory ? (
        <div className="fl-result-hero fl-result-hero--win">
          <div className="fl-trophy-emblem"><Trophy size={38} /></div>
          <div className="fl-result-score-block">
            <div className="fl-result-stars">
              {[1, 2, 3].map((s) => (
                <Star key={s} size={28} className={s <= data.stars ? 'is-filled' : ''} fill={s <= data.stars ? 'currentColor' : 'none'} />
              ))}
            </div>
            <div className="fl-result-score">得分 <strong>{data.score}</strong></div>
            <div className="fl-note-text">「留在当前拓扑继续折腾」会保留你现在的硬件连线与全部策略配置。</div>
          </div>
        </div>
      ) : (
        <div className="fl-result-hero fl-result-hero--fail">
          <XCircle size={32} className="fl-text-red" />
          <div>
            <strong>别慌，网络问题都是靠指标定位出来的</strong>
            <p>{snapshot.mission.failureReason && snapshot.mission.failureReason !== data.subtitle ? snapshot.mission.failureReason : '你的拓扑与配置已完整保留，返回后直接针对未达标项调优即可。'}</p>
          </div>
        </div>
      )}

      <section className="fl-result-section">
        <h3>{isVictory ? '本次验收目标' : '未达标目标明细（当前 vs 目标）'}</h3>
        <div className="fl-result-objectives">
          {data.objectives.map((o, i) => (
            <div key={`${o.metric}-${i}`} className={`fl-result-obj ${o.passed ? 'is-ok' : 'is-fail'}`}>
              {o.passed ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
              <span className="fl-result-obj-label">{o.label}</span>
              <span className="fl-result-obj-val">
                {o.scope === 'flag' ? (o.passed ? '已完成' : '未完成') : !o.hasData ? '待验收' : `${formatObjectiveValue(o.current, o.unit)}  ${o.op}  ${formatObjectiveValue(o.target, o.unit)}`}
              </span>
            </div>
          ))}
        </div>
      </section>

      {isVictory ? (
        <section className="fl-result-section">
          <h3><Sparkles size={14} /> 核心知识复盘</h3>
          <ul className="fl-lesson-list">
            {(lessons as string[]).map((l: string, i: number) => <li key={i}>{l}</li>)}
          </ul>
        </section>
      ) : (
        <>
          <section className="fl-result-section fl-tuning-box">
            <h3><Lightbulb size={14} /> 差在哪、怎么调（针对性诊断建议）</h3>
            <ol>
              {tuningTips.map((t, i) => <li key={i}>{t}</li>)}
            </ol>
          </section>
          <section className="fl-result-section">
            <button type="button" className={`fl-btn fl-btn--secondary fl-btn--block ${showRef ? 'is-active' : ''}`} onClick={() => setShowRef((v) => !v)}>
              <BookOpen size={14} /> {showRef ? '收起参考答案思路' : '查看参考答案思路'}
            </button>
            {showRef && missionDef && (
              <div className="fl-reference-box">
                <h4>参考实现思路</h4>
                <p>{missionDef.referenceSolution}</p>
                {missionDef.hints.length > 0 && (
                  <>
                    <h4>逐层提示</h4>
                    <ul>{(missionDef.hints as string[]).map((h: string, i: number) => <li key={i}>{h}</li>)}</ul>
                  </>
                )}
              </div>
            )}
          </section>
        </>
      )}
    </Modal>
  )
}
