import {
  FoodItem,
  MealPlanEntryItem,
  PlannedMealSlot,
  Recipe,
  WeeklyMealPlan,
} from '../types/nutrition';
import { getFoodById } from './nutritionMath';

export interface ResolvedMealPlanItem {
  id: string;
  kind: 'recipe' | 'food';
  title: string;
  subtitle: string;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  fiber?: number;
  portions?: number;
  grams?: number;
  recipeId?: string;
  foodId?: string;
  recipe?: Recipe;
  food?: FoodItem;
  rawItem: MealPlanEntryItem;
}

export function generatePlanItemId(prefix: string = 'mpi'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createRecipePlanItem(recipe: Recipe, portions: number = 1): MealPlanEntryItem {
  const safePortions = Number.isFinite(portions) && portions > 0 ? Math.round(portions * 100) / 100 : 1;
  const scale = safePortions / Math.max(1, recipe.servings || 1);
  return {
    id: generatePlanItemId('rec'),
    kind: 'recipe',
    recipeId: recipe.id,
    recipeName: recipe.name,
    portions: safePortions,
    calories: Math.round((recipe.totalNutrients.calories || 0) * scale),
    protein: Math.round((recipe.totalNutrients.protein || 0) * scale * 10) / 10,
    carbs: Math.round((recipe.totalNutrients.carbs || 0) * scale * 10) / 10,
    fats: Math.round((recipe.totalNutrients.fats || 0) * scale * 10) / 10,
  };
}

export function createDirectFoodPlanItem(food: FoodItem, grams: number): MealPlanEntryItem {
  const safeGrams = Number.isFinite(grams) && grams > 0 ? Math.round(grams * 10) / 10 : 100;
  const ref = food.referenceGrams > 0 ? food.referenceGrams : 100;
  const factor = safeGrams / ref;
  return {
    id: generatePlanItemId('food'),
    kind: 'food',
    foodId: food.id,
    foodName: food.name,
    grams: safeGrams,
    calories: Math.round((food.caloriesPer100g || 0) * factor),
    proteinG: Math.round((food.proteinPer100g || 0) * factor * 10) / 10,
    carbsG: Math.round((food.carbsPer100g || 0) * factor * 10) / 10,
    fatsG: Math.round((food.fatsPer100g || 0) * factor * 10) / 10,
  };
}

/**
 * Adapta de forma transparente cualquier slot (nuevo multi-ítem o legacy de una sola receta)
 * devolviendo siempre una lista normalizada de MealPlanEntryItem.
 */
export function normalizeSlotItems(
  slot:
    | {
        items?: MealPlanEntryItem[];
        recipeId?: string;
        recipeName?: string;
        servings?: number;
        calories?: number;
        protein?: number;
        carbs?: number;
        fats?: number;
        fat?: number;
      }
    | null
    | undefined,
  recipes?: Recipe[]
): MealPlanEntryItem[] {
  if (!slot) return [];

  const recipeMap = recipes && recipes.length > 0 ? new Map(recipes.map(r => [r.id, r])) : undefined;

  if (Array.isArray(slot.items) && slot.items.length > 0) {
    return slot.items
      .filter((item): item is MealPlanEntryItem => Boolean(item && typeof item === 'object'))
      .map((item, idx) => {
        if (item.kind === 'food') {
          return {
            id: item.id || `food_${idx}_${item.foodId}`,
            kind: 'food',
            foodId: item.foodId,
            foodName: item.foodName,
            grams: Number(item.grams) > 0 ? Number(item.grams) : 100,
            calories: Number(item.calories) || 0,
            proteinG: Number(item.proteinG) || 0,
            carbsG: Number(item.carbsG) || 0,
            fatsG: Number(item.fatsG) || 0,
          };
        }

        const linked = recipeMap?.get(item.recipeId);
        const portions = Number(item.portions) > 0 ? Number(item.portions) : 1;
        const scale = linked ? portions / Math.max(1, linked.servings || 1) : 1;
        return {
          id: item.id || `rec_${idx}_${item.recipeId}`,
          kind: 'recipe',
          recipeId: item.recipeId,
          recipeName: item.recipeName || linked?.name || slot.recipeName || 'Receta',
          portions,
          calories:
            typeof item.calories === 'number'
              ? item.calories
              : linked
                ? Math.round((linked.totalNutrients.calories || 0) * scale)
                : 0,
          protein:
            typeof item.protein === 'number'
              ? item.protein
              : linked
                ? Math.round((linked.totalNutrients.protein || 0) * scale * 10) / 10
                : 0,
          carbs:
            typeof item.carbs === 'number'
              ? item.carbs
              : linked
                ? Math.round((linked.totalNutrients.carbs || 0) * scale * 10) / 10
                : 0,
          fats:
            typeof item.fats === 'number'
              ? item.fats
              : linked
                ? Math.round((linked.totalNutrients.fats || 0) * scale * 10) / 10
                : 0,
        };
      });
  }

  if (slot.recipeId) {
    const linked = recipeMap?.get(slot.recipeId);
    const portions = slot.servings && slot.servings > 0 ? slot.servings : 1;
    const scale = linked ? portions / Math.max(1, linked.servings || 1) : 1;
    return [
      {
        id: `legacy_${slot.recipeId}`,
        kind: 'recipe',
        recipeId: slot.recipeId,
        recipeName: slot.recipeName || linked?.name || 'Receta',
        portions,
        calories:
          typeof slot.calories === 'number'
            ? slot.calories
            : linked
              ? Math.round((linked.totalNutrients.calories || 0) * scale)
              : 0,
        protein:
          typeof slot.protein === 'number'
            ? slot.protein
            : linked
              ? Math.round((linked.totalNutrients.protein || 0) * scale * 10) / 10
              : 0,
        carbs:
          typeof slot.carbs === 'number'
            ? slot.carbs
            : linked
              ? Math.round((linked.totalNutrients.carbs || 0) * scale * 10) / 10
              : 0,
        fats:
          typeof (slot.fats ?? slot.fat) === 'number'
            ? (slot.fats ?? slot.fat)!
            : linked
              ? Math.round((linked.totalNutrients.fats || 0) * scale * 10) / 10
              : 0,
      },
    ];
  }

  return [];
}

export function resolveMealPlanItemDetails(
  item: MealPlanEntryItem,
  recipes: Recipe[],
  hybridFoods?: FoodItem[]
): ResolvedMealPlanItem {
  if (item.kind === 'food') {
    const food =
      hybridFoods?.find(f => f.id === item.foodId) ||
      getFoodById(item.foodId);
    const grams = Number(item.grams) > 0 ? Number(item.grams) : 100;
    const ref = food?.referenceGrams && food.referenceGrams > 0 ? food.referenceGrams : 100;
    const factor = grams / ref;

    const calories = Number.isFinite(item.calories)
      ? Math.round(item.calories)
      : food
        ? Math.round(food.caloriesPer100g * factor)
        : 0;
    const protein = Number.isFinite(item.proteinG)
      ? Math.round(item.proteinG * 10) / 10
      : food
        ? Math.round(food.proteinPer100g * factor * 10) / 10
        : 0;
    const carbs = Number.isFinite(item.carbsG)
      ? Math.round(item.carbsG * 10) / 10
      : food
        ? Math.round(food.carbsPer100g * factor * 10) / 10
        : 0;
    const fats = Number.isFinite(item.fatsG)
      ? Math.round(item.fatsG * 10) / 10
      : food
        ? Math.round(food.fatsPer100g * factor * 10) / 10
        : 0;

    return {
      id: item.id,
      kind: 'food',
      title: item.foodName || food?.name || 'Alimento',
      subtitle: `${grams} g · Alimento directo`,
      calories,
      protein,
      carbs,
      fats,
      grams,
      foodId: item.foodId,
      food,
      rawItem: item,
    };
  }

  const recipe = recipes.find(r => r.id === item.recipeId);
  const portions = Number(item.portions) > 0 ? Number(item.portions) : 1;
  const scale = recipe ? portions / Math.max(1, recipe.servings || 1) : 1;

  const calories = recipe
    ? Math.round((recipe.totalNutrients.calories || 0) * scale)
    : Math.round(item.calories || 0);
  const protein = recipe
    ? Math.round((recipe.totalNutrients.protein || 0) * scale * 10) / 10
    : Math.round((item.protein || 0) * 10) / 10;
  const carbs = recipe
    ? Math.round((recipe.totalNutrients.carbs || 0) * scale * 10) / 10
    : Math.round((item.carbs || 0) * 10) / 10;
  const fats = recipe
    ? Math.round((recipe.totalNutrients.fats || 0) * scale * 10) / 10
    : Math.round((item.fats || 0) * 10) / 10;
  const fiber = recipe
    ? Math.round((recipe.totalNutrients.fiber || 0) * scale * 10) / 10
    : undefined;
  const grams = recipe
    ? Math.round(recipe.ingredients.reduce((sum, ing) => sum + (ing.grams || 0), 0) * scale)
    : undefined;

  return {
    id: item.id,
    kind: 'recipe',
    title: recipe?.name || item.recipeName || 'Receta',
    subtitle: `${portions} ${portions === 1 ? 'porción' : 'porciones'} · Receta`,
    calories,
    protein,
    carbs,
    fats,
    fiber,
    portions,
    grams,
    recipeId: item.recipeId,
    recipe,
    rawItem: item,
  };
}

/**
 * Construye o recalcula un PlannedMealSlot completo a partir de su lista de ítems
 * manteniendo totales y campos resumen compatibles con versiones previas.
 */
export function buildMealSlotFromItems(
  items: MealPlanEntryItem[],
  recipes: Recipe[],
  hybridFoods?: FoodItem[]
): PlannedMealSlot | undefined {
  if (!items || items.length === 0) return undefined;

  const recipeMap = new Map(recipes.map(r => [r.id, r]));
  const normalizedItems: MealPlanEntryItem[] = [];
  const combinedIngredients: NonNullable<PlannedMealSlot['ingredients']> = [];

  let totalCalories = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFats = 0;
  let firstRecipeId: string | undefined;
  let firstImageUrl: string | undefined;
  let maxPrepTime = 0;

  for (const item of items) {
    if (item.kind === 'recipe') {
      const recipe = recipeMap.get(item.recipeId);
      const portions = Number(item.portions) > 0 ? Math.round(item.portions * 100) / 100 : 1;
      const scale = recipe ? portions / Math.max(1, recipe.servings || 1) : 1;

      const cal = recipe
        ? Math.round((recipe.totalNutrients.calories || 0) * scale)
        : Math.round(item.calories || 0);
      const pro = recipe
        ? Math.round((recipe.totalNutrients.protein || 0) * scale * 10) / 10
        : Math.round((item.protein || 0) * 10) / 10;
      const carb = recipe
        ? Math.round((recipe.totalNutrients.carbs || 0) * scale * 10) / 10
        : Math.round((item.carbs || 0) * 10) / 10;
      const fat = recipe
        ? Math.round((recipe.totalNutrients.fats || 0) * scale * 10) / 10
        : Math.round((item.fats || 0) * 10) / 10;

      const recipeName = recipe?.name || item.recipeName || 'Receta';

      if (!firstRecipeId) {
        firstRecipeId = item.recipeId;
        firstImageUrl = recipe?.imageUrl;
      }
      if (recipe?.prepTimeMinutes && recipe.prepTimeMinutes > maxPrepTime) {
        maxPrepTime = recipe.prepTimeMinutes;
      }

      totalCalories += cal;
      totalProtein += pro;
      totalCarbs += carb;
      totalFats += fat;

      normalizedItems.push({
        id: item.id || generatePlanItemId('rec'),
        kind: 'recipe',
        recipeId: item.recipeId,
        recipeName,
        portions,
        calories: cal,
        protein: pro,
        carbs: carb,
        fats: fat,
      });

      if (recipe) {
        for (const ing of recipe.ingredients) {
          combinedIngredients.push({
            foodId: ing.foodId,
            foodName: ing.foodName,
            grams: Math.round((ing.grams || 0) * scale * 10) / 10,
            state: ing.preparationState,
            nutrients: ing.nutrients
              ? {
                  calories: Math.round((ing.nutrients.calories || 0) * scale * 10) / 10,
                  protein: Math.round((ing.nutrients.protein || 0) * scale * 10) / 10,
                  carbs: Math.round((ing.nutrients.carbs || 0) * scale * 10) / 10,
                  fats: Math.round((ing.nutrients.fats || 0) * scale * 10) / 10,
                  fiber: Math.round((ing.nutrients.fiber || 0) * scale * 10) / 10,
                }
              : undefined,
          });
        }
      }
    } else {
      const food = hybridFoods?.find(f => f.id === item.foodId) || getFoodById(item.foodId);
      const grams = Number(item.grams) > 0 ? Math.round(item.grams * 10) / 10 : 100;
      const factor = food ? grams / (food.referenceGrams > 0 ? food.referenceGrams : 100) : 1;

      const cal = food ? Math.round((food.caloriesPer100g || 0) * factor) : Math.round(item.calories || 0);
      const pro = food
        ? Math.round((food.proteinPer100g || 0) * factor * 10) / 10
        : Math.round((item.proteinG || 0) * 10) / 10;
      const carb = food
        ? Math.round((food.carbsPer100g || 0) * factor * 10) / 10
        : Math.round((item.carbsG || 0) * 10) / 10;
      const fat = food
        ? Math.round((food.fatsPer100g || 0) * factor * 10) / 10
        : Math.round((item.fatsG || 0) * 10) / 10;

      const foodName = item.foodName || food?.name || 'Alimento';

      totalCalories += cal;
      totalProtein += pro;
      totalCarbs += carb;
      totalFats += fat;

      normalizedItems.push({
        id: item.id || generatePlanItemId('food'),
        kind: 'food',
        foodId: item.foodId,
        foodName,
        grams,
        calories: cal,
        proteinG: pro,
        carbsG: carb,
        fatsG: fat,
      });

      combinedIngredients.push({
        foodId: item.foodId,
        foodName,
        grams,
        state: food?.state,
        nutrients: {
          calories: cal,
          protein: pro,
          carbs: carb,
          fats: fat,
          fiber: food ? Math.round((food.fiberPer100g || 0) * factor * 10) / 10 : 0,
        },
      });
    }
  }

  const namesList = normalizedItems.map(it =>
    it.kind === 'recipe' ? it.recipeName || 'Receta' : it.foodName
  );
  const summaryName = namesList.join(' + ').slice(0, 380);
  const singleRecipePortions =
    normalizedItems.length === 1 && normalizedItems[0].kind === 'recipe'
      ? normalizedItems[0].portions
      : 1;

  return {
    items: normalizedItems,
    ...(firstRecipeId ? { recipeId: firstRecipeId } : {}),
    recipeName: summaryName || 'Comida planificada',
    calories: Math.round(totalCalories),
    protein: Math.round(totalProtein * 10) / 10,
    carbs: Math.round(totalCarbs * 10) / 10,
    fats: Math.round(totalFats * 10) / 10,
    servings: singleRecipePortions,
    ...(firstImageUrl ? { imageUrl: firstImageUrl } : {}),
    ...(maxPrepTime > 0 ? { prepTimeMinutes: maxPrepTime } : {}),
    ingredients: combinedIngredients,
  };
}

export function normalizeWeeklyMealPlan(plan: WeeklyMealPlan, recipes?: Recipe[]): WeeklyMealPlan {
  if (!plan || !plan.days) return plan;

  const normalizedDays: WeeklyMealPlan['days'] = {};
  for (const [dateKey, day] of Object.entries(plan.days)) {
    if (!day) continue;
    const normalizedMeals: WeeklyMealPlan['days'][string]['meals'] = {};
    for (const [momentKey, rawSlot] of Object.entries(day.meals || {})) {
      if (!rawSlot) continue;
      const items = normalizeSlotItems(rawSlot, recipes);
      normalizedMeals[momentKey as keyof WeeklyMealPlan['days'][string]['meals']] = {
        ...rawSlot,
        items,
      };
    }
    normalizedDays[dateKey] = {
      ...day,
      meals: normalizedMeals,
    };
  }

  return {
    ...plan,
    days: normalizedDays,
  };
}
