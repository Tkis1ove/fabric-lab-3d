import type { ReactElement } from 'react';
import { Badge, C, Callout, Flow, FONT_MONO, SvgFrame, T, Tag, useSvg, useSvgPrefix } from './Primitives';

/* -------------------------------------------------------------------------- */
/* 16. concept-nvlink-fabric — NVLink 机内域与跨机 Scale-out 边界              */
/* -------------------------------------------------------------------------- */
export function ConceptNvlinkFabricFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('concept-nvlink-fabric');

  const Rack = ({ x, name, hcaColor }: { x: number; name: string; hcaColor: string }) => (
    <g>
      {/* Rack dashed boundary */}
      <rect x={x} y="128" width="166" height="168" rx="10" fill={C.cyan} fillOpacity="0.028" stroke={C.cyan} strokeOpacity="0.55" strokeWidth="1.2" strokeDasharray="6 4" />
      <T x={x + 12} y={146} size={10.5} weight="700" fill={C.cyan}>
        {name}
      </T>
      <T x={x + 154} y={146} anchor="end" size={10} weight="600" fill={C.cyan}>
        NVLink 域
      </T>

      {/* HCA near rack top for clean egress */}
      <rect x={x + 30} y="152" width="106" height="28" rx="6" fill={url('slate')} stroke={hcaColor} strokeWidth="1.3" />
      <T x={x + 83} y={170} anchor="middle" size={10.5} weight="600" fill={C.text}>
        本机 HCA（NIC）
      </T>

      {/* Four GPU tiles with mini dies & HBM */}
      {[12, 50, 88, 126].map((dx, i) => (
        <g key={dx}>
          <rect x={x + dx} y="198" width="32" height="26" rx="4" fill={url('tealpcb')} stroke={C.green} strokeWidth="1.1" />
          <rect x={x + dx + 8} y="204" width="16" height="14" rx="1.5" fill={url('die')} stroke={C.green} strokeWidth="0.8" />
          <line x1={x + dx + 16} x2={x + dx + 16} y1="224" y2="238" stroke={C.cyan} strokeWidth="2.6" />
        </g>
      ))}

      {/* NVSwitch bar */}
      <rect x={x + 12} y="238" width="146" height="16" rx="4" fill={C.cyan} fillOpacity="0.22" stroke={C.cyan} strokeWidth="1.1" />
      <T x={x + 85} y={250} anchor="middle" size={10} weight="600" fill={C.cyan} mono>
        NVSwitch
      </T>

      {/* GDR direct DMA path on left inner corridor */}
      <Flow d={`M ${x + 30} 166 L ${x + 6} 166 L ${x + 6} 211 L ${x + 11} 211`} color={C.blue} w={1.9} both tone="blue" />
      <T x={x + 25} y={192} size={10} weight="700" fill={C.blue} mono>
        GDR
      </T>

      {/* PXN path from NVLink domain via alternate local NIC */}
      <Flow d={`M ${x + 158} 246 L ${x + 161} 246 L ${x + 161} 166 L ${x + 137} 166`} color={C.amber} w={1.7} dash="4 3" tone="amber" />
      <T x={x + 144} y={192} size={10} weight="700" fill={C.amber} mono anchor="middle">
        PXN
      </T>

      {/* Bottom domain caption */}
      <T x={x + 85} y={273} anchor="middle" size={10} fill={C.sub}>
        GPU ×4 · 高速显存互连
      </T>
      <T x={x + 85} y={288} anchor="middle" size={10} fill={C.muted} mono>
        HGX 8 / NVL72
      </T>
    </g>
  );

  return (
    <SvgFrame
      prefix={prefix}
      slug="concept-nvlink-fabric"
      category="NVLINK · SCALE-UP 与 SCALE-OUT 边界"
      accent={C.cyan}
      ariaLabel="NVLink 机内 Scale-up 域与跨机 Scale-out 边界图：两个机柜各自 GPU 经 NVSwitch 互联，跨机经 HCA 接入 IB 或 RoCE 网络，支持 GDR 与 PXN"
      meta="NVLink 域内 vs HCA 跨机"
      legend={[
        { color: C.cyan, label: 'NVLink 域内' },
        { color: C.purple, label: 'IB / RoCE 跨机' },
        { color: C.blue, label: 'GDR 直读写' },
        { color: C.amber, label: 'PXN 借道出网' },
      ]}
    >
      {/* Top IB/RoCE network cloud */}
      <rect x="246" y="40" width="228" height="76" rx="18" fill="#121d31" stroke={C.purple} strokeOpacity="0.6" strokeWidth="1.2" strokeDasharray="5 3" />
      {/* Spine bars */}
      <rect x="282" y="48" width="64" height="13" rx="3" fill={url('slate')} stroke={C.purple} strokeWidth="1" />
      <rect x="374" y="48" width="64" height="13" rx="3" fill={url('slate')} stroke={C.purple} strokeWidth="1" />
      {/* Leaf bars */}
      <rect x="266" y="92" width="68" height="14" rx="3" fill={url('slate')} stroke={C.sky} strokeWidth="1.1" />
      <rect x="386" y="92" width="68" height="14" rx="3" fill={url('slate')} stroke={C.sky} strokeWidth="1.1" />
      {/* Links inside cloud */}
      <g stroke={C.purple} strokeOpacity="0.55" strokeWidth="1.1">
        <line x1="282" y1="92" x2="306" y2="61" />
        <line x1="318" y1="92" x2="392" y2="61" />
        <line x1="402" y1="92" x2="328" y2="61" />
        <line x1="438" y1="92" x2="414" y2="61" />
      </g>
      <Tag x={292} y={68} w={136} h={20} label="IB / RoCE Leaf–Spine" color={C.purple} mono size={10} />
      <T x={300} y={102.5} anchor="middle" size={10} fill={C.text} mono>
        Leaf
      </T>
      <T x={420} y={102.5} anchor="middle" size={10} fill={C.text} mono>
        Leaf
      </T>

      {/* Rack uplinks from HCA to Leaf */}
      <Flow d="M 269 152 L 296 106" color={C.purple} w={2.4} both tone="purple" />
      <Flow d="M 451 152 L 424 106" color={C.purple} w={2.4} both tone="purple" />

      <Rack x={186} name="机柜 A" hcaColor={C.purple} />
      <Rack x={368} name="机柜 B" hcaColor={C.purple} />

      <Callout side="left" y={78} tx={266} ty={98} color={C.purple} title="跨机网络云" sub="IB 或 RoCEv2 Fabric" />
      <Callout side="left" y={140} tx={216} ty={164} color={C.purple} title="本机 HCA 出口" sub="跨机必须经 NIC" />
      <Callout side="left" y={204} tx={192} ty={204} color={C.blue} title="GDR 显存直通" sub="NIC 直接 DMA 显存" />
      <Callout side="left" y={272} tx={186} ty={276} color={C.cyan} title="NVLink 域边界" sub="高带宽不出机柜" />

      <Callout side="right" y={78} tx={454} ty={98} color={C.sky} title="200 / 400 / 800G" sub="跨机网络每端口速率" />
      <Callout side="right" y={140} tx={504} ty={164} color={C.purple} title="跨机协议封装" sub="IB 原生 / RoCEv2" />
      <Callout side="right" y={204} tx={529} ty={210} color={C.amber} title="PXN 同轨出线" sub="借 NVLink 选同轨 NIC" />
      <Callout side="right" y={272} tx={534} ty={276} color={C.cyan} title="NVLink 高带宽低延迟" sub="Load/Store · P2P 直访" />
    </SvgFrame>
  );
}

