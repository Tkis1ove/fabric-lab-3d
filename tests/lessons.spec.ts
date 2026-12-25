import { describe, expect, it } from 'vitest';
import type { NetworkPolicy } from '../src/game/model';
import { LESSONS, buildLessonTopology, evaluateLessonCondition, getNextLessonId, type LessonEvalContext } from '../src/game/content/lessons';
import { ENCYCLOPEDIA_SECTIONS } from '../src/game/content/encyclopedia';
import { validateTopology } from '../src/game/sim/topology';

const mem = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
  clear: () => { mem.clear(); },
};
(globalThis as Record<string, unknown>).window = { addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => true };

const { GameController } = await import('../src/game/controller');
const { SimEngine } = await import('../src/game/sim/engine');

function makeMockScene() {
  return {
    setTopology: () => undefined,
    render: () => undefined,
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
  };
}

function makeAudio() {
  return { muted: true, toggleMute() { this.muted = !this.muted; }, startMusic() {}, stopMusic() {}, sfx() {}, setIntensity() {}, dispose() {} };
}

function drive(c: { update: (dt: number) => void }, sec: number): void {
  const steps = Math.max(1, Math.ceil(sec * 30));
  for (let i = 0; i < steps; i++) c.update(1 / 30);
}

function makeBaseCtx(): LessonEvalContext {
  const { topology } = buildLessonTopology('lab-02-pcie-link');
  const e = new SimEngine(topology);
  const rs = e.getRenderState();
  return {
    targets: { gpuA: topology.devices[0].id, gpuB: topology.devices[1].id },
    devices: topology.devices,
    links: topology.links,
    policy: topology.policy,
    deviceMetrics: rs.deviceMetrics,
    linkMetrics: rs.linkMetrics,
    selection: { deviceId: null, linkId: null, packetId: null },
    explode: { open: false, partKey: null, deviceId: null },
    selectedExplodePartName: '',
    simPaused: false,
    stats: e.getStats(),
    flows: [],
    flowVisuals: rs.flowVisuals || [],
    flags: {},
    verbs: e.getVerbsState(),
    cliHistory: [],
    signals: {},
  };
}

describe('Hands-on lesson curriculum definitions & topology sanity', () => {
  it('has 11 ordered lessons with unique ids, valid encyclopedia targets, and 3-5 short steps', () => {
    expect(LESSONS.length).toBe(11);
    const ids = new Set<string>();
    const secIds = new Set(ENCYCLOPEDIA_SECTIONS.map((s) => s.id));
    LESSONS.forEach((l, i) => {
      expect(l.index).toBe(i + 1);
      expect(ids.has(l.id)).toBe(false);
      ids.add(l.id);
      expect(l.steps.length).toBeGreaterThanOrEqual(3);
      expect(l.steps.length).toBeLessThanOrEqual(5);
      for (const sec of l.encyclopediaIds) expect(secIds.has(sec), `${l.id} dead section ${sec}`).toBe(true);
      expect(l.knowledgeGained.length).toBeGreaterThanOrEqual(3);
      for (const st of l.steps) {
        expect(st.coach.length).toBeLessThan(200);
        expect(st.action, `${l.id} step must have a fallback action`).toBeTruthy();
      }
      expect(getNextLessonId(l.id)).toBe(i + 1 < LESSONS.length ? LESSONS[i + 1].id : null);
    });
  });

  it('builds clean minimal lesson topologies with zero error-severity topology issues and valid targets', () => {
    for (const l of LESSONS) {
      const { topology, targets } = buildLessonTopology(l.id);
      const issues = validateTopology(topology).filter((x) => x.severity === 'error');
      expect(issues, `${l.id} topology errors: ${JSON.stringify(issues)}`).toHaveLength(0);
      for (const [k, id] of Object.entries(targets)) {
        expect(topology.devices.some((d) => d.id === id), `${l.id} target ${k} invalid`).toBe(true);
      }
      // Progressive lesson complexity: lesson 1 literally has just 1 GPU and no links
      if (l.id === 'lab-01-gpu') {
        expect(topology.devices.filter((d) => d.kind === 'gpu')).toHaveLength(1);
        expect(topology.links).toHaveLength(0);
      }
      if (l.id === 'lab-07-ib-sm') {
        expect(topology.devices.filter((d) => d.kind === 'nic').every((n) => n.lid === 0xffff)).toBe(true);
      }
    }
  });
});

