/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore v1.4 — Isolated Per-User Offline Sync Queue
 *
 * Persists pending offline mutations (`vigorcore_sync_queue_${uid}`) inside
 * IndexedDB with transparent localStorage fallback.
 *
 * Guarantees:
 * - Strictly partitioned by `uid` (zero cross-user leakage).
 * - Smart compaction/deduplication per `(entityType, entityId)`:
 *   - Multiple UPSERTs on the same entity consolidate into the final state.
 *   - Creating then deleting an entity offline cancels both operations cleanly.
 * - FIFO chronological flush with immediate removal of confirmed operations.
 * - Full queue wipe on `logout()` or server `401`/`403` invalidation.
 */

export type SyncEntityType =
  | 'workoutLogs'
  | 'cardioSessions'
  | 'dailyLogs'
  | 'mealLogs'
  | 'biometrics'
  | 'biometricLogs'
  | 'shoppingList'
  | 'userProfile'
  | 'preferences'
  | 'workoutRoutines'
  | 'mesocycles'
  | 'recipes'
  | 'mealPlans'
  | 'personalFoods'
  | 'personalExercises';

export type SyncMethod = 'UPSERT' | 'DELETE';

export interface OfflineSyncOperation<TPayload = unknown> {
  id: string;
  uid: string;
  entityType: SyncEntityType;
  entityId: string;
  method: SyncMethod;
  payload: TPayload;
  createdAt: string;
  retryCount: number;
  createdLocally?: boolean;
  lastError?: string;
}

export interface EnqueueOperationInput<TPayload = unknown> {
  entityType: SyncEntityType;
  entityId: string;
  method: SyncMethod;
  payload: TPayload;
  createdLocally?: boolean;
}

export interface FlushQueueResult {
  flushedCount: number;
  remainingCount: number;
  failedCount: number;
  authRejected: boolean;
}

const SYNC_IDB_NAME = 'vigorcore_sync_db';
const SYNC_IDB_VERSION = 1;
const SYNC_IDB_STORE = 'sync_queues';
const QUEUE_KEY_PREFIX = 'vigorcore_sync_queue_';

interface StoredQueueRecord {
  key: string;
  uid: string;
  items: OfflineSyncOperation[];
}

const activeFlushByUid = new Map<string, Promise<FlushQueueResult>>();
const queueLockByUid = new Map<string, Promise<void>>();

function withUidLock<T>(uid: string, fn: () => Promise<T>): Promise<T> {
  const prev = queueLockByUid.get(uid) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = next.then(
    () => undefined,
    () => undefined
  );
  queueLockByUid.set(uid, cleanup);
  return next.finally(() => {
    if (queueLockByUid.get(uid) === cleanup) {
      queueLockByUid.delete(uid);
    }
  });
}

