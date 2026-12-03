/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — UserInspectorModal
 * Detailed administrative dossier slide-over for inspecting user identity,
 * legal consent, Neon DB entity counts, recent audit logs, and RBAC actions.
 */

import React, { useState } from 'react';
import type {
  AdminAuditLog,
  AdminUserEntityCounts,
  AdminUserSummary,
} from '../../types/admin';
import {
  formatDateTimeEs,
  formatRoleLabel,
  translateAuditLog,
} from '../../utils/adminAuditFormat';

interface UserInspectorModalProps {
  isOpen: boolean;
  loading: boolean;
  user: AdminUserSummary | null;
  entityCounts: AdminUserEntityCounts | null;
  recentLogs: AdminAuditLog[];
  currentUserId?: string;
  isSuperadmin: boolean;
  isActionSubmitting: boolean;
  onClose: () => void;
  onOpenRoleModal: () => void;
  onOpenStatusModal: () => void;
  onForceRevokeSessions: (uid: string) => Promise<void>;
  onRequestPasswordReset: (uid: string) => Promise<void>;
  onCopyUid: (uid: string) => void;
}

export const UserInspectorModal: React.FC<UserInspectorModalProps> = ({
  isOpen,
  loading,
  user,
  entityCounts,
  recentLogs,
  currentUserId,
  isSuperadmin,
  isActionSubmitting,
  onClose,
  onOpenRoleModal,
  onOpenStatusModal,
  onForceRevokeSessions,
  onRequestPasswordReset,
  onCopyUid,
}) => {
  const [confirmRevokeOpen, setConfirmRevokeOpen] = useState(false);

  if (!isOpen) return null;

  const isSelf = Boolean(user && currentUserId && user.uid === currentUserId);
  const targetIsProtectedSuperadmin = Boolean(user && user.role === 'superadmin' && !isSuperadmin);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="user-inspector-title"
    >
      <div
        className="fixed inset-0 bg-inverse-surface/40 backdrop-blur-xs transition-opacity"
        onClick={onClose}
      />
      <div className="relative w-full max-w-xl bg-surface-container-lowest h-full shadow-2xl z-10 flex flex-col overflow-y-auto border-l border-surface-container">
        {/* Sticky Header */}
        <div className="px-5 py-4 border-b border-surface-container flex items-center justify-between sticky top-0 bg-surface-container-lowest/95 backdrop-blur-sm z-10">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="material-symbols-outlined text-primary text-xl shrink-0">
              badge
            </span>
            <div className="min-w-0">
              <h2
                id="user-inspector-title"
                className="font-headline-sm text-base font-bold text-on-surface truncate"
              >
                Inspector de Usuario
              </h2>
              <p className="text-xs text-on-surface-variant truncate">
                Ficha administrativa, actividad y control de sesiones
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar inspector de usuario"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-on-surface-variant hover:bg-surface-container transition-colors cursor-pointer"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        <div className="p-5 flex flex-col gap-6 flex-1">
          {loading || !user ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-on-surface-variant">
              <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              <span className="text-xs">Cargando ficha administrativa...</span>
            </div>
          ) : (
            <>
              {/* Identity Header */}
              <div className="flex items-start gap-3.5 pb-5 border-b border-surface-container">
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.displayName}
                    className="w-12 h-12 rounded-xl object-cover shrink-0 border border-surface-container"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-surface-container flex items-center justify-center text-primary font-bold text-lg shrink-0">
                    {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base font-bold text-on-surface truncate">
                      {user.displayName || 'Sin nombre'}
                    </h3>
                    <span
                      className={`text-xs font-semibold shrink-0 ${
                        user.accountStatus === 'suspended'
                          ? 'text-error'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {user.accountStatus === 'suspended' ? 'Suspendida' : 'Activa'}
                    </span>
                  </div>
                  <p className="text-xs text-on-surface-variant font-mono truncate mt-0.5">
                    {user.email}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-xs text-on-surface-variant">
                    <span className="font-semibold text-on-surface">
                      Rol: {formatRoleLabel(user.role)}
                    </span>
                    <span>·</span>
                    <button
                      type="button"
                      onClick={() => onCopyUid(user.uid)}
                      className="inline-flex items-center gap-1 font-mono text-[11px] hover:text-primary transition-colors cursor-pointer"
                      title="Copiar UID"
                    >
                      <span>UID: {user.uid}</span>
                      <span className="material-symbols-outlined text-[13px]">content_copy</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Metadata & Legal Consent */}
              <section className="flex flex-col gap-2.5">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant">
                  Estado de Cuenta y Cumplimiento
                </h4>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5 p-4 rounded-xl bg-surface-container-low border border-surface-container text-xs">
                  <div>
                    <dt className="text-on-surface-variant">Fecha de registro</dt>
                    <dd className="font-medium text-on-surface tabular-nums mt-0.5">
                      {formatDateTimeEs(user.createdAt)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-on-surface-variant">Último acceso</dt>
                    <dd className="font-medium text-on-surface tabular-nums mt-0.5">
                      {formatDateTimeEs(user.lastSignInAt)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-on-surface-variant">Consentimiento legal</dt>
                    <dd className="font-medium mt-0.5 tabular-nums">
                      {user.acceptedTermsAt ? (
                        <span className="text-emerald-600 dark:text-emerald-400">
                          Aceptado · {formatDateTimeEs(user.acceptedTermsAt)}
                        </span>
                      ) : (
                        <span className="text-on-surface-variant">Sin marca registrada</span>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-on-surface-variant">Control de sesión y correo</dt>
                    <dd className="font-medium text-on-surface tabular-nums mt-0.5">
                      Epoch v{user.sessionEpoch ?? 1} ·{' '}
                      {user.emailVerified ? 'Correo verificado' : 'Correo pendiente'}
                    </dd>
                  </div>
                </dl>

                {user.accountStatus === 'suspended' && (
                  <div className="p-3.5 rounded-xl bg-error-container/15 border border-error/30 text-xs text-error">
                    <p className="font-semibold">Cuenta suspendida</p>
                    <p className="mt-0.5">
                      Motivo: {user.suspensionReason || 'No especificado'} ·{' '}
                      {formatDateTimeEs(user.suspendedAt)}
                    </p>
                  </div>
                )}
              </section>

              {/* Entity Counts in Neon DB */}
              <section className="flex flex-col gap-2.5">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant">
                  Actividad Registrada en Plataforma
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 border border-surface-container rounded-xl bg-surface-container-low divide-y sm:divide-y-0 sm:divide-x divide-surface-container overflow-hidden">
                  <div className="p-3.5">
                    <span className="text-[11px] text-on-surface-variant block">Rutinas</span>
                    <span className="text-xl font-bold text-on-surface tabular-nums mt-0.5 block">
                      {entityCounts?.routines ?? 0}
                    </span>
                  </div>
                  <div className="p-3.5">
                    <span className="text-[11px] text-on-surface-variant block">Entrenos</span>
                    <span className="text-xl font-bold text-on-surface tabular-nums mt-0.5 block">
                      {entityCounts?.executedWorkouts ?? 0}
                    </span>
                  </div>
                  <div className="p-3.5">
                    <span className="text-[11px] text-on-surface-variant block">Cardio / Run</span>
                    <span className="text-xl font-bold text-on-surface tabular-nums mt-0.5 block">
                      {entityCounts?.cardioSessions ?? 0}
                    </span>
                  </div>
                  <div className="p-3.5">
                    <span className="text-[11px] text-on-surface-variant block">
                      Registros diarios
                    </span>
                    <span className="text-xl font-bold text-on-surface tabular-nums mt-0.5 block">
                      {entityCounts?.dailyLogs ?? 0}
                    </span>
                    <span className="text-[10px] text-on-surface-variant tabular-nums">
                      {entityCounts?.mealLogs ?? 0} comidas
                    </span>
                  </div>
                </div>
              </section>

              {/* Quick Admin Actions */}
              <section className="flex flex-col gap-2.5">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant">
                  Acciones Administrativas
                </h4>
                <div className="flex flex-col gap-2">
                  {isSuperadmin && (
                    <button
                      type="button"
                      onClick={onOpenRoleModal}
                      disabled={isSelf || isActionSubmitting}
                      className="min-h-[44px] w-full px-3.5 py-2.5 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface font-medium text-xs flex items-center justify-between border border-surface-container transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5">
                        <span className="material-symbols-outlined text-primary text-lg">
                          admin_panel_settings
                        </span>
                        <span>Cambiar rol de usuario</span>
                      </span>
                      <span className="text-[11px] text-on-surface-variant">
                        {isSelf ? 'Bloqueado en tu cuenta' : formatRoleLabel(user.role)}
                      </span>
                    </button>
                  )}

                  {!confirmRevokeOpen ? (
                    <button
                      type="button"
                      onClick={() => setConfirmRevokeOpen(true)}
                      disabled={isSelf || targetIsProtectedSuperadmin || isActionSubmitting}
                      className="min-h-[44px] w-full px-3.5 py-2.5 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface font-medium text-xs flex items-center justify-between border border-surface-container transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5">
                        <span className="material-symbols-outlined text-amber-600 text-lg">
                          logout
                        </span>
                        <span>Forzar cierre de todas las sesiones</span>
                      </span>
                      <span className="text-[11px] text-on-surface-variant tabular-nums">
                        {isSelf
                          ? 'Tu sesión'
                          : targetIsProtectedSuperadmin
                            ? 'Solo superadmin'
                            : `Epoch v${user.sessionEpoch ?? 1}`}
                      </span>
                    </button>
                  ) : (
                    <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-col gap-2.5 text-xs">
                      <p className="text-on-surface font-medium">
                        ¿Revocar todas las sesiones activas de {user.displayName || user.email}? Se
                        incrementará su <span className="font-mono">sessionEpoch</span> y deberá
                        iniciar sesión nuevamente.
                      </p>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeOpen(false)}
                          className="min-h-[40px] px-3 py-1.5 rounded-lg bg-surface-container text-on-surface font-medium cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={isActionSubmitting}
                          onClick={async () => {
                            await onForceRevokeSessions(user.uid);
                            setConfirmRevokeOpen(false);
                          }}
                          className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                        >
                          {isActionSubmitting ? 'Revocando...' : 'Confirmar revocación'}
                        </button>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={onOpenStatusModal}
                    disabled={isSelf || targetIsProtectedSuperadmin || isActionSubmitting}
                    className={`min-h-[44px] w-full px-3.5 py-2.5 rounded-xl font-medium text-xs flex items-center justify-between border transition-colors disabled:opacity-50 cursor-pointer ${
                      user.accountStatus === 'suspended'
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15'
                        : 'bg-error-container/10 border-error/30 text-error hover:bg-error-container/20'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <span className="material-symbols-outlined text-lg">
                        {user.accountStatus === 'suspended' ? 'lock_open' : 'block'}
                      </span>
                      <span>
                        {user.accountStatus === 'suspended'
                          ? 'Reactivar cuenta'
                          : 'Suspender cuenta'}
                      </span>
                    </span>
                    <span className="text-[11px] opacity-80">
                      {isSelf
                        ? 'Bloqueado en tu cuenta'
                        : targetIsProtectedSuperadmin
                          ? 'Solo superadmin'
                          : 'Invalida sesiones'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onRequestPasswordReset(user.uid)}
                    disabled={isActionSubmitting}
                    className="min-h-[44px] w-full px-3.5 py-2.5 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface font-medium text-xs flex items-center justify-between border border-surface-container transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <span className="material-symbols-outlined text-on-surface-variant text-lg">
                        lock_reset
                      </span>
                      <span>Enviar restablecimiento de contraseña</span>
                    </span>
                    <span className="text-[11px] text-on-surface-variant">Auditoría</span>
                  </button>
                </div>
              </section>

              {/* Recent Audit History */}
              <section className="flex flex-col gap-2.5">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant">
                  Actividad de Seguridad Reciente
                </h4>
                <div className="rounded-xl bg-surface-container-low border border-surface-container divide-y divide-surface-container max-h-64 overflow-y-auto">
                  {recentLogs.length === 0 ? (
                    <p className="text-xs text-on-surface-variant text-center py-6 px-4">
                      Sin eventos de auditoría registrados para esta cuenta.
                    </p>
                  ) : (
                    recentLogs.map(log => {
                      const translated = translateAuditLog(log);
                      return (
                        <div key={log.eventId} className="p-3 text-xs flex flex-col gap-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-on-surface">
                              {translated.label}
                            </span>
                            <span className="text-[11px] text-on-surface-variant tabular-nums shrink-0">
                              {formatDateTimeEs(log.timestamp)}
                            </span>
                          </div>
                          <p className="text-on-surface-variant">{translated.detailSummary}</p>
                          <span className="text-[11px] text-on-surface-variant/80 font-mono">
                            Por: {log.actorEmail || log.actorUid} ({formatRoleLabel(log.actorRole)})
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
