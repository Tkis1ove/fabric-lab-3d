import type { ReactElement } from 'react';
import { Badge, C, Callout, Flow, FONT_MONO, NodeBox, SvgFrame, T, Tag, useSvg, useSvgPrefix } from './Primitives';

/* -------------------------------------------------------------------------- */
/* 13. concept-landscape — AI 基础设施三层网络全景                             */
/* -------------------------------------------------------------------------- */
export function ConceptLandscapeFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('concept-landscape');
  const gpuXs = [214, 288, 362, 436];

  return (
    <SvgFrame
      prefix={prefix}
      slug="concept-landscape"
      category="ARCHITECTURE · 三层网络全景"
      accent={C.cyan}
      ariaLabel="AI 基础设施三层网络全景图：Scale-up 显存互连域、Scale-out 跨机训练网络、存储与管理网络，以及 HCA 桥梁作用"
      meta="SCALE-UP / SCALE-OUT / STORAGE"
      legend={[
        { color: C.cyan, label: 'Scale-up / NVLink' },
        { color: C.blue, label: 'HCA / GDR 桥梁' },
        { color: C.purple, label: 'Scale-out 跨机' },
        { color: C.sky, label: '存储与管理网' },
      ]}
    >
      {/* Band 1: Scale-up */}
      <rect x="192" y="42" width="336" height="80" rx="9" fill={C.cyan} fillOpacity="0.045" stroke={C.cyan} strokeOpacity="0.42" strokeWidth="1.2" />
      <T x={204} y={60} size={11} weight="700" fill={C.cyan}>
        Scale-up 域
      </T>
      <T x={516} y={60} size={10} fill={C.sub} mono anchor="end">
        NVLink / PCIe P2P
      </T>
      {gpuXs.map((x, i) => (
        <g key={x}>
          <rect x={x} y="68" width="46" height="32" rx="5" fill={url('tealpcb')} stroke={C.green} strokeWidth="1.2" />
          <rect x={x + 6} y="75" width="12" height="18" rx="1.5" fill={url('die')} stroke={C.green} strokeWidth="0.8" />
          <T x={x + 30} y={88} size={10} anchor="middle" weight="600" fill={C.text} mono>
            {`G${i}`}
          </T>
          <line x1={x + 23} x2={x + 23} y1="100" y2="110" stroke={C.cyan} strokeWidth="2.4" />
        </g>
      ))}
      <Flow d="M 210 111 L 506 111" color={C.cyan} w={3} both />
      <rect x="322" y="104" width="76" height="14" rx="4" fill="#102932" stroke={C.cyan} strokeOpacity="0.8" strokeWidth="1" />
      <T x={360} y={114.5} size={10} anchor="middle" fill={C.cyan} mono>
        NVSwitch
      </T>

      {/* Bridge NICs straddling Scale-up and Scale-out */}
      <Flow d="M 284 112 L 284 123" color={C.blue} w={2} both tone="blue" />
      <Flow d="M 428 112 L 428 123" color={C.blue} w={2} both tone="blue" />
      <NodeBox x={252} y={124} w={64} h={24} rx={5} title="HCA" color={C.blue} titleSize={10.5} />
      <NodeBox x={396} y={124} w={64} h={24} rx={5} title="HCA" color={C.blue} titleSize={10.5} />

      {/* Band 2: Scale-out */}
      <rect x="192" y="152" width="336" height="80" rx="9" fill={C.purple} fillOpacity="0.045" stroke={C.purple} strokeOpacity="0.42" strokeWidth="1.2" />
      <T x={204} y={168} size={11} weight="700" fill={C.purple}>
        Scale-out 域
      </T>

      {/* Straight vertical HCA-to-Leaf corridors on outer sides */}
      <Flow d="M 284 148 L 284 205" color={C.purple} w={1.9} both tone="purple" />
      <Flow d="M 428 148 L 428 205" color={C.purple} w={1.9} both tone="purple" />

      {/* Mini Leaf-Spine mesh in center */}
      <g stroke={C.purple} strokeWidth="1.2">
        <line x1="298" y1="208" x2="388" y2="192" strokeOpacity="0.45" />
        <line x1="414" y1="208" x2="332" y2="192" strokeOpacity="0.45" />
        <line x1="290" y1="208" x2="326" y2="192" strokeOpacity="0.88" />
        <line x1="422" y1="208" x2="394" y2="192" strokeOpacity="0.88" />
      </g>
      <rect x="304" y="178" width="52" height="14" rx="3" fill={url('slate')} stroke={C.purple} strokeWidth="1.1" />
      <rect x="364" y="178" width="52" height="14" rx="3" fill={url('slate')} stroke={C.purple} strokeWidth="1.1" />
      <T x={330} y={188.5} size={10} anchor="middle" fill={C.text} mono>
        Spine
      </T>
      <T x={390} y={188.5} size={10} anchor="middle" fill={C.text} mono>
        Spine
      </T>
      <rect x="252" y="208" width="64" height="15" rx="3" fill={url('slate')} stroke={C.sky} strokeWidth="1.1" />
      <rect x="396" y="208" width="64" height="15" rx="3" fill={url('slate')} stroke={C.sky} strokeWidth="1.1" />
      <T x={284} y={219} size={10} anchor="middle" fill={C.text} mono>
        Leaf
      </T>
      <T x={428} y={219} size={10} anchor="middle" fill={C.text} mono>
        Leaf
      </T>

      {/* Band 3: Storage & management */}
      <rect x="192" y="242" width="336" height="62" rx="9" fill={C.sky} fillOpacity="0.035" stroke={C.sky} strokeOpacity="0.35" strokeWidth="1.2" />
      <T x={204} y={256} size={10} weight="600" fill={C.sky}>
        存储与管理网络
      </T>
      <T x={516} y={256} size={10} fill={C.muted} mono anchor="end">
        NVMe-oF · BMC
      </T>
      {/* Short attachment links between band 2 and band 3 */}
      <Flow d="M 344 242 L 344 232" color={C.sky} w={1.4} tone="sky" />
      <Flow d="M 472 242 L 472 232" color={C.muted} w={1.2} dash="2 2" tone="muted" />

      <rect x="204" y="263" width="92" height="30" rx="5" fill={url('slate')} stroke={C.sky} strokeOpacity="0.8" strokeWidth="1.1" />
      <T x={250} y={282} anchor="middle" size={10.5} weight="600" fill={C.text}>
        NVMe 存储
      </T>
      <rect x="314" y="263" width="92" height="30" rx="5" fill={url('slate')} stroke={C.blue} strokeOpacity="0.8" strokeWidth="1.1" />
      <T x={360} y={282} anchor="middle" size={10.5} weight="600" fill={C.text}>
        存储交换网
      </T>
      <rect x="424" y="263" width="92" height="30" rx="5" fill={url('slate')} stroke={C.muted} strokeWidth="1.1" />
      <T x={470} y={282} anchor="middle" size={10.5} weight="600" fill={C.text} mono>
        SM / BMC
      </T>
      <Flow d="M 296 278 L 313 278" color={C.sky} w={1.4} both tone="sky" />
      <Flow d="M 406 278 L 423 278" color={C.muted} w={1.2} dash="3 2" both tone="muted" />

      <Callout side="left" y={78} tx={192} ty={78} color={C.cyan} title="Scale-up 域" sub="共享显存语义 · 超带宽" />
      <Callout side="left" y={136} tx={252} ty={136} color={C.blue} title="NIC 跨域桥梁" sub="衔接两种网络域" />
      <Callout side="left" y={194} tx={192} ty={194} color={C.purple} title="Scale-out 域" sub="跨服务器训练网络" />
      <Callout side="left" y={274} tx={192} ty={274} color={C.sky} title="NVMe-oF 存储流" sub="独立存储网络接入" />

      <Callout side="right" y={78} tx={528} ty={78} color={C.cyan} title="NVLink / NVSwitch" sub="机内数百 GB/s 级" />
      <Callout side="right" y={136} tx={460} ty={136} color={C.green} title="GDR 显存直通" sub="NIC 直接 DMA 显存" />
      <Callout side="right" y={194} tx={528} ty={194} color={C.purple} title="IB 与 RoCEv2" sub="200/400/800G · 无损网络" />
      <Callout side="right" y={274} tx={528} ty={274} color={C.muted} title="带外 BMC / SM" sub="控制面独立管理网" />
    </SvgFrame>
  );
}

