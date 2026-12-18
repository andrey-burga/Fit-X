/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Incremento 7D: Gestión Profesional de Usuarios, Roles, Permisos,
 * Invitaciones y Auditoría Administrativa
 */

export type UserRole = 'athlete' | 'nutritionist' | 'admin' | 'superadmin';

export type FutureUserRole = UserRole | 'coach';

export type AccountAccessStatus =
  | 'active'
  | 'suspended'
  | 'pending'
  | 'disabled'
  | 'provisioning'
  | 'partially_completed'
  | 'pending_verification'
  | 'pending_invitation';

export interface AdminUserSummary {
  uid: string;
  email: string;
  normalizedEmail: string;
  displayName: string;
  avatarUrl?: string;
  role: UserRole;
  accountStatus: AccountAccessStatus;
  emailVerified: boolean;
  authProvider: 'google.com' | 'password' | 'demo';
  createdAt: string; // ISO
  lastSignInAt?: string; // ISO
  updatedAt: string; // ISO
  suspendedAt?: string;
  suspendedBy?: string;
  suspensionReason?: string;
  acceptedTermsAt?: string;
  sessionEpoch?: number;
  roleVersion?: number;
}

export interface AdminUserDirectoryFilter {
  searchQuery?: string;
  role?: UserRole | 'all';
  accountStatus?: AccountAccessStatus | 'all';
  emailVerified?: boolean | 'all';
  dateFrom?: string;
  dateTo?: string;
  sortBy?: 'createdAt' | 'lastSignInAt' | 'displayName' | 'email';
  sortOrder?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface AdminUserDirectoryResult {
  users: AdminUserSummary[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  stats: AdminPlatformStats;
}

export interface AdminPlatformStats {
  totalUsers: number;
  activeUsers: number;
  suspendedUsers: number;
  pendingVerificationUsers: number;
  pendingInvitations: number;
  recentSignups30d: number;
}

export interface AdminPlatformOverview extends AdminPlatformStats {
  activeUsers7d: number;
  superadmins: number;
  admins: number;
  totalWorkouts: number;
  totalCardioSessions: number;
  totalDailyLogs: number;
  totalMealLogs: number;
  totalNutritionLogs: number;
}

export interface AdminUserEntityCounts {
  routines: number;
  executedWorkouts: number;
  cardioSessions: number;
  dailyLogs: number;
  mealLogs: number;
  recipes: number;
  biometricLogs: number;
}

export interface AdminInvitation {
  inviteId: string;
  emailNormalized: string;
  targetRole: 'athlete' | 'nutritionist' | 'admin';
  status: 'pending' | 'redeeming' | 'redeemed' | 'revoked' | 'expired';
  tokenHash: string; // SHA-256 hash of random secret token
  createdBy: string; // Actor UID
  createdByName?: string;
  createdAt: string; // ISO
  expiresAt: string; // ISO (7 days default)
  redeemedBy?: string; // UID of user who redeemed
  redeemedAt?: string; // ISO
  lockedBy?: string; // UID currently redeeming (atomic lock)
  lockedAt?: string; // ISO lock timestamp
  revokedBy?: string;
  revokedAt?: string;
  operationId?: string; // Stable saga transaction identifier
  roleVersionAssigned?: number; // Monotonic roleVersion applied
}

export type InvitationOperationStatus =
  | 'reserved'
  | 'in_progress'
  | 'claims_assigned'
  | 'role_confirmed'
  | 'completed'
  | 'failed';

export interface AdminInvitationOperation {
  operationId: string;
  inviteId: string;
  callerUid: string;
  targetRole: 'athlete' | 'nutritionist' | 'admin';
  status: InvitationOperationStatus;
  roleVersionAssigned?: number;
  startedAt?: string; // ISO
  createdAt?: string; // ISO
  completedAt?: string; // ISO
  updatedAt: string; // ISO
  failureCode?: string;
  failureMessage?: string;
}

export interface AdminRoleStateRecord {
  uid: string;
  role: UserRole;
  roleVersion: number;
  updatedAt: string; // ISO
  updatedBy: string; // Actor UID
  lastOperationId?: string;
}

export interface AccountAccessRecord {
  uid: string;
  status: AccountAccessStatus;
  updatedAt: string; // ISO
  suspendedAt?: string; // ISO
  suspendedBy?: string; // Actor UID
  validAfter?: number; // Unix timestamp in seconds (matching request.auth.token.auth_time)
  reasonCode?: string;
}

export type AdminAuditAction =
  | 'user_login'
  | 'password_changed'
  | 'sessions_revoked'
  | 'user_invited'
  | 'invitation_created'
  | 'invitation_revoked'
  | 'invitation_redeemed'
  | 'role_updated'
  | 'role_changed'
  | 'account_suspended'
  | 'account_reactivated'
  | 'password_reset_requested'
  | 'superadmin_bootstrapped'
  | 'superadmin_bootstrapped_offline'
  | 'superadmin_bootstrap_recovered_offline'
  | 'access_denied'
  | 'directory_synced'
  | 'global_exercise_created'
  | 'global_exercise_updated'
  | 'global_exercise_deleted'
  | 'global_exercises_imported';

export type AdminAuditQuickFilter = 'all' | 'access' | 'invitations' | 'security';

export interface AdminAuditLog {
  eventId: string;
  action: AdminAuditAction;
  status?: 'requested' | 'completed' | 'failed' | 'partially_completed' | 'retried';
  actorUid: string;
  actorRole: UserRole;
  actorEmail?: string;
  targetUid?: string;
  targetEmail?: string;
  timestamp: string; // ISO
  serverTimestamp?: any; // Firestore FieldValue.serverTimestamp
  reason?: string;
  changes?: {
    before?: Record<string, any>;
    after?: Record<string, any>;
  };
  metadata?: Record<string, any>;
  correlationId?: string;
}

export interface AdminAuditLogFilter {
  action?: AdminAuditAction | 'all';
  actorUid?: string;
  targetUid?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}
