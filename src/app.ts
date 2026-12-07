/**
 * 应用外壳：顶部导航 / 相机切换 / FPS、共享 AppContext、
 * 实时投壶会话（帧驱动物理 + 同步 three 场景 + 存档）、轨迹回放控制器。
 */
import { Arena } from './three/Arena';
import { idb } from './db/idb';
import { generateTestRecords } from './sim/seed';
import {
  CurlingEngine,
  deliveryToInit,
  runSweepPair,
  compactPath,
} from './sim/physics';
import { samplePath } from './sim/replay';
import { DEFAULT_ICE, DEFAULT_DELIVERY, defaultSweepPlan, RINK, TEAM_COLORS } from './sim/rink';
import type {
  CameraMode,
  StoneInit,
  SweepPlan,
  ThrowRecord,
  ViewId,
} from './sim/types';
import { Bus, type AppContext, type AppState, type LiveController, type PanelMount, type ReplayController } from './ui/context';
import { toast as uiToast } from './ui/ui';
import { mountIcePanel } from './ui/panel-ice';
import { mountDeliveryPanel } from './ui/panel-delivery';
import { mountSweepPanel } from './ui/panel-sweep';
import { mountReplayPanel } from './ui/panel-replay';
import { mountRecordsPanel } from './ui/panel-records';

const PANELS: Record<ViewId, PanelMount> = {
  ice: mountIcePanel,
  delivery: mountDeliveryPanel,
  sweep: mountSweepPanel,
  replay: mountReplayPanel,
  records: mountRecordsPanel,
};

export class App implements AppContext {
  readonly state: AppState;
  readonly arena: Arena;
  records: ThrowRecord[];
  readonly bus = new Bus();
  readonly replay: ReplayController;
  readonly live: LiveController;

  private panelEl: HTMLElement;
  private cleanupPanel: (() => void) | null = null;
  private currentView: ViewId = 'delivery';
  private placeSeq = 0;
  private hud: Record<string, HTMLElement> = {};

  constructor(arena: Arena, state: AppState, records: ThrowRecord[]) {
    this.arena = arena;
    this.state = state;
    this.records = records;
    this.panelEl = document.getElementById('panel')!;
    this.replay = new ReplaySession(this);
    this.live = new LiveSession(this);
    this.cacheHud();
  }

  /* ---------------- 外壳 ---------------- */

  mountShell(): void {
    document.querySelectorAll<HTMLButtonElement>('#tabs [data-view]').forEach((btn) => {
      btn.addEventListener('click', () => this.navigate(btn.dataset.view as ViewId));
    });
    const camBtn = document.getElementById('camera-toggle') as HTMLButtonElement;
    const syncCamBtn = () => {
      const top = this.state.cameraMode === 'top';
      camBtn.textContent = top ? '🗺 俯视视角' : '📹 比赛视角';
      camBtn.classList.toggle('btn-primary', top);
    };
    camBtn.addEventListener('click', () => {
      const next: CameraMode = this.state.cameraMode === 'broadcast' ? 'top' : 'broadcast';
      this.state.cameraMode = next;
      this.arena.setCameraMode(next);
      syncCamBtn();
      void idb.setKV('cameraMode', next);
      uiToast(next === 'top' ? '已切换为俯视（战术地图）视角' : '已切换为比赛（投壶后方）视角', 'info');
    });
    syncCamBtn();

    const fpsBadge = document.getElementById('fps-badge')!;
    window.setInterval(() => {
      const fps = this.arena.fps;
      fpsBadge.textContent = `${fps} FPS`;
      fpsBadge.classList.toggle('fps-good', fps >= 55);
      fpsBadge.classList.toggle('fps-mid', fps >= 40 && fps < 55);
      fpsBadge.classList.toggle('fps-bad', fps < 40);
    }, 500);

    this.setLegend(
      '<div class="legend-title">图例</div>' +
      '<div class="legend-item"><i class="legend-dot" style="background:#e11d48"></i>红壶 / 投出壶</div>' +
      '<div class="legend-item"><i class="legend-dot" style="background:#facc15"></i>黄壶 / 预置壶</div>' +
      '<div class="legend-item"><i class="legend-ring"></i>碰撞位置</div>',
    );

    this.navigate('delivery');
  }

  private cacheHud(): void {
    for (const id of ['hud-phase', 'hud-speed', 'hud-dist', 'hud-z', 'hud-tee', 'hud-curl', 'hud-sweep', 'hud-coll']) {
      const node = document.getElementById(id);
      if (node) this.hud[id] = node;
    }
  }

