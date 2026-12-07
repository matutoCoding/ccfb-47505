/** 页面 1：冰场 —— 冰温与点冰颗粒状态录入，实时反映到 3D 冰面与物理参数 */
import { el, card, sliderRow, toast } from './ui';
import type { AppContext, PanelCleanup } from './context';
import { DEFAULT_ICE, RINK, HOUSE_R } from '../sim/rink';
import { iceMu, iceCurlFactor } from '../sim/physics';
import { idb } from '../db/idb';

const PRESETS: { name: string; ice: { tempC: number; pebbleDensity: number; pebbleSize: number }; desc: string }[] = [
  { name: '标准训练冰', ice: { ...DEFAULT_ICE }, desc: '-4.5℃ · 标准点冰' },
  { name: '冷硬快冰', ice: { tempC: -9, pebbleDensity: 0.25, pebbleSize: 0.25 }, desc: '-9℃ · 稀疏细颗粒' },
  { name: '暖软慢冰', ice: { tempC: -2.5, pebbleDensity: 0.85, pebbleSize: 0.8 }, desc: '-2.5℃ · 密集粗颗粒' },
];

export function mountIcePanel(root: HTMLElement, ctx: AppContext): PanelCleanup {
  const { state, arena } = ctx;
  let texTimer = 0;
  let saveTimer = 0;

  const muReadout = el('div', { class: 'readout-grid' });
  const distReadout = el('div', { class: 'readout-line' });

  function refreshReadouts(): void {
    const mu = iceMu(state.ice);
    const curlF = iceCurlFactor(state.ice);
    const v = state.delivery.speed;
    const dStop = (v * v) / (2 * mu * 9.81);
    const stopZ = RINK.releaseZ + dStop;
    const muItems = [
      ['等效摩擦系数 μ', mu.toFixed(4)],
      ['摩擦减速度', `${(mu * 9.81).toFixed(3)} m/s²`],
      ['弧线强度系数', `×${curlF.toFixed(2)}`],
    ];
    muReadout.replaceChildren(
      ...muItems.map(([k, v2]) =>
        el('div', { class: 'readout-item' }, [el('div', { class: 'readout-k' }, k), el('div', { class: 'readout-v' }, v2)]),
      ),
    );
    const zone =
      stopZ < RINK.hogZ ? '预计停在 Hog 线前（hog 风险）'
      : stopZ > RINK.backZ ? '预计越过底线（out 风险）'
      : Math.abs(stopZ - RINK.teeZ) <= HOUSE_R.twelve ? '预计落在大本营范围内'
      : '预计停在营外';
    distReadout.innerHTML = '';
    distReadout.append(
      el('span', { class: 'readout-k' }, `按当前出手速度 ${v.toFixed(2)} m/s（不计弧线/刷冰）：`),
      el('b', { class: 'readout-v-inline' }, `理论滑行 ${dStop.toFixed(1)} m，停点 z≈${stopZ.toFixed(1)} m`),
      el('span', { class: 'field-hint' }, zone),
    );
  }

  function applyIce(): void {
    window.clearTimeout(texTimer);
    texTimer = window.setTimeout(() => arena.setIce({ ...state.ice }), 160);
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      void idb.setKV('ice', state.ice);
    }, 500);
    refreshReadouts();
  }

  const tempRow = sliderRow({
    label: '冰面温度', min: -12, max: -2, step: 0.5, value: state.ice.tempC, unit: ' ℃', decimals: 1,
    hint: '规程常见 -12 ~ -2℃；冰越暖表面越软、摩擦越大',
    onInput: (v) => { state.ice.tempC = v; applyIce(); },
  });
  const densityRow = sliderRow({
    label: '点冰颗粒密度', min: 0, max: 1, step: 0.01, value: state.ice.pebbleDensity,
    unit: '', decimals: 2, accent: '#22d3ee',
    hint: 'Pebble 喷水凝结颗粒的疏密；越密摩擦与弧线越强',
    onInput: (v) => { state.ice.pebbleDensity = v; densityPct.valueLabel.textContent = `${Math.round(v * 100)}%`; applyIce(); },
  });
  const sizeRow = sliderRow({
    label: '点冰颗粒大小', min: 0, max: 1, step: 0.01, value: state.ice.pebbleSize,
    unit: '', decimals: 2, accent: '#22d3ee',
    hint: '颗粒粒径状态（训练用归一化指标）',
    onInput: (v) => { state.ice.pebbleSize = v; sizePct.valueLabel.textContent = `${Math.round(v * 100)}%`; applyIce(); },
  });
  // 百分比显示覆写
  densityRow.valueLabel.textContent = `${Math.round(state.ice.pebbleDensity * 100)}%`;
  sizeRow.valueLabel.textContent = `${Math.round(state.ice.pebbleSize * 100)}%`;
  const densityPct = densityRow;
  const sizePct = sizeRow;

  const presetWrap = el('div', { class: 'btn-row wrap' });
  for (const p of PRESETS) {
    presetWrap.appendChild(
      el('button', {
        type: 'button', class: 'btn btn-soft',
        title: p.desc,
        onclick: () => {
          state.ice = { ...p.ice };
          tempRow.setValue(state.ice.tempC);
          densityRow.input.value = String(state.ice.pebbleDensity);
          sizeRow.input.value = String(state.ice.pebbleSize);
          densityRow.valueLabel.textContent = `${Math.round(state.ice.pebbleDensity * 100)}%`;
          sizeRow.valueLabel.textContent = `${Math.round(state.ice.pebbleSize * 100)}%`;
          arena.setIce({ ...state.ice });
          refreshReadouts();
          toast(`已载入冰况预设：${p.name}`, 'ok');
        },
      }, p.name),
    );
  }

  const specRows: [string, string][] = [
    ['场地尺寸', `${RINK.length.toFixed(2)} m × ${RINK.width.toFixed(2)} m（150ft × 15.6ft）`],
    ['Tee 线（营心）', `z = ${RINK.teeZ.toFixed(2)} m（距端板 16ft）`],
    ['远端 Hog 线', `z = ${RINK.hogZ.toFixed(2)} m（距 Tee 21ft）`],
    ['Back 底线', `z = ${RINK.backZ.toFixed(2)} m（Tee 后 6ft）`],
    ['Hack 掷壶点', `z = ${RINK.hackZ.toFixed(2)} m（Tee 前 12ft）`],
    ['大本营四环', '半径 1.83 / 1.22 / 0.61 / 0.15 m（12/8/4ft + 按钮）'],
    ['冰壶', '直径 ≈0.29 m，质量 19.96 kg'],
  ];

  root.append(
    card('冰场冰况录入',
      el('p', { class: 'card-desc' }, '记录当日冰温与点冰颗粒状态。参数会同时驱动 3D 冰面纹理和滑行/弧线物理模型，并随训练记录保存。'),
      tempRow.root,
      densityRow.root,
      sizeRow.root,
      el('div', { class: 'field' }, [el('div', { class: 'field-head' }, [el('span', { class: 'field-label' }, '冰况预设')]), presetWrap]),
      el('div', { class: 'btn-row' }, [
        el('button', {
          type: 'button', class: 'btn btn-primary',
          onclick: () => {
            void idb.setKV('ice', state.ice);
            toast('冰况已保存到本地 IndexedDB', 'ok');
          },
        }, '保存冰况'),
        el('button', {
          type: 'button', class: 'btn btn-ghost',
          onclick: () => {
            state.ice = { ...DEFAULT_ICE };
            tempRow.setValue(state.ice.tempC);
            densityRow.input.value = String(state.ice.pebbleDensity);
            sizeRow.input.value = String(state.ice.pebbleSize);
            densityRow.valueLabel.textContent = `${Math.round(state.ice.pebbleDensity * 100)}%`;
            sizeRow.valueLabel.textContent = `${Math.round(state.ice.pebbleSize * 100)}%`;
            arena.setIce({ ...state.ice });
            refreshReadouts();
            toast('已恢复默认冰况');
          },
        }, '恢复默认'),
      ]),
    ),
    card('冰况 → 物理影响（实时）', muReadout, distReadout),
    card('标准场地参数',
      el('div', { class: 'spec-list' }, specRows.map(([k, v]) => el('div', { class: 'spec-row' }, [el('span', { class: 'spec-k' }, k), el('span', { class: 'spec-v' }, v)]))),
    ),
  );

  refreshReadouts();

  return () => {
    window.clearTimeout(texTimer);
    window.clearTimeout(saveTimer);
  };
}
