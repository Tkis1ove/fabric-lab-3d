import { describe, expect, it, beforeEach } from 'vitest';

const memStore = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => memStore.get(k) ?? null,
  setItem: (k: string, v: string) => { memStore.set(k, String(v)); },
  removeItem: (k: string) => { memStore.delete(k); },
  clear: () => memStore.clear(),
};
(globalThis as Record<string, unknown>).window = {
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

const { GameController } = await import('../src/game/controller');
const { SimEngine } = await import('../src/game/sim/engine');
const { MISSIONS } = await import('../src/game/content/missions');
const { QUICK_COMMANDS } = await import('../src/game/content/encyclopedia');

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

function applyReferenceSolution(c: InstanceType<typeof GameController>, e: InstanceType<typeof SimEngine>, id: string): void {
  if (id === 'm1-pcie-p2p') {
    c.updatePolicy({ acsRedirect: false, iommuMode: 'pt', gdr: true });
  } else if (id === 'm2-gdr-path') {
    c.updatePolicy({ gdr: true, pxn: true, iommuMode: 'pt', acsRedirect: false });
  } else if (id === 'm3-verbs-ignite') {
    c.runSmSweep();
    drive(c, 4);
    c.verbsModifyQp('a', 'INIT');
    c.verbsModifyQp('b', 'INIT');
    c.verbsOobExchange('oob');
    c.verbsPostRecv('b', 8);
    for (const side of ['a', 'b'] as const) {
      c.verbsModifyQp(side, 'RTR');
      c.verbsModifyQp(side, 'RTS');
    }
    expect(e.getVerbsState().a.state).toBe('RTS');
    expect(e.getVerbsState().b.state).toBe('RTS');
    expect(e.getVerbsState().b.recvWqes).toBeGreaterThan(0);
    c.verbsSend('RDMA_WRITE_IMM');
    drive(c, 20);
  } else if (id === 'm4-pfc-dcqcn') {
    // Exact values documented in mission referenceSolution
    c.updatePolicy({
      pfcEnabled: true, ecnEnabled: true, ccEnabled: true, cnpBlocked: false,
      kminMb: 0.05, kmaxMb: 1, pmax: 0.01, xoffMb: 8, xonMb: 6,
      gAlpha: 1 / 256, cnpIntervalUs: 50, cnpPriority: 6, pfcPriority: 3, dscp: 26,
    });
  } else if (id === 'm5-ecmp-entropy') {
    c.updatePolicy({ routing: 'eecmp', qpPerConn: 16, hashSeedPerTier: true, superNicReorder: true, pfcEnabled: true, ecnEnabled: true, ccEnabled: true });
  } else if (id === 'm6-fail-slow') {
    c.runDiagnosticScan();
    drive(c, 3);
    for (const l of c.getTopology().links) {
      if (l.status !== 'up' || l.health < 0.99 || l.ber > 1e-6) c.injectFault({ linkId: l.id }, 'recover');
    }
  } else if (id === 'm7-in-network') {
    c.updatePolicy({ fabric: 'ib', sharp: true, nvls: true, collectiveAlgo: 'sharp' });
  } else if (id === 'm8-diy-architect') {
    const r = c.applyFabric('rail-clos', { oversubscription: 1, speedGbps: 400 });
    expect(r.ok).toBe(true);
    drive(c, 4); // allow auto-triggered SM sweep to finish
  }
}

describe('Eight mission campaign: solvable, non-trivial, cheat-resistant', () => {
  beforeEach(() => { memStore.clear(); });

  for (const m of MISSIONS) {
    it(`${m.id} baseline cannot pass, reference solution passes with victory & stars`, () => {
      const e = new SimEngine();
      const c = new GameController(makeMockScene() as never, e as never, makeAudio() as never);
      c.loadMission(m.id);
      expect(c.getUiSnapshot().phase).toBe('playing');
      drive(c, 0.3);

      // Baseline run (for m3 it does not auto-win because flags unmet; for m8 start may fail cleanly without crash)
      c.runMissionValidation();
      drive(c, m.validation.kind === 'verbs' || m.validation.kind === 'none' ? 2 : m.validation.durationRealSec + 0.5);
      const baseSnap = c.getUiSnapshot();
      const baseWon = baseSnap.phase === 'gameover' && baseSnap.resultModal?.outcome === 'victory';
      expect(baseWon, `${m.id} must NOT pass in unmodified initial state`).toBe(false);
      if (baseSnap.phase === 'gameover') {
        c.closeResult();
        expect(c.getUiSnapshot().phase).toBe('playing');
      }

      // Apply reference solution and validate
      applyReferenceSolution(c, e, m.id);
      c.runMissionValidation();
      drive(c, m.validation.kind === 'verbs' || m.validation.kind === 'none' ? 2.5 : m.validation.durationRealSec + 0.5);
      const snap = c.getUiSnapshot();
      const failedLabels = snap.mission.objectives.filter((o) => !o.passed).map((o) => `${o.label}=${o.current}`).join('; ');
      expect(snap.phase, `${m.id} phase after reference validation; failed: ${failedLabels}`).toBe('gameover');
      expect(snap.resultModal?.outcome, `${m.id} outcome; failed: ${failedLabels}`).toBe('victory');
      expect(snap.resultModal?.stars).toBeGreaterThanOrEqual(1);
      expect(snap.missionRecords[m.id]?.completed).toBe(true);

      // Close result back to sandbox-like tuning on same topology without reset
      c.closeResult();
      expect(c.getUiSnapshot().phase).toBe('playing');
      c.dispose();
    }, 60000);
  }

  it('M4 anti-cheat: turning PFC off to avoid pauses fails the lossless requirement', () => {
    const e = new SimEngine();
    const c = new GameController(makeMockScene() as never, e as never, makeAudio() as never);
    c.loadMission('m4-pfc-dcqcn');
    c.updatePolicy({ pfcEnabled: false, ecnEnabled: true, ccEnabled: true });
    c.runMissionValidation();
    drive(c, 6.5);
    expect(c.getUiSnapshot().resultModal?.outcome).toBe('failure');
    const pfcObj = c.getUiSnapshot().mission.objectives.find((o) => o.metric === 'policy.pfcEnabled');
    expect(pfcObj?.passed).toBe(false);
    c.dispose();
  }, 60000);

  it('M5 anti-cheat: blind packet spraying without reorder support triggers heavy GBN retransmissions and fails', () => {
    const e = new SimEngine();
    const c = new GameController(makeMockScene() as never, e as never, makeAudio() as never);
    c.loadMission('m5-ecmp-entropy');
    c.updatePolicy({ routing: 'spray', qpPerConn: 16, superNicReorder: false });
    c.runMissionValidation();
    drive(c, 6.5);
    expect(c.getUiSnapshot().resultModal?.outcome).toBe('failure');
    const retObj = c.getUiSnapshot().mission.objectives.find((o) => o.metric === 'val.retransPct');
    expect(retObj?.passed).toBe(false);
    expect(retObj?.current ?? 0).toBeGreaterThan(3);
    c.dispose();
  }, 60000);

  it('M7 rejects IB SHARP on Ethernet/RoCE with clear explanation and never soft-locks', () => {
    const e = new SimEngine();
    const c = new GameController(makeMockScene() as never, e as never, makeAudio() as never);
    c.loadMission('m7-in-network');
    c.updatePolicy({ fabric: 'rocev2', sharp: true, collectiveAlgo: 'sharp' });
    const r = e.startCollective({ algo: 'sharp' });
    expect(r.ok).toBe(false);
    expect(r.message).toContain('InfiniBand');
    expect(c.getUiSnapshot().phase).toBe('playing');
    c.dispose();
  }, 30000);
});

describe('Controller state machine, persistence, topology editing and CLI terminal', () => {
  beforeEach(() => { memStore.clear(); });

  it('six-state transitions and progression storage work cleanly', () => {
    const e = new SimEngine();
    const c = new GameController(makeMockScene() as never, e as never, makeAudio() as never);
    expect(c.getUiSnapshot().phase).toBe('title');
    c.pauseGame(); // ignored in title
    expect(c.getUiSnapshot().phase).toBe('title');
    c.enterPlay('mission', 'm1-pcie-p2p');
    expect(c.getUiSnapshot().phase).toBe('playing');
    c.pauseGame();
    expect(c.getUiSnapshot().phase).toBe('paused');
    c.resumeGame();
    expect(c.getUiSnapshot().phase).toBe('playing');
    c.exitToTitle();
    expect(c.getUiSnapshot().phase).toBe('title');
    c.dispose();
  });

  it('DIY add/connect/move/remove/undo/redo and JSON + localStorage slots round-trip', () => {
    const e = new SimEngine();
    const c = new GameController(makeMockScene() as never, e as never, makeAudio() as never);
    c.loadPreset('two-node-roce', { gpusPerNode: 2 });
    const baseCount = c.getTopology().devices.length;

    const leafId = c.addDevice('ethLeaf', { hostId: null });
    expect(c.getTopology().devices.length).toBe(baseCount + 1);
    const nic = c.getTopology().devices.find((d) => d.kind === 'nic')!;
    const conn = c.connectDevices(nic.id, leafId, { medium: 'eth' });
    expect(conn.ok).toBe(true);

    c.undo(); // undo link or device change
    c.undo();
    expect(c.getTopology().devices.length).toBe(baseCount);
    c.redo();
    expect(c.getTopology().devices.some((d) => d.id === leafId)).toBe(true);

    // Incompatible link guard: NVLink from NIC must be rejected cleanly
    const bad = c.connectDevices(nic.id, leafId, { medium: 'nvlink' });
    expect(bad.ok).toBe(false);

    c.saveTopologySlot('test-slot-1');
    c.loadPreset('hgx-h100-single');
    expect(c.getTopology().devices.some((d) => d.id === leafId)).toBe(false);
    c.loadTopologySlot('test-slot-1');
    expect(c.getTopology().devices.some((d) => d.id === leafId)).toBe(true);

    const exported = c.exportTopologyJson();
    const imp = c.importTopologyJson(exported);
    expect(imp.ok).toBe(true);
    const badImp = c.importTopologyJson('{ broken json ');
    expect(badImp.ok).toBe(false);
    c.dispose();
  });

  it('CLI commands and QUICK_COMMANDS all execute without throwing and perftest syntax matches real perftest', () => {
    const e = new SimEngine();
    const c = new GameController(makeMockScene() as never, e as never, makeAudio() as never);
    c.loadPreset('cluster-ib-clos', { nodeCount: 4, gpusPerNode: 4 });

    const basicCmds = ['help', 'nvidia-smi topo -m', 'nvidia-smi topo -p2p r', 'lspci -tv', 'ibstat', 'ibv_devinfo -v', 'show gid', 'show pfc', 'show ecn', 'show counters', 'nccl env', 'topo summary', 'definitely_unknown_cmd_xyz'];
    for (const cmd of basicCmds) {
      const out = e.runCli(cmd);
      expect(typeof out === 'string' && out.length > 0, cmd).toBe(true);
    }

    const gdrOut = e.runCli('ib_write_bw --use_cuda=0');
    expect(gdrOut).toContain('CUDA device 0');
    expect(gdrOut).not.toContain('强制关闭 GDR');
    c.stopAllTraffic();

    const hostOut = e.runCli('ib_write_bw');
    expect(hostOut).toContain('Host memory buffer');
    c.stopAllTraffic();

    e.runCli('set pfc off');
    expect(c.getTopology().policy.pfcEnabled).toBe(false);
    e.runCli('set pfc on');
    expect(c.getTopology().policy.pfcEnabled).toBe(true);

    for (const item of QUICK_COMMANDS) {
      expect(() => e.runCli(item.cmd), item.cmd).not.toThrow();
    }
    c.dispose();
  }, 60000);
});
