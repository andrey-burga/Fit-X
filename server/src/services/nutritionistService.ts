/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore v1.7 — Nutritionist Service (Strict Role + Active Link Authorization)
 *
 * Security Guarantees:
 * - Every nutritionist operation requires BOTH `actor.role === 'nutritionist'` AND
 *   an active link row (`status = 'active'`) in `nutritionist_clients`.
 * - Pending invitations never leak client logs, compliance metrics, or biometrics.
 * - Client response endpoints strictly scope updates to `client_id = actor.catalystUserId`.
 */

import {
  CATALYST_PLATFORM_LIMITS,
  KeyBuilders,
  type AuthoritativeActor,
  type UserDataItem,
} from '../types/cleanSlate.js';
import type { ICleanSlateNoSQLAdapter } from '../nosql/cleanSlateEngine.js';
import {
  createOrRefreshPendingClientLink,
  findActiveNutritionistClientLink,
  findUserAccountByEmail,
  findUserBasicInfoByUid,
  listClientNutritionistLinks,
  listNutritionistClientLinks,
  respondToClientNutritionistLink,
  updateActiveLinkCoachNote,
  type NutritionistClientLinkRow,
} from '../db/nutritionistQueries.js';
import { DomainValidationError, validateSafeIdentifier } from '../validators/domainValidators.js';
import { AdminGovernanceError } from './adminGovernanceService.js';

type DayTypeKey = 'base' | 'strength' | 'long_run';

export interface MacroTargetsShape {
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
}

export interface DayTypeTargetShape extends MacroTargetsShape {
  carbsDeltaG: number;
  fatsDeltaG: number;
}

export interface NutritionistClientSummaryItem {
  linkId: string;
  clientId: string;
  displayName: string;
  email: string;
  status: 'active' | 'pending';
  goal: string | null;
  coachNote: string;
  createdAt: string;
  updatedAt: string;
  lastLogDate: string | null;
  compliance7d: {
    loggedDays: number;
    targetCalories: number;
    avgCalories: number;
    adherencePct: number | null;
  } | null;
}

export interface PeriodComplianceSummary {
  daysCount: number;
  loggedDays: number;
  fastingDays: number;
  avgCalories: number;
  avgProteinG: number;
  avgCarbsG: number;
  avgFatG: number;
  avgWaterLiters: number;
  targetCalories: number;
  calorieCompliancePct: number | null;
  proteinCompliancePct: number | null;
  hydrationCompliancePct: number | null;
  dayTypes: {
    base: number;
    strength: number;
    long_run: number;
  };
}

export interface ClientOverviewResult {
  client: {
    uid: string;
    displayName: string;
    email: string;
    goal: string | null;
    weightKg: number | null;
    heightCm: number | null;
    bmr: number | null;
    tdee: number | null;
  };
  coachNote: string;
  targets: {
    base: MacroTargetsShape;
    strength: DayTypeTargetShape;
    longRun: DayTypeTargetShape;
    dailyWaterLiters: number;
  };
  weightSummary: {
    latestWeightKg: number | null;
    avgWeight7dKg: number | null;
    avgWeight14dKg: number | null;
    weightDelta14dKg: number | null;
    recentWeighIns: Array<{ date: string; weightKg: number }>;
  };
  compliance7d: PeriodComplianceSummary;
  compliance14d: PeriodComplianceSummary;
  dailyBreakdown: Array<{
    date: string;
    dayType: DayTypeKey;
    kcal: number;
    protein: number;
    carbs: number;
    fat: number;
    waterLiters: number;
    fastingDeclared: boolean;
    mealsCount: number;
    targetCalories: number;
    targetProteinG: number;
    targetCarbsG: number;
    targetFatG: number;
    targetWaterLiters: number;
  }>;
}

export interface ClientMealEntryView {
  id: string;
  dateTime: string;
  moment: string;
  title: string;
  description: string;
  portion: string;
  grams: number | null;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  source: string;
  foodId: string | null;
}