  setHud(patch: Partial<Record<string, string>>): void {
    for (const [k, v] of Object.entries(patch)) {
      const node = this.hud[k];
      if (node && v !== undefined) node.textContent = v;
    }
  }

  resetHud(): void {
    this.setHud({
      'hud-phase': '待命', 'hud-speed': '0.00 m/s', 'hud-dist': '0.0 m',
      'hud-z': `${RINK.releaseZ.toFixed(1)} m`, 'hud-tee': `${(RINK.teeZ - RINK.releaseZ).toFixed(1)} m`,
      'hud-curl': '0.00 m', 'hud-sweep': '0%', 'hud-coll': '0',
    });
  }

  setLegend(html: string): void {
    const elNode = document.getElementById('legend');
    if (elNode) elNode.innerHTML = html;
  }

  navigate(v: ViewId): void {
    this.currentView = v;
    document.querySelectorAll<HTMLButtonElement>('#tabs [data-view]').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === v);
    });
    this.cleanupPanel?.();
    this.cleanupPanel = null;
    this.panelEl.replaceChildren();
    const mount = PANELS[v];
    const cleanup = mount(this.panelEl, this);
    this.cleanupPanel = typeof cleanup === 'function' ? cleanup : null;
  }

  /* ---------------- AppContext 数据动作 ---------------- */

  async refreshRecords(): Promise<void> {
    this.records = await idb.getAllRecords();
  }

  openReplay(id: string): void {
    const r = this.records.find((x) => x.id === id);
    if (!r) {
      uiToast('未找到该记录', 'warn');
      return;
    }
    this.live.reset();
    this.replay.load(r);
    this.navigate('replay');
  }

  toast(msg: string, kind: 'info' | 'ok' | 'warn' = 'info'): void {
    uiToast(msg, kind);
  }

  async seed200(): Promise<number> {
    const seed = (Date.now() % 2_000_000_000) >>> 0;
    const batch = generateTestRecords(200, seed);
    await idb.bulkPutRecords(batch);
    await this.refreshRecords();
    this.bus.emit('records-changed');
    return batch.length;
  }

  async deleteRecord(id: string): Promise<void> {
    await idb.deleteRecord(id);
    await this.refreshRecords();
    this.bus.emit('records-changed');
    if (this.replay.record?.id === id) this.replay.clear();
  }

  async clearRecords(): Promise<void> {
    await idb.clearRecords();
    this.records = [];
    this.bus.emit('records-changed');
    this.replay.clear();
  }

  addExtraStone(x: number, z: number): void {
    const stone: StoneInit = {
      id: `placed-${++this.placeSeq}`,
      team: this.state.placementTeam,
      x: Math.round(x * 100) / 100,
      z: Math.round(z * 100) / 100,
    };
    this.state.extraStones.push(stone);
    this.syncExtraStonesToArena();
    this.bus.emit('extras-changed');
  }

  removeExtraStone(id: string): void {
    this.state.extraStones = this.state.extraStones.filter((s) => s.id !== id);
    this.syncExtraStonesToArena();
    this.bus.emit('extras-changed');
  }

  clearExtraStones(): void {
    this.state.extraStones = [];
    this.syncExtraStonesToArena();
    this.bus.emit('extras-changed');
  }

  loadExtraLayout(stones: StoneInit[]): void {
    this.state.extraStones = stones.map((s, i) => ({ ...s, id: `${s.id}-${i}` }));
    this.syncExtraStonesToArena();
    this.bus.emit('extras-changed');
    uiToast(`已载入 ${stones.length} 只预置壶`, 'ok');
  }

  syncExtraStonesToArena(): void {
    this.arena.clearAllDynamic();
    this.arena.setZones(this.state.plan.zones);
    this.arena.syncStones(
      this.state.extraStones.map((s) => ({ id: s.id, team: s.team, x: s.x, z: s.z, angle: 0 })),
    );
    this.resetHud();
  }

  /** 每帧由 Arena 循环调用 */
  frame(dt: number): void {
    if (this.live.isActive()) {
      this.live.frame(dt);
    } else if (this.replay.record) {
      this.replay.frame(dt);
    }
  }
}

/* ================= 实时投壶会话 ================= */

class LiveSession implements LiveController {
  phase: 'idle' | 'running' | 'paused' | 'done' = 'idle';
  private app: App;
  private engine: CurlingEngine | null = null;
  private pair: ReturnType<typeof runSweepPair> | null = null;
  private placement = false;
  private savedRecordId: string | null = null;

