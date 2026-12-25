import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { DeviceKind } from '../model';
import { SEM, fabricAccentHex } from './palette';

/**
 * Accumulates pre-transformed, vertex-colored non-indexed primitives and merges them
 * into a single BufferGeometry with exact attribute parity (position/normal/uv/color).
 */
export class PartBucket {
  private parts: THREE.BufferGeometry[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly c = new THREE.Color();

  /** Caller passes a freshly-created geometry; it is consumed and disposed here. */
  add(
    geo: THREE.BufferGeometry,
    color: string | number,
    x = 0,
    y = 0,
    z = 0,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1,
  ): void {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    this.e.set(rx, ry, rz, 'XYZ');
    this.q.setFromEuler(this.e);
    this.p.set(x, y, z);
    this.s.set(sx, sy, sz);
    this.m.compose(this.p, this.q, this.s);
    g.applyMatrix4(this.m);
    if (!g.attributes.normal) g.computeVertexNormals();
    const count = g.attributes.position.count;
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv' && name !== 'color') {
        g.deleteAttribute(name);
      }
    }
    this.c.set(color);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      colors[o] = this.c.r;
      colors[o + 1] = this.c.g;
      colors[o + 2] = this.c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.morphAttributes = {};
    this.parts.push(g);
  }

  box(w: number, h: number, d: number, color: string | number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): void {
    this.add(new THREE.BoxGeometry(w, h, d), color, x, y, z, rx, ry, rz);
  }

  cyl(rt: number, rb: number, h: number, seg: number, color: string | number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): void {
    this.add(new THREE.CylinderGeometry(rt, rb, h, seg), color, x, y, z, rx, ry, rz);
  }

  quad(w: number, h: number, color: string | number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): void {
    this.add(new THREE.PlaneGeometry(w, h), color, x, y, z, rx, ry, rz);
  }

  /** Flat horizontal strip lying on a plane (2 triangles) with long axis along (sin(ry), cos(ry)). */
  flatBar(w: number, len: number, color: string | number, x: number, y: number, z: number, ry = 0): void {
    const g = new THREE.PlaneGeometry(w, len);
    g.rotateX(-Math.PI / 2);
    this.add(g, color, x, y, z, 0, ry, 0);
  }

  torus(r: number, tube: number, radSeg: number, tubSeg: number, color: string | number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): void {
    this.add(new THREE.TorusGeometry(r, tube, radSeg, tubSeg), color, x, y, z, rx, ry, rz);
  }

  ico(r: number, detail: number, color: string | number, x = 0, y = 0, z = 0): void {
    this.add(new THREE.IcosahedronGeometry(r, detail), color, x, y, z);
  }

  /** Bar tangent to a regular polygon at angle theta (in XZ plane). */
  tangentBar(radius: number, y: number, theta: number, len: number, h: number, thick: number, color: string | number): void {
    const cx = Math.cos(theta) * radius;
    const cz = Math.sin(theta) * radius;
    const ry = -(theta + Math.PI / 2);
    this.box(len, h, thick, color, cx, y, cz, 0, ry, 0);
  }

  build(): THREE.BufferGeometry | null {
    if (this.parts.length === 0) return null;
    const merged = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    this.parts = [];
    if (!merged) return null;
    merged.computeBoundingSphere();
    return merged;
  }

  vertexCount(): number {
    let n = 0;
    for (const p of this.parts) n += p.attributes.position.count;
    return n;
  }
}

export interface FanAnchor {
  x: number;
  y: number;
  z: number;
  s: number;
}

export interface VariantGeometry {
  metal: THREE.BufferGeometry | null;
  matte: THREE.BufferGeometry | null;
  glow: THREE.BufferGeometry | null;
  footprint: { x: number; y: number; z: number };
  labelY: number;
  fanAnchors: FanAnchor[];
}

export interface DeviceMaterials {
  metal: THREE.MeshStandardMaterial;
  matte: THREE.MeshStandardMaterial;
  glow: THREE.MeshBasicMaterial;
}

export function createDeviceMaterials(): DeviceMaterials {
  return {
    metal: new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.84,
      roughness: 0.27,
      envMapIntensity: 1.1,
    }),
    matte: new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.12,
      roughness: 0.62,
      envMapIntensity: 0.6,
    }),
    glow: new THREE.MeshBasicMaterial({
      vertexColors: true,
      toneMapped: false,
    }),
  };
}

