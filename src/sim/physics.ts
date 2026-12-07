/**
 * 冰壶滑行物理引擎（自研，零依赖）
 *
 * 模型要点（训练仿真口径，参数经 200 次配对测试标定）：
 *  1. 冰面摩擦：等效摩擦系数 μ 由冰温、点冰密度/大小决定；沿速度反方向做匀减速积分。
 *  2. 旋转弧线：横向加速度由壶角速度、速度相关的弧线因子（低速段弯得更明显）、
 *     冰况弧线系数决定，方向垂直于瞬时速度，形成连续弯曲轨迹。
 *  3. 刷冰耦合：刷冰区段内按强度降低等效摩擦（壶走得更远），同时抑制非对称摩擦
 *     造成的横向弧线（壶走得更直）；区段边缘做平滑过渡，避免突变。
 *  4. 多壶碰撞：固定 120Hz 子步 + 冲量法（恢复系数 0.9）+ 位置修正，O(n²)，
 *     16 壶同场单步仅百余次成对检测，满足 60fps 预算。
 *  5. 边界：侧板/端板软碰撞反弹。
 *
 * 该模块不 import three / DOM，可被 Node 脚本（tsx）直接执行做批量验证。
 */

import { RINK, HOUSE_R, STONE } from './rink';
import type {
  CollisionEvent,
  DeliveryParams,
  IceCondition,
  PathTuple,
  SimOutput,
  StoneInit,
  SweepPlan,
  SweepZone,
  ThrowResult,
  ZoneId,
} from './types';

export const FIXED_DT = 1 / 120; // 物理固定步长 120Hz
const SAMPLE_INTERVAL = 0.05; // 轨迹采样 20Hz
const STOP_SPEED = 0.03; // m/s，低于此速度视为停稳
const G = 9.81;

/* ---------------- 可调标定参数 ---------------- */
/** 弧线横向加速度系数（a_lat = CURL_COEFF * ω * shape * iceFactor * sweepFactor） */
export const CURL_COEFF = 0.008;
/** 刷冰满强度时摩擦系数最大下降比例（训练标定：真实刷冰增距约 1~3m） */
export const SWEEP_FRICTION_REDUCTION = 0.2;
/** 刷冰满强度时弧线加速度最大抑制比例 */
export const SWEEP_CURL_REDUCTION = 0.75;
/** 刷冰区段边缘平滑宽度 m */
const ZONE_EDGE = 0.9;
/** 碰撞有效相对接近速度阈值（低于则不计碰撞事件） */
const HIT_EVENT_SPEED = 0.25;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/* ---------------- 冰况 -> 摩擦 / 弧线 ---------------- */

/** 冰面等效动摩擦系数 μ（花岗岩-冰，训练标定区间约 0.0065 ~ 0.013） */
export function iceMu(ice: IceCondition): number {
  const mu =
    0.0076 +
    0.00032 * (ice.tempC + 6) + // 冰越暖（接近 0℃）冰面越软、摩擦越大
    0.0015 * ice.pebbleDensity + // 点冰越密，接触峰越多
    0.0005 * ice.pebbleSize; // 颗粒越大，摩擦略增
  return clamp(mu, 0.0062, 0.0135);
}

/** 冰况对弧线强度的放大系数（颗粒越密/越大、冰越暖，非对称摩擦越强、越弯） */
export function iceCurlFactor(ice: IceCondition): number {
  return clamp(
    0.72 + 0.5 * ice.pebbleDensity + 0.28 * ice.pebbleSize + 0.018 * (ice.tempC + 6),
    0.7,
    1.7,
  );
}

/** 速度相关弧线因子：壶速越低，弧线越明显（真实冰壶“后段弯得大”） */
export function curlSpeedFactor(speed: number): number {
  return clamp(1.25 / (0.8 + speed), 0.32, 1.5);
}

