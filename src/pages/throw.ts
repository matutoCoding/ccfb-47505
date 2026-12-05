import {
  Simulator,
  simulate,
  throwToInit,
  distToButton,
  inHouse,
  SHEET,
  SIM_DT,
  PEBBLE_LABEL,
  type StoneInit,
  type TrajSample,
} from '../physics';
import { state, toast } from '../state';
import { addThrow, type ThrowRecord } from '../db';
import type { RinkScene } from '../scene';

let scene: RinkScene;
let sim: Simulator | null = null;
let liveTraj: TrajSample[] = [];
let angles: number[] = [];
let nextSample = 0;
let rafId = 0;
let lastTs = 0;
let acc = 0;
let placing = false;
let running = false;

function buildInits(): StoneInit[] {
  const inits: StoneInit[] = [throwToInit(state.throwParams)];
  for (const g of state.guards) {
    inits.push({ x: g.x, z: g.z, vx: 0, vz: 0, omega: 0 });
  }
  return inits;
}

function showIdleStones(): void {
  const list = [{ x: 0, z: 0, angle: 0 }];
  for (const g of state.guards) list.push({ x: g.x, z: g.z, angle: 0 });
  scene.updateStones(list);
}

function hud(html: string): void {
  document.getElementById('hud')!.innerHTML = html;
}

function loop(ts: number): void {
  rafId = requestAnimationFrame(loop);
  const dt = Math.min((ts - lastTs) / 1000, 0.1);
  lastTs = ts;

  if (sim && running) {
    acc += dt;
    while (acc >= SIM_DT && running) {
      acc -= SIM_DT;
      const cont = sim.step();
      for (let i = 0; i < sim.stones.length; i++) {
        angles[i] += sim.stones[i].omega * SIM_DT;
      }
      if (sim.t >= nextSample) {
        liveTraj.push([sim.t, sim.stones[0].x, sim.stones[0].z]);
        nextSample += 0.05;
      }
      if (!cont) {
        running = false;
        finalizeThrow();
        break;
      }
    }
    scene.updateStones(sim.stones.map((s, i) => ({ x: s.x, z: s.z, angle: angles[i] })));
    const s0 = sim.stones[0];
    const v = Math.hypot(s0.vx, s0.vz);
    hud(
      `时间 <b>${sim.t.toFixed(1)}s</b><br>` +
        `速度 <b>${v.toFixed(2)} m/s</b><br>` +
        `位置 z <b>${s0.z.toFixed(1)} m</b> x <b>${s0.x.toFixed(2)} m</b>`,
    );
  }
  scene.render();
}

async function finalizeThrow(): Promise<void> {
  if (!sim) return;
  const f = sim.stones[0];
  const sweptRes = {
    x: f.x,
    z: f.z,
    dist: distToButton(f.x, f.z),
    inHouse: inHouse(f.x, f.z),
    travel: f.z,
  };
  // 无刷冰对照(离线重算)
  const out = simulate(buildInits(), { ice: state.ice, sweeps: [] });
  const u = out.finals[0];
  const unsweptRes = {
    x: u.x,
    z: u.z,
    dist: distToButton(u.x, u.z),
    inHouse: inHouse(u.x, u.z),
    travel: u.z,
  };
  const rec: ThrowRecord = {
    ts: Date.now(),
    tag: 'manual',
    player: state.player,
    ice: { ...state.ice },
    params: { ...state.throwParams },
    sweeps: state.sweeps.map((s) => ({ ...s })),
    swept: sweptRes,
    unswept: unsweptRes,
    trajSwept: liveTraj,
    trajUnswept: out.samples[0],
  };
  await addThrow(rec);

  scene.addTrajectory(liveTraj, 0x35c4dc);
  scene.addTrajectory(out.samples[0], 0xff9f43);
  const farther = sweptRes.travel - unsweptRes.travel;
  hud(
    `已停壶 · 距圆心 <b>${sweptRes.dist.toFixed(2)} m</b> ${sweptRes.inHouse ? '<span class="ok">进营</span>' : ''}<br>` +
      `<span style="color:#35c4dc">━</span> 实际(刷冰) <span style="color:#ff9f43">━</span> 无刷冰对照<br>` +
      `刷冰效果:远 <b>${farther >= 0 ? '+' : ''}${farther.toFixed(2)} m</b>,横向偏差 ` +
      `<b>${Math.abs(unsweptRes.x).toFixed(2)} → ${Math.abs(sweptRes.x).toFixed(2)} m</b><br>` +
      `<span class="muted">记录已保存</span>`,
  );
  toast('投壶完成,记录已保存');
  setButtons(false);
}

