/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore v1.7 — Discreet Athlete Settings Card: "Mi Nutricionista"
 * Allows athletes to view/accept pending invites, read coachNote, or revoke access in 1 click.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import {
  fetchMyNutritionist,
  respondToNutritionistInvite,
  type ClientNutritionistStatusDto,
} from '../../services/nutritionistApi';

export const ClientNutritionistCard: React.FC = () => {
  const { isAuthenticated, isDemoMode, showToast } = useApp();
  const [status, setStatus] = useState<ClientNutritionistStatusDto>({
    active: null,
    pendingInvites: [],
  });
  const [isLoading, setIsLoading] = useState(false);
  const [busyLinkId, setBusyLinkId] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    if (!isAuthenticated || isDemoMode) return;
    setIsLoading(true);
    try {
      const data = await fetchMyNutritionist();
      setStatus(data);
    } catch {
      // Discreet fallback: keep empty state without disturbing athlete settings
    } finally {
      setIsLoading(false);
    }
  }, [isAuthenticated, isDemoMode]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleRespond = async (linkId: string, action: 'accept' | 'revoke') => {
    setBusyLinkId(linkId);
    try {
      await respondToNutritionistInvite({ linkId, action });
      await loadStatus();
      showToast(
        action === 'accept'
          ? 'Nutricionista vinculado correctamente. Ahora puede ver tu seguimiento y ajustar tus metas.'
          : 'Acceso revocado. Tu nutricionista ya no puede ver ni editar tus datos.',
        action === 'accept' ? 'success' : 'info'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo actualizar el vínculo.';
      showToast(msg, 'warning');
    } finally {
      setBusyLinkId(null);
    }
  };

  if (!isAuthenticated || isDemoMode) {
    return null;
  }

  const hasActive = Boolean(status.active);
  const hasPending = status.pendingInvites.length > 0;

  return (
    <section
      aria-labelledby="mi-nutricionista-heading"
      className="bg-surface-container-lowest rounded-2xl border border-outline-variant/80 divide-y divide-outline-variant/70 overflow-hidden"
    >
      <div className="px-5 py-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id="mi-nutricionista-heading" className="text-sm font-bold text-on-surface">
            Mi Nutricionista
          </h2>
          <p className="text-xs text-on-surface-variant mt-0.5">
            {hasActive
              ? 'Acceso autorizado a tu diario de comidas, biometría y ajuste de metas.'
              : hasPending
                ? 'Tienes una invitación pendiente para vincular tu seguimiento.'
                : 'Opcional · Si un nutricionista te invita por correo, podrás aceptar o revocar acceso aquí.'}
          </p>
        </div>
        {isLoading && (
          <span className="text-[11px] text-on-surface-variant shrink-0">Actualizando…</span>
        )}
      </div>

      {hasPending &&
        status.pendingInvites.map(inv => {
          const isBusy = busyLinkId === inv.linkId;
          return (
            <div
              key={inv.linkId}
              className="px-5 py-4 bg-surface-container-low/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-primary">
                    Invitación pendiente
                  </span>
                </div>
                <p className="text-sm font-semibold text-on-surface truncate mt-0.5">
                  {inv.displayName}
                </p>
                <p className="text-xs text-on-surface-variant truncate">{inv.email}</p>
                {inv.coachNote && (
                  <p className="mt-2 text-xs text-on-surface bg-surface-container-lowest border border-outline-variant/70 rounded-xl px-3 py-2">
                    {inv.coachNote}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleRespond(inv.linkId, 'revoke')}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-outline-variant text-xs font-semibold text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low transition-colors disabled:opacity-50 cursor-pointer"
                >
                  Rechazar
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleRespond(inv.linkId, 'accept')}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {isBusy ? 'Procesando…' : 'Aceptar invitación'}
                </button>
              </div>
            </div>
          );
        })}

      {status.active && (
        <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="min-w-0 flex-1 flex flex-col gap-2">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant">
                Profesional vinculado
              </span>
              <p className="text-sm font-bold text-on-surface mt-0.5">
                {status.active.displayName}
              </p>
              <p className="text-xs text-on-surface-variant">{status.active.email}</p>
            </div>

            {status.active.coachNote ? (
              <div className="p-3 rounded-xl bg-surface-container-low/60 border border-outline-variant/70">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant block mb-1">
                  Nota de tu nutricionista
                </span>
                <p className="text-xs sm:text-sm text-on-surface whitespace-pre-wrap leading-relaxed">
                  {status.active.coachNote}
                </p>
              </div>
            ) : (
              <p className="text-xs text-on-surface-variant">Sin indicaciones adicionales por ahora.</p>
            )}
          </div>

          <button
            type="button"
            disabled={busyLinkId === status.active.linkId}
            onClick={() => handleRespond(status.active!.linkId, 'revoke')}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-error/40 text-error hover:bg-error-container/30 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer self-start shrink-0"
          >
            {busyLinkId === status.active.linkId ? 'Revocando…' : 'Revocar acceso'}
          </button>
        </div>
      )}
    </section>
  );
};
