import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { getAllExercises, getExerciseById } from '../data/exerciseCatalog';
import {
  ExecutedWorkout,
  MACRO_FILTER_META,
  MACRO_FILTER_ORDER,
  MUSCLE_SUBGROUP_META,
  MUSCLE_SUBGROUP_ORDER,
  Mesocycle,
  MuscleSubgroup,
  PlannedExerciseConfig,
  RoutineDay,
  WorkoutRoutine,
  formatMuscleSubgroupLabel,
  normalizeMuscleSubgroup,
} from '../types/workout';
import { AddExerciseToRoutineModal } from '../components/modals/AddExerciseToRoutineModal';
import { EditRoutineExerciseModal } from '../components/modals/EditRoutineExerciseModal';
import { ManageRoutinesModal } from '../components/modals/ManageRoutinesModal';
import { RoutineBuilderModal } from '../components/modals/RoutineBuilderModal';
import { AutoregulationSuggestionModal } from '../components/modals/AutoregulationSuggestionModal';
import { DeloadAssistantModal } from '../components/modals/DeloadAssistantModal';
import { MesocycleModal } from '../components/modals/MesocycleModal';
import { ShareWorkoutModal } from '../components/modals/ShareWorkoutModal';
import { MASTER_WORKOUT_TEMPLATES } from '../data/workoutTemplates';
import {
  formatRoutineGoalLabel,
  resolvePlannedExerciseDisplay,
} from '../utils/workoutHistoryHelpers';
import { exportRoutineToPdf } from '../utils/routinePdfExporter';
import {
  generateDayRecommendations,
  ExerciseRecommendation,
  DeloadProposal,
} from '../services/workoutAutoregulationService';
import {
  computeExerciseNextTarget,
  computeWeeklySubgroupSetsMap,
  ProgressionRecommendation,
} from '../services/progressionEngine';
import {
  MESOCYCLE_GOAL_LABELS,
  MESOCYCLE_STATUS_LABELS,
  computeMesocycleProgress,
  evaluateDeloadNeed,
} from '../services/mesocycleService';
import { getTodayLocalDateString } from '../services/dateUtils';
import { athleteRepo, type AiRoutineCoachResult } from '../services/catalystClient';

