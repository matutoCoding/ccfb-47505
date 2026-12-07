/**
 * 自研物理的批量验证脚本（Node + tsx 运行，不依赖浏览器）：
 *   npm run test:sim
 * 内容：
 *   1. 默认投壶标定（无刷冰 / 默认方案 / 强刷冰全程）
 *   2. 生成 200 次测试投壶（与浏览器首次启动同一 достат生成器），校验配对趋势
 *   3. 200 组随机参数的固定强刷冰配对：「更远、更直」趋势断言
 *   4. 两壶正碰冲量正确性
 *   5. 16 壶碰撞阵型的帧级物理耗时基准（60fps 预算）
 */
import { performance } from 'node:perf_hooks';
import {
  CurlingEngine,
  runSweepPair,
  runSimulation,
  deliveryToInit,
  iceMu,
} from '../src/sim/physics';
import { generateTestRecords, SEED_COUNT } from '../src/sim/seed';
import { pressureLayout16 } from '../src/sim/layouts';
import { mulberry32, randRange } from '../src/sim/rng';
import { DEFAULT_ICE, DEFAULT_DELIVERY, defaultSweepPlan, RINK } from '../src/sim/rink';
import type { DeliveryParams, IceCondition, SweepPlan } from '../src/sim/types';

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
  const tag = cond ? 'PASS' : 'FAIL';
  if (!cond) failures++;
  console.log(`  [${tag}] ${name}${detail ? ' — ' + detail : ''}`);
}

function fmtResult(r: { zoneLabel: string; stopZ: number; stopX: number; distToTee: number; curlDrift: number; pathLength: number; duration: number; collisions: number }) {
  return `分区=${r.zoneLabel} stop=(${r.stopX.toFixed(2)},${r.stopZ.toFixed(2)}) 距营=${r.distToTee.toFixed(2)} 弯出=${r.curlDrift.toFixed(2)} 程=${r.pathLength.toFixed(1)}s=${r.duration.toFixed(1)} 碰=${r.collisions}`;
}

