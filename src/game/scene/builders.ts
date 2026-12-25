import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { DeviceKind } from '../model';
import { SEM, fabricAccentHex } from './palette';

/**
 * Creates a 45-degree chamfered box with exact outer dimensions (w, h, d).
 * 6 rectangular faces + 12 bevel strips + 8 corner triangles = 26 planar faces / 44 triangles.
 * Non-indexed vertices with per-face flat normals (crisp machined highlight lines) and
 * non-degenerate right-handed planar UVs in [0, 1] per face. No cross-face normal smoothing.
 */
export function createChamferBoxGeometry(w: number, h: number, d: number, bevel: number): THREE.BufferGeometry {
  const minDim = Math.max(1e-5, Math.min(w, h, d));
  const b = Math.min(Math.max(bevel, 0.004), minDim * 0.32);
  const hx = w / 2, hy = h / 2, hz = d / 2;
  const ix = hx - b, iy = hy - b, iz = hz - b;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const nRefV = new THREE.Vector3();
  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();
  const up = new THREE.Vector3();
  const rel = new THREE.Vector3();
  const centroid = new THREE.Vector3();

  const emitTri = (p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, n: THREE.Vector3, uv0: number[], uv1: number[], uv2: number[]) => {
    positions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
    for (let k = 0; k < 3; k++) normals.push(n.x, n.y, n.z);
    uvs.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1]);
  };

  const pushFace = (inputPts: THREE.Vector3[], nx: number, ny: number, nz: number) => {
    nRefV.set(nx, ny, nz).normalize();
    const pts = inputPts.slice();
    // Ensure counter-clockwise winding matching outward reference normal
    vA.subVectors(pts[1], pts[0]);
    vB.subVectors(pts[pts.length - 1], pts[0]);
    e1.crossVectors(vA, vB);
    if (e1.dot(nRefV) < 0) {
      if (pts.length === 4) {
        const tmp = pts[1]; pts[1] = pts[3]; pts[3] = tmp;
      } else {
        const tmp = pts[1]; pts[1] = pts[2]; pts[2] = tmp;
      }
    }

    // Per-face tangent frame (t1 x t2 = n) for right-handed local planar UV projection
    if (Math.abs(nRefV.y) < 0.9) up.set(0, 1, 0); else up.set(1, 0, 0);
    t1.crossVectors(up, nRefV).normalize();
    t2.crossVectors(nRefV, t1).normalize();

    centroid.set(0, 0, 0);
    for (const p of pts) centroid.add(p);
    centroid.multiplyScalar(1 / pts.length);

    const proj: number[][] = [];
    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
    for (const p of pts) {
      rel.subVectors(p, centroid);
      const u = rel.dot(t1);
      const v = rel.dot(t2);
      proj.push([u, v]);
      if (u < uMin) uMin = u;
      if (u > uMax) uMax = u;
      if (v < vMin) vMin = v;
      if (v > vMax) vMax = v;
    }
    const du = Math.max(1e-8, uMax - uMin);
    const dv = Math.max(1e-8, vMax - vMin);
    const uv = proj.map(([u, v]) => [(u - uMin) / du, (v - vMin) / dv]);

    if (pts.length === 4) {
      // Quad: (0,1,2) and (0,2,3), each with its exact planar flat normal
      e1.subVectors(pts[1], pts[0]);
      e2.subVectors(pts[2], pts[0]);
      nrm.crossVectors(e1, e2).normalize();
      emitTri(pts[0], pts[1], pts[2], nrm, uv[0], uv[1], uv[2]);
      e1.subVectors(pts[2], pts[0]);
      e2.subVectors(pts[3], pts[0]);
      nrm.crossVectors(e1, e2).normalize();
      emitTri(pts[0], pts[2], pts[3], nrm, uv[0], uv[2], uv[3]);
    } else {
      e1.subVectors(pts[1], pts[0]);
      e2.subVectors(pts[2], pts[0]);
      nrm.crossVectors(e1, e2).normalize();
      emitTri(pts[0], pts[1], pts[2], nrm, uv[0], uv[1], uv[2]);
    }
  };

  const P = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  // 6 main rectangular faces
  for (const s of [-1, 1]) {
    pushFace([P(s * hx, -iy, -iz), P(s * hx, iy, -iz), P(s * hx, iy, iz), P(s * hx, -iy, iz)], s, 0, 0);
    pushFace([P(-ix, s * hy, -iz), P(ix, s * hy, -iz), P(ix, s * hy, iz), P(-ix, s * hy, iz)], 0, s, 0);
    pushFace([P(-ix, -iy, s * hz), P(ix, -iy, s * hz), P(ix, iy, s * hz), P(-ix, iy, s * hz)], 0, 0, s);
  }

  // 12 chamfer strips along edges
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      // Z-parallel edge
      pushFace([
        P(sx * ix, sy * hy, -iz), P(sx * hx, sy * iy, -iz),
        P(sx * hx, sy * iy, iz), P(sx * ix, sy * hy, iz),
      ], sx, sy, 0);
    }
  }
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) {
      // X-parallel edge
      pushFace([
        P(-ix, sy * hy, sz * iz), P(-ix, sy * iy, sz * hz),
        P(ix, sy * iy, sz * hz), P(ix, sy * hy, sz * iz),
      ], 0, sy, sz);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      // Y-parallel edge
      pushFace([
        P(sx * ix, -iy, sz * hz), P(sx * hx, -iy, sz * iz),
        P(sx * hx, iy, sz * iz), P(sx * ix, iy, sz * hz),
      ], sx, 0, sz);
    }
  }

  // 8 corner triangles
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        pushFace([
          P(sx * hx, sy * iy, sz * iz),
          P(sx * ix, sy * hy, sz * iz),
          P(sx * ix, sy * iy, sz * hz),
        ], sx, sy, sz);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Accumulates pre-transformed, vertex-colored non-indexed primitives and merges them
 * into a single BufferGeometry with exact attribute parity (position/normal/uv/color).
 */
type BucketKind = 'metal' | 'matte' | 'glow';

interface LayerCaptureEntry {
  metal: PartBucket;
  matte: PartBucket;
  glow: PartBucket;
}

// Active only during buildExplodedLayers(); null in normal builds so there is zero capture overhead.
let activeLayerTag = 'main';
let layerCaptureMap: Map<string, LayerCaptureEntry> | null = null;
let capturedFanList: { tag: string; anchor: FanAnchor }[] | null = null;

function ensureCaptureLayer(tag: string): LayerCaptureEntry | null {
  if (layerCaptureMap === null) return null;
  let entry = layerCaptureMap.get(tag);
  if (!entry) {
    entry = {
      metal: new PartBucket('metal'),
      matte: new PartBucket('matte'),
      glow: new PartBucket('glow'),
    };
    layerCaptureMap.set(tag, entry);
  }
  return entry;
}

function setLayer(tag: string): void {
  activeLayerTag = tag;
  ensureCaptureLayer(tag);
}

export class PartBucket {
  private parts: THREE.BufferGeometry[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly c = new THREE.Color();
  private readonly kindTag: BucketKind;

  constructor(kindTag: BucketKind = 'matte') {
    this.kindTag = kindTag;
  }

  /** Takes ownership of an already-transformed, vertex-colored non-indexed geometry (no re-capture). */
  appendTransformed(g: THREE.BufferGeometry): void {
    this.parts.push(g);
  }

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
    if (layerCaptureMap !== null) {
      const entry = ensureCaptureLayer(activeLayerTag);
      if (entry) entry[this.kindTag].appendTransformed(g.clone());
    }
  }

  box(w: number, h: number, d: number, color: string | number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): void {
    this.add(new THREE.BoxGeometry(w, h, d), color, x, y, z, rx, ry, rz);
  }

  /** 45-degree chamfered box with flat face normals for crisp metallic edge highlights. */
  cbox(w: number, h: number, d: number, bevel: number, color: string | number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): void {
    this.add(createChamferBoxGeometry(w, h, d, bevel), color, x, y, z, rx, ry, rz);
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

function makeBuckets(): { metal: PartBucket; matte: PartBucket; glow: PartBucket } {
  return {
    metal: new PartBucket('metal'),
    matte: new PartBucket('matte'),
    glow: new PartBucket('glow'),
  };
}

function pushFan(list: FanAnchor[], anchor: FanAnchor): void {
  list.push(anchor);
  if (capturedFanList !== null) {
    capturedFanList.push({ tag: activeLayerTag, anchor: { ...anchor } });
  }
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

/** Deterministic PRNG so procedural textures are stable across reloads. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Seamless tileable normal map from integer-frequency harmonics (perfectly periodic over 256px).
 * Brushed metal uses small kx (long horizontal streaks along U) and higher ky; grain uses isotropic kx/ky.
 */
function createProceduralNormalMap(size: number, mode: 'brushed' | 'grain'): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const rand = mulberry32(mode === 'brushed' ? 0x5eed1234 : 0x5eed9876);
    const harmonics: { kx: number; ky: number; amp: number; phi: number }[] = [];
    if (mode === 'brushed') {
      const kys = [48, 62, 78, 96, 118, 124];
      for (let i = 0; i < 24; i++) {
        const ky = kys[i % kys.length] + Math.floor(rand() * 3) - 1;
        const kx = Math.floor(rand() * 5) - 2; // fine near-horizontal brush lines
        const amp = (1.8 / Math.sqrt(ky)) * (0.6 + rand() * 0.8);
        harmonics.push({ kx, ky, amp, phi: rand() * Math.PI * 2 });
      }
      // Very gentle low-frequency mottling (kept tiny so it never looks like marble/dirt)
      harmonics.push({ kx: 2, ky: 3, amp: 0.05, phi: rand() * 6.28 });
      harmonics.push({ kx: -3, ky: 2, amp: 0.04, phi: rand() * 6.28 });
    } else {
      for (let i = 0; i < 28; i++) {
        const kx = Math.round((rand() - 0.5) * 2 * 96);
        const ky = Math.round((rand() - 0.5) * 2 * 96);
        if (kx === 0 && ky === 0) continue;
        const k = Math.hypot(kx, ky);
        harmonics.push({ kx, ky, amp: 1.5 / Math.sqrt(Math.max(10, k)), phi: rand() * Math.PI * 2 });
      }
    }

    const h = new Float32Array(size * size);
    const twoPiOverN = (Math.PI * 2) / size;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let v = 0;
        for (let j = 0; j < harmonics.length; j++) {
          const hm = harmonics[j];
          v += hm.amp * Math.sin(twoPiOverN * (hm.kx * x + hm.ky * y) + hm.phi);
        }
        h[y * size + x] = v;
      }
    }

