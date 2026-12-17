import React, { useEffect, useMemo, useState } from 'react';
import { normalizeDecimalDraft, sanitizeNumber } from '../../utils/numberInput';

export type BarbellWeightOption = 20 | 15 | 10 | 0;

interface PlateCalculatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  exerciseName: string;
  initialWeightKg: number;
  defaultBarWeightKg?: BarbellWeightOption;
  onApplyWeight?: (weightKg: number) => void;
}

const AVAILABLE_PLATES_KG = [20, 15, 10, 5, 2.5, 1.25] as const;

const BARBELL_OPTIONS: Array<{ value: BarbellWeightOption; label: string; short: string }> = [
  { value: 20, label: '20 kg (Olímpica)', short: '20 kg' },
  { value: 15, label: '15 kg (Técnica)', short: '15 kg' },
  { value: 10, label: '10 kg (Corta/Z)', short: '10 kg' },
  { value: 0, label: '0 kg (Polea/Carga)', short: '0 kg' },
];

interface PlateBreakdownItem {
  weightKg: number;
  countPerSide: number;
}

interface WarmupSetSuggestion {
  label: string;
  pct: number;
  weightKg: number;
  reps: number;
}

function roundTo2_5Kg(val: number): number {
  if (!Number.isFinite(val) || val <= 0) return 0;
  return Math.round(val / 2.5) * 2.5;
}

function computeGreedyPlatesPerSide(
  targetWeightKg: number,
  barWeightKg: BarbellWeightOption
): {
  plates: PlateBreakdownItem[];
  flatPlatesPerSide: number[];
  achievedTotalKg: number;
  achievedPerSideKg: number;
  roundingDeltaKg: number;
  belowBarWeight: boolean;
} {
  if (targetWeightKg < barWeightKg && barWeightKg > 0) {
    return {
      plates: [],
      flatPlatesPerSide: [],
      achievedTotalKg: barWeightKg,
      achievedPerSideKg: 0,
      roundingDeltaKg: barWeightKg - targetWeightKg,
      belowBarWeight: true,
    };
  }

  const loadNeeded = Math.max(0, targetWeightKg - barWeightKg);
  // Work in integer hundredths of kg to prevent IEEE-754 rounding issues with 1.25 / 2.5
  let remainingHundredths = Math.round((loadNeeded / 2) * 100);
  const plates: PlateBreakdownItem[] = [];
  const flatPlatesPerSide: number[] = [];

  for (const plate of AVAILABLE_PLATES_KG) {
    const plateHundredths = Math.round(plate * 100);
    const count = Math.floor(remainingHundredths / plateHundredths);
    if (count > 0) {
      plates.push({ weightKg: plate, countPerSide: count });
      for (let i = 0; i < count; i += 1) {
        flatPlatesPerSide.push(plate);
      }
      remainingHundredths -= count * plateHundredths;
    }
  }

  const achievedPerSideHundredths = flatPlatesPerSide.reduce(
    (sum, p) => sum + Math.round(p * 100),
    0
  );
  const achievedPerSideKg = achievedPerSideHundredths / 100;
  const achievedTotalKg = Math.round((barWeightKg + achievedPerSideKg * 2) * 100) / 100;
  const roundingDeltaKg = Math.round((achievedTotalKg - targetWeightKg) * 100) / 100;

  return {
    plates,
    flatPlatesPerSide,
    achievedTotalKg,
    achievedPerSideKg,
    roundingDeltaKg,
    belowBarWeight: false,
  };
}

