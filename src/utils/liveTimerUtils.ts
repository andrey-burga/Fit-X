import type { ExecutedWorkout } from '../types/workout';

export const LIVE_SESSION_STORAGE_KEY = 'vigor_active_live_session';
export const LIVE_REST_TIMER_STORAGE_KEY = 'vigor_live_rest_timer';

export interface PersistedRestTimerState {
  restTargetEndAt: number | null;
  restRemainingOnPauseMs: number | null;
  restDurationSeconds: number;
  isRestTimerRunning: boolean;
  alertFiredForTargetAt: number | null;
}

export const DEFAULT_REST_TIMER_STATE: PersistedRestTimerState = {
  restTargetEndAt: null,
  restRemainingOnPauseMs: 0,
  restDurationSeconds: 120,
  isRestTimerRunning: false,
  alertFiredForTargetAt: null,
};

export function normalizeLiveWorkoutTiming(
  workout: ExecutedWorkout,
  now: number = Date.now()
): ExecutedWorkout {
  const parsedStarted = workout.startedAt ? Date.parse(workout.startedAt) : NaN;
  const fallbackStart = Number.isFinite(parsedStarted)
    ? parsedStarted
    : now - Math.max(0, workout.durationSeconds || 0) * 1000;

  const sessionStartedAt =
    typeof workout.sessionStartedAt === 'number' && Number.isFinite(workout.sessionStartedAt)
      ? workout.sessionStartedAt
      : fallbackStart;

  const accumulatedPausedMs =
    typeof workout.accumulatedPausedMs === 'number' &&
    Number.isFinite(workout.accumulatedPausedMs) &&
    workout.accumulatedPausedMs >= 0
      ? workout.accumulatedPausedMs
      : 0;

  const pausedAt =
    typeof workout.pausedAt === 'number' && Number.isFinite(workout.pausedAt)
      ? workout.pausedAt
      : null;

  return {
    ...workout,
    sessionStartedAt,
    accumulatedPausedMs,
    pausedAt,
  };
}

export function computeSessionElapsedSeconds(
  workout: Pick<ExecutedWorkout, 'sessionStartedAt' | 'startedAt' | 'accumulatedPausedMs' | 'pausedAt' | 'durationSeconds'> | null | undefined,
  now: number = Date.now()
): number {
  if (!workout) return 0;

  const parsedStarted = workout.startedAt ? Date.parse(workout.startedAt) : NaN;
  const startMs =
    typeof workout.sessionStartedAt === 'number' && Number.isFinite(workout.sessionStartedAt)
      ? workout.sessionStartedAt
      : Number.isFinite(parsedStarted)
      ? parsedStarted
      : now - Math.max(0, workout.durationSeconds || 0) * 1000;

  const pausedMs =
    typeof workout.accumulatedPausedMs === 'number' &&
    Number.isFinite(workout.accumulatedPausedMs) &&
    workout.accumulatedPausedMs >= 0
      ? workout.accumulatedPausedMs
      : 0;

  const effectiveNow =
    typeof workout.pausedAt === 'number' && Number.isFinite(workout.pausedAt)
      ? workout.pausedAt
      : now;

  return Math.max(0, Math.min(86400, Math.floor((effectiveNow - startMs - pausedMs) / 1000)));
}

export function loadPersistedRestTimerState(): PersistedRestTimerState {
  try {
    const raw = localStorage.getItem(LIVE_REST_TIMER_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_REST_TIMER_STATE };
    const parsed = JSON.parse(raw);
    return {
      restTargetEndAt:
        typeof parsed?.restTargetEndAt === 'number' && Number.isFinite(parsed.restTargetEndAt)
          ? parsed.restTargetEndAt
          : null,
      restRemainingOnPauseMs:
        typeof parsed?.restRemainingOnPauseMs === 'number' && Number.isFinite(parsed.restRemainingOnPauseMs)
          ? Math.max(0, parsed.restRemainingOnPauseMs)
          : null,
      restDurationSeconds:
        typeof parsed?.restDurationSeconds === 'number' &&
        Number.isFinite(parsed.restDurationSeconds) &&
        parsed.restDurationSeconds > 0
          ? Math.round(parsed.restDurationSeconds)
          : 120,
      isRestTimerRunning: Boolean(parsed?.isRestTimerRunning),
      alertFiredForTargetAt:
        typeof parsed?.alertFiredForTargetAt === 'number' && Number.isFinite(parsed.alertFiredForTargetAt)
          ? parsed.alertFiredForTargetAt
          : null,
    };
  } catch {
    return { ...DEFAULT_REST_TIMER_STATE };
  }
}

export function savePersistedRestTimerState(state: PersistedRestTimerState): void {
  try {
    localStorage.setItem(LIVE_REST_TIMER_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Silent fallback when storage quota is unavailable
  }
}

export function clearPersistedRestTimerState(): void {
  try {
    localStorage.removeItem(LIVE_REST_TIMER_STORAGE_KEY);
  } catch {
    // Silent fallback
  }
}

export function computeRestRemainingSeconds(
  state: PersistedRestTimerState,
  now: number = Date.now()
): number {
  if (state.isRestTimerRunning && state.restTargetEndAt !== null) {
    return Math.max(0, Math.ceil((state.restTargetEndAt - now) / 1000));
  }
  if (!state.isRestTimerRunning && state.restRemainingOnPauseMs !== null) {
    return Math.max(0, Math.ceil(state.restRemainingOnPauseMs / 1000));
  }
  return 0;
}

export function playRestCompletionAlert(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([180, 90, 180]);
    }
  } catch {
    // Ignore vibration restrictions
  }

  try {
    if (typeof window !== 'undefined') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const now = ctx.currentTime;

        const playTone = (freq: number, startOffset: number, duration: number) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + startOffset);
          gain.gain.setValueAtTime(0.001, now + startOffset);
          gain.gain.exponentialRampToValueAtTime(0.18, now + startOffset + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + startOffset);
          osc.stop(now + startOffset + duration);
        };

        playTone(880, 0, 0.16);
        playTone(1046.5, 0.2, 0.24);

        window.setTimeout(() => {
          ctx.close().catch(() => {});
        }, 700);
      }
    }
  } catch {
    // Ignore Web Audio restrictions when unlocked without prior gesture
  }

  try {
    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      new Notification('¡Descanso completado!', {
        body: 'Siguiente serie lista para registrar en VigorCore.',
      });
    }
  } catch {
    // Ignore unsupported Notification constructors (e.g. iOS Safari tabs)
  }
}
