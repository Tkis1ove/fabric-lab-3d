#!/usr/bin/env node
/**
 * deploy-pages.mjs — 一键构建并把 dist/ 静态产物发布到 gh-pages 分支（GitHub Pages）。
 *
 * 设计要点：
 *  - 不切换、不改动当前工作分支与工作区文件（在系统临时目录构造独立的单提交分支）；
 *  - 每次部署 force 覆盖 gh-pages 自己的历史（严格限定 refs/heads/gh-pages），
 *    避免带哈希的旧 JS/CSS 包在分支历史中无限堆积；绝不会触碰 main 等其他分支；
 *  - 自动写入 .nojekyll，跳过 GitHub Pages 的 Jekyll 处理；
 *  - 提交作者自动沿用当前仓库的 user.name / user.email 配置，推送凭据走本机 git credential helper。
 *
 * 用法：
 *   npm run deploy:pages                # 先执行 npm run build 再发布
 *   npm run deploy:pages -- --no-build  # 跳过构建，直接发布现有 dist/
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const TARGET_BRANCH = 'gh-pages';
const NO_BUILD = process.argv.includes('--no-build');

function git(args, cwd = ROOT) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.error) throw r.error;
  if (r.status !== 0) {
    throw new Error(`git ${args.join(' ')} 执行失败（退出码 ${r.status}）：\n${(r.stderr || r.stdout || '').trim()}`);
  }
  return (r.stdout || '').trim();
}

function runNodeTool(scriptRelPath, args) {
  const scriptPath = join(ROOT, scriptRelPath);
  if (!existsSync(scriptPath)) {
    throw new Error(`找不到构建工具入口 ${scriptRelPath}，请先执行 npm ci 安装依赖。`);
  }
  // 直接用当前 node.exe 调用 tsc / vite，避免 Windows 下嵌套 npm.cmd / cmd.exe 触发 0xC000013A 异常退出
  const r = spawnSync(process.execPath, [scriptPath, ...args], { cwd: ROOT, stdio: 'inherit' });
  if (r.error) throw r.error;
  if (r.status !== 0) {
    throw new Error(`${scriptRelPath} ${args.join(' ')} 执行失败（退出码 ${r.status}）`);
  }
}

function gitOptional(args, cwd = ROOT) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return r.status === 0 ? (r.stdout || '').trim() : '';
}

function forceRemoveDir(dir) {
  if (!existsSync(dir)) return;
  // Windows 下 .git/objects 文件默认只读，直接 rmSync 会报 EPERM，需先递归加写权限
  const makeWritable = (p) => {
    try { chmodSync(p, 0o777); } catch { /* ignore */ }
    try {
      if (statSync(p).isDirectory()) {
        for (const entry of readdirSync(p)) makeWritable(join(p, entry));
      }
    } catch { /* ignore */ }
  };
  makeWritable(dir);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

function derivePagesUrl(remoteUrl) {
  const m =
    remoteUrl.match(/^https?:\/\/github\.com\/([^/]+)\/([^/.]+)(?:\.git)?\/?$/) ||
    remoteUrl.match(/^git@github\.com:([^/]+)\/([^/.]+)(?:\.git)?$/);
  if (!m) return null;
  const [, owner, repo] = m;
  return `https://${owner.toLowerCase()}.github.io/${repo}/`;
}

console.log('=== Fabric Lab 3D · GitHub Pages 一键发布 ===');

// 0) 环境检查
git(['--version']);
if (git(['rev-parse', '--is-inside-work-tree']) !== 'true') {
  throw new Error('当前目录不是一个 Git 仓库，请先 git init 并配置 origin。');
}
const remoteUrl = gitOptional(['remote', 'get-url', 'origin']) || gitOptional(['config', '--get', 'remote.origin.url']);
if (!remoteUrl || /\s/.test(remoteUrl)) {
  throw new Error('未找到有效的 origin 远程地址，请先执行：git remote add origin <你的仓库地址>');
}
const authorName = gitOptional(['config', 'user.name']);
const authorEmail = gitOptional(['config', 'user.email']);
if (!authorName || !authorEmail) {
  throw new Error('未配置 git 提交作者，请先设置 user.name 与 user.email（仓库级或全局均可）。');
}

// 1) 生产构建
if (NO_BUILD) {
  console.log('① 已指定 --no-build，跳过构建，使用现有 dist/');
} else {
  console.log('① 正在执行生产构建（tsc -b && vite build）...');
  runNodeTool('node_modules/typescript/bin/tsc', ['-b']);
  runNodeTool('node_modules/vite/bin/vite.js', ['build']);
}
if (!existsSync(join(DIST, 'index.html'))) {
  throw new Error('未找到 dist/index.html，构建产物不完整，发布中止。');
}

// 2) 在系统临时目录生成干净的 gh-pages 提交（不碰当前工作树）
const sourceSha = gitOptional(['rev-parse', '--short', 'HEAD']) || 'unknown';
const tmpDir = mkdtempSync(join(tmpdir(), 'fabric-lab-gh-pages-'));
let pushed = false;
console.log('② 正在临时目录打包静态文件...');
try {
  for (const name of readdirSync(DIST)) {
    cpSync(join(DIST, name), join(tmpDir, name), { recursive: true });
  }
  // 同步 README 展示截图到 Pages CDN（供 GitHub README 经 Camo 稳定引用，避开 raw.githubusercontent.com 间歇 503）
  const docsShots = join(ROOT, 'docs', 'screenshots');
  if (existsSync(docsShots)) {
    cpSync(docsShots, join(tmpDir, 'screenshots'), { recursive: true });
  }
  writeFileSync(join(tmpDir, '.nojekyll'), '');

  git(['init', '-b', TARGET_BRANCH], tmpDir);
  git(['config', 'user.name', authorName], tmpDir);
  git(['config', 'user.email', authorEmail], tmpDir);
  git(['add', '-A'], tmpDir);
  git(
    ['-c', 'commit.gpgsign=false', 'commit', '-m', `deploy: GitHub Pages from ${sourceSha} (${new Date().toISOString()})`],
    tmpDir,
  );

  // 3) 推送（严格限定只更新远端 gh-pages 分支）
  console.log(`③ 正在推送到 origin 的 ${TARGET_BRANCH} 分支...`);
  git(['push', '--force', remoteUrl, `refs/heads/${TARGET_BRANCH}:refs/heads/${TARGET_BRANCH}`], tmpDir);
  pushed = true;
} finally {
  try {
    forceRemoveDir(tmpDir);
  } catch (err) {
    console.warn(`提示：临时目录清理未完成（不影响已完成的发布），可稍后手动删除：${tmpDir}\n${err?.message || err}`);
    if (!pushed) throw err;
  }
}

const pagesUrl = derivePagesUrl(remoteUrl);
console.log('④ 发布推送完成！当前工作分支未受影响。');
if (pagesUrl) {
  console.log(`   在线地址：${pagesUrl}`);
  console.log('   GitHub Pages 通常需要约 30 秒完成静态发布，稍后刷新即可看到新版本。');
} else {
  console.log('   请稍后在仓库 Settings → Pages 查看部署状态与访问地址。');
}
