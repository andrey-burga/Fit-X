import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { MealLogItem, MealMoment } from '../types';
import {
  MealDayProfile,
  PlannedMealSlot,
  Recipe,
  computeAdjustedMacroTargets,
} from '../types/nutrition';
import {
  dayProfileToNutritionDayType,
  nutritionDayTypeToDayProfile,
  resolveWeekMeals,
} from '../utils/mealPlanResolver';
import {
  getLocalDateString,
  getTodayLocalDateString,
  getWeekDays,
  getWeekStartEnd,
  shiftWeek,
} from '../services/dateUtils';
import {
  normalizeSlotItems,
  resolveMealPlanItemDetails,
} from '../services/mealPlanSlots';
import { FoodSubstitutionModal } from '../components/modals/FoodSubstitutionModal';
import { WeeklyMenuPrintView } from '../components/nutrition/WeeklyMenuPrintView';

const MOMENT_ICONS: Record<MealMoment, string> = {
  desayuno: 'wb_twilight',
  almuerzo: 'sunny',
  merienda: 'local_cafe',
  cena: 'nights_stay',
  snack: 'nutrition',
};

const MOMENT_LABELS: Record<MealMoment, string> = {
  desayuno: 'Desayuno',
  almuerzo: 'Almuerzo',
  merienda: 'Merienda',
  cena: 'Cena',
  snack: 'Snacks',
};

const MOMENT_TIMES: Record<MealMoment, string> = {
  desayuno: '08:00',
  almuerzo: '13:15',
  merienda: '17:00',
  cena: '20:30',
  snack: '11:00',
};

const STANDARD_MOMENTS: MealMoment[] = ['desayuno', 'almuerzo', 'merienda', 'cena', 'snack'];

