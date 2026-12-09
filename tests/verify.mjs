// Chromium 观测脚本：补偿核验工作台（修复版）
// 运行：node tests/verify.mjs
//
// 在 390 与 1020 CSS 像素宽视口各执行一遍：
//   点击“加载本批核验” → 本批布局稳定，统计 LayoutCount 增量（≤16）；
//   记录首屏完整可见卡片数、明细区（#notes）总高度；
//   校验 96 条实际说明/编号/资格/汇总均可读；
//   未加载时尝试“确认 R31 到账”，核实被拒绝；
//   加载后实读 R31/R32/R33 的资格；
//   实际确认 R31 的到账回执，再读取随后到达的旧待到账结果，
//   校验 R31 仍为同一笔到账、R32 仍 40 元待到账、R33 仍为退回。
// 布局计量用 Chrome DevTools Protocol 的 Performance.LayoutCount（累计布局次数）。
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
let chromium;
try { chromium = require('playwright').chromium; }
catch { chromium = require('/opt/node-22/lib/node_modules/playwright').chromium; }

const PYTHON = fs.existsSync('/opt/python-3.12/bin/python3') ? '/opt/python-3.12/bin/python3' : 'python3';
const LAYOUT_LIMIT = 16;
const WIDTHS = [390, 1020];
const HEIGHT = 900;

