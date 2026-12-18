import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { NavigationPath } from '../../types';

const TRAINING_ROUTES: NavigationPath[] = [
  'rutina-de-entrenamiento',
  'registro-de-entrenamiento',
  'cardio-y-hiit',
];

const NUTRITION_ROUTES: NavigationPath[] = [
  'registro-diario',
  'menu-semanal',
];

const MORE_ROUTES: NavigationPath[] = [
  'lista-de-compras',
  'progreso-del-entrenamiento',
  'guia-y-ajustes',
  'perfil-atleta',
  'panel-nutricionista',
  'admin-usuarios',
];

export const MobileBottomNav: React.FC = () => {
  const {
    currentPath,
    navigate,
    activeLiveWorkout,
    isMobileSidebarOpen,
    toggleMobileSidebar,
    closeMobileSidebar,
  } = useApp();

  const [lastTrainingPath, setLastTrainingPath] = useState<NavigationPath>('registro-de-entrenamiento');
  const [lastNutritionPath, setLastNutritionPath] = useState<NavigationPath>('registro-diario');

  useEffect(() => {
    if (TRAINING_ROUTES.includes(currentPath)) {
      setLastTrainingPath(currentPath);
    } else if (NUTRITION_ROUTES.includes(currentPath)) {
      setLastNutritionPath(currentPath);
    }
  }, [currentPath]);

  const isHoyActive = !isMobileSidebarOpen && currentPath === 'dashboard-nutricional';
  const isTrainActive = !isMobileSidebarOpen && TRAINING_ROUTES.includes(currentPath);
  const isEatActive = !isMobileSidebarOpen && NUTRITION_ROUTES.includes(currentPath);
  const isMoreActive = isMobileSidebarOpen || MORE_ROUTES.includes(currentPath);

  const handleNavigate = (path: NavigationPath) => {
    closeMobileSidebar();
    navigate(path);
  };

  const handleTrainClick = () => {
    const target = activeLiveWorkout ? 'registro-de-entrenamiento' : lastTrainingPath;
    handleNavigate(target);
  };

  const handleEatClick = () => {
    handleNavigate(lastNutritionPath);
  };

  return (
    <nav
      aria-label="Navegación principal móvil"
      className="fixed bottom-0 inset-x-0 z-40 md:hidden bg-surface-container-lowest/95 backdrop-blur-xl border-t border-outline-variant/80 pb-[max(0.45rem,var(--sab))] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] transition-colors"
    >
      <div className="grid grid-cols-4 items-stretch h-14">
        <button
          type="button"
          onClick={() => handleNavigate('dashboard-nutricional')}
          aria-current={isHoyActive ? 'page' : undefined}
          className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer ${
            isHoyActive ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          {isHoyActive && (
            <span
              aria-hidden="true"
              className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-primary"
            />
          )}
          <span className="material-symbols-outlined text-[22px] leading-none">today</span>
          <span className={`text-[11px] leading-tight ${isHoyActive ? 'font-semibold' : 'font-medium'}`}>
            Hoy
          </span>
        </button>

        <button
          type="button"
          onClick={handleTrainClick}
          aria-current={isTrainActive ? 'page' : undefined}
          className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer ${
            isTrainActive ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          {isTrainActive && (
            <span
              aria-hidden="true"
              className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-primary"
            />
          )}
          <span className="material-symbols-outlined text-[22px] leading-none">fitness_center</span>
          <span className={`text-[11px] leading-tight ${isTrainActive ? 'font-semibold' : 'font-medium'}`}>
            Entrenar
          </span>
        </button>

        <button
          type="button"
          onClick={handleEatClick}
          aria-current={isEatActive ? 'page' : undefined}
          className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer ${
            isEatActive ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          {isEatActive && (
            <span
              aria-hidden="true"
              className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-primary"
            />
          )}
          <span className="material-symbols-outlined text-[22px] leading-none">restaurant</span>
          <span className={`text-[11px] leading-tight ${isEatActive ? 'font-semibold' : 'font-medium'}`}>
            Comer
          </span>
        </button>

        <button
          type="button"
          onClick={toggleMobileSidebar}
          aria-expanded={isMobileSidebarOpen}
          aria-label="Abrir menú Más"
          className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer ${
            isMoreActive ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          {isMoreActive && (
            <span
              aria-hidden="true"
              className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-primary"
            />
          )}
          <span className="material-symbols-outlined text-[22px] leading-none">apps</span>
          <span className={`text-[11px] leading-tight ${isMoreActive ? 'font-semibold' : 'font-medium'}`}>
            Más
          </span>
        </button>
      </div>
    </nav>
  );
};
