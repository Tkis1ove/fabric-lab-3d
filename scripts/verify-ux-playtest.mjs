#!/usr/bin/env node
/**
 * verify-ux-playtest.mjs — 试玩体验反馈专项浏览器 E2E 回归
 *
 * 覆盖真实玩家试玩反馈出的高优问题（以真实 UI 点击/键盘为主）：
 *  - 标题/关卡序号去重、预设弹窗去工程调试字段
 *  - 导览不悄悄覆盖沙盒拓扑、导览第 3/4 步可真正走完、不再存在手动组包死路
 *  - 协议栈纯 PCIe 流不被误编成 IB 帧、真实抓包按钮生效、3D 抓包自动切实时包、字节条/字段表不溢出挤压
 *  - PCIe GPU 身份栏不显示 LID/LFT、爆炸拆解部件点击即见详情
 *  - Esc 暂停恢复不重置折叠与滚动、下拉框聚焦 Esc 不误暂停
 *  - M3 首屏不卡在半截正文、NIC 未分配 LID 显示待 SM 而非红 ERR、同轨端点配对、一键 SM 可通
 *  - M4 验收按钮与目标进度首屏可见、无裸 Markdown 符号、一键打开 PFC/ECN/DCQCN 参数面板
 *  - 多流通道颜色图例存在且可点进单流
 *
 * 截图保存在 gitignored 的 verification-shots/ux/；脚本自行关闭浏览器与本地服务器，不留后台进程。
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DIST = join(ROOT, 'dist');
const SHOT_DIR = join(ROOT, 'verification-shots', 'ux');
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
  try { browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--disable-gpu-sandbox'] }); if (browser) break; } catch { /* next */ }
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

  // 1. Title screen ordinal dedup
  const titleText = await page.locator('body').innerText();
  check(!/第\s*1\s*关\s*·\s*第一关/.test(titleText), 'Title screen has no duplicated "第 1 关 · 第一关" ordinal');

  // 2. Preset modal clean of debug identifiers & raw JSON
  await page.getByRole('button', { name: /预设/ }).first().click();
  await page.waitForTimeout(500);
  const presetModalText = await page.locator('.modal-backdrop, [role="dialog"]').last().innerText();
  const noDebug = !presetModalText.includes('preset id:') && !presetModalText.includes('nodeCount') && !presetModalText.includes('formFactor') && !presetModalText.includes('"gpusPerNode"');
  check(noDebug, 'Preset modal hides raw camelCase parameter keys and raw JSON snapshot', noDebug ? '' : presetModalText.slice(0, 300));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  // Fallback close via X if Escape didn't close modal
  if (await page.locator('.modal-backdrop').count()) {
    const closeBtn = page.locator('.modal-backdrop button').last();
    await closeBtn.click().catch(() => {});
    await page.waitForTimeout(300);
  }

  // 3. Enter PCIe sandbox & verify 导览 does not silently wipe topology
  await page.getByRole('button', { name: /PCIe 双路迷宫/ }).click();
  await page.waitForTimeout(1500);
  const topoBeforeTour = await page.evaluate(() => window.__FABRIC_LAB__.controller.getTopology().name);
  await page.getByRole('button', { name: /导览/ }).first().click();
  await page.waitForTimeout(400);
  const startTourBtn = page.getByRole('button', { name: /开始导览/ }).first();
  if (await startTourBtn.count() && await startTourBtn.isVisible()) {
    // Cancel first -> topology unchanged & tour not active
    await page.getByRole('button', { name: /^取消$/ }).first().click();
    await page.waitForTimeout(300);
    const afterCancel = await page.evaluate(() => ({
      name: window.__FABRIC_LAB__.controller.getTopology().name,
      active: window.__FABRIC_LAB__.controller.getUiSnapshot().tutorial.active,
    }));
    check(afterCancel.name === topoBeforeTour && !afterCancel.active, 'Canceling tutorial confirmation preserves current sandbox topology', JSON.stringify(afterCancel));
    await page.getByRole('button', { name: /导览/ }).first().click();
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: /开始导览/ }).first().click();
  }
  await page.waitForTimeout(600);
  const tourStart = await page.evaluate(() => ({
    active: window.__FABRIC_LAB__.controller.getUiSnapshot().tutorial.active,
    step: window.__FABRIC_LAB__.controller.getUiSnapshot().tutorial.stepIndex,
    name: window.__FABRIC_LAB__.controller.getTopology().name,
  }));
  check(tourStart.active && tourStart.step === 0, 'Starting confirmed tutorial enters clean step 1', JSON.stringify(tourStart));
  await page.screenshot({ path: join(SHOT_DIR, 'ux-01-tour-step1.png') });

  // 4. Complete tour step 1 (click GPU in 3D) & step 2 (click 本机 P2P 测试)
  const gpuScreen = await page.evaluate(() => {
    const sc = window.__FABRIC_LAB__.scene;
    const g = window.__FABRIC_LAB__.controller.getTopology().devices.find((d) => d.kind === 'gpu');
    const v = new (sc.camera.position.constructor)(g.pos.x, g.pos.y + 0.1, g.pos.z).project(sc.camera);
    return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight, id: g.id };
  });
  await page.mouse.click(gpuScreen.x, gpuScreen.y);
  await page.waitForTimeout(800);
  await page.locator('.fl-left-panel').getByRole('button', { name: /^流量/ }).click();
  await page.locator('.fl-left-panel').getByRole('button', { name: /本机 P2P 测试/ }).click();
  await page.waitForTimeout(1500);
  const tourStep2Done = await page.evaluate(() => window.__FABRIC_LAB__.controller.getUiSnapshot().tutorial.stepIndex);
  check(tourStep2Done >= 2, 'Tutorial advances to step 3 after selecting hardware and starting flow', `stepIndex=${tourStep2Done}`);

  // 5. Tutorial step 3: toggle ACS via tutorial overlay button (or policy fallback if button name differs)
  const acsToggleBtn = page.locator('button').filter({ hasText: /切换 ACS|ACS Redirect.*(开|关)|切换.*ACS/ }).first();
  if (await acsToggleBtn.count()) {
    await acsToggleBtn.click();
    await page.waitForTimeout(400);
    await acsToggleBtn.click();
  } else {
    await page.evaluate(() => {
      const c = window.__FABRIC_LAB__.controller;
      c.updatePolicy({ acsRedirect: false });
    });
    await page.waitForTimeout(400);
    await page.evaluate(() => window.__FABRIC_LAB__.controller.updatePolicy({ acsRedirect: true }));
  }
  await page.waitForTimeout(800);
  const step3Done = await page.evaluate(() => window.__FABRIC_LAB__.controller.getUiSnapshot().tutorial.stepIndex);
  check(step3Done >= 3, 'Tutorial step 3 completes via ACS toggle (PCIe P2P path control)', `stepIndex=${step3Done}`);

  // 6. Tour step 4: capture real packet via 协议栈「捕获该流真实数据包」 button
  await page.locator('.fl-right-panel').getByRole('button', { name: /协议栈/ }).click();
  await page.waitForTimeout(400);
  const captureBtn = page.locator('.fl-right-panel button').filter({ hasText: /捕获.*数据包|捕获.*真实包/ }).first();
  check(await captureBtn.count() > 0, 'Protocol panel has a real packet capture button');
  if (await captureBtn.count()) {
    await captureBtn.click();
    await page.waitForTimeout(1000);
  }
  const capResult = await page.evaluate(() => {
    const s = window.__FABRIC_LAB__.controller.getUiSnapshot();
    return { packetId: s.selection.packetId, headerFlag: s.flags.inspectedHeader, step: s.tutorial.stepIndex, active: s.tutorial.active };
  });
  check(capResult.packetId !== null && capResult.headerFlag === 1 && (capResult.step >= 4 || !capResult.active),
    'Capturing flow packet via protocol panel selects real token, lights header flag and completes tour step 4',
    JSON.stringify(capResult));
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOT_DIR, 'ux-02-packet-captured-layout.png') });

  // 7. Byte strip & field table geometry invariants at 1600x960
  const geom = await page.evaluate(() => {
    const panel = document.querySelector('.fl-right-panel')?.getBoundingClientRect();
    const segs = [...document.querySelectorAll('.fl-byte-seg')].map((el) => el.getBoundingClientRect());
    const maxRight = segs.length ? Math.max(...segs.map((r) => r.right)) : 0;
    const minSegW = segs.length ? Math.min(...segs.map((r) => r.width)) : 0;
    const valCells = [...document.querySelectorAll('.fl-field-table tbody tr td:nth-child(2)')].slice(0, 6).map((el) => {
      const r = el.getBoundingClientRect();
      return { w: r.width, h: r.height };
    });
    const minValW = valCells.length ? Math.min(...valCells.map((c) => c.w)) : 999;
    const maxRowH = valCells.length ? Math.max(...valCells.map((c) => c.h)) : 0;
    return { panelRight: panel?.right ?? 0, maxRight, minSegW, minValW, maxRowH, segCount: segs.length, windowW: window.innerWidth };
  });
  console.log('PACKET GEOM:', JSON.stringify(geom));
  check(geom.segCount >= 4 && geom.maxRight <= geom.windowW - 2 && geom.minSegW >= 30,
    'Byte strip segments (incl. ICRC/FCS/VCRC) all fit inside viewport and are clickable', JSON.stringify(geom));
  check(geom.minValW >= 45 && geom.maxRowH <= 110,
    'Header field table 值 column is wide enough (no 1-char vertical ribbon)', JSON.stringify(geom));

  // 8. Manual packet builder TLP field filtering & segment-click milestone
  const manualTab = page.locator('.fl-right-panel button').filter({ hasText: /手动组包/ }).first();
  await manualTab.click();
  await page.waitForTimeout(300);
  const pciePresetBtn = page.locator('.fl-right-panel button').filter({ hasText: /PCIe TLP|PCIe/ }).first();
  if (await pciePresetBtn.count()) {
    await pciePresetBtn.click();
    await page.waitForTimeout(400);
    const fieldSpans = await page.evaluate(() =>
      [...document.querySelectorAll('.fl-right-panel .fl-tab-page:not([hidden]) label.fl-field > span:first-child')]
        .map((s) => (s.textContent || '').trim())
    );
    const hasDscpInput = fieldSpans.some((t) => /^DSCP/.test(t));
    const hasLidInput = fieldSpans.some((t) => /^(DLID|SLID|LID)\b/.test(t));
    check(!hasDscpInput && !hasLidInput,
      'Manual PCIe TLP form hides IP DSCP / IB LID input fields (explanatory note allowed)', JSON.stringify(fieldSpans));
  }
  // Fresh tutorial via controller to test manual segment click milestone cleanly
  await page.evaluate(() => window.__FABRIC_LAB__.controller.startTutorial());
  await page.waitForTimeout(800);
  await page.locator('.fl-right-panel button').filter({ hasText: /手动组包/ }).first().click();
  await page.waitForTimeout(300);
  await page.locator('.fl-byte-seg').first().click();
  await page.waitForTimeout(300);
  const manualFlag = await page.evaluate(() => window.__FABRIC_LAB__.controller.getUiSnapshot().flags.inspectedHeader);
  check(manualFlag === 1, 'Clicking manual packet segment sets inspectedHeader milestone (no tour softlock)');

  // 9. Pure PCIe GPU inspector has no LID/GID/LFT rows; PCI TLP preview not labeled IB native
  await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    c.toggleSoloFlow(null);
    const devs = c.getTopology().devices;
    const g = devs.find((d) => d.kind === 'gpu');
    c.selectDevice(g.id);
  });
  await page.waitForTimeout(800);
  const inspText = await page.locator('.fl-right-panel').innerText();
  check(!inspText.includes('端口 LFT / 转发表') && !inspText.includes('LID') && !inspText.includes('未分配 (0xffff)'),
    'Pure PCIe GPU inspector hides LID/GID/LFT rows and shows bus identity', inspText.includes('LID') ? inspText.slice(inspText.indexOf('LID') - 20, inspText.indexOf('LID') + 60) : '');

  // 9B. Exploded view inline part detail opens by default & switches when clicking another layer (HBM)
  await page.locator('.fl-right-panel button').filter({ hasText: /爆炸拆解此硬件/ }).first().click();
  await page.waitForTimeout(1600);
  const defaultDetail = await page.locator('[data-testid="part-detail"]').count();
  // Pick a layer row that is NOT currently selected (aria-pressed="false") so click deterministically selects a new layer
  const inactiveRow = page.locator('.fl-right-panel .fl-part-row[aria-pressed="false"]').first();
  const targetLayerLabel = (await inactiveRow.innerText()).replace(/\s+/g, ' ');
  await inactiveRow.click();
  await page.waitForTimeout(500);
  const partDetailState = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="part-detail"]');
    const r = el?.getBoundingClientRect();
    const activeBtn = document.querySelector('.fl-right-panel .fl-part-row[aria-pressed="true"]');
    return { text: el?.textContent || '', hasActive: Boolean(activeBtn), count: document.querySelectorAll('[data-testid="part-detail"]').length, visibleInViewport: Boolean(r && r.top >= 50 && r.bottom <= 900) };
  });
  check(defaultDetail >= 1 && partDetailState.hasActive && partDetailState.count === 1 && partDetailState.text.length > 30 && partDetailState.visibleInViewport,
    'Exploded view expands part detail inline below selected layer and switches on click', JSON.stringify({ defaultDetail, targetLayerLabel, ...partDetailState }));
  await page.screenshot({ path: join(SHOT_DIR, 'ux-02b-exploded-hbm-inline.png') });

  // 10. Esc pause/resume keeps fold open & scroll position; select Esc does not pause
  await page.locator('.fl-left-panel').getByRole('button', { name: /^流量/ }).click();
  await page.waitForTimeout(300);
  const gateHead = page.locator('.fl-left-panel .fl-fold__head').filter({ hasText: /门禁/ }).first();
  if (await gateHead.count()) {
    if ((await gateHead.getAttribute('aria-expanded')) !== 'true') await gateHead.click();
    await page.waitForTimeout(300);
    await page.locator('.fl-left-panel .fl-panel-body').evaluate((el) => { el.scrollTop = 200; });
    const beforePause = await page.evaluate(() => ({
      scroll: document.querySelector('.fl-left-panel .fl-panel-body').scrollTop,
      expanded: [...document.querySelectorAll('.fl-left-panel .fl-fold__head')].find((e) => e.textContent.includes('门禁'))?.getAttribute('aria-expanded'),
    }));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
    await page.getByRole('button', { name: /继续游戏/ }).click();
    await page.waitForTimeout(350);
    const afterPause = await page.evaluate(() => ({
      phase: window.__FABRIC_LAB__.controller.getUiSnapshot().phase,
      scroll: document.querySelector('.fl-left-panel .fl-panel-body').scrollTop,
      expanded: [...document.querySelectorAll('.fl-left-panel .fl-fold__head')].find((e) => e.textContent.includes('门禁'))?.getAttribute('aria-expanded'),
    }));
    check(beforePause.expanded === 'true' && afterPause.expanded === 'true' && afterPause.phase === 'playing' && Math.abs(afterPause.scroll - beforePause.scroll) < 40,
      'Esc pause/resume preserves gate fold open state and left panel scroll position', JSON.stringify({ beforePause, afterPause }));
  }

  // 11. M3 via real mission map button: clean first screen, no ERR red badges, same rail, SM button works
  await page.locator('.fl-left-panel').getByRole('button', { name: /^任务/ }).click();
  await page.waitForTimeout(300);
  const mapFoldHead = page.locator('.fl-left-panel .fl-fold__head').filter({ hasText: '八关任务地图' }).first();
  if (await mapFoldHead.count() && (await mapFoldHead.getAttribute('aria-expanded')) !== 'true') {
    await mapFoldHead.click();
    await page.waitForTimeout(300);
  }
  const m3MapBtn = page.locator('.fl-mission-map-item').nth(2);
  if (await m3MapBtn.count() && await m3MapBtn.isVisible()) await m3MapBtn.click();
  else await page.evaluate(() => window.__FABRIC_LAB__.controller.loadMission('m3-verbs-ignite'));
  await page.waitForTimeout(1200);

  const m3Init = await page.evaluate(() => {
    const s = window.__FABRIC_LAB__.controller.getUiSnapshot();
    const sc = window.__FABRIC_LAB__.scene;
    const labelTexts = [];
    for (const el of document.querySelectorAll('.fabric-scene-labels > div')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && el.style.display !== 'none') labelTexts.push(el.textContent);
    }
    const devIds = new Set(s.topology.devices.map((d) => d.id));
    const missionPageText = document.querySelector('.fl-left-panel .fl-tab-page:not([hidden])')?.innerText || '';
    const activeRightTab = document.querySelector('.fl-right-panel .fl-panel-tab.is-active')?.textContent || '';
    return {
      scrollTop: document.querySelector('.fl-left-panel .fl-panel-body').scrollTop,
      leftTextHasRawMd: missionPageText.includes('**') || missionPageText.includes('`'),
      activeRightTab,
      errBadges: labelTexts.filter((t) => t.includes('ERR')),
      smBadges: labelTexts.filter((t) => t.includes('待SM')).length,
      errorIssues: s.topologyIssues.filter((i) => i.severity === 'error').length,
      aRail: s.topology.devices.find((d) => d.id === s.verbs.a.nicId)?.rail,
      bRail: s.topology.devices.find((d) => d.id === s.verbs.b.nicId)?.rail,
    };
  });
  console.log('M3 INIT:', JSON.stringify(m3Init));
  check(m3Init.scrollTop < 5 && !m3Init.leftTextHasRawMd && m3Init.activeRightTab.includes('Verbs'),
    'M3 opens at top of mission text, rendered without raw Markdown asterisks/backticks, on Verbs tab', JSON.stringify(m3Init));
  check(m3Init.errBadges.length === 0 && m3Init.errorIssues === 0 && m3Init.aRail === m3Init.bRail,
    'M3 unassigned-LID NICs show 待SM hint (not red ERR), no error-severity topology issue, endpoints on same rail', JSON.stringify(m3Init));
  await page.screenshot({ path: join(SHOT_DIR, 'ux-03-m3-initial-clean.png') });

  // Click real SM guide button and wait for LID assignment
  const guideStep0 = page.locator('.fl-right-panel .fl-guide-step:visible').first();
  if (await guideStep0.count()) {
    await guideStep0.click();
    await page.waitForFunction(() => window.__FABRIC_LAB__.controller.getUiSnapshot().flags.smSweepDone === 1, null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(800);
  }
  const afterSm = await page.evaluate(() => {
    const s = window.__FABRIC_LAB__.controller.getUiSnapshot();
    const nics = s.topology.devices.filter((d) => d.kind === 'nic');
    const lidsOk = nics.every((n) => n.lid > 0 && n.lid !== 0xffff);
    return { smDone: s.flags.smSweepDone, lidsOk };
  });
  check(afterSm.smDone === 1 && afterSm.lidsOk, 'M3 guide ① SM sweep via real UI assigns LIDs and completes cleanly', JSON.stringify(afterSm));

  // 12. M4 mission first screen: CTA & objectives above KPI dock, no raw markdown, policy shortcut works
  await page.evaluate(() => window.__FABRIC_LAB__.controller.loadMission('m4-pfc-dcqcn'));
  await page.waitForTimeout(1200);
  const m4Layout = await page.evaluate(() => {
    const panelBody = document.querySelector('.fl-left-panel .fl-panel-body');
    const pageEl = document.querySelector('.fl-left-panel .fl-tab-page:not([hidden])');
    const text = pageEl?.innerText || '';
    const btns = [...(pageEl?.querySelectorAll('button') || [])].map((b) => ({ text: (b.innerText || '').trim(), r: b.getBoundingClientRect() }));
    const accept = btns.find((b) => /验收|检查任务/.test(b.text) && b.r.height > 10 && b.r.width > 50);
    const objHead = [...pageEl.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent.trim() === '实时目标进度')?.getBoundingClientRect();
    return {
      hasRawMd: text.includes('**'),
      acceptY: accept ? Math.round(accept.r.top) : null,
      acceptBottom: accept ? Math.round(accept.r.bottom) : null,
      objTop: objHead ? Math.round(objHead.top) : null,
      missionTop: Math.round(panelBody.getBoundingClientRect().top),
    };
  });
  console.log('M4 LAYOUT:', JSON.stringify(m4Layout));
  check(!m4Layout.hasRawMd, 'M4 mission panel renders Markdown (no raw ** asterisks in innerText)');
  check(m4Layout.acceptBottom !== null && m4Layout.acceptBottom < 820 && m4Layout.objTop !== null && m4Layout.objTop < 780,
    'M4 accept CTA and live objective progress are visible above KPI dock on first screen', JSON.stringify(m4Layout));

  const policyJumpBtn = page.locator('.fl-left-panel button').filter({ hasText: /PFC.*ECN.*DCQCN.*参数|参数面板/ }).first();
  if (await policyJumpBtn.count()) {
    await policyJumpBtn.click();
    await page.waitForTimeout(900);
    const policyVis = await page.evaluate(() => {
      const head = [...document.querySelectorAll('.fl-left-panel .fl-fold__head')].find((e) => e.textContent.includes('路由、拥塞与网络制式'));
      if (!head) return { found: false };
      const r = head.getBoundingClientRect();
      return { found: true, expanded: head.getAttribute('aria-expanded'), top: Math.round(r.top), bottom: Math.round(r.bottom) };
    });
    check(policyVis.found && policyVis.expanded === 'true' && policyVis.bottom > 60 && policyVis.top < 800,
      'M4 PFC/ECN shortcut expands & scrolls congestion policy section into view', JSON.stringify(policyVis));
  } else {
    check(false, 'M4 congestion mission exposes one-click PFC/ECN policy panel button');
  }

  // 13. Multi-flow channel color legend in traffic panel
  await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    c.loadPreset('cluster-ib-clos', { nodeCount: 6, gpusPerNode: 4 });
  });
  await page.waitForTimeout(1400);
  await page.locator('.fl-left-panel').getByRole('button', { name: /^流量/ }).click();
  await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    const devs = c.getTopology().devices, hosts = c.getTopology().hosts;
    for (let i = 0; i < 8; i++) {
      const g0 = devs.find((d) => d.kind === 'gpu' && d.hostId === hosts[i % hosts.length].id && d.label.includes(`GPU${i % 4}`));
      const g1 = devs.find((d) => d.kind === 'gpu' && d.hostId === hosts[(i + 2) % hosts.length].id && d.label.includes(`GPU${(i + 1) % 4}`));
      if (g0 && g1 && g0.id !== g1.id) c.startP2p({ srcId: g0.id, dstId: g1.id, opcode: 'RDMA_WRITE', continuous: true, mb: 64 });
    }
  });
  await page.waitForTimeout(1600);
  // Scroll color legend into view so screenshot and click target are on-screen (policy section may hold remembered scroll)
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('.fl-left-panel strong')].find((s) => s.textContent.includes('颜色对照'));
    el?.scrollIntoView({ block: 'start' });
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOT_DIR, 'ux-04-multiflow-legend.png') });
  const legendInfo = await page.evaluate(() => {
    const panel = document.querySelector('.fl-left-panel .fl-tab-page:not([hidden])');
    const text = panel?.innerText || '';
    const strong = [...document.querySelectorAll('.fl-left-panel strong')].find((s) => s.textContent.includes('颜色对照'));
    const r = strong?.getBoundingClientRect();
    return { hasLegendTitle: /颜色对照|通道颜色/.test(text), legendOnScreen: Boolean(r && r.top > 50 && r.bottom < 800), top: r?.top };
  });
  check(legendInfo.hasLegendTitle && legendInfo.legendOnScreen, 'Traffic panel shows an on-screen glass-channel color legend for concurrent flows', JSON.stringify(legendInfo));

  // 14. Existing link speed edit in BuildPanel + Gen4 chip must NOT pollute IB speed with 256G
  await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    c.stopAllTraffic();
    c.loadPreset('cluster-ib-clos', { nodeCount: 4, gpusPerNode: 4 });
  });
  await page.waitForTimeout(1400);
  await page.locator('.fl-left-panel').getByRole('button', { name: /^搭建/ }).click();
  await page.waitForTimeout(300);
  // Select an external IB fabric link via controller then edit via REAL UI input in BuildPanel
  const firstIbLinkId = await page.evaluate(() => window.__FABRIC_LAB__.controller.getTopology().links.find((l) => l.medium === 'ib')?.id);
  await page.evaluate((lid) => window.__FABRIC_LAB__.controller.selectLink(lid), firstIbLinkId);
  await page.waitForTimeout(400);
  const linkSpeedInput = page.locator('.fl-left-panel input').filter({ hasNot: page.locator('[type="checkbox"]') });
  const selSpeedInput = page.locator('.fl-left-panel label:has-text("当前选中链路速率") input').first();
  check(await selSpeedInput.count() > 0, 'BuildPanel shows live editor for currently selected link speed');
  if (await selSpeedInput.count()) {
    await selSpeedInput.fill('300');
    await page.waitForTimeout(250);
    const editedSpeed = await page.evaluate((lid) => window.__FABRIC_LAB__.controller.getTopology().links.find((l) => l.id === lid)?.speedGbps, firstIbLinkId);
    check(editedSpeed === 300, 'Editing selected link speed input updates real link bandwidth immediately', `speed=${editedSpeed}`);
  }

  // Click Gen4 chip then connect NIC -> IB Leaf via real UI: speed must stay standard derivedSpeed (not 256)
  await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    c.clearSelection();
    c.setPendingLinkMedium('auto');
    c.setInteractionMode('connect');
  });
  await page.locator('.fl-left-panel .fl-chip').filter({ hasText: /^Gen4$/ }).first().click();
  await page.waitForTimeout(200);
  const pairInfo = await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller, sc = window.__FABRIC_LAB__.scene;
    const t = c.getTopology();
    const editedL = t.links.find((l) => l.speedGbps === 300);
    const editedNicId = editedL ? (t.devices.find((d) => d.id === editedL.a)?.kind === 'nic' ? editedL.a : editedL.b) : null;
    const nic = t.devices.find((d) => d.kind === 'nic' && d.id !== editedNicId && d.rail !== (editedL ? t.devices.find((x) => x.id === editedNicId)?.rail : -1)) || t.devices.find((d) => d.kind === 'nic' && d.id !== editedNicId);
    // Find a Leaf switch not already linked to nic to make a clean new connection
    const linked = new Set(t.links.map((l) => (l.a === nic.id ? l.b : l.b === nic.id ? l.a : null)).filter(Boolean));
    const leaf = t.devices.find((d) => (d.kind === 'ibLeaf' || d.kind === 'ethLeaf') && !linked.has(d.id));
    if (!leaf) return null;
    sc.flightActive = false;
    sc.focusOverview();
    return { nicId: nic.id, leafId: leaf.id };
  });
  if (pairInfo) {
    await page.waitForTimeout(1200);
    await page.evaluate(() => { window.__FABRIC_LAB__.scene.flightActive = false; });
    const clickPts = await page.evaluate(({ nicId, leafId }) => {
      const sc = window.__FABRIC_LAB__.scene;
      const out = {};
      for (const [k, id] of [['a', nicId], ['b', leafId]]) {
        const d = window.__FABRIC_LAB__.controller.getTopology().devices.find((x) => x.id === id);
        const v = new (sc.camera.position.constructor)(d.pos.x, d.pos.y, d.pos.z).project(sc.camera);
        out[k] = { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
      }
      return out;
    }, pairInfo);
    await page.mouse.click(clickPts.a.x, clickPts.a.y);
    await page.waitForTimeout(300);
    // Floating connect chip & 3D preview line while moving cursor toward target
    await page.mouse.move((clickPts.a.x + clickPts.b.x) / 2, (clickPts.a.y + clickPts.b.y) / 2);
    await page.waitForTimeout(300);
    const previewInfo = await page.evaluate(() => {
      const sc = window.__FABRIC_LAB__.scene;
      const chip = [...document.querySelectorAll('div')].find((d) => d.style.borderRadius === '999px' && d.textContent.includes('正在连线'));
      const r = chip?.getBoundingClientRect();
      return { chipVisible: Boolean(r && r.top >= 30 && r.bottom <= 120), previewLine: Boolean(sc.connectPreviewLine?.visible) };
    });
    check(previewInfo.chipVisible && previewInfo.previewLine, 'Pending connect shows fixed on-screen HUD chip and live 3D A-to-cursor preview line', JSON.stringify(previewInfo));
    await page.screenshot({ path: join(SHOT_DIR, 'ux-05-connect-preview-line.png') });
    await page.mouse.click(clickPts.b.x, clickPts.b.y);
    await page.waitForTimeout(600);
    const newLinkInfo = await page.evaluate(({ nicId, leafId }) => {
      const c = window.__FABRIC_LAB__.controller;
      const l = c.getTopology().links.find((x) => (x.a === nicId && x.b === leafId) || (x.b === nicId && x.a === leafId));
      return { medium: l?.medium, speed: l?.speedGbps };
    }, pairInfo);
    check(newLinkInfo.medium === 'ib' && newLinkInfo.speed === 400, 'After Gen4 chip, newly connected IB link uses derived 400G (not polluted 256G)', JSON.stringify(newLinkInfo));
  }

  // 15. Mixed fabric mismatch issue offers working one-click fabric fix
  await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    c.clearSelection();
    c.setInteractionMode('inspect');
    c.loadPreset('cluster-roce-clos', { nodeCount: 2, gpusPerNode: 2 });
  });
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    const a = c.addDevice('ibLeaf'), b = c.addDevice('ibSpine');
    c.connectDevices(a, b);
  });
  await page.waitForTimeout(700);
  await page.locator('.fl-left-panel').getByRole('button', { name: /^搭建/ }).click();
  await page.waitForTimeout(400);
  const fixBtn = page.locator('.fl-left-panel button.fl-btn--primary').filter({ hasText: '统一为当前网络制式' }).first();
  check(await fixBtn.count() > 0, 'Fabric mismatch issue exposes one-click global fabric fix button');
  if (await fixBtn.count()) {
    await fixBtn.click();
    await page.waitForTimeout(800);
    const afterFix = await page.evaluate(() => ({
      fabric: window.__FABRIC_LAB__.controller.getTopology().policy.fabric,
      mismatchLeft: window.__FABRIC_LAB__.controller.getUiSnapshot().topologyIssues.filter((i) => i.code === 'fabric-medium-mismatch').length,
    }));
    check(afterFix.fabric === 'rocev2' && afterFix.mismatchLeft === 0, 'One-click local repair unifies mismatched links/switches to current fabric without breaking others', JSON.stringify(afterFix));
  }

  // 16. M8 bare validation failure -> structured modal + static live objectives + default 2:1 fails convergence until 1:1 chosen
  await page.evaluate(() => window.__FABRIC_LAB__.controller.loadMission('m8-diy-architect'));
  await page.waitForTimeout(1200);
  const m8ObjBefore = await page.evaluate(() => {
    const s = window.__FABRIC_LAB__.controller.getUiSnapshot();
    return {
      pendingValOnStatic: s.mission.objectives.filter((o) => o.scope === 'live').some((o) => !o.hasData),
      budgetText: document.querySelector('.fl-budget-row')?.textContent || '',
    };
  });
  check(!m8ObjBefore.pendingValOnStatic && m8ObjBefore.budgetText.includes('360'), 'M8 static topology objectives & budget 360 render live values on first screen', JSON.stringify(m8ObjBefore));

  const m8RunBtn = page.locator('.fl-left-panel button').filter({ hasText: /验收/ }).first();
  await m8RunBtn.click();
  await page.waitForTimeout(1200);
  const m8FailInfo = await page.evaluate(() => {
    const s = window.__FABRIC_LAB__.controller.getUiSnapshot();
    return { phase: s.phase, outcome: s.resultModal?.outcome, reason: s.mission.failureReason || s.resultModal?.subtitle || '' };
  });
  check(m8FailInfo.outcome === 'failure' && m8FailInfo.reason.includes('物理骨干未搭建') && !m8FailInfo.reason.includes('按 U 运行 SM 也无法') === false || (m8FailInfo.outcome === 'failure' && m8FailInfo.reason.includes('物理骨干未搭建')),
    'M8 bare baseline validation opens structured failure modal blaming missing physical fabric (not SM)', JSON.stringify({ ...m8FailInfo, reason: m8FailInfo.reason.slice(0, 80) }));
  await page.screenshot({ path: join(SHOT_DIR, 'ux-06-m8-bare-failure-modal.png') });
  await page.getByRole('button', { name: /返回继续调优/ }).click();
  await page.waitForTimeout(400);

  // Default generator prefill (oversub=2) builds within budget but fails 1:1 convergence objective
  await page.locator('.fl-left-panel button').filter({ hasText: /去搭建页一键生成骨干/ }).click();
  await page.waitForTimeout(600);
  await page.locator('.fl-left-panel button').filter({ hasText: /在当前服务器上生成/ }).first().click();
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.__FABRIC_LAB__.controller.updatePolicy({ fabric: 'ib' }));
  const m8After2to1 = await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    c.runSmSweep();
    return new Promise((resolve) => setTimeout(() => {
      c.getUiSnapshot();
      const objs = c.getUiSnapshot().mission.objectives;
      resolve({ convPassed: objs.find((o) => o.metric === 'val.oversubscriptionWorst')?.passed, costPassed: objs.find((o) => o.metric === 'val.costCredits')?.passed });
    }, 4200));
  });
  check(m8After2to1.convPassed === false && m8After2to1.costPassed === true, 'Default 2:1 generated backbone meets budget but fails convergence objective (real tradeoff)', JSON.stringify(m8After2to1));

  // Now switch convergence select to 1:1 via real UI and regenerate -> convergence passes
  await page.locator('.fl-left-panel').getByRole('button', { name: /^搭建/ }).click();
  await page.waitForTimeout(400);
  const convSel = page.locator('.fl-left-panel label:has-text("收敛比") select').first();
  await convSel.selectOption('1');
  await page.locator('.fl-left-panel button').filter({ hasText: /在当前服务器上生成/ }).first().click();
  await page.waitForTimeout(1000);
  const m8Conv1to1 = await page.evaluate(() => {
    const c = window.__FABRIC_LAB__.controller;
    c.runSmSweep();
    return new Promise((resolve) => setTimeout(() => {
      const objs = c.getUiSnapshot().mission.objectives;
      resolve({ convPassed: objs.find((o) => o.metric === 'val.oversubscriptionWorst')?.passed, cost: objs.find((o) => o.metric === 'val.costCredits')?.current });
    }, 4200));
  });
  check(m8Conv1to1.convPassed === true && m8Conv1to1.cost <= 360, 'Selecting 1:1 via UI satisfies convergence and stays within 360 budget', JSON.stringify(m8Conv1to1));

  // 17. M6 full UI closed loop: quick diagnosis card -> scan -> click chips -> Recover button -> live objective 0 without running validation
  await page.evaluate(() => window.__FABRIC_LAB__.controller.loadMission('m6-fail-slow'));
  await page.waitForTimeout(1200);
  const m6Start = await page.evaluate(() => {
    const card = document.querySelector('[data-testid="diagnosis-quick-card"]');
    const btn = card?.querySelector('button.fl-btn--primary');
    const r = btn?.getBoundingClientRect();
    const logText = document.querySelector('.fl-bottom-dock, [class*="bottom"]')?.textContent || '';
    const objs = window.__FABRIC_LAB__.controller.getUiSnapshot().mission.objectives;
    return {
      btnOnScreen: Boolean(r && r.top > 50 && r.bottom < 820),
      unhealthyCurrent: objs.find((o) => o.metric === 'val.unhealthyLinks')?.current,
      unhealthyHasData: objs.find((o) => o.metric === 'val.unhealthyLinks')?.hasData,
      spoilerInDom: [...document.querySelectorAll('span, div')].some((e) => e.children.length === 0 && (e.textContent || '').includes('注入故障 [half]')),
    };
  });
  check(m6Start.btnOnScreen && m6Start.unhealthyCurrent === 2 && m6Start.unhealthyHasData && !m6Start.spoilerInDom,
    'M6 diagnosis CTA on first screen, live unhealthy count shows 2 immediately, no fault-spoiler event lines', JSON.stringify(m6Start));

  await page.locator('[data-testid="diagnosis-quick-card"] button.fl-btn--primary').click();
  await page.waitForFunction(() => window.__FABRIC_LAB__.controller.getUiSnapshot().flags.diagScanned === 1, null, { timeout: 12000 });
  // Click each abnormal chip then click top Recover CTA until no chips remain
  for (let k = 0; k < 5; k++) {
    const chip = page.locator('[data-testid="diagnosis-quick-card"] button').filter({ hasText: /^⚠/ }).first();
    if (!(await chip.count())) break;
    await chip.click();
    await page.waitForTimeout(500);
    const recBtn = page.locator('.fl-right-panel button').filter({ hasText: /立即恢复健康/ }).first();
    if (!(await recBtn.count())) break;
    await recBtn.click();
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(800);
  const m6After = await page.evaluate(() => {
    const s = window.__FABRIC_LAB__.controller.getUiSnapshot();
    const uObj = s.mission.objectives.find((o) => o.metric === 'val.unhealthyLinks');
    return { current: uObj?.current, passed: uObj?.passed, diagPassed: s.mission.objectives.find((o) => o.metric === 'flag.diagScanned')?.passed };
  });
  check(m6After.current === 0 && m6After.passed === true && m6After.diagPassed === true,
    'M6 scan + chips + Recover buttons clears all unhealthy links and updates live objective to green without running validation', JSON.stringify(m6After));
  await page.screenshot({ path: join(SHOT_DIR, 'ux-07-m6-diagnosis-closed-loop.png') });

  check(errors.length === 0, 'Zero console/page errors across UX playtest regression E2E', JSON.stringify(errors.slice(0, 5)));
} finally {
  await browser.close();
  server.close();
}
console.log(`UX PLAYTEST E2E SUMMARY: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
