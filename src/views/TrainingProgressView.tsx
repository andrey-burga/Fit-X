/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Analítica Integral del Atleta
 * 4 visualizaciones conectadas 100% a AppContext / Neon DB:
 *  1. Evolución de Peso Corporal (biometric_log)
 *  2. Progresión de Fuerza, Series Efectivas y Volumen Semanal (workoutLogs)
 *  3. Evolución de Running & Fondos (cardioSessions)
 *  4. Adherencia Nutricional 7d / 30d (mealLogs + dailyLogs vs Protocolo Nutricional)
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { ExportWorkoutModal } from '../components/modals/ExportWorkoutModal';
import {
  AnalyticsFilterOptions,
  AnalyticsPeriodOption,
  computeConsolidatedAnalytics,
  ExerciseProgressionSummary,
  PRIMARY_COMPOUND_LIFTS,
} from '../services/workoutAnalyticsService';
import {
  computeBodyWeightEvolution,
  computeNutritionAdherence,
  computeRunningAnalytics,
  formatPaceMinPerKm,
} from '../services/platformAnalyticsService';
import {
  MACRO_FILTER_META,
  MACRO_FILTER_ORDER,
  MACRO_REGION_META,
  MACRO_REGION_ORDER,
  MUSCLE_SUBGROUP_LABELS,
  MUSCLE_SUBGROUP_ORDER,
  Mesocycle,
  MuscleFilterCategory,
  MuscleGroup,
  MuscleMacroRegion,
  MuscleSubgroup,
  formatMuscleSubgroupLabel,
  matchesMuscleFilter,
  normalizeMuscleSubgroup,
} from '../types/workout';
import { MesocycleModal } from '../components/modals/MesocycleModal';
import {
  MESOCYCLE_GOAL_LABELS,
  MESOCYCLE_STATUS_LABELS,
  computeMesocycleProgress,
  evaluateDeloadNeed,
  type SubgroupVolumeStatus,
} from '../services/mesocycleService';
import { getTodayLocalDateString } from '../services/dateUtils';
import { athleteRepo, type AiWeeklyCoachResult } from '../services/catalystClient';

function formatShortDateEs(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('es-CO', { day: '2-digit', month: 'short' });
}

const PR_PAGE_SIZE = 6;

