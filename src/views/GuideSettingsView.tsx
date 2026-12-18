import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { AthleteGoal } from '../types/auth';
import {
  DayTypeMacroAdjustments,
  DEFAULT_DAY_TYPE_MACRO_ADJUSTMENTS,
  computeAdjustedMacroTargets,
  normalizeDayTypeMacroAdjustments,
} from '../types/nutrition';
import {
  exportFullBackupJson,
  exportNutritionAndBiometricsCsv,
  exportWorkoutsCsv,
} from '../services/dataExportService';
import { ClientNutritionistCard } from '../components/nutritionist/ClientNutritionistCard';

type ProtocolGoal = 'definicion' | 'mantenimiento' | 'volumen';
type BiologicalSex = 'male' | 'female';

interface GoalPreset {
  id: ProtocolGoal;
  label: string;
  subtitle: string;
  deltaKcal: number;
  proteinPerKg: number;
  fatPerKg: number;
  profileGoal: AthleteGoal;
  paceLabel: string;
}

const GOAL_PRESETS: Record<ProtocolGoal, GoalPreset> = {
  definicion: {
    id: 'definicion',
    label: 'Definición',
    subtitle: 'Pérdida de grasa preservando masa muscular',
    deltaKcal: -400,
    proteinPerKg: 2.2,
    fatPerKg: 0.8,
    profileGoal: 'definicion',
    paceLabel: 'Ritmo sugerido: -0.35 a -0.5 kg/semana',
  },
  mantenimiento: {
    id: 'mantenimiento',
    label: 'Mantenimiento',
    subtitle: 'Equilibrio energético y recomposición gradual',
    deltaKcal: 0,
    proteinPerKg: 2.0,
    fatPerKg: 0.85,
    profileGoal: 'mantenimiento',
    paceLabel: 'Peso estable con mejora progresiva de rendimiento',
  },
  volumen: {
    id: 'volumen',
    label: 'Volumen',
    subtitle: 'Superávit controlado para hipertrofia limpia',
    deltaKcal: 250,
    proteinPerKg: 1.9,
    fatPerKg: 0.85,
    profileGoal: 'ganancia_muscular',
    paceLabel: 'Ritmo sugerido: +0.2 a +0.35 kg/semana',
  },
};

const PAL_OPTIONS: Array<{ value: number; label: string; shortLabel: string }> = [
  { value: 1.2, label: '1.20 — Sedentario (poco o ningún ejercicio)', shortLabel: '1.20 · Sedentario' },
  { value: 1.375, label: '1.375 — Ligero (entrenamiento 1–3 días/sem)', shortLabel: '1.375 · Ligero' },
  { value: 1.55, label: '1.55 — Moderado (entrenamiento 4–5 días/sem)', shortLabel: '1.55 · Moderado' },
  { value: 1.725, label: '1.725 — Muy activo (entrenamiento intenso 6–7 días/sem)', shortLabel: '1.725 · Muy activo' },
  { value: 1.9, label: '1.90 — Atleta Élite (doble sesión o alto gasto físico)', shortLabel: '1.90 · Atleta Élite' },
];

interface PracticalGuideItem {
  id: string;
  title: string;
  summary: string;
  icon: string;
  bullets: string[];
}

const PRACTICAL_GUIDES: PracticalGuideItem[] = [
  {
    id: 'protein-distribution',
    title: 'Distribución de proteína durante el día',
    summary: 'Reparte tu ingesta diaria en bloques equilibrados para sostener la síntesis muscular.',
    icon: 'egg_alt',
    bullets: [
      'Divide tu meta proteica de forma parecida entre tus comidas principales (habitualmente 30 a 45 g por toma).',
      'Prioriza fuentes completas y magras (huevo, pollo, pescado, lácteos altos en proteína, legumbres combinadas o suero).',
      'Cumplir el total diario al final del día es más determinante que obsesionarse con horarios rígidos.',
    ],
  },
  {
    id: 'peri-workout',
    title: 'Nutrición peri-entreno',
    summary: 'Optimiza energía disponible antes de entrenar y recuperación después de la sesión.',
    icon: 'bolt',
    bullets: [
      'Entre 60 y 120 minutos antes de entrenar, incluye una fuente de carbohidratos de digestión fácil junto con proteína moderada.',
      'Después de entrenar, prioriza una comida completa con proteína y carbohidratos para reponer glucógeno.',
      'Evita comidas muy altas en grasa justo antes de sesiones intensas para prevenir pesadez digestiva.',
    ],
  },
  {
    id: 'plateau-adjustments',
    title: 'Ajustes por estancamiento',
    summary: 'Evalúa tendencias reales de 2 a 3 semanas antes de recortar o subir calorías.',
    icon: 'trending_up',
    bullets: [
      'Usa el promedio semanal de peso en ayunas; las variaciones de un día suelen responder a hidratación o sodio.',
      'Si tu tendencia se detiene durante 14 a 21 días con buen cumplimiento, ajusta entre 150 y 200 kcal según tu fase.',
      'Mantén fija tu proteína por kilo y aplica los ajustes principalmente sobre carbohidratos o actividad diaria.',
    ],
  },
  {
    id: 'weighing-hydration',
    title: 'Pesaje de alimentos e hidratación práctica',
    summary: 'Criterios simples para registrar porciones consistentes y cubrir líquidos sin fricción.',
    icon: 'scale',
    bullets: [
      'Pesa granos, pastas y carnes en crudo siempre que sea posible; si usas alimento ya cocido, elige la opción cocida del catálogo.',
      'Distribuye tu meta de agua a lo largo del día (un vaso al despertar, en comidas y durante el entrenamiento).',
      'En días de calor o doble sesión, añade 400 a 600 ml extra junto con una pizca adecuada de electrolitos.',
    ],
  },
];

function inferProtocolGoal(targetDeltaKcal: number, profileGoal?: AthleteGoal): ProtocolGoal {
  if (targetDeltaKcal <= -100) return 'definicion';
  if (targetDeltaKcal >= 100) return 'volumen';
  if (profileGoal === 'definicion' || profileGoal === 'perdida_grasa') return 'definicion';
  if (profileGoal === 'ganancia_muscular' || profileGoal === 'hipertrofia') return 'volumen';
  return 'mantenimiento';
}