export interface ClientDailyLogDayView {
  date: string;
  dayType: DayTypeKey;
  waterLiters: number;
  fastingDeclared: boolean;
  notes: string;
  totals: {
    calories: number;
    protein: number;
    carbs: number;
    fats: number;
  };
  meals: ClientMealEntryView[];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function formatDateInTimezone(date: Date, timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function shiftDateIso(baseDateIso: string, deltaDays: number): string {
  const [y, m, d] = baseDateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function buildDateWindow(todayIso: string, days: number): string[] {
  const dates: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    dates.push(shiftDateIso(todayIso, -i));
  }
  return dates;
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function readBiometricTargets(
  bioPayload: Record<string, unknown> | null | undefined,
  prefPayload: Record<string, unknown> | null | undefined
): {
  base: MacroTargetsShape;
  strength: DayTypeTargetShape;
  longRun: DayTypeTargetShape;
  dailyWaterLiters: number;
  weightKg: number | null;
  heightCm: number | null;
  bmr: number | null;
  tdee: number | null;
  timezone: string;
} {
  const bio = bioPayload ?? {};
  const pref = prefPayload ?? {};

  const baseCal = clampInt(bio.targetCalories, 800, 8000, 2300);
  const baseP = clampInt(bio.targetProteinG, 20, 500, 150);
  const baseC = clampInt(bio.targetCarbsG, 0, 1200, 250);
  const baseF = clampInt(bio.targetFatG, 10, 350, 65);

  const rawAdj =
    bio.dayTypeMacroAdjustments && typeof bio.dayTypeMacroAdjustments === 'object'
      ? (bio.dayTypeMacroAdjustments as Record<string, any>)
      : {};

  const strCarbsDelta = clampInt(rawAdj.strength?.carbsDeltaG, -300, 400, 30);
  const strFatsDelta = clampInt(rawAdj.strength?.fatsDeltaG, -100, 150, 0);
  const runCarbsDelta = clampInt(rawAdj.longRun?.carbsDeltaG, -300, 400, 90);
  const runFatsDelta = clampInt(rawAdj.longRun?.fatsDeltaG, -100, 150, 0);

  const buildDayType = (carbsDeltaG: number, fatsDeltaG: number): DayTypeTargetShape => {
    const carbs = Math.max(0, baseC + carbsDeltaG);
    const fats = Math.max(0, baseF + fatsDeltaG);
    const actualCarbsDelta = carbs - baseC;
    const actualFatsDelta = fats - baseF;
    const calories = Math.max(500, baseCal + actualCarbsDelta * 4 + actualFatsDelta * 9);
    return {
      calories,
      protein: baseP,
      carbs,
      fats,
      carbsDeltaG: actualCarbsDelta,
      fatsDeltaG: actualFatsDelta,
    };
  };

  const weightNum = Number(bio.weightKg);
  const weightKg = Number.isFinite(weightNum) && weightNum > 0 ? Math.round(weightNum * 10) / 10 : null;
  const heightNum = Number(bio.heightCm);
  const heightCm = Number.isFinite(heightNum) && heightNum > 0 ? Math.round(heightNum) : null;
  const bmrNum = Number(bio.bmr);
  const bmr = Number.isFinite(bmrNum) && bmrNum > 0 ? Math.round(bmrNum) : null;
  const tdeeNum = Number(bio.tdee);
  const tdee = Number.isFinite(tdeeNum) && tdeeNum > 0 ? Math.round(tdeeNum) : null;

  const waterRaw = Number(pref.dailyWaterLiters);
  const dailyWaterLiters =
    Number.isFinite(waterRaw) && waterRaw > 0
      ? Math.round(waterRaw * 100) / 100
      : weightKg
        ? Math.max(2.0, Math.round(weightKg * 0.04 * 4) / 4)
        : 2.8;

  const timezone = typeof pref.timezone === 'string' && pref.timezone.trim() ? pref.timezone.trim() : 'UTC';

  return {
    base: { calories: baseCal, protein: baseP, carbs: baseC, fats: baseF },
    strength: buildDayType(strCarbsDelta, strFatsDelta),
    longRun: buildDayType(runCarbsDelta, runFatsDelta),
    dailyWaterLiters,
    weightKg,
    heightCm,
    bmr,
    tdee,
    timezone,
  };
}

function readMealMacros(payload: Record<string, unknown>): {
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
} {
  const cal = Number(payload.calories ?? payload.kcal ?? 0);
  const pro = Number(payload.protein ?? 0);
  const carb = Number(payload.carbs ?? 0);
  const fat = Number(payload.fats ?? payload.fat ?? 0);
  return {
    calories: Number.isFinite(cal) ? Math.max(0, cal) : 0,
    protein: Number.isFinite(pro) ? Math.max(0, pro) : 0,
    carbs: Number.isFinite(carb) ? Math.max(0, carb) : 0,
    fats: Number.isFinite(fat) ? Math.max(0, fat) : 0,
  };
}

export class NutritionistService {
  constructor(private readonly db: ICleanSlateNoSQLAdapter) {}

  private assertNutritionistRole(actor: AuthoritativeActor): void {
    if (actor.role !== 'nutritionist') {
      throw new AdminGovernanceError(
        'PERMISSION_DENIED',
        'Esta operación está reservada exclusivamente para cuentas con rol de nutricionista.',
        403
      );
    }
  }

  private async assertActiveClientLink(
    actor: AuthoritativeActor,
    rawClientId: string
  ): Promise<{ clientId: string; link: NutritionistClientLinkRow }> {
    this.assertNutritionistRole(actor);
    const clientId = validateSafeIdentifier(rawClientId, 'clientId');
    const link = await findActiveNutritionistClientLink(actor.catalystUserId, clientId);
    if (!link || link.status !== 'active') {
      throw new AdminGovernanceError(
        'PERMISSION_DENIED',
        'No tienes acceso activo a este atleta. El atleta debe aceptar tu invitación.',
        403
      );
    }
    return { clientId, link };
  }

  private async queryAllByPrefix(pk: string, sortKeyPrefix: string): Promise<UserDataItem[]> {
    const out: UserDataItem[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.db.queryTable<UserDataItem>('UserData', {
        partitionKeyValue: pk,
        sortKeyPrefix,
        limit: CATALYST_PLATFORM_LIMITS.MAX_QUERY_READ_ITEMS,
        startKey: cursor,
        consistent_read: true,
      });
      out.push(...page.items);
      cursor = page.nextStartKey;
    } while (cursor);
    return out;
  }

  private async queryBetweenSortKeys(
    pk: string,
    startSk: string,
    endSk: string
  ): Promise<UserDataItem[]> {
    const out: UserDataItem[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.db.queryTable<UserDataItem>('UserData', {
        partitionKeyValue: pk,
        sortKeyBetween: [startSk, endSk],
        limit: CATALYST_PLATFORM_LIMITS.MAX_QUERY_READ_ITEMS,
        startKey: cursor,
        consistent_read: true,
      });
      out.push(...page.items);
      cursor = page.nextStartKey;
    } while (cursor);
    return out;
  }

  async listClients(actor: AuthoritativeActor): Promise<NutritionistClientSummaryItem[]> {
    this.assertNutritionistRole(actor);
    const links = await listNutritionistClientLinks(actor.catalystUserId);

    const results = await Promise.all(
      links.map(async row => {
        if (row.status !== 'active') {
          return {
            linkId: row.id,
            clientId: row.clientId,
            displayName: row.clientDisplayName,
            email: row.clientEmail,
            status: 'pending' as const,
            goal: row.clientGoal,
            coachNote: row.coachNote,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
            lastLogDate: null,
            compliance7d: null,
          };
        }

        const pk = KeyBuilders.userPk(row.clientId);
        const [bioItem, prefItem] = await Promise.all([
          this.db.fetchItem<UserDataItem>(
            'UserData',
            { pk, sk: KeyBuilders.biometricsSk() },
            { consistent_read: true }
          ),
          this.db.fetchItem<UserDataItem>(
            'UserData',
            { pk, sk: KeyBuilders.preferencesSk() },
            { consistent_read: true }
          ),
        ]);

        const targets = readBiometricTargets(bioItem?.payload, prefItem?.payload);
        const todayIso = formatDateInTimezone(new Date(), targets.timezone);
        const start30Iso = shiftDateIso(todayIso, -29);
        const start7Iso = shiftDateIso(todayIso, -6);

        const [recentMeals, recentDailyLogs] = await Promise.all([
          this.queryBetweenSortKeys(pk, `MEAL#${start30Iso}`, `MEAL#${todayIso}\uffff`),
          this.queryBetweenSortKeys(pk, `DAILY_LOG#${start30Iso}`, `DAILY_LOG#${todayIso}\uffff`),
        ]);

        const mealsByDate = new Map<string, number>();
        for (const m of recentMeals) {
          const dt = String(m.payload.dateTime || '').slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) continue;
          const macros = readMealMacros(m.payload);
          mealsByDate.set(dt, (mealsByDate.get(dt) ?? 0) + macros.calories);
        }

        const fastingDates = new Set<string>();
        const dailyDates: string[] = [];
        for (const d of recentDailyLogs) {
          const dt = String(d.payload.date || d.entityId || '').slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) continue;
          dailyDates.push(dt);
          if (d.payload.fastingDeclared === true) {
            fastingDates.add(dt);
          }
        }

        const allLogDates = new Set<string>([...mealsByDate.keys(), ...dailyDates]);
        const sortedDatesDesc = Array.from(allLogDates).sort((a, b) => b.localeCompare(a));
        const lastLogDate = sortedDatesDesc[0] ?? null;

        const window7 = buildDateWindow(todayIso, 7);
        let loggedDays7 = 0;
        let calSum7 = 0;
        let compliantDays7 = 0;
        for (const dt of window7) {
          const kcal = mealsByDate.get(dt) ?? 0;
          const hasLog = mealsByDate.has(dt) || fastingDates.has(dt);
          if (!hasLog) continue;
          loggedDays7++;
          calSum7 += kcal;
          if (
            fastingDates.has(dt) ||
            (kcal >= targets.base.calories * 0.8 && kcal <= targets.base.calories * 1.2)
          ) {
            compliantDays7++;
          }
        }

        return {
          linkId: row.id,
          clientId: row.clientId,
          displayName: row.clientDisplayName,
          email: row.clientEmail,
          status: 'active' as const,
          goal: row.clientGoal,
          coachNote: row.coachNote,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
          lastLogDate,
          compliance7d: {
            loggedDays: loggedDays7,
            targetCalories: targets.base.calories,
            avgCalories: loggedDays7 > 0 ? Math.round(calSum7 / loggedDays7) : 0,
            adherencePct: loggedDays7 > 0 ? Math.round((compliantDays7 / loggedDays7) * 100) : null,
          },
        };
      })
    );

    return results;
  }

  async inviteClient(
    actor: AuthoritativeActor,
    rawEmail: string,
    coachNote?: string
  ): Promise<{
    link: NutritionistClientLinkRow;
    client: { uid: string; displayName: string; email: string };
    alreadyPending: boolean;
  }> {
    this.assertNutritionistRole(actor);
    const email = rawEmail.trim().toLowerCase();
    if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
      throw new DomainValidationError(
        'INVALID_EMAIL',
        'Ingresa un correo electrónico válido para invitar al cliente.',
        400
      );
    }

    const target = await findUserAccountByEmail(email);
    if (!target) {
      throw new DomainValidationError(
        'CLIENT_NOT_FOUND',
        'No existe ninguna cuenta VigorCore registrada con ese correo electrónico.',
        404
      );
    }
    if (target.uid === actor.catalystUserId) {
      throw new DomainValidationError(
        'SELF_INVITE_NOT_ALLOWED',
        'No puedes enviarte una invitación a tu propia cuenta.',
        400
      );
    }
    if (target.status !== 'active') {
      throw new DomainValidationError(
        'CLIENT_ACCOUNT_INACTIVE',
        'La cuenta del cliente se encuentra suspendida o inactiva.',
        400
      );
    }

    try {
      const { link, alreadyPending } = await createOrRefreshPendingClientLink(
        actor.catalystUserId,
        target.uid,
        coachNote
      );
      return {
        link,
        alreadyPending,
        client: {
          uid: target.uid,
          displayName: target.displayName,
          email: target.email,
        },
      };
    } catch (err) {
      if (err instanceof Error && err.message === 'CLIENT_ALREADY_ACTIVE') {
        throw new DomainValidationError(
          'CLIENT_ALREADY_ACTIVE',
          'Este cliente ya se encuentra vinculado activamente contigo.',
          409
        );
      }
      throw err;
    }
  }

