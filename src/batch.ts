import {
  simulate,
  throwToInit,
  distToButton,
  inHouse,
  type IceConditions,
  type SweepZone,
  type Pebble,
} from './physics';
import type { ThrowRecord } from './db';

export interface BatchSummary {
  n: number;
  avgExtraTravel: number;     // 刷冰平均多滑距离 (m)
  pctFarther: number;         // 刷冰更远的比例
  avgLateralReduction: number; // 横向偏差平均减少 (m)
  pctStraighter: number;      // 刷冰更直的比例
}

/** 生成 n 次随机测试投壶,每次同时算有/无刷冰两条轨迹 */
export function runBatchThrows(
  n: number,
  ice: IceConditions,
  rand: () => number = Math.random,
): { records: ThrowRecord[]; summary: BatchSummary } {
  const records: ThrowRecord[] = [];
  let sumExtra = 0;
  let sumLat = 0;
  let nFarther = 0;
  let nStraighter = 0;
  const pebbles: Pebble[] = ['fresh', 'normal', 'worn'];

  for (let i = 0; i < n; i++) {
    // 随机冰面(在当前冰温附近浮动,点冰随机)
    const iceI: IceConditions = {
      tempC: Math.round((ice.tempC + (rand() - 0.5) * 2) * 2) / 2,
      pebble: pebbles[Math.floor(rand() * 3)],
    };
    // 随机出手(投壶/进营重量区间;真实壶全程只转 1~2 圈,ω 取 0.4~1.6 rad/s)
    const params = {
      speed: 1.8 + rand() * 0.45,
      angleDeg: (rand() - 0.5) * 3,
      omega: (rand() < 0.5 ? 1 : -1) * (0.4 + rand() * 1.2),
    };
    // 随机 1~2 段刷冰(覆盖中后段直到末段,贴近真实刷冰——末段正是保直的关键)
    const sweeps: SweepZone[] = [];
    const nZones = 1 + Math.floor(rand() * 2);
    for (let k = 0; k < nZones; k++) {
      const z0 = 10 + rand() * 10;
      sweeps.push({
        id: `b${i}-${k}`,
        z0,
        z1: Math.min(z0 + 8 + rand() * 10, 37),
        intensity: 0.5 + rand() * 0.5,
      });
    }
    const init = [throwToInit(params)];
    const sOut = simulate(init, { ice: iceI, sweeps });
    const uOut = simulate(init, { ice: iceI, sweeps: [] });
    const fs = sOut.finals[0];
    const fu = uOut.finals[0];
    const swept = {
      x: fs.x, z: fs.z,
      dist: distToButton(fs.x, fs.z),
      inHouse: inHouse(fs.x, fs.z),
      travel: fs.z,
    };
    const unswept = {
      x: fu.x, z: fu.z,
      dist: distToButton(fu.x, fu.z),
      inHouse: inHouse(fu.x, fu.z),
      travel: fu.z,
    };
    records.push({
      ts: Date.now() + i,
      tag: 'batch',
      player: '(测试)',
      ice: iceI,
      params,
      sweeps,
      swept,
      unswept,
    });
    const extra = swept.travel - unswept.travel;
    const lat = Math.abs(unswept.x) - Math.abs(swept.x);
    sumExtra += extra;
    sumLat += lat;
    if (extra > 0) nFarther++;
    // 更直,或两条轨迹本来就已经足够直(<0.15m,无训练意义差异)
    const straightEnough = Math.abs(swept.x) < 0.15 && Math.abs(unswept.x) < 0.15;
    if (lat > 0 || straightEnough) nStraighter++;
  }
  return {
    records,
    summary: {
      n,
      avgExtraTravel: sumExtra / n,
      pctFarther: nFarther / n,
      avgLateralReduction: sumLat / n,
      pctStraighter: nStraighter / n,
    },
  };
}
