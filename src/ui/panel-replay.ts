/** 页面 4：轨迹回放 —— 记录列表、时间轴 scrub、倍速、碰撞标记、刷冰对比叠加 */
import { el, card, badge, fmtTime, segmented } from './ui';
import type { AppContext, PanelCleanup } from './context';
import type { ThrowRecord, ZoneId } from '../sim/types';

const ZONE_TONE: Record<ZoneId, 'green' | 'amber' | 'red' | 'blue' | 'slate' | 'cyan'> = {
  button: 'green', four: 'green', eight: 'blue', twelve: 'cyan',
  outside: 'amber', hog: 'red', out: 'red',
};

export function mountReplayPanel(root: HTMLElement, ctx: AppContext): PanelCleanup {
  let filter: 'all' | 'manual' | 'seed' = 'all';
  let selectedId: string | null = ctx.replay.record?.id ?? null;
  let raf = 0;
  let scrubbing = false;

  const listEl = el('div', { class: 'record-list' });

  const playBtn = el('button', { type: 'button', class: 'btn btn-primary btn-icon', textContent: '⏸' }) as HTMLButtonElement;
  const restartBtn = el('button', { type: 'button', class: 'btn btn-soft btn-icon', title: '回到起点', textContent: '⏮' }) as HTMLButtonElement;
  const scrub = el('input', { type: 'range', min: '0', max: '1000', value: '0', step: '1', class: 'range scrub' }) as HTMLInputElement;
  const timeLabel = el('span', { class: 'time-label' }, '0.0 / 0.0 s');
  const speedSel = el('select', { class: 'select' }, [
    el('option', { value: '0.25', textContent: '0.25×' }),
    el('option', { value: '0.5', textContent: '0.5×' }),
    el('option', { value: '1', textContent: '1×', selected: true }),
    el('option', { value: '2', textContent: '2×' }),
  ]) as HTMLSelectElement;

  const compareToggle = el('button', { type: 'button', class: 'btn btn-soft btn-sm', textContent: '叠加刷冰前后对比' }) as HTMLButtonElement;
  compareToggle.addEventListener('click', () => {
    const next = !ctx.replay.compareMode;
    ctx.replay.setCompareMode(next);
    compareToggle.classList.toggle('btn-primary', next);
    compareToggle.textContent = next ? '✓ 刷冰对比叠加中（点击关闭）' : '叠加刷冰前后对比';
  });

  const nowPlaying = el('div', { class: 'now-playing' }, el('span', { class: 'empty-hint' }, '从下方列表选择一条训练记录开始回放。'));

  playBtn.addEventListener('click', () => ctx.replay.togglePlay());
  restartBtn.addEventListener('click', () => { ctx.replay.seek(0); ctx.replay.setPlaying(true); });
  speedSel.addEventListener('change', () => ctx.replay.setSpeed(Number(speedSel.value)));
  scrub.addEventListener('pointerdown', () => { scrubbing = true; });
  const endScrub = () => { scrubbing = false; };
  window.addEventListener('pointerup', endScrub);
  scrub.addEventListener('input', () => {
    const rec = ctx.replay.record;
    if (!rec) return;
    ctx.replay.seek((Number(scrub.value) / 1000) * ctx.replay.duration);
  });

  function recordRow(r: ThrowRecord): HTMLElement {
    const active = r.id === selectedId;
    const row = el('button', {
      type: 'button',
      class: 'record-row' + (active ? ' active' : ''),
      onclick: () => {
        selectedId = r.id;
        ctx.replay.load(r);
        renderList();
        updateNowPlaying(r);
        compareToggle.style.display = r.compare ? '' : 'none';
        compareToggle.classList.remove('btn-primary');
        compareToggle.textContent = '叠加刷冰前后对比';
      },
    }, [
      el('div', { class: 'record-row-top' }, [
        el('span', { class: 'record-time' }, fmtTime(r.createdAt)),
        r.source === 'seed' ? badge('测试', 'slate') : badge('手动', 'cyan'),
        badge(r.result.zoneLabel, ZONE_TONE[r.result.zone]),
      ]),
      el('div', { class: 'record-row-meta' }, [
        el('span', {}, `👤 ${r.player}`),
        el('span', {}, `速 ${r.delivery.speed.toFixed(2)}`),
        el('span', {}, r.delivery.spin === 0 ? '直线' : r.delivery.spin > 0 ? '左弯' : '右弯'),
        el('span', {}, `距营 ${r.result.distToTee.toFixed(2)}m`),
      ]),
    ]);
    return row;
  }

  function renderList(): void {
    const items = ctx.records.filter((r) => filter === 'all' || r.source === filter);
    listEl.replaceChildren(...items.map(recordRow));
    if (!items.length) listEl.appendChild(el('p', { class: 'empty-hint', style: { padding: '12px' } }, '没有符合筛选的记录。'));
  }

  function updateNowPlaying(r: ThrowRecord): void {
    const spinText = r.delivery.spin === 0 ? '无旋转' : r.delivery.spin > 0 ? '逆时针·向左弯' : '顺时针·向右弯';
    nowPlaying.replaceChildren(
      el('div', { class: 'np-title' }, `${r.player} · ${fmtTime(r.createdAt)}`),
      el('div', { class: 'np-meta' }, [
        `冰温 ${r.ice.tempC}℃ · 点冰密度 ${Math.round(r.ice.pebbleDensity * 100)}%`,
        `出手 ${r.delivery.speed.toFixed(2)} m/s · 角度 ${r.delivery.angleDeg.toFixed(1)}° · ${spinText} · ω ${r.delivery.spinRate.toFixed(2)}`,
        r.sweep.enabled ? `刷冰方案 ${r.sweep.zones.length} 段` : '未启用刷冰',
        r.events.length ? `碰撞事件 ${r.events.length} 次` : '无碰撞',
      ].map((t) => el('div', {}, t))),
    );
  }

  const filterSeg = segmented(
    [
      { value: 'all' as const, label: '全部' },
      { value: 'manual' as const, label: '手动' },
      { value: 'seed' as const, label: '200 测试' },
    ],
    filter,
    (v) => { filter = v; renderList(); },
  );

  // 回放状态轮询 → 同步控件
  const tickUi = (): void => {
    raf = requestAnimationFrame(tickUi);
    const rec = ctx.replay.record;
    playBtn.textContent = ctx.replay.playing ? '⏸' : '▶';
    if (rec) {
      if (!scrubbing) scrub.value = String(Math.round((ctx.replay.t / Math.max(0.001, ctx.replay.duration)) * 1000));
      timeLabel.textContent = `${ctx.replay.t.toFixed(1)} / ${ctx.replay.duration.toFixed(1)} s`;
    }
  };
  raf = requestAnimationFrame(tickUi);

  // 外部 openReplay（从记录页/投壶结果跳转）时同步选中态
  const offOpen = ctx.bus.on('replay:loaded', (...args: unknown[]) => {
    const id = String(args[0] ?? '');
    selectedId = id;
    const r = ctx.records.find((x) => x.id === id);
    renderList();
    if (r) {
      updateNowPlaying(r);
      compareToggle.style.display = r.compare ? '' : 'none';
    }
  });

  root.append(
    card('训练记录列表', filterSeg.root, listEl),
    card('回放控制',
      nowPlaying,
      el('div', { class: 'player-bar' }, [playBtn, restartBtn, scrub, timeLabel, speedSel]),
      compareToggle,
      el('div', { class: 'field-hint' }, '橙色圆环为碰撞发生位置；轨迹按记录的 20Hz 采样插值回放，可拖动时间轴逐帧观察弧线与碰撞。'),
    ),
  );

  renderList();
  // 若控制器已持有记录（例如从记录页跳转过来），刷新信息
  if (ctx.replay.record) {
    selectedId = ctx.replay.record.id;
    updateNowPlaying(ctx.replay.record);
    compareToggle.style.display = ctx.replay.record.compare ? '' : 'none';
    renderList();
  } else {
    compareToggle.style.display = 'none';
  }

  return () => {
    cancelAnimationFrame(raf);
    offOpen();
    window.removeEventListener('pointerup', endScrub);
  };
}
