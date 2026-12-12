import React from 'react';
import { useApp } from '../../context/AppContext';
import { NavigationPath } from '../../types';

interface SegmentOption {
  id: NavigationPath;
  label: string;
}

const TRAINING_SEGMENTS: SegmentOption[] = [
  { id: 'rutina-de-entrenamiento', label: 'Rutina' },
  { id: 'registro-de-entrenamiento', label: 'En Vivo' },
  { id: 'cardio-y-hiit', label: 'Running' },
];

const NUTRITION_SEGMENTS: SegmentOption[] = [
  { id: 'registro-diario', label: 'Registro Diario' },
  { id: 'menu-semanal', label: 'Menú del Día' },
];

export const MobileSectionSwitcher: React.FC = () => {
  const { currentPath, navigate } = useApp();

  const isTraining = TRAINING_SEGMENTS.some(item => item.id === currentPath);
  const isNutrition = NUTRITION_SEGMENTS.some(item => item.id === currentPath);

  if (!isTraining && !isNutrition) {
    return null;
  }

  const options = isTraining ? TRAINING_SEGMENTS : NUTRITION_SEGMENTS;
  const ariaLabel = isTraining ? 'Sección de entrenamiento' : 'Sección de alimentación';

  return (
    <div className="md:hidden px-3.5 pt-3 pb-0.5">
      <div
        role="tablist"
        aria-label={ariaLabel}
        className={`grid ${isTraining ? 'grid-cols-3' : 'grid-cols-2'} gap-1 p-1 rounded-xl bg-surface-container-low border border-outline-variant/70`}
      >
        {options.map(option => {
          const active = currentPath === option.id;
          return (
            <button
              key={option.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => navigate(option.id)}
              className={`min-h-[38px] px-2 rounded-lg text-xs font-semibold transition-all cursor-pointer truncate ${
                active
                  ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
};
