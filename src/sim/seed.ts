/**
 * 批量测试投壶数据生成：200 次随机但可复现的训练投壶。
 * 每条记录都跑「无刷冰 vs 该方案刷冰」配对仿真，用于：
 *  - 训练记录页的命中统计 / 图表 / 回放数据
 *  - scripts/sim-check.ts 的趋势与性能验证（同一函数，Node 与浏览器共用）
 */
import { PLAYER_NAMES, RINK } from './rink';
import { compactPath, runSweepPair, iceMu } from './physics';
import { mulberry32, randRange, pick } from './rng';
import type { DeliveryParams, IceCondition, SweepPlan, SweepZone, ThrowRecord } from './types';

export const SEED_COUNT = 200;
export const SEED_BASE = 20261208;

const G = 9.81;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function randomIce(rng: () => number): IceCondition {
  return {
    tempC: Math.round(randRange(rng, -8.5, -3) * 2) / 2, // 0.5℃ 步进
    pebbleDensity: Math.round(randRange(rng, 0.25, 0.8) * 100) / 100,
    pebbleSize: Math.round(randRange(rng, 0.2, 0.7) * 100) / 100,
  };
}

/**
 * 生成一次训练投壶：先按当前冰况反推「无弧线无刷冰恰好到营心」的 Draw 速度，
 * 再叠加队员手感小抖动 / 轻投 / 重击，使 200 次数据围绕大本营形成合理分布。
 */
function randomDelivery(rng: () => number, ice: IceCondition): DeliveryParams {
  // 标定目标略短于营心（tee 前 1.2m）：训练记录中 78% 的尝试会启用刷冰，
  // 刷冰平均再增距 1~2m，使主轨迹的落点中心落在大本营内
  const targetDist = RINK.teeZ - RINK.releaseZ - 1.2;
  const drawSpeed = Math.sqrt(2 * iceMu(ice) * G * targetDist);
  const roll = rng();
  let speed: number;
  if (roll < 0.68) {
    // 正常 Draw：围绕标定速度小抖动（速度差 0.1 m/s ≈ 3m 停点差），整体略偏轻
    speed = drawSpeed + randRange(rng, -0.13, 0.06);
  } else if (roll < 0.86) {
    // 轻投：明显欠力（hog / 短球）
    speed = drawSpeed + randRange(rng, -0.55, -0.22);
  } else {
    // 重击：偏长 / 击打
    speed = drawSpeed + randRange(rng, 0.18, 0.45);
  }
  const spinRoll = rng();
  const spin = spinRoll < 0.42 ? 1 : spinRoll < 0.84 ? -1 : 0;
  return {
    speed: Math.round(clamp(speed, 1.7, 3.15) * 100) / 100,
    angleDeg: Math.round(randRange(rng, -2.2, 2.2) * 10) / 10,
    spin: spin as DeliveryParams['spin'],
    spinRate: Math.round(randRange(rng, 0.5, 1.25) * 100) / 100,
    startX: 0,
  };
}

/** 生成一条随机刷冰方案：1~2 个区段，位置覆盖中段到末段 */
function randomPlan(rng: () => number): SweepPlan {
  const zones: SweepZone[] = [];
  const count = rng() < 0.8 ? 1 : 2;
  for (let i = 0; i < count; i++) {
    const zLow = randRange(rng, 14, 30);
    const len = randRange(rng, 5, 12);
    const zHigh = Math.min(42.8, zLow + len);
    zones.push({
      id: `seed-zone-${i}-${Math.floor(rng() * 1e6)}`,
      zLow: Math.round(zLow * 10) / 10,
      zHigh: Math.round(zHigh * 10) / 10,
      intensity: Math.round(randRange(rng, 0.5, 1) * 100) / 100,
    });
  }
  return { enabled: rng() < 0.78, zones };
}

export function generateTestRecords(count: number = SEED_COUNT, seed: number = SEED_BASE): ThrowRecord[] {
  const rng = mulberry32(seed);
  const now = Date.now();
  const records: ThrowRecord[] = [];

  for (let i = 0; i < count; i++) {
    const ice = randomIce(rng);
    const delivery = randomDelivery(rng, ice);
    const plan = randomPlan(rng);
    const player = pick(rng, PLAYER_NAMES);

    // 配对仿真：同一冰况/出手，无刷冰 vs 刷冰方案
    const pair = runSweepPair(ice, delivery, plan);
    const primarySwept = plan.enabled;
    const primary = primarySwept ? pair.swept : pair.noSweep;

    const createdAt =
      now - (count - i) * 42 * 60 * 1000 - Math.floor(rng() * 30 * 60 * 1000); // 约 6 天内散开

    records.push({
      id: `seed-${seed}-${i + 1}`,
      createdAt,
      player,
      source: 'seed',
      ice,
      delivery,
      sweep: plan,
      result: primary.result,
      paths: {
        delivered: {
          team: 0,
          points: compactPath(primary.paths.delivered, 360),
        },
      },
      events: primary.events,
      compare: {
        noSweep: {
          result: pair.noSweep.result,
          points: compactPath(pair.noSweep.paths.delivered, 360),
        },
        swept: {
          result: pair.swept.result,
          points: compactPath(pair.swept.paths.delivered, 360),
        },
      },
      note: `科研组批量测试投壶 #${i + 1}`,
    });
  }
  return records;
}
