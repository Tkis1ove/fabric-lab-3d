import type {
  CollectiveAlgo, Device, DeviceMetric, FlowSummary, FlowVisualInfo, HeatmapMode, Link, LinkMetric,
  LinkMedium, NetworkPolicy, StatsSummary, Topology, VerbsLabState,
} from '../model';
import { createPreset, layoutTopology } from '../sim/topology';
import type { PracticeMasteryEntry } from '../model';
export type { PracticeMasteryEntry } from '../model';

/**
 * 「动手研习之路」（Learn by Doing）纯数据与纯判定模块。
 * 设计原则：
 *  - 从 1 个组件起步，一课只引入一个核心概念，每步教练文案短、动作明确；
 *  - 条件判定全部走真实仿真/选择状态（用户手动在面板做或点教练卡按钮做均算完成）；
 *  - 学完一课把知识心得写入对应百科图鉴的「已实践掌握」记录，百科原文成为选读。
 */

export type LessonCondition =
  | { kind: 'deviceSelected'; target: string }
  | { kind: 'deviceKindSelected'; deviceKind: Device['kind'] }
  | { kind: 'explodeOpen' }
  | { kind: 'explodePartNameIncludes'; text: string }
  | { kind: 'linkBetween'; a: string; b: string; medium?: LinkMedium }
  | { kind: 'targetLinksCount'; target: string; count: number }
  | { kind: 'linkSelectedMedium'; medium: LinkMedium }
  | { kind: 'policyFlag'; key: keyof NetworkPolicy | string; equals: boolean }
  | { kind: 'simPaused'; paused: boolean }
  | { kind: 'flowActiveBetween'; a: string; b: string }
  | { kind: 'flowPathVisitsTarget'; target: string }
  | { kind: 'anyPfcOrQueue' }
  | { kind: 'nicLidsAssigned' }
  | { kind: 'selectedSwitchLftReady' }
  | { kind: 'signalAtLeast'; signal: string; value: number }
  | { kind: 'soloFlowActive' }
  | { kind: 'followCameraOn' }
  | { kind: 'packetSelected' }
  | { kind: 'cliContains'; substring: string }
  | { kind: 'verbsOob' }
  | { kind: 'verbsBothRts' }
  | { kind: 'verbsRecvPosted' }
  | { kind: 'verbsCleanWriteImm' }
  | { kind: 'collectiveAlgo'; algo: CollectiveAlgo };

export type LessonAction =
  | { type: 'selectTarget'; target: string }
  | { type: 'openExplodeOnTarget'; target: string }
  | { type: 'selectPartKeyword'; target: string; keyword: string }
  | { type: 'connectTargets'; a: string; b: string; medium?: LinkMedium }
  | { type: 'connectNicsToSwitch'; switchTarget: string; nicTargets: string[] }
  | { type: 'startP2pBetween'; src: string; dst: string }
  | { type: 'setPolicy'; patch: Partial<NetworkPolicy>; restartFlowBetween?: [string, string] }
  | { type: 'setSimPaused'; paused: boolean }
  | { type: 'runSmSweep' }
  | { type: 'inspectLinkBetween'; a: string; b: string }
  | { type: 'inspectTargetSwitch'; target: string }
  | { type: 'runCli'; command: string }
  | { type: 'soloFirstFlow' }
  | { type: 'enableFollowCamera' }
  | { type: 'captureFlowPacket' }
  | { type: 'startIncastDemo' }
  | { type: 'verbsOob' }
  | { type: 'verbsBringBothRts' }
  | { type: 'verbsPostRecv' }
  | { type: 'verbsWriteImm' }
  | { type: 'startCollective'; algo?: CollectiveAlgo }
  | { type: 'setCollectiveAlgo'; algo: CollectiveAlgo };

export interface LessonStep {
  title: string;
  coach: string;
  condition: LessonCondition;
  focus?: string[];
  action?: LessonAction;
  actionLabel?: string;
  secondary?: { label: string; action: LessonAction };
}

export interface LessonDefinition {
  id: string;
  index: number;
  group: '机内核心组件' | '跨机网络硬件' | '协议与拥塞控制';
  title: string;
  componentTag: string;
  tagline: string;
  encyclopediaIds: string[];
  knowledgeGained: string[];
  policyDefaults?: Partial<NetworkPolicy>;
  needsSmDown?: boolean;
  setupVerbsEndpoints?: boolean;
  initialRightTab?: 'inspect' | 'protocol' | 'verbs';
  steps: LessonStep[];
}

export interface LessonRuntimeState {
  active: boolean;
  lessonId: string | null;
  stepIndex: number;
  completedLesson: boolean;
  completedLessons: string[];
}

export const LESSON_DONE_STORAGE_KEY = 'fabric-lab-lessons-done-v1';
export const PRACTICE_MASTERY_STORAGE_KEY = 'fabric-lab-practice-mastery-v1';

export function getLessonById(id: string | null | undefined): LessonDefinition | undefined {
  if (!id) return undefined;
  return LESSONS.find((l) => l.id === id);
}

export function getNextLessonId(currentId: string): string | null {
  const idx = LESSONS.findIndex((l) => l.id === currentId);
  return idx >= 0 && idx + 1 < LESSONS.length ? LESSONS[idx + 1].id : null;
}

/* ===================== Pure condition evaluation ===================== */

export interface LessonEvalContext {
  targets: Record<string, string>;
  devices: Device[];
  links: Link[];
  policy: NetworkPolicy;
  deviceMetrics: Record<string, DeviceMetric>;
  linkMetrics: Record<string, LinkMetric>;
  selection: { deviceId: string | null; linkId: string | null; packetId: number | null };
  explode: { open: boolean; partKey: string | null; deviceId: string | null };
  selectedExplodePartName: string;
  simPaused: boolean;
  stats: StatsSummary;
  flows: FlowSummary[];
  flowVisuals: FlowVisualInfo[];
  flags: Record<string, number>;
  verbs: VerbsLabState;
  cliHistory: string[];
  signals: Record<string, number>;
}

