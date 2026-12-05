import { simulate, throwToInit, distToButton, SHEET } from '../physics';
import { state, newZoneId, toast } from '../state';
import { drawSheetSide } from './common';

/** 刷冰页:在侧视冰道上拖动设定刷冰区段与力度,实时预览效果 */
export function renderSweepPage(): void {
  const el = document.getElementById('page-sweep')!;
  el.innerHTML = `
    <div class="panel" style="max-width:980px">
      <h3>刷冰区段设定(在冰道上按住拖动创建区段)</h3>
      <canvas class="plot" id="sweep-canvas" width="940" height="170" style="width:100%;touch-action:none"></canvas>
      <div class="zonelist" id="zone-list"></div>
      <div class="btnrow">
        <button class="btn secondary" id="clear-zones">清空区段</button>
      </div>
      <h4>效果预览(按当前投壶参数即时仿真)</h4>
      <div id="sweep-preview" class="muted"></div>
    </div>
  `;

  const canvas = el.querySelector<HTMLCanvasElement>('#sweep-canvas')!;
  const ctx = canvas.getContext('2d')!;
  let dragStart: number | null = null;
  let dragCur: number | null = null;

  const redraw = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const { pz } = drawSheetSide(ctx, canvas.width, canvas.height);
    // 已设区段
    for (const z of state.sweeps) {
      ctx.fillStyle = `rgba(255,159,43,${0.25 + 0.45 * z.intensity})`;
      ctx.fillRect(pz(z.z0), canvas.height * 0.3, pz(z.z1) - pz(z.z0), canvas.height * 0.4);
      ctx.fillStyle = '#3a2a10';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${(z.intensity * 100).toFixed(0)}%`, (pz(z.z0) + pz(z.z1)) / 2, canvas.height * 0.52);
    }
    // 拖动预览
    if (dragStart !== null && dragCur !== null) {
      const a = Math.min(dragStart, dragCur);
      const b = Math.max(dragStart, dragCur);
      ctx.fillStyle = 'rgba(53,196,220,0.35)';
      ctx.fillRect(a, canvas.height * 0.3, b - a, canvas.height * 0.4);
    }
  };

  const pixOf = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return ((e.clientX - r.left) / r.width) * canvas.width;
  };

  canvas.addEventListener('pointerdown', (e) => {
    dragStart = pixOf(e);
    dragCur = dragStart;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (dragStart !== null) {
      dragCur = pixOf(e);
      redraw();
    }
  });
  canvas.addEventListener('pointerup', () => {
    if (dragStart !== null && dragCur !== null) {
      const { zAt } = drawSheetSide(ctx, canvas.width, canvas.height);
      const z0 = Math.max(0, Math.min(zAt(dragStart), zAt(dragCur)));
      const z1 = Math.min(SHEET.length, Math.max(zAt(dragStart), zAt(dragCur)));
      if (z1 - z0 >= 0.5) {
        state.sweeps.push({ id: newZoneId(), z0, z1, intensity: 0.8 });
        renderList();
      } else {
        toast('区段太短,未创建');
      }
    }
    dragStart = dragCur = null;
    redraw();
  });

  const renderList = () => {
    const box = el.querySelector('#zone-list')!;
    box.innerHTML = '';
    if (state.sweeps.length === 0) {
      box.innerHTML = '<div class="muted">暂无刷冰区段。</div>';
    }
    for (const z of state.sweeps) {
      const item = document.createElement('div');
      item.className = 'zoneitem';
      item.innerHTML = `<span style="min-width:130px">${z.z0.toFixed(1)}m → ${z.z1.toFixed(1)}m</span>`;
      const slider = document.createElement('input');
      slider.type = 'range';
      slider.min = '0.1';
      slider.max = '1';
      slider.step = '0.05';
      slider.value = String(z.intensity);
      const out = document.createElement('span');
      out.style.minWidth = '44px';
      out.textContent = `${(z.intensity * 100).toFixed(0)}%`;
      slider.addEventListener('input', () => {
        z.intensity = parseFloat(slider.value);
        out.textContent = `${(z.intensity * 100).toFixed(0)}%`;
        redraw();
        preview();
      });
      const del = document.createElement('button');
      del.textContent = '✕';
      del.addEventListener('click', () => {
        state.sweeps = state.sweeps.filter((s) => s.id !== z.id);
        renderList();
      });
      item.append(slider, out, del);
      box.appendChild(item);
    }
    redraw();
    preview();
  };

  const preview = () => {
    const init = [throwToInit(state.throwParams)];
    const swept = simulate(init, { ice: state.ice, sweeps: state.sweeps });
    const unswept = simulate(init, { ice: state.ice, sweeps: [] });
    const fs = swept.finals[0];
    const fu = unswept.finals[0];
    const extra = fs.z - fu.z;
    el.querySelector('#sweep-preview')!.innerHTML =
      `无刷冰:停在 z=${fu.z.toFixed(2)}m,横向 ${fu.x.toFixed(2)}m,距圆心 ${distToButton(fu.x, fu.z).toFixed(2)}m<br>` +
      `有刷冰:停在 z=${fs.z.toFixed(2)}m,横向 ${fs.x.toFixed(2)}m,距圆心 ${distToButton(fs.x, fs.z).toFixed(2)}m<br>` +
      `→ 刷冰让壶 <b class="${extra >= 0 ? 'ok' : 'bad'}">${extra >= 0 ? '更远' : '更近'} ${Math.abs(extra).toFixed(2)}m</b>,` +
      `横向偏差 <b class="ok">${Math.abs(fu.x).toFixed(2)} → ${Math.abs(fs.x).toFixed(2)}m(更直)</b>`;
  };

  el.querySelector('#clear-zones')!.addEventListener('click', () => {
    state.sweeps = [];
    renderList();
  });

  renderList();
}
