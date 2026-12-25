/**
 * Shared domain model for Fabric Lab 3D.
 * Pure types only — imported by simulation, 3D scene, content and React UI.
 * Units convention:
 *  - link speedGbps and *Bps are per-direction line-rate bits/s unless suffixed GBs (bytes/s).
 *  - *_GBs = decimal GB/s (10^9 bytes/s); *_Gbps = decimal Gb/s (10^9 bits/s).
 *  - link queue/occupancy bytes are bytes; policy kminMb/kmaxMb/xoffMb/xonMb use decimal MB (10^6 bytes).
 */

export type Quality = 'low' | 'medium' | 'high';
export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';
export type AppMode = 'mission' | 'sandbox';
export type InteractionMode = 'inspect' | 'connect' | 'move' | 'delete';
export type HeatmapMode = 'flow' | 'utilization' | 'queue' | 'pfc' | 'ecn' | 'credit' | 'none';
export type FabricKind = 'ib' | 'rocev2' | 'rocev1' | 'uet';
export type DeviceKind =
  | 'gpu' | 'cpu' | 'pcieSwitch' | 'nvSwitch' | 'nic' | 'storage'
  | 'ibLeaf' | 'ibSpine' | 'ethLeaf' | 'ethSpine' | 'sm';
export type LinkMedium = 'pcie' | 'nvlink' | 'smp' | 'ib' | 'eth';
export type LinkStatus = 'up' | 'down' | 'flapping';
export type QPState = 'RESET' | 'INIT' | 'RTR' | 'RTS' | 'ERR';
export type QpType = 'RC' | 'UC' | 'UD';
export type VerbOpcode =
  | 'RDMA_WRITE' | 'RDMA_WRITE_IMM' | 'RDMA_SEND' | 'RDMA_SEND_IMM'
  | 'RDMA_READ' | 'ATOMIC_FA' | 'ATOMIC_CAS' | 'TCP_SEND';
export type CollectiveAlgo = 'ring' | 'tree' | 'nvls' | 'nvlstree' | 'sharp' | 'uec-inc' | 'alltoall';
export type RoutingMode = 'ecmp' | 'eecmp' | 'adaptive' | 'spray';
export type TopologyPattern = 'clos' | 'rail-clos' | 'rail-only' | 'fat-tree-3' | 'dragonfly' | 'torus-2d' | 'back-to-back';

export interface Vec3 { x: number; y: number; z: number }

export interface TopologyHost {
  id: string;
  label: string;
  model: string;
  formFactor: 'sxm' | 'pcie' | 'tray';
  pos: { x: number; z: number };
  numaNodes: number;
  accent?: string;
}

export interface Device {
  id: string;
  label: string;
  kind: DeviceKind;
  hostId: string | null;
  numa: number;
  rail: number;
  pos: Vec3;
  pinned?: boolean;
  bdf?: string;
  model: string;
  guid: string;
  lid: number; // IB LID (0xffff = unassigned); 0 on RoCE
  gid: string;
  ip: string;
  mac: string;
  qpBase: number;
  nvlinkGen: 0 | 3 | 4 | 5 | 6;
  pcieGen: 4 | 5 | 6 | 7;
  pcieLanes: 8 | 16;
  memoryGb: number;
  nicRole: 'hca' | 'supernic' | 'dpu' | 'none';
  sharpCapable: boolean;
  atsCapable: boolean;
  enabled: boolean;
  portCount: number;
  cost: number;
}

export interface Link {
  id: string;
  a: string;
  b: string;
  medium: LinkMedium;
  speedGbps: number; // per-direction raw Gb/s (NVLink bundle aggregated; PCIe raw)
  lanes: number; // PCIe lanes, NVLink link count, or 1 for network links
  pcieGen?: 4 | 5 | 6 | 7;
  nvlinkGen?: 4 | 5 | 6;
  mpsBytes: number; // PCIe Max Payload Size (128/256/512)
  mtuBytes: number; // network path MTU / Ethernet MTU context
  status: LinkStatus;
  health: number; // 1.0 normal, 0.5 degraded, 0.25 heavily degraded
  ber: number; // pre-FEC bit error rate
  priority: number; // default RoCE priority (0-7)
  vl: number; // IB data VL (0-14; 15 reserved for management)
  layer: 'internal' | 'fabric-down' | 'fabric-up' | 'peer';
  tier: number; // switch tier for polarization model (0 endpoint/access, 1 leaf, 2 spine...)
  label?: string;
}

