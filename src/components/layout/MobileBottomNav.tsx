import React from 'react';
import { useApp } from '../../context/AppContext';
import { NavigationPath } from '../../types';

interface BottomNavShortcut {
  id: NavigationPath;
  label: string;
  icon: string;
}

const PRIMARY_SHORTCUTS: BottomNavShortcut[] = [
  { id: 'dashboard-nutricional', label: 'Inicio', icon: 'space_dashboard' },
  { id: 'registro-de-entrenamiento', label: 'Entreno', icon: 'fitness_center' },
  { id: 'registro-diario', label: 'Comidas', icon: 'restaurant' },
  { id: 'cardio-y-hiit', label: 'Running', icon: 'directions_run' },
];

const SECONDARY_ROUTES: NavigationPath[] = [
  'progreso-del-entrenamiento',
  'rutina-de-entrenamiento',
  'menu-semanal',
  'lista-de-compras',
  'guia-y-ajustes',
  'perfil-atleta',
  'admin-usuarios',
];

export const MobileBottomNav: React.FC = () => {
  const { currentPath, navigate, isMobileSidebarOpen, toggleMobileSidebar, closeMobileSidebar } =
    useApp();

  const isMoreActive = isMobileSidebarOpen || SECONDARY_ROUTES.includes(currentPath);

  const handleShortcutClick = (path: NavigationPath) => {
    closeMobileSidebar();
    navigate(path);
  };

  return (
    <nav
      aria-label="Navegación rápida móvil"
      className="fixed bottom-0 inset-x-0 z-40 md:hidden bg-surface-container-lowest/95 backdrop-blur-xl border-t border-surface-container/80 pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
    >
      <div className="grid grid-cols-5 items-stretch h-14">
        {PRIMARY_SHORTCUTS.map(item => {
          const isActive = !isMobileSidebarOpen && currentPath === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleShortcutClick(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer ${
                isActive ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 left-1/2 -translate-x-1/2 w-7 h-0.5 rounded-full bg-primary"
                />
              )}
              <span className="material-symbols-outlined text-[22px] leading-none">
                {item.icon}
              </span>
              <span
                className={`text-[10px] leading-tight tracking-tight truncate max-w-full ${
                  isActive ? 'font-semibold' : 'font-medium'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={toggleMobileSidebar}
          aria-expanded={isMobileSidebarOpen}
          aria-label="Abrir más secciones"
          className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer ${
            isMoreActive ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          {isMoreActive && (
            <span
              aria-hidden="true"
              className="absolute top-0 left-1/2 -translate-x-1/2 w-7 h-0.5 rounded-full bg-primary"
            />
          )}
          <span className="material-symbols-outlined text-[22px] leading-none">apps</span>
          <span
            className={`text-[10px] leading-tight tracking-tight ${
              isMoreActive ? 'font-semibold' : 'font-medium'
            }`}
          >
            Más
          </span>
        </button>
      </div>
    </nav>
  );
};