export const WeeklyMenuView: React.FC = () => {
  const {
    navigate,
    showToast,
    groceries,
    recipes,
    currentMealPlan,
    activeWeekStart,
    setActiveWeekStart,
    openRecipeModal,
    openAssignModal,
    updateMealSlotItem,
    removeMealSlotItem,
    removeSlotFromPlan,
    deleteRecipe,
    logPlannedMeal,
    logRecipeToday,
    logDayMenuToDailyLog,
    copyWeeklyPlanDayToDays,
    syncMealPlanToGroceries,
    biometrics,
    hasBiometricsConfigured,
    mealLogs,
    dailyLogsByDate,
    updateDailyLogMeta,
    cloneWeekMealsFromPrevious,
    setSelectedDate,
    hybridFoods,
  } = useApp();

  const [isSubstitutionModalOpen, setIsSubstitutionModalOpen] = useState(false);
  const [isCopyDayModalOpen, setIsCopyDayModalOpen] = useState(false);
  const [copyTargetDates, setCopyTargetDates] = useState<string[]>([]);
  const [isCopyingDayPlan, setIsCopyingDayPlan] = useState(false);
  const [isCloningWeek, setIsCloningWeek] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isPrintPreviewOpen, setIsPrintPreviewOpen] = useState(false);

  const [viewMode, setViewMode] = useState<'detail' | 'matrix' | 'recipes'>('detail');
  const [isSyncingGroceries, setIsSyncingGroceries] = useState(false);
  const [isLoggingDayMenu, setIsLoggingDayMenu] = useState(false);
  const [loggingRecipeId, setLoggingRecipeId] = useState<string | null>(null);
  const [confirmDeleteRecipeId, setConfirmDeleteRecipeId] = useState<string | null>(null);

  // Recipe Library Filters
  const [recipeSearch, setRecipeSearch] = useState('');
  const [recipeMomentFilter, setRecipeMomentFilter] = useState<MealMoment | 'all'>('all');
  const [recipeOriginFilter, setRecipeOriginFilter] = useState<'all' | 'custom' | 'base'>('all');

  // Active Week calculation
  const weekRange = useMemo(() => getWeekStartEnd(activeWeekStart), [activeWeekStart]);
  const weekDays = useMemo(() => getWeekDays(activeWeekStart), [activeWeekStart]);

  const [selectedDayDate, setSelectedDayDate] = useState<string>(() => getTodayLocalDateString());

  useEffect(() => {
    const exists = weekDays.some(d => d.dateStr === selectedDayDate);
    if (!exists) {
      const todayMatch = weekDays.find(d => d.isToday);
      setSelectedDayDate(todayMatch ? todayMatch.dateStr : weekDays[0].dateStr);
    }
  }, [weekDays, selectedDayDate]);

  const protocolTargets = useMemo(() => {
    const calories =
      hasBiometricsConfigured && biometrics.targetCalories > 0
        ? Math.round(biometrics.targetCalories)
        : biometrics.targetCalories > 0
          ? Math.round(biometrics.targetCalories)
          : 2300;
    const protein = biometrics.targetProteinG > 0 ? Math.round(biometrics.targetProteinG) : 150;
    const carbs = biometrics.targetCarbsG >= 0 ? Math.round(biometrics.targetCarbsG) : 250;
    const fats = biometrics.targetFatG > 0 ? Math.round(biometrics.targetFatG) : 65;
    return { calories, protein, carbs, fats };
  }, [biometrics, hasBiometricsConfigured]);

  const weekDayProfiles = useMemo(() => {
    const map: Partial<Record<string, MealDayProfile>> = {};
    for (const d of weekDays) {
      const dl = dailyLogsByDate[d.dateStr];
      const planDay = currentMealPlan?.days?.[d.dateStr];
      map[d.dateStr] =
        dl?.dayProfile ??
        planDay?.dayProfile ??
        nutritionDayTypeToDayProfile(dl?.dayType ?? planDay?.dayType);
    }
    return map;
  }, [weekDays, dailyLogsByDate, currentMealPlan]);

  const resolvedWeek = useMemo(() => {
    const pointEntries = mealLogs.filter(m => !m.recurrence || m.recurrence.type === 'once');
    const recurringRules = mealLogs.filter(m => m.recurrence && m.recurrence.type !== 'once');
    return resolveWeekMeals({
      weekStart: weekRange.weekStart,
      dayProfiles: weekDayProfiles,
      pointEntries,
      recurringRules,
    });
  }, [weekRange.weekStart, weekDayProfiles, mealLogs]);

  const printResolvedWeek = useMemo(() => {
    const planEntries: MealLogItem[] = [];

    for (const d of weekDays) {
      const dayPlan = currentMealPlan?.days?.[d.dateStr];
      if (!dayPlan?.meals) continue;

      for (const moment of STANDARD_MOMENTS) {
        const slot = dayPlan.meals[moment];
        if (!slot) continue;

        const items = normalizeSlotItems(slot, recipes);
        const time = MOMENT_TIMES[moment] || '12:00';

        if (items.length > 0) {
          for (const item of items) {
            const details = resolveMealPlanItemDetails(item, recipes, hybridFoods);
            const portionLabel =
              typeof details.grams === 'number' && details.grams > 0
                ? `${Math.round(details.grams)} g`
                : details.portions && details.portions > 0
                  ? `${details.portions} ${details.portions === 1 ? 'porción' : 'porciones'}`
                  : '';

            planEntries.push({
              id: `plan_${d.dateStr}_${moment}_${details.id}`,
              dateTime: `${d.dateStr}T${time}`,
              moment,
              title: details.title,
              description: details.subtitle || '',
              portion: portionLabel,
              calories: Math.round(details.calories || 0),
              protein: Math.round((details.protein || 0) * 10) / 10,
              carbs: Math.round((details.carbs || 0) * 10) / 10,
              fats: Math.round((details.fats || 0) * 10) / 10,
              source: details.kind === 'recipe' ? 'Receta' : 'Plantilla',
              verified: true,
              ...(details.foodId ? { foodId: details.foodId } : {}),
              ...(typeof details.grams === 'number' && details.grams > 0
                ? { grams: details.grams }
                : {}),
              recurrence: { type: 'once', date: d.dateStr },
              status: slot.logged ? 'consumed' : item.status ?? slot.status ?? 'planned',
              ...(item.sourceRuleId ?? slot.sourceRuleId
                ? { sourceRuleId: item.sourceRuleId ?? slot.sourceRuleId }
                : {}),
            });
          }
        } else if (slot.recipeName || (slot.calories || 0) > 0) {
          planEntries.push({
            id: `plan_${d.dateStr}_${moment}_${slot.id || 'slot'}`,
            dateTime: `${d.dateStr}T${time}`,
            moment,
            title: slot.recipeName || MOMENT_LABELS[moment],
            description: '',
            portion:
              slot.servings && slot.servings > 0
                ? `${slot.servings} ${slot.servings === 1 ? 'porción' : 'porciones'}`
                : '',
            calories: Math.round(slot.calories || 0),
            protein: Math.round((slot.protein || 0) * 10) / 10,
            carbs: Math.round((slot.carbs || 0) * 10) / 10,
            fats: Math.round((slot.fats || 0) * 10) / 10,
            source: 'Plantilla',
            verified: true,
            recurrence: { type: 'once', date: d.dateStr },
            status: slot.logged ? 'consumed' : slot.status ?? 'planned',
            ...(slot.sourceRuleId ? { sourceRuleId: slot.sourceRuleId } : {}),
          });
        }
      }
    }

    const normalizeKey = (moment: string, title: string) =>
      `${moment}::${title
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')}`;

    const logPointEntries = mealLogs.filter(m => !m.recurrence || m.recurrence.type === 'once');
    const loggedKeysByDate = new Map<string, Set<string>>();
    for (const entry of logPointEntries) {
      const entryDate =
        entry.recurrence?.type === 'once'
          ? getLocalDateString(entry.recurrence.date)
          : getLocalDateString(entry.dateTime);
      if (!entryDate) continue;
      let keys = loggedKeysByDate.get(entryDate);
      if (!keys) {
        keys = new Set<string>();
        loggedKeysByDate.set(entryDate, keys);
      }
      keys.add(normalizeKey(entry.moment, entry.title));
    }

    const nonDuplicatePlanEntries = planEntries.filter(pe => {
      const peDate =
        pe.recurrence?.type === 'once' ? pe.recurrence.date : getLocalDateString(pe.dateTime);
      const existing = loggedKeysByDate.get(peDate);
      if (!existing) return true;
      return !existing.has(normalizeKey(pe.moment, pe.title));
    });

    const recurringRules = mealLogs.filter(m => m.recurrence && m.recurrence.type !== 'once');

    return resolveWeekMeals({
      weekStart: weekRange.weekStart,
      dayProfiles: weekDayProfiles,
      pointEntries: [...logPointEntries, ...nonDuplicatePlanEntries],
      recurringRules,
    });
  }, [weekDays, currentMealPlan, recipes, hybridFoods, mealLogs, weekRange.weekStart, weekDayProfiles]);

  const resolvedByDate = useMemo(() => {
    const map = new Map(resolvedWeek.map(d => [d.date, d]));
    return map;
  }, [resolvedWeek]);

  const selectedDayProfile: MealDayProfile = weekDayProfiles[selectedDayDate] ?? 'Base';

  const selectedDayTargets = useMemo(() => {
    const adj = computeAdjustedMacroTargets(
      biometrics,
      dayProfileToNutritionDayType(selectedDayProfile)
    );
    return {
      calories: adj.calories,
      protein: adj.protein,
      carbs: adj.carbs,
      fats: adj.fats,
      caloriesDelta: adj.caloriesDelta,
      carbsDeltaG: adj.carbsDeltaG,
    };
  }, [biometrics, selectedDayProfile]);

  const computedWeekDays = useMemo(() => {
    return weekDays.map(d => {
      const dayPlan = currentMealPlan?.days?.[d.dateStr];
      const resolvedDay = resolvedByDate.get(d.dateStr);
      let kcal = 0;
      let p = 0;
      let c = 0;
      let f = 0;
      let mealCount = 0;

      if (dayPlan?.meals) {
        STANDARD_MOMENTS.forEach(momentKey => {
          const slot = dayPlan.meals[momentKey];
          if (slot) {
            kcal += slot.calories || 0;
            p += slot.protein || 0;
            c += slot.carbs || 0;
            f += slot.fats || 0;
            mealCount += 1;
          }
        });
      }

      const dayProfile = weekDayProfiles[d.dateStr] ?? 'Base';
      const resolvedPlannedKcal = resolvedDay?.totals.planned.calories ?? 0;
      const resolvedConsumedKcal = resolvedDay?.totals.consumed.calories ?? 0;
      const resolvedEntryCount = resolvedDay?.entries.length ?? 0;
      const resolvedPlannedCount =
        resolvedDay?.entries.filter(e => e.effectiveStatus === 'planned').length ?? 0;

      return {
        ...d,
        label: d.dayLabel,
        dayFull: d.dayFull,
        type: dayPlan?.dayType || 'Planificación Diaria',
        dayProfile,
        kcal: Math.round(kcal),
        p: Math.round(p * 10) / 10,
        c: Math.round(c * 10) / 10,
        f: Math.round(f * 10) / 10,
        mealCount,
        hasMeals: mealCount > 0 || resolvedEntryCount > 0,
        resolvedPlannedKcal,
        resolvedConsumedKcal,
        resolvedEntryCount,
        resolvedPlannedCount,
      };
    });
  }, [weekDays, currentMealPlan, resolvedByDate, weekDayProfiles]);

  const currentDayInfo = useMemo(() => {
    return computedWeekDays.find(d => d.dateStr === selectedDayDate) || computedWeekDays[0];
  }, [computedWeekDays, selectedDayDate]);

  const currentDayPlan = currentMealPlan?.days?.[selectedDayDate];
  const currentDayResolved = resolvedByDate.get(selectedDayDate);

  const weeklyKpis = useMemo(() => {
    const activeDays = computedWeekDays.filter(d => d.hasMeals);
    const activeDaysCount = activeDays.length;
    const totalKcal = activeDays.reduce((acc, d) => acc + d.kcal, 0);
    const totalP = activeDays.reduce((acc, d) => acc + d.p, 0);

    const avgKcal = activeDaysCount > 0 ? Math.round(totalKcal / activeDaysCount) : 0;
    const avgP = activeDaysCount > 0 ? Math.round((totalP / activeDaysCount) * 10) / 10 : 0;

    let plannedSlotsCount = 0;
    computedWeekDays.forEach(d => {
      plannedSlotsCount += d.mealCount;
    });

    const totalPossibleSlots = 35;
    const coveragePct = Math.min(100, Math.round((plannedSlotsCount / totalPossibleSlots) * 100));

    return {
      avgKcal,
      targetKcal: protocolTargets.calories,
      kcalDelta: avgKcal - protocolTargets.calories,
      avgP,
      targetProtein: protocolTargets.protein,
      plannedSlotsCount,
      totalPossibleSlots,
      coveragePct,
      activeDaysCount,
    };
  }, [computedWeekDays, protocolTargets]);

  const boughtGroceriesCount = groceries.filter(g => g.status === 'completed').length;
  const pendingGroceriesCount = groceries.length - boughtGroceriesCount;
  const groceryPct = groceries.length
    ? Math.round((boughtGroceriesCount / groceries.length) * 100)
    : 0;

  const customRecipesCount = useMemo(
    () => recipes.filter(r => r.isCustom && !r.isBaseTemplate).length,
    [recipes]
  );

  const filteredRecipes = useMemo(() => {
    const q = recipeSearch.trim().toLowerCase();
    return recipes.filter(r => {
      const isCustom = Boolean(r.isCustom && !r.isBaseTemplate);
      if (recipeOriginFilter === 'custom' && !isCustom) return false;
      if (recipeOriginFilter === 'base' && isCustom) return false;
      if (recipeMomentFilter !== 'all' && r.suggestedMoment !== recipeMomentFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        (r.description && r.description.toLowerCase().includes(q)) ||
        r.ingredients.some(i => i.foodName.toLowerCase().includes(q))
      );
    });
  }, [recipes, recipeSearch, recipeMomentFilter, recipeOriginFilter]);

  const handleWeekPrev = () => setActiveWeekStart(shiftWeek(activeWeekStart, -1));
  const handleWeekNext = () => setActiveWeekStart(shiftWeek(activeWeekStart, 1));
  const handleWeekToday = () => {
    const { weekStart } = getWeekStartEnd(getTodayLocalDateString());
    setActiveWeekStart(weekStart);
    setSelectedDayDate(getTodayLocalDateString());
  };

  const handleChangeSelectedDayProfile = async (nextProfile: MealDayProfile) => {
    if (nextProfile === selectedDayProfile) return;
    setIsSavingProfile(true);
    try {
      const nextType = dayProfileToNutritionDayType(nextProfile);
      const ok = await updateDailyLogMeta(selectedDayDate, {
        dayProfile: nextProfile,
        dayType: nextType,
      });
      if (ok) {
        const nextTarget = computeAdjustedMacroTargets(biometrics, nextType);
        showToast(
          `Perfil de ${currentDayInfo.dayLabel}: ${nextProfile} (${nextTarget.calories.toLocaleString('es-ES')} kcal)`,
          'info'
        );
      }
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleClonePreviousWeek = async () => {
    setIsCloningWeek(true);
    try {
      await cloneWeekMealsFromPrevious(activeWeekStart);
    } finally {
      setIsCloningWeek(false);
    }
  };

  const handleSyncGroceriesClick = async () => {
    setIsSyncingGroceries(true);
    try {
      await syncMealPlanToGroceries(currentMealPlan);
    } catch {
      // handled in context
    } finally {
      setIsSyncingGroceries(false);
    }
  };

  const handleLogPlannedMealClick = async (moment: MealMoment, _slot: PlannedMealSlot) => {
    try {
      await logPlannedMeal(selectedDayDate, moment);
      setSelectedDate(selectedDayDate);
    } catch (err: any) {
      showToast(err?.message || 'Error al registrar comida', 'warning');
    }
  };

  const handleLogDayMenuClick = async () => {
    setIsLoggingDayMenu(true);
    try {
      await logDayMenuToDailyLog(selectedDayDate);
    } finally {
      setIsLoggingDayMenu(false);
    }
  };

  const openCopyDayModal = () => {
    const emptyTargets = computedWeekDays
      .filter(d => d.dateStr !== selectedDayDate && !d.hasMeals)
      .map(d => d.dateStr);
    setCopyTargetDates(emptyTargets);
    setIsCopyDayModalOpen(true);
  };

  const toggleCopyTargetDate = (dateStr: string) => {
    setCopyTargetDates(prev =>
      prev.includes(dateStr) ? prev.filter(d => d !== dateStr) : [...prev, dateStr]
    );
  };

  const handleConfirmCopyDay = async () => {
    if (copyTargetDates.length === 0 || isCopyingDayPlan) return;
    setIsCopyingDayPlan(true);
    try {
      const copied = await copyWeeklyPlanDayToDays(selectedDayDate, copyTargetDates);
      if (copied > 0) {
        setIsCopyDayModalOpen(false);
      }
    } finally {
      setIsCopyingDayPlan(false);
    }
  };

  const handleRemoveSlot = async (date: string, moment: MealMoment) => {
    try {
      await removeSlotFromPlan(date, moment);
    } catch {
      // handled in context
    }
  };

  const handleLogRecipeToday = async (recipe: Recipe) => {
    setLoggingRecipeId(recipe.id);
    try {
      await logRecipeToday(recipe.id, 1, recipe.suggestedMoment);
    } finally {
      setLoggingRecipeId(null);
    }
  };

  const handleConfirmDeleteRecipe = async (recipeId: string) => {
    await deleteRecipe(recipeId);
    setConfirmDeleteRecipeId(null);
  };

  const isItemLoggedOnDay = (date: string, moment: MealMoment, title: string) => {
    return mealLogs.some(
      m =>
        getLocalDateString(m.dateTime) === date &&
        m.moment === moment &&
        m.title.trim().toLowerCase() === title.trim().toLowerCase()
    );
  };

  const isSlotFullyLoggedOnDay = (date: string, moment: MealMoment, slot: PlannedMealSlot) => {
    const items = normalizeSlotItems(slot, recipes);
    if (items.length === 0) return false;
    return items.every(item => {
      const details = resolveMealPlanItemDetails(item, recipes, hybridFoods);
      return isItemLoggedOnDay(date, moment, details.title);
    });
  };

  return (
    <div className="px-4 sm:px-6 lg:px-8 py-4 sm:py-6 max-w-6xl mx-auto w-full space-y-5 pb-10">
      {/* =================================================================== */}
      {/* MOBILE EXECUTION VIEW (< md): Horizontal Day Strip + Day Menu + CTA */}
      {/* =================================================================== */}
      <div className="md:hidden space-y-4">
        <header className="flex items-end justify-between gap-2 border-b border-outline-variant/70 pb-3">
          <div>
            <h1 className="font-headline-lg text-2xl font-semibold tracking-tight text-on-surface">
              Menú Semanal
            </h1>
            <p className="text-xs text-on-surface-variant mt-0.5 tabular-nums">
              {weekRange.label}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleWeekPrev}
              aria-label="Semana anterior"
              className="min-h-10 min-w-10 rounded-lg text-on-surface-variant hover:bg-surface-container-low flex items-center justify-center cursor-pointer"
            >
              <span className="material-symbols-outlined text-lg">chevron_left</span>
            </button>
            <button
              type="button"
              onClick={handleWeekNext}
              aria-label="Semana siguiente"
              className="min-h-10 min-w-10 rounded-lg text-on-surface-variant hover:bg-surface-container-low flex items-center justify-center cursor-pointer"
            >
              <span className="material-symbols-outlined text-lg">chevron_right</span>
            </button>
          </div>
        </header>

        {/* Horizontal Day Selector (Lun a Dom) */}
        <div className="flex flex-nowrap overflow-x-auto no-scrollbar gap-1.5 pb-0.5">
          {computedWeekDays.map(d => {
            const isSelected = selectedDayDate === d.dateStr;
            return (
              <button
                key={d.dateStr}
                type="button"
                onClick={() => setSelectedDayDate(d.dateStr)}
                className={`shrink-0 min-w-[78px] min-h-14 px-2.5 py-2 rounded-xl border text-center transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-primary text-on-primary border-primary'
                    : 'bg-surface-container-lowest text-on-surface border-outline-variant hover:border-primary/40'
                }`}
              >
                <span className="block text-xs font-semibold">{d.dayLabel}</span>
                <span
                  className={`block text-[11px] tabular-nums mt-0.5 ${
                    isSelected ? 'text-on-primary/90' : 'text-on-surface-variant'
                  }`}
                >
                  {d.hasMeals ? `${d.kcal} kcal` : '—'}
                </span>
              </button>
            );
          })}
        </div>

        {/* Mobile Day Profile Selector + Clone Previous Week */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center rounded-xl border border-outline-variant/80 bg-surface-container-low divide-x divide-outline-variant/70 overflow-hidden">
            {(['Base', 'Fuerza', 'Fondo'] as MealDayProfile[]).map(profile => {
              const isSelected = selectedDayProfile === profile;
              return (
                <button
                  key={profile}
                  type="button"
                  disabled={isSavingProfile}
                  onClick={() => handleChangeSelectedDayProfile(profile)}
                  className={`min-h-9 px-3 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    isSelected
                      ? 'bg-primary text-on-primary'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {profile}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={isCloningWeek}
              onClick={handleClonePreviousWeek}
              className="min-h-9 px-3 py-1 rounded-xl border border-outline-variant bg-surface-container-low hover:bg-surface-container text-xs font-medium text-on-surface inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-base text-primary">content_copy</span>
              <span>{isCloningWeek ? 'Clonando...' : 'Clonar semana anterior'}</span>
            </button>
            <button
              type="button"
              onClick={() => setIsPrintPreviewOpen(true)}
              className="min-h-9 px-3 py-1 rounded-xl border border-outline-variant bg-surface-container-low hover:bg-surface-container text-xs font-medium text-on-surface inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-base text-on-surface-variant">print</span>
              <span>Imprimir / PDF</span>
            </button>
          </div>
        </div>

        {/* Selected Day Macro Summary + Primary Action */}
        <section className="vc-card rounded-2xl p-4 space-y-3.5">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-on-surface">
                {currentDayInfo.dayFull}
              </h2>
              <p className="text-[11px] text-on-surface-variant tabular-nums">
                Meta {selectedDayProfile}: {selectedDayTargets.calories.toLocaleString('es-ES')} kcal
                {currentDayInfo.resolvedPlannedCount > 0
                  ? ` · Plan: ${currentDayInfo.resolvedPlannedKcal.toLocaleString('es-ES')} kcal`
                  : ''}
              </p>
            </div>
            <span className="text-sm font-bold text-on-surface tabular-nums">
              {currentDayInfo.kcal}{' '}
              <span className="text-xs font-normal text-on-surface-variant">kcal</span>
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 py-2 border-y border-outline-variant/60 text-center tabular-nums">
            <div>
              <span className="block text-[11px] text-on-surface-variant">Proteína</span>
              <span className="text-sm font-semibold text-primary">{currentDayInfo.p}g</span>
            </div>
            <div>
              <span className="block text-[11px] text-on-surface-variant">Carbos</span>
              <span className="text-sm font-semibold text-on-surface">{currentDayInfo.c}g</span>
            </div>
            <div>
              <span className="block text-[11px] text-on-surface-variant">Grasas</span>
              <span className="text-sm font-semibold text-on-surface">{currentDayInfo.f}g</span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogDayMenuClick}
            disabled={isLoggingDayMenu || currentDayInfo.mealCount === 0}
            className="w-full min-h-12 px-4 py-2.5 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45"
          >
            <span className="material-symbols-outlined text-lg">playlist_add_check</span>
            <span>
              {isLoggingDayMenu ? 'Registrando...' : 'Pasar menú al Registro Diario'}
            </span>
          </button>
        </section>

        {/* Clean List of Meals & Assigned Dishes for Selected Day */}
        <section className="vc-card rounded-2xl divide-y divide-outline-variant/80">
          {STANDARD_MOMENTS.map(moment => {
            const slot = currentDayPlan?.meals?.[moment];
            const slotItems = normalizeSlotItems(slot, recipes);

            return (
              <div key={moment} className="p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-on-surface">
                    {MOMENT_LABELS[moment]}
                  </span>
                  {slot && slotItems.length > 0 ? (
                    <span className="text-xs font-medium text-on-surface-variant tabular-nums">
                      {Math.round(slot.calories)} kcal · {Math.round(slot.protein)}g P
                    </span>
                  ) : (
                    <span className="text-xs text-on-surface-variant/70">Sin plato</span>
                  )}
                </div>

                {slot && slotItems.length > 0 && (
                  <ul className="divide-y divide-outline-variant/50">
                    {slotItems.map(item => {
                      const details = resolveMealPlanItemDetails(item, recipes, hybridFoods);
                      return (
                        <li
                          key={item.id}
                          className="py-2 first:pt-0.5 last:pb-0 flex items-baseline justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-on-surface leading-snug">
                              {details.title}
                            </p>
                            <p className="text-[11px] text-on-surface-variant tabular-nums">
                              {details.kind === 'recipe'
                                ? `${details.portions || 1} porc.`
                                : `${details.grams || 100} g`}{' '}
                              · P {details.protein}g · C {details.carbs}g · G {details.fats}g
                            </p>
                          </div>
                          <span className="text-xs font-semibold text-on-surface tabular-nums shrink-0">
                            {details.calories} kcal
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </section>

        {currentDayResolved && currentDayResolved.entries.some(e => e.isRecurringInstance) && (
          <section className="vc-card rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant inline-flex items-center gap-1.5">
                <span className="material-symbols-outlined text-sm text-primary">repeat</span>
                <span>Recurrentes ({selectedDayProfile})</span>
              </h3>
              <span className="text-xs text-on-surface-variant tabular-nums">
                Comido: {currentDayResolved.totals.consumed.calories} kcal
              </span>
            </div>
            <ul className="divide-y divide-outline-variant/50">
              {currentDayResolved.entries
                .filter(e => e.isRecurringInstance)
                .map(r => (
                  <li key={r.entry.id} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                    <span className="text-on-surface truncate">{r.entry.title}</span>
                    <span className="text-on-surface-variant tabular-nums shrink-0">
                      {r.entry.calories} kcal · {r.effectiveStatus === 'planned' ? 'Plan' : 'Comido'}
                    </span>
                  </li>
                ))}
            </ul>
          </section>
        )}

        <p className="text-center text-xs text-on-surface-variant px-2 pb-2">
          Planifica la semana completa y crea recetas nuevas desde la versión Web
        </p>
      </div>

      {/* =================================================================== */}
      {/* DESKTOP PLANNING VIEW (>= md)                                       */}
      {/* =================================================================== */}
      <div className="hidden md:flex flex-col gap-6">
        {/* Desktop Header */}
        <header className="flex flex-col xl:flex-row xl:items-end justify-between gap-4 border-b border-outline-variant/80 pb-4">
          <div className="max-w-2xl">
            <h1 className="font-headline-lg text-3xl font-semibold tracking-tight text-on-surface">
              Plan Semanal y Recetas
            </h1>
            <p className="text-sm text-on-surface-variant mt-1">
              Organiza tus platos de la semana, edita recetas y sincroniza tu lista de compras.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Week Navigator */}
            <div className="flex items-center bg-surface-container-lowest rounded-xl p-1 border border-outline-variant">
              <button
                onClick={handleWeekPrev}
                className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors cursor-pointer"
                title="Semana anterior"
                type="button"
              >
                <span className="material-symbols-outlined text-base">chevron_left</span>
              </button>
              <span className="px-2.5 text-xs font-semibold text-on-surface whitespace-nowrap tabular-nums">
                {weekRange.label}
              </span>
              <button
                onClick={handleWeekNext}
                className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors cursor-pointer"
                title="Semana siguiente"
                type="button"
              >
                <span className="material-symbols-outlined text-base">chevron_right</span>
              </button>
              <button
                onClick={handleWeekToday}
                className="ml-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-surface-container-low hover:bg-surface-container text-on-surface transition-colors cursor-pointer"
                type="button"
              >
                Hoy
              </button>
            </div>

            {/* View Switcher */}
            <div className="flex items-center bg-surface-container-low p-1 rounded-xl border border-outline-variant">
              <button
                type="button"
                onClick={() => setViewMode('detail')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  viewMode === 'detail'
                    ? 'bg-surface-container-lowest text-primary font-semibold'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Día Detallado
              </button>
              <button
                type="button"
                onClick={() => setViewMode('matrix')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  viewMode === 'matrix'
                    ? 'bg-surface-container-lowest text-primary font-semibold'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Matriz Semanal
              </button>
              <button
                type="button"
                onClick={() => setViewMode('recipes')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  viewMode === 'recipes'
                    ? 'bg-surface-container-lowest text-primary font-semibold'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Mis Recetas ({recipes.length})
              </button>
            </div>

            <button
              type="button"
              disabled={isCloningWeek}
              onClick={handleClonePreviousWeek}
              className="min-h-10 flex items-center gap-1.5 px-3.5 py-2 bg-surface-container-low hover:bg-surface-container text-on-surface rounded-xl text-xs font-medium border border-outline-variant transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-base text-primary">content_copy</span>
              <span>{isCloningWeek ? 'Clonando...' : 'Clonar semana anterior'}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsPrintPreviewOpen(true)}
              className="min-h-10 flex items-center gap-1.5 px-3.5 py-2 bg-surface-container-low hover:bg-surface-container text-on-surface rounded-xl text-xs font-medium border border-outline-variant transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-base text-on-surface-variant">print</span>
              <span>Imprimir / PDF</span>
            </button>

            <button
              onClick={() => openRecipeModal()}
              className="min-h-10 flex items-center gap-1.5 px-4 py-2 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              type="button"
            >
              <span className="material-symbols-outlined text-base">add</span>
              <span>Nueva Receta</span>
            </button>
          </div>
        </header>

        {/* Sleek Unified Weekly Summary Strip (no 4 heavy Bento cards) */}
        <section className="vc-card rounded-2xl grid grid-cols-4 divide-x divide-outline-variant/70 tabular-nums">
          <div className="p-4">
            <span className="text-[11px] font-medium uppercase tracking-wider text-on-surface-variant">
              Promedio calórico
            </span>
            <p className="text-xl font-bold text-on-surface mt-1">
              {weeklyKpis.avgKcal.toLocaleString('es-ES')}{' '}
              <span className="text-xs font-normal text-on-surface-variant">
                / {weeklyKpis.targetKcal.toLocaleString('es-ES')} kcal
              </span>
            </p>
          </div>
          <div className="p-4">
            <span className="text-[11px] font-medium uppercase tracking-wider text-on-surface-variant">
              Proteína media
            </span>
            <p className="text-xl font-bold text-on-surface mt-1">
              {weeklyKpis.avgP}g{' '}
              <span className="text-xs font-normal text-on-surface-variant">
                / {weeklyKpis.targetProtein}g
              </span>
            </p>
          </div>
          <div className="p-4">
            <span className="text-[11px] font-medium uppercase tracking-wider text-on-surface-variant">
              Cobertura semanal
            </span>
            <p className="text-xl font-bold text-primary mt-1">
              {weeklyKpis.coveragePct}%{' '}
              <span className="text-xs font-normal text-on-surface-variant">
                ({weeklyKpis.activeDaysCount}/7 días)
              </span>
            </p>
          </div>
          <div className="p-4">
            <span className="text-[11px] font-medium uppercase tracking-wider text-on-surface-variant">
              Lista de compras
            </span>
            <p className="text-xl font-bold text-on-surface mt-1">
              {groceries.length}{' '}
              <span className="text-xs font-normal text-on-surface-variant">
                ({pendingGroceriesCount} pendientes)
              </span>
            </p>
          </div>
        </section>

        {/* Empty Recipe Library Callout */}
        {recipes.length === 0 && viewMode !== 'recipes' && (
          <section className="vc-card rounded-2xl p-5 flex items-center justify-between gap-4 border-dashed">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-xl">menu_book</span>
              </div>
              <div>
                <h2 className="text-sm font-semibold text-on-surface">
                  Tu biblioteca de recetas está vacía
                </h2>
                <p className="text-xs text-on-surface-variant mt-0.5">
                  Crea tus platos habituales para calcular tus macros y armar tu semana.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => openRecipeModal()}
              className="min-h-10 px-4 py-2 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              + Crear receta
            </button>
          </section>
        )}

        {/* Day Selector (Detail & Matrix) */}
        {viewMode !== 'recipes' && (
          <section className="grid grid-cols-7 gap-2">
            {computedWeekDays.map(d => {
              const isSelected = selectedDayDate === d.dateStr;
              return (
                <button
                  key={d.dateStr}
                  type="button"
                  onClick={() => setSelectedDayDate(d.dateStr)}
                  className={`flex flex-col p-3 rounded-xl text-left transition-colors border cursor-pointer ${
                    isSelected
                      ? 'bg-primary text-on-primary border-primary'
                      : 'bg-surface-container-lowest hover:bg-surface-container-low border-outline-variant'
                  }`}
                >
                  <div className="flex items-center justify-between w-full mb-1">
                    <span
                      className={`text-xs font-semibold ${
                        isSelected ? 'text-on-primary' : 'text-on-surface'
                      }`}
                    >
                      {d.dayLabel}
                    </span>
                    {d.isToday && (
                      <span
                        className={`text-[10px] uppercase font-bold tracking-wider px-1.5 py-0.5 rounded ${
                          isSelected
                            ? 'bg-on-primary/20 text-on-primary'
                            : 'bg-primary/15 text-primary'
                        }`}
                      >
                        HOY
                      </span>
                    )}
                  </div>
                  <span
                    className={`text-lg font-bold tabular-nums ${
                      isSelected ? 'text-on-primary' : 'text-on-surface'
                    }`}
                  >
                    {d.kcal > 0 ? d.kcal : d.resolvedConsumedKcal}
                  </span>
                  <span
                    className={`text-[11px] tabular-nums ${
                      isSelected ? 'text-on-primary/85' : 'text-on-surface-variant'
                    }`}
                  >
                    {d.dayProfile}
                    {d.resolvedPlannedCount > 0 ? ` · Plan ${d.resolvedPlannedKcal}` : ''}
                  </span>
                </button>
              );
            })}
          </section>
        )}

        {/* VIEW MODE 1: DAY DETAILED BREAKDOWN */}
        {viewMode === 'detail' && (
          <section className="space-y-5">
            {/* Day Summary & Actions */}
            <div className="vc-card rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <h2 className="text-xl font-semibold text-on-surface">
                    Menú del {currentDayInfo.dayFull}
                  </h2>
                  <p className="text-xs text-on-surface-variant tabular-nums">
                    {currentDayInfo.mealCount} momentos asignados · {currentDayInfo.kcal} kcal · P{' '}
                    {currentDayInfo.p}g · C {currentDayInfo.c}g · G {currentDayInfo.f}g
                    {currentDayInfo.resolvedPlannedCount > 0
                      ? ` · Plan diario: ${currentDayInfo.resolvedPlannedKcal.toLocaleString('es-ES')} kcal`
                      : ''}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <div className="inline-flex items-center rounded-lg border border-outline-variant/80 bg-surface-container-low divide-x divide-outline-variant/70 overflow-hidden">
                      {(['Base', 'Fuerza', 'Fondo'] as MealDayProfile[]).map(profile => {
                        const isSelected = selectedDayProfile === profile;
                        const pTarget = computeAdjustedMacroTargets(
                          biometrics,
                          dayProfileToNutritionDayType(profile)
                        );
                        return (
                          <button
                            key={profile}
                            type="button"
                            disabled={isSavingProfile}
                            onClick={() => handleChangeSelectedDayProfile(profile)}
                            className={`px-3 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                              isSelected
                                ? 'bg-primary text-on-primary'
                                : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'
                            }`}
                          >
                            <span>{profile}</span>
                            <span
                              className={`text-[11px] font-normal tabular-nums ${
                                isSelected ? 'text-on-primary/85' : 'text-on-surface-variant/80'
                              }`}
                            >
                              {pTarget.calories.toLocaleString('es-ES')}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {selectedDayProfile !== 'Base' && (
                      <span className="text-xs font-medium text-primary tabular-nums">
                        {selectedDayProfile === 'Fuerza' ? 'Entreno pesado' : 'Día de fondo'} · +
                        {selectedDayTargets.carbsDeltaG}g C ({selectedDayTargets.caloriesDelta >= 0 ? '+' : ''}
                        {selectedDayTargets.caloriesDelta} kcal)
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleLogDayMenuClick}
                    disabled={isLoggingDayMenu || currentDayInfo.mealCount === 0}
                    className="min-h-10 px-4 py-2 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-base">playlist_add_check</span>
                    <span>
                      {isLoggingDayMenu ? 'Registrando...' : 'Pasar menú al Registro Diario'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={openCopyDayModal}
                    disabled={currentDayInfo.mealCount === 0}
                    className="min-h-10 px-3.5 py-2 bg-surface-container-low hover:bg-surface-container text-on-surface rounded-xl text-xs font-medium border border-outline-variant transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-base text-primary">
                      content_copy
                    </span>
                    <span>Copiar día a...</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('registro-diario')}
                    className="min-h-10 px-3.5 py-2 bg-surface-container-low hover:bg-surface-container text-on-surface rounded-xl text-xs font-medium border border-outline-variant transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-base text-primary">today</span>
                    <span>Registro Diario</span>
                  </button>
                </div>
              </div>

              {/* Clean 4-column macro vs target bars */}
              <div className="grid grid-cols-4 gap-4 pt-3 border-t border-outline-variant/60 tabular-nums">
                {[
                  {
                    label: 'Calorías',
                    val: currentDayInfo.kcal,
                    target: selectedDayTargets.calories,
                    unit: 'kcal',
                    color: 'bg-primary',
                  },
                  {
                    label: 'Proteína',
                    val: currentDayInfo.p,
                    target: selectedDayTargets.protein,
                    unit: 'g',
                    color: 'bg-primary',
                  },
                  {
                    label: 'Carbos',
                    val: currentDayInfo.c,
                    target: selectedDayTargets.carbs,
                    unit: 'g',
                    color: 'bg-tertiary',
                  },
                  {
                    label: 'Grasas',
                    val: currentDayInfo.f,
                    target: selectedDayTargets.fats,
                    unit: 'g',
                    color: 'bg-secondary',
                  },
                ].map(m => {
                  const pct = m.target > 0 ? Math.min(100, Math.round((m.val / m.target) * 100)) : 0;
                  return (
                    <div key={m.label} className="space-y-1.5">
                      <div className="flex items-baseline justify-between text-xs">
                        <span className="font-medium text-on-surface-variant">{m.label}</span>
                        <span className="font-semibold text-on-surface">
                          {m.val} / {m.target} {m.unit}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-surface-container-low overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${m.color}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 5 Moments Clean List with Hairline Dividers */}
            <div className="vc-card rounded-2xl divide-y divide-outline-variant/80">
              {STANDARD_MOMENTS.map(moment => {
                const slot = currentDayPlan?.meals?.[moment];
                const slotItems = normalizeSlotItems(slot, recipes);
                const isLogged = slot ? isSlotFullyLoggedOnDay(selectedDayDate, moment, slot) : false;

                return (
                  <div key={moment} className="p-5 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="material-symbols-outlined text-lg text-primary">
                          {MOMENT_ICONS[moment]}
                        </span>
                        <div>
                          <div className="flex items-baseline gap-2">
                            <h3 className="text-base font-semibold text-on-surface">
                              {MOMENT_LABELS[moment]}
                            </h3>
                            <span className="text-xs text-on-surface-variant tabular-nums">
                              {MOMENT_TIMES[moment]}
                            </span>
                          </div>
                          {slot && slotItems.length > 0 && (
                            <p className="text-xs text-on-surface-variant tabular-nums">
                              {Math.round(slot.calories)} kcal · P {Math.round(slot.protein)}g · C{' '}
                              {Math.round(slot.carbs)}g · G {Math.round(slot.fats)}g
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openAssignModal(selectedDayDate, moment)}
                          className="min-h-9 px-3 py-1.5 rounded-xl border border-outline-variant bg-surface-container-low hover:bg-surface-container text-xs font-semibold text-primary flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-base">add</span>
                          <span>Añadir plato</span>
                        </button>

                        {slot && slotItems.length > 0 && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleLogPlannedMealClick(moment, slot)}
                              disabled={isLogged}
                              className={`min-h-9 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors flex items-center gap-1 ${
                                isLogged
                                  ? 'bg-primary/10 text-primary border border-primary/30 cursor-default'
                                  : 'bg-primary hover:bg-primary-container text-on-primary cursor-pointer'
                              }`}
                            >
                              <span className="material-symbols-outlined text-base">
                                {isLogged ? 'task_alt' : 'check_circle'}
                              </span>
                              <span>{isLogged ? 'Registrada' : 'Registrar'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleRemoveSlot(selectedDayDate, moment)}
                              title="Vaciar horario"
                              aria-label={`Vaciar ${MOMENT_LABELS[moment]}`}
                              className="min-h-9 min-w-9 rounded-xl text-on-surface-variant hover:text-error hover:bg-error-container/25 flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-base">delete</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {!slot || slotItems.length === 0 ? (
                      <p className="text-xs text-on-surface-variant/80">
                        Sin plato o alimento asignado en este horario.
                      </p>
                    ) : (
                      <div className="divide-y divide-outline-variant/50 pl-7">
                        {slotItems.map(item => {
                          const details = resolveMealPlanItemDetails(item, recipes, hybridFoods);
                          const itemLogged = isItemLoggedOnDay(
                            selectedDayDate,
                            moment,
                            details.title
                          );

                          return (
                            <div
                              key={item.id}
                              className="py-2.5 flex items-center justify-between gap-4"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-baseline gap-2">
                                  <span className="text-sm font-semibold text-on-surface">
                                    {details.title}
                                  </span>
                                  {details.recipe && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openRecipeModal({
                                          mode: details.recipe!.isCustom ? 'edit' : 'clone',
                                          recipe: details.recipe!,
                                        })
                                      }
                                      className="text-xs font-medium text-primary hover:underline cursor-pointer"
                                    >
                                      {details.recipe.isCustom ? 'Editar receta' : 'Clonar receta'}
                                    </button>
                                  )}
                                </div>
                                <p className="text-xs text-on-surface-variant tabular-nums">
                                  {details.calories} kcal · P {details.protein}g · C {details.carbs}g
                                  · G {details.fats}g{itemLogged ? ' · Registrado' : ''}
                                </p>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                {details.kind === 'recipe' ? (
                                  <div className="inline-flex items-center gap-1 bg-surface-container-low border border-outline-variant/70 rounded-lg px-1.5 py-0.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateMealSlotItem(selectedDayDate, moment, item.id, {
                                          portions: Math.max(0.5, (details.portions || 1) - 0.5),
                                        })
                                      }
                                      disabled={(details.portions || 1) <= 0.5}
                                      className="w-7 h-7 rounded-md hover:bg-surface-container text-on-surface font-bold text-sm flex items-center justify-center cursor-pointer disabled:opacity-40"
                                      aria-label="Reducir porción"
                                    >
                                      -
                                    </button>
                                    <span className="px-2 text-xs font-semibold text-on-surface tabular-nums whitespace-nowrap">
                                      {details.portions || 1} porc.
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateMealSlotItem(selectedDayDate, moment, item.id, {
                                          portions: Math.min(20, (details.portions || 1) + 0.5),
                                        })
                                      }
                                      className="w-7 h-7 rounded-md hover:bg-surface-container text-on-surface font-bold text-sm flex items-center justify-center cursor-pointer"
                                      aria-label="Aumentar porción"
                                    >
                                      +
                                    </button>
                                  </div>
                                ) : (
                                  <div className="inline-flex items-center gap-1 bg-surface-container-low border border-outline-variant/70 rounded-lg px-1.5 py-0.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateMealSlotItem(selectedDayDate, moment, item.id, {
                                          grams: Math.max(10, (details.grams || 100) - 25),
                                        })
                                      }
                                      disabled={(details.grams || 100) <= 10}
                                      className="w-7 h-7 rounded-md hover:bg-surface-container text-on-surface font-bold text-sm flex items-center justify-center cursor-pointer disabled:opacity-40"
                                      aria-label="Reducir gramos"
                                    >
                                      -
                                    </button>
                                    <span className="px-2 text-xs font-semibold text-on-surface tabular-nums whitespace-nowrap">
                                      {details.grams || 100} g
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateMealSlotItem(selectedDayDate, moment, item.id, {
                                          grams: Math.min(5000, (details.grams || 100) + 25),
                                        })
                                      }
                                      className="w-7 h-7 rounded-md hover:bg-surface-container text-on-surface font-bold text-sm flex items-center justify-center cursor-pointer"
                                      aria-label="Aumentar gramos"
                                    >
                                      +
                                    </button>
                                  </div>
                                )}

                                <button
                                  type="button"
                                  onClick={() =>
                                    removeMealSlotItem(selectedDayDate, moment, item.id)
                                  }
                                  className="w-8 h-8 rounded-lg text-on-surface-variant hover:text-error hover:bg-error-container/25 transition-colors flex items-center justify-center cursor-pointer"
                                  title={`Quitar ${details.title}`}
                                  aria-label={`Quitar ${details.title}`}
                                >
                                  <span className="material-symbols-outlined text-base">close</span>
                                </button>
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
          </section>
        )}

        {/* VIEW MODE 2: WEEKLY MATRIX */}
        {viewMode === 'matrix' && (
          <section className="vc-card p-5 rounded-2xl overflow-x-auto">
            <div className="min-w-[880px] space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-outline-variant/70">
                <div>
                  <h3 className="text-base font-semibold text-on-surface">
                    Matriz Semanal (Lunes a Domingo)
                  </h3>
                  <p className="text-xs text-on-surface-variant">
                    Haz clic en cualquier celda para asignar recetas o alimentos al menú semanal.
                  </p>
                </div>
                <span className="text-xs text-primary font-semibold tabular-nums">
                  {weeklyKpis.plannedSlotsCount} / {weeklyKpis.totalPossibleSlots} tomas
                </span>
              </div>

              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-outline-variant/70">
                    <th className="p-2 text-xs uppercase font-semibold text-on-surface-variant w-28">
                      Momento
                    </th>
                    {computedWeekDays.map(d => (
                      <th
                        key={d.dateStr}
                        className={`p-2 text-center text-xs uppercase font-semibold cursor-pointer ${
                          selectedDayDate === d.dateStr
                            ? 'text-primary bg-primary/5 rounded-t-lg'
                            : 'text-on-surface'
                        }`}
                        onClick={() => {
                          setSelectedDayDate(d.dateStr);
                          setViewMode('detail');
                        }}
                      >
                        <div>{d.dayLabel}</div>
                        <div className="text-[11px] font-normal text-on-surface-variant tabular-nums">
                          {d.kcal} kcal
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/50">
                  {STANDARD_MOMENTS.map(moment => (
                    <tr key={moment}>
                      <td className="p-2 text-xs font-semibold uppercase text-on-surface-variant">
                        <div className="flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-sm text-primary">
                            {MOMENT_ICONS[moment]}
                          </span>
                          <span>{MOMENT_LABELS[moment]}</span>
                        </div>
                      </td>
                      {computedWeekDays.map(d => {
                        const slot = currentMealPlan?.days?.[d.dateStr]?.meals?.[moment];
                        const cellItems = normalizeSlotItems(slot, recipes);
                        return (
                          <td key={d.dateStr} className="p-1.5 text-center align-top">
                            {slot && cellItems.length > 0 ? (
                              <div className="w-full p-2 rounded-xl bg-surface-container-low border border-outline-variant/70 text-left flex flex-col gap-1 group">
                                <button
                                  type="button"
                                  onClick={() => openAssignModal(d.dateStr, moment, slot.recipeId)}
                                  className="w-full text-left cursor-pointer"
                                  title={slot.recipeName}
                                >
                                  <span className="text-xs font-semibold text-on-surface block truncate group-hover:text-primary">
                                    {slot.recipeName}
                                  </span>
                                  <span className="text-[11px] text-on-surface-variant block mt-0.5 tabular-nums">
                                    {Math.round(slot.calories)} kcal · {Math.round(slot.protein)}g P
                                    {cellItems.length > 1 ? ` · ${cellItems.length} ítems` : ''}
                                  </span>
                                </button>
                                <div className="flex items-center justify-between gap-1 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() => openAssignModal(d.dateStr, moment)}
                                    className="text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                                  >
                                    + Añadir
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveSlot(d.dateStr, moment)}
                                    className="text-[11px] font-medium text-on-surface-variant hover:text-error cursor-pointer"
                                  >
                                    Vaciar
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openAssignModal(d.dateStr, moment)}
                                className="w-full py-3 px-1 rounded-xl border border-dashed border-outline-variant text-on-surface-variant hover:text-primary hover:border-primary/50 text-[11px] font-medium transition-colors cursor-pointer"
                              >
                                + Asignar
                              </button>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* VIEW MODE 3: RECIPE BUILDER & MANAGER */}
        {viewMode === 'recipes' && (
          <section className="space-y-4">
            {recipes.length === 0 ? (
              <div className="vc-card rounded-2xl p-10 border-dashed text-center flex flex-col items-center gap-3">
                <span className="material-symbols-outlined text-3xl text-primary">menu_book</span>
                <h3 className="text-base font-semibold text-on-surface">
                  Tu biblioteca de recetas está vacía
                </h3>
                <p className="text-xs text-on-surface-variant max-w-md">
                  Crea tus platos habituales para calcular sus macros y armar tu semana.
                </p>
                <button
                  type="button"
                  onClick={() => openRecipeModal()}
                  className="min-h-10 px-4 py-2 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-xs font-semibold cursor-pointer"
                >
                  + Crear mi primera receta
                </button>
              </div>
            ) : (
              <>
                <div className="vc-card p-4 rounded-2xl flex items-center justify-between gap-3">
                  <div className="relative flex-1 max-w-md">
                    <span className="material-symbols-outlined text-base text-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2">
                      search
                    </span>
                    <input
                      type="text"
                      value={recipeSearch}
                      onChange={e => setRecipeSearch(e.target.value)}
                      placeholder="Buscar receta o ingrediente..."
                      className="w-full min-h-10 pl-9 pr-3 py-1.5 rounded-xl bg-surface border border-outline-variant text-sm text-on-surface focus:outline-none focus:border-primary"
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    {recipes.some(r => r.isBaseTemplate) && (
                      <div className="inline-flex bg-surface-container-low p-1 rounded-xl border border-outline-variant">
                        {(
                          [
                            { id: 'all', label: 'Todas' },
                            { id: 'custom', label: `Propias (${customRecipesCount})` },
                            { id: 'base', label: 'Base' },
                          ] as const
                        ).map(item => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setRecipeOriginFilter(item.id)}
                            className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                              recipeOriginFilter === item.id
                                ? 'bg-surface-container-lowest text-primary'
                                : 'text-on-surface-variant hover:text-on-surface'
                            }`}
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    )}

                    <select
                      value={recipeMomentFilter}
                      onChange={e => setRecipeMomentFilter(e.target.value as MealMoment | 'all')}
                      className="min-h-10 px-3 py-1.5 rounded-xl bg-surface border border-outline-variant text-xs font-semibold text-on-surface focus:outline-none focus:border-primary"
                    >
                      <option value="all">Todos los momentos</option>
                      {STANDARD_MOMENTS.map(m => (
                        <option key={m} value={m}>
                          {MOMENT_LABELS[m]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {filteredRecipes.length === 0 ? (
                  <div className="vc-card rounded-2xl p-8 text-center space-y-3">
                    <h3 className="text-base font-semibold text-on-surface">
                      No hay recetas que coincidan con tu filtro
                    </h3>
                    <div className="flex items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setRecipeSearch('');
                          setRecipeMomentFilter('all');
                          setRecipeOriginFilter('all');
                        }}
                        className="min-h-10 px-4 py-2 bg-surface-container-low text-on-surface rounded-xl text-xs font-semibold cursor-pointer"
                      >
                        Limpiar filtros
                      </button>
                      <button
                        type="button"
                        onClick={() => openRecipeModal()}
                        className="min-h-10 px-4 py-2 bg-primary text-on-primary rounded-xl text-xs font-semibold cursor-pointer"
                      >
                        + Nueva Receta
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="vc-card rounded-2xl divide-y divide-outline-variant/80">
                    {filteredRecipes.map(recipe => {
                      const isCustom = Boolean(recipe.isCustom && !recipe.isBaseTemplate);
                      const servings = Math.max(1, recipe.servings || 1);
                      const perServingKcal = Math.round(
                        (recipe.totalNutrients.calories || 0) / servings
                      );
                      const perServingP =
                        Math.round(((recipe.totalNutrients.protein || 0) / servings) * 10) / 10;
                      const perServingC =
                        Math.round(((recipe.totalNutrients.carbs || 0) / servings) * 10) / 10;
                      const perServingG =
                        Math.round(((recipe.totalNutrients.fats || 0) / servings) * 10) / 10;
                      const isConfirmingDelete = confirmDeleteRecipeId === recipe.id;

                      return (
                        <div
                          key={recipe.id}
                          className="p-4 sm:p-5 flex items-center justify-between gap-4"
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-semibold text-primary uppercase tracking-wider">
                                {isCustom ? 'Propia' : 'Base'} ·{' '}
                                {MOMENT_LABELS[recipe.suggestedMoment]}
                              </span>
                              <span className="text-on-surface-variant tabular-nums">
                                · {servings} {servings === 1 ? 'porc.' : 'porc.'} ·{' '}
                                {recipe.prepTimeMinutes || 15} min
                              </span>
                            </div>
                            <h3 className="text-base font-semibold text-on-surface">
                              {recipe.name}
                            </h3>
                            <p className="text-xs text-on-surface-variant tabular-nums">
                              <strong className="text-on-surface">{perServingKcal} kcal</strong> · P{' '}
                              {perServingP}g · C {perServingC}g · G {perServingG}g por porción ·{' '}
                              {recipe.ingredients.length} ingredientes
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={loggingRecipeId === recipe.id}
                              onClick={() => handleLogRecipeToday(recipe)}
                              className="min-h-9 px-3 py-1.5 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                            >
                              {loggingRecipeId === recipe.id ? 'Registrando...' : 'Registrar hoy'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                openAssignModal(
                                  selectedDayDate,
                                  recipe.suggestedMoment,
                                  recipe.id
                                )
                              }
                              className="min-h-9 px-3 py-1.5 bg-surface-container-low hover:bg-surface-container border border-outline-variant text-on-surface rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap"
                            >
                              Asignar
                            </button>

                            {isCustom ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openRecipeModal({ mode: 'edit', recipe })}
                                  className="min-h-9 px-3 py-1.5 bg-surface-container-low hover:bg-surface-container border border-outline-variant text-on-surface rounded-xl text-xs font-medium cursor-pointer"
                                >
                                  Editar
                                </button>
                                {isConfirmingDelete ? (
                                  <button
                                    type="button"
                                    onClick={() => handleConfirmDeleteRecipe(recipe.id)}
                                    className="min-h-9 px-3 py-1.5 bg-error text-on-error rounded-xl text-xs font-semibold cursor-pointer"
                                  >
                                    Confirmar
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteRecipeId(recipe.id)}
                                    className="min-h-9 min-w-9 text-on-surface-variant hover:text-error hover:bg-error-container/25 rounded-xl flex items-center justify-center cursor-pointer"
                                    title="Eliminar receta"
                                  >
                                    <span className="material-symbols-outlined text-base">
                                      delete
                                    </span>
                                  </button>
                                )}
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openRecipeModal({ mode: 'clone', recipe })}
                                className="min-h-9 px-3 py-1.5 bg-surface-container-low hover:bg-surface-container border border-outline-variant text-on-surface rounded-xl text-xs font-medium cursor-pointer"
                              >
                                Clonar
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* Bottom Planning Utilities (Desktop >= md) */}
        <section className="vc-card rounded-2xl p-5 grid grid-cols-3 gap-6 items-center">
          <div className="col-span-2 flex items-center justify-between gap-4 pr-6 border-r border-outline-variant/70">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-lg text-primary">receipt_long</span>
                <h3 className="text-sm font-semibold text-on-surface">
                  Despensa y Lista de Compras
                </h3>
                <span className="text-xs text-primary font-semibold tabular-nums">
                  {groceryPct}%
                </span>
              </div>
              <p className="text-xs text-on-surface-variant tabular-nums">
                {boughtGroceriesCount} adquiridos · {pendingGroceriesCount} pendientes esta semana.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={handleSyncGroceriesClick}
                disabled={isSyncingGroceries}
                className="min-h-10 px-3.5 py-2 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                type="button"
              >
                <span
                  className={`material-symbols-outlined text-base ${
                    isSyncingGroceries ? 'animate-spin' : ''
                  }`}
                >
                  sync
                </span>
                <span>{isSyncingGroceries ? 'Sincronizando...' : 'Sincronizar lista'}</span>
              </button>
              <button
                onClick={() => navigate('lista-de-compras')}
                className="min-h-10 px-3.5 py-2 bg-surface-container-low hover:bg-surface-container border border-outline-variant text-on-surface rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap"
                type="button"
              >
                Abrir Lista
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h4 className="text-sm font-semibold text-on-surface">Equivalencias</h4>
              <p className="text-xs text-on-surface-variant tabular-nums">
                {hybridFoods.length} alimentos disponibles
              </p>
            </div>
            <button
              onClick={() => setIsSubstitutionModalOpen(true)}
              className="min-h-10 px-3.5 py-2 bg-surface-container-low hover:bg-surface-container border border-outline-variant text-on-surface rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer shrink-0"
              type="button"
            >
              <span className="material-symbols-outlined text-base text-primary">swap_horiz</span>
              <span>Calcular</span>
            </button>
          </div>
        </section>
      </div>

      <FoodSubstitutionModal
        isOpen={isSubstitutionModalOpen}
        onClose={() => setIsSubstitutionModalOpen(false)}
        mode="daily-log"
      />

      {isCopyDayModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4 animate-in fade-in duration-150"
          role="dialog"
          aria-modal="true"
          aria-labelledby="copy-week-day-title"
        >
          <div className="bg-surface-container-lowest w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-outline-variant overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-5 py-4 border-b border-outline-variant/80 flex items-center justify-between gap-3">
              <div>
                <h2 id="copy-week-day-title" className="text-base font-bold text-on-surface">
                  Copiar menú a otros días
                </h2>
                <p className="text-xs text-on-surface-variant tabular-nums">
                  Origen: {currentDayInfo.dayFull} ({currentDayInfo.mealCount} momentos ·{' '}
                  {currentDayInfo.kcal} kcal)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCopyDayModalOpen(false)}
                className="min-h-10 min-w-10 rounded-lg text-on-surface-variant hover:bg-surface-container-low flex items-center justify-center cursor-pointer"
                aria-label="Cerrar"
              >
                <span className="material-symbols-outlined text-xl">close</span>
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-on-surface-variant uppercase tracking-wider">
                  Días de destino
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setCopyTargetDates(
                        computedWeekDays
                          .filter(d => d.dateStr !== selectedDayDate && !d.hasMeals)
                          .map(d => d.dateStr)
                      )
                    }
                    className="font-semibold text-primary hover:underline cursor-pointer"
                  >
                    Solo vacíos
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setCopyTargetDates(
                        computedWeekDays
                          .filter(d => d.dateStr !== selectedDayDate)
                          .map(d => d.dateStr)
                      )
                    }
                    className="font-semibold text-primary hover:underline cursor-pointer"
                  >
                    Todos
                  </button>
                </div>
              </div>

              <div className="divide-y divide-outline-variant/60">
                {computedWeekDays
                  .filter(d => d.dateStr !== selectedDayDate)
                  .map(day => {
                    const checked = copyTargetDates.includes(day.dateStr);
                    return (
                      <button
                        key={day.dateStr}
                        type="button"
                        onClick={() => toggleCopyTargetDate(day.dateStr)}
                        className="w-full min-h-11 py-2.5 text-left flex items-center justify-between gap-2 hover:bg-surface-container-low/50 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`material-symbols-outlined text-lg shrink-0 ${
                              checked ? 'text-primary' : 'text-on-surface-variant'
                            }`}
                          >
                            {checked ? 'check_box' : 'check_box_outline_blank'}
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-on-surface truncate">
                              {day.dayFull}
                            </p>
                            <p className="text-xs text-on-surface-variant tabular-nums">
                              {day.hasMeals
                                ? `Ya tiene ${day.kcal} kcal · se reemplazará`
                                : 'Día sin comidas asignadas'}
                            </p>
                          </div>
                        </div>
                      </button>
                    );
                  })}
              </div>
            </div>

            <div className="px-5 py-4 border-t border-outline-variant/80 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsCopyDayModalOpen(false)}
                className="min-h-10 px-4 py-2 rounded-xl bg-surface-container-low hover:bg-surface-container text-xs font-semibold text-on-surface cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={copyTargetDates.length === 0 || isCopyingDayPlan}
                onClick={handleConfirmCopyDay}
                className="min-h-10 px-4 py-2 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {isCopyingDayPlan
                  ? 'Copiando...'
                  : `Copiar a ${copyTargetDates.length} ${copyTargetDates.length === 1 ? 'día' : 'días'}`}
              </button>
            </div>
          </div>
        </div>
      )}

      <WeeklyMenuPrintView
        isOpen={isPrintPreviewOpen}
        onClose={() => setIsPrintPreviewOpen(false)}
        resolvedWeek={printResolvedWeek}
        weekLabel={weekRange.label}
        biometrics={biometrics}
      />
    </div>
  );
};
