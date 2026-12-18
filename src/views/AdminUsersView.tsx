/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — AdminUsersView
 * SaaS Administrative Command Center backed by Neon PostgreSQL:
 * global platform telemetry, user directory & inspector, cryptographic invitations,
 * RBAC governance, session revocation, and localized security audit logs with safe CSV export.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import type { AdminInvitationModel } from '../api/contracts/cleanSlateModels';
import {
  AccountAccessStatus,
  AdminAuditLog,
  AdminAuditQuickFilter,
  AdminPlatformOverview,
  AdminUserEntityCounts,
  AdminUserSummary,
  UserRole,
} from '../types/admin';
import {
  HYBRID_FOOD_CATEGORIES,
  HybridFoodCategory,
  HybridFoodRecord,
} from '../types/nutrition';
import {
  ExerciseTrackingMode,
  HybridExerciseRecord,
  MACRO_REGION_META,
  MACRO_REGION_ORDER,
  MUSCLE_SUBGROUP_LABELS,
  MUSCLE_SUBGROUP_ORDER,
  MuscleMacroRegion,
  MuscleSubgroup,
  formatMuscleSubgroupLabel,
  matchesMuscleFilter,
  normalizeMuscleSubgroup,
} from '../types/workout';
import {
  GLOBAL_EXERCISE_EQUIPMENT_OPTIONS,
  toEquipmentLabel,
} from '../data/exerciseCatalog';
import {
  createAdminGlobalExercise,
  createAdminGlobalFood,
  createInvitation,
  deleteAdminGlobalExercise,
  deleteAdminGlobalFood,
  estimateAdminFoodMacrosWithAi,
  fetchAdminInvitations,
  fetchAdminPlatformOverview,
  fetchAdminUserDetail,
  fetchAdminUserDirectory,
  fetchAuditLogs,
  fetchGlobalExercisesCatalog,
  fetchGlobalFoodsCatalog,
  importAdminGlobalExercises,
  importAdminGlobalFoods,
  requestUserPasswordReset,
  revokeInvitation,
  revokeUserSessions,
  updateAdminGlobalExercise,
  updateAdminGlobalFood,
  updateUserRole,
  updateUserStatus,
} from '../services/adminUserService';
import { UserInspectorModal } from '../components/modals/UserInspectorModal';
import {
  downloadAdminCsv,
  formatDateTimeEs,
  formatRoleLabel,
  matchesAuditQuickFilter,
  translateAuditLog,
} from '../utils/adminAuditFormat';

type AdminTab = 'users' | 'invitations' | 'audit' | 'foods' | 'exercises';

const TRACKING_MODE_LABELS: Record<ExerciseTrackingMode, string> = {
  weight_reps: 'Peso × Reps',
  bodyweight_reps: 'Peso corporal / Lastre',
  distance_time: 'Distancia / Tiempo',
};

const EMPTY_OVERVIEW: AdminPlatformOverview = {
  totalUsers: 0,
  activeUsers: 0,
  activeUsers7d: 0,
  suspendedUsers: 0,
  superadmins: 0,
  admins: 0,
  pendingVerificationUsers: 0,
  pendingInvitations: 0,
  recentSignups30d: 0,
  totalWorkouts: 0,
  totalCardioSessions: 0,
  totalDailyLogs: 0,
  totalMealLogs: 0,
  totalNutritionLogs: 0,
};

const INVITE_STATUS_LABELS: Record<AdminInvitationModel['status'], string> = {
  pending: 'Pendiente',
  redeeming: 'En proceso',
  redeemed: 'Canjeada',
  revoked: 'Revocada',
  expired: 'Expirada',
};

function getAccountStatusLabel(status: AccountAccessStatus): string {
  if (status === 'suspended') return 'Suspendida';
  if (status === 'pending_verification' || status === 'pending' || status === 'pending_invitation') {
    return 'Pendiente';
  }
  return 'Activa';
}

function getAccountStatusClass(status: AccountAccessStatus): string {
  if (status === 'suspended') return 'text-error font-semibold';
  if (status === 'pending_verification' || status === 'pending' || status === 'pending_invitation') {
    return 'text-amber-600 dark:text-amber-400 font-semibold';
  }
  return 'text-emerald-600 dark:text-emerald-400 font-semibold';
}

function getInviteStatusClass(status: AdminInvitationModel['status']): string {
  if (status === 'redeemed') return 'text-emerald-600 dark:text-emerald-400 font-semibold';
  if (status === 'revoked' || status === 'expired') return 'text-error font-semibold';
  return 'text-primary font-semibold';
}

