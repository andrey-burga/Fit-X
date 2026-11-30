import { getExerciseById } from '../data/exerciseCatalog';
import { WorkoutSessionRecord } from '../types';
import {
  EquipmentRequired,
  ExecutedWorkout,
  MuscleGroup,
  PlannedExerciseConfig,
  WorkoutRoutine,
} from '../types/workout';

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

export const MUSCLE_GROUP_LABELS: Record<MuscleGroup, string> = {
  pecho: 'Pecho',
  espalda: 'Espalda',
  hombros: 'Hombros',
  biceps: 'Bíceps',
  triceps: 'Tríceps',
  cuadriceps: 'Cuádriceps',
  isquios: 'Isquios',
  gluteos: 'Glúteos',
  gemelos: 'Gemelos',
  core: 'Core',
  cuerpo_completo: 'Full Body',
};

export function formatRoutineGoalLabel(goal?: WorkoutRoutine['goal']): string {
  if (!goal) return 'Hipertrofia';
  return ROUTINE_GOAL_LABELS[goal] || goal;
}

export function resolvePlannedExerciseDisplay(cfg: PlannedExerciseConfig): {
  name: string;
  muscleGroup: MuscleGroup;
  equipment: EquipmentRequired;
  instructions?: string[];
  movementPattern: string;
  variants?: string[];
  isCustom: boolean;
} {
  const catalogItem = getExerciseById(cfg.exerciseId);
  return {
    name: catalogItem?.name || cfg.exerciseName || cfg.exerciseId,
    muscleGroup: catalogItem?.muscleGroup || cfg.muscleGroup || 'pecho',
    equipment: catalogItem?.equipment || cfg.equipment || 'barra',
    instructions: catalogItem?.instructions,
    movementPattern: catalogItem?.movementPattern || 'compuesto',
    variants: catalogItem?.variants,
    isCustom: Boolean(catalogItem?.isCustom || cfg.exerciseId.startsWith('custom_')),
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