export interface NetworkPolicy {
  fabric: FabricKind;
  gdr: boolean;
  pxn: boolean;
  pxnLevel: 0 | 1 | 2;
  nvls: boolean;
  sharp: boolean;
  acsRedirect: boolean;
  iommuMode: 'off' | 'pt' | 'translated';
  virtualMachine: boolean;
  atsEnabled: boolean;
  rcP2pSupported: boolean;
  smEnabled: boolean;
  routing: RoutingMode;
  qpPerConn: number;
  hashSeedPerTier: boolean;
  superNicReorder: boolean;
  pfcEnabled: boolean;
  ecnEnabled: boolean;
  ibCcaEnabled: boolean;
  ccEnabled: boolean;
  cnpBlocked: boolean;
  kminMb: number;
  kmaxMb: number;
  pmax: number;
  xoffMb: number;
  xonMb: number;
  gAlpha: number;
  cnpIntervalUs: number;
  ibMtu: number;
  ethMtu: number;
  dscp: number;
  pfcPriority: number;
  cnpPriority: number;
  qpType: QpType;
  backgroundLoad: number; // 0..1
  incast: boolean;
  topoAwareRankMap: boolean;
  collectiveAlgo: CollectiveAlgo;
  ncclProto: 'LL' | 'LL128' | 'Simple';
  messageMb: number;
}

export interface Topology {
  id: string;
  name: string;
  hosts: TopologyHost[];
  devices: Device[];
  links: Link[];
  policy: NetworkPolicy;
}

export interface PresetParams {
  nodeCount?: number;
  gpusPerNode?: number;
  nicsPerNode?: number;
  networkSpeedGbps?: number;
  oversubscription?: number; // downlink/uplink ratio: 1 = 1:1, 2 = 2:1
  formFactor?: 'sxm' | 'pcie';
  pcieGen?: 4 | 5 | 6 | 7;
  nvlinkGen?: 4 | 5 | 6;
  leafRadix?: number;
}

export interface TopologyIssue {
  id: string;
  severity: 'error' | 'warn' | 'info';
  code: string;
  message: string;
  deviceIds?: string[];
  linkIds?: string[];
}

export interface TopologyCapacitySummary {
  gpuCount: number;
  hostCount: number;
  nicCount: number;
  switchCount: number;
  linkCount: number;
  fabricLinkCount: number;
  costCredits: number;
  oversubscriptionWorst: number; // downlinkGbps / uplinkGbps on fabric leaves
  oversubscriptionLabel: string;
  bisectionEstimateGbps: number; // unidirectional aggregate estimate
  nvlinkDomains: number[];
  issueCountError: number;
  issueCountWarn: number;
}

export interface RouteOptions {
  purpose?: 'verbs' | 'p2p' | 'nccl' | 'ack' | 'cnp' | 'pfc' | 'sm' | 'tcp' | 'mgmt';
  opcode?: VerbOpcode;
  flowSeed?: number;
  qpIndex?: number;
  priority?: number;
  destRail?: number;
  avoidLinkIds?: string[];
  linkLoad?: Record<string, number>;
  ignorePolicyRouting?: boolean;
}

export interface RouteResult {
  ok: boolean;
  deviceIds: string[];
  linkIds: string[];
  kind: 'nvlink' | 'pcie-p2p' | 'staging' | 'rdma' | 'tcp' | 'pxn' | 'loopback' | 'mgmt';
  p2pClass?: 'NVL' | 'PIX' | 'PXB' | 'PHB' | 'NODE' | 'SYS';
  error?: string;
  explanation: string;
  nicIds: string[];
  traversesHostBridge: boolean;
  crossesNuma: boolean;
  hostDramBytesFactor: number; // payload bytes touched in host DRAM per byte transferred
  effectiveCapGbps: number;
  baseLatencyUs: number;
  intermediateGpuId?: string;
}

export interface NicSelection {
  nicId: string | null;
  intermediateGpuId: string | null;
  pathKind: 'direct-local' | 'pxn' | 'staging' | 'cross-numa' | 'none';
  localDeviceIds: string[];
  localLinkIds: string[];
  explanation: string;
  capFactor: number;
}

