/**
 * GameController — single bridge between the simulation engine, Three.js scene, audio,
 * local persistence, mission rules and React HUD.
 *
 * Loop cadence:
 *  - engine.update / scene.render run at fixed 60Hz simulation / display cadence (no React involvement);
 *  - UiSnapshot is republished at ~5Hz and immediately after discrete user actions via useSyncExternalStore.
 */
import type {
  AccessFlags, AppMode, BenchmarkRow, ConditionMetric, Device, DeviceDetail, DeviceKind, EventLogEntry,
  FabricKind, GamePhase, InteractionMode, LayerVisibility, Link, LinkDetail, LinkMedium, MissionDefinition,
  MissionRecord, MissionRuntime, NetworkPolicy, ObjectiveProgress, PacketInspection, PresetParams, QPState,
  Quality, SceneUiState, Topology, TopologyCapacitySummary, TopologyIssue, TopologyPattern, TutorialState,
  UiSnapshot, VerbFaultKind, VerbOpcode, VerbsLabConfig, ToastMessage, TimeSample,
} from './model';
import type {
  CollectiveStartOptions, FabricApplyOptions, IGameController, ISceneManager, ISimEngine, P2pStartOptions, ValidationMetrics,
} from './contracts';
import { GameStateMachine } from './state';
import { AudioSystem } from './audio';
import { storage } from './storage';
import * as topo from './sim/topology';
import { MISSIONS, stripMissionOrdinal } from './content/missions';
import { heroPartKeyForDevice, variantKeyForDeviceModel, explodeLayerKeysForDevice, getExplodedPartSpec } from './content/explodedParts';
import { LESSONS, LESSON_DONE_STORAGE_KEY, PRACTICE_MASTERY_STORAGE_KEY, buildLessonTopology, evaluateLessonCondition, getLessonById } from './content/lessons';
import type { LessonAction, LessonEvalContext } from './content/lessons';
import type { LessonRuntimeSnapshot, PracticeMasteryEntry } from './model';

const SAVE_KEY = 'fabric-lab-progress-v1';
const TOPOLOGY_SLOTS_KEY = 'fabric-lab-topologies-v1';
const MISSION_FLAG_KEYS = [
  'smSweepDone', 'oobDone', 'qpBothRts', 'verbsCleanWriteImm', 'verbsSawRnr', 'verbsSawAccessErr',
  'verbsRecoveredFromErr', 'inspectedHeader', 'diagScanned', 'faultsFixed', 'usedGdr', 'usedP2p', 'usedNvlsOrSharp',
];

export const DEFAULT_POLICY: NetworkPolicy = {
  fabric: 'ib',
  gdr: true,
  pxn: true,
  pxnLevel: 2,
  nvls: true,
  sharp: false,
  acsRedirect: false,
  iommuMode: 'pt',
  virtualMachine: false,
  atsEnabled: false,
  rcP2pSupported: true,
  smEnabled: true,
  routing: 'ecmp',
  qpPerConn: 1,
  hashSeedPerTier: false,
  superNicReorder: false,
  pfcEnabled: true,
  ecnEnabled: true,
  ibCcaEnabled: false,
  ccEnabled: true,
  cnpBlocked: false,
  kminMb: 1,
  kmaxMb: 8,
  pmax: 0.2,
  xoffMb: 20,
  xonMb: 10,
  gAlpha: 1 / 64,
  cnpIntervalUs: 50,
  ibMtu: 4096,
  ethMtu: 9000,
  dscp: 26,
  pfcPriority: 3,
  cnpPriority: 6,
  qpType: 'RC',
  backgroundLoad: 0,
  incast: false,
  topoAwareRankMap: true,
  collectiveAlgo: 'ring',
  ncclProto: 'Simple',
  messageMb: 64,
};

interface SavedSlotEntry { name: string; savedAt: number; data: string }
type SlotMap = Record<string, SavedSlotEntry>;
interface ProgressSave { missionRecords: Record<string, MissionRecord>; quality?: Quality }

const FLAG_FOR_METRIC: Partial<Record<ConditionMetric, string>> = {
  'flag.smSweepDone': 'smSweepDone',
  'flag.oobDone': 'oobDone',
  'flag.qpBothRts': 'qpBothRts',
  'flag.verbsCleanWriteImm': 'verbsCleanWriteImm',
  'flag.verbsSawRnr': 'verbsSawRnr',
  'flag.verbsSawAccessErr': 'verbsSawAccessErr',
  'flag.verbsRecoveredFromErr': 'verbsRecoveredFromErr',
  'flag.inspectedHeader': 'inspectedHeader',
  'flag.diagScanned': 'diagScanned',
  'flag.faultsFixed': 'faultsFixed',
  'flag.usedGdr': 'usedGdr',
  'flag.usedP2p': 'usedP2p',
  'flag.usedNvlsOrSharp': 'usedNvlsOrSharp',
};

const VAL_KEY_FOR_METRIC: Partial<Record<ConditionMetric, keyof ValidationMetrics>> = {
  'val.goodputGBs': 'goodputGBs',
  'val.p2pGoodputGBs': 'p2pGoodputGBs',
  'val.gdrGoodputGBs': 'gdrGoodputGBs',
  'val.gdrPayloadShare': 'gdrPayloadShare',
  'val.hostStagingRatio': 'hostStagingRatio',
  'val.pcieDirectFraction': 'pcieDirectFraction',
  'val.jainFairness': 'jainFairness',
  'val.mmr': 'mmr',
  'val.victimFairSharePct': 'victimFairSharePct',
  'val.pfcPausePerSimSec': 'pfcPausePerSimSec',
  'val.cnpPerSimSec': 'cnpPerSimSec',
  'val.maxQueueMb': 'maxQueueMb',
  'val.retransPct': 'retransPct',
  'val.algbwGBs': 'algbwGBs',
  'val.busbwGBs': 'busbwGBs',
  'val.wireGBs': 'wireGBs',
  'val.wireReductionRatio': 'wireReductionRatio',
  'val.stepTimeMs': 'stepTimeMs',
  'val.smOccupancyPct': 'smOccupancyPct',
  'val.slowestRankRatio': 'slowestRankRatio',
  'val.costCredits': 'costCredits',
  'val.gpuCount': 'gpuCount',
  'val.unhealthyLinks': 'unhealthyLinks',
  'val.crossLeafTrafficRatio': 'crossLeafTrafficRatio',
};

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function safeUnsubscribe(): () => void { return () => undefined; }

