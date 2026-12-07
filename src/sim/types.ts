/**
 * 冰壶仿真核心类型定义（纯 TypeScript，不依赖 three / DOM，可在 Node 脚本中直接运行）
 *
 * 坐标系约定（米）：
 *   x —— 横向，+x 为投壶队员面向大本营时的左侧（俯视/比赛视角中均对应屏幕左侧）
 *   z —— 纵向，z=0 为投壶端端板，z 增大方向为投向远端大本营
 *   y —— 竖直向上
 */

/** 冰况：冰温与点冰（pebble）颗粒状态 */
export interface IceCondition {
  /** 冰面温度 ℃，规程常见区间约 -12 ~ -2 */
  tempC: number;
  /** 点冰颗粒密度 0~1（稀疏 -> 密集） */
  pebbleDensity: number;
  /** 点冰颗粒大小 0~1（细小 -> 粗大） */
  pebbleSize: number;
}

/** 旋转方向：+1 逆时针（俯视）-> 向 +x（队员左）弯；-1 顺时针 -> 向 -x 弯；0 无旋转 */
export type SpinDir = -1 | 0 | 1;

/** 一次投壶的出手参数 */
export interface DeliveryParams {
  /** 出手速度 m/s（约 1.6 ~ 3.1） */
  speed: number;
  /** 出手角度（相对中线，度），正值偏向 +x（左） */
  angleDeg: number;
  /** 旋转方向 */
  spin: SpinDir;
  /** 旋转角速度大小 rad/s（约 0.3 ~ 1.8） */
  spinRate: number;
  /** 出手横向偏移 m（默认 0，从 hack 中线出发） */
  startX: number;
}

/** 刷冰区段：沿 z 轴的一段区间，力度 0~1 */
export interface SweepZone {
  id: string;
  /** 区段靠近投壶端的 z 下界（较小值） */
  zLow: number;
  /** 区段靠近大本营端的 z 上界（较大值） */
  zHigh: number;
  /** 刷冰力度 0~1（刷冰频率/压力的综合强度） */
  intensity: number;
}

/** 刷冰方案 */
export interface SweepPlan {
  enabled: boolean;
  zones: SweepZone[];
}

export type TeamId = 0 | 1; // 0=红（投壶方），1=黄

/** 场上预置壶（碰撞练习阵型 / 回放无关） */
export interface StoneInit {
  id: string;
  team: TeamId;
  x: number;
  z: number;
  vx?: number;
  vz?: number;
  spin?: SpinDir;
  spinRate?: number;
  mass?: number;
}

/** 轨迹采样点 [时间s, x, z, 壶身转角rad] */
export type PathTuple = [number, number, number, number];

export interface CollisionEvent {
  t: number;
  x: number;
  z: number;
  a: string;
  b: string;
  /** 法向冲量大小（kg·m/s 量级，用于碰撞强度统计） */
  impulse: number;
}

/** 落点分区 */
export type ZoneId =
  | 'button'   // 按钮（最中心 0.15m）
  | 'four'      // 4 英尺圈
  | 'eight'     // 8 英尺圈
  | 'twelve'    // 12 英尺圈（大本营）
  | 'outside'   // 过 Hog 但在营外
  | 'hog'       // 未过远端 Hog 线
  | 'out';      // 越过底线

export interface ThrowResult {
  zone: ZoneId;
  zoneLabel: string;
  /** 是否停在大本营内（12ft 圈以内且未 hog/出界） */
  inHouse: boolean;
  hogged: boolean;
  out: boolean;
  stopX: number;
  stopZ: number;
  /** 距营心（tee）水平距离 m */
  distToTee: number;
  /** 轨迹总长度 m */
  pathLength: number;
  /** 相对出手瞄准射线的带符号横向弯出量 m（+ 向左） */
  curlDrift: number;
  /** 最大速度 m/s */
  maxSpeed: number;
  /** 滑行时长 s */
  duration: number;
  /** 该壶参与的有效碰撞次数 */
  collisions: number;
  /** 滑行中是否受到过刷冰影响 */
  sweepApplied: boolean;
  /** 受到的最大刷冰强度 0~1 */
  maxSweep: number;
}

/** 单次仿真完整输出 */
export interface SimOutput {
  time: number;
  result: ThrowResult;
  /** 投出壶 id（约定 inits[0]） */
  deliveredId: string;
  paths: Record<string, PathTuple[]>;
  finalStones: { id: string; team: TeamId; x: number; z: number; angle: number }[];
  events: CollisionEvent[];
}

/** 刷冰前后配对对比的一侧 */
export interface CompareSide {
  result: ThrowResult;
  points: PathTuple[];
}

/** 一条训练记录（IndexedDB 存储单元） */
export interface ThrowRecord {
  id: string;
  createdAt: number;
  player: string;
  source: 'manual' | 'seed';
  ice: IceCondition;
  delivery: DeliveryParams;
  sweep: SweepPlan;
  result: ThrowResult;
  /** 各壶轨迹（手动多壶碰撞时含全部壶；种子测试仅投出壶） */
  paths: Record<string, { team: TeamId; points: PathTuple[] }>;
  events: CollisionEvent[];
  /** 同参数下 无刷冰 vs 当前刷冰方案 的配对仿真（趋势验证 + 叠加对比） */
  compare?: {
    noSweep: CompareSide;
    swept: CompareSide;
  };
  note?: string;
}

/** 统计汇总 */
export interface StatsSummary {
  total: number;
  byZone: Record<ZoneId, number>;
  houseHits: number;
  houseRate: number;
  validCrossing: number;
  validRate: number;
  avgDistToTee: number;
  buttonCount: number;
  collisionThrows: number;
  /** 配对刷冰增益：停点向营心方向（+z）平均多走 m */
  avgSweepGainZ: number;
  /** 配对刷冰增益：轨迹长度平均增加 m */
  avgSweepGainLen: number;
  /** 刷冰使弯出量平均减小 m（正数=更直） */
  avgCurlReduction: number;
  /** 刷冰“更远”配对胜率 */
  sweepFartherRate: number;
  /** 刷冰“更直”配对胜率 */
  sweepStraighterRate: number;
  byPlayer: PlayerStat[];
  trend: { id: string; createdAt: number; player: string; distToTee: number; zone: ZoneId; house: boolean }[];
}

export interface PlayerStat {
  player: string;
  total: number;
  houseHits: number;
  houseRate: number;
  avgDistToTee: number;
}

export type ViewId = 'ice' | 'delivery' | 'sweep' | 'replay' | 'records';
export type CameraMode = 'broadcast' | 'top';
