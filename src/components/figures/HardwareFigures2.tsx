import type { ReactElement, ReactNode } from 'react';
import { C, Callout, Flow, FONT_MONO, NodeBox, SvgFrame, T, Tag, useSvg, useSvgPrefix } from './Primitives';

/* -------------------------------------------------------------------------- */
/* 7. hw-ib-leaf — IB Leaf 接入交换机（前面板 + 内部流水线）                   */
/* -------------------------------------------------------------------------- */
export function HwIbLeafFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('hw-ib-leaf');

  const pluggedTop = [0, 1, 2, 5];
  const pluggedBot = [1, 4, 6];

  const OsfpPort = ({ x, y, plugged }: { x: number; y: number; plugged: boolean }) => (
    <g>
      <rect x={x} y={y} width="26" height="19" rx="2" fill="#0b1320" stroke="#627694" strokeWidth="1" />
      <rect x={x + 3} y={y + 4} width="20" height="11" rx="1" fill="#18253a" stroke="#3b4e6b" strokeWidth="0.7" />
      {plugged ? (
        <g>
          <rect x={x - 1} y={y - 1} width="28" height="20" rx="2" fill="#3a2c63" stroke={C.purple} strokeWidth="1" />
          <rect x={x + 2} y={y + 2} width="24" height="3" rx="1" fill="#c4b5fd" opacity="0.35" />
          <path d={`M ${x + 5} ${y + 21} L ${x + 21} ${y + 21}`} stroke="#d8c7ff" strokeWidth="1.6" strokeLinecap="round" />
        </g>
      ) : null}
    </g>
  );

  return (
    <SvgFrame
      prefix={prefix}
      slug="hw-ib-leaf"
      category="INFINIBAND · LEAF 接入交换机"
      accent={C.purple}
      ariaLabel="InfiniBand Leaf 接入交换机双层结构图：上面板 OSFP 端口阵列与管理口，下剖面 PHY、SL/VL 信用队列、Crossbar 与 LFT 查表、输出链路流控"
      meta="NDR 400G · LID / LFT"
      legend={[
        { color: C.purple, label: 'IB 报文流向' },
        { color: '#a78bfa', label: 'OSFP 光模块' },
        { color: C.cyan, label: '链路信用 Credit' },
        { color: C.gold, label: 'LFT 查表' },
      ]}
    >
      {/* Upper front-panel chassis */}
      <rect x="198" y="55" width="328" height="76" rx="7" fill="#050b14" opacity="0.55" />
      <rect x="196" y="50" width="328" height="78" rx="7" fill={url('slate')} stroke="#8b7ec8" strokeWidth="1.3" />
      <rect x="199" y="53" width="322" height="4" rx="2" fill="#e6f0ff" opacity="0.1" />

      {/* Management block */}
      <rect x="202" y="60" width="34" height="50" rx="3" fill="#121d2e" stroke="#53657d" strokeWidth="1" />
      <rect x="207" y="65" width="18" height="14" rx="2" fill="#0b1320" stroke="#9fb0c3" strokeWidth="0.9" />
      {[0, 1, 2].map((i) => (
        <circle key={i} cx={210 + i * 6} cy="87" r="1.8" fill={i === 1 ? C.amber : C.green} />
      ))}
      <T x={219} y={105} size={10} anchor="middle" fill={C.sub} mono>
        MGMT
      </T>

      {/* 2 x 8 OSFP ports */}
      {Array.from({ length: 8 }).map((_, i) => (
        <g key={`p-row-${i}`}>
          <OsfpPort x={246 + i * 32} y={59} plugged={pluggedTop.includes(i)} />
          <OsfpPort x={246 + i * 32} y={85} plugged={pluggedBot.includes(i)} />
        </g>
      ))}
      {/* Status LED column */}
      {[63, 71, 89, 97].map((y, i) => (
        <circle key={i} cx="514" cy={y} r="1.8" fill={i === 2 ? C.amber : C.green} />
      ))}
      <T x={360} y={122} anchor="middle" size={10} fill={C.sub2}>
        前面板 OSFP 端口阵列（插紫色模块为已接入链路）
      </T>

      {/* Cutaway drop lines */}
      {[236, 288, 432, 484].map((x) => (
        <Flow key={`drop-${x}`} d={`M ${x} 128 L ${x} 157`} color={C.purple} w={1.4} dash="3 3" opacity={0.75} />
      ))}

      {/* Lower pipeline: 4 stages */}
      {/* S1 PHY / SerDes */}
      <rect x="194" y="160" width="74" height="108" rx="7" fill={url('slate')} stroke={C.sky} strokeOpacity="0.75" strokeWidth="1.2" />
      <T x={231} y={178} anchor="middle" size={10.5} weight="600" fill={C.text}>
        端口物理层
      </T>
      <T x={231} y={192} anchor="middle" size={10} fill={C.sky} mono>
        PHY/SerDes
      </T>
      {[0, 1, 2].map((i) => (
        <path key={i} d={`M 204 ${206 + i * 10} Q 214 ${198 + i * 10} 231 ${206 + i * 10} T 258 ${206 + i * 10}`} fill="none" stroke={C.sky} strokeOpacity={0.8 - i * 0.2} strokeWidth="1.3" />
      ))}
      <T x={231} y={254} anchor="middle" size={10} fill={C.sub2}>
        信号编解码
      </T>

      {/* S2 Input buffer SL/VL queues */}
      <rect x="280" y="160" width="74" height="108" rx="7" fill={url('slate')} stroke={C.cyan} strokeOpacity="0.8" strokeWidth="1.2" />
      <T x={317} y={178} anchor="middle" size={10.5} weight="600" fill={C.text}>
        输入信用缓冲
      </T>
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <rect x="288" y={188 + i * 16} width="56" height="11" rx="2" fill="#0b1320" stroke={C.cyan} strokeOpacity="0.4" strokeWidth="0.8" />
          <rect x="289.5" y={189.5 + i * 16} width={40 - i * 10} height="8" rx="1.2" fill={C.cyan} fillOpacity={0.45 - i * 0.1} />
        </g>
      ))}
      <T x={317} y={242} anchor="middle" size={10} fill={C.cyan} mono>
        Credits
      </T>
      <T x={317} y={256} anchor="middle" size={10} fill={C.sub2}>
        SL/VL 分道
      </T>

      {/* S3 Crossbar + LFT */}
      <rect x="366" y="160" width="74" height="108" rx="7" fill={url('slate')} stroke={C.purple} strokeWidth="1.5" />
      {[0, 1, 2, 3].map((i) => (
        <g key={i}>
          <line x1={378 + i * 13} x2={378 + i * 13} y1="182" y2="214" stroke={C.purple} strokeOpacity="0.45" strokeWidth="1.2" />
          {i < 3 ? <line x1="373" x2="433" y1={188 + i * 11} y2={188 + i * 11} stroke={C.purple} strokeOpacity="0.4" strokeWidth="1.2" /> : null}
        </g>
      ))}
      <rect x="380" y="186" width="8" height="8" rx="1" fill={C.gold} />
      <rect x="406" y="197" width="8" height="8" rx="1" fill={C.purple} />
      <T x={403} y={231} anchor="middle" size={10.5} weight="600" fill={C.text} mono>
        Crossbar
      </T>
      <T x={403} y={247} anchor="middle" size={10} fill={C.gold}>
        LFT 查表
      </T>
      <T x={403} y={260} anchor="middle" size={10} fill={C.sub2}>
        LID → 端口
      </T>

      {/* S4 Output ports & link flow control */}
      <rect x="452" y="160" width="74" height="108" rx="7" fill={url('slate')} stroke={C.purple} strokeOpacity="0.8" strokeWidth="1.2" />
      <T x={489} y={178} anchor="middle" size={10.5} weight="600" fill={C.text}>
        输出端口调度
      </T>
      <rect x="462" y="188" width="52" height="14" rx="2" fill={url('pcb')} stroke={C.purple} strokeWidth="1" />
      <rect x="462" y="210" width="52" height="14" rx="2" fill={url('pcb')} stroke={C.purple} strokeWidth="1" />
      <Flow d="M 512 228 L 466 228" color={C.cyan} w={1.2} dash="3 2" />
      <T x={489} y={248} anchor="middle" size={10} fill={C.cyan}>
        Credit 回传
      </T>
      <T x={489} y={261} anchor="middle" size={10} fill={C.sub2}>
        无丢包链路层
      </T>

      {/* Forward packet flow arrows + packet dots */}
      <Flow d="M 268 214 L 279 214" color={C.purple} w={2.4} />
      <Flow d="M 354 214 L 365 214" color={C.purple} w={2.4} />
      <Flow d="M 440 214 L 451 214" color={C.purple} w={2.4} />
      <circle cx="274" cy="214" r="2.5" fill="#f3e8ff" />
      <circle cx="360" cy="214" r="2.5" fill="#f3e8ff" />
      <circle cx="446" cy="214" r="2.5" fill="#f3e8ff" />

      <Callout side="left" y={74} tx={196} ty={80} color={C.purple} title="MLNX-OS 管理" sub="OpenSM 带外配置" />
      <Callout side="left" y={132} tx={259} ty={104} color={C.purple} title="OSFP 高速端口" sub="NDR 400G 接入" />
      <Callout side="left" y={176} tx={194} ty={186} color={C.sky} title="端口 PHY / SerDes" sub="高速信号收发" />
      <Callout side="left" y={286} tx={292} ty={268} color={C.cyan} title="SL / VL 队列" sub="按优先级分道缓存" />

      <Callout side="right" y={150} tx={436} ty={160} color={C.gold} title="LFT 转发表" sub="由 SM 下发 · LID 查表" />
      <Callout side="right" y={214} tx={526} ty={214} color={C.cyan} title="链路信用流控" sub="Credits 无丢包" />
      <Callout side="right" y={286} tx={404} ty={268} color={C.purple} title="LID 路由转发" sub="本地标识线性映射" />
    </SvgFrame>
  );
}

