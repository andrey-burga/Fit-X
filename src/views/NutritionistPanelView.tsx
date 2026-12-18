/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore v1.7 — Nutritionist Workspace ("Panel Nutricionista")
 *
 * Layout:
 * - Master client list with 1px dividers + invite client by email
 * - 3 focused tabs per active client:
 *   1. Resumen (Read-only): 7d/14d calorie/macro/hydration compliance, weight avg, day types
 *   2. Metas (Controlled write): Base / Fuerza / Fondo kcal & macro prescription + coach_note
 *   3. Diario / Alimentos (Read-only): 14d meal & hydration history with day filter
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  fetchNutritionistClientLogs,
  fetchNutritionistClientOverview,
  fetchNutritionistClients,
  inviteNutritionistClient,
  updateNutritionistClientTargets,
  type ClientDailyLogDayDto,
  type ClientDayTypeKey,
  type ClientOverviewDto,
  type NutritionistClientSummaryDto,
} from '../services/nutritionistApi';

type PanelTab = 'resumen' | 'metas' | 'diario';

const DAY_TYPE_LABELS: Record<ClientDayTypeKey, string> = {
  base: 'Base',
  strength: 'Fuerza',
  long_run: 'Fondo',
};

const MOMENT_LABELS: Record<string, string> = {
  desayuno: 'Desayuno',
  almuerzo: 'Almuerzo',
  merienda: 'Merienda',
  cena: 'Cena',
  snack: 'Snack',
};

function formatShortDate(dateIso: string | null | undefined): string {
  if (!dateIso || !/^\d{4}-\d{2}-\d{2}/.test(dateIso)) return 'Sin registros';
  const [y, m, d] = dateIso.slice(0, 10).split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('es-CO', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
  });
}