    // Compute central-difference slopes with wrap-around, normalize to target RMS slope
    const gxArr = new Float32Array(size * size);
    const gyArr = new Float32Array(size * size);
    let sumSq = 0;
    for (let y = 0; y < size; y++) {
      const yp = ((y + 1) % size) * size;
      const ym = ((y - 1 + size) % size) * size;
      const yr = y * size;
      for (let x = 0; x < size; x++) {
        const xp = (x + 1) % size;
        const xm = (x - 1 + size) % size;
        // Canvas row y increases downward; UV v increases upward (flipY=true)
        const gx = h[yr + xp] - h[yr + xm];
        const gy = -(h[yp + x] - h[ym + x]);
        gxArr[yr + x] = gx;
        gyArr[yr + x] = gy;
        sumSq += gx * gx + gy * gy;
      }
    }
    const rms = Math.sqrt(sumSq / (size * size * 2)) || 1;
    const scale = (mode === 'brushed' ? 0.2 : 0.28) / rms;

    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let i = 0; i < size * size; i++) {
      let nx = -gxArr[i] * scale;
      let ny = -gyArr[i] * scale;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const o = i * 4;
      data[o] = Math.round((nx * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 2);
    tex.anisotropy = 4;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

export function createDeviceMaterials(): DeviceMaterials {
  const metalNormal = createProceduralNormalMap(256, 'brushed');
  const matteNormal = createProceduralNormalMap(256, 'grain');

  const metalParams: THREE.MeshStandardMaterialParameters = {
    vertexColors: true,
    metalness: 0.88,
    roughness: 0.3,
    envMapIntensity: 1.28,
    normalScale: new THREE.Vector2(0.16, 0.16),
  };
  if (metalNormal) metalParams.normalMap = metalNormal;

  const matteParams: THREE.MeshStandardMaterialParameters = {
    vertexColors: true,
    metalness: 0.1,
    roughness: 0.58,
    envMapIntensity: 0.72,
    normalScale: new THREE.Vector2(0.08, 0.08),
  };
  if (matteNormal) matteParams.normalMap = matteNormal;

  return {
    metal: new THREE.MeshStandardMaterial(metalParams),
    matte: new THREE.MeshStandardMaterial(matteParams),
    glow: new THREE.MeshBasicMaterial({
      vertexColors: true,
      toneMapped: false,
    }),
  };
}

const GOLD = '#f2c14e';
const GOLD_DARK = '#c99335';
const NICKEL = '#c2cedb';
const ALU = '#a8b5c4';
const ALU_DARK = '#6d7b8b';
const SLOT_DARK = '#1a222e';
const PCB_GREEN = '#1d5b3b';
const PCB_DARK = '#16422c';
const COPPER = '#d88c40';
const COPPER_DARK = '#b56e2e';

/** Places a thin cylindrical/box strut between two 3D points using exact quaternion orientation. */
function addStrut(b: PartBucket, p0: THREE.Vector3, p1: THREE.Vector3, thick: number, color: string | number): void {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const len = dir.length();
  if (len < 1e-6) return;
  dir.divideScalar(len);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  b.box(thick, len, thick, color, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2, (p0.z + p1.z) / 2, e.x, e.y, e.z);
}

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
  const { metal, matte, glow } = makeBuckets();

  // pcb: Green SXM substrate PCB (top at y = -0.09), NVLink traces/connectors, gold fingers, edge MLCCs
  setLayer('pcb');
  matte.cbox(3.1, 0.1, 2.12, 0.012, PCB_GREEN, 0, -0.14, 0);

  // E/W fine gold-copper NVLink differential escape traces fanning toward side connectors
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 12; i++) {
      const z0 = (i - 5.5) * 0.115;
      const dx = sx * 0.22;
      const dz = (i - 5.5) * 0.013;
      const len = Math.hypot(dx, dz);
      const ry = Math.atan2(dx, dz);
      metal.flatBar(0.018, len, i % 2 === 0 ? COPPER : '#e7b85c', sx * 1.32, -0.0885, z0, ry);
    }
    // 2 low-profile NVLink edge connector shrouds per side covering trace ends
    for (const sz of [-1, 1]) {
      matte.box(0.11, 0.055, 0.6, '#1b2634', sx * 1.465, -0.0625, sz * 0.34);
      glow.flatBar(0.04, 0.05, sx < 0 ? SEM.nvlink : '#76b900', sx * 1.465, -0.034, sz * 0.34 - 0.16, 0);
      glow.flatBar(0.04, 0.05, sx < 0 ? SEM.fcp : SEM.nvlink, sx * 1.465, -0.034, sz * 0.34 + 0.16, 0);
    }
  }

  // Segmented dense gold edge fingers with key notch (+Z edge) + MLCC capacitor row above them
  for (let i = 0; i < 26; i++) {
    if (i === 8 || i === 9) continue;
    metal.flatBar(0.066, 0.075, GOLD, -1.25 + i * 0.1, -0.0885, 1.02, 0);
  }
  for (let m = 0; m < 14; m++) {
    matte.flatBar(0.045, 0.038, '#c9ae84', -1.18 + m * 0.18, -0.0885, 0.945, 0);
  }

  // package: organic package substrate + silicon interposer + VRM power stages
  setLayer('package');
  matte.cbox(2.24, 0.06, 1.64, 0.01, '#266a46', 0, -0.06, 0);
  metal.cbox(2.08, 0.024, 1.48, 0.005, '#465666', 0, -0.018, 0);
  // VRM power stages on -Z strip (matte ferrite chokes + metallic top caps)
  for (let k = 0; k < 8; k++) {
    const x = -1.12 + k * 0.32;
    matte.box(0.15, 0.075, 0.085, '#3a4554', x, -0.0525, -0.98);
    metal.flatBar(0.1, 0.055, '#6c7b8c', x, -0.0145, -0.98, Math.PI / 2);
  }

  // hbm: 6 HBM stacks (3 north + 3 south): 4 stacked die layers with alternating silvery tones + glossy top sheen
  setLayer('hbm');
  const hbmLayers: [number, number, number, number, string][] = [
    [0.56, 0.028, 0.26, 0.008, '#4e5d6e'],
    [0.55, 0.022, 0.25, 0.033, '#778697'],
    [0.55, 0.022, 0.25, 0.055, '#aebdcc'],
    [0.55, 0.022, 0.25, 0.077, '#778697'],
  ];
  for (const sz of [-1, 1]) {
    for (const hx of [-0.66, 0, 0.66]) {
      const z = sz * 0.6;
      for (const [w, h, d, y, col] of hbmLayers) {
        metal.box(w, h, d, col, hx, y, z);
      }
      metal.quad(0.5, 0.22, '#b8c6d4', hx, 0.0886, z, -Math.PI / 2, 0, 0);
    }
  }

  // die: central GPU compute die + thin rim frame around it
  setLayer('die');
  // Thin package rim frame around central GPU die (4 strips sitting on interposer top y=-0.006)
  for (const sz of [-1, 1]) {
    matte.box(1.0, 0.012, 0.03, '#1b4d32', 0, 0, sz * 0.445);
    matte.box(0.03, 0.012, 0.86, '#1b4d32', sz * 0.445, 0, 0);
  }
  // Mirror blue-black silicon GPU die + bright etched inner field + micro bus lines
  metal.cbox(0.84, 0.052, 0.84, 0.007, '#0d1624', 0, 0.02, 0);
  metal.quad(0.66, 0.66, '#1d2f45', 0, 0.0466, 0, -Math.PI / 2, 0, 0);
  metal.flatBar(0.012, 0.56, '#3c5b7d', -0.12, 0.0472, 0, 0);
  metal.flatBar(0.012, 0.56, '#3c5b7d', 0.12, 0.0472, 0, 0);

  // stiffener: machined aluminum stiffener frame + hex screw bosses
  setLayer('stiffener');
  // Machined aluminum stiffener frame (4 chamfered cbox rails, sitting on PCB at y=-0.09)
  for (const sz of [-1, 1]) {
    metal.cbox(2.52, 0.08, 0.08, 0.01, ALU, 0, -0.05, sz * 0.865);
    metal.cbox(0.08, 0.08, 1.65, 0.01, ALU, sz * 1.165, -0.05, 0);
  }
  // 4 corner hex screw bosses + dark hex sockets (hexagonal standoffs sit flush on PCB)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      metal.cyl(0.056, 0.06, 0.095, 6, '#93a2b2', sx * 1.165, -0.0425, sz * 0.865);
      matte.flatBar(0.042, 0.042, '#161e28', sx * 1.165, 0.0058, sz * 0.865, Math.PI / 4);
    }
  }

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
  const { metal, matte, glow } = makeBuckets();
  const fanAnchors: FanAnchor[] = [];

  // pcb: PCB substrate, PCIe gold fingers, 12V power header, rear I/O bracket & ports
  setLayer('pcb');
  // PCB along Z (5.2), main width 2.36 + -X PCIe edge finger tab (total X span within [-1.28, 1.19])
  matte.cbox(2.36, 0.09, 5.2, 0.012, PCB_DARK, 0, -0.36, 0);
  matte.cbox(0.12, 0.07, 3.4, 0.005, PCB_DARK, -1.22, -0.36, -0.1);
  // PCIe x16 dense gold teeth with key notch grouping (30 teeth, 2 groups)
  for (let i = 0; i < 32; i++) {
    if (i === 9 || i === 10) continue;
    metal.flatBar(0.05, 0.1, i % 2 === 0 ? GOLD : '#e5b53f', -1.225, -0.324, -1.75 + i * 0.108, Math.PI / 2);
  }

  // 12V-2x6 power header plastic housing sitting on front crossbar (y=0.22) + 2x6 gold pins
  matte.cbox(1.02, 0.2, 0.3, 0.01, '#28323f', 0.25, 0.32, 2.43);
  matte.box(0.88, 0.13, 0.02, '#0e141d', 0.25, 0.33, 2.585);
  for (let r = 0; r < 2; r++) {
    for (let k = 0; k < 6; k++) {
      metal.box(0.04, 0.04, 0.024, GOLD, -0.07 + k * 0.128, 0.33 + (r === 0 ? 0.026 : -0.026), 2.598);
    }
  }

  // Rear I/O metal bracket (cbox) with 3 DP/HDMI recessed metallic-rim ports
  metal.cbox(2.34, 0.92, 0.07, 0.01, ALU, 0, -0.03, -2.58);
  for (const px of [-0.72, 0, 0.72]) {
    // Dark recessed cavity + 4 silver frame bars around it on bracket front (-2.615)
    matte.box(0.4, 0.15, 0.014, '#0b111a', px, 0.06, -2.62);
    metal.box(0.5, 0.028, 0.024, NICKEL, px, 0.148, -2.622);
    metal.box(0.5, 0.028, 0.024, NICKEL, px, -0.028, -2.622);
    metal.box(0.028, 0.2, 0.024, NICKEL, px - 0.236, 0.06, -2.622);
    metal.box(0.028, 0.2, 0.024, NICKEL, px + 0.236, 0.06, -2.622);
  }

  // package: GPU package substrate + die + 4 HBM stacks, nested inside the opaque heatsink base deck
  // (deck spans y in [-0.315, -0.195]; all package parts stay within y in [-0.31, -0.25] -> 100% hidden assembled)
  setLayer('package');
  matte.cbox(0.92, 0.03, 0.92, 0.008, '#256643', 0, -0.295, 0); // y in [-0.31, -0.28]
  metal.cbox(0.42, 0.03, 0.42, 0.006, '#0d1624', 0, -0.265, 0); // y in [-0.28, -0.25]
  for (const hx of [-0.32, 0.32]) {
    for (const hz of [-0.31, 0.31]) {
      metal.box(0.18, 0.028, 0.2, '#778697', hx, -0.266, hz); // y in [-0.28, -0.252]
    }
  }

  // heatsink: base deck + aluminum fin banks + copper heatpipes
  setLayer('heatsink');
  // Heatsink base deck resting on PCB top (-0.315)
  matte.box(1.98, 0.12, 4.7, '#232c38', 0, -0.255, 0);

  // Dense aluminum fin banks (22 blades) in rear / middle / front zones (clear of fan rotors & drums)
  for (let i = 0; i < 8; i++) {
    metal.box(1.84, 0.36, 0.026, ALU_DARK, 0, -0.015, -2.31 + i * 0.075);
    metal.box(1.84, 0.36, 0.026, ALU_DARK, 0, -0.015, 1.5 + i * 0.112);
  }
  for (let i = 0; i < 6; i++) {
    metal.box(1.6, 0.36, 0.026, ALU_DARK, 0, -0.015, -0.3 + i * 0.06);
  }
  // 3 copper heatpipes threading horizontally (along X) through the fin banks
  for (const hz of [-2.05, -0.15, 1.89]) {
    metal.cyl(0.048, 0.048, 2.0, 12, '#e08c3d', 0, 0.095, hz, 0, 0, Math.PI / 2);
  }

  // shroud: outer side rails / end frames, fan drums / bezel rings, fan anchors, side light strips
  setLayer('shroud');
  // Open-top brushed gunmetal shroud: cbox side rails + bevel end frames + silver top trim
  for (const sx of [-1, 1]) {
    metal.cbox(0.18, 0.58, 5.14, 0.02, '#5a687a', sx * 1.09, -0.03, 0);
    metal.box(0.1, 0.018, 4.9, ALU, sx * 1.09, 0.269, 0);
  }
  metal.cbox(2.0, 0.54, 0.16, 0.018, '#4a5666', 0, -0.05, -2.45);
  metal.cbox(2.0, 0.54, 0.16, 0.018, '#4a5666', 0, -0.05, 2.45);

  // Two fan housing drums with dark recessed floors and smooth machined bezel rings (rotor clears all)
  for (const fz of [-1.05, 0.75]) {
    matte.cyl(0.68, 0.68, 0.36, 24, '#1a2330', 0, -0.135, fz);
    matte.cyl(0.59, 0.59, 0.012, 20, '#0c121b', 0, 0.05, fz);
    metal.torus(0.65, 0.032, 6, 24, ALU, 0, 0.065, fz, Math.PI / 2, 0, 0);
    // 4 tiny bezel bolts seated on top of the bezel ring at radius 0.65
    for (let b = 0; b < 4; b++) {
      const ba = (b * Math.PI) / 2 + Math.PI / 4;
      metal.cyl(0.024, 0.024, 0.018, 6, NICKEL, Math.cos(ba) * 0.65, 0.102, fz + Math.sin(ba) * 0.65);
    }
    pushFan(fanAnchors, { x: 0, y: 0.25, z: fz, s: 0.68 });
  }

  // Restrained thin NVIDIA-green & NVLink accent hairlines + status LED dots on rails
  glow.box(0.012, 0.022, 3.6, '#76b900', 1.182, 0.14, -0.1);
  glow.box(0.012, 0.02, 2.8, SEM.nvlink, -1.182, 0.14, 0.1);
  for (let k = 0; k < 3; k++) {
    glow.box(0.035, 0.025, 0.02, k === 0 ? SEM.fcp : SEM.sm, 0.86 + k * 0.08, 0.22, -2.365);
  }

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
  const { metal, matte, glow } = makeBuckets();

  // socket: LGA socket body, retention frame, lock lever, socket status LEDs
  setLayer('socket');
  // LGA socket body sitting on motherboard plane y = -0.25, bevel metal frame, lock lever
  metal.box(1.34, 0.06, 1.14, '#7c8998', 0, -0.22, 0); // top -0.19
  for (const sz of [-1, 1]) {
    metal.cbox(1.24, 0.07, 0.06, 0.012, '#9aa8b8', 0, -0.155, sz * 0.52); // y in [-0.19, -0.12]
    metal.box(0.06, 0.07, 0.98, '#9aa8b8', sz * 0.555, -0.155, 0);
  }
  // Lever + hinge post
  metal.box(0.03, 0.03, 1.16, NICKEL, 0.68, -0.11, 0);
  metal.box(0.2, 0.03, 0.03, NICKEL, 0.78, -0.11, 0.55);
  metal.box(0.03, 0.12, 0.03, NICKEL, 0.68, -0.14, 0.55);
  // Small status LEDs seated directly on socket top frame bars (y top = -0.12)
  glow.box(0.05, 0.014, 0.04, SEM.fcp, -0.38, -0.113, -0.52);
  glow.box(0.05, 0.014, 0.04, SEM.smp, 0.38, -0.113, -0.52);

  // package: green organic CPU substrate + decoupling MLCC capacitors
  setLayer('package');
  matte.cbox(1.04, 0.06, 0.96, 0.008, '#256643', 0, -0.155, 0); // y in [-0.185, -0.125]
  // Decoupling MLCC dot matrix on substrate margins around IHS (flat SMD pads)
  for (let i = 0; i < 6; i++) {
    const z = -0.3 + i * 0.12;
    metal.flatBar(0.035, 0.045, '#d8c49a', -0.485, -0.124, z, 0);
    metal.flatBar(0.035, 0.045, '#d8c49a', 0.485, -0.124, z, 0);
  }
  for (let i = 0; i < 4; i++) {
    const x = -0.3 + i * 0.2;
    metal.flatBar(0.045, 0.032, '#d8c49a', x, -0.124, -0.445, Math.PI / 2);
    metal.flatBar(0.045, 0.032, '#d8c49a', x, -0.124, 0.445, Math.PI / 2);
  }

  // ihs: chamfered nickel IHS top lid + top step + laser etch lines
  setLayer('ihs');
  metal.cbox(0.9, 0.11, 0.84, 0.02, '#b4c2d1', 0, -0.07, 0); // y in [-0.125, -0.015]
  metal.box(0.78, 0.03, 0.72, '#cbd6e2', 0, 0, 0); // y in [-0.015, 0.015]
  matte.flatBar(0.022, 0.5, '#6e7d8c', 0, 0.0155, -0.12, Math.PI / 2);
  matte.flatBar(0.02, 0.36, '#6e7d8c', -0.06, 0.0155, 0.14, Math.PI / 2);
  matte.flatBar(0.018, 0.24, '#7c8b9a', 0.04, 0.0155, 0.2, Math.PI / 2);

  // dimm: 8 DIMM memory sticks (4 left, 4 right): green/blue PCB + 4 exposed black DRAM chips on inner face,
  // partial half-wrap heat spreader (top armor + outer plate) + gold teeth + end latches + slot connectors
  setLayer('dimm');
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const x = side * (0.96 + i * 0.29);
      const innerFaceX = x - side * 0.0225;
      const outerFaceX = x + side * 0.0225;

      // Vertical PCB (y in [-0.25, 0.53], z in [-0.45, 0.45]) + slot connector on motherboard
      matte.box(0.045, 0.78, 0.9, i % 2 === 0 ? PCB_GREEN : '#1c3d5c', x, 0.14, 0);
      matte.box(0.11, 0.09, 0.94, SLOT_DARK, x, -0.205, 0); // top -0.16

      // 4 black matte DRAM chips on inner side face (visible in center below partial armor)
      for (let k = 0; k < 4; k++) {
        const cz = -0.24 + k * 0.16;
        matte.box(0.022, 0.34, 0.14, '#121820', x - side * 0.033, 0.12, cz);
      }
      // Partial inner top armor plate above DRAM chips (leaves chips exposed)
      metal.box(0.028, 0.18, 0.86, '#7c8b9e', x - side * 0.032, 0.41, 0);
      // Outer-side partial heat spreader plate (with gap revealing green PCB top edge)
      metal.box(0.02, 0.56, 0.84, i % 2 === 0 ? '#8b99ab' : '#68788c', x + side * 0.032, 0.2, 0);
      // Top bridge cap
      metal.box(0.075, 0.035, 0.88, '#9aa8b8', x, 0.548, 0);

      // 12 vertical gold finger teeth on BOTH faces of bottom PCB edge (above slot, below armor)
      for (let t = 0; t < 12; t++) {
        const tz = -0.374 + t * 0.068;
        metal.quad(0.024, 0.045, GOLD, innerFaceX - side * 0.0015, -0.13, tz, 0, -side * Math.PI / 2, 0);
        metal.quad(0.024, 0.045, GOLD, outerFaceX + side * 0.0015, -0.13, tz, 0, side * Math.PI / 2, 0);
      }

      // Black retention latch clips at both Z ends of each DIMM slot
      for (const sz of [-1, 1]) {
        matte.box(0.115, 0.14, 0.045, '#101720', x, -0.18, sz * 0.482);
      }
    }
  }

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
  const { metal, matte, glow } = makeBuckets();

  // pcb: deep green chamfered PCB + edge port card slots + PCB edge light bars & status LEDs
  setLayer('pcb');
  matte.cbox(2.5, 0.1, 1.88, 0.012, PCB_GREEN, 0, -0.16, 0); // top -0.11
  // Shielded PCIe port card slots on ±X outer edges (silver shell + dark slot opening on top)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      metal.box(0.14, 0.12, 0.36, ALU, sx * 1.15, -0.05, sz * 0.52);
      matte.flatBar(0.05, 0.28, SLOT_DARK, sx * 1.15, 0.0105, sz * 0.52, 0);
    }
  }
  // Converged thin amber PCIe edge hairlines + tiny status LED dots seated on PCB top (-0.11)
  for (const sz of [-1, 1]) {
    glow.box(2.3, 0.016, 0.016, SEM.pcie, 0, -0.102, sz * 0.93);
  }
  for (let k = 0; k < 4; k++) {
    glow.flatBar(0.035, 0.03, k % 2 === 0 ? SEM.pcie : SEM.fcp, -0.45 + k * 0.3, -0.1085, -0.9, 0);
  }

  // trace: symmetric copper PCIe differential fan-out (N/S 10 lines each, E/W 8 lines each)
  setLayer('trace');
  for (const sz of [-1, 1]) {
    for (let p = 0; p < 5; p++) {
      for (let m = 0; m < 2; m++) {
        const off = (p - 2) * 0.2 + (m - 0.5) * 0.045;
        const dx = off * 0.12;
        const dz = sz * 0.26;
        metal.flatBar(0.022, Math.hypot(dx, dz), m === 0 ? COPPER : COPPER_DARK, off, -0.1085, sz * 0.74, Math.atan2(dx, dz));
      }
    }
  }
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const off = (i - 3.5) * 0.08;
      const dx = sx * 0.26;
      const dz = off * 0.1;
      metal.flatBar(0.022, Math.hypot(dx, dz), i % 2 === 0 ? COPPER : COPPER_DARK, sx * 0.82, -0.1085, off, Math.atan2(dx, dz));
    }
  }

  // vrm: gray inductor blocks + silver-top aluminum electrolytic capacitors
  setLayer('vrm');
  // VRM gray inductor blocks in corners (outside trace channels)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      matte.box(0.18, 0.09, 0.14, '#3a4554', sx * 0.88, -0.065, sz * 0.8);
      metal.flatBar(0.12, 0.09, '#768596', sx * 0.88, -0.0195, sz * 0.8, Math.PI / 2);
    }
  }

  // Silver-top aluminum electrolytic capacitors (dark cylinder body + silver top face)
  const capSpots: [number, number][] = [
    [-0.88, -0.5], [-0.88, 0.5], [0.88, -0.5], [0.88, 0.5], [-1.15, 0], [1.15, 0],
  ];
  for (const [cx, cz] of capSpots) {
    metal.cyl(0.052, 0.052, 0.08, 6, '#3a4552', cx, -0.07, cz);
    metal.quad(0.062, 0.062, '#d5dee8', cx, -0.0295, cz, -Math.PI / 2, 0, 0);
  }

  // asic: package substrate + chamfered nickel ASIC lid + top step + etch marks
  setLayer('asic');
  matte.box(1.36, 0.05, 1.2, '#2a6d48', 0, -0.085, 0); // top -0.06
  metal.cbox(1.14, 0.12, 1.0, 0.02, NICKEL, 0, 0, 0); // y in [-0.06, 0.06]
  metal.box(0.84, 0.014, 0.72, '#5c6b7c', 0, 0.067, 0); // top 0.074
  matte.flatBar(0.022, 0.46, '#39434f', 0, 0.075, -0.1, Math.PI / 2);
  matte.flatBar(0.02, 0.3, '#39434f', -0.05, 0.075, 0.12, Math.PI / 2);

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
  const { metal, matte, glow } = makeBuckets();

  // pcb: dark teal NVLink baseboard + corner mounting washers
  setLayer('pcb');
  matte.cbox(1.58, 0.1, 4.3, 0.012, '#12333a', 0, -0.18, 0); // top -0.13
  // 4 corner mounting screw washers + dark holes on baseboard
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      metal.cyl(0.048, 0.048, 0.012, 8, '#9aa8b8', sx * 0.67, -0.124, sz * 1.98);
      matte.box(0.05, 0.01, 0.05, '#09191d', sx * 0.67, -0.117, sz * 1.98, 0, Math.PI / 4, 0);
    }
  }

  // trace: symmetric NVLink copper fan-out traces (12 per ±Z side from substrate edge to fin banks)
  setLayer('trace');
  for (const sz of [-1, 1]) {
    for (let i = 0; i < 12; i++) {
      const t = (i - 5.5) / 5.5;
      const offIn = t * 0.5;
      const offOut = t * 0.64;
      const dx = offOut - offIn;
      const dz = sz * 0.8;
      const x0 = (offIn + offOut) / 2;
      const z0 = sz * (0.72 + 0.4);
      metal.flatBar(0.024, Math.hypot(dx, dz), i % 2 === 0 ? '#dc9143' : '#b86d2c', x0, -0.1285, z0, Math.atan2(dx, dz));
    }
  }

  // asic: package substrate + copper-champagne lid + silicon die + decoupling ring + SHARP lid banner
  setLayer('asic');
  matte.cbox(1.4, 0.05, 1.4, 0.01, '#1d5052', 0, -0.105, 0); // top -0.08
  metal.cbox(1.2, 0.13, 1.2, 0.02, '#c7ae82', 0, -0.015, 0); // top 0.05
  metal.cbox(0.86, 0.02, 0.86, 0.006, '#1d2c3a', 0, 0.06, 0); // top 0.07
  metal.box(0.64, 0.006, 0.64, '#2d4358', 0, 0.073, 0); // top 0.076
  // Decoupling capacitor ring on package substrate margin around lid (16 SMD pads)
  for (let i = 0; i < 4; i++) {
    const off = -0.36 + i * 0.24;
    for (const s of [-1, 1]) {
      metal.flatBar(0.035, 0.05, '#e2d2b0', off, -0.079, s * 0.65, Math.PI / 2);
      metal.flatBar(0.035, 0.05, '#e2d2b0', s * 0.65, -0.079, off, 0);
    }
  }
  if (sharp) {
    // Refined amber/gold SHARP banner on lid margin (above the chip)
    glow.box(0.54, 0.012, 0.045, SEM.sm, 0, 0.056, 0.52);
    glow.box(0.2, 0.012, 0.024, '#fde68a', 0, 0.056, 0.575);
  }

  // heatsink: fine side fin banks (10 thin aluminum fins each) between trace fan-out and OSFP cages
  setLayer('heatsink');
  for (const sz of [-1, 1]) {
    for (let i = 0; i < 10; i++) {
      metal.box(1.08, 0.22, 0.026, '#8d9cad', 0, -0.02, sz * (1.575 + i * 0.031));
    }
  }

  // osfp: dual-port OSFP cages, port cavities, cooling teeth, rim strips, perimeter light ring
  setLayer('osfp');
  // Dual-port OSFP metal cages at ±Z ends with cbox shells, cooling teeth, dark mouths, thin cyan rim lines
  for (const sz of [-1, 1]) {
    for (const half of [-1, 1]) {
      const cx = half * 0.305;
      metal.cbox(0.59, 0.3, 0.28, 0.012, ALU, cx, 0.02, sz * 2.0); // y in [-0.13, 0.17]
      // 3 cooling teeth on each sub-cage top
      for (let t = 0; t < 3; t++) {
        metal.box(0.045, 0.04, 0.22, ALU_DARK, cx - 0.16 + t * 0.16, 0.19, sz * 2.0);
      }
      // Dark port cavity block + thin cyan rim strip on outward face
      matte.box(0.5, 0.2, 0.02, '#0b1018', cx, 0.02, sz * 2.142);
      glow.box(0.42, 0.016, 0.012, SEM.nvlink, cx, 0.134, sz * 2.144);
    }
  }

  // Signature thin cyan hairline ring framing the package on PCB (clear of traces starting at 0.72)
  glow.box(1.42, 0.012, 0.016, SEM.nvlink, 0, -0.124, 0.708);
  glow.box(1.42, 0.012, 0.016, SEM.nvlink, 0, -0.124, -0.708);
  glow.box(0.016, 0.012, 1.42, SEM.nvlink, 0.708, -0.124, 0);
  glow.box(0.016, 0.012, 1.42, SEM.nvlink, -0.708, -0.124, 0);
  if (sharp) {
    // Thin cyan side rails on baseboard frame
    glow.box(0.018, 0.014, 1.26, SEM.nvlink, -0.765, -0.123, 0);
    glow.box(0.018, 0.014, 1.26, SEM.nvlink, 0.765, -0.123, 0);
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
  const { metal, matte, glow } = makeBuckets();
  const cageGlow = supernic ? SEM.cyan : fabricAccentHex(fabric);

  // pcb: deep green chamfered NIC PCB (top y = -0.12) + PCIe gold fingers + PCB edge hairline
  setLayer('pcb');
  matte.cbox(1.0, 0.08, 1.7, 0.01, '#174636', 0, -0.16, 0);
  // PCIe x8/x16 gold fingers along +Z inner edge (13 fine teeth with key notch)
  for (let i = 0; i < 14; i++) {
    if (i === 4) continue;
    metal.flatBar(0.04, 0.16, GOLD, -0.39 + i * 0.06, -0.1185, 0.77, 0);
  }
  if (supernic) {
    // Thin cyan SuperNIC perimeter hairline (very restrained, on PCB edge)
    glow.flatBar(0.016, 1.56, SEM.cyan, -0.475, -0.1185, 0, 0);
    glow.flatBar(0.016, 1.56, SEM.cyan, 0.475, -0.1185, 0, 0);
  }

  // passive: silver quartz crystal oscillator can + surrounding SMD resistor/capacitor dots
  setLayer('passive');
  metal.cbox(0.14, 0.045, 0.1, 0.008, '#cdd8e4', -0.32, -0.0975, 0.26);
  for (let i = 0; i < 5; i++) {
    const z = 0.02 + i * 0.12;
    metal.flatBar(0.035, 0.05, '#cbb48a', -0.43, -0.1185, z, 0);
    metal.flatBar(0.035, 0.05, i % 2 === 0 ? '#cbb48a' : '#3c4856', 0.43, -0.1185, z, 0);
  }

  // asic: main HCA ASIC package + chamfered nickel lid + 7 thin aluminum heatsink fins + ASIC status LEDs
  setLayer('asic');
  matte.box(0.68, 0.04, 0.68, '#236849', 0, -0.1, 0.3); // y in [-0.12, -0.08]
  metal.cbox(0.52, 0.08, 0.52, 0.012, NICKEL, 0, -0.04, 0.3); // y in [-0.08, 0]
  for (let i = 0; i < 7; i++) {
    metal.box(0.028, 0.11, 0.48, ALU_DARK, -0.18 + i * 0.06, 0.055, 0.3); // bottom 0 on lid
  }
  glow.flatBar(0.036, 0.036, SEM.fcp, 0.34, -0.119, 0.66, 0);
  glow.flatBar(0.036, 0.036, SEM.sm, 0.26, -0.119, 0.66, 0);

  // osfp: shield cage + cooling fins + EMI fingers + port cavity / bezel / transceiver / pull tab + OSFP LEDs
  setLayer('osfp');
  // OSFP/QSFP-DD silver brushed shield cage with CX-7 style 8 cooling fins on top
  metal.cbox(0.88, 0.32, 0.78, 0.016, '#b2bfce', 0, 0.04, -0.45); // y in [-0.12, 0.20], z in [-0.84, -0.06]
  for (let k = 0; k < 8; k++) {
    metal.box(0.032, 0.11, 0.56, ALU, -0.31 + k * (0.62 / 7), 0.255, -0.46);
  }
  // Side EMI spring finger strips on cage walls (thin metallic quads on side faces)
  for (const sx of [-1, 1]) {
    for (let v = 0; v < 4; v++) {
      metal.quad(0.08, 0.028, NICKEL, sx * 0.4405, 0.1, -0.72 + v * 0.16, 0, sx * Math.PI / 2, 0);
    }
  }

  // Recessed front port cavity (dark block) framed by protruding silver bezel bars + module nose + pull tab
  matte.box(0.72, 0.21, 0.02, '#090e16', 0, 0.03, -0.842); // front face at -0.852
  metal.box(0.78, 0.024, 0.02, NICKEL, 0, 0.142, -0.85);
  metal.box(0.78, 0.024, 0.02, NICKEL, 0, -0.082, -0.85);
  metal.box(0.024, 0.22, 0.02, NICKEL, -0.378, 0.03, -0.85);
  metal.box(0.024, 0.22, 0.02, NICKEL, 0.378, 0.03, -0.85);
  // Inserted optical transceiver metal faceplate + colored pull-tab + bail wire
  metal.box(0.5, 0.12, 0.012, '#dbe5f0', 0, 0.035, -0.854);
  glow.box(0.3, 0.022, 0.012, cageGlow, 0, 0.012, -0.862);
  metal.box(0.36, 0.012, 0.012, NICKEL, 0, -0.02, -0.862);

  // Restrained optical status LED dots on cage top corners (not big glowing frames)
  glow.box(0.036, 0.024, 0.014, cageGlow, -0.33, 0.16, -0.844);
  glow.box(0.036, 0.024, 0.014, SEM.fcp, 0.33, 0.16, -0.844);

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
  const { metal, matte, glow } = makeBuckets();

  // chassis: chamfered gunmetal chassis base (y in [-0.28, -0.12]) + 5 bay divider walls
  setLayer('chassis');
  metal.cbox(2.44, 0.16, 1.64, 0.02, '#2e3948', 0, -0.2, 0);
  // 5 crisp bay divider walls between drives
  for (let d = 0; d < 5; d++) {
    metal.box(0.024, 0.38, 1.5, '#4c5a6b', -1.16 + d * 0.58, 0.07, -0.02);
  }

  // backplane: hidden backplane PCB nested fully inside the solid chassis base (top y=-0.15 < chassis top -0.12)
  setLayer('backplane');
  matte.cbox(2.2, 0.04, 1.3, 0.012, PCB_DARK, 0, -0.17, 0); // y in [-0.19, -0.15]

  // drives: 4 U.2/U.3 NVMe drive cbox bodies & faceplates, U-handles, vent slots, labels, LEDs
  setLayer('drives');
  // 4 U.2/U.3 NVMe drive bays with brushed bodies & faceplates, U-handles, vent slots, LEDs
  for (let i = 0; i < 4; i++) {
    const x = -0.87 + i * 0.58;
    // Drive body sitting on base (-0.12), z in [-0.77, 0.71]
    metal.cbox(0.53, 0.34, 1.48, 0.012, i % 2 === 0 ? ALU : '#8b99ab', x, 0.05, -0.03);
    // Brushed front faceplate (+Z) on base top
    metal.cbox(0.53, 0.38, 0.08, 0.01, '#aebdcc', x, 0.07, 0.75); // y in [-0.12, 0.26], z in [0.71, 0.79]

    // 4 dark horizontal vent grille slots on left of front panel
    for (let s = 0; s < 4; s++) {
      matte.box(0.26, 0.014, 0.012, '#1b2430', x - 0.07, 0.15 - s * 0.036, 0.792);
    }

    // U-shaped dark-steel pull handle on right side of faceplate (2 standoff posts + crossbar)
    metal.box(0.032, 0.032, 0.03, '#7c8b9e', x + 0.16, 0.14, 0.805);
    metal.box(0.032, 0.032, 0.03, '#7c8b9e', x + 0.16, -0.03, 0.805);
    metal.box(0.034, 0.2, 0.022, '#4f5d6e', x + 0.16, 0.055, 0.822);

    // Top drive label plate + 2 brushed hairlines
    matte.box(0.38, 0.008, 0.9, '#2a3542', x, 0.224, -0.05);
    metal.flatBar(0.22, 0.018, '#8fa0b2', x, 0.2285, -0.24, Math.PI / 2);
    metal.flatBar(0.15, 0.014, '#8fa0b2', x - 0.03, 0.2285, -0.19, Math.PI / 2);

    // Green / amber status LED pair on front panel
    glow.box(0.028, 0.02, 0.012, i === 2 ? SEM.sm : SEM.fcp, x - 0.2, 0.04, 0.794);
    glow.box(0.028, 0.02, 0.012, SEM.sm, x - 0.2, -0.01, 0.794);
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
  pullTabColor: string,
  faceZ: number,
): void {
  const cols = 16;
  // Slightly compressed X span so left management module and right PSU module fit cleanly
  const xStart = -2.42;
  const dx = 4.84 / (cols - 1);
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
      // Brushed silver metal cage shell (sits flush on front fascia)
      metal.box(0.29, cageH, 0.13, '#b4c2d2', x, y, faceZ + 0.065);
      if (idx % 3 === 1) {
        // ~1/3 ports populated with an inserted optical transceiver protruding from cage
        metal.box(0.24, cageH * 0.74, 0.14, '#b4c2d2', x, y - 0.005, faceZ + 0.19);
        // Colored pull-tab strip on transceiver nose (IB violet / ETH sky)
        matte.box(0.18, 0.03, 0.018, pullTabColor, x, y - cageH * 0.14, faceZ + 0.264);
      } else {
        // Empty port: dark rectangular cavity block + tiny status LED on cage face
        matte.box(0.23, cageH * 0.66, 0.012, '#0a1019', x, y - 0.006, faceZ + 0.132);
        const ledCol = idx % 7 === 0 ? SEM.drop : idx % 5 === 0 ? SEM.fcp : ledPrimary;
        glow.quad(0.04, 0.013, ledCol, x + 0.095, y + cageH * 0.33, faceZ + 0.1315);
      }
      idx++;
    }
  }
}

