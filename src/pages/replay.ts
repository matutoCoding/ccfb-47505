import { SHEET, type TrajSample } from '../physics';
import { getAllThrows, type ThrowRecord } from '../db';
import { drawSheetTopDown } from './common';

let rafId = 0;
let playing = false;
let curT = 0;
let rec: ThrowRecord | null = null;

/** 轨迹回放页:刷冰前后轨迹叠加对比(2D 俯视动画) */
export function renderReplayPage(): void {
  stopReplay();
  const el = document.getElementById('page-replay')!;
  el.innerHTML = `
    <div class="layout">
      <div class="panel" style="width:340px">
        <h3>选择记录</h3>
        <div class="row"><label>投壶记录</label><select id="replay-sel"></select></div>
        <div class="legend">
          <span><i style="background:#35c4dc"></i>实际(刷冰)</span>
          <span><i style="background:#ff9f43"></i>无刷冰对照</span>
        </div>
        <div class="btnrow">
          <button class="btn" id="replay-play">▶ 播放</button>
        </div>
        <div class="row" style="margin-top:12px"><label>进度</label>
          <input type="range" id="replay-scrub" min="0" max="100" step="0.1" value="0">
          <output id="replay-time">0.0s</output></div>
        <h4>对比结果</h4>
        <div id="replay-stats" class="muted"></div>
      </div>
      <canvas class="plot" id="replay-canvas" width="430" height="860" style="height:calc(100vh - 130px)"></canvas>
    </div>
  `;

  const sel = el.querySelector<HTMLSelectElement>('#replay-sel')!;
  const canvas = el.querySelector<HTMLCanvasElement>('#replay-canvas')!;
  const ctx = canvas.getContext('2d')!;
  const scrub = el.querySelector<HTMLInputElement>('#replay-scrub')!;
  const timeOut = el.querySelector<HTMLOutputElement>('#replay-time')!;
  const playBtn = el.querySelector<HTMLButtonElement>('#replay-play')!;

  let records: ThrowRecord[] = [];
  let maxT = 1;
  let lastTs = 0;

  const posAt = (traj: TrajSample[], t: number): { x: number; z: number } => {
    if (traj.length === 0) return { x: 0, z: 0 };
    if (t <= traj[0][0]) return { x: traj[0][1], z: traj[0][2] };
    for (let i = 1; i < traj.length; i++) {
      if (traj[i][0] >= t) {
        const [t0, x0, z0] = traj[i - 1];
        const [t1, x1, z1] = traj[i];
        const k = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
        return { x: x0 + (x1 - x0) * k, z: z0 + (z1 - z0) * k };
      }
    }
    const last = traj[traj.length - 1];
    return { x: last[1], z: last[2] };
  };

  const draw = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#0c1722';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const { px, pz } = drawSheetTopDown(ctx, canvas.width, canvas.height);
    if (!rec || !rec.trajSwept || !rec.trajUnswept) return;

    const drawTraj = (traj: TrajSample[], color: string, upToT: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      let started = false;
      for (const [t, x, z] of traj) {
        if (t > upToT) break;
        if (!started) {
          ctx.moveTo(px(x), pz(z));
          started = true;
        } else ctx.lineTo(px(x), pz(z));
      }
      ctx.stroke();
    };
    const drawStone = (traj: TrajSample[], color: string) => {
      const p = posAt(traj, curT);
      const r = SHEET.stoneRadius * ((canvas.width - 28) / SHEET.width);
      ctx.beginPath();
      ctx.arc(px(p.x), pz(p.z), r, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#0c1722';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    };
    drawTraj(rec.trajUnswept, '#ff9f43', curT);
    drawTraj(rec.trajSwept, '#35c4dc', curT);
    drawStone(rec.trajUnswept, '#ff9f43');
    drawStone(rec.trajSwept, '#35c4dc');
    timeOut.textContent = `${curT.toFixed(1)}s`;
  };

  const tick = (ts: number) => {
    rafId = requestAnimationFrame(tick);
    const dt = (ts - lastTs) / 1000;
    lastTs = ts;
    if (playing) {
      curT += dt;
      if (curT >= maxT) {
        curT = maxT;
        playing = false;
        playBtn.textContent = '▶ 播放';
      }
      scrub.value = String((curT / maxT) * 100);
    }
    draw();
  };

  const loadRecord = (r: ThrowRecord) => {
    rec = r;
    curT = 0;
    playing = false;
    playBtn.textContent = '▶ 播放';
    const tS = r.trajSwept?.[r.trajSwept.length - 1]?.[0] ?? 0;
    const tU = r.trajUnswept?.[r.trajUnswept.length - 1]?.[0] ?? 0;
    maxT = Math.max(tS, tU, 0.1);
    const extra = r.swept.travel - r.unswept.travel;
    el.querySelector('#replay-stats')!.innerHTML =
      `队员 ${r.player} · ${new Date(r.ts).toLocaleString()}<br>` +
      `速度 ${r.params.speed.toFixed(2)}m/s · 角度 ${r.params.angleDeg.toFixed(1)}° · ω ${r.params.omega.toFixed(1)}rad/s<br>` +
      `刷冰 ${r.sweeps.length} 段 → 远 <b class="ok">${extra >= 0 ? '+' : ''}${extra.toFixed(2)}m</b>,` +
      `横向 <b class="ok">${Math.abs(r.unswept.x).toFixed(2)} → ${Math.abs(r.swept.x).toFixed(2)}m</b><br>` +
      `距圆心 ${r.unswept.dist.toFixed(2)}m → ${r.swept.dist.toFixed(2)}m`;
    draw();
  };

  getAllThrows().then((all) => {
    records = all.filter((r) => r.tag === 'manual' && r.trajSwept && r.trajUnswept).sort((a, b) => b.ts - a.ts);
    sel.innerHTML = records.length
      ? records
          .map(
            (r, i) =>
              `<option value="${i}">${r.player} · ${new Date(r.ts).toLocaleString()} · 距圆心${r.swept.dist.toFixed(2)}m</option>`,
          )
          .join('')
      : '<option value="-1">(暂无手动投壶记录,先到「投壶」页投几壶)</option>';
    if (records.length) loadRecord(records[0]);
  });

  sel.addEventListener('change', () => {
    const i = parseInt(sel.value, 10);
    if (i >= 0 && records[i]) loadRecord(records[i]);
  });
  playBtn.addEventListener('click', () => {
    if (curT >= maxT) curT = 0;
    playing = !playing;
    playBtn.textContent = playing ? '⏸ 暂停' : '▶ 播放';
  });
  scrub.addEventListener('input', () => {
    curT = (parseFloat(scrub.value) / 100) * maxT;
    draw();
  });

  lastTs = performance.now();
  rafId = requestAnimationFrame(tick);
}

export function stopReplay(): void {
  cancelAnimationFrame(rafId);
  playing = false;
}
