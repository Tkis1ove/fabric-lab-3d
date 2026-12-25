/**
 * Fabric Lab 3D — Interactive CLI terminal.
 * Pure text output (no ANSI escape codes; React renders monochrome highlight).
 * Runtime dependency direction: engine.ts -> cli.ts (cli imports SimEngine type-only).
 */
import type { Device, FabricKind, Link, Topology, VerbOpcode } from '../model';
import {
  computeTopologyCapacity, estimatePcieBandwidth, findPath, formatLspciTree, formatNvidiaSmiTopo,
  isExternalSwitch, validateTopology,
} from './topology';
import type { SimEngine } from './engine';

/* ============================== Formatting helpers ============================== */

function charWidth(ch: string): number {
  const code = ch.codePointAt(0) ?? 0;
  // Wide CJK / full-width punctuation ranges
  if (
    (code >= 0x1100 && code <= 0x115f) || (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) || (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) || (code >= 0x20000 && code <= 0x3fffd) ||
    (code >= 0x3000 && code <= 0x303f)
  ) return 2;
  return 1;
}

function dw(s: string): number {
  let w = 0;
  for (const ch of s) w += charWidth(ch);
  return w;
}

function padEndW(s: string, targetW: number): string {
  const w = dw(s);
  if (w >= targetW) return s;
  return s + ' '.repeat(targetW - w);
}

function truncW(s: string, maxW: number): string {
  if (maxW <= 2 || dw(s) <= maxW) return dw(s) <= maxW ? s : s;
  let out = '';
  let w = 0;
  for (const ch of s) {
    const cw = charWidth(ch);
    if (w + cw > maxW - 1) break;
    out += ch;
    w += cw;
  }
  return out + '…';
}

function makeTable(headers: string[], rows: string[][], maxTotalWidth = 92): string {
  const cols = headers.length;
  const widths = new Array<number>(cols).fill(0);
  for (let c = 0; c < cols; c++) widths[c] = dw(headers[c] || '');
  for (const row of rows) {
    for (let c = 0; c < cols; c++) {
      const cell = row[c] ?? '';
      // For last (notes) column allow wider source content, we cap below
      widths[c] = Math.max(widths[c], Math.min(dw(cell), c === cols - 1 ? 44 : 30));
    }
  }
  const sepCost = 3 * (cols - 1);
  let total = widths.reduce((a, b) => a + b, 0) + sepCost;
  // Shrink widest columns (typically last note column first) until fits maxTotalWidth
  while (total > maxTotalWidth) {
    let bestC = 0;
    for (let c = 0; c < cols; c++) {
      const minAllowed = c === cols - 1 ? 12 : 8;
      if (widths[c] > widths[bestC] && widths[c] > minAllowed) bestC = c;
    }
    if (widths[bestC] <= (bestC === cols - 1 ? 12 : 8)) break;
    widths[bestC]--;
    total--;
  }
  const fmtRow = (cells: string[]) => cells.map((c, i) => padEndW(truncW(c ?? '', widths[i]), widths[i])).join(' | ');
  const sepLine = widths.map((w) => '-'.repeat(w)).join('-+-');
  const out = [fmtRow(headers), sepLine];
  for (const r of rows) out.push(fmtRow(r));
  return out.join('\n');
}

function wrapText(text: string, maxW = 88): string {
  const out: string[] = [];
  for (const rawLine of text.split('\n')) {
    if (dw(rawLine) <= maxW) { out.push(rawLine); continue; }
    let cur = '', curW = 0;
    for (const ch of rawLine) {
      const cw = charWidth(ch);
      if (curW + cw > maxW) { out.push(cur); cur = ''; curW = 0; }
      cur += ch; curW += cw;
    }
    if (cur) out.push(cur);
  }
  return out.join('\n');
}