function formatNumericInput(raw: string, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

export const NutritionistPanelView: React.FC = () => {
  const { showToast, currentUserRole } = useApp();

  const [clients, setClients] = useState<NutritionistClientSummaryDto[]>([]);
  const [loadingClients, setLoadingClients] = useState<boolean>(true);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<PanelTab>('resumen');

  // Invite form
  const [isInviteOpen, setIsInviteOpen] = useState<boolean>(false);
  const [inviteEmail, setInviteEmail] = useState<string>('');
  const [inviteNote, setInviteNote] = useState<string>('');
  const [isInviting, setIsInviting] = useState<boolean>(false);

  // Selected client detail state
  const [overview, setOverview] = useState<ClientOverviewDto | null>(null);
  const [loadingOverview, setLoadingOverview] = useState<boolean>(false);
  const [logs, setLogs] = useState<ClientDailyLogDayDto[]>([]);
  const [loadingLogs, setLoadingLogs] = useState<boolean>(false);
  const [selectedDayFilter, setSelectedDayFilter] = useState<string>('all');
  const [onlyLoggedDays, setOnlyLoggedDays] = useState<boolean>(true);

  // Targets editor state (Base, Fuerza, Fondo + coach_note)
  const [baseCalories, setBaseCalories] = useState<string>('2300');
  const [baseProtein, setBaseProtein] = useState<string>('150');
  const [baseCarbs, setBaseCarbs] = useState<string>('250');
  const [baseFats, setBaseFats] = useState<string>('65');
  const [strengthCarbs, setStrengthCarbs] = useState<string>('280');
  const [strengthFats, setStrengthFats] = useState<string>('65');
  const [longRunCarbs, setLongRunCarbs] = useState<string>('340');
  const [longRunFats, setLongRunFats] = useState<string>('65');
  const [coachNoteDraft, setCoachNoteDraft] = useState<string>('');
  const [isSavingTargets, setIsSavingTargets] = useState<boolean>(false);

  const loadClients = useCallback(async () => {
    setLoadingClients(true);
    try {
      const list = await fetchNutritionistClients();
      setClients(list);
      setSelectedClientId(prev => {
        if (prev && list.some(c => c.clientId === prev && c.status === 'active')) {
          return prev;
        }
        const firstActive = list.find(c => c.status === 'active');
        return firstActive ? firstActive.clientId : null;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudieron cargar los clientes.';
      showToast(msg, 'warning');
    } finally {
      setLoadingClients(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (currentUserRole === 'nutritionist') {
      void loadClients();
    }
  }, [currentUserRole, loadClients]);

  const hydrateTargetsForm = useCallback((ov: ClientOverviewDto) => {
    setBaseCalories(String(ov.targets.base.calories));
    setBaseProtein(String(ov.targets.base.protein));
    setBaseCarbs(String(ov.targets.base.carbs));
    setBaseFats(String(ov.targets.base.fats));
    setStrengthCarbs(String(ov.targets.strength.carbs));
    setStrengthFats(String(ov.targets.strength.fats));
    setLongRunCarbs(String(ov.targets.longRun.carbs));
    setLongRunFats(String(ov.targets.longRun.fats));
    setCoachNoteDraft(ov.coachNote || '');
  }, []);

  const loadSelectedClientDetails = useCallback(
    async (clientId: string) => {
      setLoadingOverview(true);
      setLoadingLogs(true);
      setSelectedDayFilter('all');
      try {
        const [ov, logRes] = await Promise.all([
          fetchNutritionistClientOverview(clientId),
          fetchNutritionistClientLogs(clientId, 14),
        ]);
        setOverview(ov);
        hydrateTargetsForm(ov);
        setLogs(logRes.days);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo cargar el detalle del cliente.';
        showToast(msg, 'warning');
        setOverview(null);
        setLogs([]);
      } finally {
        setLoadingOverview(false);
        setLoadingLogs(false);
      }
    },
    [hydrateTargetsForm, showToast]
  );

  useEffect(() => {
    if (selectedClientId) {
      void loadSelectedClientDetails(selectedClientId);
    } else {
      setOverview(null);
      setLogs([]);
    }
  }, [selectedClientId, loadSelectedClientDetails]);

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = inviteEmail.trim();
    if (!email) {
      showToast('Ingresa el correo del cliente.', 'warning');
      return;
    }
    setIsInviting(true);
    try {
      const res = await inviteNutritionistClient(email, inviteNote);
      showToast(
        res.alreadyPending
          ? `Invitación actualizada para ${res.client.email}.`
          : `Invitación enviada a ${res.client.email}. El atleta debe aceptarla en sus Ajustes.`,
        'success'
      );
      setInviteEmail('');
      setInviteNote('');
      setIsInviteOpen(false);
      await loadClients();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo enviar la invitación.';
      showToast(msg, 'warning');
    } finally {
      setIsInviting(false);
    }
  };

  const liveMacroPreview = useMemo(() => {
    const p = formatNumericInput(baseProtein, 150);
    const bC = formatNumericInput(baseCarbs, 250);
    const bF = formatNumericInput(baseFats, 65);
    const bCal = formatNumericInput(baseCalories, p * 4 + bC * 4 + bF * 9);

    const sC = formatNumericInput(strengthCarbs, bC);
    const sF = formatNumericInput(strengthFats, bF);
    const sCal = Math.max(500, bCal + (sC - bC) * 4 + (sF - bF) * 9);

    const rC = formatNumericInput(longRunCarbs, bC);
    const rF = formatNumericInput(longRunFats, bF);
    const rCal = Math.max(500, bCal + (rC - bC) * 4 + (rF - bF) * 9);

    return {
      baseFromMacros: p * 4 + bC * 4 + bF * 9,
      strengthKcal: sCal,
      strengthCarbsDelta: sC - bC,
      strengthFatsDelta: sF - bF,
      longRunKcal: rCal,
      longRunCarbsDelta: rC - bC,
      longRunFatsDelta: rF - bF,
    };
  }, [baseCalories, baseProtein, baseCarbs, baseFats, strengthCarbs, strengthFats, longRunCarbs, longRunFats]);

  const handleSaveTargets = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClientId) return;

    const payload = {
      base: {
        calories: formatNumericInput(baseCalories, 2300),
        protein: formatNumericInput(baseProtein, 150),
        carbs: formatNumericInput(baseCarbs, 250),
        fats: formatNumericInput(baseFats, 65),
      },
      strength: {
        carbs: formatNumericInput(strengthCarbs, 280),
        fats: formatNumericInput(strengthFats, 65),
      },
      longRun: {
        carbs: formatNumericInput(longRunCarbs, 340),
        fats: formatNumericInput(longRunFats, 65),
      },
      coachNote: coachNoteDraft.trim(),
    };

    setIsSavingTargets(true);
    try {
      await updateNutritionistClientTargets(selectedClientId, payload);
      showToast('Metas nutricionales y nota actualizadas para el atleta.', 'success');
      await Promise.all([loadSelectedClientDetails(selectedClientId), loadClients()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudieron guardar las metas.';
      showToast(msg, 'warning');
    } finally {
      setIsSavingTargets(false);
    }
  };

  const filteredLogDays = useMemo(() => {
    let items = logs;
    if (selectedDayFilter !== 'all') {
      items = items.filter(d => d.date === selectedDayFilter);
    } else if (onlyLoggedDays) {
      items = items.filter(d => d.meals.length > 0 || d.waterLiters > 0 || d.fastingDeclared);
    }
    return items;
  }, [logs, selectedDayFilter, onlyLoggedDays]);

  const activeClientsCount = useMemo(
    () => clients.filter(c => c.status === 'active').length,
    [clients]
  );
  const pendingClientsCount = useMemo(
    () => clients.filter(c => c.status === 'pending').length,
    [clients]
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-7 flex flex-col gap-5">
      {/* Top Bar */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-outline-variant/80">
        <div>
          <h1 className="font-headline-sm text-xl sm:text-2xl font-bold text-on-surface tracking-tight">
            Panel de Nutricionista
          </h1>
          <p className="text-xs sm:text-sm text-on-surface-variant mt-0.5 tabular-nums">
            {activeClientsCount} clientes activos · {pendingClientsCount} invitaciones pendientes
          </p>
        </div>

        <button
          type="button"
          onClick={() => setIsInviteOpen(prev => !prev)}
          className="min-h-[42px] px-4 py-2 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer self-start sm:self-auto"
        >
          <span className="material-symbols-outlined text-base">person_add</span>
          <span>{isInviteOpen ? 'Cerrar invitación' : 'Invitar cliente'}</span>
        </button>
      </header>

      {/* Invite Client Panel */}
      {isInviteOpen && (
        <form
          onSubmit={handleInviteSubmit}
          className="bg-surface-container-lowest rounded-2xl border border-outline-variant/80 p-4 sm:p-5 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-on-surface">Invitar cliente por correo</h2>
              <p className="text-xs text-on-surface-variant">
                El atleta recibirá la solicitud en Ajustes → Mi Nutricionista y debe aceptarla antes de compartir datos.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-5">
              <label htmlFor="nutri-invite-email" className="block text-xs font-semibold text-on-surface-variant mb-1">
                Correo electrónico del atleta
              </label>
              <input
                id="nutri-invite-email"
                type="email"
                required
                placeholder="atleta@correo.com"
                value={inviteEmail}
                onChange={e => setInviteEmail(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-surface-container-low/60 border border-outline-variant text-sm text-on-surface focus:outline-none focus:border-primary"
              />
            </div>

            <div className="md:col-span-5">
              <label htmlFor="nutri-invite-note" className="block text-xs font-semibold text-on-surface-variant mb-1">
                Nota inicial opcional
              </label>
              <input
                id="nutri-invite-note"
                type="text"
                maxLength={600}
                placeholder="Ej. Seguimiento nutricional fase de volumen"
                value={inviteNote}
                onChange={e => setInviteNote(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-surface-container-low/60 border border-outline-variant text-sm text-on-surface focus:outline-none focus:border-primary"
              />
            </div>

            <div className="md:col-span-2 flex items-end">
              <button
                type="submit"
                disabled={isInviting}
                className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
              >
                {isInviting ? 'Enviando…' : 'Enviar invitación'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
        {/* Client Directory */}
        <aside className="md:col-span-4 lg:col-span-3 bg-surface-container-lowest rounded-2xl border border-outline-variant/80 overflow-hidden">
          <div className="px-4 py-3 border-b border-outline-variant/80 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-on-surface-variant">
              Clientes
            </span>
            <button
              type="button"
              onClick={() => void loadClients()}
              className="text-xs font-semibold text-primary hover:underline cursor-pointer"
            >
              Actualizar
            </button>
          </div>

          {loadingClients ? (
            <div className="p-5 text-xs text-on-surface-variant">Cargando clientes…</div>
          ) : clients.length === 0 ? (
            <div className="p-5 text-xs text-on-surface-variant leading-relaxed">
              Aún no tienes clientes vinculados. Usa &ldquo;Invitar cliente&rdquo; con el correo de un atleta registrado en VigorCore.
            </div>
          ) : (
            <div className="divide-y divide-outline-variant/70">
              {clients.map(client => {
                const isSelected = client.clientId === selectedClientId;
                const isActive = client.status === 'active';
                return (
                  <button
                    key={client.linkId}
                    type="button"
                    disabled={!isActive}
                    onClick={() => isActive && setSelectedClientId(client.clientId)}
                    className={`w-full px-4 py-3.5 text-left transition-colors flex flex-col gap-1 ${
                      !isActive
                        ? 'opacity-70 cursor-default bg-surface-container-low/30'
                        : isSelected
                          ? 'bg-primary/8 border-l-2 border-l-primary cursor-pointer'
                          : 'hover:bg-surface-container-low/50 cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-on-surface truncate">
                        {client.displayName}
                      </span>
                      {isActive ? (
                        <span className="text-[11px] font-semibold text-primary tabular-nums shrink-0">
                          {client.compliance7d?.adherencePct !== null &&
                          client.compliance7d?.adherencePct !== undefined
                            ? `${client.compliance7d.adherencePct}% adh.`
                            : 'Activo'}
                        </span>
                      ) : (
                        <span className="text-[11px] font-medium text-on-surface-variant shrink-0">
                          Pendiente
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-on-surface-variant truncate">{client.email}</span>
                    {isActive ? (
                      <span className="text-[11px] text-on-surface-variant tabular-nums">
                        Último registro: {formatShortDate(client.lastLogDate)}
                      </span>
                    ) : (
                      <span className="text-[11px] text-on-surface-variant">
                        Esperando aceptación del atleta
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        {/* Client Detail 3-Tab Workspace */}
        <section className="md:col-span-8 lg:col-span-9 bg-surface-container-lowest rounded-2xl border border-outline-variant/80 overflow-hidden">
          {!selectedClientId ? (
            <div className="p-8 text-center">
              <p className="text-sm font-semibold text-on-surface">
                Selecciona un cliente activo
              </p>
              <p className="text-xs text-on-surface-variant mt-1">
                Solo puedes ver métricas y ajustar metas de clientes que hayan aceptado tu invitación.
              </p>
            </div>
          ) : loadingOverview && !overview ? (
            <div className="p-8 text-center text-xs text-on-surface-variant">
              Cargando expediente nutricional…
            </div>
          ) : overview ? (
            <div className="flex flex-col">
              {/* Client Header + 3 Tabs */}
              <div className="px-5 pt-4 pb-0 border-b border-outline-variant/80 flex flex-col gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-bold text-on-surface truncate">
                      {overview.client.displayName}
                    </h2>
                    <p className="text-xs text-on-surface-variant truncate tabular-nums">
                      {overview.client.email}
                      {overview.client.weightKg ? ` · ${overview.client.weightKg} kg` : ''}
                      {overview.client.tdee ? ` · TDEE ~${overview.client.tdee} kcal` : ''}
                    </p>
                  </div>
                  <span className="text-xs font-mono font-semibold text-on-surface-variant tabular-nums">
                    Meta Base: {overview.targets.base.calories} kcal · {overview.targets.base.protein}P /{' '}
                    {overview.targets.base.carbs}C / {overview.targets.base.fats}G
                  </span>
                </div>

                {/* 3 Tabs */}
                <div role="tablist" aria-label="Secciones del cliente" className="flex items-center gap-1 overflow-x-auto">
                  {(
                    [
                      { id: 'resumen', label: 'Resumen' },
                      { id: 'metas', label: 'Metas' },
                      { id: 'diario', label: 'Diario / Alimentos' },
                    ] as const
                  ).map(tab => {
                    const active = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setActiveTab(tab.id)}
                        className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'border-primary text-primary'
                            : 'border-transparent text-on-surface-variant hover:text-on-surface'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* TAB 1: RESUMEN (SOLO LECTURA) */}
              {activeTab === 'resumen' && (
                <div className="p-5 flex flex-col gap-5">
                  {/* Top Metric Row */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="p-3.5 rounded-xl bg-surface-container-low/50 border border-outline-variant/70">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant">
                        Peso promedio
                      </span>
                      <div className="mt-1 flex items-baseline gap-2">
                        <span className="font-mono text-xl font-bold text-on-surface tabular-nums">
                          {overview.weightSummary.avgWeight7dKg ??
                            overview.weightSummary.latestWeightKg ??
                            '—'}{' '}
                          <span className="text-xs font-normal text-on-surface-variant">kg</span>
                        </span>
                      </div>
                      <span className="text-[11px] text-on-surface-variant tabular-nums block mt-0.5">
                        14d:{' '}
                        {overview.weightSummary.avgWeight14dKg !== null
                          ? `${overview.weightSummary.avgWeight14dKg} kg`
                          : '—'}{' '}
                        {overview.weightSummary.weightDelta14dKg !== null
                          ? `(${overview.weightSummary.weightDelta14dKg > 0 ? '+' : ''}${overview.weightSummary.weightDelta14dKg} kg)`
                          : ''}
                      </span>
                    </div>

                    <div className="p-3.5 rounded-xl bg-surface-container-low/50 border border-outline-variant/70">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant">
                        Cumplimiento 7d
                      </span>
                      <div className="mt-1 font-mono text-xl font-bold text-on-surface tabular-nums">
                        {overview.compliance7d.calorieCompliancePct !== null
                          ? `${overview.compliance7d.calorieCompliancePct}%`
                          : '—'}
                      </div>
                      <span className="text-[11px] text-on-surface-variant tabular-nums block mt-0.5">
                        {overview.compliance7d.loggedDays}/7 días · prom. {overview.compliance7d.avgCalories} kcal
                      </span>
                    </div>

                    <div className="p-3.5 rounded-xl bg-surface-container-low/50 border border-outline-variant/70">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant">
                        Cumplimiento 14d
                      </span>
                      <div className="mt-1 font-mono text-xl font-bold text-on-surface tabular-nums">
                        {overview.compliance14d.calorieCompliancePct !== null
                          ? `${overview.compliance14d.calorieCompliancePct}%`
                          : '—'}
                      </div>
                      <span className="text-[11px] text-on-surface-variant tabular-nums block mt-0.5">
                        Proteína: {overview.compliance14d.proteinCompliancePct ?? '—'}% ·{' '}
                        {overview.compliance14d.avgProteinG} g/día
                      </span>
                    </div>

                    <div className="p-3.5 rounded-xl bg-surface-container-low/50 border border-outline-variant/70">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant">
                        Hidratación 14d
                      </span>
                      <div className="mt-1 font-mono text-xl font-bold text-on-surface tabular-nums">
                        {overview.compliance14d.avgWaterLiters.toFixed(1)}{' '}
                        <span className="text-xs font-normal text-on-surface-variant">L/día</span>
                      </div>
                      <span className="text-[11px] text-on-surface-variant tabular-nums block mt-0.5">
                        Adherencia: {overview.compliance14d.hydrationCompliancePct ?? '—'}% (meta{' '}
                        {overview.targets.dailyWaterLiters} L)
                      </span>
                    </div>
                  </div>

                  {/* Active Profiles: Base / Fuerza / Fondo + Day Distribution */}
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                    {(
                      [
                        {
                          title: 'Día Base',
                          count: overview.compliance14d.dayTypes.base,
                          data: overview.targets.base,
                        },
                        {
                          title: 'Día Fuerza',
                          count: overview.compliance14d.dayTypes.strength,
                          data: overview.targets.strength,
                        },
                        {
                          title: 'Día Fondo',
                          count: overview.compliance14d.dayTypes.long_run,
                          data: overview.targets.longRun,
                        },
                      ] as const
                    ).map(profile => (
                      <div
                        key={profile.title}
                        className="p-4 rounded-xl border border-outline-variant/80 flex flex-col gap-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-on-surface">{profile.title}</span>
                          <span className="text-[11px] text-on-surface-variant tabular-nums">
                            {profile.count} días (14d)
                          </span>
                        </div>
                        <div className="font-mono text-base font-bold text-on-surface tabular-nums">
                          {profile.data.calories} kcal
                        </div>
                        <div className="text-xs font-mono text-on-surface-variant tabular-nums">
                          P {profile.data.protein}g · C {profile.data.carbs}g · G {profile.data.fats}g
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* 14d Breakdown Table */}
                  <div className="rounded-xl border border-outline-variant/80 overflow-hidden">
                    <div className="px-4 py-2.5 bg-surface-container-low/50 border-b border-outline-variant/80 flex items-center justify-between">
                      <span className="text-xs font-bold text-on-surface">
                        Últimos 14 días (solo lectura)
                      </span>
                      <span className="text-[11px] text-on-surface-variant tabular-nums">
                        Promedios 14d: {overview.compliance14d.avgCalories} kcal · P{' '}
                        {overview.compliance14d.avgProteinG}g · C {overview.compliance14d.avgCarbsG}g · G{' '}
                        {overview.compliance14d.avgFatG}g
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-outline-variant/70 text-[11px] uppercase tracking-wider text-on-surface-variant">
                            <th className="py-2.5 px-4 font-semibold">Fecha</th>
                            <th className="py-2.5 px-3 font-semibold">Tipo</th>
                            <th className="py-2.5 px-3 font-semibold text-right">Calorías</th>
                            <th className="py-2.5 px-3 font-semibold text-right">P / C / G</th>
                            <th className="py-2.5 px-4 font-semibold text-right">Agua</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-outline-variant/60 text-xs tabular-nums">
                          {overview.dailyBreakdown.map(row => (
                            <tr key={row.date} className="hover:bg-surface-container-low/40">
                              <td className="py-2.5 px-4 font-medium text-on-surface whitespace-nowrap">
                                {formatShortDate(row.date)}
                              </td>
                              <td className="py-2.5 px-3 text-on-surface-variant">
                                {DAY_TYPE_LABELS[row.dayType]}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono text-on-surface whitespace-nowrap">
                                {row.fastingDeclared && row.mealsCount === 0
                                  ? 'Ayuno'
                                  : row.mealsCount > 0
                                    ? `${row.kcal} / ${row.targetCalories}`
                                    : '—'}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono text-on-surface-variant whitespace-nowrap">
                                {row.mealsCount > 0
                                  ? `${row.protein} / ${row.carbs} / ${row.fat} g`
                                  : '—'}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono text-on-surface-variant whitespace-nowrap">
                                {row.waterLiters > 0 ? `${row.waterLiters.toFixed(1)} L` : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: METAS (ESCRITURA CONTROLADA) */}
              {activeTab === 'metas' && (
                <form onSubmit={handleSaveTargets} className="p-5 flex flex-col gap-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-outline-variant/70">
                    <div>
                      <h3 className="text-sm font-bold text-on-surface">
                        Prescripción de Calorías y Macros
                      </h3>
                      <p className="text-xs text-on-surface-variant">
                        Define las metas de Base, Fuerza y Fondo. El atleta las verá reflejadas automáticamente en su app.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setBaseCalories(String(liveMacroPreview.baseFromMacros))}
                      className="text-xs font-semibold text-primary hover:underline cursor-pointer self-start sm:self-auto tabular-nums"
                    >
                      Ajustar kcal Base a macros ({liveMacroPreview.baseFromMacros} kcal)
                    </button>
                  </div>

                  {/* Base Targets */}
                  <div className="p-4 rounded-xl border border-outline-variant/80 flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-on-surface">
                        1. Día Base (Referencia principal)
                      </span>
                      <span className="text-xs font-mono text-on-surface-variant tabular-nums">
                        Macros sumados: {liveMacroPreview.baseFromMacros} kcal
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div>
                        <label htmlFor="meta-base-kcal" className="block text-xs font-medium text-on-surface-variant mb-1">
                          Calorías (kcal)
                        </label>
                        <input
                          id="meta-base-kcal"
                          type="number"
                          min={800}
                          max={8000}
                          value={baseCalories}
                          onChange={e => setBaseCalories(e.target.value)}
                          className="w-full min-h-[42px] px-3 rounded-xl bg-surface-container-low/60 border border-outline-variant font-mono text-sm font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                        />
                      </div>
                      <div>
                        <label htmlFor="meta-base-p" className="block text-xs font-medium text-on-surface-variant mb-1">
                          Proteína (g)
                        </label>
                        <input
                          id="meta-base-p"
                          type="number"
                          min={20}
                          max={500}
                          value={baseProtein}
                          onChange={e => setBaseProtein(e.target.value)}
                          className="w-full min-h-[42px] px-3 rounded-xl bg-surface-container-low/60 border border-outline-variant font-mono text-sm font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                        />
                      </div>
                      <div>
                        <label htmlFor="meta-base-c" className="block text-xs font-medium text-on-surface-variant mb-1">
                          Carbohidratos (g)
                        </label>
                        <input
                          id="meta-base-c"
                          type="number"
                          min={0}
                          max={1200}
                          value={baseCarbs}
                          onChange={e => setBaseCarbs(e.target.value)}
                          className="w-full min-h-[42px] px-3 rounded-xl bg-surface-container-low/60 border border-outline-variant font-mono text-sm font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                        />
                      </div>
                      <div>
                        <label htmlFor="meta-base-g" className="block text-xs font-medium text-on-surface-variant mb-1">
                          Grasas (g)
                        </label>
                        <input
                          id="meta-base-g"
                          type="number"
                          min={10}
                          max={350}
                          value={baseFats}
                          onChange={e => setBaseFats(e.target.value)}
                          className="w-full min-h-[42px] px-3 rounded-xl bg-surface-container-low/60 border border-outline-variant font-mono text-sm font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Fuerza & Fondo */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Fuerza */}
                    <div className="p-4 rounded-xl border border-outline-variant/80 flex flex-col gap-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-on-surface">
                          2. Día Fuerza
                        </span>
                        <span className="font-mono text-xs font-bold text-primary tabular-nums">
                          {liveMacroPreview.strengthKcal} kcal
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label htmlFor="meta-str-c" className="block text-xs font-medium text-on-surface-variant mb-1">
                            Carbohidratos (g)
                          </label>
                          <input
                            id="meta-str-c"
                            type="number"
                            min={0}
                            max={1500}
                            value={strengthCarbs}
                            onChange={e => setStrengthCarbs(e.target.value)}
                            className="w-full min-h-[42px] px-3 rounded-xl bg-surface-container-low/60 border border-outline-variant font-mono text-sm font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                          />
                        </div>
                        <div>
                          <label htmlFor="meta-str-g" className="block text-xs font-medium text-on-surface-variant mb-1">
                            Grasas (g)
                          </label>
                          <input
                            id="meta-str-g"
                            type="number"
                            min={10}
                            max={450}
                            value={strengthFats}
                            onChange={e => setStrengthFats(e.target.value)}
                            className="w-full min-h-[42px] px-3 rounded-xl bg-surface-container-low/60 border border-outline-variant font-mono text-sm font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                          />
                        </div>
                      </div>

                      <p className="text-[11px] text-on-surface-variant tabular-nums">
                        Proteína fija ({baseProtein} g) · Delta vs Base:{' '}
                        {liveMacroPreview.strengthCarbsDelta >= 0 ? '+' : ''}
                        {liveMacroPreview.strengthCarbsDelta}g C /{' '}
                        {liveMacroPreview.strengthFatsDelta >= 0 ? '+' : ''}
                        {liveMacroPreview.strengthFatsDelta}g G
                      </p>
                    </div>

                    {/* Fondo */}
                    <div className="p-4 rounded-xl border border-outline-variant/80 flex flex-col gap-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-on-surface">
                          3. Día Fondo
                        </span>
                        <span className="font-mono text-xs font-bold text-primary tabular-nums">
                          {liveMacroPreview.longRunKcal} kcal
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label htmlFor="meta-run-c" className="block text-xs font-medium text-on-surface-variant mb-1">
                            Carbohidratos (g)
                          </label>
                          <input
                            id="meta-run-c"
                            type="number"
                            min={0}
                            max={1500}
                            value={longRunCarbs}
                            onChange={e => setLongRunCarbs(e.target.value)}
                            className="w-full min-h-[42px] px-3 rounded-xl bg-surface-container-low/60 border border-outline-variant font-mono text-sm font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                          />
                        </div>
                        <div>
                          <label htmlFor="meta-run-g" className="block text-xs font-medium text-on-surface-variant mb-1">
                            Grasas (g)
                          </label>
                          <input
                            id="meta-run-g"
                            type="number"
                            min={10}
                            max={450}
                            value={longRunFats}
                            onChange={e => setLongRunFats(e.target.value)}
                            className="w-full min-h-[42px] px-3 rounded-xl bg-surface-container-low/60 border border-outline-variant font-mono text-sm font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                          />
                        </div>
                      </div>

                      <p className="text-[11px] text-on-surface-variant tabular-nums">
                        Proteína fija ({baseProtein} g) · Delta vs Base:{' '}
                        {liveMacroPreview.longRunCarbsDelta >= 0 ? '+' : ''}
                        {liveMacroPreview.longRunCarbsDelta}g C /{' '}
                        {liveMacroPreview.longRunFatsDelta >= 0 ? '+' : ''}
                        {liveMacroPreview.longRunFatsDelta}g G
                      </p>
                    </div>
                  </div>

                  {/* Coach Note */}
                  <div>
                    <label htmlFor="meta-coach-note" className="block text-xs font-bold text-on-surface mb-1.5">
                      Nota breve para el cliente (visible en Ajustes → Mi Nutricionista)
                    </label>
                    <textarea
                      id="meta-coach-note"
                      rows={3}
                      maxLength={600}
                      placeholder="Ej. Prioriza 35 g de proteína en el desayuno y carga de carbohidratos el sábado antes del fondo."
                      value={coachNoteDraft}
                      onChange={e => setCoachNoteDraft(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-low/60 border border-outline-variant text-sm text-on-surface focus:outline-none focus:border-primary"
                    />
                    <span className="text-[11px] text-on-surface-variant tabular-nums block mt-1 text-right">
                      {coachNoteDraft.length}/600
                    </span>
                  </div>

                  <div className="flex items-center justify-end gap-3 pt-2 border-t border-outline-variant/70">
                    <button
                      type="submit"
                      disabled={isSavingTargets}
                      className="min-h-[44px] px-6 py-2.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {isSavingTargets ? 'Guardando cambios…' : 'Guardar metas y nota'}
                    </button>
                  </div>
                </form>
              )}

              {/* TAB 3: DIARIO / ALIMENTOS (SOLO LECTURA) */}
              {activeTab === 'diario' && (
                <div className="p-5 flex flex-col gap-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-outline-variant/70">
                    <div>
                      <h3 className="text-sm font-bold text-on-surface">
                        Diario semanal de comidas (14 días · solo lectura)
                      </h3>
                      <p className="text-xs text-on-surface-variant">
                        Detalle de alimentos registrados (crudo/cocido, gramaje y macros por toma).
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Filtrar por día"
                        value={selectedDayFilter}
                        onChange={e => setSelectedDayFilter(e.target.value)}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-surface-container-low border border-outline-variant text-xs font-medium text-on-surface focus:outline-none focus:border-primary"
                      >
                        <option value="all">Todos los días (14d)</option>
                        {logs.map(d => (
                          <option key={d.date} value={d.date}>
                            {formatShortDate(d.date)} ({d.meals.length})
                          </option>
                        ))}
                      </select>

                      {selectedDayFilter === 'all' && (
                        <label className="flex items-center gap-1.5 text-xs text-on-surface-variant cursor-pointer px-2">
                          <input
                            type="checkbox"
                            checked={onlyLoggedDays}
                            onChange={e => setOnlyLoggedDays(e.target.checked)}
                            className="accent-primary"
                          />
                          <span>Solo días con registro</span>
                        </label>
                      )}
                    </div>
                  </div>

                  {loadingLogs ? (
                    <div className="py-8 text-center text-xs text-on-surface-variant">
                      Cargando diario de comidas…
                    </div>
                  ) : filteredLogDays.length === 0 ? (
                    <div className="py-8 text-center text-xs text-on-surface-variant">
                      No hay registros de comidas en el filtro seleccionado.
                    </div>
                  ) : (
                    <div className="flex flex-col gap-4">
                      {filteredLogDays.map(day => (
                        <div
                          key={day.date}
                          className="rounded-xl border border-outline-variant/80 overflow-hidden"
                        >
                          <div className="px-4 py-2.5 bg-surface-container-low/50 border-b border-outline-variant/70 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                              <span className="text-xs font-bold text-on-surface">
                                {formatShortDate(day.date)}
                              </span>
                              <span className="text-[11px] text-on-surface-variant">
                                · {DAY_TYPE_LABELS[day.dayType]}
                              </span>
                              {day.fastingDeclared && (
                                <span className="text-[11px] font-semibold text-primary">
                                  · Ayuno declarado
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-3 text-xs font-mono text-on-surface tabular-nums">
                              <span>
                                <strong>{day.totals.calories}</strong> kcal
                              </span>
                              <span className="text-on-surface-variant">
                                P {day.totals.protein}g · C {day.totals.carbs}g · G {day.totals.fats}g
                              </span>
                              <span className="text-on-surface-variant">
                                Agua {day.waterLiters.toFixed(1)} L
                              </span>
                            </div>
                          </div>

                          {day.meals.length === 0 ? (
                            <div className="px-4 py-3 text-xs text-on-surface-variant">
                              {day.fastingDeclared
                                ? 'Día marcado como ayuno consciente sin comidas registradas.'
                                : 'Sin comidas registradas este día.'}
                            </div>
                          ) : (
                            <div className="divide-y divide-outline-variant/60">
                              {day.meals.map(meal => (
                                <div
                                  key={meal.id}
                                  className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2">
                                      <span className="text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant">
                                        {MOMENT_LABELS[meal.moment] ?? meal.moment}
                                      </span>
                                      <span className="text-xs font-semibold text-on-surface truncate">
                                        {meal.title}
                                      </span>
                                    </div>
                                    <p className="text-xs text-on-surface-variant truncate mt-0.5">
                                      {meal.description || meal.portion}
                                      {meal.grams ? ` (${meal.grams} g)` : ''} · {meal.source}
                                    </p>
                                  </div>

                                  <div className="font-mono text-xs text-on-surface-variant tabular-nums shrink-0">
                                    <strong className="text-on-surface">{meal.calories} kcal</strong> ·{' '}
                                    {meal.protein}P / {meal.carbs}C / {meal.fats}G
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
};
