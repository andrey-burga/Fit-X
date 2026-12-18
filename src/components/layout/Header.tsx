import React, { useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { useTheme } from '../../context/ThemeContext';
import { NavigationPath } from '../../types';
import { UserAvatar } from './UserAvatar';
import { PRIVATE_ROUTE_META } from '../../utils/roleDisplay';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';

interface HeaderProps {
  onOpenSearch: () => void;
}

const SHORT_VIEW_TITLES: Partial<Record<NavigationPath, string>> = {
  'dashboard-nutricional': 'Hoy',
  'progreso-del-entrenamiento': 'Analítica',
  'rutina-de-entrenamiento': 'Mi Rutina',
  'registro-de-entrenamiento': 'Entreno en Vivo',
  'cardio-y-hiit': 'Running',
  'registro-diario': 'Registro Diario',
  'menu-semanal': 'Plan Semanal',
  'lista-de-compras': 'Lista de Compras',
  'guia-y-ajustes': 'Protocolo',
  'perfil-atleta': 'Perfil del Atleta',
  'panel-nutricionista': 'Panel Nutricionista',
  'admin-usuarios': 'Administración',
  onboarding: 'Configuración',
};

export const Header: React.FC<HeaderProps> = ({ onOpenSearch }) => {
  const {
    currentPath,
    navigate,
    closeMobileSidebar,
    currentUser,
    isAuthenticated,
    openAuthModal,
    openNotificationPanel,
    unreadNotificationCount,
  } = useApp();

  const { isDark, toggleTheme } = useTheme();
  const {
    isOffline,
    isSyncing,
    justSynced,
    pendingSyncCount,
    lastSyncedTime,
    hasBannerVisible,
    triggerManualSync,
  } = useNetworkStatus();

  const shortTitle =
    SHORT_VIEW_TITLES[currentPath] ||
    PRIVATE_ROUTE_META[currentPath]?.title ||
    'VigorCore';

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenSearch();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onOpenSearch]);

  return (
    <header className="fixed top-0 left-0 md:left-64 lg:left-72 right-0 pt-[calc(var(--sat)+0.4rem)] pb-2.5 pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] min-h-[calc(3.75rem+var(--sat))] md:min-h-[calc(4rem+var(--sat))] bg-surface-container-lowest/90 backdrop-blur-md z-40 border-b border-outline-variant/80 text-on-surface transition-colors">
      <div className="min-h-10 md:min-h-11 flex items-center justify-between gap-3 px-4 sm:px-6">
        {/* Left: Minimalist VigorCore branding on mobile, quiet route title on desktop */}
        <div className="flex items-center min-w-0">
          <button
            type="button"
            onClick={() => {
              closeMobileSidebar();
              navigate('dashboard-nutricional');
            }}
            className="md:hidden flex items-center gap-2 min-h-[40px] pr-2 rounded-xl text-left cursor-pointer active:opacity-80 transition-opacity"
            aria-label="Ir a Hoy en VigorCore"
          >
            <span className="w-7 h-7 rounded-lg bg-primary text-on-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[17px]">vital_signs</span>
            </span>
            <span className="font-landing-display text-base font-bold tracking-tight text-on-surface">
              VigorCore
            </span>
          </button>

          <span className="hidden md:block text-sm font-semibold text-on-surface tracking-tight truncate">
            {shortTitle}
          </span>
        </div>

        {/* Right: Minimalist Theme Switcher, Notifications, Avatar */}
        <div className="shrink-0 flex items-center gap-1 sm:gap-1.5">
          <button
            type="button"
            onClick={toggleTheme}
            className="min-w-[40px] min-h-[40px] rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low flex items-center justify-center transition-colors cursor-pointer"
            aria-label={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            title={isDark ? 'Modo claro' : 'Modo oscuro'}
          >
            <span className="material-symbols-outlined text-[20px]">
              {isDark ? 'light_mode' : 'dark_mode'}
            </span>
          </button>

          <button
            type="button"
            onClick={openNotificationPanel}
            className="relative min-w-[40px] min-h-[40px] rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low flex items-center justify-center transition-colors cursor-pointer"
            aria-label={
              unreadNotificationCount > 0
                ? `Notificaciones (${unreadNotificationCount} sin leer)`
                : 'Notificaciones'
            }
            title="Notificaciones"
          >
            <span className="material-symbols-outlined text-[20px]">notifications</span>
            {unreadNotificationCount > 0 && (
              <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 bg-primary text-on-primary rounded-full text-[10px] font-bold flex items-center justify-center ring-2 ring-surface-container-lowest tabular-nums">
                {unreadNotificationCount > 9 ? '9+' : unreadNotificationCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              closeMobileSidebar();
              if (isAuthenticated) {
                navigate('perfil-atleta');
              } else {
                openAuthModal();
              }
            }}
            className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center hover:bg-surface-container-low transition-colors cursor-pointer"
            aria-label={isAuthenticated ? 'Ir a Perfil del Atleta' : 'Iniciar sesión'}
            title={isAuthenticated ? 'Perfil del Atleta' : 'Iniciar sesión'}
          >
            {isAuthenticated && currentUser ? (
              <UserAvatar
                name={currentUser.name}
                avatarUrl={currentUser.avatarUrl}
                sizeClassName="w-8 h-8"
                className="rounded-full ring-1 ring-outline-variant"
              />
            ) : (
              <span className="material-symbols-outlined text-2xl text-primary">account_circle</span>
            )}
          </button>
        </div>
      </div>

      {hasBannerVisible && (
        <div role="status" aria-live="polite" className="px-4 sm:px-6 pt-1.5">
          {isOffline ? (
            <div className="w-full min-h-8 px-3 py-1 rounded-xl bg-amber-500/10 dark:bg-amber-500/12 border border-amber-500/25 dark:border-amber-500/30 text-amber-800 dark:text-amber-200 text-[11px] sm:text-xs font-medium flex items-center justify-center gap-1.5 text-center">
              <span className="material-symbols-outlined text-[15px] shrink-0">cloud_off</span>
              <span className="truncate">
                {pendingSyncCount > 0
                  ? `Modo sin conexión · ${pendingSyncCount} ${
                      pendingSyncCount === 1 ? 'cambio guardado' : 'cambios guardados'
                    } localmente`
                  : `Modo sin conexión · Mostrando tus datos guardados (última sync: ${
                      lastSyncedTime || '--:--'
                    })`}
              </span>
            </div>
          ) : isSyncing ? (
            <div className="w-full min-h-8 px-3 py-1 rounded-xl bg-primary/10 border border-primary/25 text-primary text-[11px] sm:text-xs font-medium flex items-center justify-center gap-1.5 text-center">
              <span className="material-symbols-outlined text-[15px] shrink-0 animate-spin">sync</span>
              <span className="truncate">
                Sincronizando {Math.max(1, pendingSyncCount)}{' '}
                {Math.max(1, pendingSyncCount) === 1 ? 'cambio' : 'cambios'} con la nube...
              </span>
            </div>
          ) : justSynced ? (
            <div className="w-full min-h-8 px-3 py-1 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-[11px] sm:text-xs font-medium flex items-center justify-center gap-2 text-center">
              <span className="inline-flex items-center gap-1.5 truncate">
                <span className="material-symbols-outlined text-[15px] shrink-0">cloud_done</span>
                <span className="truncate">Cambios sincronizados</span>
              </span>
              {pendingSyncCount > 0 && (
                <button
                  type="button"
                  onClick={() => void triggerManualSync()}
                  className="shrink-0 underline underline-offset-2 font-semibold hover:opacity-80 cursor-pointer"
                >
                  Sincronizar ahora
                </button>
              )}
            </div>
          ) : (
            <div className="w-full min-h-8 px-3 py-1 rounded-xl bg-amber-500/10 dark:bg-amber-500/12 border border-amber-500/25 dark:border-amber-500/30 text-amber-800 dark:text-amber-200 text-[11px] sm:text-xs font-medium flex items-center justify-center gap-2 text-center">
              <span className="inline-flex items-center gap-1.5 truncate">
                <span className="material-symbols-outlined text-[15px] shrink-0">cloud_upload</span>
                <span className="truncate">
                  {pendingSyncCount}{' '}
                  {pendingSyncCount === 1 ? 'cambio pendiente' : 'cambios pendientes'} de subir
                </span>
              </span>
              <button
                type="button"
                onClick={() => void triggerManualSync()}
                className="shrink-0 px-2 py-0.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 font-semibold transition-colors cursor-pointer"
              >
                Sincronizar ahora
              </button>
            </div>
          )}
        </div>
      )}
    </header>
  );
};
