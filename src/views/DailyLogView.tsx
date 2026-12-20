import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { MobileActionMenu } from '../components/common/MobileActionMenu';
import { MealLogItem, MealMoment } from '../types';
import {
  FoodItem,
  HYBRID_FOOD_CATEGORIES,
  HybridFoodCategory,
  MealDayProfile,
  MealEntryStatus,
  MealRecurrence,
  NUTRITION_DAY_TYPE_META,
  NutritionDayType,
  computeAdjustedMacroTargets,
} from '../types/nutrition';
import {
  ResolvedMealEntry,
  dayProfileToNutritionDayType,
  nutritionDayTypeToDayProfile,
  resolveDayMeals,
} from '../utils/mealPlanResolver';
import { MealRecurrenceSelector } from '../components/nutrition/MealRecurrenceSelector';
import {
  calculateNutrients,
  getFoodById,
  getHybridCategoryForFood,
  roundNutrients,
  searchFoods,
} from '../services/nutritionMath';
import {
  formatTimeOnly,
  getLocalDateString,
  getTodayLocalDateString,
  shiftDate,
} from '../services/dateUtils';
import {
  FoodSubstitutionModal,
  SubstitutionSourceItem,
} from '../components/modals/FoodSubstitutionModal';
import { AiMealParserModal } from '../components/modals/AiMealParserModal';
import { QuickCreateFoodModal } from '../components/modals/QuickCreateFoodModal';

const MEAL_MOMENTS: Array<{
  id: MealMoment;
  label: string;
  defaultTime: string;
  icon: string;
}> = [
  { id: 'desayuno', label: 'Desayuno', defaultTime: '08:00', icon: 'wb_sunny' },
  { id: 'almuerzo', label: 'Almuerzo', defaultTime: '13:00', icon: 'restaurant' },
  { id: 'merienda', label: 'Merienda', defaultTime: '17:00', icon: 'coffee' },
  { id: 'cena', label: 'Cena', defaultTime: '20:30', icon: 'dark_mode' },
  { id: 'snack', label: 'Snacks', defaultTime: '11:00', icon: 'cookie' },
];

const CATEGORY_OPTIONS: Array<{ id: HybridFoodCategory | 'all'; label: string }> = [
  { id: 'all', label: 'Todas las categorías' },
  ...HYBRID_FOOD_CATEGORIES.map(cat => ({ id: cat, label: cat })),
];

type ComposerTab = 'catalog' | 'recipes' | 'custom';

interface EditingMealState {
  id: string;
  moment: MealMoment;
  title: string;
  portion: string;
  grams: string;
  calories: string;
  protein: string;
  carbs: string;
  fats: string;
  baseGrams?: number;
  baseCalories: number;
  baseProtein: number;
  baseCarbs: number;
  baseFats: number;
  foodId?: string;
  recurrence: MealRecurrence;
  status: MealEntryStatus;
  isRecurringInstance?: boolean;
  originalDateTime?: string;
}

