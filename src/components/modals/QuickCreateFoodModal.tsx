import React, { useEffect, useState } from 'react';
import { Sparkles, X, Loader2, AlertCircle, Plus } from 'lucide-react';
import {
  FoodItem,
  HYBRID_FOOD_CATEGORIES,
  HybridFoodCategory,
} from '../../types/nutrition';
import { useApp } from '../../context/AppContext';

interface QuickCreateFoodModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialName?: string;
  onCreated?: (food: FoodItem) => void;
}

function parseLocaleFloat(raw: string): number {
  const cleaned = raw.trim().replace(/,/g, '.');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
}

export const QuickCreateFoodModal: React.FC<QuickCreateFoodModalProps> = ({
  isOpen,
  onClose,
  initialName = '',
  onCreated,
}) => {
  const { createPersonalFood, estimateFoodWithAi } = useApp();

  const [name, setName] = useState(initialName);
  const [category, setCategory] = useState<HybridFoodCategory>('Proteínas');
  const [calories, setCalories] = useState('');
  const [protein, setProtein] = useState('');
  const [carbs, setCarbs] = useState('');
  const [fats, setFats] = useState('');
  const [isEstimating, setIsEstimating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [aiStatusNote, setAiStatusNote] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setName(initialName.trim());
      setCategory('Proteínas');
      setCalories('');
      setProtein('');
      setCarbs('');
      setFats('');
      setErrorMsg(null);
      setAiStatusNote(null);
    }
  }, [isOpen, initialName]);

  if (!isOpen) return null;

  const parsedP = parseLocaleFloat(protein || '0');
  const parsedC = parseLocaleFloat(carbs || '0');
  const parsedF = parseLocaleFloat(fats || '0');
  const computedMacroKcal =
    Number.isFinite(parsedP) && Number.isFinite(parsedC) && Number.isFinite(parsedF)
      ? Math.round(parsedP * 4 + parsedC * 4 + parsedF * 9)
      : 0;

  const handleEstimateWithAi = async () => {
    const cleanName = name.trim();
    if (cleanName.length < 2) {
      setErrorMsg('Escribe al menos el nombre del alimento para estimarlo con IA.');
      return;
    }

    setErrorMsg(null);
    setAiStatusNote(null);
    setIsEstimating(true);
    try {
      const estimated = await estimateFoodWithAi(cleanName);
      setName(estimated.name);
      setCategory(estimated.category);
      setCalories(String(estimated.caloriesPer100g));
      setProtein(String(estimated.proteinPer100g));
      setCarbs(String(estimated.carbsPer100g));
      setFats(String(estimated.fatsPer100g));
      setAiStatusNote('Valores por 100 g estimados con IA. Puedes ajustarlos antes de guardar.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo estimar el alimento con Gemini IA.');
    } finally {
      setIsEstimating(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanName = name.trim();
    if (cleanName.length < 2) {
      setErrorMsg('Ingresa un nombre válido (mínimo 2 caracteres).');
      return;
    }

    const kcal = parseLocaleFloat(calories);
    const p = parseLocaleFloat(protein || '0');
    const c = parseLocaleFloat(carbs || '0');
    const f = parseLocaleFloat(fats || '0');

    if (!Number.isFinite(kcal) || kcal < 0 || kcal > 1200) {
      setErrorMsg('Las calorías por 100 g deben estar entre 0 y 1,200 kcal.');
      return;
    }
    if (
      !Number.isFinite(p) || p < 0 || p > 100 ||
      !Number.isFinite(c) || c < 0 || c > 100 ||
      !Number.isFinite(f) || f < 0 || f > 100
    ) {
      setErrorMsg('Proteína, carbohidratos y grasas deben estar entre 0 y 100 g por 100 g.');
      return;
    }

    setIsSaving(true);
    try {
      const created = await createPersonalFood({
        name: cleanName,
        category,
        caloriesPer100g: Math.round(kcal * 10) / 10,
        proteinPer100g: Math.round(p * 10) / 10,
        carbsPer100g: Math.round(c * 10) / 10,
        fatsPer100g: Math.round(f * 10) / 10,
      });
      onCreated?.(created);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo guardar el ingrediente personal.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Crear ingrediente personal"
    >
      <div className="w-full max-w-md bg-surface-container-lowest border border-surface-container rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        <div className="px-5 py-4 border-b border-surface-container flex items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-on-surface tracking-tight">
              Nuevo ingrediente personal
            </h3>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Registra macros por cada 100 g y úsalo en tus recetas y registro diario.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 flex items-center justify-center rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-container/60 transition-colors shrink-0 cursor-pointer"
            aria-label="Cerrar modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl border border-error/30 bg-error-container/30 text-error text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {aiStatusNote && (
            <div className="p-3 rounded-xl border border-primary/30 bg-primary/10 text-primary text-xs">
              {aiStatusNote}
            </div>
          )}

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-bold text-on-surface">
                Nombre del alimento *
              </label>
              <button
                type="button"
                onClick={handleEstimateWithAi}
                disabled={isEstimating || isSaving}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-primary/30 bg-primary/10 hover:bg-primary/20 text-primary text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isEstimating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>{isEstimating ? 'Estimando...' : 'Estimar con IA'}</span>
              </button>
            </div>
            <input
              type="text"
              required
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Ej. Queso costeño bajo en grasa, Pan de bono..."
              className="w-full min-h-[42px] px-3.5 py-2 bg-surface-container-low border border-surface-container rounded-xl text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-hidden focus:border-primary transition-colors"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-on-surface mb-1.5">
              Categoría *
            </label>
            <select
              value={category}
              onChange={e => setCategory(e.target.value as HybridFoodCategory)}
              className="w-full min-h-[42px] px-3.5 py-2 bg-surface-container-low border border-surface-container rounded-xl text-sm text-on-surface focus:outline-hidden focus:border-primary transition-colors"
            >
              {HYBRID_FOOD_CATEGORIES.map(cat => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-on-surface mb-1.5">
                Calorías / 100 g (kcal) *
              </label>
              <input
                type="text"
                inputMode="decimal"
                required
                value={calories}
                onChange={e => setCalories(e.target.value)}
                placeholder="165"
                className="w-full min-h-[42px] px-3.5 py-2 bg-surface-container-low border border-surface-container rounded-xl text-sm text-on-surface tabular-nums focus:outline-hidden focus:border-primary"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-on-surface mb-1.5">
                Proteína / 100 g (g) *
              </label>
              <input
                type="text"
                inputMode="decimal"
                required
                value={protein}
                onChange={e => setProtein(e.target.value)}
                placeholder="22"
                className="w-full min-h-[42px] px-3.5 py-2 bg-surface-container-low border border-surface-container rounded-xl text-sm text-on-surface tabular-nums focus:outline-hidden focus:border-primary"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-on-surface mb-1.5">
                Carbohidratos / 100 g (g) *
              </label>
              <input
                type="text"
                inputMode="decimal"
                required
                value={carbs}
                onChange={e => setCarbs(e.target.value)}
                placeholder="0"
                className="w-full min-h-[42px] px-3.5 py-2 bg-surface-container-low border border-surface-container rounded-xl text-sm text-on-surface tabular-nums focus:outline-hidden focus:border-primary"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-on-surface mb-1.5">
                Grasas / 100 g (g) *
              </label>
              <input
                type="text"
                inputMode="decimal"
                required
                value={fats}
                onChange={e => setFats(e.target.value)}
                placeholder="3.5"
                className="w-full min-h-[42px] px-3.5 py-2 bg-surface-container-low border border-surface-container rounded-xl text-sm text-on-surface tabular-nums focus:outline-hidden focus:border-primary"
              />
            </div>
          </div>

          <p className="text-[11px] text-on-surface-variant tabular-nums">
            Referencia energética estimada por macros: {computedMacroKcal} kcal / 100 g.
          </p>

          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-surface-container">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 py-2 rounded-xl border border-surface-container text-xs font-bold text-on-surface hover:bg-surface-container/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSaving || isEstimating}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-primary text-on-primary text-xs font-bold hover:bg-primary/90 transition-colors inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              <span>{isSaving ? 'Guardando...' : 'Guardar en Mis Alimentos'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