/** 点在刷冰区段内的影响强度 0~1（多区段取最大，边缘平滑） */
export function sweepInfluenceAt(x: number, z: number, plan: SweepPlan | null | undefined): number {
  if (!plan || !plan.enabled) return 0;
  let s = 0;
  for (const zone of plan.zones) {
    if (zone.intensity <= 0) continue;
    const lo = Math.min(zone.zLow, zone.zHigh);
    const hi = Math.max(zone.zLow, zone.zHigh);
    let w = 1;
    if (z < lo) w = clamp((z - (lo - ZONE_EDGE)) / ZONE_EDGE, 0, 1);
    else if (z > hi) w = clamp(((hi + ZONE_EDGE) - z) / ZONE_EDGE, 0, 1);
    // 横向只覆盖冰面宽度内（区段按整条冰道设定）
    if (Math.abs(x) > RINK.boardX - STONE.radius) w = 0;
    s = Math.max(s, zone.intensity * w);
  }
  return clamp(s, 0, 1);
}

/* ---------------- 运行时壶 ---------------- */

interface RStone {
  id: string;
  team: 0 | 1;
  x: number;
  z: number;
  vx: number;
  vz: number;
  omega: number; // 带符号角速度 rad/s
  angle: number; // 视觉累计转角
  radius: number;
  mass: number;
  moving: boolean;
  distance: number;
  maxSpeed: number;
  crossedHog: boolean;
  crossedBack: boolean;
  collisionCount: number;
  sweep: number;
  path: PathTuple[];
  sampleTimer: number;
  lastEventT: Record<string, number>;
}

function stoneFromInit(init: StoneInit): RStone {
  const spin = init.spin ?? 0;
  const rate = init.spinRate ?? 0.9;
  const z = init.z;
  return {
    id: init.id,
    team: init.team,
    x: init.x,
    z,
    vx: init.vx ?? 0,
    vz: init.vz ?? 0,
    omega: spin * rate,
    angle: 0,
    radius: STONE.radius,
    mass: init.mass ?? STONE.mass,
    moving: Math.hypot(init.vx ?? 0, init.vz ?? 0) > STOP_SPEED,
    distance: 0,
    maxSpeed: Math.hypot(init.vx ?? 0, init.vz ?? 0),
    crossedHog: z >= RINK.hogZ - 0.05,
    crossedBack: z >= RINK.backZ - 0.05,
    collisionCount: 0,
    sweep: 0,
    path: [[0, init.x, z, 0]],
    sampleTimer: 0,
    lastEventT: {},
  };
}

/* ---------------- 引擎 ---------------- */

export class CurlingEngine {
  readonly ice: IceCondition;
  plan: SweepPlan;
  readonly stones: RStone[];
  readonly events: CollisionEvent[] = [];
  time = 0;
  private acc = 0;
  private readonly aimAngleDeg: number;
  private readonly aimStartX: number;

  constructor(ice: IceCondition, plan: SweepPlan, inits: StoneInit[], aim?: { angleDeg: number; startX: number }) {
    this.ice = ice;
    this.plan = plan;
    this.stones = inits.map(stoneFromInit);
    this.aimAngleDeg = aim?.angleDeg ?? 0;
    this.aimStartX = aim?.startX ?? inits[0]?.x ?? 0;
  }

  get delivered(): RStone {
    return this.stones[0];
  }

  /** 真实帧驱动：内部按 120Hz 固定步长积分 */
  advanceFrame(dtSeconds: number): void {
    this.acc += clamp(dtSeconds, 0, 0.05);
    while (this.acc >= FIXED_DT) {
      this.step(FIXED_DT);
      this.acc -= FIXED_DT;
    }
  }

  allStopped(): boolean {
    return this.stones.every((s) => !s.moving);
  }

  /** 帧驱动模式下所有壶停稳后调用：补最后采样并产出结果 */
  finalize(): SimOutput {
    for (const s of this.stones) this.pushSample(s, true);
    return this.buildOutput();
  }

  /** 确定性跑完整个过程（批量测试 / 配对对比用） */
  runToEnd(maxTime = 120): SimOutput {
    let guard = 0;
    while (!this.allStopped() && this.time < maxTime && guard < 200000) {
      this.step(FIXED_DT);
      guard++;
    }
    // 收尾采样
    for (const s of this.stones) this.pushSample(s, true);
    return this.buildOutput();
  }

