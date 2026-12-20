import React, { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import type { MealLogItem } from '../../types';
import {
  computeAdjustedMacroTargets,
  normalizeDayTypeMacroAdjustments,
  type DayTypeMacroAdjustments,
  type MealDayProfile,
  type MealMomentType,
} from '../../types/nutrition';
import {
  dayProfileToNutritionDayType,
  type ResolvedDayMealPlan,
} from '../../utils/mealPlanResolver';

export interface WeeklyMenuPrintTargetsBase {
  targetCalories: number;
  targetProteinG: number;
  targetFatG: number;
  targetCarbsG: number;
  dayTypeMacroAdjustments?: Partial<DayTypeMacroAdjustments>;
}

export interface WeeklyMenuPrintViewProps {
  isOpen: boolean;
  onClose: () => void;
  resolvedWeek: ResolvedDayMealPlan<MealLogItem>[];
  weekLabel: string;
  biometrics: WeeklyMenuPrintTargetsBase;
  notes?: string;
}

const WEEKDAY_SHORT_ES: Record<number, string> = {
  0: 'Domingo',
  1: 'Lunes',
  2: 'Martes',
  3: 'Miércoles',
  4: 'Jueves',
  5: 'Viernes',
  6: 'Sábado',
};

const MOMENT_SHORT_LABELS: Record<MealMomentType, string> = {
  desayuno: 'DES',
  almuerzo: 'ALM',
  merienda: 'MER',
  cena: 'CEN',
  snack: 'SNK',
};

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}`;
}

function formatGeneratedAt(now: Date): string {
  const day = String(now.getDate()).padStart(2, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const year = now.getFullYear();
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  return `${day}/${month}/${year} · ${hours}:${minutes}`;
}

function formatPortion(entry: MealLogItem): string | null {
  if (typeof entry.grams === 'number' && Number.isFinite(entry.grams) && entry.grams > 0) {
    return `${Math.round(entry.grams)} g`;
  }
  const trimmed = entry.portion?.trim();
  return trimmed ? trimmed : null;
}

function formatDelta(value: number, unit: string): string {
  if (value === 0) return `0${unit}`;
  return `${value > 0 ? '+' : ''}${value}${unit}`;
}

function getProfileBadgeClass(profile: MealDayProfile): string {
  if (profile === 'Fondo') {
    return 'bg-[#111827] text-white border-[#111827]';
  }
  if (profile === 'Fuerza') {
    return 'bg-[#f3f4f6] text-[#111827] border-[#9ca3af]';
  }
  return 'bg-white text-[#374151] border-[#d1d5db]';
}

interface WeeklyMenuPrintSheetProps {
  resolvedWeek: ResolvedDayMealPlan<MealLogItem>[];
  weekLabel: string;
  biometrics: WeeklyMenuPrintTargetsBase;
  notes?: string;
}

const WeeklyMenuPrintSheet: React.FC<WeeklyMenuPrintSheetProps> = ({
  resolvedWeek,
  weekLabel,
  biometrics,
  notes,
}) => {
  const { daysWithTargets, avgTargetKcal, avgTargetP, avgTargetC, avgTargetF, profileSummary } =
    useMemo(() => {
      const counts: Record<MealDayProfile, number> = { Base: 0, Fuerza: 0, Fondo: 0 };
      let sumKcal = 0;
      let sumP = 0;
      let sumC = 0;
      let sumF = 0;

      const items = resolvedWeek.map(day => {
        counts[day.dayProfile] += 1;
        const target = computeAdjustedMacroTargets(
          biometrics,
          dayProfileToNutritionDayType(day.dayProfile)
        );
        sumKcal += target.calories;
        sumP += target.protein;
        sumC += target.carbs;
        sumF += target.fats;
        return { day, target };
      });

      const divisor = Math.max(1, items.length);
      const summaryParts = (['Base', 'Fuerza', 'Fondo'] as MealDayProfile[])
        .filter(p => counts[p] > 0)
        .map(p => `${counts[p]} ${p}`);

      return {
        daysWithTargets: items,
        avgTargetKcal: Math.round(sumKcal / divisor),
        avgTargetP: Math.round(sumP / divisor),
        avgTargetC: Math.round(sumC / divisor),
        avgTargetF: Math.round(sumF / divisor),
        profileSummary: summaryParts.join(' · '),
      };
    }, [resolvedWeek, biometrics]);

  const adjustments = useMemo(
    () => normalizeDayTypeMacroAdjustments(biometrics.dayTypeMacroAdjustments),
    [biometrics.dayTypeMacroAdjustments]
  );

  const generatedAt = useMemo(() => formatGeneratedAt(new Date()), []);

  return (
    <div
      className="weekly-menu-print-sheet bg-white text-[#111827] w-full flex flex-col justify-between p-4 print:p-0 box-border"
      style={{ fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }}
    >
      {/* Compact Header */}
      <header className="flex items-end justify-between gap-4 pb-2.5 border-b border-[#111827]">
        <div>
          <h1 className="text-[16px] font-semibold tracking-tight leading-tight text-[#111827]">
            VigorCore — Menú Semanal
          </h1>
          <p className="text-[10.5px] text-[#4b5563] mt-0.5 tabular-nums">
            {weekLabel}
            {profileSummary ? ` · ${profileSummary}` : ''}
          </p>
        </div>

        <div className="text-right tabular-nums shrink-0">
          <p className="text-[11px] font-semibold text-[#111827] leading-tight">
            Meta promedio: {avgTargetKcal.toLocaleString('es-ES')} kcal/día
          </p>
          <p className="text-[9.5px] text-[#4b5563] mt-0.5">
            P {avgTargetP} g · C {avgTargetC} g · G {avgTargetF} g
          </p>
        </div>
      </header>

      {notes?.trim() ? (
        <p className="text-[9.5px] text-[#374151] py-1.5 border-b border-[#e5e7eb] leading-snug">
          <span className="font-semibold text-[#111827]">Notas:</span> {notes.trim()}
        </p>
      ) : null}

      {/* 7-Column Monday–Sunday Grid */}
      <div className="grid grid-cols-7 border border-[#d1d5db] divide-x divide-[#d1d5db] mt-2.5 flex-1">
        {daysWithTargets.map(({ day, target }) => {
          const planned = day.totals.planned;
          const consumed = day.totals.consumed;
          const hasConsumedDiff =
            day.entries.length > 0 &&
            consumed.calories > 0 &&
            consumed.calories !== planned.calories;
          const weekdayName = WEEKDAY_SHORT_ES[day.dayOfWeek] ?? day.date;

          return (
            <section
              key={day.date}
              className="print-day-column flex flex-col min-w-0 bg-white break-inside-avoid"
            >
              {/* Day Header */}
              <div className="px-2 py-1.5 border-b border-[#d1d5db] bg-[#f9fafb]">
                <div className="flex items-center justify-between gap-1">
                  <div className="min-w-0">
                    <h2 className="text-[10px] font-semibold text-[#111827] leading-tight truncate">
                      {weekdayName}
                    </h2>
                    <span className="block text-[8.5px] text-[#6b7280] tabular-nums leading-tight mt-0.5">
                      {formatShortDate(day.date)}
                    </span>
                  </div>
                  <span
                    className={`shrink-0 px-1.5 py-[1px] rounded border text-[7.5px] font-semibold uppercase tracking-wide leading-tight ${getProfileBadgeClass(
                      day.dayProfile
                    )}`}
                  >
                    {day.dayProfile}
                  </span>
                </div>

                {/* Daily Target */}
                <div className="mt-1 pt-1 border-t border-[#e5e7eb] tabular-nums">
                  <p className="text-[9px] font-semibold text-[#111827] leading-tight">
                    Meta {target.calories.toLocaleString('es-ES')} kcal
                  </p>
                  <p className="text-[7.5px] text-[#4b5563] leading-tight mt-0.5">
                    P {target.protein} · C {target.carbs} · G {target.fats}
                  </p>
                </div>
              </div>

              {/* Meals List */}
              <div className="flex-1 px-2 py-1.5 divide-y divide-[#e5e7eb]">
                {day.entries.length === 0 ? (
                  <p className="text-[8.5px] text-[#9ca3af] italic py-2 text-center">
                    Sin comidas
                  </p>
                ) : (
                  day.entries.map(item => {
                    const portionLabel = formatPortion(item.entry);
                    const isPlanned = item.effectiveStatus === 'planned';
                    return (
                      <article
                        key={`${day.date}-${item.entry.id}`}
                        className="print-meal-item py-1.5 first:pt-0.5 last:pb-0.5 break-inside-avoid"
                      >
                        <div className="flex items-center justify-between gap-1 mb-0.5">
                          <span className="text-[7px] font-semibold tracking-wider text-[#6b7280]">
                            {MOMENT_SHORT_LABELS[item.entry.moment] ?? 'COM'}
                          </span>
                          <span className="text-[8px] font-semibold text-[#111827] tabular-nums shrink-0">
                            {Math.round(item.entry.calories)} kcal
                          </span>
                        </div>
                        <p className="text-[8.5px] font-medium text-[#111827] leading-snug break-words">
                          {item.entry.title}
                        </p>
                        {(portionLabel || isPlanned) && (
                          <div className="flex items-center justify-between gap-1 mt-0.5 text-[7.5px] text-[#6b7280] tabular-nums">
                            <span className="truncate">{portionLabel ?? ''}</span>
                            {isPlanned ? (
                              <span className="shrink-0 uppercase tracking-wide text-[6.5px] text-[#4b5563]">
                                Plan
                              </span>
                            ) : null}
                          </div>
                        )}
                      </article>
                    );
                  })
                )}
              </div>

              {/* Day Planned Total Footer */}
              <div className="mt-auto px-2 py-1.5 border-t border-[#d1d5db] bg-[#f9fafb] tabular-nums break-inside-avoid">
                <div className="flex items-baseline justify-between gap-1">
                  <span className="text-[7.5px] uppercase tracking-wider font-semibold text-[#4b5563]">
                    Total
                  </span>
                  <span className="text-[9.5px] font-bold text-[#111827]">
                    {planned.calories.toLocaleString('es-ES')} kcal
                  </span>
                </div>
                <p className="text-[7.5px] text-[#4b5563] mt-0.5 leading-tight">
                  P {Math.round(planned.protein)} · C {Math.round(planned.carbs)} · G{' '}
                  {Math.round(planned.fats)}
                </p>
                {hasConsumedDiff ? (
                  <p className="text-[7px] text-[#6b7280] mt-0.5 leading-tight">
                    Comido: {consumed.calories.toLocaleString('es-ES')} kcal
                  </p>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>

      {/* Compact Footer Legend */}
      <footer className="mt-2 pt-1.5 border-t border-[#e5e7eb] flex items-center justify-between gap-4 text-[8px] text-[#4b5563] tabular-nums">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1">
            <span className="px-1 rounded border border-[#d1d5db] bg-white text-[#374151] font-semibold text-[7px] uppercase">
              Base
            </span>
            <span>Protocolo estándar</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="px-1 rounded border border-[#9ca3af] bg-[#f3f4f6] text-[#111827] font-semibold text-[7px] uppercase">
              Fuerza
            </span>
            <span>
              C {formatDelta(adjustments.strength.carbsDeltaG, 'g')} / G{' '}
              {formatDelta(adjustments.strength.fatsDeltaG, 'g')}
            </span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="px-1 rounded border border-[#111827] bg-[#111827] text-white font-semibold text-[7px] uppercase">
              Fondo
            </span>
            <span>
              C {formatDelta(adjustments.longRun.carbsDeltaG, 'g')} / G{' '}
              {formatDelta(adjustments.longRun.fatsDeltaG, 'g')}
            </span>
          </span>
          <span className="text-[#6b7280]">· PLAN = comida planificada pendiente de registrar</span>
        </div>
        <span className="shrink-0 text-[#6b7280]">Generado: {generatedAt}</span>
      </footer>
    </div>
  );
};

export const WeeklyMenuPrintView: React.FC<WeeklyMenuPrintViewProps> = ({
  isOpen,
  onClose,
  resolvedWeek,
  weekLabel,
  biometrics,
  notes,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const handlePrint = () => {
    window.print();
  };

  if (!isOpen) return null;

  const printPortal =
    typeof document !== 'undefined'
      ? createPortal(
          <div id="weekly-menu-print-root" className="hidden print:block bg-white text-[#111827]">
            <WeeklyMenuPrintSheet
              resolvedWeek={resolvedWeek}
              weekLabel={weekLabel}
              biometrics={biometrics}
              notes={notes}
            />
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Vista previa de impresión del menú semanal"
        className="no-print fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex flex-col p-3 sm:p-6"
        onClick={onClose}
      >
        <div
          className="bg-surface-container-lowest border border-outline-variant rounded-2xl w-full max-w-[1200px] mx-auto max-h-full flex flex-col overflow-hidden"
          onClick={e => e.stopPropagation()}
        >
          {/* Preview Modal Header */}
          <div className="px-4 sm:px-5 py-3 border-b border-outline-variant flex flex-wrap items-center justify-between gap-2.5 bg-surface-container-lowest">
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-on-surface leading-tight">
                Vista previa de impresión / PDF
              </h2>
              <p className="text-xs text-on-surface-variant mt-0.5 tabular-nums">
                {weekLabel} · Formato horizontal (1 página A4 / Carta)
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-9 px-3.5 py-1.5 rounded-xl border border-outline-variant bg-surface-container-low hover:bg-surface-container text-xs font-medium text-on-surface cursor-pointer"
              >
                Cerrar
              </button>
              <button
                type="button"
                onClick={handlePrint}
                className="min-h-9 px-4 py-1.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span className="material-symbols-outlined text-base">print</span>
                <span>Imprimir / Guardar PDF</span>
              </button>
            </div>
          </div>

          {/* Paper Preview Area */}
          <div className="flex-1 overflow-auto bg-[#e5e7eb] dark:bg-[#18181b] p-3 sm:p-6">
            <div className="mx-auto bg-white text-[#111827] border border-[#d1d5db] rounded-sm min-w-[920px] max-w-[1100px] p-3">
              <WeeklyMenuPrintSheet
                resolvedWeek={resolvedWeek}
                weekLabel={weekLabel}
                biometrics={biometrics}
                notes={notes}
              />
            </div>
          </div>
        </div>
      </div>

      {printPortal}
    </>
  );
};
