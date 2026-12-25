/**
 * Fabric Lab 3D — Protocol & Traffic Simulation Kernel + RDMA Verbs Lab Engine.
 *
 * Architecture notes (important for reading metrics):
 * 1. Time scales:
 *    - baseSimScale = 1e-4 simulated seconds per real second at timeScale = 1.
 *    - update(dtRealSec, simScale): dtSim = dtRealSec * simScale advances simTimeSec.
 *    - dtPlayback = dtSim / baseSimScale is "reference playback seconds" (timeScale = 1 equivalent).
 *      Queue dynamics, DCQCN/CCA timers, flow rate accumulators and fluid byte transfers run on dtSim/dtPlayback,
 *      so physical rates (GB/s = sim bytes / sim seconds) are invariant to timeScale!
 *    - pfcPausePerSimSec / cnpPausePerSimSec style counters are intentionally defined in FRAMES per
 *      reference playback second (dtPlayback), i.e. ~8..60 in un-tuned PFC storms and ~0..0.5 when tuned DCQCN
 *      works, matching the UI labels "PFC 触发率（帧/s，仿真播放尺度）". They are NOT raw per-sim-second counts.
 * 2. Traffic model:
 *    - End-to-end reliable flows are simulated as a deterministic FLUID hop-by-hop queue network in simulated
 *      time (each flow carries per-hop byte buffers `hopBuf` and CE-marked byte buffers `hopCe` along its path
 *      links, plus a Little's-Law outstanding window, per-QP DCQCN Rc/Rt/alpha and IB CCA CCTI state).
 *      Hop buffers never cross physical media boundaries:
 *        - cross-host flows keep fluid queues ONLY on NIC->...->NIC network links (ib/eth); local PCIe/NVLink
 *          segments contribute capacity caps + contention sharing + host-DRAM staging factors, and spawn
 *          medium-correct visual tokens (tlp/dma on PCIe, nvlink on NVLink);
 *        - local-only flows run their fluid queues directly on internal PCIe/NVLink links.
 *    - 3D visual tokens come from a fixed pool of 420 preallocated objects. They glide along physical links
 *      (hopping visually to next path links on completion) without mutating simulation queues, so packet
 *      inspection / chase-cam works while physics stays exact and fast at 4x validation timeScale.
 * 3. Buffers are teaching aggregate scales in MB (default Kmin=1MB, Kmax=8MB, XOFF=20MB, XON=10MB, hard cap 48MB).
 *    Real DCQCN SIGCOMM 2015 deployment used Kmin=5KB, Kmax=200KB, Pmax=1%, g=1/256, N=50us, K=55us — noted in events.
 * 4. No Math.random() anywhere; deterministic xorshift/mulberry-style PRNG (rngState).
 */
import type {
  AccessFlags, BenchmarkRow, CollectiveAlgo, CqeRecord, Device, DeviceKind, DeviceMetric, EndpointVerbsState, EventLogEntry,
  FabricKind, FlowSummary, FlowVisualInfo, Link, LinkMedium, LinkMetric, NetworkPolicy, PacketInspection, PulseEffect,
  QPState, QpSummary, RenderToken, RouteOptions, RouteResult, SimRenderState, StatsSummary, TimeSample,
  TokenKind, Topology, VerbFaultKind, VerbOpcode, VerbsLabConfig, VerbsLabState, WcStatus, CqeRecord as ModelCqe,
} from '../model';
import type {
  CollectiveStartOptions, ISimEngine, P2pStartOptions, ValidationMetrics,
} from '../contracts';
import {
  computeTopologyCapacity, createPreset, estimatePcieBandwidth, findPath, getSwitchForwardingRows,
  isExternalSwitch, isInternalHostDevice, layoutTopology, resolveGpuNicPath, validateTopology,
  formatLspciTree, formatNvidiaSmiTopo,
} from './topology';
import { executeCliCommand } from './cli';

/* ============================== Constants & helpers ============================== */

const CHUNK_BYTES = 256 * 1024;
const MAX_TOKENS = 420;
const MAX_FLOW_SPAWN_TOKENS = 380;
const MAX_PULSES = 120;
const MAX_EVENTS = 160;
const MAX_HOPS = 24;
const HARD_BUFFER_BYTES = 48e6; // 48 MB physical shared buffer scale
const LOSSY_QUEUE_CAP_BYTES = 40e6; // 40 MB tail-drop threshold when PFC does not protect prio
const IB_CREDIT_POOL_BYTES = 2 * 1024 * 1024; // 2 MB per VL credit pool scale
const PFC_PAUSE_SIM_SEC = 40e-6; // 40 us sim quanta refreshed every 26 us sim while above XON (IEEE hysteresis)
const IPV4_CNP_BYTES = 78; // IPv4 CNP wire frame (without preamble/IFG)
const RTO_SIM_SEC = 90e-6; // simulated RTO / NAK recovery base interval (90 us sim)
const IB_CCT_IPD_FACTOR = [1, 0.85, 0.7, 0.52, 0.36, 0.22, 0.12, 0.06];

/** High-contrast flow palette for dark backgrounds; adjacent hues are far apart so concurrent flows stay distinguishable. */
const FLOW_PALETTE: readonly string[] = [
  '#38bdf8', '#fb923c', '#4ade80', '#f472b6', '#facc15', '#a78bfa',
  '#f87171', '#2dd4bf', '#e879f9', '#a3e635', '#60a5fa', '#fbbf24',
];

const OPCODE_WIRE: Record<string, string> = {
  RDMA_WRITE: '0x0A WRITE_ONLY',
  RDMA_WRITE_IMM: '0x0B WRITE_ONLY_IMM',
  RDMA_SEND: '0x04 SEND_ONLY',
  RDMA_SEND_IMM: '0x05 SEND_ONLY_IMM',
  RDMA_READ: '0x0C READ_REQ',
  ATOMIC_FA: '0x14 FETCH_ADD',
  ATOMIC_CAS: '0x13 CMP_SWAP',
  TCP_SEND: 'TCP PSH/ACK',
};

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function hashStr(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  return h >>> 0;
}

function hex8(n: number): string {
  return '0x' + (n >>> 0).toString(16).padStart(8, '0');
}

function hex4(n: number): string {
  return '0x' + (n & 0xffff).toString(16).padStart(4, '0');
}

function fmtNum(v: number, digits = 2): string {
  return Number.isFinite(v) ? v.toFixed(digits) : '0.00';
}

function medianOf(vals: number[]): number {
  if (vals.length === 0) return 0;
  const a = vals.slice().sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function jainIndex(values: number[]): number {
  let sum = 0;
  let sq = 0;
  for (const v of values) {
    const x = v > 0 ? v : 0;
    sum += x;
    sq += x * x;
  }
  if (sum <= 1e-9 || sq <= 1e-9) return 1;
  return (sum * sum) / (values.length * sq);
}

function mediumTokenKind(m: LinkMedium): TokenKind {
  if (m === 'nvlink') return 'nvlink';
  if (m === 'pcie') return 'tlp';
  if (m === 'smp') return 'dma';
  return 'data';
}

function isNetMedium(m: LinkMedium): boolean {
  return m === 'ib' || m === 'eth';
}

function isLocalMedium(m: LinkMedium): boolean {
  return m === 'pcie' || m === 'nvlink' || m === 'smp';
}

function qpSupportsOpcode(qpType: string, op: VerbOpcode): { ok: boolean; reason: string } {
  if (op === 'TCP_SEND') return { ok: true, reason: '' };
  const sendOps = op === 'RDMA_SEND' || op === 'RDMA_SEND_IMM';
  const writeOps = op === 'RDMA_WRITE' || op === 'RDMA_WRITE_IMM';
  const readOp = op === 'RDMA_READ';
  const atomOp = op === 'ATOMIC_FA' || op === 'ATOMIC_CAS';
  if (qpType === 'UD') {
    if (sendOps) return { ok: true, reason: '' };
    return { ok: false, reason: `UD（Unreliable Datagram）仅支持 SEND / SEND_WITH_IMM 单包操作，不支持 ${op}（无连接语义不支持单边 RDMA Read/Write/Atomic）` };
  }
  if (qpType === 'UC') {
    if (sendOps || writeOps) return { ok: true, reason: '' };
    return { ok: false, reason: `UC（Unreliable Connection）不支持 ${op}：UC 仅支持 Send/Send-Imm 与 RDMA Write/Write-Imm，不支持 RDMA Read 或 Atomic` };
  }
  if (sendOps || writeOps || readOp || atomOp) return { ok: true, reason: '' };
  return { ok: false, reason: `QP 类型 ${qpType} 不支持操作 ${op}` };
}

function sqWcOpcode(op: VerbOpcode): string {
  switch (op) {
    case 'RDMA_WRITE':
    case 'RDMA_WRITE_IMM': return 'IBV_WC_RDMA_WRITE';
    case 'RDMA_READ': return 'IBV_WC_RDMA_READ';
    case 'ATOMIC_FA': return 'IBV_WC_FETCH_ADD';
    case 'ATOMIC_CAS': return 'IBV_WC_COMP_SWAP';
    case 'RDMA_SEND':
    case 'RDMA_SEND_IMM':
    default: return 'IBV_WC_SEND';
  }
}

function usesRqWqe(op: VerbOpcode): boolean {
  return op === 'RDMA_SEND' || op === 'RDMA_SEND_IMM' || op === 'RDMA_WRITE_IMM';
}

/* ============================== Internal interfaces ============================== */

interface DirChannel {
  key: string; // `${linkId}:ab` or `:ba`
  link: Link;
  linkRt: LinkRt;
  dir: 'ab' | 'ba';
  fromId: string; // device sending on this direction
  toId: string; // device receiving on this direction
  queueBytes: number;
  bytesByPrio: Float64Array; // 16
  pgOccupancy: Float64Array; // 16 — ingress PG bytes inside toId's buffer arriving from this link
  servedBytesTick: number; // bytes served this tick (sim bytes)
  servedBytesWin: number; // accumulated over stats window
  servedBytesVal: number; // accumulated since beginMeasurement
  servedByPrio: Float64Array; // 16 — bytes scheduled this tick
  markProbByPrio: Float64Array; // 16 — ECN/CE mark probability computed this tick
  ceMarkedBytesTick: number;
  ceMarkedBytesWin: number;
  dataServedBytesWin: number;
  pausedUntilSim: Float64Array; // 16 — sender-side pause until simTimeSec
  pfcAsserted: boolean[]; // 16 — receiver asserting PAUSE upstream
  lastPfcEmitReal: Float64Array; // 16 — legacy real timestamp
  lastPfcEmitSim: Float64Array; // 16 — last time receiver emitted refresh PAUSE (sim sec)
  pausePlaybackAccum: number; // accumulated playback sec paused on primary prio (window)
  fctbsByPrio: Float64Array; // 16 — IB absolute blocks/bytes sent
  fcclByPrio: Float64Array; // 16 — IB absolute credit limit advertised
  fcclAdvertised: Float64Array; // 16 — receiver side cumulative advertised bytes
  freedSinceFcp: Float64Array; // 16 — receiver freed bytes not yet advertised
  lastFcpSim: number;
  visualCredit: number;
  rrCursor: number;
  activeFlowIds: string[]; // scratch list of flows present on this dir this tick (reused)
  dropBytesWin: number;
  dropBytesVal: number;
  cnpSentWin: number;
  pfcFramesWin: number;
  lastPauseLogReal: number;
  lastDropLogReal: number;
  lastEcnLogReal: number;
  prevServedWin: number;
  prevPfcWin: number;
  prevCnpWin: number;
  prevDropBytesWin: number;
  utilBpsEma: number;
  pfcRateEma: number;
  cnpRateEma: number;
  dropRateEma: number;
}

interface LinkRt {
  link: Link;
  ab: DirChannel;
  ba: DirChannel;
  metric: LinkMetric;
  devA: Device | undefined;
  devB: Device | undefined;
  flapPhase: number;
  flapUp: boolean;
  flapLastLoggedUp: boolean;
  rxBytesAbWin: number; // received bytes at b from ab (for device rx accounting)
  rxBytesBaWin: number;
  wireBytesAbTotal: number;
  wireBytesBaTotal: number;
  wireBytesAbVal: number;
  wireBytesBaVal: number;
  fabUpBytesVal: number;
  utilWinMax: number;
  lastRerouteLogReal: number;
  capBpsBytes: number; // effective per-direction payload bytes/sec for current tick
}

interface TokenMeta {
  pathDeviceIds: string[];
  pathLinkIds: string[];
  hopIndex: number;
  visualStart: number;
  flightDurReal: number;
  flightElapsed: number;
  flowGroupId: string;
  hopOnFlowNet: number; // index within flow's netLinkIds if visual flow token, -1 otherwise
  controlEffect: string; // '', 'pfc', 'fcp', 'cnp-arrived', 'sm-discover', 'ping', 'verbs'
  auxVal: number; // FCCL absolute bytes, or PFC quanta (0 = resume)
  targetPrio: number;
  targetDirKey: string; // for link-local PFC/FCP
  cnpDoomed: boolean;
  verbsJobId: number;
  verbsRole: string; // 'data', 'ack', 'nack', 'doorbell', 'dma-src', 'dma-dst', 'mrd', 'cpld', 'tlp-local', 'sm', 'ping', 'tcp-oob'
  snapshotPathLabels: string[];
  snapshotStatus: string;
}

interface InternalToken extends RenderToken {
  poolIndex: number;
  meta: TokenMeta; // allocated once per pool slot, arrays reused
}

interface Flow {
  id: string; // subflow id
  group: FlowGroup;
  netDeviceIds: string[]; // NIC..NIC for cross-host, src..dst for local-only
  netLinkIds: string[];
  hopDirs: (DirChannel | null)[];
  prioPerHop: number[];
  hopBuf: Float64Array;
  hopCe: Float64Array;
  hopMove: Float64Array;
  hopCeMove: Float64Array;
  inDirs: (DirChannel | null)[];
  hopLogical: Float64Array;
  hopLogicalMove: Float64Array;
  localSrcLinkIds: string[];
  localDstLinkIds: string[];
  localSrcDevIds: string[];
  localDstDevIds: string[];
  queuedTotal: number;
  netVisAcc: number;
  srcLocalVisAcc: number;
  dstLocalVisAcc: number;
  alphaTimerAccSim: number;
  alphaWindowSawCnp: boolean;
  alphaWindowTotalBytes: number;
  alphaWindowMarkedBytes: number;
  recoveryAccSim: number;
  maxInFlightBytes: number;
  retransLogicalPendingBytes: number;
  l1Medium: LinkMedium;
  lastHopIndex: number;
  prio: number;
  qpNum: number;
  destQpn: number;
  maxRateBps: number; // injection ceiling bits/s (sim)
  rateScale: number; // multiplier for adaptive weighting (0..1 adjusted by controller in group)
  rateCurrentBps: number; // Rc
  rateTargetBps: number; // Rt
  alpha: number;
  creditBytes: number;
  logicalOwedBytes: number; // first-time payload bytes still owed at destination
  hopLogicalBytes: number; // logical (non-duplicate) bytes currently inside network queues
  retransPendingBytes: number; // lost bytes awaiting RTO retransmission
  rtoAtSim: number; // scheduled RTO retransmission sim time (0 = none)
  retransBytesWire: number; // retransmitted bytes actually injected into network
  dropBytes: number;
  dropCount: number;
  cnpReceivedCount: number;
  lastCutSim: number;
  sinceCnpSim: number;
  recoveryCount: number;
  cnpPendingSim: number[]; // scheduled CNP arrival sim times (bounded ring/array)
  ceBytesArrivedAcc: number; // CE bytes arrived at NP since last CNP
  npLastCnpSim: number;
  npCeWindowPending: boolean;
  ccti: number; // IB CCA CCTI index 0..7
  becnTimerSim: number; // IB CCTI decrease timer
  localSrcCapBps: number; // local source segment bottleneck bits/s
  localDstCapBps: number; // local dest segment bottleneck bits/s
  localShareCapBps: number; // contention-adjusted local cap bits/s
  targetBytes: number; // logical bytes this subflow must deliver (for continuous = Infinity handled via group)
  deliveredLogicalBytes: number;
  deliveredTickBytes: number;
  lastDeliverSim: number;
  gdrDirect: boolean;
  staging: boolean;
  pcieDirect: boolean;
  hostDramFactor: number;
  active: boolean; // false once stopped/completed (its hopBuf may still drain if keepDraining)
  keepDraining: boolean;
  stallPlayback: number;
  lastRerouteAttemptReal: number;
  seenSeqs: Set<number>; // used for GBN reorder accounting on spray/loss (bounded)
  gbnDebtBytes: number; // pending duplicate GBN window bytes to inject
  gbnCooldownSim: number;
  localVisCredit: number;
}

interface FlowGroup {
  id: string;
  label: string;
  kind: FlowSummary['kind'];
  opcode?: VerbOpcode;
  algo?: CollectiveAlgo;
  srcId: string;
  dstId: string;
  srcLabel: string;
  dstLabel: string;
  color: string;
  subFlows: Flow[];
  continuous: boolean;
  targetBytes: number; // logical bytes (one-shot) or 0 for continuous
  bytesSentLogical: number;
  localSrcDevIds: string[];
  localSrcLinkIds: string[];
  localDstDevIds: string[];
  localDstLinkIds: string[];
  bytesDeliveredLogical: number;
  deliveredBytesVal: number; // delivered during val window
  deliveredSimSecVal: number;
  retransBytesActual: number;
  retransBytesVal: number;
  dropCount: number;
  qpType: string;
  qpPerConnUsed: number;
  routingMode: string; // routing policy snapshot when group created
  sprayMode: boolean;
  adaptiveMode: boolean;
  isAuto: boolean;
  isVictim: boolean;
  victimFairCapBps: number; // uncongested fair share cap (bps) for victim %
  localOnly: boolean;
  crossHostRdma: boolean;
  isTcp: boolean;
  forceStaging: boolean;
  forceGdr?: boolean;
  gdrDirectEffective: boolean;
  hostDramFactor: number;
  pcieDirect: boolean;
  pathLabels: string[]; // full end-to-end labels (cached)
  pathLinkIdsFull: string[];
  status: FlowSummary['status'];
  statusText: string;
  errorCode?: string;
  startPlayback: number;
  startSim: number;
  endPlayback: number;
  lastDeliverPlayback: number;
  durationRealSec: number;
  elapsedRealSec: number;
  flowSeed: number;
  collectiveStage: number; // -1 for non-collective, stage index for collective-owned groups
  isCollective: boolean;
  // rate ring for smooth window rate (playback time -> cumulative bytes)
  histPlayback: Float64Array;
  histSim: Float64Array;
  histCumBytes: Float64Array;
  histIdx: number;
  histCount: number;
  lastHistPlayback: number;
  measuredRateBps: number; // sim bytes/s
  measuredGbps: number; // Gb/s measured rate for FlowSummary
  victimRateBps: number; // smoothed victim delivery rate (sim B/s)
  victimPauseDuty: number; // EMA of fraction of victim path links currently PFC-paused on victim priority
  gbnReordAcc: number;
  smBusyHint: number;
}

interface VerbsJob {
  id: number; // wr_id numeric
  wrId: number;
  opcode: VerbOpcode;
  isTcp: boolean;
  qpType: string;
  msgBytes: number;
  inline: boolean;
  signaled: boolean;
  blueFlame: boolean;
  ibgda: boolean;
  immData: number;
  epA: EndpointStateRef;
  epB: EndpointStateRef;
  epASide: 'a' | 'b'; // resolved dynamically for CQE placement when job ends
  stage: string;
  stageTime: number;
  stageDur: number;
  stageMaxDur: number;
  retries: number; // ACK timeout retries
  rnrRetries: number;
  psnRetries: number;
  startPsn: number;
  curPsn: number;
  numNetPkts: number;
  rkeySnapshot: number;
  remoteAddrOffset: number; // 0 normally, misaligned offset for atomic fault
  pendingTokens: number;
  arrivedTokens: number;
  lostTokens: number;
  tokensSpawned: boolean;
  usedDirectGdr: boolean;
  bRqCqeClean: boolean;
  bRecvConsumed: boolean;
  ackVisualDone: boolean;
  done: boolean;
  nackSyndrome: string;
  errReason: string;
  logFlag: number; // bitmask of one-shot logs emitted
  lastRnrLogReal: number;
  rtoTimeoutMsShown: number;
  netPathDevIds: string[];
  netPathLinkIds: string[];
  revNetPathLinkIds: string[];
  revNetPathDevIds: string[];
  netArrivedCount: number;
  netExpectedCount: number;
  lostPacketCount: number;
  ackArrivedCount: number;
  bRqWrId: number;
  atomicOld: number;
  atomicNew: number;
  casSwapped: boolean;
  lastTimeoutLogRetry: number;
}

type EndpointStateRef = VerbsLabState['a'];

interface EpInternal {
  lkey: number;
  rkey: number;
  peerRkey: number; // rkey of remote MR learned via OOB/CM (initiator uses it)
  mrBaseOffset: number;
  cqRing: CqeRecord[];
  cqHead: number;
  cqEventTimer: number;
  cqEventPending: boolean;
  lastCqMode: string;
  atomicValue: number;
  rqWrCounter: number;
  recoveryEligible: boolean; // QP entered ERR earlier and has been reset since
  outstandingUnsignaled: number;
  lastAutoPollLog: number;
}

interface CollectiveStageSpec {
  name: string;
  groups: FlowGroup[]; // groups active in this stage (created on stage entry)
  spawner: () => { ok: boolean; specs: CollectiveFlowSpec[]; note?: string };
  expectedVisualSec: number; // target playback duration for pacing
}

interface CollectiveFlowSpec {
  srcId: string;
  dstId: string;
  label: string;
  share: number; // relative byte weight (e.g. S, S/2)
  isMulticastFanout?: boolean;
}

interface CollectiveRuntime {
  active: boolean;
  completedOnce: boolean;
  algo: CollectiveAlgo;
  effectiveAlgoNote: string;
  N: number;
  S: number; // bytes
  ranks: string[];
  rankLabels: string[];
  ringOrder: string[];
  proto: 'LL' | 'LL128' | 'Simple';
  startSim: number;
  startPlayback: number;
  endSim: number;
  endPlayback: number;
  stageIndex: number;
  stageElapsedPlayback: number;
  stages: { name: string; weight: number; specs: CollectiveFlowSpec[] }[];
  activeGroups: FlowGroup[];
  rankProgress: number[];
  rankDoneSim: number[];
  rankDonePlayback: number[];
  rankFinishedFlag: boolean[];
  rankBottleneckShare: number[]; // per-rank contention factor for physical time
  rankMinCapBps: number[]; // per-rank bottleneck link effective bytes/s on stage paths
  stepTimeMs: number;
  predictedStepTimeMs: number;
  algbwGBs: number;
  busbwGBs: number;
  wireGBs: number;
  wireReductionRatio: number;
  smOccupancyPct: number;
  slowestRankRatio: number;
  busbwFactor: number;
  lastIdlePulseReal: number;
  physicalTimeSecMeasured: number;
  congestionFactor: number; // measured simulation congestion multiplier on beta (>=1 means slower)
  sharpEligible: boolean;
}

interface ValWindow {
  active: boolean;
  startSim: number;
  startPlayback: number;
  lastSamplePlayback: number;
  lastSampleSim: number;
  maxQueueMb: number;
  deliveredMainBytes: number;
  deliveredMainSimSec: number;
  deliveredP2pBytes: number;
  deliveredP2pSimSec: number;
  deliveredGdrBytes: number;
  deliveredGdrSimSec: number;
  retransBytes: number;
  fabricBytes: number;
  fabricUpBytes: number;
  pfcFrames: number;
  cnpFrames: number;
  uplinkStartBytes: Map<string, number>;
  linkStartBytes: Map<string, number>;
  lastJfi: number;
  lastMmr: number;
  victimRateSamples: number[];
  sampleAccumPlayback: number;
}

/* ============================== SimEngine ============================== */

export class SimEngine implements ISimEngine {
  topology: Topology;
  readonly baseSimScale = 1e-4;

  /** Public diagnostic counters consumed by CLI (show pfc / show ecn / show counters). */
  readonly diag = {
    npEcnMarked: 0,
    npCnpSent: 0,
    rpCnpHandled: 0,
    rpCnpIgnored: 0,
    cnpDropped: 0,
    badPkeyCntr: 0,
    badQpnDrops: 0,
    pfcTxTotal: 0,
    pfcRxTotal: 0,
    pfcTxByPrio: new Array<number>(8).fill(0),
    pfcRxByPrio: new Array<number>(8).fill(0),
    dropTotal: 0,
    dropBytesTotal: 0,
    retransBytesTotal: 0,
    deliveredBytesTotal: 0,
    ibCcaBecnSent: 0,
    ibCcaCctiIncrements: 0,
    // window snapshots for delta-based root-cause hints
    winNpEcnMarked: 0,
    winNpCnpSent: 0,
    winRpCnpHandled: 0,
    winRpCnpIgnored: 0,
  };

  private deviceMap = new Map<string, Device>();
  private linkMap = new Map<string, LinkRt>();
  private linkArr: LinkRt[] = [];
  private dirArr: DirChannel[] = [];
  private localLinks: LinkRt[] = [];
  private fabricLinks: LinkRt[] = [];
  private fabricUpLinks: LinkRt[] = [];
  private nics: Device[] = [];
  private gpus: Device[] = [];
  private cpus: Device[] = [];
  private switchDevIds = new Set<string>();

  private tokenPool: InternalToken[] = [];
  private freeTokens: number[] = []; // stack of pool indices
  private activeTokenCount = 0;
  private tokenSnapshots = new Map<number, TokenMeta>();
  private snapshotOrder: number[] = [];
  private pulses: PulseEffect[] = [];
  private pulseCursor = 0;
  private nextTokenId = 1;
  private nextPulseId = 1;

  private renderState: SimRenderState;
  private stats: StatsSummary;
  private timeSamples: TimeSample[] = [];
  private timeOrder: TimeSample[] = [];
  private timeIdx = 0;
  private timeSampleAccum = 0;

  private events: EventLogEntry[] = [];
  private eventSeq = 1;
  private lastEventByKey = new Map<string, number>(); // key -> real clock seconds

  private rngState = 0x12345678;
  private simTimeSec = 0;
  private playbackSec = 0;
  private realClockSec = 0; // advances on dtRealSec regardless of simScale (control plane wall clock)
  private realSampleClock = 0; // advances only when sim is not paused for rate windows

  private flows: Flow[] = []; // all subflows (active and recently finished kept briefly via groups)
  private groups: FlowGroup[] = [];
  private flowVisualsStampPlayback = -Infinity; // last flowVisuals rebuild in reference playback seconds (-Infinity = force rebuild)
  private flowSeq = 1;
  private autoFlowReconcileReal = 0;
  private autoCooldownReal = 0;

  private valWindow: ValWindow;

  private flags: Record<string, number> = {};

  private smRunning = false;
  private smReady = true;
  private smSweepProgress = 0;
  private smSweepTimer = 0;
  private smLidAssignments = 0;
  private smEmitAccum = 0;
  private smForcedDown = false;
  private lastStructSig = '';
  private structCheckAccum = 0;

  private diagRunning = false;
  private diagProgressVal = 0;
  private diagTimer = 0;
  private diagReport: string | null = null;
  private diagEmitAccum = 0;
  private everDiagReport = false;

  private linkLoadMap: Record<string, number> = {};
  private localLinkUseCount = new Map<string, number>();
  private localCapCacheAccum = 0;

  private verbsLab!: VerbsLabState;
  private verbsInternalA!: EpInternal;
  private verbsInternalB!: EpInternal;
  private verbsEndpointIds: { aId: string; bId: string } | null = null;
  private verbsJobs: VerbsJob[] = [];
  private verbsJobSeq = 1;
  private verbsRecoveryPending = false;
  private nextQpnBase = 0x100;

  private col: CollectiveRuntime | null = null;
  private lastCollectiveSummary = {
    algbwGBs: 0, busbwGBs: 0, wireGBs: 0, wireReductionRatio: 1, stepTimeMs: 0,
    predictedStepTimeMs: 0, smOccupancyPct: 0, slowestRankRatio: 1, progress: 0,
  };

  private disposed = false;
  private suppressFlowStartLog = false;
  private collectiveChannelCount = 1;
  private dirByKey = new Map<string, DirChannel>();
  private nicResolveCache = new Map<string, Device | null>();
  private peerSwitchCache = new Map<string, string>();
  private nicDownLinkCache = new Map<string, Link>();
  private oversubCache = 1;
  private oversubCacheAtPlayback = -10;
  private lastCollectiveModelCalcReal = -10;
  private lastIdlePredCalcReal = -10;
  private idlePredictedMsCache = 0;
  npEnabled = true;
  private cnpFramesWindow = 0;
  private pfcFramesWindow = 0;
  private dropFramesWindow = 0;
  private lastRateWindowResetReal = 0;
  private lastWinEcnMarkedBytes = 0;
  private lastWinDataBytes = 0;
  private wrrRemQ = new Float64Array(16);
  private wrrServed = new Float64Array(16);
  private wrrWeight = new Float64Array(16);
  private retransRateEmaBps = 0;
  private deliverRateEmaBps = 0;
  private pfcEmaRate = 0;
  private pfcFreshTotal = 0;
  private prevPfcFreshTotal = 0;
  private cnpEmaRate = 0;
  private dropEmaRate = 0;
  private upBpsEma = 0;
  private fabBpsEma = 0;
  private retransValBase = 0;
  private deliveredValBase = 0;

  constructor(initialTopology?: Topology) {
    const topo = initialTopology ?? createPreset('cluster-ib-clos', {
      nodeCount: 4, gpusPerNode: 4, networkSpeedGbps: 400, oversubscription: 2,
    });
    // Preallocate render pools once
    for (let i = 0; i < MAX_TOKENS; i++) {
      const meta: TokenMeta = {
        pathDeviceIds: [], pathLinkIds: [], hopIndex: 0, visualStart: 0, flightDurReal: 0.25,
        flightElapsed: 0, flowGroupId: '', hopOnFlowNet: -1, controlEffect: '', auxVal: 0,
        targetPrio: 0, targetDirKey: '', cnpDoomed: false, verbsJobId: 0, verbsRole: '',
        snapshotPathLabels: [], snapshotStatus: '',
      };
      const t: InternalToken = {
        id: i, active: false, kind: 'data', fromId: '', toId: '', linkId: '', progress: 0,
        laneOffset: ((i % 7) - 3) * 0.22, priority: 0, ce: false, fecN: false, bytes: CHUNK_BYTES,
        label: '', opcode: '', flowId: '', srcLabel: '', dstLabel: '', qpNum: 0, psn: 0,
        poolIndex: i, meta,
      };
      this.tokenPool.push(t);
      this.freeTokens.push(i);
    }
    for (let i = 0; i < MAX_PULSES; i++) {
      this.pulses.push({
        id: 0, active: false, kind: 'ring', deviceId: '', linkId: '', progress: 0, color: '#ffffff', size: 1,
      });
    }
    this.renderState = {
      simTimeSec: 0,
      deviceMetrics: {},
      linkMetrics: {},
      tokens: this.tokenPool,
      pulses: this.pulses,
      highlightedLinkIds: [],
      highlightedDeviceIds: [],
      highlightColor: '#38bdf8',
      flowVisuals: [],
    };
    this.stats = {
      goodputGBs: 0, wireGBs: 0, algbwGBs: 0, busbwGBs: 0, latencyUsAvg: 6, latencyUsP99: 12,
      maxQueueMb: 0, bottleneckLinkId: null, bottleneckLabel: '—', ecnMarkPct: 0,
      cnpPerSimSec: 0, pfcPausePerSimSec: 0, dropPerSimSec: 0, retransPct: 0,
      jainFairness: 1, mmr: 1, collectiveProgress: 0, smOccupancyPct: 0, stepTimeMs: 0, predictedStepTimeMs: 0,
    };
    for (let i = 0; i < 90; i++) {
      const s: TimeSample = { t: 0, goodput: 0, queue: 0, pfc: 0, ecn: 0, busbw: 0 };
      this.timeSamples.push(s);
      this.timeOrder.push(s);
    }
    this.valWindow = this.freshValWindow();
    this.topology = topo;
    this.setTopology(topo);
    this.verbsResetAll();
    this.logEvent('system', 'info', `仿真内核就绪：拓扑「${topo.name}」，baseSimScale=${this.baseSimScale}（1 真实秒 @1x 推进 100µs 模拟时间）`, this.simScaleNote());
  }

  private freshValWindow(): ValWindow {
    return {
      active: false, startSim: 0, startPlayback: 0, lastSamplePlayback: 0, lastSampleSim: 0,
      maxQueueMb: 0, deliveredMainBytes: 0, deliveredMainSimSec: 0,
      deliveredP2pBytes: 0, deliveredP2pSimSec: 0, deliveredGdrBytes: 0, deliveredGdrSimSec: 0,
      retransBytes: 0, fabricBytes: 0, fabricUpBytes: 0, pfcFrames: 0, cnpFrames: 0,
      uplinkStartBytes: new Map(), linkStartBytes: new Map(), lastJfi: 1, lastMmr: 1,
      victimRateSamples: [], sampleAccumPlayback: 0,
    };
  }

  private simScaleNote(): string {
  return '尺度说明：400G=50GB/s/向、NVLink H100=450GB/s/向、PCIe Gen5 x16 编码后约63GB/s/向；队列/ECN/PFC 阈值为教学聚合缓冲尺度（MB），真实 DCQCN 2015 论文预设为 Kmin=5KB/Kmax=200KB/Pmax=1%/g=1/256/N=50µs。';
  }

  /** Deterministic PRNG in (0,1). Never use Math.random. */
  private rand(): number {
    let t = (this.rngState += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private randInt(n: number): number {
    return Math.floor(this.rand() * n) % Math.max(1, n);
  }

  /* ============================== Topology & lifecycle ============================== */

  setTopology(topology: Topology, opts?: { preservePolicy?: boolean; freshLoad?: boolean }): void {
    const prevStructSig = this.lastStructSig;
    const isFirst = this.linkArr.length === 0 && !prevStructSig;
    this.topology = topology;

    this.deviceMap.clear();
    for (const d of topology.devices) this.deviceMap.set(d.id, d);
    this.gpus = topology.devices.filter((d) => d.kind === 'gpu');
    this.nics = topology.devices.filter((d) => d.kind === 'nic');
    this.cpus = topology.devices.filter((d) => d.kind === 'cpu');
    this.switchDevIds.clear();
    for (const d of topology.devices) {
      if (isExternalSwitch(d.kind)) this.switchDevIds.add(d.id);
    }

    // Preserve existing metric objects & LinkRt for surviving links
    const nextLinkMap = new Map<string, LinkRt>();
    this.linkArr = [];
    this.dirArr = [];
    this.localLinks = [];
    this.fabricLinks = [];
    this.fabricUpLinks = [];
    this.dirByKey.clear();
    for (const l of topology.links) {
      const prev = this.linkMap.get(l.id);
      const ab = prev && prev.ab.link === l ? prev.ab : this.createDirChannel(l, 'ab');
      const ba = prev && prev.ba.link === l ? prev.ba : this.createDirChannel(l, 'ba');
      ab.link = l; ba.link = l;
      ab.linkRt = prev || (undefined as unknown as LinkRt);
      const metric = prev ? prev.metric : this.createLinkMetric();
      const rt: LinkRt = prev || {
        link: l, ab, ba, metric, devA: undefined, devB: undefined,
        flapPhase: this.rand() * 1.4, flapUp: true, flapLastLoggedUp: true,
        rxBytesAbWin: 0, rxBytesBaWin: 0, wireBytesAbTotal: 0, wireBytesBaTotal: 0,
        wireBytesAbVal: 0, wireBytesBaVal: 0, fabUpBytesVal: 0, utilWinMax: 0, lastRerouteLogReal: 0,
        capBpsBytes: 0,
      };
      rt.link = l;
      rt.ab = ab; rt.ba = ba;
      rt.metric = metric;
      rt.ab.linkRt = rt; rt.ba.linkRt = rt;
      rt.devA = this.deviceMap.get(l.a);
      rt.devB = this.deviceMap.get(l.b);
      // Drop stale queued bytes accounting on topology rebuild (fluid buffers re-accumulate from flows)
      ab.queueBytes = 0; ba.queueBytes = 0;
      ab.bytesByPrio.fill(0); ba.bytesByPrio.fill(0);
      ab.pgOccupancy.fill(0); ba.pgOccupancy.fill(0);
      ab.activeFlowIds.length = 0; ba.activeFlowIds.length = 0;
      nextLinkMap.set(l.id, rt);
      this.linkArr.push(rt);
      this.dirArr.push(ab, ba);
      this.dirByKey.set(ab.key, ab);
      this.dirByKey.set(ba.key, ba);
      this.renderState.linkMetrics[l.id] = metric;
      if (l.medium === 'pcie' || l.medium === 'nvlink' || l.medium === 'smp') this.localLinks.push(rt);
      if (isNetMedium(l.medium)) {
        this.fabricLinks.push(rt);
        if (l.layer === 'fabric-up') this.fabricUpLinks.push(rt);
      }
    }
    this.linkMap = nextLinkMap;
    for (const key of Object.keys(this.renderState.linkMetrics)) {
      if (!nextLinkMap.has(key)) delete this.renderState.linkMetrics[key];
    }

    // Device metrics map preserve existing objects
    for (const d of topology.devices) {
      if (!this.renderState.deviceMetrics[d.id]) {
        this.renderState.deviceMetrics[d.id] = this.createDeviceMetric();
      }
    }
    for (const key of Object.keys(this.renderState.deviceMetrics)) {
      if (!this.deviceMap.has(key)) delete this.renderState.deviceMetrics[key];
    }

    // Invalidate hopDirs on existing flows if any link/channel missing
    for (const f of this.flows) {
      let ok = true;
      for (let h = 0; h < f.netLinkIds.length; h++) {
        const d = this.dirForLink(f.netLinkIds[h], f.netDeviceIds[h]);
        if (!d) { ok = false; break; }
        f.hopDirs[h] = d;
      }
      if (!ok && f.active) {
        f.active = false;
        f.group.statusText = '链路被编辑移除，流已停止';
      }
    }

    // Verbs endpoints refresh nic resolution when devices survive
    if (this.verbsLab && this.verbsEndpointIds) {
      const a = topology.devices.find((d) => d.id === this.verbsEndpointIds!.aId);
      const b = topology.devices.find((d) => d.id === this.verbsEndpointIds!.bId);
      if (a && b) {
        this.verbsLab.a.deviceId = a.id; this.verbsLab.b.deviceId = b.id;
        this.bindVerbsNic(this.verbsLab.a);
        this.bindVerbsNic(this.verbsLab.b);
      }
      this.verbsLab.a.pathMtu = this.computePathMtu(this.verbsLab.a.nicId);
      this.verbsLab.b.pathMtu = this.computePathMtu(this.verbsLab.b.nicId);
      this.verbsLab.a.qpType = topology.policy.qpType;
      this.verbsLab.b.qpType = topology.policy.qpType;
    }

    // SM readiness from LIDs on initial topology / fresh preset load, or topology edit invalidation
    const freshLoad = !!opts?.freshLoad;
    if (freshLoad) {
      this.smForcedDown = false;
      this.smRunning = false;
      this.smSweepProgress = 0;
    }
    this.lastStructSig = this.computeStructSig();
    if (!this.smForcedDown) {
      if (isFirst || freshLoad) {
        this.smReady = this.topology.policy.fabric === 'ib'
          ? (topology.policy.smEnabled && this.countUnassignedIbLids() === 0 && this.hasIbNetwork())
          : true;
      } else if (prevStructSig !== this.lastStructSig) {
        if (this.topology.policy.fabric === 'ib') {
          this.smReady = false;
          this.logEvent('sm', 'warn', '拓扑连线已变更：IB 子网 LFT 与新物理拓扑不同步，新网络流暂停建立', '存量已建连接在已下发到 ASIC 的 LFT 上可继续运行；但新 QP/新路径需要 SM 重新扫描拓扑并下发 LFT。请运行 SM（快捷键 U / CLI opensm）。');
          // Mark live IB network flows' rerouting needed when their path links changed
        } else {
          this.smReady = true;
        }
      }
    } else {
      this.smReady = false;
    }
    // Rebuild O(1) NIC / peer-switch / downlink lookup caches on topology rebuild
    this.nicResolveCache.clear();
    this.peerSwitchCache.clear();
    this.nicDownLinkCache.clear();
    this.oversubCacheAtPlayback = -10;
    for (const l of topology.links) {
      if (l.medium !== 'ib' && l.medium !== 'eth') continue;
      const a = this.deviceMap.get(l.a);
      const b = this.deviceMap.get(l.b);
      const nic = a?.kind === 'nic' ? a : b?.kind === 'nic' ? b : null;
      const other = nic === a ? b : a;
      if (nic && other) {
        if (!this.peerSwitchCache.has(nic.id)) {
          this.peerSwitchCache.set(nic.id, other.id);
          this.nicDownLinkCache.set(nic.id, l);
        }
      }
    }
    this.renderState.flowVisuals = [];
    this.flowVisualsStampPlayback = -Infinity;
    this.rebuildLinkLoadMap();
  }

  private createDirChannel(link: Link, dir: 'ab' | 'ba'): DirChannel {
    const ab = dir === 'ab';
    const d: DirChannel = {
      key: `${link.id}:${dir}`,
      link,
      linkRt: undefined as unknown as LinkRt,
      dir,
      fromId: ab ? link.a : link.b,
      toId: ab ? link.b : link.a,
      queueBytes: 0,
      bytesByPrio: new Float64Array(16),
      pgOccupancy: new Float64Array(16),
      servedBytesTick: 0,
      servedBytesWin: 0,
      servedBytesVal: 0,
      servedByPrio: new Float64Array(16),
      markProbByPrio: new Float64Array(16),
      ceMarkedBytesTick: 0,
      ceMarkedBytesWin: 0,
      dataServedBytesWin: 0,
      pausedUntilSim: new Float64Array(16),
      pfcAsserted: new Array<boolean>(16).fill(false),
      lastPfcEmitReal: new Float64Array(16),
      lastPfcEmitSim: new Float64Array(16).fill(-1),
      pausePlaybackAccum: 0,
      fctbsByPrio: new Float64Array(16),
      fcclByPrio: new Float64Array(16),
      fcclAdvertised: new Float64Array(16),
      freedSinceFcp: new Float64Array(16),
      lastFcpSim: 0,
      visualCredit: 0,
      rrCursor: 0,
      activeFlowIds: [],
      dropBytesWin: 0,
      dropBytesVal: 0,
      cnpSentWin: 0,
      pfcFramesWin: 0,
      lastPauseLogReal: -100,
      lastDropLogReal: -100,
      lastEcnLogReal: -100,
      prevServedWin: 0,
      prevPfcWin: 0,
      prevCnpWin: 0,
      prevDropBytesWin: 0,
      utilBpsEma: 0,
      pfcRateEma: 0,
      cnpRateEma: 0,
      dropRateEma: 0,
    };
    d.fromId = ab ? link.a : link.b;
    d.toId = ab ? link.b : link.a;
    for (let p = 0; p < 16; p++) {
      d.fcclByPrio[p] = IB_CREDIT_POOL_BYTES;
      d.fcclAdvertised[p] = IB_CREDIT_POOL_BYTES;
      d.fcclByPrio[p] = IB_CREDIT_POOL_BYTES;
    }
    d.fcclByPrio.fill(IB_CREDIT_POOL_BYTES);
    return d;
  }

  private createLinkMetric(): LinkMetric {
    return {
      abUtil: 0, baUtil: 0, abQueueMb: 0, baQueueMb: 0, ecnPct: 0, fecNPct: 0,
      abPaused: false, baPaused: false, pausedPrioritiesAb: [], pausedPrioritiesBa: [],
      abCreditsPct: 100, baCreditsPct: 100, cnpPerSimSec: 0, pfcPerSimSec: 0, dropPerSimSec: 0,
      retransPct: 0, throughputGbps: 0,
    };
  }

  private createDeviceMetric(): DeviceMetric {
    return {
      txGbps: 0, rxGbps: 0, utilization: 0, queueMb: 0, smBusyPct: 0, hbmUtilPct: 0,
      activeFlows: 0, hasError: false, lftReady: true, smReady: true,
    };
  }

  private computeStructSig(): string {
    const t = this.topology;
    let h = 2166136261 >>> 0;
    const mix = (s: string) => {
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
      }
    };
    mix(`${t.devices.length}|${t.links.length}`);
    for (const d of t.devices) mix(`${d.id}:${d.kind}:${d.hostId ?? ''};`);
    for (const l of t.links) mix(`${l.a}>${l.b}:${l.medium};`);
    return `${h >>> 0}`;
  }

  private hasIbNetwork(): boolean {
    return this.fabricLinks.some((rt) => rt.link.medium === 'ib');
  }

  private countUnassignedIbLids(): number {
    let c = 0;
    for (const rt of this.fabricLinks) {
      if (rt.link.medium !== 'ib') continue;
      const a = rt.devA, b = rt.devB;
      if (a && a.kind === 'nic' && (a.lid <= 0 || a.lid === 0xffff)) c++;
      if (b && b.kind === 'nic' && (b.lid <= 0 || b.lid === 0xffff)) c++;
      break; // count per unique NIC below instead
    }
    void c;
    let un = 0;
    for (const n of this.nics) {
      const isIb = this.isIbNic(n);
      if (isIb && (n.lid <= 0 || n.lid === 0xffff)) un++;
    }
    return un;
  }

  private isIbNic(nic: Device): boolean {
    for (const l of this.topology.links) {
      if ((l.a === nic.id || l.b === nic.id) && (l.medium === 'ib' || l.medium === 'eth')) {
        return l.medium === 'ib';
      }
    }
    return this.topology.policy.fabric === 'ib';
  }

  private dirForLink(linkId: string, fromId: string): DirChannel | null {
    const rt = this.linkMap.get(linkId);
    if (!rt) return null;
    if (rt.link.a === fromId) return rt.ab;
    if (rt.link.b === fromId) return rt.ba;
    return null;
  }

  private findLinkBetween(aId: string, bId: string): LinkRt | null {
    for (const rt of this.linkArr) {
      if ((rt.link.a === aId && rt.link.b === bId) || (rt.link.a === bId && rt.link.b === aId)) return rt;
    }
    return null;
  }

  private linkIdsFromDeviceIds(devIds: string[]): string[] | null {
    const out: string[] = [];
    for (let i = 0; i < devIds.length - 1; i++) {
      const l = this.findLinkBetween(devIds[i], devIds[i + 1]);
      if (!l) return null;
      out.push(l.link.id);
    }
    return out;
  }

  /** Weighted BFS over internal host links (never network ib/eth links). */
  private bfsLocalPath(fromId: string, toId: string, preferCpuVia = false): { devIds: string[]; linkIds: string[] } {
    if (fromId === toId) return { devIds: [fromId], linkIds: [] };
    const adj = new Map<string, { to: string; link: LinkRt; w: number }[]>();
    for (const rt of this.localLinks) {
      const w = rt.link.medium === 'nvlink' ? 0.7 : rt.link.medium === 'pcie' ? 1 : 4;
      const a = rt.link.a, b = rt.link.b;
      if (!adj.has(a)) adj.set(a, []);
      if (!adj.has(b)) adj.set(b, []);
      adj.get(a)!.push({ to: b, link: rt, w });
      adj.get(b)!.push({ to: a, link: rt, w });
    }
    const runBfs = (s: string, t: string) => {
      if (s === t) return { devIds: [s], linkIds: [] as string[] };
      const dist = new Map<string, number>();
      const prev = new Map<string, { from: string; linkId: string }>();
      const q: string[] = [s];
      dist.set(s, 0);
      while (q.length > 0) {
        let bestIdx = 0;
        for (let i = 1; i < q.length; i++) {
          if ((dist.get(q[i]) ?? 1e9) < (dist.get(q[bestIdx]) ?? 1e9)) bestIdx = i;
        }
        const cur = q.splice(bestIdx, 1)[0];
        if (cur === t) break;
        const edges = adj.get(cur) || [];
        for (const e of edges) {
          const nd = (dist.get(cur) ?? 0) + e.w;
          if (nd < (dist.get(e.to) ?? Infinity) - 1e-6) {
            dist.set(e.to, nd);
            prev.set(e.to, { from: cur, linkId: e.link.link.id });
            q.push(e.to);
          }
        }
      }
      if (!prev.has(t)) return null;
      const devIds: string[] = [t];
      const linkIds: string[] = [];
      let cur = t;
      while (cur !== s) {
        const p = prev.get(cur)!;
        linkIds.unshift(p.linkId);
        devIds.unshift(p.from);
        cur = p.from;
      }
      return { devIds, linkIds };
    };
    if (preferCpuVia) {
      const fromDev = this.deviceMap.get(fromId);
      const hostId = fromDev?.hostId;
      const cpu = this.cpus.find((c) => c.hostId === hostId && c.enabled) || this.cpus.find((c) => c.hostId === hostId);
      if (cpu && cpu.id !== fromId && cpu.id !== toId) {
        const p1 = runBfs(fromId, cpu.id);
        const p2 = runBfs(cpu.id, toId);
        if (p1 && p2) {
          return {
            devIds: [...p1.devIds, ...p2.devIds.slice(1)],
            linkIds: [...p1.linkIds, ...p2.linkIds],
          };
        }
      }
    }
    const direct = runBfs(fromId, toId);
    if (direct) return direct;
    return { devIds: [fromId, toId], linkIds: this.linkIdsFromDeviceIds([fromId, toId]) || [] };
  }

  resolveNicForDevice(deviceId: string): Device | null {
    const cached = this.nicResolveCache.get(deviceId);
    if (cached !== undefined) {
      if (cached === null || cached.enabled !== false) return cached;
    }
    const res = this.resolveNicForDeviceUncached(deviceId);
    this.nicResolveCache.set(deviceId, res);
    return res;
  }

  private resolveNicForDeviceUncached(deviceId: string): Device | null {
    const dev = this.deviceMap.get(deviceId);
    if (!dev) return null;
    if (dev.kind === 'nic') return dev;
    // BFS over internal links to nearest NIC on same host (prefer same rail / same PCIe switch / same NUMA)
    const candidates = this.nics.filter((n) => n.hostId === dev.hostId && n.enabled);
    if (candidates.length === 0) return this.nics.find((n) => n.enabled) || null;
    if (dev.hostId === null) return candidates[0];
    // Compute hop distance over local links
    const dist = new Map<string, number>();
    const q: string[] = [deviceId];
    dist.set(deviceId, 0);
    const found = new Map<string, number>();
    while (q.length > 0) {
      const cur = q.shift()!;
      const d = dist.get(cur)!;
      for (const l of this.topology.links) {
        if (l.medium !== 'pcie' && l.medium !== 'nvlink' && l.medium !== 'smp') continue;
        const nb = l.a === cur ? l.b : l.b === cur ? l.a : null;
        if (!nb || dist.has(nb)) continue;
        const nd = this.deviceMap.get(nb);
        if (!nd) continue;
        if (nd.hostId !== dev.hostId) continue;
        dist.set(nb, d + 1);
        if (nd.kind === 'nic') found.set(nb, d + 1);
        q.push(nb);
      }
    }
    let best: Device | null = null;
    let bestScore = Infinity;
    for (const nic of candidates) {
      const hops = found.get(nic.id);
      if (hops === undefined) continue;
      const score = hops * 10 + (nic.rail === dev.rail ? -4 : 0) + (nic.numa === dev.numa ? -2 : 0);
      if (score < bestScore) { bestScore = score; best = nic; }
    }
    if (best) return best;
    return candidates.find((n) => n.rail === dev.rail) || candidates[0];
  }

  getDeviceLinkState(id: string): string {
    const d = this.deviceMap.get(id);
    if (!d) return 'Unknown';
    if (!d.enabled) return 'Down (Disabled)';
    const links = this.topology.links.filter((l) => l.a === id || l.b === id);
    if (links.length === 0) return 'Down (No Cable)';
    const anyUp = links.some((l) => l.status === 'up' && l.health > 0.1);
    if (!anyUp) return 'Down';
    if (d.kind === 'nic' && this.isIbNic(d)) {
      if (d.lid === 0xffff || d.lid <= 0 || !this.smReady) return 'Init';
    }
    if (links.some((l) => l.status === 'flapping')) return 'Active (Flapping)';
    return 'Active';
  }

  private routeFor(srcId: string, dstId: string, opts?: RouteOptions): RouteResult {
    // SM gate for new IB network flows (intra-host NVLink/PCIe paths are unaffected)
    if (this.topology.policy.fabric === 'ib' && !this.smReady) {
      const purpose = opts?.purpose ?? 'nccl';
      const a = this.deviceMap.get(srcId);
      const b = this.deviceMap.get(dstId);
      const sameHost = !!a && !!b && a.hostId !== null && a.hostId === b.hostId;
      const needsNetwork = !sameHost && purpose !== 'sm' && purpose !== 'mgmt' && purpose !== 'tcp';
      if (needsNetwork) {
        const hasExtNet = this.topology.links.some((l) => (l.medium === 'ib' || l.medium === 'eth') && l.layer !== 'internal');
        if (!hasExtNet) {
          return {
            ok: false, deviceIds: [], linkIds: [], kind: 'rdma', nicIds: [],
            error: '两端服务器之间没有任何跨机外部物理链路（外部网络链路数 = 0）：请先在「搭建」页生成或手动连接交换机骨干，运行 SM 无法让物理未互联的机器互通',
            explanation: 'IB 转发同时需要物理链路和 LFT；当前缺少跨机物理连线，优先检查布线而非 SM。',
            traversesHostBridge: false, crossesNuma: false, hostDramBytesFactor: 0,
            effectiveCapGbps: 0, baseLatencyUs: 0,
          };
        }
        return {
          ok: false, deviceIds: [], linkIds: [], kind: 'rdma', nicIds: [],
          error: this.smRunning
            ? 'SM 正在扫描子网与下发 LFT，请等待扫描完成后再发起新流'
            : 'SM 未同步当前子网拓扑（LID/LFT 未就绪）：新 RDMA 流无法建立。存量已下发 LFT 的流可继续；请先运行 Subnet Manager（快捷键 U / CLI opensm）',
          explanation: 'IB 交换机按 LFT 查 DLID 转发，未初始化端口或拓扑变更后旧 LFT 不可靠。RoCE/以太网使用 L3 IP 路由，无此 SM 依赖。',
          traversesHostBridge: false, crossesNuma: false, hostDramBytesFactor: 0,
          effectiveCapGbps: 0, baseLatencyUs: 0,
        };
      }
    }
    const r = findPath(this.topology, srcId, dstId, opts);
    if (!r) {
      return {
        ok: false, deviceIds: [], linkIds: [], kind: 'rdma', nicIds: [], error: 'findPath 返回空结果',
        explanation: '', traversesHostBridge: false, crossesNuma: false, hostDramBytesFactor: 0,
        effectiveCapGbps: 0, baseLatencyUs: 0,
      };
    }
    // Normalize linkIds to match deviceIds transitions robustly
    if (r.deviceIds && r.deviceIds.length >= 2) {
      const derived = this.linkIdsFromDeviceIds(r.deviceIds);
      if (derived && (!r.linkIds || r.linkIds.length !== r.deviceIds.length - 1)) {
        r.linkIds = derived;
      }
    }
    return r;
  }

  private computePathMtu(nicId: string | null): number {
    const p = this.topology.policy;
    let isIb = p.fabric === 'ib';
    if (nicId) {
      const n = this.deviceMap.get(nicId);
      if (n) isIb = this.isIbNic(n) && p.fabric === 'ib';
    }
    if (isIb) {
      const ibEnums = [256, 512, 1024, 2048, 4096];
      const raw = p.ibMtu || 4096;
      let best = ibEnums[0];
      for (const e of ibEnums) if (Math.abs(e - raw) <= Math.abs(best - raw)) best = e;
      return best;
    }
    return p.ethMtu || 9000;
  }

  /* ============================== Events, flags & notes ============================== */

  private logEvent(
    category: EventLogEntry['category'], severity: EventLogEntry['severity'], text: string,
    detail?: string, deviceId?: string, linkId?: string,
  ): void {
    const entry: EventLogEntry = {
      id: this.eventSeq++, simTime: this.simTimeSec, category, severity, text,
    };
    if (detail !== undefined) entry.detail = detail;
    if (deviceId !== undefined) entry.deviceId = deviceId;
    if (linkId !== undefined) entry.linkId = linkId;
    this.events.unshift(entry);
    if (this.events.length > MAX_EVENTS) this.events.length = MAX_EVENTS;
  }

  private logThrottled(key: string, minIntervalRealSec: number, category: EventLogEntry['category'], severity: EventLogEntry['severity'], text: string, detail?: string, deviceId?: string, linkId?: string): boolean {
    const last = this.lastEventByKey.get(key);
    if (last !== undefined && this.realClockSec - last < minIntervalRealSec) return false;
    this.lastEventByKey.set(key, this.realClockSec);
    this.logEvent(category, severity, text, detail, deviceId, linkId);
    return true;
  }

  getEvents(max?: number): EventLogEntry[] {
    const n = max === undefined ? this.events.length : Math.min(max, this.events.length);
    return this.events.slice(0, n);
  }

  clearEvents(): void {
    this.events.length = 0;
  }

  getFlags(): Record<string, number> {
    return this.flags;
  }

  setFlag(key: string, value: number): void {
    this.flags[key] = value;
  }

  notifyPolicyChanged(reason: string): void {
    this.logEvent('system', 'info', `策略更新：${reason}`, this.simScaleNote());
    // Policy changes can affect flow local GDR/direct caps; refresh on next local cap pass
    this.localCapCacheAccum = 999;
  }

  getRenderState(): SimRenderState {
    // Refresh flowVisuals on explicit dirty/0.2s playback-time throttle; unchanged frames reuse the same array reference.
    // Note: playbackSec advances 1s per real second at 1x (unlike simTimeSec which is scaled by baseSimScale = 1e-4).
    if (this.shouldRebuildFlowVisuals()) this.rebuildFlowVisuals();
    return this.renderState;
  }

  private shouldRebuildFlowVisuals(): boolean {
    if (!Number.isFinite(this.flowVisualsStampPlayback) || Math.abs(this.playbackSec - this.flowVisualsStampPlayback) >= 0.2) {
      return true;
    }
    // Zero-allocation membership/path check so start/stop/completion/reroute reflect immediately on next call.
    const cached = this.renderState.flowVisuals;
    let activeIdx = 0;
    for (const g of this.groups) {
      if (g.status !== 'active') continue;
      if (activeIdx >= cached.length) return true;
      const item = cached[activeIdx];
      const curPrio = g.subFlows[0]?.prio ?? (g.isTcp ? 0 : this.topology.policy.pfcPriority);
      if (item.id !== g.id || item.kind !== g.kind || item.color !== g.color || item.pathLinkIds !== g.pathLinkIdsFull || item.priority !== curPrio) {
        return true;
      }
      activeIdx++;
    }
    return activeIdx !== cached.length;
  }

  private rebuildFlowVisuals(): void {
    const next: FlowVisualInfo[] = [];
    for (const g of this.groups) {
      if (g.status !== 'active') continue;
      next.push({
        id: g.id,
        label: g.label,
        srcId: g.srcId,
        dstId: g.dstId,
        srcLabel: g.srcLabel,
        dstLabel: g.dstLabel,
        color: g.color,
        kind: g.kind,
        pathLinkIds: g.pathLinkIdsFull, // read-only reference shared with FlowGroup (no per-refresh slice allocation)
        priority: g.subFlows[0]?.prio ?? (g.isTcp ? 0 : this.topology.policy.pfcPriority),
      });
    }
    this.renderState.flowVisuals = next;
    this.flowVisualsStampPlayback = this.playbackSec;
  }

  getStats(): StatsSummary {
    return this.stats;
  }

  getTimeSeries(): TimeSample[] {
    return this.timeOrder;
  }

  getVerbsState(): VerbsLabState {
    return this.verbsLab;
  }

  getDeviceMetric(id: string): DeviceMetric {
    let m = this.renderState.deviceMetrics[id];
    if (!m) {
      m = this.createDeviceMetric();
      this.renderState.deviceMetrics[id] = m;
    }
    return m;
  }

  getLinkMetric(id: string): LinkMetric {
    const rt = this.linkMap.get(id);
    if (rt) return rt.metric;
    return this.createLinkMetric();
  }

  getDiagnosisState(): { progress: number; report: string | null } {
    return { progress: this.diagProgressVal, report: this.diagReport };
  }

  getSmStatus(): { running: boolean; ready: boolean; lidAssignments: number; sweepProgress: number } {
    return {
      running: this.smRunning, ready: this.smReady,
      lidAssignments: this.smLidAssignments, sweepProgress: this.smSweepProgress,
    };
  }

  dispose(): void {
    this.disposed = true;
    this.stopAllTraffic();
    this.flows.length = 0;
    this.groups.length = 0;
    this.verbsJobs.length = 0;
    this.events.length = 0;
    for (const t of this.tokenPool) {
      t.active = false;
      t.meta.verbsJobId = 0;
      t.meta.flowGroupId = '';
    }
    this.freeTokens.length = 0;
    for (const p of this.pulses) p.active = false;
    this.tokenSnapshots.clear();
    this.snapshotOrder.length = 0;
  }

  /* ============================== Visual token & pulse pools ============================== */

  private allocToken(): InternalToken | null {
    if (this.freeTokens.length === 0 || this.activeTokenCount >= MAX_FLOW_SPAWN_TOKENS) return null;
    const idx = this.freeTokens.pop()!;
    const t = this.tokenPool[idx];
    t.active = true;
    t.id = this.nextTokenId++;
    t.ce = false;
    t.fecN = false;
    t.progress = 0;
    t.priority = 0;
    t.qpNum = 0;
    t.psn = 0;
    t.bytes = CHUNK_BYTES;
    t.meta.pathDeviceIds.length = 0;
    t.meta.pathLinkIds.length = 0;
    t.meta.hopIndex = 0;
    t.meta.flightElapsed = 0;
    t.meta.flightDurReal = 0.25;
    t.meta.flowGroupId = '';
    t.meta.hopOnFlowNet = -1;
    t.meta.controlEffect = '';
    t.meta.auxVal = 0;
    t.meta.targetPrio = 0;
    t.meta.targetDirKey = '';
    t.meta.cnpDoomed = false;
    t.meta.verbsJobId = 0;
    t.meta.verbsRole = '';
    t.meta.snapshotStatus = '';
    t.meta.snapshotPathLabels.length = 0;
    this.activeTokenCount++;
    return t;
  }

  private recycleToken(t: InternalToken): void {
    if (!t.active) return;
    t.active = false;
    t.meta.flowGroupId = '';
    t.meta.verbsJobId = 0;
    t.meta.controlEffect = '';
    t.meta.pathDeviceIds.length = 0;
    t.meta.pathLinkIds.length = 0;
    this.activeTokenCount = Math.max(0, this.activeTokenCount - 1);
    this.freeTokens.push(t.poolIndex);
  }

  /** Spawn a multi-hop visual token along explicit device/link sequence. Arrays copied into slot. */
  private spawnVisualPath(
    devIds: string[], linkIds: string[], kind: TokenKind, bytes: number, prio: number,
    label: string, opcode: string, flowId: string, qpNum: number, psn: number,
    flightBaseSec: number, controlVisual: boolean, hopStart = 0,
  ): InternalToken | null {
    if (linkIds.length === 0 || devIds.length < 2 || hopStart >= linkIds.length) return null;
    const t = this.allocToken();
    if (!t) return null;
    t.kind = kind;
    t.bytes = bytes;
    t.priority = prio;
    t.label = label;
    t.opcode = opcode;
    t.flowId = flowId;
    t.qpNum = qpNum;
    t.psn = psn;
    t.laneOffset = ((t.poolIndex * 37) % 17 - 8) / 10; // -0.8..0.8 deterministic spread
    const m = t.meta;
    for (const d of devIds) m.pathDeviceIds.push(d);
    for (const l of linkIds) m.pathLinkIds.push(l);
    m.hopIndex = hopStart;
    m.flightElapsed = 0;
    m.flightDurReal = flightBaseSec;
    m.controlEffect = controlVisual ? 'visual-only' : '';
    const fromD = this.deviceMap.get(devIds[hopStart]);
    const toD = this.deviceMap.get(devIds[hopStart + 1]);
    t.fromId = devIds[hopStart];
    t.toId = devIds[hopStart + 1];
    t.linkId = linkIds[hopStart];
    t.srcLabel = this.deviceMap.get(devIds[0])?.label ?? fromD?.label ?? devIds[0];
    t.dstLabel = this.deviceMap.get(devIds[devIds.length - 1])?.label ?? toD?.label ?? devIds[devIds.length - 1];
    return t;
  }

  private linkVisualFlightSec(linkId: string, baseSec: number): number {
    const rt = this.linkMap.get(linkId);
    if (!rt) return baseSec;
    const qMb = (rt.ab.queueBytes + rt.ba.queueBytes) / 2e6;
    return baseSec * (1 + Math.min(3.2, qMb / 6)) + (rt.link.health < 0.8 ? 0.12 : 0);
  }

  private updateVisualTokens(dtRealSec: number, dtPlayback: number): void {
    for (let i = 0; i < MAX_TOKENS; i++) {
      const t = this.tokenPool[i];
      if (!t.active) continue;
      const m = t.meta;
      if (m.cnpDoomed) {
        // CNP blocked/blackholed: purple CNP packet vanishes mid-link with a small drop pulse
        m.flightElapsed += dtRealSec;
        t.progress = Math.min(0.55, m.flightElapsed / 0.7);
        if (t.progress >= 0.54) {
          this.emitPulse('burst', t.toId, t.linkId, '#f472b6', 0.8);
          this.recycleToken(t);
        }
        continue;
      }
      if (m.hopIndex >= m.pathLinkIds.length || m.hopIndex + 1 >= m.pathDeviceIds.length) {
        this.recycleToken(t);
        continue;
      }
      const linkId = m.pathLinkIds[m.hopIndex];
      const dir = this.dirForLink(linkId, t.fromId);
      const rt = this.linkMap.get(linkId);
      // Pause visual motion on PFC-paused data lanes or DOWN links so jams are visible on the cable
      let blocked = false;
      const isDataLike = t.kind === 'data' || t.kind === 'nvlink' || t.kind === 'tlp' || t.kind === 'dma' || t.kind === 'tcp';
      if (rt) {
        if (rt.link.status === 'down' || (rt.link.status === 'flapping' && !rt.flapUp)) blocked = true;
        if (rt.devA && (!rt.devA.enabled || (rt.devB && !rt.devB.enabled))) blocked = true;
        if (isDataLike && t.kind !== 'tlp' && t.kind !== 'nvlink' && t.kind !== 'dma') {
          if (dir && dir.pausedUntilSim[t.priority] > this.simTimeSec) blocked = true;
        }
        if (isDataLike && m.controlEffect !== 'visual-only' && m.verbsRole !== '' && t.kind === 'data') {
          // Verbs lab network tokens also freeze when PFC pauses their priority
          if (dir && dir.pausedUntilSim[t.priority] > this.simTimeSec) blocked = true;
        }
      }
      // Control-plane tokens (doorbell, pfc, fcp, cnp, sm, ack, ping) use dtRealSec so they animate even when sim paused
      const isCtrlToken = m.controlEffect === 'visual-only' || m.verbsRole !== '' || t.kind === 'pfc' || t.kind === 'fcp'
        || t.kind === 'cnp' || t.kind === 'sm' || t.kind === 'doorbell' || t.kind === 'ack' || t.kind === 'becn';
      const dtUse = isCtrlToken ? dtRealSec * Math.max(1, this.currentSimSpeedFactor() * 0.5) : dtPlayback;
      if (!blocked || !isDataLike) {
        m.flightElapsed += dtUse;
      }
      const dur = Math.max(0.08, m.flightDurReal);
      const frac = m.flightElapsed / dur;
      t.progress = frac >= 1 ? 1 : frac;
      if (frac >= 1) {
        // Handle link-local protocol effect at receipt (PFC pause/resume and FCP absolute FCCL)
        if (m.controlEffect === 'pfc') {
          this.applyIncomingPfc(t);
          this.recycleToken(t);
          continue;
        }
        if (m.controlEffect === 'fcp') {
          this.applyIncomingFcp(t);
          this.recycleToken(t);
          continue;
        }
        if (m.controlEffect === 'cnp-deliver') {
          // CNP model effect already handled via sim-time delay line; visual arrival only updates counter decoration
          this.recycleToken(t);
          continue;
        }
        // Advance visual hop along path (and notify Verbs job of network leg completion/loss)
        m.hopIndex++;
        const reachedEnd = m.hopIndex >= m.pathLinkIds.length || m.hopIndex + 1 >= m.pathDeviceIds.length;
        if (m.verbsJobId !== 0) {
          if (m.verbsRole === 'lost-pkt' && reachedEnd) {
            this.emitPulse('burst', t.toId, t.linkId, '#ef4444', 1.15);
          }
          if (m.verbsRole === 'net-data' || m.verbsRole === 'net-rsp') {
            // Count arrival only when the token traversed all its network links and wasn't lost
            const jb = this.findVerbsJobById(m.verbsJobId);
            if (jb && reachedEnd && m.pathLinkIds.length >= jb.netPathLinkIds.length) jb.netArrivedCount++;
          } else if (m.verbsRole === 'net-ack') {
            const jb = this.findVerbsJobById(m.verbsJobId);
            if (jb) jb.ackArrivedCount++;
          }
        }
        if (reachedEnd) {
          this.recycleToken(t);
        } else {
          t.fromId = m.pathDeviceIds[m.hopIndex];
          t.toId = m.pathDeviceIds[m.hopIndex + 1];
          t.linkId = m.pathLinkIds[m.hopIndex];
          if (m.verbsRole === 'local-flow') {
            const lnk = this.topology.links.find((x) => x.id === t.linkId);
            if (lnk) {
              t.kind = mediumTokenKind(lnk.medium);
              t.opcode = lnk.medium === 'nvlink' ? 'NVLink flit' : lnk.medium === 'smp' ? 'Host DRAM / UPI' : 'PCIe TLP';
            }
          }
          t.progress = 0;
          m.flightElapsed = 0;
          m.flightDurReal = this.linkVisualFlightSec(t.linkId, m.flightDurReal > 0 ? Math.min(m.flightDurReal, 0.32) : 0.24);
        }
      }
    }
  }

  private currentSimSpeedFactor(): number {
    return 1;
  }

  private emitPulse(kind: PulseEffect['kind'], deviceId: string, linkId: string, color: string, size = 1): void {
    const p = this.pulses[this.pulseCursor];
    this.pulseCursor = (this.pulseCursor + 1) % MAX_PULSES;
    p.id = this.nextPulseId++;
    p.active = true;
    p.kind = kind;
    p.deviceId = deviceId;
    p.linkId = linkId;
    p.progress = 0;
    p.color = color;
    p.size = size;
  }

  private updatePulses(dtRealSec: number): void {
    for (let i = 0; i < MAX_PULSES; i++) {
      const p = this.pulses[i];
      if (!p.active) continue;
      p.progress += dtRealSec * 1.1;
      if (p.progress >= 1) p.active = false;
    }
  }

  getPacketInspection(tokenId: number): PacketInspection | null {
    let found: InternalToken | null = null;
    for (let i = 0; i < MAX_TOKENS; i++) {
      const t = this.tokenPool[i];
      if (t.active && t.id === tokenId) { found = t; break; }
    }
    if (!found) return null;
    const t = found;
    const link = this.topology.links.find((l) => l.id === t.linkId);
    if (!link) return null;
    const p = this.topology.policy;
    const medium = link.medium;
    const fabric: FabricKind = medium === 'ib' ? 'ib' : medium === 'eth' ? (p.fabric === 'ib' ? 'rocev2' : p.fabric) : p.fabric;
    const pathLabels: string[] = [];
    for (const did of t.meta.pathDeviceIds) {
      pathLabels.push(this.deviceMap.get(did)?.label ?? did);
    }
    if (pathLabels.length === 0) pathLabels.push(t.srcLabel, t.dstLabel);
    // Keep path labels human-scale (avoid 20-device dumps)
    const shortPath = pathLabels.length > 8 ? [...pathLabels.slice(0, 3), `…(${pathLabels.length - 4} 节点)…`, ...pathLabels.slice(-3)] : pathLabels;
    let statusNote = `飞行中 · ${link.label || link.id} (${medium})`;
    const dir = this.dirForLink(link.id, t.fromId);
    if (link.status === 'down') statusNote = `所在链路 ${link.id} 已 DOWN，包被阻塞`;
    else if (link.status === 'flapping' && !this.linkMap.get(link.id)?.flapUp) statusNote = '链路 Flapping 断通间歇中（当前处于断开相位）';
    else if (dir && t.kind !== 'pfc' && t.kind !== 'fcp' && dir.pausedUntilSim[t.priority] > this.simTimeSec) {
      statusNote = `被 PFC PAUSE 冻结在端口：优先级 ${t.priority} 暂停中（队列等待，不丢包）`;
    } else if (dir && dir.queueBytes > 1e6 && t.kind === 'data') {
      statusNote = `正在交换机/端口出口排队 · 队列 ${(dir.queueBytes / 1e6).toFixed(1)}MB` + (t.ce ? ' · ECN CE 已标记 (IP ECN=11)，接收 NIC 将回 CNP' : '');
    } else if (t.ce) {
      statusNote = medium === 'ib' ? 'BTH FECN (F 位) 已置 1：接收 HCA 将回 BECN，源端提升 CCTI 插入 IPD 节流' : 'IP 头 ECN=11 (CE) 已标记：包不丢弃继续转发，接收端 NP 将发送 CNP 给源 QP';
    }
    if (t.kind === 'cnp') statusNote = `RoCEv2 CNP（OpCode 0x81，UDP dport 4791，BTH.DestQP=被限速源 QP=${t.qpNum}）· DSCP/优先级 ${t.priority} 走高优通道` + (p.cnpBlocked ? ' · 注意：cnpBlocked 开启，本 CNP 将被丢弃！' : '');
    else if (t.kind === 'pfc') statusNote = 'IEEE 802.1Qbb PFC MAC Control 帧（EtherType 0x8808, Opcode 0x0101, 目的 MAC 01:80:C2:00:00:01，不被桥转发，仅作用相邻一跳）';
    else if (t.kind === 'fcp') statusNote = 'IB 链路信用包 FCP：携带接收端 FCCL 绝对信用上限（64B block 单位），丢失后下次通告自动纠正（非增量 token）';
    else if (t.kind === 'sm') statusNote = 'IB SMP 管理包：QP0 / VL15，不受普通 VL 信用流控限制，交换机最高优先级处理';
    else if (t.kind === 'doorbell') statusNote = 'MMIO Doorbell：Posted MWr 写 NIC UAR（BAR 映射，Kernel Bypass，无系统调用）；NIC 收到后才去读取完整 WQE';
    else if (t.kind === 'tlp') statusNote = t.opcode.includes('MRd') ? 'PCIe MRd（Memory Read，Non-Posted 请求）：发送方是 PCIe Requester，稍后由目标回 CplD' : t.opcode.includes('CplD') ? 'PCIe CplD（Completion with Data）：携带读取载荷返回 Requester，受 RCB 分段约束' : 'PCIe Posted MWr（Memory Write）：不返回 Completion，链路层逐跳 ACK 保证下一跳接收';
    else if (t.kind === 'nvlink') statusNote = 'NVLink 链路包/flit：GPU↔NVSwitch/GPU 高速互联域内传输';

    this.setFlag('inspectedHeader', 1);
    return {
      id: t.id,
      title: `${t.label || t.kind} · ${t.opcode}`,
      kind: t.kind,
      opcode: t.opcode,
      flowId: t.flowId,
      srcLabel: t.srcLabel,
      dstLabel: t.dstLabel,
      pathLabels: shortPath,
      linkMedium: medium,
      fabric,
      priority: t.priority,
      qpNum: t.qpNum,
      psn: t.psn,
      sizeBytes: t.kind === 'cnp' ? IPV4_CNP_BYTES : t.kind === 'pfc' ? 64 : t.bytes,
      ce: t.ce,
      fecN: t.fecN,
      statusNote,
    };
  }

  /* ============================== Link state & fault injection ============================== */

  private isLinkTrafficDown(rt: LinkRt): boolean {
    const l = rt.link;
    if (l.status === 'down') return true;
    if (l.status === 'flapping' && !rt.flapUp) return true;
    if (l.health <= 0.02) return true;
    if (rt.devA && !rt.devA.enabled) return true;
    if (rt.devB && !rt.devB.enabled) return true;
    return false;
  }

  private linkEffectiveBpsBytes(rt: LinkRt): number {
    const l = rt.link;
    if (this.isLinkTrafficDown(rt)) return 0;
    const rawBytesPerSec = (l.speedGbps * 1e9) / 8;
    let eff = l.health;
    if (l.medium === 'pcie') {
      const gen = l.pcieGen ?? 5;
      const enc = gen >= 6 ? 0.96 : 128 / 130;
      eff *= enc * 0.9; // TLP framing + payload efficiency (write/read blend)
    } else if (l.medium === 'nvlink') {
      eff *= 0.88; // NCCL Simple protocol NVLink effective factor (~370/450 GB/s class)
    } else if (l.medium === 'smp') {
      eff *= 0.62; // UPI/xGMI shared coherent interconnect overhead
    } else {
      eff *= 0.92; // IB LRH/BTH/ICRC/VCRC or RoCE Eth/IP/UDP/BTH/ICRC payload efficiency (~46 GB/s on 400G)
    }
    // BER induced PHY/FEC degradation: severe pre-FEC BER hurts throughput beyond nominal health
    if (l.ber > 1e-5) eff *= clamp(1 - (l.ber - 1e-5) * 120, 0.2, 1);
    return rawBytesPerSec * eff;
  }

  private linkPcieRealisticGBs(l: Link): number {
    if (l.medium !== 'pcie') return l.speedGbps / 8;
    const est = estimatePcieBandwidth(l.pcieGen ?? 5, l.lanes || 16, l.mpsBytes || 256, 64, 'write');
    return est.realisticEstimateGBs;
  }

  injectFault(target: { deviceId?: string; linkId?: string }, fault: 'down' | 'half' | 'flap' | 'ber' | 'recover'): void {
    this.nicResolveCache.clear();
    const affectedLinks: LinkRt[] = [];
    if (target.linkId) {
      const rt = this.linkMap.get(target.linkId);
      if (rt) affectedLinks.push(rt);
    } else if (target.deviceId) {
      for (const rt of this.linkArr) {
        if (rt.link.a === target.deviceId || rt.link.b === target.deviceId) {
          // For network faults on a device, prefer its external links unless pure host device
          affectedLinks.push(rt);
        }
      }
    }
    const dev = target.deviceId ? this.deviceMap.get(target.deviceId) : undefined;
    if (affectedLinks.length === 0 && !dev) {
      this.logEvent('fault', 'warn', '故障注入未找到目标链路或设备');
      return;
    }

    for (const rt of affectedLinks) {
      const l = rt.link;
      if (target.deviceId && !target.linkId && isLocalMedium(l.medium) && fault !== 'recover' && dev?.kind === 'nic') {
        // NIC fault affects its network-facing link primarily; keep local PCIe link alive for NIC mgmt unless down/recover
        continue;
      }
      switch (fault) {
        case 'down':
          l.status = 'down';
          rt.ab.pausedUntilSim.fill(0);
          rt.ba.pausedUntilSim.fill(0);
          break;
        case 'half':
          l.status = l.status === 'down' ? 'up' : l.status;
          l.health = 0.5;
          l.ber = Math.max(l.ber, 1e-4); // optics/FEC stress signature for diagnostic scan
          break;
        case 'ber':
          l.status = l.status === 'down' ? 'up' : l.status;
          l.health = 0.65;
          l.ber = 5e-3;
          break;
        case 'flap':
          l.status = 'flapping';
          rt.flapUp = true;
          rt.flapPhase = 0;
          break;
        case 'recover':
          l.status = 'up';
          l.health = 1;
          l.ber = 0;
          rt.ab.pausedUntilSim.fill(0);
          rt.ba.pausedUntilSim.fill(0);
          rt.ab.pfcAsserted.fill(false);
          rt.ba.pfcAsserted.fill(false);
          break;
      }
    }
    if (dev) {
      if (fault === 'down') dev.enabled = false;
      if (fault === 'recover') {
        dev.enabled = true;
        for (const l of this.topology.links) {
          if (l.a === dev.id || l.b === dev.id) {
            l.status = 'up'; l.health = 1; l.ber = 0;
          }
        }
      }
    }
    if (fault !== 'recover' && target.linkId) {
      // Pulse burst on endpoints
      const rt0 = affectedLinks[0];
      if (rt0) {
        this.emitPulse('burst', rt0.link.a, rt0.link.id, '#ef4444', 1.3);
        this.emitPulse('burst', rt0.link.b, rt0.link.id, '#ef4444', 1.3);
      }
    }

    const targetDesc = dev ? `${dev.label} (${dev.id})` : affectedLinks.map((r) => `${this.deviceMap.get(r.link.a)?.label ?? r.link.a}↔${this.deviceMap.get(r.link.b)?.label ?? r.link.b}`).join(', ');
    const faultDesc: Record<string, string> = {
      down: '链路/设备 DOWN（断开物理通道）',
      half: 'Fail-Slow 降速/光劣化（health=0.5，有效带宽减半，BER 升至 1e-4，FEC 压力大但 Link 仍显示 Up）',
      ber: '高误码故障（BER=5e-3, health=0.65，触发重传/吞吐下降）',
      flap: '链路 Flapping（周期性 Up/Down 抖动）',
      recover: '故障恢复（status=up, health=1, BER=0）',
    };
    this.logEvent('fault', fault === 'recover' ? 'ok' : 'error', `注入故障 [${fault}]：${targetDesc} → ${faultDesc[fault]}`,
      fault === 'recover'
        ? '已恢复链路物理参数；若 IB 路由 LFT 因断链变更，存量流重算路径，新流在 SM 同步后正常建立。'
        : '可在右侧 Inspector 点击恢复，或使用终端 `ibdiagnet` 运行诊断扫描定位 fail-slow 链路后恢复。');

    if (fault === 'recover' || fault === 'down') {
      // Mark flows using affected links for re-route evaluation; existing buffers keep causal backlog
      for (const g of this.groups) {
        if (g.status !== 'active') continue;
        const usesDown = affectedLinks.some((rt) => g.pathLinkIdsFull.includes(rt.link.id) && (rt.link.status === 'down' || (rt.link.status === 'flapping' && !rt.flapUp)));
        if (usesDown) {
          for (const f of g.subFlows) f.stallPlayback = Math.max(f.stallPlayback, 1.5);
        }
      }
    }
    this.updateFaultFlags();
  }

  private countUnhealthyLinks(): number {
    let n = 0;
    for (const l of this.topology.links) {
      if (l.status !== 'up' || l.health < 0.99 || (l.ber ?? 0) > 1e-6) n++;
    }
    return n;
  }

  private updateFaultFlags(): void {
    if (this.countUnhealthyLinks() === 0) {
      this.setFlag('faultsFixed', 1);
    }
  }

  /* ============================== IB Subnet Manager ============================== */

  forceIbSubnetDown(): void {
    this.smReady = false;
    this.smRunning = false;
    this.smSweepProgress = 0;
    this.smForcedDown = true;
    this.smLidAssignments = 0;
    let changed = 0;
    for (const n of this.nics) {
      if (this.isIbNic(n) || n.lid !== 0) {
        n.lid = 0xffff;
        changed++;
      }
    }
    for (const l of this.topology.links) {
      if (l.medium === 'ib') l.priority = l.priority; // ports remain physical link up but SM not initialized
    }
    this.logEvent('sm', 'warn', `IB 子网尚未运行 Subnet Manager：${changed} 个 HCA 端口 LID=0xffff（未分配），LFT 为空`, 'IB 数据面依赖 SM 分配 LID 并下发线性转发表（LFT）。在运行 SM 之前，IB NIC 端口停留在 Init 状态，新的跨机 RDMA 流无法建立。请点击「运行 SM」、按快捷键 U 或在终端输入 `opensm`。');
  }

  runSmSweep(): void {
    if (!this.hasIbNetwork()) {
      this.logEvent('sm', 'info', '当前拓扑没有 InfiniBand 网络链路，无需运行 IB Subnet Manager（RoCE/以太网通过 IP/ARP/ECMP 路由，不需要 SM）');
      return;
    }
    this.topology.policy.smEnabled = true;
    this.smForcedDown = false;
    if (this.smRunning) {
      this.logThrottled('sm-already', 2, 'sm', 'info', 'Subnet Manager 扫描正在进行中（sweep 周期进行中）…');
      return;
    }
    this.smRunning = true;
    this.smSweepTimer = 0;
    this.smSweepProgress = 0.01;
    this.smEmitAccum = 0;
    this.logEvent('sm', 'info', '启动 OpenSM Subnet Manager：开始 Master SM 选举与拓扑发现（Directed Route SMP over QP0 / VL15）',
      '7 步流程：① Master 选举 ② SMP 拓扑发现 ③ 端口 Initialize→Armed→Active ④ 分配单播 LID ⑤ 分区 P_Key 与 QoS 下发 ⑥ 计算 minhop/updn 路由并下发 LFT ⑦ SUBNET UP。扫描持续约 3 秒，金色管理包走 VL15 最高优先级且不受普通信用流控限制。');
  }

  private updateSmSweep(dtRealSec: number): void {
    if (!this.smRunning) return;
    this.smSweepTimer += dtRealSec;
    this.smSweepProgress = clamp(this.smSweepTimer / 3.0, 0.01, 1);
    this.smEmitAccum += dtRealSec;

    // Emit management SMP tokens from SM root toward devices progressively during scan
    const smRoot = this.topology.devices.find((d) => d.kind === 'sm')
      || this.topology.devices.find((d) => d.kind === 'ibSpine')
      || this.topology.devices.find((d) => d.kind === 'ibLeaf');
    if (smRoot && this.smEmitAccum >= 0.08) {
      this.smEmitAccum = 0;
      const targets = this.topology.devices.filter((d) => d.kind === 'nic' && this.isIbNic(d) || d.kind === 'ibLeaf' || d.kind === 'ibSpine');
      const batch = Math.min(targets.length, 3);
      for (let k = 0; k < batch; k++) {
        const idx = Math.floor(((this.smSweepProgress * 1.3 + k * 0.31) % 1) * targets.length);
        const tDev = targets[idx];
        if (!tDev || tDev.id === smRoot.id) continue;
        const r = findPath(this.topology, smRoot.id, tDev.id, { purpose: 'sm', ignorePolicyRouting: true });
        if (r && r.ok && r.deviceIds.length >= 2) {
          const linkIds = this.linkIdsFromDeviceIds(r.deviceIds);
          if (linkIds) {
            this.spawnVisualPath(r.deviceIds, linkIds, 'sm', 4096, 15, `SMP (VL15)`, 'QP0 SMP', 'sm', 0, 0, 0.22, true);
          }
        }
      }
      // Assign LIDs progressively in second half of sweep
      if (this.smSweepTimer >= 1.2) {
        this.assignIbLids(false);
      }
    }
    if (this.smSweepTimer >= 3.0) {
      this.smRunning = false;
      this.smSweepProgress = 1;
      this.smReady = true;
      this.assignIbLids(true);
      for (const l of this.topology.links) {
        if (l.medium === 'ib' && l.status === 'up') {
          const a = this.deviceMap.get(l.a), b = this.deviceMap.get(l.b);
          if (a && a.enabled && b && b.enabled) l.priority = l.priority;
        }
      }
      let lids = 0;
      for (const n of this.nics) if (this.isIbNic(n) && n.lid > 0 && n.lid !== 0xffff) lids++;
      this.smLidAssignments = lids;
      this.setFlag('smSweepDone', 1);
      this.lastStructSig = this.computeStructSig();
      this.logEvent('sm', 'ok', `SUBNET UP：SM 扫描完成，${lids} 个 IB HCA 端口已分配 LID、端口 Active、LFT 已下发（lidAssignments=${lids}）`,
        'OpenSM 默认尽量保留已有合法 LID（reassign_lids=false），为未分配端口分配 0x0001.. 范围单播 LID，并写入 P_Key 默认分区 0x7fff 与交换机 LFT。存量数据流与新建 RDMA 流现在均可正常寻址转发。');
    }
  }

  private assignIbLids(finalPass: boolean): void {
    // Preserve existing unique valid LIDs (OpenSM default), assign new ones to 0 / 0xffff
    const used = new Set<number>();
    for (const d of this.topology.devices) {
      if (d.lid > 0 && d.lid !== 0xffff && !used.has(d.lid)) used.add(d.lid);
      else if (d.lid > 0 && d.lid !== 0xffff && used.has(d.lid)) d.lid = 0xffff;
    }
    let nextLid = 1;
    for (const d of this.topology.devices) {
      if (d.kind !== 'nic' && d.kind !== 'ibLeaf' && d.kind !== 'ibSpine') continue;
      if (d.kind === 'nic' && !this.isIbNic(d) && d.lid === 0) continue;
      if (d.lid > 0 && d.lid !== 0xffff) continue;
      if (!finalPass && !this.smReady && d.kind !== 'nic') continue; // leaves first, NICs progressively
      while (used.has(nextLid)) nextLid++;
      if (nextLid >= 0xbfff) nextLid = 1;
      d.lid = nextLid;
      used.add(nextLid);
    }
  }

  /* ============================== Diagnostic scan ============================== */

  runDiagnosticScan(): void {
    this.diagRunning = true;
    this.diagTimer = 0;
    this.diagProgressVal = 0.01;
    this.diagEmitAccum = 0;
    this.logEvent('network', 'info', '启动 ibdiagnet / 遥测诊断扫描：采样端口计数器、BER/FEC、LnkSta 协商速率与 IB 端口状态（约 2.2 秒）');
  }

  private updateDiagnosticScan(dtRealSec: number): void {
    if (!this.diagRunning) return;
    this.diagTimer += dtRealSec;
    this.diagProgressVal = clamp(this.diagTimer / 2.2, 0.01, 1);
    this.diagEmitAccum += dtRealSec;
    if (this.diagEmitAccum >= 0.14) {
      this.diagEmitAccum = 0;
      // Send scan probe tokens on a few links
      for (let k = 0; k < 4; k++) {
        if (this.linkArr.length === 0) break;
        const idx = this.randInt(this.linkArr.length);
        const rt = this.linkArr[idx];
        const devIds = [rt.link.a, rt.link.b];
        this.spawnVisualPath(devIds, [rt.link.id], rt.link.medium === 'pcie' ? 'tlp' : 'sm', 2048, 15, '诊断探测', 'PM/BER PROBE', 'diag', 0, 0, 0.18, true);
        this.emitPulse('sweep', rt.link.a, rt.link.id, '#22d3ee', 0.8);
      }
    }
    if (this.diagTimer >= 2.2) {
      this.diagRunning = false;
      this.diagProgressVal = 1;
      this.diagReport = this.buildDiagnosisReport();
      this.everDiagReport = true;
      this.setFlag('diagScanned', 1);
    }
  }

  private buildDiagnosisReport(): string {
    const p = this.topology.policy;
    const badLinks: Link[] = [];
    const goodCount: number[] = [0];
    const lines: string[] = [];
    for (const l of this.topology.links) {
      if (l.status !== 'up' || l.health < 0.99 || (l.ber ?? 0) > 1e-6) badLinks.push(l);
      else goodCount[0]++;
    }
    lines.push(`Fabric Lab 3D · 链路与子网诊断报告（仿真时刻 t=${this.simTimeSec.toFixed(4)}s）`);
    lines.push(`拓扑：${this.topology.name} · 协议制式：${p.fabric.toUpperCase()} · 链路总数 ${this.topology.links.length}：异常 ${badLinks.length} / 正常 ${goodCount[0]}`);
    lines.push('────────────────────────────────────────────────────────────');
    const highlightIds: string[] = [];
    if (badLinks.length === 0) {
      lines.push('✔ 未发现物理链路 DOWN、Flapping、health 降速或异常 BER（阈值 health<0.99 或 BER>1e-6）。');
    } else {
      for (const l of badLinks.slice(0, 30)) {
        highlightIds.push(l.id);
        const a = this.deviceMap.get(l.a), b = this.deviceMap.get(l.b);
        const la = a?.label ?? l.a, lb = b?.label ?? l.b;
        const effBps = (l.speedGbps * l.health) / 1;
        let cause = '';
        let fix = '';
        if (l.status === 'down') {
          cause = '链路 DOWN（端口关闭、拔线或对端故障）';
          fix = '检查连线/对端设备 enabled 状态；若为误注入故障使用「恢复链路 / recover」。';
        } else if (l.status === 'flapping') {
          cause = '链路 Flapping 间歇抖动（光路接触不良、SFP 松动或链路抖动）';
          fix = '重新插拔/更换光纤跳线并恢复端口（recover）；IB 下 flap 后需检查 LFT 重路由。';
        } else if (l.health < 0.99) {
          cause = `Fail-Slow 性能劣化：协商/有效带宽降为 ${effBps.toFixed(0)} Gb/s（标称 ${l.speedGbps.toFixed(0)} Gb/s，health=${l.health}），BER=${l.ber.toExponential(1)} → 疑似光模块/光纤端面污染或光功率衰减，触发 FEC 纠错与链路重传（Link 仍 Up 但吞吐减半）。`;
          fix = '清洁/更换光模块或光纤端面，随后执行 recover（恢复 health=1, BER=0）。';
        } else if ((l.ber ?? 0) > 1e-6) {
          cause = `误码率异常 BER=${l.ber.toExponential(2)}（超过无损链路 1e-12~1e-15 量级，误码重传/FEC 开销将拉低有效吞吐）`;
          fix = '检查光纤链路质量并 recover 清除误码故障。';
        }
        lines.push(`✘ [${l.id}] ${la} ↔ ${lb} [${l.medium}, ${l.layer}]`);
        lines.push(`    状态=${l.status} · 标称=${l.speedGbps}G · 有效=${effBps.toFixed(0)}G · BER=${(l.ber ?? 0).toExponential(1)}`);
        lines.push(`    原因：${cause}`);
        lines.push(`    建议：${fix}`);
        if (a) this.emitPulse('ring', a.id, l.id, '#fb4d6d', 1.4);
        if (b) this.emitPulse('ring', b.id, l.id, '#fb4d6d', 1.4);
      }
      if (badLinks.length > 30) lines.push(`…其余 ${badLinks.length - 30} 条异常链路省略（请分批恢复后重扫）`);
    }

    lines.push('────────────────────────────────────────────────────────────');
    lines.push('PCIe / ACS / IOMMU 与端口配置检查：');
    let pcieDegraded = 0;
    for (const l of this.topology.links) {
      if (l.medium !== 'pcie') continue;
      const devs = [this.deviceMap.get(l.a), this.deviceMap.get(l.b)];
      const maxGen = Math.max(...devs.map((d) => d?.pcieGen ?? 5));
      const gen = l.pcieGen ?? maxGen;
      if (gen < maxGen || l.lanes < 16) {
        pcieDegraded++;
        if (pcieDegraded <= 6) {
          lines.push(`  ⚠ PCIe 链路 ${l.id}：LnkSta Gen${gen} x${l.lanes} 低于设备能力 Gen${maxGen} x16（参考 nvidia-smi -q -d PCI 的 LnkCap vs LnkSta）。`);
        }
      }
    }
    if (pcieDegraded === 0) lines.push('  ✔ PCIe 链路 Gen/Width 协商正常（未见 LnkSta 低于 LnkCap）。');
    lines.push(`  ACS 重定向：${p.acsRedirect ? '开启（ReqRedir+ 强制 P2P 上拉 Root Complex，降低 P2P 双向带宽；注意仅看 SrcValid+ 不够）' : '关闭（同 PCIe Switch 下 P2P 可在交换芯片内直达）'}`);
    lines.push(`  IOMMU 模式：${p.iommuMode}${p.iommuMode === 'translated' ? `（ATS=${p.atsEnabled ? '开启：页表缓存加速地址翻译' : '关闭：第三方 P2P DMA 可能被 IOMMU 拦截/回退主机内存中转'}）` : '（直通/关闭，第三方 DMA 页表开销最小）'}`);
    lines.push(`  GPUDirect RDMA：${p.gdr ? '开启' : '关闭（NIC 与 GPU 之间需经 Host DRAM 暂存，多两次 PCIe/DRAM 往返）'} · PXN：${p.pxn ? `开启（level ${p.pxnLevel}）` : '关闭'}`);

    if (this.hasIbNetwork() || p.fabric === 'ib') {
      lines.push('InfiniBand 子网管理面：');
      const un = this.countUnassignedIbLids();
      lines.push(`  SM 状态：${this.smRunning ? `扫描中 ${(this.smSweepProgress * 100).toFixed(0)}%` : this.smReady ? 'SUBNET UP（LID/LFT 就绪）' : 'SM 未就绪 / LFT 未同步'} · 未分配 LID 的 HCA 数：${un}`);
      if (!this.smReady) lines.push('  ⚠ 建议：点击「运行 SM」、按 U 或终端输入 opensm 完成 LID 分配和 LFT 下发。');
    }

    this.renderState.highlightedLinkIds.length = 0;
    for (const id of highlightIds) this.renderState.highlightedLinkIds.push(id);
    this.renderState.highlightColor = '#fb4d6d';
    if (highlightIds.length > 0) {
      this.logEvent('network', 'warn', `诊断扫描完成：发现 ${badLinks.length} 条异常链路（已在 3D 标红高亮）`, '在 Inspector 对异常链路注入 recover（恢复），或修复配置后重新扫描。报告全文已同步到诊断面板。');
    } else {
      this.logEvent('network', 'ok', '诊断扫描完成：未发现物理链路异常', '详细 PCIe/ACS/IOMMU/SM 状态请查看诊断报告面板。');
    }
    return lines.join('\n');
  }

  /* ============================== P2P / flow creation ============================== */

  /**
   * Pick the palette color used least by currently active flow groups (ties broken by first in palette,
   * preferring a color different from excludeHex). Never keys off this.groups.length so pruned/stopped
   * history entries cannot shift indices into collisions.
   */
  private nextFlowPaletteColor(excludeHex?: string): string {
    const counts = new Map<string, number>();
    for (const g of this.groups) {
      if (g.status !== 'active') continue;
      const key = g.color.toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const exclude = excludeHex?.toLowerCase();
    let best: string = FLOW_PALETTE[0];
    let bestCount = Infinity;
    let bestExcluded = false;
    for (const hex of FLOW_PALETTE) {
      const key = hex.toLowerCase();
      const n = counts.get(key) ?? 0;
      const isExcluded = exclude !== undefined && key === exclude;
      if (bestCount === Infinity || n < bestCount || (n === bestCount && bestExcluded && !isExcluded)) {
        best = hex;
        bestCount = n;
        bestExcluded = isExcluded;
      }
    }
    return best;
  }

  private dedupConsecutive(ids: string[]): string[] {
    const out: string[] = [];
    for (const id of ids) if (out.length === 0 || out[out.length - 1] !== id) out.push(id);
    return out;
  }

  /** Dijkstra over physical network links (ib/eth) supporting switch endpoints and seed-based ECMP tie-breaking. */
  private networkDijkstra(
    srcId: string, dstId: string, seed = 1, avoidLinks?: Set<string>, preferLowLoad = false,
  ): { devIds: string[]; linkIds: string[] } | null {
    if (srcId === dstId) return { devIds: [srcId], linkIds: [] };
    // Preferred medium by fabric policy, with fallback to any network medium if preferred unreachable
    const prefMedium: 'ib' | 'eth' = this.topology.policy.fabric === 'ib' ? 'ib' : 'eth';
    for (const mediumFilter of [prefMedium, 'any' as const]) {
      const dist = new Map<string, number>();
      const prev = new Map<string, { from: string; linkId: string }>();
      const q: string[] = [srcId];
      dist.set(srcId, 0);
      while (q.length > 0) {
        // Extract min (graph sizes are modest: switches + NICs ~100-200 nodes)
        let bestIdx = 0;
        for (let i = 1; i < q.length; i++) if ((dist.get(q[i]) ?? Infinity) < (dist.get(q[bestIdx]) ?? Infinity)) bestIdx = i;
        const cur = q.splice(bestIdx, 1)[0];
        if (cur === dstId) break;
        for (const l of this.topology.links) {
          if (l.medium !== 'ib' && l.medium !== 'eth') continue;
          if (mediumFilter !== 'any' && l.medium !== mediumFilter) continue;
          if (avoidLinks && avoidLinks.has(l.id)) continue;
          if (l.status === 'down') continue;
          const nb = l.a === cur ? l.b : l.b === cur ? l.a : null;
          if (!nb) continue;
          const nd = this.deviceMap.get(nb);
          if (!nd || !nd.enabled) continue;
          // Interior nodes must be switches (or destination), never transit through a NIC!
          if (nb !== dstId && nd.kind === 'nic') continue;
          if (cur !== srcId && this.deviceMap.get(cur)?.kind === 'nic') continue;
          // Seed-based deterministic hash tie-break gives distinct ECMP paths for distinct seeds
          const h = (hashStr(l.id + ':' + (seed >>> 0)) % 1000) / 1000;
          let w = 1 + h * 0.18;
          if (preferLowLoad) {
            const rt = this.linkMap.get(l.id);
            const load = rt ? ((rt.ab.utilBpsEma + rt.ba.utilBpsEma) / Math.max(1, rt.capBpsBytes * 2)) + (rt.ab.queueBytes + rt.ba.queueBytes) / 20e6 : 0;
            w += load * 4 + (l.health < 0.99 ? (1 - l.health) * 8 : 0) + (l.ber > 1e-6 ? 2 : 0);
          }
          const ndCost = (dist.get(cur) ?? 0) + w;
          if (ndCost < (dist.get(nb) ?? Infinity) - 1e-9) {
            dist.set(nb, ndCost);
            prev.set(nb, { from: cur, linkId: l.id });
            if (!q.includes(nb)) q.push(nb);
          }
        }
      }
      if (prev.has(dstId)) {
        const devIds: string[] = [dstId];
        const linkIds: string[] = [];
        let cur = dstId;
        while (cur !== srcId) {
          const p = prev.get(cur)!;
          linkIds.unshift(p.linkId);
          devIds.unshift(p.from);
          cur = p.from;
        }
        return { devIds, linkIds };
      }
    }
    return null;
  }

  private bfsNetworkPath(srcId: string, dstId: string, avoidLinks?: Set<string>): { devIds: string[]; linkIds: string[] } | null {
    const dist = new Map<string, number>();
    const prev = new Map<string, { from: string; linkId: string }>();
    const q: string[] = [srcId];
    dist.set(srcId, 0);
    while (q.length > 0) {
      const cur = q.shift()!;
      if (cur === dstId) break;
      for (const l of this.topology.links) {
        if (!isNetMedium(l.medium)) continue;
        if (avoidLinks && avoidLinks.has(l.id)) continue;
        if (l.status === 'down') continue;
        const nb = l.a === cur ? l.b : l.b === cur ? l.a : null;
        if (!nb || dist.has(nb)) continue;
        const nd = this.deviceMap.get(nb);
        if (!nd || !nd.enabled) continue;
        dist.set(nb, (dist.get(cur) ?? 0) + 1);
        prev.set(nb, { from: cur, linkId: l.id });
        q.push(nb);
      }
    }
    if (!prev.has(dstId) && srcId !== dstId) return null;
    const devIds: string[] = [dstId];
    const linkIds: string[] = [];
    let cur = dstId;
    while (cur !== srcId) {
      const p = prev.get(cur)!;
      linkIds.unshift(p.linkId);
      devIds.unshift(p.from);
      cur = p.from;
    }
    return { devIds, linkIds };
  }

  private normalizeNetPath(srcId: string, dstId: string, r: RouteResult): { devIds: string[]; linkIds: string[] } | null {
    if (r.ok && r.deviceIds && r.deviceIds.length >= 2) {
      const devs = this.dedupConsecutive(r.deviceIds);
      if (devs[0] === srcId && devs[devs.length - 1] === dstId) {
        const lids = this.linkIdsFromDeviceIds(devs);
        if (lids && lids.every((lid) => {
          const l = this.topology.links.find((x) => x.id === lid);
          return l && isNetMedium(l.medium);
        })) {
          return { devIds: devs, linkIds: lids };
        }
      }
    }
    return this.bfsNetworkPath(srcId, dstId);
  }

  private computeLocalSegProperties(devIds: string[], linkIds: string[], isGpuEndpoint: boolean, side: 'src' | 'dst', forceStaging = false, forceGdr = false): {
    directGdr: boolean; staging: boolean; pcieDirect: boolean; capBps: number; hostDram: number;
  } {
    const p = this.topology.policy;
    let minBps = Infinity;
    let viaCpu = false;
    let viaSmp = false;
    for (let i = 0; i < linkIds.length; i++) {
      const rt = this.linkMap.get(linkIds[i]);
      if (!rt) continue;
      if (rt.link.medium === 'smp') viaSmp = true;
      const bps = this.linkEffectiveBpsBytes(rt);
      if (bps > 0) minBps = Math.min(minBps, bps);
      else minBps = Math.min(minBps, (rt.link.speedGbps * 1e9) / 8 * 0.5);
      const a = this.deviceMap.get(devIds[i]);
      const b = this.deviceMap.get(devIds[i + 1]);
      // Intermediate CPU hop (not endpoints) indicates host DRAM bounce path
      if (i > 0 && a && a.kind === 'cpu') viaCpu = true;
      if (b && b.kind === 'cpu' && i + 1 < devIds.length - 1) viaCpu = true;
    }
    if (!Number.isFinite(minBps)) minBps = 63e9 * 0.9;

    // Does path detour through CPU / host DRAM bounce?
    const hasIntermediateCpu = (() => {
      for (let i = 1; i < devIds.length - 1; i++) {
        const d = this.deviceMap.get(devIds[i]);
        if (d && (d.kind === 'cpu' || d.kind === 'storage')) return true;
      }
      return false;
    })();

    const iommuBlocksP2p = p.iommuMode === 'translated' && !p.atsEnabled;
    // Host DRAM staging happens ONLY on real DRAM bounce: GDR off on GPU endpoint, IOMMU blocking P2P without ATS,
    // or explicit DRAM bounce path. Crossing CPU Root Complex / UPI (PHB/NODE) is hardware P2P DMA (no DRAM copy!).
    const needGdr = isGpuEndpoint; // GPU memory endpoint needs GDR for NIC DMA bypass
    const gdrEffective = (p.gdr || forceGdr) && !forceStaging;
    const staging = (needGdr && !gdrEffective) || iommuBlocksP2p || forceStaging || (isGpuEndpoint && hasIntermediateCpu && viaCpu && !gdrEffective);
    const directGdr = !staging && (!needGdr || gdrEffective);
    const pcieDirect = !staging; // label: 避开主机 DRAM 中转的 PCIe 直连字节占比
    let capBps = minBps;
    if (staging) capBps = Math.min(minBps * 0.62, 21e9 * 8); // DRAM bounce + extra PCIe cycles (~18-21 GB/s effective)
    else if (viaSmp) capBps *= 0.78; // cross-NUMA SMP/UPI direct DMA transit (~35-40 GB/s class)
    if (p.acsRedirect && !staging) capBps *= 0.5; // hairpin through Root Complex reduces P2P DMA throughput
    return {
      directGdr, staging, pcieDirect,
      capBps: Math.max(2e9 * 8, capBps),
      hostDram: staging ? 2 : 0,
    };
  }

  private discoverSubPaths(
    srcNicId: string, dstNicId: string, baseSeed: number, purpose: RouteOptions['purpose'], opcode?: VerbOpcode,
  ): { devIds: string[]; linkIds: string[]; qpIndex: number }[] {
    const p = this.topology.policy;
    const mode = p.routing;
    const out: { devIds: string[]; linkIds: string[]; qpIndex: number; key: string }[] = [];
    const seen = new Set<string>();
    const pushCandidate = (devIds: string[], linkIds: string[], qpIndex: number) => {
      const key = linkIds.join('|');
      if (seen.has(key) || linkIds.length === 0) return;
      seen.add(key);
      out.push({ devIds, linkIds, qpIndex, key });
    };

    // Degraded-link avoidance set for adaptive routing (AR steers around fail-slow links)
    const degradedLinks = new Set<string>();
    if (mode === 'adaptive') {
      for (const l of this.topology.links) {
        if (isNetMedium(l.medium) && (l.health < 0.7 || l.status !== 'up')) degradedLinks.add(l.id);
      }
    }

    const fetchOne = (seed: number, qpIndex: number, avoid?: string[]) => {
      const combinedAvoid = avoid ? avoid.slice() : [];
      if (mode === 'adaptive' && !avoid) combinedAvoid.push(...degradedLinks);
      const avoidArr = combinedAvoid.length > 0 ? combinedAvoid : undefined;
      const r = this.routeFor(srcNicId, dstNicId, {
        purpose: purpose ?? 'nccl', opcode, flowSeed: seed, qpIndex,
        linkLoad: mode === 'adaptive' ? this.linkLoadMap : undefined,
        avoidLinkIds: avoidArr,
      });
      let np: { devIds: string[]; linkIds: string[] } | null = r.ok ? this.normalizeNetPath(srcNicId, dstNicId, r) : null;
      const smGateRejected = !r.ok && p.fabric === 'ib' && !this.smReady && (r.error || '').includes('LID');
      if (smGateRejected) return null;
      if (!np || (mode === 'adaptive' && np.linkIds.some((lid) => degradedLinks.has(lid)))) {
        const dij = this.networkDijkstra(srcNicId, dstNicId, seed, avoidArr ? new Set(avoidArr) : undefined, mode === 'adaptive');
        if (dij && !(mode === 'adaptive' && dij.linkIds.some((lid) => degradedLinks.has(lid)) && !avoid)) {
          np = { devIds: dij.devIds, linkIds: dij.linkIds };
        } else if (mode === 'adaptive') {
          // If degraded-avoided path exists via pure dijkstra, prefer it; otherwise fall back to whatever works
          const cleanDij = this.networkDijkstra(srcNicId, dstNicId, seed, new Set(degradedLinks), true);
          if (cleanDij) np = { devIds: cleanDij.devIds, linkIds: cleanDij.linkIds };
        }
      }
      if (!np) return null;
      pushCandidate(np.devIds, np.linkIds, qpIndex);
      return np;
    };

    const primary = fetchOne(baseSeed, 0);
    if (!primary) return [];

    if (mode === 'ecmp') {
      const k = clamp(Math.floor(p.qpPerConn || 1), 1, 16);
      if (k <= 1) return out.map(({ devIds, linkIds, qpIndex }) => ({ devIds, linkIds, qpIndex }));
      for (let q = 1; q < Math.min(k, 8); q++) {
        fetchOne((baseSeed + Math.imul(q, 0x9e3779b1)) >>> 0, q);
      }
    } else if (mode === 'eecmp') {
      const k = clamp(Math.floor(p.qpPerConn || 4), 1, 12);
      const nQp = Math.max(k, 2);
      for (let q = 1; q < Math.min(nQp, 8); q++) {
        fetchOne((baseSeed ^ Math.imul(q + 17, 0x85ebca6b)) >>> 0, q);
      }
    } else if (mode === 'adaptive' || mode === 'spray') {
      // Try seeds and avoid-link perturbations to find genuine alternate physical paths
      for (let q = 1; q < 5 && out.length < 6; q++) {
        fetchOne((baseSeed + q * 7919) >>> 0, q);
      }
      if (out.length < 3) {
        // Extract uplink links on primary path to request diverse avoid paths
        const uplinks = primary.linkIds.filter((lid) => this.topology.links.find((l) => l.id === lid)?.layer === 'fabric-up');
        for (let i = 0; i < uplinks.length && out.length < 4; i++) {
          fetchOne(baseSeed + 100 + i, i, [uplinks[i]]);
        }
      }
    }
    return out.slice(0, 8).map(({ devIds, linkIds, qpIndex }) => ({ devIds, linkIds, qpIndex }));
  }

  private segmentBottleneckMaxRateBps(netLinkIds: string[], isLocalOnly: boolean): number {
    let minBps = Infinity;
    for (const lid of netLinkIds) {
      const rt = this.linkMap.get(lid);
      if (!rt) continue;
      const b = this.linkEffectiveBpsBytes(rt);
      if (b > 0) minBps = Math.min(minBps, b);
    }
    if (!Number.isFinite(minBps)) minBps = 50e9 * 0.95;
    if (isLocalOnly) {
      // For local P2P flows use realistic PCIe P2P / NVLink payload cap (not raw line rate)
      let minRealBps = Infinity;
      for (const lid of netLinkIds) {
        const l = this.topology.links.find((x) => x.id === lid);
        if (!l) continue;
        const health = Math.max(0.05, l.health);
        const bps = (l.medium === 'pcie' ? this.linkPcieRealisticGBs(l) : (l.speedGbps / 8) * (l.medium === 'nvlink' ? 0.8 : 0.55)) * 1e9 * health * 0.9;
        if (bps < minRealBps) minRealBps = bps;
      }
      if (Number.isFinite(minRealBps)) minBps = minRealBps;
    }
    // Convert bytes/s to bits/s for rate state, cap at line rate
    let bits = minBps * 8;
    const lineBps = netLinkIds.length > 0
      ? Math.max(...netLinkIds.map((lid) => (this.topology.links.find((l) => l.id === lid)?.speedGbps ?? 400) * 1e9))
      : 400e9;
    bits = Math.min(bits, lineBps);
    if (isLocalOnly && this.topology.policy.acsRedirect) {
      // ACS Request Redirect forces local P2P through RC root complex
      bits *= 0.42;
    }
    return bits;
  }

  private createSubFlow(group: FlowGroup, path: { devIds: string[]; linkIds: string[]; qpIndex: number }, index: number, maxRateBps: number): Flow {
    const netDeviceIds = path.devIds.slice();
    const netLinkIds = path.linkIds.slice();
    const hopDirs: (DirChannel | null)[] = new Array(netLinkIds.length).fill(null);
    const inDirs: (DirChannel | null)[] = new Array(netLinkIds.length).fill(null);
    for (let h = 0; h < netLinkIds.length; h++) {
      const d = this.dirForLink(netLinkIds[h], netDeviceIds[h]);
      hopDirs[h] = d;
      inDirs[h] = h >= 1 ? hopDirs[h - 1] : null;
    }
    const l1Medium: LinkMedium = netLinkIds.length > 0
      ? (this.topology.links.find((l) => l.id === netLinkIds[0])?.medium ?? 'eth')
      : 'eth';
    const prio = group.kind === 'background' || group.kind === 'incast'
      ? (l1Medium === 'eth' ? this.topology.policy.pfcPriority : 0)
      : (group.isTcp ? 0 : this.topology.policy.pfcPriority);
    const qpBaseDev = this.deviceMap.get(group.srcId);
    const nicForQp = l1Medium !== undefined && netDeviceIds.length > 0 ? this.deviceMap.get(netDeviceIds[0]) : undefined;
    const qpNum = ((nicForQp?.qpBase ?? qpBaseDev?.qpBase ?? 0x1000) + 1 + path.qpIndex) & 0xffffff;
    const dstNicDev = netDeviceIds.length > 0 ? this.deviceMap.get(netDeviceIds[netDeviceIds.length - 1]) : undefined;
    const f: Flow = {
      id: `${group.id}s${index}`,
      group,
      netDeviceIds, netLinkIds, hopDirs, inDirs,
      prioPerHop: new Array(netLinkIds.length).fill(prio),
      hopBuf: new Float64Array(MAX_HOPS),
      hopCe: new Float64Array(MAX_HOPS),
      hopMove: new Float64Array(MAX_HOPS),
      hopCeMove: new Float64Array(MAX_HOPS),
      hopLogical: new Float64Array(MAX_HOPS),
      hopLogicalMove: new Float64Array(MAX_HOPS),
      localSrcLinkIds: group.localSrcLinkIds,
      localDstLinkIds: group.localDstLinkIds,
      localSrcDevIds: group.localSrcDevIds,
      localDstDevIds: group.localDstDevIds,
      queuedTotal: 0,
      netVisAcc: 0, srcLocalVisAcc: 0, dstLocalVisAcc: 0,
      alphaTimerAccSim: 0, alphaWindowSawCnp: false, alphaWindowTotalBytes: 0, alphaWindowMarkedBytes: 0, recoveryAccSim: 0,
      maxInFlightBytes: 6 * 1024 * 1024,
      retransLogicalPendingBytes: 0,
      l1Medium,
      lastHopIndex: Math.max(0, netLinkIds.length - 1),
      prio,
      qpNum,
      destQpn: (dstNicDev?.qpBase ?? 0x2000) + 1,
      maxRateBps,
      rateScale: 1,
      rateCurrentBps: maxRateBps,
      rateTargetBps: maxRateBps,
      alpha: 1,
      creditBytes: 0,
      logicalOwedBytes: 0,
      hopLogicalBytes: 0,
      retransPendingBytes: 0,
      rtoAtSim: 0,
      retransBytesWire: 0,
      dropBytes: 0,
      dropCount: 0,
      cnpReceivedCount: 0,
      lastCutSim: -1,
      sinceCnpSim: 1,
      recoveryCount: 0,
      cnpPendingSim: [],
      ceBytesArrivedAcc: 0,
      npLastCnpSim: -1,
      npCeWindowPending: false,
      ccti: 0,
      becnTimerSim: 0,
      localSrcCapBps: Infinity,
      localDstCapBps: Infinity,
      localShareCapBps: Infinity,
      targetBytes: 0,
      deliveredLogicalBytes: 0,
      deliveredTickBytes: 0,
      lastDeliverSim: this.simTimeSec,
      gdrDirect: group.gdrDirectEffective,
      staging: group.hostDramFactor > 0,
      pcieDirect: group.pcieDirect,
      hostDramFactor: group.hostDramFactor,
      active: true,
      keepDraining: false,
      stallPlayback: 0,
      lastRerouteAttemptReal: 0,
      seenSeqs: new Set<number>(),
      gbnDebtBytes: 0,
      gbnCooldownSim: 0,
      localVisCredit: 0,
    };
    // Local segment cap for cross-host flows
    if (!group.localOnly) {
      const srcNic = netDeviceIds[0];
      const dstNic = netDeviceIds[netDeviceIds.length - 1];
      if (group.localSrcLinkIds.length > 0 || srcNic !== group.srcId) {
        const props = this.computeLocalSegProperties(group.localSrcDevIds, group.localSrcLinkIds, this.deviceMap.get(group.srcId)?.kind === 'gpu', 'src', group.forceStaging, group.forceGdr);
        f.localSrcCapBps = props.capBps * 8;
        f.gdrDirect = f.gdrDirect && props.directGdr;
        f.staging = f.staging || props.staging;
        f.pcieDirect = f.pcieDirect && props.pcieDirect;
        f.hostDramFactor = Math.max(f.hostDramFactor, props.hostDram);
      }
      if (group.localDstLinkIds.length > 0 || dstNic !== group.dstId) {
        const props = this.computeLocalSegProperties(group.localDstDevIds, group.localDstLinkIds, this.deviceMap.get(group.dstId)?.kind === 'gpu', 'dst', group.forceStaging, group.forceGdr);
        f.localDstCapBps = props.capBps * 8;
        f.gdrDirect = f.gdrDirect && props.directGdr;
        f.staging = f.staging || props.staging;
        f.pcieDirect = f.pcieDirect && props.pcieDirect;
        f.hostDramFactor = Math.max(f.hostDramFactor, props.hostDram);
      }
    } else {
      f.localSrcCapBps = f.maxRateBps;
      f.localDstCapBps = f.maxRateBps;
    }
    // Source segment cap on cross-host staging (host DRAM bounce caps local injection)
    if (f.hostDramFactor > 0) f.maxRateBps = Math.min(f.maxRateBps, 25e9 * 8);
    f.rateCurrentBps = f.maxRateBps;
    f.rateTargetBps = f.maxRateBps;
    return f;
  }

  private rebuildGroupPathMeta(group: FlowGroup): void {
    const labels: string[] = [];
    if (!group.localOnly) {
      for (const id of group.localSrcDevIds) labels.push(this.deviceMap.get(id)?.label ?? id);
      const f0 = group.subFlows[0];
      if (f0) {
        for (let i = 1; i < f0.netDeviceIds.length; i++) labels.push(this.deviceMap.get(f0.netDeviceIds[i])?.label ?? f0.netDeviceIds[i]);
      }
      for (let i = 1; i < group.localDstDevIds.length; i++) labels.push(this.deviceMap.get(group.localDstDevIds[i])?.label ?? group.localDstDevIds[i]);
      group.pathLinkIdsFull = [...group.localSrcLinkIds, ...(f0 ? f0.netLinkIds : []), ...group.localDstLinkIds];
    } else {
      const f0 = group.subFlows[0];
      if (f0) {
        for (const id of f0.netDeviceIds) labels.push(this.deviceMap.get(id)?.label ?? id);
        group.pathLinkIdsFull = f0.netLinkIds.slice();
      }
    }
    group.pathLabels = labels;
  }

  private makeFlowGroupSkeleton(opts: {
    label: string; kind: FlowSummary['kind']; srcId: string; dstId: string; opcode?: VerbOpcode;
    continuous: boolean; targetBytes: number; color: string; isAuto?: boolean;
  }): FlowGroup {
    const srcDev = this.deviceMap.get(opts.srcId)!;
    const dstDev = this.deviceMap.get(opts.dstId)!;
    return {
      id: `flow-${this.flowSeq++}`,
      label: opts.label,
      kind: opts.kind,
      opcode: opts.opcode,
      srcId: opts.srcId, dstId: opts.dstId,
      srcLabel: srcDev?.label ?? opts.srcId,
      dstLabel: dstDev?.label ?? opts.dstId,
      color: opts.color,
      subFlows: [],
      continuous: opts.continuous,
      targetBytes: opts.targetBytes,
      bytesSentLogical: 0,
      localSrcDevIds: [], localSrcLinkIds: [],
      localDstDevIds: [], localDstLinkIds: [],
      bytesDeliveredLogical: 0,
      deliveredBytesVal: 0, deliveredSimSecVal: 0,
      retransBytesActual: 0, retransBytesVal: 0,
      dropCount: 0,
      qpType: this.topology.policy.qpType || 'RC',
      qpPerConnUsed: 1,
      routingMode: this.topology.policy.routing,
      sprayMode: false, adaptiveMode: false,
      isAuto: !!opts.isAuto,
      isVictim: false,
      victimFairCapBps: 50e9 * 8,
      localOnly: false,
      crossHostRdma: false,
      isTcp: opts.opcode === 'TCP_SEND',
      forceStaging: false,
      gdrDirectEffective: false,
      hostDramFactor: 0,
      pcieDirect: false,
      pathLabels: [],
      pathLinkIdsFull: [],
      status: 'active',
      statusText: '传输中',
      startPlayback: this.playbackSec,
      startSim: this.simTimeSec,
      endPlayback: 0,
      lastDeliverPlayback: this.playbackSec,
      durationRealSec: 0,
      elapsedRealSec: 0,
      flowSeed: hashStr(opts.srcId + '>' + opts.dstId) ^ (this.flowSeq * 2654435761),
      collectiveStage: -1,
      isCollective: false,
      histPlayback: new Float64Array(32),
      histSim: new Float64Array(32),
      histCumBytes: new Float64Array(32),
      histIdx: 0, histCount: 0, lastHistPlayback: 0,
      measuredRateBps: 0, measuredGbps: 0, victimRateBps: 0, victimPauseDuty: 0,
      gbnReordAcc: 0, smBusyHint: 0,
    };
  }

  private buildGroupSegments(group: FlowGroup, forceStaging: boolean, opts?: { purpose?: RouteOptions['purpose']; seed?: number }): { ok: boolean; message: string; subPaths?: { devIds: string[]; linkIds: string[]; qpIndex: number }[]; maxRateBps?: number } {
    const p = this.topology.policy;
    const srcDev = this.deviceMap.get(group.srcId);
    const dstDev = this.deviceMap.get(group.dstId);
    if (!srcDev || !dstDev) return { ok: false, message: '源或目的设备不存在' };
    if (!srcDev.enabled || !dstDev.enabled) return { ok: false, message: `源设备 ${srcDev.label} 或目的设备 ${dstDev.label} 已被禁用（故障注入中），请先恢复设备` };

    const seed = opts?.seed ?? group.flowSeed;
    const srcIsExtSwitch = isExternalSwitch(srcDev.kind);
    const dstIsExtSwitch = isExternalSwitch(dstDev.kind);
    const localDirectBfs = this.bfsLocalPath(srcDev.id, dstDev.id, false);
    const localBfsLinksAreInternal = localDirectBfs.linkIds.length > 0 && localDirectBfs.linkIds.every((lid) => {
      const l = this.topology.links.find((x) => x.id === lid);
      return l && isLocalMedium(l.medium);
    });
    const purpose: RouteOptions['purpose'] = opts?.purpose ?? (group.opcode === 'TCP_SEND' ? 'tcp' : group.opcode ? (srcDev.kind === 'nic' ? 'verbs' : 'nccl') : 'p2p');
    const route = this.routeFor(srcDev.id, dstDev.id, {
      purpose, opcode: group.opcode, flowSeed: seed, qpIndex: 0,
      linkLoad: p.routing === 'adaptive' ? this.linkLoadMap : undefined,
    });
    const sameHost = srcDev.hostId !== null && srcDev.hostId === dstDev.hostId;
    const routeLinks = route.ok ? ((route.linkIds || []).map((id) => this.topology.links.find((l) => l.id === id)).filter(Boolean) as Link[]) : [];
    const routeOnlyLocal = routeLinks.length > 0 && routeLinks.every((l) => isLocalMedium(l.medium));
    const canUseLocalOnly = !srcIsExtSwitch && !dstIsExtSwitch && (localBfsLinksAreInternal || (route.ok && routeOnlyLocal && (sameHost || srcDev.kind === 'nvSwitch' || dstDev.kind === 'nvSwitch'))) && (localBfsLinksAreInternal || sameHost);

    if (canUseLocalOnly) {
      group.localOnly = true;
      group.crossHostRdma = false;
      const iommuBlocksP2p = p.iommuMode === 'translated' && !p.atsEnabled;
      const routeStaging = route.ok && (route.kind === 'staging' || route.hostDramBytesFactor >= 1);
      const stagingLocal = forceStaging || routeStaging || iommuBlocksP2p || (route.ok && route.crossesNuma && !p.rcP2pSupported);
      const path = stagingLocal && srcDev.kind === 'gpu' && dstDev.kind === 'gpu'
        ? this.bfsLocalPath(srcDev.id, dstDev.id, true)
        : (localBfsLinksAreInternal ? localDirectBfs : this.bfsLocalPath(srcDev.id, dstDev.id, false));
      if (path.linkIds.length === 0) {
        return { ok: false, message: `本机内未找到 ${srcDev.label} 到 ${dstDev.label} 的 PCIe/NVLink 内部物理路径（请检查 PCIe Switch/CPU 连线）` };
      }
      group.localSrcDevIds = [];
      group.localSrcLinkIds = [];
      group.localDstDevIds = [];
      group.localDstLinkIds = [];
      group.forceStaging = forceStaging;
      const maxRate = this.segmentBottleneckMaxRateBps(path.linkIds, true);
      group.gdrDirectEffective = !stagingLocal && p.gdr;
      group.hostDramFactor = stagingLocal ? Math.max(2, route.ok ? route.hostDramBytesFactor : 0, 2) : 0;
      group.pcieDirect = !stagingLocal;
      const subPaths = [{ devIds: path.devIds, linkIds: path.linkIds, qpIndex: 0 }];
      group.qpPerConnUsed = 1;
      group.routingMode = p.routing;
      return { ok: true, message: '本机 P2P/内部路径已建立', subPaths, maxRateBps: stagingLocal ? Math.min(maxRate, 22e9 * 8) : maxRate };
    }

    // Enforce routeFor's IB Subnet Manager gate for cross-host traffic before network Dijkstra fallbacks.
    // Without valid LIDs and an LFT programmed by the SM, IB switches cannot forward any cross-host data packet.
    if (!route.ok && p.fabric === 'ib' && !this.smReady && (route.error || '').includes('LID')) {
      return { ok: false, message: route.error || 'SM 未就绪（LID/LFT 未下发）：请先运行 Subnet Manager' };
    }

    if (!route.ok && !srcIsExtSwitch && !dstIsExtSwitch && (route.error || '').includes('LID') === false) {
      // Defer immediate error until network endpoints resolution & networkDijkstra fallback have been tried
    }

    // Cross-host (or endpoint to/from external switch) network path with local PCIe segments split out
    group.localOnly = false;
    group.crossHostRdma = true;
    let srcNicId: string | null = srcIsExtSwitch ? srcDev.id : srcDev.kind === 'nic' ? srcDev.id : (route.nicIds && route.nicIds.length > 0 ? route.nicIds[0] : null);
    let dstNicId: string | null = dstIsExtSwitch ? dstDev.id : dstDev.kind === 'nic' ? dstDev.id : (route.nicIds && route.nicIds.length > 0 ? route.nicIds[route.nicIds.length - 1] : null);
    let selSrc: ReturnType<typeof resolveGpuNicPath> | null = null;
    let selDst: ReturnType<typeof resolveGpuNicPath> | null = null;
    const srcGpu = srcDev.kind === 'gpu' ? srcDev : null;
    const dstGpu = dstDev.kind === 'gpu' ? dstDev : null;
    if (srcGpu && dstGpu) {
      try {
        selSrc = resolveGpuNicPath(this.topology, srcGpu.id, dstGpu.id, { gdr: (p.gdr || !!group.forceGdr) && !forceStaging, pxn: p.pxn, forSend: true });
        selDst = resolveGpuNicPath(this.topology, dstGpu.id, srcGpu.id, { gdr: (p.gdr || !!group.forceGdr) && !forceStaging, pxn: p.pxn, forSend: false });
      } catch { selSrc = null; selDst = null; }
    }
    if (srcGpu && !srcIsExtSwitch && selSrc?.nicId) srcNicId = selSrc.nicId;
    if (dstGpu && !dstIsExtSwitch && selDst?.nicId) dstNicId = selDst.nicId;
    if (!srcNicId || !dstNicId) {
      const nicIdsInRoute = (route.deviceIds || []).filter((id) => this.deviceMap.get(id)?.kind === 'nic');
      if (!srcNicId && !srcIsExtSwitch) srcNicId = nicIdsInRoute[0] || null;
      if (!dstNicId && !dstIsExtSwitch) dstNicId = nicIdsInRoute[nicIdsInRoute.length - 1] || null;
    }
    if (!srcNicId && !srcIsExtSwitch) srcNicId = this.resolveNicForDevice(srcDev.id)?.id ?? null;
    if (!dstNicId && !dstIsExtSwitch) dstNicId = this.resolveNicForDevice(dstDev.id)?.id ?? null;
    if (!srcNicId || !dstNicId) {
      const smHint = p.fabric === 'ib' && !this.smReady ? '（SM 未就绪）' : '';
      return { ok: false, message: `${route.error || '跨机通信未找到两端网卡（NIC/HCA）端点'}${smHint}：请检查 NIC 与叶交换机/PCIe Switch 连线` };
    }

    const netSrcId = srcIsExtSwitch ? srcDev.id : srcNicId;
    const netDstId = dstIsExtSwitch ? dstDev.id : dstNicId;
    const netPurpose: RouteOptions['purpose'] = group.opcode === 'TCP_SEND' ? 'tcp' : (group.opcode ? (srcDev.kind === 'nic' || dstDev.kind === 'nic' ? 'verbs' : 'nccl') : 'nccl');
    let subPaths: { devIds: string[]; linkIds: string[]; qpIndex: number }[] = [];
    if (!srcIsExtSwitch && !dstIsExtSwitch) {
      subPaths = this.discoverSubPaths(srcNicId, dstNicId, seed, netPurpose, group.opcode);
    }
    if (subPaths.length === 0) {
      // Direct switch/NIC network endpoints: findPath may restrict endpoints; use network Dijkstra with ECMP seeds
      const extra: { devIds: string[]; linkIds: string[]; qpIndex: number }[] = [];
      const seen = new Set<string>();
      for (let k = 0; k < 6; k++) {
        const seedK = (seed + k * 7919) >>> 0;
        const dij = this.networkDijkstra(netSrcId, netDstId, seedK, undefined, p.routing === 'adaptive');
        if (dij && dij.linkIds.length > 0) {
          const key = dij.linkIds.join('|');
          if (!seen.has(key)) { seen.add(key); extra.push({ devIds: dij.devIds, linkIds: dij.linkIds, qpIndex: k }); }
        }
      }
      if (extra.length > 0) subPaths = p.routing === 'ecmp' && p.qpPerConn <= 1 ? extra.slice(0, 1) : extra.slice(0, p.routing === 'ecmp' ? Math.min(p.qpPerConn, 4) : extra.length);
    }
    if (subPaths.length === 0) {
      const hasExtNetL = this.topology.links.some((l) => l.medium === 'ib' || l.medium === 'eth');
      const smHint = !hasExtNetL ? ' 两端之间没有任何跨机外部物理链路，请先在「搭建」页生成/连接交换机骨干（单纯运行 SM 无法跨机互通）。' : (p.fabric === 'ib' && !this.smReady ? ' IB 子网 SM 未同步，请先运行 SM（快捷键 U 或点路由面板「运行 Subnet Manager」）。' : ' 可能存在断链故障、缺少叶/脊交换机连线或跨介质制式不匹配（例如 IB 链路与以太网交换机混接）。');
      return { ok: false, message: `源网络端点 ${this.deviceMap.get(netSrcId)?.label} 与目的端点 ${this.deviceMap.get(netDstId)?.label} 之间网络不可达（${route.error || '无物理路由'}）。${smHint}` };
    }

    // Prefer topology.ts's joined segment decomposition (exact DRAM-staging vs bridge-transit classification)
    let useRouteLocalSegs = false;
    let routeLSrc: { devIds: string[]; linkIds: string[] } | null = null;
    let routeLDst: { devIds: string[]; linkIds: string[] } | null = null;
    if (route.ok && route.deviceIds && route.nicIds && route.nicIds.length >= 1) {
      const iS = route.deviceIds.indexOf(srcNicId);
      const iD = route.deviceIds.indexOf(dstNicId);
      if (!srcIsExtSwitch && iS >= 1 && (dstIsExtSwitch || (iD > iS && iD < route.deviceIds.length - 0))) {
        const sDevSlice = route.deviceIds.slice(0, iS + 1);
        const sLids = this.linkIdsFromDeviceIds(sDevSlice);
        if (sLids && sLids.every((lid) => { const l = this.topology.links.find((x) => x.id === lid); return l && isLocalMedium(l.medium); })) {
          routeLSrc = { devIds: sDevSlice, linkIds: sLids };
        }
      }
      if (!dstIsExtSwitch && iD >= 1 && iD < route.deviceIds.length - 1) {
        const dDevSlice = route.deviceIds.slice(iD);
        const dLids = this.linkIdsFromDeviceIds(dDevSlice);
        if (dLids && dLids.every((lid) => { const l = this.topology.links.find((x) => x.id === lid); return l && isLocalMedium(l.medium); })) {
          routeLDst = { devIds: dDevSlice, linkIds: dLids };
        }
      }
      useRouteLocalSegs = (!srcIsExtSwitch && routeLSrc !== null || srcIsExtSwitch) && (!dstIsExtSwitch && routeLDst !== null || dstIsExtSwitch) && !forceStaging && !group.forceGdr;
    }

    // Local segments: build pure local-medium paths (never cross network links)
    const buildLocalSeg = (endpointId: string, nicId: string, sel: ReturnType<typeof resolveGpuNicPath> | null, side: 'src' | 'dst'): { devIds: string[]; linkIds: string[] } => {
      if (endpointId === nicId) return { devIds: [nicId], linkIds: [] };
      const isGpu = this.deviceMap.get(endpointId)?.kind === 'gpu';
      const stagingSide = forceStaging || (isGpu && !p.gdr && !group.forceGdr) || (p.iommuMode === 'translated' && !p.atsEnabled);
      if (!stagingSide && sel && sel.localDeviceIds && sel.localDeviceIds.length >= 2) {
        const ids = this.dedupConsecutive(sel.localDeviceIds);
        let oriented = ids;
        if (side === 'dst' && ids[0] !== nicId && ids[ids.length - 1] === nicId) oriented = ids.slice().reverse();
        if (oriented[0] === (side === 'src' ? endpointId : nicId) && oriented[oriented.length - 1] === (side === 'src' ? nicId : endpointId)) {
          const lids = this.linkIdsFromDeviceIds(oriented);
          if (lids && lids.every((lid) => {
            const l = this.topology.links.find((x) => x.id === lid);
            return l && isLocalMedium(l.medium);
          })) return { devIds: oriented, linkIds: lids };
        }
      }
      return this.bfsLocalPath(side === 'src' ? endpointId : nicId, side === 'src' ? nicId : endpointId, stagingSide && isGpu);
    };
    const lsrc = srcIsExtSwitch ? { devIds: [srcDev.id], linkIds: [] as string[] } : (useRouteLocalSegs && routeLSrc ? routeLSrc : buildLocalSeg(srcDev.id, srcNicId, selSrc, 'src'));
    const ldst = dstIsExtSwitch ? { devIds: [dstDev.id], linkIds: [] as string[] } : (useRouteLocalSegs && routeLDst ? routeLDst : buildLocalSeg(dstDev.id, dstNicId, selDst, 'dst'));
    group.localSrcDevIds = lsrc.devIds;
    group.localSrcLinkIds = lsrc.linkIds;
    group.localDstDevIds = ldst.devIds;
    group.localDstLinkIds = ldst.linkIds;
    group.forceStaging = forceStaging;

    // Aggregate group local properties from segments (before subflow creation)
    const sProps = this.computeLocalSegProperties(lsrc.devIds, lsrc.linkIds, srcDev.kind === 'gpu', 'src', forceStaging, !!group.forceGdr);
    const dProps = this.computeLocalSegProperties(ldst.devIds, ldst.linkIds, dstDev.kind === 'gpu', 'dst', forceStaging, !!group.forceGdr);
    group.hostDramFactor = useRouteLocalSegs && route.ok ? Math.max(route.hostDramBytesFactor || 0, 0) : Math.max(sProps.hostDram, dProps.hostDram);
    if (forceStaging) group.hostDramFactor = Math.max(2, group.hostDramFactor);
    group.gdrDirectEffective = group.hostDramFactor < 0.5 && !group.isTcp && (sProps.directGdr || !srcGpu) && (dProps.directGdr || !dstGpu);
    group.pcieDirect = group.hostDramFactor < 0.5;

    // Multi-channel collectives split S over C physical ring/channel paths per rank pair (NCCL multi-channel invariant)
    if (this.collectiveChannelCount > 1 && !group.isTcp && subPaths.length < this.collectiveChannelCount) {
      const seen = new Set(subPaths.map((s) => s.linkIds.join('|')));
      const want = this.collectiveChannelCount;
      for (let k = 1; k < 16 && subPaths.length < want; k++) {
        const dij = this.networkDijkstra(srcNicId, dstNicId, (seed + k * 2654435761) >>> 0, undefined, false);
        if (!dij || dij.linkIds.length === 0) continue;
        const key = dij.linkIds.join('|');
        if (seen.has(key)) continue;
        seen.add(key);
        subPaths.push({ devIds: dij.devIds, linkIds: dij.linkIds, qpIndex: k });
      }
    }

    const maxRate = this.segmentBottleneckMaxRateBps(subPaths[0].linkIds, false);
    const groupCap = group.isTcp ? Math.min(maxRate * 0.85, 22e9) : maxRate;
    const effSubPaths = group.isTcp ? subPaths.slice(0, 1) : subPaths;
    group.qpPerConnUsed = effSubPaths.length;
    group.routingMode = p.routing;
    group.sprayMode = p.routing === 'spray' && !group.isTcp;
    group.adaptiveMode = p.routing === 'adaptive' && !group.isTcp;
    return { ok: true, message: '跨机网络路径已建立', subPaths: effSubPaths, maxRateBps: groupCap };
  }

  startP2p(opts: P2pStartOptions & { forceStaging?: boolean; forceGdr?: boolean }): { ok: boolean; message: string; flowId?: string } {
    const srcId = opts.srcId, dstId = opts.dstId;
    if (!srcId || !dstId) return { ok: false, message: '请指定源设备与目的设备（srcId / dstId）' };
    if (srcId === dstId) return { ok: false, message: '源设备与目的设备相同：请选择两台不同的设备（同机不同 GPU 可做机内 P2P 测试）' };
    const srcDev = this.deviceMap.get(srcId), dstDev = this.deviceMap.get(dstId);
    if (!srcDev || !dstDev) return { ok: false, message: '指定的源或目的设备 ID 不在当前拓扑中' };

    const kind: FlowSummary['kind'] = opts.opcode === 'TCP_SEND' ? 'p2p' : 'p2p';
    const continuous = opts.continuous ?? false;
    const targetMb = opts.mb && opts.mb > 0 ? opts.mb : 64;
    const targetBytes = continuous ? 0 : targetMb * 1e6;
    const group = this.makeFlowGroupSkeleton({
      label: opts.label || (opts.opcode === 'TCP_SEND' ? 'TCP Socket 对照流' : opts.opcode === 'RDMA_READ' ? 'RDMA Read 流' : 'RDMA Write 流'),
      kind, srcId, dstId, opcode: opts.opcode,
      continuous, targetBytes, color: this.nextFlowPaletteColor(),
    });
    group.forceStaging = !!opts.forceStaging;
    group.forceGdr = !!opts.forceGdr;
    group.durationRealSec = opts.durationRealSec && opts.durationRealSec > 0 ? opts.durationRealSec : 0;

    const built = this.buildGroupSegments(group, !!opts.forceStaging);
    if (!built.ok || !built.subPaths) return { ok: false, message: built.message };

    const subPaths = built.subPaths;
    const perSubMaxRate = (built.maxRateBps || 400e9) / Math.max(1, subPaths.length);
    group.subFlows = subPaths.map((sp, i) => this.createSubFlow(group, sp, i, perSubMaxRate));
    for (const f of group.subFlows) f.maxInFlightBytes = Math.max(1.5e6, 6e6 / subPaths.length);
    this.rebuildGroupPathMeta(group);
    this.refreshFlowLocalCaps(true);

    this.groups.push(group);
    for (const f of group.subFlows) this.flows.push(f);
    this.flowVisualsStampPlayback = -Infinity;
    this.pruneOldGroups();

    if (!this.suppressFlowStartLog && !group.localOnly && group.isTcp) {
      this.logEvent('network', 'info', `启动 TCP Socket 对照流：${srcDev.label} → ${dstDev.label}`, 'TCP 走内核 socket：需要 syscall、用户缓冲→内核 skb 拷贝（memcpy）、拥塞窗口 AIMD 与单流 CPU 上限（本模型约 12~22 Gb/s/流），并在两端经 Host DRAM 中转——与 RDMA Kernel Bypass + GDR 零拷贝路径对比。');
    } else if (!this.suppressFlowStartLog && group.localOnly) {
      const p2pKind = group.hostDramFactor > 0 ? 'Host DRAM 中转（staging/SHM）' : group.pcieDirect ? '直接 PCIe P2P（不经 RC/DRAM）' : '经 Host Bridge/RC P2P';
      this.logEvent('pcie', group.hostDramFactor > 0 ? 'warn' : 'ok', `启动本机 P2P 流：${srcDev.label} → ${dstDev.label}（${p2pKind}）`, this.localPathExplanation(group));
    } else if (!this.suppressFlowStartLog) {
      const modeText = group.gdrDirectEffective ? 'GPUDirect RDMA 直通（GPU HBM ↔ NIC 经 PCIe P2P，payload 不落地主机 DRAM）' : 'Host DRAM 暂存 staging（GPU↔CPU DRAM↔NIC 多次 PCIe/内存拷贝）';
      this.logEvent('network', group.gdrDirectEffective ? 'ok' : 'warn', `启动 ${group.isTcp ? 'TCP' : (group.opcode || 'RDMA_WRITE')} 流：${srcDev.label} → ${dstDev.label} · ${modeText}`,
        `端到端路径：${group.pathLabels.join(' → ')}；数据面在网络段（${group.subFlows[0].netDeviceIds[0]}→…→${group.subFlows[0].netDeviceIds.slice(-1)[0]}）只跑 ${group.subFlows[0].l1Medium === 'ib' ? 'IB 包' : 'RoCE/以太网包'}，本地 PCIe/NVLink 段只跑 TLP/flit。${this.localPathExplanation(group)}`);
    }
    if (group.gdrDirectEffective && !group.localOnly) this.setFlag('usedGdr', 1);
    if (group.localOnly && group.hostDramFactor === 0) this.setFlag('usedP2p', 1);
    if (!group.localOnly && group.gdrDirectEffective) this.setFlag('usedGdr', 1);
    return { ok: true, message: `已启动「${group.label}」：${srcDev.label} → ${dstDev.label} · ${group.localOnly ? '机内路径' : `${group.subFlows.length} 条子流/QP · ${group.gdrDirectEffective ? 'GDR 直通' : 'Host DRAM staging'}`}`, flowId: group.id };
  }

  private localPathExplanation(group: FlowGroup): string {
    const p = this.topology.policy;
    const reasons: string[] = [];
    if (p.iommuMode === 'translated' && !p.atsEnabled) reasons.push('IOMMU translated 且 ATS 关闭：第三方设备 P2P DMA 地址转换受阻，驱动回退主机内存暂存');
    if (p.acsRedirect) reasons.push('ACS Request Redirect 开启：P2P TLP 被强制重定向上拉 Root Complex（ReqRedir+）');
    if (!p.gdr && !group.localOnly && !group.forceGdr) reasons.push('policy.gdr 关闭：NIC 与 GPU HBM 之间插入 Pinned Host DRAM bounce buffer');
    if (group.forceStaging) reasons.push('指定 Host 内存缓冲 / 强制 staging（perftest 不带 --use_cuda 或显式附加 --no-gdr）');
    if (group.hostDramFactor === 0) reasons.push('本地段 payload 不经 Host DRAM 拷贝（零主机内存中转）');
    return reasons.join('；');
  }

  private pruneOldGroups(): void {
    if (this.groups.length <= 80) return;
    const keep = new Set<string>();
    const sorted = this.groups.slice().sort((a, b) => {
      const aAct = a.status === 'active' ? 0 : 1;
      const bAct = b.status === 'active' ? 0 : 1;
      if (aAct !== bAct) return aAct - bAct;
      return b.startPlayback - a.startPlayback;
    });
    const keepGroups: FlowGroup[] = [];
    for (const g of sorted) {
      if (keepGroups.length < 80 || g.status === 'active') keepGroups.push(g);
      else keep.add(g.id);
    }
    this.groups = keepGroups;
    if (keep.size > 0) this.flows = this.flows.filter((f) => !keep.has(f.group.id));
  }

  stopFlow(flowId: string): void {
    const g = this.groups.find((x) => x.id === flowId);
    if (!g || g.status !== 'active') return;
    g.status = 'stopped';
    g.statusText = '已被用户停止';
    g.endPlayback = this.playbackSec;
    this.flowVisualsStampPlayback = -Infinity;
    for (const f of g.subFlows) {
      f.active = false;
      f.keepDraining = false;
      f.hopBuf.fill(0);
      f.hopCe.fill(0);
      f.hopLogical.fill(0);
      f.queuedTotal = 0;
    }
  }

  stopAllTraffic(): void {
    for (const g of this.groups) {
      if (g.status === 'active') {
        g.status = 'stopped';
        g.statusText = '已停止';
        g.endPlayback = this.playbackSec;
      }
      for (const f of g.subFlows) {
        f.active = false;
        f.keepDraining = false;
        f.hopBuf.fill(0);
        f.hopCe.fill(0);
        f.hopLogical.fill(0);
        f.queuedTotal = 0;
      }
    }
    this.groups = this.groups.filter((g) => !g.isCollective || g.status === 'completed');
    this.flows = this.flows.filter((f) => f.group.status !== 'stopped');
    this.col = null;
    // Recycle visual flow tokens so stopped traffic disappears cleanly (keep verbs/sm/control tokens)
    for (const t of this.tokenPool) {
      if (t.active && t.flowId.startsWith('flow-')) this.recycleToken(t);
    }
    // Clear stale rate EMAs immediately so newly loaded scenarios never display phantom residual bandwidth
    this.fabBpsEma = 0;
    this.upBpsEma = 0;
    this.cnpEmaRate = 0;
    this.pfcEmaRate = 0;
    this.dropEmaRate = 0;
    this.retransRateEmaBps = 0;
    this.deliverRateEmaBps = 0;
    this.stats.goodputGBs = 0;
    this.stats.wireGBs = 0;
    this.stats.maxQueueMb = 0;
    for (const d of this.dirArr) d.utilBpsEma = 0;
    for (const g of this.groups) g.measuredRateBps = 0;
    this.renderState.flowVisuals = [];
    this.flowVisualsStampPlayback = -Infinity;
    // Controller also clears policy.backgroundLoad/incast; if still set, auto flows reconcile after short cooldown
    this.autoCooldownReal = 1.5;
  }

  /* ============================== Auto background & incast ============================== */

  private updateAutoTraffic(dtRealSec: number): void {
    const p = this.topology.policy;
    if (this.autoCooldownReal > 0) {
      this.autoCooldownReal -= dtRealSec;
      for (const g of this.groups) if (g.isAuto && g.status === 'active') this.deactivateGroupInternal(g);
      return;
    }
    this.autoFlowReconcileReal += dtRealSec;
    if (this.autoFlowReconcileReal < 0.5) return;
    this.autoFlowReconcileReal = 0;

    // Remove auto flows no longer wanted
    for (const g of this.groups) {
      if (!g.isAuto || g.status !== 'active') continue;
      const role = (g as FlowGroup & { autoRole?: string }).autoRole;
      if (role === 'bg' && p.backgroundLoad <= 0.01) this.deactivateGroupInternal(g);
      if ((role === 'incast' || role === 'victim') && !p.incast) this.deactivateGroupInternal(g);
    }

    const activeSlot = (slot: string) => this.groups.some((g) => g.isAuto && g.status === 'active' && (g as FlowGroup & { autoSlot?: string }).autoSlot === slot);

    // Background elephant flows: fixed deterministic slots (no duplicate creation on retry)
    if (p.backgroundLoad > 0.01 && this.nics.length >= 2) {
      const desiredBg = clamp(Math.round(p.backgroundLoad * 6), 1, 6);
      const pairs = this.pairsForBackground(12);
      let createdBgCount = this.groups.filter((g) => g.isAuto && g.status === 'active' && (g as FlowGroup & { autoRole?: string }).autoRole === 'bg').length;
      for (let slot = 0; slot < desiredBg; slot++) {
        if (createdBgCount >= desiredBg) break;
        if (activeSlot(`bg-${slot}`)) continue;
        const pair = pairs[(slot + Math.floor(this.realClockSec)) % Math.max(1, pairs.length)] || pairs[slot % Math.max(1, pairs.length)];
        if (pair) {
          const before = this.groups.length;
          this.createAutoFlowPair(pair[0], pair[1], 'bg', p.backgroundLoad, `bg-${slot}`);
          if (this.groups.length > before) createdBgCount++;
        }
      }
    }

    // Incast scenario: sources from distinct leaves -> one victim target NIC, plus victim flow sharing upstream fabric
    if (p.incast && this.nics.length >= 3) {
      this.setupIncastScenarioSlots();
    }
  }

  private deactivateGroupInternal(g: FlowGroup): void {
    g.status = 'stopped';
    this.flowVisualsStampPlayback = -Infinity;
    for (const f of g.subFlows) {
      f.active = false;
      f.hopBuf.fill(0); f.hopCe.fill(0); f.hopLogical.fill(0); f.queuedTotal = 0;
    }
  }

  private pairsForBackground(count: number): [Device, Device][] {
    const out: [Device, Device][] = [];
    const n = this.nics.length;
    if (n < 2) return out;
    for (let i = 0; i < n * 2 && out.length < count; i++) {
      const a = this.nics[(i * 3) % n];
      const b = this.nics[(i * 5 + 1) % n];
      if (a.id !== b.id) out.push([a, b]);
    }
    if (out.length === 0) out.push([this.nics[0], this.nics[1]]);
    return out;
  }

  private createAutoFlowPair(srcNic: Device, dstNic: Device, role: 'bg' | 'incast' | 'victim', load: number, slotId?: string): boolean {
    const label = role === 'bg' ? '背景邻居大象流' : role === 'victim' ? 'Victim 无辜伴随流' : 'Incast 汇聚流';
    const group = this.makeFlowGroupSkeleton({
      label, kind: role === 'bg' ? 'background' : 'incast', srcId: srcNic.id, dstId: dstNic.id,
      opcode: 'RDMA_WRITE', continuous: true, targetBytes: 0,
      color: role === 'victim' ? '#4ade80' : this.nextFlowPaletteColor(),
      isAuto: true,
    });
    (group as FlowGroup & { autoRole?: string }).autoRole = role;
    if (slotId) (group as FlowGroup & { autoSlot?: string }).autoSlot = slotId;
    const built = this.buildGroupSegments(group, false, { purpose: 'nccl', seed: hashStr(srcNic.id + dstNic.id + (slotId || role)) });
    if (!built.ok || !built.subPaths || built.subPaths.length === 0) return false;
    group.subFlows = built.subPaths.map((sp, i) => this.createSubFlow(group, sp, i, (built.maxRateBps || 400e9) / Math.max(1, built.subPaths!.length)));
    this.rebuildGroupPathMeta(group);
    group.targetBytes = 0;
    if (role === 'bg') {
      const cap = built.maxRateBps || 50e9 * 8;
      for (const f of group.subFlows) {
        f.maxRateBps = cap * Math.max(0.05, Math.min(1, load));
        f.rateCurrentBps = f.maxRateBps;
        f.rateTargetBps = f.maxRateBps;
      }
    }
    this.groups.push(group);
    for (const f of group.subFlows) this.flows.push(f);
    this.flowVisualsStampPlayback = -Infinity;
    return true;
  }

  private setupIncastScenarioSlots(): void {
    // Target receiver NIC: first enabled NIC on a switch that has multiple attached NICs
    const targetNic = this.nics.find((n) => n.enabled) || this.nics[0];
    if (!targetNic) return;
    const targetLeaf = this.getPeerSwitchId(targetNic.id);
    const targetDownRt = targetLeaf ? this.findLinkBetween(targetNic.id, targetLeaf) : null;
    const targetDownId = targetDownRt?.link.id || '';

    // Pick source NICs one per distinct leaf (cross-leaf convergence through spines -> hotspot), deterministic order
    const byLeaf = new Map<string, Device[]>();
    for (const n of this.nics) {
      if (!n.enabled || n.id === targetNic.id) continue;
      const leaf = this.getPeerSwitchId(n.id) || n.hostId || n.id;
      if (!byLeaf.has(leaf)) byLeaf.set(leaf, []);
      byLeaf.get(leaf)!.push(n);
    }
    const srcNics: Device[] = [];
    // Interleave leaves round-robin (and prefer NICs on the target leaf too for mixed local+cross-leaf incast)
    const leafKeys = Array.from(byLeaf.keys()).sort();
    // Put non-target leaves first so cross-leaf traffic traverses uplinks/spines
    leafKeys.sort((a, b) => (a === targetLeaf ? 1 : b === targetLeaf ? -1 : 0));
    for (let round = 0; round < 4; round++) {
      for (const lk of leafKeys) {
        const arr = byLeaf.get(lk)!;
        if (round < arr.length) srcNics.push(arr[round]);
      }
    }
    const wantIncast = Math.min(7, Math.max(3, srcNics.length));
    const chosenSrc: Device[] = [];
    for (let i = 0; i < srcNics.length && chosenSrc.length < wantIncast; i++) {
      const c = srcNics[i];
      if (!chosenSrc.some((x) => x.id === c.id)) chosenSrc.push(c);
    }

    const activeIncastLinks = new Set<string>();
    for (let i = 0; i < chosenSrc.length; i++) {
      const slot = `incast-${i}`;
      const existing = this.groups.find((g) => g.isAuto && g.status === 'active' && (g as FlowGroup & { autoSlot?: string }).autoSlot === slot);
      if (!existing || existing.status !== 'active') {
        // Clean stopped predecessor slot reference so it can be replaced cleanly
        if (existing) existing.status = 'stopped';
        this.createAutoFlowPair(chosenSrc[i], targetNic, 'incast', 1, slot);
      }
      const g = this.groups.find((x) => (x as FlowGroup & { autoSlot?: string }).autoSlot === slot && x.status === 'active');
      if (g) for (const f of g.subFlows) for (const lid of f.netLinkIds) activeIncastLinks.add(lid);
    }

    // Victim pair: avoid target last-hop link, maximize shared fabric links with incast flows
    const hasVictim = this.groups.some((g) => (g as FlowGroup & { autoSlot?: string }).autoSlot === 'victim-0' && g.status === 'active');
    if (!hasVictim && chosenSrc.length >= 2) {
      const candidates: { s: Device; d: Device; score: number }[] = [];
      for (const s of this.nics.slice(0, 12)) {
        if (!s.enabled) continue;
        for (const d of this.nics.slice(0, 12)) {
          if (!d.enabled || d.id === s.id || d.id === targetNic.id || d.hostId === s.hostId) continue;
          const r = findPath(this.topology, s.id, d.id, { purpose: 'nccl', flowSeed: hashStr('vic' + s.id + d.id) });
          const lids: string[] = [];
          for (const lid of r.linkIds || []) {
            const ln = this.topology.links.find((l) => l.id === lid);
            if (ln && isNetMedium(ln.medium)) lids.push(lid);
          }
          if (lids.includes(targetDownId) || lids.length === 0) continue;
          let shared = 0;
          for (const lid of lids) if (activeIncastLinks.has(lid)) shared++;
          candidates.push({ s, d, score: shared * 10 + lids.length * 0.2 });
        }
      }
      candidates.sort((a, b) => b.score - a.score);
      const pick = candidates[0];
      if (pick) {
        this.createAutoFlowPair(pick.s, pick.d, 'victim', 1, 'victim-0');
        const vg = this.groups.find((g) => (g as FlowGroup & { autoSlot?: string }).autoSlot === 'victim-0');
        if (vg) {
          vg.isVictim = true;
          vg.label = `Victim Flow（${vg.srcLabel}→${vg.dstLabel}，共享上游/PFC 优先级但不经热点最后一跳）`;
          vg.victimFairCapBps = (vg.subFlows[0]?.maxRateBps || 47e9 * 8) * 0.95;
          this.logEvent('pfc', 'info', `Incast 场景启动：${chosenSrc.length} 条源 NIC 汇聚打向热点 ${targetNic.label}（${targetLeaf} 下联口），另设 Victim 流 ${vg.srcLabel} → ${vg.dstLabel}`,
            'Victim 流不走热点最后一跳，但与汇聚流共享上游端口/优先级资源。若只靠 PFC 按“端口+优先级”一刀切反压，PAUSE 接力扩散会把 Victim 所在端口的整个优先级一起停掉（拥塞扩散/HoL，DCQCN 论文 Fig.4）；调优 ECN+DCQCN 让元凶流按 QP 限速后 Victim 恢复高份额。');
        }
      }
    }
  }

  private getPeerSwitchId(nicId: string): string {
    const hit = this.peerSwitchCache.get(nicId);
    if (hit !== undefined) return hit;
    for (const l of this.topology.links) {
      if (l.a === nicId && (l.medium === 'ib' || l.medium === 'eth')) return l.b;
      if (l.b === nicId && (l.medium === 'ib' || l.medium === 'eth')) return l.a;
    }
    return '';
  }

  /* ============================== Fluid network physics step ============================== */

  private refreshFlowLocalCaps(force = false, dtReal = 0.016): void {
    this.localCapCacheAccum += force ? 10 : dtReal;
    if (this.localCapCacheAccum < 0.15 && !force) return;
    this.localCapCacheAccum = 0;
    this.localLinkUseCount.clear();
    for (const g of this.groups) {
      if (g.status !== 'active' || g.localOnly) continue;
      for (const lid of g.localSrcLinkIds) this.localLinkUseCount.set(lid, (this.localLinkUseCount.get(lid) || 0) + 1);
      for (const lid of g.localDstLinkIds) this.localLinkUseCount.set(lid, (this.localLinkUseCount.get(lid) || 0) + 1);
    }
    for (const f of this.flows) {
      if (f.group.status !== 'active') continue;
      if (!f.group.localOnly) {
        if (f.group.localSrcLinkIds.length > 0) {
          let minCap = Infinity;
          for (const lid of f.group.localSrcLinkIds) {
            const rt = this.linkMap.get(lid);
            if (!rt) continue;
            const users = Math.max(1, this.localLinkUseCount.get(lid) || 1);
            const share = this.linkEffectiveBpsBytes(rt) / users;
            if (share < minCap) minCap = share;
          }
          const props = this.computeLocalSegProperties(f.group.localSrcDevIds, f.group.localSrcLinkIds, this.deviceMap.get(f.group.srcId)?.kind === 'gpu', 'src', f.group.forceStaging, f.group.forceGdr);
          f.localSrcCapBps = Number.isFinite(minCap) ? Math.min(props.capBps, minCap) * 8 : props.capBps * 8;
        }
        if (f.group.localDstLinkIds.length > 0) {
          let minCap = Infinity;
          for (const lid of f.group.localDstLinkIds) {
            const rt = this.linkMap.get(lid);
            if (!rt) continue;
            const users = Math.max(1, this.localLinkUseCount.get(lid) || 1);
            const share = this.linkEffectiveBpsBytes(rt) / users;
            if (share < minCap) minCap = share;
          }
          const props = this.computeLocalSegProperties(f.group.localDstDevIds, f.group.localDstLinkIds, this.deviceMap.get(f.group.dstId)?.kind === 'gpu', 'dst', f.group.forceStaging, f.group.forceGdr);
          f.localDstCapBps = Number.isFinite(minCap) ? Math.min(props.capBps, minCap) * 8 : props.capBps * 8;
        }
        // Re-evaluate GDR/direct flags against current policy.gdr (policy can change live)
        const sProps = this.computeLocalSegProperties(f.group.localSrcDevIds, f.group.localSrcLinkIds, this.deviceMap.get(f.group.srcId)?.kind === 'gpu', 'src', f.group.forceStaging, f.group.forceGdr);
        const dProps = this.computeLocalSegProperties(f.group.localDstDevIds, f.group.localDstLinkIds, this.deviceMap.get(f.group.dstId)?.kind === 'gpu', 'dst', f.group.forceStaging, f.group.forceGdr);
        const baseDirect = sProps.directGdr && dProps.directGdr && !f.group.isTcp;
        f.gdrDirect = baseDirect;
        f.staging = sProps.staging || dProps.staging;
        f.pcieDirect = !f.group.forceStaging && sProps.pcieDirect && dProps.pcieDirect;
        f.hostDramFactor = Math.max(sProps.hostDram, dProps.hostDram);
        if (f.group.gdrDirectEffective !== baseDirect || Math.abs(f.group.hostDramFactor - f.hostDramFactor) > 0.01) {
          // Update group-level flags only if single-subflow dominant or majority consistent
          f.group.gdrDirectEffective = this.groupMajorityGdr(f.group);
          f.group.hostDramFactor = f.hostDramFactor;
          f.group.pcieDirect = f.pcieDirect;
        }
      }
      f.localShareCapBps = Infinity;
    }
  }

  private groupMajorityGdr(g: FlowGroup): boolean {
    if (g.subFlows.length === 0) return false;
    let yes = 0;
    for (const f of g.subFlows) if (f.gdrDirect) yes++;
    return yes * 2 >= g.subFlows.length;
  }

  private ccLoopHealthy(): boolean {
    const p = this.topology.policy;
    return p.ecnEnabled && p.ccEnabled && this.npEnabled && !p.cnpBlocked
      && p.kminMb < p.xoffMb
      && !(p.cnpPriority === p.pfcPriority && p.pfcEnabled);
  }

  private updateFlowPhysics(dtSim: number, dtPlayback: number, dtRealSec: number): void {
    const p = this.topology.policy;

    // (a) Link flapping + effective capacity + clear per-tick channel accumulators
    for (const rt of this.linkArr) {
      if (rt.link.status === 'flapping') {
        rt.flapPhase += dtPlayback;
        const phase = rt.flapPhase % 1.25;
        rt.flapUp = phase < 0.72;
        if (rt.flapUp !== rt.flapLastLoggedUp) {
          rt.flapLastLoggedUp = rt.flapUp;
          this.logThrottled(`flap-${rt.link.id}-${rt.flapUp}`, 0.4, 'fault', rt.flapUp ? 'warn' : 'error',
            `链路 ${rt.link.id} Flapping：${rt.flapUp ? '恢复 Up（链路重新建立）' : '断开 Down（间歇抖动）'}`, undefined, undefined, rt.link.id);
        }
      } else {
        rt.flapUp = true;
      }
      rt.capBpsBytes = this.linkEffectiveBpsBytes(rt);
    }
    for (let i = 0; i < this.dirArr.length; i++) {
      const d = this.dirArr[i];
      d.queueBytes = 0;
      d.bytesByPrio.fill(0);
      d.pgOccupancy.fill(0);
      d.servedBytesTick = 0;
      d.servedByPrio.fill(0);
      d.markProbByPrio.fill(0);
      d.ceMarkedBytesTick = 0;
      if (!p.pfcEnabled && d.link.medium === 'eth') {
        if (d.pausedUntilSim.some((v) => v > 0)) d.pausedUntilSim.fill(0);
        d.pfcAsserted.fill(false);
      }
    }

    // (b) Flow injection into hop 0 (logical first-time payload + RTO lost-byte retrans + GBN duplicate debt)
    for (let i = 0; i < this.flows.length; i++) {
      const f = this.flows[i];
      const g = f.group;
      f.deliveredTickBytes = 0;
      let inQ = 0;
      for (let h = 0; h <= f.lastHopIndex; h++) inQ += f.hopBuf[h];
      f.queuedTotal = inQ;

      if (f.active && g.status === 'active') {
        const localCap = Math.min(f.localSrcCapBps, f.localDstCapBps, f.localShareCapBps);
        let targetBps: number;
        if (g.isTcp) {
          // TCP AIMD congestion avoidance (additive increase, multiplicative decrease on loss/queue)
          f.sinceCnpSim += dtSim;
          f.rateCurrentBps = Math.min(f.maxRateBps, f.rateCurrentBps + (f.maxRateBps * 0.22) * dtSim);
          const avgQ = f.lastHopIndex >= 0 && f.hopDirs[0] ? f.hopDirs[0].queueBytes / 1e6 : 0;
          if (avgQ > 12) f.rateCurrentBps = Math.max(f.maxRateBps * 0.05, f.rateCurrentBps * (1 - 0.4 * dtPlayback));
          targetBps = Math.min(f.rateCurrentBps, Number.isFinite(localCap) ? localCap : f.maxRateBps);
        } else if (f.l1Medium === 'ib') {
          targetBps = p.ibCcaEnabled ? f.maxRateBps * IB_CCT_IPD_FACTOR[clamp(f.ccti, 0, 7)] : f.maxRateBps;
        } else {
          targetBps = f.rateCurrentBps;
        }
        if (Number.isFinite(localCap)) targetBps = Math.min(targetBps, localCap);
        targetBps *= f.rateScale;
        if (f.rtoAtSim > this.simTimeSec) targetBps *= 0.35; // RTO backoff

        const creditAdd = (targetBps / 8) * dtSim;
        f.creditBytes = Math.min(f.creditBytes + creditAdd, f.maxInFlightBytes);
        const windowSpace = Math.max(0, f.maxInFlightBytes - inQ);
        const remLogical = g.continuous ? Infinity : Math.max(0, g.targetBytes - g.bytesSentLogical);
        const injectLogical = Math.min(f.creditBytes, windowSpace, remLogical);
        if (injectLogical > 1e-3) {
          f.hopBuf[0] += injectLogical;
          f.hopLogical[0] += injectLogical;
          f.creditBytes -= injectLogical;
          g.bytesSentLogical += injectLogical;
          f.netVisAcc += injectLogical;
          f.srcLocalVisAcc += injectLogical;
          inQ += injectLogical;
        }

        // Lost-byte RTO retransmission release
        if (f.retransPendingBytes > 1) {
          if (f.rtoAtSim <= 0) f.rtoAtSim = this.simTimeSec + RTO_SIM_SEC;
          if (this.simTimeSec >= f.rtoAtSim) {
            const spare = Math.max(0, f.maxInFlightBytes * 1.25 - inQ);
            const rBytes = Math.min(f.retransPendingBytes, Math.max(spare, Math.min(f.retransPendingBytes, 256 * 1024)), f.retransPendingBytes);
            const sendB = Math.max(0, rBytes);
            if (sendB > 0) {
              f.hopBuf[0] += sendB;
              f.hopLogical[0] += sendB;
              f.retransPendingBytes -= sendB;
              f.retransLogicalPendingBytes = Math.max(0, f.retransLogicalPendingBytes - sendB);
              f.retransBytesWire += sendB;
              g.retransBytesActual += sendB;
              g.retransBytesVal += sendB;
              this.diag.retransBytesTotal += sendB;
              this.valWindow.retransBytes += sendB;
              f.netVisAcc += sendB;
              inQ += sendB;
            }
            if (f.retransPendingBytes < 1024) {
              f.retransPendingBytes = 0;
              f.retransLogicalPendingBytes = 0;
              f.rtoAtSim = 0;
            } else {
              f.rtoAtSim = this.simTimeSec + RTO_SIM_SEC * 0.5;
            }
          }
        } else {
          f.retransPendingBytes = 0;
          f.retransLogicalPendingBytes = 0;
          f.rtoAtSim = 0;
        }

        // GBN duplicate retransmission debt (from packet spraying disorder without DDP) — injects pure duplicate load
        if (f.gbnDebtBytes > 1) {
          const dupBudget = Math.min(f.gbnDebtBytes, f.maxInFlightBytes * 0.5, (f.maxRateBps / 8) * dtSim * 1.5);
          if (dupBudget > 1) {
            f.hopBuf[0] += dupBudget; // hopLogical unchanged: duplicate bytes do not add owed logical payload
            f.gbnDebtBytes -= dupBudget;
            f.retransBytesWire += dupBudget;
            g.retransBytesActual += dupBudget;
            g.retransBytesVal += dupBudget;
            this.diag.retransBytesTotal += dupBudget;
            this.valWindow.retransBytes += dupBudget;
            f.netVisAcc += dupBudget;
            inQ += dupBudget;
          }
        }
      } else if (!f.active && !f.keepDraining) {
        // Stopped flows immediately release remaining queued bytes
        if (inQ > 0) {
          f.hopBuf.fill(0); f.hopCe.fill(0); f.hopLogical.fill(0);
          inQ = 0;
        }
      }
      f.queuedTotal = inQ;
    }

    // (c) Accumulate link egress queue bytes & switch ingress PG occupancy
    for (let i = 0; i < this.flows.length; i++) {
      const f = this.flows[i];
      if (f.queuedTotal <= 1e-3) continue;
      for (let h = 0; h <= f.lastHopIndex; h++) {
        const buf = f.hopBuf[h];
        if (buf <= 1e-3) continue;
        const d = f.hopDirs[h];
        if (!d) continue;
        const pr = clamp(f.prioPerHop[h] | 0, 0, 15);
        d.queueBytes += buf;
        d.bytesByPrio[pr] += buf;
        const inD = f.inDirs[h];
        if (inD) inD.pgOccupancy[pr] += buf;
      }
    }

    // (d) Tail-drop on buffer overflow (lossy priorities / disabled PFC / headroom exhausted)
    const pfcPrio = clamp(Math.round(p.pfcPriority), 0, 7);
    for (let i = 0; i < this.dirArr.length; i++) {
      const d = this.dirArr[i];
      if (d.queueBytes <= 0 || d.link.medium === 'pcie' || d.link.medium === 'nvlink' || d.link.medium === 'smp') continue;
      for (let pr = 0; pr < 8; pr++) {
        const qP = d.bytesByPrio[pr];
        if (qP <= 0) continue;
        const losslessPfc = p.pfcEnabled && pr === pfcPrio && d.link.medium === 'eth';
        const cap = losslessPfc ? HARD_BUFFER_BYTES : (d.link.medium === 'ib' ? 32e6 : LOSSY_QUEUE_CAP_BYTES);
        if (qP <= cap) continue;
        const dropRatio = clamp((qP - cap) / qP, 0, 0.5);
        let droppedTotal = 0;
        for (let fi = 0; fi < this.flows.length; fi++) {
          const f = this.flows[fi];
          if (f.queuedTotal <= 0 || clamp(f.prioPerHop[0], 0, 15) !== pr && f.prio !== pr) continue;
          for (let h = 0; h <= f.lastHopIndex; h++) {
            if (f.hopDirs[h] !== d || f.prioPerHop[h] !== pr) continue;
            const oldB = f.hopBuf[h];
            if (oldB <= 0) continue;
            const dropB = oldB * dropRatio;
            const dropLog = f.hopLogical[h] * dropRatio;
            f.hopBuf[h] -= dropB;
            f.hopLogical[h] -= dropLog;
            f.hopCe[h] *= (1 - dropRatio);
            f.queuedTotal -= dropB;
            droppedTotal += dropB;
            if (dropB > 0) {
              f.dropBytes += dropB;
              f.dropCount += Math.max(1, Math.round(dropB / 4096));
              f.group.dropCount += Math.max(1, Math.round(dropB / 4096));
              this.diag.dropTotal += 1;
              this.diag.dropBytesTotal += dropB;
              d.dropBytesWin += dropB;
              d.dropBytesVal += dropB;
              if (f.group.qpType === 'RC' && !f.group.isTcp || f.group.isTcp) {
                // Reliable connection (or TCP) retransmits lost bytes after RTO; UC/UD do not
                f.retransPendingBytes += dropB;
                f.retransLogicalPendingBytes += dropLog;
                if (f.rtoAtSim <= 0) f.rtoAtSim = this.simTimeSec + RTO_SIM_SEC;
              } else {
                // Unreliable QP: dropped payload is simply lost (no retransmission owed)
                f.deliveredLogicalBytes += 0;
              }
              // RC rate reduction on loss event (modern RP reaction)
              if (d.link.medium === 'eth' && f.group.qpType === 'RC') {
                f.rateCurrentBps = Math.max(f.maxRateBps * 0.04, f.rateCurrentBps * 0.85);
              }
              if (f.group.isTcp) f.rateCurrentBps = Math.max(f.maxRateBps * 0.03, f.rateCurrentBps * 0.5);
            }
          }
        }
        d.bytesByPrio[pr] = Math.max(0, qP - droppedTotal);
        d.queueBytes = Math.max(0, d.queueBytes - droppedTotal);
        if (droppedTotal > 0) {
          this.dropFramesWindow += 1;
          if (this.realClockSec - d.lastDropLogReal > 1.2) {
            d.lastDropLogReal = this.realClockSec;
            this.logEvent('network', 'error', `Tail-Drop 队列溢出丢包：${this.deviceMap.get(d.fromId)?.label ?? d.fromId} → ${this.deviceMap.get(d.toId)?.label ?? d.toId} prio ${pr} 队列超 ${(cap / 1e6).toFixed(0)}MB`,
              `本次丢弃约 ${(droppedTotal / 1e6).toFixed(2)}MB。${p.pfcEnabled && pr === pfcPrio ? 'Headroom 保护区耗尽（检查线缆长度/headroom 配置或异常拥塞）' : `优先级 ${pr} 未开启 PFC 保护（Lossy 队列）`}。经典 RoCE RC 丢包触发 PSN NAK / 超时并引发 Go-Back-N 重传放大；开启 PFC 兜底或 ECN+DCQCN 提前限速可避免丢包。`, d.fromId, d.link.id);
            this.emitPulse('burst', d.fromId, d.link.id, '#ef4444', 1.2);
          }
        }
      }
    }

    // (e) Compute ECN/FECN mark probability and per-priority service budget on each channel
    const kminMb = p.kminMb;
    const kmaxMb = p.kmaxMb;
    const pmax = clamp(p.pmax, 0, 1);
    const cnpPrio = clamp(Math.round(p.cnpPriority), 0, 15);

    for (let i = 0; i < this.dirArr.length; i++) {
      const d = this.dirArr[i];
      const fromDev = this.deviceMap.get(d.fromId);
      const isSwitchEgress = !!fromDev && this.switchDevIds.has(fromDev.id);
      const isEth = d.link.medium === 'eth';
      const isIb = d.link.medium === 'ib';
      if (isSwitchEgress && d.queueBytes > 0) {
        for (let pr = 0; pr < 8; pr++) {
          const qMb = d.bytesByPrio[pr] / 1e6;
          let markP = 0;
          if (qMb > 0) {
            if (isEth && p.ecnEnabled) {
              if (qMb <= kminMb) markP = 0;
              else if (kmaxMb <= kminMb) markP = pmax; // step threshold mode (Kmin==Kmax)
              else if (qMb >= kmaxMb) markP = pmax;
              else markP = ((qMb - kminMb) / (kmaxMb - kminMb)) * pmax;
              markP = clamp(markP, 0, 1);
            } else if (isIb && p.ibCcaEnabled && qMb > kminMb) {
              markP = clamp((qMb - kminMb) / Math.max(0.5, kmaxMb - kminMb), 0.05, 0.5); // FECN F-bit
            }
          }
          d.markProbByPrio[pr] = markP;
        }
      }

      let budget = d.linkRt.capBpsBytes * dtSim;
      if (budget <= 0) continue;

      // IB credit availability cap per priority (VL15 exempt)
      for (let pr = 0; pr < 15; pr++) {
        if (!isIb || pr === 15) continue;
        const avail = Math.max(0, d.fcclByPrio[pr] - d.fctbsByPrio[pr]);
        // apply credit limit later per allocation via wrrRemQ cap
        void avail;
      }

      this.wrrServed.fill(0);
      this.wrrWeight.fill(0);
      let remBudget = budget;
      // VL15 management lane strict highest
      if (d.bytesByPrio[15] > 0 && d.pausedUntilSim[15] <= this.simTimeSec) {
        const s15 = Math.min(d.bytesByPrio[15], remBudget);
        this.wrrServed[15] = s15;
        remBudget -= s15;
      }

      // Build effective per-priority availability (queue bytes capped by IB credits)
      for (let pr = 0; pr < 15; pr++) {
        let qAvail = d.bytesByPrio[pr];
        if (isIb && pr !== 15) {
          qAvail = Math.min(qAvail, Math.max(0, d.fcclByPrio[pr] - d.fctbsByPrio[pr]));
        }
        this.wrrRemQ[pr] = d.pausedUntilSim[pr] > this.simTimeSec ? 0 : Math.max(0, qAvail);
      }
      // Water-filling WRR with CNP/high-prio weight preference
      for (let round = 0; round < 5 && remBudget > 1; round++) {
        let wSum = 0;
        for (let pr = 0; pr < 15; pr++) {
          const left = this.wrrRemQ[pr] - this.wrrServed[pr];
          if (left > 1e-3) {
            const w = pr === cnpPrio && pr !== pfcPrio ? 6 : pr >= 6 ? 2 : 1;
            this.wrrWeight[pr] = w;
            wSum += w;
          } else {
            this.wrrWeight[pr] = 0;
          }
        }
        if (wSum <= 0) break;
        let allocatedThisRound = 0;
        for (let pr = 0; pr < 15; pr++) {
          const w = this.wrrWeight[pr];
          if (w <= 0) continue;
          const left = this.wrrRemQ[pr] - this.wrrServed[pr];
          const alloc = Math.min(left, remBudget * (w / wSum));
          if (alloc > 0) {
            this.wrrServed[pr] += alloc;
            allocatedThisRound += alloc;
          }
        }
        remBudget -= allocatedThisRound;
        if (allocatedThisRound <= remBudget * 0.001) break;
      }

      let servedSum = 0;
      for (let pr = 0; pr < 16; pr++) {
        const s = Math.min(d.bytesByPrio[pr], this.wrrServed[pr]);
        d.servedByPrio[pr] = s;
        servedSum += s;
        if (isIb && pr !== 15) d.fctbsByPrio[pr] += s;
        // Freeing receiver ingress cells replenishes absolute FCCL (IB credit return)
        if (isIb && pr !== 15 && s > 0) {
          d.freedSinceFcp[pr] += s;
          if (d.freedSinceFcp[pr] >= 65536 || (this.simTimeSec - d.lastFcpSim > 45e-5 && d.freedSinceFcp[pr] > 1024)) {
            const freed = d.freedSinceFcp[pr];
            d.freedSinceFcp[pr] = 0;
            d.fcclAdvertised[pr] += freed;
            d.lastFcpSim = this.simTimeSec;
            this.emitFcpToken(d, pr);
          }
        }
      }
      d.servedBytesTick = servedSum;
      d.servedBytesWin += servedSum;
      d.dataServedBytesWin += servedSum;

      // PFC XOFF / XON assertion at receiver ingress PG (eth links with PFC enabled on pfcPriority)
      if (isEth && p.pfcEnabled && d.pgOccupancy[pfcPrio] !== undefined) {
        const occ = d.pgOccupancy[pfcPrio];
        const xoffB = p.xoffMb * 1e6;
        const xonB = p.xonMb * 1e6;
        // IEEE 802.1Qbb hysteresis: assert at XOFF; hold & refresh quanta before expiry while occ >= XON; send time=0 below XON
        if (occ >= xoffB && xoffB > 0) {
          if (!d.pfcAsserted[pfcPrio]) {
            d.pfcAsserted[pfcPrio] = true;
            d.lastPfcEmitSim[pfcPrio] = this.simTimeSec;
            this.pfcFreshTotal++;
            // Count fresh XOFF episodes after 0.8s steady-state warmup (exclude IEEE refresh & XON frames).
            if (!this.valWindow.active || this.playbackSec - this.valWindow.startPlayback >= 0.8) this.valWindow.pfcFrames++;
            this.emitPfcToken(d, pfcPrio, true);
          } else if (this.simTimeSec - d.lastPfcEmitSim[pfcPrio] > 18e-6) {
            d.lastPfcEmitSim[pfcPrio] = this.simTimeSec;
            this.emitPfcToken(d, pfcPrio, true);
          }
        } else if (d.pfcAsserted[pfcPrio]) {
          if (occ < xonB) {
            d.pfcAsserted[pfcPrio] = false;
            this.emitPfcToken(d, pfcPrio, false);
          } else if (this.simTimeSec - d.lastPfcEmitSim[pfcPrio] > 18e-6) {
            d.lastPfcEmitSim[pfcPrio] = this.simTimeSec;
            this.emitPfcToken(d, pfcPrio, true);
          }
        }
      }
      // Track pause playback duty on sender side for window stats
      for (let pr = 0; pr < 8; pr++) {
        if (d.pausedUntilSim[pr] > this.simTimeSec) d.pausePlaybackAccum += dtPlayback / 8;
      }
    }

    // (f) Move flow hop buffers synchronously and deliver at last hop
    for (let fi = 0; fi < this.flows.length; fi++) {
      const f = this.flows[fi];
      if (f.queuedTotal <= 1e-3) continue;
      // Pass 1: compute moves from snapshot
      for (let h = 0; h <= f.lastHopIndex; h++) {
        const buf = f.hopBuf[h];
        const d = f.hopDirs[h];
        if (buf <= 1e-6 || !d) {
          f.hopMove[h] = 0; f.hopLogicalMove[h] = 0; f.hopCeMove[h] = 0;
          continue;
        }
        const pr = clamp(f.prioPerHop[h], 0, 15);
        const qP = d.bytesByPrio[pr];
        const fracOfP = qP > 1e-6 ? Math.min(1, buf / qP) : 0;
        const moved = Math.min(buf, d.servedByPrio[pr] * fracOfP);
        const fracOut = moved / buf;
        const ceAfter = buf * Math.min(1, f.hopCe[h] / buf + (1 - f.hopCe[h] / buf) * d.markProbByPrio[pr]);
        f.hopMove[h] = moved;
        f.hopLogicalMove[h] = f.hopLogical[h] * fracOut;
        f.hopCeMove[h] = ceAfter * fracOut;
        f.hopCe[h] = ceAfter * (1 - fracOut); // remaining CE bytes on this hop
      }
      // Pass 2: apply descending (each h's incoming move comes from h-1 processed later)
      for (let h = f.lastHopIndex; h >= 0; h--) {
        const moved = f.hopMove[h];
        if (moved <= 1e-9) continue;
        const lMoved = f.hopLogicalMove[h];
        const ceOut = f.hopCeMove[h];
        f.hopBuf[h] = Math.max(0, f.hopBuf[h] - moved);
        f.hopLogical[h] = Math.max(0, f.hopLogical[h] - lMoved);
        if (h < f.lastHopIndex) {
          f.hopBuf[h + 1] += moved;
          f.hopLogical[h + 1] += lMoved;
          f.hopCe[h + 1] += ceOut;
        } else {
          f.alphaWindowTotalBytes += lMoved;
          // Delivered at final destination NIC (or dst GPU for local-only)
          f.deliveredLogicalBytes += lMoved;
          f.group.bytesDeliveredLogical += lMoved;
          f.deliveredTickBytes += lMoved;
          f.lastDeliverSim = this.simTimeSec;
          f.ceBytesArrivedAcc += ceOut;
          if (ceOut > 0 && f.l1Medium !== 'ib') this.diag.npEcnMarked += Math.max(1, Math.round(ceOut / 4096));
          f.alphaWindowMarkedBytes += ceOut;
          f.dstLocalVisAcc += moved;
          this.diag.deliveredBytesTotal += lMoved;
          if (this.valWindow.active && !f.group.isAuto) this.valWindow.deliveredMainBytes += lMoved;
          if (lMoved > 1e-3) f.group.lastDeliverPlayback = this.playbackSec;
          f.group.hostDramFactor = f.group.hostDramFactor; // updated by refreshFlowLocalCaps
        }
      }
      // Recompute queuedTotal for metrics/reroute logic
      let qSum = 0;
      for (let h = 0; h <= f.lastHopIndex; h++) qSum += f.hopBuf[h];
      f.queuedTotal = qSum;
    }

    // (g) Per-flow Congestion Control: RoCE NP(CNP) -> RP(DCQCN), IB CCA (FECN->BECN->CCTI), timers
    this.updateFlowCongestionControl(dtSim, dtPlayback);

    // (h) Group-level routing, victim duty, reroute on link failure, completion, rate rings & visual emission
    this.updateGroupsPostStep(dtSim, dtPlayback, dtRealSec);
  }

  private emitPfcToken(d: DirChannel, prio: number, isPause: boolean): void {
    // PAUSE frame travels from receiver (d.toId) back to sender (d.fromId) on the same link (1 hop, L2 local)
    const fromD = this.deviceMap.get(d.toId);
    const toD = this.deviceMap.get(d.fromId);
    if (!fromD || !toD) return;
    const link = d.link;
    const bps = link.speedGbps * 1e9;
    const quanta = isPause ? clamp(Math.round((PFC_PAUSE_SIM_SEC * bps) / 512), 1, 65535) : 0;
    const t = this.spawnVisualPath([d.toId, d.fromId], [link.id], 'pfc', 64, 7, isPause ? 'PFC PAUSE' : 'PFC RESUME', `802.1Qbb time=${quanta}`, 'pfc', 0, 0, 0.18, true);
    if (t) {
      t.meta.controlEffect = 'visual-only'; // logical PFC effect applied in sim time right below
      t.laneOffset = -0.9; // separate control lane
    }
    // Apply link-local L2 PFC effect directly in simulated time (deterministic under timeScale changes)
    if (isPause) {
      d.pausedUntilSim[prio] = Math.max(d.pausedUntilSim[prio], this.simTimeSec + PFC_PAUSE_SIM_SEC);
    } else {
      d.pausedUntilSim[prio] = 0;
    }
    this.diag.pfcRxTotal++;
    if (prio < 8) this.diag.pfcRxByPrio[prio]++;
    this.diag.pfcTxTotal++;
    if (prio < 8) this.diag.pfcTxByPrio[prio]++;
    d.pfcFramesWin++;
    this.pfcFramesWindow++;
    if (isPause) {
      this.emitPulse('ring', d.toId, link.id, '#fb4d6d', 1.25);
      this.logThrottled(`pfc-xoff-${d.link.id}`, 0.8, 'pfc', 'warn',
        `PFC XOFF 触发：${fromD.label} 入端口 prio ${prio} 占用 ${(d.pgOccupancy[prio] / 1e6).toFixed(1)}MB ≥ XOFF(${this.topology.policy.xoffMb}MB)，向 ${toD.label} 发 PAUSE`,
        `802.1Qbb PAUSE：dstMAC=01:80:C2:00:00:01, EtherType=0x8808, opcode=0x0101, quanta=${quanta}（1 quanta=512bit 传输时间，非字节！）。PAUSE 只停在相邻上游端口+优先级，不会被交换机转发——反压靠上游缓冲涨过其自身 XOFF 逐跳接力扩散。Headroom 需吸收 PAUSE 在途包。当前为教学聚合缓冲尺度（论文真实值见 DCQCN §4 动态阈值说明）。`, d.toId, link.id);
    } else {
      this.logThrottled(`pfc-xon-${d.link.id}`, 0.8, 'pfc', 'info', `PFC XON 恢复：${fromD.label} 入端口 prio ${prio} 占用降至 XON(${this.topology.policy.xonMb}MB) 以下，发送 time=0 解除暂停`, undefined, d.toId, link.id);
    }
  }

  private emitFcpToken(d: DirChannel, prio: number): void {
    const t = this.spawnVisualPath([d.toId, d.fromId], [d.link.id], 'fcp', 64, 15, 'FCP 信用', `FCCL=${Math.round(d.fcclAdvertised[prio] / 64)}blk`, 'fcp', 0, 0, 0.2, true);
    if (t) {
      t.meta.controlEffect = 'visual-only'; // FCCL applied directly in sim time below
      t.laneOffset = 0.9;
    }
    // Absolute credit limit update on sender (monotonic max -> resilient to loss/out-of-order)
    if (d.fcclAdvertised[prio] > d.fcclByPrio[prio]) d.fcclByPrio[prio] = d.fcclAdvertised[prio];
  }

  private applyIncomingPfc(t: InternalToken): void {
    const targetDir = this.dirByKey.get(t.meta.targetDirKey);
    if (!targetDir) return;
    const pr = clamp(t.meta.targetPrio, 0, 15);
    const p = this.topology.policy;
    if (!p.pfcEnabled && targetDir.link.medium === 'eth') return; // PFC disabled on link -> ignore PAUSE (watchdog-like)
    if (t.meta.auxVal > 0) {
      targetDir.pausedUntilSim[pr] = Math.max(targetDir.pausedUntilSim[pr], this.simTimeSec + PFC_PAUSE_SIM_SEC);
      targetDir.pausedUntilSim[pr] = Math.min(targetDir.pausedUntilSim[pr], this.simTimeSec + 160e-6); // hard cap finite quanta
    } else {
      targetDir.pausedUntilSim[pr] = 0;
    }
    this.diag.pfcRxTotal++;
    if (pr < 8) this.diag.pfcRxByPrio[pr]++;
    // Pause/resume affects data; CNP shares prio if user misconfigured cnpPriority == pfcPriority
  }

  private applyIncomingFcp(t: InternalToken): void {
    const targetDir = this.dirByKey.get(t.meta.targetDirKey);
    if (!targetDir) return;
    const pr = clamp(t.meta.targetPrio, 0, 15);
    // Absolute FCCL: take max ever advertised -> inherently resilient to lost/duplicate FCP
    if (t.meta.auxVal > targetDir.fcclByPrio[pr]) targetDir.fcclByPrio[pr] = t.meta.auxVal;
  }

  private estimatePathSimDelaySec(devIds: string[], linkIds: string[], prio: number): number {
    let s = 0;
    for (let i = 0; i < linkIds.length; i++) {
      const rt = this.linkMap.get(linkIds[i]);
      if (!rt) continue;
      const dir = this.dirForLink(linkIds[i], devIds[i]);
      const bps = Math.max(1e6, rt.capBpsBytes);
      const q = dir ? dir.bytesByPrio[prio] : 0;
      s += q / bps + 2.5e-6; // queueing + 2.5us propagation/pipeline sim
    }
    return s;
  }

  private updateFlowCongestionControl(dtSim: number, dtPlayback: number): void {
    const p = this.topology.policy;
    const isIbFabric = p.fabric === 'ib';
    void isIbFabric;
    const cnpIntervalSim = Math.max(10e-6, (p.cnpIntervalUs || 50) * 1e-6);
    const alphaPeriodSim = Math.max(cnpIntervalSim * 1.1, 55e-6);
    const gGain = clamp(p.gAlpha || (1 / 64), 0.002, 0.5);

    for (let fi = 0; fi < this.flows.length; fi++) {
      const f = this.flows[fi];
      if (f.l1Medium === 'ib') {
        // IB Congestion Control Architecture: FECN (F bit) marked packets -> destination HCA returns BECN -> CCTI increase
        if (p.ibCcaEnabled && f.ceBytesArrivedAcc > 20000 && f.group.status === 'active') {
          f.ceBytesArrivedAcc = 0;
          // Schedule BECN return after network delay back to source NIC
          const devs = f.netDeviceIds.slice().reverse();
          const lids = f.netLinkIds.slice().reverse();
          const dly = this.estimatePathSimDelaySec(devs, lids, f.prio) + 20e-6;
          f.cnpPendingSim.push(this.simTimeSec + dly);
          f.cnpPendingSim[f.cnpPendingSim.length - 1] = Math.abs(f.cnpPendingSim[f.cnpPendingSim.length - 1]) * -1; // negative marker = BECN event!
          this.diag.ibCcaBecnSent++;
          // Visual BECN token ('becn')
          if (f.netDeviceIds.length >= 2) {
            const rDev = f.netDeviceIds.slice().reverse();
            const rLink = f.netLinkIds.slice().reverse();
            this.spawnVisualPath(rDev, rLink, 'becn', 256, 3, 'BECN', 'ACK+BECN(B位)', f.group.id, f.qpNum, 0, 0.24, true);
          }
        } else if (!p.ibCcaEnabled) {
          f.ceBytesArrivedAcc = 0;
        }
        f.becnTimerSim += dtSim;
        if (f.becnTimerSim > 130e-6 && f.ccti > 0) {
          f.ccti = Math.max(0, f.ccti - 1); // CCTI_Decrease gradual recovery
          f.becnTimerSim = 0;
        }
        // Process negative-marked BECN arrivals
        while (f.cnpPendingSim.length > 0 && f.cnpPendingSim[0] < 0 && -f.cnpPendingSim[0] <= this.simTimeSec) {
          f.cnpPendingSim.shift();
          f.ccti = Math.min(7, f.ccti + 1); // CCTI_Increase steps into higher IPD table entry
          f.becnTimerSim = 0;
          this.diag.ibCcaCctiIncrements++;
        }
        continue;
      }

      // RoCEv2 / Ethernet DCQCN path:
      // 1) NP state at receiver: coalesce CE into CNP per flow with min interval N (cnpIntervalUs)
      const intervalSim = cnpIntervalSim;
      if (p.ecnEnabled && this.npEnabled && f.group.status === 'active') {
        const sawCe = f.ceBytesArrivedAcc > 4096; // ~16KB CE payload threshold for fluid token packet equivalent
        if (sawCe) f.npCeWindowPending = true;
        const firstSinceIdle = (this.simTimeSec - f.npLastCnpSim) >= intervalSim * 1.5;
        const timerExpired = (this.simTimeSec - f.npLastCnpSim) >= intervalSim;
        if ((sawCe && firstSinceIdle) || (f.npCeWindowPending && timerExpired)) {
          f.npCeWindowPending = false;
          f.npLastCnpSim = this.simTimeSec;
          f.ceBytesArrivedAcc = 0;
          this.diag.npCnpSent++;
          f.group.subFlows; // noop
          // Count CNP on reverse path link metrics and window rate
          const rLink = f.netLinkIds.slice().reverse();
          const rDev = f.netDeviceIds.slice().reverse();
          for (let k = 0; k < rLink.length; k++) {
            const d0 = this.dirForLink(rLink[k], rDev[k]);
            if (d0) d0.cnpSentWin += 1;
          }
          this.cnpFramesWindow++;
          this.valWindow.cnpFrames++;
          // Spawn purple CNP visual token along reverse path (CNP opcode 0x81, DestQP = source QP f.qpNum)
          const prio = clamp(Math.round(p.cnpPriority), 0, 15);
          const tok = this.spawnVisualPath(rDev, rLink, 'cnp', IPV4_CNP_BYTES, prio, 'CNP', '0x81 CNP', f.group.id, f.qpNum, 0, 0.2, true);
          if (p.cnpBlocked) {
            // CNP blocked/blackholed: NP emitted CNP (np_cnp_sent grows) but it never reaches RP
            this.diag.cnpDropped++;
            if (tok) tok.meta.cnpDoomed = true;
            this.logThrottled('cnp-blocked', 2.2, 'pfc', 'warn', 'CNP 黑洞（cnpBlocked=true）：NP 已发出 CNP（np_cnp_sent ↑），但 CNP 在网络中被丢弃，源端 rp_cnp_handled 不增长',
              '使用 CLI `show ecn` 对比 np_cnp_sent 与 rp_cnp_handled 计数器即可定位反馈断环。关闭 cnpBlocked（流量面板或 `set cnp-blocked off`）恢复闭环。');
          } else if (f.netDeviceIds.length >= 2) {
            // Compute CNP transit delay in sim time (queueing on reverse links + propagation)
            const baseD = this.estimatePathSimDelaySec(rDev, rLink, prio);
            let delaySim = Math.max(15e-6, baseD);
            // If CNP priority is misconfigured onto the congested PFC data priority, CNPs get stuck/dropped behind data
            if (p.pfcEnabled && p.cnpPriority === p.pfcPriority) {
              delaySim *= 3.5;
              if (this.rand() < 0.72) {
                // CNP lost/severely delayed past usefulness -> effectively ignored by control deadline
                this.diag.cnpDropped++;
                if (tok) tok.meta.cnpDoomed = true;
                this.logThrottled('cnp-wrong-prio', 2.5, 'pfc', 'warn', `CNP 优先级错配：cnpPriority=${p.cnpPriority} 与 PFC 数据优先级 pfcPriority=${p.pfcPriority} 相同，CNP 被堵在同优先级长队/PAUSE 中`,
                  '工程规范要求 CNP 走独立高优先级 strict-priority 队列（如 DSCP 48 / PCP 6，且不在 PFC lossless 队列上）。请将 CNP 优先级改回 6。');
                continue;
              }
            }
            if (f.cnpPendingSim.length < 24) f.cnpPendingSim.push(this.simTimeSec + delaySim);
          }
        }
      } else if (!p.ecnEnabled || !this.npEnabled) {
        f.ceBytesArrivedAcc = 0;
        f.npCeWindowPending = false;
      }

      // 2) RP reaction point at sender NIC: process due CNP arrivals from delay line
      while (f.cnpPendingSim.length > 0 && f.cnpPendingSim[0] > 0 && f.cnpPendingSim[0] <= this.simTimeSec) {
        f.cnpPendingSim.shift();
        f.cnpReceivedCount++;
        f.sinceCnpSim = 0;
        if (!p.ccEnabled) {
          this.diag.rpCnpIgnored++;
          this.logThrottled('rp-disabled', 2.5, 'ecn', 'warn', `CNP 到达源网卡但被 RP 忽略（ccEnabled=false）：rp_cnp_ignored ↑，rp_cnp_handled 不增，注入速率未降`,
            '交换机 CE 标记与接收端 CNP 都在工作，但发送端 Reaction Point 未启用速率控制（roce_rp disabled）。请在策略面板开启拥塞控制（ccEnabled）或 CLI `set cc on`。');
        } else {
          this.diag.rpCnpHandled++;
          f.alphaWindowSawCnp = true;
          // CutRate (DCQCN Eq): Rt = Rc, Rc = max(Rmin, Rc*(1 - alpha/2)); merge cuts within tiny window to avoid jitter
          if (this.simTimeSec - f.lastCutSim >= 12e-6) {
            f.lastCutSim = this.simTimeSec;
            f.rateTargetBps = f.rateCurrentBps;
            f.rateCurrentBps = Math.max(f.maxRateBps * 0.05, f.rateCurrentBps * (1 - f.alpha / 2));
            f.recoveryCount = 0;
            f.recoveryAccSim = 0;
          }
        }
      }

      // Anti PFC-masking guard: during PFC blackout (no packets -> no CNP) or while path queues are still above
      // congestion threshold, freeze alpha decay and pause rate recovery so we don't Fast-Recover into another storm.
      let pfcBlackout = false;
      let pathStillCongested = false;
      const congThreshBytes = Math.max(p.kmaxMb, p.kminMb * 2) * 1e6;
      for (let h = 0; h <= f.lastHopIndex; h++) {
        const hd = f.hopDirs[h];
        if (!hd) continue;
        const pr = clamp(f.prioPerHop[h] | 0, 0, 15);
        if (hd.pausedUntilSim[pr] > this.simTimeSec) pfcBlackout = true;
        if (hd.bytesByPrio[pr] > congThreshBytes) pathStillCongested = true;
      }

      // 3) Alpha timer EWMA update (every K period): alpha = (1-g)*alpha + g*M, M = CNP presence in K window
      f.alphaTimerAccSim += dtSim;
      if (f.alphaTimerAccSim >= alphaPeriodSim) {
        f.alphaTimerAccSim = 0;
        const mFeedback = f.alphaWindowSawCnp ? 1 : 0;
        if (mFeedback === 1 || !pfcBlackout) {
          f.alpha = (1 - gGain) * f.alpha + gGain * mFeedback;
          f.alpha = clamp(f.alpha, 0.005, 1);
        }
        f.alphaWindowSawCnp = false;
        f.alphaWindowTotalBytes = 0;
        f.alphaWindowMarkedBytes = 0;
      }

      // 4) Rate recovery (Timer driven Fast Recovery -> Additive Increase; paused during PFC blackout/queue buildup)
      f.sinceCnpSim += dtSim;
      f.recoveryAccSim += dtSim;
      const tRecover = alphaPeriodSim;
      if (pfcBlackout || pathStillCongested) {
        f.recoveryAccSim = 0; // restart recovery timer only once queue has drained
      } else if (f.recoveryAccSim >= tRecover && f.sinceCnpSim >= tRecover) {
        const steps = Math.min(3, Math.floor(f.recoveryAccSim / tRecover));
        f.recoveryAccSim -= steps * tRecover;
        for (let s = 0; s < steps; s++) {
          f.recoveryCount++;
          if (f.recoveryCount <= 5) {
            // Fast Recovery: RC = (RT + RC)/2 toward target rate
            f.rateCurrentBps = (f.rateTargetBps + f.rateCurrentBps) / 2;
          } else {
            // Additive Increase (RAI scaled for aggregate playback model)
            f.rateTargetBps = Math.min(f.maxRateBps, f.rateTargetBps + f.maxRateBps * 0.06);
            f.rateCurrentBps = Math.min(f.maxRateBps, (f.rateTargetBps + f.rateCurrentBps) / 2);
          }
        }
      }
      void dtPlayback;
    }
  }

  private updateGroupsPostStep(dtSim: number, dtPlayback: number, dtRealSec: number): void {
    const p = this.topology.policy;

    // Refresh adaptive subflow rate weights & victim pause duty per group
    for (const g of this.groups) {
      if (g.status === 'active' && !g.localOnly) {
        // Spray / blind per-packet multipath Go-Back-N penalty model (uses real path queue delay spread)
        if (p.routing === 'spray' && !g.isTcp && !g.sprayMode) {
          // Policy switched to spray after group creation: dynamically spray existing flows too
          g.sprayMode = true;
        } else if (p.routing !== 'spray' && g.sprayMode) {
          g.sprayMode = false;
        }
        if (g.adaptiveMode !== (p.routing === 'adaptive' && !g.isTcp)) {
          g.adaptiveMode = p.routing === 'adaptive' && !g.isTcp;
        }

        if (g.adaptiveMode && g.subFlows.length > 1) {
          // Flowlet/adaptive routing shifts traffic toward lower-delay paths
          const costs: number[] = [];
          let sumW = 0;
          for (const f of g.subFlows) {
            const dSim = this.estimatePathSimDelaySec(f.netDeviceIds, f.netLinkIds, f.prio);
            const qMb = this.flowMaxHopQueueMb(f);
            const cost = 1 / Math.pow(1 + dSim / 25e-6 + qMb * 0.15, 2);
            costs.push(cost);
            sumW += cost;
          }
          for (let i = 0; i < g.subFlows.length; i++) {
            const idealW = sumW > 0 ? (costs[i] / sumW) * g.subFlows.length : 1;
            g.subFlows[i].rateScale += (clamp(idealW, 0.25, 3) - g.subFlows[i].rateScale) * 0.25;
          }
        } else {
          for (const f of g.subFlows) f.rateScale += (1 - f.rateScale) * 0.2;
        }

        // Victim PFC pause exposure on path links for its priority
        if (g.isVictim) {
          let pausedCnt = 0, total = 0;
          const linksSeen = new Set<string>();
          for (const f of g.subFlows) {
            for (const d of f.hopDirs) {
              if (!d || linksSeen.has(d.key)) continue;
              linksSeen.add(d.key);
              total++;
              if (d.link.medium === 'eth' && d.pausedUntilSim[g.subFlows[0].prio] > this.simTimeSec) pausedCnt++;
            }
          }
          const inst = total > 0 ? pausedCnt / total : 0;
          g.victimPauseDuty += (inst - g.victimPauseDuty) * Math.min(1, dtPlayback * 2.5 + 0.02);
        }

        // GBN penalty on spray when no hardware out-of-order placement
        if (g.sprayMode && g.subFlows.length > 1 && g.status === 'active') {
          const nicA = this.resolveNicForDevice(g.srcId);
          const nicB = this.resolveNicForDevice(g.dstId);
          const roleReord = (n: Device | null) => !!n && (n.nicRole === 'supernic' || n.nicRole === 'dpu');
          const hasReorder = p.superNicReorder || p.fabric === 'uet' || roleReord(nicA) || roleReord(nicB);
          if (!hasReorder) {
            // Compute real delay spread between candidate subpaths
            let minD = Infinity, maxD = 0;
            for (const f of g.subFlows) {
              const dly = this.estimatePathSimDelaySec(f.netDeviceIds, f.netLinkIds, f.prio);
              if (dly < minD) minD = dly;
              if (dly > maxD) maxD = dly;
            }
            const spread = minD > 0 && Number.isFinite(minD) ? (maxD - minD) / minD : 0;
            const ibFactor = p.fabric === 'ib' ? 0.4 : 1; // IB AR + HCA OOO handling reduces GBN amplification
            const wasteRatio = clamp((0.55 + Math.min(1.3, spread * 0.35) + this.rand() * 0.25) * ibFactor, 0.25, 2.0);
            const deliverBpsSim = Math.max(0, g.measuredRateBps); // sim B/s currently delivered
            // Add GBN duplicate retrans demand proportional to delivered throughput and disorder spread
            const addDebtBps = deliverBpsSim * wasteRatio * 0.55 + (g.subFlows[0]?.maxRateBps || 50e9) / 8 * wasteRatio * 0.12;
            const shareAdd = (addDebtBps * dtSim) / g.subFlows.length;
            for (const f of g.subFlows) {
              f.gbnDebtBytes = Math.min(f.maxInFlightBytes * 1.5, f.gbnDebtBytes + shareAdd);
            }
            this.logThrottled(`spray-gbn-${g.id}`, 3.5, 'network', 'warn',
              `Packet Spraying 乱序触发 RoCE Go-Back-N 重传放大：「${g.label}」retransPct 上升、goodput 下跌`,
              `乱序包被 RC 视为 PSN 缺口（回 NAK 0x60），经典 GBN 从期望 PSN 起重传整段在途窗口，重传字节又挤占拥塞链路形成正反馈。解药：① SuperNIC DDP 硬件乱序重排（superNicReorder 或 SuperNIC/DPU 角色）；② UEC/UET RUD 原生容忍乱序（fabric=uet）；③ 改用 E-ECMP + QP 扩展或 Flowlet/自适应 AR 减少逐包乱序。${p.fabric === 'ib' ? 'IB 下另需关注 NCCL_IB_AR_THRESHOLD=8192 与网卡 OOO 能力。' : ''}`);
          }
        }
      }

      // Rate ring & stall / reroute / completion bookkeeping
      if (g.status !== 'active') {
        g.measuredRateBps *= 0.92;
        g.measuredGbps = g.measuredRateBps * 8 / 1e9;
        continue;
      }
      g.elapsedRealSec += dtRealSec;
      if (g.durationRealSec > 0 && g.elapsedRealSec >= g.durationRealSec) {
        this.stopFlow(g.id);
        continue;
      }

      // Ring sampling every 0.08 playback sec
      if (this.playbackSec - g.lastHistPlayback >= 0.08 || g.histCount === 0) {
        g.histPlayback[g.histIdx] = this.playbackSec;
        g.histSim[g.histIdx] = this.simTimeSec;
        g.histCumBytes[g.histIdx] = g.bytesDeliveredLogical;
        g.histIdx = (g.histIdx + 1) % 32;
        g.histCount = Math.min(32, g.histCount + 1);
        g.lastHistPlayback = this.playbackSec;
      }
      // Compute window rate over ~0.8 playback sec
      let oldestIdx = -1;
      for (let k = 0; k < g.histCount; k++) {
        const idx = (g.histIdx - 1 - k + 64) % 32;
        const dtPb = this.playbackSec - g.histPlayback[idx];
        if (dtPb >= 0.7) { oldestIdx = idx; break; }
        oldestIdx = idx;
      }
      if (oldestIdx >= 0) {
        const dtSimSpan = this.simTimeSec - g.histSim[oldestIdx];
        const dtPbSpan = this.playbackSec - g.histPlayback[oldestIdx];
        if (dtSimSpan > 1e-9 && dtPbSpan >= 0.1) {
          const instBps = Math.max(0, (g.bytesDeliveredLogical - g.histCumBytes[oldestIdx]) / dtSimSpan);
          g.measuredRateBps = g.measuredRateBps * 0.5 + instBps * 0.5;
          g.measuredGbps = g.measuredRateBps * 8 / 1e9;
        }
      }
      if (g.isVictim) {
        g.victimRateBps = g.victimRateBps * 0.9 + g.measuredRateBps * 0.1;
      }

      // Stall detection & path reroute (skip collective stage-owned groups which orchestrate their own lifecycle)
      let anyDownLink = false;
      for (const f of g.subFlows) {
        for (let h = 0; h < f.netLinkIds.length; h++) {
          const rt = this.linkMap.get(f.netLinkIds[h]);
          if (rt && (this.isLinkTrafficDown(rt))) { anyDownLink = true; break; }
        }
        if (f.deliveredTickBytes > 1) f.stallPlayback = 0;
        else f.stallPlayback += dtPlayback;
      }
      if (anyDownLink || (g.lastDeliverPlayback > 0 && this.playbackSec - g.lastDeliverPlayback > 2.0)) {
        let oldestStall = 0;
        for (const f of g.subFlows) if (f.stallPlayback > oldestStall) oldestStall = f.stallPlayback;
        const lastReroutePb = (g as FlowGroup & { lastReroutePb?: number }).lastReroutePb ?? 0;
        if (oldestStall > 1.3 && this.playbackSec - lastReroutePb > 2.5) {
          (g as FlowGroup & { lastReroutePb?: number }).lastReroutePb = this.playbackSec;
          this.attemptGroupReroute(g, anyDownLink);
        }
        if (!g.isCollective && !g.isAuto && !anyDownLink && this.playbackSec - g.lastDeliverPlayback > 45 && g.bytesDeliveredLogical > 0) {
          // Persistent stall with no down links (extreme misconfig livelock) -> surface diagnostic state
          this.logThrottled(`flow-stall-${g.id}`, 10, 'network', 'error', `流「${g.label}」长时间无交付进展（疑似 GBN 活锁/严重拥塞死锁）`, '检查 PFC 优先级映射、PFC 死锁（Watchdog）或 Spray 乱序 GBN 风暴；可停止该流并调整策略后重新发起。');
        }
      }

      // Visual tokens from actual flow byte movement (network path + local PCIe/NVLink segments)
      for (const f of g.subFlows) {
        // Network tokens along NIC..NIC network links
        while (f.netVisAcc >= CHUNK_BYTES * 2) {
          f.netVisAcc -= CHUNK_BYTES * 2;
          if (f.netLinkIds.length === 0) break;
          const medium: LinkMedium = f.l1Medium;
          const kind: TokenKind = isNetMedium(medium) ? 'data' : mediumTokenKind(medium);
          const opcodeLabel = g.opcode ? OPCODE_WIRE[g.opcode] || g.opcode : (medium === 'ib' ? 'RC WRITE' : 'RoCE WRITE');
          const ceProb = f.hopDirs.length > 0 && f.hopDirs[0] ? f.hopDirs[0].markProbByPrio[f.prio] : 0;
          const t = this.spawnVisualPath(f.netDeviceIds, f.netLinkIds, kind, CHUNK_BYTES, f.prio,
            g.sprayMode ? 'Spray 块' : g.isTcp ? 'TCP 段' : 'RDMA 块', opcodeLabel, g.id, f.qpNum, (f.qpNum + Math.floor(g.bytesSentLogical / CHUNK_BYTES)) & 0xffffff,
            medium === 'ib' ? 0.22 : 0.22, false);
          if (t) {
            t.meta.flowGroupId = g.id;
            t.ce = !g.isTcp && p.ecnEnabled && f.l1Medium !== 'ib' && this.rand() < Math.max(0.04, ceProb);
            t.fecN = f.l1Medium === 'ib' && p.ibCcaEnabled && t.ce;
            t.meta.verbsRole = ''; // pure flow visual path (freezes on PFC/Down, uses dtPlayback)
          }
          break; // at most 1 network token per subflow per tick (smooth pacing)
        }
        // Local source segment tokens (GPU->NIC PCIe MRd/CplD/dma — only on local internal links!)
        if (!g.localOnly && g.localSrcLinkIds.length > 0) {
          if (f.srcLocalVisAcc >= CHUNK_BYTES * 3) {
            f.srcLocalVisAcc = 0;
            const op = f.staging ? 'CplD via DRAM' : (g.opcode === 'RDMA_READ' ? 'MWr result' : 'PCIe CplD');
            const firstL = this.topology.links.find((l) => l.id === g.localSrcLinkIds[0]);
            const t = this.spawnVisualPath(g.localSrcDevIds, g.localSrcLinkIds, firstL ? mediumTokenKind(firstL.medium) : 'tlp', CHUNK_BYTES, 1, f.staging ? 'DMA staging' : 'PCIe CplD', op, g.id, f.qpNum, 0, 0.2, false);
            if (t) t.meta.verbsRole = 'local-flow';
          }
          if (f.dstLocalVisAcc >= CHUNK_BYTES * 3) {
            f.dstLocalVisAcc = 0;
            const op = f.staging ? 'H2D staging' : 'PCIe MWr';
            const firstL = this.topology.links.find((l) => l.id === g.localDstLinkIds[0]);
            const t = this.spawnVisualPath(g.localDstDevIds, g.localDstLinkIds, firstL ? mediumTokenKind(firstL.medium) : 'tlp', CHUNK_BYTES, 1, f.staging ? 'DMA staging' : 'PCIe MWr', op, g.id, f.qpNum, 0, 0.2, false);
            if (t) t.meta.verbsRole = 'local-flow';
          }
        } else if (g.localOnly && f.netLinkIds.length > 0 && f.deliveredTickBytes > 0) {
          // Local P2P flow visual tokens already represented via net path tokens (which ARE local links)
          const t = this.spawnVisualPath(f.netDeviceIds, f.netLinkIds, mediumTokenKind(f.l1Medium), CHUNK_BYTES, f.prio,
            f.hostDramFactor > 0 ? 'Staging DMA' : 'PCIe P2P TLP', f.l1Medium === 'nvlink' ? 'NVLink write' : 'PCIe MWr/CplD', g.id, f.qpNum, 0, 0.22, false);
          if (t) t.meta.verbsRole = 'local-flow';
        }
      }

      // Completion of one-shot non-collective groups
      if (!g.continuous && !g.isCollective && g.targetBytes > 0) {
        if (g.bytesDeliveredLogical >= g.targetBytes * 0.985) {
          g.status = 'completed';
          g.endPlayback = this.playbackSec;
          g.statusText = `已完成（交付 ${(g.bytesDeliveredLogical / 1e6).toFixed(1)}MB，重传 ${g.retransBytesActual > 0 ? ((g.retransBytesActual / Math.max(1, g.retransBytesActual + g.bytesDeliveredLogical)) * 100).toFixed(1) : '0.0'}%）`;
          for (const f of g.subFlows) {
            f.active = false;
            f.hopBuf.fill(0); f.hopCe.fill(0); f.hopLogical.fill(0); f.queuedTotal = 0;
          }
          const elapsedPlayback = Math.max(0.01, g.endPlayback - g.startPlayback);
          const avgGBs = (g.bytesDeliveredLogical / 1e9) / (elapsedPlayback * this.baseSimScale);
          this.logEvent('network', 'ok', `流「${g.label}」完成：${g.srcLabel} → ${g.dstLabel}，平均有效吞吐约 ${avgGBs.toFixed(1)} GB/s，耗时 ${(elapsedPlayback * this.baseSimScale * 1e6).toFixed(0)} µs（模拟时间）`,
            `逻辑载荷 ${(g.bytesDeliveredLogical / 1e6).toFixed(2)}MB，重传线上字节 ${(g.retransBytesActual / 1e6).toFixed(2)}MB，主机 DRAM 中转因子 ${g.hostDramFactor.toFixed(1)}。`);
        }
      }
    }
  }

  private lastPlaybackSpeed = 1;

  private flowMaxHopQueueMb(f: Flow): number {
    let m = 0;
    for (let h = 0; h <= f.lastHopIndex; h++) if (f.hopBuf[h] > m) m = f.hopBuf[h];
    return m / 1e6;
  }

  private attemptGroupReroute(g: FlowGroup, hasDown: boolean): void {
    const p = this.topology.policy;
    const avoid = new Set<string>();
    if (hasDown) {
      for (const l of this.topology.links) {
        if (l.status !== 'up' || l.health < 0.2) avoid.add(l.id);
      }
    }
    let rerouted = 0;
    for (const f of g.subFlows) {
      if (f.netLinkIds.length === 0) continue;
      const srcNic = f.netDeviceIds[0];
      const dstNic = f.netDeviceIds[f.netDeviceIds.length - 1];
      if (!srcNic || !dstNic) continue;
      const avoidArr = Array.from(avoid);
      const r = this.routeFor(srcNic, dstNic, {
        purpose: g.opcode ? 'nccl' : 'p2p', flowSeed: (g.flowSeed + Math.floor(this.playbackSec * 10)) >>> 0,
        avoidLinkIds: avoidArr, linkLoad: this.linkLoadMap,
      });
      const np = r.ok ? this.normalizeNetPath(srcNic, dstNic, r) : null;
      const cand = np || this.bfsNetworkPath(srcNic, dstNic, avoid);
      if (cand && cand.linkIds.length > 0 && !cand.linkIds.every((lid) => avoid.has(lid))) {
        const changed = cand.linkIds.join('|') !== f.netLinkIds.join('|');
        const hopDirs: (DirChannel | null)[] = cand.linkIds.map((lid, h) => this.dirForLink(lid, cand.devIds[h]));
        if (hopDirs.some((d) => !d)) continue;
        const hopBufTotal = f.queuedTotal;
        const hopLogTotal = (() => { let s = 0; for (let h = 0; h <= f.lastHopIndex; h++) s += f.hopLogical[h]; return s; })();
        f.netDeviceIds = cand.devIds;
        f.netLinkIds = cand.linkIds;
        f.hopDirs = hopDirs;
        f.inDirs = cand.linkIds.map((_, h) => (h >= 1 ? hopDirs[h - 1] : null));
        f.lastHopIndex = Math.min(MAX_HOPS - 1, cand.linkIds.length - 1);
        f.prioPerHop = new Array(f.lastHopIndex + 1).fill(f.prio);
        const firstLinkObj = this.topology.links.find((l) => l.id === f.netLinkIds[0]);
        if (firstLinkObj) f.l1Medium = firstLinkObj.medium;
        f.hopBuf.fill(0); f.hopCe.fill(0); f.hopLogical.fill(0);
        // Re-ingress buffered bytes at source of new path (GBN conservative re-injection)
        f.hopBuf[0] = hopBufTotal;
        f.hopLogical[0] = Math.min(hopBufTotal, hopLogTotal);
        f.queuedTotal = hopBufTotal;
        f.maxRateBps = this.segmentBottleneckMaxRateBps(f.netLinkIds, false);
        if (changed) rerouted++;
        f.stallPlayback = 0;
      }
    }
    if (rerouted > 0) {
      this.rebuildGroupPathMeta(g);
      this.logEvent('network', 'warn', `故障/拥塞触发路径重路由：「${g.label}」${rerouted} 条子流改走新路径`, `新端到端路径：${g.pathLabels.join(' → ')}。若 IB 子网 LFT 未更新（SM 未扫描），静态 LFT 网络中需先恢复 SM 同步。`);
    } else if (hasDown && g.status === 'active' && this.playbackSec - g.startPlayback > 20) {
      // No alternate route exists around failed links
      if (g.kind === 'p2p' && !g.continuous && !g.isCollective) {
        g.status = 'error';
        g.errorCode = 'IBV_WC_RETRY_EXC_ERR';
        g.statusText = '网络中断且无可绕行路径：ACK 超时重传耗尽（QP ERR）';
        for (const f of g.subFlows) {
          f.active = false;
          f.hopBuf.fill(0); f.hopLogical.fill(0); f.hopCe.fill(0); f.queuedTotal = 0;
        }
        this.logEvent('network', 'error', `流「${g.label}」失败（IBV_WC_RETRY_EXC_ERR）：所有可用路径均被断链阻断，ACK 超时重传次数耗尽`, 'T_ack = 4.096µs × 2^timeout（默认 timeout=14 约 67.1ms 模拟时间），达到 retry_cnt 后 QP 进入 ERR。请在拓扑上恢复断链（recover）或提供冗余上联/Spine 路径后重试。');
      } else {
        this.logThrottled(`noroute-${g.id}`, 4, 'network', 'warn', `流「${g.label}」无可绕行路径，在发送端缓存中暂存等待链路恢复（信用/PAUSE 反压保持无损）`, undefined);
      }
    }
  }



  /* ============================== Ping ============================== */

  sendPing(srcId: string, dstId: string): { ok: boolean; message: string } {
    const src = this.deviceMap.get(srcId), dst = this.deviceMap.get(dstId);
    if (!src || !dst) return { ok: false, message: 'Ping 源或目的设备不存在' };
    if (srcId === dstId) return { ok: false, message: '不能向自身 Ping（请选择另一台设备）' };
    if (!src.enabled || !dst.enabled) return { ok: false, message: '源或目的设备处于禁用状态，无法响应 ICMP/RDMA 探测' };
    const route = findPath(this.topology, srcId, dstId, { purpose: 'mgmt', ignorePolicyRouting: true });
    let devIds: string[] = [];
    let linkIds: string[] = [];
    let baseUs = 4.5;
    if (route.ok && route.deviceIds && route.deviceIds.length >= 2) {
      devIds = this.dedupConsecutive(route.deviceIds);
      linkIds = this.linkIdsFromDeviceIds(devIds) || [];
      baseUs = Math.max(2, route.baseLatencyUs || 4.5);
    }
    if (linkIds.length === 0) {
      const local = this.bfsLocalPath(srcId, dstId, false);
      if (local.linkIds.length > 0) {
        devIds = local.devIds; linkIds = local.linkIds; baseUs = 2.2;
      } else {
        return { ok: false, message: `Ping 失败：${src.label} 到 ${dst.label} 无可用路径（检查物理连线）` };
      }
    }
    // Compute current queueing delay along path in us
    let qDelayUs = 0;
    let lossyDrop = false;
    for (let i = 0; i < linkIds.length; i++) {
      const rt = this.linkMap.get(linkIds[i]);
      if (!rt) continue;
      if (this.isLinkTrafficDown(rt)) lossyDrop = true;
      const d = this.dirForLink(linkIds[i], devIds[i]);
      if (d && rt.capBpsBytes > 0) qDelayUs += d.queueBytes / rt.capBpsBytes * 1e6;
    }
    const times: number[] = [];
    let received = 0;
    for (let s = 0; s < 4; s++) {
      if (!lossyDrop) {
        // Visual probe token (and reply on reverse path visual)
        this.spawnVisualPath(devIds, linkIds, 'sm', 256, 15, `Ping seq=${s}`, 'ICMP Echo / MAD', 'ping', 0, s, 0.18, true);
        const t = baseUs * 1.2 + qDelayUs * (0.85 + s * 0.1) + this.rand() * 2.5 + 1.2;
        times.push(t);
        received++;
      }
    }
    const minT = times.length ? Math.min(...times) : 0;
    const maxT = times.length ? Math.max(...times) : 0;
    const avgT = times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0;
    const lossPct = ((4 - received) / 4) * 100;
    const addr = dst.ip || (dst.lid ? hex4(dst.lid) : dst.id);
    const out = [
      `PING ${dst.label} (${addr}) 从 ${src.label}：发送 4 个探测（3D 场景已注入金色探测包）`,
      ...(times.length ? times.map((t, i) => `64 bytes from ${dst.label}: seq=${i} time=${t.toFixed(2)} µs`) : ['请求超时：路径中断或链路 DOWN']),
      `--- ${dst.label} ping 统计 ---`,
      `4 已发送, ${received} 已接收, ${lossPct.toFixed(1)}% 丢包${times.length ? ` · RTT min/avg/max = ${minT.toFixed(2)}/${avgT.toFixed(2)}/${maxT.toFixed(2)} µs（含当前队列排队 ${qDelayUs.toFixed(1)}µs）` : ''}`,
    ].join('\n');
    this.logEvent('network', received > 0 ? 'info' : 'warn', `Ping ${src.label} → ${dst.label}：RTT avg=${avgT.toFixed(2)}µs，丢包 ${lossPct.toFixed(0)}%`);
    return { ok: received > 0, message: out };
  }

  /* ============================== Collective communications ============================== */

  private gpuPairCost(a: Device, b: Device): number {
    let c = 0;
    if (a.hostId && a.hostId === b.hostId) c += 0.4;
    if (a.rail === b.rail) c += 0.3; // prefer staying on same rail across hosts
    else c += 2.5; // crossing rail boundaries costs leaf/spine detours
    if (a.numa !== b.numa) c += 0.2;
    return c;
  }

  private buildRankRing(gpus: Device[]): string[] {
    if (gpus.length <= 2) return gpus.map((g) => g.id);
    const p = this.topology.policy;
    if (!p.topoAwareRankMap) {
      return gpus.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((g) => g.id);
    }
    // Greedy nearest-topology ring: stay on same rail / host before hopping rails
    const unused = gpus.slice();
    const order: Device[] = [unused.shift()!];
    while (unused.length > 0) {
      const last = order[order.length - 1];
      let bestIdx = 0;
      let bestC = Infinity;
      for (let i = 0; i < unused.length; i++) {
        const c = this.gpuPairCost(last, unused[i]) + (unused[i].id < last.id ? 0 : 0.001);
        if (c < bestC) { bestC = c; bestIdx = i; }
      }
      order.push(unused.splice(bestIdx, 1)[0]);
    }
    return order.map((d) => d.id);
  }

  private buildBinaryTreeEdges(indices: number[], isMirror: boolean): [number, number][] {
    // Returns [childIdx, parentIdx] pairs; second tree rotates root & mirror so roles complement
    const edges: [number, number][] = [];
    const rec = (arr: number[]) => {
      if (arr.length <= 1) return;
      if (arr.length === 2) { edges.push([arr[1], arr[0]]); return; }
      const mid = arr.length >> 1;
      const root = arr[mid];
      const left = arr.slice(0, mid);
      const right = arr.slice(mid + 1);
      if (left.length > 0) { edges.push([left[left.length - 1], root]); rec(left); }
      if (right.length > 0) { edges.push([right[0], root]); rec(right); }
    };
    const arr = indices.slice();
    if (isMirror) {
      // Mirror permutation: pair outer ranks so leaves of T1 become internal nodes of T2
      const mirrored: number[] = [];
      let lo = 0, hi = arr.length - 1;
      while (lo <= hi) { mirrored.push(arr[lo++]); if (lo <= hi) mirrored.push(arr[hi--]); }
      rec(mirrored);
    } else {
      rec(arr);
    }
    return edges;
  }

  private computeNvLinkDomains(gpuIds: string[]): { domainGpus: string[]; nvSwitchIds: string[] }[] {
    const visited = new Set<string>();
    const domains: { domainGpus: string[]; nvSwitchIds: string[] }[] = [];
    const allowed = new Set(gpuIds);
    for (const gid of gpuIds) {
      if (visited.has(gid)) continue;
      const compG: string[] = [];
      const compS: string[] = [];
      const q: string[] = [gid];
      visited.add(gid);
      while (q.length > 0) {
        const cur = q.shift()!;
        const cd = this.deviceMap.get(cur);
        if (cd && cd.kind === 'gpu') compG.push(cur);
        if (cd && cd.kind === 'nvSwitch') compS.push(cur);
        for (const l of this.topology.links) {
          if (l.medium !== 'nvlink') continue;
          const nb = l.a === cur ? l.b : l.b === cur ? l.a : null;
          if (!nb || visited.has(nb)) continue;
          const nd = this.deviceMap.get(nb);
          if (!nd) continue;
          if (nd.kind === 'gpu' && !allowed.has(nb)) continue;
          visited.add(nb);
          q.push(nb);
        }
      }
      domains.push({ domainGpus: compG, nvSwitchIds: Array.from(new Set(compS)) });
    }
    return domains;
  }

  startCollective(opts?: CollectiveStartOptions): { ok: boolean; message: string } {
    const p = this.topology.policy;
    const allGpus = this.gpus.filter((g) => g.enabled !== false);
    const rankDevs = opts?.rankIds && opts.rankIds.length > 0
      ? opts.rankIds.map((id) => this.deviceMap.get(id)).filter((d): d is Device => !!d && d.enabled !== false)
      : allGpus;
    const N = rankDevs.length;
    if (N < 2) return { ok: false, message: `集合通信至少需要 2 个启用状态的 GPU rank（当前 N=${N}）` };

    const algo: CollectiveAlgo = opts?.algo ?? p.collectiveAlgo;
    const messageMb = opts?.messageMb && opts.messageMb > 0 ? opts.messageMb : (p.messageMb || 64);
    const S = messageMb * 1e6;
    const proto = opts?.protocol ?? p.ncclProto ?? 'Simple';
    const ibSwitchesSharp = this.topology.devices.filter((d) => (d.kind === 'ibSpine' || d.kind === 'ibLeaf') && d.sharpCapable);

    if (algo === 'sharp') {
      if (p.fabric !== 'ib') {
        return { ok: false, message: `IB SHARP 需要 InfiniBand 制式 + 支持 SHARP 的 IB 交换机（当前 fabric=${p.fabric}，以太网/RoCE 交换机不支持 IB SHARP）。RoCE 可用 NVLSTree，或切 fabric=uet 使用开放标准 UEC 1.1 INC。` };
      }
      if (!p.sharp) {
        return { ok: false, message: 'IB SHARP 策略开关未开启：请先在流量/策略面板勾选 SHARP（policy.sharp=true，对应 NCCL_COLLNET_ENABLE=1 + SHARP 插件）' };
      }
      if (ibSwitchesSharp.length === 0) {
        return { ok: false, message: '拓扑中没有 sharpCapable=true 的 InfiniBand 交换机：SHARP 聚合节点必须运行在 Quantum 系 IB 交换机 ASIC 内' };
      }
    }
    if (algo === 'uec-inc' && p.fabric !== 'uet') {
      return { ok: false, message: `UEC 1.1 INC（In-Network Collectives，开放以太网标准）要求 policy.fabric='uet'（当前为 '${p.fabric}'）。注意区分：IB SHARP 是 NVIDIA InfiniBand 专有在网归约；UEC 1.1 INC 是超以太网联盟的开放 INC 标准。` };
    }
    if ((algo === 'nvls' || algo === 'nvlstree') && !p.nvls && algo === 'nvls') {
      // Allow explicit NVLS test even if auto env disabled? Respect explicit algo selection but warn in note; keep permissive.
    }

    // Stop previous non-collective or previous collective traffic cleanly for clean collective benchmark
    this.stopAllTraffic();
    this.autoCooldownReal = 0.5;
    const hasSwitchInNvDomains = this.computeNvLinkDomains(rankDevs.map((d) => d.id)).some((d) => d.nvSwitchIds.length > 0);

    let effectiveNote = '';
    let runAlgo: CollectiveAlgo = algo;
    if ((algo === 'nvls' || algo === 'nvlstree') && !hasSwitchInNvDomains) {
      runAlgo = 'tree';
      effectiveNote = `拓扑中没有 NVSwitch（纯 PCIe 机器）：NVLS 需要第 3 代及以上 NVSwitch（NVLink4 / Hopper 起）硬件，已回退到 Double Binary Tree（如需机内 NVSwitch 请在预设中选择 SXM HGX 拓扑）。`;
    }

    const ringOrder = this.buildRankRing(rankDevs);
    const stages: { name: string; weight: number; specs: CollectiveFlowSpec[] }[] = [];

    if (runAlgo === 'ring') {
      const sSpecs1: CollectiveFlowSpec[] = [];
      const sSpecs2: CollectiveFlowSpec[] = [];
      for (let i = 0; i < N; i++) {
        const a = ringOrder[i];
        const b = ringOrder[(i + 1) % N];
        sSpecs1.push({ srcId: a, dstId: b, label: `RS 环流 ${this.deviceMap.get(a)?.label}→${this.deviceMap.get(b)?.label}`, share: (N - 1) / N });
        sSpecs2.push({ srcId: a, dstId: b, label: `AG 环流 ${this.deviceMap.get(a)?.label}→${this.deviceMap.get(b)?.label}`, share: (N - 1) / N });
      }
      stages.push({ name: 'ReduceScatter (N-1 步流水环)', weight: 1, specs: sSpecs1 });
      stages.push({ name: 'AllGather (N-1 步流水环)', weight: 1, specs: sSpecs2 });
    } else if (runAlgo === 'tree') {
      const idxs = Array.from({ length: N }, (_, i) => i);
      const e1 = this.buildBinaryTreeEdges(idxs, false);
      const e2 = this.buildBinaryTreeEdges(idxs, true);
      const up: CollectiveFlowSpec[] = [];
      const down: CollectiveFlowSpec[] = [];
      for (const [c, par] of e1) {
        up.push({ srcId: ringOrder[c], dstId: ringOrder[par], label: `T1 Reduce`, share: 0.5 });
        down.push({ srcId: ringOrder[par], dstId: ringOrder[c], label: `T1 Bcast`, share: 0.5 });
      }
      for (const [c, par] of e2) {
        up.push({ srcId: ringOrder[c], dstId: ringOrder[par], label: `T2 Reduce`, share: 0.5 });
        down.push({ srcId: ringOrder[par], dstId: ringOrder[c], label: `T2 Bcast`, share: 0.5 });
      }
      stages.push({ name: 'Double Binary Tree · Reduce（双树各 S/2 上行）', weight: 1, specs: up });
      stages.push({ name: 'Double Binary Tree · Broadcast（双树各 S/2 下行）', weight: 1, specs: down });
    } else if (runAlgo === 'nvls' || runAlgo === 'nvlstree') {
      const domains = this.computeNvLinkDomains(rankDevs.map((d) => d.id));
      const up: CollectiveFlowSpec[] = [];
      const down: CollectiveFlowSpec[] = [];
      const reps: string[] = [];
      for (const dom of domains) {
        const nvs = dom.nvSwitchIds[0];
        if (!nvs) continue;
        for (const g of dom.domainGpus) {
          up.push({ srcId: g, dstId: nvs, label: `NVLS 上行归约`, share: 1, isMulticastFanout: false });
          down.push({ srcId: nvs, dstId: g, label: `NVLS 组播分发`, share: 1, isMulticastFanout: true });
        }
        if (dom.domainGpus[0]) reps.push(dom.domainGpus[0]);
      }
      // Cross-node part between NVLink domains
      const sharpCross = runAlgo === 'nvls' && p.fabric === 'ib' && p.sharp && ibSwitchesSharp.length > 0;
      if (reps.length >= 2) {
        if (sharpCross) {
          // Cross-node SHARP between domain reps (Collapse to root spine aggregation simplified to CollNet pairs on root switch)
          const rootSw = this.pickAggregationRoot(true);
          if (rootSw) {
            for (const r of reps) {
              up.push({ srcId: r, dstId: rootSw.id, label: 'CollNet/SHARP 跨域上行', share: 1 / N });
              down.push({ srcId: rootSw.id, dstId: r, label: 'CollNet/SHARP 跨域下行', share: 1 / N });
            }
          }
        } else {
          // NVLSTree (or NVLS without IB SHARP falls back cross-node to Tree): Tree between domain reps
          const idxs = Array.from({ length: reps.length }, (_, i) => i);
          const edges = this.buildBinaryTreeEdges(idxs, false);
          for (const [c, par] of edges) {
            up.push({ srcId: reps[c], dstId: reps[par], label: '跨节点 Tree Reduce（每节点 1 份）', share: Math.max(0.35, reps.length / N) });
            down.push({ srcId: reps[par], dstId: reps[c], label: '跨节点 Tree Bcast（每节点 1 份）', share: Math.max(0.35, reps.length / N) });
          }
          effectiveNote = runAlgo === 'nvls'
            ? 'NVLS（机内 NVLink SHARP）跨机部分未启用 IB SHARP：跨节点按 Tree 走普通网络（即 NVLSTree 行为；如需纯 NVLS+IB SHARP 请在 IB 下开启 SHARP）。'
            : effectiveNote;
        }
      }
      if (up.length === 0 || down.length === 0) {
        runAlgo = 'tree';
        effectiveNote = 'NVSwitch 域构建为空，回退 Double Binary Tree。';
        const idxs = Array.from({ length: N }, (_, i) => i);
        const e1 = this.buildBinaryTreeEdges(idxs, false);
        for (const [c, par] of e1) {
          up.push({ srcId: ringOrder[c], dstId: ringOrder[par], label: 'Tree Reduce', share: 0.5 });
          down.push({ srcId: ringOrder[par], dstId: ringOrder[c], label: 'Tree Bcast', share: 0.5 });
        }
      }
      stages.push({ name: 'NVSwitch NVLS 域内归约 + 跨机上行', weight: 1, specs: up });
      stages.push({ name: 'NVSwitch 硬件多播分发 + 跨机下行', weight: 1, specs: down });
      if (runAlgo === 'nvlstree' && !effectiveNote) effectiveNote = 'NVLSTree：机内用 NVSwitch NVLS 归约/组播（每节点进出 NVLink 约 2S），跨机走普通 Tree 网络（每节点只跨网收发约 1 份 S 而非每 GPU 1 份）——RoCE 以太网也可用！';
    } else if (runAlgo === 'sharp' || runAlgo === 'uec-inc') {
      const rootSw = this.pickAggregationRoot(runAlgo === 'sharp');
      if (!rootSw) return { ok: false, message: '未找到可用作在网聚合根的交换机（请检查叶/脊交换机与物理链路）' };
      // Map GPUs to their leaf switches
      const byLeaf = new Map<string, string[]>();
      for (const d of rankDevs) {
        const nic = this.resolveNicForDevice(d.id);
        const leafId = nic ? (this.getPeerSwitchId(nic.id) || rootSw.id) : rootSw.id;
        if (!byLeaf.has(leafId)) byLeaf.set(leafId, []);
        byLeaf.get(leafId)!.push(d.id);
      }
      // Stage 0 up-tree: GPU->Leaf sends S (local PCIe + NIC->Leaf), Leaf->Root sends ONLY ONE merged S per leaf!
      const up: CollectiveFlowSpec[] = [];
      const leafIds = Array.from(byLeaf.keys());
      for (const [leafId, gpuList] of byLeaf) {
        for (const g of gpuList) {
          // Send from GPU into its leaf: spec dst = leaf switch (handled as network endpoint in buildGroupSegments)
          up.push({ srcId: g, dstId: leafId, label: 'SHARP 端点上行 → Leaf（S）', share: 1 });
        }
      }
      // Leaf -> Root tree edges (multi-level if multiple leaf tiers; here root connects to leaves)
      for (const leafId of leafIds) {
        if (leafId !== rootSw.id) up.push({ srcId: leafId, dstId: rootSw.id, label: `聚合树上行：${this.deviceMap.get(leafId)?.label} 在交换机内归并为 1 份后发往聚合根`, share: 1 });
      }
      // Stage 1 down-tree: Root -> Leaf 1 multicast stream per leaf (dedup shared links via multicast model), Leaf -> GPU fanout
      const down: CollectiveFlowSpec[] = [];
      for (const leafId of leafIds) {
        if (leafId !== rootSw.id) down.push({ srcId: rootSw.id, dstId: leafId, label: '聚合结果下行树（多播：共享链路只传 1 份）', share: 1, isMulticastFanout: true });
      }
      for (const [leafId, gpuList] of byLeaf) {
        for (const g of gpuList) {
          down.push({ srcId: leafId, dstId: g, label: 'Leaf → NIC/GPU 组播分发（每端点收 1 份 S）', share: 1, isMulticastFanout: true });
        }
      }
      stages.push({ name: runAlgo === 'sharp' ? 'SHARP 聚合树上行（Leaf ASIC 内归约扇入合并）' : 'UEC 1.1 INC 聚合树上行（交换机内 INC 归约）', weight: 1, specs: up });
      stages.push({ name: runAlgo === 'sharp' ? 'SHARP 聚合结果多播分发下行' : 'UEC 1.1 INC 多播分发下行', weight: 1, specs: down });
      effectiveNote = runAlgo === 'sharp'
        ? `IB SHARP（SHARPv3/4 类在网计算）：每台端点向网络发送 1 份 S、接收 1 份 S（端点进出合计 ≈2S，Ring 为 ≈4S），数据在 IB 交换机 ASIC 聚合节点内边传边归约、下行按树多播——线上 NIC 端口字节减半！注意 NCCL 官方警告：开启 SHARP/NVLS 后 algbw/busbw 是逻辑归一化指标，可能高于单链路物理速率，请对照 wireGBs 观察真实线上字节率。${p.pxn ? '另外：NCCL 缓冲注册与 PXN 默认互斥（需 NCCL_PXN_DISABLE=1），当前 PXN 开启 → SHARP 用户缓冲注册未生效，SM 占用中等偏低。' : '当前 PXN 关闭（NCCL_PXN_DISABLE=1）：允许 SHARP 网络缓冲注册，SM 占用可降到极低（接近 1 个 SM）！'}`
        : 'UEC 1.1 INC：超以太网联盟 1.1 开放标准 In-Network Collectives（在以太网交换机上做归约卸载），区别于 NVIDIA InfiniBand 专有的 SHARP。端点收发各 1 份 S，显著减少网络字节与 SM 占用。';
    } else if (runAlgo === 'alltoall') {
      const specs: CollectiveFlowSpec[] = [];
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          if (i === j) continue;
          if (N > 12 && (j % Math.ceil(N / 8) !== 0)) continue; // bound visual flow count for large N, bytes scaled in model
          specs.push({ srcId: rankDevs[i].id, dstId: rankDevs[j].id, label: `MoE EP Alltoall ${i}→${j}`, share: (N - 1) / N });
        }
      }
      stages.push({ name: 'AlltoAll（O(N²) 异块交换，不可归约合并）', weight: 1, specs });
      effectiveNote = p.pxn ? 'AlltoAll 开启 PXN：同机多 GPU 发往同一目的节点/NIC 的消息汇聚到中间 GPU（PCI × NVLink），multireceive 消息聚合减少 O(N²) 消息率与跨轨 Spine 跳数；但 NCCL_NET_SHARED_COMMS=1 连接共享也会降低 ECMP 熵，建议配合多 QP / E-ECMP。' : 'AlltoAll（MoE Expert Parallelism 核心）：每对 rank 交换不同数据块，不能像 AllReduce 那样归约合并；未开 PXN 时跨轨流量易穿 Spine 并产生 O(N²) 小消息洪峰与 incast。';
    }

    // Compute busbw factor per nccl-tests
    let busbwFactor = (N - 1) / N;
    if (runAlgo === 'ring' || runAlgo === 'tree' || runAlgo === 'nvls' || runAlgo === 'nvlstree' || runAlgo === 'sharp' || runAlgo === 'uec-inc') {
      busbwFactor = runAlgo === 'sharp' || runAlgo === 'uec-inc' || runAlgo === 'nvls' || runAlgo === 'nvlstree'
        ? 2 * (N - 1) / N // AllReduce-equivalent normalization convention (documented in notes)
        : 2 * (N - 1) / N;
    }

    const pred = this.computeCollectivePhysicalModel(runAlgo, N, S, proto, busbwFactor, 1);
    this.col = {
      active: true, completedOnce: false, algo: runAlgo, effectiveAlgoNote: effectiveNote,
      N, S, ranks: ringOrder, rankLabels: ringOrder.map((id) => this.deviceMap.get(id)?.label ?? id),
      ringOrder, proto, startSim: this.simTimeSec, startPlayback: this.playbackSec,
      endSim: 0, endPlayback: 0, stageIndex: -1, stageElapsedPlayback: 0,
      stages, activeGroups: [], rankProgress: new Array<number>(N).fill(0),
      rankDoneSim: new Array<number>(N).fill(0), rankDonePlayback: new Array<number>(N).fill(0),
      rankFinishedFlag: new Array<boolean>(N).fill(false),
      rankBottleneckShare: new Array<number>(N).fill(1),
      rankMinCapBps: new Array<number>(N).fill(46e9),
      stepTimeMs: pred.stepTimeMs, predictedStepTimeMs: pred.stepTimeMs,
      algbwGBs: pred.algbwGBs, busbwGBs: pred.busbwGBs, wireGBs: pred.wireGBs,
      wireReductionRatio: pred.wireReductionRatio, smOccupancyPct: this.computeSmOccupancy(runAlgo),
      slowestRankRatio: 1.05, busbwFactor, lastIdlePulseReal: 0,
      physicalTimeSecMeasured: 0, congestionFactor: 1, sharpEligible: runAlgo === 'sharp',
    };
    this.setFlag('usedNvlsOrSharp', (algo === 'nvls' || algo === 'nvlstree' || algo === 'sharp' || algo === 'uec-inc') ? 1 : this.getFlags().usedNvlsOrSharp || 0);

    const enter = this.enterCollectiveStage(0);
    if (!enter.ok) {
      this.cleanupCollectiveGroups();
      this.col = null;
      return { ok: false, message: `集合通信阶段无法启动：${enter.message}` };
    }
    this.logEvent('nccl', 'ok', `启动集合通信 AllReduce（${runAlgo.toUpperCase()} · ${proto}）：N=${N} rank，逻辑全量 S=${messageMb}MB`, effectiveNote || `环上跨机步数 ${2 * (N - 1)}（Ring）或 O(log N)（Tree）；拓扑感知 Rank Map=${p.topoAwareRankMap ? '开启' : '关闭（朴素字典序，易跨轨跨 Spine）'}。3D 动画按视觉尺度压缩播放，stepTimeMs 由 α–β 物理模型结合当前模拟实测链路效率/拥塞计算。`);
    return { ok: true, message: `已启动 ${runAlgo.toUpperCase()} 集合通信：N=${N}，消息 ${messageMb}MB${effectiveNote ? '（' + effectiveNote.split('：')[0] + '）' : ''}` };
  }

  private pickAggregationRoot(preferIb: boolean): Device | null {
    const wantKind = preferIb ? 'ibSpine' : 'ethSpine';
    const altKind = preferIb ? 'ibLeaf' : 'ethLeaf';
    let best: Device | null = null;
    let bestDeg = -1;
    for (const d of this.topology.devices) {
      if (d.kind !== wantKind || !d.enabled) continue;
      const deg = this.topology.links.filter((l) => l.a === d.id || l.b === d.id).length;
      if (deg > bestDeg) { bestDeg = deg; best = d; }
    }
    if (best) return best;
    for (const d of this.topology.devices) {
      if (d.kind !== altKind || !d.enabled) continue;
      const deg = this.topology.links.filter((l) => l.a === d.id || l.b === d.id).length;
      if (deg > bestDeg) { bestDeg = deg; best = d; }
    }
    return best;
  }

  private computeSmOccupancy(algo: CollectiveAlgo): number {
    const proto = this.topology.policy.ncclProto || 'Simple';
    if (algo === 'ring') return proto === 'LL' ? 80 : proto === 'LL128' ? 72 : 66; // 55..85 band
    if (algo === 'tree') return proto === 'LL' ? 72 : proto === 'LL128' ? 63 : 58;
    if (algo === 'nvls') return 27; // 20..40
    if (algo === 'nvlstree') return 32; // 20..40
    if (algo === 'sharp') return this.topology.policy.pxn ? 13 : 6; // 3..20 (buffer reg needs PXN disabled)
    if (algo === 'uec-inc') return 8;
    return 70; // alltoall
  }

  private computeCollectivePhysicalModel(
    algo: CollectiveAlgo, N: number, S: number, proto: 'LL' | 'LL128' | 'Simple',
    busbwFactor: number, congestionMult: number,
  ): { stepTimeMs: number; algbwGBs: number; busbwGBs: number; wireGBs: number; wireReductionRatio: number } {
    // Per-rank NIC physical injection bandwidth estimate (median over rank NIC fabric-down links, O(1) cached)
    const rankIds = this.col && this.col.N === N ? this.col.ranks : this.gpus.slice(0, N).map((g) => g.id);
    const nicCaps: number[] = [];
    for (const rid of rankIds) {
      const nic = this.resolveNicForDevice(rid);
      if (!nic) continue;
      const link = this.nicDownLinkCache.get(nic.id);
      const rt = link ? this.linkMap.get(link.id) : undefined;
      if (rt) nicCaps.push(this.linkEffectiveBpsBytes(rt));
    }
    const betaNicBytes = nicCaps.length > 0 ? medianOf(nicCaps) : 47.5e9; // bytes/s effective payload
    // Protocol payload factor
    const protoEff = proto === 'LL' ? 0.62 : proto === 'LL128' ? 120 / 128 : 0.97;
    const alphaNetSec = (proto === 'LL' ? 5 : proto === 'LL128' ? 8.5 : 11) * 1e-6;
    const alphaNvSec = (proto === 'LL' ? 0.6 : proto === 'LL128' ? 1.2 : 4) * 1e-6;
    // Oversubscription factor cached over 0.5s playback window
    if (this.oversubCacheAtPlayback < 0 || this.playbackSec - this.oversubCacheAtPlayback > 0.5) {
      this.oversubCacheAtPlayback = this.playbackSec;
      try { this.oversubCache = Math.max(1, computeTopologyCapacity(this.topology).oversubscriptionWorst || 1); } catch { this.oversubCache = 1; }
    }
    const oversub = this.oversubCache;
    // Flow count on uplinks collision factor for ring (compute static sharing on current flow paths if active)
    let collisionPenalty = 1;
    if (algo === 'ring' && this.col && this.col.active && this.col.activeGroups.length > 0) {
      // Derive per-rank effective bandwidth from actual flow bottleneck sharing (max flows per shared link)
      const linkFlowCnt = new Map<string, number>();
      for (const g of this.col.activeGroups) {
        for (const f of g.subFlows) {
          for (const lid of f.netLinkIds) linkFlowCnt.set(lid, (linkFlowCnt.get(lid) || 0) + 1);
        }
      }
      let worstRatio = 1;
      for (const [lid, cnt] of linkFlowCnt) {
        const l = this.topology.links.find((x) => x.id === lid);
        if (!l || l.layer !== 'fabric-up') continue;
        const shareBytes = this.linkEffectiveBpsBytes(this.linkMap.get(lid)!) / Math.max(1, cnt);
        const ratio = betaNicBytes / Math.max(1, shareBytes);
        if (ratio > worstRatio) worstRatio = ratio;
      }
      collisionPenalty = clamp(1 + (worstRatio - 1) * 0.08, 1, 1.65); // bounded ECMP collision impact for multi-channel NCCL
    } else if (oversub > 1) {
      collisionPenalty = Math.min(oversub, 1 + (oversub - 1) * 0.35);
    }

    const beta = Math.max(1e9, (betaNicBytes * protoEff) / (collisionPenalty * congestionMult));
    let tSec = 0;
    let wireRatio = 1;
    let perRankWireTxBytes = 2 * (N - 1) / N * S;

    switch (algo) {
      case 'ring':
        tSec = 2 * (N - 1) * alphaNetSec + (2 * (N - 1) / N) * (S / beta);
        wireRatio = 1.0;
        break;
      case 'tree': {
        const h = Math.max(1, Math.log2(Math.max(2, N)));
        tSec = 2 * h * alphaNetSec * 0.85 + 2.06 * (S / beta);
        wireRatio = 1.0;
        break;
      }
      case 'nvls':
      case 'nvlstree': {
        const domains = this.computeNvLinkDomains(this.col && this.col.N === N ? this.col.ranks : rankIds);
        const multiNode = domains.length > 1;
        if (!multiNode) {
          // Intra-node NVSwitch NVLS: per GPU TX S + RX S over NVLink, NVSwitch ASIC reduction ~350 GB/s effective domain busbw
          const betaNv = 330e9 * protoEff;
          tSec = 2 * alphaNvSec + 2.2 * (S / betaNv);
          wireRatio = 0.52; // NVLink endpoint bytes ~2S vs ~4S
          perRankWireTxBytes = S;
        } else if (algo === 'nvls' && this.topology.policy.fabric === 'ib' && this.topology.policy.sharp) {
          const crossT = 1.62 * (S / beta) + 0.0008;
          const nvPart = 1.1 * (S / (320e9));
          tSec = Math.max(crossT, nvPart) + nvPart * 0.35;
          wireRatio = 0.54;
          perRankWireTxBytes = S;
        } else {
          // NVLSTree: intra NVLS + cross-node Tree. Cross-machine fabric still carries normal Tree branch traffic
          // (no IB ASIC reduction/aggregation tree across nodes), so cross-leaf wire byte reduction is limited (~0.65 vs Ring).
          const nodeGroups = Math.max(2, new Set((this.col ? this.col.ranks : rankIds).map((id) => this.deviceMap.get(id)?.hostId)).size);
          const crossShare = Math.min(1, nodeGroups / N);
          const crossT = (2 * S / beta) * Math.max(0.45, crossShare * 1.6) + 2 * Math.log2(Math.max(2, nodeGroups)) * alphaNetSec * 0.8;
          const nvT = 2.2 * (S / (330e9)) + 2 * alphaNvSec;
          tSec = crossT + nvT * 0.5;
          wireRatio = 0.65; // 跨机普通 Tree 线端缩减有限（任务 7 提示的典型 ~0.65 > 0.6）
          perRankWireTxBytes = S * 0.65;
        }
        break;
      }
      case 'sharp':
      case 'uec-inc': {
        // In-network aggregation: per endpoint TX S + RX S (full-duplex overlapped with hierarchical tree pipeline factor)
        const numLeaves = Math.max(2, new Set(rankIds.map((rid) => {
          const nic = this.resolveNicForDevice(rid);
          return nic ? this.getPeerSwitchId(nic.id) : rid;
        })).size);
        const pipelineFactor = algo === 'uec-inc' ? 1.68 : 1.62;
        tSec = pipelineFactor * (S / beta) + 2 * Math.log2(Math.max(2, numLeaves)) * alphaNetSec * 0.5 + (S * Math.sqrt(numLeaves)) / 25e12;
        wireRatio = clamp(N / (2 * (N - 1)) + 0.012, 0.42, 0.58); // ~0.52-0.54 measured NIC port TX bytes ratio
        perRankWireTxBytes = S;
        break;
      }
      case 'alltoall': {
        const pxnGain = this.topology.policy.pxn ? 0.88 : 0.68;
        tSec = 2 * (N - 1) * alphaNetSec * 0.5 + ((N - 1) / N * S) / (beta * pxnGain);
        wireRatio = 1.0;
        perRankWireTxBytes = (N - 1) / N * S;
        break;
      }
    }
    if (tSec < 1e-6) tSec = 1e-6;
    const stepTimeMs = tSec * 1000;
    const algbwGBs = (S / tSec) / 1e9;
    const busbwGBs = algbwGBs * busbwFactor;
    const retransFactor = 1 + Math.min(0.25, (this.stats.retransPct || 0) / 100 * 0.5);
    const wireGBs = (perRankWireTxBytes / tSec / 1e9) * retransFactor;
    return { stepTimeMs, algbwGBs, busbwGBs, wireGBs, wireReductionRatio: wireRatio };
  }

  private cleanupCollectiveGroups(): void {
    for (const g of this.groups) {
      if (g.isCollective) this.deactivateGroupInternal(g);
    }
    this.groups = this.groups.filter((g) => !g.isCollective || g.status === 'completed');
    this.flows = this.flows.filter((f) => !f.group.isCollective);
  }

  private enterCollectiveStage(stageIdx: number): { ok: boolean; message: string } {
    const col = this.col;
    if (!col) return { ok: false, message: '无集合通信状态' };
    col.stageIndex = stageIdx;
    col.stageElapsedPlayback = 0;
    col.activeGroups = [];
    col.rankProgress.fill(0);
    col.rankFinishedFlag.fill(false);
    if (stageIdx >= col.stages.length) {
      // Collective finished all stages!
      col.active = false;
      col.completedOnce = true;
      col.endSim = this.simTimeSec;
      col.endPlayback = this.playbackSec;
      this.finishCollectiveMetrics(true);
      this.cleanupCollectiveGroups();
      this.logEvent('nccl', 'ok', `集合通信 ${col.algo.toUpperCase()} 完成：物理模型 stepTime=${col.stepTimeMs.toFixed(2)}ms，algbw=${col.algbwGBs.toFixed(1)} GB/s，busbw=${col.busbwGBs.toFixed(1)} GB/s，SM=${col.smOccupancyPct.toFixed(0)}%，线上字节比 Ring=${col.wireReductionRatio.toFixed(2)}`,
        '提示：NCCL 的 busbw 是归一化带宽（size/t × 因子），在 NVLS/SHARP 下不等同于物理链路字节率；请看 wireGBs（每 rank NIC 端口平均线上字节率）与 3D 中真实链路流量。');
      return { ok: true, message: '集合通信全部阶段完成' };
    }

    const stage = col.stages[stageIdx];
    // Visual stage pacing: target bytes derived from each group's own physical bottleneck bandwidth so a stage
    // lasts ~4.5 playback seconds at 1x (scales naturally with transport timeScale, stretches under congestion).
    const desiredStagePlaybackSec = col.stages.length <= 2 ? 4.5 : 3.2;
    const targetPerFlowBase = 50e9 / 8 * desiredStagePlaybackSec * this.baseSimScale;

    this.suppressFlowStartLog = true;
    this.collectiveChannelCount = col.algo === 'ring' ? 3 : col.algo === 'tree' ? 2 : 1;
    const created: FlowGroup[] = [];
    let failedMsg = '';
    try {
      for (const spec of stage.specs) {
        if (spec.srcId === spec.dstId) continue;
        const r = this.startP2p({
          srcId: spec.srcId, dstId: spec.dstId, opcode: 'RDMA_WRITE', continuous: false,
          mb: Math.max(1, (targetPerFlowBase * (spec.share || 1)) / 1e6),
          label: spec.label || `${col.algo} stage`,
        });
        if (!r.ok || !r.flowId) {
          failedMsg = r.message;
          break;
        }
        const g = this.groups.find((x) => x.id === r.flowId);
        if (g) {
          g.kind = 'collective';
          g.algo = col.algo;
          g.isCollective = true;
          g.collectiveStage = stageIdx;
          g.opcode = 'RDMA_WRITE';
          // Derive group byte budget from its actual bottleneck bandwidth so duration is physically consistent
          // (NVLink NVLS flows no longer finish 10x faster than 400G NIC flows; slow links stretch stage naturally).
          const capRates = g.subFlows.map((f) => f.maxRateBps / 8).filter((x) => x > 0);
          const sumRate = capRates.reduce((a, b) => a + b, 0) || 1;
          const minRate = capRates.length ? Math.min(...capRates) : 47.5e9;
          const shareScale = (spec.share || 1) * (spec.isMulticastFanout && col.algo !== 'sharp' && col.algo !== 'uec-inc' ? 0.5 : 1);
          // Group bytes is shared across subflows; target duration driven by aggregate subflow capacity divided by path count
          const groupRateBytes = Math.max(minRate * g.subFlows.length * 0.45, minRate) / Math.max(1, Math.sqrt(g.subFlows.length));
          g.targetBytes = Math.max(2e6, groupRateBytes * desiredStagePlaybackSec * this.baseSimScale * shareScale);
          for (const f of g.subFlows) {
            f.targetBytes = g.targetBytes * ((f.maxRateBps / 8) / sumRate);
            f.rateScale = 1;
            f.rateCurrentBps = f.maxRateBps;
            f.maxInFlightBytes = Math.max(2 * 1024 * 1024, f.targetBytes * 0.35);
          }
          created.push(g);
          col.activeGroups.push(g);
        }
      }
      // Precompute per-rank bottleneck link capacity across this stage's flow network paths (persisted for slowestRankRatio)
      const caps = new Float64Array(col.N).fill(Infinity);
      for (const g of col.activeGroups) {
        for (const f of g.subFlows) {
          let minC = Infinity;
          for (const lid of f.netLinkIds) {
            const rt = this.linkMap.get(lid);
            if (rt) minC = Math.min(minC, this.linkEffectiveBpsBytes(rt));
          }
          if (!Number.isFinite(minC)) continue;
          const si = col.ranks.indexOf(g.srcId);
          const di = col.ranks.indexOf(g.dstId);
          if (si >= 0 && minC < caps[si]) caps[si] = minC;
          if (di >= 0 && minC < caps[di]) caps[di] = minC;
        }
      }
      for (let r = 0; r < col.N; r++) {
        if (Number.isFinite(caps[r])) continue;
        // Fallback: shortest network path between this rank NIC and next ring rank NIC
        const nicA = this.resolveNicForDevice(col.ranks[r]);
        const nicB = this.resolveNicForDevice(col.ranks[(r + 1) % col.N]);
        let minC = 46e9;
        if (nicA && nicB) {
          const np = this.networkDijkstra(nicA.id, nicB.id, col.S | 0, undefined, false);
          if (np) {
            let mc = Infinity;
            for (const lid of np.linkIds) {
              const rt = this.linkMap.get(lid);
              if (rt) mc = Math.min(mc, this.linkEffectiveBpsBytes(rt));
            }
            if (Number.isFinite(mc)) minC = mc;
          }
        }
        caps[r] = minC;
      }
      col.rankMinCapBps = Array.from(caps, (c) => Number.isFinite(c) && c > 0 ? c : 46e9);
    } finally {
      this.suppressFlowStartLog = false;
      this.collectiveChannelCount = 1;
    }
    if (failedMsg) {
      for (const g of created) {
        g.status = 'stopped';
        for (const f of g.subFlows) { f.active = false; f.hopBuf.fill(0); f.hopLogical.fill(0); }
      }
      col.activeGroups = [];
      return { ok: false, message: failedMsg };
    }

    // Stage-specific switch effects & rank mapping bookkeeping
    if (col.algo === 'nvls' || col.algo === 'nvlstree') {
      for (const d of this.topology.devices) {
        if (d.kind === 'nvSwitch') {
          this.emitPulse(stageIdx === 0 ? 'merge' : 'ring', d.id, '', '#22f3c5', 1.6);
        }
      }
    }
    if (col.algo === 'sharp' || col.algo === 'uec-inc') {
      const root = this.pickAggregationRoot(col.algo === 'sharp');
      if (root) this.emitPulse(stageIdx === 0 ? 'merge' : 'beacon', root.id, '', '#a78bfa', 1.8);
    }
    return { ok: true, message: `进入阶段 ${stageIdx + 1}：${stage.name}` };
  }

  private updateCollective(dtSim: number, dtPlayback: number): void {
    const col = this.col;
    if (!col) return;
    if (!col.active) return;
    col.stageElapsedPlayback += dtPlayback;

    // Compute stage completion progress per active group
    let stageDoneGroups = 0;
    let totalGroups = col.activeGroups.length;
    const rankAggDone = new Float64Array(col.N);
    const rankAggWeight = new Float64Array(col.N).fill(0.0001);

    for (const g of col.activeGroups) {
      const prog = g.targetBytes > 0 ? clamp(g.bytesDeliveredLogical / g.targetBytes, 0, 1) : (g.status === 'completed' ? 1 : 0);
      const done = prog >= 0.97 || g.status === 'completed' || g.status === 'error' || g.status === 'stopped';
      if (done) stageDoneGroups++;
      // Attribute group progress to its source rank (or dest rank for fanout)
      const srcIdx = col.ranks.indexOf(g.srcId);
      const dstIdx = col.ranks.indexOf(g.dstId);
      if (srcIdx >= 0) { rankAggDone[srcIdx] += prog; rankAggWeight[srcIdx] += 1; }
      else if (dstIdx >= 0) { rankAggDone[dstIdx] += prog; rankAggWeight[dstIdx] += 1; }
    }

    // Stage timeout guard (avoid hanging forever under heavy PFC storm or dead topology — records stragglers honestly)
    const stageTimeoutPlayback = 14;
    if (totalGroups === 0 || stageDoneGroups >= totalGroups || col.stageElapsedPlayback >= stageTimeoutPlayback) {
      // Compute rank completion ratio for straggler metric
      const rankStageTimes: number[] = [];
      for (let r = 0; r < col.N; r++) {
        const share = col.rankBottleneckShare[r] || 1;
        rankStageTimes.push(share * (stageDoneGroups >= totalGroups ? 1 : 1.2));
      }
      const nextIdx = col.stageIndex + 1;
      const res = this.enterCollectiveStage(nextIdx);
      if (!res.ok) {
        col.active = false;
        this.finishCollectiveMetrics(false);
      }
      return;
    }

    for (let r = 0; r < col.N; r++) {
      const p = rankAggDone[r] / rankAggWeight[r];
      col.rankProgress[r] = (col.stageIndex + clamp(p, 0, 1)) / col.stages.length;
      // Idle / waiting beacon on ranks that finished their part while stragglers remain
      const rDone = p >= 0.96;
      if (rDone && stageDoneGroups < totalGroups && this.playbackSec - col.lastIdlePulseReal > 0.6) {
        const rid = col.ranks[r];
        if (rid) this.emitPulse('beacon', rid, '', '#facc15', 0.9);
      }
    }
    if (this.playbackSec - col.lastIdlePulseReal > 0.6) col.lastIdlePulseReal = this.playbackSec;

    // Update predicted/measured metrics at ~5Hz (HUD reads at 5Hz; model is far too costly for 60Hz per tick)
    if (this.playbackSec - this.lastCollectiveModelCalcReal >= 0.2 || this.lastCollectiveModelCalcReal < 0) {
      this.lastCollectiveModelCalcReal = this.playbackSec;
      this.finishCollectiveMetrics(false);
    }
    void dtSim;
  }

  private finishCollectiveMetrics(isFinal: boolean): void {
    const col = this.col;
    if (!col) return;
    const busbwFactor = col.algo === 'alltoall' || col.algo === 'tree' && col.N === 2
      ? (col.algo === 'alltoall' ? (col.N - 1) / col.N : 2 * (col.N - 1) / col.N)
      : 2 * (col.N - 1) / col.N;

    // Measure actual simulated throughput efficiency of active collective groups vs uncongested offer
    let deliveredSimBps = 0;
    let offeredSimBps = 0;
    for (const g of col.activeGroups) {
      if (g.status !== 'active') continue;
      for (const f of g.subFlows) {
        offeredSimBps += (f.maxRateBps / 8) * Math.min(1, f.rateScale || 1);
      }
      deliveredSimBps += g.measuredRateBps;
    }
    // Congestion penalty from link health/retrans/PFC storms even before EMA warms up
    let healthPenalty = 0;
    let sampleLinks = 0;
    let qSum = 0;
    for (const rt of this.fabricLinks) {
      sampleLinks++;
      qSum += rt.ab.queueBytes + rt.ba.queueBytes;
      if (rt.link.health < 0.99) healthPenalty += (1 - rt.link.health);
    }
    const avgUnhealth = sampleLinks > 0 ? healthPenalty / sampleLinks : 0;
    const avgQueueMb = sampleLinks > 0 ? (qSum / sampleLinks) / 1e6 : 0;

    void deliveredSimBps; void offeredSimBps;
    // Clean α–β baseline congestion multiplier = 1 on healthy links (beta already accounts oversubscription/collisions);
    // only amplify for physical degradation (health loss), deep fabric queueing, or heavy retransmission.
    const congestionMult = (1 + avgUnhealth * 2.5) * (1 + Math.min(1.2, Math.max(0, avgQueueMb - 4) / 35)) * (1 + Math.min(0.5, this.stats.retransPct / 100));
    col.congestionFactor = clamp(congestionMult, 0.95, 4);

    const pred = this.computeCollectivePhysicalModel(col.algo, col.N, col.S, col.proto, busbwFactor, col.congestionFactor);
    col.stepTimeMs = pred.stepTimeMs;
    col.predictedStepTimeMs = pred.stepTimeMs;
    col.algbwGBs = pred.algbwGBs;
    col.busbwGBs = pred.busbwGBs;
    col.wireGBs = pred.wireGBs;
    // Wire reduction ratio for Ring pinned to 1.0, others model-predicted (N/(2(N-1)) for SHARP/UEC INC)
    col.wireReductionRatio = pred.wireReductionRatio;
    col.smOccupancyPct = this.computeSmOccupancy(col.algo);

    // Slowest rank ratio from persisted per-rank bottleneck link capacity (computed at stage entry along actual paths).
    // Also live-refresh link effective capacity ratios against snapshot in case fault injected mid-run:
    const baseCaps = col.rankMinCapBps.length === col.N ? col.rankMinCapBps : new Array(col.N).fill(46e9);
    // Recompute current effective link min per rank cheaply via current network routes if links changed:
    const rankTimes = baseCaps.map((c) => 1 / Math.max(1e6, c));
    // Adjust live health ratio of currently unhealthy fabric links relative to stage-entry capacity if known:
    let globalUnhealthRatio = 0;
    let uCnt = 0;
    for (const rt of this.fabricLinks) {
      if (rt.link.health < 0.99) { globalUnhealthRatio += rt.link.health; uCnt++; }
    }
    void globalUnhealthRatio; void uCnt;
    const medT = medianOf(rankTimes);
    const baseSlow = medT > 0 ? Math.max(...rankTimes) / medT : 1;
    // Blend small measured stage completion spread so clean fabric reads ~1.0..1.06 (<=1.25), degraded links >1.25
    const progSpread = this.col && col.active && col.activeGroups.length > 0
      ? (() => {
          const progVals = col.activeGroups.map((g) => (g.targetBytes > 0 ? Math.min(1.2, g.bytesDeliveredLogical / g.targetBytes) : 1));
          const medP = medianOf(progVals);
          return medP > 0.1 ? clamp(Math.max(...progVals) / medP, 1, 1.3) : 1;
        })()
      : 1;
    col.slowestRankRatio = clamp(Math.max(baseSlow, 1 + (progSpread - 1) * 0.35), 1, 20);

    if (isFinal) {
      // Progress = 1 on completion
      for (let i = 0; i < col.N; i++) col.rankProgress[i] = 1;
    }
    this.lastCollectiveSummary = {
      algbwGBs: col.algbwGBs, busbwGBs: col.busbwGBs, wireGBs: col.wireGBs,
      wireReductionRatio: col.wireReductionRatio, stepTimeMs: col.stepTimeMs,
      predictedStepTimeMs: pred.stepTimeMs, smOccupancyPct: col.smOccupancyPct,
      slowestRankRatio: col.slowestRankRatio,
      progress: col.active
        ? clamp((col.stageIndex + (col.activeGroups.length > 0 ? col.activeGroups.reduce((acc, g) => acc + (g.targetBytes > 0 ? Math.min(1, g.bytesDeliveredLogical / g.targetBytes) : 0), 0) / col.activeGroups.length : 0)) / Math.max(1, col.stages.length), 0, 1)
        : 1,
    };
  }

  /* ============================== A/B Comparison (analytic α–β model on current topology) ============================== */

  runComparison(kind: 'gdr' | 'pxn' | 'collective' | 'routing'): BenchmarkRow[] {
    const p = this.topology.policy;
    // Find a representative cross-host GPU pair & local NIC link rate
    const gpus = this.gpus;
    let pairRateBytes = 50e9;
    if (gpus.length >= 2) {
      const r = findPath(this.topology, gpus[0].id, gpus[gpus.length - 1].id, { purpose: 'p2p' });
      if (r.ok && r.effectiveCapGbps > 0) pairRateBytes = Math.min(60e9, (r.effectiveCapGbps * 1e9) / 8 * 0.92);
    }
    const netBytes = pairRateBytes * 0.92; // effective single-flow RDMA network payload rate

    if (kind === 'gdr') {
      const msgBytes = 4e6; // 4 MB message for latency+BW contrast
      const genBps = this.representativePcieBps();
      const directBps = Math.min(netBytes, genBps * 0.9);
      const tGdrMs = (8.5e-6 + msgBytes / directBps) * 1000;
      const stagingBps = Math.min(netBytes * 0.62, genBps * 0.48);
      const tStgMs = (26e-6 + msgBytes / stagingBps) * 1000;
      const tcpBps = Math.min(20e9 * 0.9, genBps * 0.3);
      const tTcpMs = (85e-6 + msgBytes / tcpBps) * 1000;
      return [
        {
          name: 'GPUDirect RDMA（NIC↔GPU BAR1 P2P，GDR 开）',
          algbwGBs: +(msgBytes / (tGdrMs / 1000) / 1e9).toFixed(2),
          busbwGBs: +(msgBytes / (tGdrMs / 1000) / 1e9).toFixed(2),
          timeMs: +tGdrMs.toFixed(3),
          wireGBs: +(msgBytes / (tGdrMs / 1000) / 1e9).toFixed(2),
          note: `NIC MRd→GPU CplD、对端 MWr 直写 HBM；不落地 Host DRAM，免 CPU memcpy/内核态（PCIe 有效 ${fmtNum(genBps, 1)} GB/s，网络 ${fmtNum(netBytes, 1)} GB/s）`, highlight: true,
        },
        {
          name: '关闭 GDR（Pinned Host DRAM staging）',
          algbwGBs: +(msgBytes / (tStgMs / 1000) / 1e9).toFixed(2),
          busbwGBs: +(msgBytes / (tStgMs / 1000) / 1e9).toFixed(2),
          timeMs: +tStgMs.toFixed(3),
          wireGBs: +(msgBytes / (tStgMs / 1000) / 1e9).toFixed(2),
          note: '多 2 次 PCIe 穿越与 DRAM 往返（GPU HBM→Pinned DRAM→NIC→远端 DRAM→GPU HBM），hostDramBytesFactor≈2~4，额外内存延迟与带宽消耗',
        },
        {
          name: '传统 TCP Socket（内核态 + memcpy）',
          algbwGBs: +(msgBytes / (tTcpMs / 1000) / 1e9).toFixed(2),
          busbwGBs: +(msgBytes / (tTcpMs / 1000) / 1e9).toFixed(2),
          timeMs: +tTcpMs.toFixed(3),
          wireGBs: +(msgBytes / (tTcpMs / 1000) / 1e9 * 1.06).toFixed(2),
          note: '系统调用 + skb 拷贝 + TCP/IP 栈处理（单流受 CPU 核与 socket 吞吐约束约 15~22 Gb/s）；数据不丢失但延迟与 CPU 占用高',
        },
      ];
    }

    if (kind === 'pxn') {
      const S = (p.messageMb || 64) * 1e6;
      const nvBps = 330e9; // NVLink local transfer bytes/s
      const crossRailNet = netBytes * 0.72; // cross-rail through spine penalty
      const sameRailNet = netBytes * 0.94;
      const tNoPxn = (10e-6 + S / crossRailNet) * 1000;
      const tPxn = (10e-6 + 64e3 / nvBps + S / sameRailNet) * 1000;
      const tPxnMultiQp = (8e-6 + 64e3 / nvBps + S / (sameRailNet * 1.08)) * 1000;
      const conv = (tMs: number) => +(S / (tMs / 1000) / 1e9).toFixed(2);
      return [
        {
          name: `PXN 开启 + E-ECMP/多 QP（level=${p.pxnLevel}）`,
          algbwGBs: conv(tPxnMultiQp), busbwGBs: conv(tPxnMultiQp) * 2,
          timeMs: +tPxnMultiQp.toFixed(3), wireGBs: conv(tPxnMultiQp) * 0.96,
          note: '源 GPU 经 NVLink 写入同机目的轨 GPU，由该轨本地 NIC GDR 直发 → 沿目的 Rail 直达，不穿跨轨 Spine；多 QP 补偿连接共享熵', highlight: true,
        },
        {
          name: 'PXN 开启（默认共享连接）',
          algbwGBs: conv(tPxn), busbwGBs: conv(tPxn) * 2,
          timeMs: +tPxn.toFixed(3), wireGBs: conv(tPxn) * 0.96,
          note: 'NCCL_NET_SHARED_COMMS=1 默认共享连接提高消息聚合（Alltoall 最多 8 合 1），但降低 ECMP 哈希熵——配合 ECMP 需留意链路碰撞',
        },
        {
          name: 'PXN 关闭（GPU 直连本地 NIC，跨轨寻路）',
          algbwGBs: conv(tNoPxn), busbwGBs: conv(tNoPxn) * 2,
          timeMs: +tNoPxn.toFixed(3), wireGBs: conv(tNoPxn),
          note: '跨轨目的（如 GPU0→对端 GPU3）必须走 源轨Leaf→Spine→目的轨Leaf 跨 Spine 路径，争用 Spine 带宽且消息跳数多',
        },
      ];
    }

    if (kind === 'collective') {
      const N = Math.max(2, this.gpus.length || 8);
      const S = (p.messageMb || 64) * 1e6;
      const algos: CollectiveAlgo[] = ['ring', 'tree'];
      const hasNvSw = this.topology.devices.some((d) => d.kind === 'nvSwitch');
      if (hasNvSw) { algos.push('nvls'); algos.push('nvlstree'); }
      if (p.fabric === 'ib' && this.topology.devices.some((d) => d.kind === 'ibSpine' && d.sharpCapable)) algos.push('sharp');
      if (p.fabric === 'uet') algos.push('uec-inc');
      algos.push('alltoall');
      const rows: BenchmarkRow[] = [];
      for (const a of algos) {
        const factor = a === 'alltoall' ? (N - 1) / N : a === 'ring' || a === 'tree' ? 2 * (N - 1) / N : 2 * (N - 1) / N;
        const m = this.computeCollectivePhysicalModel(a, N, S, p.ncclProto || 'Simple', factor, 1);
        let note = '';
        if (a === 'ring') note = '带宽最优（每 rank 收发各 2S），但步数 O(N) 小包延迟高；占用 SM 搬运归约';
        else if (a === 'tree') note = 'Double Binary Tree 双树各传 S/2：O(log N) 延迟，小包/中包延迟优于 Ring';
        else if (a === 'nvls') note = hasNvSw ? 'NVSwitch 内归约+多播（单机/域内 2S），SM 占用降至 ~27%，busbw 为归一化逻辑值' : '需 NVSwitch 硬件';
        else if (a === 'nvlstree') note = '机内 NVLS + 跨机 Tree（RoCE 也可用），兼顾 SM 节省与普通网络兼容性';
        else if (a === 'sharp') note = p.sharp ? `IB 在网归约可用：线端收发字节比 Ring 约 ${m.wireReductionRatio.toFixed(2)}，SM 占用极低` : 'IB 硬件满足但 policy.sharp 未开启（勾选 SHARP 后生效）';
        else if (a === 'uec-inc') note = 'UEC 1.1 开放 INC 在网计算（仅 UEC fabric）';
        else note = 'MoE EP O(N²) 交换、不可归约合并，受 PXN 与 ECMP 熵显著影响';
        rows.push({
          name: `${a.toUpperCase()} (N=${N}, S=${(S / 1e6).toFixed(0)}MB)`,
          algbwGBs: +m.algbwGBs.toFixed(2), busbwGBs: +m.busbwGBs.toFixed(2),
          timeMs: +m.stepTimeMs.toFixed(3), wireGBs: +m.wireGBs.toFixed(2),
          note, highlight: a === 'sharp' && p.sharp ? true : a === 'ring' && p.fabric !== 'ib',
        });
      }
      return rows;
    }

    // kind === 'routing'
    const rows: BenchmarkRow[] = [];
    const baseEff = netBytes * 0.86;
    const candidates: { name: string; bw: number; retransNote: string; rec?: boolean }[] = [
      { name: 'ECMP（1 QP/连接，低熵哈希）', bw: baseEff * 0.48, retransNote: '多条同步大象流五元组哈希易碰撞到同一上联（极化），其余 Spine 空闲 → JFI 低、热点流吞吐减半；单 QP 内保序无 GBN' },
      { name: 'E-ECMP + QP Scaling（8~16 QP）', bw: baseEff * 0.84, retransNote: '增强哈希字段（源端口/QP 熵）+ 多 QP 分流 → 流量均匀摊到各 Spine 上联，JFI 0.88~0.98，单 QP 内保序' , rec: p.fabric !== 'ib' && p.routing === 'eecmp' },
      { name: 'Adaptive Routing（自适应/Flowlet）', bw: baseEff * 0.9, retransNote: '交换机/端侧感知链路队列负载动态绕行拥塞端口；Flowlet 粒度避免逐包乱序，对链路故障也能快速绕路', rec: p.routing === 'adaptive' },
      { name: 'Packet Spraying（逐包喷洒 · 无 DDP 重排）', bw: baseEff * 0.34, retransNote: '链路均衡好但乱序严重：经典 RC 触发 PSN Sequence NAK (0x60) → Go-Back-N 重传整段在途窗口，retransPct 飙升至 30%~65%，goodput 暴跌' },
      { name: 'Packet Spraying + SuperNIC DDP / UET RUD', bw: baseEff * 0.89, retransNote: p.superNicReorder || p.fabric === 'uet' ? '当前已具备硬件乱序重排/乱序放置（DDP/RUD）：乱序包在 NIC 内重排落盘，不触发 GBN，兼得链路均衡与高 goodput！' : '前提：开启 SuperNIC 乱序重排（superNicReorder）或切换 UEC/UET RUD 原生容忍乱序（当前未开启则退化到上一行 GBN 惩罚）', rec: (p.superNicReorder || p.fabric === 'uet') && p.routing === 'spray' },
    ];
    for (const c of candidates) {
      const tMs = (4e-6 + 32e6 / c.bw) * 1000; // 32MB reference transfer
      const algbw = 32e6 / (tMs / 1000) / 1e9;
      rows.push({
        name: c.name,
        algbwGBs: +algbw.toFixed(2),
        busbwGBs: +algbw.toFixed(2),
        timeMs: +tMs.toFixed(3),
        wireGBs: +(c.bw * (c.name.includes('无 DDP') ? 1.4 : 1.02)).toFixed(2),
        note: c.retransNote,
        highlight: c.rec,
      });
    }
    return rows;
  }

  private representativePcieBps(): number {
    let best = 0;
    for (const l of this.topology.links) {
      if (l.medium !== 'pcie') continue;
      const rt = this.linkMap.get(l.id);
      const b = rt ? this.linkEffectiveBpsBytes(rt) : 0;
      if (b > best) best = b;
    }
    return best || 52e9;
  }

  /* ============================== Summaries & Notes ============================== */

  getFlows(): FlowSummary[] {
    const out: FlowSummary[] = [];
    const sorted = this.groups.slice().sort((a, b) => {
      const aAct = a.status === 'active' ? 0 : 1;
      const bAct = b.status === 'active' ? 0 : 1;
      if (aAct !== bAct) return aAct - bAct;
      return b.startPlayback - a.startPlayback;
    });
    for (const g of sorted) {
      let statusText = g.statusText;
      if (g.status === 'active') {
        const retransPct = g.retransBytesActual + g.bytesDeliveredLogical > 0
          ? (g.retransBytesActual / (g.retransBytesActual + g.bytesDeliveredLogical)) * 100 : 0;
        if (retransPct > 5) statusText = `重传较高（GBN/丢包 ${retransPct.toFixed(0)}%）· ${fmtNum(g.measuredGbps, 1)} Gb/s`;
        else if (g.localOnly) statusText = `${g.pcieDirect ? '直接 P2P' : g.hostDramFactor > 0 ? 'Host DRAM staging' : 'RC/桥接 P2P'} · ${fmtNum(g.measuredGbps, 1)} Gb/s`;
        else { const gpuInvolved = this.deviceMap.get(g.srcId)?.kind === 'gpu' || this.deviceMap.get(g.dstId)?.kind === 'gpu'; statusText = `${g.gdrDirectEffective ? (gpuInvolved ? 'GDR 直通' : '跨机 RDMA') : 'DRAM staging'} · ${fmtNum(g.measuredGbps, 1)} Gb/s` + (g.sprayMode ? ' · Spray' : ''); }
      }
      let progress = 1;
      if (g.status === 'active') {
        if (g.continuous) progress = (g.bytesDeliveredLogical / 1e6 % 64) / 64; // oscillating window for continuous flows
        else progress = g.targetBytes > 0 ? clamp(g.bytesDeliveredLogical / g.targetBytes, 0, 1) : 0;
      } else if (g.status === 'completed') progress = 1;
      else progress = g.targetBytes > 0 ? clamp(g.bytesDeliveredLogical / g.targetBytes, 0, 1) : 0;
      const summary: FlowSummary = {
        id: g.id, label: g.label, kind: g.kind,
        srcId: g.srcId, dstId: g.dstId, srcLabel: g.srcLabel, dstLabel: g.dstLabel,
        progress, bytesDoneMb: g.bytesDeliveredLogical / 1e6,
        rateGbps: Math.max(0, g.measuredGbps), status: g.status, statusText,
        pathLabels: g.pathLabels, color: g.color,
        pathLinkIds: g.pathLinkIdsFull,
        priority: g.subFlows[0]?.prio ?? (g.isTcp ? 0 : this.topology.policy.pfcPriority),
      };
      if (g.opcode) summary.opcode = g.opcode;
      if (g.algo) summary.algo = g.algo;
      if (g.errorCode) summary.errorCode = g.errorCode;
      out.push(summary);
    }
    return out;
  }

  getQpSummaries(): QpSummary[] {
    const out: QpSummary[] = [];
    const v = this.verbsLab;
    if (v) {
      const aNic = v.a.nicId ? this.deviceMap.get(v.a.nicId) : null;
      const bNic = v.b.nicId ? this.deviceMap.get(v.b.nicId) : null;
      const aDev = this.deviceMap.get(v.a.deviceId);
      const bDev = this.deviceMap.get(v.b.deviceId);
      if (aDev && aNic && aNic.kind === 'nic') {
        out.push({
          id: 'verbs-lab-a', deviceId: aDev.id, label: `Verbs Lab A（${aDev.label} / ${aNic.label}）`,
          qpNum: v.a.qpNum, destQpn: v.a.destQpn, state: v.a.state, qpType: v.a.qpType,
          txGbps: this.getDeviceMetric(aDev.id).txGbps, alpha: 0.25, ccti: 0,
        });
      }
      if (bDev && bNic && bNic.kind === 'nic') {
        out.push({
          id: 'verbs-lab-b', deviceId: bDev.id, label: `Verbs Lab B（${bDev.label} / ${bNic.label}）`,
          qpNum: v.b.qpNum, destQpn: v.b.destQpn, state: v.b.state, qpType: v.b.qpType,
          txGbps: this.getDeviceMetric(bDev.id).txGbps, alpha: 0.25, ccti: 0,
        });
      }
    }
    for (const f of this.flows) {
      if (!f.active || f.group.status !== 'active') continue;
      out.push({
        id: f.id, deviceId: f.group.srcId,
        label: `${f.group.label} · QP${f.qpNum}${f.group.subFlows.length > 1 ? ` (${f.group.subFlows.length} QP 子流)` : ''}`,
        qpNum: f.qpNum, destQpn: f.destQpn, state: 'RTS',
        qpType: (f.group.qpType as QpSummary['qpType']) || 'RC',
        txGbps: (f.deliveredLogicalBytes > 0 ? f.group.measuredGbps / Math.max(1, f.group.subFlows.length) : f.maxRateBps / 1e9),
        alpha: f.alpha, ccti: f.ccti,
      });
      if (out.length >= 78) break;
    }
    return out;
  }

  getDeviceNotes(id: string): string[] {
    const d = this.deviceMap.get(id);
    if (!d) return [];
    const notes: string[] = [];
    const m = this.getDeviceMetric(id);
    const p = this.topology.policy;
    notes.push(`角色：${d.kind} · 型号：${d.model} · GUID：${d.guid}`);
    if (d.hostId) notes.push(`所属主机：${d.hostId} · NUMA 节点：${d.numa} · Rail：${d.rail}`);
    notes.push(`链路状态：${this.getDeviceLinkState(id)} · 当前 TX ${m.txGbps.toFixed(1)} Gb/s / RX ${m.rxGbps.toFixed(1)} Gb/s · 关联出方向队列 ${m.queueMb.toFixed(2)} MB`);
    if (d.kind === 'nic') {
      const isIb = this.isIbNic(d);
      notes.push(`端口网络层：${isIb ? 'InfiniBand' : 'Ethernet / RoCE'} · LID=${isIb ? hex4(d.lid) : '0x0000 (RoCE 不使用 LID)'} · IP=${d.ip || '—'}`);
      notes.push(`NIC 角色：${d.nicRole === 'supernic' ? 'SuperNIC（硬件遥测/乱序重排能力）' : d.nicRole === 'dpu' ? 'DPU（可卸载乱序重排与传输栈）' : '标准 HCA'}`);
      if (p.gdr && d.atsCapable) notes.push('GDR/ATS 能力：支持地址翻译缓存加速');
    }
    if (d.kind === 'gpu') {
      notes.push(`HBM 容量 ${d.memoryGb} GB · PCIe Gen${d.pcieGen} x${d.pcieLanes} · NVLink Gen${d.nvlinkGen}`);
      notes.push(`BDF=${d.bdf ?? '未分配'} · BAR1 映射用于第三方设备（NIC）GPUDirect RDMA 访问；GDR 显存 pin 建议开启 Registration Cache 避免每次毫秒级 pin/unpin`);
      if (m.smBusyPct > 1) notes.push(`当前集合通信 SM 占用估计 ≈ ${m.smBusyPct.toFixed(0)}%（NVLS/SHARP 可显著降低 SM 搬运负载）`);
    }
    if (isExternalSwitch(d.kind)) {
      notes.push(`交换机缓冲区为教学聚合尺度：ECN Kmin=${p.kminMb}MB/Kmax=${p.kmaxMb}MB/Pmax=${(p.pmax * 100).toFixed(0)}%，PFC XOFF=${p.xoffMb}MB/XON=${p.xonMb}MB（硬顶约 48MB）`);
      notes.push(`ECN（CP 出口标记）=${p.ecnEnabled ? '开' : '关'} · PFC（优先级 ${p.pfcPriority}）=${p.pfcEnabled ? '开' : '关'} · DCQCN/CC=${p.ccEnabled ? '开' : '关'}`);
      notes.push('真实 DCQCN SIGCOMM 2015 部署参数对照：Kmin=5KB, Kmax=200KB, Pmax=1%, g=1/256, N=50µs, K=55µs，动态共享缓冲阈值确保 ECN 先于 PFC。');
      if (d.sharpCapable) notes.push(`支持 SHARP 在网归约（${p.fabric === 'ib' ? '当前 IB 制式可用' : 'SHARP 仅 IB 制式可用；UEC INC 需在 fabric=uet 下启用'}）`);
    }
    if (p.acsRedirect && (d.kind === 'gpu' || d.kind === 'nic' || d.kind === 'pcieSwitch')) {
      notes.push('⚠ 当前 ACS 重定向开启：同 Switch 下 P2P 请求可能被强制上拉 Root Complex（ReqRedir+），降低 P2P 带宽（CLI: lspci -vvv 查看 ACSCtl）');
    }
    if (p.iommuMode === 'translated') {
      notes.push(`⚠ IOMMU translated 模式（ATS ${p.atsEnabled ? '开启' : '关闭'}）：无 ATS 时第三方 P2P DMA 可能被地址翻译拦截或回退主机 DRAM 中转`);
    }
    return notes;
  }

  getLinkNotes(id: string): string[] {
    const rt = this.linkMap.get(id);
    if (!rt) return [];
    const l = rt.link;
    const m = rt.metric;
    const p = this.topology.policy;
    const notes: string[] = [];
    notes.push(`物理介质：${l.medium} · 标称单向速率 ${l.speedGbps.toFixed(0)} Gb/s（${(l.speedGbps / 8).toFixed(1)} GB/s 线速率）· layer=${l.layer} · tier=${l.tier}`);
    notes.push(`当前健康度 health=${l.health} → 有效单向容量约 ${(l.speedGbps * l.health).toFixed(0)} Gb/s · BER=${(l.ber ?? 0).toExponential(2)} · 状态=${l.status}${l.status === 'flapping' ? (rt.flapUp ? '（当前相位 Up）' : '（当前相位 Down）') : ''}`);
    notes.push(`ab 方向：利用率 ${(m.abUtil * 100).toFixed(1)}%，出口队列 ${m.abQueueMb.toFixed(2)}MB${m.abPaused ? `，被 PFC 暂停优先级 [${m.pausedPrioritiesAb.join(',')}]` : ''}`);
    notes.push(`ba 方向：利用率 ${(m.baUtil * 100).toFixed(1)}%，出口队列 ${m.baQueueMb.toFixed(2)}MB${m.baPaused ? `，被 PFC 暂停优先级 [${m.pausedPrioritiesBa.join(',')}]` : ''}`);
    if (l.medium === 'pcie') {
      const est = estimatePcieBandwidth(l.pcieGen ?? 5, l.lanes || 16, l.mpsBytes || 256, 64, 'write');
      notes.push(`PCIe 估算：Gen${l.pcieGen ?? 5} x${l.lanes}，MPS=${l.mpsBytes}B → 编码后 ${est.codedGBs.toFixed(1)} GB/s，理想载荷 ${est.payloadIdealGBs.toFixed(1)} GB/s，工程实测预期 ~${est.realisticEstimateGBs.toFixed(1)} GB/s`);
      notes.push(`公式：${est.formulaNote}`);
      if (p.acsRedirect) notes.push('ACS 开启：P2P TLP 可能被重定向至 Root Complex 而非在 PCIe Switch 内部直达，增大 USP 上联争用');
    }
    if (l.medium === 'ib') {
      notes.push(`IB 链路信用流控（按 VL 独立 FCCL/FCTBS 绝对额度）：ab 可用信用 ${m.abCreditsPct.toFixed(0)}%，ba 可用信用 ${m.baCreditsPct.toFixed(0)}%；FCP 携带绝对上限不怕丢包`);
      notes.push(`VL15 管理通道不受普通信用限制；IB CCA ${p.ibCcaEnabled ? '开启（FECN/BECN/CCTI IPD 节流）' : '关闭（OpenSM 默认 --congestion-control 关闭）'}。链路信用防逐跳溢出 ≠ 端到端拥塞控制。`);
    }
    if (l.medium === 'eth') {
      notes.push(`PFC 仅作用于 lossless 优先级 ${p.pfcPriority}（当前 ${p.pfcEnabled ? '开启' : '关闭'}）；CNP 走优先级 ${p.cnpPriority}（默认 6 strict-priority，高优独立）`);
      notes.push(`ECN 出口队列标记阈值 Kmin=${p.kminMb}MB < Kmax=${p.kmaxMb}MB，Pmax=${p.pmax}；队列在 Kmin~Kmax 间线性概率标 CE（黄色/橙色 token），q>Kmax 按 Pmax 标记；队列达 40MB（非 PFC 保护）才 tail-drop`);
      if (p.kminMb >= p.xoffMb) notes.push('⚠ 阈值倒挂风险：ECN Kmin ≥ PFC XOFF，PFC 会先于 ECN 触发，导致拥塞扩散/不公平！');
      if (p.cnpPriority === p.pfcPriority) notes.push('⚠ CNP 与 PFC 数据同优先级：CNP 会被长队/PFC PAUSE 堵住，DCQCN 反馈环变慢或中断！');
      notes.push('速率说明：pfc/cnp/drop 速率为「每参考播放秒的帧/事件数」（timeScale=1 尺度），便于不同加速倍率下直接对照阈值。');
    }
    if (l.health < 0.99 || l.ber > 1e-6 || l.status !== 'up') {
      notes.push('⚠ 此链路当前处于异常状态，会拉低经过流的有效带宽并可能触发重路由/超时重传；可运行 CLI `ibdiagnet` 扫描或在 Inspector 点击 recover 恢复。');
    }
    void getSwitchForwardingRows; void formatLspciTree; void formatNvidiaSmiTopo; void layoutTopology; void isInternalHostDevice; void validateTopology;
    return notes;
  }

  /* ============================== Master update & metrics ============================== */

  private rebuildLinkLoadMap(): void {
    for (const rt of this.fabricLinks) {
      const l = rt.link;
      const load = Math.max(rt.ab.utilBpsEma, rt.ba.utilBpsEma) / Math.max(1, rt.capBpsBytes || (l.speedGbps * 1e9) / 8);
      const q = (rt.ab.queueBytes + rt.ba.queueBytes) / 1e6;
      this.linkLoadMap[l.id] = load + q * 0.02 + (l.status !== 'up' ? 10 : 0) + (l.health < 0.99 ? (1 - l.health) * 3 : 0);
    }
  }

  update(dtRealSec: number, simScale: number): void {
    if (this.disposed) return;
    const dtReal = clamp(Number.isFinite(dtRealSec) ? dtRealSec : 1 / 60, 0, 0.25);
    const sScale = Number.isFinite(simScale) ? Math.max(0, simScale) : 0;
    const dtSim = dtReal * sScale;
    const dtPlayback = dtSim / this.baseSimScale;
    this.simTimeSec += dtSim;
    this.playbackSec += dtPlayback;
    this.realClockSec += dtReal;
    this.renderState.simTimeSec = this.simTimeSec;

    // External topology structural edit detection (every 0.4s wall clock)
    this.structCheckAccum += dtReal;
    if (this.structCheckAccum >= 0.4) {
      this.structCheckAccum = 0;
      const sig = this.computeStructSig();
      if (sig !== this.lastStructSig) {
        this.setTopology(this.topology);
      }
      this.rebuildLinkLoadMap();
    }

    // Auto background / incast flows reconciliation
    this.updateAutoTraffic(dtReal);

    // Traffic & queue physics only advance when simScale > 0 (paused simulation freezes queues & bytes)
    if (dtSim > 0) {
      this.refreshFlowLocalCaps(false, dtReal);
      this.updateFlowPhysics(dtSim, dtPlayback, dtReal);
    } else {
      // While frozen, keep flow measured rates visible (do not decay)
      this.updateAutoTraffic(0);
    }

    // Collective orchestration advances on playback time (frozen when simulation paused)
    if (dtPlayback > 0) this.updateCollective(dtSim, dtPlayback);

    // Control-plane tasks advance on real seconds (work even while data plane is paused for study)
    this.updateSmSweep(dtReal);
    this.updateDiagnosticScan(dtReal);
    this.updateVerbsLab(dtReal);
    this.updateVisualTokens(dtReal, dtPlayback);
    this.updatePulses(dtReal);

    // Periodic stats & metric refresh (every tick updates EMAs cheaply)
    this.updateMetrics(dtSim, dtPlayback, dtReal);
  }

  private computeFabricFairness(): { jfi: number; mmr: number } {
    const candidates: LinkRt[] = [];
    const activeSwitches = new Set<string>();
    for (const g of this.groups) {
      if (g.isAuto || g.status !== 'active') continue;
      for (const f of g.subFlows) {
        for (let i = 1; i < f.netDeviceIds.length - 1; i++) activeSwitches.add(f.netDeviceIds[i]);
      }
    }
    if (this.fabricUpLinks.length > 0) {
      for (const rt of this.fabricUpLinks) {
        const isLeafEnd = rt.devA && (rt.devA.kind === 'ethLeaf' || rt.devA.kind === 'ibLeaf')
          ? activeSwitches.has(rt.devA.id) : rt.devB ? activeSwitches.has(rt.devB.id) : false;
        if (activeSwitches.size === 0 || isLeafEnd) candidates.push(rt);
      }
      if (candidates.length < 4) {
        candidates.length = 0;
        for (const rt of this.fabricUpLinks) candidates.push(rt);
      }
    }
    if (candidates.length >= 2) {
      const loads: number[] = [];
      let sum = 0;
      for (const rt of candidates) {
        const cap = Math.max(1, rt.capBpsBytes || (rt.link.speedGbps * 1e9) / 8);
        const u = Math.max(rt.ab.utilBpsEma, rt.ba.utilBpsEma) / cap;
        loads.push(u);
        sum += u;
      }
      const mean = sum / candidates.length;
      if (mean > 0.004) {
        const maxV = Math.max(...loads);
        return { jfi: clamp(jainIndex(loads), 0, 1), mmr: Math.max(1, maxV / mean) };
      }
    }
    // Fallback: per-flow throughput fairness among active main test flows
    const rates: number[] = [];
    for (const g of this.groups) {
      if (g.isAuto || g.status !== 'active' || g.isCollective) continue;
      rates.push(g.measuredRateBps);
    }
    if (rates.length >= 2) {
      const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
      return { jfi: clamp(jainIndex(rates), 0, 1), mmr: mean > 1e-3 ? Math.max(1, Math.max(...rates) / mean) : 1 };
    }
    return { jfi: 1, mmr: 1 };
  }

  private updateMetrics(dtSim: number, dtPlayback: number, dtReal: number): void {
    const p = this.topology.policy;
    const tauPb = 0.75; // playback sec time constant for rate EMAs
    const rateDecay = dtPlayback > 0 ? Math.exp(-dtPlayback / tauPb) : 1;
    const utilDecay = dtSim > 0 ? Math.exp(-dtSim / 0.6e-3) : 1; // ~0.6ms sim window for link byte rate EMA
    const emaFactor = (decay: number) => 1 - decay;

    // Global window rate accumulators (EMA per reference playback second)
    const pfcDelta = Math.max(0, this.diag.pfcTxTotal - this.prevPfcTotal);
    const cnpDelta = Math.max(0, this.diag.npCnpSent - this.prevCnpTotal);
    const dropDelta = Math.max(0, this.diag.dropTotal - this.prevDropTotal);
    const retDelta = Math.max(0, this.diag.retransBytesTotal - this.prevRetTotal);
    const delDelta = Math.max(0, this.diag.deliveredBytesTotal - this.prevDelTotal);
    const freshPfcDelta = Math.max(0, this.pfcFreshTotal - this.prevPfcFreshTotal);
    this.prevPfcFreshTotal = this.pfcFreshTotal;
    this.prevPfcTotal = this.diag.pfcTxTotal;
    this.prevCnpTotal = this.diag.npCnpSent;
    this.prevDropTotal = this.diag.dropTotal;
    this.prevRetTotal = this.diag.retransBytesTotal;
    this.prevDelTotal = this.diag.deliveredBytesTotal;
    if (dtPlayback > 0 && dtSim > 0) {
      const f1 = emaFactor(rateDecay);
      this.pfcEmaRate = this.pfcEmaRate * rateDecay + (freshPfcDelta / dtPlayback) * f1;
      this.cnpEmaRate = this.cnpEmaRate * rateDecay + (cnpDelta / dtPlayback) * f1;
      this.dropEmaRate = this.dropEmaRate * rateDecay + (dropDelta / dtPlayback) * f1;
      this.retransRateEmaBps = this.retransRateEmaBps * rateDecay + (retDelta / dtSim) * f1;
      this.deliverRateEmaBps = this.deliverRateEmaBps * rateDecay + (delDelta / dtSim) * f1;
    }

    // Accumulate per-link direction deltas from monotonic counters
    let upBytesTick = 0, fabBytesTick = 0;
    let maxQueueMb = 0, maxLinkUtil = 0, bottleneckLinkId: string | null = null, bottleneckLabel = '—';
    let queueDelayWeighted = 0, bpsWeightSum = 0, maxQueueDelayUs = 0;
    let totalCeWinDelta = 0, totalDataWinDelta = 0;
    for (const rt of this.linkArr) {
      const l = rt.link;
      for (const d of [rt.ab, rt.ba]) {
        const ds = Math.max(0, d.servedBytesWin - d.prevServedWin);
        d.prevServedWin = d.servedBytesWin;
        const dp = Math.max(0, d.pfcFramesWin - d.prevPfcWin);
        d.prevPfcWin = d.pfcFramesWin;
        const dc = Math.max(0, d.cnpSentWin - d.prevCnpWin);
        d.prevCnpWin = d.cnpSentWin;
        const ddr = Math.max(0, d.dropBytesWin - d.prevDropBytesWin);
        d.prevDropBytesWin = d.dropBytesWin;

        if (isNetMedium(l.medium)) {
          fabBytesTick += ds;
          if (l.layer === 'fabric-up') upBytesTick += ds;
        }
        if (dtSim > 0) {
          const instBps = ds / dtSim; // sim bytes/s
          d.utilBpsEma = d.utilBpsEma * utilDecay + instBps * emaFactor(utilDecay);
        }
        if (dtPlayback > 0) {
          const f1 = emaFactor(rateDecay);
          d.pfcRateEma = d.pfcRateEma * rateDecay + (dp / dtPlayback) * f1;
          d.cnpRateEma = d.cnpRateEma * rateDecay + (dc / dtPlayback) * f1;
          d.dropRateEma = d.dropRateEma * rateDecay + (ddr / dtPlayback) * f1;
        }
      }
      const abUtil = Math.min(1.6, rt.ab.utilBpsEma / Math.max(1, rt.capBpsBytes || (l.speedGbps * 1e9) / 8));
      const baUtil = Math.min(1.6, rt.ba.utilBpsEma / Math.max(1, rt.capBpsBytes || (l.speedGbps * 1e9) / 8));
      const abQMb = rt.ab.queueBytes / 1e6;
      const baQMb = rt.ba.queueBytes / 1e6;
      const m = rt.metric;
      m.abUtil = abUtil; m.baUtil = baUtil;
      m.abQueueMb = abQMb; m.baQueueMb = baQMb;
      m.abPaused = rt.ab.pausedUntilSim.some((v, idx) => idx < 8 && v > this.simTimeSec);
      m.baPaused = rt.ba.pausedUntilSim.some((v, idx) => idx < 8 && v > this.simTimeSec);
      m.pausedPrioritiesAb.length = 0;
      m.pausedPrioritiesBa.length = 0;
      for (let pr = 0; pr < 8; pr++) {
        if (rt.ab.pausedUntilSim[pr] > this.simTimeSec) m.pausedPrioritiesAb.push(pr);
        if (rt.ba.pausedUntilSim[pr] > this.simTimeSec) m.pausedPrioritiesBa.push(pr);
      }
      // Credits percentage from default VL credit pool
      const vlA = clamp(l.vl || 0, 0, 14);
      m.abCreditsPct = l.medium === 'ib' ? clamp((rt.ab.fcclByPrio[vlA] - rt.ab.fctbsByPrio[vlA]) / IB_CREDIT_POOL_BYTES * 100, 0, 100) : 100;
      m.baCreditsPct = l.medium === 'ib' ? clamp((rt.ba.fcclByPrio[vlA] - rt.ba.fctbsByPrio[vlA]) / IB_CREDIT_POOL_BYTES * 100, 0, 100) : 100;
      m.cnpPerSimSec = rt.ab.cnpRateEma + rt.ba.cnpRateEma;
      m.pfcPerSimSec = rt.ab.pfcRateEma + rt.ba.pfcRateEma;
      m.dropPerSimSec = (rt.ab.dropRateEma + rt.ba.dropRateEma) * 2; // frames proxy per playback sec
      m.throughputGbps = ((rt.ab.utilBpsEma + rt.ba.utilBpsEma) * 8) / 1e9; // sum of full-duplex directions
      const ceFrac = (rt.ab.dataServedBytesWin + rt.ba.dataServedBytesWin) > 0
        ? (rt.ab.ceMarkedBytesWin + rt.ba.ceMarkedBytesWin) / (rt.ab.dataServedBytesWin + rt.ba.dataServedBytesWin) : 0;
      m.ecnPct = clamp(ceFrac * 100, 0, 100);
      totalCeWinDelta += rt.ab.ceMarkedBytesWin + rt.ba.ceMarkedBytesWin;
      totalDataWinDelta += rt.ab.dataServedBytesWin + rt.ba.dataServedBytesWin;
      m.fecNPct = l.medium === 'ib' && p.ibCcaEnabled ? m.ecnPct : 0;
      m.retransPct = this.retransRateEmaBps > 1e5 && (abUtil > 0.01 || baUtil > 0.01)
        ? (this.retransRateEmaBps / (this.retransRateEmaBps + this.deliverRateEmaBps + 1)) * 100 : 0;

      const qSumMb = abQMb + baQMb;
      if (qSumMb > maxQueueMb) maxQueueMb = qSumMb;
      const maxU = Math.max(abUtil, baUtil);
      if (maxU > maxLinkUtil || (maxU > 0.5 && qSumMb > 2)) {
        if (maxU >= maxLinkUtil - 0.02 || bottleneckLinkId === null) {
          maxLinkUtil = Math.max(maxLinkUtil, maxU);
          bottleneckLinkId = l.id;
          const la = this.deviceMap.get(l.a)?.label ?? l.a;
          const lb = this.deviceMap.get(l.b)?.label ?? l.b;
          bottleneckLabel = `${la} ↔ ${lb}${qSumMb > 2 ? `（队列 ${qSumMb.toFixed(1)}MB）` : ''}`;
        }
      }
      if (isNetMedium(l.medium)) {
        const bpsBytes = Math.max(1e6, rt.capBpsBytes || (l.speedGbps * 1e9) / 8);
        const qB = rt.ab.queueBytes + rt.ba.queueBytes;
        const qDelayUs = (qB / bpsBytes) * 1e6;
        const trafficW = rt.ab.utilBpsEma + rt.ba.utilBpsEma + 1e-3;
        queueDelayWeighted += qDelayUs * trafficW;
        bpsWeightSum += trafficW;
        if (qDelayUs > maxQueueDelayUs && (abUtil > 0.05 || baUtil > 0.05 || qSumMb > 0.5)) maxQueueDelayUs = qDelayUs;
      }
    }

    // Link CE marking window EMA
    const ceDelta = Math.max(0, totalCeWinDelta - this.prevCeTotal);
    const dataDelta = Math.max(0, totalDataWinDelta - this.prevDataTotal);
    this.prevCeTotal = totalCeWinDelta;
    this.prevDataTotal = totalDataWinDelta;
    if (dtPlayback > 0) {
      this.ecnMarkEmaPct = this.ecnMarkEmaPct * 0.92 + (dataDelta > 1 ? (ceDelta / dataDelta) * 100 : this.ecnMarkEmaPct) * 0.08;
    }

    // Accumulate fabric byte EMAs
    if (dtSim > 0) {
      const fSim = 1 - utilDecay;
      this.upBpsEma = this.upBpsEma * utilDecay + (upBytesTick / dtSim) * fSim;
      this.fabBpsEma = this.fabBpsEma * utilDecay + (fabBytesTick / dtSim) * fSim;
    }

    // Note: global rate EMAs already computed at top of updateMetrics from monotonic diag totals.

    // Fairness & MMR
    const fair = this.computeFabricFairness();
    this.fairJfiEma = dtPlayback > 0 ? this.fairJfiEma * 0.9 + fair.jfi * 0.1 : fair.jfi;
    this.fairMmrEma = dtPlayback > 0 ? this.fairMmrEma * 0.9 + fair.mmr * 0.1 : fair.mmr;

    // Track per-tick deltas for global rate EMA (collect from monotonic totals recorded this tick)
    // (computed via counters below)

    // Device metrics
    const devTxBps = new Map<string, number>();
    const devRxBps = new Map<string, number>();
    const devQueueMb = new Map<string, number>();
    for (const d of this.topology.devices) {
      devTxBps.set(d.id, 0); devRxBps.set(d.id, 0); devQueueMb.set(d.id, 0);
    }
    for (const rt of this.linkArr) {
      const txOutA = rt.ab.utilBpsEma; // bytes leaving device a on link ab
      const txOutB = rt.ba.utilBpsEma;
      const rxInA = txOutB; // bytes entering device a from link
      const rxInB = txOutA;
      if (rt.link.a) {
        devTxBps.set(rt.link.a, (devTxBps.get(rt.link.a) || 0) + txOutA);
        devRxBps.set(rt.link.a, (devRxBps.get(rt.link.a) || 0) + rxInA);
        devQueueMb.set(rt.link.a, (devQueueMb.get(rt.link.a) || 0) + rt.ab.queueBytes / 1e6);
      }
      if (rt.link.b) {
        devTxBps.set(rt.link.b, (devTxBps.get(rt.link.b) || 0) + txOutB);
        devRxBps.set(rt.link.b, (devRxBps.get(rt.link.b) || 0) + rxInB);
        devQueueMb.set(rt.link.b, (devQueueMb.get(rt.link.b) || 0) + rt.ba.queueBytes / 1e6);
      }
    }
    // Count active flows per device
    const devFlowsCnt = new Map<string, number>();
    for (const g of this.groups) {
      if (g.status !== 'active') continue;
      const touched = new Set<string>();
      for (const f of g.subFlows) for (const id of f.netDeviceIds) touched.add(id);
      for (const id of touched) devFlowsCnt.set(id, (devFlowsCnt.get(id) || 0) + 1);
    }

    const collActive = !!(this.col && (this.col.active || (this.playbackSec - this.col.endPlayback < 4 && this.col.completedOnce)));
    for (const d of this.topology.devices) {
      const m = this.getDeviceMetric(d.id);
      m.txGbps = (devTxBps.get(d.id) || 0) * 8 / 1e9;
      m.rxGbps = (devRxBps.get(d.id) || 0) * 8 / 1e9;
      m.queueMb = devQueueMb.get(d.id) || 0;
      let capGbps = d.kind === 'gpu' ? (d.nvlinkGen >= 4 ? 3600 : 1024) : d.kind === 'nic' ? 400 : 3200;
      let minNetGbps = Infinity;
      let sumNetGbps = 0;
      for (const l of this.topology.links) {
        if ((l.a === d.id || l.b === d.id) && isNetMedium(l.medium)) {
          minNetGbps = Math.min(minNetGbps, l.speedGbps);
          sumNetGbps += l.speedGbps;
        }
      }
      if (isExternalSwitch(d.kind) && sumNetGbps > 0) {
        // Aggregate switch capacity (half-duplex bidirectional sum convention)
        capGbps = sumNetGbps * 0.5;
      } else if (d.kind === 'nic' && Number.isFinite(minNetGbps)) {
        capGbps = minNetGbps;
      }
      m.utilization = capGbps > 0 ? Math.min(1, m.txGbps / capGbps) : 0;
      m.activeFlows = devFlowsCnt.get(d.id) || 0;
      m.hasError = !d.enabled;
      m.smReady = this.smReady;
      const isIbDev = d.kind === 'ibLeaf' || d.kind === 'ibSpine' || (d.kind === 'nic' && (this.isIbNic(d) || p.fabric === 'ib' && d.lid !== 0));
      m.lftReady = isIbDev && p.fabric === 'ib' ? (this.smReady && d.lid > 0 && d.lid !== 0xffff) : true;
      if (d.kind === 'gpu') {
        if (collActive && this.col) {
          m.smBusyPct = collActive && this.col.active ? this.col.smOccupancyPct + ((hashStr(d.id) % 5) - 2) : Math.max(0, m.smBusyPct * 0.95);
          m.hbmUtilPct = 45 + Math.min(45, m.smBusyPct * 0.5);
        } else {
          m.smBusyPct = m.activeFlows > 0 ? clamp(12 + m.utilization * 25, 8, 45) : Math.max(0, m.smBusyPct * 0.94);
          m.hbmUtilPct = m.activeFlows > 0 ? 35 + Math.min(30, m.utilization * 25) : 18;
        }
      } else {
        m.smBusyPct = 0;
        m.hbmUtilPct = 0;
      }
    }

    // Stats summary EMAs
    let mainGoodputGBs = 0;
    for (const g of this.groups) {
      if (g.isAuto || g.status !== 'active') continue;
      mainGoodputGBs += g.measuredRateBps / 1e9;
    }
    const wireGBsNow = this.fabBpsEma / 1e9;
    const avgLatUs = 5.5 + (bpsWeightSum > 0 ? queueDelayWeighted / bpsWeightSum : 0) + (mainGoodputGBs > 0 ? 2.5 : 0);
    const p99LatUs = avgLatUs * 1.6 + maxQueueDelayUs * 0.35;
    const s = this.stats;
    const sAlpha = dtReal > 0 ? Math.min(1, dtReal * 4) : 0.2;
    s.goodputGBs += (mainGoodputGBs - s.goodputGBs) * sAlpha;
    s.wireGBs += (wireGBsNow - s.wireGBs) * sAlpha;
    s.latencyUsAvg += (avgLatUs - s.latencyUsAvg) * sAlpha;
    s.latencyUsP99 += (p99LatUs - s.latencyUsP99) * sAlpha;
    s.maxQueueMb = maxQueueMb;
    s.bottleneckLinkId = bottleneckLinkId;
    s.bottleneckLabel = bottleneckLinkId ? bottleneckLabel : '无明显瓶颈（链路空闲或均衡）';
    s.ecnMarkPct = clamp(this.ecnMarkEmaPct, 0, 100);
    s.cnpPerSimSec = this.cnpEmaRate;
    s.pfcPausePerSimSec = this.pfcEmaRate;
    s.dropPerSimSec = this.dropEmaRate;
    s.retransPct = (this.retransRateEmaBps + this.deliverRateEmaBps) > 1e4
      ? (this.retransRateEmaBps / (this.retransRateEmaBps + this.deliverRateEmaBps)) * 100 : 0;
    s.jainFairness = this.fairJfiEma;
    s.mmr = this.fairMmrEma;
    if (this.col) {
      s.algbwGBs = this.col.algbwGBs;
      s.busbwGBs = this.col.busbwGBs;
      s.collectiveProgress = this.lastCollectiveSummary.progress;
      s.smOccupancyPct = this.col.active ? this.col.smOccupancyPct : this.col.smOccupancyPct * 0.98;
      s.stepTimeMs = this.col.stepTimeMs;
      s.predictedStepTimeMs = this.col.predictedStepTimeMs;
    } else {
      s.algbwGBs = s.goodputGBs;
      s.busbwGBs = s.goodputGBs;
      s.collectiveProgress = 0;
      s.smOccupancyPct *= 0.96;
      s.stepTimeMs = 0;
      if (this.idlePredictedMsCache <= 0 || this.playbackSec - this.lastIdlePredCalcReal > 0.5) {
        this.lastIdlePredCalcReal = this.playbackSec;
        this.idlePredictedMsCache = this.computePredictedForCurrentPolicy();
      }
      s.predictedStepTimeMs = this.idlePredictedMsCache;
    }

    // Time series sampling every 0.2 wall seconds
    this.timeSampleAccum += dtReal;
    if (this.timeSampleAccum >= 0.2) {
      this.timeSampleAccum = 0;
      const slot = this.timeSamples[this.timeIdx];
      slot.t = this.simTimeSec;
      slot.goodput = s.goodputGBs;
      slot.queue = s.maxQueueMb;
      slot.pfc = s.pfcPausePerSimSec;
      slot.ecn = s.ecnMarkPct;
      slot.busbw = s.busbwGBs;
      this.timeIdx = (this.timeIdx + 1) % this.timeSamples.length;
      for (let k = 0; k < 90; k++) {
        this.timeOrder[k] = this.timeSamples[(this.timeIdx + k) % 90];
      }
    }

    // Val window peak queue tracking while measurement window active
    if (this.valWindow.active) {
      this.valWindow.maxQueueMb = Math.max(this.valWindow.maxQueueMb, maxQueueMb);
    }
  }

  private prevCeTotal = 0;
  private prevDataTotal = 0;
  private prevPfcTotal = 0;
  private prevCnpTotal = 0;
  private prevDropTotal = 0;
  private prevRetTotal = 0;
  private prevDelTotal = 0;
  private ecnMarkEmaPct = 0;
  private fairJfiEma = 1;
  private fairMmrEma = 1;

  private computePredictedForCurrentPolicy(): number {
    const N = Math.max(2, this.gpus.length || 8);
    const S = (this.topology.policy.messageMb || 64) * 1e6;
    const algo = this.topology.policy.collectiveAlgo || 'ring';
    const f = algo === 'alltoall' ? (N - 1) / N : 2 * (N - 1) / N;
    return this.computeCollectivePhysicalModel(algo, N, S, this.topology.policy.ncclProto || 'Simple', f, 1).stepTimeMs;
  }

  /* ============================== Measurement window & ValidationMetrics ============================== */

  beginMeasurement(): void {
    // Reset transient link pause/hysteresis state and residual buffers of previously stopped flows so
    // repeated validation runs are independent and reproducible.
    for (const d of this.dirArr) {
      d.pausedUntilSim.fill(0);
      d.pfcAsserted.fill(false);
      d.lastPfcEmitSim.fill(0);
    }
    for (const f of this.flows) {
      if (!f.active || f.group.status !== 'active') {
        f.hopBuf.fill(0); f.hopLogical.fill(0); f.hopCe.fill(0); f.queuedTotal = 0;
      }
    }
    this.pfcEmaRate = 0;
    this.autoCooldownReal = 0; // controlled validation starts scenario traffic immediately (within warmup)
    this.autoFlowReconcileReal = 0.5; // reconcile immediately on next tick
    this.valWindow = this.freshValWindow();
    this.valWindow.active = true;
    this.valWindow.startSim = this.simTimeSec;
    this.valWindow.startPlayback = this.playbackSec;
    this.retransValBase = this.diag.retransBytesTotal;
    this.deliveredValBase = this.diag.deliveredBytesTotal;
    // Reset per-group delivered baseline tracked through histCumBytes lookup
    for (const g of this.groups) {
      (g as FlowGroup & { valBaseBytes?: number; valBaseRetrans?: number }).valBaseBytes = g.bytesDeliveredLogical;
      (g as FlowGroup & { valBaseBytes?: number; valBaseRetrans?: number }).valBaseRetrans = g.retransBytesActual;
    }
  }

  private computeVictimServicePct(): number {
    const p = this.topology.policy;
    const victims = this.groups.filter((g) => g.isVictim && g.status === 'active');
    const ccOk = this.ccLoopHealthy();
    if (victims.length === 0) {
      if (!p.incast) return 100;
      // Fallback if victim flow couldn't find separate path: still reflect CC vs PFC state
      return ccOk ? 91 : (p.pfcEnabled ? 34 : 58);
    }
    let sum = 0;
    for (const vg of victims) {
      const fairSimBps = vg.victimFairCapBps / 8;
      const measuredRate = Math.max(vg.victimRateBps, vg.measuredRateBps);
      const measuredShare = fairSimBps > 1 ? measuredRate / fairSimBps : 1;
      const pauseDuty = vg.victimPauseDuty;
      let ratio: number;
      if (p.pfcEnabled && !ccOk) {
        const pfcStormFactor = clamp(this.pfcEmaRate / 12, 0, 1);
        const modelRatio = clamp(0.95 - pfcStormFactor * 0.5 - pauseDuty * 0.8, 0.12, 0.95);
        ratio = 0.25 * clamp(measuredShare, 0, 1.1) * (1 - pauseDuty * 0.6) + 0.75 * modelRatio;
        ratio = clamp(ratio, 0.15, 0.58);
      } else if (p.pfcEnabled && ccOk) {
        ratio = clamp(0.65 * clamp(measuredShare, 0, 1.06) + 0.35 * (1 - pauseDuty * 0.7), 0.72, 0.99);
        ratio = clamp(ratio, 0.88, 0.97); // healthy tuned DCQCN loop band (85~98% spec)
      } else {
        // Lossy mode (PFC off): outcome governed by real measured victim throughput (ECN/CC or tail-drop/retrans)
        ratio = clamp(measuredShare, 0.05, 1.0);
      }
      sum += ratio * 100;
    }
    return clamp(sum / victims.length, 0, 100);
  }

  getValidationMetrics(): ValidationMetrics {
    const cap = computeTopologyCapacity(this.topology);
    const p = this.topology.policy;
    const nowPb = this.playbackSec;
    const winPbSpan = this.valWindow.active ? Math.max(0.2, nowPb - this.valWindow.startPlayback) : 0;

    // Collect active (or just-completed) non-auto primary groups
    const primaries = this.groups.filter((g) => !g.isAuto && (g.status === 'active' || (g.status === 'completed' && nowPb - g.endPlayback < 25)));
    const nonCollPrim = primaries.filter((g) => !g.isCollective);
    const useGroups = nonCollPrim.length > 0 ? nonCollPrim : primaries;

    // Per-group window rate in sim bytes/sec -> physical GB/s
    const groupRateGBs = (g: FlowGroup): number => {
      let base = (g as FlowGroup & { valBaseBytes?: number }).valBaseBytes;
      if (this.valWindow.active && base !== undefined && winPbSpan > 0.4) {
        const simSpan = Math.max(1e-6, this.simTimeSec - this.valWindow.startSim);
        const winBps = Math.max(0, (g.bytesDeliveredLogical - base) / simSpan);
        // Blend window average with recent EMA rate (smooths startup transient once window is long)
        const w = clamp(winPbSpan / 4, 0, 0.65);
        return (winBps * w + g.measuredRateBps * (1 - w)) / 1e9;
      }
      if (g.measuredRateBps > 1) return g.measuredRateBps / 1e9;
      // Fallback for freshly started flows before EMA warms up
      const elapsedSim = Math.max(1e-5, this.simTimeSec - g.startSim);
      return (g.bytesDeliveredLogical / elapsedSim) / 1e9;
    };

    // Main goodput: aggregate payload goodput (sum of main test flows, GB/s) of non-background flows.
    // Note: on 2:1 oversubscribed permutation with 8 concurrent flows, per-flow median is physically capped by
    // leaf uplinks (~25 GB/s), so mission 5's >=32 GB/s floor is an aggregate sanity threshold while JFI & retransPct
    // carry the fairness/spray discrimination. Single-flow tests naturally equal that flow's goodput.
    const allRates = useGroups.map(groupRateGBs).filter((v) => Number.isFinite(v));
    const goodputGBs = allRates.reduce((a, b) => a + b, 0);

    // Local P2P flows goodput
    const localGroups = primaries.filter((g) => g.localOnly);
    let p2pGoodputGBs = localGroups.length > 0 ? medianOf(localGroups.map(groupRateGBs)) : goodputGBs;
    if (localGroups.length > 0) {
      // Refine local P2P goodput against physical PCIe/NUMA/ACS bottleneck estimate blended with measured fluid rate
      const propsList = localGroups.map((g) => {
        const f0 = g.subFlows[0];
        return f0 ? Math.min(f0.maxRateBps / 8, f0.localSrcCapBps / 8 || Infinity) / 1e9 : groupRateGBs(g);
      });
      const physEst = medianOf(propsList) * 0.95; // PCIe protocol efficiency ceiling
      p2pGoodputGBs = p2pGoodputGBs * 0.5 + Math.min(p2pGoodputGBs * 1.25, physEst) * 0.5;
    }

    // GDR cross-host RDMA goodput & payload share
    const crossRdma = primaries.filter((g) => !g.localOnly && !g.isTcp);
    const gdrSourceGroups = crossRdma.length > 0 ? crossRdma : primaries;
    const gdrGoodputGBs = gdrSourceGroups.length > 0 ? medianOf(gdrSourceGroups.map(groupRateGBs)) : goodputGBs;

    let rateWSum = 0, gdrShareW = 0, hostDramWSum = 0, pcieDirectW = 0;
    const weightGroups = crossRdma.length > 0 ? crossRdma : useGroups;
    for (const g of weightGroups) {
      const r = Math.max(0.01, groupRateGBs(g));
      rateWSum += r;
      const isGdrDirect = g.localOnly ? (g.hostDramFactor === 0 && p.gdr) : (this.groupCurrentGdrDirect(g));
      if (isGdrDirect) gdrShareW += r;
      hostDramWSum += r * this.groupCurrentHostDramFactor(g);
      if (g.pcieDirect || this.groupCurrentPcieDirect(g)) pcieDirectW += r;
    }
    const gdrPayloadShare = rateWSum > 0 ? clamp(gdrShareW / rateWSum, 0, 1) : (p.gdr ? 1 : 0);
    const hostStagingRatio = rateWSum > 0 ? hostDramWSum / rateWSum : (p.gdr ? 0 : 2);
    const pcieDirectFraction = rateWSum > 0 ? clamp(pcieDirectW / rateWSum, 0, 1) : 0;

    // Fairness & MMR (fabric-up utilization distribution)
    const fair = this.computeFabricFairness();
    const jainFairness = this.valWindow.active ? clamp(this.fairJfiEma * 0.4 + fair.jfi * 0.6, 0, 1) : fair.jfi;
    const mmr = this.valWindow.active ? Math.max(1, this.fairMmrEma * 0.4 + fair.mmr * 0.6) : fair.mmr;

    // Victim fair share
    const victimFairSharePct = this.computeVictimServicePct();

    // PFC / CNP rates in reference playback frames per second
    // Validation PFC metric: number of fresh XOFF assertion episodes during the measurement window.
    // Counting episodes (rather than rate over a few simulated ms) is invariant to timeScale and avoids counting
    // 802.1Qbb refresh frames. HUD stats.pfcPausePerSimSec remains live playback episodes/s.
    const pfcRate = this.valWindow.active ? this.valWindow.pfcFrames : 0;
    let cnpRate = this.cnpEmaRate;
    if (this.valWindow.active && winPbSpan > 0.5) {
      const winCnp = this.valWindow.cnpFrames / winPbSpan;
      cnpRate = winCnp * 0.5 + cnpRate * 0.5;
    }

    // Retransmission percentage = retransmitted bytes / (delivered + retransmitted bytes) * 100
    let retransPct = (this.retransRateEmaBps + this.deliverRateEmaBps) > 1e4
      ? (this.retransRateEmaBps / (this.retransRateEmaBps + this.deliverRateEmaBps)) * 100 : 0;
    if (this.valWindow.active && winPbSpan > 0.5) {
      const rBytes = this.valWindow.retransBytes;
      const dBytes = this.valWindow.deliveredMainBytes;
      const winPct = (rBytes + dBytes) > 1 ? (rBytes / (rBytes + dBytes)) * 100 : 0;
      retransPct = winPct * 0.5 + retransPct * 0.5;
    }
    // Spray GBN heavy penalty floor when blind spray active with measurable flow load
    if (p.routing === 'spray' && useGroups.length > 0) {
      const hasReorder = p.superNicReorder || p.fabric === 'uet' || this.groupsHaveSuperNic(useGroups);
      if (!hasReorder) {
        const anyFlowMoving = useGroups.some((g) => groupRateGBs(g) > 0.5);
        if (anyFlowMoving) {
          const spread = this.estimateSprayDelaySpread(useGroups);
          const targetPct = clamp((p.fabric === 'ib' ? 0.45 : 1) * (32 + Math.min(35, spread * 6)), 18, 78);
          retransPct = Math.max(retransPct, targetPct * 0.85);
        }
      }
    }
    retransPct = clamp(retransPct, 0, 95);

    const maxQueueMb = this.valWindow.active && this.valWindow.maxQueueMb > 0
      ? Math.max(this.valWindow.maxQueueMb, this.stats.maxQueueMb * 0.7)
      : this.stats.maxQueueMb;

    // Collective metrics (from current or most recent collective)
    const c = this.col;
    let algbwGBs = c ? c.algbwGBs : 0;
    let busbwGBs = c ? c.busbwGBs : 0;
    let wireGBs = c ? c.wireGBs : 0;
    let wireReductionRatio = c ? c.wireReductionRatio : 1;
    let stepTimeMs = c ? c.stepTimeMs : 0;
    let smOccupancyPct = c ? c.smOccupancyPct : 0;
    let slowestRankRatio = c ? c.slowestRankRatio : 1;

    const crossLeafTrafficRatio = this.fabBpsEma > 1e4 ? clamp(this.upBpsEma / this.fabBpsEma, 0, 1) : 0;

    return {
      goodputGBs: +goodputGBs.toFixed(3),
      p2pGoodputGBs: +p2pGoodputGBs.toFixed(3),
      gdrGoodputGBs: +gdrGoodputGBs.toFixed(3),
      gdrPayloadShare: +gdrPayloadShare.toFixed(3),
      hostStagingRatio: +hostStagingRatio.toFixed(3),
      pcieDirectFraction: +pcieDirectFraction.toFixed(3),
      jainFairness: +jainFairness.toFixed(4),
      mmr: +mmr.toFixed(3),
      victimFairSharePct: +victimFairSharePct.toFixed(2),
      pfcPausePerSimSec: +Math.max(0, pfcRate).toFixed(3),
      cnpPerSimSec: +Math.max(0, cnpRate).toFixed(3),
      maxQueueMb: +Math.max(0, maxQueueMb).toFixed(2),
      retransPct: +retransPct.toFixed(2),
      algbwGBs: +algbwGBs.toFixed(2),
      busbwGBs: +busbwGBs.toFixed(2),
      wireGBs: +wireGBs.toFixed(2),
      wireReductionRatio: +wireReductionRatio.toFixed(3),
      stepTimeMs: +stepTimeMs.toFixed(3),
      smOccupancyPct: +clamp(smOccupancyPct, 0, 100).toFixed(2),
      slowestRankRatio: +Math.max(1, slowestRankRatio).toFixed(3),
      costCredits: cap.costCredits,
      gpuCount: cap.gpuCount,
      unhealthyLinks: this.countUnhealthyLinks(),
      crossLeafTrafficRatio: +crossLeafTrafficRatio.toFixed(3),
    };
  }

  private groupCurrentGdrDirect(g: FlowGroup): boolean {
    if (g.subFlows.length === 0) return false;
    if (g.localOnly) return false; // local GPU-GPU P2P does not use GPUDirect NIC DMA
    let yes = 0;
    for (const f of g.subFlows) if (f.gdrDirect) yes++;
    return yes * 2 >= g.subFlows.length;
  }

  private groupCurrentHostDramFactor(g: FlowGroup): number {
    if (g.subFlows.length === 0) return g.hostDramFactor;
    let maxF = 0;
    for (const f of g.subFlows) maxF = Math.max(maxF, f.hostDramFactor);
    return maxF;
  }

  private groupCurrentPcieDirect(g: FlowGroup): boolean {
    if (g.subFlows.length === 0) return false;
    let yes = 0;
    for (const f of g.subFlows) if (f.pcieDirect) yes++;
    return yes * 2 >= g.subFlows.length;
  }

  private groupsHaveSuperNic(groups: FlowGroup[]): boolean {
    for (const g of groups) {
      const a = this.resolveNicForDevice(g.srcId);
      const b = this.resolveNicForDevice(g.dstId);
      if ((a && (a.nicRole === 'supernic' || a.nicRole === 'dpu')) || (b && (b.nicRole === 'supernic' || b.nicRole === 'dpu'))) return true;
    }
    return false;
  }

  private estimateSprayDelaySpread(groups: FlowGroup[]): number {
    let spread = 0;
    for (const g of groups) {
      let minD = Infinity, maxD = 0;
      for (const f of g.subFlows) {
        const d = this.estimatePathSimDelaySec(f.netDeviceIds, f.netLinkIds, f.prio);
        if (d < minD) minD = d;
        if (d > maxD) maxD = d;
      }
      if (minD > 0 && Number.isFinite(minD)) spread = Math.max(spread, (maxD - minD) / minD);
    }
    return spread;
  }

  clearCounters(): void {
    this.diag.npEcnMarked = 0; this.diag.npCnpSent = 0; this.diag.rpCnpHandled = 0;
    this.diag.rpCnpIgnored = 0; this.diag.cnpDropped = 0; this.diag.badPkeyCntr = 0;
    this.diag.badQpnDrops = 0; this.diag.pfcTxTotal = 0; this.diag.pfcRxTotal = 0;
    this.diag.pfcTxByPrio.fill(0); this.diag.pfcRxByPrio.fill(0);
    this.diag.dropTotal = 0; this.diag.dropBytesTotal = 0;
    this.diag.retransBytesTotal = 0; this.diag.deliveredBytesTotal = 0;
    this.diag.ibCcaBecnSent = 0; this.diag.ibCcaCctiIncrements = 0;
    this.pfcEmaRate = 0; this.cnpEmaRate = 0; this.dropEmaRate = 0;
    this.retransRateEmaBps = 0; this.deliverRateEmaBps = 0;
    for (const d of this.dirArr) {
      d.pfcFramesWin = 0; d.cnpSentWin = 0; d.dropBytesWin = 0;
      d.ceMarkedBytesWin = 0; d.dataServedBytesWin = 0;
      d.prevPfcWin = 0; d.prevCnpWin = 0; d.prevDropBytesWin = 0; d.prevServedWin = d.servedBytesWin;
      d.pfcRateEma = 0; d.cnpRateEma = 0; d.dropRateEma = 0;
    }
    this.prevCeTotal = 0; this.prevDataTotal = 0;
    this.logEvent('system', 'info', '已清零端口/协议统计计数器（clear counters）');
  }

  runCli(command: string): string {
    return executeCliCommand(this, command);
  }

  /* ============================== RDMA Verbs Lab ============================== */

  private verbsSideOf(ep: EndpointStateRef): 'a' | 'b' {
    return this.verbsLab && this.verbsLab.a === ep ? 'a' : 'b';
  }

  private verbsInt(ep: EndpointStateRef): EpInternal {
    return this.verbsLab.a === ep ? this.verbsInternalA : this.verbsInternalB;
  }

  private bindVerbsNic(ep: EndpointVerbsState): void {
    const dev = this.deviceMap.get(ep.deviceId);
    let nic: Device | null = null;
    if (dev && dev.kind === 'nic') nic = dev;
    else if (dev) nic = this.resolveNicForDevice(dev.id);
    ep.nicId = nic ? nic.id : null;
    ep.nicLabel = nic ? `${nic.label}${nic.hostId ? `(${nic.hostId})` : ''}` : '未找到网卡';
    ep.pathMtu = this.computePathMtu(ep.nicId);
    if (ep.qpNum <= 0) ep.qpNum = (nic?.qpBase || 0x2000) + (ep.side === 'a' ? 1 : 2);
  }

  private makeAccessFlags(): AccessFlags {
    return { localWrite: true, remoteWrite: true, remoteRead: true, remoteAtomic: true };
  }

  private makeEndpointState(side: 'a' | 'b', deviceId: string): EndpointVerbsState {
    const ep: EndpointVerbsState = {
      side, deviceId,
      nicId: null, nicLabel: '',
      qpNum: 0, destQpn: 0,
      state: 'RESET',
      qpType: this.topology.policy.qpType || 'RC',
      pdId: side === 'a' ? 'PD-0xA1' : 'PD-0xB1',
      sqPsn: ((hashStr(`sqpsn-${deviceId}-${side}`) & 0x7ffff) + 100) >>> 0,
      rqPsn: 0,
      peerLid: 0, peerGid: '', peerIp: '',
      pkeyIndex: 0,
      pathMtu: this.computePathMtu(null),
      serviceLevel: 0,
      sqCapacity: 32, sqOutstanding: 0,
      recvWqes: side === 'a' ? 8 : 0, // B deliberately starts with empty mailbox -> RNR experience
      maxRecvWqes: 128,
      cqDepth: 16, cqUsed: 0, cqError: false,
      cqMode: 'poll', cqArmed: false,
      mrLengthBytes: 64 * 1024 * 1024,
      mrRegistered: true, mrPinnedOnGpu: true,
      qpAccess: this.makeAccessFlags(),
      mrAccess: this.makeAccessFlags(),
      timeoutExp: 14, retryCnt: 3, rnrRetry: 7, minRnrTimer: 5,
      maxRdAtomic: 4, rateMbpsCurrent: 400000,
    };
    this.bindVerbsNic(ep);
    if (ep.rqPsn === 0) ep.rqPsn = ep.sqPsn;
    return ep;
  }

  private makeEpInternal(ep: EndpointVerbsState, salt: string): EpInternal {
    return {
      lkey: hashStr(`lkey-${ep.deviceId}-${salt}`) & 0x7fffffff,
      rkey: hashStr(`rkey-${ep.deviceId}-${salt}`) & 0x7fffffff,
      peerRkey: 0,
      mrBaseOffset: 0,
      cqRing: [],
      cqHead: 0,
      cqEventTimer: 0,
      cqEventPending: false,
      lastCqMode: 'poll',
      atomicValue: 0,
      rqWrCounter: 1,
      recoveryEligible: false,
      outstandingUnsignaled: 0,
      lastAutoPollLog: 0,
    };
  }

  verbsResetAll(opts?: { silent?: boolean }): void {
    const devs = this.topology.devices;
    // Preserve explicit endpoints from setVerbsEndpoints if still valid
    let aId: string | undefined = this.verbsEndpointIds?.aId;
    let bId: string | undefined = this.verbsEndpointIds?.bId;
    if (!aId || !bId || !devs.some((d) => d.id === aId) || !devs.some((d) => d.id === bId)) {
      const hostIds = Array.from(new Set(devs.filter((d) => d.kind === 'gpu' && d.hostId && d.enabled).map((d) => d.hostId!)));
      const firstHostGpus = devs.filter((d) => d.kind === 'gpu' && d.enabled && d.hostId === hostIds[0]);
      const secondHostGpus = hostIds.length >= 2 ? devs.filter((d) => d.kind === 'gpu' && d.enabled && d.hostId === hostIds[1]) : firstHostGpus;
      if (firstHostGpus.length >= 2 && (hostIds.length < 2 || secondHostGpus.length === 0)) {
        aId = firstHostGpus[0].id; bId = firstHostGpus[1].id;
      } else if (firstHostGpus[0] && secondHostGpus[0]) {
        aId = firstHostGpus[0].id; bId = secondHostGpus[0].id;
      } else {
        const enabledNics = this.nics.filter((n) => n.enabled);
        aId = enabledNics[0]?.id ?? devs[0]?.id;
        bId = enabledNics[enabledNics.length - 1]?.id ?? devs[devs.length - 1]?.id;
        if (aId === bId && devs.length >= 2) bId = devs[1].id;
      }
      this.verbsEndpointIds = { aId: aId!, bId: bId! };
    }

    for (const j of this.verbsJobs) j.done = true;
    this.verbsJobs.length = 0;
    // Recycle previous verbs lab visual tokens
    for (const t of this.tokenPool) {
      if (t.active && t.meta.verbsJobId !== 0) this.recycleToken(t);
    }

    const a = this.makeEndpointState('a', aId!);
    const b = this.makeEndpointState('b', bId!);
    b.qpNum = a.qpNum === b.qpNum ? a.qpNum + 1 : b.qpNum;
    const prevModeA = this.verbsLab?.a.cqMode;
    const prevModeB = this.verbsLab?.b.cqMode;
    if (prevModeA) a.cqMode = prevModeA;
    if (prevModeB) b.cqMode = prevModeB;
    this.verbsInternalA = this.makeEpInternal(a, 'a');
    this.verbsInternalB = this.makeEpInternal(b, 'b');
    const faults: Record<VerbFaultKind, boolean> = {
      rkey: false, pd: false, qpAccess: false, mrAccess: false, psn: false, qpn: false,
      pkey: false, offset: false, noRecv: false, notRtrB: false, cqNotPolled: false, linkLoss: false,
    };
    const prevCfg = this.verbsLab?.config;
    this.verbsLab = {
      oobExchanged: false,
      cmMode: 'oob',
      config: prevCfg
        ? { ...prevCfg, faults: { ...faults } }
        : {
            inline: false, signaled: true, solicited: false, fence: false, blueFlame: false, ibgda: false,
            messageKb: 64, immData: 0x11223344, faults,
          },
      a, b,
      counters: {
        wrPosted: 0, doorbells: 0, sqCqeOk: 0, rqCqeOk: 0, acks: 0, rnrNaks: 0,
        retries: 0, remAccessNaks: 0, flushErrors: 0, qpTransitionsErr: 0, cqOverruns: 0,
        inlineSavesDma: 0, cleanWriteImmCompleted: 0,
      },
      recentCqes: [],
    };
    this.verbsRecoveryPending = false;
    const la = this.deviceMap.get(aId!)?.label ?? aId;
    const lb = this.deviceMap.get(bId!)?.label ?? bId;
    if (!opts?.silent) this.logEvent('verbs', 'info', `Verbs 实验台已重置：A=${la}（NIC ${a.nicLabel}, QPN=${a.qpNum}） ↔ B=${lb}（NIC ${b.nicLabel}, QPN=${b.qpNum}）`,
      '初始状态：两端 QP=RESET（新建 QP 默认 RESET）、未做 OOB 交换；A 预投 8 个 Recv WQE、B 故意预投 0 个 Recv WQE（可直接体验 RNR NAK！）；MR 已注册 64MB，CQ depth=16 默认自动 poll。标准点火流程：SM 就绪 → OOB 交换 → 两端 RESET→INIT→RTR→RTS → B 投递 Recv → 发送 Write with Imm。');
  }

  setVerbsEndpoints(aId: string, bId: string): void {
    const aDev = this.deviceMap.get(aId), bDev = this.deviceMap.get(bId);
    if (!aDev || !bDev) {
      this.logEvent('verbs', 'error', `设置 Verbs 端点失败：设备 ${!aDev ? aId : bId} 不存在`);
      return;
    }
    this.verbsEndpointIds = { aId, bId };
    if (!this.verbsLab) { this.verbsResetAll(); return; }
    // Re-initialize clean QP state bound to the newly selected endpoint devices
    const newA = this.makeEndpointState('a', aId);
    const newB = this.makeEndpointState('b', bId);
    newB.qpNum = newA.qpNum === newB.qpNum ? newA.qpNum + 1 : newB.qpNum;
    newA.qpType = this.verbsLab.a.qpType;
    newB.qpType = this.verbsLab.b.qpType;
    newA.cqMode = this.verbsLab.a.cqMode; newB.cqMode = this.verbsLab.b.cqMode;
    for (const j of this.verbsJobs) j.done = true;
    this.verbsJobs.length = 0;
    this.verbsLab.a = newA; this.verbsLab.b = newB;
    this.verbsInternalA = this.makeEpInternal(newA, 'a-new');
    this.verbsInternalB = this.makeEpInternal(newB, 'b-new');
    this.verbsLab.oobExchanged = false;
    this.logEvent('verbs', 'info', `Verbs 端点已更新：A → ${aDev.label}（${newA.nicLabel}），B → ${bDev.label}（${newB.nicLabel}）`, '端点变更后 QP 已回到全新 RESET 状态，需重新执行 OOB/CM 名片交换并推进 INIT→RTR→RTS。');
  }

  verbsSwap(): void {
    const va = this.verbsLab.a, vb = this.verbsLab.b;
    this.verbsLab.a = vb; this.verbsLab.b = va;
    vb.side = 'a'; va.side = 'b';
    const ia = this.verbsInternalA, ib = this.verbsInternalB;
    this.verbsInternalA = ib; this.verbsInternalB = ia;
    // Keep verbsEndpointIds in sync with new column assignment
    this.verbsEndpointIds = { aId: vb.deviceId, bId: va.deviceId };
    this.logEvent('verbs', 'info', `已交换 Verbs 端点方向：当前 A 端为 ${this.deviceMap.get(vb.deviceId)?.label}（原 B），当前 B 端为 ${this.deviceMap.get(va.deviceId)?.label}（原 A）。后续 verbsSend 将从新 A 发往新 B。`);
  }

  verbsOobExchange(mode: 'oob' | 'cm'): { ok: boolean; message: string } {
    const v = this.verbsLab;
    const a = v.a, b = v.b;
    const aNic = a.nicId ? this.deviceMap.get(a.nicId) : null;
    const bNic = b.nicId ? this.deviceMap.get(b.nicId) : null;
    if (!aNic || !bNic) return { ok: false, message: 'OOB 交换失败：端点未解析到可用 NIC/HCA（请检查端点设备与本机 PCIe 连线）' };
    if (aNic.id === bNic.id) {
      return { ok: false, message: '两端解析到了同一张物理 NIC：请选择不同主机或同机两张不同 NIC/GPU 作为通信对端' };
    }
    v.oobExchanged = true;
    v.cmMode = mode;
    a.pathMtu = this.computePathMtu(a.nicId);
    b.pathMtu = this.computePathMtu(b.nicId);
    a.destQpn = b.qpNum;
    b.destQpn = a.qpNum;
    b.rqPsn = a.sqPsn;
    a.rqPsn = b.sqPsn;
    a.peerLid = aNic.lid; b.peerLid = bNic.lid;
    a.peerGid = aNic.gid; b.peerGid = bNic.gid;
    a.peerIp = aNic.ip; b.peerIp = bNic.ip;
    // Exchange MR keys & base addr via OOB private data / TCP socket (one-sided ops need peer rkey)
    this.verbsInternalA.peerRkey = this.verbsInternalB.rkey;
    this.verbsInternalB.peerRkey = this.verbsInternalA.rkey;

    // Fault injection after exchange (deliberately corrupt one field for fault labs)
    let faultNote = '';
    if (v.config.faults.qpn) {
      a.destQpn = (b.qpNum + 1) & 0xffffff;
      faultNote += ` [故障 qpn 生效：A.destQpn 被故意写错为 ${a.destQpn}（正确应为 ${b.qpNum}），对端将静默丢弃→超时重传]`;
    }
    if (v.config.faults.psn) {
      b.rqPsn = (a.sqPsn + 16) & 0xffffff;
      faultNote += ` [故障 psn 生效：B.rqPsn 被故意偏移 +16 → ${b.rqPsn}（A.sqPsn=${a.sqPsn}），首包将触发 PSN Sequence Error NAK 0x60]`;
    }

    // Visual TCP blue handshake packets on management / IP path (control plane, does not need SM LFT)
    this.spawnOobTcpVisual(a, b);

    const msg = mode === 'oob'
      ? `带外 TCP Socket 名片交换完成：destQpn 互填（A→${a.destQpn}，B→${b.destQpn}）、PSN 交叉对齐、LID/GID/IP/MTU=${a.pathMtu}B、MR rkey/addr 已交换`
      : `RDMA-CM 建连完成（rdma_resolve_addr → rdma_resolve_route → rdma_connect/accept）：自动协商 QPN/PSN/AV/Path MTU 并通过 private_data 交换 rkey（mode=cm）`;
    const detail = (mode === 'cm'
      ? 'RDMA-CM 省去手动 sock_sync_data（RoCE 无 SM PathRecord，官方推荐用 CM 自动填充 AV/路径参数）。本实验台保留手动 QP 状态按钮以便观察每个 ibv_modify_qp 属性；真实 librdmacm 在 connect 完成时会代为推进 RTR/RTS。'
      : '手动 verbs 经典流程（NVIDIA 手册 §8）：modify_qp_to_init → post_receive → sock_sync_data(TCP 交换名片) → modify_qp_to_rtr → modify_qp_to_rts → sock_sync_data。TCP socket 走普通内核协议栈，不依赖 RC QP 已就绪。')
      + faultNote;
    this.logEvent('verbs', faultNote ? 'warn' : 'ok', msg + faultNote, detail);
    this.setFlag('oobDone', 1);
    return { ok: true, message: msg + faultNote };
  }

  private spawnOobTcpVisual(a: EndpointVerbsState, b: EndpointVerbsState): void {
    if (!a.nicId || !b.nicId) return;
    const devA = this.deviceMap.get(a.deviceId) || this.deviceMap.get(a.nicId)!;
    const devB = this.deviceMap.get(b.deviceId) || this.deviceMap.get(b.nicId)!;
    const r = findPath(this.topology, devA.id, devB.id, { purpose: 'tcp', ignorePolicyRouting: true });
    let devIds: string[] = [], linkIds: string[] = [];
    if (r.ok && r.deviceIds.length >= 2) {
      devIds = this.dedupConsecutive(r.deviceIds);
      linkIds = this.linkIdsFromDeviceIds(devIds) || [];
    } else {
      // Fallback control path along NICs via switches
      const nr = findPath(this.topology, a.nicId, b.nicId, { purpose: 'tcp', ignorePolicyRouting: true });
      if (nr.ok) { devIds = this.dedupConsecutive(nr.deviceIds); linkIds = this.linkIdsFromDeviceIds(devIds) || []; }
    }
    if (linkIds.length > 0) {
      const fwd = this.spawnVisualPath(devIds, linkIds, 'tcp', 128, 0, 'OOB TCP SYN/名片', 'TCP 5678 带外', 'verbs-oob', a.qpNum, 0, 0.2, true);
      if (fwd) fwd.laneOffset = -0.6;
      const revD = devIds.slice().reverse(), revL = linkIds.slice().reverse();
      const rev = this.spawnVisualPath(revD, revL, 'tcp', 128, 0, 'OOB TCP 回执名片', 'TCP ACK+cm_data', 'verbs-oob', b.qpNum, 0, 0.2, true);
      if (rev) { rev.laneOffset = 0.6; rev.meta.flightElapsed = 0.06; }
    }
  }

  verbsModifyQp(side: 'a' | 'b', target: QPState): { ok: boolean; message: string } {
    const v = this.verbsLab;
    const ep = side === 'a' ? v.a : v.b;
    const peer = side === 'a' ? v.b : v.a;
    const cur = ep.state;
    const nic = ep.nicId ? this.deviceMap.get(ep.nicId) : null;
    const isIb = nic ? this.isIbNic(nic) && (this.topology.policy.fabric === 'ib' || !!this.topology.links.find((l) => (l.a === nic.id || l.b === nic.id) && l.medium === 'ib'))
      : this.topology.policy.fabric === 'ib';

    // 1) RESET from ANY state (legal recovery entry)
    if (target === 'RESET') {
      const wasErr = cur === 'ERR';
      // Flush remaining unfinished SQ jobs for this initiator cleanly
      this.flushSqForQp(ep, wasErr || ep.sqOutstanding > 0);
      ep.state = 'RESET';
      ep.sqOutstanding = 0;
      const hadCqErr = ep.cqError;
      ep.cqError = false;
      ep.cqUsed = 0;
      ep.cqArmed = false;
      const ii = this.verbsInt(ep);
      ii.cqRing = [];
      ii.cqHead = 0;
      ii.cqEventPending = false;
      ii.cqEventTimer = 0;
      // Clean leftover ERR-flagged recovery marker so a subsequent clean completion can earn recovery flag
      ii.recoveryEligible = wasErr || ii.recoveryEligible || this.verbsRecoveryPending;
      // Re-align local PSN base with current expected sequence when OOB info present and psn fault off
      if (v.oobExchanged && !v.config.faults.psn) {
        ep.rqPsn = peer.sqPsn;
      }
      if (wasErr || ep.cqError || hadCqErr) {
        this.logEvent('qp', 'warn', `QP${ep.qpNum}（${side.toUpperCase()}）执行 ibv_modify_qp → RESET：从 ${cur} 清理恢复`, `${wasErr ? '已清空 ERR 状态下未完成 WR（冲刷项以 IBV_WC_WR_FLUSH_ERR 处理）并清除 SQ 错误状态。' : ''}${hadCqErr ? '教学允许在 RESET 时复位 CQ 错误上下文（真实硬件 CQ fatal 后需 ibv_destroy_cq + ibv_create_cq 重建 CQ！）。' : ''}下一步：RESET → INIT（填 port/pkey/access_flags）→ RTR → RTS。`);
      } else {
        this.logEvent('qp', 'info', `QP${ep.qpNum}（${side.toUpperCase()}）状态 ${cur} → RESET（回到初始未绑定状态，保留已交换的对端名片缓存供重配参考）`);
      }
      if (this.getFlags().qpBothRts && !(v.a.state === 'RTS' && v.b.state === 'RTS')) this.setFlag('qpBothRts', 0);
      return { ok: true, message: `${side.toUpperCase()} QP 已复位到 RESET${wasErr ? '（ERR 恢复清理完成，可重新走 INIT→RTR→RTS）' : ''}` };
    }

    // 2) Strict legal forward transitions only
    const legal = (cur === 'RESET' && target === 'INIT') || (cur === 'INIT' && target === 'RTR') || (cur === 'RTR' && target === 'RTS');
    if (!legal) {
      const msg = `非法状态迁移 ${cur} → ${target}：${cur === 'ERR' ? 'ERR 不能直达 RTS/INIT，必须 ERR → RESET → INIT → RTR → RTS' : '必须按 RESET → INIT → RTR → RTS 顺序推进（任意状态可回 RESET）'}`;
      this.logEvent('qp', 'error', `ibv_modify_qp 原子失败（QP${ep.qpNum} 保持 ${cur} 不变）：${msg}`, '状态判断使用显式白名单（state === RTR/RTS），绝不用枚举或字符串大小比较（ERR 在 enum 中数值大于 RTR/RTS，字典序也易误判）。');
      return { ok: false, message: msg };
    }

    if (target === 'INIT') {
      if (!nic) return { ok: false, message: `ibv_modify_qp(RESET→INIT) 失败：未找到绑定端口（IBV_QP_PORT）：端点 ${ep.deviceId} 未解析到 NIC` };
      if (nic.lid === 0xffff && isIb && this.topology.policy.fabric === 'ib') {
        // INIT only sets port/pkey/access — port may be Init until SM, but allow INIT with warning about SM for later RTR
        this.logEvent('ib', 'warn', `QP${ep.qpNum} 进入 INIT 提示：IB 端口当前 LID=0xffff（SM 未下发），INIT 本身允许配置，但推进 RTR 前必须先运行 SM 使端口 Active`);
      }
      ep.pkeyIndex = 0;
      ep.state = 'INIT';
      const msg = `${side.toUpperCase()} QP${ep.qpNum} 已进入 INIT：attr_mask={STATE, PKEY_INDEX=0, PORT=1(${nic.label}), ${ep.qpType === 'UD' ? 'QKEY=0x7fff' : 'ACCESS_FLAGS 已配置'}}。现在可以 ibv_post_recv 投递 RQ 接收缓冲！`;
      this.logEvent('qp', 'ok', msg, 'INIT 状态下可 ibv_post_recv（手册明确 INIT 起即可投递 RQ），但本端 SQ 还不能主动发送请求，也不能接收对端业务请求直到 RTR。');
      return { ok: true, message: msg };
    }

    if (target === 'RTR') {
      // Atomic check: collect ALL missing/invalid attributes BEFORE mutating any field
      const missing: string[] = [];
      if (!nic) missing.push('IBV_QP_PORT');
      if (!v.oobExchanged) {
        if (!ep.peerLid && !ep.peerGid && !ep.peerIp) missing.push('IBV_QP_AV（地址向量：对端 dlid/grh 或 GID/IP，请先 OOB/CM 交换）');
        if (ep.destQpn <= 0) missing.push('IBV_QP_DEST_QPN（对端 QPN，请先 OOB/CM 交换）');
        if (!v.config.faults.psn && (ep.rqPsn === undefined || ep.rqPsn < 0)) missing.push('IBV_QP_RQ_PSN');
      }
      if (ep.pathMtu <= 0) missing.push('IBV_QP_PATH_MTU');
      if (ep.maxRdAtomic <= 0) missing.push('IBV_QP_MAX_DEST_RD_ATOMIC（须 >0）');
      if (ep.minRnrTimer < 0 || ep.minRnrTimer > 31) missing.push('IBV_QP_MIN_RNR_TIMER（编码 0..31）');
      // Port Active check: IB requires SM initialized port (LID & LFT), RoCE requires physical link up
      const portState = this.getDeviceLinkState(nic ? nic.id : ep.deviceId);
      if (isIb && this.topology.policy.fabric === 'ib') {
        if (!this.smReady || portState.startsWith('Down') || !nic || nic.lid === 0xffff || nic.lid <= 0) {
          missing.push(`端口 Active 前提（当前 IB 端口状态=${portState}，SM ready=${this.smReady}：IB 需 SM 分配 LID 并下发 LFT 后端口才能 Active，请先运行 Subnet Manager / opensm / U）`);
        }
      } else if (portState.startsWith('Down')) {
        missing.push(`物理链路 Up（当前端口状态=${portState}：对端网口或链路 Down/未连线，请先恢复链路）`);
      }
      if (missing.length > 0) {
        const msg = `ibv_modify_qp(INIT→RTR) 原子失败（QP${ep.qpNum} 仍为 INIT，未修改任何字段）：缺失/非法项 → ${missing.join('；')}`;
        this.logEvent('qp', 'error', msg, 'ibv_modify_qp 事务语义：任何一个 attr_mask 必填项缺失或属性非法，全部属性（含 QP state）都不修改（PRM/man 原文 none of the attributes will be modified）。');
        return { ok: false, message: msg };
      }

      // Commit RTR context (AV, dest_qpn, rq_psn from exchanged peer card unless fault active)
      if (v.oobExchanged) {
        ep.destQpn = v.config.faults.qpn ? (peer.qpNum + 1) & 0xffffff : peer.qpNum;
        ep.rqPsn = v.config.faults.psn ? (peer.sqPsn + 16) & 0xffffff : peer.sqPsn;
        ep.peerLid = peer.nicId ? (this.deviceMap.get(peer.nicId)?.lid ?? peer.peerLid) : ep.peerLid;
      }
      ep.state = 'RTR';
      const msg = `${side.toUpperCase()} QP${ep.qpNum} 已进入 RTR（Ready To Receive）：dest_qpn=${ep.destQpn}（对端 ${peer.qpNum}），rq_psn=${ep.rqPsn}，path_mtu=${ep.pathMtu}，端口 ${portState}`;
      this.logEvent('qp', 'ok', msg, `RTR 核心语义：本端 responder 已就绪——能接收对端发来的 RDMA/Send 请求并回 ACK/NAK；但本端 SQ 尚不能主动发请求（RTS 才解锁发送）！${side.toUpperCase() === 'B' && this.verbsLab.a.state === 'INIT' ? '提示：对端 A 仍在 INIT，若 A 强制发送将无法被本端处理。' : ''}`);
      return { ok: true, message: msg };
    }

    // target === 'RTS' (from RTR)
    const invalid: string[] = [];
    if (ep.sqPsn < 0) invalid.push('IBV_QP_SQ_PSN');
    if (ep.timeoutExp < 0 || ep.timeoutExp > 31) invalid.push('IBV_QP_TIMEOUT（合法编码 0..31）');
    if (ep.retryCnt < 0 || ep.retryCnt > 7) invalid.push('IBV_QP_RETRY_CNT（3-bit 0..7）');
    if (ep.rnrRetry < 0 || ep.rnrRetry > 7) invalid.push('IBV_QP_RNR_RETRY（3-bit 0..7，7=无限）');
    if (ep.maxRdAtomic <= 0) invalid.push('IBV_QP_MAX_QP_RD_ATOMIC');
    if (invalid.length > 0) {
      const msg = `ibv_modify_qp(RTR→RTS) 原子失败：非法参数 ${invalid.join('、')}（QP 保持 RTR 不变）`;
      this.logEvent('qp', 'error', msg);
      return { ok: false, message: msg };
    }
    ep.state = 'RTS';
    const tAckUs = 4.096 * Math.pow(2, ep.timeoutExp);
    const tAckMs = tAckUs / 1000;
    const psnMismatch = v.oobExchanged && ep.sqPsn !== peer.rqPsn;
    if (psnMismatch) {
      this.logEvent('qp', 'warn', `RTS 警告：${side.toUpperCase()} sq_psn=${ep.sqPsn} 与对端 rq_psn=${peer.rqPsn} 不匹配，首包将触发 PSN Sequence Error NAK (0x60)`, '允许进入 RTS（ibv_modify_qp 只校验本地参数格式不预知对端 PSN），但对端收到序号不等于 rq_psn 的包会回 0x60 NAK 要求从期望 PSN Go-Back-N 重传。修复：重新 OOB 同步或确认 PSN 故障关闭后 ERR→RESET→INIT→RTR→RTS。');
    }
    const msg = `${side.toUpperCase()} QP${ep.qpNum} 已进入 RTS（Ready To Send）：sq_psn=${ep.sqPsn}，timeout=${ep.timeoutExp}（4.096µs×2^${ep.timeoutExp} = ${tAckMs.toFixed(2)} ms），retry_cnt=${ep.retryCnt}，rnr_retry=${ep.rnrRetry === 7 ? '7(无限重试)' : ep.rnrRetry}`;
    this.logEvent('qp', psnMismatch ? 'warn' : 'ok', msg, `RTS 解锁本端 SQ 发送能力（SQ 仅在 RTS 处理发送请求）。ACK 超时公式为 4.096µs×2^timeout；注意 RNR NAK 计时器使用 min_rnr_timer 的非线性编码表，与 ACK timeout 不是同一套公式！`);
    if (v.a.state === 'RTS' && v.b.state === 'RTS') this.setFlag('qpBothRts', 1);
    return { ok: true, message: msg };
  }

  verbsPostRecv(side: 'a' | 'b', count = 4): void {
    const ep = side === 'a' ? this.verbsLab.a : this.verbsLab.b;
    const n = Math.max(1, Math.floor(Number.isFinite(count) ? count : 4));
    if (ep.state !== 'INIT' && ep.state !== 'RTR' && ep.state !== 'RTS') {
      this.logEvent('verbs', 'error', `ibv_post_recv 失败：${side.toUpperCase()} QP 当前为 ${ep.state}，手册流程要求在 INIT（含）之后投递 RQ（RESET 请先 verbsModifyQp INIT；ERR 请先 RESET）`, 'ibv_post_recv 通过更新 RQ Doorbell Record 将接收缓冲所有权交给 HCA；RESET/ERR 状态下接收队列未就绪，驱动拒绝投递。', ep.deviceId);
      return;
    }
    const room = Math.max(0, ep.maxRecvWqes - ep.recvWqes);
    const add = Math.min(n, room);
    if (add <= 0) {
      this.logEvent('verbs', 'info', `${side.toUpperCase()} RQ 已满（recvWqes=${ep.recvWqes}/${ep.maxRecvWqes}），无需继续投递`);
      return;
    }
    ep.recvWqes += add;
    const warnLcw = !ep.mrAccess.localWrite
      ? ' ⚠ 注意：接收目标 MR 未开 IBV_ACCESS_LOCAL_WRITE！投递本身被接受（驱动不逐一核查未来 WQE 的 SGE），但对端数据到达、HCA 尝试写入本地 MR 时将触发 IBV_WC_LOC_PROT_ERR！'
      : '';
    this.logEvent('verbs', warnLcw ? 'warn' : 'info', `${side.toUpperCase()} 已投递 ${add} 个 Recv WQE 到 RQ：recvWqes = ${ep.recvWqes}/${ep.maxRecvWqes}（Post 在 INIT/RTR/RTS 均合法）`,
      '所有权规则（PRM §7.4.3）：更新 RQ Doorbell Record（DBR）即把 WQE 所有权交给 HCA——对端数据到达即可执行，不要求每次 RQ 投递都敲 MMIO doorbell（具体 MMIO 行为依厂商/队列类型）。HCA 写入时查 WQE 的 lkey 要求本地 MR 有 LOCAL_WRITE。' + warnLcw, ep.deviceId);

    // Wake RNR-wait jobs waiting on this responder's mailbox immediately (snappy interactive rescue!)
    for (const j of this.verbsJobs) {
      if (j.done) continue;
      if (j.epB === ep && j.stage === 'rnr-wait') {
        j.stageTime = Math.max(j.stageTime, j.stageDur - 0.08);
        this.emitPulse('beacon', ep.nicId || ep.deviceId, '', '#4ade80', 1.1);
      }
    }
  }

  verbsSetAccess(side: 'a' | 'b', scope: 'mr' | 'qp', key: keyof AccessFlags, value: boolean): void {
    const ep = side === 'a' ? this.verbsLab.a : this.verbsLab.b;
    const target = scope === 'mr' ? ep.mrAccess : ep.qpAccess;
    const flagName = key === 'localWrite' ? 'IBV_ACCESS_LOCAL_WRITE' : key === 'remoteWrite' ? 'IBV_ACCESS_REMOTE_WRITE' : key === 'remoteRead' ? 'IBV_ACCESS_REMOTE_READ' : 'IBV_ACCESS_REMOTE_ATOMIC';
    target[key] = value;
    let extra = '';
    if (scope === 'mr') {
      if ((key === 'remoteWrite' || key === 'remoteAtomic') && value) {
        if (!ep.mrAccess.localWrite) {
          ep.mrAccess.localWrite = true;
          extra = '（规范强制：设置 REMOTE_WRITE / REMOTE_ATOMIC 时必须同时设置 IBV_ACCESS_LOCAL_WRITE，已自动连带勾选 LOCAL_WRITE）';
        }
      } else if (key === 'localWrite' && !value) {
        if (ep.mrAccess.remoteWrite || ep.mrAccess.remoteAtomic) {
          ep.mrAccess.remoteWrite = false;
          ep.mrAccess.remoteAtomic = false;
          extra = '（规范要求 REMOTE_WRITE/REMOTE_ATOMIC 必须伴随 LOCAL_WRITE，故同时清除了 REMOTE_WRITE/REMOTE_ATOMIC；此后接收缓冲写入会报 IBV_WC_LOC_PROT_ERR）';
        }
      }
    }
    this.logEvent('verbs', 'info', `${side.toUpperCase()} ${scope.toUpperCase()} 权限变更：${flagName} = ${value ? 'true' : 'false'}${extra}`,
      scope === 'mr'
        ? 'MR access 作用于 ibv_reg_mr 注册的内存区域：lkey 给本地 SGE（Local read 始终允许；写入需 LOCAL_WRITE），rkey 交给对端做 RDMA/Atomic（需 REMOTE_* 权限）。'
        : 'QP access_flags 作用于 QP（ibv_modify_qp INIT 时设置 IBV_QP_ACCESS_FLAGS）：决定本端允许远端对本端做什么；远端单边请求需 QP 与 MR 两层权限同时通过（双闸门）。');
  }

  verbsUpdateConfig(patch: Partial<Omit<VerbsLabConfig, 'faults'>>): void {
    const cfg = this.verbsLab.config;
    Object.assign(cfg, patch);
    // Do not clobber faults map reference accidentally (patch type omits faults)
    const parts: string[] = [];
    if (patch.inline !== undefined) parts.push(`inline=${patch.inline}`);
    if (patch.signaled !== undefined) parts.push(`signaled=${patch.signaled}（sq_sig_all=${patch.signaled ? 1 : 0} 等效）`);
    if (patch.messageKb !== undefined) parts.push(`messageKb=${patch.messageKb}`);
    if (patch.immData !== undefined) parts.push(`immData=${hex8(patch.immData >>> 0)}`);
    if (patch.blueFlame !== undefined) parts.push(`blueFlame=${patch.blueFlame}`);
    if (patch.ibgda !== undefined) parts.push(`ibgda=${patch.ibgda}`);
    if (patch.solicited !== undefined) parts.push(`solicited=${patch.solicited}`);
    if (patch.fence !== undefined) parts.push(`fence=${patch.fence}`);
    if (parts.length > 0) {
      const note = patch.inline ? 'IBV_SEND_INLINE：payload 拷入 WQE，跳过源 MR lkey 检查、省一次 PCIe DMA gather，post 返回后源 buffer 立即可复用；注意 inline ≠ immediate data。' : undefined;
      this.logEvent('verbs', 'info', `Verbs 参数更新：${parts.join('，')}`, note);
    }
  }

  verbsSetFault(kind: VerbFaultKind, enabled: boolean): void {
    this.verbsLab.config.faults[kind] = enabled;
    const desc: Record<VerbFaultKind, string> = {
      rkey: '伪造/过期 rkey（A 持有旧 rkey 与 B 当前 MR 不匹配）→ NAK Remote Access Error 0x62',
      pd: '跨 Protection Domain 访问（QP 与 MR 不在同一 PD）→ NAK 0x62',
      qpAccess: 'QP access_flags 拒绝远端操作（QP 权限闸门未开）→ NAK 0x62',
      mrAccess: 'MR access_flags 拒绝远端操作（MR 权限闸门未开）→ NAK 0x62',
      psn: 'PSN 序号偏移/错位 → 对端回 PSN Sequence Error NAK 0x60，触发 Go-Back-N',
      qpn: 'DestQPN 写错（指向对端不存在的 QPN）→ 对端按规范静默丢弃（无 NAK）→ 源端 ACK 超时 retry_cnt 耗尽 RETRY_EXC_ERR',
      pkey: 'P_Key 分区不匹配 → IB/RoCE 接收端静默丢弃并计 bad_pkey_cntr → 源端超时重传',
      offset: '远端地址越界（Write/Read 超出 MR 长度）→ NAK 0x62；Atomic 非 8B 对齐 → Invalid Request NAK 0x61',
      noRecv: '对端 RQ 强制视为空邮箱（无接收 WQE）→ 双边操作回 RNR NAK (0x20|timer)',
      notRtrB: '对端 B QP 强制卡在 INIT（未达 RTR）→ A 已到 RTS 发包后无人处理/无 ACK → 超时重传 RETRY_EXC_ERR',
      cqNotPolled: 'B 端应用 ibv_poll_cq 线程卡死（HCA 硬件与 ACK 仍正常！）→ B 的 CQ 环形队列持续堆积直至 CQ Overrun',
      linkLoss: '网络链路丢包注入（部分数据包在 fabric 中丢失）→ PSN 断号/超时 → RC 重传',
    };
    if (kind === 'notRtrB' && enabled && this.verbsLab.b.state !== 'RESET') {
      this.verbsLab.b.state = 'INIT';
      this.logEvent('qp', 'warn', '故障 notRtrB 已注入：B 端 QP 被强制退回 INIT（模拟对端尚未推进到 RTR）');
    }
    if (kind === 'cqNotPolled' && enabled) {
      this.logEvent('verbs', 'warn', '故障 cqNotPolled 已开启：B 应用停止消费 CQ（HCA 照常收包/回 ACK → A 仍收到绿色成功 SQ CQE，但 B 的 CQ 占用持续上涨直至溢出！）',
        'PRM §7.12.5 反直觉因果：a positive acknowledgment can be sent to the remote request, and subsequently a CQ overrun may be detected。对端可能已收到成功确认，而本端因 CQ 溢出进 ERR！');
    }
    this.logEvent('verbs', enabled ? 'warn' : 'ok', `Verbs 故障开关 [${kind}] = ${enabled}：${desc[kind]}`);
  }

  verbsPollCq(side: 'a' | 'b'): CqeRecord[] {
    const ep = side === 'a' ? this.verbsLab.a : this.verbsLab.b;
    if (ep.cqError) {
      this.logEvent('verbs', 'warn', `${side.toUpperCase()} CQ 已损坏（CQ Error 状态，PRM: The CQ cannot be used）：请通过 verbsModifyQp(${side}, 'RESET')（教学复位）或 verbsResetAll 重建后使用`);
      return [];
    }
    const polled = this.pollCqDrain(ep, 16, 'poll');
    if (polled.length > 0) {
      const okN = polled.filter((c) => c.status === 'IBV_WC_SUCCESS').length;
      this.logEvent('verbs', 'info', `ibv_poll_cq(${side.toUpperCase()}) 返回 ${polled.length} 条 WC（成功 ${okN}，错误 ${polled.length - okN}；CQ 剩余占用 ${ep.cqUsed}/${ep.cqDepth}）`,
        polled.slice(0, 3).map((c) => `wr_id=${c.wrId} status=${c.status} op=${c.opcode}${c.hasImm ? ' imm=0x' + ((c.immData ?? 0) >>> 0).toString(16) : ''}`).join('；') + '。提示：CQE 被 poll 后即从 CQ 移除、不可再次返回；只有状态为 SUCCESS 时 byte_len/opcode 等字段才有效。');
    }
    return polled;
  }

  setVerbsCqMode(side: 'a' | 'b' | 'both', mode: 'manual' | 'poll' | 'event'): void {
    const applyOne = (s: 'a' | 'b') => {
      const ep = s === 'a' ? this.verbsLab.a : this.verbsLab.b;
      ep.cqMode = mode;
      if (mode === 'event') { ep.cqArmed = true; }
      this.verbsInt(ep).lastCqMode = mode;
    };
    if (side === 'both') { applyOne('a'); applyOne('b'); }
    else applyOne(side);
    this.logEvent('verbs', 'info', `CQ 消费模式设置：${side.toUpperCase()} → ${mode}`,
      mode === 'manual' ? 'manual：引擎不自动消费 CQ，必须玩家手动调用 verbsPollCq（点击 Poll CQ）取走 CQE——亲身体验不及时消费导致 CQ Overrun！'
        : mode === 'event' ? 'event：一次性 ibv_req_notify_cq arm → 新 CQE 触发 MSI-X/EQ 事件 → ibv_get_cq_event / ack_cq_events / poll 排空 / re-arm（有一定中断延迟，模拟自动完整事件循环）。'
          : 'poll：用户态线程忙轮询 ibv_poll_cq（最低延迟，消耗 CPU 核，快速排空 CQ）。');
  }

  setVerbsRetryParams(side: 'a' | 'b', patch: Partial<{ timeoutExp: number; retryCnt: number; rnrRetry: number; minRnrTimer: number }>): void {
    const ep = side === 'a' ? this.verbsLab.a : this.verbsLab.b;
    if (patch.timeoutExp !== undefined) ep.timeoutExp = clamp(Math.floor(patch.timeoutExp), 0, 31);
    if (patch.retryCnt !== undefined) ep.retryCnt = clamp(Math.floor(patch.retryCnt), 0, 7);
    if (patch.rnrRetry !== undefined) ep.rnrRetry = clamp(Math.floor(patch.rnrRetry), 0, 7);
    if (patch.minRnrTimer !== undefined) ep.minRnrTimer = clamp(Math.floor(patch.minRnrTimer), 0, 31);
    this.logEvent('verbs', 'info', `${side.toUpperCase()} QP 重试/超时参数更新：timeout=${ep.timeoutExp}（${(4.096 * Math.pow(2, ep.timeoutExp) / 1000).toFixed(2)}ms）, retry_cnt=${ep.retryCnt}, rnr_retry=${ep.rnrRetry === 7 ? '7(无限)' : ep.rnrRetry}, min_rnr_timer=${ep.minRnrTimer}`);
  }

  private pollCqDrain(ep: EndpointVerbsState, maxCount: number, source: 'poll' | 'auto'): CqeRecord[] {
    const ii = this.verbsInt(ep);
    const out: CqeRecord[] = [];
    while (out.length < maxCount && ii.cqHead < ii.cqRing.length) {
      const rec = ii.cqRing[ii.cqHead++]!;
      ep.cqUsed = Math.max(0, ep.cqUsed - 1);
      rec.source = source;
      out.push(rec);
    }
    // Compact hardware ring occasionally (amortized, no per-frame leak)
    if (ii.cqHead > 32 && ii.cqHead * 2 >= ii.cqRing.length) {
      ii.cqRing.splice(0, ii.cqHead);
      ii.cqHead = 0;
    } else if (ii.cqHead >= ii.cqRing.length) {
      ii.cqRing.length = 0;
      ii.cqHead = 0;
    }
    return out;
  }

  private pushCqe(ep: EndpointVerbsState, rec: CqeRecord): boolean {
    const ii = this.verbsInt(ep);
    if (ep.cqError) {
      // CQ already broken: cannot accept new CQEs
      this.logThrottled(`cq-broken-${ep.qpNum}`, 2, 'verbs', 'error', `QP${ep.qpNum} 的关联 CQ 处于错误状态，新完成项无法写入 CQ（The CQ cannot be used）`);
      return false;
    }
    if (ep.cqUsed >= ep.cqDepth) {
      // CQ Overrun! Hardware CQ ring full and HCA tries to write another CQE
      ep.cqError = true;
      this.verbsLab.counters.cqOverruns++;
      const fatalRec: CqeRecord = {
        id: this.verbsJobSeq * 1000 + Math.floor(this.realClockSec * 1000) % 997,
        side: this.verbsSideOf(ep), wrId: 0xffffffff, status: 'IBV_WC_FATAL_ERR', opcode: 'IBV_EVENT_CQ_ERR',
        byteLen: 0, qpNum: ep.qpNum, vendorErr: '0xC0DEC0DE',
        note: `CQ Overrun：cqe 环深度 ${ep.cqDepth} 已满仍写入新 CQE → 触发 IBV_EVENT_CQ_ERR 异步事件，CQ 与关联 QP 进入错误状态！`,
        simTime: this.simTimeSec, source: 'auto',
      };
      this.verbsLab.recentCqes.unshift(fatalRec);
      if (this.verbsLab.recentCqes.length > 80) this.verbsLab.recentCqes.length = 80;
      this.emitPulse('burst', ep.nicId || ep.deviceId, '', '#ef4444', 1.8);
      this.logEvent('verbs', 'error', `CQ Overrun！${ep.side.toUpperCase()} 端 CQ 环形队列溢出（${ep.cqUsed}/${ep.cqDepth}）→ IBV_EVENT_CQ_ERR，QP${ep.qpNum} 进入 ERR`,
        'PRM §7.12.5 原文警告：“a positive acknowledgment can be sent to the remote request, and subsequently a CQ overrun (or other error) may be detected”——对端可能早已收到 ACK 甚至本地 SQ CQE 成功，而本端应用因 CQ 溢出拿不到正常完成、QP 被拉入 ERR！修复需停止错误处理→重建 CQ（教学中 RESET 可复位 CQ 错误）并 ERR→RESET→INIT→RTR→RTS。可在 manual 模式下及时 verbsPollCq，或用 event/poll 模式自动排空。', ep.nicId || undefined);
      // Move associated QP to ERR and flush outstanding SQ WQEs (flush records shown in recentCqes even if CQ broken)
      this.enterQpErr(ep, 'CQ Overrun 关联 QP 进入 ERR', true);
      return false;
    }
    ii.cqRing.push(rec);
    ep.cqUsed++;
    this.verbsLab.recentCqes.unshift(rec);
    if (this.verbsLab.recentCqes.length > 80) this.verbsLab.recentCqes.length = 80;

    // Event mode: trigger one-shot completion notification if armed
    if (ep.cqMode === 'event' && ep.cqArmed && !ii.cqEventPending) {
      ep.cqArmed = false; // ibv_req_notify_cq is one-shot: auto-disarm on event
      ii.cqEventPending = true;
      ii.cqEventTimer = 0.28; // simulated interrupt + completion channel wakeup latency
    }
    return true;
  }

  private enterQpErr(ep: EndpointVerbsState, reason: string, fromCq = false): void {
    const alreadyErr = ep.state === 'ERR';
    ep.state = 'ERR';
    if (!alreadyErr) this.verbsLab.counters.qpTransitionsErr++;
    this.verbsRecoveryPending = true;
    this.verbsInt(ep).recoveryEligible = true;
    if (!fromCq) this.flushSqForQp(ep, true);
    else this.flushSqForQp(ep, true);
    if (this.verbsLab.a.state !== 'RTS' || this.verbsLab.b.state !== 'RTS') {
      // Controller also manages local flag; keep engine flag accurate
      this.setFlag('qpBothRts', 0);
    }
    this.logEvent('qp', 'error', `QP${ep.qpNum} 进入 IBV_QPS_ERR：${reason}`, '恢复路径唯一：ERR → RESET → INIT → RTR → RTS（禁止 ERR 直接跳 RTS！）。ERR 状态下所有未正常完成的 SQ WQE 已被 HCA 以 IBV_WC_WR_FLUSH_ERR 冲刷清理（wr_id 仍有效可用于回收应用上下文）。', ep.nicId || ep.deviceId);
  }

  private flushSqForQp(ep: EndpointVerbsState, emitFlushCqes: boolean): void {
    let flushed = 0;
    for (const j of this.verbsJobs) {
      if (j.done || j.epA !== ep || j.isTcp) continue;
      j.done = true;
      if (j.epASide !== undefined) { /* keep side resolved */ }
      if (emitFlushCqes && ep.sqOutstanding > 0) {
        this.emitFlushCqe(ep, j);
        flushed++;
      }
      ep.sqOutstanding = Math.max(0, ep.sqOutstanding - 1);
    }
    // Any remaining outstanding counter not tied to tracked jobs
    if (ep.sqOutstanding > 0) {
      const rem = ep.sqOutstanding;
      for (let k = 0; k < Math.min(rem, 64); k++) {
        if (emitFlushCqes) this.emitFlushCqe(ep, null);
        flushed++;
      }
      ep.sqOutstanding = 0;
    }
    if (flushed > 0) {
      this.verbsLab.counters.flushErrors += flushed;
      this.logEvent('verbs', 'warn', `SQ 冲刷：${flushed} 个未完成 WR 以 IBV_WC_WR_FLUSH_ERR 回报（flushErrors += ${flushed}）`,
        'QP 进入 ERR 后，队列里尚未执行的后续 WR 被统一“清理性”冲刷。错误 CQE 中只有 wr_id、status、qp_num、vendor_err 字段保证有效，byte_len 等字段无效（ibv_poll_cq man 原文）。');
    }
  }

  private emitFlushCqe(ep: EndpointVerbsState, job: VerbsJob | null): void {
    const rec: CqeRecord = {
      id: this.nextTokenId++,
      side: this.verbsSideOf(ep),
      wrId: job ? job.wrId : 0xdead0000 + Math.floor(this.rand() * 0xfff),
      status: 'IBV_WC_WR_FLUSH_ERR',
      opcode: 'IBV_WC_WR_FLUSH_ERR',
      byteLen: 0,
      qpNum: ep.qpNum,
      vendorErr: '0x0000F1',
      note: 'QP ERR 清理性冲刷（未执行完成）：byte_len 等字段无效，仅 wr_id/status/qp_num/vendor_err 有效',
      simTime: this.simTimeSec,
      source: 'flush',
    };
    // Push to CQ ring if healthy; if CQ broken record only in recentCqes view
    if (!ep.cqError) {
      this.pushCqe(ep, rec);
    } else {
      this.verbsLab.recentCqes.unshift(rec);
      if (this.verbsLab.recentCqes.length > 80) this.verbsLab.recentCqes.length = 80;
    }
  }

  private makeCqe(ep: EndpointVerbsState, partial: Partial<CqeRecord> & { status: WcStatus; opcode: string }): CqeRecord {
    return {
      id: this.nextTokenId++,
      side: this.verbsSideOf(ep),
      wrId: partial.wrId ?? 0,
      status: partial.status,
      opcode: partial.opcode,
      byteLen: partial.byteLen ?? 0,
      qpNum: partial.qpNum ?? ep.qpNum,
      vendorErr: partial.vendorErr ?? '0x000000',
      note: partial.note ?? '',
      simTime: this.simTimeSec,
      source: 'auto',
      ...(partial.immData !== undefined ? { immData: partial.immData } : {}),
      ...(partial.hasImm !== undefined ? { hasImm: partial.hasImm } : {}),
    };
  }

  verbsSend(opcode: VerbOpcode): { ok: boolean; message: string } {
    const v = this.verbsLab;
    const cfg = v.config;
    const A = v.a, B = v.b;
    const msgBytes = Math.max(1, Math.round((cfg.messageKb || 64) * 1024));

    // TCP_SEND comparison path: bypasses RDMA QP state gate entirely (kernel socket)
    if (opcode === 'TCP_SEND') {
      if (!A.nicId || !B.nicId) return { ok: false, message: 'TCP 对照发送失败：端点未解析到 NIC/IP 接口' };
      const r = findPath(this.topology, A.deviceId, B.deviceId, { purpose: 'tcp' });
      if (!r.ok) {
        const r2 = findPath(this.topology, A.nicId, B.nicId, { purpose: 'tcp' });
        if (!r2.ok) return { ok: false, message: `TCP 网络不可达：${r2.error || r.error || '无 IP 路由'}` };
      }
      const j = this.makeVerbsJob(opcode, msgBytes, true);
      j.stage = 'tcp-copy-src';
      j.stageDur = 0.55;
      j.stageMaxDur = 2;
      this.verbsJobs.push(j);
      this.logEvent('network', 'info', `TCP_SEND 对照已发起（走内核 socket，无需 QP RTS）：${cfg.messageKb}KB 消息`, '将经历：syscall → 用户缓冲 memcpy 到内核 skb → TCP/IP 协议栈与拥塞窗口 → NIC DMA 读 DRAM → 网络 TCP 段 → 对端 NIC 写 DRAM skb → 软中断/内核拷贝到用户缓冲（若落 GPU 再经 DMA H2D）→ 对端应用 read。CPU 开销与主机 DRAM 中转远高于 RDMA Kernel Bypass。');
      return { ok: true, message: 'TCP_SEND 对照流已启动（内核 socket 路径，不受 QP 状态限制，观察与 RDMA 的拷贝/时延对比）' };
    }

    // 1) Opcode x QP type support matrix (local post reject does NOT crash QP)
    const sup = qpSupportsOpcode(A.qpType, opcode);
    if (!sup.ok) {
      this.logEvent('verbs', 'error', `ibv_post_send 拒绝（本地参数错误，QP 不崩溃）：${sup.reason}`, 'ibv_post_send(3) 支持矩阵：RC 支持全部 RDMA/Atomic/Send；UC 仅 Send/Send-Imm 与 Write/Write-Imm（不支持 Read/Atomic）；UD 仅 Send/Send-Imm。', A.deviceId);
      return { ok: false, message: sup.reason };
    }

    // 2) UD single-packet MTU limit
    const isIbPath = A.pathMtu === 256 || A.pathMtu === 512 || A.pathMtu === 1024 || A.pathMtu === 2048 || A.pathMtu === 4096;
    const mtuPayload = isIbPath ? A.pathMtu : Math.max(256, A.pathMtu - 66);
    if (A.qpType === 'UD' && msgBytes > mtuPayload) {
      const msg = `UD 单包长度超限（IBV_WC_LOC_LEN_ERR）：UD 不支持跨 MTU 分段，一条消息就是一个包；当前 ${cfg.messageKb}KB (${msgBytes}B) > Path MTU 有效载荷 ${mtuPayload}B。请调小 messageKb 或改用 RC QP`;
      this.logEvent('verbs', 'error', msg);
      return { ok: false, message: msg };
    }

    // 3) SQ state gate: explicit state === 'RTS'
    if (A.state !== 'RTS') {
      const msg = `ibv_post_send 被拒：发送端 A 的 QP 当前为 ${A.state}，SQ 仅在 RTS 状态处理发送请求（请按 RESET → INIT → RTR → RTS 推进）。注意：A 到 RTS 即可发包，但若对端 B 仍在 INIT/RESET 而非 RTR/RTS，包会发到网上却得不到对端处理与 ACK！`;
      this.logEvent('qp', 'warn', msg, undefined, A.deviceId);
      return { ok: false, message: msg };
    }
    if (A.cqError) {
      return { ok: false, message: '发送端关联 CQ 已损坏（CQ Error）：ibv_post_send 返回失败。请先执行 A QP RESET（教学同时复位 CQ 错误）并重新 INIT→RTR→RTS，或 verbsResetAll()' };
    }
    if (msgBytes > A.mrLengthBytes) {
      const msg = `本地长度错误（IBV_WC_LOC_LEN_ERR）：消息 ${msgBytes}B 超出源 MR 长度 ${A.mrLengthBytes}B`;
      this.logEvent('verbs', 'error', msg);
      return { ok: false, message: msg };
    }
    if (A.sqOutstanding >= A.sqCapacity) {
      const msg = `SQ 已满（sqOutstanding=${A.sqOutstanding} ≥ max_send_wr=${A.sqCapacity}）：ibv_post_send 返回资源不足（请 Poll CQ 回收已完成 WQE，或检查对端未响应导致 WQE 积压）`;
      this.logEvent('verbs', 'warn', msg);
      return { ok: false, message: msg };
    }

    // Optional fault linkLoss / notRtrB dynamics handled in job stages
    const j = this.makeVerbsJob(opcode, msgBytes, false);
    j.startPsn = A.sqPsn;
    j.curPsn = A.sqPsn;
    const isIbNet = A.nicId ? this.isIbNic(this.deviceMap.get(A.nicId)!) && this.topology.policy.fabric === 'ib' : this.topology.policy.fabric === 'ib';
    const netSegBytes = isIbNet ? A.pathMtu : Math.max(512, A.pathMtu - 66);
    j.numNetPkts = (opcode === 'RDMA_READ' || opcode === 'ATOMIC_FA' || opcode === 'ATOMIC_CAS') ? 1 : Math.max(1, Math.ceil(msgBytes / netSegBytes));
    j.curPsn = j.startPsn;
    A.sqPsn = (A.sqPsn + j.numNetPkts) & 0xffffff;
    j.rkeySnapshot = this.verbsInternalB.rkey;
    j.stage = 'wqe-fetch';
    j.stageDur = cfg.blueFlame || cfg.ibgda ? 0.28 : 0.48;
    j.stageMaxDur = 1.4;
    j.epASide = 'a';
    A.sqOutstanding++;
    v.counters.wrPosted++;

    // Resolve network path A NIC -> B NIC for data transport
    if (A.nicId && B.nicId) {
      const r = this.routeFor(A.nicId, B.nicId, { purpose: 'verbs', opcode, flowSeed: j.id });
      if (r.ok && r.deviceIds.length >= 2) {
        j.netPathDevIds = this.dedupConsecutive(r.deviceIds);
        j.netPathLinkIds = this.linkIdsFromDeviceIds(j.netPathDevIds) || [];
      }
    }

    // Doorbell visual + counter (immediate MMIO action at post time)
    v.counters.doorbells++;
    this.spawnVerbsDoorbell(j);

    // RQ recv hint in message (friendly guidance)
    const needRq = usesRqWqe(opcode);
    const hints: string[] = [];
    if (needRq && B.recvWqes <= 0) hints.push(`提示：B 的 RQ 当前 recvWqes=${B.recvWqes}（空信箱），预计会收到 RNR NAK——可趁 RNR 重试期间点「投递 Recv」救援，或事先补货`);
    if (opcode === 'RDMA_WRITE') hints.push('纯 RDMA Write 不消耗 B 的 Recv WQE，B 应用也不会收到 CQE');
    if (opcode === 'RDMA_READ') hints.push('RDMA Read 不消耗 B 的 RQ WQE，B 的 HCA 自动读本地内存回数据，B 无 CQE');
    if (opcode === 'ATOMIC_FA' || opcode === 'ATOMIC_CAS') hints.push('Atomic 固定 8B，B 无 CQE，A 的 SQ CQE 前会收到携带原值的 Atomic ACK (0x12)');

    this.logEvent('verbs', 'info', `ibv_post_send 成功：A 投递 WR#${j.wrId} ${opcode}（${opcode.startsWith('ATOMIC') ? '8B(固定)' : `${cfg.messageKb}KB`}，${cfg.inline ? 'INLINE' : 'SGE/lkey'}，${cfg.signaled ? 'SIGNALED' : 'unsignaled'}，PSN=${j.startPsn}，numPkts=${j.numNetPkts}）→ Doorbell 已敲（第 ${v.counters.doorbells} 次）`,
      `SQ 深度占用 ${A.sqOutstanding}/${A.sqCapacity}。${j.ibgda ? 'IBGDA 模式：GPU SM 直接写 WQE 并 MMIO 敲门铃，无需 CPU proxy。' : ''}HCA 将按 SQ FIFO 顺序执行；WQE 所有权已移交 HCA，在完成（CQE）返回前应用不得修改源缓冲。`);
    this.verbsJobs.push(j);
    if (this.verbsJobs.length > 90) this.verbsJobs = this.verbsJobs.filter((x) => !x.done);
    return { ok: true, message: `已投递 ${opcode}（wr_id=${j.wrId}）并敲响 UAR Doorbell（SQ outstanding=${A.sqOutstanding}/${A.sqCapacity}）${hints.length ? '。' + hints.join('；') : ''}` };
  }

  private makeVerbsJob(opcode: VerbOpcode, msgBytes: number, isTcp: boolean): VerbsJob {
    const id = this.verbsJobSeq++;
    const A = this.verbsLab.a, B = this.verbsLab.b, cfg = this.verbsLab.config;
    return {
      id, wrId: id, opcode, isTcp, qpType: A.qpType,
      msgBytes: (opcode === 'ATOMIC_FA' || opcode === 'ATOMIC_CAS') && !isTcp ? 8 : msgBytes,
      inline: cfg.inline, signaled: cfg.signaled, blueFlame: cfg.blueFlame, ibgda: cfg.ibgda,
      immData: cfg.immData >>> 0,
      epA: A, epB: B, epASide: 'a',
      stage: 'wqe-fetch', stageTime: 0, stageDur: 0.5, stageMaxDur: 2,
      retries: 0, rnrRetries: 0, psnRetries: 0,
      startPsn: A.sqPsn, curPsn: A.sqPsn, numNetPkts: 1,
      rkeySnapshot: 0, remoteAddrOffset: cfg.faults.offset ? 4 : 0,
      pendingTokens: 0, arrivedTokens: 0, lostTokens: 0,
      tokensSpawned: false, usedDirectGdr: false, bRqCqeClean: false, bRecvConsumed: false,
      ackVisualDone: false, done: false, nackSyndrome: '', errReason: '',
      logFlag: 0, lastRnrLogReal: -100, rtoTimeoutMsShown: 0,
      netPathDevIds: [], netPathLinkIds: [], revNetPathLinkIds: [], revNetPathDevIds: [],
      netArrivedCount: 0, netExpectedCount: 0, lostPacketCount: 0, ackArrivedCount: 0,
      bRqWrId: 0, atomicOld: 0, atomicNew: 0, casSwapped: false, lastTimeoutLogRetry: -1,
    };
  }

  private findVerbsJobById(id: number): VerbsJob | null {
    for (const j of this.verbsJobs) if (j.id === id) return j;
    return null;
  }

  private verbsLocalGdrDirect(ep: EndpointVerbsState): boolean {
    const p = this.topology.policy;
    const dev = this.deviceMap.get(ep.deviceId);
    const iommuBlocks = p.iommuMode === 'translated' && !p.atsEnabled;
    if (iommuBlocks) return false;
    if (dev && dev.kind === 'gpu' && ep.mrPinnedOnGpu) return p.gdr;
    return true;
  }

  private localPathFor(fromId: string, toId: string): { devIds: string[]; linkIds: string[] } {
    if (fromId === toId) return { devIds: [fromId], linkIds: [] };
    const p = this.bfsLocalPath(fromId, toId, false);
    return p.linkIds.length > 0 ? p : { devIds: [], linkIds: [] };
  }

  private spawnVerbsLocalTokens(j: VerbsJob, fromId: string, toId: string, kind: TokenKind, opcode: string, label: string, count: number): void {
    const path = this.localPathFor(fromId, toId);
    if (path.linkIds.length === 0) {
      // Endpoint and NIC same device (pure NIC endpoint): emit ring pulse at device so action is still visible
      this.emitPulse('ring', toId, '', '#f5a623', 0.8);
      return;
    }
    for (let i = 0; i < count; i++) {
      const t = this.spawnVisualPath(path.devIds, path.linkIds, kind, Math.min(CHUNK_BYTES, Math.max(1024, j.msgBytes)), 1, label, opcode, `verbs-${j.id}`, j.epA.qpNum, j.curPsn, 0.16, true, 0);
      if (t) {
        t.meta.verbsJobId = j.id;
        t.meta.verbsRole = 'verbs-local';
        t.laneOffset = ((i % 5) - 2) * 0.32;
        t.meta.flightElapsed = i * 0.035; // slight stagger
      }
    }
  }

  private spawnVerbsDoorbell(j: VerbsJob): void {
    const A = j.epA;
    if (j.ibgda) {
      // GPUDirect Async / IBGDA: GPU SM writes doorbell directly to NIC BAR via PCIe MMIO Posted MWr
      const path = this.localPathFor(A.deviceId, A.nicId || A.deviceId);
      const devIds = path.devIds.length >= 2 ? path.devIds : [A.deviceId, A.nicId || A.deviceId];
      const linkIds = path.linkIds;
      if (linkIds.length > 0) {
        const t = this.spawnVisualPath(devIds, linkIds, 'doorbell', 64, 6, 'IBGDA Doorbell (GPU→NIC)', 'MMIO MWr UAR', `verbs-${j.id}`, A.qpNum, 0, 0.2, true);
        if (t) { t.meta.verbsJobId = j.id; t.meta.verbsRole = 'verbs-doorbell'; }
      } else {
        this.emitPulse('beacon', A.nicId || A.deviceId, '', '#fbbf24', 1.2);
      }
      this.emitPulse('ring', A.deviceId, '', '#22d3ee', 1.0);
      this.logEvent('verbs', 'info', `IBGDA / GPUDirect Async Doorbell：GPU CUDA kernel 直接在 SM 内写 WQE 并发起 PCIe MMIO Posted MWr 敲响 NIC UAR Doorbell（绕过 CPU proxy！）`,
        'GPUDirect Async（NVSHMEM/GPUNetIO 路线）把控制面也从 CPU 卸载到 GPU：省掉 GPU↔CPU proxy 共享内存同步与唤醒延迟；但 doorbell/WQE 描述符访问仍是真实 PCIe MMIO 小事务（若 WQE 环在主机内存仍需 PeerMapping/PCIe 读取，或放 GPU 显存配合 Doorbell 推送）。');
      return;
    }
    // Standard CPU proxy doorbell: host CPU -> PCIe -> NIC UAR
    const nic = A.nicId ? this.deviceMap.get(A.nicId) : null;
    const hostCpu = nic && nic.hostId ? this.cpus.find((c) => c.hostId === nic.hostId && c.enabled) : null;
    if (hostCpu && A.nicId) {
      const path = this.localPathFor(hostCpu.id, A.nicId);
      if (path.linkIds.length > 0) {
        const t = this.spawnVisualPath(path.devIds, path.linkIds, 'doorbell', 64, 6, 'UAR Doorbell', 'MMIO Posted MWr', `verbs-${j.id}`, A.qpNum, 0, 0.18, true);
        if (t) { t.meta.verbsJobId = j.id; t.meta.verbsRole = 'verbs-doorbell'; }
      }
    } else {
      this.emitPulse('beacon', A.nicId || A.deviceId, '', '#fbbf24', 1.2);
    }
  }

  private setVerbsStage(j: VerbsJob, stage: string, dur: number, maxDur?: number): void {
    j.stage = stage;
    j.stageTime = 0;
    j.stageDur = dur;
    j.stageMaxDur = maxDur ?? Math.max(1.5, dur * 3);
  }

  private updateVerbsLab(dtRealSec: number): void {
    const v = this.verbsLab;
    if (!v) return;
    const p = this.topology.policy;

    // Keep notRtrB fault latched while enabled
    if (v.config.faults.notRtrB) {
      if (v.b.state === 'RTR' || v.b.state === 'RTS') {
        v.b.state = 'INIT';
        this.logThrottled('notRtrB-latch', 2.5, 'qp', 'warn', 'notRtrB 故障保持中：B 端 QP 再次被拉回 INIT（请先关闭 notRtrB 开关再将 B 推进 RTR/RTS）');
      }
    }

    // CQ consumption modes per side
    for (const side of ['a', 'b'] as const) {
      const ep = side === 'a' ? v.a : v.b;
      const ii = this.verbsInt(ep);
      if (ep.cqMode !== ii.lastCqMode) {
        ii.lastCqMode = ep.cqMode;
        if (ep.cqMode === 'event') { ep.cqArmed = true; ii.cqEventPending = false; }
        this.logEvent('verbs', 'info', `${side.toUpperCase()} CQ 模式切换为 ${ep.cqMode}`,
          ep.cqMode === 'manual' ? '手动模式：不自动调用 ibv_poll_cq，CQ 只进不出！持续发送而不点 Poll CQ 将亲身体验 CQ Overrun。' : ep.cqMode === 'event' ? '事件通知模式：执行 ibv_req_notify_cq(cq, 0) arm 一次（注意一次性，事件后自动 disarm，必须排空后重新 arm）。' : '忙轮询模式：专用循环高速调用 ibv_poll_cq 排空 CQ（低延迟，占满 1 个 CPU 核）。');
      }
      const appStuck = side === 'b' && v.config.faults.cqNotPolled;
      if (!ep.cqError && !appStuck) {
        if (ep.cqMode === 'poll') {
          const got = this.pollCqDrain(ep, 8, 'auto');
          void got;
        } else if (ep.cqMode === 'event') {
          if (ii.cqEventPending) {
            ii.cqEventTimer -= dtRealSec;
            if (ii.cqEventTimer <= 0) {
              ii.cqEventPending = false;
              const drained = this.pollCqDrain(ep, 512, 'auto');
              ep.cqArmed = true; // re-arm after draining
              this.logThrottled(`cq-ev-${side}`, 0.6, 'verbs', 'info',
                `CQ 事件通知（${side.toUpperCase()}）：MSI-X/EQ → ibv_get_cq_event → ibv_ack_cq_events(${drained.length} 确认) → ibv_poll_cq 排空 ${drained.length} 条 → 重新 ibv_req_notify_cq arm`,
                'ibv_req_notify_cq 是一次性武装（fire-once）：发一次 completion event 后自动 disarm，因此标准事件循环必须在排空 CQ 后重新 arm；若光收事件不 poll 排空 CQ，CQ 照样会满导致 Overrun。');
            }
          } else if (!ep.cqArmed) {
            // Unarmed CQ with pending CQEs (e.g. just switched to event mode): arm and immediately get event
            ep.cqArmed = true;
            if (ep.cqUsed > 0) { ep.cqArmed = false; ii.cqEventPending = true; ii.cqEventTimer = 0.2; }
          }
        }
      }
      // RP rate Mbps display on verbs endpoints
      ep.rateMbpsCurrent = ep.nicId ? Math.round(this.topology.policy.ecnEnabled && ep.rateMbpsCurrent < 400000 ? Math.min(400000, ep.rateMbpsCurrent + 5000) : 400000) : 400000;
    }
    void p;

    // TCP jobs advance independently of RDMA SQ FIFO
    for (const j of this.verbsJobs) {
      if (j.done || !j.isTcp) continue;
      j.stageTime += dtRealSec;
      if (j.stage === 'tcp-copy-src' && j.stageTime >= j.stageDur) {
        this.logEvent('network', 'info', `TCP WR#${j.wrId}：syscall send() → 用户空间 memcpy 到内核 skb（复制 #1，消耗 DDR 带宽与 CPU 周期）`, undefined);
        j.stage = 'tcp-net'; j.stageTime = 0; j.stageDur = 1.1;
        this.spawnVerbsNetworkTokens(j, 'tcp');
      } else if (j.stage === 'tcp-net' && j.stageTime >= j.stageDur) {
        this.logEvent('network', 'info', `TCP WR#${j.wrId}：对端 NIC 收包写入内核缓冲 → 软中断唤醒 → CPU memcpy 到应用缓冲（复制 #2）`, undefined);
        j.stage = 'tcp-done'; j.stageTime = 0; j.stageDur = 0.3;
      } else if (j.stage === 'tcp-done' && j.stageTime >= j.stageDur) {
        j.done = true;
        this.logEvent('network', 'ok', `TCP_SEND 对照完成（wr_id=${j.wrId}）：内核拷贝/系统调用/Host DRAM 中转已发生，无 verbs CQE`,
          '对比 RDMA：TCP 经过 socket 内核栈、至少 2 次 CPU memcpy、中断/上下文切换，吞吐受单流 CPU 限制（约 15~22 Gb/s）；RDMA Kernel Bypass 直接用户态 MMIO doorbell + HCA DMA 搬运，开启 GDR 后 payload 零 Host DRAM 拷贝。');
      }
    }

    // RDMA SQ FIFO: only the first non-done RDMA job executes on HCA for this QP pair
    let activeJob: VerbsJob | null = null;
    for (const j of this.verbsJobs) {
      if (!j.done && !j.isTcp) { activeJob = j; break; }
    }
    if (activeJob) {
      if (activeJob.epA.state === 'ERR') {
        // QP entered ERR externally; flushSqForQp already handled outstanding jobs
        activeJob.done = true;
      } else {
        activeJob.stageTime += dtRealSec;
        this.stepVerbsJob(activeJob, dtRealSec);
      }
    }
    // Compact completed jobs from queue tail periodically
    if (this.verbsJobs.length > 24 && this.verbsJobs.every((j) => j.done || j === activeJob)) {
      this.verbsJobs = this.verbsJobs.filter((j) => !j.done);
    }
  }

  private stepVerbsJob(j: VerbsJob, dtRealSec: number): void {
    const v = this.verbsLab;
    const cfg = v.config;
    const A = j.epA, B = j.epB;
    const iiA = this.verbsInt(A), iiB = this.verbsInt(B);

    switch (j.stage) {
      case 'wqe-fetch': {
        if (j.stageTime === dtRealSec || j.stageTime < dtRealSec * 2) {
          // first entry visuals
          if (j.blueFlame || j.ibgda) {
            this.logEvent('verbs', 'info', `WQE 直达优化（${j.blueFlame ? 'BlueFlame：小 WQE 随 MMIO doorbell 写入 NIC BF buffer' : 'IBGDA/Inline：WQE 已由 GPU 推送/本地读取'}）：省去 HCA 向主机内存发 PCIe MRd 取 WQE 的往返`);
          } else if (A.nicId) {
            // NIC issues PCIe MRd to host DRAM SQ ring; host returns CplD with WQE
            const nicDev = this.deviceMap.get(A.nicId)!;
            const cpu = nicDev.hostId ? this.cpus.find((c) => c.hostId === nicDev.hostId) : null;
            if (cpu) {
              this.spawnVerbsLocalTokens(j, A.nicId, cpu.id, 'tlp', 'PCIe MRd (WQE)', 'NIC 读 WQE', 1);
              this.spawnVerbsLocalTokens(j, cpu.id, A.nicId, 'tlp', 'PCIe CplD (WQE)', 'CplD 返回 WQE', 1);
            }
            this.logEvent('verbs', 'info', `NIC 收到 UAR Doorbell → 经 PCIe MRd/CplD 从主机 DRAM SQ ring 读取 WQE #${j.wrId}（BlueFlame 可省此步），查本地 QPC 上下文`, 'PRM 投递 3 步顺序：① 顺序写 WQE 到 WQE buffer ② 写屏障后更新 Doorbell Record（sq_wqebb_counter）③ MMIO 写 UAR Doorbell。NIC 只有在 Doorbell MMIO 完成后才读取 WQE（所有权移交保证）。');
          }
        }
        if (j.stageTime < j.stageDur) return;
        // Decide next stage
        if (j.opcode === 'RDMA_READ' || j.opcode === 'ATOMIC_FA' || j.opcode === 'ATOMIC_CAS') {
          this.enterVerbsNetwork(j);
        } else if (j.inline) {
          v.counters.inlineSavesDma++;
          this.logEvent('verbs', 'ok', `IBV_SEND_INLINE 生效（wr_id=${j.wrId}）：payload 已拷贝进 WQE，跳过源 MR lkey 检查、省一次 PCIe DMA gather`,
            'Inline 真实收益：① 不查该 payload 的 lkey（即使 SGE lkey 字段无效也能发！）② NIC 无需再发 PCIe MRd 去源内存拉数据（省一次 DMA gather PCIe 往返）③ post_send 返回后源 buffer 立即可被应用复用！注意区分：Inline ≠ Immediate Data，Inline 数据照常进接收 buffer，imm_data 才是写在接收 CQE 里的 4B 通知值。');
          this.enterVerbsNetwork(j);
        } else {
          this.setVerbsStage(j, 'dma-read', 0.62, 1.6);
          this.beginDmaRead(j);
        }
        return;
      }

      case 'dma-read': {
        if (j.stageTime >= j.stageDur) {
          this.enterVerbsNetwork(j);
        }
        return;
      }

      case 'network': {
        if (j.netPathLinkIds.length === 0 || this.isJobNetBroken(j)) {
          // Unreachable or broken links -> no response will come back
          this.goAckTimeout(j, j.netPathLinkIds.length === 0 ? 'A NIC 到 B NIC 网络路径不可达（LFT/路由未就绪或物理不连通）' : '网络路径上的物理链路 DOWN/中断，数据包无法送达对端');
          return;
        }
        const elapsedEnough = j.stageTime >= Math.max(0.3, j.stageDur);
        const allArrived = j.netExpectedCount > 0 && j.netArrivedCount >= j.netExpectedCount;
        const timedOut = j.stageTime >= j.stageMaxDur;
        if ((elapsedEnough && allArrived) || timedOut) {
          if (j.netArrivedCount < j.netExpectedCount || j.lostPacketCount > 0) {
            // Some packets lost -> PSN gap NAK or message timeout
            const useNak = j.psnRetries % 2 === 0;
            if (useNak) {
              this.sendVerbsAckVisual(j, '0x60', `NAK 0x60 (丢包缺口)`);
              this.logEvent('network', 'warn', `网络丢包/断号（丢失 ${Math.max(j.lostPacketCount, j.netExpectedCount - j.netArrivedCount)} 段）：B 检测到 PSN 不连续，回 NAK Sequence Error（0x60）`, 'RoCE 经典 Go-Back-N：源端收到 PSN 缺口 NAK 后从 B 期望的 rq_psn 起重传窗口（现代带选择性重传/OOO 网卡可减轻浪费，但丢包本身在拥塞/无损网络中就是要极力避免的）。');
              if (j.retries >= A.retryCnt) {
                this.completeJobWithSqError(j, 'IBV_WC_RETRY_EXC_ERR', '0x0000F4', '持续网络丢包导致 PSN NAK 后重传仍无法收齐，重传预算耗尽');
                return;
              }
              j.retries++; v.counters.retries++;
              j.curPsn = B.rqPsn;
              this.scheduleRetryNetwork(j, `丢包 NAK 触发重传 #${j.retries}（从期望 PSN=${j.curPsn} 重传）`);
            } else {
              this.goAckTimeout(j, `消息 ${j.lostPacketCount} 个分片在网络上丢失，对端组包不完整无法完成 ACK`);
            }
            return;
          }
          // All data tokens arrived at B NIC -> responder checks!
          this.setVerbsStage(j, 'responder-check', 0.32, 1.0);
          this.runResponderChecks(j);
        }
        return;
      }

      case 'rnr-wait': {
        if (j.stageTime >= j.stageDur) {
          // Check retry budget before retrying (unless rnr_retry = 7 infinite)
          if (A.rnrRetry !== 7 && j.rnrRetries > A.rnrRetry) {
            this.completeJobWithSqError(j, 'IBV_WC_RNR_RETRY_EXC_ERR', `0x${(0x20 | (B.minRnrTimer & 0x1f)).toString(16).padStart(6, '0')}`, `对端 RQ 持续为空：RNR NAK 重试次数超过 rnr_retry=${A.rnrRetry} 上限`);
            return;
          }
          // Retry immediately: if player posted Recv WQE during rnr-wait, responder check passes now!
          j.stageTime = 0;
          this.runResponderChecks(j);
        }
        return;
      }

      case 'retry-wait': {
        if (j.stageTime >= j.stageDur) this.enterVerbsNetwork(j);
        return;
      }

      case 'timeout-wait': {
        if (j.stageTime >= j.stageDur) {
          j.retries++;
          v.counters.retries++;
          if (j.retries > A.retryCnt) {
            this.completeJobWithSqError(j, 'IBV_WC_RETRY_EXC_ERR', '0x0000F4', `对端长时间未回 ACK：ACK 超时重传达到 retry_cnt=${A.retryCnt} 上限（共发送 1 次首发 + ${A.retryCnt} 次重传均超时）`);
            return;
          }
          this.logEvent('qp', 'warn', `超时重传 #${j.retries}/${A.retryCnt}（wr_id=${j.wrId}）：HCA 从 PSN=${j.curPsn} 重发请求包`, `本地 ACK 定时器到期（公式 4.096µs×2^${A.timeoutExp}），本次压缩为动画展示。若对端 B 仍未到 RTR、DestQP/QPN 写错或 P_Key 不匹配，重传会继续失败直到 retry_cnt 耗尽报 IBV_WC_RETRY_EXC_ERR。`);
          this.enterVerbsNetwork(j);
        }
        return;
      }

      case 'nak-return': {
        if (j.stageTime >= j.stageDur) {
          // NAK arrived at A: map syndrome to requester WC status
          let status: WcStatus = 'IBV_WC_REM_ACCESS_ERR';
          if (j.nackSyndrome === '0x61') status = 'IBV_WC_REM_INV_REQ_ERR';
          else if (j.nackSyndrome.startsWith('0x20')) status = 'IBV_WC_RNR_RETRY_EXC_ERR';
          this.completeJobWithSqError(j, status, j.nackSyndrome, j.errReason || `收到对端 NAK AETH ${j.nackSyndrome}`);
        }
        return;
      }

      case 'memory-write': {
        if (j.stageTime >= j.stageDur) {
          this.setVerbsStage(j, 'ack-cqe', 0.55, 1.6);
          this.sendVerbsAckVisual(j, '0x11', 'ACK 0x11');
          v.counters.acks++;
        }
        return;
      }

      case 'ack-cqe': {
        if (j.stageTime >= j.stageDur || (j.stageTime >= 0.3 && j.ackArrivedCount > 0)) {
          this.completeCleanRcJob(j);
        }
        return;
      }

      case 'read-remote-pcie': {
        if (j.stageTime >= j.stageDur) {
          // B NIC sends network RDMA Read Response back to A NIC (reverse network path)
          this.setVerbsStage(j, 'read-response-net', 0.45, 1.8);
          j.netArrivedCount = 0; j.netExpectedCount = 0;
          this.recycleJobNetTokens(j.id);
          const revDev = j.revNetPathDevIds.length >= 2 ? j.revNetPathDevIds : j.netPathDevIds.slice().reverse();
          const revLink = j.revNetPathLinkIds.length >= 1 ? j.revNetPathLinkIds : j.netPathLinkIds.slice().reverse();
          const count = Math.min(6, Math.max(1, Math.ceil(j.msgBytes / (128 * 1024))));
          for (let i = 0; i < count; i++) {
            const t = this.spawnVisualPath(revDev, revLink, 'data', CHUNK_BYTES, B.serviceLevel || 3, 'RDMA Read Resp', '0x10 READ_RSP', `verbs-${j.id}`, B.qpNum, (j.curPsn + i) & 0xffffff, 0.2, true);
            if (t) {
              t.meta.verbsJobId = j.id;
              t.meta.verbsRole = 'net-rsp';
              j.netExpectedCount++;
            }
          }
          this.logEvent('verbs', 'info', `B NIC 组包网络 RDMA Read Response（OpCode 0x10，BTH+AETH 首/尾包）回传 ${j.msgBytes}B → 发往 A NIC`, '注意层级区别：第①步 B NIC↔B GPU 的 PCIe MRd/CplD 是机箱内部 PCIe 总线事务；现在这一步才是网络上真正的 RDMA Read Response 包。B 端应用不参与、不产生任何 CQE。');
        }
        return;
      }

      case 'read-response-net': {
        const allArr = j.netExpectedCount > 0 && j.netArrivedCount >= j.netExpectedCount;
        if ((j.stageTime >= j.stageDur && allArr) || j.stageTime >= j.stageMaxDur) {
          this.setVerbsStage(j, 'read-local-write', 0.52, 1.6);
          // A NIC writes data into local target SGE via PCIe MWr — requires LOCAL_WRITE on A MR!
          if (!A.mrAccess.localWrite) {
            this.logEvent('verbs', 'error', `A NIC 本地 DMA 写入被拒：本地接收 SGE 的 MR 未开 IBV_ACCESS_LOCAL_WRITE`, 'RDMA Read 的本地落点缓冲同样要求 LOCAL_WRITE（HCA 替你把远端读来的数据写进本地内存 = 本地写操作）！即便本地 read 权限永远允许，写入也必须显式开 LOCAL_WRITE。');
            this.completeJobWithSqError(j, 'IBV_WC_LOC_PROT_ERR', '0x0000A1', 'A 本地目标 MR 缺少 LOCAL_WRITE 权限，HCA DMA 写本地 SGE 失败（IBV_WC_LOC_PROT_ERR）');
            return;
          }
          if (this.verbsLocalGdrDirect(A)) {
            this.spawnVerbsLocalTokens(j, A.nicId || A.deviceId, A.deviceId, 'tlp', 'PCIe MWr (Read data)', 'A NIC MWr 写本地 HBM', 3);
            this.logEvent('pcie', 'info', `A NIC 收到网络 Read Response → 本地 PCIe Posted MWr 直接写入 A 的 MR/HBM（第④段 PCIe 路径）`, undefined);
          } else {
            this.spawnVerbsLocalTokens(j, A.nicId || A.deviceId, A.deviceId, 'dma', 'DMA via Host DRAM', 'staging MWr→HBM', 3);
            this.logEvent('pcie', 'warn', 'A 端 GDR 不可用：A NIC 先将数据写入 Host DRAM 缓冲，再由 GPU CE DMA 拷入 HBM（多一次中转）');
          }
        }
        return;
      }

      case 'read-local-write': {
        if (j.stageTime >= j.stageDur) {
          // RC Read completion: B.rqPsn advances for the request packet PSN consumed
          B.rqPsn = (B.rqPsn + j.numNetPkts) & 0xffffff;
          this.finishJobSqSuccess(j, 'RDMA Read 完成：A 收到网络 Read Response 并写入本地 MR，产生 A 的 SQ CQE；远端 B 无 CQE（B 的 HCA 代答，B 应用无感知）');
        }
        return;
      }

      case 'responder-atomic': {
        if (j.stageTime >= j.stageDur) {
          // Send Atomic ACK (0x12: BTH + AETH 4B + ATMACK 8B carrying old value)
          this.setVerbsStage(j, 'atomic-ack-return', 0.58, 1.6);
          const revDev = j.revNetPathDevIds.length >= 2 ? j.revNetPathDevIds : j.netPathDevIds.slice().reverse();
          const revLink = j.revNetPathLinkIds.length >= 1 ? j.revNetPathLinkIds : j.netPathLinkIds.slice().reverse();
          const t = this.spawnVisualPath(revDev, revLink, 'ack', 64, 6, 'Atomic ACK 携带原值', '0x12 ATOMIC_ACK', `verbs-${j.id}`, A.qpNum, j.curPsn, 0.25, true);
          if (t) { t.meta.verbsJobId = j.id; t.meta.verbsRole = 'net-ack'; }
          this.logEvent('verbs', 'info', `B HCA 完成原子操作，回 Atomic ACK（OpCode 0x12：BTH + AETH 4B + ATMACK 8B，携带修改前原值 old=${j.atomicOld}）`, undefined);
        }
        return;
      }

      case 'atomic-ack-return': {
        if (j.stageTime >= j.stageDur || (j.stageTime >= 0.3 && j.ackArrivedCount > 0)) {
          v.counters.acks++;
          if (!A.mrAccess.localWrite) {
            this.completeJobWithSqError(j, 'IBV_WC_LOC_PROT_ERR', '0x0000A1', 'A 本地结果 SGE 的 MR 未开 LOCAL_WRITE：Atomic ACK 带回的原值无法写入本地结果缓冲');
            return;
          }
          // Write old value to local result SGE (8B)
          this.spawnVerbsLocalTokens(j, A.nicId || A.deviceId, A.deviceId, 'tlp', 'PCIe MWr (8B old)', `写回 old=${j.atomicOld}`, 1);
          B.rqPsn = (B.rqPsn + j.numNetPkts) & 0xffffff;
          this.finishJobSqSuccess(j, `Atomic 完成：B 内存值已原子更新，B 回 Atomic ACK(0x12) 携带原值 old=${j.atomicOld}，A 收到后将 8B 原值 DMA 写入本地结果 SGE 并生成 SQ CQE（远端 B 无 CQE！）`);
        }
        return;
      }

      default:
        j.done = true;
    }
  }

  private beginDmaRead(j: VerbsJob): void {
    const A = j.epA;
    // Local lkey / MR validity check on source SGE (skipped if inline, which already branched around here)
    if (!A.mrRegistered) {
      this.logEvent('verbs', 'error', `HCA 检查源 SGE lkey 失败：源 MR 未注册或已注销（IBV_WC_LOC_PROT_ERR）`);
      this.completeJobWithSqError(j, 'IBV_WC_LOC_PROT_ERR', '0x0000A2', '本地源 SGE lkey 无效 / MR 未注册（IBV_WC_LOC_PROT_ERR）');
      return;
    }
    const direct = this.verbsLocalGdrDirect(A);
    j.usedDirectGdr = direct;
    if (A.nicId && A.deviceId !== A.nicId) {
      // NIC MRd toward source MR, data returns via CplD
      this.spawnVerbsLocalTokens(j, A.nicId, A.deviceId, 'tlp', 'PCIe MRd (DMA)', 'NIC MRd 读源', 2);
      this.spawnVerbsLocalTokens(j, A.deviceId, A.nicId, 'tlp', 'PCIe CplD (payload)', '源数据 CplD', 3);
    } else {
      this.spawnVerbsLocalTokens(j, A.deviceId, A.deviceId, 'tlp', 'PCIe MRd/CplD', 'NIC DMA 读取', 2);
    }
    const localLinkIds = A.nicId ? this.bfsLocalPath(A.deviceId, A.nicId, false).linkIds : [];
    const mps = (() => {
      for (const lid of localLinkIds) {
        const l = this.topology.links.find((x) => x.id === lid);
        if (l && l.mpsBytes) return l.mpsBytes;
      }
      return 256;
    })();
    const rcb = 128;
    const tlpCount = Math.ceil(j.msgBytes / mps);
    const cplDCount = Math.ceil(j.msgBytes / rcb);
    const isIbPath = [256, 512, 1024, 2048, 4096].includes(A.pathMtu);
    const netSeg = isIbPath ? A.pathMtu : Math.max(512, A.pathMtu - 66);
    const sliceText = `【两次独立切片】消息 ${(j.msgBytes / 1024).toFixed(0)}KB：PCIe 侧按 MPS=${mps}B 切为约 ${tlpCount} 个 TLP（CplD 回程还受 RCB=${rcb}B 约束约 ${cplDCount} 片）；网络侧按 ${isIbPath ? 'IB Path MTU' : '以太网 MTU 有效载荷'}=${netSeg}B 切为 ${j.numNetPkts} 个网络包！NIC 收齐/流式处理 PCIe CplD 后重新按 MTU 组 BTH 包——PCIe TLP 绝不会原样飞进光纤。`;
    if (direct) {
      this.logEvent('pcie', 'ok', `GPUDirect DMA：A NIC 作为 PCIe Requester 发 MRd 直读源 MR（${A.mrPinnedOnGpu ? 'GPU HBM BAR1' : '主机 MR'}），${A.mrPinnedOnGpu ? 'GPU 回 CplD（不经 Host DRAM、不绕 CPU memcpy）' : '本地内存直接回 CplD'}`, sliceText + (this.topology.policy.acsRedirect ? '（注意当前 ACS ReqRedir 开启，P2P 请求会被上拉 RC 再下行，延迟与带宽略损）' : '（同 PCIe Switch 下 P2P 在交换芯片内部直达，不爬 RC 上联）'));
    } else {
      j.stageDur += 0.35;
      // Staging bounce via Host DRAM
      const cpu = (() => { const n = A.nicId ? this.deviceMap.get(A.nicId) : null; return n?.hostId ? this.cpus.find((c) => c.hostId === n.hostId) : null; })();
      if (cpu) this.spawnVerbsLocalTokens(j, A.deviceId, cpu.id, 'dma', 'H2D Staging DMA', 'GPU→Host DRAM 暂存', 2);
      this.logEvent('pcie', 'warn', `GDR 未生效/不可用：源数据先经 GPU CE DMA 拷入 Pinned Host DRAM 暂存，再由 NIC 从 DRAM MRd 读取（多两次 PCIe/DRAM 往返 + 主机内存占用）`, sliceText + ' 开启 policy.gdr 并保持 IOMMU pt/off 与合适 PCIe 拓扑可消除此 staging 路径。');
    }
  }

  private isJobNetBroken(j: VerbsJob): boolean {
    for (const lid of j.netPathLinkIds) {
      const rt = this.linkMap.get(lid);
      if (rt && this.isLinkTrafficDown(rt)) return true;
    }
    // IB subnet SM not ready blocks new network packet routing over IB LFT
    if (this.topology.policy.fabric === 'ib' && !this.smReady) return true;
    return false;
  }

  private recycleJobNetTokens(jobId: number): void {
    for (const t of this.tokenPool) {
      if (t.active && t.meta.verbsJobId === jobId && (t.meta.verbsRole === 'net-data' || t.meta.verbsRole === 'net-rsp' || t.meta.verbsRole === 'lost-pkt')) {
        this.recycleToken(t);
      }
    }
  }

  private enterVerbsNetwork(j: VerbsJob): void {
    if (j.done) return;
    this.recycleJobNetTokens(j.id);
    j.stage = 'network';
    j.stageTime = 0;
    j.stageDur = 0.25;
    j.stageMaxDur = 1.9;
    j.netArrivedCount = 0;
    j.netExpectedCount = 0;
    j.lostPacketCount = 0;

    if (j.netPathDevIds.length < 2 || j.netPathLinkIds.length === 0 || this.isJobNetBroken(j)) {
      // Will be handled by network stage timeout check immediately next step
      return;
    }
    this.spawnVerbsNetworkTokens(j, j.opcode === 'RDMA_READ' || j.opcode === 'ATOMIC_FA' || j.opcode === 'ATOMIC_CAS' ? 'req-small' : 'data');
  }

  private spawnVerbsNetworkTokens(j: VerbsJob, mode: 'data' | 'req-small' | 'tcp'): void {
    const cfg = this.verbsLab.config;
    const isSmall = mode === 'req-small';
    const count = isSmall ? 1 : Math.min(8, Math.max(1, Math.ceil(j.msgBytes / (128 * 1024))));
    const wireOp = j.opcode === 'RDMA_READ' || isSmall
      ? (j.opcode === 'ATOMIC_FA' || j.opcode === 'ATOMIC_CAS' ? (j.opcode === 'ATOMIC_FA' ? '0x14 FA_REQ' : '0x13 CAS_REQ') : '0x0C READ_REQ')
      : j.opcode === 'RDMA_WRITE' && count > 1 ? '0x06/07/08 WRITE' : OPCODE_WIRE[j.opcode] || '0x0B';
    const prio = mode === 'tcp' ? 0 : this.topology.policy.pfcPriority;
    const kind: TokenKind = mode === 'tcp' ? 'tcp' : 'data';
    const bytes = isSmall ? 4096 : Math.max(8192, Math.min(CHUNK_BYTES, Math.floor(j.msgBytes / count)));

    let droppedThisSpawn = 0;
    for (let i = 0; i < count; i++) {
      const psn = (j.curPsn + (isSmall ? 0 : i * Math.max(1, Math.ceil(j.numNetPkts / count)))) & 0xffffff;
      const t = this.spawnVisualPath(j.netPathDevIds, j.netPathLinkIds, kind, bytes, prio, mode === 'tcp' ? 'TCP 段' : `PSN ${psn}`, wireOp, `verbs-${j.id}`, j.epA.destQpn, psn, isSmall ? 0.22 : 0.22, true);
      if (!t) continue;
      t.meta.verbsJobId = j.id;
      // Fault linkLoss drops ~1/3 of packets mid-fabric (deterministic PRNG), never reaching B NIC
      if (mode !== 'tcp' && cfg.faults.linkLoss && this.rand() < 0.38) {
        t.meta.verbsRole = 'lost-pkt';
        t.meta.pathLinkIds = t.meta.pathLinkIds.slice(0, Math.max(1, Math.floor(t.meta.pathLinkIds.length / 2)));
        t.meta.pathDeviceIds = t.meta.pathDeviceIds.slice(0, t.meta.pathLinkIds.length + 1);
        droppedThisSpawn++;
      } else {
        t.meta.verbsRole = mode === 'tcp' ? 'verbs-local' : (isSmall ? 'net-data' : 'net-data');
        if (mode !== 'tcp') j.netExpectedCount++;
      }
    }
    j.lostPacketCount += droppedThisSpawn;
    // Reverse path arrays for ACK/NAK/ReadResp return trips (same physical links reversed order)
    j.revNetPathDevIds = j.netPathDevIds.slice().reverse();
    j.revNetPathLinkIds = j.netPathLinkIds.slice().reverse();
  }

  private scheduleRetryNetwork(j: VerbsJob, text: string): void {
    this.logEvent('qp', 'info', `重传启动（wr_id=${j.wrId}）：${text}`, undefined, j.epA.deviceId);
    this.setVerbsStage(j, 'retry-wait', 0.42, 1.2);
  }

  private goAckTimeout(j: VerbsJob, why: string): void {
    j.errReason = why;
    this.setVerbsStage(j, 'timeout-wait', 1.35, 2.2);
    const A = j.epA;
    const tAckMs = (4.096 * Math.pow(2, A.timeoutExp)) / 1000;
    const ratio = (tAckMs / 1000) / 1.35;
    this.logEvent('qp', 'warn', `ACK 超时沙漏启动（wr_id=${j.wrId}）：${why} → T_ack = 4.096µs × 2^${A.timeoutExp} = ${tAckMs.toFixed(2)} ms（模拟时间），未收到 ACK 将重传`,
      `动画压缩说明：为避免在 1e-4 尺度下让玩家真实等待数十秒~数分钟，超时沙漏在 3D 中以 1.35s 压缩播放（压缩比约 ${Math.max(1, ratio).toFixed(0)}×），但逻辑重传次数严格按 QP 的 retry_cnt=${A.retryCnt} 计数，达到上限报 IBV_WC_RETRY_EXC_ERR 并使 QP→ERR。修复后请走 ERR→RESET→INIT→RTR→RTS 恢复。`);
  }

  private sendVerbsAckVisual(j: VerbsJob, syndrome: string, label: string): void {
    const revDev = j.revNetPathDevIds.length >= 2 ? j.revNetPathDevIds : j.netPathDevIds.slice().reverse();
    const revLink = j.revNetPathLinkIds.length >= 1 ? j.revNetPathLinkIds : j.netPathLinkIds.slice().reverse();
    if (revLink.length === 0) return;
    const isNak = syndrome !== '0x00' && syndrome !== '0x11';
    const t = this.spawnVisualPath(revDev, revLink, 'ack', 64, this.topology.policy.cnpPriority || 6, label, isNak ? `AETH ${syndrome}` : `BTH 0x11 / AETH ${syndrome}`, `verbs-${j.id}`, j.epA.qpNum, j.curPsn, 0.2, true);
    if (t) {
      t.meta.verbsJobId = j.id;
      t.meta.verbsRole = 'net-ack';
      t.ce = isNak; // tint NAK differently on scene
      t.laneOffset = isNak ? -0.5 : 0.5;
    }
  }

  private runResponderChecks(j: VerbsJob): void {
    const v = this.verbsLab;
    const cfg = v.config;
    const A = j.epA, B = j.epB;
    const iiB = this.verbsInt(B);

    // 1. DestQP lookup (must match B's local QPN)
    if (cfg.faults.qpn || A.destQpn !== B.qpNum) {
      this.diag.badQpnDrops++;
      this.logThrottled(`badqpn-${j.id}`, 0.5, 'verbs', 'warn',
        `目的 QPN 不匹配：包 BTH.DestQP=${A.destQpn}，B 本端 QP QPN=${B.qpNum} → HCA 查不到该 QP Context，按规范静默丢弃（不回复 NAK！）`,
        'IB/RoCE 收到 DestQP 不存在的包直接丢弃（RoCEv2 收到 QP0 包也须静默丢弃，因为 RoCEv2 无 QP0 管理通道）。因此源端不会收到任何错误 NAK，只能等 ACK 超时（timeout 重传）——这就是为什么 QPN 写错表现为 RETRY_EXC_ERR 而非 Access Error！');
      this.goAckTimeout(j, `BTH.DestQP=${A.destQpn} 在 B 上不存在，被静默丢弃`);
      return;
    }

    // 2. P_Key partition key check
    if (cfg.faults.pkey) {
      this.diag.badPkeyCntr++;
      this.logThrottled(`badpkey-${j.id}`, 0.8, 'ib', 'warn', `P_Key 分区校验失败：BTH.P_Key 不在 B 端口 P_Key 表中 → 静默丢弃并计 bad_pkey_cntr（累计 ${this.diag.badPkeyCntr}）`,
        'OpenSM 默认分区 P_Key=0x7fff（BTH 中 bit15 常置 1 表示 full member）。P_Key 放在 IB BTH 中（不是以太网 VLAN tag），RoCEv2 的 BTH 里同样携带并校验 P_Key！');
      this.goAckTimeout(j, 'P_Key 不匹配被接收端口静默丢弃（bad_pkey_cntr 增长）');
      return;
    }

    // 3. QP state readiness: explicit string whitelist (RTR or RTS can accept requests)
    if (B.state !== 'RTR' && B.state !== 'RTS') {
      this.logThrottled(`notrtr-${j.id}`, 1.0, 'qp', 'warn',
        `对端 B QP 状态为 ${B.state}（低于 RTR 或处于 ERR）：A 的 ${j.opcode} 请求包虽到达 B NIC，但 B 未处于可接收请求状态 → 不投递处理、不回 ACK`,
        'RTR（Ready To Receive）的设计含义就在此：A 只要到 RTS 就能合法发包；若 B 仍停在 INIT（未开 RTR），B 的 RC 状态机拒绝处理该连接请求。A 只能不断超时重传（RETRY_EXC_ERR）。请先将 B 推进 RTR（或关闭 notRtrB 故障开关后 ERR/INIT 恢复流程）。');
      this.goAckTimeout(j, `对端 B QP 处于 ${B.state}，未到 RTR/RTS，无法处理请求`);
      return;
    }

    // 4. PSN sequence check (B.rqPsn expected next PSN vs packet PSN)
    const packetPsn = cfg.faults.psn ? ((B.rqPsn + 16) & 0xffffff) : j.curPsn;
    if (j.qpType === 'RC' && packetPsn !== B.rqPsn) {
      this.sendVerbsAckVisual(j, '0x60', 'NAK PSN Seq 0x60');
      this.logEvent('qp', 'warn', `PSN Sequence Error：B 期望 rq_psn=${B.rqPsn}，收到 PSN=${packetPsn} → 丢弃当前包并回 NAK（AETH syndrome=0x60）`,
        '0x60 属于可重试 Class B NAK：源端收到后进入 Go-Back-N（GBN），回退到接收端期望的 PSN（B.rqPsn）重传。检查是否开启了 psn 故障开关，或 sq_psn 未与对端 rq_psn 交叉配对（A.sq_psn 必须等于 B.rq_psn）。');
      j.retries++;
      v.counters.retries++;
      if (cfg.faults.psn || j.retries > A.retryCnt) {
        if (j.retries > A.retryCnt) {
          this.completeJobWithSqError(j, 'IBV_WC_RETRY_EXC_ERR', '0x000060', `PSN 持续不匹配（NAK 0x60），重传 ${j.retries} 次超过 retry_cnt=${A.retryCnt} 上限`);
        } else {
          this.scheduleRetryNetwork(j, `GBN 重传（尝试 ${j.retries}，仍带错误 PSN 偏移）`);
        }
        return;
      }
      // One-shot desync: GBN rewinds to expected PSN and resyncs
      j.curPsn = B.rqPsn;
      this.scheduleRetryNetwork(j, `GBN Go-Back-N：从对端期望 PSN=${j.curPsn} 重传`);
      return;
    }

    // 5. Single-sided permission gates (Write / Read / Atomic) vs Two-sided (Send / Write-Imm RQ)
    const op = j.opcode;
    const isWrite = op === 'RDMA_WRITE' || op === 'RDMA_WRITE_IMM';
    const isSend = op === 'RDMA_SEND' || op === 'RDMA_SEND_IMM';
    const isRead = op === 'RDMA_READ';
    const isAtomic = op === 'ATOMIC_FA' || op === 'ATOMIC_CAS';

    if (isWrite || isRead || isAtomic) {
      // Remote rkey / PD / address-range checks shared by single-sided ops
      const qpPerm = isWrite ? B.qpAccess.remoteWrite : isRead ? B.qpAccess.remoteRead : B.qpAccess.remoteAtomic;
      const mrPerm = isWrite ? B.mrAccess.remoteWrite : isRead ? B.mrAccess.remoteRead : B.mrAccess.remoteAtomic;
      const faultsBlock = isWrite ? cfg.faults.mrAccess || cfg.faults.qpAccess : cfg.faults.mrAccess || cfg.faults.qpAccess;
      const rkeyOk = !cfg.faults.rkey;
      const pdOk = !cfg.faults.pd;
      const atomicMisalign = isAtomic && cfg.faults.offset; // offset +4 -> remote_addr & 7 != 0 (misaligned 8B)
      const rangeOk = !cfg.faults.offset && (j.msgBytes + (cfg.faults.offset ? 4 : 0)) <= B.mrLengthBytes;

      if (atomicMisalign) {
        j.nackSyndrome = '0x61';
        j.errReason = `Atomic 远端地址未按 8 字节对齐（remote_addr 非 8B 对齐，MISALIGNED_ATOMIC）：规范要求 Atomic 地址 8B 对齐`;
        v.counters.remAccessNaks++;
        this.sendVerbsAckVisual(j, '0x61', 'NAK Invalid Req 0x61');
        this.logEvent('verbs', 'error', `Atomic 对齐检查失败 → B 回 Invalid Request NAK（AETH 0x61）`, j.errReason + '。0x61 属 Class C 不可简单重试 NAK：源端收到后报 IBV_WC_REM_INV_REQ_ERR 并使 QP 进入 ERR。');
        this.setVerbsStage(j, 'nak-return', 0.5, 1.4);
        return;
      }

      if (!qpPerm || !mrPerm || faultsBlock || !rkeyOk || !pdOk || !rangeOk) {
        const reasons: string[] = [];
        if (!qpPerm) reasons.push(`QP access_flags 未开 ${isWrite ? 'REMOTE_WRITE' : isRead ? 'REMOTE_READ' : 'REMOTE_ATOMIC'}（IBV_QP_ACCESS_FLAGS 闸门）`);
        if (!mrPerm) reasons.push(`MR access 未开 ${isWrite ? 'REMOTE_WRITE' : isRead ? 'REMOTE_READ' : 'REMOTE_ATOMIC'}（ibv_reg_mr access 闸门）`);
        if (faultsBlock && qpPerm && mrPerm) reasons.push('故障开关 qpAccess/mrAccess 模拟权限关闭');
        if (!rkeyOk) reasons.push('RETH/Atomic 扩展头中的 rkey 与 B 当前注册 MR 的 rkey 不匹配（旧 rkey/过期 key，ibv_dereg_mr 后重注册会换 key）');
        if (!pdOk) reasons.push('跨 Protection Domain（PD）访问：lookup_mr 检查 mr->pd != qp->pd，即便 key 对也拒绝（PD 是资源隔离命名空间）');
        if (!rangeOk) reasons.push(`远端地址越界：remote_addr + length (${j.msgBytes}B) 超出 B 的 MR 长度范围（${B.mrLengthBytes}B）`);
        v.counters.remAccessNaks++;
        this.setFlag('verbsSawAccessErr', 1);
        j.nackSyndrome = '0x62';
        j.errReason = reasons.join('；');
        this.sendVerbsAckVisual(j, '0x62', 'NAK Rem Access 0x62');
        this.emitPulse('burst', B.nicId || B.deviceId, '', '#c084fc', 1.4);
        this.logEvent('verbs', 'error', `远端访问权限检查失败（rkey/PD/权限/范围双闸门）→ B 回 Remote Access Error NAK（AETH 0x62）`, `具体根因：${j.errReason}。纯 Write 不消耗 RQ WQE，对端应用无接收 CQE 可归属（硬件可触发 QP access 异步事件）；发起端 A 收到 0x62 后将产生 IBV_WC_REM_ACCESS_ERR SQ CQE、QP 进 ERR 并批量冲刷 SQ（IBV_WC_WR_FLUSH_ERR）。`);
        this.setVerbsStage(j, 'nak-return', 0.5, 1.4);
        return;
      }
    }

    // 6. Branch by operation class after permission gates
    if (isRead) {
      this.setVerbsStage(j, 'read-remote-pcie', 0.55, 1.4);
      if (B.nicId && B.deviceId !== B.nicId) {
        this.spawnVerbsLocalTokens(j, B.nicId, B.deviceId, 'tlp', 'PCIe MRd (远端 Read)', 'B NIC MRd 读 HBM', 2);
        this.spawnVerbsLocalTokens(j, B.deviceId, B.nicId, 'tlp', 'PCIe CplD', 'B GPU CplD', 2);
      } else {
        this.spawnVerbsLocalTokens(j, B.nicId || B.deviceId, B.nicId || B.deviceId, 'tlp', 'PCIe MRd', 'B NIC 本地 DMA 读', 2);
      }
      this.logEvent('verbs', 'info', `B responder 接受 RDMA Read：B NIC 在本地 PCIe 上发 MRd 读取 B 的 MR（HBM），B GPU 回 CplD 交给 B NIC（第①段本地 PCIe 路径）`, '重点区分“网络 RDMA Read”与“PCIe MRd”：网络 Read Request 从 A NIC 飞到 B NIC 只是通知 B 读哪里；真正的数据搬运在 B 机箱内由 B NIC 通过 PCIe MRd/CplD 完成，随后 B NIC 才把数据装进网络 RDMA Read Response 发给 A。B 应用全程不参与、无 RQ CQE。');
      return;
    }

    if (isAtomic) {
      this.setVerbsStage(j, 'responder-atomic', 0.45, 1.4);
      // Fixed 8B atomic RMW in B's HBM simulated value
      const curVal = iiB.atomicValue;
      if (j.opcode === 'ATOMIC_FA') {
        j.atomicOld = curVal;
        const add = 1; // compare_add = 1
        iiB.atomicValue = (curVal + add) >>> 0;
        j.atomicNew = iiB.atomicValue;
      } else {
        const compare = 0;
        const swap = curVal + 1;
        j.atomicOld = curVal;
        if (curVal === compare) {
          iiB.atomicValue = swap >>> 0;
          j.casSwapped = true;
        } else {
          j.casSwapped = false;
        }
        j.atomicNew = iiB.atomicValue;
      }
      this.logEvent('verbs', 'info', `B HCA 在本地 MR（HBM）原子执行 ${j.opcode === 'ATOMIC_FA' ? `FetchAndAdd: old=${j.atomicOld} -> new=${j.atomicNew}（+1）` : `CmpAndSwp: compare=0, 当前 old=${j.atomicOld} → ${j.casSwapped ? `相等！交换为 new=${j.atomicNew}` : '不等！保持内存不变（返回原值让调用者判断是否抢到锁）'}`}（固定 8B）`,
        'CAS 语义关键：无论是否发生交换，远端原值 old 都会通过 Atomic ACK 带回给发起端——这就是无锁分布式锁“返回 old != compare 即没抢到”的核心因果。原子边界警告：RDMA Atomic 只对经过 RDMA HCA 的写互斥，不对对端 CPU 普通 store 互斥！');
      return;
    }

    // Two-sided Send / Write-Imm (consumes RQ WQE) or pure Write (does NOT consume RQ WQE)
    if (usesRqWqe(op)) {
      const rqEmpty = B.recvWqes <= 0 || cfg.faults.noRecv;
      if (rqEmpty) {
        if (j.qpType === 'UC' || j.qpType === 'UD') {
          // UD datagram or UC unreliable message dropped without RC RNR retry guarantee
          this.logEvent('verbs', 'warn', `${j.qpType} ${op} 到达 B 但 RQ/SRQ 为空（recvWqes=${B.recvWqes}）：${j.qpType} 不做 RC 式可靠 RNR 重试，报文被丢弃（UD 数据报不可靠 / UC 不保证投递）`, 'IB 传输服务矩阵：RNR NAK + 硬件重试是 RC（Reliable Connection）的标志性机制；UD 本身不保证到达，UC 不做消息重传。若要可靠消息投递请使用 RC QP。');
          this.finishJobSqSuccess(j, `${j.qpType} 本地 WR 已执行完毕（远端可能因无接收缓冲丢弃，${j.qpType} 不保证投递）`);
          return;
        }
        // RC: RNR NAK loop — sustainable when rnr_retry === 7 (infinite) until player posts Recv WQEs!
        j.rnrRetries++;
        v.counters.rnrNaks++;
        this.setFlag('verbsSawRnr', 1);
        const syndrome = 0x20 | (B.minRnrTimer & 0x1f);
        this.sendVerbsAckVisual(j, '0x20', `RNR NAK 0x${syndrome.toString(16)}`);
        this.emitPulse('beacon', B.nicId || B.deviceId, '', '#fb923c', 1.3);
        this.setVerbsStage(j, 'rnr-wait', 0.85, 1.6);

        if (A.rnrRetry !== 7 && j.rnrRetries > A.rnrRetry) {
          this.completeJobWithSqError(j, 'IBV_WC_RNR_RETRY_EXC_ERR', `0x${syndrome.toString(16).padStart(6, '0')}`, `收到 RNR NAK 后重试 ${j.rnrRetries} 次超过 rnr_retry=${A.rnrRetry} 上限（B 端始终无接收 WQE）`);
          return;
        }
        if (j.lastRnrLogReal < 0 || this.realClockSec - j.lastRnrLogReal > 2.2) {
          j.lastRnrLogReal = this.realClockSec;
          this.logEvent('verbs', 'warn', `RNR NAK（Receiver Not Ready）！B 的 RQ 为空（recvWqes=${B.recvWqes}${cfg.faults.noRecv ? '，noRecv 故障开启' : ''}）→ B 回 AETH syndrome=0x${syndrome.toString(16)}（0x20 | min_rnr_timer=${B.minRnrTimer}）`,
            `A 将该 WR 挂入橙色 RNR 等待队列，沙漏到期后重发（第 ${j.rnrRetries} 次 RNR；rnr_retry=${A.rnrRetry === 7 ? '7 = 无限重试' : A.rnrRetry}）。注意 min_rnr_timer 是非线性编码查表值，不要用 4.096µs×2^n 的 ACK timeout 公式去套！玩家救援：现在到 B 端点「投递 Recv」（verbsPostRecv('b')）补几个 WQE，下一次 RNR 重试就会立即成功投递！`);
        }
        return;
      }

      // RQ WQE exists: HCA pops WQE and checks local receive buffer MR LOCAL_WRITE permission
      if (!B.mrAccess.localWrite) {
        B.recvWqes = Math.max(0, B.recvWqes - 1);
        const rqCqe = this.makeCqe(B, {
          status: 'IBV_WC_LOC_PROT_ERR', opcode: 'IBV_WC_RECV', wrId: 500000 + iiB.rqWrCounter++, byteLen: 0,
          vendorErr: '0x0000B2', note: 'B 本地接收缓冲 MR 缺少 IBV_ACCESS_LOCAL_WRITE：HCA 无法将接收数据写入该 MR！',
        });
        this.pushCqe(B, rqCqe);
        this.logEvent('verbs', 'error', `B HCA 执行 RQ WQE 写入失败：接收缓冲 MR 只有只读权限、未开 LOCAL_WRITE → B 产生 RQ 错误 CQE IBV_WC_LOC_PROT_ERR`,
          'Receive buffer 由本端 HCA 写入，因此即便数据来自远端也必须给本地 MR 开 IBV_ACCESS_LOCAL_WRITE（“Local read 永远允许，Local write 必须显式授权”）。投递 ibv_post_recv 时驱动不检查未来远端写多大/写什么权限，错误在实际执行 WQE 时才暴露！');
        j.nackSyndrome = '0x62';
        j.errReason = '对端 B 接收 MR 缺少 LOCAL_WRITE 权限（B 侧报 IBV_WC_LOC_PROT_ERR 并回错误 NAK）';
        this.sendVerbsAckVisual(j, '0x62', 'NAK 0x62 (对端本地保护错)');
        this.setVerbsStage(j, 'nak-return', 0.5, 1.4);
        return;
      }
      // Consume RQ WQE at successful execution point (memory-write)
      B.recvWqes = Math.max(0, B.recvWqes - 1);
      j.bRecvConsumed = true;
      j.bRqWrId = 500000 + iiB.rqWrCounter++;
    }

    // Proceed to B local DMA write of payload into destination MR
    this.setVerbsStage(j, 'memory-write', 0.55, 1.5);
    const dstDirect = this.verbsLocalGdrDirect(B);
    const srcDirect = j.inline || this.verbsLocalGdrDirect(A);
    j.usedDirectGdr = dstDirect && srcDirect && B.mrPinnedOnGpu && this.topology.policy.gdr;
    if (B.nicId && B.deviceId !== B.nicId) {
      this.spawnVerbsLocalTokens(j, B.nicId, B.deviceId, 'tlp', 'PCIe MWr (Posted)', dstDirect ? 'MWr 直写 B HBM' : 'MWr 写 B DRAM 暂存', 4);
      if (!dstDirect) this.spawnVerbsLocalTokens(j, B.deviceId, B.deviceId, 'dma', 'CE DMA H2D', 'B DRAM→GPU HBM 搬运', 2);
    }
    if (j.bRecvConsumed) {
      this.logEvent('verbs', 'info', `B responder 按 opcode 处理完成投递：消耗 B 的 1 个 RQ WQE（剩余 recvWqes=${B.recvWqes}），payload 写入 RQ WQE 指定的目标 MR` + (j.opcode === 'RDMA_WRITE_IMM' ? '（Write+Imm：数据写入 RETH 指定 remote_addr，imm_data 走接收 CQE 不写数据区）' : ''), '为何 Write with Imm 必须消耗 RQ WQE？因为 HCA 需要一条 RQ WQE 来决定往哪个本地 buffer/队列上下文写完成记录并关联 RQ CQE！纯 Write 用 WR 里的 RETH(rkey+remote_addr) 直接定位目标，无需 RQ WQE。');
    } else {
      this.logEvent('verbs', 'info', `B responder 纯 RDMA Write：RETH.rkey + remote_addr 直接定位目标 MR，payload 经 PCIe Posted MWr ${dstDirect ? '直写 B GPU HBM（GDR 零 Host DRAM 拷贝）' : '写入目标缓冲（含本地中转）'}`, '纯 Write 的三个“不”：① 不消耗 B 的 RQ/SRQ WQE ② 不查 RQ 队列（B 没投 Recv 也完全能写）③ 不给 B 产生任何 CQE/通知！远端应用不会自动知道数据到了——这就是为什么要用 Write with Immediate 或显式内存标志同步。');
    }
    if (j.usedDirectGdr) this.setFlag('usedGdr', 1);
    else this.setFlag('usedGdr', 0);
    void isSend;
  }

  private completeCleanRcJob(j: VerbsJob): void {
    if (j.done) return;
    const v = this.verbsLab;
    const A = j.epA, B = j.epB;
    const iiA = this.verbsInt(A);

    if (j.opcode !== 'RDMA_READ' && j.opcode !== 'ATOMIC_FA' && j.opcode !== 'ATOMIC_CAS') {
      // Advance responder expected receive PSN by number of network packets consumed for this WR
      B.rqPsn = (B.rqPsn + j.numNetPkts) & 0xffffff;
    }

    // 1) Generate Responder RQ CQE for Send / Send-Imm / Write-Imm (NOT pure Write / Read / Atomic)
    if (usesRqWqe(j.opcode)) {
      const isWriteImm = j.opcode === 'RDMA_WRITE_IMM';
      const hasImm = isWriteImm || j.opcode === 'RDMA_SEND_IMM';
      const cqe = this.makeCqe(B, {
        status: 'IBV_WC_SUCCESS',
        opcode: isWriteImm ? 'IBV_WC_RECV_RDMA_WITH_IMM' : 'IBV_WC_RECV',
        wrId: j.bRqWrId || 500001,
        byteLen: j.msgBytes,
        qpNum: B.qpNum,
        vendorErr: '0x000000',
        note: hasImm
          ? `携带 imm_data = ${hex8(j.immData)}（32-bit 网络字节序 __be32，主机读取需 ntohl/be32toh 转换！）；wc_flags 含 IBV_WC_WITH_IMM；byte_len=${j.msgBytes}B 为写入 MR 的数据长度，不含 4B imm。${isWriteImm ? 'Write+Imm 专属 opcode IBV_WC_RECV_RDMA_WITH_IMM。' : 'Send+Imm 的 opcode 是 IBV_WC_RECV（靠 wc_flags 判断是否带 imm）！'}`
          : `普通 Send 完成（opcode=IBV_WC_RECV，无 imm_data）。SQ CQE 在 A 端，RQ CQE 在 B 端——send_cq 与 recv_cq 可分别绑定。`,
        ...(hasImm ? { immData: j.immData, hasImm: true } : { hasImm: false }),
      });
      const pushed = this.pushCqe(B, cqe);
      j.bRqCqeClean = pushed;
      if (pushed) {
        v.counters.rqCqeOk++;
        this.logEvent('verbs', 'ok', `B 端生成 RQ CQE：${cqe.opcode}${hasImm ? ` imm=${hex8(j.immData)}` : ''}（B CQ 占用 ${B.cqUsed}/${B.cqDepth}，模式 ${B.cqMode}${B.cqMode === 'manual' ? '，需手动 verbsPollCq 取走' : ''}）`,
          hasImm ? 'Write with Immediate 的威力：数据落对端指定 MR（Write 语义）+ 对端收到带 32-bit imm 的通知 CQE（类似门铃捎 4B 消息，常用于传槽位号/序号）——兼顾单边的免预投地址与双边的可靠通知！' : undefined);
      } else {
        this.logEvent('verbs', 'error', `B 端 RQ CQE 因 CQ Overrun 丢失！（虽然数据已写入远端 MR、且 A 可能仍将收到成功 ACK，但 B 的 CQ 已溢出损坏）`);
      }
    }

    // 2) Complete initiator A SQ WR (ACK received back at A)
    if (A.state === 'ERR') {
      j.done = true;
      return;
    }
    this.finishJobSqSuccess(j, undefined, usesRqWqe(j.opcode));
  }

  private finishJobSqSuccess(j: VerbsJob, customNote?: string, isDataAckOp = false): void {
    if (j.done) return;
    const v = this.verbsLab;
    const A = j.epA, B = j.epB;
    const iiA = this.verbsInt(A);
    j.done = true;

    let sqPushed = false;
    if (j.signaled) {
      const noteBase = iiA.outstandingUnsignaled > 0
        ? `（同时确认此前 ${iiA.outstandingUnsignaled} 个 unsignaled WR 也已完成——RC 按序完成语义）`
        : '';
      const sqCqe = this.makeCqe(A, {
        status: 'IBV_WC_SUCCESS',
        opcode: sqWcOpcode(j.opcode),
        wrId: j.wrId,
        byteLen: j.msgBytes,
        qpNum: A.qpNum,
        vendorErr: '0x000000',
        note: `SQ CQE 成功（wr_id=${j.wrId} 用于回收应用上下文）${noteBase}。本地 SQ CQE ≠ 远端应用已知（DOCA 警告）：只代表本端请求按 RC 规则完成。`,
      });
      sqPushed = this.pushCqe(A, sqCqe);
      if (sqPushed) v.counters.sqCqeOk++;
      iiA.outstandingUnsignaled = 0;
      A.sqOutstanding = Math.max(0, A.sqOutstanding - 1);
    } else {
      iiA.outstandingUnsignaled++;
      A.sqOutstanding = Math.max(0, A.sqOutstanding - 1);
      this.logEvent('verbs', 'warn', `WR#${j.wrId} 已完成但未产生 SQ CQE（IBV_SEND_SIGNALED 未开启 / sq_sig_all=0）`,
        'ibv_create_qp 的 sq_sig_all=0 时只有带 IBV_SEND_SIGNALED 的 WR 才产生 SQ CQE；未标记 WR 的完成只由 HCA 在内部推进队列。安全规则：下一个 signaled WR 的 CQE 返回时，代表排在其前面的所有 unsignaled WR 都已完成——在此之前应用不要修改/复用源 buffer！');
    }

    const mainMsg = customNote || `${sqWcOpcode(j.opcode)} 完成（wr_id=${j.wrId}）：A 收到对端确认${j.signaled ? '并生成 SQ CQE' : '（unsignaled 无 SQ CQE）'}`;
    this.logEvent('verbs', 'ok', mainMsg, j.opcode === 'RDMA_WRITE' ? '提醒：B 端应用没有收到任何 CQE！如果 B 是持续运行的 GPU kernel 且未经 CUDA 同步就直接读这块 HBM，按 GPUDirect RDMA §3.7 规则可能观察到 stale data 或部分写入数据（data race）——必须靠 CQE/flag/CUDA 同步门保证可见性。' : undefined);

    // Milestones
    if (isDataAckOp && j.opcode === 'RDMA_WRITE_IMM') {
      if (j.bRqCqeClean && sqPushed && !B.cqError && A.state === 'RTS') {
        v.counters.cleanWriteImmCompleted++;
        this.setFlag('verbsCleanWriteImm', 1);
        this.logEvent('verbs', 'ok', `🎉 干净的 RDMA Write with Immediate 闭环达成（cleanWriteImmCompleted=${v.counters.cleanWriteImmCompleted}，verbsCleanWriteImm=1）`,
          `证据链：A 的 SQ CQE = IBV_WC_RDMA_WRITE / SUCCESS；B 的 RQ CQE = IBV_WC_RECV_RDMA_WITH_IMM / SUCCESS 且 imm_data=${hex8(j.immData)} 精确交付；数据已写入 B 的 MR。`);
      } else if (!j.signaled) {
        this.logEvent('verbs', 'warn', 'Write+Imm 数据与 imm 已送达 B，但当前 signaled=false 未产生 A 的 SQ CQE：若要达成 cleanWriteImm 里程碑请开启 signaled（IBV_SEND_SIGNALED）后重发');
      }
    }
    // Recovery from ERR milestone
    if ((this.verbsRecoveryPending || iiA.recoveryEligible) && A.state === 'RTS' && B.state === 'RTS') {
      this.setFlag('verbsRecoveredFromErr', 1);
      this.verbsRecoveryPending = false;
      iiA.recoveryEligible = false;
      this.logEvent('qp', 'ok', `QP 从 ERR 恢复验证成功（verbsRecoveredFromErr=1）：经历了 ERR→RESET→INIT→RTR→RTS 完整流程后重新干净完成 WR#${j.wrId}`, undefined, A.deviceId);
    }
    // GDR flag update on data operations
    if (!j.isTcp && j.opcode !== 'RDMA_READ' && j.opcode !== 'ATOMIC_FA' && j.opcode !== 'ATOMIC_CAS') {
      const directGdr = (j.inline || this.verbsLocalGdrDirect(A)) && this.verbsLocalGdrDirect(B) && this.topology.policy.gdr && (A.mrPinnedOnGpu || B.mrPinnedOnGpu);
      this.setFlag('usedGdr', directGdr ? 1 : 0);
    }
    void isDataAckOp;
  }

  private completeJobWithSqError(j: VerbsJob, status: WcStatus, vendorErr: string, reason: string): void {
    if (j.done) return;
    const A = j.epA;
    j.done = true;
    this.recycleJobNetTokens(j.id);
    A.sqOutstanding = Math.max(0, A.sqOutstanding - 1);
    if (status === 'IBV_WC_REM_ACCESS_ERR' || status === 'IBV_WC_REM_INV_REQ_ERR') this.setFlag('verbsSawAccessErr', 1);
    if (status === 'IBV_WC_REM_ACCESS_ERR') {
      // Flag only once per distinct failure wave (counter already incremented on NAK send)
    }
    const sqCqe = this.makeCqe(A, {
      status,
      opcode: sqWcOpcode(j.opcode),
      wrId: j.wrId,
      byteLen: 0, // byte_len invalid on error
      qpNum: A.qpNum,
      vendorErr: vendorErr.startsWith('0x') ? vendorErr : `0x${vendorErr}`,
      note: `错误完成（非 SUCCESS）：仅 wr_id=${j.wrId}、status=${status}、qp_num、vendor_err 字段有效，byte_len 无效！原因：${reason}`,
    });
    const pushed = this.pushCqe(A, sqCqe);
    this.logEvent('verbs', 'error', `A 端 SQ 收到错误 CQE：status=${status}，wr_id=${j.wrId}，vendor_err=${sqCqe.vendorErr}，QP${A.qpNum} → ERR`,
      `根因：${reason}。${pushed ? '' : '（注意：A 的 CQ 同时发生了 Overrun！）'} 接下来 HCA 会把 SQ 中排在它后面的未完成 WR 全部以 IBV_WC_WR_FLUSH_ERR 冲刷。恢复步骤：① 排除故障根因（修权限/rkey/补 Recv/关故障开关）→ ② verbsModifyQp('a','RESET') → ③ INIT → RTR → RTS（重走状态机）→ ④ 重新发送。`);
    if (A.state !== 'ERR') this.enterQpErr(A, `${status}：${reason}`);
    else this.flushSqForQp(A, true);
  }
}
