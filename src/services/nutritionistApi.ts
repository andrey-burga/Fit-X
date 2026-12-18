/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore v1.7 — Frontend HTTP Client for Nutritionist & Client Link Endpoints
 */

import { httpTransport } from './catalystClient';

export type ClientDayTypeKey = 'base' | 'strength' | 'long_run';

export interface MacroTargetsDto {
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
}

export interface DayTypeTargetDto extends MacroTargetsDto {
  carbsDeltaG: number;
  fatsDeltaG: number;
}

export interface NutritionistClientSummaryDto {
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

export interface PeriodComplianceSummaryDto {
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

export interface ClientOverviewDto {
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
    base: MacroTargetsDto;
    strength: DayTypeTargetDto;
    longRun: DayTypeTargetDto;
    dailyWaterLiters: number;
  };
  weightSummary: {
    latestWeightKg: number | null;
    avgWeight7dKg: number | null;
    avgWeight14dKg: number | null;
    weightDelta14dKg: number | null;
    recentWeighIns: Array<{ date: string; weightKg: number }>;
  };
  compliance7d: PeriodComplianceSummaryDto;
  compliance14d: PeriodComplianceSummaryDto;
  dailyBreakdown: Array<{
    date: string;
    dayType: ClientDayTypeKey;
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

export interface ClientMealEntryDto {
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

export interface ClientDailyLogDayDto {
  date: string;
  dayType: ClientDayTypeKey;
  waterLiters: number;
  fastingDeclared: boolean;
  notes: string;
  totals: {
    calories: number;
    protein: number;
    carbs: number;
    fats: number;
  };
  meals: ClientMealEntryDto[];
}

export interface ClientNutritionistStatusDto {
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
}

export async function fetchNutritionistClients(): Promise<NutritionistClientSummaryDto[]> {
  const res = await httpTransport.request<{ clients?: NutritionistClientSummaryDto[] }>({
    method: 'GET',
    path: '/api/v1/nutritionist/clients',
  });
  return Array.isArray(res.data?.clients) ? res.data.clients : [];
}

export async function inviteNutritionistClient(
  email: string,
  coachNote?: string
): Promise<{
  alreadyPending: boolean;
  client: { uid: string; displayName: string; email: string };
}> {
  const res = await httpTransport.request<{
    alreadyPending?: boolean;
    client?: { uid: string; displayName: string; email: string };
  }>({
    method: 'POST',
    path: '/api/v1/nutritionist/clients/invite',
    body: {
      email: email.trim(),
      ...(coachNote !== undefined ? { coachNote: coachNote.trim() } : {}),
    },
  });
  return {
    alreadyPending: Boolean(res.data?.alreadyPending),
    client: res.data?.client ?? { uid: '', displayName: email, email },
  };
}

export async function fetchNutritionistClientOverview(
  clientId: string
): Promise<ClientOverviewDto> {
  const res = await httpTransport.request<{ overview: ClientOverviewDto }>({
    method: 'GET',
    path: `/api/v1/nutritionist/clients/${encodeURIComponent(clientId)}/overview`,
  });
  if (!res.data?.overview) {
    throw new Error('No se pudo cargar el resumen del cliente.');
  }
  return res.data.overview;
}

export async function fetchNutritionistClientLogs(
  clientId: string,
  days = 14
): Promise<{ days: ClientDailyLogDayDto[]; startDate: string; endDate: string }> {
  const res = await httpTransport.request<{
    days?: ClientDailyLogDayDto[];
    startDate?: string;
    endDate?: string;
  }>({
    method: 'GET',
    path: `/api/v1/nutritionist/clients/${encodeURIComponent(clientId)}/logs`,
    query: { days },
  });
  return {
    days: Array.isArray(res.data?.days) ? res.data.days : [],
    startDate: res.data?.startDate ?? '',
    endDate: res.data?.endDate ?? '',
  };
}

export async function updateNutritionistClientTargets(
  clientId: string,
  payload: {
    base: MacroTargetsDto;
    strength?: { carbs: number; fats: number };
    longRun?: { carbs: number; fats: number };
    coachNote?: string;
  }
): Promise<{
  targets: ClientOverviewDto['targets'];
  coachNote: string;
}> {
  const res = await httpTransport.request<{
    targets: ClientOverviewDto['targets'];
    coachNote?: string;
  }>({
    method: 'PUT',
    path: `/api/v1/nutritionist/clients/${encodeURIComponent(clientId)}/targets`,
    body: payload,
  });
  if (!res.data?.targets) {
    throw new Error('No se pudieron guardar las metas del cliente.');
  }
  return {
    targets: res.data.targets,
    coachNote: res.data.coachNote ?? '',
  };
}

export async function fetchMyNutritionist(): Promise<ClientNutritionistStatusDto> {
  const res = await httpTransport.request<ClientNutritionistStatusDto>({
    method: 'GET',
    path: '/api/v1/client/nutritionist',
  });
  return {
    active: res.data?.active ?? null,
    pendingInvites: Array.isArray(res.data?.pendingInvites) ? res.data.pendingInvites : [],
  };
}

export async function respondToNutritionistInvite(payload: {
  linkId?: string;
  nutritionistId?: string;
  action: 'accept' | 'revoke';
}): Promise<void> {
  await httpTransport.request({
    method: 'POST',
    path: '/api/v1/client/nutritionist/respond',
    body: payload,
  });
}