  async getClientOverview(
    actor: AuthoritativeActor,
    rawClientId: string
  ): Promise<ClientOverviewResult> {
    const { clientId, link } = await this.assertActiveClientLink(actor, rawClientId);
    const pk = KeyBuilders.userPk(clientId);

    const [userBasic, bioItem, prefItem, bioLogs] = await Promise.all([
      findUserBasicInfoByUid(clientId),
      this.db.fetchItem<UserDataItem>(
        'UserData',
        { pk, sk: KeyBuilders.biometricsSk() },
        { consistent_read: true }
      ),
      this.db.fetchItem<UserDataItem>(
        'UserData',
        { pk, sk: KeyBuilders.preferencesSk() },
        { consistent_read: true }
      ),
      this.queryAllByPrefix(pk, 'BIOLOG#'),
    ]);

    if (!userBasic) {
      throw new DomainValidationError('CLIENT_NOT_FOUND', 'Atleta no encontrado.', 404);
    }

    const targets = readBiometricTargets(bioItem?.payload, prefItem?.payload);
    const todayIso = formatDateInTimezone(new Date(), targets.timezone);
    const start14Iso = shiftDateIso(todayIso, -13);

    const [mealItems, dailyItems] = await Promise.all([
      this.queryBetweenSortKeys(pk, `MEAL#${start14Iso}`, `MEAL#${todayIso}\uffff`),
      this.queryBetweenSortKeys(pk, `DAILY_LOG#${start14Iso}`, `DAILY_LOG#${todayIso}\uffff`),
    ]);

    const dailyMap = new Map<
      string,
      { dayType: DayTypeKey; waterLiters: number; fastingDeclared: boolean }
    >();
    for (const d of dailyItems) {
      const dt = String(d.payload.date || d.entityId || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) continue;
      const rawType = d.payload.dayType;
      const dayType: DayTypeKey =
        rawType === 'strength' || rawType === 'long_run' ? rawType : 'base';
      const waterRaw = Number(d.payload.waterLiters ?? 0);
      dailyMap.set(dt, {
        dayType,
        waterLiters: Number.isFinite(waterRaw) ? Math.max(0, Math.round(waterRaw * 100) / 100) : 0,
        fastingDeclared: d.payload.fastingDeclared === true,
      });
    }

    const mealsAgg = new Map<
      string,
      { kcal: number; protein: number; carbs: number; fat: number; count: number }
    >();
    for (const m of mealItems) {
      const dt = String(m.payload.dateTime || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) continue;
      const macros = readMealMacros(m.payload);
      const prev = mealsAgg.get(dt) ?? { kcal: 0, protein: 0, carbs: 0, fat: 0, count: 0 };
      prev.kcal += macros.calories;
      prev.protein += macros.protein;
      prev.carbs += macros.carbs;
      prev.fat += macros.fats;
      prev.count += 1;
      mealsAgg.set(dt, prev);
    }

    const window14 = buildDateWindow(todayIso, 14);
    const dailyBreakdown = window14.map(date => {
      const daily = dailyMap.get(date);
      const meal = mealsAgg.get(date);
      const dayType: DayTypeKey = daily?.dayType ?? 'base';
      const dayTarget =
        dayType === 'strength'
          ? targets.strength
          : dayType === 'long_run'
            ? targets.longRun
            : targets.base;
      return {
        date,
        dayType,
        kcal: Math.round(meal?.kcal ?? 0),
        protein: Math.round(meal?.protein ?? 0),
        carbs: Math.round(meal?.carbs ?? 0),
        fat: Math.round(meal?.fat ?? 0),
        waterLiters: daily?.waterLiters ?? 0,
        fastingDeclared: daily?.fastingDeclared ?? false,
        mealsCount: meal?.count ?? 0,
        targetCalories: dayTarget.calories,
        targetProteinG: dayTarget.protein,
        targetCarbsG: dayTarget.carbs,
        targetFatG: dayTarget.fats,
        targetWaterLiters: targets.dailyWaterLiters,
      };
    });

    const summarizeWindow = (daysSlice: typeof dailyBreakdown): PeriodComplianceSummary => {
      let loggedDays = 0;
      let fastingDays = 0;
      let kcalSum = 0;
      let pSum = 0;
      let cSum = 0;
      let fSum = 0;
      let waterSum = 0;
      let waterDays = 0;
      let calTargetSum = 0;
      let calOkDays = 0;
      let pOkDays = 0;
      let waterOkDays = 0;
      const dayTypes = { base: 0, strength: 0, long_run: 0 };

      for (const row of daysSlice) {
        dayTypes[row.dayType] += 1;
        if (row.waterLiters > 0) {
          waterSum += row.waterLiters;
          waterDays += 1;
          if (row.waterLiters >= row.targetWaterLiters * 0.85) {
            waterOkDays += 1;
          }
        }
        const hasFoodOrFasting = row.mealsCount > 0 || row.fastingDeclared;
        if (!hasFoodOrFasting) continue;
        loggedDays += 1;
        if (row.fastingDeclared && row.mealsCount === 0) {
          fastingDays += 1;
        }
        kcalSum += row.kcal;
        pSum += row.protein;
        cSum += row.carbs;
        fSum += row.fat;
        calTargetSum += row.targetCalories;

        if (
          row.fastingDeclared ||
          (row.kcal >= row.targetCalories * 0.85 && row.kcal <= row.targetCalories * 1.15)
        ) {
          calOkDays += 1;
        }
        if (row.fastingDeclared || row.protein >= row.targetProteinG * 0.85) {
          pOkDays += 1;
        }
      }

      return {
        daysCount: daysSlice.length,
        loggedDays,
        fastingDays,
        avgCalories: loggedDays > 0 ? Math.round(kcalSum / loggedDays) : 0,
        avgProteinG: loggedDays > 0 ? Math.round(pSum / loggedDays) : 0,
        avgCarbsG: loggedDays > 0 ? Math.round(cSum / loggedDays) : 0,
        avgFatG: loggedDays > 0 ? Math.round(fSum / loggedDays) : 0,
        avgWaterLiters: waterDays > 0 ? Math.round((waterSum / waterDays) * 100) / 100 : 0,
        targetCalories:
          loggedDays > 0 ? Math.round(calTargetSum / loggedDays) : targets.base.calories,
        calorieCompliancePct: loggedDays > 0 ? Math.round((calOkDays / loggedDays) * 100) : null,
        proteinCompliancePct: loggedDays > 0 ? Math.round((pOkDays / loggedDays) * 100) : null,
        hydrationCompliancePct:
          waterDays > 0 ? Math.round((waterOkDays / waterDays) * 100) : null,
        dayTypes,
      };
    };

    const sortedWeighIns = bioLogs
      .map(item => {
        const dt = String(item.payload.date || '').slice(0, 10);
        const w = Number(item.payload.weightKg);
        return { date: dt, weightKg: w, recordedAt: String(item.payload.recordedAt || item.createdAt || '') };
      })
      .filter(entry => /^\d{4}-\d{2}-\d{2}$/.test(entry.date) && Number.isFinite(entry.weightKg) && entry.weightKg > 0)
      .sort((a, b) => (a.date !== b.date ? a.date.localeCompare(b.date) : a.recordedAt.localeCompare(b.recordedAt)));

    const start7Iso = shiftDateIso(todayIso, -6);
    const weighIns14 = sortedWeighIns.filter(w => w.date >= start14Iso && w.date <= todayIso);
    const weighIns7 = sortedWeighIns.filter(w => w.date >= start7Iso && w.date <= todayIso);

    const avg = (arr: Array<{ weightKg: number }>): number | null => {
      if (arr.length === 0) return null;
      return Math.round((arr.reduce((sum, x) => sum + x.weightKg, 0) / arr.length) * 10) / 10;
    };

    const latestWeightKg =
      sortedWeighIns.length > 0
        ? Math.round(sortedWeighIns[sortedWeighIns.length - 1].weightKg * 10) / 10
        : targets.weightKg;
    const weightDelta14dKg =
      weighIns14.length >= 2
        ? Math.round((weighIns14[weighIns14.length - 1].weightKg - weighIns14[0].weightKg) * 10) / 10
        : null;

    return {
      client: {
        uid: userBasic.uid,
        displayName: userBasic.displayName,
        email: userBasic.email,
        goal: userBasic.goal,
        weightKg: targets.weightKg,
        heightCm: targets.heightCm,
        bmr: targets.bmr,
        tdee: targets.tdee,
      },
      coachNote: link.coachNote,
      targets: {
        base: targets.base,
        strength: targets.strength,
        longRun: targets.longRun,
        dailyWaterLiters: targets.dailyWaterLiters,
      },
      weightSummary: {
        latestWeightKg,
        avgWeight7dKg: avg(weighIns7),
        avgWeight14dKg: avg(weighIns14),
        weightDelta14dKg,
        recentWeighIns: sortedWeighIns.slice(-14).map(w => ({
          date: w.date,
          weightKg: Math.round(w.weightKg * 10) / 10,
        })),
      },
      compliance7d: summarizeWindow(dailyBreakdown.slice(-7)),
      compliance14d: summarizeWindow(dailyBreakdown),
      dailyBreakdown: [...dailyBreakdown].reverse(),
    };
  }