function main(): void {
  console.log('════════════════════════════════════════════════════════');
  console.log(' 冰壶仿真物理验证 · 200 次测试投壶 + 趋势 + 碰撞 + 性能');
  console.log('════════════════════════════════════════════════════════');
  console.log(`默认冰况 μ=${iceMu(DEFAULT_ICE).toFixed(4)}（减速度 ${(iceMu(DEFAULT_ICE) * 9.81).toFixed(3)} m/s²）`);

  /* ---------- 1. 默认标定 ---------- */
  console.log('\n■ 1. 默认投壶标定（v=2.62, 左旋 ω=0.9, 标准冰）');
  const def = { ...DEFAULT_DELIVERY, spin: 1 as const };
  const pairDef = runSweepPair(DEFAULT_ICE, def, defaultSweepPlan());
  console.log('  无刷冰      :', fmtResult(pairDef.noSweep.result));
  console.log('  默认刷冰方案 :', fmtResult(pairDef.swept.result));
  const strongPlan: SweepPlan = { enabled: true, zones: [{ id: 'strong', zLow: 10, zHigh: 43, intensity: 0.95 }] };
  const strong = runSimulation(DEFAULT_ICE, strongPlan, [deliveryToInit(def)], { angleDeg: 0, startX: 0 });
  console.log('  强刷冰全程  :', fmtResult(strong.result));
  check('默认无刷冰停在大本营附近（距营心 < 1.2m）', pairDef.noSweep.result.distToTee < 1.2,
    `dist=${pairDef.noSweep.result.distToTee.toFixed(2)}`);
  check('默认参数产生可见弧线（|弯出| 0.4~1.8m）',
    Math.abs(pairDef.noSweep.result.curlDrift) > 0.4 && Math.abs(pairDef.noSweep.result.curlDrift) < 1.8,
    `curl=${pairDef.noSweep.result.curlDrift.toFixed(2)}`);
  check('默认方案刷冰后更远（Δz > 0.5m）',
    pairDef.swept.result.stopZ - pairDef.noSweep.result.stopZ > 0.5,
    `Δz=${(pairDef.swept.result.stopZ - pairDef.noSweep.result.stopZ).toFixed(2)}`);
  check('默认方案刷冰后更直（|弯| 减小 > 15%）',
    Math.abs(pairDef.swept.result.curlDrift) < Math.abs(pairDef.noSweep.result.curlDrift) * 0.85,
    `|curl| ${Math.abs(pairDef.noSweep.result.curlDrift).toFixed(2)} -> ${Math.abs(pairDef.swept.result.curlDrift).toFixed(2)}`);

  /* ---------- 2. 200 条种子记录 ---------- */
  console.log(`\n■ 2. 生成 ${SEED_COUNT} 次测试投壶（确定性种子 ${20261208}）`);
  const t0 = performance.now();
  const records = generateTestRecords(SEED_COUNT);
  const genMs = performance.now() - t0;
  console.log(`  生成耗时 ${genMs.toFixed(0)} ms（含 ${SEED_COUNT * 2} 次完整仿真与轨迹抽稀）`);
  check('记录数 = 200', records.length === 200, `n=${records.length}`);
  check('每条记录含配对对比与轨迹', records.every((r) => r.compare && r.compare.noSweep.points.length > 5 && r.compare.swept.points.length > 5));
  const zones = records.reduce<Record<string, number>>((acc, r) => { acc[r.result.zone] = (acc[r.result.zone] ?? 0) + 1; return acc; }, {});
  console.log('  落点分区分布:', JSON.stringify(zones));
  const seedGains = records.map((r) => r.compare!.swept.result.stopZ - r.compare!.noSweep.result.stopZ);
  const seedCurlRed = records.map((r) => Math.abs(r.compare!.noSweep.result.curlDrift) - Math.abs(r.compare!.swept.result.curlDrift));
  console.log(`  随机方案配对 Δz: 中位 ${median(seedGains).toFixed(2)}m, 均值 ${mean(seedGains).toFixed(2)}m, 正增益占比 ${(seedGains.filter((g) => g > 0.05).length / SEED_COUNT * 100).toFixed(0)}%`);
  console.log(`  随机方案弯度减小: 中位 ${median(seedCurlRed).toFixed(2)}m, 为正占比 ${(seedCurlRed.filter((g) => g > 0.01).length / SEED_COUNT * 100).toFixed(0)}%`);

  /* ---------- 3. 趋势严格验证：受控力度扫描 + 200 组 Draw 配对 ---------- */
  console.log('\n■ 3. 刷冰趋势验证（核心验收：更远、更直）');

  // 3a. 固定代表性投壶，力度 k=0..1 扫描，要求 stopZ 单调不减、Tee 线弯出单调不增
  const scanIce = DEFAULT_ICE;
  const scanDelivery: DeliveryParams = { ...DEFAULT_DELIVERY, spin: 1 as const };
  const scanPlan: SweepPlan = { enabled: true, zones: [{ id: 'scan', zLow: 30, zHigh: 42, intensity: 0.9 }] };
  const scanRows: { k: number; stopZ: number; curl: number; len: number }[] = [];
  for (let k = 0; k <= 1.0001; k += 0.1) {
    const kk = Math.round(k * 10) / 10;
    const planK: SweepPlan = {
      enabled: true,
      zones: scanPlan.zones.map((z) => ({ ...z, intensity: z.intensity * kk })),
    };
    const out = runSimulation(scanIce, planK, [deliveryToInit(scanDelivery)], { angleDeg: 0, startX: 0 });
    scanRows.push({ k: kk, stopZ: out.result.stopZ, curl: Math.abs(out.result.curlDrift), len: out.result.pathLength });
  }
  console.log('  力度扫描: k=0 -> 100%  stopZ', scanRows[0].stopZ.toFixed(2), '->', scanRows[10].stopZ.toFixed(2),
    ' | |curl@Tee|', scanRows[0].curl.toFixed(3), '->', scanRows[10].curl.toFixed(3));
  let zMonotonic = true;
  let curlMonotonic = true;
  for (let i = 1; i < scanRows.length; i++) {
    if (scanRows[i].stopZ < scanRows[i - 1].stopZ - 1e-6) zMonotonic = false;
    if (scanRows[i].curl > scanRows[i - 1].curl + 1e-4) curlMonotonic = false;
  }
  check('力度-停点曲线单调（刷冰越强越远）', zMonotonic);
  check('力度-弯度曲线单调（刷冰越强越直）', curlMonotonic);
  check('满力度相对无刷冰增距 ≥ 0.8m', scanRows[10].stopZ - scanRows[0].stopZ >= 0.8,
    `Δz=${(scanRows[10].stopZ - scanRows[0].stopZ).toFixed(2)}`);
  check('满力度弯出减小 ≥ 25%', scanRows[0].curl > 0 && (scanRows[0].curl - scanRows[10].curl) / scanRows[0].curl >= 0.25,
    `${scanRows[0].curl.toFixed(3)} -> ${scanRows[10].curl.toFixed(3)}`);

  // 3b. 200 组 Draw 包络内随机参数 × 固定末段刷冰方案配对
  //     （冰况/速度限定在停点不会撞端板的区间，避免挡板反弹污染 z 趋势）
  const rng = mulberry32(998877);
  let farther = 0;
  let straighter = 0;
  let spinPairs = 0;
  let lenMonotonic = 0;
  const gains: number[] = [];
  const curlReds: number[] = [];
  const drawPlan: SweepPlan = { enabled: true, zones: [{ id: 'draw-sweep', zLow: 24, zHigh: 42, intensity: 0.9 }] };
  for (let i = 0; i < 200; i++) {
    const ice: IceCondition = {
      tempC: Math.round(randRange(rng, -6, -4) * 2) / 2,
      pebbleDensity: Math.round(randRange(rng, 0.35, 0.65) * 100) / 100,
      pebbleSize: Math.round(randRange(rng, 0.3, 0.6) * 100) / 100,
    };
    const spin = (rng() < 0.42 ? 1 : rng() < 0.84 ? -1 : 0) as DeliveryParams['spin'];
    const d: DeliveryParams = {
      speed: Math.round(randRange(rng, 2.25, 2.65) * 100) / 100,
      angleDeg: Math.round(randRange(rng, -3.5, 3.5) * 10) / 10,
      spin,
      spinRate: Math.round(randRange(rng, 0.5, 1.4) * 100) / 100,
      startX: 0,
    };
    const pair = runSweepPair(ice, d, drawPlan);
    const gz = pair.swept.result.stopZ - pair.noSweep.result.stopZ;
    const cr = Math.abs(pair.noSweep.result.curlDrift) - Math.abs(pair.swept.result.curlDrift);
    gains.push(gz);
    curlReds.push(cr);
    if (gz > 0.2) farther++;
    if (spin !== 0) {
      spinPairs++;
      if (cr > 0.02) straighter++;
    }
    if (pair.swept.result.pathLength >= pair.noSweep.result.pathLength - 1e-6) lenMonotonic++;
  }
  console.log(`  200 组 Draw 配对：更远(Δz>0.2m) ${farther}/200；Δz 中位 ${median(gains).toFixed(2)}m [${Math.min(...gains).toFixed(2)}, ${Math.max(...gains).toFixed(2)}]`);
  console.log(`  旋转组 ${spinPairs} 组中更直(弯度减小>0.02m) ${straighter}；弯度减小中位 ${median(curlReds).toFixed(2)}m；轨迹长度单调 ${lenMonotonic}/200`);
  check('刷冰让壶更远：≥95% 配对 Δz > 0.2m', farther >= 190, `${farther}/200`);
  check('刷冰让壶更直：旋转组 ≥90% Tee 线弯出减小', straighter >= Math.floor(spinPairs * 0.9), `${straighter}/${spinPairs}`);
  check('轨迹长度在模型上单调不减（200/200）', lenMonotonic === 200, `${lenMonotonic}/200`);

  /* ---------- 4. 两壶正碰 ---------- */
  console.log('\n■ 4. 碰撞冲量正确性（等质量、e=0.9、正视正碰，v=2.0）');
  const head = new CurlingEngine(
    DEFAULT_ICE, { enabled: false, zones: [] },
    [
      { id: 'a', team: 0, x: 0, z: 10, vz: 2.0 },
      { id: 'b', team: 1, x: 0, z: 10 + 2 * 0.145 },
    ],
  );
  head.step(1 / 120);
  const a = head.stones[0];
  const b = head.stones[1];
  console.log(`  碰撞后首步: a.vz=${a.vz.toFixed(3)} (期望≈0.10), b.vz=${b.vz.toFixed(3)} (期望≈1.90), 事件=${head.events.length}`);
  check('入射壶速度降到 ~0.1（动量传递）', Math.abs(a.vz - 0.1) < 0.08, `a.vz=${a.vz.toFixed(3)}`);
  check('目标壶获得 ~1.9（e=0.9）', Math.abs(b.vz - 1.9) < 0.08, `b.vz=${b.vz.toFixed(3)}`);
  check('记录到 1 次碰撞事件', head.events.length === 1, `events=${head.events.length}`);

  /* ---------- 5. 16 壶性能 ---------- */
  console.log('\n■ 5. 16 壶密集碰撞阵型 · 60fps 帧预算基准（advanceFrame(1/60) 驱动）');
  const layout = pressureLayout16();
  const perfEngine = new CurlingEngine(
    DEFAULT_ICE,
    { enabled: true, zones: [{ id: 'perf', zLow: 20, zHigh: 43, intensity: 0.8 }] },
    [deliveryToInit({ speed: 2.9, angleDeg: 0, spin: 0, spinRate: 0.9, startX: 0 }, 'delivered', 0), ...layout],
    { angleDeg: 0, startX: 0 },
  );
  check('阵型共 16 只壶', perfEngine.stones.length === 16, `n=${perfEngine.stones.length}`);

  let frames = 0;
  const frameMs: number[] = [];
  const runStart = performance.now();
  // 预热 4 帧，排除 JIT / 首次分配噪声
  for (let w = 0; w < 4 && !perfEngine.allStopped(); w++) perfEngine.advanceFrame(1 / 60);
  while (!perfEngine.allStopped() && perfEngine.time < 120) {
    const fs = performance.now();
    perfEngine.advanceFrame(1 / 60);
    frameMs.push(performance.now() - fs);
    frames++;
  }
  const wallMs = performance.now() - runStart;
  const sorted = [...frameMs].sort((a, b) => a - b);
  const avgFrameMs = frameMs.reduce((s, x) => s + x, 0) / Math.max(1, frameMs.length);
  const p99 = sorted[Math.floor(sorted.length * 0.99)] ?? 0;
  const maxFrameMs = sorted[sorted.length - 1] ?? 0;
  console.log(`  仿真时长 ${perfEngine.time.toFixed(1)}s，帧数 ${frames}，总墙钟 ${wallMs.toFixed(0)}ms`);
  console.log(`  每帧物理耗时: 平均 ${avgFrameMs.toFixed(3)}ms / p99 ${p99.toFixed(3)}ms / 最大 ${maxFrameMs.toFixed(3)}ms（60fps 帧预算 16.67ms）`);
  console.log(`  碰撞事件 ${perfEngine.events.length} 次；各壶碰撞计数合计 ${perfEngine.stones.reduce((s, x) => s + x.collisionCount, 0)}`);
  const movedStones = perfEngine.stones.filter((s) => s.distance > 0.5).length;
  console.log(`  发生明显位移(>0.5m)的壶: ${movedStones}/16`);
  const finite = perfEngine.stones.every((s) => Number.isFinite(s.x) && Number.isFinite(s.z) && Math.abs(s.x) < RINK.boardX + 1 && s.z > 0 && s.z < RINK.length + 2);
  check('16 壶全部有限且未飞出挡板', finite);
  check('碰撞链产生多壶运动（≥8 次有效碰撞、≥4 只壶明显位移）', perfEngine.events.length >= 8 && movedStones >= 4,
    `events=${perfEngine.events.length}, moved=${movedStones}`);
  check('平均每帧物理耗时 < 2ms（渲染另有预算）', avgFrameMs < 2, `avg=${avgFrameMs.toFixed(3)}ms`);
  check('p99 单帧物理耗时 < 5ms（远低于 16.67ms 帧预算）', p99 < 5, `p99=${p99.toFixed(3)}ms`);

  /* ---------- 汇总 ---------- */
  console.log('\n════════════════════════════════════════════════════════');
  if (failures === 0) {
    console.log(' ✅ 全部验证通过：200 次测试投壶趋势正确，碰撞与 60fps 预算达标。');
  } else {
    console.log(` ❌ ${failures} 项检查未通过，请调整物理参数。`);
  }
  console.log('════════════════════════════════════════════════════════');
  process.exitCode = failures === 0 ? 0 : 1;
}

function mean(a: number[]): number { return a.reduce((s, x) => s + x, 0) / Math.max(1, a.length); }
function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[Math.floor(s.length / 2)] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

main();