/* -------------------------------------------------------------------------- */
/* 14. concept-pcie-tree — PCIe 树形拓扑与距离层级                             */
/* -------------------------------------------------------------------------- */
export function ConceptPcieTreeFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('concept-pcie-tree');

  return (
    <SvgFrame
      prefix={prefix}
      slug="concept-pcie-tree"
      category="PCIe · 树形拓扑与距离层级"
      accent={C.blue}
      ariaLabel="PCIe 树形拓扑与 PIX PXB PHB SYS 距离层级示意图：两个 CPU Root Complex、Root Port、两台 Switch 与 GPU 端点间四种距离"
      meta="P2P DISTANCE: PIX < PXB < PHB < SYS"
      legend={[
        { color: C.green, label: 'PIX（同 Switch）' },
        { color: C.blue, label: 'PXB（跨 Switch 同 RP）' },
        { color: C.amber, label: 'PHB（跨 Root Port）' },
        { color: C.purple, label: 'SYS（跨 Socket）' },
      ]}
    >
      {/* CPU Root Complexes */}
      <NodeBox x={176} y={44} w={210} h={38} title="CPU 0（Socket 0）" sub="Root Complex 0" color={C.blue} titleSize={11} subSize={10} />
      <NodeBox x={420} y={44} w={124} h={38} title="CPU 1（Socket 1）" sub="Root Complex 1" color={C.purple} titleSize={10.5} subSize={10} />

      {/* UPI link */}
      <Flow d="M 386 66 L 419 66" color={C.purple} w={2.6} both tone="purple" />
      <T x={402.5} y={58} anchor="middle" size={10} weight="700" fill={C.purple} mono>
        UPI
      </T>

      {/* Root Port attachment */}
      <Flow d="M 256 82 L 256 91" color={C.blue} w={1.5} arrow={false} />
      <Flow d="M 362 82 L 362 91" color={C.blue} w={1.5} arrow={false} />
      <Flow d="M 486 82 L 486 91" color={C.purple} w={1.5} arrow={false} />

      <rect x="226" y="92" width="60" height="20" rx="4" fill={url('slate')} stroke={C.blue} strokeWidth="1.1" />
      <T x={256} y={106} anchor="middle" size={10} fill={C.text} mono weight="600">
        RP1
      </T>
      <rect x="335" y="92" width="54" height="20" rx="4" fill={url('slate')} stroke={C.amber} strokeWidth="1.1" />
      <T x={362} y={106} anchor="middle" size={10} fill={C.amber} mono weight="600">
        RP2
      </T>
      <rect x="458" y="92" width="56" height="20" rx="4" fill={url('slate')} stroke={C.purple} strokeWidth="1.1" />
      <T x={486} y={106} anchor="middle" size={10} fill={C.purple} mono weight="600">
        RP3
      </T>

      {/* RP1 fanout to two switches */}
      <Flow d="M 256 112 L 256 122 L 208 122 L 208 131" color={C.blue} w={1.4} />
      <Flow d="M 256 122 L 316 122 L 316 131" color={C.blue} w={1.4} />

      {/* RP2 route to GPU2 via clean corridor */}
      <Flow d="M 362 112 L 362 186 L 412 186 L 412 211" color={C.amber} w={1.5} tone="amber" />
      {/* CPU1 RP3 route to GPU3 */}
      <Flow d="M 486 112 L 486 211" color={C.purple} w={1.6} tone="purple" />

      {/* Switch A and Switch B */}
      <rect x="176" y="132" width="64" height="34" rx="6" fill={url('tealpcb')} stroke={C.blue} strokeWidth="1.2" />
      <T x={208} y={148} anchor="middle" size={10.5} weight="600" fill={C.text} mono>
        SW-A
      </T>
      {/* Internal P2P dashed arc inside SW-A */}
      <Flow d="M 186 161 C 194 153, 218 153, 230 161" color={C.green} w={1.4} dash="3 2" tone="green" />

      <rect x="284" y="132" width="64" height="34" rx="6" fill={url('tealpcb')} stroke={C.blue} strokeWidth="1.2" />
      <T x={316} y={148} anchor="middle" size={10.5} weight="600" fill={C.text} mono>
        SW-B
      </T>

      {/* PXB bridge between switches under same RP1 */}
      <line x1="240" x2="284" y1="150" y2="150" stroke={C.blue} strokeWidth="1.4" />
      <Tag x={242} y={140} w={40} h={20} label="PXB" color={C.blue} mono size={10} />

      {/* Fanout from SW-A to GPU0 & GPU1, SW-B to EP */}
      <Flow d="M 192 166 L 200 211" color={C.blue} w={1.4} />
      <Flow d="M 224 166 L 264 211" color={C.blue} w={1.4} />
      <Flow d="M 324 166 L 324 211" color={C.sky} w={1.4} />

      {/* Bottom endpoint tiles */}
      <NodeBox x={174} y={212} w={52} h={34} rx={5} title="GPU0" color={C.green} titleSize={10.5} />
      <NodeBox x={238} y={212} w={52} h={34} rx={5} title="GPU1" color={C.green} titleSize={10.5} />
      <NodeBox x={298} y={212} w={52} h={34} rx={5} title="PCIe EP" color={C.sky} titleSize={10} />
      <NodeBox x={386} y={212} w={52} h={34} rx={5} title="GPU2" color={C.amber} titleSize={10.5} />
      <NodeBox x={460} y={212} w={52} h={34} rx={5} title="GPU3" color={C.purple} titleSize={10.5} />

      {/* PIX bracket */}
      <path d="M 200 246 L 200 258 L 264 258 L 264 246" fill="none" stroke={C.green} strokeWidth="1.4" />
      <Tag x={210} y={248} w={44} h={20} label="PIX" color={C.green} mono size={10} />

      {/* PHB tag under GPU2 */}
      <Tag x={366} y={248} w={76} h={20} label="PHB · 跨RP" color={C.amber} size={10} />

      {/* SYS long path from GPU0 to GPU3 */}
      <Flow d="M 192 246 L 192 290 L 496 290 L 496 246" color={C.purple} w={2.2} both tone="purple" />
      <Tag x={272} y={279} w={144} h={22} label="SYS（跨 Socket UPI）" color={C.purple} size={10} />

      <Callout side="left" y={62} tx={176} ty={62} color={C.blue} title="Socket 0 / CPU0" sub="本地 Root Complex" />
      <Callout side="left" y={106} tx={226} ty={102} color={C.blue} title="Root Port 分支" sub="RP1 下挂两台 Switch" />
      <Callout side="left" y={146} tx={176} ty={142} color={C.blue} title="PCIe Switch" sub="USP 上行 · DSP 下行" />
      <Callout side="left" y={190} tx={186} ty={161} color={C.green} title="Switch 内部 P2P" sub="ACS 关时不过 RC" />

      <Callout side="right" y={62} tx={544} ty={62} color={C.purple} title="SYS 跨 Socket" sub="CPU0 到 CPU1 经 UPI" />
      <Callout side="right" y={116} tx={514} ty={102} color={C.amber} title="Root Port 隔离" sub="跨 RP 即 PHB" />
      <Callout side="right" y={218} tx={512} ty={228} color={C.purple} title="GPU3 远端端点" sub="挂在 Socket 1 下" />
      <Callout side="right" y={274} tx={496} ty={274} color={C.purple} title="SYS 距离最远" sub="跨路延迟与开销最高" />
    </SvgFrame>
  );
}

