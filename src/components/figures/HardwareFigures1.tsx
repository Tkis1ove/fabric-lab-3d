import type { ReactElement, ReactNode } from 'react';
import { Box, C, Callout, Flow, FONT_MONO, NodeBox, Pill, SvgFrame, T, useSvg, useSvgPrefix, Badge } from './Primitives';

/* -------------------------------------------------------------------------- */
/* 1. hw-gpu — SXM GPU 模组俯视解剖                                           */
/* -------------------------------------------------------------------------- */
export function HwGpuFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('hw-gpu');

  const HbmStack = ({ x, y }: { x: number; y: number }) => (
    <g>
      <rect x={x} y={y} width="50" height="28" rx="3" fill="#17394b" stroke={C.sky} strokeWidth="1.1" />
      <rect x={x + 3} y={y + 3} width="44" height="22" rx="2" fill="#1d4a5e" stroke={C.cyan} strokeOpacity="0.35" strokeWidth="0.7" />
      {[0, 1, 2, 3].map((i) => (
        <line key={i} x1={x + 4} x2={x + 46} y1={y + 7 + i * 5} y2={y + 7 + i * 5} stroke={C.cyan} strokeOpacity="0.35" strokeWidth="0.8" />
      ))}
      <line x1={x + 6} y1={y + 4} x2={x + 22} y2={y + 24} stroke="#9fffe9" strokeOpacity="0.18" strokeWidth="2" />
    </g>
  );

  return (
    <SvgFrame
      prefix={prefix}
      slug="hw-gpu"
      category="GPU · 硬件解剖"
      accent={C.green}
      ariaLabel="GPU SXM 模组硬件解剖图：计算 Die、六颗 HBM3 显存、金属加强框、NVLink 接口与 PCIe 金手指"
      meta="SXM · 3.35 TB/s HBM"
      legend={[
        { color: C.green, label: '计算 Die' },
        { color: C.sky, label: 'HBM 显存' },
        { color: C.cyan, label: 'NVLink' },
        { color: C.gold, label: 'PCIe 金手指' },
      ]}
    >
      {/* SXM PCB substrate */}
      <rect x="224" y="43" width="280" height="248" rx="12" fill="#050b14" opacity="0.55" />
      <rect x="220" y="38" width="280" height="248" rx="12" fill={url('pcb')} stroke={C.pcbStroke} strokeWidth="1.5" />
      <rect x="225" y="43" width="270" height="238" rx="9" fill="none" stroke="#3ca27b" strokeOpacity="0.25" strokeWidth="1" />

      {/* Mounting holes */}
      {[
        [233, 51],
        [487, 51],
        [233, 273],
        [487, 273],
      ].map(([cx, cy]) => (
        <g key={`${cx}-${cy}`}>
          <circle cx={cx} cy={cy} r="5.5" fill={url('silver')} stroke="#d8e4f2" strokeWidth="0.8" />
          <circle cx={cx} cy={cy} r="2.4" fill={C.bg1} />
        </g>
      ))}

      {/* 2.5D interposer */}
      <rect x="260" y="60" width="200" height="182" rx="4" fill="#162d3e" stroke={C.blue} strokeOpacity="0.45" strokeWidth="1" />

      {/* Stiffener frame */}
      <rect x="242" y="54" width="236" height="194" rx="8" fill="none" stroke="#9fb0c3" strokeWidth="6" />
      <rect x="242" y="54" width="236" height="194" rx="8" fill="none" stroke="#e6f0ff" strokeOpacity="0.45" strokeWidth="1" />
      <rect x="247" y="59" width="226" height="184" rx="5" fill="none" stroke="#0b1320" strokeOpacity="0.8" strokeWidth="1.2" />

      {/* Top & bottom HBM stacks */}
      {[275, 335, 395].map((x) => (
        <HbmStack key={`t-${x}`} x={x} y={66} />
      ))}
      {[275, 335, 395].map((x) => (
        <HbmStack key={`b-${x}`} x={x} y={210} />
      ))}

      {/* Central GPU die */}
      <rect x="308" y="100" width="104" height="104" rx="4" fill={url('die')} stroke="#7dd3fc" strokeWidth="1.3" />
      <rect x="313" y="105" width="94" height="94" rx="2" fill="none" stroke={C.green} strokeOpacity="0.32" strokeWidth="0.8" />
      {[0, 1, 2, 3].map((i) => (
        <g key={i}>
          <line x1={324 + i * 20} x2={324 + i * 20} y1="108" y2="196" stroke="#58a6ff" strokeOpacity="0.12" strokeWidth="1" />
          <line x1="311" x2="409" y1={122 + i * 18} y2={122 + i * 18} stroke="#58a6ff" strokeOpacity="0.12" strokeWidth="1" />
        </g>
      ))}
      <rect x="322" y="126" width="76" height="52" rx="4" fill="#0b1320" fillOpacity="0.88" stroke={C.green} strokeOpacity="0.35" strokeWidth="1" />
      <T x={360} y={147} anchor="middle" size={14} weight="700" fill={C.text} mono>
        H100
      </T>
      <T x={360} y={166} anchor="middle" size={10} fill={C.sub2}>
        Tensor Core
      </T>

      {/* Decoupling capacitors along right rail */}
      {[104, 114, 124, 134, 154, 164, 174, 184].map((y) => (
        <g key={`cap-${y}`}>
          <rect x="483" y={y} width="8" height="6" rx="1" fill="#b78945" stroke={C.gold} strokeOpacity="0.5" strokeWidth="0.6" />
          <rect x="484" y={y + 1} width="2" height="4" fill="#e6f0ff" opacity="0.45" />
        </g>
      ))}
      {/* Top edge decaps */}
      {[262, 274, 286, 434, 446, 458].map((x) => (
        <rect key={`tc-${x}`} x={x} y="45" width="8" height="5" rx="1" fill="#b78945" stroke={C.gold} strokeOpacity="0.45" strokeWidth="0.6" />
      ))}

      {/* NVLink connectors (bottom left & right) */}
      {[236, 412].map((x) => (
        <g key={`nvl-${x}`}>
          <rect x={x} y="258" width="76" height="20" rx="3" fill="#102a33" stroke={C.cyan} strokeWidth="1.2" />
          {Array.from({ length: 14 }).map((_, i) => (
            <line key={i} x1={x + 5 + i * 5} x2={x + 5 + i * 5} y1="262" y2="274" stroke={C.gold} strokeWidth="1.6" />
          ))}
        </g>
      ))}

      {/* PCIe Gen5 x16 edge fingers */}
      <rect x="322" y="262" width="76" height="27" rx="2" fill="#1a4332" stroke={C.pcbStroke} strokeWidth="1" />
      {Array.from({ length: 18 }).map((_, i) => (
        <rect key={`pf-${i}`} x={325 + i * 4} y="265" width="2.2" height="21" rx="0.6" fill={C.gold} opacity="0.92" />
      ))}

      {/* Callouts */}
      <Callout side="left" y={76} tx={278} ty={80} color={C.sky} title="HBM3 显存堆栈" sub="5 层 TSV 堆叠" />
      <Callout side="left" y={122} tx={243} ty={122} color="#9fb0c3" title="金属加强框" sub="Stiffener 抗翘曲" />
      <Callout side="left" y={168} tx={309} ty={148} color={C.green} title="H100 级计算核心" sub="CUDA / Tensor Core" />
      <Callout side="left" y={248} tx={266} ty={266} color={C.cyan} title="NVLink 4 接口" sub="双向 900 GB/s" />

      <Callout side="right" y={78} tx={442} ty={80} color={C.cyan} title="HBM 高带宽显存" sub="总带宽 ~3.35 TB/s" />
      <Callout side="right" y={126} tx={486} ty={130} color={C.gold} title="去耦电容阵列" sub="稳定核心供电" />
      <Callout side="right" y={180} tx={460} ty={180} color={C.blue} title="CoWoS 中介层" sub="2.5D 高密度互连" />
      <Callout side="right" y={264} tx={390} ty={278} color={C.gold} title="PCIe Gen5 x16" sub="金手指 · 单向 ~63 GB/s" />
    </SvgFrame>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. hw-cpu — CPU、NUMA 与内存子系统                                          */
/* -------------------------------------------------------------------------- */
export function HwCpuFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('hw-cpu');

  const Dimm = ({ x, y, h = 80 }: { x: number; y: number; h?: number }) => (
    <g>
      <rect x={x} y={y} width="7.5" height={h} rx="1.5" fill={url('pcb')} stroke={C.pcbStroke} strokeWidth="1" />
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x={x + 1.5} y={y + 6 + i * (h - 14) / 4} width="4.5" height={h / 6.5} rx="0.8" fill="#0b1320" stroke="#365a4d" strokeWidth="0.5" />
      ))}
      <line x1={x + 1} x2={x + 6.5} y1={y + h - 2.5} y2={y + h - 2.5} stroke={C.gold} strokeWidth="1.4" />
    </g>
  );

  const Socket = ({ x, label }: { x: number; label: string }) => (
    <g>
      <rect x={x - 5} y="69" width="86" height="78" rx="6" fill="#111c2c" stroke="#7f96b8" strokeWidth="1.1" />
      <rect x={x} y="74" width="76" height="68" rx="5" fill={url('silver')} stroke="#eef5ff" strokeOpacity="0.65" strokeWidth="1" />
      <path d={`M ${x + 8} 84 L ${x + 28} 84 L ${x + 34} 90 L ${x + 66} 90`} fill="none" stroke="#5c6d82" strokeWidth="1" opacity="0.65" />
      <path d={`M ${x + 10} 132 L ${x + 30} 132 L ${x + 36} 126 L ${x + 66} 126`} fill="none" stroke="#5c6d82" strokeWidth="1" opacity="0.65" />
      <rect x={x + 8} y="93" width="60" height="28" rx="3" fill="#c3d0df" fillOpacity="0.65" stroke="#6f8096" strokeWidth="0.8" />
      <text x={x + 38} y="111" textAnchor="middle" fill="#162234" fontSize="12" fontWeight="700" fontFamily={FONT_MONO}>
        {label}
      </text>
      {[0, 1, 2, 3].map((i) => (
        <g key={i}>
          <rect x={x - 3} y={79 + i * 16} width="3" height="8" fill="#d9b25f" />
          <rect x={x + 76} y={79 + i * 16} width="3" height="8" fill="#d9b25f" />
        </g>
      ))}
    </g>
  );

  return (
    <SvgFrame
      prefix={prefix}
      slug="hw-cpu"
      category="CPU · NUMA 内存子系统"
      accent={C.blue}
      ariaLabel="双路 CPU NUMA 内存子系统示意图：两个 NUMA 域、DDR5 内存通道、PCIe Root Complex 与跨 Socket UPI 互联"
      meta="2P · UPI / xGMI"
      legend={[
        { color: C.blue, label: 'NUMA 0 / PCIe' },
        { color: C.purple, label: 'NUMA 1 / UPI' },
        { color: '#cfdbe8', label: 'IHS 金属顶盖' },
        { color: C.rose, label: '跨路高延迟路径' },
      ]}
    >
      {/* NUMA domains */}
      <rect x="190" y="46" width="160" height="188" rx="10" fill={C.blue} fillOpacity="0.045" stroke={C.blue} strokeOpacity="0.55" strokeWidth="1.2" strokeDasharray="6 4" />
      <rect x="370" y="46" width="160" height="188" rx="10" fill={C.purple} fillOpacity="0.045" stroke={C.purple} strokeOpacity="0.55" strokeWidth="1.2" strokeDasharray="6 4" />
      <T x={200} y={62} size={10.5} weight="600" fill={C.blue} mono>
        NUMA 0
      </T>
      <T x={520} y={62} size={10.5} weight="600" fill={C.purple} mono anchor="end">
        NUMA 1
      </T>

      {/* Motherboard traces between DIMMs and CPU */}
      {[200, 211, 314, 325].map((x) => (
        <line key={`d0-${x}`} x1={x + 3.7} x2={x < 250 ? 226 : 306} y1="114" y2="114" stroke={C.blue} strokeOpacity="0.4" strokeWidth="0.9" />
      ))}
      {[380, 391, 494, 505].map((x) => (
        <line key={`d1-${x}`} x1={x + 3.7} x2={x < 430 ? 408 : 484} y1="114" y2="114" stroke={C.purple} strokeOpacity="0.4" strokeWidth="0.9" />
      ))}

      <Dimm x={200} y={74} h={80} />
      <Dimm x={211} y={74} h={80} />
      <Dimm x={314} y={74} h={80} />
      <Dimm x={325} y={74} h={80} />

      <Dimm x={380} y={74} h={80} />
      <Dimm x={391} y={74} h={80} />
      <Dimm x={494} y={74} h={80} />
      <Dimm x={505} y={74} h={80} />

      <Socket x={228} label="CPU 0" />
      <Socket x={408} label="CPU 1" />

      {/* UPI cross-socket interconnect */}
      <Flow d="M 324 108 L 377 108" color={C.purple} w={2.6} both tone="purple" />
      <T x={350.5} y={96} anchor="middle" size={10} weight="700" fill={C.purple} mono>
        UPI
      </T>
      <T x={350.5} y={126} anchor="middle" size={10} fill={C.purple} mono>
        SYS
      </T>

      {/* Root Complexes */}
      <NodeBox x={221} y={156} w={90} h={28} rx={5} title="Root Complex" color={C.blue} titleSize={10} />
      <NodeBox x={401} y={156} w={90} h={28} rx={5} title="Root Complex" color={C.purple} titleSize={10} />
      <Flow d="M 266 142 L 266 155" color={C.blue} w={1.6} arrow={false} />
      <Flow d="M 446 142 L 446 155" color={C.purple} w={1.6} arrow={false} />

      {/* IOMMU block */}
      <rect x="497" y="159" width="24" height="22" rx="3" fill={url('die')} stroke={C.amber} strokeWidth="1.1" />
      <T x={509} y={174} size={10} anchor="middle" fill={C.amber} mono weight="600">
        IO
      </T>
      <Flow d="M 491 170 L 496 170" color={C.amber} w={1.2} />

      {/* PCIe slots */}
      {[202, 248, 294].map((x, i) => (
        <g key={`p0-${x}`}>
          <rect x={x} y="201" width="40" height="20" rx="3" fill={url('pcb')} stroke={C.blue} strokeWidth="1" />
          <T x={x + 20} y={215} size={10} anchor="middle" fill={C.text} mono>
            x16
          </T>
          <Flow d={`M 266 184 L 266 192 L ${x + 20} 192 L ${x + 20} 200`} color={C.blue} w={1.1} arrow={false} opacity={0.75} />
        </g>
      ))}
      {[382, 428, 474].map((x) => (
        <g key={`p1-${x}`}>
          <rect x={x} y="201" width="40" height="20" rx="3" fill={url('pcb')} stroke={C.purple} strokeWidth="1" />
          <T x={x + 20} y={215} size={10} anchor="middle" fill={C.text} mono>
            x16
          </T>
          <Flow d={`M 446 184 L 446 192 L ${x + 20} 192 L ${x + 20} 200`} color={C.purple} w={1.1} arrow={false} opacity={0.75} />
        </g>
      ))}

      {/* Cross-NUMA PCIe access path */}
      <Flow d="M 222 221 C 222 264, 494 264, 494 221" color={C.rose} w={1.6} dash="5 4" both tone="rose" />
      <T x={358} y={268} anchor="middle" size={10} fill={C.rose}>
        跨 NUMA PCIe 访问（绕 UPI，延迟更高）
      </T>

      <Callout side="left" y={78} tx={200} ty={98} color={C.blue} title="DDR5 内存通道" sub="多通道并行带宽" />
      <Callout side="left" y={126} tx={224} ty={110} color={C.cyan} title="NUMA 本地内存" sub="CPU0 直连低延迟" />
      <Callout side="left" y={176} tx={221} ty={170} color={C.blue} title="PCIe Root Complex" sub="Root Port 汇聚" />
      <Callout side="left" y={224} tx={204} ty={211} color={C.amber} title="PCIe 设备挂载点" sub="GPU / NIC 挂接" />

      <Callout side="right" y={78} tx={512} ty={98} color={C.purple} title="NUMA 1 内存域" sub="独立内存控制器" />
      <Callout side="right" y={124} tx={487} ty={110} color="#cfdbe8" title="CPU1 插槽 IHS" sub="Socket 1 顶盖" />
      <Callout side="right" y={174} tx={521} ty={170} color={C.amber} title="IOMMU" sub="DMA 地址翻译" />
      <Callout side="right" y={222} tx={514} ty={211} color={C.rose} title="跨 Socket 访存" sub="远端内存延迟高" />
    </SvgFrame>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. hw-pcie-switch — PCIe Switch 交换芯片扇出                                */
/* -------------------------------------------------------------------------- */
export function HwPcieSwitchFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('hw-pcie-switch');
  const dspX = [282, 334, 386, 438];
  const endX = [232, 316, 400, 484];

  return (
    <SvgFrame
      prefix={prefix}
      slug="hw-pcie-switch"
      category="PCIe SWITCH · 包交换扇出"
      accent={C.blue}
      ariaLabel="PCIe Switch 交换芯片扇出示意图：上行 USP、内部 Crossbar 矩阵、四路下行 DSP、PIX 直转与 ACS 上拉路径"
      meta="USP x16 → 4 × DSP"
      legend={[
        { color: C.blue, label: 'PCIe 链路' },
        { color: C.green, label: 'PIX 同 Switch 直转' },
        { color: C.amber, label: 'ACS 上拉 RC' },
      ]}
    >
      {/* CPU Root Complex */}
      <NodeBox x={285} y={42} w={150} h={38} title="CPU Root Complex" sub="Root Port · Gen5 x16" color={C.blue} titleSize={11.5} subSize={10} />

      {/* USP link */}
      <Flow d="M 360 80 L 360 103" color={C.blue} w={3.2} both tone="blue" />

      {/* Fanout traces behind endpoints */}
      {dspX.map((x, i) => (
        <Flow key={`fan-${i}`} d={`M ${x} 208 L ${x} 226 L ${endX[i]} 226 L ${endX[i]} 249`} color={C.blue} w={1.6} opacity={0.85} tone="blue" />
      ))}

      {/* ACS U-shaped redirection paths around switch body */}
      <Flow d="M 228 248 C 192 186, 206 62, 292 77" color={C.amber} w={1.6} dash="5 4" tone="amber" />
      <Flow d="M 428 77 C 514 62, 528 186, 320 248" color={C.amber} w={1.6} dash="5 4" tone="amber" />

      {/* Switch package */}
      <rect x="252" y="108" width="224" height="104" rx="10" fill="#050b14" opacity="0.5" />
      <rect x="248" y="104" width="224" height="104" rx="10" fill={url('tealpcb')} stroke={C.blue} strokeWidth="1.5" />
      {/* BGA perimeter pads */}
      {Array.from({ length: 18 }).map((_, i) => (
        <g key={`bga-${i}`}>
          <rect x={256 + i * 11.5} y="107" width="4" height="2.5" rx="0.6" fill="#9fb0c3" opacity="0.45" />
          <rect x={256 + i * 11.5} y="202" width="4" height="2.5" rx="0.6" fill="#9fb0c3" opacity="0.45" />
        </g>
      ))}

      {/* Crossbar die */}
      <rect x="268" y="118" width="184" height="74" rx="6" fill={url('die')} stroke={C.cyan} strokeOpacity="0.75" strokeWidth="1.1" />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <line key={`cv-${i}`} x1={284 + i * 30} x2={284 + i * 30} y1="122" y2="188" stroke={C.cyan} strokeOpacity="0.22" strokeWidth="1.4" />
      ))}
      {[0, 1, 2, 3].map((i) => (
        <line key={`ch-${i}`} x1="272" x2="448" y1={130 + i * 16} y2={130 + i * 16} stroke={C.blue} strokeOpacity="0.24" strokeWidth="1.4" />
      ))}

      {/* PIX internal crossbar hop */}
      <Flow d="M 282 192 C 282 122, 334 122, 334 192" color={C.green} w={2.4} tone="green" />

      <rect x="292" y="168" width="136" height="23" rx="4" fill="#0b1320" fillOpacity="0.94" stroke={C.blue} strokeOpacity="0.45" strokeWidth="1" />
      <T x={360} y={183.5} anchor="middle" size={11} weight="600" fill={C.text}>
        Crossbar 交换矩阵
      </T>

      {/* DSP port blocks */}
      {dspX.map((x, i) => (
        <g key={`dsp-${x}`}>
          <rect x={x - 16} y="196" width="32" height="16" rx="3" fill="#0e1d30" stroke={C.blue} strokeWidth="1.2" />
          <T x={x} y={207.5} size={10} anchor="middle" fill={C.blue} mono>
            DSP{i + 1}
          </T>
        </g>
      ))}
      {/* USP port block */}
      <rect x="344" y="98" width="32" height="14" rx="3" fill="#162d3e" stroke={C.blue} strokeWidth="1.2" />

      {/* Endpoint cards */}
      {['GPU 0', 'GPU 1', 'NIC 0', 'NIC 1'].map((label, i) => (
        <NodeBox
          key={label}
          x={endX[i] - 36}
          y={250}
          w={72}
          h={40}
          title={label}
          color={label.startsWith('GPU') ? C.green : C.sky}
          titleSize={11.5}
        />
      ))}

      <Callout side="left" y={70} tx={350} ty={92} color={C.blue} title="USP 上行端口" sub="x16 连 CPU RC" />
      <Callout side="left" y={126} tx={250} ty={132} color={C.blue} title="PCIe Switch ASIC" sub="多端口 TLP 转发" />
      <Callout side="left" y={176} tx={296} ty={140} color={C.green} title="PIX 同 Switch 直转" sub="DSP1→DSP2 不过 RC" />
      <Callout side="left" y={224} tx={230} ty={228} color={C.blue} title="DSP 下行端口" sub="DSP1..DSP4 扇出" />

      <Callout side="right" y={92} tx={476} ty={88} color={C.amber} title="ACS ReqRedir" sub="U 形上拉经 RC" />
      <Callout side="right" y={146} tx={450} ty={146} color={C.cyan} title="内部交换矩阵" sub="非阻塞包交换" />
      <Callout side="right" y={202} tx={440} ty={224} color={C.sky} title="GPU 与 NIC 混挂" sub="P2P 与 DMA 分流" />

    </SvgFrame>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. hw-nvswitch — NVSwitch 全互联                                             */