function buildRackSwitch(kind: DeviceKind, portBucket: string): VariantGeometry {
  const { metal, matte, glow } = makeBuckets();
  const fanAnchors: FanAnchor[] = [];
  const isIb = kind === 'ibLeaf' || kind === 'ibSpine';
  const accent = isIb ? SEM.ib : SEM.eth;
  const deepAccent = isIb ? SEM.ibDeep : SEM.ethDeep;
  const pullTab = isIb ? '#a78bfa' : '#38bdf8';
  const faceZ = 2.34;

  // chassis: lower chassis shell (y in [-0.52, 0.52]), front fascia crossbeam, rack mounting ears
  setLayer('chassis');
  metal.cbox(6.8, 1.04, 4.6, 0.055, '#2d3748', 0, 0, 0); // y in [-0.52, 0.52]
  metal.cbox(6.34, 0.94, 0.08, 0.012, '#232c38', 0, 0, 2.3); // front face z = 2.34
  // Rack mounting ears with screw hole dots
  for (const sx of [-1, 1]) {
    metal.cbox(0.34, 1.04, 0.66, 0.015, '#495668', sx * 3.57, 0, 1.98); // front at 2.31
    matte.quad(0.11, 0.11, '#141b24', sx * 3.57, 0.28, 2.311);
    matte.quad(0.11, 0.11, '#141b24', sx * 3.57, -0.28, 2.311);
  }

  // board: hidden switch motherboard PCB completely inside solid chassis shell (y in [0.09, 0.15] < 0.52)
  setLayer('board');
  matte.cbox(5.7, 0.06, 3.3, 0.015, PCB_DARK, 0, 0.12, -0.1);

  // asic: hidden switch ASIC + thin fin group completely inside shell (max y = 0.44 < lid bottom 0.52)
  setLayer('asic');
  metal.cbox(1.5, 0.14, 1.5, 0.03, NICKEL, 0, 0.25, -0.1); // y in [0.18, 0.32]
  for (let i = 0; i < 8; i++) {
    metal.box(1.4, 0.12, 0.05, ALU_DARK, 0, 0.38, -0.66 + i * 0.16); // y in [0.32, 0.44]
  }

  // ports: front OSFP cages/transceivers/LEDs, mgmt RJ45/USB/OLED, PSU module, pull handles, front hairlines
  setLayer('ports');
  // Very thin brand/protocol accent hairlines above and below port zone
  glow.box(4.9, 0.02, 0.016, accent, 0, 0.435, faceZ + 0.008);
  glow.box(4.9, 0.014, 0.014, deepAccent, 0, -0.43, faceZ + 0.007);

  addSwitchFrontPorts(metal, matte, glow, portBucket, accent, pullTab, faceZ);

  // Left independent management panel: RJ45 + LEDs, USB, Console, UID blue button, 3x2 OLED glyph screen
  metal.cbox(0.48, 0.82, 0.03, 0.008, '#1e2733', -2.9, 0, faceZ + 0.015); // front at 2.365
  // RJ45 metal frame + dark hole + 2 tiny LEDs
  metal.box(0.18, 0.16, 0.04, ALU, -3.0, 0.22, 2.385);
  matte.quad(0.13, 0.11, '#0a1019', -3.0, 0.21, 2.4055);
  glow.box(0.024, 0.016, 0.01, SEM.fcp, -3.05, 0.278, 2.406);
  glow.box(0.024, 0.016, 0.01, accent, -2.95, 0.278, 2.406);
  // USB small port
  metal.box(0.11, 0.12, 0.035, ALU, -2.75, 0.22, 2.3825);
  matte.quad(0.08, 0.085, '#0b111a', -2.75, 0.22, 2.4005);
  // Console port
  metal.box(0.17, 0.12, 0.035, ALU_DARK, -3.0, -0.04, 2.3825);
  matte.quad(0.12, 0.085, '#0a1019', -3.0, -0.04, 2.4005);
  // UID blue locator LED
  glow.box(0.06, 0.045, 0.018, SEM.eth, -2.75, -0.04, 2.374);
  // 3x2 micro OLED screen: dark base + 6 tiny glowing character bars in 2 rows / 3 columns
  matte.box(0.38, 0.19, 0.024, '#070c14', -2.9, -0.25, 2.377);
  const oledCols = ['#7dd3fc', '#4ade80', '#fbbf24'];
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 3; c++) {
      const w = c === 1 ? 0.075 : 0.06;
      glow.quad(w, 0.018, oledCols[(r + c) % 3], -3.02 + c * 0.12, -0.21 - r * 0.065, 2.3895);
    }
  }

  // Right PSU / fan control module with vent slots + status LED
  metal.cbox(0.46, 0.82, 0.04, 0.008, '#2a3543', 2.88, 0, faceZ + 0.02); // front 2.38
  for (let v = 0; v < 5; v++) {
    matte.quad(0.32, 0.032, '#121923', 2.88, 0.22 - v * 0.1, 2.3805);
  }
  glow.box(0.05, 0.022, 0.014, SEM.fcp, 2.76, -0.3, 2.387);
  glow.box(0.05, 0.022, 0.014, accent, 2.86, -0.3, 2.387);

  // 2 front metal bail pull handles (2 standoffs + grip bar each) near left/right ends
  for (const sx of [-1, 1]) {
    const hx = sx * 3.23;
    metal.box(0.07, 0.06, 0.13, '#8d9bad', hx, 0.23, faceZ + 0.065);
    metal.box(0.07, 0.06, 0.13, '#8d9bad', hx, -0.23, faceZ + 0.065);
    metal.box(0.07, 0.52, 0.06, '#9aa8b8', hx, 0, faceZ + 0.14);
  }

  // fans: top fan well discs + bearing bezel rings + fan anchors (move with the fan layer on explode)
  setLayer('fans');
  // Rear top fan housings: recessed dark well discs + smooth machined bezel rings seated on lid
  for (const fx of [1.35, 2.65]) {
    matte.cyl(0.44, 0.44, 0.015, 20, '#121a26', fx, 0.5775, -1.2); // bottom 0.57 on lid, top 0.585
    metal.torus(0.445, 0.03, 6, 20, '#9aa8b8', fx, 0.6, -1.2, Math.PI / 2, 0, 0); // bottom 0.57 on lid
    pushFan(fanAnchors, { x: fx, y: 0.76, z: -1.2, s: 0.46 });
  }

  // lid: top metal cover cbox + identity trim strip + louvered ventilation panels
  setLayer('lid');
  metal.cbox(6.4, 0.05, 4.2, 0.018, '#4d5c70', 0, 0.545, 0); // y in [0.52, 0.57] — dark steel blue top lid, crisp chamfer rim
  // Subtle top-front identity hairline (thin anodized accent strip on lid)
  metal.box(3.6, 0.012, 0.05, isIb ? '#8b6fd6' : '#4ea8e8', -0.35, 0.573, 1.92);
  // Top cover clean horizontal louvered ventilation panels (real switch louvers read far cleaner than dot noise)
  for (const lcx of [-1.95, -0.45]) {
    metal.box(1.32, 0.008, 2.08, '#5b6b80', lcx, 0.571, -0.15); // slightly raised framed bezel sheet
    for (let r = 0; r < 10; r++) {
      matte.quad(1.14, 0.062, '#151d29', lcx, 0.5765, -1.05 + r * 0.2, -Math.PI / 2, 0, 0);
    }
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
  const { metal, matte, glow } = makeBuckets();
  const fanAnchors: FanAnchor[] = [];
  const faceZ = 2.45;

  // chassis: tray chassis shell, front fascia, mounting ears, 8 copper backplane modules, front mgmt & LEDs
  setLayer('chassis');
  metal.cbox(6.9, 1.12, 4.8, 0.05, '#2b3544', 0, 0, 0); // y in [-0.56, 0.56]
  metal.cbox(6.4, 1.02, 0.08, 0.012, '#202936', 0, 0, 2.41); // front face 2.45

  for (const sx of [-1, 1]) {
    metal.cbox(0.42, 1.12, 0.66, 0.015, '#495668', sx * 3.62, 0, 2.06);
    matte.quad(0.11, 0.11, '#141b24', sx * 3.62, 0.3, 2.391);
    matte.quad(0.11, 0.11, '#141b24', sx * 3.62, -0.3, 2.391);
  }

  // Front: 4 columns x 2 rows = 8 large NVLink copper backplane connector modules (NOT OSFP ports)
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 4; col++) {
      const cx = -1.88 + col * 1.36;
      const yc = row === 0 ? 0.21 : -0.23;
      // Bevel outer metal frame
      metal.cbox(1.24, 0.36, 0.1, 0.012, '#7f8ea0', cx, yc, faceZ + 0.05); // front 2.55
      // Dark recessed cavity well
      matte.box(1.06, 0.26, 0.025, '#0d131c', cx, yc, faceZ + 0.108); // front 2.5705
      // 2 rows of 12 fine copper contact strips on dark well face
      for (let cr = 0; cr < 2; cr++) {
        const cy = yc + (cr === 0 ? 0.062 : -0.062);
        for (let k = 0; k < 12; k++) {
          metal.quad(0.052, 0.05, k % 2 === 0 ? COPPER : GOLD_DARK, cx - 0.44 + k * 0.08, cy, faceZ + 0.1215);
        }
      }
      // 2 side fixing screw heads (round, rotated to face +Z)
      for (const s of [-1, 1]) {
        metal.cyl(0.026, 0.026, 0.02, 6, NICKEL, cx + s * 0.57, yc, faceZ + 0.108, Math.PI / 2, 0, 0);
      }
    }
  }

  // Left NVLink cyan status LED strip + management module + thin cyan top accent hairline
  metal.cbox(0.44, 0.9, 0.04, 0.008, '#283443', -2.86, 0, faceZ + 0.02);
  for (let j = 0; j < 5; j++) {
    glow.box(0.045, 0.02, 0.012, j < 4 ? SEM.nvlink : SEM.fcp, -3.0, 0.28 - j * 0.12, faceZ + 0.046);
  }
  metal.box(0.15, 0.12, 0.03, ALU, -2.75, 0.22, faceZ + 0.055);
  matte.quad(0.1, 0.08, '#0a1019', -2.75, 0.22, faceZ + 0.0705);
  for (let j = 0; j < 4; j++) {
    glow.quad(0.09 - (j % 2) * 0.03, 0.016, SEM.nvlink, -2.76, -0.06 - j * 0.06, faceZ + 0.0405);
  }
  glow.box(4.7, 0.018, 0.014, SEM.nvlink, 0.2, 0.46, faceZ + 0.007);

  // board: dark teal top board cover + top ventilation hole matrix
  setLayer('board');
  matte.cbox(6.4, 0.05, 4.3, 0.012, '#12333a', 0, 0.585, 0); // top lid at 0.61
  // Small vent hole matrix on right-front lid corner
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 6; c++) {
      matte.quad(0.08, 0.08, '#0d2025', 1.85 + c * 0.18, 0.6115, 1.05 + r * 0.2, -Math.PI / 2, 0, 0);
    }
  }

  // trace: 4-way radial copper fan-out traces
  setLayer('trace');
  const px = -0.75, pz = -0.05;
  for (let side = 0; side < 4; side++) {
    const dirX = side === 0 ? 0 : side === 1 ? 1 : side === 2 ? 0 : -1;
    const dirZ = side === 0 ? 1 : side === 1 ? 0 : side === 2 ? -1 : 0;
    for (let i = 0; i < 12; i++) {
      const t = (i - 5.5) / 5.5;
      const r0 = 1.32, r1 = 2.04;
      // Start point across package side, fanning slightly outward
      const x0 = px + dirX * r0 + dirZ * (t * 0.92);
      const z0 = pz + dirZ * r0 + dirX * (t * 0.92);
      const x1 = px + dirX * r1 + dirZ * (t * 1.24);
      const z1 = pz + dirZ * r1 + dirX * (t * 1.24);
      const dx = x1 - x0, dz = z1 - z0;
      metal.flatBar(0.036, Math.hypot(dx, dz), i % 2 === 0 ? '#dc9143' : '#b86d2c', (x0 + x1) / 2, 0.6115, (z0 + z1) / 2, Math.atan2(dx, dz));
    }
  }

  // asic: central NVSwitch ASIC package + cyan hairline frame
  setLayer('asic');
  matte.cbox(2.5, 0.07, 2.5, 0.012, '#1d5052', px, 0.645, pz); // bottom 0.61 on lid, top 0.68
  metal.cbox(2.0, 0.14, 2.0, 0.025, '#d0ba98', px, 0.75, pz); // top 0.82
  metal.cbox(1.42, 0.03, 1.42, 0.008, '#223342', px, 0.835, pz); // top 0.85
  metal.box(1.1, 0.008, 1.1, '#34506a', px, 0.854, pz); // top 0.858
  glow.box(2.74, 0.014, 0.018, SEM.nvlink, px, 0.611, pz + 1.37);
  glow.box(2.74, 0.014, 0.018, SEM.nvlink, px, 0.611, pz - 1.37);

  // cooling: pull handle / latch + cooling fan housing (well + bezel ring) + fan anchor
  setLayer('cooling');
  // Right top small pull handle + latch block
  metal.box(0.06, 0.05, 0.11, '#8d9bad', 3.06, 0.32, faceZ + 0.055);
  metal.box(0.06, 0.05, 0.11, '#8d9bad', 3.06, 0.14, faceZ + 0.055);
  metal.box(0.06, 0.23, 0.05, '#9aa8b8', 3.06, 0.23, faceZ + 0.12);
  matte.box(0.14, 0.12, 0.05, SLOT_DARK, 3.06, -0.25, faceZ + 0.025);

  // Right top cooling fan housing (dark well + smooth bezel ring seated on lid) with clear rotor height
  const fx = 2.25, fz = -0.05;
  matte.cyl(0.5, 0.5, 0.012, 20, '#121a24', fx, 0.616, fz); // bottom 0.61 on lid, top 0.622
  metal.torus(0.505, 0.03, 6, 24, '#9aa8b8', fx, 0.64, fz, Math.PI / 2, 0, 0); // bottom 0.61 on lid
  pushFan(fanAnchors, { x: fx, y: 0.79, z: fz, s: 0.54 });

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
  const { metal, matte, glow } = makeBuckets();

  // base: hexagonal console base, stepped metal plinths, gold trim, grille deck, gold identity strips
  setLayer('base');
  // Hexagonal machined console base (cyl 6 with ry=0 has flats at midAngle = i*PI/3, corners at va = i*PI/3 + PI/6)
  metal.cyl(2.55, 2.68, 0.22, 6, '#3c4859', 0, -0.99, 0); // bottom -1.10, top -0.88
  metal.cyl(2.42, 2.48, 0.05, 6, '#d9a441', 0, -0.855, 0); // gold trim ring
  matte.cyl(2.3, 2.3, 0.12, 6, '#1a222d', 0, -0.77, 0); // dark hex platform, top -0.71
  metal.cyl(1.45, 1.65, 0.22, 6, '#4a586b', 0, -0.6, 0); // stepped plinth, top -0.49
  metal.cyl(1.32, 1.38, 0.035, 6, '#d9a441', 0, -0.4725, 0); // gold hairline ring, top -0.455
  matte.cyl(0.98, 1.12, 0.12, 6, '#141c26', 0, -0.395, 0); // dark 6-side grille deck, top -0.335

  // Radial grille slots + 2 thin SEM.sm gold identity trim strips (restrained)
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + Math.PI / 6;
    metal.flatBar(0.045, 0.5, '#8a6d35', Math.cos(a) * 0.56, -0.328, Math.sin(a) * 0.56, Math.atan2(Math.cos(a), Math.sin(a)));
    const midAngle = (i * Math.PI) / 3;
    const apothem = 2.44 * Math.cos(Math.PI / 6);
    if (i === 0 || i === 3) {
      glow.tangentBar(apothem, -0.86, midAngle, 2.0, 0.022, 0.026, SEM.sm);
    }
  }

  // frame: 6 support pillars + 6 crown beams + gold inlays + crown LED dots
  setLayer('frame');
  // 6 chamfered gunmetal support pillars standing on hex platform (-0.71) up to 1.01
  const pillarR = 2.05;
  for (let i = 0; i < 6; i++) {
    const va = (i * Math.PI) / 3 + Math.PI / 6;
    const cx = Math.cos(va) * pillarR;
    const cz = Math.sin(va) * pillarR;
    metal.cbox(0.2, 1.72, 0.2, 0.025, '#465366', cx, 0.15, cz, 0, -va, 0);
    // Thin gold vertical accent strip on outer face of each pillar
    metal.box(0.045, 1.4, 0.012, '#d9a441', cx + Math.cos(va) * 0.1, 0.15, cz + Math.sin(va) * 0.1, 0, -va, 0);
  }

  // 6 chamfered cbox hexagonal crown beams sitting on pillar tops (y in [1.01, 1.21]) + gold inlays + LED dots
  for (let i = 0; i < 6; i++) {
    const midAngle = (i * Math.PI) / 3;
    const apothem = pillarR * Math.cos(Math.PI / 6);
    const bx = Math.cos(midAngle) * apothem;
    const bz = Math.sin(midAngle) * apothem;
    const ry = -(midAngle + Math.PI / 2);
    metal.cbox(2.06, 0.2, 0.2, 0.025, '#566478', bx, 1.11, bz, 0, ry, 0);
    metal.flatBar(0.045, 1.72, '#d9a441', bx, 1.211, bz, -midAngle);
    const va = (i * Math.PI) / 3 + Math.PI / 6;
    glow.box(0.1, 0.05, 0.1, '#fde68a', Math.cos(va) * pillarR, 1.235, Math.sin(va) * pillarR);
  }

  // core: central floating lattice heart, octahedron struts, chrome nodes, metallic gimbal rings
  setLayer('core');
  // Central floating holographic topology core at (0, 0.16, 0) (concentric with outer SceneManager halos):
  //  - small warm-white faceted inner heart (glow)
  //  - open 12-edge octahedron metal lattice cage (so inner heart shines through) + 6 chrome vertex nodes
  //  - 2 thin tilted metallic gimbal rings around it (well inside SceneManager's 2.55/2.95 halos)
  const cy = 0.16;
  glow.ico(0.32, 0, '#ffe9b0', 0, cy, 0);

  const octR = 0.62;
  const vUp: THREE.Vector3[] = [];
  const axes = [
    new THREE.Vector3(octR, 0, 0), new THREE.Vector3(-octR, 0, 0),
    new THREE.Vector3(0, octR, 0), new THREE.Vector3(0, -octR, 0),
    new THREE.Vector3(0, 0, octR), new THREE.Vector3(0, 0, -octR),
  ];
  for (const a of axes) vUp.push(a.clone().add(new THREE.Vector3(0, cy, 0)));
  for (let i = 0; i < vUp.length; i++) {
    for (let j = i + 1; j < vUp.length; j++) {
      // Octahedron edges connect all non-opposite vertex pairs
      const dist = vUp[i].distanceTo(vUp[j]);
      if (dist < octR * 1.5) addStrut(metal, vUp[i], vUp[j], 0.042, '#d8c49a');
    }
    metal.ico(0.065, 0, NICKEL, vUp[i].x, vUp[i].y, vUp[i].z);
  }
  metal.torus(0.88, 0.018, 6, 30, '#d9a441', 0, cy, 0, 0.55, 0.4, 0);
  metal.torus(1.1, 0.016, 6, 30, '#b9c7d6', 0, cy, 0, -0.5, 1.05, 0.35);

  return {
    metal: metal.build(),
    matte: matte.build(),
    glow: glow.build(),
    footprint: { x: 6.0, y: 4.4, z: 6.0 },
    labelY: 2.9,
    fanAnchors: [],
  };
}

