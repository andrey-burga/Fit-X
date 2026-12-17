/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore v1.4 — Isolated Per-User Offline Snapshot Storage
 *
 * Persists a lightweight, user-scoped snapshot (`vigorcore_snapshot_${uid}`)
 * inside IndexedDB with transparent localStorage fallback.
 *
 * Security guarantees:
 * - Every snapshot is strictly partitioned by `uid`.
 * - Switching users automatically purges any previous user's snapshot.
 * - `logout()` purges ALL snapshots and active-uid markers across IndexedDB & localStorage.
 */

import { UserProfile } from '../types/auth';
import { UserRole } from '../types/admin';
import {
  AthletePreferences,
  BiometricConfig,
  BiometricLogEntry,
  CardioSession,
  DailyLogEntry,
  GroceryItem,
  MealLogItem,
  MealMomentPartition,
  NotificationPreferences,
  WorkoutSessionRecord,
} from '../types';
import { FoodItem, Recipe, WeeklyMealPlan } from '../types/nutrition';
import { ExecutedWorkout, HybridExerciseRecord, Mesocycle, WorkoutRoutine } from '../types/workout';

const IDB_NAME = 'vigorcore_offline_db';
const IDB_VERSION = 1;
const IDB_STORE = 'snapshots';

const SNAPSHOT_KEY_PREFIX = 'vigorcore_snapshot_';
const ACTIVE_OFFLINE_UID_KEY = 'vigorcore_active_uid';
const WORKOUT_RETENTION_DAYS = 60;
const NUTRITION_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface OfflineUserSnapshot {
  uid: string;
  userRole: UserRole;
  userProfile: UserProfile;
  biometrics: BiometricConfig;
  hasBiometricsConfigured: boolean;
  biometricLogs: BiometricLogEntry[];
  athletePreferences: AthletePreferences;
  notificationPreferences: NotificationPreferences;
  mealPartition: MealMomentPartition;
  customRoutines: WorkoutRoutine[];
  activeRoutineId: string | null;
  mesocycles?: Mesocycle[];
  workoutLogs: ExecutedWorkout[];
  workoutHistory: WorkoutSessionRecord[];
  cardioSessions: CardioSession[];
  dailyLogs: Record<string, DailyLogEntry>;
  mealLogs: MealLogItem[];
  weeklyPlans: Record<string, WeeklyMealPlan>;
  recipes: Recipe[];
  shoppingList: GroceryItem[];
  globalFoods: FoodItem[];
  personalFoods: FoodItem[];
  globalExercises: HybridExerciseRecord[];
  personalExercises: HybridExerciseRecord[];
  lastSyncedAt: string;
}

interface StoredSnapshotRecord {
  key: string;
  uid: string;
  data: OfflineUserSnapshot;
}

export function getSnapshotStorageKey(uid: string): string {
  return `${SNAPSHOT_KEY_PREFIX}${uid.trim()}`;
}

export function getActiveOfflineUid(): string | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(ACTIVE_OFFLINE_UID_KEY);
    const cleaned = raw?.trim();
    return cleaned || null;
  } catch {
    return null;
  }
}

export function setActiveOfflineUid(uid: string | null): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (uid && uid.trim()) {
      window.localStorage.setItem(ACTIVE_OFFLINE_UID_KEY, uid.trim());
    } else {
      window.localStorage.removeItem(ACTIVE_OFFLINE_UID_KEY);
    }
  } catch {
    // Ignore storage restriction errors
  }
}

function isWithinRetentionDays(dateInput: string | undefined | null, days: number, nowMs: number): boolean {
  if (!dateInput) return true;
  const parsed = Date.parse(dateInput);
  if (!Number.isFinite(parsed)) {
    // Handle YYYY-MM-DD cleanly
    if (/^\d{4}-\d{2}-\d{2}/.test(dateInput)) {
      const ymdMs = Date.parse(`${dateInput.slice(0, 10)}T12:00:00Z`);
      if (Number.isFinite(ymdMs)) {
        return nowMs - ymdMs <= days * DAY_MS;
      }
    }
    return true;
  }
  return nowMs - parsed <= days * DAY_MS;
}