function makeUid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.floor(performance.now() * 1000 % 1e6).toString(36)}-${Math.floor((crypto.getRandomValues(new Uint32Array(1))[0] ?? 1) % 1e5).toString(36)}`;
}

function hex(n: number, width: number): string {
  return Math.max(0, Math.floor(n)).toString(16).padStart(width, '0');
}

function defaultDeviceFromKind(id: string, label: string, kind: DeviceKind, hostId: string | null, fabric: FabricKind): Device {
  const isSwitch = topo.isExternalSwitch(kind);
  const isNic = kind === 'nic';
  const isGpu = kind === 'gpu';
  return {
    id, label, kind, hostId, numa: 0, rail: 0,
    pos: { x: 0, y: 1, z: 0 },
    bdf: kind === 'gpu' || isNic || kind === 'cpu' || kind === 'pcieSwitch' || kind === 'storage' ? `0000:${hex(0x20 + (id.length * 7) % 150, 2)}:00.0` : undefined,
    model: isGpu ? 'H100 SXM Accelerator' : kind === 'cpu' ? 'Xeon / EPYC Socket + RC' : kind === 'pcieSwitch' ? 'PCIe Gen5 Switch ASIC'
      : kind === 'nvSwitch' ? 'NVSwitch Gen3 ASIC' : isNic ? 'ConnectX-7 / BlueField HCA' : kind === 'ibLeaf' ? 'Quantum-2 IB Leaf'
      : kind === 'ibSpine' ? 'Quantum-2 IB Spine' : kind === 'ethLeaf' ? 'Spectrum RoCE Leaf' : kind === 'ethSpine' ? 'Spectrum RoCE Spine'
      : kind === 'storage' ? 'NVMe-oF Storage Array' : 'OpenSM Control Node',
    guid: hex((id.length * 2654435761) >>> 0, 16).slice(0, 16),
    lid: fabric === 'ib' ? 0xffff : 0,
    gid: 'fe80::202:b3ff:fe00:1',
    ip: isNic ? `10.10.40.${(id.length * 13) % 230 + 2}` : '',
    mac: isNic || isSwitch ? `0a:11:22:33:${hex(id.length, 2)}:${hex(label.length, 2)}` : '',
    qpBase: 256 + id.length * 32,
    nvlinkGen: kind === 'nvSwitch' || isGpu ? 4 : 0,
    pcieGen: 5,
    pcieLanes: 16,
    memoryGb: isGpu ? 80 : kind === 'cpu' ? 512 : 0,
    nicRole: isNic ? 'hca' : 'none',
    sharpCapable: kind === 'ibLeaf' || kind === 'ibSpine',
    atsCapable: isNic,
    enabled: true,
    portCount: kind === 'ibSpine' || kind === 'ethSpine' ? 64 : isSwitch ? 64 : isNic ? 1 : 0,
    cost: kind === 'ibSpine' || kind === 'ethSpine' ? 34 : isSwitch ? 22 : 10,
  };
}

function normalizeTopology(input: Topology): Topology {
  const raw = deepClone(input);
  const fabric: FabricKind = raw.policy?.fabric ?? 'ib';
  const policy: NetworkPolicy = { ...DEFAULT_POLICY, ...(raw.policy ?? {}) };
  const hosts = Array.isArray(raw.hosts) ? raw.hosts : [];
  const knownHosts = new Set(hosts.map((h) => h.id));
  const devicesRaw = Array.isArray(raw.devices) ? raw.devices : [];
  const ids = new Set<string>();
  const devices: Device[] = [];
  for (const partial of devicesRaw) {
    if (!partial || typeof partial.id !== 'string' || ids.has(partial.id)) continue;
    ids.add(partial.id);
    const def = defaultDeviceFromKind(partial.id, partial.label || partial.id, partial.kind || 'gpu', partial.hostId ?? null, fabric);
    const d: Device = { ...def, ...partial };
    d.pos = d.pos && Number.isFinite(d.pos.x) && Number.isFinite(d.pos.z) ? d.pos : { x: 0, y: 1, z: 0 };
    devices.push(d);
    if (d.hostId && !knownHosts.has(d.hostId)) {
      knownHosts.add(d.hostId);
      hosts.push({ id: d.hostId, label: d.hostId.toUpperCase(), model: 'Custom Server Chassis', formFactor: 'sxm', pos: { x: d.pos.x, z: d.pos.z }, numaNodes: 2 });
    }
  }
  const links: Link[] = [];
  const linkIds = new Set<string>();
  for (const l of Array.isArray(raw.links) ? raw.links : []) {
    if (!l || typeof l.id !== 'string' || linkIds.has(l.id) || !ids.has(l.a) || !ids.has(l.b) || l.a === l.b) continue;
    linkIds.add(l.id);
    links.push({
      ...l,
      mpsBytes: l.mpsBytes ?? 256,
      mtuBytes: l.mtuBytes ?? (fabric === 'ib' ? policy.ibMtu : policy.ethMtu),
      status: l.status ?? 'up',
      health: l.health ?? 1,
      ber: l.ber ?? 1e-12,
      priority: l.priority ?? policy.pfcPriority,
      vl: l.vl ?? 0,
      layer: l.layer ?? 'internal',
      tier: l.tier ?? 0,
      lanes: l.lanes ?? 1,
      speedGbps: l.speedGbps ?? 400,
      medium: l.medium || 'eth',
    });
  }
  return topo.layoutTopology({ id: raw.id || 'custom', name: raw.name || 'Imported Topology', hosts, devices, links, policy });
}

export class GameController implements IGameController {
  private readonly scene: ISceneManager;
  private readonly engine: ISimEngine;
  private readonly audio: AudioSystem;
  private readonly fsm = new GameStateMachine();
  private readonly listeners = new Set<() => void>();
  private readonly sceneUi: SceneUiState;

  private topology: Topology;
  private topologyVersion = 1;
  private topologySummary: TopologyCapacitySummary;
  private topologyIssues: TopologyIssue[];
  private mode: AppMode = 'sandbox';
  private missionId = MISSIONS[0]?.id ?? 'm1-pcie-p2p';
  private missionRuntime: MissionRuntime;
  private resultModal: UiSnapshot['resultModal'] = null;
  private missionRecords: Record<string, MissionRecord> = {};
  private sandboxTopologyChosen = false;

  private simPaused = false;
  private timeScale = 1;
  private quality: Quality = 'high';
  private layerVisibility: LayerVisibility = {
    links: true, labels: true, packets: true, feedbackPackets: false, chassisRoof: true, queues: true, flowRibbons: true, internals: true,
  };
  private heatmapMode: UiSnapshot['heatmapMode'] = 'flow';
  private soloFlowId: string | null = null;
  private followSoloParticle = false;
  private autoRotate = false;
  private tutorial: TutorialState = { active: false, stepIndex: 0, steps: [] };
  private tutorialGdrOffSeen = false;

  private selection: UiSnapshot['selection'] = {
    deviceId: null, linkId: null, packetId: null, interactionMode: 'inspect',
    pendingConnectSourceId: null, pendingLinkMedium: 'auto', focusHostId: null, chasePacketId: null,
  };
  private linkSpec: { speedGbps?: number; lanes?: number; pcieGen?: 4 | 5 | 6 | 7 } = {};
  private linkSpecSpeedExplicit = false;
  private lessonState: { active: boolean; lessonId: string | null; stepIndex: number; completedLesson: boolean } = { active: false, lessonId: null, stepIndex: 0, completedLesson: false };
  private completedLessonsSet = new Set<string>(storage.get<string[]>(LESSON_DONE_STORAGE_KEY, []));
  private lessonTargets: Record<string, string> = {};
  private lessonSignals: Record<string, number> = {};
  private lessonCliHistory: string[] = [];
  private lessonCheckAccum = 0;
  private practiceMastery: Record<string, PracticeMasteryEntry> = storage.get<Record<string, PracticeMasteryEntry>>(PRACTICE_MASTERY_STORAGE_KEY, {});
  private explodeState: UiSnapshot['explode'] = { deviceId: null, open: false, amount: 0, partKey: null };

  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private localFlags: Record<string, number> = {};
  private lastValidationMetrics: ValidationMetrics | null = null;
  private benchmarkRows: BenchmarkRow[] = [];
  private terminalHistory: { cmd: string; output: string }[] = [];
  private toasts: ToastMessage[] = [];
  private toastExpiry = new Map<number, number>();
  private toastSeq = 1;
  private toastLastText = '';
  private toastLastAt = 0;

  private validation = { active: false, label: '', progress: 0, elapsed: 0, duration: 6 };
  private validationSaved: { incast: boolean; backgroundLoad: number; timeScale: number; simPaused: boolean } | null = null;
  private missionCheckAccum = 0;
  private missionAutoWinHold = 0;
  private missionAutoWinDone = false;
  private uiEmitAccum = 0;
  private derivedRefreshAccum = 0;
  private attractRestartAccum = 0;
  private lastDiagProgress = 0;
  private lastCleanWriteImm = 0;
  private everFaultSeen = false;
  private lastPacketCache: PacketInspection | null = null;
  private disposed = false;

  private snapshot!: UiSnapshot;

  constructor(scene: ISceneManager, engine: ISimEngine, audio: AudioSystem) {
    this.scene = scene;
    this.engine = engine;
    this.audio = audio;

    const saved = storage.get<ProgressSave>(SAVE_KEY, { missionRecords: {} });
    if (saved && typeof saved === 'object' && saved.missionRecords && typeof saved.missionRecords === 'object') {
      this.missionRecords = saved.missionRecords;
      if (saved.quality === 'low' || saved.quality === 'medium' || saved.quality === 'high') this.quality = saved.quality;
    }

    const firstMission = MISSIONS[0];
    this.missionRuntime = {
      missionId: this.missionId, status: 'active', elapsedRealSec: 0, hintsUsed: 0,
      objectives: [], failureReason: '', score: 0, stars: 0,
    };
    this.topology = topo.createPreset('cluster-ib-clos', { nodeCount: 4, gpusPerNode: 4, networkSpeedGbps: 400, oversubscription: 2 });
    this.topologySummary = topo.computeTopologyCapacity(this.topology);
    this.topologyIssues = topo.validateTopology(this.topology);

    this.sceneUi = {
      selectedDeviceId: null, selectedLinkId: null, selectedPacketId: null, interactionMode: 'inspect',
      pendingConnectSourceId: null, focusHostId: null, chasePacketId: null, autoRotate: true,
      layerVisibility: this.layerVisibility, heatmapMode: this.heatmapMode,
      explodeDeviceId: null, explodeOpen: false, explodeAmount: 0, explodePartKey: null, soloFlowId: null,
      particleFlowScale: 1, followSoloParticle: false,
    };
    void firstMission;
    this.loadTopologyIntoWorld(this.topology, true);
    this.scene.setAutoRotate(true);
    this.startAttractTraffic();
    this.rebuildSnapshot();
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('pointerdown', this.onWindowPointerDownCapture, true);
  }

  private lastSelectPointerDownAt = 0;
  private readonly onWindowPointerDownCapture = (e: PointerEvent): void => {
    const t = e.target as HTMLElement | null;
    if (t && typeof t.closest === 'function' && t.closest('select')) this.lastSelectPointerDownAt = performance.now();
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  getUiSnapshot = (): UiSnapshot => this.snapshot;
  getTopology = (): Topology => this.topology;

  /* ===================== Loop hooks (called by boot.ts) ===================== */

  update(dtRealSec: number): void {
    if (this.disposed) return;
    const phase = this.fsm.state;
    const attract = phase === 'title';
    const simRunning = attract || (phase === 'playing' && !this.simPaused) || this.validation.active;

    if (simRunning) {
      const effectiveScale = this.engine.baseSimScale * this.timeScale;
      this.engine.update(dtRealSec, effectiveScale);
    }

    if (attract) {
      this.attractRestartAccum += dtRealSec;
      if (this.attractRestartAccum > 14) {
        this.attractRestartAccum = 0;
        this.engine.startCollective({ algo: 'ring', messageMb: 32 });
      }
    }

    if (phase === 'playing' && this.mode === 'mission') {
      this.missionRuntime.elapsedRealSec += dtRealSec;
      this.missionCheckAccum += dtRealSec;
      if (this.missionCheckAccum >= 0.15) {
        const step = this.missionCheckAccum;
        this.missionCheckAccum = 0;
        this.refreshMissionProgress(step);
      }
    }

    if (this.lessonState.active) {
      this.lessonCheckAccum += dtRealSec;
      if (this.lessonCheckAccum >= 0.2) {
        this.lessonCheckAccum = 0;
        this.checkLessonProgress();
      }
    }

    if (this.validation.active) {
      this.validation.elapsed += dtRealSec;
      this.validation.progress = Math.min(1, this.validation.elapsed / Math.max(0.5, this.validation.duration));
      if (this.validation.elapsed >= this.validation.duration) this.finishValidation(true);
    }

    // SM sweep / diagnosis state transitions
    const diag = this.engine.getDiagnosisState();
    if (this.lastDiagProgress > 0 && this.lastDiagProgress < 1 && diag.progress >= 1) {
      this.localFlags.diagScanned = 1;
      this.engine.setFlag('diagScanned', 1);
      this.pushToast('诊断扫描完成：报告已生成，可在诊断面板查看', 'success');
      this.audio.sfx('pickup');
      this.bumpTopologyMeta();
      this.rebuildSnapshot();
    } else if (this.lastDiagProgress > 0 && this.lastDiagProgress < 1) {
      this.derivedRefreshAccum += dtRealSec;
    }
    this.lastDiagProgress = diag.progress;

    const cleanCount = this.engine.getVerbsState().counters.cleanWriteImmCompleted;
    if (cleanCount > this.lastCleanWriteImm) {
      this.lastCleanWriteImm = cleanCount;
      this.audio.sfx('pickup');
      this.pushToast('RDMA Write + Immediate 干净完成：远端收到带 imm_data 的 RQ CQE，本端收到 SQ CQE', 'success');
      this.rebuildSnapshot();
    }

    if (this.toastExpiry.size > 0) {
      const now = performance.now();
      const expired: number[] = [];
      for (const [id, expiry] of this.toastExpiry) if (now >= expiry) expired.push(id);
      if (expired.length > 0) {
        const set = new Set(expired);
        this.toasts = this.toasts.filter((t) => !set.has(t.id));
        for (const id of expired) this.toastExpiry.delete(id);
        this.rebuildSnapshot();
      }
    }

    this.uiEmitAccum += dtRealSec;
    if (this.uiEmitAccum >= 0.2) {
      this.uiEmitAccum = 0;
      this.derivedRefreshAccum += 0.2;
      if (this.derivedRefreshAccum >= 1) {
        this.derivedRefreshAccum = 0;
        this.topologyIssues = topo.validateTopology(this.topology);
        this.topologySummary = topo.computeTopologyCapacity(this.topology);
      }
      this.updateTutorialProgress();
      this.rebuildSnapshot();
    }
  }

  render(dtRealSec: number): void {
    if (this.disposed) return;
    this.sceneUi.selectedDeviceId = this.selection.deviceId;
    this.sceneUi.selectedLinkId = this.selection.linkId;
    this.sceneUi.selectedPacketId = this.selection.packetId;
    this.sceneUi.interactionMode = this.selection.interactionMode;
    this.sceneUi.pendingConnectSourceId = this.selection.pendingConnectSourceId;
    this.sceneUi.focusHostId = this.selection.focusHostId;
    this.sceneUi.chasePacketId = this.selection.chasePacketId;
    this.sceneUi.autoRotate = this.autoRotate && this.fsm.state === 'title';
    this.sceneUi.layerVisibility = this.layerVisibility;
    this.sceneUi.heatmapMode = this.heatmapMode;
    this.sceneUi.explodeDeviceId = this.explodeState.deviceId;
    this.sceneUi.explodeOpen = this.explodeState.open;
    this.sceneUi.explodeAmount = this.explodeState.amount;
    this.sceneUi.explodePartKey = this.explodeState.partKey;
    this.sceneUi.soloFlowId = this.soloFlowId;
    this.sceneUi.particleFlowScale = (this.simPaused || this.fsm.state === 'paused') ? 0 : this.timeScale;
    this.sceneUi.followSoloParticle = this.followSoloParticle && Boolean(this.soloFlowId);
    this.sceneUi.coachFocusDeviceIds = this.computeLessonFocusIds();
    this.scene.render(dtRealSec, this.engine.getRenderState(), this.sceneUi);
  }

  getProbe = (): { x: number; y: number; z: number } => this.scene.getProbe();

  /* ===================== Internal helpers ===================== */

  private emit(): void {
    if (this.disposed) return;
    this.rebuildSnapshot();
  }

  private transition(target: 'title' | 'playing' | 'paused' | 'gameover'): void {
    if (this.fsm.state !== target) this.fsm.transition(target);
  }

  private bumpTopologyMeta(): void {
    this.topologyVersion++;
    this.topology = this.engine.topology || this.topology;
    this.topologySummary = topo.computeTopologyCapacity(this.topology);
    this.topologyIssues = topo.validateTopology(this.topology);
  }

  private loadTopologyIntoWorld(next: Topology, resetCamera: boolean, freshLoad = true): void {
    this.engine.stopAllTraffic();
    this.engine.clearEvents();
    this.topology = next;
    (this.engine.setTopology as (t: Topology, o?: { preservePolicy?: boolean; freshLoad?: boolean }) => void).call(
      this.engine, this.topology, { preservePolicy: true, freshLoad },
    );
    Object.assign(this.engine.topology.policy, next.policy);
    this.topology = this.engine.topology || this.topology;
    this.scene.setTopology(this.topology, resetCamera);
    this.resetExplode();
    this.soloFlowId = null;
    this.followSoloParticle = false;
    this.selection.deviceId = null;
    this.selection.linkId = null;
    this.selection.packetId = null;
    this.selection.pendingConnectSourceId = null;
    this.selection.chasePacketId = null;
    this.selection.focusHostId = null;
    this.engine.verbsResetAll({ silent: true });
    this.lastPacketCache = null;
    this.lastValidationMetrics = null;
    this.benchmarkRows = [];
    this.lastCleanWriteImm = this.engine.getVerbsState().counters.cleanWriteImmCompleted;
    this.bumpTopologyMeta();
  }

  private startAttractTraffic(): void {
    this.simPaused = false;
    this.timeScale = 1;
    const gpus = this.topology.devices.filter((d) => d.kind === 'gpu');
    if (gpus.length >= 2) {
      for (let i = 0; i < Math.min(5, Math.floor(gpus.length / 2)); i++) {
        const a = gpus[i];
        const b = gpus[(i + Math.floor(gpus.length / 2)) % gpus.length];
        if (a && b && a.id !== b.id) {
          this.engine.startP2p({ srcId: a.id, dstId: b.id, opcode: 'RDMA_WRITE', continuous: true, label: '背景梯度流' });
        }
      }
    }
    this.engine.startCollective({ algo: 'ring', messageMb: 64 });
  }

  private pushToast(text: string, tone: ToastMessage['tone'] = 'info'): void {
    if (!text) return;
    const now = performance.now();
    if (text === this.toastLastText && now - this.toastLastAt < 1500) return;
    this.toastLastText = text;
    this.toastLastAt = now;
    const id = this.toastSeq++;
    this.toasts = [...this.toasts.slice(-4), { id, text, tone }];
    this.toastExpiry.set(id, now + (tone === 'error' ? 6200 : 4300));
    for (const fn of this.listeners) fn(); // notify without full snapshot rebuild? rebuild to be consistent
    this.rebuildSnapshot();
  }

  private pushUndo(): void {
    try {
      this.undoStack.push(JSON.stringify(this.topology));
      if (this.undoStack.length > 30) this.undoStack.shift();
      this.redoStack = [];
    } catch { /* storage snapshot non-fatal */ }
  }

  private restoreFromJson(json: string): void {
    const parsed = JSON.parse(json) as Topology;
    const next = normalizeTopology(parsed);
    this.loadTopologyIntoWorld(next, false);
  }

  private resetFlags(): void {
    this.localFlags = {};
    for (const k of MISSION_FLAG_KEYS) this.engine.setFlag(k, 0);
  }

  private countUnhealthyLinks(): number {
    return this.topology.links.filter((l) => l.status !== 'up' || l.health < 0.99 || (l.ber ?? 0) > 1e-6).length;
  }

  private activeMissionDef(): MissionDefinition | undefined {
    return MISSIONS.find((m) => m.id === this.missionId) ?? MISSIONS[0];
  }

  private readMetric(metric: ConditionMetric): { value: number; hasData: boolean } {
    // Pure live topology quantities reflect current hardware immediately (never stuck at 待验收 after user edits links)
    if (metric === 'val.gpuCount') return { value: this.topologySummary.gpuCount, hasData: true };
    if (metric === 'val.costCredits') return { value: this.topologySummary.costCredits, hasData: true };
    if (metric === 'val.unhealthyLinks') return { value: this.countUnhealthyLinks(), hasData: true };
    if (metric === 'val.oversubscriptionWorst') {
      const w = this.topologySummary.oversubscriptionWorst;
      return { value: Number.isFinite(w) ? w : 0, hasData: true };
    }
    const p = this.topology.policy;
    if (metric.startsWith('policy.')) {
      switch (metric) {
        case 'policy.gdr': return { value: p.gdr ? 1 : 0, hasData: true };
        case 'policy.pxn': return { value: p.pxn ? 1 : 0, hasData: true };
        case 'policy.nvls': return { value: p.nvls ? 1 : 0, hasData: true };
        case 'policy.sharp': return { value: p.sharp ? 1 : 0, hasData: true };
        case 'policy.pfcEnabled': return { value: p.pfcEnabled ? 1 : 0, hasData: true };
        case 'policy.ecnEnabled': return { value: p.ecnEnabled ? 1 : 0, hasData: true };
        case 'policy.ccEnabled': return { value: p.ccEnabled ? 1 : 0, hasData: true };
        case 'policy.smEnabled': return { value: p.smEnabled ? 1 : 0, hasData: true };
        case 'policy.superNicReorder': return { value: p.superNicReorder ? 1 : 0, hasData: true };
        case 'policy.qpPerConn': return { value: p.qpPerConn, hasData: true };
        case 'policy.routingEnhanced': return { value: p.routing === 'ecmp' ? 0 : 1, hasData: true };
        case 'policy.atsEnabled': return { value: p.atsEnabled ? 1 : 0, hasData: true };
        default: return { value: 0, hasData: true };
      }
    }
    if (metric.startsWith('live.')) {
      const s = this.engine.getStats();
      switch (metric) {
        case 'live.goodputGBs': return { value: s.goodputGBs, hasData: true };
        case 'live.jainFairness': return { value: s.jainFairness, hasData: true };
        case 'live.pfcPausePerSimSec': return { value: s.pfcPausePerSimSec, hasData: true };
        case 'live.cnpPerSimSec': return { value: s.cnpPerSimSec, hasData: true };
        case 'live.maxQueueMb': return { value: s.maxQueueMb, hasData: true };
        case 'live.retransPct': return { value: s.retransPct, hasData: true };
        default: return { value: 0, hasData: true };
      }
    }
    if (metric.startsWith('flag.')) {
      const flags = { ...this.engine.getFlags(), ...this.localFlags };
      if (metric === 'flag.qpBothRts') {
        const v = this.engine.getVerbsState();
        if (v.a.state === 'RTS' && v.b.state === 'RTS') return { value: 1, hasData: true };
      }
      if (metric === 'flag.oobDone' && this.engine.getVerbsState().oobExchanged) return { value: 1, hasData: true };
      if (metric === 'flag.faultsFixed') {
        return { value: this.countUnhealthyLinks() === 0 && (this.everFaultSeen || flags.faultsFixed) ? 1 : 0, hasData: true };
      }
      const key = FLAG_FOR_METRIC[metric] ?? metric.slice(5);
      return { value: flags[key] ? 1 : 0, hasData: true };
    }
    const key = VAL_KEY_FOR_METRIC[metric];
    const liveMetrics = this.validation.active ? this.engine.getValidationMetrics() : null;
    if (key) {
      if (liveMetrics) {
        const v = liveMetrics[key];
        return { value: typeof v === 'number' && Number.isFinite(v) ? v : 0, hasData: true };
      }
      if (this.lastValidationMetrics) {
        const v = this.lastValidationMetrics[key];
        return { value: typeof v === 'number' ? v : 0, hasData: true };
      }
    }
    return { value: 0, hasData: false };
  }

  private evaluateObjectives(): ObjectiveProgress[] {
    const def = this.activeMissionDef();
    if (!def) return [];
    return def.objectives.map((cond) => {
      const { value, hasData } = this.readMetric(cond.metric);
      let passed = false;
      if (cond.scope !== 'validation' || hasData) {
        if (cond.op === '>=') passed = value >= cond.target - 1e-6;
        else if (cond.op === '<=') passed = value <= cond.target + 1e-6;
        else passed = Math.abs(value - cond.target) < 1e-6;
      }
      return {
        metric: cond.metric, label: cond.label, current: Number(value.toFixed(3)), target: cond.target,
        op: cond.op, unit: cond.unit ?? '', passed, scope: cond.scope, hasData,
      };
    });
  }

  private refreshMissionProgress(stepSec: number): void {
    const def = this.activeMissionDef();
    if (!def) return;
    const objectives = this.evaluateObjectives();
    this.missionRuntime.objectives = objectives;

    const milestoneOnly = def.validation.kind === 'verbs' || def.validation.kind === 'none';
    if (milestoneOnly && !this.validation.active && !this.missionAutoWinDone) {
      if (objectives.length > 0 && objectives.every((o) => o.passed)) {
        this.missionAutoWinHold += stepSec;
        if (this.missionAutoWinHold >= 0.75) {
          this.missionAutoWinDone = true; // auto-celebrate once per attempt; manual validation button still reopens result
          this.triggerVictory();
        }
      } else {
        this.missionAutoWinHold = 0;
      }
    }
  }

  private computeScore(victory: boolean): { score: number; stars: number } {
    if (!victory) return { score: 0, stars: 0 };
    const passedBonus = this.missionRuntime.objectives.filter((o) => o.passed).length * 120;
    const cleanBonus = Math.max(0, 3 - this.missionRuntime.hintsUsed) * 90;
    const costBonus = (() => {
      const def = this.activeMissionDef();
      if (!def?.costBudget) return 0;
      const ratio = Math.max(0, Math.min(1, (def.costBudget - this.topologySummary.costCredits) / def.costBudget));
      return Math.round(ratio * 320);
    })();
    const score = 600 + passedBonus + cleanBonus + costBonus;
    const stars = this.missionRuntime.hintsUsed === 0 ? 3 : this.missionRuntime.hintsUsed <= 2 ? 2 : 1;
    return { score, stars };
  }

  private triggerVictory(): void {
    if (this.fsm.state !== 'playing') return;
    if (this.validation.active) this.finishValidation(false, true);
    this.missionRuntime.objectives = this.evaluateObjectives();
    this.missionRuntime.status = 'success';
    this.missionRuntime.failureReason = '';
    const { score, stars } = this.computeScore(true);
    this.missionRuntime.score = score;
    this.missionRuntime.stars = stars;
    const prev = this.missionRecords[this.missionId];
    this.missionRecords[this.missionId] = {
      completed: true,
      stars: Math.max(stars, prev?.stars ?? 0),
      bestScore: Math.max(score, prev?.bestScore ?? 0),
    };
    storage.set(SAVE_KEY, { missionRecords: this.missionRecords, quality: this.quality } satisfies ProgressSave);
    const def = this.activeMissionDef();
    this.resultModal = {
      outcome: 'victory',
      title: `验收通过 · ${def?.title ?? ''}`,
      subtitle: `网络工程师验收通过 · 得分 ${score} · 获得 ${stars} 星`,
      score, stars,
      lessons: def?.knowledge ?? [],
      objectives: this.missionRuntime.objectives,
    };
    this.transition('gameover');
    this.audio.sfx('win');
    this.emit();
  }

  private triggerFailure(reason: string, objectives: ObjectiveProgress[]): void {
    if (this.fsm.state !== 'playing') return;
    this.missionRuntime.status = 'failed';
    this.missionRuntime.failureReason = reason;
    this.missionRuntime.score = 0;
    this.missionRuntime.stars = 0;
    const def = this.activeMissionDef();
    this.resultModal = {
      outcome: 'failure',
      title: `验收未达标 · ${stripMissionOrdinal(def?.title ?? '')}`,
      subtitle: reason,
      score: 0, stars: 0,
      lessons: (def?.hints ?? []).slice(0, 2),
      objectives,
    };
    this.transition('gameover');
    this.audio.sfx('lose');
    this.emit();
  }

  /* ===================== Phase / navigation ===================== */

  enterPlay = (mode: AppMode, missionId?: string): void => {
    this.audio.startMusic();
    if (mode === 'mission') {
      const targetId = missionId ?? this.firstUnfinishedMissionId();
      this.loadMission(targetId);
    } else {
      if (!this.sandboxTopologyChosen) {
        const sandboxTopo = topo.createPreset('two-node-roce', { gpusPerNode: 4 });
        this.loadTopologyIntoWorld(sandboxTopo, true);
      }
      this.mode = 'sandbox';
      this.simPaused = false;
      this.resultModal = null;
      this.autoRotate = false;
      this.scene.setAutoRotate(false);
      if (this.fsm.state !== 'playing') this.transition('playing');
      this.audio.sfx('ui');
      this.emit();
    }
  };

  private firstUnfinishedMissionId(): string {
    for (const m of MISSIONS) if (!this.missionRecords[m.id]?.completed) return m.id;
    return MISSIONS[0]?.id ?? this.missionId;
  }

  pauseGame = (): void => {
    if (this.fsm.state !== 'playing') return;
    this.transition('paused');
    this.audio.sfx('ui');
    this.emit();
  };

  resumeGame = (): void => {
    if (this.fsm.state !== 'paused') return;
    this.transition('playing');
    this.audio.sfx('ui');
    this.emit();
  };

  exitToTitle = (): void => {
    if (this.fsm.state === 'title') return;
    if (this.validation.active) this.finishValidation(false, true);
    if (this.fsm.state === 'paused') this.transition('title');
    else this.transition('title');
    this.mode = 'sandbox';
    this.sandboxTopologyChosen = false;
    this.resultModal = null;
    this.tutorial.active = false;
    this.selection.focusHostId = null;
    const attract = topo.createPreset('cluster-ib-clos', { nodeCount: 4, gpusPerNode: 4, networkSpeedGbps: 400, oversubscription: 2 });
    this.loadTopologyIntoWorld(attract, true);
    this.autoRotate = true;
    this.scene.setAutoRotate(true);
    this.startAttractTraffic();
    this.audio.sfx('ui');
    this.emit();
  };

  loadMission = (missionId: string): void => {
    const def = MISSIONS.find((m) => m.id === missionId) ?? MISSIONS[0];
    if (!def) return;
    if (this.validation.active) this.finishValidation(false, true);
    this.engine.stopAllTraffic();
    this.mode = 'mission';
    this.missionId = def.id;
    this.missionRuntime = {
      missionId: def.id, status: 'active', elapsedRealSec: 0, hintsUsed: 0,
      objectives: [], failureReason: '', score: 0, stars: 0,
    };
    this.resultModal = null;
    this.tutorial.active = false;
    this.undoStack = [];
    this.redoStack = [];
    this.everFaultSeen = false;
    this.lastValidationMetrics = null;
    this.missionAutoWinHold = 0;
    this.missionAutoWinDone = false;
    this.resetFlags();
    this.localFlags = {};

    const next = topo.createPreset(def.presetId, def.presetParams);
    next.policy = { ...next.policy, ...(def.initialPolicy ?? {}) };
    this.loadTopologyIntoWorld(next, true);
    Object.assign(this.topology.policy, def.initialPolicy ?? {});

    if (def.id === 'm3-verbs-ignite') {
      const ext = this.engine as unknown as { forceIbSubnetDown?: () => void };
      if (ext.forceIbSubnetDown) {
        ext.forceIbSubnetDown();
      } else {
        for (const d of this.topology.devices) if (d.kind === 'nic') d.lid = 0xffff;
        this.engine.setTopology(this.topology, { preservePolicy: true });
      }
      // Fresh RDMA lab endpoints on two different hosts on the SAME rail (rail-0 ↔ rail-0 keeps pairing intuitive).
      const nics = this.topology.devices.filter((d) => d.kind === 'nic');
      if (nics.length >= 2) {
        const aNic = nics.find((n) => n.rail === 0) || nics[0];
        const bNic = nics.find((n) => n.hostId !== aNic.hostId && n.rail === aNic.rail)
          || nics.find((n) => n.hostId !== aNic.hostId)
          || nics[nics.length - 1];
        this.engine.setVerbsEndpoints(aNic.id, bNic.id);
        this.engine.verbsResetAll();
      }
    }
    if (def.id === 'm6-fail-slow') {
      const uplinks = this.topology.links.filter((l) => l.layer === 'fabric-up');
      const targets = (uplinks.length >= 2 ? [uplinks[0], uplinks[Math.floor(uplinks.length / 2)]] : uplinks.slice(0, 2));
      for (const link of targets) {
        if (!link) continue;
        this.engine.injectFault({ linkId: link.id }, 'half');
        this.everFaultSeen = true;
      }
      // Do not leak exact injected link names into bottom event log before the player runs a scan
      this.engine.clearEvents();
    }

    this.engine.stopAllTraffic();
    // Preserve configured workload flags but do not leave scenario-incast running before validation.
    this.topology.policy.incast = false;
    this.topology.policy.backgroundLoad = 0;
    this.simPaused = false;
    this.timeScale = 1;
    this.autoRotate = false;
    this.scene.setAutoRotate(false);
    this.scene.focusOverview();
    this.missionRuntime.objectives = this.evaluateObjectives();
    this.scene.focusOverview();
    if (this.fsm.state !== 'playing') this.transition('playing');
    this.audio.sfx('pickup');
    this.pushToast(`已载入第 ${def.index} 关：${stripMissionOrdinal(def.title)}`, 'info');
    this.emit();
  };

  restartMission = (): void => {
    if (this.mode === 'mission') this.loadMission(this.missionId);
    else {
      const id = (this.topology as Topology & { presetId?: string }).presetId ?? 'two-node-roce';
      this.loadPreset(id);
    }
  };

  loadPreset = (presetId: string, params?: Partial<PresetParams>): void => {
    if (this.validation.active) this.finishValidation(false, true);
    this.engine.stopAllTraffic();
    const next = topo.createPreset(presetId, params);
    (next as Topology & { presetId?: string }).presetId = presetId;
    this.mode = 'sandbox';
    this.sandboxTopologyChosen = true;
    this.resultModal = null;
    this.loadTopologyIntoWorld(next, true);
    this.autoRotate = false;
    this.scene.setAutoRotate(false);
    this.timeScale = 1;
    this.simPaused = false;
    if (this.fsm.state !== 'playing') this.transition('playing');
    this.audio.sfx('ui');
    this.pushToast(`已载入预设拓扑：${next.name}`, 'success');
    this.emit();
  };

  nextMission = (): void => {
    const idx = MISSIONS.findIndex((m) => m.id === this.missionId);
    const next = MISSIONS[idx + 1] ?? MISSIONS[0];
    if (next) this.loadMission(next.id);
  };

  closeResult = (): void => {
    if (this.fsm.state !== 'gameover') return;
    this.resultModal = null;
    this.missionAutoWinHold = 0;
    if (this.missionRuntime.status === 'success') this.missionAutoWinDone = true;
    this.missionRuntime.status = 'active';
    this.transition('playing');
    this.audio.sfx('ui');
    this.emit();
  };

  startTutorial = (): void => {
    const prevToastIds = new Set(this.toasts.map((t) => t.id));
    this.loadMission('m1-pcie-p2p');
    // Suppress loadMission's intermediate load toast so starting the tour yields one clean toast instead of a stack.
    this.toasts = this.toasts.filter((t) => prevToastIds.has(t.id));
    this.tutorialGdrOffSeen = false;
    this.tutorial = {
      active: true, stepIndex: 0,
      steps: [
        { title: '第一步：摸一摸机内硬件', body: '在 3D 机箱里点击一块 GPU（右侧出现检查器、本体微发光），看芯片标签找到 CPU/PCIe Switch。左键旋转、滚轮缩放、右键平移。', done: false },
        { title: '第二步：发起一条数据流', body: '在左侧切到「流量」页，点击「本机 P2P 测试」或「RDMA Write 压测」，看发光圆点沿专属色流线从源流向目的芯片。', done: false },
        { title: '第三步：对比机内直连与绕 DRAM', body: '机内 GPU↔GPU 走直连还是绕 CPU/DRAM，关键看下方「高级机内门禁」里的 ACS P2P Request Redirect（跨机显存直达才是 GPUDirect RDMA）。点「一键切换 ACS 对比」或在门禁面板关闭 ACS Redirect 后再打开，观察路径变化。', done: false },
        { title: '第四步：抓包解剖', body: '点击彩色流线上的发光圆点（或右侧「协议栈 → 捕获该流真实数据包」按钮）抓真实包；也可切「手动组包实验台」后点击任意字节段查看字段。两种操作都能完成本步。', done: false },
        { title: '第五步：像运维一样用命令行', body: '按键盘反引号 ` 打开仿真终端，点底部快捷命令或输入 nvidia-smi topo -m / lspci -tv 查看拓扑矩阵。', done: false },
      ],
    };
    this.pushToast('3 分钟交互导览已开始：跟随左上角引导卡片操作', 'info');
    this.emit();
  };

  skipTutorial = (): void => {
    this.tutorial.active = false;
    this.pushToast('已退出导览。你可以继续当前任务，或在「任务」页自由选关。', 'info');
    this.emit();
  };

  private updateTutorialProgress(): void {
    if (!this.tutorial.active || this.tutorial.steps.length === 0) return;
    const idx = this.tutorial.stepIndex;
    const step = this.tutorial.steps[idx];
    if (!step) { this.tutorial.active = false; return; }
    let done = false;
    if (idx === 0) done = this.selection.deviceId !== null;
    else if (idx === 1) done = this.engine.getFlows().some((f) => f.status === 'active' || f.bytesDoneMb > 1);
    else if (idx === 2) {
      const acsOn = (this.topology.policy as { acsRedirect?: boolean }).acsRedirect !== false;
      if (!this.topology.policy.gdr || !acsOn) this.tutorialGdrOffSeen = true;
      done = this.tutorialGdrOffSeen && Boolean(this.topology.policy.gdr) && acsOn;
    } else if (idx === 3) done = (this.localFlags.inspectedHeader ?? 0) === 1;
    else if (idx === 4) done = this.terminalHistory.length > 0;
    if (done) {
      step.done = true;
      this.tutorial.stepIndex = idx + 1;
      this.audio.sfx('pickup');
      if (this.tutorial.stepIndex >= this.tutorial.steps.length) {
        this.tutorial.active = false;
        this.pushToast('导览完成！现在你已经会看拓扑、发流量、解剖报文和查终端了。', 'success');
      } else {
        this.pushToast(`导览步骤完成！进入：${this.tutorial.steps[this.tutorial.stepIndex].title}`, 'success');
      }
      this.emit();
    }
  }

  /* ===================== Simulation transport & validation ===================== */

  setSimPaused = (paused: boolean): void => {
    this.simPaused = paused;
    this.emit();
  };

  setTimeScale = (scale: number): void => {
    if (!Number.isFinite(scale) || scale <= 0) return;
    this.timeScale = Math.max(0.05, Math.min(64, scale));
    this.emit();
  };

  stepSimulation = (): void => {
    this.engine.update(1 / 60, this.engine.baseSimScale * this.timeScale);
    this.emit();
  };

  runMissionValidation = (): void => {
    if (this.fsm.state === 'paused') this.resumeGame();
    if (this.fsm.state === 'gameover') this.closeResult();
    if (this.fsm.state !== 'playing' || this.mode !== 'mission') {
      this.pushToast('请先进入一个任务关卡再运行任务验收（沙盒可使用 A/B 对比）', 'info');
      return;
    }
    if (this.validation.active) return;
    const def = this.activeMissionDef();
    if (!def) return;
    const profile = def.validation;

    if (profile.kind === 'none' || profile.kind === 'verbs') {
      this.missionRuntime.objectives = this.evaluateObjectives();
      if (this.missionRuntime.objectives.every((o) => o.passed)) {
        this.triggerVictory();
      } else {
        const missing = this.missionRuntime.objectives.filter((o) => !o.passed).slice(0, 2).map((o) => o.label).join('、');
        this.pushToast(`尚未达成：${missing}。按下方提示继续操作，条件满足会自动通关。`, 'info');
      }
      return;
    }

    // Snapshot only workload-shaping flags that the validation scenario temporarily overrides.
    this.validationSaved = {
      incast: this.topology.policy.incast,
      backgroundLoad: this.topology.policy.backgroundLoad,
      timeScale: this.timeScale,
      simPaused: this.simPaused,
    };
    this.engine.stopAllTraffic();
    this.simPaused = false;
    this.topology.policy.incast = false;
    this.topology.policy.backgroundLoad = 0;

    const gpus = this.topology.devices.filter((d) => d.kind === 'gpu');
    const startCrossHostP2p = (label: string): { ok: boolean; message: string } => {
      const byHost = new Map<string, Device[]>();
      for (const g of gpus) {
        const key = g.hostId ?? 'none';
        const arr = byHost.get(key) ?? [];
        arr.push(g);
        byHost.set(key, arr);
      }
      const groups = [...byHost.values()].filter((g) => g.length > 0);
      if (groups.length >= 2) {
        return this.engine.startP2p({ srcId: groups[0][0].id, dstId: groups[1][0].id, opcode: 'RDMA_WRITE', continuous: true, label });
      }
      if (gpus.length >= 2) return this.engine.startP2p({ srcId: gpus[0].id, dstId: gpus[gpus.length - 1].id, opcode: 'RDMA_WRITE', continuous: true, label });
      return { ok: false, message: '当前拓扑至少需要两块 GPU 才能运行该压测' };
    };

    let startError: string | null = null;
    if (profile.kind === 'gdr-pair') {
      if (def.id === 'm1-pcie-p2p') {
        const hostGroups = new Map<string, Device[]>();
        for (const g of gpus) {
          const arr = hostGroups.get(g.hostId ?? '') ?? [];
          arr.push(g);
          hostGroups.set(g.hostId ?? '', arr);
        }
        const firstGroup = [...hostGroups.values()][0] ?? gpus;
        const a = firstGroup[0] ?? gpus[0];
        const b = firstGroup.find((g) => g.numa !== a?.numa) ?? firstGroup[Math.floor(firstGroup.length / 2)] ?? gpus[1];
        if (a && b) {
          const r = this.engine.startP2p({ srcId: a.id, dstId: b.id, opcode: 'RDMA_WRITE', continuous: true, label: '单机 PCIe P2P 验收' });
          if (!r.ok) startError = r.message;
        } else startError = '拓扑内没有足够 GPU';
      } else {
        const r = startCrossHostP2p('跨机 GPUDirect RDMA 验收');
        if (!r.ok) startError = r.message;
      }
    } else if (profile.kind === 'p2p') {
      const r = startCrossHostP2p('P2P 压测验收');
      if (!r.ok) startError = r.message;
    } else if (profile.kind === 'incast') {
      this.topology.policy.incast = true;
      this.topology.policy.backgroundLoad = 0.25;
      // Also run an explicit cross-traffic stream for visual inspection.
      startCrossHostP2p('incast 伴随流');
    } else if (profile.kind === 'permutation') {
      if (gpus.length < 2) startError = '拓扑 GPU 数量不足';
      else {
        let count = 0;
        const targetCount = Math.min(8, gpus.length);
        for (let i = 0; i < gpus.length && count < targetCount; i++) {
          const src = gpus[i];
          let dst = gpus[(i + Math.max(1, Math.floor(gpus.length / targetCount))) % gpus.length];
          for (let k = 0; k < gpus.length && dst.hostId === src.hostId; k++) dst = gpus[(gpus.indexOf(dst) + 1) % gpus.length];
          if (dst.id !== src.id) {
            this.engine.startP2p({ srcId: src.id, dstId: dst.id, opcode: 'RDMA_WRITE', continuous: true, label: 'permutation-elephant' });
            count++;
          }
        }
      }
    } else if (profile.kind === 'collective' || profile.kind === 'fail-slow') {
      const algo = profile.kind === 'fail-slow' && this.topology.policy.collectiveAlgo === 'ring'
        ? 'ring'
        : (profile.algo ?? this.topology.policy.collectiveAlgo);
      const r = this.engine.startCollective({
        algo,
        messageMb: profile.messageMb ?? this.topology.policy.messageMb,
        protocol: this.topology.policy.ncclProto,
      });
      if (!r.ok) startError = r.message;
    }

    if (startError) {
      if (this.validationSaved) {
        this.topology.policy.incast = this.validationSaved.incast;
        this.topology.policy.backgroundLoad = this.validationSaved.backgroundLoad;
        this.timeScale = this.validationSaved.timeScale;
        this.simPaused = this.validationSaved.simPaused;
      }
      this.validationSaved = null;
      this.engine.stopAllTraffic();
      const extNetLinks = this.topology.links.filter((l) => (l.medium === 'ib' || l.medium === 'eth') && l.layer !== 'internal');
      let reason = startError;
      if (extNetLinks.length === 0 && def.id !== 'm1-pcie-p2p') {
        reason = `物理骨干未搭建：当前拓扑没有跨机外部链路/交换机（外部网络链路数 = 0），各节点物理上未互联。请先在「搭建 → 骨干拓扑一键构建」生成 Leaf-Spine 骨干，或手动连接交换机后再验收。（这不是单纯运行 SM 能解决的问题：没有物理外部连线时，按 U 运行 SM 也无法让机器跨机互通。）`;
      }
      this.missionRuntime.objectives = this.evaluateObjectives();
      this.triggerFailure(`验收场景无法启动：${reason}`, this.missionRuntime.objectives);
      return;
    }

    this.engine.beginMeasurement();
    this.validation = {
      active: true, label: profile.label, progress: 0, elapsed: 0, duration: Math.max(3, profile.durationRealSec || 6),
    };
    this.timeScale = profile.kind === 'incast' || profile.kind === 'permutation' ? 4 : 2;
    this.pushToast(`验收压测开始：${profile.label}（约 ${Math.round(this.validation.duration)} 秒，正在采集稳态指标）`, 'info');
    this.audio.sfx('ui');
    this.emit();
  };

  cancelValidation = (): void => {
    if (!this.validation.active) return;
    this.finishValidation(false, true);
    this.pushToast('已中止验收，拓扑与配置已保留', 'info');
  };

  private finishValidation(runCheck: boolean, silent = false): void {
    if (!this.validation.active) return;
    const metrics = this.engine.getValidationMetrics();
    const summary = topo.computeTopologyCapacity(this.topology);
    metrics.costCredits = summary.costCredits;
    metrics.gpuCount = summary.gpuCount;
    metrics.unhealthyLinks = this.countUnhealthyLinks();

    if (runCheck) {
      this.lastValidationMetrics = { ...metrics };
    }

    this.engine.stopAllTraffic();
    if (this.validationSaved) {
      this.topology.policy.incast = this.validationSaved.incast;
      this.topology.policy.backgroundLoad = this.validationSaved.backgroundLoad;
      this.timeScale = this.validationSaved.timeScale;
      this.simPaused = this.validationSaved.simPaused;
    }
    this.validationSaved = null;
    this.validation.active = false;
    this.validation.progress = 1;

    if (runCheck && !silent) {
      this.missionRuntime.objectives = this.evaluateObjectives();
      const failed = this.missionRuntime.objectives.filter((o) => !o.passed);
      if (failed.length === 0 && this.missionRuntime.objectives.length > 0) {
        this.triggerVictory();
        return;
      }
      const reason = failed.slice(0, 3).map((o) => `${o.label}（当前 ${o.current}${o.unit}，目标 ${o.op} ${o.target}${o.unit}）`).join('；');
      this.triggerFailure(reason || '未满足全部验收指标', this.missionRuntime.objectives);
      return;
    }
    this.emit();
  }

  runABComparison = (kind: 'gdr' | 'pxn' | 'collective' | 'routing'): void => {
    this.benchmarkRows = this.engine.runComparison(kind);
    this.audio.sfx('ui');
    this.pushToast(`已生成 ${this.benchmarkRows.length} 组模型对比数据（见流量页 A/B 对比表）`, 'success');
    this.emit();
  };

  /* ===================== Topology editing ===================== */

  setInteractionMode = (mode: InteractionMode): void => {
    if (mode !== 'inspect') this.resetExplode();
    this.selection.interactionMode = mode;
    if (mode !== 'connect') this.selection.pendingConnectSourceId = null;
    if (mode === 'delete') this.pushToast('删除模式：点击 3D 中的设备或链路即可删除（可用撤销恢复）', 'info');
    this.emit();
  };

  setPendingLinkMedium = (medium: LinkMedium | 'auto'): void => {
    this.selection.pendingLinkMedium = medium;
    this.emit();
  };

  setLinkSpec = (spec: Partial<{ speedGbps: number; lanes: number; pcieGen: 4 | 5 | 6 | 7 }>): void => {
    Object.assign(this.linkSpec, spec);
    if (spec.speedGbps !== undefined && Number.isFinite(spec.speedGbps) && spec.speedGbps > 0) this.linkSpecSpeedExplicit = true;
  };

  clearLinkSpeedOverride = (): void => {
    this.linkSpecSpeedExplicit = false;
    delete this.linkSpec.speedGbps;
  };

  /** Convert mismatched ib/eth links and their switch endpoints to the current policy fabric without touching other links. */
  fixAllFabricMismatches = (): number => {
    const targetMedium: LinkMedium = this.topology.policy.fabric === 'ib' ? 'ib' : 'eth';
    const badLinks = this.topology.links.filter((l) => (l.medium === 'ib' || l.medium === 'eth') && l.medium !== targetMedium);
    if (badLinks.length === 0) return 0;
    for (const l of badLinks) {
      l.medium = targetMedium;
      l.mtuBytes = targetMedium === 'ib' ? 4096 : 9000;
      for (const id of [l.a, l.b]) {
        const d = this.topology.devices.find((dev) => dev.id === id);
        if (!d) continue;
        if (targetMedium === 'eth' && d.kind === 'ibLeaf') { d.kind = 'ethLeaf'; d.lid = 0; }
        else if (targetMedium === 'eth' && d.kind === 'ibSpine') { d.kind = 'ethSpine'; d.lid = 0; }
        else if (targetMedium === 'ib' && d.kind === 'ethLeaf') { d.kind = 'ibLeaf'; }
        else if (targetMedium === 'ib' && d.kind === 'ethSpine') { d.kind = 'ibSpine'; }
      }
    }
    this.afterStructureEdit();
    if (targetMedium === 'ib') this.runSmSweep();
    this.bumpTopologyMeta();
    this.emit();
    return badLinks.length;
  };

  /** Update an existing link's nominal speedGbps in place (keeps traffic running, selection and undo stack intact). */
  updateLinkSpeed = (linkId: string, speedGbps: number): boolean => {
    if (!Number.isFinite(speedGbps) || speedGbps <= 0 || speedGbps > 3200) return false;
    const link = this.topology.links.find((l) => l.id === linkId);
    if (!link) return false;
    const next = Math.round(speedGbps);
    if (link.speedGbps === next) return true;
    this.pushUndo();
    link.speedGbps = next;
    this.bumpTopologyMeta();
    this.audio.sfx('ui');
    this.emit();
    return true;
  };

  addDevice = (kind: DeviceKind, opts?: { hostId?: string | null; fabric?: FabricKind }): string => {
    this.pushUndo();
    const fabric = opts?.fabric ?? this.topology.policy.fabric;
    const internal = topo.isInternalHostDevice(kind) || (kind === 'nvSwitch' && opts?.hostId !== undefined && opts?.hostId !== null);
    let hostId: string | null = null;
    if (topo.isExternalSwitch(kind) || kind === 'sm') {
      hostId = null;
    } else if (internal || kind === 'nvSwitch') {
      if (opts?.hostId === null) {
        const id = `srv-${this.topology.hosts.length + 1}-${Math.floor(performance.now())}`;
        const cols = Math.min(4, this.topology.hosts.length + 1);
        const idx = this.topology.hosts.length;
        this.topology.hosts.push({
          id, label: `Server-${idx + 1}`, model: 'Custom HGX Server', formFactor: 'sxm',
          pos: { x: ((idx % cols) - (cols - 1) / 2) * 14, z: Math.floor(idx / 4) * 18 }, numaNodes: 2,
        });
        hostId = id;
      } else if (opts?.hostId) {
        hostId = opts.hostId;
      } else {
        const selected = this.selection.deviceId ? this.topology.devices.find((d) => d.id === this.selection.deviceId) : undefined;
        hostId = selected?.hostId ?? this.topology.hosts[0]?.id ?? null;
        if (!hostId) {
          const id = 'srv-1';
          this.topology.hosts.push({ id, label: 'Server-1', model: 'Custom HGX Server', formFactor: 'sxm', pos: { x: 0, z: 0 }, numaNodes: 2 });
          hostId = id;
        }
      }
    }
    const count = this.topology.devices.filter((d) => d.kind === kind).length;
    const label = topo.makeDeviceLabel(kind, fabric);
    const uniqueLabel = label.replace(/-\d+$/, '') + `-${count + 1}`;
    const id = `dev-${kind}-${Date.now().toString(36)}-${count}`;
    const dev = defaultDeviceFromKind(id, uniqueLabel, kind, hostId, fabric);
    // Ensure unique BDF
    const bus = 0x20 + (this.topology.devices.length * 3) % 180;
    dev.bdf = dev.bdf ? `0000:${hex(bus, 2)}:00.0` : undefined;
    if (kind === 'nic') {
      dev.rail = this.topology.devices.filter((d) => d.kind === 'nic' && d.hostId === hostId).length;
      dev.numa = dev.rail % 2;
      dev.ip = fabric === 'ib' ? '' : `10.10.${40 + (dev.rail % 40)}.${(count % 220) + 2}`;
    }
    if (kind === 'gpu') {
      dev.rail = this.topology.devices.filter((d) => d.kind === 'gpu' && d.hostId === hostId).length;
      dev.numa = dev.rail % 2;
    }
    this.topology.devices.push(dev);

    // Auto-attach internal component into the host's PCIe/NVLink tree so it is immediately usable.
    if (hostId) {
      if (kind === 'gpu' || kind === 'nic' || kind === 'storage') {
        const parent = this.topology.devices.find((d) => d.hostId === hostId && d.kind === 'pcieSwitch' && (kind !== 'nic' || d.numa === dev.numa))
          ?? this.topology.devices.find((d) => d.hostId === hostId && d.kind === 'pcieSwitch')
          ?? this.topology.devices.find((d) => d.hostId === hostId && d.kind === 'cpu');
        if (parent) this.insertLinkSilently(dev.id, parent.id, 'pcie', 0);
        if (kind === 'gpu' && this.topology.policy.fabric && this.topology.devices.some((d) => d.kind === 'nvSwitch' && d.hostId === hostId)) {
          for (const nvs of this.topology.devices.filter((d) => d.kind === 'nvSwitch' && d.hostId === hostId)) {
            const nvLink = this.insertLinkSilently(dev.id, nvs.id, 'nvlink', 0);
            if (nvLink) { nvLink.lanes = 4; nvLink.nvlinkGen = 4; nvLink.speedGbps = 800; }
          }
        }
      } else if (kind === 'pcieSwitch') {
        const cpu = this.topology.devices.find((d) => d.hostId === hostId && d.kind === 'cpu');
        if (cpu) this.insertLinkSilently(dev.id, cpu.id, 'pcie', 0);
      } else if (kind === 'nvSwitch') {
        dev.nvlinkGen = 4;
      }
    }

    this.topology = topo.layoutTopology(this.topology);
    this.afterStructureEdit();
    this.selection.deviceId = dev.id;
    this.selection.linkId = null;
    this.selection.interactionMode = 'inspect';
    this.pushToast(`已添加 ${dev.label}${hostId ? `（位于 ${hostId}）` : ''}`, 'success');
    return dev.id;
  };

  private insertLinkSilently(a: string, b: string, medium: LinkMedium, tier: number): Link | null {
    if (a === b) return null;
    const id = `lnk-${Date.now().toString(36)}-${Math.floor(performance.now() * 97 % 1e7)}-${this.topology.links.length}`;
    const isPcie = medium === 'pcie';
    const speed = isPcie ? 512 : medium === 'nvlink' ? 800 : medium === 'smp' ? 512 : 400;
    const link: Link = {
      id, a, b, medium, speedGbps: speed, lanes: isPcie ? 16 : 1,
      pcieGen: isPcie ? 5 : undefined, nvlinkGen: medium === 'nvlink' ? 4 : undefined,
      mpsBytes: 256, mtuBytes: medium === 'ib' ? 4096 : 9000, status: 'up', health: 1, ber: 1e-12,
      priority: this.topology.policy.pfcPriority, vl: 0,
      layer: medium === 'pcie' || medium === 'nvlink' || medium === 'smp' ? 'internal' : tier > 1 ? 'fabric-up' : 'fabric-down',
      tier,
    };
    this.topology.links.push(link);
    return link;
  }

  private afterStructureEdit(): void {
    const currentPolicy = { ...this.topology.policy };
    this.loadTopologyIntoWorld(this.topology, false, false);
    Object.assign(this.topology.policy, currentPolicy);
    this.bumpTopologyMeta();
    if (this.topology.policy.fabric === 'ib' && this.mode !== 'mission') {
      this.pushToast('拓扑结构已变化：若处于 IB 网络，请运行 Subnet Manager（按 U）更新 LID 与 LFT', 'info');
    }
    this.audio.sfx('ui');
    this.emit();
  }

  connectDevices = (
    aId: string,
    bId: string,
    opts?: { medium?: LinkMedium; speedGbps?: number; lanes?: number; pcieGen?: 4 | 5 | 6 | 7 },
  ): { ok: boolean; message: string; linkId?: string } => {
    const a = this.topology.devices.find((d) => d.id === aId);
    const b = this.topology.devices.find((d) => d.id === bId);
    if (!a || !b) return { ok: false, message: '连线失败：设备不存在' };
    if (a.id === b.id) return { ok: false, message: '不能把设备连接到自己' };

    const requestedMedium = opts?.medium && opts.medium !== undefined
      ? opts.medium
      : (this.selection.pendingLinkMedium === 'auto' ? undefined : this.selection.pendingLinkMedium);

    const checker = (topo as unknown as {
      checkLinkCompatibility?: (t: Topology, aId: string, bId: string, medium?: LinkMedium) => { ok: boolean; error?: string; medium?: LinkMedium; speedGbps?: number };
    }).checkLinkCompatibility;
    let medium: LinkMedium | undefined = requestedMedium;
    let derivedSpeed: number | undefined;
    if (checker) {
      const verdict = checker(this.topology, aId, bId, requestedMedium as LinkMedium);
      if (!verdict.ok) {
        this.audio.sfx('error');
        this.pushToast(verdict.error || '物理链路不兼容', 'error');
        return { ok: false, message: verdict.error || '物理链路不兼容' };
      }
      medium = verdict.medium ?? medium;
      derivedSpeed = verdict.speedGbps;
    } else if (!medium) {
      medium = this.inferMedium(a, b);
    }
    if (!medium) medium = 'eth';
    const compatErr = this.basicLinkGuard(a, b, medium);
    if (compatErr) {
      this.audio.sfx('error');
      this.pushToast(compatErr, 'error');
      return { ok: false, message: compatErr };
    }

    // Detect accidental PCIe tree cycle before committing.
    this.pushUndo();
    const gen = opts?.pcieGen ?? this.linkSpec.pcieGen ?? 5;
    const lanes = opts?.lanes ?? this.linkSpec.lanes ?? (medium === 'pcie' ? 16 : medium === 'nvlink' ? 4 : 1);
    const gtPerLane = gen === 4 ? 16 : gen === 5 ? 32 : gen === 6 ? 64 : 128;
    const pcieRaw = Math.round(gtPerLane * lanes);
    const speedGbps = opts?.speedGbps ?? (
      medium === 'ib' || medium === 'eth'
        ? ((this.linkSpecSpeedExplicit && this.linkSpec.speedGbps ? this.linkSpec.speedGbps : undefined) ?? derivedSpeed ?? 400)
        : (this.linkSpec.speedGbps ?? derivedSpeed ?? (medium === 'nvlink' ? lanes * (gen >= 5 ? 400 : 200) : medium === 'smp' ? 512 : pcieRaw))
    );

    const bothExternal = topo.isExternalSwitch(a.kind) && topo.isExternalSwitch(b.kind);
    const nicSwitch = (a.kind === 'nic' && topo.isExternalSwitch(b.kind)) || (b.kind === 'nic' && topo.isExternalSwitch(a.kind));
    const link = this.insertLinkSilently(a.id, b.id, medium, bothExternal ? 2 : nicSwitch ? 1 : 0)!;
    link.speedGbps = speedGbps;
    link.lanes = lanes;
    if (medium === 'pcie') { link.pcieGen = gen; link.lanes = lanes; link.speedGbps = opts?.speedGbps ?? pcieRaw; }
    if (medium === 'nvlink') { link.nvlinkGen = (opts?.speedGbps ? 4 : this.topology.devices.find((d) => d.kind === 'nvSwitch')?.nvlinkGen ?? 4) as 4 | 5 | 6; }
    if (medium === 'ib' || medium === 'eth') link.layer = bothExternal ? 'fabric-up' : nicSwitch ? 'fabric-down' : 'peer';
    if (medium === 'ib' || medium === 'eth') {
      const sw = topo.isExternalSwitch(a.kind) ? a : topo.isExternalSwitch(b.kind) ? b : null;
      if (sw && medium === 'ib' && sw.kind.startsWith('eth')) {
        this.topology.links = this.topology.links.filter((l) => l.id !== link.id);
        this.undoStack.pop();
        return { ok: false, message: 'IB 链路不能接到以太网交换机（ethLeaf/ethSpine）' };
      }
      if (medium === 'eth' && sw && sw.kind.startsWith('ib')) {
        this.topology.links = this.topology.links.filter((l) => l.id !== link.id);
        this.undoStack.pop();
        return { ok: false, message: '以太网链路不能接到 InfiniBand 交换机（ibLeaf/ibSpine）' };
      }
    }

    this.afterStructureEdit();
    const msg = `已连接 ${a.label} ↔ ${b.label}（${medium.toUpperCase()} · ${link.speedGbps} Gb/s）`;
    this.pushToast(msg, 'success');
    return { ok: true, message: msg, linkId: link.id };
  };

  private inferMedium(a: Device, b: Device): LinkMedium {
    const kinds = [a.kind, b.kind];
    if (kinds.includes('cpu') && a.kind === 'cpu' && b.kind === 'cpu') return 'smp';
    if (kinds.includes('nvSwitch') && kinds.every((k) => k === 'nvSwitch' || k === 'gpu')) return 'nvlink';
    if (kinds.some((k) => k === 'ibLeaf' || k === 'ibSpine')) return 'ib';
    if (kinds.some((k) => k === 'ethLeaf' || k === 'ethSpine')) return 'eth';
    if (kinds.includes('pcieSwitch') || kinds.includes('cpu')) return 'pcie';
    if (a.kind === 'gpu' && b.kind === 'gpu' && a.hostId === b.hostId && a.nvlinkGen > 0) return 'nvlink';
    return this.topology.policy.fabric === 'ib' ? 'ib' : 'eth';
  }

  private basicLinkGuard(a: Device, b: Device, medium: LinkMedium): string | null {
    const ids = new Set([a.kind, b.kind]);
    if (medium === 'nvlink') {
      if (!ids.has('nvSwitch') && !(a.kind === 'gpu' && b.kind === 'gpu')) return 'NVLink 只能连接 GPU、NVSwitch（或同机 NVLink 桥）';
      if (ids.has('nic') || ids.has('pcieSwitch') || ids.has('cpu')) return 'NIC/PCIe Switch/CPU 不通过 NVLink 端口连接（NIC 走 PCIe GDR）';
    }
    if (medium === 'pcie') {
      if (topo.isExternalSwitch(a.kind) || topo.isExternalSwitch(b.kind)) return '外部 IB/以太网交换机不使用 PCIe 链路，请选 IB 或以太网线缆';
      if (ids.has('nvSwitch') || ids.has('sm')) return 'NVSwitch 或 Subnet Manager 不直接挂 PCIe TLP 链路';
      // PCIe loop guard
      const adj = new Map<string, string[]>();
      for (const l of this.topology.links) {
        if (l.medium !== 'pcie') continue;
        adj.set(l.a, [...(adj.get(l.a) ?? []), l.b]);
        adj.set(l.b, [...(adj.get(l.b) ?? []), l.a]);
      }
      const seen = new Set<string>();
      const stack = [a.id];
      while (stack.length) {
        const cur = stack.pop()!;
        if (cur === b.id) return '禁止形成 PCIe 物理环：PCIe 是以 Root Complex 为根的树形拓扑';
        if (seen.has(cur)) continue;
        seen.add(cur);
        for (const next of adj.get(cur) ?? []) if (!seen.has(next)) stack.push(next);
      }
    }
    if (medium === 'ib') {
      const badSw = [a, b].find((d) => d.kind === 'ethLeaf' || d.kind === 'ethSpine');
      if (badSw) return `${badSw.label} 是以太网交换机，不能跑原生 InfiniBand 链路（请换 IB 链路或选 RoCE）`;
    }
    if (medium === 'eth') {
      const badSw = [a, b].find((d) => d.kind === 'ibLeaf' || d.kind === 'ibSpine');
      if (badSw) return `${badSw.label} 是 InfiniBand 交换机，不能直接用以太网帧互联`;
    }
    return null;
  }

  removeDevice = (id: string): void => {
    const dev = this.topology.devices.find((d) => d.id === id);
    if (!dev) return;
    this.pushUndo();
    const linkIds = new Set(this.topology.links.filter((l) => l.a === id || l.b === id).map((l) => l.id));
    this.topology.links = this.topology.links.filter((l) => !linkIds.has(l.id));
    this.topology.devices = this.topology.devices.filter((d) => d.id !== id);
    if (dev.hostId && !this.topology.devices.some((d) => d.hostId === dev.hostId)) {
      this.topology.hosts = this.topology.hosts.filter((h) => h.id !== dev.hostId);
    }
    if (this.selection.deviceId === id) this.selection.deviceId = null;
    this.selection.pendingConnectSourceId = null;
    this.afterStructureEdit();
    this.pushToast(`已删除 ${dev.label}`, 'info');
  };

  removeLink = (id: string): void => {
    const exists = this.topology.links.some((l) => l.id === id);
    if (!exists) return;
    this.pushUndo();
    this.topology.links = this.topology.links.filter((l) => l.id !== id);
    if (this.selection.linkId === id) this.selection.linkId = null;
    this.afterStructureEdit();
  };

  moveDevice = (id: string, x: number, z: number): void => {
    const dev = this.topology.devices.find((d) => d.id === id);
    if (!dev || !Number.isFinite(x) || !Number.isFinite(z)) return;
    this.pushUndo();
    dev.pos = { x: Math.round(x * 2) / 2, y: dev.pos.y, z: Math.round(z * 2) / 2 };
    dev.pinned = true;
    this.scene.setTopology(this.topology, false);
    this.bumpTopologyMeta();
    this.emit();
  };

  undo = (): void => {
    const prev = this.undoStack.pop();
    if (!prev) { this.pushToast('没有可撤销的操作', 'info'); return; }
    this.redoStack.push(JSON.stringify(this.topology));
    this.restoreFromJson(prev);
    this.pushToast('已撤销上一步拓扑修改', 'info');
  };

  redo = (): void => {
    const next = this.redoStack.pop();
    if (!next) { this.pushToast('没有可重做的操作', 'info'); return; }
    this.undoStack.push(JSON.stringify(this.topology));
    this.restoreFromJson(next);
    this.pushToast('已重做拓扑修改', 'info');
  };

  autoLayout = (): void => {
    this.pushUndo();
    for (const d of this.topology.devices) d.pinned = false;
    this.topology = topo.layoutTopology(this.topology);
    this.afterStructureEdit();
  };

  clearTopology = (): void => {
    this.pushUndo();
    this.topology.devices = [];
    this.topology.links = [];
    this.topology.hosts = [];
    this.afterStructureEdit();
    this.pushToast('画布已清空。可在「搭建」页放置设备，或一键加载预设。', 'info');
  };

  applyFabric = (pattern: TopologyPattern, options?: FabricApplyOptions): { ok: boolean; message: string } => {
    this.pushUndo();
    const result = topo.applyFabricPattern(this.topology, pattern, options);
    if (!result.ok) {
      this.undoStack.pop();
      this.pushToast(result.message, 'error');
      return { ok: false, message: result.message };
    }
    this.loadTopologyIntoWorld(result.topology, false, true);
    this.sandboxTopologyChosen = true;
    let smNote = '';
    if (this.topology.policy.fabric === 'ib' && this.topology.policy.smEnabled) {
      this.engine.runSmSweep();
      smNote = '；IB 骨干已自动触发 Subnet Manager 扫描分配 LID/LFT（约 3 秒后端口 Active）';
    }
    this.pushToast(`${result.message}（网络预算积分变化 ${result.costDelta >= 0 ? '+' : ''}${result.costDelta.toFixed(0)}，当前总积分 ${this.topologySummary.costCredits.toFixed(0)}${smNote}）`, 'success');
    this.emit();
    return { ok: true, message: result.message };
  };

  /* ===================== Persistence ===================== */

  saveTopologySlot = (name: string): void => {
    const clean = name.trim() || `拓扑 ${new Date().toLocaleTimeString()}`;
    const slots = storage.get<SlotMap>(TOPOLOGY_SLOTS_KEY, {});
    slots[clean] = { name: clean, savedAt: Date.now(), data: JSON.stringify(this.topology) };
    storage.set(TOPOLOGY_SLOTS_KEY, slots);
    this.pushToast(`拓扑「${clean}」已保存到当前浏览器 localStorage`, 'success');
    this.emit();
  };

  loadTopologySlot = (name: string): void => {
    const slots = storage.get<SlotMap>(TOPOLOGY_SLOTS_KEY, {});
    const entry = slots[name];
    if (!entry) { this.pushToast('找不到该本地存档', 'error'); return; }
    try {
      const parsed = JSON.parse(entry.data) as Topology;
      const next = normalizeTopology(parsed);
      this.pushUndo();
      this.loadTopologyIntoWorld(next, true);
      this.sandboxTopologyChosen = true;
      if (this.fsm.state !== 'playing') this.transition('playing');
      this.pushToast(`已载入本地拓扑「${name}」`, 'success');
      this.emit();
    } catch {
      this.pushToast('存档数据损坏，无法解析', 'error');
    }
  };

  deleteTopologySlot = (name: string): void => {
    const slots = storage.get<SlotMap>(TOPOLOGY_SLOTS_KEY, {});
    delete slots[name];
    storage.set(TOPOLOGY_SLOTS_KEY, slots);
    this.emit();
  };

  exportTopologyJson = (): string => JSON.stringify(this.topology, null, 2);

  importTopologyJson = (json: string): { ok: boolean; message: string } => {
    try {
      if (!json || json.length > 8 * 1024 * 1024) return { ok: false, message: 'JSON 为空或超过 8MB 安全上限' };
      const raw = JSON.parse(json) as Topology;
      if (!raw || !Array.isArray(raw.devices) || !Array.isArray(raw.links)) return { ok: false, message: '不是有效的拓扑 JSON（缺少 devices 或 links 数组）' };
      if (raw.devices.length > 500 || raw.links.length > 3000) return { ok: false, message: '拓扑规模超过教学沙盒安全上限（500 设备 / 3000 链路）' };
      const next = normalizeTopology(raw);
      if (next.devices.length === 0) return { ok: false, message: '导入的拓扑没有任何有效设备' };
      this.pushUndo();
      this.loadTopologyIntoWorld(next, true);
      this.mode = 'sandbox';
      this.sandboxTopologyChosen = true;
      if (this.fsm.state !== 'playing') this.transition('playing');
      this.pushToast(`导入成功：${next.devices.length} 台设备、${next.links.length} 条链路`, 'success');
      return { ok: true, message: `成功导入 ${next.name}` };
    } catch (err) {
      return { ok: false, message: `JSON 解析失败：${err instanceof Error ? err.message : String(err)}` };
    }
  };

  /* ===================== Selection & view ===================== */

  selectDevice = (id: string | null): void => {
    if (this.explodeState.deviceId && this.explodeState.deviceId !== id) this.resetExplode();
    this.selection.deviceId = id;
    if (id) { this.selection.linkId = null; this.selection.packetId = null; }
    if (this.selection.interactionMode === 'delete' && id) { this.removeDevice(id); return; }
    this.emit();
  };

  selectLink = (id: string | null): void => {
    if (id && this.selection.interactionMode === 'delete') { this.removeLink(id); return; }
    if (id) this.resetExplode();
    this.selection.linkId = id;
    if (id) { this.selection.deviceId = null; this.selection.packetId = null; }
    this.emit();
  };

  selectPacket = (id: number | null): void => {
    this.selection.packetId = id;
    if (id !== null) {
      this.resetExplode();
      this.selection.deviceId = null;
      this.selection.linkId = null;
      const info = this.engine.getPacketInspection(id);
      if (info) this.lastPacketCache = info;
      this.localFlags.inspectedHeader = 1;
      this.engine.setFlag('inspectedHeader', 1);
      this.audio.sfx('pickup');
      if (this.tutorial.active) this.updateTutorialProgress();
    }
    this.emit();
  };

  /** Capture a real in-flight data token belonging to a flow (hero ball click / ProtocolPanel capture button). */
  inspectFlowPacket = (flowId: string | null): boolean => {
    const rs = this.engine.getRenderState();
    const isDataKind = (k: string) => k === 'data' || k === 'tlp' || k === 'dma' || k === 'nvlink';
    const activeData = rs.tokens.filter((t) => t.active && isDataKind(t.kind));
    const targetFlow = flowId || this.soloFlowId || rs.flowVisuals[0]?.id || null;
    const pool = targetFlow ? activeData.filter((t) => t.flowId === targetFlow) : activeData;
    const chosenPool = pool.length > 0 ? pool : activeData;
    if (chosenPool.length === 0) return false;
    // Prefer tokens furthest along their hop so packet capture feels immediate
    chosenPool.sort((a, b) => b.progress - a.progress);
    const targetId = chosenPool[0].id;
    if (this.selection.packetId === targetId) this.selectPacket(null); // ensure null->id transition re-opens protocol tab
    this.selectPacket(targetId);
    return true;
  };

  /** Mark header-inspection milestone from manual packet builder segment/field exploration. */
  markHeaderInspected = (): void => {
    if ((this.localFlags.inspectedHeader ?? 0) === 1) return;
    this.localFlags.inspectedHeader = 1;
    this.engine.setFlag('inspectedHeader', 1);
    this.audio.sfx('pickup');
    if (this.tutorial.active) this.updateTutorialProgress();
    this.emit();
  };

  clearSelection = (): void => {
    this.resetExplode();
    this.selection.deviceId = null;
    this.selection.linkId = null;
    this.selection.packetId = null;
    this.selection.pendingConnectSourceId = null;
    this.emit();
  };

  private resetExplode(): void {
    this.explodeState = { deviceId: null, open: false, amount: 0, partKey: null };
  }

  toggleExplode = (deviceId?: string | null): void => {
    const target = deviceId !== undefined && deviceId !== null ? deviceId : (this.selection.deviceId || this.explodeState.deviceId);
    if (!target || !this.topology.devices.some((d) => d.id === target)) {
      this.pushToast('请先选中一块硬件（点击 3D 设备或右侧「检查」），再按 X 或点击「爆炸拆解」', 'info');
      this.emit();
      return;
    }
    if (this.explodeState.open && this.explodeState.deviceId === target) {
      // Keep deviceId so SceneManager can smoothly animate layers back down before restoring the instance
      this.explodeState = { ...this.explodeState, open: false, amount: 0 };
      this.audio.sfx('ui');
      this.emit();
      return;
    }
    this.selection.deviceId = target;
    this.selection.linkId = null;
    this.selection.packetId = null;
    this.selection.interactionMode = 'inspect';
    this.selection.pendingConnectSourceId = null;
    this.explodeState = {
      deviceId: target,
      open: true,
      amount: 1,
      partKey: this.explodeState.deviceId === target ? this.explodeState.partKey : null,
    };
    this.audio.sfx('pickup');
    const targetDev = this.topology.devices.find((d) => d.id === target);
    const heroKey = targetDev ? heroPartKeyForDevice(targetDev, this.topology) : null;
    if (targetDev) this.explodeState.partKey = heroKey;
    this.emit();
  };

  setExplodeAmount = (amount: number): void => {
    if (!this.explodeState.deviceId) return;
    const v = Math.max(0, Math.min(1, Number.isFinite(amount) ? amount : 0));
    this.explodeState = { ...this.explodeState, amount: v, open: v > 0.01 };
    this.emit();
  };

  selectExplodePart = (partKey: string | null): void => {
    this.explodeState = { ...this.explodeState, partKey };
    if (partKey) this.audio.sfx('ui');
    this.emit();
  };

  handleExplodePartClick = (partKey: string | null): void => {
    if (this.fsm.state !== 'playing') return;
    this.selectExplodePart(partKey);
  };

  focusDevice = (id: string): void => {
    if (this.selection.deviceId !== id) this.selectDevice(id);
    this.scene.focusDevice(id);
  };

  focusLink = (id: string): void => {
    if (this.selection.linkId !== id) this.selectLink(id);
    this.scene.focusLink(id);
  };

  focusOverview = (): void => {
    this.selection.focusHostId = null;
    this.scene.focusHost(null);
    this.scene.focusOverview();
  };

  setFocusHost = (hostId: string | null): void => {
    this.selection.focusHostId = hostId;
    this.scene.focusHost(hostId);
    if (!hostId) this.scene.focusOverview();
    this.emit();
  };

  setChasePacket = (packetId: number | null): void => {
    this.selection.chasePacketId = packetId;
    this.emit();
  };

  setLayerVisibility = (patch: Partial<LayerVisibility>): void => {
    Object.assign(this.layerVisibility, patch);
    this.emit();
  };

  setHeatmapMode = (mode: UiSnapshot['heatmapMode']): void => {
    this.heatmapMode = mode;
    if (mode !== 'flow') this.soloFlowId = null;
    this.emit();
  };

  private buildSoloFlowPath(): UiSnapshot['soloFlowPath'] {
    const soloId = this.soloFlowId;
    if (!soloId) return null;
    const fv = this.engine.getRenderState().flowVisuals?.find((f) => f.id === soloId);
    const summary = this.engine.getFlows().find((f) => f.id === soloId);
    if (!fv || !summary || summary.status !== 'active') return null;

    const linkById = new Map(this.topology.links.map((l) => [l.id, l]));
    const devById = new Map(this.topology.devices.map((d) => [d.id, d]));

    const nodeIds: string[] = [];
    const linksTraversed: { linkId: string; ab: boolean }[] = [];
    let cur = fv.srcId;
    if (devById.has(cur)) nodeIds.push(cur);

    for (const lid of fv.pathLinkIds) {
      const l = linkById.get(lid);
      if (!l) continue;
      let nextId: string;
      if (l.a === cur) nextId = l.b;
      else if (l.b === cur) nextId = l.a;
      else nextId = devById.has(l.b) ? l.b : l.a; // robust fallback for non-contiguous hops
      if (devById.has(nextId)) {
        linksTraversed.push({ linkId: lid, ab: nextId === l.b });
        nodeIds.push(nextId);
        cur = nextId;
      }
    }

    let pausedCount = 0, congestedCount = 0, downCount = 0;
    const nodes = nodeIds.map((id, i) => {
      const d = devById.get(id)!;
      const edge = linksTraversed[i] && i < nodeIds.length - 1 ? linksTraversed[i] : null;
      let linkToNext: NonNullable<UiSnapshot['soloFlowPath']>['nodes'][number]['linkToNext'] = null;
      if (edge) {
        const l = linkById.get(edge.linkId)!;
        const lm = this.engine.getLinkMetric(l.id);
        const util = edge.ab ? lm.abUtil : lm.baUtil;
        const queueMb = edge.ab ? lm.abQueueMb : lm.baQueueMb;
        const paused = edge.ab ? lm.abPaused : lm.baPaused;
        const utilPct = Math.round(util * 100);
        if (l.status !== 'up') downCount++;
        if (paused) pausedCount++;
        if (util >= 0.85 || queueMb > 8) congestedCount++;
        linkToNext = {
          linkId: l.id,
          medium: l.medium,
          speedGbps: l.speedGbps * (l.health ?? 1),
          utilPct,
          queueMb,
          paused,
          status: l.status,
        };
      }
      return { deviceId: id, label: d.label, kind: d.kind, enabled: d.enabled, linkToNext };
    });

    return {
      flowId: summary.id,
      label: summary.label,
      srcLabel: summary.srcLabel,
      dstLabel: summary.dstLabel,
      color: summary.color,
      rateGbps: summary.rateGbps,
      nodes,
      pausedCount,
      congestedCount,
      downCount,
    };
  }

  toggleSoloFlow = (flowId: string | null): void => {
    if (!flowId || this.soloFlowId === flowId) {
      this.soloFlowId = null;
      this.followSoloParticle = false;
    } else {
      this.soloFlowId = flowId;
      this.heatmapMode = 'flow';
    }
    this.audio.sfx('ui');
    this.emit();
  };

  setFollowSoloParticle = (on: boolean): void => {
    this.followSoloParticle = Boolean(on) && Boolean(this.soloFlowId);
    this.audio.sfx('ui');
    this.emit();
  };

  setQuality = (quality: Quality): void => {
    this.quality = quality;
    this.scene.setQuality(quality);
    storage.set(SAVE_KEY, { missionRecords: this.missionRecords, quality } satisfies ProgressSave);
    this.emit();
  };

  toggleMute = (): void => {
    this.audio.toggleMute();
    if (!this.audio.muted) this.audio.startMusic();
    else this.audio.stopMusic();
    this.emit();
  };

  toggleAutoRotate = (): void => {
    this.autoRotate = !this.autoRotate;
    this.scene.setAutoRotate(this.autoRotate || this.fsm.state === 'title');
    this.emit();
  };

  /* ===================== Policy & traffic ===================== */

  updatePolicy = (patch: Partial<NetworkPolicy>): void => {
    const beforeGdr = this.topology.policy.gdr;
    Object.assign(this.topology.policy, patch);
    if ('qpType' in patch && patch.qpType) {
      const v = this.engine.getVerbsState();
      v.a.qpType = patch.qpType;
      v.b.qpType = patch.qpType;
    }
    if (patch.gdr !== undefined && patch.gdr !== beforeGdr) this.audio.sfx('ui');
    if (patch.fabric) {
      const expectedMedium: LinkMedium = patch.fabric === 'ib' ? 'ib' : 'eth';
      const mismatches = this.topology.links.filter((l) => (l.medium === 'ib' || l.medium === 'eth') && l.medium !== expectedMedium).length;
      if (mismatches > 0) {
        this.pushToast(`注意：当前协议制式与 ${mismatches} 条物理网络线缆介质不匹配（光纤线不会自动从 IB 变成以太网）`, 'warn');
      }
    }
    this.bumpTopologyMeta();
    this.emit();
  };

  startP2p = (opts: P2pStartOptions): { ok: boolean; message: string; flowId?: string } => {
    const r = this.engine.startP2p(opts);
    if (r.ok) this.lessonSignals.p2pStarted = (this.lessonSignals.p2pStarted ?? 0) + 1;
    else if (/SM|LID|LFT/.test(r.message)) this.lessonSignals.p2pBlockedBySm = (this.lessonSignals.p2pBlockedBySm ?? 0) + 1;
    if (!r.ok) {
      this.audio.sfx('error');
      this.pushToast(r.message, 'error');
    } else {
      this.audio.sfx('doorbell');
      this.pushToast(r.message || '流量已启动', 'success');
    }
    this.emit();
    return r;
  };

  stopFlow = (flowId: string): void => { if (this.soloFlowId === flowId) this.soloFlowId = null; this.engine.stopFlow(flowId); this.emit(); };
  stopAllTraffic = (): void => {
    this.soloFlowId = null;
    this.followSoloParticle = false;
    this.engine.stopAllTraffic();
    this.topology.policy.backgroundLoad = 0;
    this.topology.policy.incast = false;
    this.audio.sfx('ui');
    this.emit();
  };

  startCollective = (opts?: CollectiveStartOptions): { ok: boolean; message: string } => {
    const r = this.engine.startCollective(opts);
    if (r.ok) this.lessonSignals.collectiveStarts = (this.lessonSignals.collectiveStarts ?? 0) + 1;
    if (!r.ok) {
      this.audio.sfx('error');
      this.pushToast(r.message, 'error');
    } else {
      this.audio.sfx('doorbell');
      this.pushToast(r.message || '集合通信已启动', 'success');
    }
    this.emit();
    return r;
  };

  sendPing = (srcId: string, dstId: string): void => {
    const r = this.engine.sendPing(srcId, dstId);
    this.pushToast(r.message, r.ok ? 'success' : 'error');
    this.emit();
  };

  injectFault = (target: { deviceId?: string; linkId?: string }, fault: 'down' | 'half' | 'flap' | 'ber' | 'recover'): void => {
    this.engine.injectFault(target, fault);
    if (fault !== 'recover') {
      this.everFaultSeen = true;
      this.audio.sfx('error');
      this.pushToast('已注入链路/设备故障：观察流量绕路、重传或吞吐变化', 'warn');
    } else {
      this.audio.sfx('pickup');
      this.pushToast('已恢复链路/设备健康状态', 'success');
    }
    this.localFlags.faultsFixed = this.countUnhealthyLinks() === 0 ? 1 : 0;
    this.bumpTopologyMeta();
    this.emit();
  };

  runSmSweep = (): void => {
    this.topology.policy.smEnabled = true;
    this.engine.runSmSweep();
    this.audio.sfx('sm');
    this.pushToast('Subnet Manager 正在扫描子网、分配 LID 并下发 LFT（观察金色管理包）', 'info');
    this.bumpTopologyMeta();
    this.emit();
  };

  runDiagnosticScan = (): void => {
    this.lastDiagProgress = 0.001;
    this.engine.runDiagnosticScan();
    this.audio.sfx('ui');
    this.pushToast('正在运行硬件/链路诊断扫描（ibdiagnet / 遥测采样）…', 'info');
    this.emit();
  };

  /* ===================== Verbs wrappers ===================== */

  verbsSetEndpoints = (aId: string, bId: string): void => { this.engine.setVerbsEndpoints(aId, bId); this.emit(); };
  verbsSwap = (): void => { this.engine.verbsSwap(); this.audio.sfx('ui'); this.emit(); };
  verbsOobExchange = (mode: 'oob' | 'cm'): void => {
    const r = this.engine.verbsOobExchange(mode);
    this.pushToast(r.message, r.ok ? 'success' : 'error');
    this.audio.sfx(r.ok ? 'pickup' : 'error');
    this.emit();
  };
  verbsModifyQp = (side: 'a' | 'b', target: QPState): void => {
    const r = this.engine.verbsModifyQp(side, target);
    if (!r.ok) { this.audio.sfx('error'); this.pushToast(r.message, 'error'); }
    else {
      this.audio.sfx('ui');
      const v = this.engine.getVerbsState();
      if (v.a.state === 'RTS' && v.b.state === 'RTS') {
        this.localFlags.qpBothRts = 1;
        this.engine.setFlag('qpBothRts', 1);
      }
      if (target === 'RESET' && this.engine.getFlags().qpBothRts === 0) this.localFlags.qpBothRts = 0;
    }
    this.emit();
  };
  verbsPostRecv = (side: 'a' | 'b', count?: number): void => {
    const before = this.engine.getVerbsState()[side].recvWqes;
    this.engine.verbsPostRecv(side, count);
    const afterState = this.engine.getVerbsState()[side];
    if (afterState.recvWqes <= before) {
      this.audio.sfx('error');
      const why = afterState.state === 'RESET'
        ? `QP 当前为 RESET：按规范需先推进到 INIT（然后可继续 RTR→RTS）才能 ibv_post_recv`
        : afterState.state === 'ERR'
          ? 'QP 处于 ERR：必须先 ERR→RESET→INIT 恢复后再投递 RQ'
          : '接收队列已满或投递被拒绝（见下方事件流详情）';
      this.pushToast(`${side.toUpperCase()} 投递 Recv 未成功：${why}`, 'warn');
    } else {
      this.audio.sfx('ui');
    }
    this.emit();
  };
  verbsSetAccess = (side: 'a' | 'b', scope: 'mr' | 'qp', key: keyof AccessFlags, value: boolean): void => {
    this.engine.verbsSetAccess(side, scope, key, value);
    this.emit();
  };
  verbsUpdateConfig = (patch: Partial<Omit<VerbsLabConfig, 'faults'>>): void => {
    this.engine.verbsUpdateConfig(patch);
    this.emit();
  };
  verbsSetFault = (kind: VerbFaultKind, enabled: boolean): void => {
    this.engine.verbsSetFault(kind, enabled);
    if (enabled) this.audio.sfx('hit');
    this.emit();
  };
  verbsPollCq = (side: 'a' | 'b'): void => {
    const polled = this.engine.verbsPollCq(side);
    if (polled.length > 0) this.audio.sfx('pickup');
    else this.pushToast(`${side.toUpperCase()} 端 CQ 当前没有可取出的 CQE（或处于错误状态）`, 'info');
    this.emit();
  };
  verbsSend = (opcode: VerbOpcode): void => {
    const r = this.engine.verbsSend(opcode);
    if (!r.ok) { this.audio.sfx('error'); this.pushToast(r.message, 'error'); }
    else { this.audio.sfx('doorbell'); this.pushToast(r.message, 'info'); }
    this.emit();
  };
  verbsResetAll = (): void => { this.engine.verbsResetAll(); this.audio.sfx('ui'); this.emit(); };

  /* ===================== CLI / hints / misc ===================== */

  runCli = (command: string): string => {
    this.lessonCliHistory.push(command);
    if (this.lessonCliHistory.length > 20) this.lessonCliHistory.shift();
    return this.engine.runCli(command);
  };

  clearEvents = (): void => { this.engine.clearEvents(); this.emit(); };

  pushTerminalCommand = (cmd: string): void => {
    const clean = cmd.trim();
    if (!clean) return;
    this.lessonCliHistory.push(clean);
    if (this.lessonCliHistory.length > 20) this.lessonCliHistory.shift();
    let output = '';
    try { output = this.engine.runCli(clean); } catch (err) { output = `命令执行异常：${String(err)}`; }
    this.terminalHistory = [...this.terminalHistory.slice(-59), { cmd: clean, output }];
    if (clean.startsWith('opensm') || clean.startsWith('sm ')) this.bumpTopologyMeta();
    if (clean.startsWith('set ')) {
      // Engine mutates shared topology policy; refresh metadata so UI reflects it immediately.
      this.bumpTopologyMeta();
      const v = this.engine.getVerbsState();
      v.a.qpType = this.topology.policy.qpType;
      v.b.qpType = this.topology.policy.qpType;
    }
    if (clean.startsWith('ib_write_bw') || clean.startsWith('ib_read_bw') || clean.startsWith('ib_send_bw')) this.audio.sfx('doorbell');
    else this.audio.sfx('ui');
    this.emit();
  };

  useHint = (): string => {
    const def = this.activeMissionDef();
    if (!def || def.hints.length === 0) return '观察链路颜色、队列柱高度与右侧检查器里的 notes。';
    const idx = Math.min(this.missionRuntime.hintsUsed, def.hints.length - 1);
    this.missionRuntime.hintsUsed++;
    const hint = def.hints[idx];
    this.audio.sfx('ui');
    this.emit();
    return hint;
  };

  /* ===================== Scene callbacks (wired in boot.ts) ===================== */

  handleDeviceClick = (id: string): void => {
    if (this.fsm.state !== 'playing' && this.fsm.state !== 'title') return;
    if (this.fsm.state === 'title') { this.focusDevice(id); return; }
    const mode = this.selection.interactionMode;
    if (mode === 'connect') {
      if (!this.selection.pendingConnectSourceId) {
        this.selection.pendingConnectSourceId = id;
        this.selection.deviceId = id;
        this.selection.linkId = null;
        const dev = this.topology.devices.find((d) => d.id === id);
        this.pushToast(`连线源已选：${dev?.label ?? id}，请点击目标设备 B（Esc 取消）`, 'info');
        this.emit();
      } else if (this.selection.pendingConnectSourceId === id) {
        this.selection.pendingConnectSourceId = null;
        this.pushToast('已取消连线源（不允许自连：请点另一台目标设备 B，或按 Esc 退出连线）', 'info');
        this.emit();
      } else {
        const from = this.selection.pendingConnectSourceId;
        this.connectDevices(from, id);
      }
      return;
    }
    if (mode === 'delete') { this.removeDevice(id); return; }
    this.selectDevice(id);
  };

  handleLinkClick = (id: string): void => {
    if (this.fsm.state !== 'playing') return;
    if (this.selection.interactionMode === 'delete') { this.removeLink(id); return; }
    this.selectLink(id);
  };

  handleTokenClick = (id: number): void => {
    if (this.fsm.state !== 'playing') return;
    this.selectPacket(id);
  };

  handleGroundClick = (_x: number, _z: number): void => {
    if (this.fsm.state !== 'playing') return;
    if (this.selection.interactionMode === 'connect' && this.selection.pendingConnectSourceId) {
      this.selection.pendingConnectSourceId = null;
      this.pushToast('已取消连线', 'info');
      this.emit();
      return;
    }
    if (!this.selection.deviceId && !this.selection.linkId && !this.selection.packetId) return;
    this.clearSelection();
  };

  /* ===================== Keyboard & snapshot ===================== */

  private onKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
    if (e.code === 'Escape' && performance.now() - this.lastSelectPointerDownAt < 600) return;
    if (document.querySelector('.modal-backdrop')) return;
    if (e.metaKey || e.ctrlKey) {
      if (this.fsm.state === 'playing' && e.code === 'KeyZ' && !e.shiftKey) { e.preventDefault(); this.undo(); }
      else if (this.fsm.state === 'playing' && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey))) { e.preventDefault(); this.redo(); }
      return;
    }
    if (e.code === 'Backquote') {
      e.preventDefault();
      document.getElementById('fl-terminal-toggle')?.click();
      return;
    }
    if (e.code === 'Slash' && e.shiftKey) {
      e.preventDefault();
      document.getElementById('fl-handbook-open')?.click();
      return;
    }
    if (this.fsm.state === 'title') {
      if (e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); this.enterPlay('mission', this.firstUnfinishedMissionId()); }
      return;
    }
    if (e.code === 'Escape') {
      e.preventDefault();
      if (this.fsm.state === 'playing') {
        if (this.selection.pendingConnectSourceId || this.selection.interactionMode !== 'inspect') {
          this.selection.pendingConnectSourceId = null;
          this.selection.interactionMode = 'inspect';
          this.pushToast('已返回观察选择模式', 'info');
          this.emit();
        } else this.pauseGame();
      } else if (this.fsm.state === 'paused') this.resumeGame();
      return;
    }
    if (this.fsm.state !== 'playing') return;
    if (e.code === 'Space') { e.preventDefault(); this.setSimPaused(!this.simPaused); }
    else if (e.code === 'KeyF') {
      if (this.selection.deviceId) this.focusDevice(this.selection.deviceId);
      else if (this.selection.linkId) this.focusLink(this.selection.linkId);
      else this.focusOverview();
    } else if (e.code === 'KeyU') this.runSmSweep();
    else if (e.code === 'KeyX') { this.toggleExplode(); }
    else if (e.code === 'Digit1') this.setInteractionMode('inspect');
    else if (e.code === 'Digit2') this.setInteractionMode('connect');
    else if (e.code === 'Digit3') this.setInteractionMode('move');
  };

  private buildDeviceDetail(id: string): DeviceDetail | null {
    const device = this.topology.devices.find((d) => d.id === id);
    if (!device) return null;
    const metric = this.engine.getDeviceMetric(id);
    const roleMap: Record<DeviceKind, string> = {
      gpu: `GPU 加速器（HBM ${device.memoryGb} GB · PCIe Gen${device.pcieGen} · NVLink Gen${device.nvlinkGen}）`,
      cpu: `CPU 插槽 / PCIe Root Complex（NUMA ${device.numa}）`,
      pcieSwitch: 'PCIe Switch（逻辑上 1 个 USP + 多个虚拟 PCI-to-PCI 桥 DSP）',
      nvSwitch: 'NVSwitch 交换芯片（Non-blocking Crossbar · 支持 NVLS 在网归约/多播）',
      nic: `HCA / 网卡（${device.nicRole === 'supernic' ? 'SuperNIC 支持遥测/重排' : device.nicRole === 'dpu' ? 'DPU' : '标准 RDMA HCA'}）`,
      storage: 'NVMe 存储 Endpoint（PCIe / NVMe-oF 目标）',
      ibLeaf: 'InfiniBand 叶交换机（LID LFT 二层转发）',
      ibSpine: 'InfiniBand 脊交换机（LFT / 自适应路由核心）',
      ethLeaf: '以太网叶交换机（RoCEv2 L3 ECMP / PFC / ECN）',
      ethSpine: '以太网脊交换机（L3 路由 / ECMP / ECN）',
      sm: 'Subnet Manager（子网控制面：拓扑发现、LID 分配、LFT 下发）',
    };
    const portLinks = this.topology.links
      .filter((l) => l.a === id || l.b === id)
      .map((l) => {
        const peerId = l.a === id ? l.b : l.a;
        const peer = this.topology.devices.find((d) => d.id === peerId);
        const lm = this.engine.getLinkMetric(l.id);
        return { linkId: l.id, peerId, peerLabel: peer?.label ?? peerId, medium: l.medium, speedGbps: l.speedGbps, status: l.status, utilPct: Math.round(Math.max(lm.abUtil, lm.baUtil) * 100) };
      });
    const switchRows = topo.isExternalSwitch(device.kind) || device.kind === 'sm'
      ? topo.getSwitchForwardingRows(this.topology, id)
      : [];
    const topoRowParts: string[] = [];
    if (device.kind === 'gpu') {
      const others = this.topology.devices.filter((d) => d.kind === 'gpu' && d.id !== id).slice(0, 6);
      for (const o of others) {
        const r = topo.findPath(this.topology, id, o.id, { purpose: 'p2p' });
        topoRowParts.push(`${o.label.slice(0, 8)}:${r.p2pClass ?? (r.kind === 'staging' ? 'SHM' : r.kind)}`);
      }
    }
    return {
      device, metric, roleText: roleMap[device.kind],
      pcieTopoRow: topoRowParts.join('  ') || `${device.label} · PCIe ${device.pcieGen ?? ''} · rail ${device.rail}`,
      portLinks, switchRows, notes: this.engine.getDeviceNotes(id),
    };
  }

  private buildLinkDetail(id: string): LinkDetail | null {
    const link = this.topology.links.find((l) => l.id === id);
    if (!link) return null;
    const labelA = this.topology.devices.find((d) => d.id === link.a)?.label ?? link.a;
    const labelB = this.topology.devices.find((d) => d.id === link.b)?.label ?? link.b;
    const metric = this.engine.getLinkMetric(id);
    const pcieEstimate = link.medium === 'pcie'
      ? topo.estimatePcieBandwidth(link.pcieGen ?? 5, link.lanes || 16, link.mpsBytes || 256, 64, 'read')
      : null;
    return {
      link, metric, labelA, labelB, pcieEstimate, notes: this.engine.getLinkNotes(id),
    };
  }

  private rebuildSnapshot(): void {
    if (this.explodeState.deviceId && !this.topology.devices.some((d) => d.id === this.explodeState.deviceId)) this.resetExplode();
    if (this.soloFlowId && !this.engine.getFlows().some((f) => f.id === this.soloFlowId && f.status === 'active')) {
      this.soloFlowId = null;
      this.followSoloParticle = false;
    }
    const st = this.engine.getStats();
    const rs = this.scene.getStats();
    const devLabelById = new Map<string, string>();
    for (const d of this.topology.devices) devLabelById.set(d.id, d.label);
    const phases: GamePhase = this.fsm.state;
    const v = this.engine.getVerbsState();
    const verbsCopy = {
      ...v,
      a: { ...v.a, qpAccess: { ...v.a.qpAccess }, mrAccess: { ...v.a.mrAccess } },
      b: { ...v.b, qpAccess: { ...v.b.qpAccess }, mrAccess: { ...v.b.mrAccess } },
      config: { ...v.config, faults: { ...v.config.faults } },
      counters: { ...v.counters },
      recentCqes: v.recentCqes.slice(0, 24).map((c) => ({ ...c })),
    };
    if (verbsCopy.a.state === 'RTS' && verbsCopy.b.state === 'RTS') {
      this.localFlags.qpBothRts = 1;
      this.engine.setFlag('qpBothRts', 1);
    } else if (this.localFlags.qpBothRts && (verbsCopy.a.state === 'ERR' || verbsCopy.b.state === 'ERR' || verbsCopy.a.state === 'RESET' || verbsCopy.b.state === 'RESET')) {
      this.localFlags.qpBothRts = 0;
      this.engine.setFlag('qpBothRts', 0);
    }

    let packetDetail = this.lastPacketCache;
    if (this.selection.packetId !== null) {
      const fresh = this.engine.getPacketInspection(this.selection.packetId);
      if (fresh) {
        this.lastPacketCache = fresh;
        packetDetail = fresh;
      }
    }

    const slots = storage.get<SlotMap>(TOPOLOGY_SLOTS_KEY, {});
    const savedSlots = Object.values(slots).sort((a, b) => b.savedAt - a.savedAt).map((s) => ({ name: s.name, savedAt: s.savedAt }));
    const flags = { ...this.engine.getFlags(), ...this.localFlags };
    const statsCopy = { ...st };
    const events: EventLogEntry[] = this.engine.getEvents(70);

    this.snapshot = {
      phase: phases,
      mode: this.mode,
      topology: this.topology,
      topologyVersion: this.topologyVersion,
      topologyName: this.topology.name,
      topologySummary: this.topologySummary,
      topologyIssues: this.topologyIssues,
      mission: { ...this.missionRuntime, objectives: this.missionRuntime.objectives.map((o) => ({ ...o })) },
      resultModal: this.resultModal,
      missionRecords: this.missionRecords,
      simPaused: this.simPaused,
      timeScale: this.timeScale,
      simTimeSec: this.engine.getRenderState().simTimeSec,
      fps: rs.fps,
      drawCalls: rs.drawCalls,
      triangles: rs.triangles,
      rendererString: rs.rendererString,
      stats: statsCopy,
      timeSeries: this.engine.getTimeSeries().map((t: TimeSample) => ({ ...t })),
      devices: this.topology.devices.map((d) => {
        const m = this.engine.getDeviceMetric(d.id);
        return {
          id: d.id, label: d.label, kind: d.kind, hostId: d.hostId, numa: d.numa, rail: d.rail, bdf: d.bdf,
          ip: d.ip, lid: d.lid, linkState: !d.enabled ? 'Disabled' : d.lid === 0xffff && this.topology.policy.fabric === 'ib' ? 'Init' : 'Active',
          txGbps: m.txGbps, rxGbps: m.rxGbps, queueMb: m.queueMb, smBusyPct: m.smBusyPct, hasError: m.hasError,
        };
      }),
      links: this.topology.links.map((l) => {
        const m = this.engine.getLinkMetric(l.id);
        return {
          id: l.id, a: l.a, b: l.b,
          labelA: devLabelById.get(l.a) ?? l.a,
          labelB: devLabelById.get(l.b) ?? l.b,
          medium: l.medium, speedGbps: l.speedGbps, lanes: l.lanes, status: l.status, health: l.health,
          utilPct: Math.round(Math.max(m.abUtil, m.baUtil) * 100), queueMb: m.abQueueMb + m.baQueueMb,
          pausedPriorities: m.pausedPrioritiesAb.length ? m.pausedPrioritiesAb : m.pausedPrioritiesBa,
          ecnPct: m.ecnPct, creditsPct: Math.min(m.abCreditsPct, m.baCreditsPct),
        };
      }),
      flows: this.engine.getFlows().slice(0, 80),
      qps: this.engine.getQpSummaries().slice(0, 80),
      selection: { ...this.selection },
      explode: { ...this.explodeState },
      soloFlowId: this.soloFlowId,
      soloFlowPath: this.soloFlowId ? this.buildSoloFlowPath() : null,
      followSoloParticle: this.followSoloParticle && Boolean(this.soloFlowId),
      heroParticle: this.scene.getHeroParticleTelemetry?.() ?? null,
      lesson: { ...this.lessonState, completedLessons: [...this.completedLessonsSet] },
      practiceMastery: { ...this.practiceMastery },
      deviceDetail: this.selection.deviceId ? this.buildDeviceDetail(this.selection.deviceId) : null,
      linkDetail: this.selection.linkId ? this.buildLinkDetail(this.selection.linkId) : null,
      packetDetail,
      verbs: verbsCopy,
      events,
      terminalHistory: this.terminalHistory,
      benchmarkRows: this.benchmarkRows,
      validation: { active: this.validation.active, label: this.validation.label, progress: this.validation.progress },
      diagnosisReport: this.engine.getDiagnosisState().report,
      diagnosisProgress: this.engine.getDiagnosisState().progress,
      savedSlots,
      toasts: [...this.toasts],
      muted: this.audio.muted,
      quality: this.quality,
      layerVisibility: { ...this.layerVisibility },
      heatmapMode: this.heatmapMode,
      autoRotate: this.autoRotate,
      tutorial: { ...this.tutorial, steps: this.tutorial.steps.map((s) => ({ ...s })) },
      flags,
    };
    this.audio.setIntensity(Math.min(1, statsCopy.retransPct / 20 + statsCopy.pfcPausePerSimSec / 10));

    for (const fn of this.listeners) {
      try { fn(); } catch { /* isolate listener failure */ }
    }
  }

  /* ===================== Hands-on Curriculum (Learn by Doing) ===================== */

  private emitOpenPanel(side: 'left' | 'right', tab: string): void {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fl-open-panel', { detail: { side, tab } }));
    }
  }

  private resolveLessonTarget(key: string): string | undefined {
    return this.lessonTargets[key] ?? (this.topology.devices.some((d) => d.id === key) ? key : undefined);
  }

  private computeLessonFocusIds(): string[] {
    if (!this.lessonState.active || this.lessonState.completedLesson || !this.lessonState.lessonId) return [];
    const def = getLessonById(this.lessonState.lessonId);
    const step = def?.steps[this.lessonState.stepIndex];
    if (!step?.focus) return [];
    const out: string[] = [];
    for (const k of step.focus) {
      const id = this.resolveLessonTarget(k);
      if (id && !out.includes(id)) out.push(id);
    }
    return out;
  }

  private buildLessonEvalContext(): LessonEvalContext {
    const rs = this.engine.getRenderState();
    let selectedExplodePartName = '';
    if (this.explodeState.partKey) {
      const dev = this.topology.devices.find((d) => d.id === (this.explodeState.deviceId ?? this.selection.deviceId)) ?? this.topology.devices[0];
      if (dev) {
        try { selectedExplodePartName = getExplodedPartSpec(variantKeyForDeviceModel(dev, this.topology), this.explodeState.partKey).name; }
        catch { selectedExplodePartName = this.explodeState.partKey; }
      }
    }
    return {
      targets: this.lessonTargets,
      devices: this.topology.devices,
      links: this.topology.links,
      policy: this.topology.policy,
      deviceMetrics: rs.deviceMetrics,
      linkMetrics: rs.linkMetrics,
      selection: { deviceId: this.selection.deviceId, linkId: this.selection.linkId, packetId: this.selection.packetId },
      explode: { open: this.explodeState.open, partKey: this.explodeState.partKey, deviceId: this.explodeState.deviceId },
      selectedExplodePartName,
      simPaused: this.simPaused,
      stats: this.engine.getStats(),
      flows: this.engine.getFlows(),
      flowVisuals: rs.flowVisuals || [],
      flags: { ...this.engine.getFlags(), ...this.localFlags },
      verbs: this.engine.getVerbsState(),
      cliHistory: this.lessonCliHistory,
      signals: {
        ...this.lessonSignals,
        __soloFlow: this.soloFlowId ? 1 : 0,
        __followCamera: this.followSoloParticle ? 1 : 0,
      },
    };
  }

  private checkLessonProgress(): void {
    if (!this.lessonState.active || !this.lessonState.lessonId) return;
    // Latch first observation of PFC pause so momentary XOFF pulses are never missed between 200ms UI checks
    const rs = this.engine.getRenderState();
    if (Object.values(rs.linkMetrics).some((m) => m.abPaused || m.baPaused)) this.lessonSignals.pfcSeen = 1;

    if (this.lessonState.completedLesson) return;
    const def = getLessonById(this.lessonState.lessonId);
    if (!def) return;

    let advanced = false;
    while (this.lessonState.stepIndex < def.steps.length) {
      const step = def.steps[this.lessonState.stepIndex];
      if (!evaluateLessonCondition(step.condition, this.buildLessonEvalContext())) break;
      this.lessonState.stepIndex++;
      advanced = true;
    }

    if (this.lessonState.stepIndex >= def.steps.length) {
      this.completeCurrentLesson(def.id);
      return;
    }
    if (advanced) {
      this.audio.sfx('pickup');
      this.emit();
    }
  }

  private completeCurrentLesson(lessonId: string): void {
    const def = getLessonById(lessonId);
    if (!def) return;
    this.lessonState.completedLesson = true;
    this.lessonState.stepIndex = def.steps.length;
    this.completedLessonsSet.add(lessonId);
    storage.set(LESSON_DONE_STORAGE_KEY, [...this.completedLessonsSet]);
    const nowIso = new Date().toISOString();
    for (const secId of def.encyclopediaIds) {
      this.practiceMastery[secId] = { lessonId: def.id, title: def.title, takeaways: def.knowledgeGained, masteredAt: nowIso };
    }
    storage.set(PRACTICE_MASTERY_STORAGE_KEY, this.practiceMastery);
    this.audio.sfx('pickup');
    this.emit();
  }

  startLesson = (lessonId: string): void => {
    const def = getLessonById(lessonId);
    if (!def) return;
    if (this.fsm.state === 'gameover') this.closeResult();
    if (this.fsm.state === 'paused') this.resumeGame();
    if (this.fsm.state !== 'playing') this.transition('playing');
    this.resultModal = null;
    this.stopAllTraffic();

    const built = buildLessonTopology(lessonId);
    this.lessonTargets = built.targets;
    this.loadTopologyIntoWorld(built.topology, true);
    this.mode = 'sandbox';
    Object.assign(this.topology.policy, def.policyDefaults ?? {});
    Object.assign(this.engine.topology.policy, def.policyDefaults ?? {});

    if (def.needsSmDown) {
      const ext = this.engine as unknown as { forceIbSubnetDown?: () => void };
      if (ext.forceIbSubnetDown) ext.forceIbSubnetDown();
      for (const d of this.topology.devices) if (d.kind === 'nic' || d.kind === 'ibLeaf' || d.kind === 'ibSpine') d.lid = 0xffff;
      this.engine.setTopology(this.topology, { preservePolicy: true });
      const ext2 = this.engine as unknown as { forceIbSubnetDown?: () => void };
      if (ext2.forceIbSubnetDown) ext2.forceIbSubnetDown();
    }
    this.bumpTopologyMeta();

    if (def.setupVerbsEndpoints) {
      const nicA = this.resolveLessonTarget('nicA') ?? this.topology.devices.find((d) => d.kind === 'nic')?.id;
      const nicB = this.resolveLessonTarget('nicB') ?? this.topology.devices.filter((d) => d.kind === 'nic')[1]?.id;
      if (nicA && nicB) {
        this.engine.setVerbsEndpoints(nicA, nicB);
        this.engine.verbsResetAll();
      }
    }

    this.heatmapMode = 'flow';
    this.simPaused = false;
    this.timeScale = 1;
    this.autoRotate = false;
    this.scene.setAutoRotate(false);
    this.lessonSignals = {};
    this.lessonCliHistory = [];
    this.lessonCheckAccum = 0;
    this.lessonState = { active: true, lessonId, stepIndex: 0, completedLesson: false };

    if (lessonId === 'lab-08-ib-clos') this.runSmSweep();
    if (this.topology.devices.length <= 2 && typeof this.scene.focusDeviceGroup === 'function') {
      this.scene.focusDeviceGroup(this.topology.devices.map((d) => d.id));
    }
    this.checkLessonProgress();
    this.emit();
    this.emitOpenPanel('left', 'traffic');
    this.emitOpenPanel('right', def.initialRightTab ?? 'inspect');
  };

  exitLesson = (): void => {
    this.lessonState.active = false;
    this.sceneUi.coachFocusDeviceIds = [];
    this.emit();
  };

  runLessonPrimaryAction = (): void => {
    if (!this.lessonState.active || this.lessonState.completedLesson || !this.lessonState.lessonId) return;
    const def = getLessonById(this.lessonState.lessonId);
    const step = def?.steps[this.lessonState.stepIndex];
    if (step?.action) this.executeLessonAction(step.action);
    this.checkLessonProgress();
    this.emit();
  };

  runLessonSecondaryAction = (): void => {
    if (!this.lessonState.active || this.lessonState.completedLesson || !this.lessonState.lessonId) return;
    const def = getLessonById(this.lessonState.lessonId);
    const step = def?.steps[this.lessonState.stepIndex];
    if (step?.secondary) {
      this.executeLessonAction(step.secondary.action);
      this.checkLessonProgress();
      this.emit();
    }
  };

  skipLessonStep = (): void => {
    if (!this.lessonState.active || this.lessonState.completedLesson || !this.lessonState.lessonId) return;
    const def = getLessonById(this.lessonState.lessonId);
    if (!def) return;
    this.lessonState.stepIndex++;
    if (this.lessonState.stepIndex >= def.steps.length) this.completeCurrentLesson(def.id);
    else this.emit();
  };

  private executeLessonAction(action: LessonAction): void {
    const t = (k: string): string | undefined => this.resolveLessonTarget(k);
    switch (action.type) {
      case 'selectTarget': {
        const id = t(action.target);
        if (id) { this.selectDevice(id); this.emitOpenPanel('right', 'inspect'); }
        break;
      }
      case 'openExplodeOnTarget': {
        const id = t(action.target);
        if (id) {
          this.selectDevice(id);
          if (!this.explodeState.open || this.explodeState.deviceId !== id) this.toggleExplode(id);
        }
        break;
      }
      case 'selectPartKeyword': {
        const id = t(action.target);
        const dev = id ? this.topology.devices.find((d) => d.id === id) : undefined;
        if (dev) {
          if (!this.explodeState.open || this.explodeState.deviceId !== dev.id) {
            this.selectDevice(dev.id);
            this.toggleExplode(dev.id);
          }
          const vKey = variantKeyForDeviceModel(dev, this.topology);
          const keys = explodeLayerKeysForDevice(dev, this.topology);
          const match = keys.find((k) => getExplodedPartSpec(vKey, k).name.includes(action.keyword)) ?? keys[0];
          if (match) this.selectExplodePart(match);
        }
        break;
      }
      case 'connectTargets': {
        const a = t(action.a), b = t(action.b);
        if (a && b) this.connectDevices(a, b, action.medium ? { medium: action.medium } : undefined);
        break;
      }
      case 'connectNicsToSwitch': {
        const swId = t(action.switchTarget);
        const med: LinkMedium = this.topology.policy.fabric === 'ib' ? 'ib' : 'eth';
        if (swId) for (const nk of action.nicTargets) {
          const nid = t(nk);
          if (nid) this.connectDevices(nid, swId, { medium: med });
        }
        break;
      }
      case 'startP2pBetween': {
        const a = t(action.src), b = t(action.dst);
        if (a && b) this.startP2p({ srcId: a, dstId: b, opcode: 'RDMA_WRITE', continuous: true, mb: 64 });
        break;
      }
      case 'setPolicy': {
        this.updatePolicy(action.patch);
        if (action.restartFlowBetween) {
          const [sa, sb] = action.restartFlowBetween;
          const a = t(sa), b = t(sb);
          this.stopAllTraffic();
          if (a && b) this.startP2p({ srcId: a, dstId: b, opcode: 'RDMA_WRITE', continuous: true, mb: 64 });
        }
        break;
      }
      case 'setSimPaused':
        this.setSimPaused(action.paused);
        break;
      case 'runSmSweep':
        this.runSmSweep();
        break;
      case 'inspectLinkBetween': {
        const a = t(action.a), b = t(action.b);
        const link = this.topology.links.find((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a));
        if (link) { this.selectLink(link.id); this.emitOpenPanel('right', 'inspect'); }
        break;
      }
      case 'inspectTargetSwitch': {
        const id = t(action.target);
        if (id) { this.selectDevice(id); this.emitOpenPanel('right', 'inspect'); }
        break;
      }
      case 'runCli':
        this.runCli(action.command);
        break;
      case 'soloFirstFlow': {
        if (!this.soloFlowId) {
          const active = this.engine.getFlows().find((f) => f.status === 'active') ?? this.engine.getRenderState().flowVisuals[0];
          if (active) this.toggleSoloFlow(active.id);
        }
        break;
      }
      case 'enableFollowCamera': {
        if (!this.soloFlowId) {
          const active = this.engine.getFlows().find((f) => f.status === 'active');
          if (active) this.toggleSoloFlow(active.id);
        }
        this.setFollowSoloParticle(true);
        break;
      }
      case 'captureFlowPacket':
        this.inspectFlowPacket(null);
        break;
      case 'startIncastDemo': {
        this.stopAllTraffic();
        this.updatePolicy({ pfcEnabled: true, ecnEnabled: false, ccEnabled: false, cnpBlocked: false, xoffMb: 0.8, xonMb: 0.4 });
        const dst = t('dstGpu');
        const srcKeys = Object.keys(this.lessonTargets).filter((k) => k.startsWith('srcGpu')).sort();
        if (dst) {
          for (const sk of srcKeys) {
            const sid = t(sk);
            if (sid && sid !== dst) this.startP2p({ srcId: sid, dstId: dst, opcode: 'RDMA_WRITE', continuous: true, mb: 128 });
          }
        }
        this.setTimeScale(4);
        break;
      }
      case 'verbsOob':
        if (!this.engine.getVerbsState().oobExchanged) this.verbsOobExchange('oob');
        break;
      case 'verbsBringBothRts': {
        const v0 = this.engine.getVerbsState();
        if (v0.a.state !== 'RTS') this.verbsModifyQp('a', 'INIT');
        if (v0.b.state !== 'RTS') this.verbsModifyQp('b', 'INIT');
        if (!this.engine.getVerbsState().oobExchanged) this.verbsOobExchange('oob');
        this.verbsModifyQp('a', 'RTR');
        this.verbsModifyQp('b', 'RTR');
        this.verbsModifyQp('a', 'RTS');
        this.verbsModifyQp('b', 'RTS');
        break;
      }
      case 'verbsPostRecv':
        this.verbsPostRecv('b', 8);
        break;
      case 'verbsWriteImm':
        this.verbsUpdateConfig({ signaled: true });
        this.verbsSend('RDMA_WRITE_IMM');
        this.engine.verbsPollCq('a');
        this.engine.verbsPollCq('b');
        break;
      case 'startCollective': {
        const algo = action.algo ?? this.topology.policy.collectiveAlgo;
        this.updatePolicy({ collectiveAlgo: algo, ...(algo === 'nvls' ? { nvls: true } : {}) });
        this.startCollective({ algo });
        break;
      }
      case 'setCollectiveAlgo':
        this.updatePolicy({ collectiveAlgo: action.algo, ...(action.algo === 'nvls' ? { nvls: true } : {}) });
        break;
      default:
        break;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('pointerdown', this.onWindowPointerDownCapture, true);
    storage.set(SAVE_KEY, { missionRecords: this.missionRecords, quality: this.quality } satisfies ProgressSave);
    this.engine.stopAllTraffic();
    this.engine.dispose();
    this.listeners.clear();
  }
}

export { safeUnsubscribe };
