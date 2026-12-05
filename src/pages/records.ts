import { getAllThrows, deleteThrow, clearBatchThrows, addThrows, type ThrowRecord } from '../db';
import { runBatchThrows } from '../batch';
import { state, toast } from '../state';
import { PEBBLE_LABEL } from '../physics';

/** 训练记录页:队员记录、命中统计、200 次批量测试 */
export function renderRecordsPage(): void {
  const el = document.getElementById('page-records')!;
  el.innerHTML = `
    <div class="panel">
      <h3>训练记录与命中统计</h3>
      <div class="row" style="max-width:420px">
        <label>队员筛选</label><select id="rec-player"><option value="">全部</option></select>
      </div>
      <div class="cards" id="stat-cards"></div>
      <div class="cards" id="batch-cards"></div>
      <div class="btnrow">
        <button class="btn warn" id="btn-batch">生成 200 次测试投壶</button>
        <button class="btn secondary" id="btn-clear-batch">清除测试数据</button>
        <span class="muted" id="batch-msg" style="align-self:center"></span>
      </div>
      <div class="tablewrap" style="margin-top:12px">
        <table>
          <thead><tr>
            <th class="l">时间</th><th class="l">队员</th><th>类型</th>
            <th>速度</th><th>角度</th><th>旋转</th><th>冰面</th><th>刷冰</th>
            <th>落点 x</th><th>落点 z</th><th>距圆心</th><th>进营</th><th></th>
          </tr></thead>
          <tbody id="rec-body"></tbody>
        </table>
      </div>
    </div>
  `;

  const playerSel = el.querySelector<HTMLSelectElement>('#rec-player')!;
  let all: ThrowRecord[] = [];

  const refresh = async () => {
    all = (await getAllThrows()).sort((a, b) => b.ts - a.ts);
    // 队员下拉
    const players = [...new Set(all.filter((r) => r.tag === 'manual').map((r) => r.player))];
    const cur = playerSel.value;
    playerSel.innerHTML = '<option value="">全部</option>' + players.map((p) => `<option>${p}</option>`).join('');
    playerSel.value = cur;
    renderStats();
    renderTable();
  };

  const filteredManual = () =>
    all.filter((r) => r.tag === 'manual' && (!playerSel.value || r.player === playerSel.value));

  const renderStats = () => {
    const list = filteredManual();
    const cards = el.querySelector('#stat-cards')!;
    if (list.length === 0) {
      cards.innerHTML = '<div class="muted">暂无手动投壶记录。</div>';
    } else {
      const n = list.length;
      const avgDist = list.reduce((s, r) => s + r.swept.dist, 0) / n;
      const hitRate = list.filter((r) => r.swept.inHouse).length / n;
      const avgExtra = list.reduce((s, r) => s + (r.swept.travel - r.unswept.travel), 0) / n;
      cards.innerHTML = `
        <div class="card"><div class="v">${n}</div><div class="k">投壶次数</div></div>
        <div class="card"><div class="v">${avgDist.toFixed(2)}m</div><div class="k">平均距圆心</div></div>
        <div class="card"><div class="v">${(hitRate * 100).toFixed(0)}%</div><div class="k">进营率</div></div>
        <div class="card"><div class="v">+${avgExtra.toFixed(2)}m</div><div class="k">刷冰平均增益</div></div>
      `;
    }
    // 批量测试汇总
    const batch = all.filter((r) => r.tag === 'batch');
    const bc = el.querySelector('#batch-cards')!;
    if (batch.length === 0) {
      bc.innerHTML = '';
      return;
    }
    const n = batch.length;
    const avgExtra = batch.reduce((s, r) => s + (r.swept.travel - r.unswept.travel), 0) / n;
    const pctFarther = batch.filter((r) => r.swept.travel > r.unswept.travel).length / n;
    const avgLat = batch.reduce((s, r) => s + (Math.abs(r.unswept.x) - Math.abs(r.swept.x)), 0) / n;
    const pctStraighter =
      batch.filter(
        (r) =>
          Math.abs(r.swept.x) < Math.abs(r.unswept.x) ||
          (Math.abs(r.swept.x) < 0.15 && Math.abs(r.unswept.x) < 0.15),
      ).length / n;
    bc.innerHTML = `
      <div class="card"><div class="v">${n}</div><div class="k">测试投壶次数</div></div>
      <div class="card"><div class="v">+${avgExtra.toFixed(2)}m</div><div class="k">刷冰平均更远(${(pctFarther * 100).toFixed(0)}% 更远)</div></div>
      <div class="card"><div class="v">-${avgLat.toFixed(2)}m</div><div class="k">横向偏差平均减少(${(pctStraighter * 100).toFixed(0)}% 更直)</div></div>
    `;
  };

  const renderTable = () => {
    const body = el.querySelector('#rec-body')!;
    const list = all.filter((r) => !playerSel.value || r.player === playerSel.value);
    body.innerHTML = '';
    for (const r of list.slice(0, 500)) {
      const tr = document.createElement('tr');
      const dir = r.params.omega > 0 ? '顺' : r.params.omega < 0 ? '逆' : '无';
      tr.innerHTML = `
        <td class="l">${new Date(r.ts).toLocaleString()}</td>
        <td class="l">${r.player}</td>
        <td><span class="tag ${r.tag}">${r.tag === 'manual' ? '训练' : '测试'}</span></td>
        <td>${r.params.speed.toFixed(2)}</td>
        <td>${r.params.angleDeg.toFixed(1)}°</td>
        <td>${dir}${Math.abs(r.params.omega).toFixed(1)}</td>
        <td>${r.ice.tempC.toFixed(1)}℃ ${PEBBLE_LABEL[r.ice.pebble]}</td>
        <td>${r.sweeps.length}段</td>
        <td>${r.swept.x.toFixed(2)}</td>
        <td>${r.swept.z.toFixed(2)}</td>
        <td>${r.swept.dist.toFixed(2)}m</td>
        <td class="${r.swept.inHouse ? 'ok' : ''}">${r.swept.inHouse ? '✓' : '—'}</td>
        <td></td>
      `;
      const del = document.createElement('button');
      del.className = 'btn danger';
      del.style.padding = '2px 8px';
      del.style.fontSize = '12px';
      del.textContent = '删';
      del.addEventListener('click', async () => {
        if (r.id !== undefined) await deleteThrow(r.id);
        refresh();
      });
      tr.lastElementChild!.appendChild(del);
      body.appendChild(tr);
    }
  };

  playerSel.addEventListener('change', () => {
    renderStats();
    renderTable();
  });

  el.querySelector('#btn-batch')!.addEventListener('click', async () => {
    const msg = el.querySelector('#batch-msg')!;
    msg.textContent = '正在仿真 200 次投壶(含无刷冰对照)…';
    // 让 UI 先渲染
    await new Promise((r) => setTimeout(r, 30));
    const t0 = performance.now();
    const { records, summary } = runBatchThrows(200, state.ice);
    const ms = performance.now() - t0;
    await addThrows(records);
    msg.textContent =
      `完成:200 次用时 ${ms.toFixed(0)}ms;刷冰平均更远 ${summary.avgExtraTravel.toFixed(2)}m ` +
      `(${(summary.pctFarther * 100).toFixed(0)}%),更直 ${(summary.pctStraighter * 100).toFixed(0)}%`;
    toast('200 次测试投壶已生成并存入 IndexedDB');
    refresh();
  });

  el.querySelector('#btn-clear-batch')!.addEventListener('click', async () => {
    await clearBatchThrows();
    toast('测试数据已清除');
    refresh();
  });

  refresh();
}