export interface PcieBandwidthEstimate {
  rawGBs: number;
  codedGBs: number;
  payloadIdealGBs: number;
  realisticEstimateGBs: number;
  formulaNote: string;
}

export interface SwitchForwardRow {
  key: string;
  label: string;
  nextHop: string;
  linkId?: string;
  detail: string;
}

/* ===================== Verbs lab ===================== */

export interface AccessFlags {
  localWrite: boolean;
  remoteWrite: boolean;
  remoteRead: boolean;
  remoteAtomic: boolean;
}

export type VerbFaultKind =
  | 'rkey' | 'pd' | 'qpAccess' | 'mrAccess' | 'psn' | 'qpn'
  | 'pkey' | 'offset' | 'noRecv' | 'notRtrB' | 'cqNotPolled' | 'linkLoss';

export interface EndpointVerbsState {
  side: 'a' | 'b';
  deviceId: string; // GPU or NIC selected; qpNicId resolved
  nicId: string | null;
  nicLabel: string;
  qpNum: number;
  destQpn: number;
  state: QPState;
  qpType: QpType;
  pdId: string;
  sqPsn: number;
  rqPsn: number;
  peerLid: number;
  peerGid: string;
  peerIp: string;
  pkeyIndex: number;
  pathMtu: number;
  serviceLevel: number;
  sqCapacity: number;
  sqOutstanding: number;
  recvWqes: number;
  maxRecvWqes: number;
  cqDepth: number;
  cqUsed: number;
  cqError: boolean;
  cqMode: 'manual' | 'poll' | 'event';
  cqArmed: boolean;
  mrLengthBytes: number;
  mrRegistered: boolean;
  mrPinnedOnGpu: boolean;
  qpAccess: AccessFlags;
  mrAccess: AccessFlags;
  timeoutExp: number;
  retryCnt: number;
  rnrRetry: number; // 7 = infinite
  minRnrTimer: number;
  maxRdAtomic: number;
  rateMbpsCurrent: number; // RP current injection rate after congestion control
}

export type WcStatus =
  | 'IBV_WC_SUCCESS'
  | 'IBV_WC_LOC_PROT_ERR'
  | 'IBV_WC_LOC_LEN_ERR'
  | 'IBV_WC_REM_ACCESS_ERR'
  | 'IBV_WC_REM_INV_REQ_ERR'
  | 'IBV_WC_RNR_RETRY_EXC_ERR'
  | 'IBV_WC_RETRY_EXC_ERR'
  | 'IBV_WC_WR_FLUSH_ERR'
  | 'IBV_WC_FATAL_ERR';

export interface CqeRecord {
  id: number;
  side: 'a' | 'b';
  wrId: number;
  status: WcStatus;
  opcode: string;
  byteLen: number;
  immData?: number;
  hasImm?: boolean;
  qpNum: number;
  vendorErr: string;
  note: string;
  simTime: number;
  source: 'poll' | 'auto' | 'flush';
}

export interface VerbsLabConfig {
  inline: boolean;
  signaled: boolean;
  solicited: boolean;
  fence: boolean;
  blueFlame: boolean;
  ibgda: boolean;
  messageKb: number;
  immData: number;
  faults: Record<VerbFaultKind, boolean>;
}

export interface VerbsCounters {
  wrPosted: number;
  doorbells: number;
  sqCqeOk: number;
  rqCqeOk: number;
  acks: number;
  rnrNaks: number;
  retries: number;
  remAccessNaks: number;
  flushErrors: number;
  qpTransitionsErr: number;
  cqOverruns: number;
  inlineSavesDma: number;
  cleanWriteImmCompleted: number;
}

export interface VerbsLabState {
  oobExchanged: boolean;
  cmMode: 'oob' | 'cm';
  config: VerbsLabConfig;
  a: EndpointVerbsState;
  b: EndpointVerbsState;
  counters: VerbsCounters;
  recentCqes: CqeRecord[]; // newest first, includes unpolled/completed records for UI inspection (cqUsed tracks hardware ring)
}

/* ===================== Simulation & rendering ===================== */

export type TokenKind = 'data' | 'ack' | 'cnp' | 'pfc' | 'fcp' | 'becn' | 'sm' | 'doorbell' | 'tlp' | 'nvlink' | 'dma' | 'flag' | 'tcp';

