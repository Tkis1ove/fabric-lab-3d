import { describe, expect, it } from 'vitest';
import type { SceneUiState } from '../src/game/model';

const mem = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
  clear: () => { mem.clear(); },
};
(globalThis as Record<string, unknown>).window = { addEventListener: () => undefined, removeEventListener: () => undefined };

const { GameController } = await import('../src/game/controller');
const { SimEngine } = await import('../src/game/sim/engine');

function makeMockScene() {
  let lastUi: SceneUiState | null = null;
  return {
    setTopology: () => undefined,
    render: (_dt: number, _state: unknown, ui: SceneUiState) => { lastUi = { ...ui }; },
    resize: () => undefined,
    dispose: () => undefined,
    setQuality: () => undefined,
    focusDevice: () => undefined,
    focusLink: () => undefined,
    focusOverview: () => undefined,
    focusHost: () => undefined,
    setAutoRotate: () => undefined,
    getProbe: () => ({ x: 0, y: 0, z: 0 }),
    getStats: () => ({ fps: 60, drawCalls: 0, triangles: 0, rendererString: 'node-mock' }),
    getLastUi: (): SceneUiState => {
      if (!lastUi) throw new Error('scene.render has not been called yet');
      return lastUi;
    },
  };
}

function makeAudio() {
  return { muted: true, toggleMute() { this.muted = !this.muted; }, startMusic() {}, stopMusic() {}, sfx() {}, setIntensity() {}, dispose() {} };
}

function drive(c: { update: (dt: number) => void }, sec: number): void {
  const steps = Math.ceil(sec * 60);
  for (let i = 0; i < steps; i++) c.update(1 / 60);
}

type FollowController = InstanceType<typeof GameController> & {
  setFollowSoloParticle: (on: boolean) => void;
};

function setupRoceCluster() {
  const scene = makeMockScene();
  const e = new SimEngine();
  const c = new GameController(scene as never, e as never, makeAudio() as never) as FollowController;
  c.loadPreset('cluster-roce-clos', { nodeCount: 4, gpusPerNode: 4 });
  return { scene, e, c };
}

function startSoloFlow(c: FollowController, e: InstanceType<typeof SimEngine>): string {
  const gpus = c.getTopology().devices.filter((d) => d.kind === 'gpu');
  const src = gpus[0];
  const dst = gpus.find((g) => g.hostId !== src.hostId);
  expect(src && dst).toBeTruthy();
  const r = c.startP2p({ srcId: src.id, dstId: dst!.id, opcode: 'RDMA_WRITE', continuous: true, mb: 64 });
  expect(r.ok, r.message).toBe(true);
  expect(r.flowId).toBeTruthy();
  const flowId = r.flowId!;
  drive(c, 1.0);
  expect(e.getRenderState().flowVisuals.some((f) => f.id === flowId)).toBe(true);
  c.toggleSoloFlow(flowId);
  expect(c.getUiSnapshot().soloFlowId).toBe(flowId);
  return flowId;
}

describe('Follow solo particle camera state', () => {
  it('defaults followSoloParticle to false and syncs setFollowSoloParticle toggles into snapshot and SceneUiState', () => {
    const { scene, e, c } = setupRoceCluster();
    try {
      expect(c.getUiSnapshot().followSoloParticle).toBe(false);
      expect(c.getUiSnapshot().heatmapMode).toBe('flow');
      c.render(0.016);
      expect(scene.getLastUi().followSoloParticle).toBe(false);

      startSoloFlow(c, e);

      c.setFollowSoloParticle(true);
      expect(c.getUiSnapshot().followSoloParticle).toBe(true);
      c.render(0.016);
      expect(scene.getLastUi().followSoloParticle).toBe(true);

      c.setFollowSoloParticle(false);
      expect(c.getUiSnapshot().followSoloParticle).toBe(false);
      c.render(0.016);
      expect(scene.getLastUi().followSoloParticle).toBe(false);
    } finally {
      c.dispose();
    }
  });

  it('resets followSoloParticle to false when solo flow is cleared via toggleSoloFlow(null) or stopAllTraffic()', () => {
    const { scene, e, c } = setupRoceCluster();
    try {
      startSoloFlow(c, e);
      c.setFollowSoloParticle(true);
      expect(c.getUiSnapshot().followSoloParticle).toBe(true);
      c.render(0.016);
      expect(scene.getLastUi().followSoloParticle).toBe(true);

      c.toggleSoloFlow(null);
      expect(c.getUiSnapshot().soloFlowId).toBe(null);
      expect(c.getUiSnapshot().followSoloParticle).toBe(false);
      c.render(0.016);
      expect(scene.getLastUi().followSoloParticle).toBe(false);

      c.toggleSoloFlow(c.getUiSnapshot().flows.find((f) => f.status === 'active')!.id);
      c.setFollowSoloParticle(true);
      expect(c.getUiSnapshot().followSoloParticle).toBe(true);
      c.stopAllTraffic();
      expect(c.getUiSnapshot().soloFlowId).toBe(null);
      expect(c.getUiSnapshot().followSoloParticle).toBe(false);
      c.render(0.016);
      expect(scene.getLastUi().followSoloParticle).toBe(false);
    } finally {
      c.dispose();
    }
  });
});

describe('Scene particleFlowScale transport state', () => {
  it('drives particleFlowScale from timeScale while running, 0 when paused, and restores timeScale on resume', () => {
    const { scene, c } = setupRoceCluster();
    try {
      c.render(0.016);
      expect(scene.getLastUi().particleFlowScale).toBe(c.getUiSnapshot().timeScale);

      c.setTimeScale(4);
      expect(c.getUiSnapshot().timeScale).toBe(4);
      c.render(0.016);
      expect(scene.getLastUi().particleFlowScale).toBe(4);

      c.setSimPaused(true);
      c.render(0.016);
      expect(scene.getLastUi().particleFlowScale).toBe(0);

      c.setSimPaused(false);
      c.render(0.016);
      expect(scene.getLastUi().particleFlowScale).toBe(4);
    } finally {
      c.dispose();
    }
  });
});