export const AdminUsersView: React.FC = () => {
  const { currentUserRole, currentUser, showToast, refreshFoodsCatalog, refreshExercisesCatalog } = useApp();
  const isSuperadmin = currentUserRole === 'superadmin';

  // Active tab
  const [activeTab, setActiveTab] = useState<AdminTab>('users');

  // Overview telemetry
  const [overview, setOverview] = useState<AdminPlatformOverview>(EMPTY_OVERVIEW);
  const [overviewLoading, setOverviewLoading] = useState<boolean>(true);

  // User Directory state
  const [loadingUsers, setLoadingUsers] = useState<boolean>(true);
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [totalCount, setTotalCount] = useState<number>(0);

  // Directory filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedRole, setSelectedRole] = useState<UserRole | 'all'>('all');
  const [selectedStatus, setSelectedStatus] = useState<AccountAccessStatus | 'all'>('all');
  const [selectedVerified, setSelectedVerified] = useState<boolean | 'all'>('all');
  const [page, setPage] = useState<number>(1);
  const [sortBy, setSortBy] = useState<'createdAt' | 'lastSignInAt' | 'displayName' | 'email'>('createdAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  // Invitations state
  const [invitations, setInvitations] = useState<AdminInvitationModel[]>([]);
  const [loadingInvitations, setLoadingInvitations] = useState<boolean>(false);
  const [inviteStatusFilter, setInviteStatusFilter] = useState<AdminInvitationModel['status'] | 'all'>('all');

  // Audit log state
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [loadingAudit, setLoadingAudit] = useState<boolean>(false);
  const [auditQuickFilter, setAuditQuickFilter] = useState<AdminAuditQuickFilter>('all');
  const [auditSearch, setAuditSearch] = useState<string>('');

  // Inspector drawer state
  const [isInspectorOpen, setIsInspectorOpen] = useState<boolean>(false);
  const [isInspectorLoading, setIsInspectorLoading] = useState<boolean>(false);
  const [detailUser, setDetailUser] = useState<AdminUserSummary | null>(null);
  const [detailEntityCounts, setDetailEntityCounts] = useState<AdminUserEntityCounts | null>(null);
  const [detailLogs, setDetailLogs] = useState<AdminAuditLog[]>([]);

  // Action Modals
  const [isInviteModalOpen, setIsInviteModalOpen] = useState<boolean>(false);
  const [isStatusModalOpen, setIsStatusModalOpen] = useState<boolean>(false);
  const [isRoleModalOpen, setIsRoleModalOpen] = useState<boolean>(false);
  const [revokeTargetInv, setRevokeTargetInv] = useState<AdminInvitationModel | null>(null);

  // Form states
  const [inviteEmail, setInviteEmail] = useState<string>('');
  const [inviteRole, setInviteRole] = useState<'athlete' | 'nutritionist' | 'admin'>('athlete');
  const [generatedInviteLink, setGeneratedInviteLink] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState<boolean>(false);
  const [actionReason, setActionReason] = useState<string>('');
  const [revokeReason, setRevokeReason] = useState<string>('');
  const [newTargetRole, setNewTargetRole] = useState<UserRole>('athlete');
  const [isActionSubmitting, setIsActionSubmitting] = useState<boolean>(false);

  // Global Food Catalog state
  const [globalFoodsList, setGlobalFoodsList] = useState<HybridFoodRecord[]>([]);
  const [loadingFoods, setLoadingFoods] = useState<boolean>(false);
  const [foodSearch, setFoodSearch] = useState<string>('');
  const [foodCategoryFilter, setFoodCategoryFilter] = useState<HybridFoodCategory | 'all'>('all');
  const [isFoodModalOpen, setIsFoodModalOpen] = useState<boolean>(false);
  const [editingGlobalFood, setEditingGlobalFood] = useState<HybridFoodRecord | null>(null);
  const [foodFormName, setFoodFormName] = useState<string>('');
  const [foodFormCategory, setFoodFormCategory] = useState<HybridFoodCategory>('Proteínas');
  const [foodFormSourceLabel, setFoodFormSourceLabel] = useState<string>('Base Verificada');
  const [foodFormCalories, setFoodFormCalories] = useState<string>('');
  const [foodFormProtein, setFoodFormProtein] = useState<string>('');
  const [foodFormCarbs, setFoodFormCarbs] = useState<string>('');
  const [foodFormFats, setFoodFormFats] = useState<string>('');
  const [isEstimatingAdminFood, setIsEstimatingAdminFood] = useState<boolean>(false);
  const [isSavingGlobalFood, setIsSavingGlobalFood] = useState<boolean>(false);
  const [deleteTargetFood, setDeleteTargetFood] = useState<HybridFoodRecord | null>(null);
  const [isImportFoodsModalOpen, setIsImportFoodsModalOpen] = useState<boolean>(false);
  const [importFoodsJson, setImportFoodsJson] = useState<string>('');
  const [isImportingFoods, setIsImportingFoods] = useState<boolean>(false);

  // Global Exercise Catalog state
  const [globalExercisesList, setGlobalExercisesList] = useState<HybridExerciseRecord[]>([]);
  const [loadingExercises, setLoadingExercises] = useState<boolean>(false);
  const [exerciseSearch, setExerciseSearch] = useState<string>('');
  const [exerciseMacroFilter, setExerciseMacroFilter] = useState<MuscleMacroRegion | 'all'>('all');
  const [exerciseSubgroupFilter, setExerciseSubgroupFilter] = useState<MuscleSubgroup | 'all'>('all');
  const [isExerciseModalOpen, setIsExerciseModalOpen] = useState<boolean>(false);
  const [editingGlobalExercise, setEditingGlobalExercise] = useState<HybridExerciseRecord | null>(null);
  const [exFormName, setExFormName] = useState<string>('');
  const [exFormSubgroup, setExFormSubgroup] = useState<MuscleSubgroup>('pectoral');
  const [exFormEquipment, setExFormEquipment] = useState<string>('Barra');
  const [exFormTrackingMode, setExFormTrackingMode] = useState<ExerciseTrackingMode>('weight_reps');
  const [exFormRestSeconds, setExFormRestSeconds] = useState<string>('90');
  const [exFormNotes, setExFormNotes] = useState<string>('');
  const [isSavingGlobalExercise, setIsSavingGlobalExercise] = useState<boolean>(false);
  const [deleteTargetExercise, setDeleteTargetExercise] = useState<HybridExerciseRecord | null>(null);
  const [isImportExercisesModalOpen, setIsImportExercisesModalOpen] = useState<boolean>(false);
  const [importExercisesJson, setImportExercisesJson] = useState<string>('');
  const [isImportingExercises, setIsImportingExercises] = useState<boolean>(false);

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    try {
      const data = await fetchAdminPlatformOverview();
      setOverview(data);
    } catch (err: any) {
      showToast(err.message || 'Error al cargar métricas globales', 'warning');
    } finally {
      setOverviewLoading(false);
    }
  }, [showToast]);

  const loadDirectory = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const res = await fetchAdminUserDirectory({
        searchQuery,
        role: selectedRole,
        accountStatus: selectedStatus,
        emailVerified: selectedVerified,
        page,
        pageSize: 15,
        sortBy,
        sortOrder,
      });
      setUsers(res.users);
      setTotalPages(res.totalPages);
      setTotalCount(res.totalCount);
    } catch (err: any) {
      showToast(err.message || 'Error al cargar directorio de usuarios', 'warning');
    } finally {
      setLoadingUsers(false);
    }
  }, [searchQuery, selectedRole, selectedStatus, selectedVerified, page, sortBy, sortOrder, showToast]);

  const loadInvitations = useCallback(async () => {
    setLoadingInvitations(true);
    try {
      const items = await fetchAdminInvitations({
        status: inviteStatusFilter,
        limit: 100,
      });
      setInvitations(items);
    } catch (err: any) {
      showToast(err.message || 'Error al cargar invitaciones', 'warning');
    } finally {
      setLoadingInvitations(false);
    }
  }, [inviteStatusFilter, showToast]);

  const loadAuditLogs = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const res = await fetchAuditLogs({ pageSize: 100 });
      setAuditLogs(res.logs);
    } catch (err: any) {
      showToast(err.message || 'Error al cargar eventos de auditoría', 'warning');
    } finally {
      setLoadingAudit(false);
    }
  }, [showToast]);

  const loadGlobalFoods = useCallback(async () => {
    setLoadingFoods(true);
    try {
      const items = await fetchGlobalFoodsCatalog();
      setGlobalFoodsList(items);
    } catch (err: any) {
      showToast(err.message || 'Error al cargar catálogo global de alimentos', 'warning');
    } finally {
      setLoadingFoods(false);
    }
  }, [showToast]);

  const loadGlobalExercises = useCallback(async () => {
    setLoadingExercises(true);
    try {
      const items = await fetchGlobalExercisesCatalog();
      setGlobalExercisesList(items);
    } catch (err: any) {
      showToast(err.message || 'Error al cargar catálogo global de ejercicios', 'warning');
    } finally {
      setLoadingExercises(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadOverview();
    void loadGlobalFoods();
    void loadGlobalExercises();
  }, [loadOverview, loadGlobalFoods, loadGlobalExercises]);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  useEffect(() => {
    if (activeTab === 'invitations') {
      void loadInvitations();
    } else if (activeTab === 'audit') {
      void loadAuditLogs();
    } else if (activeTab === 'foods') {
      void loadGlobalFoods();
    } else if (activeTab === 'exercises') {
      void loadGlobalExercises();
    }
  }, [activeTab, loadInvitations, loadAuditLogs, loadGlobalFoods, loadGlobalExercises]);

  const handleOpenInspector = async (uid: string) => {
    setIsInspectorOpen(true);
    setIsInspectorLoading(true);
    try {
      const res = await fetchAdminUserDetail(uid);
      setDetailUser(res.user);
      setDetailEntityCounts(res.entityCounts);
      setDetailLogs(res.recentLogs);
    } catch (err: any) {
      showToast(err.message || 'Error al cargar ficha del usuario', 'warning');
      setIsInspectorOpen(false);
    } finally {
      setIsInspectorLoading(false);
    }
  };

  const handleCreateInvitation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail || !inviteEmail.includes('@')) {
      showToast('Ingrese un correo electrónico válido.', 'warning');
      return;
    }
    setIsActionSubmitting(true);
    try {
      const res = await createInvitation(inviteEmail.trim(), inviteRole);
      setGeneratedInviteLink(res.inviteLink);
      setInviteCopied(false);
      showToast('Invitación generada correctamente.', 'success');
      void loadOverview();
      void loadInvitations();
      if (activeTab === 'audit') void loadAuditLogs();
    } catch (err: any) {
      showToast(err.message || 'Error al crear invitación', 'warning');
    } finally {
      setIsActionSubmitting(false);
    }
  };

  const handleRevokeInvitationConfirm = async () => {
    if (!revokeTargetInv) return;
    setIsActionSubmitting(true);
    try {
      await revokeInvitation(
        revokeTargetInv.inviteId,
        revokeReason.trim() || 'Revocada desde Consola Administrativa'
      );
      showToast('Invitación revocada correctamente.', 'success');
      setRevokeTargetInv(null);
      setRevokeReason('');
      void loadOverview();
      void loadInvitations();
      if (activeTab === 'audit') void loadAuditLogs();
    } catch (err: any) {
      showToast(err.message || 'Error al revocar invitación', 'warning');
    } finally {
      setIsActionSubmitting(false);
    }
  };

  const handleToggleAccountStatus = async () => {
    if (!detailUser) return;
    if (detailUser.uid === currentUser?.id) {
      showToast('No puedes suspender tu propia cuenta administrativa.', 'warning');
      return;
    }
    const targetStatus = detailUser.accountStatus === 'suspended' ? 'active' : 'suspended';
    setIsActionSubmitting(true);
    try {
      await updateUserStatus(detailUser.uid, targetStatus, actionReason.trim());
      showToast(
        targetStatus === 'suspended'
          ? 'Cuenta suspendida y sesiones revocadas.'
          : 'Cuenta reactivada correctamente.',
        'success'
      );
      setIsStatusModalOpen(false);
      setActionReason('');
      await Promise.all([loadDirectory(), loadOverview()]);
      await handleOpenInspector(detailUser.uid);
      if (activeTab === 'audit') void loadAuditLogs();
    } catch (err: any) {
      showToast(err.message || 'Error al actualizar estado de cuenta', 'warning');
    } finally {
      setIsActionSubmitting(false);
    }
  };

  const handleChangeRole = async () => {
    if (!detailUser) return;
    if (detailUser.uid === currentUser?.id) {
      showToast('No puedes degradar ni modificar tu propio rol de superadministrador.', 'warning');
      return;
    }
    setIsActionSubmitting(true);
    try {
      await updateUserRole(detailUser.uid, newTargetRole, actionReason.trim());
      showToast(`Rol actualizado a ${formatRoleLabel(newTargetRole)}.`, 'success');
      setIsRoleModalOpen(false);
      setActionReason('');
      await Promise.all([loadDirectory(), loadOverview()]);
      await handleOpenInspector(detailUser.uid);
      if (activeTab === 'audit') void loadAuditLogs();
    } catch (err: any) {
      showToast(err.message || 'Error al actualizar rol del usuario', 'warning');
    } finally {
      setIsActionSubmitting(false);
    }
  };

  const handleForceRevokeSessions = async (uid: string) => {
    if (uid === currentUser?.id) {
      showToast('Usa cerrar sesión estándar para tu propia sesión.', 'warning');
      return;
    }
    setIsActionSubmitting(true);
    try {
      const res = await revokeUserSessions(
        uid,
        'Revocación global forzada desde Inspector de Usuario'
      );
      showToast(`Sesiones revocadas (Epoch v${res.newSessionEpoch}).`, 'success');
      await handleOpenInspector(uid);
      if (activeTab === 'audit') void loadAuditLogs();
    } catch (err: any) {
      showToast(err.message || 'Error al revocar sesiones activas', 'warning');
    } finally {
      setIsActionSubmitting(false);
    }
  };

  const handlePasswordReset = async (uid: string) => {
    setIsActionSubmitting(true);
    try {
      const res = await requestUserPasswordReset(uid);
      showToast(`Restablecimiento registrado para ${res.emailSentTo}.`, 'info');
      await handleOpenInspector(uid);
      if (activeTab === 'audit') void loadAuditLogs();
    } catch (err: any) {
      showToast(err.message || 'Error al solicitar restablecimiento', 'warning');
    } finally {
      setIsActionSubmitting(false);
    }
  };

  const handleCopyText = async (text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(message, 'success');
    } catch {
      showToast('No se pudo copiar al portapapeles.', 'warning');
    }
  };

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter(log => {
      if (!matchesAuditQuickFilter(log, auditQuickFilter)) return false;
      if (!q) return true;
      const translated = translateAuditLog(log);
      const haystack = [
        translated.label,
        translated.detailSummary,
        log.action,
        log.actorEmail,
        log.actorUid,
        log.targetEmail,
        log.targetUid,
        log.reason,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [auditLogs, auditQuickFilter, auditSearch]);

  const handleExportUsersCsv = () => {
    const today = new Date().toISOString().slice(0, 10);
    downloadAdminCsv(
      `vigorcore-usuarios-${today}.csv`,
      [
        'UID',
        'Nombre',
        'Correo',
        'Rol',
        'Estado',
        'Correo Verificado',
        'Fecha de Registro',
        'Último Acceso',
        'Consentimiento Legal',
      ],
      users.map(u => [
        u.uid,
        u.displayName,
        u.email,
        formatRoleLabel(u.role),
        getAccountStatusLabel(u.accountStatus),
        u.emailVerified ? 'Sí' : 'No',
        u.createdAt,
        u.lastSignInAt || '',
        u.acceptedTermsAt || '',
      ])
    );
    showToast(`Exportados ${users.length} usuarios a CSV.`, 'success');
  };

  const handleExportAuditCsv = () => {
    const today = new Date().toISOString().slice(0, 10);
    downloadAdminCsv(
      `vigorcore-auditoria-${today}.csv`,
      [
        'ID Evento',
        'Fecha y Hora',
        'Evento',
        'Categoría',
        'Detalle',
        'Actor',
        'Rol Actor',
        'Objetivo',
        'Motivo',
      ],
      filteredAuditLogs.map(log => {
        const translated = translateAuditLog(log);
        return [
          log.eventId,
          log.timestamp,
          translated.label,
          translated.category,
          translated.detailSummary,
          log.actorEmail || log.actorUid,
          formatRoleLabel(log.actorRole),
          log.targetEmail || log.targetUid || '',
          log.reason || '',
        ];
      })
    );
    showToast(`Exportados ${filteredAuditLogs.length} registros de auditoría a CSV.`, 'success');
  };

  const filteredGlobalFoods = useMemo(() => {
    const q = foodSearch.trim().toLowerCase();
    return globalFoodsList.filter(food => {
      if (foodCategoryFilter !== 'all' && food.category !== foodCategoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        food.name.toLowerCase().includes(q) ||
        food.category.toLowerCase().includes(q) ||
        food.sourceLabel.toLowerCase().includes(q)
      );
    });
  }, [globalFoodsList, foodSearch, foodCategoryFilter]);

  const openCreateFoodModal = () => {
    setEditingGlobalFood(null);
    setFoodFormName('');
    setFoodFormCategory('Proteínas');
    setFoodFormSourceLabel('Base Verificada');
    setFoodFormCalories('');
    setFoodFormProtein('');
    setFoodFormCarbs('');
    setFoodFormFats('');
    setIsFoodModalOpen(true);
  };

  const openEditFoodModal = (food: HybridFoodRecord) => {
    setEditingGlobalFood(food);
    setFoodFormName(food.name);
    setFoodFormCategory(food.category);
    setFoodFormSourceLabel(food.sourceLabel || 'Base Verificada');
    setFoodFormCalories(String(food.caloriesPer100g));
    setFoodFormProtein(String(food.proteinPer100g));
    setFoodFormCarbs(String(food.carbsPer100g));
    setFoodFormFats(String(food.fatsPer100g));
    setIsFoodModalOpen(true);
  };

  const handleEstimateAdminFood = async () => {
    const cleanName = foodFormName.trim();
    if (cleanName.length < 2) {
      showToast('Escribe el nombre del alimento para estimar con IA.', 'warning');
      return;
    }
    setIsEstimatingAdminFood(true);
    try {
      const est = await estimateAdminFoodMacrosWithAi(cleanName);
      setFoodFormName(est.name);
      setFoodFormCategory(est.category);
      setFoodFormCalories(String(est.caloriesPer100g));
      setFoodFormProtein(String(est.proteinPer100g));
      setFoodFormCarbs(String(est.carbsPer100g));
      setFoodFormFats(String(est.fatsPer100g));
      showToast('Macros por 100 g estimados con Gemini IA.', 'success');
    } catch (err: any) {
      showToast(err.message || 'No se pudo estimar con Gemini IA', 'warning');
    } finally {
      setIsEstimatingAdminFood(false);
    }
  };

  const handleSaveGlobalFood = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = foodFormName.trim();
    if (cleanName.length < 2) {
      showToast('El nombre debe tener al menos 2 caracteres.', 'warning');
      return;
    }
    const parseVal = (raw: string) => Number(raw.trim().replace(/,/g, '.'));
    const caloriesPer100g = parseVal(foodFormCalories);
    const proteinPer100g = parseVal(foodFormProtein || '0');
    const carbsPer100g = parseVal(foodFormCarbs || '0');
    const fatsPer100g = parseVal(foodFormFats || '0');

    if (!Number.isFinite(caloriesPer100g) || caloriesPer100g < 0 || caloriesPer100g > 1200) {
      showToast('Las calorías por 100 g deben estar entre 0 y 1,200 kcal.', 'warning');
      return;
    }
    if (
      !Number.isFinite(proteinPer100g) || proteinPer100g < 0 || proteinPer100g > 100 ||
      !Number.isFinite(carbsPer100g) || carbsPer100g < 0 || carbsPer100g > 100 ||
      !Number.isFinite(fatsPer100g) || fatsPer100g < 0 || fatsPer100g > 100
    ) {
      showToast('Proteína, carbohidratos y grasas deben estar entre 0 y 100 g.', 'warning');
      return;
    }

    setIsSavingGlobalFood(true);
    try {
      const payload = {
        name: cleanName,
        category: foodFormCategory,
        caloriesPer100g: Math.round(caloriesPer100g * 10) / 10,
        proteinPer100g: Math.round(proteinPer100g * 10) / 10,
        carbsPer100g: Math.round(carbsPer100g * 10) / 10,
        fatsPer100g: Math.round(fatsPer100g * 10) / 10,
        sourceLabel: foodFormSourceLabel.trim() || 'Base Verificada',
      };

      if (editingGlobalFood) {
        await updateAdminGlobalFood(editingGlobalFood.id, payload);
        showToast(`Alimento "${cleanName}" actualizado en catálogo global.`, 'success');
      } else {
        await createAdminGlobalFood(payload);
        showToast(`Alimento "${cleanName}" publicado en catálogo global.`, 'success');
      }
      setIsFoodModalOpen(false);
      await loadGlobalFoods();
      await refreshFoodsCatalog();
    } catch (err: any) {
      showToast(err.message || 'No se pudo guardar el alimento global', 'warning');
    } finally {
      setIsSavingGlobalFood(false);
    }
  };

  const handleConfirmDeleteGlobalFood = async () => {
    if (!deleteTargetFood) return;
    setIsSavingGlobalFood(true);
    try {
      await deleteAdminGlobalFood(deleteTargetFood.id);
      showToast(`Alimento "${deleteTargetFood.name}" eliminado del catálogo global.`, 'info');
      setDeleteTargetFood(null);
      await loadGlobalFoods();
      await refreshFoodsCatalog();
    } catch (err: any) {
      showToast(err.message || 'No se pudo eliminar el alimento global', 'warning');
    } finally {
      setIsSavingGlobalFood(false);
    }
  };

  const handleImportGlobalFoodsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    let parsed: unknown;
    try {
      parsed = JSON.parse(importFoodsJson);
    } catch {
      showToast('El texto ingresado no es un JSON válido.', 'warning');
      return;
    }

    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 200) {
      showToast('Ingresa un arreglo JSON de entre 1 y 200 alimentos.', 'warning');
      return;
    }

    const normalized = [];
    for (let i = 0; i < parsed.length; i++) {
      const row = parsed[i] as Record<string, unknown>;
      const name = typeof row?.name === 'string' ? row.name.trim() : '';
      const rawCategory = String(row?.category || 'Otros') as HybridFoodCategory;
      const category = HYBRID_FOOD_CATEGORIES.includes(rawCategory) ? rawCategory : 'Otros';
      const caloriesPer100g = Number(row?.caloriesPer100g ?? row?.calories_per_100g);
      const proteinPer100g = Number(row?.proteinPer100g ?? row?.protein_per_100g ?? 0);
      const carbsPer100g = Number(row?.carbsPer100g ?? row?.carbs_per_100g ?? 0);
      const fatsPer100g = Number(row?.fatsPer100g ?? row?.fats_per_100g ?? 0);
      const sourceLabel =
        typeof (row?.sourceLabel ?? row?.source_label) === 'string'
          ? String(row?.sourceLabel ?? row?.source_label).trim()
          : 'Base Verificada';

      if (
        name.length < 2 ||
        !Number.isFinite(caloriesPer100g) ||
        !Number.isFinite(proteinPer100g) ||
        !Number.isFinite(carbsPer100g) ||
        !Number.isFinite(fatsPer100g)
      ) {
        showToast(`Elemento #${i + 1} inválido: revisa nombre y valores numéricos.`, 'warning');
        return;
      }
      normalized.push({
        name,
        category,
        caloriesPer100g,
        proteinPer100g,
        carbsPer100g,
        fatsPer100g,
        sourceLabel: sourceLabel || 'Base Verificada',
      });
    }

    setIsImportingFoods(true);
    try {
      const res = await importAdminGlobalFoods(normalized);
      showToast(
        `Importación lista: ${res.insertedCount} nuevos y ${res.updatedCount} actualizados.`,
        'success'
      );
      setIsImportFoodsModalOpen(false);
      setImportFoodsJson('');
      await loadGlobalFoods();
      await refreshFoodsCatalog();
    } catch (err: any) {
      showToast(err.message || 'No se pudo importar el lote de alimentos', 'warning');
    } finally {
      setIsImportingFoods(false);
    }
  };

  const filteredGlobalExercises = useMemo(() => {
    const q = exerciseSearch.trim().toLowerCase();
    return globalExercisesList.filter(ex => {
      if (
        exerciseMacroFilter !== 'all' &&
        !matchesMuscleFilter(ex.muscleSubgroup, ex.name, exerciseMacroFilter)
      ) {
        return false;
      }
      if (
        exerciseSubgroupFilter !== 'all' &&
        normalizeMuscleSubgroup(ex.muscleSubgroup, ex.name) !== exerciseSubgroupFilter
      ) {
        return false;
      }
      if (!q) return true;
      const subgroupLabel = formatMuscleSubgroupLabel(ex.muscleSubgroup, ex.name).toLowerCase();
      return (
        ex.name.toLowerCase().includes(q) ||
        subgroupLabel.includes(q) ||
        ex.equipment.toLowerCase().includes(q) ||
        (ex.technicalNotes || '').toLowerCase().includes(q)
      );
    });
  }, [globalExercisesList, exerciseSearch, exerciseMacroFilter, exerciseSubgroupFilter]);

  const openCreateExerciseModal = () => {
    setEditingGlobalExercise(null);
    setExFormName('');
    setExFormSubgroup('pectoral');
    setExFormEquipment('Barra');
    setExFormTrackingMode('weight_reps');
    setExFormRestSeconds('90');
    setExFormNotes('');
    setIsExerciseModalOpen(true);
  };

  const openEditExerciseModal = (ex: HybridExerciseRecord) => {
    setEditingGlobalExercise(ex);
    setExFormName(ex.name);
    setExFormSubgroup(normalizeMuscleSubgroup(ex.muscleSubgroup, ex.name));
    setExFormEquipment(toEquipmentLabel(ex.equipment));
    setExFormTrackingMode(ex.trackingMode || 'weight_reps');
    setExFormRestSeconds(String(ex.defaultRestSeconds || 90));
    setExFormNotes(ex.technicalNotes || '');
    setIsExerciseModalOpen(true);
  };

  const handleSaveGlobalExercise = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = exFormName.trim();
    if (cleanName.length < 2) {
      showToast('El nombre del ejercicio debe tener al menos 2 caracteres.', 'warning');
      return;
    }
    const parsedRest = Math.round(Number(exFormRestSeconds || 90));
    if (!Number.isFinite(parsedRest) || parsedRest < 15 || parsedRest > 600) {
      showToast('El descanso por defecto debe estar entre 15 y 600 segundos.', 'warning');
      return;
    }

    setIsSavingGlobalExercise(true);
    try {
      const payload = {
        name: cleanName,
        muscleSubgroup: exFormSubgroup,
        equipment: exFormEquipment.trim() || 'Barra',
        trackingMode: exFormTrackingMode,
        defaultRestSeconds: parsedRest,
        technicalNotes: exFormNotes.trim().slice(0, 600),
      };

      if (editingGlobalExercise) {
        await updateAdminGlobalExercise(editingGlobalExercise.id, payload);
        showToast(`Ejercicio "${cleanName}" actualizado en catálogo global.`, 'success');
      } else {
        await createAdminGlobalExercise(payload);
        showToast(`Ejercicio "${cleanName}" publicado en catálogo global.`, 'success');
      }
      setIsExerciseModalOpen(false);
      await loadGlobalExercises();
      await refreshExercisesCatalog();
    } catch (err: any) {
      showToast(err.message || 'No se pudo guardar el ejercicio global', 'warning');
    } finally {
      setIsSavingGlobalExercise(false);
    }
  };

  const handleConfirmDeleteGlobalExercise = async () => {
    if (!deleteTargetExercise) return;
    setIsSavingGlobalExercise(true);
    try {
      await deleteAdminGlobalExercise(deleteTargetExercise.id);
      showToast(`Ejercicio "${deleteTargetExercise.name}" eliminado del catálogo global.`, 'info');
      setDeleteTargetExercise(null);
      await loadGlobalExercises();
      await refreshExercisesCatalog();
    } catch (err: any) {
      showToast(err.message || 'No se pudo eliminar el ejercicio global', 'warning');
    } finally {
      setIsSavingGlobalExercise(false);
    }
  };

  const handleImportGlobalExercisesSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    let parsed: unknown;
    try {
      parsed = JSON.parse(importExercisesJson);
    } catch {
      showToast('El texto ingresado no es un JSON válido.', 'warning');
      return;
    }

    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 200) {
      showToast('Ingresa un arreglo JSON de entre 1 y 200 ejercicios.', 'warning');
      return;
    }

    const normalized = [];
    for (let i = 0; i < parsed.length; i++) {
      const row = parsed[i] as Record<string, unknown>;
      const name = typeof row?.name === 'string' ? row.name.trim() : '';
      const rawSubgroup = String(
        row?.muscleSubgroup ?? row?.muscle_subgroup ?? row?.muscleGroup ?? ''
      );
      const muscleSubgroup = normalizeMuscleSubgroup(rawSubgroup, name);
      if (name.length < 2) {
        showToast(`Elemento #${i + 1} inválido: el nombre debe tener al menos 2 caracteres.`, 'warning');
        return;
      }
      if (!MUSCLE_SUBGROUP_ORDER.includes(muscleSubgroup)) {
        showToast(`Elemento #${i + 1} inválido: subgrupo muscular no reconocido.`, 'warning');
        return;
      }
      const equipment = toEquipmentLabel(String(row?.equipment ?? 'Barra'));
      const rawMode = String(row?.trackingMode ?? row?.tracking_mode ?? 'weight_reps');
      const trackingMode: ExerciseTrackingMode =
        rawMode === 'bodyweight_reps' || rawMode === 'distance_time' ? rawMode : 'weight_reps';
      const restRaw = Number(row?.defaultRestSeconds ?? row?.default_rest_seconds ?? 90);
      const defaultRestSeconds =
        Number.isFinite(restRaw) && restRaw >= 15 && restRaw <= 600 ? Math.round(restRaw) : 90;
      const technicalNotes = String(row?.technicalNotes ?? row?.technical_notes ?? '')
        .trim()
        .slice(0, 600);

      normalized.push({
        name,
        muscleSubgroup,
        equipment,
        trackingMode,
        defaultRestSeconds,
        technicalNotes,
      });
    }

    setIsImportingExercises(true);
    try {
      const res = await importAdminGlobalExercises(normalized);
      showToast(
        `Importación lista: ${res.insertedCount} nuevos y ${res.updatedCount} actualizados.`,
        'success'
      );
      setIsImportExercisesModalOpen(false);
      setImportExercisesJson('');
      await loadGlobalExercises();
      await refreshExercisesCatalog();
    } catch (err: any) {
      showToast(err.message || 'No se pudo importar el lote de ejercicios', 'warning');
    } finally {
      setIsImportingExercises(false);
    }
  };

  const isInspectingSelf = Boolean(detailUser && currentUser?.id && detailUser.uid === currentUser.id);

  return (
    <div className="p-3.5 sm:p-6 max-w-7xl mx-auto w-full flex flex-col gap-3.5 sm:gap-6 text-on-surface overflow-x-hidden">
      {/* 1. Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 sm:gap-4 border-b border-surface-container pb-3 sm:pb-4">
        <div className="min-w-0">
          <h1 className="font-headline-md text-xl sm:text-2xl font-bold tracking-tight text-on-surface">
            Centro de Mando Administrativo
          </h1>
          <p className="hidden sm:block text-xs sm:text-sm text-on-surface-variant mt-1">
            Gobernanza RBAC, telemetría de plataforma en tiempo real, invitaciones y auditoría de seguridad ·{' '}
            <span className="font-medium text-on-surface">{formatRoleLabel(currentUserRole)}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={() => {
              void loadOverview();
              void loadDirectory();
              if (activeTab === 'invitations') void loadInvitations();
              if (activeTab === 'audit') void loadAuditLogs();
              if (activeTab === 'foods') void loadGlobalFoods();
              if (activeTab === 'exercises') void loadGlobalExercises();
            }}
            className="min-h-[44px] px-3.5 py-2 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface border border-surface-container text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <span className="material-symbols-outlined text-[18px]">refresh</span>
            <span>Actualizar</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setGeneratedInviteLink(null);
              setInviteCopied(false);
              setInviteEmail('');
              setInviteRole('athlete');
              setIsInviteModalOpen(true);
            }}
            className="min-h-[44px] flex-1 sm:flex-none px-4 py-2 rounded-xl bg-primary hover:bg-primary/90 text-on-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <span className="material-symbols-outlined text-[18px]">person_add</span>
            <span>Invitar usuario</span>
          </button>
        </div>
      </div>

      {/* 2. Global Platform Telemetry KPIs */}
      <section aria-label="Telemetría global de plataforma" className="flex flex-col gap-3">
        {/* Identity & Security KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-4 rounded-xl bg-surface-container-low border border-surface-container flex flex-col justify-between">
            <span className="text-xs text-on-surface-variant font-medium">Usuarios totales</span>
            <span className="text-2xl font-bold text-on-surface tabular-nums mt-1">
              {overviewLoading ? '—' : overview.totalUsers}
            </span>
            <span className="text-[11px] text-on-surface-variant mt-1 tabular-nums">
              {overview.superadmins + overview.admins} administradores
            </span>
          </div>

          <div className="p-4 rounded-xl bg-surface-container-low border border-surface-container flex flex-col justify-between">
            <span className="text-xs text-on-surface-variant font-medium">Activos últimos 7 días</span>
            <span className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-1">
              {overviewLoading ? '—' : overview.activeUsers7d}
            </span>
            <span className="text-[11px] text-on-surface-variant mt-1 tabular-nums">
              {overview.activeUsers} cuentas habilitadas
            </span>
          </div>

          <div className="p-4 rounded-xl bg-surface-container-low border border-surface-container flex flex-col justify-between">
            <span className="text-xs text-on-surface-variant font-medium">Cuentas suspendidas</span>
            <span className="text-2xl font-bold text-error tabular-nums mt-1">
              {overviewLoading ? '—' : overview.suspendedUsers}
            </span>
            <span className="text-[11px] text-on-surface-variant mt-1 tabular-nums">
              {overview.pendingVerificationUsers} pendientes de verificación
            </span>
          </div>

          <div className="p-4 rounded-xl bg-surface-container-low border border-surface-container flex flex-col justify-between">
            <span className="text-xs text-on-surface-variant font-medium">Invitaciones pendientes</span>
            <span className="text-2xl font-bold text-primary tabular-nums mt-1">
              {overviewLoading ? '—' : overview.pendingInvitations}
            </span>
            <span className="text-[11px] text-on-surface-variant mt-1 tabular-nums">
              {overview.recentSignups30d} registros últimos 30d
            </span>
          </div>
        </div>

        {/* Platform Activity Telemetry */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-4 rounded-xl bg-surface-container-low border border-surface-container flex items-center justify-between gap-3">
            <div>
              <span className="text-xs text-on-surface-variant font-medium block">
                Sesiones de entrenamiento
              </span>
              <span className="text-xl font-bold text-on-surface tabular-nums mt-0.5 block">
                {overviewLoading ? '—' : overview.totalWorkouts}
              </span>
            </div>
            <span className="text-[11px] text-on-surface-variant text-right">
              Fuerza registrada
            </span>
          </div>

          <div className="p-4 rounded-xl bg-surface-container-low border border-surface-container flex items-center justify-between gap-3">
            <div>
              <span className="text-xs text-on-surface-variant font-medium block">
                Sesiones cardio y running
              </span>
              <span className="text-xl font-bold text-on-surface tabular-nums mt-0.5 block">
                {overviewLoading ? '—' : overview.totalCardioSessions}
              </span>
            </div>
            <span className="text-[11px] text-on-surface-variant text-right">
              Resistencia global
            </span>
          </div>

          <div className="p-4 rounded-xl bg-surface-container-low border border-surface-container flex items-center justify-between gap-3">
            <div>
              <span className="text-xs text-on-surface-variant font-medium block">
                Registros diarios de nutrición
              </span>
              <span className="text-xl font-bold text-on-surface tabular-nums mt-0.5 block">
                {overviewLoading ? '—' : overview.totalDailyLogs}
              </span>
            </div>
            <span className="text-[11px] text-on-surface-variant text-right tabular-nums">
              {overview.totalMealLogs} comidas registradas
            </span>
          </div>
        </div>
      </section>

      {/* 3. Interactive Section Tabs */}
      <div className="flex items-center gap-1 p-1 bg-surface-container rounded-xl w-full sm:w-fit overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveTab('users')}
          className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'users'
              ? 'bg-surface-container-lowest text-on-surface shadow-xs'
              : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          Directorio de usuarios · <span className="tabular-nums">{totalCount}</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('invitations')}
          className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'invitations'
              ? 'bg-surface-container-lowest text-on-surface shadow-xs'
              : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          Invitaciones · <span className="tabular-nums">{overview.pendingInvitations}</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'audit'
              ? 'bg-surface-container-lowest text-on-surface shadow-xs'
              : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          Auditoría de seguridad
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('foods')}
          className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'foods'
              ? 'bg-surface-container-lowest text-on-surface shadow-xs'
              : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          Catálogo de Alimentos · <span className="tabular-nums">{globalFoodsList.length}</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('exercises')}
          className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'exercises'
              ? 'bg-surface-container-lowest text-on-surface shadow-xs'
              : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          Catálogo de Ejercicios · <span className="tabular-nums">{globalExercisesList.length}</span>
        </button>
      </div>

      {/* 4. TAB 1: User Directory */}
      {activeTab === 'users' && (
        <section className="flex flex-col gap-4">
          {/* Filters + Export */}
          <div className="p-4 bg-surface-container-low rounded-xl border border-surface-container flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
            <div className="relative flex-1 lg:max-w-sm">
              <span className="material-symbols-outlined absolute left-3 top-2.5 text-on-surface-variant text-[18px]">
                search
              </span>
              <input
                type="text"
                placeholder="Buscar por nombre, correo o UID..."
                value={searchQuery}
                onChange={e => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                className="w-full min-h-[40px] pl-9 pr-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface placeholder:text-on-surface-variant/70 border border-transparent focus:border-primary focus:outline-hidden"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedRole}
                onChange={e => {
                  setSelectedRole(e.target.value as UserRole | 'all');
                  setPage(1);
                }}
                aria-label="Filtrar por rol"
                className="min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
              >
                <option value="all">Todos los roles</option>
                <option value="athlete">Atletas</option>
                <option value="nutritionist">Nutricionistas</option>
                <option value="admin">Administradores</option>
                <option value="superadmin">Superadministradores</option>
              </select>

              <select
                value={selectedStatus}
                onChange={e => {
                  setSelectedStatus(e.target.value as AccountAccessStatus | 'all');
                  setPage(1);
                }}
                aria-label="Filtrar por estado"
                className="min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
              >
                <option value="all">Todos los estados</option>
                <option value="active">Activos</option>
                <option value="suspended">Suspendidos</option>
                <option value="pending_verification">Sin verificar</option>
              </select>

              <select
                value={String(selectedVerified)}
                onChange={e => {
                  const val = e.target.value;
                  setSelectedVerified(val === 'all' ? 'all' : val === 'true');
                  setPage(1);
                }}
                aria-label="Filtrar por verificación de correo"
                className="min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
              >
                <option value="all">Correo (Todos)</option>
                <option value="true">Verificado</option>
                <option value="false">No verificado</option>
              </select>

              <select
                value={`${sortBy}:${sortOrder}`}
                onChange={e => {
                  const [nextBy, nextOrder] = e.target.value.split(':') as [
                    typeof sortBy,
                    typeof sortOrder,
                  ];
                  setSortBy(nextBy);
                  setSortOrder(nextOrder);
                  setPage(1);
                }}
                aria-label="Ordenar usuarios"
                className="min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
              >
                <option value="createdAt:desc">Registro más reciente</option>
                <option value="lastSignInAt:desc">Último acceso</option>
                <option value="displayName:asc">Nombre (A–Z)</option>
                <option value="email:asc">Correo (A–Z)</option>
              </select>

              <button
                type="button"
                onClick={handleExportUsersCsv}
                disabled={users.length === 0}
                className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
              >
                <span className="material-symbols-outlined text-[16px]">download</span>
                <span>Exportar CSV</span>
              </button>
            </div>
          </div>

          {/* Directory Surface */}
          <div className="bg-surface-container-low rounded-xl border border-surface-container overflow-hidden">
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-surface-container bg-surface-container/40 text-[11px] text-on-surface-variant font-semibold">
                    <th className="py-3 px-4">Usuario</th>
                    <th className="py-3 px-4">Correo</th>
                    <th className="py-3 px-4">Rol</th>
                    <th className="py-3 px-4">Estado</th>
                    <th className="py-3 px-4">Correo</th>
                    <th className="py-3 px-4">Registro</th>
                    <th className="py-3 px-4">Último acceso</th>
                    <th className="py-3 px-4 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container text-xs">
                  {loadingUsers ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-on-surface-variant">
                        <div className="flex flex-col items-center justify-center gap-2">
                          <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                          <span>Cargando directorio de usuarios...</span>
                        </div>
                      </td>
                    </tr>
                  ) : users.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-on-surface-variant">
                        <p className="font-medium text-on-surface">
                          No se encontraron usuarios con los filtros actuales.
                        </p>
                        <p className="text-[11px] mt-1">
                          Ajusta el buscador o invita un nuevo usuario a la plataforma.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    users.map(u => {
                      const isSelf = u.uid === currentUser?.id;
                      return (
                        <tr
                          key={u.uid}
                          onClick={() => void handleOpenInspector(u.uid)}
                          className="hover:bg-surface-container/40 transition-colors cursor-pointer"
                        >
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2.5 min-w-0">
                              {u.avatarUrl ? (
                                <img
                                  src={u.avatarUrl}
                                  alt={u.displayName}
                                  className="w-8 h-8 rounded-lg object-cover shrink-0 border border-surface-container"
                                />
                              ) : (
                                <div className="w-8 h-8 rounded-lg bg-surface-container flex items-center justify-center text-primary font-bold text-xs shrink-0">
                                  {(u.displayName || u.email).charAt(0).toUpperCase()}
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="font-semibold text-on-surface truncate">
                                  {u.displayName}
                                  {isSelf && (
                                    <span className="ml-1.5 text-[11px] font-medium text-primary">
                                      (Tú)
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-on-surface-variant font-mono truncate">
                                  {u.uid}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono text-on-surface">{u.email}</td>
                          <td className="py-3 px-4 font-medium text-on-surface">
                            {formatRoleLabel(u.role)}
                          </td>
                          <td className={`py-3 px-4 ${getAccountStatusClass(u.accountStatus)}`}>
                            {getAccountStatusLabel(u.accountStatus)}
                          </td>
                          <td className="py-3 px-4 text-on-surface-variant">
                            {u.emailVerified ? 'Verificado' : 'Pendiente'}
                          </td>
                          <td className="py-3 px-4 text-on-surface-variant tabular-nums">
                            {formatDateTimeEs(u.createdAt)}
                          </td>
                          <td className="py-3 px-4 text-on-surface-variant tabular-nums">
                            {u.lastSignInAt ? formatDateTimeEs(u.lastSignInAt) : 'Sin acceso'}
                          </td>
                          <td className="py-3 px-4 text-right" onClick={e => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => void handleOpenInspector(u.uid)}
                              className="min-h-[36px] px-2.5 py-1.5 rounded-lg text-primary hover:bg-surface-container font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              <span>Inspeccionar</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-surface-container">
              {loadingUsers ? (
                <div className="py-10 text-center text-xs text-on-surface-variant">
                  Cargando directorio de usuarios...
                </div>
              ) : users.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-on-surface-variant">
                  No se encontraron usuarios con los filtros actuales.
                </div>
              ) : (
                users.map(u => {
                  const isSelf = u.uid === currentUser?.id;
                  return (
                    <button
                      type="button"
                      key={u.uid}
                      onClick={() => void handleOpenInspector(u.uid)}
                      className="w-full text-left p-4 hover:bg-surface-container/40 transition-colors flex flex-col gap-1.5 cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-on-surface truncate">
                          {u.displayName}
                          {isSelf && <span className="ml-1 text-xs text-primary">(Tú)</span>}
                        </span>
                        <span className={`text-xs shrink-0 ${getAccountStatusClass(u.accountStatus)}`}>
                          {getAccountStatusLabel(u.accountStatus)}
                        </span>
                      </div>
                      <span className="text-xs font-mono text-on-surface-variant truncate">
                        {u.email}
                      </span>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-on-surface-variant tabular-nums">
                        <span>{formatRoleLabel(u.role)}</span>
                        <span>·</span>
                        <span>{u.emailVerified ? 'Correo verificado' : 'Sin verificar'}</span>
                        <span>·</span>
                        <span>Último acceso: {u.lastSignInAt ? formatDateTimeEs(u.lastSignInAt) : 'Nunca'}</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Pagination */}
            <div className="py-3 px-4 bg-surface-container/30 border-t border-surface-container flex items-center justify-between text-xs text-on-surface-variant">
              <span className="tabular-nums">
                Mostrando {users.length} de {totalCount} usuarios
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  disabled={page <= 1}
                  aria-label="Página anterior"
                  className="min-h-[36px] min-w-[36px] rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface disabled:opacity-40 inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-base">chevron_left</span>
                </button>
                <span className="px-2 font-semibold tabular-nums">
                  {page} / {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                  aria-label="Página siguiente"
                  className="min-h-[36px] min-w-[36px] rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface disabled:opacity-40 inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-base">chevron_right</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 5. TAB 2: Invitations */}
      {activeTab === 'invitations' && (
        <section className="flex flex-col gap-4">
          <div className="p-4 bg-surface-container-low rounded-xl border border-surface-container flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={inviteStatusFilter}
                onChange={e =>
                  setInviteStatusFilter(e.target.value as AdminInvitationModel['status'] | 'all')
                }
                aria-label="Filtrar invitaciones por estado"
                className="min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
              >
                <option value="all">Todas las invitaciones</option>
                <option value="pending">Pendientes</option>
                <option value="redeemed">Canjeadas</option>
                <option value="revoked">Revocadas</option>
                <option value="expired">Expiradas</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => {
                setGeneratedInviteLink(null);
                setInviteCopied(false);
                setInviteEmail('');
                setInviteRole('athlete');
                setIsInviteModalOpen(true);
              }}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-primary hover:bg-primary/90 text-on-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span className="material-symbols-outlined text-[16px]">add</span>
              <span>Nueva invitación</span>
            </button>
          </div>

          <div className="bg-surface-container-low rounded-xl border border-surface-container overflow-hidden">
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-surface-container bg-surface-container/40 text-[11px] text-on-surface-variant font-semibold">
                    <th className="py-3 px-4">Correo invitado</th>
                    <th className="py-3 px-4">Rol asignado</th>
                    <th className="py-3 px-4">Estado</th>
                    <th className="py-3 px-4">Emitida por</th>
                    <th className="py-3 px-4">Creada</th>
                    <th className="py-3 px-4">Expira</th>
                    <th className="py-3 px-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container text-xs">
                  {loadingInvitations ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-on-surface-variant">
                        Cargando invitaciones criptográficas...
                      </td>
                    </tr>
                  ) : invitations.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-on-surface-variant">
                        No hay invitaciones registradas para este filtro.
                      </td>
                    </tr>
                  ) : (
                    invitations.map(inv => (
                      <tr key={inv.inviteId} className="hover:bg-surface-container/30 transition-colors">
                        <td className="py-3 px-4 font-mono text-on-surface">
                          {inv.emailNormalized}
                        </td>
                        <td className="py-3 px-4 font-medium text-on-surface">
                          {formatRoleLabel(inv.targetRole)}
                        </td>
                        <td className={`py-3 px-4 ${getInviteStatusClass(inv.status)}`}>
                          {INVITE_STATUS_LABELS[inv.status]}
                        </td>
                        <td className="py-3 px-4 text-on-surface-variant font-mono">
                          {inv.createdByEmail || inv.createdBy}
                        </td>
                        <td className="py-3 px-4 text-on-surface-variant tabular-nums">
                          {formatDateTimeEs(inv.createdAt)}
                        </td>
                        <td className="py-3 px-4 text-on-surface-variant tabular-nums">
                          {formatDateTimeEs(inv.expiresAt)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {inv.status === 'pending' ? (
                            <button
                              type="button"
                              onClick={() => {
                                setRevokeReason('');
                                setRevokeTargetInv(inv);
                              }}
                              className="min-h-[36px] px-3 py-1.5 rounded-lg text-error hover:bg-error-container/15 font-medium transition-colors cursor-pointer"
                            >
                              Revocar
                            </button>
                          ) : (
                            <span className="text-on-surface-variant/60">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile List */}
            <div className="md:hidden divide-y divide-surface-container">
              {loadingInvitations ? (
                <div className="py-10 text-center text-xs text-on-surface-variant">
                  Cargando invitaciones...
                </div>
              ) : invitations.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-on-surface-variant">
                  No hay invitaciones registradas para este filtro.
                </div>
              ) : (
                invitations.map(inv => (
                  <div key={inv.inviteId} className="p-4 flex flex-col gap-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-on-surface truncate">
                        {inv.emailNormalized}
                      </span>
                      <span className={getInviteStatusClass(inv.status)}>
                        {INVITE_STATUS_LABELS[inv.status]}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-on-surface-variant tabular-nums">
                      <span>Rol: {formatRoleLabel(inv.targetRole)}</span>
                      <span>·</span>
                      <span>Expira: {formatDateTimeEs(inv.expiresAt)}</span>
                    </div>
                    {inv.status === 'pending' && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setRevokeReason('');
                            setRevokeTargetInv(inv);
                          }}
                          className="min-h-[40px] px-3 py-1.5 rounded-lg border border-error/30 text-error font-medium cursor-pointer"
                        >
                          Revocar invitación
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      )}

      {/* 6. TAB 3: Security Audit Logs */}
      {activeTab === 'audit' && (
        <section className="flex flex-col gap-4">
          <div className="p-4 bg-surface-container-low rounded-xl border border-surface-container flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
            {/* Quick Filters */}
            <div className="flex flex-wrap items-center gap-1 p-1 bg-surface-container rounded-lg w-fit">
              {(
                [
                  { id: 'all', label: 'Todos' },
                  { id: 'access', label: 'Accesos' },
                  { id: 'invitations', label: 'Invitaciones' },
                  { id: 'security', label: 'Cambios de rol y seguridad' },
                ] as const
              ).map(item => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setAuditQuickFilter(item.id)}
                  className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    auditQuickFilter === item.id
                      ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="relative sm:w-64">
                <span className="material-symbols-outlined absolute left-3 top-2.5 text-on-surface-variant text-[18px]">
                  search
                </span>
                <input
                  type="text"
                  placeholder="Filtrar por actor, correo o motivo..."
                  value={auditSearch}
                  onChange={e => setAuditSearch(e.target.value)}
                  className="w-full min-h-[40px] pl-9 pr-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface placeholder:text-on-surface-variant/70 border border-transparent focus:border-primary focus:outline-hidden"
                />
              </div>

              <button
                type="button"
                onClick={handleExportAuditCsv}
                disabled={filteredAuditLogs.length === 0}
                className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
              >
                <span className="material-symbols-outlined text-[16px]">download</span>
                <span>Exportar CSV</span>
              </button>
            </div>
          </div>

          <div className="bg-surface-container-low rounded-xl border border-surface-container overflow-hidden">
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-surface-container bg-surface-container/40 text-[11px] text-on-surface-variant font-semibold">
                    <th className="py-3 px-4">Fecha y hora</th>
                    <th className="py-3 px-4">Evento</th>
                    <th className="py-3 px-4">Detalle</th>
                    <th className="py-3 px-4">Actor</th>
                    <th className="py-3 px-4">Usuario objetivo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container text-xs">
                  {loadingAudit ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-on-surface-variant">
                        Cargando eventos de auditoría...
                      </td>
                    </tr>
                  ) : filteredAuditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-on-surface-variant">
                        No hay eventos registrados para este filtro.
                      </td>
                    </tr>
                  ) : (
                    filteredAuditLogs.map(log => {
                      const translated = translateAuditLog(log);
                      const toneClass =
                        translated.tone === 'danger'
                          ? 'text-error font-semibold'
                          : translated.tone === 'warning'
                            ? 'text-amber-600 dark:text-amber-400 font-semibold'
                            : translated.tone === 'success'
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : translated.tone === 'primary'
                                ? 'text-primary font-semibold'
                                : 'text-on-surface font-semibold';
                      return (
                        <tr key={log.eventId} className="hover:bg-surface-container/30 transition-colors">
                          <td className="py-3 px-4 text-on-surface-variant tabular-nums whitespace-nowrap">
                            {formatDateTimeEs(log.timestamp)}
                          </td>
                          <td className={`py-3 px-4 whitespace-nowrap ${toneClass}`}>
                            {translated.label}
                          </td>
                          <td className="py-3 px-4 text-on-surface">
                            {translated.detailSummary}
                          </td>
                          <td className="py-3 px-4 text-on-surface-variant font-mono">
                            {log.actorEmail || log.actorUid} · {formatRoleLabel(log.actorRole)}
                          </td>
                          <td className="py-3 px-4 text-on-surface-variant font-mono">
                            {log.targetEmail || log.targetUid || '—'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile List */}
            <div className="md:hidden divide-y divide-surface-container">
              {loadingAudit ? (
                <div className="py-10 text-center text-xs text-on-surface-variant">
                  Cargando auditoría...
                </div>
              ) : filteredAuditLogs.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-on-surface-variant">
                  No hay eventos registrados para este filtro.
                </div>
              ) : (
                filteredAuditLogs.map(log => {
                  const translated = translateAuditLog(log);
                  return (
                    <div key={log.eventId} className="p-4 flex flex-col gap-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-on-surface">{translated.label}</span>
                        <span className="text-[11px] text-on-surface-variant tabular-nums shrink-0">
                          {formatDateTimeEs(log.timestamp)}
                        </span>
                      </div>
                      <p className="text-on-surface-variant">{translated.detailSummary}</p>
                      <span className="text-[11px] text-on-surface-variant font-mono">
                        Actor: {log.actorEmail || log.actorUid}
                        {log.targetEmail ? ` · Objetivo: ${log.targetEmail}` : ''}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </section>
      )}

      {/* 7. Detailed User Inspector Drawer */}
      <UserInspectorModal
        isOpen={isInspectorOpen}
        loading={isInspectorLoading}
        user={detailUser}
        entityCounts={detailEntityCounts}
        recentLogs={detailLogs}
        currentUserId={currentUser?.id}
        isSuperadmin={isSuperadmin}
        isActionSubmitting={isActionSubmitting}
        onClose={() => setIsInspectorOpen(false)}
        onOpenRoleModal={() => {
          if (!detailUser) return;
          setNewTargetRole(detailUser.role);
          setActionReason('');
          setIsRoleModalOpen(true);
        }}
        onOpenStatusModal={() => {
          setActionReason('');
          setIsStatusModalOpen(true);
        }}
        onForceRevokeSessions={handleForceRevokeSessions}
        onRequestPasswordReset={handlePasswordReset}
        onCopyUid={uid => void handleCopyText(uid, 'UID copiado al portapapeles.')}
      />

      {/* 8. Invite Creation Modal */}
      {isInviteModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="invite-modal-title"
        >
          <div
            className="fixed inset-0 bg-inverse-surface/40 backdrop-blur-xs"
            onClick={() => setIsInviteModalOpen(false)}
          />
          <div className="relative w-full max-w-md bg-surface-container-lowest rounded-2xl p-5 shadow-xl z-10 border border-surface-container">
            <h3 id="invite-modal-title" className="text-base font-bold text-on-surface">
              Invitar nuevo usuario
            </h3>
            <p className="text-xs text-on-surface-variant mt-1">
              Genera un token SHA-256 de un solo uso válido por 7 días.
            </p>

            {generatedInviteLink ? (
              <div className="mt-4 flex flex-col gap-3">
                <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-emerald-700 dark:text-emerald-300 text-xs">
                  <p className="font-semibold">Invitación creada</p>
                  <p className="mt-0.5">
                    Comparte este enlace directo con el destinatario para que active su cuenta:
                  </p>
                </div>
                <div className="p-3 bg-surface-container rounded-xl font-mono text-xs break-all border border-surface-container-highest select-all">
                  {generatedInviteLink}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await handleCopyText(generatedInviteLink, 'Enlace de invitación copiado.');
                    setInviteCopied(true);
                  }}
                  className="min-h-[44px] w-full py-2 px-4 rounded-xl bg-primary text-on-primary font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-base">
                    {inviteCopied ? 'check' : 'content_copy'}
                  </span>
                  <span>{inviteCopied ? 'Enlace copiado' : 'Copiar enlace al portapapeles'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsInviteModalOpen(false)}
                  className="min-h-[44px] w-full py-2 px-4 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-medium cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            ) : (
              <form onSubmit={handleCreateInvitation} className="mt-4 flex flex-col gap-4">
                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                    Correo electrónico del destinatario
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="atleta@vigorcore.com"
                    value={inviteEmail}
                    onChange={e => setInviteEmail(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                    Rol a asignar
                  </label>
                  <select
                    value={inviteRole}
                    onChange={e => setInviteRole(e.target.value as 'athlete' | 'nutritionist' | 'admin')}
                    className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
                  >
                    <option value="athlete">Atleta (acceso estándar)</option>
                    <option value="nutritionist">Nutricionista (seguimiento de clientes)</option>
                    {isSuperadmin && (
                      <option value="admin">Administrador (gestión de usuarios)</option>
                    )}
                  </select>
                  {!isSuperadmin && (
                    <span className="text-[11px] text-on-surface-variant mt-1 block">
                      Solo superadministradores pueden invitar administradores.
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 mt-1">
                  <button
                    type="button"
                    onClick={() => setIsInviteModalOpen(false)}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container text-on-surface text-xs font-medium cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isActionSubmitting}
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-xs disabled:opacity-50 cursor-pointer"
                  >
                    {isActionSubmitting ? 'Generando...' : 'Generar invitación'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* 9. Suspend / Reactivate Modal */}
      {isStatusModalOpen && detailUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="status-modal-title"
        >
          <div
            className="fixed inset-0 bg-inverse-surface/40 backdrop-blur-xs"
            onClick={() => setIsStatusModalOpen(false)}
          />
          <div className="relative w-full max-w-md bg-surface-container-lowest rounded-2xl p-5 shadow-xl z-10 border border-surface-container">
            <h3 id="status-modal-title" className="text-base font-bold text-on-surface">
              {detailUser.accountStatus === 'suspended'
                ? 'Confirmar reactivación'
                : 'Confirmar suspensión'}
            </h3>
            <p className="text-xs text-on-surface-variant mt-1">
              {detailUser.accountStatus === 'suspended'
                ? `La cuenta de ${detailUser.displayName} volverá a quedar habilitada para iniciar sesión.`
                : `La cuenta de ${detailUser.displayName} quedará bloqueada en PostgreSQL y todas sus sesiones activas serán invalidadas de inmediato.`}
            </p>

            <div className="mt-4 flex flex-col gap-3">
              <div>
                <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                  Motivo administrativo (requerido para auditoría)
                </label>
                <textarea
                  rows={3}
                  required
                  placeholder="Describe el motivo de la acción..."
                  value={actionReason}
                  onChange={e => setActionReason(e.target.value)}
                  className="w-full px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
                />
              </div>

              <div className="flex items-center justify-end gap-2 mt-1">
                <button
                  type="button"
                  onClick={() => setIsStatusModalOpen(false)}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container text-on-surface text-xs font-medium cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleToggleAccountStatus}
                  disabled={isActionSubmitting || !actionReason.trim() || isInspectingSelf}
                  className={`min-h-[40px] px-4 py-2 rounded-lg font-semibold text-xs text-white disabled:opacity-50 cursor-pointer ${
                    detailUser.accountStatus === 'suspended'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {isActionSubmitting ? 'Procesando...' : 'Confirmar acción'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 10. Change Role Modal (Superadmin Only) */}
      {isRoleModalOpen && detailUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="role-modal-title"
        >
          <div
            className="fixed inset-0 bg-inverse-surface/40 backdrop-blur-xs"
            onClick={() => setIsRoleModalOpen(false)}
          />
          <div className="relative w-full max-w-md bg-surface-container-lowest rounded-2xl p-5 shadow-xl z-10 border border-surface-container">
            <h3 id="role-modal-title" className="text-base font-bold text-on-surface">
              Modificar rol RBAC
            </h3>
            <p className="text-xs text-on-surface-variant mt-1">
              El nuevo rol se persistirá en PostgreSQL e incrementará el control de versión del perfil en las próximas validaciones de sesión.
            </p>

            <div className="mt-4 flex flex-col gap-3">
              <div>
                <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                  Rol asignado
                </label>
                <select
                  value={newTargetRole}
                  disabled={isInspectingSelf}
                  onChange={e => setNewTargetRole(e.target.value as UserRole)}
                  className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden disabled:opacity-50"
                >
                  <option value="athlete">Atleta (acceso estándar)</option>
                  <option value="nutritionist">Nutricionista (seguimiento de clientes)</option>
                  <option value="admin">Administrador (gestión operativa)</option>
                  <option value="superadmin">Superadministrador (gobernanza total)</option>
                </select>
                {isInspectingSelf && (
                  <span className="text-[11px] text-error mt-1 block">
                    Por seguridad, no puedes degradar ni cambiar tu propio rol.
                  </span>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                  Justificación administrativa
                </label>
                <input
                  type="text"
                  placeholder="Motivo del cambio de rol..."
                  value={actionReason}
                  onChange={e => setActionReason(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
                />
              </div>

              <div className="flex items-center justify-end gap-2 mt-1">
                <button
                  type="button"
                  onClick={() => setIsRoleModalOpen(false)}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container text-on-surface text-xs font-medium cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleChangeRole}
                  disabled={
                    isActionSubmitting ||
                    isInspectingSelf ||
                    newTargetRole === detailUser.role
                  }
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-xs disabled:opacity-50 cursor-pointer"
                >
                  {isActionSubmitting ? 'Guardando...' : 'Aplicar rol'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 11. Revoke Invitation Confirmation Modal */}
      {revokeTargetInv && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="revoke-invite-title"
        >
          <div
            className="fixed inset-0 bg-inverse-surface/40 backdrop-blur-xs"
            onClick={() => setRevokeTargetInv(null)}
          />
          <div className="relative w-full max-w-md bg-surface-container-lowest rounded-2xl p-5 shadow-xl z-10 border border-surface-container">
            <h3 id="revoke-invite-title" className="text-base font-bold text-on-surface">
              Revocar invitación pendiente
            </h3>
            <p className="text-xs text-on-surface-variant mt-1">
              El enlace enviado a{' '}
              <span className="font-mono text-on-surface">{revokeTargetInv.emailNormalized}</span>{' '}
              quedará anulado de inmediato.
            </p>

            <div className="mt-4 flex flex-col gap-3">
              <div>
                <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                  Motivo (opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ej. Solicitud cancelada o correo incorrecto..."
                  value={revokeReason}
                  onChange={e => setRevokeReason(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
                />
              </div>

              <div className="flex items-center justify-end gap-2 mt-1">
                <button
                  type="button"
                  onClick={() => setRevokeTargetInv(null)}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container text-on-surface text-xs font-medium cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleRevokeInvitationConfirm}
                  disabled={isActionSubmitting}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs disabled:opacity-50 cursor-pointer"
                >
                  {isActionSubmitting ? 'Revocando...' : 'Confirmar revocación'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 7. TAB 4: Global Verified Food Catalog */}
      {activeTab === 'foods' && (
        <section className="flex flex-col gap-4">
          <div className="p-4 bg-surface-container-low rounded-xl border border-surface-container flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
            <div className="flex flex-col sm:flex-row gap-2 flex-1">
              <div className="relative flex-1 lg:max-w-sm">
                <span className="material-symbols-outlined absolute left-3 top-2.5 text-on-surface-variant text-[18px]">
                  search
                </span>
                <input
                  type="text"
                  placeholder="Buscar alimento global..."
                  value={foodSearch}
                  onChange={e => setFoodSearch(e.target.value)}
                  className="w-full min-h-[40px] pl-9 pr-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface placeholder:text-on-surface-variant/70 border border-transparent focus:border-primary focus:outline-hidden"
                />
              </div>

              <select
                value={foodCategoryFilter}
                onChange={e => setFoodCategoryFilter(e.target.value as HybridFoodCategory | 'all')}
                aria-label="Filtrar categoría de alimentos"
                className="min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
              >
                <option value="all">Todas las categorías</option>
                {HYBRID_FOOD_CATEGORIES.map(cat => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setImportFoodsJson('');
                  setIsImportFoodsModalOpen(true);
                }}
                className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <span className="material-symbols-outlined text-[16px]">upload_file</span>
                <span>Importar JSON</span>
              </button>

              <button
                type="button"
                onClick={openCreateFoodModal}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-primary hover:bg-primary/90 text-on-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <span className="material-symbols-outlined text-[16px]">add</span>
                <span>Nuevo alimento</span>
              </button>
            </div>
          </div>

          <div className="bg-surface-container-low rounded-xl border border-surface-container overflow-hidden">
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-surface-container bg-surface-container/40 text-[11px] text-on-surface-variant font-semibold">
                    <th className="py-3 px-4">Alimento (100 g)</th>
                    <th className="py-3 px-4">Categoría</th>
                    <th className="py-3 px-4">Origen</th>
                    <th className="py-3 px-4 text-right">Kcal</th>
                    <th className="py-3 px-4 text-right">Prot (g)</th>
                    <th className="py-3 px-4 text-right">Carbs (g)</th>
                    <th className="py-3 px-4 text-right">Grasa (g)</th>
                    <th className="py-3 px-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container text-xs">
                  {loadingFoods ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-on-surface-variant">
                        Cargando catálogo global verificado...
                      </td>
                    </tr>
                  ) : filteredGlobalFoods.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-on-surface-variant">
                        No hay alimentos que coincidan con tu búsqueda.
                      </td>
                    </tr>
                  ) : (
                    filteredGlobalFoods.map(food => (
                      <tr key={food.id} className="hover:bg-surface-container/30 transition-colors">
                        <td className="py-3 px-4 font-semibold text-on-surface">{food.name}</td>
                        <td className="py-3 px-4 text-on-surface-variant">{food.category}</td>
                        <td className="py-3 px-4 text-on-surface-variant">{food.sourceLabel}</td>
                        <td className="py-3 px-4 text-right font-semibold text-on-surface tabular-nums">
                          {food.caloriesPer100g}
                        </td>
                        <td className="py-3 px-4 text-right text-primary font-semibold tabular-nums">
                          {food.proteinPer100g}
                        </td>
                        <td className="py-3 px-4 text-right text-on-surface tabular-nums">
                          {food.carbsPer100g}
                        </td>
                        <td className="py-3 px-4 text-right text-on-surface tabular-nums">
                          {food.fatsPer100g}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            <button
                              type="button"
                              onClick={() => openEditFoodModal(food)}
                              className="min-h-[36px] px-2.5 py-1 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface font-medium cursor-pointer whitespace-nowrap"
                            >
                              Editar
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTargetFood(food)}
                              className="min-h-[36px] px-2.5 py-1 rounded-lg border border-error/30 text-error hover:bg-error-container/20 font-medium cursor-pointer whitespace-nowrap"
                            >
                              Eliminar
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-surface-container">
              {loadingFoods ? (
                <div className="py-10 text-center text-xs text-on-surface-variant">
                  Cargando catálogo global verificado...
                </div>
              ) : filteredGlobalFoods.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-on-surface-variant">
                  No hay alimentos que coincidan con tu búsqueda.
                </div>
              ) : (
                filteredGlobalFoods.map(food => (
                  <div key={food.id} className="p-4 flex flex-col gap-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-on-surface truncate">{food.name}</p>
                        <p className="text-[11px] text-on-surface-variant mt-0.5">
                          {food.category} · {food.sourceLabel}
                        </p>
                      </div>
                      <span className="font-bold text-on-surface tabular-nums shrink-0">
                        {food.caloriesPer100g} kcal
                      </span>
                    </div>
                    <div className="text-[11px] text-on-surface-variant tabular-nums">
                      P {food.proteinPer100g}g · C {food.carbsPer100g}g · G {food.fatsPer100g}g / 100g
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => openEditFoodModal(food)}
                        className="min-h-[40px] px-3 py-1.5 rounded-lg bg-surface-container text-on-surface font-medium cursor-pointer"
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTargetFood(food)}
                        className="min-h-[40px] px-3 py-1.5 rounded-lg border border-error/30 text-error font-medium cursor-pointer"
                      >
                        Eliminar
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      )}

      {/* 12. Create / Edit Global Food Modal */}
      {isFoodModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="global-food-modal-title"
        >
          <div
            className="fixed inset-0 bg-inverse-surface/40 backdrop-blur-xs"
            onClick={() => setIsFoodModalOpen(false)}
          />
          <div className="relative w-full max-w-md bg-surface-container-lowest rounded-2xl p-5 shadow-xl z-10 border border-surface-container">
            <h3 id="global-food-modal-title" className="text-base font-bold text-on-surface">
              {editingGlobalFood ? 'Editar alimento global' : 'Nuevo alimento verificado'}
            </h3>
            <p className="text-xs text-on-surface-variant mt-1">
              Visible inmediatamente para todos los atletas en Neon DB (valores por 100 g).
            </p>

            <form onSubmit={handleSaveGlobalFood} className="mt-4 flex flex-col gap-3">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="text-xs font-semibold text-on-surface-variant">Nombre *</label>
                  <button
                    type="button"
                    onClick={handleEstimateAdminFood}
                    disabled={isEstimatingAdminFood || isSavingGlobalFood}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg border border-primary/30 bg-primary/10 hover:bg-primary/20 text-primary text-xs font-semibold inline-flex items-center gap-1 transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[15px]">auto_awesome</span>
                    <span>{isEstimatingAdminFood ? 'Estimando...' : 'Completar macros con IA'}</span>
                  </button>
                </div>
                <input
                  type="text"
                  required
                  value={foodFormName}
                  onChange={e => setFoodFormName(e.target.value)}
                  placeholder="Ej. Pechuga de pollo sin piel"
                  className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                    Categoría *
                  </label>
                  <select
                    value={foodFormCategory}
                    onChange={e => setFoodFormCategory(e.target.value as HybridFoodCategory)}
                    className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
                  >
                    {HYBRID_FOOD_CATEGORIES.map(cat => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                    Etiqueta de origen
                  </label>
                  <input
                    type="text"
                    value={foodFormSourceLabel}
                    onChange={e => setFoodFormSourceLabel(e.target.value)}
                    placeholder="Base Verificada"
                    className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                    Calorías / 100 g *
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={foodFormCalories}
                    onChange={e => setFoodFormCalories(e.target.value)}
                    placeholder="165"
                    className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface tabular-nums border border-transparent focus:border-primary focus:outline-hidden"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                    Proteína / 100 g *
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={foodFormProtein}
                    onChange={e => setFoodFormProtein(e.target.value)}
                    placeholder="31"
                    className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface tabular-nums border border-transparent focus:border-primary focus:outline-hidden"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                    Carbohidratos / 100 g *
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={foodFormCarbs}
                    onChange={e => setFoodFormCarbs(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface tabular-nums border border-transparent focus:border-primary focus:outline-hidden"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                    Grasas / 100 g *
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={foodFormFats}
                    onChange={e => setFoodFormFats(e.target.value)}
                    placeholder="3.6"
                    className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface tabular-nums border border-transparent focus:border-primary focus:outline-hidden"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 mt-2">
                <button
                  type="button"
                  onClick={() => setIsFoodModalOpen(false)}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container text-on-surface text-xs font-medium cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingGlobalFood || isEstimatingAdminFood}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-xs disabled:opacity-50 cursor-pointer"
                >
                  {isSavingGlobalFood
                    ? 'Guardando...'
                    : editingGlobalFood
                      ? 'Guardar cambios'
                      : 'Publicar alimento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 13. Bulk Import Global Foods Modal */}
      {isImportFoodsModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="import-foods-title"
        >
          <div
            className="fixed inset-0 bg-inverse-surface/40 backdrop-blur-xs"
            onClick={() => setIsImportFoodsModalOpen(false)}
          />
          <div className="relative w-full max-w-lg bg-surface-container-lowest rounded-2xl p-5 shadow-xl z-10 border border-surface-container">
            <h3 id="import-foods-title" className="text-base font-bold text-on-surface">
              Importar alimentos globales (JSON)
            </h3>
            <p className="text-xs text-on-surface-variant mt-1">
              Pega un arreglo JSON con hasta 200 alimentos (`name`, `category`, `caloriesPer100g`,
              `proteinPer100g`, `carbsPer100g`, `fatsPer100g`).
            </p>

            <form onSubmit={handleImportGlobalFoodsSubmit} className="mt-4 flex flex-col gap-3">
              <textarea
                rows={8}
                required
                value={importFoodsJson}
                onChange={e => setImportFoodsJson(e.target.value)}
                placeholder={'[\n  {\n    "name": "Lenteja cocida",\n    "category": "Carbohidratos",\n    "caloriesPer100g": 116,\n    "proteinPer100g": 9,\n    "carbsPer100g": 20,\n    "fatsPer100g": 0.4,\n    "sourceLabel": "Base Verificada"\n  }\n]'}
                className="w-full p-3 bg-surface-container rounded-lg text-xs font-mono text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
              />

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsImportFoodsModalOpen(false)}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container text-on-surface text-xs font-medium cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isImportingFoods}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-xs disabled:opacity-50 cursor-pointer"
                >
                  {isImportingFoods ? 'Importando...' : 'Importar lote'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 14. Delete Global Food Confirmation Modal */}
      {deleteTargetFood && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-food-title"
        >
          <div
            className="fixed inset-0 bg-inverse-surface/40 backdrop-blur-xs"
            onClick={() => setDeleteTargetFood(null)}
          />
          <div className="relative w-full max-w-md bg-surface-container-lowest rounded-2xl p-5 shadow-xl z-10 border border-surface-container">
            <h3 id="delete-food-title" className="text-base font-bold text-on-surface">
              Eliminar alimento global
            </h3>
            <p className="text-xs text-on-surface-variant mt-1">
              ¿Deseas eliminar <strong className="text-on-surface">{deleteTargetFood.name}</strong>{' '}
              del catálogo verificado? Dejará de aparecer en nuevas búsquedas.
            </p>

            <div className="flex items-center justify-end gap-2 mt-4">
              <button
                type="button"
                onClick={() => setDeleteTargetFood(null)}
                className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container text-on-surface text-xs font-medium cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteGlobalFood}
                disabled={isSavingGlobalFood}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs disabled:opacity-50 cursor-pointer"
              >
                {isSavingGlobalFood ? 'Eliminando...' : 'Confirmar eliminación'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 8. TAB 5: Global Verified Exercise Catalog */}
      {activeTab === 'exercises' && (
        <section className="flex flex-col gap-4">
          <div className="p-4 bg-surface-container-low rounded-xl border border-surface-container flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
            <div className="flex flex-col sm:flex-row gap-2 flex-1 flex-wrap">
              <div className="relative flex-1 min-w-[200px] lg:max-w-xs">
                <span className="material-symbols-outlined absolute left-3 top-2.5 text-on-surface-variant text-[18px]">
                  search
                </span>
                <input
                  type="text"
                  placeholder="Buscar ejercicio, equipo o notas..."
                  value={exerciseSearch}
                  onChange={e => setExerciseSearch(e.target.value)}
                  className="w-full min-h-[40px] pl-9 pr-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface placeholder:text-on-surface-variant/70 border border-transparent focus:border-primary focus:outline-hidden"
                />
              </div>

              <select
                value={exerciseMacroFilter}
                onChange={e => {
                  const next = e.target.value as MuscleMacroRegion | 'all';
                  setExerciseMacroFilter(next);
                  setExerciseSubgroupFilter('all');
                }}
                aria-label="Filtrar región muscular"
                className="min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
              >
                <option value="all">Todas las regiones</option>
                {MACRO_REGION_ORDER.map(region => (
                  <option key={region} value={region}>
                    {MACRO_REGION_META[region].label}
                  </option>
                ))}
              </select>

              <select
                value={exerciseSubgroupFilter}
                onChange={e => setExerciseSubgroupFilter(e.target.value as MuscleSubgroup | 'all')}
                aria-label="Filtrar subgrupo muscular"
                className="min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
              >
                <option value="all">Todos los subgrupos (15)</option>
                {(exerciseMacroFilter === 'all'
                  ? MUSCLE_SUBGROUP_ORDER
                  : MACRO_REGION_META[exerciseMacroFilter].subgroups
                ).map(subgroup => (
                  <option key={subgroup} value={subgroup}>
                    {MUSCLE_SUBGROUP_LABELS[subgroup]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setImportExercisesJson('');
                  setIsImportExercisesModalOpen(true);
                }}
                className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <span className="material-symbols-outlined text-[16px]">upload_file</span>
                <span>Importar JSON</span>
              </button>

              <button
                type="button"
                onClick={openCreateExerciseModal}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-primary hover:bg-primary/90 text-on-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <span className="material-symbols-outlined text-[16px]">add</span>
                <span>Nuevo ejercicio</span>
              </button>
            </div>
          </div>

          <div className="bg-surface-container-low rounded-xl border border-surface-container overflow-hidden">
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-surface-container bg-surface-container/40 text-[11px] text-on-surface-variant font-semibold">
                    <th className="py-3 px-4">Ejercicio</th>
                    <th className="py-3 px-4">Subgrupo muscular</th>
                    <th className="py-3 px-4">Equipamiento</th>
                    <th className="py-3 px-4">Modo de registro</th>
                    <th className="py-3 px-4 text-right">Descanso</th>
                    <th className="py-3 px-4">Notas técnicas</th>
                    <th className="py-3 px-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container text-xs">
                  {loadingExercises ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-on-surface-variant">
                        Cargando catálogo global de ejercicios...
                      </td>
                    </tr>
                  ) : filteredGlobalExercises.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-on-surface-variant">
                        No hay ejercicios que coincidan con tu búsqueda.
                      </td>
                    </tr>
                  ) : (
                    filteredGlobalExercises.map(ex => (
                      <tr key={ex.id} className="hover:bg-surface-container/30 transition-colors">
                        <td className="py-3 px-4 font-semibold text-on-surface">{ex.name}</td>
                        <td className="py-3 px-4 text-primary font-medium">
                          {formatMuscleSubgroupLabel(ex.muscleSubgroup, ex.name)}
                        </td>
                        <td className="py-3 px-4 text-on-surface-variant">{toEquipmentLabel(ex.equipment)}</td>
                        <td className="py-3 px-4">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-surface-container text-[11px] font-medium text-on-surface">
                            {TRACKING_MODE_LABELS[ex.trackingMode || 'weight_reps']}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-on-surface tabular-nums">
                          {ex.defaultRestSeconds}s
                        </td>
                        <td className="py-3 px-4 text-on-surface-variant max-w-xs truncate">
                          {ex.technicalNotes || '—'}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            <button
                              type="button"
                              onClick={() => openEditExerciseModal(ex)}
                              className="min-h-[36px] px-2.5 py-1 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface font-medium cursor-pointer whitespace-nowrap"
                            >
                              Editar
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTargetExercise(ex)}
                              className="min-h-[36px] px-2.5 py-1 rounded-lg border border-error/30 text-error hover:bg-error-container/20 font-medium cursor-pointer whitespace-nowrap"
                            >
                              Eliminar
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-surface-container">
              {loadingExercises ? (
                <div className="py-10 text-center text-xs text-on-surface-variant">
                  Cargando catálogo global de ejercicios...
                </div>
              ) : filteredGlobalExercises.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-on-surface-variant">
                  No hay ejercicios que coincidan con tu búsqueda.
                </div>
              ) : (
                filteredGlobalExercises.map(ex => (
                  <div key={ex.id} className="p-4 flex flex-col gap-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-on-surface truncate">{ex.name}</p>
                        <p className="text-[11px] text-primary font-medium mt-0.5">
                          {formatMuscleSubgroupLabel(ex.muscleSubgroup, ex.name)} · {toEquipmentLabel(ex.equipment)}
                        </p>
                      </div>
                      <span className="font-bold text-on-surface tabular-nums shrink-0">
                        {ex.defaultRestSeconds}s
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-on-surface-variant">
                      <span className="px-2 py-0.5 rounded bg-surface-container text-on-surface font-medium">
                        {TRACKING_MODE_LABELS[ex.trackingMode || 'weight_reps']}
                      </span>
                      {ex.technicalNotes && <span className="truncate">{ex.technicalNotes}</span>}
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => openEditExerciseModal(ex)}
                        className="min-h-[40px] px-3 py-1.5 rounded-lg bg-surface-container text-on-surface font-medium cursor-pointer"
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTargetExercise(ex)}
                        className="min-h-[40px] px-3 py-1.5 rounded-lg border border-error/30 text-error font-medium cursor-pointer"
                      >
                        Eliminar
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      )}

      {/* 15. Create / Edit Global Exercise Modal */}
      {isExerciseModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="global-exercise-modal-title"
        >
          <div
            className="fixed inset-0 bg-inverse-surface/40 backdrop-blur-xs"
            onClick={() => setIsExerciseModalOpen(false)}
          />
          <div className="relative w-full max-w-lg bg-surface-container-lowest rounded-2xl p-5 shadow-xl z-10 border border-surface-container max-h-[90vh] overflow-y-auto">
            <h3 id="global-exercise-modal-title" className="text-base font-bold text-on-surface">
              {editingGlobalExercise ? 'Editar ejercicio global' : 'Nuevo ejercicio verificado'}
            </h3>
            <p className="text-xs text-on-surface-variant mt-1">
              Visible inmediatamente para todos los atletas y para el Generador de Rutinas IA en Neon DB.
            </p>

            <form onSubmit={handleSaveGlobalExercise} className="mt-4 flex flex-col gap-3">
              <div>
                <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                  Nombre del ejercicio *
                </label>
                <input
                  type="text"
                  required
                  value={exFormName}
                  onChange={e => setExFormName(e.target.value)}
                  placeholder="Ej. Remo en máquina Hammer unilateral"
                  className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                    Subgrupo muscular (15 canónicos) *
                  </label>
                  <select
                    value={exFormSubgroup}
                    onChange={e => setExFormSubgroup(e.target.value as MuscleSubgroup)}
                    className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
                  >
                    {MACRO_REGION_ORDER.map(region => (
                      <optgroup key={region} label={MACRO_REGION_META[region].label}>
                        {MACRO_REGION_META[region].subgroups.map(sg => (
                          <option key={sg} value={sg}>
                            {MUSCLE_SUBGROUP_LABELS[sg]}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                    Equipamiento *
                  </label>
                  <select
                    value={exFormEquipment}
                    onChange={e => setExFormEquipment(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
                  >
                    {GLOBAL_EXERCISE_EQUIPMENT_OPTIONS.map(opt => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                    Modo de registro *
                  </label>
                  <select
                    value={exFormTrackingMode}
                    onChange={e => setExFormTrackingMode(e.target.value as ExerciseTrackingMode)}
                    className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
                  >
                    <option value="weight_reps">Peso × Reps</option>
                    <option value="bodyweight_reps">Peso corporal / Lastre</option>
                    <option value="distance_time">Distancia / Tiempo</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                    Descanso sugerido (seg) *
                  </label>
                  <input
                    type="number"
                    min={15}
                    max={600}
                    step={5}
                    required
                    value={exFormRestSeconds}
                    onChange={e => setExFormRestSeconds(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface tabular-nums border border-transparent focus:border-primary focus:outline-hidden"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
                  Notas técnicas y biomecánica
                </label>
                <textarea
                  rows={3}
                  maxLength={600}
                  value={exFormNotes}
                  onChange={e => setExFormNotes(e.target.value)}
                  placeholder="Ej. Control excéntrico de 2-3 s, escápulas retraídas y recorrido completo sin inercia."
                  className="w-full p-3 bg-surface-container rounded-lg text-xs text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
                />
              </div>

              <div className="flex items-center justify-end gap-2 mt-2">
                <button
                  type="button"
                  onClick={() => setIsExerciseModalOpen(false)}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container text-on-surface text-xs font-medium cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingGlobalExercise}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-xs disabled:opacity-50 cursor-pointer"
                >
                  {isSavingGlobalExercise
                    ? 'Guardando...'
                    : editingGlobalExercise
                      ? 'Guardar cambios'
                      : 'Publicar ejercicio'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 16. Bulk Import Global Exercises Modal */}
      {isImportExercisesModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="import-exercises-title"
        >
          <div
            className="fixed inset-0 bg-inverse-surface/40 backdrop-blur-xs"
            onClick={() => setIsImportExercisesModalOpen(false)}
          />
          <div className="relative w-full max-w-lg bg-surface-container-lowest rounded-2xl p-5 shadow-xl z-10 border border-surface-container">
            <h3 id="import-exercises-title" className="text-base font-bold text-on-surface">
              Importar ejercicios globales (JSON)
            </h3>
            <p className="text-xs text-on-surface-variant mt-1">
              Pega un arreglo JSON con hasta 200 ejercicios (`name`, `muscleSubgroup`, `equipment`,
              `trackingMode`, `defaultRestSeconds`, `technicalNotes`).
            </p>

            <form onSubmit={handleImportGlobalExercisesSubmit} className="mt-4 flex flex-col gap-3">
              <textarea
                rows={8}
                required
                value={importExercisesJson}
                onChange={e => setImportExercisesJson(e.target.value)}
                placeholder={'[\n  {\n    "name": "Remo en máquina Hammer unilateral",\n    "muscleSubgroup": "dorsal_ancho",\n    "equipment": "Máquina",\n    "trackingMode": "weight_reps",\n    "defaultRestSeconds": 90,\n    "technicalNotes": "Lleva el codo pegado al costado hacia la cadera."\n  }\n]'}
                className="w-full p-3 bg-surface-container rounded-lg text-xs font-mono text-on-surface border border-transparent focus:border-primary focus:outline-hidden"
              />

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsImportExercisesModalOpen(false)}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container text-on-surface text-xs font-medium cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isImportingExercises}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-xs disabled:opacity-50 cursor-pointer"
                >
                  {isImportingExercises ? 'Importando...' : 'Importar lote'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 17. Delete Global Exercise Confirmation Modal */}
      {deleteTargetExercise && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-exercise-title"
        >
          <div
            className="fixed inset-0 bg-inverse-surface/40 backdrop-blur-xs"
            onClick={() => setDeleteTargetExercise(null)}
          />
          <div className="relative w-full max-w-md bg-surface-container-lowest rounded-2xl p-5 shadow-xl z-10 border border-surface-container">
            <h3 id="delete-exercise-title" className="text-base font-bold text-on-surface">
              Eliminar ejercicio global
            </h3>
            <p className="text-xs text-on-surface-variant mt-1">
              ¿Deseas eliminar <strong className="text-on-surface">{deleteTargetExercise.name}</strong>{' '}
              del catálogo verificado? Tus rutinas e historiales existentes seguirán funcionando sin cambios.
            </p>

            <div className="flex items-center justify-end gap-2 mt-4">
              <button
                type="button"
                onClick={() => setDeleteTargetExercise(null)}
                className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container text-on-surface text-xs font-medium cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteGlobalExercise}
                disabled={isSavingGlobalExercise}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs disabled:opacity-50 cursor-pointer"
              >
                {isSavingGlobalExercise ? 'Eliminando...' : 'Confirmar eliminación'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
