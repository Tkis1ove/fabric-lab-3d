/**
 * Cross-module implementation contracts.
 * Topology helpers, simulation engine, 3D scene and React controller all compile against this file.
 */
import type {
  AccessFlags, AppMode, BenchmarkRow, CollectiveAlgo, CqeRecord, DeviceKind, DeviceMetric,
  EventLogEntry, FabricKind, FlowSummary, HeroParticleTelemetry, InteractionMode, LayerVisibility, LinkMedium, LinkMetric,
  NetworkPolicy, PacketInspection, PcieBandwidthEstimate, PresetParams, QPState, QpSummary,
  Quality, RouteOptions, RouteResult, SceneUiState, SimRenderState, StatsSummary, SwitchForwardRow,
  TimeSample, Topology, TopologyCapacitySummary, TopologyIssue, TopologyPattern, UiSnapshot, VerbFaultKind,
  VerbOpcode, VerbsLabConfig, VerbsLabState,
} from './model';

export interface P2pStartOptions {
  srcId: string;
  dstId: string;
  opcode?: VerbOpcode;
  continuous?: boolean;
  mb?: number; // one-shot message size or per-iteration payload when continuous
  priority?: number;
  label?: string;
  durationRealSec?: number;
}

export interface CollectiveStartOptions {
  algo?: CollectiveAlgo;
  messageMb?: number;
  protocol?: 'LL' | 'LL128' | 'Simple';
  rankIds?: string[];
}

export interface FabricApplyOptions {
  oversubscription?: number; // downlink/uplink (1 = non-blocking, 2 = 2:1)
  speedGbps?: number;
  leafRadix?: number;
}

export interface NicPathOptions {
  gdr?: boolean;
  pxn?: boolean;
  forSend?: boolean;
}

export interface ValidationMetrics {
  goodputGBs: number;
  p2pGoodputGBs: number;
  gdrGoodputGBs: number;
  gdrPayloadShare: number; // 0..1 fraction of payload bytes taking direct GDR (no host DRAM bounce)
  hostStagingRatio: number; // host DRAM bounce bytes / payload bytes (0 = zero-copy, 2 = two host copies)
  pcieDirectFraction: number; // 0..1 fraction avoiding host DRAM staging
  jainFairness: number; // 0..1
  mmr: number; // max/mean link load >= 1
  victimFairSharePct: number; // 0..100 victim flows throughput / fair share
  pfcPausePerSimSec: number;
  cnpPerSimSec: number;
  maxQueueMb: number;
  retransPct: number;
  algbwGBs: number;
  busbwGBs: number;
  wireGBs: number;
  wireReductionRatio: number; // wire bytes ratio vs Ring baseline on same group (1 = no reduction, 0.5 = half)
  stepTimeMs: number;
  smOccupancyPct: number; // 0..100
  slowestRankRatio: number; // slowest rank step time / median rank step time (>=1)
  costCredits: number;
  gpuCount: number;
  unhealthyLinks: number;
  crossLeafTrafficRatio: number; // 0..1 fraction of traffic crossing leaf uplinks
}

/* ===================== topology.ts named exports contract =====================
 * `./sim/topology` MUST export these exact named functions:
 * createPreset(presetId: string, params?: Partial<PresetParams>): Topology
 * layoutTopology(topology: Topology): Topology  (deep-cloned or new arrays, sets pos)
 * applyFabricPattern(topology, pattern, options?): { topology, ok, message, costDelta }
 * validateTopology(topology): TopologyIssue[]
 * computeTopologyCapacity(topology): TopologyCapacitySummary
 * findPath(topology, srcId, dstId, options?: RouteOptions): RouteResult
 * resolveGpuNicPath(topology, srcGpuId, dstGpuId, options?: NicPathOptions): NicSelection
 * estimatePcieBandwidth(gen, lanes, mpsBytes, rcbBytes, direction: 'write'|'read'): PcieBandwidthEstimate
 * getSwitchForwardingRows(topology, switchId): SwitchForwardRow[]
 * formatNvidiaSmiTopo(topology): string
 * formatLspciTree(topology): string
 * makeDeviceLabel(kind: DeviceKind, fabric?: FabricKind): string
 * isExternalSwitch(kind: DeviceKind): boolean
 * isInternalHostDevice(kind: DeviceKind): boolean
 */