/* -------------------------------------------------------------------------- */
/* 8. hw-ib-spine — IB Spine 在 Fat-tree 中的位置与多路径                      */
/* -------------------------------------------------------------------------- */
export function HwIbSpineFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('hw-ib-spine');
  const leaves = [
    { cx: 226, label: 'L0' },
    { cx: 314, label: 'L1' },
    { cx: 402, label: 'L2' },
    { cx: 490, label: 'L3' },
  ];

  return (
    <SvgFrame
      prefix={prefix}
      slug="hw-ib-spine"
      category="INFINIBAND · SPINE 核心层"
      accent={C.purple}
      ariaLabel="InfiniBand Spine 核心交换机在 Fat-tree 中的位置与多路径示意图：两台 Spine、四台 Leaf 多平面互连与两条等价转发路径"
      meta="FAT-TREE · CLOS"
      legend={[
        { color: C.cyan, label: '高亮路径 A' },
        { color: '#7f96b8', label: '等价路径 B' },
        { color: C.purple, label: '多平面 Clos 链路' },
      ]}
    >
      {/* Background fabric links (all other leaf-spine pairs) */}
      {leaves.slice(1, 3).flatMap((lf, li) =>
        [288, 432].map((sx, si) => (
          <line key={`bg-${li}-${si}`} x1={lf.cx} y1="196" x2={sx + (li === 0 ? 8 : -8)} y2="86" stroke={C.purple} strokeOpacity="0.28" strokeWidth="1.4" />
        )),
      )}
      {/* Partial faint links on L0 and L3 to other spine */}
      <line x1="236" y1="196" x2="432" y2="86" stroke="#7f96b8" strokeOpacity="0.22" strokeWidth="1.2" />
      <line x1="480" y1="196" x2="288" y2="86" stroke="#7f96b8" strokeOpacity="0.22" strokeWidth="1.2" />

      {/* Path B (gray equivalent path L0 -> S1 -> L3) */}
      <Flow d="M 230 196 L 438 86 L 496 196" color="#7f96b8" w={2.2} arrow={true} tone="muted" opacity={0.95} />
      {/* Path A (cyan highlighted L0 -> S0 -> L3) */}
      <Flow d="M 218 196 L 278 86 L 486 196" color={C.cyan} w={2.6} arrow={true} tone="cyan" />

      {/* Multi-plane pill */}
      <Tag x={306} y={120} w={110} h={22} label="多平面 Clos 链路" color={C.purple} size={10} />

      {/* Spine chassis */}
      <rect x="232" y="54" width="112" height="32" rx="6" fill={url('slate')} stroke={C.purple} strokeWidth="1.4" />
      <rect x="376" y="54" width="112" height="32" rx="6" fill={url('slate')} stroke={C.purple} strokeWidth="1.4" />
      {Array.from({ length: 10 }).map((_, i) => (
        <g key={`sp-ports-${i}`}>
          <rect x={242 + i * 9.5} y="66" width="6.5" height="9" rx="1" fill={C.purple} fillOpacity="0.3" stroke={C.purple} strokeOpacity="0.7" strokeWidth="0.7" />
          <rect x={386 + i * 9.5} y="66" width="6.5" height="9" rx="1" fill={C.purple} fillOpacity="0.3" stroke={C.purple} strokeOpacity="0.7" strokeWidth="0.7" />
        </g>
      ))}
      <T x={288} y={46} anchor="middle" size={10.5} weight="600" fill={C.text}>
        Spine S0
      </T>
      <T x={432} y={46} anchor="middle" size={10.5} weight="600" fill={C.text}>
        Spine S1
      </T>

      {/* Leaf switches + attached endpoints */}
      {leaves.map((lf) => (
        <g key={lf.label}>
          <rect x={lf.cx - 35} y="196" width="70" height="26" rx="5" fill={url('slate')} stroke={C.purple} strokeOpacity="0.85" strokeWidth="1.2" />
          <T x={lf.cx} y={213.5} anchor="middle" size={10.5} weight="600" fill={C.text} mono>
            {lf.label}
          </T>
          {/* Access bus to 3 servers */}
          <line x1={lf.cx} x2={lf.cx} y1="222" y2="234" stroke={C.sub} strokeWidth="1.1" />
          <line x1={lf.cx - 22} x2={lf.cx + 22} y1="234" y2="234" stroke={C.sub} strokeWidth="1.1" />
          {[-22, 0, 22].map((dx) => (
            <g key={dx}>
              <line x1={lf.cx + dx} x2={lf.cx + dx} y1="234" y2="242" stroke={C.sub} strokeWidth="1" />
              <rect x={lf.cx + dx - 7} y="242" width="14" height="11" rx="2" fill={url('tealpcb')} stroke={C.sky} strokeWidth="0.9" />
            </g>
          ))}
        </g>
      ))}

      <T x={360} y={284} anchor="middle" size={10} fill={C.muted}>
        同一对 Leaf 间存在多条等价 Spine 路径，IB AR 按拥塞动态分流
      </T>

      <Callout side="left" y={72} tx={232} ty={70} color={C.purple} title="Core / Spine 汇聚" sub="高基数核心交换" />
      <Callout side="left" y={124} tx={246} ty={144} color={C.cyan} title="高亮路径 A" sub="L0 → S0 → L3" />
      <Callout side="left" y={176} tx={268} ty={176} color="#9fb0c3" title="多路径自适应路由" sub="IB AR 动态选路" />
      <Callout side="left" y={250} tx={211} ty={248} color={C.sky} title="Leaf 接入服务器" sub="接入侧多节点汇聚" />

      <Callout side="right" y={72} tx={488} ty={70} color={C.purple} title="64 × 400G 端口" sub="高端口密度交换 ASIC" />
      <Callout side="right" y={126} tx={382} ty={142} color={C.cyan} title="等价路径 1" sub="不经阻塞直连" />
      <Callout side="right" y={180} tx={485} ty={176} color="#9fb0c3" title="等价路径 2" sub="另一平面同步分担" />
      <Callout side="right" y={250} tx={505} ty={248} color={C.rose} title="避免哈希极化" sub="流量均匀散列" />
    </SvgFrame>
  );
}

