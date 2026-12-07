/** 页面 3：刷冰 —— 区段/力度拖拽设定、刷冰前后轨迹叠加对比、力度-趋势曲线 */
import { el, card, sliderRow, toast } from './ui';
import type { AppContext, PanelCleanup } from './context';
import type { SweepZone } from '../sim/types';
import { RINK } from '../sim/rink';
import { runSimulation, runSweepPair, deliveryToInit, scalePlanIntensity } from '../sim/physics';
import { idb } from '../db/idb';

/* SVG 编辑器坐标映射（viewBox 320×560，与 CSS 宽高比一致） */
const VB_W = 320;
const VB_H = 560;
const Y_TOP = 26;
const Y_BOT = 534;
const TRACK_X = 130;
const TRACK_W = 62;
const KNOB_X0 = 212;
const KNOB_SPAN = 74;

const yOfZ = (z: number) => Y_BOT - (z / RINK.length) * (Y_BOT - Y_TOP);
const zOfY = (y: number) => ((Y_BOT - y) / (Y_BOT - Y_TOP)) * RINK.length;
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface TrendPoint {
  k: number;
  stopZ: number;
  curlAbs: number;
}

export function mountSweepPanel(root: HTMLElement, ctx: AppContext): PanelCleanup {
  const { state, arena } = ctx;
  let persistTimer = 0;
  let trendTimer = 0;
  let zoneSeq = state.plan.zones.length + 1;

  const persistPlan = () => {
    window.clearTimeout(persistTimer);
    persistTimer = window.setTimeout(() => void idb.setKV('plan', state.plan), 350);
  };
  const syncArena = () => arena.setZones(state.plan.zones);

  /* ---------------- SVG 编辑器 ---------------- */
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg') as SVGSVGElement;
  svg.setAttribute('viewBox', `0 0 ${VB_W} ${VB_H}`);
  svg.setAttribute('class', 'sweep-svg');
  svg.style.width = '100%';
  svg.style.height = 'auto';
  svg.style.display = 'block';

  // 静态轨道与场地标线
  const staticLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  staticLayer.innerHTML = `
    <rect x="${TRACK_X}" y="${Y_TOP}" width="${TRACK_W}" height="${Y_BOT - Y_TOP}" rx="10" fill="#0d1730" stroke="#26365c" stroke-width="1.5"/>
    <line x1="${TRACK_X + TRACK_W / 2}" y1="${Y_TOP}" x2="${TRACK_X + TRACK_W / 2}" y2="${Y_BOT}" stroke="#223055" stroke-width="1" stroke-dasharray="4 5"/>
  `;
  const marks: [number, string, string][] = [
    [RINK.teeZ, 'Tee 营心', '#fde68a'],
    [RINK.hogZ, '远端 Hog', '#fca5a5'],
    [RINK.backZ, '底线', '#fca5a5'],
    [RINK.nearHogZ, '近端 Hog', '#fca5a5'],
    [RINK.hackZ, 'Hack', '#94a3b8'],
  ];
  for (const [z, label, color] of marks) {
    const y = yOfZ(z);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', String(TRACK_X - 8));
    line.setAttribute('x2', String(TRACK_X + TRACK_W + 8));
    line.setAttribute('y1', String(y));
    line.setAttribute('y2', String(y));
    line.setAttribute('stroke', color);
    line.setAttribute('stroke-width', '1.4');
    line.setAttribute('opacity', '0.75');
    staticLayer.appendChild(line);
    const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    txt.setAttribute('x', '6');
    txt.setAttribute('y', String(y + 3.5));
    txt.setAttribute('font-size', '10.5');
    txt.setAttribute('fill', color);
    txt.textContent = label;
    staticLayer.appendChild(txt);
  }
  const topTxt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  topTxt.setAttribute('x', String(TRACK_X + TRACK_W / 2));
  topTxt.setAttribute('y', String(Y_TOP - 8));
  topTxt.setAttribute('text-anchor', 'middle');
  topTxt.setAttribute('font-size', '11');
  topTxt.setAttribute('fill', '#7dd3fc');
  topTxt.textContent = '远端大本营 ↑';
  staticLayer.appendChild(topTxt);
  const botTxt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  botTxt.setAttribute('x', String(TRACK_X + TRACK_W / 2));
  botTxt.setAttribute('y', String(Y_BOT + 18));
  botTxt.setAttribute('text-anchor', 'middle');
  botTxt.setAttribute('font-size', '11');
  botTxt.setAttribute('fill', '#94a3b8');
  botTxt.textContent = '投壶端 ↓';
  staticLayer.appendChild(botTxt);
  svg.appendChild(staticLayer);

  const zoneLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  svg.appendChild(zoneLayer);

  const listWrap = el('div', { class: 'zone-list' });

  function drawZones(): void {
    zoneLayer.replaceChildren();
    state.plan.zones.forEach((z, idx) => {
      const lo = Math.min(z.zLow, z.zHigh);
      const hi = Math.max(z.zLow, z.zHigh);
      const yHi = yOfZ(hi);
      const yLo = yOfZ(lo);
      const cy = (yHi + yLo) / 2;
      const i = clamp(z.intensity, 0, 1);
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('data-zone-id', z.id);

      const body = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      body.setAttribute('x', String(TRACK_X + 4));
      body.setAttribute('y', String(yHi));
      body.setAttribute('width', String(TRACK_W - 8));
      body.setAttribute('height', String(Math.max(8, yLo - yHi)));
      body.setAttribute('rx', '7');
      body.setAttribute('fill', `rgba(34,211,238,${0.1 + 0.32 * i})`);
      body.setAttribute('stroke', '#22d3ee');
      body.setAttribute('stroke-width', '1.6');
      body.setAttribute('data-role', 'move');
      body.style.cursor = 'grab';
      g.appendChild(body);

      const name = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      name.setAttribute('x', String(TRACK_X + TRACK_W / 2));
      name.setAttribute('y', String(cy + 4));
      name.setAttribute('text-anchor', 'middle');
      name.setAttribute('font-size', '10.5');
      name.setAttribute('fill', '#cffafe');
      name.setAttribute('pointer-events', 'none');
      name.textContent = `区段${idx + 1}`;
      g.appendChild(name);

      const mkHandle = (y: number, role: string) => {
        const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        r.setAttribute('x', String(TRACK_X - 6));
        r.setAttribute('y', String(y - 6));
        r.setAttribute('width', String(TRACK_W + 12));
        r.setAttribute('height', '12');
        r.setAttribute('rx', '5');
        r.setAttribute('fill', '#67e8f9');
        r.setAttribute('stroke', '#0e7490');
        r.setAttribute('stroke-width', '1');
        r.setAttribute('data-role', role);
        r.style.cursor = 'ns-resize';
        return r;
      };
      g.appendChild(mkHandle(yHi, 'edge-high'));
      g.appendChild(mkHandle(yLo, 'edge-low'));

      // 力度拖动轨道 + 旋钮（横向拖动）
      const track = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      track.setAttribute('x1', String(KNOB_X0));
      track.setAttribute('x2', String(KNOB_X0 + KNOB_SPAN));
      track.setAttribute('y1', String(cy));
      track.setAttribute('y2', String(cy));
      track.setAttribute('stroke', '#2b3b5e');
      track.setAttribute('stroke-width', '5');
      track.setAttribute('stroke-linecap', 'round');
      g.appendChild(track);
      const pct = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      pct.setAttribute('x', String(KNOB_X0 + KNOB_SPAN / 2));
      pct.setAttribute('y', String(cy - 12));
      pct.setAttribute('text-anchor', 'middle');
      pct.setAttribute('font-size', '11');
      pct.setAttribute('fill', '#f0abfc');
      pct.setAttribute('pointer-events', 'none');
      pct.textContent = `${Math.round(i * 100)}%`;
      g.appendChild(pct);
      const knob = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      knob.setAttribute('cx', String(KNOB_X0 + i * KNOB_SPAN));
      knob.setAttribute('cy', String(cy));
      knob.setAttribute('r', '9');
      knob.setAttribute('fill', '#f0abfc');
      knob.setAttribute('stroke', '#ffffff');
      knob.setAttribute('stroke-width', '1.6');
      knob.setAttribute('data-role', 'intensity');
      knob.style.cursor = 'ew-resize';
      g.appendChild(knob);

      zoneLayer.appendChild(g);
    });
  }

  function svgCoords(e: PointerEvent): { sx: number; sy: number } {
    const rect = svg.getBoundingClientRect();
    return {
      sx: ((e.clientX - rect.left) / rect.width) * VB_W,
      sy: ((e.clientY - rect.top) / rect.height) * VB_H,
    };
  }

  let drag: { id: string; role: string; startSy: number; startSx: number; lo: number; hi: number } | null = null;
  svg.addEventListener('pointerdown', (e) => {
    const target = e.target as Element;
    const zoneEl = target.closest('[data-zone-id]') as Element | null;
    if (!zoneEl) return;
    const id = zoneEl.getAttribute('data-zone-id')!;
    const role = target.getAttribute('data-role') ?? 'move';
    const z = state.plan.zones.find((zz) => zz.id === id);
    if (!z) return;
    const { sx, sy } = svgCoords(e);
    drag = { id, role, startSy: sy, startSx: sx, lo: Math.min(z.zLow, z.zHigh), hi: Math.max(z.zLow, z.zHigh) };
    try { svg.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    e.preventDefault();
  });
  svg.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const z = state.plan.zones.find((zz) => zz.id === drag!.id);
    if (!z) return;
    const { sx, sy } = svgCoords(e);
    if (drag.role === 'edge-high') {
      z.zHigh = r1(clamp(zOfY(sy), drag.lo + 1.2, 43.6));
    } else if (drag.role === 'edge-low') {
      z.zLow = r1(clamp(zOfY(sy), 0.3, drag.hi - 1.2));
    } else if (drag.role === 'move') {
      const dz = zOfY(sy) - zOfY(drag.startSy);
      const len = drag.hi - drag.lo;
      const newLo = clamp(drag.lo + dz, 0.3, 43.6 - len);
      z.zLow = r1(newLo);
      z.zHigh = r1(newLo + len);
    } else if (drag.role === 'intensity') {
      z.intensity = r2(clamp((sx - KNOB_X0) / KNOB_SPAN, 0, 1));
    }
    drawZones();
    syncZoneInputs();
    syncArena();
    scheduleTrend();
    persistPlan();
  });
  const endDrag = () => { drag = null; };
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);

  /* ---------------- 区段列表（精确滑块） ---------------- */
  function buildZoneList(): void {
    listWrap.replaceChildren();
    state.plan.zones.forEach((z, idx) => {
      const loRow = sliderRow({
        label: `区段${idx + 1} 起点 z（靠投壶端）`, min: 0, max: 45.7, step: 0.1, value: z.zLow, unit: ' m', decimals: 1,
        onInput: (v) => { z.zLow = r1(Math.min(v, z.zHigh - 1.2)); drawZones(); syncArena(); scheduleTrend(); persistPlan(); },
      });
      const hiRow = sliderRow({
        label: `区段${idx + 1} 终点 z（靠大本营）`, min: 0, max: 45.7, step: 0.1, value: z.zHigh, unit: ' m', decimals: 1,
        onInput: (v) => { z.zHigh = r1(Math.max(v, z.zLow + 1.2)); drawZones(); syncArena(); scheduleTrend(); persistPlan(); },
      });
      const intRow = sliderRow({
        label: `区段${idx + 1} 刷冰力度`, min: 0, max: 1, step: 0.01, value: z.intensity,
        unit: '', decimals: 2, accent: '#f0abfc',
        onInput: (v) => { z.intensity = r2(v); intPct.textContent = `${Math.round(v * 100)}%`; drawZones(); syncArena(); scheduleTrend(); persistPlan(); },
      });
      const intPct = intRow.valueLabel;
      intPct.textContent = `${Math.round(z.intensity * 100)}%`;
      const del = el('button', { type: 'button', class: 'btn btn-danger-ghost btn-sm', textContent: '删除该区段' });
      del.addEventListener('click', () => {
        state.plan.zones = state.plan.zones.filter((zz) => zz.id !== z.id);
        drawZones(); buildZoneList(); syncArena(); scheduleTrend(); persistPlan();
      });
      listWrap.appendChild(el('div', { class: 'zone-card' }, [
        el('div', { class: 'zone-card-head' }, [el('b', {}, `刷冰区段 ${idx + 1}`), del]),
        loRow.root, hiRow.root, intRow.root,
      ]));
    });
  }

  function syncZoneInputs(): void {
    // SVG 拖拽后把列表滑块值同步（列表可能尚未构建或数量一致）
    const cards = listWrap.querySelectorAll('.zone-card');
    state.plan.zones.forEach((z, i) => {
      const card = cards[i] as HTMLElement | undefined;
      if (!card) return;
      const inputs = card.querySelectorAll('input[type=range]') as NodeListOf<HTMLInputElement>;
      if (inputs.length >= 3) {
        inputs[0].value = String(z.zLow);
        inputs[1].value = String(z.zHigh);
        inputs[2].value = String(z.intensity);
        const labels = card.querySelectorAll('.slider-value');
        if (labels[0]) labels[0].textContent = `${z.zLow.toFixed(1)} m`;
        if (labels[1]) labels[1].textContent = `${z.zHigh.toFixed(1)} m`;
        if (labels[2]) labels[2].textContent = `${Math.round(z.intensity * 100)}%`;
      }
    });
  }

  const enableCheck = el('input', { type: 'checkbox', checked: state.plan.enabled }) as HTMLInputElement;
  enableCheck.addEventListener('change', () => {
    state.plan.enabled = enableCheck.checked;
    syncArena();
    persistPlan();
    toast(state.plan.enabled ? '刷冰方案已启用' : '刷冰方案已停用（投壶将按无刷冰计算）');
  });

  const addBtn = el('button', {
    type: 'button', class: 'btn btn-soft btn-block',
    onclick: () => {
      const z: SweepZone = { id: `zone-${zoneSeq++}`, zLow: 18, zHigh: 30, intensity: 0.7 };
      state.plan.zones.push(z);
      drawZones(); buildZoneList(); syncArena(); scheduleTrend(); persistPlan();
    },
  }, '＋ 添加刷冰区段');

  const presetRow = el('div', { class: 'btn-row wrap' });
  const presets: [string, SweepZone[]][] = [
    ['标准末段刷冰', [{ id: 'p1', zLow: 29, zHigh: 42.5, intensity: 0.85 }]],
    ['全程刷冰', [{ id: 'p2', zLow: 6, zHigh: 43, intensity: 0.7 }]],
    ['中段刷冰', [{ id: 'p3', zLow: 14, zHigh: 28, intensity: 0.8 }]],
    ['双区段', [
      { id: 'p4a', zLow: 12, zHigh: 22, intensity: 0.6 },
      { id: 'p4b', zLow: 30, zHigh: 42, intensity: 0.9 },
    ]],
  ];
  for (const [name, zones] of presets) {
    presetRow.appendChild(el('button', {
      type: 'button', class: 'btn btn-soft btn-sm',
      onclick: () => {
        state.plan.zones = zones.map((z) => ({ ...z, id: `preset-${z.id}-${zoneSeq++}` }));
        state.plan.enabled = true;
        enableCheck.checked = true;
        drawZones(); buildZoneList(); syncArena(); scheduleTrend(); persistPlan();
        toast(`已应用预设：${name}`, 'ok');
      },
    }, name));
  }

  /* ---------------- 对比运行 ---------------- */
  const compareOut = el('div', { class: 'compare-output' }, el('p', { class: 'empty-hint' }, '设定区段后点击下方按钮，3D 冰场将叠加显示无刷冰（红虚线）与刷冰后（青色实线）两条轨迹。'));

  function runCompare(): void {
    if (!state.plan.zones.length) {
      toast('请先添加至少一个刷冰区段', 'warn');
      return;
    }
    const pair = runSweepPair(state.ice, state.delivery, state.plan);
    const toPts = (t: [number, number, number, number][]) => t.map((p) => ({ x: p[1], z: p[2] }));
    ctx.arena.clearAllDynamic();
    ctx.arena.setZones(state.plan.zones);
    ctx.arena.setOverlay([
      { key: 'no-sweep', color: 0xf87171, points: toPts(pair.noSweep.paths.delivered), dashed: true, opacity: 0.95 },
      { key: 'swept', color: 0x22d3ee, points: toPts(pair.swept.paths.delivered), opacity: 0.98, lineWidth: 4 },
    ]);
    const n = pair.noSweep.result;
    const s = pair.swept.result;
    const gainZ = s.stopZ - n.stopZ;
    const gainLen = s.pathLength - n.pathLength;
    const curlN = Math.abs(n.curlDrift);
    const curlS = Math.abs(s.curlDrift);
    const curlReducePct = curlN > 1e-6 ? ((curlN - curlS) / curlN) * 100 : 0;
    ctx.setLegend(`
      <div class="legend-item"><i class="legend-line" style="background:#f87171;background-image:repeating-linear-gradient(90deg,#f87171 0 8px,transparent 8px 14px)"></i>无刷冰轨迹（停 z=${n.stopZ.toFixed(1)}m）</div>
      <div class="legend-item"><i class="legend-line" style="background:#22d3ee"></i>刷冰后轨迹（停 z=${s.stopZ.toFixed(1)}m）</div>
    `);
    compareOut.replaceChildren(
      el('div', { class: 'compare-metrics' }, [
        metricBox('停点纵移（更远）', `${gainZ >= 0 ? '+' : ''}${gainZ.toFixed(2)} m`, gainZ >= 0 ? 'ok' : 'warn'),
        metricBox('轨迹长度增加', `${gainLen >= 0 ? '+' : ''}${gainLen.toFixed(2)} m`, gainLen >= 0 ? 'ok' : 'warn'),
        metricBox('弧线弯度变化', `${curlReducePct >= 0 ? '减小 ' : '增大 '}${Math.abs(curlReducePct).toFixed(0)}%`, curlReducePct >= 0 ? 'ok' : 'warn'),
      ]),
      el('div', { class: 'compare-table' }, [
        compareRow('指标', '无刷冰', '刷冰后'),
        compareRow('落点分区', n.zoneLabel, s.zoneLabel),
        compareRow('距营心', `${n.distToTee.toFixed(2)} m`, `${s.distToTee.toFixed(2)} m`),
        compareRow('过 Tee 弯出', `${n.curlDrift.toFixed(2)} m`, `${s.curlDrift.toFixed(2)} m`),
        compareRow('滑行时长', `${n.duration.toFixed(1)} s`, `${s.duration.toFixed(1)} s`),
      ]),
      el('div', { class: 'field-hint' }, '趋势判定：刷冰降低区段内摩擦 → 壶走得更远；抑制非对称摩擦弧线 → 轨迹更直。该配对结果也会随投壶对比存档。'),
    );
    toast('刷冰前后对比轨迹已叠加到 3D 冰场', 'ok');
  }

  const runCompareBtn = el('button', { type: 'button', class: 'btn btn-primary btn-lg btn-block', onclick: runCompare }, '▶ 运行刷冰前后叠加对比');

  /* ---------------- 趋势曲线 ---------------- */
  const chartCanvas = el('canvas', { class: 'trend-canvas', width: 640, height: 420 }) as HTMLCanvasElement;
  const chartHint = el('div', { class: 'field-hint' }, '按当前出手参数与冰况，将方案内所有区段力度从 0 扫到 100%（11 次仿真）。');

  function scheduleTrend(): void {
    window.clearTimeout(trendTimer);
    trendTimer = window.setTimeout(drawTrend, 260);
  }

  function drawTrend(): void {
    const data: TrendPoint[] = [];
    const init = deliveryToInit(state.delivery);
    const aim = { angleDeg: state.delivery.angleDeg, startX: state.delivery.startX };
    for (let k = 0; k <= 1.0001; k += 0.1) {
      const planK = scalePlanIntensity(state.plan, Math.round(k * 10) / 10);
      const out = runSimulation(state.ice, planK, [deliveryToInit(state.delivery)], aim);
      data.push({ k: Math.round(k * 10) / 10, stopZ: out.result.stopZ, curlAbs: Math.abs(out.result.curlDrift) });
    }
    paintTrend(chartCanvas, data);
  }

  /* ---------------- 组装 ---------------- */
  root.append(
    card('刷冰区段与力度（拖拽设定）',
      el('label', { class: 'check-row' }, [enableCheck, el('span', {}, '启用刷冰方案（关闭后投壶按无刷冰计算）')]),
      el('div', { class: 'svg-wrap' }, [svg]),
      el('div', { class: 'field-hint' }, '拖动青色块上下边缘调整区段起止；拖动块体移动整段；右侧粉色旋钮左右拖动调整力度；也可用下方滑块精确输入。'),
      addBtn,
      presetRow,
      listWrap,
    ),
    card('刷冰前后轨迹叠加对比', runCompareBtn, compareOut),
    card('刷冰力度 → 更远 / 更直 趋势曲线', chartCanvas, chartHint),
    card('去投壶验证',
      el('button', {
        type: 'button', class: 'btn btn-primary btn-block',
        onclick: () => ctx.navigate('delivery'),
      }, '用当前刷冰方案去投壶 →'),
    ),
  );

  drawZones();
  buildZoneList();
  syncArena();
  scheduleTrend();

  return () => {
    window.clearTimeout(persistTimer);
    window.clearTimeout(trendTimer);
  };
}