function setButtons(inFlight: boolean): void {
  document.querySelector<HTMLButtonElement>('#btn-throw')!.disabled = inFlight;
  document.querySelector<HTMLButtonElement>('#btn-reset')!.disabled = inFlight;
}

export function renderThrowPage(sc: RinkScene): void {
  scene = sc;
  const el = document.getElementById('throw-panel')!;
  const p = state.throwParams;
  const omegaAbs = Math.abs(p.omega);
  const dir = p.omega > 0 ? 'cw' : p.omega < 0 ? 'ccw' : 'none';

  el.innerHTML = `
    <h3>投壶参数</h3>
    <div class="row"><label>队员</label><input type="text" id="p-player" value="${state.player}"></div>
    <div class="row"><label>出手速度</label>
      <input type="range" id="p-speed" min="1.5" max="3.5" step="0.01" value="${p.speed}">
      <output id="p-speed-out">${p.speed.toFixed(2)} m/s</output></div>
    <div class="row"><label>出手角度</label>
      <input type="range" id="p-angle" min="-8" max="8" step="0.1" value="${p.angleDeg}">
      <output id="p-angle-out">${p.angleDeg.toFixed(1)}°</output></div>
    <div class="row"><label>旋转方向</label>
      <select id="p-dir">
        <option value="cw">顺时针(右旋)</option>
        <option value="ccw">逆时针(左旋)</option>
        <option value="none">不旋转</option>
      </select></div>
    <div class="row"><label>旋转速率</label>
      <input type="range" id="p-omega" min="0.2" max="2.5" step="0.05" value="${omegaAbs || 1}">
      <output id="p-omega-out">${(omegaAbs || 1).toFixed(2)} rad/s</output></div>
    <h4>当前条件</h4>
    <div class="row"><label>冰面</label><span class="muted" id="p-ice"></span></div>
    <div class="row"><label>刷冰区段</label><span class="muted" id="p-sweeps"></span></div>
    <div class="btnrow">
      <button class="btn" id="btn-throw">🥌 投壶</button>
      <button class="btn secondary" id="btn-reset">重置</button>
    </div>
    <h4>视角</h4>
    <div class="btnrow" style="margin-top:0">
      <button class="btn secondary" id="cam-game">比赛视角</button>
      <button class="btn secondary" id="cam-top">俯视</button>
    </div>
    <h4>碰撞训练(障碍壶)</h4>
    <div class="btnrow" style="margin-top:0">
      <button class="btn secondary" id="btn-place">放置障碍壶</button>
      <button class="btn secondary" id="btn-clear-guards">清除(${state.guards.length})</button>
    </div>
    <div class="muted" style="margin-top:6px;font-size:12px" id="place-tip">点「放置障碍壶」后在冰面点击摆放,最多 8 只。</div>
  `;

  const bind = (id: string, fn: (v: number) => void, out: string, fmt: (v: number) => string) => {
    const inp = el.querySelector<HTMLInputElement>(id)!;
    inp.addEventListener('input', () => {
      const v = parseFloat(inp.value);
      fn(v);
      el.querySelector(out)!.textContent = fmt(v);
    });
  };
  bind('#p-speed', (v) => (p.speed = v), '#p-speed-out', (v) => `${v.toFixed(2)} m/s`);
  bind('#p-angle', (v) => (p.angleDeg = v), '#p-angle-out', (v) => `${v.toFixed(1)}°`);
  bind('#p-omega', (v) => applyDir(), '#p-omega-out', (v) => `${v.toFixed(2)} rad/s`);

  const dirSel = el.querySelector<HTMLSelectElement>('#p-dir')!;
  dirSel.value = dir;
  const applyDir = () => {
    const rate = parseFloat(el.querySelector<HTMLInputElement>('#p-omega')!.value);
    const d = dirSel.value;
    p.omega = d === 'cw' ? rate : d === 'ccw' ? -rate : 0;
  };
  dirSel.addEventListener('change', applyDir);
  applyDir();

  el.querySelector<HTMLInputElement>('#p-player')!.addEventListener('input', (e) => {
    state.player = (e.target as HTMLInputElement).value || '未命名';
  });

  el.querySelector('#p-ice')!.textContent = `${state.ice.tempC.toFixed(1)}℃ · ${PEBBLE_LABEL[state.ice.pebble]}`;
  el.querySelector('#p-sweeps')!.textContent =
    state.sweeps.length === 0
      ? '无(到「刷冰」页设置)'
      : state.sweeps.map((s) => `${s.z0.toFixed(0)}-${s.z1.toFixed(0)}m×${(s.intensity * 100).toFixed(0)}%`).join(', ');

  el.querySelector('#btn-throw')!.addEventListener('click', () => {
    if (running) return;
    scene.clearTrajectories();
    sim = new Simulator(buildInits(), { ice: state.ice, sweeps: state.sweeps });
    angles = sim.stones.map(() => 0);
    liveTraj = [[0, sim.stones[0].x, sim.stones[0].z]];
    nextSample = 0.05;
    acc = 0;
    running = true;
    setButtons(true);
  });

  el.querySelector('#btn-reset')!.addEventListener('click', () => {
    sim = null;
    running = false;
    scene.clearTrajectories();
    showIdleStones();
    hud('');
  });

  el.querySelector('#cam-game')!.addEventListener('click', () => {
    state.camera = 'game';
    scene.setCamera('game');
  });
  el.querySelector('#cam-top')!.addEventListener('click', () => {
    state.camera = 'top';
    scene.setCamera('top');
  });

  const placeBtn = el.querySelector<HTMLButtonElement>('#btn-place')!;
  placeBtn.addEventListener('click', () => {
    placing = !placing;
    placeBtn.textContent = placing ? '点击冰面摆放中…(再点退出)' : '放置障碍壶';
    placeBtn.classList.toggle('warn', placing);
  });
  el.querySelector('#btn-clear-guards')!.addEventListener('click', () => {
    state.guards = [];
    el.querySelector('#btn-clear-guards')!.textContent = '清除(0)';
    if (!running) showIdleStones();
  });

  scene.onClick((cx, cy) => {
    if (!placing || running) return;
    const pt = scene.pickIce(cx, cy);
    if (!pt) return;
    if (pt.z < SHEET.hogZ || pt.z > SHEET.teeZ + 2) {
      toast('障碍壶请摆在前卫线之后、大本营附近');
      return;
    }
    if (state.guards.length >= 8) {
      toast('最多 8 只障碍壶');
      return;
    }
    state.guards.push({ x: pt.x, z: pt.z });
    el.querySelector('#btn-clear-guards')!.textContent = `清除(${state.guards.length})`;
    showIdleStones();
  });

  scene.setCamera(state.camera);
  showIdleStones();
  hud('');
}

export function startThrowLoop(sc: RinkScene): void {
  scene = sc;
  lastTs = performance.now();
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(loop);
}

export function stopThrowLoop(): void {
  cancelAnimationFrame(rafId);
}