export interface RenderToken {
  id: number;
  active: boolean;
  kind: TokenKind;
  fromId: string;
  toId: string;
  linkId: string;
  progress: number; // 0..1 along current link
  laneOffset: number; // -1..1 lateral separation for full duplex
  priority: number;
  ce: boolean;
  fecN: boolean;
  bytes: number;
  label: string;
  opcode: string;
  flowId: string;
  srcLabel: string;
  dstLabel: string;
  qpNum: number;
  psn: number;
}

export interface PulseEffect {
  id: number;
  active: boolean;
  kind: 'ring' | 'burst' | 'merge' | 'beacon' | 'sweep';
  deviceId: string;
  linkId: string;
  progress: number; // 0..1
  color: string;
  size: number;
}

export interface DeviceMetric {
  txGbps: number;
  rxGbps: number;
  utilization: number; // 0..1+
  queueMb: number;
  smBusyPct: number;
  hbmUtilPct: number;
  activeFlows: number;
  hasError: boolean;
  lftReady: boolean;
  smReady?: boolean; // false while IB subnet manager has not yet assigned LID/LFT — normal pre-init state, not hardware failure
}

export interface LinkMetric {
  abUtil: number; // 0..1+
  baUtil: number;
  abQueueMb: number;
  baQueueMb: number;
  ecnPct: number; // percentage of departing data bytes marked CE in last window
  fecNPct: number;
  abPaused: boolean; // priority default paused
  baPaused: boolean;
  pausedPrioritiesAb: number[];
  pausedPrioritiesBa: number[];
  abCreditsPct: number; // IB credit availability (0..100), 100 on non-credit links
  baCreditsPct: number;
  cnpPerSimSec: number;
  pfcPerSimSec: number;
  dropPerSimSec: number;
  retransPct: number;
  throughputGbps: number;
}

export interface FlowVisualInfo {
  id: string; // === FlowGroup.id / FlowSummary.id (also RenderToken.flowId for flow-driven data tokens)
  label: string;
  srcId: string;
  dstId: string;
  srcLabel: string;
  dstLabel: string;
  color: string;
  kind: FlowSummary['kind'];
  /** Ordered link IDs along source -> destination path (read-only reference; do not mutate). */
  pathLinkIds: readonly string[];
  /** Data-plane PFC priority of this flow (TCP uses 0, RDMA uses policy.pfcPriority); used to scope PFC pause on hero particle. */
  priority?: number;
}

export type HeroBlockKind = 'none' | 'pfc' | 'credit' | 'queue' | 'down';

/** Live telemetry of the primary/solo glass channel's traveling hero particle (sampled into UiSnapshot at UI cadence). */
export interface HeroParticleTelemetry {
  flowId: string;
  progress: number; // 0..1 position along the channel (1 during arrival pulse)
  arriving: boolean; // true during destination arrival pulse
  hopIndex: number; // 0-based current link segment index (=== hopCount when arrived)
  hopCount: number;
  fromLabel: string;
  toLabel: string;
  linkId: string | null;
  speedFactor: number; // smoothed 0..1 pace multiplier relative to nominal free-flow pace
  blockKind: HeroBlockKind;
  pausedPriority?: number;
}

export interface SimRenderState {
  simTimeSec: number;
  deviceMetrics: Record<string, DeviceMetric>;
  linkMetrics: Record<string, LinkMetric>;
  tokens: RenderToken[]; // fixed-size pool; filter active
  pulses: PulseEffect[]; // fixed-size pool; filter active
  highlightedLinkIds: string[]; // mutable array reused by engine
  highlightedDeviceIds: string[];
  highlightColor: string;
  flowVisuals: FlowVisualInfo[]; // active flow groups with distinct colors & path link IDs for per-flow 3D rendering
}

export interface PacketInspection {
  id: number;
  title: string;
  kind: TokenKind;
  opcode: string;
  flowId: string;
  srcLabel: string;
  dstLabel: string;
  pathLabels: string[];
  linkMedium: LinkMedium;
  fabric: FabricKind;
  priority: number;
  qpNum: number;
  psn: number;
  sizeBytes: number;
  ce: boolean;
  fecN: boolean;
  statusNote: string;
}