const GOLD = '#f2c14e';
const GOLD_DARK = '#c99335';
const NICKEL = '#d3dde8';
const ALU = '#b4c1ce';
const ALU_DARK = '#7c8998';
const SLOT_DARK = '#1a222e';
const PCB_GREEN = '#1d5b3b';
const PCB_DARK = '#16422c';

/**
 * Local footprints below are matched to layoutTopology's per-host placement grid so adjacent
 * devices NEVER overlap on the board:
 *  - NICs: row at z=-7.0, X pitch 1.2  -> local X width ~1.0, Z length ~1.7, OSFP at -Z rear.
 *  - CPUs: x=-2.4/+2.4 (pitch 4.8), z=-5.6 -> total X ~3.8, Z ~1.1.
 *  - PCIeSwitch: x pitch 2.8, z=-3.6 -> X ~2.5, Z ~1.9.
 *  - SXM GPUs: x=±4.3, Z pitch 2.33 -> X ~3.1, Z ~2.1.
 *  - PCIe GPUs: x pitch 2.8, z=+2.6 -> X ~2.45, Z length ~5.2.
 *  - NVSwitch chips: x=±0.85 (pitch 1.7), z=-0.6/+4.6 -> X ~1.6, Z length ~4.3.
 * All models centered at local (0,0,0) = device.pos; board surfaces sit below local y=0.
 */

function buildGpuSxm(): VariantGeometry {
  const metal = new PartBucket();
  const matte = new PartBucket();
  const glow = new PartBucket();

  // Green SXM substrate PCB (fits 3.1 x 2.1 cell)
  matte.box(3.1, 0.1, 2.12, PCB_GREEN, 0, -0.14, 0);
  matte.box(2.75, 0.02, 1.82, PCB_DARK, 0, -0.082, 0);

  // Package substrate + interposer + mirror-black silicon GPU die
  matte.box(2.48, 0.06, 1.86, '#2b6b45', 0, -0.05, 0);
  metal.box(2.34, 0.035, 1.74, '#556675', 0, -0.005, 0);
  metal.box(0.98, 0.065, 0.98, '#0a101b', 0, 0.042, 0);
  metal.box(0.78, 0.01, 0.78, '#162438', 0, 0.078, 0);

  // 6 HBM stacks (3 north + 3 south of die) — 3 stacked slabs each
  for (const sz of [-1, 1]) {
    for (const hx of [-0.78, 0, 0.78]) {
      const z = sz * 0.69;
      metal.box(0.66, 0.034, 0.3, '#46525f', hx, 0.02, z);
      metal.box(0.65, 0.034, 0.29, '#a8b6c4', hx, 0.058, z);
      metal.box(0.65, 0.034, 0.29, '#8d9ba9', hx, 0.094, z);
      metal.box(0.65, 0.034, 0.29, '#c3cfdb', hx, 0.13, z);
    }
  }

  // Thin aluminum stiffener frame around package (hollow so die & HBM visible)
  metal.box(2.62, 0.08, 0.08, ALU, 0, 0.03, 0.99);
  metal.box(2.62, 0.08, 0.08, ALU, 0, 0.03, -0.99);
  metal.box(0.08, 0.08, 1.92, ALU, 1.27, 0.03, 0);
  metal.box(0.08, 0.08, 1.92, ALU, -1.27, 0.03, 0);

  // 4 corner mounting ears + 12 MLCC capacitors
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      metal.box(0.24, 0.09, 0.22, '#6d7a89', sx * 1.4, -0.1, sz * 0.96);
    }
  }
  for (let i = 0; i < 4; i++) {
    const x = -1.05 + i * 0.7;
    metal.box(0.12, 0.05, 0.08, '#b59c7a', x, -0.055, 1.0);
    metal.box(0.12, 0.05, 0.08, '#b59c7a', x, -0.055, -1.0);
  }
  for (let i = 0; i < 2; i++) {
    metal.box(0.08, 0.05, 0.12, '#b59c7a', -1.42, -0.055, -0.45 + i * 0.9);
    metal.box(0.08, 0.05, 0.12, '#b59c7a', 1.42, -0.055, -0.45 + i * 0.9);
  }

  // Flat gold edge fingers along +Z board edge
  for (let i = 0; i < 14; i++) {
    metal.flatBar(0.1, 0.2, GOLD, -1.05 + i * 0.16, -0.088, 0.97, 0);
  }

  // Electric-teal NVLink side light strips + green status LED
  glow.box(0.035, 0.035, 1.9, SEM.nvlink, -1.54, -0.1, 0);
  glow.box(0.035, 0.035, 1.9, SEM.nvlink, 1.54, -0.1, 0);
  glow.box(0.07, 0.03, 0.06, '#76b900', 1.38, -0.07, 0.85);

  return {
    metal: metal.build(),
    matte: matte.build(),
    glow: glow.build(),
    footprint: { x: 3.2, y: 0.9, z: 2.2 },
    labelY: 0.95,
    fanAnchors: [],
  };
}