  async getClientLogs(
    actor: AuthoritativeActor,
    rawClientId: string,
    days = 14
  ): Promise<{
    days: ClientDailyLogDayView[];
    startDate: string;
    endDate: string;
  }> {
    const { clientId } = await this.assertActiveClientLink(actor, rawClientId);
    const safeDays = Math.max(1, Math.min(30, Math.floor(days)));
    const pk = KeyBuilders.userPk(clientId);

    const prefItem = await this.db.fetchItem<UserDataItem>(
      'UserData',
      { pk, sk: KeyBuilders.preferencesSk() },
      { consistent_read: true }
    );
    const timezone =
      typeof prefItem?.payload?.timezone === 'string' && prefItem.payload.timezone.trim()
        ? prefItem.payload.timezone.trim()
        : 'UTC';
    const endDate = formatDateInTimezone(new Date(), timezone);
    const startDate = shiftDateIso(endDate, -(safeDays - 1));

    const [mealItems, dailyItems] = await Promise.all([
      this.queryBetweenSortKeys(pk, `MEAL#${startDate}`, `MEAL#${endDate}\uffff`),
      this.queryBetweenSortKeys(pk, `DAILY_LOG#${startDate}`, `DAILY_LOG#${endDate}\uffff`),
    ]);

    const dayMap = new Map<string, ClientDailyLogDayView>();
    for (const date of buildDateWindow(endDate, safeDays)) {
      dayMap.set(date, {
        date,
        dayType: 'base',
        waterLiters: 0,
        fastingDeclared: false,
        notes: '',
        totals: { calories: 0, protein: 0, carbs: 0, fats: 0 },
        meals: [],
      });
    }

    for (const d of dailyItems) {
      const dt = String(d.payload.date || d.entityId || '').slice(0, 10);
      const entry = dayMap.get(dt);
      if (!entry) continue;
      const rawType = d.payload.dayType;
      entry.dayType = rawType === 'strength' || rawType === 'long_run' ? rawType : 'base';
      const water = Number(d.payload.waterLiters ?? 0);
      entry.waterLiters = Number.isFinite(water) ? Math.max(0, Math.round(water * 100) / 100) : 0;
      entry.fastingDeclared = d.payload.fastingDeclared === true;
      entry.notes = typeof d.payload.notes === 'string' ? d.payload.notes : '';
    }

    for (const m of mealItems) {
      const dt = String(m.payload.dateTime || '').slice(0, 10);
      const entry = dayMap.get(dt);
      if (!entry) continue;
      const macros = readMealMacros(m.payload);
      const gramsRaw = Number(m.payload.grams);
      const grams = Number.isFinite(gramsRaw) && gramsRaw > 0 ? Math.round(gramsRaw * 10) / 10 : null;
      const mealView: ClientMealEntryView = {
        id: String(m.payload.id || m.entityId),
        dateTime: String(m.payload.dateTime || dt),
        moment: String(m.payload.moment || 'almuerzo'),
        title: String(m.payload.title || m.payload.name || 'Comida'),
        description: String(m.payload.description || ''),
        portion: String(m.payload.portion || (grams ? `${grams} g` : '1 porción')),
        grams,
        calories: Math.round(macros.calories),
        protein: Math.round(macros.protein * 10) / 10,
        carbs: Math.round(macros.carbs * 10) / 10,
        fats: Math.round(macros.fats * 10) / 10,
        source: String(m.payload.source || 'Manual'),
        foodId: typeof m.payload.foodId === 'string' ? m.payload.foodId : null,
      };
      entry.meals.push(mealView);
      entry.totals.calories += mealView.calories;
      entry.totals.protein = Math.round((entry.totals.protein + mealView.protein) * 10) / 10;
      entry.totals.carbs = Math.round((entry.totals.carbs + mealView.carbs) * 10) / 10;
      entry.totals.fats = Math.round((entry.totals.fats + mealView.fats) * 10) / 10;
    }

    const daysList = Array.from(dayMap.values())
      .map(day => ({
        ...day,
        meals: day.meals.sort((a, b) => a.dateTime.localeCompare(b.dateTime)),
      }))
      .sort((a, b) => b.date.localeCompare(a.date));

    return {
      days: daysList,
      startDate,
      endDate,
    };
  }

