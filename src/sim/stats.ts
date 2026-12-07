/** 训练记录统计与命中分析 */
import { ZONE_LABEL } from './rink';
import type { PlayerStat, StatsSummary, ThrowRecord, ZoneId } from './types';

const ZONE_ORDER: ZoneId[] = ['button', 'four', 'eight', 'twelve', 'outside', 'hog', 'out'];
const HOUSE_ZONES: ZoneId[] = ['button', 'four', 'eight', 'twelve'];

export function emptyByZone(): Record<ZoneId, number> {
  return { button: 0, four: 0, eight: 0, twelve: 0, outside: 0, hog: 0, out: 0 };
}

export function computeStats(records: ThrowRecord[]): StatsSummary {
  const byZone = emptyByZone();
  const playerMap = new Map<string, PlayerStat & { distSum: number }>();
  let houseHits = 0;
  let validCrossing = 0;
  let distSum = 0;
  let buttonCount = 0;
  let collisionThrows = 0;

  // 刷冰配对趋势
  let gainZSum = 0;
  let gainLenSum = 0;
  let curlReductionSum = 0;
  let pairCount = 0;
  let fartherWins = 0;
  let straighterWins = 0;

  for (const r of records) {
    byZone[r.result.zone]++;
    if (HOUSE_ZONES.includes(r.result.zone)) houseHits++;
    if (!r.result.hogged) validCrossing++;
    distSum += r.result.distToTee;
    if (r.result.zone === 'button') buttonCount++;
    if (r.result.collisions > 0 || r.events.length > 0) collisionThrows++;

    const p = playerMap.get(r.player) ?? {
      player: r.player,
      total: 0,
      houseHits: 0,
      houseRate: 0,
      avgDistToTee: 0,
      distSum: 0,
    };
    p.total++;
    if (HOUSE_ZONES.includes(r.result.zone)) p.houseHits++;
    p.distSum += r.result.distToTee;
    playerMap.set(r.player, p);

    if (r.compare) {
      const n = r.compare.noSweep.result;
      const s = r.compare.swept.result;
      const gainZ = s.stopZ - n.stopZ; // +z = 向营心/更远
      const gainLen = s.pathLength - n.pathLength;
      const curlRed = Math.abs(n.curlDrift) - Math.abs(s.curlDrift);
      gainZSum += gainZ;
      gainLenSum += gainLen;
      curlReductionSum += curlRed;
      pairCount++;
      if (gainZ > 0.2) fartherWins++;
      if (curlRed > 0.03) straighterWins++;
    }
  }

  const total = records.length;
  const byPlayer: PlayerStat[] = [...playerMap.values()]
    .map((p) => ({
      player: p.player,
      total: p.total,
      houseHits: p.houseHits,
      houseRate: p.total ? p.houseHits / p.total : 0,
      avgDistToTee: p.total ? p.distSum / p.total : 0,
    }))
    .sort((a, b) => b.houseRate - a.houseRate || b.total - a.total);

  const trend = records
    .slice()
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      player: r.player,
      distToTee: r.result.distToTee,
      zone: r.result.zone,
      house: r.result.inHouse,
    }));

  return {
    total,
    byZone,
    houseHits,
    houseRate: total ? houseHits / total : 0,
    validCrossing,
    validRate: total ? validCrossing / total : 0,
    avgDistToTee: total ? distSum / total : 0,
    buttonCount,
    collisionThrows,
    avgSweepGainZ: pairCount ? gainZSum / pairCount : 0,
    avgSweepGainLen: pairCount ? gainLenSum / pairCount : 0,
    avgCurlReduction: pairCount ? curlReductionSum / pairCount : 0,
    sweepFartherRate: pairCount ? fartherWins / pairCount : 0,
    sweepStraighterRate: pairCount ? straighterWins / pairCount : 0,
    byPlayer,
    trend,
  };
}

export function zoneDistributionRows(stats: StatsSummary): { zone: ZoneId; label: string; count: number; pct: number }[] {
  const total = Math.max(1, stats.total);
  return ZONE_ORDER.map((zone) => ({
    zone,
    label: ZONE_LABEL[zone],
    count: stats.byZone[zone],
    pct: stats.byZone[zone] / total,
  }));
}

/** 导出 CSV（带 BOM，Excel 中文不乱码） */
export function recordsToCSV(records: ThrowRecord[]): string {
  const header = [
    '时间', '队员', '来源', '冰温℃', '点冰密度', '点冰大小',
    '速度m/s', '角度°', '旋转', '旋转速率',
    '刷冰启用', '刷冰区段数', '最大力度',
    '落点分区', '距营心m', '停点x', '停点z', '弯出量m', '滑行距离m', '时长s', '碰撞次数',
  ];
  const spinText = (r: ThrowRecord['delivery']['spin']) => (r === 1 ? '左弯(+x)' : r === -1 ? '右弯(-x)' : '无旋转');
  const rows = records.map((r) => [
    new Date(r.createdAt).toLocaleString('zh-CN', { hour12: false }),
    r.player,
    r.source === 'seed' ? '测试生成' : '手动训练',
    r.ice.tempC,
    r.ice.pebbleDensity,
    r.ice.pebbleSize,
    r.delivery.speed,
    r.delivery.angleDeg,
    spinText(r.delivery.spin),
    r.delivery.spinRate,
    r.sweep.enabled ? '是' : '否',
    r.sweep.zones.length,
    Math.max(0, ...r.sweep.zones.map((z) => z.intensity)),
    r.result.zoneLabel,
    r.result.distToTee.toFixed(2),
    r.result.stopX.toFixed(2),
    r.result.stopZ.toFixed(2),
    r.result.curlDrift.toFixed(2),
    r.result.pathLength.toFixed(2),
    r.result.duration.toFixed(1),
    r.result.collisions,
  ]);
  const esc = (v: unknown) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [header, ...rows].map((row) => row.map(esc).join(',')).join('\r\n');
}

export function downloadCSV(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
