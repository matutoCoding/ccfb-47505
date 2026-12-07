/**
 * 浏览器冒烟测试（无需 puppeteer）：
 * 启动本机 Chrome/Edge 无头实例 + CDP，加载预览服务器，
 * 收集 console / 页面异常，切换五个页面，校验关键 DOM 与 WebGL canvas，并截图。
 * 用法：node scripts/browser-smoke.mjs [url]
 */
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const OUT = join(ROOT, '.smoke');
mkdirSync(OUT, { recursive: true });

const URL = process.argv[2] ?? 'http://localhost:5180/';
const PORT = 9333;
const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chrome = CHROME_CANDIDATES.find((p) => {
  try { return require('node:fs').existsSync(p); } catch { return false; }
}) ?? CHROME_CANDIDATES[0];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const proc = spawn(chrome, [
  '--headless=new',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${join(OUT, 'cdp-profile')}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--window-size=1680,1050',
  'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });

let chromeLog = '';
proc.stdout.on('data', (d) => { chromeLog += d.toString(); });
proc.stderr.on('data', (d) => { chromeLog += d.toString(); });

const errors = [];
const consoleLogs = [];

async function getJson(path, options) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, options);
  return res.json();
}

async function waitForDevTools(ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      const v = await getJson('/json/version');
      if (v.webSocketDebuggerUrl) return v;
    } catch { /* not ready */ }
    await sleep(300);
  }
  throw new Error('Chrome DevTools endpoint not ready. log:\n' + chromeLog.slice(-2000));
}

function cdp(ws, method, params = {}) {
  const id = ++cdp.seq;
  return new Promise((resolve, reject) => {
    cdp.pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
cdp.seq = 0;
cdp.pending = new Map();

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.addEventListener('open', () => resolve(ws));
    ws.addEventListener('error', (e) => reject(new Error('ws error ' + (e.message ?? ''))));
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && cdp.pending.has(msg.id)) {
        const { resolve, reject } = cdp.pending.get(msg.id);
        cdp.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        const text = (msg.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ');
        consoleLogs.push(`[console.${msg.params.type}] ${text}`);
        if (msg.params.type === 'error') errors.push('console.error: ' + text);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        errors.push('exception: ' + (d.exception?.description ?? d.text));
      } else if (msg.method === 'Log.entryAdded') {
        const e = msg.params.entry;
        if (e.level === 'error') errors.push(`log.${e.source}: ${e.text}`);
      }
    });
  });
}

async function evalJs(ws, expression) {
  const r = await cdp(ws, 'Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise: true,
  });
  if (r.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(r.exceptionDetails));
  return r.result.value;
}