function computeMifflinStJeorBmr(
  weightKg: number,
  heightCm: number,
  age: number,
  sex: BiologicalSex
): number {
  const safeWeight = Math.max(20, Math.min(350, Number(weightKg) || 70));
  const safeHeight = Math.max(90, Math.min(260, Number(heightCm) || 175));
  const safeAge = Math.max(12, Math.min(120, Math.round(Number(age) || 30)));
  const sexOffset = sex === 'female' ? -161 : 5;
  return Math.round(10 * safeWeight + 6.25 * safeHeight - 5 * safeAge + sexOffset);
}

export const GuideSettingsView: React.FC = () => {
  const {
    showToast,
    currentUser,
    biometrics,
    athletePreferences,
    updateBiometrics,
    updateAthletePreferences,
    updateAthleteProfile,
    navigate,
    isDemoMode,
    biometricLogs,
    workoutRoutines,
    mesocycles,
    executedWorkoutsHistory,
    workoutHistory,
    cardioSessions,
    mealLogs,
    dailyLogsByDate,
    recipes,
    mealPlans,
    groceries,
  } = useApp();

  // Authoritative biometrics & PAL read directly from Perfil del Atleta
  const weightKg = biometrics.weightKg || 74.5;
  const heightCm = biometrics.heightCm || 178;
  const age = biometrics.age || 30;
  const sex: BiologicalSex = biometrics.sex === 'female' ? 'female' : 'male';
  const palFactor = biometrics.palFactor || 1.55;

  const liveBmr = useMemo(
    () => computeMifflinStJeorBmr(weightKg, heightCm, age, sex),
    [weightKg, heightCm, age, sex]
  );

  const liveTdee = useMemo(
    () => Math.round(liveBmr * (Number.isFinite(palFactor) && palFactor >= 1 ? palFactor : 1.55)),
    [liveBmr, palFactor]
  );

  const initialGoal = inferProtocolGoal(biometrics.targetDeltaKcal, currentUser?.goal);

  const [selectedGoal, setSelectedGoal] = useState<ProtocolGoal>(initialGoal);
  const [targetCalories, setTargetCalories] = useState<number>(
    biometrics.targetCalories || liveTdee + GOAL_PRESETS[initialGoal].deltaKcal
  );
  const [proteinG, setProteinG] = useState<number>(
    biometrics.targetProteinG || Math.round(weightKg * GOAL_PRESETS[initialGoal].proteinPerKg)
  );
  const [fatG, setFatG] = useState<number>(
    biometrics.targetFatG || Math.round(weightKg * GOAL_PRESETS[initialGoal].fatPerKg)
  );
  const [mealsPerDay, setMealsPerDay] = useState<number>(athletePreferences.mealsPerDay || 4);
  const [dailyWaterLiters, setDailyWaterLiters] = useState<number>(
    athletePreferences.dailyWaterLiters ?? Math.max(2.0, Math.round(weightKg * 0.04 * 4) / 4)
  );

  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [openGuideIds, setOpenGuideIds] = useState<string[]>([]);
  const [isDayTypeSectionOpen, setIsDayTypeSectionOpen] = useState(false);
  const [dayTypeAdjustments, setDayTypeAdjustments] = useState<DayTypeMacroAdjustments>(() =>
    normalizeDayTypeMacroAdjustments(biometrics.dayTypeMacroAdjustments)
  );

  // Sync draft when remote biometrics/preferences hydrate (unless user has unsaved edits)
  useEffect(() => {
    if (isDirty) return;
    const nextWeight = biometrics.weightKg || 74.5;
    const nextHeight = biometrics.heightCm || 178;
    const nextAge = biometrics.age || 30;
    const nextSex: BiologicalSex = biometrics.sex === 'female' ? 'female' : 'male';
    const nextPal = biometrics.palFactor || 1.55;
    const nextBmr = computeMifflinStJeorBmr(nextWeight, nextHeight, nextAge, nextSex);
    const nextTdee = Math.round(nextBmr * nextPal);
    const inferred = inferProtocolGoal(biometrics.targetDeltaKcal, currentUser?.goal);

    setSelectedGoal(inferred);
    setTargetCalories(biometrics.targetCalories || nextTdee + GOAL_PRESETS[inferred].deltaKcal);
    setProteinG(biometrics.targetProteinG || Math.round(nextWeight * GOAL_PRESETS[inferred].proteinPerKg));
    setFatG(biometrics.targetFatG || Math.round(nextWeight * GOAL_PRESETS[inferred].fatPerKg));
    setDayTypeAdjustments(normalizeDayTypeMacroAdjustments(biometrics.dayTypeMacroAdjustments));
    setMealsPerDay(athletePreferences.mealsPerDay || 4);
    setDailyWaterLiters(
      athletePreferences.dailyWaterLiters ?? Math.max(2.0, Math.round(nextWeight * 0.04 * 4) / 4)
    );
  }, [biometrics, athletePreferences, currentUser?.goal, isDirty]);

  // Suggested calories & macros derived live from biometrics + PAL + selected goal
  const suggestedTargets = useMemo(() => {
    const preset = GOAL_PRESETS[selectedGoal];
    const safeWeight = Math.max(30, Math.min(300, Number(weightKg) || 70));
    const calories = Math.max(1200, Math.round(liveTdee + preset.deltaKcal));
    const protein = Math.round(safeWeight * preset.proteinPerKg);
    const fat = Math.round(safeWeight * preset.fatPerKg);
    const carbs = Math.max(0, Math.round((calories - protein * 4 - fat * 9) / 4));
    return { calories, protein, fat, carbs };
  }, [selectedGoal, weightKg, liveTdee]);

  const carbsG = useMemo(() => {
    return Math.max(0, Math.round((targetCalories - proteinG * 4 - fatG * 9) / 4));
  }, [targetCalories, proteinG, fatG]);

  const isMatchesSuggested =
    targetCalories === suggestedTargets.calories &&
    proteinG === suggestedTargets.protein &&
    fatG === suggestedTargets.fat;

  const macroBreakdown = useMemo(() => {
    const proteinKcal = proteinG * 4;
    const fatKcal = fatG * 9;
    const carbsKcal = carbsG * 4;
    const totalMacroKcal = Math.max(1, proteinKcal + fatKcal + carbsKcal);

    const proteinPct = Math.round((proteinKcal / totalMacroKcal) * 100);
    const fatPct = Math.round((fatKcal / totalMacroKcal) * 100);
    const carbsPct = Math.max(0, 100 - proteinPct - fatPct);

    const safeWeight = Math.max(30, weightKg || 70);
    return {
      proteinKcal,
      fatKcal,
      carbsKcal,
      proteinPct,
      fatPct,
      carbsPct,
      proteinPerKg: Math.round((proteinG / safeWeight) * 10) / 10,
      fatPerKg: Math.round((fatG / safeWeight) * 100) / 100,
      carbsPerKg: Math.round((carbsG / safeWeight) * 10) / 10,
    };
  }, [proteinG, fatG, carbsG, weightKg]);

  const suggestedWaterLiters = useMemo(() => {
    const safeWeight = Math.max(30, weightKg || 70);
    return Math.max(1.8, Math.round(safeWeight * 0.04 * 4) / 4);
  }, [weightKg]);

  const applySuggestedForGoal = (goalKey: ProtocolGoal, showFeedback = false) => {
    const preset = GOAL_PRESETS[goalKey];
    const safeWeight = Math.max(30, Math.min(300, Number(weightKg) || 70));
    const nextCalories = Math.max(1200, Math.round(liveTdee + preset.deltaKcal));
    const nextProtein = Math.round(safeWeight * preset.proteinPerKg);
    const nextFat = Math.round(safeWeight * preset.fatPerKg);

    setSelectedGoal(goalKey);
    setTargetCalories(nextCalories);
    setProteinG(nextProtein);
    setFatG(nextFat);
    setIsDirty(true);

    if (showFeedback) {
      showToast(`Calorías y macros sugeridos aplicados (${nextCalories} kcal)`, 'info');
    }
  };

  const handleCaloriesChange = (nextKcal: number) => {
    const clamped = Math.max(1000, Math.min(6500, Math.round(nextKcal) || 1000));
    setTargetCalories(clamped);
    setIsDirty(true);
  };

  const handleProteinChange = (nextProtein: number) => {
    const clamped = Math.max(40, Math.min(400, Math.round(nextProtein) || 0));
    setProteinG(clamped);
    const minNeeded = clamped * 4 + fatG * 9;
    if (minNeeded > targetCalories) {
      setTargetCalories(minNeeded);
    }
    setIsDirty(true);
  };

  const handleFatChange = (nextFat: number) => {
    const clamped = Math.max(25, Math.min(250, Math.round(nextFat) || 0));
    setFatG(clamped);
    const minNeeded = proteinG * 4 + clamped * 9;
    if (minNeeded > targetCalories) {
      setTargetCalories(minNeeded);
    }
    setIsDirty(true);
  };

  const handleCarbsChange = (nextCarbs: number) => {
    const clamped = Math.max(0, Math.min(900, Math.round(nextCarbs) || 0));
    setTargetCalories(proteinG * 4 + fatG * 9 + clamped * 4);
    setIsDirty(true);
  };

  const dayTypePreviews = useMemo(() => {
    const baseInput = {
      targetCalories,
      targetProteinG: proteinG,
      targetFatG: fatG,
      targetCarbsG: carbsG,
      dayTypeMacroAdjustments: dayTypeAdjustments,
    };
    return {
      strength: computeAdjustedMacroTargets(baseInput, 'strength'),
      longRun: computeAdjustedMacroTargets(baseInput, 'long_run'),
    };
  }, [targetCalories, proteinG, fatG, carbsG, dayTypeAdjustments]);

  const updateDayTypeDelta = (
    kind: 'strength' | 'longRun',
    macro: 'carbsDeltaG' | 'fatsDeltaG',
    rawVal: number
  ) => {
    const min = macro === 'carbsDeltaG' ? -300 : -100;
    const max = macro === 'carbsDeltaG' ? 400 : 150;
    const safeVal = Number.isFinite(rawVal) ? Math.max(min, Math.min(max, Math.round(rawVal))) : 0;
    setDayTypeAdjustments(prev => ({
      ...prev,
      [kind]: {
        ...prev[kind],
        [macro]: safeVal,
      },
    }));
    setIsDirty(true);
  };

  const handleSaveSettings = async () => {
    if (isSaving) return;

    setIsSaving(true);
    try {
      const cleanWeight = Math.max(25, Math.round(weightKg * 10) / 10);
      const proteinPerKg = Math.max(0.5, Math.min(4.5, Math.round((proteinG / cleanWeight) * 100) / 100));
      const fatPerKg = Math.max(0.3, Math.min(3.0, Math.round((fatG / cleanWeight) * 100) / 100));
      const targetDeltaKcal = Math.max(-2000, Math.min(2000, Math.round(targetCalories - liveTdee)));
      const preset = GOAL_PRESETS[selectedGoal];
      const normalizedDayAdjustments = normalizeDayTypeMacroAdjustments(dayTypeAdjustments);

      const [bioRes, prefRes, profileRes] = await Promise.all([
        updateBiometrics(
          {
            bmr: liveBmr,
            tdee: liveTdee,
            targetDeltaKcal,
            proteinPerKg,
            fatPerKg,
            targetCalories,
            targetProteinG: proteinG,
            targetFatG: fatG,
            targetCarbsG: carbsG,
            dayTypeMacroAdjustments: normalizedDayAdjustments,
          },
          { silent: true }
        ),
        updateAthletePreferences(
          {
            mealsPerDay,
            dailyWaterLiters,
          },
          { silent: true }
        ),
        updateAthleteProfile({ goal: preset.profileGoal }, { silent: true }),
      ]);

      if (!bioRes.success) {
        showToast(bioRes.error || 'No se pudieron guardar tus calorías y macros.', 'warning');
        return;
      }
      if (!prefRes.success) {
        showToast(prefRes.error || 'No se pudieron guardar tus preferencias diarias.', 'warning');
        return;
      }
      if (!profileRes.success) {
        showToast(profileRes.error || 'No se pudo actualizar tu objetivo de perfil.', 'warning');
        return;
      }

      setIsDirty(false);
      showToast(
        isDemoMode
          ? 'Protocolo nutricional guardado en modo local'
          : 'Protocolo nutricional guardado correctamente',
        'success'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const toggleGuideItem = (id: string) => {
    setOpenGuideIds(prev => (prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]));
  };

  const deltaVsTdee = targetCalories - liveTdee;
  const activePreset = GOAL_PRESETS[selectedGoal];
  const sexFormulaSuffix = sex === 'female' ? '− 161' : '+ 5';

  return (
    <div className="p-3.5 sm:p-gutter-desktop max-w-[1200px] mx-auto w-full flex flex-col gap-3.5 sm:gap-space-lg overflow-x-hidden animate-in fade-in duration-150 pb-20">
      {/* Page Header */}
      <header className="flex flex-col gap-1 max-w-3xl">
        <p className="hidden sm:block font-label-sm text-label-sm uppercase tracking-wider text-primary font-semibold">
          Nutrición
        </p>
        <h1 className="font-headline-lg text-headline-lg text-on-surface font-semibold tracking-tight text-balance">
          Guía y Ajustes del Protocolo Nutricional
        </h1>
        <p className="hidden sm:block font-body-md text-body-md text-on-surface-variant">
          Calcula y ajusta tus calorías objetivo y reparto de macronutrientes (g y g/kg) a partir de los datos biométricos registrados en tu Perfil del Atleta.
        </p>
      </header>

      {/* BLOQUE 1 — RESUMEN BIOMÉTRICO DEL PERFIL + METABOLISMO + MACROS */}
      <section className="bg-surface-container-lowest rounded-2xl border border-surface-container p-5 sm:p-space-lg flex flex-col gap-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-surface-container/70">
          <div className="flex flex-col gap-0.5">
            <h2 className="font-headline-sm text-lg font-bold text-on-surface">
              Cálculo Calórico y Macronutrientes
            </h2>
            <p className="text-xs text-on-surface-variant">
              TMB y GET calculados automáticamente (Mifflin-St Jeor) con tu biometría actual del Perfil.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('perfil-atleta')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-surface-container-low hover:bg-surface-container border border-surface-container text-xs font-bold text-primary transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
          >
            <span className="material-symbols-outlined text-base">person</span>
            <span>Actualizar biometría en Perfil</span>
          </button>
        </div>

        {/* 1.1 Read-Only Profile Biometrics Summary + Live TMB & GET Readout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
          <div className="lg:col-span-5 p-4 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-on-surface-variant">
                Resumen Biométrico del Perfil
              </span>
              <span className="text-[11px] font-semibold text-on-surface-variant truncate">
                {currentUser?.name || 'Atleta'}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs tabular-nums">
              <div>
                <span className="text-[11px] text-on-surface-variant block">Peso</span>
                <span className="font-mono font-bold text-on-surface">{weightKg.toFixed(1)} kg</span>
              </div>
              <div>
                <span className="text-[11px] text-on-surface-variant block">Altura</span>
                <span className="font-mono font-bold text-on-surface">{Math.round(heightCm)} cm</span>
              </div>
              <div>
                <span className="text-[11px] text-on-surface-variant block">Edad / Sexo</span>
                <span className="font-mono font-bold text-on-surface">
                  {age}a · {sex === 'female' ? 'Mujer' : 'Hombre'}
                </span>
              </div>
              <div className="col-span-2 sm:col-span-3 pt-1 border-t border-surface-container/60 flex items-center justify-between gap-2">
                <span className="text-[11px] text-on-surface-variant">Factor PAL activo</span>
                <span className="font-mono font-semibold text-primary">
                  {PAL_OPTIONS.find(p => Math.abs(p.value - palFactor) < 0.02)?.shortLabel || `PAL ${palFactor}`}
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-4 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col justify-between gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-on-surface-variant uppercase tracking-wider">
                  TMB (Basal)
                </span>
                <span className="text-[11px] font-mono text-on-surface-variant">Mifflin-St Jeor</span>
              </div>
              <div className="flex items-baseline gap-1.5 tabular-nums">
                <span className="font-headline-sm text-2xl font-bold text-on-surface">
                  {liveBmr.toLocaleString('es-ES')}
                </span>
                <span className="text-xs font-medium text-on-surface-variant">kcal / día</span>
              </div>
              <span className="text-[11px] font-mono text-on-surface-variant tabular-nums truncate">
                (10×{weightKg || 0}) + (6.25×{heightCm || 0}) − (5×{age || 0}) {sexFormulaSuffix}
              </span>
            </div>

            <div className="p-4 rounded-xl bg-primary/6 border border-primary/40 flex flex-col justify-between gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-primary uppercase tracking-wider">
                  GET / TDEE
                </span>
                <span className="text-[11px] font-mono font-semibold text-primary">Gasto Total</span>
              </div>
              <div className="flex items-baseline gap-1.5 tabular-nums">
                <span className="font-headline-sm text-2xl font-bold text-on-surface">
                  {liveTdee.toLocaleString('es-ES')}
                </span>
                <span className="text-xs font-medium text-on-surface-variant">kcal / día</span>
              </div>
              <span className="text-[11px] font-mono text-on-surface-variant tabular-nums truncate">
                TMB ({liveBmr}) × PAL ({palFactor}) = {liveTdee} kcal
              </span>
            </div>
          </div>
        </div>

        {/* 1.2 Goal Selector + One-Click Apply Suggested */}
        <div className="flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="text-xs font-semibold text-on-surface">
              Objetivo principal
            </span>
            <button
              type="button"
              onClick={() => applySuggestedForGoal(selectedGoal, true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-surface-container-low hover:bg-surface-container text-primary text-xs font-semibold border border-primary/30 transition-colors cursor-pointer self-start sm:self-auto"
            >
              <span className="material-symbols-outlined text-base">auto_fix_high</span>
              <span>
                {isMatchesSuggested
                  ? `Metas sugeridas aplicadas (${suggestedTargets.calories} kcal)`
                  : `Aplicar sugerido: ${suggestedTargets.calories} kcal · ${suggestedTargets.protein}P / ${suggestedTargets.carbs}C / ${suggestedTargets.fat}G`}
              </span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {(['definicion', 'mantenimiento', 'volumen'] as ProtocolGoal[]).map(goalKey => {
              const preset = GOAL_PRESETS[goalKey];
              const isSelected = selectedGoal === goalKey;
              return (
                <button
                  key={goalKey}
                  type="button"
                  onClick={() => applySuggestedForGoal(goalKey)}
                  className={`p-4 rounded-xl border text-left transition-all cursor-pointer flex flex-col gap-1 min-h-[44px] ${
                    isSelected
                      ? 'bg-primary/6 border-primary'
                      : 'bg-surface-container-low/50 border-surface-container hover:border-primary/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-sm font-bold ${isSelected ? 'text-primary' : 'text-on-surface'}`}>
                      {preset.label}
                    </span>
                    <span className="font-mono text-xs font-semibold text-on-surface-variant tabular-nums">
                      {preset.deltaKcal > 0 ? `+${preset.deltaKcal}` : preset.deltaKcal} kcal
                    </span>
                  </div>
                  <span className="text-xs text-on-surface-variant leading-snug">
                    {preset.subtitle}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 1.3 Daily Calories Target */}
        <div className="bg-surface-container-low/60 rounded-xl border border-surface-container p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-on-surface">Meta de calorías diarias</span>
            <div className="flex items-baseline gap-2">
              <span className="font-metric-xl text-3xl sm:text-4xl font-bold text-on-surface tabular-nums">
                {targetCalories.toLocaleString('es-ES')}
              </span>
              <span className="text-sm font-medium text-on-surface-variant">kcal / día</span>
            </div>
            <div className="flex items-center gap-2 flex-wrap text-xs text-on-surface-variant tabular-nums">
              <span className="font-semibold text-primary">
                {deltaVsTdee === 0
                  ? 'Equilibrio exacto con tu GET estimado'
                  : deltaVsTdee < 0
                  ? `${Math.abs(deltaVsTdee)} kcal por debajo de tu GET`
                  : `+${deltaVsTdee} kcal por encima de tu GET`}
              </span>
              <span aria-hidden="true">·</span>
              <span>{activePreset.paceLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleCaloriesChange(targetCalories - 50)}
              aria-label="Restar 50 kilocalorías"
              className="px-3 py-2.5 rounded-lg bg-surface-container-lowest hover:bg-surface-container border border-surface-container text-sm font-bold text-on-surface cursor-pointer min-h-[44px] tabular-nums"
            >
              -50
            </button>
            <input
              type="number"
              min={1000}
              max={6500}
              step={25}
              value={targetCalories}
              onChange={e => handleCaloriesChange(Number(e.target.value))}
              aria-label="Calorías diarias objetivo"
              className="w-28 px-3 py-2.5 rounded-lg bg-surface-container-lowest border border-surface-container text-center font-mono text-base font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary min-h-[44px]"
            />
            <button
              type="button"
              onClick={() => handleCaloriesChange(targetCalories + 50)}
              aria-label="Sumar 50 kilocalorías"
              className="px-3 py-2.5 rounded-lg bg-surface-container-lowest hover:bg-surface-container border border-surface-container text-sm font-bold text-on-surface cursor-pointer min-h-[44px] tabular-nums"
            >
              +50
            </button>
          </div>
        </div>

        {/* 1.4 Macronutrients Distribution */}
        <div className="flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="text-xs font-semibold text-on-surface">
              Reparto diario de macronutrientes
            </span>
            <div className="flex items-center gap-3 text-xs text-on-surface-variant font-mono tabular-nums">
              <span className="text-primary font-semibold">P {macroBreakdown.proteinPct}%</span>
              <span aria-hidden="true">·</span>
              <span className="text-tertiary font-semibold">C {macroBreakdown.carbsPct}%</span>
              <span aria-hidden="true">·</span>
              <span className="text-on-surface font-semibold">G {macroBreakdown.fatPct}%</span>
            </div>
          </div>

          <div className="h-2.5 w-full rounded-md bg-surface-container overflow-hidden flex">
            <div
              className="bg-primary h-full transition-all duration-200"
              style={{ width: `${macroBreakdown.proteinPct}%` }}
            />
            <div
              className="bg-tertiary h-full transition-all duration-200"
              style={{ width: `${macroBreakdown.carbsPct}%` }}
            />
            <div
              className="bg-secondary h-full transition-all duration-200"
              style={{ width: `${macroBreakdown.fatPct}%` }}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* Protein */}
            <div className="p-4 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-on-surface">Proteína</span>
                <span className="font-mono text-xs font-semibold text-primary tabular-nums">
                  {macroBreakdown.proteinPct}% · {macroBreakdown.proteinKcal} kcal
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="flex items-baseline gap-1">
                  <input
                    type="number"
                    min={40}
                    max={400}
                    value={proteinG}
                    onChange={e => handleProteinChange(Number(e.target.value))}
                    aria-label="Gramos diarios de proteína"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container font-mono text-base font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                  <span className="text-xs font-semibold text-on-surface-variant shrink-0">g</span>
                </div>
                <div className="flex items-baseline gap-1">
                  <input
                    type="number"
                    step="0.1"
                    min={0.8}
                    max={4.0}
                    value={macroBreakdown.proteinPerKg}
                    onChange={e => {
                      const ratio = Math.max(0.8, Math.min(4.0, parseFloat(e.target.value) || 0));
                      handleProteinChange(Math.round(ratio * (weightKg || 70)));
                    }}
                    aria-label="Gramos de proteína por kg"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container font-mono text-sm font-bold text-primary tabular-nums focus:outline-none focus:border-primary"
                  />
                  <span className="text-[11px] font-semibold text-on-surface-variant shrink-0">g/kg</span>
                </div>
              </div>
              <input
                type="range"
                min={Math.round((weightKg || 70) * 1.4)}
                max={Math.round((weightKg || 70) * 2.6)}
                value={proteinG}
                onChange={e => handleProteinChange(Number(e.target.value))}
                aria-label="Ajustar proteína diaria"
                className="w-full accent-primary h-1.5 bg-surface-container-highest rounded-lg cursor-pointer"
              />
            </div>

            {/* Carbs */}
            <div className="p-4 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-on-surface">Carbohidratos</span>
                <span className="font-mono text-xs font-semibold text-tertiary tabular-nums">
                  {macroBreakdown.carbsPct}% · {macroBreakdown.carbsPerKg} g/kg
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-baseline gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={900}
                    value={carbsG}
                    onChange={e => handleCarbsChange(Number(e.target.value))}
                    aria-label="Gramos diarios de carbohidratos"
                    className="w-24 px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container font-mono text-base font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                  <span className="text-xs font-semibold text-on-surface-variant">g</span>
                </div>
                <span className="font-mono text-xs text-on-surface-variant tabular-nums">
                  {macroBreakdown.carbsKcal} kcal
                </span>
              </div>
              <span className="text-[11px] text-on-surface-variant">
                Se ajusta automáticamente con el presupuesto calórico restante.
              </span>
            </div>

            {/* Fats */}
            <div className="p-4 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-on-surface">Grasas</span>
                <span className="font-mono text-xs font-semibold text-on-surface-variant tabular-nums">
                  {macroBreakdown.fatPct}% · {macroBreakdown.fatKcal} kcal
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="flex items-baseline gap-1">
                  <input
                    type="number"
                    min={25}
                    max={250}
                    value={fatG}
                    onChange={e => handleFatChange(Number(e.target.value))}
                    aria-label="Gramos diarios de grasas"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container font-mono text-base font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                  <span className="text-xs font-semibold text-on-surface-variant shrink-0">g</span>
                </div>
                <div className="flex items-baseline gap-1">
                  <input
                    type="number"
                    step="0.05"
                    min={0.4}
                    max={2.0}
                    value={macroBreakdown.fatPerKg}
                    onChange={e => {
                      const ratio = Math.max(0.4, Math.min(2.0, parseFloat(e.target.value) || 0));
                      handleFatChange(Math.round(ratio * (weightKg || 70)));
                    }}
                    aria-label="Gramos de grasas por kg"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container font-mono text-sm font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                  <span className="text-[11px] font-semibold text-on-surface-variant shrink-0">g/kg</span>
                </div>
              </div>
              <input
                type="range"
                min={Math.round((weightKg || 70) * 0.6)}
                max={Math.round((weightKg || 70) * 1.3)}
                value={fatG}
                onChange={e => handleFatChange(Number(e.target.value))}
                aria-label="Ajustar grasas diarias"
                className="w-full accent-secondary h-1.5 bg-surface-container-highest rounded-lg cursor-pointer"
              />
            </div>
          </div>
        </div>

        {/* 1.5 Ajuste por Tipo de Día (Opcional) */}
        <div className="border border-surface-container rounded-xl overflow-hidden bg-surface-container-low/30">
          <button
            type="button"
            aria-expanded={isDayTypeSectionOpen}
            onClick={() => setIsDayTypeSectionOpen(prev => !prev)}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-surface-container-low/70 transition-colors cursor-pointer min-h-[54px]"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="material-symbols-outlined text-xl text-primary shrink-0">tune</span>
              <div className="flex flex-col min-w-0">
                <span className="text-sm font-bold text-on-surface">
                  Ajuste por Tipo de Día (Opcional)
                </span>
                <span className="text-xs text-on-surface-variant truncate tabular-nums">
                  Fuerza: {dayTypeAdjustments.strength.carbsDeltaG >= 0 ? `+${dayTypeAdjustments.strength.carbsDeltaG}` : dayTypeAdjustments.strength.carbsDeltaG}g C
                  {dayTypeAdjustments.strength.fatsDeltaG !== 0
                    ? ` / ${dayTypeAdjustments.strength.fatsDeltaG >= 0 ? `+${dayTypeAdjustments.strength.fatsDeltaG}` : dayTypeAdjustments.strength.fatsDeltaG}g G`
                    : ''}
                  {' · '}
                  Fondo: {dayTypeAdjustments.longRun.carbsDeltaG >= 0 ? `+${dayTypeAdjustments.longRun.carbsDeltaG}` : dayTypeAdjustments.longRun.carbsDeltaG}g C
                  {dayTypeAdjustments.longRun.fatsDeltaG !== 0
                    ? ` / ${dayTypeAdjustments.longRun.fatsDeltaG >= 0 ? `+${dayTypeAdjustments.longRun.fatsDeltaG}` : dayTypeAdjustments.longRun.fatsDeltaG}g G`
                    : ''}
                </span>
              </div>
            </div>
            <span
              className={`material-symbols-outlined text-xl text-on-surface-variant shrink-0 transition-transform duration-150 ${
                isDayTypeSectionOpen ? 'rotate-180 text-primary' : ''
              }`}
            >
              expand_more
            </span>
          </button>

          {isDayTypeSectionOpen && (
            <div className="p-4 pt-3 border-t border-surface-container/70 bg-surface-container-lowest flex flex-col gap-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <p className="text-xs text-on-surface-variant">
                  Suma o resta carbohidratos y grasas según tu carga del día. La proteína base ({proteinG} g) se mantiene constante y las calorías se recalculan automáticamente.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setDayTypeAdjustments(DEFAULT_DAY_TYPE_MACRO_ADJUSTMENTS);
                    setIsDirty(true);
                  }}
                  className="self-start sm:self-auto text-xs font-semibold text-primary hover:underline cursor-pointer whitespace-nowrap shrink-0"
                >
                  Restablecer sugeridos
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {(
                  [
                    {
                      key: 'strength' as const,
                      title: 'Día de Fuerza',
                      subtitle: 'Sesiones de pesas / hipertrofia',
                      preview: dayTypePreviews.strength,
                      delta: dayTypeAdjustments.strength,
                    },
                    {
                      key: 'longRun' as const,
                      title: 'Día de Fondo / Running Largo',
                      subtitle: 'Tiradas largas o alto volumen aeróbico',
                      preview: dayTypePreviews.longRun,
                      delta: dayTypeAdjustments.longRun,
                    },
                  ] as const
                ).map(card => (
                  <div
                    key={card.key}
                    className="p-4 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col gap-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-on-surface">{card.title}</h3>
                        <p className="text-[11px] text-on-surface-variant">{card.subtitle}</p>
                      </div>
                      <span className="font-mono text-xs font-bold text-primary tabular-nums shrink-0">
                        {card.preview.calories.toLocaleString('es-ES')} kcal
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="flex flex-col gap-1">
                        <label className="text-[11px] font-semibold text-on-surface-variant">
                          Carbohidratos (Δ g)
                        </label>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => updateDayTypeDelta(card.key, 'carbsDeltaG', card.delta.carbsDeltaG - 15)}
                            className="w-8 h-9 rounded-lg bg-surface-container-lowest border border-surface-container text-xs font-bold text-on-surface hover:bg-surface-container cursor-pointer shrink-0"
                            aria-label={`Restar 15g carbohidratos en ${card.title}`}
                          >
                            -15
                          </button>
                          <input
                            type="number"
                            min={-300}
                            max={400}
                            step={5}
                            value={card.delta.carbsDeltaG}
                            onChange={e => updateDayTypeDelta(card.key, 'carbsDeltaG', Number(e.target.value))}
                            aria-label={`Delta de carbohidratos en ${card.title}`}
                            className="w-full px-2 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container text-center font-mono text-sm font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                          />
                          <button
                            type="button"
                            onClick={() => updateDayTypeDelta(card.key, 'carbsDeltaG', card.delta.carbsDeltaG + 15)}
                            className="w-8 h-9 rounded-lg bg-surface-container-lowest border border-surface-container text-xs font-bold text-on-surface hover:bg-surface-container cursor-pointer shrink-0"
                            aria-label={`Sumar 15g carbohidratos en ${card.title}`}
                          >
                            +15
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-col gap-1">
                        <label className="text-[11px] font-semibold text-on-surface-variant">
                          Grasas (Δ g)
                        </label>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => updateDayTypeDelta(card.key, 'fatsDeltaG', card.delta.fatsDeltaG - 5)}
                            className="w-8 h-9 rounded-lg bg-surface-container-lowest border border-surface-container text-xs font-bold text-on-surface hover:bg-surface-container cursor-pointer shrink-0"
                            aria-label={`Restar 5g grasas en ${card.title}`}
                          >
                            -5
                          </button>
                          <input
                            type="number"
                            min={-100}
                            max={150}
                            step={5}
                            value={card.delta.fatsDeltaG}
                            onChange={e => updateDayTypeDelta(card.key, 'fatsDeltaG', Number(e.target.value))}
                            aria-label={`Delta de grasas en ${card.title}`}
                            className="w-full px-2 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container text-center font-mono text-sm font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                          />
                          <button
                            type="button"
                            onClick={() => updateDayTypeDelta(card.key, 'fatsDeltaG', card.delta.fatsDeltaG + 5)}
                            className="w-8 h-9 rounded-lg bg-surface-container-lowest border border-surface-container text-xs font-bold text-on-surface hover:bg-surface-container cursor-pointer shrink-0"
                            aria-label={`Sumar 5g grasas en ${card.title}`}
                          >
                            +5
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-surface-container/60 flex items-center justify-between text-[11px] font-mono text-on-surface-variant tabular-nums">
                      <span>
                        Meta resultante: <strong className="text-on-surface">{card.preview.protein}P · {card.preview.carbs}C · {card.preview.fats}G</strong>
                      </span>
                      <span className={card.preview.caloriesDelta >= 0 ? 'text-primary font-semibold' : 'text-amber-700 font-semibold'}>
                        {card.preview.caloriesDelta >= 0 ? `+${card.preview.caloriesDelta}` : card.preview.caloriesDelta} kcal
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Single Unified Save CTA */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-surface-container/70">
          <span className="text-xs text-on-surface-variant">
            {isDirty
              ? 'Tienes cambios pendientes en tus metas calóricas, macros o preferencias diarias.'
              : 'Tus calorías, macronutrientes y preferencias están sincronizados con tu Perfil del Atleta.'}
          </span>
          <button
            type="button"
            disabled={isSaving}
            onClick={handleSaveSettings}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-bold shadow-xs transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0 min-h-[44px]"
          >
            <span className="material-symbols-outlined text-lg">
              {isSaving ? 'sync' : 'save'}
            </span>
            <span>{isSaving ? 'Guardando protocolo...' : 'Guardar protocolo nutricional'}</span>
          </button>
        </div>
      </section>

      {/* BLOQUE 2 — PREFERENCIAS Y REGLAS DE SEGUIMIENTO */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-space-md items-stretch">
        {/* Meals & Hydration */}
        <div className="lg:col-span-7 bg-surface-container-lowest rounded-2xl border border-surface-container p-5 sm:p-space-lg flex flex-col justify-between gap-5">
          <div>
            <h2 className="font-headline-sm text-lg font-bold text-on-surface">
              Preferencias diarias
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Personaliza tu estructura de comidas y tu objetivo de hidratación.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Meals per day */}
            <div className="p-4 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-on-surface">Comidas al día</span>
                <span className="material-symbols-outlined text-lg text-primary">restaurant</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {[3, 4, 5, 6].map(count => {
                  const active = mealsPerDay === count;
                  return (
                    <button
                      key={count}
                      type="button"
                      onClick={() => {
                        setMealsPerDay(count);
                        setIsDirty(true);
                      }}
                      className={`py-2.5 rounded-lg text-sm font-bold transition-colors cursor-pointer min-h-[44px] tabular-nums ${
                        active
                          ? 'bg-primary text-on-primary'
                          : 'bg-surface-container-lowest text-on-surface border border-surface-container hover:border-primary/40'
                      }`}
                    >
                      {count}
                    </button>
                  );
                })}
              </div>
              <span className="text-xs text-on-surface-variant tabular-nums">
                Promedio estimado: ~{Math.round(targetCalories / Math.max(1, mealsPerDay))} kcal por comida
              </span>
            </div>

            {/* Water target */}
            <div className="p-4 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-on-surface">Meta diaria de agua</span>
                <span className="material-symbols-outlined text-lg text-primary">water_drop</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDailyWaterLiters(prev => Math.max(1.5, Math.round((prev - 0.25) * 100) / 100));
                    setIsDirty(true);
                  }}
                  aria-label="Reducir meta de agua"
                  className="w-11 h-11 rounded-lg bg-surface-container-lowest hover:bg-surface-container border border-surface-container font-bold text-on-surface cursor-pointer"
                >
                  -
                </button>
                <div className="flex items-baseline gap-1">
                  <span className="font-mono text-2xl font-bold text-on-surface tabular-nums">
                    {dailyWaterLiters.toFixed(2).replace(/\.00$/, '.0')}
                  </span>
                  <span className="text-xs font-semibold text-on-surface-variant">L / día</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDailyWaterLiters(prev => Math.min(6.0, Math.round((prev + 0.25) * 100) / 100));
                    setIsDirty(true);
                  }}
                  aria-label="Aumentar meta de agua"
                  className="w-11 h-11 rounded-lg bg-surface-container-lowest hover:bg-surface-container border border-surface-container font-bold text-on-surface cursor-pointer"
                >
                  +
                </button>
              </div>
              <span className="text-xs text-on-surface-variant tabular-nums">
                Sugerencia según tu peso: ~{suggestedWaterLiters.toFixed(1)} L/día
              </span>
            </div>
          </div>
        </div>

        {/* Tracking rules explanation */}
        <div className="lg:col-span-5 bg-surface-container-lowest rounded-2xl border border-surface-container p-5 sm:p-space-lg flex flex-col justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="font-headline-sm text-lg font-bold text-on-surface">
              Reglas de seguimiento
            </h2>
            <p className="text-xs text-on-surface-variant">
              Cómo contabilizamos tu adherencia semanal:
            </p>
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex items-start gap-3">
              <span className="material-symbols-outlined text-xl text-primary shrink-0 mt-0.5">
                check_circle
              </span>
              <p className="text-sm text-on-surface leading-snug">
                <strong>Días cumplidos:</strong> cuentan en tu promedio real cuando registras tus comidas o confirmas un ayuno consciente.
              </p>
            </div>
            <div className="flex items-start gap-3">
              <span className="material-symbols-outlined text-xl text-on-surface-variant shrink-0 mt-0.5">
                event_busy
              </span>
              <p className="text-sm text-on-surface-variant leading-snug">
                <strong>Días sin registro:</strong> quedan en blanco sin sumar ceros artificiales para no distorsionar tu balance semanal.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* BLOQUE 3 — GUÍA PRÁCTICA DE NUTRICIÓN (ACORDEÓN COLAPSABLE POR DEFECTO) */}
      <section className="bg-surface-container-lowest rounded-2xl border border-surface-container p-5 sm:p-space-lg flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-headline-sm text-lg font-bold text-on-surface">
            Guía Práctica de Nutrición
          </h2>
          <p className="text-xs text-on-surface-variant">
            Despliega cada tarjeta solo cuando necesites consultar recomendaciones rápidas.
          </p>
        </div>

        <div className="flex flex-col divide-y divide-surface-container border border-surface-container rounded-xl overflow-hidden">
          {PRACTICAL_GUIDES.map(guide => {
            const isOpen = openGuideIds.includes(guide.id);
            return (
              <div key={guide.id} className="bg-surface-container-lowest">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggleGuideItem(guide.id)}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-surface-container-low/60 transition-colors cursor-pointer min-h-[56px]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="material-symbols-outlined text-xl text-primary shrink-0">
                      {guide.icon}
                    </span>
                    <div className="flex flex-col min-w-0">
                      <span className="text-sm font-bold text-on-surface truncate">
                        {guide.title}
                      </span>
                      <span className="text-xs text-on-surface-variant truncate">
                        {guide.summary}
                      </span>
                    </div>
                  </div>
                  <span
                    className={`material-symbols-outlined text-xl text-on-surface-variant shrink-0 transition-transform duration-150 ${
                      isOpen ? 'rotate-180 text-primary' : ''
                    }`}
                  >
                    expand_more
                  </span>
                </button>

                {isOpen && (
                  <div className="px-4 pb-4 pt-1 pl-11 bg-surface-container-low/40 border-t border-surface-container/60">
                    <ul className="flex flex-col gap-1.5 text-xs sm:text-sm text-on-surface-variant list-disc pl-4">
                      {guide.bullets.map((bullet, idx) => (
                        <li key={idx} className="leading-relaxed">
                          {bullet}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* BLOQUE 3.5 — MI NUTRICIONISTA (OPCIONAL) */}
      <ClientNutritionistCard />

      {/* BLOQUE 4 — RESPALDO Y EXPORTACIÓN OFFLINE (SOLO ESCRITORIO >= md) */}
      <section className="hidden md:flex bg-surface-container-lowest rounded-2xl border border-surface-container p-5 sm:p-space-lg flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="font-headline-sm text-lg font-bold text-on-surface">
              Respaldo y Exportación
            </h2>
            <p className="text-xs text-on-surface-variant">
              Genera archivos locales sin conexión en formato CSV (compatible con Excel) o una copia completa de tu cuenta en JSON.
            </p>
          </div>
          <span className="text-xs font-medium text-on-surface-variant tabular-nums shrink-0">
            100% local · Sin consumo de IA
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => {
              const res = exportWorkoutsCsv(executedWorkoutsHistory);
              showToast(
                res.rowCount > 0
                  ? `Exportado ${res.filename} (${res.rowCount} series efectivas).`
                  : `Descargado ${res.filename} (sin series completadas aún).`,
                res.rowCount > 0 ? 'success' : 'info'
              );
            }}
            className="min-h-[56px] px-4 py-3 rounded-xl border border-outline-variant bg-surface-container-low/40 hover:bg-surface-container-low text-left flex items-center justify-between gap-3 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="material-symbols-outlined text-xl text-primary shrink-0">
                fitness_center
              </span>
              <div className="min-w-0">
                <span className="text-sm font-semibold text-on-surface block truncate">
                  Exportar Entrenamientos (CSV)
                </span>
                <span className="text-xs text-on-surface-variant tabular-nums block truncate">
                  {executedWorkoutsHistory.filter(w => w.status === 'completed').length} sesiones · por serie efectiva
                </span>
              </div>
            </div>
            <span className="material-symbols-outlined text-lg text-on-surface-variant shrink-0">
              download
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              const res = exportNutritionAndBiometricsCsv({
                mealLogs,
                dailyLogsByDate,
                biometricLogs,
                cardioSessions,
              });
              showToast(
                res.rowCount > 0
                  ? `Exportado ${res.filename} (${res.rowCount} días registrados).`
                  : `Descargado ${res.filename} (sin registros diarios aún).`,
                res.rowCount > 0 ? 'success' : 'info'
              );
            }}
            className="min-h-[56px] px-4 py-3 rounded-xl border border-outline-variant bg-surface-container-low/40 hover:bg-surface-container-low text-left flex items-center justify-between gap-3 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="material-symbols-outlined text-xl text-primary shrink-0">
                monitoring
              </span>
              <div className="min-w-0">
                <span className="text-sm font-semibold text-on-surface block truncate">
                  Exportar Nutrición y Biometría (CSV)
                </span>
                <span className="text-xs text-on-surface-variant tabular-nums block truncate">
                  {mealLogs.length} comidas · {biometricLogs.length} pesajes · {cardioSessions.length} cardio
                </span>
              </div>
            </div>
            <span className="material-symbols-outlined text-lg text-on-surface-variant shrink-0">
              download
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              const res = exportFullBackupJson({
                currentUser,
                biometrics,
                athletePreferences,
                biometricLogs,
                workoutRoutines,
                mesocycles,
                executedWorkoutsHistory,
                workoutHistory,
                cardioSessions,
                mealLogs,
                dailyLogsByDate,
                recipes,
                mealPlans,
                groceries,
              });
              showToast(`Respaldo completo descargado: ${res.filename}`, 'success');
            }}
            className="min-h-[56px] px-4 py-3 rounded-xl border border-primary/40 bg-primary/5 hover:bg-primary/10 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="material-symbols-outlined text-xl text-primary shrink-0">
                inventory_2
              </span>
              <div className="min-w-0">
                <span className="text-sm font-semibold text-on-surface block truncate">
                  Respaldo Completo (JSON)
                </span>
                <span className="text-xs text-on-surface-variant tabular-nums block truncate">
                  Rutinas, bloques, historial y nutrición
                </span>
              </div>
            </div>
            <span className="material-symbols-outlined text-lg text-primary shrink-0">
              download
            </span>
          </button>
        </div>
      </section>

      <p className="md:hidden text-center text-xs text-on-surface-variant py-1">
        La exportación CSV y el respaldo completo JSON están disponibles desde la versión Web.
      </p>
    </div>
  );
};