export function evaluateLessonCondition(cond: LessonCondition, ctx: LessonEvalContext): boolean {
  const tid = (k: string): string | undefined => ctx.targets[k] ?? (ctx.devices.some((d) => d.id === k) ? k : undefined);
  switch (cond.kind) {
    case 'deviceSelected': {
      const id = tid(cond.target);
      return Boolean(id && ctx.selection.deviceId === id);
    }
    case 'deviceKindSelected': {
      if (!ctx.selection.deviceId) return false;
      return ctx.devices.some((d) => d.id === ctx.selection.deviceId && d.kind === cond.deviceKind);
    }
    case 'explodeOpen':
      return Boolean(ctx.explode.open);
    case 'explodePartNameIncludes':
      return Boolean(ctx.explode.partKey && ctx.selectedExplodePartName.includes(cond.text));
    case 'linkBetween': {
      const a = tid(cond.a), b = tid(cond.b);
      if (!a || !b) return false;
      return ctx.links.some((l) =>
        ((l.a === a && l.b === b) || (l.a === b && l.b === a)) && (!cond.medium || l.medium === cond.medium));
    }
    case 'targetLinksCount': {
      const id = tid(cond.target);
      if (!id) return false;
      return ctx.links.filter((l) => l.a === id || l.b === id).length >= cond.count;
    }
    case 'linkSelectedMedium': {
      if (!ctx.selection.linkId) return false;
      return ctx.links.some((l) => l.id === ctx.selection.linkId && l.medium === cond.medium);
    }
    case 'policyFlag':
      return Boolean(ctx.policy[cond.key as keyof NetworkPolicy]) === cond.equals;
    case 'simPaused':
      return ctx.simPaused === cond.paused;
    case 'flowActiveBetween': {
      const a = tid(cond.a), b = tid(cond.b);
      if (!a || !b) return false;
      const matchIds = new Set(ctx.flows.filter((f) => f.status === 'active' && ((f.srcId === a && f.dstId === b) || (f.srcId === b && f.dstId === a))).map((f) => f.id));
      return ctx.flowVisuals.some((fv) => matchIds.has(fv.id));
    }
    case 'flowPathVisitsTarget': {
      const id = tid(cond.target);
      if (!id) return false;
      const touchingLinks = new Set(ctx.links.filter((l) => l.a === id || l.b === id).map((l) => l.id));
      return ctx.flowVisuals.some((fv) => fv.pathLinkIds.some((lid) => touchingLinks.has(lid)));
    }
    case 'anyPfcOrQueue':
      return Object.values(ctx.linkMetrics).some((m) => m.abPaused || m.baPaused || m.abQueueMb > 0.3 || m.baQueueMb > 0.3) || ctx.stats.pfcPausePerSimSec > 0;
    case 'nicLidsAssigned': {
      const nics = ctx.devices.filter((d) => d.kind === 'nic');
      return nics.length > 0 && nics.every((n) => n.lid > 0 && n.lid !== 0xffff);
    }
    case 'selectedSwitchLftReady': {
      if (!ctx.selection.deviceId) return false;
      const d = ctx.devices.find((x) => x.id === ctx.selection.deviceId);
      if (!d || (d.kind !== 'ibLeaf' && d.kind !== 'ibSpine' && d.kind !== 'ethLeaf' && d.kind !== 'ethSpine')) return false;
      const m = ctx.deviceMetrics[d.id];
      return Boolean(m?.lftReady) || d.kind === 'ethLeaf' || d.kind === 'ethSpine';
    }
    case 'signalAtLeast':
      return (ctx.signals[cond.signal] ?? 0) >= cond.value;
    case 'soloFlowActive':
      return Boolean(ctx.flags.__soloFlow || ctx.signals.__soloFlow);
    case 'followCameraOn':
      return (ctx.signals.__followCamera ?? 0) === 1;
    case 'packetSelected':
      return ctx.selection.packetId !== null;
    case 'cliContains':
      return ctx.cliHistory.some((c) => c.toLowerCase().includes(cond.substring.toLowerCase()));
    case 'verbsOob':
      return ctx.verbs.oobExchanged;
    case 'verbsBothRts':
      return ctx.verbs.a.state === 'RTS' && ctx.verbs.b.state === 'RTS';
    case 'verbsRecvPosted':
      return ctx.verbs.b.recvWqes > 0;
    case 'verbsCleanWriteImm':
      return ctx.verbs.counters.cleanWriteImmCompleted > 0 || (ctx.flags.verbsCleanWriteImm ?? 0) === 1;
    case 'collectiveAlgo':
      return ctx.policy.collectiveAlgo === cond.algo;
    default:
      return false;
  }
}

/* ===================== Minimal topology builders per lesson ===================== */

interface LinkSpec {
  a: string;
  b: string;
  medium: LinkMedium;
  speedGbps?: number;
  layer?: Link['layer'];
  tier?: number;
}

function subsetTopology(
  presetId: string,
  presetParams: Record<string, unknown>,
  keepDevice: (d: Device) => boolean,
  keepHosts: ((hId: string) => boolean) | null,
  linkSpecs: LinkSpec[],
  name: string,
): { topology: Topology; targets: Record<string, string> } {
  const base = createPreset(presetId, presetParams as never);
  const devices = base.devices.filter(keepDevice).map((d) => ({ ...d }));
  const hostIds = new Set(devices.map((d) => d.hostId).filter((x): x is string => x !== null));
  const hosts = base.hosts
    .filter((h) => hostIds.has(h.id) && (!keepHosts || keepHosts(h.id)))
    .map((h) => ({ ...h, pos: { ...h.pos } }));
  const policy = { ...base.policy };

  const tmplByMedium = new Map<LinkMedium, Link>();
  for (const l of base.links) if (!tmplByMedium.has(l.medium)) tmplByMedium.set(l.medium, l);
  const fallback = base.links[0] ?? null;

  const links: Link[] = linkSpecs.map((spec, i) => {
    const tmpl = tmplByMedium.get(spec.medium) ?? fallback;
    const internal = spec.medium === 'pcie' || spec.medium === 'nvlink' || spec.medium === 'smp';
    const speed = spec.speedGbps ?? (spec.medium === 'pcie' ? 512 : spec.medium === 'nvlink' ? 800 : 400);
    return {
      id: `lab-lnk-${i}`,
      a: spec.a,
      b: spec.b,
      medium: spec.medium,
      speedGbps: speed,
      lanes: spec.medium === 'pcie' ? 16 : spec.medium === 'nvlink' ? 4 : 1,
      pcieGen: spec.medium === 'pcie' ? (tmpl?.pcieGen ?? 5) : undefined,
      nvlinkGen: spec.medium === 'nvlink' ? (tmpl?.nvlinkGen ?? 4) : undefined,
      mpsBytes: tmpl?.mpsBytes ?? 256,
      mtuBytes: spec.medium === 'ib' ? 4096 : spec.medium === 'eth' ? 9000 : (tmpl?.mtuBytes ?? 4096),
      status: 'up',
      health: 1,
      ber: 1e-12,
      priority: policy.pfcPriority ?? 3,
      vl: 0,
      layer: spec.layer ?? (internal ? 'internal' : 'fabric-down'),
      tier: spec.tier ?? 1,
      label: '',
    } as Link;
  });

  const topology: Topology = {
    id: `lesson-${name}`,
    name,
    hosts,
    devices,
    links,
    policy,
  };
  return { topology: layoutTopology(topology), targets: {} };
}

