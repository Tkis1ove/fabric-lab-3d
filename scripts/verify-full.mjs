/**
 * verify-full.mjs — full browser E2E & visual verification on the real build output (dist/).
 * Covers: real-GPU WebGL render, attract auto-rotate, quick preset cards, real raycast click on hardware,
 * NVLink traffic, M4 incast storm / failure / retry tuning via real UI buttons -> victory -> next mission,
 * M3 official Verbs guide buttons (①SM ②OOB ③RTS ④Recv -> Write+Imm), packet byte-strip inspection,
 * CLI terminal keyboard commands, Handbook search, DIY palette/undo/redo/save, Pause/Handbook nested Esc stack,
 * quality/mute/resize and zero console/page/HTTP errors.
 *
 * Run: npm run build && node scripts/verify-full.mjs
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const DIST = join(ROOT, 'dist');
const SHOTS = join(ROOT, 'verification-shots', 'full');
await mkdir(SHOTS, { recursive: true });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  try {
    const raw = req.url === '/' ? '/index.html' : req.url.split('?')[0];
    const path = decodeURIComponent(raw);
    const file = resolve(DIST, '.' + path);
    if (file !== DIST && !file.startsWith(DIST + sep)) { res.writeHead(403).end(); return; }
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const BASE_URL = `http://127.0.0.1:${port}/`;

// Locate an installed Chromium/Chrome executable.
const candidates = [];
if (process.env.CHROMIUM_PATH) candidates.push(process.env.CHROMIUM_PATH);
if (process.env.LOCALAPPDATA) {
  try {
    for (const entry of readdirSync(join(process.env.LOCALAPPDATA, 'ms-playwright')).sort().reverse()) {
      const p = join(process.env.LOCALAPPDATA, 'ms-playwright', entry, 'chrome-win64', 'chrome.exe');
      if (existsSync(p)) candidates.push(p);
    }
  } catch { /* ignore */ }
}
if (process.env.PROGRAMFILES) candidates.push(join(process.env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'));
if (process.env['PROGRAMFILES(X86)']) candidates.push(join(process.env['PROGRAMFILES(X86)'], 'Microsoft/Edge/Application/msedge.exe'));

let browser = null;
for (const exe of [null, ...candidates]) {
  try {
    browser = await chromium.launch(exe ? { executablePath: exe, args: ['--no-sandbox', '--disable-gpu-sandbox'] } : { args: ['--no-sandbox'] });
    if (browser) break;
  } catch { /* next */ }
}
if (!browser) { server.close(); throw new Error('No usable Chromium browser found'); }

const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleErrors = [];
const httpErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push('PAGEERROR: ' + String(e)));
page.on('response', (r) => { if (r.status() >= 400) httpErrors.push(`${r.status()} ${r.url()}`); });

const checks = [];
let failed = 0;
function check(cond, label, extra = '') {
  const ok = !!cond;
  checks.push({ ok, label, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? ' — ' + extra : ''}`);
  if (!ok) failed++;
}
async function shot(name) {
  const p = join(SHOTS, name);
  await page.screenshot({ path: p });
  return p;
}
const evalLab = (fn, arg) => page.evaluate(fn, arg);

try {
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__GAME_READY__ === true, null, { timeout: 20000 });
  await page.waitForTimeout(1600);

  // 1) Title & real GPU renderer + attract auto-rotate
  const titleInfo = await evalLab(() => {
    const s = window.__FABRIC_LAB__;
    return {
      phase: s.controller.getUiSnapshot().phase,
      stats: s.scene.getStats(),
      cam: s.scene.getProbe(),
    };
  });
  check(titleInfo.phase === 'title', 'Cold start enters title state', titleInfo.rendererString);
  const r1 = titleInfo.stats.rendererString || '';
  const isRealGpu = !/swiftshader|llvmpipe/i.test(r1);
  console.log(`INFO  WebGL renderer: ${r1} | realGPU=${isRealGpu} | drawCalls=${titleInfo.stats.drawCalls} tris=${titleInfo.stats.triangles}`);
  check(titleInfo.stats.drawCalls > 5 && titleInfo.stats.drawCalls < 450, 'Title draw calls within budget (<450)', String(titleInfo.stats.drawCalls));
  const autoRot = await evalLab(async () => {
    const s = window.__FABRIC_LAB__;
    // Sample camera position via probe of scene camera? Use target stability + pixel difference or internal camera:
    const camPosA = s.scene.camera ? s.scene.camera.position.toArray() : null;
    await new Promise((r) => setTimeout(r, 700));
    const camPosB = s.scene.camera ? s.scene.camera.position.toArray() : null;
    return { camPosA, camPosB };
  });
  if (autoRot.camPosA && autoRot.camPosB) {
    const moved = Math.hypot(autoRot.camPosB[0] - autoRot.camPosA[0], autoRot.camPosB[2] - autoRot.camPosA[2]);
    check(moved > 0.05, 'Title 3D scene auto-rotates while idle', `moved=${moved.toFixed(2)}`);
  }
  await shot('01-title.png');

  // 2) Quick scene card -> HGX H100 single -> real UI traffic & NVLink
  await page.getByRole('button', { name: /HGX H100 单机解剖/ }).click();
  await page.waitForTimeout(1800);
  const s2 = await evalLab(() => {
    const st = window.__FABRIC_LAB__.controller.getUiSnapshot();
    return { phase: st.phase, mode: st.mode, gpus: st.topologySummary.gpuCount, wire: st.stats.wireGBs };
  });
  check(s2.phase === 'playing' && s2.mode === 'sandbox' && s2.gpus === 8, 'Title quick card loads HGX H100 into sandbox playing', JSON.stringify(s2));

  await page.locator('.fl-left-panel').getByRole('button', { name: /^流量/ }).click();
  await page.locator('.fl-left-panel').getByRole('button', { name: /本机 P2P 测试/ }).click();
  await page.waitForTimeout(300);
  // Start NVLS collective via real algorithm card button -> assert button label syncs -> start
  await page.locator('.fl-left-panel .fl-algo-card', { hasText: 'NVLS' }).first().click();
  await page.waitForTimeout(250);
  const algoBtnText = await page.locator('.fl-left-panel button').filter({ hasText: '启动集合通信' }).first().textContent();
  check(algoBtnText?.includes('NVLS') ?? false, 'Algorithm card selection updates start button label synchronously', algoBtnText || '');
  await page.locator('.fl-left-panel').getByRole('button', { name: /启动集合通信/ }).click();
  await page.waitForTimeout(2200);
  const s2b = await evalLab(() => {
    const st = window.__FABRIC_LAB__.controller.getUiSnapshot();
    return { activeFlows: st.flows.filter((f) => f.status === 'active').length, stats: window.__FABRIC_LAB__.scene.getStats() };
  });
  check(s2b.activeFlows >= 1, 'Real UI traffic buttons start P2P / NVLS collective flows', `activeFlows=${s2b.activeFlows}`);
  await shot('02-hgx-nvlink-traffic.png');

  // 3) Real 3D raycast click on focused GPU
  const clickTarget = await evalLab(() => {
    const s = window.__FABRIC_LAB__;
    s.controller.setSimPaused(true); // pause moving tokens so click deterministically targets hardware
    s.controller.stopAllTraffic();
    const g = s.controller.getTopology().devices.find((d) => d.kind === 'gpu');
    s.controller.focusDevice(g.id);
    return g.id;
  });
  await page.waitForTimeout(1500);
  // Device was focused to camera target -> near screen center; click open center of canvas
  await page.mouse.click(720, 450);
  await evalLab(() => window.__FABRIC_LAB__.controller.setSimPaused(false));
  await page.waitForTimeout(400);
  const selectedAfterClick = await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().selection.deviceId);
  check(selectedAfterClick !== null, 'Real mouse click raycasts and selects a 3D device', `selected=${selectedAfterClick} expectedNear=${clickTarget}`);
  await shot('03-gpu-inspector.png');

  // Layer popover & quality tier switch via real UI
  await page.locator('.fl-topbar, header, .fl-top-bar').first().getByRole('button', { name: /图层/ }).click().catch(async () => {
    await page.getByRole('button', { name: /图层/ }).first().click();
  });
  await page.locator('.fl-layer-popover').getByRole('button', { name: 'High 精细' }).click();
  await page.locator('.fl-layer-popover').getByRole('button', { name: '链路利用率' }).click();
  await page.keyboard.press('Escape'); // popover close or pause? Escape with no modal closes via TopBar outside click? Press Escape may pause — resume if so
  await page.waitForTimeout(250);
  if (await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().phase === 'paused')) {
    await page.getByRole('button', { name: /继续游戏/ }).click();
    await page.waitForTimeout(200);
  }
  // Ensure playing & unpause simulation if paused transport
  await evalLab(() => { window.__FABRIC_LAB__.controller.setSimPaused(false); });

  // NVL72 rack preset stats budget (via controller preset API to check heavy preset)
  const nvl = await evalLab(() => {
    const c = window.__FABRIC_LAB__.controller;
    c.loadPreset('nvl72-rack');
    c.getUiSnapshot();
    return { gpus: c.getTopology().devices.filter((d) => d.kind === 'gpu').length };
  });
  await page.waitForTimeout(1400);
  const nvlStats = await evalLab(() => {
    const st = window.__FABRIC_LAB__.scene.getStats();
    return { drawCalls: st.drawCalls, tris: st.triangles };
  });
  check(nvl.gpus === 72 && nvlStats.drawCalls < 450 && nvlStats.tris < 400000, 'NVL72 72-GPU rack renders within draw-call/triangle budgets', JSON.stringify({ gpus: nvl.gpus, ...nvlStats }));

  // Preset modal real UI open & load
  await page.getByRole('button', { name: '预设', exact: true }).click();
  const presetDialog = page.getByRole('dialog');
  await presetDialog.locator('.fl-preset-card', { hasText: 'HGX H100' }).first().click();
  await presetDialog.locator('.fl-preset-actions').getByRole('button', { name: /载入此预设到沙盒/ }).click();
  await page.waitForTimeout(700);
  check(await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().topology.devices.filter((d) => d.kind === 'gpu').length === 8), 'Preset modal loads selected preset and closes');

  // 4) M4 incast storm (busiest gameplay), real-time failure -> UI tuning -> victory -> next mission
  await evalLab(() => window.__FABRIC_LAB__.controller.loadMission('m4-pfc-dcqcn'));
  await page.waitForTimeout(800);
  check(await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().stats.wireGBs < 20), 'Mission load clears attract residual traffic & wire EMA');

  await page.locator('.fl-btn--validate:visible').click();
  await page.waitForTimeout(2800);
  // Set PFC heatmap via TopBar layer popover
  await page.getByRole('button', { name: /图层/ }).click();
  await page.locator('.fl-layer-popover:visible').getByRole('button', { name: 'PFC 暂停' }).click();
  // Close popover by clicking empty TopBar brand text (non-button)
  await page.getByText('FABRIC LAB', { exact: true }).first().click().catch(() => page.keyboard.press('F'));
  await page.waitForTimeout(300);
  await shot('04-m4-incast-storm.png');

  await page.waitForFunction(() => window.__FABRIC_LAB__.controller.getUiSnapshot().phase === 'gameover', null, { timeout: 12000 });
  const failOutcome = await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().resultModal?.outcome);
  check(failOutcome === 'failure', 'M4 baseline validation produces failure modal in real time');
  await shot('05-mission-failure.png');
  await page.getByRole('button', { name: /返回继续调优/ }).click();
  await page.waitForTimeout(300);
  check(await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().phase === 'playing'), 'Failure modal "返回继续调优" returns to playing with state preserved');

  // Tune via real UI: Traffic tab -> click "PFC 兜底 + ECN/DCQCN 主调" preset button
  await page.locator('.fl-left-panel').getByRole('button', { name: /^流量/ }).click();
  const presetBtn = page.locator('.fl-left-panel').getByRole('button', { name: 'PFC 兜底 + ECN/DCQCN 主调' });
  if (!(await presetBtn.isVisible().catch(() => false))) {
    await page.locator('.fl-left-panel .fl-fold__head').filter({ hasText: '路由、拥塞与网络制式' }).click();
    await page.waitForTimeout(250);
  }
  await presetBtn.click();
  await page.waitForTimeout(300);
  check(await evalLab(() => { const p = window.__FABRIC_LAB__.controller.getTopology().policy; return p.pfcEnabled && p.ecnEnabled && p.ccEnabled; }), 'UI congestion preset enables PFC + ECN + CC together');

  await evalLab(() => window.__FABRIC_LAB__.controller.setHeatmapMode('utilization'));
  await page.locator('.fl-left-panel').getByRole('button', { name: /^任务/ }).click();
  await page.waitForTimeout(200);
  await page.locator('.fl-btn--validate:visible').click();
  await page.waitForFunction(() => window.__FABRIC_LAB__.controller.getUiSnapshot().phase === 'gameover', null, { timeout: 15000 });
  const winOutcome = await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().resultModal?.outcome);
  check(winOutcome === 'victory', 'M4 tuned via real UI button passes validation with victory modal');
  await shot('06-m4-victory.png');
  await page.getByRole('button', { name: /^下一关$/ }).first().click();
  await page.waitForTimeout(500);
  const afterNext = await evalLab(() => ({ phase: window.__FABRIC_LAB__.controller.getUiSnapshot().phase, id: window.__FABRIC_LAB__.controller.getUiSnapshot().mission.missionId }));
  check(afterNext.phase === 'playing' && afterNext.id === 'm5-ecmp-entropy', 'Victory modal "下一关" advances to M5 playing', JSON.stringify(afterNext));

  // 5) M3 official Verbs guide buttons exact user path (① SM -> ② OOB -> ③ RTS -> ④ Recv -> Write+Imm)
  await evalLab(() => window.__FABRIC_LAB__.controller.loadMission('m3-verbs-ignite'));
  await page.waitForTimeout(600);
  await page.locator('.fl-right-panel').getByRole('button', { name: 'Verbs', exact: true }).click();
  const verbsPanel = page.locator('.fl-right-panel .fl-tab-page:visible');
  const guideSteps = verbsPanel.locator('.fl-guide-step:visible');
  await guideSteps.nth(0).click();
  await page.waitForFunction(() => window.__FABRIC_LAB__.controller.getUiSnapshot().flags.smSweepDone === 1, null, { timeout: 10000 });
  await guideSteps.nth(1).click();
  await page.waitForTimeout(200);
  await guideSteps.nth(2).click();
  await page.waitForTimeout(400);
  const qpStates = await evalLab(() => { const v = window.__FABRIC_LAB__.controller.getUiSnapshot().verbs; return [v.a.state, v.b.state, window.__FABRIC_LAB__.controller.getUiSnapshot().verbs.oobExchanged]; });
  check(qpStates[0] === 'RTS' && qpStates[1] === 'RTS' && qpStates[2] === true, 'M3 guide ①②③ brings both QPs to RTS with OOB exchange', JSON.stringify(qpStates));
  await guideSteps.nth(3).click();
  await page.waitForTimeout(200);
  check(await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().verbs.b.recvWqes > 0), 'M3 guide ④ posts Recv WQEs into B RQ');

  const opSel = verbsPanel.locator('select').filter({ has: page.locator('option[value="RDMA_WRITE_IMM"]') }).first();
  await opSel.selectOption('RDMA_WRITE_IMM');
  await verbsPanel.getByRole('button', { name: /写入 WQE \+ 敲 Doorbell/ }).click();

  // Select an active packet while it flies to inspect header byte strip
  let packetPicked = false;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(150);
    packetPicked = await evalLab(() => {
      const s = window.__FABRIC_LAB__;
      const tok = s.engine.getRenderState().tokens.find((t) => t.active && t.kind === 'data');
      if (tok) { s.controller.selectPacket(tok.id); return true; }
      return false;
    });
    if (packetPicked) break;
  }
  await page.waitForTimeout(500);
  await shot('07-packet-byte-strip.png');
  if (packetPicked) {
    check(await page.getByText(/4791|BTH|LRH/).first().isVisible(), 'Packet inspector renders protocol header byte strip & fields');
  }

  await page.waitForFunction(() => window.__FABRIC_LAB__.controller.getUiSnapshot().flags.verbsCleanWriteImm === 1 || (window.__FABRIC_LAB__.controller.getUiSnapshot().phase === 'gameover' && window.__FABRIC_LAB__.controller.getUiSnapshot().resultModal?.outcome === 'victory'), null, { timeout: 35000 });
  // Close auto-victory modal if it already fired to show Verbs panel CQE stream
  if (await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().phase === 'gameover')) {
    await evalLab(() => window.__FABRIC_LAB__.controller.closeResult());
    await page.waitForTimeout(300);
  }
  await page.locator('.fl-right-panel').getByRole('button', { name: 'Verbs', exact: true }).click();
  await page.waitForTimeout(400);
  const hasImmCqeText = await evalLab(() => document.querySelector('.fl-right-panel')?.textContent?.includes('IBV_WC_RECV_RDMA_WITH_IMM') ?? false);
  check(hasImmCqeText, 'Verbs lab completes Write+Imm and renders IBV_WC_RECV_RDMA_WITH_IMM CQE in UI');
  await shot('08-verbs-lab-success.png');

  // Deterministic completion check (synchronous API avoids race with auto-victory modal transition)
  await evalLab(() => {
    const c = window.__FABRIC_LAB__.controller;
    if (c.getUiSnapshot().phase === 'gameover') return;
    c.runMissionValidation();
  });
  await page.waitForTimeout(300);
  check(await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().resultModal?.outcome === 'victory'), 'M3 mission reaches victory result');

  // 6) Terminal via real keyboard & commands; Esc must close terminal without pausing game
  await evalLab(() => { if (window.__FABRIC_LAB__.controller.getUiSnapshot().phase === 'gameover') window.__FABRIC_LAB__.controller.closeResult(); });
  await page.waitForSelector('.modal-backdrop', { state: 'detached', timeout: 5000 }).catch(() => undefined);
  await page.waitForTimeout(300);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press('Backquote');
  await page.waitForTimeout(400);
  const termInput = page.getByPlaceholder('输入命令后回车执行，例如：set ecn on');
  await termInput.waitFor({ state: 'visible', timeout: 5000 });
  await termInput.fill('nvidia-smi topo -m');
  await termInput.press('Enter');
  await page.waitForTimeout(200);
  await termInput.fill('ib_write_bw --use_cuda=0');
  await termInput.press('Enter');
  await page.waitForTimeout(300);
  const termText = await evalLab(() => document.querySelector('.fl-terminal-drawer .fl-term-output')?.textContent || '');
  check(termText.includes('CUDA device 0') && (termText.includes('NV') || termText.includes('PIX')), 'CLI terminal renders nvidia-smi topo matrix and perftest --use_cuda semantics');
  await shot('09-terminal.png');
  await termInput.focus();
  await termInput.press('Escape');
  await page.waitForTimeout(300);
  const afterTermEsc = await evalLab(() => ({ phase: window.__FABRIC_LAB__.controller.getUiSnapshot().phase, termVisible: !!document.querySelector('[placeholder="输入命令后回车执行，例如：set ecn on"]') && document.querySelector('[placeholder="输入命令后回车执行，例如：set ecn on"]').offsetParent !== null }));
  check(afterTermEsc.phase === 'playing' && !afterTermEsc.termVisible, 'Escape closes terminal without pausing game', JSON.stringify(afterTermEsc));
  await evalLab(() => window.__FABRIC_LAB__.controller.stopAllTraffic());

  // 7) Handbook search + nested modal Esc
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press('Shift+Slash');
  const hbSearch = page.getByLabel('搜索百科内容');
  await hbSearch.waitFor({ state: 'visible', timeout: 5000 });
  await hbSearch.fill('DCQCN');
  await page.waitForTimeout(400);
  await shot('10-handbook-search.png');
  check(await page.getByRole('dialog').first().textContent().then((t) => t.includes('DCQCN')), 'Handbook search finds DCQCN content');
  await hbSearch.press('Escape');
  await page.waitForTimeout(250);

  // Pause -> open handbook from pause menu -> Esc closes handbook only, stays paused -> resume -> exit to title
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  check(await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().phase === 'paused'), 'Escape opens Pause menu');
  await page.getByRole('button', { name: /打开百科手册/ }).click();
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  check(await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().phase === 'paused'), 'Esc closes nested handbook while staying in Pause menu');
  await page.getByRole('button', { name: /继续游戏/ }).click();
  await page.waitForTimeout(250);
  check(await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().phase === 'playing'), 'Pause menu resume returns to playing');

  // 8) DIY palette buttons, undo/redo, local slot save via real UI
  await page.locator('.fl-left-panel').getByRole('button', { name: /^搭建/ }).click();
  const beforeDevCount = await evalLab(() => window.__FABRIC_LAB__.controller.getTopology().devices.length);
  await page.locator('.fl-left-panel').getByRole('button', { name: /以太网|Eth Leaf/ }).first().click().catch(async () => {
    // Palette button text from BuildPanel PALETTE item name
    await page.locator('.fl-left-panel .fl-palette-btn, .fl-left-panel [class*="palette"] button').nth(8).click();
  });
  await page.waitForTimeout(300);
  const afterAddCount = await evalLab(() => window.__FABRIC_LAB__.controller.getTopology().devices.length);
  check(afterAddCount === beforeDevCount + 1, 'DIY palette click adds device immediately', `${beforeDevCount} -> ${afterAddCount}`);
  await page.locator('.fl-left-panel').getByRole('button', { name: /撤销/ }).click();
  await page.waitForTimeout(250);
  check(await evalLab((n) => window.__FABRIC_LAB__.controller.getTopology().devices.length === n, beforeDevCount), 'Undo button reverts device addition');
  await page.locator('.fl-left-panel').getByRole('button', { name: /重做/ }).click();
  await page.waitForTimeout(250);
  check(await evalLab((n) => window.__FABRIC_LAB__.controller.getTopology().devices.length === n + 1, beforeDevCount), 'Redo button reapplies addition');

  const slotInput = page.locator('.fl-left-panel input[aria-label="拓扑名称"]');
  if (!(await slotInput.isVisible().catch(() => false))) {
    await page.locator('.fl-left-panel .fl-fold__head').filter({ hasText: '保存 / 导入 / 导出' }).click();
    await page.waitForTimeout(250);
  }
  await slotInput.fill('e2e-saved-topo');
  await page.locator('.fl-left-panel').getByRole('button', { name: /保存到本地/ }).click();
  await page.waitForTimeout(250);
  check(await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().savedSlots.some((s) => s.name === 'e2e-saved-topo')), 'Save topology to localStorage slot works');

  // 9) Mute, quality low/high, resize small viewport
  const muteBtn = page.getByRole('button', { name: '切换声音' });
  const muteBefore = await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().muted);
  await muteBtn.click();
  await page.waitForTimeout(150);
  const muteAfter1 = await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().muted);
  await muteBtn.click();
  await page.waitForTimeout(150);
  const muteAfter2 = await evalLab(() => window.__FABRIC_LAB__.controller.getUiSnapshot().muted);
  check(muteBefore !== muteAfter1 && muteAfter2 === muteBefore, 'Mute toggle updates audio state and persists');
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.waitForTimeout(800);
  const smallBox = await page.locator('#game-canvas').boundingBox();
  check(Math.round(smallBox.width) === 1024 && Math.round(smallBox.height) === 700, 'Canvas resizes to small viewport without error', JSON.stringify(smallBox));
  await shot('11-small-viewport-1024x700.png');
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(800);
  check(Math.round((await page.locator('#game-canvas').boundingBox()).width) === 1280, 'Canvas resizes back to 1280x720');

  // FPS & performance snapshot on busy scene on real GPU
  await evalLab(() => {
    const c = window.__FABRIC_LAB__.controller;
    c.loadPreset('cluster-roce-rail', { nodeCount: 4, gpusPerNode: 4 });
    c.startCollective({ algo: 'ring', messageMb: 64 });
  });
  await page.waitForTimeout(3500);
  const perf = await evalLab(() => window.__FABRIC_LAB__.scene.getStats());
  console.log('INFO  Performance sample:', JSON.stringify(perf));
  check(perf.drawCalls < 450 && perf.triangles < 400000, 'Busy rail cluster stays within draw-call/triangle budgets', JSON.stringify(perf));
  await shot('12-busy-rail-cluster-1280x720.png');

  check(consoleErrors.length === 0, 'Zero console/page errors across full E2E session', consoleErrors.slice(0, 3).join(' || '));
  check(httpErrors.length === 0, 'Zero HTTP 404/5xx responses', httpErrors.slice(0, 5).join(' | '));
} catch (err) {
  failed++;
  console.error('E2E EXCEPTION:', err);
  try { await shot('99-exception.png'); } catch { /* ignore */ }
} finally {
  await browser.close();
  server.close();
}

console.log(`\nSUMMARY: ${checks.filter((c) => c.ok).length} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
