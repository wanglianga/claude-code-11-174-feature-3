// 原始发布版缺陷对照：补偿工作台
// 运行：node tests/repro-orig.mjs
// 对照对象：附件原始发布版 tests/original/（未修改），同样在 390 / 1020 视口各拉一批。
// 复现两个缺陷：
//   1) 逐张卡片 append 后读取 offsetHeight 反写 paddingBottom，导致每张一次强制布局；
//   2) 把退出会次 R32 强制判为 0 元退回（应为 40 元），汇总少 40 元。
// 同时记录旧版 R31 初始结算文本，便于对照修复版“资格/到账分离”的显示。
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
const WIDTHS = [390, 1020];

async function measure(width) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await ctx.newPage();
  // tests/original 目录直接静态托管（不需要延迟）
  const server = spawn(PYTHON, ['lab.py', 'tests/original'], { cwd: ROOT });
  const url = await new Promise((res, rej) => {
    let buf = '';
    server.stdout.on('data', d => { buf += d; const i = buf.indexOf('\n'); if (i >= 0) res(buf.slice(0, i).trim()); });
    server.on('exit', c => rej(new Error('server exited ' + c)));
  });
  await page.goto(url);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  const before = await metrics();
  await page.click('#batch');
  await page.waitForSelector('#R96', { timeout: 8000 });
  await page.waitForTimeout(300);
  const after = await metrics();
  const layouts = after.LayoutCount - before.LayoutCount;
  const summary = await page.evaluate(() => document.querySelector('#summary').textContent);
  const r32 = await page.evaluate(() => document.querySelector('#R32 .settlement')?.textContent || '');
  const r31 = await page.evaluate(() => document.querySelector('#R31 .settlement')?.textContent || '');
  console.log(`[${width}] 加载到稳定: LayoutCount 增量=${layouts}（旧版 96 张逐张强制布局）`);
  console.log(`[${width}] 汇总=${summary}`);
  console.log(`[${width}] R32=${r32}  ← 旧版把 R32 退出按未赴约退回`);
  // 旧版无“未加载先确认”拦截：直接写结果
  console.log(`[${width}] R31 初始=${r31}`);
  await browser.close();
  server.kill();
  return { width, layouts, summary, r32, r31 };
}

async function main() {
  console.log('对照对象: tests/original（附件原始发布版）');
  const results = [];
  for (const w of WIDTHS) results.push(await measure(w));
  const bug1 = results.every(r => r.layouts > 16);
  const bug2 = results.every(r => r.r32.includes('退回'));
  console.log(`\n缺陷 1 [${bug1 ? '复现' : '未复现'}] 加载一批超过 16 次布局：390=${results[0].layouts} 次, 1020=${results[1].layouts} 次`);
  console.log(`缺陷 2 [${bug2 ? '复现' : '未复现'}] 退出人员被按未赴约退回：R32=${results[0].r32}`);
  fs.writeFileSync(path.join(ROOT, 'tests', 'repro-output.txt'),
    results.map(r => `[${r.width}] LayoutCount 增量=${r.layouts}; 汇总=${r.summary}; R32=${r.r32}`).join('\n') + '\n');
  if (!bug1 || !bug2) process.exitCode = 1;
}

main();
