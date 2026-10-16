// End-to-end demo: builds a sample repo, starts gitmirror, drives Chromium through
// a series of real git commands and saves a screenshot after each one.
// Usage: node scripts/demo.mjs <outDir> [chromiumPath]
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const outDir = path.resolve(process.argv[2] ?? 'shots');
const exe = process.argv[3] ?? '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
mkdirSync(outDir, { recursive: true });

const base = mkdtempSync(path.join(tmpdir(), 'gitmirror-demo-'));
const dir = path.join(base, 'shop-app');
const remote = path.join(base, 'remote.git');
const other = path.join(base, 'teammate');
const env = { ...process.env, GIT_AUTHOR_NAME: 'Asha', GIT_AUTHOR_EMAIL: 'asha@example.com', GIT_COMMITTER_NAME: 'Asha', GIT_COMMITTER_EMAIL: 'asha@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_EDITOR: 'true' };
const g = (cwd, ...a) => { try { return execFileSync('git', a, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return ''; } };
const w = (f, c) => { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), c); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(dir);
execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote], { env });
g(dir, 'init', '-q', '-b', 'main');
g(dir, 'remote', 'add', 'origin', remote);
const commit = (f, c, m) => { w(f, c); g(dir, 'add', f); g(dir, 'commit', '-q', '-m', m); };
commit('README.md', '# Shop\n', 'Initial commit');
commit('src/payment.ts', 'export const pay = 1;\n', 'Add payment validation');
commit('src/checkout.ts', 'export const total = 0;\n', 'Fix checkout flow');
g(dir, 'push', '-q', '-u', 'origin', 'main');
g(dir, 'switch', '-q', '-c', 'feature/vendors');
commit('src/vendor.ts', 'export const v = 1;\n', 'Add vendor resolution middleware');
commit('test/vendor.test.ts', 'test\n', 'Add tests for vendor isolation');
g(dir, 'switch', '-q', 'main');
execFileSync('git', ['clone', '-q', remote, other], { env });
writeFileSync(path.join(other, 'api.ts'), 'filter\n'); g(other, 'add', '.'); g(other, 'commit', '-q', '-m', 'Add vendor-scoped API filtering');
writeFileSync(path.join(other, 'ssr.ts'), 'ssr\n'); g(other, 'add', '.'); g(other, 'commit', '-q', '-m', 'Add tenant context to SSR');
g(other, 'push', '-q');

const cli = spawn('node', [path.resolve('dist/cli.js'), '--no-open', '--port', '4799'], { cwd: dir, env });
let url = '';
cli.stdout.on('data', (d) => { const m = /Open (http\S+)/.exec(String(d)); if (m) url = m[1]; process.stdout.write('[cli] ' + d); });
cli.stderr.on('data', (d) => process.stderr.write('[cli] ' + d));
for (let i = 0; i < 50 && !url; i++) await sleep(100);
if (!url) throw new Error('gitmirror did not start');

const browser = await chromium.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(url);
await page.waitForSelector('.history');
await sleep(500);

let n = 0;
const shot = async (name, fn) => {
  if (fn) fn();
  await sleep(1300);
  const title = await page.textContent('#card-title');
  n++;
  const file = path.join(outDir, `${String(n).padStart(2, '0')}-${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  console.log(`${String(n).padStart(2, '0')} ${name.padEnd(18)} → ${title}`);
};

await shot('start');
await shot('edit', () => { w('src/checkout.ts', 'export const total = 42;\nexport const tax = 3;\n'); w('.env', 'SECRET=1\n'); });
await shot('stage', () => g(dir, 'add', 'src/checkout.ts'));
await shot('commit', () => g(dir, 'commit', '-q', '-m', 'Compute checkout total'));
await shot('fetch', () => g(dir, 'fetch', '-q'));
await shot('merge', () => g(dir, 'merge', '-q', '--no-edit', 'origin/main'));
await shot('push', () => g(dir, 'push', '-q'));
await shot('switch', () => g(dir, 'switch', '-q', 'feature/vendors'));
await shot('rebase', () => g(dir, 'rebase', '-q', 'main'));
// History replay of the rebased feature branch.
await page.keyboard.press('h');
await page.waitForSelector('.history-player');
await sleep(300);
n++; await page.screenshot({ path: path.join(outDir, `${String(n).padStart(2, '0')}-history-start.png`), fullPage: true });
await sleep(2400);
n++; await page.screenshot({ path: path.join(outDir, `${String(n).padStart(2, '0')}-history-step.png`), fullPage: true });
console.log('history step:', await page.textContent('.step-card .card-kind'), '|', await page.textContent('.step-body h3'));
await page.click('text=Full history');
await sleep(800);
await page.keyboard.press('End');
await sleep(900);
n++; await page.screenshot({ path: path.join(outDir, `${String(n).padStart(2, '0')}-history-full.png`), fullPage: true });
console.log('full history:', await page.textContent('.counter'), '|', await page.textContent('.player-title strong'));
await page.check('.player-options input[type=checkbox]');
await page.keyboard.press('Escape');
await sleep(300);
console.log('closed player:', (await page.$('.history-player')) === null);

await shot('reset-hard', () => g(dir, 'reset', '-q', '--hard', 'HEAD~2'));
await page.keyboard.press('p');
await shot('presenter', () => g(dir, 'switch', '-q', 'main'));
console.log('auto-replay after switch:', await page.textContent('.player-title strong').catch(() => 'none'));

await page.setViewportSize({ width: 390, height: 844 });
await shot('phone');

console.log(errors.length ? `PAGE ERRORS:\n${errors.join('\n')}` : 'no page errors');
await browser.close();
cli.kill();
