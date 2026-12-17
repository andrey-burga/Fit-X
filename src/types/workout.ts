export type {
  MuscleSubgroup,
  LegacyMuscleGroup,
  MuscleGroup,
  MuscleMacroRegion,
  MuscleFilterCategory,
  MuscleSubgroupMeta,
} from './training';
export {
  MUSCLE_SUBGROUP_ORDER,
  MUSCLE_SUBGROUP_META,
  MUSCLE_SUBGROUP_LABELS,
  MUSCLE_GROUP_LABELS,
  MACRO_REGION_ORDER,
  MACRO_REGION_META,
  MACRO_FILTER_ORDER,
  MACRO_FILTER_META,
  normalizeMuscleSubgroup,
  isLowerBodySubgroup,
  getMacroRegionForSubgroup,
  getMacroFilterForSubgroup,
  formatMuscleSubgroupLabel,
  matchesMuscleFilter,
} from './training';

import type { MuscleGroup } from './training';

export type MovementPattern =
  | 'empuje_horizontal'
  | 'traccion_horizontal'
  | 'empuje_vertical'
  | 'traccion_vertical'
  | 'sentadilla'
  | 'bisagra_cadera'
  | 'zancada'
  | 'aislamiento'
  | 'transporte';

export type EquipmentRequired =
  | 'barra'
  | 'mancuerna'
  | 'polea'
  | 'maquina'
  | 'peso_corporal'
  | 'kettlebell'
  | 'bandas';

export type ExerciseTrackingMode = 'weight_reps' | 'bodyweight_reps' | 'distance_time';
export type ExerciseScope = 'global' | 'personal';

export interface HybridExerciseRecord {
  id: string;
  name: string;
  muscleSubgroup: MuscleGroup;
  equipment: string;
  trackingMode: ExerciseTrackingMode;
  defaultRestSeconds: number;
  technicalNotes: string;
  scope: ExerciseScope;
  createdAt?: string;
}

export interface ExerciseItem {
  id: string;                         // Identificador estable único
  name: string;                       // Nombre canónico en español
  muscleGroup: MuscleGroup;           // Grupo muscular principal
  secondaryMuscles?: MuscleGroup[];   // Músculos secundarios/sinergistas
  movementPattern: MovementPattern;   // Patrón biomecánico
  equipment: EquipmentRequired;       // Equipamiento principal
  trackingMode?: ExerciseTrackingMode;
  defaultRestSeconds?: number;
  technicalNotes?: string;
  scope?: ExerciseScope;
  instructions?: string[];            // Pautas técnicas de ejecución
  variants?: string[];                // IDs de ejercicios sustitutos justificados
  isCustom?: boolean;                 // true si fue creado por el usuario
  userId?: string;                    // null/undefined para catálogo general, UID para custom
}

export interface PlannedExerciseConfig {
  id: string;                         // ID único de la asignación en la rutina
  exerciseId: string;                 // Referencia al ID en ExerciseItem
  exerciseName?: string;              // Nombre legible (imprescindible para ejercicios personalizados cross-device)
  muscleGroup?: MuscleGroup;          // Grupo muscular principal (respaldo para ejercicios personalizados)
  equipment?: EquipmentRequired;      // Equipamiento principal (respaldo para ejercicios personalizados)
  orderIndex: number;                 // Orden dentro del día (1, 2, 3...)
  sets: number;                       // Series efectivas (ej: 3 o 4)
  repsMin: number;                    // Rango inferior de repeticiones (ej: 6)
  repsMax: number;                    // Rango superior de repeticiones (ej: 8)
  targetRir?: number;                 // RIR objetivo (ej: 1 o 2)
  targetWeightKg?: number;            // Carga objetivo prescrita / recomendada (ej: 85.0 kg)
  restSeconds: number;                // Descanso entre series en segundos (ej: 120)
  trackingMode?: ExerciseTrackingMode;
  tempo?: string;                     // Cadencia opcional (ej: '3-1-X-0')
  notes?: string;                     // Pautas específicas de técnica o progresión
}

export interface RoutineDay {
  id: string;                         // 'd1', 'd2', 'd3', 'd4', etc.
  name: string;                       // Ej: 'Día 1 • Lunes: Torso Pesado'
  shortName: string;                  // Ej: 'Torso Pesado'
  dayOfWeek?: string;                 // 'Lunes', 'Martes', etc.
  focusDescription?: string;          // Ej: 'Fuerza & Grosor (Tensión Mecánica)'
  isRestDay?: boolean;                // true si es descanso activo o recuperación
  exercises: PlannedExerciseConfig[];
}

export interface WorkoutRoutine {
  id: string;                         // ID del documento (ej: 'routine_1730000000')
  userId: string;                     // UID del usuario o 'demo_camilo'
  name: string;                       // Nombre de la rutina
  description: string;                // Descripción del objetivo
  goal: 'hipertrofia' | 'fuerza' | 'recomposicion' | 'resistencia';
  frequencyDays: number;              // Días de entrenamiento por semana (ej: 4)
  days: RoutineDay[];                 // Estructura de días
  isActive?: boolean;                 // Rutina activa seleccionada (canónico)
  isDefault?: boolean;                // Alias heredado de rutina activa seleccionada
  sourceTemplateId?: string;          // ID de la plantilla maestra de origen
  createdAt: string;                  // ISO 8601
  updatedAt: string;                  // ISO 8601
}

export interface MasterWorkoutTemplate {
  id: string;
  name: string;
  goal: WorkoutRoutine['goal'];
  frequencyDays: number;
  description: string;
  days: RoutineDay[];
}

export type WorkoutSetType = 'warmup' | 'effective' | 'dropset' | 'failure';

export interface LiveWorkoutSet {
  id: string;
  setNumber: number;
  type: WorkoutSetType;
  targetRepsMin?: number;
  targetRepsMax?: number;
  targetRir?: number;
  weightKg: number;
  reps: number;
  rir?: number | null;
  completed: boolean;
  estimated1RM: number;
  completedAt?: string;
}

export interface LiveExerciseSession {
  configId: string;
  exerciseId: string;
  exerciseName: string;
  muscleGroup: MuscleGroup;
  movementPattern: MovementPattern;
  equipment: EquipmentRequired;
  trackingMode?: ExerciseTrackingMode;
  tempo?: string;
  restSeconds: number;
  notes?: string;
  cue?: string;
  historicalRecord?: string;
  sets: LiveWorkoutSet[];
}

export interface ExecutedWorkout {
  id: string;
  userId: string;
  routineId?: string;
  routineName: string;
  routineDayId?: string;
  routineDayName: string;
  status: 'in_progress' | 'completed' | 'abandoned';
  startedAt: string;
  completedAt?: string;
  durationSeconds: number;
  totalTonnageKg: number;
  totalCompletedSets: number;
  totalReps: number;
  averageRir?: number | null;
  sessionRpe?: number;
  notes?: string;
  exercisesSnapshot: LiveExerciseSession[];
  sessionStartedAt?: number;
  accumulatedPausedMs?: number;
  pausedAt?: number | null;
}

export type MesocycleGoal = 'hypertrophy' | 'strength' | 'cut_maintenance' | 'recomp';
export type MesocycleBlockDurationWeeks = 4 | 5 | 6 | 8;
export type MesocycleStatus = 'active' | 'completed' | 'paused';

export interface Mesocycle {
  id: string;
  userId?: string;
  name: string;
  routineId?: string;
  goal: MesocycleGoal;
  startDate: string; // YYYY-MM-DD
  durationWeeks: MesocycleBlockDurationWeeks;
  status: MesocycleStatus;
  isDeloadWeek?: boolean;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