  constructor(app: App) {
    this.app = app;
  }

  get placementActive(): boolean {
    return this.placement;
  }

  isActive(): boolean {
    return this.engine !== null;
  }

  start(): void {
    const { state, arena, bus } = this.app;
    this.app.replay.clear(); // 舞台所有权交给实时会话
    const d = state.delivery;
    const inits: StoneInit[] = [
      deliveryToInit(d, 'delivered', 0),
      ...state.extraStones.map((s) => ({ ...s })),
    ];
    this.engine = new CurlingEngine(state.ice, state.plan, inits, {
      angleDeg: d.angleDeg,
      startX: d.startX,
    });
    this.pair = state.compareOnLaunch ? runSweepPair(state.ice, d, state.plan) : null;
    this.phase = 'running';
    this.savedRecordId = null;

    arena.clearAllDynamic();
    arena.setZones(state.plan.zones);
    arena.setPlacement(false, state.placementTeam, () => {});
    this.placement = false;
    bus.emit('live:phase', this.phase);
    this.app.resetHud();
    this.app.setLegend(
      '<div class="legend-title">实时轨迹</div>' +
      `<div class="legend-item"><i class="legend-line" style="background:#${TEAM_COLORS[0].toString(16).padStart(6, '0')}"></i>投出壶轨迹</div>` +
      '<div class="legend-item"><i class="legend-ring"></i>碰撞位置</div>',
    );
  }

  frame(dt: number): void {
    const engine = this.engine;
    if (!engine) return;
    if (this.phase === 'running') {
      engine.advanceFrame(dt);
      this.syncArena();
      this.updateHud();
      if (engine.allStopped()) void this.finish();
    }
  }

  private syncArena(): void {
    const engine = this.engine!;
    this.app.arena.syncStones(
      engine.stones.map((s) => ({ id: s.id, team: s.team, x: s.x, z: s.z, angle: s.angle })),
    );
    this.app.arena.updateTrails(
      engine.stones.map((s) => ({
        id: s.id,
        color: TEAM_COLORS[s.team],
        points: s.path.map((p) => ({ x: p[1], z: p[2] })),
      })),
    );
    const d = engine.delivered;
    if (d.sweep > 0.02 && d.moving) {
      this.app.arena.sweepFx = {
        active: true, x: d.x, z: d.z,
        heading: Math.atan2(d.vx, d.vz), intensity: d.sweep,
      };
    } else {
      this.app.arena.sweepFx.active = false;
    }
  }

  private updateHud(): void {
    const engine = this.engine!;
    const d = engine.delivered;
    const speed = Math.hypot(d.vx, d.vz);
    const rho = Math.hypot(d.x, d.z - RINK.teeZ);
    this.app.setHud({
      'hud-phase': this.phase === 'paused' ? '已暂停' : '滑行中',
      'hud-speed': `${speed.toFixed(2)} m/s`,
      'hud-dist': `${d.distance.toFixed(1)} m`,
      'hud-z': `${d.z.toFixed(1)} m`,
      'hud-tee': `${rho.toFixed(2)} m`,
      'hud-curl': `${d.x >= 0 ? '+' : ''}${d.x.toFixed(2)} m`,
      'hud-sweep': `${Math.round(d.sweep * 100)}%`,
      'hud-coll': String(d.collisionCount),
    });
  }

  togglePause(): void {
    if (this.phase === 'running') {
      this.phase = 'paused';
      this.app.arena.sweepFx.active = false;
    } else if (this.phase === 'paused') {
      this.phase = 'running';
    }
    this.app.bus.emit('live:phase', this.phase);
    this.app.setHud({ 'hud-phase': this.phase === 'paused' ? '已暂停' : '滑行中' });
  }

  reset(): void {
    this.engine = null;
    this.pair = null;
    this.phase = 'idle';
    this.app.replay.clear();
    this.app.arena.sweepFx.active = false;
    this.app.arena.setPlacement(false, this.app.state.placementTeam, () => {});
    this.placement = false;
    this.app.arena.clearAllDynamic();
    this.app.arena.setZones(this.app.state.plan.zones);
    this.app.arena.syncStones(
      this.app.state.extraStones.map((s) => ({ id: s.id, team: s.team, x: s.x, z: s.z, angle: 0 })),
    );
    this.app.resetHud();
    this.app.bus.emit('live:phase', 'idle');
  }

