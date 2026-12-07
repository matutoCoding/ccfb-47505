/**
 * 预置碰撞阵型（多壶练习 / 性能压力测试）
 * 坐标与 src/sim/rink.ts 一致；所有预置壶间距 ≥ 壶直径 0.29m，避免初始重叠。
 */
import { RINK } from './rink';
import type { StoneInit } from './types';

/** 常规碰撞练习阵型：大本营内 5 只 + 前场护卫 2 只（共 7 只预置壶） */
export function collisionLayout(): StoneInit[] {
  return [
    { id: 't1', team: 1, x: 0.0, z: 40.84 }, // 黄：营心
    { id: 't2', team: 1, x: 0.52, z: 40.55 },
    { id: 't3', team: 1, x: -0.55, z: 41.15 },
    { id: 't4', team: 1, x: 0.28, z: 41.32 }, // 沿 t2 被撞后的飞出方向，形成接力
    { id: 't5', team: 0, x: -0.35, z: 39.9 }, // 红：营前
    { id: 't6', team: 1, x: 0.15, z: 36.6 }, // 黄：FGZ 护卫
    { id: 't7', team: 1, x: -0.9, z: 37.4 },
  ];
}

/**
 * 16 壶压力阵型：营内 15 只壶按六边形密堆（间距 0.31m，略大于直径 0.29m），
 * 投出壶沿中线高速撞入簇前缘，冲击会沿多个接触点扩散，产生密集碰撞链。
 * 15 只预置壶 + 投出壶 = 16 只同场。
 */
export function pressureLayout16(): StoneInit[] {
  const spacing = 0.31;
  const dz = spacing * Math.sqrt(3) / 2; // 六边形行间距 ≈ 0.269
  const centerZ = RINK.teeZ;
  // 每行 [相对 z 偏移倍数, 该行 x 偏移序列]，合计 3+4+4+3+1 = 15
  const rows: { zOff: number; xs: number[]; offset: number }[] = [
    { zOff: -2 * dz, xs: [-spacing, 0, spacing], offset: 0 },
    { zOff: -dz, xs: [-1.5 * spacing, -0.5 * spacing, 0.5 * spacing, 1.5 * spacing], offset: spacing / 2 },
    { zOff: 0, xs: [-1.5 * spacing, -0.5 * spacing, 0.5 * spacing, 1.5 * spacing], offset: spacing / 2 },
    { zOff: dz, xs: [-spacing, 0, spacing], offset: 0 },
    { zOff: 2 * dz, xs: [0], offset: 0 },
  ];
  const stones: StoneInit[] = [];
  let n = 0;
  for (const row of rows) {
    for (const x of row.xs) {
      n++;
      stones.push({
        id: `p${n}`,
        team: n % 2 === 0 ? 1 : 0,
        x: Math.round(x * 1000) / 1000,
        z: Math.round((centerZ + row.zOff) * 1000) / 1000,
      });
    }
  }
  return stones;
}
