#!/usr/bin/env node
/**
 * verify-channels.mjs — 玻璃数据通道 + 走完全程主粒子专项浏览器 E2E
 *
 * 覆盖：
 *  - 玻璃通道内主粒子尺寸约束、散点业务数据块隐藏、选中硬件本体自发光
 *  - 主粒子沿中心线从源走到目的（u: 0→1）、到达脉冲、暂停冻结、倍速联动
 *  - 跟随粒子镜头开关与镜头跟踪距离
 *  - 真实鼠标点击玻璃通道进入单流（含管道悬在交换机上方时不被下方交换机抢点击）
 *  - 多流并行共享链路平行车道净距、不钻交换机风扇/顶盖与机架顶框
 *
 * 截图输出到 gitignored 的 verification-shots/，不改动工作区其他文件。
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DIST = join(ROOT, 'dist');
const SHOT_DIR = join(ROOT, 'verification-shots');
mkdirSync(SHOT_DIR, { recursive: true });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  try {
    const file = resolve(DIST, '.' + (req.url === '/' ? '/index.html' : req.url.split('?')[0]));
    if (!file.startsWith(DIST + sep)) { res.writeHead(403).end(); return; }
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' }).end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const exes = [];
const pwCache = join(process.env.LOCALAPPDATA || '', 'ms-playwright');
if (existsSync(pwCache)) {
  for (const e of readdirSync(pwCache).sort().reverse()) {
    const p = join(pwCache, e, 'chrome-win64', 'chrome.exe');
    if (existsSync(p)) exes.push(p);
  }
}
let browser = null;
for (const exe of exes) {
  try { browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--disable-gpu-sandbox'] }); if (browser) break; } catch { /* try next */ }
}
if (!browser) browser = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu-sandbox'] });

let passed = 0, failed = 0;
const errors = [];
const check = (cond, label, extra = '') => {
  if (cond) { passed++; console.log('PASS ', label, extra); }
  else { failed++; console.log('FAIL ', label, extra); }
};