function buildGpuPcie(): VariantGeometry {
  const metal = new PartBucket();
  const matte = new PartBucket();
  const glow = new PartBucket();

  // PCIe card length along Z (5.2), width along X (2.42) to fit 2.8 slot pitch without overlap
  matte.box(2.42, 0.09, 5.2, PCB_DARK, 0, -0.36, 0);
  // PCIe gold finger edge along -X side
  matte.box(0.32, 0.07, 3.0, PCB_DARK, -1.3, -0.36, -0.3);
  for (let i = 0; i < 16; i++) {
    if (i === 4 || i === 5) continue;
    metal.flatBar(0.26, 0.11, GOLD, -1.32, -0.32, -1.7 + i * 0.18, Math.PI / 2);
  }

  // GPU die + 4 HBM modules on package near rear half
  matte.box(1.9, 0.06, 1.9, '#2b6b45', 0, -0.28, -0.9);
  metal.box(0.92, 0.07, 0.92, '#0b1220', 0, -0.22, -0.9);
  for (const sx of [-1, 1]) {
    for (const dz of [-0.48, 0.48]) {
      metal.box(0.32, 0.08, 0.4, '#a9b6c4', sx * 0.68, -0.21, -0.9 + dz);
    }
  }

  // Open-top brushed shroud perimeter rails along Z + fin array + 2 fan windows
  metal.box(0.22, 0.62, 5.1, ALU, -1.1, -0.06, 0);
  metal.box(0.22, 0.62, 5.1, ALU, 1.1, -0.06, 0);
  metal.box(2.0, 0.62, 0.2, ALU, 0, -0.06, -2.45);
  metal.box(2.0, 0.45, 0.2, ALU, 0, -0.14, 2.45);
  // Heatsink fin blades in front half (between fans & power end)
  for (let i = 0; i < 12; i++) {
    const x = -0.82 + i * 0.15;
    metal.box(0.035, 0.44, 0.85, ALU_DARK, x, -0.08, 1.75);
  }
  // Two fan circular bezels with recessed dark cavities
  const fanAnchors: FanAnchor[] = [];
  for (const fz of [-0.95, 0.85]) {
    metal.cyl(0.74, 0.74, 0.08, 16, '#141c27', 0, 0.26, fz);
    metal.torus(0.75, 0.035, 4, 14, ALU, 0, 0.3, fz, Math.PI / 2, 0, 0);
    fanAnchors.push({ x: 0, y: 0.31, z: fz, s: 0.68 });
  }

  // Rear 12VHPWR power header at +Z end
  matte.box(1.1, 0.42, 0.46, '#202834', 0, 0.02, 2.55);
  metal.box(0.86, 0.22, 0.04, GOLD_DARK, 0, 0.04, 2.8);

  // Rear I/O bracket at -Z end with 3 DP/HDMI ports
  metal.box(2.35, 0.95, 0.08, ALU, 0, -0.02, -2.66);
  for (const px of [-0.7, 0, 0.7]) {
    matte.box(0.48, 0.2, 0.03, '#0e141d', px, 0.12, -2.71);
  }

  // NVIDIA green & NVLink accent glow strips on side shrouds
  glow.box(0.035, 0.06, 3.9, '#76b900', 1.23, 0.14, 0.1);
  glow.box(0.035, 0.06, 2.6, SEM.nvlink, -1.23, 0.14, 0.2);
  glow.box(0.08, 0.04, 0.05, SEM.fcp, -0.9, -0.3, 2.55);

  return {
    metal: metal.build(),
    matte: matte.build(),
    glow: glow.build(),
    footprint: { x: 2.7, y: 1.4, z: 5.5 },
    labelY: 1.25,
    fanAnchors,
  };
}

