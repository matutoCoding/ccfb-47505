/** 轨迹采样与回放插值 */
import type { PathTuple } from './types';

/** 按时间 t 在轨迹点中线性插值，返回位置与壶身转角 */
export function samplePath(points: PathTuple[], t: number): { x: number; z: number; angle: number } {
  if (points.length === 0) return { x: 0, z: 0, angle: 0 };
  if (t <= points[0][0]) return { x: points[0][1], z: points[0][2], angle: points[0][3] ?? 0 };
  const last = points[points.length - 1];
  if (t >= last[0]) return { x: last[1], z: last[2], angle: last[3] ?? 0 };

  // 二分查找所在区间
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  const a = points[lo];
  const b = points[hi];
  const span = b[0] - a[0] || 1;
  const k = (t - a[0]) / span;
  return {
    x: a[1] + (b[1] - a[1]) * k,
    z: a[2] + (b[2] - a[2]) * k,
    angle: (a[3] ?? 0) + ((b[3] ?? 0) - (a[3] ?? 0)) * k,
  };
}

export function pathDuration(points: PathTuple[]): number {
  return points.length ? points[points.length - 1][0] : 0;
}
