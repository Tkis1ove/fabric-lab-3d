/**
 * Fabric Lab 3D — Topology presets, 3D slot layout, link validation, path computation,
 * PCIe P2P (PIX/PXB/PHB/NODE/SYS), ACS/IOMMU/GDR/PXN rules, RDMA routing (ECMP/EECMP/Adaptive/Spray),
 * bandwidth formulas, LFT forwarding tables and CLI formatters.
 *
 * Pure TypeScript (no DOM / Three.js dependency). Deterministic (no Math.random).
 * Units follow model.ts: speedGbps is per-direction Gb/s, NVLink bundles aggregate links,
 * PCIe speedGbps is raw line-rate (GT/s * lanes), PCIe payload estimates use GB/s -> Gb/s (x8).
 */
import type {
  Device, DeviceKind, FabricKind, Link, LinkMedium, NetworkPolicy, NicSelection,
  PcieBandwidthEstimate, PresetParams, RouteOptions, RouteResult, SwitchForwardRow,
  Topology, TopologyCapacitySummary, TopologyHost, TopologyIssue, TopologyPattern,
} from '../model';
import type { FabricApplyOptions, NicPathOptions } from '../contracts';

/* ============================== Basic predicates & constants ============================== */

export function isExternalSwitch(kind: DeviceKind): boolean {
  return kind === 'ibLeaf' || kind === 'ibSpine' || kind === 'ethLeaf' || kind === 'ethSpine';
}

export function isInternalHostDevice(kind: DeviceKind): boolean {
  return kind === 'gpu' || kind === 'cpu' || kind === 'pcieSwitch'
    || kind === 'nic' || kind === 'storage' || kind === 'nvSwitch';
}

function isIbFabric(fabric: FabricKind): boolean {
  return fabric === 'ib';
}

function isNetworkMedium(m: LinkMedium): m is 'ib' | 'eth' {
  return m === 'ib' || m === 'eth';
}

function isPcieDeviceKind(kind: DeviceKind): boolean {
  return kind === 'gpu' || kind === 'cpu' || kind === 'pcieSwitch'
    || kind === 'nic' || kind === 'storage';
}

export function makeDeviceLabel(kind: DeviceKind, fabric?: FabricKind): string {
  switch (kind) {
    case 'gpu': return 'NVIDIA H100 GPU';
    case 'cpu': return 'x86 CPU Socket';
    case 'pcieSwitch': return 'PCIe Switch';
    case 'nvSwitch': return 'NVSwitch';
    case 'nic':
      if (fabric === 'ib') return 'ConnectX-7 IB HCA';
      if (fabric === 'uet') return 'UEC SuperNIC';
      if (fabric === 'rocev1' || fabric === 'rocev2') return 'ConnectX-7 RoCE NIC';
      return 'ConnectX-7 HCA/NIC';
    case 'storage': return 'NVMe Storage';
    case 'ibLeaf': return 'IB Leaf Switch';
    case 'ibSpine': return 'IB Spine Switch';
    case 'ethLeaf': return 'RoCE Leaf Switch';
    case 'ethSpine': return 'RoCE Spine Switch';
    case 'sm': return 'Subnet Manager';
    default: return String(kind);
  }
}