/* -------------------------------------------------------------------------- */
export function HwNvSwitchFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('hw-nvswitch');

  const GpuNode = ({ x, y, label, color }: { x: number; y: number; label: string; color: string }) => (
    <g>
      <rect x={x} y={y} width="64" height="38" rx="6" fill={url('tealpcb')} stroke={color} strokeWidth="1.3" />
      <rect x={x + 7} y={y + 7} width="18" height="24" rx="2" fill={url('die')} stroke={color} strokeWidth="0.9" />
      <rect x={x + 28} y={y + 7} width="29" height="5" rx="1" fill={C.cyan} fillOpacity="0.35" />
      <rect x={x + 28} y={y + 26} width="29" height="5" rx="1" fill={C.cyan} fillOpacity="0.35" />
      <T x={x + 42.5} y={y + 23} size={10.5} weight="600" anchor="middle" fill={C.text} mono>
        {label}
      </T>
    </g>
  );

  const bundle = (d0: string, d1: string, d2: string, d3: string) => (
    <g>
      {[d0, d1, d2, d3].map((d, i) => (
        <Flow key={i} d={d} color={C.cyan} w={2} arrow={false} both={false} opacity={0.92} />
      ))}
      <Flow d={d1} color={C.cyan} w={1.5} both opacity={0.95} />
    </g>
  );

  return (
    <SvgFrame
      prefix={prefix}
      slug="hw-nvswitch"
      category="NVLINK · 交换互联"
      accent={C.cyan}
      ariaLabel="NVSwitch 全互联结构图：GPU 通过 NVLink 总线接入 NVSwitch Crossbar，任意 GPU 对等通信并可扩展至 NVL72 机架域"
      meta="NVLink 4 · All-to-All"
      legend={[
        { color: C.cyan, label: 'NVLink 聚合总线' },
        { color: C.purple, label: 'NVLS 在网归约' },
        { color: '#38bdf8', label: '机架铜缆背板' },
      ]}
    >
      {/* Bundles from 4 GPUs to switch */}
      {bundle(
        'M 260 56 C 278 56, 276 112, 292 112',
        'M 260 62 C 276 62, 274 118, 292 118',
        'M 260 68 C 274 68, 272 124, 292 124',
        'M 260 74 C 272 74, 270 130, 292 130',
      )}
      {bundle(
        'M 460 56 C 442 56, 444 112, 428 112',
        'M 460 62 C 444 62, 446 118, 428 118',
        'M 460 68 C 446 68, 448 124, 428 124',
        'M 460 74 C 448 74, 450 130, 428 130',
      )}
      {bundle(
        'M 260 226 C 276 226, 278 178, 292 178',
        'M 260 232 C 274 232, 276 184, 292 184',
        'M 260 238 C 272 238, 274 190, 292 190',
        'M 260 244 C 270 244, 272 196, 292 196',
      )}
      {bundle(
        'M 460 226 C 444 226, 442 178, 428 178',
        'M 460 232 C 446 232, 444 184, 428 184',
        'M 460 238 C 448 238, 446 190, 428 190',
        'M 460 244 C 450 244, 448 196, 428 196',
      )}

      {/* Four representative GPUs */}
      <GpuNode x={196} y={46} label="GPU0" color={C.green} />
      <GpuNode x={460} y={46} label="GPU1" color={C.green} />
      <GpuNode x={196} y={222} label="GPU2" color={C.green} />
      <GpuNode x={460} y={222} label="GPU3" color={C.green} />
      <T x={228} y={98} anchor="middle" size={10} fill={C.muted}>
        … 8 卡域
      </T>

      {/* NVSwitch package */}
      <rect x="292" y="102" width="136" height="108" rx="10" fill={url('tealpcb')} stroke={C.cyan} strokeWidth="1.5" />
      <rect x="304" y="112" width="112" height="66" rx="5" fill={url('die')} stroke={C.cyan} strokeOpacity="0.65" strokeWidth="1" />
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <g key={`nvx-${i}`}>
          <line x1={313 + i * 12.5} x2={313 + i * 12.5} y1="115" y2="175" stroke={C.cyan} strokeOpacity="0.25" strokeWidth="1.2" />
          {i < 6 ? (
            <line x1="307" x2="413" y1={119 + i * 10.5} y2={119 + i * 10.5} stroke={C.cyan} strokeOpacity="0.22" strokeWidth="1.2" />
          ) : null}
        </g>
      ))}
      {/* Crossbar intersection highlights */}
      {[0, 1, 2, 3].map((i) => (
        <circle key={`xh-${i}`} cx={313 + i * 25 + 6} cy={124 + i * 10.5} r="2.2" fill={C.cyan} />
      ))}
      <T x={360} y={194} anchor="middle" size={11.5} weight="700" fill={C.text} mono>
        NVSwitch
      </T>

      {/* NVSwitch Tray expansion */}
      <Flow d="M 360 210 L 360 232" color={C.cyan} w={1.8} dash="4 3" both />
      <rect x="278" y="234" width="164" height="54" rx="8" fill={C.cyan} fillOpacity="0.05" stroke={C.cyan} strokeOpacity="0.75" strokeWidth="1.2" strokeDasharray="5 4" />
      <T x={360} y={255} anchor="middle" size={11} weight="600" fill={C.cyan}>
        NVSwitch Tray（NVL72）
      </T>
      <T x={360} y={273} anchor="middle" size={10} fill={C.sub2}>
        铜缆背板 · 72 卡 Scale-up
      </T>

      <Callout side="left" y={70} tx={196} ty={64} color={C.green} title="GPU0..GPU3" sub="代表性 8 卡域" />
      <Callout side="left" y={122} tx={277} ty={118} color={C.cyan} title="NVLink 端口聚合" sub="多链路带宽捆绑" />
      <Callout side="left" y={174} tx={292} ty={170} color={C.purple} title="NVLS 在网归约" sub="AllReduce 加速" />
      <Callout side="left" y={248} tx={196} ty={242} color={C.cyan} title="机内对等带宽" sub="任意 GPU 两两等速" />

      <Callout side="right" y={70} tx={524} ty={64} color={C.cyan} title="显存语义互访" sub="Load / Store / P2P" />
      <Callout side="right" y={124} tx={428} ty={130} color={C.cyan} title="NVSwitch 交换 ASIC" sub="Crossbar 全互联" />
      <Callout side="right" y={178} tx={428} ty={186} color={C.blue} title="与 PCIe 域解耦" sub="通信不过 CPU RC" />
      <Callout side="right" y={256} tx={442} ty={258} color={C.cyan} title="机架级扩展域" sub="背板铜互联 72 卡" />
    </SvgFrame>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. hw-nic — HCA / NIC RDMA 数据通路                                         */
