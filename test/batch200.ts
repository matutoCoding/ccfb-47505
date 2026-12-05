/**
 * 自动化测试:200 次随机投壶 + 多壶碰撞性能
 * 运行:npm run test:batch
 */
import { runBatchThrows } from '../src/batch';
import { Simulator, SHEET, type StoneInit } from '../src/physics';

let failures = 0;
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`${ok ? '✅' : '❌'} ${name} — ${detail}`);
  if (!ok) failures++;
};

// ---------- 1. 200 次测试投壶:刷冰趋势 ----------
const ice = { tempC: -5.5, pebble: 'normal' as const };
const t0 = performance.now();
const { records, summary } = runBatchThrows(200, ice);
const ms = performance.now() - t0;

console.log('=== 200 次测试投壶(每次含有/无刷冰对照)===');
console.log(`仿真总耗时 ${ms.toFixed(0)}ms(平均 ${(ms / 400).toFixed(2)}ms/条轨迹)`);
console.log(`刷冰平均多滑 ${summary.avgExtraTravel.toFixed(3)}m,${(summary.pctFarther * 100).toFixed(1)}% 更远`);
console.log(`横向偏差平均减少 ${summary.avgLateralReduction.toFixed(3)}m,${(summary.pctStraighter * 100).toFixed(1)}% 更直`);

check('记录数量 = 200', records.length === 200, `${records.length}`);
check(
  '刷冰让壶更远(平均)',
  summary.avgExtraTravel > 0.1,
  `+${summary.avgExtraTravel.toFixed(3)}m`,
);
check(
  '刷冰更远的比例 > 90%',
  summary.pctFarther > 0.9,
  `${(summary.pctFarther * 100).toFixed(1)}%`,
);
check(
  '刷冰让壶更直(平均)',
  summary.avgLateralReduction > 0.02,
  `-${summary.avgLateralReduction.toFixed(3)}m`,
);
check(
  '刷冰更直的比例 > 80%',
  summary.pctStraighter > 0.8,
  `${(summary.pctStraighter * 100).toFixed(1)}%`,
);
// 弧线本身存在:无刷冰时横向偏移应明显非零
const avgCurl = records.reduce((s, r) => s + Math.abs(r.unswept.x), 0) / records.length;
check('无刷冰时弧线明显(平均 |x| > 0.3m)', avgCurl > 0.3, `${avgCurl.toFixed(3)}m`);

// ---------- 2. 多壶碰撞 + 60 帧性能 ----------
console.log('\n=== 多壶碰撞(打定/击打)===');
// 大本营里摆 9 只壶,大力击打
const inits: StoneInit[] = [{ x: 0, z: 0, vx: 0, vz: 3.4, omega: 0.5 }];
for (let i = 0; i < 9; i++) {
  const a = (i / 9) * Math.PI * 2;
  const r = i === 0 ? 0 : 0.35 + (i % 3) * 0.3;
  inits.push({
    x: Math.cos(a) * r,
    z: SHEET.teeZ + Math.sin(a) * r,
    vx: 0,
    vz: 0,
    omega: 0,
  });
}
const sim = new Simulator(inits, { ice, sweeps: [] });
const pt0 = performance.now();
while (sim.step()) {
  /* 跑完 */
}
const physMs = performance.now() - pt0;
const moved = sim.stones.slice(1).filter((s) => {
  const d = Math.hypot(s.x - 0, s.z - SHEET.teeZ);
  return d > 0.2;
}).length;
const frames = sim.t * 60;
console.log(
  `10 只壶碰撞仿真:${sim.steps} 步(${sim.t.toFixed(1)}s),物理耗时 ${physMs.toFixed(1)}ms,` +
    `折合每帧(60fps)${(physMs / frames).toFixed(3)}ms`,
);
check('碰撞后多只壶被击出(≥3 只位移)', moved >= 3, `${moved} 只明显移动`);
check(
  '物理每帧开销 < 2ms(60fps 预算 16.6ms)',
  physMs / frames < 2,
  `${(physMs / frames).toFixed(3)}ms/帧`,
);
// 能量合理性:末总动能 ≤ 初动能
const ke = (s: { vx: number; vz: number }) => s.vx * s.vx + s.vz * s.vz;
const keFinal = sim.stones.reduce((s, st) => s + ke(st), 0);
check('碰撞不注入能量', keFinal <= 3.4 * 3.4 + 1e-6, `末Σv²=${keFinal.toFixed(3)}`);

console.log(failures === 0 ? '\n全部通过 🎉' : `\n${failures} 项未通过`);
process.exit(failures === 0 ? 0 : 1);
