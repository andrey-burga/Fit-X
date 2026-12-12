/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Centro de Comando Biométrico, Seguridad y Objetivos del Atleta
 * Única fuente autoritativa de biometría, historial de peso (`biometric_log`),
 * seguridad de cuenta y preferencias deportivas sincronizadas con Neon DB.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { UserAvatar } from '../components/layout/UserAvatar';
import { formatUserRoleLabel } from '../utils/roleDisplay';
import type {
  AthleteGoal,
  DietaryPreference,
  HeightUnit,
  TrainingExperience,
  WeightUnit,
} from '../types/auth';
import {
  fromCanonicalCm,
  fromCanonicalKg,
  formatHeight,
  formatWeight,
  toCanonicalCm,
  toCanonicalKg,
} from '../services/unitConversion';

type MainPhase = 'definicion' | 'mantenimiento' | 'volumen';
type BiologicalSex = 'male' | 'female';

const PHASE_OPTIONS: Array<{
  id: MainPhase;
  label: string;
  deltaKcal: number;
  profileGoal: AthleteGoal;
  desc: string;
}> = [
  {
    id: 'definicion',
    label: 'Definición',
    deltaKcal: -400,
    profileGoal: 'definicion',
    desc: 'Déficit moderado (-400 kcal) preservando fuerza y masa magra.',
  },
  {
    id: 'mantenimiento',
    label: 'Mantenimiento',
    deltaKcal: 0,
    profileGoal: 'mantenimiento',
    desc: 'Equilibrio calórico para estabilidad y recomposición gradual.',
  },
  {
    id: 'volumen',
    label: 'Volumen',
    deltaKcal: 250,
    profileGoal: 'ganancia_muscular',
    desc: 'Superávit controlado (+250 kcal) para hipertrofia limpia.',
  },
];

const PAL_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 1.2, label: '1.20 — Sedentario (poco o ningún ejercicio)' },
  { value: 1.375, label: '1.375 — Ligero (1–3 sesiones/semana)' },
  { value: 1.55, label: '1.55 — Moderado (4–5 sesiones/semana)' },
  { value: 1.725, label: '1.725 — Muy activo (6–7 sesiones/semana)' },
  { value: 1.9, label: '1.90 — Atleta Élite (doble sesión / alto gasto)' },
];

const COMMON_TIMEZONES = [
  { id: 'America/Bogota', label: 'Bogotá, Lima, Quito (UTC-5)' },
  { id: 'America/Mexico_City', label: 'Ciudad de México (UTC-6)' },
  { id: 'America/Buenos_Aires', label: 'Buenos Aires, Santiago (UTC-3)' },
  { id: 'America/New_York', label: 'Nueva York, Miami (UTC-5 / UTC-4)' },
  { id: 'Europe/Madrid', label: 'Madrid, Barcelona (UTC+1 / UTC+2)' },
];

function inferMainPhase(targetDeltaKcal: number, goal?: AthleteGoal): MainPhase {
  if (targetDeltaKcal <= -100) return 'definicion';
  if (targetDeltaKcal >= 100) return 'volumen';
  if (goal === 'definicion' || goal === 'perdida_grasa') return 'definicion';
  if (goal === 'ganancia_muscular' || goal === 'hipertrofia') return 'volumen';
  return 'mantenimiento';
}

function formatShortDateEs(dateIso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(dateIso)) return dateIso;
  const [y, m, d] = dateIso.slice(0, 10).split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('es-CO', { day: '2-digit', month: 'short' });
}

