/**
 * 冰壶物理引擎(纯 TypeScript,无渲染依赖)
 *
 * 模型假设(科研组可调):
 * - 冰面动摩擦系数 μ 由冰温与点冰(pebble)状态决定;冰越冷 μ 略低(冰更快)。
 * - 弧线( curl )来自旋转与冰面的侧向作用:侧向加速度 ∝ 角速度 ω × sqrt(v),
 *   方向为速度方向的右侧(顺时针 ω>0 时壶向右弯,从投壶者视角)。
 * - 刷冰融化点冰表层 → μ 下降(壶更远),侧向系数下降(壶更直)。
 * - 角速度缓慢衰减;碰撞为等质量圆盘弹性碰撞(恢复系数 0.85)。
 */

export const SHEET = {
  width: 4.42,        // 冰道宽 (m)
  length: 38,         // 仿真区域:出手点到挡板 (m)
  hogZ: 6.4,          // 近端起踏线/前卫线的参考
  teeZ: 28.83,        // 圆心(本垒圆心)距出手点
  houseRadius: 1.83,  // 大本营半径 12ft
  stoneRadius: 0.145, // 壶半径
  stoneMass: 19.96,   // 壶质量 kg
  g: 9.81,
};

export type Pebble = 'fresh' | 'normal' | 'worn';

export interface IceConditions {
  tempC: number;   // 冰温 -9 ~ -2 ℃
  pebble: Pebble;  // 点冰颗粒状态
}

export interface IceModel {
  mu: number;     // 动摩擦系数
  curlK: number;  // 弧线系数
}

export function iceModel(ice: IceConditions): IceModel {
  // 基准:-5.5℃ / normal 点冰
  let mu = 0.0078 + (ice.tempC + 5.5) * 0.00035;
  let curlK = 0.005;
  const pebbleMu: Record<Pebble, number> = { fresh: 1.06, normal: 1.0, worn: 0.9 };
  const pebbleCurl: Record<Pebble, number> = { fresh: 1.15, normal: 1.0, worn: 0.72 };
  mu *= pebbleMu[ice.pebble];
  curlK *= pebbleCurl[ice.pebble];
  return { mu, curlK };
}

export const PEBBLE_LABEL: Record<Pebble, string> = {
  fresh: '新鲜颗粒',
  normal: '正常磨损',
  worn: '严重磨损',
};

/** 刷冰区段:z0..z1(距出手点 m),intensity 0..1 */
export interface SweepZone {
  id: string;
  z0: number;
  z1: number;
  intensity: number;
}

/**
 * 刷冰效果:摩擦最多降 30%(壶更远);
 * 弧线本质是摩擦的侧向分量,刷冰时它先随摩擦同比下降,再额外最多降 45%
 * (水膜润滑侧向作用)→ 壶更直。
 */
export const SWEEP_FRICTION_REDUCTION = 0.3;
export const SWEEP_CURL_REDUCTION = 0.6;

export interface StoneInit {
  x: number;
  z: number;
  vx: number;
  vz: number;
  omega: number; // 角速度 rad/s,>0 顺时针(俯视)
}

interface StoneSim extends StoneInit {
  active: boolean;
}

export interface ThrowParams {
  speed: number;    // 出手速度 m/s
  angleDeg: number; // 出手角度,相对中线,右为正
  omega: number;    // 带符号角速度
}

export function throwToInit(p: ThrowParams, x0 = 0, z0 = 0): StoneInit {
  const rad = (p.angleDeg * Math.PI) / 180;
  return {
    x: x0,
    z: z0,
    vx: p.speed * Math.sin(rad),
    vz: p.speed * Math.cos(rad),
    omega: p.omega,
  };
}

export interface SimConfig {
  ice: IceConditions;
  sweeps: SweepZone[];
  maxTime?: number;
}

export const SIM_DT = 1 / 240; // 固定物理步长,保证 60fps 下稳定

/** 增量式仿真器:渲染循环按固定步长驱动,也支持离线一口气跑完 */
export class Simulator {
  stones: StoneSim[];
  t = 0;
  done = false;
  steps = 0;
  private mu: number;
  private curlK: number;
  private sweeps: SweepZone[];
  private maxTime: number;

  constructor(inits: StoneInit[], cfg: SimConfig) {
    const m = iceModel(cfg.ice);
    this.mu = m.mu;
    this.curlK = m.curlK;
    this.sweeps = cfg.sweeps;
    this.maxTime = cfg.maxTime ?? 60;
    this.stones = inits.map((s) => ({ ...s, active: Math.hypot(s.vx, s.vz) > 1e-4 }));
  }

  private sweepIntensityAt(z: number): number {
    let best = 0;
    for (const zn of this.sweeps) {
      if (z >= zn.z0 && z <= zn.z1 && zn.intensity > best) best = zn.intensity;
    }
    return best;
  }

