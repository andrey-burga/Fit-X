import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { CardioModality, CardioSession, RunningSessionType } from '../types';

type HistoryFilter = 'all' | 'running' | 'walk' | 'hiit';

const RUNNING_TYPE_OPTIONS: Array<{ value: RunningSessionType; label: string }> = [
  { value: 'fondo_largo', label: 'Fondo largo' },
  { value: 'rodaje_suave', label: 'Rodaje suave' },
  { value: 'tempo', label: 'Ritmo / Tempo' },
  { value: 'series', label: 'Series' },
];

const SESSION_TYPE_LABELS: Record<RunningSessionType, string> = {
  fondo_largo: 'Fondo largo',
  rodaje_suave: 'Rodaje suave',
  tempo: 'Ritmo / Tempo',
  series: 'Series',
  caminata: 'Caminata / Recuperación',
  hiit: 'HIIT / Intervalos',
};

const MODALITY_LABELS: Record<CardioModality, string> = {
  running: 'Running / Fondo',
  walk: 'Caminata / Recuperación',
  hiit: 'HIIT / Intervalos',
};

function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getMondayIsoOfCurrentWeek(): string {
  const now = new Date();
  const day = now.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday);
  const y = monday.getFullYear();
  const m = String(monday.getMonth() + 1).padStart(2, '0');
  const d = String(monday.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getSundayIsoOfCurrentWeek(): string {
  const now = new Date();
  const day = now.getDay();
  const diffToSunday = day === 0 ? 0 : 7 - day;
  const sunday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToSunday);
  const y = sunday.getFullYear();
  const m = String(sunday.getMonth() + 1).padStart(2, '0');
  const d = String(sunday.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatPace(paceSecPerKm?: number): string {
  if (!paceSecPerKm || !Number.isFinite(paceSecPerKm) || paceSecPerKm <= 0) {
    return '—';
  }
  const rounded = Math.round(paceSecPerKm);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${String(secs).padStart(2, '0')} min/km`;
}

function formatDuration(totalSeconds?: number, fallbackMinutes?: number): string {
  const secsTotal =
    typeof totalSeconds === 'number' && Number.isFinite(totalSeconds) && totalSeconds > 0
      ? Math.round(totalSeconds)
      : Math.max(0, Math.round((fallbackMinutes || 0) * 60));

  if (secsTotal <= 0) return '0 min';

  const hours = Math.floor(secsTotal / 3600);
  const mins = Math.floor((secsTotal % 3600) / 60);
  const secs = secsTotal % 60;

  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, '0')}m`;
  }
  if (secs > 0) {
    return `${mins}:${String(secs).padStart(2, '0')} min`;
  }
  return `${mins} min`;
}

function formatDisplayDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dateObj = new Date(y, m - 1, d);
  return dateObj.toLocaleDateString('es-CO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function getRpeDescriptor(rpe: number): string {
  if (rpe <= 3) return 'Suave / Recuperación';
  if (rpe <= 5) return 'Moderado / Controlado';
  if (rpe <= 7) return 'Exigente / Sostenido';
  if (rpe <= 9) return 'Muy intenso';
  return 'Esfuerzo máximo';
}

function resolveSessionModality(session: CardioSession): CardioModality {
  if (session.modality === 'running' || session.modality === 'walk' || session.modality === 'hiit') {
    return session.modality;
  }
  const lower = `${session.title} ${session.details || ''}`.toLowerCase();
  if (lower.includes('hiit') || lower.includes('interval')) return 'hiit';
  if (lower.includes('caminat') || lower.includes('recuper')) return 'walk';
  return 'running';
}

function resolveSessionTypeLabel(session: CardioSession): string {
  if (session.sessionType && SESSION_TYPE_LABELS[session.sessionType]) {
    return SESSION_TYPE_LABELS[session.sessionType];
  }
  return session.title || MODALITY_LABELS[resolveSessionModality(session)];
}

export const CardioHiitView: React.FC = () => {
  const {
    cardioSessions,
    addCardioSession,
    updateCardioSession,
    deleteCardioSession,
    athletePreferences,
    updateAthletePreferences,
    showToast,
  } = useApp();

  const loggerRef = useRef<HTMLDivElement | null>(null);

  // Form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [modality, setModality] = useState<CardioModality>('running');
  const [date, setDate] = useState<string>(getTodayIsoDate());
  const [runningType, setRunningType] = useState<RunningSessionType>('fondo_largo');
  const [distanceInput, setDistanceInput] = useState<string>('10');
  const [minutesInput, setMinutesInput] = useState<string>('52');
  const [secondsInput, setSecondsInput] = useState<string>('00');
  const [roundsInput, setRoundsInput] = useState<string>('10');
  const [rpe, setRpe] = useState<number>(6);
  const [notes, setNotes] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Editable long-run goal state
  const storedGoal = athletePreferences.longRunGoalKm && athletePreferences.longRunGoalKm > 0
    ? athletePreferences.longRunGoalKm
    : 24;
  const [isEditingGoal, setIsEditingGoal] = useState<boolean>(false);
  const [goalDraft, setGoalDraft] = useState<string>(String(storedGoal));
  const [isSavingGoal, setIsSavingGoal] = useState<boolean>(false);

  // History filter & inline delete confirmation
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!isEditingGoal) {
      setGoalDraft(String(storedGoal));
    }
  }, [storedGoal, isEditingGoal]);

  // Live pace calculation
  const liveMetrics = useMemo(() => {
    const mins = Math.max(0, parseInt(minutesInput || '0', 10) || 0);
    const secs = Math.max(0, Math.min(59, parseInt(secondsInput || '0', 10) || 0));
    const totalSeconds = mins * 60 + secs;
    const dist = parseFloat(distanceInput.replace(',', '.'));
    const validDist = Number.isFinite(dist) && dist > 0 ? dist : 0;

    if (modality === 'hiit' || totalSeconds <= 0 || validDist <= 0) {
      return {
        totalSeconds,
        validDist,
        paceSecPerKm: undefined as number | undefined,
        speedKmh: undefined as number | undefined,
      };
    }

    const paceSecPerKm = Math.round(totalSeconds / validDist);
    const speedKmh = validDist / (totalSeconds / 3600);
    return { totalSeconds, validDist, paceSecPerKm, speedKmh };
  }, [distanceInput, minutesInput, secondsInput, modality]);

  // KPIs grounded strictly on saved cardioSessions
  const kpis = useMemo(() => {
    const weekStart = getMondayIsoOfCurrentWeek();
    const weekEnd = getSundayIsoOfCurrentWeek();
    const currentMonthPrefix = getTodayIsoDate().slice(0, 7);

    let weekKm = 0;
    let monthKm = 0;
    let longestRunKm = 0;
    let longestRunMeta = 'Sin fondos registrados';

    const runningWithPace: Array<{ date: string; distanceKm: number; totalSec: number }> = [];

    for (const s of cardioSessions) {
      const sMod = resolveSessionModality(s);
      const dist = typeof s.distanceKm === 'number' && Number.isFinite(s.distanceKm) && s.distanceKm > 0
        ? s.distanceKm
        : 0;
      const secs =
        typeof s.durationSeconds === 'number' && Number.isFinite(s.durationSeconds) && s.durationSeconds > 0
          ? s.durationSeconds
          : Math.round((s.durationMinutes || 0) * 60);

      if (dist > 0) {
        if (s.date >= weekStart && s.date <= weekEnd) {
          weekKm += dist;
        }
        if (s.date.startsWith(currentMonthPrefix)) {
          monthKm += dist;
        }
        if (sMod === 'running' && dist > longestRunKm) {
          longestRunKm = dist;
          longestRunMeta = `${resolveSessionTypeLabel(s)} · ${formatDisplayDate(s.date)}`;
        }
        if (sMod === 'running' && secs > 0) {
          runningWithPace.push({ date: s.date, distanceKm: dist, totalSec: secs });
        }
      }
    }

    runningWithPace.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const recentRuns = runningWithPace.slice(0, 8);
    const recentDist = recentRuns.reduce((sum, r) => sum + r.distanceKm, 0);
    const recentSec = recentRuns.reduce((sum, r) => sum + r.totalSec, 0);
    const avgPaceSecPerKm = recentDist > 0 ? Math.round(recentSec / recentDist) : undefined;

    const goalPct = storedGoal > 0 ? Math.min(100, Math.round((longestRunKm / storedGoal) * 100)) : 0;
    const remainingToGoalKm = Math.max(0, Number((storedGoal - longestRunKm).toFixed(1)));

    return {
      weekKm: Number(weekKm.toFixed(1)),
      monthKm: Number(monthKm.toFixed(1)),
      longestRunKm: Number(longestRunKm.toFixed(1)),
      longestRunMeta,
      avgPaceSecPerKm,
      recentRunsCount: recentRuns.length,
      goalPct,
      remainingToGoalKm,
    };
  }, [cardioSessions, storedGoal]);

  // Sorted & filtered history
  const sortedHistory = useMemo(() => {
    const filtered = cardioSessions.filter(s => {
      if (historyFilter === 'all') return true;
      return resolveSessionModality(s) === historyFilter;
    });
    return [...filtered].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }, [cardioSessions, historyFilter]);

  const resetForm = (keepDate = true) => {
    setEditingId(null);
    setModality('running');
    if (!keepDate) setDate(getTodayIsoDate());
    setRunningType('fondo_largo');
    setDistanceInput('10');
    setMinutesInput('52');
    setSecondsInput('00');
    setRoundsInput('10');
    setRpe(6);
    setNotes('');
    setFormError(null);
  };

  const handleStartEdit = (session: CardioSession) => {
    const mod = resolveSessionModality(session);
    const totalSecs =
      typeof session.durationSeconds === 'number' && session.durationSeconds > 0
        ? Math.round(session.durationSeconds)
        : Math.max(60, Math.round((session.durationMinutes || 1) * 60));
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;

    setEditingId(session.id);
    setModality(mod);
    setDate(/^\d{4}-\d{2}-\d{2}$/.test(session.date) ? session.date : getTodayIsoDate());
    if (mod === 'running') {
      const validType: RunningSessionType =
        session.sessionType === 'fondo_largo' ||
        session.sessionType === 'rodaje_suave' ||
        session.sessionType === 'tempo' ||
        session.sessionType === 'series'
          ? session.sessionType
          : 'rodaje_suave';
      setRunningType(validType);
    }
    setDistanceInput(session.distanceKm !== undefined ? String(session.distanceKm) : '');
    setMinutesInput(String(mins));
    setSecondsInput(String(secs).padStart(2, '0'));
    setRoundsInput(session.rounds !== undefined ? String(session.rounds) : '10');
    setRpe(typeof session.rpe === 'number' ? session.rpe : 6);
    setNotes(session.notes || (session.details !== 'Sin notas registradas' ? session.details : '') || '');
    setFormError(null);
    loggerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setFormError('Selecciona una fecha válida.');
      return;
    }

    const mins = parseInt(minutesInput || '0', 10);
    const secs = parseInt(secondsInput || '0', 10);
    if (!Number.isFinite(mins) || mins < 0 || !Number.isFinite(secs) || secs < 0 || secs > 59) {
      setFormError('Ingresa una duración válida (minutos y segundos entre 0 y 59).');
      return;
    }

    const totalSeconds = mins * 60 + secs;
    if (totalSeconds < 10 || totalSeconds > 36000) {
      setFormError('La duración total debe estar entre 10 segundos y 10 horas.');
      return;
    }

    const durationMinutes = Number(Math.max(0.1, totalSeconds / 60).toFixed(2));
    const trimmedNotes = notes.trim();

    let sessionPayload: Omit<CardioSession, 'id'>;

    if (modality === 'hiit') {
      const rounds = parseInt(roundsInput || '0', 10);
      if (!Number.isFinite(rounds) || rounds < 1 || rounds > 200) {
        setFormError('Ingresa entre 1 y 200 rondas o intervalos.');
        return;
      }
      sessionPayload = {
        date,
        title: `HIIT · ${rounds} rondas`,
        details: trimmedNotes || `${rounds} rondas de intervalos`,
        modality: 'hiit',
        sessionType: 'hiit',
        durationMinutes,
        durationSeconds: totalSeconds,
        rounds,
        rpe,
        notes: trimmedNotes || undefined,
      };
    } else {
      const dist = parseFloat(distanceInput.replace(',', '.'));
      if (!Number.isFinite(dist) || dist <= 0 || dist > 300) {
        setFormError('Ingresa una distancia mayor a 0 km (máximo 300 km).');
        return;
      }
      const cleanDist = Number(dist.toFixed(2));
      const paceSecPerKm = Math.round(totalSeconds / cleanDist);
      const chosenType: RunningSessionType = modality === 'walk' ? 'caminata' : runningType;
      const typeLabel = SESSION_TYPE_LABELS[chosenType];

      sessionPayload = {
        date,
        title: typeLabel,
        details: trimmedNotes || `${cleanDist} km · ${formatPace(paceSecPerKm)}`,
        modality,
        sessionType: chosenType,
        distanceKm: cleanDist,
        durationMinutes,
        durationSeconds: totalSeconds,
        paceSecPerKm,
        rpe,
        notes: trimmedNotes || undefined,
      };
    }

    setIsSubmitting(true);
    try {
      if (editingId) {
        await updateCardioSession(editingId, sessionPayload);
      } else {
        await addCardioSession(sessionPayload);
      }
      resetForm(true);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveGoal = async () => {
    const parsed = parseFloat(goalDraft.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 250) {
      showToast('La meta debe estar entre 1 y 250 km', 'warning');
      return;
    }
    const cleanGoal = Number(parsed.toFixed(1));
    setIsSavingGoal(true);
    const res = await updateAthletePreferences({ longRunGoalKm: cleanGoal }, { silent: true });
    setIsSavingGoal(false);
    if (res.success) {
      setIsEditingGoal(false);
      showToast(`Meta de fondo largo actualizada a ${cleanGoal} km`);
    } else {
      showToast(res.error || 'No se pudo guardar la meta', 'warning');
    }
  };

  return (
    <div className="p-3.5 sm:p-6 max-w-7xl mx-auto w-full space-y-3.5 sm:space-y-6 pb-8 overflow-x-hidden">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4 border-b border-outline-variant/40 pb-3 sm:pb-4">
        <div>
          <p className="hidden sm:block font-label-sm text-label-sm uppercase tracking-wider text-primary font-semibold mb-1">
            Entrenamiento
          </p>
          <h1 className="font-headline-lg text-2xl sm:text-3xl font-bold tracking-tight text-on-surface">
            Running &amp; Cardio
          </h1>
          <p className="hidden sm:block text-sm text-on-surface-variant mt-1 max-w-2xl">
            Control semanal de kilómetros, cálculo automático de ritmo por kilómetro, progreso de fondo largo y acondicionamiento HIIT.
          </p>
        </div>
      </header>

      {/* 4 KPI Cards */}
      <section aria-label="Resumen de rendimiento" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        {/* KPI 1: Km esta semana */}
        <div className="bg-surface-container-lowest border border-outline-variant/40 rounded-xl p-3.5 sm:p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-on-surface-variant">
            <span className="text-xs font-semibold uppercase tracking-wider">Km esta semana</span>
            <span className="material-symbols-outlined text-lg text-primary">directions_run</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="font-headline-md text-3xl font-bold text-on-surface tabular-nums">
              {kpis.weekKm.toFixed(1)}
            </span>
            <span className="text-sm font-medium text-on-surface-variant">km</span>
          </div>
          <p className="text-xs text-on-surface-variant tabular-nums">
            {kpis.monthKm.toFixed(1)} km acumulados este mes
          </p>
        </div>

        {/* KPI 2: Fondo más largo */}
        <div className="bg-surface-container-lowest border border-outline-variant/40 rounded-xl p-3.5 sm:p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-on-surface-variant">
            <span className="text-xs font-semibold uppercase tracking-wider">Fondo más largo</span>
            <span className="material-symbols-outlined text-lg text-primary">flag</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="font-headline-md text-3xl font-bold text-on-surface tabular-nums">
              {kpis.longestRunKm > 0 ? kpis.longestRunKm.toFixed(1) : '0.0'}
            </span>
            <span className="text-sm font-medium text-on-surface-variant">km</span>
          </div>
          <p className="text-xs text-on-surface-variant truncate">{kpis.longestRunMeta}</p>
        </div>

        {/* KPI 3: Ritmo medio reciente */}
        <div className="bg-surface-container-lowest border border-outline-variant/40 rounded-xl p-3.5 sm:p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-on-surface-variant">
            <span className="text-xs font-semibold uppercase tracking-wider">Ritmo medio reciente</span>
            <span className="material-symbols-outlined text-lg text-primary">speed</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="font-headline-md text-3xl font-bold text-on-surface tabular-nums">
              {kpis.avgPaceSecPerKm ? formatPace(kpis.avgPaceSecPerKm).replace(' min/km', '') : '—'}
            </span>
            {kpis.avgPaceSecPerKm && (
              <span className="text-sm font-medium text-on-surface-variant">min/km</span>
            )}
          </div>
          <p className="text-xs text-on-surface-variant">
            {kpis.recentRunsCount > 0
              ? `Promedio de tus últimas ${kpis.recentRunsCount} salidas`
              : 'Registra una salida para ver tu ritmo'}
          </p>
        </div>

        {/* KPI 4: Meta de fondo largo (editable) */}
        <div className="bg-surface-container-lowest border border-outline-variant/40 rounded-xl p-3.5 sm:p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
              Meta de fondo largo
            </span>
            {!isEditingGoal && (
              <button
                type="button"
                onClick={() => {
                  setGoalDraft(String(storedGoal));
                  setIsEditingGoal(true);
                }}
                className="min-h-9 sm:min-h-0 px-2 py-1 text-xs font-semibold text-primary hover:underline cursor-pointer"
              >
                Editar
              </button>
            )}
          </div>

          {isEditingGoal ? (
            <div className="space-y-2 pt-1">
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="0.5"
                  min="1"
                  max="250"
                  value={goalDraft}
                  onChange={e => setGoalDraft(e.target.value)}
                  aria-label="Meta de fondo largo en kilómetros"
                  className="w-24 min-h-10 sm:min-h-0 px-2.5 py-1.5 text-sm font-semibold rounded-lg border border-outline-variant bg-surface text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
                <span className="text-xs text-on-surface-variant font-medium">km</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSavingGoal}
                  onClick={handleSaveGoal}
                  className="min-h-10 sm:min-h-0 px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-lg bg-primary text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {isSavingGoal ? 'Guardando...' : 'Guardar'}
                </button>
                <button
                  type="button"
                  onClick={() => setIsEditingGoal(false)}
                  className="min-h-10 sm:min-h-0 px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-lg bg-surface-container text-on-surface-variant text-xs font-medium cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-baseline justify-between gap-2">
                <div className="flex items-baseline gap-1.5">
                  <span className="font-headline-md text-3xl font-bold text-on-surface tabular-nums">
                    {storedGoal}
                  </span>
                  <span className="text-sm font-medium text-on-surface-variant">km objetivo</span>
                </div>
                <span className="text-xs font-semibold text-primary tabular-nums">{kpis.goalPct}%</span>
              </div>
              <div className="w-full h-2 bg-surface-container rounded-md overflow-hidden">
                <div
                  className="h-full bg-primary transition-all duration-300"
                  style={{ width: `${kpis.goalPct}%` }}
                />
              </div>
              <p className="text-xs text-on-surface-variant tabular-nums">
                {kpis.remainingToGoalKm <= 0
                  ? 'Meta alcanzada en tu fondo más largo'
                  : `Faltan ${kpis.remainingToGoalKm.toFixed(1)} km para tu objetivo`}
              </p>
            </>
          )}
        </div>
      </section>

      {/* Quick Logger + Weekly Summary Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-6 items-start">
        {/* Quick Logger Form */}
        <section
          ref={loggerRef}
          id="quick-logger-card"
          className="lg:col-span-5 bg-surface-container-lowest border border-outline-variant/40 rounded-xl p-3.5 sm:p-5 space-y-3.5 sm:space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-title-md text-lg font-bold text-on-surface">
                {editingId ? 'Editar sesión registrada' : 'Registrar sesión'}
              </h2>
              <p className="hidden sm:block text-xs text-on-surface-variant mt-0.5">
                {editingId
                  ? 'Actualiza los datos de tu salida guardada.'
                  : 'Calcula tu ritmo automáticamente al ingresar distancia y tiempo.'}
              </p>
            </div>
            {editingId && (
              <button
                type="button"
                onClick={() => resetForm(false)}
                className="min-h-10 sm:min-h-0 px-2.5 py-1.5 rounded-lg bg-surface-container text-xs font-semibold text-on-surface-variant hover:text-on-surface cursor-pointer"
              >
                Cancelar edición
              </button>
            )}
          </div>

          {/* Modality Segmented Control */}
          <div
            role="tablist"
            aria-label="Modalidad de sesión"
            className="grid grid-cols-3 gap-1 p-1 bg-surface-container-low rounded-lg border border-outline-variant/30"
          >
            {(
              [
                { id: 'running', label: 'Running' },
                { id: 'walk', label: 'Caminata' },
                { id: 'hiit', label: 'HIIT' },
              ] as Array<{ id: CardioModality; label: string }>
            ).map(tab => {
              const active = modality === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setModality(tab.id);
                    setFormError(null);
                  }}
                  className={`min-h-11 sm:min-h-0 py-2 px-2 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-primary text-on-primary shadow-xs'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5 sm:space-y-4">
            {/* Fecha & Tipo */}
            <div className={`grid gap-3 ${modality === 'running' ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
              <div>
                <label htmlFor="cardio-date" className="block text-xs font-semibold text-on-surface-variant mb-1">
                  Fecha
                </label>
                <input
                  id="cardio-date"
                  type="date"
                  value={date}
                  onChange={e => setDate(e.target.value)}
                  className="w-full min-h-11 px-3 py-2 rounded-lg border border-outline-variant/60 bg-surface text-sm text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
              </div>

              {modality === 'running' && (
                <div>
                  <label htmlFor="running-type" className="block text-xs font-semibold text-on-surface-variant mb-1">
                    Tipo de sesión
                  </label>
                  <select
                    id="running-type"
                    value={runningType}
                    onChange={e => setRunningType(e.target.value as RunningSessionType)}
                    className="w-full min-h-11 px-3 py-2 rounded-lg border border-outline-variant/60 bg-surface text-sm text-on-surface focus:outline-none focus:border-primary"
                  >
                    {RUNNING_TYPE_OPTIONS.map(opt => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {modality === 'hiit' ? (
              <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                <div>
                  <label htmlFor="hiit-minutes" className="block text-xs font-semibold text-on-surface-variant mb-1">
                    Minutos
                  </label>
                  <input
                    id="hiit-minutes"
                    type="number"
                    min="0"
                    max="600"
                    value={minutesInput}
                    onChange={e => setMinutesInput(e.target.value)}
                    className="w-full min-h-11 px-3 py-2 rounded-lg border border-outline-variant/60 bg-surface text-sm text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label htmlFor="hiit-seconds" className="block text-xs font-semibold text-on-surface-variant mb-1">
                    Segundos
                  </label>
                  <input
                    id="hiit-seconds"
                    type="number"
                    min="0"
                    max="59"
                    value={secondsInput}
                    onChange={e => setSecondsInput(e.target.value)}
                    className="w-full min-h-11 px-3 py-2 rounded-lg border border-outline-variant/60 bg-surface text-sm text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label htmlFor="hiit-rounds" className="block text-xs font-semibold text-on-surface-variant mb-1">
                    Rondas
                  </label>
                  <input
                    id="hiit-rounds"
                    type="number"
                    min="1"
                    max="200"
                    value={roundsInput}
                    onChange={e => setRoundsInput(e.target.value)}
                    className="w-full min-h-11 px-3 py-2 rounded-lg border border-outline-variant/60 bg-surface text-sm text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                  <div>
                    <label htmlFor="run-distance" className="block text-xs font-semibold text-on-surface-variant mb-1">
                      Distancia (km)
                    </label>
                    <input
                      id="run-distance"
                      type="number"
                      step="0.01"
                      min="0.1"
                      max="300"
                      placeholder="10.0"
                      value={distanceInput}
                      onChange={e => setDistanceInput(e.target.value)}
                      className="w-full min-h-11 px-3 py-2 rounded-lg border border-outline-variant/60 bg-surface text-sm font-semibold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                    />
                  </div>
                  <div>
                    <label htmlFor="run-minutes" className="block text-xs font-semibold text-on-surface-variant mb-1">
                      Minutos
                    </label>
                    <input
                      id="run-minutes"
                      type="number"
                      min="0"
                      max="600"
                      value={minutesInput}
                      onChange={e => setMinutesInput(e.target.value)}
                      className="w-full min-h-11 px-3 py-2 rounded-lg border border-outline-variant/60 bg-surface text-sm text-on-surface tabular-nums focus:outline-none focus:border-primary"
                    />
                  </div>
                  <div>
                    <label htmlFor="run-seconds" className="block text-xs font-semibold text-on-surface-variant mb-1">
                      Segundos
                    </label>
                    <input
                      id="run-seconds"
                      type="number"
                      min="0"
                      max="59"
                      value={secondsInput}
                      onChange={e => setSecondsInput(e.target.value)}
                      className="w-full min-h-11 px-3 py-2 rounded-lg border border-outline-variant/60 bg-surface text-sm text-on-surface tabular-nums focus:outline-none focus:border-primary"
                    />
                  </div>
                </div>

                {/* Live Pace Display */}
                <div className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-surface-container-low border-0 sm:border sm:border-outline-variant/30">
                  <span className="text-xs font-semibold text-on-surface-variant">Ritmo calculado</span>
                  <div className="flex items-baseline gap-2 tabular-nums">
                    <span className="text-base font-bold text-primary">
                      {liveMetrics.paceSecPerKm ? formatPace(liveMetrics.paceSecPerKm) : 'Ingresa distancia y tiempo'}
                    </span>
                    {liveMetrics.speedKmh && liveMetrics.speedKmh > 0 && (
                      <span className="text-xs text-on-surface-variant">
                        ({liveMetrics.speedKmh.toFixed(1)} km/h)
                      </span>
                    )}
                  </div>
                </div>
              </>
            )}

            {/* RPE 1–10 */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-semibold text-on-surface-variant">Esfuerzo percibido (RPE)</span>
                <span className="text-xs font-medium text-on-surface tabular-nums">
                  {rpe}/10 · {getRpeDescriptor(rpe)}
                </span>
              </div>
              <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5 sm:gap-1">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(val => {
                  const selected = rpe === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setRpe(val)}
                      aria-label={`RPE ${val}`}
                      aria-pressed={selected}
                      className={`min-h-11 sm:min-h-0 py-1.5 rounded-md text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                        selected
                          ? 'bg-primary text-on-primary'
                          : 'bg-surface-container-low text-on-surface-variant hover:bg-surface-container'
                      }`}
                    >
                      {val}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Notas */}
            <div>
              <label htmlFor="cardio-notes" className="block text-xs font-semibold text-on-surface-variant mb-1">
                Notas (terreno, hidratación, sensaciones)
              </label>
              <textarea
                id="cardio-notes"
                rows={2}
                maxLength={500}
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder={
                  modality === 'hiit'
                    ? 'Ej. 10x 30s fuerte / 60s suave en pista o bicicleta...'
                    : 'Ej. Terreno plano, hidratación cada 5 km, piernas frescas...'
                }
                className="w-full px-3 py-2 rounded-lg border border-outline-variant/60 bg-surface text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:border-primary resize-none"
              />
            </div>

            {formError && (
              <p className="text-xs font-medium text-error bg-error-container/20 px-3 py-2 rounded-lg">
                {formError}
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full min-h-11 py-2.5 px-4 rounded-lg bg-primary text-on-primary text-sm font-semibold hover:opacity-95 transition-opacity disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
            >
              <span className="material-symbols-outlined text-lg">
                {editingId ? 'save' : 'add_circle'}
              </span>
              <span>
                {isSubmitting
                  ? 'Guardando...'
                  : editingId
                    ? 'Guardar cambios'
                    : 'Guardar sesión'}
              </span>
            </button>
          </form>
        </section>

        {/* Session History */}
        <section className="lg:col-span-7 bg-surface-container-lowest border border-outline-variant/40 rounded-xl p-3.5 sm:p-5 space-y-3.5 sm:space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-title-md text-lg font-bold text-on-surface">Historial de sesiones</h2>
              <p className="text-xs text-on-surface-variant mt-0.5 tabular-nums">
                {sortedHistory.length} {sortedHistory.length === 1 ? 'sesión registrada' : 'sesiones registradas'}
              </p>
            </div>

            <div className="flex flex-nowrap items-center gap-1 p-1 bg-surface-container-low rounded-lg border border-outline-variant/30 w-full sm:w-auto overflow-x-auto no-scrollbar">
              {(
                [
                  { id: 'all', label: 'Todas' },
                  { id: 'running', label: 'Running' },
                  { id: 'walk', label: 'Caminata' },
                  { id: 'hiit', label: 'HIIT' },
                ] as Array<{ id: HistoryFilter; label: string }>
              ).map(f => {
                const active = historyFilter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setHistoryFilter(f.id)}
                    className={`shrink-0 whitespace-nowrap min-h-10 sm:min-h-0 px-3 sm:px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-primary text-on-primary'
                        : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
          </div>

          {sortedHistory.length === 0 ? (
            <div className="py-12 px-4 text-center border border-dashed border-outline-variant/50 rounded-xl space-y-2">
              <span className="material-symbols-outlined text-3xl text-on-surface-variant/60">
                directions_run
              </span>
              <p className="text-sm font-semibold text-on-surface">No hay sesiones en esta vista</p>
              <p className="text-xs text-on-surface-variant max-w-sm mx-auto">
                Registra tu primera salida de running, caminata o sesión HIIT desde el formulario para empezar a seguir tus kilómetros y ritmos.
              </p>
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-outline-variant/40 text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant">
                      <th className="py-2.5 pr-3">Fecha</th>
                      <th className="py-2.5 px-3">Sesión</th>
                      <th className="py-2.5 px-3 text-right">Distancia</th>
                      <th className="py-2.5 px-3 text-right">Duración</th>
                      <th className="py-2.5 px-3 text-right">Ritmo / Detalle</th>
                      <th className="py-2.5 px-3 text-center">RPE</th>
                      <th className="py-2.5 pl-3 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant/30 text-sm">
                    {sortedHistory.map(session => {
                      const mod = resolveSessionModality(session);
                      const typeLabel = resolveSessionTypeLabel(session);
                      const isConfirming = confirmDeleteId === session.id;
                      const displayNotes =
                        session.notes ||
                        (session.details && session.details !== 'Sin notas registradas' ? session.details : '');

                      return (
                        <tr key={session.id} className="hover:bg-surface-container-low/50 transition-colors align-top">
                          <td className="py-3 pr-3 whitespace-nowrap text-xs font-medium text-on-surface-variant tabular-nums">
                            {formatDisplayDate(session.date)}
                          </td>
                          <td className="py-3 px-3 min-w-[170px]">
                            <div className="flex items-center gap-2">
                              <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-surface-container text-on-surface">
                                {typeLabel}
                              </span>
                            </div>
                            {displayNotes && (
                              <p className="text-xs text-on-surface-variant mt-1 line-clamp-2">
                                {displayNotes}
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap font-semibold text-on-surface tabular-nums">
                            {session.distanceKm ? `${session.distanceKm.toFixed(2).replace(/\.00$/, '.0')} km` : '—'}
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap text-on-surface tabular-nums">
                            {formatDuration(session.durationSeconds, session.durationMinutes)}
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap font-medium text-primary tabular-nums">
                            {mod === 'hiit'
                              ? session.rounds
                                ? `${session.rounds} rondas`
                                : 'HIIT'
                              : formatPace(session.paceSecPerKm)}
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap tabular-nums">
                            {session.rpe ? (
                              <span className="text-xs font-semibold text-on-surface">{session.rpe}/10</span>
                            ) : (
                              <span className="text-xs text-on-surface-variant">—</span>
                            )}
                          </td>
                          <td className="py-3 pl-3 text-right whitespace-nowrap">
                            {isConfirming ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    deleteCardioSession(session.id);
                                    setConfirmDeleteId(null);
                                  }}
                                  className="px-2 py-1 rounded-md bg-error text-on-error text-xs font-semibold cursor-pointer"
                                >
                                  Confirmar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1 rounded-md bg-surface-container text-on-surface-variant text-xs font-medium cursor-pointer"
                                >
                                  Cancelar
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleStartEdit(session)}
                                  aria-label={`Editar ${typeLabel}`}
                                  title="Editar sesión"
                                  className="p-1.5 rounded-md text-on-surface-variant hover:bg-surface-container hover:text-on-surface cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-base">edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(session.id)}
                                  aria-label={`Eliminar ${typeLabel}`}
                                  title="Eliminar sesión"
                                  className="p-1.5 rounded-md text-on-surface-variant hover:bg-error-container/30 hover:text-error cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-base">delete</span>
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden space-y-3">
                {sortedHistory.map(session => {
                  const mod = resolveSessionModality(session);
                  const typeLabel = resolveSessionTypeLabel(session);
                  const isConfirming = confirmDeleteId === session.id;
                  const displayNotes =
                    session.notes ||
                    (session.details && session.details !== 'Sin notas registradas' ? session.details : '');

                  return (
                    <article
                      key={session.id}
                      className="p-3.5 rounded-xl border border-outline-variant/40 bg-surface space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold bg-surface-container text-on-surface">
                            {typeLabel}
                          </span>
                          <p className="text-xs text-on-surface-variant mt-1 tabular-nums">
                            {formatDisplayDate(session.date)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          {isConfirming ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  deleteCardioSession(session.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="min-h-9 px-2.5 py-1 rounded-md bg-error text-on-error text-xs font-semibold cursor-pointer"
                              >
                                Eliminar
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="min-h-9 px-2.5 py-1 rounded-md bg-surface-container text-on-surface-variant text-xs cursor-pointer"
                              >
                                No
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => handleStartEdit(session)}
                                aria-label="Editar sesión"
                                className="min-h-10 min-w-10 inline-flex items-center justify-center rounded-md text-on-surface-variant hover:bg-surface-container"
                              >
                                <span className="material-symbols-outlined text-base">edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(session.id)}
                                aria-label="Eliminar sesión"
                                className="min-h-10 min-w-10 inline-flex items-center justify-center rounded-md text-on-surface-variant hover:text-error"
                              >
                                <span className="material-symbols-outlined text-base">delete</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 pt-1 border-t border-outline-variant/30 text-xs tabular-nums">
                        <div>
                          <span className="block text-[11px] text-on-surface-variant">Distancia</span>
                          <span className="font-semibold text-on-surface">
                            {session.distanceKm ? `${session.distanceKm.toFixed(1)} km` : '—'}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[11px] text-on-surface-variant">Duración</span>
                          <span className="font-semibold text-on-surface">
                            {formatDuration(session.durationSeconds, session.durationMinutes)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[11px] text-on-surface-variant">
                            {mod === 'hiit' ? 'Rondas' : 'Ritmo'}
                          </span>
                          <span className="font-semibold text-primary">
                            {mod === 'hiit'
                              ? session.rounds
                                ? `${session.rounds} rondas`
                                : 'HIIT'
                              : formatPace(session.paceSecPerKm)}
                          </span>
                        </div>
                      </div>

                      {(displayNotes || session.rpe) && (
                        <div className="flex items-center justify-between gap-2 text-xs text-on-surface-variant pt-1">
                          <span className="truncate">{displayNotes || 'Sin notas'}</span>
                          {session.rpe && (
                            <span className="shrink-0 font-semibold text-on-surface tabular-nums">
                              RPE {session.rpe}/10
                            </span>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
};