/* -------------------------------------------------------------------------- */
/* 9. hw-eth-leaf — RoCE Leaf 无损流水线（PFC / ECN）                           */
/* -------------------------------------------------------------------------- */
export function HwEthLeafFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('hw-eth-leaf');

  return (
    <SvgFrame
      prefix={prefix}
      slug="hw-eth-leaf"
      category="ROCEv2 · LEAF 无损流水线"
      accent={C.sky}
      ariaLabel="RoCE 以太网 Leaf 交换机无损队列与 PFC ECN 流水线图：入口优先级缓冲、交换矩阵、出口 RED ECN 标记、PFC Pause 反压与 CNP 回传"
      meta="PFC 802.1Qbb · ECN · 4791"
      legend={[
        { color: C.sky, label: 'RoCEv2 数据流' },
        { color: C.rose, label: 'PFC Pause 反压' },
        { color: C.amber, label: 'ECN-CE / CNP' },
        { color: C.cyan, label: '无损优先级队列' },
      ]}
    >
      {/* PFC Pause reverse path (top) */}
      <Flow d="M 329 120 L 329 68 L 196 68 L 196 119" color={C.rose} w={2} dash="6 4" tone="rose" />
      <Tag x={211} y={57} w={104} h={22} label="PFC Pause 反压" color={C.rose} size={10} />

      {/* Stage shells */}
      {/* S1 MAC / PCS */}
      <rect x="193" y="120" width="54" height="94" rx="6" fill={url('slate')} stroke={C.sky} strokeOpacity="0.8" strokeWidth="1.2" />
      <T x={220} y={138} anchor="middle" size={10.5} weight="700" fill={C.sky} mono>
        MAC
      </T>
      <T x={220} y={153} anchor="middle" size={10} fill={C.text} mono>
        PCS
      </T>
      {[0, 1, 2].map((i) => (
        <line key={i} x1="202" x2="238" y1={166 + i * 9} y2={166 + i * 9} stroke={C.sky} strokeOpacity={0.7 - i * 0.15} strokeWidth="1.6" />
      ))}
      <T x={220} y={205} anchor="middle" size={10} fill={C.sub2}>
        入端口
      </T>

      {/* S2 Ingress buffer PG queues */}
      <rect x="256" y="120" width="76" height="94" rx="6" fill={url('slate')} stroke={C.cyan} strokeWidth="1.3" />
      <T x={294} y={135} anchor="middle" size={10} weight="600" fill={C.text}>
        入口缓冲
      </T>
      {['PG0', 'PG1', 'PG2', 'PG7'].map((pg, i) => (
        <g key={pg}>
          <T x={263} y={152 + i * 13.5} size={10} fill={i === 1 ? C.rose : C.sub} mono>
            {pg}
          </T>
          <rect x="292" y={143 + i * 13.5} width="34" height="8" rx="1.5" fill="#0b1320" stroke={C.cyan} strokeOpacity="0.4" strokeWidth="0.7" />
          <rect
            x="293"
            y={144 + i * 13.5}
            width={i === 1 ? 32 : 12 + i * 5}
            height="6"
            rx="1"
            fill={i === 1 ? C.rose : C.cyan}
            fillOpacity={i === 1 ? 0.85 : 0.55}
          />
        </g>
      ))}
      <T x={294} y={207} anchor="middle" size={10} fill={C.cyan}>
        PG0..PG7
      </T>
      {/* Congestion trigger link from PG1 to PFC source */}
      <path d="M 325 161 L 329 161 L 329 120" fill="none" stroke={C.rose} strokeWidth="1.3" strokeDasharray="2 2" />

      {/* S3 Switch fabric */}
      <rect x="341" y="120" width="46" height="94" rx="6" fill={url('slate')} stroke={C.blue} strokeOpacity="0.8" strokeWidth="1.2" />
      {[0, 1, 2, 3].map((i) => (
        <g key={i}>
          <line x1={349 + i * 8} x2={349 + i * 8} y1="138" y2="174" stroke={C.blue} strokeOpacity="0.5" strokeWidth="1.1" />
          <line x1="346" x2="382" y1={144 + i * 8} y2={144 + i * 8} stroke={C.blue} strokeOpacity="0.5" strokeWidth="1.1" />
        </g>
      ))}
      <T x={364} y={191} anchor="middle" size={10} weight="600" fill={C.text}>
        交换
      </T>
      <T x={364} y={205} anchor="middle" size={10} weight="600" fill={C.text}>
        矩阵
      </T>

      {/* S4 Egress queue scheduling with Kmin/Kmax */}
      <rect x="396" y="120" width="68" height="94" rx="6" fill={url('slate')} stroke={C.amber} strokeWidth="1.3" />
      <T x={430} y={134} anchor="middle" size={10} weight="600" fill={C.text}>
        出口队列
      </T>
      <T x={403} y={148} size={10} fill={C.amber} mono>
        Kmin
      </T>
      <T x={459} y={148} size={10} anchor="end" fill={C.rose} mono>
        Kmax
      </T>
      <rect x="404" y="154" width="52" height="16" rx="3" fill="#0b1320" stroke="#6f86a8" strokeWidth="0.9" />
      {[0, 1, 2, 3, 4].map((i) => (
        <rect key={i} x={406 + i * 8.2} y="157" width="6.8" height="10" rx="1" fill={i >= 3 ? C.rose : C.sky} fillOpacity={i >= 3 ? 0.85 : 0.65} />
      ))}
      <line x1="429" x2="429" y1="150" y2="174" stroke={C.amber} strokeWidth="1.2" strokeDasharray="2 2" />
      <line x1="449" x2="449" y1="150" y2="174" stroke={C.rose} strokeWidth="1.2" strokeDasharray="2 2" />
      <circle cx="444" cy="162" r="3" fill={C.rose} stroke="#fff1f2" strokeWidth="0.7" />
      <T x={430} y={190} anchor="middle" size={10} fill={C.amber}>
        RED 标记点
      </T>
      <T x={430} y={205} anchor="middle" size={10} fill={C.sub2}>
        概率标记 CE
      </T>

      {/* S5 Egress PHY */}
      <rect x="473" y="120" width="54" height="94" rx="6" fill={url('slate')} stroke={C.sky} strokeWidth="1.2" />
      <T x={500} y={138} anchor="middle" size={10} weight="600" fill={C.text}>
        出端口
      </T>
      <T x={500} y={153} anchor="middle" size={10.5} weight="700" fill={C.sky} mono>
        PHY
      </T>
      {[0, 1, 2].map((i) => (
        <line key={i} x1="482" x2="518" y1={166 + i * 9} y2={166 + i * 9} stroke={C.sky} strokeOpacity={0.7 - i * 0.15} strokeWidth="1.6" />
      ))}
      <T x={500} y={205} anchor="middle" size={10} fill={C.sub2}>
        SerDes
      </T>

      {/* Forward chevron arrows between 5 stages */}
      {[247, 332, 387, 464].map((x) => (
        <path key={x} d={`M ${x + 1} 160 L ${x + 8} 165 L ${x + 1} 170`} fill="none" stroke={C.sky} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      ))}

      {/* ECN-CE forward loop to receiver */}
      <Flow d="M 444 214 L 444 246 L 498 246 L 498 215" color={C.amber} w={1.8} tone="amber" />
      <Tag x={446} y={235} w={48} h={20} label="CE" color={C.amber} mono size={10} />

      {/* CNP return path back to sender */}
      <Flow d="M 518 214 L 518 280 L 196 280" color={C.amber} w={1.8} dash="6 4" tone="amber" />
      <Tag x={274} y={269} w={152} h={22} label="CNP 回传（UDP 4791）" color={C.amber} size={10} />

      <Callout side="left" y={64} tx={203} ty={68} color={C.rose} title="PFC Pause 帧" sub="按优先级反压上游" />
      <Callout side="left" y={136} tx={193} ty={156} color={C.sky} title="入端口 MAC" sub="802.1Qbb 优先级" />
      <Callout side="left" y={230} tx={266} ty={214} color={C.cyan} title="无损优先级队列" sub="PG0..PG7 独立缓存" />
      <Callout side="left" y={288} tx={236} ty={280} color={C.blue} title="RoCEv2 端口 4791" sub="UDP 封装 BTH" />

      <Callout side="right" y={58} tx={448} ty={120} color={C.amber} title="ECN 拥塞标记" sub="RED 阈值 Kmin/Kmax" />
      <Callout side="right" y={118} tx={527} ty={134} color={C.sky} title="PFC 反压信号" sub="XOFF / XON 回传" />
      <Callout side="right" y={164} tx={527} ty={196} color={C.rose} title="IP ECN 字段" sub="IP 头 DSCP / ECN 位" />
      <Callout side="right" y={226} tx={498} ty={226} color={C.amber} title="CE 触发 CNP" sub="通知发送端降速" />
    </SvgFrame>
  );
}

