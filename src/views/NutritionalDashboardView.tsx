import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  computeAdjustedMacroTargets,
  NUTRITION_DAY_TYPE_META,
  NutritionDayType,
} from '../types/nutrition';
import {
  formatSpanishDate,
  getTodayLocalDateString,
} from '../services/dateUtils';
import {
  computeBodyWeightEvolution,
  computeNextRoutineDay,
  computeRunningAnalytics,
  formatPaceMinPerKm,
  isRunningCardioSession,
} from '../services/platformAnalyticsService';

export const NutritionalDashboardView: React.FC = () => {
  const {
    navigate,
    openMealDrawer,
    showToast,
    todaySummary,
    biometrics,
    hasBiometricsConfigured,
    biometricLogs,
    currentUser,
    activeRoutine,
    activeLiveWorkout,
    executedWorkoutsHistory,
    cardioSessions,
    startLiveWorkout,
    updateBiometrics,
    recordBiometricLog,
    isDemoMode,
  } = useApp();

  const todayDateStr = isDemoMode ? '2024-10-24' : getTodayLocalDateString();
  const todayFormatted = useMemo(() => formatSpanishDate(todayDateStr), [todayDateStr]);

  const activeDayType: NutritionDayType = todaySummary.dayType ?? 'base';
  const dayTypeMeta = NUTRITION_DAY_TYPE_META[activeDayType];

  const adjustedTargets = useMemo(() => {
    return computeAdjustedMacroTargets(biometrics, activeDayType);
  }, [biometrics, activeDayType]);

  const nextRoutineInfo = useMemo(
    () => computeNextRoutineDay(activeRoutine, executedWorkoutsHistory),
    [activeRoutine, executedWorkoutsHistory]
  );

  const runningOverview = useMemo(
    () => computeRunningAnalytics(cardioSessions, 4, todayDateStr),
    [cardioSessions, todayDateStr]
  );

  const latestRunSession = useMemo(() => {
    const runs = (cardioSessions || [])
      .filter(isRunningCardioSession)
      .slice()
      .sort((a, b) => b.date.localeCompare(a.date));
    return runs[0] || null;
  }, [cardioSessions]);

  const weightOverview = useMemo(
    () => computeBodyWeightEvolution(biometricLogs),
    [biometricLogs]
  );

  // Weight quick log inline state
  const [isWeightEditorOpen, setIsWeightEditorOpen] = useState(false);
  const [weightInput, setWeightInput] = useState('');
  const [isSavingWeight, setIsSavingWeight] = useState(false);
  const [isStartingWorkout, setIsStartingWorkout] = useState(false);

  const displayedWeightKg = useMemo(() => {
    if (weightOverview.latestWeightKg !== null) return weightOverview.latestWeightKg;
    if (hasBiometricsConfigured && biometrics.weightKg > 0) return biometrics.weightKg;
    return null;
  }, [weightOverview.latestWeightKg, hasBiometricsConfigured, biometrics.weightKg]);

  const latestWeightDate = useMemo(() => {
    if (weightOverview.points.length === 0) return null;
    return weightOverview.points[weightOverview.points.length - 1].date;
  }, [weightOverview.points]);

  // Calories & Macros calculations
  const caloriesGoal = hasBiometricsConfigured ? adjustedTargets.calories : 0;
  const caloriesConsumed = Math.round(todaySummary.calories || 0);
  const caloriesRemaining = hasBiometricsConfigured ? caloriesGoal - caloriesConsumed : 0;
  const caloriesPct =
    hasBiometricsConfigured && caloriesGoal > 0
      ? Math.min(100, Math.round((caloriesConsumed / caloriesGoal) * 100))
      : 0;

  const macroColumns = [
    {
      label: 'Proteína',
      consumed: Math.round(todaySummary.protein || 0),
      target: adjustedTargets.protein,
      barClass: 'bg-primary',
    },
    {
      label: 'Carbos',
      consumed: Math.round(todaySummary.carbs || 0),
      target: adjustedTargets.carbs,
      barClass: 'bg-on-surface/75',
    },
    {
      label: 'Grasas',
      consumed: Math.round(todaySummary.fats || 0),
      target: adjustedTargets.fats,
      barClass: 'bg-secondary',
    },
  ];

  const firstName = (currentUser?.name || 'Atleta').trim().split(/\s+/)[0];

  const handleOpenWeightEditor = () => {
    const seed = displayedWeightKg ?? 70;
    setWeightInput(String(Number(seed.toFixed(1))));
    setIsWeightEditorOpen(true);
  };

  const handleSaveWeight = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(weightInput.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 30 || parsed > 250) {
      showToast('Introduce un peso válido entre 30 y 250 kg.', 'warning');
      return;
    }

    const cleanWeight = Math.round(parsed * 10) / 10;
    setIsSavingWeight(true);
    try {
      const weightChanged =
        !Number.isFinite(biometrics.weightKg) || Math.abs(biometrics.weightKg - cleanWeight) >= 0.05;
      const result = weightChanged
        ? await updateBiometrics({ weightKg: cleanWeight }, { silent: true, logDate: todayDateStr })
        : await recordBiometricLog({ date: todayDateStr, weightKg: cleanWeight });

      if (result.success) {
        showToast(`Peso registrado: ${cleanWeight.toFixed(1)} kg`, 'success');
        setIsWeightEditorOpen(false);
      } else {
        showToast(result.error || 'No se pudo guardar el peso.', 'warning');
      }
    } finally {
      setIsSavingWeight(false);
    }
  };

  const handleStartTodayWorkout = async () => {
    if (activeLiveWorkout) {
      navigate('registro-de-entrenamiento');
      return;
    }
    if (!nextRoutineInfo.routine || !nextRoutineInfo.nextDay) {
      navigate('cardio-y-hiit');
      return;
    }

    setIsStartingWorkout(true);
    try {
      await startLiveWorkout(nextRoutineInfo.routine, nextRoutineInfo.nextDay);
      navigate('registro-de-entrenamiento');
    } finally {
      setIsStartingWorkout(false);
    }
  };

  const hasStrengthTarget = Boolean(activeLiveWorkout || (nextRoutineInfo.routine && nextRoutineInfo.nextDay));

  return (
    <div className="max-w-3xl mx-auto w-full px-4 sm:px-6 py-5 sm:py-8 flex flex-col gap-5 sm:gap-6 animate-in fade-in duration-150">
      {/* Quiet Top Context */}
      <header className="flex items-baseline justify-between gap-3 px-0.5">
        <div>
          <p className="text-xs font-medium text-on-surface-variant capitalize">
            {todayFormatted}
          </p>
          <h1 className="text-2xl sm:text-[28px] font-semibold tracking-tight text-on-surface mt-0.5">
            Hoy, {firstName}
          </h1>
        </div>
      </header>

      {/* Bloque 1 — Energía y Macros de Hoy */}
      <section
        aria-label="Energía y macros de hoy"
        className="vc-card rounded-2xl p-5 sm:p-6 flex flex-col gap-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="text-xs font-medium text-on-surface-variant">
              Energía y macros
            </span>
            <div className="flex items-baseline gap-2 mt-1 tabular-nums">
              <span className="text-3xl sm:text-4xl font-bold tracking-tight text-on-surface">
                {caloriesConsumed.toLocaleString('es-ES')}
              </span>
              <span className="text-sm sm:text-base text-on-surface-variant">
                {hasBiometricsConfigured
                  ? `/ ${caloriesGoal.toLocaleString('es-ES')} kcal`
                  : 'kcal'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigate('registro-diario')}
            className="text-xs font-medium text-on-surface-variant hover:text-on-surface px-2.5 py-1 rounded-lg bg-surface-container-low transition-colors cursor-pointer shrink-0"
            title="Cambiar tipo de día en Registro Diario"
          >
            Día {dayTypeMeta.label}
          </button>
        </div>

        {/* Clean Calories Progress Bar */}
        <div className="flex flex-col gap-2">
          <div className="w-full h-2 rounded-full bg-surface-container-low overflow-hidden">
            <div
              className="h-full rounded-full bg-primary transition-all duration-500"
              style={{ width: `${caloriesPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-xs text-on-surface-variant tabular-nums">
            {hasBiometricsConfigured ? (
              <>
                <span>{caloriesPct}% del objetivo</span>
                <span>
                  {caloriesRemaining > 0
                    ? `${caloriesRemaining.toLocaleString('es-ES')} kcal restantes`
                    : caloriesRemaining === 0
                    ? 'Objetivo exacto'
                    : `+${Math.abs(caloriesRemaining).toLocaleString('es-ES')} kcal sobre meta`}
                </span>
              </>
            ) : (
              <button
                type="button"
                onClick={() => navigate('guia-y-ajustes')}
                className="text-primary font-medium hover:underline cursor-pointer"
              >
                Configurar objetivo calórico
              </button>
            )}
          </div>
        </div>

        {/* 3 Minimalist Macro Columns */}
        <div className="grid grid-cols-3 gap-3 sm:gap-5 pt-4 border-t border-outline-variant/70">
          {macroColumns.map(macro => {
            const pct =
              hasBiometricsConfigured && macro.target > 0
                ? Math.min(100, Math.round((macro.consumed / macro.target) * 100))
                : 0;

            return (
              <div key={macro.label} className="flex flex-col gap-1.5 min-w-0">
                <span className="text-xs font-medium text-on-surface-variant truncate">
                  {macro.label}
                </span>
                <div className="flex items-baseline gap-1 tabular-nums">
                  <span className="text-base sm:text-lg font-semibold text-on-surface">
                    {macro.consumed}
                  </span>
                  <span className="text-xs text-on-surface-variant">
                    {hasBiometricsConfigured ? `/ ${macro.target} g` : 'g'}
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-surface-container-low overflow-hidden">
                  <div
                    className={`h-full rounded-full ${macro.barClass} transition-all duration-500`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {/* Primary Nutrition Action */}
        <div className="flex items-center justify-between gap-3 pt-1">
          <button
            type="button"
            onClick={() => openMealDrawer()}
            className="min-h-[44px] px-4 sm:px-5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">add</span>
            <span>Registrar comida</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('registro-diario')}
            className="min-h-[44px] px-3 rounded-xl text-sm font-medium text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer"
          >
            Ver detalle
          </button>
        </div>
      </section>

      {/* Bloque 2 — Entrenamiento de Hoy */}
      <section
        aria-label="Entrenamiento de hoy"
        className="vc-card rounded-2xl p-5 sm:p-6 flex flex-col gap-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="text-xs font-medium text-on-surface-variant">
              Entrenamiento de hoy
            </span>
            {activeLiveWorkout ? (
              <>
                <h2 className="text-lg sm:text-xl font-semibold text-on-surface mt-1 truncate">
                  {activeLiveWorkout.routineDayName || activeLiveWorkout.routineName || 'Sesión en curso'}
                </h2>
                <p className="text-sm text-primary font-medium mt-0.5 truncate">
                  Entrenamiento en vivo activo · {activeLiveWorkout.exercisesSnapshot.length} ejercicios
                </p>
              </>
            ) : nextRoutineInfo.routine && nextRoutineInfo.nextDay ? (
              <>
                <h2 className="text-lg sm:text-xl font-semibold text-on-surface mt-1 truncate">
                  {nextRoutineInfo.nextDay.name}
                </h2>
                <p className="text-sm text-on-surface-variant mt-0.5 truncate">
                  {nextRoutineInfo.routine.name} · {nextRoutineInfo.nextDay.exercises.length} ejercicios
                </p>
              </>
            ) : (
              <>
                <h2 className="text-lg sm:text-xl font-semibold text-on-surface mt-1">
                  Día libre o recuperación
                </h2>
                <p className="text-sm text-on-surface-variant mt-0.5">
                  Sin sesión de fuerza programada en tu rutina activa
                </p>
              </>
            )}
          </div>
        </div>

        {/* Quiet Running Summary Line */}
        <div className="pt-3 border-t border-outline-variant/70 flex flex-wrap items-center justify-between gap-2 text-xs text-on-surface-variant tabular-nums">
          <span>
            Running esta semana:{' '}
            <strong className="font-semibold text-on-surface">
              {runningOverview.currentWeekKm.toFixed(1)} km
            </strong>
            {runningOverview.currentWeekSessions > 0
              ? ` (${runningOverview.currentWeekSessions} ${
                  runningOverview.currentWeekSessions === 1 ? 'sesión' : 'sesiones'
                })`
              : ''}
          </span>
          {latestRunSession && (
            <span>
              Último fondo: {(latestRunSession.distanceKm || 0).toFixed(1)} km
              {latestRunSession.durationMinutes && latestRunSession.distanceKm
                ? ` · ${formatPaceMinPerKm(
                    (latestRunSession.durationMinutes * 60) / latestRunSession.distanceKm
                  )}`
                : ''}
            </span>
          )}
        </div>

        {/* Single Protagonist Training CTA */}
        <div className="flex items-center justify-between gap-3 pt-1">
          {hasStrengthTarget ? (
            <>
              <button
                type="button"
                onClick={handleStartTodayWorkout}
                disabled={isStartingWorkout}
                className="min-h-[44px] px-4 sm:px-5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-[18px]">play_arrow</span>
                <span>
                  {activeLiveWorkout
                    ? 'Continuar entrenamiento'
                    : isStartingWorkout
                    ? 'Iniciando...'
                    : 'Iniciar entrenamiento'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => navigate('cardio-y-hiit')}
                className="min-h-[44px] px-3 rounded-xl text-sm font-medium text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer"
              >
                Registrar running
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => navigate('cardio-y-hiit')}
                className="min-h-[44px] px-4 sm:px-5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">directions_run</span>
                <span>Registrar running</span>
              </button>

              <button
                type="button"
                onClick={() => navigate('rutina-de-entrenamiento')}
                className="min-h-[44px] px-3 rounded-xl text-sm font-medium text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer"
              >
                Ver rutina
              </button>
            </>
          )}
        </div>
      </section>

      {/* Bloque 3 — Peso Corporal */}
      <section
        aria-label="Peso corporal"
        className="vc-card rounded-2xl p-5 sm:p-6 flex flex-col gap-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="text-xs font-medium text-on-surface-variant">Peso corporal</span>
            <div className="flex items-baseline gap-2.5 mt-1 tabular-nums">
              <span className="text-2xl sm:text-3xl font-bold tracking-tight text-on-surface">
                {displayedWeightKg !== null ? `${displayedWeightKg.toFixed(1)} kg` : '-- kg'}
              </span>
              {weightOverview.latestDeltaKg !== null && (
                <span className="text-xs font-medium text-on-surface-variant">
                  {weightOverview.latestDeltaKg > 0 ? '+' : ''}
                  {weightOverview.latestDeltaKg.toFixed(1)} kg vs anterior
                </span>
              )}
            </div>
            <p className="text-xs text-on-surface-variant mt-1 tabular-nums">
              {latestWeightDate
                ? `Último registro: ${formatSpanishDate(latestWeightDate)}`
                : 'Registra tu peso para seguir tu tendencia'}
            </p>
          </div>

          {!isWeightEditorOpen && (
            <button
              type="button"
              onClick={handleOpenWeightEditor}
              className="min-h-[44px] px-4 rounded-xl border border-outline-variant hover:bg-surface-container-low text-sm font-semibold text-on-surface inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer self-start sm:self-auto shrink-0"
            >
              <span className="material-symbols-outlined text-[18px] text-primary">
                monitor_weight
              </span>
              <span>Registrar peso hoy</span>
            </button>
          )}
        </div>

        {isWeightEditorOpen && (
          <form
            onSubmit={handleSaveWeight}
            className="pt-3 border-t border-outline-variant/70 flex flex-wrap items-center gap-2.5"
          >
            <div className="flex items-center gap-2 flex-1 min-w-[160px]">
              <input
                type="number"
                step="0.1"
                min="30"
                max="250"
                inputMode="decimal"
                autoFocus
                value={weightInput}
                onChange={e => setWeightInput(e.target.value)}
                placeholder="75.0"
                aria-label="Peso corporal de hoy en kilogramos"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-surface-container-low border border-outline-variant text-sm font-semibold text-on-surface tabular-nums"
              />
              <span className="text-sm font-medium text-on-surface-variant shrink-0">kg</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsWeightEditorOpen(false)}
                className="min-h-[44px] px-3.5 rounded-xl text-sm font-medium text-on-surface-variant hover:bg-surface-container-low transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSavingWeight}
                className="min-h-[44px] px-4 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
              >
                {isSavingWeight ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
};