/* ===================== Simulation engine ===================== */

export interface ISimEngine {
  readonly topology: Topology;
  readonly baseSimScale: number; // sim seconds advanced per real second at timeScale=1 (default 1e-4)
  setTopology(topology: Topology, opts?: { preservePolicy?: boolean }): void;
  update(dtRealSec: number, simScale: number): void;
  getRenderState(): SimRenderState;
  getFlows(): FlowSummary[];
  getQpSummaries(): QpSummary[];
  getEvents(max?: number): EventLogEntry[];
  clearEvents(): void;
  getStats(): StatsSummary;
  getTimeSeries(): TimeSample[];
  getDeviceMetric(id: string): DeviceMetric;
  getLinkMetric(id: string): LinkMetric;
  getDeviceNotes(id: string): string[];
  getLinkNotes(id: string): string[];
  getPacketInspection(id: number): PacketInspection | null;

  startP2p(opts: P2pStartOptions): { ok: boolean; message: string; flowId?: string };
  stopFlow(flowId: string): void;
  stopAllTraffic(): void;
  startCollective(opts?: CollectiveStartOptions): { ok: boolean; message: string };
  sendPing(srcId: string, dstId: string): { ok: boolean; message: string };

  injectFault(target: { deviceId?: string; linkId?: string }, fault: 'down' | 'half' | 'flap' | 'ber' | 'recover'): void;
  runSmSweep(): void;
  getSmStatus(): { running: boolean; ready: boolean; lidAssignments: number; sweepProgress: number };
  runDiagnosticScan(): void;
  getDiagnosisState(): { progress: number; report: string | null };

  beginMeasurement(): void;
  getValidationMetrics(): ValidationMetrics;
  runComparison(kind: 'gdr' | 'pxn' | 'collective' | 'routing'): BenchmarkRow[];

  // RDMA Verbs lab
  setVerbsEndpoints(aId: string, bId: string): void;
  verbsSwap(): void;
  verbsOobExchange(mode: 'oob' | 'cm'): { ok: boolean; message: string };
  verbsModifyQp(side: 'a' | 'b', target: QPState): { ok: boolean; message: string };
  verbsPostRecv(side: 'a' | 'b', count?: number): void;
  verbsSetAccess(side: 'a' | 'b', scope: 'mr' | 'qp', key: keyof AccessFlags, value: boolean): void;
  verbsUpdateConfig(patch: Partial<Omit<VerbsLabConfig, 'faults'>>): void;
  verbsSetFault(kind: VerbFaultKind, enabled: boolean): void;
  verbsPollCq(side: 'a' | 'b'): CqeRecord[];
  verbsSend(opcode: VerbOpcode): { ok: boolean; message: string };
  verbsResetAll(opts?: { silent?: boolean }): void;
  getVerbsState(): VerbsLabState;

  // Flags, CLI and teardown
  getFlags(): Record<string, number>;
  setFlag(key: string, value: number): void;
  runCli(command: string): string;
  dispose(): void;
}

/* ===================== 3D Scene manager ===================== */

export interface SceneRenderStats { fps: number; drawCalls: number; triangles: number; rendererString: string }

export interface ISceneManager {
  setTopology(topology: Topology, resetCamera?: boolean): void;
  render(dtRealSec: number, simState: SimRenderState, ui: SceneUiState): void;
  resize(): void;
  dispose(): void;
  setQuality(quality: Quality): void;
  focusDevice(id: string): void;
  focusDeviceGroup(ids: string[]): void;
  focusLink(id: string): void;
  focusOverview(): void;
  focusHost(hostId: string | null): void;
  setAutoRotate(on: boolean): void;
  getProbe(): { x: number; y: number; z: number };
  getStats(): SceneRenderStats;
  getHeroParticleTelemetry?(): HeroParticleTelemetry | null;
}