export function getSyncQueueKey(uid: string): string {
  return `${QUEUE_KEY_PREFIX}${uid.trim()}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function openSyncDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }

  return new Promise(resolve => {
    let settled = false;
    const timeoutId = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, 1500);

    try {
      const request = window.indexedDB.open(SYNC_IDB_NAME, SYNC_IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(SYNC_IDB_STORE)) {
          db.createObjectStore(SYNC_IDB_STORE, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => {
        clearTimeout(timeoutId);
        if (!settled) {
          settled = true;
          resolve(request.result);
        } else {
          request.result.close();
        }
      };
      request.onerror = () => {
        clearTimeout(timeoutId);
        if (!settled) {
          settled = true;
          resolve(null);
        }
      };
      request.onblocked = () => {
        clearTimeout(timeoutId);
        if (!settled) {
          settled = true;
          resolve(null);
        }
      };
    } catch {
      clearTimeout(timeoutId);
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }
  });
}

async function idbGetQueue(key: string): Promise<StoredQueueRecord | null> {
  const db = await openSyncDb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(SYNC_IDB_STORE, 'readonly');
      const req = tx.objectStore(SYNC_IDB_STORE).get(key);
      req.onsuccess = () => {
        const result = req.result as StoredQueueRecord | undefined;
        db.close();
        resolve(result ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function idbPutQueue(record: StoredQueueRecord): Promise<boolean> {
  const db = await openSyncDb();
  if (!db) return false;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(SYNC_IDB_STORE, 'readwrite');
      tx.objectStore(SYNC_IDB_STORE).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

async function idbDeleteQueue(key: string): Promise<void> {
  const db = await openSyncDb();
  if (!db) return;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(SYNC_IDB_STORE, 'readwrite');
      tx.objectStore(SYNC_IDB_STORE).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function idbClearAllQueues(): Promise<void> {
  const db = await openSyncDb();
  if (!db) return;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(SYNC_IDB_STORE, 'readwrite');
      tx.objectStore(SYNC_IDB_STORE).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

function readLocalQueueFallback(key: string, uid: string): OfflineSyncOperation[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OfflineSyncOperation =>
        Boolean(item && typeof item === 'object' && item.uid === uid && item.entityType && item.entityId)
    );
  } catch {
    return [];
  }
}

function writeLocalQueueFallback(key: string, items: OfflineSyncOperation[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (items.length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(items));
    }
  } catch {
    // Ignore storage quota errors gracefully
  }
}

async function readUserQueueInternal(uid: string): Promise<OfflineSyncOperation[]> {
  const cleanUid = uid.trim();
  if (!cleanUid) return [];
  const key = getSyncQueueKey(cleanUid);

  const idbRecord = await idbGetQueue(key);
  if (idbRecord && idbRecord.uid === cleanUid && Array.isArray(idbRecord.items)) {
    return idbRecord.items.filter(item => item && item.uid === cleanUid);
  }

  return readLocalQueueFallback(key, cleanUid);
}

async function writeUserQueueInternal(uid: string, items: OfflineSyncOperation[]): Promise<void> {
  const cleanUid = uid.trim();
  if (!cleanUid) return;
  const key = getSyncQueueKey(cleanUid);
  const cleanItems = items.filter(item => item && item.uid === cleanUid);

  if (cleanItems.length === 0) {
    await idbDeleteQueue(key);
    writeLocalQueueFallback(key, []);
    return;
  }

  const savedInIdb = await idbPutQueue({
    key,
    uid: cleanUid,
    items: cleanItems,
  });

  if (!savedInIdb) {
    writeLocalQueueFallback(key, cleanItems);
  } else if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore cleanup error
    }
  }
}

function mergeUpsertPayloads(
  entityType: SyncEntityType,
  existingPayload: unknown,
  incomingPayload: unknown
): unknown {
  if (entityType === 'shoppingList' && isPlainObject(existingPayload) && isPlainObject(incomingPayload)) {
    // If item was created offline (`mode: 'create'`) and then patched (`mode: 'patch'`),
    // fold the patch directly into the created item payload.
    if (
      existingPayload.mode === 'create' &&
      isPlainObject(existingPayload.item) &&
      incomingPayload.mode === 'patch' &&
      isPlainObject(incomingPayload.patch)
    ) {
      return {
        mode: 'create',
        item: {
          ...existingPayload.item,
          ...incomingPayload.patch,
        },
      };
    }
    if (
      existingPayload.mode === 'patch' &&
      isPlainObject(existingPayload.patch) &&
      incomingPayload.mode === 'patch' &&
      isPlainObject(incomingPayload.patch)
    ) {
      return {
        mode: 'patch',
        patch: {
          ...existingPayload.patch,
          ...incomingPayload.patch,
        },
      };
    }
  }

  if (
    (entityType === 'userProfile' ||
      entityType === 'dailyLogs' ||
      entityType === 'preferences') &&
    isPlainObject(existingPayload) &&
    isPlainObject(incomingPayload)
  ) {
    return {
      ...existingPayload,
      ...incomingPayload,
    };
  }

  return incomingPayload;
}

/**
 * Compacts a new operation against existing pending operations for the same `(entityType, entityId)`.
 * - Repeated UPSERTs merge/replace into a single consolidated operation.
 * - Creating an entity offline and deleting it before sync cancels both operations cleanly.
 */
export function compactSyncQueue(
  currentQueue: OfflineSyncOperation[],
  incoming: OfflineSyncOperation
): OfflineSyncOperation[] {
  const next = [...currentQueue];
  const existingIdx = next.findIndex(
    item => item.entityType === incoming.entityType && item.entityId === incoming.entityId
  );

  if (existingIdx < 0) {
    next.push(incoming);
    return next;
  }

  const existing = next[existingIdx];

  if (incoming.method === 'DELETE') {
    if (existing.method === 'UPSERT' && existing.createdLocally) {
      // Entity never existed on server; cancel both create/updates and delete.
      next.splice(existingIdx, 1);
      return next;
    }
    next[existingIdx] = {
      ...incoming,
      createdLocally: false,
      retryCount: 0,
    };
    return next;
  }

  // incoming.method === 'UPSERT'
  if (existing.method === 'UPSERT') {
    next[existingIdx] = {
      ...existing,
      id: incoming.id,
      payload: mergeUpsertPayloads(incoming.entityType, existing.payload, incoming.payload),
      createdAt: incoming.createdAt,
      retryCount: 0,
      createdLocally: Boolean(existing.createdLocally || incoming.createdLocally),
      lastError: undefined,
    };
    return next;
  }

  // Existing DELETE followed by UPSERT -> replace with UPSERT
  next[existingIdx] = {
    ...incoming,
    retryCount: 0,
  };
  return next;
}

export async function getUserQueue(uid: string): Promise<OfflineSyncOperation[]> {
  if (!uid || !uid.trim()) return [];
  const items = await readUserQueueInternal(uid);
  return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function getUserQueueCount(uid: string): Promise<number> {
  const items = await getUserQueue(uid);
  return items.length;
}

export async function enqueueSyncOperation<TPayload = unknown>(
  uid: string,
  input: EnqueueOperationInput<TPayload>
): Promise<OfflineSyncOperation[]> {
  const cleanUid = uid.trim();
  if (!cleanUid || !input.entityId.trim()) return [];

  return withUidLock(cleanUid, async () => {
    const current = await readUserQueueInternal(cleanUid);
    const op: OfflineSyncOperation<TPayload> = {
      id: `sync_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      uid: cleanUid,
      entityType: input.entityType,
      entityId: input.entityId.trim(),
      method: input.method,
      payload: input.payload,
      createdAt: new Date().toISOString(),
      retryCount: 0,
      ...(input.createdLocally ? { createdLocally: true } : {}),
    };
    const compacted = compactSyncQueue(current, op);
    await writeUserQueueInternal(cleanUid, compacted);
    return compacted;
  });
}