export const WorkoutRoutineView: React.FC = () => {
  const {
    showToast,
    workoutRoutines,
    activeRoutine,
    activeRoutineId,
    activateWorkoutRoutine,
    setActiveRoutineId,
    createRoutineFromTemplate,
    createCustomRoutine,
    updateWorkoutRoutine,
    deleteWorkoutRoutine,
    addExerciseToRoutineDay,
    removeExerciseFromRoutineDay,
    reorderExercisesInRoutineDay,
    updateRoutineExerciseConfig,
    isDemoMode,
    selectedDate,
    athletePreferences,
    startLiveWorkout,
    executedWorkoutsHistory,
    workoutHistory,
    mesocycles,
    activeMesocycle,
    isDeloadWeekActive,
    toggleDeloadWeek,
    createMesocycle,
    updateMesocycle,
    setMesocycleStatus,
    deleteMesocycle,
  } = useApp();

  const { isOffline } = useNetworkStatus();
  const [selectedDayId, setSelectedDayId] = useState<string>('d1');
  const [isStartingWorkout, setIsStartingWorkout] = useState(false);

  // Mesocycle planner state (Web >= md)
  const [mesocycleModalState, setMesocycleModalState] = useState<{
    isOpen: boolean;
    mode: 'create' | 'edit';
    mesocycle: Mesocycle | null;
  }>({ isOpen: false, mode: 'create', mesocycle: null });
  const [showAllMesocycles, setShowAllMesocycles] = useState(false);
  const [updatingMesoId, setUpdatingMesoId] = useState<string | null>(null);

  // Web planner management state
  const [showTemplatesDrawer, setShowTemplatesDrawer] = useState(false);
  const [cloningTemplateId, setCloningTemplateId] = useState<string | null>(null);
  const [activatingRoutineId, setActivatingRoutineId] = useState<string | null>(null);
  const [deletingRoutineId, setDeletingRoutineId] = useState<string | null>(null);
  const [isDeletingRoutine, setIsDeletingRoutine] = useState(false);
  const [exportingRoutineId, setExportingRoutineId] = useState<string | null>(null);

  // Builder & modals state (Web >= md)
  const [builderState, setBuilderState] = useState<{
    isOpen: boolean;
    mode: 'create' | 'edit';
    routine: WorkoutRoutine | null;
  }>({ isOpen: false, mode: 'create', routine: null });
  const [isManageModalOpen, setIsManageModalOpen] = useState(false);
  const [isAddExerciseModalOpen, setIsAddExerciseModalOpen] = useState(false);
  const [editingConfig, setEditingConfig] = useState<PlannedExerciseConfig | null>(null);
  const [isDeloadModalOpen, setIsDeloadModalOpen] = useState(false);
  const [selectedRecommendation, setSelectedRecommendation] = useState<ExerciseRecommendation | null>(
    null
  );
  const [isSuggestionModalOpen, setIsSuggestionModalOpen] = useState(false);

  // AI Progression & Deload Coach state (Web >= md)
  const [aiRoutineCoachResult, setAiRoutineCoachResult] = useState<AiRoutineCoachResult | null>(
    null
  );
  const [isAnalyzingRoutineCoach, setIsAnalyzingRoutineCoach] = useState(false);
  const [aiRoutineCoachError, setAiRoutineCoachError] = useState<string | null>(null);
  const [isCloningAiDeload, setIsCloningAiDeload] = useState(false);
  const [expandedProgressionId, setExpandedProgressionId] = useState<string | null>(null);
  const [volumeBreakdownMode, setVolumeBreakdownMode] = useState<'subgroup' | 'macro'>('subgroup');
  const [isTogglingDeload, setIsTogglingDeload] = useState(false);
  const [shareWorkoutTarget, setShareWorkoutTarget] = useState<ExecutedWorkout | null>(null);

  const latestCompletedWorkout = useMemo(
    () =>
      executedWorkoutsHistory.find(
        w => w.status === 'completed' && (w.totalCompletedSets || 0) > 0
      ) || null,
    [executedWorkoutsHistory]
  );

  const referenceDate = isDemoMode ? selectedDate : getTodayLocalDateString();

  const deloadEvaluation = useMemo(
    () => evaluateDeloadNeed(executedWorkoutsHistory, activeMesocycle, referenceDate),
    [executedWorkoutsHistory, activeMesocycle, referenceDate]
  );

  const handleToggleDeload = async () => {
    if (isTogglingDeload) return;
    setIsTogglingDeload(true);
    try {
      await toggleDeloadWeek(!isDeloadWeekActive);
    } finally {
      setIsTogglingDeload(false);
    }
  };

  const activeMesocycleProgress = useMemo(() => {
    if (!activeMesocycle) return null;
    const linkedRoutine = activeMesocycle.routineId
      ? workoutRoutines.find(r => r.id === activeMesocycle.routineId) || null
      : activeRoutine;
    return computeMesocycleProgress(activeMesocycle, executedWorkoutsHistory, {
      linkedRoutine,
      preferences: athletePreferences,
      referenceDate: isDemoMode ? selectedDate : getTodayLocalDateString(),
    });
  }, [
    activeMesocycle,
    workoutRoutines,
    activeRoutine,
    executedWorkoutsHistory,
    athletePreferences,
    isDemoMode,
    selectedDate,
  ]);

  const inactiveMesocycles = useMemo(
    () => mesocycles.filter(m => m.id !== activeMesocycle?.id),
    [mesocycles, activeMesocycle?.id]
  );

  const handleQuickMesoStatus = async (id: string, status: Mesocycle['status']) => {
    setUpdatingMesoId(id);
    try {
      await setMesocycleStatus(id, status);
    } finally {
      setUpdatingMesoId(null);
    }
  };

  const currentDay = useMemo<RoutineDay | null>(() => {
    if (!activeRoutine || activeRoutine.days.length === 0) return null;
    return activeRoutine.days.find(d => d.id === selectedDayId) || activeRoutine.days[0];
  }, [activeRoutine, selectedDayId]);

  const totalWeeklySets = useMemo(() => {
    if (!activeRoutine) return 0;
    return activeRoutine.days.reduce(
      (acc, day) => acc + day.exercises.reduce((sAcc, ex) => sAcc + ex.sets, 0),
      0
    );
  }, [activeRoutine]);

  const muscleBreakdown = useMemo(() => {
    const subgroupCounts = new Map<MuscleSubgroup, number>();
    MUSCLE_SUBGROUP_ORDER.forEach(sg => subgroupCounts.set(sg, 0));

    if (activeRoutine) {
      activeRoutine.days.forEach(day => {
        day.exercises.forEach(cfg => {
          const resolved = resolvePlannedExerciseDisplay(cfg);
          const subgroup = normalizeMuscleSubgroup(resolved.muscleGroup, resolved.name);
          subgroupCounts.set(subgroup, (subgroupCounts.get(subgroup) || 0) + cfg.sets);
        });
      });
    }

    const bySubgroup = MUSCLE_SUBGROUP_ORDER.map(subgroup => {
      const meta = MUSCLE_SUBGROUP_META[subgroup];
      return {
        key: subgroup,
        name: meta.label,
        current: subgroupCounts.get(subgroup) || 0,
        max: meta.recommendedMaxWeeklySets,
      };
    })
      .filter(item => item.current > 0)
      .sort((a, b) => b.current - a.current);

    const byMacro = MACRO_FILTER_ORDER.map(macroKey => {
      const meta = MACRO_FILTER_META[macroKey];
      const current = meta.subgroups.reduce((sum, sg) => sum + (subgroupCounts.get(sg) || 0), 0);
      const max = meta.subgroups.length > 1 ? 24 : 20;
      return { key: macroKey, name: meta.label, current, max };
    }).sort((a, b) => b.current - a.current);

    return { bySubgroup, byMacro };
  }, [activeRoutine]);

  const dayRecommendationsMap = useMemo(() => {
    if (!currentDay) return new Map<string, ExerciseRecommendation>();
    const recs = generateDayRecommendations(currentDay, executedWorkoutsHistory, workoutHistory);
    const map = new Map<string, ExerciseRecommendation>();
    recs.forEach(r => map.set(r.configId, r));
    return map;
  }, [currentDay, executedWorkoutsHistory, workoutHistory]);

  const weeklySubgroupSets = useMemo(() => {
    const realized = computeWeeklySubgroupSetsMap(executedWorkoutsHistory);
    muscleBreakdown.bySubgroup.forEach(item => {
      realized[item.key] = Math.max(realized[item.key] || 0, item.current);
    });
    return realized;
  }, [executedWorkoutsHistory, muscleBreakdown.bySubgroup]);

  const dayProgressionMap = useMemo(() => {
    const map = new Map<string, ProgressionRecommendation>();
    if (!currentDay) return map;
    currentDay.exercises.forEach(cfg => {
      const resolved = resolvePlannedExerciseDisplay(cfg);
      const subgroupSets = weeklySubgroupSets[resolved.muscleGroup] || 0;
      map.set(
        cfg.id,
        computeExerciseNextTarget(
          {
            ...cfg,
            exerciseName: resolved.name,
            muscleGroup: resolved.muscleGroup,
            equipment: resolved.equipment,
            movementPattern: resolved.movementPattern,
            trackingMode: resolved.trackingMode,
          },
          { executedWorkouts: executedWorkoutsHistory, workoutHistory },
          subgroupSets,
          { isDeloadWeek: isDeloadWeekActive }
        )
      );
    });
    return map;
  }, [currentDay, executedWorkoutsHistory, workoutHistory, weeklySubgroupSets, isDeloadWeekActive]);

  const plateauCountInActiveRoutine = useMemo(() => {
    if (!activeRoutine) return 0;
    let count = 0;
    activeRoutine.days.forEach(d => {
      const recs = generateDayRecommendations(d, executedWorkoutsHistory, workoutHistory);
      count += recs.filter(r => r.plateauStatus === 'possible_plateau').length;
    });
    return count;
  }, [activeRoutine, executedWorkoutsHistory, workoutHistory]);

  useEffect(() => {
    if (isDemoMode) return;
    let active = true;
    athleteRepo
      .getCachedRoutineCoachWithAi()
      .then(cached => {
        if (active && cached) setAiRoutineCoachResult(cached);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isDemoMode]);

  const handleApplyRecommendation = async (updates: {
    targetWeightKg?: number;
    repsMin?: number;
    repsMax?: number;
    targetRir?: number;
  }) => {
    if (!activeRoutine || !currentDay || !selectedRecommendation) return;
    await updateRoutineExerciseConfig(
      activeRoutine.id,
      currentDay.id,
      selectedRecommendation.configId,
      updates
    );
  };

  const handleApplyDeload = async (proposal: DeloadProposal) => {
    if (!activeRoutine) return;
    const newId = await createCustomRoutine({
      name: proposal.deloadRoutineName,
      description: proposal.rationale,
      goal: activeRoutine.goal,
      frequencyDays: activeRoutine.frequencyDays,
      days: proposal.days,
      isDefault: true,
    });
    setActiveRoutineId(newId);
  };

  const handleAnalyzeRoutineCoach = async (forceRefresh = false) => {
    setAiRoutineCoachError(null);
    if (isOffline) {
      setAiRoutineCoachError('Requiere conexión a internet para actualizar el análisis IA.');
      return;
    }
    if (isDemoMode) {
      setAiRoutineCoachError(
        'Inicia sesión con tu cuenta para analizar tus últimas 4 semanas de entrenamiento y fatiga.'
      );
      return;
    }
    setIsAnalyzingRoutineCoach(true);
    try {
      const result = await athleteRepo.analyzeRoutineCoachWithAi({ forceRefresh });
      setAiRoutineCoachResult(result);
    } catch (err: unknown) {
      setAiRoutineCoachError(
        err instanceof Error
          ? err.message
          : 'No se pudo completar el análisis de fatiga y progresión con IA.'
      );
    } finally {
      setIsAnalyzingRoutineCoach(false);
    }
  };

  const handleCloneAiDeloadRoutine = async () => {
    if (!activeRoutine || !aiRoutineCoachResult || isCloningAiDeload) return;
    setIsCloningAiDeload(true);
    try {
      const pct = Math.max(
        20,
        Math.min(60, Math.round(aiRoutineCoachResult.deloadProtocol.volumeReductionPercent || 35))
      );
      const factor = 1 - pct / 100;
      const baseName = activeRoutine.name.replace(/\s*\(Descarga.*\)$/i, '').trim();
      const deloadName = `${baseName} (Descarga -${pct}%)`.slice(0, 180);

      const deloadDays: RoutineDay[] = activeRoutine.days.map((day, idx) => {
        if (day.isRestDay) {
          return { ...day, id: `${day.id}_deload_${idx + 1}` };
        }
        return {
          ...day,
          id: `${day.id}_deload_${idx + 1}`,
          name: day.name.includes('Descarga') ? day.name : `${day.name} • Descarga`,
          focusDescription: `Semana de Descarga (-${pct}% volumen)`,
          exercises: day.exercises.map(ex => ({
            ...ex,
            id: `${ex.id}_dl_${Math.random().toString(36).slice(2, 6)}`,
            sets: Math.max(1, Math.round(ex.sets * factor)),
            targetRir: Math.min(4, Math.max(ex.targetRir ?? 2, 3)),
            notes: `[Descarga -${pct}% series] ${aiRoutineCoachResult.deloadProtocol.intensityNote}`.slice(
              0,
              300
            ),
          })),
        };
      });

      const newId = await createCustomRoutine({
        name: deloadName,
        description: `Microciclo de descarga (${aiRoutineCoachResult.deloadProtocol.durationDays} días · -${pct}% series): ${aiRoutineCoachResult.deloadProtocol.reason}`.slice(
          0,
          2000
        ),
        goal: activeRoutine.goal,
        frequencyDays: activeRoutine.frequencyDays,
        days: deloadDays,
        isActive: true,
        isDefault: true,
      });
      setActiveRoutineId(newId);
      showToast(`Copia "${deloadName}" creada y activada`, 'success');
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo crear la copia de semana de descarga',
        'warning'
      );
    } finally {
      setIsCloningAiDeload(false);
    }
  };

  const handleCloneTemplate = async (templateId: string) => {
    setCloningTemplateId(templateId);
    try {
      await createRoutineFromTemplate(templateId);
      setShowTemplatesDrawer(false);
    } finally {
      setCloningTemplateId(null);
    }
  };

  const handleActivateRoutine = async (routineId: string) => {
    setActivatingRoutineId(routineId);
    try {
      await activateWorkoutRoutine(routineId);
      showToast('Rutina activa actualizada', 'success');
    } catch {
      showToast('No se pudo activar la rutina', 'warning');
    } finally {
      setActivatingRoutineId(null);
    }
  };

  const handleConfirmDeleteRoutine = async (routineId: string) => {
    setIsDeletingRoutine(true);
    try {
      await deleteWorkoutRoutine(routineId);
      setDeletingRoutineId(null);
    } finally {
      setIsDeletingRoutine(false);
    }
  };

  const handleStartLiveSession = async () => {
    if (!activeRoutine || !currentDay || isStartingWorkout) return;
    if (currentDay.exercises.length === 0) {
      showToast('Añade al menos un ejercicio al día antes de iniciar la sesión', 'warning');
      return;
    }
    setIsStartingWorkout(true);
    try {
      await startLiveWorkout(activeRoutine, currentDay);
    } finally {
      setIsStartingWorkout(false);
    }
  };

  const handleExportSummary = (targetRoutine?: WorkoutRoutine) => {
    const routineToExport = targetRoutine || activeRoutine;
    if (!routineToExport) return;
    setExportingRoutineId(routineToExport.id);
    try {
      const filename = exportRoutineToPdf(routineToExport, {
        exercisesCatalog: getAllExercises(),
        executedWorkoutsHistory,
        workoutHistory,
      });
      showToast(`PDF descargado: ${filename}`, 'success');
    } catch {
      showToast('No se pudo generar el PDF de la rutina', 'warning');
    } finally {
      window.setTimeout(() => setExportingRoutineId(null), 500);
    }
  };

  const formatProgTarget = (prog: ProgressionRecommendation, includePrefix = false) => {
    const unit = prog.isDistanceTime ? prog.unitLabel || 's' : 'reps';
    const repUnitSuffix = prog.isDistanceTime ? unit : '';
    const repValueWithUnit = prog.isDistanceTime
      ? `${prog.suggestedReps}${unit}`
      : `${prog.suggestedReps}`;
    const weightPart =
      prog.suggestedWeightKg !== null && prog.suggestedWeightKg > 0
        ? `${prog.suggestedWeightKg} kg`
        : '';

    if (prog.actionType === 'increase_weight') {
      return weightPart
        ? `Subir a ${weightPart} × ${repValueWithUnit}`
        : `Subir a ${prog.suggestedReps}${repUnitSuffix || ' reps'}`;
    }

    if (prog.actionType === 'increase_reps') {
      const hasTotalDelta =
        typeof prog.lastTotalReps === 'number' &&
        typeof prog.targetTotalReps === 'number' &&
        prog.targetTotalReps > prog.lastTotalReps;
      const prefix = includePrefix ? 'Meta: ' : '';
      if (hasTotalDelta) {
        const delta = prog.targetTotalReps! - prog.lastTotalReps!;
        return `${prefix}${weightPart ? `${weightPart} · ` : ''}+${delta} ${unit} totales (${prog.lastTotalReps}→${prog.targetTotalReps})`;
      }
      return `${prefix}${weightPart ? `${weightPart} × ` : ''}${prog.suggestedReps}${repUnitSuffix || ' reps'}`;
    }

    if (prog.actionType === 'reduce_fatigue') {
      return `Descarga: ${weightPart ? `${weightPart} × ` : ''}${repValueWithUnit} · ${prog.suggestedSets} series`;
    }

    if (prog.actionType === 'consolidate') {
      return `Consolidar: ${weightPart ? `${weightPart} × ` : ''}${prog.suggestedReps}${repUnitSuffix || ' reps'}`;
    }

    return `Base: ${weightPart ? `${weightPart} × ` : ''}${prog.suggestedReps}${repUnitSuffix || ' reps'} · RIR 2-3`;
  };

  return (
    <div className="max-w-6xl mx-auto w-full px-4 sm:px-6 py-4 sm:py-7 flex flex-col gap-6 overflow-x-hidden animate-in fade-in duration-150">
      {/* ========================================================= */}
      {/* MOBILE EXECUTION VIEW (< md)                              */}
      {/* ========================================================= */}
      <div className="md:hidden flex flex-col gap-5">
        {!activeRoutine ? (
          <div className="vc-card rounded-2xl p-6 text-center flex flex-col items-center gap-3">
            <span className="material-symbols-outlined text-3xl text-on-surface-variant">
              fitness_center
            </span>
            <h1 className="text-lg font-semibold text-on-surface">Sin rutina activa</h1>
            <p className="text-sm text-on-surface-variant">
              Crea o edita rutinas completas desde la versión Web
            </p>
          </div>
        ) : (
          <>
            {/* Active Routine Quiet Title */}
            <header className="px-0.5">
              {activeMesocycle && activeMesocycleProgress && (
                <p className="text-xs font-medium text-primary tabular-nums truncate mb-0.5">
                  Semana {activeMesocycleProgress.currentWeek} de {activeMesocycle.durationWeeks} · {activeMesocycle.name}
                </p>
              )}
              <p className="text-xs font-medium text-on-surface-variant">
                {formatRoutineGoalLabel(activeRoutine.goal)} · {activeRoutine.frequencyDays} días/sem
              </p>
              <h1 className="text-xl font-semibold tracking-tight text-on-surface mt-0.5 truncate">
                {activeRoutine.name}
              </h1>
            </header>

            {/* Horizontal Day Selector */}
            <div
              role="tablist"
              aria-label="Días de la rutina"
              className="flex flex-nowrap overflow-x-auto no-scrollbar gap-2 pb-1"
            >
              {activeRoutine.days.map((day, idx) => {
                const isSelected = (currentDay?.id || activeRoutine.days[0].id) === day.id;
                return (
                  <button
                    key={day.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setSelectedDayId(day.id)}
                    className={`shrink-0 min-h-[44px] px-3.5 py-2 rounded-xl border text-left transition-colors cursor-pointer flex flex-col justify-center ${
                      isSelected
                        ? 'bg-primary text-on-primary border-primary'
                        : 'bg-surface-container-lowest text-on-surface border-outline-variant'
                    }`}
                  >
                    <span
                      className={`text-[10px] font-medium ${
                        isSelected ? 'text-on-primary/80' : 'text-on-surface-variant'
                      }`}
                    >
                      Día {idx + 1}
                    </span>
                    <span className="text-xs font-semibold whitespace-nowrap">
                      {day.shortName || day.name}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Minimalist 1-Line Deload Notice (only shown if fatigue detected or active) */}
            {(deloadEvaluation.shouldDeload || isDeloadWeekActive) && (
              <div
                className={`rounded-xl px-3.5 py-2.5 border flex items-center justify-between gap-2.5 text-xs ${
                  isDeloadWeekActive
                    ? 'bg-primary/8 border-primary/30 text-on-surface'
                    : 'bg-amber-500/8 border-amber-500/30 text-on-surface'
                }`}
              >
                <span className="min-w-0 truncate font-medium">
                  {isDeloadWeekActive
                    ? 'Descarga activa · -35% series a RIR 2-3'
                    : deloadEvaluation.reasonSummary}
                </span>
                <button
                  type="button"
                  disabled={isTogglingDeload}
                  onClick={handleToggleDeload}
                  className={`shrink-0 min-h-[34px] px-2.5 rounded-lg font-semibold cursor-pointer disabled:opacity-50 ${
                    isDeloadWeekActive
                      ? 'bg-surface-container-lowest border border-outline-variant text-on-surface'
                      : 'bg-primary text-on-primary'
                  }`}
                >
                  {isDeloadWeekActive ? 'Finalizar descarga' : 'Activar descarga esta semana'}
                </button>
              </div>
            )}

            {/* Clean Exercise List for Selected Day */}
            {currentDay && (
              <section className="vc-card rounded-2xl overflow-hidden">
                <div className="px-4 py-3.5 border-b border-outline-variant/70 flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-on-surface truncate">
                    {currentDay.shortName || currentDay.name}
                  </h2>
                  <span className="text-xs text-on-surface-variant tabular-nums shrink-0">
                    {currentDay.exercises.length} ej. ·{' '}
                    {currentDay.exercises.reduce((a, e) => a + e.sets, 0)} series
                  </span>
                </div>

                {currentDay.exercises.length === 0 ? (
                  <div className="p-6 text-center text-sm text-on-surface-variant">
                    {currentDay.isRestDay
                      ? 'Día de descanso o recuperación activa.'
                      : 'No hay ejercicios configurados para este día.'}
                  </div>
                ) : (
                  <ul className="divide-y divide-outline-variant/70">
                    {currentDay.exercises.map(cfg => {
                      const resolved = resolvePlannedExerciseDisplay(cfg);
                      const prog = dayProgressionMap.get(cfg.id);
                      const repUnit =
                        resolved.trackingMode === 'distance_time' ? prog?.unitLabel || 's' : '';
                      const repRange =
                        cfg.repsMin === cfg.repsMax
                          ? `${cfg.repsMin}${repUnit}`
                          : `${cfg.repsMin}-${cfg.repsMax}${repUnit}`;

                      return (
                        <li key={cfg.id} className="px-4 py-3.5 flex flex-col gap-1">
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="text-sm font-semibold text-on-surface truncate">
                              {resolved.name}
                            </span>
                            <span className="text-sm font-semibold text-on-surface tabular-nums shrink-0">
                              {cfg.sets} × {repRange}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-xs text-on-surface-variant">
                            <span className="truncate">
                              {formatMuscleSubgroupLabel(resolved.muscleGroup, resolved.name)}
                            </span>
                            {prog && (
                              <span className="text-primary font-medium tabular-nums shrink-0 text-right">
                                {formatProgTarget(prog, true)}
                              </span>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}

            {/* Primary Mobile Start CTA */}
            {currentDay && currentDay.exercises.length > 0 && (
              <button
                type="button"
                onClick={handleStartLiveSession}
                disabled={isStartingWorkout}
                className="w-full min-h-[48px] px-5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-lg">
                  {isStartingWorkout ? 'sync' : 'play_arrow'}
                </span>
                <span>{isStartingWorkout ? 'Iniciando...' : 'Iniciar entrenamiento'}</span>
              </button>
            )}

            {latestCompletedWorkout && (
              <button
                type="button"
                onClick={() => setShareWorkoutTarget(latestCompletedWorkout)}
                className="w-full min-h-[44px] px-4 rounded-xl border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low text-on-surface text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-base text-primary">ios_share</span>
                <span>Compartir última sesión</span>
              </button>
            )}

            <p className="text-center text-xs text-on-surface-variant pt-1 pb-2">
              Crea o edita rutinas completas desde la versión Web
            </p>
          </>
        )}
      </div>

      {/* ========================================================= */}
      {/* DESKTOP FULL PLANNING VIEW (>= md)                        */}
      {/* ========================================================= */}
      <div className="hidden md:flex flex-col gap-6">
        {/* Top Routine Selector & Actions */}
        <section className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-on-surface">
                Planificación de Rutinas
              </h1>
              <p className="text-sm text-on-surface-variant mt-0.5">
                {workoutRoutines.length}{' '}
                {workoutRoutines.length === 1 ? 'rutina guardada' : 'rutinas guardadas'} ·{' '}
                {isDemoMode ? 'Modo demo local' : 'Sincronizado en Neon DB'}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {latestCompletedWorkout && (
                <button
                  type="button"
                  onClick={() => setShareWorkoutTarget(latestCompletedWorkout)}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low text-on-surface text-sm font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px] text-primary">
                    ios_share
                  </span>
                  <span>Compartir última sesión</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowTemplatesDrawer(prev => !prev)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low text-on-surface text-sm font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px] text-primary">
                  content_copy
                </span>
                <span>{showTemplatesDrawer ? 'Ocultar plantillas' : 'Clonar plantilla'}</span>
              </button>
              <button
                type="button"
                onClick={() => setBuilderState({ isOpen: true, mode: 'create', routine: null })}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">add</span>
                <span>Nueva rutina</span>
              </button>
            </div>
          </div>

          {showTemplatesDrawer && (
            <div className="vc-card rounded-2xl p-5 flex flex-col gap-4 animate-in fade-in duration-150">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-on-surface">
                    Plantillas Base Periodizadas
                  </h2>
                  <p className="text-xs text-on-surface-variant mt-0.5">
                    Clona una estructura base para personalizar días, rangos y cargas.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTemplatesDrawer(false)}
                  aria-label="Cerrar plantillas"
                  className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container-low cursor-pointer"
                >
                  <span className="material-symbols-outlined text-lg">close</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-4 divide-x divide-outline-variant/60">
                {MASTER_WORKOUT_TEMPLATES.map((tpl, idx) => {
                  const exCount = tpl.days.reduce((a, d) => a + d.exercises.length, 0);
                  const setCount = tpl.days.reduce(
                    (a, d) => a + d.exercises.reduce((s, e) => s + e.sets, 0),
                    0
                  );
                  const isCloning = cloningTemplateId === tpl.id;
                  return (
                    <div
                      key={tpl.id}
                      className={`flex flex-col justify-between gap-3 ${idx > 0 ? 'pl-4' : ''}`}
                    >
                      <div className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-primary tabular-nums">
                          {tpl.frequencyDays} días/sem · {formatRoutineGoalLabel(tpl.goal)}
                        </span>
                        <h3 className="text-sm font-semibold text-on-surface">{tpl.name}</h3>
                        <p className="text-xs text-on-surface-variant line-clamp-2">
                          {tpl.description}
                        </p>
                        <span className="text-xs text-on-surface-variant tabular-nums pt-1">
                          {tpl.days.length} días · {exCount} ejercicios · {setCount} series
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={isCloning}
                        onClick={() => handleCloneTemplate(tpl.id)}
                        className="min-h-[38px] px-3 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {isCloning ? 'Clonando...' : 'Clonar plantilla'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Desktop Mesocycle Planner Bar (>= md) */}
          <section className="vc-card rounded-2xl p-5 flex flex-col gap-3.5">
            {activeMesocycle && activeMesocycleProgress ? (
              <>
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-primary tabular-nums">
                      Mesociclo activo · Semana {activeMesocycleProgress.currentWeek} de {activeMesocycle.durationWeeks} · {MESOCYCLE_GOAL_LABELS[activeMesocycle.goal]}
                    </p>
                    <h2 className="text-base font-semibold text-on-surface truncate mt-0.5">
                      {activeMesocycle.name}
                    </h2>
                    <p className="text-xs text-on-surface-variant tabular-nums mt-0.5">
                      {activeMesocycleProgress.startDate} → {activeMesocycleProgress.endDate} ·{' '}
                      {activeMesocycleProgress.totalCompletedSessions} sesiones completadas ·{' '}
                      {activeMesocycleProgress.totalTonnageKg.toLocaleString('es-ES')} kg ·{' '}
                      {activeMesocycleProgress.daysRemaining}d restantes
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setMesocycleModalState({
                          isOpen: true,
                          mode: 'edit',
                          mesocycle: activeMesocycle,
                        })
                      }
                      className="min-h-[36px] px-3 rounded-xl border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low text-on-surface text-xs font-medium cursor-pointer"
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      disabled={updatingMesoId === activeMesocycle.id}
                      onClick={() => handleQuickMesoStatus(activeMesocycle.id, 'paused')}
                      className="min-h-[36px] px-3 rounded-xl border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low text-on-surface text-xs font-medium cursor-pointer disabled:opacity-50"
                    >
                      Pausar
                    </button>
                    <button
                      type="button"
                      disabled={updatingMesoId === activeMesocycle.id}
                      onClick={() => handleQuickMesoStatus(activeMesocycle.id, 'completed')}
                      className="min-h-[36px] px-3 rounded-xl border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low text-on-surface text-xs font-medium cursor-pointer disabled:opacity-50"
                    >
                      Completar
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setMesocycleModalState({ isOpen: true, mode: 'create', mesocycle: null })
                      }
                      className="min-h-[36px] px-3.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold cursor-pointer"
                    >
                      + Nuevo bloque
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex-1 h-1.5 rounded-full bg-surface-container-low overflow-hidden">
                    <div
                      className="h-full bg-primary rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.max(4, activeMesocycleProgress.timeProgressPct)}%`,
                      }}
                    />
                  </div>
                  <span className="text-xs font-medium text-on-surface-variant tabular-nums shrink-0">
                    {activeMesocycleProgress.timeProgressPct}%
                  </span>
                </div>
              </>
            ) : (
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold text-on-surface">
                    Planificación por Mesociclos
                  </h2>
                  <p className="text-xs text-on-surface-variant mt-0.5">
                    Define un bloque de 4, 5, 6 u 8 semanas para seguir tu progresión y volumen semanal por subgrupo muscular.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setMesocycleModalState({ isOpen: true, mode: 'create', mesocycle: null })
                  }
                  className="min-h-[38px] px-4 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <span className="material-symbols-outlined text-[16px]">event_repeat</span>
                  <span>Crear mesociclo</span>
                </button>
              </div>
            )}

            {inactiveMesocycles.length > 0 && (
              <div className="pt-2 border-t border-outline-variant/60 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => setShowAllMesocycles(prev => !prev)}
                  className="self-start text-xs font-medium text-on-surface-variant hover:text-on-surface inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>
                    {showAllMesocycles ? 'Ocultar' : 'Ver'} bloques pausados / completados ({inactiveMesocycles.length})
                  </span>
                  <span className="material-symbols-outlined text-sm">
                    {showAllMesocycles ? 'expand_less' : 'expand_more'}
                  </span>
                </button>

                {showAllMesocycles && (
                  <div className="divide-y divide-outline-variant/60 rounded-xl border border-outline-variant/60 bg-surface-container-low/50">
                    {inactiveMesocycles.map(m => (
                      <div
                        key={m.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-on-surface truncate block">
                            {m.name}
                          </span>
                          <span className="text-on-surface-variant tabular-nums">
                            {MESOCYCLE_STATUS_LABELS[m.status]} · {MESOCYCLE_GOAL_LABELS[m.goal]} · {m.durationWeeks} sem. · Inicio {m.startDate}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={updatingMesoId === m.id}
                            onClick={() => handleQuickMesoStatus(m.id, 'active')}
                            className="px-2.5 py-1 rounded-lg bg-primary text-on-primary font-semibold cursor-pointer disabled:opacity-50"
                          >
                            Activar
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setMesocycleModalState({ isOpen: true, mode: 'edit', mesocycle: m })
                            }
                            className="px-2.5 py-1 rounded-lg border border-outline-variant bg-surface-container-lowest text-on-surface font-medium cursor-pointer"
                          >
                            Editar
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Clean Routines List */}
          {workoutRoutines.length === 0 ? (
            <div className="vc-card rounded-2xl p-8 text-center flex flex-col items-center gap-3">
              <span className="material-symbols-outlined text-3xl text-primary">fitness_center</span>
              <h2 className="text-base font-semibold text-on-surface">
                Aún no tienes rutinas guardadas
              </h2>
              <p className="text-sm text-on-surface-variant max-w-md">
                Crea una rutina personalizada o clona una plantilla base para empezar.
              </p>
              <button
                type="button"
                onClick={() => setBuilderState({ isOpen: true, mode: 'create', routine: null })}
                className="min-h-[42px] px-4 rounded-xl bg-primary text-on-primary text-sm font-semibold cursor-pointer"
              >
                + Nueva rutina
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
              {workoutRoutines.map(routine => {
                const isRoutineActive = activeRoutine?.id === routine.id || Boolean(routine.isActive);
                const totalEx = routine.days.reduce((a, d) => a + d.exercises.length, 0);
                const totalSets = routine.days.reduce(
                  (a, d) => a + d.exercises.reduce((s, ex) => s + ex.sets, 0),
                  0
                );
                const isActivating = activatingRoutineId === routine.id;

                return (
                  <div
                    key={routine.id}
                    className={`vc-card rounded-2xl p-4 flex flex-col justify-between gap-3 transition-colors ${
                      isRoutineActive ? 'border-primary' : ''
                    }`}
                  >
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-on-surface-variant tabular-nums">
                          {routine.frequencyDays} días/sem · {formatRoutineGoalLabel(routine.goal)}
                        </span>
                        {isRoutineActive && (
                          <span className="text-primary font-semibold">Activa</span>
                        )}
                      </div>
                      <h3 className="text-base font-semibold text-on-surface truncate">
                        {routine.name}
                      </h3>
                      <span className="text-xs text-on-surface-variant tabular-nums">
                        {totalEx} ejercicios · {totalSets} series/sem
                      </span>
                    </div>

                    {deletingRoutineId === routine.id ? (
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-outline-variant/70">
                        <span className="text-xs text-error font-medium">¿Eliminar rutina?</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setDeletingRoutineId(null)}
                            className="px-2.5 py-1 rounded-lg text-xs text-on-surface-variant hover:bg-surface-container-low cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={isDeletingRoutine}
                            onClick={() => handleConfirmDeleteRoutine(routine.id)}
                            className="px-2.5 py-1 rounded-lg bg-error text-on-error text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {isDeletingRoutine ? 'Eliminando...' : 'Eliminar'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 pt-2 border-t border-outline-variant/70">
                        {!isRoutineActive ? (
                          <button
                            type="button"
                            disabled={isActivating}
                            onClick={() => handleActivateRoutine(routine.id)}
                            className="flex-1 py-1.5 px-3 rounded-lg bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {isActivating ? 'Activando...' : 'Activar'}
                          </button>
                        ) : (
                          <span className="flex-1 py-1.5 px-2 text-xs font-semibold text-primary">
                            En uso
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleExportSummary(routine)}
                          disabled={exportingRoutineId === routine.id}
                          title="Descargar PDF"
                          aria-label={`Descargar PDF de ${routine.name}`}
                          className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[18px]">
                            picture_as_pdf
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setBuilderState({ isOpen: true, mode: 'edit', routine })}
                          title="Editar rutina"
                          aria-label={`Editar ${routine.name}`}
                          className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[18px]">edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingRoutineId(routine.id)}
                          title="Eliminar rutina"
                          aria-label={`Eliminar ${routine.name}`}
                          className="p-1.5 rounded-lg text-on-surface-variant hover:text-error cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[18px]">delete</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Active Routine Editor & Progression Workspace */}
        {activeRoutine && (
          <>
            {/* Active Routine Header Bar */}
            <div className="pt-2 border-t border-outline-variant/80 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-on-surface-variant tabular-nums">
                  Rutina activa · {activeRoutine.frequencyDays} días/sem · {totalWeeklySets}{' '}
                  series/semana
                </p>
                <h2 className="text-xl font-semibold tracking-tight text-on-surface mt-0.5">
                  {activeRoutine.name}
                </h2>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setBuilderState({ isOpen: true, mode: 'edit', routine: activeRoutine })}
                  className="min-h-[38px] px-3 rounded-xl border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low text-on-surface text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-base text-primary">
                    edit_calendar
                  </span>
                  <span>Editar días</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsDeloadModalOpen(true)}
                  className="min-h-[38px] px-3 rounded-xl border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low text-on-surface text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-base text-primary">bedtime</span>
                  <span>Descarga</span>
                </button>
                {currentDay && (
                  <button
                    type="button"
                    onClick={() => setIsAddExerciseModalOpen(true)}
                    className="min-h-[38px] px-3.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-base">add</span>
                    <span>Añadir ejercicio</span>
                  </button>
                )}
              </div>
            </div>

            {(deloadEvaluation.shouldDeload || isDeloadWeekActive) && (
              <div
                className={`rounded-xl px-4 py-2.5 border flex items-center justify-between gap-4 text-xs ${
                  isDeloadWeekActive
                    ? 'bg-primary/8 border-primary/30 text-on-surface'
                    : 'bg-amber-500/8 border-amber-500/30 text-on-surface'
                }`}
              >
                <span className="min-w-0 truncate">
                  {isDeloadWeekActive
                    ? 'Semana de descarga activa: objetivos ajustados a -35% series y RIR 2–3 sin modificar tu rutina base.'
                    : `${deloadEvaluation.reasonSummary}${
                        deloadEvaluation.affectedExercises.length > 0
                          ? ` (${deloadEvaluation.affectedExercises.slice(0, 3).join(', ')})`
                          : ''
                      }`}
                </span>
                <button
                  type="button"
                  disabled={isTogglingDeload}
                  onClick={handleToggleDeload}
                  className={`min-h-[34px] px-3 rounded-lg font-semibold cursor-pointer shrink-0 disabled:opacity-50 ${
                    isDeloadWeekActive
                      ? 'bg-surface-container-lowest border border-outline-variant text-on-surface hover:bg-surface-container-low'
                      : 'bg-primary hover:bg-primary-container text-on-primary'
                  }`}
                >
                  {isDeloadWeekActive ? 'Finalizar descarga' : 'Activar descarga esta semana'}
                </button>
              </div>
            )}

            {plateauCountInActiveRoutine > 0 && (
              <div className="rounded-xl px-4 py-3 bg-amber-500/10 border border-amber-500/30 text-on-surface flex items-center justify-between gap-4 text-xs">
                <span>
                  <strong className="font-semibold">{plateauCountInActiveRoutine} ejercicio(s)</strong>{' '}
                  sin mejora en 3 o más sesiones. Revisa las sugerencias o considera una semana de
                  descarga.
                </span>
                <button
                  type="button"
                  onClick={() => setIsDeloadModalOpen(true)}
                  className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 font-semibold text-on-surface cursor-pointer shrink-0"
                >
                  Explorar descarga
                </button>
              </div>
            )}

            {/* Day Segmented Tabs */}
            <div className="flex items-center gap-1.5 p-1 rounded-xl bg-surface-container-low border border-outline-variant/70 overflow-x-auto no-scrollbar">
              {activeRoutine.days.map((day, idx) => {
                const isSelected = (currentDay?.id || activeRoutine.days[0].id) === day.id;
                return (
                  <button
                    key={day.id}
                    type="button"
                    onClick={() => setSelectedDayId(day.id)}
                    className={`flex-1 min-w-[130px] px-3 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                        : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px]">
                      <span className={isSelected ? 'text-primary font-semibold' : ''}>
                        Día {idx + 1}
                      </span>
                      <span className="tabular-nums">
                        {day.isRestDay ? 'Descanso' : `${day.exercises.length} ej.`}
                      </span>
                    </div>
                    <div className="text-xs font-semibold truncate mt-0.5">
                      {day.shortName || day.name}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* 2-Column Desktop Workspace */}
            <div className="grid grid-cols-12 gap-6 items-start">
              {/* Left 8 Cols: Day Exercises */}
              <div className="col-span-8 flex flex-col gap-4">
                {currentDay && (
                  <section className="vc-card rounded-2xl overflow-hidden">
                    <div className="px-5 py-4 border-b border-outline-variant/70 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <h3 className="text-base font-semibold text-on-surface truncate">
                          {currentDay.name}
                        </h3>
                        <p className="text-xs text-on-surface-variant mt-0.5 tabular-nums">
                          {currentDay.exercises.length} ejercicios ·{' '}
                          {currentDay.exercises.reduce((a, e) => a + e.sets, 0)} series · ~
                          {Math.round(
                            currentDay.exercises.reduce(
                              (a, e) => a + (e.sets * e.restSeconds) / 60,
                              0
                            )
                          )}{' '}
                          min descanso
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={handleStartLiveSession}
                          disabled={isStartingWorkout || currentDay.exercises.length === 0}
                          className="min-h-[40px] px-4 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-base">play_arrow</span>
                          <span>{isStartingWorkout ? 'Iniciando...' : 'Iniciar entrenamiento'}</span>
                        </button>
                      </div>
                    </div>

                    {currentDay.exercises.length === 0 ? (
                      <div className="p-10 text-center flex flex-col items-center gap-3">
                        <span className="material-symbols-outlined text-3xl text-on-surface-variant">
                          {currentDay.isRestDay ? 'bed' : 'fitness_center'}
                        </span>
                        <p className="text-sm font-medium text-on-surface">
                          {currentDay.isRestDay
                            ? 'Día de descanso activo / recuperación'
                            : 'Sin ejercicios en este día'}
                        </p>
                        <button
                          type="button"
                          onClick={() => setIsAddExerciseModalOpen(true)}
                          className="px-4 py-2 rounded-xl bg-primary text-on-primary text-xs font-semibold cursor-pointer"
                        >
                          + Añadir ejercicio
                        </button>
                      </div>
                    ) : (
                      <div className="divide-y divide-outline-variant/70">
                        {currentDay.exercises.map((cfg, index) => {
                          const exercise = getExerciseById(cfg.exerciseId);
                          const resolved = resolvePlannedExerciseDisplay(cfg);
                          const prog = dayProgressionMap.get(cfg.id);
                          const rec = dayRecommendationsMap.get(cfg.id);
                          const isExpanded = expandedProgressionId === cfg.id;
                          const isFirst = index === 0;
                          const isLast = index === currentDay.exercises.length - 1;
                          const repUnit =
                            resolved.trackingMode === 'distance_time' ? prog?.unitLabel || 's' : '';
                          const repRange =
                            cfg.repsMin === cfg.repsMax
                              ? `${cfg.repsMin}${repUnit}`
                              : `${cfg.repsMin}-${cfg.repsMax}${repUnit}`;

                          return (
                            <div key={cfg.id} className="p-5 flex flex-col gap-3">
                              <div className="flex items-start justify-between gap-4">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 text-xs text-on-surface-variant">
                                    <span className="font-semibold text-primary tabular-nums">
                                      0{index + 1}
                                    </span>
                                    <span>·</span>
                                    <span>
                                      {formatMuscleSubgroupLabel(resolved.muscleGroup, resolved.name)}
                                    </span>
                                    <span>·</span>
                                    <span className="capitalize">
                                      {resolved.equipment.replace('_', ' ')}
                                    </span>
                                  </div>
                                  <h4 className="text-base font-semibold text-on-surface mt-0.5">
                                    {resolved.name}
                                  </h4>
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    disabled={isFirst}
                                    onClick={() =>
                                      reorderExercisesInRoutineDay(
                                        activeRoutine.id,
                                        currentDay.id,
                                        index,
                                        index - 1
                                      )
                                    }
                                    title="Mover arriba"
                                    className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface disabled:opacity-30 cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-base">
                                      arrow_upward
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isLast}
                                    onClick={() =>
                                      reorderExercisesInRoutineDay(
                                        activeRoutine.id,
                                        currentDay.id,
                                        index,
                                        index + 1
                                      )
                                    }
                                    title="Mover abajo"
                                    className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface disabled:opacity-30 cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-base">
                                      arrow_downward
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingConfig(cfg)}
                                    title="Editar ejercicio"
                                    className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-base">
                                      settings
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (exercise?.variants && exercise.variants.length > 0) {
                                        showToast(
                                          `Variantes: ${exercise.variants
                                            .map(v => getExerciseById(v)?.name || v)
                                            .join(', ')}`
                                        );
                                      } else {
                                        showToast(`Sin variantes registradas para ${resolved.name}`);
                                      }
                                    }}
                                    title="Variantes"
                                    className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-base">
                                      swap_horiz
                                    </span>
                                  </button>
                                </div>
                              </div>

                              {/* Clean Inline Metrics */}
                              <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-on-surface-variant tabular-nums">
                                <span>
                                  Series:{' '}
                                  <strong className="text-on-surface font-semibold">
                                    {cfg.sets} × {repRange}
                                  </strong>
                                </span>
                                <span>
                                  Objetivo:{' '}
                                  <strong className="text-on-surface font-semibold">
                                    RIR {cfg.targetRir ?? 2}
                                  </strong>
                                </span>
                                <span>
                                  Descanso:{' '}
                                  <strong className="text-on-surface font-semibold">
                                    {cfg.restSeconds}s
                                  </strong>
                                </span>
                                {cfg.tempo && (
                                  <span>
                                    Tempo:{' '}
                                    <strong className="text-on-surface font-semibold">
                                      {cfg.tempo}
                                    </strong>
                                  </span>
                                )}
                              </div>

                              {/* Progression Engine + Autoregulation Inline Row */}
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                {prog && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedProgressionId(curr =>
                                        curr === cfg.id ? null : cfg.id
                                      )
                                    }
                                    className="text-left text-primary font-medium hover:underline cursor-pointer tabular-nums inline-flex items-center gap-1"
                                  >
                                    <span>{formatProgTarget(prog, true)}</span>
                                    <span className="material-symbols-outlined text-[14px]">
                                      {isExpanded ? 'expand_less' : 'info'}
                                    </span>
                                  </button>
                                )}

                                {rec && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedRecommendation(rec);
                                      setIsSuggestionModalOpen(true);
                                    }}
                                    className="text-xs font-medium text-on-surface-variant hover:text-on-surface underline-offset-2 hover:underline cursor-pointer"
                                  >
                                    {rec.lastPerformance
                                      ? `Último: ${rec.lastPerformance.weightKg} kg × ${rec.lastPerformance.reps} · Revisar`
                                      : 'Revisar sugerencia'}
                                  </button>
                                )}
                              </div>

                              {isExpanded && prog && (
                                <p className="text-xs text-on-surface-variant bg-surface-container-low rounded-xl px-3 py-2 leading-relaxed">
                                  {prog.rationale}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}
              </div>

              {/* Right 4 Cols: Coach de Progresión & Descarga + Volumen */}
              <aside className="col-span-4 flex flex-col gap-5">
                {/* Coach de Progresión y Descarga (IA) */}
                <section className="vc-card rounded-2xl p-5 flex flex-col gap-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-on-surface">
                        Coach de Progresión y Descarga
                      </h3>
                      <p className="text-xs text-on-surface-variant mt-0.5">
                        Análisis de las últimas 4 semanas
                      </p>
                    </div>
                    {aiRoutineCoachResult && (
                      <span
                        className={`text-xs font-semibold ${
                          aiRoutineCoachResult.fatigueLevel === 'alto'
                            ? 'text-error'
                            : aiRoutineCoachResult.fatigueLevel === 'moderado'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-primary'
                        }`}
                      >
                        Fatiga {aiRoutineCoachResult.fatigueLevel}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleAnalyzeRoutineCoach(Boolean(aiRoutineCoachResult))}
                    disabled={isOffline || isAnalyzingRoutineCoach}
                    title={isOffline ? 'Requiere conexión a internet' : undefined}
                    className="w-full min-h-[40px] px-4 py-1.5 rounded-xl border border-primary/40 bg-primary/8 hover:bg-primary/14 text-primary text-xs font-semibold inline-flex flex-col items-center justify-center leading-tight transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className={`material-symbols-outlined text-base ${
                          isAnalyzingRoutineCoach ? 'animate-spin' : ''
                        }`}
                      >
                        {isAnalyzingRoutineCoach
                          ? 'progress_activity'
                          : aiRoutineCoachResult
                            ? 'refresh'
                            : 'auto_awesome'}
                      </span>
                      <span>
                        {isAnalyzingRoutineCoach
                          ? 'Analizando 28 días...'
                          : aiRoutineCoachResult
                            ? 'Actualizar análisis'
                            : 'Analizar fatiga y progresión'}
                      </span>
                    </span>
                    {isOffline && (
                      <span className="text-[10px] font-medium text-on-surface-variant">
                        Requiere conexión
                      </span>
                    )}
                  </button>

                  {aiRoutineCoachError && (
                    <p className="text-xs text-error bg-error-container/20 rounded-xl px-3 py-2">
                      {aiRoutineCoachError}
                    </p>
                  )}

                  {aiRoutineCoachResult && (
                    <div className="flex flex-col gap-3 pt-2 border-t border-outline-variant/70 text-xs">
                      <p className="font-semibold text-on-surface leading-snug">
                        {aiRoutineCoachResult.headline}
                      </p>

                      {aiRoutineCoachResult.metricsSnapshot && (
                        <p className="text-on-surface-variant tabular-nums">
                          {aiRoutineCoachResult.metricsSnapshot.strength28d?.completedWorkouts ?? 0}{' '}
                          sesiones ·{' '}
                          {(
                            aiRoutineCoachResult.metricsSnapshot.strength28d?.totalTonnageKg ?? 0
                          ).toLocaleString('es-ES')}{' '}
                          kg ·{' '}
                          {aiRoutineCoachResult.metricsSnapshot.runningAndCardio28d
                            ?.totalRunningKm ?? 0}{' '}
                          km
                        </p>
                      )}

                      <ul className="flex flex-col gap-1.5 text-on-surface-variant leading-relaxed">
                        {aiRoutineCoachResult.progressionInsights.map((insight, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <span className="text-primary font-semibold">•</span>
                            <span>{insight}</span>
                          </li>
                        ))}
                      </ul>

                      <div className="pt-2 border-t border-outline-variant/60 flex flex-col gap-2">
                        <span className="font-semibold text-on-surface">
                          {aiRoutineCoachResult.deloadRecommended
                            ? `Descarga recomendada (-${aiRoutineCoachResult.deloadProtocol.volumeReductionPercent}% · ${aiRoutineCoachResult.deloadProtocol.durationDays}d)`
                            : `Protocolo opcional (-${aiRoutineCoachResult.deloadProtocol.volumeReductionPercent}% · ${aiRoutineCoachResult.deloadProtocol.durationDays}d)`}
                        </span>
                        <p className="text-on-surface-variant leading-relaxed">
                          {aiRoutineCoachResult.deloadProtocol.reason}
                        </p>
                        <button
                          type="button"
                          onClick={handleCloneAiDeloadRoutine}
                          disabled={isCloningAiDeload}
                          className="min-h-[38px] px-3 rounded-xl border border-outline-variant hover:bg-surface-container-low text-on-surface text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {isCloningAiDeload
                            ? 'Creando copia...'
                            : 'Crear copia de Semana de Descarga'}
                        </button>
                      </div>
                    </div>
                  )}
                </section>

                {/* Weekly Volume Breakdown */}
                <section className="vc-card rounded-2xl p-5 flex flex-col gap-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-on-surface">Volumen Semanal</h3>
                    <div className="flex items-center gap-1 p-0.5 bg-surface-container-low rounded-lg border border-outline-variant/60">
                      <button
                        type="button"
                        onClick={() => setVolumeBreakdownMode('subgroup')}
                        className={`px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                          volumeBreakdownMode === 'subgroup'
                            ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                            : 'text-on-surface-variant'
                        }`}
                      >
                        Subgrupos
                      </button>
                      <button
                        type="button"
                        onClick={() => setVolumeBreakdownMode('macro')}
                        className={`px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                          volumeBreakdownMode === 'macro'
                            ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                            : 'text-on-surface-variant'
                        }`}
                      >
                        Macro
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2.5">
                    {(volumeBreakdownMode === 'subgroup'
                      ? muscleBreakdown.bySubgroup
                      : muscleBreakdown.byMacro
                    ).map(m => {
                      const pct = Math.min(100, Math.round((m.current / m.max) * 100));
                      return (
                        <div key={m.key} className="flex flex-col gap-1">
                          <div className="flex items-center justify-between text-xs gap-2">
                            <span className="text-on-surface truncate">{m.name}</span>
                            <span className="text-on-surface-variant tabular-nums shrink-0">
                              <strong className="text-on-surface font-semibold">{m.current}</strong>{' '}
                              / {m.max}
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-surface-container-low overflow-hidden">
                            <div
                              className="h-full bg-primary rounded-full transition-all duration-300"
                              style={{ width: `${m.current > 0 ? Math.max(4, pct) : 0}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </aside>
            </div>
          </>
        )}
      </div>

      {/* Modals (Desktop Planner) */}
      {activeRoutine && currentDay && (
        <AddExerciseToRoutineModal
          isOpen={isAddExerciseModalOpen}
          onClose={() => setIsAddExerciseModalOpen(false)}
          day={currentDay}
          onAddExercise={(exerciseId, config) =>
            addExerciseToRoutineDay(activeRoutine.id, currentDay.id, exerciseId, config)
          }
        />
      )}

      {activeRoutine && editingConfig && currentDay && (
        <EditRoutineExerciseModal
          isOpen={!!editingConfig}
          onClose={() => setEditingConfig(null)}
          config={editingConfig}
          onSave={updates =>
            updateRoutineExerciseConfig(activeRoutine.id, currentDay.id, editingConfig.id, updates)
          }
          onDelete={() =>
            removeExerciseFromRoutineDay(activeRoutine.id, currentDay.id, editingConfig.id)
          }
        />
      )}

      {activeRoutine && (
        <ManageRoutinesModal
          isOpen={isManageModalOpen}
          onClose={() => setIsManageModalOpen(false)}
          routines={workoutRoutines}
          activeRoutineId={activeRoutineId}
          onSelectRoutine={id => setActiveRoutineId(id)}
          onCreateFromTemplate={(tplId, name) => createRoutineFromTemplate(tplId, name)}
          onCreateNewRoutine={() => setBuilderState({ isOpen: true, mode: 'create', routine: null })}
          onEditRoutine={routine => setBuilderState({ isOpen: true, mode: 'edit', routine })}
          onRenameRoutine={(id, newName) => updateWorkoutRoutine(id, { name: newName })}
          onDeleteRoutine={id => deleteWorkoutRoutine(id)}
          onExportRoutinePdf={routine => handleExportSummary(routine)}
        />
      )}

      <RoutineBuilderModal
        isOpen={builderState.isOpen}
        onClose={() => setBuilderState({ isOpen: false, mode: 'create', routine: null })}
        mode={builderState.mode}
        initialRoutine={builderState.routine}
        onCreateRoutine={createCustomRoutine}
        onUpdateRoutine={updateWorkoutRoutine}
      />

      {activeRoutine && (
        <>
          <AutoregulationSuggestionModal
            isOpen={isSuggestionModalOpen}
            onClose={() => {
              setIsSuggestionModalOpen(false);
              setSelectedRecommendation(null);
            }}
            recommendation={selectedRecommendation}
            routineId={activeRoutine.id}
            dayId={currentDay?.id || ''}
            onApply={handleApplyRecommendation}
            onShowToast={showToast}
          />

          <DeloadAssistantModal
            isOpen={isDeloadModalOpen}
            onClose={() => setIsDeloadModalOpen(false)}
            activeRoutine={activeRoutine}
            onApplyDeload={handleApplyDeload}
            onShowToast={showToast}
          />
        </>
      )}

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

      <ShareWorkoutModal
        isOpen={Boolean(shareWorkoutTarget)}
        onClose={() => setShareWorkoutTarget(null)}
        workout={shareWorkoutTarget}
        activeMesocycle={activeMesocycle}
        mesocycleProgress={activeMesocycleProgress}
        onShowToast={showToast}
      />
    </div>
  );
};
