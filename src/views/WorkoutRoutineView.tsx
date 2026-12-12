import React, { useEffect, useState, useMemo } from 'react';
import { useApp } from '../context/AppContext';
import { MobileActionMenu } from '../components/common/MobileActionMenu';
import { getAllExercises, getExerciseById } from '../data/exerciseCatalog';
import {
  MACRO_FILTER_META,
  MACRO_FILTER_ORDER,
  MUSCLE_SUBGROUP_META,
  MUSCLE_SUBGROUP_ORDER,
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
import { MASTER_WORKOUT_TEMPLATES } from '../data/workoutTemplates';
import {
  formatRoutineGoalLabel,
  MUSCLE_GROUP_LABELS,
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
import { athleteRepo, type AiRoutineCoachResult } from '../services/catalystClient';

export const WorkoutRoutineView: React.FC = () => {
  const {
    navigate,
    showToast,
    workoutRoutines,
    activeRoutine,
    activeRoutineId,
    activateWorkoutRoutine,
    setActiveRoutineId,
    routineSyncStatus,
    createRoutineFromTemplate,
    createCustomRoutine,
    updateWorkoutRoutine,
    deleteWorkoutRoutine,
    addExerciseToRoutineDay,
    removeExerciseFromRoutineDay,
    reorderExercisesInRoutineDay,
    updateRoutineExerciseConfig,
    isDemoMode,
    startLiveWorkout,
    executedWorkoutsHistory,
    workoutHistory,
  } = useApp();

  // Selected Day in Active Routine
  const [selectedDayId, setSelectedDayId] = useState<string>('d1');
  const [isStartingWorkout, setIsStartingWorkout] = useState(false);

  // "Mis Rutinas" Manager State
  const [showTemplatesDrawer, setShowTemplatesDrawer] = useState(false);
  const [cloningTemplateId, setCloningTemplateId] = useState<string | null>(null);
  const [activatingRoutineId, setActivatingRoutineId] = useState<string | null>(null);
  const [deletingRoutineId, setDeletingRoutineId] = useState<string | null>(null);
  const [isDeletingRoutine, setIsDeletingRoutine] = useState(false);
  const [exportingRoutineId, setExportingRoutineId] = useState<string | null>(null);

  // Builder & Modals State
  const [builderState, setBuilderState] = useState<{
    isOpen: boolean;
    mode: 'create' | 'edit';
    routine: WorkoutRoutine | null;
  }>({ isOpen: false, mode: 'create', routine: null });
  const [isManageModalOpen, setIsManageModalOpen] = useState(false);
  const [isAddExerciseModalOpen, setIsAddExerciseModalOpen] = useState(false);
  const [editingConfig, setEditingConfig] = useState<PlannedExerciseConfig | null>(null);
  const [isDeloadModalOpen, setIsDeloadModalOpen] = useState(false);
  const [selectedRecommendation, setSelectedRecommendation] = useState<ExerciseRecommendation | null>(null);
  const [isSuggestionModalOpen, setIsSuggestionModalOpen] = useState(false);

  // AI Progression & Deload Coach state
  const [aiRoutineCoachResult, setAiRoutineCoachResult] = useState<AiRoutineCoachResult | null>(null);
  const [isAnalyzingRoutineCoach, setIsAnalyzingRoutineCoach] = useState(false);
  const [aiRoutineCoachError, setAiRoutineCoachError] = useState<string | null>(null);
  const [isCloningAiDeload, setIsCloningAiDeload] = useState(false);
  const [expandedProgressionId, setExpandedProgressionId] = useState<string | null>(null);

  // Fallback to first day if current day is not in active routine
  const currentDay = useMemo<RoutineDay | null>(() => {
    if (!activeRoutine || activeRoutine.days.length === 0) return null;
    const found = activeRoutine.days.find(d => d.id === selectedDayId);
    return found || activeRoutine.days[0];
  }, [activeRoutine, selectedDayId]);

  // Dynamic KPIs derived from active routine
  const totalWeeklySets = useMemo(() => {
    if (!activeRoutine) return 0;
    return activeRoutine.days.reduce(
      (acc, day) => acc + day.exercises.reduce((sAcc, ex) => sAcc + ex.sets, 0),
      0
    );
  }, [activeRoutine]);

  const totalExercisesCount = useMemo(() => {
    if (!activeRoutine) return 0;
    return activeRoutine.days.reduce((acc, day) => acc + day.exercises.length, 0);
  }, [activeRoutine]);

  const [volumeBreakdownMode, setVolumeBreakdownMode] = useState<'subgroup' | 'macro'>('subgroup');

  // Dynamic Muscle Breakdown for active routine (15 specific subgroups + macro-group view)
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
        macroRegionLabel: meta.macroRegionLabel,
        current: subgroupCounts.get(subgroup) || 0,
        minRef: meta.recommendedMinWeeklySets,
        max: meta.recommendedMaxWeeklySets,
      };
    })
      .filter(item => item.current > 0)
      .sort((a, b) => b.current - a.current);

    const byMacro = MACRO_FILTER_ORDER.map(macroKey => {
      const meta = MACRO_FILTER_META[macroKey];
      const current = meta.subgroups.reduce((sum, sg) => sum + (subgroupCounts.get(sg) || 0), 0);
      const max = meta.subgroups.length > 1 ? 24 : 20;
      return {
        key: macroKey,
        name: meta.label,
        current,
        max,
      };
    }).sort((a, b) => b.current - a.current);

    return { bySubgroup, byMacro };
  }, [activeRoutine]);

  // Autoregulation recommendations for current day
  const dayRecommendationsMap = useMemo(() => {
    if (!currentDay) return new Map<string, ExerciseRecommendation>();
    const recs = generateDayRecommendations(currentDay, executedWorkoutsHistory, workoutHistory);
    const map = new Map<string, ExerciseRecommendation>();
    recs.forEach(r => map.set(r.configId, r));
    return map;
  }, [currentDay, executedWorkoutsHistory, workoutHistory]);

  // Deterministic progression targets (0 AI tokens)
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
          subgroupSets
        )
      );
    });
    return map;
  }, [currentDay, executedWorkoutsHistory, workoutHistory, weeklySubgroupSets]);

  // Overall plateau count across the entire active routine
  const plateauCountInActiveRoutine = useMemo(() => {
    if (!activeRoutine) return 0;
    let count = 0;
    activeRoutine.days.forEach(d => {
      const recs = generateDayRecommendations(d, executedWorkoutsHistory, workoutHistory);
      count += recs.filter(r => r.plateauStatus === 'possible_plateau').length;
    });
    return count;
  }, [activeRoutine, executedWorkoutsHistory, workoutHistory]);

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

  useEffect(() => {
    if (isDemoMode) return;
    let active = true;
    athleteRepo
      .getCachedRoutineCoachWithAi()
      .then(cached => {
        if (active && cached) {
          setAiRoutineCoachResult(cached);
        }
      })
      .catch(() => {
        // Silent cache check failure; user can still trigger generation manually
      });
    return () => {
      active = false;
    };
  }, [isDemoMode]);

  const handleAnalyzeRoutineCoach = async (forceRefresh = false) => {
    setAiRoutineCoachError(null);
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
      const pct = Math.max(20, Math.min(60, Math.round(aiRoutineCoachResult.deloadProtocol.volumeReductionPercent || 35)));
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
          exercises: day.exercises.map(ex => {
            const reducedSets = Math.max(1, Math.round(ex.sets * factor));
            const preservedRir = Math.min(4, Math.max(ex.targetRir ?? 2, 3));
            return {
              ...ex,
              id: `${ex.id}_dl_${Math.random().toString(36).slice(2, 6)}`,
              sets: reducedSets,
              targetRir: preservedRir,
              notes: `[Descarga -${pct}% series] ${aiRoutineCoachResult.deloadProtocol.intensityNote}`.slice(0, 300),
            };
          }),
        };
      });

      const newId = await createCustomRoutine({
        name: deloadName,
        description: `Microciclo de descarga (${aiRoutineCoachResult.deloadProtocol.durationDays} días · -${pct}% series): ${aiRoutineCoachResult.deloadProtocol.reason}`.slice(0, 2000),
        goal: activeRoutine.goal,
        frequencyDays: activeRoutine.frequencyDays,
        days: deloadDays,
        isActive: true,
        isDefault: true,
      });
      setActiveRoutineId(newId);
      showToast(`Copia "${deloadName}" creada y activada sin alterar tu rutina original`, 'success');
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
    } catch (err) {
      console.error('Error al generar PDF de rutina:', err);
      showToast('No se pudo generar el PDF de la rutina', 'warning');
    } finally {
      window.setTimeout(() => setExportingRoutineId(null), 500);
    }
  };

  const myRoutinesSection = (
    <section className="bg-surface-container-lowest rounded-2xl p-3.5 sm:p-space-lg shadow-xs border border-surface-container flex flex-col gap-3 sm:gap-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="material-symbols-outlined text-primary text-xl">folder_managed</span>
            <h2 className="font-headline-md text-headline-md font-bold text-on-surface">
              Mis Rutinas
            </h2>
            <span className="font-code-data text-xs font-semibold text-on-surface-variant tabular-nums">
              ({workoutRoutines.length} guardadas)
            </span>
          </div>
          <p className="hidden sm:block font-body-md text-xs sm:text-sm text-on-surface-variant">
            Crea rutinas personalizadas desde cero, clona una plantilla base o edita tus bloques guardados en {isDemoMode ? 'modo demo local' : 'Neon DB'}.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <button
            type="button"
            onClick={() => setShowTemplatesDrawer(prev => !prev)}
            className="min-h-11 sm:min-h-0 flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface border border-surface-container text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-base text-primary">content_copy</span>
            <span>{showTemplatesDrawer ? 'Ocultar plantillas' : 'Clonar plantilla'}</span>
          </button>
          <button
            type="button"
            onClick={() => setBuilderState({ isOpen: true, mode: 'create', routine: null })}
            className="min-h-11 sm:min-h-0 flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs sm:text-sm font-bold shadow-xs transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-base">add</span>
            <span>+ Crear rutina</span>
          </button>
        </div>
      </div>

      {/* Expandable Base Templates Picker */}
      {showTemplatesDrawer && (
        <div className="rounded-xl bg-surface-container-low p-4 border border-primary/30 flex flex-col gap-3 animate-in fade-in duration-150">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-headline-sm text-sm font-bold text-on-surface">
                Plantillas Base (Clonables y Editables)
              </h3>
              <p className="text-xs text-on-surface-variant">
                Clona cualquiera de estas 3 estructuras científicamente periodizadas como rutina propia y personalízala a tu gusto.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowTemplatesDrawer(false)}
              className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container cursor-pointer"
              aria-label="Cerrar plantillas base"
            >
              <span className="material-symbols-outlined text-lg">close</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {MASTER_WORKOUT_TEMPLATES.map(tpl => {
              const exCount = tpl.days.reduce((a, d) => a + d.exercises.length, 0);
              const setCount = tpl.days.reduce(
                (a, d) => a + d.exercises.reduce((s, e) => s + e.sets, 0),
                0
              );
              const isCloning = cloningTemplateId === tpl.id;
              return (
                <div
                  key={tpl.id}
                  className="bg-surface-container-lowest rounded-xl p-3.5 border border-surface-container flex flex-col justify-between gap-3"
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-[11px] font-semibold">
                      <span className="text-primary uppercase tracking-wider tabular-nums">
                        {tpl.frequencyDays} días / sem
                      </span>
                      <span className="text-on-surface-variant">{formatRoutineGoalLabel(tpl.goal)}</span>
                    </div>
                    <h4 className="font-headline-sm text-sm font-bold text-on-surface">{tpl.name}</h4>
                    <p className="text-xs text-on-surface-variant line-clamp-2">{tpl.description}</p>
                    <div className="text-[11px] font-code-data text-on-surface-variant tabular-nums mt-1">
                      {tpl.days.length} días • {exCount} ejercicios • {setCount} series
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isCloning}
                    onClick={() => handleCloneTemplate(tpl.id)}
                    className="w-full py-2 px-3 rounded-lg bg-primary hover:bg-primary-container text-on-primary text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-sm">
                      {isCloning ? 'sync' : 'content_copy'}
                    </span>
                    <span>{isCloning ? 'Clonando...' : 'Clonar plantilla'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* User Routines Grid */}
      {workoutRoutines.length === 0 ? (
        <div className="rounded-xl border border-dashed border-surface-container bg-surface-container-low/60 p-8 text-center flex flex-col items-center gap-3">
          <span className="material-symbols-outlined text-4xl text-primary">fitness_center</span>
          <div className="max-w-md">
            <h3 className="font-headline-sm text-base font-bold text-on-surface">
              Aún no tienes rutinas personalizadas guardadas
            </h3>
            <p className="text-xs sm:text-sm text-on-surface-variant mt-1">
              Crea tu propia rutina desde cero o clona una plantilla base para empezar a registrar tus sesiones.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap justify-center mt-1">
            <button
              type="button"
              onClick={() => setBuilderState({ isOpen: true, mode: 'create', routine: null })}
              className="px-4 py-2.5 rounded-xl bg-primary text-on-primary text-xs font-bold cursor-pointer hover:bg-primary-container"
            >
              + Crear rutina desde cero
            </button>
            <button
              type="button"
              onClick={() => setShowTemplatesDrawer(true)}
              className="px-4 py-2.5 rounded-xl bg-surface-container text-on-surface text-xs font-semibold cursor-pointer hover:bg-surface-container-high"
            >
              Clonar plantilla base
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {workoutRoutines.map(routine => {
            const isRoutineActive = activeRoutine?.id === routine.id || Boolean(routine.isActive);
            const totalExercises = routine.days.reduce((a, d) => a + d.exercises.length, 0);
            const totalSets = routine.days.reduce(
              (a, d) => a + d.exercises.reduce((s, ex) => s + ex.sets, 0),
              0
            );
            const isActivating = activatingRoutineId === routine.id;

            return (
              <div
                key={routine.id}
                className={`rounded-xl p-4 border transition-all flex flex-col justify-between gap-3 ${
                  isRoutineActive
                    ? 'bg-primary/5 border-primary'
                    : 'bg-surface-container-low/50 border-surface-container hover:border-primary/40'
                }`}
              >
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-primary tabular-nums">
                      {routine.frequencyDays} días/sem • {formatRoutineGoalLabel(routine.goal)}
                    </span>
                    {isRoutineActive && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-primary">
                        <span className="material-symbols-outlined text-sm">check_circle</span>
                        Activa
                      </span>
                    )}
                  </div>
                  <h3 className="font-headline-sm text-base font-bold text-on-surface truncate">
                    {routine.name}
                  </h3>
                  {routine.description && (
                    <p className="text-xs text-on-surface-variant line-clamp-2">{routine.description}</p>
                  )}
                  <div className="text-[11px] font-code-data text-on-surface-variant tabular-nums pt-1">
                    {routine.days.length} días • {totalExercises} ejercicios • {totalSets} series/sem
                  </div>
                </div>

                {deletingRoutineId === routine.id ? (
                  <div className="p-2.5 rounded-lg bg-error-container/70 border border-error/30 flex flex-col gap-2">
                    <p className="text-[11px] font-medium text-on-error-container leading-snug">
                      ¿Eliminar esta rutina? Tu historial de entrenamientos pasados se conserva intacto.
                    </p>
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDeletingRoutineId(null)}
                        className="px-2.5 py-1.5 rounded-lg bg-surface-container-lowest text-on-surface text-xs font-semibold cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={isDeletingRoutine}
                        onClick={() => handleConfirmDeleteRoutine(routine.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-error text-on-error text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        {isDeletingRoutine ? 'Eliminando...' : 'Confirmar'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 pt-2 border-t border-surface-container/60">
                    {!isRoutineActive ? (
                      <button
                        type="button"
                        disabled={isActivating}
                        onClick={() => handleActivateRoutine(routine.id)}
                        className="flex-1 py-2 px-3 rounded-lg bg-primary hover:bg-primary-container text-on-primary text-xs font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        {isActivating ? 'Activando...' : 'Activar'}
                      </button>
                    ) : (
                      <span className="flex-1 py-2 px-3 rounded-lg bg-primary/10 text-primary text-xs font-bold text-center whitespace-nowrap">
                        Rutina Activa
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => handleExportSummary(routine)}
                      disabled={exportingRoutineId === routine.id}
                      title="Descargar rutina en PDF"
                      aria-label={`Descargar PDF de ${routine.name}`}
                      className="p-2 rounded-lg bg-surface-container-lowest hover:bg-surface-container border border-surface-container text-primary hover:text-primary-container cursor-pointer disabled:opacity-50"
                    >
                      <span className="material-symbols-outlined text-base">
                        {exportingRoutineId === routine.id ? 'sync' : 'picture_as_pdf'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setBuilderState({ isOpen: true, mode: 'edit', routine })}
                      className="py-2 px-3 rounded-lg bg-surface-container-lowest hover:bg-surface-container border border-surface-container text-on-surface text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <span className="material-symbols-outlined text-sm">edit</span>
                      <span>Editar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingRoutineId(routine.id)}
                      title="Eliminar rutina"
                      aria-label={`Eliminar rutina ${routine.name}`}
                      className="p-2 rounded-lg bg-surface-container-lowest hover:bg-error/10 border border-surface-container text-error/80 hover:text-error cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-base">delete</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );

  // If user has zero routines, render Mis Rutinas + Builder Modal directly
  if (!activeRoutine) {
    return (
      <div className="p-3.5 sm:p-gutter-desktop max-w-[1440px] mx-auto w-full flex flex-col gap-3.5 sm:gap-space-lg overflow-x-hidden animate-in fade-in duration-150">
        {myRoutinesSection}

        <RoutineBuilderModal
          isOpen={builderState.isOpen}
          onClose={() => setBuilderState({ isOpen: false, mode: 'create', routine: null })}
          mode={builderState.mode}
          initialRoutine={builderState.routine}
          onCreateRoutine={createCustomRoutine}
          onUpdateRoutine={updateWorkoutRoutine}
        />
      </div>
    );
  }

  return (
    <div className="p-3.5 sm:p-gutter-desktop max-w-[1440px] mx-auto w-full flex flex-col gap-3.5 sm:gap-space-lg overflow-x-hidden animate-in fade-in duration-150">
      {/* Mis Rutinas Manager */}
      {myRoutinesSection}

      {/* Active Routine Header & Quick Tools */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-space-md">
        <div className="flex flex-col gap-space-xs">
          <div className="hidden sm:flex items-center gap-2 flex-wrap text-xs font-semibold text-primary uppercase tracking-wider">
            <span className="material-symbols-outlined text-sm">fitness_center</span>
            <span>
              Rutina activa: {activeRoutine.name} • {formatRoutineGoalLabel(activeRoutine.goal)} •{' '}
              <span className="tabular-nums">{activeRoutine.frequencyDays} sesiones/sem</span>
            </span>
          </div>
          <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight mt-0.5 font-semibold">
            Estructura Semanal de Entrenamiento
          </h1>
          <p className="hidden sm:block font-body-md text-body-md text-on-surface-variant max-w-4xl">
            {activeRoutine.description || 'Configuración de días, ejercicios, rangos de repeticiones y progresión.'}
          </p>
        </div>

        {/* Mobile Primary Action + Overflow Menu (< md) */}
        <div className="flex md:hidden items-center gap-2 w-full">
          {currentDay ? (
            <button
              onClick={() => setIsAddExerciseModalOpen(true)}
              className="flex-1 min-h-11 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary hover:bg-primary-container text-on-primary font-label-md text-label-md shadow-sm transition-all cursor-pointer font-semibold whitespace-nowrap"
              type="button"
            >
              <span className="material-symbols-outlined text-base">add</span>
              <span>+ Añadir Ejercicio</span>
            </button>
          ) : (
            <button
              onClick={() => setBuilderState({ isOpen: true, mode: 'edit', routine: activeRoutine })}
              className="flex-1 min-h-11 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary hover:bg-primary-container text-on-primary font-label-md text-label-md shadow-sm transition-all cursor-pointer font-semibold whitespace-nowrap"
              type="button"
            >
              <span className="material-symbols-outlined text-base">edit_calendar</span>
              <span>Editar Rutina y Días</span>
            </button>
          )}
          <MobileActionMenu
            ariaLabel="Opciones de rutina activa"
            items={[
              {
                id: 'edit-routine',
                label: 'Editar Rutina y Días',
                icon: 'edit_calendar',
                onClick: () => setBuilderState({ isOpen: true, mode: 'edit', routine: activeRoutine }),
              },
              {
                id: 'deload-assistant',
                label: 'Asistente de Descarga',
                icon: 'bedtime',
                onClick: () => setIsDeloadModalOpen(true),
              },
              {
                id: 'export-pdf',
                label: exportingRoutineId === activeRoutine.id ? 'Generando PDF...' : 'Descargar PDF',
                icon: 'picture_as_pdf',
                disabled: exportingRoutineId === activeRoutine.id,
                onClick: () => handleExportSummary(activeRoutine),
              },
            ]}
          />
        </div>

        {/* Desktop Action Buttons (>= md) */}
        <div className="hidden md:flex items-center gap-space-xs shrink-0 flex-wrap">
          <button
            onClick={() => setBuilderState({ isOpen: true, mode: 'edit', routine: activeRoutine })}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-surface-container-lowest hover:bg-surface-container text-on-surface font-label-md text-label-md shadow-xs transition-colors cursor-pointer border border-surface-container font-medium whitespace-nowrap"
            type="button"
          >
            <span className="material-symbols-outlined text-base text-primary">edit_calendar</span>
            <span>Editar Rutina y Días</span>
          </button>
          <button
            onClick={() => setIsDeloadModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-surface-container-lowest hover:bg-surface-container text-on-surface font-label-md text-label-md shadow-xs transition-colors cursor-pointer border border-surface-container font-medium whitespace-nowrap"
            type="button"
          >
            <span className="material-symbols-outlined text-base text-primary">bedtime</span>
            <span>Asistente de Descarga</span>
          </button>
          <button
            onClick={() => handleExportSummary(activeRoutine)}
            disabled={exportingRoutineId === activeRoutine.id}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-surface-container-lowest hover:bg-surface-container text-on-surface font-label-md text-label-md shadow-xs transition-colors cursor-pointer border border-surface-container whitespace-nowrap disabled:opacity-60"
            type="button"
          >
            <span className="material-symbols-outlined text-base text-primary">
              {exportingRoutineId === activeRoutine.id ? 'sync' : 'picture_as_pdf'}
            </span>
            <span>{exportingRoutineId === activeRoutine.id ? 'Generando PDF...' : 'Descargar PDF'}</span>
          </button>
          {currentDay && (
            <button
              onClick={() => setIsAddExerciseModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-primary hover:bg-primary-container text-on-primary font-label-md text-label-md shadow-sm transition-all cursor-pointer font-medium whitespace-nowrap"
              type="button"
            >
              <span className="material-symbols-outlined text-base">add</span>
              <span>+ Añadir Ejercicio</span>
            </button>
          )}
        </div>
      </div>

      {/* Optional Plateau Awareness Banner */}
      {plateauCountInActiveRoutine > 0 && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs animate-in fade-in duration-150">
          <div className="flex items-center gap-2.5">
            <span className="material-symbols-outlined text-amber-800 text-lg shrink-0">warning</span>
            <span>
              <strong>{plateauCountInActiveRoutine} ejercicio(s)</strong> con posible estancamiento tras 3 o más sesiones consecutivas sin mejoras. Consulta las sugerencias por ejercicio o valora una semana de descarga.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIsDeloadModalOpen(true)}
            className="px-3 py-1.5 rounded-lg bg-amber-200/90 hover:bg-amber-300 font-bold text-amber-950 transition-colors shrink-0 cursor-pointer"
          >
            Explorar Descarga (Deload)
          </button>
        </div>
      )}

      {/* KPI Bento Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-space-sm">
        <div className="bg-surface-container-lowest rounded-xl p-space-md shadow-xs border border-surface-container/50 flex flex-col justify-between gap-space-xs">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider font-semibold">
              Frecuencia
            </span>
            <span className="material-symbols-outlined text-base text-primary">calendar_month</span>
          </div>
          <div className="flex items-baseline gap-1 mt-1">
            <span className="font-metric-xl text-metric-xl font-bold text-on-surface tabular-nums">
              {activeRoutine.frequencyDays}
            </span>
            <span className="font-label-md text-label-md text-on-surface-variant">Días / Sem</span>
          </div>
          <div className="font-label-sm text-label-sm text-on-surface-variant flex items-center gap-1 truncate">
            <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
            <span className="truncate">{activeRoutine.name}</span>
          </div>
        </div>

        <div className="bg-surface-container-lowest rounded-xl p-space-md shadow-xs border border-surface-container/50 flex flex-col justify-between gap-space-xs">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider font-semibold">
              Volumen Semanal
            </span>
            <span className="material-symbols-outlined text-base text-tertiary">layers</span>
          </div>
          <div className="flex items-baseline gap-1 mt-1">
            <span className="font-metric-xl text-metric-xl font-bold text-on-surface tabular-nums">
              {totalWeeklySets}
            </span>
            <span className="font-label-md text-label-md text-on-surface-variant">Series Efectivas</span>
          </div>
          <div className="font-label-sm text-label-sm text-primary font-medium flex items-center gap-1">
            <span className="material-symbols-outlined text-xs">fitness_center</span>
            <span>{totalExercisesCount} ejercicios catalogados</span>
          </div>
        </div>

        <div className="bg-surface-container-lowest rounded-xl p-space-md shadow-xs border border-surface-container/50 flex flex-col justify-between gap-space-xs">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider font-semibold">
              Intensidad Media
            </span>
            <span className="material-symbols-outlined text-base text-primary">speed</span>
          </div>
          <div className="flex items-baseline gap-1 mt-1">
            <span className="font-metric-xl text-metric-xl font-bold text-on-surface tabular-nums">
              RIR 1-2
            </span>
          </div>
          <div className="font-label-sm text-label-sm text-on-surface-variant flex items-center gap-1">
            <span className="material-symbols-outlined text-xs text-primary">verified</span>
            <span>Proximidad al fallo controlada</span>
          </div>
        </div>

        <div className="bg-surface-container-lowest rounded-xl p-space-md shadow-xs border border-surface-container/50 flex flex-col justify-between gap-space-xs">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider font-semibold">
              Sobrecarga
            </span>
            <span className="material-symbols-outlined text-base text-primary">line_weight</span>
          </div>
          <div className="flex items-baseline gap-1 mt-1">
            <span className="font-metric-md text-metric-md font-bold text-on-surface tabular-nums">+1.25 a 2.5</span>
            <span className="font-label-md text-label-md text-on-surface-variant">kg</span>
          </div>
          <div className="font-label-sm text-label-sm text-on-surface-variant flex items-center gap-1">
            <span>Micro-cargas al completar rango</span>
          </div>
        </div>

        {/* Real Sync Indicator */}
        <div className="bg-surface-container-lowest rounded-xl p-space-md shadow-xs border border-surface-container/50 flex flex-col justify-between gap-space-xs">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider font-semibold">
              Sincronización
            </span>
            <span className="material-symbols-outlined text-base text-primary">
              {routineSyncStatus === 'saving' ? 'sync' : routineSyncStatus === 'error' ? 'cloud_off' : 'cloud_done'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 mt-1">
            <span className="font-headline-sm text-headline-sm font-semibold text-on-surface truncate">
              {isDemoMode ? 'Modo Demo' : 'Neon DB Cloud'}
            </span>
          </div>
          <div className="font-label-sm text-label-sm text-on-surface-variant truncate">
            {routineSyncStatus === 'saving'
              ? 'Guardando cambios...'
              : routineSyncStatus === 'error'
              ? 'Error al sincronizar'
              : isDemoMode
              ? 'Persistencia local aislada'
              : 'Sincronizado en PostgreSQL'}
          </div>
        </div>
      </div>

      {/* Week Navigator Tabs */}
      <div className="flex flex-col gap-space-xs">
        <div className="flex items-center justify-between">
          <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant font-semibold">
            Microciclo Semanal (Días de Entrenamiento)
          </span>
          <span className="font-code-data text-code-data text-primary bg-surface-container px-2 py-0.5 rounded">
            Meta: {activeRoutine.goal.toUpperCase()}
          </span>
        </div>

        <div className="flex flex-nowrap overflow-x-auto no-scrollbar gap-2 bg-surface-container-low p-1.5 rounded-2xl shadow-xs border border-surface-container/60 md:grid md:grid-cols-3 lg:grid-cols-6">
          {activeRoutine.days.map((day, idx) => {
            const isSelected = (currentDay?.id || activeRoutine.days[0].id) === day.id;
            const dayExercisesCount = day.exercises.length;
            const daySetsCount = day.exercises.reduce((acc, ex) => acc + ex.sets, 0);

            return (
              <button
                key={day.id}
                onClick={() => setSelectedDayId(day.id)}
                type="button"
                className={`min-w-[152px] shrink-0 md:min-w-0 flex flex-col p-3 sm:p-space-sm rounded-xl text-left transition-all relative overflow-hidden cursor-pointer ${
                  isSelected
                    ? 'bg-surface-container-lowest shadow-sm text-on-surface'
                    : 'hover:bg-surface-container-lowest/80 text-on-surface-variant'
                } ${day.isRestDay ? 'opacity-90' : ''}`}
              >
                <div className="flex items-center justify-between w-full mb-1">
                  <span
                    className={`font-label-sm text-label-sm uppercase tracking-wider text-[11px] ${
                      isSelected ? 'text-primary font-bold' : 'text-on-surface-variant font-medium'
                    }`}
                  >
                    Día {idx + 1} • {day.dayOfWeek || `D${idx + 1}`}
                  </span>
                  {day.isRestDay ? (
                    <span className="material-symbols-outlined text-xs text-secondary">bed</span>
                  ) : (
                    isSelected && <span className="w-2 h-2 rounded-full bg-primary" />
                  )}
                </div>

                <span className="font-headline-sm text-headline-sm font-semibold truncate text-on-surface">
                  {day.shortName || day.name}
                </span>

                <div className="flex items-center gap-2 mt-2 font-code-data text-code-data text-on-surface-variant text-[11px]">
                  {day.isRestDay && dayExercisesCount === 0 ? (
                    <span>Descanso Activo</span>
                  ) : (
                    <>
                      <span>{dayExercisesCount} Ejercicios</span>
                      <span>•</span>
                      <span>{daySetsCount} Series</span>
                    </>
                  )}
                </div>

                {isSelected && <div className="absolute bottom-0 left-0 right-0 h-1 bg-primary" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Split Grid: Exercises (8 Cols) + Telemetry & Guidelines (4 Cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-space-lg items-start">
        {/* Left Column (8 Cols): Exercises for Selected Day */}
        <div className="lg:col-span-8 flex flex-col gap-3 sm:gap-space-md">
          {currentDay && (
            <>
              {/* Day Overview Banner */}
              <div className="bg-surface-container-lowest rounded-2xl p-3.5 sm:p-space-lg shadow-xs border border-surface-container/50 flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-space-md">
                <div className="flex flex-col gap-space-xs">
                  <div className="hidden sm:flex items-center gap-2 flex-wrap">
                    <span className="px-2.5 py-1 rounded-md bg-primary-fixed/50 text-on-primary-fixed-variant font-label-sm text-label-sm font-bold uppercase tracking-wider">
                      {currentDay.name}
                    </span>
                    <span className="px-2.5 py-1 rounded-md bg-surface-container text-on-surface-variant font-label-sm text-label-sm font-medium">
                      {currentDay.focusDescription || 'Fuerza & Grosor'}
                    </span>
                    <span className="px-2.5 py-1 rounded-md bg-secondary-container/60 text-on-secondary-container font-label-sm text-label-sm font-medium">
                      Calentamiento: 8-10 min
                    </span>
                  </div>
                  <h2 className="font-headline-md text-headline-md text-on-surface font-semibold tracking-tight">
                    {currentDay.shortName || currentDay.name}
                  </h2>
                  <div className="flex flex-wrap items-center gap-3 sm:gap-space-md text-on-surface-variant font-label-md text-label-md">
                    <span className="flex items-center gap-1">
                      <span className="material-symbols-outlined text-sm text-primary">fitness_center</span>{' '}
                      Ejercicios:{' '}
                      <strong className="text-on-surface font-semibold tabular-nums">
                        {currentDay.exercises.length}
                      </strong>
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="material-symbols-outlined text-sm text-primary">layers</span> Series:{' '}
                      <strong className="text-on-surface font-semibold tabular-nums">
                        {currentDay.exercises.reduce((acc, ex) => acc + ex.sets, 0)}
                      </strong>
                    </span>
                    <span className="hidden sm:flex items-center gap-1">
                      <span className="material-symbols-outlined text-sm text-primary">hourglass_empty</span>{' '}
                      Descanso:{' '}
                      <strong className="text-on-surface font-semibold">
                        ~{Math.round(currentDay.exercises.reduce((acc, ex) => acc + (ex.sets * ex.restSeconds) / 60, 0))} min
                      </strong>
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto md:self-auto flex-wrap">
                  <button
                    onClick={() => setIsAddExerciseModalOpen(true)}
                    className="min-h-11 sm:min-h-0 flex items-center justify-center gap-1.5 px-3 py-2 bg-surface-container hover:bg-surface-container-high text-on-surface rounded-xl font-label-md text-label-md font-medium transition-all cursor-pointer"
                    type="button"
                  >
                    <span className="material-symbols-outlined text-base text-primary">add</span>
                    <span>Añadir</span>
                  </button>
                  <button
                    onClick={handleStartLiveSession}
                    disabled={isStartingWorkout}
                    className="min-h-11 sm:min-h-0 flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-4 py-2 bg-primary hover:bg-primary-container text-on-primary rounded-xl font-label-md text-label-md font-medium shadow-xs transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    type="button"
                  >
                    <span className="material-symbols-outlined text-lg">
                      {isStartingWorkout ? 'sync' : 'play_arrow'}
                    </span>
                    <span>{isStartingWorkout ? 'Iniciando...' : 'Lanzar Sesión en Vivo'}</span>
                  </button>
                </div>
              </div>

              {/* Exercises List */}
              {currentDay.exercises.length === 0 ? (
                <div className="bg-surface-container-lowest rounded-2xl p-10 shadow-xs border border-surface-container/50 text-center flex flex-col items-center gap-3">
                  <span className="w-14 h-14 rounded-full bg-surface-container-low flex items-center justify-center material-symbols-outlined text-3xl text-secondary">
                    {currentDay.isRestDay ? 'bed' : 'sports_gymnastics'}
                  </span>
                  <div className="flex flex-col">
                    <h3 className="font-headline-sm text-headline-sm font-semibold text-on-surface">
                      {currentDay.isRestDay
                        ? 'Día de Descanso Activo / Recuperación'
                        : 'No hay ejercicios programados para este día'}
                    </h3>
                    <p className="font-body-md text-body-md text-on-surface-variant text-sm mt-1 max-w-md">
                      {currentDay.isRestDay
                        ? 'Dedica esta jornada a caminatas en Zona 2, liberación miofascial con foam roller y movilidad articular.'
                        : 'Añade ejercicios desde el catálogo para estructurar tu sesión de entrenamiento.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsAddExerciseModalOpen(true)}
                    className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary text-on-primary font-label-md text-label-md font-bold shadow-xs hover:bg-primary-container cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-base">add</span>
                    <span>Añadir Ejercicio al Día</span>
                  </button>
                </div>
              ) : (
                currentDay.exercises.map((cfg, index) => {
                  const exercise = getExerciseById(cfg.exerciseId);
                  const resolved = resolvePlannedExerciseDisplay(cfg);
                  const isFirst = index === 0;
                  const isLast = index === currentDay.exercises.length - 1;

                  return (
                    <div
                      key={cfg.id}
                      className="bg-surface-container-lowest rounded-2xl p-3.5 sm:p-space-lg shadow-xs border border-surface-container/50 flex flex-col gap-3 sm:gap-space-md hover:shadow-md transition-shadow relative"
                    >
                      <div className="flex flex-col md:flex-row md:items-start justify-between gap-space-sm">
                        <div className="flex items-start gap-space-md">
                          <div className="w-10 h-10 rounded-xl bg-surface-container-low flex items-center justify-center font-metric-md text-metric-md font-bold text-primary shrink-0 shadow-xs border border-surface-container tabular-nums">
                            {cfg.orderIndex}
                          </div>
                          <div className="flex flex-col gap-0.5">
                            <div className="flex items-center gap-2 flex-wrap text-xs">
                              <span className="font-label-sm font-semibold text-primary capitalize">
                                {resolved.movementPattern.replace('_', ' ')}
                              </span>
                              {cfg.tempo && (
                                <span className="font-code-data text-on-surface-variant">
                                  • Tempo: {cfg.tempo}
                                </span>
                              )}
                              <span className="font-code-data text-on-surface-variant capitalize">
                                • {resolved.equipment.replace('_', ' ')}
                              </span>
                              {resolved.isCustom && (
                                <span className="font-label-sm font-semibold text-tertiary">
                                  • Personalizado
                                </span>
                              )}
                            </div>
                            <h3 className="font-headline-md text-headline-md text-on-surface font-bold tracking-tight">
                              {resolved.name}
                            </h3>
                            <p className="font-body-md text-body-md text-on-surface-variant text-sm">
                              Grupo principal:{' '}
                              <strong className="text-on-surface font-medium">
                                {formatMuscleSubgroupLabel(resolved.muscleGroup, resolved.name)}
                              </strong>
                              {cfg.targetWeightKg && cfg.targetWeightKg > 0 ? (
                                <span className="font-code-data text-primary font-semibold">
                                  {' '}
                                  • Objetivo: {cfg.targetWeightKg} kg
                                </span>
                              ) : null}
                              {exercise?.secondaryMuscles && exercise.secondaryMuscles.length > 0 && (
                                <span className="hidden sm:inline">
                                  {' '}
                                  • Sinergistas:{' '}
                                  {exercise.secondaryMuscles
                                    .map(m => MUSCLE_GROUP_LABELS[m] || formatMuscleSubgroupLabel(m))
                                    .join(', ')}
                                </span>
                              )}
                            </p>
                            {(() => {
                              const prog = dayProgressionMap.get(cfg.id);
                              if (!prog) return null;
                              const isExpanded = expandedProgressionId === cfg.id;
                              const pillColor =
                                prog.actionType === 'increase_weight'
                                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                  : prog.actionType === 'increase_reps'
                                    ? 'bg-primary/10 text-primary border-primary/25'
                                    : prog.actionType === 'reduce_fatigue'
                                      ? 'bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/30'
                                      : prog.actionType === 'consolidate'
                                        ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25'
                                        : 'bg-surface-container text-on-surface-variant border-surface-container-high';
                              const targetSummary =
                                prog.suggestedWeightKg !== null && prog.suggestedWeightKg > 0
                                  ? `${prog.suggestedWeightKg} kg × ${prog.suggestedReps} reps`
                                  : `${prog.suggestedReps} reps (RIR 2-3)`;
                              const actionSuffix =
                                prog.actionType === 'increase_reps'
                                  ? ` · ${prog.badgeLabel}`
                                  : prog.actionType === 'increase_weight' && prog.incrementKg
                                    ? ` · +${prog.incrementKg} kg`
                                    : prog.actionType === 'reduce_fatigue'
                                      ? ` · ${prog.suggestedSets} series`
                                      : prog.actionType === 'consolidate'
                                        ? ' · Consolidar'
                                        : ' · Base';

                              return (
                                <div className="mt-1.5 flex flex-col items-start gap-1">
                                  <button
                                    type="button"
                                    title={prog.rationale}
                                    onClick={() =>
                                      setExpandedProgressionId(curr => (curr === cfg.id ? null : cfg.id))
                                    }
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold font-code-data tabular-nums transition-colors cursor-pointer ${pillColor}`}
                                  >
                                    <span className="material-symbols-outlined text-[14px]">
                                      {prog.actionType === 'increase_weight'
                                        ? 'arrow_upward'
                                        : prog.actionType === 'increase_reps'
                                          ? 'trending_up'
                                          : prog.actionType === 'reduce_fatigue'
                                            ? 'battery_alert'
                                            : prog.actionType === 'consolidate'
                                              ? 'balance'
                                              : 'flag'}
                                    </span>
                                    <span>
                                      Meta hoy: {targetSummary}
                                      {actionSuffix}
                                    </span>
                                    <span className="material-symbols-outlined text-[13px] opacity-75">
                                      {isExpanded ? 'expand_less' : 'info'}
                                    </span>
                                  </button>
                                  {isExpanded && (
                                    <div className="text-xs text-on-surface-variant bg-surface-container-low/90 border border-surface-container rounded-xl px-3 py-2 max-w-xl leading-relaxed">
                                      {prog.rationale}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </div>
                        </div>

                        {/* Reordering & Card Controls */}
                        <div className="flex items-center gap-1 self-end md:self-start">
                          <button
                            onClick={() => reorderExercisesInRoutineDay(activeRoutine.id, currentDay.id, index, index - 1)}
                            disabled={isFirst}
                            className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                            title="Mover arriba"
                            type="button"
                          >
                            <span className="material-symbols-outlined text-lg">arrow_upward</span>
                          </button>
                          <button
                            onClick={() => reorderExercisesInRoutineDay(activeRoutine.id, currentDay.id, index, index + 1)}
                            disabled={isLast}
                            className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                            title="Mover abajo"
                            type="button"
                          >
                            <span className="material-symbols-outlined text-lg">arrow_downward</span>
                          </button>
                          <button
                            onClick={() => setEditingConfig(cfg)}
                            className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors cursor-pointer"
                            title="Configurar series, repeticiones y descanso"
                            type="button"
                          >
                            <span className="material-symbols-outlined text-lg">settings</span>
                          </button>
                          <button
                            onClick={() => {
                              if (exercise?.variants && exercise.variants.length > 0) {
                                showToast(
                                  `Variantes biomecánicas para ${resolved.name}: ${exercise.variants
                                    .map(v => getExerciseById(v)?.name || v)
                                    .join(', ')}`
                                );
                              } else {
                                showToast(`Sin variantes alternativas registradas para ${resolved.name}`);
                              }
                            }}
                            className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors cursor-pointer"
                            title="Sustituciones biomecánicas"
                            type="button"
                          >
                            <span className="material-symbols-outlined text-lg">swap_horiz</span>
                          </button>
                        </div>
                      </div>

                      {/* 4-Box Config Grid */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-space-xs bg-surface-container-low p-space-sm rounded-xl border-0 sm:border border-surface-container/40">
                        <div className="flex flex-col p-space-xs">
                          <span className="font-label-sm text-label-sm text-on-surface-variant uppercase text-[11px]">
                            Series x Reps
                          </span>
                          <span className="font-metric-md text-metric-md font-bold text-on-surface tabular-nums">
                            {cfg.sets} × {cfg.repsMin === cfg.repsMax ? cfg.repsMin : `${cfg.repsMin}-${cfg.repsMax}`}
                          </span>
                        </div>
                        <div className="flex flex-col p-space-xs">
                          <span className="font-label-sm text-label-sm text-on-surface-variant uppercase text-[11px]">
                            RIR Objetivo
                          </span>
                          <span className="font-metric-md text-metric-md font-bold text-primary tabular-nums">
                            RIR {cfg.targetRir ?? 2}
                          </span>
                        </div>
                        <div className="flex flex-col p-space-xs">
                          <span className="font-label-sm text-label-sm text-on-surface-variant uppercase text-[11px]">
                            Descanso
                          </span>
                          <div className="flex items-baseline gap-1">
                            <span className="font-metric-md text-metric-md font-bold text-on-surface tabular-nums">
                              {cfg.restSeconds}
                            </span>
                            <span className="font-label-sm text-label-sm text-on-surface-variant">
                              seg ({Math.round(cfg.restSeconds / 60 * 10) / 10} min)
                            </span>
                          </div>
                        </div>
                        <div className="flex flex-col p-space-xs">
                          <span className="font-label-sm text-label-sm text-on-surface-variant uppercase text-[11px]">
                            Cadencia / Tempo
                          </span>
                          <span className="font-metric-md text-metric-md font-bold text-on-surface tabular-nums">
                            {cfg.tempo || '2-0-1-0'}
                          </span>
                        </div>
                      </div>

                      {/* Autoregulation Suggestion Bar (Increment 6G) */}
                      {(() => {
                        const rec = dayRecommendationsMap.get(cfg.id);
                        if (!rec) return null;
                        return (
                          <div className="bg-surface-container-low/70 p-2.5 rounded-xl border-0 sm:border border-surface-container/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs animate-in fade-in duration-100">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-label-sm text-[11px] ${rec.actionBadge.colorClass}`}>
                                <span className="material-symbols-outlined text-xs">{rec.actionBadge.icon}</span>
                                {rec.actionBadge.label}
                              </span>
                              {rec.lastPerformance ? (
                                <span className="text-on-surface-variant font-code-data text-[11px]">
                                  Último: <strong className="text-on-surface">{rec.lastPerformance.weightKg} kg × {rec.lastPerformance.reps} reps</strong>
                                  {rec.lastPerformance.rir !== null ? ` @ RIR ${rec.lastPerformance.rir}` : ''}
                                </span>
                              ) : (
                                <span className="text-on-surface-variant text-[11px] italic">Sin historial previo</span>
                              )}
                              <span className="text-on-surface-variant hidden md:inline">•</span>
                              <span className="text-primary font-bold font-code-data text-[11px]">
                                Sugerido: {rec.suggestedWeightKg} kg × {rec.suggestedRepsMin}-{rec.suggestedRepsMax} reps
                              </span>
                              {rec.plateauStatus === 'possible_plateau' && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold text-[10px]">
                                  <span className="material-symbols-outlined text-[11px]">warning</span>
                                  Estancamiento
                                </span>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                setSelectedRecommendation(rec);
                                setIsSuggestionModalOpen(true);
                              }}
                              className="min-h-10 sm:min-h-0 inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg bg-surface-container-lowest hover:bg-surface-container text-primary font-semibold text-xs border border-surface-container/80 transition-colors shrink-0 cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-sm">psychology</span>
                              <span>Revisar Sugerencia</span>
                            </button>
                          </div>
                        );
                      })()}

                      {/* Technical Cues / Notes */}
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-space-sm pt-space-xs text-on-surface-variant font-label-md text-label-md border-t border-surface-container/30">
                        <div className="flex items-center gap-2">
                          <span className="material-symbols-outlined text-base text-primary shrink-0">info</span>
                          <span className="text-xs">
                            <strong>Técnica:</strong>{' '}
                            {cfg.notes || exercise?.instructions?.[0] || 'Ejecución estricta con control del punto excéntrico.'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 bg-surface-container px-2.5 py-1 rounded-lg">
                          <span className="material-symbols-outlined text-xs text-primary">fitness_center</span>
                          <span className="font-code-data text-code-data text-xs">
                            Progresión: +1.25 a 2.5 kg al superar {cfg.repsMax} reps
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}
        </div>

        {/* Right Column (4 Cols): Quick Start Gym Mode & Volume Distribution */}
        <div className="lg:col-span-4 flex flex-col gap-3.5 sm:gap-space-md">
          {/* Gym Mode Launcher */}
          <div className="bg-primary text-on-primary rounded-2xl p-3.5 sm:p-space-lg shadow-md flex flex-col gap-3 sm:gap-space-md relative overflow-hidden">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-on-primary/10 text-on-primary font-label-sm text-label-sm font-semibold tracking-wide backdrop-blur-xs">
                <span className="material-symbols-outlined text-xs">play_arrow</span>
                MODO EN VIVO DISPONIBLE
              </span>
              <span className="font-code-data text-code-data text-on-primary/80">
                {currentDay?.dayOfWeek || 'Sesión Activa'}
              </span>
            </div>
            <div className="flex flex-col gap-1">
              <h3 className="font-headline-md text-headline-md font-bold tracking-tight text-on-primary">
                Iniciar sesión en vivo
              </h3>
              <p className="hidden sm:block font-body-md text-body-md text-on-primary/90 text-sm">
                Registra cargas reales, activa el cronómetro de descanso por serie y actualiza tu historial RIR.
              </p>
            </div>
            <div className="flex items-center gap-space-md bg-on-primary/10 p-space-sm rounded-xl text-on-primary">
              <div className="flex flex-col">
                <span className="font-label-sm text-label-sm text-on-primary/70 uppercase">Ejercicios</span>
                <span className="font-metric-md text-metric-md font-bold tabular-nums">
                  {currentDay?.exercises.length || 0}
                </span>
              </div>
              <div className="h-8 w-[1px] bg-on-primary/20" />
              <div className="flex flex-col">
                <span className="font-label-sm text-label-sm text-on-primary/70 uppercase">Series Total</span>
                <span className="font-metric-md text-metric-md font-bold tabular-nums">
                  {currentDay?.exercises.reduce((acc, ex) => acc + ex.sets, 0) || 0}
                </span>
              </div>
              <div className="h-8 w-[1px] bg-on-primary/20" />
              <div className="flex flex-col">
                <span className="font-label-sm text-label-sm text-on-primary/70 uppercase">Tiempo Est.</span>
                <span className="font-metric-md text-metric-md font-bold tabular-nums">
                  {Math.round((currentDay?.exercises.reduce((acc, ex) => acc + ex.sets, 0) || 0) * 3.5)}m
                </span>
              </div>
            </div>
            <button
              onClick={handleStartLiveSession}
              disabled={isStartingWorkout}
              className="w-full min-h-12 py-3 px-4 rounded-xl bg-surface-container-lowest text-primary hover:bg-surface-container-low font-headline-sm text-headline-sm font-bold shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              type="button"
            >
              <span className="material-symbols-outlined text-xl">
                {isStartingWorkout ? 'sync' : 'sports_gymnastics'}
              </span>
              <span>{isStartingWorkout ? 'Iniciando...' : `Comenzar Sesión ${currentDay?.shortName || ''}`}</span>
            </button>
          </div>

          {/* AI Progression & Deload Coach Card */}
          <div className="bg-surface-container-lowest rounded-2xl p-3.5 sm:p-space-lg shadow-xs border border-surface-container/60 flex flex-col gap-3 sm:gap-space-md">
            <div className="flex items-start justify-between gap-2 pb-2 border-b border-surface-container/40">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-lg">auto_awesome</span>
                </div>
                <div className="min-w-0">
                  <h3 className="font-headline-sm text-sm sm:text-base text-on-surface font-bold truncate">
                    Coach de Progresión &amp; Descarga (IA)
                  </h3>
                  <p className="text-[11px] text-on-surface-variant">
                    Evalúa tus últimas 4 semanas de fuerza, RIR y running
                  </p>
                </div>
              </div>

              {aiRoutineCoachResult && (
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-bold uppercase tracking-wide shrink-0 ${
                    aiRoutineCoachResult.fatigueLevel === 'alto'
                      ? 'bg-error-container text-on-error-container'
                      : aiRoutineCoachResult.fatigueLevel === 'moderado'
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-primary/10 text-primary'
                  }`}
                >
                  Fatiga: {aiRoutineCoachResult.fatigueLevel}
                </span>
              )}
            </div>

            <div className="flex flex-col gap-2">
              {aiRoutineCoachResult && !isAnalyzingRoutineCoach && (
                <div className="flex items-center justify-between text-[11px] text-emerald-700 dark:text-emerald-400 font-medium px-1">
                  <span className="inline-flex items-center gap-1">
                    <span className="material-symbols-outlined text-[14px]">check_circle</span>
                    <span>
                      Al día con tus últimos registros
                      {aiRoutineCoachResult.cached ? ' · Caché' : ''}
                    </span>
                  </span>
                </div>
              )}
              <button
                type="button"
                onClick={() => handleAnalyzeRoutineCoach(Boolean(aiRoutineCoachResult))}
                disabled={isAnalyzingRoutineCoach}
                className="w-full min-h-[42px] py-2.5 px-4 rounded-xl bg-surface-container-low hover:bg-surface-container border border-primary/30 text-primary font-bold text-xs sm:text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <span className={`material-symbols-outlined text-base ${isAnalyzingRoutineCoach ? 'animate-spin' : ''}`}>
                  {isAnalyzingRoutineCoach ? 'progress_activity' : aiRoutineCoachResult ? 'refresh' : 'psychology_alt'}
                </span>
                <span>
                  {isAnalyzingRoutineCoach
                    ? 'Analizando 28 días en Neon DB...'
                    : aiRoutineCoachResult
                      ? 'Actualizar análisis'
                      : 'Analizar fatiga y progresión'}
                </span>
              </button>
            </div>

            {aiRoutineCoachError && (
              <div className="p-3 rounded-xl bg-error-container text-on-error-container border border-error/30 text-xs flex items-start gap-2">
                <span className="material-symbols-outlined text-base shrink-0 mt-0.5">warning</span>
                <span>{aiRoutineCoachError}</span>
              </div>
            )}

            {aiRoutineCoachResult && (
              <div className="flex flex-col gap-3 text-xs">
                <div className="p-3 rounded-xl bg-surface-container-low border border-surface-container flex flex-col gap-1.5">
                  <div className="font-bold text-on-surface text-sm leading-snug">
                    {aiRoutineCoachResult.headline}
                  </div>
                  {aiRoutineCoachResult.metricsSnapshot && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-on-surface-variant font-code-data tabular-nums">
                      <span>
                        {aiRoutineCoachResult.metricsSnapshot.strength28d?.completedWorkouts ?? 0} sesiones fuerza
                      </span>
                      <span>•</span>
                      <span>
                        {(aiRoutineCoachResult.metricsSnapshot.strength28d?.totalTonnageKg ?? 0).toLocaleString('es-ES')} kg
                      </span>
                      {aiRoutineCoachResult.metricsSnapshot.strength28d?.avgEffectiveRir !== null &&
                        aiRoutineCoachResult.metricsSnapshot.strength28d?.avgEffectiveRir !== undefined && (
                          <>
                            <span>•</span>
                            <span>
                              RIR medio {aiRoutineCoachResult.metricsSnapshot.strength28d.avgEffectiveRir}
                            </span>
                          </>
                        )}
                      <span>•</span>
                      <span>
                        {aiRoutineCoachResult.metricsSnapshot.runningAndCardio28d?.totalRunningKm ?? 0} km run
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                    Ajustes de Progresión Recomendados
                  </span>
                  <ul className="flex flex-col gap-1.5">
                    {aiRoutineCoachResult.progressionInsights.map((insight, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2 p-2.5 rounded-xl bg-surface-container-low/70 border border-surface-container/60 text-on-surface leading-relaxed"
                      >
                        <span className="material-symbols-outlined text-sm text-primary shrink-0 mt-0.5">
                          trending_up
                        </span>
                        <span>{insight}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div
                  className={`p-3.5 rounded-xl border flex flex-col gap-2.5 ${
                    aiRoutineCoachResult.deloadRecommended
                      ? 'bg-amber-50/90 border-amber-300 text-amber-950'
                      : 'bg-surface-container-low border-surface-container text-on-surface'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-xs flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-base">
                        {aiRoutineCoachResult.deloadRecommended ? 'battery_alert' : 'battery_charging_full'}
                      </span>
                      <span>
                        {aiRoutineCoachResult.deloadRecommended
                          ? `Descarga recomendada (-${aiRoutineCoachResult.deloadProtocol.volumeReductionPercent}% series · ${aiRoutineCoachResult.deloadProtocol.durationDays}d)`
                          : `Protocolo de descarga opcional (-${aiRoutineCoachResult.deloadProtocol.volumeReductionPercent}% series · ${aiRoutineCoachResult.deloadProtocol.durationDays}d)`}
                      </span>
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed opacity-90">
                    {aiRoutineCoachResult.deloadProtocol.reason}
                  </p>
                  <p className="text-[11px] font-medium opacity-90">
                    <strong>Intensidad:</strong> {aiRoutineCoachResult.deloadProtocol.intensityNote}
                  </p>

                  <button
                    type="button"
                    onClick={handleCloneAiDeloadRoutine}
                    disabled={isCloningAiDeload}
                    className={`w-full min-h-[42px] px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors ${
                      aiRoutineCoachResult.deloadRecommended
                        ? 'bg-primary hover:bg-primary-container text-on-primary shadow-xs'
                        : 'bg-surface-container-lowest hover:bg-surface-container text-primary border border-primary/30'
                    }`}
                  >
                    <span className="material-symbols-outlined text-base">
                      {isCloningAiDeload ? 'sync' : 'content_copy'}
                    </span>
                    <span>
                      {isCloningAiDeload
                        ? 'Clonando rutina de descarga...'
                        : 'Crear copia de Semana de Descarga'}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Muscle Volume Breakdown (Derived Dynamically) */}
          <div className="bg-surface-container-lowest rounded-2xl p-3.5 sm:p-space-lg shadow-xs border border-surface-container/50 flex flex-col gap-3 sm:gap-space-md">
            <div className="flex flex-col gap-2 pb-2 border-b border-surface-container/40">
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-col">
                  <h3 className="font-headline-sm text-headline-sm text-on-surface font-bold">
                    Volumen Semanal por Subgrupo
                  </h3>
                  <span className="hidden sm:block font-label-sm text-label-sm text-on-surface-variant">
                    Series efectivas planificadas por músculo específico
                  </span>
                </div>
                <span className="material-symbols-outlined text-lg text-primary">bar_chart</span>
              </div>

              <div className="flex items-center gap-1 p-1 bg-surface-container-low rounded-lg">
                <button
                  type="button"
                  onClick={() => setVolumeBreakdownMode('subgroup')}
                  className={`flex-1 min-h-[38px] sm:min-h-[34px] px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                    volumeBreakdownMode === 'subgroup'
                      ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  Subgrupos
                </button>
                <button
                  type="button"
                  onClick={() => setVolumeBreakdownMode('macro')}
                  className={`flex-1 min-h-[38px] sm:min-h-[34px] px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                    volumeBreakdownMode === 'macro'
                      ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  Macro-grupos
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-space-sm pt-space-xs">
              {volumeBreakdownMode === 'subgroup' ? (
                muscleBreakdown.bySubgroup.length === 0 ? (
                  <p className="text-xs text-on-surface-variant py-2">
                    Añade ejercicios a tu rutina para ver la distribución por subgrupo muscular.
                  </p>
                ) : (
                  muscleBreakdown.bySubgroup.map(m => {
                    const pct = Math.min(100, Math.round((m.current / m.max) * 100));
                    return (
                      <div key={m.key} className="flex flex-col gap-1">
                        <div className="flex items-center justify-between font-label-md text-label-md gap-2">
                          <span className="font-medium text-on-surface text-xs truncate">{m.name}</span>
                          <span className="font-code-data text-code-data tabular-nums text-on-surface-variant text-xs shrink-0">
                            <strong className="text-primary font-semibold">{m.current}</strong> / {m.max} s
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-sm bg-surface-container-low overflow-hidden">
                          <div
                            className="h-full bg-primary transition-all duration-300"
                            style={{ width: `${Math.max(4, pct)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                )
              ) : (
                muscleBreakdown.byMacro.map(m => {
                  const pct = Math.min(100, Math.round((m.current / m.max) * 100));
                  return (
                    <div key={m.key} className="flex flex-col gap-1">
                      <div className="flex items-center justify-between font-label-md text-label-md gap-2">
                        <span className="font-medium text-on-surface text-xs truncate">{m.name}</span>
                        <span className="font-code-data text-code-data tabular-nums text-on-surface-variant text-xs shrink-0">
                          <strong className="text-primary font-semibold">{m.current}</strong> / {m.max} s
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-sm bg-surface-container-low overflow-hidden">
                        <div
                          className="h-full bg-primary transition-all duration-300"
                          style={{ width: `${m.current > 0 ? Math.max(4, pct) : 0}%` }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="p-2.5 rounded-xl bg-surface-container-low text-on-surface-variant font-label-sm text-label-sm flex items-center gap-2 border-0 sm:border border-surface-container/40 text-xs">
              <span className="material-symbols-outlined text-sm text-primary shrink-0">check_circle</span>
              <span>Cálculo matemático derivado en tiempo real de los ejercicios asignados.</span>
            </div>
          </div>

          {/* Overload Rules Card */}
          <div className="bg-surface-container-lowest rounded-2xl p-3.5 sm:p-space-lg shadow-xs border border-surface-container/50 flex flex-col gap-3 sm:gap-space-md">
            <div className="flex items-center gap-space-xs pb-1 border-b border-surface-container/40">
              <span className="material-symbols-outlined text-primary text-xl">psychology</span>
              <h3 className="font-headline-sm text-headline-sm text-on-surface font-bold">
                Reglas Maestras de Sobrecarga
              </h3>
            </div>
            <div className="flex flex-col gap-space-sm text-on-surface-variant font-body-md text-body-md text-xs">
              <div className="flex items-start gap-space-xs p-2.5 sm:p-space-xs rounded-xl bg-surface-container-low border-0 sm:border border-surface-container/40">
                <span className="material-symbols-outlined text-base text-primary shrink-0 mt-0.5">add_circle</span>
                <div className="flex flex-col">
                  <span className="font-semibold text-on-surface text-label-md">Criterio de Aumento (+1.25 a +2.5 kg):</span>
                  <span>Solo cuando alcances el límite superior de reps en todas las series con un RIR ≥ 1 en la última serie.</span>
                </div>
              </div>

              <div className="flex items-start gap-space-xs p-2.5 sm:p-space-xs rounded-xl bg-surface-container-low border-0 sm:border border-surface-container/40">
                <span className="material-symbols-outlined text-base text-primary shrink-0 mt-0.5">published_with_changes</span>
                <div className="flex flex-col">
                  <span className="font-semibold text-on-surface text-label-md">Autorregulación Diaria:</span>
                  <span>Si el sueño o fatiga sitúan el RPE &gt; 9.5 prematuramente, reduce un 5% la carga de trabajo manteniendo técnica estricta.</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Modals */}
      {currentDay && (
        <AddExerciseToRoutineModal
          isOpen={isAddExerciseModalOpen}
          onClose={() => setIsAddExerciseModalOpen(false)}
          day={currentDay}
          onAddExercise={(exerciseId, config) => addExerciseToRoutineDay(activeRoutine.id, currentDay.id, exerciseId, config)}
        />
      )}

      {editingConfig && currentDay && (
        <EditRoutineExerciseModal
          isOpen={!!editingConfig}
          onClose={() => setEditingConfig(null)}
          config={editingConfig}
          onSave={updates => updateRoutineExerciseConfig(activeRoutine.id, currentDay.id, editingConfig.id, updates)}
          onDelete={() => removeExerciseFromRoutineDay(activeRoutine.id, currentDay.id, editingConfig.id)}
        />
      )}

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

      <RoutineBuilderModal
        isOpen={builderState.isOpen}
        onClose={() => setBuilderState({ isOpen: false, mode: 'create', routine: null })}
        mode={builderState.mode}
        initialRoutine={builderState.routine}
        onCreateRoutine={createCustomRoutine}
        onUpdateRoutine={updateWorkoutRoutine}
      />

      {/* Autoregulation Suggestion Modal (Increment 6G) */}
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

      {/* Deload Assistant Modal (Increment 6G) */}
      <DeloadAssistantModal
        isOpen={isDeloadModalOpen}
        onClose={() => setIsDeloadModalOpen(false)}
        activeRoutine={activeRoutine}
        onApplyDeload={handleApplyDeload}
        onShowToast={showToast}
      />
    </div>
  );
};