/* -------------------------------------------------------------------------- */
/* 15. concept-verbs-queues — RDMA Verbs 队列模型与 RDMA Write 端到端流程       */
/* -------------------------------------------------------------------------- */
export function ConceptVerbsQueuesFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('concept-verbs-queues');

  return (
    <SvgFrame
      prefix={prefix}
      slug="concept-verbs-queues"
      category="RDMA VERBS · 队列模型与 WRITE 闭环"
      accent={C.cyan}
      ariaLabel="RDMA Verbs 队列模型与一次 RDMA Write 端到端流程图：SQ RQ CQ Doorbell DMA BTH 封装，纯 Write 绕过对端 RQ 直达远端显存"
      meta="QP = SQ + RQ · CQE 本地闭环"
    >
      {/* Host H0 dashed boundary */}
      <rect x="20" y="44" width="258" height="236" rx="10" fill={C.cyan} fillOpacity="0.03" stroke={C.cyan} strokeOpacity="0.5" strokeWidth="1.2" strokeDasharray="6 4" />
      <T x={268} y={58} anchor="end" size={10.5} weight="700" fill={C.cyan}>
        H0 · 发起端
      </T>

      {/* App / CPU */}
      <rect x="32" y="52" width="160" height="30" rx="5" fill="none" stroke={C.sub} strokeWidth="1.1" strokeDasharray="4 3" />
      <T x={112} y={71.5} anchor="middle" size={11} weight="600" fill={C.text}>
        应用程序（CPU）
      </T>

      {/* SQ group */}
      <T x={32} y={147} size={10} weight="600" fill={C.cyan}>
        SQ 发送队列
      </T>
      {[32, 86, 140].map((x, i) => (
        <g key={`sq-${x}`}>
          <rect
            x={x}
            y="101"
            width="48"
            height="32"
            rx="4"
            fill={i === 0 ? C.cyan : '#132235'}
            fillOpacity={i === 0 ? 0.16 : 1}
            stroke={i === 0 ? C.cyan : '#4b6280'}
            strokeWidth={i === 0 ? 1.4 : 1}
          />
          <T x={x + 24} y={121} anchor="middle" size={10} fill={i === 0 ? C.cyan : C.sub} mono weight={i === 0 ? '700' : '400'}>
            WQE
          </T>
        </g>
      ))}

      {/* RQ grey container with 2 grey cells */}
      <rect x="32" y="158" width="96" height="32" rx="4" fill="#121c2d" stroke="#53657d" strokeWidth="1.1" />
      <T x={45} y={178} anchor="middle" size={10.5} weight="600" fill={C.sub} mono>
        RQ
      </T>
      <rect x="62" y="165" width="26" height="18" rx="2" fill="#334155" stroke="#64748b" strokeWidth="0.8" />
      <rect x="92" y="165" width="26" height="18" rx="2" fill="#334155" stroke="#64748b" strokeWidth="0.8" />

      {/* Local GPU HBM */}
      <rect x="136" y="156" width="54" height="34" rx="4" fill={url('tealpcb')} stroke={C.green} strokeWidth="1.1" />
      <T x={163} y={170} anchor="middle" size={10} fill={C.sub2}>
        本地显存
      </T>
      <T x={163} y={183} anchor="middle" size={10.5} weight="700" fill={C.green} mono>
        HBM
      </T>

      {/* CQ box with CQE cell */}
      <rect x="32" y="220" width="98" height="32" rx="4" fill={url('slate')} stroke={C.green} strokeOpacity="0.65" strokeWidth="1.1" />
      <T x={44} y={240} anchor="middle" size={10.5} weight="600" fill={C.text} mono>
        CQ
      </T>
      <rect x="60" y="225" width="34" height="22" rx="2.5" fill={C.green} fillOpacity="0.18" stroke={C.green} strokeWidth="1" />
      <T x={77} y={240} anchor="middle" size={10} fill={C.green} mono weight="700">
        CQE
      </T>
      <rect x="98" y="225" width="26" height="22" rx="2.5" fill={C.die} stroke="#53657d" strokeWidth="0.8" />

      {/* Doorbell / UAR box */}
      <rect x="204" y="86" width="64" height="24" rx="4" fill={C.gold} fillOpacity="0.12" stroke={C.gold} strokeWidth="1.1" />
      <T x={236} y={102} anchor="middle" size={10} weight="600" fill={C.gold} mono>
        UAR
      </T>

      {/* NIC 0 */}
      <rect x="204" y="116" width="64" height="80" rx="6" fill={url('tealpcb')} stroke={C.cyan} strokeWidth="1.4" />
      <T x={236} y={134} anchor="middle" size={10.5} weight="700" fill={C.cyan} mono>
        NIC 0
      </T>
      <T x={236} y={148} anchor="middle" size={10} fill={C.sub} mono>
        HCA
      </T>
      <line x1="208" x2="264" y1="162" y2="162" stroke={C.cyan} strokeWidth="3" />
      <path d="M 252 157 L 260 162 L 252 167" fill="none" stroke={C.cyan} strokeWidth="2" />
      <rect x="214" y="176" width="44" height="12" rx="2" fill={C.die} stroke={C.cyan} strokeOpacity="0.4" strokeWidth="0.8" />

      {/* H1 host boundary */}
      <rect x="442" y="44" width="258" height="236" rx="10" fill={C.purple} fillOpacity="0.03" stroke={C.purple} strokeOpacity="0.5" strokeWidth="1.2" strokeDasharray="6 4" />
      <T x={452} y={64} size={10.5} weight="700" fill={C.purple}>
        H1 · 接收端
      </T>

      {/* NIC 1 */}
      <rect x="452" y="116" width="64" height="80" rx="6" fill={url('tealpcb')} stroke={C.cyan} strokeWidth="1.4" />
      <T x={484} y={134} anchor="middle" size={10.5} weight="700" fill={C.cyan} mono>
        NIC 1
      </T>
      <T x={484} y={148} anchor="middle" size={10} fill={C.sub} mono>
        HCA
      </T>
      <line x1="456" x2="512" y1="162" y2="162" stroke={C.cyan} strokeWidth="3" />
      <path d="M 500 157 L 508 162 L 500 167" fill="none" stroke={C.cyan} strokeWidth="2" />
      <rect x="462" y="176" width="44" height="12" rx="2" fill={C.die} stroke={C.cyan} strokeOpacity="0.4" strokeWidth="0.8" />

      {/* Network cloud between NICs */}
      <Flow d="M 268 162 L 302 162" color={C.cyan} w={2.8} />
      <Flow d="M 418 162 L 451 162" color={C.cyan} w={2.8} />
      <rect x="302" y="134" width="116" height="56" rx="16" fill="#101c30" stroke={C.sky} strokeOpacity="0.7" strokeWidth="1.2" strokeDasharray="4 3" />
      <T x={360} y={156} anchor="middle" size={11} weight="700" fill={C.sky}>
        RoCEv2 / IB
      </T>
      <T x={360} y={175} anchor="middle" size={10} fill={C.sub2} mono>
        BTH · WRITE
      </T>

      {/* Main RDMA_WRITE straight arrow bypassing H1 RQ into remote HBM */}
      <Flow d="M 516 162 L 615 162" color={C.cyan} w={3.2} tone="cyan" />
      <Tag x={524} y={128} w={86} h={22} label="RDMA_WRITE" color={C.cyan} mono size={10} />
      <path d="M 567 150 L 567 160" stroke={C.cyan} strokeWidth="1.2" />

      {/* H1 RQ (untouched) */}
      <rect x="530" y="178" width="74" height="40" rx="5" fill="#121c2d" stroke="#53657d" strokeWidth="1.1" />
      <T x={567} y={194} anchor="middle" size={10} weight="600" fill={C.sub}>
        RQ 空闲
      </T>
      <T x={567} y={209} anchor="middle" size={10} fill={C.muted}>
        纯 Write 绕过
      </T>
      {/* Bypass indicator slash badge */}
      <circle cx="532" cy="179" r="6.5" fill={C.bg1} stroke={C.rose} strokeWidth="1.5" />
      <line x1="528" x2="536" y1="183" y2="175" stroke={C.rose} strokeWidth="1.5" />

      {/* H1 CQ (not written by pure Write) */}
      <rect x="530" y="228" width="74" height="28" rx="5" fill="#121c2d" stroke="#4b6280" strokeWidth="1" />
      <T x={567} y={246} anchor="middle" size={10} fill={C.muted}>
        CQ（不写）
      </T>

      {/* Remote GPU HBM / MR */}
      <rect x="616" y="112" width="76" height="96" rx="7" fill={url('tealpcb')} stroke={C.green} strokeWidth="1.5" />
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x="625" y={119 + i * 8} width="58" height="5.5" rx="1.2" fill={C.green} fillOpacity={0.2 + i * 0.12} stroke={C.green} strokeOpacity="0.55" strokeWidth="0.7" />
      ))}
      <T x={654} y={164} anchor="middle" size={10.5} weight="700" fill={C.green} mono>
        GPU HBM
      </T>
      <T x={654} y={181} anchor="middle" size={10} fill={C.text}>
        远端 MR
      </T>
      <T x={654} y={198} anchor="middle" size={10} weight="600" fill={C.amber}>
        rkey 保护
      </T>

      {/* Step 1: App posts WQE to SQ */}
      <Flow d="M 68 82 L 56 100" color={C.blue} w={1.8} />
      <Badge x={43} y={92} n="1" color={C.blue} r={8.5} />

      {/* Step 2: Doorbell MMIO write */}
      <Flow d="M 192 67 L 236 67 L 236 85" color={C.gold} w={1.8} dash="4 3" tone="gold" />
      <Badge x={236} y={76} n="2" color={C.gold} r={8} />
      <Flow d="M 236 110 L 236 115" color={C.gold} w={1.6} tone="gold" />

      {/* Step 3: NIC DMA reads WQE and local HBM */}
      <Flow d="M 188 118 L 203 128" color={C.cyan} w={1.7} dash="3 2" />
      <Flow d="M 188 158 L 203 148" color={C.green} w={1.7} dash="3 2" tone="green" />
      <Badge x={195} y={139} n="3" color={C.cyan} r={8} />

      {/* Step 4 badge on network to NIC1 link */}
      <Badge x={435} y={162} n="4" color={C.cyan} r={9} />

      {/* Step 5: Local CQE back to CQ */}
      <Flow d="M 236 196 L 236 236 L 131 236" color={C.green} w={2} tone="green" />
      <Badge x={236} y={211} n="5" color={C.green} r={8.5} />
      <T x={200} y={262} anchor="middle" size={10} weight="600" fill={C.green}>
        CQE（仅本地 QP/CQ 关联）
      </T>

      {/* Bottom contrast note */}
      <rect x="20" y="290" width="680" height="38" rx="8" fill="#231b17" stroke={C.amber} strokeOpacity="0.55" strokeWidth="1.1" />
      <rect x="32" y="299" width="44" height="20" rx="4" fill={C.amber} fillOpacity="0.18" stroke={C.amber} strokeOpacity="0.6" strokeWidth="0.9" />
      <T x={54} y={313} anchor="middle" size={10.5} weight="700" fill={C.amber}>
        对比
      </T>
      <T x={86} y={313} size={11} fill={C.text}>
        Send / Write+Imm：才会消耗对端 RQ 的 Recv WQE 并产生对端 CQE；纯 RDMA Write 只在本端完成通知
      </T>
    </SvgFrame>
  );
}
