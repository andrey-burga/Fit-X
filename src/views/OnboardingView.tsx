/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Onboarding Wizard (v1.6.1)
 * Ultrarrapid 3-step onboarding flow with Linear / MacroFactor / Apple Salud aesthetics,
 * Dual Theme (Light/Dark), 1px dividers, tabular-nums, and instant template & mesocycle bootstrap.
 */

import React, { useState, useMemo } from 'react';
import { useApp } from '../context/AppContext';
import { useTheme } from '../context/ThemeContext';
import {
  WeightUnit,
  HeightUnit,
  AthleteGoal,
  TrainingExperience,
  DietaryPreference,
} from '../types/auth';
import {
  toCanonicalKg,
  toCanonicalCm,
  fromCanonicalKg,
  fromCanonicalCm,
  formatWeight,
  formatHeight,
} from '../services/unitConversion';

const GOAL_OPTIONS: {
  id: AthleteGoal;
  title: string;
  subtitle: string;
  deltaKcal: number;
  proteinPerKg: number;
  fatPerKg: number;
  icon: string;
}[] = [
  {
    id: 'ganancia_muscular',
    title: 'Hipertrofia / Ganancia',
    subtitle: 'Superávit controlado (+300 kcal) para optimizar síntesis proteica.',
    deltaKcal: 300,
    proteinPerKg: 2.0,
    fatPerKg: 0.9,
    icon: 'fitness_center',
  },
  {
    id: 'perdida_grasa',
    title: 'Definición / Déficit',
    subtitle: 'Déficit calórico moderado (-400 kcal) preservando masa magra.',
    deltaKcal: -400,
    proteinPerKg: 2.2,
    fatPerKg: 0.8,
    icon: 'local_fire_department',
  },
  {
    id: 'mantenimiento',
    title: 'Recomposición / Mantenimiento',
    subtitle: 'Balance isocalórico (0 kcal) para ganar densidad y reducir grasa.',
    deltaKcal: 0,
    proteinPerKg: 2.0,
    fatPerKg: 0.85,
    icon: 'balance',
  },
];

const PAL_OPTIONS = [
  { factor: 1.2, label: 'Sedentario', desc: 'Trabajo de escritorio, poco movimiento diario' },
  { factor: 1.375, label: 'Ligero', desc: 'Actividad ligera o ejercicio 1-2 días / sem' },
  { factor: 1.55, label: 'Moderado (Recomendado)', desc: 'Entrenamiento de fuerza 3-5 días / sem' },
  { factor: 1.725, label: 'Intenso', desc: 'Entrenamiento intenso diario o físico exigente' },
];

const TEMPLATE_OPTIONS = [
  {
    id: 'template_full_body_3d',
    title: 'Full Body (3 Días)',
    desc: 'Ideal para menor frecuencia semanal con alta intensidad por sesión.',
    days: 3,
  },
  {
    id: 'template_torso_pierna_4d',
    title: 'Torso / Pierna (4 Días)',
    desc: 'El estándar de oro para hipertrofia y recuperación equilibrada.',
    days: 4,
  },
  {
    id: 'template_push_pull_legs_3d',
    title: 'PPL / Híbrido (5 Días)',
    desc: 'Empuje, Tirón y Pierna con enfoque avanzado en hipertrofia.',
    days: 5,
  },
  {
    id: 'none',
    title: 'Empezar en Blanco',
    desc: 'Crea tus propias rutinas desde cero con el catálogo global (+120 ejercicios).',
    days: 0,
  },
];

