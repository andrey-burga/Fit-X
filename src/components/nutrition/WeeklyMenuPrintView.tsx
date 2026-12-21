import React, { useEffect, useMemo, useState } from 'react';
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
  type ResolvedMealEntry,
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

const WEEKDAY_ABBR_ES: Record<number, string> = {
  0: 'Dom',
  1: 'Lun',
  2: 'Mar',
  3: 'Mié',
  4: 'Jue',
  5: 'Vie',
  6: 'Sáb',
};

const MOMENT_ORDER: MealMomentType[] = ['desayuno', 'almuerzo', 'merienda', 'cena', 'snack'];

const MOMENT_LABELS: Record<MealMomentType, string> = {
  desayuno: 'Desayuno',
  almuerzo: 'Almuerzo',
  merienda: 'Merienda',
  cena: 'Cena',
  snack: 'Snack',
};

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}`;
}

function formatGeneratedDate(now: Date): string {
  const day = String(now.getDate()).padStart(2, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const year = now.getFullYear();
  return `${day}/${month}/${year}`;
}

function formatPortion(entry: MealLogItem): string {
  const trimmed = entry.portion?.trim();
  if (typeof entry.grams === 'number' && Number.isFinite(entry.grams) && entry.grams > 0) {
    return `${Math.round(entry.grams)} g`;
  }
  if (trimmed) {
    return trimmed
      .replace(/\bporci[oó]n(?:es)?\b/i, 'porc.')
      .replace(/\bunidad(?:es)?\b/i, 'unid');
  }
  return '';
}

const PREP_WORD_RE = /\b(crudo|cruda|cocido|cocida|hervido|hervida|horneado|horneada|asado|asada|plancha)\b/i;

/**
 * Cleans redundant slash-parenthetical preparation tags while strictly preserving
 * the original Spanish wording and grammatical gender (e.g. `cocida`, `cruda`).
 * Never appends a duplicate state word if one is already present.
 */
function formatKitchenFoodName(entry: MealLogItem): { name: string; prep: string | null } {
  let clean = (entry.title || '').trim();

  // Convert compound slash parentheticals cleanly without leaving broken "(/ hervido)"
  // e.g. "Arroz blanco (cocido / hervido)" -> "Arroz blanco cocido"
  clean = clean
    .replace(/\(\s*(cocido|cocida|crudo|cruda)\s*\/[^)]*\)/gi, ' $1')
    .replace(/\(\s*[^/)]*\/\s*(cocido|cocida|crudo|cruda)\s*\)/gi, ' $1')
    .replace(/\(\s*(cocido|cocida|crudo|cruda)\s*\)/gi, ' $1')
    .replace(/\(\s*\/?\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .trim();

  // If the cleaned name already mentions a preparation state, preserve it as-is
  // and optionally style only a standalone trailing crudo/a or cocido/a word.
  if (PREP_WORD_RE.test(clean)) {
    const trailingState = clean.match(/\s+(crudo|cruda|cocido|cocida)$/i);
    if (trailingState && typeof trailingState.index === 'number') {
      return {
        name: clean.slice(0, trailingState.index).trim(),
        prep: trailingState[1].toLowerCase(),
      };
    }
    return { name: clean, prep: null };
  }

  // Only fall back to description when the title has NO preparation state word
  if (entry.description) {
    const descMatch = entry.description.match(/\b(crudo|cruda|cocido|cocida)\b/i);
    if (descMatch) {
      return { name: clean || entry.title, prep: descMatch[1].toLowerCase() };
    }
  }

  return { name: clean || entry.title, prep: null };
}

function formatProfileMacroDelta(carbsDeltaG: number, fatsDeltaG: number): string | null {
  const parts: string[] = [];
  if (carbsDeltaG !== 0) {
    parts.push(`${carbsDeltaG > 0 ? '+' : ''}${carbsDeltaG}g Carbos`);
  }
  if (fatsDeltaG !== 0) {
    parts.push(`${fatsDeltaG > 0 ? '+' : ''}${fatsDeltaG}g Grasas`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

function getProfileBadgeClass(profile: MealDayProfile): string {
  if (profile === 'Fondo') {
    return 'bg-[#111827] text-white border-[#111827]';
  }
  if (profile === 'Fuerza') {
    return 'bg-[#f4f4f5] text-[#18181b] border-[#a1a1aa]';
  }
  return 'bg-white text-[#52525b] border-[#d4d4d8]';
}

interface GroupedMomentBlock {
  moment: MealMomentType;
  label: string;
  items: ResolvedMealEntry<MealLogItem>[];
}

function groupEntriesByMoment(entries: ResolvedMealEntry<MealLogItem>[]): GroupedMomentBlock[] {
  const buckets = new Map<MealMomentType, ResolvedMealEntry<MealLogItem>[]>();
  for (const item of entries) {
    const moment = item.entry.moment;
    let list = buckets.get(moment);
    if (!list) {
      list = [];
      buckets.set(moment, list);
    }
    list.push(item);
  }

  return MOMENT_ORDER.filter(moment => (buckets.get(moment)?.length ?? 0) > 0).map(moment => ({
    moment,
    label: MOMENT_LABELS[moment],
    items: buckets.get(moment)!,
  }));
}

interface WeeklyMenuPrintSheetProps {
  resolvedWeek: ResolvedDayMealPlan<MealLogItem>[];
  weekLabel: string;
  biometrics: WeeklyMenuPrintTargetsBase;
  notes?: string;
  showTotals: boolean;
}

const WeeklyMenuPrintSheet: React.FC<WeeklyMenuPrintSheetProps> = ({
  resolvedWeek,
  weekLabel,
  biometrics,
  notes,
  showTotals,
}) => {
  const { daysWithData, avgTargetKcal, avgTargetP, avgTargetC, avgTargetF, profileSummary } =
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
        return {
          day,
          target,
          groups: groupEntriesByMoment(day.entries),
        };
      });

      const divisor = Math.max(1, items.length);
      const summaryParts = (['Base', 'Fuerza', 'Fondo'] as MealDayProfile[])
        .filter(p => counts[p] > 0)
        .map(p => `${counts[p]} ${p}`);

      return {
        daysWithData: items,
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

  const strengthDeltaText = formatProfileMacroDelta(
    adjustments.strength.carbsDeltaG,
    adjustments.strength.fatsDeltaG
  );
  const longRunDeltaText = formatProfileMacroDelta(
    adjustments.longRun.carbsDeltaG,
    adjustments.longRun.fatsDeltaG
  );

  const generatedDate = useMemo(() => formatGeneratedDate(new Date()), []);
  const columnWidth = `${100 / Math.max(1, daysWithData.length)}%`;

  return (
    <div
      className="weekly-menu-print-sheet bg-white text-[#18181b] w-full flex flex-col p-4 print:p-0 box-border"
      style={{ fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }}
    >
      {/* Minimalist Kitchen Header */}
      <header className="flex items-baseline justify-between gap-4 pb-2 border-b border-[#18181b]">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <h1 className="text-[15px] font-semibold tracking-tight text-[#09090b] whitespace-nowrap">
            Menú Semanal
          </h1>
          <span className="text-[10px] text-[#52525b] tabular-nums truncate">
            {weekLabel}
            {profileSummary ? ` · ${profileSummary}` : ''}
          </span>
        </div>

        <div className="text-right tabular-nums shrink-0 flex items-baseline gap-2.5">
          {showTotals ? (
            <span className="text-[9px] text-[#52525b]">
              Meta prom.{' '}
              <strong className="font-semibold text-[#18181b]">
                {avgTargetKcal.toLocaleString('es-ES')} kcal
              </strong>
              {' · '}P {avgTargetP} · C {avgTargetC} · G {avgTargetF}
            </span>
          ) : null}
          <span className="text-[9px] font-semibold tracking-widest uppercase text-[#71717a]">
            VigorCore
          </span>
        </div>
      </header>

      {notes?.trim() ? (
        <p className="text-[9px] text-[#3f3f46] py-1.5 border-b border-[#e4e4e7] leading-snug">
          <span className="font-semibold text-[#18181b]">Notas:</span> {notes.trim()}
        </p>
      ) : null}

      {/* Fixed 7-Column HTML Table — guaranteed top-baseline alignment in Chrome/Edge PDF */}
      <table className="weekly-print-table w-full border-collapse table-fixed">
        <thead>
          <tr>
            {daysWithData.map(({ day }, idx) => {
              const dayAbbr = WEEKDAY_ABBR_ES[day.dayOfWeek] ?? day.date;
              const isLast = idx === daysWithData.length - 1;
              return (
                <th
                  key={`head-${day.date}`}
                  style={{ width: columnWidth, verticalAlign: 'middle' }}
                  className={`text-left font-normal px-2 first:pl-1 last:pr-1 py-2 border-b border-[#18181b] ${
                    isLast ? '' : 'border-r border-r-[#e4e4e7]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[9.5px] font-semibold text-[#09090b] tracking-tight tabular-nums leading-none whitespace-nowrap">
                      {dayAbbr}{' '}
                      <span className="font-normal text-[#52525b]">
                        {formatShortDate(day.date)}
                      </span>
                    </span>
                    <span
                      className={`shrink-0 px-1.5 py-[1px] rounded border text-[6.5px] font-semibold uppercase tracking-wider leading-tight ${getProfileBadgeClass(
                        day.dayProfile
                      )}`}
                    >
                      {day.dayProfile}
                    </span>
                  </div>
                </th>
              );
            })}
          </tr>
        </thead>

        <tbody>
          <tr>
            {daysWithData.map(({ day, groups }, idx) => {
              const isLast = idx === daysWithData.length - 1;
              return (
                <td
                  key={`body-${day.date}`}
                  style={{ width: columnWidth, verticalAlign: 'top' }}
                  className={`print-day-cell px-2 first:pl-1 last:pr-1 pt-2 pb-2 border-b border-[#d4d4d8] ${
                    isLast ? '' : 'border-r border-r-[#e4e4e7]'
                  }`}
                >
                  {groups.length === 0 ? (
                    <p className="text-[8.5px] text-[#a1a1aa] italic py-4 text-center">
                      Sin comidas
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {groups.map(group => (
                        <div key={group.moment} className="print-meal-block break-inside-avoid">
                          <div className="text-[7px] font-semibold uppercase tracking-[0.08em] text-[#71717a] pb-0.5 mb-0.5 border-b border-[#e4e4e7] leading-tight">
                            {group.label}
                          </div>
                          <ul className="space-y-[3px] pt-0.5">
                            {group.items.map(item => {
                              const { name, prep } = formatKitchenFoodName(item.entry);
                              const portionLabel = formatPortion(item.entry);
                              return (
                                <li
                                  key={`${day.date}-${item.entry.id}`}
                                  className="print-meal-item flex items-baseline justify-between gap-1 text-[8.5px] leading-[1.24] break-inside-avoid"
                                >
                                  <span className="text-[#18181b] min-w-0 break-words">
                                    {name}
                                    {prep ? (
                                      <span className="ml-1 text-[7.5px] text-[#71717a] italic">
                                        {prep}
                                      </span>
                                    ) : null}
                                  </span>
                                  {portionLabel ? (
                                    <span className="shrink-0 text-[8px] font-semibold text-[#18181b] tabular-nums whitespace-nowrap">
                                      {portionLabel}
                                    </span>
                                  ) : null}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ))}
                    </div>
                  )}
                </td>
              );
            })}
          </tr>
        </tbody>

        {showTotals ? (
          <tfoot>
            <tr>
              {daysWithData.map(({ day }, idx) => {
                const planned = day.totals.planned;
                const isLast = idx === daysWithData.length - 1;
                return (
                  <td
                    key={`foot-${day.date}`}
                    style={{ width: columnWidth, verticalAlign: 'top' }}
                    className={`px-2 first:pl-1 last:pr-1 py-1.5 border-b border-[#d4d4d8] bg-[#fafafa] tabular-nums text-[7.5px] text-[#52525b] leading-tight ${
                      isLast ? '' : 'border-r border-r-[#e4e4e7]'
                    }`}
                  >
                    <span className="font-semibold text-[#09090b]">
                      {planned.calories.toLocaleString('es-ES')} kcal
                    </span>
                    {' · '}P {Math.round(planned.protein)} · C {Math.round(planned.carbs)} · G{' '}
                    {Math.round(planned.fats)}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        ) : null}
      </table>

      {/* Whisper-Quiet Legend Footer */}
      <footer className="mt-1.5 pt-1 flex items-center justify-between gap-4 text-[7.5px] text-[#71717a] tabular-nums">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <span className="inline-flex items-center gap-1">
            <span className="px-1 rounded border border-[#d4d4d8] bg-white text-[#52525b] font-semibold text-[6.5px] uppercase">
              Base
            </span>
            {showTotals ? <span>Estándar</span> : null}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="px-1 rounded border border-[#a1a1aa] bg-[#f4f4f5] text-[#18181b] font-semibold text-[6.5px] uppercase">
              Fuerza
            </span>
            {showTotals && strengthDeltaText ? <span>{strengthDeltaText}</span> : null}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="px-1 rounded border border-[#111827] bg-[#111827] text-white font-semibold text-[6.5px] uppercase">
              Fondo
            </span>
            {showTotals && longRunDeltaText ? <span>{longRunDeltaText}</span> : null}
          </span>
        </div>
        <span className="shrink-0">{generatedDate}</span>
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
  const [showTotals, setShowTotals] = useState(false);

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
          <div id="weekly-menu-print-root" className="hidden print:block bg-white text-[#18181b]">
            <WeeklyMenuPrintSheet
              resolvedWeek={resolvedWeek}
              weekLabel={weekLabel}
              biometrics={biometrics}
              notes={notes}
              showTotals={showTotals}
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
          className="bg-surface-container-lowest border border-outline-variant rounded-2xl w-full max-w-[1220px] mx-auto max-h-full flex flex-col overflow-hidden"
          onClick={e => e.stopPropagation()}
        >
          {/* Preview Modal Header */}
          <div className="px-4 sm:px-5 py-3 border-b border-outline-variant flex flex-col gap-2.5 bg-surface-container-lowest">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-semibold text-on-surface leading-tight">
                  Hoja de cocina — Vista previa PDF
                </h2>
                <p className="text-xs text-on-surface-variant mt-0.5 tabular-nums">
                  {weekLabel} · 1 página horizontal (Carta / A4)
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

            {/* Minimal Controls Row + Clean Print Hint */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-outline-variant/60 text-xs">
              <label className="inline-flex items-center gap-2 text-on-surface cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showTotals}
                  onChange={e => setShowTotals(e.target.checked)}
                  className="h-3.5 w-3.5 accent-primary rounded cursor-pointer"
                />
                <span>Mostrar totales de calorías y macros en el PDF</span>
              </label>

              <p className="text-[11px] text-on-surface-variant flex items-center gap-1">
                <span className="material-symbols-outlined text-sm">info</span>
                <span>
                  En el cuadro de impresión, desactiva{' '}
                  <strong className="font-medium text-on-surface">
                    «Encabezados y pies de página»
                  </strong>{' '}
                  para ocultar la URL y fecha del navegador.
                </span>
              </p>
            </div>
          </div>

          {/* Paper Preview Area */}
          <div className="flex-1 overflow-auto bg-[#e4e4e7] dark:bg-[#18181b] p-3 sm:p-6">
            <div className="mx-auto bg-white text-[#18181b] border border-[#d4d4d8] rounded-sm min-w-[940px] max-w-[1120px] p-4 shadow-sm">
              <WeeklyMenuPrintSheet
                resolvedWeek={resolvedWeek}
                weekLabel={weekLabel}
                biometrics={biometrics}
                notes={notes}
                showTotals={showTotals}
              />
            </div>
          </div>
        </div>
      </div>

      {printPortal}
    </>
  );
};