function buildCpu(): VariantGeometry {
  const metal = new PartBucket();
  const matte = new PartBucket();
  const glow = new PartBucket();

  // Compact LGA socket between NIC row and PCIeSwitch row (Z span ~1.1)
  metal.box(1.36, 0.06, 1.2, ALU_DARK, 0, -0.24, 0);
  matte.box(1.32, 0.16, 0.12, SLOT_DARK, 0, -0.15, 0.54);
  matte.box(1.32, 0.16, 0.12, SLOT_DARK, 0, -0.15, -0.54);
  matte.box(0.12, 0.16, 0.96, SLOT_DARK, 0.6, -0.15, 0);
  matte.box(0.12, 0.16, 0.96, SLOT_DARK, -0.6, -0.15, 0);
  // LGA lever
  metal.box(0.04, 0.04, 1.24, NICKEL, 0.73, -0.08, 0);
  metal.box(0.22, 0.04, 0.04, NICKEL, 0.82, -0.08, 0.6);

  // CPU substrate + chamfered nickel IHS
  matte.box(1.06, 0.06, 1.02, '#256643', 0, -0.08, 0);
  metal.box(1.0, 0.05, 0.96, '#b0becd', 0, -0.035, 0);
  metal.box(0.9, 0.12, 0.86, NICKEL, 0, 0.04, 0);
  metal.box(0.78, 0.015, 0.74, '#c4d0dd', 0, 0.104, 0);
  metal.box(0.52, 0.006, 0.035, '#7e8b99', 0, 0.113, -0.16);
  metal.box(0.42, 0.006, 0.03, '#7e8b99', -0.05, 0.113, 0.18);

  // 8 standing DIMM memory sticks (4 left, 4 right along X, compact Z length 0.9)
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const x = side * (0.96 + i * 0.29);
      matte.box(0.05, 0.78, 0.9, i % 2 === 0 ? PCB_GREEN : '#1c3d5c', x, 0.14, 0);
      if (i !== 1) {
        metal.box(0.1, 0.64, 0.84, i % 2 === 0 ? ALU : '#3d4b5e', x, 0.2, 0);
      } else {
        matte.box(0.07, 0.42, 0.78, '#141b25', x, 0.16, 0);
      }
      metal.flatBar(0.06, 0.84, GOLD, x, -0.235, 0, 0);
    }
  }

  glow.box(0.05, 0.035, 0.05, SEM.fcp, 0.74, -0.08, -0.56);
  glow.box(0.5, 0.02, 0.02, SEM.smp, 0, -0.02, 0.62);

  return {
    metal: metal.build(),
    matte: matte.build(),
    glow: glow.build(),
    footprint: { x: 3.8, y: 1.1, z: 1.2 },
    labelY: 1.25,
    fanAnchors: [],
  };
}

function buildPcieSwitch(): VariantGeometry {
  const metal = new PartBucket();
  const matte = new PartBucket();
  const glow = new PartBucket();

  // Fits 2.8 X pitch and ~2.0 Z row gap
  matte.box(2.5, 0.1, 1.9, PCB_GREEN, 0, -0.16, 0);
  matte.box(1.35, 0.06, 1.2, '#2a6d48', 0, -0.08, 0);
  metal.box(1.12, 0.14, 0.98, NICKEL, 0, 0.03, 0);
  metal.box(0.76, 0.02, 0.64, '#5c6b7c', 0, 0.11, 0);

  // Copper PCIe fan-out traces (flat copper foil — 2 tris each)
  for (let i = 0; i < 6; i++) {
    const off = (i - 2.5) * 0.22;
    metal.flatBar(0.035, 0.32, i % 2 === 0 ? '#d88c40' : '#b56e2e', off, -0.105, 0.78, 0);
    metal.flatBar(0.035, 0.32, i % 2 === 0 ? '#d88c40' : '#b56e2e', off, -0.105, -0.78, 0);
  }
  for (let i = 0; i < 4; i++) {
    const off = (i - 1.5) * 0.26;
    metal.flatBar(0.035, 0.48, i % 2 === 0 ? '#d88c40' : '#b56e2e', 0.92, -0.105, off, Math.PI / 2);
    metal.flatBar(0.035, 0.48, i % 2 === 0 ? '#d88c40' : '#b56e2e', -0.92, -0.105, off, Math.PI / 2);
  }

  // PCIe edge port housings on ±X edges
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const z = -0.58 + i * 0.58;
      matte.box(0.18, 0.14, 0.42, SLOT_DARK, sx * 1.14, -0.05, z);
      metal.flatBar(0.08, 0.34, GOLD, sx * 1.22, -0.105, z, Math.PI / 2);
    }
  }

  // Amber PCIe edge glow lines
  glow.box(2.36, 0.03, 0.03, SEM.pcie, 0, -0.09, 0.93);
  glow.box(2.36, 0.03, 0.03, SEM.pcie, 0, -0.09, -0.93);

  return {
    metal: metal.build(),
    matte: matte.build(),
    glow: glow.build(),
    footprint: { x: 2.6, y: 0.9, z: 2.0 },
    labelY: 1.05,
    fanAnchors: [],
  };
}