/* -------------------------------------------------------------------------- */
/* 10. hw-eth-spine — 以太网 / RoCE Spine 与 ECMP 负载均衡                     */
/* -------------------------------------------------------------------------- */
export function HwEthSpineFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('hw-eth-spine');
  const leafCenters = [234, 360, 486];

  return (
    <SvgFrame
      prefix={prefix}
      slug="hw-eth-spine"
      category="ROCEv2 · SPINE 与负载均衡"
      accent={C.sky}
      ariaLabel="以太网 RoCE Spine 与 Clos ECMP 负载均衡示意图：多台 Spine、三台 Leaf 平行上行链路，五元组或 DestQP 哈希分流与超订比"
      meta="ECMP · QP ENTROPY"
      legend={[
        { color: C.cyan, label: '流 1（经 S0）' },
        { color: C.blue, label: '流 2（经 S1）' },
        { color: C.purple, label: '多 QP 熵分流' },
      ]}
    >
      {/* Parallel uplink bundles (2 lines per leaf-spine pair) */}
      {leafCenters.map((lx) =>
        [300, 420].map((sx) => (
          <g key={`${lx}-${sx}`}>
            <line x1={lx - 4} x2={sx - 5} y1="214" y2="86" stroke={C.sky} strokeOpacity="0.24" strokeWidth="1.2" />
            <line x1={lx + 4} x2={sx + 5} y1="214" y2="86" stroke={C.sky} strokeOpacity="0.24" strokeWidth="1.2" />
          </g>
        )),
      )}

      {/* Flow 1 cyan: Leaf-A -> S0 -> Leaf-C */}
      <Flow d="M 228 214 L 290 86 L 478 214" color={C.cyan} w={2.6} tone="cyan" />
      {/* Flow 2 blue: Leaf-A -> S1 -> Leaf-C */}
      <Flow d="M 240 214 L 414 86 L 488 214" color={C.blue} w={2.5} tone="blue" />

      {/* Flow 3 purple: multi-QP entropy split from Leaf-B via both spines to Leaf-C */}
      <Flow d="M 354 214 C 340 150, 310 120, 306 86" color={C.purple} w={1.8} dash="5 3" tone="purple" />
      <Flow d="M 366 214 C 380 150, 410 120, 414 86" color={C.purple} w={1.8} dash="5 3" tone="purple" />
      <Flow d="M 314 86 C 340 122, 456 166, 482 214" color={C.purple} w={1.5} dash="4 3" tone="purple" />
      <Flow d="M 424 86 C 446 128, 476 172, 492 214" color={C.purple} w={1.5} dash="4 3" tone="purple" />
      <Tag x={318} y={164} w={84} h={20} label="QP 熵分流" color={C.purple} size={10} />

      {/* Spines */}
      {[232, 368].map((x, i) => (
        <g key={x}>
          <rect x={x} y="54" width="112" height="32" rx="6" fill={url('slate')} stroke={C.sky} strokeWidth="1.3" />
          {Array.from({ length: 10 }).map((_, j) => (
            <rect key={j} x={x + 9 + j * 9.4} y="66" width="5.8" height="9" rx="1" fill={C.sky} fillOpacity="0.25" stroke={C.sky} strokeOpacity="0.65" strokeWidth="0.7" />
          ))}
          <T x={x + 56} y={46} anchor="middle" size={10.5} weight="600" fill={C.text}>
            {`Spine S${i}`}
          </T>
        </g>
      ))}

      {/* Leaves + downlinks */}
      {leafCenters.map((cx, i) => (
        <g key={cx}>
          <rect x={cx - 42} y="214" width="84" height="30" rx="6" fill={url('slate')} stroke={C.sky} strokeWidth="1.3" />
          <T x={cx} y={233} anchor="middle" size={10.5} weight="600" fill={C.text}>
            {`Leaf-${['A', 'B', 'C'][i]}`}
          </T>
          <line x1={cx} x2={cx} y1="244" y2="252" stroke={C.sub} strokeWidth="1.1" />
          {[-20, 0, 20].map((dx) => (
            <rect key={dx} x={cx + dx - 5} y="252" width="10" height="8" rx="1.5" fill={url('tealpcb')} stroke={C.sub} strokeWidth="0.8" />
          ))}
        </g>
      ))}

      {/* Oversubscription formula card */}
      <rect x="190" y="274" width="340" height="28" rx="7" fill="#101b2c" stroke={C.amber} strokeOpacity="0.55" strokeWidth="1.1" />
      <T x={360} y={292} anchor="middle" size={10.5} weight="600" fill={C.amber}>
        超订比：下行容量 : 上行容量 = 1:1 或 2:1
      </T>

      <Callout side="left" y={74} tx={240} ty={70} color={C.sky} title="Spine 核心层" sub="Clos 无阻塞核心" />
      <Callout side="left" y={126} tx={261} ty={144} color={C.cyan} title="流 1 路径" sub="Leaf-A 经 S0" />
      <Callout side="left" y={218} tx={192} ty={226} color={C.blue} title="ECMP 多路径" sub="哈希选择上行 Spine" />
      <Callout side="left" y={260} tx={212} ty={254} color={C.amber} title="接入下行带宽" sub="计入超订比分母" />

      <Callout side="right" y={74} tx={480} ty={70} color={C.sky} title="Spine 故障隔离" sub="单机故障降带宽不断网" />
      <Callout side="right" y={126} tx={446} ty={142} color={C.blue} title="流 2 路径" sub="Leaf-A 经 S1" />
      <Callout side="right" y={184} tx={466} ty={162} color={C.purple} title="哈希熵来源" sub="五元组 / DestQP" />
      <Callout side="right" y={238} tx={528} ty={230} color={C.cyan} title="多 Leaf 对称互联" sub="不同 QP 散列分流" />
    </SvgFrame>
  );
}