function buildWarmupSuggestions(
  workingWeightKg: number,
  barWeightKg: BarbellWeightOption
): WarmupSetSuggestion[] {
  if (!Number.isFinite(workingWeightKg) || workingWeightKg <= 0) {
    return [];
  }

  const specs = [
    { label: 'Aprox. 1', pct: 50, reps: 5 },
    { label: 'Aprox. 2', pct: 75, reps: 3 },
    { label: 'Aprox. 3', pct: 90, reps: 1 },
  ];

  const minFloor = barWeightKg > 0 ? barWeightKg : 2.5;
  const results: WarmupSetSuggestion[] = [];

  for (const spec of specs) {
    const raw = (workingWeightKg * spec.pct) / 100;
    const rounded = Math.max(minFloor, roundTo2_5Kg(raw));
    if (rounded >= workingWeightKg && workingWeightKg > minFloor) continue;
    if (results.length > 0 && results[results.length - 1].weightKg === rounded) {
      continue;
    }
    results.push({
      label: spec.label,
      pct: spec.pct,
      weightKg: rounded,
      reps: spec.reps,
    });
  }

  if (results.length < 2 && workingWeightKg > minFloor) {
    const halfRounded = Math.max(minFloor, roundTo2_5Kg(workingWeightKg * 0.6));
    const highRounded = Math.max(minFloor, roundTo2_5Kg(workingWeightKg * 0.85));
    const fallback: WarmupSetSuggestion[] = [];
    if (halfRounded < workingWeightKg) {
      fallback.push({ label: 'Aprox. 1', pct: 60, weightKg: halfRounded, reps: 5 });
    }
    if (highRounded < workingWeightKg && highRounded !== halfRounded) {
      fallback.push({ label: 'Aprox. 2', pct: 85, weightKg: highRounded, reps: 2 });
    }
    return fallback.length > 0 ? fallback : results;
  }

  return results;
}

function getPlateStyle(plateKg: number): { heightClass: string; widthClass: string; toneClass: string } {
  switch (plateKg) {
    case 20:
      return {
        heightClass: 'h-16',
        widthClass: 'w-3.5',
        toneClass: 'bg-primary text-on-primary border-primary',
      };
    case 15:
      return {
        heightClass: 'h-14',
        widthClass: 'w-3',
        toneClass: 'bg-amber-500/85 text-slate-950 border-amber-600/50',
      };
    case 10:
      return {
        heightClass: 'h-12',
        widthClass: 'w-2.5',
        toneClass: 'bg-emerald-600/85 text-white border-emerald-700/50',
      };
    case 5:
      return {
        heightClass: 'h-10',
        widthClass: 'w-2.5',
        toneClass: 'bg-surface-container-highest text-on-surface border-outline-variant',
      };
    case 2.5:
      return {
        heightClass: 'h-8',
        widthClass: 'w-2',
        toneClass: 'bg-surface-container-high text-on-surface border-outline-variant',
      };
    default:
      return {
        heightClass: 'h-6',
        widthClass: 'w-1.5',
        toneClass: 'bg-surface-container text-on-surface-variant border-outline-variant',
      };
  }
}