function defaultPolicy(fabric: FabricKind = 'ib'): NetworkPolicy {
  return {
    fabric,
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
}

/* ============================== Deterministic identity helpers ============================== */

function hash32(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  // avalanche
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

function hexBytes(seed: string, count: number): string {
  let out = '';
  let block = 0;
  while (out.length < count * 2) {
    out += hash32(`${seed}#${block++}`).toString(16).padStart(8, '0');
  }
  return out.slice(0, count * 2);
}

function guidFor(seed: string): string {
  return hexBytes(`guid:${seed}`, 8);
}

function macFor(seed: string): string {
  const hex = hexBytes(`mac:${seed}`, 6);
  const bytes: string[] = [];
  for (let i = 0; i < 6; i++) bytes.push(hex.slice(i * 2, i * 2 + 2));
  bytes[0] = '02'; // locally administered, unicast
  return bytes.join(':');
}

function gidFor(guid: string): string {
  const g = guid.padEnd(16, '0').slice(0, 16);
  return `fe80:0000:0000:0000:${g.slice(0, 4)}:${g.slice(4, 8)}:${g.slice(8, 12)}:${g.slice(12, 16)}`;
}

function hex4(n: number): string {
  return Math.max(0, Math.min(0xffff, Math.floor(n))).toString(16).padStart(4, '0');
}

function hex2(n: number): string {
  return Math.max(0, Math.min(0xff, Math.floor(n))).toString(16).padStart(2, '0');
}

function bdfString(domain: number, bus: number, fn = 0): string {
  return `${hex4(domain)}:${hex2(bus)}:00.${fn}`;
}

function clampInt(v: number | undefined, def: number, min: number, max: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : def;
  return Math.max(min, Math.min(max, n));
}

function clampNum(v: number | undefined, def: number, min: number, max: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : def;
  return Math.max(min, Math.min(max, n));
}

function pcieGt(gen: number): number {
  switch (gen) {
    case 3: return 8;
    case 4: return 16;
    case 5: return 32;
    case 6: return 64;
    case 7: return 128;
    default: return 32;
  }
}

/** PCIe raw per-direction Gb/s = GT/s * lanes (Gen6 64 GT/s PAM4 already equals 64 Gb/s/lane). */
function pcieRawGbps(gen: number, lanes: number): number {
  return pcieGt(gen) * lanes;
}

/** NVLink per-link per-direction rate in Gb/s: Gen4 = 25 GB/s = 200 Gb/s, Gen5 = 50 GB/s = 400 Gb/s. */
function nvlinkPerLaneGbps(gen: number): number {
  switch (gen) {
    case 3: return 100;
    case 4: return 200;
    case 5: return 400;
    case 6: return 800;
    default: return 200;
  }
}

function normPcieGen(g: number | undefined, def: 4 | 5 | 6 | 7 = 5): 4 | 5 | 6 | 7 {
  return g === 4 || g === 5 || g === 6 || g === 7 ? g : def;
}

function normNvGen(g: number | undefined, def: 4 | 5 | 6 = 4): 4 | 5 | 6 {
  return g === 4 || g === 5 || g === 6 ? g : def;
}

function fmtSpeed(speed: number): string {
  const r = Math.round(speed * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function ipPrefix24(ip: string): string {
  const parts = ip.split('.');
  if (parts.length !== 4) return ip || '0.0.0.0';
  return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
}

function parseIpOctets(ip: string): number[] {
  return ip.split('.').map((s) => Number.parseInt(s, 10)).map((n) => (Number.isFinite(n) ? n : 0));
}

function gpuMemoryForModel(model: string): number {
  if (model.includes('B200') || model.includes('GB200') || model.includes('B300')) return 192;
  if (model.includes('H200')) return 141;
  return 80;
}

function nicModelForSpeed(speed: number, fabric: FabricKind): string {
  if (speed >= 800) {
    return fabric === 'ib' ? 'NVIDIA ConnectX-8 800G IB/SuperNIC' : 'NVIDIA ConnectX-8 800G SuperNIC';
  }
  if (fabric === 'ib') return `NVIDIA ConnectX-7 ${fmtSpeed(speed)}G IB HCA`;
  if (fabric === 'uet') return `UEC SuperNIC ${fmtSpeed(speed)}G`;
  return `NVIDIA ConnectX-7 ${fmtSpeed(speed)}G RoCE NIC`;
}

/* ============================== Deep clone & Builder ============================== */

function cloneTopology(t: Topology): Topology {
  return {
    id: t.id,
    name: t.name,
    hosts: t.hosts.map((h) => ({ ...h, pos: { ...h.pos } })),
    devices: t.devices.map((d) => ({ ...d, pos: { ...d.pos } })),
    links: t.links.map((l) => ({ ...l })),
    policy: { ...t.policy },
  };
}

class Builder {
  topology: Topology;
  private kindSeq = new Map<string, number>();
  private linkSeq = 0;
  private hostSeq = 0;
  private nextLid = 1;
  private usedLids = new Set<number>();
  private usedIps = new Set<string>();

  constructor(topology: Topology) {
    this.topology = topology;
    for (const d of topology.devices) {
      if (d.lid > 0 && d.lid !== 0xffff) this.usedLids.add(d.lid);
      if (d.ip) this.usedIps.add(d.ip);
      const m = /^(.*?)-(\d+)$/.exec(d.id);
      if (m) {
        const prev = this.kindSeq.get(m[1]) ?? 0;
        this.kindSeq.set(m[1], Math.max(prev, Number.parseInt(m[2], 10)));
      }
    }
    this.hostSeq = topology.hosts.length;
    for (const h of topology.hosts) {
      const m = /^host-(\d+)$/.exec(h.id);
      if (m) this.hostSeq = Math.max(this.hostSeq, Number.parseInt(m[1], 10));
    }
    for (const l of topology.links) {
      const m = /^link-(\d+)$/.exec(l.id);
      if (m) this.linkSeq = Math.max(this.linkSeq, Number.parseInt(m[1], 10));
    }
  }

  allocLid(): number {
    while (this.usedLids.has(this.nextLid) || this.nextLid >= 0xfffe) this.nextLid++;
    const lid = this.nextLid++;
    this.usedLids.add(lid);
    return lid;
  }

  allocIp(third: number, fourth: number, prefixA = 10, prefixB = 10): string {
    let t = Math.max(0, Math.min(254, Math.floor(third)));
    let f = Math.max(1, Math.min(254, Math.floor(fourth)));
    while (this.usedIps.has(`${prefixA}.${prefixB}.${t}.${f}`)) {
      f++;
      if (f > 254) {
        f = 1;
        t = (t + 1) % 255;
        if (t === 255) t = 1;
      }
    }
    const ip = `${prefixA}.${prefixB}.${t}.${f}`;
    this.usedIps.add(ip);
    return ip;
  }

  addHost(label: string, model: string, formFactor: TopologyHost['formFactor'], numaNodes: number, accent?: string): TopologyHost {
    this.hostSeq++;
    const host: TopologyHost = {
      id: `host-${this.hostSeq}`,
      label,
      model,
      formFactor,
      pos: { x: 0, z: 0 },
      numaNodes,
      ...(accent ? { accent } : {}),
    };
    this.topology.hosts.push(host);
    return host;
  }

  addDevice(spec: {
    kind: DeviceKind;
    label: string;
    hostId: string | null;
    model?: string;
    numa?: number;
    rail?: number;
    nvlinkGen?: 0 | 3 | 4 | 5 | 6;
    pcieGen?: 4 | 5 | 6 | 7;
    pcieLanes?: 8 | 16;
    memoryGb?: number;
    speedForRole?: number;
    lid?: number;
    ip?: string;
    portCount?: number;
    cost?: number;
  }): Device {
    const next = (this.kindSeq.get(spec.kind) ?? 0) + 1;
    this.kindSeq.set(spec.kind, next);
    let id = `${spec.kind}-${next}`;
    while (this.topology.devices.some((d) => d.id === id)) {
      const n = (this.kindSeq.get(spec.kind) ?? next) + 1;
      this.kindSeq.set(spec.kind, n);
      id = `${spec.kind}-${n}`;
    }
    const seed = `${this.topology.id}:${id}:${spec.label}`;
    const guid = guidFor(seed);
    const speed = spec.speedForRole ?? 400;
    const model = spec.model ?? makeDeviceLabel(spec.kind, this.topology.policy.fabric);
    const isLeaf = spec.kind === 'ibLeaf' || spec.kind === 'ethLeaf';
    const isSpine = spec.kind === 'ibSpine' || spec.kind === 'ethSpine';
    const dev: Device = {
      id,
      label: spec.label,
      kind: spec.kind,
      hostId: spec.hostId,
      numa: spec.numa ?? 0,
      rail: spec.rail ?? 0,
      pos: { x: 0, y: 0.6, z: 0 },
      model,
      guid,
      lid: spec.lid ?? 0,
      gid: gidFor(guid),
      ip: spec.ip ?? '',
      mac: macFor(seed),
      qpBase: 0x1000 + (next + this.topology.devices.length) * 64,
      nvlinkGen: spec.nvlinkGen ?? (spec.kind === 'nvSwitch' ? 4 : 0),
      pcieGen: spec.pcieGen ?? 5,
      pcieLanes: spec.pcieLanes ?? 16,
      memoryGb: spec.memoryGb ?? (spec.kind === 'gpu' ? gpuMemoryForModel(model) : spec.kind === 'cpu' ? 512 : 0),
      nicRole: spec.kind === 'nic' ? (speed >= 800 ? 'supernic' : 'hca') : 'none',
      sharpCapable: spec.kind === 'ibLeaf' || spec.kind === 'ibSpine',
      atsCapable: spec.kind === 'nic',
      enabled: true,
      portCount: spec.portCount ?? (spec.kind === 'pcieSwitch' ? 10 : isExternalSwitch(spec.kind) ? 64 : spec.kind === 'nic' ? 1 : 0),
      cost: spec.cost ?? (isLeaf ? 22 : isSpine ? 34 : 0),
    };
    this.topology.devices.push(dev);
    return dev;
  }

  addLink(spec: {
    a: string;
    b: string;
    medium: LinkMedium;
    speedGbps: number;
    lanes?: number;
    pcieGen?: 4 | 5 | 6 | 7;
    nvlinkGen?: 4 | 5 | 6;
    layer: Link['layer'];
    tier?: number;
    mtuBytes?: number;
    priority?: number;
    label?: string;
  }): Link {
    this.linkSeq++;
    let id = `link-${this.linkSeq}`;
    while (this.topology.links.some((l) => l.id === id)) {
      this.linkSeq++;
      id = `link-${this.linkSeq}`;
    }
    const policy = this.topology.policy;
    const isIb = spec.medium === 'ib';
    const isEth = spec.medium === 'eth';
    const link: Link = {
      id,
      a: spec.a,
      b: spec.b,
      medium: spec.medium,
      speedGbps: Math.max(1, spec.speedGbps),
      lanes: spec.lanes ?? (spec.medium === 'pcie' ? 16 : 1),
      mpsBytes: 256,
      mtuBytes: spec.mtuBytes ?? (isIb ? policy.ibMtu : isEth ? policy.ethMtu : 4096),
      status: 'up',
      health: 1,
      ber: isIb || isEth ? 1e-12 : 1e-15,
      priority: spec.priority ?? (isEth ? policy.pfcPriority : 0),
      vl: 0,
      layer: spec.layer,
      tier: spec.tier ?? 0,
      ...(spec.pcieGen ? { pcieGen: spec.pcieGen } : {}),
      ...(spec.nvlinkGen ? { nvlinkGen: spec.nvlinkGen } : {}),
      ...(spec.label ? { label: spec.label } : {}),
    };
    this.topology.links.push(link);
    return link;
  }

  allocSwitchIp(): string {
    // Switch management / router IDs live in 10.250.x.y so they never collide with 10.10.x.y NIC IPs.
    return this.allocIp(1 + (this.topology.devices.length % 200), 1 + (this.topology.devices.length % 200), 10, 250);
  }
}

/** Assign globally unique PCIe BDFs per PCIe segment/domain rooted at each CPU. */
function assignBdfs(topology: Topology): void {
  const adj = new Map<string, { to: string }[]>();
  for (const d of topology.devices) {
    if (isPcieDeviceKind(d.kind)) adj.set(d.id, []);
  }
  for (const l of topology.links) {
    if (l.medium !== 'pcie') continue;
    if (adj.has(l.a) && adj.has(l.b)) {
      adj.get(l.a)!.push({ to: l.b });
      adj.get(l.b)!.push({ to: l.a });
    }
  }
  const assigned = new Set<string>();
  const usedBdfs = new Set<string>();
  let domainCounter = 0;

  const runTree = (rootId: string, rootBus: number, domain: number) => {
    const queue: { id: string; bus: number }[] = [{ id: rootId, bus: rootBus }];
    let nextBus = Math.max(1, rootBus + 1);
    assigned.add(rootId);
    const rootDev = topology.devices.find((d) => d.id === rootId);
    if (rootDev) {
      let bdf = bdfString(domain, rootBus, 0);
      while (usedBdfs.has(bdf)) bdf = bdfString(domain, nextBus++, 0);
      rootDev.bdf = bdf;
      usedBdfs.add(bdf);
    }
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const e of adj.get(cur.id) ?? []) {
        if (assigned.has(e.to)) continue;
        assigned.add(e.to);
        const dev = topology.devices.find((d) => d.id === e.to);
        if (dev) {
          let bus = nextBus;
          let bdf = bdfString(domain, bus, 0);
          while ((usedBdfs.has(bdf) || bus > 0xff) && domain < 0xffff) {
            bus++;
            if (bus > 0xff) {
              domain++;
              bus = 1;
            }
            bdf = bdfString(domain, bus, 0);
          }
          nextBus = bus + 1;
          dev.bdf = bdf;
          usedBdfs.add(bdf);
        }
        queue.push({ id: e.to, bus: 0 });
      }
    }
  };

  // Prefer one domain per CPU-rooted PCIe tree.
  const cpuIds = topology.devices
    .filter((d) => d.kind === 'cpu')
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((d) => d.id);
  for (const cpuId of cpuIds) {
    if (assigned.has(cpuId)) continue;
    const domain = domainCounter++;
    runTree(cpuId, 0, domain);
  }
  // Remaining PCIe nodes (orphan switches/endpoints not under a CPU) get their own domain.
  for (const id of adj.keys()) {
    if (!assigned.has(id)) {
      const domain = domainCounter++;
      runTree(id, 0, domain);
    }
  }
}

function inferNicSpeed(topology: Topology, nic: Device): number {
  let found = 0;
  for (const l of topology.links) {
    if (l.a !== nic.id && l.b !== nic.id) continue;
    if (isNetworkMedium(l.medium)) {
      found = Math.max(found, l.speedGbps);
    }
  }
  if (found > 0) return found;
  const m = /(\d+(?:\.\d+)?)\s*G\b/i.exec(nic.model);
  if (m) {
    const v = Number.parseFloat(m[1]);
    if (v >= 10 && v <= 6400) return v;
  }
  return 400;
}

function isFabricNetworkLink(topology: Topology, l: Link, devMap?: Map<string, Device>): boolean {
  if (!isNetworkMedium(l.medium)) return false;
  if (l.layer === 'fabric-down' || l.layer === 'fabric-up' || l.layer === 'peer') return true;
  const map = devMap ?? new Map(topology.devices.map((d) => [d.id, d]));
  const a = map.get(l.a);
  const b = map.get(l.b);
  if (!a || !b) return false;
  return isExternalSwitch(a.kind) || isExternalSwitch(b.kind);
}

/* ============================== Internal server & fabric builders ============================== */

interface ServerBuildOptions {
  gpuCount: number;
  cpuCount?: number;
  pcieSwitchCount?: number;
  nvSwitchCount?: number;
  nvlinkGen?: 4 | 5 | 6;
  nvlinkLanes?: number[];
  gpuNvlinkGen?: 0 | 4 | 5 | 6;
  pcieGen?: 4 | 5 | 6 | 7;
  nicCount: number;
  nicSpeed: number;
  gpuModel?: string;
  cpuModel?: string;
  nicPlacement?: 'paired' | 'alternating';
  ipMode?: 'rail' | 'shared-1';
  cpuMemoryGb?: number;
}

function defaultNvLanes(n: number, gen: number): number[] {
  if (n === 4 && gen === 4) return [5, 4, 5, 4];
  if (n === 2 && gen >= 5) return [9, 9];
  if (n <= 0) return [];
  const base = Math.floor(18 / n);
  const rem = 18 % n;
  return Array.from({ length: n }, (_, i) => Math.max(1, base + (i < rem ? 1 : 0)));
}

function buildServerInternal(b: Builder, host: TopologyHost, opts: ServerBuildOptions): Device[] {
  const gpuCount = opts.gpuCount;
  const cpuCount = opts.cpuCount ?? 2;
  const swCount = opts.pcieSwitchCount ?? (gpuCount >= 8 ? 4 : 2);
  const pcieGen = normPcieGen(opts.pcieGen, 5);
  const nvSwitchCount = opts.nvSwitchCount ?? 0;
  const nvlinkGen = normNvGen(opts.nvlinkGen, 4);
  const ib = isIbFabric(b.topology.policy.fabric);
  const hostIndex = b.topology.hosts.indexOf(host);
  const pcieSpeed = pcieRawGbps(pcieGen, 16);

  const cpus: Device[] = [];
  for (let i = 0; i < cpuCount; i++) {
    cpus.push(b.addDevice({
      kind: 'cpu',
      label: `CPU${i}`,
      hostId: host.id,
      model: opts.cpuModel ?? 'Intel Xeon / AMD EPYC (Dual Socket)',
      numa: i % Math.max(1, host.numaNodes),
      pcieGen,
      memoryGb: opts.cpuMemoryGb ?? 512,
      ip: b.allocIp(240, 1 + ((hostIndex * 4 + i) % 250)),
    }));
  }
  for (let i = 1; i < cpus.length; i++) {
    b.addLink({
      a: cpus[i - 1].id,
      b: cpus[i].id,
      medium: 'smp',
      speedGbps: 512,
      lanes: 1,
      layer: 'internal',
      tier: 0,
      label: 'UPI / xGMI 512G',
    });
  }

  const switches: Device[] = [];
  for (let s = 0; s < swCount; s++) {
    const cpuIdx = Math.min(cpuCount - 1, Math.floor((s * cpuCount) / Math.max(1, swCount)));
    const owner = cpus[cpuIdx];
    const sw = b.addDevice({
      kind: 'pcieSwitch',
      label: `PCIeSW${s}`,
      hostId: host.id,
      model: `PCIe Gen${pcieGen} Switch`,
      numa: owner.numa,
      pcieGen,
      portCount: 10,
    });
    switches.push(sw);
    b.addLink({
      a: owner.id,
      b: sw.id,
      medium: 'pcie',
      speedGbps: pcieSpeed,
      lanes: 16,
      pcieGen,
      layer: 'internal',
      tier: 0,
      label: `PCIe Gen${pcieGen} x16 上联`,
    });
  }

  const gpus: Device[] = [];
  const gpuModel = opts.gpuModel ?? (nvSwitchCount > 0 || opts.gpuNvlinkGen ? 'NVIDIA H100 SXM5 80GB' : 'NVIDIA H100 PCIe 80GB');
  const gpuNvGen = opts.gpuNvlinkGen !== undefined
    ? opts.gpuNvlinkGen
    : (nvSwitchCount > 0 ? nvlinkGen : 0);
  for (let g = 0; g < gpuCount; g++) {
    const swIdx = swCount > 0 ? Math.min(swCount - 1, Math.floor((g * swCount) / Math.max(1, gpuCount))) : -1;
    const parent = swIdx >= 0 ? switches[swIdx] : cpus[Math.min(cpus.length - 1, Math.floor((g * cpuCount) / Math.max(1, gpuCount)))];
    const gpu = b.addDevice({
      kind: 'gpu',
      label: `GPU${g}`,
      hostId: host.id,
      model: gpuModel,
      numa: parent.numa,
      rail: nicCountMod(g, opts.nicCount),
      nvlinkGen: gpuNvGen as 0 | 3 | 4 | 5 | 6,
      pcieGen,
      memoryGb: gpuMemoryForModel(gpuModel),
    });
    gpus.push(gpu);
    b.addLink({
      a: parent.id,
      b: gpu.id,
      medium: 'pcie',
      speedGbps: pcieSpeed,
      lanes: 16,
      pcieGen,
      layer: 'internal',
      tier: 0,
      label: `PCIe Gen${pcieGen} x16`,
    });
  }

  const nics: Device[] = [];
  for (let i = 0; i < opts.nicCount; i++) {
    const rail = i;
    let swIdx = -1;
    if (swCount > 0) {
      if (opts.nicPlacement === 'alternating') {
        swIdx = i % swCount;
      } else if (opts.nicCount === gpuCount) {
        swIdx = Math.min(swCount - 1, Math.floor((i * swCount) / Math.max(1, gpuCount)));
      } else {
        swIdx = i % swCount;
      }
    }
    const parent = swIdx >= 0 ? switches[swIdx] : cpus[i % cpus.length];
    const third = opts.ipMode === 'shared-1' ? 1 : (rail % 200) + 1;
    const fourth = opts.ipMode === 'shared-1' ? (hostIndex * opts.nicCount + i + 1) : (hostIndex + 1);
    const nic = b.addDevice({
      kind: 'nic',
      label: `NIC${i}`,
      hostId: host.id,
      model: nicModelForSpeed(opts.nicSpeed, b.topology.policy.fabric),
      numa: parent.numa,
      rail,
      pcieGen,
      speedForRole: opts.nicSpeed,
      lid: ib ? b.allocLid() : 0,
      ip: b.allocIp(third, fourth),
    });
    nics.push(nic);
    b.addLink({
      a: parent.id,
      b: nic.id,
      medium: 'pcie',
      speedGbps: pcieSpeed,
      lanes: 16,
      pcieGen,
      layer: 'internal',
      tier: 0,
      label: `PCIe Gen${pcieGen} x16`,
    });
  }

  if (nvSwitchCount > 0) {
    const lanesPer = opts.nvlinkLanes ?? defaultNvLanes(nvSwitchCount, nvlinkGen);
    for (let s = 0; s < nvSwitchCount; s++) {
      const nvs = b.addDevice({
        kind: 'nvSwitch',
        label: `NVSwitch${s}`,
        hostId: host.id,
        model: `NVLink${nvlinkGen} NVSwitch`,
        numa: s % Math.max(1, host.numaNodes),
        nvlinkGen,
        portCount: 64,
      });
      for (let g = 0; g < gpus.length; g++) {
        const lanes = lanesPer[s] ?? 4;
        b.addLink({
          a: gpus[g].id,
          b: nvs.id,
          medium: 'nvlink',
          speedGbps: lanes * nvlinkPerLaneGbps(nvlinkGen),
          lanes,
          nvlinkGen: nvlinkGen as 4 | 5 | 6,
          layer: 'internal',
          tier: 0,
          label: `NVLink${nvlinkGen} ×${lanes}`,
        });
      }
    }
  }

  return nics;
}

function nicCountMod(g: number, nicCount: number): number {
  return nicCount > 0 ? g % nicCount : g;
}

function attachSingleLeaf(
  b: Builder,
  nics: Device[],
  leafKind: 'ibLeaf' | 'ethLeaf',
  label: string,
  nicSpeed: (nic: Device) => number,
): Device {
  const policy = b.topology.policy;
  const isIb = leafKind === 'ibLeaf';
  const leaf = b.addDevice({
    kind: leafKind,
    label,
    hostId: null,
    model: isIb ? 'NVIDIA Quantum-2 NDR IB Leaf (SHARP capable)' : '51.2T RoCEv2 Ethernet Leaf (Tomahawk/ Spectrum)',
    lid: isIb ? b.allocLid() : 0,
    ip: isIb ? '' : b.allocSwitchIp(),
    portCount: 64,
    cost: 22,
  });
  for (const nic of nics) {
    const sp = nicSpeed(nic);
    b.addLink({
      a: nic.id,
      b: leaf.id,
      medium: isIb ? 'ib' : 'eth',
      speedGbps: sp,
      lanes: 1,
      layer: 'fabric-down',
      tier: 1,
      mtuBytes: isIb ? policy.ibMtu : policy.ethMtu,
      priority: isIb ? 0 : policy.pfcPriority,
      label: `${fmtSpeed(sp)}G ${isIb ? 'IB' : 'RoCE'}`,
    });
  }
  return leaf;
}

interface ClosFabricOptions {
  nics: Device[];
  medium: 'ib' | 'eth';
  oversubscription: number;
  leafRadix: number;
  grouping: 'balanced' | 'rail';
  connectSpines: boolean;
  getNicSpeed: (nic: Device) => number;
  speedOverride?: number;
  fixedSpines?: number;
}

function buildClosFabric(b: Builder, cfg: ClosFabricOptions): { leaves: Device[]; spines: Device[] } {
  const policy = b.topology.policy;
  const isIb = cfg.medium === 'ib';
  const leafKind: DeviceKind = isIb ? 'ibLeaf' : 'ethLeaf';
  const spineKind: DeviceKind = isIb ? 'ibSpine' : 'ethSpine';
  const oversub = clampNum(cfg.oversubscription, 1, 1, 64);
  const radix = clampInt(cfg.leafRadix, 64, 4, 512);
  const maxDown = Math.max(1, Math.min(radix - 1, Math.floor((radix * oversub) / (1 + oversub)) || Math.floor(radix / 2)));

  interface LeafGroup { nics: Device[]; rail: number; label: string }
  const groups: LeafGroup[] = [];

  if (cfg.grouping === 'rail') {
    const byRail = new Map<number, Device[]>();
    for (const n of cfg.nics) {
      const arr = byRail.get(n.rail) ?? [];
      arr.push(n);
      byRail.set(n.rail, arr);
    }
    const rails = Array.from(byRail.keys()).sort((a, c) => a - c);
    for (const r of rails) {
      const arr = byRail.get(r)!;
      const chunks = Math.max(1, Math.ceil(arr.length / maxDown));
      for (let c = 0; c < chunks; c++) {
        const slice = arr.slice(c * maxDown, (c + 1) * maxDown);
        groups.push({
          nics: slice,
          rail: r,
          label: chunks === 1 ? `RailLeaf-${r}` : `RailLeaf-${r}-${c + 1}`,
        });
      }
    }
  } else {
    const total = cfg.nics.length;
    let desiredL = Math.max(2, Math.ceil(total / 4));
    desiredL = Math.max(desiredL, Math.ceil(total / maxDown));
    desiredL = Math.max(1, Math.min(total, desiredL, 32));
    const dSize = Math.max(1, Math.min(maxDown, Math.ceil(total / desiredL)));
    for (let i = 0, k = 0; i < total; i += dSize, k++) {
      groups.push({ nics: cfg.nics.slice(i, i + dSize), rail: -1, label: `Leaf-${k}` });
    }
  }

  const leaves: Device[] = [];
  const leafDownBw: number[] = [];
  for (const g of groups) {
    if (g.nics.length === 0) continue;
    const leaf = b.addDevice({
      kind: leafKind,
      label: g.label,
      hostId: null,
      model: isIb ? 'NVIDIA Quantum-2 NDR IB Leaf (SHARP capable)' : '51.2T RoCEv2 Ethernet Leaf',
      rail: g.rail,
      lid: isIb ? b.allocLid() : 0,
      ip: isIb ? '' : b.allocSwitchIp(),
      portCount: radix,
      cost: 22,
    });
    leaves.push(leaf);
    let downBw = 0;
    for (const nic of g.nics) {
      const sp = cfg.speedOverride ?? cfg.getNicSpeed(nic);
      downBw += sp;
      b.addLink({
        a: nic.id,
        b: leaf.id,
        medium: cfg.medium,
        speedGbps: sp,
        lanes: 1,
        layer: 'fabric-down',
        tier: 1,
        mtuBytes: isIb ? policy.ibMtu : policy.ethMtu,
        priority: isIb ? 0 : policy.pfcPriority,
        label: `${fmtSpeed(sp)}G ${isIb ? 'IB' : 'RoCE'}`,
      });
    }
    leafDownBw.push(downBw);
  }

  const spines: Device[] = [];
  if (cfg.connectSpines && leaves.length > 0) {
    const totalNicBw = cfg.nics.reduce((acc, n) => acc + (cfg.speedOverride ?? cfg.getNicSpeed(n)), 0);
    const avgLeafDown = totalNicBw / Math.max(1, leaves.length);
    const sCount = cfg.fixedSpines !== undefined
      ? Math.max(1, Math.min(16, Math.floor(cfg.fixedSpines)))
      : clampInt(Math.ceil((cfg.nics.length || 1) / 16), 2, 2, 8);
    // Use downlink-derived uplink budget so Σuplink = Σdownlink / oversubscription exactly.
    void avgLeafDown;
    for (let s = 0; s < sCount; s++) {
      spines.push(b.addDevice({
        kind: spineKind,
        label: `Spine-${s}`,
        hostId: null,
        model: isIb ? 'NVIDIA Quantum-2 NDR IB Spine (SHARP capable)' : '51.2T RoCEv2 Ethernet Spine',
        rail: -1,
        lid: isIb ? b.allocLid() : 0,
        ip: isIb ? '' : b.allocSwitchIp(),
        portCount: Math.max(radix, leaves.length),
        cost: 34,
      }));
    }
    for (let li = 0; li < leaves.length; li++) {
      const upTarget = leafDownBw[li] / oversub;
      const perLink = upTarget / sCount;
      for (let s = 0; s < spines.length; s++) {
        b.addLink({
          a: leaves[li].id,
          b: spines[s].id,
          medium: cfg.medium,
          speedGbps: perLink,
          lanes: 1,
          layer: 'fabric-up',
          tier: 2,
          mtuBytes: isIb ? policy.ibMtu : policy.ethMtu,
          priority: isIb ? 0 : policy.pfcPriority,
          label: `${fmtSpeed(perLink)}G uplink`,
        });
      }
    }
  }
  return { leaves, spines };
}

/* ============================== Presets ============================== */

const PRESET_ALIASES: Record<string, string> = {
  'hgx-h100': 'hgx-h100-single',
  'h100': 'hgx-h100-single',
  'h100-sxm': 'hgx-h100-single',
  'hgx-h100-sxm': 'hgx-h100-single',
  'single-hgx-h100': 'hgx-h100-single',
  'hgx': 'hgx-h100-single',
  'hgx-b200': 'hgx-b200-single',
  'b200': 'hgx-b200-single',
  'b200-sxm': 'hgx-b200-single',
  'hgx-b200-sxm': 'hgx-b200-single',
  'pcie-4': 'pcie-4-single',
  'pcie4': 'pcie-4-single',
  '4gpu-pcie': 'pcie-4-single',
  'pcie-4-gpu': 'pcie-4-single',
  'dual-socket-pcie': 'dual-socket-pcie-8',
  'pcie-8': 'dual-socket-pcie-8',
  'pcie8': 'dual-socket-pcie-8',
  '8gpu-pcie': 'dual-socket-pcie-8',
  'dual-socket-8': 'dual-socket-pcie-8',
  'nvl72': 'nvl72-rack',
  'gb200': 'nvl72-rack',
  'gb200-nvl72': 'nvl72-rack',
  'nvlink72': 'nvl72-rack',
  '2node-ib': 'two-node-ib',
  'ib-2node': 'two-node-ib',
  'ib-2-node': 'two-node-ib',
  'two-node-infiniband': 'two-node-ib',
  'ib-two-node': 'two-node-ib',
  '2node-roce': 'two-node-roce',
  'roce-2node': 'two-node-roce',
  'roce': 'two-node-roce',
  'roce-two-node': 'two-node-roce',
  'clos-ib': 'cluster-ib-clos',
  'ib-clos': 'cluster-ib-clos',
  'fat-tree': 'cluster-ib-clos',
  'ib-fat-tree': 'cluster-ib-clos',
  'clos-roce': 'cluster-roce-clos',
  'roce-clos': 'cluster-roce-clos',
  'rocev2-clos': 'cluster-roce-clos',
  'rail': 'cluster-roce-rail',
  'rail-optimized': 'cluster-roce-rail',
  'roce-rail': 'cluster-roce-rail',
  'rail-clos': 'cluster-roce-rail',
  'bare': 'bare-servers',
  'servers': 'bare-servers',
  'diy': 'bare-servers',
  'bare-metal-servers': 'bare-servers',
};

const KNOWN_PRESETS = new Set([
  'hgx-h100-single', 'hgx-b200-single', 'pcie-4-single', 'dual-socket-pcie-8',
  'nvl72-rack', 'two-node-ib', 'two-node-roce', 'cluster-ib-clos',
  'cluster-roce-clos', 'cluster-roce-rail', 'bare-servers',
]);

export function createPreset(presetId: string, params?: Partial<PresetParams>): Topology {
  const rawKey = String(presetId || '').trim().toLowerCase();
  const canonical = KNOWN_PRESETS.has(rawKey) ? rawKey : (PRESET_ALIASES[rawKey] ?? 'hgx-h100-single');
  const p = params ?? {};
  const paramKey = hash32(JSON.stringify({
    n: p.nodeCount, g: p.gpusPerNode, nic: p.nicsPerNode, s: p.networkSpeedGbps,
    o: p.oversubscription, f: p.formFactor, pg: p.pcieGen, ng: p.nvlinkGen, r: p.leafRadix,
  })).toString(36);

  const isRocePreset = canonical === 'two-node-roce' || canonical === 'cluster-roce-clos'
    || canonical === 'cluster-roce-rail' || canonical === 'bare-servers';
  const fabric: FabricKind = isRocePreset ? 'rocev2' : 'ib';
  const policy = defaultPolicy(fabric);
  if (fabric !== 'ib') {
    policy.smEnabled = false;
    policy.sharp = false;
    policy.routing = 'ecmp';
  }

  const topology: Topology = {
    id: `preset-${canonical}-${paramKey}`,
    name: canonical,
    hosts: [],
    devices: [],
    links: [],
    policy,
  };
  const b = new Builder(topology);
  const pcieGenDefault: 4 | 5 | 6 | 7 = canonical === 'hgx-b200-single' ? 6 : 5;
  const pcieGen = normPcieGen(p.pcieGen, pcieGenDefault);

  switch (canonical) {
    case 'hgx-h100-single': {
      topology.name = 'HGX H100 单机（8×SXM + 4×NVSwitch + 8×400G IB）';
      const gpuCount = clampInt(p.gpusPerNode, 8, 1, 32);
      const nicCount = clampInt(p.nicsPerNode, gpuCount, 1, 64);
      const nicSpeed = clampNum(p.networkSpeedGbps, 400, 10, 3200);
      const host = b.addHost('Node-0 · HGX H100', 'NVIDIA HGX H100 SXM', 'sxm', 2);
      const nvCount = gpuCount <= 2 ? 2 : 4;
      const nics = buildServerInternal(b, host, {
        gpuCount, nicCount, nicSpeed, pcieGen, cpuCount: 2, pcieSwitchCount: 4,
        nvSwitchCount: nvCount, nvlinkGen: normNvGen(p.nvlinkGen, 4), nvlinkLanes: defaultNvLanes(nvCount, normNvGen(p.nvlinkGen, 4)),
        gpuModel: 'NVIDIA H100 SXM5 80GB',
      });
      attachSingleLeaf(b, nics, 'ibLeaf', 'IB-Leaf-0', () => nicSpeed);
      break;
    }
    case 'hgx-b200-single': {
      topology.name = 'HGX B200 单机（8×SXM + 2×NVSwitch + 8×800G）';
      const gpuCount = clampInt(p.gpusPerNode, 8, 1, 32);
      const nicCount = clampInt(p.nicsPerNode, gpuCount, 1, 64);
      const nicSpeed = clampNum(p.networkSpeedGbps, 800, 10, 3200);
      const host = b.addHost('Node-0 · HGX B200', 'NVIDIA HGX B200 SXM', 'sxm', 2);
      const nics = buildServerInternal(b, host, {
        gpuCount, nicCount, nicSpeed, pcieGen: normPcieGen(p.pcieGen, 6), cpuCount: 2, pcieSwitchCount: 4,
        nvSwitchCount: 2, nvlinkGen: 5, nvlinkLanes: defaultNvLanes(2, 5),
        gpuModel: 'NVIDIA B200 SXM6 192GB',
      });
      attachSingleLeaf(b, nics, 'ibLeaf', 'IB-Leaf-0', () => nicSpeed);
      break;
    }
    case 'pcie-4-single': {
      topology.name = '4-GPU PCIe 单机（双路 NUMA + 4×NIC）';
      const gpuCount = clampInt(p.gpusPerNode, 4, 1, 16);
      const nicCount = clampInt(p.nicsPerNode, 4, 1, 32);
      const nicSpeed = clampNum(p.networkSpeedGbps, 400, 10, 3200);
      const host = b.addHost('Node-0 · PCIe 4-GPU', '4-GPU PCIe Server (Dual Socket)', 'pcie', 2);
      const nics = buildServerInternal(b, host, {
        gpuCount, nicCount, nicSpeed, pcieGen, cpuCount: 2, pcieSwitchCount: 2, nvSwitchCount: 0,
        gpuModel: 'NVIDIA H100 PCIe 80GB', nicPlacement: 'alternating',
      });
      attachSingleLeaf(b, nics, 'ibLeaf', 'IB-Leaf-0', () => nicSpeed);
      break;
    }
    case 'dual-socket-pcie-8': {
      topology.name = '双路 8-GPU 纯 PCIe 单机（无 NVSwitch）';
      const gpuCount = clampInt(p.gpusPerNode, 8, 1, 32);
      const nicCount = clampInt(p.nicsPerNode, 8, 1, 64);
      const nicSpeed = clampNum(p.networkSpeedGbps, 400, 10, 3200);
      const host = b.addHost('Node-0 · PCIe 8-GPU', 'Dual-Socket 8-GPU PCIe Server', 'pcie', 2);
      const nics = buildServerInternal(b, host, {
        gpuCount, nicCount, nicSpeed, pcieGen, cpuCount: 2, pcieSwitchCount: 4, nvSwitchCount: 0,
        gpuModel: 'NVIDIA H100 PCIe 80GB',
      });
      attachSingleLeaf(b, nics, 'ibLeaf', 'IB-Leaf-0', () => nicSpeed);
      break;
    }
    case 'nvl72-rack': {
      topology.name = 'NVLink72 机架（72 GPU 背板全互联 · 2 聚合交换平面）';
      const nodeCount = clampInt(p.nodeCount, 18, 1, 32);
      const gpuPerTray = clampInt(p.gpusPerNode, 4, 1, 8);
      const nicCount = clampInt(p.nicsPerNode, gpuPerTray, 1, 8);
      const nicSpeed = clampNum(p.networkSpeedGbps, 800, 10, 3200);
      const nvGen = normNvGen(p.nvlinkGen, 5);
      const allGpus: Device[] = [];
      for (let n = 0; n < nodeCount; n++) {
        const host = b.addHost(`Tray-${n} · GB200`, gpuPerTray === 4 ? 'GB200 Compute Tray (4 GPU)' : `GB200 Compute Tray (${gpuPerTray} GPU)`, 'tray', 2);
        buildServerInternal(b, host, {
          gpuCount: gpuPerTray, nicCount, nicSpeed,
          pcieGen: normPcieGen(p.pcieGen, 6), cpuCount: 2, pcieSwitchCount: 2,
          nvSwitchCount: 0, gpuNvlinkGen: nvGen,
          gpuModel: 'NVIDIA GB200 (B200 GPU) 192GB',
          cpuModel: 'NVIDIA Grace CPU (72-core ARM)',
        });
        for (const d of topology.devices) {
          if (d.kind === 'gpu' && d.hostId === host.id) {
            d.nvlinkGen = nvGen;
            allGpus.push(d);
          }
        }
      }
      const planes: Device[] = [];
      for (let pl = 0; pl < 2; pl++) {
        planes.push(b.addDevice({
          kind: 'nvSwitch',
          label: `NVL-Plane-${pl}（背板18 ASIC聚合为2平面）`,
          hostId: null,
          model: 'NVLink Switch Plane (9 ASIC 聚合)',
          nvlinkGen: nvGen,
          portCount: 72 * 2,
          lid: 0,
        }));
      }
      const laneRate = nvlinkPerLaneGbps(nvGen);
      for (const gpu of allGpus) {
        for (const plane of planes) {
          b.addLink({
            a: gpu.id,
            b: plane.id,
            medium: 'nvlink',
            speedGbps: 9 * laneRate,
            lanes: 9,
            nvlinkGen: nvGen,
            layer: 'internal',
            tier: 0,
            label: `NVLink${nvGen} 背板平面 ×9（${fmtSpeed(9 * laneRate / 8)}GB/s）`,
          });
        }
      }
      // Scale-out fabric intentionally unconnected by default (info/warn only, DIY scale-out).
      break;
    }
    case 'two-node-ib':
    case 'two-node-roce': {
      const isIb = canonical === 'two-node-ib';
      topology.name = isIb ? '双机 InfiniBand（1 Leaf + SM）' : '双机 RoCEv2（1 Eth Leaf，无 SM）';
      const gpuCount = clampInt(p.gpusPerNode, 4, 1, 16);
      const nicCount = clampInt(p.nicsPerNode, gpuCount, 1, 32);
      const nicSpeed = clampNum(p.networkSpeedGbps, 400, 10, 3200);
      const formFactor = p.formFactor ?? 'sxm';
      for (let n = 0; n < 2; n++) {
        const host = b.addHost(`Node-${n}`, formFactor === 'sxm' ? 'HGX SXM Server' : 'PCIe GPU Server', formFactor, 2);
        buildServerInternal(b, host, {
          gpuCount, nicCount, nicSpeed, pcieGen: normPcieGen(p.pcieGen, 5),
          cpuCount: 2, pcieSwitchCount: gpuCount >= 8 ? 4 : 2,
          nvSwitchCount: formFactor === 'sxm' ? (gpuCount >= 8 ? 4 : 4) : 0,
          nvlinkGen: normNvGen(p.nvlinkGen, 4),
          gpuModel: formFactor === 'sxm' ? 'NVIDIA H100 SXM5 80GB' : 'NVIDIA H100 PCIe 80GB',
          ipMode: isIb ? 'rail' : 'shared-1',
        });
      }
      const nics = topology.devices.filter((d) => d.kind === 'nic');
      if (isIb) {
        attachSingleLeaf(b, nics, 'ibLeaf', 'IB-Leaf-0', () => nicSpeed);
        b.addDevice({
          kind: 'sm', label: 'SM-0 (OpenSM)', hostId: null, model: 'OpenSM Subnet Manager', lid: 0,
        });
      } else {
        attachSingleLeaf(b, nics, 'ethLeaf', 'RoCE-Leaf-0', () => nicSpeed);
        policy.dscp = 26;
        policy.pfcPriority = 3;
        policy.cnpPriority = 6;
      }
      break;
    }
    case 'cluster-ib-clos':
    case 'cluster-roce-clos': {
      const isIb = canonical === 'cluster-ib-clos';
      topology.name = isIb ? '两层 IB Fat-Tree / Clos 集群' : '两层 RoCEv2 Leaf-Spine 集群';
      const nodeCount = clampInt(p.nodeCount, 4, 2, 16);
      const gpuCount = clampInt(p.gpusPerNode, 4, 1, 8);
      const nicCount = clampInt(p.nicsPerNode, gpuCount, 1, 16);
      const nicSpeed = clampNum(p.networkSpeedGbps, 400, 10, 3200);
      const oversub = clampNum(p.oversubscription, 1, 1, 32);
      for (let n = 0; n < nodeCount; n++) {
        const host = b.addHost(`Node-${n}`, 'HGX SXM Server', 'sxm', 2);
        buildServerInternal(b, host, {
          gpuCount, nicCount, nicSpeed, pcieGen,
          cpuCount: 2, pcieSwitchCount: gpuCount >= 8 ? 4 : 2,
          nvSwitchCount: 4, nvlinkGen: 4, nvlinkLanes: [5, 4, 5, 4],
          gpuModel: 'NVIDIA H100 SXM5 80GB',
        });
      }
      if (!isIb) policy.routing = 'ecmp';
      buildClosFabric(b, {
        nics: topology.devices.filter((d) => d.kind === 'nic'),
        medium: isIb ? 'ib' : 'eth',
        oversubscription: oversub,
        leafRadix: clampInt(p.leafRadix, 64, 8, 512),
        grouping: 'balanced',
        connectSpines: true,
        getNicSpeed: () => nicSpeed,
      });
      if (isIb) {
        b.addDevice({ kind: 'sm', label: 'SM-0 (OpenSM)', hostId: null, model: 'OpenSM Subnet Manager', lid: 0 });
      }
      break;
    }
    case 'cluster-roce-rail': {
      topology.name = 'RoCEv2 Rail-optimized（按轨接入 + Spine 跨轨）';
      const nodeCount = clampInt(p.nodeCount, 4, 2, 16);
      const gpuCount = clampInt(p.gpusPerNode, 4, 1, 8);
      const nicCount = clampInt(p.nicsPerNode, gpuCount, 1, 16);
      const nicSpeed = clampNum(p.networkSpeedGbps, 400, 10, 3200);
      const oversub = clampNum(p.oversubscription, 1, 1, 32);
      for (let n = 0; n < nodeCount; n++) {
        const host = b.addHost(`Node-${n}`, 'Rail-optimized HGX Server', 'sxm', 2);
        buildServerInternal(b, host, {
          gpuCount, nicCount, nicSpeed, pcieGen: 5,
          cpuCount: 2, pcieSwitchCount: gpuCount >= 8 ? 4 : 2,
          nvSwitchCount: 4, nvlinkGen: 4, nvlinkLanes: [5, 4, 5, 4],
          gpuModel: 'NVIDIA H100 SXM5 80GB',
        });
      }
      buildClosFabric(b, {
        nics: topology.devices.filter((d) => d.kind === 'nic'),
        medium: 'eth',
        oversubscription: oversub,
        leafRadix: Math.max(clampInt(p.leafRadix, 64, 8, 512), nodeCount + 2),
        grouping: 'rail',
        connectSpines: true,
        fixedSpines: 2,
        getNicSpeed: () => nicSpeed,
      });
      break;
    }
    case 'bare-servers': {
      topology.name = '裸服务器集群（DIY 骨干网络）';
      const nodeCount = clampInt(p.nodeCount, 8, 1, 32);
      const gpuCount = clampInt(p.gpusPerNode, 4, 1, 16);
      const nicCount = clampInt(p.nicsPerNode, gpuCount, 1, 16);
      const nicSpeed = clampNum(p.networkSpeedGbps, 400, 10, 3200);
      const formFactor = p.formFactor ?? 'sxm';
      const extraFabric = (p as PresetParams & { fabric?: FabricKind }).fabric;
      if (extraFabric === 'ib' || extraFabric === 'rocev2' || extraFabric === 'rocev1' || extraFabric === 'uet') {
        policy.fabric = extraFabric;
        policy.smEnabled = extraFabric === 'ib';
      }
      for (let n = 0; n < nodeCount; n++) {
        const host = b.addHost(`Node-${n}`, formFactor === 'sxm' ? 'HGX SXM Bare Server' : 'PCIe Bare Server', formFactor, 2);
        buildServerInternal(b, host, {
          gpuCount, nicCount, nicSpeed, pcieGen: normPcieGen(p.pcieGen, 5),
          cpuCount: 2, pcieSwitchCount: gpuCount >= 8 ? 4 : 2,
          nvSwitchCount: formFactor === 'sxm' ? 4 : 0,
          nvlinkGen: normNvGen(p.nvlinkGen, 4),
          gpuModel: formFactor === 'sxm' ? 'NVIDIA H100 SXM5 80GB' : 'NVIDIA H100 PCIe 80GB',
        });
      }
      // Deliberately NO external switches and NO external links: DIY backbone sandbox.
      break;
    }
    default:
      break;
  }

  topology.policy.nvls = topology.devices.some((d) => d.kind === 'nvSwitch');
  assignBdfs(topology);
  // Prefix internal component labels with short host tag on multi-host topologies (S1·GPU0, S1·NIC0)
  // so flow endpoints, dropdowns and 3D badges never show ambiguous "GPU0 -> GPU0" across servers.
  if (topology.hosts.length > 1) {
    const hostIdxMap = new Map(topology.hosts.map((h, i) => [h.id, i + 1]));
    for (const d of topology.devices) {
      if (!d.hostId || d.label.includes('·')) continue;
      const hn = hostIdxMap.get(d.hostId);
      if (hn) d.label = `S${hn}·${d.label}`;
    }
  }
  return layoutTopology(topology);
}

/* ============================== 3D Slot layout ============================== */

/**
 * Compute world positions for hosts and devices.
 * Chassis local footprint: x ∈ [-6, 6], z ∈ [-8, 8] around host.pos; NIC OSFP ports face -z
 * (toward external Leaf switches which sit at z = -18).
 * Devices with pinned === true keep their exact world x/y/z.
 */
export function layoutTopology(topology: Topology): Topology {
  const out = cloneTopology(topology);
  const hostMap = new Map<string, TopologyHost>();
  const hostCount = out.hosts.length;
  for (let i = 0; i < hostCount; i++) {
    const h = out.hosts[i];
    const row = Math.floor(i / 4);
    const col = i % 4;
    const colsInRow = Math.min(4, hostCount - row * 4);
    h.pos = {
      x: round2((col - (colsInRow - 1) / 2) * 14),
      z: row * 18,
    };
    hostMap.set(h.id, h);
  }

  const localGroups = new Map<string, Device[]>();
  const leaves: Device[] = [];
  const spines: Device[] = [];
  const rackNvSwitches: Device[] = [];
  const sms: Device[] = [];
  const otherExternal: Device[] = [];

  for (const d of out.devices) {
    const host = d.hostId !== null ? hostMap.get(d.hostId) : undefined;
    if (host && (isInternalHostDevice(d.kind) || d.kind === 'storage')) {
      if (d.kind === 'nvSwitch') {
        // In-host NVSwitch (rack planes have hostId === null).
        const arr = localGroups.get(host.id) ?? [];
        arr.push(d);
        localGroups.set(host.id, arr);
      } else {
        const arr = localGroups.get(host.id) ?? [];
        arr.push(d);
        localGroups.set(host.id, arr);
      }
      continue;
    }
    if (d.kind === 'ibLeaf' || d.kind === 'ethLeaf') leaves.push(d);
    else if (d.kind === 'ibSpine' || d.kind === 'ethSpine') spines.push(d);
    else if (d.kind === 'nvSwitch') rackNvSwitches.push(d);
    else if (d.kind === 'sm') sms.push(d);
    else otherExternal.push(d);
  }

  const setLocal = (d: Device, lx: number, ly: number, lz: number) => {
    if (d.pinned === true) {
      if (!Number.isFinite(d.pos.y)) d.pos.y = ly;
      return;
    }
    const host = d.hostId !== null ? hostMap.get(d.hostId) : undefined;
    const hx = host ? host.pos.x : 0;
    const hz = host ? host.pos.z : 0;
    d.pos = { x: round2(hx + lx), y: ly, z: round2(hz + lz) };
  };

  const setWorld = (d: Device, wx: number, wy: number, wz: number) => {
    if (d.pinned === true) {
      if (!Number.isFinite(d.pos.y)) d.pos.y = wy;
      return;
    }
    d.pos = { x: round2(wx), y: wy, z: round2(wz) };
  };

  for (const host of out.hosts) {
    const devs = localGroups.get(host.id) ?? [];
    const cpus = devs.filter((d) => d.kind === 'cpu');
    const psws = devs.filter((d) => d.kind === 'pcieSwitch');
    const nics = devs.filter((d) => d.kind === 'nic');
    const nvs = devs.filter((d) => d.kind === 'nvSwitch');
    const gpus = devs.filter((d) => d.kind === 'gpu');
    const storages = devs.filter((d) => d.kind === 'storage');

    const numaSeen = new Map<number, number>();
    cpus.forEach((c, i) => {
      const seen = numaSeen.get(c.numa) ?? 0;
      numaSeen.set(c.numa, seen + 1);
      const baseX = c.numa % 2 === 0 ? -2.4 : 2.4;
      const extra = seen === 0 ? 0 : (seen % 2 === 1 ? 0.95 : -0.95) * Math.ceil(seen / 2);
      setLocal(c, baseX + extra, 0.55, -5.6 + (i >= 8 ? Math.floor(i / 8) * 0.8 : 0));
    });

    const m = psws.length;
    psws.forEach((s, i) => {
      const spread = m > 4 ? 8.4 / Math.max(1, m - 1) : 2.8;
      const rawX = m === 1 ? 0 : (i - (m - 1) / 2) * spread;
      const lx = Math.max(-4.6, Math.min(4.6, rawX));
      const lz = -3.6 + (m > 4 && i >= 5 ? 1.1 : 0);
      setLocal(s, lx, 0.55, lz);
    });

    const n = nics.length;
    nics.forEach((nic, i) => {
      if (n <= 8) {
        const lx = n === 1 ? 0 : -4.2 + (i * 8.4) / (n - 1);
        setLocal(nic, lx, 0.75, -7.0);
      } else {
        const perRow = Math.ceil(n / 2);
        const row = Math.floor(i / perRow);
        const col = i % perRow;
        const rowCount = row === 0 ? perRow : n - perRow;
        const lx = rowCount === 1 ? 0 : -4.3 + (col * 8.6) / (rowCount - 1);
        setLocal(nic, lx, 0.75, row === 0 ? -7.4 : -6.6);
      }
    });

    // In-chassis NVSwitch spine area (center between left/right GPU banks).
    nvs.forEach((sw, i) => {
      const rows = Math.ceil(nvs.length / 2);
      const lx = nvs.length === 1 ? 0 : (i % 2 === 0 ? -0.85 : 0.85);
      const lz = rows <= 1 ? 2.0 : -0.6 + Math.floor(i / 2) * (5.2 / (rows - 1));
      setLocal(sw, lx, 0.5, lz);
    });

    const sxmStyle = host.formFactor === 'sxm' || host.formFactor === 'tray' || nvs.length > 0;
    gpus.forEach((g, i) => {
      if (sxmStyle) {
        const half = Math.ceil(gpus.length / 2);
        const leftSide = i < half;
        const sideCount = leftSide ? half : gpus.length - half;
        const idxInSide = leftSide ? i : i - half;
        const lx = leftSide ? -4.3 : 4.3;
        const lz = sideCount <= 1 ? 2.3 : -1.2 + (idxInSide * 7.0) / (sideCount - 1);
        setLocal(g, lx, 0.65, lz);
      } else {
        // PCIe riser cards: up to 4 columns × 2 rows at x=[-4.2,-1.4,1.4,4.2], z=[1.2,4.8].
        const row = Math.floor(i / 4);
        const col = i % 4;
        const rowCount = Math.min(4, gpus.length - row * 4);
        const totalRows = Math.ceil(gpus.length / 4);
        const lx = rowCount === 1 ? 0 : (col - (rowCount - 1) / 2) * 2.8;
        const lz = totalRows === 1 ? 2.6 : totalRows === 2 ? (row === 0 ? 1.2 : 4.8) : 0.6 + (row * 5.6) / (totalRows - 1);
        setLocal(g, lx, 1.0, lz);
      }
    });

    storages.forEach((s, i) => {
      setLocal(s, -4.8 + (i % 3) * 1.2, 0.65, -6.3);
    });
  }

  const leafGap = 5.5;
  leaves.forEach((d, i) => {
    setWorld(d, (i - (leaves.length - 1) / 2) * leafGap, 1.0, -18);
  });
  spines.forEach((d, i) => {
    setWorld(d, (i - (spines.length - 1) / 2) * leafGap, 1.0, -30);
  });
  rackNvSwitches.forEach((d, i) => {
    setWorld(d, (i - (rackNvSwitches.length - 1) / 2) * 12, 1.2, -38);
  });
  const maxLeafX = leaves.length > 0 ? ((leaves.length - 1) / 2) * leafGap : 4;
  sms.forEach((d, i) => {
    setWorld(d, maxLeafX + 8 + i * 4, 1.5, -18);
  });
  otherExternal.forEach((d, i) => {
    setWorld(d, -(maxLeafX + 10) - (i % 4) * 4, 0.8, -24 - Math.floor(i / 4) * 5);
  });

  return out;
}

/* ============================== Link compatibility & topology validation ============================== */

interface CompatResult {
  ok: boolean;
  error?: string;
  medium?: LinkMedium;
  speedGbps?: number;
}

function defaultMediumForPair(topology: Topology, a: Device, b: Device): LinkMedium {
  if (a.kind === 'sm' || b.kind === 'sm') return topology.policy.fabric === 'ib' ? 'ib' : 'eth';
  if (a.kind === 'cpu' && b.kind === 'cpu') return 'smp';
  if (a.kind === 'nvSwitch' || b.kind === 'nvSwitch') {
    if ((a.kind === 'nvSwitch' && (b.kind === 'gpu' || b.kind === 'nvSwitch'))
      || (b.kind === 'nvSwitch' && (a.kind === 'gpu' || a.kind === 'nvSwitch'))) {
      return 'nvlink';
    }
    return 'nvlink'; // will be rejected with a clear NVLink explanation if invalid
  }
  if (a.kind === 'ibLeaf' || a.kind === 'ibSpine' || b.kind === 'ibLeaf' || b.kind === 'ibSpine') return 'ib';
  if (a.kind === 'ethLeaf' || a.kind === 'ethSpine' || b.kind === 'ethLeaf' || b.kind === 'ethSpine') return 'eth';
  if (a.kind === 'nic' && b.kind === 'nic') return isIbFabric(topology.policy.fabric) ? 'ib' : 'eth';
  return 'pcie';
}

function checkPairMediumRules(a: Device, b: Device, medium: LinkMedium): string | null {
  if (a.id === b.id) return '不允许设备自连（a === b）';
  if (a.kind === 'sm' || b.kind === 'sm') {
    return 'Subnet Manager（SM）是逻辑/带外管理节点，不占用物理数据链路端口；SM 通过管理接口下发 LFT，无需连接数据网线';
  }
  if (medium === 'nvlink') {
    const okKind = (d: Device) => d.kind === 'gpu' || d.kind === 'nvSwitch';
    if (!okKind(a) || !okKind(b)) {
      return 'NVLink 只能连接 GPU 或 NVSwitch（GPU↔NVSwitch、NVSwitch↔NVSwitch 或 GPU↔GPU 桥接）；NIC 与 PCIeSwitch 不能插 NVLink——NIC 走 PCIe（或 CX-8 Data Direct PCIe），不插 NVSwitch';
    }
    if (a.nvlinkGen > 0 && b.nvlinkGen > 0 && a.nvlinkGen !== b.nvlinkGen) {
      return `NVLink 代际不匹配（一端 NVLink${a.nvlinkGen}，另一端 NVLink${b.nvlinkGen}），请使用同代 NVLink 设备`;
    }
    return null;
  }
  if (medium === 'pcie') {
    if (a.kind === 'nvSwitch' || b.kind === 'nvSwitch') {
      return 'NVSwitch 不能接 PCIe：NVSwitch 交换矩阵只跑 NVLink 协议，请改用 medium = nvlink';
    }
    if (isExternalSwitch(a.kind) || isExternalSwitch(b.kind)) {
      return 'PCIe 不能连接外部网络交换机（ibLeaf/ibSpine/ethLeaf/ethSpine）：外部交换机使用 IB 或 Ethernet 光口链路，不插服务器 PCIe 树';
    }
    if (!isPcieDeviceKind(a.kind) || !isPcieDeviceKind(b.kind)) {
      return 'PCIe 链路两端必须是机内 PCIe 设备（GPU / CPU / PCIeSwitch / NIC / Storage）';
    }
    if (a.kind === 'cpu' && b.kind === 'cpu') {
      return '两个 CPU Socket 之间请使用 smp（UPI / Infinity Fabric）互连，不能把 CPU 下行口用普通 PCIe 直连成环';
    }
    return null;
  }
  if (medium === 'smp') {
    if (a.kind !== 'cpu' || b.kind !== 'cpu') {
      return 'smp 链路（UPI / Infinity Fabric）仅允许连接两个 CPU Socket；NIC/GPU 请接 PCIe';
    }
    return null;
  }
  if (medium === 'ib') {
    if (a.kind === 'ethLeaf' || a.kind === 'ethSpine' || b.kind === 'ethLeaf' || b.kind === 'ethSpine') {
      return 'IB 制式链路不能接到以太网交换机（ethLeaf/ethSpine）：IB 端口不能直连以太网交换机；若要跑 RoCE 请使用支持以太网的 NIC 并将链路 medium 与 policy.fabric 切为 eth / rocev2';
    }
    const okKind = (d: Device) => d.kind === 'nic' || d.kind === 'ibLeaf' || d.kind === 'ibSpine';
    if (!okKind(a) || !okKind(b)) {
      return 'IB 网络链路两端必须是 NIC（HCA）或 IB 交换机（ibLeaf/ibSpine），也支持 NIC↔NIC 背对背直连；GPU/PCIe 设备请先通过 PCIe 连接 NIC';
    }
    return null;
  }
  if (medium === 'eth') {
    if (a.kind === 'ibLeaf' || a.kind === 'ibSpine' || b.kind === 'ibLeaf' || b.kind === 'ibSpine') {
      return '以太网链路（eth / RoCE）不能接 InfiniBand 交换机（ibLeaf/ibSpine）：IB 交换机运行 IB 链路层与 LID 转发，不转发以太网帧；请改用 ib 链路或 ethLeaf/ethSpine';
    }
    const okKind = (d: Device) => d.kind === 'nic' || d.kind === 'ethLeaf' || d.kind === 'ethSpine';
    if (!okKind(a) || !okKind(b)) {
      return '以太网网络链路两端必须是 NIC 或以太网交换机（ethLeaf/ethSpine），或 NIC↔NIC 背对背直连';
    }
    return null;
  }
  return '不支持的链路介质';
}

class UnionFind {
  private parent = new Map<string, string>();
  find(x: string): string {
    let p = this.parent.get(x);
    if (p === undefined) {
      this.parent.set(x, x);
      return x;
    }
    while (p !== this.parent.get(p)!) {
      p = this.parent.get(p)!;
    }
    // path compression
    let cur = x;
    while (cur !== p) {
      const next = this.parent.get(cur)!;
      this.parent.set(cur, p);
      cur = next;
    }
    return p;
  }
  union(a: string, b: string): boolean {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return false;
    this.parent.set(ra, rb);
    return true;
  }
}

export function checkLinkCompatibility(
  topology: Topology,
  aId: string,
  bId: string,
  medium?: LinkMedium | 'auto',
): CompatResult {
  const map = new Map(topology.devices.map((d) => [d.id, d]));
  const a = map.get(aId);
  const b = map.get(bId);
  if (!a || !b) return { ok: false, error: `设备不存在（${!a ? aId : bId}）` };
  if (a.id === b.id) return { ok: false, error: '不能将设备连接到自身' };

  const m: LinkMedium = !medium || medium === 'auto' ? defaultMediumForPair(topology, a, b) : medium;
  const ruleErr = checkPairMediumRules(a, b, m);
  if (ruleErr) return { ok: false, error: ruleErr, medium: m };

  if (m === 'pcie') {
    // PCIe hierarchy is a tree: adding an edge between two nodes already in the same PCIe component forms a cycle.
    const uf = new UnionFind();
    for (const l of topology.links) {
      if (l.medium !== 'pcie') continue;
      uf.union(l.a, l.b);
    }
    if (uf.find(a.id) === uf.find(b.id)) {
      return {
        ok: false,
        medium: m,
        error: 'PCIe 是分层树，下行口之间不能连成环（两端已处于同一 PCIe 树/端口下；如需网络多路径冗余请使用 IB/Ethernet 链路）',
      };
    }
  }

  let speedGbps = 400;
  if (m === 'pcie') {
    const gen = a.kind === 'pcieSwitch' ? a.pcieGen : b.kind === 'pcieSwitch' ? b.pcieGen : Math.min(a.pcieGen, b.pcieGen);
    const lanes = 16;
    speedGbps = pcieRawGbps(gen, lanes);
    return { ok: true, medium: m, speedGbps };
  }
  if (m === 'smp') return { ok: true, medium: m, speedGbps: 512 };
  if (m === 'nvlink') {
    const gen = a.nvlinkGen || b.nvlinkGen || 4;
    const nvSwitches = topology.devices.filter((d) => d.kind === 'nvSwitch' && d.hostId === (a.hostId ?? b.hostId)).length;
    const lanes = gen === 4 ? (nvSwitches >= 4 ? 4 : 9) : 9;
    return { ok: true, medium: m, speedGbps: lanes * nvlinkPerLaneGbps(gen) };
  }
  if (m === 'ib' || m === 'eth') {
    const nic = a.kind === 'nic' ? a : b.kind === 'nic' ? b : undefined;
    speedGbps = nic ? inferNicSpeed(topology, nic) : 400;
    return { ok: true, medium: m, speedGbps };
  }
  return { ok: true, medium: m, speedGbps };
}

interface OversubInfo {
  worst: number; // may be Infinity when multiple leaves have no uplinks
  label: string;
  leafCount: number;
  totalDownGbps: number;
  totalUpGbps: number;
}

function computeLeafOversubscription(topology: Topology): OversubInfo {
  const map = new Map(topology.devices.map((d) => [d.id, d]));
  const leaves = topology.devices.filter((d) => d.kind === 'ibLeaf' || d.kind === 'ethLeaf');
  const incByLeaf = new Map<string, { down: number; up: number }>();
  for (const l of leaves) incByLeaf.set(l.id, { down: 0, up: 0 });

  for (const link of topology.links) {
    if (link.status === 'down') continue;
    if (!isFabricNetworkLink(topology, link, map)) continue;
    const a = map.get(link.a);
    const b = map.get(link.b);
    if (!a || !b) continue;
    for (const [self, peer] of [[a, b], [b, a]] as const) {
      const entry = incByLeaf.get(self.id);
      if (!entry) continue; // only switches classified as leaf have down/up split
      if (peer.kind === 'nic' || peer.kind === 'storage') entry.down += link.speedGbps * link.health;
      else if (isExternalSwitch(peer.kind)) entry.up += link.speedGbps * link.health;
    }
  }

  let worst = 1;
  let infinite = false;
  let totalDown = 0;
  let totalUp = 0;
  let activeLeafCount = 0;
  for (const entry of incByLeaf.values()) {
    totalDown += entry.down;
    totalUp += entry.up;
    if (entry.down > 0) activeLeafCount++;
    if (entry.down > 0) {
      if (entry.up > 0) {
        worst = Math.max(worst, entry.down / entry.up);
      } else if (leaves.length > 1) {
        infinite = true;
      }
    }
  }
  // Also single-leaf with uplinks capped? Single leaf + uplinks to spines still bounded by its uplinks for cross-leaf only.
  if (infinite) {
    return {
      worst: Number.POSITIVE_INFINITY,
      label: '下行:上行 = 无跨叶上行（多 Leaf 无 Spine 互联，跨轨网络隔离，需机内 PXN/HB 转发，收敛比 ∞）',
      leafCount: activeLeafCount || leaves.length,
      totalDownGbps: totalDown,
      totalUpGbps: totalUp,
    };
  }
  const label = `下行:上行 = ${round2(worst)}:1（上行容量为下行 ${Math.round(100 / worst)}%）`;
  return { worst, label, leafCount: leaves.length, totalDownGbps: totalDown, totalUpGbps: totalUp };
}

export function validateTopology(topology: Topology): TopologyIssue[] {
  const issues: TopologyIssue[] = [];
  let seq = 0;
  const push = (
    severity: TopologyIssue['severity'],
    code: string,
    message: string,
    deviceIds?: string[],
    linkIds?: string[],
  ) => {
    issues.push({ id: `issue-${++seq}`, severity, code, message, ...(deviceIds ? { deviceIds } : {}), ...(linkIds ? { linkIds } : {}) });
  };

  const map = new Map<string, Device>();
  for (const d of topology.devices) {
    if (map.has(d.id)) push('error', 'duplicate-device-id', `设备 ID 重复：${d.id}`, [d.id]);
    map.set(d.id, d);
    if (!d.enabled) push('info', 'device-disabled', `${d.label} 已被禁用（enabled=false），不参与转发`, [d.id]);
  }

  const seenLinkIds = new Set<string>();
  const uf = new UnionFind();
  const nicHasFabric = new Map<string, boolean>();
  for (const d of topology.devices) if (d.kind === 'nic') nicHasFabric.set(d.id, false);

  for (const l of topology.links) {
    if (seenLinkIds.has(l.id)) {
      push('error', 'duplicate-link-id', `链路 ID 重复：${l.id}`, [l.a, l.b], [l.id]);
    }
    seenLinkIds.add(l.id);
    const a = map.get(l.a);
    const b = map.get(l.b);
    if (!a || !b) {
      push('error', 'link-missing-device', `链路 ${l.id} 引用了不存在的设备（${l.a} → ${l.b}）`, [l.a, l.b].filter((x) => map.has(x)), [l.id]);
      continue;
    }
    if (l.a === l.b) {
      push('error', 'link-self-loop', `链路 ${l.id} 两端为同一设备 ${a.label}`, [a.id], [l.id]);
      continue;
    }
    const pairErr = checkPairMediumRules(a, b, l.medium);
    if (pairErr) {
      push('error', 'link-medium-mismatch', `${a.label} ↔ ${b.label}（medium=${l.medium}）连线不兼容：${pairErr}`, [a.id, b.id], [l.id]);
    }
    if (l.medium === 'pcie') {
      if (!uf.union(a.id, b.id)) {
        push('error', 'pcie-loop', `PCIe 是分层树，下行口之间不能连成环：${a.label} ↔ ${b.label} 形成冗余回环（PCIe 端口对直连、跨 RP 循环上行均属拓扑错误）`, [a.id, b.id], [l.id]);
      }
    }
    if (isFabricNetworkLink(topology, l, map)) {
      if (a.kind === 'nic') nicHasFabric.set(a.id, true);
      if (b.kind === 'nic') nicHasFabric.set(b.id, true);
    }
    if (l.status === 'down') {
      push('warn', 'link-down', `链路 ${a.label} ↔ ${b.label} 状态为 down，路由将绕开该链路`, [a.id, b.id], [l.id]);
    } else if (l.status === 'flapping') {
      push('warn', 'link-flapping', `链路 ${a.label} ↔ ${b.label} 正在抖动（flapping），可能导致 ECMP 频繁收敛与乱序`, [a.id, b.id], [l.id]);
    }
    if (l.health < 0.999 && l.status !== 'down') {
      push('warn', 'link-degraded', `链路 ${a.label} ↔ ${b.label} 降速/降质：health=${l.health}（有效带宽 ×${l.health}）`, [a.id, b.id], [l.id]);
    }
  }

  // Fabric medium consistency (IB fabric must run IB links, RoCE/UET fabric must run Ethernet links).
  const isIbPolicy = isIbFabric(topology.policy.fabric);
  for (const l of topology.links) {
    const isExternalSegment = l.layer !== 'internal' || (() => {
      const a = map.get(l.a);
      const b = map.get(l.b);
      return (a && isExternalSwitch(a.kind)) || (b && isExternalSwitch(b.kind));
    })();
    if (!isExternalSegment) continue;
    if (isIbPolicy && l.medium === 'eth') {
      push('error', 'fabric-medium-mismatch', `当前全局网络制式为 InfiniBand，但链路 ${topology.devices.find((d) => d.id === l.a)?.label ?? l.a} ↔ ${topology.devices.find((d) => d.id === l.b)?.label ?? l.b} 是以太网（eth）介质：可点击下方「统一为当前制式」修复按钮把该链路与交换机转为 RoCE/以太网，或在流量页「网络传输制式」整体切到 IB（IB 交换机不能接 eth 线）`, [l.a, l.b], [l.id]);
    } else if (!isIbPolicy && l.medium === 'ib') {
      push('error', 'fabric-medium-mismatch', `当前全局网络制式为 ${topology.policy.fabric}（以太网/RoCE），但链路 ${topology.devices.find((d) => d.id === l.a)?.label ?? l.a} ↔ ${topology.devices.find((d) => d.id === l.b)?.label ?? l.b} 是 InfiniBand（ib）介质：可点击下方「统一为当前制式」修复按钮把该链路与交换机转为 IB，或把交换机换用以太网 ethLeaf/ethSpine（IB 交换机改接 eth 同样会报错）`, [l.a, l.b], [l.id]);
    }
  }

  // LID assignment & duplicates (IB subnet).
  if (isIbPolicy) {
    const lidOwners = new Map<number, Device[]>();
    for (const d of topology.devices) {
      const isLidDevice = d.kind === 'ibLeaf' || d.kind === 'ibSpine' || d.kind === 'nic';
      if (!isLidDevice) continue;
      if (d.lid === 0xffff || (d.kind === 'nic' && d.lid <= 0)) {
        push('warn', 'lid-unassigned', `IB 设备 ${d.label} 尚未分配 LID（Subnet Manager 未运行或拓扑刚变更，属上电初始态而非硬件故障）：若刚生成/修改拓扑，IB 自动扫描约 3 秒内自动完成；也可按快捷键 U 手动运行 SM 下发 LID 与转发表`, [d.id]);
      } else if (d.lid > 0 && d.lid !== 0xffff) {
        const arr = lidOwners.get(d.lid) ?? [];
        arr.push(d);
        lidOwners.set(d.lid, arr);
      }
    }
    for (const [lid, owners] of lidOwners) {
      if (owners.length > 1) {
        push('error', 'lid-duplicate', `IB LID 0x${lid.toString(16).padStart(4, '0')} 重复分配给 ${owners.map((d) => d.label).join('、')}：LID 在子网内必须唯一，请重跑 SM`, owners.map((d) => d.id));
      }
    }
    if (!topology.policy.smEnabled && topology.devices.some((d) => d.kind === 'ibLeaf' || d.kind === 'ibSpine')) {
      push('warn', 'sm-disabled', 'IB 策略下 Subnet Manager 已关闭（smEnabled=false）：已有 LID/LFT 保持不变，但任何拓扑改动都无法自动分配 LID 或更新转发表', topology.devices.filter((d) => d.kind === 'sm').map((d) => d.id));
    }
  }

  // RoCE / IP checks.
  if (!isIbPolicy || topology.devices.some((d) => d.kind === 'ethLeaf' || d.kind === 'ethSpine')) {
    const ipOwners = new Map<string, Device[]>();
    const prefixes = new Set<string>();
    for (const d of topology.devices) {
      if (d.kind !== 'nic') continue;
      if (!d.ip) {
        push('warn', 'ip-missing', `NIC ${d.label} 未配置 IP 地址（RoCEv2 依赖 IP/UDP 封装与路由）`, [d.id]);
        continue;
      }
      const arr = ipOwners.get(d.ip) ?? [];
      arr.push(d);
      ipOwners.set(d.ip, arr);
      prefixes.add(ipPrefix24(d.ip));
    }
    for (const [ip, owners] of ipOwners) {
      if (owners.length > 1) {
        push('error', 'ip-duplicate', `NIC IP 地址重复：${ip} 同时分配给 ${owners.map((d) => d.label).join('、')}（ARP/ND 冲突，RDMA CM 无法区分）`, owners.map((d) => d.id));
      }
    }
    if (prefixes.size > 1 && topology.devices.some((d) => d.kind === 'ethLeaf' || d.kind === 'ethSpine')) {
      push('info', 'l3-routed-subnet', `NIC 分布在 ${prefixes.size} 个不同 /24 IP 前缀（L3 子网）：经 Leaf-Spine 三层路由可互通（RoCEv2 支持；RoCEv1 仅限同一二层广播域）`);
    }
  }

  // Unconnected NICs (warning, not fatal: single-node & DIY builds are valid).
  for (const d of topology.devices) {
    if (d.kind === 'nic' && d.enabled && nicHasFabric.get(d.id) === false) {
      push('warn', 'nic-unconnected', `NIC ${d.label} 未连接任何外部网络链路（fabric-down / peer）：本机内部通信可用，跨机 RDMA 不可达`, [d.id]);
    }
    if (d.kind === 'gpu' && d.enabled) {
      const gpuLinks = topology.links.filter((l) => l.a === d.id || l.b === d.id);
      const hasPcie = gpuLinks.some((l) => l.medium === 'pcie');
      if (gpuLinks.length === 0) {
        push('warn', 'gpu-orphan', `GPU ${d.label} 完全孤立（无任何链路）`, [d.id]);
      } else if (!hasPcie) {
        push('warn', 'gpu-no-pcie', `GPU ${d.label} 缺少 PCIe 链路：仅有 NVLink 无法经本机 PCIe 访问 CPU 内存或直连 NIC`, [d.id]);
      }
    }
    if (d.kind === 'cpu' && d.enabled) {
      const hasPcie = topology.links.some((l) => l.medium === 'pcie' && (l.a === d.id || l.b === d.id));
      if (!hasPcie) push('warn', 'cpu-orphan', `CPU ${d.label} 未连接任何 PCIe 设备/交换机`, [d.id]);
    }
  }

  // PCIe switch upstream root check (non-blocking warning for user-built partial trees).
  const pcieAdj = new Map<string, string[]>();
  for (const d of topology.devices) if (isPcieDeviceKind(d.kind)) pcieAdj.set(d.id, []);
  for (const l of topology.links) {
    if (l.medium !== 'pcie') continue;
    pcieAdj.get(l.a)?.push(l.b);
    pcieAdj.get(l.b)?.push(l.a);
  }
  const visitedPcie = new Set<string>();
  for (const d of topology.devices) {
    if (!isPcieDeviceKind(d.kind) || visitedPcie.has(d.id)) continue;
    const comp: string[] = [];
    const queue = [d.id];
    visitedPcie.add(d.id);
    while (queue.length) {
      const cur = queue.shift()!;
      comp.push(cur);
      for (const nb of pcieAdj.get(cur) ?? []) {
        if (!visitedPcie.has(nb)) { visitedPcie.add(nb); queue.push(nb); }
      }
    }
    const hasCpu = comp.some((id) => map.get(id)?.kind === 'cpu');
    const rootSwitch = comp.map((id) => map.get(id)!).find((x) => x && x.kind === 'pcieSwitch');
    if (!hasCpu && rootSwitch) {
      push('warn', 'pcie-no-root', `PCIe 子树（如 ${rootSwitch.label}）未连接到任何 CPU Root Complex，无法与主机内存或其他 PCIe 树通信`, comp);
    }
  }

  // Policy awareness notes.
  if (topology.policy.iommuMode === 'translated' && !topology.policy.virtualMachine) {
    push('info', 'iommu-translated-p2p', '当前 IOMMU 为 translated（地址翻译开启）且非虚拟机直通：x86 裸金属下 CUDA PCIe P2P 与 GDR 将回退主机 DRAM staging（除非启用 ATS 直通）；IOMMU 本身不复制数据，但 CUDA 驱动在非 1:1 映射下禁用 P2P');
  }
  if (topology.policy.virtualMachine && !topology.policy.acsRedirect) {
    push('warn', 'vm-acs-isolation', '虚拟机直通（VFIO）未开启 ACS Redirect：缺乏端口隔离可能扩大 IOMMU group；虚拟化部署通常要求 ACS 开启并配合 ATS', undefined, undefined);
  }

  // Oversubscription info.
  const os = computeLeafOversubscription(topology);
  if (os.worst > 1.01 || !Number.isFinite(os.worst)) {
    push('info', 'oversubscription', `${os.label}：跨 Leaf 流量最坏可用上行比例受限（容量收敛比不等于实际哈希碰撞后的吞吐）`);
  }

  return issues;
}

export function computeTopologyCapacity(topology: Topology): TopologyCapacitySummary {
  const map = new Map(topology.devices.map((d) => [d.id, d]));
  const externalSwitches = topology.devices.filter((d) => isExternalSwitch(d.kind));
  const fabricLinks = topology.links.filter((l) => isFabricNetworkLink(topology, l, map));

  // Cost credits cover DIY scale-out network BOM only:
  // external switch chassis + external IB/Ethernet links (fabric-down / fabric-up / peer).
  // In-chassis PCIe / NVLink / SMP links and server components belong to server BOM, not network budget.
  let switchCost = 0;
  for (const sw of externalSwitches) {
    const fallback = sw.kind === 'ibLeaf' || sw.kind === 'ethLeaf' ? 22 : 34;
    switchCost += Number.isFinite(sw.cost) && sw.cost > 0 ? sw.cost : fallback;
  }
  let linkCost = 0;
  for (const l of fabricLinks) {
    const c = 1.5 + (l.speedGbps / 400) * 1.5;
    linkCost += round1(c);
  }
  const costCredits = round1(switchCost + linkCost);

  const os = computeLeafOversubscription(topology);

  // Unidirectional bisection estimate (capacity upper bound estimate, before ECMP collisions):
  //   min(half endpoint injection, half-leaf cross-cut uplink capacity) ≈ N*B_inj/(2k).
  const downTotal = os.totalDownGbps;
  const upTotal = os.totalUpGbps;
  let bisect = 0;
  if (os.leafCount <= 1) {
    bisect = downTotal > 0 ? (upTotal > 0 ? Math.min(downTotal / 2, upTotal) : downTotal / 2) : 0;
  } else {
    bisect = upTotal > 0 ? Math.min(downTotal / 2, upTotal / 2) : 0;
  }
  bisect = Math.round(bisect);

  // NVLink domains from connected components of the full NVLink subgraph (GPU ↔ NVSwitch ↔ GPU),
  // counting how many GPUs belong to each NVLink connected domain.
  const nvAdj = new Map<string, string[]>();
  for (const d of topology.devices) if (d.kind === 'gpu' || d.kind === 'nvSwitch') nvAdj.set(d.id, []);
  for (const l of topology.links) {
    if (l.medium !== 'nvlink' || l.status === 'down') continue;
    if (nvAdj.has(l.a) && nvAdj.has(l.b)) {
      nvAdj.get(l.a)!.push(l.b);
      nvAdj.get(l.b)!.push(l.a);
    }
  }
  const nvDomains: number[] = [];
  const seenNvNode = new Set<string>();
  for (const d of topology.devices) {
    if (d.kind !== 'gpu' || seenNvNode.has(d.id)) continue;
    let gpuCount = 0;
    const q = [d.id];
    seenNvNode.add(d.id);
    while (q.length) {
      const cur = q.shift()!;
      if (map.get(cur)?.kind === 'gpu') gpuCount++;
      for (const nb of nvAdj.get(cur) ?? []) {
        if (!seenNvNode.has(nb)) { seenNvNode.add(nb); q.push(nb); }
      }
    }
    nvDomains.push(gpuCount);
  }
  nvDomains.sort((a, b) => b - a);

  const issues = validateTopology(topology);
  return {
    gpuCount: topology.devices.filter((d) => d.kind === 'gpu').length,
    hostCount: topology.hosts.length,
    nicCount: topology.devices.filter((d) => d.kind === 'nic').length,
    switchCount: externalSwitches.length,
    linkCount: topology.links.length,
    fabricLinkCount: fabricLinks.length,
    costCredits,
    oversubscriptionWorst: Number.isFinite(os.worst) ? round2(os.worst) : os.worst,
    oversubscriptionLabel: os.label,
    bisectionEstimateGbps: bisect,
    nvlinkDomains: nvDomains,
    issueCountError: issues.filter((i) => i.severity === 'error').length,
    issueCountWarn: issues.filter((i) => i.severity === 'warn').length,
  };
}

/* ============================== PCIe bandwidth formula ============================== */

export function estimatePcieBandwidth(
  gen: number,
  lanes: number,
  mpsBytes: number,
  rcbBytes: number,
  direction: 'write' | 'read',
): PcieBandwidthEstimate {
  const w = Math.max(1, lanes || 16);
  const mps = mpsBytes > 0 ? mpsBytes : 256;
  const rcb = rcbBytes > 0 ? rcbBytes : 64;
  const gt = pcieGt(gen);
  const rawGBs = (gt * w) / 8;
  const flit = gen >= 6;
  // Gen3–5 use 128b/130b encoding; Gen6/7 FLIT mode removes 128b/130b (236B/256B TLP area used below).
  const codedGBs = flit ? rawGBs : (rawGBs * 128) / 130;
  const hBytes = direction === 'write' ? 16 : 12; // MWr 64-bit TLP header 16B; CplD 3DW header 12B
  const payload = direction === 'write' ? mps : rcb;
  const payloadIdealGBs = flit
    ? rawGBs * (236 / 256) * (payload / (hBytes + payload))
    : codedGBs * (payload / (hBytes + payload + 8));
  const effFactor = direction === 'write' ? 0.88 : 0.8;
  const realisticEstimateGBs = payloadIdealGBs * effFactor;

  const formulaNote = flit
    ? [
      `PCIe Gen${gen} x${w}：PAM4 下 ${gt} GT/s 已是每 lane 比特率（32 GBd×2 bit/UI），不可再乘 2；单向 raw = ${gt}×${w}/8 = ${round2(rawGBs)} GB/s。`,
      `FLIT 模式无 128b/130b 编码块（coded = raw）；按 236B/256B TLP 区教学近似：payloadIdeal = raw×(236/256)×P/(H+P)，其中 H=${hBytes}B、P=${payload}B（${direction === 'write' ? '写方向 MWr 受 MPS' : '读方向 CplD 受 RCB 切分'}）= ${round2(payloadIdealGBs)} GB/s。`,
      `工程实测估算再乘 ${effFactor} → ${round2(realisticEstimateGBs)} GB/s（FLIT 内 CRC/FEC、重传、NOP FLIT、ACK/UpdateFC、OHC/Prefix、SKP/FS OS 与 outstanding 请求配额未逐一精确建模，作容量上界估算）。`,
    ].join(' ')
    : [
      `PCIe Gen${gen} x${w}：单向 raw = ${gt}×${w}/8 = ${round2(rawGBs)} GB/s；128b/130b 编码后 C = raw×128/130 = ${round2(codedGBs)} GB/s。`,
      `TLP 线上字节 B_wire = H+P+8（H=${hBytes}B ${direction === 'write' ? '64-bit MWr 头' : 'CplD 头'}，P=${payload}B ${direction === 'write' ? '= MPS' : '= RCB 切分块大小'}，8B = 4B STP + 4B LCRC）→ payloadIdeal = C×P/(H+P+8) = ${round2(payloadIdealGBs)} GB/s（未扣 ECRC/Prefix 时）。`,
      `工程实测估算再乘 ${effFactor} → ${round2(realisticEstimateGBs)} GB/s。读方向还受正向 MRd 请求包（纯开销）、RCB 碎切与 outstanding 在途字节限制（Little's Law：BW ≤ maxOutstandingBytes/RTT）；ACK/UpdateFC DLLP、SKP Ordered Set（约每 370 块 16B）、流控信用周转与 4KB 边界切分统一折算进效率因子。`,
    ].join(' ');

  return { rawGBs, codedGBs, payloadIdealGBs, realisticEstimateGBs, formulaNote };
}

/* ============================== Generic graph search ============================== */

interface PathSeg {
  deviceIds: string[];
  linkIds: string[];
}

interface AdjEdge {
  to: string;
  link: Link;
}

type Adj = Map<string, AdjEdge[]>;

class MinHeap {
  private items: { id: string; d: number }[] = [];
  get size(): number { return this.items.length; }
  push(item: { id: string; d: number }): void {
    const a = this.items;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].d <= a[i].d) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): { id: string; d: number } | undefined {
    const a = this.items;
    if (a.length === 0) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l].d < a[m].d) m = l;
        if (r < a.length && a[r].d < a[m].d) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