export interface FlowSummary {
  id: string;
  label: string;
  kind: 'verbs' | 'p2p' | 'collective' | 'background' | 'incast' | 'ping';
  opcode?: VerbOpcode;
  algo?: CollectiveAlgo;
  srcId: string;
  dstId: string;
  srcLabel: string;
  dstLabel: string;
  progress: number; // 0..1 (continuous flows show oscillating or window progress)
  bytesDoneMb: number;
  rateGbps: number;
  status: 'active' | 'completed' | 'error' | 'stopped';
  statusText: string;
  errorCode?: string;
  pathLabels: string[];
  color: string;
  pathLinkIds?: readonly string[];
  priority?: number;
}

export interface QpSummary {
  id: string;
  deviceId: string;
  label: string;
  qpNum: number;
  destQpn: number;
  state: QPState;
  qpType: QpType;
  txGbps: number;
  alpha: number;
  ccti: number;
}

export interface EventLogEntry {
  id: number;
  simTime: number;
  category: 'verbs' | 'qp' | 'network' | 'pfc' | 'ecn' | 'ib' | 'pcie' | 'nccl' | 'fault' | 'sm' | 'system';
  severity: 'info' | 'ok' | 'warn' | 'error';
  text: string;
  detail?: string;
  deviceId?: string;
  linkId?: string;
}

/* ===================== Mission & content ===================== */

export type ConditionMetric =
  | 'policy.gdr' | 'policy.pxn' | 'policy.nvls' | 'policy.sharp' | 'policy.pfcEnabled' | 'policy.ecnEnabled' | 'policy.ccEnabled'
  | 'policy.smEnabled' | 'policy.superNicReorder' | 'policy.qpPerConn' | 'policy.routingEnhanced' | 'policy.atsEnabled'
  | 'live.goodputGBs' | 'live.jainFairness' | 'live.pfcPausePerSimSec' | 'live.cnpPerSimSec' | 'live.maxQueueMb' | 'live.retransPct'
  | 'val.goodputGBs' | 'val.gdrGoodputGBs' | 'val.gdrPayloadShare' | 'val.hostStagingRatio' | 'val.pcieDirectFraction'
  | 'val.jainFairness' | 'val.mmr' | 'val.victimFairSharePct' | 'val.pfcPausePerSimSec' | 'val.cnpPerSimSec'
  | 'val.maxQueueMb' | 'val.retransPct' | 'val.algbwGBs' | 'val.busbwGBs' | 'val.wireGBs' | 'val.wireReductionRatio'
  | 'val.stepTimeMs' | 'val.smOccupancyPct' | 'val.slowestRankRatio' | 'val.costCredits' | 'val.gpuCount'
  | 'val.unhealthyLinks' | 'val.crossLeafTrafficRatio' | 'val.p2pGoodputGBs' | 'val.oversubscriptionWorst'
  | 'flag.smSweepDone' | 'flag.oobDone' | 'flag.qpBothRts' | 'flag.verbsCleanWriteImm' | 'flag.verbsSawRnr'
  | 'flag.verbsSawAccessErr' | 'flag.verbsRecoveredFromErr' | 'flag.inspectedHeader' | 'flag.diagScanned'
  | 'flag.faultsFixed' | 'flag.usedGdr' | 'flag.usedP2p' | 'flag.usedNvlsOrSharp';

export interface ObjectiveCondition {
  metric: ConditionMetric;
  op: '>=' | '<=' | '==';
  target: number;
  label: string;
  unit?: string;
  scope: 'live' | 'validation' | 'flag' | 'policy';
}

export interface ValidationProfile {
  kind: 'none' | 'p2p' | 'gdr-pair' | 'incast' | 'permutation' | 'collective' | 'fail-slow' | 'verbs';
  label: string;
  messageMb?: number;
  algo?: CollectiveAlgo;
  durationRealSec: number; // how long validation accelerates real time (typically 5-7s)
}

export interface MissionDefinition {
  id: string;
  index: number;
  title: string;
  subtitle: string;
  difficulty: 1 | 2 | 3;
  tags: string[];
  presetId: string;
  presetParams?: Partial<PresetParams>;
  initialPolicy?: Partial<NetworkPolicy>;
  briefing: string;
  story: string;
  goalsText: string[];
  hints: string[];
  referenceSolution: string;
  knowledge: string[];
  objectives: ObjectiveCondition[];
  validation: ValidationProfile;
  costBudget?: number;
}