  step(h: number): void {
    this.time += h;
    const mu0 = iceMu(this.ice);
    const curlIce = iceCurlFactor(this.ice);

    for (const s of this.stones) {
      if (!s.moving) continue;
      const speed = Math.hypot(s.vx, s.vz);
      if (speed <= STOP_SPEED) {
        s.vx = 0;
        s.vz = 0;
        s.moving = false;
        continue;
      }

      const ux = s.vx / speed;
      const uz = s.vz / speed;

      // 刷冰影响（位置相关，每子步刷新）
      const sw = sweepInfluenceAt(s.x, s.z, this.plan);
      s.sweep = sw;

      // 1) 摩擦减速（刷冰降低摩擦）
      const muEff = mu0 * (1 - SWEEP_FRICTION_REDUCTION * sw);
      const decel = muEff * G;
      let ax = -ux * decel;
      let az = -uz * decel;

      // 2) 旋转弧线：横向单位向量 lat = (uz, -ux)（主投方向 +z 时指向 +x）
      const latX = uz;
      const latZ = -ux;
      const curlA =
        CURL_COEFF *
        s.omega *
        curlSpeedFactor(speed) *
        curlIce *
        (1 - SWEEP_CURL_REDUCTION * sw);
      ax += latX * curlA;
      az += latZ * curlA;

      const prevSpeed = speed;
      s.vx += ax * h;
      s.vz += az * h;

      // 摩擦不应使速度反向；若本步内趋于停稳则直接停
      const newSpeed = Math.hypot(s.vx, s.vz);
      if (newSpeed <= STOP_SPEED || s.vx * ux + s.vz * uz < 0) {
        s.vx = 0;
        s.vz = 0;
        s.moving = false;
      } else {
        s.x += s.vx * h;
        s.z += s.vz * h;
        s.distance += ((prevSpeed + newSpeed) / 2) * h;
        s.maxSpeed = Math.max(s.maxSpeed, newSpeed);
        s.angle += s.omega * h; // 视觉转角（角速度近似恒定）
      }

      if (s.z >= RINK.hogZ) s.crossedHog = true;
      if (s.z >= RINK.backZ) s.crossedBack = true;

      // 轨迹采样
      s.sampleTimer += h;
      if (s.sampleTimer >= SAMPLE_INTERVAL) {
        s.sampleTimer = 0;
        this.pushSample(s, false);
      }
    }

    this.resolveWalls();
    // 密集壶簇中一个子步内可能出现多接触点，做两次碰撞求解迭代保证链传递
    this.resolveCollisions();
    this.resolveCollisions();
  }

  private pushSample(s: RStone, force: boolean): void {
    const last = s.path[s.path.length - 1];
    if (!force && last && Math.abs(last[0] - this.time) < 1e-6) return;
    s.path.push([this.time, s.x, s.z, s.angle]);
    // 安全上限（单壶约 60s*20Hz=1200 点，足够）
    if (s.path.length > 2400) s.path.splice(0, s.path.length - 2400);
  }

  /* ---------------- 边界 ---------------- */

  private resolveWalls(): void {
    const e = STONE.wallRestitution;
    for (const s of this.stones) {
      const r = s.radius;
      if (s.x < -RINK.boardX + r) {
        s.x = -RINK.boardX + r;
        if (s.vx < 0) s.vx = -s.vx * e;
        s.vz *= 0.985;
      } else if (s.x > RINK.boardX - r) {
        s.x = RINK.boardX - r;
        if (s.vx > 0) s.vx = -s.vx * e;
        s.vz *= 0.985;
      }
      if (s.z < RINK.boardZMin + r) {
        s.z = RINK.boardZMin + r;
        if (s.vz < 0) s.vz = -s.vz * e;
        s.vx *= 0.985;
      } else if (s.z > RINK.boardZMax - r) {
        s.z = RINK.boardZMax - r;
        if (s.vz > 0) s.vz = -s.vz * e;
        s.vx *= 0.985;
      }
    }
  }

  /* ---------------- 多壶碰撞（冲量法） ---------------- */

  private resolveCollisions(): void {
    const list = this.stones;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dz);
        const minDist = a.radius + b.radius;
        if (dist >= minDist || dist < 1e-9) continue;

        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = minDist - dist;

        // 位置修正（按质量反比推开）
        const totalM = a.mass + b.mass;
        a.x -= nx * overlap * (b.mass / totalM);
        a.z -= nz * overlap * (b.mass / totalM);
        b.x += nx * overlap * (a.mass / totalM);
        b.z += nz * overlap * (a.mass / totalM);

