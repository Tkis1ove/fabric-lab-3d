import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { computeSegmentPace } from './channelCongestion';
import type {
  Device,
  DeviceMetric,
  HeroBlockKind,
  HeroParticleTelemetry,
  Link,
  LinkMedium,
  LinkMetric,
  Quality,
  SceneCallbacks,
  SceneUiState,
  SimRenderState,
  Topology,
  TopologyHost,
} from '../model';
import type { ISceneManager, SceneRenderStats } from '../contracts';
import {
  MEDIUM_CABLE_HEX,
  MEDIUM_CABLE_RADIUS,
  MEDIUM_FLOW_HEX,
  MEDIUM_FLOW_RADIUS,
  SEM,
  deviceAccentHex,
  formatRateGbps,
  isExternalRackKind,
  isSwitchKind,
  kindShortLabel,
  writeCreditColor,
  writeQueueColor,
  writeUtilColor,
} from './palette';
import {
  DeviceMaterials,
  FanAnchor,
  PartBucket,
  VariantGeometry,
  buildExplodedLayers,
  buildFanRotorGeometry,
  buildVariantGeometry,
  createDeviceMaterials,
  type ExplodedVariantGeom,
} from './builders';
import { FlowMaterialBundle, createFlowMaterial, createGroundMaterial } from './shaders';
import { LabelOverlay, LayerTagOverlay, TooltipOverlay, type LayerTagItem } from './overlays';
import { getExplodedPartSpec } from '../content/explodedParts';

/* ===================== Budget & tuning constants ===================== */

const SAMPLES = 32; // precomputed curve lookup samples per direction
const FLOW_UV_DENSITY = 0.62; // flow light pulses per world unit
const TOKEN_DATA_CAP = 420;
const TOKEN_FB_CAP = 420;
const TOKEN_CTRL_CAP = 260;
const RING_FX_CAP = 120;
const BURST_CAP = 90;
const BURST_CUBES_MAX = 10;
const QUEUE_CAP = 640;
const PFC_RING_CAP = 720;
const PFC_DOT_CAP = 180;
const MARK_CAP = 180;
const HL_ORB_CAP = 64;
const SELECT_RING_CAP = 384;
const BEACON_CAP = 96;
const FAN_CAP = 64;
const LABEL_CAND_CAP = 320;
const LOCAL_RIPPLE_CAP = 16;

const DEFAULT_LINK_METRIC: LinkMetric = {
  abUtil: 0,
  baUtil: 0,
  abQueueMb: 0,
  baQueueMb: 0,
  ecnPct: 0,
  fecNPct: 0,
  abPaused: false,
  baPaused: false,
  pausedPrioritiesAb: [],
  pausedPrioritiesBa: [],
  abCreditsPct: 100,
  baCreditsPct: 100,
  cnpPerSimSec: 0,
  pfcPerSimSec: 0,
  dropPerSimSec: 0,
  retransPct: 0,
  throughputGbps: 0,
};

const DEFAULT_DEV_METRIC: DeviceMetric = {
  txGbps: 0,
  rxGbps: 0,
  utilization: 0,
  queueMb: 0,
  smBusyPct: 0,
  hbmUtilPct: 0,
  activeFlows: 0,
  hasError: false,
  lftReady: false,
};

/* Module-level reusable temporaries — zero per-frame allocations in hot loops. */
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _tan = new THREE.Vector3();
const _proj = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _quat2 = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _zAxis = new THREE.Vector3(0, 0, 1);
const _col = new THREE.Color();
const _col2 = new THREE.Color();
const _col3 = new THREE.Color();
const _white = new THREE.Color(1, 1, 1);
const _black = new THREE.Color(0, 0, 0);
const _ndc = new THREE.Vector2();
const _euler = new THREE.Euler();
const _flowOut = { speed: 1, alpha: 0.1 };

const C_PCIE = new THREE.Color(SEM.pcie);
const C_NVLINK = new THREE.Color(SEM.nvlink);
const C_SMP = new THREE.Color(SEM.smp);
const C_IB = new THREE.Color(SEM.ib);
const C_ETH = new THREE.Color(SEM.eth);
const C_UEC = new THREE.Color(SEM.uec);
const C_ECN = new THREE.Color(SEM.ecn);
const C_CNP = new THREE.Color(SEM.cnp);
const C_PFC = new THREE.Color(SEM.pfc);
const C_FCP = new THREE.Color(SEM.fcp);
const C_SM = new THREE.Color(SEM.sm);
const C_DROP = new THREE.Color(SEM.drop);
const C_BECN = new THREE.Color(SEM.uec);
const C_AMBER = new THREE.Color('#f59e0b');
const C_WHITE_CYAN = new THREE.Color('#cffafe');
const C_HIGHLIGHT_DEFAULT = new THREE.Color(SEM.cyan);
const C_SLATE = new THREE.Color('#475569');

const BAR_COLORS = ['#22d3ee', '#38bdf8', '#38bdf8', '#7dd3fc', '#a3e635', '#facc15', '#facc15', '#fb923c', '#fb923c', '#f87171', '#ef4444'];

const COLOR_CACHE = new Map<string, THREE.Color>();
function cachedColor(css: string): THREE.Color {
  let c = COLOR_CACHE.get(css);
  if (!c) {
    c = new THREE.Color(css);
    COLOR_CACHE.set(css, c);
  }
  return c;
}

/* ===================== Runtime structures ===================== */

interface DeviceRuntime {
  device: Device;
  group: THREE.Group;
  pos: THREE.Vector3;
  basePos: THREE.Vector3;
  variantKey: string;
  accentHex: string;
  labelY: number;
  footprint: { x: number; y: number; z: number };
  fanAnchors: FanAnchor[];
  isInternal: boolean;
  isExternalSwitch: boolean;
  pickProxy: THREE.Mesh;
  pausedFlag: boolean;
  sharpBoost: number;
  cachedLoadPct: number;
  cachedText: string;
}

interface VariantPart {
  mesh: THREE.InstancedMesh;
  isGlow: boolean;
}

interface VariantBatch {
  key: string;
  runtimes: DeviceRuntime[];
  parts: VariantPart[];
}

interface LinkRuntime {
  link: Link;
  aRt: DeviceRuntime;
  bRt: DeviceRuntime;
  curveAB: THREE.QuadraticBezierCurve3;
  curveBA: THREE.QuadraticBezierCurve3;
  curveMid: THREE.QuadraticBezierCurve3;
  samplesAB: Float32Array;
  tangAB: Float32Array;
  samplesBA: Float32Array;
  tangBA: Float32Array;
  samplesMid: Float32Array;
  tangMid: Float32Array;
  length: number;
  mid: THREE.Vector3;
  flowStartAB: number;
  flowCountAB: number;
  flowStartBA: number;
  flowCountBA: number;
  flowStateAB: Float32Array;
  flowStateBA: Float32Array;
  cableStart: number;
  cableCount: number;
  cableColorState: number;
  pickMesh: THREE.Mesh;
}

interface LabelCandidate {
  rt: DeviceRuntime;
  priority: number;
  text: string;
  badge: string;
  badgeColor: string;
  borderColor: string;
  dotColor: string;
  barPct: number;
  barColor: string;
  x: number;
  y: number;
}

function labelPrioritySort(a: LabelCandidate, b: LabelCandidate): number {
  return b.priority - a.priority;
}

interface LocalRipple {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  maxScale: number;
}

/**
 * Reusable InstancedMesh pool wrapper — caller pushes matrices/colors each frame, end() commits count.
 */
