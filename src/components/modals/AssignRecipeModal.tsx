import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { MealMoment } from '../../types';
import {
  FoodItem,
  HYBRID_FOOD_CATEGORIES,
  HybridFoodCategory,
  Recipe,
} from '../../types/nutrition';
import { formatSpanishDate } from '../../services/dateUtils';
import { getHybridCategoryForFood } from '../../services/nutritionMath';
import { normalizeSlotItems } from '../../services/mealPlanSlots';

const MOMENT_LABELS: Record<MealMoment, string> = {
  desayuno: 'Desayuno',
  almuerzo: 'Almuerzo',
  merienda: 'Merienda',
  cena: 'Cena',
  snack: 'Snacks',
};

const QUICK_PORTIONS = [0.5, 1, 1.5, 2];
const QUICK_GRAMS = [50, 100, 150, 200];

export const AssignRecipeModal: React.FC = () => {
  const {
    isAssignModalOpen,
    assignModalSlot,
    closeAssignModal,
    recipes,
    hybridFoods,
    currentMealPlan,
    addRecipeToMealSlot,
    addFoodToMealSlot,
    removeSlotFromPlan,
    openRecipeModal,
    showToast,
  } = useApp();

  const [activeTab, setActiveTab] = useState<'recipes' | 'food'>('recipes');
  const [searchQuery, setSearchQuery] = useState('');
  const [momentFilter, setMomentFilter] = useState<string>('all');
  const [servings, setServings] = useState<number>(1);

  // Direct food picker state
  const [foodSearch, setFoodSearch] = useState('');
  const [foodCategoryFilter, setFoodCategoryFilter] = useState<'all' | HybridFoodCategory>('all');
  const [selectedFoodId, setSelectedFoodId] = useState<string | null>(null);
  const [foodGrams, setFoodGrams] = useState<string>('100');

  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isAssignModalOpen && assignModalSlot) {
      setActiveTab('recipes');
      setMomentFilter('all');
      setSearchQuery('');
      setServings(1);
      setFoodSearch('');
      setFoodCategoryFilter('all');
      setSelectedFoodId(null);
      setFoodGrams('100');
      setIsSubmitting(false);
    }
  }, [isAssignModalOpen, assignModalSlot]);

  const existingSlotItems = useMemo(() => {
    if (!assignModalSlot) return [];
    const slot = currentMealPlan?.days?.[assignModalSlot.date]?.meals?.[assignModalSlot.moment];
    return normalizeSlotItems(slot, recipes);
  }, [assignModalSlot, currentMealPlan, recipes]);

  const filteredRecipes = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return recipes.filter(r => {
      const matchMoment = momentFilter === 'all' || r.suggestedMoment === momentFilter;
      const matchQuery =
        !q ||
        r.name.toLowerCase().includes(q) ||
        (r.description && r.description.toLowerCase().includes(q)) ||
        r.ingredients.some(i => i.foodName.toLowerCase().includes(q));

      return matchMoment && matchQuery;
    });
  }, [recipes, momentFilter, searchQuery]);

  const filteredFoods = useMemo(() => {
    const q = foodSearch.toLowerCase().trim();
    return hybridFoods.filter(f => {
      const cat = getHybridCategoryForFood(f);
      const matchCat = foodCategoryFilter === 'all' || cat === foodCategoryFilter;
      const matchQuery =
        !q ||
        f.name.toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q) ||
        (f.sourceLabel && f.sourceLabel.toLowerCase().includes(q));
      return matchCat && matchQuery;
    });
  }, [hybridFoods, foodCategoryFilter, foodSearch]);

  const selectedFood = useMemo<FoodItem | undefined>(() => {
    if (!selectedFoodId) return filteredFoods[0];
    return hybridFoods.find(f => f.id === selectedFoodId) || filteredFoods[0];
  }, [selectedFoodId, hybridFoods, filteredFoods]);

  const parsedGrams = useMemo(() => {
    const num = Number(foodGrams);
    return Number.isFinite(num) && num > 0 ? num : 0;
  }, [foodGrams]);

  const previewFoodMacros = useMemo(() => {
    if (!selectedFood || parsedGrams <= 0) {
      return { calories: 0, protein: 0, carbs: 0, fats: 0 };
    }
    const factor = parsedGrams / (selectedFood.referenceGrams > 0 ? selectedFood.referenceGrams : 100);
    return {
      calories: Math.round((selectedFood.caloriesPer100g || 0) * factor),
      protein: Math.round((selectedFood.proteinPer100g || 0) * factor * 10) / 10,
      carbs: Math.round((selectedFood.carbsPer100g || 0) * factor * 10) / 10,
      fats: Math.round((selectedFood.fatsPer100g || 0) * factor * 10) / 10,
    };
  }, [selectedFood, parsedGrams]);

  if (!isAssignModalOpen || !assignModalSlot) return null;

  const handleSelectRecipe = async (recipe: Recipe) => {
    setIsSubmitting(true);
    try {
      await addRecipeToMealSlot(
        assignModalSlot.date,
        assignModalSlot.moment,
        recipe.id,
        servings
      );
      closeAssignModal();
    } catch (err: any) {
      showToast(err?.message || 'Error al añadir la receta', 'warning');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAddDirectFood = async () => {
    if (!selectedFood) {
      showToast('Selecciona un alimento del catálogo', 'warning');
      return;
    }
    if (parsedGrams <= 0 || parsedGrams > 20000) {
      showToast('Ingresa una cantidad válida en gramos (entre 1 y 20.000 g)', 'warning');
      return;
    }

    setIsSubmitting(true);
    try {
      await addFoodToMealSlot(
        assignModalSlot.date,
        assignModalSlot.moment,
        selectedFood,
        parsedGrams
      );
      closeAssignModal();
    } catch (err: any) {
      showToast(err?.message || 'Error al añadir el alimento', 'warning');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRemoveCurrent = async () => {
    setIsSubmitting(true);
    try {
      await removeSlotFromPlan(assignModalSlot.date, assignModalSlot.moment);
      closeAssignModal();
    } catch (err: any) {
      showToast(err?.message || 'Error al vaciar el horario', 'warning');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreateNewRecipe = () => {
    closeAssignModal();
    openRecipeModal({ initialMoment: assignModalSlot.moment });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="assign-modal-title"
      className="fixed inset-0 z-50 overflow-y-auto bg-scrim/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 md:p-6 animate-in fade-in duration-200"
    >
      <div className="bg-surface-container-lowest text-on-surface rounded-2xl shadow-xl border border-surface-container max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
        {/* Header */}
        <header className="p-space-lg border-b border-surface-container flex items-center justify-between shrink-0 bg-surface-container-low">
          <div className="flex items-center gap-space-sm min-w-0">
            <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-2xl">event_available</span>
            </div>
            <div className="min-w-0">
              <h2
                id="assign-modal-title"
                className="font-headline-sm text-headline-sm font-semibold text-on-surface truncate"
              >
                Añadir a {MOMENT_LABELS[assignModalSlot.moment]}
              </h2>
              <p className="font-label-sm text-label-sm text-on-surface-variant truncate">
                {formatSpanishDate(assignModalSlot.date)}
                {existingSlotItems.length > 0
                  ? ` · ${existingSlotItems.length} ${existingSlotItems.length === 1 ? 'ítem asignado' : 'ítems asignados'} (se agregará a la lista)`
                  : ' · Sin comidas aún'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeAssignModal}
            className="min-h-10 min-w-10 p-2 text-on-surface-variant hover:text-on-surface hover:bg-surface-container rounded-xl transition-colors cursor-pointer flex items-center justify-center shrink-0"
            aria-label="Cerrar modal de asignación"
          >
            <span className="material-symbols-outlined text-xl">close</span>
          </button>
        </header>

        {/* 2-Tab Selector: Mis Recetas | Alimento directo */}
        <div className="px-4 sm:px-space-lg pt-3 pb-3 border-b border-surface-container bg-surface-container-lowest flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('recipes')}
            className={`flex-1 min-h-10 px-4 py-2 rounded-xl text-sm font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'recipes'
                ? 'bg-primary text-on-primary shadow-xs'
                : 'bg-surface-container-low text-on-surface-variant hover:text-on-surface hover:bg-surface-container'
            }`}
          >
            <span className="material-symbols-outlined text-base">menu_book</span>
            <span>Mis Recetas ({recipes.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('food')}
            className={`flex-1 min-h-10 px-4 py-2 rounded-xl text-sm font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'food'
                ? 'bg-primary text-on-primary shadow-xs'
                : 'bg-surface-container-low text-on-surface-variant hover:text-on-surface hover:bg-surface-container'
            }`}
          >
            <span className="material-symbols-outlined text-base">nutrition</span>
            <span>Alimento directo ({hybridFoods.length})</span>
          </button>
        </div>

        {/* TAB 1: MIS RECETAS */}
        {activeTab === 'recipes' && (
          <>
            <div className="p-4 sm:p-space-md border-b border-surface-container bg-surface-container-lowest flex flex-col sm:flex-row gap-space-sm items-center justify-between shrink-0">
              <div className="relative w-full sm:w-72">
                <input
                  type="text"
                  placeholder="Buscar receta o ingrediente..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  className="w-full min-h-10 pl-9 pr-3 py-2 bg-surface-container-low border border-surface-container rounded-xl text-on-surface text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <span className="material-symbols-outlined text-base text-on-surface-variant absolute left-2.5 top-3">
                  search
                </span>
              </div>

              <div className="flex items-center gap-1 overflow-x-auto w-full sm:w-auto pb-1 sm:pb-0">
                <button
                  type="button"
                  onClick={() => setMomentFilter('all')}
                  className={`min-h-9 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    momentFilter === 'all'
                      ? 'bg-primary text-on-primary shadow-xs'
                      : 'bg-surface-container hover:bg-surface-container-high text-on-surface-variant'
                  }`}
                >
                  Todas
                </button>
                {(['desayuno', 'almuerzo', 'merienda', 'cena', 'snack'] as MealMoment[]).map(m => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMomentFilter(m)}
                    className={`min-h-9 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                      momentFilter === m
                        ? 'bg-primary text-on-primary shadow-xs'
                        : 'bg-surface-container hover:bg-surface-container-high text-on-surface-variant'
                    }`}
                  >
                    {MOMENT_LABELS[m]}
                  </button>
                ))}
              </div>
            </div>

            {/* Quick Portions Selector (0.5, 1, 1.5, 2) */}
            <div className="px-4 sm:px-space-lg py-2.5 bg-surface-container-low border-b border-surface-container flex items-center justify-between gap-2 text-xs sm:text-sm shrink-0">
              <span className="text-on-surface-variant font-medium">
                Porciones a añadir:
              </span>
              <div className="flex items-center gap-1.5">
                {QUICK_PORTIONS.map(val => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setServings(val)}
                    className={`min-h-9 px-3 py-1 rounded-lg font-code-data font-bold text-xs transition-colors cursor-pointer tabular-nums whitespace-nowrap ${
                      servings === val
                        ? 'bg-primary text-on-primary'
                        : 'bg-surface-container-lowest border border-surface-container text-on-surface hover:bg-surface-container'
                    }`}
                  >
                    {val}x
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-space-lg flex flex-col gap-space-sm">
              {filteredRecipes.length === 0 ? (
                <div className="p-space-xl text-center flex flex-col items-center justify-center gap-space-md">
                  <div className="w-14 h-14 rounded-2xl bg-surface-container-high text-on-surface-variant flex items-center justify-center">
                    <span className="material-symbols-outlined text-3xl">menu_book</span>
                  </div>
                  <div>
                    <p className="font-headline-sm text-base font-semibold text-on-surface">
                      No hay recetas disponibles
                    </p>
                    <p className="font-body-md text-sm text-on-surface-variant max-w-sm mx-auto mt-1">
                      Crea una receta propia o cambia a la pestaña Alimento directo para añadir frutas, lácteos o proteínas al instante.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveTab('food')}
                      className="min-h-10 px-4 py-2 bg-surface-container hover:bg-surface-container-high text-on-surface font-label-md text-label-md font-semibold rounded-xl transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap"
                    >
                      <span className="material-symbols-outlined text-base text-primary">nutrition</span>
                      <span>Añadir alimento directo</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCreateNewRecipe}
                      className="min-h-10 px-4 py-2 bg-primary hover:bg-primary-container text-on-primary font-label-md text-label-md font-semibold rounded-xl shadow-xs transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap"
                    >
                      <span className="material-symbols-outlined text-base">add</span>
                      <span>Crear nueva receta</span>
                    </button>
                  </div>
                </div>
              ) : (
                filteredRecipes.map(recipe => {
                  const alreadyInSlot = existingSlotItems.some(
                    it => it.kind === 'recipe' && it.recipeId === recipe.id
                  );
                  const scale = servings / Math.max(1, recipe.servings || 1);
                  const scaledKcal = Math.round(recipe.totalNutrients.calories * scale);
                  const scaledP = Math.round(recipe.totalNutrients.protein * scale * 10) / 10;
                  const scaledC = Math.round(recipe.totalNutrients.carbs * scale * 10) / 10;
                  const scaledG = Math.round(recipe.totalNutrients.fats * scale * 10) / 10;

                  return (
                    <div
                      key={recipe.id}
                      className={`p-space-md rounded-xl border transition-all flex flex-col sm:flex-row items-start sm:items-center justify-between gap-space-md ${
                        alreadyInSlot
                          ? 'bg-primary/5 border-primary/40'
                          : 'bg-surface-container-low hover:bg-surface-container border-surface-container/60'
                      }`}
                    >
                      <div className="flex items-start gap-space-md flex-1 min-w-0">
                        {recipe.imageUrl ? (
                          <img
                            src={recipe.imageUrl}
                            alt={recipe.name}
                            className="w-14 h-14 rounded-xl object-cover shrink-0 bg-surface-container"
                          />
                        ) : (
                          <div className="w-14 h-14 rounded-xl bg-surface-container-high text-primary flex items-center justify-center shrink-0">
                            <span className="material-symbols-outlined text-2xl">restaurant</span>
                          </div>
                        )}

                        <div className="flex flex-col min-w-0 flex-1">
                          <div className="flex items-baseline gap-2 flex-wrap">
                            <h3 className="font-headline-sm text-sm sm:text-base font-semibold text-on-surface truncate">
                              {recipe.name}
                            </h3>
                            <span className="text-[11px] font-semibold text-primary font-code-data">
                              {MOMENT_LABELS[recipe.suggestedMoment]}
                              {alreadyInSlot ? ' · En este horario' : ''}
                            </span>
                          </div>

                          {recipe.description && (
                            <p className="font-body-md text-xs text-on-surface-variant truncate mt-0.5">
                              {recipe.description}
                            </p>
                          )}

                          <div className="flex items-center gap-3 text-xs text-on-surface-variant font-code-data mt-1.5 flex-wrap tabular-nums">
                            <span className="font-bold text-primary">{scaledKcal} kcal</span>
                            <span>P: {scaledP}g</span>
                            <span>C: {scaledC}g</span>
                            <span>G: {scaledG}g</span>
                            <span>· {recipe.prepTimeMinutes || 15} min</span>
                            <span>· {recipe.ingredients.length} ing.</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-space-xs w-full sm:w-auto justify-end shrink-0">
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => handleSelectRecipe(recipe)}
                          className="min-h-10 px-4 py-2 bg-primary hover:bg-primary-container text-on-primary font-label-md text-label-md font-semibold rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-base">add</span>
                          <span>Añadir ({servings}x)</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}

        {/* TAB 2: ALIMENTO DIRECTO */}
        {activeTab === 'food' && (
          <div className="flex-1 flex flex-col overflow-hidden">
            <div className="p-4 sm:p-space-md border-b border-surface-container bg-surface-container-lowest flex flex-col sm:flex-row gap-space-sm items-center justify-between shrink-0">
              <div className="relative w-full sm:flex-1">
                <input
                  type="text"
                  placeholder="Buscar alimento (ej. manzana, yogur, pechuga, arroz)..."
                  value={foodSearch}
                  onChange={e => setFoodSearch(e.target.value)}
                  className="w-full min-h-10 pl-9 pr-3 py-2 bg-surface-container-low border border-surface-container rounded-xl text-on-surface text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <span className="material-symbols-outlined text-base text-on-surface-variant absolute left-2.5 top-3">
                  search
                </span>
              </div>

              <select
                value={foodCategoryFilter}
                onChange={e => setFoodCategoryFilter(e.target.value as 'all' | HybridFoodCategory)}
                className="w-full sm:w-48 min-h-10 px-3 py-2 bg-surface-container-low border border-surface-container rounded-xl text-xs font-semibold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <option value="all">Todas las categorías</option>
                {HYBRID_FOOD_CATEGORIES.map(cat => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {/* Food List */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-space-md flex flex-col gap-2">
              {filteredFoods.length === 0 ? (
                <div className="p-8 text-center text-sm text-on-surface-variant">
                  No se encontraron alimentos con ese filtro. Puedes crear uno en Nutrición &gt; Catálogo de Alimentos.
                </div>
              ) : (
                filteredFoods.slice(0, 80).map(food => {
                  const isSelected = selectedFood?.id === food.id;
                  const hybridCat = getHybridCategoryForFood(food);
                  const originText = food.origin === 'personal' ? 'Personal' : food.sourceLabel || 'Base Verificada';
                  return (
                    <button
                      key={food.id}
                      type="button"
                      onClick={() => {
                        setSelectedFoodId(food.id);
                        if (food.commonPortions?.[0]?.grams) {
                          setFoodGrams(String(food.commonPortions[0].grams));
                        }
                      }}
                      className={`w-full text-left p-3 rounded-xl border transition-all flex items-center justify-between gap-3 cursor-pointer ${
                        isSelected
                          ? 'bg-primary/10 border-primary/50'
                          : 'bg-surface-container-low hover:bg-surface-container border-surface-container/60'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2 flex-wrap">
                          <span className="font-semibold text-sm text-on-surface truncate">
                            {food.name}
                          </span>
                          <span className="text-[11px] font-medium text-on-surface-variant">
                            {hybridCat} · {originText}
                          </span>
                        </div>
                        <div className="text-xs font-code-data text-on-surface-variant mt-0.5 tabular-nums">
                          100g: <strong className="text-on-surface">{Math.round(food.caloriesPer100g)} kcal</strong> · P{' '}
                          {food.proteinPer100g}g · C {food.carbsPer100g}g · G {food.fatsPer100g}g
                        </div>
                      </div>
                      <span
                        className={`material-symbols-outlined text-lg shrink-0 ${
                          isSelected ? 'text-primary' : 'text-on-surface-variant/50'
                        }`}
                      >
                        {isSelected ? 'radio_button_checked' : 'radio_button_unchecked'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            {/* Selected Food Grams & Macro Preview Panel */}
            {selectedFood && (
              <div className="p-4 sm:px-space-lg bg-surface-container-low border-t border-surface-container flex flex-col gap-3 shrink-0">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs uppercase font-bold tracking-wider text-primary">
                      Alimento seleccionado
                    </p>
                    <p className="text-sm font-semibold text-on-surface truncate">
                      {selectedFood.name}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <label className="text-xs font-medium text-on-surface-variant" htmlFor="direct-food-grams">
                      Gramos:
                    </label>
                    <input
                      id="direct-food-grams"
                      type="number"
                      min={1}
                      max={5000}
                      step={5}
                      value={foodGrams}
                      onChange={e => setFoodGrams(e.target.value)}
                      className="w-24 min-h-10 px-3 py-1.5 rounded-xl bg-surface-container-lowest border border-surface-container text-sm font-code-data font-bold text-on-surface tabular-nums focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                    <div className="flex items-center gap-1">
                      {QUICK_GRAMS.map(g => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => setFoodGrams(String(g))}
                          className={`min-h-9 px-2.5 py-1 rounded-lg text-xs font-code-data font-semibold cursor-pointer tabular-nums ${
                            parsedGrams === g
                              ? 'bg-primary text-on-primary'
                              : 'bg-surface-container-lowest border border-surface-container text-on-surface hover:bg-surface-container'
                          }`}
                        >
                          {g}g
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-3 text-xs font-code-data tabular-nums flex-wrap">
                    <span className="font-bold text-sm text-primary">
                      {previewFoodMacros.calories} kcal
                    </span>
                    <span className="text-on-surface">P: {previewFoodMacros.protein}g</span>
                    <span className="text-on-surface">C: {previewFoodMacros.carbs}g</span>
                    <span className="text-on-surface">G: {previewFoodMacros.fats}g</span>
                  </div>

                  <button
                    type="button"
                    disabled={isSubmitting || parsedGrams <= 0}
                    onClick={handleAddDirectFood}
                    className="min-h-10 px-5 py-2 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-sm font-semibold shadow-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-base">add</span>
                    <span>Añadir al horario</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <footer className="p-4 sm:px-space-lg border-t border-surface-container flex items-center justify-between gap-2 shrink-0 bg-surface-container-low">
          <div>
            {existingSlotItems.length > 0 && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleRemoveCurrent}
                className="min-h-10 text-error hover:bg-error-container/20 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-base">delete</span>
                <span>Vaciar horario</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-space-sm">
            <button
              type="button"
              onClick={handleCreateNewRecipe}
              className="min-h-10 px-3 sm:px-4 py-2 bg-surface-container hover:bg-surface-container-high text-on-surface rounded-xl text-xs sm:text-sm font-medium transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-base">add</span>
              <span>Crear receta</span>
            </button>
            <button
              type="button"
              onClick={closeAssignModal}
              className="min-h-10 px-4 py-2 text-on-surface-variant hover:text-on-surface rounded-xl text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              Cerrar
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
};
