import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { AthleteGoal } from '../types/auth';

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
    isDemoMode,
  } = useApp();

  // Biometric & PAL draft state (unified inside Block 1)
  const [weightKg, setWeightKg] = useState<number>(biometrics.weightKg || 74.5);
  const [heightCm, setHeightCm] = useState<number>(biometrics.heightCm || 178);
  const [age, setAge] = useState<number>(biometrics.age || 30);
  const [sex, setSex] = useState<BiologicalSex>(biometrics.sex === 'female' ? 'female' : 'male');
  const [palFactor, setPalFactor] = useState<number>(biometrics.palFactor || 1.55);

  const initialBmr = computeMifflinStJeorBmr(
    biometrics.weightKg || 74.5,
    biometrics.heightCm || 178,
    biometrics.age || 30,
    biometrics.sex === 'female' ? 'female' : 'male'
  );
  const initialTdee = Math.round(initialBmr * (biometrics.palFactor || 1.55));
  const initialGoal = inferProtocolGoal(biometrics.targetDeltaKcal, currentUser?.goal);

  const [selectedGoal, setSelectedGoal] = useState<ProtocolGoal>(initialGoal);
  const [targetCalories, setTargetCalories] = useState<number>(
    biometrics.targetCalories || initialTdee + GOAL_PRESETS[initialGoal].deltaKcal
  );
  const [proteinG, setProteinG] = useState<number>(
    biometrics.targetProteinG || Math.round((biometrics.weightKg || 74.5) * GOAL_PRESETS[initialGoal].proteinPerKg)
  );
  const [fatG, setFatG] = useState<number>(
    biometrics.targetFatG || Math.round((biometrics.weightKg || 74.5) * GOAL_PRESETS[initialGoal].fatPerKg)
  );
  const [mealsPerDay, setMealsPerDay] = useState<number>(athletePreferences.mealsPerDay || 4);
  const [dailyWaterLiters, setDailyWaterLiters] = useState<number>(
    athletePreferences.dailyWaterLiters ?? Math.max(2.0, Math.round((biometrics.weightKg || 74.5) * 0.04 * 4) / 4)
  );

  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [openGuideIds, setOpenGuideIds] = useState<string[]>([]);

  // Live metabolic calculation from editable biometrics & PAL
  const liveBmr = useMemo(
    () => computeMifflinStJeorBmr(weightKg, heightCm, age, sex),
    [weightKg, heightCm, age, sex]
  );

  const liveTdee = useMemo(
    () => Math.round(liveBmr * (Number.isFinite(palFactor) && palFactor >= 1 ? palFactor : 1.55)),
    [liveBmr, palFactor]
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

    setWeightKg(nextWeight);
    setHeightCm(nextHeight);
    setAge(nextAge);
    setSex(nextSex);
    setPalFactor(nextPal);
    setSelectedGoal(inferred);
    setTargetCalories(biometrics.targetCalories || nextTdee + GOAL_PRESETS[inferred].deltaKcal);
    setProteinG(biometrics.targetProteinG || Math.round(nextWeight * GOAL_PRESETS[inferred].proteinPerKg));
    setFatG(biometrics.targetFatG || Math.round(nextWeight * GOAL_PRESETS[inferred].fatPerKg));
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

  const handleSaveSettings = async () => {
    if (isSaving) return;

    if (!Number.isFinite(weightKg) || weightKg < 25 || weightKg > 300) {
      showToast('Ingresa un peso válido entre 25 y 300 kg.', 'warning');
      return;
    }
    if (!Number.isFinite(heightCm) || heightCm < 100 || heightCm > 250) {
      showToast('Ingresa una altura válida entre 100 y 250 cm.', 'warning');
      return;
    }
    if (!Number.isFinite(age) || age < 14 || age > 100) {
      showToast('Ingresa una edad válida entre 14 y 100 años.', 'warning');
      return;
    }

    setIsSaving(true);
    try {
      const cleanWeight = Math.round(weightKg * 10) / 10;
      const cleanHeight = Math.round(heightCm);
      const cleanAge = Math.round(age);
      const proteinPerKg = Math.max(0.5, Math.min(4.5, Math.round((proteinG / cleanWeight) * 100) / 100));
      const fatPerKg = Math.max(0.3, Math.min(3.0, Math.round((fatG / cleanWeight) * 100) / 100));
      const targetDeltaKcal = Math.max(-2000, Math.min(2000, Math.round(targetCalories - liveTdee)));
      const preset = GOAL_PRESETS[selectedGoal];

      const [bioRes, prefRes, profileRes] = await Promise.all([
        updateBiometrics(
          {
            weightKg: cleanWeight,
            heightCm: cleanHeight,
            age: cleanAge,
            sex,
            palFactor,
            bmr: liveBmr,
            tdee: liveTdee,
            targetDeltaKcal,
            proteinPerKg,
            fatPerKg,
            targetCalories,
            targetProteinG: proteinG,
            targetFatG: fatG,
            targetCarbsG: carbsG,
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
        showToast(bioRes.error || 'No se pudieron guardar tu biometría, calorías y macros.', 'warning');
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
          ? 'Protocolo nutricional y biometría guardados en modo local'
          : 'Protocolo nutricional y biometría guardados correctamente',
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
    <div className="p-4 sm:p-gutter-desktop max-w-[1200px] mx-auto w-full flex flex-col gap-space-lg animate-in fade-in duration-150 pb-20">
      {/* Page Header */}
      <header className="flex flex-col gap-1 max-w-3xl">
        <p className="font-label-sm text-label-sm uppercase tracking-wider text-primary font-semibold">
          Nutrición
        </p>
        <h1 className="font-headline-lg text-headline-lg text-on-surface font-semibold tracking-tight text-balance">
          Guía y Ajustes del Protocolo Nutricional
        </h1>
        <p className="font-body-md text-body-md text-on-surface-variant">
          Configura tu biometría, nivel de actividad (PAL), calorías y macronutrientes en un solo lugar, junto con tus preferencias diarias y pautas prácticas.
        </p>
      </header>

      {/* BLOQUE 1 — CONFIGURACIÓN DEL PROTOCOLO (BIOMETRÍA + METABOLISMO + MACROS) */}
      <section className="bg-surface-container-lowest rounded-2xl border border-surface-container p-5 sm:p-space-lg flex flex-col gap-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-surface-container/70">
          <div className="flex flex-col gap-0.5">
            <h2 className="font-headline-sm text-lg font-bold text-on-surface">
              Configuración del Protocolo y Metabolismo
            </h2>
            <p className="text-xs text-on-surface-variant">
              Actualiza tus datos biométricos y factor de actividad para calcular tu TMB y GET (Mifflin-St Jeor) en tiempo real.
            </p>
          </div>
          <span className="text-xs font-semibold text-on-surface-variant tabular-nums shrink-0">
            Atleta: <strong className="text-on-surface">{currentUser?.name || 'Atleta'}</strong>
          </span>
        </div>

        {/* 1.1 Biometric Inputs & PAL Selector */}
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col gap-1.5">
              <label htmlFor="bio-weight" className="text-xs font-semibold text-on-surface-variant">
                Peso actual (kg)
              </label>
              <input
                id="bio-weight"
                type="number"
                step="0.1"
                min={25}
                max={300}
                value={weightKg}
                onChange={e => {
                  setWeightKg(parseFloat(e.target.value) || 0);
                  setIsDirty(true);
                }}
                className="w-full px-3 py-2 rounded-lg bg-surface-container-lowest border border-surface-container font-mono text-base font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
              />
            </div>

            <div className="p-3.5 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col gap-1.5">
              <label htmlFor="bio-height" className="text-xs font-semibold text-on-surface-variant">
                Altura (cm)
              </label>
              <input
                id="bio-height"
                type="number"
                step="1"
                min={100}
                max={250}
                value={heightCm}
                onChange={e => {
                  setHeightCm(parseFloat(e.target.value) || 0);
                  setIsDirty(true);
                }}
                className="w-full px-3 py-2 rounded-lg bg-surface-container-lowest border border-surface-container font-mono text-base font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
              />
            </div>

            <div className="p-3.5 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col gap-1.5">
              <label htmlFor="bio-age" className="text-xs font-semibold text-on-surface-variant">
                Edad (años)
              </label>
              <input
                id="bio-age"
                type="number"
                step="1"
                min={14}
                max={100}
                value={age}
                onChange={e => {
                  setAge(parseInt(e.target.value, 10) || 0);
                  setIsDirty(true);
                }}
                className="w-full px-3 py-2 rounded-lg bg-surface-container-lowest border border-surface-container font-mono text-base font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
              />
            </div>

            <div className="p-3.5 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-on-surface-variant">Sexo (ecuación)</span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-surface-container-lowest rounded-lg border border-surface-container">
                {(
                  [
                    { id: 'male', label: 'Hombre' },
                    { id: 'female', label: 'Mujer' },
                  ] as Array<{ id: BiologicalSex; label: string }>
                ).map(opt => {
                  const active = sex === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setSex(opt.id);
                        setIsDirty(true);
                      }}
                      className={`py-1.5 px-2 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        active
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
          </div>

          {/* PAL Selector + Transparent TMB & GET/TDEE Readout */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
            <div className="lg:col-span-5 p-3.5 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col justify-between gap-2">
              <label htmlFor="select-pal-unified" className="text-xs font-semibold text-on-surface-variant">
                Factor de Actividad Física (PAL)
              </label>
              <select
                id="select-pal-unified"
                value={palFactor}
                onChange={e => {
                  setPalFactor(parseFloat(e.target.value));
                  setIsDirty(true);
                }}
                className="w-full px-3 py-2.5 rounded-lg bg-surface-container-lowest border border-surface-container text-sm font-medium text-on-surface focus:outline-none focus:border-primary cursor-pointer"
              >
                {PAL_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <span className="text-[11px] text-on-surface-variant">
                Multiplica tu TMB para obtener tu gasto calórico diario estimado.
              </span>
            </div>

            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col justify-between gap-1.5">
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

              <div className="p-3.5 rounded-xl bg-primary/6 border border-primary/40 flex flex-col justify-between gap-1.5">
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
                  {macroBreakdown.proteinPct}% · {macroBreakdown.proteinPerKg} g/kg
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-baseline gap-1.5">
                  <input
                    type="number"
                    min={40}
                    max={400}
                    value={proteinG}
                    onChange={e => handleProteinChange(Number(e.target.value))}
                    aria-label="Gramos diarios de proteína"
                    className="w-20 px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container font-mono text-lg font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                  <span className="text-xs font-semibold text-on-surface-variant">g</span>
                </div>
                <span className="font-mono text-xs text-on-surface-variant tabular-nums">
                  {macroBreakdown.proteinKcal} kcal
                </span>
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
                    className="w-20 px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container font-mono text-lg font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                  <span className="text-xs font-semibold text-on-surface-variant">g</span>
                </div>
                <span className="font-mono text-xs text-on-surface-variant tabular-nums">
                  {macroBreakdown.carbsKcal} kcal
                </span>
              </div>
              <span className="text-[11px] text-on-surface-variant">
                Se ajusta automáticamente al modificar calorías, proteína o grasas.
              </span>
            </div>

            {/* Fats */}
            <div className="p-4 rounded-xl bg-surface-container-low/50 border border-surface-container flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-on-surface">Grasas</span>
                <span className="font-mono text-xs font-semibold text-on-surface-variant tabular-nums">
                  {macroBreakdown.fatPct}% · {macroBreakdown.fatPerKg} g/kg
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-baseline gap-1.5">
                  <input
                    type="number"
                    min={25}
                    max={250}
                    value={fatG}
                    onChange={e => handleFatChange(Number(e.target.value))}
                    aria-label="Gramos diarios de grasas"
                    className="w-20 px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container font-mono text-lg font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                  <span className="text-xs font-semibold text-on-surface-variant">g</span>
                </div>
                <span className="font-mono text-xs text-on-surface-variant tabular-nums">
                  {macroBreakdown.fatKcal} kcal
                </span>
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

        {/* Single Unified Save CTA */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-surface-container/70">
          <span className="text-xs text-on-surface-variant">
            {isDirty
              ? 'Tienes cambios pendientes por guardar (biometría, actividad, calorías y preferencias).'
              : 'Tu biometría, protocolo nutricional y preferencias están sincronizados con tu cuenta.'}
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
    </div>
  );
};