/* ===================== Game controller (React ↔ engine/scene bridge) ===================== */

export interface IGameController {
  subscribe: (listener: () => void) => () => void;
  getUiSnapshot: () => UiSnapshot;
  getTopology: () => Topology;

  enterPlay: (mode: AppMode, missionId?: string) => void;
  pauseGame: () => void;
  resumeGame: () => void;
  exitToTitle: () => void;
  restartMission: () => void;
  loadMission: (missionId: string) => void;
  loadPreset: (presetId: string, params?: Partial<PresetParams>) => void;
  nextMission: () => void;
  closeResult: () => void;
  startTutorial: () => void;
  skipTutorial: () => void;

  setSimPaused: (paused: boolean) => void;
  setTimeScale: (scale: number) => void;
  stepSimulation: () => void;
  runMissionValidation: () => void;
  cancelValidation: () => void;
  runABComparison: (kind: 'gdr' | 'pxn' | 'collective' | 'routing') => void;

  setInteractionMode: (mode: InteractionMode) => void;
  setPendingLinkMedium: (medium: LinkMedium | 'auto') => void;
  setLinkSpec: (spec: Partial<{ speedGbps: number; lanes: number; pcieGen: 4 | 5 | 6 | 7 }>) => void;
  clearLinkSpeedOverride: () => void;
  updateLinkSpeed: (linkId: string, speedGbps: number) => boolean;
  fixAllFabricMismatches: () => number;
  addDevice: (kind: DeviceKind, opts?: { hostId?: string | null; fabric?: FabricKind }) => string;
  connectDevices: (
    aId: string,
    bId: string,
    opts?: { medium?: LinkMedium; speedGbps?: number; lanes?: number; pcieGen?: 4 | 5 | 6 | 7 },
  ) => { ok: boolean; message: string; linkId?: string };
  removeDevice: (id: string) => void;
  removeLink: (id: string) => void;
  moveDevice: (id: string, x: number, z: number) => void;
  undo: () => void;
  redo: () => void;
  autoLayout: () => void;
  clearTopology: () => void;
  applyFabric: (pattern: TopologyPattern, options?: FabricApplyOptions) => { ok: boolean; message: string };

  saveTopologySlot: (name: string) => void;
  loadTopologySlot: (name: string) => void;
  deleteTopologySlot: (name: string) => void;
  exportTopologyJson: () => string;
  importTopologyJson: (json: string) => { ok: boolean; message: string };

  selectDevice: (id: string | null) => void;
  selectLink: (id: string | null) => void;
  selectPacket: (id: number | null) => void;
  inspectFlowPacket: (flowId: string | null) => boolean;
  markHeaderInspected: () => void;
  clearSelection: () => void;
  toggleExplode: (deviceId?: string | null) => void;
  setExplodeAmount: (amount: number) => void;
  selectExplodePart: (partKey: string | null) => void;
  toggleSoloFlow: (flowId: string | null) => void;
  setFollowSoloParticle: (on: boolean) => void;
  startLesson: (lessonId: string) => void;
  exitLesson: () => void;
  runLessonPrimaryAction: () => void;
  runLessonSecondaryAction: () => void;
  skipLessonStep: () => void;
  focusDevice: (id: string) => void;
  focusLink: (id: string) => void;
  focusOverview: () => void;
  setFocusHost: (hostId: string | null) => void;
  setChasePacket: (packetId: number | null) => void;
  setLayerVisibility: (patch: Partial<LayerVisibility>) => void;
  setHeatmapMode: (mode: UiSnapshot['heatmapMode']) => void;
  setQuality: (quality: Quality) => void;
  toggleMute: () => void;
  toggleAutoRotate: () => void;

  updatePolicy: (patch: Partial<NetworkPolicy>) => void;
  startP2p: (opts: P2pStartOptions) => { ok: boolean; message: string; flowId?: string };
  stopFlow: (flowId: string) => void;
  stopAllTraffic: () => void;
  startCollective: (opts?: CollectiveStartOptions) => { ok: boolean; message: string };
  sendPing: (srcId: string, dstId: string) => void;
  injectFault: (target: { deviceId?: string; linkId?: string }, fault: 'down' | 'half' | 'flap' | 'ber' | 'recover') => void;
  runSmSweep: () => void;
  runDiagnosticScan: () => void;