function buildNvSwitchChip(sharp: boolean): VariantGeometry {
  const metal = new PartBucket();
  const matte = new PartBucket();
  const glow = new PartBucket();

  // Narrow tall NVSwitch baseboard cell (1.6 X x 4.3 Z) between GPU columns
  matte.box(1.58, 0.1, 4.3, '#12333a', 0, -0.18, 0);
  matte.box(1.44, 0.06, 1.44, '#1d5052', 0, -0.1, 0);
  metal.box(1.22, 0.14, 1.22, '#d0ba98', 0, 0.01, 0);
  metal.box(0.88, 0.02, 0.88, '#24323f', 0, 0.09, 0);

  // Radial copper NVLink traces fanning along ±Z (flat copper strips, 2 tris each)
  for (const sz of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const off = (i - 3.5) * 0.16;
      metal.flatBar(0.035, 1.05, i % 2 === 0 ? '#dc9143' : '#b86d2c', off, -0.126, sz * 1.18, (off * 0.18) * sz);
    }
  }

  // Compact fin banks at ±Z between package and OSFP cages
  for (const sz of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      metal.box(1.1, 0.24, 0.035, '#8998a8', 0, -0.01, sz * (1.68 + i * 0.07));
    }
  }

  // OSFP cages at both ±Z ends of baseboard with glowing teal mouths
  for (const sz of [-1, 1]) {
    metal.box(1.24, 0.3, 0.34, ALU, 0, -0.02, sz * 2.04);
    matte.quad(1.08, 0.2, '#0b1018', 0, -0.02, sz * 2.215, 0, sz === 1 ? 0 : Math.PI, 0);
    glow.quad(0.94, 0.04, '#22f3c5', 0, -0.09, sz * 2.218, 0, sz === 1 ? 0 : Math.PI, 0);
  }

  // Signature cyan glowing square ring around ASIC
  glow.box(1.56, 0.025, 0.035, SEM.nvlink, 0, -0.11, 0.78);
  glow.box(1.56, 0.025, 0.035, SEM.nvlink, 0, -0.11, -0.78);
  glow.box(0.035, 0.025, 1.56, SEM.nvlink, 0.78, -0.11, 0);
  glow.box(0.035, 0.025, 1.56, SEM.nvlink, -0.78, -0.11, 0);

  if (sharp) {
    glow.box(0.78, 0.025, 0.1, SEM.sm, 0, 0.105, 0.64);
    glow.box(0.06, 0.03, 3.8, SEM.nvlink, -0.74, -0.11, 0);
    glow.box(0.06, 0.03, 3.8, SEM.nvlink, 0.74, -0.11, 0);
  }

  return {
    metal: metal.build(),
    matte: matte.build(),
    glow: glow.build(),
    footprint: { x: 1.65, y: 1.0, z: 4.4 },
    labelY: 1.05,
    fanAnchors: [],
  };
}

