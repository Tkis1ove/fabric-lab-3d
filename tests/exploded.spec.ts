import { describe, expect, it } from 'vitest';
import { buildExplodedLayers, buildVariantGeometry } from '../src/game/scene/builders';
import {
  EXPLODED_PART_SPECS,
  explodeLayerKeysForVariant,
  getExplodedPartSpec,
  variantKeyForDeviceModel,
} from '../src/game/content/explodedParts';
import { ENCYCLOPEDIA_SECTIONS } from '../src/game/content/encyclopedia';

const VARIANTS_TO_TEST = [
  'gpu-sxm',
  'gpu-pcie',
  'cpu',
  'nic-hca',
  'nic-supernic',
  'pcieSwitch',
  'nvs-chip',
  'nvs-chip-sharp',
  'nvs-rack',
  'storage',
  'sm',
  'ibLeaf-p64',
  'ibSpine-p32',
  'ethLeaf-p32',
  'ethSpine-p32',
];

const mockLocalStorage = (() => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
    removeItem: (k: string) => { m.delete(k); },
    clear: () => { m.clear(); },
  };
})();
(globalThis as Record<string, unknown>).localStorage = mockLocalStorage;
(globalThis as Record<string, unknown>).window = {
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

const { GameController } = await import('../src/game/controller');
const { SimEngine } = await import('../src/game/sim/engine');

function makeMockScene() {
  return {
    setTopology: () => undefined, render: () => undefined, resize: () => undefined, dispose: () => undefined,
    setQuality: () => undefined, focusDevice: () => undefined, focusLink: () => undefined,
    focusOverview: () => undefined, focusHost: () => undefined, setAutoRotate: () => undefined,
    getProbe: () => ({ x: 0, y: 0, z: 0 }),
    getStats: () => ({ fps: 60, drawCalls: 0, triangles: 0, rendererString: 'node-mock' }),
  };
}
function makeAudio() {
  return { muted: true, toggleMute() { this.muted = !this.muted; }, startMusic() {}, stopMusic() {}, sfx() {}, setIntensity() {}, dispose() {} };
}

describe('Exploded View layer geometry & part knowledge', () => {
  it('every variant explodes into the exact expected layer sequence with complete metadata and assembly bbox parity', () => {
    for (const vk of VARIANTS_TO_TEST) {
      const exp = buildExplodedLayers(vk, 'ib');
      const expected = explodeLayerKeysForVariant(vk);
      expect(exp.layers.map((l) => l.key), `layer key order for ${vk}`).toEqual(expected);

      // Assembled layer geometries union bbox must match assembled model bbox (0-offset collapse equivalence)
      const assembled = buildVariantGeometry(vk, 'ib');
      const boxMin = [Infinity, Infinity, Infinity];
      const boxMax = [-Infinity, -Infinity, -Infinity];
      const updBox = (g: any) => {
        if (!g) return;
        g.computeBoundingBox();
        const b = g.boundingBox;
        boxMin[0] = Math.min(boxMin[0], b.min.x); boxMin[1] = Math.min(boxMin[1], b.min.y); boxMin[2] = Math.min(boxMin[2], b.min.z);
        boxMax[0] = Math.max(boxMax[0], b.max.x); boxMax[1] = Math.max(boxMax[1], b.max.y); boxMax[2] = Math.max(boxMax[2], b.max.z);
      };
      for (const l of exp.layers) { updBox(l.metal); updBox(l.matte); updBox(l.glow); }
      const refMin = [Infinity, Infinity, Infinity];
      const refMax = [-Infinity, -Infinity, -Infinity];
      const updRef = (g: any) => {
        if (!g) return;
        g.computeBoundingBox();
        const b = g.boundingBox;
        refMin[0] = Math.min(refMin[0], b.min.x); refMin[1] = Math.min(refMin[1], b.min.y); refMin[2] = Math.min(refMin[2], b.min.z);
        refMax[0] = Math.max(refMax[0], b.max.x); refMax[1] = Math.max(refMax[1], b.max.y); refMax[2] = Math.max(refMax[2], b.max.z);
      };
      updRef(assembled.metal); updRef(assembled.matte); updRef(assembled.glow);
      for (let a = 0; a < 3; a++) {
        expect(Math.abs(boxMin[a] - refMin[a]), `${vk} min axis ${a}`).toBeLessThan(1e-4);
        expect(Math.abs(boxMax[a] - refMax[a]), `${vk} max axis ${a}`).toBeLessThan(1e-4);
      }
    }
  });

  it('every exploded part spec resolves to a real encyclopedia section and a highlightable keyword inside a bullet/paragraph', () => {
    const byId = new Map(ENCYCLOPEDIA_SECTIONS.map((s) => [s.id, s]));
    for (const [key, spec] of Object.entries(EXPLODED_PART_SPECS)) {
      expect(spec.name.length, `${key} name`).toBeGreaterThan(1);
      expect(spec.detail.length, `${key} detail should be substantive`).toBeGreaterThan(50);
      expect(spec.tip.length, `${key} tip`).toBeGreaterThan(15);
      const sec = byId.get(spec.sectionId);
      expect(sec, `${key} sectionId ${spec.sectionId} exists`).toBeDefined();
      // Match HandbookModal's deep-link query selector targets (li, p, td text)
      const paragraphs: string[] = [];
      for (const b of sec!.blocks) {
        paragraphs.push(...(b.paragraphs || []), ...(b.bullets || []));
        if (b.table) for (const row of b.table.rows) paragraphs.push(...row);
      }
      const kw = spec.keyword.toLowerCase();
      const hit = paragraphs.some((p) => p.toLowerCase().includes(kw));
      expect(hit, `${key} keyword "${spec.keyword}" must appear in a paragraph/bullet of ${spec.sectionId}`).toBe(true);
    }

    for (const vk of VARIANTS_TO_TEST) {
      for (const k of explodeLayerKeysForVariant(vk)) {
        const spec = getExplodedPartSpec(vk, k);
        expect(spec, `spec for ${vk}:${k}`).toBeTruthy();
        expect(spec.detail.length).toBeGreaterThan(50);
      }
    }
  });
});

describe('Exploded View controller state machine', () => {
  it('toggles open/close, selects parts, adjusts amount, and auto-resets on device/topology switch', () => {
    const e = new SimEngine();
    const c = new GameController(makeMockScene() as never, e as never, makeAudio() as never);
    c.loadPreset('hgx-h100-single', {});
    const topo = c.getTopology();
    const gpus = topo.devices.filter((d) => d.kind === 'gpu');
    expect(gpus.length).toBe(8);
    const g0 = gpus[0], g1 = gpus[1];

    // Toggle without selection warns but does not crash
    c.toggleExplode();
    expect(c.getUiSnapshot().explode.open).toBe(false);

    // Select g0 and press toggle
    c.selectDevice(g0.id);
    c.toggleExplode();
    const s1 = c.getUiSnapshot();
    expect(s1.explode.open).toBe(true);
    expect(s1.explode.deviceId).toBe(g0.id);
    expect(s1.explode.amount).toBe(1);
    expect(s1.explode.partKey).toBe('die'); // hero part preselected for gpu-sxm

    // Layer selection & amount slider
    c.selectExplodePart('hbm');
    expect(c.getUiSnapshot().explode.partKey).toBe('hbm');
    c.setExplodeAmount(0.5);
    expect(c.getUiSnapshot().explode.amount).toBe(0.5);
    expect(c.getUiSnapshot().explode.open).toBe(true);

    // Smooth close keeps deviceId so 3D can glide layers back down
    c.toggleExplode();
    expect(c.getUiSnapshot().explode.open).toBe(false);
    expect(c.getUiSnapshot().explode.amount).toBe(0);
    expect(c.getUiSnapshot().explode.deviceId).toBe(g0.id);

    // Re-open and switch to another device -> old explosion resets cleanly
    c.toggleExplode();
    expect(c.getUiSnapshot().explode.open).toBe(true);
    c.selectDevice(g1.id);
    expect(c.getUiSnapshot().explode.deviceId).toBe(null);
    expect(c.getUiSnapshot().explode.open).toBe(false);

    // Exploding via explicit deviceId and loading a mission clears explosion
    c.toggleExplode(g0.id);
    expect(c.getUiSnapshot().explode.open).toBe(true);
    c.loadMission('m1-pcie-p2p');
    expect(c.getUiSnapshot().explode.open).toBe(false);
    expect(c.getUiSnapshot().explode.deviceId).toBe(null);

    // Every topology device's expected key list non-empty and variantKey helper consistent
    for (const d of c.getTopology().devices) {
      expect(variantKeyForDeviceModel(d, c.getTopology()).length).toBeGreaterThan(1);
      expect(explodeLayerKeysForVariant(variantKeyForDeviceModel(d, c.getTopology())).length).toBeGreaterThanOrEqual(3);
    }
    c.dispose();
  });
});
