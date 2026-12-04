import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import {
  calculateNutrients,
  getFoodById,
  getHybridCategoryForFood,
  roundNutrients,
} from '../../services/nutritionMath';
import { getTodayLocalDateString } from '../../services/dateUtils';
import { MealMoment } from '../../types';
import {
  FoodItem,
  FoodPreparationState,
  HYBRID_FOOD_CATEGORIES,
  HybridFoodCategory,
  NutritionalBreakdown,
} from '../../types/nutrition';
import { normalizeDecimalDraft, parseLocaleNumber } from '../../utils/numberInput';
import { QuickCreateFoodModal } from './QuickCreateFoodModal';

export type EquivalenceMode = 'isoproteico' | 'isocalorico' | 'isoglucido';

export interface SubstitutionSourceItem {
  mealId?: string;
  foodId?: string;
  name: string;
  grams: number;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  fiber?: number;
  moment?: MealMoment;
  dateTime?: string;
}

export interface RecipeSubstitutePayload {
  foodId: string;
  foodName: string;
  grams: number;
  preparationState?: FoodPreparationState;
  sourceFdcId: number;
  isCustom: boolean;
  nutrients: NutritionalBreakdown;
}

export interface FoodSubstitutionModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialSource?: SubstitutionSourceItem | null;
  targetDate?: string;
  defaultMoment?: MealMoment;
  mode?: 'daily-log' | 'recipe-ingredient';
  onApplyToRecipe?: (substitute: RecipeSubstitutePayload) => void;
  onCustomApply?: (substitute: RecipeSubstitutePayload) => Promise<void> | void;
  customApplyLabel?: string;
}

const MEAL_MOMENTS: Array<{ id: MealMoment; label: string; defaultTime: string }> = [
  { id: 'desayuno', label: 'Desayuno', defaultTime: '08:00' },
  { id: 'almuerzo', label: 'Almuerzo', defaultTime: '13:00' },
  { id: 'merienda', label: 'Merienda', defaultTime: '17:00' },
  { id: 'cena', label: 'Cena', defaultTime: '20:30' },
  { id: 'snack', label: 'Snacks', defaultTime: '11:00' },
];

const PRACTICAL_PRESETS: Array<{ id: string; fallbackMatch: string; shortLabel: string }> = [
  { id: 'gf_pechuga_pollo', fallbackMatch: 'pechuga de pollo', shortLabel: 'Pechuga de pollo' },
  { id: 'gf_carne_molida_magra', fallbackMatch: 'lomo de res', shortLabel: 'Carne magra' },
  { id: 'gf_huevo_entero', fallbackMatch: 'huevo entero', shortLabel: 'Huevo entero' },
  { id: 'gf_claras_huevo', fallbackMatch: 'clara', shortLabel: 'Claras de huevo' },
  { id: 'gf_tilapia', fallbackMatch: 'tilapia', shortLabel: 'Pescado blanco' },
  { id: 'gf_salmon', fallbackMatch: 'salmón', shortLabel: 'Salmón' },
  { id: 'gf_atun_agua', fallbackMatch: 'atún', shortLabel: 'Atún en agua' },
  { id: 'gf_arroz_blanco_cocido', fallbackMatch: 'arroz blanco', shortLabel: 'Arroz cocido' },
  { id: 'gf_papa_cocida', fallbackMatch: 'papa', shortLabel: 'Papa cocida' },
  { id: 'gf_banano', fallbackMatch: 'banano', shortLabel: 'Plátano / Banano' },
  { id: 'gf_avena_hojuelas', fallbackMatch: 'avena', shortLabel: 'Avena en hojuelas' },
  { id: 'gf_yogur_griego', fallbackMatch: 'yogur griego', shortLabel: 'Yogur griego' },
  { id: 'gf_aguacate_hass', fallbackMatch: 'aguacate', shortLabel: 'Aguacate Hass' },
];