/* -------------------------------------------------------------------------- */
/* 11. hw-sm — Subnet Manager 控制面闭环                                       */
/* -------------------------------------------------------------------------- */
export function HwSmFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('hw-sm');

  const steps = [
    { y: 44, n: '1', title: '拓扑发现 Sweep', sub: 'SMP / SA 查邻居与 GUID' },
    { y: 108, n: '2', title: '分配 LID 与前缀', sub: 'LID 1..N · Subnet 前缀' },
    { y: 172, n: '3', title: '生成 LFT 转发表', sub: '计算最短路径与多路径' },
    { y: 236, n: '4', title: '下发 LFT 至交换机', sub: '配置 Subnet Up 状态' },
  ];

  return (
    <SvgFrame
      prefix={prefix}
      slug="hw-sm"
      category="INFINIBAND · 子网管理器"
      accent={C.gold}
      ariaLabel="InfiniBand Subnet Manager 控制面闭环图：OpenSM 通过金色 MAD 管理报文发现拓扑、分配 LID、生成并下发 LFT 转发表"
      meta="OpenSM · MAD / LID / LFT"
      legend={[
        { color: C.gold, label: 'MAD 控制报文' },
        { color: C.purple, label: 'IB 数据面链路' },
        { color: C.cyan, label: '已配置 LID 节点' },
      ]}
    >
      {/* Subnet boundary */}
      <rect x="192" y="46" width="184" height="180" rx="10" fill={C.purple} fillOpacity="0.035" stroke={C.purple} strokeOpacity="0.45" strokeWidth="1.1" strokeDasharray="5 4" />
      <T x={201} y={63} size={10} weight="600" fill={C.purple}>
        IB 子网拓扑
      </T>

      {/* Data-plane links behind nodes */}
      <line x1="266" y1="102" x2="234" y2="138" stroke={C.purple} strokeWidth="1.6" opacity="0.8" />
      <line x1="302" y1="102" x2="332" y2="138" stroke={C.purple} strokeWidth="1.6" opacity="0.8" />
      <line x1="266" x2="300" y1="156" y2="156" stroke={C.purple} strokeWidth="1.6" opacity="0.8" />
      <line x1="220" y1="164" x2="214" y2="190" stroke={C.purple} strokeWidth="1.3" opacity="0.8" />
      <line x1="248" y1="164" x2="259" y2="190" stroke={C.purple} strokeWidth="1.3" opacity="0.8" />
      <line x1="318" y1="164" x2="307" y2="190" stroke={C.purple} strokeWidth="1.3" opacity="0.8" />
      <line x1="348" y1="164" x2="350" y2="190" stroke={C.purple} strokeWidth="1.3" opacity="0.8" />

      {/* Switches L1 L2 L3 */}
      <rect x="248" y="76" width="72" height="26" rx="5" fill={url('slate')} stroke={C.purple} strokeWidth="1.3" />
      <T x={284} y={93} anchor="middle" size={11} weight="600" fill={C.text} mono>
        L1
      </T>
      <rect x="202" y="138" width="64" height="26" rx="5" fill={url('slate')} stroke={C.purple} strokeWidth="1.3" />
      <T x={234} y={155} anchor="middle" size={11} weight="600" fill={C.text} mono>
        L2
      </T>
      <rect x="300" y="138" width="64" height="26" rx="5" fill={url('slate')} stroke={C.purple} strokeWidth="1.3" />
      <T x={332} y={155} anchor="middle" size={11} weight="600" fill={C.text} mono>
        L3
      </T>

      {/* 4 Host HCA blocks */}
      {[
        { x: 194, label: 'H0' },
        { x: 240, label: 'H1' },
        { x: 288, label: 'H2' },
        { x: 330, label: 'H3' },
      ].map((h) => (
        <g key={h.label}>
          <rect x={h.x} y="190" width="40" height="26" rx="4" fill={url('tealpcb')} stroke={C.cyan} strokeOpacity="0.8" strokeWidth="1.1" />
          <T x={h.x + 20} y={207} anchor="middle" size={10} weight="600" fill={C.text} mono>
            {h.label}
          </T>
        </g>
      ))}

      {/* Gold MAD management distribution tree */}
      <Flow d="M 283 248 L 283 103" color={C.gold} w={1.7} dash="4 3" tone="gold" />
      <Flow d="M 283 143 L 267 143" color={C.gold} w={1.5} dash="3 2" tone="gold" />
      <Flow d="M 283 143 L 299 143" color={C.gold} w={1.5} dash="3 2" tone="gold" />
      <Flow d="M 283 231 C 266 231, 226 231, 214 217" color={C.gold} w={1.3} dash="3 2" tone="gold" />
      <Flow d="M 283 236 C 275 236, 263 231, 259 217" color={C.gold} w={1.3} dash="3 2" tone="gold" />
      <Flow d="M 283 236 C 291 236, 303 231, 307 217" color={C.gold} w={1.3} dash="3 2" tone="gold" />
      <Flow d="M 283 231 C 300 231, 338 231, 350 217" color={C.gold} w={1.3} dash="3 2" tone="gold" />
      <T x={290} y={184} size={10} weight="700" fill={C.gold} mono>
        MAD
      </T>

      {/* OpenSM management node */}
      <rect x="196" y="248" width="116" height="44" rx="7" fill={url('slate')} stroke={C.gold} strokeWidth="1.5" />
      <rect x="204" y="256" width="20" height="28" rx="3" fill="#0b1320" stroke={C.gold} strokeOpacity="0.6" strokeWidth="0.9" />
      <line x1="208" x2="220" y1="262" y2="262" stroke={C.gold} strokeWidth="1.4" />
      <circle cx="212" cy="274" r="2" fill={C.gold} />
      <T x={262} y={267} anchor="middle" size={11.5} weight="700" fill={C.gold} mono>
        OpenSM
      </T>
      <T x={262} y={283} anchor="middle" size={10} fill={C.sub2}>
        管理节点 CPU
      </T>

      {/* Sweep trigger arrow from fabric to step 1 */}
      <Flow d="M 376 72 L 389 72" color={C.gold} w={1.5} dash="3 2" tone="gold" />

      {/* Four numbered step cards */}
      {steps.map((s, i) => (
        <g key={s.n}>
          <rect x="390" y={s.y} width="144" height="54" rx="8" fill={url('slate')} stroke={C.gold} strokeOpacity="0.6" strokeWidth="1.2" />
          <circle cx="405" cy={s.y + 18} r="8.5" fill={C.gold} />
          <T x={405} y={s.y + 21.8} anchor="middle" size={10} weight="700" fill={C.bg1} mono>
            {s.n}
          </T>
          <T x={418} y={s.y + 22} size={11} weight="600" fill={C.text}>
            {s.title}
          </T>
          <T x={402} y={s.y + 42} size={10} fill={C.sub2}>
            {s.sub}
          </T>
          {i < 3 ? <Flow d={`M 462 ${s.y + 54} L 462 ${s.y + 63}`} color={C.gold} w={1.5} tone="gold" /> : null}
        </g>
      ))}


      <Callout side="left" y={82} tx={192} ty={94} color={C.purple} title="IB 子网拓扑" sub="交换机与 HCA 互联" />
      <Callout side="left" y={140} tx={202} ty={151} color={C.purple} title="交换机 LFT" sub="LID → 出端口表项" />
      <Callout side="left" y={256} tx={196} ty={270} color={C.gold} title="纯控制面角色" sub="不在数据转发路径" />

      <Callout side="right" y={68} tx={534} ty={66} color={C.gold} title="MAD 管理报文" sub="SMP 直连 / SA 查询" />
      <Callout side="right" y={132} tx={534} ty={132} color={C.cyan} title="LID 全网唯一" sub="子网内本地编址" />
      <Callout side="right" y={198} tx={534} ty={198} color={C.blue} title="硬件线速转发" sub="LFT 查表不耗 CPU" />
      <Callout side="right" y={264} tx={534} ty={264} color={C.green} title="SM 容错特性" sub="存量 LFT 继续转发" />
    </SvgFrame>
  );
}

