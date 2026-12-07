/**
 * 冰场尺寸与场地常量。
 * 数据依据世界冰壶联合会（World Curling）规则中的标准场地口径换算：
 *  - 场地长 146~150 ft（取标准上限 150 ft = 45.72 m，端板到端板）
 *  - 宽 14.5~16.5 ft（取 15.6 ft ≈ 4.75 m）
 *  - Tee 线距最近端板 16 ft（4.877 m）
 *  - Hog 线距最近端板 37 ft（11.278 m），即距 Tee 21 ft（6.401 m）
 *  - Back 线为 12 ft 圈后缘，距 Tee 6 ft（1.829 m）
 *  - Hack 距 Tee（按钮）12 ft（3.658 m），即距端板 4 ft（1.219 m）
 *  - 大本营四环半径：12ft=1.829 / 8ft=1.219 / 4ft=0.610 / 按钮 1ft 直径≈0.152
 *  - 壶最大周长 914 mm → 直径约 0.291 m，质量 17.24~19.96 kg
 */

export const FT = 0.3048;

export const RINK = {
  /** 端板到端板总长 m */
  length: 150 * FT, // 45.72
  /** 冰面宽 m */
  width: 4.75,
  /** 中线 x */
  centerX: 0,
  /** 投壶端（近端）Tee 线 z */
  nearTeeZ: 16 * FT, // 4.877
  /** 目标端（远端）Tee 线 z（营心） */
  teeZ: 134 * FT, // 40.843
  /** 投壶端 Hog 线 z */
  nearHogZ: 37 * FT, // 11.278
  /** 目标端 Hog 线 z —— 投出壶必须越过此线，否则 hogged */
  hogZ: 113 * FT, // 34.442
  /** 投壶端 Back 线 z */
  nearBackZ: 10 * FT, // 3.048
  /** 目标端 Back 线 z（越过即 out） */
  backZ: 140 * FT, // 42.672
  /** 投壶端 Hack z */
  hackZ: 4 * FT, // 1.219
  /** 目标端 Hack z（对称） */
  farHackZ: 150 * FT - 4 * FT, // 44.501
  /** 出手时壶心初始 z（壶置于 Hack 前方） */
  releaseZ: 2.35,
  /** 侧线 / 侧板 x */
  sideLineX: 4.75 / 2, // 2.375
  boardX: 2.46,
  boardZMin: 0.12,
  boardZMax: 45.6,
} as const;

/** 大本营各圈半径（米），从小到大 */
export const HOUSE_R = {
  button: 0.152,
  four: 2 * FT, // 0.610
  eight: 4 * FT, // 1.219
  twelve: 6 * FT, // 1.829
} as const;

export const STONE = {
  radius: 0.145, // 直径约 0.29
  mass: 19.96, // kg（规则上限，碰撞冲量按质量比计算）
  /** 有效碰撞恢复系数（花岗岩-花岗岩，近弹性） */
  restitution: 0.9,
  /** 侧板碰撞恢复系数（软垫板） */
  wallRestitution: 0.35,
} as const;

export const TEAM_COLORS = {
  0: 0xe11d48, // 红
  1: 0xfacc15, // 黄
} as const;

export const TEAM_CSS = {
  0: '#e11d48',
  1: '#facc15',
} as const;

export const ZONE_LABEL: Record<string, string> = {
  button: '按钮',
  four: '4 英尺圈',
  eight: '8 英尺圈',
  twelve: '12 英尺圈（大本营）',
  outside: '营外',
  hog: '未过 Hog 线',
  out: '越过底线',
};

/** 默认冰况（省队常见训练冰：约 -4.5℃，标准点冰） */
export const DEFAULT_ICE = {
  tempC: -4.5,
  pebbleDensity: 0.55,
  pebbleSize: 0.45,
} as const;

/** 默认出手参数（约 2.62 m/s 可停在营心附近） */
export const DEFAULT_DELIVERY = {
  speed: 2.62,
  angleDeg: 0,
  spin: 1 as const,
  spinRate: 0.9,
  startX: 0,
};

/** 默认刷冰方案：末段（远端 Hog 后到大本营）中等力度刷冰，增益约 1~2m 且明显变直 */
export function defaultSweepPlan() {
  return {
    enabled: true,
    zones: [
      { id: 'zone-default', zLow: 31.0, zHigh: 42.0, intensity: 0.7 },
    ],
  };
}

export const PLAYER_NAMES = ['队员A', '队员B', '队员C', '队员D'];

/** 把 z 坐标映射为场地纵向位置描述（供 UI） */
export function zToLabel(z: number): string {
  if (Math.abs(z - RINK.teeZ) < 1.2) return '远端大本营';
  if (Math.abs(z - RINK.hogZ) < 1.0) return '远端 Hog 线';
  if (Math.abs(z - RINK.nearHogZ) < 1.0) return '近端 Hog 线';
  if (z < RINK.nearHogZ) return '投壶区';
  if (z > RINK.hogZ) return '远端前场';
  return '中段滑行区';
}