const PRACTICAL_ID_SET = new Set(PRACTICAL_PRESETS.map(p => p.id));

const CATEGORY_FILTER_OPTIONS: Array<{ id: HybridFoodCategory | 'all'; label: string }> = [
  { id: 'all', label: 'Todas las categorías' },
  ...HYBRID_FOOD_CATEGORIES.map(c => ({ id: c, label: c })),
];

function detectSmartMode(calories: number, protein: number, carbs: number): EquivalenceMode {
  if (protein >= 8 && protein * 4 >= calories * 0.35) {
    return 'isoproteico';
  }
  if (carbs >= 10 && carbs * 4 >= calories * 0.42) {
    return 'isoglucido';
  }
  return 'isocalorico';
}

function getCurrentTimeHHmm(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

function roundPracticalGrams(rawGrams: number): number {
  const clamped = Math.max(1, Math.min(2500, rawGrams));
  if (clamped < 20) {
    return Math.round(clamped * 10) / 10;
  }
  return Math.round(clamped);
}

interface ComputedSubstitute {
  food: FoodItem;
  grams: number;
  nutrients: NutritionalBreakdown;
  deltaKcal: number;
  deltaPct: number;
  deltaProtein: number;
  deltaCarbs: number;
  deltaFats: number;
  isPracticalPreset: boolean;
}

export const FoodSubstitutionModal: React.FC<FoodSubstitutionModalProps> = ({
  isOpen,
  onClose,
  initialSource,
  targetDate,
  defaultMoment = 'almuerzo',
  mode = 'daily-log',
  onApplyToRecipe,
  onCustomApply,
  customApplyLabel,
}) => {
  const { addMealLog, updateMealLog, selectedDate, showToast, hybridFoods } = useApp();

  const [equivalenceMode, setEquivalenceMode] = useState<EquivalenceMode>('isoproteico');
  const [sourceCatalogId, setSourceCatalogId] = useState<string>('gf_pechuga_pollo');
  const [usingCustomInitialSource, setUsingCustomInitialSource] = useState(false);
  const [showSourcePicker, setShowSourcePicker] = useState(false);
  const [sourceSearch, setSourceSearch] = useState('');
  const [sourceGramsDraft, setSourceGramsDraft] = useState<string>('150');

  const [targetSearch, setTargetSearch] = useState('');
  const [targetCategory, setTargetCategory] = useState<HybridFoodCategory | 'all'>('all');
  const [selectedTargetFoodId, setSelectedTargetFoodId] = useState<string>('');
  const [customTargetGramsDraft, setCustomTargetGramsDraft] = useState<string>('');
  const [targetMoment, setTargetMoment] = useState<MealMoment>(defaultMoment);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isQuickCreateOpen, setIsQuickCreateOpen] = useState(false);

  const resolvedPresets = useMemo(() => {
    return PRACTICAL_PRESETS.map(preset => {
      const matched =
        hybridFoods.find(f => f.id === preset.id) ??
        hybridFoods.find(f => f.name.toLowerCase().includes(preset.fallbackMatch));
      return matched ? { id: matched.id, shortLabel: preset.shortLabel } : null;
    }).filter((item): item is { id: string; shortLabel: string } => item !== null);
  }, [hybridFoods]);

  // Sync modal state on open / initialSource change
  useEffect(() => {
    if (!isOpen) return;

    setTargetSearch('');
    setTargetCategory('all');
    setSelectedTargetFoodId('');
    setCustomTargetGramsDraft('');
    setShowSourcePicker(false);
    setSourceSearch('');
    setIsSubmitting(false);
    setTargetMoment(initialSource?.moment || defaultMoment || 'almuerzo');

    if (initialSource) {
      const matchedById = initialSource.foodId
        ? hybridFoods.find(f => f.id === initialSource.foodId) ?? getFoodById(initialSource.foodId)
        : undefined;
      const matchedByName = !matchedById
        ? hybridFoods.find(
            f => f.name.toLowerCase() === initialSource.name.trim().toLowerCase()
          )
        : undefined;
      const matchedFood = matchedById || matchedByName;

      if (matchedFood) {
        setSourceCatalogId(matchedFood.id);
        setUsingCustomInitialSource(false);
      } else {
        setUsingCustomInitialSource(true);
      }

      const initialGrams =
        initialSource.grams > 0 ? Math.round(initialSource.grams * 10) / 10 : 100;
      setSourceGramsDraft(String(initialGrams));
      setEquivalenceMode(
        detectSmartMode(
          initialSource.calories,
          initialSource.protein,
          initialSource.carbs
        )
      );
    } else {
      const defaultFood =
        hybridFoods.find(f => f.id === 'gf_pechuga_pollo') ||
        getFoodById('usda-171477-pechuga-pollo-asada') ||
        hybridFoods[0];
      if (defaultFood) {
        setSourceCatalogId(defaultFood.id);
      }
      setUsingCustomInitialSource(false);
      setSourceGramsDraft('150');
      setEquivalenceMode('isoproteico');
    }
  }, [isOpen, initialSource, defaultMoment, hybridFoods]);

  // Escape closes modal
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isQuickCreateOpen) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, isQuickCreateOpen, onClose]);

  const parsedSourceGrams = useMemo(() => {
    const val = parseLocaleNumber(sourceGramsDraft);
    if (val === null || !Number.isFinite(val) || val <= 0) return 100;
    return Math.min(5000, Math.round(val * 10) / 10);
  }, [sourceGramsDraft]);

  const sourceFoodObj = useMemo(() => {
    if (usingCustomInitialSource) return undefined;
    return hybridFoods.find(f => f.id === sourceCatalogId) || getFoodById(sourceCatalogId) || hybridFoods[0];
  }, [sourceCatalogId, usingCustomInitialSource, hybridFoods]);

  const sourceSummary = useMemo(() => {
    if (usingCustomInitialSource && initialSource) {
      const baseGrams = initialSource.grams > 0 ? initialSource.grams : 100;
      const scale = parsedSourceGrams / baseGrams;
      return {
        name: initialSource.name,
        hybridCategory: undefined as HybridFoodCategory | undefined,
        grams: parsedSourceGrams,
        nutrients: roundNutrients(
          {
            calories: Math.max(0, initialSource.calories * scale),
            protein: Math.max(0, initialSource.protein * scale),
            carbs: Math.max(0, initialSource.carbs * scale),
            fats: Math.max(0, initialSource.fats * scale),
            fiber: Math.max(0, (initialSource.fiber ?? 0) * scale),
          },
          1
        ),
      };
    }

    const food = sourceFoodObj || hybridFoods[0];
    if (!food) {
      return {
        name: 'Alimento',
        hybridCategory: undefined as HybridFoodCategory | undefined,
        grams: parsedSourceGrams,
        nutrients: { calories: 0, protein: 0, carbs: 0, fats: 0, fiber: 0 },
      };
    }
    return {
      name: food.name,
      hybridCategory: getHybridCategoryForFood(food),
      grams: parsedSourceGrams,
      nutrients: roundNutrients(calculateNutrients(food, parsedSourceGrams), 1),
    };
  }, [usingCustomInitialSource, initialSource, sourceFoodObj, parsedSourceGrams, hybridFoods]);

  const filteredSourceCatalog = useMemo(() => {
    const q = sourceSearch.toLowerCase().trim();
    return hybridFoods.filter(f => {
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        f.tags.some(t => t.toLowerCase().includes(q))
      );
    }).slice(0, 24);
  }, [sourceSearch, hybridFoods]);

  const computedSubstitutes = useMemo((): ComputedSubstitute[] => {
    const q = targetSearch.toLowerCase().trim();
    const results: ComputedSubstitute[] = [];

    for (const food of hybridFoods) {
      if (!usingCustomInitialSource && sourceFoodObj && food.id === sourceFoodObj.id) {
        continue;
      }
      const hybridCat = getHybridCategoryForFood(food);
      if (targetCategory !== 'all' && hybridCat !== targetCategory) {
        continue;
      }
      if (q) {
        const matchName = food.name.toLowerCase().includes(q);
        const matchTag = food.tags.some(t => t.toLowerCase().includes(q));
        if (!matchName && !matchTag) continue;
      }

      // Exclude tiny condiments/water unless user explicitly searched for them
      if (
        !q &&
        targetCategory === 'all' &&
        (food.category === 'condimentos' || food.category === 'bebidas')
      ) {
        continue;
      }

      let sourceMetric = sourceSummary.nutrients.calories;
      let targetPer100 = food.caloriesPer100g;

      if (equivalenceMode === 'isoproteico') {
        sourceMetric = sourceSummary.nutrients.protein;
        targetPer100 = food.proteinPer100g;
        if (sourceMetric > 0.5 && targetPer100 < 2.0) continue;
      } else if (equivalenceMode === 'isoglucido') {
        sourceMetric = sourceSummary.nutrients.carbs;
        targetPer100 = food.carbsPer100g;
        if (sourceMetric > 0.5 && targetPer100 < 3.0) continue;
      } else {
        if (sourceMetric > 5 && targetPer100 < 10) continue;
      }

      const rawGrams =
        sourceMetric > 0 && targetPer100 > 0
          ? (sourceMetric / targetPer100) * 100
          : sourceSummary.grams;

      // Skip absurd portion sizes (> 2 kg) unless user searched specifically
      if (!q && (rawGrams > 1800 || rawGrams < 2)) continue;

      const grams = roundPracticalGrams(rawGrams);
      const nutrients = roundNutrients(calculateNutrients(food, grams), 1);
      const deltaKcal = Math.round(nutrients.calories - sourceSummary.nutrients.calories);
      const deltaPct =
        sourceSummary.nutrients.calories > 0
          ? Math.round((deltaKcal / sourceSummary.nutrients.calories) * 1000) / 10
          : 0;

      results.push({
        food,
        grams,
        nutrients,
        deltaKcal,
        deltaPct,
        deltaProtein: Math.round((nutrients.protein - sourceSummary.nutrients.protein) * 10) / 10,
        deltaCarbs: Math.round((nutrients.carbs - sourceSummary.nutrients.carbs) * 10) / 10,
        deltaFats: Math.round((nutrients.fats - sourceSummary.nutrients.fats) * 10) / 10,
        isPracticalPreset: PRACTICAL_ID_SET.has(food.id),
      });
    }

    // Prioritize same-category / practical options and closest caloric balance
    results.sort((a, b) => {
      const aSameCat =
        sourceSummary.hybridCategory && getHybridCategoryForFood(a.food) === sourceSummary.hybridCategory
          ? 0
          : 1;
      const bSameCat =
        sourceSummary.hybridCategory && getHybridCategoryForFood(b.food) === sourceSummary.hybridCategory
          ? 0
          : 1;
      if (aSameCat !== bSameCat) return aSameCat - bSameCat;

      const aPreset = a.isPracticalPreset ? 0 : 1;
      const bPreset = b.isPracticalPreset ? 0 : 1;
      if (aPreset !== bPreset) return aPreset - bPreset;

      return Math.abs(a.deltaKcal) - Math.abs(b.deltaKcal);
    });

    return results;
  }, [
    hybridFoods,
    targetSearch,
    targetCategory,
    equivalenceMode,
    sourceSummary,
    sourceFoodObj,
    usingCustomInitialSource,
  ]);

  // Select best substitute automatically if none selected or filtered out
  const activeSubstitute = useMemo(() => {
    if (computedSubstitutes.length === 0) return null;
    const found = computedSubstitutes.find(s => s.food.id === selectedTargetFoodId);
    return found || computedSubstitutes[0];
  }, [computedSubstitutes, selectedTargetFoodId]);

  // Keep editable target grams synced when active substitute changes
  useEffect(() => {
    if (activeSubstitute) {
      setCustomTargetGramsDraft(String(activeSubstitute.grams));
    } else {
      setCustomTargetGramsDraft('');
    }
  }, [activeSubstitute?.food.id, activeSubstitute?.grams]);

  const effectiveTargetPreview = useMemo(() => {
    if (!activeSubstitute) return null;
    const parsed = parseLocaleNumber(customTargetGramsDraft);
    const grams =
      parsed !== null && Number.isFinite(parsed) && parsed > 0
        ? Math.min(5000, Math.round(parsed * 10) / 10)
        : activeSubstitute.grams;
    const nutrients = roundNutrients(calculateNutrients(activeSubstitute.food, grams), 1);
    const deltaKcal = Math.round(nutrients.calories - sourceSummary.nutrients.calories);
    return {
      food: activeSubstitute.food,
      grams,
      nutrients,
      deltaKcal,
    };
  }, [activeSubstitute, customTargetGramsDraft, sourceSummary.nutrients.calories]);

  if (!isOpen) return null;

  const isReplacingExistingMeal = Boolean(mode === 'daily-log' && initialSource?.mealId);
  const effectiveDate = targetDate || selectedDate || getTodayLocalDateString();

  const modeLabel =
    equivalenceMode === 'isoproteico'
      ? 'Isoproteico'
      : equivalenceMode === 'isoglucido'
      ? 'Isoglúcido'
      : 'Isocalórico';

  const handleApplySubstitute = async () => {
    if (!effectiveTargetPreview) return;
    const { food, grams, nutrients } = effectiveTargetPreview;

    if (onCustomApply) {
      setIsSubmitting(true);
      try {
        await onCustomApply({
          foodId: food.id,
          foodName: food.name,
          grams,
          preparationState: food.state,
          sourceFdcId: food.source.fdcId,
          isCustom: false,
          nutrients,
        });
        onClose();
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    if (mode === 'recipe-ingredient') {
      if (onApplyToRecipe) {
        onApplyToRecipe({
          foodId: food.id,
          foodName: food.name,
          grams,
          preparationState: food.state,
          sourceFdcId: food.source.fdcId,
          isCustom: false,
          nutrients,
        });
      }
      onClose();
      return;
    }

    setIsSubmitting(true);
    try {
      const roundedCalories = Math.round(nutrients.calories);

      if (isReplacingExistingMeal && initialSource?.mealId) {
        const ok = await updateMealLog(initialSource.mealId, {
          title: food.name,
          portion: `${grams} g`,
          description: `Sustitución ${modeLabel.toLowerCase()} de ${sourceSummary.name}`,
          calories: roundedCalories,
          protein: nutrients.protein,
          carbs: nutrients.carbs,
          fats: nutrients.fats,
          fiber: nutrients.fiber,
          foodId: food.id,
          foodFdcId: food.source.fdcId,
          grams,
          moment: targetMoment,
          source: 'Manual',
        });
        if (ok) {
          showToast(
            `Sustituido por ${grams} g de ${food.name} (${roundedCalories} kcal)`,
            'info'
          );
          onClose();
        }
      } else {
        const momentMeta = MEAL_MOMENTS.find(m => m.id === targetMoment);
        const timeStr =
          effectiveDate === getTodayLocalDateString()
            ? getCurrentTimeHHmm()
            : momentMeta?.defaultTime || '12:00';

        const created = await addMealLog({
          dateTime: `${effectiveDate}T${timeStr}`,
          moment: targetMoment,
          title: food.name,
          description: `Equivalencia ${modeLabel.toLowerCase()} de ${sourceSummary.name}`,
          portion: `${grams} g`,
          calories: roundedCalories,
          protein: nutrients.protein,
          carbs: nutrients.carbs,
          fats: nutrients.fats,
          fiber: nutrients.fiber,
          source: 'Manual',
          verified: true,
          foodId: food.id,
          foodFdcId: food.source.fdcId,
          grams,
        });
        if (created) {
          showToast(
            `${grams} g de ${food.name} añadidos a ${momentMeta?.label || targetMoment}`,
            'info'
          );
          onClose();
        }
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-black/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="food-substitution-title"
    >
      <div className="bg-surface-container-lowest w-full max-w-4xl rounded-2xl shadow-2xl border border-surface-container flex flex-col max-h-[calc(100dvh-1.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] sm:max-h-[92vh] overflow-hidden">
        {/* Header */}
        <header className="px-5 py-4 border-b border-surface-container flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2
              id="food-substitution-title"
              className="font-headline-sm text-lg font-semibold text-on-surface flex items-center gap-2"
            >
              <span className="material-symbols-outlined text-primary">swap_horiz</span>
              <span className="truncate">
                {isReplacingExistingMeal
                  ? 'Sustituir alimento registrado'
                  : mode === 'recipe-ingredient'
                  ? 'Equivalencias para ingrediente de receta'
                  : 'Calculadora de equivalencias nutricionales'}
              </span>
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Calcula los gramos exactos del alimento sustituto con tu catálogo global y personal para conservar tu objetivo diario.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors cursor-pointer shrink-0"
            aria-label="Cerrar equivalencias"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </header>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-5 flex flex-col gap-5">
          {/* Row 1: Source Food + Equivalence Criterion */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            {/* Base Food Panel */}
            <div className="lg:col-span-7 bg-surface-container-low rounded-xl p-4 border border-surface-container flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
                  Alimento original a reemplazar
                </span>
                <button
                  type="button"
                  onClick={() => setShowSourcePicker(prev => !prev)}
                  className="text-xs font-semibold text-primary hover:underline cursor-pointer whitespace-nowrap shrink-0"
                >
                  {showSourcePicker ? 'Ocultar lista' : 'Cambiar alimento base'}
                </button>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-sm text-on-surface truncate">
                    {sourceSummary.name}
                  </div>
                  <div className="text-xs text-on-surface-variant tabular-nums mt-1">
                    {Math.round(sourceSummary.nutrients.calories)} kcal · P {sourceSummary.nutrients.protein}g · C{' '}
                    {sourceSummary.nutrients.carbs}g · G {sourceSummary.nutrients.fats}g
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <label className="text-xs text-on-surface-variant">Cantidad:</label>
                  <div className="flex items-center bg-surface-container-lowest border border-surface-container rounded-lg px-2.5 py-1.5">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={sourceGramsDraft}
                      onChange={e => setSourceGramsDraft(normalizeDecimalDraft(e.target.value))}
                      className="w-16 text-right font-semibold text-sm text-on-surface bg-transparent focus:outline-none tabular-nums"
                      aria-label="Gramos del alimento original"
                    />
                    <span className="text-xs text-on-surface-variant ml-1">g</span>
                  </div>
                </div>
              </div>

              {/* Practical presets row */}
              {!initialSource && resolvedPresets.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {resolvedPresets.slice(0, 8).map(preset => {
                    const active = !usingCustomInitialSource && sourceCatalogId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setUsingCustomInitialSource(false);
                          setSourceCatalogId(preset.id);
                          setShowSourcePicker(false);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-primary text-on-primary font-semibold'
                            : 'bg-surface-container-lowest border border-surface-container text-on-surface-variant hover:text-on-surface'
                        }`}
                      >
                        {preset.shortLabel}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Searchable base food selector */}
              {showSourcePicker && (
                <div className="pt-2 border-t border-surface-container flex flex-col gap-2">
                  <input
                    type="text"
                    value={sourceSearch}
                    onChange={e => setSourceSearch(e.target.value)}
                    placeholder="Buscar alimento base (pollo, carne, huevo, arroz, papa, avena...)"
                    className="w-full px-3 py-1.5 rounded-lg bg-surface-container-lowest border border-surface-container text-xs text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/25"
                  />
                  <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {filteredSourceCatalog.map(food => (
                      <button
                        key={food.id}
                        type="button"
                        onClick={() => {
                          setUsingCustomInitialSource(false);
                          setSourceCatalogId(food.id);
                          setShowSourcePicker(false);
                        }}
                        className={`p-2 rounded-lg text-left text-xs border transition-colors cursor-pointer ${
                          !usingCustomInitialSource && sourceCatalogId === food.id
                            ? 'bg-primary/10 border-primary text-primary font-semibold'
                            : 'bg-surface-container-lowest border-surface-container text-on-surface hover:bg-surface-container'
                        }`}
                      >
                        <div className="truncate font-medium">{food.name}</div>
                        <div className="text-[11px] text-on-surface-variant tabular-nums">
                          {food.caloriesPer100g} kcal · P {food.proteinPer100g}g / 100g
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Criterion & Destination Moment */}
            <div className="lg:col-span-5 bg-surface-container-low rounded-xl p-4 border border-surface-container flex flex-col justify-between gap-3">
              <div>
                <span className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant block mb-2">
                  Criterio de equivalencia
                </span>
                <div className="grid grid-cols-3 gap-1.5 bg-surface-container-lowest p-1 rounded-xl border border-surface-container">
                  {(
                    [
                      { id: 'isoproteico', label: 'Proteína' },
                      { id: 'isocalorico', label: 'Calorías' },
                      { id: 'isoglucido', label: 'Carbos' },
                    ] as Array<{ id: EquivalenceMode; label: string }>
                  ).map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setEquivalenceMode(opt.id)}
                      className={`py-1.5 px-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        equivalenceMode === opt.id
                          ? 'bg-primary text-on-primary'
                          : 'text-on-surface-variant hover:text-on-surface'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-on-surface-variant mt-2 tabular-nums">
                  {equivalenceMode === 'isoproteico' &&
                    `Igualando ${sourceSummary.nutrients.protein} g de proteína neta.`}
                  {equivalenceMode === 'isocalorico' &&
                    `Igualando ${Math.round(sourceSummary.nutrients.calories)} kcal totales.`}
                  {equivalenceMode === 'isoglucido' &&
                    `Igualando ${sourceSummary.nutrients.carbs} g de carbohidratos.`}
                </p>
              </div>

              {mode === 'daily-log' && !onCustomApply && (
                <div>
                  <span className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant block mb-1.5">
                    Momento en Registro Diario
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {MEAL_MOMENTS.map(m => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setTargetMoment(m.id)}
                        className={`px-2 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                          targetMoment === m.id
                            ? 'bg-primary text-on-primary font-semibold'
                            : 'bg-surface-container-lowest border border-surface-container text-on-surface-variant hover:text-on-surface'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Row 2: Search & Category Filter for Substitute */}
          <div className="flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-lg">
                  search
                </span>
                <input
                  type="text"
                  value={targetSearch}
                  onChange={e => setTargetSearch(e.target.value)}
                  placeholder="Buscar sustituto (pollo, carne magra, huevo, claras, pescado, arroz, papa, plátano, avena...)"
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-surface-container-low border border-surface-container text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/25"
                />
              </div>
              <select
                value={targetCategory}
                onChange={e => setTargetCategory(e.target.value as HybridFoodCategory | 'all')}
                className="px-3 py-2 rounded-xl bg-surface-container-low border border-surface-container text-sm text-on-surface focus:outline-hidden"
                aria-label="Filtrar categoría de sustituto"
              >
                {CATEGORY_FILTER_OPTIONS.map(cat => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setIsQuickCreateOpen(true)}
                className="min-h-[40px] px-3 py-2 rounded-xl border border-primary/30 bg-primary/10 hover:bg-primary/20 text-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <span className="material-symbols-outlined text-base">add</span>
                <span>Nuevo ingrediente</span>
              </button>
            </div>

            {/* Equivalent Options Grid */}
            {computedSubstitutes.length === 0 ? (
              <div className="p-6 text-center bg-surface-container-low rounded-xl border border-surface-container text-sm text-on-surface-variant">
                No hay alimentos compatibles para igualar{' '}
                {equivalenceMode === 'isoproteico'
                  ? 'proteína'
                  : equivalenceMode === 'isoglucido'
                  ? 'carbohidratos'
                  : 'calorías'}{' '}
                con los filtros actuales. Prueba cambiar a criterio Calórico o limpiar la búsqueda.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-1">
                {computedSubstitutes.map(sub => {
                  const isSelected = activeSubstitute?.food.id === sub.food.id;
                  return (
                    <button
                      key={sub.food.id}
                      type="button"
                      onClick={() => setSelectedTargetFoodId(sub.food.id)}
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                        isSelected
                          ? 'bg-primary/10 border-primary'
                          : 'bg-surface-container-lowest border-surface-container hover:bg-surface-container-low'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-sm text-on-surface truncate">
                          {sub.food.name}
                        </div>
                        <div className="text-xs text-on-surface-variant tabular-nums mt-0.5">
                          {Math.round(sub.nutrients.calories)} kcal · P {sub.nutrients.protein}g · C{' '}
                          {sub.nutrients.carbs}g · G {sub.nutrients.fats}g
                        </div>
                      </div>

                      <div className="text-right shrink-0 tabular-nums">
                        <div className="text-base font-bold text-primary">
                          {sub.grams} g
                        </div>
                        <div
                          className={`text-[11px] font-medium ${
                            Math.abs(sub.deltaPct) <= 5
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-on-surface-variant'
                          }`}
                        >
                          {sub.deltaKcal >= 0 ? `+${sub.deltaKcal}` : sub.deltaKcal} kcal
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Row 3: Selected Substitute Confirmation Bar */}
          {effectiveTargetPreview && (
            <div className="bg-surface-container-low rounded-xl p-4 border border-primary/30 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold uppercase tracking-wider text-primary">
                  Sustituto seleccionado ({modeLabel})
                </div>
                <div className="font-semibold text-base text-on-surface mt-0.5 truncate">
                  {effectiveTargetPreview.food.name}
                </div>
                <div className="text-xs text-on-surface-variant tabular-nums mt-1">
                  {Math.round(effectiveTargetPreview.nutrients.calories)} kcal (
                  {effectiveTargetPreview.deltaKcal >= 0
                    ? `+${effectiveTargetPreview.deltaKcal}`
                    : effectiveTargetPreview.deltaKcal}{' '}
                  kcal vs original) · P {effectiveTargetPreview.nutrients.protein}g · C{' '}
                  {effectiveTargetPreview.nutrients.carbs}g · G {effectiveTargetPreview.nutrients.fats}g
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <div className="flex items-center bg-surface-container-lowest border border-surface-container rounded-lg px-2.5 py-1.5">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={customTargetGramsDraft}
                    onChange={e =>
                      setCustomTargetGramsDraft(normalizeDecimalDraft(e.target.value))
                    }
                    className="w-16 text-right font-bold text-sm text-on-surface bg-transparent focus:outline-none tabular-nums"
                    aria-label="Gramos del alimento sustituto"
                  />
                  <span className="text-xs text-on-surface-variant ml-1">g</span>
                </div>

                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleApplySubstitute}
                  className="px-4 py-2.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-base">check</span>
                  <span>
                    {isSubmitting
                      ? 'Aplicando...'
                      : customApplyLabel || 'Usar este sustituto'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
      <QuickCreateFoodModal
        isOpen={isQuickCreateOpen}
        onClose={() => setIsQuickCreateOpen(false)}
        initialName={targetSearch}
        onCreated={food => {
          setSelectedTargetFoodId(food.id);
        }}
      />
    </div>
  );
};