function buildAdj(
  topology: Topology,
  acceptLink: (l: Link, a: Device, b: Device) => boolean,
  nodeFilter?: (d: Device) => boolean,
  avoid?: Set<string>,
): Adj {
  const map = new Map(topology.devices.map((d) => [d.id, d]));
  const adj: Adj = new Map();
  for (const d of topology.devices) {
    if (d.enabled === false) continue;
    if (nodeFilter && !nodeFilter(d)) continue;
    adj.set(d.id, []);
  }
  for (const l of topology.links) {
    if (l.status === 'down') continue;
    if (avoid && avoid.has(l.id)) continue;
    if (!adj.has(l.a) || !adj.has(l.b)) continue;
    const a = map.get(l.a)!;
    const b = map.get(l.b)!;
    if (!acceptLink(l, a, b)) continue;
    adj.get(l.a)!.push({ to: l.b, link: l });
    adj.get(l.b)!.push({ to: l.a, link: l });
  }
  return adj;
}

function dijkstraPath(
  adj: Adj,
  startId: string,
  goalId: string,
  weightFn: (e: AdjEdge, fromId: string) => number,
  expandAllowed?: (id: string, incomingLink?: Link) => boolean,
): PathSeg | null {
  if (startId === goalId) return { deviceIds: [startId], linkIds: [] };
  if (!adj.has(startId) || !adj.has(goalId)) return null;
  const dist = new Map<string, number>();
  const prevNode = new Map<string, string>();
  const prevLink = new Map<string, string>();
  const done = new Set<string>();
  const heap = new MinHeap();
  dist.set(startId, 0);
  heap.push({ id: startId, d: 0 });

  while (heap.size > 0) {
    const cur = heap.pop()!;
    if (done.has(cur.id)) continue;
    if (cur.d > (dist.get(cur.id) ?? Infinity) + 1e-12) continue;
    if (cur.id === goalId) break;
    done.add(cur.id);
    if (expandAllowed && !expandAllowed(cur.id)) continue;
    for (const e of adj.get(cur.id) ?? []) {
      if (done.has(e.to)) continue;
      const w = weightFn(e, cur.id);
      if (!(w >= 0)) continue;
      const nd = cur.d + w;
      const prev = dist.get(e.to);
      if (prev === undefined || nd < prev - 1e-12) {
        dist.set(e.to, nd);
        prevNode.set(e.to, cur.id);
        prevLink.set(e.to, e.link.id);
        heap.push({ id: e.to, d: nd });
      }
    }
  }
  if (!dist.has(goalId)) return null;
  const deviceIds: string[] = [];
  const linkIds: string[] = [];
  let cur: string | undefined = goalId;
  while (cur !== undefined) {
    deviceIds.push(cur);
    if (cur === startId) break;
    const l = prevLink.get(cur);
    const p = prevNode.get(cur);
    if (!l || !p) return null;
    linkIds.push(l);
    cur = p;
  }
  deviceIds.reverse();
  linkIds.reverse();
  return { deviceIds, linkIds };
}

