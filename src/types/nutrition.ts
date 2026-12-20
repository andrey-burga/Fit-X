export type FoodCategory =
  | 'carnes_aves'
  | 'pescados_mariscos'
  | 'huevos'
  | 'lacteos'
  | 'cereales_granos'
  | 'tuberculos_raices'
  | 'legumbres'
  | 'frutas'
  | 'verduras_hortalizas'
  | 'grasas_aceites'
  | 'frutos_secos_semillas'
  | 'suplementos'
  | 'bebidas'
  | 'condimentos';

export type FoodPreparationState =
  | 'crudo'
  | 'cocido'
  | 'hervido'
  | 'asado_plancha'
  | 'horneado'
  | 'seco'
  | 'enlatado_en_agua'
  | 'liquido';

export interface FoodPortion {
  name: string;
  grams: number;
}

export interface FoodDataSource {
  provider: 'USDA FoodData Central' | 'Estimación nutricional' | 'Referencia nutricional';
  fdcId: number;
  dataset: 'SR Legacy' | 'Foundation Foods' | 'Survey (FNDDS)' | 'Referencia genérica';
  foodDescriptionEn: string;
  sourceUrl: string;
  version: string;
}

export const HYBRID_FOOD_CATEGORIES = [
  'Proteínas',
  'Carbohidratos',
  'Grasas',
  'Frutas y Verduras',
  'Lácteos',
  'Otros',
] as const;

export type HybridFoodCategory = (typeof HYBRID_FOOD_CATEGORIES)[number];
export type FoodOrigin = 'global' | 'personal';

export interface HybridFoodRecord {
  id: string;
  name: string;
  category: HybridFoodCategory;
  caloriesPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatsPer100g: number;
  sourceLabel: string;
  origin: FoodOrigin;
  createdAt?: string;
}

export interface FoodItem {
  id: string;
  name: string;
  category: FoodCategory;
  hybridCategory?: HybridFoodCategory;
  origin?: FoodOrigin;
  sourceLabel?: string;
  state: FoodPreparationState;
  servingUnit: 'g';
  referenceGrams: 100;
  // Nutrientes por 100 gramos de porción comestible:
  caloriesPer100g: number; // kcal
  proteinPer100g: number;  // g
  carbsPer100g: number;    // g
  fatsPer100g: number;     // g
  fiberPer100g: number;    // g
  // Metadatos de procedencia y porciones sugeridas:
  source: FoodDataSource;
  commonPortions: FoodPortion[];
  tags: string[];
}

export interface NutritionalBreakdown {
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  fiber: number;
}

export interface CalculatedFoodPortion {
  foodId: string;
  foodName: string;
  grams: number;
  nutrients: NutritionalBreakdown;
  sourceFdcId: number;
}

export type MealMomentType = 'desayuno' | 'almuerzo' | 'merienda' | 'cena' | 'snack';

export interface RecipeIngredient {
  foodId: string;
  foodName: string;
  grams: number;
  preparationState?: FoodPreparationState;
  nutrients: NutritionalBreakdown;
  sourceFdcId: number;
  isCustom?: boolean;
}

