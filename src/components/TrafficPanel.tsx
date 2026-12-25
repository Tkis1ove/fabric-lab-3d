import { useState } from 'react'
import {
  Activity,
  ArrowLeftRight,
  Columns2,
  Focus,
  GitCompare,
  Network,
  Palette,
  Play,
  Radio,
  Send,
  Square,
  X,
} from 'lucide-react'
import type { CollectiveAlgo, VerbOpcode } from '@/game/model'
import { DEVICE_KIND_SHORT, formatGbps, formatNum } from './format'
import { useUi } from './uiContext'
import { FoldCard, InlineNotice, Meter, Toggle } from './uiPrimitives'
import TrafficPolicySection from './TrafficPolicySection'

const ALGOS: { id: CollectiveAlgo; label: string; sub: string; hint: string }[] = [
  { id: 'ring', label: 'Ring', sub: '通用基线', hint: '经典环形 AllReduce：2(N-1)/N 数据量，跨轨步数多但带宽利用稳定' },
  { id: 'tree', label: 'Double Tree', sub: '小消息低延迟', hint: '双二叉树 AllReduce，减半算法延迟，适合中小消息' },
  { id: 'nvls', label: 'NVLS', sub: 'NVSwitch 域', hint: 'NVLink SHARP / NVLS 机内归约卸载，需要 NVSwitch 域支持' },
  { id: 'nvlstree', label: 'NVLSTree', sub: 'NVLS + Tree', hint: '机内 NVLS 与机间 Tree 分层组合算法' },
  { id: 'sharp', label: 'SHARP', sub: '仅 IB', hint: 'InfiniBand SHARP 网内计算归约，需要 IB 交换机支持且开启卸载' },
  { id: 'uec-inc', label: 'UEC INC', sub: 'UEC 1.1', hint: 'UEC 1.1 In-Network Collectives，依赖 UET 传输与集合卸载' },
  { id: 'alltoall', label: 'All-to-All', sub: 'MoE 派发', hint: 'MoE 专家并行 All-to-All 置换流量，极易暴露轨道与 ECMP 极化' },
]

const OPCODE_ACTIONS: { label: string; sub?: string; opcode?: VerbOpcode; continuous: boolean; mb?: number; color?: string; ping?: boolean }[] = [
  { label: 'RDMA Write 压测', opcode: 'RDMA_WRITE', continuous: true, color: '#38f2d0' },
  { label: 'RDMA Read', opcode: 'RDMA_READ', continuous: true },
  { label: 'Write + Imm', opcode: 'RDMA_WRITE_IMM', continuous: false, mb: 16 },
  { label: 'Send / Recv', opcode: 'RDMA_SEND', continuous: true },
  { label: 'Atomic FetchAdd', opcode: 'ATOMIC_FA', continuous: false, mb: 1 },
  { label: 'TCP Socket 对照', opcode: 'TCP_SEND', continuous: true },
  { label: 'PING 探测', ping: true, continuous: false },
]