export function buildLessonTopology(lessonId: string): { topology: Topology; targets: Record<string, string> } {
  switch (lessonId) {
    case 'lab-01-gpu': {
      const base = createPreset('hgx-h100-single', {} as never);
      const gpu = base.devices.find((d) => d.kind === 'gpu')!;
      const r = subsetTopology('hgx-h100-single', {}, (d) => d.id === gpu.id, null, [], '第 1 课 · 认识一块 GPU');
      return { topology: r.topology, targets: { gpuA: gpu.id } };
    }
    case 'lab-02-pcie-link': {
      const base = createPreset('dual-socket-pcie', {} as never);
      const gpus = base.devices.filter((d) => d.kind === 'gpu').slice(0, 2);
      const keepIds = new Set(gpus.map((g) => g.id));
      const r = subsetTopology('dual-socket-pcie', {}, (d) => keepIds.has(d.id), null, [], '第 2 课 · 两根 GPU 之间的 PCIe 线');
      return { topology: r.topology, targets: { gpuA: gpus[0].id, gpuB: gpus[1].id } };
    }
    case 'lab-03-cpu-dram': {
      const base = createPreset('dual-socket-pcie', {} as never);
      const cpu = base.devices.find((d) => d.kind === 'cpu')!;
      const gpus = base.devices.filter((d) => d.kind === 'gpu').slice(0, 2);
      const keepIds = new Set([cpu.id, gpus[0].id, gpus[1].id]);
      const links: LinkSpec[] = gpus.map((g) => ({ a: cpu.id, b: g.id, medium: 'pcie', speedGbps: 512 }));
      const r = subsetTopology('dual-socket-pcie', {}, (d) => keepIds.has(d.id), null, links, '第 3 课 · CPU 与内存中转');
      return { topology: r.topology, targets: { gpuA: gpus[0].id, gpuB: gpus[1].id, cpuA: cpu.id } };
    }
    case 'lab-04-pcie-switch': {
      const base = createPreset('dual-socket-pcie', {} as never);
      const cpu = base.devices.find((d) => d.kind === 'cpu')!;
      const psw = base.devices.find((d) => d.kind === 'pcieSwitch')!;
      const gpus = base.devices.filter((d) => d.kind === 'gpu').slice(0, 2);
      const keepIds = new Set([cpu.id, psw.id, gpus[0].id, gpus[1].id]);
      const links: LinkSpec[] = [
        { a: cpu.id, b: psw.id, medium: 'pcie', speedGbps: 512 },
        { a: psw.id, b: gpus[0].id, medium: 'pcie', speedGbps: 512 },
        { a: psw.id, b: gpus[1].id, medium: 'pcie', speedGbps: 512 },
      ];
      const r = subsetTopology('dual-socket-pcie', {}, (d) => keepIds.has(d.id), null, links, '第 4 课 · PCIe Switch 扩展端口');
      return { topology: r.topology, targets: { gpuA: gpus[0].id, gpuB: gpus[1].id, cpuA: cpu.id, swPcie: psw.id } };
    }
    case 'lab-05-nic': {
      const base = createPreset('cluster-roce-clos', { nodeCount: 4, gpusPerNode: 2 } as never);
      const hosts = base.hosts.slice(0, 2).map((h) => h.id);
      const pickedGpus: Device[] = [];
      const pickedNics: Device[] = [];
      for (const hid of hosts) {
        pickedGpus.push(base.devices.find((d) => d.hostId === hid && d.kind === 'gpu')!);
        pickedNics.push(base.devices.find((d) => d.hostId === hid && d.kind === 'nic')!);
      }
      const keepIds = new Set([...pickedGpus.map((g) => g.id), ...pickedNics.map((n) => n.id)]);
      const links: LinkSpec[] = pickedGpus.map((g, i) => ({ a: g.id, b: pickedNics[i].id, medium: 'pcie', speedGbps: 512 }));
      const r = subsetTopology('cluster-roce-clos', { nodeCount: 4, gpusPerNode: 2 }, (d) => keepIds.has(d.id), (hid) => hosts.includes(hid), links, '第 5 课 · 网卡 NIC 是跨机翻译官');
      return { topology: r.topology, targets: { gpuA: pickedGpus[0].id, gpuB: pickedGpus[1].id, nicA: pickedNics[0].id, nicB: pickedNics[1].id } };
    }
    case 'lab-06-switch': {
      const base = createPreset('cluster-roce-clos', { nodeCount: 4, gpusPerNode: 2 } as never);
      const hosts = base.hosts.slice(0, 2).map((h) => h.id);
      const pickedGpus: Device[] = [];
      const pickedNics: Device[] = [];
      for (const hid of hosts) {
        pickedGpus.push(base.devices.find((d) => d.hostId === hid && d.kind === 'gpu')!);
        pickedNics.push(base.devices.find((d) => d.hostId === hid && d.kind === 'nic')!);
      }
      const leaf = base.devices.find((d) => d.kind === 'ethLeaf')!;
      const keepIds = new Set([...pickedGpus.map((g) => g.id), ...pickedNics.map((n) => n.id), leaf.id]);
      const links: LinkSpec[] = pickedGpus.map((g, i) => ({ a: g.id, b: pickedNics[i].id, medium: 'pcie', speedGbps: 512 }));
      const r = subsetTopology('cluster-roce-clos', { nodeCount: 4, gpusPerNode: 2 }, (d) => keepIds.has(d.id), (hid) => hosts.includes(hid), links, '第 6 课 · Leaf 接入交换机');
      return { topology: r.topology, targets: { gpuA: pickedGpus[0].id, gpuB: pickedGpus[1].id, nicA: pickedNics[0].id, nicB: pickedNics[1].id, leaf: leaf.id } };
    }
    case 'lab-07-ib-sm': {
      const base = createPreset('cluster-ib-clos', { nodeCount: 2, gpusPerNode: 1, nicsPerNode: 1 } as never);
      const hosts = base.hosts.slice(0, 2).map((h) => h.id);
      const pickedGpus = hosts.map((hid) => base.devices.find((d) => d.hostId === hid && d.kind === 'gpu')!);
      const pickedNics = hosts.map((hid) => base.devices.find((d) => d.hostId === hid && d.kind === 'nic')!);
      const leaf = base.devices.find((d) => d.kind === 'ibLeaf')!;
      const keepIds = new Set([...pickedGpus.map((g) => g.id), ...pickedNics.map((n) => n.id), leaf.id]);
      const links: LinkSpec[] = [
        ...pickedGpus.map((g, i) => ({ a: g.id, b: pickedNics[i].id, medium: 'pcie' as LinkMedium, speedGbps: 512 })),
        ...pickedNics.map((n) => ({ a: n.id, b: leaf.id, medium: 'ib' as LinkMedium, speedGbps: 400, layer: 'fabric-down' as Link['layer'], tier: 1 })),
      ];
      const r = subsetTopology('cluster-ib-clos', { nodeCount: 2, gpusPerNode: 1, nicsPerNode: 1 }, (d) => keepIds.has(d.id), (hid) => hosts.includes(hid), links, '第 7 课 · IB 的地址本 SM');
      for (const d of r.topology.devices) if (d.kind === 'nic' || d.kind === 'ibLeaf') d.lid = 0xffff;
      // Re-layout after lid edit via spread so positions stay from layoutTopology above
      const r2 = layoutTopology(r.topology);
      for (const d of r2.devices) if (d.kind === 'nic' || d.kind === 'ibLeaf') d.lid = 0xffff;
      return { topology: r2, targets: { gpuA: pickedGpus[0].id, gpuB: pickedGpus[1].id, nicA: pickedNics[0].id, nicB: pickedNics[1].id, leaf: leaf.id } };
    }
    case 'lab-08-ib-clos': {
      const r = subsetTopology('cluster-ib-clos', { nodeCount: 4, gpusPerNode: 1, nicsPerNode: 1 },
        () => true, null, [], '');
      const base = createPreset('cluster-ib-clos', { nodeCount: 4, gpusPerNode: 1, nicsPerNode: 1 } as never);
      // Preserve base links (subsetTopology with [] links drops them) — build with base links directly:
      const topo: Topology = {
        ...r.topology,
        links: base.links.filter((l) => r.topology.devices.some((d) => d.id === l.a) && r.topology.devices.some((d) => d.id === l.b)).map((l) => ({ ...l })),
      };
      const layouted = layoutTopology(topo);
      const gpus = layouted.devices.filter((d) => d.kind === 'gpu');
      return { topology: layouted, targets: { srcGpu: gpus[0].id, dstGpu: gpus[gpus.length - 1].id } };
    }
    case 'lab-09-congestion': {
      const base = createPreset('cluster-roce-clos', { nodeCount: 4, gpusPerNode: 1, nicsPerNode: 1 } as never);
      const topo = layoutTopology({
        ...base,
        id: 'lesson-congestion',
        name: '第 9 课 · 拥塞三剑客',
        devices: base.devices.map((d) => ({ ...d })),
        links: base.links.map((l) => ({ ...l })),
        policy: { ...base.policy, pfcEnabled: true, ecnEnabled: false, ccEnabled: false, xoffMb: 1, xonMb: 0.5, backgroundLoad: 0 },
      });
      const gpus = topo.devices.filter((d) => d.kind === 'gpu');
      const targets: Record<string, string> = { dstGpu: gpus[0].id };
      for (let i = 1; i < gpus.length && i <= 3; i++) targets[`srcGpu${i}`] = gpus[i].id;
      return { topology: topo, targets };
    }
    case 'lab-10-verbs-qp': {
      const r = subsetTopology('cluster-ib-clos', { nodeCount: 2, gpusPerNode: 1, nicsPerNode: 1 }, () => true, null, [], '');
      const base = createPreset('cluster-ib-clos', { nodeCount: 2, gpusPerNode: 1, nicsPerNode: 1 } as never);
      const keepIds = new Set(r.topology.devices.map((d) => d.id));
      const topo: Topology = {
        ...r.topology,
        links: base.links.filter((l) => keepIds.has(l.a) && keepIds.has(l.b)).map((l) => ({ ...l })),
      };
      const layouted = layoutTopology(topo);
      const nics = layouted.devices.filter((d) => d.kind === 'nic');
      return { topology: layouted, targets: { nicA: nics[0].id, nicB: nics[1]?.id ?? nics[0].id } };
    }
    case 'lab-11-collective': {
      const r = subsetTopology('hgx-h100-single', {}, () => true, null, [], '');
      const base = createPreset('hgx-h100-single', {} as never);
      const topo = layoutTopology({ ...r.topology, name: '第 11 课 · NCCL Ring vs NVLS', links: base.links.map((l) => ({ ...l })), policy: { ...r.topology.policy, collectiveAlgo: 'ring', nvls: false, sharp: false } });
      return { topology: topo, targets: {} };
    }
    default:
      throw new Error(`Unknown lesson id: ${lessonId}`);
  }
}