/* -------------------------------------------------------------------------- */
/* 12. hw-cables — 线缆、光模块与链路介质 4 列对比                              */
/* -------------------------------------------------------------------------- */
export function HwCablesFigure(): ReactElement {
  const { url, prefix } = useSvgPrefix('hw-cables');

  const CardChrome = ({
    x,
    color,
    tag,
    title,
    sub,
    metric1,
    metric2,
    ax,
    ay,
    children,
  }: {
    x: number;
    color: string;
    tag: string;
    title: string;
    sub: string;
    metric1: string;
    metric2: string;
    ax: number;
    ay: number;
    children: ReactNode;
  }) => (
    <g>
      <rect x={x} y="44" width="158" height="260" rx="10" fill={url('slate')} stroke={color} strokeOpacity="0.42" strokeWidth="1.2" />
      <rect x={x + 14} y="56" width="24" height="3" rx="1.5" fill={color} />
      <T x={x + 45} y={62} size={10.5} weight="600" fill={color}>
        {tag}
      </T>
      {children}
      {/* Internal leader line to spec block */}
      <polyline
        points={`${ax},${ay} ${x + 32},206 ${x + 14},206`}
        fill="none"
        stroke={color}
        strokeOpacity="0.5"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <circle cx={ax} cy={ay} r="2.5" fill={color} />
      <T x={x + 14} y={222} size={11.5} weight="600" fill={C.text}>
        {title}
      </T>
      <T x={x + 14} y={238} size={10.5} fill={C.sub2}>
        {sub}
      </T>
      <rect x={x + 12} y="248" width="134" height="44" rx="6" fill="#0b1320" stroke={color} strokeOpacity="0.25" strokeWidth="1" />
      <T x={x + 20} y={266} size={10.5} weight="600" fill={color} mono>
        {metric1}
      </T>
      <T x={x + 20} y={283} size={10} fill={C.sub}>
        {metric2}
      </T>
    </g>
  );

  return (
    <SvgFrame
      prefix={prefix}
      slug="hw-cables"
      category="MEDIA · 线缆与光互连"
      accent={C.amber}
      ariaLabel="四类互连线缆与光模块对比示意图：PCIe 板内走线与 MCIO、NVLink 铜缆背板、DAC/AOC 线缆、光模块与 MPO 光纤"
      meta="距离 · 带宽 · 功耗权衡"
    >
      {/* Card 1: PCIe board traces / MCIO */}
      <CardChrome
        x={20}
        color={C.amber}
        tag="01 · 板内互连"
        title="PCB 走线 / MCIO"
        sub="板内差分对 · 高速连接器"
        metric1="PCIe Gen5 / Gen6"
        metric2="cm – 1 m 级短距"
        ax={108}
        ay={126}
      >
        {/* PCB cross-section */}
        <rect x="34" y="128" width="130" height="34" rx="4" fill={url('pcb')} stroke={C.pcbStroke} strokeWidth="1.2" />
        <line x1="38" x2="160" y1="136" y2="136" stroke={C.gold} strokeOpacity="0.7" strokeWidth="1.4" />
        <line x1="38" x2="160" y1="141" y2="141" stroke={C.gold} strokeOpacity="0.7" strokeWidth="1.4" />
        <line x1="38" x2="160" y1="152" y2="152" stroke={C.amber} strokeOpacity="0.45" strokeWidth="1" strokeDasharray="3 2" />
        {/* MCIO connector */}
        <rect x="112" y="98" width="44" height="32" rx="4" fill={url('silver')} stroke="#eef5ff" strokeWidth="0.9" />
        <rect x="117" y="104" width="34" height="20" rx="2" fill="#101b2c" />
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <line key={i} x1={120 + i * 5.5} x2={120 + i * 5.5} y1="106" y2="122" stroke={C.gold} strokeWidth="1.6" />
        ))}
        {/* Twinax copper ribbon */}
        <path d="M 38 118 C 60 92, 92 92, 112 112" fill="none" stroke={C.amber} strokeOpacity="0.25" strokeWidth="11" strokeLinecap="round" />
        <path d="M 38 115 C 60 89, 92 89, 112 109" fill="none" stroke={C.amber} strokeWidth="1.6" />
        <path d="M 38 120 C 60 94, 92 94, 112 114" fill="none" stroke={C.gold} strokeWidth="1.4" />
        <rect x="32" y="108" width="10" height="18" rx="2" fill="#263449" stroke={C.amber} strokeWidth="1" />
        <rect x="116" y="109" width="36" height="13" rx="2" fill="#0b1320" />
        <T x={134} y={119} size={10} anchor="middle" fill={C.amber} mono weight="600">
          MCIO
        </T>
      </CardChrome>

      {/* Card 2: NVLink copper */}
      <CardChrome
        x={194}
        color={C.cyan}
        tag="02 · NVLink 铜互联"
        title="NVLink DAC 铜缆"
        sub="NVLink 背板铜排互连"
        metric1="机内 / 机架内"
        metric2="高速 · 低延迟 · 低功耗"
        ax={273}
        ay={126}
      >
        {/* Backplane bar behind */}
        <rect x="210" y="158" width="126" height="20" rx="4" fill={url('pcb')} stroke={C.pcbStroke} strokeWidth="1" />
        {/* Thick copper bundle */}
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <path
            key={i}
            d={`M 226 ${104 + i * 7} C 254 ${92 + i * 7}, 274 ${92 + i * 7}, 316 ${104 + i * 7}`}
            fill="none"
            stroke={i % 2 === 0 ? C.cyan : '#2dd4bf'}
            strokeOpacity={0.55 + (i % 3) * 0.15}
            strokeWidth="3"
            strokeLinecap="round"
          />
        ))}
        {/* Two NVLink connector end housings */}
        {[208, 308].map((x) => (
          <g key={x}>
            <rect x={x} y="94" width="22" height="56" rx="4" fill={url('slate')} stroke={C.cyan} strokeWidth="1.3" />
            <rect x={x + 4} y="101" width="14" height="42" rx="2" fill="#0b1320" stroke={C.cyan} strokeOpacity="0.4" strokeWidth="0.8" />
            {[0, 1, 2, 3, 4].map((j) => (
              <line key={j} x1={x + 6} x2={x + 16} y1={107 + j * 8} y2={107 + j * 8} stroke={C.gold} strokeWidth="1.6" />
            ))}
          </g>
        ))}
      </CardChrome>

      {/* Card 3: DAC / AOC */}
      <CardChrome
        x={368}
        color={C.blue}
        tag="03 · 短距线缆"
        title="DAC / AOC 线缆"
        sub="DAC 铜缆 · AOC 有源光缆"
        metric1="DAC ≤ 2–3 m"
        metric2="AOC 可达 10–30 m"
        ax={447}
        ay={148}
      >
        {/* Thick round jacket cable */}
        <path d="M 392 126 C 392 180, 502 180, 502 126" fill="none" stroke="#334155" strokeWidth="14" strokeLinecap="round" />
        <path d="M 392 123 C 392 177, 502 177, 502 123" fill="none" stroke="#64748b" strokeOpacity="0.65" strokeWidth="3" strokeLinecap="round" />
        {/* Two QSFP/OSFP end shells */}
        {[376, 498].map((x) => (
          <g key={x}>
            <rect x={x} y="96" width="24" height="44" rx="3" fill={url('silver')} stroke="#e6f0ff" strokeOpacity="0.7" strokeWidth="1" />
            {[0, 1, 2].map((k) => (
              <line key={k} x1={x + 5 + k * 7} x2={x + 5 + k * 7} y1="100" y2="110" stroke="#5c6d82" strokeWidth="2" />
            ))}
            <rect x={x + 5} y="116" width="14" height="16" rx="1.5" fill="#1e293b" />
            {/* Pull tab */}
            <path d={`M ${x + 4} 143 L ${x + 20} 143`} stroke={C.sky} strokeWidth="2.4" strokeLinecap="round" />
          </g>
        ))}
      </CardChrome>

      {/* Card 4: Optical module + fiber */}
      <CardChrome
        x={542}
        color={C.purple}
        tag="04 · 光互连"
        title="光模块 + MPO 光纤"
        sub="多模光纤 · 跨机柜长距"
        metric1="跨机柜 / Spine"
        metric2="数十 m – km 级互连"
        ax={640}
        ay={126}
      >
        {/* OSFP 3D-ish cutaway */}
        <polygon points="556,110 584,96 622,96 594,110" fill="#d5e0ec" stroke="#eef5ff" strokeWidth="0.8" />
        <polygon points="556,110 594,110 594,150 556,150" fill="#9fb0c3" stroke="#e6f0ff" strokeWidth="0.9" />
        <polygon points="594,110 622,96 622,136 594,150" fill="#73849b" stroke="#cfdbe8" strokeWidth="0.9" />
        {/* Heat sink fins on top */}
        {[0, 1, 2, 3].map((i) => (
          <line key={i} x1={564 + i * 9} x2={592 + i * 9} y1={106} y2={106} stroke="#5c6d82" strokeWidth="2" />
        ))}
        {/* Cutaway window with optical engine */}
        <rect x="561" y="118" width="27" height="24" rx="2" fill="#133d2e" stroke={C.pcbStroke} strokeWidth="0.9" />
        <rect x="566" y="123" width="12" height="12" rx="1.5" fill="#0b1320" stroke={C.cyan} strokeWidth="0.9" />
        {/* Pull ring */}
        <path d="M 610 134 C 626 134, 626 148, 610 148" fill="none" stroke={C.cyan} strokeWidth="2" />
        {/* Fiber strands fanning into MPO connector */}
        {[0, 1, 2, 3, 4].map((i) => (
          <path
            key={i}
            d={`M 622 ${112 + i * 6} C 640 ${112 + i * 6}, 648 ${106 + i * 9}, 664 ${108 + i * 8}`}
            fill="none"
            stroke={i % 2 === 0 ? C.cyan : C.purple}
            strokeWidth="1.4"
            opacity="0.9"
          />
        ))}
        {/* MPO/MTP connector */}
        <rect x="664" y="102" width="20" height="52" rx="3" fill={url('silver')} stroke="#e6f0ff" strokeWidth="0.9" />
        <rect x="668" y="110" width="12" height="36" rx="1.5" fill="#101b2c" />
        {[0, 1, 2, 3, 4].map((i) => (
          <circle key={i} cx="674" cy={114 + i * 7} r="1.5" fill={C.cyan} />
        ))}
      </CardChrome>

      {/* Bottom bandwidth vs distance tradeoff bar */}
      <T x={22} y={326} size={10.5} weight="600" fill={C.amber}>
        短距 · 低成本 · 低功耗
      </T>
      <Flow d="M 180 322 L 540 322" color={C.cyan} w={2} arrow={false} />
      <circle cx="180" cy="322" r="3.5" fill={C.amber} />
      <circle cx="360" cy="322" r="3.5" fill={C.cyan} />
      <circle cx="540" cy="322" r="3.5" fill={C.purple} />
      <T x={698} y={326} size={10.5} weight="600" fill={C.purple} anchor="end">
        长距 · 跨机柜 · 抗干扰
      </T>
    </SvgFrame>
  );
}
