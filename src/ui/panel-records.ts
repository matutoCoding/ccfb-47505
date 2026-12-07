/** 页面 5：训练记录 —— IndexedDB 记录、命中统计、队员对比、趋势图、CSV 导出、200 次测试生成 */
import { el, card, badge, confirmButton, fmtTime } from './ui';
import type { AppContext, PanelCleanup } from './context';
import { computeStats, zoneDistributionRows, recordsToCSV, downloadCSV } from '../sim/stats';
import { idb } from '../db/idb';
import type { ZoneId } from '../sim/types';

const ZONE_COLOR: Record<ZoneId, string> = {
  button: '#22c55e', four: '#4ade80', eight: '#60a5fa', twelve: '#22d3ee',
  outside: '#f59e0b', hog: '#ef4444', out: '#f97316',
};

const ZONE_TONE: Record<ZoneId, 'green' | 'amber' | 'red' | 'blue' | 'slate' | 'cyan'> = {
  button: 'green', four: 'green', eight: 'blue', twelve: 'cyan',
  outside: 'amber', hog: 'red', out: 'red',
};

export function mountRecordsPanel(root: HTMLElement, ctx: AppContext): PanelCleanup {
  let playerFilter = 'all';
  let sourceFilter: 'all' | 'manual' | 'seed' = 'all';
  let zoneFilter: 'all' | ZoneId = 'all';
  const view = el('div', { class: 'records-view' });
  root.appendChild(view);

  const offChanged = ctx.bus.on('records-changed', () => render());

  function filtered(): ThrowRecordLike[] {
    return ctx.records.filter((r) =>
      (playerFilter === 'all' || r.player === playerFilter) &&
      (sourceFilter === 'all' || r.source === sourceFilter) &&
      (zoneFilter === 'all' || r.result.zone === zoneFilter),
    );
  }

  function render(): void {
    const stats = computeStats(ctx.records);
    const rows = zoneDistributionRows(stats);
    const players = [...new Set(ctx.records.map((r) => r.player))].sort();
    const list = filtered();

    /* ---- 统计卡 ---- */
    const statCards = el('div', { class: 'stat-grid' }, [
      statCard('总投壶数', String(stats.total), '条 IndexedDB 记录'),
      statCard('进营命中率', `${(stats.houseRate * 100).toFixed(1)}%`, `${stats.houseHits}/${stats.total} 停在大本营`),
      statCard('平均距营心', `${stats.avgDistToTee.toFixed(2)} m`, '越小越准'),
      statCard('按钮命中', String(stats.buttonCount), 'r ≤ 0.15m'),
      statCard('有效过 Hog', `${(stats.validRate * 100).toFixed(0)}%`, `${stats.validCrossing}/${stats.total} 未 hog`),
      statCard('含碰撞投壶', String(stats.collisionThrows), '多壶碰撞记录'),
    ]);

    /* ---- 刷冰趋势统计 ---- */
    const sweepCard = card('刷冰效果统计（200+ 配对仿真）',
      el('div', { class: 'sweep-stat-grid' }, [
        sweepMetric('平均增距（停点纵移）', `${stats.avgSweepGainZ >= 0 ? '+' : ''}${stats.avgSweepGainZ.toFixed(2)} m`, stats.avgSweepGainZ >= 0),
        sweepMetric('平均轨迹加长', `${stats.avgSweepGainLen >= 0 ? '+' : ''}${stats.avgSweepGainLen.toFixed(2)} m`, stats.avgSweepGainLen >= 0),
        sweepMetric('平均弧线变直', `${stats.avgCurlReduction >= 0 ? '减小 ' : '增大 '}${Math.abs(stats.avgCurlReduction).toFixed(2)} m`, stats.avgCurlReduction >= 0),
        sweepMetric('「更远」配对胜率', `${(stats.sweepFartherRate * 100).toFixed(0)}%`, stats.sweepFartherRate >= 0.8),
        sweepMetric('「更直」配对胜率', `${(stats.sweepStraighterRate * 100).toFixed(0)}%`, stats.sweepStraighterRate >= 0.8),
      ]),
      el('div', { class: 'field-hint' }, '每条记录均保存同参数「无刷冰 vs 刷冰」配对结果；趋势与「刷冰」页曲线一致：刷冰让壶更远、更直。'),
    );

    /* ---- 队员命中率 ---- */
    const playerCard = card('队员命中统计',
      stats.byPlayer.length ? el('div', { class: 'bar-list' }, stats.byPlayer.map((p) =>
        el('div', { class: 'bar-row' }, [
          el('div', { class: 'bar-label' }, p.player),
          el('div', { class: 'bar-track' }, el('div', {
            class: 'bar-fill bar-green',
            style: { width: `${Math.max(2, p.houseRate * 100)}%` },
          })),
          el('div', { class: 'bar-value' }, `${(p.houseRate * 100).toFixed(0)}% · ${p.houseHits}/${p.total} · 均距 ${p.avgDistToTee.toFixed(2)}m`),
        ])))
        : el('p', { class: 'empty-hint' }, '暂无记录'),
    );

    /* ---- 分区分布 ---- */
    const zoneCard = card('落点分区分布',
      el('div', { class: 'bar-list' }, rows.map((r) =>
        el('div', { class: 'bar-row' }, [
          el('div', { class: 'bar-label' }, r.label),
          el('div', { class: 'bar-track' }, el('div', {
            class: 'bar-fill',
            style: { width: `${Math.max(2, r.pct * 100)}%`, background: ZONE_COLOR[r.zone] },
          })),
          el('div', { class: 'bar-value' }, `${r.count} · ${(r.pct * 100).toFixed(0)}%`),
        ]))),
    );

    /* ---- 趋势图 ---- */
    const trendSvg = buildTrendSvg(stats.trend.slice(-80));
    const trendCard = card('近 80 投距营心趋势（绿线=12ft 营界 1.83m）', trendSvg);

    /* ---- 操作 ---- */
    const seedBtn = el('button', { type: 'button', class: 'btn btn-primary' }, '🧪 生成 200 次测试投壶') as HTMLButtonElement;
    seedBtn.addEventListener('click', async () => {
      seedBtn.disabled = true;
      seedBtn.textContent = '正在运行 200 次配对仿真并写入 IndexedDB…';
      try {
        const n = await ctx.seed200();
        ctx.toast(`已生成并保存 ${n} 条测试投壶记录`, 'ok');
      } catch (e) {
        console.error(e);
        ctx.toast('生成失败：' + String(e), 'warn');
      } finally {
        seedBtn.disabled = false;
        seedBtn.textContent = '🧪 再生成 200 次测试投壶';
      }
    });
    const csvBtn = el('button', {
      type: 'button', class: 'btn btn-soft',
      onclick: () => {
        if (!list.length) { ctx.toast('当前筛选没有可导出的记录', 'warn'); return; }
        downloadCSV(`冰壶训练记录_${new Date().toISOString().slice(0, 10)}.csv`, recordsToCSV(list));
        ctx.toast(`已导出 ${list.length} 条 CSV`, 'ok');
      },
    }, '⬇ 导出 CSV');
    const clearBtn = confirmButton('🗑 清空全部记录', '再次点击确认清空', async () => {
      await ctx.clearRecords();
      ctx.toast('全部训练记录已清空', 'warn');
    });
    const storageLine = el('div', { class: 'field-hint' }, '');
    void idb.estimateBytes().then((b) => {
      storageLine.textContent = b != null ? `IndexedDB 已用约 ${(b / 1024 / 1024).toFixed(2)} MB（含轨迹数据）` : '数据存储于浏览器 IndexedDB';
    });

    const actionCard = card('数据管理',
      el('div', { class: 'btn-row wrap' }, [seedBtn, csvBtn, clearBtn]),
      storageLine,
      el('div', { class: 'field-hint' }, '首次打开本工具时已自动生成 200 条可复现的测试投壶（固定随机种子，含配对刷冰对比与完整轨迹）。'),
    );

    /* ---- 筛选 + 表格 ---- */
    const playerSel = el('select', { class: 'select' }, [
      el('option', { value: 'all', textContent: '全部队员', selected: playerFilter === 'all' }),
      ...players.map((p) => el('option', { value: p, textContent: p, selected: playerFilter === p })),
    ]) as HTMLSelectElement;
    playerSel.addEventListener('change', () => { playerFilter = playerSel.value; render(); });

    const sourceSel = el('select', { class: 'select' }, [
      el('option', { value: 'all', textContent: '全部来源', selected: sourceFilter === 'all' }),
      el('option', { value: 'manual', textContent: '手动训练', selected: sourceFilter === 'manual' }),
      el('option', { value: 'seed', textContent: '测试生成', selected: sourceFilter === 'seed' }),
    ]) as HTMLSelectElement;
    sourceSel.addEventListener('change', () => { sourceFilter = (sourceSel.value as typeof sourceFilter); render(); });

    const zoneSel = el('select', { class: 'select' }, [
      el('option', { value: 'all', textContent: '全部分区', selected: zoneFilter === 'all' }),
      ...(['button', 'four', 'eight', 'twelve', 'outside', 'hog', 'out'] as ZoneId[]).map((z) =>
        el('option', { value: z, textContent: ZONE_LABEL_TEXT[z], selected: zoneFilter === z })),
    ]) as HTMLSelectElement;
    zoneSel.addEventListener('change', () => { zoneFilter = zoneSel.value as ZoneId | 'all'; render(); });

    const tableWrap = el('div', { class: 'table-wrap' });
    if (list.length === 0) {
      tableWrap.appendChild(el('p', { class: 'empty-hint', style: { padding: '16px' } }, '没有匹配的记录。'));
    } else {
      const table = el('table', { class: 'record-table' });
      table.innerHTML = `
        <thead><tr>
          <th>时间</th><th>队员</th><th>来源</th><th>冰况</th><th>速度</th><th>旋转</th>
          <th>角度</th><th>刷冰</th><th>分区</th><th>距营心</th><th>碰撞</th><th></th>
        </tr></thead>`;
      const tbody = el('tbody');
      for (const r of list.slice(0, 300)) {
        const tr = el('tr', { class: 'table-row-click', title: '点击查看回放' });
        tr.addEventListener('click', () => ctx.openReplay(r.id));
        const spinTxt = r.delivery.spin === 0 ? '直' : r.delivery.spin > 0 ? '左' : '右';
        const sweepTxt = r.sweep.enabled ? `${r.sweep.zones.length}段/${Math.round(Math.max(0, ...r.sweep.zones.map((z) => z.intensity)) * 100)}%` : '—';
        tr.append(
          el('td', { class: 'nowrap' }, fmtTime(r.createdAt)),
          el('td', {}, r.player),
          el('td', {}, r.source === 'seed' ? '测试' : '手动'),
          el('td', { class: 'nowrap' }, `${r.ice.tempC}℃/${Math.round(r.ice.pebbleDensity * 100)}%`),
          el('td', {}, r.delivery.speed.toFixed(2)),
          el('td', {}, spinTxt),
          el('td', {}, `${r.delivery.angleDeg.toFixed(1)}°`),
          el('td', { class: 'nowrap' }, sweepTxt),
          el('td', {}, badge(r.result.zoneLabel, ZONE_TONE[r.result.zone])),
          el('td', {}, r.result.distToTee.toFixed(2)),
          el('td', {}, String(r.result.collisions)),
          el('td', {}, el('button', {
            type: 'button', class: 'chip-x', title: '删除记录',
            onclick: (e: Event) => { e.stopPropagation(); void ctx.deleteRecord(r.id); },
          }, '×')),
        );
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      tableWrap.appendChild(table);
      if (list.length > 300) tableWrap.appendChild(el('div', { class: 'field-hint' }, `仅显示前 300 条，共 ${list.length} 条；可用筛选缩小范围，CSV 导出包含全部筛选结果。`));
    }

    const tableCard = card('训练明细表（点击行进入回放）',
      el('div', { class: 'filter-bar' }, [playerSel, sourceSel, zoneSel]),
      tableWrap,
    );

    view.replaceChildren(statCards, sweepCard, playerCard, zoneCard, trendCard, actionCard, tableCard);
  }

  render();

  return () => {
    offChanged();
  };
}

type ThrowRecordLike = import('../sim/types').ThrowRecord;

const ZONE_LABEL_TEXT: Record<ZoneId, string> = {
  button: '按钮', four: '4英尺圈', eight: '8英尺圈', twelve: '12英尺圈',
  outside: '营外', hog: '未过Hog', out: '越底线',
};

function statCard(k: string, v: string, sub: string): HTMLElement {
  return el('div', { class: 'stat-card' }, [
    el('div', { class: 'stat-k' }, k),
    el('div', { class: 'stat-v' }, v),
    el('div', { class: 'stat-sub' }, sub),
  ]);
}

function sweepMetric(k: string, v: string, good: boolean): HTMLElement {
  return el('div', { class: `sweep-metric ${good ? 'good' : 'bad'}` }, [
    el('div', { class: 'sweep-metric-k' }, k),
    el('div', { class: 'sweep-metric-v' }, v),
  ]);
}

/** 轻量 SVG 趋势折线 */
function buildTrendSvg(points: { createdAt: number; distToTee: number; house: boolean }[]): SVGSVGElement {
  const W = 640;
  const H = 180;
  const padL = 36;
  const padR = 12;
  const padT = 14;
  const padB = 26;
  const iw = W - padL - padR;
  const ih = H - padT - padB;
  const maxY = Math.max(3, ...points.map((p) => p.distToTee));
  const xOf = (i: number) => padL + (points.length <= 1 ? iw / 2 : (i / (points.length - 1)) * iw);
  const yOf = (d: number) => padT + ih - (d / maxY) * ih;

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'trend-svg');
  svg.style.width = '100%';
  svg.style.height = 'auto';

  const thresholdY = yOf(1.83);
  const thLine = document.createElementNS(svgNS, 'line');
  thLine.setAttribute('x1', String(padL)); thLine.setAttribute('x2', String(W - padR));
  thLine.setAttribute('y1', String(thresholdY)); thLine.setAttribute('y2', String(thresholdY));
  thLine.setAttribute('stroke', '#22c55e'); thLine.setAttribute('stroke-width', '1.5');
  thLine.setAttribute('stroke-dasharray', '6 5');
  svg.appendChild(thLine);
  const thTxt = document.createElementNS(svgNS, 'text');
  thTxt.setAttribute('x', String(W - padR)); thTxt.setAttribute('y', String(thresholdY - 5));
  thTxt.setAttribute('text-anchor', 'end'); thTxt.setAttribute('font-size', '11');
  thTxt.setAttribute('fill', '#4ade80'); thTxt.textContent = '大本营界 1.83m';
  svg.appendChild(thTxt);

  // y 轴刻度
  for (let g = 0; g <= 3; g++) {
    const d = (maxY * g) / 3;
    const y = yOf(d);
    const gl = document.createElementNS(svgNS, 'line');
    gl.setAttribute('x1', String(padL)); gl.setAttribute('x2', String(W - padR));
    gl.setAttribute('y1', String(y)); gl.setAttribute('y2', String(y));
    gl.setAttribute('stroke', 'rgba(148,163,184,0.15)');
    svg.appendChild(gl);
    const t = document.createElementNS(svgNS, 'text');
    t.setAttribute('x', String(padL - 6)); t.setAttribute('y', String(y + 4));
    t.setAttribute('text-anchor', 'end'); t.setAttribute('font-size', '10');
    t.setAttribute('fill', '#8fa3c8'); t.textContent = d.toFixed(1);
    svg.appendChild(t);
  }

  if (points.length > 1) {
    const path = document.createElementNS(svgNS, 'path');
    const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.distToTee).toFixed(1)}`).join(' ');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', '#22d3ee');
    path.setAttribute('stroke-width', '2');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
  }
  points.forEach((p, i) => {
    const c = document.createElementNS(svgNS, 'circle');
    c.setAttribute('cx', String(xOf(i))); c.setAttribute('cy', String(yOf(p.distToTee)));
    c.setAttribute('r', '2.6');
    c.setAttribute('fill', p.house ? '#34d399' : '#f87171');
    svg.appendChild(c);
  });

  const xLab = document.createElementNS(svgNS, 'text');
  xLab.setAttribute('x', String(padL)); xLab.setAttribute('y', String(H - 6));
  xLab.setAttribute('font-size', '10'); xLab.setAttribute('fill', '#8fa3c8');
  xLab.textContent = '早';
  svg.appendChild(xLab);
  const xLab2 = xLab.cloneNode() as SVGTextElement;
  xLab2.setAttribute('x', String(W - padR)); xLab2.setAttribute('text-anchor', 'end');
  xLab2.textContent = '晚';
  svg.appendChild(xLab2);
  return svg;
}
