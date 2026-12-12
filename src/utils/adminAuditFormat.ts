/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Admin Audit Log Localization, Categorization & Safe CSV Export Utilities
 */

import type { AdminAuditLog, AdminAuditQuickFilter, UserRole } from '../types/admin';

export interface TranslatedAuditEvent {
  label: string;
  category: Exclude<AdminAuditQuickFilter, 'all'>;
  tone: 'neutral' | 'primary' | 'warning' | 'danger' | 'success';
  detailSummary: string;
}

const ROLE_LABELS: Record<string, string> = {
  athlete: 'Atleta',
  admin: 'Administrador',
  superadmin: 'Superadministrador',
  system: 'Sistema',
};

export function formatRoleLabel(role: UserRole | string): string {
  return ROLE_LABELS[role] ?? role;
}

export function formatDateTimeEs(iso?: string): string {
  if (!iso) return 'Sin registro';
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Date(parsed).toLocaleString('es-CO', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function translateAuditLog(log: AdminAuditLog): TranslatedAuditEvent {
  const after = (log.changes?.after ?? {}) as Record<string, unknown>;
  const before = (log.changes?.before ?? {}) as Record<string, unknown>;

  switch (log.action) {
    case 'user_login':
      return {
        label: 'Inicio de sesión',
        category: 'access',
        tone: 'neutral',
        detailSummary: log.reason || 'Acceso autenticado con sesión firmada.',
      };
    case 'password_changed':
      return {
        label: 'Contraseña actualizada',
        category: 'access',
        tone: 'primary',
        detailSummary: log.reason || 'El usuario actualizó su contraseña.',
      };
    case 'password_reset_requested':
      return {
        label: 'Restablecimiento solicitado',
        category: 'access',
        tone: 'warning',
        detailSummary: `Envío de recuperación para ${log.targetEmail || log.targetUid || 'usuario'}.`,
      };
    case 'sessions_revoked':
      return {
        label: 'Sesiones revocadas',
        category: 'security',
        tone: 'warning',
        detailSummary:
          after.sessionEpoch !== undefined
            ? `Epoch incrementado a v${String(after.sessionEpoch)} (${log.reason || 'revocación global'}).`
            : log.reason || 'Revocación global de sesiones activas.',
      };
    case 'invitation_created':
    case 'user_invited':
      return {
        label: 'Invitación emitida',
        category: 'invitations',
        tone: 'primary',
        detailSummary: after.targetRole
          ? `Rol invitado: ${formatRoleLabel(String(after.targetRole))}`
          : log.reason || 'Enlace criptográfico de activación generado.',
      };
    case 'invitation_redeemed':
      return {
        label: 'Invitación activada',
        category: 'invitations',
        tone: 'success',
        detailSummary: after.role
          ? `Cuenta activada con rol ${formatRoleLabel(String(after.role))}.`
          : 'El usuario completó la activación de su invitación.',
      };
    case 'invitation_revoked':
      return {
        label: 'Invitación revocada',
        category: 'invitations',
        tone: 'danger',
        detailSummary: log.reason || 'El enlace de invitación fue anulado.',
      };
    case 'role_changed':
    case 'role_updated':
      return {
        label: 'Cambio de rol RBAC',
        category: 'security',
        tone: 'primary',
        detailSummary:
          before.role && after.role
            ? `${formatRoleLabel(String(before.role))} → ${formatRoleLabel(String(after.role))}`
            : log.reason || 'Actualización de privilegios RBAC.',
      };
    case 'account_suspended':
      return {
        label: 'Cuenta suspendida',
        category: 'security',
        tone: 'danger',
        detailSummary: log.reason || 'Acceso bloqueado y sesiones invalidadas.',
      };
    case 'account_reactivated':
      return {
        label: 'Cuenta reactivada',
        category: 'security',
        tone: 'success',
        detailSummary: log.reason || 'Acceso restaurado por administración.',
      };
    case 'superadmin_bootstrapped':
    case 'superadmin_bootstrapped_offline':
    case 'superadmin_bootstrap_recovered_offline':
      return {
        label: 'Inicialización de Superadmin',
        category: 'security',
        tone: 'primary',
        detailSummary: log.reason || 'Aprovisionamiento inicial de superadministrador.',
      };
    case 'access_denied':
      return {
        label: 'Acceso denegado',
        category: 'access',
        tone: 'danger',
        detailSummary: log.reason || 'Intento bloqueado por política de seguridad.',
      };
    case 'global_exercise_created':
      return {
        label: 'Ejercicio global creado',
        category: 'security',
        tone: 'success',
        detailSummary: log.reason || 'Nuevo ejercicio añadido al catálogo oficial.',
      };
    case 'global_exercise_updated':
      return {
        label: 'Ejercicio global editado',
        category: 'security',
        tone: 'primary',
        detailSummary: log.reason || 'Ejercicio del catálogo oficial actualizado.',
      };
    case 'global_exercise_deleted':
      return {
        label: 'Ejercicio global eliminado',
        category: 'security',
        tone: 'warning',
        detailSummary: log.reason || 'Ejercicio retirado del catálogo oficial.',
      };
    case 'global_exercises_imported':
      return {
        label: 'Importación masiva de ejercicios',
        category: 'security',
        tone: 'primary',
        detailSummary: log.reason || 'Lote JSON importado al catálogo global de ejercicios.',
      };
    default:
      return {
        label: String(log.action).replace(/_/g, ' '),
        category: 'security',
        tone: 'neutral',
        detailSummary: log.reason || 'Evento administrativo registrado.',
      };
  }
}

export function matchesAuditQuickFilter(
  log: AdminAuditLog,
  filter: AdminAuditQuickFilter
): boolean {
  if (filter === 'all') return true;
  return translateAuditLog(log).category === filter;
}

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, \t, \r) and escapes quotes.
 */
export function sanitizeCsvCell(raw: unknown): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  const formulaSafe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  const escaped = formulaSafe.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function downloadAdminCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<unknown>>
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const lines = [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map(row => row.map(sanitizeCsvCell).join(',')),
  ];
  const csvContent = `\uFEFF${lines.join('\r\n')}`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
