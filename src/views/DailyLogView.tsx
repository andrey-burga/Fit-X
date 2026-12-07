import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { MobileActionMenu } from '../components/common/MobileActionMenu';
import { MealLogItem, MealMoment } from '../types';
import {
  FoodItem,
  HYBRID_FOOD_CATEGORIES,
  HybridFoodCategory,
  NUTRITION_DAY_TYPE_META,
  NutritionDayType,
  computeAdjustedMacroTargets,
} from '../types/nutrition';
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
  getWeekDays,
  getWeekStartEnd,
  shiftDate,
  shiftWeek,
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
}

function getCurrentTimeHHmm(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

export const DailyLogView: React.FC = () => {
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
  const [isSubmittingMeal, setIsSubmittingMeal] = useState(false);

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
  const [isSavingWater, setIsSavingWater] = useState(false);
  const [noteDraft, setNoteDraft] = useState<string>(dailyLogsByDate[selectedDate]?.notes ?? '');
  const [isSavingMeta, setIsSavingMeta] = useState(false);

  // Food substitution modal state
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
    setNoteDraft(dailyLogsByDate[selectedDate]?.notes ?? '');
    setCustomWaterInput(String(dailyLogsByDate[selectedDate]?.waterLiters ?? 0));
    setEditingMeal(null);
    setConfirmDeleteId(null);
  }, [selectedDate, dailyLogsByDate]);

  useEffect(() => {
    if (!selectedFood && hybridFoods.length > 0) {
      setSelectedFood(hybridFoods[0]);
    }
  }, [hybridFoods, selectedFood]);

  const activeDayType: NutritionDayType = dailyLogsByDate[selectedDate]?.dayType ?? 'base';

  // Targets synchronized with Protocolo Nutricional + dynamic day-type adjustment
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

  // Real day meals grouped by moment
  const dayMeals = useMemo(() => {
    return mealLogs
      .filter(m => getLocalDateString(m.dateTime) === selectedDate)
      .sort((a, b) => a.dateTime.localeCompare(b.dateTime));
  }, [mealLogs, selectedDate]);

  const mealsByMoment = useMemo(() => {
    const grouped: Record<MealMoment, MealLogItem[]> = {
      desayuno: [],
      almuerzo: [],
      merienda: [],
      cena: [],
      snack: [],
    };
    for (const item of dayMeals) {
      const key = grouped[item.moment] ? item.moment : 'snack';
      grouped[key].push(item);
    }
    return grouped;
  }, [dayMeals]);

  // Weekly strip derived strictly from real mealLogs + dailyLogsByDate
  const weekInfo = useMemo(() => getWeekStartEnd(selectedDate), [selectedDate]);
  const weekDays = useMemo(() => {
    const days = getWeekDays(selectedDate);
    return days.map(day => {
      const items = mealLogs.filter(m => getLocalDateString(m.dateTime) === day.dateStr);
      const kcal = Math.round(items.reduce((acc, m) => acc + (m.calories || 0), 0));
      const protein = Math.round(items.reduce((acc, m) => acc + (m.protein || 0), 0) * 10) / 10;
      const meta = dailyLogsByDate[day.dateStr];
      const water = meta?.waterLiters ?? 0;
      const fasting = Boolean(meta?.fastingDeclared);

      let statusLabel = 'Sin registro';
      let statusTone: 'empty' | 'fasting' | 'partial' | 'complete' = 'empty';
      if (fasting && items.length === 0) {
        statusLabel = 'Ayuno (0)';
        statusTone = 'fasting';
      } else if (items.length > 0) {
        const diffRatio = targets.calories > 0 ? Math.abs(kcal - targets.calories) / targets.calories : 1;
        if (items.length >= 3 && diffRatio <= 0.15) {
          statusLabel = 'En meta';
          statusTone = 'complete';
        } else {
          statusLabel = `${items.length} ${items.length === 1 ? 'toma' : 'tomas'}`;
          statusTone = 'partial';
        }
      }

      return {
        ...day,
        kcal,
        protein,
        water,
        fasting,
        mealCount: items.length,
        statusLabel,
        statusTone,
      };
    });
  }, [selectedDate, mealLogs, dailyLogsByDate, targets.calories]);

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
        foodFdcId: selectedFood.source.fdcId && selectedFood.source.fdcId > 0 ? selectedFood.source.fdcId : undefined,
        grams: gramsNum,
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

  const handleChangeDayType = async (nextType: NutritionDayType) => {
    if (nextType === activeDayType) return;
    setIsSavingMeta(true);
    try {
      const ok = await updateDailyLogMeta(selectedDate, { dayType: nextType });
      if (ok) {
        const metaLabel = NUTRITION_DAY_TYPE_META[nextType].label;
        showToast(`Metas del día actualizadas a modo ${metaLabel}`, 'info');
      }
    } finally {
      setIsSavingMeta(false);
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

  const startEditingMeal = (item: MealLogItem) => {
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
    const headers = ['fecha', 'momento', 'titulo', 'porcion', 'calorias', 'proteina_g', 'carbos_g', 'grasas_g', 'fuente'];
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

  const calPct = targets.calories > 0 ? Math.round((selectedDaySummary.calories / targets.calories) * 100) : 0;
  const calDiff = targets.calories - selectedDaySummary.calories;
  const protPct = targets.protein > 0 ? Math.round((selectedDaySummary.protein / targets.protein) * 100) : 0;
  const carbsPct = targets.carbs > 0 ? Math.round((selectedDaySummary.carbs / targets.carbs) * 100) : 0;
  const fatsPct = targets.fats > 0 ? Math.round((selectedDaySummary.fats / targets.fats) * 100) : 0;
  const waterPct = targets.water > 0 ? Math.round((selectedDaySummary.waterLiters / targets.water) * 100) : 0;
  const todayAnchor = isDemoMode ? '2024-10-24' : getTodayLocalDateString();

  return (
    <div className="p-3.5 sm:p-gutter-desktop max-w-[1440px] mx-auto w-full flex flex-col gap-3.5 sm:gap-space-lg overflow-x-hidden animate-in fade-in duration-150">
      {/* Header & Date Navigator */}
      <header className="flex flex-col gap-3 sm:gap-space-md">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-space-md">
          <div className="flex flex-col gap-space-xs">
            <span className="hidden sm:block font-label-sm text-label-sm tracking-wider uppercase text-primary font-semibold">
              Seguimiento Nutricional e Hidratación
            </span>
            <h1 className="font-headline-lg text-headline-lg text-on-surface font-semibold tracking-tight">
              Registro Diario
            </h1>
            <p className="hidden sm:block font-body-md text-body-md text-on-surface-variant">
              {selectedDateFormatted} · {selectedDaySummary.mealCount}{' '}
              {selectedDaySummary.mealCount === 1 ? 'alimento registrado' : 'alimentos registrados'}
              {selectedDaySummary.fastingDeclared ? ' · Ayuno declarado' : ''}
            </p>
          </div>

          {/* Date Controls & Protocol Link */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-1 sm:flex-initial items-center justify-between sm:justify-start bg-surface-container-lowest border border-surface-container rounded-xl p-1 shadow-xs">
              <button
                type="button"
                onClick={() => setSelectedDate(shiftDate(selectedDate, -1))}
                className="min-h-10 min-w-10 sm:min-h-0 sm:min-w-0 p-1.5 rounded-lg hover:bg-surface-container-low text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer flex items-center justify-center"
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
                className="bg-transparent px-2 py-1 font-label-md text-label-md font-semibold text-on-surface focus:outline-none tabular-nums cursor-pointer"
                aria-label="Seleccionar fecha"
              />
              <button
                type="button"
                onClick={() => setSelectedDate(shiftDate(selectedDate, 1))}
                className="min-h-10 min-w-10 sm:min-h-0 sm:min-w-0 p-1.5 rounded-lg hover:bg-surface-container-low text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer flex items-center justify-center"
                title="Día siguiente"
                aria-label="Día siguiente"
              >
                <span className="material-symbols-outlined text-lg">chevron_right</span>
              </button>
              {selectedDate !== todayAnchor && (
                <button
                  type="button"
                  onClick={() => setSelectedDate(todayAnchor)}
                  className="ml-1 px-2.5 py-1 rounded-lg bg-primary/10 text-primary font-label-sm text-label-sm font-semibold hover:bg-primary/20 transition-colors cursor-pointer"
                >
                  Hoy
                </button>
              )}
            </div>

            <MobileActionMenu
              className="md:hidden"
              ariaLabel="Opciones del registro diario"
              items={[
                {
                  id: 'adjust-targets',
                  label: 'Ajustar metas nutricionales',
                  icon: 'tune',
                  onClick: () => navigate('guia-y-ajustes'),
                },
                {
                  id: 'export-csv',
                  label: 'Exportar historial CSV',
                  icon: 'download',
                  onClick: handleExportCsv,
                },
              ]}
            />

            <button
              type="button"
              onClick={() => navigate('guia-y-ajustes')}
              className="hidden md:flex px-3 py-2 rounded-xl bg-surface-container-lowest hover:bg-surface-container-low border border-surface-container text-on-surface font-label-md text-label-md font-medium items-center gap-1.5 transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-base text-primary">tune</span>
              <span>Ajustar metas</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              className="hidden md:flex px-3 py-2 rounded-xl bg-surface-container-lowest hover:bg-surface-container-low border border-surface-container text-on-surface font-label-md text-label-md font-medium items-center gap-1.5 transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-base text-secondary">download</span>
              <span>CSV</span>
            </button>
          </div>
        </div>

        {/* Interactive 7-Day Week Strip */}
        <div className="bg-surface-container-lowest rounded-xl p-3 sm:p-space-md border border-surface-container/60 shadow-xs flex flex-col gap-space-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedDate(shiftWeek(selectedDate, -1))}
                className="p-1 rounded-lg hover:bg-surface-container-low text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer"
                title="Semana anterior"
              >
                <span className="material-symbols-outlined text-lg">chevron_left</span>
              </button>
              <span className="font-label-md text-label-md font-semibold text-on-surface">
                {weekInfo.label}
              </span>
              <button
                type="button"
                onClick={() => setSelectedDate(shiftWeek(selectedDate, 1))}
                className="p-1 rounded-lg hover:bg-surface-container-low text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer"
                title="Semana siguiente"
              >
                <span className="material-symbols-outlined text-lg">chevron_right</span>
              </button>
            </div>
            <span className="hidden sm:inline font-label-sm text-label-sm text-on-surface-variant tabular-nums">
              Meta diaria: {targets.calories.toLocaleString('es-ES')} kcal · {targets.protein}g P · {targets.carbs}g C · {targets.fats}g G · {targets.water}L agua
            </span>
          </div>

          <div className="flex flex-nowrap overflow-x-auto no-scrollbar gap-2 pb-0.5 lg:grid lg:grid-cols-7">
            {weekDays.map(day => {
              const isSelected = day.dateStr === selectedDate;
              return (
                <button
                  key={day.dateStr}
                  type="button"
                  onClick={() => setSelectedDate(day.dateStr)}
                  className={`min-w-[132px] shrink-0 lg:min-w-0 text-left rounded-xl p-2.5 border transition-all cursor-pointer flex flex-col gap-1 ${
                    isSelected
                      ? 'bg-primary/5 border-primary ring-1 ring-primary shadow-xs'
                      : day.statusTone === 'empty'
                        ? 'bg-surface-container-low/50 border-surface-container/60 hover:bg-surface-container-low'
                        : 'bg-surface-container-lowest border-surface-container hover:border-primary/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`font-label-sm text-label-sm font-semibold ${
                        isSelected ? 'text-primary' : 'text-on-surface'
                      }`}
                    >
                      {day.dayLabel}
                    </span>
                    <span
                      className={`text-[11px] font-semibold tabular-nums ${
                        day.statusTone === 'complete'
                          ? 'text-primary'
                          : day.statusTone === 'partial'
                            ? 'text-amber-700'
                            : day.statusTone === 'fasting'
                              ? 'text-secondary'
                              : 'text-on-surface-variant/70'
                      }`}
                    >
                      {day.statusLabel}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between font-label-sm text-xs tabular-nums">
                    <span className="font-semibold text-on-surface">
                      {day.kcal > 0 ? `${day.kcal} kcal` : day.fasting ? '0 kcal' : '—'}
                    </span>
                    <span className="text-on-surface-variant">
                      {day.water > 0 ? `${day.water.toFixed(1)}L` : ''}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
          {/* Day Type Dynamic Selector (Base / Fuerza / Fondo Running) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-surface-container/60">
            <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              <span className="hidden sm:inline font-label-sm text-xs font-semibold text-on-surface-variant mr-1 shrink-0">
                Tipo de día:
              </span>
              {(['base', 'strength', 'long_run'] as NutritionDayType[]).map(typeKey => {
                const meta = NUTRITION_DAY_TYPE_META[typeKey];
                const isSelected = activeDayType === typeKey;
                return (
                  <button
                    key={typeKey}
                    type="button"
                    disabled={isSavingMeta}
                    onClick={() => handleChangeDayType(typeKey)}
                    className={`shrink-0 min-h-10 sm:min-h-[32px] px-3.5 py-1.5 rounded-xl font-label-sm text-xs font-semibold transition-all cursor-pointer whitespace-nowrap border ${
                      isSelected
                        ? 'bg-primary text-on-primary border-primary shadow-xs'
                        : 'bg-surface-container-low text-on-surface-variant border-surface-container hover:border-primary/40 hover:text-on-surface'
                    }`}
                  >
                    {meta.label}
                  </button>
                );
              })}
            </div>

            {activeDayType !== 'base' && (
              <span className="font-mono text-[11px] font-semibold text-primary tabular-nums">
                Ajuste {NUTRITION_DAY_TYPE_META[activeDayType].label}:{' '}
                {adjustedMacroTargets.carbsDeltaG >= 0 ? `+${adjustedMacroTargets.carbsDeltaG}` : adjustedMacroTargets.carbsDeltaG}g C
                {adjustedMacroTargets.fatsDeltaG !== 0
                  ? ` · ${adjustedMacroTargets.fatsDeltaG >= 0 ? `+${adjustedMacroTargets.fatsDeltaG}` : adjustedMacroTargets.fatsDeltaG}g G`
                  : ''}
                {' '}({adjustedMacroTargets.caloriesDelta >= 0 ? `+${adjustedMacroTargets.caloriesDelta}` : adjustedMacroTargets.caloriesDelta} kcal)
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Protocol notice if biometrics not explicitly saved yet */}
      {!hasBiometricsConfigured && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/20 p-space-md flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm text-on-surface">
            <span className="material-symbols-outlined text-amber-700">info</span>
            <span>
              Mostrando metas base de referencia. Configura tu peso, factor PAL y reparto de macros en{' '}
              <strong>Protocolo Nutricional</strong> para personalizar estas barras.
            </span>
          </div>
          <button
            type="button"
            onClick={() => navigate('guia-y-ajustes')}
            className="self-start sm:self-auto px-3 py-1.5 rounded-lg bg-amber-600 text-white font-label-sm text-label-sm font-semibold hover:bg-amber-700 transition-colors cursor-pointer shrink-0"
          >
            Configurar protocolo
          </button>
        </div>
      )}

      {/* Real-Time Progress Bento (Calories, P, C, F, Hydration) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-space-md">
        {/* Calorías */}
        <div className="bg-surface-container-lowest rounded-xl p-space-md border border-surface-container/60 shadow-xs flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-label-sm uppercase font-semibold text-on-surface-variant">
              Calorías
            </span>
            <span className="material-symbols-outlined text-primary text-lg">local_fire_department</span>
          </div>
          <div className="flex items-baseline gap-1.5 tabular-nums">
            <span className="font-metric-xl text-metric-xl font-bold text-on-surface">
              {selectedDaySummary.calories.toLocaleString('es-ES')}
            </span>
            <span className="font-label-md text-label-md text-on-surface-variant">
              / {targets.calories.toLocaleString('es-ES')} kcal
            </span>
          </div>
          <div className="w-full bg-surface-container rounded-full h-1.5 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                calPct > 110 ? 'bg-amber-500' : 'bg-primary'
              }`}
              style={{ width: `${Math.min(100, calPct)}%` }}
            />
          </div>
          <span className="font-label-sm text-label-sm text-on-surface-variant tabular-nums">
            {calDiff >= 0
              ? `${calDiff.toLocaleString('es-ES')} kcal restantes (${calPct}%)`
              : `${Math.abs(calDiff).toLocaleString('es-ES')} kcal sobre meta (${calPct}%)`}
          </span>
        </div>

        {/* Proteína */}
        <div className="bg-surface-container-lowest rounded-xl p-space-md border border-surface-container/60 shadow-xs flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-label-sm uppercase font-semibold text-on-surface-variant">
              Proteína
            </span>
            <span className="font-label-sm text-label-sm font-semibold text-primary tabular-nums">
              {protPct}%
            </span>
          </div>
          <div className="flex items-baseline gap-1.5 tabular-nums">
            <span className="font-metric-xl text-metric-xl font-bold text-on-surface">
              {selectedDaySummary.protein}
            </span>
            <span className="font-label-md text-label-md text-on-surface-variant">
              / {targets.protein} g
            </span>
          </div>
          <div className="w-full bg-surface-container rounded-full h-1.5 overflow-hidden">
            <div
              className="bg-primary h-full rounded-full transition-all duration-300"
              style={{ width: `${Math.min(100, protPct)}%` }}
            />
          </div>
          <span className="font-label-sm text-label-sm text-on-surface-variant tabular-nums">
            {targets.protein - selectedDaySummary.protein >= 0
              ? `${Math.round((targets.protein - selectedDaySummary.protein) * 10) / 10} g restantes`
              : 'Meta proteica alcanzada'}
          </span>
        </div>

        {/* Carbohidratos */}
        <div className="bg-surface-container-lowest rounded-xl p-space-md border border-surface-container/60 shadow-xs flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-label-sm uppercase font-semibold text-on-surface-variant">
              Carbohidratos
            </span>
            <span className="font-label-sm text-label-sm font-semibold text-on-surface-variant tabular-nums">
              {carbsPct}%
            </span>
          </div>
          <div className="flex items-baseline gap-1.5 tabular-nums">
            <span className="font-metric-xl text-metric-xl font-bold text-on-surface">
              {selectedDaySummary.carbs}
            </span>
            <span className="font-label-md text-label-md text-on-surface-variant">
              / {targets.carbs} g
            </span>
          </div>
          <div className="w-full bg-surface-container rounded-full h-1.5 overflow-hidden">
            <div
              className="bg-tertiary-container h-full rounded-full transition-all duration-300"
              style={{ width: `${Math.min(100, carbsPct)}%` }}
            />
          </div>
          <span className="font-label-sm text-label-sm text-on-surface-variant tabular-nums">
            {targets.carbs - selectedDaySummary.carbs >= 0
              ? `${Math.round((targets.carbs - selectedDaySummary.carbs) * 10) / 10} g restantes`
              : `+${Math.round((selectedDaySummary.carbs - targets.carbs) * 10) / 10} g sobre meta`}
          </span>
        </div>

        {/* Grasas */}
        <div className="bg-surface-container-lowest rounded-xl p-space-md border border-surface-container/60 shadow-xs flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-label-sm uppercase font-semibold text-on-surface-variant">
              Grasas
            </span>
            <span className="font-label-sm text-label-sm font-semibold text-on-surface-variant tabular-nums">
              {fatsPct}%
            </span>
          </div>
          <div className="flex items-baseline gap-1.5 tabular-nums">
            <span className="font-metric-xl text-metric-xl font-bold text-on-surface">
              {selectedDaySummary.fats}
            </span>
            <span className="font-label-md text-label-md text-on-surface-variant">
              / {targets.fats} g
            </span>
          </div>
          <div className="w-full bg-surface-container rounded-full h-1.5 overflow-hidden">
            <div
              className="bg-secondary h-full rounded-full transition-all duration-300"
              style={{ width: `${Math.min(100, fatsPct)}%` }}
            />
          </div>
          <span className="font-label-sm text-label-sm text-on-surface-variant tabular-nums">
            {targets.fats - selectedDaySummary.fats >= 0
              ? `${Math.round((targets.fats - selectedDaySummary.fats) * 10) / 10} g restantes`
              : `+${Math.round((selectedDaySummary.fats - targets.fats) * 10) / 10} g sobre meta`}
          </span>
        </div>

        {/* Hidratación */}
        <div className="bg-surface-container-lowest rounded-xl p-space-md border border-surface-container/60 shadow-xs flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-label-sm uppercase font-semibold text-on-surface-variant">
              Hidratación
            </span>
            <span className="material-symbols-outlined text-tertiary text-lg">water_drop</span>
          </div>
          <div className="flex items-baseline gap-1.5 tabular-nums">
            <span className="font-metric-xl text-metric-xl font-bold text-on-surface">
              {selectedDaySummary.waterLiters.toFixed(2)}
            </span>
            <span className="font-label-md text-label-md text-on-surface-variant">
              / {targets.water.toFixed(1)} L
            </span>
          </div>
          <div className="w-full bg-surface-container rounded-full h-1.5 overflow-hidden">
            <div
              className="bg-tertiary h-full rounded-full transition-all duration-300"
              style={{ width: `${Math.min(100, waterPct)}%` }}
            />
          </div>
          <div className="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              disabled={isSavingWater || selectedDaySummary.waterLiters <= 0}
              onClick={() => handleAdjustWater(-0.25)}
              className="flex-1 min-h-11 sm:min-h-[32px] py-1 rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface font-label-sm text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40"
            >
              -250ml
            </button>
            <button
              type="button"
              disabled={isSavingWater}
              onClick={() => handleAdjustWater(0.25)}
              className="flex-1 min-h-11 sm:min-h-[32px] py-1 rounded-lg bg-tertiary/15 hover:bg-tertiary/25 text-on-surface font-label-sm text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40"
            >
              +250ml
            </button>
            <button
              type="button"
              disabled={isSavingWater}
              onClick={() => handleAdjustWater(0.5)}
              className="flex-1 min-h-11 sm:min-h-[32px] py-1 rounded-lg bg-tertiary/20 hover:bg-tertiary/30 text-on-surface font-label-sm text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40"
            >
              +500ml
            </button>
          </div>
        </div>
      </section>

      {/* Quick Action Bar & Frictionless Inline Composer */}
      <section className="flex flex-col gap-3 sm:gap-space-md">
        {/* Mobile Action Bar (< md) */}
        <div className="flex md:hidden items-center gap-2 bg-surface-container-lowest rounded-xl p-3 border border-surface-container/60 shadow-xs">
          <button
            type="button"
            onClick={() => setIsComposerOpen(prev => !prev)}
            className="flex-1 min-h-11 px-4 py-2 rounded-xl bg-primary hover:bg-primary-container text-on-primary font-label-md text-label-md font-semibold flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer"
          >
            <span className="material-symbols-outlined text-lg">
              {isComposerOpen ? 'close' : 'add_circle'}
            </span>
            <span>{isComposerOpen ? 'Ocultar registro' : 'Agregar alimento'}</span>
          </button>
          <MobileActionMenu
            ariaLabel="Más acciones de registro diario"
            items={[
              {
                id: 'ai-meal',
                label: 'Registrar con IA',
                icon: 'auto_awesome',
                tone: 'primary',
                onClick: () => setIsAiMealModalOpen(true),
              },
              {
                id: 'copy-prev',
                label: 'Copiar de ayer',
                icon: 'content_copy',
                disabled: isCopyingPrevDay,
                onClick: () => setIsCopyYesterdayModalOpen(true),
              },
              {
                id: 'frequent-meals',
                label: showFrequentPanel ? 'Ocultar comidas frecuentes' : 'Comidas frecuentes',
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
                  ? 'Quitar ayuno declarado (0 kcal)'
                  : 'Declarar ayuno (0 kcal)',
                icon: selectedDaySummary.fastingDeclared ? 'check_circle' : 'schedule',
                disabled: isSavingMeta,
                onClick: handleToggleFasting,
              },
            ]}
          />
        </div>

        {/* Desktop Action Bar (>= md) */}
        <div className="hidden md:flex flex-wrap items-center justify-between gap-2 bg-surface-container-lowest rounded-xl p-space-md border border-surface-container/60 shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsComposerOpen(prev => !prev)}
              className="px-4 py-2 rounded-xl bg-primary hover:bg-primary-container text-on-primary font-label-md text-label-md font-semibold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
            >
              <span className="material-symbols-outlined text-lg">
                {isComposerOpen ? 'close' : 'add_circle'}
              </span>
              <span>{isComposerOpen ? 'Ocultar panel de registro' : 'Agregar alimento'}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsAiMealModalOpen(true)}
              className="px-3.5 py-2 rounded-xl bg-surface-container-low hover:bg-surface-container border border-primary/40 text-primary font-label-md text-label-md font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span className="material-symbols-outlined text-base">auto_awesome</span>
              <span>Registrar con IA</span>
            </button>

            <button
              type="button"
              onClick={() => setIsCopyYesterdayModalOpen(true)}
              disabled={isCopyingPrevDay}
              className="px-3.5 py-2 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface font-label-md text-label-md font-medium flex items-center gap-1.5 border border-surface-container transition-colors cursor-pointer disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-base text-primary">content_copy</span>
              <span>Copiar de ayer</span>
            </button>

            <button
              type="button"
              onClick={() => setShowFrequentPanel(prev => !prev)}
              className={`px-3.5 py-2 rounded-xl font-label-md text-label-md font-medium flex items-center gap-1.5 border transition-colors cursor-pointer ${
                showFrequentPanel
                  ? 'bg-primary/10 border-primary text-primary font-semibold'
                  : 'bg-surface-container-low hover:bg-surface-container border-surface-container text-on-surface'
              }`}
            >
              <span className="material-symbols-outlined text-base">bolt</span>
              <span>Comidas frecuentes</span>
            </button>

            <button
              type="button"
              onClick={openSubstitutionForNew}
              className="px-3.5 py-2 rounded-xl bg-surface-container-low hover:bg-surface-container border border-surface-container text-on-surface font-label-md text-label-md font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span className="material-symbols-outlined text-base text-primary">swap_horiz</span>
              <span>Sustituir / Equivalencias</span>
            </button>
          </div>

          <button
            type="button"
            disabled={isSavingMeta}
            onClick={handleToggleFasting}
            className={`px-3.5 py-2 rounded-xl font-label-md text-label-md font-medium flex items-center gap-1.5 border transition-colors cursor-pointer ${
              selectedDaySummary.fastingDeclared
                ? 'bg-secondary text-white border-secondary'
                : 'bg-surface-container-low hover:bg-surface-container border-surface-container text-on-surface'
            }`}
          >
            <span className="material-symbols-outlined text-base">
              {selectedDaySummary.fastingDeclared ? 'check_circle' : 'schedule'}
            </span>
            <span>
              {selectedDaySummary.fastingDeclared ? 'Ayuno declarado (0 kcal)' : 'Declarar ayuno (0 kcal)'}
            </span>
          </button>
        </div>

        {/* Frequent Meals 1-Tap Panel */}
        {showFrequentPanel && (
          <div className="bg-surface-container-lowest rounded-xl p-3.5 sm:p-space-md border border-surface-container shadow-xs flex flex-col gap-space-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-primary text-lg">bolt</span>
                <h2 className="font-title-sm text-on-surface font-semibold">
                  Comidas frecuentes (1 toque)
                </h2>
              </div>
              <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <span className="hidden sm:inline font-label-sm text-label-sm text-on-surface-variant shrink-0">Registrar en:</span>
                {MEAL_MOMENTS.map(m => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setComposerMoment(m.id)}
                    className={`shrink-0 px-3 py-1.5 sm:py-1 rounded-lg font-label-sm text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      composerMoment === m.id
                        ? 'bg-primary text-on-primary font-semibold'
                        : 'bg-surface-container-low text-on-surface-variant hover:bg-surface-container'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {frequentMeals.length === 0 ? (
              <p className="font-body-md text-sm text-on-surface-variant py-2">
                Aún no tienes comidas frecuentes en tu historial. Registra tus primeras comidas y aparecerán aquí para repetirlas en un clic.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {frequentMeals.map(({ count, sample }) => (
                  <button
                    key={sample.id}
                    type="button"
                    disabled={isSubmittingMeal}
                    onClick={() => handleQuickFrequentAdd(sample)}
                    className="p-3 rounded-xl bg-surface-container-low hover:bg-surface-container border-0 sm:border border-surface-container text-left flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <div className="min-w-0">
                      <p className="font-label-md text-sm font-semibold text-on-surface truncate">
                        {sample.title}
                      </p>
                      <p className="font-label-sm text-xs text-on-surface-variant tabular-nums">
                        {sample.portion} · {sample.calories} kcal · {sample.protein}g P · {count}x
                      </p>
                    </div>
                    <span className="material-symbols-outlined text-primary shrink-0">add</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Inline 3-Tab Food / Recipe / Custom Composer */}
        {isComposerOpen && (
          <div className="bg-surface-container-lowest rounded-xl p-3.5 sm:p-space-lg border border-primary/30 shadow-sm flex flex-col gap-3.5 sm:gap-space-md">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 sm:gap-3 pb-3 border-b border-surface-container">
              <div className="flex flex-nowrap items-center gap-1.5 bg-surface-container-low p-1 rounded-xl w-full md:w-auto overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => setComposerTab('catalog')}
                  className={`shrink-0 min-h-10 sm:min-h-[34px] px-3 py-1.5 rounded-lg font-label-md text-label-md transition-all cursor-pointer whitespace-nowrap ${
                    composerTab === 'catalog'
                      ? 'bg-surface-container-lowest text-primary font-semibold shadow-xs'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  Catálogo ({hybridFoods.length})
                </button>
                <button
                  type="button"
                  onClick={() => setComposerTab('recipes')}
                  className={`shrink-0 min-h-10 sm:min-h-[34px] px-3 py-1.5 rounded-lg font-label-md text-label-md transition-all cursor-pointer whitespace-nowrap ${
                    composerTab === 'recipes'
                      ? 'bg-surface-container-lowest text-primary font-semibold shadow-xs'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  Mis Recetas ({recipes.length})
                </button>
                <button
                  type="button"
                  onClick={() => setComposerTab('custom')}
                  className={`shrink-0 min-h-10 sm:min-h-[34px] px-3 py-1.5 rounded-lg font-label-md text-label-md transition-all cursor-pointer whitespace-nowrap ${
                    composerTab === 'custom'
                      ? 'bg-surface-container-lowest text-primary font-semibold shadow-xs'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  Alimento personalizado
                </button>
              </div>

              <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <span className="hidden sm:inline font-label-sm text-label-sm text-on-surface-variant mr-1 shrink-0">
                  Comida:
                </span>
                {MEAL_MOMENTS.map(m => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setComposerMoment(m.id)}
                    className={`shrink-0 min-h-10 sm:min-h-[30px] px-3 sm:px-2.5 py-1 rounded-lg font-label-sm text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      composerMoment === m.id
                        ? 'bg-primary text-on-primary font-semibold'
                        : 'bg-surface-container-low text-on-surface-variant hover:bg-surface-container'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Tab 1: Catálogo Híbrido */}
            {composerTab === 'catalog' && (
              <form onSubmit={handleAddCatalogFood} className="grid grid-cols-1 lg:grid-cols-12 gap-space-md">
                <div className="lg:col-span-7 flex flex-col gap-2">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-lg">
                        search
                      </span>
                      <input
                        type="text"
                        value={foodQuery}
                        onChange={e => setFoodQuery(e.target.value)}
                        placeholder="Buscar alimento (pollo, arroz, huevo, avena, salmón...)"
                        className="w-full pl-9 pr-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-body-md text-on-surface focus:outline-hidden focus:ring-2 focus:ring-primary/25"
                      />
                    </div>
                    <select
                      value={foodCategory}
                      onChange={e => setFoodCategory(e.target.value as HybridFoodCategory | 'all')}
                      className="px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-body-md text-on-surface focus:outline-hidden"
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
                      className="min-h-[40px] px-3 py-2 rounded-lg border border-primary/30 bg-primary/10 hover:bg-primary/20 text-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <span className="material-symbols-outlined text-base">add</span>
                      <span>Nuevo ingrediente</span>
                    </button>
                  </div>

                  <div className="max-h-56 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
                    {catalogResults.length === 0 ? (
                      <div className="sm:col-span-2 p-4 text-center rounded-lg bg-surface-container-low border border-surface-container text-xs text-on-surface-variant flex flex-col items-center gap-2">
                        <span>No se encontraron alimentos para &quot;{foodQuery}&quot;.</span>
                        <button
                          type="button"
                          onClick={() => setIsQuickCreateOpen(true)}
                          className="min-h-[40px] px-3 py-1.5 rounded-lg bg-primary/10 text-primary font-semibold hover:bg-primary/20 transition-colors cursor-pointer"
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
                            className={`rounded-lg border transition-all flex items-stretch ${
                              active
                                ? 'bg-primary/10 border-primary'
                                : 'bg-surface-container-low/60 border-surface-container hover:bg-surface-container-low'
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
                              className="flex-1 min-w-0 p-2.5 text-left cursor-pointer"
                            >
                              <div className="font-label-md text-sm font-semibold text-on-surface truncate">
                                {food.name}
                              </div>
                              <div className="font-label-sm text-[11px] text-on-surface-variant truncate">
                                {isPersonal ? 'Personal' : food.sourceLabel || 'Base Verificada'} ·{' '}
                                {getHybridCategoryForFood(food)}
                              </div>
                              <div className="font-label-sm text-xs text-on-surface-variant tabular-nums mt-0.5">
                                {food.caloriesPer100g} kcal · P {food.proteinPer100g}g · C{' '}
                                {food.carbsPer100g}g · G {food.fatsPer100g}g / 100g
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
                                className="px-2 flex items-center justify-center text-on-surface-variant hover:text-error transition-colors cursor-pointer shrink-0"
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

                <div className="lg:col-span-5 bg-surface-container-low rounded-xl p-space-md border border-surface-container flex flex-col justify-between gap-3">
                  <div>
                    <p className="font-label-sm text-xs uppercase tracking-wider text-on-surface-variant font-semibold">
                      Alimento seleccionado
                    </p>
                    <h3 className="font-title-sm text-base font-semibold text-on-surface mt-0.5">
                      {selectedFood?.name || 'Selecciona un alimento'}
                    </h3>

                    <div className="mt-3 flex items-center gap-2">
                      <label className="font-label-sm text-sm text-on-surface-variant shrink-0">
                        Cantidad (g):
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={5000}
                        step="1"
                        value={catalogGrams}
                        onChange={e => setCatalogGrams(e.target.value)}
                        className="w-28 px-3 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container font-semibold text-on-surface tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/25"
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
                            className="px-2 py-0.5 rounded-md bg-surface-container-lowest border border-surface-container text-xs text-on-surface-variant hover:text-primary cursor-pointer"
                          >
                            {p.name} ({p.grams}g)
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-4 gap-2 text-center bg-surface-container-lowest p-2.5 rounded-lg border border-surface-container tabular-nums">
                    <div>
                      <span className="block text-[11px] text-on-surface-variant">Kcal</span>
                      <span className="font-bold text-on-surface">
                        {Math.round(catalogPreviewMacros.calories)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-on-surface-variant">Prot</span>
                      <span className="font-bold text-primary">{catalogPreviewMacros.protein}g</span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-on-surface-variant">Carbs</span>
                      <span className="font-bold text-on-surface">{catalogPreviewMacros.carbs}g</span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-on-surface-variant">Grasa</span>
                      <span className="font-bold text-on-surface">{catalogPreviewMacros.fats}g</span>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmittingMeal}
                    className="w-full py-2.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary font-label-md text-label-md font-semibold transition-colors cursor-pointer disabled:opacity-50"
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
              <div className="flex flex-col gap-3">
                <input
                  type="text"
                  value={recipeQuery}
                  onChange={e => setRecipeQuery(e.target.value)}
                  placeholder="Filtrar tus recetas..."
                  className="w-full sm:max-w-md px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-body-md text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/25"
                />
                {filteredRecipes.length === 0 ? (
                  <p className="text-sm text-on-surface-variant py-3">
                    No hay recetas coincidentes. Puedes crear recetas en Plan Semanal &amp; Recetas.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {filteredRecipes.map(recipe => {
                      const mult = recipeServings[recipe.id] ?? 1;
                      const scale = mult / Math.max(1, recipe.servings || 1);
                      return (
                        <div
                          key={recipe.id}
                          className="p-3 rounded-xl bg-surface-container-low border border-surface-container flex flex-col justify-between gap-2.5"
                        >
                          <div>
                            <h4 className="font-label-md text-sm font-semibold text-on-surface">
                              {recipe.name}
                            </h4>
                            <p className="font-label-sm text-xs text-on-surface-variant tabular-nums mt-0.5">
                              {Math.round((recipe.totalNutrients.calories || 0) * scale)} kcal ·{' '}
                              {Math.round((recipe.totalNutrients.protein || 0) * scale * 10) / 10}g P ·{' '}
                              {Math.round((recipe.totalNutrients.carbs || 0) * scale * 10) / 10}g C ·{' '}
                              {Math.round((recipe.totalNutrients.fats || 0) * scale * 10) / 10}g G
                            </p>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1">
                              {[0.5, 1, 1.5, 2].map(val => (
                                <button
                                  key={val}
                                  type="button"
                                  onClick={() =>
                                    setRecipeServings(prev => ({ ...prev, [recipe.id]: val }))
                                  }
                                  className={`px-2 py-0.5 rounded text-xs font-medium cursor-pointer ${
                                    mult === val
                                      ? 'bg-primary text-on-primary'
                                      : 'bg-surface-container-lowest text-on-surface-variant border border-surface-container'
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
                              className="px-3 py-1 rounded-lg bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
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
              <form onSubmit={handleAddCustomMeal} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-label-sm text-xs font-semibold text-on-surface-variant mb-1">
                    Nombre del alimento / comida *
                  </label>
                  <input
                    type="text"
                    value={customName}
                    onChange={e => setCustomName(e.target.value)}
                    placeholder="Ej. Bowl proteico casero"
                    className="w-full px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-body-md text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/25"
                    required
                  />
                </div>
                <div>
                  <label className="block font-label-sm text-xs font-semibold text-on-surface-variant mb-1">
                    Porción
                  </label>
                  <input
                    type="text"
                    value={customPortion}
                    onChange={e => setCustomPortion(e.target.value)}
                    placeholder="1 plato / 250 g"
                    className="w-full px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-body-md text-on-surface focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-label-sm text-xs font-semibold text-on-surface-variant mb-1">
                    Gramos (opcional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    value={customGrams}
                    onChange={e => setCustomGrams(e.target.value)}
                    placeholder="250"
                    className="w-full px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-body-md text-on-surface tabular-nums focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-label-sm text-xs font-semibold text-on-surface-variant mb-1">
                    Calorías (kcal) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    value={customKcal}
                    onChange={e => setCustomKcal(e.target.value)}
                    placeholder="450"
                    className="w-full px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-body-md text-on-surface tabular-nums focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block font-label-sm text-xs font-semibold text-on-surface-variant mb-1">
                    Proteína (g)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    step="0.1"
                    value={customProtein}
                    onChange={e => setCustomProtein(e.target.value)}
                    placeholder="35"
                    className="w-full px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-body-md text-on-surface tabular-nums focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-label-sm text-xs font-semibold text-on-surface-variant mb-1">
                    Carbohidratos (g)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={1500}
                    step="0.1"
                    value={customCarbs}
                    onChange={e => setCustomCarbs(e.target.value)}
                    placeholder="40"
                    className="w-full px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-body-md text-on-surface tabular-nums focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-label-sm text-xs font-semibold text-on-surface-variant mb-1">
                    Grasas (g)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    step="0.1"
                    value={customFats}
                    onChange={e => setCustomFats(e.target.value)}
                    placeholder="14"
                    className="w-full px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-body-md text-on-surface tabular-nums focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-4 flex items-end">
                  <button
                    type="submit"
                    disabled={isSubmittingMeal}
                    className="w-full sm:w-auto min-h-11 px-5 py-2.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary font-label-md text-label-md font-semibold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isSubmittingMeal
                      ? 'Guardando...'
                      : `Guardar en ${MEAL_MOMENTS.find(m => m.id === composerMoment)?.label}`}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </section>

      {/* Main Content: Grouped Meals (Left 8 cols) + Hydration & Notes (Right 4 cols) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-space-lg items-start">
        {/* Grouped Meals */}
        <div className="lg:col-span-8 flex flex-col gap-3 sm:gap-space-md">
          {MEAL_MOMENTS.map(moment => {
            const items = mealsByMoment[moment.id];
            const sectionKcal = Math.round(items.reduce((acc, i) => acc + (i.calories || 0), 0));
            const sectionP = Math.round(items.reduce((acc, i) => acc + (i.protein || 0), 0) * 10) / 10;
            const sectionC = Math.round(items.reduce((acc, i) => acc + (i.carbs || 0), 0) * 10) / 10;
            const sectionF = Math.round(items.reduce((acc, i) => acc + (i.fats || 0), 0) * 10) / 10;

            return (
              <div
                key={moment.id}
                className="bg-surface-container-lowest rounded-xl border border-surface-container/60 shadow-xs overflow-hidden"
              >
                <div className="px-3.5 sm:px-space-md py-3 bg-surface-container-low/60 border-b border-surface-container flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-primary text-lg">
                      {moment.icon}
                    </span>
                    <h2 className="font-title-sm text-base font-semibold text-on-surface">
                      {moment.label}
                    </h2>
                    {items.length > 0 && (
                      <span className="font-label-sm text-xs text-on-surface-variant tabular-nums">
                        · {sectionKcal} kcal · {sectionP}g P · {sectionC}g C · {sectionF}g G
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => openComposerForMoment(moment.id)}
                    className="min-h-10 sm:min-h-[30px] px-3 sm:px-2.5 py-1 rounded-lg bg-surface-container-lowest hover:bg-surface-container border border-surface-container text-primary font-label-sm text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-sm">add</span>
                    <span>Añadir</span>
                  </button>
                </div>

                {items.length === 0 ? (
                  <div className="px-space-md py-4 flex items-center justify-between text-sm text-on-surface-variant">
                    <span>Sin alimentos registrados en {moment.label.toLowerCase()}.</span>
                    <button
                      type="button"
                      onClick={() => openComposerForMoment(moment.id)}
                      className="text-primary hover:underline font-medium text-xs cursor-pointer"
                    >
                      Registrar ahora
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-surface-container/70">
                    {items.map(item => {
                      const isEditingThis = editingMeal?.id === item.id;
                      const isConfirmingDelete = confirmDeleteId === item.id;

                      if (isEditingThis && editingMeal) {
                        return (
                          <form
                            key={item.id}
                            onSubmit={handleSaveEditMeal}
                            className="p-space-md bg-primary/5 flex flex-col gap-3"
                          >
                            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                              <div className="sm:col-span-2">
                                <label className="block text-[11px] font-semibold text-on-surface-variant mb-0.5">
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
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container text-sm text-on-surface"
                                  required
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-on-surface-variant mb-0.5">
                                  Momento
                                </label>
                                <select
                                  value={editingMeal.moment}
                                  onChange={e =>
                                    setEditingMeal(prev =>
                                      prev ? { ...prev, moment: e.target.value as MealMoment } : null
                                    )
                                  }
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container text-sm text-on-surface"
                                >
                                  {MEAL_MOMENTS.map(m => (
                                    <option key={m.id} value={m.id}>
                                      {m.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-on-surface-variant mb-0.5">
                                  Gramos (escala macros)
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  max={10000}
                                  value={editingMeal.grams}
                                  onChange={e => handleEditGramsChange(e.target.value)}
                                  placeholder="g"
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container text-sm text-on-surface tabular-nums"
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                              <div>
                                <label className="block text-[11px] font-semibold text-on-surface-variant mb-0.5">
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
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container text-sm text-on-surface"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-on-surface-variant mb-0.5">
                                  Kcal
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={10000}
                                  value={editingMeal.calories}
                                  onChange={e =>
                                    setEditingMeal(prev =>
                                      prev ? { ...prev, calories: e.target.value } : null
                                    )
                                  }
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container text-sm text-on-surface tabular-nums"
                                  required
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-on-surface-variant mb-0.5">
                                  Proteína (g)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={1000}
                                  step="0.1"
                                  value={editingMeal.protein}
                                  onChange={e =>
                                    setEditingMeal(prev =>
                                      prev ? { ...prev, protein: e.target.value } : null
                                    )
                                  }
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container text-sm text-on-surface tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-on-surface-variant mb-0.5">
                                  Carbos (g)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={1500}
                                  step="0.1"
                                  value={editingMeal.carbs}
                                  onChange={e =>
                                    setEditingMeal(prev =>
                                      prev ? { ...prev, carbs: e.target.value } : null
                                    )
                                  }
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container text-sm text-on-surface tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-on-surface-variant mb-0.5">
                                  Grasas (g)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={1000}
                                  step="0.1"
                                  value={editingMeal.fats}
                                  onChange={e =>
                                    setEditingMeal(prev =>
                                      prev ? { ...prev, fats: e.target.value } : null
                                    )
                                  }
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container text-sm text-on-surface tabular-nums"
                                />
                              </div>
                            </div>

                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingMeal(null)}
                                className="px-3 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container text-xs font-medium text-on-surface cursor-pointer"
                              >
                                Cancelar
                              </button>
                              <button
                                type="submit"
                                disabled={isSavingEdit}
                                className="px-3.5 py-1.5 rounded-lg bg-primary text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                              >
                                {isSavingEdit ? 'Guardando...' : 'Guardar cambios'}
                              </button>
                            </div>
                          </form>
                        );
                      }

                      return (
                        <div
                          key={item.id}
                          className="px-space-md py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-surface-container-low/40 transition-colors"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-label-md text-sm font-semibold text-on-surface">
                                {item.title}
                              </span>
                              <span className="text-xs text-on-surface-variant">
                                · {item.portion}
                              </span>
                              <span className="text-xs text-on-surface-variant tabular-nums">
                                · {formatTimeOnly(item.dateTime) || '12:00'}
                              </span>
                            </div>
                            <div className="font-label-sm text-xs text-on-surface-variant tabular-nums mt-0.5">
                              <strong className="text-on-surface">{item.calories} kcal</strong> · P{' '}
                              {item.protein}g · C {item.carbs}g · G {item.fats}g
                              {item.source ? ` · ${item.source}` : ''}
                            </div>
                          </div>

                          <div className="flex items-center gap-1 self-end sm:self-center shrink-0">
                            <button
                              type="button"
                              onClick={() => openSubstitutionForItem(item)}
                              className="px-2 py-1 rounded-lg text-on-surface-variant hover:text-primary hover:bg-surface-container transition-colors cursor-pointer flex items-center gap-1 text-xs font-medium"
                              title="Sustituir por alimento equivalente"
                            >
                              <span className="material-symbols-outlined text-base">swap_horiz</span>
                              <span className="hidden sm:inline">Sustituir</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => startEditingMeal(item)}
                              className="p-1.5 rounded-lg text-on-surface-variant hover:text-primary hover:bg-surface-container transition-colors cursor-pointer"
                              title="Editar porción o macros"
                            >
                              <span className="material-symbols-outlined text-base">edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => duplicateMealLog(item.id, selectedDate)}
                              className="p-1.5 rounded-lg text-on-surface-variant hover:text-primary hover:bg-surface-container transition-colors cursor-pointer"
                              title="Duplicar en este día"
                            >
                              <span className="material-symbols-outlined text-base">content_copy</span>
                            </button>

                            {isConfirmingDelete ? (
                              <div className="flex items-center gap-1 ml-1">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await deleteMealLog(item.id);
                                    setConfirmDeleteId(null);
                                  }}
                                  className="px-2 py-1 rounded-lg bg-red-600 text-white text-xs font-semibold cursor-pointer"
                                >
                                  Confirmar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1 rounded-lg bg-surface-container text-xs text-on-surface cursor-pointer"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(item.id)}
                                className="p-1.5 rounded-lg text-on-surface-variant hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                                title="Eliminar registro"
                              >
                                <span className="material-symbols-outlined text-base">delete</span>
                              </button>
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
        </div>

        {/* Right Column: Hydration Control + Daily Notes */}
        <div className="lg:col-span-4 flex flex-col gap-3.5 sm:gap-space-md">
          {/* Hydration Quick Panel */}
          <div className="bg-surface-container-lowest rounded-xl p-3.5 sm:p-space-lg border border-surface-container/60 shadow-xs flex flex-col gap-space-sm">
            <div className="flex items-center justify-between pb-2 border-b border-surface-container/60">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-tertiary">water_drop</span>
                <h3 className="font-title-sm text-base font-semibold text-on-surface">
                  Hidratación del Día
                </h3>
              </div>
              <span className="font-label-sm text-xs font-semibold text-on-surface-variant tabular-nums">
                Meta: {targets.water.toFixed(1)} L
              </span>
            </div>

            <div className="flex items-baseline justify-between tabular-nums">
              <span className="font-metric-xl text-metric-xl font-bold text-on-surface">
                {selectedDaySummary.waterLiters.toFixed(2)} L
              </span>
              <span className="font-label-sm text-xs text-on-surface-variant">
                {waterPct}% de tu meta diaria
              </span>
            </div>

            <div className="w-full bg-surface-container rounded-full h-2 overflow-hidden">
              <div
                className="bg-tertiary h-full rounded-full transition-all duration-300"
                style={{ width: `${Math.min(100, waterPct)}%` }}
              />
            </div>

            <div className="grid grid-cols-4 gap-1.5 pt-1">
              <button
                type="button"
                disabled={isSavingWater || selectedDaySummary.waterLiters <= 0}
                onClick={() => handleAdjustWater(-0.25)}
                className="min-h-11 sm:min-h-[34px] py-1.5 rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface text-xs font-semibold cursor-pointer disabled:opacity-40"
              >
                -250 ml
              </button>
              <button
                type="button"
                disabled={isSavingWater}
                onClick={() => handleAdjustWater(0.25)}
                className="min-h-11 sm:min-h-[34px] py-1.5 rounded-lg bg-tertiary/15 hover:bg-tertiary/25 text-on-surface text-xs font-semibold cursor-pointer disabled:opacity-40"
              >
                +250 ml
              </button>
              <button
                type="button"
                disabled={isSavingWater}
                onClick={() => handleAdjustWater(0.5)}
                className="min-h-11 sm:min-h-[34px] py-1.5 rounded-lg bg-tertiary/20 hover:bg-tertiary/30 text-on-surface text-xs font-semibold cursor-pointer disabled:opacity-40"
              >
                +500 ml
              </button>
              <button
                type="button"
                disabled={isSavingWater}
                onClick={() => handleAdjustWater(1.0)}
                className="min-h-11 sm:min-h-[34px] py-1.5 rounded-lg bg-tertiary/25 hover:bg-tertiary/35 text-on-surface text-xs font-semibold cursor-pointer disabled:opacity-40"
              >
                +1 L
              </button>
            </div>

            <form onSubmit={handleCommitCustomWater} className="flex items-center gap-2 pt-2">
              <input
                type="number"
                min={0}
                max={20}
                step="0.05"
                value={customWaterInput}
                onChange={e => setCustomWaterInput(e.target.value)}
                className="flex-1 min-h-11 sm:min-h-0 px-3 py-1.5 rounded-lg bg-surface-container-low border border-surface-container text-sm text-on-surface tabular-nums focus:outline-none"
                aria-label="Litros exactos de agua"
              />
              <button
                type="submit"
                disabled={isSavingWater}
                className="min-h-11 sm:min-h-0 px-3 py-1.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Fijar L
              </button>
            </form>
          </div>

          {/* Daily Notes */}
          <div className="bg-surface-container-lowest rounded-xl p-3.5 sm:p-space-lg pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-space-lg border border-surface-container/60 shadow-xs flex flex-col gap-space-sm">
            <div className="flex items-center gap-2 pb-2 border-b border-surface-container/60">
              <span className="material-symbols-outlined text-primary">edit_note</span>
              <h3 className="font-title-sm text-base font-semibold text-on-surface">
                Nota del Día
              </h3>
            </div>
            <textarea
              rows={4}
              value={noteDraft}
              onChange={e => setNoteDraft(e.target.value)}
              placeholder="Anota hambre, saciedad, energía en el entreno, digestión o calidad de sueño..."
              className="w-full bg-surface-container-low border border-surface-container rounded-lg p-space-sm font-body-md text-sm text-on-surface placeholder:text-on-surface-variant/70 focus:ring-2 focus:ring-primary/20 outline-none resize-none"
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
                className="min-h-11 sm:min-h-0 px-3.5 py-1.5 rounded-lg bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                {isSavingMeta ? 'Guardando...' : 'Guardar nota'}
              </button>
            </div>
          </div>
        </div>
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
          <div className="bg-surface-container-lowest w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-surface-container shadow-xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-5 py-4 border-b border-surface-container flex items-center justify-between gap-3">
              <div>
                <h2 id="copy-yesterday-title" className="font-headline-sm text-base font-bold text-on-surface">
                  Copiar comidas de ayer
                </h2>
                <p className="text-xs text-on-surface-variant tabular-nums">
                  Origen: {yesterdayDate} → Destino: {selectedDate}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCopyYesterdayModalOpen(false)}
                className="min-h-10 min-w-10 rounded-lg text-on-surface-variant hover:bg-surface-container flex items-center justify-center cursor-pointer"
                aria-label="Cerrar"
              >
                <span className="material-symbols-outlined text-xl">close</span>
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex flex-col gap-3">
              {yesterdayMealsSummary.totalCount === 0 ? (
                <div className="p-4 rounded-xl bg-surface-container-low text-center flex flex-col items-center gap-2">
                  <span className="material-symbols-outlined text-3xl text-on-surface-variant">event_busy</span>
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
                    className="w-full min-h-12 px-4 py-3 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-bold shadow-xs transition-colors flex items-center justify-between gap-3 cursor-pointer disabled:opacity-60"
                  >
                    <span className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-lg">content_copy</span>
                      <span>{isCopyingPrevDay ? 'Importando...' : 'Importar todo el día'}</span>
                    </span>
                    <span className="font-mono text-xs tabular-nums opacity-90">
                      {yesterdayMealsSummary.totalCount} comidas · {yesterdayMealsSummary.totalKcal} kcal
                    </span>
                  </button>

                  <div className="flex flex-col gap-2 pt-1">
                    <span className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
                      O elige un momento específico
                    </span>
                    {yesterdayMealsSummary.byMoment.map(group => (
                      <button
                        key={group.id}
                        type="button"
                        disabled={isCopyingPrevDay}
                        onClick={() => handleCopyFromYesterday(group.id)}
                        className="w-full min-h-11 px-3.5 py-2.5 rounded-xl bg-surface-container-low hover:bg-surface-container border border-surface-container text-left flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-60"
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
                              {group.items.length} {group.items.length === 1 ? 'alimento' : 'alimentos'} · {group.kcal} kcal · {group.protein}g P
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
