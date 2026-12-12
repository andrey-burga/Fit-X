import { getExerciseById } from '../data/exerciseCatalog';
import { WorkoutSessionRecord } from '../types';
import {
  EquipmentRequired,
  ExecutedWorkout,
  MUSCLE_GROUP_LABELS,
  MuscleSubgroup,
  PlannedExerciseConfig,
  WorkoutRoutine,
  WorkoutSetType,
  formatMuscleSubgroupLabel,
  normalizeMuscleSubgroup,
} from '../types/workout';
import { calculateEpley1RM } from './workoutCalculations';

export { MUSCLE_GROUP_LABELS, formatMuscleSubgroupLabel };

export interface LastExerciseLiftSummary {
  weightKg: number;
  reps: number;
  rir?: number | null;
  dateIso: string;
  formattedDate: string;
  label: string;
}

export const ROUTINE_GOAL_LABELS: Record<WorkoutRoutine['goal'], string> = {
  hipertrofia: 'Hipertrofia',
  fuerza: 'Fuerza',
  recomposicion: 'Híbrido (Recomposición)',
  resistencia: 'Definición / Resistencia',
};

export function formatRoutineGoalLabel(goal?: WorkoutRoutine['goal']): string {
  if (!goal) return 'Hipertrofia';
  return ROUTINE_GOAL_LABELS[goal] || goal;
}

export function resolvePlannedExerciseDisplay(cfg: PlannedExerciseConfig): {
  name: string;
  muscleGroup: MuscleSubgroup;
  equipment: EquipmentRequired;
  trackingMode: 'weight_reps' | 'bodyweight_reps' | 'distance_time';
  defaultRestSeconds: number;
  technicalNotes?: string;
  instructions?: string[];
  movementPattern: string;
  variants?: string[];
  isCustom: boolean;
  scope: 'global' | 'personal';
} {
  const catalogItem = getExerciseById(cfg.exerciseId);
  const resolvedName = catalogItem?.name || cfg.exerciseName || cfg.exerciseId;
  const resolvedEquipment = catalogItem?.equipment || cfg.equipment || 'barra';
  const resolvedTrackingMode =
    cfg.trackingMode ||
    catalogItem?.trackingMode ||
    (resolvedEquipment === 'peso_corporal' ? 'bodyweight_reps' : 'weight_reps');
  const resolvedNotes = cfg.notes || catalogItem?.technicalNotes || catalogItem?.instructions?.[0];
  const isCustom = Boolean(catalogItem?.isCustom || cfg.exerciseId.startsWith('custom_'));
  return {
    name: resolvedName,
    muscleGroup: normalizeMuscleSubgroup(catalogItem?.muscleGroup || cfg.muscleGroup, resolvedName),
    equipment: resolvedEquipment,
    trackingMode: resolvedTrackingMode,
    defaultRestSeconds: cfg.restSeconds || catalogItem?.defaultRestSeconds || 90,
    technicalNotes: resolvedNotes,
    instructions: catalogItem?.instructions || (resolvedNotes ? [resolvedNotes] : undefined),
    movementPattern: catalogItem?.movementPattern || 'compuesto',
    variants: catalogItem?.variants,
    isCustom,
    scope: catalogItem?.scope || (isCustom ? 'personal' : 'global'),
  };
}