  async updateClientTargets(
    actor: AuthoritativeActor,
    rawClientId: string,
    input: {
      base: {
        calories: number;
        protein: number;
        carbs: number;
        fats: number;
      };
      strength?: {
        carbs?: number;
        fats?: number;
        carbsDeltaG?: number;
        fatsDeltaG?: number;
      };
      longRun?: {
        carbs?: number;
        fats?: number;
        carbsDeltaG?: number;
        fatsDeltaG?: number;
      };
      coachNote?: string;
    }
  ): Promise<{
    targets: {
      base: MacroTargetsShape;
      strength: DayTypeTargetShape;
      longRun: DayTypeTargetShape;
      dailyWaterLiters: number;
    };
    coachNote: string;
  }> {
    const { clientId, link } = await this.assertActiveClientLink(actor, rawClientId);

    if (!input.base || typeof input.base !== 'object') {
      throw new DomainValidationError('INVALID_TARGETS', 'Se requieren las metas base (kcal, P, C, G).', 400);
    }

    const validateBound = (val: unknown, min: number, max: number, label: string): number => {
      const n = Number(val);
      if (!Number.isFinite(n) || n < min || n > max) {
        throw new DomainValidationError(
          'INVALID_TARGETS',
          `${label} debe ser un número finito entre ${min} y ${max}.`,
          400
        );
      }
      return Math.round(n);
    };

    const baseCalories = validateBound(input.base.calories, 800, 8000, 'Calorías Base');
    const baseProtein = validateBound(input.base.protein, 20, 500, 'Proteína Base (g)');
    const baseCarbs = validateBound(input.base.carbs, 0, 1200, 'Carbohidratos Base (g)');
    const baseFats = validateBound(input.base.fats, 10, 350, 'Grasas Base (g)');

    const pk = KeyBuilders.userPk(clientId);
    const sk = KeyBuilders.biometricsSk();
    const [existingBio, prefItem] = await Promise.all([
      this.db.fetchItem<UserDataItem>('UserData', { pk, sk }, { consistent_read: true }),
      this.db.fetchItem<UserDataItem>('UserData', { pk, sk: KeyBuilders.preferencesSk() }, { consistent_read: true }),
    ]);

    const currentTargets = readBiometricTargets(existingBio?.payload, prefItem?.payload);

    const resolveDelta = (
      section: { carbs?: number; fats?: number; carbsDeltaG?: number; fatsDeltaG?: number } | undefined,
      fallback: DayTypeTargetShape
    ): { carbsDeltaG: number; fatsDeltaG: number } => {
      if (!section) {
        return { carbsDeltaG: fallback.carbsDeltaG, fatsDeltaG: fallback.fatsDeltaG };
      }
      let carbsDeltaG = fallback.carbsDeltaG;
      if (section.carbsDeltaG !== undefined) {
        const d = Number(section.carbsDeltaG);
        if (!Number.isFinite(d) || d < -300 || d > 400) {
          throw new DomainValidationError('INVALID_TARGETS', 'Delta de carbohidratos fuera de rango [-300, 400].', 400);
        }
        carbsDeltaG = Math.round(d);
      } else if (section.carbs !== undefined) {
        const c = validateBound(section.carbs, 0, 1500, 'Carbohidratos del tipo de día');
        carbsDeltaG = Math.max(-300, Math.min(400, c - baseCarbs));
      }

      let fatsDeltaG = fallback.fatsDeltaG;
      if (section.fatsDeltaG !== undefined) {
        const d = Number(section.fatsDeltaG);
        if (!Number.isFinite(d) || d < -100 || d > 150) {
          throw new DomainValidationError('INVALID_TARGETS', 'Delta de grasas fuera de rango [-100, 150].', 400);
        }
        fatsDeltaG = Math.round(d);
      } else if (section.fats !== undefined) {
        const f = validateBound(section.fats, 10, 450, 'Grasas del tipo de día');
        fatsDeltaG = Math.max(-100, Math.min(150, f - baseFats));
      }

      return { carbsDeltaG, fatsDeltaG };
    };

    const strengthDelta = resolveDelta(input.strength, currentTargets.strength);
    const longRunDelta = resolveDelta(input.longRun, currentTargets.longRun);

    const prevPayload = existingBio?.payload ?? {};
    const weightKg =
      typeof prevPayload.weightKg === 'number' && Number.isFinite(prevPayload.weightKg) && prevPayload.weightKg > 0
        ? prevPayload.weightKg
        : 70;
    const heightCm =
      typeof prevPayload.heightCm === 'number' && Number.isFinite(prevPayload.heightCm) && prevPayload.heightCm > 0
        ? prevPayload.heightCm
        : 175;
    const age =
      typeof prevPayload.age === 'number' && Number.isFinite(prevPayload.age) && prevPayload.age > 0
        ? prevPayload.age
        : 30;
    const palFactor =
      typeof prevPayload.palFactor === 'number' && Number.isFinite(prevPayload.palFactor) && prevPayload.palFactor >= 1
        ? prevPayload.palFactor
        : 1.55;
    const bmr =
      typeof prevPayload.bmr === 'number' && Number.isFinite(prevPayload.bmr) && prevPayload.bmr > 0
        ? prevPayload.bmr
        : Math.round(10 * weightKg + 6.25 * heightCm - 5 * age + 5);
    const tdee =
      typeof prevPayload.tdee === 'number' && Number.isFinite(prevPayload.tdee) && prevPayload.tdee > 0
        ? prevPayload.tdee
        : Math.round(bmr * palFactor);

    const nowIso = new Date().toISOString();
    const nextBioPayload: Record<string, unknown> = {
      ...prevPayload,
      weightKg,
      heightCm,
      age,
      palFactor,
      bmr,
      tdee,
      bodyFatPct:
        typeof prevPayload.bodyFatPct === 'number' && Number.isFinite(prevPayload.bodyFatPct)
          ? prevPayload.bodyFatPct
          : 15,
      targetCalories: baseCalories,
      targetProteinG: baseProtein,
      targetCarbsG: baseCarbs,
      targetFatG: baseFats,
      proteinPerKg: Math.round((baseProtein / weightKg) * 100) / 100,
      fatPerKg: Math.round((baseFats / weightKg) * 100) / 100,
      targetDeltaKcal: Math.round(baseCalories - tdee),
      dayTypeMacroAdjustments: {
        strength: strengthDelta,
        longRun: longRunDelta,
      },
      updatedByNutritionistAt: nowIso,
      updatedByNutritionistUid: actor.catalystUserId,
    };

    const nextItem: UserDataItem = {
      pk,
      sk,
      uid: clientId,
      entityType: 'BIOMETRICS',
      entityId: 'current',
      entityDateKey: `BIOMETRICS#${nowIso}#current`,
      payload: nextBioPayload,
      createdAt: existingBio?.createdAt ?? nowIso,
      updatedAt: nowIso,
      version: (existingBio?.version ?? 0) + 1,
    };
    await this.db.insertItem('UserData', nextItem);

    let nextCoachNote = link.coachNote;
    if (typeof input.coachNote === 'string') {
      const updatedLink = await updateActiveLinkCoachNote(
        actor.catalystUserId,
        clientId,
        input.coachNote
      );
      if (updatedLink) {
        nextCoachNote = updatedLink.coachNote;
      }
    }

    const updatedTargets = readBiometricTargets(nextBioPayload, prefItem?.payload);
    return {
      targets: {
        base: updatedTargets.base,
        strength: updatedTargets.strength,
        longRun: updatedTargets.longRun,
        dailyWaterLiters: updatedTargets.dailyWaterLiters,
      },
      coachNote: nextCoachNote,
    };
  }