export const TrainingProgressView: React.FC = () => {
  const {
    navigate,
    showToast,
    currentUser,
    isDemoMode,
    selectedDate,
    biometrics,
    hasBiometricsConfigured,
    biometricLogs,
    workoutHistory,
    executedWorkoutsHistory,
    cardioSessions,
    mealLogs,
    dailyLogsByDate,
    workoutRoutines,
    activeRoutineId,
    athletePreferences,
    mesocycles,
    activeMesocycle,
    isDeloadWeekActive,
    toggleDeloadWeek,
    createMesocycle,
    updateMesocycle,
    deleteMesocycle,
  } = useApp();
  const { isOffline } = useNetworkStatus();

  const todayAnchor = useMemo(
    () => (isDemoMode ? selectedDate : getTodayLocalDateString()),
    [isDemoMode, selectedDate]
  );

  // Global strength & period filters
  const [selectedPeriod, setSelectedPeriod] = useState<AnalyticsPeriodOption>('12w');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [selectedMuscle, setSelectedMuscle] = useState<
    MuscleGroup | MuscleFilterCategory | MuscleMacroRegion | 'all'
  >('all');
  const [selectedExerciseKey, setSelectedExerciseKey] = useState<string>('auto');
  const [strengthViewMode, setStrengthViewMode] = useState<'chart' | 'table'>('chart');
  const [volumeBreakdownMode, setVolumeBreakdownMode] = useState<'subgroup' | 'macro'>('subgroup');

  // Interactive hover/selection states
  const [selectedWeightIndex, setSelectedWeightIndex] = useState<number | null>(null);
  const [selectedWeekIndex, setSelectedWeekIndex] = useState<number | null>(null);
  const [selectedLiftPointIndex, setSelectedLiftPointIndex] = useState<number | null>(null);
  const [selectedRunWeekIndex, setSelectedRunWeekIndex] = useState<number | null>(null);
  const [nutritionWindow, setNutritionWindow] = useState<7 | 30>(7);
  const [nutritionMetric, setNutritionMetric] = useState<'calories' | 'protein'>('calories');
  const [selectedNutritionDayIndex, setSelectedNutritionDayIndex] = useState<number | null>(null);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);

  // 1RM Personal Records search, muscle filter & pagination
  const [prSearchQuery, setPrSearchQuery] = useState('');
  const [prMuscleFilter, setPrMuscleFilter] = useState<string>('all');
  const [prPage, setPrPage] = useState(1);

  // AI 14-day Weekly Coach state
  const [aiCoachResult, setAiCoachResult] = useState<AiWeeklyCoachResult | null>(null);
  const [isAnalyzingAiCoach, setIsAnalyzingAiCoach] = useState(false);
  const [aiCoachError, setAiCoachError] = useState<string | null>(null);

  // Mesocycle / Block volume analytics state (v1.5)
  const [selectedMesocycleId, setSelectedMesocycleId] = useState<string>('auto');
  const [mesocycleMacroFilter, setMesocycleMacroFilter] = useState<MuscleMacroRegion | 'all'>('all');
  const [selectedMesoWeekIdx, setSelectedMesoWeekIdx] = useState<number | null>(null);
  const [mesocycleModalState, setMesocycleModalState] = useState<{
    isOpen: boolean;
    mode: 'create' | 'edit';
    mesocycle: Mesocycle | null;
  }>({ isOpen: false, mode: 'create', mesocycle: null });

  const inspectedMesocycle = useMemo<Mesocycle | null>(() => {
    if (mesocycles.length === 0) return null;
    if (selectedMesocycleId !== 'auto') {
      const found = mesocycles.find(m => m.id === selectedMesocycleId);
      if (found) return found;
    }
    return activeMesocycle || mesocycles[0] || null;
  }, [mesocycles, activeMesocycle, selectedMesocycleId]);

  const mesocycleProgress = useMemo(() => {
    if (!inspectedMesocycle) return null;
    const linkedRoutine = inspectedMesocycle.routineId
      ? workoutRoutines.find(r => r.id === inspectedMesocycle.routineId) || null
      : null;
    return computeMesocycleProgress(inspectedMesocycle, executedWorkoutsHistory, {
      linkedRoutine,
      preferences: athletePreferences,
      referenceDate: todayAnchor,
    });
  }, [inspectedMesocycle, workoutRoutines, executedWorkoutsHistory, athletePreferences, todayAnchor]);

  const filteredMesocycleSubgroups = useMemo(() => {
    if (!mesocycleProgress) return [];
    if (mesocycleMacroFilter === 'all') return mesocycleProgress.subgroupRows;
    return mesocycleProgress.subgroupRows.filter(row => row.macroRegion === mesocycleMacroFilter);
  }, [mesocycleProgress, mesocycleMacroFilter]);

  const maxMesoWeekTonnage = useMemo(() => {
    if (!mesocycleProgress) return 1;
    return Math.max(1, ...mesocycleProgress.weeklyBuckets.map(b => b.effectiveTonnageKg));
  }, [mesocycleProgress]);

  const activeMesoWeekBucket = useMemo(() => {
    if (!mesocycleProgress || selectedMesoWeekIdx === null) return null;
    return mesocycleProgress.weeklyBuckets[selectedMesoWeekIdx] || null;
  }, [mesocycleProgress, selectedMesoWeekIdx]);

  const [isTogglingDeload, setIsTogglingDeload] = useState(false);

  const blockDeloadEvaluation = useMemo(
    () => evaluateDeloadNeed(executedWorkoutsHistory, inspectedMesocycle, todayAnchor),
    [executedWorkoutsHistory, inspectedMesocycle, todayAnchor]
  );

  const handleToggleBlockDeload = async () => {
    if (isTogglingDeload) return;
    setIsTogglingDeload(true);
    try {
      await toggleDeloadWeek(!isDeloadWeekActive);
    } finally {
      setIsTogglingDeload(false);
    }
  };

  useEffect(() => {
    if (isDemoMode || !currentUser?.id) return;
    let active = true;
    athleteRepo
      .getCachedWeeklyCoachWithAi()
      .then(cached => {
        if (active && cached) {
          setAiCoachResult(cached);
        }
      })
      .catch(() => {
        // Silent cache check failure; user can still trigger generation manually
      });
    return () => {
      active = false;
    };
  }, [isDemoMode, currentUser?.id]);

  const handleAnalyze14Days = async (forceRefresh = false) => {
    setAiCoachError(null);
    if (isOffline) {
      setAiCoachError('Requiere conexión a internet para ejecutar o actualizar el diagnóstico IA.');
      return;
    }
    if (isDemoMode) {
      setAiCoachError('Inicia sesión con tu cuenta para ejecutar el análisis IA sobre tus últimos 14 días.');
      return;
    }
    setIsAnalyzingAiCoach(true);
    try {
      const result = await athleteRepo.generateWeeklyCoachWithAi({ forceRefresh });
      setAiCoachResult(result);
    } catch (err: any) {
      setAiCoachError(
        err?.message || 'No se pudo generar el diagnóstico IA en este momento. Intenta nuevamente.'
      );
    } finally {
      setIsAnalyzingAiCoach(false);
    }
  };

  // ==================== 1. BODY WEIGHT EVOLUTION ====================
  const weightEvolution = useMemo(
    () => computeBodyWeightEvolution(biometricLogs),
    [biometricLogs]
  );

  const activeWeightPoint = useMemo(() => {
    if (weightEvolution.points.length === 0) return null;
    const idx =
      selectedWeightIndex !== null && weightEvolution.points[selectedWeightIndex]
        ? selectedWeightIndex
        : weightEvolution.points.length - 1;
    return weightEvolution.points[idx];
  }, [weightEvolution.points, selectedWeightIndex]);

  // ==================== 2. STRENGTH & WEEKLY VOLUME ====================
  const filterOptions: AnalyticsFilterOptions = useMemo(
    () => ({
      period: selectedPeriod,
      customStartDate: customStartDate || undefined,
      customEndDate: customEndDate || undefined,
      muscleGroup: selectedMuscle,
    }),
    [selectedPeriod, customStartDate, customEndDate, selectedMuscle]
  );

  const strengthAnalytics = useMemo(
    () => computeConsolidatedAnalytics(executedWorkoutsHistory, workoutHistory, filterOptions),
    [executedWorkoutsHistory, workoutHistory, filterOptions]
  );

  const {
    totalEffectiveTonnageKg,
    completedSessionsCount,
    totalEffectiveSets,
    totalWarmupSets,
    weeklyBuckets,
    acwr,
    exerciseProgressions,
    recoveryIndicators,
    primaryLifts,
    muscleVolumeBreakdown,
  } = strengthAnalytics;

  useEffect(() => {
    setPrPage(1);
  }, [selectedPeriod, selectedMuscle, customStartDate, customEndDate]);

  const prRecordsAll = useMemo<ExerciseProgressionSummary[]>(() => {
    return Object.values(exerciseProgressions).sort((a, b) => {
      if (b.allTimeBest1RM !== a.allTimeBest1RM) {
        return b.allTimeBest1RM - a.allTimeBest1RM;
      }
      return b.totalSessions - a.totalSessions;
    });
  }, [exerciseProgressions]);

  const prAvailableMuscles = useMemo<MuscleSubgroup[]>(() => {
    const present = new Set<MuscleSubgroup>();
    prRecordsAll.forEach(item => {
      present.add(normalizeMuscleSubgroup(item.muscleGroup, item.exerciseName));
    });
    return MUSCLE_SUBGROUP_ORDER.filter(sg => present.has(sg));
  }, [prRecordsAll]);

  const filteredPrRecords = useMemo<ExerciseProgressionSummary[]>(() => {
    const q = prSearchQuery.trim().toLowerCase();
    return prRecordsAll.filter(prog => {
      if (
        prMuscleFilter !== 'all' &&
        !matchesMuscleFilter(prog.muscleGroup, prog.exerciseName, prMuscleFilter)
      ) {
        return false;
      }
      if (q && !prog.exerciseName.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [prRecordsAll, prSearchQuery, prMuscleFilter]);

  const totalPrPages = Math.max(1, Math.ceil(filteredPrRecords.length / PR_PAGE_SIZE));
  const safePrPage = Math.min(Math.max(1, prPage), totalPrPages);
  const prStartIndex = (safePrPage - 1) * PR_PAGE_SIZE;
  const paginatedPrRecords = useMemo(
    () => filteredPrRecords.slice(prStartIndex, prStartIndex + PR_PAGE_SIZE),
    [filteredPrRecords, prStartIndex]
  );

  // Dynamic list of all recorded exercises filtered by muscle subgroup or macro-group if selected
  const availableExercises = useMemo<ExerciseProgressionSummary[]>(() => {
    const all = Object.values(exerciseProgressions);
    const filtered =
      selectedMuscle === 'all'
        ? all
        : all.filter(ex => matchesMuscleFilter(ex.muscleGroup, ex.exerciseName, selectedMuscle));
    return filtered.sort((a, b) => {
      if (b.historyPoints.length !== a.historyPoints.length) {
        return b.historyPoints.length - a.historyPoints.length;
      }
      return b.allTimeBestWeightKg - a.allTimeBestWeightKg;
    });
  }, [exerciseProgressions, selectedMuscle]);

  const selectedLiftSummary = useMemo<ExerciseProgressionSummary | undefined>(() => {
    if (selectedExerciseKey !== 'auto') {
      const explicit =
        availableExercises.find(e => e.canonicalId === selectedExerciseKey) ||
        exerciseProgressions[selectedExerciseKey];
      if (explicit) return explicit;
    }
    const primaryWithData = primaryLifts.find(
      l =>
        l.summary &&
        l.summary.historyPoints.length > 0 &&
        (selectedMuscle === 'all' || l.summary.muscleGroup === selectedMuscle)
    )?.summary;
    return primaryWithData || availableExercises[0];
  }, [selectedExerciseKey, availableExercises, exerciseProgressions, primaryLifts, selectedMuscle]);

  const maxWeeklyTonnage = useMemo(
    () => Math.max(...weeklyBuckets.map(b => b.effectiveTonnageKg), 1),
    [weeklyBuckets]
  );

  const maxWeeklySets = useMemo(
    () => Math.max(...weeklyBuckets.map(b => b.effectiveSets), 1),
    [weeklyBuckets]
  );

  const hasWeeklyStrengthData = useMemo(
    () => weeklyBuckets.some(b => b.effectiveTonnageKg > 0 || b.effectiveSets > 0),
    [weeklyBuckets]
  );

  const activeWeekBucket = useMemo(() => {
    if (selectedWeekIndex === null) return null;
    return weeklyBuckets[selectedWeekIndex] || null;
  }, [weeklyBuckets, selectedWeekIndex]);

  const activeLiftPoint = useMemo(() => {
    if (!selectedLiftSummary || selectedLiftSummary.historyPoints.length === 0) return null;
    const idx =
      selectedLiftPointIndex !== null && selectedLiftSummary.historyPoints[selectedLiftPointIndex]
        ? selectedLiftPointIndex
        : selectedLiftSummary.historyPoints.length - 1;
    return selectedLiftSummary.historyPoints[idx];
  }, [selectedLiftSummary, selectedLiftPointIndex]);

  // ==================== 3. RUNNING & LONG RUNS ====================
  const runningWeeksCount = selectedPeriod === '4w' ? 4 : selectedPeriod === '24w' ? 12 : 8;

  const runningAnalytics = useMemo(
    () => computeRunningAnalytics(cardioSessions, runningWeeksCount, todayAnchor),
    [cardioSessions, runningWeeksCount, todayAnchor]
  );

  const maxRunningWeekKm = useMemo(
    () => Math.max(...runningAnalytics.weeklyBuckets.map(b => b.distanceKm), 1),
    [runningAnalytics.weeklyBuckets]
  );

  const paceBounds = useMemo(() => {
    const paces = runningAnalytics.weeklyBuckets
      .map(b => b.avgPaceSecPerKm)
      .filter((p): p is number => typeof p === 'number' && p > 0);
    if (paces.length === 0) return { min: 240, max: 420 };
    const min = Math.min(...paces);
    const max = Math.max(...paces);
    return { min: Math.max(120, min - 15), max: max + 15 };
  }, [runningAnalytics.weeklyBuckets]);

  const activeRunWeek = useMemo(() => {
    if (selectedRunWeekIndex === null) return null;
    return runningAnalytics.weeklyBuckets[selectedRunWeekIndex] || null;
  }, [runningAnalytics.weeklyBuckets, selectedRunWeekIndex]);

  // ==================== 4. NUTRITIONAL ADHERENCE ====================
  const nutritionAdherence = useMemo(
    () =>
      computeNutritionAdherence(
        mealLogs,
        dailyLogsByDate,
        biometrics,
        hasBiometricsConfigured,
        nutritionWindow,
        todayAnchor
      ),
    [mealLogs, dailyLogsByDate, biometrics, hasBiometricsConfigured, nutritionWindow, todayAnchor]
  );

  const activeNutritionDay = useMemo(() => {
    if (selectedNutritionDayIndex !== null && nutritionAdherence.days[selectedNutritionDayIndex]) {
      return nutritionAdherence.days[selectedNutritionDayIndex];
    }
    const logged = nutritionAdherence.days.filter(d => d.hasData);
    return logged.length > 0 ? logged[logged.length - 1] : null;
  }, [nutritionAdherence.days, selectedNutritionDayIndex]);

  const maxNutritionChartVal = useMemo(() => {
    if (nutritionMetric === 'calories') {
      const maxLogged = Math.max(...nutritionAdherence.days.map(d => d.calories), 0);
      return Math.max(maxLogged, nutritionAdherence.targetCalories || 2000, 500);
    }
    const maxLogged = Math.max(...nutritionAdherence.days.map(d => d.protein), 0);
    return Math.max(maxLogged, nutritionAdherence.targetProteinG || 140, 40);
  }, [nutritionAdherence, nutritionMetric]);

  return (
    <div className="p-3.5 sm:p-6 max-w-7xl mx-auto w-full flex flex-col gap-3.5 sm:gap-6 text-on-surface overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3 sm:gap-4 border-b border-surface-container pb-3 sm:pb-4">
        <div className="min-w-0">
          <h1 className="font-headline-lg text-xl sm:text-2xl font-bold tracking-tight text-on-surface">
            Analítica Integral de Rendimiento
          </h1>
          <p className="hidden sm:block text-xs sm:text-sm text-on-surface-variant mt-1">
            Métricas históricas calculadas exclusivamente desde tus registros en base de datos: composición corporal, fuerza, running y adherencia nutricional.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
          <select
            value={selectedPeriod}
            onChange={e => {
              setSelectedPeriod(e.target.value as AnalyticsPeriodOption);
              setSelectedWeekIndex(null);
              setSelectedRunWeekIndex(null);
            }}
            aria-label="Período de análisis"
            className="min-h-11 sm:min-h-[40px] flex-1 sm:flex-initial px-3 py-2 bg-surface-container-low rounded-xl text-xs font-medium text-on-surface border border-surface-container focus:border-primary focus:outline-hidden cursor-pointer"
          >
            <option value="4w">Últimas 4 semanas</option>
            <option value="12w">Últimas 12 semanas</option>
            <option value="24w">Últimos 6 meses</option>
            <option value="all">Todo el historial</option>
            <option value="custom">Rango personalizado</option>
          </select>

          <button
            type="button"
            onClick={() => setIsExportModalOpen(true)}
            className="min-h-11 sm:min-h-[40px] flex-1 sm:flex-initial justify-center px-4 py-2 rounded-xl bg-primary hover:bg-primary/90 text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-[16px]">file_download</span>
            <span>Exportar reporte</span>
          </button>
        </div>
      </div>

      {selectedPeriod === 'custom' && (
        <div className="p-3.5 sm:p-4 rounded-xl bg-surface-container-low border border-surface-container flex flex-wrap items-center gap-3 text-xs">
          <span className="font-semibold text-on-surface">Rango específico:</span>
          <label className="flex items-center gap-2 text-on-surface-variant">
            <span>Desde</span>
            <input
              type="date"
              value={customStartDate}
              onChange={e => setCustomStartDate(e.target.value)}
              className="min-h-11 sm:min-h-[36px] px-2.5 py-1 rounded-lg bg-surface-container text-on-surface font-mono"
            />
          </label>
          <label className="flex items-center gap-2 text-on-surface-variant">
            <span>Hasta</span>
            <input
              type="date"
              value={customEndDate}
              onChange={e => setCustomEndDate(e.target.value)}
              className="min-h-11 sm:min-h-[36px] px-2.5 py-1 rounded-lg bg-surface-container text-on-surface font-mono"
            />
          </label>
        </div>
      )}

      {/* ============================================================ */}
      {/* ANÁLISIS INTELIGENTE DE RENDIMIENTO (IA · Últimos 14 días)  */}
      {/* ============================================================ */}
      <section className="p-3.5 sm:p-5 rounded-xl bg-surface-container-low border border-surface-container flex flex-col gap-3.5 sm:gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-surface-container pb-3">
          <div className="min-w-0">
            <h2 className="font-headline-sm text-base font-bold text-on-surface">
              Análisis Inteligente de Rendimiento (IA)
            </h2>
            <p className="hidden sm:block text-xs text-on-surface-variant mt-0.5">
              Diagnóstico cruzado de fuerza, series efectivas, running, adherencia calórica, hidratación y peso corporal de tus últimos 14 días.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-between sm:justify-end shrink-0">
            {aiCoachResult && !isAnalyzingAiCoach && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                <span className="material-symbols-outlined text-[14px]">check_circle</span>
                <span>
                  Al día con tus últimos registros
                  {aiCoachResult.cached ? ' · Caché' : ''}
                </span>
              </span>
            )}
            <button
              type="button"
              disabled={isOffline || isAnalyzingAiCoach}
              title={isOffline ? 'Requiere conexión a internet' : undefined}
              onClick={() => handleAnalyze14Days(Boolean(aiCoachResult))}
              className="min-h-11 sm:min-h-[40px] w-full sm:w-auto justify-center px-4 py-2 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold inline-flex flex-col items-center leading-tight transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <span className="inline-flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[16px]">
                  {isAnalyzingAiCoach ? 'hourglass_top' : aiCoachResult ? 'refresh' : 'auto_awesome'}
                </span>
                <span>
                  {isAnalyzingAiCoach
                    ? 'Analizando últimos 14 días...'
                    : aiCoachResult
                      ? 'Actualizar análisis'
                      : 'Analizar mis últimos 14 días'}
                </span>
              </span>
              {isOffline && (
                <span className="text-[10px] font-medium opacity-90">
                  Requiere conexión
                </span>
              )}
            </button>
          </div>
        </div>

        {aiCoachError && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-700 dark:text-red-300 flex items-start gap-2.5"
          >
            <span className="material-symbols-outlined text-base shrink-0 mt-0.5">error</span>
            <span>{aiCoachError}</span>
          </div>
        )}

        {isAnalyzingAiCoach && !aiCoachResult && (
          <div className="py-8 px-4 rounded-xl bg-surface-container-lowest border border-surface-container flex flex-col items-center justify-center text-center gap-2">
            <span className="material-symbols-outlined text-2xl text-primary animate-spin">
              progress_activity
            </span>
            <p className="text-xs font-semibold text-on-surface">
              Consultando registros reales de los últimos 14 días...
            </p>
            <p className="text-[11px] text-on-surface-variant">
              Evaluando sesiones de fuerza, kilómetros corridos, adherencia a macros y tendencia de peso.
            </p>
          </div>
        )}

        {!isAnalyzingAiCoach && !aiCoachResult && !aiCoachError && (
          <div className="py-7 px-4 rounded-xl border border-dashed border-outline-variant/50 bg-surface-container-lowest flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-on-surface">
                Tu diagnóstico personalizado de las últimas 2 semanas está listo para generarse
              </p>
              <p className="text-xs text-on-surface-variant mt-0.5">
                Analiza tus datos reales guardados en base de datos para detectar fortalezas, desequilibrios de volumen o ajustes de calorías y proteína.
              </p>
            </div>
          </div>
        )}

        {aiCoachResult && (
          <div className="flex flex-col gap-4 bg-surface-container-lowest rounded-xl border border-surface-container p-4 sm:p-5">
            <div className="flex flex-col gap-1 pb-3 border-b border-surface-container">
              <p className="text-base font-bold text-on-surface leading-snug">
                {aiCoachResult.headline}
              </p>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-on-surface-variant tabular-nums">
                <span>
                  Ventana: {formatShortDateEs(aiCoachResult.windowStartDate)} –{' '}
                  {formatShortDateEs(aiCoachResult.windowEndDate)}
                </span>
                {aiCoachResult.metricsSnapshot?.strength && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {aiCoachResult.metricsSnapshot.strength.completedWorkouts} entrenos /{' '}
                      {aiCoachResult.metricsSnapshot.strength.effectiveSets} series efectivas
                    </span>
                  </>
                )}
                {aiCoachResult.metricsSnapshot?.runningAndCardio && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {aiCoachResult.metricsSnapshot.runningAndCardio.totalRunningKm.toFixed(1)} km running
                    </span>
                  </>
                )}
                {aiCoachResult.metricsSnapshot?.nutritionAndHydration && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {aiCoachResult.metricsSnapshot.nutritionAndHydration.avgDailyCalories} kcal/día ·{' '}
                      {aiCoachResult.metricsSnapshot.nutritionAndHydration.avgDailyProteinG}g prot
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {/* Strengths */}
              <div className="flex flex-col gap-2">
                <h3 className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                  Fortalezas detectadas
                </h3>
                <ul className="flex flex-col gap-2 text-xs text-on-surface leading-relaxed">
                  {aiCoachResult.strengths.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="material-symbols-outlined text-[15px] text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5">
                        check_circle
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Adjustments */}
              <div className="flex flex-col gap-2 lg:border-l lg:border-surface-container lg:pl-5">
                <h3 className="text-xs font-bold text-amber-700 dark:text-amber-400">
                  Ajustes recomendados
                </h3>
                <ul className="flex flex-col gap-2 text-xs text-on-surface leading-relaxed">
                  {aiCoachResult.adjustments.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="material-symbols-outlined text-[15px] text-amber-600 dark:text-amber-400 shrink-0 mt-0.5">
                        tune
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Next Week Focus */}
              <div className="flex flex-col gap-2 lg:border-l lg:border-surface-container lg:pl-5">
                <h3 className="text-xs font-bold text-primary">
                  Foco para los próximos 7 días
                </h3>
                <ul className="flex flex-col gap-2 text-xs text-on-surface leading-relaxed">
                  {aiCoachResult.nextWeekFocus.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="material-symbols-outlined text-[15px] text-primary shrink-0 mt-0.5">
                        flag
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* ============================================================ */}
      {/* BLOQUE / MESOCICLO ACTIVO (Volumen Semanal por Bloques v1.5) */}
      {/* ============================================================ */}
      <section className="p-3.5 sm:p-5 rounded-xl bg-surface-container-low border border-surface-container flex flex-col gap-3.5 sm:gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-surface-container pb-3">
          <div className="min-w-0">
            <h2 className="font-headline-sm text-base font-bold text-on-surface">
              Bloque / Mesociclo Activo
            </h2>
            {inspectedMesocycle && mesocycleProgress ? (
              <p className="text-xs text-on-surface-variant mt-0.5 tabular-nums truncate">
                {inspectedMesocycle.name} · {MESOCYCLE_STATUS_LABELS[inspectedMesocycle.status]} ·{' '}
                {MESOCYCLE_GOAL_LABELS[inspectedMesocycle.goal]} · {mesocycleProgress.startDate} → {mesocycleProgress.endDate}
              </p>
            ) : (
              <p className="hidden sm:block text-xs text-on-surface-variant mt-0.5">
                Evolución semanal de series efectivas por bloque (S1–Sn) sobre los 15 subgrupos musculares
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {mesocycles.length > 1 && (
              <select
                value={inspectedMesocycle?.id || 'auto'}
                onChange={e => {
                  setSelectedMesocycleId(e.target.value);
                  setSelectedMesoWeekIdx(null);
                }}
                aria-label="Seleccionar mesociclo"
                className="h-11 sm:h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-surface-container text-xs font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
              >
                {mesocycles.map(m => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({MESOCYCLE_STATUS_LABELS[m.status]})
                  </option>
                ))}
              </select>
            )}

            {inspectedMesocycle && (
              <button
                type="button"
                onClick={() =>
                  setMesocycleModalState({
                    isOpen: true,
                    mode: 'edit',
                    mesocycle: inspectedMesocycle,
                  })
                }
                className="min-h-11 sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container hover:bg-surface-container text-on-surface text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">tune</span>
                <span>Editar bloque</span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                setMesocycleModalState({ isOpen: true, mode: 'create', mesocycle: null })
              }
              className="min-h-11 sm:min-h-[36px] px-3.5 py-1.5 rounded-lg bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">add</span>
              <span>Nuevo bloque</span>
            </button>
          </div>
        </div>

        {!inspectedMesocycle || !mesocycleProgress ? (
          <div className="py-8 px-4 rounded-xl border border-dashed border-outline-variant/50 bg-surface-container-lowest flex flex-col items-center justify-center text-center gap-2.5">
            <span className="material-symbols-outlined text-3xl text-on-surface-variant/60">
              event_repeat
            </span>
            <p className="text-sm font-semibold text-on-surface">
              Sin mesociclo configurado todavía
            </p>
            <p className="text-xs text-on-surface-variant max-w-md">
              Crea un bloque de 4, 5, 6 u 8 semanas para seguir tu adherencia y detectar subgrupos en rezago o exceso semana a semana.
            </p>
            <button
              type="button"
              onClick={() =>
                setMesocycleModalState({ isOpen: true, mode: 'create', mesocycle: null })
              }
              className="min-h-[40px] mt-1 px-4 py-2 rounded-lg bg-primary text-on-primary text-xs font-semibold cursor-pointer"
            >
              Iniciar primer mesociclo
            </button>
          </div>
        ) : (
          <>
            {/* Block KPIs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 text-xs">
              <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
                <span className="text-on-surface-variant block">Progreso del bloque</span>
                <span className="text-lg font-bold text-on-surface tabular-nums mt-0.5 block">
                  Semana {mesocycleProgress.currentWeek} de {inspectedMesocycle.durationWeeks}
                </span>
                <span className="text-[11px] text-on-surface-variant tabular-nums">
                  {mesocycleProgress.isBeforeStart
                    ? 'Aún no inicia'
                    : `${mesocycleProgress.daysRemaining}d restantes · ${mesocycleProgress.timeProgressPct}%`}
                </span>
              </div>

              <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
                <span className="text-on-surface-variant block">Sesiones completadas</span>
                <span className="text-lg font-bold text-primary tabular-nums mt-0.5 block">
                  {mesocycleProgress.totalCompletedSessions} / {mesocycleProgress.totalExpectedSessions}
                </span>
                <span className="text-[11px] text-on-surface-variant tabular-nums">
                  {mesocycleProgress.adherencePct}% adherencia acumulada
                </span>
              </div>

              <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
                <span className="text-on-surface-variant block">Series efectivas</span>
                <span className="text-lg font-bold text-on-surface tabular-nums mt-0.5 block">
                  {mesocycleProgress.totalEffectiveSets}
                </span>
                <span className="text-[11px] text-on-surface-variant tabular-nums">
                  {mesocycleProgress.optimalCount} subgrupos en rango
                </span>
              </div>

              <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
                <span className="text-on-surface-variant block">Tonelaje del bloque</span>
                <span className="text-lg font-bold text-on-surface tabular-nums mt-0.5 block">
                  {mesocycleProgress.totalTonnageKg.toLocaleString('es-ES')} kg
                </span>
                <span className="text-[11px] text-on-surface-variant tabular-nums">
                  {mesocycleProgress.laggingCount} rezago · {mesocycleProgress.excessCount} exceso
                </span>
              </div>
            </div>

            {/* Active Block Fatigue / Deload Status Strip */}
            <div
              className={`px-3.5 py-2.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs ${
                isDeloadWeekActive
                  ? 'bg-primary/8 border-primary/30 text-on-surface'
                  : blockDeloadEvaluation.shouldDeload
                    ? 'bg-amber-500/8 border-amber-500/30 text-on-surface'
                    : 'bg-surface-container-lowest border-surface-container text-on-surface-variant'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`material-symbols-outlined text-[16px] shrink-0 ${
                    isDeloadWeekActive
                      ? 'text-primary'
                      : blockDeloadEvaluation.shouldDeload
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {isDeloadWeekActive
                    ? 'bedtime'
                    : blockDeloadEvaluation.shouldDeload
                      ? 'warning'
                      : 'verified'}
                </span>
                <span className="truncate font-medium">
                  {isDeloadWeekActive
                    ? 'Descarga activa esta semana (-35% series · RIR 2-3).'
                    : blockDeloadEvaluation.shouldDeload
                      ? `Fatiga del bloque (${
                          blockDeloadEvaluation.confidence === 'high' ? 'alta' : 'media'
                        }): ${blockDeloadEvaluation.reasonSummary}`
                      : `Fatiga del bloque: ${blockDeloadEvaluation.reasonSummary}`}
                </span>
              </div>
              {(blockDeloadEvaluation.shouldDeload || isDeloadWeekActive) && (
                <button
                  type="button"
                  disabled={isTogglingDeload}
                  onClick={handleToggleBlockDeload}
                  className={`shrink-0 self-start sm:self-auto min-h-[34px] px-3 rounded-lg font-semibold cursor-pointer disabled:opacity-50 ${
                    isDeloadWeekActive
                      ? 'bg-surface-container-lowest border border-outline-variant text-on-surface hover:bg-surface-container'
                      : 'bg-primary hover:bg-primary-container text-on-primary'
                  }`}
                >
                  {isDeloadWeekActive ? 'Finalizar descarga' : 'Activar descarga esta semana'}
                </button>
              )}
            </div>

            {/* Weekly Tonnage & Sessions Progression Strip (S1..Sn) */}
            <div className="p-3.5 sm:p-4 rounded-xl bg-surface-container-lowest border-0 sm:border sm:border-surface-container flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-on-surface">
                    Evolución Semanal del Bloque (S1–S{inspectedMesocycle.durationWeeks})
                  </h3>
                  <p className="text-[11px] text-on-surface-variant">
                    Sesiones válidas y tonelaje acumulado por semana
                  </p>
                </div>
                <span className="text-[11px] font-mono text-on-surface-variant tabular-nums">
                  Prom. {mesocycleProgress.elapsedWeeksForAverage} sem.
                </span>
              </div>

              <div className="h-32 flex items-end justify-between gap-2 pt-2">
                {mesocycleProgress.weeklyBuckets.map((b, idx) => {
                  const pct =
                    b.effectiveTonnageKg > 0
                      ? Math.max(12, Math.round((b.effectiveTonnageKg / maxMesoWeekTonnage) * 100))
                      : b.effectiveSets > 0
                        ? 18
                        : 6;
                  const isSel = selectedMesoWeekIdx === idx;
                  const isCurrent = b.weekIndex === mesocycleProgress.currentWeek;
                  return (
                    <button
                      key={b.label}
                      type="button"
                      onClick={() => setSelectedMesoWeekIdx(idx)}
                      title={`${b.label} (${b.weekStart}–${b.weekEnd}): ${b.completedSessions} ses. · ${b.effectiveSets} series · ${b.effectiveTonnageKg.toLocaleString('es-ES')} kg`}
                      className="flex-1 h-full flex flex-col items-center justify-end gap-1 group cursor-pointer"
                    >
                      <span className="text-[10px] font-mono text-on-surface-variant tabular-nums">
                        {b.effectiveSets > 0 ? `${b.effectiveSets}s` : '—'}
                      </span>
                      <div
                        className={`w-full max-w-[38px] rounded-t transition-colors ${
                          b.effectiveSets <= 0
                            ? 'bg-surface-container'
                            : isSel
                              ? 'bg-primary ring-2 ring-primary/40'
                              : isCurrent
                                ? 'bg-primary'
                                : 'bg-primary/70 group-hover:bg-primary'
                        }`}
                        style={{ height: `${pct}%` }}
                      />
                      <span
                        className={`text-[10px] font-mono tabular-nums ${
                          isCurrent ? 'text-primary font-bold' : 'text-on-surface-variant'
                        }`}
                      >
                        {b.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-2 border-t border-surface-container tabular-nums">
                {activeMesoWeekBucket ? (
                  <>
                    <span className="font-semibold text-on-surface">
                      {activeMesoWeekBucket.label} ({activeMesoWeekBucket.weekStart} → {activeMesoWeekBucket.weekEnd})
                    </span>
                    <span className="font-mono text-primary font-semibold">
                      {activeMesoWeekBucket.completedSessions}/{activeMesoWeekBucket.expectedSessions} ses. ·{' '}
                      {activeMesoWeekBucket.effectiveSets} series ·{' '}
                      {activeMesoWeekBucket.effectiveTonnageKg.toLocaleString('es-ES')} kg
                      {activeMesoWeekBucket.averageRir !== null
                        ? ` · RIR ${activeMesoWeekBucket.averageRir}`
                        : ''}
                    </span>
                  </>
                ) : (
                  <span className="text-on-surface-variant">
                    Pulsa cualquier semana para inspeccionar sesiones, series y RIR medio
                  </span>
                )}
              </div>
            </div>

            {/* Macro-region Filter + 15-Subgroup Weekly Volume Matrix */}
            <div className="flex flex-col gap-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div
                  role="tablist"
                  aria-label="Filtrar subgrupos por región muscular"
                  className="flex flex-nowrap overflow-x-auto no-scrollbar items-center gap-1 p-1 bg-surface-container rounded-lg max-w-full"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mesocycleMacroFilter === 'all'}
                    onClick={() => setMesocycleMacroFilter('all')}
                    className={`shrink-0 whitespace-nowrap min-h-[38px] sm:min-h-[32px] px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                      mesocycleMacroFilter === 'all'
                        ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                        : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    Todos (15)
                  </button>
                  {MACRO_REGION_ORDER.map(region => {
                    const meta = MACRO_REGION_META[region];
                    const selected = mesocycleMacroFilter === region;
                    return (
                      <button
                        key={region}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => setMesocycleMacroFilter(region)}
                        className={`shrink-0 whitespace-nowrap min-h-[38px] sm:min-h-[32px] px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                          selected
                            ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                            : 'text-on-surface-variant hover:text-on-surface'
                        }`}
                      >
                        {meta.label}
                      </button>
                    );
                  })}
                </div>

                <span className="text-[11px] text-on-surface-variant tabular-nums shrink-0">
                  {mesocycleProgress.optimalCount} óptimos · {mesocycleProgress.laggingCount} rezago ·{' '}
                  {mesocycleProgress.excessCount} exceso
                </span>
              </div>

              <div className="overflow-x-auto bg-surface-container-lowest rounded-xl border border-surface-container">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-surface-container/40 text-on-surface-variant font-semibold border-b border-surface-container">
                      <th className="py-2.5 px-3 sm:px-4 whitespace-nowrap">Subgrupo muscular</th>
                      {mesocycleProgress.weeklyBuckets.map(b => (
                        <th key={b.label} className="py-2.5 px-2 text-center font-mono whitespace-nowrap">
                          {b.label}
                        </th>
                      ))}
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Prom/sem</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Meta ref.</th>
                      <th className="py-2.5 px-3 sm:px-4 text-right whitespace-nowrap">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container tabular-nums">
                    {filteredMesocycleSubgroups.map(row => {
                      const statusConfig: Record<
                        SubgroupVolumeStatus,
                        { icon: string; label: string; textClass: string }
                      > = {
                        optimal: {
                          icon: 'check_circle',
                          label: 'Óptimo',
                          textClass: 'text-emerald-700 dark:text-emerald-400',
                        },
                        lag: {
                          icon: 'trending_down',
                          label: 'Rezago',
                          textClass: 'text-amber-700 dark:text-amber-400',
                        },
                        excess: {
                          icon: 'trending_up',
                          label: 'Exceso',
                          textClass: 'text-error',
                        },
                        unstarted: {
                          icon: 'schedule',
                          label: 'Pendiente',
                          textClass: 'text-on-surface-variant',
                        },
                      };
                      const st = statusConfig[row.status];

                      return (
                        <tr key={row.subgroup} className="hover:bg-surface-container/30">
                          <td className="py-2.5 px-3 sm:px-4 whitespace-nowrap">
                            <span className="font-semibold text-on-surface block">
                              {row.label}
                            </span>
                            <span className="text-[10px] text-on-surface-variant">
                              {row.macroRegionLabel}
                            </span>
                          </td>
                          {row.weeklySets.map((setsCount, idx) => (
                            <td
                              key={idx}
                              className={`py-2.5 px-2 text-center font-mono ${
                                setsCount > 0
                                  ? 'font-semibold text-on-surface'
                                  : 'text-on-surface-variant/45'
                              }`}
                            >
                              {setsCount}
                            </td>
                          ))}
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-primary whitespace-nowrap">
                            {row.avgWeeklySets.toFixed(1)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-on-surface-variant whitespace-nowrap">
                            {row.targetMinWeeklySets}–{row.targetMaxWeeklySets}
                          </td>
                          <td className="py-2.5 px-3 sm:px-4 text-right whitespace-nowrap">
                            <span
                              className={`inline-flex items-center justify-end gap-1 font-medium ${st.textClass}`}
                            >
                              <span className="material-symbols-outlined text-[14px]">
                                {st.icon}
                              </span>
                              <span>{st.label}</span>
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </section>

      {/* ============================================================ */}
      {/* 1. EVOLUCIÓN DE PESO CORPORAL (biometric_log)                */}
      {/* ============================================================ */}
      <section className="p-3.5 sm:p-5 rounded-xl bg-surface-container-low border border-surface-container flex flex-col gap-3.5 sm:gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-surface-container pb-3">
          <div>
            <h2 className="font-headline-sm text-base font-bold text-on-surface">
              1. Evolución de Peso Corporal
            </h2>
            <p className="hidden sm:block text-xs text-on-surface-variant mt-0.5">
              Historial de mediciones guardadas desde Perfil del Atleta ·{' '}
              <span className="tabular-nums">{weightEvolution.points.length} registros</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('perfil-atleta')}
            className="min-h-11 sm:min-h-[38px] px-3.5 py-1.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer self-start sm:self-auto"
          >
            <span className="material-symbols-outlined text-[16px]">monitor_weight</span>
            <span>Registrar medición</span>
          </button>
        </div>

        {/* Summary strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 text-xs">
          <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
            <span className="text-on-surface-variant block">Peso registrado actual</span>
            <span className="text-lg font-bold text-on-surface tabular-nums mt-0.5 block">
              {weightEvolution.latestWeightKg !== null
                ? `${weightEvolution.latestWeightKg.toFixed(1)} kg`
                : hasBiometricsConfigured
                  ? `${biometrics.weightKg.toFixed(1)} kg`
                  : '—'}
            </span>
          </div>
          <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
            <span className="text-on-surface-variant block">Cambio acumulado</span>
            <span
              className={`text-lg font-bold tabular-nums mt-0.5 block ${
                weightEvolution.totalDeltaKg === null
                  ? 'text-on-surface-variant'
                  : weightEvolution.totalDeltaKg <= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-primary'
              }`}
            >
              {weightEvolution.totalDeltaKg !== null
                ? `${weightEvolution.totalDeltaKg > 0 ? '+' : ''}${weightEvolution.totalDeltaKg.toFixed(1)} kg`
                : '—'}
            </span>
          </div>
          <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
            <span className="text-on-surface-variant block">Mínimo / Máximo</span>
            <span className="text-sm font-bold text-on-surface tabular-nums mt-1 block">
              {weightEvolution.minWeightKg !== null && weightEvolution.maxWeightKg !== null
                ? `${weightEvolution.minWeightKg.toFixed(1)} – ${weightEvolution.maxWeightKg.toFixed(1)} kg`
                : 'Sin rango'}
            </span>
          </div>
          <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
            <span className="text-on-surface-variant block">Última toma</span>
            <span className="text-sm font-bold text-on-surface tabular-nums mt-1 block">
              {activeWeightPoint ? formatShortDateEs(activeWeightPoint.date) : 'Sin registros'}
            </span>
          </div>
        </div>

        {!weightEvolution.hasChartData ? (
          <div className="py-10 px-4 rounded-xl border border-dashed border-outline-variant/50 bg-surface-container-lowest flex flex-col items-center justify-center text-center gap-2.5">
            <span className="material-symbols-outlined text-3xl text-on-surface-variant/60">
              timeline
            </span>
            <p className="text-sm font-semibold text-on-surface">
              {weightEvolution.points.length === 1
                ? `Tienes 1 medición registrada (${weightEvolution.points[0].weightKg.toFixed(1)} kg el ${formatShortDateEs(weightEvolution.points[0].date)})`
                : 'Aún no hay mediciones históricas de peso'}
            </p>
            <p className="text-xs text-on-surface-variant max-w-md">
              Registra 2 o más mediciones en Perfil del Atleta para ver tu curva real de evolución corporal.
            </p>
            <button
              type="button"
              onClick={() => navigate('perfil-atleta')}
              className="min-h-[40px] mt-1 px-4 py-2 rounded-lg bg-primary text-on-primary text-xs font-semibold cursor-pointer"
            >
              Ir a Perfil del Atleta
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="w-full h-52 bg-surface-container-lowest rounded-xl border border-surface-container p-4 flex flex-col justify-between">
              <svg
                className="w-full h-36 overflow-visible"
                preserveAspectRatio="none"
                viewBox="0 0 600 120"
              >
                {[20, 60, 100].map(y => (
                  <line
                    key={y}
                    x1="0"
                    x2="600"
                    y1={y}
                    y2={y}
                    stroke="currentColor"
                    className="text-surface-container-highest"
                    strokeDasharray="3 3"
                    strokeWidth="1"
                  />
                ))}
                {(() => {
                  const pts = weightEvolution.points;
                  const minW = (weightEvolution.minWeightKg ?? 0) - 0.5;
                  const maxW = (weightEvolution.maxWeightKg ?? 100) + 0.5;
                  const range = Math.max(1, maxW - minW);
                  const coords = pts.map((p, idx) => {
                    const x = pts.length > 1 ? (idx / (pts.length - 1)) * 580 + 10 : 300;
                    const y = 104 - ((p.weightKg - minW) / range) * 86;
                    return { x, y, p, idx };
                  });
                  const linePath = coords
                    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`)
                    .join(' ');
                  const areaPath = `${linePath} L ${coords[coords.length - 1].x} 112 L ${coords[0].x} 112 Z`;

                  return (
                    <>
                      <path d={areaPath} className="fill-primary/10" />
                      <path
                        d={linePath}
                        fill="none"
                        stroke="currentColor"
                        className="text-primary"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      {coords.map(c => {
                        const isSelected = activeWeightPoint?.id === c.p.id;
                        return (
                          <circle
                            key={c.p.id}
                            cx={c.x}
                            cy={c.y}
                            r={isSelected ? 6 : 4.5}
                            onClick={() => setSelectedWeightIndex(c.idx)}
                            className={`cursor-pointer transition-all ${
                              isSelected
                                ? 'fill-primary stroke-2 stroke-surface-container-lowest'
                                : 'fill-surface-container-lowest stroke-2 stroke-primary hover:fill-primary'
                            }`}
                          />
                        );
                      })}
                    </>
                  );
                })()}
              </svg>

              <div className="flex items-center justify-between text-[11px] font-mono text-on-surface-variant tabular-nums pt-1 border-t border-surface-container">
                <span>{formatShortDateEs(weightEvolution.points[0].date)}</span>
                {activeWeightPoint && (
                  <span className="text-on-surface font-semibold">
                    {formatShortDateEs(activeWeightPoint.date)} · {activeWeightPoint.weightKg.toFixed(1)} kg
                    {typeof activeWeightPoint.bodyFatPct === 'number'
                      ? ` · ${activeWeightPoint.bodyFatPct}% grasa`
                      : ''}
                    {activeWeightPoint.notes ? ` · ${activeWeightPoint.notes}` : ''}
                  </span>
                )}
                <span>
                  {formatShortDateEs(weightEvolution.points[weightEvolution.points.length - 1].date)}
                </span>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* ============================================================ */}
      {/* 2. PROGRESIÓN DE FUERZA Y VOLUMEN SEMANAL (workoutLogs)      */}
      {/* ============================================================ */}
      <section className="p-3.5 sm:p-5 rounded-xl bg-surface-container-low border border-surface-container flex flex-col gap-3.5 sm:gap-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-surface-container pb-3">
          <div>
            <h2 className="font-headline-sm text-base font-bold text-on-surface">
              2. Progresión de Fuerza y Volumen Semanal
            </h2>
            <p className="hidden sm:block text-xs text-on-surface-variant mt-0.5">
              Peso máximo levantado (kg), series efectivas semanales y tonelaje total en tus entrenamientos (calentamiento excluido)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
            <select
              value={selectedMuscle}
              onChange={e => {
                setSelectedMuscle(
                  e.target.value as MuscleGroup | MuscleFilterCategory | MuscleMacroRegion | 'all'
                );
                setSelectedExerciseKey('auto');
                setSelectedLiftPointIndex(null);
              }}
              aria-label="Filtrar por subgrupo o macro-grupo muscular"
              className="min-h-11 sm:min-h-[38px] w-full sm:w-auto sm:max-w-[240px] px-3 py-1.5 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden cursor-pointer"
            >
              <option value="all">Todos los subgrupos musculares</option>
              <optgroup label="Macro-grupos">
                {MACRO_FILTER_ORDER.map(mf => (
                  <option key={`macro_${mf}`} value={mf}>
                    Macro: {MACRO_FILTER_META[mf].label}
                  </option>
                ))}
              </optgroup>
              {MACRO_REGION_ORDER.map(regionKey => (
                <optgroup key={regionKey} label={MACRO_REGION_META[regionKey].label}>
                  {MACRO_REGION_META[regionKey].subgroups.map(sg => (
                    <option key={sg} value={sg}>
                      {MUSCLE_SUBGROUP_LABELS[sg]}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>

            <select
              value={selectedLiftSummary?.canonicalId || 'auto'}
              onChange={e => {
                setSelectedExerciseKey(e.target.value);
                setSelectedLiftPointIndex(null);
              }}
              aria-label="Seleccionar ejercicio"
              disabled={availableExercises.length === 0}
              className="min-h-11 sm:min-h-[38px] w-full sm:w-auto sm:max-w-[230px] px-3 py-1.5 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden cursor-pointer disabled:opacity-50"
            >
              {availableExercises.length === 0 ? (
                <option value="auto">Sin ejercicios registrados</option>
              ) : (
                availableExercises.map(ex => (
                  <option key={ex.canonicalId} value={ex.canonicalId}>
                    {ex.exerciseName} ({ex.historyPoints.length})
                  </option>
                ))
              )}
            </select>

            <div className="flex items-center gap-1 p-1 bg-surface-container rounded-lg w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setStrengthViewMode('chart')}
                className={`min-h-10 sm:min-h-[32px] flex-1 sm:flex-initial px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  strengthViewMode === 'chart'
                    ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Gráficos
              </button>
              <button
                type="button"
                onClick={() => setStrengthViewMode('table')}
                className={`min-h-10 sm:min-h-[32px] flex-1 sm:flex-initial px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  strengthViewMode === 'table'
                    ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Tabla semanal
              </button>
            </div>
          </div>
        </div>

        {/* Strength KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 text-xs">
          <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
            <span className="text-on-surface-variant block">Volumen efectivo total</span>
            <span className="text-lg font-bold text-on-surface tabular-nums mt-0.5 block">
              {totalEffectiveTonnageKg.toLocaleString('es-ES')} kg
            </span>
            <span className="text-[11px] text-on-surface-variant tabular-nums">
              {totalWarmupSets} series calentamiento excluidas
            </span>
          </div>

          <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
            <span className="text-on-surface-variant block">Series efectivas / Sesiones</span>
            <span className="text-lg font-bold text-primary tabular-nums mt-0.5 block">
              {totalEffectiveSets} series · {completedSessionsCount} ses.
            </span>
            <span className="text-[11px] text-on-surface-variant tabular-nums">
              RIR medio: {recoveryIndicators.averageEffectiveRir ?? '—'}
            </span>
          </div>

          <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
            <span className="text-on-surface-variant block">
              Máx. levantado ({selectedLiftSummary ? selectedLiftSummary.exerciseName : 'Ejercicio'})
            </span>
            <span className="text-lg font-bold text-on-surface tabular-nums mt-0.5 block">
              {selectedLiftSummary && selectedLiftSummary.allTimeBestWeightKg > 0
                ? `${selectedLiftSummary.allTimeBestWeightKg} kg × ${selectedLiftSummary.allTimeBestReps}`
                : '—'}
            </span>
            <span className="text-[11px] text-on-surface-variant tabular-nums">
              1RM est.: {selectedLiftSummary?.allTimeBest1RM ? `${selectedLiftSummary.allTimeBest1RM} kg` : '—'}
            </span>
          </div>

          <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
            <span className="text-on-surface-variant block">Carga Aguda/Crónica (ACWR)</span>
            <span className="text-lg font-bold text-on-surface tabular-nums mt-0.5 block">
              {acwr.isCalculable && acwr.acwrTonnageRatio !== null ? acwr.acwrTonnageRatio : 'En curso'}
            </span>
            <span className="text-[11px] text-on-surface-variant truncate block">
              {acwr.isCalculable ? acwr.statusLabel : `${acwr.availableHistoryDays}/35 días base`}
            </span>
          </div>
        </div>

        {/* Two Sub-Charts: Exercise Max Weight + Weekly Effective Volume & Sets */}
        {strengthViewMode === 'chart' ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 sm:gap-4">
            {/* Sub-chart A: Selected Exercise Max Weight & 1RM Progression */}
            <div className="p-3.5 sm:p-4 rounded-xl bg-surface-container-lowest border-0 sm:border sm:border-surface-container flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-on-surface truncate">
                    {selectedLiftSummary
                      ? `Carga máxima: ${selectedLiftSummary.exerciseName}`
                      : 'Curva de carga máxima por ejercicio'}
                  </h3>
                  <p className="text-[11px] text-on-surface-variant">
                    Peso máximo (kg) y 1RM estimado Epley por sesión
                  </p>
                </div>
                {selectedLiftSummary && (
                  <span className="text-[11px] font-mono text-on-surface-variant tabular-nums shrink-0">
                    {selectedLiftSummary.historyPoints.length} sesiones
                  </span>
                )}
              </div>

              {!selectedLiftSummary || selectedLiftSummary.historyPoints.length < 2 ? (
                <div className="py-10 px-4 rounded-lg border border-dashed border-outline-variant/50 flex flex-col items-center justify-center text-center gap-2">
                  <span className="material-symbols-outlined text-2xl text-on-surface-variant/60">
                    fitness_center
                  </span>
                  <p className="text-xs font-semibold text-on-surface">
                    {selectedLiftSummary && selectedLiftSummary.historyPoints.length === 1
                      ? `1 sesión registrada (${selectedLiftSummary.historyPoints[0].bestWeightKg} kg × ${selectedLiftSummary.historyPoints[0].bestReps})`
                      : 'Sin sesiones suficientes para este ejercicio'}
                  </p>
                  <p className="text-[11px] text-on-surface-variant max-w-xs">
                    Registra 2 o más sesiones completando series efectivas para ver tu curva de fuerza.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate('registro-de-entrenamiento')}
                    className="min-h-[36px] mt-1 px-3.5 py-1.5 rounded-lg bg-primary text-on-primary text-xs font-semibold cursor-pointer"
                  >
                    Registrar entreno
                  </button>
                </div>
              ) : (
                <>
                  <svg
                    className="w-full h-40 overflow-visible"
                    preserveAspectRatio="none"
                    viewBox="0 0 500 130"
                  >
                    {[20, 65, 110].map(y => (
                      <line
                        key={y}
                        x1="0"
                        x2="500"
                        y1={y}
                        y2={y}
                        stroke="currentColor"
                        className="text-surface-container"
                        strokeDasharray="3 3"
                      />
                    ))}
                    {(() => {
                      const pts = selectedLiftSummary.historyPoints;
                      const vals = pts.flatMap(p => [p.bestWeightKg, p.estimated1RM]);
                      const minV = Math.max(0, Math.min(...vals) - 5);
                      const maxV = Math.max(...vals) + 5;
                      const range = Math.max(1, maxV - minV);

                      const coords = pts.map((p, idx) => {
                        const x = (idx / (pts.length - 1)) * 480 + 10;
                        const yWeight = 112 - ((p.bestWeightKg - minV) / range) * 90;
                        const y1rm = 112 - ((p.estimated1RM - minV) / range) * 90;
                        return { x, yWeight, y1rm, p, idx };
                      });

                      const pathWeight = coords
                        .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.yWeight}`)
                        .join(' ');
                      const path1rm = coords
                        .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y1rm}`)
                        .join(' ');

                      return (
                        <>
                          <path
                            d={path1rm}
                            fill="none"
                            stroke="currentColor"
                            className="text-secondary"
                            strokeDasharray="4 3"
                            strokeWidth="2"
                          />
                          <path
                            d={pathWeight}
                            fill="none"
                            stroke="currentColor"
                            className="text-primary"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                          />
                          {coords.map(c => {
                            const selected = activeLiftPoint?.workoutId === c.p.workoutId && activeLiftPoint?.date === c.p.date;
                            return (
                              <g key={`${c.p.date}_${c.idx}`}>
                                <circle
                                  cx={c.x}
                                  cy={c.y1rm}
                                  r={3}
                                  className="fill-secondary"
                                />
                                <circle
                                  cx={c.x}
                                  cy={c.yWeight}
                                  r={selected ? 5.5 : 4}
                                  onClick={() => setSelectedLiftPointIndex(c.idx)}
                                  className="fill-primary stroke-2 stroke-surface-container-lowest cursor-pointer"
                                />
                              </g>
                            );
                          })}
                        </>
                      );
                    })()}
                  </svg>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-2 border-t border-surface-container tabular-nums">
                    <div className="flex items-center gap-3 text-on-surface-variant">
                      <span>— Peso máx (kg)</span>
                      <span className="text-secondary">--- 1RM est. (kg)</span>
                    </div>
                    {activeLiftPoint && (
                      <span className="font-mono text-on-surface font-semibold">
                        {formatShortDateEs(activeLiftPoint.date)}: {activeLiftPoint.bestWeightKg} kg ×{' '}
                        {activeLiftPoint.bestReps} (1RM {activeLiftPoint.estimated1RM} kg)
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Sub-chart B: Weekly Effective Volume & Sets */}
            <div className="p-3.5 sm:p-4 rounded-xl bg-surface-container-lowest border-0 sm:border sm:border-surface-container flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-on-surface">
                    Volumen y series efectivas semanales
                  </h3>
                  <p className="text-[11px] text-on-surface-variant">
                    Tonelaje efectivo (kg) y series válidas por semana
                  </p>
                </div>
                <span className="text-[11px] font-mono text-on-surface-variant tabular-nums">
                  {weeklyBuckets.length} sem.
                </span>
              </div>

              {!hasWeeklyStrengthData ? (
                <div className="py-10 px-4 rounded-lg border border-dashed border-outline-variant/50 flex flex-col items-center justify-center text-center gap-2">
                  <span className="material-symbols-outlined text-2xl text-on-surface-variant/60">
                    bar_chart
                  </span>
                  <p className="text-xs font-semibold text-on-surface">
                    Sin volumen registrado en este período
                  </p>
                  <p className="text-[11px] text-on-surface-variant max-w-xs">
                    Completa sesiones de entrenamiento para graficar tus series efectivas semanales y el tonelaje acumulado.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate('registro-de-entrenamiento')}
                    className="min-h-[36px] mt-1 px-3.5 py-1.5 rounded-lg bg-primary text-on-primary text-xs font-semibold cursor-pointer"
                  >
                    Iniciar entrenamiento
                  </button>
                </div>
              ) : (
                <>
                  <div className="h-40 flex items-end justify-between gap-1.5 pt-2">
                    {weeklyBuckets.map((b, idx) => {
                      const heightPct =
                        b.effectiveTonnageKg > 0
                          ? Math.max(10, Math.round((b.effectiveTonnageKg / maxWeeklyTonnage) * 100))
                          : 4;
                      const isSel = selectedWeekIndex === idx;
                      return (
                        <button
                          key={b.weekStart}
                          type="button"
                          onClick={() => setSelectedWeekIndex(idx)}
                          title={`${b.label}: ${b.effectiveTonnageKg.toLocaleString('es-ES')} kg · ${b.effectiveSets} series`}
                          className="flex-1 h-full flex flex-col items-center justify-end gap-1 group cursor-pointer"
                        >
                          <span className="text-[10px] font-mono text-on-surface-variant tabular-nums opacity-0 group-hover:opacity-100">
                            {b.effectiveSets}s
                          </span>
                          <div
                            className={`w-full max-w-[28px] rounded-t transition-colors ${
                              b.effectiveTonnageKg <= 0
                                ? 'bg-surface-container'
                                : isSel
                                  ? 'bg-primary ring-2 ring-primary/40'
                                  : 'bg-primary/80 group-hover:bg-primary'
                            }`}
                            style={{ height: `${heightPct}%` }}
                          />
                          <span className="text-[10px] font-mono text-on-surface-variant tabular-nums">
                            S{b.weekIndex}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-2 border-t border-surface-container tabular-nums">
                    {activeWeekBucket ? (
                      <>
                        <span className="font-semibold text-on-surface">{activeWeekBucket.label}</span>
                        <span className="font-mono text-primary font-semibold">
                          {activeWeekBucket.effectiveTonnageKg.toLocaleString('es-ES')} kg ·{' '}
                          {activeWeekBucket.effectiveSets} series · {activeWeekBucket.completedSessions} ses.
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="text-on-surface-variant">
                          Pulsa una semana para inspeccionar series y tonelaje
                        </span>
                        <span className="font-mono text-on-surface">
                          Pico semanal: {maxWeeklyTonnage.toLocaleString('es-ES')} kg ({maxWeeklySets} series máx.)
                        </span>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto bg-surface-container-lowest rounded-xl border border-surface-container">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-surface-container/40 text-on-surface-variant font-semibold border-b border-surface-container">
                  <th className="py-2.5 px-4">Semana</th>
                  <th className="py-2.5 px-4">Rango</th>
                  <th className="py-2.5 px-4 text-right">Volumen efectivo</th>
                  <th className="py-2.5 px-4 text-right">Series efectivas</th>
                  <th className="py-2.5 px-4 text-right">Sesiones</th>
                  <th className="py-2.5 px-4 text-right">RIR medio</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container tabular-nums">
                {weeklyBuckets.map(b => (
                  <tr key={b.weekStart} className="hover:bg-surface-container/30">
                    <td className="py-2.5 px-4 font-semibold">Semana {b.weekIndex}</td>
                    <td className="py-2.5 px-4 font-mono text-on-surface-variant">
                      {b.weekStart} – {b.weekEnd}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold text-primary">
                      {b.effectiveTonnageKg.toLocaleString('es-ES')} kg
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono">{b.effectiveSets}</td>
                    <td className="py-2.5 px-4 text-right font-mono">{b.completedSessions}</td>
                    <td className="py-2.5 px-4 text-right font-mono">{b.averageRir ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Weekly Volume Breakdown by Specific Subgroup vs Macro-group */}
        <div className="p-3.5 sm:p-4 rounded-xl bg-surface-container-lowest border-0 sm:border sm:border-surface-container flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-on-surface">
                Volumen Semanal por Subgrupo Muscular
              </h3>
              <p className="hidden sm:block text-[11px] text-on-surface-variant">
                Series efectivas semanales promedio ({muscleVolumeBreakdown.weeksSpan} sem.) y distribución total — historial retrocompatible
              </p>
            </div>
            <div className="flex flex-nowrap items-center gap-1 p-1 bg-surface-container rounded-lg self-start sm:self-auto overflow-x-auto no-scrollbar max-w-full">
              <button
                type="button"
                onClick={() => setVolumeBreakdownMode('subgroup')}
                className={`shrink-0 whitespace-nowrap min-h-[38px] sm:min-h-[32px] px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  volumeBreakdownMode === 'subgroup'
                    ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Subgrupo específico
              </button>
              <button
                type="button"
                onClick={() => setVolumeBreakdownMode('macro')}
                className={`shrink-0 whitespace-nowrap min-h-[38px] sm:min-h-[32px] px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  volumeBreakdownMode === 'macro'
                    ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Vista agrupada
              </button>
            </div>
          </div>

          {muscleVolumeBreakdown.totalEffectiveSets === 0 ? (
            <p className="text-xs text-on-surface-variant py-4 text-center">
              Sin series efectivas registradas en este rango para desglosar volumen por subgrupo muscular.
            </p>
          ) : volumeBreakdownMode === 'subgroup' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {muscleVolumeBreakdown.bySubgroup
                .filter(item => item.effectiveSets > 0)
                .map(item => {
                  const pctOfTarget = Math.min(
                    100,
                    Math.round((item.weeklyAvgSets / Math.max(1, item.recommendedMaxWeeklySets)) * 100)
                  );
                  return (
                    <div
                      key={item.subgroup}
                      className="p-3 rounded-lg bg-surface-container-low/60 border-0 sm:border sm:border-surface-container flex flex-col gap-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-xs font-bold text-on-surface block truncate">
                            {item.label}
                          </span>
                          <span className="text-[10px] text-on-surface-variant block">
                            {item.macroRegionLabel} · {item.exercisesCount}{' '}
                            {item.exercisesCount === 1 ? 'ejercicio' : 'ejercicios'}
                          </span>
                        </div>
                        <span className="text-xs font-mono font-bold text-primary tabular-nums shrink-0">
                          {item.weeklyAvgSets.toFixed(1)} s/sem
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-sm bg-surface-container overflow-hidden">
                        <div
                          className="h-full bg-primary transition-all duration-300"
                          style={{ width: `${Math.max(4, pctOfTarget)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-mono text-on-surface-variant tabular-nums">
                        <span>{item.effectiveSets} series ({item.sharePct}%)</span>
                        <span>Ref: {item.recommendedMinWeeklySets}-{item.recommendedMaxWeeklySets}/sem</span>
                      </div>
                    </div>
                  );
                })}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {muscleVolumeBreakdown.byMacroGroup.map(item => (
                <div
                  key={item.macroFilter}
                  className="p-3 rounded-lg bg-surface-container-low/60 border-0 sm:border sm:border-surface-container flex flex-col gap-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-on-surface">{item.label}</span>
                    <span className="text-xs font-mono font-bold text-primary tabular-nums">
                      {item.weeklyAvgSets.toFixed(1)} s/sem
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-sm bg-surface-container overflow-hidden">
                    <div
                      className="h-full bg-primary transition-all duration-300"
                      style={{ width: `${Math.max(item.effectiveSets > 0 ? 4 : 0, Math.min(100, item.sharePct * 2.5))}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-on-surface-variant tabular-nums">
                    <span>{item.effectiveSets} series ({item.sharePct}%)</span>
                    <span>{item.effectiveTonnageKg.toLocaleString('es-ES')} kg</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Quick Primary Lift Selection Bar */}
        {Object.keys(exerciseProgressions).length > 0 && (
          <div className="flex flex-nowrap overflow-x-auto no-scrollbar items-center gap-1.5 text-xs pb-0.5">
            <span className="hidden sm:inline text-on-surface-variant mr-1 shrink-0">Básicos con historial:</span>
            {PRIMARY_COMPOUND_LIFTS.filter(l => exerciseProgressions[l.canonicalId]?.historyPoints.length).map(
              lift => (
                <button
                  key={lift.canonicalId}
                  type="button"
                  onClick={() => {
                    setSelectedExerciseKey(lift.canonicalId);
                    setSelectedLiftPointIndex(null);
                  }}
                  className={`min-h-11 sm:min-h-[32px] shrink-0 whitespace-nowrap px-3 sm:px-2.5 py-1 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                    selectedLiftSummary?.canonicalId === lift.canonicalId
                      ? 'bg-primary text-on-primary border-primary'
                      : 'bg-surface-container-lowest text-on-surface border-surface-container hover:bg-surface-container'
                  }`}
                >
                  {lift.name}
                </button>
              )
            )}
          </div>
        )}
      </section>

      {/* ============================================================ */}
      {/* 3. EVOLUCIÓN DE RUNNING & FONDOS (cardioSessions)            */}
      {/* ============================================================ */}
      <section className="p-3.5 sm:p-5 rounded-xl bg-surface-container-low border border-surface-container flex flex-col gap-3.5 sm:gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-surface-container pb-3">
          <div>
            <h2 className="font-headline-sm text-base font-bold text-on-surface">
              3. Evolución de Running &amp; Fondos
            </h2>
            <p className="hidden sm:block text-xs text-on-surface-variant mt-0.5">
              Distancia semanal acumulada (km) y ritmo medio ponderado (min/km) de tus sesiones de running
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('cardio-y-hiit')}
            className="min-h-11 sm:min-h-[38px] px-3.5 py-1.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer self-start sm:self-auto"
          >
            <span className="material-symbols-outlined text-[16px]">directions_run</span>
            <span>Registrar running</span>
          </button>
        </div>

        {/* Running KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 text-xs">
          <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
            <span className="text-on-surface-variant block">Km esta semana</span>
            <span className="text-lg font-bold text-on-surface tabular-nums mt-0.5 block">
              {runningAnalytics.currentWeekKm.toFixed(1)} km
            </span>
            <span className="text-[11px] text-on-surface-variant tabular-nums">
              {runningAnalytics.currentWeekSessions} sesiones
            </span>
          </div>
          <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
            <span className="text-on-surface-variant block">Distancia total acumulada</span>
            <span className="text-lg font-bold text-primary tabular-nums mt-0.5 block">
              {runningAnalytics.totalDistanceKm.toFixed(1)} km
            </span>
            <span className="text-[11px] text-on-surface-variant tabular-nums">
              {runningAnalytics.totalSessions} sesiones running
            </span>
          </div>
          <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
            <span className="text-on-surface-variant block">Ritmo medio global</span>
            <span className="text-lg font-bold text-on-surface tabular-nums mt-0.5 block">
              {formatPaceMinPerKm(runningAnalytics.avgPaceSecPerKm)}
            </span>
          </div>
          <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
            <span className="text-on-surface-variant block">Fondo más largo</span>
            <span className="text-lg font-bold text-on-surface tabular-nums mt-0.5 block">
              {runningAnalytics.longestRunKm > 0 ? `${runningAnalytics.longestRunKm.toFixed(1)} km` : '—'}
            </span>
          </div>
        </div>

        {!runningAnalytics.hasChartData ? (
          <div className="py-10 px-4 rounded-xl border border-dashed border-outline-variant/50 bg-surface-container-lowest flex flex-col items-center justify-center text-center gap-2.5">
            <span className="material-symbols-outlined text-3xl text-on-surface-variant/60">
              directions_run
            </span>
            <p className="text-sm font-semibold text-on-surface">
              {runningAnalytics.totalSessions === 1
                ? `1 sesión de running registrada (${runningAnalytics.totalDistanceKm.toFixed(1)} km · ${formatPaceMinPerKm(runningAnalytics.avgPaceSecPerKm)})`
                : 'Sin sesiones de running registradas todavía'}
            </p>
            <p className="text-xs text-on-surface-variant max-w-md">
              Registra 2 o más sesiones de running con distancia y tiempo para visualizar tu evolución semanal de kilómetros y ritmo medio.
            </p>
            <button
              type="button"
              onClick={() => navigate('cardio-y-hiit')}
              className="min-h-[40px] mt-1 px-4 py-2 rounded-lg bg-primary text-on-primary text-xs font-semibold cursor-pointer"
            >
              Ir a Running &amp; Cardio
            </button>
          </div>
        ) : (
          <div className="p-4 rounded-xl bg-surface-container-lowest border border-surface-container flex flex-col gap-3">
            <div className="h-44 flex items-end justify-between gap-2 pt-2">
              {runningAnalytics.weeklyBuckets.map((b, idx) => {
                const heightPct =
                  b.distanceKm > 0
                    ? Math.max(12, Math.round((b.distanceKm / maxRunningWeekKm) * 100))
                    : 4;
                const isSel = selectedRunWeekIndex === idx;
                return (
                  <button
                    key={b.weekStart}
                    type="button"
                    onClick={() => setSelectedRunWeekIndex(idx)}
                    title={`${b.labelFull}: ${b.distanceKm} km · ${formatPaceMinPerKm(b.avgPaceSecPerKm)}`}
                    className="flex-1 h-full flex flex-col items-center justify-end gap-1 group cursor-pointer"
                  >
                    <span className="text-[10px] font-mono text-on-surface tabular-nums">
                      {b.distanceKm > 0 ? `${b.distanceKm}k` : ''}
                    </span>
                    <div
                      className={`w-full max-w-[34px] rounded-t transition-colors ${
                        b.distanceKm <= 0
                          ? 'bg-surface-container'
                          : isSel
                            ? 'bg-tertiary ring-2 ring-tertiary/40'
                            : 'bg-tertiary/80 group-hover:bg-tertiary'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                    <span className="text-[10px] font-mono text-on-surface-variant tabular-nums">
                      {b.labelShort}
                    </span>
                    <span className="text-[10px] font-mono text-on-surface-variant/80 tabular-nums hidden sm:inline">
                      {b.avgPaceSecPerKm
                        ? `${Math.floor(b.avgPaceSecPerKm / 60)}:${String(b.avgPaceSecPerKm % 60).padStart(2, '0')}`
                        : '—'}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-2 border-t border-surface-container tabular-nums">
              {activeRunWeek ? (
                <>
                  <span className="font-semibold text-on-surface">{activeRunWeek.labelFull}</span>
                  <span className="font-mono text-tertiary font-semibold">
                    {activeRunWeek.distanceKm} km · {activeRunWeek.sessionsCount} sesiones · Ritmo{' '}
                    {formatPaceMinPerKm(activeRunWeek.avgPaceSecPerKm)}
                  </span>
                </>
              ) : (
                <>
                  <span className="text-on-surface-variant">
                    Barras: km semanales · Etiqueta inferior: ritmo medio (min/km)
                  </span>
                  <span className="font-mono text-on-surface">
                    Rango ritmo: {formatPaceMinPerKm(paceBounds.min + 15)} –{' '}
                    {formatPaceMinPerKm(paceBounds.max - 15)}
                  </span>
                </>
              )}
            </div>
          </div>
        )}
      </section>

      {/* ============================================================ */}
      {/* 4. ADHERENCIA NUTRICIONAL (Últimos 7 / 30 días)              */}
      {/* ============================================================ */}
      <section className="p-3.5 sm:p-5 rounded-xl bg-surface-container-low border border-surface-container flex flex-col gap-3.5 sm:gap-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-surface-container pb-3">
          <div>
            <h2 className="font-headline-sm text-base font-bold text-on-surface">
              4. Adherencia Nutricional Real
            </h2>
            <p className="hidden sm:block text-xs text-on-surface-variant mt-0.5">
              Comparativa de calorías y proteína consumidas en Registro Diario frente a la meta de tu Protocolo Nutricional
            </p>
          </div>

          <div className="flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar max-w-full pb-0.5">
            <div className="flex items-center gap-1 p-1 bg-surface-container rounded-lg shrink-0">
              <button
                type="button"
                onClick={() => {
                  setNutritionWindow(7);
                  setSelectedNutritionDayIndex(null);
                }}
                className={`min-h-11 sm:min-h-[34px] px-3 py-1 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  nutritionWindow === 7
                    ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                7 días
              </button>
              <button
                type="button"
                onClick={() => {
                  setNutritionWindow(30);
                  setSelectedNutritionDayIndex(null);
                }}
                className={`min-h-11 sm:min-h-[34px] px-3 py-1 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  nutritionWindow === 30
                    ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                30 días
              </button>
            </div>

            <div className="flex items-center gap-1 p-1 bg-surface-container rounded-lg shrink-0">
              <button
                type="button"
                onClick={() => setNutritionMetric('calories')}
                className={`min-h-11 sm:min-h-[34px] px-3 py-1 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  nutritionMetric === 'calories'
                    ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Calorías (kcal)
              </button>
              <button
                type="button"
                onClick={() => setNutritionMetric('protein')}
                className={`min-h-11 sm:min-h-[34px] px-3 py-1 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  nutritionMetric === 'protein'
                    ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Proteína (g)
              </button>
            </div>
          </div>
        </div>

        {/* Adherence KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 text-xs">
          <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
            <span className="text-on-surface-variant block">Días con registro</span>
            <span className="text-lg font-bold text-on-surface tabular-nums mt-0.5 block">
              {nutritionAdherence.loggedDaysCount} / {nutritionAdherence.windowDays}
            </span>
            <span className="text-[11px] text-on-surface-variant tabular-nums">
              {nutritionAdherence.targetCalories > 0
                ? `${nutritionAdherence.daysOnCalorieTargetCount} días en rango (±15%)`
                : 'Configura meta en Protocolo'}
            </span>
          </div>

          <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
            <span className="text-on-surface-variant block">Promedio calórico real</span>
            <span className="text-lg font-bold text-primary tabular-nums mt-0.5 block">
              {nutritionAdherence.loggedDaysCount > 0
                ? `${nutritionAdherence.avgCalories.toLocaleString('es-ES')} kcal`
                : '—'}
            </span>
            <span className="text-[11px] text-on-surface-variant tabular-nums">
              Meta: {nutritionAdherence.targetCalories > 0 ? `${nutritionAdherence.targetCalories} kcal` : 'Pendiente'}
              {nutritionAdherence.avgCalorieAdherencePct !== null
                ? ` (${nutritionAdherence.avgCalorieAdherencePct}%)`
                : ''}
            </span>
          </div>

          <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
            <span className="text-on-surface-variant block">Promedio proteico real</span>
            <span className="text-lg font-bold text-on-surface tabular-nums mt-0.5 block">
              {nutritionAdherence.loggedDaysCount > 0 ? `${nutritionAdherence.avgProteinG} g` : '—'}
            </span>
            <span className="text-[11px] text-on-surface-variant tabular-nums">
              Meta: {nutritionAdherence.targetProteinG > 0 ? `${nutritionAdherence.targetProteinG} g` : 'Pendiente'}
              {nutritionAdherence.avgProteinAdherencePct !== null
                ? ` (${nutritionAdherence.avgProteinAdherencePct}%)`
                : ''}
            </span>
          </div>

          <div className="p-3 rounded-lg bg-surface-container-lowest border-0 sm:border sm:border-surface-container">
            <span className="text-on-surface-variant block">Hidratación promedio</span>
            <span className="text-lg font-bold text-on-surface tabular-nums mt-0.5 block">
              {nutritionAdherence.avgWaterLiters > 0
                ? `${nutritionAdherence.avgWaterLiters.toFixed(2)} L`
                : '0.00 L'}
            </span>
            <span className="text-[11px] text-on-surface-variant">En días activos del rango</span>
          </div>
        </div>

        {!nutritionAdherence.hasChartData ? (
          <div className="py-10 px-4 rounded-xl border border-dashed border-outline-variant/50 bg-surface-container-lowest flex flex-col items-center justify-center text-center gap-2.5">
            <span className="material-symbols-outlined text-3xl text-on-surface-variant/60">
              restaurant_menu
            </span>
            <p className="text-sm font-semibold text-on-surface">
              {nutritionAdherence.loggedDaysCount === 1
                ? 'Solo 1 día con registros en este período'
                : `Sin registros alimentarios en los últimos ${nutritionAdherence.windowDays} días`}
            </p>
            <p className="text-xs text-on-surface-variant max-w-md">
              Registra 2 o más días de comidas en Registro Diario para comparar tus calorías y proteína frente a tu meta diaria.
            </p>
            <button
              type="button"
              onClick={() => navigate('registro-diario')}
              className="min-h-[40px] mt-1 px-4 py-2 rounded-lg bg-primary text-on-primary text-xs font-semibold cursor-pointer"
            >
              Ir a Registro Diario
            </button>
          </div>
        ) : (
          <div className="p-4 rounded-xl bg-surface-container-lowest border border-surface-container flex flex-col gap-3">
            <div className="relative h-48 pt-4 flex items-end justify-between gap-1">
              {/* Target reference line */}
              {(nutritionMetric === 'calories'
                ? nutritionAdherence.targetCalories
                : nutritionAdherence.targetProteinG) > 0 && (
                <div
                  className="absolute left-0 right-0 border-t border-dashed border-primary/70 pointer-events-none z-0 flex justify-end"
                  style={{
                    bottom: `${Math.min(
                      96,
                      Math.max(
                        8,
                        Math.round(
                          ((nutritionMetric === 'calories'
                            ? nutritionAdherence.targetCalories
                            : nutritionAdherence.targetProteinG) /
                            maxNutritionChartVal) *
                            100
                        )
                      )
                    )}%`,
                  }}
                >
                  <span className="text-[10px] font-mono text-primary bg-surface-container-lowest px-1 -mt-2.5 tabular-nums">
                    Meta:{' '}
                    {nutritionMetric === 'calories'
                      ? `${nutritionAdherence.targetCalories} kcal`
                      : `${nutritionAdherence.targetProteinG} g`}
                  </span>
                </div>
              )}

              {nutritionAdherence.days.map((d, idx) => {
                const value = nutritionMetric === 'calories' ? d.calories : d.protein;
                const heightPct = d.hasData
                  ? Math.max(8, Math.min(100, Math.round((value / maxNutritionChartVal) * 100)))
                  : 4;
                const isSel = activeNutritionDay?.dateStr === d.dateStr;

                return (
                  <button
                    key={d.dateStr}
                    type="button"
                    onClick={() => setSelectedNutritionDayIndex(idx)}
                    title={
                      d.hasData
                        ? `${d.dateStr}: ${d.calories} kcal · ${d.protein}g P · ${d.waterLiters} L`
                        : `${d.dateStr}: Sin registro`
                    }
                    className="flex-1 h-full flex flex-col items-center justify-end gap-1 z-10 cursor-pointer group"
                  >
                    <div
                      className={`w-full max-w-[24px] rounded-t transition-colors ${
                        !d.hasData
                          ? 'bg-surface-container'
                          : isSel
                            ? 'bg-primary ring-2 ring-primary/40'
                            : nutritionMetric === 'calories'
                              ? 'bg-primary/80 group-hover:bg-primary'
                              : 'bg-secondary/85 group-hover:bg-secondary'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                    {(nutritionWindow === 7 || idx % 5 === 0 || idx === nutritionAdherence.days.length - 1) && (
                      <span className="text-[10px] font-mono text-on-surface-variant tabular-nums">
                        {d.labelShort}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-2 border-t border-surface-container tabular-nums">
              {activeNutritionDay ? (
                activeNutritionDay.hasData ? (
                  <>
                    <span className="font-semibold text-on-surface">
                      {formatShortDateEs(activeNutritionDay.dateStr)} · {activeNutritionDay.mealCount} comidas
                    </span>
                    <span className="font-mono text-on-surface font-semibold">
                      {activeNutritionDay.calories} kcal · P {activeNutritionDay.protein}g · C{' '}
                      {activeNutritionDay.carbs}g · G {activeNutritionDay.fats}g ·{' '}
                      {activeNutritionDay.waterLiters.toFixed(2)} L agua
                    </span>
                  </>
                ) : (
                  <span className="text-on-surface-variant">
                    {formatShortDateEs(activeNutritionDay.dateStr)}: Sin registro (excluido del promedio para no sesgar a cero)
                  </span>
                )
              ) : (
                <span className="text-on-surface-variant">
                  Pulsa un día para inspeccionar calorías, proteína y agua registrada
                </span>
              )}
            </div>
          </div>
        )}
      </section>

      {/* ============================================================ */}
      {/* 5. RÉCORDS PERSONALES REALES (1RM Epley)                     */}
      {/* ============================================================ */}
      <section className="p-3.5 sm:p-5 rounded-xl bg-surface-container-low border border-surface-container flex flex-col gap-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-surface-container pb-3">
          <div>
            <h2 className="font-headline-sm text-base font-bold text-on-surface">
              Récords Personales Verificados (1RM Epley)
            </h2>
            <p className="hidden sm:block text-xs text-on-surface-variant mt-0.5 tabular-nums">
              Series efectivas históricas · series de calentamiento excluidas
              {prRecordsAll.length > 0 ? ` · ${prRecordsAll.length} ejercicios` : ''}
            </p>
          </div>

          {prRecordsAll.length > 0 && (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full lg:w-auto">
              <div className="relative flex-1 sm:w-56">
                <span className="material-symbols-outlined text-base text-on-surface-variant absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
                  search
                </span>
                <input
                  type="text"
                  value={prSearchQuery}
                  onChange={e => {
                    setPrSearchQuery(e.target.value);
                    setPrPage(1);
                  }}
                  placeholder="Buscar ejercicio..."
                  aria-label="Buscar ejercicio en récords personales"
                  className="w-full h-11 sm:h-9 pl-8 pr-8 rounded-lg bg-surface-container-lowest border border-surface-container text-xs text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
                {prSearchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setPrSearchQuery('');
                      setPrPage(1);
                    }}
                    aria-label="Limpiar búsqueda de ejercicio"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface cursor-pointer flex items-center justify-center w-8 h-8"
                  >
                    <span className="material-symbols-outlined text-sm">close</span>
                  </button>
                )}
              </div>

              {prAvailableMuscles.length > 1 && (
                <select
                  value={prMuscleFilter}
                  onChange={e => {
                    setPrMuscleFilter(e.target.value);
                    setPrPage(1);
                  }}
                  aria-label="Filtrar récords por subgrupo muscular"
                  className="h-11 sm:h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-surface-container text-xs font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
                >
                  <option value="all">Todos los subgrupos</option>
                  {prAvailableMuscles.map(muscle => (
                    <option key={muscle} value={muscle}>
                      {MUSCLE_SUBGROUP_LABELS[muscle] || muscle}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>

        {prRecordsAll.length === 0 ? (
          <p className="text-xs text-on-surface-variant py-6 text-center">
            Sin récords registrados en este período. Completa un entrenamiento para registrar tus marcas personales.
          </p>
        ) : filteredPrRecords.length === 0 ? (
          <div className="py-6 text-center flex flex-col items-center gap-2">
            <p className="text-xs text-on-surface-variant">
              No se encontraron ejercicios con los filtros actuales.
            </p>
            <button
              type="button"
              onClick={() => {
                setPrSearchQuery('');
                setPrMuscleFilter('all');
                setPrPage(1);
              }}
              className="h-11 sm:h-9 px-3 rounded-lg bg-surface-container-lowest border border-surface-container text-xs font-semibold text-on-surface hover:bg-surface-container transition-colors cursor-pointer whitespace-nowrap"
            >
              Limpiar filtros
            </button>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto bg-surface-container-lowest rounded-xl border border-surface-container">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-surface-container/40 text-on-surface-variant font-semibold border-b border-surface-container">
                    <th className="py-2.5 px-4">Fecha</th>
                    <th className="py-2.5 px-4">Ejercicio</th>
                    <th className="py-2.5 px-4 text-right">Carga lograda</th>
                    <th className="py-2.5 px-4 text-right">Reps</th>
                    <th className="py-2.5 px-4 text-center">RIR</th>
                    <th className="py-2.5 px-4 text-right">1RM est.</th>
                    <th className="py-2.5 px-4 text-right">Sesiones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container tabular-nums">
                  {paginatedPrRecords.map(prog => (
                    <tr key={prog.canonicalId} className="hover:bg-surface-container/30">
                      <td className="py-2.5 px-4 font-mono text-on-surface-variant whitespace-nowrap">
                        {prog.allTimeBestDate || '—'}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-on-surface">{prog.exerciseName}</div>
                        <div className="text-[11px] text-on-surface-variant">
                          {formatMuscleSubgroupLabel(prog.muscleGroup, prog.exerciseName)}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold whitespace-nowrap">
                        {prog.allTimeBestWeightKg} kg
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono">{prog.allTimeBestReps}</td>
                      <td className="py-2.5 px-4 text-center font-mono text-on-surface-variant whitespace-nowrap">
                        {prog.allTimeBestRir !== null ? `RIR ${prog.allTimeBestRir}` : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold text-primary whitespace-nowrap">
                        {prog.allTimeBest1RM} kg
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-on-surface-variant">
                        {prog.totalSessions}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 text-xs text-on-surface-variant tabular-nums">
              <span>
                Mostrando {prStartIndex + 1}–{Math.min(prStartIndex + PR_PAGE_SIZE, filteredPrRecords.length)} de{' '}
                {filteredPrRecords.length} {filteredPrRecords.length === 1 ? 'ejercicio' : 'ejercicios'}
              </span>

              <div className="flex items-center justify-between sm:justify-end gap-2">
                <button
                  type="button"
                  disabled={safePrPage <= 1}
                  onClick={() => setPrPage(prev => Math.max(1, prev - 1))}
                  className="h-11 sm:h-9 px-3 rounded-lg bg-surface-container-lowest border border-surface-container text-xs font-semibold text-on-surface hover:bg-surface-container transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                >
                  Anterior
                </button>
                <span className="font-medium text-on-surface px-1 whitespace-nowrap">
                  Página {safePrPage} de {totalPrPages}
                </span>
                <button
                  type="button"
                  disabled={safePrPage >= totalPrPages}
                  onClick={() => setPrPage(prev => Math.min(totalPrPages, prev + 1))}
                  className="h-11 sm:h-9 px-3 rounded-lg bg-surface-container-lowest border border-surface-container text-xs font-semibold text-on-surface hover:bg-surface-container transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                >
                  Siguiente
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      <ExportWorkoutModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        executedWorkouts={executedWorkoutsHistory}
        workoutHistory={workoutHistory}
        userName={currentUser?.name || 'Atleta VigorCore'}
        initialPeriod={selectedPeriod}
        onShowToast={showToast}
      />

      <MesocycleModal
        isOpen={mesocycleModalState.isOpen}
        onClose={() => setMesocycleModalState({ isOpen: false, mode: 'create', mesocycle: null })}
        mode={mesocycleModalState.mode}
        initialMesocycle={mesocycleModalState.mesocycle}
        routines={workoutRoutines}
        activeRoutineId={activeRoutineId}
        onCreateMesocycle={createMesocycle}
        onUpdateMesocycle={updateMesocycle}
        onDeleteMesocycle={deleteMesocycle}
      />
    </div>
  );
};