  /** 推进一个固定步长,返回是否仍在进行 */
  step(): boolean {
    if (this.done) return false;
    const DT = SIM_DT;
    const R = SHEET.stoneRadius;
    let anyActive = false;

    for (const s of this.stones) {
      if (!s.active) continue;
      const v = Math.hypot(s.vx, s.vz);
      if (v < 0.01) {
        s.vx = 0; s.vz = 0; s.active = false;
        continue;
      }
      anyActive = true;
      const inten = this.sweepIntensityAt(s.z);
      const fricFactor = 1 - SWEEP_FRICTION_REDUCTION * inten;
      const muE = this.mu * fricFactor;
      const ckE = this.curlK * fricFactor * (1 - SWEEP_CURL_REDUCTION * inten);
      const a = muE * SHEET.g;
      const nx = s.vx / v;
      const nz = s.vz / v;
      // 摩擦减速(逆速度方向)
      let ax = -a * nx;
      let az = -a * nz;
      // 弧线侧向加速度:垂直于速度,ω>0 向右。
      // 低速时单位距离旋转圈数更多 → 弧线主要在末段形成(与实测一致),
      // 因此刷冰延长的高速段几乎不增加弧线,而区段内水膜显著抑制侧向作用。
      const lat = ckE * s.omega * Math.min(Math.max(2.2 / Math.max(v, 0.4), 0.6), 4);
      ax += lat * nz;
      az += -lat * nx;
      s.vx += ax * DT;
      s.vz += az * DT;
      s.x += s.vx * DT;
      s.z += s.vz * DT;
      s.omega *= Math.exp(-0.008 * DT);
      // 两侧边界
      const xLim = SHEET.width / 2 - R;
      if (Math.abs(s.x) > xLim) {
        s.x = Math.sign(s.x) * xLim;
        s.vx = 0;
      }
      // 冲出后端挡板
      if (s.z > SHEET.length) {
        s.active = false;
        s.vx = 0; s.vz = 0;
      }
    }

    // 壶间碰撞(等质量圆盘,恢复系数 0.85)
    const n = this.stones.length;
    const minD = 2 * R;
    for (let i = 0; i < n; i++) {
      const a = this.stones[i];
      for (let j = i + 1; j < n; j++) {
        const b = this.stones[j];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d2 = dx * dx + dz * dz;
        if (d2 >= minD * minD || d2 < 1e-12) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const nz = dz / d;
        const overlap = (minD - d) / 2;
        a.x -= nx * overlap; a.z -= nz * overlap;
        b.x += nx * overlap; b.z += nz * overlap;
        const rvn = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
        if (rvn < 0) {
          const e = 0.85;
          const jimp = (-(1 + e) * rvn) / 2;
          a.vx -= jimp * nx; a.vz -= jimp * nz;
          b.vx += jimp * nx; b.vz += jimp * nz;
          a.active = true;
          b.active = true;
          anyActive = true;
        }
      }
    }

    this.t += DT;
    this.steps++;
    if (!anyActive || this.t >= this.maxTime) {
      this.done = true;
      return false;
    }
    return true;
  }
}

export type TrajSample = [number, number, number]; // [t, x, z]

export interface SimOutput {
  /** 每只壶的轨迹采样 */
  samples: TrajSample[][];
  /** 每只壶最终位置 */
  finals: { x: number; z: number }[];
  time: number;
  steps: number;
}

/** 离线一次性仿真(用于对照轨迹 / 批量测试) */
export function simulate(
  inits: StoneInit[],
  cfg: SimConfig,
  sampleDt = 0.05,
): SimOutput {
  const sim = new Simulator(inits, cfg);
  const samples: TrajSample[][] = inits.map(() => []);
  let nextSample = 0;
  while (sim.step()) {
    if (sim.t >= nextSample) {
      for (let i = 0; i < sim.stones.length; i++) {
        samples[i].push([sim.t, sim.stones[i].x, sim.stones[i].z]);
      }
      nextSample += sampleDt;
    }
  }
  // 终点补一帧
  for (let i = 0; i < sim.stones.length; i++) {
    samples[i].push([sim.t, sim.stones[i].x, sim.stones[i].z]);
  }
  return {
    samples,
    finals: sim.stones.map((s) => ({ x: s.x, z: s.z })),
    time: sim.t,
    steps: sim.steps,
  };
}

/** 距圆心(大本营中心)距离 */
export function distToButton(x: number, z: number): number {
  return Math.hypot(x, z - SHEET.teeZ);
}

export function inHouse(x: number, z: number): boolean {
  return distToButton(x, z) <= SHEET.houseRadius;
}