  async getMyNutritionist(actor: AuthoritativeActor): Promise<{
    active: {
      linkId: string;
      nutritionistId: string;
      displayName: string;
      email: string;
      coachNote: string;
      updatedAt: string;
    } | null;
    pendingInvites: Array<{
      linkId: string;
      nutritionistId: string;
      displayName: string;
      email: string;
      coachNote: string;
      createdAt: string;
    }>;
  }> {
    const links = await listClientNutritionistLinks(actor.catalystUserId);
    const activeRow = links.find(l => l.status === 'active') ?? null;
    const pendingRows = links.filter(l => l.status === 'pending');

    return {
      active: activeRow
        ? {
            linkId: activeRow.id,
            nutritionistId: activeRow.nutritionistId,
            displayName: activeRow.nutritionistDisplayName,
            email: activeRow.nutritionistEmail,
            coachNote: activeRow.coachNote,
            updatedAt: activeRow.updatedAt,
          }
        : null,
      pendingInvites: pendingRows.map(p => ({
        linkId: p.id,
        nutritionistId: p.nutritionistId,
        displayName: p.nutritionistDisplayName,
        email: p.nutritionistEmail,
        coachNote: p.coachNote,
        createdAt: p.createdAt,
      })),
    };
  }

  async respondToInvite(
    actor: AuthoritativeActor,
    input: { linkId?: string; nutritionistId?: string; action: 'accept' | 'revoke' }
  ): Promise<NutritionistClientLinkRow> {
    if (input.action !== 'accept' && input.action !== 'revoke') {
      throw new DomainValidationError(
        'INVALID_ACTION',
        "action debe ser 'accept' o 'revoke'.",
        400
      );
    }

    let linkId: string | undefined;
    if (input.linkId !== undefined && input.linkId.trim() !== '') {
      const cleaned = input.linkId.trim();
      if (!UUID_RE.test(cleaned)) {
        throw new DomainValidationError('INVALID_LINK_ID', 'linkId debe ser un UUID válido.', 400);
      }
      linkId = cleaned;
    }

    const nutritionistId =
      input.nutritionistId !== undefined && input.nutritionistId.trim() !== ''
        ? validateSafeIdentifier(input.nutritionistId, 'nutritionistId')
        : undefined;

    try {
      return await respondToClientNutritionistLink(actor.catalystUserId, {
        linkId,
        nutritionistId,
        action: input.action,
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'LINK_NOT_FOUND') {
        throw new DomainValidationError(
          'LINK_NOT_FOUND',
          'No se encontró ninguna invitación o vínculo activo.',
          404
        );
      }
      if (err instanceof Error && err.message === 'LINK_NOT_PENDING') {
        throw new DomainValidationError(
          'LINK_NOT_PENDING',
          'La invitación ya no está pendiente.',
          409
        );
      }
      throw err;
    }
  }
}