class InstPool {
  readonly mesh: THREE.InstancedMesh;
  readonly cap: number;
  count = 0;
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, cap: number, parent: THREE.Object3D) {
    this.cap = cap;
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 10000);
    for (let i = 0; i < cap; i++) this.mesh.setColorAt(i, _white);
    if (this.mesh.instanceColor) this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    parent.add(this.mesh);
  }

  begin(): void {
    this.count = 0;
  }

  pushTRS(x: number, y: number, z: number, sx: number, sy: number, sz: number, q: THREE.Quaternion, c: THREE.Color): void {
    if (this.count >= this.cap) return;
    this.p.set(x, y, z);
    this.s.set(sx, sy, sz);
    this.m.compose(this.p, q, this.s);
    this.mesh.setMatrixAt(this.count, this.m);
    this.mesh.setColorAt(this.count, c);
    this.count++;
  }

  pushSimple(x: number, y: number, z: number, scale: number, q: THREE.Quaternion, c: THREE.Color): void {
    this.pushTRS(x, y, z, scale, scale, scale, q, c);
  }

  end(forceVisible = true): void {
    this.mesh.count = this.count;
    this.mesh.visible = forceVisible && this.count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

interface WindowWithProbe extends Window {
  __gameProbe?: () => { x: number; y: number; z: number };
  __GAME_READY__?: boolean;
}

/* ===================== SceneManager ===================== */

export class SceneManager implements ISceneManager {
  private readonly canvas: HTMLCanvasElement;
  private readonly callbacks: SceneCallbacks;
  private readonly parentEl: HTMLElement;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private fogExp2: THREE.FogExp2;
  private envRT: THREE.WebGLRenderTarget | null = null;

  private sun: THREE.DirectionalLight;
  private sunTarget: THREE.Object3D;

  private deviceMats: DeviceMaterials;
  private cableMat: THREE.MeshStandardMaterial;
  private groundMat: THREE.ShaderMaterial;
  private groundShadowMat: THREE.ShadowMaterial;
  private smHaloMat: THREE.MeshStandardMaterial;
  private fanMat: THREE.MeshStandardMaterial;
  private pickMat: THREE.MeshBasicMaterial;
  private flowBundle: FlowMaterialBundle;
  private additiveMat: THREE.MeshBasicMaterial;
  private glowBasicMat: THREE.MeshBasicMaterial;
  private queueMat: THREE.MeshBasicMaterial;
  private tokenMat: THREE.MeshBasicMaterial;
  private dropRingMat: THREE.MeshBasicMaterial;
  private dragLineMat: THREE.LineBasicMaterial;

  private groundMesh: THREE.Mesh;
  private groundShadowMesh: THREE.Mesh;

  // Groups in scene
  private worldGroup: THREE.Group;
  private deviceInstGroup: THREE.Group;
  private logicalNodesGroup: THREE.Group;
  private staticTopologyGroup: THREE.Group;
  private fxGroup: THREE.Group;

  // Topology state
  private topology: Topology | null = null;
  private hostMap = new Map<string, TopologyHost>();
  private deviceMap = new Map<string, Device>();
  private deviceRtMap = new Map<string, DeviceRuntime>();
  private deviceRuntimes: DeviceRuntime[] = [];
  private linkRuntimes: LinkRuntime[] = [];
  private linkRtMap = new Map<string, LinkRuntime>();
  private devicePickMeshes: THREE.Mesh[] = [];
  private linkPickMeshes: THREE.Mesh[] = [];
  private batches = new Map<string, VariantBatch>();
  private variantGeoCache = new Map<string, VariantGeometry>();

  /* ===================== Exploded view (layered assembly) state ===================== */
  private explodeGeomCache = new Map<string, ExplodedVariantGeom>();

  /* ===================== Per-flow coloring & solo focus caches ===================== */
  private flowDirAB = new Map<string, string>();
  private flowDirBA = new Map<string, string>();
  private soloFlowLinks = new Set<string>();
  private soloFlowHex: string | null = null;
  private flowColTmpMap = new Map<string, THREE.Color>();
  private flowLaneShiftMap = new Map<string, number>();

  /* ===================== Continuous per-flow trail renderer (clean, non-additive) ===================== */
  private flowTrailGroup!: THREE.Group;
  private flowTrailPool: {
    mesh: THREE.Mesh; // thin solid flow line (TubeGeometry with vertexColors for local congestion tint)
    mat: THREE.MeshBasicMaterial;
    pickMesh: THREE.Mesh; // detached fat invisible pick proxy for clicking the thin line easily
    pickGeo: THREE.BufferGeometry | null;
    curve: THREE.CatmullRomCurve3 | null;
    segMap: Map<string, { u0: number; u1: number; ab: boolean }>;
    flowId: string;
    linkSeq: readonly string[] | null;
    flowCount: number;
    ox: number;
    oz: number;
    ownedGeo: THREE.BufferGeometry | null;
    channelRadius: number; // line radius (kept field name for compat)
    lineRadius: number;
    dotRadius: number;
    dotCount: number;
    dotU: Float32Array; // arc-length positions (0..1) of flowing dots along this line
    trackU: number; // tracked reference point along line for follow camera & hero telemetry
    cycleT: number;
    travelSec: number;
    particlePos: THREE.Vector3;
    particleU: number;
    segs: { linkId: string; ab: boolean; u0: number; u1: number; fromLabel: string; toLabel: string }[];
    segFactor: Map<string, number>;
    segKind: Map<string, HeroBlockKind>;
    segHold: Map<string, number>;
    segAlert: Map<string, number>;
    segPausedPrio: Map<string, number>;
    speedFactor: number;
    alertAmt: number;
    blockKind: HeroBlockKind;
    pausedPriority: number | undefined;
    tubularSegs: number;
    lineColorDirty: boolean;
  }[] = [];
  private flowDotMesh!: THREE.InstancedMesh; // one shared InstancedMesh for all flowing dots (1 draw call)
  private flowDotFlowIds: string[] = [];
  private readonly flowDotMat4 = new THREE.Matrix4();
  private readonly flowDotPos = new THREE.Vector3();
  private readonly flowDotScale = new THREE.Vector3();
  private readonly flowDotBaseCol = new THREE.Color();
  private readonly flowDotTmpCol = new THREE.Color();
  private readonly lineAlertWarnCol = new THREE.Color();
  private heroTelemetry: HeroParticleTelemetry | null = null;
  private activeTrailsByFlowId = new Map<string, (typeof this.flowTrailPool)[number]>();
  private emptyTrailGeo!: THREE.BufferGeometry;
  private flowArrowPool!: InstPool;
  private flowEndPool!: InstPool;
  private flowGatePool!: InstPool;
  private flowRiserPool!: InstPool;
  private readonly flowArrowQuat = new THREE.Quaternion();
  private readonly flowArrowPos = new THREE.Vector3();
  private readonly flowArrowTan = new THREE.Vector3();
  private readonly flowArrowCol = new THREE.Color();

  /* ===================== Device body self-glow (no ground circles) ===================== */
  private bodyGlowGroup!: THREE.Group;
  private bodyGlowOuterMat!: THREE.MeshBasicMaterial;
  private bodyGlowInnerMat!: THREE.MeshBasicMaterial;
  private bodyGlowVariantKey: string | null = null;
  private lastSoloCameraFlowId: string | null = null;
  private readonly followCamPos = new THREE.Vector3();
  private readonly followLookTarget = new THREE.Vector3();
  private explodeRoot!: THREE.Group;
  private explodeGuidesGeo!: THREE.BufferGeometry;
  private explodeGuides!: THREE.LineSegments;
  private explodeFrameGeo!: THREE.BufferGeometry;
  private explodeFrame!: THREE.LineSegments;
  private explodeTrayGeo!: THREE.BufferGeometry;
  private explodeTrayLoopGeo!: THREE.BufferGeometry;
  private explodeTrayFillMat!: THREE.MeshBasicMaterial;
  private explodeTrayLineMat!: THREE.LineBasicMaterial;
  private explodeCurrentDeviceId: string | null = null;
  private explodeVisibleDeviceId: string | null = null;
  private explodeWasOpen = false;
  private lastCameraFramedExplodeId: string | null = null;
  private explodeCur = 0;
  private explodeLayerMetas: { key: string; group: THREE.Group; box: THREE.Box3 }[] = [];
  private explodeLayerMeshes: THREE.Mesh[] = [];
  private explodeRotorMeshes: { mesh: THREE.Mesh; phase: number }[] = [];
  private explodeProjVec = new THREE.Vector3();
  private readonly explodeBoxTmp = new THREE.Box3();
  private readonly explodeHitTmp = new THREE.Vector3();
  private layerTagOverlay!: LayerTagOverlay;

  // Topology-owned geometries disposed on rebuild (never shared cached ones)
  private topoOwnedGeos: THREE.BufferGeometry[] = [];
  private pickGeos: THREE.BufferGeometry[] = [];
  private sharedGeos: THREE.BufferGeometry[] = [];
  private sharedMats: THREE.Material[] = [];
  private sharedTextures: THREE.Texture[] = [];
  private standardMats: THREE.MeshStandardMaterial[] = [];

  // Instanced device batches
  private roofInst: THREE.InstancedMesh | null = null;
  private roofData: { x: number; y: number; z: number; w: number; d: number; hostId: string }[] = [];
  private chassisMesh: THREE.Mesh | null = null;
  private chassisColorArr: Float32Array | null = null;
  private chassisBaseColors: Float32Array | null = null;
  private chassisRanges: { hostId: string; start: number; end: number }[] = [];
  private lastChassisFocusHostId: string | null | undefined = undefined;

  // Link meshes (single draw call each for physical and dynamic flow ribbons)
  private cableMesh: THREE.Mesh | null = null;
  private cableColorArr: Float32Array | null = null;
  private flowMesh: THREE.Mesh | null = null;
  private flowColorArr: Float32Array | null = null;
  private flowParamArr: Float32Array | null = null;
  private flowColorAttr: THREE.BufferAttribute | null = null;
  private flowParamAttr: THREE.BufferAttribute | null = null;
  private cableColorAttr: THREE.BufferAttribute | null = null;

  // SM gyroscope halos
  private smHalos: { mesh: THREE.Mesh; axis: THREE.Vector3; speed: number; rt: DeviceRuntime; baseR: number }[] = [];
  private smHaloGeo: THREE.TorusGeometry;
  private fanPool: InstPool;
  private fanGeo: THREE.BufferGeometry;

  // FX pools
  private ringFxPool: InstPool;
  private burstPool: InstPool;
  private selectRingPool: InstPool;
  private hoverPool: InstPool;
  private hoverReticleMat!: THREE.MeshBasicMaterial;
  private torusPool: InstPool;
  private beaconPool: InstPool;
  private queuePool: InstPool;
  private pfcRingPool: InstPool;
  private pfcDotPool: InstPool;
  private downXPool: InstPool;
  private hlOrbPool: InstPool;
  private dataTokens: InstPool;
  private fbTokens: InstPool;
  private ctrlTokens: InstPool;
  private tokenMeshes: THREE.InstancedMesh[];
  private tokenIdMaps: Int32Array[];

  // Shared pool geometries
  private ringGeo: THREE.BufferGeometry;
  private hoverGeo: THREE.BufferGeometry;
  private torusGeo: THREE.BufferGeometry;
  private beaconGeo: THREE.BufferGeometry;
  private queueGeo: THREE.BufferGeometry;
  private pfcRingGeo: THREE.BufferGeometry;
  private pfcDotGeo: THREE.BufferGeometry;
  private downXGeo: THREE.BufferGeometry;
  private hlOrbGeo: THREE.BufferGeometry;
  private burstGeo: THREE.BufferGeometry;
  private dataTokenGeo: THREE.BufferGeometry;
  private fbTokenGeo: THREE.BufferGeometry;
  private ctrlTokenGeo: THREE.BufferGeometry;
  private unitBoxGeo: THREE.BoxGeometry;
  private roofGeo: THREE.BoxGeometry;

  // Drag helpers
  private dropRingMesh: THREE.Mesh;
  private dropRingGeo: THREE.BufferGeometry;
  private dragLine: THREE.Line;
  private dragLineGeo: THREE.BufferGeometry;
  private connectPreviewLine!: THREE.Line;
  private connectPreviewGeo!: THREE.BufferGeometry;
  private connectPreviewMat!: THREE.LineBasicMaterial;

  // DOM overlays
  private labelOverlay: LabelOverlay;
  private tooltipOverlay: TooltipOverlay;
  private labelPool: LabelCandidate[] = [];
  private labelView: LabelCandidate[] = [];
  private placedX = new Float32Array(64);
  private placedY = new Float32Array(64);

  // Raycasting & pointer state
  private raycaster = new THREE.Raycaster();
  private hitBuf: THREE.Intersection[] = [];
  private pointerNdc = new THREE.Vector2(0, 0);
  private mouseClientX = 0;
  private mouseClientY = 0;
  private hoverDirty = false;
  private lastHoverTime = 0;
  private hoverDeviceId: string | null = null;
  private hoverLinkId: string | null = null;
  private hoverTokenId: number | null = null;

  private pointerDown = false;
  private downButton = -1;
  private downX = 0;
  private downY = 0;
  private movedSinceDown = false;

  // Device drag
  private dragDeviceId: string | null = null;
  private dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private dragOffsetX = 0;
  private dragOffsetZ = 0;
  private dragCurX = 0;
  private dragCurZ = 0;
  private dragStartX = 0;
  private dragStartZ = 0;
  private posOverrides = new Map<string, { x: number; z: number }>();

  // Camera flight & chase
  private flightActive = false;
  private flightElapsed = 0;
  private flightCamGoal = new THREE.Vector3(18, 20, 26);
  private flightTargetGoal = new THREE.Vector3(0, 1, 0);
  private chaseTokenId: number | null = null;
  private lastChasePos = new THREE.Vector3();
  private chaseAnchorValid = false;
  private lastUiFocusHostId: string | null = null;
  private lastUiAutoRotate = false;
  private lastUi: SceneUiState | null = null;
  private autoRotateFlag = false;

  // Quality & stats
  private quality: Quality = 'high';
  private pixelRatio = 1;
  private curveMaxSegs = 14;
  private particleFactor = 1;
  private maxLabels = 48;
  private viewW = 1;
  private viewH = 1;
  private fps = 60;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private rendererString = 'WebGL';
  private visualTime = 0;
  private elapsedTotal = 0;
  private readyFlagSet = false;

  // SM & sweep state
  private smActivity = 0;
  private smRippleTimer = 0;
  private wasSmSweeping = false;
  private localRipples: LocalRipple[] = [];
  private highlightLinkSet = new Set<string>();
  private highlightDevSet = new Set<string>();
  private pressedKeys = new Set<string>();

  // Reusable cached style records
  private lastLinkStatusSig = '';

  private disposed = false;
  private readonly prevProbe: (() => { x: number; y: number; z: number }) | undefined;
  private readonly probeFn = () => this.getProbe();
  private readonly onControlsStartBound = () => {
    this.flightActive = false;
  };

  constructor(canvas: HTMLCanvasElement, callbacks: SceneCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.parentEl = canvas.parentElement ?? (document.body as HTMLElement);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    try {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      this.rendererString = ext
        ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))
        : String(gl.getParameter(gl.RENDERER));
    } catch {
      this.rendererString = 'WebGL Renderer';
    }

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#070b14');
    this.fogExp2 = new THREE.FogExp2(0x0c1422, 0.0062);
    this.scene.fog = this.fogExp2;

    const w0 = this.parentEl.clientWidth || window.innerWidth || 1280;
    const h0 = this.parentEl.clientHeight || window.innerHeight || 720;
    this.camera = new THREE.PerspectiveCamera(48, w0 / h0, 0.2, 1400);
    this.camera.position.set(18, 20, 26);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 260;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.screenSpacePanning = false;
    this.controls.autoRotateSpeed = 0.45;
    this.controls.target.set(0, 1, 0);
    this.controls.addEventListener('start', this.onControlsStartBound);
    this.controls.update();

    // Environment reflections via PMREM + RoomEnvironment (essential for metal hardware)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRT = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 1.0;
    roomEnv.dispose();
    pmrem.dispose();

    // Lighting rig: hemisphere base, warm key with soft shadows, cool cyan rim, warm bounce
    const hemi = new THREE.HemisphereLight(0x9bd0ff, 0x182236, 0.78);
    this.scene.add(hemi);

    this.sun = new THREE.DirectionalLight(0xfff5e6, 2.75);
    this.sun.position.set(32, 56, 26);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.00035;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 2.4;
    this.sun.shadow.camera.near = 2;
    this.sun.shadow.camera.far = 260;
    this.sun.shadow.camera.left = -40;
    this.sun.shadow.camera.right = 40;
    this.sun.shadow.camera.top = 40;
    this.sun.shadow.camera.bottom = -40;
    this.sunTarget = new THREE.Object3D();
    this.scene.add(this.sunTarget);
    this.sun.target = this.sunTarget;
    this.scene.add(this.sun);

    const rim = new THREE.DirectionalLight(0x38bdf8, 1.45);
    rim.position.set(-45, 26, -38);
    this.scene.add(rim);
    const warmFill = new THREE.DirectionalLight(0xffb877, 0.55);
    warmFill.position.set(-28, 16, 44);
    this.scene.add(warmFill);

    // Scene groups
    this.worldGroup = new THREE.Group();
    this.scene.add(this.worldGroup);
    this.deviceInstGroup = new THREE.Group();
    this.worldGroup.add(this.deviceInstGroup);
    this.logicalNodesGroup = new THREE.Group();
    this.logicalNodesGroup.matrixAutoUpdate = false;
    this.worldGroup.add(this.logicalNodesGroup);
    this.staticTopologyGroup = new THREE.Group();
    this.worldGroup.add(this.staticTopologyGroup);
    this.fxGroup = new THREE.Group();
    this.worldGroup.add(this.fxGroup);

    // Materials
    this.deviceMats = createDeviceMaterials();
    this.cableMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.5,
      roughness: 0.33,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.groundMat = createGroundMaterial();
    this.groundShadowMat = new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.36 });
    this.smHaloMat = new THREE.MeshStandardMaterial({
      color: 0xd9a441,
      emissive: 0x6b4b10,
      metalness: 0.85,
      roughness: 0.24,
    });
    this.fanMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.7,
      roughness: 0.35,
    });
    this.pickMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    this.flowBundle = createFlowMaterial();
    this.additiveMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.glowBasicMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      toneMapped: false,
    });
    this.queueMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.tokenMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
    });
    this.dropRingMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      toneMapped: false,
    });
    this.dragLineMat = new THREE.LineBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.85,
    });

    this.sharedMats.push(
      this.deviceMats.metal, this.deviceMats.matte, this.deviceMats.glow,
      this.cableMat, this.groundMat, this.groundShadowMat, this.smHaloMat, this.fanMat,
      this.pickMat, this.flowBundle.material, this.additiveMat, this.glowBasicMat,
      this.queueMat, this.tokenMat, this.dropRingMat, this.dragLineMat,
    );
    this.standardMats.push(this.deviceMats.metal, this.deviceMats.matte, this.cableMat, this.smHaloMat, this.fanMat);

    // Blueprint ground grid + contact shadow catcher
    const groundGeo = new THREE.PlaneGeometry(1400, 1400, 1, 1);
    groundGeo.rotateX(-Math.PI / 2);
    this.groundMesh = new THREE.Mesh(groundGeo, this.groundMat);
    this.groundMesh.renderOrder = -2;
    this.groundMesh.frustumCulled = false;
    this.scene.add(this.groundMesh);

    const shadowGeo = new THREE.PlaneGeometry(900, 900, 1, 1);
    shadowGeo.rotateX(-Math.PI / 2);
    this.groundShadowMesh = new THREE.Mesh(shadowGeo, this.groundShadowMat);
    this.groundShadowMesh.position.y = 0.015;
    this.groundShadowMesh.receiveShadow = true;
    this.groundShadowMesh.renderOrder = 0;
    this.scene.add(this.groundShadowMesh);
    this.sharedGeos.push(groundGeo, shadowGeo);

    // Pool geometries (constructed once, disposed in dispose())
    this.ringGeo = new THREE.RingGeometry(0.965, 1.0, 44);
    this.ringGeo.rotateX(-Math.PI / 2);
    // Smooth thin circular ring (rendered with per-axis scale as an oval hugging the device footprint)
    this.hoverGeo = new THREE.RingGeometry(0.93, 1.0, 48);
    this.hoverGeo.rotateX(-Math.PI / 2);
    this.torusGeo = new THREE.TorusGeometry(1, 0.025, 6, 32);
    this.beaconGeo = new THREE.OctahedronGeometry(0.26, 0);
    this.queueGeo = new THREE.BoxGeometry(1, 1, 1);
    this.pfcRingGeo = new THREE.TorusGeometry(0.32, 0.034, 5, 18);
    this.pfcDotGeo = new THREE.SphereGeometry(0.16, 10, 8);
    const xb = new PartBucket();
    xb.box(1.28, 0.18, 0.18, '#ffffff', 0, 0, 0, 0, 0, Math.PI / 4);
    xb.box(1.28, 0.18, 0.18, '#ffffff', 0, 0, 0, 0, 0, -Math.PI / 4);
    this.downXGeo = xb.build() ?? new THREE.BoxGeometry(1, 0.2, 0.2);
    this.hlOrbGeo = new THREE.SphereGeometry(0.13, 8, 6);
    this.burstGeo = new THREE.OctahedronGeometry(0.08, 0);
    this.dataTokenGeo = new THREE.OctahedronGeometry(0.22, 0);
    this.dataTokenGeo.scale(0.95, 0.95, 2.0);
    this.fbTokenGeo = new THREE.OctahedronGeometry(0.18, 0);
    this.ctrlTokenGeo = new THREE.BoxGeometry(0.24, 0.24, 0.24);
    this.unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.roofGeo = new THREE.BoxGeometry(1, 1, 1);
    this.smHaloGeo = new THREE.TorusGeometry(1, 0.015, 6, 48);
    this.fanGeo = buildFanRotorGeometry();
    this.dropRingGeo = new THREE.TorusGeometry(1, 0.04, 8, 48);
    this.dropRingGeo.rotateX(-Math.PI / 2);
    this.dragLineGeo = new THREE.BufferGeometry();
    this.dragLineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));

    this.sharedGeos.push(
      this.ringGeo, this.hoverGeo, this.torusGeo, this.beaconGeo, this.queueGeo,
      this.pfcRingGeo, this.pfcDotGeo, this.downXGeo, this.hlOrbGeo, this.burstGeo,
      this.dataTokenGeo, this.fbTokenGeo, this.ctrlTokenGeo, this.unitBoxGeo, this.roofGeo,
      this.smHaloGeo, this.fanGeo, this.dropRingGeo, this.dragLineGeo,
    );

    // Instanced pools
    this.ringFxPool = new InstPool(this.ringGeo, this.additiveMat, RING_FX_CAP, this.fxGroup);
    this.burstPool = new InstPool(this.burstGeo, this.additiveMat, BURST_CAP * BURST_CUBES_MAX, this.fxGroup);
    this.selectRingPool = new InstPool(this.ringGeo, this.additiveMat, SELECT_RING_CAP, this.fxGroup);
    this.hoverReticleMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.52, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.sharedMats.push(this.hoverReticleMat);
    this.hoverPool = new InstPool(this.hoverGeo, this.hoverReticleMat, 8, this.fxGroup);

    // Continuous per-flow trail pool (12 max trails, NormalBlending — never additive rainbow blow-out)
    this.flowTrailGroup = new THREE.Group();
    this.fxGroup.add(this.flowTrailGroup);
    this.emptyTrailGeo = new THREE.BufferGeometry();
    this.sharedGeos.push(this.emptyTrailGeo);
    const heroSphereGeo = new THREE.SphereGeometry(1, 20, 14);
    this.sharedGeos.push(heroSphereGeo);
    // Soft radial-gradient glow sprite texture (no hard-edged sphere disc)
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = 128; glowCanvas.height = 128;
    const gctx = glowCanvas.getContext('2d')!;
    const grad = gctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.2, 'rgba(255,255,255,0.55)');
    grad.addColorStop(0.48, 'rgba(255,255,255,0.16)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    gctx.fillStyle = grad;
    gctx.fillRect(0, 0, 128, 128);
    const glowTex = new THREE.CanvasTexture(glowCanvas);
    this.sharedTextures.push(glowTex);

    // Shared InstancedMesh for all flowing round dots on flow lines (single draw call)
    const flowDotGeo = new THREE.SphereGeometry(1, 16, 12);
    const flowDotMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.sharedGeos.push(flowDotGeo);
    this.sharedMats.push(flowDotMat);
    this.flowDotMesh = new THREE.InstancedMesh(flowDotGeo, flowDotMat, 320);
    this.flowDotMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.flowDotMesh.frustumCulled = false;
    this.flowDotMesh.count = 0;
    this.flowDotMesh.visible = false;
    this.flowTrailGroup.add(this.flowDotMesh);

    for (let i = 0; i < 12; i++) {
      // Crisp solid per-flow line (vertexColors allow local congestion hotspot tinting along a single clean line)
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, toneMapped: false });
      this.sharedMats.push(mat);
      const mesh = new THREE.Mesh(this.emptyTrailGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      this.flowTrailGroup.add(mesh); // MUST attach to scene graph (detached mesh has visible=true yet never renders!)
      const pickMesh = new THREE.Mesh(this.emptyTrailGeo, mat);
      pickMesh.matrixAutoUpdate = false;
      pickMesh.visible = false;

      this.flowTrailPool.push({
        mesh, mat, pickMesh, pickGeo: null, curve: null, segMap: new Map(), flowId: '', linkSeq: null, flowCount: 0, ox: 0, oz: 0, ownedGeo: null,
        channelRadius: 0.06, lineRadius: 0.06, dotRadius: 0.11, dotCount: 10, dotU: new Float32Array(16), trackU: (i * 0.17) % 1,
        cycleT: i * 0.83, travelSec: 7, particlePos: new THREE.Vector3(), particleU: 0,
        segs: [], segFactor: new Map(), segKind: new Map(), segHold: new Map(), segAlert: new Map(), segPausedPrio: new Map(),
        speedFactor: 1, alertAmt: 0, blockKind: 'none', pausedPriority: undefined, tubularSegs: 64, lineColorDirty: true,
      });
    }

    // Direction chevrons (embedded inside the glass pipe) & endpoint ferrule dots
    const arrowGeo = new THREE.ConeGeometry(0.12, 0.32, 6);
    arrowGeo.rotateX(Math.PI / 2); // point tip along +Z so setFromUnitVectors(+Z, tangent) orients it along travel
    const endGeo = new THREE.SphereGeometry(0.14, 10, 8);
    const arrowMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false });
    const endMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false });
    // Hop gate collars (torus rings perpendicular to travel) + vertical patch-cord risers from device to elevated pipe
    const gateGeo = new THREE.TorusGeometry(1, 0.065, 8, 40);
    const gateMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92, depthWrite: false, toneMapped: false });
    const riserGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
    const riserMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    this.sharedGeos.push(arrowGeo, endGeo, gateGeo, riserGeo);
    this.sharedMats.push(arrowMat, endMat, gateMat, riserMat);
    this.flowArrowPool = new InstPool(arrowGeo, arrowMat, 128, this.flowTrailGroup);
    this.flowEndPool = new InstPool(endGeo, endMat, 32, this.flowTrailGroup);
    this.flowGatePool = new InstPool(gateGeo, gateMat, 256, this.flowTrailGroup);
    this.flowGatePool.mesh.renderOrder = 2; // drawn before glass tube so collars look seated on the pipe
    this.flowRiserPool = new InstPool(riserGeo, riserMat, 256, this.flowTrailGroup);
    this.flowRiserPool.mesh.renderOrder = 1;

    // Device body self-glow shells (BackSide outer halo + FrontSide subtle surface sheen — zero ground rings)
    this.bodyGlowOuterMat = new THREE.MeshBasicMaterial({ color: 0x38f2d0, transparent: true, opacity: 0.26, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide, toneMapped: false });
    this.bodyGlowInnerMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.11, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide, toneMapped: false });
    this.sharedMats.push(this.bodyGlowOuterMat, this.bodyGlowInnerMat);
    this.bodyGlowGroup = new THREE.Group();
    this.bodyGlowGroup.visible = false;
    this.fxGroup.add(this.bodyGlowGroup);
    this.torusPool = new InstPool(this.torusGeo, this.glowBasicMat, 512, this.fxGroup);
    this.beaconPool = new InstPool(this.beaconGeo, this.glowBasicMat, BEACON_CAP, this.fxGroup);
    this.queuePool = new InstPool(this.queueGeo, this.queueMat, QUEUE_CAP, this.fxGroup);
    this.pfcRingPool = new InstPool(this.pfcRingGeo, this.glowBasicMat, PFC_RING_CAP, this.fxGroup);
    this.pfcDotPool = new InstPool(this.pfcDotGeo, this.glowBasicMat, PFC_DOT_CAP, this.fxGroup);
    this.downXPool = new InstPool(this.downXGeo, this.glowBasicMat, MARK_CAP, this.fxGroup);
    this.hlOrbPool = new InstPool(this.hlOrbGeo, this.additiveMat, HL_ORB_CAP, this.fxGroup);
    this.fanPool = new InstPool(this.fanGeo, this.fanMat, FAN_CAP, this.fxGroup);
    this.fanPool.mesh.castShadow = false;

    this.dataTokens = new InstPool(this.dataTokenGeo, this.tokenMat, TOKEN_DATA_CAP, this.fxGroup);
    this.fbTokens = new InstPool(this.fbTokenGeo, this.tokenMat, TOKEN_FB_CAP, this.fxGroup);
    this.ctrlTokens = new InstPool(this.ctrlTokenGeo, this.tokenMat, TOKEN_CTRL_CAP, this.fxGroup);
    this.tokenMeshes = [this.dataTokens.mesh, this.fbTokens.mesh, this.ctrlTokens.mesh];
    this.tokenIdMaps = [new Int32Array(TOKEN_DATA_CAP), new Int32Array(TOKEN_FB_CAP), new Int32Array(TOKEN_CTRL_CAP)];

    // Drag helpers
    this.dropRingMesh = new THREE.Mesh(this.dropRingGeo, this.dropRingMat);
    this.dropRingMesh.visible = false;
    this.dropRingMesh.frustumCulled = false;
    this.scene.add(this.dropRingMesh);

    this.dragLine = new THREE.Line(this.dragLineGeo, this.dragLineMat);
    this.dragLine.visible = false;
    this.dragLine.frustumCulled = false;
    this.scene.add(this.dragLine);

    // A -> cursor preview line while selecting a connection target
    this.connectPreviewGeo = new THREE.BufferGeometry();
    this.connectPreviewGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.connectPreviewMat = new THREE.LineBasicMaterial({ color: 0x38f2d0, transparent: true, opacity: 0.95, toneMapped: false });
    this.sharedGeos.push(this.connectPreviewGeo);
    this.sharedMats.push(this.connectPreviewMat);
    this.connectPreviewLine = new THREE.Line(this.connectPreviewGeo, this.connectPreviewMat);
    this.connectPreviewLine.visible = false;
    this.connectPreviewLine.frustumCulled = false;
    this.scene.add(this.connectPreviewLine);

    // DOM overlays (labels pool of 48 + tooltip)
    this.labelOverlay = new LabelOverlay(this.parentEl, this.canvas);
    this.tooltipOverlay = new TooltipOverlay(this.parentEl, this.canvas);
    this.layerTagOverlay = new LayerTagOverlay(this.parentEl, (key) => this.callbacks.onExplodePartClick?.(key));

    // Persistent Exploded View scene objects (meshes are re-parented per target device, geometries cached)
    this.explodeRoot = new THREE.Group();
    this.explodeRoot.visible = false;
    this.scene.add(this.explodeRoot);

    this.explodeGuidesGeo = new THREE.BufferGeometry();
    this.explodeGuidesGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24), 3));
    this.explodeGuides = new THREE.LineSegments(
      this.explodeGuidesGeo,
      new THREE.LineBasicMaterial({ color: 0x5eead4, transparent: true, opacity: 0.32, depthWrite: false }),
    );
    this.explodeGuides.frustumCulled = false;
    this.explodeRoot.add(this.explodeGuides);

    const unitFrameBox = new THREE.BoxGeometry(1, 1, 1);
    this.explodeFrameGeo = new THREE.EdgesGeometry(unitFrameBox);
    unitFrameBox.dispose();
    this.explodeFrame = new THREE.LineSegments(
      this.explodeFrameGeo,
      new THREE.LineBasicMaterial({ color: 0x38f2d0, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, toneMapped: false }),
    );
    this.explodeFrame.frustumCulled = false;
    this.explodeFrame.renderOrder = 40;
    this.explodeRoot.add(this.explodeFrame);

    this.explodeTrayGeo = new THREE.PlaneGeometry(1, 1);
    this.explodeTrayGeo.rotateX(-Math.PI / 2);
    this.explodeTrayLoopGeo = new THREE.BufferGeometry();
    this.explodeTrayLoopGeo.setAttribute('position', new THREE.Float32BufferAttribute([
      -0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5,
    ], 3));

    this.sharedGeos.push(this.explodeGuidesGeo, this.explodeFrameGeo, this.explodeTrayGeo, this.explodeTrayLoopGeo);
    this.sharedMats.push(
      this.explodeGuides.material as THREE.Material,
      this.explodeFrame.material as THREE.Material,
      new THREE.MeshBasicMaterial({ color: 0x38f2d0, transparent: true, opacity: 0.05, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
      new THREE.LineBasicMaterial({ color: 0x5eead4, transparent: true, opacity: 0.34, depthWrite: false }),
    );
    this.explodeTrayFillMat = this.sharedMats[this.sharedMats.length - 2] as THREE.MeshBasicMaterial;
    this.explodeTrayLineMat = this.sharedMats[this.sharedMats.length - 1] as THREE.LineBasicMaterial;
    for (let i = 0; i < LABEL_CAND_CAP; i++) {
      this.labelPool.push({
        rt: null as unknown as DeviceRuntime,
        priority: 0,
        text: '',
        badge: '',
        badgeColor: '#fb4d6d',
        borderColor: '',
        dotColor: '',
        barPct: -1,
        barColor: BAR_COLORS[0],
        x: 0,
        y: 0,
      });
    }
    for (let i = 0; i < LOCAL_RIPPLE_CAP; i++) {
      this.localRipples.push({ active: false, age: 0, life: 1, x: 0, y: 0, z: 0, maxScale: 10 });
    }

    // Quality & sizing
    this.setQuality('high');
    this.resize();

    // Event listeners (arrow properties keep stable identities)
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('resize', this.onWindowResize);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    window.addEventListener('pointercancel', this.onWindowPointerCancel);
    window.addEventListener('pointermove', this.onWindowPointerMove);
    this.canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.addEventListener('pointermove', this.onCanvasPointerMove);
    this.canvas.addEventListener('pointerleave', this.onCanvasPointerLeave);
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
    this.canvas.addEventListener('dblclick', this.onDoubleClick);

    // Self-check probe hook (also restored on dispose)
    const w = window as WindowWithProbe;
    this.prevProbe = w.__gameProbe;
    w.__gameProbe = this.probeFn;
  }

  // Additional topology-related fields (initializers run before constructor body)
  private roofMat: THREE.MeshStandardMaterial | null = null;
  private chassisColorAttr: THREE.BufferAttribute | null = null;
  private smHaloAngle = 0;

  /* ===================== Topology lifecycle ===================== */

  setTopology(topology: Topology, resetCamera = true): void {
    if (this.disposed) return;
    this.clearTopologyObjects();
    this.topology = topology;

    for (const h of topology.hosts) this.hostMap.set(h.id, h);
    for (const d of topology.devices) this.deviceMap.set(d.id, d);

    this.buildDevices(topology);
    this.buildStaticHardware(topology);
    this.buildLinks(topology);
    this.buildLinkMeshes();
    this.logicalNodesGroup.updateMatrixWorld(true);
    this.fitLightsToTopology();

    this.lastChassisFocusHostId = undefined;
    this.lastUiFocusHostId = null;
    this.smHaloAngle = 0;
    this.smRippleTimer = 0;

    if (resetCamera) {
      this.applyOverviewCamera(true);
    }
  }

  private clearTopologyObjects(): void {
    if (this.dragDeviceId !== null) this.cancelDeviceDrag();
    if (this.explodeRoot) this.resetExplodeVisual();
    this.resetFlowTrailsVisual();
    if (this.bodyGlowGroup) { this.bodyGlowGroup.visible = false; this.bodyGlowVariantKey = null; }

    // Instanced device wrappers — dispose wrapper buffers only (geometry & material are shared!)
    for (const batch of this.batches.values()) {
      for (const part of batch.parts) {
        this.deviceInstGroup.remove(part.mesh);
        part.mesh.dispose();
      }
    }
    this.batches.clear();
    this.deviceInstGroup.clear();

    if (this.roofInst) {
      this.roofInst.removeFromParent();
      this.roofInst.dispose();
      this.roofInst = null;
    }

    this.disposeLinkMeshes();

    // Static merged topology geometry lives in topoOwnedGeos
    for (const g of this.topoOwnedGeos) g.dispose();
    this.topoOwnedGeos = [];
    this.staticTopologyGroup.clear();
    this.chassisMesh = null;
    this.chassisColorArr = null;
    this.chassisBaseColors = null;
    this.chassisColorAttr = null;
    this.chassisRanges = [];
    this.roofData = [];
    this.smHalos = [];

    for (const g of this.pickGeos) g.dispose();
    this.pickGeos = [];
    this.linkPickMeshes = [];
    this.devicePickMeshes = [];

    this.logicalNodesGroup.clear();
    this.hostMap.clear();
    this.deviceMap.clear();
    this.deviceRtMap.clear();
    this.linkRtMap.clear();
    this.deviceRuntimes = [];
    this.linkRuntimes = [];
    this.posOverrides.clear();

    this.hoverDeviceId = null;
    this.hoverLinkId = null;
    this.hoverTokenId = null;
    this.tooltipOverlay.hide();
    this.labelOverlay.hideAll();
    this.chaseTokenId = null;
    this.chaseAnchorValid = false;
  }

  private disposeLinkMeshes(): void {
    if (this.cableMesh) {
      this.cableMesh.removeFromParent();
      this.cableMesh.geometry.dispose();
      this.cableMesh = null;
    }
    if (this.flowMesh) {
      this.flowMesh.removeFromParent();
      this.flowMesh.geometry.dispose();
      this.flowMesh = null;
    }
    this.cableColorArr = null;
    this.cableColorAttr = null;
    this.flowColorArr = null;
    this.flowParamArr = null;
    this.flowColorAttr = null;
    this.flowParamAttr = null;
  }

  private variantKeyFor(d: Device): string {
    switch (d.kind) {
      case 'gpu': {
        const h = d.hostId ? this.hostMap.get(d.hostId) : undefined;
        const form = h ? h.formFactor : d.nvlinkGen > 0 ? 'sxm' : 'pcie';
        return form === 'pcie' ? 'gpu-pcie' : 'gpu-sxm';
      }
      case 'nic':
        return d.nicRole === 'supernic' ? 'nic-supernic' : 'nic-hca';
      case 'nvSwitch':
        if (!d.hostId) return 'nvs-rack';
        return d.sharpCapable ? 'nvs-chip-sharp' : 'nvs-chip';
      case 'ibLeaf':
      case 'ibSpine':
      case 'ethLeaf':
      case 'ethSpine': {
        const pb = d.portCount <= 16 ? 'p16' : d.portCount <= 32 ? 'p32' : 'p64';
        return `${d.kind}-${pb}`;
      }
      default:
        return d.kind;
    }
  }

  private getVariantGeometry(variantKey: string): VariantGeometry {
    const fabric = this.topology?.policy.fabric ?? 'rocev2';
    const cacheKey = variantKey.startsWith('nic-') ? `${variantKey}@${fabric}` : variantKey;
    let g = this.variantGeoCache.get(cacheKey);
    if (!g) {
      g = buildVariantGeometry(variantKey, fabric);
      this.variantGeoCache.set(cacheKey, g);
    }
    return g;
  }

  private buildDevices(topology: Topology): void {
    const grouped = new Map<string, DeviceRuntime[]>();

    for (const d of topology.devices) {
      const vKey = this.variantKeyFor(d);
      const geom = this.getVariantGeometry(vKey);
      const group = new THREE.Group();
      group.position.set(d.pos.x, d.pos.y, d.pos.z);
      group.userData.deviceId = d.id;
      group.matrixAutoUpdate = false;
      group.updateMatrix();
      this.logicalNodesGroup.add(group);

      const pos = new THREE.Vector3(d.pos.x, d.pos.y, d.pos.z);
      const isInternal = d.hostId !== null;
      const isExternalSwitch = isExternalRackKind(d.kind) || (d.kind === 'nvSwitch' && !d.hostId);

      // Invisible detached pick proxy slightly larger than body (never rendered -> 0 draw calls)
      const proxy = new THREE.Mesh(this.unitBoxGeo, this.pickMat);
      proxy.userData.deviceId = d.id;
      proxy.matrixAutoUpdate = false;
      proxy.position.copy(pos);
      proxy.scale.set(geom.footprint.x * 1.08, Math.max(1.5, geom.footprint.y), geom.footprint.z * 1.08);
      proxy.updateMatrix();
      proxy.matrixWorld.copy(proxy.matrix);
      this.devicePickMeshes.push(proxy);

      const accentHex = deviceAccentHex(d.kind, topology, d.nicRole);
      const rt: DeviceRuntime = {
        device: d,
        group,
        pos,
        basePos: pos.clone(),
        variantKey: vKey,
        accentHex,
        labelY: geom.labelY,
        footprint: geom.footprint,
        fanAnchors: geom.fanAnchors,
        isInternal,
        isExternalSwitch,
        pickProxy: proxy,
        pausedFlag: false,
        sharpBoost: 0,
        cachedLoadPct: -1,
        cachedText: d.label,
      };
      this.deviceRuntimes.push(rt);
      this.deviceRtMap.set(d.id, rt);

      let list = grouped.get(vKey);
      if (!list) {
        list = [];
        grouped.set(vKey, list);
      }
      list.push(rt);
    }

    // Build one InstancedMesh per (variant, material bucket) -> ~3 draw calls per kind, not per device
    for (const [vKey, runtimes] of grouped) {
      const geom = this.getVariantGeometry(vKey);
      const parts: VariantPart[] = [];
      const specs: { geo: THREE.BufferGeometry | null; mat: THREE.Material; isGlow: boolean }[] = [
        { geo: geom.metal, mat: this.deviceMats.metal, isGlow: false },
        { geo: geom.matte, mat: this.deviceMats.matte, isGlow: false },
        { geo: geom.glow, mat: this.deviceMats.glow, isGlow: true },
      ];
      for (const s of specs) {
        if (!s.geo) continue;
        const im = new THREE.InstancedMesh(s.geo, s.mat, runtimes.length);
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.frustumCulled = false;
        im.castShadow = !s.isGlow && (runtimes[0].isExternalSwitch || runtimes[0].device.kind === 'sm');
        im.receiveShadow = !s.isGlow;
        for (let i = 0; i < runtimes.length; i++) im.setColorAt(i, _white);
        if (im.instanceColor) im.instanceColor.setUsage(THREE.DynamicDrawUsage);
        this.deviceInstGroup.add(im);
        parts.push({ mesh: im, isGlow: s.isGlow });
      }
      this.batches.set(vKey, { key: vKey, runtimes, parts });
    }
  }

  private buildStaticHardware(topology: Topology): void {
    const chMetal = new PartBucket();
    const chMatte = new PartBucket();
    const chGlow = new PartBucket();
    const rackMetal = new PartBucket();
    const baseY = 0.22;

    // Server chassis per host (aligned to host.pos, expanded if needed to enclose all internal device bounds)
    for (const h of topology.hosts) {
      const specW = h.formFactor === 'pcie' ? 13.0 : h.formFactor === 'tray' ? 10.0 : 12.2;
      const specD = h.formFactor === 'pcie' ? 18.4 : h.formFactor === 'tray' ? 14.0 : 17.6;
      const hSpec = h.formFactor === 'pcie' ? 2.2 : h.formFactor === 'tray' ? 1.2 : 1.5;
      let minX = h.pos.x - specW / 2, maxX = h.pos.x + specW / 2;
      let minZ = h.pos.z - specD / 2, maxZ = h.pos.z + specD / 2;
      let maxDevTop = 0.9;
      for (const dev of topology.devices) {
        if (dev.hostId !== h.id) continue;
        const rt = this.deviceRtMap.get(dev.id);
        const hxHalf = (rt ? rt.footprint.x : 2) * 0.5;
        const hzHalf = (rt ? rt.footprint.z : 2) * 0.5;
        const topPad = dev.kind === 'cpu' ? 0.62 : dev.kind === 'gpu' && h.formFactor !== 'pcie' ? 0.22 : 0.34;
        minX = Math.min(minX, dev.pos.x - hxHalf - 0.35);
        maxX = Math.max(maxX, dev.pos.x + hxHalf + 0.35);
        minZ = Math.min(minZ, dev.pos.z - hzHalf - 0.35);
        maxZ = Math.max(maxZ, dev.pos.z + hzHalf + 0.35);
        maxDevTop = Math.max(maxDevTop, dev.pos.y + topPad);
      }
      const w = maxX - minX;
      const d = maxZ - minZ;
      const topY = Math.max(baseY + hSpec, maxDevTop + 0.28);
      const height = topY - baseY;
      const hx = (minX + maxX) / 2;
      const hz = (minZ + maxZ) / 2;
      const accent = h.accent || '#38bdf8';

      const rangeStart = chMetal.vertexCount();

      // Bottom floor pan (matte) + beveled bottom & top frame rails (chamfer edges catch specular highlights)
      chMatte.cbox(w, 0.1, d, 0.025, '#131c28', hx, baseY, hz);
      for (const sz of [-1, 1]) {
        chMetal.cbox(w, 0.16, 0.2, 0.035, '#7c8ea4', hx, baseY + 0.08, hz + sz * (d / 2));
        chMetal.cbox(w + 0.06, 0.12, 0.16, 0.03, '#96a8bd', hx, topY, hz + sz * (d / 2));
        chMetal.cbox(0.2, 0.16, d, 0.035, '#7c8ea4', hx + sz * (w / 2), baseY + 0.08, hz);
        chMetal.cbox(0.16, 0.12, d + 0.06, 0.03, '#96a8bd', hx + sz * (w / 2), topY, hz);
      }
      // Corner posts & external rack uprights with floor pads and tray rails
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          chMetal.cbox(0.22, height, 0.22, 0.04, '#8899ae', hx + sx * (w / 2 - 0.06), baseY + height / 2, hz + sz * (d / 2 - 0.06));
          const px = hx + sx * (w / 2 + 0.45);
          const pz = hz + sz * (d / 2 + 0.45);
          chMetal.cbox(0.28, topY + 0.45, 0.28, 0.04, '#4f5f74', px, (topY + 0.45) / 2, pz);
          chMetal.cbox(0.62, 0.08, 0.62, 0.02, '#2c3746', px, 0.04, pz);
          // Horizontal slide rail connecting outer upright to chassis
          chMetal.cbox(0.56, 0.1, 0.2, 0.02, '#65778c', hx + sx * (w / 2 + 0.2), baseY + 0.02, pz - sz * 0.45);
          // Rack upright cross-hole studs (subtle detail)
          chMatte.quad(0.06, 0.06, '#17202c', px, baseY + 0.55, pz + sz * 0.141, 0, sz === 1 ? 0 : Math.PI, 0);
          chMatte.quad(0.06, 0.06, '#17202c', px, baseY + 0.85, pz + sz * 0.141, 0, sz === 1 ? 0 : Math.PI, 0);
        }
      }
      // Top-front accent model bar on frame (thin refined indicator)
      chGlow.box(w * 0.32, 0.025, 0.03, accent, hx, topY - 0.01, hz + d / 2 + 0.085);

      // Front bezel, handles, fine mesh ventilation slots and status LED dots (+Z face)
      const zFront = hz + d / 2 + 0.06;
      chMetal.cbox(w, 0.3, 0.1, 0.028, '#394659', hx, baseY + 0.24, zFront);
      for (const sx of [-1, 1]) {
        chMetal.cbox(0.14, 0.6, 0.3, 0.03, '#b8c5d3', hx + sx * (w / 2 - 0.65), baseY + 0.3, zFront + 0.19);
      }
      for (let i = 0; i < 28; i++) {
        chMatte.quad(0.13, 0.13, '#0e1520', hx - w * 0.3 + i * (w * 0.6 / 27), baseY + 0.24, zFront + 0.056);
      }
      chGlow.box(0.9, 0.025, 0.02, accent, hx - w * 0.27, baseY + 0.37, zFront + 0.06);
      for (let li = 0; li < 5; li++) {
        chGlow.box(0.045, 0.035, 0.02, li === 3 ? '#fbbf24' : li === 4 ? accent : '#4ade80', hx + w * 0.24 + li * 0.13, baseY + 0.28, zFront + 0.06);
      }

      // Rear PSU power modules, sockets, fan grilles and PCIe slot brackets (-Z face)
      const zBack = hz - d / 2 - 0.04;
      for (let p = 0; p < 2; p++) {
        const px = hx - w * 0.32 + p * 2.4;
        chMetal.cbox(2.2, 0.85, 0.72, 0.045, '#657487', px, baseY + 0.5, zBack + 0.2);
        // PSU grille slits + AC inlet socket + rocker switch
        for (let gi = 0; gi < 6; gi++) {
          chMatte.box(0.07, 0.52, 0.03, '#151d29', px + 0.05 + gi * 0.17, baseY + 0.53, zBack - 0.168);
        }
        chMatte.cbox(0.46, 0.36, 0.05, 0.012, '#0f1620', px - 0.55, baseY + 0.54, zBack - 0.17);
        chMatte.box(0.18, 0.14, 0.06, '#263244', px - 0.2, baseY + 0.36, zBack - 0.18);
        // PSU pull handle + green LED
        chMetal.cbox(0.62, 0.06, 0.1, 0.02, '#cbd5e1', px + 0.55, baseY + 0.34, zBack - 0.23);
        chGlow.box(0.06, 0.03, 0.02, '#4ade80', px - 0.85, baseY + 0.78, zBack - 0.17);
      }
      for (let i = 0; i < 8; i++) {
        chMetal.cbox(0.24, 0.8, 0.06, 0.015, '#a6b4c3', hx + w * 0.1 + i * 0.38, baseY + 0.48, zBack - 0.12);
      }

      this.chassisRanges.push({ hostId: h.id, start: rangeStart, end: chMetal.vertexCount() });
      this.roofData.push({ x: hx, y: topY + 0.03, z: hz, w: w - 0.24, d: d - 0.24, hostId: h.id });
    }

    // Open metal rack shelves & pedestals under external switches / SM
    for (const dev of topology.devices) {
      if (dev.hostId !== null) continue;
      if (dev.kind === 'sm') {
        rackMetal.cyl(1.9, 2.3, 0.26, 6, '#2e3848', dev.pos.x, 0.13, dev.pos.z);
        chGlow.torus(2.08, 0.035, 6, 6, SEM.sm, dev.pos.x, 0.27, dev.pos.z, Math.PI / 2, 0, Math.PI / 6);
        continue;
      }
      const shelfY = Math.max(0.16, dev.pos.y - 0.55);
      rackMetal.cbox(7.5, 0.12, 5.0, 0.03, '#3f4e63', dev.pos.x, shelfY - 0.06, dev.pos.z);
      rackMetal.cbox(7.46, 0.18, 0.08, 0.02, '#5d6f88', dev.pos.x, shelfY - 0.14, dev.pos.z + 2.48);
      for (let vi = 0; vi < 14; vi++) {
        chMatte.quad(0.22, 0.08, '#141d2a', dev.pos.x - 3.0 + vi * 0.46, shelfY - 0.14, dev.pos.z + 2.522);
      }
      if (shelfY > 0.32) {
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const px = dev.pos.x + sx * 3.55;
            const pz = dev.pos.z + sz * 2.3;
            rackMetal.cbox(0.16, shelfY, 0.16, 0.03, '#5d6e85', px, shelfY / 2, pz);
            rackMetal.cbox(0.4, 0.06, 0.4, 0.02, '#2d3847', px, 0.03, pz);
          }
          // Side horizontal cross bar
          rackMetal.cbox(0.08, 0.08, 4.6, 0.018, '#4d5d73', dev.pos.x + sx * 3.55, shelfY * 0.5, dev.pos.z);
        }
      }
    }

    const addStaticMesh = (geo: THREE.BufferGeometry | null, mat: THREE.Material, cast: boolean, recv: boolean) => {
      if (!geo) return;
      this.topoOwnedGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = cast;
      m.receiveShadow = recv;
      this.staticTopologyGroup.add(m);
      return m;
    };

    const chm = addStaticMesh(chMetal.build(), this.deviceMats.metal, true, true);
    if (chm) {
      this.chassisMesh = chm;
      this.chassisColorAttr = chm.geometry.getAttribute('color') as THREE.BufferAttribute;
      this.chassisColorAttr.setUsage(THREE.DynamicDrawUsage);
      this.chassisColorArr = this.chassisColorAttr.array as Float32Array;
      this.chassisBaseColors = new Float32Array(this.chassisColorArr);
    }
    addStaticMesh(chMatte.build(), this.deviceMats.matte, false, true);
    addStaticMesh(chGlow.build(), this.deviceMats.glow, false, false);
    addStaticMesh(rackMetal.build(), this.deviceMats.metal, true, true);

    // Transparent glass chassis roofs — single InstancedMesh, layerVisibility.chassisRoof controlled
    if (this.roofData.length > 0) {
      if (!this.roofMat) {
        this.roofMat = new THREE.MeshStandardMaterial({
          color: 0x6cb4ff,
          metalness: 0.15,
          roughness: 0.08,
          transparent: true,
          opacity: 0.085,
          depthWrite: false,
          envMapIntensity: 1.3,
        });
        this.sharedMats.push(this.roofMat);
      }
      this.roofInst = new THREE.InstancedMesh(this.roofGeo, this.roofMat, this.roofData.length);
      this.roofInst.frustumCulled = false;
      this.roofInst.renderOrder = 5;
      for (let i = 0; i < this.roofData.length; i++) this.roofInst.setColorAt(i, _white);
      this.staticTopologyGroup.add(this.roofInst);
      this.updateRoofInstances(null);
    }

    // SM gyroscope containment rings (shared geometry/material)
    for (const rt of this.deviceRuntimes) {
      if (rt.device.kind !== 'sm') continue;
      for (let k = 0; k < 2; k++) {
        const mesh = new THREE.Mesh(this.smHaloGeo, this.smHaloMat);
        mesh.frustumCulled = false;
        this.staticTopologyGroup.add(mesh);
        this.smHalos.push({
          mesh,
          axis: k === 0 ? new THREE.Vector3(0.6, 0.4, 0.7).normalize() : new THREE.Vector3(-0.5, 0.7, 0.5).normalize(),
          speed: k === 0 ? 1.0 : -1.35,
          rt,
          baseR: k === 0 ? 2.55 : 2.95,
        });
      }
    }
  }

  private updateRoofInstances(focusHostId: string | null): void {
    if (!this.roofInst) return;
    for (let i = 0; i < this.roofData.length; i++) {
      const r = this.roofData[i];
      const isFocus = focusHostId !== null && r.hostId === focusHostId;
      const hScale = isFocus ? 0.0001 : 0.08;
      _v1.set(r.x, r.y, r.z);
      _v3.set(r.w, hScale, r.d);
      _mat.compose(_v1, _quat.identity(), _v3);
      this.roofInst.setMatrixAt(i, _mat);
      _col.setScalar(focusHostId === null ? 1.0 : isFocus ? 1.0 : 0.45);
      this.roofInst.setColorAt(i, _col);
    }
    this.roofInst.instanceMatrix.needsUpdate = true;
    if (this.roofInst.instanceColor) this.roofInst.instanceColor.needsUpdate = true;
  }

  private refreshChassisColors(focusHostId: string | null): void {
    if (!this.chassisColorArr || !this.chassisBaseColors || !this.chassisColorAttr) return;
    this.chassisColorArr.set(this.chassisBaseColors);
    if (focusHostId !== null) {
      for (const range of this.chassisRanges) {
        const factor = range.hostId === focusHostId ? 1.32 : 0.3;
        const s = range.start * 3;
        const e = range.end * 3;
        for (let i = s; i < e; i++) this.chassisColorArr[i] *= factor;
      }
    }
    this.chassisColorAttr.needsUpdate = true;
    this.updateRoofInstances(focusHostId);
  }

  private buildLinks(topology: Topology): void {
    // Pair counts to separate parallel bundles cleanly
    const pairCounts = new Map<string, number>();
    for (const l of topology.links) {
      const key = l.a < l.b ? `${l.a}|${l.b}` : `${l.b}|${l.a}`;
      pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
    }
    const pairSeen = new Map<string, number>();

    for (const l of topology.links) {
      const aRt = this.deviceRtMap.get(l.a);
      const bRt = this.deviceRtMap.get(l.b);
      if (!aRt || !bRt) continue;

      const pKey = l.a < l.b ? `${l.a}|${l.b}` : `${l.b}|${l.a}`;
      const seen = pairSeen.get(pKey) ?? 0;
      pairSeen.set(pKey, seen + 1);
      const total = pairCounts.get(pKey) ?? 1;

      const internal = l.medium === 'pcie' || l.medium === 'nvlink' || l.medium === 'smp';
      const laneSep = internal ? 0.12 : 0.34;
      const spreadStep = internal ? 0.15 : 0.95;
      const parallelOff = (seen - (total - 1) / 2) * spreadStep;

      const aP = aRt.pos;
      const bP = bRt.pos;
      const dx = bP.x - aP.x;
      const dz = bP.z - aP.z;
      const horizLen = Math.hypot(dx, dz);
      const dirX = horizLen > 1e-4 ? dx / horizLen : 1;
      const dirZ = horizLen > 1e-4 ? dz / horizLen : 0;
      const perpX = -dirZ;
      const perpZ = dirX;

      // Port offsets from device centers (NIC rear OSFP, switch front cages, chip top)
      const outA = aRt.isExternalSwitch ? Math.min(2.35, horizLen * 0.28) : aRt.device.kind === 'nic' && !internal ? Math.min(0.82, horizLen * 0.25) : 0;
      const outB = bRt.isExternalSwitch ? Math.min(2.35, horizLen * 0.28) : bRt.device.kind === 'nic' && !internal ? Math.min(0.82, horizLen * 0.25) : 0;
      // On-board links (PCIe / NVLink / SMP) are routed as flat PCB traces at substrate height:
      // packages naturally occlude segments passing underneath, so traces emerge cleanly at package edges.
      const yOffA = internal ? -0.055 : aRt.device.kind === 'nic' ? 0.06 : 0;
      const yOffB = internal ? -0.055 : bRt.device.kind === 'nic' ? 0.06 : 0;

      const sX = aP.x + dirX * outA + perpX * parallelOff;
      const sZ = aP.z + dirZ * outA + perpZ * parallelOff;
      const sY = aP.y + yOffA;
      const eX = bP.x - dirX * outB + perpX * parallelOff;
      const eZ = bP.z - dirZ * outB + perpZ * parallelOff;
      const eY = bP.y + yOffB;

      const lengthApprox = Math.hypot(eX - sX, eY - sY, eZ - sZ);
      const sameHost = aRt.device.hostId !== null && aRt.device.hostId === bRt.device.hostId;
      const halfSlope = Math.abs(sY - eY) * 0.5;
      let arch: number;
      switch (l.medium) {
        case 'pcie':
          arch = halfSlope + 0.6 + Math.min(2.0, lengthApprox * 0.06);
          break;
        case 'nvlink':
          arch = halfSlope + 0.35;
          break;
        case 'smp':
          arch = halfSlope + 0.3;
          break;
        case 'ib':
        case 'eth':
          arch = sameHost ? halfSlope + 0.35 : halfSlope + Math.min(7.0, Math.max(2.6, lengthApprox * 0.12));
          break;
      }

      const baseY = internal ? (sY + eY) * 0.5 : Math.max(sY, eY) + arch * 2.0;
      const midX = (sX + eX) / 2;
      const midZ = (sZ + eZ) / 2;

      // AB lane (+laneSep along perp, +0.03 lift), BA lane (-laneSep, -0.03 lift)
      const abOffX = perpX * laneSep;
      const abOffZ = perpZ * laneSep;
      const curveAB = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(sX + abOffX, sY + 0.03, sZ + abOffZ),
        new THREE.Vector3(midX + abOffX, baseY + 0.03, midZ + abOffZ),
        new THREE.Vector3(eX + abOffX, eY + 0.03, eZ + abOffZ),
      );
      const baOffX = -abOffX;
      const baOffZ = -abOffZ;
      const curveBA = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(eX + baOffX, eY - 0.03, eZ + baOffZ),
        new THREE.Vector3(midX + baOffX, baseY - 0.03, midZ + baOffZ),
        new THREE.Vector3(sX + baOffX, sY - 0.03, sZ + baOffZ),
      );
      const curveMid = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(sX, sY, sZ),
        new THREE.Vector3(midX, baseY, midZ),
        new THREE.Vector3(eX, eY, eZ),
      );

      const samplesAB = new Float32Array(SAMPLES * 3);
      const tangAB = new Float32Array(SAMPLES * 3);
      const samplesBA = new Float32Array(SAMPLES * 3);
      const tangBA = new Float32Array(SAMPLES * 3);
      const samplesMid = new Float32Array(SAMPLES * 3);
      const tangMid = new Float32Array(SAMPLES * 3);
      this.fillCurveTable(curveAB, samplesAB, tangAB);
      this.fillCurveTable(curveBA, samplesBA, tangBA);
      this.fillCurveTable(curveMid, samplesMid, tangMid);

      const length = curveMid.getLength();
      const mid = curveMid.getPoint(0.5);

      // Link pick tube (detached, fat enough to click easily, 0 draw calls)
      const pickRadius = internal ? 0.34 : 0.56;
      const pickGeo = new THREE.TubeGeometry(curveMid, 12, pickRadius, 4, false);
      this.pickGeos.push(pickGeo);
      const pickMesh = new THREE.Mesh(pickGeo, this.pickMat);
      pickMesh.userData.linkId = l.id;
      pickMesh.matrixAutoUpdate = false;
      this.linkPickMeshes.push(pickMesh);

      const lr: LinkRuntime = {
        link: l,
        aRt,
        bRt,
        curveAB,
        curveBA,
        curveMid,
        samplesAB,
        tangAB,
        samplesBA,
        tangBA,
        samplesMid,
        tangMid,
        length,
        mid,
        flowStartAB: 0,
        flowCountAB: 0,
        flowStartBA: 0,
        flowCountBA: 0,
        flowStateAB: new Float32Array([-1, -1, -1, -1, -1]),
        flowStateBA: new Float32Array([-1, -1, -1, -1, -1]),
        cableStart: 0,
        cableCount: 0,
        cableColorState: -1,
        pickMesh,
      };
      this.linkRuntimes.push(lr);
      this.linkRtMap.set(l.id, lr);
    }
  }

  private fillCurveTable(curve: THREE.Curve<THREE.Vector3>, pos: Float32Array, tan: Float32Array): void {
    for (let i = 0; i < SAMPLES; i++) {
      const t = i / (SAMPLES - 1);
      curve.getPoint(t, _v1);
      curve.getTangent(t, _v2);
      if (_v2.lengthSq() < 1e-10) _v2.set(0, 0, 1);
      _v2.normalize();
      const o = i * 3;
      pos[o] = _v1.x;
      pos[o + 1] = _v1.y;
      pos[o + 2] = _v1.z;
      tan[o] = _v2.x;
      tan[o + 1] = _v2.y;
      tan[o + 2] = _v2.z;
    }
  }

  private sampleTable(pos: Float32Array, tan: Float32Array, t: number, outPos: THREE.Vector3, outTan: THREE.Vector3 | null): void {
    const tc = t < 0 ? 0 : t > 1 ? 1 : t;
    const f = tc * (SAMPLES - 1);
    const i0 = Math.floor(f);
    const i1 = i0 + 1 < SAMPLES ? i0 + 1 : SAMPLES - 1;
    const frac = f - i0;
    const o0 = i0 * 3;
    const o1 = i1 * 3;
    const inv = 1 - frac;
    outPos.set(
      pos[o0] * inv + pos[o1] * frac,
      pos[o0 + 1] * inv + pos[o1 + 1] * frac,
      pos[o0 + 2] * inv + pos[o1 + 2] * frac,
    );
    if (outTan) {
      outTan.set(
        tan[o0] * inv + tan[o1] * frac,
        tan[o0 + 1] * inv + tan[o1 + 1] * frac,
        tan[o0 + 2] * inv + tan[o1 + 2] * frac,
      );
      if (outTan.lengthSq() < 1e-8) outTan.set(0, 0, 1);
      else outTan.normalize();
    }
  }

  private buildLinkMeshes(): void {
    this.disposeLinkMeshes();
    if (this.linkRuntimes.length === 0) return;

    // 1) Merged physical cables (indexed merge with vertex colors -> 1 draw call)
    const cableGeos: THREE.BufferGeometry[] = [];
    let vOffset = 0;
    for (const rt of this.linkRuntimes) {
      const internalLink = rt.link.medium === 'pcie' || rt.link.medium === 'nvlink' || rt.link.medium === 'smp';
      const segs = internalLink ? 4 : Math.max(8, Math.min(this.curveMaxSegs + 4, 16, Math.round(rt.length * 0.35)));
      const traceRadius = internalLink ? MEDIUM_CABLE_RADIUS[rt.link.medium] * 0.75 : MEDIUM_CABLE_RADIUS[rt.link.medium];
      const g = new THREE.TubeGeometry(rt.curveMid, segs, traceRadius, internalLink ? 4 : 6, false);
      const count = g.attributes.position.count;
      const colArr = new Float32Array(count * 3);
      const base = cachedColor(MEDIUM_CABLE_HEX[rt.link.medium]);
      for (let i = 0; i < count; i++) {
        colArr[i * 3] = base.r;
        colArr[i * 3 + 1] = base.g;
        colArr[i * 3 + 2] = base.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
      rt.cableStart = vOffset;
      rt.cableCount = count;
      rt.cableColorState = -1;
      vOffset += count;
      cableGeos.push(g);
    }
    if (cableGeos.length > 0) {
      const mergedCable = mergeGeometries(cableGeos, false);
      for (const g of cableGeos) g.dispose();
      if (mergedCable) {
        this.cableColorAttr = mergedCable.getAttribute('color') as THREE.BufferAttribute;
        this.cableColorAttr.setUsage(THREE.DynamicDrawUsage);
        this.cableColorArr = this.cableColorAttr.array as Float32Array;
        this.cableMesh = new THREE.Mesh(mergedCable, this.cableMat);
        this.cableMesh.frustumCulled = false;
        this.cableMesh.renderOrder = 2;
        this.staticTopologyGroup.add(this.cableMesh);
      }
    }

    // 2) Merged dual-lane flow ribbons (AB + BA in ONE draw call, custom shader attributes)
    const flowGeos: THREE.BufferGeometry[] = [];
    let fOffset = 0;
    const addFlow = (rt: LinkRuntime, curve: THREE.QuadraticBezierCurve3, isAB: boolean) => {
      const segs = Math.max(5, Math.min(this.curveMaxSegs + 4, Math.round(rt.length * 0.3)));
      const g = new THREE.TubeGeometry(curve, segs, MEDIUM_FLOW_RADIUS[rt.link.medium], 6, false);
      const uv = g.attributes.uv as THREE.BufferAttribute;
      const uvArr = uv.array as Float32Array;
      const uvScale = rt.length * FLOW_UV_DENSITY;
      for (let k = 0; k < uv.count; k++) uvArr[k * 2] *= uvScale;
      const count = g.attributes.position.count;
      g.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
      g.setAttribute('aParam', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
      if (isAB) {
        rt.flowStartAB = fOffset;
        rt.flowCountAB = count;
        rt.flowStateAB[0] = -1;
      } else {
        rt.flowStartBA = fOffset;
        rt.flowCountBA = count;
        rt.flowStateBA[0] = -1;
      }
      fOffset += count;
      flowGeos.push(g);
    };
    for (const rt of this.linkRuntimes) {
      addFlow(rt, rt.curveAB, true);
      addFlow(rt, rt.curveBA, false);
    }
    if (flowGeos.length > 0) {
      const mergedFlow = mergeGeometries(flowGeos, false);
      for (const g of flowGeos) g.dispose();
      if (mergedFlow) {
        const total = mergedFlow.attributes.position.count;
        this.flowColorArr = new Float32Array(total * 3);
        this.flowParamArr = new Float32Array(total * 2);
        this.flowColorAttr = new THREE.BufferAttribute(this.flowColorArr, 3);
        this.flowColorAttr.setUsage(THREE.DynamicDrawUsage);
        this.flowParamAttr = new THREE.BufferAttribute(this.flowParamArr, 2);
        this.flowParamAttr.setUsage(THREE.DynamicDrawUsage);
        mergedFlow.setAttribute('aColor', this.flowColorAttr);
        mergedFlow.setAttribute('aParam', this.flowParamAttr);
        this.flowMesh = new THREE.Mesh(mergedFlow, this.flowBundle.material);
        this.flowMesh.frustumCulled = false;
        this.flowMesh.renderOrder = 3;
        this.staticTopologyGroup.add(this.flowMesh);
      }
    }
  }

  private fitLightsToTopology(): void {
    let minX = -10, maxX = 10, minZ = -10, maxZ = 10;
    if (this.deviceRuntimes.length > 0) {
      minX = Infinity; maxX = -Infinity; minZ = Infinity; maxZ = -Infinity;
      for (const rt of this.deviceRuntimes) {
        const x = rt.pos.x, z = rt.pos.z;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const span = Math.max(maxX - minX, maxZ - minZ);
    const S = Math.min(110, Math.max(24, span * 0.56 + 8));

    this.sunTarget.position.set(cx, 0, cz);
    this.sun.position.set(cx + S * 0.68, S * 1.25 + 22, cz + S * 0.52);
    this.sun.shadow.camera.left = -S;
    this.sun.shadow.camera.right = S;
    this.sun.shadow.camera.top = S;
    this.sun.shadow.camera.bottom = -S;
    this.sun.shadow.camera.far = S * 3.6 + 140;
    this.sun.shadow.camera.updateProjectionMatrix();

    // Keep large multi-node scenes crisp at overview distance (<4% atmospheric haze) instead of washing hardware out
    this.fogExp2.density = Math.min(0.0016, Math.max(0.00075, 0.16 / Math.max(60, span * 2.2)));
    const gu = this.groundMat.uniforms.uFadeDensity as { value: number };
    // Decouple ground grid fade from atmospheric fog so grid softly dissolves near the cluster
    gu.value = 0.0042;
  }

  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private fanAngle = 0;
  private pointerOverCanvas = false;

  /* ===================== Public ISceneManager API ===================== */

  resize(): void {
    if (this.disposed) return;
    const parent = this.canvas.parentElement;
    const w = Math.max(1, (parent && parent.clientWidth) || window.innerWidth || 1);
    const h = Math.max(1, (parent && parent.clientHeight) || window.innerHeight || 1);
    this.viewW = w;
    this.viewH = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
  }

  setQuality(quality: Quality): void {
    if (this.disposed) return;
    const changed = quality !== this.quality;
    this.quality = quality;
    const dpr = window.devicePixelRatio || 1;
    if (quality === 'high') {
      this.pixelRatio = Math.min(dpr, 2);
      this.curveMaxSegs = 14;
      this.maxLabels = 48;
      this.particleFactor = 1;
    } else if (quality === 'medium') {
      this.pixelRatio = Math.min(dpr, 1.5);
      this.curveMaxSegs = 10;
      this.maxLabels = 40;
      this.particleFactor = 0.75;
    } else {
      this.pixelRatio = 1;
      this.curveMaxSegs = 7;
      this.maxLabels = 24;
      this.particleFactor = 0.5;
    }

    const shadowsOn = quality !== 'low';
    const shadowChanged = this.renderer.shadowMap.enabled !== shadowsOn;
    this.renderer.shadowMap.enabled = shadowsOn;
    this.sun.castShadow = shadowsOn;
    const ms = quality === 'high' ? 2048 : 1024;
    if (shadowsOn && this.sun.shadow.mapSize.x !== ms) {
      this.sun.shadow.mapSize.set(ms, ms);
      if (this.sun.shadow.map) {
        this.sun.shadow.map.dispose();
        this.sun.shadow.map = null;
      }
    }
    if (shadowChanged) {
      for (const m of this.standardMats) m.needsUpdate = true;
    }

    this.scene.fog = shadowsOn ? this.fogExp2 : null;
    this.groundShadowMesh.visible = shadowsOn;
    this.groundMat.uniforms.uFadeDensity.value = 0.0042;

    this.resize();
    if (changed && this.topology && this.linkRuntimes.length > 0) {
      this.buildLinkMeshes();
    }
  }

  focusDevice(id: string): void {
    if (this.disposed) return;
    const rt = this.deviceRtMap.get(id);
    if (!rt) return;
    const k = rt.device.kind;
    const dist =
      k === 'gpu' ? (rt.variantKey === 'gpu-pcie' ? 10.5 : 7.5) :
      k === 'cpu' ? 9 :
      k === 'nic' ? 6.8 :
      k === 'pcieSwitch' ? 7.5 :
      k === 'nvSwitch' ? (rt.isExternalSwitch ? 19 : 9.5) :
      k === 'storage' ? 8 :
      k === 'sm' ? 15 : 18;
    const target = _v1.copy(rt.pos);
    // Slight elevation adjustment so SM floats centered
    if (k === 'sm') target.y += 0.2;
    _v2.set(0.52, 0.72, 0.62).normalize().multiplyScalar(dist);
    const camGoal = _v3.copy(target).add(_v2);
    this.startFlight(camGoal, target, false);
  }

  focusDeviceGroup(ids: string[]): void {
    if (this.disposed || ids.length === 0) return;
    const rts = ids.map((id) => this.deviceRtMap.get(id)).filter((r): r is NonNullable<typeof r> => Boolean(r));
    if (rts.length === 0) return;
    if (rts.length === 1) {
      this.focusDevice(rts[0].device.id);
      return;
    }
    const box = new THREE.Box3();
    for (const rt of rts) box.expandByPoint(rt.pos);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.z, 6);
    const dist = Math.min(110, Math.max(14, span * 1.55 + 11));
    const target = _v1.set(center.x, center.y - dist * 0.04, center.z);
    _v2.set(0.5, 0.76, 0.62).normalize().multiplyScalar(dist);
    const camGoal = _v3.copy(target).add(_v2);
    this.startFlight(camGoal, target, false);
  }

  focusLink(id: string): void {
    if (this.disposed) return;
    const lr = this.linkRtMap.get(id);
    if (!lr) return;
    const target = _v1.copy(lr.mid);
    const dist = Math.min(80, Math.max(16, lr.length * 0.78 + 12));
    _v2.set(0.44, 0.76, 0.56).normalize().multiplyScalar(dist);
    const camGoal = _v3.copy(target).add(_v2);
    this.startFlight(camGoal, target, false);
  }

  focusOverview(): void {
    if (this.disposed) return;
    this.applyOverviewCamera(false);
  }

  focusHost(hostId: string | null): void {
    if (this.disposed) return;
    this.lastUiFocusHostId = hostId;
    if (!hostId) {
      this.applyOverviewCamera(false);
      return;
    }
    this.focusHostInternal(hostId, false);
  }

  setAutoRotate(on: boolean): void {
    if (this.disposed) return;
    this.autoRotateFlag = !!on;
    this.lastUiAutoRotate = this.autoRotateFlag;
    this.controls.autoRotate = this.autoRotateFlag;
    this.controls.autoRotateSpeed = 0.45;
  }

  getProbe(): { x: number; y: number; z: number } {
    return {
      x: this.controls.target.x,
      y: this.controls.target.y,
      z: this.controls.target.z,
    };
  }

  getStats(): SceneRenderStats {
    return {
      fps: this.fps,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      rendererString: this.rendererString,
    };
  }

  /* ===================== Camera helpers ===================== */

  private startFlight(camGoal: THREE.Vector3, targetGoal: THREE.Vector3, immediate: boolean): void {
    this.flightCamGoal.copy(camGoal);
    this.flightTargetGoal.copy(targetGoal);
    this.flightElapsed = 0;
    if (immediate) {
      this.flightActive = false;
      this.camera.position.copy(camGoal);
      this.controls.target.copy(targetGoal);
      this.camera.lookAt(targetGoal);
      this.controls.update();
      this.camera.updateMatrixWorld();
    } else {
      this.flightActive = true;
    }
  }

  private applyOverviewCamera(immediate: boolean): void {
    const topo = this.topology;
    const hosts = topo ? topo.hosts.length : 0;
    let externalSwitches = 0;
    if (topo) {
      for (const d of topo.devices) {
        if (d.hostId === null && d.kind !== 'sm') externalSwitches++;
      }
    }

    if (hosts === 1 && topo) {
      const h = topo.hosts[0];
      _v1.set(h.pos.x, 1.2, h.pos.z);
      _v2.set(h.pos.x + 14, 16, h.pos.z + 21);
      this.startFlight(_v2, _v1, immediate);
      return;
    }

    if (!topo || this.deviceRuntimes.length === 0) {
      this.startFlight(_v2.set(18, 20, 26), _v1.set(0, 1, 0), immediate);
      return;
    }

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    let anchorCount = 0;
    for (const h of topo.hosts) {
      minX = Math.min(minX, h.pos.x); maxX = Math.max(maxX, h.pos.x);
      minZ = Math.min(minZ, h.pos.z); maxZ = Math.max(maxZ, h.pos.z);
      anchorCount++;
    }
    for (const rt of this.deviceRuntimes) {
      if (rt.isInternal || rt.device.kind === 'sm') continue;
      const x = rt.pos.x, z = rt.pos.z;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      anchorCount++;
    }
    if (anchorCount === 0) {
      for (const rt of this.deviceRuntimes) {
        minX = Math.min(minX, rt.pos.x); maxX = Math.max(maxX, rt.pos.x);
        minZ = Math.min(minZ, rt.pos.z); maxZ = Math.max(maxZ, rt.pos.z);
      }
    }
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const sizeX = Math.max(12, maxX - minX + 14);
    const sizeZ = Math.max(12, maxZ - minZ + 20);
    const aspect = this.camera.aspect || 1.6;
    const tanHalf = Math.tan((this.camera.fov * Math.PI) / 360);
    const Dv = ((sizeZ * 0.72 + sizeX * 0.24) / (2 * tanHalf)) * 1.08;
    const Dh = ((sizeX * 0.82 + sizeZ * 0.48) / (2 * tanHalf * aspect)) * 1.12;
    const D = Math.min(290, Math.max(52, Math.max(Dv, Dh) * 1.34));

    const tx = cx - sizeX * 0.02;
    const ty = 1.2;
    const tz = cz;
    _v1.set(tx, ty, tz);
    _v2.set(tx + D * 0.16, ty + D * 1.05, tz + D * 0.55);
    this.startFlight(_v2, _v1, immediate);
  }

  private focusHostInternal(hostId: string, immediate: boolean): void {
    const h = this.hostMap.get(hostId);
    if (!h) return;
    let ySum = 0;
    let n = 0;
    for (const rt of this.deviceRuntimes) {
      if (rt.device.hostId === hostId) {
        ySum += rt.pos.y;
        n++;
      }
    }
    const cy = n > 0 ? ySum / n : 1.2;
    _v1.set(h.pos.x, cy + 0.3, h.pos.z);
    _v2.set(h.pos.x + 11.5, cy + 16.5, h.pos.z + 14.5);
    this.startFlight(_v2, _v1, immediate);
  }

  private updateCameraFlight(dt: number): void {
    if (!this.flightActive) return;
    this.flightElapsed += dt;
    const k = 1 - Math.exp(-dt * 8.5);
    this.camera.position.lerp(this.flightCamGoal, k);
    this.controls.target.lerp(this.flightTargetGoal, k);
    const close =
      this.camera.position.distanceToSquared(this.flightCamGoal) < 0.003 &&
      this.controls.target.distanceToSquared(this.flightTargetGoal) < 0.003;
    if (close || this.flightElapsed > 1.2) {
      this.camera.position.copy(this.flightCamGoal);
      this.controls.target.copy(this.flightTargetGoal);
      this.flightActive = false;
    }
  }

  private applyKeyboard(dt: number): void {
    const k = this.pressedKeys;
    const fwdIn = k.has('KeyW') || k.has('ArrowUp');
    const backIn = k.has('KeyS') || k.has('ArrowDown');
    const leftIn = k.has('KeyA') || k.has('ArrowLeft');
    const rightIn = k.has('KeyD') || k.has('ArrowRight');
    const rotL = k.has('KeyQ');
    const rotR = k.has('KeyE');
    const zin = k.has('Equal') || k.has('NumpadAdd');
    const zout = k.has('Minus') || k.has('NumpadSubtract');

    if (!fwdIn && !backIn && !leftIn && !rightIn && !rotL && !rotR && !zin && !zout) return;
    this.flightActive = false;

    // Horizontal forward & right from camera orientation
    this.camera.getWorldDirection(_v1);
    _v1.y = 0;
    if (_v1.lengthSq() < 1e-6) _v1.set(0, 0, -1);
    _v1.normalize();
    // right = forward x up = (-fz, 0, fx)
    _v2.set(-_v1.z, 0, _v1.x);

    const shift = k.has('ShiftLeft') || k.has('ShiftRight');
    const distToTarget = this.camera.position.distanceTo(this.controls.target);
    const panSpeed = Math.min(70, Math.max(10, distToTarget * 0.48)) * (shift ? 2.5 : 1);

    const mf = (fwdIn ? 1 : 0) - (backIn ? 1 : 0);
    const mr = (rightIn ? 1 : 0) - (leftIn ? 1 : 0);
    let mx = (_v1.x * mf + _v2.x * mr) * panSpeed * dt;
    let mz = (_v1.z * mf + _v2.z * mr) * panSpeed * dt;
    if (mf !== 0 && mr !== 0) {
      mx *= 0.70710678;
      mz *= 0.70710678;
    }
    if (mf !== 0 || mr !== 0) {
      this.controls.target.x += mx;
      this.controls.target.z += mz;
      this.camera.position.x += mx;
      this.camera.position.z += mz;
    }

    // Q/E horizontal orbit around target
    const rd = (rotL ? 1 : 0) - (rotR ? 1 : 0);
    if (rd !== 0) {
      const ang = rd * 1.35 * dt;
      const cos = Math.cos(ang);
      const sin = Math.sin(ang);
      const ox = this.camera.position.x - this.controls.target.x;
      const oz = this.camera.position.z - this.controls.target.z;
      this.camera.position.x = this.controls.target.x + ox * cos + oz * sin;
      this.camera.position.z = this.controls.target.z - ox * sin + oz * cos;
    }

    // +/- zoom along view ray clamped to OrbitControls bounds
    const zd = (zin ? 1 : 0) - (zout ? 1 : 0);
    if (zd !== 0) {
      const ox = this.camera.position.x - this.controls.target.x;
      const oy = this.camera.position.y - this.controls.target.y;
      const oz = this.camera.position.z - this.controls.target.z;
      const curLen = Math.hypot(ox, oy, oz) || 1;
      const scaleFactor = Math.exp(-zd * 1.8 * dt);
      const nextLen = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, curLen * scaleFactor));
      const f = nextLen / curLen;
      this.camera.position.set(
        this.controls.target.x + ox * f,
        this.controls.target.y + oy * f,
        this.controls.target.z + oz * f,
      );
    }
  }

  private applyChase(dt: number, simState: SimRenderState, ui: SceneUiState): void {
    const cid = ui.chasePacketId;
    if (cid === null || cid === undefined) {
      this.chaseTokenId = null;
      this.chaseAnchorValid = false;
      return;
    }
    if (cid !== this.chaseTokenId) {
      this.chaseTokenId = cid;
      this.chaseAnchorValid = false;
      this.flightActive = false;
    }
    let found: (typeof simState.tokens)[number] | null = null;
    for (let i = 0; i < simState.tokens.length; i++) {
      const t = simState.tokens[i];
      if (t.active && t.id === cid) {
        found = t;
        break;
      }
    }
    if (!found) {
      // Token finished — hold current camera target position quietly
      return;
    }
    this.computeTokenWorldPos(found, _v1, null);
    if (!this.chaseAnchorValid) {
      this.chaseAnchorValid = true;
      this.lastChasePos.copy(_v1);
      if (this.controls.target.distanceTo(_v1) > 24) {
        // Approach the packet smoothly, tracking its motion while flying
        _v2.copy(_v1).add(_v3.set(11, 9, 14));
        this.startFlight(_v2, _v1, false);
      }
      return;
    }

    const dx = _v1.x - this.lastChasePos.x;
    const dy = _v1.y - this.lastChasePos.y;
    const dz = _v1.z - this.lastChasePos.z;
    if (this.flightActive) {
      this.flightCamGoal.x += dx;
      this.flightCamGoal.y += dy;
      this.flightCamGoal.z += dz;
      this.flightTargetGoal.x += dx;
      this.flightTargetGoal.y += dy;
      this.flightTargetGoal.z += dz;
    } else {
      // Move camera and target by packet displacement so user can orbit freely while following
      this.camera.position.x += dx;
      this.camera.position.y += dy;
      this.camera.position.z += dz;
      this.controls.target.x += dx;
      this.controls.target.y += dy;
      this.controls.target.z += dz;
    }
    this.lastChasePos.copy(_v1);
  }

  /* ===================== Event handlers ===================== */

  private readonly onWindowResize = (): void => {
    this.resize();
  };

  private onNdcFromClient(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width || this.viewW || 1;
    const h = rect.height || this.viewH || 1;
    this.pointerNdc.set(((clientX - rect.left) / w) * 2 - 1, -((clientY - rect.top) / h) * 2 + 1);
  }

  private isEditableTarget(target: EventTarget | null): boolean {
    if (!target || !(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  private normKeyCode(e: KeyboardEvent): string {
    if (e.key === '+' || e.key === '=') return 'Equal';
    if (e.key === '-' || e.key === '_') return 'Minus';
    return e.code;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (this.disposed || this.isEditableTarget(e.target)) return;
    if (document.querySelector('.modal-backdrop')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const code = this.normKeyCode(e);
    const moveCodes = [
      'KeyW', 'KeyA', 'KeyS', 'KeyD',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'KeyQ', 'KeyE', 'Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract',
    ];
    if (moveCodes.includes(code)) {
      this.pressedKeys.add(code);
      e.preventDefault();
      return;
    }
    if (code === 'ShiftLeft' || code === 'ShiftRight') {
      this.pressedKeys.add(code);
      return;
    }
    if (e.repeat) return;
    if (code === 'KeyF') {
      const ui = this.lastUi;
      if (ui?.selectedDeviceId) this.focusDevice(ui.selectedDeviceId);
      else if (ui?.selectedLinkId) this.focusLink(ui.selectedLinkId);
      else this.focusOverview();
      e.preventDefault();
    } else if (code === 'KeyR') {
      this.focusOverview();
      e.preventDefault();
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    const code = this.normKeyCode(e);
    this.pressedKeys.delete(code);
    // Ensure fallback cleanup when keyboard layout shifts key value
    this.pressedKeys.delete(e.code);
  };

  private readonly onWindowBlur = (): void => {
    this.pressedKeys.clear();
    if (this.dragDeviceId !== null) this.cancelDeviceDrag();
  };

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) this.onWindowBlur();
  };

  private clearHover(): void {
    this.hoverDeviceId = null;
    this.hoverLinkId = null;
    this.hoverTokenId = null;
    this.hoverDirty = false;
    this.tooltipOverlay.hide();
    if (this.dragDeviceId === null) this.canvas.style.cursor = 'default';
  }

  private readonly onCanvasPointerDown = (e: PointerEvent): void => {
    if (this.disposed) return;
    this.pointerOverCanvas = true;
    this.mouseClientX = e.clientX;
    this.mouseClientY = e.clientY;
    this.onNdcFromClient(e.clientX, e.clientY);

    if (e.button === 0) {
      // Device drag in move mode or Alt+drag
      const ui = this.lastUi;
      if (ui && (ui.interactionMode === 'move' || e.altKey)) {
        this.camera.updateMatrixWorld();
        this.raycaster.setFromCamera(this.pointerNdc, this.camera);
        this.hitBuf.length = 0;
        this.raycaster.intersectObjects(this.devicePickMeshes, false, this.hitBuf);
        for (const h of this.hitBuf) {
          const id = h.object.userData.deviceId as string | undefined;
          if (!id || id === this.explodeVisibleDeviceId) continue;
          const rt = this.deviceRtMap.get(id);
          if (!rt) continue;
          if (rt.isInternal && !ui.layerVisibility.internals) continue;
          this.startDeviceDrag(rt);
          return;
        }
      }
    }

    this.pointerDown = true;
    this.downButton = e.button;
    this.downX = e.clientX;
    this.downY = e.clientY;
    this.movedSinceDown = false;
  };

  private readonly onCanvasPointerMove = (e: PointerEvent): void => {
    if (this.disposed) return;
    this.pointerOverCanvas = true;
    this.mouseClientX = e.clientX;
    this.mouseClientY = e.clientY;
    this.onNdcFromClient(e.clientX, e.clientY);
    if (this.dragDeviceId !== null) {
      this.updateDeviceDrag();
      return;
    }
    this.hoverDirty = true;
  };

  private readonly onCanvasPointerLeave = (): void => {
    this.pointerOverCanvas = false;
    if (this.dragDeviceId === null) this.clearHover();
  };

  private readonly onWindowPointerMove = (e: PointerEvent): void => {
    if (this.disposed) return;
    if (this.dragDeviceId !== null) {
      this.mouseClientX = e.clientX;
      this.mouseClientY = e.clientY;
      this.onNdcFromClient(e.clientX, e.clientY);
      this.updateDeviceDrag();
      return;
    }
    if (this.pointerDown && (e.buttons & 1 || e.buttons & 2)) {
      if (Math.hypot(e.clientX - this.downX, e.clientY - this.downY) >= 6) {
        this.movedSinceDown = true;
        this.tooltipOverlay.hide();
      }
    }
    if (this.pointerOverCanvas && e.target !== this.canvas) {
      // Pointer moved over a HUD element above the canvas
      this.clearHover();
    }
  };

  private readonly onWindowPointerUp = (e: PointerEvent): void => {
    if (this.disposed) return;

    if (this.dragDeviceId !== null && e.button === 0) {
      this.commitDeviceDrag();
      this.pointerDown = false;
      return;
    }

    if (!this.pointerDown) return;
    if (e.button !== this.downButton) return;
    this.pointerDown = false;
    const dist = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
    if (dist >= 6 || this.movedSinceDown) return;
    if (e.button !== 0 && e.button !== 2) return;

    this.handleClickAt(e.clientX, e.clientY, e.button);
  };

  private readonly onWindowPointerCancel = (e: PointerEvent): void => {
    if (this.disposed) return;
    this.pointerDown = false;
    if (this.dragDeviceId !== null && (e.button === 0 || e.button === -1)) {
      this.cancelDeviceDrag();
    }
  };

  private readonly onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private readonly onDoubleClick = (e: MouseEvent): void => {
    if (this.disposed || e.button !== 0) return;
    const devId = this.pickDeviceAt(e.clientX, e.clientY);
    if (devId) {
      this.focusDevice(devId);
      return;
    }
    const linkId = this.pickLinkAt(e.clientX, e.clientY);
    if (linkId) this.focusLink(linkId);
  };

  /* ===================== Picking & device dragging ===================== */

  private pickTokenAt(clientX: number, clientY: number): number | null {
    if (this.lastUi && !this.lastUi.layerVisibility.packets) return null;
    this.onNdcFromClient(clientX, clientY);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    let bestDist = Infinity;
    let bestId: number | null = null;
    for (let g = 0; g < this.tokenMeshes.length; g++) {
      const mesh = this.tokenMeshes[g];
      if (!mesh.visible || mesh.count <= 0) continue;
      this.hitBuf.length = 0;
      this.raycaster.intersectObject(mesh, false, this.hitBuf);
      const h = this.hitBuf[0];
      if (h && h.instanceId !== undefined && h.distance < bestDist) {
        const tid = this.tokenIdMaps[g][h.instanceId];
        if (tid !== undefined) {
          bestDist = h.distance;
          bestId = tid;
        }
      }
    }
    return bestId;
  }

  private pickDeviceAt(clientX: number, clientY: number): string | null {
    this.onNdcFromClient(clientX, clientY);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    this.hitBuf.length = 0;
    this.raycaster.intersectObjects(this.devicePickMeshes, false, this.hitBuf);
    const internalsVisible = this.lastUi ? this.lastUi.layerVisibility.internals : true;
    for (const h of this.hitBuf) {
      const id = h.object.userData.deviceId as string | undefined;
      if (!id) continue;
      if (id === this.explodeVisibleDeviceId) continue;
      const rt = this.deviceRtMap.get(id);
      if (!rt) continue;
      if (rt.isInternal && !internalsVisible) continue;
      return id;
    }
    return null;
  }

  private pickLinkAt(clientX: number, clientY: number): string | null {
    if (this.lastUi && !this.lastUi.layerVisibility.links) return null;
    this.onNdcFromClient(clientX, clientY);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    this.hitBuf.length = 0;
    this.raycaster.intersectObjects(this.linkPickMeshes, false, this.hitBuf);
    const h = this.hitBuf[0];
    if (h) return (h.object.userData.linkId as string | undefined) ?? null;
    return null;
  }

  private handleClickAt(clientX: number, clientY: number, button: number): void {
    // Priority: Token > device proxy > link tube > ground plane
    const tokenId = this.pickTokenAt(clientX, clientY);
    if (tokenId !== null) {
      if (button === 0) this.callbacks.onTokenClick(tokenId);
      return;
    }
    // Clicking a part of the exploded assembly selects that specific layer (not the hidden device proxy)
    const explodeActive = this.explodeRoot.visible && this.explodeCur > 0.05;
    if (button === 0 && explodeActive && this.explodeLayerMeshes.length > 0) {
      this.onNdcFromClient(clientX, clientY);
      this.camera.updateMatrixWorld();
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      this.hitBuf.length = 0;
      this.raycaster.intersectObjects(this.explodeLayerMeshes, false, this.hitBuf);
      for (const h of this.hitBuf) {
        const pk = h.object.userData.explodePartKey as string | undefined;
        if (pk) { this.callbacks.onExplodePartClick?.(pk); return; }
      }
      // Forgiving layer bounding-box fallback (e.g. clicking inside the gap between 6 HBM stacks still selects HBM layer)
      let bestT = Infinity;
      let bestKey: string | null = null;
      this.explodeRoot.updateMatrixWorld(true);
      for (const meta of this.explodeLayerMetas) {
        this.explodeBoxTmp.copy(meta.box).applyMatrix4(meta.group.matrixWorld);
        const hitPt = this.raycaster.ray.intersectBox(this.explodeBoxTmp, this.explodeHitTmp);
        if (hitPt) {
          const t = hitPt.distanceTo(this.raycaster.ray.origin);
          if (t < bestT) { bestT = t; bestKey = meta.key; }
        }
      }
      if (bestKey) { this.callbacks.onExplodePartClick?.(bestKey); return; }
    }
    // Nearest visible device proxy along this ray (same filtering as pickDeviceAt, plus its distance)
    this.onNdcFromClient(clientX, clientY);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    this.hitBuf.length = 0;
    this.raycaster.intersectObjects(this.devicePickMeshes, false, this.hitBuf);
    const internalsVisible = this.lastUi ? this.lastUi.layerVisibility.internals : true;
    let devId: string | null = null;
    let devDist = Infinity;
    for (const h of this.hitBuf) {
      const id = h.object.userData.deviceId as string | undefined;
      if (!id || id === this.explodeVisibleDeviceId) continue;
      const rt = this.deviceRtMap.get(id);
      if (!rt || (rt.isInternal && !internalsVisible)) continue;
      devId = id;
      devDist = h.distance;
      break;
    }

    if (explodeActive) {
      if (devId !== null) {
        if (button === 0) this.callbacks.onDeviceClick(devId);
        else if (button === 2) this.focusDevice(devId);
        return;
      }
      // Clicking empty ground while exploring an exploded assembly never slams it shut; just clear single-part focus
      if (button === 0) {
        const lid = this.pickLinkAt(clientX, clientY);
        if (lid !== null) { this.callbacks.onLinkClick(lid); return; }
        this.callbacks.onExplodePartClick?.(null);
      }
      return;
    }

    if (button === 2) {
      if (devId !== null) { this.focusDevice(devId); return; }
    } else if (button === 0) {
      // Clicking directly on a flowing dot on a colored line captures a real live data packet from that flow
      let heroFlowId: string | null = null;
      let heroDist = Infinity;
      if (this.flowTrailGroup.visible && this.flowDotMesh.visible && this.flowDotMesh.count > 0) {
        this.raycaster.setFromCamera(this.pointerNdc, this.camera);
        const dotHits = this.raycaster.intersectObject(this.flowDotMesh, false, []);
        for (const h of dotHits) {
          const fid = h.instanceId !== undefined ? this.flowDotFlowIds[h.instanceId] : undefined;
          if (fid) { heroFlowId = fid; heroDist = h.distance; break; }
        }
      }

      // Closest hit wins between a flow line (fat pick proxy) and hardware proxy:
      // lines hover ABOVE switch lids, so clicking a line above a switch must focus the flow (not select the switch underneath).
      let chFlowId: string | null = null;
      let chDist = Infinity;
      if (this.flowTrailGroup.visible) {
        const channelMeshes: THREE.Mesh[] = [];
        for (const s of this.flowTrailPool) if (s.mesh.visible && s.flowId) channelMeshes.push(s.pickMesh);
        if (channelMeshes.length > 0) {
          this.raycaster.setFromCamera(this.pointerNdc, this.camera);
          this.hitBuf.length = 0;
          this.raycaster.intersectObjects(channelMeshes, false, this.hitBuf);
          const hit = this.hitBuf[0];
          if (hit) { chFlowId = (hit.object.userData.flowId as string | undefined) ?? null; chDist = hit.distance; }
        }
      }
      if (heroFlowId && heroDist <= devDist + 0.5 && heroDist <= chDist + 0.9) {
        this.callbacks.onHeroParticleClick?.(heroFlowId);
        return;
      }
      if (chFlowId && chDist <= devDist + 0.05) {
        this.callbacks.onFlowChannelClick?.(chFlowId);
        return;
      }
      if (devId !== null) {
        this.callbacks.onDeviceClick(devId);
        return;
      }
    }
    const linkId = this.pickLinkAt(clientX, clientY);
    if (linkId !== null) {
      if (button === 0) this.callbacks.onLinkClick(linkId);
      else if (button === 2) this.focusLink(linkId);
      return;
    }
    if (button === 0) {
      // Ground plane intersection (or fallback target for cancel)
      this.onNdcFromClient(clientX, clientY);
      this.camera.updateMatrixWorld();
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      const hit = this.raycaster.ray.intersectPlane(this.groundPlane, _v1);
      if (hit && Number.isFinite(hit.x) && Number.isFinite(hit.z)) {
        this.callbacks.onGroundClick(hit.x, hit.z);
      } else {
        this.callbacks.onGroundClick(this.controls.target.x, this.controls.target.z);
      }
    }
  }

  private startDeviceDrag(rt: DeviceRuntime): void {
    this.dragDeviceId = rt.device.id;
    this.controls.enabled = false;
    this.flightActive = false;
    this.pointerDown = true;
    this.downButton = 0;
    this.dragStartX = rt.pos.x;
    this.dragStartZ = rt.pos.z;
    this.dragCurX = rt.pos.x;
    this.dragCurZ = rt.pos.z;

    _v1.copy(rt.pos);
    this.dragPlane.setFromNormalAndCoplanarPoint(_up, _v1);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    if (this.raycaster.ray.intersectPlane(this.dragPlane, _v2)) {
      this.dragOffsetX = rt.pos.x - _v2.x;
      this.dragOffsetZ = rt.pos.z - _v2.z;
    } else {
      this.dragOffsetX = 0;
      this.dragOffsetZ = 0;
    }

    const r = Math.max(rt.footprint.x, rt.footprint.z) * 0.8;
    this.dropRingMesh.position.set(rt.pos.x, 0.12, rt.pos.z);
    this.dropRingMesh.scale.set(r, 1, r);
    this.dropRingMesh.visible = true;
    this.dragLine.visible = true;
    this.canvas.style.cursor = 'grabbing';
    this.tooltipOverlay.hide();
    this.updateDragHelpers();
  }

  private updateDragHelpers(): void {
    const attr = this.dragLineGeo.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    arr[0] = this.dragStartX; arr[1] = 0.14; arr[2] = this.dragStartZ;
    arr[3] = this.dragCurX; arr[4] = 0.14; arr[5] = this.dragCurZ;
    attr.needsUpdate = true;
    this.dropRingMesh.position.set(this.dragCurX, 0.12, this.dragCurZ);
  }

  private updateDeviceDrag(): void {
    if (this.dragDeviceId === null) return;
    const rt = this.deviceRtMap.get(this.dragDeviceId);
    if (!rt) return;
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    if (this.raycaster.ray.intersectPlane(this.dragPlane, _v1)) {
      const nx = Math.max(-260, Math.min(260, _v1.x + this.dragOffsetX));
      const nz = Math.max(-260, Math.min(260, _v1.z + this.dragOffsetZ));
      this.dragCurX = nx;
      this.dragCurZ = nz;
      rt.pos.x = nx;
      rt.pos.z = nz;
      rt.group.position.set(nx, rt.pos.y, nz);
      rt.pickProxy.position.set(nx, rt.pos.y, nz);
      rt.pickProxy.updateMatrix();
      rt.pickProxy.matrixWorld.copy(rt.pickProxy.matrix);
      this.updateDragHelpers();
    }
  }

  private commitDeviceDrag(): void {
    const id = this.dragDeviceId;
    if (id === null) return;
    const fx = Math.round(this.dragCurX * 2) / 2;
    const fz = Math.round(this.dragCurZ * 2) / 2;
    const rt = this.deviceRtMap.get(id);
    if (rt) {
      rt.pos.x = fx;
      rt.pos.z = fz;
      rt.group.position.set(fx, rt.pos.y, fz);
      rt.pickProxy.position.set(fx, rt.pos.y, fz);
      rt.pickProxy.updateMatrix();
      rt.pickProxy.matrixWorld.copy(rt.pickProxy.matrix);
    }
    // Reset drag state BEFORE callback (callback may synchronously call setTopology)
    this.dragDeviceId = null;
    this.pointerDown = false;
    this.controls.enabled = true;
    this.dropRingMesh.visible = false;
    this.dragLine.visible = false;
    this.canvas.style.cursor = this.lastUi?.interactionMode === 'move' ? 'grab' : 'default';
    this.callbacks.onMoveDevice(id, fx, fz);
  }

  private cancelDeviceDrag(): void {
    const id = this.dragDeviceId;
    if (id !== null) {
      const rt = this.deviceRtMap.get(id);
      if (rt) {
        rt.pos.x = this.dragStartX;
        rt.pos.z = this.dragStartZ;
        rt.group.position.set(this.dragStartX, rt.pos.y, this.dragStartZ);
        rt.pickProxy.position.set(this.dragStartX, rt.pos.y, this.dragStartZ);
        rt.pickProxy.updateMatrix();
        rt.pickProxy.matrixWorld.copy(rt.pickProxy.matrix);
      }
    }
    this.dragDeviceId = null;
    this.pointerDown = false;
    this.controls.enabled = true;
    this.dropRingMesh.visible = false;
    this.dragLine.visible = false;
    this.canvas.style.cursor = 'default';
  }

  /* ===================== Main render loop ===================== */

  private static readonly HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

  render(dtRealSec: number, simState: SimRenderState, ui: SceneUiState): void {
    if (this.disposed) return;
    const rawDt = Number.isFinite(dtRealSec) && dtRealSec > 0 ? dtRealSec : 1 / 60;
    const dt = Math.min(0.1, rawDt);
    this.visualTime += dt;
    this.lastUi = ui;

    // AutoRotate is controlled authoritatively via setAutoRotate(); only sync focusHost transitions here.
    if (ui.focusHostId !== this.lastUiFocusHostId) {
      this.lastUiFocusHostId = ui.focusHostId;
      if (ui.focusHostId) this.focusHostInternal(ui.focusHostId, false);
    }
    if (this.lastChassisFocusHostId !== ui.focusHostId) {
      this.lastChassisFocusHostId = ui.focusHostId;
      this.refreshChassisColors(ui.focusHostId);
    }

    // Highlight lookup sets (reused, no per-frame Set allocations)
    this.highlightLinkSet.clear();
    if (simState.highlightedLinkIds) {
      for (let i = 0; i < simState.highlightedLinkIds.length; i++) this.highlightLinkSet.add(simState.highlightedLinkIds[i]);
    }
    this.highlightDevSet.clear();
    if (simState.highlightedDeviceIds) {
      for (let i = 0; i < simState.highlightedDeviceIds.length; i++) this.highlightDevSet.add(simState.highlightedDeviceIds[i]);
    }

    // Camera pipeline: flight -> keyboard -> chase -> OrbitControls damping (wall-clock camDt up to 0.25s)
    const camDt = Math.min(0.25, rawDt);
    this.updateCameraFlight(camDt);
    this.applyKeyboard(camDt);
    this.applyChase(camDt, simState, ui);
    this.controls.update(camDt);
    this.camera.updateMatrixWorld();

    // SM sweep activity detection (drives halo spin speed & golden ripple waves)
    let smTokens = 0;
    const tokens = simState.tokens;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.active && t.kind === 'sm') smTokens++;
    }
    let sweepPulses = 0;
    const pulses = simState.pulses;
    for (let i = 0; i < pulses.length; i++) {
      const p = pulses[i];
      if (p.active && p.kind === 'sweep') sweepPulses++;
    }
    const sweeping = smTokens > 0 || sweepPulses > 0;
    this.smActivity += ((sweeping ? 1 : 0) - this.smActivity) * (1 - Math.exp(-dt * 4));
    if (sweeping && !this.wasSmSweeping) {
      this.spawnLocalRipples();
      this.smRippleTimer = 0.5;
    }
    this.wasSmSweeping = sweeping;
    if (this.smActivity > 0.35) {
      this.smRippleTimer -= dt;
      if (this.smRippleTimer <= 0) {
        this.spawnLocalRipples();
        this.smRippleTimer = 0.5;
      }
    }

    // Roof layer toggle
    if (this.roofInst) this.roofInst.visible = ui.layerVisibility.chassisRoof;

    // Sharp/NVLS boost decay
    for (let i = 0; i < this.deviceRuntimes.length; i++) {
      const rt = this.deviceRuntimes[i];
      if (rt.sharpBoost > 0) rt.sharpBoost = Math.max(0, rt.sharpBoost - dt * 2.0);
      rt.pausedFlag = false;
    }
    for (let i = 0; i < pulses.length; i++) {
      const p = pulses[i];
      if (p.active && p.kind === 'merge' && p.deviceId) {
        const rt = this.deviceRtMap.get(p.deviceId);
        if (rt) rt.sharpBoost = 1;
      }
    }
    // Device-level PFC badge flag from adjacent link metrics
    for (let i = 0; i < this.linkRuntimes.length; i++) {
      const lr = this.linkRuntimes[i];
      const lm = simState.linkMetrics[lr.link.id] ?? DEFAULT_LINK_METRIC;
      if (lm.abPaused) lr.aRt.pausedFlag = true;
      if (lm.baPaused) lr.bRt.pausedFlag = true;
    }

    this.beginPools();
    this.updateDeviceInstances(simState, ui);
    this.prepareFlowColorMaps(simState, ui);
    this.updateFlowTrails(dt, simState, ui);
    this.updateConnectPreviewLine(ui);
    this.updateLinkFlows(simState, ui);
    this.updateCableColors(simState, ui);
    this.updateTokens(simState, ui);
    this.updatePulses(simState, ui, dt);
    this.updateQueuesAndPfc(simState, ui);
    this.updateDeviceIndicators(simState, ui);
    this.updateExplodeAssembly(dt, ui);
    this.updateFansAndSmHalos(simState, ui, dt);
    this.updateHighlightOrbs(simState, ui);
    this.endPools();

    this.updateLabels(simState, ui);
    this.updateHover(simState, ui);

    this.renderer.render(this.scene, this.camera);
    if (!this.readyFlagSet) {
      this.readyFlagSet = true;
      (window as WindowWithProbe).__GAME_READY__ = true;
    }

    this.fpsAccum += Math.min(rawDt, 0.5);
    this.fpsFrames++;
    if (this.fpsAccum >= 1.0) {
      this.fps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }
  }

  private beginPools(): void {
    this.ringFxPool.begin();
    this.burstPool.begin();
    this.selectRingPool.begin();
    this.hoverPool.begin();
    this.torusPool.begin();
    this.beaconPool.begin();
    this.queuePool.begin();
    this.pfcRingPool.begin();
    this.pfcDotPool.begin();
    this.downXPool.begin();
    this.hlOrbPool.begin();
    this.fanPool.begin();
    this.dataTokens.begin();
    this.fbTokens.begin();
    this.ctrlTokens.begin();
  }

  private endPools(): void {
    this.ringFxPool.end();
    this.burstPool.end();
    this.selectRingPool.end();
    this.hoverPool.end();
    this.torusPool.end();
    this.beaconPool.end();
    this.queuePool.end();
    this.pfcRingPool.end();
    this.pfcDotPool.end();
    this.downXPool.end();
    this.hlOrbPool.end();
    this.fanPool.end();
    this.dataTokens.end();
    this.fbTokens.end();
    this.ctrlTokens.end();
  }

  /* ===================== Devices ===================== */

  private isDeviceShown(rt: DeviceRuntime, ui: SceneUiState): boolean {
    return !rt.isInternal || ui.layerVisibility.internals;
  }

  private updateDeviceInstances(simState: SimRenderState, ui: SceneUiState): void {
    const internalsOn = ui.layerVisibility.internals;
    const nvlsPolicyOn = !!(this.topology && (this.topology.policy.nvls || this.topology.policy.sharp));

    for (const batch of this.batches.values()) {
      let w = 0;
      const rts = batch.runtimes;
      for (let i = 0; i < rts.length; i++) {
        const rt = rts[i];
        if (rt.isInternal && !internalsOn) continue;
        const d = rt.device;
        if (this.explodeVisibleDeviceId === d.id) continue;
        const m = simState.deviceMetrics[d.id] ?? DEFAULT_DEV_METRIC;
        const bob = d.kind === 'sm' ? Math.sin(this.visualTime * 1.7) * 0.14 : 0;

        _v1.set(rt.pos.x, rt.pos.y + bob, rt.pos.z);
        _v3.set(1, 1, 1);
        _mat.compose(_v1, _quat.identity(), _v3);

        // Solid & glow per-instance multipliers
        let sr = 1, sg = 1, sb = 1;
        let gm = 1;
        const nonFocusDim = ui.focusHostId !== null && d.hostId !== ui.focusHostId;
        if (nonFocusDim) {
          sr = 0.25; sg = 0.29; sb = 0.35;
          gm = 0.3;
        } else if (ui.focusHostId !== null && d.hostId === ui.focusHostId) {
          sr = 1.08; sg = 1.08; sb = 1.1;
          gm = 1.12;
        }
        if (!d.enabled) {
          sr *= 0.62; sg *= 0.62; sb *= 0.62;
          gm *= 0.45;
        }
        // Selected hardware brightens its own body; hover gently lifts its body brightness (no floor circles)
        if (d.id === ui.selectedDeviceId && d.id !== this.explodeVisibleDeviceId) {
          sr *= 1.24; sg *= 1.3; sb *= 1.32;
        } else if (d.id === this.hoverDeviceId && d.id !== ui.selectedDeviceId) {
          sr *= 1.25; sg *= 1.25; sb *= 1.25;
        }

        _col.setRGB(sr, sg, sb);

        // Glow animations
        _col2.setRGB(gm, gm, gm);
        if (d.kind === 'sm') {
          const pulse = 1 + this.smActivity * 0.55 + 0.12 * Math.sin(this.visualTime * 6);
          _col2.multiplyScalar(pulse);
        }
        if (d.kind === 'nvSwitch' && (d.sharpCapable || rt.variantKey.includes('sharp') || rt.isExternalSwitch)) {
          const activeSharp = rt.sharpBoost > 0.05 || (nvlsPolicyOn && m.utilization > 0.06);
          if (activeSharp && gm >= 0.9) {
            _col2.multiplyScalar(1.2 + 0.5 * (0.5 + 0.5 * Math.sin(this.visualTime * 7.5)));
          }
        }
        if (rt.isExternalSwitch && (ui.selectedDeviceId === d.id || m.lftReady)) {
          const blink = Math.sin(this.visualTime * 14) > 0 ? 1.55 : 0.65;
          _col2.multiplyScalar(blink * (nonFocusDim ? 1 / 0.3 : 1));
          if (_col2.r > 1.6) _col2.r = 1.6;
          if (_col2.g > 1.6) _col2.g = 1.6;
          if (_col2.b > 1.6) _col2.b = 1.6;
        }
        if (this.highlightDevSet.has(d.id)) {
          const hc = cachedColor(simState.highlightColor || SEM.cyan);
          _col.lerp(hc, 0.2);
          _col2.lerp(hc, 0.35);
        }
        if (m.hasError && gm > 0.5) {
          _col2.setRGB(1.0, 0.45, 0.35);
        }

        const parts = batch.parts;
        for (let p = 0; p < parts.length; p++) {
          const part = parts[p];
          part.mesh.setMatrixAt(w, _mat);
          part.mesh.setColorAt(w, part.isGlow ? _col2 : _col);
        }
        w++;
      }

      for (let p = 0; p < batch.parts.length; p++) {
        const mesh = batch.parts[p].mesh;
        mesh.count = w;
        mesh.visible = w > 0;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  private updateBodySelfGlow(ui: SceneUiState): void {
    const id = ui.selectedDeviceId;
    const rt = id ? this.deviceRtMap.get(id) : undefined;
    if (!rt || !this.isDeviceShown(rt, ui) || id === this.explodeVisibleDeviceId) {
      this.bodyGlowGroup.visible = false;
      this.bodyGlowVariantKey = null;
      return;
    }
    if (this.bodyGlowVariantKey !== rt.variantKey) {
      // Rebuild lightweight wrapper meshes sharing cached geometries (never dispose shared geometries)
      this.bodyGlowGroup.clear();
      const vg = this.getVariantGeometry(rt.variantKey);
      const addShell = (geo: THREE.BufferGeometry | null, mat: THREE.Material, sx: number, sy: number, sz: number) => {
        if (!geo) return;
        const m = new THREE.Mesh(geo, mat);
        m.scale.set(sx, sy, sz);
        m.renderOrder = 8;
        this.bodyGlowGroup.add(m);
      };
      for (const geo of [vg.metal, vg.matte]) {
        addShell(geo, this.bodyGlowInnerMat, 1.012, 1.02, 1.012);
        addShell(geo, this.bodyGlowOuterMat, 1.045, 1.09, 1.045);
      }
      this.bodyGlowVariantKey = rt.variantKey;
    }
    const bob = rt.device.kind === 'sm' ? Math.sin(this.visualTime * 1.7) * 0.14 : 0;
    this.bodyGlowGroup.position.set(rt.pos.x, rt.pos.y + bob, rt.pos.z);
    const breath = 0.88 + 0.12 * Math.sin(this.visualTime * 3.6);
    this.bodyGlowOuterMat.opacity = 0.32 * breath;
    this.bodyGlowInnerMat.opacity = 0.16 * breath;
    this.bodyGlowGroup.visible = true;
  }

  private updateDeviceIndicators(simState: SimRenderState, ui: SceneUiState): void {
    _quat.identity();

    // Highlighted devices from engine (collective paths, SM targets, etc.)
    const hlCol = cachedColor(simState.highlightColor || SEM.cyan);
    if (this.highlightDevSet.size > 0) {
      for (const id of this.highlightDevSet) {
        const rt = this.deviceRtMap.get(id);
        if (!rt || !this.isDeviceShown(rt, ui)) continue;
        const r = Math.max(rt.footprint.x, rt.footprint.z) * 0.82;
        _col.copy(hlCol).multiplyScalar(0.85);
        this.selectRingPool.pushSimple(rt.pos.x, 0.13, rt.pos.z, r, _quat, _col);
      }
    }

    // Coach quest beacons: floating gold diamonds above target devices in lesson mode (zero ground circles)
    if (ui.coachFocusDeviceIds && ui.coachFocusDeviceIds.length > 0) {
      _quat.setFromAxisAngle(this.flowArrowTan.set(0, 1, 0), this.visualTime * 2.2);
      for (let bi = 0; bi < ui.coachFocusDeviceIds.length; bi++) {
        const rt = this.deviceRtMap.get(ui.coachFocusDeviceIds[bi]);
        if (!rt || !this.isDeviceShown(rt, ui)) continue;
        const bob = Math.sin(this.visualTime * 4 + bi * 0.8) * 0.2;
        const camDist = this.camera.position.distanceTo(rt.pos);
        const bScale = Math.max(1.05, Math.min(2.4, camDist * 0.05));
        _col.set('#ffd54a');
        this.beaconPool.pushSimple(rt.pos.x, rt.pos.y + rt.labelY + 1.05 + bob * bScale * 0.4, rt.pos.z, bScale, _quat, _col);
      }
    }
    _quat.identity();

    // Selected & hover feedback is rendered directly on the hardware body itself (no ground rings/circles)
    this.updateBodySelfGlow(ui);

    // Pending connect source: amber rotating double rings
    if (ui.pendingConnectSourceId) {
      const rt = this.deviceRtMap.get(ui.pendingConnectSourceId);
      if (rt && this.isDeviceShown(rt, ui)) {
        const baseR = Math.max(rt.footprint.x, rt.footprint.z) * 0.64;
        _quat.setFromEuler(_euler.set(this.visualTime * 1.7, this.visualTime * 2.4, 0.5));
        this.torusPool.pushSimple(rt.pos.x, rt.pos.y + 0.25, rt.pos.z, baseR, _quat, cachedColor(SEM.sm));
        _quat2.setFromEuler(_euler.set(-this.visualTime * 2.2, this.visualTime * 1.3, -0.4));
        this.torusPool.pushSimple(rt.pos.x, rt.pos.y + 0.25, rt.pos.z, baseR * 1.24, _quat2, cachedColor('#fcd34d'));
      }
    }

    // Error / disabled warning beacons (focus pass first so important errors always fit cap)
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < this.deviceRuntimes.length; i++) {
        const rt = this.deviceRuntimes[i];
        const isPri = ui.selectedDeviceId === rt.device.id || (ui.focusHostId !== null && rt.device.hostId === ui.focusHostId);
        if ((pass === 0) !== isPri) continue;
        const d = rt.device;
        const m = simState.deviceMetrics[d.id] ?? DEFAULT_DEV_METRIC;
        if (!m.hasError && d.enabled) continue;
        if (!this.isDeviceShown(rt, ui) && !isPri) continue;

        const flash = 0.5 + 0.5 * Math.sin(this.visualTime * 8 + i);
        _quat.setFromAxisAngle(_up, this.visualTime * 2.8 + i);
        _col.setRGB(1.0, 0.1 + 0.14 * flash, 0.16);
        const by = rt.pos.y + rt.labelY * 0.68 + 0.1 * Math.sin(this.visualTime * 5 + i);
        this.beaconPool.pushSimple(rt.pos.x, by, rt.pos.z, 0.75 + 0.18 * flash, _quat, _col);

        // Red warning ground ring
        _quat.identity();
        const r = Math.max(rt.footprint.x, rt.footprint.z) * 0.78;
        _col.setRGB(1.0, 0.12, 0.2).multiplyScalar(0.45 + 0.45 * flash);
        this.selectRingPool.pushSimple(rt.pos.x, 0.11, rt.pos.z, r, _quat, _col);
      }
    }
  }

  /* ===================== Links: flow ribbons & cables ===================== */

  private prepareFlowColorMaps(simState: SimRenderState, ui: SceneUiState): void {
    this.flowDirAB.clear();
    this.flowDirBA.clear();
    this.soloFlowLinks.clear();
    this.soloFlowHex = null;
    this.flowColTmpMap.clear();

    const fvs = simState.flowVisuals || [];
    for (const fv of fvs) {
      this.flowColTmpMap.set(fv.id, cachedColor(fv.color));
      if (ui.soloFlowId && fv.id === ui.soloFlowId) {
        this.soloFlowHex = fv.color;
        for (const lid of fv.pathLinkIds) this.soloFlowLinks.add(lid);
      }
      const links = fv.pathLinkIds;
      for (let i = 0; i < links.length; i++) {
        const lid = links[i];
        const lr = this.linkRtMap.get(lid);
        if (!lr) continue;
        const la = lr.link.a, lb = lr.link.b;
        let ab = true, ba = true;
        if (links.length > 1) {
          const otherLid = i + 1 < links.length ? links[i + 1] : links[i - 1];
          const otherLr = this.linkRtMap.get(otherLid);
          if (otherLr) {
            const oa = otherLr.link.a, ob = otherLr.link.b;
            const shared = la === oa || la === ob ? la : (lb === oa || lb === ob ? lb : null);
            if (shared) {
              if (i + 1 < links.length) {
                // Shared node is DOWNSTREAM (after this link): traversing toward `b` means AB
                ab = shared === lb; ba = shared === la;
              } else {
                // Shared node is UPSTREAM (before last link): traversing from `a` means AB
                ab = shared === la; ba = shared === lb;
              }
            }
          }
        }
        if (ab && !this.flowDirAB.has(lid)) this.flowDirAB.set(lid, fv.color);
        if (ba && !this.flowDirBA.has(lid)) this.flowDirBA.set(lid, fv.color);
      }
    }
  }

  private flowLaneShiftFor(flowId: string): number {
    if (!flowId) return 0;
    const cached = this.flowLaneShiftMap.get(flowId);
    if (cached !== undefined) return cached;
    let h = 0;
    for (let i = 0; i < flowId.length; i++) h = (h * 31 + flowId.charCodeAt(i)) | 0;
    const shift = ((Math.abs(h) % 5) - 2) * 0.13;
    if (this.flowLaneShiftMap.size > 2048) this.flowLaneShiftMap.clear();
    this.flowLaneShiftMap.set(flowId, shift);
    return shift;
  }

  /* ===================== Continuous per-flow trails ===================== */

  private resetFlowTrailsVisual(): void {
    this.activeTrailsByFlowId.clear();
    for (const s of this.flowTrailPool) {
      s.mesh.visible = false;
      s.pickMesh.visible = false;
      s.curve = null;
      s.flowId = '';
      s.linkSeq = null;
      s.segMap.clear();
      s.segs = [];
      s.segFactor.clear();
      s.segKind.clear();
      s.segHold.clear();
      s.segAlert.clear();
      s.segPausedPrio.clear();
      s.speedFactor = 1;
      s.alertAmt = 0;
      s.blockKind = 'none';
      s.pausedPriority = undefined;
      s.trackU = (s.trackU) % 1;
      s.lineColorDirty = true;
      if (s.ownedGeo) { s.ownedGeo.dispose(); s.ownedGeo = null; }
      if (s.pickGeo) { s.pickGeo.dispose(); s.pickGeo = null; }
      s.mesh.geometry = this.emptyTrailGeo;
      s.pickMesh.geometry = this.emptyTrailGeo;
    }
    this.flowDotFlowIds.length = 0;
    this.heroTelemetry = null;
    if (this.flowDotMesh) { this.flowDotMesh.count = 0; this.flowDotMesh.visible = false; }
    if (this.flowArrowPool) { this.flowArrowPool.begin(); this.flowArrowPool.end(); }
    if (this.flowEndPool) { this.flowEndPool.begin(); this.flowEndPool.end(); }
    if (this.flowGatePool) { this.flowGatePool.begin(); this.flowGatePool.end(); }
    if (this.flowRiserPool) { this.flowRiserPool.begin(); this.flowRiserPool.end(); }
  }

  private rebuildFlowTrailSlot(
    s: (typeof this.flowTrailPool)[number],
    fv: NonNullable<SimRenderState['flowVisuals']>[number],
    slotIdx: number,
    visCount: number,
    solo: boolean,
  ): void {
    const srcRt = this.deviceRtMap.get(fv.srcId);
    const dstRt = this.deviceRtMap.get(fv.dstId);
    if (!srcRt || !dstRt) { s.mesh.visible = false; s.curve = null; return; }

    const anyExternal = fv.pathLinkIds.some((lid) => {
      const lr = this.linkRtMap.get(lid);
      return lr ? (lr.link.medium !== 'pcie' && lr.link.medium !== 'nvlink' && lr.link.medium !== 'smp') : false;
    });
    const lineRadius = solo ? (anyExternal ? 0.095 : 0.075) : (anyExternal ? 0.055 : 0.042);
    s.channelRadius = lineRadius;
    s.lineRadius = lineRadius;
    s.dotRadius = lineRadius * (solo ? 1.75 : 1.95);

    // Ordered node sequence along the flow route
    const hopLrs: { lr: LinkRuntime; ab: boolean; linkId: string }[] = [];
    const nodeRts: DeviceRuntime[] = [srcRt];
    let prevNodeId = fv.srcId;
    for (const lid of fv.pathLinkIds) {
      const lr = this.linkRtMap.get(lid);
      if (!lr) continue;
      let ab: boolean;
      if (lr.link.a === prevNodeId) ab = true;
      else if (lr.link.b === prevNodeId) ab = false;
      else ab = true;
      const nextId = ab ? lr.link.b : lr.link.a;
      const nRt = this.deviceRtMap.get(nextId);
      if (!nRt) continue;
      hopLrs.push({ lr, ab, linkId: lid });
      nodeRts.push(nRt);
      prevNodeId = nextId;
    }

    // True physical top of each device (lid/heatsink/fan rotor — NOT floating HTML label height)
    const deviceTopY = (rt: DeviceRuntime): number => {
      let fanTop = 0;
      for (const a of rt.fanAnchors) fanTop = Math.max(fanTop, a.y + 0.22);
      const bodyTop = rt.isExternalSwitch ? 0.58 : (rt.device.kind === 'nic' || rt.device.kind === 'cpu' ? 0.48 : 0.36);
      return rt.pos.y + Math.max(bodyTop, fanTop);
    };
    const nodeTouchesExt: boolean[] = nodeRts.map(() => false);
    for (let k = 0; k < hopLrs.length && k < nodeRts.length - 1; k++) {
      const med = hopLrs[k].lr.link.medium;
      if (med !== 'pcie' && med !== 'nvlink' && med !== 'smp') {
        nodeTouchesExt[k] = true;
        nodeTouchesExt[k + 1] = true;
      }
    }

    // Pure interior hops skim low above their own fans/heatsinks; nodes that exit a chassis and external switches
    // rise above server top frame rails (~2.48) and switch fan rotors so the pipe never enters an enclosure.
    const safeNodeY = (rt: DeviceRuntime, k: number): number => {
      const top = deviceTopY(rt);
      if (rt.isExternalSwitch || rt.device.kind === 'sm') return top + lineRadius + 0.26;
      if (nodeTouchesExt[k]) return Math.max(top + lineRadius + 0.25, 2.85);
      return top + lineRadius + 0.24;
    };

    // Parallel flow lines use a CONSTANT world-space offset per slot (never rotated by local tangent):
    // tight side-by-side bundles above shared switches, never merging into one line.
    const isExtFlow = anyExternal;
    const offX = solo ? 0 : (slotIdx - (visCount - 1) / 2) * (isExtFlow ? 0.55 : 0.32);
    const offZ = solo ? 0 : (slotIdx - (visCount - 1) / 2) * (isExtFlow ? 0.24 : 0.12);
    const offY = solo ? 0 : slotIdx * 0.16;
    const nodePts: THREE.Vector3[] = nodeRts.map((rt, k) => new THREE.Vector3(
      rt.pos.x + offX,
      safeNodeY(rt, k) + offY,
      rt.pos.z + offZ,
    ));

    const pts: THREE.Vector3[] = [];
    const nodePtIdx: number[] = [];
    const segEntries: { linkId: string; startIdx: number; endIdx: number; ab: boolean; fromLabel: string; toLabel: string }[] = [];
    const SAMPLES_PER_HOP = 8;

    if (nodePts.length >= 2) {
      pts.push(nodePts[0].clone());
      nodePtIdx.push(0);
      for (let k = 0; k < hopLrs.length && k < nodePts.length - 1; k++) {
        const A = nodePts[k], B = nodePts[k + 1];
        const med = hopLrs[k].lr.link.medium;
        const isInternalSeg = med === 'pcie' || med === 'nvlink' || med === 'smp';
        const hd = Math.hypot(B.x - A.x, B.z - A.z);
        const arch = isInternalSeg ? Math.min(0.25, hd * 0.05) : Math.min(1.2, hd * 0.07);
        // Quadratic bezier with elevated control point: convex combination guarantees y >= min(A.y, B.y) everywhere
        const ctrlX = (A.x + B.x) * 0.5, ctrlY = Math.max(A.y, B.y) + arch * 2, ctrlZ = (A.z + B.z) * 0.5;
        const startIdx = pts.length - 1;
        for (let j = 1; j <= SAMPLES_PER_HOP; j++) {
          const t = j / SAMPLES_PER_HOP;
          const it = 1 - t;
          pts.push(new THREE.Vector3(
            it * it * A.x + 2 * it * t * ctrlX + t * t * B.x,
            it * it * A.y + 2 * it * t * ctrlY + t * t * B.y,
            it * it * A.z + 2 * it * t * ctrlZ + t * t * B.z,
          ));
        }
        const endIdx = pts.length - 1;
        nodePtIdx.push(endIdx);
        segEntries.push({ linkId: hopLrs[k].linkId, startIdx, endIdx, ab: hopLrs[k].ab, fromLabel: nodeRts[k].device.label, toLabel: nodeRts[k + 1].device.label });
      }
    }

    if (pts.length < 2) {
      pts.length = 0;
      nodePtIdx.length = 0;
      const a = new THREE.Vector3(srcRt.pos.x, safeNodeY(srcRt, 0), srcRt.pos.z);
      const b = new THREE.Vector3(dstRt.pos.x, safeNodeY(dstRt, 1), dstRt.pos.z);
      pts.push(a, a.clone().lerp(b, 0.5).add(new THREE.Vector3(0, 1.2, 0)), b);
      nodePtIdx.push(0, 2);
      segEntries.length = 0;
    }

    const denom = Math.max(1, pts.length - 1);
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
    const divisions = Math.max(120, pts.length * 6);
    const lengths = curve.getLengths(divisions);
    const totalLen = Math.max(1e-4, lengths[divisions]);
    const arcFractionAt = (paramIdx: number) => {
      const uParam = Math.max(0, Math.min(1, paramIdx / denom));
      const pos = uParam * divisions;
      const i0 = Math.min(divisions - 1, Math.floor(pos));
      const frac = pos - i0;
      const len = lengths[i0] + (lengths[i0 + 1] - lengths[i0]) * frac;
      return Math.max(0, Math.min(1, len / totalLen));
    };

    const segMap = new Map<string, { u0: number; u1: number; ab: boolean }>();
    const segs: { linkId: string; ab: boolean; u0: number; u1: number; fromLabel: string; toLabel: string }[] = [];
    for (const se of segEntries) {
      const u0 = arcFractionAt(se.startIdx);
      const u1 = arcFractionAt(se.endIdx);
      segMap.set(se.linkId, { u0, u1, ab: se.ab });
      segs.push({ linkId: se.linkId, ab: se.ab, u0, u1, fromLabel: se.fromLabel, toLabel: se.toLabel });
    }

    const radialSegs = 8;
    const tubularSegs = Math.min(240, Math.max(48, pts.length * 3));
    const geo = new THREE.TubeGeometry(curve, tubularSegs, lineRadius, radialSegs, false);
    const vCount = geo.attributes.position.count;
    const colArr = new Float32Array(vCount * 3);
    const baseCol = cachedColor(fv.color);
    for (let vi = 0; vi < vCount; vi++) {
      colArr[vi * 3] = baseCol.r;
      colArr[vi * 3 + 1] = baseCol.g;
      colArr[vi * 3 + 2] = baseCol.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));

    // Detached fat invisible pick proxy so a thin line is easy to click into solo
    const pickGeo = new THREE.TubeGeometry(curve, Math.min(120, tubularSegs), solo ? 0.85 : 0.6, 4, false);
    if (s.pickGeo) s.pickGeo.dispose();
    s.pickGeo = pickGeo;
    s.pickMesh.geometry = pickGeo;
    s.pickMesh.userData.flowId = fv.id;

    if (s.ownedGeo) s.ownedGeo.dispose();
    s.ownedGeo = geo;
    s.mesh.geometry = geo;
    s.curve = curve;
    s.segMap = segMap;
    s.segs = segs;
    s.segFactor.clear();
    s.segKind.clear();
    s.segHold.clear();
    s.segAlert.clear();
    s.segPausedPrio.clear();
    s.dotCount = solo ? 16 : 10;
    for (let d = 0; d < 16; d++) {
      s.dotU[d] = (d / s.dotCount + slotIdx * 0.037) % 1;
    }
    s.trackU = s.trackU % 1;
    s.tubularSegs = tubularSegs;
    s.lineColorDirty = true;
    s.speedFactor = 1;
    s.alertAmt = 0;
    s.blockKind = 'none';
    s.pausedPriority = undefined;
    s.flowId = fv.id;
    s.linkSeq = fv.pathLinkIds;
    s.flowCount = visCount;
    s.ox = 0; s.oz = 0;
    s.travelSec = Math.max(3.8, Math.min(8.5, curve.getLength() / 7.5));
    s.cycleT = 0;
  }

  private updateFlowTrails(dtReal: number, simState: SimRenderState, ui: SceneUiState): void {
    const enabled = ui.heatmapMode === 'flow' && ui.layerVisibility.flowRibbons && ui.layerVisibility.links;
    this.flowArrowPool.begin();
    this.flowEndPool.begin();
    this.flowGatePool.begin();
    this.flowRiserPool.begin();
    if (!enabled) {
      this.flowTrailGroup.visible = false;
      this.flowArrowPool.end();
      this.flowEndPool.end();
      this.flowGatePool.end();
      this.flowRiserPool.end();
      this.activeTrailsByFlowId.clear();
      this.lastSoloCameraFlowId = null;
      this.heroTelemetry = null;
      this.flowDotMesh.count = 0;
      this.flowDotMesh.visible = false;
      for (const s of this.flowTrailPool) { s.mesh.visible = false; s.pickMesh.visible = false; }
      return;
    }
    this.flowTrailGroup.visible = true;

    const fvs = simState.flowVisuals || [];
    // Prioritize user-initiated P2P / verbs / collective flows over auto background & incast floods; cap 6 flow lines
    const prio = (k: string) => (k === 'p2p' || k === 'verbs' ? 0 : k === 'collective' ? 1 : k === 'background' ? 3 : 2);
    const ordered = fvs
      .map((f, idx) => ({ f, idx }))
      .sort((a, b) => (prio(a.f.kind) - prio(b.f.kind)) || (a.idx - b.idx))
      .map((x) => x.f);
    const list = ui.soloFlowId ? fvs.filter((f) => f.id === ui.soloFlowId).slice(0, 1) : ordered.slice(0, 6);
    const visCount = list.length;
    this.activeTrailsByFlowId.clear();
    this.heroTelemetry = null;
    const scaleTime = Math.max(0, Number.isFinite(ui.particleFlowScale) ? ui.particleFlowScale : 1);
    const defaultPfcPrio = this.topology?.policy.pfcPriority ?? 3;
    const pfcEnabled = this.topology?.policy.pfcEnabled ?? true;
    const dtFlow = dtReal * scaleTime;

    let dotIdx = 0;
    const dotCap = this.flowDotMesh.instanceMatrix.count;
    const _identQ = this.flowArrowQuat.identity();

    for (let i = 0; i < this.flowTrailPool.length; i++) {
      const s = this.flowTrailPool[i];
      const fv = list[i];
      if (!fv) {
        s.mesh.visible = false;
        s.pickMesh.visible = false;
        s.mesh.userData.flowId = undefined;
        s.pickMesh.userData.flowId = undefined;
        continue;
      }
      const needBuild = s.flowId !== fv.id || s.linkSeq !== fv.pathLinkIds || s.flowCount !== visCount || !s.curve || s.mesh.userData.lastSolo !== Boolean(ui.soloFlowId);
      if (needBuild) {
        this.rebuildFlowTrailSlot(s, fv, i, visCount, Boolean(ui.soloFlowId));
        s.mesh.userData.lastSolo = Boolean(ui.soloFlowId);
      }
      if (!s.curve) { s.mesh.visible = false; s.pickMesh.visible = false; continue; }

      s.mat.color.set(0xffffff); // vertexColors carry exact flow color (+ local congestion hotspot tint)
      s.mesh.visible = true;
      s.pickMesh.visible = true;
      s.mesh.userData.flowId = fv.id;
      s.pickMesh.userData.flowId = fv.id;
      this.activeTrailsByFlowId.set(fv.id, s);

      // 1) Compute per-segment speed multiplier & alert level ONCE per frame from real link metrics
      for (const sg of s.segs) {
        const lr = this.linkRtMap.get(sg.linkId);
        const pace = computeSegmentPace({
          medium: lr?.link.medium ?? 'ib',
          status: lr?.link.status ?? 'up',
          metric: simState.linkMetrics[sg.linkId],
          isAB: sg.ab,
          flowPriority: fv.priority ?? defaultPfcPrio,
          pfcEnabled,
          visualTimeSec: this.visualTime,
        });
        let targetF = pace.factor;
        let kind: HeroBlockKind = pace.kind;
        const prioVal = pace.pausedPriority ?? (fv.priority ?? defaultPfcPrio);

        let hold = s.segHold.get(sg.linkId) ?? 0;
        if (kind === 'pfc') hold = 0.85;
        else if (hold > 0) hold = Math.max(0, hold - dtReal);
        s.segHold.set(sg.linkId, hold);
        if (hold > 0 && kind !== 'down') { targetF = 0; kind = 'pfc'; }

        const prevF = s.segFactor.get(sg.linkId) ?? targetF;
        const braking = targetF < prevF;
        let f = prevF + (targetF - prevF) * (1 - Math.exp(-dtReal * (braking ? 18 : 5)));
        if (targetF === 0 && f < 0.012) f = 0;
        s.segFactor.set(sg.linkId, f);
        s.segKind.set(sg.linkId, kind);
        s.segPausedPrio.set(sg.linkId, prioVal);

        const targetA = kind === 'none' ? 0 : (kind === 'queue' ? Math.max(0, Math.min(1, (0.65 - f) * 2.5)) : 1);
        const prevA = s.segAlert.get(sg.linkId) ?? 0;
        let a = prevA + (targetA - prevA) * (1 - Math.exp(-dtReal * 9));
        if (a < 0.005) a = 0;
        s.segAlert.set(sg.linkId, a);
      }

      const findSegIdx = (u: number): number => {
        let idx = s.segs.findIndex((sg) => u >= sg.u0 - 1e-4 && u <= sg.u1 + 1e-4);
        if (idx < 0 && s.segs.length > 0) {
          let bestD = Infinity;
          for (let k = 0; k < s.segs.length; k++) {
            const d = Math.abs(u - (s.segs[k].u0 + s.segs[k].u1) * 0.5);
            if (d < bestD) { bestD = d; idx = k; }
          }
        }
        return idx;
      };

      // 2) Advance flowing round dots along the line; each dot moves at its current segment's real pace factor
      this.flowDotBaseCol.set(fv.color).lerp(_white, 0.42);
      const dotR = s.dotRadius;
      const baseDu = dtFlow / Math.max(0.5, s.travelSec);
      for (let d = 0; d < s.dotCount && dotIdx < dotCap; d++) {
        const segIdxD = findSegIdx(s.dotU[d]);
        const segD = segIdxD >= 0 ? s.segs[segIdxD] : null;
        const fD = segD ? (s.segFactor.get(segD.linkId) ?? 1) : 1;
        let un = s.dotU[d] + baseDu * fD;
        un = un % 1; // continuous stream: dots arriving at destination relaunch from source
        s.dotU[d] = un;

        s.curve.getPointAt(un, this.flowDotPos);
        const kindD: HeroBlockKind = segD ? (s.segKind.get(segD.linkId) ?? 'none') : 'none';
        const aD = segD ? (s.segAlert.get(segD.linkId) ?? 0) : 0;
        const sc = dotR * (1 + 0.15 * aD);
        this.flowDotScale.set(sc, sc, sc);
        this.flowDotMat4.compose(this.flowDotPos, _identQ, this.flowDotScale);
        this.flowDotMesh.setMatrixAt(dotIdx, this.flowDotMat4);

        if (kindD === 'pfc') this.flowDotTmpCol.copy(C_PFC);
        else if (kindD === 'down') this.flowDotTmpCol.copy(C_DROP);
        else if (kindD === 'credit') this.flowDotTmpCol.copy(C_AMBER);
        else if (kindD === 'queue') this.flowDotTmpCol.copy(this.flowDotBaseCol).lerp(C_AMBER, Math.min(1, aD * 0.85));
        else this.flowDotTmpCol.copy(this.flowDotBaseCol);
        this.flowDotMesh.setColorAt(dotIdx, this.flowDotTmpCol);
        this.flowDotFlowIds[dotIdx] = fv.id;
        dotIdx++;
      }

      // 3) Tracked reference point for follow camera & hero telemetry (also uses segment pace so UI follows real congestion)
      const trackSegIdx = findSegIdx(s.trackU);
      const segT = trackSegIdx >= 0 ? s.segs[trackSegIdx] : null;
      const fT = segT ? (s.segFactor.get(segT.linkId) ?? 1) : 1;
      s.trackU = (s.trackU + baseDu * fT) % 1;
      s.particleU = s.trackU;
      s.curve.getPointAt(s.trackU, s.particlePos);
      s.speedFactor = segT ? (s.segFactor.get(segT.linkId) ?? 1) : 1;
      s.blockKind = segT ? (s.segKind.get(segT.linkId) ?? 'none') : 'none';
      s.alertAmt = segT ? (s.segAlert.get(segT.linkId) ?? 0) : 0;
      s.pausedPriority = segT ? s.segPausedPrio.get(segT.linkId) : undefined;

      if (i === 0) {
        this.heroTelemetry = {
          flowId: fv.id,
          progress: s.trackU,
          arriving: false, // continuous round-dot stream wraps seamlessly at destination
          hopIndex: Math.max(0, trackSegIdx),
          hopCount: s.segs.length,
          fromLabel: segT ? segT.fromLabel : fv.srcLabel,
          toLabel: segT ? segT.toLabel : fv.dstLabel,
          linkId: segT ? segT.linkId : null,
          speedFactor: s.speedFactor,
          blockKind: s.blockKind,
          pausedPriority: s.pausedPriority,
        };
      }

      // 4) Local congestion tint along the line's vertex colors (zero extra meshes/shaders); only touches buffer when needed
      let maxA = 0;
      for (const sg of s.segs) maxA = Math.max(maxA, s.segAlert.get(sg.linkId) ?? 0);
      if (maxA > 0 || s.lineColorDirty) {
        const colorAttr = s.ownedGeo?.getAttribute('color') as THREE.BufferAttribute | undefined;
        if (colorAttr) {
          const arr = colorAttr.array as Float32Array;
          const ringVerts = 9; // radialSegs(8) + 1
          const baseC = new THREE.Color(fv.color);
          for (let vi = 0; vi < colorAttr.count; vi++) {
            const u = Math.floor(vi / ringVerts) / Math.max(1, s.tubularSegs);
            const si = s.segs.findIndex((sg) => u >= sg.u0 - 1e-4 && u <= sg.u1 + 1e-4);
            let w = 0;
            if (si >= 0) {
              const sg = s.segs[si];
              const aS = s.segAlert.get(sg.linkId) ?? 0;
              if (aS > 0) {
                const tRel = Math.max(0, Math.min(1, (u - sg.u0) / Math.max(1e-4, sg.u1 - sg.u0)));
                w = aS * (0.45 + 0.55 * Math.sin(Math.PI * tRel));
                const kS = s.segKind.get(sg.linkId) ?? 'none';
                this.lineAlertWarnCol.copy(kS === 'pfc' ? C_PFC : kS === 'down' ? C_DROP : C_AMBER);
              }
            }
            this.flowDotTmpCol.copy(baseC);
            if (w > 0.001) this.flowDotTmpCol.lerp(this.lineAlertWarnCol, Math.min(1, w));
            arr[vi * 3] = this.flowDotTmpCol.r;
            arr[vi * 3 + 1] = this.flowDotTmpCol.g;
            arr[vi * 3 + 2] = this.flowDotTmpCol.b;
          }
          colorAttr.needsUpdate = true;
        }
        s.lineColorDirty = maxA > 0;
      }

      // 5) Subtle endpoint anchor dots only (no gate rings / risers / chevrons — clean line + flowing dots)
      const endScale = (s.dotRadius * 1.15) / 0.14; // endGeo base radius is 0.14
      s.curve.getPointAt(0, this.flowArrowPos);
      this.flowArrowCol.set(fv.color).lerp(_white, 0.15);
      this.flowEndPool.pushSimple(this.flowArrowPos.x, this.flowArrowPos.y, this.flowArrowPos.z, endScale, _identQ, this.flowArrowCol);
      s.curve.getPointAt(1, this.flowArrowPos);
      this.flowEndPool.pushSimple(this.flowArrowPos.x, this.flowArrowPos.y, this.flowArrowPos.z, endScale, _identQ, this.flowArrowCol);
    }

    this.flowDotMesh.count = dotIdx;
    this.flowDotMesh.visible = dotIdx > 0;
    this.flowDotMesh.instanceMatrix.needsUpdate = true;
    if (this.flowDotMesh.instanceColor) this.flowDotMesh.instanceColor.needsUpdate = true;

    // Follow-particle camera mode takes precedence over static solo framing
    if (ui.followSoloParticle && ui.soloFlowId) {
      const fs = this.flowTrailPool.find((sl) => sl.mesh.visible && sl.flowId === ui.soloFlowId && sl.curve);
      if (fs && fs.curve) {
        this.flightActive = false;
        const p = fs.particlePos;
        this.followCamPos.set(p.x + 7.5, p.y + 6.5, p.z + 9.5);
        fs.curve.getTangentAt(fs.particleU, this.flowArrowTan);
        this.followLookTarget.copy(p).addScaledVector(this.flowArrowTan, 1.8);
        this.camera.position.lerp(this.followCamPos, 1 - Math.exp(-dtReal * 4.5));
        this.controls.target.lerp(this.followLookTarget, 1 - Math.exp(-dtReal * 8));
        this.controls.update();
        this.lastSoloCameraFlowId = ui.soloFlowId;
      }
    } else if (ui.soloFlowId && this.lastSoloCameraFlowId !== ui.soloFlowId) {
      // Static solo framing (only once per solo flow, user manual orbit never overridden afterwards)
      const soloSlot = this.flowTrailPool.find((sl) => sl.mesh.visible && sl.flowId === ui.soloFlowId && sl.curve);
      if (soloSlot && soloSlot.ownedGeo) {
        soloSlot.ownedGeo.computeBoundingBox();
        const b = soloSlot.ownedGeo.boundingBox!;
        const cx = (b.min.x + b.max.x) / 2, cy = (b.min.y + b.max.y) / 2, cz = (b.min.z + b.max.z) / 2;
        const span = Math.max(b.max.x - b.min.x, b.max.z - b.min.z, b.max.y - b.min.y);
        const target = new THREE.Vector3(cx, cy, cz);
        const dir = new THREE.Vector3(0.6, 0.68, 0.92).normalize();
        const dist = Math.max(40, span * 1.65);
        this.startFlight(target.clone().addScaledVector(dir, dist), target, false);
        this.lastSoloCameraFlowId = ui.soloFlowId;
      }
    } else if (!ui.soloFlowId) {
      this.lastSoloCameraFlowId = null;
    }

    this.flowArrowPool.end();
    this.flowEndPool.end();
    this.flowGatePool.end();
    this.flowRiserPool.end();
  }

  getHeroParticleTelemetry(): HeroParticleTelemetry | null {
    return this.heroTelemetry;
  }

  private updateConnectPreviewLine(ui: SceneUiState): void {
    if (!this.connectPreviewLine) return;
    const srcId = ui.pendingConnectSourceId;
    if (!srcId || ui.interactionMode !== 'connect' || this.dragDeviceId !== null) {
      this.connectPreviewLine.visible = false;
      return;
    }
    const srcRt = this.deviceRtMap.get(srcId);
    if (!srcRt) { this.connectPreviewLine.visible = false; return; }
    const y0 = srcRt.pos.y + Math.max(0.9, srcRt.labelY * 0.55);
    let ex = srcRt.pos.x, ey = y0, ez = srcRt.pos.z;
    let overTarget = false;
    const hovRt = this.hoverDeviceId && this.hoverDeviceId !== srcId ? this.deviceRtMap.get(this.hoverDeviceId) : undefined;
    if (hovRt) {
      ex = hovRt.pos.x; ey = hovRt.pos.y + Math.max(0.9, hovRt.labelY * 0.55); ez = hovRt.pos.z;
      overTarget = true;
    } else {
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      const hitPt = this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y0), _v2);
      if (hitPt && Number.isFinite(hitPt.x) && Number.isFinite(hitPt.z)) { ex = hitPt.x; ey = y0; ez = hitPt.z; }
    }
    const attr = this.connectPreviewGeo.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    arr[0] = srcRt.pos.x; arr[1] = y0; arr[2] = srcRt.pos.z;
    arr[3] = ex; arr[4] = ey; arr[5] = ez;
    attr.needsUpdate = true;
    this.connectPreviewMat.color.set(overTarget ? '#4ade80' : '#38f2d0');
    this.connectPreviewLine.visible = true;
  }

  private computeFlowStyle(
    lr: LinkRuntime,
    lm: LinkMetric,
    isAB: boolean,
    ui: SceneUiState,
    simState: SimRenderState,
    idx: number,
    outCol: THREE.Color,
  ): { speed: number; alpha: number } {
    const link = lr.link;
    const util = isAB ? lm.abUtil : lm.baUtil;
    const qMb = isAB ? lm.abQueueMb : lm.baQueueMb;
    const paused = isAB ? lm.abPaused : lm.baPaused;
    const credits = isAB ? lm.abCreditsPct : lm.baCreditsPct;
    const mode = ui.heatmapMode;
    const baseMed = cachedColor(MEDIUM_FLOW_HEX[link.medium]);

    switch (mode) {
      case 'flow': {
        if (ui.soloFlowId) outCol.copy(cachedColor(this.soloFlowHex || SEM.cyan));
        else {
          const hex = (isAB ? this.flowDirAB.get(link.id) : this.flowDirBA.get(link.id)) || this.flowDirAB.get(link.id) || this.flowDirBA.get(link.id);
          outCol.copy(hex ? cachedColor(hex) : baseMed);
        }
        break;
      }
      case 'none':
        outCol.copy(baseMed);
        break;
      case 'utilization':
        writeUtilColor(util, outCol);
        break;
      case 'queue':
        writeQueueColor(qMb, outCol);
        break;
      case 'pfc':
        if (paused) outCol.copy(C_PFC);
        else outCol.setRGB(0.03, 0.05, 0.09);
        break;
      case 'ecn':
        outCol.copy(baseMed).lerp(C_ECN, Math.min(1, lm.ecnPct / 20));
        break;
      case 'credit':
        if (link.medium === 'ib') writeCreditColor(credits, outCol);
        else outCol.copy(baseMed);
        break;
    }

    const u = Math.max(0, Math.min(1.3, util));
    const idleBreath = 0.85 + 0.15 * Math.sin(this.visualTime * 2.1 + idx * 0.65);
    let alpha = (0.09 + Math.min(1, u) * 0.88) * idleBreath;
    let speed = (0.7 + Math.min(1.25, u) * 8.5) * FLOW_UV_DENSITY;

    if (mode === 'flow') {
      if (ui.soloFlowId) {
        if (this.soloFlowLinks.has(link.id)) {
          outCol.copy(cachedColor(this.soloFlowHex || SEM.cyan));
          if (paused) outCol.lerp(C_PFC, 0.45);
          alpha = 0.95;
          speed = (2.2 + Math.min(1.25, u) * 6) * FLOW_UV_DENSITY;
        } else {
          outCol.copy(baseMed);
          alpha = 0.025;
          speed = 0.2 * FLOW_UV_DENSITY;
        }
      } else {
        const hex = (isAB ? this.flowDirAB.get(link.id) : this.flowDirBA.get(link.id)) || this.flowDirAB.get(link.id) || this.flowDirBA.get(link.id);
        if (hex) {
          outCol.copy(cachedColor(hex));
          if (paused) outCol.lerp(C_PFC, 0.45);
          alpha = 0.8 + Math.min(1, u) * 0.18;
          speed = (1.4 + Math.min(1.25, u) * 7.5) * FLOW_UV_DENSITY;
        } else {
          // Idle links fade into background so active flow paths stand out cleanly
          outCol.copy(baseMed);
          alpha = 0.032 * idleBreath;
          speed = 0.2 * FLOW_UV_DENSITY;
        }
      }
    } else if (mode === 'pfc') {
      if (paused) {
        alpha = 0.96;
        speed *= 0.35;
      } else {
        alpha = 0.04;
        speed *= 0.35;
      }
    } else if (paused) {
      outCol.lerp(C_PFC, 0.75);
      alpha = Math.max(alpha, 0.72);
      speed *= 0.14;
    }

    if (link.status === 'down') {
      speed = 0;
      alpha = 0;
      outCol.copy(C_DROP);
    } else {
      if (link.status === 'flapping') {
        if (Math.sin(this.visualTime * 26 + idx * 2.3) < -0.2) alpha *= 0.12;
      }
      if (link.id === ui.selectedLinkId) {
        outCol.lerp(C_WHITE_CYAN, 0.42);
        alpha = Math.max(alpha, 0.94);
        speed *= 1.3;
      }
      if (this.highlightLinkSet.has(link.id)) {
        outCol.lerp(cachedColor(simState.highlightColor || SEM.cyan), 0.55);
        alpha = Math.max(alpha, 0.85);
      }
    }

    _flowOut.speed = speed;
    _flowOut.alpha = alpha;
    return _flowOut;
  }

  private updateLinkFlows(simState: SimRenderState, ui: SceneUiState): void {
    if (!this.flowMesh) return;
    // Old per-link glow ribbons are only used for link metric heatmap modes; 'flow' uses continuous per-flow trails instead
    this.flowMesh.visible = ui.layerVisibility.links && ui.layerVisibility.flowRibbons && ui.heatmapMode !== 'flow';
    this.flowBundle.uTime.value = this.visualTime;
    this.flowBundle.uFogDensity.value = this.scene.fog ? this.fogExp2.density : 0;
    if (!this.flowMesh.visible || !this.flowColorArr || !this.flowParamArr) return;

    const colArr = this.flowColorArr;
    const parArr = this.flowParamArr;
    let dirtyCol = false;
    let dirtyPar = false;

    for (let idx = 0; idx < this.linkRuntimes.length; idx++) {
      const lr = this.linkRuntimes[idx];
      const lm = simState.linkMetrics[lr.link.id] ?? DEFAULT_LINK_METRIC;
      const camDist = this.camera.position.distanceTo(lr.mid);
      const distAlphaMul = 0.92 + Math.min(0.6, camDist * 0.004);

      for (let dir = 0; dir < 2; dir++) {
        const isAB = dir === 0;
        const st = this.computeFlowStyle(lr, lm, isAB, ui, simState, idx, _col);
        const speed = st.speed;
        const alpha = lr.link.status === 'down' ? 0 : Math.min(1, st.alpha * distAlphaMul);
        const r = _col.r, g = _col.g, b = _col.b;
        const cache = isAB ? lr.flowStateAB : lr.flowStateBA;
        const start = isAB ? lr.flowStartAB : lr.flowStartBA;
        const count = isAB ? lr.flowCountAB : lr.flowCountBA;

        const cChanged =
          Math.abs(cache[0] - r) > 0.006 ||
          Math.abs(cache[1] - g) > 0.006 ||
          Math.abs(cache[2] - b) > 0.006;
        const pChanged =
          Math.abs(cache[3] - speed) > 0.02 ||
          Math.abs(cache[4] - alpha) > 0.006;

        if (cChanged || pChanged) {
          cache[0] = r; cache[1] = g; cache[2] = b; cache[3] = speed; cache[4] = alpha;
          if (cChanged) {
            for (let v = start, end = start + count; v < end; v++) {
              const o = v * 3;
              colArr[o] = r;
              colArr[o + 1] = g;
              colArr[o + 2] = b;
            }
            dirtyCol = true;
          }
          if (pChanged) {
            for (let v = start, end = start + count; v < end; v++) {
              const o = v * 2;
              parArr[o] = speed;
              parArr[o + 1] = alpha;
            }
            dirtyPar = true;
          }
        }
      }
    }

    if (dirtyCol && this.flowColorAttr) this.flowColorAttr.needsUpdate = true;
    if (dirtyPar && this.flowParamAttr) this.flowParamAttr.needsUpdate = true;
  }

  private updateCableColors(simState: SimRenderState, ui: SceneUiState): void {
    if (!this.cableMesh || !this.cableColorArr || !this.cableColorAttr) return;
    this.cableMesh.visible = ui.layerVisibility.links;
    if (!this.cableMesh.visible) return;

    const arr = this.cableColorArr;
    let dirty = false;
    for (let idx = 0; idx < this.linkRuntimes.length; idx++) {
      const lr = this.linkRuntimes[idx];
      const link = lr.link;
      if (ui.heatmapMode === 'flow') {
        // Neutral dark-slate physical cables in flow mode: saturation reserved strictly for data flows
        _col.set('#2d3a4e');
      } else {
        _col.copy(cachedColor(MEDIUM_CABLE_HEX[link.medium]));
      }
      if (link.status === 'down') {
        const blink = 0.5 + 0.5 * Math.sin(this.visualTime * 8 + idx);
        _col.setRGB(0.12 + 0.18 * blink, 0.015, 0.03);
      } else if (link.status === 'flapping') {
        _col.lerp(C_SM, Math.sin(this.visualTime * 16 + idx) > 0 ? 0.65 : 0.05);
      } else if (link.id === ui.selectedLinkId) {
        _col.lerp(C_WHITE_CYAN, 0.3);
      } else if (this.highlightLinkSet.has(link.id)) {
        _col.lerp(cachedColor(simState.highlightColor || SEM.cyan), 0.3);
      }
      if (ui.soloFlowId && link.status === 'up' && !this.soloFlowLinks.has(link.id) && link.id !== ui.selectedLinkId) {
        _col.multiplyScalar(0.4);
      }

      const rq = Math.round(Math.min(1, Math.max(0, _col.r)) * 128);
      const gq = Math.round(Math.min(1, Math.max(0, _col.g)) * 128);
      const bq = Math.round(Math.min(1, Math.max(0, _col.b)) * 128);
      const key = (rq << 14) | (gq << 7) | bq;
      if (key !== lr.cableColorState) {
        lr.cableColorState = key;
        const cr = rq / 128, cg = gq / 128, cb = bq / 128;
        const end = lr.cableStart + lr.cableCount;
        for (let v = lr.cableStart; v < end; v++) {
          const o = v * 3;
          arr[o] = cr;
          arr[o + 1] = cg;
          arr[o + 2] = cb;
        }
        dirty = true;
      }
    }
    if (dirty) this.cableColorAttr.needsUpdate = true;
  }

  /* ===================== Tokens ===================== */

  private computeTokenWorldPos(t: SimRenderState['tokens'][number], outPos: THREE.Vector3, outTan: THREE.Vector3 | null): void {
    const lr = this.linkRtMap.get(t.linkId);
    const p = t.progress < 0 ? 0 : t.progress > 1 ? 1 : t.progress;
    const tokenAb = lr ? (t.toId === lr.link.b || (t.toId !== lr.link.a && t.fromId === lr.link.b)) : true;

    // Continuous trail mode: flow tokens glide right down the center of their flow's colored trail curve
    const trail = t.flowId ? this.activeTrailsByFlowId.get(t.flowId) : undefined;
    if (trail && trail.curve) {
      const seg = trail.segMap.get(t.linkId);
      if (seg) {
        const frac = tokenAb === seg.ab ? p : 1 - p;
        const u = Math.max(0, Math.min(1, seg.u0 + frac * (seg.u1 - seg.u0)));
        trail.curve.getPointAt(u, outPos);
        if (outTan) {
          trail.curve.getTangentAt(u, outTan);
          if (tokenAb !== seg.ab) outTan.negate();
          if (outTan.lengthSq() < 1e-8) outTan.set(0, 0, 1);
          else outTan.normalize();
        }
        return;
      }
    }

    if (lr) {
      if (tokenAb) this.sampleTable(lr.samplesAB, lr.tangAB, p, outPos, outTan);
      else this.sampleTable(lr.samplesBA, lr.tangBA, p, outPos, outTan);
      if (outTan) {
        outPos.x += -outTan.z * t.laneOffset * 0.07;
        outPos.z += outTan.x * t.laneOffset * 0.07;
      }
      outPos.y += 0.08;
      return;
    }
    // Fallback straight hop between endpoint devices (e.g. SM broadcast hops without a linkId)
    const a = this.deviceRtMap.get(t.fromId);
    const b = this.deviceRtMap.get(t.toId);
    const ax = a ? a.pos.x : 0, ay = a ? a.pos.y : 1, az = a ? a.pos.z : 0;
    const bx = b ? b.pos.x : ax, by = b ? b.pos.y : ay, bz = b ? b.pos.z : az;
    const span = Math.hypot(bx - ax, bz - az);
    outPos.set(
      ax + (bx - ax) * p,
      ay + (by - ay) * p + Math.sin(p * Math.PI) * Math.min(4, span * 0.1) + 0.35,
      az + (bz - az) * p,
    );
    if (outTan) {
      outTan.set(bx - ax, by - ay, bz - az);
      if (outTan.lengthSq() < 1e-8) outTan.set(0, 0, 1);
      else outTan.normalize();
    }
  }

  private updateTokens(simState: SimRenderState, ui: SceneUiState): void {
    if (!ui.layerVisibility.packets) return; // pools already begun -> count 0 -> endPools hides them

    const budget = this.quality === 'low' ? 260 : this.quality === 'medium' ? 380 : TOKEN_DATA_CAP;
    const fabric = this.topology?.policy.fabric ?? 'rocev2';
    let used = 0;
    const tokens = simState.tokens;

    for (let i = 0; i < tokens.length; i++) {
      if (used >= budget) break;
      const t = tokens[i];
      if (!t.active) continue;
      // Routine ACK / FCP credit-return packets are hidden by default to avoid green confetti noise
      if (!ui.layerVisibility.feedbackPackets && (t.kind === 'ack' || t.kind === 'fcp')) continue;
      // Solo mode: flow-owned tokens pass; generic FCP/ACK feedback only pass on the solo route's links
      if (ui.soloFlowId && t.flowId !== ui.soloFlowId) {
        const isRouteFeedback = (t.kind === 'ack' || t.kind === 'fcp') && this.soloFlowLinks.has(t.linkId);
        if (!isRouteFeedback) continue;
      }

      this.computeTokenWorldPos(t, _v1, _tan);
      if (_tan.lengthSq() < 1e-8) _tan.set(0, 0, 1);

      const k = t.kind;
      const isData = k === 'data' || k === 'nvlink' || k === 'tlp' || k === 'dma';
      const isFb = k === 'ack' || k === 'cnp' || k === 'fcp' || k === 'becn';
      // In channel mode hero particles inside glass conduits represent flow data — hide scattered link data tokens
      if (ui.heatmapMode === 'flow' && this.flowTrailGroup.visible && isData && t.flowId.startsWith('flow-')) continue;

      let pool: InstPool;
      let groupIdx: number;
      const lrForMed = this.linkRtMap.get(t.linkId);
      const internalMed = lrForMed ? (lrForMed.link.medium === 'pcie' || lrForMed.link.medium === 'nvlink' || lrForMed.link.medium === 'smp') : false;
      const onTrail = Boolean(t.flowId && this.activeTrailsByFlowId.get(t.flowId)?.curve);
      let s = onTrail ? (internalMed ? 0.55 : 0.72) : (internalMed ? 0.95 : 1.1);

      if (isData) {
        pool = this.dataTokens;
        groupIdx = 0;
        const fc = this.flowColTmpMap.get(t.flowId);
        if (fc) _col.copy(fc).lerp(_white, onTrail ? 0.45 : 0.05);
        else if (k === 'nvlink') _col.copy(C_NVLINK);
        else if (k === 'tlp' || k === 'dma') _col.copy(C_PCIE);
        else {
          const lr = this.linkRtMap.get(t.linkId);
          const med: LinkMedium | null = lr ? lr.link.medium : null;
          if (med === 'ib') _col.copy(C_IB);
          else if (med === 'eth') _col.copy(fabric === 'uet' ? C_UEC : C_ETH);
          else if (med === 'nvlink') _col.copy(C_NVLINK);
          else if (med === 'smp') _col.copy(C_SMP);
          else _col.copy(C_PCIE);
        }
        if (t.fecN) _col.lerp(C_AMBER, 0.6);
        if (t.ce) {
          _col.lerp(C_ECN, 0.65); // blend toward ECN warning hue while keeping the flow hue recognizable
          s *= 1.15;
        }
        _quat.setFromUnitVectors(_zAxis, _tan);
      } else if (isFb) {
        pool = this.fbTokens;
        groupIdx = 1;
        s *= internalMed ? 0.8 : 1;
        if (k === 'cnp') {
          _col.copy(C_CNP); // Congestion Notification Packets: vivid magenta, larger
          s *= 1.45;
        } else if (k === 'becn') {
          _col.copy(C_BECN);
          s *= 1.1;
        } else {
          _col.copy(C_FCP); // ACK / FCP credits in emerald green
        }
        _quat.setFromUnitVectors(_zAxis, _tan);
      } else {
        pool = this.ctrlTokens;
        groupIdx = 2;
        s *= internalMed ? 0.8 : 1;
        if (k === 'pfc') {
          _col.copy(C_PFC);
          s *= 1.4;
        } else if (k === 'sm') {
          _col.copy(C_SM);
          s *= 1.5;
        } else if (k === 'doorbell') {
          _col.copy(cachedColor('#e2e8f0'));
        } else if (k === 'tcp') {
          _col.copy(cachedColor('#94a3b8'));
        } else {
          _col.copy(C_FCP);
          s *= 0.85;
        }
        _quat.setFromAxisAngle(_up, this.visualTime * 3.2 + t.id * 0.9);
      }

      if (t.id === ui.selectedPacketId) {
        s *= 1.8;
        _col.copy(_white);
      }

      if (pool.count >= pool.cap) continue;
      pool.pushSimple(_v1.x, _v1.y, _v1.z, s, _quat, _col);
      this.tokenIdMaps[groupIdx][pool.count - 1] = t.id;
      used++;
    }
  }

  /* ===================== Pulses & SM waves ===================== */

  private spawnLocalRipples(): void {
    for (const rt of this.deviceRuntimes) {
      if (rt.device.kind !== 'sm') continue;
      let slot = this.localRipples.find((r) => !r.active);
      if (!slot) {
        slot = this.localRipples[0];
        slot.x = 0; // overwritten below
      }
      slot.active = true;
      slot.age = 0;
      slot.life = 2.5;
      slot.x = rt.pos.x;
      slot.y = 0.25;
      slot.z = rt.pos.z;
      slot.maxScale = 18;
    }
  }

  private updatePulses(simState: SimRenderState, ui: SceneUiState, dt: number): void {
    const _identQ = _quat2.identity();
    const maxBursts = Math.floor(BURST_CAP * (this.quality === 'low' ? 0.5 : this.quality === 'medium' ? 0.75 : 1));
    let burstCount = 0;

    for (let i = 0; i < simState.pulses.length; i++) {
      const p = simState.pulses[i];
      if (!p.active) continue;
      const size = Number.isFinite(p.size) && p.size > 0 ? p.size : 1;
      let px = 0, py = 1, pz = 0;
      let found = false;
      if (p.deviceId) {
        const rt = this.deviceRtMap.get(p.deviceId);
        if (rt) {
          px = rt.pos.x; py = rt.pos.y; pz = rt.pos.z;
          found = true;
        }
      }
      if (!found && p.linkId) {
        const lr = this.linkRtMap.get(p.linkId);
        if (lr) {
          px = lr.mid.x; py = lr.mid.y; pz = lr.mid.z;
          found = true;
        }
      }
      if (!found) continue;

      let baseC: THREE.Color;
      if (p.color && SceneManager.HEX_COLOR_RE.test(p.color)) baseC = cachedColor(p.color);
      else if (p.kind === 'burst') baseC = C_DROP;
      else if (p.kind === 'merge') baseC = C_NVLINK;
      else if (p.kind === 'sweep') baseC = C_SM;
      else baseC = cachedColor(SEM.cyan);

      const prog = Math.max(0, Math.min(1, p.progress));

      if (p.kind === 'ring') {
        const scale = (0.35 + prog * 2.8) * Math.min(size, 1.8);
        const fade = Math.pow(1 - prog, 1.5) * 0.95;
        _col.copy(baseC).multiplyScalar(fade);
        this.ringFxPool.pushSimple(px, py + 0.08, pz, scale, _identQ, _col);
      } else if (p.kind === 'sweep') {
        // Floor-level radar sweep wave spreading outward across the server room
        const scale = (0.5 + prog * 8.0) * Math.min(size, 1.5);
        const fade = Math.pow(1 - prog, 1.35) * 0.9;
        _col.copy(baseC).multiplyScalar(fade);
        this.ringFxPool.pushSimple(px, 0.24, pz, scale, _identQ, _col);
      } else if (p.kind === 'beacon') {
        const wave = Math.sin(prog * Math.PI);
        _col.copy(baseC).multiplyScalar(0.3 + 0.6 * wave);
        this.ringFxPool.pushSimple(px, py + 0.2, pz, (0.6 + wave * 1.3) * Math.min(size, 1.5), _identQ, _col);
      } else if (p.kind === 'merge') {
        // Inward collapsing rings symbolizing multi-rank partial reduction in NVSwitch/SHARP
        const s = (1.9 - prog * 1.65) * Math.min(size, 1.5);
        _col.copy(baseC).lerp(_white, prog * 0.45).multiplyScalar(0.5 + prog * 0.5);
        this.ringFxPool.pushSimple(px, py + 0.2, pz, Math.max(0.16, s), _identQ, _col);
        if (this.particleFactor >= 0.7) {
          _col.copy(C_SM).lerp(_white, prog * 0.5).multiplyScalar(0.4 + prog * 0.4);
          this.ringFxPool.pushSimple(px, py + 0.2, pz, Math.max(0.12, s * 0.72), _identQ, _col);
        }
        // Converged bright core flash (burstGeo radius is 0.08)
        _col.copy(C_NVLINK).lerp(_white, 0.5).multiplyScalar(0.5 + prog * 0.5);
        const coreS = 2.4 + prog * 3.6;
        this.burstPool.pushTRS(px, py + 0.2, pz, coreS, coreS, coreS, _identQ, _col);
      } else if (p.kind === 'burst') {
        if (burstCount >= maxBursts) continue;
        burstCount++;
        const numCubes = this.quality === 'low' ? 4 : this.quality === 'medium' ? 7 : 10;
        const spread = (0.18 + prog * 2.2) * size;
        const cs = Math.max(0.2, (1 - prog) * 1.7) * (0.7 + Math.min(1.5, size) * 0.3);
        const fade = Math.pow(1 - prog, 1.2) * 1.1;
        _col.copy(baseC).multiplyScalar(fade);
        for (let j = 0; j < numCubes; j++) {
          const u = (j + 0.5) / numCubes;
          const phi = Math.acos(1 - 2 * u);
          const theta = j * 2.3999632 + p.id * 1.37;
          const dx = Math.sin(phi) * Math.cos(theta);
          const dy = Math.cos(phi) * 0.85 + 0.3;
          const dz = Math.sin(phi) * Math.sin(theta);
          _quat.setFromAxisAngle(_up, prog * 3 + j);
          this.burstPool.pushTRS(px + dx * spread, py + dy * spread, pz + dz * spread, cs, cs, cs, _quat, _col);
        }
      }
    }

    // Local SM golden sweep ripples (guaranteed outward waves during runSmSweep)
    for (let i = 0; i < this.localRipples.length; i++) {
      const r = this.localRipples[i];
      if (!r.active) continue;
      r.age += dt;
      if (r.age >= r.life) {
        r.active = false;
        continue;
      }
      const prog = r.age / r.life;
      _col.copy(C_SM).multiplyScalar(Math.pow(1 - prog, 1.4) * 0.95);
      this.ringFxPool.pushSimple(r.x, 0.25, r.z, 0.6 + prog * r.maxScale, _identQ, _col);
    }

    // Locator ring around selected packet in 3D space
    if (ui.selectedPacketId !== null && ui.layerVisibility.packets) {
      for (let i = 0; i < simState.tokens.length; i++) {
        const t = simState.tokens[i];
        if (t.active && t.id === ui.selectedPacketId) {
          this.computeTokenWorldPos(t, _v1, null);
          _col.copy(C_WHITE_CYAN).multiplyScalar(0.85 + 0.2 * Math.sin(this.visualTime * 8));
          this.ringFxPool.pushSimple(_v1.x, _v1.y - 0.1, _v1.z, 1.15 + 0.12 * Math.sin(this.visualTime * 6), _identQ, _col);
          break;
        }
      }
    }
  }

  /* ===================== Queues, PFC & link state markers ===================== */

  private updateQueuesAndPfc(simState: SimRenderState, ui: SceneUiState): void {
    const showQ = ui.layerVisibility.queues;
    const showPfc = ui.layerVisibility.links || ui.layerVisibility.flowRibbons || ui.heatmapMode === 'pfc';
    _quat.identity();
    const pfcWaves = this.quality === 'low' ? 2 : 3;

    for (let idx = 0; idx < this.linkRuntimes.length; idx++) {
      const lr = this.linkRuntimes[idx];
      const link = lr.link;
      const lm = simState.linkMetrics[link.id] ?? DEFAULT_LINK_METRIC;

      // Queue depth towers (physical height encodes queue backlog)
      if (showQ) {
        for (let dir = 0; dir < 2; dir++) {
          const isAB = dir === 0;
          const q = isAB ? lm.abQueueMb : lm.baQueueMb;
          const paused = isAB ? lm.abPaused : lm.baPaused;
          if (q <= 0.3) continue;
          this.sampleTable(isAB ? lr.samplesAB : lr.samplesBA, isAB ? lr.tangAB : lr.tangBA, 0.5, _v1, null);
          const tNorm = Math.min(1, q / 20);
          const internalL = link.medium === 'pcie' || link.medium === 'nvlink' || link.medium === 'smp';
          const h = internalL ? 0.14 + tNorm * 0.75 : 0.2 + tNorm * 3.3;
          const w = internalL ? 0.18 + tNorm * 0.08 : 0.3 + tNorm * 0.14;
          writeQueueColor(q, _col);
          if (paused) _col.lerp(C_PFC, 0.7);
          this.queuePool.pushTRS(_v1.x, _v1.y + h / 2, _v1.z, w, h, w, _quat, _col);

          if (paused && this.pfcDotPool.count < this.pfcDotPool.cap) {
            const flash = 0.5 + 0.5 * Math.sin(this.visualTime * 10);
            _col.copy(C_PFC).lerp(_white, flash * 0.35);
            this.pfcDotPool.pushSimple(_v1.x, _v1.y + h + 0.34, _v1.z, 1.0 + 0.25 * flash, _quat, _col);
          }
        }
      }

      // PFC PAUSE frames propagating UPSTREAM toward sender along the paused data lane
      if (showPfc) {
        // abPaused: A->B data paused by B => PAUSE travels B->A (t: 1 -> 0 along AB lane)
        if (lm.abPaused) {
          for (let k = 0; k < pfcWaves; k++) {
            const phase = (this.visualTime * 1.45 + k / pfcWaves + idx * 0.13) % 1;
            this.sampleTable(lr.samplesAB, lr.tangAB, 1 - phase, _v1, _tan);
            _quat.setFromUnitVectors(_zAxis, _tan);
            const pulse = Math.sin(phase * Math.PI);
            const rs = (link.medium === 'ib' || link.medium === 'eth' ? 1.25 : 0.75) * (0.9 + 0.2 * pulse);
            _col.copy(C_PFC).lerp(_white, 0.22 * pulse);
            this.pfcRingPool.pushSimple(_v1.x, _v1.y, _v1.z, rs, _quat, _col);
          }
        }
        if (lm.baPaused) {
          for (let k = 0; k < pfcWaves; k++) {
            const phase = (this.visualTime * 1.45 + k / pfcWaves + idx * 0.29) % 1;
            this.sampleTable(lr.samplesBA, lr.tangBA, 1 - phase, _v1, _tan);
            _quat.setFromUnitVectors(_zAxis, _tan);
            const pulse = Math.sin(phase * Math.PI);
            const rs = (link.medium === 'ib' || link.medium === 'eth' ? 1.25 : 0.75) * (0.9 + 0.2 * pulse);
            _col.copy(C_PFC).lerp(_white, 0.22 * pulse);
            this.pfcRingPool.pushSimple(_v1.x, _v1.y, _v1.z, rs, _quat, _col);
          }
        }
      }

      // Down / flapping link markers (billboarded red X in a warning ring at break point)
      if (ui.layerVisibility.links && link.status !== 'up') {
        const mx = lr.mid.x, my = lr.mid.y + 0.45, mz = lr.mid.z;
        _quat2.copy(this.camera.quaternion);
        if (link.status === 'down') {
          const blink = 0.5 + 0.5 * Math.sin(this.visualTime * 9);
          _col.copy(C_PFC).lerp(_white, 0.2 * blink);
          this.torusPool.pushSimple(mx, my, mz, 1.1, _quat2, _col);
          _col.setRGB(0.85 + 0.15 * blink, 0.06, 0.1);
          this.downXPool.pushSimple(mx, my, mz, 1.05 + 0.15 * blink, _quat2, _col);
        } else {
          _col.copy(cachedColor(SEM.sm));
          this.torusPool.pushSimple(mx, my, mz, 0.75, _quat2, _col);
        }
      }
    }
  }

  private updateHighlightOrbs(simState: SimRenderState, ui: SceneUiState): void {
    if (!ui.layerVisibility.links || (!ui.selectedLinkId && this.highlightLinkSet.size === 0)) return;
    _quat.identity();
    _col.copy(C_WHITE_CYAN).lerp(cachedColor(simState.highlightColor || SEM.cyan), 0.35);
    let linksDone = 0;

    for (let i = 0; i < this.linkRuntimes.length && linksDone < 12; i++) {
      const lr = this.linkRuntimes[i];
      if (lr.link.id !== ui.selectedLinkId && !this.highlightLinkSet.has(lr.link.id)) continue;
      linksDone++;
      for (let k = 0; k < 2; k++) {
        const tAB = (this.visualTime * 0.85 + k * 0.5) % 1;
        this.sampleTable(lr.samplesAB, lr.tangAB, tAB, _v1, null);
        this.hlOrbPool.pushSimple(_v1.x, _v1.y + 0.06, _v1.z, 1.25, _quat, _col);
        const tBA = (this.visualTime * 0.85 + k * 0.5) % 1;
        this.sampleTable(lr.samplesBA, lr.tangBA, tBA, _v1, null);
        this.hlOrbPool.pushSimple(_v1.x, _v1.y + 0.06, _v1.z, 1.25, _quat, _col);
      }
    }
  }

  /* ===================== Fans & SM gyroscope halos ===================== */

  private updateFansAndSmHalos(simState: SimRenderState, ui: SceneUiState, dt: number): void {
    this.smHaloAngle += dt * (0.8 + this.smActivity * 6.5);
    for (let i = 0; i < this.smHalos.length; i++) {
      const h = this.smHalos[i];
      const bob = Math.sin(this.visualTime * 1.7) * 0.14;
      h.mesh.visible = this.explodeVisibleDeviceId !== h.rt.device.id;
      h.mesh.position.set(h.rt.pos.x, h.rt.pos.y + 0.16 + bob, h.rt.pos.z);
      const a = this.smHaloAngle * h.speed;
      h.mesh.rotation.set(a * 0.65 + h.baseR, a, a * 0.42);
      h.mesh.scale.setScalar(h.baseR * (1 + this.smActivity * 0.06));
    }

    this.fanAngle += dt * 26;
    _quat.identity();
    const hostCount = this.topology ? this.topology.hosts.length : 0;

    for (let i = 0; i < this.deviceRuntimes.length; i++) {
      const rt = this.deviceRuntimes[i];
      if (rt.fanAnchors.length === 0) continue;
      if (rt.isInternal && !ui.layerVisibility.internals) continue;
      if (this.explodeVisibleDeviceId === rt.device.id) continue;
      const isFocus = ui.focusHostId !== null && rt.device.hostId === ui.focusHostId;
      const isSingleHostInternal = hostCount <= 1 && rt.isInternal;
      const isSelected = ui.selectedDeviceId === rt.device.id;
      const isNearExternal = !rt.isInternal && rt.pos.distanceToSquared(this.camera.position) < 52 * 52;
      if (!isFocus && !isSingleHostInternal && !isSelected && !isNearExternal) continue;

      for (let ai = 0; ai < rt.fanAnchors.length; ai++) {
        if (this.fanPool.count >= this.fanPool.cap) return;
        const anc = rt.fanAnchors[ai];
        _quat.setFromAxisAngle(_up, this.fanAngle + anc.x * 2.1);
        this.fanPool.pushTRS(rt.pos.x + anc.x, rt.pos.y + anc.y, rt.pos.z + anc.z, anc.s, 1, anc.s, _quat, _white);
      }
    }
  }

  /* ===================== Exploded View (hardware teardown) ===================== */

  private explodeGapFor(footprintX: number): number {
    return Math.min(2.1, Math.max(1.35, footprintX * 0.21));
  }

  private clearExplodeMeshGroups(): void {
    for (const l of this.explodeLayerMetas) {
      l.group.removeFromParent();
      // Geometries come from explodeGeomCache and materials are shared deviceMats — never dispose here
    }
    this.explodeLayerMetas = [];
    this.explodeLayerMeshes = [];
    this.explodeRotorMeshes = [];
  }

  private resetExplodeVisual(): void {
    this.clearExplodeMeshGroups();
    this.explodeCurrentDeviceId = null;
    this.explodeCur = 0;
    this.explodeVisibleDeviceId = null;
    this.explodeWasOpen = false;
    this.lastCameraFramedExplodeId = null;
    if (this.explodeRoot) this.explodeRoot.visible = false;
    if (this.layerTagOverlay) this.layerTagOverlay.update([], this.viewW || 1280);
  }

  private buildExplodeAssemblyFor(rt: DeviceRuntime, fabric: string): void {
    this.clearExplodeMeshGroups();
    const cacheKey = `${rt.variantKey}@${fabric}`;
    let geom = this.explodeGeomCache.get(cacheKey);
    if (!geom) {
      geom = buildExplodedLayers(rt.variantKey, fabric);
      this.explodeGeomCache.set(cacheKey, geom);
    }

    const addPartMesh = (parent: THREE.Group, geo: THREE.BufferGeometry | null, mat: THREE.Material, key: string, cast: boolean) => {
      if (!geo) return;
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = cast;
      m.receiveShadow = cast;
      m.userData.explodePartKey = key;
      parent.add(m);
      this.explodeLayerMeshes.push(m);
    };

    for (const layer of geom.layers) {
      const lg = new THREE.Group();
      lg.userData.layerKey = layer.key;
      addPartMesh(lg, layer.metal, this.deviceMats.metal, layer.key, true);
      addPartMesh(lg, layer.matte, this.deviceMats.matte, layer.key, false);
      addPartMesh(lg, layer.glow, this.deviceMats.glow, layer.key, false);

      for (const fa of layer.fanAnchors) {
        const rm = new THREE.Mesh(this.fanGeo, this.fanMat);
        rm.position.set(fa.x, fa.y, fa.z);
        rm.scale.set(fa.s, 1, fa.s);
        rm.userData.explodePartKey = layer.key;
        lg.add(rm);
        this.explodeLayerMeshes.push(rm);
        this.explodeRotorMeshes.push({ mesh: rm, phase: fa.x * 2.1 });
      }

      const box = new THREE.Box3();
      for (const g of [layer.metal, layer.matte, layer.glow]) {
        if (!g) continue;
        if (!g.boundingBox) g.computeBoundingBox();
        if (g.boundingBox) box.union(g.boundingBox);
      }
      if (box.isEmpty()) box.set(new THREE.Vector3(-0.5, -0.1, -0.5), new THREE.Vector3(0.5, 0.1, 0.5));

      // Subtle holographic tray outline under each floating layer (anchors tiny parts visually)
      const tw = Math.max(0.7, box.max.x - box.min.x) * 1.04;
      const td = Math.max(0.7, box.max.z - box.min.z) * 1.04;
      const tcx = (box.min.x + box.max.x) * 0.5;
      const tcz = (box.min.z + box.max.z) * 0.5;
      const ty = box.min.y - 0.04;
      const plate = new THREE.Mesh(this.explodeTrayGeo, this.explodeTrayFillMat);
      plate.position.set(tcx, ty, tcz);
      plate.scale.set(tw, 1, td);
      plate.renderOrder = 3;
      plate.userData.explodePartKey = layer.key;
      lg.add(plate);
      this.explodeLayerMeshes.push(plate);
      const trayLine = new THREE.LineLoop(this.explodeTrayLoopGeo, this.explodeTrayLineMat);
      trayLine.position.set(tcx, ty + 0.004, tcz);
      trayLine.scale.set(tw, 1, td);
      lg.add(trayLine);

      this.explodeRoot.add(lg);
      this.explodeLayerMetas.push({ key: layer.key, group: lg, box });
    }
    this.explodeCurrentDeviceId = rt.device.id;
  }

  private focusExplodedViewCamera(rt: DeviceRuntime): void {
    const n = Math.max(1, this.explodeLayerMetas.length);
    const gap = this.explodeGapFor(rt.footprint.x);
    const totalH = 0.35 + (n - 1) * gap + 1.4;
    const target = new THREE.Vector3(rt.pos.x, rt.pos.y + totalH * 0.42, rt.pos.z);
    // More frontal angle (elevation ~19°) so vertical layers separate cleanly on screen instead of overlapping from top-down
    const dir = new THREE.Vector3(0.86, 0.34, 0.95).normalize();
    const dist = Math.max(16, totalH * 2.35 + rt.footprint.x * 0.85);
    const camGoal = target.clone().addScaledVector(dir, dist);
    this.startFlight(camGoal, target, false);
  }

  private updateExplodeAssembly(dt: number, ui: SceneUiState): void {
    const trackedId = ui.explodeDeviceId;
    const rt = trackedId ? this.deviceRtMap.get(trackedId) : undefined;

    if (!trackedId || !rt) {
      this.resetExplodeVisual();
      return;
    }

    if (this.explodeCurrentDeviceId !== trackedId || this.explodeLayerMetas.length === 0) {
      this.buildExplodeAssemblyFor(rt, this.topology?.policy.fabric ?? 'ib');
      this.explodeCur = 0;
      this.explodeLayerMetas.forEach((l) => { l.group.position.y = 0; });
    }

    if (ui.explodeOpen && (!this.explodeWasOpen || this.lastCameraFramedExplodeId !== trackedId)) {
      this.focusExplodedViewCamera(rt);
      this.lastCameraFramedExplodeId = trackedId;
    }
    if (!ui.explodeOpen) this.lastCameraFramedExplodeId = null;
    this.explodeWasOpen = ui.explodeOpen;

    const target = ui.explodeOpen ? Math.max(0.05, Math.min(1, ui.explodeAmount)) : 0;
    const alpha = 1 - Math.exp(-dt * 6.5);
    this.explodeCur += (target - this.explodeCur) * alpha;
    if (Math.abs(target - this.explodeCur) < 0.0015) this.explodeCur = target;

    const show = ui.explodeOpen || this.explodeCur > 0.005;
    this.explodeRoot.visible = show;
    this.explodeVisibleDeviceId = show && this.explodeCur > 0.004 ? trackedId : null;
    if (!show) {
      this.layerTagOverlay.update([], this.viewW || 1280);
      return;
    }

    this.explodeRoot.position.set(rt.pos.x, rt.pos.y, rt.pos.z);
    const n = this.explodeLayerMetas.length;
    const gap = this.explodeGapFor(rt.footprint.x);
    for (let i = 0; i < n; i++) {
      this.explodeLayerMetas[i].group.position.y = (0.35 + i * gap) * this.explodeCur;
    }

    // Spin rotors that belong to exploded layers (they ride along with their parent layer group)
    const angle = this.visualTime * 26;
    for (const r of this.explodeRotorMeshes) r.mesh.rotation.y = angle + r.phase;

    // Vertical alignment guide lines connecting bottom footprint to top layer
    this.explodeGuides.visible = this.explodeCur > 0.08;
    if (this.explodeGuides.visible && n > 0) {
      const gx = rt.footprint.x * 0.36, gz = rt.footprint.z * 0.36;
      const y0 = 0;
      const y1 = (0.35 + (n - 1) * gap) * this.explodeCur + this.explodeLayerMetas[n - 1].box.min.y;
      const corners = [[-gx, -gz], [gx, -gz], [gx, gz], [-gx, gz]];
      const arr = this.explodeGuidesGeo.getAttribute('position') as THREE.BufferAttribute;
      const a = arr.array as Float32Array;
      for (let c = 0; c < 4; c++) {
        a[c * 6] = corners[c][0]; a[c * 6 + 1] = y0; a[c * 6 + 2] = corners[c][1];
        a[c * 6 + 3] = corners[c][0]; a[c * 6 + 4] = y1; a[c * 6 + 5] = corners[c][1];
      }
      arr.needsUpdate = true;
    }

    // Highlight outline box around selected part layer
    const sel = ui.explodePartKey ? this.explodeLayerMetas.find((l) => l.key === ui.explodePartKey) : undefined;
    if (sel) {
      const b = sel.box;
      this.explodeFrame.visible = true;
      this.explodeFrame.position.set((b.min.x + b.max.x) / 2, sel.group.position.y + (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2);
      this.explodeFrame.scale.set(
        Math.max(0.25, b.max.x - b.min.x + 0.3),
        Math.max(0.22, b.max.y - b.min.y + 0.3),
        Math.max(0.25, b.max.z - b.min.z + 0.3),
      );
    } else {
      this.explodeFrame.visible = false;
    }

    // Clickable DOM layer tags positioned beside each layer
    if (this.explodeCur > 0.25 && ui.layerVisibility.labels) {
      const items: LayerTagItem[] = [];
      const viewW = this.viewW || this.parentEl.clientWidth || 1280;
      const viewH = this.viewH || this.parentEl.clientHeight || 720;
      // Camera right axis in world space so labels always sit to the right of each layer on screen
      const e = this.camera.matrixWorld.elements;
      const rx = e[0], rz = e[2];
      for (let i = 0; i < n; i++) {
        const meta = this.explodeLayerMetas[i];
        const spec = getExplodedPartSpec(rt.variantKey, meta.key);
        const cy = (meta.box.min.y + meta.box.max.y) * 0.5;
        const halfW = Math.hypot(meta.box.max.x - meta.box.min.x, meta.box.max.z - meta.box.min.z) * 0.5 + 0.7;
        const cxLocal = (meta.box.min.x + meta.box.max.x) * 0.5;
        const czLocal = (meta.box.min.z + meta.box.max.z) * 0.5;
        this.explodeProjVec.set(
          rt.pos.x + cxLocal + rx * halfW,
          rt.pos.y + meta.group.position.y + cy,
          rt.pos.z + czLocal + rz * halfW,
        );
        this.explodeProjVec.project(this.camera);
        if (this.explodeProjVec.z < -1 || this.explodeProjVec.z > 1) continue;
        const sx = (this.explodeProjVec.x * 0.5 + 0.5) * viewW;
        const sy = (-this.explodeProjVec.y * 0.5 + 0.5) * viewH;
        const shortName = spec.name.split(/[（(]/)[0];
        items.push({
          key: meta.key,
          label: `L${i + 1} ${shortName}`,
          color: spec.accent,
          x: sx,
          y: sy,
          active: ui.explodePartKey === meta.key,
        });
      }
      this.layerTagOverlay.update(items, viewW);
    } else {
      this.layerTagOverlay.update([], this.viewW || 1280);
    }
  }

  /* ===================== DOM labels (fixed pool, max 48) ===================== */

  private labelTextFor(rt: DeviceRuntime, loadPct: number): string {
    const d = rt.device;
    if (rt.isExternalSwitch) {
      if (rt.cachedLoadPct !== loadPct) {
        rt.cachedLoadPct = loadPct;
        const shortName = d.label.length > 18 ? d.label.slice(0, 18) + '…' : d.label;
        rt.cachedText = `${shortName} · ${loadPct}%`;
      }
      return rt.cachedText;
    }
    if (rt.cachedLoadPct !== -2) {
      const shortName = d.label.length > 18 ? d.label.slice(0, 18) + '…' : d.label;
      rt.cachedText = d.kind === 'gpu'
        ? `${shortName} · NUMA${d.numa}`
        : d.kind === 'nic'
          ? `${shortName} · rail${d.rail}`
          : shortName;
      rt.cachedLoadPct = -2;
    }
    return rt.cachedText;
  }

  private updateLabels(simState: SimRenderState, ui: SceneUiState): void {
    if (!ui.layerVisibility.labels) {
      this.labelOverlay.hideAll();
      return;
    }

    const maxLabels = Math.min(48, this.maxLabels);
    const totalDevices = this.deviceRuntimes.length;
    const camPos = this.camera.position;
    const selId = ui.selectedDeviceId;
    const hovId = this.hoverDeviceId;
    const pendId = ui.pendingConnectSourceId;
    const focusHost = ui.focusHostId;
    const hlColor = simState.highlightColor || SEM.cyan;

    this.labelView.length = 0;
    let errLabelBudget = 8;

    for (let i = 0; i < this.deviceRuntimes.length; i++) {
      const rt = this.deviceRuntimes[i];
      const d = rt.device;
      if (rt.isInternal && !ui.layerVisibility.internals && d.id !== selId) continue;
      if (d.id === this.explodeVisibleDeviceId) continue;
      if (this.labelView.length >= LABEL_CAND_CAP) break;

      const m = simState.deviceMetrics[d.id] ?? DEFAULT_DEV_METRIC;
      const dx = camPos.x - rt.pos.x, dy = camPos.y - rt.pos.y, dz = camPos.z - rt.pos.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq > 310 * 310) continue;

      const isSel = d.id === selId;
      const isHov = d.id === hovId && this.hoverTokenId === null;
      const isPend = d.id === pendId;
      const hasErr = m.hasError || !d.enabled;
      const isHl = this.highlightDevSet.has(d.id);

      let prio = 0;
      if (isSel) prio = 1200;
      else if (isHov) prio = 1100;
      if (isPend) prio = Math.max(prio, 1000);
      const errFocus = hasErr && (isSel || isHov || (focusHost !== null && d.hostId === focusHost));
      if (errFocus) {
        prio = Math.max(prio, 820);
      } else if (hasErr && errLabelBudget > 0 && (totalDevices < 60 || distSq < 75 * 75)) {
        prio = Math.max(prio, 360);
        errLabelBudget--;
      }
      if (isHl) prio = Math.max(prio, 700);
      if (focusHost !== null && d.hostId === focusHost) prio = Math.max(prio, 560);

      if (rt.isExternalSwitch || d.kind === 'sm') {
        if (distSq < 260 * 260 || prio > 0) {
          let base = d.kind === 'ibSpine' || d.kind === 'ethSpine' ? 480 : d.kind === 'sm' || d.kind === 'nvSwitch' ? 470 : 430;
          if (focusHost !== null && d.hostId !== focusHost) base = 170;
          prio = Math.max(prio, base);
        }
      } else if (d.kind === 'gpu' || d.kind === 'nic') {
        if (totalDevices < 45 || distSq < 48 * 48 || (focusHost !== null && d.hostId === focusHost)) {
          prio = Math.max(prio, focusHost !== null && d.hostId === focusHost ? 560 : 340);
        }
      } else if (rt.isInternal && (d.kind === 'cpu' || d.kind === 'pcieSwitch' || d.kind === 'nvSwitch')) {
        // On-board chip labels (CPU Root Complex / PCIe Switch / NVSwitch) so DRAM detours & bridge paths are locatable;
        // priority below GPU/NIC + greedy screen-space de-overlap keeps them from covering GPU labels.
        if (distSq < 85 * 85 || (focusHost !== null && d.hostId === focusHost)) {
          prio = Math.max(prio, focusHost !== null && d.hostId === focusHost ? 545 : 295);
        }
      } else if (prio === 0 && distSq < 25 * 25) {
        prio = 260;
      }

      if (prio <= 0) continue;

      // Project 3D anchor to NDC
      _proj.set(rt.pos.x, rt.pos.y + rt.labelY, rt.pos.z).project(this.camera);
      if (_proj.z <= -1 || _proj.z >= 1 || !Number.isFinite(_proj.z)) continue;
      const sx = (_proj.x * 0.5 + 0.5) * this.viewW;
      const sy = (-_proj.y * 0.5 + 0.5) * this.viewH;
      if (sx < 36 || sx > this.viewW - 36 || sy < 20 || sy > this.viewH - 12) continue;

      // Candidate slot from preallocated pool
      const cand = this.labelPool[this.labelView.length];
      cand.rt = rt;
      cand.priority = prio;
      const isLoadLbl = rt.isExternalSwitch;
      const loadPct = Math.round(Math.max(0, Math.min(1, m.utilization)) * 100);
      cand.text = this.labelTextFor(rt, loadPct);

      // Badges: ERR/OFF > PFC pause > NIC waiting for Subnet Manager (normal INIT pre-LID state) > source > SM sweep
      const nicAwaitingSm = d.kind === 'nic' && !m.lftReady && (this.topology?.policy.fabric === 'ib' || d.lid === 0xffff);
      if (m.hasError || hasErr) {
        if (!d.enabled) {
          cand.badge = 'OFF';
          cand.badgeColor = '#94a3b8';
        } else {
          cand.badge = 'ERR';
          cand.badgeColor = '#ef4444';
        }
      } else if (rt.pausedFlag) {
        cand.badge = 'PFC';
        cand.badgeColor = SEM.pfc;
      } else if (nicAwaitingSm) {
        cand.badge = '待SM';
        cand.badgeColor = '#f59e0b';
      } else if (isPend) {
        cand.badge = '源';
        cand.badgeColor = SEM.sm;
      } else if (d.kind === 'sm' && this.smActivity > 0.3) {
        cand.badge = 'SWEEP';
        cand.badgeColor = SEM.sm;
      } else {
        cand.badge = '';
        cand.badgeColor = SEM.pfc;
      }

      if (rt.pausedFlag) {
        cand.borderColor = SEM.pfc;
        cand.dotColor = SEM.pfc;
      } else if (hasErr) {
        cand.borderColor = '#ef4444';
        cand.dotColor = '#ef4444';
      } else if (isHl) {
        cand.borderColor = hlColor;
        cand.dotColor = hlColor;
      } else {
        cand.borderColor = rt.accentHex;
        cand.dotColor = rt.accentHex;
      }

      if (isLoadLbl || m.utilization > 0.62) {
        const u = Math.max(0, Math.min(1, m.utilization));
        cand.barPct = u;
        cand.barColor = BAR_COLORS[Math.min(10, Math.round(u * 10))];
      } else {
        cand.barPct = -1;
        cand.barColor = BAR_COLORS[0];
      }
      cand.x = sx;
      cand.y = sy;
      this.labelView.push(cand);
    }

    this.labelView.sort(labelPrioritySort);

    // Greedy placement with simple screen-space de-overlap (selected/hover always shown)
    let slot = 0;
    let placed = 0;
    const scanLimit = Math.min(this.labelView.length, maxLabels * 4);
    for (let i = 0; i < scanLimit && slot < maxLabels; i++) {
      const c = this.labelView[i];
      const highPri = c.priority >= 1000;
      if (!highPri) {
        let overlap = false;
        for (let p = 0; p < placed; p++) {
          if (Math.abs(c.x - this.placedX[p]) < 104 && Math.abs(c.y - this.placedY[p]) < 19) {
            overlap = true;
            break;
          }
        }
        if (overlap) continue;
      }
      this.labelOverlay.setSlot(
        slot,
        c.x,
        c.y,
        c.text,
        c.borderColor,
        c.dotColor,
        c.badge,
        c.badgeColor,
        c.barPct,
        c.barColor,
      );
      this.placedX[placed] = c.x;
      this.placedY[placed] = c.y;
      placed++;
      slot++;
    }
    this.labelOverlay.endFrame(slot);
  }

  /* ===================== Hover & tooltip ===================== */

  private updateHover(simState: SimRenderState, ui: SceneUiState): void {
    if (this.dragDeviceId !== null) {
      this.tooltipOverlay.hide();
      return;
    }
    const now = performance.now();
    const hasHover = this.hoverDeviceId !== null || this.hoverLinkId !== null || this.hoverTokenId !== null;
    if (!this.pointerOverCanvas) {
      if (hasHover) this.clearHover();
      return;
    }
    if (!this.hoverDirty && !hasHover) return;
    if (now - this.lastHoverTime < 40) return;
    this.lastHoverTime = now;
    this.hoverDirty = false;

    const mx = this.mouseClientX;
    const my = this.mouseClientY;

    // 1) Token hover
    const tokenId = this.pickTokenAt(mx, my);
    if (tokenId !== null) {
      this.hoverTokenId = tokenId;
      this.hoverDeviceId = null;
      this.hoverLinkId = null;
      this.canvas.style.cursor = 'pointer';
      for (let i = 0; i < simState.tokens.length; i++) {
        const t = simState.tokens[i];
        if (t.active && t.id === tokenId) {
          const l1 = `${t.opcode || t.kind.toUpperCase()} · ${t.kind}`;
          const l2 = `${t.srcLabel || t.fromId} → ${t.dstLabel || t.toId} · QP ${t.qpNum} · PSN ${t.psn}${t.ce ? ' · CE' : ''}`;
          const l3 = `单击解剖报文头${t.flowId ? ` · ${t.flowId}` : ''}`;
          this.tooltipOverlay.show(mx, my, l1, l2, l3, t.ce ? SEM.ecn : SEM.cyan, '#93c5fd');
          break;
        }
      }
      return;
    }

    // 2) Device hover
    const devId = this.pickDeviceAt(mx, my);
    if (devId !== null) {
      this.hoverTokenId = null;
      this.hoverLinkId = null;
      this.hoverDeviceId = devId;
      this.canvas.style.cursor = ui.interactionMode === 'move' ? 'grab' : 'pointer';
      const rt = this.deviceRtMap.get(devId);
      if (rt) {
        const d = rt.device;
        const m = simState.deviceMetrics[d.id] ?? DEFAULT_DEV_METRIC;
        const l1 = `${d.label} · ${kindShortLabel(d.kind)}`;
        const l2 = `TX ${formatRateGbps(m.txGbps)} · RX ${formatRateGbps(m.rxGbps)}${m.queueMb > 0.1 ? ` · 队列 ${m.queueMb.toFixed(1)}MB` : ''}`;
        const l3 = m.hasError ? '设备告警 · 单击检查 · 右键/按钮聚焦' : '单击检查 · 右键/按钮聚焦';
        this.tooltipOverlay.show(mx, my, l1, l2, l3, rt.accentHex, m.hasError ? '#fb7185' : '#93c5fd');
      }
      return;
    }

    // 3) Link hover
    const linkId = this.pickLinkAt(mx, my);
    if (linkId !== null) {
      this.hoverTokenId = null;
      this.hoverDeviceId = null;
      this.hoverLinkId = linkId;
      this.canvas.style.cursor = 'pointer';
      const lr = this.linkRtMap.get(linkId);
      if (lr) {
        const link = lr.link;
        const lm = simState.linkMetrics[link.id] ?? DEFAULT_LINK_METRIC;
        const utilPct = Math.round(Math.min(1, Math.max(lm.abUtil, lm.baUtil)) * 100);
        const qMb = Math.max(lm.abQueueMb, lm.baQueueMb);
        const l1 = `${lr.aRt.device.label} ↔ ${lr.bRt.device.label}`;
        const l2 = `${link.medium.toUpperCase()} ${formatRateGbps(link.speedGbps)}${link.medium === 'pcie' && link.lanes > 1 ? ` x${link.lanes}` : ''} · 利用率 ${utilPct}% · 队列 ${qMb.toFixed(1)}MB`;
        const paused = lm.abPaused || lm.baPaused;
        const l3 = paused ? 'PFC PAUSED' : link.status !== 'up' ? `链路 ${link.status.toUpperCase()} · 单击检查` : '单击查看链路详情 · 右键聚焦';
        this.tooltipOverlay.show(mx, my, l1, l2, l3, MEDIUM_FLOW_HEX[link.medium], paused ? SEM.pfc : '#93c5fd');
      }
      return;
    }

    this.clearHover();
  }

  /* ===================== Disposal ===================== */

  dispose(): void {
    if (this.disposed) return;

    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    window.removeEventListener('resize', this.onWindowResize);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    window.removeEventListener('pointercancel', this.onWindowPointerCancel);
    window.removeEventListener('pointermove', this.onWindowPointerMove);
    this.canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.removeEventListener('pointermove', this.onCanvasPointerMove);
    this.canvas.removeEventListener('pointerleave', this.onCanvasPointerLeave);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    this.canvas.removeEventListener('dblclick', this.onDoubleClick);

    this.controls.removeEventListener('start', this.onControlsStartBound);
    this.controls.dispose();

    this.clearTopologyObjects();

    this.labelOverlay.dispose();
    this.tooltipOverlay.dispose();
    this.layerTagOverlay.dispose();

    for (const eg of this.explodeGeomCache.values()) {
      for (const l of eg.layers) {
        l.metal?.dispose();
        l.matte?.dispose();
        l.glow?.dispose();
      }
    }
    this.explodeGeomCache.clear();
    this.explodeRoot.removeFromParent();
    this.resetFlowTrailsVisual();
    this.flowTrailGroup.removeFromParent();

    // Cached variant geometries (shared across topologies)
    for (const vg of this.variantGeoCache.values()) {
      vg.metal?.dispose();
      vg.matte?.dispose();
      vg.glow?.dispose();
    }
    this.variantGeoCache.clear();

    for (const g of this.sharedGeos) g.dispose();
    this.sharedGeos = [];
    const matTextures = new Set<THREE.Texture>();
    for (const std of [this.deviceMats.metal, this.deviceMats.matte, this.fanMat]) {
      for (const tex of [std.map, std.normalMap, std.roughnessMap, std.bumpMap]) {
        if (tex) matTextures.add(tex);
      }
    }
    for (const tex of matTextures) tex.dispose();
    for (const tex of this.sharedTextures) tex.dispose();
    this.sharedTextures = [];
    for (const m of this.sharedMats) m.dispose();
    this.sharedMats = [];

    if (this.envRT) {
      this.envRT.dispose();
      this.envRT = null;
    }

    this.scene.environment = null;
    this.renderer.dispose();

    const w = window as WindowWithProbe;
    if (w.__gameProbe === this.probeFn) {
      if (this.prevProbe) w.__gameProbe = this.prevProbe;
      else delete w.__gameProbe;
    }
    if (this.readyFlagSet) w.__GAME_READY__ = false;

    this.pressedKeys.clear();
    this.disposed = true;
  }
}