function normalizeNameForMatch(value?: string): string {
  return (value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Finds the most recent completed working set for an exercise across
 * `executedWorkoutsHistory` and `workoutHistory`.
 */
export function getLastExerciseLift(
  exerciseId: string,
  exerciseName: string | undefined,
  executedWorkoutsHistory: ExecutedWorkout[],
  workoutHistory: WorkoutSessionRecord[],
  excludeWorkoutId?: string
): LastExerciseLiftSummary | null {
  const normalizedTargetName = normalizeNameForMatch(exerciseName);

  const candidates: Array<{
    timestamp: number;
    dateIso: string;
    weightKg: number;
    reps: number;
    rir?: number | null;
  }> = [];

  for (const session of executedWorkoutsHistory) {
    if (excludeWorkoutId && session.id === excludeWorkoutId) continue;
    if (session.status !== 'completed') continue;

    const sessionIso = session.completedAt || session.startedAt;
    const baseTs = Date.parse(sessionIso) || 0;

    for (const exSnap of session.exercisesSnapshot || []) {
      const idMatches = exSnap.exerciseId === exerciseId;
      const nameMatches =
        Boolean(normalizedTargetName) &&
        normalizeNameForMatch(exSnap.exerciseName) === normalizedTargetName;

      if (!idMatches && !nameMatches) continue;

      const workingSets = (exSnap.sets || []).filter(
        s => s.completed && s.type !== 'warmup' && s.weightKg >= 0 && s.reps > 0
      );
      if (workingSets.length === 0) continue;

      // Pick the heaviest working set (tie-broken by most reps) as representative performance
      const topSet = [...workingSets].sort((a, b) => {
        if (b.weightKg !== a.weightKg) return b.weightKg - a.weightKg;
        return b.reps - a.reps;
      })[0];

      const setTs = topSet.completedAt ? Date.parse(topSet.completedAt) || baseTs : baseTs;
      candidates.push({
        timestamp: setTs,
        dateIso: topSet.completedAt || sessionIso,
        weightKg: topSet.weightKg,
        reps: topSet.reps,
        rir: topSet.rir,
      });
    }
  }

  for (const rec of workoutHistory) {
    if (excludeWorkoutId && rec.executedWorkoutId === excludeWorkoutId) continue;
    if (!rec.completed || rec.setType === 'warmup' || rec.reps <= 0) continue;

    const idMatches = rec.exerciseId === exerciseId;
    const nameMatches =
      Boolean(normalizedTargetName) &&
      normalizeNameForMatch(rec.exerciseName) === normalizedTargetName;
    if (!idMatches && !nameMatches) continue;

    const dateIso = rec.date || rec.createdAt;
    candidates.push({
      timestamp: Date.parse(dateIso) || 0,
      dateIso,
      weightKg: rec.weightKg,
      reps: rec.reps,
      rir: rec.rir,
    });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
    if (b.weightKg !== a.weightKg) return b.weightKg - a.weightKg;
    return b.reps - a.reps;
  });

  const latest = candidates[0];
  let formattedDate = '';
  try {
    formattedDate = new Date(latest.dateIso).toLocaleDateString('es-ES', {
      day: '2-digit',
      month: 'short',
    });
  } catch {
    formattedDate = '';
  }

  const rirSuffix =
    typeof latest.rir === 'number' && Number.isFinite(latest.rir) ? ` @ RIR ${latest.rir}` : '';

  return {
    weightKg: latest.weightKg,
    reps: latest.reps,
    rir: latest.rir,
    dateIso: latest.dateIso,
    formattedDate,
    label: `${latest.weightKg} kg × ${latest.reps} reps${rirSuffix}`,
  };
}

export interface LastExerciseSetRecord {
  setNumber: number;
  weightKg: number;
  reps: number;
  rir?: number | null;
  type: WorkoutSetType;
  volumeKg: number;
  estimated1RM: number;
  dateIso: string;
  formattedDate: string;
}

export interface LastExerciseSessionSetsSummary {
  dateIso: string;
  formattedDate: string;
  setsByNumber: Record<number, LastExerciseSetRecord>;
  bestWeightKg: number;
  bestVolumeKg: number;
  bestEstimated1RM: number;
  allTimeBestWeightKg: number;
  allTimeBestVolumeKg: number;
  allTimeBest1RM: number;
  previousSessionsCount: number;
}

export interface OverloadBadge {
  kind: 'load' | 'pr';
  label: '+Carga' | 'PR';
}

function formatShortEsDate(dateIso: string): string {
  try {
    return new Date(dateIso).toLocaleDateString('es-ES', {
      day: '2-digit',
      month: 'short',
    });
  } catch {
    return '';
  }
}

/**
 * Finds the most recent completed session for a given exercise and maps each
 * completed set by `setNumber` (Serie 1, Serie 2, ...), plus all-time benchmarks
 * for real-time progressive overload badges (+Carga / PR).
 */
export function getLastExerciseSetsByNumber(
  exerciseId: string,
  exerciseName: string | undefined,
  executedWorkoutsHistory: ExecutedWorkout[],
  workoutHistory: WorkoutSessionRecord[],
  excludeWorkoutId?: string
): LastExerciseSessionSetsSummary | null {
  const normalizedTargetName = normalizeNameForMatch(exerciseName);

  interface SessionCandidate {
    key: string;
    timestamp: number;
    dateIso: string;
    sets: LastExerciseSetRecord[];
  }

  const sessionsMap = new Map<string, SessionCandidate>();

  for (const session of executedWorkoutsHistory) {
    if (excludeWorkoutId && session.id === excludeWorkoutId) continue;
    if (session.status !== 'completed') continue;

    const sessionIso = session.completedAt || session.startedAt;
    const baseTs = Date.parse(sessionIso) || 0;
    const formattedDate = formatShortEsDate(sessionIso);

    const matchingSets: LastExerciseSetRecord[] = [];
    for (const exSnap of session.exercisesSnapshot || []) {
      const idMatches = exSnap.exerciseId === exerciseId;
      const nameMatches =
        Boolean(normalizedTargetName) &&
        normalizeNameForMatch(exSnap.exerciseName) === normalizedTargetName;
      if (!idMatches && !nameMatches) continue;

      const completed = (exSnap.sets || [])
        .filter(s => s.completed && s.reps > 0 && s.weightKg >= 0)
        .sort((a, b) => a.setNumber - b.setNumber);

      for (let i = 0; i < completed.length; i++) {
        const s = completed[i];
        const setNum = s.setNumber > 0 ? s.setNumber : i + 1;
        const est1RM =
          typeof s.estimated1RM === 'number' && s.estimated1RM > 0
            ? s.estimated1RM
            : calculateEpley1RM(s.weightKg, s.reps).value;
        matchingSets.push({
          setNumber: setNum,
          weightKg: s.weightKg,
          reps: s.reps,
          rir: s.rir,
          type: s.type || 'effective',
          volumeKg: s.weightKg * s.reps,
          estimated1RM: est1RM,
          dateIso: s.completedAt || sessionIso,
          formattedDate,
        });
      }
    }

    if (matchingSets.length > 0) {
      sessionsMap.set(`exec:${session.id}`, {
        key: `exec:${session.id}`,
        timestamp: baseTs,
        dateIso: sessionIso,
        sets: matchingSets,
      });
    }
  }

  // Fallback / merge for legacy workoutHistory entries without an ExecutedWorkout record
  const historyGroups = new Map<string, WorkoutSessionRecord[]>();
  for (const rec of workoutHistory) {
    if (excludeWorkoutId && rec.executedWorkoutId === excludeWorkoutId) continue;
    if (!rec.completed || rec.reps <= 0 || rec.weightKg < 0) continue;

    const idMatches = rec.exerciseId === exerciseId;
    const nameMatches =
      Boolean(normalizedTargetName) &&
      normalizeNameForMatch(rec.exerciseName) === normalizedTargetName;
    if (!idMatches && !nameMatches) continue;

    if (rec.executedWorkoutId && sessionsMap.has(`exec:${rec.executedWorkoutId}`)) {
      continue;
    }

    const groupKey = rec.executedWorkoutId
      ? `exec:${rec.executedWorkoutId}`
      : `day:${(rec.date || rec.createdAt || '').slice(0, 10)}`;
    const bucket = historyGroups.get(groupKey);
    if (bucket) {
      bucket.push(rec);
    } else {
      historyGroups.set(groupKey, [rec]);
    }
  }

  for (const [groupKey, records] of historyGroups.entries()) {
    const sorted = [...records].sort((a, b) => {
      const aNum = a.setNumber ?? 0;
      const bNum = b.setNumber ?? 0;
      if (aNum > 0 && bNum > 0 && aNum !== bNum) return aNum - bNum;
      return (Date.parse(a.date || a.createdAt) || 0) - (Date.parse(b.date || b.createdAt) || 0);
    });
    const latestRec = sorted[sorted.length - 1];
    const dateIso = latestRec?.date || latestRec?.createdAt || '';
    const formattedDate = formatShortEsDate(dateIso);

    const normalizeSetType = (val?: string): WorkoutSetType => {
      if (val === 'warmup' || val === 'effective' || val === 'dropset' || val === 'failure') {
        return val;
      }
      return 'effective';
    };

    const mappedSets: LastExerciseSetRecord[] = sorted.map((rec, idx) => {
      const est1RM =
        typeof rec.estimated1RM === 'number' && rec.estimated1RM > 0
          ? rec.estimated1RM
          : calculateEpley1RM(rec.weightKg, rec.reps).value;
      return {
        setNumber: rec.setNumber && rec.setNumber > 0 ? rec.setNumber : idx + 1,
        weightKg: rec.weightKg,
        reps: rec.reps,
        rir: rec.rir,
        type: normalizeSetType(rec.setType),
        volumeKg: rec.weightKg * rec.reps,
        estimated1RM: est1RM,
        dateIso: rec.date || rec.createdAt,
        formattedDate,
      };
    });

    if (mappedSets.length > 0) {
      sessionsMap.set(groupKey, {
        key: groupKey,
        timestamp: Date.parse(dateIso) || 0,
        dateIso,
        sets: mappedSets,
      });
    }
  }

  const allSessions = Array.from(sessionsMap.values()).sort((a, b) => b.timestamp - a.timestamp);
  if (allSessions.length === 0) return null;

  const latestSession = allSessions[0];
  const setsByNumber: Record<number, LastExerciseSetRecord> = {};
  let bestWeightKg = 0;
  let bestVolumeKg = 0;
  let bestEstimated1RM = 0;

  for (const s of latestSession.sets) {
    if (!setsByNumber[s.setNumber]) {
      setsByNumber[s.setNumber] = s;
    }
    if (s.type !== 'warmup') {
      if (s.weightKg > bestWeightKg) bestWeightKg = s.weightKg;
      if (s.volumeKg > bestVolumeKg) bestVolumeKg = s.volumeKg;
      if (s.estimated1RM > bestEstimated1RM) bestEstimated1RM = s.estimated1RM;
    }
  }

  let allTimeBestWeightKg = 0;
  let allTimeBestVolumeKg = 0;
  let allTimeBest1RM = 0;

  for (const sess of allSessions) {
    for (const s of sess.sets) {
      if (s.type === 'warmup') continue;
      if (s.weightKg > allTimeBestWeightKg) allTimeBestWeightKg = s.weightKg;
      if (s.volumeKg > allTimeBestVolumeKg) allTimeBestVolumeKg = s.volumeKg;
      if (s.estimated1RM > allTimeBest1RM) allTimeBest1RM = s.estimated1RM;
    }
  }

  return {
    dateIso: latestSession.dateIso,
    formattedDate: formatShortEsDate(latestSession.dateIso),
    setsByNumber,
    bestWeightKg,
    bestVolumeKg,
    bestEstimated1RM,
    allTimeBestWeightKg,
    allTimeBestVolumeKg,
    allTimeBest1RM,
    previousSessionsCount: allSessions.length,
  };
}

/**
 * Evaluates in real time whether current weight/reps beat the previous session's set
 * (+Carga when exceeding previous weight, PR when beating all-time record or previous volume).
 */
export function evaluateSetOverloadBadge(
  weightKg: number,
  reps: number,
  prevSet: LastExerciseSetRecord | undefined,
  summary: LastExerciseSessionSetsSummary | null,
  setType: WorkoutSetType = 'effective'
): OverloadBadge | null {
  if (setType === 'warmup' || !prevSet || reps <= 0 || weightKg <= 0) {
    return null;
  }

  const currentVolume = weightKg * reps;
  const beatsPrevWeight = weightKg > prevSet.weightKg;
  const beatsPrevVolume = currentVolume > prevSet.volumeKg;

  if (!beatsPrevWeight && !beatsPrevVolume) {
    return null;
  }

  const current1RM = calculateEpley1RM(weightKg, reps).value;
  const beatsAllTimePR =
    summary !== null &&
    ((summary.allTimeBest1RM > 0 && current1RM > summary.allTimeBest1RM) ||
      (summary.allTimeBestWeightKg > 0 && weightKg > summary.allTimeBestWeightKg) ||
      (summary.allTimeBestVolumeKg > 0 && currentVolume > summary.allTimeBestVolumeKg));

  if (beatsAllTimePR && (!beatsPrevWeight || summary.previousSessionsCount >= 2)) {
    return { kind: 'pr', label: 'PR' };
  }

  if (beatsPrevWeight) {
    return { kind: 'load', label: '+Carga' };
  }

  return { kind: 'pr', label: 'PR' };
}
