/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore v1.8 (Bloque 1) — Pure Weekly Meal Plan & Recurrence Resolver
 *
 * Zero side effects, zero mutations, 100% backwards-compatible with legacy records
 * lacking `recurrence`, `status`, or `dayProfile`.
 * All calendar arithmetic uses UTC date parts to avoid timezone shift bugs.
 */

import type {
  MealDayProfile,
  MealEntryStatus,
  MealMomentType,
  MealRecurrence,
  NutritionDayType,
} from '../types/nutrition';
import { getLocalDateString } from '../services/dateUtils';

export interface MacroSubtotals {
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
}

/**
 * Minimal structural shape accepted by the pure resolver so it works seamlessly
 * with `MealLogItem`, `PlannedMealSlot` projections, or recurring rule records.
 */
export interface ResolvableMealEntry {
  id: string;
  moment: MealMomentType;
  title: string;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  date?: string; // YYYY-MM-DD
  dateTime?: string; // ISO or YYYY-MM-DDTHH:mm
  recurrence?: MealRecurrence;
  status?: MealEntryStatus;
  sourceRuleId?: string;
}

export interface ResolvedMealEntry<T extends ResolvableMealEntry = ResolvableMealEntry> {
  entry: T;
  effectiveDate: string;
  effectiveRecurrence: MealRecurrence;
  effectiveStatus: MealEntryStatus;
  isRecurringInstance: boolean;
  overridesRuleId?: string;
}

export interface ResolvedDayMealPlan<T extends ResolvableMealEntry = ResolvableMealEntry> {
  date: string; // YYYY-MM-DD
  dayOfWeek: number; // 0 (Dom) .. 6 (Sáb)
  dayProfile: MealDayProfile;
  entries: ResolvedMealEntry<T>[];
  totals: {
    planned: MacroSubtotals;
    consumed: MacroSubtotals;
  };
}

export interface ResolveWeekInput<T extends ResolvableMealEntry = ResolvableMealEntry> {
  weekStart: string; // YYYY-MM-DD (Lunes)
  dayProfiles?: Partial<Record<string, MealDayProfile>> | MealDayProfile;
  pointEntries: readonly T[];
  recurringRules: readonly T[];
}

