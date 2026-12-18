import React from 'react';
import { useApp } from '../../context/AppContext';
import { NavigationPath } from '../../types';
import { UserAvatar } from './UserAvatar';
import { formatUserRoleLabel } from '../../utils/roleDisplay';

interface NavItem {
  id: NavigationPath;
  label: string;
  icon: string;
}

const generalNav: NavItem[] = [
  { id: 'dashboard-nutricional', label: 'Hoy', icon: 'today' },
  { id: 'progreso-del-entrenamiento', label: 'Analítica', icon: 'trending_up' },
];

const trainingNav: NavItem[] = [
  { id: 'rutina-de-entrenamiento', label: 'Mi Rutina', icon: 'fitness_center' },
  { id: 'registro-de-entrenamiento', label: 'Entreno en Vivo', icon: 'play_circle' },
  { id: 'cardio-y-hiit', label: 'Running', icon: 'directions_run' },
];

const nutritionNav: NavItem[] = [
  { id: 'registro-diario', label: 'Registro Diario', icon: 'edit_calendar' },
  { id: 'menu-semanal', label: 'Plan Semanal', icon: 'calendar_view_week' },
  { id: 'lista-de-compras', label: 'Lista de Compras', icon: 'shopping_cart' },
  { id: 'guia-y-ajustes', label: 'Protocolo Nutricional', icon: 'tune' },
];

export const Sidebar: React.FC = () => {
  const {
    currentPath,
    navigate,
    currentUser,
    currentUserRole,
    isAuthenticated,
    openAuthModal,
    logout,
    isLoggingOut,
  } = useApp();

  const handleNavClick = (path: NavigationPath) => {
    navigate(path);
  };

  const renderNavSection = (title: string, items: NavItem[]) => (
    <div className="mt-5 first:mt-2">
      <div className="px-3 pb-1.5 text-[11px] uppercase tracking-wider text-on-surface-variant/80 font-semibold">
        {title}
      </div>
      <div className="flex flex-col gap-0.5">
        {items.map(item => {
          const isActive = currentPath === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={() => handleNavClick(item.id)}
              className={`w-full text-left px-3 py-2.5 rounded-xl text-sm transition-colors flex items-center gap-2.5 cursor-pointer ${
                isActive
                  ? 'bg-primary text-on-primary font-semibold'
                  : 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface font-medium'
              }`}
            >
              <span
                className={`material-symbols-outlined text-[19px] shrink-0 ${
                  isActive ? 'text-on-primary' : 'text-on-surface-variant'
                }`}
              >
                {item.icon}
              </span>
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  const isNutritionist = currentUserRole === 'nutritionist';
  const isAdmin = currentUserRole === 'admin' || currentUserRole === 'superadmin';
  const isProfileActive = currentPath === 'perfil-atleta';

  return (
    <aside className="hidden md:flex fixed left-0 top-0 h-screen w-64 lg:w-72 bg-surface-container-lowest border-r border-outline-variant/80 z-50 flex-col transition-colors">
      <div className="flex flex-col h-full justify-between">
        <div className="flex flex-col min-h-0 flex-1 overflow-y-auto">
          {/* Brand Header */}
          <div className="px-4 pt-[calc(var(--sat)+0.4rem)] pb-2.5 min-h-[calc(3.75rem+var(--sat))] md:min-h-[calc(4rem+var(--sat))] border-b border-outline-variant/80 shrink-0">
            <div className="min-h-10 md:min-h-11 flex items-center">
              <button
                type="button"
                onClick={() => handleNavClick('dashboard-nutricional')}
                className="flex items-center gap-2.5 text-left cursor-pointer rounded-lg py-1 pr-2 hover:opacity-90 transition-opacity"
              >
                <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center text-on-primary font-bold shrink-0">
                  <span className="material-symbols-outlined text-[19px]">vital_signs</span>
                </div>
                <div className="flex flex-col">
                  <span className="font-landing-display text-base text-on-surface font-bold tracking-tight leading-tight">
                    VigorCore
                  </span>
                  <span className="text-[11px] text-on-surface-variant font-normal leading-tight">
                    Fuerza y nutrición
                  </span>
                </div>
              </button>
            </div>
          </div>

          {/* Clean Grouped Navigation */}
          <nav aria-label="Navegación privada principal" className="flex flex-col px-3 py-2 pb-4">
            {renderNavSection('General', generalNav)}
            {renderNavSection('Entrenamiento', trainingNav)}
            {renderNavSection('Nutrición', nutritionNav)}

            {isNutritionist &&
              renderNavSection('Nutricionista', [
                { id: 'panel-nutricionista', label: 'Panel de Clientes', icon: 'clinical_notes' },
              ])}

            {isAdmin &&
              renderNavSection('Administración', [
                { id: 'admin-usuarios', label: 'Gestión de Usuarios', icon: 'manage_accounts' },
              ])}
          </nav>
        </div>

        {/* Clean Footer: Athlete Profile + Logout */}
        <div className="p-3 pb-[max(0.75rem,var(--sab))] border-t border-outline-variant/80 bg-surface-container-lowest shrink-0 flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (isAuthenticated) {
                handleNavClick('perfil-atleta');
              } else {
                openAuthModal();
              }
            }}
            aria-current={isProfileActive ? 'page' : undefined}
            className={`w-full flex items-center gap-2.5 p-2 rounded-xl text-left transition-colors cursor-pointer ${
              isProfileActive
                ? 'bg-primary/10 text-primary'
                : 'hover:bg-surface-container-low text-on-surface'
            }`}
          >
            {isAuthenticated && currentUser ? (
              <>
                <UserAvatar
                  name={currentUser.name}
                  avatarUrl={currentUser.avatarUrl}
                  sizeClassName="w-9 h-9"
                />
                <div className="flex flex-col min-w-0 flex-1">
                  <span className="text-xs font-semibold truncate">{currentUser.name}</span>
                  <span className="text-[11px] text-on-surface-variant truncate">
                    {formatUserRoleLabel(currentUser.role)}
                  </span>
                </div>
                <span className="material-symbols-outlined text-base text-on-surface-variant shrink-0">
                  chevron_right
                </span>
              </>
            ) : (
              <>
                <div className="w-9 h-9 rounded-full bg-surface-container-low flex items-center justify-center text-primary shrink-0">
                  <span className="material-symbols-outlined text-xl">account_circle</span>
                </div>
                <div className="flex flex-col min-w-0 flex-1">
                  <span className="text-xs font-semibold text-on-surface">Iniciar Sesión</span>
                  <span className="text-[11px] text-on-surface-variant">Perfil del Atleta</span>
                </div>
              </>
            )}
          </button>

          {isAuthenticated && (
            <button
              onClick={logout}
              disabled={isLoggingOut}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-on-surface-variant hover:bg-error-container/30 hover:text-error transition-colors disabled:opacity-50 cursor-pointer"
              type="button"
            >
              <span className="material-symbols-outlined text-lg shrink-0">logout</span>
              <span>{isLoggingOut ? 'Cerrando sesión...' : 'Cerrar sesión'}</span>
            </button>
          )}
        </div>
      </div>
    </aside>
  );
};
