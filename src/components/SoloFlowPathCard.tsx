import { ArrowDown, ChevronLeft, ChevronRight, Crosshair, Layers, Radio, Video, X } from 'lucide-react'
import { DEVICE_KIND_SHORT, MEDIUM_LABELS, formatGbps, formatNum } from './format'
import { useUi } from './uiContext'

/**
 * 单流聚焦联动的「逐跳路径清单」：
 * 按流实际路由依次展示 GPU → NIC → Leaf → Spine → Leaf → NIC → GPU，
 * 每段链路显示流向方向的利用率、队列与 PFC 暂停；点击节点或上一跳/下一跳沿路由巡航。
 */
export default function SoloFlowPathCard() {
  const { controller, snapshot, inspectDevice, bandwidthUnit } = useUi()
  const path = snapshot.soloFlowPath
  if (!path || !snapshot.soloFlowId) return null

  const nodes = path.nodes
  const inspectedIdx = nodes.findIndex((n) => n.deviceId === snapshot.selection.deviceId)
  const currentIdx = inspectedIdx >= 0 ? inspectedIdx : 0
  const hasIssues = path.pausedCount > 0 || path.congestedCount > 0 || path.downCount > 0
  const feedbackOn = snapshot.layerVisibility.feedbackPackets
  const hero = snapshot.heroParticle && snapshot.heroParticle.flowId === path.flowId ? snapshot.heroParticle : null
  const heroTone = !hero ? '#34d399'
    : hero.blockKind === 'pfc' ? '#fb4d6d'
    : hero.blockKind === 'down' ? '#f87171'
    : hero.blockKind === 'credit' || hero.blockKind === 'queue' ? '#fbbf24'
    : '#34d399'
  const heroHead = !hero ? '' : hero.blockKind === 'pfc'
    ? `⏸ PFC PAUSE 反压刹停（优先级 ${hero.pausedPriority ?? 3}）`
    : hero.blockKind === 'down'
    ? '⛔ 链路中断 / 抖动 · 小球受阻'
    : hero.blockKind === 'credit'
    ? '⏸ IB 信用不足 · 节流 / 停发'
    : hero.blockKind === 'queue'
    ? '🐢 前方拥塞 · 排队减速'
    : hero.arriving
    ? '✦ 到达目的端 · 发光脉冲'
    : '● 通道内畅通飞行'

  const goHop = (idx: number) => {
    if (nodes.length === 0) return
    const clamped = ((idx % nodes.length) + nodes.length) % nodes.length
    const node = nodes[clamped]
    inspectDevice(node.deviceId)
    controller.focusDevice(node.deviceId)
  }

  return (
    <section className="fl-card fl-solo-path-card" data-testid="solo-flow-path-card" style={{ borderColor: `${path.color}55` }}>
      <div className="fl-card-head">
        <strong className="fl-solo-path-title">
          <span className="fl-solo-path-dot" style={{ background: path.color }} />
          单流逐跳路径
        </strong>
        <span className="fl-badge fl-badge--cyan">{nodes.length} 个节点 · {nodes.length - 1} 段链路</span>
      </div>

      <div className="fl-solo-path-sub">
        <div className="fl-solo-path-pair">{path.srcLabel} → {path.dstLabel}</div>
        <div className="fl-solo-path-meta">{path.label} · 当前速率 {formatGbps(path.rateGbps, bandwidthUnit)}</div>
      </div>

      <div className={`fl-solo-health ${hasIssues ? 'is-warn' : 'is-ok'}`}>
        {hasIssues ? (
          <span>⚠ {path.pausedCount} 段 PFC 暂停 · {path.congestedCount} 段高负载 · {path.downCount} 段链路异常</span>
        ) : (
          <span>✓ 路径当前畅通（无 PFC 暂停、无明显拥塞段）</span>
        )}
      </div>

      <div className="fl-solo-path-actions">
        <button type="button" className="fl-btn fl-btn--tiny fl-btn--secondary fl-flex-1" onClick={() => goHop(inspectedIdx >= 0 ? inspectedIdx : 0)}>
          <Crosshair size={11} /> 镜头沿路由巡航
        </button>
        <button
          type="button"
          className={`fl-btn fl-btn--tiny ${feedbackOn ? 'fl-btn--primary' : 'fl-btn--ghost'} fl-flex-1`}
          onClick={() => controller.setLayerVisibility({ feedbackPackets: !feedbackOn })}
          title="在这条流经过的路径链路上显示 FCP 信用回包 / ACK（其它无关链路的信用包不显示）"
        >
          <Radio size={11} /> 信用/ACK {feedbackOn ? '开' : '关'}
        </button>
        <button type="button" className="fl-btn fl-btn--tiny fl-btn--ghost" onClick={() => controller.toggleSoloFlow(null)} title="退出单流聚焦，恢复显示全部流">
          <X size={11} />
        </button>
      </div>

      <button
        type="button"
        className={`fl-btn fl-btn--tiny fl-btn--block ${snapshot.followSoloParticle ? 'fl-btn--primary' : 'fl-btn--secondary'} fl-mb-sm`}
        style={{ marginBottom: 8 }}
        onClick={() => controller.setFollowSoloParticle(!snapshot.followSoloParticle)}
        aria-pressed={snapshot.followSoloParticle}
        title="开启后镜头跟随通道中的发光粒子一起在通道里旅行（小球遇 PFC/拥塞会真实减速停车，可随时点这里退出）"
      >
        <Video size={12} /> {snapshot.followSoloParticle ? '跟随粒子镜头：已开启（点击退出跟随）' : '跟随粒子镜头：跟着小球在通道里走一遍'}
      </button>

      {hero && (
        <div
          data-testid="hero-particle-status"
          style={{
            border: `1px solid ${heroTone}66`,
            background: `${heroTone}14`,
            borderRadius: 7,
            padding: '6px 8px',
            marginBottom: 8,
            fontSize: 11,
            lineHeight: 1.45,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, color: heroTone, fontWeight: 600 }}>
            <span>{heroHead}</span>
            <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>速度 {hero.speedFactor.toFixed(2)}×</span>
          </div>
          <div style={{ color: 'rgba(226, 232, 240, 0.82)', marginTop: 2, fontSize: 10.5 }}>
            {hero.arriving
              ? '本趟全程走完，脉冲结束后发出下一颗'
              : `第 ${Math.min(hero.hopCount, hero.hopIndex + 1)}/${hero.hopCount} 段：${hero.fromLabel} → ${hero.toLabel}`}
          </div>
        </div>
      )}

      <div className="fl-solo-hop-list">
        {nodes.map((n, i) => {
          const link = n.linkToNext
          const active = inspectedIdx === i
          const isEnd = i === 0 ? false : i === nodes.length - 1
          const tag = i === 0 ? '源' : isEnd ? '目的' : ''
          const particleHere = Boolean(hero && !hero.arriving && hero.linkId && link && hero.linkId === link.linkId)
          return (
            <div key={`${n.deviceId}-${i}`} className="fl-solo-hop">
              <button
                type="button"
                className={`fl-solo-hop__node ${active ? 'is-active' : ''}`}
                onClick={() => { inspectDevice(n.deviceId); controller.focusDevice(n.deviceId) }}
                title={`点击聚焦并检查 ${n.label}`}
              >
                <span className="fl-solo-hop__num" style={active ? { background: path.color, color: '#07111f', borderColor: path.color } : undefined}>{i + 1}</span>
                <span className="fl-solo-hop__main">
                  <span className="fl-solo-hop__label">
                    <strong>{n.label}</strong>
                    {tag && <em className="fl-solo-hop__tag">{tag}</em>}
                  </span>
                  <small>{DEVICE_KIND_SHORT[n.kind]}{!n.enabled ? ' · 已禁用' : ''}</small>
                </span>
                <ChevronRight size={11} className="fl-solo-hop__arrow" />
              </button>

              {link && (
                <div
                  className={`fl-solo-hop__conn ${link.paused || link.status !== 'up' ? 'is-bad' : link.utilPct >= 80 ? 'is-warm' : ''}`}
                  style={particleHere ? { outline: `1px solid ${heroTone}aa`, background: `${heroTone}14`, borderRadius: 6 } : undefined}
                >
                  <ArrowDown size={11} className="fl-solo-hop__conn-arrow" />
                  <div className="fl-solo-hop__conn-body">
                    <div className="fl-solo-hop__conn-top">
                      <span className="fl-solo-hop__med">{MEDIUM_LABELS[link.medium]}</span>
                      <span>{formatGbps(link.speedGbps, 'Gb/s')}</span>
                      {particleHere ? <b style={{ color: heroTone, fontSize: 10, marginLeft: 'auto' }}>● 小球在此</b> : <b className="fl-solo-hop__util">利用率 {link.utilPct}%</b>}
                    </div>
                    <div className="fl-solo-hop__conn-bottom">
                      {link.paused ? <span className="fl-solo-hop__bad">PFC 暂停中</span> : link.status !== 'up' ? <span className="fl-solo-hop__bad">{link.status.toUpperCase()}</span> : <span>队列 {formatNum(link.queueMb, 2)} MB · 利用率 {link.utilPct}%</span>}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>

      <div className="fl-solo-hop-nav">
        <button type="button" className="fl-btn fl-btn--tiny fl-btn--secondary fl-flex-1" onClick={() => goHop(currentIdx - 1)} disabled={nodes.length === 0}>
          <ChevronLeft size={11} /> 上一跳
        </button>
        <span className="fl-solo-hop-nav__pos">{nodes.length ? currentIdx + 1 : 0}/{nodes.length}</span>
        <button type="button" className="fl-btn fl-btn--tiny fl-btn--secondary fl-flex-1" onClick={() => goHop(currentIdx + 1)} disabled={nodes.length === 0}>
          下一跳 <ChevronRight size={11} />
        </button>
      </div>
      <p className="fl-note-text fl-solo-path-footnote"><Layers size={10} /> 点击节点即可把镜头拉过去并查看该设备的实时指标。</p>
    </section>
  )
}