export interface ObjectiveProgress {
  metric: ConditionMetric;
  label: string;
  current: number;
  target: number;
  op: string;
  unit: string;
  passed: boolean;
  scope: ObjectiveCondition['scope'];
  hasData: boolean;
}

export interface MissionRuntime {
  missionId: string;
  status: 'active' | 'success' | 'failed';
  elapsedRealSec: number;
  hintsUsed: number;
  objectives: ObjectiveProgress[];
  failureReason: string;
  score: number;
  stars: number;
}

export interface MissionRecord { completed: boolean; stars: number; bestScore: number }

export interface BenchmarkRow {
  name: string;
  algbwGBs: number;
  busbwGBs: number;
  timeMs: number;
  wireGBs: number;
  note: string;
  highlight?: boolean;
}

export interface ValidationState {
  active: boolean;
  label: string;
  progress: number; // 0..1
}

/* ===================== UI snapshot & inspector details ===================== */

export interface DeviceSummary {
  id: string;
  label: string;
  kind: DeviceKind;
  hostId: string | null;
  numa: number;
  rail: number;
  bdf?: string;
  ip: string;
  lid: number;
  linkState: string;
  txGbps: number;
  rxGbps: number;
  queueMb: number;
  smBusyPct: number;
  hasError: boolean;
}

export interface LinkSummary {
  id: string;
  a: string;
  b: string;
  labelA: string;
  labelB: string;
  medium: LinkMedium;
  speedGbps: number;
  lanes: number;
  status: LinkStatus;
  health: number;
  utilPct: number;
  queueMb: number;
  pausedPriorities: number[];
  ecnPct: number;
  creditsPct: number;
}

export interface DeviceDetail {
  device: Device;
  metric: DeviceMetric;
  roleText: string;
  pcieTopoRow: string;
  portLinks: { linkId: string; peerId: string; peerLabel: string; medium: LinkMedium; speedGbps: number; status: LinkStatus; utilPct: number }[];
  switchRows: SwitchForwardRow[];
  notes: string[];
}

export interface LinkDetail {
  link: Link;
  metric: LinkMetric;
  labelA: string;
  labelB: string;
  pcieEstimate: PcieBandwidthEstimate | null;
  notes: string[];
}

export interface LayerVisibility {
  links: boolean;
  labels: boolean;
  packets: boolean;
  feedbackPackets: boolean; // 常规 ACK / FCP 信用回包（默认 false 隐藏防噪，PFC/CNP/SM 不受其影响）
  chassisRoof: boolean;
  queues: boolean;
  flowRibbons: boolean;
  internals: boolean;
}

export interface ToastMessage { id: number; text: string; tone: 'info' | 'success' | 'warn' | 'error' }

export interface TimeSample { t: number; goodput: number; queue: number; pfc: number; ecn: number; busbw: number }

export interface StatsSummary {
  goodputGBs: number;
  wireGBs: number;
  algbwGBs: number;
  busbwGBs: number;
  latencyUsAvg: number;
  latencyUsP99: number;
  maxQueueMb: number;
  bottleneckLinkId: string | null;
  bottleneckLabel: string;
  ecnMarkPct: number;
  cnpPerSimSec: number;
  pfcPausePerSimSec: number;
  dropPerSimSec: number;
  retransPct: number;
  jainFairness: number;
  mmr: number;
  collectiveProgress: number;
  smOccupancyPct: number;
  stepTimeMs: number;
  predictedStepTimeMs: number;
}

export interface TutorialState {
  active: boolean;
  stepIndex: number;
  steps: { title: string; body: string; done: boolean }[];
}

export interface ResultModalData {
  outcome: 'victory' | 'failure' | 'sandbox';
  title: string;
  subtitle: string;
  score: number;
  stars: number;
  lessons: string[];
  objectives: ObjectiveProgress[];
}

export interface SoloFlowPathLink {
  linkId: string;
  medium: LinkMedium;
  speedGbps: number; // effective speedGbps * health
  utilPct: number; // utilization in the flow traversal direction (0..100+)
  queueMb: number;
  paused: boolean; // PFC paused in traversal direction
  status: LinkStatus;
}

