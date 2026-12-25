import { useEffect, useState } from 'react'
import { AlertTriangle, Play, ShieldAlert, Sliders, Waves } from 'lucide-react'
import type { FabricKind, RoutingMode } from '@/game/model'
import { fabricLabel } from './format'
import { useUi } from './uiContext'
import { FoldCard, InlineNotice, Toggle } from './uiPrimitives'

const POLICY_OPEN_EVENT = 'fl:open-policy-section'
let policyOpenRequestSeq = 0

/** Cross-tab signal used by MissionPanel to ask TrafficPolicySection to expand even if it is not mounted yet. */
export function requestTrafficPolicySectionOpen(): void {
  policyOpenRequestSeq += 1
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(POLICY_OPEN_EVENT))
  }
}

export function getTrafficPolicyOpenRequestSeq(): number {
  return policyOpenRequestSeq
}

export function subscribeTrafficPolicyOpenRequest(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(POLICY_OPEN_EVENT, listener)
  return () => window.removeEventListener(POLICY_OPEN_EVENT, listener)
}

export default function TrafficPolicySection({
  policyOpen,
  onPolicyOpenChange,
}: {
  policyOpen?: boolean
  onPolicyOpenChange?: (open: boolean) => void
} = {}) {
  const { controller, snapshot, pushNotice } = useUi()
  const policy = snapshot.topology.policy
  const fabricOptions: FabricKind[] = ['ib', 'rocev2', 'rocev1', 'uet']
  const routingOptions: { id: RoutingMode; label: string; hint: string }[] = [
    { id: 'ecmp', label: 'ECMP', hint: '标准五元组哈希等价多路径，QP 内保序但低 QP 数易哈希极化' },
    { id: 'eecmp', label: 'E-ECMP', hint: 'RoCE 基于 UDF / QP 熵值增强哈希，将多 QP 更均匀散列到上联' },
    { id: 'adaptive', label: '自适应路由', hint: '根据端口实时队列/拥塞状态选择下一跳（IB AR / UET），可能产生乱序' },
    { id: 'spray', label: '逐包喷洒', hint: ' packet spraying 逐包在多路径间喷洒，最大限度均衡但需要端侧乱序重排能力' },
  ]

  const tutorialGateStep = snapshot.tutorial.active && snapshot.tutorial.stepIndex === 2
  const [gateOpen, setGateOpen] = useState(false)
  useEffect(() => {
    if (tutorialGateStep) setGateOpen(true)
  }, [tutorialGateStep])

  const numField = (label: string, key: 'kminMb' | 'kmaxMb' | 'xoffMb' | 'xonMb' | 'pmax' | 'gAlpha' | 'cnpIntervalUs', step: number, title: string) => (
    <label className="fl-field fl-field--num" key={key} title={title}>
      <span>{label}</span>
      <input
        type="number"
        step={step}
        min={0}
        value={policy[key]}
        onChange={(e) => {
          const v = Number(e.target.value)
          if (Number.isFinite(v) && v >= 0) controller.updatePolicy({ [key]: v })
        }}
      />
    </label>
  )

  return (
    <div data-policy-section="true" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <FoldCard
        title="路由、拥塞与网络制式"
        subtitle="PFC 无损优先级 · ECN 显式拥塞标记 · DCQCN 调速"
        defaultOpen={false}
        open={policyOpen}
        onOpenChange={onPolicyOpenChange}
      >
        <div className="fl-mini-label">网络传输制式</div>
        <div className="fl-fabric-grid">
          {fabricOptions.map((f) => (
            <button
              key={f}
              type="button"
              className={`fl-fabric-btn ${policy.fabric === f ? 'is-active' : ''}`}
              onClick={() => {
                controller.updatePolicy({ fabric: f })
                pushNotice(`传输制式切换为 ${fabricLabel(f)}。注意：物理链路介质仍需与制式匹配（IB 介质跑 IB，以太介质跑 RoCE/UEC）。`, 'info')
              }}
              title={`切换网络制式到 ${fabricLabel(f)}；与物理链路 medium 不一致会在拓扑体检中告警`}
            >
              {f === 'ib' ? 'InfiniBand' : f === 'rocev2' ? 'RoCEv2' : f === 'rocev1' ? 'RoCEv1' : 'UET / UEC'}
            </button>
          ))}
        </div>
        {policy.fabric === 'ib' && (
          <div className="fl-sm-card">
            <div>
              <strong>Subnet Manager 状态</strong>
              <span>{snapshot.flags.smSweepDone ? 'LID/LFT 已下发' : policy.smEnabled ? 'SM 已配置 · 建议重新扫描' : '未运行 SM：IB 交换网络无 LFT 将不可达'}</span>
            </div>
            <button type="button" className="fl-btn fl-btn--secondary fl-btn--tiny" onClick={controller.runSmSweep} title="执行 opensm 子网扫描：分配 LID、计算并下发转发表 LFT（快捷键 U）">
              <Play size={11} /> 运行 Subnet Manager
            </button>
          </div>
        )}

        <div className="fl-mini-label fl-mt">路由模式</div>
        <div className="fl-routing-grid">
          {routingOptions.map((r) => (
            <button
              key={r.id}
              type="button"
              className={`fl-routing-btn ${policy.routing === r.id ? 'is-active' : ''}`}
              onClick={() => controller.updatePolicy({ routing: r.id })}
              title={r.hint}
            >
              <strong>{r.label}</strong>
              <small>{r.id === 'spray' ? '逐包乱序风险' : r.id === 'adaptive' ? '拥塞感知' : r.id === 'eecmp' ? 'UDF + QP 熵' : '五元组 Hash'}</small>
            </button>
          ))}
        </div>
        <div className="fl-form-grid fl-form-grid--2 fl-mt-sm">
          <label className="fl-field">
            <span>每连接 QP 数</span>
            <select value={policy.qpPerConn} onChange={(e) => controller.updatePolicy({ qpPerConn: Number(e.target.value) })} title="更多 QP 提供更多哈希熵，降低 ECMP 冲突概率">
              {[1, 2, 4, 8, 16, 32].map((n) => <option key={n} value={n}>{n} QP</option>)}
            </select>
          </label>
          <label className="fl-field">
            <span>CNP 优先级</span>
            <input type="number" min={0} max={7} value={policy.cnpPriority} onChange={(e) => {
              const v = Number(e.target.value)
              if (v >= 0 && v <= 7) controller.updatePolicy({ cnpPriority: v })
            }} title="CNP 应走高优先级队列，否则自身也会被拥塞阻塞" />
          </label>
        </div>
        <div className="fl-toggle-grid">
          <Toggle checked={policy.hashSeedPerTier} onChange={(v) => controller.updatePolicy({ hashSeedPerTier: v })} label="分层独立 Hash Seed" hint="不同交换层使用不同哈希种子，避免多层哈希同余导致的极化叠加" />
          <Toggle checked={policy.superNicReorder} onChange={(v) => controller.updatePolicy({ superNicReorder: v })} label="SuperNIC DDP 乱序重排" hint="SuperNIC 硬件 Direct Data Placement 乱序放置能力，喷洒/自适应路由的关键兜底" />
        </div>
        {policy.routing === 'spray' && !policy.superNicReorder && policy.fabric !== 'uet' && (
          <InlineNotice tone="warn"><AlertTriangle size={14} /> <span>传统 RoCE RC 对乱序敏感，盲目喷洒可能触发 Go-Back-N 重传崩塌！建议开启 SuperNIC 重排或改用 E-ECMP。</span></InlineNotice>
        )}

        <div className="fl-mini-label fl-mt">无损与拥塞控制开关{policy.fabric === 'ib' ? '（IB 体系）' : '（以太网 / RoCE 体系）'}</div>
        <div className="fl-toggle-grid">
          {policy.fabric !== 'ib' && (
            <Toggle checked={policy.pfcEnabled} onChange={(v) => controller.updatePolicy({ pfcEnabled: v })} label="PFC 优先级流控" hint="基于优先级的暂停帧：无损兜底，但会引入队头阻塞与拥塞扩散" />
          )}
          <Toggle
            checked={policy.ecnEnabled}
            onChange={(v) => controller.updatePolicy({ ecnEnabled: v })}
            label={policy.fabric === 'ib' ? 'IB FECN/BECN 拥塞标记' : 'ECN 显式拥塞通知'}
            hint={policy.fabric === 'ib' ? 'IB 交换机出口拥塞时在包上标 FECN，接收端回 BECN 通知发送端（非 IP ECN）' : '交换机队列超过 kmin 时在 IP 头标记 CE，接收端回传 CNP'}
            tone="blue"
          />
          <Toggle checked={policy.ccEnabled} onChange={(v) => controller.updatePolicy({ ccEnabled: v })} label={policy.fabric === 'ib' ? 'IB CC / CCTI 限速' : 'DCQCN 拥塞控制'} hint={policy.fabric === 'ib' ? '接收端回 BECN 驱动发送端按 CCTI 降速与恢复控制环' : '接收端 CNP 驱动发送端降速与恢复控制环'} tone="violet" />
          {policy.fabric === 'ib' && <Toggle checked={policy.ibCcaEnabled} onChange={(v) => controller.updatePolicy({ ibCcaEnabled: v })} label="IB CCA 注入限速" hint="InfiniBand 拥塞控制体系的发送端注入速率调整" tone="violet" />}
        </div>
        {policy.fabric === 'ib' && (
          <p className="fl-note-text fl-mt-sm">IB 子网靠逐跳 Credit（信用）实现天然无损防丢，不使用以太网 PFC 暂停帧；调丢包/信用相关参数请看链路信用热力图与 Subnet Manager。</p>
        )}
        {policy.fabric !== 'ib' && (
          <Toggle
            checked={policy.cnpBlocked}
            onChange={(v) => controller.updatePolicy({ cnpBlocked: v })}
            label="故障注入：CNP 反馈阻断"
            hint="模拟 CNP 被丢弃或未走高优先级队列，导致发送端收不到减速反馈、队列持续增长"
            tone="red"
          />
        )}

        {policy.fabric !== 'ib' && (
        <>
        <div className="fl-mini-label fl-mt">以太网 QoS 与链路 MTU（仅跨机 RoCE / 以太网生效，与机内 PCIe 无关）</div>
        <div className="fl-form-grid fl-form-grid--3 fl-mt-sm">
          <label className="fl-field fl-field--num" title="RoCEv2 DSCP 值（0~63），映射到 IP TOS 字段">
            <span>DSCP</span>
            <input type="number" min={0} max={63} value={policy.dscp} onChange={(e) => {
              const v = Number(e.target.value)
              if (v >= 0 && v <= 63) controller.updatePolicy({ dscp: v })
            }} />
          </label>
          <label className="fl-field fl-field--num" title="PFC 作用的无损优先级队列（0~7）">
            <span>PFC 优先级</span>
            <input type="number" min={0} max={7} value={policy.pfcPriority} onChange={(e) => {
              const v = Number(e.target.value)
              if (v >= 0 && v <= 7) controller.updatePolicy({ pfcPriority: v })
            }} />
          </label>
          <label className="fl-field fl-field--num" title="以太网 MTU（字节），RoCEv2 需考虑 IP/UDP/BTH 头开销">
            <span>Ethernet MTU</span>
            <input type="number" min={500} max={9600} step={100} value={policy.ethMtu} onChange={(e) => {
              const v = Number(e.target.value)
              if (v >= 500) controller.updatePolicy({ ethMtu: v })
            }} />
          </label>
        </div>

        </>
        )}

        <div className="fl-mini-label fl-mt">队列阈值与调速参数{policy.fabric === 'ib' ? '（IB 队列与 CCA 参考）' : ''}</div>
        <div className="fl-form-grid fl-form-grid--3 fl-mt-sm">
          {numField('kmin (MB)', 'kminMb', 0.1, 'ECN 开始标记的最小缓冲阈值（仿真聚合缓冲尺度 MB）')}
          {numField('kmax (MB)', 'kmaxMb', 0.5, 'ECN 线性增长到 pmax 的队列阈值（仿真 MB）')}
          {numField('xoff (MB)', 'xoffMb', 1, 'PFC 触发 Pause 的水线（必须大于 kmax）')}
          {numField('xon (MB)', 'xonMb', 1, 'PFC 解除 Pause 的恢复水线')}
          {numField('pmax', 'pmax', 0.01, '队列达到 kmax 时的最大 CE 标记概率（0~1）')}
          {numField('gAlpha', 'gAlpha', 0.001, 'DCQCN alpha 平滑因子 g，典型 1/256 ≈ 0.0039')}
        </div>
        <p className="fl-science-note">kmin/kmax/xoff 为仿真聚合缓冲尺度（MB）；核心红线：ECN 阈值必须早于 PFC xoff 触发，CNP 走独立高优先级。</p>
        <div className="fl-btn-col">
          <button
            type="button"
            className="fl-btn fl-btn--secondary fl-btn--tiny"
            onClick={() => {
              controller.updatePolicy({ kminMb: 0.2, kmaxMb: 8, pmax: 0.05, gAlpha: 1 / 256, cnpIntervalUs: 50, ecnEnabled: true, ccEnabled: true })
              pushNotice('已应用 DCQCN 比例预设（注意按仿真缓冲 MB 尺度缩放观察）', 'info')
            }}
          >DCQCN 论文比例预设</button>
          <button
            type="button"
            className="fl-btn fl-btn--secondary fl-btn--tiny"
            onClick={() => controller.updatePolicy({ pfcEnabled: true, ecnEnabled: false, ccEnabled: false, cnpBlocked: false })}
            title="关闭 ECN 和 CC，只留 PFC，容易复现队头阻塞与拥塞扩散"
          >仅 PFC 无损（无 ECN）</button>
          <button
            type="button"
            className="fl-btn fl-btn--secondary fl-btn--tiny"
            onClick={() => controller.updatePolicy({ pfcEnabled: true, ecnEnabled: true, ccEnabled: true, kminMb: 1, kmaxMb: 8, xoffMb: 20, xonMb: 10, cnpBlocked: false })}
          >PFC 兜底 + ECN/DCQCN 主调</button>
        </div>

        <div className="fl-mini-label fl-mt"><Waves size={12} /> 背景压力与故障注入</div>
        <label className="fl-slider-field">
          <span>背景噪声流强度 <strong>{Math.round(policy.backgroundLoad * 100)}%</strong></span>
          <input type="range" min={0} max={1} step={0.05} value={policy.backgroundLoad} onChange={(e) => controller.updatePolicy({ backgroundLoad: Number(e.target.value) })} />
        </label>
        <Toggle checked={policy.incast} onChange={(v) => controller.updatePolicy({ incast: v })} label="多对一 Incast 攻击流" hint="多发送端同时打向单一接收端口，测试微突发队列、公平性与 PFC/ECN 反应" tone="amber" />
      </FoldCard>

      <FoldCard
        title="高级机内门禁（IOMMU / ACS / VM）"
        subtitle="GDR / P2P 为什么会被拦截"
        defaultOpen={false}
        open={gateOpen}
        onOpenChange={setGateOpen}
      >
        <p className="fl-note-text" style={{ margin: '0 0 6px' }}>
          机内 GPU↔GPU 走 PCIe 直连还是绕 CPU/Host DRAM，取决于 ACS 请求重定向与 IOMMU；这与上方跨机 GPUDirect RDMA 是两件事。
        </p>
        <div className="fl-gate-banner"><ShieldAlert size={14} /><span>PCIe P2P 与 GPUDirect 不仅看物理连线，还受 Root Complex、IOMMU 页表、ACS 重定向与虚拟化门禁控制。</span></div>
        <Toggle checked={policy.acsRedirect} onChange={(v) => controller.updatePolicy({ acsRedirect: v })} label="ACS P2P Request Redirect" hint="Access Control Services 强制 P2P 请求上行到 Root Complex 做地址转换/安全检查，性能骤降" tone="amber" />
        <label className="fl-field fl-field--mb">
          <span>IOMMU 模式</span>
          <select value={policy.iommuMode} onChange={(e) => controller.updatePolicy({ iommuMode: e.target.value as 'off' | 'pt' | 'translated' })}>
            <option value="off">off · 关闭 IOMMU（裸金属直通）</option>
            <option value="pt">pt · Passthrough（1:1 DMA 映射，开销极低）</option>
            <option value="translated">translated · 严格地址翻译（IOVA→物理页查表/TLB miss）</option>
          </select>
        </label>
        <div className="fl-toggle-grid">
          <Toggle checked={policy.virtualMachine} onChange={(v) => controller.updatePolicy({ virtualMachine: v })} label="虚拟机 VFIO 直通" hint="VM 内直通 PCIe 设备：客户机物理地址 GPA 需经 IOMMU 二级翻译，影响 P2P 与 GDR" />
          <Toggle checked={policy.atsEnabled} onChange={(v) => controller.updatePolicy({ atsEnabled: v })} label="NIC ATS 地址翻译缓存" hint="Address Translation Services：设备端缓存 IOMMU 翻译结果，减轻 translated 模式 DMA 地址查表开销" />
          <Toggle checked={policy.rcP2pSupported} onChange={(v) => controller.updatePolicy({ rcP2pSupported: v })} label="Root Complex 支持 P2P" hint="部分 CPU Root Port 不支持下游 P2P TLP 转发，跨 RC/跨 Socket P2P 会失败或回落 staging" />
        </div>
        <div className="fl-inline-hint"><Sliders size={12} /> 修改策略即时生效，无需重启仿真；可在「流量」顶部立即发起一条对比流观察路径差异。</div>
      </FoldCard>
    </div>
  )
}