export function pruneSnapshotForStorage(input: OfflineUserSnapshot, nowMs = Date.now()): OfflineUserSnapshot {
  const workoutLogs = (input.workoutLogs || []).filter(w =>
    isWithinRetentionDays(w.completedAt || w.startedAt, WORKOUT_RETENTION_DAYS, nowMs)
  );

  const workoutHistory = (input.workoutHistory || []).filter(s =>
    isWithinRetentionDays(s.date || s.createdAt, WORKOUT_RETENTION_DAYS, nowMs)
  );

  const dailyLogs: Record<string, DailyLogEntry> = {};
  for (const [dateKey, entry] of Object.entries(input.dailyLogs || {})) {
    if (isWithinRetentionDays(dateKey, NUTRITION_RETENTION_DAYS, nowMs)) {
      dailyLogs[dateKey] = entry;
    }
  }

  const mealLogs = (input.mealLogs || []).filter(m =>
    isWithinRetentionDays(m.dateTime, NUTRITION_RETENTION_DAYS, nowMs)
  );

  return {
    ...input,
    workoutLogs,
    workoutHistory,
    dailyLogs,
    mealLogs,
  };
}

function openOfflineDb(): Promise<IDBDatabase | null> {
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
      const request = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'key' });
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

async function idbPutRecord(record: StoredSnapshotRecord): Promise<boolean> {
  const db = await openOfflineDb();
  if (!db) return false;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(record);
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

async function idbGetRecord(key: string): Promise<StoredSnapshotRecord | null> {
  const db = await openOfflineDb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const result = req.result as StoredSnapshotRecord | undefined;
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

async function idbDeleteRecord(key: string): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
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

async function idbClearStore(): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).clear();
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

function writeLocalStorageFallback(key: string, snapshot: OfflineUserSnapshot): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(snapshot));
  } catch {
    // If quota exceeded, attempt trimmed version excluding large static catalogs
    try {
      const trimmed: OfflineUserSnapshot = {
        ...snapshot,
        globalFoods: [],
        globalExercises: [],
      };
      window.localStorage.setItem(key, JSON.stringify(trimmed));
    } catch {
      // Ignore quota errors gracefully
    }
  }
}

function readLocalStorageFallback(key: string): OfflineUserSnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineUserSnapshot;
    if (!parsed || typeof parsed !== 'object' || !parsed.uid || !parsed.userProfile) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function removeAllLocalStorageSnapshots(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(SNAPSHOT_KEY_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach(k => window.localStorage.removeItem(k));
  } catch {
    // Ignore storage access errors
  }
}

export async function saveOfflineSnapshot(
  uid: string,
  snapshot: OfflineUserSnapshot
): Promise<void> {
  const cleanUid = uid.trim();
  if (!cleanUid) return;

  // Enforce strict user isolation: purge any prior user's snapshot if switching accounts
  const prevUid = getActiveOfflineUid();
  if (prevUid && prevUid !== cleanUid) {
    await clearOfflineSnapshot(prevUid);
  }

  const key = getSnapshotStorageKey(cleanUid);
  const pruned = pruneSnapshotForStorage({ ...snapshot, uid: cleanUid });
  setActiveOfflineUid(cleanUid);

  const savedInIdb = await idbPutRecord({
    key,
    uid: cleanUid,
    data: pruned,
  });

  if (!savedInIdb) {
    writeLocalStorageFallback(key, pruned);
  } else if (typeof window !== 'undefined' && window.localStorage) {
    // Clean any stale localStorage fallback once IndexedDB succeeded
    try {
      window.localStorage.removeItem(key);
    } catch {}
  }
}

export async function loadOfflineSnapshot(uid: string): Promise<OfflineUserSnapshot | null> {
  const cleanUid = uid.trim();
  if (!cleanUid) return null;

  const key = getSnapshotStorageKey(cleanUid);
  const idbRecord = await idbGetRecord(key);
  if (idbRecord && idbRecord.uid === cleanUid && idbRecord.data?.uid === cleanUid) {
    return idbRecord.data;
  }

  const lsRecord = readLocalStorageFallback(key);
  if (lsRecord && lsRecord.uid === cleanUid) {
    return lsRecord;
  }

  return null;
}

export async function clearOfflineSnapshot(uid: string): Promise<void> {
  const cleanUid = uid.trim();
  if (!cleanUid) return;

  const key = getSnapshotStorageKey(cleanUid);
  await idbDeleteRecord(key);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(key);
    } catch {}
  }
  if (getActiveOfflineUid() === cleanUid) {
    setActiveOfflineUid(null);
  }
}

export async function clearAllOfflineSnapshots(): Promise<void> {
  setActiveOfflineUid(null);
  removeAllLocalStorageSnapshots();
  await idbClearStore();
}

export const offlineStorage = {
  saveSnapshot: saveOfflineSnapshot,
  loadSnapshot: loadOfflineSnapshot,
  clearSnapshot: clearOfflineSnapshot,
  clearAllSnapshots: clearAllOfflineSnapshots,
  getActiveUid: getActiveOfflineUid,
  setActiveUid: setActiveOfflineUid,
};