function getCurrentTimeHHmm(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

export const DailyLogView: React.FC = () => {
  const { isOffline } = useNetworkStatus();
  const {
    navigate,
    isDemoMode,
    mealLogs,
    recipes,
    biometrics,
    athletePreferences,
    hasBiometricsConfigured,
    selectedDate,
    setSelectedDate,
    selectedDateFormatted,
    selectedDaySummary,
    dailyLogsByDate,
    addMealLog,
    updateMealLog,
    deleteMealLog,
    duplicateMealLog,
    copyMealsFromPreviousDay,
    setDayWaterLiters,
    adjustWaterLiters,
    updateDailyLogMeta,
    showToast,
    hybridFoods,
    deletePersonalFood,
  } = useApp();

  // Quick-add composer state
  const [isComposerOpen, setIsComposerOpen] = useState(false);
  const [composerTab, setComposerTab] = useState<ComposerTab>('catalog');
  const [composerMoment, setComposerMoment] = useState<MealMoment>('almuerzo');
  const [composerRecurrence, setComposerRecurrence] = useState<MealRecurrence>({
    type: 'once',
    date: selectedDate,
  });
  const [isSubmittingMeal, setIsSubmittingMeal] = useState(false);
  const [togglingStatusId, setTogglingStatusId] = useState<string | null>(null);

  // Catalog tab state
  const [foodQuery, setFoodQuery] = useState('');
  const [foodCategory, setFoodCategory] = useState<HybridFoodCategory | 'all'>('all');
  const [selectedFood, setSelectedFood] = useState<FoodItem | null>(() => hybridFoods[0] ?? null);
  const [catalogGrams, setCatalogGrams] = useState<string>('150');
  const [isQuickCreateOpen, setIsQuickCreateOpen] = useState(false);

  // Recipes tab state
  const [recipeQuery, setRecipeQuery] = useState('');
  const [recipeServings, setRecipeServings] = useState<Record<string, number>>({});

  // Custom food tab state
  const [customName, setCustomName] = useState('');
  const [customPortion, setCustomPortion] = useState('1 porción');
  const [customGrams, setCustomGrams] = useState('');
  const [customKcal, setCustomKcal] = useState('');
  const [customProtein, setCustomProtein] = useState('');
  const [customCarbs, setCustomCarbs] = useState('');
  const [customFats, setCustomFats] = useState('');

  // Frequent meals toggle & copy yesterday modal
  const [showFrequentPanel, setShowFrequentPanel] = useState(false);
  const [isCopyingPrevDay, setIsCopyingPrevDay] = useState(false);
  const [isCopyYesterdayModalOpen, setIsCopyYesterdayModalOpen] = useState(false);

  // Inline editing & delete confirmation state
  const [editingMeal, setEditingMeal] = useState<EditingMealState | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Hydration & daily notes state
  const [customWaterInput, setCustomWaterInput] = useState<string>(
    String(selectedDaySummary.waterLiters || 0)
  );
  const [showCustomWaterForm, setShowCustomWaterForm] = useState(false);
  const [isSavingWater, setIsSavingWater] = useState(false);
  const [noteDraft, setNoteDraft] = useState<string>(dailyLogsByDate[selectedDate]?.notes ?? '');
  const [showNoteEditor, setShowNoteEditor] = useState(false);
  const [isSavingMeta, setIsSavingMeta] = useState(false);

  // Food substitution & AI meal parser modal state
  const [isSubstitutionModalOpen, setIsSubstitutionModalOpen] = useState(false);
  const [substitutionTarget, setSubstitutionTarget] = useState<SubstitutionSourceItem | null>(null);
  const [isAiMealModalOpen, setIsAiMealModalOpen] = useState(false);

  const openSubstitutionForNew = () => {
    setSubstitutionTarget(null);
    setIsSubstitutionModalOpen(true);
  };

  const openSubstitutionForItem = (item: MealLogItem) => {
    setSubstitutionTarget({
      mealId: item.id,
      foodId: item.foodId,
      name: item.title,
      grams: item.grams && item.grams > 0 ? item.grams : 100,
      calories: item.calories || 0,
      protein: item.protein || 0,
      carbs: item.carbs || 0,
      fats: item.fats || 0,
      fiber: item.fiber || 0,
      moment: item.moment,
      dateTime: item.dateTime,
    });
    setIsSubstitutionModalOpen(true);
  };

  useEffect(() => {
    const existingNote = dailyLogsByDate[selectedDate]?.notes ?? '';
    setNoteDraft(existingNote);
    setCustomWaterInput(String(dailyLogsByDate[selectedDate]?.waterLiters ?? 0));
    setEditingMeal(null);
    setConfirmDeleteId(null);
    setComposerRecurrence(prev =>
      prev.type === 'once' ? { type: 'once', date: selectedDate } : prev
    );
    if (existingNote) {
      setShowNoteEditor(true);
    }
  }, [selectedDate, dailyLogsByDate]);

  useEffect(() => {
    if (!selectedFood && hybridFoods.length > 0) {
      setSelectedFood(hybridFoods[0]);
    }
  }, [hybridFoods, selectedFood]);

  const activeDayProfile: MealDayProfile =
    dailyLogsByDate[selectedDate]?.dayProfile ??
    nutritionDayTypeToDayProfile(dailyLogsByDate[selectedDate]?.dayType);
  const activeDayType: NutritionDayType = dayProfileToNutritionDayType(activeDayProfile);

  const adjustedMacroTargets = useMemo(
    () => computeAdjustedMacroTargets(biometrics, activeDayType),
    [biometrics, activeDayType]
  );

  const targets = useMemo(() => {
    const water =
      typeof athletePreferences.dailyWaterLiters === 'number' &&
      Number.isFinite(athletePreferences.dailyWaterLiters) &&
      athletePreferences.dailyWaterLiters > 0
        ? athletePreferences.dailyWaterLiters
        : 3.0;
    return {
      calories: adjustedMacroTargets.calories,
      protein: adjustedMacroTargets.protein,
      carbs: adjustedMacroTargets.carbs,
      fats: adjustedMacroTargets.fats,
      water,
    };
  }, [adjustedMacroTargets, athletePreferences.dailyWaterLiters]);

  // Resolve day meals (point entries + recurring rules, deduplicated, planned vs consumed)
  const resolvedDay = useMemo(() => {
    const pointEntries = mealLogs.filter(m => !m.recurrence || m.recurrence.type === 'once');
    const recurringRules = mealLogs.filter(m => m.recurrence && m.recurrence.type !== 'once');
    return resolveDayMeals({
      date: selectedDate,
      dayProfile: activeDayProfile,
      pointEntries,
      recurringRules,
    });
  }, [mealLogs, selectedDate, activeDayProfile]);

  const dayMeals = useMemo(() => resolvedDay.entries.map(r => r.entry), [resolvedDay]);
  const plannedItemsCount = useMemo(
    () => resolvedDay.entries.filter(r => r.effectiveStatus === 'planned').length,
    [resolvedDay]
  );

  const mealsByMoment = useMemo(() => {
    const grouped: Record<MealMoment, ResolvedMealEntry<MealLogItem>[]> = {
      desayuno: [],
      almuerzo: [],
      merienda: [],
      cena: [],
      snack: [],
    };
    for (const resolved of resolvedDay.entries) {
      const key = grouped[resolved.entry.moment] ? resolved.entry.moment : 'snack';
      grouped[key].push(resolved);
    }
    return grouped;
  }, [resolvedDay]);

  // Catalog search results & calculated macros
  const catalogResults = useMemo(() => {
    return searchFoods(foodQuery, {
      hybridCategory: foodCategory === 'all' ? undefined : foodCategory,
      limit: 25,
    });
  }, [foodQuery, foodCategory, hybridFoods]);

  const catalogPreviewMacros = useMemo(() => {
    const gramsNum = Number(catalogGrams);
    if (!selectedFood || !Number.isFinite(gramsNum) || gramsNum <= 0) {
      return { calories: 0, protein: 0, carbs: 0, fats: 0, fiber: 0 };
    }
    return roundNutrients(calculateNutrients(selectedFood, gramsNum), 1);
  }, [selectedFood, catalogGrams]);

  // Filtered recipes
  const filteredRecipes = useMemo(() => {
    const q = recipeQuery.trim().toLowerCase();
    if (!q) return recipes.slice(0, 12);
    return recipes.filter(r => r.name.toLowerCase().includes(q)).slice(0, 12);
  }, [recipes, recipeQuery]);

  // Frequent meals dynamically aggregated from user history
  const frequentMeals = useMemo(() => {
    const map = new Map<
      string,
      {
        count: number;
        sample: MealLogItem;
      }
    >();
    for (const item of mealLogs) {
      const normalizedTitle = item.title.replace(/\s*\(Copia\)\s*$/i, '').trim();
      if (!normalizedTitle) continue;
      const key = normalizedTitle.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(key, { count: 1, sample: { ...item, title: normalizedTitle } });
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }, [mealLogs]);

  const openComposerForMoment = (moment: MealMoment, tab: ComposerTab = 'catalog') => {
    setComposerMoment(moment);
    setComposerTab(tab);
    setIsComposerOpen(true);
  };

  const handleAddCatalogFood = async (e: React.FormEvent) => {
    e.preventDefault();
    const gramsNum = Number(catalogGrams);
    if (!selectedFood || !Number.isFinite(gramsNum) || gramsNum <= 0) {
      showToast('Ingresa una cantidad en gramos mayor a 0.', 'warning');
      return;
    }
    setIsSubmittingMeal(true);
    try {
      const momentInfo = MEAL_MOMENTS.find(m => m.id === composerMoment);
      const timeStr =
        selectedDate === getTodayLocalDateString()
          ? getCurrentTimeHHmm()
          : momentInfo?.defaultTime || '12:00';

      const normalizedRecurrence: MealRecurrence =
        composerRecurrence.type === 'once'
          ? { type: 'once', date: selectedDate }
          : composerRecurrence;
      const defaultStatus: MealEntryStatus =
        normalizedRecurrence.type === 'once' ? 'consumed' : 'planned';

      const created = await addMealLog({
        dateTime: `${selectedDate}T${timeStr}`,
        moment: composerMoment,
        title: selectedFood.name,
        description: `${gramsNum} g · ${selectedFood.name}`,
        portion: `${gramsNum} g`,
        calories: Math.round(catalogPreviewMacros.calories),
        protein: catalogPreviewMacros.protein,
        carbs: catalogPreviewMacros.carbs,
        fats: catalogPreviewMacros.fats,
        fiber: catalogPreviewMacros.fiber,
        source: 'Manual',
        verified: true,
        foodId: selectedFood.id,
        foodFdcId:
          selectedFood.source.fdcId && selectedFood.source.fdcId > 0
            ? selectedFood.source.fdcId
            : undefined,
        grams: gramsNum,
        recurrence: normalizedRecurrence,
        status: defaultStatus,
      });
      if (created) {
        setFoodQuery('');
      }
    } finally {
      setIsSubmittingMeal(false);
    }
  };

  const handleAddRecipeToDay = async (recipeId: string) => {
    const recipe = recipes.find(r => r.id === recipeId);
    if (!recipe) return;
    const servings = recipeServings[recipeId] ?? 1;
    const scale = servings / Math.max(1, recipe.servings || 1);
    setIsSubmittingMeal(true);
    try {
      const momentInfo = MEAL_MOMENTS.find(m => m.id === composerMoment);
      const timeStr =
        selectedDate === getTodayLocalDateString()
          ? getCurrentTimeHHmm()
          : momentInfo?.defaultTime || '12:00';
      const baseGrams = recipe.ingredients.reduce((acc, ing) => acc + (ing.grams || 0), 0);
      const totalGrams = Math.round(baseGrams * scale);
      const normalizedRecurrence: MealRecurrence =
        composerRecurrence.type === 'once'
          ? { type: 'once', date: selectedDate }
          : composerRecurrence;
      const defaultStatus: MealEntryStatus =
        normalizedRecurrence.type === 'once' ? 'consumed' : 'planned';

      await addMealLog({
        dateTime: `${selectedDate}T${timeStr}`,
        moment: composerMoment,
        title: recipe.name,
        description: `${servings} porción(es) de ${recipe.name}`,
        portion: totalGrams > 0 ? `${servings} porc. (${totalGrams} g)` : `${servings} porción`,
        calories: Math.round((recipe.totalNutrients.calories || 0) * scale),
        protein: Math.round((recipe.totalNutrients.protein || 0) * scale * 10) / 10,
        carbs: Math.round((recipe.totalNutrients.carbs || 0) * scale * 10) / 10,
        fats: Math.round((recipe.totalNutrients.fats || 0) * scale * 10) / 10,
        fiber: Math.round((recipe.totalNutrients.fiber || 0) * scale * 10) / 10,
        source: 'Receta',
        verified: true,
        grams: totalGrams > 0 ? totalGrams : undefined,
        recurrence: normalizedRecurrence,
        status: defaultStatus,
      });
    } finally {
      setIsSubmittingMeal(false);
    }
  };

  const handleAddCustomMeal = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = customName.trim();
    const kcal = Number(customKcal);
    const protein = Number(customProtein || 0);
    const carbs = Number(customCarbs || 0);
    const fats = Number(customFats || 0);
    const gramsVal = customGrams.trim() ? Number(customGrams) : undefined;

    if (!title) {
      showToast('Escribe el nombre del alimento o comida.', 'warning');
      return;
    }
    if (!Number.isFinite(kcal) || kcal < 0 || kcal > 10000) {
      showToast('Ingresa un valor válido de calorías (0 - 10,000).', 'warning');
      return;
    }
    if (
      !Number.isFinite(protein) ||
      protein < 0 ||
      !Number.isFinite(carbs) ||
      carbs < 0 ||
      !Number.isFinite(fats) ||
      fats < 0
    ) {
      showToast('Revisa los macronutrientes ingresados.', 'warning');
      return;
    }

    setIsSubmittingMeal(true);
    try {
      const momentInfo = MEAL_MOMENTS.find(m => m.id === composerMoment);
      const timeStr =
        selectedDate === getTodayLocalDateString()
          ? getCurrentTimeHHmm()
          : momentInfo?.defaultTime || '12:00';
      const cleanPortion =
        customPortion.trim() || (gramsVal && gramsVal > 0 ? `${gramsVal} g` : '1 porción');
      const normalizedRecurrence: MealRecurrence =
        composerRecurrence.type === 'once'
          ? { type: 'once', date: selectedDate }
          : composerRecurrence;
      const defaultStatus: MealEntryStatus =
        normalizedRecurrence.type === 'once' ? 'consumed' : 'planned';

      const created = await addMealLog({
        dateTime: `${selectedDate}T${timeStr}`,
        moment: composerMoment,
        title,
        description: `${cleanPortion} · Registro personalizado`,
        portion: cleanPortion,
        calories: Math.round(kcal),
        protein: Math.round(protein * 10) / 10,
        carbs: Math.round(carbs * 10) / 10,
        fats: Math.round(fats * 10) / 10,
        source: 'Manual',
        verified: true,
        grams: gramsVal && Number.isFinite(gramsVal) && gramsVal > 0 ? gramsVal : undefined,
        recurrence: normalizedRecurrence,
        status: defaultStatus,
      });
      if (created) {
        setCustomName('');
        setCustomPortion('1 porción');
        setCustomGrams('');
        setCustomKcal('');
        setCustomProtein('');
        setCustomCarbs('');
        setCustomFats('');
      }
    } finally {
      setIsSubmittingMeal(false);
    }
  };

  const handleQuickFrequentAdd = async (sample: MealLogItem) => {
    setIsSubmittingMeal(true);
    try {
      const timeStr = getCurrentTimeHHmm();
      await addMealLog({
        dateTime: `${selectedDate}T${timeStr}`,
        moment: composerMoment,
        title: sample.title,
        description: sample.description,
        portion: sample.portion,
        calories: sample.calories,
        protein: sample.protein,
        carbs: sample.carbs,
        fats: sample.fats,
        fiber: sample.fiber,
        source: sample.source,
        verified: sample.verified,
        foodId: sample.foodId,
        foodFdcId: sample.foodFdcId,
        grams: sample.grams,
      });
    } finally {
      setIsSubmittingMeal(false);
    }
  };

  const yesterdayDate = useMemo(() => shiftDate(selectedDate, -1), [selectedDate]);

  const yesterdayMealsSummary = useMemo(() => {
    const prevMeals = mealLogs.filter(m => getLocalDateString(m.dateTime) === yesterdayDate);
    const totalKcal = Math.round(prevMeals.reduce((acc, m) => acc + (m.calories || 0), 0));
    const totalProtein = Math.round(prevMeals.reduce((acc, m) => acc + (m.protein || 0), 0) * 10) / 10;
    const byMoment = MEAL_MOMENTS.map(m => {
      const list = prevMeals.filter(item => item.moment === m.id);
      return {
        ...m,
        items: list,
        kcal: Math.round(list.reduce((acc, item) => acc + (item.calories || 0), 0)),
        protein: Math.round(list.reduce((acc, item) => acc + (item.protein || 0), 0) * 10) / 10,
      };
    }).filter(group => group.items.length > 0);
    return {
      totalCount: prevMeals.length,
      totalKcal,
      totalProtein,
      byMoment,
    };
  }, [mealLogs, yesterdayDate]);

  const handleChangeDayProfile = async (nextProfile: MealDayProfile) => {
    if (nextProfile === activeDayProfile) return;
    const nextType = dayProfileToNutritionDayType(nextProfile);
    setIsSavingMeta(true);
    try {
      const ok = await updateDailyLogMeta(selectedDate, {
        dayProfile: nextProfile,
        dayType: nextType,
      });
      if (ok) {
        const metaLabel = NUTRITION_DAY_TYPE_META[nextType].label;
        showToast(`Perfil del día actualizado a ${metaLabel}`, 'info');
      }
    } finally {
      setIsSavingMeta(false);
    }
  };

  const handleToggleMealStatus = async (resolved: ResolvedMealEntry<MealLogItem>) => {
    const item = resolved.entry;
    const nextStatus: MealEntryStatus =
      resolved.effectiveStatus === 'consumed' ? 'planned' : 'consumed';
    setTogglingStatusId(item.id);
    try {
      if (resolved.isRecurringInstance) {
        const timePart =
          formatTimeOnly(item.dateTime) ||
          MEAL_MOMENTS.find(m => m.id === item.moment)?.defaultTime ||
          '12:00';
        await addMealLog({
          dateTime: `${selectedDate}T${timePart}`,
          moment: item.moment,
          title: item.title,
          description: item.description,
          portion: item.portion,
          calories: item.calories,
          protein: item.protein,
          carbs: item.carbs,
          fats: item.fats,
          fiber: item.fiber,
          source: item.source,
          verified: item.verified,
          foodId: item.foodId,
          foodFdcId: item.foodFdcId,
          grams: item.grams,
          recurrence: { type: 'once', date: selectedDate },
          status: nextStatus,
          sourceRuleId: item.id,
        });
      } else {
        await updateMealLog(item.id, {
          status: nextStatus,
        });
      }
    } finally {
      setTogglingStatusId(null);
    }
  };

  const handleCopyFromYesterday = async (momentFilter?: MealMoment) => {
    setIsCopyingPrevDay(true);
    try {
      const count = await copyMealsFromPreviousDay(selectedDate, momentFilter);
      if (count > 0) {
        setIsCopyYesterdayModalOpen(false);
      }
    } finally {
      setIsCopyingPrevDay(false);
    }
  };

  const startEditingMeal = (resolved: ResolvedMealEntry<MealLogItem>) => {
    const item = resolved.entry;
    setConfirmDeleteId(null);
    setEditingMeal({
      id: item.id,
      moment: item.moment,
      title: item.title,
      portion: item.portion || '',
      grams: item.grams !== undefined ? String(item.grams) : '',
      calories: String(item.calories),
      protein: String(item.protein),
      carbs: String(item.carbs),
      fats: String(item.fats),
      baseGrams: item.grams,
      baseCalories: item.calories,
      baseProtein: item.protein,
      baseCarbs: item.carbs,
      baseFats: item.fats,
      foodId: item.foodId,
      recurrence: resolved.effectiveRecurrence,
      status: resolved.effectiveStatus,
      isRecurringInstance: resolved.isRecurringInstance,
      originalDateTime: item.dateTime,
    });
  };

  const handleEditGramsChange = (nextGramsStr: string) => {
    setEditingMeal(prev => {
      if (!prev) return null;
      const g = Number(nextGramsStr);
      if (!Number.isFinite(g) || g <= 0) {
        return { ...prev, grams: nextGramsStr };
      }

      const catalogFood = prev.foodId ? getFoodById(prev.foodId) : undefined;
      if (catalogFood) {
        const calc = roundNutrients(calculateNutrients(catalogFood, g), 1);
        return {
          ...prev,
          grams: nextGramsStr,
          portion: `${g} g`,
          calories: String(Math.round(calc.calories)),
          protein: String(calc.protein),
          carbs: String(calc.carbs),
          fats: String(calc.fats),
        };
      }

      if (prev.baseGrams && prev.baseGrams > 0) {
        const ratio = g / prev.baseGrams;
        return {
          ...prev,
          grams: nextGramsStr,
          portion: `${g} g`,
          calories: String(Math.round(prev.baseCalories * ratio)),
          protein: String(Math.round(prev.baseProtein * ratio * 10) / 10),
          carbs: String(Math.round(prev.baseCarbs * ratio * 10) / 10),
          fats: String(Math.round(prev.baseFats * ratio * 10) / 10),
        };
      }

      return { ...prev, grams: nextGramsStr, portion: `${g} g` };
    });
  };

  const handleSaveEditMeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMeal) return;
    const title = editingMeal.title.trim();
    const calories = Number(editingMeal.calories);
    const protein = Number(editingMeal.protein);
    const carbs = Number(editingMeal.carbs);
    const fats = Number(editingMeal.fats);
    const grams = editingMeal.grams.trim() ? Number(editingMeal.grams) : undefined;

    if (!title || !Number.isFinite(calories) || calories < 0) {
      showToast('Completa un nombre y calorías válidas.', 'warning');
      return;
    }

    setIsSavingEdit(true);
    try {
      const ok = await updateMealLog(editingMeal.id, {
        moment: editingMeal.moment,
        title,
        portion: editingMeal.portion.trim() || (grams ? `${grams} g` : '1 porción'),
        grams: grams && Number.isFinite(grams) && grams > 0 ? grams : undefined,
        calories: Math.round(calories),
        protein: Math.round((Number.isFinite(protein) ? Math.max(0, protein) : 0) * 10) / 10,
        carbs: Math.round((Number.isFinite(carbs) ? Math.max(0, carbs) : 0) * 10) / 10,
        fats: Math.round((Number.isFinite(fats) ? Math.max(0, fats) : 0) * 10) / 10,
        recurrence: editingMeal.recurrence,
        status: editingMeal.status,
      });
      if (ok) {
        setEditingMeal(null);
      }
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleAdjustWater = async (deltaLiters: number) => {
    setIsSavingWater(true);
    try {
      await adjustWaterLiters(selectedDate, deltaLiters);
    } finally {
      setIsSavingWater(false);
    }
  };

  const handleCommitCustomWater = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(customWaterInput);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 20) {
      showToast('Ingresa un volumen válido entre 0 y 20 litros.', 'warning');
      return;
    }
    setIsSavingWater(true);
    try {
      const ok = await setDayWaterLiters(selectedDate, parsed);
      if (ok) {
        showToast(`Hidratación actualizada a ${parsed.toFixed(2)} L`);
        setShowCustomWaterForm(false);
      }
    } finally {
      setIsSavingWater(false);
    }
  };

  const handleToggleFasting = async () => {
    setIsSavingMeta(true);
    try {
      const nextFasting = !selectedDaySummary.fastingDeclared;
      const ok = await updateDailyLogMeta(selectedDate, { fastingDeclared: nextFasting });
      if (ok) {
        showToast(
          nextFasting
            ? 'Ayuno consciente declarado para este día'
            : 'Marca de ayuno removida'
        );
      }
    } finally {
      setIsSavingMeta(false);
    }
  };

  const handleSaveNotes = async () => {
    setIsSavingMeta(true);
    try {
      const ok = await updateDailyLogMeta(selectedDate, { notes: noteDraft.trim() });
      if (ok) {
        showToast('Nota diaria guardada');
      }
    } finally {
      setIsSavingMeta(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'fecha',
      'momento',
      'titulo',
      'porcion',
      'calorias',
      'proteina_g',
      'carbos_g',
      'grasas_g',
      'fuente',
    ];
    const rows = dayMeals.map(m =>
      [
        m.dateTime,
        m.moment,
        `"${(m.title || '').replace(/"/g, '""')}"`,
        `"${(m.portion || '').replace(/"/g, '""')}"`,
        m.calories,
        m.protein,
        m.carbs,
        m.fats,
        m.source,
      ].join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vigorcore_registro_${selectedDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`CSV exportado (${dayMeals.length} registros de ${selectedDate})`);
  };

  const consumedTotals = resolvedDay.totals.consumed;
  const plannedTotals = resolvedDay.totals.planned;
  const calPct = targets.calories > 0 ? Math.round((consumedTotals.calories / targets.calories) * 100) : 0;
  const calDiff = targets.calories - consumedTotals.calories;
  const protPct = targets.protein > 0 ? Math.round((consumedTotals.protein / targets.protein) * 100) : 0;
  const carbsPct = targets.carbs > 0 ? Math.round((consumedTotals.carbs / targets.carbs) * 100) : 0;
  const fatsPct = targets.fats > 0 ? Math.round((consumedTotals.fats / targets.fats) * 100) : 0;
  const waterPct = targets.water > 0 ? Math.round((selectedDaySummary.waterLiters / targets.water) * 100) : 0;
  const todayAnchor = isDemoMode ? '2024-10-24' : getTodayLocalDateString();

  return (
    <div className="px-4 sm:px-6 lg:px-8 py-4 sm:py-6 max-w-4xl lg:max-w-5xl mx-auto w-full space-y-5 pb-10">
      {/* Clean Day Header & Summary */}
      <section className="vc-card rounded-2xl p-4 sm:p-6 space-y-4">
        {/* Top Row: Title + Date Navigator */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-headline-lg text-2xl sm:text-3xl font-semibold tracking-tight text-on-surface">
              Registro Diario
            </h1>
            <p className="hidden sm:block text-xs text-on-surface-variant mt-0.5 capitalize">
              {selectedDateFormatted}
              {selectedDaySummary.fastingDeclared ? ' · Ayuno declarado' : ''}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex flex-1 sm:flex-initial items-center justify-between sm:justify-start bg-surface-container-low border border-outline-variant rounded-xl p-1">
              <button
                type="button"
                onClick={() => setSelectedDate(shiftDate(selectedDate, -1))}
                className="min-h-10 min-w-10 sm:min-h-8 sm:min-w-8 rounded-lg hover:bg-surface-container-lowest text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer flex items-center justify-center"
                title="Día anterior"
                aria-label="Día anterior"
              >
                <span className="material-symbols-outlined text-lg">chevron_left</span>
              </button>
              <input
                type="date"
                value={selectedDate}
                onChange={e => {
                  if (e.target.value) setSelectedDate(e.target.value);
                }}
                className="bg-transparent px-2 py-1 text-sm font-semibold text-on-surface focus:outline-none tabular-nums cursor-pointer"
                aria-label="Seleccionar fecha"
              />
              <button
                type="button"
                onClick={() => setSelectedDate(shiftDate(selectedDate, 1))}
                className="min-h-10 min-w-10 sm:min-h-8 sm:min-w-8 rounded-lg hover:bg-surface-container-lowest text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer flex items-center justify-center"
                title="Día siguiente"
                aria-label="Día siguiente"
              >
                <span className="material-symbols-outlined text-lg">chevron_right</span>
              </button>
              {selectedDate !== todayAnchor && (
                <button
                  type="button"
                  onClick={() => setSelectedDate(todayAnchor)}
                  className="ml-1 px-2.5 py-1 rounded-lg bg-primary/10 text-primary text-xs font-semibold hover:bg-primary/20 transition-colors cursor-pointer"
                >
                  Hoy
                </button>
              )}
            </div>

            <MobileActionMenu
              className="md:hidden"
              ariaLabel="Más opciones"
              items={[
                {
                  id: 'adjust-targets',
                  label: 'Ajustar metas nutricionales',
                  icon: 'tune',
                  onClick: () => navigate('guia-y-ajustes'),
                },
                {
                  id: 'frequent-meals',
                  label: showFrequentPanel ? 'Ocultar frecuentes' : 'Comidas frecuentes',
                  icon: 'bolt',
                  onClick: () => setShowFrequentPanel(prev => !prev),
                },
                {
                  id: 'substitution',
                  label: 'Sustituir / Equivalencias',
                  icon: 'swap_horiz',
                  onClick: openSubstitutionForNew,
                },
                {
                  id: 'fasting',
                  label: selectedDaySummary.fastingDeclared
                    ? 'Quitar ayuno (0 kcal)'
                    : 'Declarar ayuno (0 kcal)',
                  icon: selectedDaySummary.fastingDeclared ? 'check_circle' : 'schedule',
                  disabled: isSavingMeta,
                  onClick: handleToggleFasting,
                },
                {
                  id: 'export-csv',
                  label: 'Exportar CSV',
                  icon: 'download',
                  onClick: handleExportCsv,
                },
              ]}
            />

            <button
              type="button"
              onClick={() => navigate('guia-y-ajustes')}
              title="Ajustar metas"
              className="hidden md:inline-flex min-h-10 px-3 py-1.5 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant text-xs font-medium text-on-surface items-center gap-1.5 transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-base text-primary">tune</span>
              <span>Metas</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              title="Exportar CSV"
              className="hidden md:inline-flex min-h-10 px-3 py-1.5 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant text-xs font-medium text-on-surface items-center gap-1.5 transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-base text-on-surface-variant">download</span>
              <span>CSV</span>
            </button>
          </div>
        </div>

        {/* Compact Day Profile Selector (Base | Fuerza | Fondo) */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-outline-variant/60">
          <div className="flex flex-nowrap items-center rounded-xl border border-outline-variant/80 bg-surface-container-low divide-x divide-outline-variant/70 overflow-hidden max-w-full">
            {(['Base', 'Fuerza', 'Fondo'] as MealDayProfile[]).map(profile => {
              const isSelected = activeDayProfile === profile;
              const profileTarget = computeAdjustedMacroTargets(
                biometrics,
                dayProfileToNutritionDayType(profile)
              );
              return (
                <button
                  key={profile}
                  type="button"
                  disabled={isSavingMeta}
                  onClick={() => handleChangeDayProfile(profile)}
                  className={`shrink-0 min-h-10 sm:min-h-8 px-3 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                    isSelected
                      ? 'bg-primary text-on-primary'
                      : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'
                  }`}
                >
                  <span>{profile}</span>
                  <span
                    className={`hidden sm:inline text-[11px] font-normal tabular-nums ${
                      isSelected ? 'text-on-primary/85' : 'text-on-surface-variant/80'
                    }`}
                  >
                    {profileTarget.calories.toLocaleString('es-ES')}
                  </span>
                </button>
              );
            })}
          </div>

          <span className="text-xs font-medium tabular-nums text-on-surface-variant">
            {activeDayProfile !== 'Base' ? (
              <span className="text-primary">
                {activeDayProfile === 'Fuerza' ? 'Entreno pesado' : 'Día de fondo'} ·{' '}
                {adjustedMacroTargets.carbsDeltaG >= 0
                  ? `+${adjustedMacroTargets.carbsDeltaG}`
                  : adjustedMacroTargets.carbsDeltaG}
                g C (
                {adjustedMacroTargets.caloriesDelta >= 0
                  ? `+${adjustedMacroTargets.caloriesDelta}`
                  : adjustedMacroTargets.caloriesDelta}{' '}
                kcal)
              </span>
            ) : (
              <span>Meta: {targets.calories.toLocaleString('es-ES')} kcal</span>
            )}
          </span>
        </div>

        {/* Minimalist Calorie Bar (Real / Comido + discrete Planificado) + 3 Macros */}
        <div className="space-y-3.5 pt-2 border-t border-outline-variant/60">
          {/* Calories */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
              <div className="flex flex-wrap items-baseline gap-1.5">
                <span className="text-2xl sm:text-3xl font-bold tracking-tight text-on-surface">
                  {consumedTotals.calories.toLocaleString('es-ES')}
                </span>
                <span className="text-xs sm:text-sm text-on-surface-variant">
                  / {targets.calories.toLocaleString('es-ES')} kcal
                </span>
                {plannedItemsCount > 0 && (
                  <span className="ml-1 text-xs font-medium text-on-surface-variant/90 border-l border-outline-variant pl-2">
                    Plan: {plannedTotals.calories.toLocaleString('es-ES')} kcal
                  </span>
                )}
              </div>
              <span className="text-xs font-medium text-on-surface-variant">
                {calDiff >= 0
                  ? `${calDiff.toLocaleString('es-ES')} restantes`
                  : `+${Math.abs(calDiff).toLocaleString('es-ES')} sobre meta`}
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-surface-container-low overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  calPct > 110 ? 'bg-error' : 'bg-primary'
                }`}
                style={{ width: `${Math.min(100, calPct)}%` }}
              />
            </div>
          </div>

          {/* 3 Macros cleanly aligned */}
          <div className="grid grid-cols-3 gap-3 sm:gap-5 pt-1 tabular-nums">
            <div className="space-y-1">
              <div className="flex items-baseline justify-between gap-1 text-xs">
                <span className="font-medium text-on-surface-variant">Proteína</span>
                <span className="font-semibold text-on-surface">
                  {consumedTotals.protein}
                  <span className="text-on-surface-variant font-normal">/{targets.protein}g</span>
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-surface-container-low overflow-hidden">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-300"
                  style={{ width: `${Math.min(100, protPct)}%` }}
                />
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-baseline justify-between gap-1 text-xs">
                <span className="font-medium text-on-surface-variant">Carbos</span>
                <span className="font-semibold text-on-surface">
                  {consumedTotals.carbs}
                  <span className="text-on-surface-variant font-normal">/{targets.carbs}g</span>
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-surface-container-low overflow-hidden">
                <div
                  className="h-full rounded-full bg-tertiary transition-all duration-300"
                  style={{ width: `${Math.min(100, carbsPct)}%` }}
                />
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-baseline justify-between gap-1 text-xs">
                <span className="font-medium text-on-surface-variant">Grasas</span>
                <span className="font-semibold text-on-surface">
                  {consumedTotals.fats}
                  <span className="text-on-surface-variant font-normal">/{targets.fats}g</span>
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-surface-container-low overflow-hidden">
                <div
                  className="h-full rounded-full bg-secondary transition-all duration-300"
                  style={{ width: `${Math.min(100, fatsPct)}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Two Clear Primary Actions + Compact Utilities */}
        <div className="space-y-2.5 pt-2 border-t border-outline-variant/60">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={isOffline}
              onClick={() => {
                if (!isOffline) setIsAiMealModalOpen(true);
              }}
              title={isOffline ? 'Requiere conexión a internet' : 'Registrar comida con IA'}
              className="min-h-11 px-4 py-2 rounded-xl border border-primary/40 bg-primary/10 hover:bg-primary/15 text-primary text-sm font-semibold flex flex-col items-center justify-center leading-tight transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span className="inline-flex items-center gap-1.5">
                <span className="material-symbols-outlined text-lg">auto_awesome</span>
                <span>Registrar con IA</span>
              </span>
              {isOffline && (
                <span className="text-[10px] font-medium text-on-surface-variant">
                  Requiere conexión
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setIsComposerOpen(prev => !prev)}
              className="min-h-11 px-4 py-2 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-lg">
                {isComposerOpen ? 'close' : 'add'}
              </span>
              <span>{isComposerOpen ? 'Cerrar' : '+ Añadir'}</span>
            </button>
          </div>

          {/* Compact & Ordered Secondary Row: Copiar de ayer + Hidratación */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsCopyYesterdayModalOpen(true)}
                disabled={isCopyingPrevDay}
                className="min-h-9 px-3 py-1 rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface font-medium border border-outline-variant/70 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-base text-primary">content_copy</span>
                <span>Copiar ayer</span>
              </button>

              <button
                type="button"
                onClick={() => setShowFrequentPanel(prev => !prev)}
                className={`hidden md:inline-flex min-h-9 px-3 py-1 rounded-lg font-medium border items-center gap-1.5 transition-colors cursor-pointer ${
                  showFrequentPanel
                    ? 'bg-primary/10 border-primary/40 text-primary font-semibold'
                    : 'bg-surface-container-low hover:bg-surface-container border-outline-variant/70 text-on-surface'
                }`}
              >
                <span className="material-symbols-outlined text-base">bolt</span>
                <span>Frecuentes</span>
              </button>

              <button
                type="button"
                onClick={openSubstitutionForNew}
                className="hidden md:inline-flex min-h-9 px-3 py-1 rounded-lg bg-surface-container-low hover:bg-surface-container border border-outline-variant/70 text-on-surface font-medium items-center gap-1.5 transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-base text-primary">swap_horiz</span>
                <span>Sustituir</span>
              </button>

              <button
                type="button"
                disabled={isSavingMeta}
                onClick={handleToggleFasting}
                className={`hidden md:inline-flex min-h-9 px-3 py-1 rounded-lg font-medium border items-center gap-1.5 transition-colors cursor-pointer ${
                  selectedDaySummary.fastingDeclared
                    ? 'bg-primary text-on-primary border-primary'
                    : 'bg-surface-container-low hover:bg-surface-container border-outline-variant/70 text-on-surface'
                }`}
              >
                <span className="material-symbols-outlined text-base">schedule</span>
                <span>{selectedDaySummary.fastingDeclared ? 'Ayuno activo' : 'Ayuno'}</span>
              </button>
            </div>

            {/* Compact Hydration Strip */}
            <div className="flex items-center justify-between sm:justify-end gap-2 bg-surface-container-low border border-outline-variant/70 rounded-xl px-3 py-1.5">
              <div className="flex items-center gap-1.5 tabular-nums">
                <span className="material-symbols-outlined text-base text-tertiary">water_drop</span>
                <span className="font-semibold text-on-surface">
                  {selectedDaySummary.waterLiters.toFixed(2)}
                </span>
                <span className="text-on-surface-variant">/ {targets.water.toFixed(1)}L</span>
                <span className="hidden sm:inline text-on-surface-variant">({waterPct}%)</span>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={isSavingWater || selectedDaySummary.waterLiters <= 0}
                  onClick={() => handleAdjustWater(-0.25)}
                  aria-label="Restar 250 ml de agua"
                  className="min-h-8 px-2 rounded-lg bg-surface-container-lowest hover:bg-surface-container text-on-surface font-semibold border border-outline-variant/70 cursor-pointer disabled:opacity-40"
                >
                  -0.25
                </button>
                <button
                  type="button"
                  disabled={isSavingWater}
                  onClick={() => handleAdjustWater(0.25)}
                  aria-label="Sumar 250 ml de agua"
                  className="min-h-8 px-2 rounded-lg bg-tertiary/15 hover:bg-tertiary/25 text-on-surface font-semibold cursor-pointer disabled:opacity-40"
                >
                  +0.25
                </button>
                <button
                  type="button"
                  disabled={isSavingWater}
                  onClick={() => handleAdjustWater(0.5)}
                  aria-label="Sumar 500 ml de agua"
                  className="min-h-8 px-2 rounded-lg bg-tertiary/20 hover:bg-tertiary/30 text-on-surface font-semibold cursor-pointer disabled:opacity-40"
                >
                  +0.5L
                </button>
                <button
                  type="button"
                  onClick={() => setShowCustomWaterForm(prev => !prev)}
                  title="Fijar litros exactos"
                  aria-label="Fijar litros exactos"
                  className="min-h-8 px-1.5 rounded-lg text-on-surface-variant hover:text-on-surface cursor-pointer flex items-center"
                >
                  <span className="material-symbols-outlined text-base">edit</span>
                </button>
              </div>
            </div>
          </div>

          {showCustomWaterForm && (
            <form
              onSubmit={handleCommitCustomWater}
              className="flex items-center justify-end gap-2 pt-1"
            >
              <input
                type="number"
                inputMode="decimal"
                min={0}
                max={20}
                step="0.05"
                value={customWaterInput}
                onChange={e => setCustomWaterInput(e.target.value)}
                className="w-24 min-h-10 px-3 py-1.5 rounded-xl bg-surface border border-outline-variant text-sm text-on-surface tabular-nums focus:outline-none focus:border-primary"
                aria-label="Litros exactos de agua"
              />
              <button
                type="submit"
                disabled={isSavingWater}
                className="min-h-10 px-3.5 py-1.5 rounded-xl bg-primary text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Fijar L
              </button>
            </form>
          )}
        </div>
      </section>

      {/* Protocol notice if biometrics not explicitly saved yet */}
      {!hasBiometricsConfigured && (
        <div className="vc-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm text-on-surface">
            <span className="material-symbols-outlined text-primary">info</span>
            <span>
              Mostrando metas base de referencia. Configura tu peso y macros en{' '}
              <strong>Protocolo Nutricional</strong>.
            </span>
          </div>
          <button
            type="button"
            onClick={() => navigate('guia-y-ajustes')}
            className="min-h-10 self-start sm:self-auto px-3.5 py-1.5 rounded-xl bg-primary text-on-primary text-xs font-semibold hover:bg-primary-container transition-colors cursor-pointer shrink-0"
          >
            Configurar
          </button>
        </div>
      )}

      {/* Frequent Meals 1-Tap Panel */}
      {showFrequentPanel && (
        <section className="vc-card rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-on-surface flex items-center gap-1.5">
              <span className="material-symbols-outlined text-primary text-lg">bolt</span>
              <span>Comidas frecuentes</span>
            </h2>
            <div className="flex flex-nowrap items-center gap-1 overflow-x-auto no-scrollbar">
              {MEAL_MOMENTS.map(m => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setComposerMoment(m.id)}
                  className={`shrink-0 min-h-9 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    composerMoment === m.id
                      ? 'bg-primary text-on-primary font-semibold'
                      : 'bg-surface-container-low text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {frequentMeals.length === 0 ? (
            <p className="text-sm text-on-surface-variant py-1">
              Aún no tienes comidas frecuentes en tu historial.
            </p>
          ) : (
            <div className="divide-y divide-outline-variant/60">
              {frequentMeals.map(({ count, sample }) => (
                <button
                  key={sample.id}
                  type="button"
                  disabled={isSubmittingMeal}
                  onClick={() => handleQuickFrequentAdd(sample)}
                  className="w-full py-2.5 text-left flex items-center justify-between gap-2 hover:bg-surface-container-low/50 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-on-surface truncate">
                      {sample.title}
                    </p>
                    <p className="text-xs text-on-surface-variant tabular-nums">
                      {sample.portion} · {sample.calories} kcal · {sample.protein}g P · {count}x
                    </p>
                  </div>
                  <span className="material-symbols-outlined text-primary shrink-0">add</span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Inline 3-Tab Food / Recipe / Custom Composer */}
      {isComposerOpen && (
        <section className="vc-card rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pb-3 border-b border-outline-variant/70">
            <div className="flex flex-nowrap items-center gap-1 bg-surface-container-low p-1 rounded-xl border border-outline-variant/70 w-full md:w-auto overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setComposerTab('catalog')}
                className={`shrink-0 min-h-9 px-3 py-1 rounded-lg text-xs transition-colors cursor-pointer whitespace-nowrap ${
                  composerTab === 'catalog'
                    ? 'bg-surface-container-lowest text-primary font-semibold'
                    : 'text-on-surface-variant hover:text-on-surface font-medium'
                }`}
              >
                Catálogo ({hybridFoods.length})
              </button>
              <button
                type="button"
                onClick={() => setComposerTab('recipes')}
                className={`shrink-0 min-h-9 px-3 py-1 rounded-lg text-xs transition-colors cursor-pointer whitespace-nowrap ${
                  composerTab === 'recipes'
                    ? 'bg-surface-container-lowest text-primary font-semibold'
                    : 'text-on-surface-variant hover:text-on-surface font-medium'
                }`}
              >
                Recetas ({recipes.length})
              </button>
              <button
                type="button"
                onClick={() => setComposerTab('custom')}
                className={`shrink-0 min-h-9 px-3 py-1 rounded-lg text-xs transition-colors cursor-pointer whitespace-nowrap ${
                  composerTab === 'custom'
                    ? 'bg-surface-container-lowest text-primary font-semibold'
                    : 'text-on-surface-variant hover:text-on-surface font-medium'
                }`}
              >
                Personalizado
              </button>
            </div>

            <div className="flex flex-nowrap items-center gap-1 overflow-x-auto no-scrollbar">
              {MEAL_MOMENTS.map(m => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setComposerMoment(m.id)}
                  className={`shrink-0 min-h-9 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    composerMoment === m.id
                      ? 'bg-primary text-on-primary font-semibold'
                      : 'bg-surface-container-low text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <MealRecurrenceSelector
            value={composerRecurrence}
            anchorDate={selectedDate}
            defaultDayProfile={activeDayProfile}
            onChange={setComposerRecurrence}
            compact
          />

          {/* Tab 1: Catálogo Híbrido */}
          {composerTab === 'catalog' && (
            <form onSubmit={handleAddCatalogFood} className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 flex flex-col gap-2.5">
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-lg">
                      search
                    </span>
                    <input
                      type="text"
                      value={foodQuery}
                      onChange={e => setFoodQuery(e.target.value)}
                      placeholder="Buscar alimento (pollo, arroz, huevo, avena...)"
                      className="w-full min-h-11 pl-9 pr-3 py-2 rounded-xl bg-surface border border-outline-variant text-sm text-on-surface focus:outline-none focus:border-primary"
                    />
                  </div>
                  <select
                    value={foodCategory}
                    onChange={e => setFoodCategory(e.target.value as HybridFoodCategory | 'all')}
                    className="min-h-11 px-3 py-2 rounded-xl bg-surface border border-outline-variant text-sm text-on-surface focus:outline-none focus:border-primary"
                  >
                    {CATEGORY_OPTIONS.map(cat => (
                      <option key={cat.id} value={cat.id}>
                        {cat.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setIsQuickCreateOpen(true)}
                    className="min-h-11 px-3 py-2 rounded-xl border border-primary/40 bg-primary/10 hover:bg-primary/15 text-primary text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <span className="material-symbols-outlined text-base">add</span>
                    <span>Crear alimento</span>
                  </button>
                </div>

                <div className="max-h-56 overflow-y-auto divide-y divide-outline-variant/60 border border-outline-variant/70 rounded-xl bg-surface">
                  {catalogResults.length === 0 ? (
                    <div className="p-4 text-center text-xs text-on-surface-variant flex flex-col items-center gap-2">
                      <span>No se encontraron alimentos para &quot;{foodQuery}&quot;.</span>
                      <button
                        type="button"
                        onClick={() => setIsQuickCreateOpen(true)}
                        className="min-h-10 px-3 py-1.5 rounded-lg bg-primary/10 text-primary font-semibold hover:bg-primary/20 transition-colors cursor-pointer"
                      >
                        + Crear ingrediente personal
                      </button>
                    </div>
                  ) : (
                    catalogResults.map(food => {
                      const active = selectedFood?.id === food.id;
                      const isPersonal = food.origin === 'personal';
                      return (
                        <div
                          key={food.id}
                          className={`flex items-stretch transition-colors ${
                            active ? 'bg-primary/10' : 'hover:bg-surface-container-low/60'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedFood(food);
                              if (food.commonPortions && food.commonPortions.length > 0) {
                                setCatalogGrams(String(food.commonPortions[0].grams));
                              }
                            }}
                            className="flex-1 min-w-0 px-3 py-2.5 text-left cursor-pointer"
                          >
                            <div className="text-sm font-semibold text-on-surface truncate">
                              {food.name}
                            </div>
                            <div className="text-[11px] text-on-surface-variant truncate tabular-nums">
                              {isPersonal ? 'Personal' : food.sourceLabel || 'Base'} ·{' '}
                              {getHybridCategoryForFood(food)} · {food.caloriesPer100g} kcal · P{' '}
                              {food.proteinPer100g}g / 100g
                            </div>
                          </button>
                          {isPersonal && (
                            <button
                              type="button"
                              onClick={async e => {
                                e.stopPropagation();
                                await deletePersonalFood(food.id);
                                if (selectedFood?.id === food.id) {
                                  setSelectedFood(hybridFoods.find(f => f.id !== food.id) ?? null);
                                }
                              }}
                              title="Eliminar ingrediente personal"
                              aria-label={`Eliminar ${food.name}`}
                              className="px-2.5 flex items-center justify-center text-on-surface-variant hover:text-error transition-colors cursor-pointer shrink-0"
                            >
                              <span className="material-symbols-outlined text-base">delete</span>
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="lg:col-span-5 bg-surface-container-low rounded-xl p-4 border border-outline-variant/70 flex flex-col justify-between gap-3">
                <div>
                  <span className="text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                    Seleccionado
                  </span>
                  <h3 className="text-base font-semibold text-on-surface mt-0.5">
                    {selectedFood?.name || 'Selecciona un alimento'}
                  </h3>

                  <div className="mt-3 flex items-center gap-2">
                    <label className="text-xs font-medium text-on-surface-variant shrink-0">
                      Cantidad (g):
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={1}
                      max={5000}
                      step="1"
                      value={catalogGrams}
                      onChange={e => setCatalogGrams(e.target.value)}
                      className="w-28 min-h-10 px-3 py-1.5 rounded-xl bg-surface-container-lowest border border-outline-variant font-semibold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                      required
                    />
                  </div>

                  {selectedFood?.commonPortions && selectedFood.commonPortions.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {selectedFood.commonPortions.map(p => (
                        <button
                          key={p.name}
                          type="button"
                          onClick={() => setCatalogGrams(String(p.grams))}
                          className="px-2 py-1 rounded-lg bg-surface-container-lowest border border-outline-variant/70 text-xs text-on-surface-variant hover:text-primary cursor-pointer"
                        >
                          {p.name} ({p.grams}g)
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-4 gap-2 text-center py-2 border-y border-outline-variant/60 tabular-nums">
                  <div>
                    <span className="block text-[11px] text-on-surface-variant">Kcal</span>
                    <span className="font-bold text-sm text-on-surface">
                      {Math.round(catalogPreviewMacros.calories)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-on-surface-variant">Prot</span>
                    <span className="font-bold text-sm text-primary">
                      {catalogPreviewMacros.protein}g
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-on-surface-variant">Carbs</span>
                    <span className="font-bold text-sm text-on-surface">
                      {catalogPreviewMacros.carbs}g
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-on-surface-variant">Grasa</span>
                    <span className="font-bold text-sm text-on-surface">
                      {catalogPreviewMacros.fats}g
                    </span>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmittingMeal}
                  className="w-full min-h-11 py-2.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isSubmittingMeal
                    ? 'Guardando...'
                    : `Agregar a ${MEAL_MOMENTS.find(m => m.id === composerMoment)?.label}`}
                </button>
              </div>
            </form>
          )}

          {/* Tab 2: Mis Recetas */}
          {composerTab === 'recipes' && (
            <div className="space-y-3">
              <input
                type="text"
                value={recipeQuery}
                onChange={e => setRecipeQuery(e.target.value)}
                placeholder="Filtrar tus recetas..."
                className="w-full sm:max-w-md min-h-11 px-3 py-2 rounded-xl bg-surface border border-outline-variant text-sm text-on-surface focus:outline-none focus:border-primary"
              />
              {filteredRecipes.length === 0 ? (
                <p className="text-sm text-on-surface-variant py-2">
                  No hay recetas coincidentes. Puedes crear recetas en Menú Semanal.
                </p>
              ) : (
                <div className="divide-y divide-outline-variant/70">
                  {filteredRecipes.map(recipe => {
                    const mult = recipeServings[recipe.id] ?? 1;
                    const scale = mult / Math.max(1, recipe.servings || 1);
                    return (
                      <div
                        key={recipe.id}
                        className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold text-on-surface">{recipe.name}</h4>
                          <p className="text-xs text-on-surface-variant tabular-nums">
                            {Math.round((recipe.totalNutrients.calories || 0) * scale)} kcal ·{' '}
                            {Math.round((recipe.totalNutrients.protein || 0) * scale * 10) / 10}g P ·{' '}
                            {Math.round((recipe.totalNutrients.carbs || 0) * scale * 10) / 10}g C ·{' '}
                            {Math.round((recipe.totalNutrients.fats || 0) * scale * 10) / 10}g G
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="flex items-center gap-1">
                            {[0.5, 1, 1.5, 2].map(val => (
                              <button
                                key={val}
                                type="button"
                                onClick={() =>
                                  setRecipeServings(prev => ({ ...prev, [recipe.id]: val }))
                                }
                                className={`min-h-8 px-2 py-0.5 rounded-lg text-xs font-medium cursor-pointer ${
                                  mult === val
                                    ? 'bg-primary text-on-primary font-semibold'
                                    : 'bg-surface-container-low text-on-surface-variant border border-outline-variant/60'
                                }`}
                              >
                                {val}x
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            disabled={isSubmittingMeal}
                            onClick={() => handleAddRecipeToDay(recipe.id)}
                            className="min-h-9 px-3 py-1 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            Registrar
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Alimento personalizado */}
          {composerTab === 'custom' && (
            <form
              onSubmit={handleAddCustomMeal}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3"
            >
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-on-surface-variant mb-1">
                  Nombre *
                </label>
                <input
                  type="text"
                  value={customName}
                  onChange={e => setCustomName(e.target.value)}
                  placeholder="Ej. Bowl proteico casero"
                  className="w-full min-h-11 px-3 py-2 rounded-xl bg-surface border border-outline-variant text-sm text-on-surface focus:outline-none focus:border-primary"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-on-surface-variant mb-1">
                  Porción
                </label>
                <input
                  type="text"
                  value={customPortion}
                  onChange={e => setCustomPortion(e.target.value)}
                  placeholder="1 plato / 250 g"
                  className="w-full min-h-11 px-3 py-2 rounded-xl bg-surface border border-outline-variant text-sm text-on-surface focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-on-surface-variant mb-1">
                  Gramos
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={10000}
                  value={customGrams}
                  onChange={e => setCustomGrams(e.target.value)}
                  placeholder="250"
                  className="w-full min-h-11 px-3 py-2 rounded-xl bg-surface border border-outline-variant text-sm text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-on-surface-variant mb-1">
                  Calorías (kcal) *
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={10000}
                  value={customKcal}
                  onChange={e => setCustomKcal(e.target.value)}
                  placeholder="450"
                  className="w-full min-h-11 px-3 py-2 rounded-xl bg-surface border border-outline-variant text-sm text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-on-surface-variant mb-1">
                  Proteína (g)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={1000}
                  step="0.1"
                  value={customProtein}
                  onChange={e => setCustomProtein(e.target.value)}
                  placeholder="35"
                  className="w-full min-h-11 px-3 py-2 rounded-xl bg-surface border border-outline-variant text-sm text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-on-surface-variant mb-1">
                  Carbos (g)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={1500}
                  step="0.1"
                  value={customCarbs}
                  onChange={e => setCustomCarbs(e.target.value)}
                  placeholder="40"
                  className="w-full min-h-11 px-3 py-2 rounded-xl bg-surface border border-outline-variant text-sm text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-on-surface-variant mb-1">
                  Grasas (g)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={1000}
                  step="0.1"
                  value={customFats}
                  onChange={e => setCustomFats(e.target.value)}
                  placeholder="14"
                  className="w-full min-h-11 px-3 py-2 rounded-xl bg-surface border border-outline-variant text-sm text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-4 flex items-end">
                <button
                  type="submit"
                  disabled={isSubmittingMeal}
                  className="w-full sm:w-auto min-h-11 px-5 py-2.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isSubmittingMeal
                    ? 'Guardando...'
                    : `Guardar en ${MEAL_MOMENTS.find(m => m.id === composerMoment)?.label}`}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* Clean Meal Sections separated by 1px hairline dividers */}
      <section className="vc-card rounded-2xl divide-y divide-outline-variant/80">
        {MEAL_MOMENTS.map(moment => {
          const resolvedItems = mealsByMoment[moment.id];
          const consumedInMoment = resolvedItems.filter(r => r.effectiveStatus === 'consumed');
          const hasPlannedInMoment = consumedInMoment.length < resolvedItems.length;
          const sectionKcal = Math.round(
            consumedInMoment.reduce((acc, r) => acc + (r.entry.calories || 0), 0)
          );
          const sectionPlannedKcal = Math.round(
            resolvedItems.reduce((acc, r) => acc + (r.entry.calories || 0), 0)
          );
          const sectionP =
            Math.round(consumedInMoment.reduce((acc, r) => acc + (r.entry.protein || 0), 0) * 10) / 10;
          const sectionC =
            Math.round(consumedInMoment.reduce((acc, r) => acc + (r.entry.carbs || 0), 0) * 10) / 10;
          const sectionF =
            Math.round(consumedInMoment.reduce((acc, r) => acc + (r.entry.fats || 0), 0) * 10) / 10;

          return (
            <div key={moment.id} className="p-4 sm:p-5 space-y-2.5">
              {/* Moment Header */}
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-on-surface">{moment.label}</h2>
                    {resolvedItems.length > 0 && (
                      <span className="text-xs font-medium text-on-surface-variant tabular-nums">
                        {sectionKcal} kcal
                        {hasPlannedInMoment ? ` · Plan: ${sectionPlannedKcal}` : ''}
                      </span>
                    )}
                  </div>
                  {consumedInMoment.length > 0 && (
                    <p className="text-[11px] text-on-surface-variant tabular-nums">
                      P {sectionP}g · C {sectionC}g · G {sectionF}g
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => openComposerForMoment(moment.id)}
                  className="min-h-10 sm:min-h-8 px-2.5 py-1 rounded-lg text-xs font-semibold text-primary hover:bg-primary/10 inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                >
                  <span className="material-symbols-outlined text-base">add</span>
                  <span>Añadir</span>
                </button>
              </div>

              {/* Foods / Recipes rows */}
              {resolvedItems.length === 0 ? (
                <p className="text-xs text-on-surface-variant/80 py-1">
                  Sin alimentos registrados.
                </p>
              ) : (
                <div className="divide-y divide-outline-variant/50">
                  {resolvedItems.map(resolved => {
                    const item = resolved.entry;
                    const isPlanned = resolved.effectiveStatus === 'planned';
                    const isEditingThis = editingMeal?.id === item.id;
                    const isConfirmingDelete = confirmDeleteId === item.id;

                    if (isEditingThis && editingMeal) {
                      return (
                        <form
                          key={item.id}
                          onSubmit={handleSaveEditMeal}
                          className="py-3 space-y-3 bg-surface-container-low/60 px-3 rounded-xl my-1"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                            <div className="sm:col-span-2">
                              <label className="block text-[11px] font-medium text-on-surface-variant mb-0.5">
                                Nombre
                              </label>
                              <input
                                type="text"
                                value={editingMeal.title}
                                onChange={e =>
                                  setEditingMeal(prev =>
                                    prev ? { ...prev, title: e.target.value } : null
                                  )
                                }
                                className="w-full min-h-10 px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-sm text-on-surface"
                                required
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-on-surface-variant mb-0.5">
                                Momento
                              </label>
                              <select
                                value={editingMeal.moment}
                                onChange={e =>
                                  setEditingMeal(prev =>
                                    prev ? { ...prev, moment: e.target.value as MealMoment } : null
                                  )
                                }
                                className="w-full min-h-10 px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-sm text-on-surface"
                              >
                                {MEAL_MOMENTS.map(m => (
                                  <option key={m.id} value={m.id}>
                                    {m.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-on-surface-variant mb-0.5">
                                Gramos (escala)
                              </label>
                              <input
                                type="number"
                                inputMode="decimal"
                                min={1}
                                max={10000}
                                value={editingMeal.grams}
                                onChange={e => handleEditGramsChange(e.target.value)}
                                placeholder="g"
                                className="w-full min-h-10 px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-sm text-on-surface tabular-nums"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                            <div>
                              <label className="block text-[11px] font-medium text-on-surface-variant mb-0.5">
                                Porción
                              </label>
                              <input
                                type="text"
                                value={editingMeal.portion}
                                onChange={e =>
                                  setEditingMeal(prev =>
                                    prev ? { ...prev, portion: e.target.value } : null
                                  )
                                }
                                className="w-full min-h-10 px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-sm text-on-surface"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-on-surface-variant mb-0.5">
                                Kcal
                              </label>
                              <input
                                type="number"
                                inputMode="numeric"
                                min={0}
                                max={10000}
                                value={editingMeal.calories}
                                onChange={e =>
                                  setEditingMeal(prev =>
                                    prev ? { ...prev, calories: e.target.value } : null
                                  )
                                }
                                className="w-full min-h-10 px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-sm text-on-surface tabular-nums"
                                required
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-on-surface-variant mb-0.5">
                                Proteína (g)
                              </label>
                              <input
                                type="number"
                                inputMode="decimal"
                                min={0}
                                max={1000}
                                step="0.1"
                                value={editingMeal.protein}
                                onChange={e =>
                                  setEditingMeal(prev =>
                                    prev ? { ...prev, protein: e.target.value } : null
                                  )
                                }
                                className="w-full min-h-10 px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-sm text-on-surface tabular-nums"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-on-surface-variant mb-0.5">
                                Carbos (g)
                              </label>
                              <input
                                type="number"
                                inputMode="decimal"
                                min={0}
                                max={1500}
                                step="0.1"
                                value={editingMeal.carbs}
                                onChange={e =>
                                  setEditingMeal(prev =>
                                    prev ? { ...prev, carbs: e.target.value } : null
                                  )
                                }
                                className="w-full min-h-10 px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-sm text-on-surface tabular-nums"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-on-surface-variant mb-0.5">
                                Grasas (g)
                              </label>
                              <input
                                type="number"
                                inputMode="decimal"
                                min={0}
                                max={1000}
                                step="0.1"
                                value={editingMeal.fats}
                                onChange={e =>
                                  setEditingMeal(prev =>
                                    prev ? { ...prev, fats: e.target.value } : null
                                  )
                                }
                                className="w-full min-h-10 px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-sm text-on-surface tabular-nums"
                              />
                            </div>
                          </div>

                          <MealRecurrenceSelector
                            value={editingMeal.recurrence}
                            anchorDate={selectedDate}
                            defaultDayProfile={activeDayProfile}
                            onChange={nextRec =>
                              setEditingMeal(prev => (prev ? { ...prev, recurrence: nextRec } : null))
                            }
                            compact
                          />

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="inline-flex items-center rounded-lg border border-outline-variant/80 bg-surface-container-lowest divide-x divide-outline-variant/70 overflow-hidden">
                              {(['planned', 'consumed'] as MealEntryStatus[]).map(st => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={() =>
                                    setEditingMeal(prev => (prev ? { ...prev, status: st } : null))
                                  }
                                  className={`px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                                    editingMeal.status === st
                                      ? 'bg-primary text-on-primary'
                                      : 'text-on-surface-variant hover:text-on-surface'
                                  }`}
                                >
                                  {st === 'planned' ? 'Planificado' : 'Comido'}
                                </button>
                              ))}
                            </div>
                            <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingMeal(null)}
                              className="min-h-10 px-3 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-xs font-medium text-on-surface cursor-pointer"
                            >
                              Cancelar
                            </button>
                            <button
                              type="submit"
                              disabled={isSavingEdit}
                              className="min-h-10 px-3.5 py-1.5 rounded-lg bg-primary text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                            >
                              {isSavingEdit ? 'Guardando...' : 'Guardar'}
                            </button>
                            </div>
                          </div>
                        </form>
                      );
                    }

                    const quantityLabel = item.grams ? `${item.grams} g` : item.portion;
                    const isToggling = togglingStatusId === item.id;

                    return (
                      <div
                        key={`${item.id}_${resolved.isRecurringInstance ? 'rec' : 'pt'}`}
                        className={`py-2.5 flex items-center justify-between gap-2.5 transition-opacity ${
                          isPlanned
                            ? 'opacity-75 border border-dashed border-outline-variant/80 rounded-xl px-2.5 my-1 bg-surface-container-low/30'
                            : ''
                        }`}
                      >
                        {/* 1-tap Check / Toggle: Planificado <-> Comido */}
                        <button
                          type="button"
                          disabled={isToggling}
                          onClick={() => handleToggleMealStatus(resolved)}
                          title={isPlanned ? 'Marcar como comido' : 'Marcar como planificado'}
                          aria-label={
                            isPlanned
                              ? `Marcar ${item.title} como comido`
                              : `Marcar ${item.title} como planificado`
                          }
                          aria-pressed={!isPlanned}
                          className={`shrink-0 h-7 w-7 rounded-full flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 ${
                            isPlanned
                              ? 'border border-dashed border-outline-variant text-on-surface-variant hover:border-primary hover:text-primary bg-surface'
                              : 'bg-primary text-on-primary border border-primary hover:bg-primary-container'
                          }`}
                        >
                          <span className="material-symbols-outlined text-[15px]">
                            {isPlanned ? 'radio_button_unchecked' : 'check'}
                          </span>
                        </button>

                        {/* Left: Name + grams */}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => startEditingMeal(resolved)}
                              className="text-sm font-medium text-on-surface hover:text-primary text-left cursor-pointer"
                            >
                              {item.title}
                            </button>
                            {quantityLabel && (
                              <span className="text-xs text-on-surface-variant tabular-nums">
                                · {quantityLabel}
                              </span>
                            )}
                            {isPlanned && (
                              <span className="text-[10px] font-medium text-on-surface-variant border border-dashed border-outline-variant rounded px-1.5 py-0.5 leading-none">
                                Planificado
                              </span>
                            )}
                            {resolved.isRecurringInstance && (
                              <span
                                title="Comida recurrente"
                                className="inline-flex items-center text-[10px] text-primary"
                              >
                                <span className="material-symbols-outlined text-[13px]">repeat</span>
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-on-surface-variant tabular-nums mt-0.5">
                            P {item.protein}g · C {item.carbs}g · G {item.fats}g
                            {formatTimeOnly(item.dateTime) ? ` · ${formatTimeOnly(item.dateTime)}` : ''}
                          </p>
                        </div>

                        {/* Right: kcal + substitute/delete */}
                        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                          <span className="text-sm font-semibold text-on-surface tabular-nums mr-1">
                            {item.calories}{' '}
                            <span className="text-xs font-normal text-on-surface-variant">kcal</span>
                          </span>

                          <button
                            type="button"
                            onClick={() => openSubstitutionForItem(item)}
                            className="min-h-10 min-w-10 sm:min-h-8 sm:min-w-8 rounded-lg text-on-surface-variant hover:text-primary hover:bg-surface-container-low transition-colors cursor-pointer flex items-center justify-center"
                            title="Sustituir alimento"
                            aria-label={`Sustituir ${item.title}`}
                          >
                            <span className="material-symbols-outlined text-[18px]">swap_horiz</span>
                          </button>

                          {!resolved.isRecurringInstance && (
                            <button
                              type="button"
                              onClick={() => duplicateMealLog(item.id, selectedDate)}
                              className="hidden sm:flex min-h-8 min-w-8 rounded-lg text-on-surface-variant hover:text-primary hover:bg-surface-container-low transition-colors cursor-pointer items-center justify-center"
                              title="Duplicar en este día"
                              aria-label={`Duplicar ${item.title}`}
                            >
                              <span className="material-symbols-outlined text-[18px]">content_copy</span>
                            </button>
                          )}

                          {!resolved.isRecurringInstance && (
                            isConfirmingDelete ? (
                              <div className="flex items-center gap-1 ml-0.5">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await deleteMealLog(item.id);
                                    setConfirmDeleteId(null);
                                  }}
                                  className="min-h-9 px-2.5 py-1 rounded-lg bg-error text-on-error text-xs font-semibold cursor-pointer"
                                >
                                  Borrar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="min-h-9 px-2 py-1 rounded-lg bg-surface-container-low text-xs text-on-surface cursor-pointer"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(item.id)}
                                className="min-h-10 min-w-10 sm:min-h-8 sm:min-w-8 rounded-lg text-on-surface-variant hover:text-error hover:bg-error-container/25 transition-colors cursor-pointer flex items-center justify-center"
                                title="Eliminar registro"
                                aria-label={`Eliminar ${item.title}`}
                              >
                                <span className="material-symbols-outlined text-[18px]">delete</span>
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </section>

      {/* Compact Daily Note Section */}
      <section className="vc-card rounded-2xl p-4 sm:p-5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-lg text-primary">edit_note</span>
            <h2 className="text-sm font-semibold text-on-surface">Nota del día</h2>
          </div>
          {!showNoteEditor && (
            <button
              type="button"
              onClick={() => setShowNoteEditor(true)}
              className="text-xs font-semibold text-primary hover:underline cursor-pointer"
            >
              {noteDraft ? 'Editar nota' : '+ Añadir nota'}
            </button>
          )}
        </div>

        {showNoteEditor && (
          <div className="space-y-2">
            <textarea
              rows={2}
              value={noteDraft}
              onChange={e => setNoteDraft(e.target.value)}
              placeholder="Anota hambre, energía, digestión o sensaciones..."
              className="w-full bg-surface border border-outline-variant rounded-xl p-3 text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:border-primary outline-none resize-none"
              maxLength={1000}
            />
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-on-surface-variant tabular-nums">
                {noteDraft.length}/1000
              </span>
              <button
                type="button"
                disabled={isSavingMeta}
                onClick={handleSaveNotes}
                className="min-h-9 px-3.5 py-1.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                {isSavingMeta ? 'Guardando...' : 'Guardar nota'}
              </button>
            </div>
          </div>
        )}
      </section>

      <FoodSubstitutionModal
        isOpen={isSubstitutionModalOpen}
        onClose={() => {
          setIsSubstitutionModalOpen(false);
          setSubstitutionTarget(null);
        }}
        initialSource={substitutionTarget}
        targetDate={selectedDate}
        defaultMoment={composerMoment}
        mode="daily-log"
      />

      <AiMealParserModal
        isOpen={isAiMealModalOpen}
        onClose={() => setIsAiMealModalOpen(false)}
        selectedDate={selectedDate}
        defaultMoment={composerMoment}
      />

      <QuickCreateFoodModal
        isOpen={isQuickCreateOpen}
        onClose={() => setIsQuickCreateOpen(false)}
        initialName={foodQuery}
        onCreated={food => {
          setSelectedFood(food);
          setCatalogGrams('100');
        }}
      />

      {isCopyYesterdayModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4 animate-in fade-in duration-150"
          role="dialog"
          aria-modal="true"
          aria-labelledby="copy-yesterday-title"
        >
          <div className="bg-surface-container-lowest w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-outline-variant overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-5 py-4 border-b border-outline-variant/80 flex items-center justify-between gap-3">
              <div>
                <h2 id="copy-yesterday-title" className="text-base font-bold text-on-surface">
                  Copiar comidas de ayer
                </h2>
                <p className="text-xs text-on-surface-variant tabular-nums">
                  {yesterdayDate} → {selectedDate}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCopyYesterdayModalOpen(false)}
                className="min-h-10 min-w-10 rounded-lg text-on-surface-variant hover:bg-surface-container-low flex items-center justify-center cursor-pointer"
                aria-label="Cerrar"
              >
                <span className="material-symbols-outlined text-xl">close</span>
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex flex-col gap-3">
              {yesterdayMealsSummary.totalCount === 0 ? (
                <div className="p-4 rounded-xl bg-surface-container-low text-center flex flex-col items-center gap-2">
                  <span className="material-symbols-outlined text-3xl text-on-surface-variant">
                    event_busy
                  </span>
                  <p className="text-sm text-on-surface-variant">
                    No hay comidas registradas ayer ({yesterdayDate}).
                  </p>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={isCopyingPrevDay}
                    onClick={() => handleCopyFromYesterday()}
                    className="w-full min-h-12 px-4 py-3 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-bold transition-colors flex items-center justify-between gap-3 cursor-pointer disabled:opacity-60"
                  >
                    <span className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-lg">content_copy</span>
                      <span>{isCopyingPrevDay ? 'Importando...' : 'Importar todo el día'}</span>
                    </span>
                    <span className="text-xs tabular-nums opacity-90">
                      {yesterdayMealsSummary.totalCount} comidas · {yesterdayMealsSummary.totalKcal} kcal
                    </span>
                  </button>

                  <div className="divide-y divide-outline-variant/60 pt-1">
                    {yesterdayMealsSummary.byMoment.map(group => (
                      <button
                        key={group.id}
                        type="button"
                        disabled={isCopyingPrevDay}
                        onClick={() => handleCopyFromYesterday(group.id)}
                        className="w-full min-h-11 py-2.5 text-left flex items-center justify-between gap-2 hover:bg-surface-container-low/50 transition-colors cursor-pointer disabled:opacity-60"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="material-symbols-outlined text-primary text-lg shrink-0">
                            {group.icon}
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-on-surface truncate">
                              {group.label}
                            </p>
                            <p className="text-xs text-on-surface-variant tabular-nums">
                              {group.items.length} {group.items.length === 1 ? 'alimento' : 'alimentos'} ·{' '}
                              {group.kcal} kcal · {group.protein}g P
                            </p>
                          </div>
                        </div>
                        <span className="material-symbols-outlined text-primary text-base shrink-0">
                          add_circle
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
