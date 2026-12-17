import React, { useEffect, useState } from 'react';
import {
  Mesocycle,
  MesocycleBlockDurationWeeks,
  MesocycleGoal,
  MesocycleStatus,
  WorkoutRoutine,
} from '../../types/workout';
import { getTodayLocalDateString } from '../../services/dateUtils';
import {
  MESOCYCLE_DURATION_OPTIONS,
  MESOCYCLE_GOAL_LABELS,
  MESOCYCLE_STATUS_LABELS,
} from '../../services/mesocycleService';

interface MesocycleModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: 'create' | 'edit';
  initialMesocycle?: Mesocycle | null;
  routines: WorkoutRoutine[];
  activeRoutineId: string | null;
  onCreateMesocycle: (
    data: Omit<Mesocycle, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
  ) => Promise<Mesocycle>;
  onUpdateMesocycle: (
    id: string,
    updates: Partial<Omit<Mesocycle, 'id' | 'userId' | 'createdAt'>>
  ) => Promise<void>;
  onDeleteMesocycle?: (id: string) => Promise<void>;
}

const GOAL_OPTIONS: MesocycleGoal[] = ['hypertrophy', 'strength', 'cut_maintenance', 'recomp'];
const STATUS_OPTIONS: MesocycleStatus[] = ['active', 'paused', 'completed'];