function pointSeg(id: string): PathSeg {
  return { deviceIds: [id], linkIds: [] };
}

function joinSegments(topology: Topology, segs: Array<PathSeg | null>): PathSeg | null {
  if (segs.some((s) => !s)) return null;
  const list = segs as PathSeg[];
  const linkMap = new Map(topology.links.map((l) => [l.id, l]));
  const deviceIds: string[] = [];
  const linkIds: string[] = [];
  for (const seg of list) {
    if (seg.deviceIds.length === 0) continue;
    if (seg.deviceIds.length - 1 !== seg.linkIds.length) return null;
    if (deviceIds.length === 0) {
      deviceIds.push(...seg.deviceIds);
      linkIds.push(...seg.linkIds);
    } else {
      if (deviceIds[deviceIds.length - 1] !== seg.deviceIds[0]) return null;
      if (deviceIds[deviceIds.length - 1] === seg.deviceIds[0] && seg.deviceIds[1] === seg.deviceIds[0]) {
        return null; // segment with self-loop is invalid
      }
      deviceIds.push(...seg.deviceIds.slice(1));
      linkIds.push(...seg.linkIds);
    }
  }
  if (deviceIds.length === 0 || deviceIds.length - 1 !== linkIds.length) return null;
  // Strict edge-alignment invariant: linkIds[i] must connect deviceIds[i] and deviceIds[i+1].
  for (let i = 0; i < linkIds.length; i++) {
    const l = linkMap.get(linkIds[i]);
    if (!l) return null;
    const u = deviceIds[i];
    const v = deviceIds[i + 1];
    if (!((l.a === u && l.b === v) || (l.a === v && l.b === u))) return null;
  }
  return { deviceIds, linkIds };
}

function reverseSeg(seg: PathSeg): PathSeg {
  return { deviceIds: [...seg.deviceIds].reverse(), linkIds: [...seg.linkIds].reverse() };
}

/* ============================== PCIe topology tree & local P2P planning ============================== */

interface PcieTree {
  parent: Map<string, string | null>;
  depth: Map<string, number>;
  branchUnderRoot: Map<string, string | null>;
  rootCpu: Map<string, string | null>;
  lca: (a: string, b: string) => string | null;
}

