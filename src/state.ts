import type { IceConditions, SweepZone, ThrowParams } from './physics';

/** 全局训练状态(页面间共享) */
export interface AppState {
  ice: IceConditions;
  sweeps: SweepZone[];
  player: string;
  throwParams: ThrowParams;
  /** 障碍壶(静止摆放,用于碰撞训练) */
  guards: { x: number; z: number }[];
  camera: 'top' | 'game';
}

export const state: AppState = {
  ice: { tempC: -5.5, pebble: 'normal' },
  sweeps: [
    { id: 'z1', z0: 18, z1: 25, intensity: 0.8 },
  ],
  player: '队员A',
  throwParams: { speed: 2.1, angleDeg: 0, omega: 1.0 },
  guards: [],
  camera: 'game',
};

let zoneSeq = 2;
export function newZoneId(): string {
  return `z${zoneSeq++}`;
}

export function toast(msg: string, ms = 2200): void {
  const el = document.getElementById('toast')!;
  el.textContent = msg;
  el.style.display = 'block';
  window.setTimeout(() => {
    el.style.display = 'none';
  }, ms);
}
