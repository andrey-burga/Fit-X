import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useApp } from '../context/AppContext';
import { MobileActionMenu } from '../components/common/MobileActionMenu';
import {
  WorkoutSetType,
  LiveExerciseSession,
  ExecutedWorkout,
  formatMuscleSubgroupLabel,
  normalizeMuscleSubgroup,
} from '../types/workout';
import { calculateEpley1RM } from '../utils/workoutCalculations';
import { computeSessionElapsedSeconds } from '../utils/liveTimerUtils';
import {
  normalizeDecimalDraft,
  sanitizeDurationSeconds,
  sanitizeNumber,
} from '../utils/numberInput';
import {
  LastExerciseSetRecord,
  evaluateSetOverloadBadge,
  formatRoutineGoalLabel,
  getLastExerciseLift,
  getLastExerciseSetsByNumber,
  resolvePlannedExerciseDisplay,
} from '../utils/workoutHistoryHelpers';
import {
  computeExerciseNextTarget,
  computeWeeklySubgroupSetsMap,
} from '../services/progressionEngine';

import { useWakeLock } from '../hooks/useWakeLock';
import { triggerHaptic } from '../utils/haptics';

export const WorkoutLogView: React.FC = () => {
  const {
    navigate,
    activeLiveWorkout,
    isLiveSessionPaused,
    executedWorkoutsHistory,
    workoutHistory,
    commitLiveSet,
    addExtraLiveSet,
    applyLiveExerciseTarget,
    finishLiveWorkout,
    abandonLiveWorkout,
    hasRecoveredLiveSession,
    resumeRecoveredLiveSession,
    discardRecoveredLiveSession,
    toggleLiveSessionPause,
    startQuickLiveWorkout,
    startLiveWorkout,
    activeRoutine,
    restTimerSeconds,
    restTargetSeconds,
    adjustRestTimer,
    resetRestTimer,
    toggleRestTimer,
    skipRestTimer,
    dismissRestCompletedAlert,
    isRestTimerRunning,
    isRestCompletedAlert,
    isDemoMode,
    saveCompletedWorkoutOffline,
    pendingOfflineSetsCount,
    pendingOfflineWorkoutsCount,
    syncPendingOfflineSets,
  } = useApp();

  // Selected exercise within the active live workout
  const [selectedExerciseIndex, setSelectedExerciseIndex] = useState(0);

  // Active working set tactile input states
  const [currentWeight, setCurrentWeight] = useState<number>(75.0);
  const [currentReps, setCurrentReps] = useState<number>(8);
  const [weightInput, setWeightInput] = useState<string>(() => String(currentWeight));
  const [repsInput, setRepsInput] = useState<string>(() => String(currentReps));
  const [selectedRir, setSelectedRir] = useState<number>(2);
  const [selectedSetType, setSelectedSetType] = useState<WorkoutSetType>('effective');
  const [isSubmittingSet, setIsSubmittingSet] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [isSyncingOffline, setIsSyncingOffline] = useState(false);
  const [copiedSetId, setCopiedSetId] = useState<string | null>(null);
  const [appliedTargetKey, setAppliedTargetKey] = useState<string | null>(null);

  // Elapsed Session Timer (derived from absolute timestamps)
  const [sessionSeconds, setSessionSeconds] = useState<number>(() =>
    computeSessionElapsedSeconds(activeLiveWorkout)
  );

  // Automatic Screen Wake Lock during active workout ("Pantalla activa") with silent fallback
  const [keepScreenAwake, setKeepScreenAwake] = useState<boolean>(true);
  const { isSupported: isWakeLockSupported, isActive: isWakeLockActive } = useWakeLock(
    Boolean(activeLiveWorkout) && keepScreenAwake
  );

  // Collapsible cards & Modals
  const [expandedExerciseIndex, setExpandedExerciseIndex] = useState<number | null>(null);
  const [isFinishModalOpen, setIsFinishModalOpen] = useState(false);
  const [isAbandonModalOpen, setIsAbandonModalOpen] = useState(false);
  const [postWorkoutNotes, setPostWorkoutNotes] = useState('');
  const [postWorkoutRpe, setPostWorkoutRpe] = useState(8.5);

  // History inspection & filter
  const [selectedHistoricalWorkout, setSelectedHistoricalWorkout] = useState<ExecutedWorkout | null>(null);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'completed' | 'abandoned'>('all');

  // Quick 1RM Calculator State
  const [calcWeight, setCalcWeight] = useState(75);
  const [calcWeightInput, setCalcWeightInput] = useState(() => String(75));
  const [calcReps, setCalcReps] = useState(7);
  const [calcRepsInput, setCalcRepsInput] = useState(() => String(7));

  // Suggest the next training day based on the last completed session for activeRoutine
  const suggestedDayId = useMemo(() => {
    if (!activeRoutine || activeRoutine.days.length === 0) return null;
    const nonRestDays = activeRoutine.days.filter(d => !d.isRestDay);
    const lastForRoutine = executedWorkoutsHistory.find(
      w => w.routineId === activeRoutine.id && w.status === 'completed'
    );
    if (lastForRoutine) {
      const lastIdx = activeRoutine.days.findIndex(
        d => d.id === lastForRoutine.routineDayId || d.name === lastForRoutine.routineDayName
      );
      if (lastIdx >= 0) {
        for (let offset = 1; offset <= activeRoutine.days.length; offset++) {
          const candidate = activeRoutine.days[(lastIdx + offset) % activeRoutine.days.length];
          if (!candidate.isRestDay && candidate.exercises.length > 0) {
            return candidate.id;
          }
        }
      }
    }
    return (nonRestDays.find(d => d.exercises.length > 0) || nonRestDays[0] || activeRoutine.days[0]).id;
  }, [activeRoutine, executedWorkoutsHistory]);

  const [selectedDayId, setSelectedDayId] = useState<string | null>(suggestedDayId);

  useEffect(() => {
    if (!activeRoutine || activeRoutine.days.length === 0) {
      setSelectedDayId(null);
      return;
    }
    if (!selectedDayId || !activeRoutine.days.some(d => d.id === selectedDayId)) {
      setSelectedDayId(suggestedDayId);
    }
  }, [activeRoutine, selectedDayId, suggestedDayId]);

  const selectedRoutineDay = useMemo(() => {
    if (!activeRoutine || activeRoutine.days.length === 0) return null;
    return (
      activeRoutine.days.find(d => d.id === selectedDayId) ||
      activeRoutine.days.find(d => d.id === suggestedDayId) ||
      activeRoutine.days[0]
    );
  }, [activeRoutine, selectedDayId, suggestedDayId]);

  // Dynamic active exercise
  const currentExercise: LiveExerciseSession | null = useMemo(() => {
    if (!activeLiveWorkout || activeLiveWorkout.exercisesSnapshot.length === 0) return null;
    return activeLiveWorkout.exercisesSnapshot[selectedExerciseIndex] || activeLiveWorkout.exercisesSnapshot[0];
  }, [activeLiveWorkout, selectedExerciseIndex]);

  // Real last lifted weight & reps for the current active exercise
  const liveLastLift = useMemo(() => {
    if (!currentExercise) return null;
    return getLastExerciseLift(
      currentExercise.exerciseId,
      currentExercise.exerciseName,
      executedWorkoutsHistory,
      workoutHistory,
      activeLiveWorkout?.id
    );
  }, [currentExercise, executedWorkoutsHistory, workoutHistory, activeLiveWorkout?.id]);

  // Per-set previous session benchmark (Serie 1, Serie 2, ...) for progressive overload
  const liveLastSetsSummary = useMemo(() => {
    if (!currentExercise) return null;
    return getLastExerciseSetsByNumber(
      currentExercise.exerciseId,
      currentExercise.exerciseName,
      executedWorkoutsHistory,
      workoutHistory,
      activeLiveWorkout?.id
    );
  }, [currentExercise, executedWorkoutsHistory, workoutHistory, activeLiveWorkout?.id]);

  // Next incomplete set for current exercise
  const nextIncompleteSet = useMemo(() => {
    if (!currentExercise) return null;
    return currentExercise.sets.find(s => !s.completed) || null;
  }, [currentExercise]);

  const nextSetPrevRecord = useMemo(() => {
    if (!nextIncompleteSet || !liveLastSetsSummary) return undefined;
    return liveLastSetsSummary.setsByNumber[nextIncompleteSet.setNumber];
  }, [nextIncompleteSet, liveLastSetsSummary]);

  const weeklySubgroupSets = useMemo(
    () => computeWeeklySubgroupSetsMap(executedWorkoutsHistory),
    [executedWorkoutsHistory]
  );

  const currentExerciseProgression = useMemo(() => {
    if (!currentExercise) return null;
    const subgroup = normalizeMuscleSubgroup(
      currentExercise.muscleGroup,
      currentExercise.exerciseName
    );
    return computeExerciseNextTarget(
      currentExercise,
      {
        executedWorkouts: executedWorkoutsHistory,
        workoutHistory,
        excludeWorkoutId: activeLiveWorkout?.id,
      },
      weeklySubgroupSets[subgroup] || 0
    );
  }, [
    currentExercise,
    executedWorkoutsHistory,
    workoutHistory,
    activeLiveWorkout?.id,
    weeklySubgroupSets,
  ]);

  // Sync working inputs with next incomplete set target values when switching exercises or completing a set
  useEffect(() => {
    if (nextIncompleteSet) {
      const nextWeight =
        nextIncompleteSet.weightKg > 0
          ? sanitizeNumber(nextIncompleteSet.weightKg, 0, { min: 0, max: 1000, roundTo: 2 })
          : nextSetPrevRecord && nextSetPrevRecord.weightKg > 0
          ? sanitizeNumber(nextSetPrevRecord.weightKg, 0, { min: 0, max: 1000, roundTo: 2 })
          : liveLastLift && liveLastLift.weightKg > 0
          ? sanitizeNumber(liveLastLift.weightKg, 0, { min: 0, max: 1000, roundTo: 2 })
          : 0;
      setCurrentWeight(nextWeight);
      setWeightInput(String(nextWeight));

      if (nextIncompleteSet.reps > 0) {
        const safeReps = sanitizeNumber(nextIncompleteSet.reps, 1, { min: 1, max: 1000, integer: true });
        setCurrentReps(safeReps);
        setRepsInput(String(safeReps));
      } else if (nextIncompleteSet.targetRepsMin) {
        const safeReps = sanitizeNumber(nextIncompleteSet.targetRepsMin, 1, { min: 1, max: 1000, integer: true });
        setCurrentReps(safeReps);
        setRepsInput(String(safeReps));
      } else if (nextSetPrevRecord && nextSetPrevRecord.reps > 0) {
        const safeReps = sanitizeNumber(nextSetPrevRecord.reps, 1, { min: 1, max: 1000, integer: true });
        setCurrentReps(safeReps);
        setRepsInput(String(safeReps));
      }
      if (nextIncompleteSet.targetRir !== undefined) {
        setSelectedRir(sanitizeNumber(nextIncompleteSet.targetRir, 2, { min: 0, max: 10, roundTo: 1 }));
      }
      setSelectedSetType(nextIncompleteSet.type || 'effective');
    }
  }, [nextIncompleteSet, selectedExerciseIndex, liveLastLift, nextSetPrevRecord]);

  // Sync elapsed session timer from absolute timestamps + immediate resync on unlock/focus
  const syncSessionSeconds = useCallback(() => {
    if (!activeLiveWorkout) {
      setSessionSeconds(0);
      return;
    }
    const elapsed = computeSessionElapsedSeconds(activeLiveWorkout);
    setSessionSeconds(prev => (prev === elapsed ? prev : elapsed));
  }, [activeLiveWorkout]);

  useEffect(() => {
    syncSessionSeconds();
    if (!activeLiveWorkout) return;

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncSessionSeconds();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', syncSessionSeconds);
    window.addEventListener('pageshow', syncSessionSeconds);

    let interval: ReturnType<typeof setInterval> | undefined;
    if (!isLiveSessionPaused) {
      interval = setInterval(syncSessionSeconds, 500);
    }

    return () => {
      if (interval) clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', syncSessionSeconds);
      window.removeEventListener('pageshow', syncSessionSeconds);
    };
  }, [activeLiveWorkout, isLiveSessionPaused, syncSessionSeconds]);

  // Screen Wake Lock lifecycle is handled automatically by useWakeLock(Boolean(activeLiveWorkout) && keepScreenAwake)

  const formatTime = (secs: number) => {
    const safeSecs = Math.max(0, Math.floor(secs));
    const h = Math.floor(safeSecs / 3600);
    const m = Math.floor((safeSecs % 3600) / 60);
    const s = safeSecs % 60;
    if (h > 0) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  // Rest Timer progress circle (aligned with active rest target duration, 90s fallback)
  const defaultExerciseRest = currentExercise?.restSeconds || 90;
  const maxRest = Math.max(1, restTargetSeconds || defaultExerciseRest);
  const circumference = 175.929;
  const strokeOffset = circumference - (Math.min(maxRest, restTimerSeconds) / maxRest) * circumference;

  // Real-time overload evaluation for the active working set
  const liveWorkingOverloadBadge = useMemo(() => {
    if (!nextIncompleteSet) return null;
    return evaluateSetOverloadBadge(
      currentWeight,
      currentReps,
      nextSetPrevRecord,
      liveLastSetsSummary,
      selectedSetType
    );
  }, [nextIncompleteSet, currentWeight, currentReps, nextSetPrevRecord, liveLastSetsSummary, selectedSetType]);

  // Real-time Epley 1RM calculation for the quick calculator
  const epleyCalcResult = useMemo(() => {
    return calculateEpley1RM(calcWeight, calcReps);
  }, [calcWeight, calcReps]);

  const updateWeightValue = (nextVal: number) => {
    const safe = sanitizeNumber(nextVal, 0, { min: 0, max: 1000, roundTo: 2 });
    setCurrentWeight(safe);
    setWeightInput(String(safe));
  };

  const updateRepsValue = (nextVal: number) => {
    const safe = sanitizeNumber(nextVal, 1, { min: 1, max: 1000, integer: true });
    setCurrentReps(safe);
    setRepsInput(String(safe));
  };

  const handleCopyPreviousSet = (prev: LastExerciseSetRecord, setId: string) => {
    updateWeightValue(prev.weightKg);
    updateRepsValue(prev.reps);
    triggerHaptic('light');
    setCopiedSetId(setId);
    window.setTimeout(() => {
      setCopiedSetId(curr => (curr === setId ? null : curr));
    }, 1400);
  };

  const handleApplySuggestedTarget = () => {
    if (!currentExercise || !currentExerciseProgression) return;
    applyLiveExerciseTarget(
      selectedExerciseIndex,
      currentExerciseProgression.suggestedWeightKg,
      currentExerciseProgression.suggestedReps,
      currentExerciseProgression.actionType === 'reduce_fatigue'
        ? currentExerciseProgression.suggestedSets
        : undefined
    );
    if (currentExerciseProgression.suggestedWeightKg !== null) {
      updateWeightValue(currentExerciseProgression.suggestedWeightKg);
    }
    updateRepsValue(currentExerciseProgression.suggestedReps);
    triggerHaptic('light');
    const key = currentExercise.configId || currentExercise.exerciseId;
    setAppliedTargetKey(key);
    window.setTimeout(() => {
      setAppliedTargetKey(curr => (curr === key ? null : curr));
    }, 1600);
  };

  // Handle set commitment
  const handleCommitCurrentSet = async () => {
    if (!activeLiveWorkout || isSubmittingSet || !currentExercise) return;
    setIsSubmittingSet(true);
    try {
      const safeWeight = sanitizeNumber(weightInput || currentWeight, 0, { min: 0, max: 1000, roundTo: 2 });
      const safeReps = sanitizeNumber(repsInput || currentReps, 1, { min: 0, max: 1000, integer: true });
      const safeRir = sanitizeNumber(selectedRir, 2, { min: 0, max: 10, roundTo: 1 });
      setCurrentWeight(safeWeight);
      setWeightInput(String(safeWeight));
      setCurrentReps(safeReps);
      setRepsInput(String(safeReps));
      await commitLiveSet(
        selectedExerciseIndex,
        safeWeight,
        safeReps,
        safeRir,
        selectedSetType
      );
      triggerHaptic('medium');
    } finally {
      setIsSubmittingSet(false);
    }
  };

  // Handle session finalization
  const handleConfirmFinish = async () => {
    if (isSubmittingSet) return;
    setIsSubmittingSet(true);
    setFinishError(null);
    try {
      const authoritativeElapsed = sanitizeDurationSeconds(
        computeSessionElapsedSeconds(activeLiveWorkout),
        1,
        86400
      );
      const safeRpe = sanitizeNumber(postWorkoutRpe, 8.5, { min: 1, max: 10, roundTo: 1 });
      const safeNotes = String(postWorkoutNotes ?? '').slice(0, 2000);
      const result = await finishLiveWorkout(safeNotes, safeRpe, authoritativeElapsed);
      if (result.success) {
        setFinishError(null);
        setKeepScreenAwake(true);
        setIsFinishModalOpen(false);
        navigate('progreso-del-entrenamiento');
      } else {
        setFinishError(
          result.error || 'Error al registrar la finalización en la nube. Verifica tu conexión o guarda en el dispositivo.'
        );
      }
    } finally {
      setIsSubmittingSet(false);
    }
  };

  const handleSaveOfflineAndClose = () => {
    const authoritativeElapsed = sanitizeDurationSeconds(
      computeSessionElapsedSeconds(activeLiveWorkout),
      1,
      86400
    );
    const safeRpe = sanitizeNumber(postWorkoutRpe, 8.5, { min: 1, max: 10, roundTo: 1 });
    const safeNotes = String(postWorkoutNotes ?? '').slice(0, 2000);
    const saved = saveCompletedWorkoutOffline(safeNotes, safeRpe, authoritativeElapsed);
    if (saved.success) {
      setFinishError(null);
      setKeepScreenAwake(true);
      setIsFinishModalOpen(false);
    } else if (saved.error) {
      setFinishError(saved.error);
    }
  };

  const handleManualOfflineSync = async () => {
    if (isSyncingOffline) return;
    setIsSyncingOffline(true);
    try {
      await syncPendingOfflineSets();
    } finally {
      setIsSyncingOffline(false);
    }
  };

  // If NO live workout session is in progress, show launcher & recent telemetry
  if (!activeLiveWorkout) {
    const totalPendingSyncItems = pendingOfflineWorkoutsCount + pendingOfflineSetsCount;
    return (
      <div className="flex flex-col w-full animate-in fade-in duration-150 pb-20 p-3.5 sm:p-gutter-desktop max-w-[1400px] mx-auto gap-3.5 sm:gap-space-lg overflow-x-hidden">
        {/* Offline Pending Sync Banner */}
        {!isDemoMode && totalPendingSyncItems > 0 && (
          <div className="w-full bg-amber-500/10 border border-amber-500/30 rounded-2xl p-space-md flex flex-col sm:flex-row sm:items-center justify-between gap-space-md">
            <div className="flex items-center gap-3">
              <span className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-600 flex items-center justify-center material-symbols-outlined text-xl shrink-0">
                cloud_upload
              </span>
              <div className="flex flex-col">
                <span className="font-headline-sm text-headline-sm font-bold text-on-surface">
                  Respaldos locales pendientes de sincronización
                </span>
                <span className="font-body-md text-body-md text-secondary text-sm">
                  Tienes{' '}
                  {pendingOfflineWorkoutsCount > 0 ? `${pendingOfflineWorkoutsCount} entrenamiento(s)` : ''}
                  {pendingOfflineWorkoutsCount > 0 && pendingOfflineSetsCount > 0 ? ' y ' : ''}
                  {pendingOfflineSetsCount > 0 ? `${pendingOfflineSetsCount} serie(s)` : ''}{' '}
                  guardados en este dispositivo esperando conexión estable.
                </span>
              </div>
            </div>
            <button
              type="button"
              disabled={isSyncingOffline}
              onClick={handleManualOfflineSync}
              className="px-4 py-2 rounded-xl bg-primary text-on-primary hover:bg-primary-container font-label-md text-sm font-bold shadow-xs transition-all cursor-pointer flex items-center gap-1.5 shrink-0 disabled:opacity-50"
            >
              <span className={`material-symbols-outlined text-base ${isSyncingOffline ? 'animate-spin' : ''}`}>
                sync
              </span>
              <span>{isSyncingOffline ? 'Sincronizando...' : 'Sincronizar ahora'}</span>
            </button>
          </div>
        )}

        {/* Recovery Alert Banner if a saved session was detected */}
        {hasRecoveredLiveSession && (
          <div className="w-full bg-primary/10 border border-primary/30 rounded-2xl p-space-md flex flex-col sm:flex-row sm:items-center justify-between gap-space-md">
            <div className="flex items-center gap-3">
              <span className="w-10 h-10 rounded-xl bg-primary text-on-primary flex items-center justify-center material-symbols-outlined text-xl shrink-0">
                restore
              </span>
              <div className="flex flex-col">
                <span className="font-headline-sm text-headline-sm font-bold text-on-surface">
                  Sesión en vivo previa detectada
                </span>
                <span className="font-body-md text-body-md text-secondary text-sm">
                  Tienes un entrenamiento guardado en memoria local. Puedes reanudarlo exactamente donde lo dejaste.
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={discardRecoveredLiveSession}
                className="px-4 py-2 rounded-xl bg-surface-container-low text-secondary hover:text-on-surface font-label-md text-sm transition-colors cursor-pointer"
              >
                Descartar
              </button>
              <button
                type="button"
                onClick={resumeRecoveredLiveSession}
                className="px-4 py-2 rounded-xl bg-primary text-on-primary hover:bg-primary-container font-label-md text-sm font-bold shadow-xs transition-all cursor-pointer flex items-center gap-1.5"
              >
                <span className="material-symbols-outlined text-base">play_arrow</span>
                <span>Reanudar Sesión</span>
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-space-xs">
          <div className="hidden sm:flex items-center gap-space-xs flex-wrap">
            <span className="inline-flex items-center gap-1.5 px-space-sm py-1 rounded-full bg-primary/10 text-primary font-label-sm text-label-sm tracking-wider uppercase font-semibold">
              Registro de Entrenamiento en Vivo
            </span>
            <span className="text-secondary font-label-sm text-label-sm flex items-center gap-1">
              <span className="material-symbols-outlined text-sm text-primary">cloud_done</span>
              {isDemoMode ? 'Persistencia local aislada' : 'Cuenta sincronizada'}
            </span>
          </div>
          <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight mt-0.5 sm:mt-1 font-semibold">
            Ejecución de Sesión de Entrenamiento
          </h1>
          <p className="hidden sm:block font-body-md text-body-md text-secondary max-w-3xl">
            Registra cada serie efectiva, sobrecarga progresiva, RIR auditado y control de descanso segundo a segundo.
          </p>
        </div>

        {/* Active Routine Launcher + Secondary Options */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-space-md mt-1 sm:mt-2 items-start">
          {/* Active Routine Day Selector & Exercise Preview (8 Cols) */}
          <div className="lg:col-span-8 bg-surface-container-lowest p-3.5 sm:p-space-lg rounded-2xl shadow-xs border border-surface-container flex flex-col gap-3 sm:gap-space-md">
            {activeRoutine && activeRoutine.days.length > 0 && selectedRoutineDay ? (
              <>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 pb-3 border-b border-surface-container/60">
                  <div className="flex flex-col gap-1">
                    <div className="hidden sm:flex items-center gap-2 flex-wrap">
                      <span className="px-2.5 py-0.5 rounded-md bg-primary/10 text-primary font-bold text-[11px] uppercase tracking-wider">
                        Rutina Activa
                      </span>
                      <span className="text-xs text-secondary font-medium">
                        {formatRoutineGoalLabel(activeRoutine.goal)} · {activeRoutine.frequencyDays} días/sem
                      </span>
                    </div>
                    <h2 className="font-headline-md text-headline-md font-bold text-on-surface">
                      {activeRoutine.name}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('rutina-de-entrenamiento')}
                    className="min-h-10 sm:min-h-0 px-3.5 py-2 rounded-xl bg-surface-container-low hover:bg-surface-container text-primary font-label-md text-xs font-bold border border-surface-container transition-colors flex items-center gap-1.5 self-start sm:self-auto cursor-pointer shrink-0"
                  >
                    <span className="material-symbols-outlined text-base">swap_horiz</span>
                    <span>Cambiar / Editar Rutina</span>
                  </button>
                </div>

                {/* Day Selector Tabs */}
                <div className="flex flex-col gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-secondary">
                    Selecciona el día de entrenamiento a ejecutar
                  </span>
                  <div className="flex flex-nowrap overflow-x-auto no-scrollbar gap-2 pb-0.5 sm:grid sm:grid-cols-3 xl:grid-cols-4">
                    {activeRoutine.days.map(day => {
                      const isSelected = day.id === selectedRoutineDay.id;
                      const isSuggested = day.id === suggestedDayId && !day.isRestDay;
                      return (
                        <button
                          key={day.id}
                          type="button"
                          onClick={() => setSelectedDayId(day.id)}
                          className={`min-w-[165px] shrink-0 sm:min-w-0 p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col gap-1 min-h-[56px] ${
                            isSelected
                              ? 'border-primary bg-primary/8 shadow-xs'
                              : 'border-surface-container bg-surface-container-low/60 hover:bg-surface-container-low'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className={`text-xs font-bold truncate ${
                                isSelected ? 'text-primary' : 'text-on-surface'
                              }`}
                            >
                              {day.shortName || day.name}
                            </span>
                            {isSuggested && (
                              <span className="text-[10px] font-bold uppercase tracking-wider text-primary">
                                Siguiente
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-secondary truncate">
                            {day.isRestDay
                              ? 'Día de descanso'
                              : `${day.exercises.length} ej. · ${day.exercises.reduce((acc, e) => acc + e.sets, 0)} series`}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Selected Day Preview */}
                <div className="bg-surface-container-low/60 rounded-xl border border-surface-container/70 p-space-md flex flex-col gap-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h3 className="font-headline-sm text-base font-bold text-on-surface">
                        {selectedRoutineDay.name}
                        {selectedRoutineDay.dayOfWeek ? ` (${selectedRoutineDay.dayOfWeek})` : ''}
                      </h3>
                      <p className="text-xs text-secondary">
                        {selectedRoutineDay.focusDescription || 'Sesión estructurada según tu rutina activa'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-xs font-code-data tabular-nums text-secondary shrink-0">
                      <span>{selectedRoutineDay.exercises.length} ejercicios</span>
                      <span>·</span>
                      <span>
                        {selectedRoutineDay.exercises.reduce((acc, e) => acc + e.sets, 0)} series objetivo
                      </span>
                    </div>
                  </div>

                  {selectedRoutineDay.isRestDay || selectedRoutineDay.exercises.length === 0 ? (
                    <div className="p-4 rounded-xl bg-surface-container-lowest border border-surface-container text-center flex flex-col items-center gap-1.5">
                      <span className="material-symbols-outlined text-2xl text-secondary">self_improvement</span>
                      <p className="text-sm font-semibold text-on-surface">
                        {selectedRoutineDay.isRestDay
                          ? 'Día de descanso programado'
                          : 'Este día aún no tiene ejercicios asignados'}
                      </p>
                      <p className="text-xs text-secondary max-w-md">
                        Elige otro día de tu rutina arriba, edita la rutina para añadir ejercicios o inicia una sesión libre.
                      </p>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2 max-h-[340px] overflow-y-auto pr-1">
                      {selectedRoutineDay.exercises.map((cfg, idx) => {
                        const display = resolvePlannedExerciseDisplay(cfg);
                        const lastLift = getLastExerciseLift(
                          cfg.exerciseId,
                          display.name,
                          executedWorkoutsHistory,
                          workoutHistory
                        );
                        return (
                          <div
                            key={cfg.id || idx}
                            className="bg-surface-container-lowest rounded-xl p-3 border border-surface-container/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              <span className="w-6 h-6 rounded-lg bg-primary/10 text-primary font-code-data text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                                {idx + 1}
                              </span>
                              <div className="flex flex-col min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-semibold text-sm text-on-surface truncate">
                                    {display.name}
                                  </span>
                                  <span className="text-[11px] text-secondary font-medium">
                                    · {formatMuscleSubgroupLabel(display.muscleGroup, display.name)}
                                  </span>
                                  {display.isCustom && (
                                    <span className="text-[10px] font-bold uppercase text-primary bg-primary/10 px-1.5 py-0.5 rounded">
                                      Personalizado
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 flex-wrap text-xs text-secondary font-code-data tabular-nums mt-0.5">
                                  <span className="font-semibold text-on-surface">
                                    {cfg.sets} × {cfg.repsMin}
                                    {cfg.repsMax !== cfg.repsMin ? `-${cfg.repsMax}` : ''} reps
                                  </span>
                                  <span>· RIR {cfg.targetRir}</span>
                                  {cfg.targetWeightKg && cfg.targetWeightKg > 0 ? (
                                    <span className="text-primary font-semibold">· Meta {cfg.targetWeightKg} kg</span>
                                  ) : null}
                                  <span>· Desc. {cfg.restSeconds}s</span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 bg-surface-container-low px-2.5 py-1.5 rounded-lg border border-surface-container/60 shrink-0 self-start sm:self-center">
                              <span className="material-symbols-outlined text-sm text-primary">history</span>
                              <div className="flex flex-col leading-tight">
                                <span className="text-[10px] uppercase tracking-wider text-secondary font-semibold">
                                  Último registro
                                </span>
                                <span className="text-xs font-code-data font-bold text-on-surface tabular-nums">
                                  {lastLift
                                    ? `${lastLift.label}${lastLift.formattedDate ? ` (${lastLift.formattedDate})` : ''}`
                                    : 'Sin historial previo'}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={selectedRoutineDay.exercises.length === 0}
                  onClick={() => startLiveWorkout(activeRoutine, selectedRoutineDay)}
                  className="w-full min-h-12 py-3.5 px-5 rounded-xl bg-primary hover:bg-primary-container disabled:opacity-50 disabled:cursor-not-allowed text-on-primary font-label-md text-sm font-bold shadow-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-lg">play_circle</span>
                  <span>Iniciar Entrenamiento: {selectedRoutineDay.shortName || selectedRoutineDay.name}</span>
                </button>
              </>
            ) : (
              <div className="py-8 px-4 text-center flex flex-col items-center gap-3">
                <span className="material-symbols-outlined text-4xl text-primary">event_note</span>
                <h3 className="font-headline-md text-lg font-bold text-on-surface">
                  No tienes una rutina activa seleccionada
                </h3>
                <p className="text-sm text-secondary max-w-md">
                  Crea una rutina desde cero o clona una plantilla base en Mis Rutinas para cargar automáticamente tus días, ejercicios y objetivos aquí.
                </p>
                <button
                  type="button"
                  onClick={() => navigate('rutina-de-entrenamiento')}
                  className="min-h-11 px-5 py-2.5 rounded-xl bg-primary text-on-primary font-bold text-sm cursor-pointer flex items-center gap-2"
                >
                  <span className="material-symbols-outlined text-base">tune</span>
                  <span>Ir a Mis Rutinas</span>
                </button>
              </div>
            )}
          </div>

          {/* Right Column: Quick Free Workout + Routines Manager Shortcut (4 Cols) */}
          <div className="lg:col-span-4 flex flex-col gap-3.5 sm:gap-space-md">
            <div className="bg-surface-container-lowest p-3.5 sm:p-space-lg rounded-2xl shadow-xs border border-surface-container flex flex-col justify-between gap-3 sm:gap-space-md hover:border-primary/50 transition-all">
              <div className="flex flex-col gap-space-xs">
                <span className="hidden sm:inline-block px-2.5 py-1 rounded-md bg-secondary-container text-on-secondary-container font-bold text-[11px] uppercase tracking-wider w-max">
                  Entrenamiento Libre
                </span>
                <h3 className="font-headline-md text-headline-md font-bold text-on-surface mt-0.5 sm:mt-1">
                  Sesión Rápida de Gimnasio
                </h3>
                <p className="hidden sm:block font-body-md text-sm text-secondary">
                  Lanza una sesión sin plantilla previa con levantamientos básicos (Press Banca, Remo con Barra, Press Militar).
                </p>
                <div className="flex items-center gap-2 text-xs text-secondary mt-1 sm:mt-2 font-code-data">
                  <span>3 Ejercicios Base</span>
                  <span>·</span>
                  <span>Registro táctil libre</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => startQuickLiveWorkout('Entrenamiento Rápido')}
                className="w-full min-h-11 py-3 px-4 rounded-xl bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-label-md text-sm font-bold shadow-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <span className="material-symbols-outlined text-lg">bolt</span>
                <span>Iniciar Sesión Libre</span>
              </button>
            </div>

            <div className="bg-surface-container-lowest p-3.5 sm:p-space-lg rounded-2xl shadow-xs border border-surface-container flex flex-col justify-between gap-3 sm:gap-space-md hover:border-primary/50 transition-all">
              <div className="flex flex-col gap-space-xs">
                <span className="hidden sm:inline-block px-2.5 py-1 rounded-md bg-surface-container text-on-surface-variant font-bold text-[11px] uppercase tracking-wider w-max">
                  Planificador
                </span>
                <h3 className="font-headline-md text-headline-md font-bold text-on-surface mt-0.5 sm:mt-1">
                  Mis Rutinas Personalizadas
                </h3>
                <p className="hidden sm:block font-body-md text-sm text-secondary">
                  Crea rutinas desde cero, clona plantillas base y ajusta series, rangos de repeticiones, RIR y ejercicios propios.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('rutina-de-entrenamiento')}
                className="w-full min-h-11 py-3 px-4 rounded-xl bg-surface-container-low hover:bg-surface-container text-primary font-label-md text-sm font-bold shadow-xs transition-all flex items-center justify-center gap-2 cursor-pointer border border-surface-container"
              >
                <span className="material-symbols-outlined text-lg">tune</span>
                <span>Gestionar Mis Rutinas</span>
              </button>
            </div>
          </div>
        </div>

        {/* HISTORIAL DE SESIONES REGISTRADAS */}
        <section className="flex flex-col gap-3 sm:gap-space-md mt-2 sm:mt-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-space-sm pb-2 border-b border-surface-container/60">
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-primary text-xl">history</span>
                <h2 className="font-headline-md text-headline-md font-bold text-on-surface">
                  Historial de Sesiones Registradas
                </h2>
                <span className="px-2.5 py-0.5 rounded-md bg-surface-container text-on-surface-variant font-code-data text-xs font-semibold tabular-nums">
                  {executedWorkoutsHistory.length} registros
                </span>
              </div>
              <p className="hidden sm:block font-body-md text-xs text-secondary">
                Historial inmutable sincronizado en Neon DB: sesiones completadas, canceladas y telemetría de sobrecarga progresiva.
              </p>
            </div>

            {/* Filter Pills */}
            <div className="flex flex-nowrap items-center gap-1.5 bg-surface-container-low p-1 rounded-xl border border-surface-container/60 w-full sm:w-auto overflow-x-auto no-scrollbar shrink-0">
              <button
                type="button"
                onClick={() => setHistoryFilter('all')}
                className={`shrink-0 min-h-[38px] sm:min-h-0 px-3 py-1 rounded-lg text-xs font-label-md transition-all cursor-pointer whitespace-nowrap ${
                  historyFilter === 'all'
                    ? 'bg-surface-container-lowest text-primary font-bold shadow-xs'
                    : 'text-secondary hover:text-on-surface'
                }`}
              >
                Todas ({executedWorkoutsHistory.length})
              </button>
              <button
                type="button"
                onClick={() => setHistoryFilter('completed')}
                className={`shrink-0 min-h-[38px] sm:min-h-0 px-3 py-1 rounded-lg text-xs font-label-md transition-all cursor-pointer whitespace-nowrap ${
                  historyFilter === 'completed'
                    ? 'bg-surface-container-lowest text-primary font-bold shadow-xs'
                    : 'text-secondary hover:text-on-surface'
                }`}
              >
                Completadas ({executedWorkoutsHistory.filter(w => w.status === 'completed').length})
              </button>
              <button
                type="button"
                onClick={() => setHistoryFilter('abandoned')}
                className={`shrink-0 min-h-[38px] sm:min-h-0 px-3 py-1 rounded-lg text-xs font-label-md transition-all cursor-pointer whitespace-nowrap ${
                  historyFilter === 'abandoned'
                    ? 'bg-surface-container-lowest text-amber-500 font-bold shadow-xs'
                    : 'text-secondary hover:text-on-surface'
                }`}
              >
                Canceladas ({executedWorkoutsHistory.filter(w => w.status === 'abandoned').length})
              </button>
            </div>
          </div>

          {/* List or Empty State */}
          {executedWorkoutsHistory.length === 0 ? (
            <div className="bg-surface-container-lowest rounded-2xl p-8 border border-surface-container/60 text-center flex flex-col items-center gap-2">
              <span className="material-symbols-outlined text-4xl text-secondary">fitness_center</span>
              <h3 className="font-headline-sm text-headline-sm font-bold text-on-surface">
                Sin entrenamientos registrados en el historial
              </h3>
              <p className="font-body-md text-sm text-secondary max-w-md">
                Inicia una sesión desde tu rutina activa o el modo libre para registrar tus series, tonelaje y RIR con trazabilidad completa.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-space-md">
              {executedWorkoutsHistory
                .filter(w => (historyFilter === 'all' ? true : w.status === historyFilter))
                .map(workout => {
                  const isCompleted = workout.status === 'completed';
                  const isAbandoned = workout.status === 'abandoned';
                  const startDate = new Date(workout.startedAt);
                  const formattedDate = startDate.toLocaleDateString('es-ES', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  });
                  const formattedTime = startDate.toLocaleTimeString('es-ES', {
                    hour: '2-digit',
                    minute: '2-digit',
                  });

                  return (
                    <div
                      key={workout.id}
                      className="bg-surface-container-lowest rounded-2xl p-space-md border border-surface-container/70 shadow-xs flex flex-col justify-between gap-space-md hover:border-primary/50 transition-all"
                    >
                      <div className="flex flex-col gap-space-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider ${
                              isCompleted
                                ? 'bg-primary/10 text-primary border border-primary/20'
                                : isAbandoned
                                ? 'bg-amber-500/10 text-amber-500 border border-amber-500/20'
                                : 'bg-blue-500/10 text-blue-500 border border-blue-500/20'
                            }`}
                          >
                            <span className="material-symbols-outlined text-xs">
                              {isCompleted ? 'check_circle' : isAbandoned ? 'cancel' : 'sync'}
                            </span>
                            <span>{isCompleted ? 'Completado' : isAbandoned ? 'Cancelado' : 'En Curso'}</span>
                          </span>

                          <span className="font-code-data text-xs text-secondary">
                            {formattedDate} • {formattedTime}
                          </span>
                        </div>

                        <h3 className="font-headline-md text-headline-md font-bold text-on-surface mt-1 truncate">
                          {workout.routineName}
                        </h3>
                        <p className="font-body-md text-xs text-secondary truncate">
                          {workout.routineDayName || 'Sesión periodizada'}
                        </p>

                        {/* Metric Strip */}
                        <div className="grid grid-cols-3 gap-2 mt-2 pt-2 border-t border-surface-container/40">
                          <div className="flex flex-col">
                            <span className="font-label-sm text-[10px] text-secondary uppercase font-semibold">
                              Tonelaje
                            </span>
                            <span className="font-code-data text-sm font-bold text-on-surface">
                              {workout.totalTonnageKg.toLocaleString()} kg
                            </span>
                          </div>
                          <div className="flex flex-col">
                            <span className="font-label-sm text-[10px] text-secondary uppercase font-semibold">
                              Series
                            </span>
                            <span className="font-code-data text-sm font-bold text-on-surface">
                              {workout.totalCompletedSets} / {workout.totalReps} r
                            </span>
                          </div>
                          <div className="flex flex-col">
                            <span className="font-label-sm text-[10px] text-secondary uppercase font-semibold">
                              Tiempo
                            </span>
                            <span className="font-code-data text-sm font-bold text-on-surface">
                              {Math.round((workout.durationSeconds || 0) / 60)} min
                            </span>
                          </div>
                        </div>

                        {workout.notes && (
                          <p className="font-body-md text-xs text-secondary italic line-clamp-2 mt-1 bg-surface-container-low p-2 rounded-lg">
                            &ldquo;{workout.notes}&rdquo;
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setSelectedHistoricalWorkout(workout)}
                        className="w-full py-2 px-3 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface font-label-md text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer border border-surface-container/60"
                      >
                        <span className="material-symbols-outlined text-sm text-primary">visibility</span>
                        <span>Ver Detalle de Sesión</span>
                      </button>
                    </div>
                  );
                })}
            </div>
          )}
        </section>

        {/* MODAL DE DETALLE DE SESIÓN HISTÓRICA */}
        {selectedHistoricalWorkout && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div className="bg-surface-container-lowest max-w-2xl w-full max-h-[calc(100dvh-1.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] sm:max-h-[90vh] rounded-2xl shadow-2xl border border-surface-container flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
              {/* Header */}
              <div className="p-space-lg border-b border-surface-container/60 flex items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider ${
                        selectedHistoricalWorkout.status === 'completed'
                          ? 'bg-primary/10 text-primary border border-primary/20'
                          : 'bg-amber-500/10 text-amber-500 border border-amber-500/20'
                      }`}
                    >
                      <span className="material-symbols-outlined text-xs">
                        {selectedHistoricalWorkout.status === 'completed' ? 'check_circle' : 'cancel'}
                      </span>
                      <span>
                        {selectedHistoricalWorkout.status === 'completed' ? 'Sesión Completada' : 'Sesión Cancelada'}
                      </span>
                    </span>
                    <span className="font-code-data text-xs text-secondary">
                      ID: {selectedHistoricalWorkout.id}
                    </span>
                  </div>
                  <h3 className="font-headline-md text-headline-md font-bold text-on-surface mt-1">
                    {selectedHistoricalWorkout.routineName}: {selectedHistoricalWorkout.routineDayName}
                  </h3>
                  <span className="font-body-md text-xs text-secondary">
                    Iniciada:{' '}
                    {new Date(selectedHistoricalWorkout.startedAt).toLocaleString('es-ES', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedHistoricalWorkout(null)}
                  className="w-8 h-8 rounded-full bg-surface-container-low hover:bg-surface-container text-secondary hover:text-on-surface flex items-center justify-center cursor-pointer transition-colors"
                >
                  <span className="material-symbols-outlined text-base">close</span>
                </button>
              </div>

              {/* Invariant Banner */}
              <div className="bg-surface-container px-space-lg py-2 flex items-center gap-2 text-xs text-secondary border-b border-surface-container/60">
                <span className="material-symbols-outlined text-primary text-sm">lock</span>
                <span>
                  Registro histórico inmutable en Neon DB. No modificable ni eliminable desde el cliente.
                </span>
              </div>

              {/* Metrics Strip */}
              <div className="grid grid-cols-4 gap-2 p-space-md bg-surface-container-low border-b border-surface-container/60">
                <div className="flex flex-col text-center">
                  <span className="text-[10px] uppercase font-semibold text-secondary">Tonelaje</span>
                  <span className="font-code-data font-bold text-on-surface text-sm">
                    {selectedHistoricalWorkout.totalTonnageKg.toLocaleString()} kg
                  </span>
                </div>
                <div className="flex flex-col text-center">
                  <span className="text-[10px] uppercase font-semibold text-secondary">Series / Reps</span>
                  <span className="font-code-data font-bold text-on-surface text-sm">
                    {selectedHistoricalWorkout.totalCompletedSets} s • {selectedHistoricalWorkout.totalReps} r
                  </span>
                </div>
                <div className="flex flex-col text-center">
                  <span className="text-[10px] uppercase font-semibold text-secondary">RIR Promedio</span>
                  <span className="font-code-data font-bold text-on-surface text-sm">
                    {selectedHistoricalWorkout.averageRir != null && selectedHistoricalWorkout.averageRir > 0
                      ? selectedHistoricalWorkout.averageRir.toFixed(1)
                      : '—'}
                  </span>
                </div>
                <div className="flex flex-col text-center">
                  <span className="text-[10px] uppercase font-semibold text-secondary">Duración</span>
                  <span className="font-code-data font-bold text-on-surface text-sm">
                    {Math.round((selectedHistoricalWorkout.durationSeconds || 0) / 60)} min
                  </span>
                </div>
              </div>

              {/* Body: Exercises & Sets */}
              <div className="p-space-lg overflow-y-auto flex flex-col gap-space-md">
                {selectedHistoricalWorkout.exercisesSnapshot.map((ex, exIdx) => {
                  const completedSets = ex.sets.filter(s => s.completed);
                  return (
                    <div
                      key={ex.configId || exIdx}
                      className="bg-surface-container-low rounded-xl p-space-md border border-surface-container flex flex-col gap-space-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-headline-sm text-sm font-bold text-on-surface">
                          {ex.exerciseName}
                        </span>
                        <span className="font-code-data text-xs text-secondary">
                          {completedSets.length} / {ex.sets.length} series
                        </span>
                      </div>

                      {completedSets.length === 0 ? (
                        <span className="text-xs text-secondary italic">Sin series completadas en este ejercicio</span>
                      ) : (
                        <div className="flex flex-col gap-1 mt-1">
                          {completedSets.map((s, sIdx) => (
                            <div
                              key={s.id || sIdx}
                              className="flex items-center justify-between bg-surface-container-lowest px-3 py-1.5 rounded-lg text-xs font-code-data"
                            >
                              <span className="font-bold text-primary">
                                Serie {s.setNumber}{' '}
                                {s.type === 'warmup' && <span className="text-secondary font-normal">(Aprox.)</span>}
                                {s.type === 'dropset' && <span className="text-amber-500 font-normal">(Drop)</span>}
                              </span>
                              <div className="flex items-center gap-3">
                                <span>{s.weightKg} kg × {s.reps} reps</span>
                                <span className="text-secondary">@ RIR {s.rir}</span>
                                {s.estimated1RM > 0 && (
                                  <span className="text-primary font-bold">1RM: {s.estimated1RM} kg</span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Footer */}
              <div className="p-space-md pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-space-md border-t border-surface-container/60 bg-surface-container-low flex justify-end">
                <button
                  type="button"
                  onClick={() => setSelectedHistoricalWorkout(null)}
                  className="px-5 py-2 rounded-xl bg-primary text-on-primary font-label-md text-sm font-bold shadow-xs cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ACTIVE LIVE WORKOUT VIEW
  const allCompletedSets = activeLiveWorkout.exercisesSnapshot.flatMap(ex => ex.sets.filter(s => s.completed));
  const totalPlannedSets = activeLiveWorkout.exercisesSnapshot.reduce((acc, ex) => acc + ex.sets.length, 0);
  const totalCompletedSets = allCompletedSets.length;
  const sessionTonnage = activeLiveWorkout.totalTonnageKg;
  const estimatedCaloriesBurned = Math.round(sessionTonnage * 0.02 + (sessionSeconds / 60) * 5);
  const showFloatingRestBar = isRestTimerRunning || restTimerSeconds > 0 || isRestCompletedAlert;
  const restProgressPct = Math.min(100, Math.max(0, Math.round((restTimerSeconds / maxRest) * 100)));

  return (
    <div
      className={`flex flex-col w-full overflow-x-hidden animate-in fade-in duration-150 ${
        showFloatingRestBar
          ? 'pb-[calc(11.5rem+env(safe-area-inset-bottom))] md:pb-28'
          : 'pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-8'
      }`}
    >
      {/* Top Gym Session Header */}
      <section className="w-full bg-surface-container-lowest px-3.5 sm:px-gutter-desktop py-3.5 sm:py-space-lg shadow-xs border-b border-surface-container/40">
        <div className="max-w-[1400px] mx-auto flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 sm:gap-space-lg">
          <div className="flex flex-col gap-space-xs">
            <div className="hidden sm:flex flex-wrap items-center gap-space-sm">
              <span className="inline-flex items-center gap-1.5 px-space-sm py-1 rounded-full bg-primary/10 text-primary font-label-sm text-label-sm tracking-wider uppercase font-semibold">
                Sesión en curso · {activeLiveWorkout.routineDayName}
              </span>
              <span className="text-secondary font-label-sm text-label-sm flex items-center gap-1">
                <span className="material-symbols-outlined text-sm text-primary">cloud_done</span>
                {isDemoMode ? 'Persistencia local aislada' : 'Cuenta sincronizada'}
              </span>
            </div>
            <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight mt-0.5 sm:mt-1 font-semibold">
              {activeLiveWorkout.routineName}: {activeLiveWorkout.routineDayName}
            </h1>
            <p className="hidden sm:block font-body-md text-body-md text-secondary max-w-2xl">
              Registro en tiempo real serie a serie, cálculo automático de volumen de tonelaje, RIR auditado y cronómetro de descanso integrado.
            </p>
            <div className="flex items-center gap-2.5 sm:gap-space-md text-on-surface-variant font-label-md text-label-md pt-0.5 sm:pt-1 flex-wrap">
              <span className="flex items-center gap-1 text-primary font-medium">
                <span className="material-symbols-outlined text-base">play_circle</span>
                Iniciado: {new Date(activeLiveWorkout.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
              <span className="text-outline-variant">•</span>
              <span className="flex items-center gap-1">
                <span className="material-symbols-outlined text-base">timer</span>
                Tiempo:{' '}
                <span className="font-semibold text-on-surface font-mono tabular-nums">
                  {formatTime(sessionSeconds)}
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={keepScreenAwake}
                onClick={() => setKeepScreenAwake(prev => !prev)}
                title={
                  !isWakeLockSupported
                    ? 'Tu navegador no soporta Wake Lock; el cronómetro se sincroniza automáticamente al desbloquear.'
                    : keepScreenAwake
                    ? 'Desactivar pantalla siempre encendida'
                    : 'Mantener pantalla activa durante el entrenamiento'
                }
                className={`sm:hidden inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ml-auto ${
                  keepScreenAwake
                    ? 'bg-primary/10 border-primary/35 text-primary'
                    : 'bg-surface-container-low border-surface-container text-secondary'
                }`}
              >
                <span className="material-symbols-outlined text-[15px]">
                  {keepScreenAwake ? 'stay_primary_portrait' : 'mobile_friendly'}
                </span>
                <span>Pantalla activa</span>
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isWakeLockActive
                      ? 'bg-emerald-500'
                      : keepScreenAwake
                      ? 'bg-amber-400'
                      : 'bg-outline-variant'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Mobile Primary Finish CTA + Overflow Menu (< sm) */}
          <div className="flex sm:hidden items-center gap-2 w-full">
            <button
              onClick={() => {
                syncSessionSeconds();
                setFinishError(null);
                setIsFinishModalOpen(true);
              }}
              className="flex-1 min-h-11 px-4 py-2.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary font-label-md text-label-md font-semibold transition-all flex items-center justify-center gap-space-xs shadow-sm cursor-pointer whitespace-nowrap"
              type="button"
            >
              <span className="material-symbols-outlined text-base">check_circle</span>
              <span>Finalizar Entrenamiento</span>
            </button>
            <MobileActionMenu
              ariaLabel="Controles de sesión en vivo"
              items={[
                {
                  id: 'wake-lock',
                  label: keepScreenAwake ? 'Desactivar pantalla activa' : 'Mantener pantalla activa',
                  icon: keepScreenAwake ? 'stay_primary_portrait' : 'mobile_friendly',
                  onClick: () => setKeepScreenAwake(prev => !prev),
                },
                {
                  id: 'pause-session',
                  label: isLiveSessionPaused ? 'Reanudar sesión' : 'Pausar sesión',
                  icon: isLiveSessionPaused ? 'play_arrow' : 'pause',
                  onClick: toggleLiveSessionPause,
                },
                {
                  id: 'abandon-session',
                  label: 'Cancelar sesión',
                  icon: 'close',
                  tone: 'danger',
                  onClick: () => setIsAbandonModalOpen(true),
                },
              ]}
            />
          </div>

          {/* Desktop Action Controls (>= sm) */}
          <div className="hidden sm:flex flex-wrap items-center gap-space-sm">
            <button
              onClick={() => setKeepScreenAwake(prev => !prev)}
              title={
                !isWakeLockSupported
                  ? 'Tu navegador no soporta Wake Lock; el cronómetro se sincroniza automáticamente al desbloquear.'
                  : keepScreenAwake
                  ? 'Desactivar pantalla siempre encendida'
                  : 'Mantener pantalla activa durante el entrenamiento'
              }
              aria-pressed={keepScreenAwake}
              className={`px-space-md py-2 rounded-lg font-label-md text-label-md transition-colors flex items-center gap-space-xs shadow-xs cursor-pointer border whitespace-nowrap ${
                keepScreenAwake
                  ? 'bg-primary/10 border-primary/40 text-primary font-semibold'
                  : 'bg-surface-container-low hover:bg-surface-container text-secondary hover:text-on-surface border-surface-container/40'
              }`}
              type="button"
            >
              <span className="material-symbols-outlined text-base">
                {keepScreenAwake ? 'stay_primary_portrait' : 'mobile_friendly'}
              </span>
              <span>Pantalla activa</span>
              <span
                className={`w-2 h-2 rounded-full ${
                  isWakeLockActive
                    ? 'bg-emerald-500'
                    : keepScreenAwake
                    ? 'bg-amber-400'
                    : 'bg-outline-variant'
                }`}
              />
            </button>
            <button
              onClick={toggleLiveSessionPause}
              className="px-space-md py-2 rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface font-label-md text-label-md transition-colors flex items-center gap-space-xs shadow-xs cursor-pointer border border-surface-container/40 whitespace-nowrap"
              type="button"
            >
              <span className="material-symbols-outlined text-base">
                {isLiveSessionPaused ? 'play_arrow' : 'pause'}
              </span>
              <span>{isLiveSessionPaused ? 'Reanudar' : 'Pausar Sesión'}</span>
            </button>
            <button
              onClick={() => setIsAbandonModalOpen(true)}
              className="px-space-md py-2 rounded-lg bg-surface-container-low hover:bg-surface-container text-secondary hover:text-on-surface font-label-md text-label-md transition-colors flex items-center gap-space-xs shadow-xs cursor-pointer border border-surface-container/40 whitespace-nowrap"
              type="button"
            >
              <span className="material-symbols-outlined text-base">close</span>
              <span>Cancelar</span>
            </button>
            <button
              onClick={() => {
                syncSessionSeconds();
                setFinishError(null);
                setIsFinishModalOpen(true);
              }}
              className="px-space-lg py-2.5 rounded-lg bg-primary hover:bg-primary-container text-on-primary font-label-md text-label-md font-semibold transition-all flex items-center gap-space-xs shadow-sm cursor-pointer whitespace-nowrap"
              type="button"
            >
              <span className="material-symbols-outlined text-base">check_circle</span>
              <span>Finalizar Entrenamiento</span>
            </button>
          </div>
        </div>
      </section>

      {/* Live Rest Timer and Telemetry Control Strip */}
      <section className="w-full bg-surface-container-low/60 px-3.5 sm:px-gutter-desktop py-3 sm:py-space-md shadow-xs border-b border-surface-container/40">
        <div className="max-w-[1400px] mx-auto grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3 sm:gap-space-md items-center">
          {/* Rest Timer */}
          <div
            className={`lg:col-span-5 p-3.5 sm:p-space-md rounded-xl shadow-xs border flex flex-col sm:flex-row items-center gap-3 sm:gap-space-md transition-colors ${
              isRestCompletedAlert
                ? 'bg-emerald-500/10 border-emerald-500/40'
                : 'bg-surface-container-lowest border-surface-container/50'
            }`}
          >
            <div className="relative w-16 h-16 shrink-0 flex items-center justify-center cursor-pointer" onClick={toggleRestTimer}>
              <svg className="w-16 h-16 transform -rotate-90" viewBox="0 0 64 64">
                <circle
                  className="text-surface-container-highest"
                  cx="32"
                  cy="32"
                  fill="none"
                  r="28"
                  stroke="currentColor"
                  strokeWidth="4"
                />
                <circle
                  className={`${isRestCompletedAlert ? 'text-emerald-500' : 'text-primary'} transition-all duration-300`}
                  cx="32"
                  cy="32"
                  fill="none"
                  r="28"
                  stroke="currentColor"
                  strokeDasharray={circumference}
                  strokeDashoffset={strokeOffset}
                  strokeLinecap="round"
                  strokeWidth="4"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className={`material-symbols-outlined text-xl ${isRestCompletedAlert ? 'text-emerald-600 dark:text-emerald-400' : 'text-primary'}`}>
                  {isRestCompletedAlert
                    ? 'notifications_active'
                    : isRestTimerRunning
                    ? 'hourglass_top'
                    : restTimerSeconds === 0
                    ? 'play_arrow'
                    : 'pause'}
                </span>
              </div>
            </div>

            <div className="flex-1 flex flex-col gap-1.5 w-full text-center sm:text-left min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary font-semibold">
                  Descanso Entre Series
                </span>
                <span
                  className={`font-code-data text-code-data font-semibold flex items-center gap-0.5 ${
                    isRestCompletedAlert ? 'text-emerald-600 dark:text-emerald-400' : 'text-primary'
                  }`}
                >
                  <span className="material-symbols-outlined text-sm">vibration</span>
                  {isRestCompletedAlert
                    ? '¡Siguiente serie!'
                    : isRestTimerRunning
                    ? 'Activo'
                    : restTimerSeconds === 0
                    ? 'Listo'
                    : 'Pausado'}
                </span>
              </div>
              <div className="flex items-baseline justify-center sm:justify-start gap-1.5">
                <span className="font-metric-md text-metric-md text-on-surface font-bold tracking-tight font-mono tabular-nums">
                  {formatTime(restTimerSeconds)}
                </span>
                <span className="text-secondary font-label-md text-label-md font-mono tabular-nums">
                  / {formatTime(maxRest)} min
                </span>
              </div>
              <div className="flex flex-nowrap items-center justify-center sm:justify-start gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {[60, 90, 120, 180].map(preset => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => resetRestTimer(preset)}
                    className={`shrink-0 min-h-9 sm:min-h-0 px-2.5 py-1 sm:py-0.5 rounded-lg text-[11px] font-code-data font-semibold transition-colors cursor-pointer ${
                      restTargetSeconds === preset && isRestTimerRunning
                        ? 'bg-primary text-on-primary'
                        : 'bg-surface-container-low hover:bg-surface-container text-secondary hover:text-on-surface'
                    }`}
                  >
                    {preset}s
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-1.5 pt-0.5">
                <button
                  onClick={() => adjustRestTimer(-15)}
                  className="min-h-10 sm:min-h-0 px-3 sm:px-2 py-1 sm:py-0.5 rounded-lg sm:rounded bg-surface-container-low hover:bg-surface-container text-on-surface-variant font-code-data text-code-data transition-colors cursor-pointer"
                  type="button"
                >
                  -15s
                </button>
                <button
                  onClick={() => adjustRestTimer(15)}
                  className="min-h-10 sm:min-h-0 px-3 sm:px-2 py-1 sm:py-0.5 rounded-lg sm:rounded bg-surface-container-low hover:bg-surface-container text-on-surface-variant font-code-data text-code-data transition-colors cursor-pointer"
                  type="button"
                >
                  +15s
                </button>
                <button
                  onClick={() => resetRestTimer(defaultExerciseRest)}
                  className="min-h-10 sm:min-h-0 px-3 sm:px-2 py-1 sm:py-0.5 rounded-lg sm:rounded bg-surface-container-low hover:bg-surface-container text-secondary font-code-data text-code-data transition-colors flex items-center gap-0.5 cursor-pointer"
                  type="button"
                >
                  <span className="material-symbols-outlined text-xs">restart_alt</span> Reiniciar
                </button>
                <button
                  onClick={skipRestTimer}
                  className="min-h-10 sm:min-h-0 px-3 sm:px-2 py-1 sm:py-0.5 rounded-lg sm:rounded bg-surface-container-low hover:bg-surface-container text-secondary hover:text-on-surface font-code-data text-code-data transition-colors ml-auto cursor-pointer"
                  type="button"
                >
                  Omitir
                </button>
              </div>
            </div>
          </div>

          {/* Real-time KPIs Bento */}
          <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-space-sm">
            <div className="bg-surface-container-lowest p-space-sm rounded-xl shadow-xs border border-surface-container/50 flex flex-col justify-between">
              <div className="flex items-center justify-between text-secondary">
                <span className="font-label-sm text-label-sm">Tonelaje Total</span>
                <span className="material-symbols-outlined text-sm text-primary">fitness_center</span>
              </div>
              <div className="mt-1">
                <div className="font-headline-sm text-headline-sm text-on-surface font-bold">
                  {sessionTonnage.toLocaleString()} <span className="text-xs font-normal text-secondary">kg</span>
                </div>
                <div className="w-full bg-surface-container-high h-1.5 rounded-full mt-1.5 overflow-hidden">
                  <div
                    className="bg-primary h-full rounded-full transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.round((sessionTonnage / 12000) * 100))}%` }}
                  />
                </div>
                <span className="font-label-sm text-label-sm text-secondary mt-1 block">Series efectivas</span>
              </div>
            </div>

            <div className="bg-surface-container-lowest p-space-sm rounded-xl shadow-xs border border-surface-container/50 flex flex-col justify-between">
              <div className="flex items-center justify-between text-secondary">
                <span className="font-label-sm text-label-sm">Series Hechas</span>
                <span className="material-symbols-outlined text-sm text-primary">task_alt</span>
              </div>
              <div className="mt-1">
                <div className="font-headline-sm text-headline-sm text-on-surface font-bold">
                  {totalCompletedSets} <span className="text-xs font-normal text-secondary">/ {totalPlannedSets}</span>
                </div>
                <div className="w-full bg-surface-container-high h-1.5 rounded-full mt-1.5 overflow-hidden">
                  <div
                    className="bg-primary h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${totalPlannedSets > 0 ? Math.min(100, Math.round((totalCompletedSets / totalPlannedSets) * 100)) : 0}%`,
                    }}
                  />
                </div>
                <span className="font-label-sm text-label-sm text-primary mt-1 block font-medium">
                  {Math.max(0, totalPlannedSets - totalCompletedSets)} series restantes
                </span>
              </div>
            </div>

            <div className="bg-surface-container-lowest p-space-sm rounded-xl shadow-xs border border-surface-container/50 flex flex-col justify-between">
              <div className="flex items-center justify-between text-secondary">
                <span className="font-label-sm text-label-sm">RIR Medio</span>
                <span className="material-symbols-outlined text-sm text-primary">speed</span>
              </div>
              <div className="mt-1">
                <div className="font-headline-sm text-headline-sm text-on-surface font-bold">
                  {activeLiveWorkout.averageRir != null && activeLiveWorkout.averageRir > 0 ? activeLiveWorkout.averageRir : '—'}{' '}
                  <span className="text-xs font-normal text-secondary">RIR</span>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary mt-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-primary" /> Rango óptimo
                </span>
                <span className="font-label-sm text-label-sm text-secondary block">Meta: 1 - 2 RIR</span>
              </div>
            </div>

            <div className="bg-surface-container-lowest p-space-sm rounded-xl shadow-xs border border-surface-container/50 flex flex-col justify-between">
              <div className="flex items-center justify-between text-secondary">
                <span className="font-label-sm text-label-sm">Calorías Activas</span>
                <span className="material-symbols-outlined text-sm text-error">local_fire_department</span>
              </div>
              <div className="mt-1">
                <div className="font-headline-sm text-headline-sm text-on-surface font-bold">
                  ~{estimatedCaloriesBurned} <span className="text-xs font-normal text-secondary">kcal</span>
                </div>
                <span className="font-label-sm text-label-sm text-secondary mt-1 flex items-center gap-1">
                  <span className="material-symbols-outlined text-xs text-primary">local_fire_department</span> Estimación por sesión
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Horizontal Exercise Flow Tabs */}
      <section className="w-full bg-surface px-3.5 sm:px-gutter-desktop pt-3 sm:pt-space-md pb-space-xs overflow-x-auto no-scrollbar">
        <div className="max-w-[1400px] mx-auto flex items-center gap-space-sm min-w-max pb-1">
          {activeLiveWorkout.exercisesSnapshot.map((ex, idx) => {
            const isSelected = selectedExerciseIndex === idx;
            const completedCount = ex.sets.filter(s => s.completed).length;
            const isAllCompleted = ex.sets.length > 0 && completedCount === ex.sets.length;
            const exTonnage = ex.sets.filter(s => s.completed && s.type !== 'warmup').reduce((sum, s) => sum + s.weightKg * s.reps, 0);

            return (
              <button
                key={ex.configId || idx}
                onClick={() => setSelectedExerciseIndex(idx)}
                className={`shrink-0 flex items-center gap-2 px-3 sm:px-space-md py-2 rounded-xl transition-all cursor-pointer relative overflow-hidden ${
                  isSelected
                    ? 'bg-surface-container-lowest shadow-sm border border-primary text-left bg-gradient-to-r from-primary/5 to-transparent'
                    : 'bg-surface-container-low/70 hover:bg-surface-container-lowest shadow-xs border border-surface-container/40 text-left'
                }`}
                type="button"
              >
                {isSelected && <div className="absolute left-0 top-0 bottom-0 w-1 bg-primary" />}
                <span
                  className={`w-6 h-6 rounded-full flex items-center justify-center font-bold text-xs ${
                    isAllCompleted
                      ? 'bg-primary/20 text-primary'
                      : isSelected
                      ? 'bg-primary text-on-primary'
                      : 'bg-surface-container-highest text-secondary'
                  }`}
                >
                  {isAllCompleted ? (
                    <span className="material-symbols-outlined text-sm">check</span>
                  ) : (
                    idx + 1
                  )}
                </span>
                <div className="flex flex-col">
                  <span className={`font-label-md text-label-md ${isSelected ? 'text-on-surface font-bold' : 'text-on-surface font-medium'}`}>
                    {ex.exerciseName}
                  </span>
                  <span className="font-label-sm text-label-sm text-primary font-semibold flex items-center gap-1">
                    {completedCount} / {ex.sets.length} series • {exTonnage.toLocaleString()} kg
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Main Working Area: Set Logger + Telemetry */}
      {currentExercise && (
        <main className="w-full px-3.5 sm:px-gutter-desktop py-3 sm:py-space-md">
          <div className="max-w-[1400px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-space-lg items-start">
            {/* Left Column (8 Cols): Active Exercise & Set Table */}
            <div className="lg:col-span-8 flex flex-col gap-3 sm:gap-space-md">
              <article className="bg-surface-container-lowest rounded-2xl shadow-xs border border-surface-container/50 p-3.5 sm:p-space-lg flex flex-col gap-3 sm:gap-space-md relative overflow-hidden">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-space-sm pb-space-sm border-b border-surface-container/30">
                  <div className="flex flex-col">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 rounded-md bg-primary/10 text-primary font-label-sm text-label-sm font-semibold">
                        {formatMuscleSubgroupLabel(currentExercise.muscleGroup, currentExercise.exerciseName)}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-surface-container text-on-surface font-label-sm text-label-sm capitalize">
                        {currentExercise.equipment}
                      </span>
                      {currentExercise.trackingMode === 'bodyweight_reps' && (
                        <span className="px-2 py-0.5 rounded-md bg-primary/10 text-primary font-label-sm text-label-sm font-semibold">
                          Peso corporal / Lastre
                        </span>
                      )}
                      {currentExercise.trackingMode === 'distance_time' && (
                        <span className="px-2 py-0.5 rounded-md bg-primary/10 text-primary font-label-sm text-label-sm font-semibold">
                          Distancia / Tiempo
                        </span>
                      )}
                      {currentExercise.tempo && (
                        <span className="text-secondary font-label-sm text-label-sm flex items-center gap-1">
                          <span className="material-symbols-outlined text-xs">replay</span>
                          Cadencia: {currentExercise.tempo}
                        </span>
                      )}
                    </div>
                    <h2 className="font-headline-md text-headline-md text-on-surface font-bold tracking-tight mt-1">
                      {currentExercise.exerciseName}
                    </h2>
                    {(() => {
                      const refSet = nextIncompleteSet || currentExercise.sets[0];
                      const rMin = refSet?.targetRepsMin ?? 8;
                      const rMax = refSet?.targetRepsMax ?? rMin;
                      const repRangeLabel = rMax !== rMin ? `${rMin}-${rMax}` : `${rMin}`;
                      const targetRirLabel = refSet?.targetRir ?? 2;
                      return (
                        <span className="font-body-md text-body-md text-secondary tabular-nums">
                          Objetivo: {currentExercise.sets.length} series · {repRangeLabel}{' '}
                          {currentExercise.trackingMode === 'distance_time' ? 'seg / reps' : 'reps'} · RIR objetivo{' '}
                          {targetRirLabel} · Descanso {currentExercise.restSeconds}s
                        </span>
                      );
                    })()}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
                    <div className="bg-surface-container-low p-space-sm rounded-xl flex items-center gap-2 border border-surface-container/40">
                      <span className="material-symbols-outlined text-primary text-lg">history</span>
                      <div className="flex flex-col">
                        <span className="font-label-sm text-label-sm text-secondary">Último Registro:</span>
                        <span className="font-label-md text-label-md text-on-surface font-semibold tracking-tight tabular-nums">
                          {liveLastLift
                            ? `${liveLastLift.label}${liveLastLift.formattedDate ? ` (${liveLastLift.formattedDate})` : ''}`
                            : currentExercise.historicalRecord || 'Sin historial previo'}
                        </span>
                      </div>
                    </div>

                    {currentExerciseProgression && (
                      <div
                        title={currentExerciseProgression.rationale}
                        className="bg-primary/5 p-space-sm rounded-xl flex items-center gap-2 border border-primary/20"
                      >
                        <span className="material-symbols-outlined text-primary text-lg">psychology</span>
                        <div className="flex flex-col">
                          <span className="font-label-sm text-label-sm text-primary font-semibold">
                            Meta de Hoy ({currentExerciseProgression.badgeLabel}):
                          </span>
                          <span className="font-label-md text-label-md text-on-surface font-bold font-code-data tracking-tight tabular-nums">
                            {currentExerciseProgression.suggestedWeightKg !== null &&
                            currentExerciseProgression.suggestedWeightKg > 0
                              ? `${currentExerciseProgression.suggestedWeightKg} kg × `
                              : ''}
                            {currentExerciseProgression.suggestedReps}{' '}
                            {currentExercise.trackingMode === 'distance_time' ? 'seg' : 'reps'}
                            {currentExerciseProgression.actionType === 'reduce_fatigue'
                              ? ` · ${currentExerciseProgression.suggestedSets} series`
                              : ''}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Biomechanical Cue */}
                <div className="bg-surface-container-low/70 rounded-xl p-space-sm flex items-center gap-space-sm text-on-surface-variant font-body-md text-body-md border border-surface-container/30">
                  <span className="material-symbols-outlined text-primary text-xl shrink-0">tips_and_updates</span>
                  <p className="leading-snug text-xs sm:text-sm">
                    <span className="font-semibold text-on-surface">Instrucción biomecánica:</span>{' '}
                    {currentExercise.cue || currentExercise.notes || 'Control excéntrico estricto y máxima tensión mecánica en el recorrido.'}
                  </p>
                </div>

                {/* Interactive Set Table */}
                <div className="flex flex-col gap-space-sm mt-2">
                  <div className="grid grid-cols-12 px-space-sm text-secondary font-label-sm text-label-sm uppercase tracking-wider font-semibold">
                    <div className="col-span-3 sm:col-span-2">Serie / Tipo</div>
                    <div className="col-span-3 sm:col-span-3 text-center">
                      {currentExercise.trackingMode === 'bodyweight_reps'
                        ? 'Lastre (kg)'
                        : currentExercise.trackingMode === 'distance_time'
                        ? 'Carga / Dist.'
                        : 'Carga (kg)'}
                    </div>
                    <div className="col-span-2 sm:col-span-2 text-center">
                      {currentExercise.trackingMode === 'distance_time' ? 'Seg / Reps' : 'Reps'}
                    </div>
                    <div className="col-span-2 sm:col-span-2 text-center">RIR / Est.</div>
                    <div className="col-span-2 sm:col-span-3 text-right">Confirmar</div>
                  </div>

                  {/* List of sets */}
                  {currentExercise.sets.map((set, _setIdx) => {
                    const isSetCompleted = set.completed;
                    const isWorkingSet = !isSetCompleted && set.id === nextIncompleteSet?.id;
                    const prevSet = liveLastSetsSummary?.setsByNumber[set.setNumber];

                    if (isSetCompleted) {
                      const completedBadge = evaluateSetOverloadBadge(
                        set.weightKg,
                        set.reps,
                        prevSet,
                        liveLastSetsSummary,
                        set.type
                      );
                      return (
                        <div
                          key={set.id}
                          className="flex flex-col gap-1 px-space-sm py-2 rounded-xl bg-surface-container-low/50 text-on-surface font-label-md text-label-md border border-surface-container/30"
                        >
                          <div className="grid grid-cols-12 items-center gap-1">
                            <div className="col-span-3 sm:col-span-2 flex items-center gap-1.5">
                              <span className="w-5 h-5 rounded-full bg-primary/20 text-primary flex items-center justify-center font-code-data text-[10px] font-bold shrink-0">
                                {set.setNumber}
                              </span>
                              <span className="text-xs text-primary font-semibold capitalize truncate">
                                {set.type === 'warmup' ? 'Aprox' : `Efectiva ${set.setNumber}`}
                              </span>
                            </div>
                            <div className="col-span-3 sm:col-span-3 text-center font-semibold tabular-nums">
                              {set.weightKg.toFixed(1)} kg
                            </div>
                            <div className="col-span-2 sm:col-span-2 text-center font-bold tabular-nums">{set.reps}</div>
                            <div className="col-span-2 sm:col-span-2 text-center">
                              <span className="px-1.5 py-0.5 rounded bg-primary/10 text-primary font-semibold text-xs">
                                RIR {set.rir}
                              </span>
                            </div>
                            <div className="col-span-2 sm:col-span-3 text-right">
                              <span className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-0.5 rounded-full bg-primary/15 text-primary text-[11px] sm:text-xs font-bold tabular-nums">
                                <span className="material-symbols-outlined text-xs">check_circle</span>{' '}
                                <span className="hidden sm:inline">{set.estimated1RM} kg 1RM</span>
                                <span className="sm:hidden">{set.estimated1RM}</span>
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2 pl-6 text-[11px] text-secondary font-code-data tabular-nums">
                            <span>
                              Ant: {prevSet ? `${prevSet.weightKg} kg × ${prevSet.reps}` : '—'}
                            </span>
                            {completedBadge && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25 text-[10px] font-bold">
                                <span className="material-symbols-outlined text-[12px]">trending_up</span>
                                {completedBadge.label}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    }

                    if (isWorkingSet) {
                      const isCopied = copiedSetId === set.id;
                      return (
                        <div
                          key={set.id}
                          className="rounded-2xl p-3.5 sm:p-space-md shadow-xs bg-gradient-to-br from-surface-container-lowest to-surface-container-low flex flex-col gap-3 sm:gap-space-md border border-primary/40 mt-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="w-6 h-6 rounded-full bg-primary text-on-primary flex items-center justify-center font-code-data text-xs font-bold shadow-xs shrink-0">
                                {set.setNumber}
                              </span>
                              <span className="font-headline-sm text-headline-sm text-on-surface font-bold truncate">
                                Serie {set.setNumber} (Actual en curso)
                              </span>
                              {liveWorkingOverloadBadge && (
                                <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 text-[11px] font-bold shrink-0">
                                  <span className="material-symbols-outlined text-[13px]">trending_up</span>
                                  {liveWorkingOverloadBadge.label}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {prevSet ? (
                                <button
                                  type="button"
                                  onClick={() => handleCopyPreviousSet(prevSet, set.id)}
                                  title="Copiar peso y repeticiones de tu última sesión"
                                  className={`min-h-10 sm:min-h-8 px-2.5 py-1 rounded-lg border text-xs font-code-data font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer tabular-nums shrink-0 ${
                                    isCopied
                                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-400'
                                      : 'bg-surface-container-lowest hover:bg-surface-container border-surface-container text-on-surface'
                                  }`}
                                >
                                  <span className="material-symbols-outlined text-[15px] text-primary">
                                    {isCopied ? 'check' : 'content_copy'}
                                  </span>
                                  <span>
                                    {isCopied
                                      ? 'Copiado'
                                      : `Ant: ${prevSet.weightKg} kg × ${prevSet.reps}`}
                                  </span>
                                </button>
                              ) : (
                                <span className="px-2 py-1 rounded-lg bg-surface-container/60 text-secondary text-xs font-code-data shrink-0">
                                  Ant: —
                                </span>
                              )}

                              {currentExerciseProgression && (
                                <button
                                  type="button"
                                  onClick={handleApplySuggestedTarget}
                                  title={currentExerciseProgression.rationale}
                                  className={`min-h-10 sm:min-h-8 px-2.5 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer tabular-nums shrink-0 ${
                                    appliedTargetKey === (currentExercise.configId || currentExercise.exerciseId)
                                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-400'
                                      : 'bg-primary/10 hover:bg-primary/18 border-primary/30 text-primary'
                                  }`}
                                >
                                  <span className="material-symbols-outlined text-[15px]">
                                    {appliedTargetKey === (currentExercise.configId || currentExercise.exerciseId)
                                      ? 'check_circle'
                                      : 'auto_fix_high'}
                                  </span>
                                  <span>
                                    {appliedTargetKey === (currentExercise.configId || currentExercise.exerciseId)
                                      ? 'Meta aplicada'
                                      : 'Aplicar meta sugerida'}
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>

                          {currentExerciseProgression && (
                            <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-primary/6 border border-primary/20 text-xs">
                              <span className="font-semibold text-primary font-code-data tabular-nums">
                                Meta hoy:{' '}
                                {currentExerciseProgression.suggestedWeightKg !== null &&
                                currentExerciseProgression.suggestedWeightKg > 0
                                  ? `${currentExerciseProgression.suggestedWeightKg} kg × `
                                  : ''}
                                {currentExerciseProgression.suggestedReps}{' '}
                                {currentExercise.trackingMode === 'distance_time' ? 'seg' : 'reps'} ·{' '}
                                {currentExerciseProgression.badgeLabel}
                              </span>
                              <span className="text-[11px] text-secondary leading-snug">
                                {currentExerciseProgression.rationale}
                              </span>
                            </div>
                          )}

                          {/* Set Type Switcher (Effective vs Warm-up vs Drop set) */}
                          <div className="flex flex-nowrap items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar pb-0.5">
                            <span className="hidden sm:inline font-label-sm text-label-sm text-secondary uppercase font-semibold shrink-0">
                              Tipo de serie:
                            </span>
                            {(['effective', 'warmup', 'dropset', 'failure'] as WorkoutSetType[]).map(t => (
                              <button
                                key={t}
                                type="button"
                                onClick={() => setSelectedSetType(t)}
                                className={`shrink-0 min-h-10 sm:min-h-0 px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                                  selectedSetType === t
                                    ? 'bg-primary text-on-primary shadow-xs'
                                    : 'bg-surface-container text-on-surface-variant hover:bg-surface-container-high'
                                }`}
                              >
                                {t === 'effective'
                                  ? 'Efectiva'
                                  : t === 'warmup'
                                  ? 'Aproximación'
                                  : t === 'dropset'
                                  ? 'Drop Set'
                                  : 'Al Fallo'}
                              </button>
                            ))}
                          </div>

                          {/* Tactile Weight & Rep Steppers */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-space-md">
                            {/* Weight Stepper */}
                            <div className="bg-surface-container-lowest p-3 sm:p-space-sm rounded-xl shadow-xs border-0 sm:border border-surface-container flex flex-col gap-1">
                              <label className="font-label-sm text-label-sm text-secondary uppercase font-semibold">
                                {currentExercise.trackingMode === 'bodyweight_reps'
                                  ? 'Lastre adicional (0 = peso corporal)'
                                  : currentExercise.trackingMode === 'distance_time'
                                  ? 'Carga / Distancia (kg o m)'
                                  : 'Carga de Trabajo'}
                              </label>
                              <div className="flex items-center justify-between gap-2 mt-1">
                                <button
                                  type="button"
                                  onClick={() => updateWeightValue(currentWeight - 1)}
                                  className="w-11 h-11 min-w-11 min-h-11 rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface flex items-center justify-center font-bold text-lg active:scale-95 transition-all cursor-pointer"
                                >
                                  -
                                </button>
                                <div className="flex items-baseline gap-1">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={weightInput}
                                    onChange={e => {
                                      const draft = normalizeDecimalDraft(e.target.value, true);
                                      setWeightInput(draft);
                                      setCurrentWeight(
                                        sanitizeNumber(draft, 0, { min: 0, max: 1000, roundTo: 2 })
                                      );
                                    }}
                                    onBlur={() => updateWeightValue(currentWeight)}
                                    className="font-metric-xl text-metric-xl text-on-surface font-black tabular-nums w-24 min-h-11 text-center bg-transparent focus:outline-none"
                                  />
                                  <span className="font-label-md text-label-md text-secondary font-semibold">kg</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => updateWeightValue(currentWeight + 1)}
                                  className="w-11 h-11 min-w-11 min-h-11 rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface flex items-center justify-center font-bold text-lg active:scale-95 transition-all cursor-pointer"
                                >
                                  +
                                </button>
                              </div>
                              <div className="flex justify-center gap-2 mt-1.5">
                                <button
                                  type="button"
                                  onClick={() => updateWeightValue(currentWeight - 2.5)}
                                  className="min-h-10 sm:min-h-0 px-3 sm:px-2 py-1 sm:py-0.5 rounded-lg sm:rounded bg-surface-container-low text-xs text-secondary hover:text-on-surface font-medium cursor-pointer"
                                >
                                  -2.5 kg
                                </button>
                                <button
                                  type="button"
                                  onClick={() => updateWeightValue(currentWeight + 2.5)}
                                  className="min-h-10 sm:min-h-0 px-3 sm:px-2 py-1 sm:py-0.5 rounded-lg sm:rounded bg-surface-container-low text-xs text-secondary hover:text-on-surface font-medium cursor-pointer"
                                >
                                  +2.5 kg
                                </button>
                              </div>
                            </div>

                            {/* Reps Stepper */}
                            <div className="bg-surface-container-lowest p-3 sm:p-space-sm rounded-xl shadow-xs border-0 sm:border border-surface-container flex flex-col gap-1">
                              <label className="font-label-sm text-label-sm text-secondary uppercase font-semibold">
                                {currentExercise.trackingMode === 'distance_time'
                                  ? 'Segundos / Repeticiones'
                                  : 'Repeticiones Logradas'}
                              </label>
                              <div className="flex items-center justify-between gap-2 mt-1">
                                <button
                                  type="button"
                                  onClick={() => updateRepsValue(currentReps - 1)}
                                  className="w-11 h-11 min-w-11 min-h-11 rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface flex items-center justify-center font-bold text-lg active:scale-95 transition-all cursor-pointer"
                                >
                                  -
                                </button>
                                <div className="flex items-baseline gap-1">
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    value={repsInput}
                                    onChange={e => {
                                      const draft = normalizeDecimalDraft(e.target.value, false);
                                      setRepsInput(draft);
                                      setCurrentReps(
                                        sanitizeNumber(draft, 1, { min: 1, max: 1000, integer: true })
                                      );
                                    }}
                                    onBlur={() => updateRepsValue(currentReps)}
                                    className="font-metric-xl text-metric-xl text-on-surface font-black tabular-nums w-16 min-h-11 text-center bg-transparent focus:outline-none"
                                  />
                                  <span className="font-label-md text-label-md text-secondary font-semibold">
                                    {currentExercise.trackingMode === 'distance_time' ? 'seg' : 'reps'}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => updateRepsValue(currentReps + 1)}
                                  className="w-11 h-11 min-w-11 min-h-11 rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface flex items-center justify-center font-bold text-lg active:scale-95 transition-all cursor-pointer"
                                >
                                  +
                                </button>
                              </div>
                              <div className="flex justify-center gap-2 mt-1.5">
                                <button
                                  type="button"
                                  onClick={() => updateRepsValue(currentReps - 1)}
                                  className="min-h-10 sm:min-h-0 px-3 sm:px-2 py-1 sm:py-0.5 rounded-lg sm:rounded bg-surface-container-low text-xs text-secondary hover:text-on-surface font-medium cursor-pointer"
                                >
                                  -1
                                </button>
                                <button
                                  type="button"
                                  onClick={() => updateRepsValue(currentReps + 1)}
                                  className="min-h-10 sm:min-h-0 px-3 sm:px-2 py-1 sm:py-0.5 rounded-lg sm:rounded bg-surface-container-low text-xs text-secondary hover:text-on-surface font-medium cursor-pointer"
                                >
                                  +1
                                </button>
                              </div>
                            </div>
                          </div>

                          {/* RIR Selection */}
                          <div className="flex flex-col gap-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-label-sm text-label-sm text-secondary uppercase font-semibold">
                                Esfuerzo (RIR)
                              </span>
                              <span className="font-label-sm text-label-sm text-primary font-medium truncate">
                                {selectedRir === 0
                                  ? 'RIR 0: Fallo concéntrico total'
                                  : selectedRir === 1
                                  ? 'RIR 1: 1 rep antes del fallo'
                                  : selectedRir === 2
                                  ? 'RIR 2: 2 reps en recámara'
                                  : 'RIR 3+: Serie ligera / aprox.'}
                              </span>
                            </div>
                            <div className="grid grid-cols-4 gap-2">
                              {[0, 1, 2, 3].map(r => (
                                <button
                                  key={r}
                                  type="button"
                                  onClick={() => setSelectedRir(r)}
                                  className={`min-h-11 py-2 rounded-xl font-label-md text-label-md transition-all text-center cursor-pointer ${
                                    selectedRir === r
                                      ? 'bg-primary text-on-primary font-bold shadow-xs'
                                      : 'bg-surface-container-lowest hover:bg-surface-container-low text-on-surface font-semibold border border-surface-container/40'
                                  }`}
                                >
                                  RIR {r === 3 ? '3+' : r}
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* Register Button with double-click guard */}
                          <button
                            onClick={handleCommitCurrentSet}
                            disabled={isSubmittingSet}
                            className="w-full min-h-12 py-3.5 px-space-lg rounded-xl bg-primary hover:bg-primary-container text-on-primary font-headline-sm text-headline-sm font-semibold tracking-tight shadow-sm active:scale-[0.99] transition-all flex items-center justify-center gap-space-sm cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                            type="button"
                          >
                            <span className="material-symbols-outlined text-2xl">
                              {isSubmittingSet ? 'sync' : 'check'}
                            </span>
                            <span>
                              {isSubmittingSet
                                ? 'Guardando serie...'
                                : `Registrar Serie ${set.setNumber} (${defaultExerciseRest}s)`}
                            </span>
                          </button>
                        </div>
                      );
                    }

                    // Upcoming queued set
                    const isCopiedQueued = copiedSetId === set.id;
                    return (
                      <div
                        key={set.id}
                        className="flex flex-col gap-1 px-space-sm py-2 rounded-xl bg-surface-container-low/20 text-secondary font-label-md text-label-md border border-surface-container/20"
                      >
                        <div className="grid grid-cols-12 items-center gap-1 opacity-80">
                          <div className="col-span-3 sm:col-span-2 flex items-center gap-1.5">
                            <span className="w-5 h-5 rounded-full bg-surface-container text-secondary flex items-center justify-center font-code-data text-[10px]">
                              {set.setNumber}
                            </span>
                            <span className="text-xs">Serie {set.setNumber}</span>
                          </div>
                          <div className="col-span-3 sm:col-span-3 text-center tabular-nums">
                            {set.weightKg > 0 ? `${set.weightKg} kg` : '—'}
                          </div>
                          <div className="col-span-2 sm:col-span-2 text-center tabular-nums">
                            {set.targetRepsMin || 8}
                            {set.targetRepsMax && set.targetRepsMax !== set.targetRepsMin ? `-${set.targetRepsMax}` : ''} reps
                          </div>
                          <div className="col-span-2 sm:col-span-2 text-center text-xs tabular-nums">
                            RIR {set.targetRir ?? 2}
                          </div>
                          <div className="col-span-2 sm:col-span-3 text-right text-xs">
                            <span>En cola</span>
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-2 pl-6 text-[11px] font-code-data tabular-nums">
                          {prevSet ? (
                            <button
                              type="button"
                              onClick={() => handleCopyPreviousSet(prevSet, set.id)}
                              className="inline-flex items-center gap-1 text-secondary hover:text-primary transition-colors cursor-pointer py-0.5"
                              title="Copiar esta carga previa a la serie en curso"
                            >
                              <span className="material-symbols-outlined text-[13px] text-primary">
                                {isCopiedQueued ? 'check' : 'content_copy'}
                              </span>
                              <span>
                                {isCopiedQueued
                                  ? 'Copiado a serie actual'
                                  : `Ant: ${prevSet.weightKg} kg × ${prevSet.reps}`}
                              </span>
                            </button>
                          ) : (
                            <span className="text-secondary/75">Ant: —</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Add Extra Set */}
                <div className="flex items-center justify-between pt-2">
                  <button
                    onClick={() => addExtraLiveSet(selectedExerciseIndex, 'dropset')}
                    className="px-space-md py-2 rounded-lg bg-surface-container-low hover:bg-surface-container text-primary font-label-md text-label-md font-semibold flex items-center gap-1.5 transition-colors cursor-pointer border border-surface-container/40"
                    type="button"
                  >
                    <span className="material-symbols-outlined text-base">add</span>
                    <span>Añadir Serie Extra (Drop set o Back-off)</span>
                  </button>
                  <span className="font-code-data text-code-data text-secondary">
                    Volumen acumulado ejercicio:{' '}
                    {currentExercise.sets
                      .filter(s => s.completed && s.type !== 'warmup')
                      .reduce((sum, s) => sum + s.weightKg * s.reps, 0)
                      .toLocaleString()}{' '}
                    kg
                  </span>
                </div>
              </article>

              {/* Other Exercises in Session Breakdown */}
              <div className="flex flex-col gap-space-sm mt-2">
                <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary font-semibold">
                  Resumen de Todos los Ejercicios de la Sesión
                </span>
                {activeLiveWorkout.exercisesSnapshot.map((ex, exIdx) => {
                  const completed = ex.sets.filter(s => s.completed);
                  const isExpanded = expandedExerciseIndex === exIdx;
                  const exTonnage = completed.filter(s => s.type !== 'warmup').reduce((s, set) => s + set.weightKg * set.reps, 0);

                  return (
                    <article
                      key={ex.configId || exIdx}
                      className="bg-surface-container-lowest rounded-2xl p-space-md shadow-xs border border-surface-container/50 flex flex-col gap-space-sm"
                    >
                      <div
                        className="flex items-center justify-between cursor-pointer"
                        onClick={() => setExpandedExerciseIndex(isExpanded ? null : exIdx)}
                      >
                        <div className="flex items-center gap-space-sm">
                          <div
                            className={`w-8 h-8 rounded-full flex items-center justify-center font-bold ${
                              completed.length === ex.sets.length && ex.sets.length > 0
                                ? 'bg-primary/10 text-primary'
                                : 'bg-surface-container text-secondary'
                            }`}
                          >
                            <span className="material-symbols-outlined text-lg">
                              {completed.length === ex.sets.length && ex.sets.length > 0 ? 'check' : 'fitness_center'}
                            </span>
                          </div>
                          <div className="flex flex-col">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="font-headline-sm text-headline-sm text-on-surface font-bold">
                                {ex.exerciseName}
                              </h3>
                              <span
                                className={`px-2 py-0.2 rounded-full font-label-sm text-label-sm font-semibold ${
                                  completed.length === ex.sets.length && ex.sets.length > 0
                                    ? 'bg-primary/10 text-primary'
                                    : 'bg-surface-container text-secondary'
                                }`}
                              >
                                {completed.length === ex.sets.length && ex.sets.length > 0 ? 'Completado' : 'En progreso'}
                              </span>
                              <span className="px-2 py-0.2 rounded-full bg-surface-container-high text-on-surface font-label-sm text-label-sm">
                                {completed.length} / {ex.sets.length} series
                              </span>
                            </div>
                            <span className="font-label-sm text-label-sm text-secondary">
                              Tonelaje: {exTonnage.toLocaleString()} kg • Descanso: {ex.restSeconds}s
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-space-xs text-secondary">
                          <span className="font-label-sm text-label-sm font-medium">
                            {isExpanded ? 'Ocultar' : 'Ver desglose'}
                          </span>
                          <span className={`material-symbols-outlined text-lg transition-transform ${isExpanded ? 'rotate-180' : ''}`}>
                            expand_more
                          </span>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="pt-space-xs grid grid-cols-2 sm:grid-cols-4 gap-space-xs">
                          {ex.sets.map(s => (
                            <div
                              key={s.id}
                              className={`p-space-sm rounded-lg flex flex-col border ${
                                s.completed
                                  ? 'bg-surface-container-low border-surface-container/30'
                                  : 'bg-surface-container-lowest border-surface-container/20 opacity-60'
                              }`}
                            >
                              <span className="text-[11px] font-semibold text-secondary">Serie {s.setNumber}</span>
                              <span className="font-label-md text-label-md text-on-surface font-bold">
                                {s.completed ? `${s.weightKg} kg × ${s.reps} reps` : 'Pendiente'}
                              </span>
                              <span className="text-[10px] text-primary font-medium">
                                {s.completed ? `RIR ${s.rir} • ${s.estimated1RM} kg 1RM` : `Objetivo: RIR ${s.targetRir ?? 2}`}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </div>

            {/* Right Column (4 Cols): 1RM Calculator & Biomechanical Audit */}
            <aside className="lg:col-span-4 flex flex-col gap-space-md">
              {/* Quick 1RM Calculator with Epley Formula & Scientific Reliability Warning */}
              <div className="bg-surface-container-lowest rounded-2xl p-space-md shadow-xs border border-surface-container/50 flex flex-col gap-space-sm">
                <div className="flex items-center justify-between pb-1 border-b border-surface-container/30">
                  <div className="flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-primary text-xl">calculate</span>
                    <h3 className="font-headline-sm text-headline-sm text-on-surface font-bold">
                      Calculadora 1RM Rápida
                    </h3>
                  </div>
                  <span className="font-label-sm text-label-sm text-secondary font-code-data">Fórmula Epley</span>
                </div>
                <p className="font-label-sm text-label-sm text-secondary">
                  Calcula la intensidad y porcentajes submáximos en base al peso y repeticiones de la serie actual.
                </p>
                <div className="grid grid-cols-2 gap-space-sm pt-1">
                  <div className="bg-surface-container-low p-space-sm rounded-xl flex flex-col border border-surface-container/40">
                    <span className="font-label-sm text-label-sm text-secondary font-medium">Carga Base</span>
                    <div className="flex items-baseline gap-1 mt-0.5">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={calcWeightInput}
                        onChange={e => {
                          const draft = normalizeDecimalDraft(e.target.value, true);
                          setCalcWeightInput(draft);
                          setCalcWeight(sanitizeNumber(draft, 0, { min: 0, max: 1000, roundTo: 2 }));
                        }}
                        onBlur={() => setCalcWeightInput(String(calcWeight))}
                        className="w-16 font-metric-md text-metric-md font-bold text-on-surface bg-transparent focus:outline-none"
                      />
                      <span className="text-xs font-semibold text-secondary">kg</span>
                    </div>
                  </div>
                  <div className="bg-surface-container-low p-space-sm rounded-xl flex flex-col border border-surface-container/40">
                    <span className="font-label-sm text-label-sm text-secondary font-medium">Repeticiones</span>
                    <div className="flex items-baseline gap-1 mt-0.5">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={calcRepsInput}
                        onChange={e => {
                          const draft = normalizeDecimalDraft(e.target.value, false);
                          setCalcRepsInput(draft);
                          setCalcReps(sanitizeNumber(draft, 1, { min: 1, max: 1000, integer: true }));
                        }}
                        onBlur={() => setCalcRepsInput(String(calcReps))}
                        className="w-16 font-metric-md text-metric-md font-bold text-on-surface bg-transparent focus:outline-none"
                      />
                      <span className="text-xs font-semibold text-secondary">reps</span>
                    </div>
                  </div>
                </div>

                {/* Scientific Reliability Notice for High Reps */}
                {!epleyCalcResult.isReliable && epleyCalcResult.warning && (
                  <div className="p-2.5 rounded-xl bg-secondary-container/40 text-on-secondary-container text-xs flex items-start gap-2 border border-secondary/30">
                    <span className="material-symbols-outlined text-sm text-secondary shrink-0 mt-0.5">warning</span>
                    <span>{epleyCalcResult.warning}</span>
                  </div>
                )}

                {/* Result Card */}
                <div className="bg-surface-container-low rounded-xl p-space-sm flex items-center justify-between mt-1 border border-surface-container/40">
                  <div className="flex flex-col">
                    <span className="font-label-sm text-label-sm text-secondary font-semibold uppercase">
                      1RM Teórico Estimado
                    </span>
                    <span className="font-metric-xl text-metric-xl text-primary font-black">
                      {epleyCalcResult.value} kg
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="font-label-sm text-label-sm text-primary font-bold">100% Intensidad</span>
                    <span className="text-xs text-secondary block font-code-data">Epley 1RM</span>
                  </div>
                </div>

                {/* Submaximal Table */}
                <div className="flex flex-col gap-1 pt-1 font-label-sm text-label-sm">
                  <div className="flex items-center justify-between text-secondary uppercase font-semibold px-1 text-[11px]">
                    <span>Intensidad</span>
                    <span>Carga Sugerida</span>
                    <span>Rango Reps</span>
                  </div>
                  {epleyCalcResult.submaximalPercentages.map(sub => (
                    <div
                      key={sub.percentage}
                      className="flex items-center justify-between px-2 py-1.5 rounded-lg bg-surface-container-low/50"
                    >
                      <span className="font-bold text-on-surface">{sub.percentage}%</span>
                      <span className="font-semibold text-primary font-code-data">{sub.weightKg} kg</span>
                      <span className="text-secondary text-xs">{sub.recommendedReps}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Fatigue & Technique Check */}
              <div className="bg-surface-container-lowest rounded-2xl p-space-md shadow-xs border border-surface-container/50 flex flex-col gap-space-sm">
                <div className="flex items-center gap-1.5 pb-1 border-b border-surface-container/30">
                  <span className="material-symbols-outlined text-primary text-xl">monitor_heart</span>
                  <h3 className="font-headline-sm text-headline-sm text-on-surface font-bold">
                    Auditoría de Fatiga &amp; Técnica
                  </h3>
                </div>
                <div className="flex flex-col gap-2 pt-1 font-body-md text-body-md text-xs">
                  <label className="flex items-start gap-space-sm p-space-sm rounded-xl hover:bg-surface-container-low transition-colors cursor-pointer">
                    <input defaultChecked className="mt-0.5 rounded text-primary focus:ring-0 w-4 h-4 accent-primary" type="checkbox" />
                    <div className="flex flex-col">
                      <span className="font-label-md text-label-md text-on-surface font-semibold">Fatiga central controlada</span>
                      <span className="font-label-sm text-label-sm text-secondary">Sin degradación involuntaria de la velocidad de barra.</span>
                    </div>
                  </label>
                  <label className="flex items-start gap-space-sm p-space-sm rounded-xl hover:bg-surface-container-low transition-colors cursor-pointer">
                    <input defaultChecked className="mt-0.5 rounded text-primary focus:ring-0 w-4 h-4 accent-primary" type="checkbox" />
                    <div className="flex flex-col">
                      <span className="font-label-md text-label-md text-on-surface font-semibold">Molestias articulares: Ninguna</span>
                      <span className="font-label-sm text-label-sm text-secondary">Hombros y zona lumbar limpios y estables.</span>
                    </div>
                  </label>
                  <label className="flex items-start gap-space-sm p-space-sm rounded-xl hover:bg-surface-container-low transition-colors cursor-pointer">
                    <input defaultChecked className="mt-0.5 rounded text-primary focus:ring-0 w-4 h-4 accent-primary" type="checkbox" />
                    <div className="flex flex-col">
                      <span className="font-label-md text-label-md text-on-surface font-semibold">Trayectoria biomecánica estricta</span>
                      <span className="font-label-sm text-label-sm text-secondary">Fase concéntrica explosiva con parada técnica controlada.</span>
                    </div>
                  </label>
                </div>
              </div>

              {/* Neon DB Telemetry Badge */}
              <div className="p-space-sm rounded-xl bg-surface-container-low/70 flex items-center gap-space-sm text-secondary font-label-sm text-label-sm border border-surface-container/30">
                <span className="material-symbols-outlined text-primary text-base shrink-0">database</span>
                <span>
                  Cada serie confirmada se sincroniza en tiempo real con Neon DB PostgreSQL (<code className="font-code-data text-on-surface font-semibold">/api/v1/athlete/workouts</code>).
                </span>
              </div>
            </aside>
          </div>
        </main>
      )}

      {/* FINISH WORKOUT SUMMARY MODAL */}
      {isFinishModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] overflow-y-auto">
          <div className="bg-surface-container-lowest max-w-lg w-full max-h-[calc(100dvh-1.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] overflow-y-auto rounded-2xl shadow-xl border border-surface-container p-space-lg flex flex-col gap-space-md animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-2 border-b border-surface-container/50">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-primary text-2xl">check_circle</span>
                <h3 className="font-headline-md text-headline-md font-bold text-on-surface">
                  Finalizar Entrenamiento
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsFinishModalOpen(false)}
                className="text-secondary hover:text-on-surface p-1 cursor-pointer"
              >
                <span className="material-symbols-outlined text-xl">close</span>
              </button>
            </div>

            <p className="font-body-md text-sm text-secondary">
              ¡Gran trabajo! Confirma el balance de tu sesión para registrar el tonelaje acumulado y actualizar tu progreso.
            </p>

            <div className="grid grid-cols-2 gap-space-sm bg-surface-container-low p-space-md rounded-xl">
              <div className="flex flex-col">
                <span className="text-xs text-secondary uppercase font-semibold">Duración</span>
                <span className="font-headline-sm font-bold text-on-surface font-mono tabular-nums">
                  {formatTime(sessionSeconds)}
                </span>
              </div>
              <div className="flex flex-col">
                <span className="text-xs text-secondary uppercase font-semibold">Tonelaje Total</span>
                <span className="font-headline-sm font-bold text-primary font-mono">
                  {sessionTonnage.toLocaleString()} kg
                </span>
              </div>
              <div className="flex flex-col mt-2">
                <span className="text-xs text-secondary uppercase font-semibold">Series Efectivas</span>
                <span className="font-headline-sm font-bold text-on-surface">
                  {totalCompletedSets} series
                </span>
              </div>
              <div className="flex flex-col mt-2">
                <span className="text-xs text-secondary uppercase font-semibold">RIR Medio</span>
                <span className="font-headline-sm font-bold text-on-surface">
                  {activeLiveWorkout.averageRir} RIR
                </span>
              </div>
            </div>

            {/* Subjective Session RPE */}
            <div className="flex flex-col gap-1.5">
              <label className="font-label-md text-label-md font-semibold text-on-surface">
                Esfuerzo Percibido de la Sesión (RPE 1-10): <strong className="text-primary">{postWorkoutRpe}</strong>
              </label>
              <div className="flex items-center gap-1.5 flex-wrap">
                {[7, 7.5, 8, 8.5, 9, 9.5, 10].map(val => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setPostWorkoutRpe(val)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      postWorkoutRpe === val
                        ? 'bg-primary text-on-primary shadow-xs'
                        : 'bg-surface-container text-on-surface-variant hover:bg-surface-container-high'
                    }`}
                  >
                    RPE {val}
                  </button>
                ))}
              </div>
            </div>

            {/* Notes */}
            <div className="flex flex-col gap-1">
              <label className="font-label-md text-label-md font-semibold text-on-surface">
                Notas y sensaciones del entrenamiento:
              </label>
              <textarea
                value={postWorkoutNotes}
                onChange={e => setPostWorkoutNotes(e.target.value)}
                placeholder="Ej: Excelente congestión en press inclinado, subir +2.5 kg en la próxima semana..."
                className="w-full text-sm p-3 rounded-xl bg-surface-container-low text-on-surface border border-surface-container focus:ring-1 focus:ring-primary focus:outline-none resize-none"
                rows={3}
              />
            </div>

            {/* Error Diagnostic + Offline Device Backup */}
            {finishError && (
              <div
                role="alert"
                className="rounded-xl bg-error/10 border border-error/30 p-3 flex flex-col gap-2 text-xs"
              >
                <div className="flex items-start gap-2">
                  <span className="material-symbols-outlined text-error text-lg shrink-0 mt-0.5">
                    cloud_off
                  </span>
                  <div className="flex flex-col gap-1">
                    <span className="font-bold text-error">
                      No se pudo sincronizar con la nube
                    </span>
                    <span className="font-code-data text-on-surface break-words select-text">
                      {finishError}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSubmittingSet}
                  onClick={handleSaveOfflineAndClose}
                  className="w-full py-2 px-3 rounded-lg bg-surface-container-lowest hover:bg-surface-container text-on-surface border border-surface-container font-label-md text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-base text-primary">save</span>
                  <span>Guardar en dispositivo y sincronizar luego</span>
                </button>
              </div>
            )}

            <div className="flex items-center justify-end gap-space-sm pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-0 flex-wrap">
              <button
                type="button"
                disabled={isSubmittingSet}
                onClick={() => setIsFinishModalOpen(false)}
                className="px-4 py-2 rounded-xl text-secondary hover:text-on-surface font-label-md text-sm cursor-pointer disabled:opacity-50"
              >
                Continuar Entrenando
              </button>
              <button
                type="button"
                disabled={isSubmittingSet}
                onClick={handleConfirmFinish}
                className="px-5 py-2.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary font-label-md text-sm font-bold shadow-xs cursor-pointer flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <span className={`material-symbols-outlined text-base ${isSubmittingSet ? 'animate-spin' : ''}`}>
                  {isSubmittingSet ? 'sync' : 'check'}
                </span>
                <span>
                  {isSubmittingSet
                    ? 'Sincronizando...'
                    : finishError
                    ? 'Reintentar en la nube'
                    : 'Guardar y Finalizar'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ABANDON CONFIRMATION MODAL */}
      {isAbandonModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="bg-surface-container-lowest max-w-md w-full rounded-2xl shadow-xl border border-surface-container p-space-lg flex flex-col gap-space-md animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center gap-2 text-error">
              <span className="material-symbols-outlined text-2xl">warning</span>
              <h3 className="font-headline-md text-headline-md font-bold">¿Cancelar sesión actual?</h3>
            </div>
            <p className="font-body-md text-sm text-secondary">
              Se cancelará la sesión en vivo y las series incompletas no se acumularán en el tonelaje de hoy.
            </p>
            <div className="flex items-center justify-end gap-space-sm pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-0">
              <button
                type="button"
                onClick={() => setIsAbandonModalOpen(false)}
                className="px-4 py-2 rounded-xl text-secondary hover:text-on-surface font-label-md text-sm cursor-pointer"
              >
                Volver al entrenamiento
              </button>
              <button
                type="button"
                onClick={async () => {
                  setIsAbandonModalOpen(false);
                  await abandonLiveWorkout();
                }}
                className="px-4 py-2 rounded-xl bg-error/15 text-error hover:bg-error/25 font-label-md text-sm font-bold cursor-pointer"
              >
                Sí, Cancelar Sesión
              </button>
            </div>
          </div>
        </div>
      )}
      {/* COMPACT FLOATING REST TIMER BAR (positioned cleanly above MobileBottomNav) */}
      {showFloatingRestBar && (
        <aside
          aria-label="Temporizador de descanso"
          className={`fixed inset-x-3 bottom-[calc(4.35rem+env(safe-area-inset-bottom))] md:inset-x-auto md:right-6 md:bottom-6 md:w-[430px] z-30 rounded-2xl shadow-xl border backdrop-blur-xl overflow-hidden transition-colors ${
            isRestCompletedAlert
              ? 'bg-emerald-950/95 text-white border-emerald-400/60'
              : 'bg-surface-container-lowest/95 text-on-surface border-outline-variant/60'
          }`}
        >
          <div className="w-full h-1 bg-surface-container-highest overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                isRestCompletedAlert ? 'bg-emerald-400 w-full' : 'bg-primary'
              }`}
              style={!isRestCompletedAlert ? { width: `${restProgressPct}%` } : undefined}
            />
          </div>

          <div className="p-2.5 sm:p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={isRestCompletedAlert ? dismissRestCompletedAlert : toggleRestTimer}
                  aria-label={
                    isRestCompletedAlert
                      ? 'Confirmar descanso completado'
                      : isRestTimerRunning
                      ? 'Pausar descanso'
                      : 'Reanudar descanso'
                  }
                  className={`w-10 h-10 min-w-10 rounded-xl flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                    isRestCompletedAlert
                      ? 'bg-emerald-500 text-white'
                      : 'bg-primary/15 text-primary hover:bg-primary/25'
                  }`}
                >
                  <span className="material-symbols-outlined text-xl">
                    {isRestCompletedAlert
                      ? 'notifications_active'
                      : isRestTimerRunning
                      ? 'pause'
                      : 'play_arrow'}
                  </span>
                </button>
                <div className="flex flex-col min-w-0 leading-tight">
                  <span
                    className={`text-[10px] font-bold uppercase tracking-wider truncate ${
                      isRestCompletedAlert ? 'text-emerald-300' : 'text-secondary'
                    }`}
                  >
                    {isRestCompletedAlert
                      ? '¡Descanso terminado! Siguiente serie'
                      : 'Descanso automático'}
                  </span>
                  <div className="flex items-baseline gap-1.5 tabular-nums">
                    <span className="font-mono text-lg font-extrabold tracking-tight">
                      {formatTime(restTimerSeconds)}
                    </span>
                    <span
                      className={`font-mono text-[11px] ${
                        isRestCompletedAlert ? 'text-emerald-200/80' : 'text-secondary'
                      }`}
                    >
                      / {formatTime(maxRest)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => adjustRestTimer(-15)}
                  className={`min-h-10 px-2.5 rounded-lg text-xs font-code-data font-semibold cursor-pointer transition-colors ${
                    isRestCompletedAlert
                      ? 'bg-white/10 hover:bg-white/20 text-white'
                      : 'bg-surface-container-low hover:bg-surface-container text-on-surface'
                  }`}
                >
                  -15s
                </button>
                <button
                  type="button"
                  onClick={() => adjustRestTimer(15)}
                  className={`min-h-10 px-2.5 rounded-lg text-xs font-code-data font-semibold cursor-pointer transition-colors ${
                    isRestCompletedAlert
                      ? 'bg-white/10 hover:bg-white/20 text-white'
                      : 'bg-surface-container-low hover:bg-surface-container text-on-surface'
                  }`}
                >
                  +15s
                </button>
                <button
                  type="button"
                  onClick={() => resetRestTimer(defaultExerciseRest)}
                  aria-label="Reiniciar descanso"
                  title="Reiniciar"
                  className={`min-h-10 min-w-10 px-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center cursor-pointer transition-colors ${
                    isRestCompletedAlert
                      ? 'bg-white/10 hover:bg-white/20 text-white'
                      : 'bg-surface-container-low hover:bg-surface-container text-secondary hover:text-on-surface'
                  }`}
                >
                  <span className="material-symbols-outlined text-base">restart_alt</span>
                </button>
                <button
                  type="button"
                  onClick={isRestCompletedAlert ? dismissRestCompletedAlert : skipRestTimer}
                  className={`min-h-10 px-2.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                    isRestCompletedAlert
                      ? 'bg-emerald-500 hover:bg-emerald-400 text-white'
                      : 'bg-surface-container text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {isRestCompletedAlert ? 'Listo' : 'Omitir'}
                </button>
              </div>
            </div>

            <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar">
              {[60, 90, 120, 180].map(preset => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => resetRestTimer(preset)}
                  className={`shrink-0 min-h-8 px-2.5 rounded-lg text-[11px] font-code-data font-semibold cursor-pointer transition-colors ${
                    restTargetSeconds === preset && isRestTimerRunning
                      ? 'bg-primary text-on-primary'
                      : isRestCompletedAlert
                      ? 'bg-white/10 hover:bg-white/20 text-emerald-100'
                      : 'bg-surface-container-low hover:bg-surface-container text-secondary hover:text-on-surface'
                  }`}
                >
                  {preset}s
                </button>
              ))}
              {![60, 90, 120, 180].includes(defaultExerciseRest) && (
                <button
                  type="button"
                  onClick={() => resetRestTimer(defaultExerciseRest)}
                  className={`shrink-0 min-h-8 px-2.5 rounded-lg text-[11px] font-code-data font-semibold cursor-pointer transition-colors ${
                    restTargetSeconds === defaultExerciseRest && isRestTimerRunning
                      ? 'bg-primary text-on-primary'
                      : isRestCompletedAlert
                      ? 'bg-white/10 hover:bg-white/20 text-emerald-100'
                      : 'bg-surface-container-low hover:bg-surface-container text-secondary hover:text-on-surface'
                  }`}
                >
                  {defaultExerciseRest}s (rutina)
                </button>
              )}
            </div>
          </div>
        </aside>
      )}
    </div>
  );
};
