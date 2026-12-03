import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { NavigationPath } from '../../types';
import { UserAvatar } from './UserAvatar';
import { PRIVATE_ROUTE_META } from '../../utils/roleDisplay';

interface HeaderProps {
  onOpenSearch: () => void;
}

const SHORT_VIEW_TITLES: Partial<Record<NavigationPath, string>> = {
  'dashboard-nutricional': 'Dashboard',
  'progreso-del-entrenamiento': 'Analítica',
  'rutina-de-entrenamiento': 'Mi Rutina',
  'registro-de-entrenamiento': 'Entreno',
  'cardio-y-hiit': 'Running & Cardio',
  'registro-diario': 'Registro Diario',
  'menu-semanal': 'Plan Semanal',
  'lista-de-compras': 'Lista de Compras',
  'guia-y-ajustes': 'Protocolo',
  'perfil-atleta': 'Perfil del Atleta',
  'admin-usuarios': 'Usuarios',
  onboarding: 'Configuración',
};

export const Header: React.FC<HeaderProps> = ({ onOpenSearch }) => {
  const {
    currentPath,
    openMealDrawer,
    navigate,
    toggleMobileSidebar,
    currentUser,
    isAuthenticated,
    openAuthModal,
    openNotificationPanel,
    unreadNotificationCount,
  } = useApp();

  const [isQuickMenuOpen, setIsQuickMenuOpen] = useState(false);
  const quickMenuRef = useRef<HTMLDivElement | null>(null);

  const shortTitle =
    SHORT_VIEW_TITLES[currentPath] ||
    PRIVATE_ROUTE_META[currentPath]?.title ||
    'VigorCore';

  // Listen to Cmd+K / Ctrl+K for global search and Escape to close quick-register menu
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsQuickMenuOpen(false);
        onOpenSearch();
      } else if (e.key === 'Escape' && isQuickMenuOpen) {
        setIsQuickMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onOpenSearch, isQuickMenuOpen]);

  // Close quick-register dropdown on outside click
  useEffect(() => {
    if (!isQuickMenuOpen) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (quickMenuRef.current && !quickMenuRef.current.contains(e.target as Node)) {
        setIsQuickMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, [isQuickMenuOpen]);

  const handleQuickMeal = () => {
    setIsQuickMenuOpen(false);
    openMealDrawer();
  };

  const handleQuickWorkout = () => {
    setIsQuickMenuOpen(false);
    navigate('registro-de-entrenamiento');
  };

  const handleQuickCardio = () => {
    setIsQuickMenuOpen(false);
    navigate('cardio-y-hiit');
  };

  return (
    <header className="fixed top-0 left-0 md:left-64 lg:left-72 right-0 pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] min-h-14 md:min-h-16 bg-surface-container-lowest/95 backdrop-blur-xl z-40 border-b border-surface-container/70">
      <div className="h-14 md:h-16 flex items-center justify-between gap-2 sm:gap-3 px-3 sm:px-5">
      {/* Left: Mobile Menu Button + Short View Title */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1">
        <button
          onClick={toggleMobileSidebar}
          className="md:hidden min-w-[40px] min-h-[40px] -ml-1 flex items-center justify-center rounded-xl text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors cursor-pointer shrink-0"
          aria-label="Abrir menú de navegación"
          title="Menú de navegación"
          type="button"
        >
          <span className="material-symbols-outlined text-2xl">menu</span>
        </button>

        <span className="text-sm sm:text-base font-semibold text-on-surface tracking-tight truncate min-w-0">
          {shortTitle}
        </span>
      </div>

      {/* Right: Compact Search + Single + Registrar Dropdown + Notifications + Avatar */}
      <div className="shrink-0 flex items-center gap-1 sm:gap-2">
        {/* Global Search Trigger */}
        <button
          type="button"
          onClick={onOpenSearch}
          className="h-9 md:h-10 min-w-[38px] px-2 md:px-3 rounded-xl bg-surface-container-low hover:bg-surface-container border border-surface-container/70 text-on-surface-variant hover:text-on-surface flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          aria-label="Buscar en VigorCore"
          title="Buscar (⌘K / Ctrl+K)"
        >
          <span className="material-symbols-outlined text-lg text-primary">search</span>
          <span className="hidden md:inline text-xs font-medium">Buscar</span>
          <kbd className="hidden md:inline-flex items-center px-1.5 py-0.5 rounded bg-surface-container text-[10px] font-mono font-medium text-on-surface-variant border border-surface-container-high">
            ⌘K
          </kbd>
        </button>

        {/* Single Quick Action Dropdown (+ Registrar) */}
        <div className="relative shrink-0" ref={quickMenuRef}>
          <button
            type="button"
            onClick={() => setIsQuickMenuOpen(prev => !prev)}
            aria-haspopup="menu"
            aria-expanded={isQuickMenuOpen}
            className="h-9 md:h-10 px-2.5 sm:px-3.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs sm:text-sm font-semibold flex items-center gap-1 shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="material-symbols-outlined text-base sm:text-lg leading-none">add</span>
            <span>Registrar</span>
            <span
              className={`material-symbols-outlined text-base leading-none opacity-85 transition-transform ${
                isQuickMenuOpen ? 'rotate-180' : ''
              }`}
            >
              expand_more
            </span>
          </button>

          {isQuickMenuOpen && (
            <div
              role="menu"
              aria-label="Acciones rápidas de registro"
              className="absolute right-0 mt-2 w-60 bg-surface-container-lowest rounded-2xl shadow-xl border border-surface-container p-1.5 z-50 flex flex-col gap-0.5"
            >
              <button
                type="button"
                role="menuitem"
                onClick={handleQuickMeal}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-sm font-medium text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer"
              >
                <span className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-lg">restaurant</span>
                </span>
                <span className="truncate">Registrar comida</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={handleQuickWorkout}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-sm font-medium text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer"
              >
                <span className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-lg">fitness_center</span>
                </span>
                <span className="truncate">Iniciar entrenamiento</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={handleQuickCardio}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-sm font-medium text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer"
              >
                <span className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-lg">directions_run</span>
                </span>
                <span className="truncate">Registrar running/cardio</span>
              </button>
            </div>
          )}
        </div>

        {/* Notifications Icon with Counter */}
        <button
          onClick={openNotificationPanel}
          className="relative min-w-[38px] min-h-[38px] md:w-10 md:h-10 rounded-xl text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface flex items-center justify-center transition-colors cursor-pointer shrink-0"
          aria-label={unreadNotificationCount > 0 ? `Notificaciones (${unreadNotificationCount} sin leer)` : 'Notificaciones'}
          title="Notificaciones"
          type="button"
        >
          <span className="material-symbols-outlined text-xl">notifications</span>
          {unreadNotificationCount > 0 && (
            <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 bg-primary text-on-primary rounded-full text-[10px] font-bold flex items-center justify-center ring-2 ring-surface-container-lowest tabular-nums">
              {unreadNotificationCount > 9 ? '9+' : unreadNotificationCount}
            </span>
          )}
        </button>

        {/* Compact Clickable User Avatar (No name/role text) */}
        <button
          type="button"
          onClick={() => {
            if (isAuthenticated) {
              navigate('perfil-atleta');
            } else {
              openAuthModal();
            }
          }}
          className="min-w-[38px] min-h-[38px] md:w-10 md:h-10 rounded-full flex items-center justify-center hover:bg-surface-container-low transition-colors cursor-pointer shrink-0"
          aria-label={isAuthenticated ? 'Ir a Perfil del Atleta' : 'Iniciar sesión'}
          title={isAuthenticated ? 'Perfil del Atleta' : 'Iniciar sesión'}
        >
          {isAuthenticated && currentUser ? (
            <UserAvatar
              name={currentUser.name}
              avatarUrl={currentUser.avatarUrl}
              sizeClassName="w-8 h-8"
              className="rounded-full ring-1 ring-primary/60"
            />
          ) : (
            <span className="material-symbols-outlined text-2xl text-primary">account_circle</span>
          )}
        </button>
      </div>
      </div>
    </header>
  );
};