function buildNic(supernic: boolean, fabric: string): VariantGeometry {
  const metal = new PartBucket();
  const matte = new PartBucket();
  const glow = new PartBucket();
  const cageGlow = supernic ? SEM.cyan : fabricAccentHex(fabric);

  // Narrow NIC in 1.2 X pitch row, long axis along Z (1.7), OSFP cage at -Z rear end
  matte.box(1.0, 0.08, 1.7, '#174636', 0, -0.16, 0);

  // Main HCA ASIC + heatsink fins near inner (+Z) half
  matte.box(0.68, 0.05, 0.68, '#236849', 0, -0.09, 0.28);
  metal.box(0.54, 0.1, 0.54, NICKEL, 0, -0.02, 0.28);
  for (let i = 0; i < 5; i++) {
    metal.box(0.035, 0.14, 0.5, ALU_DARK, -0.2 + i * 0.1, 0.07, 0.28);
  }

  // PCIe gold fingers along +Z inner edge (flat gold plating)
  for (let i = 0; i < 7; i++) {
    metal.flatBar(0.08, 0.18, GOLD, -0.36 + i * 0.12, -0.115, 0.78, 0);
  }

  // Single/dual width silver OSFP shield cage at -Z rear (faces -Z toward rack fabric)
  metal.box(0.88, 0.34, 0.78, '#c6d2de', 0, 0.02, -0.44);
  for (let v = 0; v < 4; v++) {
    metal.flatBar(0.72, 0.05, '#5b6876', 0, 0.192, -0.66 + v * 0.15, 0);
  }
  glow.flatBar(0.22, 0.045, cageGlow, 0.18, 0.193, -0.26, Math.PI / 2);
  // Dark optical socket mouth facing -Z (ry = PI)
  matte.quad(0.72, 0.26, '#090e16', 0, 0.02, -0.835, 0, Math.PI, 0);
  // Inserted optical transceiver nose + glowing color ring segments
  metal.box(0.44, 0.12, 0.05, '#dbe5f0', 0, 0.02, -0.85);
  glow.quad(0.58, 0.04, cageGlow, 0, 0.12, -0.862, 0, Math.PI, 0);
  glow.quad(0.58, 0.04, cageGlow, 0, -0.08, -0.862, 0, Math.PI, 0);
  glow.quad(0.04, 0.2, cageGlow, -0.27, 0.02, -0.862, 0, Math.PI, 0);
  glow.quad(0.04, 0.2, cageGlow, 0.27, 0.02, -0.862, 0, Math.PI, 0);

  // Rear bracket side rails
  metal.box(0.06, 0.44, 0.08, ALU, -0.46, 0.0, -0.86);
  metal.box(0.06, 0.44, 0.08, ALU, 0.46, 0.0, -0.86);

  // Status LED strip
  glow.box(0.06, 0.025, 0.05, SEM.fcp, -0.34, -0.11, 0.64);
  glow.box(0.06, 0.025, 0.05, SEM.sm, -0.24, -0.11, 0.64);
  if (supernic) {
    glow.box(0.8, 0.025, 0.03, SEM.cyan, 0, -0.11, 0.66);
    glow.box(0.8, 0.025, 0.03, SEM.cyan, 0, -0.11, -0.1);
    glow.box(0.03, 0.025, 0.76, SEM.cyan, 0.4, -0.11, 0.28);
    glow.box(0.03, 0.025, 0.76, SEM.cyan, -0.4, -0.11, 0.28);
  }

  return {
    metal: metal.build(),
    matte: matte.build(),
    glow: glow.build(),
    footprint: { x: 1.12, y: 0.9, z: 1.8 },
    labelY: 0.95,
    fanAnchors: [],
  };
}

function buildStorage(): VariantGeometry {
  const metal = new PartBucket();
  const matte = new PartBucket();
  const glow = new PartBucket();

  metal.box(2.4, 0.16, 1.6, '#2e3948', 0, -0.2, 0);
  for (let i = 0; i < 4; i++) {
    const x = -0.87 + i * 0.58;
    metal.box(0.52, 0.42, 1.5, ALU, x, 0.04, 0);
    matte.box(0.4, 0.015, 0.8, '#25303e', x, 0.26, -0.15);
    glow.box(0.06, 0.04, 0.03, i === 2 ? SEM.sm : SEM.fcp, x - 0.16, 0.12, 0.76);
  }

  return {
    metal: metal.build(),
    matte: matte.build(),
    glow: glow.build(),
    footprint: { x: 2.5, y: 0.9, z: 1.7 },
    labelY: 0.9,
    fanAnchors: [],
  };
}

function addSwitchFrontPorts(
  metal: PartBucket,
  matte: PartBucket,
  glow: PartBucket,
  bucket: string,
  ledPrimary: string,
  faceZ: number,
): void {
  const cols = 16;
  const xStart = -2.92;
  const dx = 5.84 / (cols - 1);
  const rows = bucket === 'p64' ? 4 : bucket === 'p32' ? 2 : 1;
  const rowYs = bucket === 'p64'
    ? [0.3, 0.1, -0.1, -0.3]
    : bucket === 'p32'
      ? [0.16, -0.18]
      : [-0.06];
  const cageH = bucket === 'p64' ? 0.15 : 0.23;
  let idx = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = xStart + c * dx;
      const y = rowYs[r];
      metal.box(0.32, cageH, 0.3, '#b8c5d3', x, y, faceZ + 0.06);
      matte.quad(0.25, cageH * 0.68, '#0a1019', x, y, faceZ + 0.217);
      glow.quad(0.055, 0.028, idx % 3 === 0 ? SEM.fcp : ledPrimary, x + 0.1, y + cageH * 0.5 + 0.028, faceZ + 0.218);
      idx++;
    }
  }
}