/* -------------------------------------------------------------------------- */
export function HwNicFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('hw-nic');
  const ModuleShell = ({ x, y, w, h, color, children }: { x: number; y: number; w: number; h: number; color: string; children?: ReactNode }) => (
    <g>
      <rect x={x} y={y} width={w} height={h} rx="4" fill={url('slate')} stroke={color} strokeWidth="1.2" />
      <rect x={x + 1} y={y + 1} width={w - 2} height="3" rx="1" fill={color} opacity="0.25" />
      {children}
    </g>
  );

  return (
    <SvgFrame
      prefix={prefix}
      slug="hw-nic"
      category="HCA / NIC · 数据通路解剖"
      accent={C.cyan}
      ariaLabel="ConnectX-7 级 RDMA 网卡数据通路解剖图：PCIe DMA、队列管理、RDMA 传输引擎、MAC 与 SerDes、OSFP 光口与 Doorbell"
      meta="CONNECTX-7 · 400G"
      legend={[
        { color: C.blue, label: 'PCIe / DMA' },
        { color: C.cyan, label: 'RDMA 处理' },
        { color: C.sky, label: 'MAC / SerDes' },
        { color: C.gold, label: 'Doorbell / MMIO' },
      ]}
    >
      {/* PCIe bracket at network side */}
      <rect x="526" y="94" width="5" height="144" rx="1.5" fill="#9fb0c3" opacity="0.8" />

      {/* PCB body */}
      <rect x="206" y="109" width="316" height="126" rx="8" fill="#050b14" opacity="0.5" />
      <rect x="202" y="105" width="316" height="126" rx="8" fill={url('pcb')} stroke={C.pcbStroke} strokeWidth="1.5" />
      <rect x="207" y="110" width="306" height="116" rx="6" fill="none" stroke="#3ca27b" strokeOpacity="0.25" strokeWidth="0.8" />

      {/* PCIe edge fingers on left */}
      <rect x="186" y="128" width="17" height="76" rx="2" fill="#15402d" stroke={C.pcbStroke} strokeWidth="1" />
      {Array.from({ length: 13 }).map((_, i) => (
        <rect key={`nic-pf-${i}`} x="188" y={132 + i * 5.4} width="13" height="2.6" rx="0.5" fill={C.gold} />
      ))}
      <line x1="194.5" x2="194.5" y1="128" y2="204" stroke="#0b1320" strokeWidth="1.5" />

      {/* Group side captions */}

      {/* Flow arrows between modules */}
      <Flow d="M 258 170 L 269 170" color={C.blue} w={2} />
      <Flow d="M 322 170 L 333 170" color={C.cyan} w={2} />
      <Flow d="M 396 170 L 407 170" color={C.cyan} w={2} />
      <Flow d="M 454 170 L 465 170" color={C.sky} w={2} />

      {/* M1 PCIe / DMA */}
      <ModuleShell x={210} y={138} w={48} h={64} color={C.blue}>
        <T x={234} y={157} size={10.5} anchor="middle" weight="700" fill={C.blue} mono>
          PCIe
        </T>
        <T x={234} y={171} size={10} anchor="middle" fill={C.text} mono>
          DMA
        </T>
        <rect x="218" y="180" width="32" height="13" rx="2" fill={url('die')} stroke={C.blue} strokeOpacity="0.5" strokeWidth="0.8" />
        <line x1="223" x2="245" y1="186.5" y2="186.5" stroke={C.blue} strokeWidth="1.4" />
      </ModuleShell>

      {/* M2 Queue / ICM */}
      <ModuleShell x={270} y={138} w={52} h={64} color={C.cyan}>
        <T x={296} y={155} size={10} anchor="middle" weight="600" fill={C.text}>
          队列管理
        </T>
        <T x={296} y={168} size={10} anchor="middle" fill={C.cyan} mono>
          ICM/MTT
        </T>
        {[0, 1, 2].map((i) => (
          <rect key={i} x={278} y={176 + i * 7.5} width={36 - i * 6} height="4.5" rx="1" fill={C.cyan} fillOpacity={0.45 - i * 0.1} stroke={C.cyan} strokeOpacity="0.6" strokeWidth="0.6" />
        ))}
      </ModuleShell>

      {/* M3 RDMA engine */}
      <ModuleShell x={334} y={130} w={62} h={80} color={C.cyan}>
        <T x={365} y={149} size={11} anchor="middle" weight="700" fill={C.cyan} mono>
          RDMA
        </T>
        <T x={365} y={164} size={10.5} anchor="middle" weight="600" fill={C.text}>
          传输引擎
        </T>
        <rect x="341" y="173" width="48" height="13" rx="2" fill="#0b1320" stroke={C.cyan} strokeOpacity="0.45" strokeWidth="0.8" />
        <T x={365} y={183} size={10} anchor="middle" fill={C.sub} mono>
          BTH / PSN
        </T>
        <rect x="341" y="190" width="48" height="13" rx="2" fill="#0b1320" stroke={C.cyan} strokeOpacity="0.45" strokeWidth="0.8" />
        <T x={365} y={200} size={10} anchor="middle" fill={C.sub}>
          RC / UD
        </T>
      </ModuleShell>

      {/* M4 MAC / SerDes */}
      <ModuleShell x={408} y={138} w={46} h={64} color={C.sky}>
        <T x={431} y={158} size={10.5} anchor="middle" weight="700" fill={C.sky} mono>
          MAC
        </T>
        <T x={431} y={173} size={10} anchor="middle" fill={C.text} mono>
          PHY
        </T>
        <path d="M 416 188 Q 423 180 431 188 T 446 188" fill="none" stroke={C.sky} strokeWidth="1.4" />
      </ModuleShell>

      {/* M5 OSFP cage + module */}
      <rect x="466" y="128" width="50" height="84" rx="4" fill={url('silver')} stroke="#e6f0ff" strokeOpacity="0.6" strokeWidth="1" />
      {[0, 1, 2, 3, 4].map((i) => (
        <line key={i} x1={471 + i * 9.5} x2={471 + i * 9.5} y1="132" y2="148" stroke="#5c6d82" strokeWidth="2" />
      ))}
      <rect x="471" y="152" width="40" height="40" rx="3" fill="#101b2c" stroke="#53657d" strokeWidth="1" />
      <rect x="474" y="157" width="42" height="30" rx="2" fill="#1f3147" stroke={C.sky} strokeOpacity="0.5" strokeWidth="0.8" />
      <T x={490} y={176} size={10} anchor="middle" fill={C.text} mono weight="600">
        OSFP
      </T>
      {/* Optical tips glow */}
      <circle cx="523" cy="165" r="5" fill={C.cyan} opacity="0.22" />
      <circle cx="523" cy="165" r="2" fill={C.cyan} />
      <circle cx="523" cy="179" r="5" fill={C.purple} opacity="0.22" />
      <circle cx="523" cy="179" r="2" fill={C.purple} />

      {/* UAR Doorbell box */}
      <NodeBox x={236} y={46} w={168} h={40} title="UAR Doorbell 门铃页" sub="MMIO 映射到用户态" color={C.gold} titleSize={11} subSize={10} />
      <Flow d="M 296 86 L 296 137" color={C.gold} w={1.6} dash="4 3" tone="gold" />

      {/* Bottom on-board trace */}
      <path d="M 210 222 L 440 222" fill="none" stroke={C.cyan} strokeOpacity="0.3" strokeWidth="1" />
      <T x={360} y={264} anchor="middle" size={10} fill={C.muted}>
        QP / CQ 上下文缓存于 ICM，门铃触发后硬件异步执行
      </T>

      <Callout side="left" y={66} tx={236} ty={66} color={C.gold} title="verbs 用户态敲门" sub="绕过内核 · 低延迟" />
      <Callout side="left" y={134} tx={187} ty={156} color={C.blue} title="PCIe Gen5 x16" sub="GDR 直读写显存" />
      <Callout side="left" y={208} tx={288} ty={202} color={C.cyan} title="WQE 拉取与回写" sub="CQE 完成通知" />

      <Callout side="right" y={78} tx={376} ty={130} color={C.cyan} title="RDMA 传输引擎" sub="BTH 封解包 · 重传" />
      <Callout side="right" y={144} tx={524} ty={165} color={C.sky} title="OSFP 光口" sub="400G / 800G 速率" />
      <Callout side="right" y={212} tx={374} ty={211} color={C.amber} title="PD / MR / rkey" sub="权限与内存保护" />
    </SvgFrame>
  );
}

