import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { CardioModality, CardioSession, RunningSessionType } from '../types';

type HistoryFilter = 'all' | 'running' | 'walk' | 'hiit';

const RUNNING_TYPE_OPTIONS: Array<{ value: RunningSessionType; label: string }> = [
  { value: 'fondo_largo', label: 'Fondo largo' },
  { value: 'rodaje_suave', label: 'Rodaje suave' },
  { value: 'tempo', label: 'Series / Tempo' },
];

const SESSION_TYPE_LABELS: Record<RunningSessionType, string> = {
  fondo_largo: 'Fondo largo',
  rodaje_suave: 'Rodaje suave',
  tempo: 'Series / Tempo',
  series: 'Series / Tempo',
  caminata: 'Caminata',
  hiit: 'HIIT',
};

const MODALITY_LABELS: Record<CardioModality, string> = {
  running: 'Running',
  walk: 'Caminata',
  hiit: 'HIIT',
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

function formatPaceValue(paceSecPerKm?: number): string {
  if (!paceSecPerKm || !Number.isFinite(paceSecPerKm) || paceSecPerKm <= 0) {
    return '—';
  }
  const rounded = Math.round(paceSecPerKm);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatPace(paceSecPerKm?: number): string {
  const val = formatPaceValue(paceSecPerKm);
  return val === '—' ? '—' : `${val} min/km`;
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
  });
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

  const loggerRef = useRef<HTMLElement | null>(null);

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
  const [showOptionalDetails, setShowOptionalDetails] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Editable long-run goal state
  const storedGoal =
    athletePreferences.longRunGoalKm && athletePreferences.longRunGoalKm > 0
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

  // Weekly & long-run goal progress grounded on real cardioSessions
  const progressStats = useMemo(() => {
    const weekStart = getMondayIsoOfCurrentWeek();
    const weekEnd = getSundayIsoOfCurrentWeek();
    let weekKm = 0;
    let longestRunKm = 0;

    for (const s of cardioSessions) {
      const sMod = resolveSessionModality(s);
      const dist =
        typeof s.distanceKm === 'number' && Number.isFinite(s.distanceKm) && s.distanceKm > 0
          ? s.distanceKm
          : 0;

      if (dist > 0) {
        if (s.date >= weekStart && s.date <= weekEnd) {
          weekKm += dist;
        }
        if (sMod === 'running' && dist > longestRunKm) {
          longestRunKm = dist;
        }
      }
    }

    const goalPct = storedGoal > 0 ? Math.min(100, Math.round((longestRunKm / storedGoal) * 100)) : 0;
    const remainingToGoalKm = Math.max(0, Number((storedGoal - longestRunKm).toFixed(1)));

    return {
      weekKm: Number(weekKm.toFixed(1)),
      longestRunKm: Number(longestRunKm.toFixed(1)),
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
    setShowOptionalDetails(false);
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
    const existingNotes =
      session.notes || (session.details !== 'Sin notas registradas' ? session.details : '') || '';
    setNotes(existingNotes);
    setShowOptionalDetails(Boolean(existingNotes));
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
      showToast(`Meta de fondo actualizada a ${cleanGoal} km`);
    } else {
      showToast(res.error || 'No se pudo guardar la meta', 'warning');
    }
  };

  return (
    <div className="px-4 sm:px-6 lg:px-8 py-4 sm:py-6 max-w-5xl mx-auto w-full space-y-6 pb-10">
      {/* Header */}
      <header className="flex items-end justify-between gap-4 border-b border-outline-variant/80 pb-3 sm:pb-4">
        <div>
          <h1 className="font-headline-lg text-2xl sm:text-3xl font-semibold tracking-tight text-on-surface">
            Running &amp; Cardio
          </h1>
          <p className="hidden sm:block text-sm text-on-surface-variant mt-1">
            Registra tus salidas, controla tu ritmo por kilómetro y sigue tu meta de fondo largo.
          </p>
        </div>
        <div className="text-right tabular-nums shrink-0">
          <p className="text-[11px] font-medium uppercase tracking-wider text-on-surface-variant">
            Esta semana
          </p>
          <p className="text-lg sm:text-xl font-bold text-on-surface">
            {progressStats.weekKm.toFixed(1)}{' '}
            <span className="text-xs font-medium text-on-surface-variant">km</span>
          </p>
        </div>
      </header>

      {/* Main 2-Section Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* SECTION 1: Registrar sesión */}
        <section
          ref={loggerRef}
          aria-labelledby="cardio-logger-title"
          className="lg:col-span-5 vc-card rounded-2xl p-5 sm:p-6 space-y-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 id="cardio-logger-title" className="text-lg font-semibold text-on-surface">
                {editingId ? 'Editar sesión' : 'Registrar sesión'}
              </h2>
              <p className="hidden sm:block text-xs text-on-surface-variant mt-0.5">
                {editingId
                  ? 'Actualiza los datos de tu salida guardada.'
                  : 'El ritmo se calcula automáticamente en tiempo real.'}
              </p>
            </div>

            {editingId ? (
              <button
                type="button"
                onClick={() => resetForm(false)}
                className="min-h-10 px-3 py-1.5 rounded-xl bg-surface-container-low text-xs font-semibold text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer"
              >
                Cancelar
              </button>
            ) : (
              <div
                role="tablist"
                aria-label="Modalidad"
                className="inline-flex items-center gap-0.5 p-0.5 rounded-xl bg-surface-container-low border border-outline-variant/60"
              >
                {(
                  [
                    { id: 'running', label: 'Run' },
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
                      className={`min-h-9 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                          : 'text-on-surface-variant hover:text-on-surface'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Running session type selector */}
            {modality === 'running' && (
              <div>
                <span className="block text-xs font-medium text-on-surface-variant mb-1.5">
                  Tipo de salida
                </span>
                <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-surface-container-low border border-outline-variant/60">
                  {RUNNING_TYPE_OPTIONS.map(opt => {
                    const isSelected =
                      runningType === opt.value ||
                      (opt.value === 'tempo' && runningType === 'series');
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setRunningType(opt.value)}
                        className={`min-h-11 sm:min-h-9 px-2 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-primary text-on-primary'
                            : 'text-on-surface-variant hover:text-on-surface'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Spacious numeric inputs */}
            {modality === 'hiit' ? (
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="hiit-minutes" className="block text-xs font-medium text-on-surface-variant mb-1.5">
                    Minutos
                  </label>
                  <input
                    id="hiit-minutes"
                    type="number"
                    inputMode="numeric"
                    min="0"
                    max="600"
                    value={minutesInput}
                    onChange={e => setMinutesInput(e.target.value)}
                    className="w-full min-h-12 px-3 py-2 rounded-xl border border-outline-variant bg-surface text-base font-semibold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label htmlFor="hiit-seconds" className="block text-xs font-medium text-on-surface-variant mb-1.5">
                    Segundos
                  </label>
                  <input
                    id="hiit-seconds"
                    type="number"
                    inputMode="numeric"
                    min="0"
                    max="59"
                    value={secondsInput}
                    onChange={e => setSecondsInput(e.target.value)}
                    className="w-full min-h-12 px-3 py-2 rounded-xl border border-outline-variant bg-surface text-base font-semibold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label htmlFor="hiit-rounds" className="block text-xs font-medium text-on-surface-variant mb-1.5">
                    Rondas
                  </label>
                  <input
                    id="hiit-rounds"
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max="200"
                    value={roundsInput}
                    onChange={e => setRoundsInput(e.target.value)}
                    className="w-full min-h-12 px-3 py-2 rounded-xl border border-outline-variant bg-surface text-base font-semibold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-12 gap-3">
                  <div className="col-span-5">
                    <label htmlFor="run-distance" className="block text-xs font-medium text-on-surface-variant mb-1.5">
                      Distancia (km)
                    </label>
                    <input
                      id="run-distance"
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0.1"
                      max="300"
                      placeholder="10.0"
                      value={distanceInput}
                      onChange={e => setDistanceInput(e.target.value)}
                      className="w-full min-h-12 px-3.5 py-2 rounded-xl border border-outline-variant bg-surface text-lg font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                    />
                  </div>
                  <div className="col-span-4">
                    <label htmlFor="run-minutes" className="block text-xs font-medium text-on-surface-variant mb-1.5">
                      Duración (min)
                    </label>
                    <input
                      id="run-minutes"
                      type="number"
                      inputMode="numeric"
                      min="0"
                      max="600"
                      value={minutesInput}
                      onChange={e => setMinutesInput(e.target.value)}
                      className="w-full min-h-12 px-3.5 py-2 rounded-xl border border-outline-variant bg-surface text-lg font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                    />
                  </div>
                  <div className="col-span-3">
                    <label htmlFor="run-seconds" className="block text-xs font-medium text-on-surface-variant mb-1.5">
                      Seg
                    </label>
                    <input
                      id="run-seconds"
                      type="number"
                      inputMode="numeric"
                      min="0"
                      max="59"
                      value={secondsInput}
                      onChange={e => setSecondsInput(e.target.value)}
                      className="w-full min-h-12 px-3 py-2 rounded-xl border border-outline-variant bg-surface text-base font-semibold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                    />
                  </div>
                </div>

                {/* Prominent Live Calculated Pace */}
                <div className="flex items-center justify-between px-4 py-3.5 rounded-xl bg-surface-container-low border border-outline-variant/60">
                  <div>
                    <span className="block text-xs font-medium text-on-surface-variant">
                      Ritmo promedio
                    </span>
                    {liveMetrics.speedKmh && liveMetrics.speedKmh > 0 && (
                      <span className="text-[11px] text-on-surface-variant tabular-nums">
                        {liveMetrics.speedKmh.toFixed(1)} km/h
                      </span>
                    )}
                  </div>
                  <div className="text-right tabular-nums">
                    <span className="text-2xl sm:text-3xl font-bold text-primary tracking-tight">
                      {formatPaceValue(liveMetrics.paceSecPerKm)}
                    </span>
                    {liveMetrics.paceSecPerKm && (
                      <span className="ml-1.5 text-xs font-medium text-on-surface-variant">
                        min/km
                      </span>
                    )}
                  </div>
                </div>
              </>
            )}

            {/* Date + optional details toggle */}
            <div className="flex items-end gap-3">
              <div className="flex-1">
                <label htmlFor="cardio-date" className="block text-xs font-medium text-on-surface-variant mb-1.5">
                  Fecha
                </label>
                <input
                  id="cardio-date"
                  type="date"
                  value={date}
                  onChange={e => setDate(e.target.value)}
                  className="w-full min-h-11 px-3 py-2 rounded-xl border border-outline-variant bg-surface text-sm text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowOptionalDetails(prev => !prev)}
                aria-expanded={showOptionalDetails}
                className="min-h-11 px-3.5 py-2 rounded-xl border border-outline-variant bg-surface-container-low text-xs font-medium text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer shrink-0 flex items-center gap-1.5"
              >
                <span className="material-symbols-outlined text-base">
                  {showOptionalDetails ? 'expand_less' : 'tune'}
                </span>
                <span>RPE y notas</span>
              </button>
            </div>

            {showOptionalDetails && (
              <div className="space-y-3 pt-1 border-t border-outline-variant/60">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-medium text-on-surface-variant">
                      Esfuerzo percibido (RPE)
                    </span>
                    <span className="text-xs font-semibold text-on-surface tabular-nums">
                      {rpe}/10
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {[2, 4, 6, 8, 10].map(val => {
                      const active = rpe === val || (rpe === val - 1 && val > 1);
                      return (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setRpe(val)}
                          aria-label={`RPE ${val}`}
                          aria-pressed={rpe === val}
                          className={`min-h-10 rounded-lg text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                            active
                              ? 'bg-primary text-on-primary'
                              : 'bg-surface-container-low text-on-surface-variant hover:text-on-surface'
                          }`}
                        >
                          {val}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label htmlFor="cardio-notes" className="block text-xs font-medium text-on-surface-variant mb-1.5">
                    Notas (opcional)
                  </label>
                  <input
                    id="cardio-notes"
                    type="text"
                    maxLength={240}
                    value={notes}
                    onChange={e => setNotes(e.target.value)}
                    placeholder={
                      modality === 'hiit'
                        ? 'Ej. 10 × 30s fuerte / 60s suave'
                        : 'Ej. Terreno plano, sensaciones estables'
                    }
                    className="w-full min-h-11 px-3 py-2 rounded-xl border border-outline-variant bg-surface text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:border-primary"
                  />
                </div>
              </div>
            )}

            {formError && (
              <p className="text-xs font-medium text-error bg-error-container/30 px-3 py-2 rounded-xl">
                {formError}
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full min-h-12 py-3 px-4 rounded-xl bg-primary text-on-primary text-sm font-semibold hover:opacity-95 transition-opacity disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
            >
              <span className="material-symbols-outlined text-lg">
                {editingId ? 'check' : 'directions_run'}
              </span>
              <span>
                {isSubmitting
                  ? 'Guardando...'
                  : editingId
                    ? 'Guardar cambios'
                    : 'Guardar salida'}
              </span>
            </button>
          </form>
        </section>

        {/* SECTION 2: Historial reciente + Progreso hacia la meta */}
        <section
          aria-labelledby="cardio-history-title"
          className="lg:col-span-7 vc-card rounded-2xl p-5 sm:p-6 space-y-5"
        >
          {/* Visual progress toward long-run goal */}
          <div className="space-y-2.5 pb-4 border-b border-outline-variant/70">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="text-xs font-medium text-on-surface-variant">
                  Meta de fondo largo
                </span>
                <div className="flex items-baseline gap-1.5 mt-0.5 tabular-nums">
                  <span className="text-lg font-bold text-on-surface">
                    {progressStats.longestRunKm.toFixed(1)}
                  </span>
                  <span className="text-xs text-on-surface-variant">
                    / {storedGoal} km ({progressStats.goalPct}%)
                  </span>
                </div>
              </div>

              {!isEditingGoal && (
                <button
                  type="button"
                  onClick={() => {
                    setGoalDraft(String(storedGoal));
                    setIsEditingGoal(true);
                  }}
                  className="min-h-10 px-2.5 py-1 text-xs font-semibold text-primary hover:underline cursor-pointer"
                >
                  Editar meta
                </button>
              )}
            </div>

            {isEditingGoal ? (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.5"
                  min="1"
                  max="250"
                  value={goalDraft}
                  onChange={e => setGoalDraft(e.target.value)}
                  aria-label="Meta de fondo largo en kilómetros"
                  className="w-24 min-h-10 px-3 py-1.5 text-sm font-semibold rounded-xl border border-outline-variant bg-surface text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
                <span className="text-xs text-on-surface-variant font-medium">km</span>
                <button
                  type="button"
                  disabled={isSavingGoal}
                  onClick={handleSaveGoal}
                  className="min-h-10 px-3.5 py-1.5 rounded-xl bg-primary text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {isSavingGoal ? 'Guardando...' : 'Guardar'}
                </button>
                <button
                  type="button"
                  onClick={() => setIsEditingGoal(false)}
                  className="min-h-10 px-3 py-1.5 rounded-xl bg-surface-container-low text-on-surface-variant text-xs font-medium cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            ) : (
              <>
                <div className="w-full h-2 bg-surface-container-low rounded-full overflow-hidden">
                  <div
                    className="h-full bg-primary rounded-full transition-all duration-300"
                    style={{ width: `${progressStats.goalPct}%` }}
                  />
                </div>
                <p className="text-xs text-on-surface-variant tabular-nums">
                  {progressStats.remainingToGoalKm <= 0
                    ? 'Objetivo alcanzado en tu fondo más largo.'
                    : `Faltan ${progressStats.remainingToGoalKm.toFixed(1)} km para completar tu meta.`}
                </p>
              </>
            )}
          </div>

          {/* History Header & Quiet Filter */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 id="cardio-history-title" className="text-lg font-semibold text-on-surface">
                Historial reciente
              </h2>
              <p className="text-xs text-on-surface-variant tabular-nums">
                {sortedHistory.length} {sortedHistory.length === 1 ? 'salida' : 'salidas'}
              </p>
            </div>

            <div className="flex flex-nowrap items-center gap-1 p-1 bg-surface-container-low rounded-xl border border-outline-variant/60 w-full sm:w-auto overflow-x-auto no-scrollbar">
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
                    className={`shrink-0 whitespace-nowrap min-h-9 px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-surface-container-lowest text-on-surface shadow-xs font-semibold'
                        : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Hairline-divided Clean List */}
          {sortedHistory.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2 border-t border-outline-variant/60">
              <span className="material-symbols-outlined text-3xl text-on-surface-variant/60">
                directions_run
              </span>
              <p className="text-sm font-semibold text-on-surface">Sin salidas registradas</p>
              <p className="text-xs text-on-surface-variant max-w-xs mx-auto">
                Registra tu primera sesión para ver tu historial de distancia, duración y ritmo.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-outline-variant/70">
              {sortedHistory.map(session => {
                const mod = resolveSessionModality(session);
                const typeLabel = resolveSessionTypeLabel(session);
                const isConfirming = confirmDeleteId === session.id;
                const displayNotes =
                  session.notes ||
                  (session.details &&
                  session.details !== 'Sin notas registradas' &&
                  !session.details.includes('min/km')
                    ? session.details
                    : '');

                return (
                  <li key={session.id} className="py-3.5 first:pt-1 last:pb-1 space-y-1.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-sm font-semibold text-on-surface">
                            {typeLabel}
                          </span>
                          <span className="text-xs text-on-surface-variant tabular-nums">
                            {formatDisplayDate(session.date)}
                          </span>
                          {session.rpe && (
                            <span className="text-xs text-on-surface-variant tabular-nums">
                              · RPE {session.rpe}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 mt-1 text-xs tabular-nums">
                          {mod !== 'hiit' && session.distanceKm ? (
                            <span className="font-semibold text-on-surface">
                              {session.distanceKm.toFixed(2).replace(/\.00$/, '.0')} km
                            </span>
                          ) : null}
                          <span className="text-on-surface-variant">
                            {formatDuration(session.durationSeconds, session.durationMinutes)}
                          </span>
                          <span className="font-semibold text-primary">
                            {mod === 'hiit'
                              ? session.rounds
                                ? `${session.rounds} rondas`
                                : 'HIIT'
                              : formatPace(session.paceSecPerKm)}
                          </span>
                        </div>

                        {displayNotes && (
                          <p className="text-xs text-on-surface-variant mt-1 line-clamp-2">
                            {displayNotes}
                          </p>
                        )}
                      </div>

                      <div className="shrink-0 flex items-center gap-1">
                        {isConfirming ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                deleteCardioSession(session.id);
                                setConfirmDeleteId(null);
                              }}
                              className="min-h-10 px-2.5 py-1 rounded-lg bg-error text-on-error text-xs font-semibold cursor-pointer"
                            >
                              Eliminar
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-10 px-2.5 py-1 rounded-lg bg-surface-container-low text-on-surface-variant text-xs font-medium cursor-pointer"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => handleStartEdit(session)}
                              aria-label={`Editar ${typeLabel}`}
                              title="Editar sesión"
                              className="min-h-11 min-w-11 sm:min-h-9 sm:min-w-9 inline-flex items-center justify-center rounded-lg text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[18px]">edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(session.id)}
                              aria-label={`Eliminar ${typeLabel}`}
                              title="Eliminar sesión"
                              className="min-h-11 min-w-11 sm:min-h-9 sm:min-w-9 inline-flex items-center justify-center rounded-lg text-on-surface-variant hover:bg-error-container/30 hover:text-error transition-colors cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[18px]">delete</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
};
