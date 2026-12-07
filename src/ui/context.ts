/** 面板与应用外壳之间的上下文契约（避免循环依赖） */
import type { Arena } from '../three/Arena';
import type {
  CameraMode,
  DeliveryParams,
  IceCondition,
  StoneInit,
  SweepPlan,
  ThrowRecord,
  ViewId,
} from '../sim/types';

export interface AppState {
  player: string;
  ice: IceCondition;
  delivery: DeliveryParams;
  plan: SweepPlan;
  cameraMode: CameraMode;
  /** 投壶页在冰面放置的预置壶（碰撞练习） */
  extraStones: StoneInit[];
  placementTeam: 0 | 1;
  /** 投壶时是否同时叠加无刷冰对比 */
  compareOnLaunch: boolean;
}

export interface ReplayController {
  readonly record: ThrowRecord | null;
  readonly t: number;
  readonly duration: number;
  readonly playing: boolean;
  readonly speed: number;
  load(record: ThrowRecord): void;
  clear(): void;
  frame(dt: number): void;
  togglePlay(): void;
  setPlaying(p: boolean): void;
  seek(t: number): void;
  setSpeed(s: number): void;
  setCompareMode(on: boolean): void;
  readonly compareMode: boolean;
}

export interface LiveController {
  readonly phase: 'idle' | 'running' | 'paused' | 'done';
  start: () => void;
  togglePause: () => void;
  reset: () => void;
  setPlacement: (on: boolean) => void;
  get placementActive(): boolean;
  isActive: () => boolean;
  frame: (dt: number) => void;
}

export interface AppContext {
  state: AppState;
  arena: Arena;
  records: ThrowRecord[];
  navigate: (v: ViewId) => void;
  refreshRecords: () => Promise<void>;
  openReplay: (id: string) => void;
  toast: (msg: string, kind?: 'info' | 'ok' | 'warn') => void;
  replay: ReplayController;
  live: LiveController;
  setLegend: (html: string) => void;
  bus: Bus;
  seed200: () => Promise<number>;
  deleteRecord: (id: string) => Promise<void>;
  clearRecords: () => Promise<void>;
  addExtraStone: (x: number, z: number) => void;
  removeExtraStone: (id: string) => void;
  clearExtraStones: () => void;
  loadExtraLayout: (stones: StoneInit[]) => void;
}

/** 极简事件总线（面板间通信，如 live 投壶完成后刷新结果卡） */
export class Bus {
  private listeners = new Map<string, Set<(...args: unknown[]) => void>>();

  on(ev: string, fn: (...args: unknown[]) => void): () => void {
    if (!this.listeners.has(ev)) this.listeners.set(ev, new Set());
    this.listeners.get(ev)!.add(fn);
    return () => this.listeners.get(ev)?.delete(fn);
  }

  emit(ev: string, ...args: unknown[]): void {
    this.listeners.get(ev)?.forEach((fn) => {
      try {
        fn(...args);
      } catch (e) {
        console.error('bus handler error', e);
      }
    });
  }
}

export type PanelCleanup = () => void;
export type PanelMount = (root: HTMLElement, ctx: AppContext) => PanelCleanup | void;
