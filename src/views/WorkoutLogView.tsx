import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useApp } from '../context/AppContext';
import { MobileActionMenu } from '../components/common/MobileActionMenu';
import {
  WorkoutSetType,
  LiveExerciseSession,
  ExecutedWorkout,
  formatMuscleSubgroupLabel,
  normalizeMuscleSubgroup,
} from '../types/workout';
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
import {
  PlateCalculatorModal,
  type BarbellWeightOption,
} from '../components/modals/PlateCalculatorModal';
import { ShareWorkoutModal } from '../components/modals/ShareWorkoutModal';
import { computeMesocycleProgress } from '../services/mesocycleService';
import { getTodayLocalDateString } from '../services/dateUtils';

interface ExerciseDraftState {
  setId: string;
  weight: string;
  reps: string;
  rir: number;
  setType: WorkoutSetType;
}

const SET_TYPE_SHORT: Record<WorkoutSetType, string> = {
  effective: '',
  warmup: 'A',
  dropset: 'D',
  failure: 'F',
};

const SET_TYPE_ORDER: WorkoutSetType[] = ['effective', 'warmup', 'dropset', 'failure'];

export const WorkoutLogView: React.FC = () => {
  const {
    navigate,
    activeLiveWorkout,
    isLiveSessionPaused,
    executedWorkoutsHistory,
    deleteExecutedWorkout,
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
    isDeloadWeekActive,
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
    activeMesocycle,
    workoutRoutines,
    athletePreferences,
    selectedDate,
    showToast,
  } = useApp();

  // Per-exercise working draft state for Strong-style simultaneous vertical list
  const [draftsByExercise, setDraftsByExercise] = useState<Record<string, ExerciseDraftState>>({});
  const [submittingExerciseKey, setSubmittingExerciseKey] = useState<string | null>(null);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [isSyncingOffline, setIsSyncingOffline] = useState(false);
  const [copiedSetId, setCopiedSetId] = useState<string | null>(null);
  const [appliedTargetKey, setAppliedTargetKey] = useState<string | null>(null);
  const [expandedProgKey, setExpandedProgKey] = useState<string | null>(null);
  const [plateCalcModal, setPlateCalcModal] = useState<{
    exKey: string;
    exerciseName: string;
    initialWeightKg: number;
    defaultBarWeightKg: BarbellWeightOption;
  } | null>(null);

  const [sessionSeconds, setSessionSeconds] = useState<number>(() =>
    computeSessionElapsedSeconds(activeLiveWorkout)
  );

  // Automatic Screen Wake Lock ("Pantalla activa")
  const [keepScreenAwake, setKeepScreenAwake] = useState<boolean>(true);
  const { isSupported: isWakeLockSupported, isActive: isWakeLockActive } = useWakeLock(
    Boolean(activeLiveWorkout) && keepScreenAwake
  );

  // Modals & History
  const [isFinishModalOpen, setIsFinishModalOpen] = useState(false);
  const [isAbandonModalOpen, setIsAbandonModalOpen] = useState(false);
  const [postWorkoutNotes, setPostWorkoutNotes] = useState('');
  const [postWorkoutRpe, setPostWorkoutRpe] = useState(8.5);
  const [selectedHistoricalWorkout, setSelectedHistoricalWorkout] =
    useState<ExecutedWorkout | null>(null);
  const [shareWorkoutTarget, setShareWorkoutTarget] = useState<ExecutedWorkout | null>(null);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'completed' | 'abandoned'>('all');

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
    return (nonRestDays.find(d => d.exercises.length > 0) || nonRestDays[0] || activeRoutine.days[0])
      .id;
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

  const weeklySubgroupSets = useMemo(
    () => computeWeeklySubgroupSetsMap(executedWorkoutsHistory),
    [executedWorkoutsHistory]
  );

  // Precompute previous history & progression targets for every exercise in the live workout
  const exerciseMetaMap = useMemo(() => {
    const result = new Map<
      string,
      {
        lastLift: ReturnType<typeof getLastExerciseLift>;
        lastSetsSummary: ReturnType<typeof getLastExerciseSetsByNumber>;
        progression: ReturnType<typeof computeExerciseNextTarget>;
      }
    >();
    if (!activeLiveWorkout) return result;

    activeLiveWorkout.exercisesSnapshot.forEach((ex, idx) => {
      const key = ex.configId || `${ex.exerciseId}_${idx}`;
      const subgroup = normalizeMuscleSubgroup(ex.muscleGroup, ex.exerciseName);
      result.set(key, {
        lastLift: getLastExerciseLift(
          ex.exerciseId,
          ex.exerciseName,
          executedWorkoutsHistory,
          workoutHistory,
          activeLiveWorkout.id
        ),
        lastSetsSummary: getLastExerciseSetsByNumber(
          ex.exerciseId,
          ex.exerciseName,
          executedWorkoutsHistory,
          workoutHistory,
          activeLiveWorkout.id
        ),
        progression: computeExerciseNextTarget(
          ex,
          {
            executedWorkouts: executedWorkoutsHistory,
            workoutHistory,
            excludeWorkoutId: activeLiveWorkout.id,
          },
          weeklySubgroupSets[subgroup] || 0,
          { isDeloadWeek: isDeloadWeekActive }
        ),
      });
    });

    return result;
  }, [
    activeLiveWorkout,
    executedWorkoutsHistory,
    workoutHistory,
    weeklySubgroupSets,
    isDeloadWeekActive,
  ]);

  // Keep each exercise's active set draft synchronized when advancing to a new set
  useEffect(() => {
    if (!activeLiveWorkout) {
      setDraftsByExercise({});
      return;
    }

    setDraftsByExercise(prev => {
      const next: Record<string, ExerciseDraftState> = {};
      let changed = false;

      activeLiveWorkout.exercisesSnapshot.forEach((ex, idx) => {
        const key = ex.configId || `${ex.exerciseId}_${idx}`;
        const nextSet = ex.sets.find(s => !s.completed) || null;
        if (!nextSet) return;

        const existing = prev[key];
        if (existing && existing.setId === nextSet.id) {
          next[key] = existing;
          return;
        }

        changed = true;
        const meta = exerciseMetaMap.get(key);
        const prevRecord = meta?.lastSetsSummary?.setsByNumber[nextSet.setNumber];

        const seedWeight =
          nextSet.weightKg > 0
            ? sanitizeNumber(nextSet.weightKg, 0, { min: 0, max: 1000, roundTo: 2 })
            : prevRecord && prevRecord.weightKg > 0
            ? sanitizeNumber(prevRecord.weightKg, 0, { min: 0, max: 1000, roundTo: 2 })
            : meta?.lastLift && meta.lastLift.weightKg > 0
            ? sanitizeNumber(meta.lastLift.weightKg, 0, { min: 0, max: 1000, roundTo: 2 })
            : 0;

        const seedReps =
          nextSet.reps > 0
            ? sanitizeNumber(nextSet.reps, 1, { min: 1, max: 1000, integer: true })
            : nextSet.targetRepsMin
            ? sanitizeNumber(nextSet.targetRepsMin, 1, { min: 1, max: 1000, integer: true })
            : prevRecord && prevRecord.reps > 0
            ? sanitizeNumber(prevRecord.reps, 1, { min: 1, max: 1000, integer: true })
            : 8;

        next[key] = {
          setId: nextSet.id,
          weight: String(seedWeight),
          reps: String(seedReps),
          rir: sanitizeNumber(nextSet.targetRir ?? 2, 2, { min: 0, max: 3, roundTo: 0 }),
          setType: nextSet.type || 'effective',
        };
      });

      if (!changed && Object.keys(prev).length === Object.keys(next).length) {
        return prev;
      }
      return next;
    });
  }, [activeLiveWorkout, exerciseMetaMap]);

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
      if (document.visibilityState === 'visible') syncSessionSeconds();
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

  const updateExerciseDraft = (key: string, patch: Partial<ExerciseDraftState>) => {
    setDraftsByExercise(prev => {
      const current = prev[key];
      if (!current) return prev;
      return { ...prev, [key]: { ...current, ...patch } };
    });
  };

  const handleCopyPreviousSet = (
    exKey: string,
    prev: LastExerciseSetRecord,
    setId: string
  ) => {
    updateExerciseDraft(exKey, {
      weight: String(sanitizeNumber(prev.weightKg, 0, { min: 0, max: 1000, roundTo: 2 })),
      reps: String(sanitizeNumber(prev.reps, 1, { min: 1, max: 1000, integer: true })),
    });
    triggerHaptic('light');
    setCopiedSetId(setId);
    window.setTimeout(() => {
      setCopiedSetId(curr => (curr === setId ? null : curr));
    }, 1400);
  };

  const handleApplySuggestedTarget = (
    exIdx: number,
    exKey: string,
    progression: ReturnType<typeof computeExerciseNextTarget>
  ) => {
    applyLiveExerciseTarget(
      exIdx,
      progression.suggestedWeightKg,
      progression.suggestedReps,
      progression.actionType === 'reduce_fatigue' ? progression.suggestedSets : undefined,
      progression.perSetTargets
    );
    const activeEx = activeLiveWorkout?.exercisesSnapshot[exIdx];
    const nextPending = activeEx?.sets.find(s => !s.completed);
    const activeSetTarget =
      (nextPending
        ? progression.perSetTargets.find(t => t.setNumber === nextPending.setNumber) ??
          progression.perSetTargets[nextPending.setNumber - 1]
        : undefined) ?? progression.perSetTargets[0];

    const draftWeight = activeSetTarget?.suggestedWeightKg ?? progression.suggestedWeightKg;
    const draftReps = activeSetTarget?.suggestedReps ?? progression.suggestedReps;
    const draftRir = activeSetTarget?.targetRir;

    updateExerciseDraft(exKey, {
      ...(draftWeight !== null && draftWeight !== undefined
        ? { weight: String(draftWeight) }
        : {}),
      reps: String(draftReps),
      ...(typeof draftRir === 'number' ? { rir: Math.min(3, Math.max(0, Math.round(draftRir))) } : {}),
    });
    triggerHaptic('light');
    setAppliedTargetKey(exKey);
    window.setTimeout(() => {
      setAppliedTargetKey(curr => (curr === exKey ? null : curr));
    }, 1600);
  };

  const handleCommitExerciseSet = async (exIdx: number, exKey: string) => {
    if (!activeLiveWorkout || submittingExerciseKey) return;
    const draft = draftsByExercise[exKey];
    if (!draft) return;

    setSubmittingExerciseKey(exKey);
    try {
      const safeWeight = sanitizeNumber(draft.weight, 0, { min: 0, max: 1000, roundTo: 2 });
      const safeReps = sanitizeNumber(draft.reps, 1, { min: 0, max: 1000, integer: true });
      const safeRir = sanitizeNumber(draft.rir, 2, { min: 0, max: 10, roundTo: 1 });
      await commitLiveSet(exIdx, safeWeight, safeReps, safeRir, draft.setType);
      triggerHaptic('medium');
    } finally {
      setSubmittingExerciseKey(null);
    }
  };

  const handleCycleSetType = (exKey: string, currentType: WorkoutSetType) => {
    const idx = SET_TYPE_ORDER.indexOf(currentType);
    const nextType = SET_TYPE_ORDER[(idx + 1) % SET_TYPE_ORDER.length];
    updateExerciseDraft(exKey, { setType: nextType });
  };

  const handleConfirmFinish = async () => {
    if (submittingExerciseKey === '__finish__') return;
    setSubmittingExerciseKey('__finish__');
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
          result.error ||
            'Error al guardar la sesión en la nube. Verifica tu conexión o guarda en el dispositivo.'
        );
      }
    } finally {
      setSubmittingExerciseKey(null);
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

  // =========================================================
  // IDLE LAUNCHER VIEW (NO ACTIVE LIVE WORKOUT)
  // =========================================================
  if (!activeLiveWorkout) {
    const totalPendingSyncItems = pendingOfflineWorkoutsCount + pendingOfflineSetsCount;

    return (
      <div className="max-w-4xl mx-auto w-full px-4 sm:px-6 py-5 sm:py-8 flex flex-col gap-6 pb-20 animate-in fade-in duration-150">
        {!isDemoMode && totalPendingSyncItems > 0 && (
          <div className="vc-card rounded-2xl p-4 border-amber-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-on-surface">
              <strong className="font-semibold">Respaldos pendientes:</strong>{' '}
              {pendingOfflineWorkoutsCount > 0 ? `${pendingOfflineWorkoutsCount} sesión(es) ` : ''}
              {pendingOfflineSetsCount > 0 ? `${pendingOfflineSetsCount} serie(s)` : ''} por
              sincronizar.
            </div>
            <button
              type="button"
              disabled={isSyncingOffline}
              onClick={handleManualOfflineSync}
              className="min-h-[40px] px-4 rounded-xl bg-primary text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
            >
              {isSyncingOffline ? 'Sincronizando...' : 'Sincronizar ahora'}
            </button>
          </div>
        )}

        {hasRecoveredLiveSession && (
          <div className="vc-card rounded-2xl p-4 border-primary/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-sm text-on-surface">
              <strong className="font-semibold">Sesión previa detectada</strong>
              <p className="text-xs text-on-surface-variant mt-0.5">
                Tienes una sesión sin finalizar guardada en este dispositivo.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={discardRecoveredLiveSession}
                className="min-h-[40px] px-3.5 rounded-xl text-xs font-medium text-on-surface-variant hover:bg-surface-container-low cursor-pointer"
              >
                Descartar
              </button>
              <button
                type="button"
                onClick={resumeRecoveredLiveSession}
                className="min-h-[40px] px-4 rounded-xl bg-primary text-on-primary text-xs font-semibold cursor-pointer"
              >
                Reanudar sesión
              </button>
            </div>
          </div>
        )}

        <header className="flex items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-on-surface-variant">Entreno en vivo</p>
            <h1 className="text-2xl font-semibold tracking-tight text-on-surface mt-0.5">
              Iniciar Sesión
            </h1>
          </div>
          <button
            type="button"
            onClick={() => startQuickLiveWorkout('Entrenamiento Libre')}
            className="min-h-[40px] px-3.5 rounded-xl border border-outline-variant hover:bg-surface-container-low text-xs font-semibold text-on-surface cursor-pointer shrink-0"
          >
            Sesión libre
          </button>
        </header>

        {/* Active Routine Day Launcher */}
        <section className="vc-card rounded-2xl overflow-hidden">
          {activeRoutine && activeRoutine.days.length > 0 && selectedRoutineDay ? (
            <>
              <div className="p-4 sm:p-5 border-b border-outline-variant/70 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="text-xs text-on-surface-variant">
                      {formatRoutineGoalLabel(activeRoutine.goal)} · {activeRoutine.frequencyDays}{' '}
                      días/sem
                    </span>
                    <h2 className="text-base sm:text-lg font-semibold text-on-surface truncate">
                      {activeRoutine.name}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('rutina-de-entrenamiento')}
                    className="text-xs font-medium text-primary hover:underline cursor-pointer shrink-0"
                  >
                    Ver rutina
                  </button>
                </div>

                {/* Day Selector */}
                <div className="flex flex-nowrap overflow-x-auto no-scrollbar gap-2 pb-0.5">
                  {activeRoutine.days.map(day => {
                    const isSelected = day.id === selectedRoutineDay.id;
                    const isSuggested = day.id === suggestedDayId && !day.isRestDay;
                    return (
                      <button
                        key={day.id}
                        type="button"
                        onClick={() => setSelectedDayId(day.id)}
                        className={`shrink-0 min-h-[44px] px-3.5 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-primary text-on-primary border-primary'
                            : 'bg-surface-container-low text-on-surface border-outline-variant/70 hover:bg-surface-container'
                        }`}
                      >
                        <div className="text-xs font-semibold whitespace-nowrap">
                          {day.shortName || day.name}
                        </div>
                        <div
                          className={`text-[11px] tabular-nums ${
                            isSelected ? 'text-on-primary/80' : 'text-on-surface-variant'
                          }`}
                        >
                          {day.isRestDay
                            ? 'Descanso'
                            : `${day.exercises.length} ej.${isSuggested ? ' · Sugerido' : ''}`}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {selectedRoutineDay.isRestDay || selectedRoutineDay.exercises.length === 0 ? (
                <div className="p-8 text-center text-sm text-on-surface-variant">
                  {selectedRoutineDay.isRestDay
                    ? 'Día de descanso programado. Puedes elegir otro día o iniciar una sesión libre.'
                    : 'Este día aún no tiene ejercicios asignados.'}
                </div>
              ) : (
                <ul className="divide-y divide-outline-variant/70">
                  {selectedRoutineDay.exercises.map((cfg, idx) => {
                    const display = resolvePlannedExerciseDisplay(cfg);
                    const lastLift = getLastExerciseLift(
                      cfg.exerciseId,
                      display.name,
                      executedWorkoutsHistory,
                      workoutHistory
                    );
                    const repRange =
                      cfg.repsMin === cfg.repsMax
                        ? `${cfg.repsMin}`
                        : `${cfg.repsMin}-${cfg.repsMax}`;

                    return (
                      <li
                        key={cfg.id || idx}
                        className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-on-surface truncate">
                            {display.name}
                          </p>
                          <p className="text-xs text-on-surface-variant mt-0.5 tabular-nums truncate">
                            {formatMuscleSubgroupLabel(display.muscleGroup, display.name)} ·{' '}
                            {cfg.sets} × {repRange}
                            {lastLift ? ` · Ant: ${lastLift.label}` : ''}
                          </p>
                        </div>
                        <span className="text-xs font-medium text-on-surface-variant tabular-nums shrink-0">
                          {cfg.restSeconds}s
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}

              <div className="p-4 sm:p-5 border-t border-outline-variant/70">
                <button
                  type="button"
                  disabled={selectedRoutineDay.exercises.length === 0}
                  onClick={() => startLiveWorkout(activeRoutine, selectedRoutineDay)}
                  className="w-full min-h-[48px] px-5 rounded-xl bg-primary hover:bg-primary-container disabled:opacity-50 disabled:cursor-not-allowed text-on-primary text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-lg">play_arrow</span>
                  <span>
                    Iniciar entrenamiento: {selectedRoutineDay.shortName || selectedRoutineDay.name}
                  </span>
                </button>
              </div>
            </>
          ) : (
            <div className="p-8 text-center flex flex-col items-center gap-3">
              <p className="text-sm font-medium text-on-surface">
                No tienes una rutina activa configurada
              </p>
              <button
                type="button"
                onClick={() => startQuickLiveWorkout('Entrenamiento Libre')}
                className="min-h-[44px] px-5 rounded-xl bg-primary text-on-primary text-sm font-semibold cursor-pointer"
              >
                Iniciar sesión libre
              </button>
            </div>
          )}
        </section>

        {/* Recent History */}
        <section className="flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-on-surface">
              Historial reciente ({executedWorkoutsHistory.length})
            </h2>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-surface-container-low border border-outline-variant/70 self-start sm:self-auto">
              {(
                [
                  { id: 'all', label: 'Todas' },
                  { id: 'completed', label: 'Completadas' },
                  { id: 'abandoned', label: 'Canceladas' },
                ] as const
              ).map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setHistoryFilter(tab.id)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    historyFilter === tab.id
                      ? 'bg-surface-container-lowest text-on-surface shadow-xs font-semibold'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {executedWorkoutsHistory.length === 0 ? (
            <div className="vc-card rounded-2xl p-6 text-center text-sm text-on-surface-variant">
              Aún no hay entrenamientos registrados.
            </div>
          ) : (
            <div className="vc-card rounded-2xl divide-y divide-outline-variant/70 overflow-hidden">
              {executedWorkoutsHistory
                .filter(w => (historyFilter === 'all' ? true : w.status === historyFilter))
                .slice(0, 12)
                .map(workout => {
                  const isCompleted = workout.status === 'completed';
                  const startDate = new Date(workout.startedAt);
                  const dateLabel = startDate.toLocaleDateString('es-ES', {
                    day: 'numeric',
                    month: 'short',
                  });

                  return (
                    <div
                      key={workout.id}
                      className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-surface-container-low/60 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedHistoricalWorkout(workout)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2 text-xs text-on-surface-variant tabular-nums">
                          <span className={isCompleted ? 'text-primary font-medium' : 'text-amber-600 dark:text-amber-400 font-medium'}>
                            {isCompleted ? 'Completado' : 'Cancelada'}
                          </span>
                          <span>·</span>
                          <span>{dateLabel}</span>
                        </div>
                        <p className="text-sm font-semibold text-on-surface truncate mt-0.5">
                          {workout.routineDayName || workout.routineName}
                        </p>
                      </button>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right tabular-nums mr-1">
                          <p className="text-sm font-semibold text-on-surface">
                            {workout.totalTonnageKg.toLocaleString('es-ES')} kg
                          </p>
                          <p className="text-xs text-on-surface-variant">
                            {workout.totalCompletedSets} series ·{' '}
                            {Math.round((workout.durationSeconds || 0) / 60)} min
                          </p>
                        </div>
                        {isCompleted && (
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              setShareWorkoutTarget(workout);
                            }}
                            aria-label="Compartir resumen"
                            title="Compartir resumen"
                            className="p-2 rounded-lg text-on-surface-variant hover:text-primary hover:bg-primary/10 transition-colors cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center"
                          >
                            <span className="material-symbols-outlined text-lg">ios_share</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (window.confirm(`¿Deseas eliminar este entrenamiento "${workout.routineDayName || workout.routineName}" del historial?`)) {
                              deleteExecutedWorkout(workout.id);
                            }
                          }}
                          aria-label="Eliminar entrenamiento"
                          className="p-2 rounded-lg text-on-surface-variant hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center"
                        >
                          <span className="material-symbols-outlined text-lg">delete</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </section>

        {/* Historical Detail Modal */}
        {selectedHistoricalWorkout && (
          <div className="fixed inset-0 z-50 bg-inverse-surface/45 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 pt-[max(0.75rem,var(--sat))] pb-[max(0.75rem,var(--sab))]">
            <div className="bg-surface-container-lowest max-w-xl w-full max-h-[85dvh] rounded-2xl border border-outline-variant shadow-2xl flex flex-col overflow-hidden">
              <div className="p-4 sm:p-5 border-b border-outline-variant/70 flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs text-on-surface-variant">
                    {new Date(selectedHistoricalWorkout.startedAt).toLocaleString('es-ES', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </p>
                  <h3 className="text-base font-semibold text-on-surface mt-0.5">
                    {selectedHistoricalWorkout.routineName} ·{' '}
                    {selectedHistoricalWorkout.routineDayName}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedHistoricalWorkout(null)}
                  className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container-low cursor-pointer"
                >
                  <span className="material-symbols-outlined text-xl">close</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2 px-4 sm:px-5 py-3 bg-surface-container-low border-b border-outline-variant/70 text-center tabular-nums">
                <div>
                  <span className="text-[11px] text-on-surface-variant block">Tonelaje</span>
                  <span className="text-sm font-semibold text-on-surface">
                    {selectedHistoricalWorkout.totalTonnageKg.toLocaleString('es-ES')} kg
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-on-surface-variant block">Series</span>
                  <span className="text-sm font-semibold text-on-surface">
                    {selectedHistoricalWorkout.totalCompletedSets}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-on-surface-variant block">Duración</span>
                  <span className="text-sm font-semibold text-on-surface">
                    {Math.round((selectedHistoricalWorkout.durationSeconds || 0) / 60)} min
                  </span>
                </div>
              </div>

              <div className="p-4 sm:p-5 overflow-y-auto divide-y divide-outline-variant/70">
                {selectedHistoricalWorkout.exercisesSnapshot.map((ex, exIdx) => {
                  const completedSets = ex.sets.filter(s => s.completed);
                  return (
                    <div key={ex.configId || exIdx} className="py-3 first:pt-0 last:pb-0">
                      <div className="flex items-center justify-between text-sm font-semibold text-on-surface">
                        <span>{ex.exerciseName}</span>
                        <span className="text-xs text-on-surface-variant tabular-nums">
                          {completedSets.length} / {ex.sets.length}
                        </span>
                      </div>
                      {completedSets.length > 0 && (
                        <div className="mt-1.5 flex flex-col gap-1 text-xs text-on-surface-variant tabular-nums">
                          {completedSets.map(s => (
                            <div key={s.id} className="flex items-center justify-between">
                              <span>Serie {s.setNumber}</span>
                              <span className="text-on-surface font-medium">
                                {s.weightKg} kg × {s.reps} · RIR {s.rir}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="p-4 border-t border-outline-variant/70 flex items-center justify-end gap-2">
                {selectedHistoricalWorkout.status === 'completed' && (
                  <button
                    type="button"
                    onClick={() => {
                      setShareWorkoutTarget(selectedHistoricalWorkout);
                      setSelectedHistoricalWorkout(null);
                    }}
                    className="min-h-[40px] px-4 rounded-xl border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low text-on-surface text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-base text-primary">ios_share</span>
                    <span>Compartir resumen</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedHistoricalWorkout(null)}
                  className="min-h-[40px] px-5 rounded-xl bg-primary text-on-primary text-xs font-semibold cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        )}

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
  }

  // =========================================================
  // ACTIVE LIVE WORKOUT: STRONG-STYLE CLEAN LIST
  // =========================================================
  const allCompletedSets = activeLiveWorkout.exercisesSnapshot.flatMap(ex =>
    ex.sets.filter(s => s.completed)
  );
  const totalPlannedSets = activeLiveWorkout.exercisesSnapshot.reduce(
    (acc, ex) => acc + ex.sets.length,
    0
  );
  const totalCompletedSets = allCompletedSets.length;
  const sessionTonnage = activeLiveWorkout.totalTonnageKg;
  const defaultExerciseRest = activeLiveWorkout.exercisesSnapshot[0]?.restSeconds || 90;
  const maxRest = Math.max(1, restTargetSeconds || defaultExerciseRest);
  const showFloatingRestBar = isRestTimerRunning || restTimerSeconds > 0 || isRestCompletedAlert;
  const restProgressPct = Math.min(100, Math.max(0, Math.round((restTimerSeconds / maxRest) * 100)));

  return (
    <div
      className={`w-full overflow-x-hidden animate-in fade-in duration-150 ${
        showFloatingRestBar
          ? 'pb-[calc(12.5rem+var(--sab))] md:pb-32'
          : 'pb-[calc(5.5rem+var(--sab))] md:pb-12'
      }`}
    >
      {/* Clean Top Session Bar */}
      <header className="border-b border-outline-variant/80 bg-surface-container-lowest/90 backdrop-blur-md">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-3.5 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-on-surface-variant truncate">
                {activeLiveWorkout.routineName}
              </p>
              <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-on-surface truncate">
                {activeLiveWorkout.routineDayName}
              </h1>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* Mobile Finish + Overflow */}
              <div className="flex sm:hidden items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    syncSessionSeconds();
                    setFinishError(null);
                    setIsFinishModalOpen(true);
                  }}
                  className="min-h-[40px] px-3.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold cursor-pointer"
                >
                  Finalizar
                </button>
                <MobileActionMenu
                  ariaLabel="Opciones de sesión"
                  items={[
                    {
                      id: 'wake-lock',
                      label: keepScreenAwake
                        ? 'Desactivar pantalla activa'
                        : 'Mantener pantalla activa',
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

              {/* Desktop Controls */}
              <div className="hidden sm:flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleLiveSessionPause}
                  className="min-h-[38px] px-3 rounded-xl border border-outline-variant hover:bg-surface-container-low text-xs font-medium text-on-surface cursor-pointer"
                >
                  {isLiveSessionPaused ? 'Reanudar' : 'Pausar'}
                </button>
                <button
                  type="button"
                  onClick={() => setIsAbandonModalOpen(true)}
                  className="min-h-[38px] px-3 rounded-xl border border-outline-variant hover:bg-surface-container-low text-xs font-medium text-on-surface-variant hover:text-error cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    syncSessionSeconds();
                    setFinishError(null);
                    setIsFinishModalOpen(true);
                  }}
                  className="min-h-[38px] px-4 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold cursor-pointer"
                >
                  Finalizar
                </button>
              </div>
            </div>
          </div>

          {/* Telemetry & Discreet Pantalla Activa Row */}
          <div className="flex items-center justify-between gap-3 text-xs text-on-surface-variant tabular-nums">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="font-mono font-semibold text-on-surface">
                {formatTime(sessionSeconds)}
              </span>
              <span>·</span>
              <span>
                {totalCompletedSets}/{totalPlannedSets} series
              </span>
              <span>·</span>
              <span>{sessionTonnage.toLocaleString('es-ES')} kg</span>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={keepScreenAwake}
              onClick={() => setKeepScreenAwake(prev => !prev)}
              title={
                !isWakeLockSupported
                  ? 'El cronómetro se resincroniza al volver a la pantalla.'
                  : keepScreenAwake
                  ? 'Pantalla activa encendida'
                  : 'Pantalla activa desactivada'
              }
              className="inline-flex items-center gap-1.5 py-1 px-2 rounded-lg text-xs text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer shrink-0"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  isWakeLockActive
                    ? 'bg-primary'
                    : keepScreenAwake
                    ? 'bg-amber-500'
                    : 'bg-outline-variant'
                }`}
              />
              <span>Pantalla activa</span>
            </button>
          </div>

          {isDeloadWeekActive && (
            <div className="rounded-xl px-3 py-1.5 bg-primary/8 border border-primary/25 text-xs text-on-surface flex items-center justify-between gap-2">
              <span className="font-medium truncate">
                Semana de descarga activa · -35% series · RIR 2–3
              </span>
              <span className="text-[11px] text-primary font-semibold shrink-0">
                Rutina base intacta
              </span>
            </div>
          )}
        </div>
      </header>

      {/* Strong-Style Exercise List (Hairline 1px Dividers, Zero Nested Cards) */}
      <main className="max-w-3xl mx-auto px-4 sm:px-6 divide-y divide-outline-variant/80">
        {activeLiveWorkout.exercisesSnapshot.map((ex, exIdx) => {
          const exKey = ex.configId || `${ex.exerciseId}_${exIdx}`;
          const meta = exerciseMetaMap.get(exKey);
          const lastLift = meta?.lastLift || null;
          const lastSetsSummary = meta?.lastSetsSummary || null;
          const progression = meta?.progression || null;
          const nextIncompleteSet = ex.sets.find(s => !s.completed) || null;
          const draft = draftsByExercise[exKey];
          const isApplied = appliedTargetKey === exKey;
          const isProgExpanded = expandedProgKey === exKey;
          const exTonnage = ex.sets
            .filter(s => s.completed && s.type !== 'warmup')
            .reduce((sum, s) => sum + s.weightKg * s.reps, 0);

          const unitLabel = progression?.unitLabel || 'reps';
          const unitSuffix = ex.trackingMode === 'distance_time' ? unitLabel : '';
          const weightHeader =
            ex.trackingMode === 'bodyweight_reps'
              ? 'Lastre'
              : ex.trackingMode === 'distance_time'
              ? 'Carga'
              : 'kg';
          const repsHeader =
            ex.trackingMode === 'distance_time' ? (unitLabel === 'm' ? 'Metros' : 'Seg') : 'Reps';

          return (
            <section key={exKey} className="py-6 flex flex-col gap-3.5">
              {/* Exercise Header */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="text-base sm:text-lg font-semibold text-on-surface tracking-tight">
                    {ex.exerciseName}
                  </h2>
                  <span className="text-xs text-on-surface-variant tabular-nums shrink-0">
                    {ex.restSeconds}s desc.
                  </span>
                </div>

                {/* Compact Reference Line: Ant + Tactile Aplicar Meta Pill */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-on-surface-variant tabular-nums min-w-0">
                    <span>
                      {formatMuscleSubgroupLabel(ex.muscleGroup, ex.exerciseName)}
                    </span>
                    <span>·</span>
                    <span className="truncate">
                      Ant: {lastLift ? lastLift.label : '—'}
                    </span>
                  </div>

                  {progression && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleApplySuggestedTarget(exIdx, exKey, progression)}
                        className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer tabular-nums ${
                          isApplied
                            ? 'bg-primary text-on-primary'
                            : 'bg-primary/12 text-primary hover:bg-primary/18'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[14px]">
                          {isApplied ? 'check' : 'auto_fix_high'}
                        </span>
                        <span>
                          {isApplied
                            ? 'Meta aplicada'
                            : progression.actionType === 'increase_reps' &&
                                progression.lastTotalReps &&
                                progression.targetTotalReps &&
                                progression.targetTotalReps > progression.lastTotalReps
                              ? `Aplicar meta · ${
                                  progression.suggestedWeightKg
                                    ? `${progression.suggestedWeightKg} kg · `
                                    : ''
                                }${progression.lastTotalReps}→${progression.targetTotalReps}${unitSuffix}`
                              : `Aplicar meta${
                                  progression.suggestedWeightKg
                                    ? ` · ${progression.suggestedWeightKg} kg × ${progression.suggestedReps}${unitSuffix}`
                                    : ` · ${progression.suggestedReps}${unitSuffix}`
                                }`}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedProgKey(curr => (curr === exKey ? null : exKey))
                        }
                        aria-label="Ver criterio de progresión"
                        className="min-w-[32px] min-h-[32px] rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container-low cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-base">info</span>
                      </button>
                    </div>
                  )}
                </div>

                {isProgExpanded && progression && (
                  <p className="text-xs text-on-surface-variant bg-surface-container-low rounded-xl px-3 py-2 leading-relaxed">
                    {progression.rationale}
                  </p>
                )}
              </div>

              {/* Strong-Style Aligned Set Table */}
              <div className="flex flex-col gap-1.5">
                <div className="grid grid-cols-[36px_minmax(58px,1fr)_64px_54px_54px_44px] sm:grid-cols-[44px_minmax(80px,1fr)_84px_72px_68px_48px] items-center gap-1.5 sm:gap-2.5 px-1 pb-1 text-[11px] font-medium text-on-surface-variant">
                  <span className="text-center">Serie</span>
                  <span>Anterior</span>
                  <div className="flex items-center justify-center gap-0.5">
                    <span>{weightHeader}</span>
                    <button
                      type="button"
                      onClick={() => {
                        const draftWeight = draft
                          ? sanitizeNumber(draft.weight, 0, { min: 0, max: 1000, roundTo: 2 })
                          : 0;
                        const seedWeight =
                          draftWeight > 0
                            ? draftWeight
                            : progression?.suggestedWeightKg && progression.suggestedWeightKg > 0
                              ? progression.suggestedWeightKg
                              : lastLift && lastLift.weightKg > 0
                                ? lastLift.weightKg
                                : ex.sets.find(s => s.weightKg > 0)?.weightKg || 60;
                        const defaultBar: BarbellWeightOption =
                          ex.equipment === 'barra' ? 20 : 0;
                        setPlateCalcModal({
                          exKey,
                          exerciseName: ex.exerciseName,
                          initialWeightKg: seedWeight,
                          defaultBarWeightKg: defaultBar,
                        });
                      }}
                      title="Calculadora de discos y calentamiento"
                      aria-label={`Calculadora de discos y calentamiento para ${ex.exerciseName}`}
                      className="min-w-7 min-h-8 -my-1.5 rounded-md inline-flex items-center justify-center text-on-surface-variant hover:text-primary hover:bg-surface-container cursor-pointer transition-colors"
                    >
                      <span className="material-symbols-outlined text-[15px]">calculate</span>
                    </button>
                  </div>
                  <span className="text-center">{repsHeader}</span>
                  <span className="text-center">RIR</span>
                  <span className="text-center">✓</span>
                </div>

                {ex.sets.map((set, setIdx) => {
                  const prevSet = lastSetsSummary?.setsByNumber[set.setNumber];
                  const isCompleted = set.completed;
                  const isWorking = !isCompleted && nextIncompleteSet?.id === set.id;
                  const isCopied = copiedSetId === set.id;
                  const isSubmittingThis = submittingExerciseKey === exKey;
                  const setTarget =
                    progression?.perSetTargets.find(t => t.setNumber === set.setNumber) ??
                    progression?.perSetTargets[setIdx];
                  const setTargetHint =
                    !isCompleted && setTarget
                      ? setTarget.suggestedWeightKg !== null &&
                        setTarget.suggestedWeightKg > 0 &&
                        (!prevSet || setTarget.suggestedWeightKg !== prevSet.weightKg)
                        ? `Meta ${setTarget.suggestedWeightKg}×${setTarget.suggestedReps}${unitSuffix}`
                        : `Meta ${setTarget.suggestedReps}${unitSuffix}`
                      : null;

                  if (isCompleted) {
                    const overload = evaluateSetOverloadBadge(
                      set.weightKg,
                      set.reps,
                      prevSet,
                      lastSetsSummary,
                      set.type
                    );
                    return (
                      <div key={set.id} className="flex flex-col">
                        <div className="grid grid-cols-[36px_minmax(58px,1fr)_64px_54px_54px_44px] sm:grid-cols-[44px_minmax(80px,1fr)_84px_72px_68px_48px] items-center gap-1.5 sm:gap-2.5 px-1 py-1.5 rounded-xl bg-primary/6 text-sm tabular-nums">
                          <span className="text-center text-xs font-semibold text-primary">
                            {SET_TYPE_SHORT[set.type] || set.setNumber}
                          </span>
                          <span className="text-xs text-on-surface-variant truncate">
                            {prevSet ? `${prevSet.weightKg}×${prevSet.reps}${unitSuffix}` : '—'}
                          </span>
                          <span className="text-center font-semibold text-on-surface">
                            {set.weightKg}
                          </span>
                          <span className="text-center font-semibold text-on-surface">
                            {set.reps}
                          </span>
                          <span className="text-center text-xs text-on-surface-variant">
                            {set.rir ?? 2}
                          </span>
                          <div className="flex justify-center">
                            <span
                              aria-label="Serie completada"
                              className="w-11 h-11 min-h-11 rounded-xl bg-primary/15 text-primary flex items-center justify-center"
                            >
                              <span className="material-symbols-outlined text-[20px]">check</span>
                            </span>
                          </div>
                        </div>
                        {overload && (
                          <span className="pl-11 text-[11px] font-medium text-primary pt-0.5">
                            {overload.label}
                          </span>
                        )}
                      </div>
                    );
                  }

                  if (isWorking && draft) {
                    const liveOverload = evaluateSetOverloadBadge(
                      sanitizeNumber(draft.weight, 0, { min: 0, max: 1000, roundTo: 2 }),
                      sanitizeNumber(draft.reps, 0, { min: 0, max: 1000, integer: true }),
                      prevSet,
                      lastSetsSummary,
                      draft.setType
                    );
                    return (
                      <div key={set.id} className="flex flex-col">
                        <div className="grid grid-cols-[36px_minmax(58px,1fr)_64px_54px_54px_44px] sm:grid-cols-[44px_minmax(80px,1fr)_84px_72px_68px_48px] items-center gap-1.5 sm:gap-2.5 px-1 py-1 rounded-xl bg-surface-container-low/70 tabular-nums">
                          <button
                            type="button"
                            onClick={() => handleCycleSetType(exKey, draft.setType)}
                            title="Tocar para cambiar tipo de serie (Efectiva, Aprox, Drop, Fallo)"
                            className="min-h-11 rounded-lg flex items-center justify-center text-xs font-semibold text-primary hover:bg-surface-container cursor-pointer"
                          >
                            {SET_TYPE_SHORT[draft.setType] || set.setNumber}
                          </button>

                          {prevSet ? (
                            <button
                              type="button"
                              onClick={() => handleCopyPreviousSet(exKey, prevSet, set.id)}
                              title="Copiar peso y reps anteriores"
                              className="min-h-11 flex flex-col justify-center text-left leading-tight cursor-pointer tabular-nums min-w-0"
                            >
                              <span className="text-xs text-on-surface-variant hover:text-primary truncate">
                                {isCopied ? 'Copiado' : `${prevSet.weightKg}×${prevSet.reps}${unitSuffix}`}
                              </span>
                              {setTargetHint && (
                                <span className="text-[10px] font-medium text-primary/80 truncate">
                                  {setTargetHint}
                                </span>
                              )}
                            </button>
                          ) : (
                            <div className="min-h-11 flex flex-col justify-center leading-tight min-w-0">
                              <span className="text-xs text-on-surface-variant/70">—</span>
                              {setTargetHint && (
                                <span className="text-[10px] font-medium text-primary/80 truncate">
                                  {setTargetHint}
                                </span>
                              )}
                            </div>
                          )}

                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Carga serie ${set.setNumber} en kg`}
                            value={draft.weight}
                            onChange={e =>
                              updateExerciseDraft(exKey, {
                                weight: normalizeDecimalDraft(e.target.value, true),
                              })
                            }
                            onBlur={() => {
                              const clean = sanitizeNumber(draft.weight, 0, {
                                min: 0,
                                max: 1000,
                                roundTo: 2,
                              });
                              updateExerciseDraft(exKey, { weight: String(clean) });
                            }}
                            className="w-full min-h-11 px-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-center text-sm font-semibold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                          />

                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={`Repeticiones serie ${set.setNumber}`}
                            value={draft.reps}
                            onChange={e =>
                              updateExerciseDraft(exKey, {
                                reps: normalizeDecimalDraft(e.target.value, false),
                              })
                            }
                            onBlur={() => {
                              const clean = sanitizeNumber(draft.reps, 1, {
                                min: 0,
                                max: 1000,
                                integer: true,
                              });
                              updateExerciseDraft(exKey, { reps: String(clean) });
                            }}
                            className="w-full min-h-11 px-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-center text-sm font-semibold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                          />

                          <select
                            aria-label={`RIR serie ${set.setNumber}`}
                            value={draft.rir}
                            onChange={e =>
                              updateExerciseDraft(exKey, { rir: Number(e.target.value) })
                            }
                            className="w-full min-h-11 px-1 rounded-lg bg-surface-container-lowest border border-outline-variant text-center text-xs font-semibold text-on-surface tabular-nums focus:outline-none focus:border-primary cursor-pointer"
                          >
                            <option value={0}>0</option>
                            <option value={1}>1</option>
                            <option value={2}>2</option>
                            <option value={3}>3+</option>
                          </select>

                          <button
                            type="button"
                            disabled={isSubmittingThis}
                            onClick={() => handleCommitExerciseSet(exIdx, exKey)}
                            aria-label={`Registrar serie ${set.setNumber}`}
                            className="w-11 h-11 min-h-11 rounded-xl bg-primary hover:bg-primary-container text-on-primary flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <span className="material-symbols-outlined text-[20px]">
                              {isSubmittingThis ? 'sync' : 'check'}
                            </span>
                          </button>
                        </div>
                        {liveOverload && (
                          <span className="pl-11 text-[11px] font-medium text-primary pt-0.5">
                            {liveOverload.label}
                          </span>
                        )}
                      </div>
                    );
                  }

                  // Queued upcoming set
                  return (
                    <div
                      key={set.id}
                      className="grid grid-cols-[36px_minmax(58px,1fr)_64px_54px_54px_44px] sm:grid-cols-[44px_minmax(80px,1fr)_84px_72px_68px_48px] items-center gap-1.5 sm:gap-2.5 px-1 py-1 text-sm text-on-surface-variant/75 tabular-nums"
                    >
                      <span className="text-center text-xs font-medium">
                        {SET_TYPE_SHORT[set.type] || set.setNumber}
                      </span>
                      {prevSet ? (
                        <button
                          type="button"
                          onClick={() => handleCopyPreviousSet(exKey, prevSet, set.id)}
                          title="Copiar esta carga a la serie actual"
                          className="min-h-11 flex flex-col justify-center text-left leading-tight hover:text-primary cursor-pointer min-w-0"
                        >
                          <span className="text-xs truncate">
                            {isCopied ? 'Copiado' : `${prevSet.weightKg}×${prevSet.reps}${unitSuffix}`}
                          </span>
                          {setTargetHint && (
                            <span className="text-[10px] font-medium text-primary/75 truncate">
                              {setTargetHint}
                            </span>
                          )}
                        </button>
                      ) : (
                        <div className="min-h-11 flex flex-col justify-center leading-tight min-w-0">
                          <span className="text-xs">—</span>
                          {setTargetHint && (
                            <span className="text-[10px] font-medium text-primary/75 truncate">
                              {setTargetHint}
                            </span>
                          )}
                        </div>
                      )}
                      <span className="text-center text-xs">
                        {set.weightKg > 0 ? set.weightKg : '—'}
                      </span>
                      <span className="text-center text-xs">
                        {set.reps > 0 ? set.reps : set.targetRepsMin || 8}
                      </span>
                      <span className="text-center text-xs">{set.targetRir ?? 2}</span>
                      <div className="flex justify-center">
                        <span
                          aria-hidden="true"
                          className="w-11 h-11 min-h-11 rounded-xl bg-surface-container-low/60 text-on-surface-variant/40 flex items-center justify-center"
                        >
                          <span className="material-symbols-outlined text-[18px]">check</span>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Exercise Footer: + Add Set & Volume */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => addExtraLiveSet(exIdx, 'effective')}
                  className="min-h-[40px] px-3 rounded-xl text-xs font-semibold text-primary hover:bg-primary/8 inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-base">add</span>
                  <span>Añadir serie</span>
                </button>
                <span className="text-xs text-on-surface-variant tabular-nums">
                  Volumen: {exTonnage.toLocaleString('es-ES')} kg
                </span>
              </div>
            </section>
          );
        })}
      </main>

      {/* FINISH WORKOUT MODAL */}
      {isFinishModalOpen && (
        <div className="fixed inset-0 z-50 bg-inverse-surface/45 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 pt-[max(0.75rem,var(--sat))] pb-[max(0.75rem,var(--sab))] overflow-y-auto">
          <div className="bg-surface-container-lowest max-w-lg w-full max-h-[calc(100dvh-1.5rem-var(--sat)-var(--sab))] overflow-y-auto rounded-2xl border border-outline-variant shadow-2xl p-5 flex flex-col gap-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-2 border-b border-outline-variant/70">
              <h3 className="text-base font-semibold text-on-surface">Finalizar entrenamiento</h3>
              <button
                type="button"
                onClick={() => setIsFinishModalOpen(false)}
                className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container-low cursor-pointer"
              >
                <span className="material-symbols-outlined text-xl">close</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-surface-container-low tabular-nums">
              <div>
                <span className="text-xs text-on-surface-variant block">Duración</span>
                <span className="text-base font-semibold text-on-surface font-mono">
                  {formatTime(sessionSeconds)}
                </span>
              </div>
              <div>
                <span className="text-xs text-on-surface-variant block">Tonelaje</span>
                <span className="text-base font-semibold text-primary">
                  {sessionTonnage.toLocaleString('es-ES')} kg
                </span>
              </div>
              <div>
                <span className="text-xs text-on-surface-variant block">Series</span>
                <span className="text-sm font-semibold text-on-surface">
                  {totalCompletedSets} completadas
                </span>
              </div>
              <div>
                <span className="text-xs text-on-surface-variant block">RIR medio</span>
                <span className="text-sm font-semibold text-on-surface">
                  {activeLiveWorkout.averageRir ?? '—'}
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-on-surface">
                Esfuerzo de la sesión (RPE): <strong className="text-primary">{postWorkoutRpe}</strong>
              </label>
              <div className="flex items-center gap-1.5 flex-wrap">
                {[7, 7.5, 8, 8.5, 9, 9.5, 10].map(val => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setPostWorkoutRpe(val)}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer tabular-nums ${
                      postWorkoutRpe === val
                        ? 'bg-primary text-on-primary'
                        : 'bg-surface-container-low text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    {val}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-xs font-medium text-on-surface">Notas (opcional)</label>
              <textarea
                value={postWorkoutNotes}
                onChange={e => setPostWorkoutNotes(e.target.value)}
                placeholder="Sensaciones, molestias o ajustes para la próxima semana..."
                className="w-full text-sm p-3 rounded-xl bg-surface-container-low text-on-surface border border-outline-variant focus:outline-none focus:border-primary resize-none"
                rows={3}
              />
            </div>

            {finishError && (
              <div
                role="alert"
                className="rounded-xl bg-error-container/25 border border-error/30 p-3 flex flex-col gap-2 text-xs"
              >
                <span className="font-semibold text-error">{finishError}</span>
                <button
                  type="button"
                  onClick={handleSaveOfflineAndClose}
                  className="min-h-[38px] px-3 rounded-lg bg-surface-container-lowest border border-outline-variant text-on-surface font-semibold cursor-pointer"
                >
                  Guardar en dispositivo y sincronizar luego
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="button"
                disabled={submittingExerciseKey === '__finish__'}
                onClick={() => {
                  const elapsed = sanitizeDurationSeconds(
                    computeSessionElapsedSeconds(activeLiveWorkout),
                    1,
                    86400
                  );
                  setShareWorkoutTarget({
                    ...activeLiveWorkout,
                    status: 'completed',
                    completedAt: new Date().toISOString(),
                    durationSeconds: elapsed,
                    sessionRpe: sanitizeNumber(postWorkoutRpe, 8.5, { min: 1, max: 10, roundTo: 1 }),
                    notes: String(postWorkoutNotes ?? '').slice(0, 2000),
                  });
                }}
                className="min-h-[44px] px-3.5 rounded-xl border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low text-on-surface text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-base text-primary">ios_share</span>
                <span>Compartir resumen</span>
              </button>

              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  disabled={submittingExerciseKey === '__finish__'}
                  onClick={() => setIsFinishModalOpen(false)}
                  className="min-h-[44px] px-4 rounded-xl text-sm font-medium text-on-surface-variant hover:bg-surface-container-low cursor-pointer"
                >
                  Seguir
                </button>
                <button
                  type="button"
                  disabled={submittingExerciseKey === '__finish__'}
                  onClick={handleConfirmFinish}
                  className="min-h-[44px] px-5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-semibold cursor-pointer disabled:opacity-60"
                >
                  {submittingExerciseKey === '__finish__'
                    ? 'Guardando...'
                    : 'Guardar y finalizar'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ABANDON CONFIRMATION MODAL */}
      {isAbandonModalOpen && (
        <div className="fixed inset-0 z-50 bg-inverse-surface/45 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 pt-[max(0.75rem,var(--sat))] pb-[max(0.75rem,var(--sab))]">
          <div className="bg-surface-container-lowest max-w-md w-full rounded-2xl border border-outline-variant shadow-2xl p-5 flex flex-col gap-4">
            <h3 className="text-base font-semibold text-error">¿Cancelar sesión actual?</h3>
            <p className="text-sm text-on-surface-variant">
              Las series pendientes no se sumarán al tonelaje de hoy.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsAbandonModalOpen(false)}
                className="min-h-[42px] px-4 rounded-xl text-sm font-medium text-on-surface-variant hover:bg-surface-container-low cursor-pointer"
              >
                Volver
              </button>
              <button
                type="button"
                onClick={async () => {
                  setIsAbandonModalOpen(false);
                  await abandonLiveWorkout();
                }}
                className="min-h-[42px] px-4 rounded-xl bg-error/15 text-error hover:bg-error/25 text-sm font-semibold cursor-pointer"
              >
                Sí, cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CLEAN DUAL-THEME FLOATING REST TIMER BAR */}
      {showFloatingRestBar && (
        <aside
          aria-label="Temporizador de descanso"
          className={`fixed inset-x-3 bottom-[calc(4.45rem+var(--sab))] md:inset-x-auto md:right-6 md:bottom-6 md:w-[410px] z-30 rounded-2xl border backdrop-blur-xl overflow-hidden transition-colors vc-card ${
            isRestCompletedAlert
              ? 'bg-primary text-on-primary border-primary'
              : 'bg-surface-container-lowest/95 text-on-surface border-outline-variant'
          }`}
        >
          <div
            className={`w-full h-1 overflow-hidden ${
              isRestCompletedAlert ? 'bg-on-primary/20' : 'bg-surface-container-low'
            }`}
          >
            <div
              className={`h-full transition-all duration-300 ${
                isRestCompletedAlert ? 'bg-on-primary w-full' : 'bg-primary'
              }`}
              style={!isRestCompletedAlert ? { width: `${restProgressPct}%` } : undefined}
            />
          </div>

          <div className="p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={isRestCompletedAlert ? dismissRestCompletedAlert : toggleRestTimer}
                  aria-label={
                    isRestCompletedAlert
                      ? 'Confirmar descanso'
                      : isRestTimerRunning
                      ? 'Pausar descanso'
                      : 'Reanudar descanso'
                  }
                  className={`w-10 h-10 min-w-10 rounded-xl flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                    isRestCompletedAlert
                      ? 'bg-on-primary/15 text-on-primary'
                      : 'bg-primary/12 text-primary hover:bg-primary/20'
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
                    className={`text-[11px] font-medium truncate ${
                      isRestCompletedAlert ? 'text-on-primary/90' : 'text-on-surface-variant'
                    }`}
                  >
                    {isRestCompletedAlert ? 'Descanso completado' : 'Descanso'}
                  </span>
                  <div className="flex items-baseline gap-1.5 tabular-nums">
                    <span className="font-mono text-lg font-bold tracking-tight">
                      {formatTime(restTimerSeconds)}
                    </span>
                    <span
                      className={`font-mono text-xs ${
                        isRestCompletedAlert ? 'text-on-primary/80' : 'text-on-surface-variant'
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
                  className={`min-h-[38px] px-2.5 rounded-lg text-xs font-semibold tabular-nums cursor-pointer ${
                    isRestCompletedAlert
                      ? 'bg-on-primary/15 hover:bg-on-primary/25 text-on-primary'
                      : 'bg-surface-container-low hover:bg-surface-container text-on-surface'
                  }`}
                >
                  -15s
                </button>
                <button
                  type="button"
                  onClick={() => adjustRestTimer(15)}
                  className={`min-h-[38px] px-2.5 rounded-lg text-xs font-semibold tabular-nums cursor-pointer ${
                    isRestCompletedAlert
                      ? 'bg-on-primary/15 hover:bg-on-primary/25 text-on-primary'
                      : 'bg-surface-container-low hover:bg-surface-container text-on-surface'
                  }`}
                >
                  +15s
                </button>
                <button
                  type="button"
                  onClick={isRestCompletedAlert ? dismissRestCompletedAlert : skipRestTimer}
                  className={`min-h-[38px] px-2.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    isRestCompletedAlert
                      ? 'bg-on-primary text-primary'
                      : 'bg-surface-container-low hover:bg-surface-container text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {isRestCompletedAlert ? 'Listo' : 'Omitir'}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {[60, 90, 120, 180].map(preset => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => resetRestTimer(preset)}
                  className={`shrink-0 min-h-[32px] px-2.5 rounded-lg text-[11px] font-medium tabular-nums cursor-pointer ${
                    restTargetSeconds === preset && isRestTimerRunning
                      ? isRestCompletedAlert
                        ? 'bg-on-primary text-primary font-semibold'
                        : 'bg-primary text-on-primary font-semibold'
                      : isRestCompletedAlert
                      ? 'bg-on-primary/15 text-on-primary/90'
                      : 'bg-surface-container-low text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {preset}s
                </button>
              ))}
            </div>
          </div>
        </aside>
      )}

      {plateCalcModal && (
        <PlateCalculatorModal
          isOpen={Boolean(plateCalcModal)}
          onClose={() => setPlateCalcModal(null)}
          exerciseName={plateCalcModal.exerciseName}
          initialWeightKg={plateCalcModal.initialWeightKg}
          defaultBarWeightKg={plateCalcModal.defaultBarWeightKg}
          onApplyWeight={
            draftsByExercise[plateCalcModal.exKey]
              ? weightKg => {
                  updateExerciseDraft(plateCalcModal.exKey, { weight: String(weightKg) });
                }
              : undefined
          }
        />
      )}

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