        // 相对法向速度
        const rvx = b.vx - a.vx;
        const rvz = b.vz - a.vz;
        const rvn = rvx * nx + rvz * nz; // <0 表示接近
        if (rvn >= 0) continue;

        const e = STONE.restitution;
        const invSum = 1 / a.mass + 1 / b.mass;
        const impulse = (-(1 + e) * rvn) / invSum; // 冲量大小
        const ix = impulse * nx;
        const iz = impulse * nz;
        a.vx -= ix / a.mass;
        a.vz -= iz / a.mass;
        b.vx += ix / b.mass;
        b.vz += iz / b.mass;

        // 关键：被撞的静止壶获得速度后必须唤醒，否则后续积分会跳过它
        if (Math.hypot(a.vx, a.vz) > STOP_SPEED) a.moving = true;
        if (Math.hypot(b.vx, b.vz) > STOP_SPEED) b.moving = true;

        // 碰撞事件（阈值 + 同壶对冷却，避免持续接触重复记录）
        const key = `${a.id}|${b.id}`;
        const lastT = a.lastEventT[key] ?? -10;
        if (-rvn > HIT_EVENT_SPEED && this.time - lastT > 0.12) {
          a.lastEventT[key] = this.time;
          b.lastEventT[key] = this.time;
          a.collisionCount++;
          b.collisionCount++;
          this.events.push({
            t: this.time,
            x: (a.x + b.x) / 2,
            z: (a.z + b.z) / 2,
            a: a.id,
            b: b.id,
            impulse,
          });
        }
      }
    }
  }

  /* ---------------- 结果汇总 ---------------- */

  buildOutput(): SimOutput {
    const d = this.delivered;
    const result = evaluateStone(d, this.aimAngleDeg, this.aimStartX, this.time, this.events);
    // 弯出量以「到达 Tee 营心线时相对瞄准线的横向偏差」为准（教练关心的壶线），
    // 未到达 Tee 则取停点偏差；避免刷冰后滑行更长、尾段持续弯动稀释对比。
    result.curlDrift = curlAtReference(d.path, this.aimAngleDeg, this.aimStartX, RINK.teeZ);
    const paths: Record<string, PathTuple[]> = {};
    for (const s of this.stones) paths[s.id] = s.path.slice();
    return {
      time: this.time,
      result,
      deliveredId: d.id,
      paths,
      finalStones: this.stones.map((s) => ({ id: s.id, team: s.team, x: s.x, z: s.z, angle: s.angle })),
      events: this.events.slice(),
    };
  }
}

/**
 * 轨迹在参考纵向位置 refZ（通常为 Tee 线）处、相对出手瞄准射线的带符号横向偏差。
 * 轨迹 z 近似单调（碰撞反弹等情况下取第一次跨越区间插值）。
 */
export function curlAtReference(path: PathTuple[], aimAngleDeg: number, aimStartX: number, refZ: number): number {
  const theta = (aimAngleDeg * Math.PI) / 180;
  const dev = (x: number, z: number) =>
    (x - aimStartX) * Math.cos(theta) - (z - RINK.releaseZ) * Math.sin(theta);
  for (let i = 1; i < path.length; i++) {
    const za = path[i - 1][2];
    const zb = path[i][2];
    if ((za - refZ) * (zb - refZ) <= 0 && zb !== za) {
      const k = (refZ - za) / (zb - za);
      const x = path[i - 1][1] + (path[i][1] - path[i - 1][1]) * k;
      return dev(x, refZ);
    }
  }
  const last = path[path.length - 1];
  return dev(last[1], last[2]);
}

/* ---------------- 落点判定与结果 ---------------- */

export function classifyZone(s: { x: number; z: number; crossedHog: boolean; crossedBack: boolean }): ZoneId {
  if (s.crossedBack) return 'out';
  if (!s.crossedHog) return 'hog';
  const rho = Math.hypot(s.x - RINK.centerX, s.z - RINK.teeZ);
  if (rho <= HOUSE_R.button) return 'button';
  if (rho <= HOUSE_R.four) return 'four';
  if (rho <= HOUSE_R.eight) return 'eight';
  if (rho <= HOUSE_R.twelve) return 'twelve';
  return 'outside';
}