try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__GAME_READY__ === true, null, { timeout: 30000 });

  // 1. Local PCIe channel
  await page.getByRole('button', { name: /PCIe 双路迷宫/ }).click();
  await page.waitForTimeout(1500);
  await page.locator('.fl-left-panel').getByRole('button', { name: /^流量/ }).click();
  await page.locator('.fl-left-panel').getByRole('button', { name: /本机 P2P 测试/ }).click();
  await page.waitForTimeout(1500);

  await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    const sc = window.__FABRIC_LAB__.scene;
    const g0 = c.getTopology().devices.find((d) => d.kind === 'gpu' && d.label.includes('GPU0'));
    c.selectDevice(g0.id);
    const slot = sc.flowTrailPool.find((s) => s.mesh.visible);
    if (slot) slot.cycleT = slot.travelSec * 0.38;
    const p = slot.particlePos;
    sc.flightActive = false;
    sc.controls.target.set(p.x, p.y - 0.2, p.z);
    sc.camera.position.set(p.x + 6.5, p.y + 5.2, p.z + 7.5);
    sc.controls.update();
  });
  await page.waitForTimeout(600);
  const localInfo = await page.evaluate(() => {
    const sc = window.__FABRIC_LAB__.scene;
    const slot = sc.flowTrailPool.find((s) => s.mesh.visible);
    const ballR = slot.ball.scale.x;
    return {
      channels: sc.flowTrailPool.filter((s) => s.mesh.visible).length,
      chanRadius: slot.channelRadius,
      ballR,
      dataTokensHidden: sc.dataTokens.mesh.count,
      bodyGlow: sc.bodyGlowGroup.visible,
      particleInside: ballR < slot.channelRadius && ballR > slot.channelRadius * 0.3,
    };
  });
  check(localInfo.channels === 1 && localInfo.particleInside, 'Glass channel with hero particle sized inside channel radius', JSON.stringify(localInfo));
  check(localInfo.dataTokensHidden === 0, 'Scattered link data tokens replaced by channel hero particle');
  await page.screenshot({ path: join(SHOT_DIR, 'channel-local-p2p.png') });

  // 2. Cross-host solo channel journey
  await page.evaluate(() => {
    window.__FABRIC_LAB__.controller.loadPreset('cluster-ib-clos', { nodeCount: 4, gpusPerNode: 4 });
  });
  await page.waitForTimeout(1600);
  await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    const devs = c.getTopology().devices, hosts = c.getTopology().hosts;
    const g0 = devs.find((d) => d.kind === 'gpu' && d.hostId === hosts[0].id);
    const g1 = devs.find((d) => d.kind === 'gpu' && d.hostId === hosts[2].id);
    c.startP2p({ srcId: g0.id, dstId: g1.id, opcode: 'RDMA_WRITE', continuous: true, mb: 64 });
  });
  await page.waitForTimeout(1600);
  await page.locator('.fl-left-panel').getByRole('button', { name: /^流量/ }).click();
  await page.locator('.fl-left-panel .fl-flow-row button[aria-label^="单流聚焦"]').first().click();
  await page.waitForTimeout(2000);

  const uAt = () => page.evaluate(() => window.__FABRIC_LAB__.scene.flowTrailPool.find((s) => s.mesh.visible && s.particleGroup.visible)?.particleU ?? -1);
  await page.evaluate(() => { const s = window.__FABRIC_LAB__.scene.flowTrailPool.find((x) => x.mesh.visible); s.cycleT = s.travelSec * 0.25; });
  await page.waitForTimeout(150);
  const u0 = await uAt();
  await page.waitForTimeout(1000);
  const u1 = await uAt();
  check(u1 > u0, 'Hero particle travels forward along channel at 1x', `u0=${u0.toFixed(3)} -> u1=${u1.toFixed(3)}`);

  await page.evaluate(() => window.__FABRIC_LAB__.controller.setSimPaused(true));
  await page.waitForTimeout(250);
  const up0 = await uAt();
  await page.waitForTimeout(800);
  const up1 = await uAt();
  check(Math.abs(up1 - up0) < 0.004, 'Pausing simulation freezes particle mid-channel', `up0=${up0.toFixed(4)} up1=${up1.toFixed(4)}`);
  await page.evaluate(() => window.__FABRIC_LAB__.controller.setSimPaused(false));

  await page.evaluate(() => {
    const s = window.__FABRIC_LAB__.scene.flowTrailPool.find((x) => x.mesh.visible);
    s.cycleT = s.travelSec * 0.15;
    window.__FABRIC_LAB__.controller.setTimeScale(1);
  });
  await page.waitForTimeout(100);
  const a0 = await uAt();
  await page.waitForTimeout(900);
  const a1 = await uAt();
  await page.evaluate(() => {
    const s = window.__FABRIC_LAB__.scene.flowTrailPool.find((x) => x.mesh.visible);
    s.cycleT = s.travelSec * 0.15;
    window.__FABRIC_LAB__.controller.setTimeScale(4);
  });
  await page.waitForTimeout(100);
  const b0 = await uAt();
  await page.waitForTimeout(900);
  const b1 = await uAt();
  await page.evaluate(() => window.__FABRIC_LAB__.controller.setTimeScale(1));
  const d1x = a1 - a0, d4x = b1 - b0;
  check(d4x > d1x * 2.5 && d1x > 0.02, '4x timeScale makes particle travel ~4x faster', `1x du=${d1x.toFixed(3)} vs 4x du=${d4x.toFixed(3)}`);

  const onCenter = await page.evaluate(() => {
    const s = window.__FABRIC_LAB__.scene.flowTrailPool.find((x) => x.mesh.visible);
    const expected = s.curve.getPointAt(s.particleU);
    return s.particleGroup.position.distanceTo(expected);
  });
  check(onCenter < 0.01, 'Particle group position is exactly on channel centerline', `dist=${onCenter.toFixed(6)}`);

  // Arrival pulse at destination (u=1 with enlarged ball scale)
  const arrival = await page.evaluate(() => {
    const s = window.__FABRIC_LAB__.scene.flowTrailPool.find((x) => x.mesh.visible);
    const baseR = s.channelRadius * 0.56;
    s.cycleT = s.travelSec + 0.45; // middle of 0.9s holdSec arrival pulse
    return new Promise((resolvePromise) => requestAnimationFrame(() => requestAnimationFrame(() => {
      resolvePromise({ u: s.particleU, ratio: s.ball.scale.x / baseR });
    })));
  });
  check(arrival.u === 1 && arrival.ratio > 1.3, 'Particle reaches u=1 and performs arrival pulse at destination', JSON.stringify(arrival));

  // Mid-pass showcase framing: ball over mid-span cable between Leaf and Spine
  await page.evaluate(() => {
    const sc = window.__FABRIC_LAB__.scene;
    const s = sc.flowTrailPool.find((x) => x.mesh.visible);
    s.cycleT = s.travelSec * 0.43;
    const p = s.curve.getPointAt(0.43);
    sc.flightActive = false;
    sc.controls.target.copy(p);
    sc.camera.position.set(p.x + 16, p.y + 11, p.z + 19);
    sc.controls.update();
  });
  await page.waitForTimeout(120);
  await page.evaluate(() => {
    const sc = window.__FABRIC_LAB__.scene;
    const s = sc.flowTrailPool.find((x) => x.mesh.visible);
    s.cycleT = s.travelSec * 0.43;
  });
  await page.screenshot({ path: join(SHOT_DIR, 'channel-solo-pass.png') });

  // 3. Follow camera & channel clicking
  const cardBtn = page.locator('[data-testid="solo-flow-path-card"]').getByRole('button', { name: /跟随粒子镜头/ });
  await cardBtn.click();
  await page.waitForTimeout(2200);
  const followInfo = await page.evaluate(() => {
    const sc = window.__FABRIC_LAB__.scene;
    const s = sc.flowTrailPool.find((x) => x.mesh.visible);
    return {
      followOn: window.__FABRIC_LAB__.controller.getUiSnapshot().followSoloParticle,
      camDistToParticle: sc.camera.position.distanceTo(s.particlePos),
    };
  });
  check(followInfo.followOn === true && followInfo.camDistToParticle > 8 && followInfo.camDistToParticle < 32, 'Follow-particle camera tracks the moving particle closely', JSON.stringify(followInfo));
  await page.screenshot({ path: join(SHOT_DIR, 'channel-follow-cam.png') });
  await cardBtn.click();
  await page.waitForTimeout(200);
  check(!(await page.evaluate(() => window.__FABRIC_LAB__.controller.getUiSnapshot().followSoloParticle)), 'Follow toggle button turns camera follow off');

  await page.locator('.fl-solo-pill').click();
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.__FABRIC_LAB__.controller.focusOverview());
  await page.waitForTimeout(1800);
  await page.evaluate(() => { window.__FABRIC_LAB__.scene.flightActive = false; });
  const chanClickPt = await page.evaluate(() => {
    const sc = window.__FABRIC_LAB__.scene;
    const visibleSlots = sc.flowTrailPool.filter((s) => s.mesh.visible && s.curve);
    if (!visibleSlots.length) return null;
    // Park hero balls at far end (u=0.95) so pipe-body click points don't overlap hero-ball click target
    for (const s of visibleSlots) s.cycleT = s.travelSec * 0.95;
    for (const slot of visibleSlots) {
      for (const u of [0.35, 0.45, 0.55, 0.25]) {
        const p = slot.curve.getPointAt(u);
        const v = p.clone().project(sc.camera);
        const sx = (v.x * 0.5 + 0.5) * window.innerWidth, sy = (-v.y * 0.5 + 0.5) * window.innerHeight;
        if (sx < 440 || sx > 1260 || sy < 80 || sy > 780) continue;
        // Also ensure click point is far from hero ball on screen so it exercises pipe-body click (solo), not ball capture
        const bp = slot.particlePos.clone().project(sc.camera);
        const bsx = (bp.x * 0.5 + 0.5) * window.innerWidth, bsy = (-bp.y * 0.5 + 0.5) * window.innerHeight;
        if (Math.hypot(sx - bsx, sy - bsy) < 60) continue;
        sc.onNdcFromClient(sx, sy);
        sc.raycaster.setFromCamera(sc.pointerNdc, sc.camera);
        const hit = sc.raycaster.intersectObject(slot.mesh, false, [])[0];
        if (hit) {
          const devHits = sc.raycaster.intersectObjects(sc.devicePickMeshes, false, []);
          const devCloser = devHits.length && devHits[0].distance < hit.distance;
          if (!devCloser) return { sx, sy, expectedFlowId: slot.flowId };
        }
      }
    }
    return null;
  });
  check(Boolean(chanClickPt), 'Found unobstructed channel screen point for click test', JSON.stringify(chanClickPt));
  if (chanClickPt) {
    await page.mouse.click(chanClickPt.sx, chanClickPt.sy);
    await page.waitForTimeout(600);
    const soloAfterClick = await page.evaluate(() => window.__FABRIC_LAB__.controller.getUiSnapshot().soloFlowId);
    check(soloAfterClick === chanClickPt.expectedFlowId, 'Clicking glass channel in 3D enters solo focus on that flow', `expected=${chanClickPt.expectedFlowId} got=${soloAfterClick}`);
  }

  // Overhead-over-switch channel click: channel in front of switch proxy must win over device underneath
  await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    c.toggleSoloFlow(null);
    c.focusOverview();
  });
  await page.waitForTimeout(1800);
  await page.evaluate(() => { window.__FABRIC_LAB__.scene.flightActive = false; });
  const overSwitchPt = await page.evaluate(() => {
    const sc = window.__FABRIC_LAB__.scene;
    const visibleSlots = sc.flowTrailPool.filter((s) => s.mesh.visible && s.curve);
    for (const s of visibleSlots) s.cycleT = s.travelSec * 0.05; // keep balls away from mid-pipe click test
    for (const slot of visibleSlots) {
      for (let k = 35; k <= 85; k += 5) {
        const u = k / 100;
        const p = slot.curve.getPointAt(u);
        const v = p.clone().project(sc.camera);
        const sx = (v.x * 0.5 + 0.5) * window.innerWidth, sy = (-v.y * 0.5 + 0.5) * window.innerHeight;
        if (sx < 440 || sx > 1260 || sy < 80 || sy > 780) continue;
        sc.onNdcFromClient(sx, sy);
        sc.raycaster.setFromCamera(sc.pointerNdc, sc.camera);
        const hit = sc.raycaster.intersectObject(slot.mesh, false, [])[0];
        if (!hit) continue;
        const devHits = sc.raycaster.intersectObjects(sc.devicePickMeshes, false, []);
        // Require a device proxy hit BELOW the channel so this test genuinely exercises distance-based priority
        if (devHits.length && devHits[0].distance > hit.distance + 0.5) {
          return { sx, sy, expectedFlowId: slot.flowId, devBelowDist: devHits[0].distance, chanDist: hit.distance };
        }
      }
    }
    return null;
  });
  check(Boolean(overSwitchPt), 'Found channel point hovering directly above a device proxy', JSON.stringify(overSwitchPt));
  if (overSwitchPt) {
    await page.mouse.click(overSwitchPt.sx, overSwitchPt.sy);
    await page.waitForTimeout(600);
    const soloOverSw = await page.evaluate(() => window.__FABRIC_LAB__.controller.getUiSnapshot().soloFlowId);
    check(soloOverSw === overSwitchPt.expectedFlowId, 'Channel hovering above switch wins click over device proxy underneath', `expected=${overSwitchPt.expectedFlowId} got=${soloOverSw}`);
  }

  // 3C. Clicking directly on the glowing hero ball inside glass channel captures a real live packet & opens protocol panel
  await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    c.selectPacket(null);
    c.toggleSoloFlow(null);
  });
  await page.waitForTimeout(800);
  const ballClickPt = await page.evaluate(() => {
    const sc = window.__FABRIC_LAB__.scene;
    const s = sc.flowTrailPool.find((x) => x.mesh.visible && x.particleGroup.visible);
    if (!s) return null;
    s.cycleT = s.travelSec * 0.5;
    s.curve.getPointAt(0.5, s.particlePos);
    s.particleGroup.position.copy(s.particlePos);
    const v = s.particlePos.clone().project(sc.camera);
    const sx = (v.x * 0.5 + 0.5) * window.innerWidth, sy = (-v.y * 0.5 + 0.5) * window.innerHeight;
    sc.onNdcFromClient(sx, sy);
    sc.raycaster.setFromCamera(sc.pointerNdc, sc.camera);
    const distToRay = Math.sqrt(sc.raycaster.ray.distanceSqToPoint(s.particlePos));
    return { sx, sy, flowId: s.flowId, distToRay, radius: s.channelRadius, inBounds: sx > 320 && sx < 1260 && sy > 60 && sy < 780 };
  });
  if (ballClickPt && ballClickPt.inBounds) {
    await page.mouse.click(ballClickPt.sx, ballClickPt.sy);
    await page.waitForTimeout(600);
    const capInfo = await page.evaluate(() => ({
      packetId: window.__FABRIC_LAB__.controller.getUiSnapshot().selection.packetId,
      rightTabText: document.querySelector('.fl-right-panel .fl-panel-tab.is-active')?.textContent || '',
      hasLiveHeader: document.body.textContent.includes('正在解剖选中飞行包'),
    }));
    check(capInfo.packetId !== null && capInfo.rightTabText.includes('协议栈') && capInfo.hasLiveHeader,
      'Clicking glowing hero ball in 3D captures a live data packet and opens protocol header view',
      JSON.stringify(capInfo));
  } else {
    check(false, 'Hero ball screen point available for click-capture test', JSON.stringify(ballClickPt));
  }

  // 4. Multi-flow shared-link lane clearance & hardware clearance
  await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    c.toggleSoloFlow(null);
    const devs = c.getTopology().devices, hosts = c.getTopology().hosts;
    for (let i = 0; i < 3; i++) {
      const g0 = devs.find((d) => d.kind === 'gpu' && d.hostId === hosts[i].id);
      const g1 = devs.find((d) => d.kind === 'gpu' && d.hostId === hosts[i + 1].id);
      c.startP2p({ srcId: g0.id, dstId: g1.id, opcode: 'RDMA_WRITE', continuous: true, mb: 64 });
    }
  });
  await page.waitForTimeout(1800);
  const clearance = await page.evaluate(() => {
    const sc = window.__FABRIC_LAB__.scene;
    const devs = window.__FABRIC_LAB__.controller.getTopology().devices;
    const extSw = devs.filter((d) => d.hostId === null && (d.kind === 'ibLeaf' || d.kind === 'ethLeaf' || d.kind === 'ibSpine' || d.kind === 'ethSpine'));
    const vis = sc.flowTrailPool.filter((s) => s.mesh.visible && s.curve);
    let minFanClearance = Infinity;
    let minSharedLinkClearance = Infinity;
    let sharedLinkCount = 0;
    for (const s of vis) {
      for (let i = 0; i <= 200; i++) {
        const p = s.curve.getPointAt(i / 200);
        const bottomY = p.y - s.channelRadius;
        for (const sw of extSw) {
          if (Math.abs(p.x - sw.pos.x) < 3.2 && Math.abs(p.z - sw.pos.z) < 2.1) {
            minFanClearance = Math.min(minFanClearance, bottomY - (sw.pos.y + 0.98));
          }
        }
        for (const h of window.__FABRIC_LAB__.controller.getTopology().hosts) {
          const lz = p.z - h.pos.z;
          if (lz > -9.5 && lz < -8.3 && Math.abs(p.x - h.pos.x) < 6.4) {
            minFanClearance = Math.min(minFanClearance, bottomY - 2.48);
          }
        }
      }
    }
    for (let a = 0; a < vis.length; a++) {
      for (let b = a + 1; b < vis.length; b++) {
        const segA = vis[a].segMap, segB = vis[b].segMap;
        for (const [lid, sa] of segA.entries()) {
          const sb = segB.get(lid);
          if (!sb) continue;
          sharedLinkCount++;
          let minD = Infinity;
          for (let i = 0; i <= 30; i++) {
            const ua = sa.u0 + (sa.u1 - sa.u0) * (i / 30);
            const pa = vis[a].curve.getPointAt(ua);
            for (let j = 0; j <= 30; j++) {
              const ub = sb.u0 + (sb.u1 - sb.u0) * (j / 30);
              const pb = vis[b].curve.getPointAt(ub);
              const d = pa.distanceTo(pb);
              if (d < minD) minD = d;
            }
          }
          minSharedLinkClearance = Math.min(minSharedLinkClearance, minD - vis[a].channelRadius - vis[b].channelRadius);
        }
      }
    }
    return { visibleChannels: vis.length, sharedLinkCount, minFanClearance, minSharedLinkClearance };
  });
  check(clearance.minFanClearance > 0.1, 'Elevated glass channels never enter switch fans/lids or chassis top rails', JSON.stringify(clearance));
  check(clearance.visibleChannels >= 2 && clearance.sharedLinkCount > 0 && clearance.minSharedLinkClearance > 0.25,
    'Channels sharing a link run as separated parallel lanes (no overlap on shared links)',
    JSON.stringify(clearance));

  await page.evaluate(() => {
    const sc = window.__FABRIC_LAB__.scene;
    sc.flowTrailPool.filter((s) => s.mesh.visible).forEach((s, i) => { s.cycleT = s.travelSec * (0.2 + i * 0.2); });
    window.__FABRIC_LAB__.controller.focusOverview();
  });
  await page.waitForTimeout(1600);
  await page.mouse.move(120, 480); // park cursor over HUD panel so no 3D hover tooltip pollutes screenshot
  await page.evaluate(() => {
    const sc = window.__FABRIC_LAB__.scene;
    sc.clearHover?.();
    sc.flowTrailPool.filter((s) => s.mesh.visible).forEach((s, i) => { s.cycleT = s.travelSec * (0.2 + i * 0.2); });
  });
  await page.waitForTimeout(120);
  await page.screenshot({ path: join(SHOT_DIR, 'channel-multiflow.png') });

  // 5A. Deterministic PFC pace test on RoCE glass channel (direct updateFlowTrails stepping with synthetic linkMetrics)
  await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    c.stopAllTraffic();
    c.loadPreset('cluster-roce-clos', { nodeCount: 4, gpusPerNode: 4 });
    c.updatePolicy({ pfcEnabled: true });
  });
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    const devs = c.getTopology().devices, hosts = c.getTopology().hosts;
    const g0 = devs.find((d) => d.kind === 'gpu' && d.hostId === hosts[0].id);
    const g1 = devs.find((d) => d.kind === 'gpu' && d.hostId === hosts[2].id);
    const r = c.startP2p({ srcId: g0.id, dstId: g1.id, opcode: 'RDMA_WRITE', continuous: true, mb: 64 });
    c.toggleSoloFlow(r.flowId);
  });
  await page.waitForTimeout(1800);

  const detPace = await page.evaluate(() => {
    const { controller: c, scene: sc, engine: e } = window.__FABRIC_LAB__;
    const s = sc.flowTrailPool.find((x) => x.mesh.visible && x.curve);
    const simState = e.getRenderState();
    const prio = c.getTopology().policy.pfcPriority ?? 3;
    const segIdx = s.segs.findIndex((sg) => {
      const lr = sc.linkRtMap.get(sg.linkId);
      return lr && lr.link.medium === 'eth';
    });
    const seg = s.segs[segIdx];
    const uMid = (seg.u0 + seg.u1) * 0.5;
    const ui = { ...sc.lastUi, particleFlowScale: 1, soloFlowId: s.flowId, followSoloParticle: false };

    s.cycleT = s.travelSec * uMid;
    s.speedFactor = 1;
    s.alertAmt = 0;
    for (let k = 0; k < 30; k++) sc.updateFlowTrails(1 / 60, simState, ui);
    const uFree = s.particleU;

    const lm = simState.linkMetrics[seg.linkId];
    const pausedLm = {
      ...lm,
      abPaused: seg.ab ? true : lm.abPaused,
      baPaused: seg.ab ? lm.baPaused : true,
      pausedPrioritiesAb: seg.ab ? [prio] : lm.pausedPrioritiesAb,
      pausedPrioritiesBa: seg.ab ? lm.pausedPrioritiesBa : [prio],
    };
    const blockedSim = { ...simState, linkMetrics: { ...simState.linkMetrics, [seg.linkId]: pausedLm } };
    for (let k = 0; k < 30; k++) sc.updateFlowTrails(1 / 60, blockedSim, ui);
    const uHoldStart = s.particleU;
    const alertDuringBrake = s.alertAmt;
    for (let k = 0; k < 60; k++) sc.updateFlowTrails(1 / 60, blockedSim, ui);
    const uHoldEnd = s.particleU;
    const teleDuringHold = sc.getHeroParticleTelemetry();
    const alertUniformHold = s.mat.uniforms.uAlertAmt.value;
    const speedFactorHold = s.speedFactor;

    for (let k = 0; k < 120; k++) sc.updateFlowTrails(1 / 60, simState, ui);
    const uResumed = s.particleU;
    const alertAfterResume = s.alertAmt;

    return { segIdx, uFree, uHoldStart, uHoldEnd, uResumed, speedFactorHold, alertUniformHold, teleBlock: teleDuringHold?.blockKind, teleHop: teleDuringHold?.hopIndex, alertDuringBrake, alertAfterResume };
  });
  console.log('DET PFC PACE:', JSON.stringify(detPace));
  check(detPace.uFree > (detPace.uMid ?? 0) && detPace.uHoldEnd === detPace.uHoldStart && detPace.speedFactorHold === 0,
    'PFC PAUSE brakes hero particle to exact full stop (uHoldEnd === uHoldStart)',
    JSON.stringify(detPace));
  check(detPace.teleBlock === 'pfc' && detPace.teleHop === detPace.segIdx && detPace.alertUniformHold > 0.4,
    'Blocked hero particle lights glass warning band and reports hop in telemetry', JSON.stringify(detPace));
  check(detPace.uResumed > detPace.uHoldEnd + 0.005 && detPace.alertAfterResume < 0.05,
    'Clearing PFC resumes hero particle from frozen spot and fades warning band', JSON.stringify(detPace));

  // 5B. REAL engine PFC PAUSE end-to-end: incast + small XOFF threshold -> real PAUSE in linkMetrics -> ball stops on that hop
  await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    c.toggleSoloFlow(null);
    c.stopAllTraffic();
    // Pure PFC storm (disable CC/ECN briefly so DCQCN doesn't absorb queue before XOFF) and tiny XOFF threshold
    c.updatePolicy({ pfcEnabled: true, ecnEnabled: false, ccEnabled: false, xoffMb: 0.05, xonMb: 0.02, incast: true, backgroundLoad: 0.4 });
    const devs = c.getTopology().devices, hosts = c.getTopology().hosts;
    const gpus = hosts.map((h) => devs.find((d) => d.kind === 'gpu' && d.hostId === h.id));
    for (let i = 0; i < gpus.length; i++) {
      const dst = gpus[(i + 1) % gpus.length];
      c.startP2p({ srcId: gpus[i].id, dstId: dst.id, opcode: 'RDMA_WRITE', continuous: true, mb: 128 });
    }
  });

  const foundRealPause = await page.waitForFunction(() => {
    const { scene: sc, engine: e } = window.__FABRIC_LAB__;
    const sim = e.getRenderState();
    const fvs = sim.flowVisuals.filter((f) => f.kind === 'p2p' || f.kind === 'verbs');
    const prio = window.__FABRIC_LAB__.controller.getTopology().policy.pfcPriority ?? 3;
    for (const fv of fvs) {
      for (const lid of fv.pathLinkIds) {
        const lm = sim.linkMetrics[lid];
        if (!lm) continue;
        // Check traversal direction on this link
        let prev = fv.srcId;
        let ab = true;
        for (const plid of fv.pathLinkIds) {
          if (plid === lid) {
            // find link endpoints via scene linkRtMap
            const lr = sc.linkRtMap.get(plid);
            ab = lr ? lr.link.a === prev : true;
            break;
          }
          const lr = sc.linkRtMap.get(plid);
          if (lr) prev = lr.link.a === prev ? lr.link.b : lr.link.a;
        }
        const pausedHere = ab
          ? (lm.pausedPrioritiesAb?.length ? lm.pausedPrioritiesAb.includes(prio) : lm.abPaused)
          : (lm.pausedPrioritiesBa?.length ? lm.pausedPrioritiesBa.includes(prio) : lm.baPaused);
        if (pausedHere && sc.linkRtMap.get(lid)?.link.medium === 'eth') {
          return { flowId: fv.id, linkId: lid };
        }
      }
    }
    return false;
  }, null, { timeout: 20000 }).then((h) => h.jsonValue()).catch(() => null);
  console.log('REAL PFC PAUSED LINK FOUND:', JSON.stringify(foundRealPause));
  check(Boolean(foundRealPause), 'Real engine produced PFC PAUSE on a link along an active P2P flow route', JSON.stringify(foundRealPause));

  if (foundRealPause) {
    // Solo that flow and place ball on the currently-paused segment, driven purely by real sim loop & real linkMetrics
    await page.evaluate(({ flowId, linkId }) => {
      const c = window.__FABRIC_LAB__.controller;
      c.toggleSoloFlow(flowId);
      const sc = window.__FABRIC_LAB__.scene;
      const s = sc.flowTrailPool.find((x) => x.mesh.visible && x.flowId === flowId);
      if (s) {
        const idx = s.segs.findIndex((sg) => sg.linkId === linkId);
        if (idx >= 0) s.cycleT = s.travelSec * ((s.segs[idx].u0 + s.segs[idx].u1) * 0.5);
      }
    }, foundRealPause);
    await page.waitForTimeout(600); // braking time

    // If pause cleared early due to CC/XON, sample whenever ball is on a currently paused segment instead (poll over 5s)
    const realFreeze = await page.evaluate(async ({ linkId }) => {
      const { controller: c, scene: sc, engine: e } = window.__FABRIC_LAB__;
      const s = sc.flowTrailPool.find((x) => x.mesh.visible && x.curve);
      const prio = c.getTopology().policy.pfcPriority ?? 3;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let attempt = 0; attempt < 25; attempt++) {
        const segIdx = s.segs.findIndex((sg) => {
          const lm = e.getRenderState().linkMetrics[sg.linkId];
          if (!lm || !lm.pausedPrioritiesAb) return false;
          return sg.ab ? lm.pausedPrioritiesAb.includes(prio) : lm.pausedPrioritiesBa.includes(prio);
        });
        if (segIdx >= 0) {
          s.cycleT = s.travelSec * ((s.segs[segIdx].u0 + s.segs[segIdx].u1) * 0.5);
          await sleep(700); // let brake settle while real loop renders
          // Check still paused & frozen over next 450ms
          const uA = s.particleU;
          await sleep(450);
          const uB = s.particleU;
          const tele = sc.getHeroParticleTelemetry();
          if (Math.abs(uB - uA) < 1e-9 && tele?.blockKind === 'pfc' && tele?.speedFactor === 0) {
            return { ok: true, uA, uB, linkId: s.segs[segIdx].linkId, speedFactor: tele.speedFactor, blockKind: tele.blockKind, alertAmt: s.alertAmt };
          }
        }
        await sleep(200);
      }
      return { ok: false };
    }, foundRealPause);

    console.log('REAL ENGINE PFC FREEZE:', JSON.stringify(realFreeze));
    check(realFreeze.ok === true, 'Real engine PFC PAUSE freezes hero particle inside glass channel (uB === uA, speedFactor=0)', JSON.stringify(realFreeze));

    // Frame camera nicely on the blocked ball and let snapshot (0.2s cadence) + React render the status card
    await page.evaluate(() => {
      const sc = window.__FABRIC_LAB__.scene;
      const s = sc.flowTrailPool.find((x) => x.mesh.visible && x.particleGroup.visible);
      if (s) {
        const p = s.particlePos;
        sc.flightActive = false;
        sc.controls.target.set(p.x, p.y - 0.4, p.z);
        sc.camera.position.set(p.x + 10, p.y + 8, p.z + 13);
        sc.controls.update();
      }
    });
    await page.waitForTimeout(400);
    const cardText = await page.locator('[data-testid="hero-particle-status"]').textContent().catch(() => '');
    const hereBadges = await page.getByText('● 小球在此').count();
    console.log('HERO STATUS CARD:', cardText, 'hereBadges=', hereBadges);
    check(Boolean(cardText && cardText.includes('PFC PAUSE')) && hereBadges >= 1,
      'Solo flow card shows live PFC pause status and highlights current hop as 小球在此',
      `card="${cardText}" badges=${hereBadges}`);
    await page.screenshot({ path: join(SHOT_DIR, 'channel-pfc-blocked.png') });
  }

  check(errors.length === 0, 'Zero console/page errors during channel E2E', JSON.stringify(errors.slice(0, 5)));
} finally {
  await browser.close();
  server.close();
}
console.log(`CHANNEL E2E SUMMARY: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
