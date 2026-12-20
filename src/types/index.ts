import type {
  DayTypeMacroAdjustments,
  MealDayProfile,
  MealEntryStatus,
  MealRecurrence,
  NutritionDayType,
} from './nutrition';

export type AuthStatus = 'initializing' | 'authenticated' | 'unauthenticated' | 'email_verification_required' | 'error';

export type NavigationPath =
  | 'landing'
  | 'login'
  | 'registro'
  | 'recuperar-password'
  | 'onboarding'
  | 'perfil-atleta'
  | 'dashboard-nutricional'
  | 'menu-semanal'
  | 'registro-diario'
  | 'lista-de-compras'
  | 'guia-y-ajustes'
  | 'rutina-de-entrenamiento'
  | 'registro-de-entrenamiento'
  | 'cardio-y-hiit'
  | 'progreso-del-entrenamiento'
  | 'panel-nutricionista'
  | 'admin-usuarios'
  | 'aceptar-invitacion'
  | 'legal'
  | 'privacidad'
  | 'terminos'
  | 'cookies';

export const PRIVATE_NAVIGATION_PATHS: NavigationPath[] = [
  'onboarding',
  'perfil-atleta',
  'dashboard-nutricional',
  'menu-semanal',
  'registro-diario',
  'lista-de-compras',
  'guia-y-ajustes',
  'rutina-de-entrenamiento',
  'registro-de-entrenamiento',
  'cardio-y-hiit',
  'progreso-del-entrenamiento',
  'panel-nutricionista',
  'admin-usuarios',
];

export const LEGAL_NAVIGATION_PATHS: NavigationPath[] = [
  'legal',
  'privacidad',
  'terminos',
  'cookies',
];

export const PUBLIC_NAVIGATION_PATHS: NavigationPath[] = [
  'landing',
  'login',
  'registro',
  'recuperar-password',
  'aceptar-invitacion',
  'legal',
  'privacidad',
  'terminos',
  'cookies',
];

export function isPrivatePath(path: string): path is NavigationPath {
  return PRIVATE_NAVIGATION_PATHS.includes(path as NavigationPath);
}

export function isLegalPath(path: string): path is NavigationPath {
  return LEGAL_NAVIGATION_PATHS.includes(path as NavigationPath);
}

export type GroceryDepartment = 'carnes' | 'huevos' | 'verduras' | 'carbohidratos' | 'grasas';

export interface GroceryItem {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  department: GroceryDepartment;
  status: 'pending' | 'completed';
  notes?: string;
  recipeSource?: string;
  nutritionInfo?: string;
  // Campos de trazabilidad e idempotencia (Incremento 5)
  origin?: 'plan' | 'manual';
  planKey?: string;
  foodId?: string;
  preparationState?: string;
  warning?: string;
  isCustomized?: boolean;
  calculatedQuantity?: number;
}

export type MealMoment = 'desayuno' | 'almuerzo' | 'merienda' | 'cena' | 'snack';

export interface MealLogItem {
  id: string;
  dateTime: string; // ISO string or '2024-10-24T13:30'
  moment: MealMoment;
  title: string;
  description: string;
  portion: string; // e.g. '430 g'
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  source: 'Manual' | 'Plantilla' | 'Receta';
  verified: boolean;
  // Campos opcionales de trazabilidad nutricional verificada (Incremento 2)
  foodId?: string;
  foodFdcId?: number;
  grams?: number;
  fiber?: number;
  // Campos opcionales de planificación y recurrencia (v1.8 Bloque 1)
  recurrence?: MealRecurrence;
  status?: MealEntryStatus;
  sourceRuleId?: string;
}

export interface DailyLogEntry {
  date: string; // YYYY-MM-DD
  waterLiters: number;
  fastingDeclared?: boolean;
  dayType?: NutritionDayType;
  dayProfile?: MealDayProfile;
  notes?: string;
  updatedAt?: string;
}

export interface BiometricLogEntry {
  id: string;
  date: string; // YYYY-MM-DD
  recordedAt: string;
  weightKg: number;
  bodyFatPct?: number;
  heightCm?: number;
  notes?: string;
}

export interface BiometricConfig {
  weightKg: number; // 74.5
  heightCm: number; // 178
  bodyFatPct: number; // 15.2
  age: number; // 30
  sex?: 'male' | 'female';
  palFactor: number; // 1.55
  targetDeltaKcal: number; // -400 (deficit)
  proteinPerKg: number; // 2.0
  fatPerKg: number; // 0.8
  // Calculated:
  bmr: number;
  tdee: number;
  targetCalories: number;
  targetProteinG: number;
  targetFatG: number;
  targetCarbsG: number;
  dayTypeMacroAdjustments?: DayTypeMacroAdjustments;
  // Metadatos de auditoría y reversibilidad (Incremento 7C.1)
  lastAppliedPeriodization?: {
    phase: string;
    athleteGoal: string;
    appliedAt: string;
    isDietBreak?: boolean;
    previousTargets?: {
      targetCalories: number;
      targetProteinG: number;
      targetFatG: number;
      targetCarbsG: number;
      proteinPerKg: number;
      fatPerKg: number;
      targetDeltaKcal: number;
    };
  };
}

export interface MealMomentPartition {
  desayunoPct: number; // 25
  almuerzoPct: number; // 35
  meriendaPct: number; // 15
  cenaPct: number; // 25
}

export interface WorkoutSet {
  setNumber: number;
  type: 'Aprox.' | 'Efectiva 1' | 'Efectiva 2' | 'Efectiva 3' | 'Efectiva 4';
  weightKg: number;
  reps: number;
  rir: number;
  completed: boolean;
  estimated1RM?: number;
}

export interface WorkoutExercise {
  id: string;
  name: string;
  category: string;
  targetMuscles: string;
  tempo: string;
  cue: string;
  historicalRecord: string;
  sets: WorkoutSet[];
}

export interface WorkoutSessionRecord {
  id: string;
  userId: string;
  exerciseId: string;
  exerciseName: string;
  date: string;
  weightKg: number;
  reps: number;
  rir: number;
  estimated1RM: number;
  completed: boolean;
  createdAt: string;
  executedWorkoutId?: string;
  setNumber?: number;
  setType?: string;
}

export type CardioModality = 'running' | 'walk' | 'hiit';
export type RunningSessionType =
  | 'fondo_largo'
  | 'rodaje_suave'
  | 'tempo'
  | 'series'
  | 'caminata'
  | 'hiit';

export interface CardioSession {
  id: string;
  date: string;
  title: string;
  details: string;
  modality?: CardioModality;
  sessionType?: RunningSessionType;
  distanceKm?: number;
  durationMinutes: number;
  durationSeconds?: number;
  paceSecPerKm?: number;
  rpe?: number;
  rounds?: number;
  notes?: string;
  avgHr?: number;
  maxHr?: number;
  zone2Minutes?: number;
  zone2Percentage?: number;
  caloriesBurned?: number;
  device?: string;
}

export interface ToastMessage {
  id: string;
  text: string;
  type?: 'success' | 'info' | 'warning';
}

export * from './nutrition';
export * from './workout';
export * from './auth';
export * from './mesocycle';
