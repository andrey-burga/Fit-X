import React, { useEffect, useMemo, useState } from 'react';
import { Moon, Sun, Check, ArrowRight } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useTheme } from '../context/ThemeContext';
import { PublicFooter } from '../components/layout/PublicFooter';
import { warmupBackendSilently } from '../services/catalystClient';

type PreviewTab = 'en-vivo' | 'bloque' | 'nutricion';
type DayTypeOption = 'base' | 'fuerza' | 'fondo';

interface LiveSetPreview {
  setNumber: number;
  previous: string;
  weightKg: string;
  reps: number;
  rir: string;
  defaultDone: boolean;
}

const LIVE_SETS_INITIAL: LiveSetPreview[] = [
  { setNumber: 1, previous: '80 × 10', weightKg: '80', reps: 10, rir: '2', defaultDone: true },
  { setNumber: 2, previous: '80 × 9', weightKg: '80', reps: 10, rir: '2', defaultDone: true },
  { setNumber: 3, previous: '80 × 8', weightKg: '80', reps: 9, rir: '1', defaultDone: true },
  { setNumber: 4, previous: '80 × 7', weightKg: '80', reps: 8, rir: '1', defaultDone: false },
];

const MESOCYCLE_VOLUME_SUBGROUPS = [
  { name: 'Pecho', sets: 14, target: 16 },
  { name: 'Espalda alta', sets: 16, target: 16 },
  { name: 'Cuádriceps', sets: 12, target: 14 },
  { name: 'Deltoide lateral', sets: 12, target: 14 },
] as const;

const MESOCYCLE_WEEKLY_BARS = [
  { label: 'Sem 1', sets: 52, pct: 72, isCurrent: false, isDeload: false },
  { label: 'Sem 2', sets: 56, pct: 80, isCurrent: false, isDeload: false },
  { label: 'Sem 3', sets: 60, pct: 90, isCurrent: true, isDeload: false },
  { label: 'Sem 4', sets: 62, pct: 94, isCurrent: false, isDeload: false },
  { label: 'Sem 5', sets: 38, pct: 56, isCurrent: false, isDeload: true },
] as const;

const NUTRITION_DAY_TYPES: Record<
  DayTypeOption,
  {
    label: string;
    note: string;
    kcal: number;
    proteinG: number;
    carbsG: number;
    fatsG: number;
  }
> = {
  base: {
    label: 'Base',
    note: 'Día de descanso o actividad ligera',
    kcal: 2280,
    proteinG: 160,
    carbsG: 245,
    fatsG: 72,
  },
  fuerza: {
    label: 'Fuerza',
    note: 'Soporte glucogénico para sesión de pesas',
    kcal: 2560,
    proteinG: 160,
    carbsG: 315,
    fatsG: 72,
  },
  fondo: {
    label: 'Fondo',
    note: 'Alta demanda aeróbica y recuperación',
    kcal: 2890,
    proteinG: 160,
    carbsG: 398,
    fatsG: 72,
  },
};

const PILLARS = [
  {
    number: '01',
    span: 'md:col-span-7',
    title: 'Offline-First Real',
    description:
      'Registra series, comidas y compras sin señal; sincronización automática en cola al volver la conexión.',
    meta: 'Snapshot aislado por usuario · IndexedDB + cola local',
  },
  {
    number: '02',
    span: 'md:col-span-5',
    title: 'Progresión Serie por Serie',
    description:
      'Rangos dinámicos (6–8, 12–15, m/s) respetando la fatiga normal sin frenar tu Top Set.',
    meta: 'Autorregulación por RIR · Doble progresión real',
  },
  {
    number: '03',
    span: 'md:col-span-5',
    title: 'Mesociclos y Deload',
    description:
      'Matriz de los 15 subgrupos musculares y detección automática de fatiga para activar semanas de descarga.',
    meta: 'Bloques de 4 a 8 semanas · Control de carga',
  },
  {
    number: '04',
    span: 'md:col-span-7',
    title: 'Nutrición y Respaldo',
    description:
      'Metas dinámicas por tipo de día, tarjetas PNG compartibles (1080×1350) y exportación CSV/JSON.',
    meta: 'Respaldo sin IA · Portabilidad completa',
  },
] as const;