/* -------------------------------------------------------------------------- */
/* 6. hw-storage — NVMe 阵列与 GDS 存储路径                                    */
/* -------------------------------------------------------------------------- */
export function HwStorageFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('hw-storage');

  const Ssd = ({ y }: { y: number }) => (
    <g>
      <rect x="200" y={y} width="76" height="42" rx="4" fill="#223044" stroke="#6f86a8" strokeWidth="1.1" />
      {/* NAND packages 3 x 2 */}
      {[0, 1, 2].map((col) =>
        [0, 1].map((row) => (
          <rect
            key={`${col}-${row}`}
            x={206 + col * 9.5}
            y={y + 7 + row * 14}
            width="7.5"
            height="11"
            rx="1"
            fill={url('pcb')}
            stroke={C.pcbStroke}
            strokeWidth="0.8"
          />
        )),
      )}
      {/* Controller */}
      <rect x="238" y={y + 11} width="18" height="20" rx="2" fill={url('die')} stroke={C.cyan} strokeWidth="1" />
      <rect x="260" y={y + 8} width="8" height="26" rx="1" fill="#172236" />
      {Array.from({ length: 5 }).map((_, i) => (
        <rect key={i} x="272" y={y + 9 + i * 5} width="5" height="2.4" fill={C.gold} />
      ))}
    </g>
  );

  return (
    <SvgFrame
      prefix={prefix}
      slug="hw-storage"
      category="NVMe · 存储与数据路径"
      accent={C.amber}
      ariaLabel="NVMe 存储阵列与两条数据路径对比图：传统经主机 DRAM 两次拷贝路径与 GPUDirect Storage / NVMe-oF 直读路径"
      legend={[
        { color: C.green, label: 'GDS 显存直读' },
        { color: C.amber, label: '传统 CPU 拷贝' },
        { color: C.cyan, label: 'NVMe 控制器' },
        { color: C.sky, label: '存储网络接口' },
      ]}
    >
      {/* NVMe drive enclosure */}
      <rect x="192" y="50" width="92" height="210" rx="8" fill="#162132" stroke="#4b6280" strokeWidth="1.3" />
      <rect x="195" y="53" width="86" height="6" rx="2" fill="#cfdbe8" opacity="0.14" />
      <Ssd y={62} />
      <Ssd y={110} />
      <Ssd y={158} />
      <Ssd y={206} />
      <T x={238} y={276} anchor="middle" size={10.5} fill={C.sub} mono>
        NVMe SSD ×4
      </T>

      {/* PCIe backplane bus from SSDs to target */}
      <line x1="294" x2="294" y1="83" y2="227" stroke={C.blue} strokeWidth="1.6" opacity="0.75" />
      {[83, 131, 179, 227].map((y) => (
        <line key={`ssd-bus-${y}`} x1="284" x2="294" y1={y} y2={y} stroke={C.blue} strokeWidth="1.4" />
      ))}
      <Flow d="M 294 110 L 303 110" color={C.blue} w={1.6} />
      <Flow d="M 294 142 L 303 142" color={C.blue} w={1.6} />

      {/* Storage target server */}
      <rect x="304" y="56" width="92" height="108" rx="8" fill={url('slate')} stroke={C.blue} strokeWidth="1.3" />
      <T x={350} y={77} anchor="middle" size={11} weight="600" fill={C.text} mono>
        Storage Target
      </T>
      <T x={350} y={92} anchor="middle" size={10} fill={C.sub2}>
        存储服务器
      </T>
      <rect x="315" y="104" width="32" height="32" rx="4" fill={url('die')} stroke={C.amber} strokeWidth="1.1" />
      <T x={331} y={124} anchor="middle" size={10} fill={C.amber} mono>
        CPU
      </T>
      <rect x="353" y="104" width="32" height="32" rx="4" fill={url('die')} stroke={C.cyan} strokeWidth="1.1" />
      <T x={369} y={124} anchor="middle" size={10} fill={C.cyan} mono>
        NVMe
      </T>
      <Flow d="M 347 120 L 352 120" color={C.sub} w={1.2} both />
      {/* Storage CPU involvement highlight */}
      <rect x="313" y="102" width="36" height="36" rx="5" fill="none" stroke={C.amber} strokeOpacity="0.4" strokeDasharray="3 2" strokeWidth="1" />

      {/* Storage NIC on direct path */}
      <Flow d="M 396 84 L 405 84" color={C.green} w={2.6} />
      <Flow d="M 450 84 L 457 84" color={C.green} w={2.6} />
      <rect x="406" y="60" width="44" height="48" rx="5" fill={url('tealpcb')} stroke={C.sky} strokeWidth="1.2" />
      <T x={428} y={80} anchor="middle" size={10.5} weight="700" fill={C.sky} mono>
        NIC
      </T>
      <T x={428} y={96} anchor="middle" size={10} fill={C.sub} mono>
        400G
      </T>
      <T x={376} y={45} anchor="middle" size={10.5} weight="600" fill={C.green}>
        NVMe-oF / GDS 直读
      </T>

      {/* GPU HBM target */}
      <rect x="458" y="58" width="70" height="52" rx="7" fill={url('tealpcb')} stroke={C.green} strokeWidth="1.4" />
      <rect x="466" y="67" width="20" height="20" rx="2" fill={url('die')} stroke={C.green} strokeWidth="1" />
      {[0, 1, 2].map((i) => (
        <rect key={i} x={491 + i * 10} y="69" width="7" height="16" rx="1" fill={C.sky} fillOpacity="0.45" stroke={C.sky} strokeWidth="0.7" />
      ))}
      <T x={493} y={102} anchor="middle" size={10.5} weight="600" fill={C.text} mono>
        GPU HBM
      </T>

      {/* Traditional path via host DRAM */}
      <Flow d="M 331 164 L 331 228 L 457 228" color={C.amber} w={2} dash="6 4" tone="amber" />
      <Flow d="M 495 202 L 495 111" color={C.amber} w={2} dash="6 4" tone="amber" />
      <T x={392} y={250} anchor="middle" size={10} fill={C.amber}>
        传统路径：两次拷贝
      </T>
      <circle cx="331" cy="188" r="8" fill={C.amber} />
      <T x={331} y={191.6} anchor="middle" size={10} weight="700" fill={C.bg1} mono>
        1
      </T>
      <circle cx="495" cy="158" r="8" fill={C.amber} />
      <T x={495} y={161.6} anchor="middle" size={10} weight="700" fill={C.bg1} mono>
        2
      </T>

      {/* Host DRAM */}
      <rect x="458" y="202" width="70" height="50" rx="6" fill={url('slate')} stroke={C.blue} strokeWidth="1.2" />
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x={467 + i * 13} y="209" width="8" height="14" rx="1.5" fill={url('pcb')} stroke={C.blue} strokeOpacity="0.7" strokeWidth="0.8" />
      ))}
      <T x={493} y={242} anchor="middle" size={10.5} weight="600" fill={C.text}>
        主机 DRAM
      </T>

      <Callout side="left" y={78} tx={208} ty={80} color={C.cyan} title="NVMe 颗粒阵列" sub="NAND Flash 堆叠" />
      <Callout side="left" y={140} tx={242} ty={126} color={C.blue} title="NVMe 主控" sub="PCIe Gen4 / Gen5" />
      <Callout side="left" y={202} tx={294} ty={196} color={C.blue} title="NVMe 协议队列" sub="SQ / CQ 队列提交" />

      <Callout side="right" y={42} tx={428} ty={60} color={C.sky} title="存储网络接口" sub="100 / 200 / 400G" />
      <Callout side="right" y={88} tx={528} ty={84} color={C.green} title="GPUDirect Storage" sub="存储直通 GPU 显存" />
      <Callout side="right" y={132} tx={495} ty={132} color={C.amber} title="CPU 参与搬运" sub="DRAM 中转拷贝" />
      <Callout side="right" y={228} tx={528} ty={228} color={C.blue} title="主机 DRAM" sub="内核页缓存缓冲" />
    </SvgFrame>
  );
}