  verbsSetEndpoints: (aId: string, bId: string) => void;
  verbsSwap: () => void;
  verbsOobExchange: (mode: 'oob' | 'cm') => void;
  verbsModifyQp: (side: 'a' | 'b', target: QPState) => void;
  verbsPostRecv: (side: 'a' | 'b', count?: number) => void;
  verbsSetAccess: (side: 'a' | 'b', scope: 'mr' | 'qp', key: keyof AccessFlags, value: boolean) => void;
  verbsUpdateConfig: (patch: Partial<Omit<VerbsLabConfig, 'faults'>>) => void;
  verbsSetFault: (kind: VerbFaultKind, enabled: boolean) => void;
  verbsPollCq: (side: 'a' | 'b') => void;
  verbsSend: (opcode: VerbOpcode) => void;
  verbsResetAll: () => void;

  runCli: (command: string) => string;
  clearEvents: () => void;
  pushTerminalCommand: (cmd: string) => void;
  useHint: () => string;
}

/* ===================== Content interfaces ===================== */

export interface PacketHeaderInput {
  fabric: FabricKind;
  medium: LinkMedium;
  opcode: string; // e.g. 'RDMA_WRITE', 'ACK', 'CNP', 'PFC', 'TCP_SEND', 'SMP', 'FCP'
  srcLabel: string;
  dstLabel: string;
  srcIp?: string;
  dstIp?: string;
  dlid?: number;
  slid?: number;
  destQpn?: number;
  srcQpn?: number;
  psn?: number;
  rkey?: string;
  lkey?: string;
  remoteAddr?: string;
  sizeBytes?: number;
  payloadBytes?: number;
  mtuBytes?: number;
  dscp?: number;
  ecn?: number; // 0,1,2,3 (3 = CE)
  priority?: number;
  vl?: number;
  immData?: number;
  hasImm?: boolean;
  segmentPart?: 'ONLY' | 'FIRST' | 'MIDDLE' | 'LAST';
  syndrome?: string;
  alpha?: number;
}

export interface HeaderField { label: string; value: string; note?: string }

export interface HeaderSegment {
  name: string;
  bytes: number;
  layer: 'L1' | 'L2' | 'L3' | 'L4' | 'Transport' | 'ExtHeader' | 'Payload' | 'Integrity' | 'PCIe' | 'Mgmt';
  color: string;
  highlight?: boolean;
  fields: HeaderField[];
}

export interface HeaderExplanation {
  title: string;
  subtitle: string;
  totalWireBytes: number;
  headersBytes: number;
  payloadBytes: number;
  efficiencyPct: number;
  segments: HeaderSegment[];
  notes: string[];
}

export interface EncyclopediaTable { headers: string[]; rows: string[][] }
export interface EncyclopediaSource { label: string; url: string; note?: string }
export interface EncyclopediaSpecItem { label: string; value: string; hint?: string }

export interface EncyclopediaBlock {
  heading?: string;
  paragraphs?: string[];
  bullets?: string[];
  /** 顶部参数卡条（4 项左右核心指标），适合硬件图鉴速览。 */
  specs?: EncyclopediaSpecItem[];
  /** 精致矢量技术插画 ID（由 EncyclopediaFigure 渲染），替代粗糙 ASCII 字符画。 */
  figure?: string;
  /** 插画下方的图注说明。 */
  caption?: string;
  table?: EncyclopediaTable;
  ascii?: string;
  callout?: { tone: 'red' | 'amber' | 'cyan' | 'violet' | 'green'; title: string; text: string };
  code?: string;
}

export interface EncyclopediaSection {
  id: string;
  category: string;
  title: string;
  subtitle: string;
  tags: string[];
  blocks: EncyclopediaBlock[];
  sources: EncyclopediaSource[];
  /** 相关章节 ID 列表，渲染为可点击跳转的标签。 */
  related?: string[];
}