function tokenize(command: string): string[] {
  const m = command.match(/[^\s"]+|"[^"]*"/g);
  return (m ?? []).map((s) => s.replace(/^"|"$/g, ''));
}

function parseSizeToMb(raw: string | undefined, defMb: number): number {
  if (!raw) return defMb;
  const s = String(raw).trim().toUpperCase();
  const m = s.match(/^([\d.]+)\s*([KMGT]?)B?$/);
  if (!m) return defMb;
  const num = parseFloat(m[1]);
  if (!Number.isFinite(num) || num <= 0) return defMb;
  const unit = m[2];
  const mult = unit === 'G' ? 1024 : unit === 'M' ? 1 : unit === 'K' ? 1 / 1024 : 1 / (1024 * 1024); // bytes default
  // If plain integer >= 4096 treat as bytes (like perftest -s 1048576)
  if (!unit && num >= 4096) return num / 1e6;
  return Math.max(0.01, num * (unit ? mult * 1.048576 : 1 / 1e6));
}

function formatMbLabel(mb: number): string {
  if (mb >= 1024) return `${(mb / 1024).toFixed(mb % 1024 === 0 ? 0 : 2)}G`;
  if (mb >= 1) return `${mb >= 10 ? mb.toFixed(0) : mb.toFixed(2)}M`;
  return `${(mb * 1024).toFixed(0)}K`;
}

function editDistance(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[n];
}

/* ============================== Device helpers ============================== */

function devLabel(t: Topology, id: string): string {
  return t.devices.find((d) => d.id === id)?.label ?? id;
}

function findDeviceByQuery(t: Topology, q: string): Device | undefined {
  const ql = q.toLowerCase();
  return (
    t.devices.find((d) => d.id.toLowerCase() === ql || (d.bdf && d.bdf.toLowerCase() === ql)) ||
    t.devices.find((d) => d.ip && d.ip.toLowerCase() === ql) ||
    t.devices.find((d) => d.label.toLowerCase() === ql) ||
    t.devices.find((d) => d.label.toLowerCase().includes(ql))
  );
}

function isIbNic(t: Topology, nic: Device): boolean {
  for (const l of t.links) {
    if ((l.a === nic.id || l.b === nic.id) && (l.medium === 'ib' || l.medium === 'eth')) return l.medium === 'ib';
  }
  return t.policy.fabric === 'ib';
}

function pcieLinksFor(t: Topology, devId: string): Link[] {
  return t.links.filter((l) => (l.a === devId || l.b === devId) && l.medium === 'pcie');
}

function genGt(gen: number): number {
  return gen === 4 ? 16 : gen === 5 ? 32 : gen === 6 ? 64 : gen === 7 ? 128 : 8;
}

/* ============================== Main entry ============================== */

interface EcnCliSnapshot { npEcn: number; npSent: number; rpHandled: number; rpIgnored: number; }
const lastEcnSnapshots = new WeakMap<SimEngine, EcnCliSnapshot>();

export function executeCliCommand(engine: SimEngine, command: string): string {
  const raw = (command || '').trim();
  if (!raw) return '请输入命令。输入 `help` 查看全部支持的仿真终端命令。';
  const tokens = tokenize(raw);
  const t = engine.topology;
  const p = t.policy;
  const lowerCmd = raw.toLowerCase();
  const c0 = (tokens[0] || '').toLowerCase();

  /* ---------- help ---------- */
  if (c0 === 'help' || c0 === '?' || lowerCmd === 'man') {
    return [
      'Fabric Lab 3D · 仿真终端命令速查（纯文本无 ANSI，支持大小写混用；`set` 直接改当前拓扑 policy）',
      '────────────────────────────────────────────────────────────────────────────',
      '【拓扑 / PCIe / GPU】',
      '  nvidia-smi                         GPU 简表（利用率、显存、温度、功耗示意）',
      '  nvidia-smi topo -m | topo -mp      调 formatNvidiaSmiTopo 打印 GPU/NIC 拓扑亲和矩阵',
      '  nvidia-smi topo -p2p r|w|p         P2P Read/Write/综合 能力矩阵（OK / NS / CNS）',
      '  nvidia-smi -q -d PCI               LnkCap vs LnkSta（协商降速）、BAR1 占用（GDR MR pin）',
      '  lspci -tv | lspci -t               PCIe 树形结构（formatLspciTree）',
      '  lspci -vvv | lspci -vv -s <bdf>    LnkCap/LnkSta、MPS/MRRS、ACSCtl SrcValid/ReqRedir',
      '【InfiniBand / RDMA / 管理面】',
      '  ibstat | ibv_devinfo [-v]          端口 State/Physical/Rate/LID/SM lid/MTU；加 -v 打 GID 表',
      '  show gid                           各 NIC GID 表（index 0 RoCE v1 / index 1 RoCE v2）与 GID_INDEX 建议',
      '  opensm | sm scan | sm start        启动 Subnet Manager Sweep（3 秒发现拓扑/分 LID/下发 LFT）',
      '  ibdiagnet [--pm_gather|-ber]       启动 2.2 秒链路/BER/FEC 诊断扫描（完成后生成完整报告）',
      '  ping <设备label/IP>                发 4 个 3D 可视探测包并立即打印 RTT min/avg/max',
      '【交换网络 QoS / 拥塞 / 路由计数器】',
      '  show pfc                           PFC 使能优先级、XOFF/XON、PAUSE 收发计数与当前暂停状态',
      '  show ecn                           ECN 阈值次序、CE 标记率与 NP/RP CNP 三段计数器断环诊断',
      '  show counters | clear counters     汇总吞吐/队列/丢包/重传/verbs 计数；清零计数器',
      '  show qp | rdma qp                  QP 摘要表 + Verbs Lab 两端 QPN/PSN/SQ/RQ/CQ 详情',
      '【压测 / NCCL / 集合通信】',
      '  ib_write_bw | ib_read_bw | ib_send_bw [-s size] [-d nic] [--use_cuda=GPU序号] [-q n] [--report_gbits]',
      '                                     真机语法：--use_cuda=0 选 0 号 GPU 显存 GDR；不带 --use_cuda 用主机内存；',
      '                                     沙盒附加 --no-gdr 可显式模拟“想用 GDR 但回退 DRAM bounce”对照',
      '  nccl topo | nccl env               NCCL 拓扑/通道建议；关键 NCCL_* 环境变量当前等效值',
      '  nccl-tests | all_reduce_perf [-b s] [-e s]',
      '                                     按当前拓扑计算集合通信 algbw/busbw/time/wire 对照表',
      '  topo summary | show topo           拓扑容量摘要 computeTopologyCapacity 与 validateTopology 问题',
      '【在线修改配置 set <key> <value>】',
      '  set pfc|ecn|cc|gdr|pxn|nvls|sharp|acs|incast|cnp-blocked|reorder on|off',
      '  set iommu off|pt|translated        设置 IOMMU 模式',
      '  set routing ecmp|eecmp|adaptive|spray',
      '  set qp <1-32>                      NCCL_IB_QPS_PER_CONNECTION 等效（qpPerConn）',
      '  set fabric ib|rocev2|rocev1|uet    切换协议制式（若物理线缆介质不符会明确警告，不改物理 medium）',
      '  set kmin/kmax/pmax/xoff/xon <val>  ECN / PFC 阈值（MB / 概率）',
      '  set dscp / pfc-prio / cnp-prio <n> 优先级映射',
      '  set cqmode manual|poll|event       Verbs 实验 CQ 消费模式（manual 体验 CQ Overrun）',
      '  set rnr / retry / timeout <n>      Verbs retry 参数（rnr 7=无限）',
    ].join('\n');
  }

  /* ---------- nvidia-smi family ---------- */
  if (c0 === 'nvidia-smi') {
    if (tokens.some((x) => x.toLowerCase() === 'topo')) {
      const p2pIdx = tokens.findIndex((x) => x.toLowerCase() === '-p2p');
      if (p2pIdx >= 0) {
        return buildP2pMatrix(engine, (tokens[p2pIdx + 1] || 'r').toLowerCase());
      }
      // -m, -mp, plain topo all format via formatNvidiaSmiTopo
      const out = formatNvidiaSmiTopo(t);
      const tag = tokens.find((x) => x === '-mp' || x === '-m');
      return out + (tag === '-mp' ? '\n注：-mp 输出包含路径级亲和矩阵；PXB/PIX/NVL 含义见下方图例。' : '') +
        '\n图例：NVL=NVLink 直连/经 NVSwitch；PIX=同一 PCIe Switch 下 P2P；PXB=同 PCIe 桥层级多 Switch P2P；PHB=经 Host Bridge/Root Complex；NODE=同 NUMA 跨 RC；SYS=跨 Socket/NUMA SMP 互联；SHM=主机内存中转。';
    }
    if (tokens.some((x) => x.toLowerCase() === '-q')) {
      return buildNvidiaSmiPciQuery(engine);
    }
    // Plain nvidia-smi summary
    const gpus = t.devices.filter((d) => d.kind === 'gpu');
    const rows = gpus.map((g) => {
      const m = engine.getDeviceMetric(g.id);
      const memUsed = Math.round((g.memoryGb * m.hbmUtilPct) / 100);
      const pwr = Math.round(115 + m.smBusyPct * 3.2 + m.utilization * 40);
      return [
        g.bdf || g.id, truncW(g.model.replace('NVIDIA ', ''), 20), `${m.smBusyPct.toFixed(0)}%`,
        `${memUsed}MiB / ${g.memoryGb * 1024}MiB`, `${m.txGbps.toFixed(0)}G/${m.rxGbps.toFixed(0)}G`, `${pwr}W`,
      ];
    });
    return [
      `+ NVIDIA-SMI 仿真视图（拓扑：${t.name} · GDR=${p.gdr ? 'on' : 'off'} · PXN=${p.pxn ? 'on' : 'off'}）`,
      makeTable(['BDF', 'GPU Name', 'SM%', 'HBM Used/Total', 'TX/RX Gb/s', 'Pwr'], rows, 96),
      '提示：使用 `nvidia-smi topo -m`、`nvidia-smi topo -p2p r` 或 `nvidia-smi -q -d PCI` 查看更详细信息。',
    ].join('\n');
  }

  /* ---------- lspci ---------- */
  if (c0 === 'lspci') {
    const hasTree = tokens.some((x) => x === '-tv' || x === '-t' || x === '-tvv');
    const isVv = tokens.some((x) => x.startsWith('-vv') || x === '-v');
    if (hasTree || (!isVv && tokens.length === 1)) {
      const tree = formatLspciTree(t);
      return tokens.length === 1 ? tree + '\n提示：lspci -vvv 查看 LnkCap/LnkSta/MaxPayload/ACSCtl；lspci -vv -s <bdf> 看单个设备。' : tree;
    }
    return buildLspciVvv(engine, tokens);
  }

  /* ---------- ibstat / ibv_devinfo / show gid ---------- */
  if (c0 === 'ibstat' || c0 === 'ibv_devinfo') {
    const verbose = tokens.some((x) => x === '-v' || x === '-vv' || x === '--gid' || x === '-g');
    return buildIbStat(engine, verbose);
  }

  /* ---------- SM control ---------- */
  if (c0 === 'opensm' || (c0 === 'sm' && ['scan', 'start', 'sweep', 'run'].includes((tokens[1] || '').toLowerCase()))) {
    engine.runSmSweep();
    return '正在启动 Subnet Manager（OpenSM）…\n子网将在约 3 秒内完成拓扑发现、端口 Active 推进、LID 分配和 LFT 下发；请在 3D 场景观察金色管理包（QP0 / VL15 高优管理通道，不受普通信用限制）。完成后 `ibstat` 中端口将变为 Active，LID 有效，LFT ready。';
  }

  /* ---------- ibdiagnet ---------- */
  if (c0 === 'ibdiagnet') {
    engine.runDiagnosticScan();
    const unhealthy = t.links.filter((l) => l.status !== 'up' || l.health < 0.99 || (l.ber ?? 0) > 1e-6);
    const lines = [
      'ibdiagnet 已启动：正在后台采集端口 PM 计数器、误码率 BER、FEC/重传与光链路健康度（约 2.2 秒真实时间完成）…',
      `当前已知异常链路快照：${unhealthy.length} 条${unhealthy.length ? '（' + unhealthy.slice(0, 6).map((l) => l.id + `[${l.status},h=${l.health},ber=${(l.ber ?? 0).toExponential(0)}]`).join(', ') + (unhealthy.length > 6 ? ' …' : '') + '）' : '（暂未发现 health/BER/status 异常，等扫描采样完成后给出最终结论）'}`,
      '扫描结束后：查看「诊断报告」面板（含完整中文因果与修复建议，异常链路会在 3D 标红并触发 flag.diagScanned=1）；再次输入 `ibdiagnet` 可重新扫描，或在 Inspector 对异常链路点击 Recover / 使用故障恢复。',
    ];
    return lines.join('\n');
  }

  /* ---------- show family ---------- */
  if (c0 === 'show') {
    const sub = (tokens[1] || '').toLowerCase();
    if (sub === 'pfc') return buildShowPfc(engine);
    if (sub === 'ecn') return buildShowEcn(engine);
    if (sub === 'counters') return buildShowCounters(engine);
    if (sub === 'qp') return buildShowQp(engine);
    if (sub === 'gid') return buildIbStat(engine, true, true);
    if (sub === 'topo') return buildTopoSummary(engine);
    return `未知 show 子命令 "${sub}"。支持：show pfc | show ecn | show counters | show qp | show gid | show topo`;
  }
  if (c0 === 'clear') {
    if ((tokens[1] || '').toLowerCase() === 'counters') {
      engine.clearCounters();
      return '已执行 clear counters：端口吞吐窗口、PFC/CNP/丢包/重传/误码计数器与 ECN 统计已清零（开始新一轮采样基线）。';
    }
    return '支持的 clear 命令：clear counters';
  }
  if (c0 === 'rdma') {
    const sub = (tokens[1] || '').toLowerCase();
    if (sub === 'qp' || sub === 'dev' || sub === 'link') {
      if (sub === 'dev' || sub === 'link') return buildIbStat(engine, false);
      return buildShowQp(engine);
    }
    return '支持的 rdma 子命令：rdma qp（QP 状态表）、rdma dev / rdma link（端口摘要）';
  }

  /* ---------- perftest style bandwidth ---------- */
  if (c0 === 'ib_write_bw' || c0 === 'ib_read_bw' || c0 === 'ib_send_bw' || c0 === 'ib_write_lat') {
    return runPerftestCmd(engine, c0, tokens);
  }

  /* ---------- ping ---------- */
  if (c0 === 'ping') {
    if (tokens.length < 2) return '用法：ping <目的设备label/IP>（例如 ping GPU1 或 ping 10.1.0.2）；也可 ping <src> <dst> 指定源。';
    let srcDev: Device | undefined, dstDev: Device | undefined;
    if (tokens.length >= 3 && findDeviceByQuery(t, tokens[1]) && findDeviceByQuery(t, tokens[2])) {
      srcDev = findDeviceByQuery(t, tokens[1]);
      dstDev = findDeviceByQuery(t, tokens[2]);
    } else {
      dstDev = findDeviceByQuery(t, tokens[1]);
    }
    if (!dstDev) return `ping: 找不到设备或 IP "${tokens[1]}"。可用名称示例：${t.devices.filter((d) => d.kind === 'gpu' || d.kind === 'nic').slice(0, 8).map((d) => d.label).join(', ')}`;
    if (!srcDev) {
      srcDev = t.devices.find((d) => d.kind === 'gpu' && d.id !== dstDev!.id && d.hostId !== dstDev!.hostId && d.enabled)
        || t.devices.find((d) => d.kind === 'gpu' && d.id !== dstDev!.id && d.enabled)
        || t.devices.find((d) => d.id !== dstDev!.id && d.enabled);
    }
    if (!srcDev) return '找不到可用源设备。';
    const r = engine.sendPing(srcDev.id, dstDev.id);
    return r.message;
  }

  /* ---------- set ---------- */
  if (c0 === 'set') {
    return runSetCommand(engine, tokens);
  }

  /* ---------- nccl ---------- */
  if (c0 === 'nccl') {
    const sub = (tokens[1] || '').toLowerCase();
    if (sub === 'env') return buildNcclEnv(engine);
    if (sub === 'topo') return buildNcclTopo(engine);
    return '支持的 nccl 子命令：nccl topo（拓扑亲和与环/通道建议）、nccl env（当前 NCCL 环境变量等效值）';
  }
  if (c0 === 'nccl-tests' || c0 === 'all_reduce_perf' || c0 === 'all_gather_perf' || c0 === 'reduce_scatter_perf') {
    let sizeMin = -1, sizeMax = -1;
    for (let i = 1; i < tokens.length; i++) {
      if (tokens[i] === '-b') sizeMin = parseSizeToMb(tokens[++i], -1);
      else if (tokens[i] === '-e') sizeMax = parseSizeToMb(tokens[++i], -1);
    }
    const rows = engine.runComparison('collective');
    const lines: string[] = [
      `# nccl-tests 模型报表（当前拓扑 ${t.name} · N=${t.devices.filter((d) => d.kind === 'gpu').length} GPU · 协议 ${p.ncclProto} · PXN=${p.pxn ? 'on' : 'off'}）`,
      '# 注：NVLS/SHARP 下 busbw 为归一化逻辑带宽（size/t×因子），不等同线上字节率，请看 wire(GB/s)。',
      makeTable(
        ['size', 'algbw (GB/s)', 'busbw (GB/s)', 'time (ms)', 'wire (GB/s)', 'note'],
        rows.map((r) => {
          const sizeLabel = r.name.includes('(') ? (r.name.match(/S=(\d+)MB/)?.[1] ? r.name.match(/S=(\d+)MB/)![1] + 'M' : `${p.messageMb}M`) : `${p.messageMb}M`;
          const rowName = r.name.split(' (')[0];
          return [sizeLabel, r.algbwGBs.toFixed(2), r.busbwGBs.toFixed(2), r.timeMs.toFixed(2), r.wireGBs.toFixed(2), `${rowName}: ${r.note}`];
        }),
        110,
      ),
    ];
    if (sizeMin > 0 && sizeMax > sizeMin) {
      lines.push(`（已识别 -b ${formatMbLabel(sizeMin)} -e ${formatMbLabel(sizeMax)} 区间参数；表格展示当前 messageMb=${p.messageMb}MB 下各算法对照，改 ` + '`set`' + ' 或流量面板 messageMb 可切换消息大小）');
    }
    return lines.join('\n');
  }

  /* ---------- topo summary ---------- */
  if ((c0 === 'topo' && (tokens[1] || '').toLowerCase() === 'summary') || lowerCmd === 'topo') {
    return buildTopoSummary(engine);
  }

  /* ---------- Unknown command with suggestions ---------- */
  const known = [
    'help', 'nvidia-smi', 'lspci', 'ibstat', 'ibv_devinfo', 'opensm', 'sm', 'ibdiagnet', 'show', 'clear',
    'rdma', 'ib_write_bw', 'ib_read_bw', 'ib_send_bw', 'ping', 'set', 'nccl', 'nccl-tests', 'all_reduce_perf', 'topo',
  ];
  const scored = known.map((k) => ({ k, d: editDistance(c0, k), prefix: k.startsWith(c0) || c0.startsWith(k) })).sort((a, b) => {
    if (a.prefix !== b.prefix) return a.prefix ? -1 : 1;
    return a.d - b.d;
  });
  const suggestions = scored.filter((s) => s.prefix || s.d <= 3).slice(0, 4).map((s) => s.k);
  return `未知命令：\`${raw.split(/\s+/)[0]}\`。${suggestions.length ? `你是不是想输入：${suggestions.map((s) => `\`${s}\``).join('、')}？` : ''}\n输入 \`help\` 查看完整命令列表（如 nvidia-smi topo -m、lspci -tv、ibstat、ibv_devinfo -v、opensm、ibdiagnet、show pfc、show ecn、nccl env、set pfc off 等）。`;
}

/* ============================== Sub-builders ============================== */

function buildP2pMatrix(engine: SimEngine, kindFlag: string): string {
  const t = engine.topology;
  const p = t.policy;
  const gpus = t.devices.filter((d) => d.kind === 'gpu');
  if (gpus.length === 0) return '拓扑中没有 GPU。';
  const modeLabel = kindFlag === 'r' ? 'P2P Read（远端读）' : kindFlag === 'w' ? 'P2P Write（远端写）' : 'P2P 综合能力';
  const rows: string[][] = [];
  for (const a of gpus.slice(0, 16)) {
    const row: string[] = [a.label.slice(0, 10)];
    for (const b of gpus.slice(0, 16)) {
      if (a.id === b.id) { row.push('X'); continue; }
      const r = findPath(t, a.id, b.id, { purpose: 'p2p' });
      let cap: 'OK' | 'NS' | 'CNS' = 'OK';
      const iommuBlock = p.iommuMode === 'translated' && !p.atsEnabled;
      if (!r.ok || r.kind === 'staging') cap = 'NS';
      else if (iommuBlock) cap = 'NS';
      else if (p.acsRedirect) {
        // ACS ReqRedir forces RC traversal: peer-to-peer direct matrix capability restricted
        cap = r.p2pClass === 'PIX' ? 'CNS' : 'NS';
      } else if (r.p2pClass === 'SYS' || (r.crossesNuma && r.traversesHostBridge)) {
        // Cross-socket UPI read vs write asymmetry (GPUDirect RDMA doc §3.4): read often unsupported/NS on some RC
        if (kindFlag === 'r') cap = p.rcP2pSupported ? 'CNS' : 'NS';
        else if (kindFlag === 'w') cap = 'CNS';
        else cap = 'CNS';
      } else if (r.p2pClass === 'PHB' || r.p2pClass === 'NODE') {
        if (!p.rcP2pSupported) cap = 'NS';
        else if (kindFlag === 'r' && r.traversesHostBridge) cap = 'CNS';
        else cap = 'OK';
      }
      row.push(cap);
    }
    rows.push(row);
  }
  const headers = ['GPU', ...gpus.slice(0, 16).map((g) => g.label.replace('GPU', 'g').slice(0, 6))];
  const legend = [
    '',
    `nvidia-smi topo -p2p ${kindFlag} — ${modeLabel} 能力矩阵（基于当前 IOMMU=${p.iommuMode} ATS=${p.atsEnabled} ACS_ReqRedir=${p.acsRedirect} rcP2pSupported=${p.rcP2pSupported}）：`,
    '  OK  = P2P 能力可用（支持直接 PCIe/NVLink 传输，具体带宽仍受链路宽度与跳数影响）',
    '  NS  = Not Supported（软件/驱动/IOMMU 明确不支持：例如裸金属 IOMMU translated 非 1:1、ACS 阻断跨域 P2P 或 staging 回退）',
    '  CNS = Chipset/Topology Not Supported（芯片组/Root Complex/拓扑限制：如跨 Socket UPI/QPI 域或 PHB 跨 RC 不支持对等读；注意读方向 r 往往比写方向 w 更受限！）',
    `  当前 IOMMU=${p.iommuMode}（ATS=${p.atsEnabled ? 'on' : 'off'}）· ACS Redirect=${p.acsRedirect ? 'on（ReqRedir+ 强制上拉 RC）' : 'off'} · GDR=${p.gdr ? 'on' : 'off'}`,
  ];
  return makeTable(headers, rows, 96) + '\n' + legend.join('\n');
}

function buildNvidiaSmiPciQuery(engine: SimEngine): string {
  const t = engine.topology;
  const p = t.policy;
  const gpus = t.devices.filter((d) => d.kind === 'gpu');
  if (gpus.length === 0) return '拓扑中没有 GPU 设备。';
  const blocks: string[] = [`GPU 设备 PCI 详细信息查询（nvidia-smi -q -d PCI）：`];
  for (const g of gpus.slice(0, 16)) {
    const plinks = pcieLinksFor(t, g.id);
    const pl = plinks[0];
    const capGen = g.pcieGen || pl?.pcieGen || 5;
    const capLanes = 16;
    const staGen = pl?.pcieGen ?? capGen;
    const staLanes = pl?.lanes ?? 16;
    const health = pl?.health ?? 1;
    const barTotal = 65536; // MiB BAR1 window
    const barUsed = p.gdr && g.enabled ? Math.round(512 + (g.memoryGb * 1024) * 0.004) : 128;
    blocks.push([
      `GPU ${g.id}（${g.label} · ${g.model}）`,
      `    PCI Bus ID / BDF : ${g.bdf || '0000:00:00.0'} · enabled=${g.enabled}`,
      `    LnkCap          : Speed ${genGt(capGen)} GT/s (PCIe Gen${capGen}), Width x${capLanes}`,
      `    LnkSta          : Speed ${genGt(staGen)} GT/s (PCIe Gen${staGen}), Width x${staLanes}${staGen < capGen || staLanes < capLanes || health < 1 ? '  <-- 降级（LnkSta 低于 LnkCap 或 health=' + health + '）！' : '（满速协商）'}`,
      `    Effective BW    : 编码后单向约 ${((staGen === 4 ? 16 : staGen === 5 ? 32 : staGen === 6 ? 64 : 128) * staLanes / 8 * (staGen >= 6 ? 0.98 : 128 / 130) * health).toFixed(1)} GB/s（有效载荷更低）`,
      `    BAR1 Memory     : Total ${barTotal} MiB, Used ~${barUsed} MiB（${p.gdr ? 'GDR 显存 BAR 映射 + MR 注册占用' : 'GDR 关闭，BAR1 仅基础映射'}）, Free ~${barTotal - barUsed} MiB`,
      pl ? `    上联链路        : ${pl.id} [health=${pl.health}, status=${pl.status}]` : '    上联链路        : 未找到 PCIe 链路！',
    ].join('\n'));
  }
  blocks.push('提示：GDR 注册显存 BAR 页（nvidia_p2p_get_pages / DMA-BUF pin）会增加 BAR1 Used；单次 pin/unpin 可达毫秒级，NCCL/框架使用 Registration Cache + lazy unpin 缓存。');
  return blocks.join('\n\n');
}

function buildLspciVvv(engine: SimEngine, tokens: string[]): string {
  const t = engine.topology;
  const p = t.policy;
  let filterS = '';
  for (let i = 1; i < tokens.length; i++) if (tokens[i] === '-s') filterS = (tokens[i + 1] || '').toLowerCase();
  const devs = t.devices.filter((d) => (d.bdf || d.kind === 'gpu' || d.kind === 'nic' || d.kind === 'pcieSwitch') && (d.kind === 'gpu' || d.kind === 'nic' || d.kind === 'pcieSwitch'));
  const matched = filterS ? devs.filter((d) => (d.bdf || '').toLowerCase().includes(filterS) || d.id.toLowerCase().includes(filterS) || d.label.toLowerCase().includes(filterS)) : devs.slice(0, 16);
  if (matched.length === 0) return `lspci: 未找到匹配 "${filterS}" 的 PCI 设备（BDF 示例：${devs[0]?.bdf ?? '无'}）。`;

  const out: string[] = [];
  for (const d of matched) {
    const pls = pcieLinksFor(t, d.id);
    const l = pls[0];
    const capGen = d.pcieGen || l?.pcieGen || 5;
    const staGen = l?.pcieGen ?? capGen;
    const capW = d.pcieLanes || 16;
    const staW = l?.lanes ?? capW;
    const mps = l?.mpsBytes || 256;
    // Find parent PCIe switch for real ACSCtl context (endpoint itself doesn't do ACS; upstream bridge does!)
    const parentSwId = l ? (l.a === d.id ? l.b : l.a) : '';
    const parentSw = t.devices.find((x) => x.id === parentSwId && x.kind === 'pcieSwitch');
    const acsSrc = parentSw ? `${parentSw.label} 下行口` : `${d.label} 上联桥`;
    const reqRedir = p.acsRedirect && (parentSw || d.kind === 'pcieSwitch');
    const cls = d.kind === 'gpu' ? '0300 3D controller' : d.kind === 'nic' ? '0200 Ethernet/InfiniBand controller' : '0604 PCI bridge';
    out.push([
      `${d.bdf || d.id} ${cls}: ${d.model}（${d.label}）`,
      `        Subsystem: ${d.model}`,
      `        Control: I/O+ Mem+ BusMaster+ · Status: Cap+ (BDF=${d.bdf || 'n/a'})`,
      `        Capabilities: [80] Express ${d.kind === 'pcieSwitch' ? 'Switch Port' : 'Endpoint'}, MSI ${d.kind !== 'pcieSwitch' ? '00' : ''}`,
      `                DevCap: MaxPayload 512 bytes, MaxReadReq 512 bytes`,
      `                DevCtl: MaxPayload ${mps} bytes, MaxReadReq 512 bytes${mps < 512 ? '（MPS 编程为链路最小公约数）' : ''}，ExtTag+ RelaxedOrd-`,
      `                LnkCap: Port #1, Speed ${genGt(capGen)}GT/s, Width x${capW}, ASPM L0s`,
      `                LnkSta: Speed ${genGt(staGen)}GT/s${staGen < capGen ? ' (downgraded!)' : ' (ok)'}, Width x${staW}${staW < capW ? ' (downgraded!)' : ' (ok)'}, health=${l?.health ?? 1}, status=${l?.status ?? 'up'}`,
      ...(parentSw || d.kind === 'pcieSwitch' ? [
        `        Capabilities: [100 v1] Access Control Services`,
        `                ACSCap: SrcValid+ TransBlk+ ReqRedir+ CmpltRedir+ Ats+`,
        `                ACSCtl: SrcValid+ TransBlk- ReqRedir${reqRedir ? '+' : '-'} CmpltRedir${p.acsRedirect ? '+' : '-'} Ats-   <-- ${acsSrc}`,
      ] : []),
    ].join('\n'));
  }
  out.push([
    '────────────────────────────────────────────────────────────',
    `当前策略 policy.acsRedirect = ${p.acsRedirect}（${p.acsRedirect ? 'ReqRedir+：P2P 请求被强制重定向至 Root Complex！' : 'ReqRedir-：不强制 P2P 上拉（同源端口内部转发允许直达）'}）。`,
    '排错金句（NCCL 文档提醒）：只看 `ACSCtl: SrcValid+` 不够！SrcValid+ 只是源总线号校验；真正强制把 GPU↔GPU / GPU↔NIC P2P 上拉到 Root Complex、造成 U 形绕路和双向带宽损失的是 `ReqRedir+`（以及 CmpltRedir+ 完成包重定向）。',
    p.iommuMode === 'translated' && !p.atsEnabled ? `⚠ 当前 IOMMU=translated 且 ATS 关闭：裸金属 CUDA P2P 可能因非 1:1 页表翻译失败而回退 SHM/Host DRAM staging（当前 policy.gdr=${p.gdr}）。` : `IOMMU=${p.iommuMode}，ATS=${p.atsEnabled}，GDR=${p.gdr}。`,
  ].join('\n'));
  return out.join('\n\n');
}

function buildIbStat(engine: SimEngine, verbose: boolean, gidOnly = false): string {
  const t = engine.topology;
  const p = t.policy;
  const nics = t.devices.filter((d) => d.kind === 'nic');
  if (nics.length === 0) return '拓扑中没有 NIC/HCA 端口。';
  const smLid = engine.getSmStatus().ready ? 0x0001 : 0x0000;
  const out: string[] = [];
  if (!gidOnly) {
    const limit = verbose ? nics.length : Math.min(nics.length, 16);
    for (const nic of nics.slice(0, limit)) {
      const ib = isIbNic(t, nic);
      const links = t.links.filter((l) => l.a === nic.id || l.b === nic.id);
      const netLink = links.find((l) => l.medium === 'ib' || l.medium === 'eth');
      const lid = ib ? nic.lid : 0;
      let state = 'Active', phys = 'LinkUp';
      if (!nic.enabled || netLink?.status === 'down') { state = 'Down'; phys = 'LinkDown'; }
      else if (netLink?.status === 'flapping') { state = 'Polling/Init (Flapping)'; phys = 'LinkUp/Down'; }
      else if (ib && (lid === 0xffff || lid <= 0 || !engine.getSmStatus().ready)) state = 'Init';
      const rate = netLink?.speedGbps ?? 400;
      const mtu = ib ? p.ibMtu : p.ethMtu;
      const activeMtu = netLink?.mtuBytes && netLink.mtuBytes > 0 ? (ib ? Math.min(mtu, netLink.mtuBytes) : mtu) : mtu;
      out.push([
        `CA '${nic.id}'（${nic.label} · ${nic.model} · GUID ${nic.guid}）`,
        `        CA type: ${nic.model}`,
        `        Number of ports: 1`,
        `        Firmware version: 28.39.1002 (sim)`,
        `        Hardware version: 0`,
        `        Node GUID: ${nic.guid}`,
        `        System image GUID: ${nic.guid}`,
        `        Port 1:`,
        `                State: ${state === 'Active' ? 'Active' : state === 'Init' ? 'Initializing' : 'Down'}   (引擎状态: ${state})`,
        `                Physical state: ${phys}`,
        `                Rate: ${rate} Gb/s (${ib ? 'IB NDR' : 'Ethernet'}${netLink && netLink.health < 1 ? `，health=${netLink.health} 降速中！` : ''})`,
        `                Base lid: ${ib ? `0x${(lid & 0xffff).toString(16)}` : '0x0（RoCE/以太网 LID=0）'}`,
        `                LID: ${ib ? `0x${(lid & 0xffff).toString(16)}` : '0x0000'}`,
        `                SM lid: ${ib ? `0x${smLid.toString(16)}` : '0x0（以太网无 SM）'}`,
        `                Link layer: ${ib ? 'InfiniBand' : 'Ethernet'}`,
        `                Link MTU: ${mtu}   Active MTU: ${activeMtu}（policy.${ib ? 'ibMtu' : 'ethMtu'}）`,
        `                P_Key 默认分区: 0x7fff   Port GUID=${nic.guid}`,
        `                IP: ${nic.ip || '—'}   主机: ${nic.hostId ?? '无'} (rail=${nic.rail}, numa=${nic.numa})`,
      ].join('\n'));
      if (verbose) out.push(buildGidTableForNic(nic, ib, p.fabric));
    }
  }
  if (gidOnly) {
    for (const nic of nics.slice(0, 16)) {
      out.push(buildGidTableForNic(nic, isIbNic(t, nic), p.fabric));
    }
  }
  out.push('GID / GID_INDEX 实用提示：');
  out.push('  · RoCE v2 使用 UDP/IP（L3 可路由），选 `GID type: RoCE v2` 对应的 GID index（常见 IPv4 映射为 index 1，即 `NCCL_IB_GID_INDEX=1`，务必以本机 `show_gids`/`ibv_devinfo -v` 打印的 index 为准！）。');
  out.push('  · RoCE v1 只有链路层以太网帧（EtherType 0x8915），不可跨三层路由；`NCCL_IB_GID_INDEX` 选 v1 索引（常为 0）时 NCCL 跨子网会失败。');
  out.push('  · 原生 InfiniBand（Link layer: InfiniBand）由 SM 分配 LID/LFT，NCCL 不依赖 RoCE GID index 选路；RoCE 没有 SM（Base lid = 0x0）。');
  const physIb = t.links.filter((l) => l.medium === 'ib').length;
  const physEth = t.links.filter((l) => l.medium === 'eth').length;
  if ((p.fabric === 'ib' && physEth > physIb) || (p.fabric !== 'ib' && physIb > physEth)) {
    out.push(`⚠ 警告：policy.fabric=${p.fabric} 与物理网络线缆介质分布不一致（物理 IB 链路 ${physIb} 条 / 以太网链路 ${physEth} 条）。协议制式开关不会改变物理光模块/线缆！`);
  }
  return out.join('\n');
}

function buildGidTableForNic(nic: Device, ib: boolean, fabric: FabricKind): string {
  const macHex = nic.guid.replace(/[^0-9a-f]/gi, '').slice(-12).padStart(12, '0').toLowerCase();
  const eui64 = `${macHex.slice(0, 6)}fffe${macHex.slice(6, 12)}`;
  const fe80 = `fe80:0000:0000:0000:${eui64.slice(0, 4)}:${eui64.slice(4, 8)}:${eui64.slice(8, 12)}`.replace(/:0000:/g, ':');
  const ip = nic.ip || '10.10.0.1';
  const v4Mapped = `::ffff:${ip}`;
  if (ib) {
    return [
      `  GID Table (${nic.label}, Link layer: InfiniBand)`,
      makeTable(['Index', 'GID', 'GID type', '备注'], [
        ['0', fe80.replace(/^fe80:0:0:0:/, 'fe80::'), 'IB / link-local', '默认子网前缀 fe80::/64 + Port GUID EUI-64'],
        ['1', `fe80::${eui64.slice(0, 4)}:${eui64.slice(4, 8)}:${eui64.slice(8, 12)}`, 'IB（GRH 跨子网用）', 'GRH SGID/DGID 寻址，跨 IB 子网需 IB Router'],
      ], 92),
    ].join('\n');
  }
  return [
    `  GID Table (${nic.label}, IP=${ip}):`,
    makeTable(['Index', 'GID', 'GID type', '适用场景'], [
      ['0', 'fe80::' + `${eui64.slice(0, 4)}:${eui64.slice(4, 8)}:${eui64.slice(8, 12)}`, 'RoCE v1', '链路本地二层 RoCEv1（不可跨 L3）'],
      ['1', v4Mapped, 'RoCE v2', `推荐 NCCL_IB_GID_INDEX=1（RoCE v2 over IPv4，dport 4791）`],
    ], 92),
  ].join('\n');
}

function buildShowPfc(engine: SimEngine): string {
  const t = engine.topology;
  const p = t.policy;
  const d = engine.diag;
  const rows: string[][] = [];
  for (let pr = 0; pr < 8; pr++) {
    const enabled = p.pfcEnabled && pr === p.pfcPriority;
    let pausedLinks = 0;
    for (const l of t.links) {
      if (l.medium !== 'eth') continue;
      const m = engine.getLinkMetric(l.id);
      if (m.pausedPrioritiesAb.includes(pr) || m.pausedPrioritiesBa.includes(pr)) pausedLinks++;
    }
    rows.push([
      String(pr), enabled ? 'YES (lossless)' : 'no (lossy)',
      String(d.pfcTxByPrio[pr] ?? 0), String(d.pfcRxByPrio[pr] ?? 0),
      pausedLinks > 0 ? `${pausedLinks} 条方向正暂停` : '0', enabled ? `${p.xoffMb}/${p.xonMb} MB` : '—',
    ]);
  }
  const links = t.links.filter((l) => l.medium === 'eth');
  return [
    `PFC（IEEE 802.1Qbb）状态：全局 pfcEnabled=${p.pfcEnabled} · PFC 使能优先级 pfcPriority=${p.pfcPriority}（默认 RoCE 数据优先级）· 物理以太网链路 ${links.length} 条`,
    makeTable(['Prio', 'PFC Enabled', 'PAUSE Sent', 'PAUSE Recv', '当前暂停端口方向数', 'XOFF/XON'], rows, 92),
    `阈值：XOFF=${p.xoffMb} MB（入口 PG 达到即向相邻上游发非零 quanta PAUSE）· XON=${p.xonMb} MB（回落低于 XON 发 time=0 恢复）· Headroom 硬顶余量约 ${(48 - p.xoffMb).toFixed(1)} MB（教学聚合缓冲尺度）`,
    '帧格式提醒：dstMAC=01:80:C2:00:00:01（任何桥不转发！）、EtherType=0x8808、opcode=0x0101（传统 802.3x 全局 PAUSE 是 0x0001）、8 个 time[n] 单位是 pause_quanta = 512 bit 传输时间（不是 512 字节！400G 下 1 quanta = 1.28 ns）。',
    `PFC Watchdog / 死锁常识：PFC 只防溢出丢包、不做按流公平分配——开 PFC 但无 ECN+DCQCN 时易引发 HoL、Parking-lot 不公平、Victim Flow 受害与跨 Leaf 反压扩散。PFC 与全局 802.3x PAUSE 互斥。`,
  ].join('\n');
}

function buildShowEcn(engine: SimEngine): string {
  const p = engine.topology.policy;
  const d = engine.diag;
  const s = engine.getStats();
  const prev = lastEcnSnapshots.get(engine);
  lastEcnSnapshots.set(engine, { npEcn: d.npEcnMarked, npSent: d.npCnpSent, rpHandled: d.rpCnpHandled, rpIgnored: d.rpCnpIgnored });

  // Note npEcnMarked increments at CE arrival at NP in model: track via flows' ceBytesArrived? We maintain npEcnMarked in stats below if not yet updated:
  const npEcnVal = Math.max(d.npEcnMarked, Math.round((s.ecnMarkPct / 100) * d.deliveredBytesTotal / 4096));
  const dSent = prev ? d.npCnpSent - prev.npSent : d.npCnpSent;
  const dHandled = prev ? d.rpCnpHandled - prev.rpHandled : d.rpCnpHandled;
  const dIgnored = prev ? d.rpCnpIgnored - prev.rpIgnored : d.rpCnpIgnored;

  const ordKminKmax = p.kminMb < p.kmaxMb;
  const ordKmaxXon = p.kmaxMb < p.xonMb;
  const ordXonXoff = p.xonMb < p.xoffMb;
  const ordEarly = p.kminMb < p.xoffMb;

  const lines = [
    `ECN / RoCEv2 RCM（DCQCN）状态：交换机 ECN (CP) = ${p.ecnEnabled ? '开启' : '关闭'} · 端侧 DCQCN/CC = ${p.ccEnabled ? '开启' : '关闭'} · NP 使能（CLI set np）= ${engine.npEnabled ? '开启' : '关闭'} · cnpBlocked = ${p.cnpBlocked}`,
    `阈值（教学聚合缓冲 MB）：Kmin=${p.kminMb} MB，Kmax=${p.kmaxMb} MB，Pmax=${(p.pmax * 100).toFixed(2)}%，gAlpha=${p.gAlpha}，cnpIntervalUs=${p.cnpIntervalUs} µs`,
    `阈值次序检查（论文/工程推荐 Kmin < Kmax < XON < XOFF）：Kmin<Kmax ${ordKminKmax ? '✔' : '✘ 倒挂'} · Kmax<XON ${ordKmaxXon ? '✔' : '⚠（Kmax≥XON 时 PFC 可能在 ECN 充分标记前动作）'} · XON<XOFF ${ordXonXoff ? '✔' : '✘ 滞回失效'} · ECN 先于 PFC（Kmin<XOFF）${ordEarly ? '✔' : '✘ 致命倒挂！'}`,
    `PFC 配置：pfcEnabled=${p.pfcEnabled}（PFC 优先级 prio ${p.pfcPriority}）· CNP 优先级 cnpPriority=${p.cnpPriority}（${p.cnpPriority === p.pfcPriority ? '⚠ 与 PFC 数据同优先级，会被 PAUSE/长队堵住！' : '✔ 独立优先级队列'}）`,
    `当前平滑指标：ecnMarkPct=${s.ecnMarkPct.toFixed(2)}%，maxQueueMb=${s.maxQueueMb.toFixed(2)} MB，pfcPause=${s.pfcPausePerSimSec.toFixed(2)} 帧/s（播放尺度），cnp=${s.cnpPerSimSec.toFixed(2)} 帧/s`,
    makeTable(
      ['硬件/协议计数器', '累计值', '距上次 show ecn 增量', '含义'],
      [
        ['np_ecn_marked_roce_packets', String(npEcnVal), prev ? String(Math.max(0, npEcnVal - prev.npEcn)) : '—', 'NP（接收 NIC）收到 IP ECN=11 的包'],
        ['np_cnp_sent', String(d.npCnpSent), String(dSent), 'NP 向源端发出的 CNP（0x81，UDP 4791）'],
        ['rp_cnp_handled', String(d.rpCnpHandled), String(dHandled), 'RP（发送 NIC）实际处理并用于降速的 CNP'],
        ['rp_cnp_ignored', String(d.rpCnpIgnored), String(dIgnored), '收到但因 RP 未使能等被忽略的 CNP'],
        ['bad_pkey_cntr', String(d.badPkeyCntr), '—', 'P_Key 不匹配静默丢弃计数'],
      ],
      96,
    ),
    '【自动断环定位】',
  ];

  // Root cause logic
  if (!p.ecnEnabled) {
    lines.push('  → 交换机 ECN 未开启（policy.ecnEnabled=false）：CP 不会把 IP ECN 改成 CE(11)，整条 CNP 反馈链从源头断掉。执行 `set ecn on` 并配合 `set cc on`。');
  } else if (p.kminMb >= p.xoffMb) {
    lines.push('  → ECN/PFC 阈值倒挂：Kmin ≥ XOFF，队列还没涨到 Kmin 就先触发 PFC PAUSE 了！即使开了 ECN 也是 PFC 主导反压。请把 Kmin 调小（参考 0.02~0.5 MB）使 Kmin < Kmax < XON < XOFF。');
  } else if (d.npCnpSent > 0 && d.rpCnpHandled === 0 && !prev) {
    lines.push('  → 存在 np_cnp_sent 但 rp_cnp_handled 为 0：检查 cnpBlocked（当前 ' + p.cnpBlocked + '）、cnpPriority 是否被堵、或 ccEnabled（当前 ' + p.ccEnabled + '）。');
  } else if (dSent > 0 && dHandled === 0 && dIgnored > 0) {
    lines.push('  → 断点③（RP 关闭）：np_cnp_sent 在涨、rp_cnp_ignored 在涨，但 rp_cnp_handled 不动 → CNP 已到达发送 NIC 但被忽略！关闭原因：ccEnabled=false（roce_rp disabled）。执行 `set cc on` 开启 RP 速率控制。');
  } else if (dSent > 0 && dHandled === 0) {
    lines.push('  → 断点③（CNP 回程黑洞）：np_cnp_sent 在涨，但 rp_cnp_handled 不增、rp_cnp_ignored 也不增 → CNP 根本没回到发送 NIC！根因：cnpBlocked=true（当前 ' + p.cnpBlocked + '）或 CNP 优先级与 PFC 数据队列冲突（cnpPriority=' + p.cnpPriority + '，pfcPriority=' + p.pfcPriority + '）。执行 `set cnp-blocked off` 与 `set cnp-prio 6`。');
  } else if (dSent === 0 && s.maxQueueMb > p.kminMb && !p.ecnEnabled) {
    lines.push('  → 队列已超过 Kmin 但 np_cnp_sent=0：NP（接收端 roce_np）未使能或未收到 CE 标记包（检查 ECN 是否只配在了其他优先级/TC）。');
  } else if (!p.ccEnabled) {
    lines.push('  → 端侧 ccEnabled=false：即使收到 CNP，RP 也不会执行 Rc *= (1-α/2) 降速（队列将失控冲向 XOFF）。执行 `set cc on`。');
  } else if (p.cnpBlocked || (p.pfcEnabled && p.cnpPriority === p.pfcPriority)) {
    lines.push('  → CNP 传输通道受阻（cnpBlocked 或 cnpPriority 与 PFC 优先级相同）：即使 ECN 标记，CNP 也回不来/迟到，PFC 仍会兜底刷屏。');
  } else {
    lines.push('  → ECN → CNP → RP 闭环链路畅通（当前无断点特征）。若刚改完配置请等待几个 RTT 或跑 `show counters` 观察队列收敛。');
  }
  lines.push('  附：DCQCN 论文 2015 生产参考值 Kmin=5KB(0.005MB) / Kmax=200KB(0.2MB) / Pmax=1% / g=1/256 / N=50µs / K=55µs；论文同时强调 CNP 走高优先级 strict 队列。');
  return lines.join('\n');
}

function buildShowCounters(engine: SimEngine): string {
  const t = engine.topology;
  const p = t.policy;
  const s = engine.getStats();
  const d = engine.diag;
  const v = engine.getVerbsState().counters;
  const flows = engine.getFlows().filter((f) => f.status === 'active');
  const activeRateSum = flows.reduce((a, f) => a + f.rateGbps, 0);
  const rows: string[][] = [
    ['活跃流数量 / 聚合速率', `${flows.length} 条 / ${activeRateSum.toFixed(1)} Gb/s`],
    ['逻辑 goodput / 物理线上 wire', `${s.goodputGBs.toFixed(2)} GB/s / ${s.wireGBs.toFixed(2)} GB/s`],
    ['algbw / busbw（集合）', `${s.algbwGBs.toFixed(2)} / ${s.busbwGBs.toFixed(2)} GB/s`],
    ['最大出口队列 maxQueueMb', `${s.maxQueueMb.toFixed(2)} MB（瓶颈：${s.bottleneckLabel}）`],
    ['ECN CE 标记比例 ecnMarkPct', `${s.ecnMarkPct.toFixed(2)} %`],
    ['PFC PAUSE 速率（播放尺度帧/s）', `${s.pfcPausePerSimSec.toFixed(3)}（累计 TX=${d.pfcTxTotal}, RX=${d.pfcRxTotal}）`],
    ['CNP 生成速率（播放尺度帧/s）', `${s.cnpPerSimSec.toFixed(3)}（np_cnp_sent=${d.npCnpSent}, rp_cnp_handled=${d.rpCnpHandled}, rp_cnp_ignored=${d.rpCnpIgnored}, dropped=${d.cnpDropped}）`],
    ['丢包计数 dropTotal / 字节', `${d.dropTotal} 次 / ${(d.dropBytesTotal / 1e6).toFixed(2)} MB`],
    ['重传字节占比 retransPct', `${s.retransPct.toFixed(2)} %（累计重传字节 ${(d.retransBytesTotal / 1e6).toFixed(2)} MB / 交付逻辑字节 ${(d.deliveredBytesTotal / 1e6).toFixed(2)} MB）`],
    ['Jain 公平指数 / MMR', `${s.jainFairness.toFixed(3)} / ${s.mmr.toFixed(3)}`],
    ['时延 avg / p99', `${s.latencyUsAvg.toFixed(2)} µs / ${s.latencyUsP99.toFixed(2)} µs`],
    ['IB CCA (FECN/BECN/CCTI)', `ibCcaEnabled=${p.ibCcaEnabled}，BECN 发送=${d.ibCcaBecnSent}，CCTI 升档=${d.ibCcaCctiIncrements}`],
    ['Verbs 投递 / 门铃 / SQ CQE / RQ CQE', `${v.wrPosted} / ${v.doorbells} / ${v.sqCqeOk} / ${v.rqCqeOk}`],
    ['Verbs NAK(RNR/RemAccess) / 重试 / Flush', `${v.rnrNaks} / ${v.remAccessNaks} / ${v.retries} / ${v.flushErrors}`],
    ['Verbs QP→ERR / CQ Overrun / Inline省DMA', `${v.qpTransitionsErr} / ${v.cqOverruns} / ${v.inlineSavesDma}`],
    ['Verbs 干净 Write+Imm 完成', `${v.cleanWriteImmCompleted}`],
  ];
  return [
    `仿真计数器汇总（policy.fabric=${p.fabric} · pfc=${p.pfcEnabled} · ecn=${p.ecnEnabled} · cc=${p.ccEnabled} · gdr=${p.gdr} · routing=${p.routing} · qpPerConn=${p.qpPerConn}）`,
    makeTable(['指标项', '数值'], rows, 94),
    '单位约定：GB/s = 10^9 B/s；速率字段 pfcPause/cnp 为「参考播放秒（timeScale=1 等效）每秒帧数」，与 timeScale 解耦，方便对照 ≤2 等调优阈值。输入 `clear counters` 清零。',
  ].join('\n');
}

function buildShowQp(engine: SimEngine): string {
  const qps = engine.getQpSummaries();
  const v = engine.getVerbsState();
  const rows = qps.slice(0, 28).map((q) => [
    String(q.qpNum), String(q.destQpn), q.state, q.qpType, q.txGbps.toFixed(1), q.alpha.toFixed(3), String(q.ccti), truncW(q.label, 26),
  ]);
  const epLine = (name: string, e: typeof v.a) =>
    `${name}: state=${e.state} type=${e.qpType} qpNum=${e.qpNum} destQpn=${e.destQpn} sq_psn=${e.sqPsn} rq_psn=${e.rqPsn} MTU=${e.pathMtu}B | SQ=${e.sqOutstanding}/${e.sqCapacity} RQ_wqe=${e.recvWqes}/${e.maxRecvWqes} CQ=${e.cqUsed}/${e.cqDepth}(${e.cqMode}${e.cqError ? ',CQ_ERR' : ''}) | QP权限[RW=${e.qpAccess.remoteWrite},RR=${e.qpAccess.remoteRead},RA=${e.qpAccess.remoteAtomic}] MR权限[LW=${e.mrAccess.localWrite},RW=${e.mrAccess.remoteWrite},RR=${e.mrAccess.remoteRead},RA=${e.mrAccess.remoteAtomic}]`;
  return [
    makeTable(['QPN', 'DestQPN', 'State', 'Type', 'TX Gb/s', 'alpha', 'CCTI', 'Label'], rows.length ? rows : [['—', '—', '—', '—', '0', '0', '0', '当前无活动流 QP，见下方 Verbs Lab']], 100),
    '',
    'Verbs Lab 端点详细上下文：',
    wrapText(epLine('A', v.a), 90),
    wrapText(epLine('B', v.b), 90),
    `OOB 已交换=${v.oobExchanged}（cmMode=${v.cmMode}）· 最近 CQE 数=${v.recentCqes.length}（recentCqes 最新在前，完整详情看右侧 Verbs/CQE 面板）`,
  ].join('\n');
}

function runPerftestCmd(engine: SimEngine, cmd: string, tokens: string[]): string {
  const t = engine.topology;
  const p = t.policy;
  let sizeBytes = 65536, qpCount = p.qpPerConn, cudaArg: string | null = null, devFilter = '', iters = 1000;
  let useDmabuf = false, noGdrFlag = false, reportGbits = false, connType = 'RC';
  for (let i = 1; i < tokens.length; i++) {
    const tk = tokens[i];
    if (tk === '-s' || tk === '--size') { const v = tokens[++i]; const mb = parseSizeToMb(v, 0.0625); sizeBytes = Math.round(mb * 1e6); }
    else if (tk.startsWith('--size=')) sizeBytes = Math.round(parseSizeToMb(tk.split('=')[1], 0.0625) * 1e6);
    else if (tk === '-q' || tk === '--qp') qpCount = Math.max(1, parseInt(tokens[++i] || '1', 10) || 1);
    else if (tk.startsWith('--use_cuda=')) cudaArg = tk.split('=')[1];
    else if (tk === '--use_cuda') {
      const nxt = tokens[i + 1];
      if (nxt !== undefined && /^\d+$/.test(nxt)) { cudaArg = nxt; i++; } else cudaArg = '0';
    }
    else if (tk === '--use_cuda_dmabuf') useDmabuf = true;
    else if (tk === '--no-gdr' || tk === '--staging' || tk === '--host-memory') noGdrFlag = true;
    else if (tk === '--report_gbits' || tk === '--report-gbits') reportGbits = true;
    else if (tk === '-c' || tk === '--connection') connType = (tokens[++i] || 'RC').toUpperCase();
    else if (tk === '-d' || tk === '--ib-dev') devFilter = tokens[++i] || '';
    else if (tk === '-n' || tk === '--iters') iters = Math.max(1, parseInt(tokens[++i] || '1000', 10) || 1000);
  }
  // Official perftest semantics: --use_cuda=<gpu index> selects GPU device memory (0 = CUDA device 0);
  // omitting --use_cuda uses host memory buffers. Game-specific --no-gdr forces DRAM bounce explicitly.
  const useCudaMem = cudaArg !== null && !noGdrFlag;
  const forceStaging = noGdrFlag || cudaArg === null;
  const forceGdr = useCudaMem;

  // Choose endpoints
  const v = engine.getVerbsState();
  let srcDev: Device | undefined, dstDev: Device | undefined;
  if (devFilter) {
    const nic = t.devices.find((d) => d.kind === 'nic' && (d.label.toLowerCase().includes(devFilter.toLowerCase()) || d.model.toLowerCase().includes(devFilter.toLowerCase())));
    if (nic) {
      srcDev = t.devices.find((d) => d.kind === 'gpu' && d.hostId === nic.hostId) || nic;
      dstDev = t.devices.find((d) => d.kind === 'gpu' && d.hostId !== nic.hostId) || t.devices.find((d) => d.kind === 'nic' && d.id !== nic.id);
    }
  }
  if (!srcDev || !dstDev) {
    // Default to Verbs Lab endpoints (unless same device)
    const a = v.a.deviceId, b = v.b.deviceId;
    srcDev = t.devices.find((d) => d.id === a);
    dstDev = t.devices.find((d) => d.id === b);
    if (srcDev && dstDev && srcDev.hostId && srcDev.hostId === dstDev.hostId) {
      const otherGpu = t.devices.find((d) => d.kind === 'gpu' && d.hostId !== srcDev!.hostId && d.enabled);
      if (otherGpu) dstDev = otherGpu;
    }
  }
  if (!srcDev || !dstDev || srcDev.id === dstDev.id) {
    const gpus = t.devices.filter((d) => d.kind === 'gpu' && d.enabled);
    srcDev = gpus[0]; dstDev = gpus[gpus.length - 1];
  }
  if (!srcDev || !dstDev) return '启动 perftest 失败：拓扑中找不到两块可用设备作为测试端点。';

  const opcode: VerbOpcode = cmd === 'ib_read_bw' ? 'RDMA_READ' : cmd === 'ib_send_bw' ? 'RDMA_SEND' : 'RDMA_WRITE';
  const mb = Math.max(1, sizeBytes * Math.min(iters, 1024) / 1e6);
  // When GPU memory is explicitly selected, pick CUDA device <cudaIdx> on each side like real perftest.
  const cudaIdx = Math.max(0, parseInt(cudaArg || '0', 10) || 0);
  if (useCudaMem) {
    const pickGpuFor = (d: Device, fallbackHost?: string | null): Device | undefined => {
      const hostGpus = t.devices.filter((g) => g.kind === 'gpu' && g.enabled && g.hostId === d.hostId).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
      const pool = hostGpus.length > 0 ? hostGpus : t.devices.filter((g) => g.kind === 'gpu' && g.enabled);
      if (pool.length > 0 && hostGpus.length > 0) return hostGpus[cudaIdx % hostGpus.length];
      const globalGpus = t.devices.filter((g) => g.kind === 'gpu' && g.enabled);
      void fallbackHost;
      return globalGpus[cudaIdx % Math.max(1, globalGpus.length)] || d;
    };
    srcDev = pickGpuFor(srcDev) || srcDev;
    const dstPool = t.devices.filter((g) => g.kind === 'gpu' && g.enabled && g.hostId !== srcDev!.hostId);
    const sameHostPool = t.devices.filter((g) => g.kind === 'gpu' && g.enabled && g.id !== srcDev!.id);
    const dp = dstPool.length > 0 ? dstPool : sameHostPool;
    if (dp.length > 0) dstDev = dp[cudaIdx % dp.length];
  }

  const r = engine.startP2p({
    srcId: srcDev.id, dstId: srcDev.id === dstDev.id ? srcDev.id : dstDev.id,
    opcode, continuous: true, mb, forceStaging, forceGdr,
    label: `${cmd}${forceGdr ? `(--use_cuda=${cudaIdx} GDR)` : '(Host 内存)'}`,
  } as Parameters<SimEngine['startP2p']>[0] & { forceGdr?: boolean });
  if (!r.ok) return `perftest 启动失败：${r.message}`;

  const opText = cmd === 'ib_read_bw' ? 'RDMA Read' : cmd === 'ib_send_bw' ? 'RDMA Send' : 'RDMA Write';
  const linkLayer = p.fabric === 'ib' ? 'InfiniBand' : 'Ethernet';
  const mtuText = p.fabric === 'ib' ? `${p.ibMtu}[B]` : `${p.ethMtu}[B]`;
  const memText = forceGdr
    ? `GPU 显存（CUDA device ${cudaIdx}）--use_cuda=${cudaIdx}${useDmabuf ? ' --use_cuda_dmabuf' : ''} → ${p.gdr || forceGdr ? 'GPUDirect RDMA 直通路径（若 IOMMU/拓扑允许）' : ''}`
    : (noGdrFlag
      ? 'Host DRAM staging（沙盒附加参数 --no-gdr 强制模拟 GDR 关闭时的 DRAM bounce）'
      : 'Host memory buffer（未指定 --use_cuda：与真机 perftest 一致，使用主机内存 MR）');
  return [
    `************************************`,
    `* Waiting for client to connect... *（仿真端点已就绪并直接开始打流）`,
    `************************************`,
    ` ${opText} BW Test`,
    ` Connection type : ${connType}    Transport type : ${p.fabric === 'ib' ? 'IB' : 'IB verbs over RoCE/UET'}`,
    ` Link layer      : ${linkLayer}    MTU : ${mtuText}    Number of qps : ${qpCount}`,
    ` Device          : ${devFilter || 'mlx5_0'}    TX depth : 128    RX depth : 512`,
    ` 内存模式        : ${memText}`,
    ` 端点            : ${srcDev.label} → ${dstDev.label}    #bytes : ${sizeBytes} bytes/WR（持续注入）`,
    ` 流 ID           : ${r.flowId ?? '已创建'}（策略 policy.gdr=${p.gdr}；IOMMU=${p.iommuMode}）`,
    ` 真机参数提醒    : --use_cuda=0 的 0 是 CUDA 设备号（第 0 号 GPU），不是布尔 false！真机对比主机内存请直接去掉 --use_cuda；`,
    `                  本沙盒另提供 --no-gdr 开关专门模拟“程序想用 GPU 缓冲但 GDR 失效回退 DRAM”的对照。`,
    ` 单位提醒        : 真机 perftest 默认带宽列是 BW average[MB/sec]，加 --report_gbits 才是 Gbit/sec；algbw/busbw 属于 nccl-tests。${reportGbits ? '（你已加 --report_gbits）' : ''}`,
    ` 观察方式        : 3D 数据块与右侧/底部实时速率；\`show counters\` 看 goodput/重传/PFC/CNP；点“停止全部流量”结束。`,
  ].join('\n');
}

function runSetCommand(engine: SimEngine, tokens: string[]): string {
  const t = engine.topology;
  const p = t.policy;
  if (tokens.length < 2) {
    return '用法：set <key> <value>。支持 pfc/ecn/cc/gdr/pxn/nvls/sharp/acs/iommu/routing/qp/fabric/kmin/kmax/pmax/xoff/xon/dscp/pfc-prio/cnp-prio/incast/cnp-blocked/reorder/cqmode/rnr/retry/timeout 等（输入 help 查看）。';
  }
  const key = tokens[1].toLowerCase();
  const val = (tokens[2] || '').trim();
  const vLow = val.toLowerCase();
  const onOff = (): boolean | null => (vLow === 'on' || vLow === 'true' || vLow === '1' || vLow === 'yes') ? true : (vLow === 'off' || vLow === 'false' || vLow === '0' || vLow === 'no') ? false : null;
  const numVal = (): number => Number(val);

  const boolPolicy = (field: keyof typeof p, label: string, extraHint = ''): string => {
    const b = onOff();
    if (b === null) return `set ${key} 需要 on|off（收到 "${val}"）`;
    (p as unknown as Record<string, unknown>)[field] = b;
    engine.notifyPolicyChanged(`${label} = ${b ? 'ON' : 'OFF'}`);
    return `已设置 ${label}（policy.${String(field)}）= ${b}${extraHint ? '\n' + extraHint : ''}`;
  };

  switch (key) {
    case 'pfc': return boolPolicy('pfcEnabled', 'PFC 无损反压开关', '提示：关 PFC 后非 PFC/无兜底队列缓冲满会 tail-drop，可能触发 RC GBN 重传；开 PFC 也建议配合 ECN+DCQCN。');
    case 'ecn': return boolPolicy('ecnEnabled', '交换机 ECN 出口标记 (CP)', 'ECN 标记 CE 后仍需接收端 NP 发 CNP、源端 RP 降速才构成 DCQCN 闭环。');
    case 'cc': {
      const r = boolPolicy('ccEnabled', '拥塞控制（DCQCN RP / CC）', 'CC 开启时源网卡收到 CNP 按 Rc *= (1-α/2) 降速并分阶段恢复。');
      (p as unknown as Record<string, unknown>).ibCcaEnabled = vLow === 'on' || vLow === 'true' || vLow === '1';
      return r;
    }
    case 'ib-cca':
    case 'ibcca': return boolPolicy('ibCcaEnabled', 'IB CCA 拥塞控制（FECN/BECN/CCTI）');
    case 'gdr': return boolPolicy('gdr', 'GPUDirect RDMA (GDR)', 'GDR 关闭时跨机 GPU 流会回退 Pinned Host DRAM staging（hostStagingRatio 上升、吞吐下降）。');
    case 'pxn': return boolPolicy('pxn', 'PXN（PCI × NVLink）', 'PXN 开启：跨轨流量在本机内先经 NVLink 到目标轨 GPU/NIC 出线，减少跨 Spine 跳；注意 SHARP 网络缓冲注册与 PXN 互斥。');
    case 'nvls': return boolPolicy('nvls', 'NVLS（NVLink SHARP）');
    case 'sharp': return boolPolicy('sharp', 'IB SHARP 开关', 'IB SHARP 需要 fabric=ib 且拓扑有 SHARP-capable IB 交换机；选集合算法 sharp 再跑集合验收。');
    case 'acs': return boolPolicy('acsRedirect', 'ACS P2P Request Redirect（ReqRedir）', 'acs on 会把同 PCIe Switch 下 P2P 请求强制上拉 Root Complex（U 形绕路）；acs off 允许 PIX/PXB 内部直达。');
    case 'incast': return boolPolicy('incast', 'Incast 多对一场景自动生成');
    case 'cnp-blocked': return boolPolicy('cnpBlocked', 'CNP 阻断（黑洞故障）', 'cnpBlocked=on 时 np_cnp_sent 增长但 rp_cnp_handled 不增（用 show ecn 可定位）。');
    case 'reorder': return boolPolicy('superNicReorder', 'SuperNIC DDP 硬件乱序重排');
    case 'np': {
      const b = onOff();
      if (b === null) return `set np 需要 on|off（当前收到 "${val}"）`;
      engine.npEnabled = b;
      engine.notifyPolicyChanged(`接收端 NP CNP 生成开关 = ${b}`);
      return `已设置接收端 NP 使能 = ${b}${!b ? '（模拟 roce_np disabled：交换机仍标 CE 但 np_cnp_sent 停止增长 → 可观察故障 3a）' : ''}`;
    }
    case 'iommu': {
      if (!['off', 'pt', 'translated'].includes(vLow)) return `set iommu 只支持 off | pt | translated（收到 "${val}"）`;
      p.iommuMode = vLow as typeof p.iommuMode;
      engine.notifyPolicyChanged(`IOMMU 模式 = ${p.iommuMode}`);
      return `已设置 IOMMU 模式 iommuMode = ${p.iommuMode}${p.iommuMode === 'translated' ? '（非 1:1 翻译，当前 ATS=' + p.atsEnabled + '：裸金属下 P2P 可能被禁用回退主机 DRAM staging；ATS 开启可缓解翻译开销）' : '（1:1 直通或关闭，裸金属 CUDA P2P 推荐配置）'}`;
    }
    case 'routing': {
      const alias: Record<string, string> = { 'e-ecmp': 'eecmp', 'ar': 'adaptive', 'spraying': 'spray' };
      const mode = alias[vLow] || vLow;
      if (!['ecmp', 'eecmp', 'adaptive', 'spray'].includes(mode)) return `set routing 支持 ecmp | eecmp | adaptive | spray（收到 "${val}"）`;
      p.routing = mode as typeof p.routing;
      engine.notifyPolicyChanged(`路由模式 routing = ${mode}（新建立的流/QP 生效）`);
      return `已设置 routing = ${mode}${mode === 'spray' ? '（警告：逐包喷洒若不配合 SuperNIC DDP（superNicReorder=on）或 UET RUD，RoCE RC 将因乱序触发 Go-Back-N 重传崩塌！）' : mode === 'eecmp' ? '（增强哈希使用 BTH DestQP 熵；建议配合 `set qp 4` 或更高增加多路径熵）' : ''}。提示：已建立的旧流保持原路径（QP 已绑定 AV），运行新的压测/验收即可看到新路由效果。`;
    }
    case 'qp': {
      const n = Math.floor(numVal());
      if (!Number.isFinite(n) || n < 1 || n > 32) return `set qp 参数须为 1..32 的整数（收到 "${val}"）`;
      p.qpPerConn = n;
      engine.notifyPolicyChanged(`qpPerConn = ${n}`);
      return `已设置 qpPerConn = ${n}（等效 NCCL_IB_QPS_PER_CONNECTION=${n}；NCCL 默认为 1）。新建的压测/验收流将按 QP 数生成子流分摊多路径。`;
    }
    case 'fabric': {
      if (!['ib', 'rocev2', 'rocev1', 'uet'].includes(vLow)) return `set fabric 支持 ib | rocev2 | rocev1 | uet（收到 "${val}"）`;
      p.fabric = vLow as FabricKind;
      if (p.fabric === 'ib') p.smEnabled = true;
      else p.smEnabled = false;
      engine.notifyPolicyChanged(`协议制式 policy.fabric = ${p.fabric}`);
      const ibPhys = t.links.filter((l) => l.medium === 'ib').length;
      const ethPhys = t.links.filter((l) => l.medium === 'eth').length;
      const mismatch = (p.fabric === 'ib' && ethPhys > ibPhys) || (p.fabric !== 'ib' && ibPhys > ethPhys);
      return [
        `已设置协议制式 policy.fabric = ${p.fabric}（smEnabled=${p.smEnabled}）。`,
        mismatch
          ? `⚠ 严重警告：物理线缆介质与制式不匹配！当前物理网络链路中 IB medium 有 ${ibPhys} 条、以太网 eth medium 有 ${ethPhys} 条。IB 包不能跑在以太网线缆上，RoCE 包也不能跑在 IB 交换机/光纤上——本仿真不会篡改物理 medium 假装正常！请用拓扑搭建面板 / applyFabric 生成对应介质的交换机与链路后再发流。`
          : '物理链路介质检查：与当前制式匹配（或拓扑尚无外部网络链路，跨机发流前请先搭建对应介质骨干）。',
      ].join('\n');
    }
    case 'kmin': case 'kmax': case 'xoff': case 'xon': {
      const n = numVal();
      if (!Number.isFinite(n) || n < 0) return `set ${key} 需要非负数值（MB，支持小数如 0.05 表示 50KB）`;
      if (key === 'kmin') p.kminMb = n;
      if (key === 'kmax') p.kmaxMb = n;
      if (key === 'xoff') p.xoffMb = n;
      if (key === 'xon') p.xonMb = n;
      engine.notifyPolicyChanged(`${key} = ${n} MB`);
      return `已设置 ${key} = ${n} MB。当前次序：Kmin(${p.kminMb}) < Kmax(${p.kmaxMb}) < XON(${p.xonMb}) < XOFF(${p.xoffMb})：${p.kminMb < p.kmaxMb && p.kmaxMb < p.xonMb && p.xonMb < p.xoffMb ? '✔ 健康次序（ECN 先于 PFC，滞回正常）' : '⚠ 次序异常！确保 Kmin < Kmax 且 Kmax < XON < XOFF（至少 Kmin < XOFF）以便 ECN/DCQCN 先于 PFC 动作'}。`;
    }
    case 'pmax': {
      const n = numVal();
      if (!Number.isFinite(n) || n < 0 || n > 1) return 'set pmax 需要 0..1 之间的小数（例如 0.01 表示 1%，0.2 表示 20%）';
      p.pmax = n;
      engine.notifyPolicyChanged(`ECN Pmax = ${n}`);
      return `已设置 ECN 最大标记概率 Pmax = ${n}（${(n * 100).toFixed(1)}%）。论文 2015 参考 Pmax=1%（0.01）。`;
    }
    case 'galpha': {
      const n = numVal();
      if (!Number.isFinite(n) || n <= 0 || n > 1) return 'set galpha 需要 (0,1] 的小数（论文部署值 g=1/256≈0.0039）';
      p.gAlpha = n;
      engine.notifyPolicyChanged(`DCQCN gAlpha = ${n}`);
      return `已设置 DCQCN α 平滑增益 gAlpha = ${n}`;
    }
    case 'cnp-interval': {
      const n = numVal();
      if (!Number.isFinite(n) || n < 1) return 'set cnp-interval 需要正数微秒值（论文 N=50µs，现代 NIC 常配 4µs）';
      p.cnpIntervalUs = n;
      engine.notifyPolicyChanged(`CNP 最小间隔 = ${n} µs`);
      return `已设置 NP CNP 最小生成间隔 min_time_between_cnps = ${n} µs`;
    }
    case 'dscp': case 'pfc-prio': case 'cnp-prio': {
      const n = Math.floor(numVal());
      const maxN = key === 'dscp' ? 63 : 7;
      if (!Number.isFinite(n) || n < 0 || n > maxN) return `set ${key} 需要 0..${maxN} 的整数`;
      if (key === 'dscp') p.dscp = n;
      if (key === 'pfc-prio') p.pfcPriority = n;
      if (key === 'cnp-prio') p.cnpPriority = n;
      engine.notifyPolicyChanged(`${key} = ${n}`);
      return `已设置 ${key} = ${n}` + (key === 'cnp-prio' && n === p.pfcPriority ? '（⚠ 警告：CNP 优先级与 PFC 数据优先级相同，CNP 将被数据长队/PFC PAUSE 堵塞！）' : '');
    }
    case 'cqmode': {
      const mode = vLow;
      if (!['manual', 'poll', 'event'].includes(mode)) return 'set cqmode 支持 manual | poll | event（可加第三参数 a / b / both 指定端，默认 both）';
      const sideArg = (tokens[3] || 'both').toLowerCase();
      const side: 'a' | 'b' | 'both' = sideArg === 'a' ? 'a' : sideArg === 'b' ? 'b' : 'both';
      engine.setVerbsCqMode(side, mode as 'manual' | 'poll' | 'event');
      return `已设置 Verbs CQ 消费模式（${side}）为 ${mode}` + (mode === 'manual' ? '：现在不会自动 poll！持续发送且不手动 verbsPollCq（界面 Poll CQ 按钮）将很快触发 CQ Overrun → QP ERR。' : mode === 'event' ? '：已 arm ibv_req_notify_cq，事件触发后自动排空并重新 arm。' : '：自动忙轮询快速排空 CQ。');
    }
    case 'cqdepth': {
      const n = Math.floor(numVal());
      if (!Number.isFinite(n) || n < 2 || n > 1024) return 'set cqdepth 需要 2..1024 的整数（CQE 环最小条目数）';
      const sideArg = (tokens[3] || 'both').toLowerCase();
      const targets = sideArg === 'a' ? [engine.getVerbsState().a] : sideArg === 'b' ? [engine.getVerbsState().b] : [engine.getVerbsState().a, engine.getVerbsState().b];
      for (const ep of targets) ep.cqDepth = n;
      return `已设置 CQ 深度 cqe = ${n}（${sideArg}）。提示：若 CQ 深度 < SQ 未完成 WR 数且不 poll，极易 CQ Overrun！`;
    }
    case 'rnr': case 'retry': case 'timeout': {
      const n = Math.floor(numVal());
      if (!Number.isFinite(n) || n < 0 || n > 31) return `set ${key} 需要非负整数（retry/rnr 0..7，timeout 0..31）`;
      const sideArg = (tokens[3] || 'a').toLowerCase();
      const side: 'a' | 'b' = sideArg === 'b' ? 'b' : 'a';
      if (key === 'rnr') engine.setVerbsRetryParams(side, { rnrRetry: n });
      if (key === 'retry') engine.setVerbsRetryParams(side, { retryCnt: n });
      if (key === 'timeout') engine.setVerbsRetryParams(side, { timeoutExp: n });
      return `已设置 ${side.toUpperCase()} QP ${key} = ${n}（将在 ibv_modify_qp 到 RTS 时随 QP 属性生效）`;
    }
    default:
      return `未知的 set 参数 "${tokens[1]}"。支持：pfc, ecn, cc, ib-cca, gdr, pxn, nvls, sharp, acs, incast, cnp-blocked, reorder, np, iommu, routing, qp, fabric, kmin, kmax, pmax, xoff, xon, galpha, cnp-interval, dscp, pfc-prio, cnp-prio, cqmode, cqdepth, rnr, retry, timeout。`;
  }
}

function buildNcclEnv(engine: SimEngine): string {
  const t = engine.topology;
  const p = t.policy;
  const isIb = p.fabric === 'ib';
  const hasEthNic = t.devices.some((d) => d.kind === 'nic');
  const gidIdxNote = isIb ? '0（IB 原生不使用 RoCE GID index）' : '1（RoCEv2 IPv4-mapped GID；以 show gid / ibv_devinfo -v 中 GID type 为 RoCE v2 的索引为准）';
  const arDefault = isIb ? '1（IB 默认开启 AR，由 NCCL_IB_ADAPTIVE_ROUTING 控制）' : (p.routing === 'adaptive' || p.routing === 'spray' ? '1（RoCE 默认 0，但当前 routing=' + p.routing + ' 启用 AR/多路径）' : '0（RoCE 默认 0）');
  const rows: string[][] = [
    ['NCCL_IB_GID_INDEX', gidIdxNote, 'RoCEv2 选 GID type=RoCE v2 的索引（IPv4-mapped 常为 1；选成 RoCE v1 index 0 会跨不了子网！）'],
    ['NCCL_IB_QPS_PER_CONNECTION', String(p.qpPerConn), 'NCCL 默认 1；多 QP 增加 BTH DestQP 熵（需交换机支持 E-ECMP 哈希 DestQP）'],
    ['NCCL_IB_SPLIT_DATA_ON_QPS', '0（NCCL 2.20+ 默认）', '0：按消息/请求粒度分摊到各 QP；1：把单条消息切块拆到多 QP'],
    ['NCCL_IB_ADAPTIVE_ROUTING', arDefault, 'IB 下控制 AR 使用；RoCE 下默认 0（RoCE 靠 E-ECMP/流级别或厂商 AR 方案）'],
    ['NCCL_IB_AR_THRESHOLD', '8192（参考值，单位 B）', 'IB 自适应路由触发消息大小阈值（需与网卡/固件 OOO 阈值配合）'],
    ['NCCL_PXN_DISABLE', p.pxn ? '0（PXN 开启）' : '1（PXN 禁用）', '默认 0；PXN 全称 PCI × NVLink（不是 Proxy Cross-NIC）'],
    ['NCCL_P2P_PXN_LEVEL', `${p.pxnLevel}（0禁/1跨Switch才用/2默认总是用）`, '2 总是使用 PXN 以最大化消息聚合；与网络用户缓冲注册有交互'],
    ['NCCL_NET_SHARED_COMMS', '1（默认开启共享通信连接）', '官方 env 警告：PXN 共享连接实现消息聚合的同时 can decrease entropy of network packets（降低 ECMP 熵）'],
    ['NCCL_NVLS_ENABLE', p.nvls ? '2（默认自动/支持则开启；当前 nvls=true）' : '0（关闭）', '1 强制、2 自动检测；硬件需 3 代+ NVSwitch（NVLink4/Hopper 起）'],
    ['NCCL_COLLNET_ENABLE', p.sharp ? '1（SHARP/CollNet 启用）' : '0（默认关闭）', 'IB SHARP 通过 CollNet 路径或 NCCL-SHARP 插件接入'],
    ['NCCL_P2P_DISABLE', '0（默认开启机内 P2P）', '设为 1 强制机内不用 P2P（排障对照用，性能大降）'],
    ['NCCL_IB_TIMEOUT', '18（NCCL 默认 18）', '4.096µs×2^18 ≈ 1.074 s（对比 Verbs Lab 实验台 timeoutExp=14 为 67.1 ms）'],
  ];
  void hasEthNic;
  return [
    `NCCL 环境变量当前等效映射（topology.policy · fabric=${p.fabric} · gpudirect=${p.gdr ? 'on' : 'off'}）：`,
    makeTable(['环境变量', '当前等效值', '来源与工程说明'], rows, 108),
    '参考文档：NVIDIA NCCL User Guide — Environment Variables（docs.nvidia.com/deeplearning/nccl/user-guide/docs/env.html）与 Usage / Buffer Registration / PXN 章节。此处展示的是引擎 policy 的等效教学映射（引擎不真的起进程环境变量）。',
  ].join('\n');
}

function buildNcclTopo(engine: SimEngine): string {
  const t = engine.topology;
  const p = t.policy;
  const gpus = t.devices.filter((d) => d.kind === 'gpu');
  const lines = [`NCCL 视角拓扑摘要（topoAwareRankMap=${p.topoAwareRankMap ? 'true' : 'false'} · PXN=${p.pxn ? `on (level ${p.pxnLevel})` : 'off'} · qpPerConn=${p.qpPerConn} · routing=${p.routing}）`];
  const nicAff = gpus.slice(0, 16).map((g) => {
    const nic = engine.resolveNicForDevice(g.id);
    if (!nic) return `${g.label}: 无本机 NIC！`;
    const r = findPath(t, g.id, nic.id, { purpose: 'verbs' });
    return `${g.label} → ${nic.label}（rail ${g.rail}/${nic.rail}，本地路径 ${r.ok ? r.kind + (r.p2pClass ? '/' + r.p2pClass : '') + '，' + (r.hostDramBytesFactor === 0 ? '零 DRAM 中转' : '含 DRAM 中转') : '不可达'}）`;
  });
  lines.push(nicAff.join('\n'));

  if (gpus.length >= 2) {
    const other = gpus[gpus.length - 1];
    const rNoPxn = findPath(t, gpus[0].id, other.id, { purpose: 'nccl' });
    const rPxn = findPath({ ...t, policy: { ...p, pxn: true, pxnLevel: 2 } } as Topology, gpus[0].id, other.id, { purpose: 'nccl' });
    lines.push('', `跨机样例路径 ${gpus[0].label} → ${other.label}：`);
    lines.push('  当前 PXN 策略路径：' + (rNoPxn.ok ? `${rNoPxn.kind} · ${rNoPxn.deviceIds.map((id) => devLabel(t, id)).join(' → ')}` : `不可达（${rNoPxn.error}）`));
    if (!p.pxn) lines.push('  若开启 PXN：' + (rPxn.ok ? `${rPxn.kind}${rPxn.intermediateGpuId ? `（经中间 GPU ${devLabel(t, rPxn.intermediateGpuId)}）` : ''} · ${rPxn.deviceIds.map((id) => devLabel(t, id)).join(' → ')}` : `不可达`));
  }
  lines.push('', '多通道 / 建环建议：');
  lines.push(`  · 单节点内 GPU 间优先 NVLink（NVL）通道；跨机 NCCL 每 rail 一条 channel/ring，跨轨进出用 PXN 借道同机目标轨 GPU/NIC 保证 Ring 闭环且少跳 Spine。`);
  lines.push(`  · 当前拓扑感知 Rank Map ${p.topoAwareRankMap ? '开启（优先同轨串联减少跨轨边界）' : '关闭（按 id 朴素建环，容易跨轨跨 Spine）'}；外部交换机数量：${t.devices.filter((d) => isExternalSwitch(d.kind)).length}。`);
  return lines.join('\n');
}

function buildTopoSummary(engine: SimEngine): string {
  const t = engine.topology;
  const cap = computeTopologyCapacity(t);
  const issues = validateTopology(t);
  const sm = engine.getSmStatus();
  const rows: string[][] = [
    ['拓扑名称 / ID', `${t.name} (${t.id})`],
    ['GPU / 主机数', `${cap.gpuCount} GPU / ${cap.hostCount} 主机`],
    ['NIC / 外部交换机数', `${cap.nicCount} NIC / ${cap.switchCount} 交换机`],
    ['链路总数 / Fabric 网络链路数', `${cap.linkCount} / ${cap.fabricLinkCount}`],
    ['最差叶交换机收敛比', `${cap.oversubscriptionWorst.toFixed(2)}:1（${cap.oversubscriptionLabel}）`],
    ['对分带宽估计（单向）', `${cap.bisectionEstimateGbps.toFixed(0)} Gb/s`],
    ['NVLink 域规模', cap.nvlinkDomains.join(', ') || '无 NVLink'],
    ['成本积分 costCredits', `${cap.costCredits}（error=${cap.issueCountError}, warn=${cap.issueCountWarn}）`],
    ['IB SM 状态', `${sm.running ? `扫描中 ${(sm.sweepProgress * 100).toFixed(0)}%` : sm.ready ? 'SUBNET UP' : '未就绪'} · LID 分配数=${sm.lidAssignments}`],
    ['未恢复健康链路数', `${t.links.filter((l) => l.status !== 'up' || l.health < 0.99 || (l.ber ?? 0) > 1e-6).length}`],
  ];
  const issLines = issues.slice(0, 12).map((i) => `  [${i.severity.toUpperCase()}] (${i.code}) ${i.message}`);
  return [
    makeTable(['容量/拓扑指标', '值'], rows, 94),
    '',
    `validateTopology 校验问题（共 ${issues.length} 条${issues.length > 12 ? '，显示前 12 条' : ''}）：`,
    issLines.length ? issLines.map((s) => wrapText(s, 90)).join('\n') : '  ✔ 未发现拓扑结构问题（所有校验项通过）。',
  ].join('\n');
}