export interface SoloFlowPathNode {
  deviceId: string;
  label: string;
  kind: DeviceKind;
  enabled: boolean;
  linkToNext: SoloFlowPathLink | null; // null on the destination node
}

export interface SoloFlowPathInfo {
  flowId: string;
  label: string;
  srcLabel: string;
  dstLabel: string;
  color: string;
  rateGbps: number;
  nodes: SoloFlowPathNode[];
  pausedCount: number;
  congestedCount: number;
  downCount: number;
}

export interface UiSnapshot {
  phase: GamePhase;
  mode: AppMode;
  topology: Topology;
  topologyVersion: number;
  topologyName: string;
  topologySummary: TopologyCapacitySummary;
  topologyIssues: TopologyIssue[];
  mission: MissionRuntime;
  resultModal: ResultModalData | null;
  missionRecords: Record<string, MissionRecord>;
  simPaused: boolean;
  timeScale: number;
  simTimeSec: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  rendererString: string;
  stats: StatsSummary;
  timeSeries: TimeSample[];
  devices: DeviceSummary[];
  links: LinkSummary[];
  flows: FlowSummary[];
  qps: QpSummary[];
  selection: {
    deviceId: string | null;
    linkId: string | null;
    packetId: number | null;
    interactionMode: InteractionMode;
    pendingConnectSourceId: string | null;
    pendingLinkMedium: LinkMedium | 'auto';
    focusHostId: string | null;
    chasePacketId: number | null;
  };
  deviceDetail: DeviceDetail | null;
  explode: ExplodeUiState;
  soloFlowId: string | null;
  soloFlowPath: SoloFlowPathInfo | null;
  followSoloParticle: boolean;
  heroParticle: HeroParticleTelemetry | null;
  lesson: LessonRuntimeSnapshot;
  practiceMastery: Record<string, PracticeMasteryEntry>;
  linkDetail: LinkDetail | null;
  packetDetail: PacketInspection | null;
  verbs: VerbsLabState;
  events: EventLogEntry[];
  terminalHistory: { cmd: string; output: string }[];
  benchmarkRows: BenchmarkRow[];
  validation: ValidationState;
  diagnosisReport: string | null;
  diagnosisProgress: number; // 0 = idle, 0..1 scanning, 1 done
  savedSlots: { name: string; savedAt: number }[];
  toasts: ToastMessage[];
  muted: boolean;
  quality: Quality;
  layerVisibility: LayerVisibility;
  heatmapMode: HeatmapMode;
  autoRotate: boolean;
  tutorial: TutorialState;
  flags: Record<string, number>;
}

/* ===================== Scene interfaces ===================== */

export interface ExplodeUiState {
  deviceId: string | null;
  open: boolean;
  amount: number;
  partKey: string | null;
}

export interface PracticeMasteryEntry {
  lessonId: string;
  title: string;
  takeaways: string[];
  masteredAt: string;
}

export interface LessonRuntimeSnapshot {
  active: boolean;
  lessonId: string | null;
  stepIndex: number;
  completedLesson: boolean;
  completedLessons: string[];
}

export interface SceneUiState {
  selectedDeviceId: string | null;
  selectedLinkId: string | null;
  selectedPacketId: number | null;
  interactionMode: InteractionMode;
  pendingConnectSourceId: string | null;
  focusHostId: string | null;
  chasePacketId: number | null;
  autoRotate: boolean;
  layerVisibility: LayerVisibility;
  heatmapMode: HeatmapMode;
  explodeDeviceId: string | null;
  explodeOpen: boolean;
  explodeAmount: number;
  explodePartKey: string | null;
  soloFlowId: string | null;
  particleFlowScale: number; // timeScale when running, 0 when sim paused — drives channel hero particle motion
  followSoloParticle: boolean; // camera follows the solo channel's traveling particle
  coachFocusDeviceIds?: string[]; // lesson coach golden beacon targets (no ground rings)
}

export interface SceneCallbacks {
  onDeviceClick: (id: string) => void;
  onLinkClick: (id: string) => void;
  onTokenClick: (id: number) => void;
  onGroundClick: (x: number, z: number) => void;
  onMoveDevice: (id: string, x: number, z: number) => void;
  onExplodePartClick?: (partKey: string | null) => void;
  onFlowChannelClick?: (flowId: string) => void;
  onHeroParticleClick?: (flowId: string) => void;
}
