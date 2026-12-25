import { describe, expect, it } from 'vitest';
import type { HeroParticleTelemetry, LinkMetric, SceneUiState } from '../src/game/model';
import { computeSegmentPace } from '../src/game/scene/channelCongestion';

function baseMetric(over: Partial<LinkMetric> = {}): LinkMetric {
  return {
    abUtil: 0.4, baUtil: 0.2, abQueueMb: 0.01, baQueueMb: 0.01, ecnPct: 0, fecNPct: 0,
    abPaused: false, baPaused: false, pausedPrioritiesAb: [], pausedPrioritiesBa: [],
    abCreditsPct: 100, baCreditsPct: 100, cnpPerSimSec: 0, pfcPerSimSec: 0, dropPerSimSec: 0,
    retransPct: 0, throughputGbps: 100,
    ...over,
  };
}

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

describe('Hero particle congestion-coupled pace (computeSegmentPace)', () => {
  it('stops completely when PFC pauses the flow priority on RoCE, and resumes when XON clears', () => {
    const paused = computeSegmentPace({
      medium: 'eth', status: 'up', isAB: true, flowPriority: 3, pfcEnabled: true, visualTimeSec: 1,
      metric: baseMetric({ abPaused: true, pausedPrioritiesAb: [3], abQueueMb: 7 }),
    });
    expect(paused.factor).toBe(0);
    expect(paused.kind).toBe('pfc');
    expect(paused.pausedPriority).toBe(3);

    const resumed = computeSegmentPace({
      medium: 'eth', status: 'up', isAB: true, flowPriority: 3, pfcEnabled: true, visualTimeSec: 2,
      metric: baseMetric({ abPaused: false, pausedPrioritiesAb: [] }),
    });
    expect(resumed.factor).toBe(1);
    expect(resumed.kind).toBe('none');
  });

  it('respects PFC priority isolation and full-duplex direction isolation', () => {
    // Other priority paused -> this flow keeps flying
    const otherPrio = computeSegmentPace({
      medium: 'eth', status: 'up', isAB: true, flowPriority: 3, pfcEnabled: true, visualTimeSec: 1,
      metric: baseMetric({ abPaused: true, pausedPrioritiesAb: [4, 5] }),
    });
    expect(otherPrio.kind).not.toBe('pfc');
    expect(otherPrio.factor).toBe(1);

    // Opposite direction (BA) paused -> AB traversal unaffected
    const otherDir = computeSegmentPace({
      medium: 'eth', status: 'up', isAB: true, flowPriority: 3, pfcEnabled: true, visualTimeSec: 1,
      metric: baseMetric({ baPaused: true, pausedPrioritiesBa: [3] }),
    });
    expect(otherDir.kind).toBe('none');
    expect(otherDir.factor).toBe(1);

    // PFC disabled -> priority pause flags ignored
    const pfcOff = computeSegmentPace({
      medium: 'eth', status: 'up', isAB: true, flowPriority: 3, pfcEnabled: false, visualTimeSec: 1,
      metric: baseMetric({ abPaused: true, pausedPrioritiesAb: [3] }),
    });
    expect(pfcOff.kind).not.toBe('pfc');
  });

  it('models IB credit throttling and zero-credit stall, plus link down and queue congestion', () => {
    const zeroCredit = computeSegmentPace({
      medium: 'ib', status: 'up', isAB: true, flowPriority: 0, pfcEnabled: false, visualTimeSec: 1,
      metric: baseMetric({ abCreditsPct: 0 }),
    });
    expect(zeroCredit.factor).toBe(0);
    expect(zeroCredit.kind).toBe('credit');

    const halfCredit = computeSegmentPace({
      medium: 'ib', status: 'up', isAB: true, flowPriority: 0, pfcEnabled: false, visualTimeSec: 1,
      metric: baseMetric({ abCreditsPct: 17.5 }),
    });
    expect(halfCredit.kind).toBe('credit');
    expect(halfCredit.factor).toBeCloseTo(0.5, 5);

    const down = computeSegmentPace({
      medium: 'eth', status: 'down', isAB: true, flowPriority: 3, pfcEnabled: true, visualTimeSec: 1,
      metric: baseMetric(),
    });
    expect(down).toMatchObject({ factor: 0, kind: 'down' });

    const congested = computeSegmentPace({
      medium: 'eth', status: 'up', isAB: true, flowPriority: 3, pfcEnabled: true, visualTimeSec: 1,
      metric: baseMetric({ abUtil: 1.1, abQueueMb: 3 }),
    });
    expect(congested.kind).toBe('queue');
    expect(congested.factor).toBeLessThan(0.4);
  });
});

describe('Hero particle telemetry & priority wiring', () => {
  it('exposes flow priority in flowVisuals (RDMA = pfcPriority, TCP = 0) and passes scene hero telemetry into snapshot', () => {
    const { scene, e, c } = setupRoceCluster();
    try {
      const flowId = startSoloFlow(c, e);
      const fv = e.getRenderState().flowVisuals.find((f) => f.id === flowId)!;
      expect(fv.priority).toBe(e.topology.policy.pfcPriority);

      const fake: HeroParticleTelemetry = {
        flowId, progress: 0.42, arriving: false, hopIndex: 3, hopCount: fv.pathLinkIds.length,
        fromLabel: 'NIC', toLabel: 'Leaf', linkId: fv.pathLinkIds[3], speedFactor: 0, blockKind: 'pfc', pausedPriority: 3,
      };
      (scene as Record<string, unknown>).getHeroParticleTelemetry = () => fake;
      c.toggleSoloFlow(flowId); // trigger snapshot rebuild
      expect(c.getUiSnapshot().heroParticle).toEqual(fake);
      c.toggleSoloFlow(null);
      expect(c.getUiSnapshot().heroParticle).toEqual(fake); // raw scene telemetry pass-through, UI filters by solo flowId
    } finally {
      c.dispose();
    }
  });
});