function buildPcieTree(topology: Topology, avoid?: Set<string>): PcieTree {
  const pcieDevs = topology.devices.filter((d) => isPcieDeviceKind(d.kind) && d.enabled !== false);
  const parent = new Map<string, string | null>();
  const depth = new Map<string, number>();
  const branchUnderRoot = new Map<string, string | null>();
  const rootCpu = new Map<string, string | null>();
  const adj: Map<string, { to: string; link: Link }[]> = new Map();
  for (const d of pcieDevs) adj.set(d.id, []);
  for (const l of topology.links) {
    if (l.medium !== 'pcie' || l.status === 'down') continue;
    if (avoid && avoid.has(l.id)) continue;
    if (adj.has(l.a) && adj.has(l.b)) {
      adj.get(l.a)!.push({ to: l.b, link: l });
      adj.get(l.b)!.push({ to: l.a, link: l });
    }
  }
  const visited = new Set<string>();
  const seedRoot = (rootId: string, cpuId: string | null) => {
    if (visited.has(rootId)) return;
    visited.add(rootId);
    parent.set(rootId, null);
    depth.set(rootId, 0);
    branchUnderRoot.set(rootId, rootId);
    rootCpu.set(rootId, cpuId);
    const q = [rootId];
    while (q.length) {
      const cur = q.shift()!;
      for (const e of adj.get(cur) ?? []) {
        if (visited.has(e.to)) continue;
        visited.add(e.to);
        parent.set(e.to, cur);
        depth.set(e.to, depth.get(cur)! + 1);
        rootCpu.set(e.to, cpuId);
        branchUnderRoot.set(e.to, cur === rootId ? e.to : branchUnderRoot.get(cur) ?? e.to);
        q.push(e.to);
      }
    }
  };
  const cpus = pcieDevs.filter((d) => d.kind === 'cpu').sort((a, b) => a.id.localeCompare(b.id));
  for (const c of cpus) seedRoot(c.id, c.id);
  for (const d of pcieDevs) if (!visited.has(d.id)) seedRoot(d.id, null);

  const topOf = (id: string): string => {
    let cur = id;
    const seen = new Set<string>();
    while (parent.get(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = parent.get(cur)!;
    }
    return cur;
  };
  const lca = (a: string, b: string): string | null => {
    if (!parent.has(a) || !parent.has(b)) return null;
    if (topOf(a) !== topOf(b)) return null;
    let x = a;
    let y = b;
    while (depth.get(x)! > depth.get(y)!) x = parent.get(x)!;
    while (depth.get(y)! > depth.get(x)!) y = parent.get(y)!;
    while (x !== y) {
      x = parent.get(x)!;
      y = parent.get(y)!;
    }
    return x;
  };
  return { parent, depth, branchUnderRoot, rootCpu, lca };
}

interface PcieRelation {
  available: boolean;
  path: PathSeg | null;
  baseClass: 'PIX' | 'PXB' | 'PHB' | 'NODE' | 'SYS';
  traversesHostBridge: boolean;
  crossesNuma: boolean;
  crossesCpuInternal: boolean;
  hasSmp: boolean;
  lcaKind: DeviceKind | null;
}

function analyzePcieRelation(topology: Topology, a: Device, b: Device, avoid?: Set<string>): PcieRelation {
  const map = new Map(topology.devices.map((d) => [d.id, d]));
  const pcieAdj = buildAdj(topology, (l) => l.medium === 'pcie', (d) => isPcieDeviceKind(d.kind), avoid);
  const pcieSmpAdj = buildAdj(topology, (l) => l.medium === 'pcie' || l.medium === 'smp', (d) => isPcieDeviceKind(d.kind), avoid);
  const pPcie = dijkstraPath(pcieAdj, a.id, b.id, (e) => {
    const toDev = map.get(e.to)!;
    const cpuPenalty = toDev.kind === 'cpu' && e.to !== a.id && e.to !== b.id ? 4 : 0;
    return 1 + cpuPenalty;
  });
  const path = pPcie ?? dijkstraPath(pcieSmpAdj, a.id, b.id, (e) => (e.link.medium === 'smp' ? 3 : 1));
  if (!path) {
    return {
      available: false, path: null, baseClass: a.numa !== b.numa ? 'SYS' : 'PHB',
      traversesHostBridge: true, crossesNuma: a.numa !== b.numa, crossesCpuInternal: false, hasSmp: false, lcaKind: null,
    };
  }
  const hasSmp = path.linkIds.some((id) => topology.links.find((l) => l.id === id)?.medium === 'smp');
  const midIds = path.deviceIds.slice(1, -1);
  const crossesCpuInternal = midIds.some((id) => map.get(id)?.kind === 'cpu');
  const tree = buildPcieTree(topology, avoid);
  const lcaId = tree.lca(a.id, b.id);
  const lcaKind = lcaId ? map.get(lcaId)?.kind ?? null : null;
  const srcBranch = tree.branchUnderRoot.get(a.id);
  const dstBranch = tree.branchUnderRoot.get(b.id);

  let baseClass: PcieRelation['baseClass'];
  let traversesBridge = false;
  let crossesNuma = false;
  if (hasSmp || a.numa !== b.numa) {
    // Crossed SMP link or different NUMA nodes → SYS.
    baseClass = 'SYS';
    traversesBridge = true;
    crossesNuma = true;
  } else if (lcaKind === 'pcieSwitch' && !crossesCpuInternal) {
    baseClass = path.deviceIds.length <= 3 ? 'PIX' : 'PXB';
    traversesBridge = false;
  } else if (lcaKind === 'cpu' || crossesCpuInternal) {
    baseClass = srcBranch && dstBranch && srcBranch !== dstBranch ? 'NODE' : 'PHB';
    traversesBridge = true;
  } else {
    baseClass = 'PHB';
    traversesBridge = crossesCpuInternal;
  }
  return { available: true, path, baseClass, traversesHostBridge: traversesBridge, crossesNuma, crossesCpuInternal, hasSmp, lcaKind };
}

function iommuBlocksBareMetalP2p(policy: NetworkPolicy): boolean {
  // CUDA PCIe P2P & GDR require 1:1 addressing on x86 bare metal; translated IOMMU without ATS breaks them.
  return policy.iommuMode === 'translated' && !policy.virtualMachine && !policy.atsEnabled;
}

interface LocalTransferPlan {
  seg: PathSeg;
  kind: 'pcie-p2p' | 'staging';
  p2pClass: 'PIX' | 'PXB' | 'PHB' | 'NODE' | 'SYS';
  hostDramBytesFactor: number;
  traversesBridge: boolean;
  crossesNuma: boolean;
  capFactor: number;
  acsApplied: boolean;
  reason: string;
}

function findCpuBounceSegment(topology: Topology, a: Device, b: Device, preferCpuId?: string | null, avoid?: Set<string>): PathSeg | null {
  const map = new Map(topology.devices.map((d) => [d.id, d]));
  const pcieAdj = buildAdj(topology, (l) => l.medium === 'pcie', (d) => isPcieDeviceKind(d.kind), avoid);
  const pcieSmpAdj = buildAdj(topology, (l) => l.medium === 'pcie' || l.medium === 'smp', (d) => isPcieDeviceKind(d.kind), avoid);
  const hostCpus = topology.devices.filter((d) => d.kind === 'cpu' && d.enabled !== false
    && (d.hostId === a.hostId || d.hostId === b.hostId || a.hostId === null || b.hostId === null));
  const candidates: Device[] = [];
  if (preferCpuId) {
    const pc = map.get(preferCpuId);
    if (pc) candidates.push(pc);
  }
  for (const c of hostCpus) if (!candidates.some((x) => x.id === c.id)) candidates.push(c);
  if (candidates.length === 0) {
    for (const c of topology.devices.filter((d) => d.kind === 'cpu')) candidates.push(c);
  }
  const segAtoCpu = (cpu: Device): PathSeg | null => dijkstraPath(pcieAdj, a.id, cpu.id, (e) => (e.link.medium === 'pcie' ? 1 : 5))
    ?? dijkstraPath(pcieSmpAdj, a.id, cpu.id, (e) => (e.link.medium === 'smp' ? 3 : 1));
  const segCpuToB = (cpu: Device): PathSeg | null => dijkstraPath(pcieAdj, cpu.id, b.id, (e) => (e.link.medium === 'pcie' ? 1 : 5))
    ?? dijkstraPath(pcieSmpAdj, cpu.id, b.id, (e) => (e.link.medium === 'smp' ? 3 : 1));

  let best: PathSeg | null = null;
  let bestCost = Infinity;
  for (const cpu of candidates) {
    const s1 = segAtoCpu(cpu);
    const s2 = segCpuToB(cpu);
    if (!s1 || !s2) continue;
    const joined = joinSegments(topology, [s1, s2]);
    if (!joined) continue;
    const cost = joined.linkIds.length + (cpu.id === preferCpuId ? -0.5 : 0);
    if (cost < bestCost) {
      bestCost = cost;
      best = joined;
    }
  }
  return best;
}

function planLocalPcieTransfer(
  topology: Topology,
  a: Device,
  b: Device,
  opts: { gdrFlag: boolean; isGpuNic: boolean; avoid?: Set<string> },
): LocalTransferPlan | null {
  const policy = topology.policy;
  const rel = analyzePcieRelation(topology, a, b, opts.avoid);
  const iommuBlock = iommuBlocksBareMetalP2p(policy);
  const gdrBlocked = opts.isGpuNic && !opts.gdrFlag;
  const vmNote = policy.virtualMachine && !policy.acsRedirect ? '（提示：VM 直通未开 ACS Redirect，IOMMU group 隔离不足）' : '';

  const capFactorForClass = (cls: PcieRelation['baseClass'], staging: boolean, acs: boolean): number => {
    if (staging) return rel.hasSmp || cls === 'SYS' ? 0.32 : 0.55;
    let f = cls === 'PIX' ? 0.95 : cls === 'PXB' ? 0.88 : cls === 'PHB' ? 0.78 : cls === 'NODE' ? 0.68 : 0.32;
    if (acs) f *= 0.85;
    return f;
  };

  // Same PCIe switch without ACS is pure switch-internal PIX; ACS redirect routes via RP and can hit hairpin/PHB.
  if (!gdrBlocked && !iommuBlock && rel.available && rel.path) {
    let seg = rel.path;
    let cls = rel.baseClass;
    let bridge = rel.traversesHostBridge;
    let acsApplied = false;
    if (policy.acsRedirect && (cls === 'PIX' || cls === 'PXB')) {
      const tree = buildPcieTree(topology, opts.avoid);
      const cpuId = tree.rootCpu.get(a.id) ?? tree.rootCpu.get(b.id);
      const forced = cpuId ? findCpuBounceSegment(topology, a, b, cpuId, opts.avoid) : null;
      if (forced) {
        seg = forced;
        acsApplied = true;
        bridge = true;
        const treeA = tree.branchUnderRoot.get(a.id);
        const treeB = tree.branchUnderRoot.get(b.id);
        cls = rel.crossesNuma || segCrossesSmp(topology, seg) ? 'SYS' : (treeA && treeA === treeB ? 'PHB' : 'NODE');
      }
    }
    const rcBlocks = !policy.rcP2pSupported && bridge;
    if (!rcBlocks) {
      const crossNuma = rel.crossesNuma || segCrossesSmp(topology, seg);
      const reason = acsApplied
        ? `ACS P2P Request Redirect 开启：即使 LCA 是 PCIe Switch，TLP 仍被强制上行至 Root Complex 后折返（U 形绕路，p2pClass=${cls}，traversesHostBridge=true；占用上联带宽并触发上联争用惩罚）`
        : cls === 'PIX'
          ? '同 PCIe Switch 内转发（PIX）：不经过交换机 USP 上联与 Root Complex，不占用主机桥带宽'
          : cls === 'PXB'
            ? '跨多级 PCIe Switch 转发（PXB）：不经过 Host Bridge/Root Complex'
            : cls === 'SYS'
              ? '跨 NUMA/Socket P2P（SYS）：硬件 DMA 穿越 CPU SoC 与 UPI/Infinity Fabric（不是 CPU 核心 memcpy，不占 DRAM staging，但跨 socket 带宽与 RTT 受限）'
              : `经 Host Bridge / Root Complex P2P（${cls}）：硬件 DMA 穿过 CPU SoC 内部 I/O fabric（非 CPU 核心拷贝、不写 DRAM），跨 Root Port 受平台 RC 转发能力约束`;
      return {
        seg,
        kind: 'pcie-p2p',
        p2pClass: cls,
        hostDramBytesFactor: 0,
        traversesBridge: bridge,
        crossesNuma: crossNuma,
        capFactor: capFactorForClass(cls, false, acsApplied),
        acsApplied,
        reason: reason + vmNote,
      };
    }
    // rcP2pSupported === false blocked crossing RC; fall through to staging.
    const stagedSeg = findCpuBounceSegment(topology, a, b, buildPcieTree(topology, opts.avoid).rootCpu.get(a.id), opts.avoid);
    if (!stagedSeg) return null;
    return {
      seg: stagedSeg, kind: 'staging', p2pClass: rel.baseClass, hostDramBytesFactor: 2,
      traversesBridge: true, crossesNuma: rel.crossesNuma || segCrossesSmp(topology, stagedSeg),
      capFactor: capFactorForClass(rel.baseClass, true, false), acsApplied,
      reason: `${acsApplied || policy.acsRedirect ? 'ACS Redirect 强制流量上行至 RC，但' : ''}Root Complex 跨端口/跨桥 P2P 不受支持（rcP2pSupported=false，内核 pci_p2pdma 默认阻止跨 Host Bridge 转发）：P2P 不可用，已回退主机 DRAM staging（SHM）`,
    };
  }

  const stagedSeg = findCpuBounceSegment(topology, a, b, buildPcieTree(topology, opts.avoid).rootCpu.get(a.id), opts.avoid);
  if (!stagedSeg) return null;
  const crossNuma = rel.crossesNuma || segCrossesSmp(topology, stagedSeg);
  let reason = '';
  if (gdrBlocked) {
    reason = 'GPUDirect RDMA 已关闭（policy.gdr=false）：NIC DMA 先写入主机 DRAM，再由主机路径送达 GPU，本地段走 GPU→CPU DRAM→NIC 折返';
  } else if (iommuBlock) {
    reason = 'IOMMU 为 translated（非 1:1 地址翻译）且非虚拟机直通/未启用 ATS：x86 裸金属 CUDA PCIe P2P 与 GPUDirect RDMA 不兼容（存在静默数据损坏风险，驱动禁用；GDR 要求 1:1 pass-through 地址）';
  } else {
    reason = '本机 PCIe P2P 路径不可用';
  }
  reason += '：P2P 不可用，已回退主机 DRAM staging（SHM），hostDramBytesFactor=2（写入 DRAM 再读出各一次；注意 IOMMU/ACS 硬件本身并不复制 payload，只有 bounce copy 才搬运数据）';

  return {
    seg: stagedSeg,
    kind: 'staging',
    p2pClass: rel.baseClass,
    hostDramBytesFactor: 2,
    traversesBridge: true,
    crossesNuma: crossNuma,
    capFactor: capFactorForClass(rel.baseClass, true, false),
    acsApplied: false,
    reason: reason + vmNote,
  };
}

function segCrossesSmp(topology: Topology, seg: PathSeg): boolean {
  const lm = new Map(topology.links.map((l) => [l.id, l]));
  return seg.linkIds.some((id) => lm.get(id)?.medium === 'smp');
}

function pcieLinkPayloadGbps(link: Link, a?: Device, b?: Device): number {
  const gen = link.pcieGen ?? a?.pcieGen ?? b?.pcieGen ?? 5;
  const est = estimatePcieBandwidth(gen, link.lanes || 16, link.mpsBytes || 256, 64, 'write');
  return Math.min(link.speedGbps, est.realisticEstimateGBs * 8) * link.health;
}

function computeLocalSegmentCapGbps(topology: Topology, seg: PathSeg, capFactor: number): number {
  const lm = new Map(topology.links.map((l) => [l.id, l]));
  const dm = new Map(topology.devices.map((d) => [d.id, d]));
  let cap = Infinity;
  let hasNvlink = false;
  for (const lid of seg.linkIds) {
    const l = lm.get(lid);
    if (!l || l.status === 'down') continue;
    if (l.medium === 'pcie') {
      cap = Math.min(cap, pcieLinkPayloadGbps(l, dm.get(l.a), dm.get(l.b)));
    } else if (l.medium === 'smp') {
      cap = Math.min(cap, l.speedGbps * l.health * 0.5);
    } else if (l.medium === 'nvlink') {
      hasNvlink = true;
    }
  }
  if (hasNvlink) {
    // NVLink sub-segments use GPU aggregate NVLink injection (multi-lane striping), not a single switch leg.
    const gpuIds = new Set<string>();
    for (const did of seg.deviceIds) if (dm.get(did)?.kind === 'gpu') gpuIds.add(did);
    let injMin = Infinity;
    for (const gid of gpuIds) {
      let inj = 0;
      for (const l of topology.links) {
        if (l.medium !== 'nvlink' || l.status === 'down') continue;
        if (l.a === gid || l.b === gid) inj += l.speedGbps * l.health;
      }
      if (inj > 0) injMin = Math.min(injMin, inj);
    }
    if (Number.isFinite(injMin)) cap = Math.min(cap, injMin * 0.9);
  }
  if (!Number.isFinite(cap)) cap = 3600;
  return Math.max(1, cap * capFactor);
}

/* ============================== NVLink path selection ============================== */

function nvlinkInjectionGbps(topology: Topology, gpuId: string): number {
  let sum = 0;
  for (const l of topology.links) {
    if (l.medium === 'nvlink' && l.status !== 'down' && (l.a === gpuId || l.b === gpuId)) {
      sum += l.speedGbps * l.health;
    }
  }
  return sum;
}

function findNvlinkGpuPath(
  topology: Topology,
  srcGpuId: string,
  dstGpuId: string,
  linkLoad?: Record<string, number>,
  avoid?: Set<string>,
): { seg: PathSeg; viaNvSwitchId: string | null } | null {
  const adj = buildAdj(topology, (l) => l.medium === 'nvlink', (d) => d.kind === 'gpu' || d.kind === 'nvSwitch', avoid);
  if (!adj.has(srcGpuId) || !adj.has(dstGpuId)) return null;
  const linkTo = new Map<string, Link>();
  for (const e of adj.get(srcGpuId) ?? []) {
    const prev = linkTo.get(e.to);
    if (!prev || e.link.speedGbps * e.link.health > prev.speedGbps * prev.health) linkTo.set(e.to, e.link);
  }
  const dstLinks = new Map<string, Link>();
  for (const e of adj.get(dstGpuId) ?? []) {
    const prev = dstLinks.get(e.to);
    if (!prev || e.link.speedGbps * e.link.health > prev.speedGbps * prev.health) dstLinks.set(e.to, e.link);
  }
  const map = new Map(topology.devices.map((d) => [d.id, d]));
  const shared: { swId: string; l1: Link; l2: Link; score: number }[] = [];
  for (const [swId, l1] of linkTo) {
    const l2 = dstLinks.get(swId);
    if (!l2) continue;
    if (map.get(swId)?.kind !== 'nvSwitch') continue;
    const load = (linkLoad?.[l1.id] ?? 0) + (linkLoad?.[l2.id] ?? 0);
    const speedScore = -Math.min(l1.speedGbps * l1.health, l2.speedGbps * l2.health) / 10000;
    shared.push({ swId, l1, l2, score: load * 100 + speedScore });
  }
  if (shared.length > 0) {
    shared.sort((a, b) => a.score - b.score || a.swId.localeCompare(b.swId));
    const best = shared[0];
    const seg: PathSeg = { deviceIds: [srcGpuId, best.swId, dstGpuId], linkIds: [best.l1.id, best.l2.id] };
    return { seg, viaNvSwitchId: best.swId };
  }
  const dij = dijkstraPath(adj, srcGpuId, dstGpuId, (e) => 0.2 + 200 / Math.max(1, e.link.speedGbps * e.link.health));
  if (!dij) return null;
  const ns = dij.deviceIds.slice(1, -1).map((id) => map.get(id)).find((d) => d?.kind === 'nvSwitch');
  return { seg: dij, viaNvSwitchId: ns?.id ?? null };
}

/* ============================== PXN & GPU→NIC selection ============================== */

function hostGpuToNicPcieCost(topology: Topology, gpu: Device, nic: Device, avoid?: Set<string>): { found: boolean; cost: number; crossesSmp: boolean; crossesCpu: boolean; hops: number } {
  const map = new Map(topology.devices.map((d) => [d.id, d]));
  const pcieAdj = buildAdj(topology, (l) => l.medium === 'pcie', (d) => isPcieDeviceKind(d.kind), avoid);
  const p = dijkstraPath(pcieAdj, gpu.id, nic.id, (e) => {
    const d = map.get(e.to);
    const cpuPen = d?.kind === 'cpu' && e.to !== nic.id && e.to !== gpu.id ? 4 : 0;
    return 1 + cpuPen;
  });
  if (p) {
    const mid = p.deviceIds.slice(1, -1).map((id) => map.get(id));
    const crossesCpu = mid.some((d) => d?.kind === 'cpu');
    const hops = p.linkIds.length;
    return { found: true, cost: hops + (crossesCpu ? 6 : 0), crossesSmp: false, crossesCpu, hops };
  }
  const pcieSmp = buildAdj(topology, (l) => l.medium === 'pcie' || l.medium === 'smp', (d) => isPcieDeviceKind(d.kind), avoid);
  const ps = dijkstraPath(pcieSmp, gpu.id, nic.id, (e) => (e.link.medium === 'smp' ? 5 : 1));
  if (!ps) return { found: false, cost: 1e6, crossesSmp: true, crossesCpu: true, hops: 999 };
  return { found: true, cost: ps.linkIds.length + 28, crossesSmp: true, crossesCpu: true, hops: ps.linkIds.length };
}

function localBestNicOnHost(topology: Topology, gpu: Device, avoid?: Set<string>): Device | null {
  const nics = topology.devices.filter((d) => d.kind === 'nic' && d.hostId === gpu.hostId && d.enabled !== false);
  let best: Device | null = null;
  let bestCost = Infinity;
  for (const n of nics) {
    const c = hostGpuToNicPcieCost(topology, gpu, n, avoid).cost;
    if (c < bestCost) { bestCost = c; best = n; }
  }
  return best;
}

export function resolveGpuNicPath(
  topology: Topology,
  srcGpuId: string,
  dstGpuId: string,
  options?: NicPathOptions,
): NicSelection {
  return resolveGpuNicInternal(topology, srcGpuId, dstGpuId, options, undefined);
}

function resolveGpuNicInternal(
  topology: Topology,
  srcGpuId: string,
  dstGpuId: string,
  options: NicPathOptions | undefined,
  destRailOverride: number | undefined,
): NicSelection & { hostDram?: boolean } {
  const policy = topology.policy;
  const map = new Map(topology.devices.map((d) => [d.id, d]));
  const srcGpu = map.get(srcGpuId);
  const dstGpu = dstGpuId ? map.get(dstGpuId) : undefined;
  const empty = (explanation: string): NicSelection & { hostDram?: boolean } => ({
    nicId: null, intermediateGpuId: null, pathKind: 'none',
    localDeviceIds: [], localLinkIds: [], explanation, capFactor: 0,
  });
  if (!srcGpu || srcGpu.kind !== 'gpu') return empty('源设备不是有效 GPU，无法选择 GPU 出口 NIC');

  const gdr = options?.gdr ?? policy.gdr;
  const pxn = options?.pxn ?? policy.pxn;
  const pxnLevel = policy.pxnLevel;
  const crossHost = Boolean(dstGpu && dstGpu.hostId && dstGpu.hostId !== srcGpu.hostId);
  const iommuBlock = iommuBlocksBareMetalP2p(policy);
  const allowDirectGdr = gdr && !iommuBlock;

  let targetRail: number | undefined = destRailOverride;
  if (targetRail === undefined && dstGpu && crossHost) {
    const dn = localBestNicOnHost(topology, dstGpu);
    if (dn) targetRail = dn.rail;
  }

  const hostNics = topology.devices.filter((d) => d.kind === 'nic' && d.hostId === srcGpu.hostId && d.enabled !== false);
  const hostGpus = topology.devices.filter((d) => d.kind === 'gpu' && d.hostId === srcGpu.hostId && d.enabled !== false);
  if (hostNics.length === 0) return empty(`${srcGpu.label} 所在主机没有可用 NIC`);

  // Build all direct candidates (with GDR or DRAM staging as dictated by gdr flag / IOMMU).
  interface Cand {
    nic: Device;
    kind: 'direct-local' | 'pxn' | 'staging' | 'cross-numa';
    midGpu: Device | null;
    seg: PathSeg;
    capFactor: number;
    hostDram: boolean;
    score: number;
    explanation: string;
  }
  const directCands: Cand[] = [];
  for (const nic of hostNics) {
    const plan = planLocalPcieTransfer(topology, srcGpu, nic, { gdrFlag: gdr, isGpuNic: true });
    if (!plan) continue;
    let pathKind: Cand['kind'] = plan.kind === 'staging' ? 'staging' : (plan.crossesNuma || plan.p2pClass === 'SYS' ? 'cross-numa' : 'direct-local');
    let score = plan.kind === 'staging'
      ? 18 + plan.seg.linkIds.length * 1.5 + (plan.crossesNuma ? 25 : 0)
      : (pathKind === 'cross-numa' ? 26 + plan.seg.linkIds.length : (plan.p2pClass === 'PIX' ? 2 : plan.p2pClass === 'PXB' ? 5 : 8 + plan.seg.linkIds.length));
    // Prefer NICs actually plugged into external fabric when picking egress NIC.
    const plugged = topology.links.some((l) => (l.a === nic.id || l.b === nic.id) && isFabricNetworkLink(topology, l));
    if (!plugged) score += 12;
    if (crossHost && targetRail !== undefined && nic.rail !== targetRail) {
      score += pxn && pxnLevel >= 2 ? 14 : pxn && pxnLevel === 1 ? 3 : 0;
    }
    directCands.push({
      nic, kind: pathKind, midGpu: null, seg: plan.seg, capFactor: plan.capFactor,
      hostDram: plan.hostDramBytesFactor > 0, score,
      explanation: plan.reason,
    });
  }

  const candidates: Cand[] = [...directCands];

  // PXN relay candidates: srcGpu → (NVLink) → midGpu (rail-aligned GPU) → (PCIe GDR) → NIC_r.
  const pxnUsable = pxn && pxnLevel > 0 && crossHost && targetRail !== undefined && allowDirectGdr && policy.gdr !== false;
  if (pxnUsable) {
    for (const nic of hostNics) {
      // Pick midGpu: enabled GPU on src host with best PCIe proximity to nic (prefer rail-matching GPU).
      let bestMid: Device | null = null;
      let bestMidCost = Infinity;
      let bestMidPcieCost = 0;
      for (const g of hostGpus) {
        const c = hostGpuToNicPcieCost(topology, g, nic);
        if (!c.found || c.crossesSmp) continue;
        const railBonus = g.rail === nic.rail ? -1.2 : 0;
        const score = c.cost + railBonus;
        if (score < bestMidCost) {
          bestMidCost = score;
          bestMid = g;
          bestMidPcieCost = c.cost;
        }
      }
      if (!bestMid || bestMid.id === srcGpu.id) continue; // srcGpu itself on that rail → direct candidate covers it
      if (pxnLevel === 1) {
        // pxnLevel=1 only borrows PXN when NIC is not directly reachable via PCIe switch from srcGpu.
        const directInfo = hostGpuToNicPcieCost(topology, srcGpu, nic);
        if (directInfo.found && !directInfo.crossesCpu && !directInfo.crossesSmp) continue;
      }
      const nv = findNvlinkGpuPath(topology, srcGpu.id, bestMid.id, undefined);
      if (!nv) continue;
      // PCIe path from midGpu to NIC (prefer pure PCIe switch path; PIX direct).
      const pcieAdj = buildAdj(topology, (l) => l.medium === 'pcie', (d) => isPcieDeviceKind(d.kind));
      const pcieSeg = dijkstraPath(pcieAdj, bestMid.id, nic.id, (e) => (map.get(e.to)?.kind === 'cpu' ? 4 : 1));
      if (!pcieSeg) continue;
      const joined = joinSegments(topology, [nv.seg, pcieSeg]);
      if (!joined) continue;
      const pcieCapFactor = bestMidPcieCost <= 3 ? 0.95 : bestMidPcieCost <= 6 ? 0.88 : 0.7;
      const pxnPenalty = pxnLevel === 1 ? 5 : 3.2;
      const score = pxnPenalty + joined.linkIds.length * 0.4 + pcieCapFactor * 2
        + (nic.rail !== targetRail ? (pxnLevel >= 2 ? 14 : 4) : 0);
      candidates.push({
        nic, kind: 'pxn', midGpu: bestMid, seg: joined, capFactor: Math.min(0.92, pcieCapFactor * 0.96 + 0.02),
        hostDram: false, score,
        explanation: `PXN（PCI × NVLink 借道）：源 GPU 不直接挤本机错位/跨 socket 的 PCIe 链路，而是先经本机高带宽 NVLink/NVSwitch 把数据交给与目标轨（rail ${nic.rail}）NIC 同 PCIe Switch 的代理 GPU ${bestMid.label}，再由该代理 GPU 通过本地 PCIe GDR 零拷贝 DMA 到 ${nic.label} 发出；数据走 NVLink+PCIe，不经过 CPU DRAM（hostDramBytesFactor=0），跨轨流量直接落在目标轨网络上。`,
      });
    }
  }

  if (candidates.length === 0) return empty('本机 GPU 与所有 NIC 之间均无可用 PCIe/NVLink 路径');
  candidates.sort((a, b) => a.score - b.score || a.nic.id.localeCompare(b.nic.id));
  const best = candidates[0];
  const baseExplain = best.kind === 'pxn'
    ? best.explanation
    : best.kind === 'staging'
      ? `出口 NIC 选择 ${best.nic.label}（pathKind=staging）：${best.explanation}；本地拼接路径 GPU→CPU→NIC 全部沿真实 PCIe 链路。`
      : best.kind === 'cross-numa'
        ? `出口 NIC 选择 ${best.nic.label}（pathKind=cross-numa）：GPU 与 NIC 跨 NUMA/CPU Socket，GDR 虽可经 RC/UPI 硬件 DMA 到达但跨 socket 有效带宽大幅下降（capFactor≈0.35），PXN 可通过同轨代理 GPU 规避此惩罚。`
        : `出口 NIC 选择 ${best.nic.label}（pathKind=direct-local）：${best.explanation}，capFactor=${round2(best.capFactor)}。`;

  return {
    nicId: best.nic.id,
    intermediateGpuId: best.midGpu ? best.midGpu.id : null,
    pathKind: best.kind,
    localDeviceIds: [...best.seg.deviceIds],
    localLinkIds: [...best.seg.linkIds],
    explanation: baseExplain,
    capFactor: round2(best.capFactor),
    hostDram: best.hostDram,
  };
}

/* ============================== Network routing (ECMP / EECMP / Adaptive / Spray) ============================== */

function netEdgeWeight(l: Link): number {
  const eff = Math.max(1, l.speedGbps * l.health);
  return 0.2 + 200 / eff; // faster links preferred; extra-hop penalty via the 0.2 constant
}

interface NetworkPathOutcome {
  seg: PathSeg;
  sport: number;
  qpIndex: number;
  l2Violation: boolean;
}

function computeNetworkPath(
  topology: Topology,
  sourceNic: Device,
  destNic: Device,
  options: RouteOptions,
  avoid?: Set<string>,
): NetworkPathOutcome | null {
  const policy = topology.policy;
  const expectedMedium: LinkMedium = policy.fabric === 'ib' ? 'ib' : 'eth';
  const map = new Map(topology.devices.map((d) => [d.id, d]));
  const adj = buildAdj(
    topology,
    (l) => l.medium === expectedMedium,
    (d) => d.kind === 'nic' || isExternalSwitch(d.kind),
    avoid,
  );
  if (!adj.has(sourceNic.id) || !adj.has(destNic.id)) return null;

  // Reverse shortest-path cost to destination (only from destination outward), never routing fabric traffic
  // through an unrelated server's NIC (except explicit back-to-back peer links).
  const distToDst = new Map<string, number>();
  const done = new Set<string>();
  const heap = new MinHeap();
  distToDst.set(destNic.id, 0);
  heap.push({ id: destNic.id, d: 0 });
  while (heap.size > 0) {
    const cur = heap.pop()!;
    if (done.has(cur.id)) continue;
    done.add(cur.id);
    const curDev = map.get(cur.id);
    const isForeignNic = curDev?.kind === 'nic' && cur.id !== destNic.id;
    for (const e of adj.get(cur.id) ?? []) {
      if (done.has(e.to)) continue;
      if (isForeignNic && e.link.layer !== 'peer') continue;
      const nd = cur.d + netEdgeWeight(e.link);
      const prev = distToDst.get(e.to);
      if (prev === undefined || nd < prev - 1e-12) {
        distToDst.set(e.to, nd);
        heap.push({ id: e.to, d: nd });
      }
    }
  }
  const startDist = distToDst.get(sourceNic.id);
  if (startDist === undefined || !Number.isFinite(startDist)) return null;

  const flowSeed = options.flowSeed ?? (hash32(`flow:${sourceNic.ip || sourceNic.id}>${destNic.ip || destNic.id}`) & 0x7fffffff);
  const qpPerConn = Math.max(1, policy.qpPerConn || 1);
  const qpIndex = options.qpIndex !== undefined
    ? Math.max(0, Math.floor(options.qpIndex))
    : (Math.abs(Math.floor(flowSeed)) % qpPerConn);
  // Standard ECMP entropy: 1 QP → fixed UDP source port (in-order per QP); dport = 4791 (RoCEv2).
  // EECMP additionally keys on DestQP / qpIndex and richer entropy so multiple QPs per connection spread.
  const sport = 49152 + (hash32(`sport:${flowSeed}:${qpIndex}`) % 16384);
  const routingMode = options.ignorePolicyRouting ? 'ecmp' : policy.routing;
  const hasLoad = Boolean(options.linkLoad && Object.keys(options.linkLoad).length > 0);

  const deviceIds: string[] = [sourceNic.id];
  const linkIds: string[] = [];
  let cur = sourceNic.id;
  let hop = 0;

  while (cur !== destNic.id) {
    const dCur = distToDst.get(cur) ?? Infinity;
    const neighbors = (adj.get(cur) ?? []).filter((e) => {
      const dv = distToDst.get(e.to);
      if (dv === undefined || !(dv < dCur - 1e-9)) return false; // strictly closer to dst → loop-free
      const toDev = map.get(e.to)!;
      if (toDev.kind === 'nic' && e.to !== destNic.id && e.link.layer !== 'peer') return false;
      return true;
    });
    if (neighbors.length === 0) return null;

    let chosen: AdjEdge | undefined;
    if (routingMode === 'adaptive') {
      const minNextDist = Math.min(...neighbors.map((e) => distToDst.get(e.to)!));
      let bestScore = Infinity;
      for (const e of neighbors) {
        const load = options.linkLoad?.[e.link.id] ?? 0;
        const jitter = hasLoad ? 0 : ((hash32(`adapt:${flowSeed}:${qpIndex}:${hop}:${e.link.id}`) % 1000) / 1000) * 0.8;
        // Base edge cost + large congestion-load coefficient (big-M load balancing); residual distance tiebreak.
        const score = netEdgeWeight(e.link) + (hasLoad ? 60 * load : jitter) + 0.5 * (distToDst.get(e.to)! - minNextDist);
        if (score < bestScore - 1e-9) {
          bestScore = score;
          chosen = e;
        }
      }
    } else {
      // Equal-cost multipath candidates along shortest paths to destination.
      const minCost = Math.min(...neighbors.map((e) => netEdgeWeight(e.link) + distToDst.get(e.to)!));
      const eq = neighbors.filter((e) => netEdgeWeight(e.link) + distToDst.get(e.to)! <= minCost + 1e-6);
      const pool = eq.length > 0 ? eq : neighbors;

      if (routingMode === 'spray') {
        const h = hash32(`spray:${sourceNic.ip}|${destNic.ip}|${flowSeed}|${qpIndex}|hop${hop}`);
        if (hasLoad && (h & 1) === 0) {
          // 50% load-avoiding spray when live load table is present.
          let minLoad = Infinity;
          for (const e of pool) minLoad = Math.min(minLoad, options.linkLoad?.[e.link.id] ?? 0);
          chosen = pool.find((e) => (options.linkLoad?.[e.link.id] ?? 0) <= minLoad + 1e-6) ?? pool[0];
        } else {
          // Oblivious per-packet spraying: hash(flowSeed, hop) distributes packets across equal-cost exits.
          chosen = pool[h % pool.length];
        }
      } else {
        // ECMP / EECMP: seed depends on flow tuple (+tier seed when hashSeedPerTier=true).
        // Deliberately NO node/hop salt when hashSeedPerTier=false → identical hash across tiers → hash polarization.
        const outTier = pool[0].link.tier ?? 1;
        const tierSeed = policy.hashSeedPerTier ? outTier * 7919 : 0;
        const eecmpExtra = routingMode === 'eecmp' ? `${qpIndex}:${destNic.lid}:${(flowSeed >>> 3) & 0xffff}` : '0';
        const h = hash32(`${sourceNic.ip || sourceNic.id}|${destNic.ip || destNic.id}|${sport}|4791|${eecmpExtra}|${tierSeed}`);
        chosen = pool[h % pool.length];
      }
    }
    if (!chosen) return null;
    deviceIds.push(chosen.to);
    linkIds.push(chosen.link.id);
    cur = chosen.to;
    hop++;
    if (hop > 160) return null;
  }

  const seg = joinSegments(topology, [{ deviceIds, linkIds }]);
  if (!seg) return null;

  let l2Violation = false;
  if (policy.fabric === 'rocev1') {
    const swDevs = seg.deviceIds.map((id) => map.get(id)!).filter((d) => d && isExternalSwitch(d.kind));
    const hasSpine = swDevs.some((d) => d.kind === 'ethSpine' || d.kind === 'ibSpine');
    const leafIds = new Set(swDevs.filter((d) => d.kind === 'ethLeaf' || d.kind === 'ibLeaf').map((d) => d.id));
    l2Violation = hasSpine || leafIds.size > 1;
  }
  return { seg, sport, qpIndex, l2Violation };
}

function networkNodePathFallback(
  topology: Topology,
  src: Device,
  dst: Device,
  avoid?: Set<string>,
): PathSeg | null {
  const adj = buildAdj(topology, (l) => l.medium === 'ib' || l.medium === 'eth', (d) => d.kind === 'nic' || isExternalSwitch(d.kind), avoid);
  return dijkstraPath(adj, src.id, dst.id, (e) => netEdgeWeight(e.link));
}

function computeSegLatencyUs(topology: Topology, seg: PathSeg): number {
  const lm = new Map(topology.links.map((l) => [l.id, l]));
  const dm = new Map(topology.devices.map((d) => [d.id, d]));
  let lat = 0;
  for (const lid of seg.linkIds) {
    const l = lm.get(lid);
    if (!l) continue;
    if (l.medium === 'pcie') lat += 0.35;
    else if (l.medium === 'nvlink') lat += 0.4;
    else if (l.medium === 'smp') lat += 1.5;
    else if (l.medium === 'ib') lat += 0.6;
    else if (l.medium === 'eth') lat += 0.65;
  }
  for (const did of seg.deviceIds.slice(1, -1)) {
    const d = dm.get(did);
    if (!d) continue;
    if (d.kind === 'nvSwitch') lat += 0.4;
    else if (d.kind === 'pcieSwitch') lat += 0.2;
    else if (d.kind === 'ibLeaf' || d.kind === 'ibSpine') lat += 0.15;
    else if (d.kind === 'ethLeaf' || d.kind === 'ethSpine') lat += 0.4;
  }
  return round2(lat);
}

function segHasIntermediateCpu(seg: PathSeg, dm: Map<string, Device>, endpoints: string[]): boolean {
  return seg.deviceIds.slice(1, -1).some((id) => {
    const d = dm.get(id);
    return d?.kind === 'cpu' && !endpoints.includes(id);
  });
}

function protocolEfficiency(fabric: FabricKind): number {
  switch (fabric) {
    case 'ib': return 0.94;
    case 'rocev2': return 0.91;
    case 'rocev1': return 0.92;
    case 'uet': return 0.93;
    default: return 0.91;
  }
}

function routingExplainZh(policy: NetworkPolicy, sport: number, qpIndex: number): string {
  const seedMode = policy.hashSeedPerTier
    ? 'hashSeedPerTier=true（各层使用独立 hash seed tier×7919，层间去相关，缓解哈希极化）'
    : 'hashSeedPerTier=false（各层共享相同 hash seed，无 hop 扰动，多级交换机倾向选择相同序号上行口，演示哈希极化）';
  switch (policy.routing) {
    case 'ecmp':
      return `ECMP 五元组哈希（srcIP/dstIP + sport=${sport} + dport=4791）：同一条 RC QP 固定一个 UDP sport，同一 flowSeed 的所有包严格走同一路径保序；${seedMode}`;
    case 'eecmp':
      return `EECMP 增强多路径熵（当前 qpIndex=${qpIndex}，混入 DestQP/子流熵并离散 sport）：qpPerConn=${policy.qpPerConn} 个 QP 分散到更多等价路径；${seedMode}`;
    case 'adaptive':
      return 'Adaptive Routing（局部拥塞感知）：每跳在通往目的地的候选下一跳中选择 edgeCost + linkLoad×大系数 最小者，绕开高负载链路（无 linkLoad 表时按确定性流哈希分散）';
    case 'spray':
      return 'Packet Spraying（oblivious per-packet spraying）：按 hash(flowSeed, hop) 在等价下一跳间逐包散列（调用方逐包变化 flowSeed 即逐包换路；若提供 linkLoad 则 50% 概率避让高载链路）';
    default:
      return `routing=${policy.routing}`;
  }
}

function failRoute(
  kind: RouteResult['kind'],
  error: string,
  explanation: string,
  nicIds: string[] = [],
): RouteResult {
  return {
    ok: false, deviceIds: [], linkIds: [], kind, error, explanation,
    nicIds, traversesHostBridge: false, crossesNuma: false,
    hostDramBytesFactor: 0, effectiveCapGbps: 0, baseLatencyUs: 0,
  };
}

export function findPath(
  topology: Topology,
  srcId: string,
  dstId: string,
  options?: RouteOptions,
): RouteResult {
  const opts = options ?? {};
  const purpose = opts.purpose ?? 'p2p';
  const policy = topology.policy;
  const map = new Map(topology.devices.map((d) => [d.id, d]));
  const lm = new Map(topology.links.map((l) => [l.id, l]));
  const src = map.get(srcId);
  const dst = map.get(dstId);
  if (!src || !dst) {
    return failRoute('rdma', '源或目的设备不存在', `srcId=${srcId} 或 dstId=${dstId} 不在当前拓扑中`);
  }
  if (src.id === dst.id) {
    return failRoute('loopback', '源与目的相同（不支持自环作为跨设备路径）', `${src.label} 是同一设备；如需本机回环测试请使用同机第二块 GPU/NIC 或专用 loopback 端口`, [src.kind === 'nic' ? src.id : ''].filter(Boolean));
  }
  if (src.enabled === false || dst.enabled === false) {
    return failRoute('rdma', '源或目的设备已被禁用（enabled=false）', `${src.enabled === false ? src.label : dst.label} 处于禁用状态`, []);
  }
  const avoid = new Set(opts.avoidLinkIds ?? []);

  // Management / Subnet Manager MAD or management-plane paths over network links.
  if (purpose === 'sm' || purpose === 'mgmt') {
    const madMedium: 'ib' | 'eth' = policy.fabric === 'ib' || src.kind === 'ibLeaf' || src.kind === 'ibSpine' ? 'ib' : 'eth';
    const madAdj = buildAdj(
      topology,
      (l) => l.medium === madMedium,
      (d) => d.kind === 'nic' || (madMedium === 'ib' ? d.kind === 'ibLeaf' || d.kind === 'ibSpine' : d.kind === 'ethLeaf' || d.kind === 'ethSpine'),
      avoid,
    );
    const expandSwitchOnly = (id: string) => id === dst.id || map.get(id)?.kind !== 'nic';
    let seg: PathSeg | null = null;
    let anchorNote = '';
    if (src.kind === 'sm') {
      // Logical SM node has no physical data port: originate MAD visualization from a managed IB root switch
      // that actually reaches dst over physical links so deviceIds/linkIds remain 100% real and adjacent.
      const roots = topology.devices
        .filter((d) => (madMedium === 'ib' ? d.kind === 'ibSpine' || d.kind === 'ibLeaf' : isExternalSwitch(d.kind)) && d.enabled !== false)
        .sort((a, b) => (a.kind === b.kind ? a.label.localeCompare(b.label) : a.kind.includes('Spine') ? -1 : 1));
      for (const rsw of roots) {
        if (rsw.id === dst.id) continue;
        const cand = dijkstraPath(madAdj, rsw.id, dst.id, (e) => netEdgeWeight(e.link), expandSwitchOnly);
        if (cand && cand.linkIds.length > 0) { seg = cand; anchorNote = `${rsw.label}`; break; }
      }
    } else if (dst.kind === 'sm') {
      const roots = topology.devices
        .filter((d) => (madMedium === 'ib' ? d.kind === 'ibSpine' || d.kind === 'ibLeaf' : isExternalSwitch(d.kind)) && d.enabled !== false)
        .sort((a, b) => (a.kind === b.kind ? a.label.localeCompare(b.label) : a.kind.includes('Spine') ? -1 : 1));
      for (const rsw of roots) {
        if (rsw.id === src.id) continue;
        const cand = dijkstraPath(madAdj, src.id, rsw.id, (e) => netEdgeWeight(e.link), expandSwitchOnly);
        if (cand && cand.linkIds.length > 0) { seg = cand; anchorNote = `${rsw.label}`; break; }
      }
    } else {
      seg = dijkstraPath(madAdj, src.id, dst.id, (e) => netEdgeWeight(e.link), expandSwitchOnly);
    }
    if (!seg) {
      return failRoute('mgmt', '管理网络无可用路径', 'SM/MAD 管理路径依赖 IB（或对应管理以太网）物理链路；请确认交换机和 NIC 管理/数据链路处于 up 状态');
    }
    let cap = Infinity;
    for (const lid of seg.linkIds) {
      const l = lm.get(lid)!;
      cap = Math.min(cap, l.speedGbps * l.health * 0.94);
    }
    const nicIds = seg.deviceIds.map((id) => map.get(id)!).filter((d) => d && d.kind === 'nic').map((d) => d.id);
    const vl = purpose === 'sm' ? 'VL15（管理 VLAN/虚拟通道，QP0 SMP）' : '管理队列';
    const explanation = src.kind === 'sm' || dst.kind === 'sm'
      ? `SM 管理路径（${vl}）：OpenSM 逻辑节点通过带外/管理代理从托管交换机 ${anchorNote} 端口下发 SMP/MAD，画面路径从真实物理交换机 ${anchorNote} 起跳（每段均为真实 ${madMedium} 链路，严格相邻）`
      : `管理平面路径（${purpose}，${vl}）：沿已建立的网络链路转发管理数据包`;
    return {
      ok: true, deviceIds: seg.deviceIds, linkIds: seg.linkIds, kind: 'mgmt',
      explanation,
      nicIds, traversesHostBridge: false, crossesNuma: false,
      hostDramBytesFactor: 0, effectiveCapGbps: round1(Number.isFinite(cap) ? cap : 400),
      baseLatencyUs: computeSegLatencyUs(topology, seg) + 0.5,
    };
  }

  const isNetSrcOrDst = isExternalSwitch(src.kind) || isExternalSwitch(dst.kind);
  const sameHost = Boolean(src.hostId && dst.hostId && src.hostId === dst.hostId && !isNetSrcOrDst);

  // NVLink GPU↔GPU domain spans single-server HGX as well as rack-scale NVL72 planes (cross-tray hostId).
  if (src.kind === 'gpu' && dst.kind === 'gpu' && !isNetSrcOrDst) {
    const nv = findNvlinkGpuPath(topology, src.id, dst.id, opts.linkLoad, avoid);
    if (nv) {
      const seg = nv.seg;
      const injCap = Math.min(nvlinkInjectionGbps(topology, src.id), nvlinkInjectionGbps(topology, dst.id));
      let directBw = 0;
      for (const lid of seg.linkIds) {
        const l = lm.get(lid)!;
        directBw = Math.max(directBw, l.speedGbps * l.health);
      }
      const baseBw = injCap > 0 ? injCap : directBw;
      const cap = round1(Math.max(1, baseBw * 0.9));
      const domainNote = src.hostId !== dst.hostId ? '（跨计算托盘、同属一个机架级 NVLink 高带宽域，不经外部 IB/RoCE 网络）' : '';
      const explanation = nv.viaNvSwitchId
        ? `NVLink P2P（NVL）${domainNote}：${src.label} → ${map.get(nv.viaNvSwitchId)?.label ?? 'NVSwitch'} → ${dst.label}，经 NVSwitch crossbar 单跳交换直达（真实链路逐段相连，不经过 PCIe/CPU/Host Bridge，hostDramBytesFactor=0）。训练时 NCCL 会在该 GPU 的全部 NVLink 通道（H100 合计 450GB/s/向=3600Gb/s，B200/NVL72 双向合计 900GB/s/向）间 striping，此处显示当前最轻载/最优的共享 NVSwitch 代表路径；有效容量按端点 NVLink 注入上限 × 0.9 协议/交换效率估算。`
        : `NVLink P2P（NVL）${domainNote}：沿 ${seg.deviceIds.map((id) => map.get(id)?.label ?? id).join(' → ')} 的 NVLink 直连/桥接路径传输（不经过 CPU/PCIe Host Bridge，hostDramBytesFactor=0）。`;
      return {
        ok: true, deviceIds: [...seg.deviceIds], linkIds: [...seg.linkIds], kind: 'nvlink', p2pClass: 'NVL',
        explanation, nicIds: [], traversesHostBridge: false, crossesNuma: false,
        hostDramBytesFactor: 0, effectiveCapGbps: cap,
        baseLatencyUs: computeSegLatencyUs(topology, seg) + 0.3,
      };
    }
  }

  /* ---------- Same-host local communication ---------- */
  if (sameHost) {
    // PCIe P2P or host DRAM staging fallback (GPU-GPU or GPU↔NIC / CPU↔GPU etc.).
    const isGpuNic = (src.kind === 'gpu' && dst.kind === 'nic') || (src.kind === 'nic' && dst.kind === 'gpu');
    const plan = planLocalPcieTransfer(topology, src, dst, { gdrFlag: policy.gdr, isGpuNic, avoid });
    if (!plan) {
      return failRoute('pcie-p2p', '本机 PCIe 子图不连通，无法到达目标设备', `${src.label} 与 ${dst.label} 在同一主机内，但 PCIe 树之间没有连通路径（检查 CPU↔PCIeSwitch 上行或设备 PCIe 连接）`);
    }
    const dm = map;
    const crossesNuma = plan.crossesNuma || (segHasIntermediateCpu(plan.seg, dm, [src.id, dst.id]) && src.numa !== dst.numa);
    const cap = round1(computeLocalSegmentCapGbps(topology, plan.seg, plan.capFactor));
    const nicIds = [src, dst].filter((d) => d.kind === 'nic').map((d) => d.id);
    const nodeLabels = plan.seg.deviceIds.map((id) => dm.get(id)?.label ?? id).join(' → ');
    const explanation = `${src.label} → ${dst.label}（${plan.kind === 'staging' ? '主机内存中转 staging/SHM' : plan.p2pClass}）：${plan.reason}。实际路径：${nodeLabels}。有效带宽受路径最窄 PCIe 链路（含 MPS/编码开销）与拓扑因子 capFactor=${round2(plan.capFactor)} 约束（穿 CPU SoC 是硬件 DMA 而非 CPU 核心 memcpy）${policy.virtualMachine && !policy.acsRedirect ? '；警告：VM 未开 ACS 隔离' : ''}。`;
    return {
      ok: true, deviceIds: [...plan.seg.deviceIds], linkIds: [...plan.seg.linkIds],
      kind: plan.kind, p2pClass: plan.p2pClass, explanation, nicIds,
      traversesHostBridge: plan.traversesBridge || segHasIntermediateCpu(plan.seg, dm, [src.id, dst.id]),
      crossesNuma,
      hostDramBytesFactor: plan.hostDramBytesFactor,
      effectiveCapGbps: cap,
      baseLatencyUs: computeSegLatencyUs(topology, plan.seg) + (plan.kind === 'staging' ? 1.8 : 0.6),
    };
  }

  /* ---------- Management fabric endpoints ---------- */
  if (isNetSrcOrDst && src.hostId === null && dst.hostId === null) {
    const seg = networkNodePathFallback(topology, src, dst, avoid);
    if (!seg) return failRoute('rdma', '两台网络设备之间无可用网络路径', '检查交换机间链路 medium、status 与 Fabric 策略是否一致');
    let cap = Infinity;
    for (const lid of seg.linkIds) cap = Math.min(cap, lm.get(lid)!.speedGbps * lm.get(lid)!.health * 0.94);
    return {
      ok: true, deviceIds: seg.deviceIds, linkIds: seg.linkIds, kind: 'rdma',
      explanation: `网络设备间路径：${seg.deviceIds.map((id) => map.get(id)?.label).join(' → ')}`,
      nicIds: [], traversesHostBridge: false, crossesNuma: false,
      hostDramBytesFactor: 0, effectiveCapGbps: round1(Number.isFinite(cap) ? cap : 100),
      baseLatencyUs: computeSegLatencyUs(topology, seg),
    };
  }

  /* ---------- Cross-host RDMA / network path ---------- */
  const isVerbs = purpose === 'verbs';
  const allowPxn = !isVerbs && policy.pxn && policy.pxnLevel > 0 && policy.gdr && !iommuBlocksBareMetalP2p(policy);

  interface SrcCand {
    nic: Device;
    seg: PathSeg;
    capFactor: number;
    hostDram: boolean;
    pxnUsed: boolean;
    midGpuId: string | null;
    explain: string;
  }
  interface DstCand {
    nic: Device;
    seg: PathSeg; // forward: destNic → dst
    capFactor: number;
    hostDram: boolean;
    explain: string;
    localRank: number;
  }

  const buildSrcCandidates = (): SrcCand[] => {
    if (src.kind === 'nic') {
      return [{ nic: src, seg: pointSeg(src.id), capFactor: 1, hostDram: false, pxnUsed: false, midGpuId: null, explain: '源设备本身即 NIC/HCA，数据直接从该网口进入网络' }];
    }
    if (!src.hostId) return [];
    const hostNics = topology.devices.filter((d) => d.kind === 'nic' && d.hostId === src.hostId && d.enabled !== false);
    if (hostNics.length === 0) return [];

    if (src.kind === 'gpu') {
      if (isVerbs) {
        // Verbs: fixed QP bound to one local HCA port → choose PCIe-closest NIC; NO PXN rail switching.
        const fixedNic = localBestNicOnHost(topology, src, avoid) ?? hostNics[0];
        const plan = planLocalPcieTransfer(topology, src, fixedNic, { gdrFlag: policy.gdr, isGpuNic: true, avoid });
        if (!plan) return [];
        return [{
          nic: fixedNic, seg: plan.seg, capFactor: plan.capFactor, hostDram: plan.hostDramBytesFactor > 0,
          pxnUsed: false, midGpuId: null,
          explain: `verbs RC QP 绑定固定本地 HCA 端口 ${fixedNic.label}（PCIe 最近 NIC，不启用 PXN 换轨）；本地段：${plan.reason}`,
        }];
      }
      const dstGpuId = dst.kind === 'gpu' ? dst.id : '';
      const sel = resolveGpuNicInternal(topology, src.id, dstGpuId, { gdr: policy.gdr, pxn: allowPxn }, opts.destRail);
      const out: SrcCand[] = [];
      if (sel.nicId && sel.localDeviceIds.length > 0) {
        const nic = map.get(sel.nicId)!;
        const seg = joinSegments(topology, [{ deviceIds: sel.localDeviceIds, linkIds: sel.localLinkIds }]);
        if (seg) {
          out.push({
            nic, seg, capFactor: sel.capFactor, hostDram: sel.pathKind === 'staging',
            pxnUsed: sel.pathKind === 'pxn', midGpuId: sel.intermediateGpuId,
            explain: sel.explanation,
          });
        }
      }
      // Fallback alternatives (other NICs on source host) in case preferred NIC's network port is disconnected.
      const others = hostNics
        .filter((n) => !out.some((c) => c.nic.id === n.id))
        .map((n) => ({ n, c: hostGpuToNicPcieCost(topology, src as Device, n, avoid).cost }))
        .sort((a, b) => a.c - b.c);
      for (const { n } of others) {
        const plan = planLocalPcieTransfer(topology, src, n, { gdrFlag: policy.gdr, isGpuNic: true, avoid });
        if (!plan) continue;
        out.push({
          nic: n, seg: plan.seg, capFactor: plan.capFactor, hostDram: plan.hostDramBytesFactor > 0,
          pxnUsed: false, midGpuId: null,
          explain: `备选出口 NIC ${n.label}（首选 NIC 网络不可达或无连接时切换）：${plan.reason}`,
        });
      }
      return out;
    }

    // CPU or storage source: host PCIe path to host NIC (storage can DMA directly to NIC).
    const scored = hostNics.map((n) => ({ n, info: hostCpuOrStorageToNicCost(topology, src, n, avoid) }))
      .sort((a, b) => a.info.cost - b.info.cost);
    const out: SrcCand[] = [];
    for (const { n, info } of scored) {
      if (!info.seg) continue;
      out.push({
        nic: n, seg: info.seg, capFactor: info.crossesSmp ? 0.35 : 0.9, hostDram: false,
        pxnUsed: false, midGpuId: null,
        explain: `源 ${src.label} 经本机 PCIe 路径直达 NIC ${n.label}${info.crossesSmp ? '（跨 socket SMP，带宽折减）' : ''}`,
      });
    }
    return out;
  };

  const buildDstCandidates = (sourceNic: Device): DstCand[] => {
    if (dst.kind === 'nic') {
      return [{
        nic: dst, seg: pointSeg(dst.id), capFactor: 1, hostDram: false, localRank: 0,
        explain: '目的设备本身即 NIC/HCA，数据送达该网口',
      }];
    }
    if (!dst.hostId) return [];
    const hostNics = topology.devices.filter((d) => d.kind === 'nic' && d.hostId === dst.hostId && d.enabled !== false);
    const list: DstCand[] = [];
    for (const n of hostNics) {
      if (dst.kind === 'gpu') {
        const plan = planLocalPcieTransfer(topology, dst, n, { gdrFlag: policy.gdr, isGpuNic: true, avoid });
        if (!plan) continue;
        const localRank = plan.p2pClass === 'PIX' && plan.kind === 'pcie-p2p' ? 0
          : plan.p2pClass === 'PXB' && plan.kind === 'pcie-p2p' ? 2
            : plan.kind === 'staging' ? 6 + plan.seg.linkIds.length * 0.5 : 4 + plan.seg.linkIds.length * 0.3;
        const railPenalty = isVerbs
          ? (n.rail === sourceNic.rail ? 0 : 50) // verbs: remote DestQP resides on fixed rail NIC preferred
          : 0;
        const pxnRailBonus = !isVerbs && allowPxn && n.rail === sourceNic.rail ? -0.5 : 0;
        list.push({
          nic: n, seg: reverseSeg(plan.seg), capFactor: plan.capFactor,
          hostDram: plan.hostDramBytesFactor > 0, localRank: localRank + railPenalty + pxnRailBonus,
          explain: plan.kind === 'staging'
            ? `目的侧 GDR 不可用/受限（${plan.reason}），报文到达 ${n.label} 后先落入目的机 DRAM 再中转至 ${dst.label}`
            : `目的侧由 ${n.label} 经 PCIe GDR DMA 直接写入 ${dst.label}（${plan.p2pClass}，不走 CPU DRAM）`,
        });
      } else {
        const info = hostCpuOrStorageToNicCost(topology, dst, n, avoid);
        if (!info.seg) continue;
        list.push({
          nic: n, seg: reverseSeg(info.seg), capFactor: info.crossesSmp ? 0.35 : 0.9,
          hostDram: false, localRank: info.cost,
          explain: `目的侧由 ${n.label} 经本机 PCIe 写入 ${dst.label}`,
        });
      }
    }
    if (isVerbs) {
      // Fixed remote NIC for QP: prefer same rail, then lowest local rank; no PXN auto-rail switching.
      const sorted = [...list].sort((a, b) => {
        const ar = a.nic.rail === sourceNic.rail ? 0 : 1;
        const br = b.nic.rail === sourceNic.rail ? 0 : 1;
        return ar - br || a.localRank - b.localRank || a.nic.id.localeCompare(b.nic.id);
      });
      return sorted.slice(0, 1);
    }
    list.sort((a, b) => a.localRank - b.localRank || a.nic.id.localeCompare(b.nic.id));
    return list;
  };

  const srcCands = buildSrcCandidates();
  if (srcCands.length === 0) {
    return failRoute('rdma', '源端无法到达本机出口 NIC', '源主机没有可用 NIC，或源设备到所有本机 NIC 的 PCIe 路径均断开/不可用');
  }

  let l2BlockedError: { message: string; explanation: string } | null = null;
  let lastLocalInfo = '';
  let triedPairs = 0;

  for (const sc of srcCands) {
    const sourceNic = sc.nic;
    if (isIbFabric(policy.fabric)) {
      if (sourceNic.lid === 0xffff || sourceNic.lid <= 0) {
        return failRoute('rdma', 'LID 未分配（Subnet Manager 尚未完成初始化）', `IB NIC ${sourceNic.label} lid=0x${(sourceNic.lid & 0xffff).toString(16)}（未分配）：IB 子网要求 Subnet Manager 扫描拓扑并分配 LID、计算下发 LFT 后才能通信；请开启 smEnabled 并运行 SM Sweep（或恢复出厂预设 LID）`, [sourceNic.id]);
      }
    }
    const dstCands = buildDstCandidates(sourceNic);
    for (const dc of dstCands) {
      const destNic = dc.nic;
      if (sourceNic.id === destNic.id) continue;
      if (isIbFabric(policy.fabric) && (destNic.lid === 0xffff || destNic.lid <= 0)) {
        return failRoute('rdma', 'LID 未分配（Subnet Manager 尚未完成初始化）', `目的 IB NIC ${destNic.label} LID 未分配（lid=0x${(destNic.lid & 0xffff).toString(16)}）：请运行 SM Sweep 完成子网初始化`, [destNic.id]);
      }
      triedPairs++;
      const netOut = computeNetworkPath(topology, sourceNic, destNic, opts, avoid);
      if (!netOut) continue;
      if (netOut.l2Violation) {
        l2BlockedError = {
          message: 'RoCEv1 无法跨三层子网/跨 Spine 路由（仅限同二层广播域）',
          explanation: 'RoCEv1 无 IP 头（EtherType 0x8915 直接封装在以太网帧内），普通三层 IP 路由器与 Leaf-Spine 跨子网转发不能转发 RoCEv1 报文；请改用 RoCEv2（UDP/IP，可跨 L3 路由），或确保通信两端 NIC 位于同一 Leaf/同一 VLAN 二层域内',
        };
        continue;
      }

      const full = joinSegments(topology, [sc.seg, netOut.seg, dc.seg]);
      if (!full) continue;

      // End-to-end bottleneck: min(network min-link rate × protocol efficiency, source local cap, dest local cap).
      let netMinRaw = Infinity;
      for (const lid of netOut.seg.linkIds) {
        const l = lm.get(lid)!;
        if (l.status === 'down') { netMinRaw = 0; break; }
        netMinRaw = Math.min(netMinRaw, l.speedGbps * l.health);
      }
      const eff = purpose === 'tcp' || opts.opcode === 'TCP_SEND' ? 0.88 : protocolEfficiency(policy.fabric);
      const netCap = Number.isFinite(netMinRaw) ? netMinRaw * eff : 100000;
      const srcCap = sc.seg.linkIds.length > 0 ? computeLocalSegmentCapGbps(topology, sc.seg, sc.capFactor) : netCap;
      const dstCap = dc.seg.linkIds.length > 0 ? computeLocalSegmentCapGbps(topology, dc.seg, dc.capFactor) : netCap;
      const effectiveCap = round1(Math.max(1, Math.min(netCap, srcCap, dstCap)));

      // Bridge traversal strictly reflects host PCIe tree passing through a CPU Root Complex on local segments.
      const bridgeExact = (sc.seg.linkIds.length > 0 && segHasIntermediateCpu(sc.seg, map, [src.id, sourceNic.id]))
        || (dc.seg.linkIds.length > 0 && segHasIntermediateCpu(dc.seg, map, [destNic.id, dst.id]));
      const srcCrossNuma = sc.seg.linkIds.some((id) => lm.get(id)?.medium === 'smp')
        || (src.kind === 'gpu' && sc.seg.deviceIds.some((id) => { const d = map.get(id); return d?.kind === 'cpu' && d.numa !== src.numa; }));
      const dstCrossNuma = dc.seg.linkIds.some((id) => lm.get(id)?.medium === 'smp')
        || (dst.kind === 'gpu' && dc.seg.deviceIds.some((id) => { const d = map.get(id); return d?.kind === 'cpu' && d.numa !== dst.numa; }));
      const crossesNuma = srcCrossNuma || dstCrossNuma;

      const anyDramStaging = sc.hostDram || dc.hostDram;
      const hostDramBytesFactor = anyDramStaging ? 2 : 0;
      const kind: RouteResult['kind'] = purpose === 'tcp' || opts.opcode === 'TCP_SEND'
        ? 'tcp'
        : sc.pxnUsed ? 'pxn' : 'rdma';

      const netSwitches = netOut.seg.deviceIds
        .map((id) => map.get(id)!)
        .filter((d) => d && isExternalSwitch(d.kind))
        .map((d) => d.label);
      const netHopDesc = netSwitches.length > 0 ? `交换机路径 ${netSwitches.join(' → ')}（${netSwitches.length} 跳交换节点）` : 'NIC↔NIC 直连（无交换机跳）';

      let baseLat = computeSegLatencyUs(topology, full)
        + (policy.fabric === 'ib' ? 0.6 : purpose === 'tcp' ? 2.5 : 0.95)
        + (policy.iommuMode === 'translated' ? (policy.atsEnabled ? 0.2 : 1.2) : 0)
        + (sc.pxnUsed ? 0.8 : 0)
        + (anyDramStaging ? 2.0 : 0);
      baseLat = round2(baseLat);

      const mtu = policy.fabric === 'ib' ? policy.ibMtu : policy.ethMtu;
      const netDetail = policy.fabric === 'ib'
        ? `IB（LID 寻址，SL=${opts.priority ?? 0}，VL0，MTU=${mtu}B，链路层基于信用流控${policy.ibCcaEnabled ? '，IB CCA 拥塞控制开启' : ''}，LID 源/目=${sourceNic.lid}/0x${destNic.lid.toString(16)}）`
        : policy.fabric === 'rocev2'
          ? `RoCEv2（EtherType 0x0800 / UDP dport=4791，DSCP=${policy.dscp}→优先级 PFC=${policy.pfcPriority}，CNP 优先级=${policy.cnpPriority}，MTU=${mtu}B；PFC=${policy.pfcEnabled ? '开' : '关'}，ECN=${policy.ecnEnabled ? '开' : '关'}，DCQCN α=${round2(policy.gAlpha)}）`
          : policy.fabric === 'rocev1'
            ? `RoCEv1（EtherType 0x8915，同二层域转发）`
            : `${policy.fabric.toUpperCase()} over Ethernet（MTU=${mtu}B）`;

      const explanation = [
        `端到端路径：${full.deviceIds.map((id) => map.get(id)?.label ?? id).join(' → ')}。`,
        `【源侧接入】${sc.explain}`,
        `【网络段】${netHopDesc}，${netDetail}。${routingExplainZh(policy, netOut.sport, netOut.qpIndex)}。`,
        `【目的侧交付】${dc.explain}。`,
        `【瓶颈与指标】effectiveCapGbps=${effectiveCap} Gb/s 取三者最小值：网络段瓶颈 ${round1(netCap)} Gb/s（最窄链路×协议效率 ${eff}）、源本地瓶颈 ${round1(srcCap)} Gb/s、目的本地瓶颈 ${round1(dstCap)} Gb/s——因此 PCIe Gen4 x16、跨 socket（SYS capFactor≈0.35）或 GDR 关闭 DRAM 中转都会真实拉低端到端吞吐。hostDramBytesFactor=${hostDramBytesFactor}${anyDramStaging ? '（发生主机 DRAM 中转 bounce）' : '（NVLink/PCIe DMA 直达，不占主机 DRAM 拷贝）'}；traversesHostBridge=${bridgeExact}，crossesNuma=${crossesNuma}${opts.avoidLinkIds?.length ? `；已避让 ${opts.avoidLinkIds.length} 条指定链路` : ''}。`,
      ].join('\n');

      return {
        ok: true,
        deviceIds: [...full.deviceIds],
        linkIds: [...full.linkIds],
        kind,
        explanation,
        nicIds: Array.from(new Set([sourceNic.id, destNic.id])),
        traversesHostBridge: bridgeExact,
        crossesNuma,
        hostDramBytesFactor,
        effectiveCapGbps: effectiveCap,
        baseLatencyUs: baseLat,
        ...(sc.pxnUsed && sc.midGpuId ? { intermediateGpuId: sc.midGpuId } : {}),
      };
    }
    lastLocalInfo = `已尝试源 NIC ${sourceNic.label} 到目的机全部 ${dstCands.length} 张候选 NIC`;
    if (isVerbs) break; // fixed QP pair: do not silently rebind to another HCA
  }

  if (l2BlockedError) {
    return failRoute('rdma', l2BlockedError.message, `${l2BlockedError.explanation}（${lastLocalInfo}）`);
  }

  const crossHint = !policy.pxn
    ? '当前 policy.pxn=false：若网络为纯轨道/分区拓扑（跨轨无 Spine 或物理断连），开启 PXN 可让源 GPU 经 NVLink 借道目标轨 GPU/NIC 发出。'
    : policy.pxn && policy.pxnLevel === 0
      ? 'policy.pxnLevel=0 已禁用 PXN；纯轨道网络跨轨流量需开启 PXN（pxnLevel=1/2）。'
      : '若使用 rail-only（无 Spine）拓扑，跨轨通信必须源 GPU 与目标轨代理 GPU 同属一个 NVLink 域（PXN 机内换轨）且目的侧可达同轨 NIC。';
  return failRoute(
    purpose === 'tcp' ? 'tcp' : 'rdma',
    isIbFabric(policy.fabric) ? '源 NIC 与目的 NIC 之间无可用 IB 网络路径' : '源 NIC 与目的 NIC 之间无可用以太网/RoCE 网络路径',
    `在匹配 policy.fabric=${policy.fabric}（链路 medium=${policy.fabric === 'ib' ? 'ib' : 'eth'}）且 status≠down 的网络子图上找不到通路（已检查 ${triedPairs} 组 NIC 候选，最后信息：${lastLocalInfo}）。请检查：1) NIC 是否通过 fabric-down 连到 Leaf；2) Leaf-Spine fabric-up 是否连通及 oversubscription 线缆；3) 链路是否被 down 或 avoidLinkIds 排除；4) medium 是否与 Fabric 制式一致。${crossHint}`,
  );
}

function hostCpuOrStorageToNicCost(
  topology: Topology,
  dev: Device,
  nic: Device,
  avoid?: Set<string>,
): { seg: PathSeg | null; cost: number; crossesSmp: boolean } {
  const pcieAdj = buildAdj(topology, (l) => l.medium === 'pcie', (d) => isPcieDeviceKind(d.kind), avoid);
  const p = dijkstraPath(pcieAdj, dev.id, nic.id, (e) => 1 + (e.link.medium === 'smp' ? 5 : 0));
  if (p) return { seg: p, cost: p.linkIds.length, crossesSmp: false };
  const psAdj = buildAdj(topology, (l) => l.medium === 'pcie' || l.medium === 'smp', (d) => isPcieDeviceKind(d.kind), avoid);
  const ps = dijkstraPath(psAdj, dev.id, nic.id, (e) => (e.link.medium === 'smp' ? 5 : 1));
  if (ps) return { seg: ps, cost: ps.linkIds.length + 20, crossesSmp: true };
  return { seg: null, cost: 1e6, crossesSmp: true };
}

/* ============================== Switch forwarding tables (LFT / L3 ECMP) ============================== */

function shortestPathOnNetworkMedium(
  topology: Topology,
  fromId: string,
  toId: string,
  medium: 'ib' | 'eth',
): PathSeg | null {
  const map = new Map(topology.devices.map((d) => [d.id, d]));
  const adj = buildAdj(topology, (l) => l.medium === medium, (d) => d.kind === 'nic' || isExternalSwitch(d.kind));
  return dijkstraPath(adj, fromId, toId, () => 1, (id) => {
    if (id === toId || id === fromId) return true;
    return map.get(id)?.kind !== 'nic'; // switches only in the interior of fabric paths
  });
}

export function getSwitchForwardingRows(topology: Topology, switchId: string): SwitchForwardRow[] {
  const dm = new Map(topology.devices.map((d) => [d.id, d]));
  const sw = dm.get(switchId);
  if (!sw) return [];
  if (sw.kind === 'sm') {
    const ibSwitches = topology.devices.filter((d) => d.kind === 'ibLeaf' || d.kind === 'ibSpine');
    const ibNics = topology.devices.filter((d) => d.kind === 'nic' && d.lid > 0 && d.lid !== 0xffff);
    const unassigned = topology.devices.filter((d) => d.kind === 'nic' && (d.lid <= 0 || d.lid === 0xffff));
    const rows: SwitchForwardRow[] = [{
      key: `SM · ${topology.policy.smEnabled ? '启用' : '停用'}`,
      label: `管理 ${ibSwitches.length} 台 IB 交换机`,
      nextHop: 'LID / LFT 子网管理',
      detail: `已分配 LID 的 NIC ${ibNics.length} 张，未分配 ${unassigned.length} 张（lid=0xffff）；按 DLID 经各交换机 LFT 逐跳转发`,
    }];
    for (const s of ibSwitches.slice(0, 24)) {
      rows.push({
        key: `Switch LID ${s.lid > 0 && s.lid !== 0xffff ? '0x' + s.lid.toString(16).padStart(4, '0') : '未分配'}`,
        label: s.label,
        nextHop: `${s.portCount} 端口`,
        detail: s.kind === 'ibSpine' ? 'Spine LFT（下行指向 Leaf 方向端口）' : 'Leaf LFT（本地端口直转 + Spine 上行）',
      });
    }
    return rows;
  }
  if (!isExternalSwitch(sw.kind)) return [];

  const isIbSwitch = sw.kind === 'ibLeaf' || sw.kind === 'ibSpine';
  const hostLabel = (hostId: string | null) => topology.hosts.find((h) => h.id === hostId)?.label ?? '';

  if (isIbSwitch) {
    if (sw.lid === 0xffff) {
      return [{
        key: 'LFT 未就绪',
        label: 'Subnet Manager 未完成初始化',
        nextHop: '—',
        detail: `本交换机 LID=0xffff（lid 未分配）：SM 尚未分配 LID 与计算 LFT，请开启 SM 并运行 SM Sweep`,
      }];
    }
    const portCache = new Map<string, number>();
    const ibLinksOnSw = topology.links.filter((l) => l.medium === 'ib' && (l.a === sw.id || l.b === sw.id));
    ibLinksOnSw.forEach((l, idx) => portCache.set(l.id, idx + 1));

    const nics = topology.devices
      .filter((d) => d.kind === 'nic' && d.enabled !== false)
      .sort((a, b) => a.lid - b.lid || a.label.localeCompare(b.label));
    const validLidNics = nics.filter((n) => n.lid > 0 && n.lid !== 0xffff);
    const unassigned = nics.filter((n) => n.lid <= 0 || n.lid === 0xffff);

    if (validLidNics.length === 0) {
      return [{
        key: 'DLID 0xffff',
        label: '下游 NIC LID 均未分配',
        nextHop: '—',
        detail: `lid=0xffff / 未分配（${unassigned.length} 张 NIC）：SM 尚未完成子网初始化，无有效 LFT 转发表项`,
      }];
    }

    const rows: SwitchForwardRow[] = [];
    if (unassigned.length > 0) {
      rows.push({
        key: 'DLID 0xffff',
        label: `${unassigned.length} 张 NIC 的 LID 未分配`,
        nextHop: '不转发（LID 无效）',
        detail: `lid=0xffff 表示 SM 未分配 LID；受影响 NIC：${unassigned.map((d) => d.label).join('、')}`,
      });
    }
    for (const nic of validLidNics) {
      const key = `DLID 0x${nic.lid.toString(16).padStart(4, '0').toUpperCase()}`;
      const label = `${nic.label}${hostLabel(nic.hostId) ? ` (${hostLabel(nic.hostId)})` : ''}`;
      const p = shortestPathOnNetworkMedium(topology, sw.id, nic.id, 'ib');
      if (!p || p.linkIds.length === 0) {
        rows.push({
          key, label,
          nextHop: nic.id === sw.id ? '本机' : '不可达',
          detail: p && p.linkIds.length === 0 ? '本地端口' : 'IB 子图无 up 路径到目的 LID，LFT 下一跳不可用',
        });
        continue;
      }
      const linkId = p.linkIds[0];
      const link = topology.links.find((l) => l.id === linkId)!;
      const nextId = p.deviceIds[1];
      const nextDev = dm.get(nextId);
      const port = portCache.get(linkId) ?? 1;
      const healthNote = link.health < 1 ? ` · link health ${link.health}` : '';
      rows.push({
        key,
        label,
        nextHop: `${nextDev?.label ?? nextId} (port ${port})`,
        linkId,
        detail: `LFT → port ${port} · VL${link.vl ?? 0}${p.deviceIds.length > 3 ? ` · 经 ${p.deviceIds.length - 2} 级交换到目的` : ' · 直连出口'}${healthNote}`,
      });
    }
    return rows;
  }

  // Ethernet leaf/spine: L3 ECMP next-hop rows per destination NIC IP / subnet prefix.
  const adj = buildAdj(topology, (l) => l.medium === 'eth', (d) => d.kind === 'nic' || isExternalSwitch(d.kind));
  const ethLinksOnSw = topology.links.filter((l) => l.medium === 'eth' && (l.a === sw.id || l.b === sw.id));
  const portCache = new Map<string, number>();
  ethLinksOnSw.forEach((l, idx) => portCache.set(l.id, idx + 1));

  const nics = topology.devices
    .filter((d) => d.kind === 'nic' && d.enabled !== false && Boolean(d.ip))
    .sort((a, b) => a.ip.localeCompare(b.ip, undefined, { numeric: true }) || a.label.localeCompare(b.label));

  const policy = topology.policy;
  const modeDetail = policy.routing === 'ecmp'
    ? 'ECMP hash(dport=4791,sport)'
    : policy.routing === 'eecmp'
      ? `EECMP hash(dport=4791,sport,destQP) · qpPerConn=${policy.qpPerConn}`
      : policy.routing === 'adaptive'
        ? 'Adaptive 局部拥塞感知下一跳（基于等价 L3 候选出口）'
        : 'Spraying hash(flowSeed,hop) 逐包散列候选出口';

  const rows: SwitchForwardRow[] = [];
  for (const nic of nics) {
    // BFS hop-distance from destination NIC back to all nodes for equal-cost next-hop computation.
    const distHop = new Map<string, number>();
    const q: string[] = [nic.id];
    distHop.set(nic.id, 0);
    while (q.length) {
      const cur = q.shift()!;
      const curDev = dm.get(cur)!;
      const dHop = distHop.get(cur)!;
      if (curDev?.kind === 'nic' && cur !== nic.id) continue;
      for (const e of adj.get(cur) ?? []) {
        if (distHop.has(e.to)) continue;
        distHop.set(e.to, dHop + 1);
        q.push(e.to);
      }
    }
    const dSw = distHop.get(sw.id);
    const key = nic.ip;
    const label = `${nic.label} · ${ipPrefix24(nic.ip)}`;
    if (dSw === undefined) {
      rows.push({ key, label, nextHop: '不可达', detail: '无匹配目的前缀的 up 以太网转发路径' });
      continue;
    }
    const nextHops = (adj.get(sw.id) ?? []).filter((e) => {
      const dh = distHop.get(e.to);
      return dh !== undefined && 1 + dh === dSw;
    });
    for (const e of nextHops) {
      const nhDev = dm.get(e.to)!;
      const port = portCache.get(e.link.id) ?? 1;
      rows.push({
        key,
        label,
        nextHop: `${nhDev.label} (port ${port})`,
        linkId: e.link.id,
        detail: `${modeDetail} · ${port} 口出${e.link.tier ? ` · tier ${e.link.tier}` : ''} · DSCP ${policy.dscp}`,
      });
    }
  }
  return rows;
}

/* ============================== nvidia-smi topo -m & lspci -t formatters ============================== */

function nvlinkConnectedComponentIds(topology: Topology): Map<string, number> {
  const comp = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const d of topology.devices) {
    if (d.kind === 'gpu' || d.kind === 'nvSwitch') adj.set(d.id, []);
  }
  for (const l of topology.links) {
    if (l.medium !== 'nvlink' || l.status === 'down') continue;
    if (adj.has(l.a) && adj.has(l.b)) {
      adj.get(l.a)!.push(l.b);
      adj.get(l.b)!.push(l.a);
    }
  }
  let cid = 0;
  for (const id of adj.keys()) {
    if (comp.has(id)) continue;
    const myCid = ++cid;
    const q = [id];
    comp.set(id, myCid);
    while (q.length) {
      const cur = q.shift()!;
      for (const nb of adj.get(cur) ?? []) {
        if (!comp.has(nb)) { comp.set(nb, myCid); q.push(nb); }
      }
    }
  }
  return comp;
}

