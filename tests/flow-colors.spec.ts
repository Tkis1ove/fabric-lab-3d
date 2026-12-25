import { describe, expect, it } from 'vitest';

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
function drive(c: { update: (dt: number) => void }, sec: number): void {
  const steps = Math.ceil(sec * 60);
  for (let i = 0; i < steps; i++) c.update(1 / 60);
}

function setupMultiPairCluster() {
  const e = new SimEngine();
  const c = new GameController(makeMockScene() as never, e as never, makeAudio() as never);
  c.loadPreset('cluster-ib-clos', { nodeCount: 4, gpusPerNode: 4, networkSpeedGbps: 400 });
  drive(c, 3.5); // finish SM sweep so IB forwarding is ready
  return { e, c };
}

describe('Per-flow coloring and flowVisuals path metadata', () => {
  it('gives concurrent point-to-point flows distinct colors and exposes their valid path link IDs', () => {
    const { e, c } = setupMultiPairCluster();
    const topo = c.getTopology();
    const linkIds = new Set(topo.links.map((l) => l.id));
    const hosts = topo.hosts;
    // Pick 4 cross-host GPU pairs on different NICs so they are genuine distinct point-to-point flows
    const pairs: [string, string][] = [];
    for (let i = 0; i < 4; i++) {
      const s = topo.devices.find((d) => d.kind === 'gpu' && d.hostId === hosts[i]?.id);
      const d = topo.devices.find((g) => g.kind === 'gpu' && g.hostId === hosts[(i + 1) % hosts.length]?.id);
      if (s && d) pairs.push([s.id, d.id]);
    }
    expect(pairs.length).toBe(4);
    const ids: string[] = [];
    for (const [srcId, dstId] of pairs) {
      const r = c.startP2p({ srcId, dstId, opcode: 'RDMA_WRITE', continuous: true, mb: 64, label: `P2P ${srcId}->${dstId}` });
      expect(r.ok, r.message).toBe(true);
      if (r.flowId) ids.push(r.flowId);
    }
    drive(c, 1.2);

    const fvs = e.getRenderState().flowVisuals;
    const activeFvs = fvs.filter((f) => ids.includes(f.id));
    expect(activeFvs.length).toBe(ids.length);

    const colors = new Set(activeFvs.map((f) => f.color));
    expect(colors.size, 'each concurrent point-to-point flow must get a distinct color').toBe(activeFvs.length);

    const summaries = e.getFlows().filter((f) => ids.includes(f.id));
    for (const fv of activeFvs) {
      const sum = summaries.find((s) => s.id === fv.id);
      expect(sum).toBeDefined();
      expect(fv.color).toBe(sum!.color);
      expect(fv.pathLinkIds.length).toBeGreaterThan(0);
      for (const lid of fv.pathLinkIds) expect(linkIds.has(lid)).toBe(true);
    }

    // Data tokens spawned by flows carry matching flowId values present in flowColTmpMap source (flowVisuals)
    drive(c, 1.0);
    const fvIds = new Set(e.getRenderState().flowVisuals.map((f) => f.id));
    const dataTokens = e.getRenderState().tokens.filter((t) => t.active && (t.kind === 'data' || t.kind === 'tlp' || t.kind === 'nvlink'));
    expect(dataTokens.length).toBeGreaterThan(0);
    const flowTokens = dataTokens.filter((t) => fvIds.has(t.flowId));
    expect(flowTokens.length, 'flow data tokens carry flowId matching flowVisuals.id').toBeGreaterThan(0);

    c.stopAllTraffic();
    expect(e.getRenderState().flowVisuals.length).toBe(0);
    c.dispose();
  });
});

describe('Controller flow color mode & solo flow state machine', () => {
  it('defaults to flow heatmap mode, toggles solo on/off, and exits solo cleanly on mode change or stop', () => {
    const { c } = setupMultiPairCluster();
    expect(c.getUiSnapshot().heatmapMode).toBe('flow');
    expect(c.getUiSnapshot().soloFlowId).toBe(null);

    const gpus = c.getTopology().devices.filter((d) => d.kind === 'gpu');
    const r1 = c.startP2p({ srcId: gpus[0].id, dstId: gpus[5].id, opcode: 'RDMA_WRITE', continuous: true, mb: 64 });
    const r2 = c.startP2p({ srcId: gpus[1].id, dstId: gpus[6].id, opcode: 'RDMA_WRITE', continuous: true, mb: 64 });
    expect(r1.ok && r2.ok && r1.flowId && r2.flowId).toBeTruthy();
    const f1 = r1.flowId!;

    // Solo flow 1 turns solo on
    c.toggleSoloFlow(f1);
    expect(c.getUiSnapshot().soloFlowId).toBe(f1);
    expect(c.getUiSnapshot().heatmapMode).toBe('flow');

    // Solo flow hop-by-hop path list metadata is populated & ordered end-to-end
    const sp = c.getUiSnapshot().soloFlowPath;
    expect(sp, 'soloFlowPath should be present while soloing an active flow').not.toBeNull();
    expect(sp!.nodes.length).toBeGreaterThanOrEqual(3);
    expect(sp!.nodes[0].deviceId).toBe(gpus[0].id);
    expect(sp!.nodes[sp!.nodes.length - 1].deviceId).toBe(gpus[5].id);
    for (let i = 0; i < sp!.nodes.length; i++) {
      if (i < sp!.nodes.length - 1) {
        expect(sp!.nodes[i].linkToNext, `node ${i} linkToNext`).not.toBeNull();
        expect(Number.isFinite(sp!.nodes[i].linkToNext!.speedGbps)).toBe(true);
      } else {
        expect(sp!.nodes[i].linkToNext).toBeNull();
      }
    }

    // Toggling off clears soloFlowPath
    c.toggleSoloFlow(f1);
    expect(c.getUiSnapshot().soloFlowPath).toBeNull();
    c.toggleSoloFlow(f1);
    expect(c.getUiSnapshot().soloFlowId).toBe(f1);

    // Toggling same flow again clears solo
    c.toggleSoloFlow(f1);
    expect(c.getUiSnapshot().soloFlowId).toBe(null);

    // Solo flow 1, then manually pick PFC heatmap -> exits solo and applies chosen heatmap
    c.toggleSoloFlow(f1);
    c.setHeatmapMode('pfc');
    expect(c.getUiSnapshot().soloFlowId).toBe(null);
    expect(c.getUiSnapshot().heatmapMode).toBe('pfc');

    // Solo flow 1, then stopFlow(f1) -> solo cleared
    c.toggleSoloFlow(f1);
    expect(c.getUiSnapshot().soloFlowId).toBe(f1);
    c.stopFlow(f1);
    expect(c.getUiSnapshot().soloFlowId).toBe(null);

    // Solo flow 2, then stopAllTraffic -> solo cleared
    c.toggleSoloFlow(r2.flowId!);
    expect(c.getUiSnapshot().soloFlowId).toBe(r2.flowId);
    c.stopAllTraffic();
    expect(c.getUiSnapshot().soloFlowId).toBe(null);
    expect(c.getUiSnapshot().flows.filter((f) => f.status === 'active').length).toBe(0);
    c.dispose();
  });
});
