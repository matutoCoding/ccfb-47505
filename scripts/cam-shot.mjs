/** 快速相机取景检查：加载页面后打印相机参数与关键场地点的屏幕 NDC，并截图两个视角 */
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', '.smoke');
mkdirSync(OUT, { recursive: true });
const URL = process.argv[2] ?? 'http://localhost:5180/';
const PORT = 9335;
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const proc = spawn(chrome, [
  '--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${join(OUT, 'cam-profile2')}`,
  '--no-first-run', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--window-size=1680,1050', 'about:blank',
], { stdio: 'ignore' });

const pending = new Map();
let seq = 0;
function cdp(ws, method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.addEventListener('open', () => resolve(ws));
    ws.addEventListener('error', reject);
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id); pending.delete(m.id);
        m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
      }
    });
  });
}
async function j(path, opt) { return (await fetch(`http://127.0.0.1:${PORT}${path}`, opt)).json(); }
async function ev(ws, expr) {
  const r = await cdp(ws, 'Runtime.evaluate', { expression: expr, returnByValue: true });
  return r.result.value;
}
async function shot(ws, name) {
  const r = await cdp(ws, 'Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, name), Buffer.from(r.data, 'base64'));
  console.log('shot', name);
}

try {
  for (let i = 0; i < 40; i++) { try { await j('/json/version'); break; } catch { await sleep(300); } }
  const tab = await j(`/json/new?${encodeURIComponent(URL)}`, { method: 'PUT' });
  const ws = await connect(tab.webSocketDebuggerUrl);
  await cdp(ws, 'Page.enable'); await cdp(ws, 'Runtime.enable');
  // 强制确定性视口，排除无头新标签窗口尺寸不确定性
  await cdp(ws, 'Emulation.setDeviceMetricsOverride', { width: 1680, height: 1050, deviceScaleFactor: 1, mobile: false });
  await sleep(8000);

  const layout = await ev(ws, `(() => {
    const cv = document.querySelector('#stage canvas');
    const r = cv.getBoundingClientRect();
    const panel = document.getElementById('panel');
    return {
      inner: [window.innerWidth, window.innerHeight],
      docClientH: document.documentElement.clientHeight,
      app: (() => { const b = document.getElementById('app').getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; })(),
      workspace: (() => { const b = document.querySelector('.workspace').getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; })(),
      canvas: { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top) },
      panel: { clientH: panel.clientHeight, scrollH: panel.scrollHeight, scrollable: panel.scrollHeight > panel.clientHeight + 4 },
    };
  })()`);
  console.log('LAYOUT:', JSON.stringify(layout, null, 1));

  const info = await ev(ws, `(() => {
    const { arena } = window.__curling;
    const c = arena.camera;
    const pts = {
      farTee: [0, 0, 40.843], farHog: [0, 0, 34.442], nearHog: [0, 0, 11.278],
      hack: [0, 0, 1.219], nearTee: [0, 0, 4.877],
    };
    const ndc = {};
    for (const [k, p] of Object.entries(pts)) {
      const V = c.position.constructor;
      const vec = new V(p[0], p[1] + 0.05, p[2]);
      vec.project(c);
      ndc[k] = [vec.x.toFixed(2), vec.y.toFixed(2)];
    }
    return {
      mode: arena.getCameraMode(),
      pos: c.position.toArray().map((n) => +n.toFixed(2)),
      fov: c.fov, aspect: +c.aspect.toFixed(3), ndc,
    };
  })()`);
  console.log('BROADCAST CAMERA:', JSON.stringify(info, null, 1));
  await shot(ws, 'cam2-broadcast.png');

  await ev(ws, `document.getElementById('camera-toggle').click()`);
  await sleep(1800);
  const topInfo = await ev(ws, `(() => { const c = window.__curling.arena.camera; return { mode: window.__curling.arena.getCameraMode(), pos: c.position.toArray().map(n=>+n.toFixed(2)), up: c.up.toArray() }; })()`);
  console.log('TOP CAMERA:', JSON.stringify(topInfo));
  await shot(ws, 'cam-top.png');
  ws.close();
} catch (e) {
  console.error('cam-check failed', e);
  process.exitCode = 1;
} finally {
  proc.kill();
}