export const OnboardingView: React.FC = () => {
  const {
    currentUser,
    biometrics,
    athletePreferences,
    completeOnboarding,
    createRoutineFromTemplate,
    createMesocycle,
    logout,
    isLoggingOut,
  } = useApp();

  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';

  // 3-Step Wizard State
  const [currentStep, setCurrentStep] = useState<number>(() => {
    return currentUser?.onboardingStep && currentUser.onboardingStep >= 1 && currentUser.onboardingStep <= 3
      ? currentUser.onboardingStep
      : 1;
  });

  // Step 1 States (Profile & Goals)
  const [fullName, setFullName] = useState<string>(currentUser?.name || 'Atleta Vigor');
  const [sex, setSex] = useState<string>('masculino');
  const [age, setAge] = useState<number>(biometrics.age || 28);
  const [weightUnit, setWeightUnit] = useState<WeightUnit>(athletePreferences.weightUnit || 'kg');
  const [heightUnit, setHeightUnit] = useState<HeightUnit>(athletePreferences.heightUnit || 'cm');
  const [displayWeight, setDisplayWeight] = useState<number>(() => {
    return fromCanonicalKg(biometrics.weightKg || 74.5, athletePreferences.weightUnit || 'kg');
  });
  const [displayHeight, setDisplayHeight] = useState<number>(() => {
    return fromCanonicalCm(biometrics.heightCm || 178, athletePreferences.heightUnit || 'cm');
  });
  const [selectedGoal, setSelectedGoal] = useState<AthleteGoal>(() => {
    return currentUser?.goal || 'ganancia_muscular';
  });
  const [palFactor, setPalFactor] = useState<number>(biometrics.palFactor || 1.55);

  // Step 2 States (Training & Nutrition)
  const [trainingDays, setTrainingDays] = useState<number>(athletePreferences.trainingDaysPerWeek || 4);
  const [hasCardio, setHasCardio] = useState<boolean>(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('template_torso_pierna_4d');
  const [experience, setExperience] = useState<TrainingExperience>('intermedio');

  // Step 3 States (Review & Mesocycle creation)
  const [createInitialMesocycle, setCreateInitialMesocycle] = useState<boolean>(true);

  // UI feedback
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [stepError, setStepError] = useState<string | null>(null);

  // Unit conversions
  const handleWeightUnitChange = (newUnit: WeightUnit) => {
    if (newUnit === weightUnit) return;
    const currentCanonical = toCanonicalKg(displayWeight, weightUnit);
    const converted = fromCanonicalKg(currentCanonical, newUnit);
    setWeightUnit(newUnit);
    setDisplayWeight(converted);
  };

  const handleHeightUnitChange = (newUnit: HeightUnit) => {
    if (newUnit === heightUnit) return;
    const currentCanonical = toCanonicalCm(displayHeight, heightUnit);
    const converted = fromCanonicalCm(currentCanonical, newUnit);
    setHeightUnit(newUnit);
    setDisplayHeight(converted);
  };

  const canonicalKg = useMemo(() => toCanonicalKg(displayWeight, weightUnit), [displayWeight, weightUnit]);
  const canonicalCm = useMemo(() => toCanonicalCm(displayHeight, heightUnit), [displayHeight, heightUnit]);

  const activeGoalConfig = useMemo(() => {
    return GOAL_OPTIONS.find(g => g.id === selectedGoal) || GOAL_OPTIONS[0];
  }, [selectedGoal]);

  const previewMetrics = useMemo(() => {
    const validKg = canonicalKg > 0 ? canonicalKg : 70;
    const validCm = canonicalCm > 50 ? canonicalCm : 175;
    const validAge = age > 10 ? age : 28;

    const bmr = Math.round(10 * validKg + 6.25 * validCm - 5 * validAge + (sex === 'femenino' ? -161 : 5));
    const cardioBonus = hasCardio ? 250 : 0;
    const tdee = Math.round(bmr * palFactor + cardioBonus);
    const targetKcal = Math.max(1200, tdee + activeGoalConfig.deltaKcal);
    const targetProteinG = Math.round(validKg * activeGoalConfig.proteinPerKg);
    const targetFatG = Math.round(validKg * activeGoalConfig.fatPerKg);
    const targetCarbsG = Math.max(50, Math.round((targetKcal - targetProteinG * 4 - targetFatG * 9) / 4));

    const proteinKcal = targetProteinG * 4;
    const fatKcal = targetFatG * 9;
    const carbsKcal = targetCarbsG * 4;
    const totalMacroKcal = proteinKcal + fatKcal + carbsKcal;

    const pPct = Math.round((proteinKcal / totalMacroKcal) * 100);
    const fPct = Math.round((fatKcal / totalMacroKcal) * 100);
    const cPct = Math.max(0, 100 - pPct - fPct);
    const bmi = Math.round((validKg / Math.pow(validCm / 100, 2)) * 10) / 10;

    return {
      bmr,
      tdee,
      targetKcal,
      targetProteinG,
      targetFatG,
      targetCarbsG,
      pPct,
      fPct,
      cPct,
      bmi,
    };
  }, [canonicalKg, canonicalCm, age, sex, palFactor, hasCardio, activeGoalConfig]);

  const validateStep = (step: number): boolean => {
    setStepError(null);
    if (step === 1) {
      if (!fullName.trim() || fullName.trim().length < 2) {
        setStepError('Ingresa un nombre válido de al menos 2 caracteres.');
        return false;
      }
      if (canonicalKg <= 30 || canonicalKg >= 300) {
        setStepError(`El peso ingresado no está en un rango válido (30-300 kg).`);
        return false;
      }
      if (canonicalCm <= 100 || canonicalCm >= 250) {
        setStepError(`La estatura ingresada no está en un rango válido (100-250 cm).`);
        return false;
      }
      if (age < 14 || age > 100) {
        setStepError('Ingresa una edad válida entre 14 y 100 años.');
        return false;
      }
    }
    return true;
  };

  const handleNext = () => {
    if (!validateStep(currentStep)) return;
    const next = Math.min(3, currentStep + 1);
    setCurrentStep(next);
  };

  const handleBack = () => {
    setStepError(null);
    const prev = Math.max(1, currentStep - 1);
    setCurrentStep(prev);
  };

  const handleFinalSubmit = async () => {
    setIsSubmitting(true);
    setStepError(null);

    try {
      // 1. Create initial routine if selected
      if (selectedTemplateId !== 'none') {
        try {
          await createRoutineFromTemplate(selectedTemplateId, fullName ? `${fullName} - Plan Base` : undefined);
        } catch (e) {
          console.error('Error creando rutina inicial:', e);
        }
      }

      // 2. Create initial mesocycle if checked
      if (createInitialMesocycle) {
        try {
          const mesoGoal = selectedGoal === 'perdida_grasa' ? 'cut_maintenance' : 'hypertrophy';
          await createMesocycle({
            name: 'Hipertrofia Bloque 1 (Inaugural)',
            goal: mesoGoal,
            startDate: new Date().toISOString().split('T')[0],
            durationWeeks: 4,
            status: 'active',
            notes: 'Mesociclo inicial configurado automáticamente en el onboarding.',
          });
        } catch (e) {
          console.error('Error creando mesociclo inicial:', e);
        }
      }

      // 3. Complete onboarding
      const result = await completeOnboarding({
        profile: {
          name: fullName.trim(),
          goal: selectedGoal,
          location: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Bogotá (UTC-5)',
        },
        biometrics: {
          weightKg: canonicalKg,
          heightCm: canonicalCm,
          age,
          bodyFatPct: 15,
          palFactor,
          targetDeltaKcal: activeGoalConfig.deltaKcal,
          proteinPerKg: activeGoalConfig.proteinPerKg,
          fatPerKg: activeGoalConfig.fatPerKg,
          targetCalories: previewMetrics.targetKcal,
          targetProteinG: previewMetrics.targetProteinG,
          targetFatG: previewMetrics.targetFatG,
          targetCarbsG: previewMetrics.targetCarbsG,
          bmr: previewMetrics.bmr,
          tdee: previewMetrics.tdee,
        },
        preferences: {
          weightUnit,
          heightUnit,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Bogota',
          trainingDaysPerWeek: trainingDays,
          trainingExperience: experience,
          availableEquipment: ['barra', 'mancuerna', 'polea', 'maquina', 'peso_corporal'],
          trainingGoal: selectedGoal,
          muscleFocus: ['pectoral', 'dorsal_ancho', 'cuadriceps'],
          mealsPerDay: 4,
          dietaryPreference: 'omnivoro',
          onboardingCompleted: true,
          onboardingStep: 3,
        },
      });

      setIsSubmitting(false);
      if (!result.success) {
        setStepError(result.error || 'No se pudo guardar la configuración. Reintenta.');
      }
    } catch (err) {
      setIsSubmitting(false);
      setStepError(err instanceof Error ? err.message : 'Error inesperado al finalizar el onboarding.');
    }
  };

  return (
    <div className="min-h-screen bg-surface flex flex-col items-center justify-center p-3 sm:p-4 text-on-surface antialiased font-body-md">
      <div className="w-full max-w-lg bg-surface-container-lowest rounded-2xl shadow-xl border border-surface-container/80 overflow-hidden flex flex-col my-auto relative">
        
        {/* Top 1px progress bar */}
        <div className="absolute top-0 left-0 right-0 h-[2px] bg-surface-container-high z-20">
          <div
            className="bg-primary h-full transition-all duration-300"
            style={{ width: `${(currentStep / 3) * 100}%` }}
          />
        </div>

        {/* Minimalist Header */}
        <header className="px-5 py-4 border-b border-surface-container/60 flex items-center justify-between bg-surface-container-low/30">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-primary flex items-center justify-center text-on-primary font-bold shadow-xs">
              <span className="material-symbols-outlined text-base">vital_signs</span>
            </div>
            <div>
              <h1 className="text-xs font-bold uppercase tracking-wider text-primary">VigorCore</h1>
              <span className="text-[11px] text-on-surface-variant font-medium">Paso {currentStep} de 3</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Dual Theme Toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              className="p-1.5 rounded-lg border border-surface-container bg-surface-container-low text-on-surface-variant hover:text-on-surface transition-colors"
              title={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            >
              <span className="material-symbols-outlined text-base">
                {isDark ? 'light_mode' : 'dark_mode'}
              </span>
            </button>

            <button
              type="button"
              onClick={logout}
              disabled={isLoggingOut}
              className="p-1.5 rounded-lg border border-surface-container bg-surface-container-low text-on-surface-variant hover:text-error transition-colors"
              title="Cerrar sesión"
            >
              <span className="material-symbols-outlined text-base">logout</span>
            </button>
          </div>
        </header>

        {/* Error Alert */}
        {stepError && (
          <div className="mx-5 mt-4 p-3 bg-error-container/30 border border-error/30 rounded-xl text-error text-xs flex items-center gap-2">
            <span className="material-symbols-outlined text-base shrink-0">error</span>
            <span>{stepError}</span>
          </div>
        )}

        {/* Wizard Body */}
        <main className="p-5 sm:p-6 flex-1 overflow-y-auto max-h-[72vh]">
          
          {/* ========================================================== */}
          {/* PASO 1 — PERFIL Y OBJETIVO                                */}
          {/* ========================================================== */}
          {currentStep === 1 && (
            <div className="flex flex-col gap-5 text-left">
              <div>
                <h2 className="text-lg font-bold tracking-tight text-on-surface">Perfil y Objetivo del Atleta</h2>
                <p className="text-xs text-on-surface-variant mt-0.5">
                  Configura tus datos biométricos y tu meta principal para calibrar el motor metabólico.
                </p>
              </div>

              <div className="flex flex-col gap-4">
                {/* Nombre */}
                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1">
                    Nombre o Alias <span className="text-primary">*</span>
                  </label>
                  <input
                    type="text"
                    value={fullName}
                    onChange={e => setFullName(e.target.value)}
                    placeholder="Ej: Alejandro Gaviria"
                    className="w-full px-3 py-2 bg-surface-container-low border border-surface-container rounded-xl text-xs text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>

                {/* Sexo & Edad */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-on-surface-variant mb-1">Sexo Biológico</label>
                    <select
                      value={sex}
                      onChange={e => setSex(e.target.value)}
                      className="w-full px-3 py-2 bg-surface-container-low border border-surface-container rounded-xl text-xs text-on-surface focus:outline-none focus:border-primary"
                    >
                      <option value="masculino">Masculino</option>
                      <option value="femenino">Femenino</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-on-surface-variant mb-1">Edad (Años)</label>
                    <input
                      type="number"
                      min="14"
                      max="100"
                      value={age}
                      onChange={e => setAge(parseInt(e.target.value) || 28)}
                      className="w-full px-3 py-2 bg-surface-container-low border border-surface-container rounded-xl text-xs text-on-surface font-mono focus:outline-none focus:border-primary"
                    />
                  </div>
                </div>

                {/* Peso y Estatura con Unidades */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="p-2.5 bg-surface-container-low rounded-xl border border-surface-container">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[11px] font-semibold text-on-surface-variant">Peso Actual</span>
                      <div className="flex gap-1 bg-surface-container p-0.5 rounded text-[10px]">
                        <button
                          type="button"
                          onClick={() => handleWeightUnitChange('kg')}
                          className={`px-1.5 py-0.5 rounded ${weightUnit === 'kg' ? 'bg-primary text-on-primary font-bold' : 'text-on-surface-variant'}`}
                        >
                          kg
                        </button>
                        <button
                          type="button"
                          onClick={() => handleWeightUnitChange('lbs')}
                          className={`px-1.5 py-0.5 rounded ${weightUnit === 'lbs' ? 'bg-primary text-on-primary font-bold' : 'text-on-surface-variant'}`}
                        >
                          lbs
                        </button>
                      </div>
                    </div>
                    <input
                      type="number"
                      step="0.1"
                      value={displayWeight}
                      onChange={e => setDisplayWeight(parseFloat(e.target.value) || 0)}
                      className="w-full px-2.5 py-1.5 bg-surface-container-lowest border border-surface-container rounded-lg text-xs font-mono text-on-surface focus:outline-none focus:border-primary"
                    />
                  </div>

                  <div className="p-2.5 bg-surface-container-low rounded-xl border border-surface-container">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[11px] font-semibold text-on-surface-variant">Estatura</span>
                      <div className="flex gap-1 bg-surface-container p-0.5 rounded text-[10px]">
                        <button
                          type="button"
                          onClick={() => handleHeightUnitChange('cm')}
                          className={`px-1.5 py-0.5 rounded ${heightUnit === 'cm' ? 'bg-primary text-on-primary font-bold' : 'text-on-surface-variant'}`}
                        >
                          cm
                        </button>
                        <button
                          type="button"
                          onClick={() => handleHeightUnitChange('in')}
                          className={`px-1.5 py-0.5 rounded ${heightUnit === 'in' ? 'bg-primary text-on-primary font-bold' : 'text-on-surface-variant'}`}
                        >
                          in
                        </button>
                      </div>
                    </div>
                    <input
                      type="number"
                      step="0.5"
                      value={displayHeight}
                      onChange={e => setDisplayHeight(parseFloat(e.target.value) || 0)}
                      className="w-full px-2.5 py-1.5 bg-surface-container-lowest border border-surface-container rounded-lg text-xs font-mono text-on-surface focus:outline-none focus:border-primary"
                    />
                  </div>
                </div>

                {/* Objetivo Principal */}
                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                    Objetivo Metabólico Principal
                  </label>
                  <div className="grid grid-cols-1 gap-2">
                    {GOAL_OPTIONS.map(g => (
                      <div
                        key={g.id}
                        onClick={() => setSelectedGoal(g.id)}
                        className={`p-3 rounded-xl border cursor-pointer transition-all flex items-center justify-between ${
                          selectedGoal === g.id
                            ? 'bg-primary/10 border-primary ring-1 ring-primary'
                            : 'bg-surface-container-low border-surface-container hover:bg-surface-container'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <span className={`material-symbols-outlined text-lg ${selectedGoal === g.id ? 'text-primary' : 'text-on-surface-variant'}`}>
                            {g.icon}
                          </span>
                          <div>
                            <span className="text-xs font-bold text-on-surface block">{g.title}</span>
                            <span className="text-[10px] text-on-surface-variant leading-tight block">{g.subtitle}</span>
                          </div>
                        </div>
                        <span className={`text-[11px] font-mono font-bold shrink-0 ${g.deltaKcal < 0 ? 'text-amber-500' : g.deltaKcal > 0 ? 'text-emerald-500' : 'text-primary'}`}>
                          {g.deltaKcal > 0 ? `+${g.deltaKcal}` : g.deltaKcal} kcal
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Factor PAL (Nivel de Actividad) */}
                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                    Nivel de Actividad Diaria (PAL)
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {PAL_OPTIONS.map(opt => (
                      <div
                        key={opt.factor}
                        onClick={() => setPalFactor(opt.factor)}
                        className={`p-2 rounded-xl border cursor-pointer transition-all ${
                          palFactor === opt.factor
                            ? 'bg-primary/10 border-primary'
                            : 'bg-surface-container-low border-surface-container hover:bg-surface-container'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-on-surface">{opt.label}</span>
                          <span className="text-[10px] font-mono text-primary font-semibold">×{opt.factor}</span>
                        </div>
                        <span className="text-[10px] text-on-surface-variant block mt-0.5 truncate">{opt.desc}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Live Base Calorie Estimation Pill */}
                <div className="p-3 bg-primary-container/15 border border-primary/30 rounded-xl flex items-center justify-between">
                  <span className="text-xs font-semibold text-on-surface">Estimación de Calorías Base (TDEE):</span>
                  <span className="text-xs font-mono font-bold text-primary tabular-nums">
                    {previewMetrics.tdee} kcal/día (Meta: {previewMetrics.targetKcal} kcal)
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* ========================================================== */}
          {/* PASO 2 — ENTRENAMIENTO Y NUTRICIÓN                          */}
          {/* ========================================================== */}
          {currentStep === 2 && (
            <div className="flex flex-col gap-5 text-left">
              <div>
                <h2 className="text-lg font-bold tracking-tight text-on-surface">Entrenamiento y Plantilla Inicial</h2>
                <p className="text-xs text-on-surface-variant mt-0.5">
                  Define tu frecuencia de fuerza y selecciona una rutina inicial precargada desde el catálogo global (+120 ejercicios).
                </p>
              </div>

              <div className="flex flex-col gap-4">
                {/* Días de fuerza */}
                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                    Días de Fuerza por Semana
                  </label>
                  <div className="grid grid-cols-4 gap-2">
                    {[3, 4, 5, 6].map(days => (
                      <button
                        key={days}
                        type="button"
                        onClick={() => setTrainingDays(days)}
                        className={`py-2 rounded-xl border text-xs font-semibold transition-all tabular-nums ${
                          trainingDays === days
                            ? 'bg-primary text-on-primary border-primary shadow-xs'
                            : 'bg-surface-container-low border-surface-container text-on-surface hover:bg-surface-container'
                        }`}
                      >
                        {days} días
                      </button>
                    ))}
                  </div>
                </div>

                {/* Switch Cardio / Running */}
                <div
                  onClick={() => setHasCardio(!hasCardio)}
                  className={`p-3 rounded-xl border cursor-pointer flex items-center justify-between transition-colors ${
                    hasCardio ? 'bg-primary/10 border-primary' : 'bg-surface-container-low border-surface-container'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span className={`material-symbols-outlined text-xl ${hasCardio ? 'text-primary' : 'text-on-surface-variant'}`}>
                      directions_run
                    </span>
                    <div>
                      <span className="text-xs font-bold text-on-surface block">¿Combinas fuerza con running / cardio?</span>
                      <span className="text-[10px] text-on-surface-variant block">Ajusta automáticamente el perfil calórico y extra de carbohidratos.</span>
                    </div>
                  </div>
                  <span className={`material-symbols-outlined text-lg ${hasCardio ? 'text-primary font-bold' : 'text-on-surface-variant'}`}>
                    {hasCardio ? 'check_box' : 'check_box_outline_blank'}
                  </span>
                </div>

                {/* Selector de Plantilla Inicial */}
                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                    Plantilla Inicial (Mapeada al Catálogo Global)
                  </label>
                  <div className="grid grid-cols-1 gap-2">
                    {TEMPLATE_OPTIONS.map(tpl => (
                      <div
                        key={tpl.id}
                        onClick={() => setSelectedTemplateId(tpl.id)}
                        className={`p-3 rounded-xl border cursor-pointer transition-all flex items-center justify-between ${
                          selectedTemplateId === tpl.id
                            ? 'bg-primary/10 border-primary ring-1 ring-primary'
                            : 'bg-surface-container-low border-surface-container hover:bg-surface-container'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <span className={`material-symbols-outlined text-lg mt-0.5 ${selectedTemplateId === tpl.id ? 'text-primary' : 'text-on-surface-variant'}`}>
                            {tpl.id === 'none' ? 'note_add' : 'fitness_center'}
                          </span>
                          <div>
                            <span className="text-xs font-bold text-on-surface block">{tpl.title}</span>
                            <span className="text-[10px] text-on-surface-variant block mt-0.5 leading-tight">{tpl.desc}</span>
                          </div>
                        </div>
                        <span className={`text-[10px] font-mono font-semibold px-2 py-1 rounded shrink-0 ${
                          selectedTemplateId === tpl.id ? 'bg-primary text-on-primary' : 'bg-surface-container text-on-surface-variant'
                        }`}>
                          {tpl.days > 0 ? `${tpl.days} días` : 'Manual'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ========================================================== */}
          {/* PASO 3 — TU PLAN LISTO & RESUMEN                          */}
          {/* ========================================================== */}
          {currentStep === 3 && (
            <div className="flex flex-col gap-5 text-left">
              <div>
                <h2 className="text-lg font-bold tracking-tight text-on-surface">Tu Plan VigorCore Está Listo</h2>
                <p className="text-xs text-on-surface-variant mt-0.5">
                  Revisa tu resumen y confirma para inicializar tu base de datos local y en la nube.
                </p>
              </div>

              {/* Minimalist Summary with 1px dividers */}
              <div className="bg-surface-container-low rounded-xl border border-surface-container p-4 space-y-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-on-surface flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-sm text-primary">person</span>
                    Atleta
                  </span>
                  <span className="text-xs font-semibold text-on-surface">{fullName}</span>
                </div>

                <div className="h-[1px] bg-surface-container" />

                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-on-surface flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-sm text-primary">track_changes</span>
                    Objetivo & Calorías
                  </span>
                  <span className="text-xs font-mono font-bold text-primary tabular-nums">
                    {previewMetrics.targetKcal} kcal / día
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center pt-1">
                  <div className="p-2 bg-surface-container-lowest rounded-lg border border-surface-container/60">
                    <span className="text-[10px] uppercase font-semibold text-primary block">Proteínas</span>
                    <span className="text-xs font-bold font-mono text-on-surface mt-0.5 block tabular-nums">{previewMetrics.targetProteinG}g</span>
                    <span className="text-[10px] text-on-surface-variant font-mono tabular-nums">{previewMetrics.pPct}%</span>
                  </div>
                  <div className="p-2 bg-surface-container-lowest rounded-lg border border-surface-container/60">
                    <span className="text-[10px] uppercase font-semibold text-amber-500 block">Carbos</span>
                    <span className="text-xs font-bold font-mono text-on-surface mt-0.5 block tabular-nums">{previewMetrics.targetCarbsG}g</span>
                    <span className="text-[10px] text-on-surface-variant font-mono tabular-nums">{previewMetrics.cPct}%</span>
                  </div>
                  <div className="p-2 bg-surface-container-lowest rounded-lg border border-surface-container/60">
                    <span className="text-[10px] uppercase font-semibold text-emerald-500 block">Grasas</span>
                    <span className="text-xs font-bold font-mono text-on-surface mt-0.5 block tabular-nums">{previewMetrics.targetFatG}g</span>
                    <span className="text-[10px] text-on-surface-variant font-mono tabular-nums">{previewMetrics.fPct}%</span>
                  </div>
                </div>

                <div className="h-[1px] bg-surface-container" />

                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-on-surface flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-sm text-primary">fitness_center</span>
                    Rutina & Frecuencia
                  </span>
                  <span className="text-xs font-semibold text-on-surface">
                    {trainingDays} días / sem ({selectedTemplateId === 'none' ? 'Personalizada' : 'Plantilla Precargada'})
                  </span>
                </div>
              </div>

              {/* Mesocycle auto-creation option checkbox */}
              <div
                onClick={() => setCreateInitialMesocycle(!createInitialMesocycle)}
                className={`p-3 rounded-xl border cursor-pointer flex items-center justify-between transition-colors ${
                  createInitialMesocycle ? 'bg-primary/10 border-primary' : 'bg-surface-container-low border-surface-container'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className={`material-symbols-outlined text-lg ${createInitialMesocycle ? 'text-primary' : 'text-on-surface-variant'}`}>
                    date_range
                  </span>
                  <div>
                    <span className="text-xs font-bold text-on-surface block">Crear automáticamente Bloque 1 / Mesociclo inicial (4 semanas)</span>
                    <span className="text-[10px] text-on-surface-variant block">Aprovecha el motor de progresión y autorregulación de la versión 1.5 desde el día 1.</span>
                  </div>
                </div>
                <span className={`material-symbols-outlined text-base ${createInitialMesocycle ? 'text-primary font-bold' : 'text-on-surface-variant'}`}>
                  {createInitialMesocycle ? 'check_box' : 'check_box_outline_blank'}
                </span>
              </div>
            </div>
          )}

        </main>

        {/* Footer Navigation */}
        <footer className="px-5 py-4 border-t border-surface-container/60 flex items-center justify-between bg-surface-container-low/50">
          <div>
            {currentStep > 1 ? (
              <button
                type="button"
                onClick={handleBack}
                disabled={isSubmitting}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-on-surface-variant hover:bg-surface-container transition-colors flex items-center gap-1"
              >
                <span className="material-symbols-outlined text-sm">arrow_back</span>
                <span>Atrás</span>
              </button>
            ) : (
              <div />
            )}
          </div>

          <div>
            {currentStep < 3 ? (
              <button
                type="button"
                onClick={handleNext}
                className="px-5 py-2.5 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5"
              >
                <span>Continuar</span>
                <span className="material-symbols-outlined text-sm">arrow_forward</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleFinalSubmit}
                disabled={isSubmitting}
                className="px-6 py-2.5 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-2 disabled:opacity-50"
              >
                {isSubmitting ? (
                  <>
                    <span className="material-symbols-outlined animate-spin text-sm">progress_activity</span>
                    <span>Guardando perfil...</span>
                  </>
                ) : (
                  <>
                    <span className="material-symbols-outlined text-sm">check_circle</span>
                    <span>Entrar a VigorCore</span>
                  </>
                )}
              </button>
            )}
          </div>
        </footer>

      </div>
    </div>
  );
};