function dispatchVariant(variantKey: string, fabric: string): VariantGeometry {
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

export function buildVariantGeometry(variantKey: string, fabric: string): VariantGeometry {
  return dispatchVariant(variantKey, fabric);
}

export interface ExplodedLayerGeom {
  key: string;
  metal: THREE.BufferGeometry | null;
  matte: THREE.BufferGeometry | null;
  glow: THREE.BufferGeometry | null;
  fanAnchors: FanAnchor[];
}

export interface ExplodedVariantGeom {
  layers: ExplodedLayerGeom[]; // 严格按从下到上的物理层顺序（跳过完全无零件的空层）
  fanAnchors: FanAnchor[];     // 原变体全部 fanAnchors
  labelY: number;
}

/** Canonical bottom-to-top layer keys for every variant (mirrors dispatchVariant's branch rules). */
function expectedLayerKeys(variantKey: string): string[] {
  if (variantKey === 'gpu-sxm') return ['pcb', 'package', 'hbm', 'die', 'stiffener'];
  if (variantKey === 'gpu-pcie') return ['pcb', 'package', 'heatsink', 'shroud'];
  if (variantKey === 'cpu') return ['socket', 'package', 'ihs', 'dimm'];
  if (variantKey === 'pcieSwitch') return ['pcb', 'trace', 'vrm', 'asic'];
  if (variantKey === 'nvs-chip' || variantKey === 'nvs-chip-sharp') return ['pcb', 'trace', 'asic', 'heatsink', 'osfp'];
  if (variantKey === 'nvs-rack') return ['chassis', 'board', 'trace', 'asic', 'cooling'];
  if (variantKey === 'storage') return ['chassis', 'backplane', 'drives'];
  if (variantKey === 'sm') return ['base', 'frame', 'core'];
  if (variantKey.startsWith('nic-')) return ['pcb', 'passive', 'asic', 'osfp'];
  return ['chassis', 'board', 'asic', 'ports', 'fans', 'lid'];
}

/**
 * Re-runs the exact same buildXxx() primitive calls in capture mode so every add() is also cloned
 * into the active physical layer's metal/matte/glow bucket, while fan anchors are tagged by layer.
 * Vertex coordinates stay in model-local space (explode offsets are applied by SceneManager).
 */
export function buildExplodedLayers(variantKey: string, fabric: string): ExplodedVariantGeom {
  const captureMap = new Map<string, LayerCaptureEntry>();
  const fanList: { tag: string; anchor: FanAnchor }[] = [];

  let base: VariantGeometry;
  activeLayerTag = 'main';
  layerCaptureMap = captureMap;
  capturedFanList = fanList;
  try {
    base = dispatchVariant(variantKey, fabric);
  } finally {
    layerCaptureMap = null;
    capturedFanList = null;
    activeLayerTag = 'main';
  }

  const fansByLayer = new Map<string, FanAnchor[]>();
  for (const item of fanList) {
    let list = fansByLayer.get(item.tag);
    if (!list) {
      list = [];
      fansByLayer.set(item.tag, list);
    }
    list.push({ ...item.anchor });
  }

  const layers: ExplodedLayerGeom[] = [];
  for (const key of expectedLayerKeys(variantKey)) {
    const entry = captureMap.get(key);
    if (!entry) continue;
    const partCount = entry.metal.vertexCount() + entry.matte.vertexCount() + entry.glow.vertexCount();
    if (partCount === 0) continue; // skip completely empty layers
    layers.push({
      key,
      metal: entry.metal.build(),
      matte: entry.matte.build(),
      glow: entry.glow.build(),
      fanAnchors: fansByLayer.get(key) ?? [],
    });
  }

  return {
    layers,
    fanAnchors: base.fanAnchors,
    labelY: base.labelY,
  };
}

/** Shared spinning fan rotor geometry (hub + chrome ring + 7 pitched blades) aligned around Y axis. */
export function buildFanRotorGeometry(): THREE.BufferGeometry {
  const b = new PartBucket('metal');
  b.cyl(0.24, 0.25, 0.09, 12, '#2b3542', 0, -0.01, 0);
  b.torus(0.235, 0.018, 4, 12, '#9aa8b8', 0, 0.035, 0, Math.PI / 2, 0, 0);
  b.cyl(0.13, 0.14, 0.12, 10, '#7d8c9e', 0, 0.02, 0);
  b.cyl(0.08, 0.08, 0.012, 8, '#c3cfdb', 0, 0.083, 0);
  for (let i = 0; i < 7; i++) {
    const a = (i * Math.PI * 2) / 7;
    const r = 0.56;
    b.box(0.5, 0.025, 0.2, '#435264', Math.cos(a) * r, 0, Math.sin(a) * r, 0.32, -a, 0.22);
  }
  return b.build() ?? new THREE.BoxGeometry(0.2, 0.2, 0.2);
}