/* ---------------- 小部件 ---------------- */

function metricBox(label: string, value: string, tone: 'ok' | 'warn'): HTMLElement {
  return el('div', { class: `metric-box metric-${tone}` }, [
    el('div', { class: 'metric-box-k' }, label),
    el('div', { class: 'metric-box-v' }, value),
  ]);
}

function compareRow(a: string, b: string, c: string): HTMLElement {
  return el('div', { class: 'compare-row' }, [el('span', {}, a), el('span', {}, b), el('span', {}, c)]);
}

/** 绘制双图：上=停点 z 随力度，下=|弯出量| 随力度 */
function paintTrend(canvas: HTMLCanvasElement, data: TrendPoint[]): void {
  const ctx2d = canvas.getContext('2d')!;
  const W = canvas.width;
  const H = canvas.height;
  ctx2d.clearRect(0, 0, W, H);
  ctx2d.fillStyle = '#0b1428';
  roundRect(ctx2d, 0, 0, W, H, 14);
  ctx2d.fill();

  const padL = 64;
  const padR = 24;
  const plotW = W - padL - padR;
  const topH = 170;
  const botY0 = 250;
  const botH = 140;

  drawPlot({
    ctx: ctx2d, x0: padL, y0: 24, w: plotW, h: topH,
    data, yKey: 'stopZ', color: '#22d3ee',
    title: '停点纵向位置 z (m) —— 随刷冰力度增大而增大 = 走得更远',
    yMin: Math.min(RINK.hogZ + 2, ...data.map((d) => d.stopZ)) - 1,
    yMax: Math.max(RINK.teeZ + 4, ...data.map((d) => d.stopZ)) + 1,
    refLines: [{ y: RINK.teeZ, color: 'rgba(253,230,138,0.7)', label: 'Tee 40.8' }, { y: RINK.backZ, color: 'rgba(248,113,113,0.6)', label: '底线 42.7' }],
  });
  drawPlot({
    ctx: ctx2d, x0: padL, y0: botY0, w: plotW, h: botH,
    data, yKey: 'curlAbs', color: '#f0abfc',
    title: '横向弧线弯出量 |curl| (m) —— 随力度增大而减小 = 更直',
    yMin: 0,
    yMax: Math.max(0.4, ...data.map((d) => d.curlAbs)) * 1.15,
    refLines: [],
    xLabel: '刷冰力度 →',
  });
}