export interface Recipe {
  id: string;
  userId?: string;
  name: string;
  description?: string;
  suggestedMoment: MealMomentType;
  servings: number;
  prepTimeMinutes?: number;
  ingredients: RecipeIngredient[];
  totalNutrients: NutritionalBreakdown;
  instructions?: string;
  imageUrl?: string;
  isCustom?: boolean;
  isBaseTemplate?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type MealDayProfile = 'Base' | 'Fuerza' | 'Fondo';

export type MealEntryStatus = 'planned' | 'consumed';

export type MealRecurrence =
  | { type: 'once'; date: string }
  | { type: 'weekdays'; days: number[] }
  | { type: 'day_profile'; profiles: MealDayProfile[] };

export type MealPlanEntryItem =
  | {
      id: string;
      kind: 'recipe';
      recipeId: string;
      recipeName?: string;
      portions: number;
      calories?: number;
      protein?: number;
      carbs?: number;
      fats?: number;
      recurrence?: MealRecurrence;
      status?: MealEntryStatus;
      sourceRuleId?: string;
    }
  | {
      id: string;
      kind: 'food';
      foodId: string;
      foodName: string;
      grams: number;
      calories: number;
      proteinG: number;
      carbsG: number;
      fatsG: number;
      recurrence?: MealRecurrence;
      status?: MealEntryStatus;
      sourceRuleId?: string;
    };

export interface PlannedMealSlot {
  id?: string;
  items?: MealPlanEntryItem[];
  recipeId?: string;
  recipeName: string;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  servings?: number;
  imageUrl?: string;
  prepTimeMinutes?: number;
  logged?: boolean;
  loggedAt?: string;
  recurrence?: MealRecurrence;
  status?: MealEntryStatus;
  sourceRuleId?: string;
  ingredients?: Array<{
    foodId: string;
    foodName: string;
    grams: number;
    state?: FoodPreparationState;
    nutrients?: NutritionalBreakdown;
  }>;
}

export interface DayMealPlan {
  date: string; // 'YYYY-MM-DD'
  dayLabel: string; // 'Lun 21', 'Mar 22', etc.
  dayType?: string;
  dayProfile?: MealDayProfile;
  meals: {
    desayuno?: PlannedMealSlot;
    almuerzo?: PlannedMealSlot;
    merienda?: PlannedMealSlot;
    cena?: PlannedMealSlot;
    snack?: PlannedMealSlot;
  };
}

export interface WeeklyMealPlan {
  id: string;
  userId: string;
  weekStart: string; // 'YYYY-MM-DD' (Lunes)
  weekEnd: string;   // 'YYYY-MM-DD' (Domingo)
  label: string;
  days: Record<string, DayMealPlan>;
  createdAt: string;
  updatedAt: string;
}

export type NutritionDayType = 'base' | 'strength' | 'long_run';

export interface DayTypeMacroDelta {
  carbsDeltaG: number;
  fatsDeltaG: number;
}

export interface DayTypeMacroAdjustments {
  strength: DayTypeMacroDelta;
  longRun: DayTypeMacroDelta;
}

export const DEFAULT_DAY_TYPE_MACRO_ADJUSTMENTS: DayTypeMacroAdjustments = {
  strength: { carbsDeltaG: 30, fatsDeltaG: 0 },
  longRun: { carbsDeltaG: 90, fatsDeltaG: 0 },
};

export const NUTRITION_DAY_TYPE_META: Record<
  NutritionDayType,
  { id: NutritionDayType; label: string; shortLabel: string; description: string }
> = {
  base: {
    id: 'base',
    label: 'Base',
    shortLabel: 'Base',
    description: 'Metas estándar de tu protocolo nutricional',
  },
  strength: {
    id: 'strength',
    label: 'Fuerza',
    shortLabel: 'Fuerza',
    description: 'Ajuste para sesiones de fuerza e hipertrofia',
  },
  long_run: {
    id: 'long_run',
    label: 'Fondo Running',
    shortLabel: 'Fondo Running',
    description: 'Carga energética para running largo o alto volumen aeróbico',
  },
};

export function normalizeDayTypeMacroAdjustments(
  raw?: Partial<DayTypeMacroAdjustments> | null
): DayTypeMacroAdjustments {
  const clampCarbs = (val: unknown, fallback: number) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(-300, Math.min(400, Math.round(n)));
  };
  const clampFats = (val: unknown, fallback: number) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(-100, Math.min(150, Math.round(n)));
  };
  return {
    strength: {
      carbsDeltaG: clampCarbs(
        raw?.strength?.carbsDeltaG,
        DEFAULT_DAY_TYPE_MACRO_ADJUSTMENTS.strength.carbsDeltaG
      ),
      fatsDeltaG: clampFats(
        raw?.strength?.fatsDeltaG,
        DEFAULT_DAY_TYPE_MACRO_ADJUSTMENTS.strength.fatsDeltaG
      ),
    },
    longRun: {
      carbsDeltaG: clampCarbs(
        raw?.longRun?.carbsDeltaG,
        DEFAULT_DAY_TYPE_MACRO_ADJUSTMENTS.longRun.carbsDeltaG
      ),
      fatsDeltaG: clampFats(
        raw?.longRun?.fatsDeltaG,
        DEFAULT_DAY_TYPE_MACRO_ADJUSTMENTS.longRun.fatsDeltaG
      ),
    },
  };
}

export function computeAdjustedMacroTargets(
  base: {
    targetCalories: number;
    targetProteinG: number;
    targetFatG: number;
    targetCarbsG: number;
    dayTypeMacroAdjustments?: Partial<DayTypeMacroAdjustments>;
  },
  dayType: NutritionDayType = 'base'
): {
  dayType: NutritionDayType;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  carbsDeltaG: number;
  fatsDeltaG: number;
  caloriesDelta: number;
} {
  const baseCalories = base.targetCalories > 0 ? Math.round(base.targetCalories) : 2300;
  const baseProtein = base.targetProteinG > 0 ? Math.round(base.targetProteinG) : 150;
  const baseCarbs = base.targetCarbsG >= 0 ? Math.round(base.targetCarbsG) : 250;
  const baseFats = base.targetFatG > 0 ? Math.round(base.targetFatG) : 65;

  if (dayType === 'base') {
    return {
      dayType: 'base',
      calories: baseCalories,
      protein: baseProtein,
      carbs: baseCarbs,
      fats: baseFats,
      carbsDeltaG: 0,
      fatsDeltaG: 0,
      caloriesDelta: 0,
    };
  }

  const normalized = normalizeDayTypeMacroAdjustments(base.dayTypeMacroAdjustments);
  const delta = dayType === 'strength' ? normalized.strength : normalized.longRun;

  const carbs = Math.max(0, Math.round(baseCarbs + delta.carbsDeltaG));
  const fats = Math.max(0, Math.round(baseFats + delta.fatsDeltaG));
  const actualCarbsDelta = carbs - baseCarbs;
  const actualFatsDelta = fats - baseFats;
  const caloriesDelta = actualCarbsDelta * 4 + actualFatsDelta * 9;
  const calories = Math.max(500, Math.round(baseCalories + caloriesDelta));

  return {
    dayType,
    calories,
    protein: baseProtein,
    carbs,
    fats,
    carbsDeltaG: actualCarbsDelta,
    fatsDeltaG: actualFatsDelta,
    caloriesDelta,
  };
}

