import React, { useState, useEffect, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { MealMoment } from '../../types';
import {
  FoodItem,
  FoodPreparationState,
  HYBRID_FOOD_CATEGORIES,
  HybridFoodCategory,
  NutritionalBreakdown,
} from '../../types/nutrition';
import {
  calculateRecipeNutrients,
  RecipeIngredientCalcInput,
  roundNutrients,
  searchFoods,
  formatNutrientValue,
  getFoodById,
  getHybridCategoryForFood,
} from '../../services/nutritionMath';
import {
  normalizeDecimalDraft,
  parseLocaleNumber,
} from '../../utils/numberInput';
import {
  FoodSubstitutionModal,
  RecipeSubstitutePayload,
  SubstitutionSourceItem,
} from './FoodSubstitutionModal';
import { QuickCreateFoodModal } from './QuickCreateFoodModal';

const MOMENT_OPTIONS: Array<{ value: MealMoment; label: string }> = [
  { value: 'desayuno', label: 'Desayuno' },
  { value: 'almuerzo', label: 'Almuerzo' },
  { value: 'merienda', label: 'Merienda' },
  { value: 'cena', label: 'Cena' },
  { value: 'snack', label: 'Snack / Refrigerio' },
];

type IngredientDraft = RecipeIngredientCalcInput & {
  preparationState?: FoodPreparationState;
  sourceFdcId?: number;
};

function parseLocaleDecimal(raw: string): number {
  const num = parseLocaleNumber(raw);
  return num !== null ? num : NaN;
}

export const RecipeModal: React.FC = () => {
  const {
    isRecipeModalOpen,
    recipeModalData,
    closeRecipeModal,
    addRecipe,
    updateRecipe,
    showToast,
    hybridFoods,
  } = useApp();

  const mode = recipeModalData?.mode || 'create';
  const isEditing = mode === 'edit';
  const isCloning = mode === 'clone';
  const sourceRecipe = recipeModalData?.recipe;

  // Form State
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [suggestedMoment, setSuggestedMoment] = useState<MealMoment>('almuerzo');
  const [servings, setServings] = useState<number>(1);
  const [prepTimeMinutes, setPrepTimeMinutes] = useState<number>(15);
  const [instructions, setInstructions] = useState('');
  const [imageUrl, setImageUrl] = useState('');

  // Selected Ingredients
  const [ingredients, setIngredients] = useState<IngredientDraft[]>([]);

  // Ingredient entry mode: USDA catalog vs manual
  const [ingredientMode, setIngredientMode] = useState<'catalog' | 'manual'>('catalog');

  // Search and food selector
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedFood, setSelectedFood] = useState<FoodItem | null>(null);
  const [gramsInput, setGramsInput] = useState<string>('100');

  // Manual ingredient fields
  const [manualName, setManualName] = useState('');
  const [manualGrams, setManualGrams] = useState('100');
  const [manualCalories, setManualCalories] = useState('');
  const [manualProtein, setManualProtein] = useState('');
  const [manualCarbs, setManualCarbs] = useState('');
  const [manualFats, setManualFats] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);

  // Food substitution modal state for recipe ingredients
  const [isSubstitutionOpen, setIsSubstitutionOpen] = useState(false);
  const [substitutionIngredientIdx, setSubstitutionIngredientIdx] = useState<number | null>(null);
  const [isQuickCreateOpen, setIsQuickCreateOpen] = useState(false);

  // Initialize form when opening
  useEffect(() => {
    if (isRecipeModalOpen) {
      if ((isEditing || isCloning) && sourceRecipe) {
        setName(isCloning ? `${sourceRecipe.name} (Personalizada)` : sourceRecipe.name);
        setDescription(sourceRecipe.description || '');
        setSuggestedMoment(sourceRecipe.suggestedMoment);
        setServings(sourceRecipe.servings || 1);
        setPrepTimeMinutes(sourceRecipe.prepTimeMinutes || 15);
        setInstructions(sourceRecipe.instructions || '');
        setImageUrl(sourceRecipe.imageUrl || '');
        setIngredients(
          sourceRecipe.ingredients.map(ing => ({
            foodId: ing.foodId,
            foodName: ing.foodName,
            grams: ing.grams,
            isCustom: ing.isCustom || ing.foodId.startsWith('custom_'),
            preparationState: ing.preparationState,
            sourceFdcId: ing.sourceFdcId,
            nutrients: ing.nutrients,
          }))
        );
      } else {
        setName('');
        setDescription('');
        setSuggestedMoment(recipeModalData?.initialMoment || 'almuerzo');
        setServings(1);
        setPrepTimeMinutes(15);
        setInstructions('');
        setImageUrl('');
        setIngredients([]);
      }
      setIngredientMode('catalog');
      setSearchQuery('');
      setSelectedCategory('all');
      setSelectedFood(null);
      setGramsInput('100');
      setManualName('');
      setManualGrams('100');
      setManualCalories('');
      setManualProtein('');
      setManualCarbs('');
      setManualFats('');
      setIsSubmitting(false);
      setIsSubstitutionOpen(false);
      setSubstitutionIngredientIdx(null);
    }
  }, [isRecipeModalOpen, isEditing, isCloning, sourceRecipe, recipeModalData]);

  // Catalog search results
  const filteredCatalog = useMemo(() => {
    const categoryFilter =
      selectedCategory !== 'all' ? (selectedCategory as HybridFoodCategory) : undefined;
    return searchFoods(searchQuery, { hybridCategory: categoryFilter, limit: 40 });
  }, [searchQuery, selectedCategory, hybridFoods]);

  // Real-time Nutrients calculation
  const calculatedNutrients = useMemo(() => {
    return calculateRecipeNutrients(ingredients, servings);
  }, [ingredients, servings]);

  const roundedTotal = useMemo(() => {
    return roundNutrients(calculatedNutrients.total, 1);
  }, [calculatedNutrients.total]);

  const roundedPerServing = useMemo(() => {
    return roundNutrients(calculatedNutrients.perServing, 1);
  }, [calculatedNutrients.perServing]);

  const substitutionSourceItem = useMemo((): SubstitutionSourceItem | null => {
    if (substitutionIngredientIdx === null) return null;
    const ing = calculatedNutrients.ingredientsBreakdown[substitutionIngredientIdx];
    const draft = ingredients[substitutionIngredientIdx];
    if (!ing || !draft) return null;
    return {
      foodId: draft.isCustom ? undefined : ing.foodId,
      name: ing.foodName,
      grams: ing.grams > 0 ? ing.grams : 100,
      calories: ing.nutrients.calories || 0,
      protein: ing.nutrients.protein || 0,
      carbs: ing.nutrients.carbs || 0,
      fats: ing.nutrients.fats || 0,
      fiber: ing.nutrients.fiber || 0,
    };
  }, [substitutionIngredientIdx, calculatedNutrients.ingredientsBreakdown, ingredients]);

  const handleOpenSubstitution = (idx: number | null) => {
    setSubstitutionIngredientIdx(idx);
    setIsSubstitutionOpen(true);
  };

  const handleApplySubstituteToRecipe = (sub: RecipeSubstitutePayload) => {
    const newEntry: IngredientDraft = {
      foodId: sub.foodId,
      foodName: sub.foodName,
      grams: sub.grams,
      isCustom: sub.isCustom,
      preparationState: sub.preparationState,
      sourceFdcId: sub.sourceFdcId,
      nutrients: sub.nutrients,
    };

    if (substitutionIngredientIdx !== null && ingredients[substitutionIngredientIdx]) {
      const oldName =
        calculatedNutrients.ingredientsBreakdown[substitutionIngredientIdx]?.foodName ||
        ingredients[substitutionIngredientIdx].foodName;
      setIngredients(prev =>
        prev.map((item, idx) => (idx === substitutionIngredientIdx ? newEntry : item))
      );
      showToast(`${oldName} sustituido por ${sub.grams} g de ${sub.foodName}`, 'info');
    } else {
      setIngredients(prev => {
        const existingIdx = prev.findIndex(i => i.foodId === sub.foodId && !i.isCustom);
        if (existingIdx >= 0) {
          return prev.map((item, idx) =>
            idx === existingIdx
              ? { ...item, grams: Math.round((item.grams + sub.grams) * 10) / 10 }
              : item
          );
        }
        return [...prev, newEntry];
      });
      showToast(`${sub.grams} g de ${sub.foodName} añadidos a la receta`, 'info');
    }
    setSubstitutionIngredientIdx(null);
  };

  if (!isRecipeModalOpen) return null;

  const handleAddCatalogIngredient = () => {
    if (!selectedFood) {
      showToast('Selecciona un alimento del catálogo primero', 'warning');
      return;
    }
    const gramsNum = parseLocaleDecimal(gramsInput);
    if (!Number.isFinite(gramsNum) || gramsNum <= 0 || gramsNum > 5000) {
      showToast('Ingresa una cantidad en gramos válida entre 1 y 5000 g', 'warning');
      return;
    }

    const existingIndex = ingredients.findIndex(i => i.foodId === selectedFood.id && !i.isCustom);
    if (existingIndex >= 0) {
      const updated = [...ingredients];
      updated[existingIndex] = {
        ...updated[existingIndex],
        grams: Math.round((updated[existingIndex].grams + gramsNum) * 10) / 10,
      };
      setIngredients(updated);
      showToast(`Cantidad sumada a ${selectedFood.name}`, 'info');
    } else {
      setIngredients(prev => [
        ...prev,
        {
          foodId: selectedFood.id,
          foodName: selectedFood.name,
          grams: Math.round(gramsNum * 10) / 10,
          isCustom: false,
          preparationState: selectedFood.state,
          sourceFdcId: selectedFood.source.fdcId,
        },
      ]);
      showToast(`${selectedFood.name} añadido a la receta`, 'info');
    }

    setSelectedFood(null);
    setSearchQuery('');
    setGramsInput('100');
  };

  const handleAddManualIngredient = () => {
    const cleanName = manualName.trim();
    if (cleanName.length < 2) {
      showToast('Ingresa el nombre del ingrediente manual (mínimo 2 caracteres)', 'warning');
      return;
    }
    const gramsNum = parseLocaleDecimal(manualGrams);
    const kcalNum = parseLocaleDecimal(manualCalories);
    const protNum = manualProtein.trim() ? parseLocaleDecimal(manualProtein) : 0;
    const carbsNum = manualCarbs.trim() ? parseLocaleDecimal(manualCarbs) : 0;
    const fatsNum = manualFats.trim() ? parseLocaleDecimal(manualFats) : 0;

    if (!Number.isFinite(gramsNum) || gramsNum <= 0 || gramsNum > 5000) {
      showToast('Ingresa una cantidad en gramos válida (> 0)', 'warning');
      return;
    }
    if (!Number.isFinite(kcalNum) || kcalNum < 0 || kcalNum > 10000) {
      showToast('Ingresa las calorías totales para esa cantidad (>= 0)', 'warning');
      return;
    }
    if (
      !Number.isFinite(protNum) ||
      protNum < 0 ||
      !Number.isFinite(carbsNum) ||
      carbsNum < 0 ||
      !Number.isFinite(fatsNum) ||
      fatsNum < 0
    ) {
      showToast('Revisa los gramos de proteína, carbohidratos y grasas', 'warning');
      return;
    }

    const customId = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const customNutrients: NutritionalBreakdown = {
      calories: Math.round(kcalNum * 10) / 10,
      protein: Math.round(protNum * 10) / 10,
      carbs: Math.round(carbsNum * 10) / 10,
      fats: Math.round(fatsNum * 10) / 10,
      fiber: 0,
    };

    setIngredients(prev => [
      ...prev,
      {
        foodId: customId,
        foodName: cleanName,
        grams: Math.round(gramsNum * 10) / 10,
        isCustom: true,
        preparationState: 'cocido',
        sourceFdcId: 0,
        nutrients: customNutrients,
      },
    ]);

    showToast(`Ingrediente "${cleanName}" añadido`, 'info');
    setManualName('');
    setManualGrams('100');
    setManualCalories('');
    setManualProtein('');
    setManualCarbs('');
    setManualFats('');
  };

  const handleRemoveIngredient = (foodId: string) => {
    setIngredients(prev => prev.filter(i => i.foodId !== foodId));
  };

  const handleUpdateIngredientGrams = (foodId: string, nextGramsRaw: string) => {
    const grams = parseLocaleDecimal(nextGramsRaw);
    if (!Number.isFinite(grams) || grams <= 0) {
      return;
    }
    setIngredients(prev =>
      prev.map(i => {
        if (i.foodId !== foodId) return i;
        if (i.nutrients && i.grams > 0) {
          const factor = grams / i.grams;
          return {
            ...i,
            grams: Math.round(grams * 10) / 10,
            nutrients: {
              calories: Math.round((i.nutrients.calories ?? 0) * factor * 10) / 10,
              protein: Math.round((i.nutrients.protein ?? 0) * factor * 10) / 10,
              carbs: Math.round((i.nutrients.carbs ?? 0) * factor * 10) / 10,
              fats: Math.round((i.nutrients.fats ?? 0) * factor * 10) / 10,
              fiber: Math.round((i.nutrients.fiber ?? 0) * factor * 10) / 10,
            },
          };
        }
        return { ...i, grams: Math.round(grams * 10) / 10 };
      })
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || name.trim().length < 2) {
      showToast('El nombre de la receta debe tener al menos 2 caracteres', 'warning');
      return;
    }
    if (ingredients.length === 0) {
      showToast('Añade al menos un ingrediente a la receta', 'warning');
      return;
    }

    setIsSubmitting(true);
    try {
      const detailedIngredients = calculatedNutrients.ingredientsBreakdown.map((ib, idx) => {
        const draft = ingredients[idx];
        const food = !draft?.isCustom
          ? hybridFoods.find(f => f.id === ib.foodId) ?? getFoodById(ib.foodId)
          : undefined;
        return {
          foodId: ib.foodId,
          foodName: ib.foodName,
          grams: ib.grams,
          preparationState: draft?.preparationState || food?.state || ('cocido' as FoodPreparationState),
          nutrients: roundNutrients(ib.nutrients, 1),
          sourceFdcId: draft?.isCustom ? 0 : ib.sourceFdcId,
          isCustom: Boolean(draft?.isCustom),
        };
      });

      const payload = {
        name: name.trim(),
        description: description.trim(),
        suggestedMoment,
        servings: Math.max(1, servings),
        prepTimeMinutes: Math.max(1, prepTimeMinutes),
        instructions: instructions.trim(),
        imageUrl: imageUrl.trim() || undefined,
        ingredients: detailedIngredients,
        totalNutrients: roundedTotal,
        isCustom: true,
        isBaseTemplate: false,
      };

      if (isEditing && sourceRecipe) {
        await updateRecipe(sourceRecipe.id, payload);
      } else {
        await addRecipe(payload);
      }

      closeRecipeModal();
    } catch (err: any) {
      showToast(err?.message || 'Error al guardar la receta en Neon DB', 'warning');
    } finally {
      setIsSubmitting(false);
    }
  };

  const modalTitle = isEditing
    ? 'Editar Receta'
    : isCloning
      ? 'Clonar y Personalizar Receta'
      : 'Crear Nueva Receta';

  const submitLabel = isEditing
    ? 'Actualizar Receta'
    : isCloning
      ? 'Guardar Copia Propia'
      : 'Guardar Receta';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="recipe-modal-title"
      className="fixed inset-0 z-50 overflow-y-auto bg-scrim/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 md:p-6 animate-in fade-in duration-200"
    >
      <div className="bg-surface-container-lowest text-on-surface rounded-2xl shadow-xl border border-surface-container max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
        {/* Header */}
        <header className="p-space-lg border-b border-surface-container flex items-center justify-between shrink-0 bg-surface-container-low">
          <div className="flex items-center gap-space-sm">
            <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center font-bold shrink-0">
              <span className="material-symbols-outlined text-2xl">menu_book</span>
            </div>
            <div>
              <h2
                id="recipe-modal-title"
                className="font-headline-sm text-headline-sm font-semibold text-on-surface"
              >
                {modalTitle}
              </h2>
              <p className="font-label-sm text-label-sm text-on-surface-variant">
                Catálogo global y personal o ingredientes manuales · Persistencia en Neon DB
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeRecipeModal}
            className="p-2 text-on-surface-variant hover:text-on-surface hover:bg-surface-container rounded-xl transition-colors cursor-pointer"
            aria-label="Cerrar modal de receta"
          >
            <span className="material-symbols-outlined text-xl">close</span>
          </button>
        </header>

        {/* Form Body (Scrollable) */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 sm:p-space-lg flex flex-col gap-space-lg">
          {/* Section 1: Basic Info */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-space-md">
            <div className="flex flex-col gap-1.5 md:col-span-2">
              <label htmlFor="recipe-name-input" className="font-label-sm text-label-sm font-semibold text-on-surface">
                Nombre de la Receta *
              </label>
              <input
                id="recipe-name-input"
                type="text"
                required
                maxLength={150}
                placeholder="Ej. Pechuga a la plancha con arroz y aguacate"
                value={name}
                onChange={e => setName(e.target.value)}
                className="px-space-md py-2.5 rounded-xl bg-surface-container-low border border-surface-container text-on-surface focus:outline-none focus:ring-2 focus:ring-primary font-body-md"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="recipe-moment-select" className="font-label-sm text-label-sm font-semibold text-on-surface">
                Momento de Consumo Sugerido *
              </label>
              <select
                id="recipe-moment-select"
                value={suggestedMoment}
                onChange={e => setSuggestedMoment(e.target.value as MealMoment)}
                className="px-space-md py-2.5 rounded-xl bg-surface-container-low border border-surface-container text-on-surface focus:outline-none focus:ring-2 focus:ring-primary font-body-md"
              >
                {MOMENT_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-space-sm">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="recipe-servings-input" className="font-label-sm text-label-sm font-semibold text-on-surface">
                  Porciones *
                </label>
                <input
                  id="recipe-servings-input"
                  type="number"
                  min={1}
                  max={50}
                  value={servings}
                  onChange={e => setServings(Math.max(1, Math.min(50, parseInt(e.target.value, 10) || 1)))}
                  className="px-space-md py-2.5 rounded-xl bg-surface-container-low border border-surface-container text-on-surface focus:outline-none focus:ring-2 focus:ring-primary font-body-md tabular-nums"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="recipe-preptime-input" className="font-label-sm text-label-sm font-semibold text-on-surface">
                  Tiempo (mins)
                </label>
                <input
                  id="recipe-preptime-input"
                  type="number"
                  min={1}
                  max={600}
                  value={prepTimeMinutes}
                  onChange={e => setPrepTimeMinutes(Math.max(1, Math.min(600, parseInt(e.target.value, 10) || 15)))}
                  className="px-space-md py-2.5 rounded-xl bg-surface-container-low border border-surface-container text-on-surface focus:outline-none focus:ring-2 focus:ring-primary font-body-md tabular-nums"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5 md:col-span-2">
              <label htmlFor="recipe-desc-input" className="font-label-sm text-label-sm font-semibold text-on-surface">
                Descripción Breve
              </label>
              <input
                id="recipe-desc-input"
                type="text"
                maxLength={600}
                placeholder="Ej. Plato fuerte hiperproteico ideal para el almuerzo post-entreno."
                value={description}
                onChange={e => setDescription(e.target.value)}
                className="px-space-md py-2 rounded-xl bg-surface-container-low border border-surface-container text-on-surface focus:outline-none focus:ring-2 focus:ring-primary font-body-md text-sm"
              />
            </div>
          </div>

          {/* Section 2: Ingredient Selector (USDA Catalog OR Manual Entry) */}
          <div className="bg-surface-container-low p-space-md sm:p-space-lg rounded-2xl border border-surface-container flex flex-col gap-space-md">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-space-xs">
                <span className="material-symbols-outlined text-primary text-xl">
                  {ingredientMode === 'catalog' ? 'search' : 'edit_note'}
                </span>
                <span className="font-headline-sm text-base font-semibold text-on-surface">
                  Añadir Ingredientes
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenSubstitution(null)}
                  className="px-3 py-1.5 rounded-xl bg-surface-container-lowest hover:bg-surface-container border border-surface-container text-on-surface text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-sm text-primary">swap_horiz</span>
                  <span>Sustituir / Equivalencias</span>
                </button>

                <div className="inline-flex bg-surface-container-lowest p-1 rounded-xl border border-surface-container self-start sm:self-auto">
                  <button
                    type="button"
                    onClick={() => setIngredientMode('catalog')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      ingredientMode === 'catalog'
                        ? 'bg-primary text-on-primary'
                        : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    Catálogo ({hybridFoods.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setIngredientMode('manual')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      ingredientMode === 'manual'
                        ? 'bg-primary text-on-primary'
                        : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    Manual / Personalizado
                  </button>
                </div>
              </div>
            </div>

            {ingredientMode === 'catalog' ? (
              <>
                {/* Search Input, Category Filter & Quick Create */}
                <div className="flex flex-col sm:flex-row gap-space-sm">
                  <div className="relative flex-1">
                    <input
                      type="text"
                      placeholder="Buscar alimento (ej. pollo, arroz, huevo, aguacate)..."
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 bg-surface-container-lowest border border-surface-container rounded-xl text-on-surface text-sm focus:outline-hidden focus:ring-2 focus:ring-primary"
                    />
                    <span className="material-symbols-outlined text-base text-on-surface-variant absolute left-2.5 top-2.5">
                      search
                    </span>
                  </div>
                  <select
                    value={selectedCategory}
                    onChange={e => setSelectedCategory(e.target.value)}
                    className="px-space-md py-2 bg-surface-container-lowest border border-surface-container rounded-xl text-on-surface text-sm focus:outline-hidden focus:ring-2 focus:ring-primary"
                  >
                    <option value="all">Todas las categorías</option>
                    {HYBRID_FOOD_CATEGORIES.map(cat => (
                      <option key={cat} value={cat}>
                        {cat}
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

                {/* Search Results List */}
                <div className="max-h-48 overflow-y-auto flex flex-col gap-1.5 p-1 border border-surface-container/60 rounded-xl bg-surface-container-lowest">
                  {filteredCatalog.length === 0 ? (
                    <div className="p-4 text-center text-on-surface-variant text-sm flex flex-col items-center gap-2">
                      <span>
                        No se encontraron alimentos en el catálogo. Puedes crear uno en Mis Alimentos o usar &quot;Manual / Personalizado&quot;.
                      </span>
                      <button
                        type="button"
                        onClick={() => setIsQuickCreateOpen(true)}
                        className="min-h-[40px] px-3 py-1.5 rounded-lg bg-primary/10 text-primary text-xs font-semibold hover:bg-primary/20 transition-colors cursor-pointer"
                      >
                        + Crear ingrediente con IA o manual
                      </button>
                    </div>
                  ) : (
                    filteredCatalog.map(food => {
                      const isSelected = selectedFood?.id === food.id;
                      const originLabel =
                        food.origin === 'personal'
                          ? 'Personal'
                          : food.sourceLabel || 'Base Verificada';
                      return (
                        <button
                          key={food.id}
                          type="button"
                          onClick={() => setSelectedFood(food)}
                          className={`p-2.5 rounded-lg text-left flex items-center justify-between text-xs sm:text-sm transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-primary text-on-primary font-semibold shadow-xs'
                              : 'hover:bg-surface-container text-on-surface'
                          }`}
                        >
                          <div className="flex flex-col min-w-0">
                            <span className="font-medium truncate">{food.name}</span>
                            <span
                              className={`text-[11px] ${
                                isSelected ? 'text-on-primary/80' : 'text-on-surface-variant'
                              }`}
                            >
                              {originLabel} · {getHybridCategoryForFood(food)}
                            </span>
                          </div>
                          <div className="text-right shrink-0 ml-2 tabular-nums">
                            <span className="font-code-data font-bold block">
                              {food.caloriesPer100g} kcal
                            </span>
                            <span
                              className={`text-[10px] ${
                                isSelected ? 'text-on-primary/80' : 'text-on-surface-variant'
                              }`}
                            >
                              P:{food.proteinPer100g}g · C:{food.carbsPer100g}g · G:{food.fatsPer100g}g
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                {/* Selected Food Action Bar */}
                {selectedFood && (
                  <div className="p-space-md bg-surface-container rounded-xl border border-primary/30 flex flex-col sm:flex-row items-center justify-between gap-space-sm animate-in fade-in">
                    <div className="flex-1">
                      <span className="font-label-md text-label-md font-bold text-on-surface block">
                        {selectedFood.name}
                      </span>
                      <span className="font-label-sm text-xs text-on-surface-variant block mt-0.5 tabular-nums">
                        100g = {selectedFood.caloriesPer100g} kcal (P: {selectedFood.proteinPer100g}g · C: {selectedFood.carbsPer100g}g · G: {selectedFood.fatsPer100g}g)
                      </span>
                    </div>

                    <div className="flex items-center gap-space-sm w-full sm:w-auto">
                      <div className="flex items-center gap-1 bg-surface-container-lowest px-2 py-1 rounded-lg border border-surface-container">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={gramsInput}
                          onChange={e => setGramsInput(normalizeDecimalDraft(e.target.value))}
                          className="w-16 font-code-data text-right font-bold text-on-surface bg-transparent focus:outline-none tabular-nums"
                        />
                        <span className="text-xs text-on-surface-variant font-medium">g</span>
                      </div>

                      <button
                        type="button"
                        onClick={handleAddCatalogIngredient}
                        className="flex-1 sm:flex-initial px-space-md py-2 bg-primary hover:bg-primary-container text-on-primary font-label-md text-label-md font-semibold rounded-lg shadow-xs transition-colors flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <span className="material-symbols-outlined text-base">add</span>
                        <span>Añadir</span>
                      </button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              /* Manual / Custom Ingredient Form */
              <div className="grid grid-cols-1 sm:grid-cols-6 gap-2.5 p-space-md bg-surface-container-lowest rounded-xl border border-surface-container">
                <div className="sm:col-span-4 flex flex-col gap-1">
                  <label className="text-xs font-semibold text-on-surface-variant">
                    Nombre del ingrediente *
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    placeholder="Ej. Queso campesino fresco"
                    value={manualName}
                    onChange={e => setManualName(e.target.value)}
                    className="px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
                <div className="sm:col-span-2 flex flex-col gap-1">
                  <label className="text-xs font-semibold text-on-surface-variant">
                    Cantidad (g) *
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="100"
                    value={manualGrams}
                    onChange={e => setManualGrams(normalizeDecimalDraft(e.target.value))}
                    className="px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary tabular-nums"
                  />
                </div>
                <div className="sm:col-span-2 flex flex-col gap-1">
                  <label className="text-xs font-semibold text-on-surface-variant">
                    Calorías (kcal) *
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="260"
                    value={manualCalories}
                    onChange={e => setManualCalories(normalizeDecimalDraft(e.target.value))}
                    className="px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary tabular-nums"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-semibold text-on-surface-variant">Prot (g)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="18"
                    value={manualProtein}
                    onChange={e => setManualProtein(normalizeDecimalDraft(e.target.value))}
                    className="px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary tabular-nums"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-semibold text-on-surface-variant">Carbs (g)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="3"
                    value={manualCarbs}
                    onChange={e => setManualCarbs(normalizeDecimalDraft(e.target.value))}
                    className="px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary tabular-nums"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-semibold text-on-surface-variant">Grasa (g)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="19"
                    value={manualFats}
                    onChange={e => setManualFats(normalizeDecimalDraft(e.target.value))}
                    className="px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary tabular-nums"
                  />
                </div>
                <div className="flex items-end sm:col-span-6 justify-end pt-1">
                  <button
                    type="button"
                    onClick={handleAddManualIngredient}
                    className="px-4 py-2 bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-base">add</span>
                    <span>Añadir ingrediente manual</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Section 3: Ingredients List Table */}
          <div className="flex flex-col gap-space-xs">
            <div className="flex items-center justify-between">
              <span className="font-label-sm text-label-sm font-semibold uppercase tracking-wider text-on-surface-variant">
                Ingredientes en la Receta ({ingredients.length})
              </span>
              <span className="font-label-sm text-xs text-on-surface-variant tabular-nums">
                Masa total: {Math.round(ingredients.reduce((acc, i) => acc + i.grams, 0) * 10) / 10} g
              </span>
            </div>

            {ingredients.length === 0 ? (
              <div className="p-space-lg text-center bg-surface-container-low rounded-xl border border-dashed border-surface-container text-on-surface-variant text-sm">
                No has añadido ningún ingrediente todavía. Usa el catálogo de alimentos o ingresa uno manualmente arriba.
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {calculatedNutrients.ingredientsBreakdown.map((ing, idx) => {
                  const isCustom = Boolean(ingredients[idx]?.isCustom);
                  const catalogFood = !isCustom
                    ? hybridFoods.find(f => f.id === ing.foodId) ?? getFoodById(ing.foodId)
                    : undefined;
                  const originText = isCustom
                    ? 'Manual'
                    : catalogFood?.origin === 'personal'
                      ? 'Personal'
                      : ing.sourceFdcId > 0
                        ? `USDA #${ing.sourceFdcId}`
                        : catalogFood?.sourceLabel || 'Catálogo';
                  return (
                    <div
                      key={`${ing.foodId}-${idx}`}
                      className="p-space-md bg-surface-container-low rounded-xl border border-surface-container/60 flex items-center justify-between gap-space-sm"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-label-md text-label-md font-semibold text-on-surface truncate">
                            {ing.foodName}
                          </span>
                          <span className="text-[11px] font-medium text-on-surface-variant shrink-0">
                            · {originText}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 text-xs text-on-surface-variant font-code-data mt-0.5 tabular-nums">
                          <span className="font-semibold text-primary">
                            {formatNutrientValue(ing.nutrients.calories, 0, 'kcal')}
                          </span>
                          <span>P: {formatNutrientValue(ing.nutrients.protein, 1)}</span>
                          <span>C: {formatNutrientValue(ing.nutrients.carbs, 1)}</span>
                          <span>G: {formatNutrientValue(ing.nutrients.fats, 1)}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-space-sm">
                        <div className="flex items-center gap-1 bg-surface-container-lowest px-2 py-1 rounded-lg border border-surface-container">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={ing.grams}
                            onChange={e => handleUpdateIngredientGrams(ing.foodId, e.target.value)}
                            className="w-14 font-code-data text-right font-bold text-on-surface bg-transparent focus:outline-none text-xs tabular-nums"
                          />
                          <span className="text-[11px] text-on-surface-variant">g</span>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleOpenSubstitution(idx)}
                          className="px-2 py-1 text-on-surface-variant hover:text-primary hover:bg-surface-container rounded-lg transition-colors cursor-pointer flex items-center gap-1 text-xs font-medium shrink-0"
                          title="Sustituir por alimento equivalente"
                        >
                          <span className="material-symbols-outlined text-base">swap_horiz</span>
                          <span className="hidden sm:inline">Sustituir</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleRemoveIngredient(ing.foodId)}
                          className="p-1.5 text-on-surface-variant hover:text-error hover:bg-error-container/20 rounded-lg transition-colors cursor-pointer"
                          title="Eliminar ingrediente"
                        >
                          <span className="material-symbols-outlined text-base">delete</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section 4: Real-time Consolidated Nutrition Card */}
          <div className="bg-surface-container-low p-space-md sm:p-space-lg rounded-2xl border border-surface-container flex flex-col gap-space-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-label-sm text-label-sm font-semibold uppercase tracking-wider text-on-surface-variant">
                Cálculo Nutricional Automático
              </span>
              <span className="font-label-sm text-xs text-primary font-semibold tabular-nums">
                {servings > 1
                  ? `Total (${servings} porciones) · 1 porción = ${roundedPerServing.calories} kcal`
                  : '1 porción = 100% de la receta'}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-space-sm text-center tabular-nums">
              <div className="bg-surface-container-lowest p-2.5 rounded-xl border border-surface-container">
                <span className="font-label-sm text-[11px] text-on-surface-variant block uppercase font-medium">
                  Calorías
                </span>
                <span className="font-metric-md text-metric-md font-bold text-primary block mt-0.5">
                  {roundedPerServing.calories}
                </span>
                <span className="text-[10px] text-on-surface-variant">
                  {servings > 1 ? `kcal / porc (${roundedTotal.calories} total)` : 'kcal / porción'}
                </span>
              </div>

              <div className="bg-surface-container-lowest p-2.5 rounded-xl border border-surface-container">
                <span className="font-label-sm text-[11px] text-on-surface-variant block uppercase font-medium">
                  Proteína
                </span>
                <span className="font-metric-md text-metric-md font-bold text-on-surface block mt-0.5">
                  {roundedPerServing.protein}g
                </span>
                <span className="text-[10px] text-on-surface-variant">
                  {servings > 1 ? `/ porc (${roundedTotal.protein}g total)` : 'por porción'}
                </span>
              </div>

              <div className="bg-surface-container-lowest p-2.5 rounded-xl border border-surface-container">
                <span className="font-label-sm text-[11px] text-on-surface-variant block uppercase font-medium">
                  Carbohidratos
                </span>
                <span className="font-metric-md text-metric-md font-bold text-on-surface block mt-0.5">
                  {roundedPerServing.carbs}g
                </span>
                <span className="text-[10px] text-on-surface-variant">
                  {servings > 1 ? `/ porc (${roundedTotal.carbs}g total)` : 'por porción'}
                </span>
              </div>

              <div className="bg-surface-container-lowest p-2.5 rounded-xl border border-surface-container">
                <span className="font-label-sm text-[11px] text-on-surface-variant block uppercase font-medium">
                  Grasas
                </span>
                <span className="font-metric-md text-metric-md font-bold text-on-surface block mt-0.5">
                  {roundedPerServing.fats}g
                </span>
                <span className="text-[10px] text-on-surface-variant">
                  {servings > 1 ? `/ porc (${roundedTotal.fats}g total)` : 'por porción'}
                </span>
              </div>

              <div className="bg-surface-container-lowest p-2.5 rounded-xl border border-surface-container col-span-2 sm:col-span-1">
                <span className="font-label-sm text-[11px] text-on-surface-variant block uppercase font-medium">
                  Fibra
                </span>
                <span className="font-metric-md text-metric-md font-bold text-on-surface block mt-0.5">
                  {roundedPerServing.fiber}g
                </span>
                <span className="text-[10px] text-on-surface-variant">
                  {servings > 1 ? `/ porc (${roundedTotal.fiber}g total)` : 'por porción'}
                </span>
              </div>
            </div>
          </div>

          {/* Section 5: Preparation Instructions */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="recipe-instructions-input" className="font-label-sm text-label-sm font-semibold text-on-surface">
              Instrucciones de Preparación (Opcional)
            </label>
            <textarea
              id="recipe-instructions-input"
              rows={3}
              placeholder="1. Picar los ingredientes...&#10;2. Cocinar a fuego medio durante 10 minutos...&#10;3. Servir caliente."
              value={instructions}
              onChange={e => setInstructions(e.target.value)}
              className="px-space-md py-2.5 rounded-xl bg-surface-container-low border border-surface-container text-on-surface focus:outline-none focus:ring-2 focus:ring-primary font-body-md text-sm"
            />
          </div>
        </form>

        {/* Footer Actions */}
        <footer className="p-space-lg border-t border-surface-container flex items-center justify-end gap-space-sm shrink-0 bg-surface-container-low">
          <button
            type="button"
            onClick={closeRecipeModal}
            disabled={isSubmitting}
            className="px-space-lg py-2.5 rounded-xl text-on-surface hover:bg-surface-container font-label-md text-label-md font-medium transition-colors cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting || ingredients.length === 0 || !name.trim()}
            className={`px-space-xl py-2.5 bg-primary hover:bg-primary-container text-on-primary font-label-md text-label-md font-semibold rounded-xl shadow-sm transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
              isSubmitting || ingredients.length === 0 || !name.trim()
                ? 'opacity-50 cursor-not-allowed'
                : ''
            }`}
          >
            {isSubmitting ? (
              <>
                <span className="inline-block w-4 h-4 border-2 border-on-primary border-t-transparent rounded-full animate-spin" />
                <span>Guardando...</span>
              </>
            ) : (
              <>
                <span className="material-symbols-outlined text-base">save</span>
                <span>{submitLabel}</span>
              </>
            )}
          </button>
        </footer>
      </div>

      <FoodSubstitutionModal
        isOpen={isSubstitutionOpen}
        onClose={() => {
          setIsSubstitutionOpen(false);
          setSubstitutionIngredientIdx(null);
        }}
        initialSource={substitutionSourceItem}
        mode="recipe-ingredient"
        onApplyToRecipe={handleApplySubstituteToRecipe}
      />

      <QuickCreateFoodModal
        isOpen={isQuickCreateOpen}
        onClose={() => setIsQuickCreateOpen(false)}
        initialName={searchQuery}
        onCreated={food => {
          setSelectedFood(food);
          setGramsInput('100');
        }}
      />
    </div>
  );
};
