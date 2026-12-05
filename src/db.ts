import type { IceConditions, SweepZone, ThrowParams, TrajSample } from './physics';

export interface ThrowResult {
  x: number;
  z: number;
  dist: number;    // 距圆心
  inHouse: boolean;
  travel: number;  // 滑行距离(终点 z)
}

export interface ThrowRecord {
  id?: number;
  ts: number;
  tag: 'manual' | 'batch';
  player: string;
  ice: IceConditions;
  params: ThrowParams;
  sweeps: SweepZone[];
  swept: ThrowResult;    // 实际(含刷冰)
  unswept: ThrowResult;  // 无刷冰对照
  trajSwept?: TrajSample[];   // 仅 manual 记录保存轨迹
  trajUnswept?: TrajSample[];
}

export interface IceProfile {
  name: string;
  ice: IceConditions;
}

const DB_NAME = 'curling-trainer';
const DB_VER = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDB(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('throws')) {
          const st = db.createObjectStore('throws', { keyPath: 'id', autoIncrement: true });
          st.createIndex('player', 'player');
          st.createIndex('tag', 'tag');
          st.createIndex('ts', 'ts');
        }
        if (!db.objectStoreNames.contains('profiles')) {
          db.createObjectStore('profiles', { keyPath: 'name' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function addThrow(rec: ThrowRecord): Promise<number> {
  const db = await openDB();
  const tx = db.transaction('throws', 'readwrite');
  const req = tx.objectStore('throws').add(rec);
  const id = await new Promise<number>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as number);
    req.onerror = () => reject(req.error);
  });
  await txDone(tx);
  return id;
}

export async function addThrows(recs: ThrowRecord[]): Promise<void> {
  const db = await openDB();
  const tx = db.transaction('throws', 'readwrite');
  const st = tx.objectStore('throws');
  for (const r of recs) st.add(r);
  await txDone(tx);
}

export async function getAllThrows(): Promise<ThrowRecord[]> {
  const db = await openDB();
  const tx = db.transaction('throws', 'readonly');
  const req = tx.objectStore('throws').getAll();
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as ThrowRecord[]);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteThrow(id: number): Promise<void> {
  const db = await openDB();
  const tx = db.transaction('throws', 'readwrite');
  tx.objectStore('throws').delete(id);
  await txDone(tx);
}

export async function clearBatchThrows(): Promise<void> {
  const db = await openDB();
  const tx = db.transaction('throws', 'readwrite');
  const st = tx.objectStore('throws');
  const idx = st.index('tag');
  const req = idx.openCursor(IDBKeyRange.only('batch'));
  await new Promise<void>((resolve, reject) => {
    req.onsuccess = () => {
      const cur = req.result;
      if (cur) {
        cur.delete();
        cur.continue();
      } else resolve();
    };
    req.onerror = () => reject(req.error);
  });
  await txDone(tx);
}

export async function saveProfile(p: IceProfile): Promise<void> {
  const db = await openDB();
  const tx = db.transaction('profiles', 'readwrite');
  tx.objectStore('profiles').put(p);
  await txDone(tx);
}

export async function getAllProfiles(): Promise<IceProfile[]> {
  const db = await openDB();
  const tx = db.transaction('profiles', 'readonly');
  const req = tx.objectStore('profiles').getAll();
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as IceProfile[]);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteProfile(name: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction('profiles', 'readwrite');
  tx.objectStore('profiles').delete(name);
  await txDone(tx);
}
