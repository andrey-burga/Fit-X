import React, { useState, useMemo, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { MealMoment } from '../types';
import { PlannedMealSlot, Recipe } from '../types/nutrition';
import { NUTRITION_CATALOG } from '../data/nutritionCatalog';
import {
  getWeekDays,
  getWeekStartEnd,
  shiftWeek,
  getLocalDateString,
  getTodayLocalDateString,
} from '../services/dateUtils';
import { FoodSubstitutionModal } from '../components/modals/FoodSubstitutionModal';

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
    removeSlotFromPlan,
    deleteRecipe,
    logPlannedMeal,
    logRecipeToday,
    logDayMenuToDailyLog,
    syncMealPlanToGroceries,
    biometrics,
    hasBiometricsConfigured,
    mealLogs,
    setSelectedDate,
  } = useApp();

  const [isSubstitutionModalOpen, setIsSubstitutionModalOpen] = useState(false);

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

  // Selected Day defaults to real local today
  const [selectedDayDate, setSelectedDayDate] = useState<string>(() => getTodayLocalDateString());

  // Synchronize selected day when week changes if not present
  useEffect(() => {
    const exists = weekDays.some(d => d.dateStr === selectedDayDate);
    if (!exists) {
      const todayMatch = weekDays.find(d => d.isToday);
      setSelectedDayDate(todayMatch ? todayMatch.dateStr : weekDays[0].dateStr);
    }
  }, [weekDays, selectedDayDate]);

  // Protocolo Nutricional targets (real biometrics or consistent fallback)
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

  // Day data computed from current weekly meal plan
  const computedWeekDays = useMemo(() => {
    return weekDays.map(d => {
      const dayPlan = currentMealPlan?.days?.[d.dateStr];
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

      return {
        ...d,
        label: d.dayLabel,
        dayFull: d.dayFull,
        type: dayPlan?.dayType || 'Planificación Diaria',
        kcal: Math.round(kcal),
        p: Math.round(p * 10) / 10,
        c: Math.round(c * 10) / 10,
        f: Math.round(f * 10) / 10,
        mealCount,
        hasMeals: mealCount > 0,
      };
    });
  }, [weekDays, currentMealPlan]);

  const currentDayInfo = useMemo(() => {
    return computedWeekDays.find(d => d.dateStr === selectedDayDate) || computedWeekDays[0];
  }, [computedWeekDays, selectedDayDate]);

  const currentDayPlan = currentMealPlan?.days?.[selectedDayDate];

  // Weekly Balance Aggregations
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

    const totalPossibleSlots = 35; // 7 días * 5 momentos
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

  // Groceries real metrics (no static fallback)
  const boughtGroceriesCount = groceries.filter(g => g.status === 'completed').length;
  const pendingGroceriesCount = groceries.length - boughtGroceriesCount;
  const groceryPct = groceries.length
    ? Math.round((boughtGroceriesCount / groceries.length) * 100)
    : 0;

  // Filtered Recipe Library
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

  const handleWeekPrev = () => {
    const prevStart = shiftWeek(activeWeekStart, -1);
    setActiveWeekStart(prevStart);
  };

  const handleWeekNext = () => {
    const nextStart = shiftWeek(activeWeekStart, 1);
    setActiveWeekStart(nextStart);
  };

  const handleWeekToday = () => {
    const { weekStart } = getWeekStartEnd(getTodayLocalDateString());
    setActiveWeekStart(weekStart);
    setSelectedDayDate(getTodayLocalDateString());
  };

  const handleSyncGroceriesClick = async () => {
    setIsSyncingGroceries(true);
    try {
      await syncMealPlanToGroceries(currentMealPlan);
    } catch {
      // toast handled by AppContext
    } finally {
      setIsSyncingGroceries(false);
    }
  };

  const handleLogPlannedMealClick = async (moment: MealMoment, slot: PlannedMealSlot) => {
    try {
      await logPlannedMeal(selectedDayDate, moment, slot.recipeId);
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

  const handleRemoveSlot = async (date: string, moment: MealMoment) => {
    try {
      await removeSlotFromPlan(date, moment);
    } catch {
      // toast handled by AppContext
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

  // Helper to test if a moment was already logged on this day
  const isMomentLoggedOnDay = (date: string, moment: MealMoment, title?: string) => {
    return mealLogs.some(
      m =>
        getLocalDateString(m.dateTime) === date &&
        m.moment === moment &&
        (!title || m.title.trim().toLowerCase() === title.trim().toLowerCase())
    );
  };

  // Helper for daily target vs planned progress bar
  const renderMacroComparison = (
    label: string,
    planned: number,
    target: number,
    unit: string,
    barColorClass: string
  ) => {
    const pct = target > 0 ? Math.min(100, Math.round((planned / target) * 100)) : 0;
    const delta = Math.round((planned - target) * 10) / 10;
    return (
      <div className="bg-surface-container-low/70 rounded-xl p-3 border border-surface-container/60 flex flex-col gap-1.5 tabular-nums">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-on-surface-variant uppercase tracking-wider">
            {label}
          </span>
          <span className="font-code-data font-semibold text-on-surface">
            {planned} / {target} {unit}
          </span>
        </div>
        <div className="w-full h-1.5 rounded-full bg-surface-container overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${barColorClass}`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <span className="text-[11px] font-code-data text-on-surface-variant">
          {delta === 0
            ? 'Exacto en meta'
            : delta > 0
              ? `+${delta} ${unit} sobre meta`
              : `${delta} ${unit} vs protocolo`}
        </span>
      </div>
    );
  };

  return (
    <div className="p-4 sm:p-gutter-desktop flex flex-col gap-space-xl max-w-[1440px] mx-auto w-full animate-in fade-in duration-150">
      {/* Page Header & Global Menu Controls */}
      <section className="flex flex-col xl:flex-row xl:items-end justify-between gap-space-lg">
        <div className="flex flex-col gap-space-xs max-w-2xl">
          <p className="font-label-sm text-label-sm text-primary uppercase tracking-wider font-semibold">
            Nutrición · Plan Semanal &amp; Recetas · {recipes.length} recetas ({customRecipesCount} propias)
          </p>
          <h1 className="font-headline-lg text-headline-lg text-on-surface font-semibold tracking-tight">
            Plan Semanal y Biblioteca de Recetas
          </h1>
          <p className="font-body-md text-body-md text-on-surface-variant">
            Diseña tus recetas con catálogo USDA o valores manuales, organiza tu menú de lunes a domingo y sincroniza tu despensa en Neon DB.
          </p>
        </div>

        {/* Controls Matrix */}
        <div className="flex flex-wrap items-center gap-space-sm">
          {/* Week Navigator */}
          <div className="flex items-center bg-surface-container-lowest rounded-xl p-1 shadow-xs border border-surface-container/60">
            <button
              onClick={handleWeekPrev}
              className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors cursor-pointer"
              title="Semana anterior"
              type="button"
            >
              <span className="material-symbols-outlined text-base">chevron_left</span>
            </button>
            <div className="px-space-sm flex items-center gap-space-xs">
              <span className="material-symbols-outlined text-base text-primary">calendar_month</span>
              <span className="font-label-md text-label-md text-on-surface font-semibold whitespace-nowrap tabular-nums">
                {weekRange.label}
              </span>
            </div>
            <button
              onClick={handleWeekNext}
              className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors cursor-pointer"
              title="Semana siguiente"
              type="button"
            >
              <span className="material-symbols-outlined text-base">chevron_right</span>
            </button>
            <button
              onClick={handleWeekToday}
              className="ml-1 px-space-sm py-1 rounded-lg text-label-sm font-label-sm font-semibold bg-surface-container-high hover:bg-surface-container-highest text-on-surface transition-colors cursor-pointer whitespace-nowrap"
              type="button"
            >
              Hoy
            </button>
          </div>

          {/* 3-Tab View Switcher */}
          <div className="flex items-center bg-surface-container-lowest p-1 rounded-xl shadow-xs border border-surface-container/60">
            <button
              type="button"
              onClick={() => setViewMode('detail')}
              className={`px-space-md py-1.5 rounded-lg text-label-md font-label-md font-medium transition-all cursor-pointer whitespace-nowrap ${
                viewMode === 'detail'
                  ? 'bg-primary text-on-primary shadow-xs font-semibold'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Día Detallado
            </button>
            <button
              type="button"
              onClick={() => setViewMode('matrix')}
              className={`px-space-md py-1.5 rounded-lg text-label-md font-label-md font-medium transition-all cursor-pointer whitespace-nowrap ${
                viewMode === 'matrix'
                  ? 'bg-primary text-on-primary shadow-xs font-semibold'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Matriz Semanal
            </button>
            <button
              type="button"
              onClick={() => setViewMode('recipes')}
              className={`px-space-md py-1.5 rounded-lg text-label-md font-label-md font-medium transition-all cursor-pointer whitespace-nowrap ${
                viewMode === 'recipes'
                  ? 'bg-primary text-on-primary shadow-xs font-semibold'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Mis Recetas ({recipes.length})
            </button>
          </div>

          {/* Primary Create Recipe CTA */}
          <button
            onClick={() => openRecipeModal()}
            className="flex items-center gap-space-xs px-space-md py-2 bg-primary hover:bg-primary-container text-on-primary rounded-xl font-label-md text-label-md font-semibold shadow-sm transition-all cursor-pointer whitespace-nowrap shrink-0"
            type="button"
          >
            <span className="material-symbols-outlined text-base">add_circle</span>
            <span>+ Nueva Receta</span>
          </button>
        </div>
      </section>

      {/* Weekly Balance KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-desktop">
        {/* KPI 1: Promedio Calórico */}
        <div className="bg-surface-container-lowest p-space-lg rounded-xl shadow-xs border border-surface-container/50 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
              Promedio Calórico Planificado
            </span>
            <span className="material-symbols-outlined text-lg text-primary">local_fire_department</span>
          </div>
          <div className="my-space-sm flex items-baseline gap-space-xs tabular-nums">
            <span className="font-metric-xl text-metric-xl text-on-surface font-bold tracking-tight">
              {weeklyKpis.avgKcal.toLocaleString('es-ES')}
            </span>
            <span className="font-label-md text-label-md text-on-surface-variant">
              / {weeklyKpis.targetKcal.toLocaleString('es-ES')} kcal
            </span>
          </div>
          <div className="flex items-center justify-between">
            <div className="w-full bg-surface-container-high h-1.5 rounded-full overflow-hidden mr-space-sm">
              <div
                className="bg-primary h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.min(100, Math.round((weeklyKpis.avgKcal / (weeklyKpis.targetKcal || 1)) * 100))}%`,
                }}
              />
            </div>
            <span
              className={`font-code-data text-code-data font-semibold whitespace-nowrap tabular-nums ${
                Math.abs(weeklyKpis.kcalDelta) <= 150 ? 'text-primary' : 'text-on-surface-variant'
              }`}
            >
              {weeklyKpis.kcalDelta >= 0 ? `+${weeklyKpis.kcalDelta}` : `${weeklyKpis.kcalDelta}`} kcal
            </span>
          </div>
        </div>

        {/* KPI 2: Proteínas Promedio */}
        <div className="bg-surface-container-lowest p-space-lg rounded-xl shadow-xs border border-surface-container/50 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
              Proteínas Promedio
            </span>
            <span className="material-symbols-outlined text-lg text-tertiary">fitness_center</span>
          </div>
          <div className="my-space-sm flex items-baseline gap-space-xs tabular-nums">
            <span className="font-metric-xl text-metric-xl text-on-surface font-bold tracking-tight">
              {weeklyKpis.avgP}
            </span>
            <span className="font-label-md text-label-md text-on-surface-variant">
              g / día (meta: {weeklyKpis.targetProtein}g)
            </span>
          </div>
          <div className="flex items-center gap-space-xs text-on-surface-variant font-label-sm text-label-sm">
            <span className="material-symbols-outlined text-sm text-primary">check_circle</span>
            <span>
              {weeklyKpis.avgP >= weeklyKpis.targetProtein * 0.9
                ? 'Alineado al protocolo proteico'
                : 'Ajusta porciones para cubrir meta'}
            </span>
          </div>
        </div>

        {/* KPI 3: Cobertura del Menú */}
        <div className="bg-surface-container-lowest p-space-lg rounded-xl shadow-xs border border-surface-container/50 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
              Cobertura Semanal
            </span>
            <span className="material-symbols-outlined text-lg text-primary">task_alt</span>
          </div>
          <div className="my-space-sm flex items-baseline gap-space-xs tabular-nums">
            <span className="font-metric-xl text-metric-xl text-primary font-bold tracking-tight">
              {weeklyKpis.coveragePct}%
            </span>
            <span className="font-label-md text-label-md text-on-surface-variant">asignado</span>
          </div>
          <div className="flex items-center justify-between text-label-sm font-label-sm text-on-surface-variant tabular-nums">
            <span>{weeklyKpis.plannedSlotsCount} tomas planificadas</span>
            <span className="font-code-data text-code-data text-on-surface font-semibold">
              {weeklyKpis.activeDaysCount}/7 días
            </span>
          </div>
        </div>

        {/* KPI 4: Lista de Compras */}
        <div className="bg-surface-container-lowest p-space-lg rounded-xl shadow-xs border border-surface-container/50 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
              Lista de Compras
            </span>
            <span className="material-symbols-outlined text-lg text-secondary">shopping_basket</span>
          </div>
          <div className="my-space-sm flex items-baseline gap-space-xs tabular-nums">
            <span className="font-metric-xl text-metric-xl text-on-surface font-bold tracking-tight">
              {groceries.length}
            </span>
            <span className="font-label-md text-label-md text-on-surface-variant">insumos totales</span>
          </div>
          <div className="flex items-center justify-between text-label-sm font-label-sm tabular-nums">
            <span className="text-primary font-medium">{boughtGroceriesCount} adquiridos</span>
            <span className="text-on-surface-variant font-medium">{pendingGroceriesCount} pendientes</span>
          </div>
        </div>
      </section>

      {/* Empty Recipe Library Callout (visible across planner views when user has 0 recipes) */}
      {recipes.length === 0 && viewMode !== 'recipes' && (
        <section className="bg-surface-container-lowest rounded-2xl p-space-lg border border-dashed border-primary/35 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-2xl">menu_book</span>
            </div>
            <div>
              <h2 className="font-headline-sm text-base font-semibold text-on-surface">
                Tu biblioteca de recetas está vacía
              </h2>
              <p className="font-body-md text-sm text-on-surface-variant mt-0.5">
                Aún no tienes recetas en tu biblioteca. Crea tus platos habituales para calcular tus macros y armar tu semana
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => openRecipeModal()}
            className="min-h-10 px-4 py-2 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-sm font-semibold shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            + Crear mi primera receta
          </button>
        </section>
      )}

      {/* Day-of-the-Week Selector (shown in detail & matrix views) */}
      {viewMode !== 'recipes' && (
        <section className="flex flex-col gap-space-xs">
          <div className="flex items-center justify-between px-space-xs">
            <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant font-semibold">
              Seleccionar Día de la Semana
            </span>
            <span className="font-code-data text-code-data text-on-surface-variant tabular-nums">
              Semana {weekRange.weekNumber} · {weekRange.weekStart} al {weekRange.weekEnd}
            </span>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-space-sm">
            {computedWeekDays.map(d => {
              const isSelected = selectedDayDate === d.dateStr;
              return (
                <button
                  key={d.dateStr}
                  type="button"
                  onClick={() => setSelectedDayDate(d.dateStr)}
                  className={`flex flex-col p-space-md rounded-xl text-left transition-all shadow-xs border cursor-pointer ${
                    isSelected
                      ? 'bg-primary text-on-primary border-primary shadow-md'
                      : 'bg-surface-container-lowest hover:bg-surface-container border-surface-container/60'
                  }`}
                >
                  <div className="flex items-center justify-between w-full mb-1">
                    <span
                      className={`font-label-md text-label-md font-bold ${
                        isSelected ? 'text-on-primary' : 'text-on-surface'
                      }`}
                    >
                      {d.dayLabel}
                    </span>
                    {d.isToday && (
                      <span
                        className={`font-label-sm text-[10px] uppercase font-bold tracking-wider px-1.5 py-0.5 rounded ${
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
                    className={`font-metric-md text-metric-md font-bold tabular-nums ${
                      isSelected ? 'text-on-primary' : 'text-on-surface'
                    }`}
                  >
                    {d.kcal}
                  </span>
                  <span
                    className={`font-label-sm text-label-sm mt-0.5 tabular-nums ${
                      isSelected ? 'text-on-primary/90' : 'text-on-surface-variant'
                    }`}
                  >
                    {d.hasMeals ? `kcal · P: ${d.p}g` : 'Sin comidas'}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* VIEW MODE 1: DAY DETAILED BREAKDOWN */}
      {viewMode === 'detail' && (
        <section className="flex flex-col gap-space-lg">
          {/* Selected Day Header + Protocol Comparison */}
          <div className="bg-surface-container-lowest p-space-lg rounded-2xl shadow-xs border border-surface-container/60 flex flex-col gap-space-md">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-space-sm">
              <div>
                <p className="font-label-sm text-xs uppercase tracking-wider text-primary font-semibold">
                  {currentDayInfo.type} · {currentDayInfo.mealCount} momentos asignados
                </p>
                <h2 className="font-headline-md text-headline-md text-on-surface font-semibold mt-0.5">
                  Menú del {currentDayInfo.dayFull}
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleLogDayMenuClick}
                  disabled={isLoggingDayMenu || currentDayInfo.mealCount === 0}
                  className="px-space-md py-2 bg-primary hover:bg-primary-container text-on-primary rounded-xl font-label-md text-label-md font-semibold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-base">playlist_add_check</span>
                  <span>
                    {isLoggingDayMenu
                      ? 'Registrando menú...'
                      : 'Pasar menú de hoy al Registro Diario'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('registro-diario')}
                  className="px-space-md py-2 bg-surface-container-low hover:bg-surface-container text-on-surface rounded-xl font-label-md text-label-md font-medium border border-surface-container transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-base text-primary">today</span>
                  <span>Ver Registro Diario</span>
                </button>
              </div>
            </div>

            {/* Real-time Planned vs Protocolo Nutricional Bars */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {renderMacroComparison(
                'Calorías',
                currentDayInfo.kcal,
                protocolTargets.calories,
                'kcal',
                'bg-primary'
              )}
              {renderMacroComparison(
                'Proteína',
                currentDayInfo.p,
                protocolTargets.protein,
                'g',
                'bg-primary'
              )}
              {renderMacroComparison(
                'Carbohidratos',
                currentDayInfo.c,
                protocolTargets.carbs,
                'g',
                'bg-tertiary'
              )}
              {renderMacroComparison(
                'Grasas',
                currentDayInfo.f,
                protocolTargets.fats,
                'g',
                'bg-secondary'
              )}
            </div>
          </div>

          {/* 5 Moments Grid (Desayuno, Almuerzo, Merienda, Cena, Snacks) */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-gutter-desktop">
            {STANDARD_MOMENTS.map(moment => {
              const slot = currentDayPlan?.meals?.[moment];
              const isLogged = slot
                ? isMomentLoggedOnDay(selectedDayDate, moment, slot.recipeName)
                : false;
              const fullRecipe = slot ? recipes.find(r => r.id === slot.recipeId) : undefined;

              if (!slot) {
                return (
                  <article
                    key={moment}
                    className="bg-surface-container-lowest rounded-xl shadow-xs border border-dashed border-surface-container/80 p-space-lg flex flex-col justify-between items-center text-center min-h-[320px] hover:border-primary/50 transition-colors"
                  >
                    <div className="w-full flex items-center justify-between pb-space-md border-b border-surface-container/40">
                      <div className="flex items-center gap-space-xs">
                        <span className="material-symbols-outlined text-base text-on-surface-variant">
                          {MOMENT_ICONS[moment]}
                        </span>
                        <span className="font-label-sm text-label-sm uppercase font-bold tracking-wider text-on-surface-variant">
                          {MOMENT_LABELS[moment]}
                        </span>
                      </div>
                      <span className="font-code-data text-code-data text-on-surface-variant text-xs tabular-nums">
                        {MOMENT_TIMES[moment]}
                      </span>
                    </div>

                    <div className="flex flex-col items-center justify-center my-auto gap-space-sm p-4">
                      <div className="w-12 h-12 rounded-full bg-surface-container flex items-center justify-center text-on-surface-variant">
                        <span className="material-symbols-outlined text-2xl">restaurant</span>
                      </div>
                      <div>
                        <h4 className="font-headline-sm text-sm font-semibold text-on-surface">
                          Sin comida asignada
                        </h4>
                        <p className="font-body-md text-xs text-on-surface-variant mt-1 max-w-[220px]">
                          Asigna una receta de tu biblioteca para sumar sus calorías y macros a este día.
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => openAssignModal(selectedDayDate, moment)}
                      className="w-full py-2.5 px-space-md bg-surface-container hover:bg-surface-container-high text-primary font-label-md text-label-md font-semibold rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-base">add</span>
                      <span>Asignar {MOMENT_LABELS[moment]}</span>
                    </button>
                  </article>
                );
              }

              return (
                <article
                  key={moment}
                  className="bg-surface-container-lowest rounded-xl shadow-xs border border-surface-container/50 overflow-hidden flex flex-col justify-between hover:shadow-md transition-shadow"
                >
                  <div>
                    {/* Header bar */}
                    <div className="p-space-lg bg-surface-container-low flex flex-col gap-space-xs border-b border-surface-container/30">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-space-xs">
                          <span className="material-symbols-outlined text-base text-primary">
                            {MOMENT_ICONS[moment]}
                          </span>
                          <span className="font-label-sm text-label-sm uppercase font-bold tracking-wider text-on-surface">
                            {MOMENT_LABELS[moment]}
                          </span>
                        </div>
                        <span className="font-code-data text-code-data text-on-surface-variant font-medium tabular-nums">
                          {MOMENT_TIMES[moment]}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between mt-1 tabular-nums">
                        <span className="font-metric-md text-metric-md font-bold text-on-surface">
                          {slot.calories} kcal
                        </span>
                        <span className="font-label-sm text-label-sm text-on-surface-variant">
                          {slot.servings} porc. · {Math.round(slot.protein)}g P
                        </span>
                      </div>
                    </div>

                    {/* Recipe Details */}
                    <div className="p-space-lg flex flex-col gap-space-md">
                      <div>
                        <h3 className="font-headline-sm text-headline-sm text-on-surface font-semibold leading-snug line-clamp-2">
                          {slot.recipeName}
                        </h3>
                        <p className="font-label-sm text-label-sm text-on-surface-variant mt-0.5 tabular-nums">
                          Prep. {slot.prepTimeMinutes || 15} mins ·{' '}
                          {fullRecipe?.isCustom ? 'Receta propia' : 'Receta base'}
                          {isLogged ? ' · Ya registrada hoy' : ''}
                        </p>
                      </div>

                      {/* Exact Ingredients Table */}
                      <div className="flex flex-col gap-space-xs">
                        <span className="font-label-sm text-label-sm uppercase text-on-surface-variant font-semibold tracking-wider">
                          Ingredientes ({slot.ingredients?.length || 0})
                        </span>
                        <ul className="flex flex-col gap-1.5 text-body-md font-body-md text-on-surface max-h-36 overflow-y-auto pr-1">
                          {slot.ingredients?.map((ing, iIdx) => (
                            <li
                              key={`${ing.foodId}-${iIdx}`}
                              className="flex items-center justify-between text-[13px] py-1 border-b border-surface-container/60 last:border-b-0"
                            >
                              <span className="truncate pr-2">{ing.foodName}</span>
                              <span className="font-code-data text-code-data text-on-surface-variant font-semibold shrink-0 tabular-nums">
                                {ing.grams}g
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>

                  {/* Macros and Card Actions */}
                  <div className="p-space-lg pt-0 flex flex-col gap-space-md">
                    <div className="grid grid-cols-3 gap-1 bg-surface-container-low p-2 rounded-lg text-center tabular-nums">
                      <div>
                        <span className="font-label-sm text-[10px] text-on-surface-variant uppercase block">
                          Prot
                        </span>
                        <span className="font-label-md text-label-md font-bold text-on-surface">
                          {Math.round(slot.protein)}g
                        </span>
                      </div>
                      <div>
                        <span className="font-label-sm text-[10px] text-on-surface-variant uppercase block">
                          Carb
                        </span>
                        <span className="font-label-md text-label-md font-bold text-on-surface">
                          {Math.round(slot.carbs)}g
                        </span>
                      </div>
                      <div>
                        <span className="font-label-sm text-[10px] text-on-surface-variant uppercase block">
                          Gras
                        </span>
                        <span className="font-label-md text-label-md font-bold text-on-surface">
                          {Math.round(slot.fats)}g
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-col gap-space-xs pt-space-xs">
                      <button
                        type="button"
                        onClick={() => handleLogPlannedMealClick(moment, slot)}
                        disabled={isLogged}
                        className={`w-full py-2 px-space-md rounded-xl text-label-sm font-label-sm font-semibold transition-all flex items-center justify-center gap-1.5 ${
                          isLogged
                            ? 'bg-primary/10 text-primary border border-primary/30 cursor-default opacity-90'
                            : 'bg-primary hover:bg-primary-container text-on-primary shadow-xs cursor-pointer'
                        }`}
                      >
                        <span className="material-symbols-outlined text-base">
                          {isLogged ? 'task_alt' : 'check_circle'}
                        </span>
                        <span>{isLogged ? 'Registrada en Diario' : 'Registrar en Diario'}</span>
                      </button>

                      <div className="flex items-center justify-between gap-space-xs">
                        <button
                          onClick={() => openAssignModal(selectedDayDate, moment, slot.recipeId)}
                          className="flex-1 py-1.5 px-space-xs bg-surface-container hover:bg-surface-container-high rounded-lg text-label-sm font-label-sm font-semibold text-on-surface transition-colors flex items-center justify-center gap-1 cursor-pointer"
                          type="button"
                        >
                          <span className="material-symbols-outlined text-sm">swap_horiz</span>
                          <span>Cambiar</span>
                        </button>
                        <button
                          onClick={() => {
                            if (fullRecipe) {
                              openRecipeModal({
                                mode: fullRecipe.isCustom ? 'edit' : 'clone',
                                recipe: fullRecipe,
                              });
                            } else {
                              openRecipeModal();
                            }
                          }}
                          className="flex-1 py-1.5 px-space-xs bg-surface-container hover:bg-surface-container-high rounded-lg text-label-sm font-label-sm font-semibold text-on-surface transition-colors flex items-center justify-center gap-1 cursor-pointer"
                          type="button"
                        >
                          <span className="material-symbols-outlined text-sm">edit</span>
                          <span>{fullRecipe?.isCustom ? 'Editar' : 'Clonar'}</span>
                        </button>
                        <button
                          onClick={() => handleRemoveSlot(selectedDayDate, moment)}
                          className="py-1.5 px-2.5 bg-surface-container hover:bg-error-container/20 hover:text-error rounded-lg text-label-sm font-label-sm font-semibold text-on-surface-variant transition-colors flex items-center justify-center cursor-pointer"
                          type="button"
                          title="Quitar comida de este horario"
                          aria-label={`Quitar ${slot.recipeName}`}
                        >
                          <span className="material-symbols-outlined text-sm">delete</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* VIEW MODE 2: WEEKLY MATRIX */}
      {viewMode === 'matrix' && (
        <section className="bg-surface-container-lowest p-space-lg rounded-2xl shadow-xs border border-surface-container/60 overflow-x-auto">
          <div className="min-w-[880px] flex flex-col gap-space-md">
            <div className="flex items-center justify-between pb-2 border-b border-surface-container">
              <div>
                <h3 className="font-headline-sm text-headline-sm font-semibold text-on-surface">
                  Matriz Semanal de Planificación (Lunes a Domingo)
                </h3>
                <p className="font-body-md text-xs text-on-surface-variant">
                  Haz clic en cualquier celda para asignar, cambiar o quitar una receta del menú semanal.
                </p>
              </div>
              <span className="font-code-data text-xs text-primary font-semibold tabular-nums">
                {weeklyKpis.plannedSlotsCount} / {weeklyKpis.totalPossibleSlots} tomas
              </span>
            </div>

            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-surface-container">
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
                      <div className="text-[10px] font-code-data font-normal text-on-surface-variant tabular-nums">
                        {d.kcal} kcal
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {STANDARD_MOMENTS.map(moment => (
                  <tr key={moment} className="border-b border-surface-container/40">
                    <td className="p-2 font-label-sm text-xs font-bold uppercase text-on-surface-variant">
                      <div className="flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-sm text-primary">
                          {MOMENT_ICONS[moment]}
                        </span>
                        <span>{MOMENT_LABELS[moment]}</span>
                      </div>
                    </td>
                    {computedWeekDays.map(d => {
                      const slot = currentMealPlan?.days?.[d.dateStr]?.meals?.[moment];
                      return (
                        <td key={d.dateStr} className="p-1.5 text-center align-top">
                          {slot ? (
                            <div className="w-full p-2 rounded-xl bg-surface-container-low border border-surface-container/60 text-left flex flex-col gap-1 group">
                              <button
                                type="button"
                                onClick={() => openAssignModal(d.dateStr, moment, slot.recipeId)}
                                className="w-full text-left cursor-pointer"
                              >
                                <span className="font-label-sm text-xs font-semibold text-on-surface block truncate group-hover:text-primary">
                                  {slot.recipeName}
                                </span>
                                <span className="font-code-data text-[10px] text-on-surface-variant block mt-0.5 tabular-nums">
                                  {slot.calories} kcal · {Math.round(slot.protein)}g P
                                </span>
                              </button>
                              <div className="flex items-center justify-end gap-1 pt-0.5">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveSlot(d.dateStr, moment)}
                                  className="text-[10px] font-semibold text-on-surface-variant hover:text-error cursor-pointer"
                                  title="Quitar de este horario"
                                >
                                  Quitar
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openAssignModal(d.dateStr, moment)}
                              className="w-full py-3 px-1 rounded-xl border border-dashed border-surface-container text-on-surface-variant hover:text-primary hover:border-primary/50 text-[11px] font-medium transition-colors cursor-pointer"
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
        <section className="flex flex-col gap-space-lg">
          {recipes.length === 0 ? (
            <div className="bg-surface-container-lowest rounded-2xl p-8 sm:p-12 border border-dashed border-surface-container text-center flex flex-col items-center gap-4 shadow-xs">
              <div className="w-14 h-14 rounded-2xl bg-primary/10 text-primary flex items-center justify-center">
                <span className="material-symbols-outlined text-3xl">menu_book</span>
              </div>
              <div className="max-w-md">
                <h3 className="font-headline-sm text-lg font-semibold text-on-surface">
                  Tu biblioteca de recetas está vacía
                </h3>
                <p className="font-body-md text-sm text-on-surface-variant mt-1.5 leading-relaxed">
                  Aún no tienes recetas en tu biblioteca. Crea tus platos habituales para calcular tus macros y armar tu semana
                </p>
              </div>
              <button
                type="button"
                onClick={() => openRecipeModal()}
                className="min-h-10 px-5 py-2.5 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-sm font-semibold shadow-xs transition-colors cursor-pointer whitespace-nowrap"
              >
                + Crear mi primera receta
              </button>
            </div>
          ) : (
            <>
              {/* Toolbar */}
              <div className="bg-surface-container-lowest p-space-md rounded-2xl shadow-xs border border-surface-container/60 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <span className="material-symbols-outlined text-base text-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2">
                    search
                  </span>
                  <input
                    type="text"
                    value={recipeSearch}
                    onChange={e => setRecipeSearch(e.target.value)}
                    placeholder="Buscar receta o ingrediente..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-surface-container-low border border-surface-container text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Origin filter (shown only when base templates exist, e.g. Demo Mode) */}
                  {recipes.some(r => r.isBaseTemplate) && (
                    <div className="inline-flex bg-surface-container-low p-1 rounded-xl border border-surface-container/60">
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
                          className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                            recipeOriginFilter === item.id
                              ? 'bg-surface-container-lowest text-primary shadow-xs'
                              : 'text-on-surface-variant hover:text-on-surface'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Moment filter */}
                  <select
                    value={recipeMomentFilter}
                    onChange={e => setRecipeMomentFilter(e.target.value as MealMoment | 'all')}
                    className="px-3 py-2 rounded-xl bg-surface-container-low border border-surface-container text-xs font-semibold text-on-surface focus:outline-none"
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

              {/* Recipe Grid */}
              {filteredRecipes.length === 0 ? (
                <div className="bg-surface-container-lowest rounded-2xl p-space-xl border border-dashed border-surface-container text-center flex flex-col items-center gap-3">
                  <span className="material-symbols-outlined text-4xl text-on-surface-variant">menu_book</span>
                  <div>
                    <h3 className="font-headline-sm text-base font-semibold text-on-surface">
                      No hay recetas que coincidan con tu filtro
                    </h3>
                    <p className="font-body-md text-sm text-on-surface-variant mt-1">
                      Prueba con otro término o crea una receta nueva con tus ingredientes.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRecipeSearch('');
                        setRecipeMomentFilter('all');
                        setRecipeOriginFilter('all');
                      }}
                      className="px-4 py-2 bg-surface-container hover:bg-surface-container-high text-on-surface rounded-xl text-sm font-semibold cursor-pointer"
                    >
                      Limpiar filtros
                    </button>
                    <button
                      type="button"
                      onClick={() => openRecipeModal()}
                      className="px-4 py-2 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-sm font-semibold cursor-pointer"
                    >
                      + Nueva Receta
                    </button>
                  </div>
                </div>
              ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-gutter-desktop">
              {filteredRecipes.map(recipe => {
                const isCustom = Boolean(recipe.isCustom && !recipe.isBaseTemplate);
                const servings = Math.max(1, recipe.servings || 1);
                const perServingKcal = Math.round((recipe.totalNutrients.calories || 0) / servings);
                const perServingP = Math.round(((recipe.totalNutrients.protein || 0) / servings) * 10) / 10;
                const perServingC = Math.round(((recipe.totalNutrients.carbs || 0) / servings) * 10) / 10;
                const perServingG = Math.round(((recipe.totalNutrients.fats || 0) / servings) * 10) / 10;
                const isConfirmingDelete = confirmDeleteRecipeId === recipe.id;

                return (
                  <article
                    key={recipe.id}
                    className="bg-surface-container-lowest rounded-2xl p-space-lg shadow-xs border border-surface-container/60 flex flex-col justify-between gap-space-md"
                  >
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold uppercase tracking-wider text-primary">
                          {isCustom ? 'Receta Propia' : 'Receta Base'} ·{' '}
                          {MOMENT_LABELS[recipe.suggestedMoment]}
                        </span>
                        <span className="font-code-data text-on-surface-variant tabular-nums">
                          {servings} {servings === 1 ? 'porción' : 'porciones'} ·{' '}
                          {recipe.prepTimeMinutes || 15} min
                        </span>
                      </div>

                      <h3 className="font-headline-sm text-base font-semibold text-on-surface leading-snug">
                        {recipe.name}
                      </h3>

                      {recipe.description && (
                        <p className="font-body-md text-xs text-on-surface-variant line-clamp-2">
                          {recipe.description}
                        </p>
                      )}

                      {/* Per-serving macro bar */}
                      <div className="grid grid-cols-4 gap-1.5 bg-surface-container-low p-2.5 rounded-xl text-center tabular-nums mt-1">
                        <div>
                          <span className="block text-[10px] uppercase text-on-surface-variant">
                            Kcal/porc
                          </span>
                          <span className="font-bold text-sm text-primary">{perServingKcal}</span>
                        </div>
                        <div>
                          <span className="block text-[10px] uppercase text-on-surface-variant">
                            Prot
                          </span>
                          <span className="font-bold text-sm text-on-surface">{perServingP}g</span>
                        </div>
                        <div>
                          <span className="block text-[10px] uppercase text-on-surface-variant">
                            Carbs
                          </span>
                          <span className="font-bold text-sm text-on-surface">{perServingC}g</span>
                        </div>
                        <div>
                          <span className="block text-[10px] uppercase text-on-surface-variant">
                            Grasa
                          </span>
                          <span className="font-bold text-sm text-on-surface">{perServingG}g</span>
                        </div>
                      </div>

                      <p className="text-xs text-on-surface-variant tabular-nums">
                        {recipe.ingredients.length} ingredientes:{' '}
                        {recipe.ingredients
                          .slice(0, 3)
                          .map(i => i.foodName)
                          .join(', ')}
                        {recipe.ingredients.length > 3 ? ` (+${recipe.ingredients.length - 3})` : ''}
                      </p>
                    </div>

                    <div className="flex flex-col gap-2 pt-2 border-t border-surface-container/50">
                      <button
                        type="button"
                        disabled={loggingRecipeId === recipe.id}
                        onClick={() => handleLogRecipeToday(recipe)}
                        className="w-full py-2 px-3 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <span className="material-symbols-outlined text-base">add_task</span>
                        <span>
                          {loggingRecipeId === recipe.id
                            ? 'Registrando...'
                            : 'Registrar en el día de hoy'}
                        </span>
                      </button>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            openAssignModal(selectedDayDate, recipe.suggestedMoment, recipe.id)
                          }
                          className="flex-1 py-1.5 px-2.5 bg-surface-container hover:bg-surface-container-high text-on-surface rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                        >
                          Asignar al menú
                        </button>

                        {isCustom ? (
                          <>
                            <button
                              type="button"
                              onClick={() => openRecipeModal({ mode: 'edit', recipe })}
                              className="py-1.5 px-2.5 bg-surface-container hover:bg-surface-container-high text-on-surface rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                            >
                              Editar
                            </button>
                            {isConfirmingDelete ? (
                              <button
                                type="button"
                                onClick={() => handleConfirmDeleteRecipe(recipe.id)}
                                className="py-1.5 px-2.5 bg-error text-white rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap"
                              >
                                Confirmar
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteRecipeId(recipe.id)}
                                className="py-1.5 px-2 bg-surface-container hover:bg-error-container/20 hover:text-error text-on-surface-variant rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                                title="Eliminar receta propia"
                              >
                                <span className="material-symbols-outlined text-sm">delete</span>
                              </button>
                            )}
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openRecipeModal({ mode: 'clone', recipe })}
                            className="py-1.5 px-2.5 bg-surface-container hover:bg-surface-container-high text-on-surface rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                          >
                            Clonar
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
              )}
            </>
          )}
        </section>
      )}

      {/* Contextual Bottom Panels */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-gutter-desktop">
        {/* Shopping List Integration Banner */}
        <div className="lg:col-span-2 bg-surface-container-lowest p-space-lg rounded-xl shadow-xs border border-surface-container/50 flex flex-col md:flex-row items-center justify-between gap-space-lg">
          <div className="flex items-start gap-space-md">
            <div className="w-12 h-12 rounded-xl bg-surface-container-high flex items-center justify-center shrink-0 text-primary">
              <span className="material-symbols-outlined text-2xl">receipt_long</span>
            </div>
            <div className="flex flex-col gap-space-xs">
              <div className="flex items-center gap-space-xs flex-wrap">
                <span className="font-headline-sm text-headline-sm text-on-surface font-semibold">
                  Despensa y Lista de Compras
                </span>
                <span className="font-code-data text-xs text-primary font-semibold tabular-nums">
                  · Semana {weekRange.weekNumber}
                </span>
              </div>
              <p className="font-body-md text-body-md text-on-surface-variant max-w-xl tabular-nums">
                <strong className="text-on-surface font-semibold">
                  {boughtGroceriesCount} insumos adquiridos
                </strong>
                , {pendingGroceriesCount} pendientes. Consolida todos los ingredientes del plan semanal sin duplicar ni borrar tus compras manuales.
              </p>
              <div className="w-full bg-surface-container-high h-2 rounded-full overflow-hidden mt-1 max-w-md">
                <div
                  className="bg-primary h-full rounded-full transition-all duration-300"
                  style={{ width: `${groceryPct}%` }}
                />
              </div>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row items-center gap-space-sm w-full md:w-auto">
            <button
              onClick={handleSyncGroceriesClick}
              disabled={isSyncingGroceries}
              className="flex-1 md:flex-initial flex items-center justify-center gap-space-xs px-space-md py-2.5 bg-primary hover:bg-primary-container text-on-primary rounded-xl font-label-md text-label-md font-semibold shadow-xs transition-all whitespace-nowrap cursor-pointer disabled:opacity-60"
              type="button"
            >
              <span
                className={`material-symbols-outlined text-base ${isSyncingGroceries ? 'animate-spin' : ''}`}
              >
                sync
              </span>
              <span>
                {isSyncingGroceries
                  ? 'Sincronizando...'
                  : 'Sincronizar ingredientes con Lista de Compras'}
              </span>
            </button>
            <button
              onClick={() => navigate('lista-de-compras')}
              className="flex-1 md:flex-initial flex items-center justify-center gap-space-xs px-space-md py-2.5 bg-surface-container hover:bg-surface-container-high text-on-surface rounded-xl font-label-md text-label-md font-medium transition-all whitespace-nowrap cursor-pointer"
              type="button"
            >
              <span className="material-symbols-outlined text-base text-primary">shopping_cart</span>
              <span>Abrir Lista</span>
            </button>
          </div>
        </div>

        {/* Quick Food Substitutions Banner */}
        <div className="bg-surface-container-lowest p-space-lg rounded-xl shadow-xs border border-surface-container/50 flex flex-col justify-between gap-space-md">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-space-sm">
              <div className="w-10 h-10 rounded-xl bg-surface-container-high flex items-center justify-center text-primary">
                <span className="material-symbols-outlined text-xl">balance</span>
              </div>
              <div>
                <h4 className="font-label-md text-label-md font-bold text-on-surface">
                  Equivalencias Isocalóricas
                </h4>
                <span className="font-label-sm text-label-sm text-on-surface-variant tabular-nums">
                  {NUTRITION_CATALOG.length} alimentos verificados USDA
                </span>
              </div>
            </div>
          </div>
          <p className="font-body-md text-body-md text-on-surface-variant text-sm">
            Calcula sustituciones exactas entre proteínas, carbohidratos o grasas manteniendo tus macros diarios.
          </p>
          <button
            onClick={() => setIsSubstitutionModalOpen(true)}
            className="w-full flex items-center justify-between px-space-md py-2 bg-surface-container-low hover:bg-surface-container text-on-surface rounded-xl font-label-md text-label-md font-medium transition-colors cursor-pointer"
            type="button"
          >
            <span className="flex items-center gap-1.5">
              <span className="material-symbols-outlined text-base text-primary">tune</span>
              <span>Calcular Equivalencias</span>
            </span>
            <span className="material-symbols-outlined text-base">swap_horiz</span>
          </button>
        </div>
      </section>

      <FoodSubstitutionModal
        isOpen={isSubstitutionModalOpen}
        onClose={() => setIsSubstitutionModalOpen(false)}
        mode="daily-log"
      />
    </div>
  );
};