/* ===================== Curriculum (11 progressive hands-on lessons) ===================== */

export const LESSONS: LessonDefinition[] = [
  {
    id: 'lab-01-gpu',
    index: 1,
    group: '机内核心组件',
    title: '认识 GPU：算力核心与显存',
    componentTag: 'GPU 本体',
    tagline: '画面里只有 1 块 GPU：点它、拆开它、找到存数据的 HBM。',
    encyclopediaIds: ['hw-gpu'],
    knowledgeGained: [
      'GPU 里负责算矩阵的是计算核心 Die（里面有大量 SM / Tensor Core），负责存模型权重与中间结果的是 HBM 显存。',
      '算得快还得喂得快：HBM 带宽决定了数据进出显存的速度上限，算子性能常受显存带宽限制。',
      'GPU 要和其他芯片交换数据，必须走卡上的对外接口（PCIe 或 NVLink）——下一课我们就接上第一根线。',
    ],
    steps: [
      {
        title: '点一下这块 GPU',
        coach: '先只看这一件硬件：GPU。上方金色小菱形标着的就是它——点一下它（或点下方按钮），看看右侧它的名片。',
        condition: { kind: 'deviceSelected', target: 'gpuA' },
        focus: ['gpuA'],
        action: { type: 'selectTarget', target: 'gpuA' },
        actionLabel: '帮我选中这块 GPU',
      },
      {
        title: '把 GPU 拆开看内部',
        coach: '一块 GPU 不只是一块黑盒子。点下方「拆开看看」或按键盘 X，把它分成几层物理结构看看。',
        condition: { kind: 'explodeOpen' },
        focus: ['gpuA'],
        action: { type: 'openExplodeOnTarget', target: 'gpuA' },
        actionLabel: '拆开看看内部结构',
      },
      {
        title: '找到存数据的 HBM 显存',
        coach: '在右侧分层列表里找到名字带 HBM 的那一层点开（或点下方按钮）：模型和中间结果就放在这里。',
        condition: { kind: 'explodePartNameIncludes', text: 'HBM' },
        action: { type: 'selectPartKeyword', target: 'gpuA', keyword: 'HBM' },
        actionLabel: '选中 HBM 显存层',
      },
    ],
  },
  {
    id: 'lab-02-pcie-link',
    index: 2,
    group: '机内核心组件',
    title: '第一根线：PCIe 点对点连接',
    componentTag: 'PCIe 线缆 / 链路',
    tagline: '两块 GPU 用一条 PCIe 线连起来，发数据看圆点流向。',
    encyclopediaIds: ['hw-cables', 'pcie-arch'],
    policyDefaults: { fabric: 'rocev2', acsRedirect: false, iommuMode: 'pt', gdr: true },
    knowledgeGained: [
      '两台 GPU 要通信，物理上必须先有一条通路；同机箱内最直接的通路就是 PCIe 链路。',
      '流线上发光圆点的移动方向就是数据流向；圆点停顿或变色说明链路上有拥塞或暂停。',
      'PCIe 链路标称速率由代数（Gen4/Gen5/Gen6）与通道宽度（x8/x16）决定，带宽不够时吞吐会卡住。',
    ],
    steps: [
      {
        title: '连一根 PCIe 线',
        coach: '现在有 GPU A 和 GPU B 两块卡。把它们用一条 PCIe 线连起来：可以点下方按钮，也可以在「搭建」页切连线模式亲手点两下。',
        condition: { kind: 'linkBetween', a: 'gpuA', b: 'gpuB', medium: 'pcie' },
        focus: ['gpuA', 'gpuB'],
        action: { type: 'connectTargets', a: 'gpuA', b: 'gpuB', medium: 'pcie' },
        actionLabel: '连接 GPU A ↔ GPU B',
      },
      {
        title: '发数据看圆点流向',
        coach: '线接好了！发一条数据流，盯着线上的发光圆点——圆点从哪边走向哪边，数据就是从哪流向哪。',
        condition: { kind: 'flowActiveBetween', a: 'gpuA', b: 'gpuB' },
        action: { type: 'startP2pBetween', src: 'gpuA', dst: 'gpuB' },
        actionLabel: '发送点对点数据流',
      },
      {
        title: '暂停时间凑近看',
        coach: '圆点跑得快看不清方向？按空格或点下方按钮把仿真暂停，所有圆点会冻在流线上等你观察（之后也可以再按空格恢复）。',
        condition: { kind: 'simPaused', paused: true },
        action: { type: 'setSimPaused', paused: true },
        actionLabel: '暂停仿真看圆点',
      },
    ],
  },
  {
    id: 'lab-03-cpu-dram',
    index: 3,
    group: '机内核心组件',
    title: 'CPU 与内存：为什么数据绕远路',
    componentTag: 'CPU · Root Complex · DRAM',
    tagline: '同样两块 GPU，为什么有时直连、有时拐进 CPU 主内存？亲手关掉 ACS 对比。',
    encyclopediaIds: ['hw-cpu', 'pcie-perf'],
    policyDefaults: { fabric: 'rocev2', acsRedirect: true, iommuMode: 'translated', gdr: false },
    knowledgeGained: [
      'CPU 不只跑操作系统：它管理 PCIe 总线根（Root Complex / RC）并连接主机内存 DRAM。',
      '当 PCIe 请求被强制重定向（ACS Redirect）或需经 Root Complex 时，GPU 间数据会先搬进主机 DRAM 再搬出来（Host DRAM staging），多两次拷贝所以慢。',
      '关闭 ACS Redirect 并设置合适的 IOMMU 模式后，符合条件的同 PCIe 域 GPU 可以走 P2P 直连，不再落地主机内存。',
    ],
    steps: [
      {
        title: '认识 CPU 这个「总线管家」',
        coach: '画面中间多了一块 CPU 和它的内存插槽。它管着 PCIe 总线的根和主内存。先点一下 CPU 认识它。',
        condition: { kind: 'deviceSelected', target: 'cpuA' },
        focus: ['cpuA'],
        action: { type: 'selectTarget', target: 'cpuA' },
        actionLabel: '点选 CPU 看看',
      },
      {
        title: '发流看看是不是拐进了 CPU',
        coach: '当前开着 ACS 重定向且没开直连优化。发一条 GPU A → GPU B 的流，看左栏流卡片上的路径标签（Host DRAM staging 就是借了主机内存）。',
        condition: { kind: 'flowActiveBetween', a: 'gpuA', b: 'gpuB' },
        action: { type: 'startP2pBetween', src: 'gpuA', dst: 'gpuB' },
        actionLabel: '发一条机内 P2P 流',
      },
      {
        title: '关掉 ACS 换成 GPU 直连',
        coach: 'ACS 本意是虚拟化安全隔离，却会把 GPU 之间的包强行绕去 Root Complex。点下方关闭 ACS 并重新发流——看左栏标签和圆点路线变直连！',
        condition: { kind: 'policyFlag', key: 'acsRedirect', equals: false },
        action: { type: 'setPolicy', patch: { acsRedirect: false }, restartFlowBetween: ['gpuA', 'gpuB'] },
        actionLabel: '关闭 ACS 并重发直连流',
      },
    ],
  },
  {
    id: 'lab-04-pcie-switch',
    index: 4,
    group: '机内核心组件',
    title: 'PCIe Switch：机箱里的多口插座',
    componentTag: 'PCIe Switch 芯片',
    tagline: '认识把 1 个 PCIe 口扩成多个口的芯片，学会看 nvidia-smi topo 矩阵。',
    encyclopediaIds: ['hw-pcie-switch', 'pcie-perf'],
    policyDefaults: { fabric: 'rocev2', acsRedirect: false, iommuMode: 'pt', gdr: true },
    knowledgeGained: [
      'PCIe Switch 把一个上游端口扩展成多个下游端口，让一台服务器能插多张大带宽 PCIe 卡而不必全部直连 CPU。',
      '挂在同一个 Switch 下的两张卡通信最近（拓扑矩阵里叫 PIX），跨 CPU Socket 则变远（PHB / NODE / SYS）。',
      '运维常用 `nvidia-smi topo -m` 查看 GPU 间物理拓扑关系；矩阵行上的字母就是你们之间的物理距离代码。',
    ],
    steps: [
      {
        title: '找到 PCIe Switch 芯片',
        coach: '两块 GPU 现在都挂在同一颗「交换芯片」下面——它就是 PCIe Switch。点一下画面里标菱形的这颗芯片。',
        condition: { kind: 'deviceSelected', target: 'swPcie' },
        focus: ['swPcie'],
        action: { type: 'selectTarget', target: 'swPcie' },
        actionLabel: '选中 PCIe Switch',
      },
      {
        title: '跑一次拓扑矩阵命令',
        coach: '运维天天用这条命令看卡间距离。点下方执行 `nvidia-smi topo -m`（也可以自己按 ` 打开终端输入），看矩阵里的 NV# 或 PIX/PHB。',
        condition: { kind: 'cliContains', substring: 'topo' },
        action: { type: 'runCli', command: 'nvidia-smi topo -m' },
        actionLabel: '运行 nvidia-smi topo -m',
      },
      {
        title: '发一条穿过 Switch 的流',
        coach: '发一条 GPU A 到 GPU B 的流：圆点会走 GPU A → PCIe Switch → GPU B，不用麻烦 CPU。',
        condition: { kind: 'flowActiveBetween', a: 'gpuA', b: 'gpuB' },
        action: { type: 'startP2pBetween', src: 'gpuA', dst: 'gpuB' },
        actionLabel: '发送 GPU 间数据流',
      },
      {
        title: '选一条 PCIe 线看速率',
        coach: '点一条连接芯片的细线（或点下方按钮帮你选一条）：右侧会显示这条 PCIe 链路的速率，还能直接改速率看影响。',
        condition: { kind: 'linkSelectedMedium', medium: 'pcie' },
        action: { type: 'inspectLinkBetween', a: 'swPcie', b: 'gpuA' },
        actionLabel: '帮我选一条 PCIe 链路',
      },
    ],
  },
  {
    id: 'lab-05-nic',
    index: 5,
    group: '跨机网络硬件',
    title: '网卡 NIC / HCA：走出机箱的翻译官',
    componentTag: '网卡 NIC / HCA',
    tagline: '两块 NIC 一根网线背靠背，看懂「机内 PCIe 段 + 跨机网络段」。',
    encyclopediaIds: ['hw-nic', 'roce'],
    policyDefaults: { fabric: 'rocev2', gdr: true, pfcEnabled: true },
    setupVerbsEndpoints: true,
    knowledgeGained: [
      'GPU 只懂内存读写，不会直接往网线上发网络包；网卡（NIC/HCA）负责把数据打包成网络帧发出去、在另一端收下来。',
      '跨机通信圆点必然走两段路：机箱内部的 PCIe 段（GPU ↔ NIC）和机外的网络段（NIC ↔ 网络设备）。',
      'GPUDirect RDMA（GDR）开启且硬件拓扑允许时，数据从 GPU 显存直达网卡，不必在主机内存 DRAM 里中转。',
    ],
    steps: [
      {
        title: '认识网卡 NIC / HCA',
        coach: '左边机器是「GPU A + 网卡 A」，右边是「GPU B + 网卡 B」，各自在机内用 PCIe 连着，但两台机器之间还没接线。先点一下左边的网卡认识它。',
        condition: { kind: 'deviceSelected', target: 'nicA' },
        focus: ['nicA'],
        action: { type: 'selectTarget', target: 'nicA' },
        actionLabel: '选中左边的网卡',
      },
      {
        title: '给两张网卡拉一根网线',
        coach: '现在把两张网卡用一根网络线连起来（最简背靠背直连，Ethernet / RoCE 模式不需要 SM，插上就能通）。',
        condition: { kind: 'linkBetween', a: 'nicA', b: 'nicB', medium: 'eth' },
        focus: ['nicA', 'nicB'],
        action: { type: 'connectTargets', a: 'nicA', b: 'nicB', medium: 'eth' },
        actionLabel: '连接两张网卡',
      },
      {
        title: '发跨机流看「两段路」',
        coach: '从 GPU A 往远处的 GPU B 发 RDMA Write！看圆点先走机内 PCIe 到网卡，跨过网线，再经对方 PCIe 到达 GPU B。',
        condition: { kind: 'flowActiveBetween', a: 'gpuA', b: 'gpuB' },
        action: { type: 'startP2pBetween', src: 'gpuA', dst: 'gpuB' },
        actionLabel: '发送跨机 RDMA 流',
      },
      {
        title: '抓一个包看真实字节',
        coach: '圆点是抽象的数据块，真实网线上跑的是带一层层协议头的报文。点流线上的圆点（或下方按钮）抓一个真实包看看。',
        condition: { kind: 'packetSelected' },
        action: { type: 'captureFlowPacket' },
        actionLabel: '帮我抓一个真实数据包',
      },
    ],
  },
  {
    id: 'lab-06-switch',
    index: 6,
    group: '跨机网络硬件',
    title: '交换机：为什么大家不两两拉线',
    componentTag: 'Leaf 接入交换机',
    tagline: '两台机器各自拉一根线到 Leaf，交换机替你把包转到正确端口。',
    encyclopediaIds: ['hw-eth-leaf', 'topology'],
    knowledgeGained: [
      '两台设备只需各拉一根线到交换机即可互通，无需两两全互联；交换机替它们完成入端口到出端口的转发。',
      '接入交换机的线分两类：连接终端网卡的下行链路，和连接更上层交换机的上行链路。',
      'Leaf 是离服务器最近的接入层交换机，是数据中心网络拓扑的第一层。',
    ],
    policyDefaults: { fabric: 'rocev2', gdr: true, pfcEnabled: true },
    steps: [
      {
        title: '认识 Leaf 接入交换机',
        coach: '如果 100 台机器两两直连要拉近 5000 根线，显然不现实！有了交换机，每台机器只拉一根线给它，由它转发。点一下这台 Leaf 认识它。',
        condition: { kind: 'deviceSelected', target: 'leaf' },
        focus: ['leaf'],
        action: { type: 'selectTarget', target: 'leaf' },
        actionLabel: '选中 Leaf 交换机',
      },
      {
        title: '把两张 NIC 都插到 Leaf',
        coach: '自己动手：把左边网卡和右边网卡分别连到这台 Leaf 上（可用「搭建」连线模式手点，或点下方按钮一次接好）。',
        condition: { kind: 'targetLinksCount', target: 'leaf', count: 2 },
        focus: ['nicA', 'nicB', 'leaf'],
        action: { type: 'connectNicsToSwitch', switchTarget: 'leaf', nicTargets: ['nicA', 'nicB'] },
        actionLabel: '把两张 NIC 都接到 Leaf',
      },
      {
        title: '看圆点经交换机中转',
        coach: '发一条 GPU A 到 GPU B 的流：注意圆点走了一个「人」字形——先上连到 Leaf，再由 Leaf 下连到另一块网卡。交换机内部完成了转发。',
        condition: { kind: 'flowPathVisitsTarget', target: 'leaf' },
        action: { type: 'startP2pBetween', src: 'gpuA', dst: 'gpuB' },
        actionLabel: '发一条经过交换机的流',
      },
    ],
  },
  {
    id: 'lab-07-ib-sm',
    index: 7,
    group: '跨机网络硬件',
    title: 'IB 的地址本：SM、LID 与转发表',
    componentTag: 'Subnet Manager · LID/LFT',
    tagline: '亲眼看到「没门牌号发不出包」，再启动 SM 点亮全网地址。',
    encyclopediaIds: ['hw-sm', 'hw-ib-leaf', 'infiniband'],
    knowledgeGained: [
      'IB 端口上电后不会自动拥有门牌号：必须由 Subnet Manager（SM）分配 LID 才具备转发身份（未分配 LID 时标签显示「待SM」，不是硬件坏了）。',
      'LFT（线性转发表）是 IB 交换机的路由表：记录「去往某个 LID 的包应该从哪个物理端口转发出去」。',
      'SM 负责发现拓扑、分配 LID、计算并下发 LFT；物理连线与逻辑地址配置是两件事，都得具备才能通。',
    ],
    policyDefaults: { fabric: 'ib', smEnabled: true },
    needsSmDown: true,
    initialRightTab: 'inspect',
    steps: [
      {
        title: '看网卡上的「待SM」徽标',
        coach: '现在切到 InfiniBand（IB）网络，线已经接好但还没启动管理。看网卡上的琥珀色「待SM」——端口没坏，只是还没分配门牌号 LID。先点一块网卡看看。',
        condition: { kind: 'deviceKindSelected', deviceKind: 'nic' },
        focus: ['nicA', 'nicB'],
        action: { type: 'selectTarget', target: 'nicA' },
        actionLabel: '点选一块网卡看看',
      },
      {
        title: '直接发包看为什么被拦',
        coach: '试着直接发一次 RDMA：网卡会拒绝发包，因为端口没有 LID、交换机也没有转发表。点下方试一次看提示（也可以自己手动发）。',
        condition: { kind: 'signalAtLeast', signal: 'p2pBlockedBySm', value: 1 },
        action: { type: 'startP2pBetween', src: 'gpuA', dst: 'gpuB' },
        actionLabel: '试发一次 RDMA（看拦截原因）',
      },
      {
        title: '运行 SM 给全网发门牌号',
        coach: 'Subnet Manager（SM）就像小区物业：给每个端口分配唯一 LID，算出路由并下发给交换机。点下方启动（或按 U），看金色管理包跑遍全网，等几秒「待SM」消失！',
        condition: { kind: 'nicLidsAssigned' },
        action: { type: 'runSmSweep' },
        actionLabel: '运行 SM 分配 LID（约 3 秒）',
      },
      {
        title: '看交换机的转发表 LFT',
        coach: '最后一步：选中这台 Leaf 交换机，看右侧「转发表 / 路由表」。SM 下发好的 LFT 告诉交换机「去某个 LID 的包该从哪个口丢出去」。',
        condition: { kind: 'selectedSwitchLftReady' },
        action: { type: 'inspectTargetSwitch', target: 'leaf' },
        actionLabel: '选中 Leaf 查看 LFT 转发表',
      },
    ],
  },
  {
    id: 'lab-08-ib-clos',
    index: 8,
    group: '跨机网络硬件',
    title: 'Leaf 与 Spine：织成多机网络',
    componentTag: 'Spine 骨干交换机 · 单流聚焦',
    tagline: '4 台服务器组成最小 Leaf-Spine 网，用单流聚焦与跟随镜头追一条流。',
    encyclopediaIds: ['hw-ib-spine', 'topology'],
    knowledgeGained: [
      'Clos / Fat-tree 里 Leaf 接服务器、Spine 在多个 Leaf 之间做中转：跨 Leaf 流量会走 Leaf → Spine → Leaf 多跳路径。',
      '下行带宽与上行带宽之比叫收敛比（oversubscription）：1:1 不收敛最贵，高收敛省钱但跨组带宽会变紧。',
      '单流聚焦与跟随镜头能把一条流从几十条流里单独抽出来，看清它真实走过的每一跳。',
    ],
    policyDefaults: { fabric: 'ib', smEnabled: true, gdr: true },
    steps: [
      {
        title: '让 4 机子网 SM 就绪',
        coach: '这台小集群有 4 台服务器、Leaf 和 Spine 交换机（上层骨干交换机叫 Spine）。先确保 SM 给全网分好 LID（已帮你启动，也可再点一次）。',
        condition: { kind: 'nicLidsAssigned' },
        action: { type: 'runSmSweep' },
        actionLabel: '运行 SM 扫描',
      },
      {
        title: '发一条跨机 RDMA 流',
        coach: '从第 1 台机器的 GPU 往最后一台机器的 GPU 发一条 RDMA Write：跨 Leaf 的数据会经过 Spine 中转。看左栏路径标签！',
        condition: { kind: 'flowActiveBetween', a: 'srcGpu', b: 'dstGpu' },
        action: { type: 'startP2pBetween', src: 'srcGpu', dst: 'dstGpu' },
        actionLabel: '发送跨机 RDMA 流',
      },
      {
        title: '单流聚焦只看这一条',
        coach: '网络里可能不止一条流。开启「单流聚焦」，画面只画这一条流的彩色流线和它的圆点，右侧同步列出每一跳经过谁。',
        condition: { kind: 'soloFlowActive' },
        action: { type: 'soloFirstFlow' },
        actionLabel: '单流聚焦这条流',
      },
      {
        title: '跟随镜头跟圆点走一趟',
        coach: '开启「跟随粒子镜头」，镜头会跟着圆点流一起穿过 Leaf、Spine 到达目的端。感受完可以点击「下一课」。',
        condition: { kind: 'followCameraOn' },
        action: { type: 'enableFollowCamera' },
        actionLabel: '开启跟随粒子镜头',
      },
    ],
  },
  {
    id: 'lab-09-congestion',
    index: 9,
    group: '协议与拥塞控制',
    title: '拥塞三剑客：PFC、ECN、DCQCN',
    componentTag: 'PFC · ECN · DCQCN',
    tagline: '亲手制造多打一拥塞，看圆点堵车，再逐层打开三种机制对比。',
    encyclopediaIds: ['congestion', 'roce'],
    knowledgeGained: [
      '多打一（Incast）会让多条流同时挤向同一个端口，队列迅速上涨；PFC 按优先级发 PAUSE 强制上游暂停。',
      'PFC 能保底不丢包，但「一刀切拉闸」会殃及同优先级的无辜流量（队头阻塞、拥塞扩散）。',
      'ECN 在队列刚超过阈值时提前打拥塞标记（CE），DCQCN 根据反馈让发送端主动调速——「PFC 兜底 + ECN/DCQCN 提前调速」才是完整无损方案。',
    ],
    policyDefaults: { fabric: 'rocev2', pfcEnabled: true, ecnEnabled: false, ccEnabled: false, xoffMb: 1, xonMb: 0.5, cnpBlocked: false },
    steps: [
      {
        title: '制造多打一拥塞',
        coach: '让 3 个源同时往 1 个目的猛发数据（多打一 Incast）。看流线上的圆点：有的路段被 PFC 拉停变红——这就是「只开 PFC」时的队头阻塞。',
        condition: { kind: 'signalAtLeast', signal: 'pfcSeen', value: 1 },
        action: { type: 'startIncastDemo' },
        actionLabel: '制造多打一拥塞（3 流打 1 口）',
      },
      {
        title: '打开 ECN 提前亮黄灯',
        coach: 'PFC 是直接把整条优先级车道拉闸停住，容易误伤无关流量。ECN 像提前亮起的拥堵黄灯：队列刚变长就在包里打标记（CE 位）。把 ECN 打开。',
        condition: { kind: 'policyFlag', key: 'ecnEnabled', equals: true },
        action: { type: 'setPolicy', patch: { ecnEnabled: true } },
        actionLabel: '打开 ECN 显式拥塞标记',
      },
      {
        title: '打开 DCQCN 形成调速闭环',
        coach: '打了标记还要让发送端听劝：DCQCN 收到拥塞反馈（CNP）后自动降低发送速率。现在「PFC 保底不丢包 + ECN/DCQCN 提前调速」三件套齐了，观察圆点流恢复顺畅！',
        condition: { kind: 'policyFlag', key: 'ccEnabled', equals: true },
        action: { type: 'setPolicy', patch: { ccEnabled: true, cnpBlocked: false } },
        actionLabel: '打开 DCQCN 让发送端调速',
      },
    ],
  },
  {
    id: 'lab-10-verbs-qp',
    index: 10,
    group: '协议与拥塞控制',
    title: 'RDMA 的灵魂：QP 队列与 Doorbell',
    componentTag: 'RDMA QP · Verbs',
    tagline: '不用背状态机：点 4 下亲手完成一次 QP 建连与 RDMA Write+Imm。',
    encyclopediaIds: ['verbs', 'hw-nic'],
    knowledgeGained: [
      'QP（Queue Pair）是一对收发队列：发送队列 SQ 和接收队列 RQ，另外配一个装完成结果 CQE 的完成队列 CQ。',
      'QP 建连要经过 RESET → INIT → RTR → RTS 状态机，先交换对端地址/密钥（OOB 名片）才能推进到 RTR/RTS。',
      '纯 RDMA Write 不消耗接收端 Recv WQE，Send / Write+Imm 必须先投递 Recv WQE；WQE 交给网卡靠 Doorbell 敲门，完成结果从 CQ 里取（CQE）。',
    ],
    policyDefaults: { fabric: 'ib', smEnabled: true },
    setupVerbsEndpoints: true,
    initialRightTab: 'verbs',
    steps: [
      {
        title: '先让子网分配好 LID',
        coach: 'RDMA 跑在 IB 上要先有 LID 地址。点下方运行一次 SM（右侧已帮你切到 Verbs 实验台面板，可以一边看一边点）。',
        condition: { kind: 'nicLidsAssigned' },
        action: { type: 'runSmSweep' },
        actionLabel: '运行 SM 准备 LID 地址',
      },
      {
        title: '互换「名片」：OOB 带外交换',
        coach: '两台网卡要直接通信，得先互相告诉对方自己的 LID、QP 编号和内存密钥——这叫 OOB 交换名片。点一下完成交换。',
        condition: { kind: 'verbsOob' },
        action: { type: 'verbsOob' },
        actionLabel: '交换名片 (OOB)',
      },
      {
        title: '把两端 QP 推进到 RTS',
        coach: 'QP（Queue Pair）是一对收发队列，状态像打电话：RESET → INIT → RTR → RTS（Ready To Send，可以开聊）。点下方把两端一起推到位。',
        condition: { kind: 'verbsBothRts' },
        action: { type: 'verbsBringBothRts' },
        actionLabel: '推进两端 QP 到 RTS',
      },
      {
        title: '往接收队列投递 Recv WQE',
        coach: 'RDMA 的规矩：纯 Write 不消耗接收方队列，但 Send 或带 Immediate 的 Write 必须在接收端 RQ 里先放好 Recv 任务（WQE），否则报 RNR。先给 B 投递 Recv。',
        condition: { kind: 'verbsRecvPosted' },
        action: { type: 'verbsPostRecv' },
        actionLabel: '投递 B 的 Recv WQE',
      },
      {
        title: '发 RDMA Write+Imm 看 CQE',
        coach: '最后敲一下 Doorbell 发 RDMA Write+Imm！软件把任务（WQE）挂到队列，敲 Doorbell 通知网卡取货，完成后网卡把结果写进完成队列 CQ 产生 CQE。看两侧 CQE 计数跳变！',
        condition: { kind: 'verbsCleanWriteImm' },
        action: { type: 'verbsWriteImm' },
        actionLabel: '发送 RDMA Write + Imm',
      },
    ],
  },
  {
    id: 'lab-11-collective',
    index: 11,
    group: '协议与拥塞控制',
    title: '集合通信：Ring 与网内归约 NVLS',
    componentTag: 'NCCL · NVSwitch 在网计算',
    tagline: '在 8 卡 NVSwitch 整机上跑 AllReduce，对比环接力与交换机直接做加法。',
    encyclopediaIds: ['nvlink', 'hw-nvswitch', 'nccl'],
    knowledgeGained: [
      'AllReduce 是分布式训练里最核心的集合通信：把所有 GPU 的梯度求和后再把结果分发回每张卡。',
      'Ring 沿环把数据一段段接力转发，端点要跑多跳搬运；NVLS / SHARP 把加法直接放到 NVSwitch 或 IB 交换机里做（网内归约），减少线上重复流量与 GPU SM 开销。',
      '比较算法时要看多个口径：algbw / busbw 是按逻辑归一化算的等效带宽，wire 才是真正流过物理链路的字节量。',
    ],
    policyDefaults: { fabric: 'ib', collectiveAlgo: 'ring', nvls: false, sharp: false, gdr: true },
    steps: [
      {
        title: '先用传统 Ring 跑一次',
        coach: '训练里每张卡算完梯度，要把所有卡的梯度加起来再发回去（AllReduce）。先用经典 Ring 跑一次：数据沿环一张张卡接力传。',
        condition: { kind: 'signalAtLeast', signal: 'collectiveStarts', value: 1 },
        action: { type: 'startCollective', algo: 'ring' },
        actionLabel: '用 Ring 跑一次 AllReduce',
      },
      {
        title: '切到 NVLS 网内归约',
        coach: '看画面里那些发光的 NVSwitch 芯片——它们不只是转发，还能在芯片内部直接做加法！把集合通信算法切到 NVLS（NVLink SHARP）。',
        condition: { kind: 'collectiveAlgo', algo: 'nvls' },
        action: { type: 'setCollectiveAlgo', algo: 'nvls' },
        actionLabel: '切换算法到 NVLS',
      },
      {
        title: '再用 NVLS 跑一次对比',
        coach: '用 NVLS 再跑一次 AllReduce：看圆点先汇进 NVSwitch 聚合再分发，流量在交换机里就被合并了！恭喜摸到整套网络主线的最后一公里。',
        condition: { kind: 'signalAtLeast', signal: 'collectiveStarts', value: 2 },
        action: { type: 'startCollective', algo: 'nvls' },
        actionLabel: '用 NVLS 再跑一次 AllReduce',
      },
    ],
  },
];