export const MesocycleModal: React.FC<MesocycleModalProps> = ({
  isOpen,
  onClose,
  mode,
  initialMesocycle,
  routines,
  activeRoutineId,
  onCreateMesocycle,
  onUpdateMesocycle,
  onDeleteMesocycle,
}) => {
  const [name, setName] = useState('');
  const [goal, setGoal] = useState<MesocycleGoal>('hypertrophy');
  const [startDate, setStartDate] = useState(getTodayLocalDateString());
  const [durationWeeks, setDurationWeeks] = useState<MesocycleBlockDurationWeeks>(6);
  const [routineId, setRoutineId] = useState<string>('');
  const [status, setStatus] = useState<MesocycleStatus>('active');
  const [notes, setNotes] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setConfirmDelete(false);
    if (mode === 'edit' && initialMesocycle) {
      setName(initialMesocycle.name);
      setGoal(initialMesocycle.goal);
      setStartDate(initialMesocycle.startDate);
      setDurationWeeks(initialMesocycle.durationWeeks);
      setRoutineId(initialMesocycle.routineId || '');
      setStatus(initialMesocycle.status);
      setNotes(initialMesocycle.notes || '');
    } else {
      setName('Hipertrofia Bloque 1');
      setGoal('hypertrophy');
      setStartDate(getTodayLocalDateString());
      setDurationWeeks(6);
      setRoutineId(activeRoutineId || routines[0]?.id || '');
      setStatus('active');
      setNotes('');
    }
  }, [isOpen, mode, initialMesocycle, activeRoutineId, routines]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanName = name.trim();
    if (!cleanName || cleanName.length > 120) {
      setErrorMsg('Escribe un nombre válido para el bloque (entre 1 y 120 caracteres).');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      setErrorMsg('Selecciona una fecha de inicio válida.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (mode === 'edit' && initialMesocycle) {
        await onUpdateMesocycle(initialMesocycle.id, {
          name: cleanName,
          goal,
          startDate,
          durationWeeks,
          routineId: routineId || undefined,
          status,
          isDeloadWeek: Boolean(initialMesocycle.isDeloadWeek),
          notes: notes.trim() || undefined,
        });
      } else {
        await onCreateMesocycle({
          name: cleanName,
          goal,
          startDate,
          durationWeeks,
          routineId: routineId || undefined,
          status,
          notes: notes.trim() || undefined,
        });
      }
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo guardar el mesociclo.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!initialMesocycle || !onDeleteMesocycle) return;
    setIsSubmitting(true);
    try {
      await onDeleteMesocycle(initialMesocycle.id);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo eliminar el mesociclo.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mesocycle-modal-title"
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-surface-container-lowest border border-outline-variant shadow-xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={e => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-outline-variant/70 flex items-center justify-between gap-3">
          <div>
            <h2 id="mesocycle-modal-title" className="text-base font-semibold text-on-surface">
              {mode === 'edit' ? 'Editar Mesociclo' : 'Nuevo Mesociclo'}
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Periodiza tu bloque y mide el volumen semanal por grupo muscular
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de mesociclo"
            className="p-2 rounded-lg text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface cursor-pointer"
          >
            <span className="material-symbols-outlined text-lg">close</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto flex flex-col gap-4">
          {errorMsg && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-error-container/20 border border-error/30 text-xs text-error"
            >
              {errorMsg}
            </div>
          )}

          <label className="flex flex-col gap-1.5 text-xs">
            <span className="font-semibold text-on-surface">Nombre del bloque</span>
            <input
              type="text"
              required
              maxLength={120}
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Ej. Hipertrofia Bloque 1"
              className="h-11 px-3 rounded-xl bg-surface-container-low border border-outline-variant text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <label className="flex flex-col gap-1.5 text-xs">
              <span className="font-semibold text-on-surface">Objetivo del bloque</span>
              <select
                value={goal}
                onChange={e => setGoal(e.target.value as MesocycleGoal)}
                className="h-11 px-3 rounded-xl bg-surface-container-low border border-outline-variant text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
              >
                {GOAL_OPTIONS.map(opt => (
                  <option key={opt} value={opt}>
                    {MESOCYCLE_GOAL_LABELS[opt]}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1.5 text-xs">
              <span className="font-semibold text-on-surface">Fecha de inicio</span>
              <input
                type="date"
                required
                value={startDate}
                onChange={e => setStartDate(e.target.value)}
                className="h-11 px-3 rounded-xl bg-surface-container-low border border-outline-variant text-sm text-on-surface tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
            </label>
          </div>

          <div className="flex flex-col gap-1.5 text-xs">
            <span className="font-semibold text-on-surface">Duración del mesociclo</span>
            <div className="grid grid-cols-4 gap-2">
              {MESOCYCLE_DURATION_OPTIONS.map(weeks => {
                const selected = durationWeeks === weeks;
                return (
                  <button
                    key={weeks}
                    type="button"
                    onClick={() => setDurationWeeks(weeks)}
                    className={`h-10 rounded-xl border text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                      selected
                        ? 'bg-primary text-on-primary border-primary'
                        : 'bg-surface-container-low text-on-surface border-outline-variant hover:bg-surface-container'
                    }`}
                  >
                    {weeks} sem.
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <label className="flex flex-col gap-1.5 text-xs">
              <span className="font-semibold text-on-surface">Rutina asociada (opcional)</span>
              <select
                value={routineId}
                onChange={e => setRoutineId(e.target.value)}
                className="h-11 px-3 rounded-xl bg-surface-container-low border border-outline-variant text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
              >
                <option value="">Sin rutina específica</option>
                {routines.map(r => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.frequencyDays}d/sem)
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1.5 text-xs">
              <span className="font-semibold text-on-surface">Estado del bloque</span>
              <select
                value={status}
                onChange={e => setStatus(e.target.value as MesocycleStatus)}
                className="h-11 px-3 rounded-xl bg-surface-container-low border border-outline-variant text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
              >
                {STATUS_OPTIONS.map(st => (
                  <option key={st} value={st}>
                    {MESOCYCLE_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="flex flex-col gap-1.5 text-xs">
            <span className="font-semibold text-on-surface">Notas del bloque (opcional)</span>
            <textarea
              rows={2}
              maxLength={1000}
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder="Ej. Priorizar deltoide lateral e isquios; descarga en semana 6."
              className="p-3 rounded-xl bg-surface-container-low border border-outline-variant text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 resize-none"
            />
          </label>

          {status === 'active' && (
            <p className="text-[11px] text-on-surface-variant">
              Al activar este bloque, cualquier otro mesociclo activo previo pasará a estado pausado para conservar un único bloque principal.
            </p>
          )}

          <div className="pt-2 border-t border-outline-variant/70 flex flex-wrap items-center justify-between gap-3">
            {mode === 'edit' && initialMesocycle && onDeleteMesocycle ? (
              confirmDelete ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={handleDelete}
                    className="h-10 px-3 rounded-xl bg-error text-on-error text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Confirmar eliminar
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="h-10 px-2.5 rounded-xl text-xs text-on-surface-variant hover:bg-surface-container-low cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="h-10 px-3 rounded-xl text-xs font-medium text-error hover:bg-error-container/15 cursor-pointer inline-flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-base">delete</span>
                  <span>Eliminar</span>
                </button>
              )
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="h-10 px-4 rounded-xl border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low text-on-surface text-xs font-medium cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="h-10 px-4 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {isSubmitting
                  ? 'Guardando...'
                  : mode === 'edit'
                    ? 'Guardar cambios'
                    : 'Crear mesociclo'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
