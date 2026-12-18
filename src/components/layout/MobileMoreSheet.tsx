import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useTheme } from '../../context/ThemeContext';
import { NavigationPath } from '../../types';
import { getTodayLocalDateString } from '../../services/dateUtils';
import { UserAvatar } from './UserAvatar';
import { formatUserRoleLabel } from '../../utils/roleDisplay';

interface ShortcutItem {
  id: NavigationPath;
  label: string;
  icon: string;
}

export const MobileMoreSheet: React.FC = () => {
  const {
    currentPath,
    navigate,
    isMobileSidebarOpen,
    closeMobileSidebar,
    currentUser,
    currentUserRole,
    isAuthenticated,
    openAuthModal,
    logout,
    isLoggingOut,
    biometrics,
    updateBiometrics,
    recordBiometricLog,
    showToast,
    isDemoMode,
  } = useApp();

  const { theme, setTheme } = useTheme();

  const [isWeightFormOpen, setIsWeightFormOpen] = useState(false);
  const [weightInput, setWeightInput] = useState('');
  const [isSavingWeight, setIsSavingWeight] = useState(false);

  useEffect(() => {
    if (!isMobileSidebarOpen) {
      setIsWeightFormOpen(false);
      return;
    }
    const currentWeight = biometrics.weightKg > 0 ? biometrics.weightKg : 70;
    setWeightInput(String(Number(currentWeight.toFixed(1))));

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeMobileSidebar();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMobileSidebarOpen, biometrics.weightKg, closeMobileSidebar]);

  if (!isMobileSidebarOpen) {
    return null;
  }

  const isNutritionist = currentUserRole === 'nutritionist';
  const isAdmin = currentUserRole === 'admin' || currentUserRole === 'superadmin';

  const shortcuts: ShortcutItem[] = [
    { id: 'lista-de-compras', label: 'Lista de Compras', icon: 'shopping_cart' },
    { id: 'progreso-del-entrenamiento', label: 'Analítica', icon: 'trending_up' },
    { id: 'guia-y-ajustes', label: 'Protocolo Nutricional', icon: 'tune' },
    { id: 'menu-semanal', label: 'Plan Semanal', icon: 'calendar_view_week' },
    ...(isNutritionist
      ? [{ id: 'panel-nutricionista' as NavigationPath, label: 'Panel Nutricionista', icon: 'clinical_notes' }]
      : []),
    ...(isAdmin ? [{ id: 'admin-usuarios' as NavigationPath, label: 'Admin', icon: 'manage_accounts' }] : []),
  ];

  const handleGo = (path: NavigationPath) => {
    closeMobileSidebar();
    navigate(path);
  };

  const handleSaveWeight = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(weightInput.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 30 || parsed > 250) {
      showToast('Introduce un peso válido entre 30 y 250 kg.', 'warning');
      return;
    }

    const cleanWeight = Math.round(parsed * 10) / 10;
    const todayDateStr = isDemoMode ? '2024-10-24' : getTodayLocalDateString();

    setIsSavingWeight(true);
    try {
      const weightChanged =
        !Number.isFinite(biometrics.weightKg) || Math.abs(biometrics.weightKg - cleanWeight) >= 0.05;
      const result = weightChanged
        ? await updateBiometrics({ weightKg: cleanWeight }, { silent: true, logDate: todayDateStr })
        : await recordBiometricLog({ date: todayDateStr, weightKg: cleanWeight });

      if (result.success) {
        showToast(`Peso registrado: ${cleanWeight.toFixed(1)} kg`, 'success');
        setIsWeightFormOpen(false);
        closeMobileSidebar();
      } else {
        showToast(result.error || 'No se pudo registrar el peso.', 'warning');
      }
    } finally {
      setIsSavingWeight(false);
    }
  };

  return (
    <div
      className="md:hidden fixed inset-0 z-50 flex flex-col justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Más opciones y configuración"
    >
      <div
        className="fixed inset-0 bg-inverse-surface/35 backdrop-blur-xs transition-opacity"
        onClick={closeMobileSidebar}
      />

      <div className="relative z-10 w-full rounded-t-3xl bg-surface-container-lowest border-t border-outline-variant shadow-2xl max-h-[88vh] overflow-y-auto pb-[max(1rem,var(--sab))]">
        <div className="flex justify-center pt-2.5 pb-1">
          <span className="w-10 h-1 rounded-full bg-outline-variant" aria-hidden="true" />
        </div>

        {/* Profile Row */}
        <div className="px-4 py-3 flex items-center justify-between gap-3 border-b border-outline-variant/70">
          <button
            type="button"
            onClick={() => {
              if (isAuthenticated) {
                handleGo('perfil-atleta');
              } else {
                closeMobileSidebar();
                openAuthModal();
              }
            }}
            className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer py-1"
          >
            {isAuthenticated && currentUser ? (
              <>
                <UserAvatar
                  name={currentUser.name}
                  avatarUrl={currentUser.avatarUrl}
                  sizeClassName="w-10 h-10"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-on-surface truncate">
                    {currentUser.name}
                  </p>
                  <p className="text-xs text-on-surface-variant truncate">
                    Perfil del Atleta · {formatUserRoleLabel(currentUser.role)}
                  </p>
                </div>
              </>
            ) : (
              <>
                <span className="w-10 h-10 rounded-full bg-surface-container-low flex items-center justify-center text-primary">
                  <span className="material-symbols-outlined text-2xl">account_circle</span>
                </span>
                <div>
                  <p className="text-sm font-semibold text-on-surface">Iniciar sesión</p>
                  <p className="text-xs text-on-surface-variant">Sincroniza tu perfil</p>
                </div>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={closeMobileSidebar}
            aria-label="Cerrar menú"
            className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container-low cursor-pointer"
          >
            <span className="material-symbols-outlined text-xl">close</span>
          </button>
        </div>

        <div className="p-4 flex flex-col gap-4">
          {/* Appearance Switcher */}
          <div className="flex items-center justify-between gap-3 py-1">
            <div className="flex items-center gap-2.5 text-sm font-medium text-on-surface">
              <span className="material-symbols-outlined text-[20px] text-on-surface-variant">
                {theme === 'dark' ? 'dark_mode' : 'light_mode'}
              </span>
              <span>Apariencia</span>
            </div>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-surface-container-low border border-outline-variant/70">
              <button
                type="button"
                onClick={() => setTheme('light')}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  theme === 'light'
                    ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                    : 'text-on-surface-variant'
                }`}
              >
                <span className="material-symbols-outlined text-sm">light_mode</span>
                <span>Claro</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  theme === 'dark'
                    ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                    : 'text-on-surface-variant'
                }`}
              >
                <span className="material-symbols-outlined text-sm">dark_mode</span>
                <span>Oscuro</span>
              </button>
            </div>
          </div>

          {/* Direct Shortcuts */}
          <div className="rounded-2xl border border-outline-variant/80 divide-y divide-outline-variant/70 overflow-hidden bg-surface-container-lowest">
            {/* Quick Weight Logger */}
            <div>
              <button
                type="button"
                onClick={() => setIsWeightFormOpen(prev => !prev)}
                className="w-full min-h-[48px] px-3.5 flex items-center justify-between text-left hover:bg-surface-container-low transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <span className="material-symbols-outlined text-[20px] text-primary">
                    monitor_weight
                  </span>
                  <span className="text-sm font-medium text-on-surface">Registrar Peso</span>
                </div>
                <span className="text-xs text-on-surface-variant tabular-nums">
                  {biometrics.weightKg > 0 ? `${biometrics.weightKg.toFixed(1)} kg` : 'Hoy'}
                </span>
              </button>

              {isWeightFormOpen && (
                <form
                  onSubmit={handleSaveWeight}
                  className="px-3.5 pb-3.5 pt-1 flex items-center gap-2 bg-surface-container-low/60"
                >
                  <input
                    type="number"
                    step="0.1"
                    min="30"
                    max="250"
                    inputMode="decimal"
                    value={weightInput}
                    onChange={e => setWeightInput(e.target.value)}
                    placeholder="75.0"
                    aria-label="Peso corporal en kilogramos"
                    className="flex-1 min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-outline-variant text-sm text-on-surface font-medium tabular-nums"
                  />
                  <button
                    type="submit"
                    disabled={isSavingWeight}
                    className="min-h-[44px] px-4 rounded-xl bg-primary text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {isSavingWeight ? 'Guardando...' : 'Guardar'}
                  </button>
                </form>
              )}
            </div>

            {shortcuts.map(item => {
              const active = currentPath === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleGo(item.id)}
                  className={`w-full min-h-[48px] px-3.5 flex items-center justify-between text-left transition-colors cursor-pointer ${
                    active ? 'bg-primary/8 text-primary' : 'text-on-surface hover:bg-surface-container-low'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={`material-symbols-outlined text-[20px] ${
                        active ? 'text-primary' : 'text-on-surface-variant'
                      }`}
                    >
                      {item.icon}
                    </span>
                    <span className="text-sm font-medium">{item.label}</span>
                  </div>
                  <span className="material-symbols-outlined text-lg text-on-surface-variant">
                    chevron_right
                  </span>
                </button>
              );
            })}
          </div>

          {isAuthenticated && (
            <button
              type="button"
              onClick={() => {
                closeMobileSidebar();
                logout();
              }}
              disabled={isLoggingOut}
              className="w-full min-h-[46px] px-4 rounded-xl border border-outline-variant/80 text-sm font-medium text-error hover:bg-error-container/20 flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-lg">logout</span>
              <span>{isLoggingOut ? 'Cerrando sesión...' : 'Cerrar sesión'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
