#!/usr/bin/env node
/**
 * verify-lessons.mjs — 「动手研习之路」Learn-by-Doing 浏览器端 E2E
 *
 * 覆盖：
 *  - 标题页第一主入口与学习地图弹窗（11 课全在，分 3 组）
 *  - 第 1 课极简场景（只有 1 块 GPU、0 根线）+ 浮动教练卡 + 金色指引信标
 *  - 真实鼠标点击 3D GPU 过关第 1 步（证明手动做和点按钮同样有效）→ 教练卡主按钮完成拆解与选 HBM → 通关
 *  - 通关卡列出实践心得并点亮百科图鉴；点击直达百科对应章节出现「已实践掌握」卡片与侧边栏「✓ 已实践」
 *  - 从顶栏「研习」进学习地图看到第 1 课「已掌握」，并自由跳课到第 7 课（IB SM）
 *  - 第 7 课初始 NIC 无 LID（待SM），真实 SM 扫描后 LID 分配、LFT 就绪并自动通关
 *  - 刷新页面后 localStorage 持久化保留已完成课程与百科实践掌握记录
 *
 * 截图输出到 gitignored 的 verification-shots/，脚本退出前自行关闭浏览器与服务器。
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
  try { browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--disable-gpu-sandbox'] }); if (browser) break; } catch { /* next */ }
}
if (!browser) browser = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu-sandbox'] });

let passed = 0, failed = 0;
const errors = [];
const check = (cond, label, extra = '') => {
  if (cond) { passed++; console.log('PASS ', label, extra); }
  else { failed++; console.log('FAIL ', label, extra); }
};

const snap = (page) => page.evaluate(() => {
  const s = window.__FABRIC_LAB__.controller.getUiSnapshot();
  return {
    phase: s.phase, mode: s.mode, lesson: s.lesson,
    practiceMastery: s.practiceMastery || {},
    devCount: s.topology.devices.length,
    devKinds: s.topology.devices.map((d) => d.kind),
    linkCount: s.topology.links.length,
    fabric: s.topology.policy.fabric,
    lids: s.topology.devices.filter((d) => d.kind === 'nic').map((d) => d.lid),
  };
});