const checks = [];
function check(name, cond, detail = '') {
  checks.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const money = n => '¥' + Number(n).toFixed(2);

function startServer() {
  const server = spawn(PYTHON, ['lab.py', 'dist'], { cwd: ROOT });
  return new Promise((res, rej) => {
    let buf = '';
    server.stdout.on('data', d => { buf += d; const i = buf.indexOf('\n'); if (i >= 0) res({ server, url: buf.slice(0, i).trim() }); });
    server.on('exit', c => rej(new Error('server exited ' + c)));
    server.on('error', rej);
  });
}

// 计算首屏完整可见的卡片：其包围盒上下边都在视口内（不被页首 header 遮挡无需考虑）。
function firstScreen(page) {
  return page.evaluate(() => {
    const vh = window.innerHeight;
    const cards = [...document.querySelectorAll('#notes .card')];
    const visible = cards.filter(c => {
      const r = c.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= vh && r.height > 0;
    });
    return visible.map(c => c.querySelector('.card-id').textContent);
  });
}

async function measure(width, serverUrl) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width, height: HEIGHT } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(serverUrl);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));

  // ---- 未加载时尝试确认 R31，核实被拒绝 ----
  const m0 = await metrics();
  await page.click('#check');
  await page.waitForTimeout(200);
  const refused = await page.evaluate(() => ({
    text: document.querySelector('#result').textContent,
    cards: document.querySelectorAll('#notes .card').length,
  }));
  check(`[${width}] 未加载时确认 R31 被拒绝`, refused.text.includes('尚未核实') && refused.cards === 0, refused.text);

  // ---- 点击加载 → 本批布局稳定 ----
  const before = await metrics();
  const t0 = Date.now();
  await page.click('#batch');
  await page.waitForSelector('#card-R96', { timeout: 8000 });
  // 轮询 LayoutCount 直至 250ms 不再增长，视为本批布局稳定。
  let last = -1, stableSince = Date.now(), now, elapsed;
  for (;;) {
    now = await metrics();
    if (now.LayoutCount !== last) { last = now.LayoutCount; stableSince = Date.now(); }
    else if (Date.now() - stableSince >= 250) break;
    if (Date.now() - t0 > 8000) break;
    await page.waitForTimeout(25);
  }
  elapsed = Date.now() - t0;
  const layoutDelta = now.LayoutCount - before.LayoutCount;
  const layoutMs = ((now.LayoutDuration - before.LayoutDuration) * 1000);
  check(`[${width}] 加载到稳定布局次数 ≤ ${LAYOUT_LIMIT}`, layoutDelta <= LAYOUT_LIMIT,
    `LayoutCount 增量=${layoutDelta}, 布局耗时=${layoutMs.toFixed(1)}ms, 用时=${elapsed}ms`);

  // ---- 首屏完整可见卡片数 & 明细区总高度 ----
  const visible = await firstScreen(page);
  const ledgerH = await page.evaluate(() => Math.round(document.querySelector('#notes').getBoundingClientRect().height));
  console.log(`  [${width}] 首屏完整可见卡片数=${visible.length}（${visible.slice(0, 4).join(', ')}${visible.length > 4 ? ' …' : ''}）`);
  console.log(`  [${width}] 明细区 #notes 总高度=${ledgerH}px`);
  check(`[${width}] 首屏存在完整可见卡片`, visible.length > 0, `${visible.length} 张`);
  check(`[${width}] 明细区高度为正且已生成全部 96 卡`, ledgerH > 0 && await page.evaluate(() => document.querySelectorAll('#notes .card').length) === 96, `${ledgerH}px`);

  // ---- 96 条说明/编号/资格/汇总均可读 ----
  const content = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#notes .card')];
    const data = cards.map(c => ({
      id: c.querySelector('.card-id').textContent,
      settle: c.querySelector('.settlement').textContent,
      notes: [...c.querySelectorAll('.notes .note')].map(n => n.textContent.replace(/^\s*\d+\.\s*/, '')),
    }));
    return { data, summary: document.querySelector('#summary').textContent, ledgerLinks: document.querySelectorAll('#ledger a').length };
  });
  const idsUnique = new Set(content.data.map(c => c.id)).size === 96;
  const notesCount = content.data.reduce((s, c) => s + c.notes.length, 0);
  const everyNoteReadable = content.data.every(c => c.notes.length > 0 && c.notes.every(n => n.length > 0));
  check(`[${width}] 96 条编号唯一且可读`, idsUnique, `${new Set(content.data.map(c => c.id)).size} 个唯一编号`);
  check(`[${width}] 全部说明条数可读`, notesCount > 0 && everyNoteReadable, `${notesCount} 条说明`);
  // 与源数据逐条比对，确认页面渲染的是完整说明而非截断/占位。
  const source = JSON.parse(fs.readFileSync(path.join(ROOT, 'dist', 'attendance.json'), 'utf8'));
  const srcNotes = Object.fromEntries(source.map(r => [r.id, r.notes]));
  const notesExact = content.data.every(c => {
    const want = srcNotes[c.id];
    return want && want.length === c.notes.length && want.every((t, i) => t === c.notes[i]);
  });
  check(`[${width}] 说明逐条与源数据一致`, notesExact, `${notesCount} 条完整说明`);
  check(`[${width}] 明细索引可读`, content.ledgerLinks === 96, `${content.ledgerLinks} 个编号索引`);
  check(`[${width}] 汇总可读`, content.summary.includes('96 条') && content.summary.includes('64 条符合资格') && content.summary.includes(money(5640)), content.summary);

  const recById = Object.fromEntries(content.data.map(c => [c.id, c]));
  check(`[${width}] R31 资格为符合 100 元`, recById.R31.settle.includes('资格：符合') && recById.R31.settle.includes(money(100)), recById.R31.settle);
  check(`[${width}] R32 资格为 40 元（退出按分钟结算）`, recById.R32.settle.includes('资格：符合') && recById.R32.settle.includes(money(40)), recById.R32.settle);
  check(`[${width}] R33 资格为退回`, recById.R33.settle.includes('资格：退回'), recById.R33.settle);

  // ---- 实际确认 R31 的付款回执 ----
  await page.click('#check');
  await page.waitForTimeout(300);   // 等 receipt.json 返回并处理
  let r31 = await page.evaluate(() => document.querySelector('#card-R31 .settlement').textContent);
  check(`[${width}] 确认回执后 R31 显示同一笔到账 P-R31`, r31.includes('已到账 P-R31') && r31.includes(money(100)), r31);

  // ---- 读取随后到达的旧待到账结果（/old.json 延迟 120ms）----
  await page.click('#old');
  await page.waitForTimeout(400);
  r31 = await page.evaluate(() => document.querySelector('#card-R31 .settlement').textContent);
  const r32 = await page.evaluate(() => document.querySelector('#card-R32 .settlement').textContent);
  const r33 = await page.evaluate(() => document.querySelector('#card-R33 .settlement').textContent);
  check(`[${width}] 旧回执到达后 R31 仍为同一笔到账 P-R31`, r31.includes('已到账 P-R31'), r31);
  check(`[${width}] 旧回执到达后 R32 仍为 40 元待到账`, r32.includes(money(40)) && r32.includes('待到账'), r32);
  check(`[${width}] 旧回执到达后 R33 仍为退回`, r33.includes('资格：退回'), r33);
  const oldNotice = await page.evaluate(() => document.querySelector('#result').textContent);
  check(`[${width}] 旧回执提示不改写到账`, oldNotice.includes('待到账') || oldNotice.includes('不受旧回执影响'), oldNotice);

  // ---- R31 保持稳定：访问 R31 卡片链接与原位不漂移 ----
  const r31Id = await page.evaluate(() => document.getElementById('card-R31')?.id);
  check(`[${width}] R31 卡片编号稳定`, r31Id === 'card-R31', String(r31Id));

  check(`[${width}] 全程无脚本错误`, errors.length === 0, errors.join(' | '));

  await browser.close();
  return { width, layoutDelta, layoutMs, elapsed, visible: visible.length, ledgerH, errors };
}

async function main() {
  const { server, url } = await startServer();
  console.log('工作台地址:', url);
  const results = [];
  try {
    for (const width of WIDTHS) {
      console.log(`\n== 视口 ${width} CSS 像素宽（高 ${HEIGHT}） ==`);
      results.push(await measure(width, url));
    }
  } finally {
    server.kill();
  }

  // 汇总：两种视口各 ≤16 次布局
  for (const r of results) {
    check(`视口 ${r.width} 布局次数 ≤ ${LAYOUT_LIMIT}`, r.layoutDelta <= LAYOUT_LIMIT, `${r.layoutDelta} 次, ${r.layoutMs.toFixed(1)}ms`);
  }

  const passed = checks.filter(c => c.pass).length;
  console.log(`\n== 汇总 ==\n结果: ${passed}/${checks.length} 通过`);
  fs.writeFileSync(path.join(ROOT, 'tests', 'results.json'),
    JSON.stringify({ viewports: results, checks }, null, 2) + '\n');
  fs.writeFileSync(path.join(ROOT, 'tests', 'verify-output.txt'), render());
  if (passed !== checks.length) process.exitCode = 1;
}

function render() {
  return checks.map(c => `${c.pass ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? '  — ' + c.detail : ''}`).join('\n') + '\n';
}

main();