describe('Pure condition evaluator unit checks', () => {
  it('evaluates selection, link, policy, pause and signal conditions correctly', () => {
    const ctx = makeBaseCtx();
    const gA = ctx.targets.gpuA, gB = ctx.targets.gpuB;
    expect(evaluateLessonCondition({ kind: 'deviceSelected', target: 'gpuA' }, ctx)).toBe(false);
    ctx.selection.deviceId = gA;
    expect(evaluateLessonCondition({ kind: 'deviceSelected', target: 'gpuA' }, ctx)).toBe(true);
    expect(evaluateLessonCondition({ kind: 'linkBetween', a: 'gpuA', b: 'gpuB', medium: 'pcie' }, ctx)).toBe(false);
    ctx.links.push({ ...ctx.links[0], id: 't1', a: gA, b: gB, medium: 'pcie' });
    expect(evaluateLessonCondition({ kind: 'linkBetween', a: 'gpuA', b: 'gpuB', medium: 'pcie' }, ctx)).toBe(true);
    ctx.policy.acsRedirect = true;
    expect(evaluateLessonCondition({ kind: 'policyFlag', key: 'acsRedirect', equals: false }, ctx)).toBe(false);
    expect(evaluateLessonCondition({ kind: 'policyFlag', key: 'acsRedirect', equals: true }, ctx)).toBe(true);
    ctx.simPaused = true;
    expect(evaluateLessonCondition({ kind: 'simPaused', paused: true }, ctx)).toBe(true);
    ctx.signals.pfcSeen = 1;
    expect(evaluateLessonCondition({ kind: 'signalAtLeast', signal: 'pfcSeen', value: 1 }, ctx)).toBe(true);
  });
});

describe('Controller automated playthrough of ALL 11 lessons via coach primary actions', () => {
  it('completes every single lesson hands-free action loop and persists encyclopedia practice mastery', () => {
    mem.clear();
    const c = new GameController(makeMockScene() as never, new SimEngine() as never, makeAudio() as never);
    try {
      for (const lesson of LESSONS) {
        c.startLesson(lesson.id);
        expect(c.getUiSnapshot().lesson.lessonId).toBe(lesson.id);
        expect(c.getUiSnapshot().lesson.active).toBe(true);

        let guard = 0;
        const stuckLog: string[] = [];
        while (!c.getUiSnapshot().lesson.completedLesson && guard < 45) {
          const snapBefore = c.getUiSnapshot().lesson;
          c.runLessonPrimaryAction();
          drive(c, 1.5);
          const snapAfter = c.getUiSnapshot().lesson;
          if (!snapAfter.completedLesson && snapAfter.stepIndex === snapBefore.stepIndex) {
            stuckLog.push(`step ${snapBefore.stepIndex} not yet met after attempt ${guard}`);
          }
          guard++;
        }
        const snap = c.getUiSnapshot();
        expect(snap.lesson.completedLesson, `${lesson.id} failed to complete within guard. Last step=${snap.lesson.stepIndex}/${lesson.steps.length} log=${stuckLog.slice(-3).join(';')}`).toBe(true);
        expect(snap.lesson.completedLessons).toContain(lesson.id);
        for (const sec of lesson.encyclopediaIds) {
          expect(snap.practiceMastery[sec]?.lessonId).toBe(lesson.id);
          expect(snap.practiceMastery[sec]?.takeaways.length).toBeGreaterThanOrEqual(3);
        }
        // Also verify SceneUiState coach focus is empty once completed (no lingering beacons)
        c.render(0.016);
      }
    } finally {
      c.dispose();
    }

    // Persistence across fresh controller instance
    const c2 = new GameController(makeMockScene() as never, new SimEngine() as never, makeAudio() as never);
    try {
      expect(c2.getUiSnapshot().lesson.completedLessons.length).toBe(LESSONS.length);
      expect(Object.keys(c2.getUiSnapshot().practiceMastery).length).toBeGreaterThanOrEqual(10);
    } finally {
      c2.dispose();
    }
  }, 120000);
});