export async function removeQueueOperation(uid: string, opId: string): Promise<OfflineSyncOperation[]> {
  const cleanUid = uid.trim();
  if (!cleanUid || !opId) return [];

  return withUidLock(cleanUid, async () => {
    const current = await readUserQueueInternal(cleanUid);
    const updated = current.filter(item => item.id !== opId);
    await writeUserQueueInternal(cleanUid, updated);
    return updated;
  });
}

export async function clearUserQueue(uid: string): Promise<void> {
  const cleanUid = uid.trim();
  if (!cleanUid) return;
  await withUidLock(cleanUid, async () => {
    await writeUserQueueInternal(cleanUid, []);
  });
}

export async function clearAllSyncQueues(): Promise<void> {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(QUEUE_KEY_PREFIX)) {
          toRemove.push(k);
        }
      }
      toRemove.forEach(k => window.localStorage.removeItem(k));
    } catch {
      // Ignore storage access errors
    }
  }
  await idbClearAllQueues();
}

export interface FlushQueueCallbacks {
  ensureCsrfReady: () => Promise<void>;
  executeOperation: (op: OfflineSyncOperation) => Promise<void>;
  isNetworkError: (err: unknown) => boolean;
  isAuthError: (err: unknown) => boolean;
  isIdempotentAlreadyGoneError?: (err: unknown, op: OfflineSyncOperation) => boolean;
  onOperationConfirmed?: (remainingCount: number) => void;
}