export const PlateCalculatorModal: React.FC<PlateCalculatorModalProps> = ({
  isOpen,
  onClose,
  exerciseName,
  initialWeightKg,
  defaultBarWeightKg = 20,
  onApplyWeight,
}) => {
  const [weightInput, setWeightInput] = useState<string>(
    String(sanitizeNumber(initialWeightKg, 60, { min: 0, max: 1000, roundTo: 2 }))
  );
  const [barWeightKg, setBarWeightKg] = useState<BarbellWeightOption>(defaultBarWeightKg);

  useEffect(() => {
    if (!isOpen) return;
    const cleanInit = sanitizeNumber(initialWeightKg, 60, { min: 0, max: 1000, roundTo: 2 });
    setWeightInput(String(cleanInit > 0 ? cleanInit : 60));
    setBarWeightKg(defaultBarWeightKg);
  }, [isOpen, initialWeightKg, defaultBarWeightKg]);

  const numericTargetKg = useMemo(
    () => sanitizeNumber(weightInput, 0, { min: 0, max: 1000, roundTo: 2 }),
    [weightInput]
  );

  const breakdown = useMemo(
    () => computeGreedyPlatesPerSide(numericTargetKg, barWeightKg),
    [numericTargetKg, barWeightKg]
  );

  const warmupSets = useMemo(
    () => buildWarmupSuggestions(breakdown.achievedTotalKg > 0 ? breakdown.achievedTotalKg : numericTargetKg, barWeightKg),
    [breakdown.achievedTotalKg, numericTargetKg, barWeightKg]
  );

  if (!isOpen) return null;

  const stepWeight = (delta: number) => {
    const next = Math.max(0, Math.min(1000, Math.round((numericTargetKg + delta) * 100) / 100));
    setWeightInput(String(next));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="plate-calc-title"
      className="fixed inset-0 z-50 bg-inverse-surface/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[max(0.75rem,var(--sat))] pb-[var(--sab)] animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[88dvh] rounded-t-2xl sm:rounded-2xl bg-surface-container-lowest border border-outline-variant shadow-2xl overflow-hidden flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-outline-variant/70 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-primary truncate">{exerciseName}</p>
            <h2 id="plate-calc-title" className="text-base font-semibold text-on-surface">
              Discos y Calentamiento
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar calculadora de discos"
            className="min-w-11 min-h-11 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container-low cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-xl">close</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex flex-col gap-5">
          {/* Target Weight + Barbell Selector */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="plate-target-kg" className="text-xs font-semibold text-on-surface">
                Peso objetivo total (kg)
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => stepWeight(-2.5)}
                  aria-label="Restar 2.5 kg"
                  className="min-w-11 min-h-11 rounded-xl border border-outline-variant bg-surface-container-low hover:bg-surface-container text-xs font-semibold text-on-surface tabular-nums cursor-pointer"
                >
                  -2.5
                </button>
                <input
                  id="plate-target-kg"
                  type="text"
                  inputMode="decimal"
                  value={weightInput}
                  onChange={e => setWeightInput(normalizeDecimalDraft(e.target.value, true))}
                  onBlur={() => setWeightInput(String(numericTargetKg))}
                  className="w-24 min-h-11 px-2 rounded-xl bg-surface-container-low border border-outline-variant text-center text-base font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
                <button
                  type="button"
                  onClick={() => stepWeight(2.5)}
                  aria-label="Sumar 2.5 kg"
                  className="min-w-11 min-h-11 rounded-xl border border-outline-variant bg-surface-container-low hover:bg-surface-container text-xs font-semibold text-on-surface tabular-nums cursor-pointer"
                >
                  +2.5
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-on-surface-variant">Barra / soporte</span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {BARBELL_OPTIONS.map(opt => {
                  const selected = barWeightKg === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setBarWeightKg(opt.value)}
                      className={`min-h-11 px-2.5 py-1.5 rounded-xl border text-left transition-colors cursor-pointer ${
                        selected
                          ? 'bg-primary text-on-primary border-primary'
                          : 'bg-surface-container-low text-on-surface border-outline-variant/80 hover:bg-surface-container'
                      }`}
                    >
                      <span className="text-xs font-semibold tabular-nums block">{opt.short}</span>
                      <span
                        className={`text-[10px] block truncate ${
                          selected ? 'text-on-primary/80' : 'text-on-surface-variant'
                        }`}
                      >
                        {opt.label.replace(`${opt.short} `, '').replace(/[()]/g, '')}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Barbell + Proportional Plates Graphic */}
          <div className="rounded-xl bg-surface-container-low border border-outline-variant/70 p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-on-surface">
                Carga por lado ({breakdown.achievedPerSideKg} kg/lado)
              </span>
              <span className="font-semibold text-primary tabular-nums">
                Total: {breakdown.achievedTotalKg} kg
              </span>
            </div>

            {/* Clean Symmetric Barbell Visualization */}
            <div
              aria-label="Esquema visual de barra y discos"
              className="w-full py-3 flex items-center justify-center overflow-x-auto no-scrollbar"
            >
              <div className="flex items-center">
                {/* Left sleeve tip */}
                <div className="w-3 h-2 rounded-l-full bg-outline-variant" />
                {/* Left plates (outer to inner) */}
                <div className="flex items-center gap-0.5 flex-row-reverse">
                  {breakdown.flatPlatesPerSide.map((p, idx) => {
                    const style = getPlateStyle(p);
                    return (
                      <div
                        key={`l-${idx}`}
                        title={`${p} kg`}
                        className={`${style.heightClass} ${style.widthClass} ${style.toneClass} rounded-[3px] border flex items-center justify-center shrink-0`}
                      />
                    );
                  })}
                </div>
                {/* Left collar */}
                {barWeightKg > 0 && (
                  <div className="w-1.5 h-6 bg-on-surface-variant/70 rounded-xs mx-0.5 shrink-0" />
                )}
                {/* Center bar */}
                <div className="w-20 sm:w-28 h-2 bg-on-surface-variant/45 rounded-xs flex items-center justify-center relative shrink-0">
                  <span className="text-[9px] font-mono font-semibold text-on-surface bg-surface-container-lowest/90 px-1.5 rounded border border-outline-variant/70 tabular-nums">
                    {barWeightKg} kg
                  </span>
                </div>
                {/* Right collar */}
                {barWeightKg > 0 && (
                  <div className="w-1.5 h-6 bg-on-surface-variant/70 rounded-xs mx-0.5 shrink-0" />
                )}
                {/* Right plates (inner to outer) */}
                <div className="flex items-center gap-0.5">
                  {breakdown.flatPlatesPerSide.map((p, idx) => {
                    const style = getPlateStyle(p);
                    return (
                      <div
                        key={`r-${idx}`}
                        title={`${p} kg`}
                        className={`${style.heightClass} ${style.widthClass} ${style.toneClass} rounded-[3px] border flex items-center justify-center shrink-0`}
                      />
                    );
                  })}
                </div>
                {/* Right sleeve tip */}
                <div className="w-3 h-2 rounded-r-full bg-outline-variant" />
              </div>
            </div>

            {/* Textual plate summary */}
            {breakdown.belowBarWeight ? (
              <p className="text-xs text-amber-600 dark:text-amber-400 text-center">
                El objetivo ({numericTargetKg} kg) es menor al peso de la barra ({barWeightKg} kg). Selecciona barra de 15 kg, 10 kg o 0 kg.
              </p>
            ) : breakdown.plates.length === 0 ? (
              <p className="text-xs text-on-surface-variant text-center">
                Sin discos adicionales ({barWeightKg} kg totales).
              </p>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-2 text-xs tabular-nums">
                {breakdown.plates.map(item => (
                  <span
                    key={item.weightKg}
                    className="px-2.5 py-1 rounded-lg bg-surface-container-lowest border border-outline-variant font-medium text-on-surface"
                  >
                    {item.countPerSide} × {item.weightKg} kg
                  </span>
                ))}
              </div>
            )}

            {!breakdown.belowBarWeight && breakdown.roundingDeltaKg !== 0 && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400 text-center tabular-nums">
                Peso exacto alcanzable con discos estándar: <strong>{breakdown.achievedTotalKg} kg</strong> ({breakdown.roundingDeltaKg > 0 ? '+' : ''}{breakdown.roundingDeltaKg} kg vs. {numericTargetKg} kg)
              </p>
            )}
          </div>

          {/* Warmup Progressive Sets */}
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-on-surface">
                Series de aproximación sugeridas
              </h3>
              <span className="text-[11px] text-on-surface-variant tabular-nums">
                Redondeo a 2.5 kg
              </span>
            </div>

            {warmupSets.length === 0 ? (
              <p className="text-xs text-on-surface-variant">
                Ingresa una carga de trabajo mayor para calcular series progresivas de calentamiento.
              </p>
            ) : (
              <div className="divide-y divide-outline-variant/60 rounded-xl border border-outline-variant/70 bg-surface-container-low/50 overflow-hidden tabular-nums">
                {warmupSets.map(w => {
                  const warmupPlates = computeGreedyPlatesPerSide(w.weightKg, barWeightKg);
                  const sideStr =
                    warmupPlates.plates.length > 0
                      ? warmupPlates.plates.map(p => `${p.countPerSide}×${p.weightKg}`).join(' + ')
                      : 'Solo barra';
                  return (
                    <div
                      key={w.label}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-semibold text-on-surface-variant w-10 shrink-0">
                          {w.pct}%
                        </span>
                        <span className="font-semibold text-on-surface">
                          {w.weightKg} kg × {w.reps} reps
                        </span>
                      </div>
                      <span className="text-[11px] text-on-surface-variant truncate">{sideStr}/lado</span>
                    </div>
                  );
                })}
              </div>
            )}

            <p className="text-[11px] text-on-surface-variant leading-relaxed">
              Las series de aproximación son solo para calentamiento y activación neuromuscular: no cuentan como series efectivas ni alteran el volumen semanal.
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3.5 border-t border-outline-variant/70 flex items-center justify-end gap-2">
          {onApplyWeight && !breakdown.belowBarWeight && breakdown.achievedTotalKg > 0 && (
            <button
              type="button"
              onClick={() => {
                onApplyWeight(breakdown.achievedTotalKg);
                onClose();
              }}
              className="min-h-11 px-4 rounded-xl border border-outline-variant bg-surface-container-low hover:bg-surface-container text-xs font-semibold text-on-surface tabular-nums cursor-pointer"
            >
              Usar {breakdown.achievedTotalKg} kg
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 px-5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold cursor-pointer"
          >
            Listo
          </button>
        </div>
      </div>
    </div>
  );
};