function sharedNvSwitchCount(topology: Topology, aId: string, bId: string): number {
  const kindById = new Map<string, DeviceKind>();
  const aNeighbors = new Set<string>();
  for (const d of topology.devices) kindById.set(d.id, d.kind);
  for (const l of topology.links) {
    if (l.medium !== 'nvlink' || l.status === 'down') continue;
    if (l.a === aId) aNeighbors.add(l.b);
    else if (l.b === aId) aNeighbors.add(l.a);
  }
  const swSet = new Set<string>();
  for (const l of topology.links) {
    if (l.medium !== 'nvlink' || l.status === 'down') continue;
    const other = l.a === bId ? l.b : l.b === bId ? l.a : null;
    if (other && aNeighbors.has(other) && kindById.get(other) === 'nvSwitch') {
      swSet.add(other);
    }
  }
  return swSet.size;
}

function formatMatrix(gpus: Device[], topology: Topology, compMap: Map<string, number>): string[] {
  const n = gpus.length;
  const labels = gpus.map((_, i) => `GPU${i}`);
  const cells: string[][] = [];
  for (let i = 0; i < n; i++) {
    const row: string[] = [];
    for (let j = 0; j < n; j++) {
      if (i === j) { row.push('X'); continue; }
      const a = gpus[i];
      const b = gpus[j];
      if (compMap.get(a.id) !== undefined && compMap.get(a.id) === compMap.get(b.id)) {
        const shared = sharedNvSwitchCount(topology, a.id, b.id);
        row.push(`NV${Math.max(1, Math.min(4, shared))}`);
        continue;
      }
      const rel = analyzePcieRelation(topology, a, b);
      let cls = rel.baseClass;
      if (topology.policy.acsRedirect && (cls === 'PIX' || cls === 'PXB')) {
        cls = cls === 'PIX' ? 'PHB' : 'NODE';
      }
      row.push(cls);
    }
    cells.push(row);
  }
  const w = Math.max(8, ...labels.map((l) => l.length + 4));
  const lines: string[] = [];
  lines.push('GPU'.padEnd(w) + labels.map((l) => l.padEnd(w)).join('').trimEnd());
  for (let i = 0; i < n; i++) {
    lines.push(labels[i].padEnd(w) + cells[i].map((c) => c.padEnd(w)).join('').trimEnd());
  }
  return lines;
}