/**
 * Drains the authenticated user's offline sync queue in strict FIFO order.
 * Single-flight protected per `uid`.
 */
export async function flushUserSyncQueue(
  authenticatedUid: string,
  callbacks: FlushQueueCallbacks
): Promise<FlushQueueResult> {
  const cleanUid = authenticatedUid.trim();
  if (!cleanUid) {
    return { flushedCount: 0, remainingCount: 0, failedCount: 0, authRejected: false };
  }

  const inFlight = activeFlushByUid.get(cleanUid);
  if (inFlight) {
    return inFlight;
  }

  const run = (async (): Promise<FlushQueueResult> => {
    const initialQueue = await getUserQueue(cleanUid);
    if (initialQueue.length === 0) {
      return { flushedCount: 0, remainingCount: 0, failedCount: 0, authRejected: false };
    }

    try {
      await callbacks.ensureCsrfReady();
    } catch (err) {
      if (callbacks.isAuthError(err)) {
        await clearUserQueue(cleanUid);
        return {
          flushedCount: 0,
          remainingCount: 0,
          failedCount: initialQueue.length,
          authRejected: true,
        };
      }
      return {
        flushedCount: 0,
        remainingCount: initialQueue.length,
        failedCount: initialQueue.length,
        authRejected: false,
      };
    }

    let flushedCount = 0;
    let failedCount = 0;
    let authRejected = false;

    const fifoOps = await getUserQueue(cleanUid);
    for (const op of fifoOps) {
      if (op.uid !== cleanUid) {
        continue;
      }

      try {
        await callbacks.executeOperation(op);
        const remainingAfter = await removeQueueOperation(cleanUid, op.id);
        flushedCount += 1;
        callbacks.onOperationConfirmed?.(remainingAfter.length);
      } catch (err) {
        if (callbacks.isAuthError(err)) {
          authRejected = true;
          await clearUserQueue(cleanUid);
          return {
            flushedCount,
            remainingCount: 0,
            failedCount: failedCount + 1,
            authRejected: true,
          };
        }

        if (callbacks.isIdempotentAlreadyGoneError?.(err, op)) {
          const remainingAfter = await removeQueueOperation(cleanUid, op.id);
          flushedCount += 1;
          callbacks.onOperationConfirmed?.(remainingAfter.length);
          continue;
        }

        failedCount += 1;
        const errMessage = err instanceof Error ? err.message : String(err);

        await withUidLock(cleanUid, async () => {
          const current = await readUserQueueInternal(cleanUid);
          const updated = current.map(item =>
            item.id === op.id
              ? { ...item, retryCount: (item.retryCount || 0) + 1, lastError: errMessage }
              : item
          );
          await writeUserQueueInternal(cleanUid, updated);
        });

        if (callbacks.isNetworkError(err)) {
          // Stop FIFO drain immediately if connectivity dropped mid-flush
          break;
        }
      }
    }

    const remainingCount = await getUserQueueCount(cleanUid);
    return {
      flushedCount,
      remainingCount,
      failedCount,
      authRejected,
    };
  })();

  activeFlushByUid.set(cleanUid, run);
  try {
    return await run;
  } finally {
    if (activeFlushByUid.get(cleanUid) === run) {
      activeFlushByUid.delete(cleanUid);
    }
  }
}

export const offlineSyncQueue = {
  getQueue: getUserQueue,
  getQueueCount: getUserQueueCount,
  enqueue: enqueueSyncOperation,
  removeOperation: removeQueueOperation,
  clearUserQueue,
  clearAllQueues: clearAllSyncQueues,
  flushUserQueue: flushUserSyncQueue,
  compactSyncQueue,
};
