/** 页面 2：投壶 —— 速度/旋转方向/出手角度可调，实时弧线，多壶碰撞阵型与投壶控制 */
import { el, card, sliderRow, segmented, badge, toast } from './ui';
import type { AppContext, PanelCleanup } from './context';
import type { ThrowRecord } from '../sim/types';
import { PLAYER_NAMES, TEAM_CSS } from '../sim/rink';
import { collisionLayout, pressureLayout16 } from '../sim/layouts';
import { idb } from '../db/idb';

const ZONE_TONE: Record<string, 'green' | 'amber' | 'red' | 'blue' | 'slate' | 'cyan'> = {
  button: 'green', four: 'green', eight: 'blue', twelve: 'cyan',
  outside: 'amber', hog: 'red', out: 'red',
};

export function mountDeliveryPanel(root: HTMLElement, ctx: AppContext): PanelCleanup {
  const { state } = ctx;
  let persistTimer = 0;
  const persistDelivery = () => {
    window.clearTimeout(persistTimer);
    persistTimer = window.setTimeout(() => void idb.setKV('delivery', state.delivery), 400);
  };

  /* ---------- 队员 ---------- */
  const playerInput = el('input', {
    type: 'text', class: 'text-input', value: state.player,
    placeholder: '输入队员姓名',
  }) as HTMLInputElement;
  playerInput.setAttribute('list', 'player-list');
  const playerList = el('datalist', { id: 'player-list' },
    [...new Set([...PLAYER_NAMES, ...ctx.records.map((r) => r.player)])].map((n) => el('option', { value: n })));
  playerInput.addEventListener('input', () => {
    state.player = playerInput.value.trim() || '未命名队员';
    void idb.setKV('player', state.player);
  });

  /* ---------- 出手参数 ---------- */
  const speedRow = sliderRow({
    label: '投壶速度', min: 1.6, max: 3.1, step: 0.05, value: state.delivery.speed, unit: ' m/s', decimals: 2,
    hint: '约 2.6 m/s 配合标准冰况可到达营心；过低可能 Hog',
    onInput: (v) => { state.delivery.speed = v; persistDelivery(); },
  });

  const angleHint = el('div', { class: 'field-hint' }, '出手角 0° 为正对营心；正值偏向队员左侧（俯视屏幕左）');
  const angleRow = sliderRow({
    label: '出手角度', min: -5, max: 5, step: 0.1, value: state.delivery.angleDeg, unit: ' °', decimals: 1,
    accent: '#f59e0b',
    onInput: (v) => { state.delivery.angleDeg = v; angleHint.textContent = v === 0
      ? '出手角 0° 为正对营心；正值偏向队员左侧（俯视屏幕左）'
      : v > 0 ? `当前向左偏 ${v.toFixed(1)}°（+x）` : `当前向右偏 ${Math.abs(v).toFixed(1)}°（-x）`;
    persistDelivery();
  },
  });
  angleRow.root.appendChild(angleHint);

  const spinSeg = segmented(
    [
      { value: 1, label: '向左弯 ↺', title: '逆时针旋转（俯视）→ 向 +x 弯' },
      { value: 0, label: '直线', title: '无旋转，不产生弧线' },
      { value: -1, label: '向右弯 ↻', title: '顺时针旋转（俯视）→ 向 -x 弯' },
    ],
    state.delivery.spin,
    (v) => {
      state.delivery.spin = v as 1 | 0 | -1;
      rateRow.input.disabled = v === 0;
      rateRow.root.classList.toggle('is-disabled', v === 0);
      persistDelivery();
    },
  );

  const rateRow = sliderRow({
    label: '旋转速率', min: 0.3, max: 1.8, step: 0.05, value: state.delivery.spinRate, unit: ' rad/s', decimals: 2,
    onInput: (v) => { state.delivery.spinRate = v; persistDelivery(); },
  });
  if (state.delivery.spin === 0) {
    rateRow.input.disabled = true;
    rateRow.root.classList.add('is-disabled');
  }

  /* ---------- 刷冰 / 对比开关 ---------- */
  const sweepCheck = el('input', { type: 'checkbox', checked: state.plan.enabled }) as HTMLInputElement;
  sweepCheck.addEventListener('change', () => { state.plan.enabled = sweepCheck.checked; void idb.setKV('plan', state.plan); });
  const sweepLink = el('button', { type: 'button', class: 'link-btn', onclick: () => ctx.navigate('sweep') },
    `编辑刷冰区段（${state.plan.zones.length} 段）→`);
  const compareCheck = el('input', { type: 'checkbox', checked: state.compareOnLaunch }) as HTMLInputElement;
  compareCheck.addEventListener('change', () => { state.compareOnLaunch = compareCheck.checked; });

  /* ---------- 碰撞壶位 ---------- */
  const teamSeg = segmented(
    [{ value: 0 as const, label: '红壶' }, { value: 1 as const, label: '黄壶' }],
    state.placementTeam,
    (v) => {
      state.placementTeam = v;
      if (placing) ctx.live.setPlacement(true); // 以新队伍重建幽灵壶
    },
  );

  const placeBtn = el('button', { type: 'button', class: 'btn btn-soft btn-block' }, '🎯 开启冰面点放壶') as HTMLButtonElement;
  let placing = false;
  placeBtn.addEventListener('click', () => {
    placing = !placing;
    ctx.live.setPlacement(placing);
    placeBtn.textContent = placing ? '✔ 点放模式已开启（在 3D 冰面点击）' : '🎯 开启冰面点放壶';
    placeBtn.classList.toggle('btn-primary', placing);
  });

  const extrasList = el('div', { class: 'chip-list' });
  function renderExtras(): void {
    extrasList.replaceChildren();
    if (!state.extraStones.length) {
      extrasList.appendChild(el('span', { class: 'empty-hint' }, '场上无预置壶 —— 可点冰面放置，或载入碰撞阵型'));
      return;
    }
    for (const s of state.extraStones) {
      const chip = el('span', { class: 'stone-chip', style: { borderColor: TEAM_CSS[s.team] } }, [
        el('i', { class: 'stone-dot', style: { background: TEAM_CSS[s.team] } }),
        `${s.id} (${s.x.toFixed(1)}, ${s.z.toFixed(1)})`,
        el('button', {
          type: 'button', class: 'chip-x', title: '移除',
          onclick: () => ctx.removeExtraStone(s.id),
        }, '×'),
      ]);
      extrasList.appendChild(chip);
    }
  }
  renderExtras();
  const offExtras = ctx.bus.on('extras-changed', renderExtras);

  /* ---------- 投壶控制 ---------- */
  const launchBtn = el('button', { type: 'button', class: 'btn btn-primary btn-lg btn-block' }, '🥌 投 壶') as HTMLButtonElement;
  const pauseBtn = el('button', { type: 'button', class: 'btn btn-soft' }, '⏸ 暂停') as HTMLButtonElement;
  const resetBtn = el('button', { type: 'button', class: 'btn btn-ghost' }, '↺ 复位') as HTMLButtonElement;

  launchBtn.addEventListener('click', () => {
    if (ctx.live.phase === 'running' || ctx.live.phase === 'paused') return;
    ctx.replay.clear();
    ctx.live.start();
  });
  pauseBtn.addEventListener('click', () => ctx.live.togglePause());
  resetBtn.addEventListener('click', () => {
    ctx.live.reset();
    resultCard.replaceChildren(el('p', { class: 'card-desc' }, '复位完成，可调整参数后重新投壶。'));
  });

  function renderPhase(phase: string): void {
    launchBtn.disabled = phase === 'running' || phase === 'paused';
    launchBtn.textContent = phase === 'done' ? '🥌 再投一次' : '🥌 投 壶';
    pauseBtn.textContent = phase === 'paused' ? '▶ 继续' : '⏸ 暂停';
    pauseBtn.disabled = phase !== 'running' && phase !== 'paused';
  }
  const offPhase = ctx.bus.on('live:phase', (p) => renderPhase(String(p)));
  renderPhase(ctx.live.phase);

  /* ---------- 结果卡 ---------- */
  const resultCard = card('本次投壶结果', el('p', { class: 'card-desc' }, '调整参数后点击「投壶」，壶将在 3D 冰场中实时滑行、弧线弯曲并与预置壶碰撞；完成后自动存入训练记录。'));

  const offDone = ctx.bus.on('live:done', (...args: unknown[]) => {
    const rec = args[0] as ThrowRecord;
    renderResult(rec);
  });

  function renderResult(r: ThrowRecord): void {
    const res = r.result;
    const tone = ZONE_TONE[res.zone] ?? 'slate';
    const metrics: [string, string][] = [
      ['落点分区', res.zoneLabel],
      ['距营心', `${res.distToTee.toFixed(2)} m`],
      ['过 Tee 线弯出（+左）', `${res.curlDrift >= 0 ? '+' : ''}${res.curlDrift.toFixed(2)} m`],
      ['滑行距离', `${res.pathLength.toFixed(1)} m`],
      ['滑行时长', `${res.duration.toFixed(1)} s`],
      ['碰撞次数', String(res.collisions)],
    ];
    const compareHtml: HTMLElement[] = [];
    if (r.compare) {
      const gz = r.compare.swept.result.stopZ - r.compare.noSweep.result.stopZ;
      const cr = Math.abs(r.compare.noSweep.result.curlDrift) - Math.abs(r.compare.swept.result.curlDrift);
      compareHtml.push(
        el('div', { class: 'compare-box' }, [
          el('div', { class: 'compare-title' }, '刷冰前后配对对比（同参数）'),
          el('div', { class: 'compare-grid' }, [
            el('div', {}, [el('span', { class: 'compare-k' }, '停点纵移'), el('b', { class: gz >= 0 ? 'text-ok' : 'text-warn' }, `${gz >= 0 ? '+' : ''}${gz.toFixed(2)} m 更远`)]),
            el('div', {}, [el('span', { class: 'compare-k' }, '弧线弯度'), el('b', { class: cr >= 0 ? 'text-ok' : 'text-warn' }, `${cr >= 0 ? '减小 ' : '增大 '}${Math.abs(cr).toFixed(2)} m 更直`)]),
          ]),
        ]),
      );
    }
    resultCard.replaceChildren(
      el('div', { class: 'result-head' }, [
        badge(res.zoneLabel, tone),
        res.inHouse ? badge('命中大本营', 'green') : badge('未进营', 'slate'),
      ]),
      el('div', { class: 'metric-grid' }, metrics.map(([k, v]) =>
        el('div', { class: 'metric' }, [el('div', { class: 'metric-k' }, k), el('div', { class: 'metric-v' }, v)]))),
      ...compareHtml,
      el('div', { class: 'btn-row' }, [
        el('button', {
          type: 'button', class: 'btn btn-primary btn-block',
          onclick: () => ctx.openReplay(r.id),
        }, '🎞 在轨迹回放中查看'),
      ]),
      el('div', { class: 'field-hint' }, `已存入训练记录（${r.player} · ${new Date(r.createdAt).toLocaleTimeString('zh-CN', { hour12: false })}）`),
    );
  }

  /* ---------- 组装 ---------- */
  root.append(
    card('队员与出手',
      el('div', { class: 'field' }, [
        el('div', { class: 'field-head' }, [el('span', { class: 'field-label' }, '队员姓名')]),
        playerInput, playerList,
      ]),
      speedRow.root,
      angleRow.root,
      el('div', { class: 'field' }, [el('div', { class: 'field-head' }, [el('span', { class: 'field-label' }, '旋转方向')]), spinSeg.root]),
      rateRow.root,
    ),
    card('刷冰与对比',
      el('label', { class: 'check-row' }, [sweepCheck, el('span', {}, '启用刷冰方案（按「刷冰」页设定的区段与力度生效）')]),
      sweepLink,
      el('label', { class: 'check-row' }, [compareCheck, el('span', {}, '投壶后自动叠加「无刷冰 vs 刷冰」轨迹对比并存档')]),
    ),
    card('碰撞练习 · 场上壶位',
      el('p', { class: 'card-desc' }, '在冰面点击放置静止壶，或载入预设阵型；投壶后多壶碰撞由冲量物理实时计算。'),
      el('div', { class: 'field' }, [el('div', { class: 'field-head' }, [el('span', { class: 'field-label' }, '放置壶队伍')]), teamSeg.root]),
      placeBtn,
      el('div', { class: 'btn-row wrap' }, [
        el('button', { type: 'button', class: 'btn btn-soft', onclick: () => ctx.loadExtraLayout(collisionLayout()) }, '载入碰撞阵型（8 壶）'),
        el('button', { type: 'button', class: 'btn btn-soft', onclick: () => ctx.loadExtraLayout(pressureLayout16()) }, '16 壶帧率压力阵'),
        el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => ctx.clearExtraStones() }, '清空壶位'),
      ]),
      extrasList,
    ),
    card('投壶控制',
      el('div', { class: 'btn-row' }, [launchBtn, pauseBtn, resetBtn]),
      el('div', { class: 'field-hint' }, '提示：切换到「俯视」视角可清楚观察弧线与碰撞；右上角可随时切换比赛/俯视视角。'),
    ),
    resultCard,
  );

  return () => {
    window.clearTimeout(persistTimer);
    offExtras();
    offPhase();
    offDone();
    if (placing) ctx.live.setPlacement(false);
  };
}