const COMPARISON_ROWS = [
  {
    criterion: 'Velocidad de arranque',
    traditional: 'Cargas pesadas con menús lentos y pantallas promocionales.',
    vigorcore: 'PWA instantánea desde caché local en menos de un segundo.',
  },
  {
    criterion: 'Uso sin internet',
    traditional: 'Pierde series o bloquea el registro dentro del gimnasio.',
    vigorcore: 'Operación completa offline con cola automática de sincronización.',
  },
  {
    criterion: 'Lógica de progresión',
    traditional: 'Promedios rígidos que frenan tu serie principal por fatiga acumulada.',
    vigorcore: 'Doble progresión serie por serie y detección determinista de descarga.',
  },
  {
    criterion: 'Privacidad / Aislamiento',
    traditional: 'Feeds sociales, telemetría invasiva y formatos cerrados.',
    vigorcore: 'Aislamiento estricto por cuenta y exportación libre en CSV y JSON.',
  },
] as const;

export const LandingView: React.FC = () => {
  const { navigate, isAuthenticated } = useApp();
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';

  const [previewTab, setPreviewTab] = useState<PreviewTab>('en-vivo');

  useEffect(() => {
    warmupBackendSilently();
  }, []);
  const [checkedSets, setCheckedSets] = useState<Record<number, boolean>>(() => ({
    1: true,
    2: true,
    3: true,
    4: false,
  }));
  const [dayType, setDayType] = useState<DayTypeOption>('fuerza');

  const completedPreviewCount = useMemo(
    () => LIVE_SETS_INITIAL.filter(s => checkedSets[s.setNumber]).length,
    [checkedSets]
  );

  const activeNutrition = NUTRITION_DAY_TYPES[dayType];

  const macroMix = useMemo(() => {
    const pKcal = activeNutrition.proteinG * 4;
    const cKcal = activeNutrition.carbsG * 4;
    const fKcal = activeNutrition.fatsG * 9;
    const total = pKcal + cKcal + fKcal || 1;
    const pPct = Math.round((pKcal / total) * 100);
    const fPct = Math.round((fKcal / total) * 100);
    const cPct = Math.max(0, 100 - pPct - fPct);
    return { pPct, cPct, fPct };
  }, [activeNutrition]);

  const scrollToSection = (sectionId: string) => {
    if (typeof document === 'undefined') return;
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleSignIn = () => {
    if (isAuthenticated) {
      navigate('dashboard-nutricional');
      return;
    }
    navigate('login');
  };

  const handleStartFree = () => {
    if (isAuthenticated) {
      navigate('dashboard-nutricional');
      return;
    }
    navigate('registro');
  };

  const togglePreviewSet = (setNumber: number) => {
    setCheckedSets(prev => ({ ...prev, [setNumber]: !prev[setNumber] }));
  };

  return (
    <div className="min-h-screen bg-background text-on-background font-landing-body antialiased overflow-x-hidden selection:bg-primary-fixed selection:text-on-primary-fixed">
      {/* 1. CABECERA FIJA MINIMALISTA */}
      <header className="sticky top-0 z-40 pt-[var(--sat)] bg-background/85 backdrop-blur-md border-b border-outline-variant">
        <div className="max-w-5xl mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-6">
          <a
            href="#/"
            onClick={e => {
              e.preventDefault();
              scrollToSection('resumen');
            }}
            className="inline-flex items-center gap-2 font-landing-display text-base sm:text-lg font-bold tracking-tight text-on-background whitespace-nowrap shrink-0"
          >
            <span
              className="w-6 h-6 rounded-md bg-primary text-on-primary inline-flex items-center justify-center shrink-0 text-xs font-bold"
              aria-hidden="true"
            >
              V
            </span>
            <span>VigorCore</span>
          </a>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
              title={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
              className="min-h-[38px] px-2 sm:px-2.5 rounded-lg border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low text-on-surface text-xs font-medium inline-flex items-center gap-1.5 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isDark ? (
                <Sun className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-on-surface-variant shrink-0" aria-hidden="true" />
              )}
              <span>{isDark ? 'Claro' : 'Oscuro'}</span>
            </button>

            <button
              type="button"
              onClick={handleSignIn}
              className="min-h-[38px] px-1.5 sm:px-2.5 text-xs sm:text-sm font-medium text-on-surface-variant hover:text-on-background hover:underline underline-offset-4 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isAuthenticated ? 'Mi panel' : 'Iniciar sesión'}
            </button>

            <button
              type="button"
              onClick={handleStartFree}
              className="min-h-[38px] px-2.5 sm:px-4 rounded-lg bg-primary hover:bg-primary-container text-on-primary text-xs sm:text-sm font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Empezar gratis
            </button>
          </div>
        </div>
      </header>

      <main>
        {/* 2. HERO DIRECTO Y PREVIEW INTERACTIVO EN CSS PURO */}
        <section
          id="resumen"
          className="max-w-5xl mx-auto px-4 sm:px-6 pt-12 pb-16 sm:pt-18 sm:pb-22"
        >
          <div className="max-w-3xl space-y-5">
            <p className="text-xs font-medium text-on-surface-variant">
              Fuerza, mesociclos y nutrición · PWA Offline-First
            </p>

            <h1
              className="font-landing-display font-bold tracking-tight text-on-background leading-[1.06]"
              style={{ fontSize: 'clamp(2.15rem, 4.4vw, 3.6rem)', textWrap: 'balance' }}
            >
              Entrena con ciencia. Registra sin señal.
            </h1>

            <p className="text-base sm:text-lg leading-relaxed text-on-surface-variant max-w-2xl">
              Doble progresión serie por serie, mesociclos con detección de descarga y nutrición
              diaria en una PWA ultrarrápida y privada.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleStartFree}
                className="min-h-[44px] px-5 py-2.5 rounded-lg bg-primary hover:bg-primary-container text-on-primary text-sm font-semibold inline-flex items-center gap-2 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Empezar gratis</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={handleSignIn}
                className="min-h-[44px] px-4 py-2.5 rounded-lg border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low text-on-background text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isAuthenticated ? 'Abrir espacio privado' : 'Iniciar sesión'}
              </button>
            </div>
          </div>

          {/* Vista previa interactiva ligera (CSS puro) */}
          <div
            id="preview"
            className="mt-10 sm:mt-12 rounded-xl border border-outline-variant bg-surface-container-lowest overflow-hidden"
          >
            {/* Cabecera con 3 pestañas conmutables */}
            <div className="px-4 sm:px-5 py-3 border-b border-outline-variant bg-surface-container-low/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Vista previa interactiva de VigorCore"
                className="inline-flex items-center gap-1 p-1 rounded-lg bg-surface-container-low border border-outline-variant self-start"
              >
                {(
                  [
                    { id: 'en-vivo', label: 'En vivo' },
                    { id: 'bloque', label: 'Bloque' },
                    { id: 'nutricion', label: 'Nutrición' },
                  ] as const
                ).map(tab => {
                  const active = previewTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setPreviewTab(tab.id)}
                      className={`min-h-[34px] px-3 rounded-md text-xs font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-surface-container-lowest text-on-background'
                          : 'text-on-surface-variant hover:text-on-background'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <span className="text-xs text-on-surface-variant tabular-nums">
                Vista previa interactiva · Sin conexión requerida
              </span>
            </div>

            {/* Contenido por pestaña */}
            <div className="p-4 sm:p-6">
              {previewTab === 'en-vivo' && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5 pb-3 border-b border-outline-variant/70">
                    <div>
                      <h2 className="text-sm sm:text-base font-semibold text-on-background">
                        Press inclinado con barra · Rango 8–10 reps
                      </h2>
                      <p className="text-xs text-on-surface-variant tabular-nums mt-0.5">
                        Progresión serie por serie: 10, 9, 8, 7 → 10, 10, 9, 8
                      </p>
                    </div>
                    <span className="text-xs font-medium text-primary-container dark:text-primary tabular-nums whitespace-nowrap">
                      {completedPreviewCount} / {LIVE_SETS_INITIAL.length} series completadas
                    </span>
                  </div>

                  {/* Mini tabla responsive (0 scroll horizontal) */}
                  <div className="divide-y divide-outline-variant/70 text-xs sm:text-sm tabular-nums">
                    <div className="grid grid-cols-12 gap-1.5 sm:gap-2 pb-2 text-[11px] font-medium text-on-surface-variant">
                      <span className="col-span-1">#</span>
                      <span className="col-span-3">Ant</span>
                      <span className="col-span-2 text-right">kg</span>
                      <span className="col-span-2 text-right">reps</span>
                      <span className="col-span-2 text-right">RIR</span>
                      <span className="col-span-2 text-right">Listo</span>
                    </div>

                    {LIVE_SETS_INITIAL.map(set => {
                      const done = Boolean(checkedSets[set.setNumber]);
                      return (
                        <div
                          key={set.setNumber}
                          className={`grid grid-cols-12 items-center gap-1.5 sm:gap-2 py-2.5 transition-opacity duration-150 ${
                            done ? 'opacity-100' : 'opacity-80'
                          }`}
                        >
                          <span className="col-span-1 font-landing-mono font-semibold text-on-background">
                            S{set.setNumber}
                          </span>
                          <span className="col-span-3 font-landing-mono text-on-surface-variant truncate">
                            {set.previous}
                          </span>
                          <span className="col-span-2 text-right font-landing-mono font-medium text-on-background">
                            {set.weightKg}
                          </span>
                          <span className="col-span-2 text-right font-landing-mono font-semibold text-primary-container dark:text-primary">
                            {set.reps}
                          </span>
                          <span className="col-span-2 text-right font-landing-mono text-on-surface-variant">
                            {set.rir}
                          </span>
                          <div className="col-span-2 flex justify-end">
                            <button
                              type="button"
                              onClick={() => togglePreviewSet(set.setNumber)}
                              aria-pressed={done}
                              aria-label={`Marcar serie S${set.setNumber}`}
                              className={`min-h-[36px] min-w-[36px] rounded-lg border inline-flex items-center justify-center transition-colors duration-150 cursor-pointer ${
                                done
                                  ? 'bg-primary border-primary text-on-primary'
                                  : 'bg-surface-container-low border-outline-variant text-on-surface-variant hover:border-primary'
                              }`}
                            >
                              <Check className="w-4 h-4" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {previewTab === 'bloque' && (
                <div className="space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5 pb-3 border-b border-outline-variant/70">
                    <div>
                      <h2 className="text-sm sm:text-base font-semibold text-on-background">
                        Semana 3 de 5 · Hipertrofia
                      </h2>
                      <p className="text-xs text-on-surface-variant mt-0.5">
                        Matriz de volumen semanal efectivo y vigilancia automática de fatiga
                      </p>
                    </div>
                    <span className="text-xs font-medium text-primary-container dark:text-primary tabular-nums whitespace-nowrap">
                      60 series efectivas · Sin alerta de descarga
                    </span>
                  </div>

                  {/* Barras semanales del mesociclo */}
                  <div className="grid grid-cols-5 gap-2 sm:gap-3 items-end h-28 pt-2 border-b border-outline-variant/70 pb-3">
                    {MESOCYCLE_WEEKLY_BARS.map(bar => (
                      <div key={bar.label} className="flex flex-col items-center gap-1.5 h-full justify-end">
                        <span className="font-landing-mono text-[11px] text-on-surface-variant tabular-nums">
                          {bar.sets}
                        </span>
                        <div className="w-full max-w-[44px] flex-1 bg-surface-container-low rounded-md overflow-hidden flex items-end">
                          <div
                            className={`w-full origin-bottom transition-transform duration-200 rounded-t-sm ${
                              bar.isCurrent
                                ? 'bg-primary'
                                : bar.isDeload
                                  ? 'bg-tertiary/70'
                                  : 'bg-on-surface-variant/35'
                            }`}
                            style={{ height: '100%', transform: `scaleY(${bar.pct / 100})` }}
                          />
                        </div>
                        <span
                          className={`text-[11px] font-medium tabular-nums ${
                            bar.isCurrent
                              ? 'text-primary-container dark:text-primary font-semibold'
                              : 'text-on-surface-variant'
                          }`}
                        >
                          {bar.label}
                        </span>
                      </div>
                    ))}
                  </div>

                  {/* Distribución por subgrupo */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 tabular-nums">
                    {MESOCYCLE_VOLUME_SUBGROUPS.map(item => {
                      const ratio = Math.min(1, item.sets / item.target);
                      return (
                        <div key={item.name} className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-on-background">{item.name}</span>
                            <span className="font-landing-mono text-on-surface-variant">
                              {item.sets} / {item.target} series
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-sm bg-surface-container-low overflow-hidden">
                            <div
                              className="h-full w-full origin-left bg-primary transition-transform duration-200"
                              style={{ transform: `scaleX(${ratio})` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {previewTab === 'nutricion' && (
                <div className="space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-outline-variant/70">
                    <div>
                      <h2 className="text-sm sm:text-base font-semibold text-on-background">
                        Meta diaria según tipo de día
                      </h2>
                      <p className="text-xs text-on-surface-variant mt-0.5">
                        {activeNutrition.note}
                      </p>
                    </div>

                    <div
                      role="group"
                      aria-label="Seleccionar tipo de día"
                      className="inline-flex items-center gap-1 p-1 rounded-lg bg-surface-container-low border border-outline-variant self-start sm:self-auto"
                    >
                      {(['base', 'fuerza', 'fondo'] as const).map(key => {
                        const active = dayType === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setDayType(key)}
                            className={`min-h-[32px] px-3 rounded-md text-xs font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                              active
                                ? 'bg-primary text-on-primary'
                                : 'text-on-surface-variant hover:text-on-background'
                            }`}
                          >
                            {NUTRITION_DAY_TYPES[key].label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 tabular-nums">
                    <div>
                      <span className="text-xs text-on-surface-variant block">Calorías</span>
                      <span className="font-landing-mono text-2xl font-semibold text-on-background">
                        {activeNutrition.kcal.toLocaleString('es-ES')}
                      </span>
                      <span className="text-xs text-on-surface-variant block">kcal</span>
                    </div>
                    <div>
                      <span className="text-xs text-on-surface-variant block">Proteína</span>
                      <span className="font-landing-mono text-2xl font-semibold text-primary">
                        {activeNutrition.proteinG}g
                      </span>
                      <span className="text-xs text-on-surface-variant block">{macroMix.pPct}%</span>
                    </div>
                    <div>
                      <span className="text-xs text-on-surface-variant block">Carbohidratos</span>
                      <span className="font-landing-mono text-2xl font-semibold text-tertiary">
                        {activeNutrition.carbsG}g
                      </span>
                      <span className="text-xs text-on-surface-variant block">{macroMix.cPct}%</span>
                    </div>
                    <div>
                      <span className="text-xs text-on-surface-variant block">Grasas</span>
                      <span className="font-landing-mono text-2xl font-semibold text-on-background">
                        {activeNutrition.fatsG}g
                      </span>
                      <span className="text-xs text-on-surface-variant block">{macroMix.fPct}%</span>
                    </div>
                  </div>

                  {/* Barra proporcional de macros */}
                  <div className="space-y-2">
                    <div className="h-2.5 w-full rounded-sm overflow-hidden flex bg-surface-container-low">
                      <div
                        className="h-full bg-primary"
                        style={{ width: `${macroMix.pPct}%` }}
                      />
                      <div
                        className="h-full bg-tertiary"
                        style={{ width: `${macroMix.cPct}%` }}
                      />
                      <div
                        className="h-full bg-on-surface-variant/45"
                        style={{ width: `${macroMix.fPct}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-on-surface-variant tabular-nums">
                      <span>Proteína {macroMix.pPct}% · Carbos {macroMix.cPct}% · Grasas {macroMix.fPct}%</span>
                      <span>Ajuste automático de glucógeno por sesión</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* 3. BENTO GRID DE 4 PILARES REALES */}
        <section
          id="pilares"
          className="border-t border-outline-variant bg-surface-container-low/35 py-16 sm:py-20"
        >
          <div className="max-w-5xl mx-auto px-4 sm:px-6 space-y-10">
            <div className="max-w-2xl space-y-2.5">
              <p className="text-xs font-medium text-primary-container dark:text-primary">Arquitectura del sistema</p>
              <h2
                className="font-landing-display text-2xl sm:text-3xl font-bold tracking-tight text-on-background"
                style={{ textWrap: 'balance' }}
              >
                Cuatro pilares reales diseñados para entrenar sin fricción.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-5">
              {PILLARS.map(pillar => (
                <article
                  key={pillar.number}
                  className={`${pillar.span} rounded-xl border border-outline-variant bg-surface-container-lowest p-6 sm:p-7 flex flex-col justify-between gap-6`}
                >
                  <div className="space-y-3">
                    <span className="font-landing-mono text-xs font-semibold text-primary-container dark:text-primary tabular-nums block">
                      {pillar.number}.
                    </span>
                    <h3 className="font-landing-display text-lg sm:text-xl font-semibold tracking-tight text-on-background">
                      {pillar.title}
                    </h3>
                    <p className="text-sm sm:text-[15px] text-on-surface-variant leading-relaxed">
                      {pillar.description}
                    </p>
                  </div>

                  <p className="pt-4 border-t border-outline-variant/70 text-xs text-on-surface-variant">
                    {pillar.meta}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* 4. COMPARATIVA ULTRA-LIMPIA */}
        <section id="comparativa" className="border-t border-outline-variant py-16 sm:py-20">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 space-y-8">
            <div className="max-w-2xl space-y-2.5">
              <p className="text-xs font-medium text-primary-container dark:text-primary">Diseño frente al ruido</p>
              <h2
                className="font-landing-display text-2xl sm:text-3xl font-bold tracking-tight text-on-background"
                style={{ textWrap: 'balance' }}
              >
                Precisión silenciosa en lugar de menús sobrecargados.
              </h2>
            </div>

            <div className="border-y border-outline-variant divide-y divide-outline-variant">
              <div className="hidden sm:grid sm:grid-cols-12 gap-4 py-3 text-xs font-semibold text-on-surface-variant">
                <div className="sm:col-span-3">Criterio</div>
                <div className="sm:col-span-4">Apps tradicionales sobrecargadas</div>
                <div className="sm:col-span-5 text-primary-container dark:text-primary">VigorCore</div>
              </div>

              {COMPARISON_ROWS.map(row => (
                <div
                  key={row.criterion}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4 py-4 sm:py-5 items-baseline"
                >
                  <div className="sm:col-span-3 text-sm font-semibold text-on-background">
                    {row.criterion}
                  </div>
                  <div className="sm:col-span-4 text-sm text-on-surface-variant leading-relaxed">
                    <span className="sm:hidden text-xs font-medium text-on-surface-variant block mb-0.5">
                      Apps tradicionales:
                    </span>
                    {row.traditional}
                  </div>
                  <div className="sm:col-span-5 text-sm font-medium text-on-background leading-relaxed">
                    <span className="sm:hidden text-xs font-semibold text-primary-container dark:text-primary block mb-0.5">
                      VigorCore:
                    </span>
                    {row.vigorcore}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* CIERRE MINIMALISTA */}
        <section
          id="acceso"
          className="border-t border-outline-variant bg-surface-container-low/35 py-16 sm:py-20"
        >
          <div className="max-w-5xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="max-w-xl space-y-2">
              <h2
                className="font-landing-display text-2xl sm:text-3xl font-bold tracking-tight text-on-background"
                style={{ textWrap: 'balance' }}
              >
                Tu entrenamiento y nutrición, listos incluso sin conexión.
              </h2>
              <p className="text-sm text-on-surface-variant">
                Instalable como PWA con almacenamiento local aislado por cuenta y respaldo en CSV o JSON.
              </p>
            </div>

            <button
              type="button"
              onClick={handleStartFree}
              className="min-h-[46px] px-6 py-3 rounded-lg bg-primary hover:bg-primary-container text-on-primary text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
            >
              <span>Crear cuenta gratis</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </section>
      </main>

      <PublicFooter
        onNavigateSection={scrollToSection}
        onSignInAction={handleSignIn}
        onNavigateLegal={navigate}
        isAuthenticated={isAuthenticated}
      />
    </div>
  );
};
