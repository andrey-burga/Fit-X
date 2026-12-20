import React from 'react';
import type { MealDayProfile, MealRecurrence } from '../../types/nutrition';

const WEEKDAY_CHIPS: Array<{ day: number; label: string; title: string }> = [
  { day: 1, label: 'L', title: 'Lunes' },
  { day: 2, label: 'M', title: 'Martes' },
  { day: 3, label: 'X', title: 'Miércoles' },
  { day: 4, label: 'J', title: 'Jueves' },
  { day: 5, label: 'V', title: 'Viernes' },
  { day: 6, label: 'S', title: 'Sábado' },
  { day: 0, label: 'D', title: 'Domingo' },
];

const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
const DAY_PROFILES: MealDayProfile[] = ['Base', 'Fuerza', 'Fondo'];

interface MealRecurrenceSelectorProps {
  value: MealRecurrence;
  anchorDate: string; // YYYY-MM-DD
  defaultDayProfile?: MealDayProfile;
  onChange: (next: MealRecurrence) => void;
  compact?: boolean;
}

export const MealRecurrenceSelector: React.FC<MealRecurrenceSelectorProps> = ({
  value,
  anchorDate,
  defaultDayProfile = 'Base',
  onChange,
  compact = false,
}) => {
  const mode = value.type;

  const handleModeChange = (nextMode: MealRecurrence['type']) => {
    if (nextMode === mode) return;
    if (nextMode === 'once') {
      onChange({ type: 'once', date: anchorDate });
      return;
    }
    if (nextMode === 'weekdays') {
      onChange({ type: 'weekdays', days: [...ALL_WEEKDAYS] });
      return;
    }
    onChange({ type: 'day_profile', profiles: [defaultDayProfile] });
  };

  const toggleWeekday = (day: number) => {
    const current = value.type === 'weekdays' ? value.days : [];
    const exists = current.includes(day);
    if (exists && current.length === 1) {
      return;
    }
    const next = exists ? current.filter(d => d !== day) : [...current, day].sort((a, b) => a - b);
    onChange({ type: 'weekdays', days: next });
  };

  const toggleAllDays = () => {
    const isAll = value.type === 'weekdays' && value.days.length === 7;
    if (isAll) {
      const [y, m, d] = anchorDate.split('-').map(Number);
      const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      onChange({ type: 'weekdays', days: [weekday] });
      return;
    }
    onChange({ type: 'weekdays', days: [...ALL_WEEKDAYS] });
  };

  const toggleProfile = (profile: MealDayProfile) => {
    const current = value.type === 'day_profile' ? value.profiles : [];
    const exists = current.includes(profile);
    if (exists && current.length === 1) {
      return;
    }
    const next = exists ? current.filter(p => p !== profile) : [...current, profile];
    onChange({ type: 'day_profile', profiles: next });
  };

  const isAllDaysSelected = value.type === 'weekdays' && value.days.length === 7;

  return (
    <div className={`space-y-2 ${compact ? 'pt-2 border-t border-outline-variant/60' : 'pt-3 border-t border-outline-variant/70'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-on-surface-variant flex items-center gap-1.5">
          <span className="material-symbols-outlined text-sm text-primary">repeat</span>
          <span>Recurrencia</span>
        </span>

        <div
          role="radiogroup"
          aria-label="Frecuencia de la comida"
          className="inline-flex items-center rounded-lg border border-outline-variant/80 bg-surface-container-low divide-x divide-outline-variant/70 overflow-hidden"
        >
          {(
            [
              { id: 'once', label: 'Solo este día' },
              { id: 'weekdays', label: 'Días específicos' },
              { id: 'day_profile', label: 'Por tipo de día' },
            ] as const
          ).map(opt => {
            const active = mode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => handleModeChange(opt.id)}
                className={`px-2.5 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-primary text-on-primary'
                    : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {value.type === 'weekdays' && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {WEEKDAY_CHIPS.map(chip => {
              const selected = value.days.includes(chip.day);
              return (
                <button
                  key={chip.day}
                  type="button"
                  title={chip.title}
                  aria-label={chip.title}
                  aria-pressed={selected}
                  onClick={() => toggleWeekday(chip.day)}
                  className={`min-w-8 h-8 rounded-lg border text-xs font-semibold transition-colors cursor-pointer tabular-nums ${
                    selected
                      ? 'bg-primary text-on-primary border-primary'
                      : 'bg-surface border-outline-variant text-on-surface-variant hover:text-on-surface hover:border-primary/40'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={toggleAllDays}
            className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
              isAllDaysSelected
                ? 'bg-primary/10 border-primary/40 text-primary'
                : 'bg-surface border-outline-variant text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Todos los días
          </button>
        </div>
      )}

      {value.type === 'day_profile' && (
        <div className="flex flex-wrap items-center gap-1.5">
          {DAY_PROFILES.map(profile => {
            const selected = value.profiles.includes(profile);
            return (
              <button
                key={profile}
                type="button"
                aria-pressed={selected}
                onClick={() => toggleProfile(profile)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  selected
                    ? 'bg-primary text-on-primary border-primary'
                    : 'bg-surface border-outline-variant text-on-surface-variant hover:text-on-surface hover:border-primary/40'
                }`}
              >
                <span className="material-symbols-outlined text-sm">
                  {selected ? 'check_box' : 'check_box_outline_blank'}
                </span>
                <span>{profile}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