function formatFullDateTimeEs(iso?: string): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString('es-CO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export const AthleteProfileView: React.FC = () => {
  const {
    currentUser,
    biometrics,
    biometricLogs,
    updateBiometrics,
    athletePreferences,
    updateAthletePreferences,
    updateAthleteProfile,
    changePassword,
    navigate,
    isDemoMode,
    logout,
    isLoggingOut,
    showToast,
  } = useApp();

  // ==================== BLOQUE 1: IDENTIDAD Y SEGURIDAD ====================
  const [name, setName] = useState(currentUser?.name || '');
  const [avatarUrl, setAvatarUrl] = useState(currentUser?.avatarUrl || '');
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [isChangingPassword, setIsChangingPassword] = useState(false);

  // ==================== BLOQUE 2: BIOMETRÍA E HISTORIAL ====================
  const [weightUnit, setWeightUnit] = useState<WeightUnit>(athletePreferences.weightUnit || 'kg');
  const [heightUnit, setHeightUnit] = useState<HeightUnit>(athletePreferences.heightUnit || 'cm');
  const [displayWeight, setDisplayWeight] = useState<number>(() =>
    fromCanonicalKg(biometrics.weightKg || 74.5, athletePreferences.weightUnit || 'kg')
  );
  const [displayHeight, setDisplayHeight] = useState<number>(() =>
    fromCanonicalCm(biometrics.heightCm || 178, athletePreferences.heightUnit || 'cm')
  );
  const [age, setAge] = useState<number>(biometrics.age || 30);
  const [sex, setSex] = useState<BiologicalSex>(biometrics.sex === 'female' ? 'female' : 'male');
  const [trackBodyFat, setTrackBodyFat] = useState<boolean>(
    typeof biometrics.bodyFatPct === 'number' && biometrics.bodyFatPct > 0
  );
  const [bodyFatInput, setBodyFatInput] = useState<string>(
    typeof biometrics.bodyFatPct === 'number' ? String(biometrics.bodyFatPct) : '15.2'
  );
  const [logNotes, setLogNotes] = useState<string>('');
  const [isBiometricsDirty, setIsBiometricsDirty] = useState(false);
  const [isSavingBiometrics, setIsSavingBiometrics] = useState(false);

  // ==================== BLOQUE 3: OBJETIVOS Y PREFERENCIAS ====================
  const [mainPhase, setMainPhase] = useState<MainPhase>(() =>
    inferMainPhase(biometrics.targetDeltaKcal, currentUser?.goal)
  );
  const [palFactor, setPalFactor] = useState<number>(biometrics.palFactor || 1.55);
  const [trainingDaysPerWeek, setTrainingDaysPerWeek] = useState<number>(
    athletePreferences.trainingDaysPerWeek || 4
  );
  const [trainingExperience, setTrainingExperience] = useState<TrainingExperience>(
    athletePreferences.trainingExperience || 'intermedio'
  );
  const [longRunGoalKm, setLongRunGoalKm] = useState<number>(
    athletePreferences.longRunGoalKm && athletePreferences.longRunGoalKm > 0
      ? athletePreferences.longRunGoalKm
      : 24
  );
  const [mealsPerDay, setMealsPerDay] = useState<number>(athletePreferences.mealsPerDay || 4);
  const [dietaryPreference, setDietaryPreference] = useState<DietaryPreference>(
    athletePreferences.dietaryPreference || 'omnivoro'
  );
  const [timezone, setTimezone] = useState<string>(athletePreferences.timezone || 'America/Bogota');
  const [isGoalsDirty, setIsGoalsDirty] = useState(false);
  const [isSavingGoals, setIsSavingGoals] = useState(false);

  // Sync forms when async remote hydration completes (if user hasn't started editing)
  useEffect(() => {
    setName(currentUser?.name || '');
    setAvatarUrl(currentUser?.avatarUrl || '');
  }, [currentUser?.name, currentUser?.avatarUrl]);

  useEffect(() => {
    if (isBiometricsDirty) return;
    const nextWUnit = athletePreferences.weightUnit || 'kg';
    const nextHUnit = athletePreferences.heightUnit || 'cm';
    setWeightUnit(nextWUnit);
    setHeightUnit(nextHUnit);
    setDisplayWeight(fromCanonicalKg(biometrics.weightKg || 74.5, nextWUnit));
    setDisplayHeight(fromCanonicalCm(biometrics.heightCm || 178, nextHUnit));
    setAge(biometrics.age || 30);
    setSex(biometrics.sex === 'female' ? 'female' : 'male');
    setBodyFatInput(String(biometrics.bodyFatPct ?? 15.2));
  }, [
    biometrics.weightKg,
    biometrics.heightCm,
    biometrics.age,
    biometrics.sex,
    biometrics.bodyFatPct,
    athletePreferences.weightUnit,
    athletePreferences.heightUnit,
    isBiometricsDirty,
  ]);

  useEffect(() => {
    if (isGoalsDirty) return;
    setMainPhase(inferMainPhase(biometrics.targetDeltaKcal, currentUser?.goal));
    setPalFactor(biometrics.palFactor || 1.55);
    setTrainingDaysPerWeek(athletePreferences.trainingDaysPerWeek || 4);
    setTrainingExperience(athletePreferences.trainingExperience || 'intermedio');
    setLongRunGoalKm(
      athletePreferences.longRunGoalKm && athletePreferences.longRunGoalKm > 0
        ? athletePreferences.longRunGoalKm
        : 24
    );
    setMealsPerDay(athletePreferences.mealsPerDay || 4);
    setDietaryPreference(athletePreferences.dietaryPreference || 'omnivoro');
    setTimezone(athletePreferences.timezone || 'America/Bogota');
  }, [
    biometrics.targetDeltaKcal,
    biometrics.palFactor,
    currentUser?.goal,
    athletePreferences.trainingDaysPerWeek,
    athletePreferences.trainingExperience,
    athletePreferences.longRunGoalKm,
    athletePreferences.mealsPerDay,
    athletePreferences.dietaryPreference,
    athletePreferences.timezone,
    isGoalsDirty,
  ]);

  const canonicalKg = useMemo(() => toCanonicalKg(displayWeight, weightUnit), [displayWeight, weightUnit]);
  const canonicalCm = useMemo(() => toCanonicalCm(displayHeight, heightUnit), [displayHeight, heightUnit]);

  const previewMetrics = useMemo(() => {
    const validKg = canonicalKg > 20 ? canonicalKg : 74.5;
    const validCm = canonicalCm > 90 ? canonicalCm : 178;
    const validAge = Math.max(12, Math.min(120, Math.round(age || 30)));
    const sexOffset = sex === 'female' ? -161 : 5;
    const bmr = Math.round(10 * validKg + 6.25 * validCm - 5 * validAge + sexOffset);
    const tdee = Math.round(bmr * (palFactor || 1.55));
    const bmi = Math.round((validKg / Math.pow(validCm / 100, 2)) * 10) / 10;
    return { bmr, tdee, bmi };
  }, [canonicalKg, canonicalCm, age, sex, palFactor]);

  // Chronological chart points (oldest -> newest) & newest-first table rows with delta
  const { chronologicalPoints, historyRows } = useMemo(() => {
    const sortedAsc = [...biometricLogs].sort((a, b) =>
      a.date !== b.date ? a.date.localeCompare(b.date) : a.recordedAt.localeCompare(b.recordedAt)
    );
    const withDeltaAsc = sortedAsc.map((entry, idx) => {
      const prev = idx > 0 ? sortedAsc[idx - 1] : null;
      const deltaKg = prev ? Math.round((entry.weightKg - prev.weightKg) * 10) / 10 : null;
      return { ...entry, deltaKg };
    });
    return {
      chronologicalPoints: withDeltaAsc.slice(-16),
      historyRows: [...withDeltaAsc].reverse(),
    };
  }, [biometricLogs]);

  // SVG chart geometry
  const chartGeometry = useMemo(() => {
    const width = 460;
    const height = 152;
    const padX = 28;
    const padY = 18;
    if (chronologicalPoints.length === 0) {
      return { width, height, points: [], polyline: '', areaPath: '', minW: 0, maxW: 0 };
    }
    const weights = chronologicalPoints.map(p => p.weightKg);
    const rawMin = Math.min(...weights);
    const rawMax = Math.max(...weights);
    const span = Math.max(1, rawMax - rawMin);
    const minW = Math.floor((rawMin - span * 0.25) * 10) / 10;
    const maxW = Math.ceil((rawMax + span * 0.25) * 10) / 10;
    const usableW = width - padX * 2;
    const usableH = height - padY * 2;

    const points = chronologicalPoints.map((entry, index) => {
      const x =
        chronologicalPoints.length === 1
          ? width / 2
          : padX + (index / (chronologicalPoints.length - 1)) * usableW;
      const ratio = (entry.weightKg - minW) / Math.max(0.1, maxW - minW);
      const y = height - padY - ratio * usableH;
      return { ...entry, x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
    });

    const polyline = points.map(p => `${p.x},${p.y}`).join(' ');
    const areaPath =
      points.length >= 2
        ? `M ${points[0].x},${height - padY} L ${points.map(p => `${p.x},${p.y}`).join(' L ')} L ${points[points.length - 1].x},${height - padY} Z`
        : '';

    return { width, height, points, polyline, areaPath, minW, maxW };
  }, [chronologicalPoints]);

  const handleWeightUnitChange = (nextUnit: WeightUnit) => {
    if (nextUnit === weightUnit) return;
    const currentKg = toCanonicalKg(displayWeight, weightUnit);
    setWeightUnit(nextUnit);
    setDisplayWeight(fromCanonicalKg(currentKg, nextUnit));
    setIsBiometricsDirty(true);
  };

  const handleHeightUnitChange = (nextUnit: HeightUnit) => {
    if (nextUnit === heightUnit) return;
    const currentCm = toCanonicalCm(displayHeight, heightUnit);
    setHeightUnit(nextUnit);
    setDisplayHeight(fromCanonicalCm(currentCm, nextUnit));
    setIsBiometricsDirty(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      showToast('Ingresa un nombre visible válido.', 'warning');
      return;
    }
    const cleanAvatar = avatarUrl.trim();
    if (cleanAvatar && !cleanAvatar.startsWith('https://')) {
      showToast('La URL del avatar debe comenzar con https://.', 'warning');
      return;
    }
    setIsSavingProfile(true);
    try {
      const res = await updateAthleteProfile({
        name: name.trim(),
        avatarUrl: cleanAvatar || currentUser?.avatarUrl,
      });
      if (!res.success && res.error) {
        showToast(res.error, 'warning');
      }
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);

    if (!currentPassword) {
      setPasswordFeedback({ type: 'error', text: 'Ingresa tu contraseña actual.' });
      return;
    }
    if (newPassword.length < 8) {
      setPasswordFeedback({
        type: 'error',
        text: 'La nueva contraseña debe tener al menos 8 caracteres.',
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordFeedback({
        type: 'error',
        text: 'La confirmación no coincide con la nueva contraseña.',
      });
      return;
    }
    if (currentPassword === newPassword) {
      setPasswordFeedback({
        type: 'error',
        text: 'Elige una contraseña distinta a la actual.',
      });
      return;
    }

    setIsChangingPassword(true);
    try {
      const res = await changePassword(currentPassword, newPassword);
      if (res.success) {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setPasswordFeedback({
          type: 'success',
          text: 'Contraseña actualizada correctamente y sesiones previas invalidadas.',
        });
      } else {
        setPasswordFeedback({
          type: 'error',
          text: res.error || 'No se pudo cambiar la contraseña.',
        });
      }
    } finally {
      setIsChangingPassword(false);
    }
  };

  const handleSaveBiometrics = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isFinite(canonicalKg) || canonicalKg < 25 || canonicalKg > 300) {
      showToast('El peso corporal debe estar entre 25 y 300 kg.', 'warning');
      return;
    }
    if (!Number.isFinite(canonicalCm) || canonicalCm < 100 || canonicalCm > 250) {
      showToast('La estatura debe estar entre 100 y 250 cm.', 'warning');
      return;
    }
    if (!Number.isFinite(age) || age < 14 || age > 100) {
      showToast('La edad debe estar entre 14 y 100 años.', 'warning');
      return;
    }

    const parsedBf = parseFloat(bodyFatInput.replace(',', '.'));
    const nextBodyFat =
      trackBodyFat && Number.isFinite(parsedBf)
        ? Math.max(3, Math.min(60, Math.round(parsedBf * 10) / 10))
        : biometrics.bodyFatPct || 15.2;

    setIsSavingBiometrics(true);
    try {
      const [bioRes, prefRes] = await Promise.all([
        updateBiometrics(
          {
            weightKg: Math.round(canonicalKg * 10) / 10,
            heightCm: Math.round(canonicalCm),
            age: Math.round(age),
            sex,
            bodyFatPct: nextBodyFat,
          },
          {
            silent: true,
            recordHistory: true,
            logNotes: logNotes.trim() || undefined,
          }
        ),
        updateAthletePreferences(
          {
            weightUnit,
            heightUnit,
          },
          { silent: true }
        ),
      ]);

      if (!bioRes.success) {
        showToast(bioRes.error || 'No se pudo guardar tu biometría.', 'warning');
        return;
      }
      if (!prefRes.success) {
        showToast(prefRes.error || 'No se pudieron guardar tus unidades.', 'warning');
        return;
      }

      setLogNotes('');
      setIsBiometricsDirty(false);
      showToast('Biometría actualizada y peso registrado en tu historial', 'success');
    } finally {
      setIsSavingBiometrics(false);
    }
  };

  const handleSaveGoalsAndPreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLongRun = Number(longRunGoalKm);
    if (!Number.isFinite(cleanLongRun) || cleanLongRun < 1 || cleanLongRun > 250) {
      showToast('La meta de fondo largo debe estar entre 1 y 250 km.', 'warning');
      return;
    }

    const phaseCfg = PHASE_OPTIONS.find(p => p.id === mainPhase) || PHASE_OPTIONS[1];
    const nextTdee = Math.round(previewMetrics.bmr * palFactor);
    const nextCalories = Math.max(1200, nextTdee + phaseCfg.deltaKcal);

    setIsSavingGoals(true);
    try {
      const [bioRes, prefRes, profRes] = await Promise.all([
        updateBiometrics(
          {
            palFactor,
            targetDeltaKcal: phaseCfg.deltaKcal,
            targetCalories: nextCalories,
          },
          { silent: true }
        ),
        updateAthletePreferences(
          {
            trainingDaysPerWeek,
            trainingExperience,
            longRunGoalKm: Number(cleanLongRun.toFixed(1)),
            mealsPerDay,
            dietaryPreference,
            timezone,
            weightUnit,
            heightUnit,
          },
          { silent: true }
        ),
        updateAthleteProfile(
          {
            goal: phaseCfg.profileGoal,
            location: timezone,
          },
          { silent: true }
        ),
      ]);

      if (!bioRes.success || !prefRes.success || !profRes.success) {
        showToast(
          bioRes.error || prefRes.error || profRes.error || 'No se pudieron guardar tus objetivos.',
          'warning'
        );
        return;
      }

      setIsGoalsDirty(false);
      showToast('Objetivos deportivos y preferencias sincronizados', 'success');
    } finally {
      setIsSavingGoals(false);
    }
  };

  const acceptedTermsLabel = formatFullDateTimeEs(currentUser?.acceptedTermsAt);
  const canChangePassword = !isDemoMode && currentUser?.authProvider !== 'google.com';

  return (
    <div className="p-3.5 sm:p-gutter-desktop max-w-[1280px] mx-auto w-full flex flex-col gap-3.5 sm:gap-space-lg overflow-x-hidden animate-in fade-in duration-150 pb-20">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4 pb-3 sm:pb-4 border-b border-surface-container">
        <div className="min-w-0">
          <p className="hidden sm:block font-label-sm text-label-sm uppercase tracking-wider text-primary font-semibold mb-1">
            Cuenta y Rendimiento
          </p>
          <h1 className="font-headline-lg text-2xl sm:text-3xl font-bold tracking-tight text-on-surface">
            Perfil del Atleta
          </h1>
          <p className="hidden sm:block text-xs sm:text-sm text-on-surface-variant max-w-2xl mt-1">
            Centro único de identidad, seguridad, biometría corporal y objetivos deportivos sincronizados con Protocolo Nutricional y Running.
          </p>
        </div>

        <button
          type="button"
          onClick={logout}
          disabled={isLoggingOut}
          className="px-4 py-2.5 bg-error-container/20 hover:bg-error-container/35 text-error border border-error/20 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 min-h-[44px] self-start sm:self-auto"
        >
          <span className="material-symbols-outlined text-base">logout</span>
          <span>{isLoggingOut ? 'Cerrando sesión...' : 'Cerrar Sesión'}</span>
        </button>
      </header>

      {/* Top KPI Strip (3 cards) */}
      <section aria-label="Resumen biométrico actual" className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-surface-container-lowest border border-surface-container rounded-2xl p-4 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-on-surface-variant">
            <span className="text-xs font-semibold uppercase tracking-wider">Peso actual</span>
            <span className="material-symbols-outlined text-lg text-primary">monitor_weight</span>
          </div>
          <div className="flex items-baseline gap-2 tabular-nums">
            <span className="font-headline-md text-2xl sm:text-3xl font-bold text-on-surface">
              {formatWeight(biometrics.weightKg, weightUnit)}
            </span>
            <span className="text-xs text-on-surface-variant">
              ({formatHeight(biometrics.heightCm, heightUnit)})
            </span>
          </div>
          <p className="text-xs text-on-surface-variant tabular-nums">
            {biometricLogs.length > 0
              ? `Último registro: ${formatShortDateEs(biometricLogs[0].date)}`
              : 'Sin registros históricos aún'}
          </p>
        </div>

        <div className="bg-surface-container-lowest border border-surface-container rounded-2xl p-4 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-on-surface-variant">
            <span className="text-xs font-semibold uppercase tracking-wider">IMC · Composición</span>
            <span className="material-symbols-outlined text-lg text-primary">straighten</span>
          </div>
          <div className="flex items-baseline gap-2 tabular-nums">
            <span className="font-headline-md text-2xl sm:text-3xl font-bold text-on-surface">
              {previewMetrics.bmi.toFixed(1)}
            </span>
            <span className="text-xs text-on-surface-variant">kg/m²</span>
          </div>
          <p className="text-xs text-on-surface-variant tabular-nums">
            {trackBodyFat
              ? `% Grasa registrada: ${biometrics.bodyFatPct.toFixed(1)}%`
              : '% Grasa corporal opcional'}
          </p>
        </div>

        <div className="bg-surface-container-lowest border border-surface-container rounded-2xl p-4 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-on-surface-variant">
            <span className="text-xs font-semibold uppercase tracking-wider">GET / TDEE Estimado</span>
            <span className="material-symbols-outlined text-lg text-primary">local_fire_department</span>
          </div>
          <div className="flex items-baseline gap-2 tabular-nums">
            <span className="font-headline-md text-2xl sm:text-3xl font-bold text-on-surface">
              {previewMetrics.tdee.toLocaleString('es-ES')}
            </span>
            <span className="text-xs text-on-surface-variant">kcal / día</span>
          </div>
          <p className="text-xs text-on-surface-variant tabular-nums">
            TMB {previewMetrics.bmr.toLocaleString('es-ES')} kcal · PAL {palFactor}
          </p>
        </div>
      </section>

      {/* ==================== BLOQUE 1: IDENTIDAD Y SEGURIDAD DE CUENTA ==================== */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Identity Form + Legal Consent */}
        <form
          onSubmit={handleSaveProfile}
          className="lg:col-span-7 bg-surface-container-lowest border border-surface-container rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-5"
        >
          <div className="flex flex-col gap-5">
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-surface-container/70">
              <div className="flex items-center gap-3.5 min-w-0">
                <UserAvatar
                  name={currentUser?.name}
                  avatarUrl={avatarUrl || currentUser?.avatarUrl}
                  sizeClassName="w-14 h-14"
                  className="rounded-2xl ring-2 ring-primary/40 shrink-0"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base sm:text-lg font-bold text-on-surface truncate">
                      Bloque 1 · Identidad y Consentimiento
                    </h2>
                    <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-primary/12 text-primary border border-primary/25 whitespace-nowrap">
                      {formatUserRoleLabel(currentUser?.role)}
                    </span>
                  </div>
                  <p className="text-xs text-on-surface-variant font-mono truncate mt-0.5">
                    {currentUser?.email || 'sin-correo'} · Miembro desde {currentUser?.joinedDate || 'hoy'}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="profile-name" className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                  Nombre para mostrar
                </label>
                <input
                  id="profile-name"
                  type="text"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  maxLength={120}
                  required
                  className="w-full px-3 py-2.5 bg-surface-container-low/50 border border-surface-container rounded-xl text-sm text-on-surface focus:outline-none focus:border-primary"
                />
              </div>

              <div>
                <label htmlFor="profile-email" className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                  Correo electrónico (inmutable)
                </label>
                <input
                  id="profile-email"
                  type="email"
                  value={currentUser?.email || ''}
                  disabled
                  className="w-full px-3 py-2.5 bg-surface-container-high/60 border border-surface-container rounded-xl text-sm text-on-surface-variant font-mono cursor-not-allowed opacity-85"
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="profile-avatar" className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                  URL de fotografía de perfil (HTTPS)
                </label>
                <input
                  id="profile-avatar"
                  type="url"
                  value={avatarUrl}
                  onChange={e => setAvatarUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3 py-2.5 bg-surface-container-low/50 border border-surface-container rounded-xl text-xs text-on-surface font-mono focus:outline-none focus:border-primary"
                />
              </div>
            </div>

            {/* Legal Consent Status (Ley 1581 de 2012) */}
            <div className="p-3.5 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <span className="material-symbols-outlined text-lg text-primary shrink-0 mt-0.5">
                  verified_user
                </span>
                <div className="text-xs">
                  <span className="font-bold text-on-surface block">
                    Consentimiento Ley 1581 de 2012 (Habeas Data)
                  </span>
                  <span className="text-on-surface-variant">
                    {acceptedTermsLabel
                      ? `Autorización verificada el ${acceptedTermsLabel}.`
                      : isDemoMode
                        ? 'Modo demostración sin recolección de datos personales.'
                        : 'Autorización activa registrada al crear tu cuenta.'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate('privacidad')}
                className="text-xs font-semibold text-primary hover:underline whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
              >
                Ver política legal →
              </button>
            </div>
          </div>

          <div className="flex justify-end pt-2 border-t border-surface-container/60">
            <button
              type="submit"
              disabled={isSavingProfile}
              className="px-5 py-2.5 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0 min-h-[44px]"
            >
              <span className="material-symbols-outlined text-base">save</span>
              <span>{isSavingProfile ? 'Guardando...' : 'Guardar identidad'}</span>
            </button>
          </div>
        </form>

        {/* Password Security Panel */}
        <form
          onSubmit={handleChangePassword}
          className="lg:col-span-5 bg-surface-container-lowest border border-surface-container rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-4"
        >
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-surface-container/70">
              <div>
                <h3 className="text-base font-bold text-on-surface">Seguridad y Contraseña</h3>
                <p className="text-xs text-on-surface-variant">
                  Verificación criptográfica con <span className="font-mono">scrypt</span> e invalidación de sesiones previas.
                </p>
              </div>
              <span className="material-symbols-outlined text-xl text-primary shrink-0">lock_reset</span>
            </div>

            {!canChangePassword ? (
              <div className="p-3.5 rounded-xl bg-surface-container-low/60 border border-surface-container text-xs text-on-surface-variant leading-relaxed">
                {isDemoMode
                  ? 'El cambio de contraseña solo está disponible para cuentas registradas activas en Neon PostgreSQL.'
                  : 'Tu cuenta está vinculada mediante proveedor externo y no utiliza contraseña local.'}
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div>
                  <label htmlFor="pwd-current" className="block text-xs font-semibold text-on-surface-variant mb-1">
                    Contraseña actual
                  </label>
                  <input
                    id="pwd-current"
                    type={showPasswords ? 'text' : 'password'}
                    value={currentPassword}
                    onChange={e => setCurrentPassword(e.target.value)}
                    autoComplete="current-password"
                    className="w-full px-3 py-2 bg-surface-container-low/50 border border-surface-container rounded-xl text-sm text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label htmlFor="pwd-new" className="block text-xs font-semibold text-on-surface-variant mb-1">
                    Nueva contraseña (mín. 8 caracteres)
                  </label>
                  <input
                    id="pwd-new"
                    type={showPasswords ? 'text' : 'password'}
                    value={newPassword}
                    onChange={e => setNewPassword(e.target.value)}
                    autoComplete="new-password"
                    className="w-full px-3 py-2 bg-surface-container-low/50 border border-surface-container rounded-xl text-sm text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label htmlFor="pwd-confirm" className="block text-xs font-semibold text-on-surface-variant mb-1">
                    Confirmar nueva contraseña
                  </label>
                  <input
                    id="pwd-confirm"
                    type={showPasswords ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                    className="w-full px-3 py-2 bg-surface-container-low/50 border border-surface-container rounded-xl text-sm text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-on-surface-variant cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showPasswords}
                    onChange={e => setShowPasswords(e.target.checked)}
                    className="rounded border-surface-container accent-primary"
                  />
                  <span>Mostrar contraseñas</span>
                </label>
              </div>
            )}

            {passwordFeedback && (
              <div
                role="alert"
                className={`p-3 rounded-xl text-xs font-medium border ${
                  passwordFeedback.type === 'success'
                    ? 'bg-primary/10 border-primary/30 text-primary'
                    : 'bg-error-container/25 border-error/30 text-error'
                }`}
              >
                {passwordFeedback.text}
              </div>
            )}
          </div>

          <div className="flex justify-end pt-2 border-t border-surface-container/60">
            <button
              type="submit"
              disabled={!canChangePassword || isChangingPassword}
              className="px-5 py-2.5 bg-surface-container-high hover:bg-surface-container text-on-surface border border-surface-container rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0 min-h-[44px]"
            >
              <span className="material-symbols-outlined text-base">key</span>
              <span>{isChangingPassword ? 'Actualizando...' : 'Actualizar contraseña'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* ==================== BLOQUE 2: BIOMETRÍA E HISTORIAL DE PESO CORPORAL ==================== */}
      <section className="bg-surface-container-lowest border border-surface-container rounded-2xl p-5 sm:p-6 flex flex-col gap-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-surface-container/70">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-on-surface">
              Bloque 2 · Biometría e Historial de Peso Corporal
            </h2>
            <p className="text-xs text-on-surface-variant">
              Fuente autoritativa para tu cálculo calórico (Mifflin-St Jeor). Cada actualización guarda un registro histórico fechado en Neon DB.
            </p>
          </div>
          <span className="text-xs font-mono font-semibold text-primary tabular-nums shrink-0">
            TMB {previewMetrics.bmr} kcal · IMC {previewMetrics.bmi}
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Biometrics Form */}
          <form onSubmit={handleSaveBiometrics} className="lg:col-span-6 flex flex-col gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* Weight */}
              <div className="p-3.5 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="bio-weight-input" className="text-xs font-semibold text-on-surface">
                    Peso actual
                  </label>
                  <div className="flex items-center gap-1 bg-surface-container-lowest p-0.5 rounded-lg border border-surface-container text-[11px] font-semibold">
                    {(['kg', 'lbs'] as WeightUnit[]).map(u => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => handleWeightUnitChange(u)}
                        className={`px-2 py-0.5 rounded cursor-pointer ${
                          weightUnit === u ? 'bg-primary text-on-primary' : 'text-on-surface-variant'
                        }`}
                      >
                        {u}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  id="bio-weight-input"
                  type="number"
                  step="0.1"
                  value={displayWeight}
                  onChange={e => {
                    setDisplayWeight(parseFloat(e.target.value) || 0);
                    setIsBiometricsDirty(true);
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-surface-container-lowest border border-surface-container font-mono text-base font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
                <span className="text-[11px] text-on-surface-variant font-mono tabular-nums">
                  Canónico: {canonicalKg.toFixed(1)} kg
                </span>
              </div>

              {/* Height */}
              <div className="p-3.5 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="bio-height-input" className="text-xs font-semibold text-on-surface">
                    Altura
                  </label>
                  <div className="flex items-center gap-1 bg-surface-container-lowest p-0.5 rounded-lg border border-surface-container text-[11px] font-semibold">
                    {(['cm', 'in'] as HeightUnit[]).map(u => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => handleHeightUnitChange(u)}
                        className={`px-2 py-0.5 rounded cursor-pointer ${
                          heightUnit === u ? 'bg-primary text-on-primary' : 'text-on-surface-variant'
                        }`}
                      >
                        {u}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  id="bio-height-input"
                  type="number"
                  step={heightUnit === 'cm' ? '1' : '0.5'}
                  value={displayHeight}
                  onChange={e => {
                    setDisplayHeight(parseFloat(e.target.value) || 0);
                    setIsBiometricsDirty(true);
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-surface-container-lowest border border-surface-container font-mono text-base font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
                <span className="text-[11px] text-on-surface-variant font-mono tabular-nums">
                  Canónico: {Math.round(canonicalCm)} cm
                </span>
              </div>

              {/* Age */}
              <div className="p-3.5 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col gap-1.5">
                <label htmlFor="bio-age-input" className="text-xs font-semibold text-on-surface-variant">
                  Edad (años)
                </label>
                <input
                  id="bio-age-input"
                  type="number"
                  min={14}
                  max={100}
                  value={age}
                  onChange={e => {
                    setAge(parseInt(e.target.value, 10) || 18);
                    setIsBiometricsDirty(true);
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-surface-container-lowest border border-surface-container font-mono text-base font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
              </div>

              {/* Biological Sex */}
              <div className="p-3.5 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-on-surface-variant">Sexo (ecuación basal)</span>
                <div className="grid grid-cols-2 gap-1 p-1 bg-surface-container-lowest rounded-lg border border-surface-container">
                  {(
                    [
                      { id: 'male', label: 'Hombre' },
                      { id: 'female', label: 'Mujer' },
                    ] as Array<{ id: BiologicalSex; label: string }>
                  ).map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setSex(opt.id);
                        setIsBiometricsDirty(true);
                      }}
                      className={`py-2 px-2 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        sex === opt.id
                          ? 'bg-primary text-on-primary'
                          : 'text-on-surface-variant hover:text-on-surface'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional Body Fat */}
              <div className="p-3.5 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="bio-bf-input" className="text-xs font-semibold text-on-surface-variant">
                    % Grasa corporal (opcional)
                  </label>
                  <input
                    type="checkbox"
                    aria-label="Incluir porcentaje de grasa corporal"
                    checked={trackBodyFat}
                    onChange={e => {
                      setTrackBodyFat(e.target.checked);
                      setIsBiometricsDirty(true);
                    }}
                    className="accent-primary cursor-pointer"
                  />
                </div>
                <input
                  id="bio-bf-input"
                  type="number"
                  step="0.1"
                  min={3}
                  max={60}
                  disabled={!trackBodyFat}
                  value={trackBodyFat ? bodyFatInput : ''}
                  placeholder="Opcional"
                  onChange={e => {
                    setBodyFatInput(e.target.value);
                    setIsBiometricsDirty(true);
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-surface-container-lowest border border-surface-container font-mono text-sm font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary disabled:opacity-50"
                />
              </div>

              {/* Check-in note */}
              <div className="p-3.5 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col gap-2">
                <label htmlFor="bio-log-notes" className="text-xs font-semibold text-on-surface-variant">
                  Nota de pesaje (opcional)
                </label>
                <input
                  id="bio-log-notes"
                  type="text"
                  maxLength={140}
                  value={logNotes}
                  onChange={e => setLogNotes(e.target.value)}
                  placeholder="Ej: En ayunas, post-descarga"
                  className="w-full px-3 py-2 rounded-lg bg-surface-container-lowest border border-surface-container text-xs text-on-surface focus:outline-none focus:border-primary"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-2">
              <span className="text-xs text-on-surface-variant tabular-nums">
                Presupuesto activo: <strong className="text-on-surface">{biometrics.targetCalories.toLocaleString('es-ES')} kcal</strong>
              </span>
              <button
                type="submit"
                disabled={isSavingBiometrics}
                className="px-5 py-2.5 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0 min-h-[44px]"
              >
                <span className="material-symbols-outlined text-base">add_chart</span>
                <span>{isSavingBiometrics ? 'Guardando...' : 'Guardar biometría y registrar peso'}</span>
              </button>
            </div>
          </form>

          {/* Weight Evolution Chart + History Table */}
          <div className="lg:col-span-6 flex flex-col gap-4">
            {/* Inline SVG Trend Chart */}
            <div className="p-4 rounded-xl bg-surface-container-low/40 border border-surface-container flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-on-surface">Tendencia de Peso Corporal (kg)</span>
                <span className="text-[11px] font-mono text-on-surface-variant tabular-nums">
                  {chronologicalPoints.length} {chronologicalPoints.length === 1 ? 'registro' : 'registros'}
                </span>
              </div>

              {chartGeometry.points.length >= 2 ? (
                <div className="w-full">
                  <svg
                    viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                    className="w-full h-36 overflow-visible"
                    role="img"
                    aria-label="Gráfica de evolución de peso corporal"
                  >
                    <defs>
                      <linearGradient id="vigorWeightFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
                        <stop offset="100%" stopColor="currentColor" stopOpacity="0.01" />
                      </linearGradient>
                    </defs>
                    <g className="text-primary">
                      <line
                        x1={28}
                        y1={18}
                        x2={chartGeometry.width - 28}
                        y2={18}
                        stroke="currentColor"
                        strokeOpacity={0.12}
                        strokeDasharray="3 3"
                      />
                      <line
                        x1={28}
                        y1={chartGeometry.height - 18}
                        x2={chartGeometry.width - 28}
                        y2={chartGeometry.height - 18}
                        stroke="currentColor"
                        strokeOpacity={0.12}
                        strokeDasharray="3 3"
                      />
                      {chartGeometry.areaPath && (
                        <path d={chartGeometry.areaPath} fill="url(#vigorWeightFill)" />
                      )}
                      <polyline
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2.5}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        points={chartGeometry.polyline}
                      />
                      {chartGeometry.points.map((pt, i) => (
                        <g key={pt.id}>
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r={i === chartGeometry.points.length - 1 ? 4.5 : 3}
                            fill="currentColor"
                          />
                          {(i === 0 || i === chartGeometry.points.length - 1) && (
                            <text
                              x={pt.x}
                              y={pt.y - 8}
                              textAnchor={i === 0 ? 'start' : 'end'}
                              className="fill-on-surface text-[10px] font-mono font-bold"
                            >
                              {pt.weightKg.toFixed(1)} kg
                            </text>
                          )}
                        </g>
                      ))}
                    </g>
                  </svg>
                  <div className="flex items-center justify-between text-[11px] font-mono text-on-surface-variant tabular-nums px-1">
                    <span>{formatShortDateEs(chronologicalPoints[0].date)}</span>
                    <span>
                      Rango: {chartGeometry.minW.toFixed(1)} – {chartGeometry.maxW.toFixed(1)} kg
                    </span>
                    <span>
                      {formatShortDateEs(chronologicalPoints[chronologicalPoints.length - 1].date)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="py-8 text-center text-xs text-on-surface-variant">
                  {chartGeometry.points.length === 1
                    ? `Primer registro guardado: ${chartGeometry.points[0].weightKg.toFixed(1)} kg (${formatShortDateEs(chartGeometry.points[0].date)}). Guarda otro pesaje para ver la curva de tendencia.`
                    : 'Guarda tu biometría para iniciar tu historial de peso corporal.'}
                </div>
              )}
            </div>

            {/* History Table */}
            <div className="border border-surface-container rounded-xl overflow-hidden">
              <div className="max-h-60 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-surface-container-low/70 text-[11px] uppercase tracking-wider text-on-surface-variant sticky top-0">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Fecha</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Peso</th>
                      <th className="py-2.5 px-3 font-semibold text-right">% Grasa</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Variación</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container/70 tabular-nums">
                    {historyRows.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-5 px-3 text-center text-on-surface-variant">
                          Aún no hay registros históricos en Neon DB.
                        </td>
                      </tr>
                    ) : (
                      historyRows.map(row => (
                        <tr key={row.id} className="hover:bg-surface-container-low/40">
                          <td className="py-2.5 px-3">
                            <span className="font-medium text-on-surface block">
                              {formatShortDateEs(row.date)}
                            </span>
                            {row.notes && (
                              <span className="text-[11px] text-on-surface-variant block truncate max-w-[160px]">
                                {row.notes}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-on-surface">
                            {row.weightKg.toFixed(1)} kg
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-on-surface-variant">
                            {typeof row.bodyFatPct === 'number' ? `${row.bodyFatPct.toFixed(1)}%` : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold">
                            {row.deltaKg === null ? (
                              <span className="text-on-surface-variant">Base</span>
                            ) : row.deltaKg === 0 ? (
                              <span className="text-on-surface-variant">0.0 kg</span>
                            ) : row.deltaKg < 0 ? (
                              <span className="text-emerald-600 dark:text-emerald-400">
                                {row.deltaKg.toFixed(1)} kg
                              </span>
                            ) : (
                              <span className="text-amber-600 dark:text-amber-400">
                                +{row.deltaKg.toFixed(1)} kg
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ==================== BLOQUE 3: OBJETIVOS DEPORTIVOS Y PREFERENCIAS ==================== */}
      <form
        onSubmit={handleSaveGoalsAndPreferences}
        className="bg-surface-container-lowest border border-surface-container rounded-2xl p-5 sm:p-6 flex flex-col gap-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-surface-container/70">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-on-surface">
              Bloque 3 · Objetivos Deportivos y Preferencias
            </h2>
            <p className="text-xs text-on-surface-variant">
              Sincronizado con Protocolo Nutricional (PAL y fase) y Running &amp; Cardio (meta de fondo largo).
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('guia-y-ajustes')}
            className="text-xs font-semibold text-primary hover:underline whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
          >
            Ajustar macros en Protocolo Nutricional →
          </button>
        </div>

        {/* Phase Selector */}
        <div className="flex flex-col gap-2">
          <span className="text-xs font-semibold text-on-surface-variant">Fase principal</span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {PHASE_OPTIONS.map(opt => {
              const selected = mainPhase === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setMainPhase(opt.id);
                    setIsGoalsDirty(true);
                  }}
                  className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer flex flex-col gap-1 ${
                    selected
                      ? 'bg-primary/8 border-primary'
                      : 'bg-surface-container-low/40 border-surface-container hover:border-primary/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-sm font-bold ${selected ? 'text-primary' : 'text-on-surface'}`}>
                      {opt.label}
                    </span>
                    <span className="font-mono text-xs font-semibold text-on-surface-variant tabular-nums">
                      {opt.deltaKcal > 0 ? `+${opt.deltaKcal}` : opt.deltaKcal} kcal
                    </span>
                  </div>
                  <span className="text-xs text-on-surface-variant leading-snug">{opt.desc}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Activity Factor + Training + Running Goal + System Preferences */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label htmlFor="pref-pal" className="block text-xs font-semibold text-on-surface-variant mb-1.5">
              Factor de Actividad Física (PAL)
            </label>
            <select
              id="pref-pal"
              value={palFactor}
              onChange={e => {
                setPalFactor(parseFloat(e.target.value));
                setIsGoalsDirty(true);
              }}
              className="w-full px-3 py-2.5 bg-surface-container-low/50 border border-surface-container rounded-xl text-xs font-medium text-on-surface focus:outline-none focus:border-primary"
            >
              {PAL_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="pref-strength-days" className="block text-xs font-semibold text-on-surface-variant mb-1.5">
              Sesiones de fuerza por semana
            </label>
            <select
              id="pref-strength-days"
              value={trainingDaysPerWeek}
              onChange={e => {
                setTrainingDaysPerWeek(parseInt(e.target.value, 10));
                setIsGoalsDirty(true);
              }}
              className="w-full px-3 py-2.5 bg-surface-container-low/50 border border-surface-container rounded-xl text-xs font-medium text-on-surface focus:outline-none focus:border-primary"
            >
              {[2, 3, 4, 5, 6].map(d => (
                <option key={d} value={d}>
                  {d} sesiones / semana
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="pref-experience" className="block text-xs font-semibold text-on-surface-variant mb-1.5">
              Experiencia en fuerza
            </label>
            <select
              id="pref-experience"
              value={trainingExperience}
              onChange={e => {
                setTrainingExperience(e.target.value as TrainingExperience);
                setIsGoalsDirty(true);
              }}
              className="w-full px-3 py-2.5 bg-surface-container-low/50 border border-surface-container rounded-xl text-xs font-medium text-on-surface focus:outline-none focus:border-primary"
            >
              <option value="principiante">Principiante (&lt; 1 año)</option>
              <option value="intermedio">Intermedio (1 – 3 años)</option>
              <option value="avanzado">Avanzado (&gt; 3 años)</option>
            </select>
          </div>

          <div>
            <label htmlFor="pref-long-run" className="block text-xs font-semibold text-on-surface-variant mb-1.5">
              Meta de fondo largo Running (km)
            </label>
            <input
              id="pref-long-run"
              type="number"
              step="0.5"
              min={1}
              max={250}
              value={longRunGoalKm}
              onChange={e => {
                setLongRunGoalKm(parseFloat(e.target.value) || 0);
                setIsGoalsDirty(true);
              }}
              className="w-full px-3 py-2.5 bg-surface-container-low/50 border border-surface-container rounded-xl font-mono text-sm font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
            />
          </div>

          <div>
            <label htmlFor="pref-meals" className="block text-xs font-semibold text-on-surface-variant mb-1.5">
              Comidas diarias habituales
            </label>
            <select
              id="pref-meals"
              value={mealsPerDay}
              onChange={e => {
                setMealsPerDay(parseInt(e.target.value, 10));
                setIsGoalsDirty(true);
              }}
              className="w-full px-3 py-2.5 bg-surface-container-low/50 border border-surface-container rounded-xl text-xs font-medium text-on-surface focus:outline-none focus:border-primary"
            >
              {[3, 4, 5, 6].map(m => (
                <option key={m} value={m}>
                  {m} comidas / día
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="pref-timezone" className="block text-xs font-semibold text-on-surface-variant mb-1.5">
              Zona horaria del sistema
            </label>
            <select
              id="pref-timezone"
              value={timezone}
              onChange={e => {
                setTimezone(e.target.value);
                setIsGoalsDirty(true);
              }}
              className="w-full px-3 py-2.5 bg-surface-container-low/50 border border-surface-container rounded-xl text-xs font-medium text-on-surface focus:outline-none focus:border-primary"
            >
              {COMMON_TIMEZONES.map(tz => (
                <option key={tz.id} value={tz.id}>
                  {tz.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-surface-container/70">
          <div className="flex items-center gap-4 text-xs text-on-surface-variant">
            <span>
              Unidades activas: <strong className="font-mono text-on-surface">{weightUnit} / {heightUnit}</strong>
            </span>
            <button
              type="button"
              onClick={() => navigate('cardio-y-hiit')}
              className="text-primary font-semibold hover:underline cursor-pointer"
            >
              Ver progreso en Running &amp; Cardio →
            </button>
          </div>

          <button
            type="submit"
            disabled={isSavingGoals}
            className="px-6 py-2.5 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0 min-h-[44px]"
          >
            <span className="material-symbols-outlined text-base">save</span>
            <span>{isSavingGoals ? 'Guardando...' : 'Guardar objetivos y preferencias'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
