/**
 * boot.ts — mounts SceneManager + SimEngine + GameController onto <canvas id="game-canvas">.
 * Contract with src/pages/Home.tsx: startGame(canvas) returns IGameController; stopGame() fully tears down.
 */
import { GameLoop } from './engine';
import { AudioSystem } from './audio';
import { GameController } from './controller';
import { SceneManager } from './scene/SceneManager';
import { SimEngine } from './sim/engine';
import { createPreset } from './sim/topology';
import type { IGameController, ISceneManager, ISimEngine } from './contracts';
import type { Topology } from './model';

declare global {
  interface Window {
    __gameProbe?: () => { x: number; y: number; z: number };
    __GAME_READY__?: boolean;
    __FABRIC_LAB__?: { controller: GameController; engine: ISimEngine; scene: ISceneManager };
  }
}

let session: { controller: GameController; dispose: () => void } | null = null;

export function startGame(canvas: HTMLCanvasElement): IGameController {
  stopGame();

  let controller: GameController;
  const scene = new SceneManager(canvas, {
    onDeviceClick: (id) => controller?.handleDeviceClick(id),
    onLinkClick: (id) => controller?.handleLinkClick(id),
    onTokenClick: (id) => controller?.handleTokenClick(id),
    onGroundClick: (x, z) => controller?.handleGroundClick(x, z),
    onMoveDevice: (id, x, z) => controller?.moveDevice(id, x, z),
    onExplodePartClick: (key) => controller?.handleExplodePartClick(key),
    onFlowChannelClick: (flowId) => controller?.toggleSoloFlow(flowId),
    onHeroParticleClick: (flowId) => { controller?.inspectFlowPacket(flowId); },
  });

  const initial: Topology = createPreset('cluster-ib-clos', { nodeCount: 4, gpusPerNode: 4, networkSpeedGbps: 400, oversubscription: 2 });
  const EngineCtor = SimEngine as unknown as new (topology?: Topology) => ISimEngine;
  const engine = new EngineCtor(initial);
  const audio = new AudioSystem();
  controller = new GameController(scene, engine, audio);
  controller.setQuality(controller.getUiSnapshot().quality);

  const loop = new GameLoop({
    update: (dt) => controller.update(dt),
    render: () => {
      // Real wall-clock delta (clamped) drives camera damping and idle visual motion even when sim is paused.
      const now = performance.now();
      const prev = lastRenderAt;
      lastRenderAt = now;
      const dtReal = prev === 0 ? 1 / 60 : Math.min(0.25, Math.max(0.001, (now - prev) / 1000));
      controller.render(dtReal);
      window.__GAME_READY__ = true;
    },
  });
  let lastRenderAt = 0;

  const onResize = () => scene.resize();
  window.addEventListener('resize', onResize);
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => scene.resize()) : null;
  if (ro && canvas.parentElement) ro.observe(canvas.parentElement);

  window.__gameProbe = () => controller.getProbe();
  window.__FABRIC_LAB__ = { controller, engine, scene };
  loop.start();

  session = {
    controller,
    dispose: () => {
      loop.stop();
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
      controller.dispose();
      scene.dispose();
      audio.dispose();
      delete window.__gameProbe;
      delete window.__FABRIC_LAB__;
      window.__GAME_READY__ = false;
    },
  };
  return controller;
}

export function stopGame(): void {
  session?.dispose();
  session = null;
}