export function formatNvidiaSmiTopo(topology: Topology): string {
  const compMap = nvlinkConnectedComponentIds(topology);
  const out: string[] = [];
  out.push('NVLink / PCIe GPU Topology Matrix (nvidia-smi topo -m style, 虚拟拓扑矩阵按当前拓扑与 policy.acsRedirect 计算)');
  out.push('');

  interface Section { title: string; gpus: Device[]; numas: number[] }
  const sections: Section[] = [];
  for (const host of topology.hosts) {
    const gpus = topology.devices.filter((d) => d.kind === 'gpu' && d.hostId === host.id);
    if (gpus.length === 0) continue;
    const cpus = topology.devices.filter((d) => d.kind === 'cpu' && d.hostId === host.id);
    const numas = Array.from(new Set(cpus.length ? cpus.map((c) => c.numa) : Array.from({ length: host.numaNodes }, (_, i) => i))).sort((a, b) => a - b);
    sections.push({ title: `${host.label} (${host.model})`, gpus, numas });
  }
  const orphanGpus = topology.devices.filter((d) => d.kind === 'gpu' && (d.hostId === null || !topology.hosts.some((h) => h.id === d.hostId)));
  if (orphanGpus.length > 0) sections.push({ title: 'External / Unassigned GPUs', gpus: orphanGpus, numas: [0, 1] });

  sections.forEach((sec, idx) => {
    if (sections.length > 1 || topology.hosts.length > 1) out.push(`# ${sec.title}`);
    out.push(...formatMatrix(sec.gpus, topology, compMap));
    out.push('');
    out.push('CPU Affinity:');
    for (const numa of sec.numas) {
      const start = Math.max(0, numa) * 32;
      out.push(`  NUMA ${numa}: ${start}-${start + 31}`);
    }
    // Map matrix GPU# labels to physical GPU label / BDF.
    const mapping = sec.gpus.map((g, i) => `GPU${i}=${g.label}${g.bdf ? `(${g.bdf})` : ''}`).join(', ');
    out.push(`GPU 映射: ${mapping}`);
    if (idx < sections.length - 1) out.push('');
  });

  out.push('');
  out.push('Legend:');
  out.push('  X   : Self（对角线自身）');
  out.push('  NV# : Connection traversing NVLink（同一 NVLink 连通域可达；# 为共享 NVSwitch 平面数 1..4 的教学简化标注）');
  out.push('  PIX : Connection traversing at most a single PCIe bridge（同一 PCIe Switch 且未触发 ACS 上行重定向）');
  out.push('  PXB : Connection traversing multiple PCIe bridges（跨多级 PCIe Switch，但不穿越 Host Bridge）');
  out.push('  PHB : Connection traversing PCIe Host Bridge / Root Complex（经 CPU Host Bridge/同 RP 回折，或 ACS 上拉）');
  out.push('  NODE: Connection traversing Host Bridge within a NUMA node（同 NUMA 跨 Root Port / PCIe Switch 分支）');
  out.push('  SYS : Connection traversing PCIe as well as the SMP interconnect (UPI/Infinity Fabric) between NUMA nodes');
  return out.join('\n');
}