/* -------------------------------------------------------------------------- */
/* 17. concept-clos-topology — Clos Leaf–Spine 多路径与超订比                   */
/* -------------------------------------------------------------------------- */
export function ConceptClosTopologyFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('concept-clos-topology');
  const leafCenters = [304, 412, 520, 628];
  const spines = [380, 550];

  return (
    <SvgFrame
      prefix={prefix}
      slug="concept-clos-topology"
      category="TOPOLOGY · CLOS 与超订比"
      accent={C.sky}
      ariaLabel="Clos Leaf–Spine 多路径与超订比示意图：两台 Spine、四台 Leaf 下挂十六台服务器，左侧 Leaf 上下行端口放大与三条带宽跳数算式卡"
      meta="LEAF–SPINE · OVERSUBSCRIPTION"
    >
      {/* ================= Left: magnified Leaf detail ================= */}
      <rect x="20" y="44" width="226" height="192" rx="10" fill={C.blue} fillOpacity="0.03" stroke={C.blue} strokeOpacity="0.4" strokeWidth="1.1" strokeDasharray="5 4" />
      <T x={30} y={63} size={11} weight="700" fill={C.sky}>
        Leaf L0 端口放大
      </T>

      {/* Two mini spines above zoomed leaf */}
      <rect x="132" y="70" width="42" height="12" rx="3" fill={url('slate')} stroke={C.purple} strokeWidth="1" />
      <rect x="188" y="70" width="42" height="12" rx="3" fill={url('slate')} stroke={C.purple} strokeWidth="1" />
      <T x={153} y={79.5} anchor="middle" size={10} fill={C.purple} mono>
        S0
      </T>
      <T x={209} y={79.5} anchor="middle" size={10} fill={C.purple} mono>
        S1
      </T>

      {/* Uplink lines from chassis top to mini spines */}
      <Flow d="M 140 108 L 148 83" color={C.blue} w={1.4} />
      <Flow d="M 160 108 L 156 83" color={C.blue} w={1.4} />
      <Flow d="M 202 108 L 206 83" color={C.blue} w={1.4} />
      <Flow d="M 222 108 L 214 83" color={C.blue} w={1.4} />

      {/* Leaf chassis */}
      <rect x="126" y="108" width="110" height="54" rx="7" fill={url('tealpcb')} stroke={C.sky} strokeWidth="1.3" />
      <T x={181} y={130} anchor="middle" size={10.5} weight="700" fill={C.text} mono>
        Leaf ASIC
      </T>
      <T x={181} y={147} anchor="middle" size={10} fill={C.cyan} mono>
        LFT / ECMP
      </T>

      {/* 6 downlink wires + mini servers */}
      {[134, 152, 170, 188, 206, 224].map((cx, i) => (
        <g key={cx}>
          <Flow d={`M ${cx} 162 L ${cx} 195`} color={C.sky} w={1.2} opacity={0.85} tone="sky" />
          <rect x={cx - 6.5} y="196" width="13" height="12" rx="2" fill={url('slate')} stroke={C.blue} strokeWidth="0.9" />
        </g>
      ))}

      {/* Internal leader callouts for M uplinks & N downlinks */}
      <polyline points="140,96 114,90 96,90" fill="none" stroke={C.blue} strokeOpacity="0.55" strokeWidth="1" />
      <circle cx="140" cy="96" r="2.5" fill={C.blue} />
      <T x={24} y={87} size={10.5} weight="600" fill={C.text}>
        M 个上行口
      </T>
      <T x={24} y={101} size={10} fill={C.sub2}>
        各 400G 上联
      </T>

      <polyline points="134,178 112,186 96,186" fill="none" stroke={C.sky} strokeOpacity="0.55" strokeWidth="1" />
      <circle cx="134" cy="178" r="2.5" fill={C.sky} />
      <T x={24} y={183} size={10.5} weight="600" fill={C.text}>
        N 个下行口
      </T>
      <T x={24} y={197} size={10} fill={C.sub2}>
        各 400G 下联
      </T>

      <T x={134} y={226} anchor="middle" size={10} fill={C.blue}>
        下行总带宽 = N × 400G
      </T>

      {/* ================= Right: 2 Spine x 4 Leaf x 16 Servers ================= */}
      {/* Background Leaf-Spine mesh */}
      {leafCenters.map((lx) =>
        spines.map((sx) => (
          <line key={`${lx}-${sx}`} x1={lx} y1="142" x2={sx} y2="84" stroke={C.sky} strokeOpacity="0.26" strokeWidth="1.3" />
        )),
      )}

      {/* Highlighted 3-hop flow: Server on L0 -> L0 -> S0 -> L2 -> Server */}
      <Flow d="M 286 208 L 304 166 L 380 84 L 520 166 L 538 208" color={C.cyan} w={2.4} opacity={0.92} tone="cyan" />

      {/* ECMP fan-out arrows from L3 on the right */}
      <Flow d="M 632 142 C 626 114, 600 98, 574 86" color={C.sky} w={2} tone="sky" />
      <Flow d="M 638 142 C 642 114, 630 96, 444 80" color={C.purple} w={1.6} dash="4 3" tone="purple" opacity={0.85} />
      <T x={694} y={46} anchor="end" size={10.5} weight="600" fill={C.sky}>
        ECMP 分流
      </T>
      <T x={694} y={62} anchor="end" size={10} fill={C.purple}>
        哈希到不同 Spine
      </T>

      {/* Spine chassis */}
      {spines.map((sx, i) => (
        <g key={sx}>
          <rect x={sx - 55} y="56" width="110" height="28" rx="6" fill={url('slate')} stroke={C.purple} strokeWidth="1.3" />
          {Array.from({ length: 9 }).map((_, j) => (
            <rect key={j} x={sx - 46 + j * 10.5} y="66" width="6.5" height="8" rx="1" fill={C.purple} fillOpacity="0.3" stroke={C.purple} strokeOpacity="0.7" strokeWidth="0.6" />
          ))}
          <T x={sx} y={49} anchor="middle" size={10.5} weight="600" fill={C.text}>
            {`Spine S${i}`}
          </T>
        </g>
      ))}

      {/* Leaf chassis + bus-wired server groups */}
      {leafCenters.map((cx, li) => (
        <g key={cx}>
          <rect x={cx - 34} y="142" width="68" height="26" rx="5" fill={url('slate')} stroke={C.sky} strokeWidth="1.2" />
          <T x={cx} y={159} anchor="middle" size={10.5} weight="600" fill={C.text} mono>
            {`L${li}`}
          </T>
          {/* Clean bus-bar access wiring (no crossing) */}
          <line x1={cx} x2={cx} y1="168" y2="190" stroke={C.sub} strokeWidth="1.2" />
          <line x1={cx - 27} x2={cx + 27} y1="190" y2="190" stroke={C.sub} strokeWidth="1.1" />
          {[-27, -9, 9, 27].map((dx) => (
            <g key={dx}>
              <line x1={cx + dx} x2={cx + dx} y1="190" y2="208" stroke={C.sub} strokeWidth="1" />
              <rect x={cx + dx - 7} y="208" width="14" height="13" rx="2" fill={url('tealpcb')} stroke={C.green} strokeOpacity="0.8" strokeWidth="0.9" />
            </g>
          ))}
        </g>
      ))}

      {/* 3 switch-hop badges on highlighted path */}
      <Badge x={334} y={146} n="1" color={C.cyan} r={8} />
      <Badge x={431} y={60} n="2" color={C.cyan} r={8} />
      <Badge x={550} y={146} n="3" color={C.cyan} r={8} />

      {/* Dashed zoom indicator around L0 linking to left detail panel */}
      <rect x="264" y="136" width="80" height="38" rx="7" fill="none" stroke={C.sky} strokeWidth="1.1" strokeDasharray="3 3" />
      <line x1="246" y1="108" x2="264" y2="136" stroke={C.sky} strokeOpacity="0.45" strokeWidth="1" strokeDasharray="3 3" />
      <line x1="246" y1="162" x2="264" y2="174" stroke={C.sky} strokeOpacity="0.45" strokeWidth="1" strokeDasharray="3 3" />

      <T x={478} y={237} anchor="middle" size={10} fill={C.muted}>
        每台 Leaf 下挂 4 台服务器（4 Leaf × 4 = 16 节点）
      </T>

      {/* ================= Bottom: 3 formula cards ================= */}
      {/* Card 1 */}
      <rect x="20" y="248" width="224" height="74" rx="8" fill={url('slate')} stroke={C.green} strokeOpacity="0.5" strokeWidth="1.2" />
      <rect x="21" y="258" width="3" height="54" rx="1.5" fill={C.green} />
      <T x={34} y={268} size={11.5} weight="600" fill={C.green}>
        非阻塞 1:1
      </T>
      <T x={34} y={286} size={10.5} fill={C.text}>
        下行总带宽 = 上行总带宽
      </T>
      <T x={34} y={306} size={10.5} fill={C.sub2} mono>
        32×400G ↓ : 32×400G ↑
      </T>

      {/* Card 2 */}
      <rect x="256" y="248" width="214" height="74" rx="8" fill={url('slate')} stroke={C.amber} strokeOpacity="0.5" strokeWidth="1.2" />
      <rect x="257" y="258" width="3" height="54" rx="1.5" fill={C.amber} />
      <T x={270} y={268} size={11.5} weight="600" fill={C.amber}>
        2:1 收敛比
      </T>
      <T x={270} y={286} size={10.5} fill={C.text}>
        上行总带宽 = 下行的一半
      </T>
      <T x={270} y={306} size={10.5} fill={C.sub2}>
        64↓ : 32↑（带宽比）
      </T>

      {/* Card 3 */}
      <rect x="482" y="248" width="218" height="74" rx="8" fill={url('slate')} stroke={C.purple} strokeOpacity="0.5" strokeWidth="1.2" />
      <rect x="483" y="258" width="3" height="54" rx="1.5" fill={C.purple} />
      <T x={496} y={268} size={11.5} weight="600" fill={C.purple}>
        跨 Leaf 最少 3 跳
      </T>
      <T x={496} y={286} size={10.5} fill={C.text}>
        入 Leaf → Spine → 出 Leaf
      </T>
      <T x={496} y={306} size={10} fill={C.sub2}>
        依次经过 3 台交换机转发
      </T>
    </SvgFrame>
  );
}