export interface ResolveDayInput<T extends ResolvableMealEntry = ResolvableMealEntry> {
  date: string; // YYYY-MM-DD
  dayProfile?: MealDayProfile;
  pointEntries: readonly T[];
  recurringRules: readonly T[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const MOMENT_SORT_ORDER: Record<MealMomentType, number> = {
  desayuno: 0,
  almuerzo: 1,
  merienda: 2,
  cena: 3,
  snack: 4,
};

function parseIsoDateUtc(dateIso: string): Date {
  if (!ISO_DATE_RE.test(dateIso)) {
    throw new Error(`Invalid ISO date '${dateIso}'. Expected YYYY-MM-DD.`);
  }
  const [y, m, d] = dateIso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatUtcDateIso(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToIsoDate(dateIso: string, deltaDays: number): string {
  const dt = parseIsoDateUtc(dateIso);
  dt.setUTCDate(dt.getUTCDate() + Math.trunc(deltaDays));
  return formatUtcDateIso(dt);
}

/** 0 = domingo ... 6 = sábado */
export function getWeekdayForIsoDate(dateIso: string): number {
  return parseIsoDateUtc(dateIso).getUTCDay();
}

export function buildWeekDates(weekStart: string): string[] {
  const dates: string[] = [];
  for (let i = 0; i < 7; i++) {
    dates.push(addDaysToIsoDate(weekStart, i));
  }
  return dates;
}

export function dayProfileToNutritionDayType(profile: MealDayProfile): NutritionDayType {
  switch (profile) {
    case 'Fuerza':
      return 'strength';
    case 'Fondo':
      return 'long_run';
    case 'Base':
    default:
      return 'base';
  }
}

export function nutritionDayTypeToDayProfile(dayType?: string | null): MealDayProfile {
  if (dayType === 'strength' || dayType === 'Fuerza') return 'Fuerza';
  if (dayType === 'long_run' || dayType === 'Fondo') return 'Fondo';
  return 'Base';
}

export function extractEntryDate(entry: Pick<ResolvableMealEntry, 'date' | 'dateTime' | 'recurrence'>): string | null {
  if (entry.recurrence?.type === 'once' && ISO_DATE_RE.test(entry.recurrence.date)) {
    return entry.recurrence.date;
  }
  if (entry.date && ISO_DATE_RE.test(entry.date)) {
    return entry.date;
  }
  if (entry.dateTime) {
    const localDate = getLocalDateString(entry.dateTime);
    if (ISO_DATE_RE.test(localDate)) return localDate;
  }
  return null;
}

/** Backwards-compatible default: missing `recurrence` resolves to `{ type: 'once', date }`. */
export function getEffectiveRecurrence(
  entry: Pick<ResolvableMealEntry, 'date' | 'dateTime' | 'recurrence'>,
  fallbackDate?: string
): MealRecurrence {
  if (entry.recurrence) return entry.recurrence;
  const resolvedDate = extractEntryDate(entry) ?? fallbackDate ?? '';
  return { type: 'once', date: resolvedDate };
}

/** Backwards-compatible default: missing `status` resolves to `'consumed'` so history stays intact. */
export function getEffectiveStatus(entry: Pick<ResolvableMealEntry, 'status'>): MealEntryStatus {
  return entry.status === 'planned' ? 'planned' : 'consumed';
}

export function doesRecurrenceMatchDay(
  recurrence: MealRecurrence,
  targetDate: string,
  dayProfile: MealDayProfile
): boolean {
  if (recurrence.type === 'once') {
    return recurrence.date === targetDate;
  }
  if (recurrence.type === 'weekdays') {
    const weekday = getWeekdayForIsoDate(targetDate);
    return recurrence.days.includes(weekday);
  }
  if (recurrence.type === 'day_profile') {
    return recurrence.profiles.includes(dayProfile);
  }
  return false;
}

function normalizeTitleKey(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function buildMomentTitleKey(moment: MealMomentType, title: string): string {
  return `${moment}::${normalizeTitleKey(title)}`;
}

function safeMacro(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function roundMacro(value: number, decimals = 1): number {
  const factor = Math.pow(10, decimals);
  return Math.round(safeMacro(value) * factor) / factor;
}

function computeTotals(entries: readonly ResolvedMealEntry[]): {
  planned: MacroSubtotals;
  consumed: MacroSubtotals;
} {
  let plannedKcal = 0;
  let plannedP = 0;
  let plannedC = 0;
  let plannedF = 0;

  let consumedKcal = 0;
  let consumedP = 0;
  let consumedC = 0;
  let consumedF = 0;

  for (const item of entries) {
    const kcal = safeMacro(item.entry.calories);
    const p = safeMacro(item.entry.protein);
    const c = safeMacro(item.entry.carbs);
    const f = safeMacro(item.entry.fats);

    plannedKcal += kcal;
    plannedP += p;
    plannedC += c;
    plannedF += f;

    if (item.effectiveStatus === 'consumed') {
      consumedKcal += kcal;
      consumedP += p;
      consumedC += c;
      consumedF += f;
    }
  }

  return {
    planned: {
      calories: Math.round(plannedKcal),
      protein: roundMacro(plannedP, 1),
      carbs: roundMacro(plannedC, 1),
      fats: roundMacro(plannedF, 1),
    },
    consumed: {
      calories: Math.round(consumedKcal),
      protein: roundMacro(consumedP, 1),
      carbs: roundMacro(consumedC, 1),
      fats: roundMacro(consumedF, 1),
    },
  };
}

function compareResolvedEntries(a: ResolvedMealEntry, b: ResolvedMealEntry): number {
  const momentDiff =
    (MOMENT_SORT_ORDER[a.entry.moment] ?? 99) - (MOMENT_SORT_ORDER[b.entry.moment] ?? 99);
  if (momentDiff !== 0) return momentDiff;

  const timeA = a.entry.dateTime && a.entry.dateTime.length >= 16 ? a.entry.dateTime.slice(11, 16) : '';
  const timeB = b.entry.dateTime && b.entry.dateTime.length >= 16 ? b.entry.dateTime.slice(11, 16) : '';
  if (timeA !== timeB) return timeA.localeCompare(timeB);

  const titleDiff = a.entry.title.localeCompare(b.entry.title, 'es');
  if (titleDiff !== 0) return titleDiff;

  return a.entry.id.localeCompare(b.entry.id);
}

/**
 * Resolves all applicable meals for a single calendar date, avoiding duplicates
 * when a point (`once`) entry overrides a recurring rule.
 */
export function resolveDayMeals<T extends ResolvableMealEntry>(
  input: ResolveDayInput<T>
): ResolvedDayMealPlan<T> {
  const { date, pointEntries, recurringRules } = input;
  const dayProfile: MealDayProfile = input.dayProfile ?? 'Base';
  const dayOfWeek = getWeekdayForIsoDate(date);

  const resolved: ResolvedMealEntry<T>[] = [];
  const overriddenRuleIds = new Set<string>();
  const seenPointIds = new Set<string>();
  const overriddenMomentTitles = new Set<string>();

  for (const entry of pointEntries) {
    const effectiveRecurrence = getEffectiveRecurrence(entry, date);
    if (!doesRecurrenceMatchDay(effectiveRecurrence, date, dayProfile)) {
      continue;
    }
    if (seenPointIds.has(entry.id)) {
      continue;
    }
    seenPointIds.add(entry.id);

    if (entry.sourceRuleId) {
      overriddenRuleIds.add(entry.sourceRuleId);
    }
    overriddenRuleIds.add(entry.id);
    overriddenMomentTitles.add(buildMomentTitleKey(entry.moment, entry.title));

    resolved.push({
      entry,
      effectiveDate: date,
      effectiveRecurrence,
      effectiveStatus: getEffectiveStatus(entry),
      isRecurringInstance: false,
      ...(entry.sourceRuleId ? { overridesRuleId: entry.sourceRuleId } : {}),
    });
  }

  for (const rule of recurringRules) {
    const effectiveRecurrence = getEffectiveRecurrence(rule, date);
    if (!doesRecurrenceMatchDay(effectiveRecurrence, date, dayProfile)) {
      continue;
    }
    if (
      overriddenRuleIds.has(rule.id) ||
      overriddenMomentTitles.has(buildMomentTitleKey(rule.moment, rule.title))
    ) {
      continue;
    }

    // Prevent duplicate recurring entries with the exact same ID.
    overriddenRuleIds.add(rule.id);

    resolved.push({
      entry: rule,
      effectiveDate: date,
      effectiveRecurrence,
      effectiveStatus: getEffectiveStatus(rule),
      isRecurringInstance: effectiveRecurrence.type !== 'once',
    });
  }

  resolved.sort(compareResolvedEntries);

  return {
    date,
    dayOfWeek,
    dayProfile,
    entries: resolved,
    totals: computeTotals(resolved),
  };
}

/**
 * Resolves a full Monday–Sunday week (7 days starting at `weekStart`).
 */
export function resolveWeekMeals<T extends ResolvableMealEntry>(
  input: ResolveWeekInput<T>
): ResolvedDayMealPlan<T>[] {
  const { weekStart, dayProfiles, pointEntries, recurringRules } = input;
  const weekDates = buildWeekDates(weekStart);

  return weekDates.map(date => {
    const profile: MealDayProfile =
      typeof dayProfiles === 'string'
        ? dayProfiles
        : dayProfiles?.[date] ?? 'Base';

    return resolveDayMeals({
      date,
      dayProfile: profile,
      pointEntries,
      recurringRules,
    });
  });
}

function rewriteDateTimeDate(dateTime: string | undefined, targetDate: string): string | undefined {
  if (!dateTime) return undefined;
  if (dateTime.length >= 10 && ISO_DATE_RE.test(dateTime.slice(0, 10))) {
    return `${targetDate}${dateTime.slice(10)}`;
  }
  return `${targetDate}T12:00`;
}

export interface CloneIdContext {
  sourceEntryId: string;
  sourceDate: string;
  targetDate: string;
  index: number;
}

export type CloneIdGenerator = (ctx: CloneIdContext) => string;

const defaultCloneIdGenerator: CloneIdGenerator = ({ sourceEntryId, targetDate, index }) =>
  `${sourceEntryId}__clone_${targetDate}_${index}`;

/**
 * Pure utility: clones all entries belonging to `sourceDate` onto `targetDate`
 * as planned one-off entries without mutating the source array or items.
 */
export function cloneDayEntries<T extends ResolvableMealEntry>(
  entries: readonly T[],
  sourceDate: string,
  targetDate: string,
  generateId: CloneIdGenerator = defaultCloneIdGenerator
): T[] {
  parseIsoDateUtc(sourceDate);
  parseIsoDateUtc(targetDate);

  const matching = entries.filter(entry => {
    const eff = getEffectiveRecurrence(entry);
    if (eff.type === 'once') {
      return eff.date === sourceDate;
    }
    return false;
  });

  return matching.map((entry, index) => {
    const nextDateTime = rewriteDateTimeDate(entry.dateTime, targetDate);
    const { sourceRuleId: _ignoredSourceRuleId, ...rest } = entry;
    return {
      ...rest,
      id: generateId({ sourceEntryId: entry.id, sourceDate, targetDate, index }),
      date: targetDate,
      ...(nextDateTime !== undefined ? { dateTime: nextDateTime } : {}),
      recurrence: { type: 'once', date: targetDate },
      status: 'planned',
    } as T;
  });
}

/**
 * Pure utility: clones a 7-day Monday–Sunday week starting at `sourceWeekStart`
 * onto the corresponding weekday offsets starting at `targetWeekStart`.
 */
export function cloneWeekEntries<T extends ResolvableMealEntry>(
  entries: readonly T[],
  sourceWeekStart: string,
  targetWeekStart: string,
  generateId: CloneIdGenerator = defaultCloneIdGenerator
): T[] {
  const sourceDates = buildWeekDates(sourceWeekStart);
  const targetDates = buildWeekDates(targetWeekStart);

  const cloned: T[] = [];
  for (let i = 0; i < 7; i++) {
    const dayClones = cloneDayEntries(entries, sourceDates[i], targetDates[i], generateId);
    cloned.push(...dayClones);
  }
  return cloned;
}