function formatGt(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

export function formatLspciTree(topology: Topology): string {
  const dm = new Map(topology.devices.map((d) => [d.id, d]));
  const adj = new Map<string, { to: string; link: Link }[]>();
  for (const d of topology.devices) {
    if (isPcieDeviceKind(d.kind) && d.enabled !== false) adj.set(d.id, []);
  }
  for (const l of topology.links) {
    if (l.medium !== 'pcie') continue;
    if (adj.has(l.a) && adj.has(l.b)) {
      adj.get(l.a)!.push({ to: l.b, link: l });
      adj.get(l.b)!.push({ to: l.a, link: l });
    }
  }

  const nodeLine = (dev: Device, link?: Link): string => {
    const bdf = dev.bdf ?? '0000:???:00.0';
    const kindTag = `[${dev.kind}]`;
    if (!link) {
      return `${bdf} ${kindTag} ${dev.model} (${dev.label})`;
    }
    const gen = link.pcieGen ?? dev.pcieGen ?? 5;
    const capGt = pcieGt(gen);
    const capLanes = link.lanes || 16;
    if (link.status === 'down') {
      return `${bdf} ${kindTag} ${dev.model} (${dev.label}) | LnkSta: Down (disabled), Width x0 | LnkCap: Speed ${formatGt(capGt)}GT/s, Width x${capLanes}`;
    }
    let staGt = capGt;
    let staLanes = capLanes;
    const h = link.health;
    if (h < 0.99) {
      if (h <= 0.3) {
        staGt = Math.max(2.5, capGt / 4);
        staLanes = Math.max(1, Math.floor(capLanes / 2));
      } else {
        staGt = Math.max(2.5, capGt / 2); // health=0.5 on Gen5 → 16GT/s downgraded
      }
    }
    const speedNote = staGt < capGt ? ' (downgraded)' : '';
    const widthNote = staLanes < capLanes ? ' (downgraded)' : '';
    let line = `${bdf} ${kindTag} ${dev.model} (${dev.label}) | LnkSta: Speed ${formatGt(staGt)}GT/s${speedNote}, Width x${staLanes}${widthNote}`;
    if (staGt < capGt || staLanes < capLanes) {
      line += ` | LnkCap: Speed ${formatGt(capGt)}GT/s, Width x${capLanes} (LnkSta < LnkCap)`;
    }
    return line;
  };

  const visited = new Set<string>();
  const lines: string[] = [];
  lines.push('PCIe Device Tree (lspci -t / lspci -vv style, 按 CPU Root Complex 域展开；PCIe 链路 speedGbps 为单向 raw，显示值为协商 GT/s 与宽度)');
  lines.push('');

  const sortedChildren = (id: string) => (adj.get(id) ?? [])
    .filter((e) => !visited.has(e.to))
    .sort((a, b) => {
      const ba = dm.get(a.to)?.bdf ?? '';
      const bb = dm.get(b.to)?.bdf ?? '';
      return ba.localeCompare(bb) || a.to.localeCompare(b.to);
    });

  const dfs = (id: string, prefix: string) => {
    const children = sortedChildren(id);
    children.forEach((e, idx) => {
      if (visited.has(e.to)) return;
      visited.add(e.to);
      const last = idx === children.length - 1;
      const connector = '+-';
      lines.push(`${prefix}${connector}${nodeLine(dm.get(e.to)!, e.link)}`);
      dfs(e.to, prefix + (last ? '   ' : '|  '));
    });
  };

  for (const host of topology.hosts) {
    const cpus = topology.devices
      .filter((d) => d.kind === 'cpu' && d.hostId === host.id && d.enabled !== false)
      .sort((a, b) => a.numa - b.numa || a.label.localeCompare(b.label));
    if (cpus.length === 0) continue;
    lines.push(`服务器 ${host.label} (${host.model}):`);
    for (const cpu of cpus) {
      const domain = cpu.bdf ? cpu.bdf.split(':')[0] : '0000';
      visited.add(cpu.id);
      const busHex = cpu.bdf ? cpu.bdf.split(':')[1] : '00';
      lines.push(`+-[${domain}:${busHex}] Root Complex / Host Bridge: ${nodeLine(cpu)}`);
      dfs(cpu.id, '  ');
    }
    lines.push('');
  }

  // Any remaining PCIe components without a CPU root (e.g. orphan switches / hostId=null devices).
  const remainingRoots = Array.from(adj.keys()).filter((id) => !visited.has(id))
    .sort((a, b) => (dm.get(a)?.bdf ?? '').localeCompare(dm.get(b)?.bdf ?? ''));
  if (remainingRoots.length > 0) {
    lines.push('未挂载到 CPU Root Complex 的 PCIe 子树（孤儿/外部 PCIe 设备）:');
    for (const rid of remainingRoots) {
      if (visited.has(rid)) continue;
      // Pick component minimum-BDF node as representative root of this island.
      visited.add(rid);
      const dev = dm.get(rid)!;
      lines.push(`+-[unrooted] ${nodeLine(dev)}`);
      dfs(rid, '  ');
    }
  }

  const smpLinks = topology.links.filter((l) => l.medium === 'smp');
  if (smpLinks.length > 0) {
    lines.push('');
    lines.push('CPU SMP / 一致性互连（非 PCIe 数据链路，用于跨 Socket SYS 路径）:');
    for (const l of smpLinks) {
      lines.push(`  ${dm.get(l.a)?.label ?? l.a} (${dm.get(l.a)?.bdf ?? '-'}) <--UPI/Infinity Fabric ${l.speedGbps}Gb/s [${l.status}]--> ${dm.get(l.b)?.label ?? l.b} (${dm.get(l.b)?.bdf ?? '-'})`);
    }
  }

  return lines.join('\n');
}

/* ============================== Apply fabric patterns (DIY backbone generator) ============================== */

export function applyFabricPattern(
  topology: Topology,
  pattern: TopologyPattern,
  options?: FabricApplyOptions,
): { topology: Topology; ok: boolean; message: string; costDelta: number } {
  const originalCost = computeTopologyCapacity(topology).costCredits;
  const before = topology;
  const next = cloneTopology(topology);
  const policy = next.policy;
  const isIb = isIbFabric(policy.fabric);
  const fabricMedium: 'ib' | 'eth' = isIb ? 'ib' : 'eth';
  const leafKind: DeviceKind = isIb ? 'ibLeaf' : 'ethLeaf';
  const spineKind: DeviceKind = isIb ? 'ibSpine' : 'ethSpine';
  const mtu = isIb ? policy.ibMtu : policy.ethMtu;
  const linkPriority = isIb ? 0 : policy.pfcPriority;

  // Preserve NIC line-rate knowledge before stripping old external links.
  const origNicSpeed = new Map<string, number>();
  for (const d of topology.devices) {
    if (d.kind === 'nic') origNicSpeed.set(d.id, inferNicSpeed(before, d));
  }
  const oversubPolicy = (policy as NetworkPolicy & { oversubscription?: number }).oversubscription;
  const oversub = clampNum(options?.oversubscription ?? oversubPolicy ?? 1, 1, 1, 64);
  const radix = clampInt(options?.leafRadix, 64, 8, 512);
  const speedOverride = options?.speedGbps && options.speedGbps > 0 ? options.speedGbps : undefined;
  const getNicSpeed = (nic: Device) => origNicSpeed.get(nic.id) ?? 400;
  const downSpeedFor = (nic: Device) => speedOverride ?? getNicSpeed(nic);

  // Remove external switches and all external fabric links; keep all in-server internal links (layer === 'internal').
  const removedSwitchIds = new Set(next.devices.filter((d) => isExternalSwitch(d.kind)).map((d) => d.id));
  next.devices = next.devices.filter((d) => !isExternalSwitch(d.kind));
  next.links = next.links.filter((l) => l.layer === 'internal' && !removedSwitchIds.has(l.a) && !removedSwitchIds.has(l.b));

  const b = new Builder(next);
  const nics = next.devices.filter((d) => d.kind === 'nic' && d.enabled !== false);
  let message = '';
  let ok = true;
  let postLayout: ((t: Topology) => void) | null = null;

  const makeSwitch = (kind: DeviceKind, label: string, portCount = radix): Device => b.addDevice({
    kind,
    label,
    hostId: null,
    model: kind === 'ibLeaf'
      ? 'NVIDIA Quantum-2 NDR IB Leaf (SHARP capable)'
      : kind === 'ibSpine'
        ? 'NVIDIA Quantum-2 NDR IB Spine (SHARP capable)'
        : kind === 'ethLeaf'
          ? '51.2T RoCEv2 Ethernet Leaf'
          : '51.2T RoCEv2 Ethernet Spine',
    lid: isIb ? b.allocLid() : 0,
    ip: isIb ? '' : b.allocSwitchIp(),
    portCount,
    cost: kind === 'ibLeaf' || kind === 'ethLeaf' ? 22 : 34,
    rail: -1,
  });

  const addNetLink = (
    a: string, bId: string, layer: Link['layer'], tier: number, speed: number, label: string,
  ): Link => b.addLink({
    a, b: bId, medium: fabricMedium, speedGbps: speed, lanes: 1,
    layer, tier, mtuBytes: mtu, priority: linkPriority, label,
  });

  switch (pattern) {
    case 'clos': {
      const built = buildClosFabric(b, {
        nics, medium: fabricMedium, oversubscription: oversub, leafRadix: radix,
        grouping: 'balanced', connectSpines: true, getNicSpeed, ...(speedOverride ? { speedOverride } : {}),
      });
      const baseDownSp = speedOverride ?? (nics[0] ? getNicSpeed(nics[0]) : 400);
      message = `已重建两层 Clos（${built.leaves.length} Leaf + ${built.spines.length} Spine）：全部 ${nics.length} 张 NIC 平均分组接入 Leaf（fabric-down，${fmtSpeed(baseDownSp)}G 基准），每个 Leaf 到每个 Spine 各 1 条 fabric-up，单链路速率按 (Leaf下行总带宽 / 收敛比${oversub}:1) / Spine数 精确分配，因此每层下行:上行带宽比严格为 ${oversub}:1。${isIb ? 'IB 链路 MTU=' + mtu + '，SHARP 硬件能力已开启（需在策略中启用）' : 'RoCEv2 链路 MTU=' + mtu + '，priority=' + linkPriority + '，以太网交换机 sharpCapable=false'}。`;
      break;
    }
    case 'rail-clos': {
      const built = buildClosFabric(b, {
        nics, medium: fabricMedium, oversubscription: oversub, leafRadix: radix,
        grouping: 'rail', connectSpines: true, getNicSpeed, ...(speedOverride ? { speedOverride } : {}),
      });
      const rails = new Set(built.leaves.map((l) => l.rail)).size;
      message = `已重建 Rail-optimized Clos（rail-clos）：${rails} 个 rail 共 ${built.leaves.length} 张 RailLeaf（同轨 NIC 进同一轨 Leaf，超出端口基数 ${radix} 时该轨拆多张 Leaf），${built.spines.length} 个 Spine 连接全部 Rail Leaf 使跨轨流量仍经 Spine 线速互通；收敛比 ${oversub}:1 按各 Leaf 带宽精确配置。`;
      break;
    }
    case 'rail-only': {
      const built = buildClosFabric(b, {
        nics, medium: fabricMedium, oversubscription: oversub, leafRadix: radix,
        grouping: 'rail', connectSpines: false, getNicSpeed, ...(speedOverride ? { speedOverride } : {}),
      });
      const rails = new Set(built.leaves.map((l) => l.rail)).size;
      message = `已构建 Rail-only 纯轨道网络：${rails} 个独立轨道共 ${built.leaves.length} 张 RailLeaf，完全不建跨轨 Spine / fabric-up 链路——同轨跨机通信只过 1 个 Leaf（无 Spine 收敛），不同轨 NIC 在数据面上彼此隔离；跨轨流量只能借助机内高带宽域（NVLink/HB）转发（NCCL PXN：开启 policy.pxn 后源 GPU 借道本机目标轨代理 GPU 的同轨 NIC 发出），这会带来 NVLink 转发带宽税（bandwidth tax）但显著降低网络成本。`;
      break;
    }
    case 'fat-tree-3': {
      // Three-tier teaching Core / Aggregation / Edge folded fat-tree (bounded ≤ 40 switches).
      const totalNics = nics.length;
      const maxDown = Math.max(2, Math.min(radix - 1, Math.floor((radix * oversub) / (1 + oversub)) || Math.floor(radix / 2)));
      const targetEdges = Math.max(4, Math.min(24, Math.ceil(totalNics / Math.max(1, maxDown))));
      let pods = targetEdges >= 12 ? 4 : targetEdges >= 6 ? 3 : 2;
      let edgesPerPod = Math.max(1, Math.ceil(targetEdges / pods));
      if (totalNics < pods) { pods = 1; edgesPerPod = Math.max(1, totalNics); }
      if (pods * edgesPerPod > totalNics && totalNics > 0) {
        edgesPerPod = Math.max(1, Math.ceil(totalNics / pods));
      }
      let aggsPerPod = Math.max(2, Math.min(4, Math.ceil(edgesPerPod / oversub)));
      let cores = Math.max(2, Math.min(8, aggsPerPod));
      // Guarantee ≤ 40 switches budget (Edge + Agg + Core).
      while (pods * edgesPerPod + pods * aggsPerPod + cores > 40 && aggsPerPod > 1) {
        aggsPerPod--;
        cores = Math.max(1, Math.min(cores, aggsPerPod));
      }

      const totalEdges = pods * edgesPerPod;
      const edgeSw: { dev: Device; pod: number; idx: number; downBw: number }[] = [];
      const aggSw: { dev: Device; pod: number; idx: number; downBw: number }[] = [];
      const coreSw: Device[] = [];

      const chunkSize = Math.max(1, Math.ceil(Math.max(1, totalNics) / Math.max(1, totalEdges)));
      for (let p = 0; p < pods; p++) {
        for (let e = 0; e < edgesPerPod; e++) {
          const globalEdgeIdx = p * edgesPerPod + e;
          const slice = totalNics > 0 ? nics.slice(globalEdgeIdx * chunkSize, (globalEdgeIdx + 1) * chunkSize) : [];
          if (totalNics > 0 && slice.length === 0) continue;
          const edge = b.addDevice({
            kind: leafKind, label: `Edge-P${p}E${e}`, hostId: null,
            model: isIb ? 'Fat-tree Tier-1 Edge (IB ToR)' : 'Fat-tree Tier-1 Edge (RoCE ToR)',
            lid: isIb ? b.allocLid() : 0, ip: isIb ? '' : b.allocSwitchIp(),
            portCount: radix, cost: 22, rail: -1,
          });
          let downBw = 0;
          for (const nic of slice) {
            const sp = downSpeedFor(nic);
            downBw += sp;
            addNetLink(nic.id, edge.id, 'fabric-down', 1, sp, `${fmtSpeed(sp)}G 接入`);
          }
          edgeSw.push({ dev: edge, pod: p, idx: e, downBw });
        }
        for (let a = 0; a < aggsPerPod; a++) {
          const agg = b.addDevice({
            kind: spineKind, label: `Agg-P${p}A${a}`, hostId: null,
            model: isIb ? 'Fat-tree Aggregation (IB)' : 'Fat-tree Aggregation (Ethernet)',
            lid: isIb ? b.allocLid() : 0, ip: isIb ? '' : b.allocSwitchIp(),
            portCount: radix, cost: 34, rail: -1,
          });
          aggSw.push({ dev: agg, pod: p, idx: a, downBw: 0 });
        }
      }
      for (let c = 0; c < cores; c++) {
        coreSw.push(b.addDevice({
          kind: spineKind, label: `Core-${c}`, hostId: null,
          model: isIb ? 'Fat-tree Core (IB Core Switch)' : 'Fat-tree Core (L3 Core Switch)',
          lid: isIb ? b.allocLid() : 0, ip: isIb ? '' : b.allocSwitchIp(),
          portCount: radix, cost: 34, rail: -1,
        }));
      }

      // Wire Edge → Agg within each pod.
      for (const e of edgeSw) {
        const podAggs = aggSw.filter((a) => a.pod === e.pod);
        if (podAggs.length === 0) continue;
        const perLink = (e.downBw / oversub) / podAggs.length;
        for (const a of podAggs) {
          addNetLink(e.dev.id, a.dev.id, 'fabric-up', 2, perLink, `${fmtSpeed(perLink)}G Edge-Agg`);
          a.downBw += perLink; // capacity entering this Agg from its edge-facing ports
        }
      }
      // Wire Agg → Core across pods.
      for (const a of aggSw) {
        const perLink = (a.downBw / oversub) / Math.max(1, coreSw.length);
        for (const c of coreSw) {
          addNetLink(a.dev.id, c.id, 'fabric-up', 3, perLink, `${fmtSpeed(perLink)}G Agg-Core`);
        }
      }

      postLayout = (t: Topology) => {
        const placeRow = (prefix: string, z: number, gap: number) => {
          const list = t.devices.filter((d) => isExternalSwitch(d.kind) && d.label.startsWith(prefix));
          list.forEach((d, i) => {
            if (d.pinned === true) return;
            d.pos = { x: round2((i - (list.length - 1) / 2) * gap), y: 1.0, z };
          });
        };
        placeRow('Edge-', -18, 6);
        placeRow('Agg-', -30, 6);
        placeRow('Core-', -42, 8);
      };
      message = `已生成三层 Fat-tree-3（Core / Aggregation / Edge）：${pods} 个 Pod，共 ${edgeSw.length} Edge + ${aggSw.length} Aggregation + ${coreSw.length} Core = ${edgeSw.length + aggSw.length + coreSw.length} 台交换机（≤40 教学规模上限），全部 ${totalNics} 张 NIC 接入 Edge。层间链路按 ${oversub}:1 带宽收敛比配置（pod 内流量走 Edge→Agg→Edge，跨 pod 走 Edge→Agg→Core→Agg→Edge；通用最短路径路由天然支持三层跳数，不假设固定两跳）。注意：多层串联时跨 pod 端到端收敛近似按各层收敛比相乘理解。`;
      break;
    }
    case 'dragonfly': {
      const groups = nics.length >= 8 ? 3 : 2;
      const leavesPerGroup = 2;
      const totalLeaves = groups * leavesPerGroup;
      const chunkSize = Math.max(1, Math.ceil(Math.max(1, nics.length) / totalLeaves));
      interface DfLeaf { dev: Device; group: number; slot: number; downBw: number }
      const dfLeaves: DfLeaf[] = [];
      for (let g = 0; g < groups; g++) {
        for (let s = 0; s < leavesPerGroup; s++) {
          const idx = g * leavesPerGroup + s;
          const slice = nics.slice(idx * chunkSize, (idx + 1) * chunkSize);
          const leaf = b.addDevice({
            kind: leafKind, label: `DF-G${g}L${s}`, hostId: null,
            model: isIb ? 'Dragonfly Router (IB)' : 'Dragonfly Router (Ethernet)',
            lid: isIb ? b.allocLid() : 0, ip: isIb ? '' : b.allocSwitchIp(),
            portCount: radix, cost: 22, rail: -1,
          });
          let downBw = 0;
          for (const nic of slice) {
            const sp = downSpeedFor(nic);
            downBw += sp;
            addNetLink(nic.id, leaf.id, 'fabric-down', 1, sp, `${fmtSpeed(sp)}G 终端接入`);
          }
          dfLeaves.push({ dev: leaf, group: g, slot: s, downBw });
        }
      }
      const avgDown = nics.reduce((acc, n) => acc + downSpeedFor(n), 0) / Math.max(1, totalLeaves);
      const linkCap = Math.max(nics.length ? downSpeedFor(nics[0]) : 400, (avgDown / oversub) * 0.6);
      const addedPairs = new Set<string>();
      const addDfEdge = (a: DfLeaf, bLeaf: DfLeaf, label: string) => {
        const key = a.dev.id < bLeaf.dev.id ? `${a.dev.id}|${bLeaf.dev.id}` : `${bLeaf.dev.id}|${a.dev.id}`;
        if (addedPairs.has(key)) return;
        addedPairs.add(key);
        addNetLink(a.dev.id, bLeaf.dev.id, 'fabric-up', 2, linkCap, `${fmtSpeed(linkCap)}G ${label}`);
      };
      // Intra-group all-to-all local links.
      for (let g = 0; g < groups; g++) {
        const inG = dfLeaves.filter((l) => l.group === g);
        for (let i = 0; i < inG.length; i++) {
          for (let j = i + 1; j < inG.length; j++) addDfEdge(inG[i], inG[j], 'local');
        }
      }
      // Global inter-group links: complete ring/chord between group representatives + per-slot parallel global links.
      for (let g1 = 0; g1 < groups; g1++) {
        for (let g2 = g1 + 1; g2 < groups; g2++) {
          for (let s = 0; s < leavesPerGroup; s++) {
            const a = dfLeaves.find((l) => l.group === g1 && l.slot === s)!;
            const bLeaf = dfLeaves.find((l) => l.group === g2 && l.slot === (g1 + s) % leavesPerGroup)!;
            addDfEdge(a, bLeaf, 'global');
          }
          // Ensure group representative cross-links for robust multi-path minimal/non-minimal routing.
          addDfEdge(dfLeaves.find((l) => l.group === g1 && l.slot === 0)!, dfLeaves.find((l) => l.group === g2 && l.slot === 0)!, 'global-rep');
        }
      }
      postLayout = (t: Topology) => {
        const groupCols = Math.min(3, groups);
        dfLeaves.forEach((meta) => {
          const d = t.devices.find((x) => x.id === meta.dev.id);
          if (!d || d.pinned === true) return;
          const cx = ((meta.group % groupCols) - (groupCols - 1) / 2) * 24;
          const cz = -18 - Math.floor(meta.group / groupCols) * 14;
          const offsets: [number, number][] = leavesPerGroup === 2 ? [[-3.2, 0], [3.2, 0]] : [[-3.2, -2.5], [3.2, -2.5], [-3.2, 2.5], [3.2, 2.5]];
          const [ox, oz] = offsets[meta.slot % offsets.length];
          d.pos = { x: round2(cx + ox), y: 1.0, z: round2(cz + oz) };
        });
      };
      message = `已生成 Dragonfly 简化教学模型：${groups} 个 group（每组 ${leavesPerGroup} 台接入路由器，共 ${dfLeaves.length} 台外部交换机）+ 终端 NIC→Leaf。组内 Leaf 全互联（local 链路），组间经 global 链路相连形成任意组可达图。本模型为 compact dragonfly 简化画法（非标准 Dragonfly+ 全独立交换机组拓扑），路由由通用最短路径 Dijkstra 完成，无需固定 Clos 跳数假设；端到端容量还受 global 链路束带宽约束。`;
      break;
    }
    case 'torus-2d': {
      const cols = nics.length <= 8 ? 2 : nics.length <= 24 ? 3 : nics.length <= 48 ? 4 : 6;
      const baseCount = Math.min(24, Math.max(4, Math.ceil(Math.max(1, nics.length) / 4)));
      const rows = Math.max(2, Math.ceil(baseCount / cols));
      const L = rows * cols;
      const chunkSize = Math.max(1, Math.ceil(Math.max(1, nics.length) / L));
      interface TorusNode { dev: Device; r: number; c: number; downBw: number }
      const nodes: TorusNode[] = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          const slice = nics.slice(idx * chunkSize, (idx + 1) * chunkSize);
          const leaf = b.addDevice({
            kind: leafKind, label: `Torus-${r}-${c}`, hostId: null,
            model: isIb ? '2D-Torus 接入/路由交换机 (IB)' : '2D-Torus 接入/路由交换机 (Eth)',
            lid: isIb ? b.allocLid() : 0, ip: isIb ? '' : b.allocSwitchIp(),
            portCount: radix, cost: 22, rail: -1,
          });
          let downBw = 0;
          for (const nic of slice) {
            const sp = downSpeedFor(nic);
            downBw += sp;
            addNetLink(nic.id, leaf.id, 'fabric-down', 1, sp, `${fmtSpeed(sp)}G 网格接入`);
          }
          nodes.push({ dev: leaf, r, c, downBw });
        }
      }
      const nodeAt = (r: number, c: number) => nodes[r * cols + c];
      const pairs: [TorusNode, TorusNode][] = [];
      const pairSet = new Set<string>();
      const addGridPair = (a: TorusNode, bNode: TorusNode) => {
        if (a.dev.id === bNode.dev.id) return;
        const key = a.dev.id < bNode.dev.id ? `${a.dev.id}|${bNode.dev.id}` : `${bNode.dev.id}|${a.dev.id}`;
        if (pairSet.has(key)) return;
        pairSet.add(key);
        pairs.push([a, bNode]);
      };
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          addGridPair(nodeAt(r, c), nodeAt(r, (c + 1) % cols)); // right neighbor (wrap = torus dimension X)
          addGridPair(nodeAt(r, c), nodeAt((r + 1) % rows, c)); // down neighbor (wrap = torus dimension Y)
        }
      }
      const degree = new Map<string, number>();
      for (const [a, bNode] of pairs) {
        degree.set(a.dev.id, (degree.get(a.dev.id) ?? 0) + 1);
        degree.set(bNode.dev.id, (degree.get(bNode.dev.id) ?? 0) + 1);
      }
      for (const [a, bNode] of pairs) {
        const upA = a.downBw / oversub;
        const upB = bNode.downBw / oversub;
        const perPortA = upA / Math.max(1, degree.get(a.dev.id) ?? 1);
        const perPortB = upB / Math.max(1, degree.get(bNode.dev.id) ?? 1);
        const sp = Math.max(1, Math.min(perPortA, perPortB));
        addNetLink(a.dev.id, bNode.dev.id, 'fabric-up', 2, sp, `${fmtSpeed(sp)}G torus 邻居`);
      }
      postLayout = (t: Topology) => {
        for (const n of nodes) {
          const d = t.devices.find((x) => x.id === n.dev.id);
          if (!d || d.pinned === true) return;
          d.pos = { x: round2((n.c - (cols - 1) / 2) * 7.5), y: 1.0, z: round2(-15 - n.r * 7.5) };
        }
      };
      message = `已生成二维 Torus（torus-2d）：${rows} 行 × ${cols} 列共 ${L} 台外部交换机排成二维环面网格（水平/垂直相邻互连并含边界环绕回绕链路），NIC 就近分组接入所属网格节点（fabric-down）。流量可在二维网格上沿多跳邻居转发（通用 Dijkstra 最短路径支持多跳 torus 路由）；注意边缘包裹链路在 3D 中显示为长跳线。`;
      break;
    }
    case 'back-to-back': {
      // No switches: direct NIC↔NIC peer links arranged in a connected ring ordered by (rail, host order).
      const hostOrder = new Map(next.hosts.map((h, i) => [h.id, i]));
      const sortedNics = [...nics].sort((a, b) => (a.rail - b.rail) || ((hostOrder.get(a.hostId ?? '') ?? 0) - (hostOrder.get(b.hostId ?? '') ?? 0)) || a.id.localeCompare(b.id));
      const added = new Set<string>();
      if (sortedNics.length >= 2) {
        for (let i = 0; i < sortedNics.length; i++) {
          const a = sortedNics[i];
          const nb = sortedNics[(i + 1) % sortedNics.length];
          const key = a.id < nb.id ? `${a.id}|${nb.id}` : `${nb.id}|${a.id}`;
          if (added.has(key) || a.id === nb.id) continue;
          added.add(key);
          const sp = Math.min(downSpeedFor(a), downSpeedFor(nb));
          addNetLink(a.id, nb.id, 'peer', 0, sp, `${fmtSpeed(sp)}G 直连`);
        }
      }
      message = `已构建 Back-to-back 无交换机直连：不创建任何外部交换机，按 (rail, 节点) 顺序将 ${sortedNics.length} 张 NIC 用 medium=${fabricMedium}、layer=peer 的直连线缆连成环（N=2 时单根直连），从而保证任意 NIC 之间均存在逐跳 peer 可达路径（跨多跳 peer 段需中间 NIC 端口转发/中继，直连相邻对通信最优）。`;
      break;
    }
    default:
      ok = false;
      message = `未知的 Fabric pattern：${String(pattern)}（支持 clos / rail-clos / rail-only / fat-tree-3 / dragonfly / torus-2d / back-to-back）`;
      break;
  }

  if (isIb && !next.devices.some((d) => d.kind === 'sm') && pattern !== 'back-to-back' && ok) {
    b.addDevice({ kind: 'sm', label: 'SM-0 (OpenSM)', hostId: null, model: 'OpenSM Subnet Manager', lid: 0 });
  }

  let laid = layoutTopology(next);
  if (postLayout) {
    postLayout(laid);
    laid = cloneTopology(laid);
  }
  const newCost = computeTopologyCapacity(laid).costCredits;
  const costDelta = round1(newCost - originalCost);
  if (nics.length === 0 && ok) {
    return {
      topology: laid,
      ok: false,
      message: `已清理旧外部交换网络，但当前拓扑没有任何可用 NIC 可接入（${message}）`,
      costDelta,
    };
  }
  return { topology: laid, ok, message, costDelta };
}