  setPlacement(on: boolean): void {
    this.placement = on;
    this.app.arena.setPlacement(on, this.app.state.placementTeam, (x, z) => {
      this.app.addExtraStone(x, z);
    });
  }

  private async finish(): Promise<void> {
    const engine = this.engine!;
    const output = engine.finalize();
    this.phase = 'done';
    this.app.arena.sweepFx.active = false;
    this.app.bus.emit('live:phase', 'done');
    this.app.setHud({ 'hud-phase': '已停稳' });

    const { state } = this.app;
    const record: ThrowRecord = {
      id: `manual-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      createdAt: Date.now(),
      player: state.player,
      source: 'manual',
      ice: { ...state.ice },
      delivery: { ...state.delivery },
      sweep: { enabled: state.plan.enabled, zones: state.plan.zones.map((z) => ({ ...z })) },
      result: output.result,
      paths: Object.fromEntries(
        engine.stones.map((s) => [
          s.id,
          { team: s.team, points: compactPath(output.paths[s.id] ?? s.path, 500) },
        ]),
      ),
      events: output.events,
    };
    if (this.pair) {
      record.compare = {
        noSweep: {
          result: this.pair.noSweep.result,
          points: compactPath(this.pair.noSweep.paths.delivered, 360),
        },
        swept: {
          result: this.pair.swept.result,
          points: compactPath(this.pair.swept.paths.delivered, 360),
        },
      };
      // 干净的对比叠加（替换实时轨迹层）
      const toPts = (t: [number, number, number, number][]) => t.map((p) => ({ x: p[1], z: p[2] }));
      this.app.arena.clearTrails();
      this.app.arena.setOverlay([
        { key: 'no', color: 0xf87171, points: toPts(record.compare.noSweep.points), dashed: true },
        { key: 'yes', color: 0x22d3ee, points: toPts(record.compare.swept.points), lineWidth: 4 },
      ]);
      this.app.setLegend(
        '<div class="legend-title">刷冰前后对比</div>' +
        '<div class="legend-item"><i class="legend-line" style="background:transparent;background-image:repeating-linear-gradient(90deg,#f87171 0 7px,transparent 7px 13px)"></i>无刷冰</div>' +
        '<div class="legend-item"><i class="legend-line" style="background:#22d3ee"></i>刷冰后（更远更直）</div>',
      );
    }
    this.app.arena.setMarkers(output.events.map((e) => ({ x: e.x, z: e.z, kind: 'collision' as const, color: 0xfb923c })));

    await idb.putRecord(record);
    this.savedRecordId = record.id;
    await this.app.refreshRecords();
    this.app.bus.emit('records-changed');
    this.app.bus.emit('live:done', record);
  }
}

/* ================= 轨迹回放控制器 ================= */

class ReplaySession implements ReplayController {
  record: ThrowRecord | null = null;
  t = 0;
  playing = false;
  speed = 1;
  compareMode = false;
  private app: App;

  constructor(app: App) {
    this.app = app;
  }

  get duration(): number {
    if (!this.record) return 0;
    let d = 0;
    for (const pd of Object.values(this.record.paths)) {
      const pts = pd.points;
      if (pts.length) d = Math.max(d, pts[pts.length - 1][0]);
    }
    return d;
  }

  load(record: ThrowRecord): void {
    this.record = record;
    this.t = 0;
    this.playing = true;
    this.compareMode = false;
    const arena = this.app.arena;
    arena.clearAllDynamic();
    arena.setZones(this.app.state.plan.zones);
    this.buildPrimaryOverlay();
    arena.setMarkers(record.events.map((e) => ({ x: e.x, z: e.z, kind: 'collision' as const, color: 0xfb923c })));
    this.syncStones();
    this.app.setLegend(
      `<div class="legend-title">回放 · ${record.player} · ${new Date(record.createdAt).toLocaleString('zh-CN', { hour12: false })}</div>` +
      Object.entries(record.paths).map(([id, pd]) =>
        `<div class="legend-item"><i class="legend-dot" style="background:#${TEAM_COLORS[pd.team].toString(16).padStart(6, '0')}"></i>${id}（${pd.team === 0 ? '红' : '黄'}）</div>`).join('') +
      '<div class="legend-item"><i class="legend-ring"></i>碰撞点</div>',
    );
    this.app.bus.emit('replay:loaded', record.id);
  }

  private buildPrimaryOverlay(): void {
    if (!this.record) return;
    this.app.arena.setOverlay(
      Object.entries(this.record.paths).map(([id, pd]) => ({
        key: `path-${id}`,
        color: TEAM_COLORS[pd.team],
        points: pd.points.map((p) => ({ x: p[1], z: p[2] })),
        opacity: 0.5,
        lineWidth: 2.4,
      })),
    );
  }

  private buildCompareOverlay(): void {
    if (!this.record?.compare) return;
    const c = this.record.compare;
    const toPts = (pts: [number, number, number, number][]) => pts.map((p) => ({ x: p[1], z: p[2] }));
    this.app.arena.setOverlay([
      { key: 're-no', color: 0xf87171, points: toPts(c.noSweep.points), dashed: true, opacity: 0.95 },
      { key: 're-yes', color: 0x22d3ee, points: toPts(c.swept.points), opacity: 0.98, lineWidth: 4 },
    ]);
    this.app.setLegend(
      '<div class="legend-title">刷冰前后对比</div>' +
      '<div class="legend-item"><i class="legend-line" style="background:transparent;background-image:repeating-linear-gradient(90deg,#f87171 0 7px,transparent 7px 13px)"></i>无刷冰</div>' +
      '<div class="legend-item"><i class="legend-line" style="background:#22d3ee"></i>刷冰后</div>',
    );
  }

  setCompareMode(on: boolean): void {
    this.compareMode = on;
    if (on) this.buildCompareOverlay();
    else this.buildPrimaryOverlay();
  }

  frame(dt: number): void {
    if (!this.record || !this.playing) return;
    this.t += dt * this.speed;
    if (this.t >= this.duration) {
      this.t = this.duration;
      this.playing = false;
    }
    this.syncStones();
  }

  private syncStones(): void {
    if (!this.record) return;
    const views = Object.entries(this.record.paths).map(([id, pd]) => {
      const s = samplePath(pd.points, this.t);
      return { id, team: pd.team, x: s.x, z: s.z, angle: s.angle };
    });
    this.app.arena.syncStones(views);
  }

  togglePlay(): void {
    if (!this.record) return;
    if (this.t >= this.duration - 0.05) this.t = 0;
    this.playing = !this.playing;
    if (this.playing) this.syncStones();
  }

  setPlaying(p: boolean): void {
    this.playing = p;
  }

  seek(t: number): void {
    this.t = Math.max(0, Math.min(this.duration, t));
    this.syncStones();
  }

  setSpeed(s: number): void {
    this.speed = s;
  }

  clear(): void {
    this.record = null;
    this.t = 0;
    this.playing = false;
    this.compareMode = false;
    this.app.arena.clearAllDynamic();
    this.app.setLegend(
      '<div class="legend-title">图例</div>' +
      '<div class="legend-item"><i class="legend-dot" style="background:#e11d48"></i>红壶</div>' +
      '<div class="legend-item"><i class="legend-dot" style="background:#facc15"></i>黄壶</div>',
    );
  }
}

/* ================= 启动 ================= */

export async function startApp(): Promise<void> {
  const stage = document.getElementById('stage');
  if (!stage) throw new Error('缺少 #stage 容器');

  const arena = new Arena(stage);

  const ice = await idb.getKV('ice', { ...DEFAULT_ICE });
  const delivery = await idb.getKV('delivery', { ...DEFAULT_DELIVERY });
  const plan = await idb.getKV<SweepPlan>('plan', defaultSweepPlan());
  const player = await idb.getKV('player', '队员A');
  const cameraMode = await idb.getKV<CameraMode>('cameraMode', 'broadcast');

  let records = await idb.getAllRecords();
  if (records.length === 0) {
    // 首次启动：自动造 200 次测试投壶（与 scripts/sim-check.ts 同一生成器）
    const seedBatch = generateTestRecords(200);
    await idb.bulkPutRecords(seedBatch);
    records = seedBatch;
  }

  const state: AppState = {
    player,
    ice,
    delivery,
    plan,
    cameraMode,
    extraStones: [],
    placementTeam: 0,
    compareOnLaunch: false,
  };

  const app = new App(arena, state, records);
  arena.onFrame = (dt) => app.frame(dt);
  // 调试 / 科研组排查入口（浏览器控制台可访问 __curling）
  (window as unknown as { __curling?: unknown }).__curling = { app, arena };

  if (cameraMode === 'top') arena.setCameraMode('top');
  arena.setZones(plan.zones);

  app.mountShell();
  app.resetHud();

  // 隐藏启动遮罩
  const boot = document.getElementById('boot');
  if (boot) {
    boot.classList.add('boot-hide');
    setTimeout(() => boot.remove(), 600);
  }
}