const ZONE_LABEL_MAP: Record<ZoneId, string> = {
  button: '按钮',
  four: '4 英尺圈',
  eight: '8 英尺圈',
  twelve: '12 英尺圈',
  outside: '营外',
  hog: '未过 Hog 线',
  out: '越过底线',
};
const HOUSE_ZONES: ZoneId[] = ['button', 'four', 'eight', 'twelve'];

export function evaluateStone(
  s: {
    x: number;
    z: number;
    distance: number;
    maxSpeed: number;
    collisionCount: number;
    sweep: number;
    crossedHog: boolean;
    crossedBack: boolean;
  },
  aimAngleDeg: number,
  aimStartX: number,
  duration: number,
  events: CollisionEvent[],
): ThrowResult {
  const zone = classifyZone(s);
  const theta = (aimAngleDeg * Math.PI) / 180;
  // 相对瞄准射线的带符号横向偏差：lat=(cosθ,-sinθ)
  const curlDrift = (s.x - aimStartX) * Math.cos(theta) - (s.z - RINK.releaseZ) * Math.sin(theta);
  const distToTee = Math.hypot(s.x - RINK.centerX, s.z - RINK.teeZ);
  return {
    zone,
    zoneLabel: ZONE_LABEL_MAP[zone],
    inHouse: HOUSE_ZONES.includes(zone),
    hogged: zone === 'hog',
    out: zone === 'out',
    stopX: s.x,
    stopZ: s.z,
    distToTee,
    pathLength: s.distance,
    curlDrift,
    maxSpeed: s.maxSpeed,
    duration,
    collisions: s.collisionCount,
    sweepApplied: s.sweep > 0.02,
    maxSweep: s.sweep,
  };
}

/* ---------------- 便捷入口 ---------------- */

export function deliveryToInit(p: DeliveryParams, id = 'delivered', team: 0 | 1 = 0): StoneInit {
  const theta = (p.angleDeg * Math.PI) / 180;
  return {
    id,
    team,
    x: p.startX,
    z: RINK.releaseZ,
    vx: p.speed * Math.sin(theta),
    vz: p.speed * Math.cos(theta),
    spin: p.spin,
    spinRate: p.spinRate,
  };
}

/** 单次仿真（仅投出壶或含预置壶），确定性跑完 */
export function runSimulation(
  ice: IceCondition,
  plan: SweepPlan,
  inits: StoneInit[],
  aim?: { angleDeg: number; startX: number },
): SimOutput {
  const engine = new CurlingEngine(ice, plan, inits, aim);
  return engine.runToEnd();
}

/** 同一次投壶在「无刷冰」与「给定刷冰方案」下的配对仿真（趋势验证 / 叠加对比） */
export function runSweepPair(
  ice: IceCondition,
  delivery: DeliveryParams,
  plan: SweepPlan,
): { noSweep: SimOutput; swept: SimOutput } {
  const init = deliveryToInit(delivery);
  const aim = { angleDeg: delivery.angleDeg, startX: delivery.startX };
  const noPlan: SweepPlan = { enabled: false, zones: [] };
  const activePlan: SweepPlan = { enabled: true, zones: plan.zones.map((z) => ({ ...z })) };
  const noSweep = runSimulation(ice, noPlan, [init], aim);
  const swept = runSimulation(ice, activePlan, [deliveryToInit(delivery)], aim);
  return { noSweep, swept };
}

/** 轨迹抽稀到至多 maxPoints 个点（IndexedDB 存储 / 回放用） */
export function compactPath(points: PathTuple[], maxPoints = 320): PathTuple[] {
  if (points.length <= maxPoints) return points.slice();
  const stride = Math.ceil(points.length / maxPoints);
  const out: PathTuple[] = [];
  for (let i = 0; i < points.length; i += stride) out.push(points[i]);
  const last = points[points.length - 1];
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

/** 由区段列表生成力度按比例缩放的方案（趋势曲线扫描用） */
export function scalePlanIntensity(plan: SweepPlan, k: number): SweepPlan {
  return {
    enabled: true,
    zones: plan.zones.map((z: SweepZone) => ({ ...z, intensity: clamp(z.intensity * k, 0, 1) })),
  };
}