function buildRackSwitch(kind: DeviceKind, portBucket: string): VariantGeometry {
  const metal = new PartBucket();
  const matte = new PartBucket();
  const glow = new PartBucket();
  const isIb = kind === 'ibLeaf' || kind === 'ibSpine';
  const accent = isIb ? SEM.ib : SEM.eth;
  const deepAccent = isIb ? SEM.ibDeep : SEM.ethDeep;

  metal.box(6.8, 1.06, 4.6, '#343f4f', 0, 0, 0);
  metal.box(6.36, 0.04, 4.16, '#5b697d', 0, 0.545, 0);
  metal.box(6.3, 0.92, 0.06, '#242d3a', 0, 0, 2.31);

  for (const sx of [-1, 1]) {
    metal.box(0.5, 1.06, 0.7, '#495668', sx * 3.62, 0, 1.98);
    matte.quad(0.13, 0.13, '#141b24', sx * 3.62, 0.28, 2.34);
    matte.quad(0.13, 0.13, '#141b24', sx * 3.62, -0.28, 2.34);
  }

  glow.box(6.3, 0.045, 0.04, accent, 0, 0.49, 2.34);
  glow.box(2.4, 0.03, 0.04, deepAccent, 0, -0.49, 2.34);
  addSwitchFrontPorts(metal, matte, glow, portBucket, accent, 2.34);

  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 8; c++) {
      matte.quad(0.26, 0.24, '#1a222e', -2.45 + c * 0.42, 0.57, -1.65 + r * 0.36, -Math.PI / 2, 0, 0);
    }
  }
  const fanAnchors: FanAnchor[] = [];
  for (const fx of [1.35, 2.65]) {
    metal.cyl(0.52, 0.52, 0.05, 14, '#18202b', fx, 0.575, -1.2);
    metal.torus(0.53, 0.035, 4, 12, ALU_DARK, fx, 0.6, -1.2, Math.PI / 2, 0, 0);
    fanAnchors.push({ x: fx, y: 0.61, z: -1.2, s: 0.46 });
  }

  return {
    metal: metal.build(),
    matte: matte.build(),
    glow: glow.build(),
    footprint: { x: 7.8, y: 1.8, z: 5.3 },
    labelY: 1.5,
    fanAnchors,
  };
}

function buildNvSwitchRack(): VariantGeometry {
  const metal = new PartBucket();
  const matte = new PartBucket();
  const glow = new PartBucket();

  metal.box(6.8, 1.12, 4.8, '#2d3847', 0, 0, 0);
  matte.box(6.3, 0.04, 4.2, '#123239', 0, 0.58, 0);
  matte.box(6.4, 0.98, 0.06, '#212a36', 0, 0, 2.42);

  for (const sx of [-1, 1]) {
    metal.box(0.5, 1.12, 0.7, '#495668', sx * 3.62, 0, 2.05);
  }

  glow.box(6.3, 0.05, 0.04, SEM.nvlink, 0, 0.52, 2.45);
  addSwitchFrontPorts(metal, matte, glow, 'p32', SEM.nvlink, 2.45);

  matte.box(2.5, 0.08, 2.5, '#1d5052', -0.6, 0.63, -0.45);
  metal.box(2.0, 0.16, 2.0, '#d0ba98', -0.6, 0.74, -0.45);
  metal.box(1.45, 0.02, 1.45, '#263440', -0.6, 0.83, -0.45);
  for (let side = 0; side < 4; side++) {
    const baseAngle = (side * Math.PI) / 2;
    for (let i = 0; i < 7; i++) {
      const ang = baseAngle + (i - 3) * 0.11;
      const x = -0.6 + Math.cos(ang) * 1.78;
      const z = -0.45 + Math.sin(ang) * 1.78;
      metal.flatBar(0.045, 0.7, i % 2 === 0 ? '#dc9143' : '#b86d2c', x, 0.605, z, Math.atan2(Math.cos(ang), Math.sin(ang)));
    }
  }
  glow.box(2.75, 0.03, 0.05, SEM.nvlink, -0.6, 0.61, 0.92);
  glow.box(2.75, 0.03, 0.05, SEM.nvlink, -0.6, 0.61, -1.82);
  glow.box(0.05, 0.03, 2.75, SEM.nvlink, 0.77, 0.61, -0.45);
  glow.box(0.05, 0.03, 2.75, SEM.nvlink, -1.97, 0.61, -0.45);

  const fanAnchors: FanAnchor[] = [];
  metal.cyl(0.62, 0.62, 0.06, 16, '#18202b', 2.15, 0.61, -0.45);
  metal.torus(0.63, 0.04, 4, 14, ALU_DARK, 2.15, 0.64, -0.45, Math.PI / 2, 0, 0);
  fanAnchors.push({ x: 2.15, y: 0.65, z: -0.45, s: 0.54 });

  return {
    metal: metal.build(),
    matte: matte.build(),
    glow: glow.build(),
    footprint: { x: 7.8, y: 1.9, z: 5.4 },
    labelY: 1.6,
    fanAnchors,
  };
}