interface PlotOpts {
  ctx: CanvasRenderingContext2D;
  x0: number; y0: number; w: number; h: number;
  data: TrendPoint[];
  yKey: 'stopZ' | 'curlAbs';
  color: string;
  title: string;
  yMin: number; yMax: number;
  refLines: { y: number; color: string; label: string }[];
  xLabel?: string;
}

function drawPlot(o: PlotOpts): void {
  const { ctx, x0, y0, w, h, data } = o;
  const xOf = (k: number) => x0 + (k / 1) * w;
  const yOf = (v: number) => y0 + h - ((v - o.yMin) / (o.yMax - o.yMin || 1)) * h;

  ctx.font = '13px "Microsoft YaHei", sans-serif';
  ctx.fillStyle = '#cbd5e1';
  ctx.textAlign = 'left';
  ctx.fillText(o.title, x0, y0 - 8);

  // 网格 + y 轴刻度
  ctx.strokeStyle = 'rgba(148,163,184,0.18)';
  ctx.fillStyle = '#8fa3c8';
  ctx.lineWidth = 1;
  for (let g = 0; g <= 4; g++) {
    const v = o.yMin + ((o.yMax - o.yMin) * g) / 4;
    const y = yOf(v);
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + w, y); ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(v.toFixed(o.yKey === 'stopZ' ? 1 : 2), x0 - 8, y + 4);
  }
  // x 轴刻度
  ctx.textAlign = 'center';
  for (let k = 0; k <= 10; k += 2) {
    const x = xOf(k / 10);
    ctx.fillText(`${k * 10}%`, x, y0 + h + 18);
  }
  if (o.xLabel) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(o.xLabel, x0 + w / 2, y0 + h + 40);
  }

  // 参考线
  for (const rf of o.refLines) {
    const y = yOf(rf.y);
    ctx.strokeStyle = rf.color;
    ctx.setLineDash([6, 5]);
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + w, y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.textAlign = 'left';
    ctx.fillStyle = rf.color;
    ctx.fillText(rf.label, x0 + 8, y - 5);
  }

  // 折线
  ctx.strokeStyle = o.color;
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  data.forEach((d, i) => {
    const x = xOf(d.k);
    const y = yOf(d[o.yKey]);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
  // 数据点
  for (const d of data) {
    ctx.fillStyle = o.color;
    ctx.beginPath();
    ctx.arc(xOf(d.k), yOf(d[o.yKey]), 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0b1428';
    ctx.beginPath();
    ctx.arc(xOf(d.k), yOf(d[o.yKey]), 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