async function shot(ws, name) {
  const r = await cdp(ws, 'Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, name), Buffer.from(r.data, 'base64'));
  console.log('  screenshot -> .smoke/' + name);
}

async function clickTab(ws, view) {
  await evalJs(ws, `document.querySelector('#tabs [data-view="${view}"]').click(); 'clicked'`);
  await sleep(1400);
}

async function main() {
  await waitForDevTools();
  const tab = await getJson(`/json/new?${encodeURIComponent(URL)}`, { method: 'PUT' }).catch(async () => {
    // 某些版本只接受 GET
    return getJson(`/json/new?${encodeURIComponent(URL)}`);
  });
  const ws = await connectWs(tab.webSocketDebuggerUrl);
  await cdp(ws, 'Page.enable');
  await cdp(ws, 'Runtime.enable');
  await cdp(ws, 'Log.enable');

  console.log('等待应用启动（含 200 次种子生成 + IndexedDB）…');
  await sleep(9000);

  const bootState = await evalJs(ws, `(() => {
    const b = document.getElementById('boot');
    return b ? { exists: true, hidden: b.classList.contains('boot-hide'), opacity: getComputedStyle(b).opacity } : { exists: false };
  })()`);
  console.log('boot 状态:', JSON.stringify(bootState));

  const stage = await evalJs(ws, `(() => {
    const c = document.querySelector('#stage canvas');
    let gl = null;
    if (c) { const g = c.getContext('webgl2') || c.getContext('webgl'); gl = g ? g.getParameter(g.VERSION) : null; }
    return { hasCanvas: !!c, w: c?.width, h: c?.height, gl, fps: document.getElementById('fps-badge')?.textContent,
      panelLen: document.getElementById('panel')?.innerText.length };
  })()`);
  console.log('舞台:', JSON.stringify(stage));

  const deliveryText = await evalJs(ws, `document.getElementById('panel').innerText.slice(0, 400)`);
  console.log('\\n[投壶页面板节选]\\n' + deliveryText + '\\n');
  await shot(ws, 'cdp-1-delivery.png');

  // 实际投一次壶（点击主按钮），等待仿真完成
  console.log('点击「投壶」…');
  await evalJs(ws, `[...document.querySelectorAll('#panel button')].find(b => b.textContent.includes('投 壶'))?.click(); 'ok'`);
  let throwDone = false;
  for (let i = 0; i < 60; i++) {
    await sleep(2000);
    throwDone = await evalJs(ws, `document.getElementById('panel').innerText.includes('已存入训练记录')`);
    const hudNow = await evalJs(ws, `document.getElementById('hud-phase')?.textContent`);
    if (i % 3 === 0) console.log(`  投壶等待 ${(i + 1) * 2}s, 状态=${hudNow}, done=${throwDone}`);
    if (throwDone) break;
  }
  const hud = await evalJs(ws, `Object.fromEntries(['hud-phase','hud-speed','hud-dist','hud-tee','hud-sweep','hud-coll'].map(id=>[id,document.getElementById(id)?.textContent]))`);
  console.log('投壶完成后 HUD:', JSON.stringify(hud), 'done=', throwDone);
  const afterThrow = await evalJs(ws, `document.getElementById('panel').innerText.slice(document.getElementById('panel').innerText.indexOf('本次投壶结果'), document.getElementById('panel').innerText.indexOf('本次投壶结果')+420)`);
  console.log('\\n[投壶结果卡]\\n' + afterThrow + '\\n');
  await shot(ws, 'cdp-2-after-throw.png');

  // 刷冰页
  await clickTab(ws, 'sweep');
  const sweepSvgOk = await evalJs(ws, `!!document.querySelector('.sweep-svg')`);
  const sweepTrendOk = await evalJs(ws, `!!document.querySelector('.trend-canvas')`);
  const sweepText = await evalJs(ws, `document.getElementById('panel').innerText.slice(0, 300)`);
  console.log('[刷冰页面板节选]\\n' + sweepText + '\\n');
  await shot(ws, 'cdp-3-sweep.png');
  // 运行对比
  await evalJs(ws, `[...document.querySelectorAll('#panel button')].find(b => b.textContent.includes('运行刷冰前后叠加对比'))?.click(); 'ok'`);
  await sleep(2500);
  await shot(ws, 'cdp-4-sweep-compare.png');

  // 记录页
  await clickTab(ws, 'records');
  const recordsText = await evalJs(ws, `document.getElementById('panel').innerText.slice(0, 500)`);
  console.log('[记录页面板节选]\\n' + recordsText + '\\n');
  await shot(ws, 'cdp-5-records.png');

  // 回放页
  await clickTab(ws, 'replay');
  const replayRows = await evalJs(ws, `document.querySelectorAll('.record-row').length`);
  console.log('回放列表行数:', replayRows);
  await evalJs(ws, `document.querySelector('.record-row')?.click(); 'ok'`);
  await sleep(3000);
  await shot(ws, 'cdp-6-replay.png');

  // 冰场页 + 俯视切换
  await clickTab(ws, 'ice');
  await shot(ws, 'cdp-7-ice.png');
  await evalJs(ws, `document.getElementById('camera-toggle').click(); 'ok'`);
  await sleep(1600);
  await shot(ws, 'cdp-8-topview.png');

  console.log('\\n===== 浏览器控制台错误 (' + errors.length + ') =====');
  errors.slice(0, 20).forEach((e) => console.log('  ✗ ' + e.slice(0, 500)));
  console.log('\\n===== 关键日志（前 15 条）=====');
  consoleLogs.slice(0, 15).forEach((l) => console.log('  ' + l.slice(0, 300)));

  const checks = [
    ['boot 遮罩已隐藏', bootState.exists === false || bootState.hidden === true],
    ['WebGL canvas 存在且有尺寸', stage.hasCanvas && stage.w > 300 && stage.h > 300],
    ['投壶面板已渲染', deliveryText.includes('投壶速度') && deliveryText.includes('旋转方向')],
    ['投壶完成并存档结果卡', throwDone === true],
    ['刷冰页 SVG 编辑器存在', sweepSvgOk === true],
    ['刷冰页趋势曲线画布存在', sweepTrendOk === true],
    ['记录页含 200 条统计', recordsText.includes('总投壶数') && /200|201/.test(recordsText)],
    ['回放列表有记录', Number(replayRows) > 100],
    ['无页面异常', errors.length === 0],
  ];
  let failed = 0;
  console.log('\\n===== 冒烟检查 =====');
  for (const [name, ok] of checks) {
    console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}`);
    if (!ok) failed++;
  }
  ws.close();
  proc.kill();
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => {
  console.error('SMOKE SCRIPT FAILED:', e);
  errors.forEach((x) => console.error('  err:', x.slice(0, 800)));
  proc.kill();
  process.exit(2);
});