function buildSmPod(): VariantGeometry {
  const metal = new PartBucket();
  const matte = new PartBucket();
  const glow = new PartBucket();

  metal.cyl(2.5, 2.8, 0.34, 6, '#8f6c2c', 0, -0.95, 0);
  metal.cyl(2.62, 2.62, 0.07, 6, '#d9a441', 0, -0.75, 0);
  metal.cyl(1.15, 1.42, 0.48, 6, '#3a4658', 0, -0.45, 0);

  for (let i = 0; i < 6; i++) {
    const va = (i * Math.PI) / 3 + Math.PI / 6;
    metal.box(0.24, 1.95, 0.24, '#caa04a', Math.cos(va) * 1.88, 0.14, Math.sin(va) * 1.88, 0, -va, 0);
    const midAngle = (i * Math.PI) / 3;
    const apothem = 1.88 * Math.cos(Math.PI / 6);
    metal.tangentBar(apothem, 1.12, midAngle, 1.88, 0.2, 0.26, '#d9a441');
    glow.box(0.12, 0.06, 0.12, '#fde68a', Math.cos(va) * 1.88, 1.26, Math.sin(va) * 1.88);
    glow.tangentBar(2.12, -0.68, midAngle, 2.42, 0.06, 0.07, SEM.sm);
  }

  glow.ico(1.0, 1, '#fcd34d', 0, 0.16, 0);
  glow.ico(0.52, 0, '#fffbeb', 0, 0.16, 0);

  return {
    metal: metal.build(),
    matte: matte.build(),
    glow: glow.build(),
    footprint: { x: 6.0, y: 4.4, z: 6.0 },
    labelY: 2.9,
    fanAnchors: [],
  };
}

export function buildVariantGeometry(variantKey: string, fabric: string): VariantGeometry {
  if (variantKey === 'gpu-sxm') return buildGpuSxm();
  if (variantKey === 'gpu-pcie') return buildGpuPcie();
  if (variantKey === 'cpu') return buildCpu();
  if (variantKey === 'pcieSwitch') return buildPcieSwitch();
  if (variantKey === 'nvs-chip') return buildNvSwitchChip(false);
  if (variantKey === 'nvs-chip-sharp') return buildNvSwitchChip(true);
  if (variantKey === 'nvs-rack') return buildNvSwitchRack();
  if (variantKey === 'storage') return buildStorage();
  if (variantKey === 'sm') return buildSmPod();
  if (variantKey.startsWith('nic-')) {
    const supernic = variantKey.includes('supernic');
    return buildNic(supernic, fabric);
  }
  const parts = variantKey.split('-');
  const kind = parts[0] as DeviceKind;
  const bucket = parts[1] || 'p32';
  return buildRackSwitch(kind, bucket);
}

/** Shared spinning fan rotor geometry (hub + 7 pitched blades) aligned around Y axis. */
export function buildFanRotorGeometry(): THREE.BufferGeometry {
  const b = new PartBucket();
  b.cyl(0.24, 0.24, 0.1, 10, '#2b3542', 0, 0, 0);
  b.cyl(0.14, 0.14, 0.12, 8, '#6c7b8d', 0, 0.01, 0);
  for (let i = 0; i < 7; i++) {
    const a = (i * Math.PI * 2) / 7;
    const r = 0.56;
    b.box(0.5, 0.025, 0.2, '#4f5d70', Math.cos(a) * r, 0, Math.sin(a) * r, 0.32, -a, 0.22);
  }
  return b.build() ?? new THREE.BoxGeometry(0.2, 0.2, 0.2);
}