export default function TrafficPanel() {
  const { controller, snapshot, trafficEndpoints, setTrafficEndpoints, bandwidthUnit, setBandwidthUnit } = useUi()
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null)
  const [benchVisible, setBenchVisible] = useState(false)
  const policy = snapshot.topology.policy
  const devices = snapshot.topology.devices
  const endpoints = devices.filter((d) => d.kind === 'gpu' || d.kind === 'nic')
  const gpus = devices.filter((d) => d.kind === 'gpu')

  const defaultPair = (() => {
    const sameHostGpu = gpus.find((g, i) => gpus.slice(i + 1).some((g2) => g2.hostId && g2.hostId === g.hostId))
    const src = sameHostGpu?.id || endpoints[0]?.id || ''
    const dst = (gpus.find((g) => g.id !== src)?.id || endpoints.find((d) => d.id !== src)?.id || '')
    return { src, dst }
  })()

  const srcId = trafficEndpoints.srcId && devices.some((d) => d.id === trafficEndpoints.srcId) ? trafficEndpoints.srcId : defaultPair.src
  const dstId = trafficEndpoints.dstId && devices.some((d) => d.id === trafficEndpoints.dstId) ? trafficEndpoints.dstId : defaultPair.dst

  const runAction = (action: (typeof OPCODE_ACTIONS)[number]) => {
    if (!srcId || !dstId) {
      setFeedback({ ok: false, text: '请先选择有效的源设备与目的设备（至少需要 GPU 或 NIC）。' })
      return
    }
    if (srcId === dstId) {
      setFeedback({ ok: false, text: '源与目的相同会产生本地回环，请换一对不同端点。' })
      return
    }
    if (action.ping) {
      controller.sendPing(srcId, dstId)
      setFeedback({ ok: true, text: '已发送 PING 探测报文，完整跳数路径与可达性见 3D 动画与事件流。' })
      return
    }
    const res = controller.startP2p({
      srcId,
      dstId,
      opcode: action.opcode,
      continuous: action.continuous,
      ...(action.mb ? { mb: action.mb } : {}),
      label: action.label,
    })
    setFeedback({ ok: res.ok, text: res.message })
  }

  const launchExample = (kind: 'local' | 'gdr') => {
    let pair: { src: string; dst: string } | null = null
    if (kind === 'local') {
      for (let i = 0; i < gpus.length; i++) {
        const other = gpus.slice(i + 1).find((g) => g.hostId && g.hostId === gpus[i].hostId)
        if (other) { pair = { src: gpus[i].id, dst: other.id }; break }
      }
    } else {
      for (let i = 0; i < gpus.length; i++) {
        const other = gpus.slice(i + 1).find((g) => g.hostId !== gpus[i].hostId)
        if (other) { pair = { src: gpus[i].id, dst: other.id }; break }
      }
    }
    if (!pair) {
      setFeedback({ ok: false, text: kind === 'local' ? '当前拓扑不足两块同机箱 GPU，请先用预设或调色板添加。' : '当前拓扑不足两台不同服务器的 GPU，请先添加机箱。' })
      return
    }
    setTrafficEndpoints({ srcId: pair.src, dstId: pair.dst })
    const res = controller.startP2p({ srcId: pair.src, dstId: pair.dst, opcode: 'RDMA_WRITE', continuous: true, label: kind === 'local' ? '本机 P2P 对比流' : '跨机 GDR Write' })
    setFeedback({ ok: res.ok, text: `${kind === 'local' ? '本机 P2P' : '跨机 GDR'} 测试已启动：${res.message}` })
  }

  const activeFlows = snapshot.flows.filter((f) => f.status === 'active')
  const shownFlows = activeFlows.slice(0, 8)
  const stats = snapshot.stats
  const msgLogValue = Math.log2(Math.max(0.25, policy.messageMb))

  return (
    <div className="fl-stack">
      <FoldCard title="点对点压测 / 报文发送" subtitle="RDMA、P2P、TCP 与 Ping 对照" defaultOpen badge={<span className="fl-count-pill">{activeFlows.length}</span>}>
        <div className="fl-endpoint-box">
          <label className="fl-field">
            <span>源设备 SRC</span>
            <select value={srcId} onChange={(e) => setTrafficEndpoints({ srcId: e.target.value })}>
              {endpoints.map((d) => (
                <option key={d.id} value={d.id}>{d.label} · {DEVICE_KIND_SHORT[d.kind]}{d.hostId ? ` @${d.hostId}` : ''}{d.rail ? ` R${d.rail}` : ''}</option>
              ))}
            </select>
          </label>
          <div className="fl-endpoint-mid">
            <ArrowLeftRight size={14} />
            <button
              type="button"
              className="fl-link-btn"
              onClick={() => {
                if (srcId && dstId) setTrafficEndpoints({ srcId: dstId, dstId: srcId })
              }}
              title="交换源和目的方向"
            >互换</button>
          </div>
          <label className="fl-field">
            <span>目的设备 DST</span>
            <select value={dstId} onChange={(e) => setTrafficEndpoints({ dstId: e.target.value })}>
              {endpoints.map((d) => (
                <option key={d.id} value={d.id}>{d.label} · {DEVICE_KIND_SHORT[d.kind]}{d.hostId ? ` @${d.hostId}` : ''}{d.rail ? ` R${d.rail}` : ''}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="fl-btn-row fl-btn-row--tight">
          <button
            type="button"
            className="fl-btn fl-btn--tiny fl-btn--ghost"
            onClick={() => {
              const id = snapshot.selection.deviceId
              if (!id) setFeedback({ ok: false, text: '尚未在 3D 中选中设备。' })
              else { setTrafficEndpoints({ srcId: id }); setFeedback({ ok: true, text: `已将当前选中设备设为源端。` }) }
            }}
          >用当前选中源</button>
          <button
            type="button"
            className="fl-btn fl-btn--tiny fl-btn--ghost"
            onClick={() => {
              const id = snapshot.selection.deviceId
              if (!id) setFeedback({ ok: false, text: '尚未在 3D 中选中设备。' })
              else { setTrafficEndpoints({ dstId: id }); setFeedback({ ok: true, text: `已将当前选中设备设为目的。` }) }
            }}
          >设选中为目的</button>
        </div>

        <div className="fl-traffic-action-grid">
          {OPCODE_ACTIONS.map((a) => (
            <button
              key={a.label}
              type="button"
              className={`fl-traffic-action ${a.ping ? 'fl-traffic-action--ping' : ''}`}
              onClick={() => runAction(a)}
              title={`${a.label}${a.opcode ? ` (${a.opcode})` : ''} · 从选中源发往目的`}
            >
              {a.ping ? <Radio size={13} /> : a.opcode === 'TCP_SEND' ? <Network size={13} /> : <Send size={12} />}
              <span>{a.label}</span>
            </button>
          ))}
        </div>
        <div className="fl-btn-row fl-btn-row--spaced">
          <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={() => launchExample('local')} title="自动找同一服务器内两块 GPU 建立持续流">
            <Play size={12} /> 本机 P2P 测试
          </button>
          <button type="button" className="fl-btn fl-btn--secondary fl-flex-1" onClick={() => launchExample('gdr')} title="自动选不同两台服务器的 GPU 0 发 RDMA Write">
            <Play size={12} /> 跨机 GDR 测试
          </button>
        </div>
        {feedback && <InlineNotice tone={feedback.ok ? 'success' : 'error'}>{feedback.text}</InlineNotice>}

        <div className="fl-flow-list-head">
          <strong>活跃流 ({activeFlows.length})</strong>
          <button
            type="button"
            className="fl-chip fl-chip--small"
            onClick={() => setBandwidthUnit(bandwidthUnit === 'GB/s' ? 'Gb/s' : 'GB/s')}
            title="切换带宽显示单位：GB/s（字节）与 Gb/s（比特，1 Byte = 8 bits）"
          >{bandwidthUnit} ⇄</button>
        </div>
        <div className="fl-flow-color-mode">
          {snapshot.heatmapMode !== 'flow' ? (
            <button
              type="button"
              className="fl-btn fl-btn--tiny fl-btn--secondary fl-btn--block"
              onClick={() => controller.setHeatmapMode('flow')}
              title="切换为按流着色：不同点对点流用不同颜色，而非按链路利用率热力染色"
            >
              <Palette size={11} /> 开启「按流着色」（当前为热力指标染色，流颜色易混）
            </button>
          ) : (
            <div className="fl-flow-color-note">
              每条流一根专属色玻璃通道：发光小球从源端沿管走到目的端并发光脉冲（随暂停/倍速联动，暂停即冻在管内观察）。遇 PFC PAUSE 或 IB 信用耗尽小球会真实刹停、管和球亮红/琥珀警示，拥塞排队会减速，解除后从原地加速冲出。管上圆环 = 途经设备门环，细竖线连到对应硬件；共享链路自动并排分道，最多 6 条优先手动流。点管道进单流，「跟随粒子镜头」可跟拍全程。
            </div>
          )}
          {snapshot.soloFlowId && (
            <div className="fl-solo-banner">
              <span>单流聚焦中：其他流已隐藏</span>
              <button type="button" onClick={() => controller.toggleSoloFlow(null)}>恢复全部流</button>
            </div>
          )}
        </div>
        {shownFlows.length === 0 ? (
          <div className="fl-empty-inline">当前没有活跃流。点击上方压测按钮或运行集合通信开始观察。</div>
        ) : (
          <div className="fl-flow-list">
            {shownFlows.map((f) => (
              <div
                key={f.id}
                className={`fl-flow-row ${snapshot.soloFlowId === f.id ? 'is-solo' : ''}`}
                style={snapshot.soloFlowId === f.id ? { borderColor: f.color, boxShadow: `inset 3px 0 0 ${f.color}` } : undefined}
                title={`路径：${f.pathLabels.join(' → ') || '尚未解析'}\n完成量：${formatNum(f.bytesDoneMb, 1)} MB\n状态：${f.statusText}\n提示：点击准星图标可只看这一条流`}
              >
                <div className="fl-flow-row__top">
                  <span className="fl-flow-color" style={{ background: f.color }} title={`这条流在 3D 中的颜色：${f.color}`} />
                  <strong>{f.label}</strong>
                  <span className="fl-flow-rate">{formatGbps(f.rateGbps, bandwidthUnit)}</span>
                  <button
                    type="button"
                    className={`fl-icon-btn fl-icon-btn--xs ${snapshot.soloFlowId === f.id ? 'is-active' : ''}`}
                    onClick={() => controller.toggleSoloFlow(f.id)}
                    title={snapshot.soloFlowId === f.id ? '退出单流聚焦（恢复显示全部流）' : '单流聚焦：只显示这条流的路径与飞行数据，隐藏其他流干扰'}
                    aria-label={`单流聚焦 ${f.label}`}
                    aria-pressed={snapshot.soloFlowId === f.id}
                  ><Focus size={11} /></button>
                  <button type="button" className="fl-icon-btn fl-icon-btn--xs" onClick={() => controller.stopFlow(f.id)} title="停止这条流" aria-label={`停止流 ${f.label}`}><Square size={10} fill="currentColor" /></button>
                </div>
                <div className="fl-flow-row__sub">
                  <span className="fl-flow-endpoints">{f.srcLabel} → {f.dstLabel}</span>
                  <span className="fl-flow-status">{f.statusText}</span>
                </div>
                <Meter ratio={f.progress} tone="cyan" />
              </div>
            ))}
            {activeFlows.length > shownFlows.length && <div className="fl-more-hint">其余 {activeFlows.length - shownFlows.length} 条活跃流正在后台并发运行</div>}
          </div>
        )}
        {activeFlows.length > 0 && (
          <button type="button" className="fl-btn fl-btn--danger-ghost fl-btn--block fl-mt" onClick={controller.stopAllTraffic}><Square size={12} /> 停止全部流量</button>
        )}
      </FoldCard>

      <FoldCard title="NCCL 集合通信" subtitle="算法、协议、卸载与 A/B 基准" defaultOpen badge={<span className="fl-mono-dim">{policy.ncclProto}</span>}>
        <div className="fl-algo-grid">
          {ALGOS.map((a) => (
            <button
              key={a.id}
              type="button"
              className={`fl-algo-card ${policy.collectiveAlgo === a.id ? 'is-active' : ''}`}
              onClick={() => controller.updatePolicy({ collectiveAlgo: a.id })}
              title={a.hint}
            >
              <strong>{a.label}</strong>
              <small>{a.sub}</small>
            </button>
          ))}
        </div>
        <label className="fl-slider-field">
          <span>消息大小 <strong>{policy.messageMb >= 1 ? `${formatNum(policy.messageMb, policy.messageMb < 10 ? 2 : 0)} MB` : `${formatNum(policy.messageMb * 1024, 0)} KB`}</strong></span>
          <input
            type="range"
            min={-2}
            max={10}
            step={0.25}
            value={msgLogValue}
            onChange={(e) => controller.updatePolicy({ messageMb: Number(Math.pow(2, Number(e.target.value)).toPrecision(3)) })}
          />
        </label>
        <div className="fl-chip-wrap fl-chip-wrap--tight">
          {[1, 16, 64, 256, 1024].map((mb) => (
            <button key={mb} type="button" className={`fl-chip ${Math.abs(policy.messageMb - mb) < 0.01 ? 'is-active' : ''}`} onClick={() => controller.updatePolicy({ messageMb: mb })}>{mb}M</button>
          ))}
        </div>
        <div className="fl-field-inline">
          <span>NCCL 协议档位</span>
          <div className="fl-seg">
            {(['LL', 'LL128', 'Simple'] as const).map((p) => (
              <button key={p} type="button" className={policy.ncclProto === p ? 'is-active' : ''} onClick={() => controller.updatePolicy({ ncclProto: p })} title={p === 'LL' ? '低延迟小消息线协议，flag 同步开销大' : p === 'LL128' ? '128 字节线协议，兼顾延迟与带宽' : 'Simple 大块 DMA 协议，大消息峰值带宽最高'}>{p}</button>
            ))}
          </div>
        </div>
        <div className="fl-toggle-grid">
          <Toggle checked={policy.topoAwareRankMap} onChange={(v) => controller.updatePolicy({ topoAwareRankMap: v })} label="拓扑感知 Rank 排序" hint="按 NVLink 域 / Leaf 分组优化 rank 顺序，减少跨交换机环步" />
          <Toggle checked={policy.pxn} onChange={(v) => controller.updatePolicy({ pxn: v })} label="PXN (PCIe × NVLink)" hint="经同轨 GPU/NVSwitch 转发到正确 NIC，避免跨 NUMA 与错误上行口" />
          <Toggle checked={policy.gdr} onChange={(v) => controller.updatePolicy({ gdr: v })} label="GPUDirect RDMA" hint="网卡直接 DMA 读写 GPU HBM，绕过主机内存 bounce buffer" />
          <Toggle checked={policy.nvls} onChange={(v) => controller.updatePolicy({ nvls: v })} label="NVLS 硬件卸载" hint="使用 NVSwitch Multicast / 归约能力（需硬件拓扑支持）" />
          <Toggle checked={policy.sharp} onChange={(v) => controller.updatePolicy({ sharp: v })} label="IB SHARP 卸载" hint="InfiniBand 交换机内聚合归约（需 IB 网络与 SHARP 交换机）" tone="violet" />
        </div>
        <button
          type="button"
          className="fl-btn fl-btn--primary fl-btn--block"
          onClick={() => {
            const res = controller.startCollective({ algo: policy.collectiveAlgo, messageMb: policy.messageMb, protocol: policy.ncclProto })
            setFeedback({ ok: res.ok, text: res.message })
          }}
        >
          <Activity size={15} /> 启动集合通信 ({ALGOS.find((a) => a.id === policy.collectiveAlgo)?.label})
        </button>

        <div className="fl-collective-metrics">
          <div className="fl-metric-cell"><span>algbw</span><strong>{formatNum(stats.algbwGBs, 1)}</strong><small>GB/s</small></div>
          <div className="fl-metric-cell"><span>busbw</span><strong>{formatNum(stats.busbwGBs, 1)}</strong><small>GB/s</small></div>
          <div className="fl-metric-cell"><span>线速 wire</span><strong>{formatNum(stats.wireGBs, 1)}</strong><small>GB/s</small></div>
          <div className="fl-metric-cell"><span>SM 占用</span><strong>{formatNum(stats.smOccupancyPct, 0)}</strong><small>%</small></div>
          <div className="fl-metric-wide">
            <div><span>集合进度</span><strong>{(stats.collectiveProgress * 100).toFixed(1)}%</strong></div>
            <Meter ratio={stats.collectiveProgress} tone="violet" />
          </div>
          <div className="fl-step-compare">
            <span>step 实测 <strong>{formatNum(stats.stepTimeMs, 3)} ms</strong></span>
            <span>理论模型 <strong>{formatNum(stats.predictedStepTimeMs, 3)} ms</strong></span>
          </div>
        </div>
        <p className="fl-science-note">开启 NVLS/SHARP 后 busbw 是逻辑归一化带宽，可能超过物理线速；请同时观察 wire GB/s 与 3D 交换机汇聚特效。</p>

        <div className="fl-ab-head"><GitCompare size={13} /><strong>一键 A/B 对比</strong></div>
        <div className="fl-ab-grid">
          {([
            { id: 'gdr', label: 'GDR 开/关', hint: '对比 GPUDirect 与主机内存 bounce staging' },
            { id: 'pxn', label: 'PXN 开/关', hint: '对比跨轨/跨 NUMA 直连 HCA 与经 NVLink 中转' },
            { id: 'collective', label: '集合算法', hint: '对比 Ring / Tree / NVLS / SHARP 等归约算法' },
            { id: 'routing', label: '路由策略', hint: '对比 ECMP、E-ECMP、自适应路由与逐包喷洒' },
          ] as const).map((b) => (
            <button
              key={b.id}
              type="button"
              className="fl-btn fl-btn--secondary fl-btn--tiny"
              onClick={() => {
                controller.runABComparison(b.id)
                setBenchVisible(true)
              }}
              title={b.hint}
            >
              <Columns2 size={11} /> {b.label}
            </button>
          ))}
        </div>
        {benchVisible && snapshot.benchmarkRows.length > 0 && (
          <div className="fl-bench-table-wrap">
            <div className="fl-bench-head"><strong>基准测试结果</strong><button type="button" className="fl-icon-btn fl-icon-btn--xs" onClick={() => setBenchVisible(false)} aria-label="关闭基准表"><X size={12} /></button></div>
            <div className="fl-table-scroll">
              <table className="fl-table fl-table--compact">
                <thead><tr><th>方案</th><th>algbw</th><th>busbw</th><th>time</th><th>wire</th><th>说明</th></tr></thead>
                <tbody>
                  {snapshot.benchmarkRows.map((r, i) => (
                    <tr key={`${r.name}-${i}`} className={r.highlight ? 'is-highlight' : ''}>
                      <td>{r.name}</td>
                      <td>{formatNum(r.algbwGBs, 1)}</td>
                      <td>{formatNum(r.busbwGBs, 1)}</td>
                      <td>{formatNum(r.timeMs, 2)}ms</td>
                      <td>{formatNum(r.wireGBs, 1)}</td>
                      <td className="fl-td-note" title={r.note}>{r.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="fl-table-units">algbw / busbw / wire 单位均为 GB/s；highlight 行为推荐方案</div>
          </div>
        )}
      </FoldCard>

      <TrafficPolicySection />
    </div>
  )
}
