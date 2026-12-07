/**
 * IndexedDB 存储：训练记录（ThrowRecord）+ 键值设置（冰况/参数/方案/队员名）
 * 封装为 Promise API，数据库与对象仓库在首次访问时惰性创建。
 */
import type { ThrowRecord } from '../sim/types';

const DB_NAME = 'curling-trainer-db';
const DB_VERSION = 1;
const STORE_RECORDS = 'records';
const STORE_KV = 'kv';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_RECORDS)) {
        const store = db.createObjectStore(STORE_RECORDS, { keyPath: 'id' });
        store.createIndex('by-createdAt', 'createdAt', { unique: false });
        store.createIndex('by-player', 'player', { unique: false });
        store.createIndex('by-source', 'source', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(storeName: string, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest | void): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const txn = db.transaction(storeName, mode);
        const store = txn.objectStore(storeName);
        const req = run(store);
        txn.oncomplete = () => resolve((req ? req.result : undefined) as T);
        txn.onerror = () => reject(txn.error);
        txn.onabort = () => reject(txn.error);
      }),
  );
}

export const idb = {
  async putRecord(record: ThrowRecord): Promise<void> {
    await tx(STORE_RECORDS, 'readwrite', (s) => s.put(record));
  },

  async bulkPutRecords(records: ThrowRecord[]): Promise<void> {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const txn = db.transaction(STORE_RECORDS, 'readwrite');
      const store = txn.objectStore(STORE_RECORDS);
      for (const r of records) store.put(r);
      txn.oncomplete = () => resolve();
      txn.onerror = () => reject(txn.error);
      txn.onabort = () => reject(txn.error);
    });
  },

  async getAllRecords(): Promise<ThrowRecord[]> {
    const all = await tx<ThrowRecord[]>(STORE_RECORDS, 'readonly', (s) => s.getAll() as IDBRequest<ThrowRecord[]>);
    return (all ?? []).sort((a, b) => b.createdAt - a.createdAt);
  },

  async countRecords(): Promise<number> {
    return tx<number>(STORE_RECORDS, 'readonly', (s) => s.count());
  },

  async deleteRecord(id: string): Promise<void> {
    await tx(STORE_RECORDS, 'readwrite', (s) => s.delete(id));
  },

  async clearRecords(): Promise<void> {
    await tx(STORE_RECORDS, 'readwrite', (s) => s.clear());
  },

  async getKV<T>(key: string, fallback: T): Promise<T> {
    try {
      const row = await tx<{ key: string; value: T } | undefined>(STORE_KV, 'readonly', (s) => s.get(key));
      return row ? row.value : fallback;
    } catch {
      return fallback;
    }
  },

  async setKV(key: string, value: unknown): Promise<void> {
    await tx(STORE_KV, 'readwrite', (s) => s.put({ key, value }));
  },

  /** 估算占用空间（若浏览器支持 StorageManager） */
  async estimateBytes(): Promise<number | null> {
    try {
      if (navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        return est.usage ?? null;
      }
    } catch {
      /* ignore */
    }
    return null;
  },
};