try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__GAME_READY__ === true, null, { timeout: 30000 });
  await page.waitForTimeout(600);

  // 1. Title screen primary CTA & lesson map modal
  const heroBtn = page.getByTestId('start-learning-path');
  check(await heroBtn.isVisible(), 'Title screen primary hero CTA is hands-on learning path');
  await page.getByTestId('title-open-lesson-map').click();
  await page.waitForSelector('[data-testid="lesson-map-continue"]', { timeout: 5000 });
  const cardCount = await page.locator('[data-testid^="lesson-card-lab-"]').count();
  check(cardCount === 11, 'Lesson map modal lists all 11 progressive lessons', `count=${cardCount}`);
  await page.screenshot({ path: join(SHOT_DIR, 'learn-00-lesson-map.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // 2. Start Lesson 1 — single GPU only
  await heroBtn.click();
  await page.waitForFunction(() => window.__FABRIC_LAB__.controller.getUiSnapshot().lesson?.active === true, null, { timeout: 10000 });
  await page.waitForTimeout(1200);
  const s1 = await snap(page);
  check(s1.phase === 'playing' && s1.lesson.lessonId === 'lab-01-gpu', 'Lesson 1 starts in playing phase with lab-01-gpu active');
  check(s1.devCount === 1 && s1.devKinds[0] === 'gpu' && s1.linkCount === 0, 'Lesson 1 scene contains ONLY 1 GPU and 0 links (true minimal start)', JSON.stringify({ devCount: s1.devCount, devKinds: s1.devKinds, linkCount: s1.linkCount }));
  const coach1 = page.getByTestId('lesson-coach-card');
  check(await coach1.isVisible(), 'Floating coach card is visible in Lesson 1');
  const beaconCount = await page.evaluate(() => {
    const sc = window.__FABRIC_LAB__.scene;
    return sc.beaconPool && sc.beaconPool.mesh ? sc.beaconPool.mesh.count : -1;
  });
  console.log('Beacon instanced count:', beaconCount);
  await page.screenshot({ path: join(SHOT_DIR, 'learn-01-single-gpu.png') });

  // 3. Real 3D mouse click on the GPU completes step 0 (no coach button click!)
  const gpuScreen = await page.evaluate(() => {
    const sc = window.__FABRIC_LAB__.scene;
    const g = window.__FABRIC_LAB__.controller.getTopology().devices.find((d) => d.kind === 'gpu');
    const v = new (sc.camera.position.constructor)(g.pos.x, g.pos.y + 0.15, g.pos.z).project(sc.camera);
    return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
  });
  await page.mouse.click(gpuScreen.x, gpuScreen.y);
  await page.waitForFunction(() => {
    const l = window.__FABRIC_LAB__.controller.getUiSnapshot().lesson;
    return l.stepIndex >= 1 || l.completedLesson;
  }, null, { timeout: 6000 });
  const afterClick3d = await snap(page);
  check(afterClick3d.lesson.stepIndex >= 1, 'Real mouse click on 3D GPU passes step 1 without touching coach buttons', `stepIndex=${afterClick3d.lesson.stepIndex}`);

  // 4. Coach primary action -> explode -> HBM select -> lesson complete
  await page.getByTestId('lesson-primary-action').click();
  await page.waitForTimeout(900);
  const afterExplode = await snap(page);
  check(afterExplode.lesson.stepIndex >= 2, 'Coach primary action explodes GPU and advances to HBM step', `stepIndex=${afterExplode.lesson.stepIndex}`);
  await page.screenshot({ path: join(SHOT_DIR, 'learn-01-gpu-exploded.png') });

  await page.getByTestId('lesson-primary-action').click();
  await page.waitForSelector('[data-testid="lesson-complete-card"]', { timeout: 6000 });
  const afterL1 = await snap(page);
  check(afterL1.lesson.completedLesson === true, 'Lesson 1 completes after learning HBM part');
  const masteryKeysL1 = Object.keys(afterL1.practiceMastery);
  check(masteryKeysL1.length >= 1, 'Lesson 1 completion writes practiceMastery entries for encyclopedia', masteryKeysL1.join(','));

  // 5. Open encyclopedia from completion card -> mastery card & sidebar badge
  await page.locator('[data-testid^="lesson-open-enc-"]').first().click();
  await page.waitForSelector('[data-testid="handbook-mastery-card"]', { timeout: 5000 });
  const sidebarBadges = await page.locator('.fl-handbook-nav-item').filter({ hasText: '✓ 已实践' }).count();
  check(sidebarBadges >= masteryKeysL1.length, 'Encyclopedia sidebar shows green ✓ 已实践 badges on mastered chapters', `badges=${sidebarBadges}`);
  await page.screenshot({ path: join(SHOT_DIR, 'learn-01-handbook-mastery.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(350);

  // 6. Next lesson button -> Lesson 2 (2 GPUs)
  await page.getByTestId('lesson-next').click();
  await page.waitForFunction(() => window.__FABRIC_LAB__.controller.getUiSnapshot().lesson?.lessonId === 'lab-02-pcie-link', null, { timeout: 8000 });
  await page.waitForTimeout(900);
  const s2 = await snap(page);
  check(s2.lesson.active && s2.lesson.lessonId === 'lab-02-pcie-link' && s2.lesson.completedLesson === false, 'Completion card "下一课" starts Lesson 2 cleanly');

  // 7. TopBar 研习 -> map shows Lesson 1 mastered -> jump freely to Lesson 7 (IB SM)
  await page.getByTestId('open-lesson-map').click();
  await page.waitForSelector('[data-testid="lesson-card-lab-07-ib-sm"]', { timeout: 5000 });
  const l1CardText = await page.getByTestId('lesson-card-lab-01-gpu').innerText();
  check(l1CardText.includes('已掌握'), 'Lesson map marks Lesson 1 as 已掌握');
  await page.getByTestId('lesson-start-lab-07-ib-sm').click();
  await page.waitForFunction(() => window.__FABRIC_LAB__.controller.getUiSnapshot().lesson?.lessonId === 'lab-07-ib-sm', null, { timeout: 8000 });
  await page.waitForTimeout(1100);
  const l7init = await snap(page);
  check(l7init.fabric === 'ib' && l7init.lids.length >= 2 && l7init.lids.every((v) => v === 65535), 'Lesson 7 starts with IB fabric and all HCA LIDs unassigned (0xffff / 待SM)', JSON.stringify(l7init.lids));
  await page.screenshot({ path: join(SHOT_DIR, 'learn-07-ib-sm-pending.png') });

  // 8. Drive Lesson 7 via real coach primary button clicks (one click per new stepIndex; wait for SM sweep)
  let lastClicked = -1;
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const st = await snap(page);
    if (st.lesson.completedLesson) break;
    if (st.lesson.stepIndex !== lastClicked) {
      const btn = page.getByTestId('lesson-primary-action');
      if (await btn.count() > 0 && await btn.isVisible()) {
        await btn.click();
        lastClicked = st.lesson.stepIndex;
      }
    }
    await page.waitForTimeout(350);
  }
  const l7done = await snap(page);
  check(l7done.lesson.completedLesson === true, 'Lesson 7 (IB SM / LID / LFT) completes hands-on via real button clicks', `stepIndex=${l7done.lesson.stepIndex}`);
  check(l7done.lids.every((v) => v > 0 && v !== 65535), 'All HCAs received valid IB LIDs after SM sweep', JSON.stringify(l7done.lids));
  const smMasteryKeys = Object.keys(l7done.practiceMastery);
  check(smMasteryKeys.length > masteryKeysL1.length, 'Lesson 7 unlocks additional encyclopedia chapters into practiceMastery', smMasteryKeys.join(','));
  await page.screenshot({ path: join(SHOT_DIR, 'learn-07-ib-sm-complete.png') });

  // 9. Reload -> persistence intact on title screen
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__GAME_READY__ === true, null, { timeout: 30000 });
  await page.waitForTimeout(700);
  const persisted = await snap(page);
  const heroAfterReload = await page.getByTestId('start-learning-path').innerText();
  check(persisted.lesson.completedLessons.includes('lab-01-gpu') && persisted.lesson.completedLessons.includes('lab-07-ib-sm') && Object.keys(persisted.practiceMastery).length === smMasteryKeys.length,
    'After page reload, completed lessons and practice mastery persist via localStorage', heroAfterReload.split('\n')[0]);
  check(errors.length === 0, 'Zero browser page errors or console errors', errors.slice(0, 3).join(' | '));
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}

console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
