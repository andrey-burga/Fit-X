import React, { useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { MobileActionMenu } from '../components/common/MobileActionMenu';
import { GroceryDepartment, GroceryItem } from '../types';
import { EditGroceryModal } from '../components/modals/EditGroceryModal';
import {
  FoodSubstitutionModal,
  RecipeSubstitutePayload,
  SubstitutionSourceItem,
} from '../components/modals/FoodSubstitutionModal';
import { getFoodById } from '../services/nutritionMath';
import { getWeekStartEnd } from '../services/dateUtils';
import { triggerHaptic } from '../utils/haptics';

type SupermarketAisleId = 'proteinas' | 'verduras' | 'despensa' | 'lacteos';

interface SupermarketAisleConfig {
  id: SupermarketAisleId;
  label: string;
  icon: string;
  defaultDepartment: GroceryDepartment;
  departments: GroceryDepartment[];
}

const SUPERMARKET_AISLES: SupermarketAisleConfig[] = [
  {
    id: 'proteinas',
    label: 'Proteínas',
    icon: 'set_meal',
    defaultDepartment: 'carnes',
    departments: ['carnes'],
  },
  {
    id: 'verduras',
    label: 'Verduras y Frutas',
    icon: 'eco',
    defaultDepartment: 'verduras',
    departments: ['verduras'],
  },
  {
    id: 'despensa',
    label: 'Despensa y Granos',
    icon: 'kitchen',
    defaultDepartment: 'carbohidratos',
    departments: ['carbohidratos'],
  },
  {
    id: 'lacteos',
    label: 'Lácteos y Otros',
    icon: 'egg_alt',
    defaultDepartment: 'huevos',
    departments: ['huevos', 'grasas'],
  },
];

const MONTHS_ES_LOWER = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

function formatSpanishWeekRange(weekStart: string, weekEnd: string): string {
  const parseIso = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    if (!y || !m || !d) return null;
    return { year: y, month: m - 1, day: d };
  };
  const start = parseIso(weekStart);
  const end = parseIso(weekEnd);
  if (!start || !end) return `${weekStart} – ${weekEnd}`;

  const startMonth = MONTHS_ES_LOWER[start.month] || '';
  const endMonth = MONTHS_ES_LOWER[end.month] || '';

  if (start.year === end.year && start.month === end.month) {
    return `Semana del ${start.day} al ${end.day} de ${endMonth}`;
  }
  if (start.year === end.year) {
    return `Semana del ${start.day} de ${startMonth} al ${end.day} de ${endMonth}`;
  }
  return `Semana del ${start.day} de ${startMonth} ${start.year} al ${end.day} de ${endMonth} ${end.year}`;
}

function formatQuantityDisplay(quantity: number, unit: string): string {
  const cleanQty = Number.isInteger(quantity)
    ? String(quantity)
    : Number(quantity.toFixed(2)).toString();
  const normalizedUnit = unit === 'unid' ? 'und' : unit;
  return `${cleanQty} ${normalizedUnit}`;
}

export const ShoppingListView: React.FC = () => {
  const {
    groceries,
    toggleGroceryStatus,
    addGrocery,
    editGrocery,
    resetGroceryToPlan,
    deleteGrocery,
    clearCompletedGroceries,
    syncMealPlanToGroceries,
    currentMealPlan,
    activeWeekStart,
    showToast,
    hybridFoods,
  } = useApp();

  const [quickName, setQuickName] = useState('');
  const [quickQuantity, setQuickQuantity] = useState('');
  const [quickUnit, setQuickUnit] = useState<'und' | 'g' | 'ml' | 'kg' | 'paq'>('und');
  const [quickAisle, setQuickAisle] = useState<SupermarketAisleId>('proteinas');

  const [searchQuery, setSearchQuery] = useState('');
  const [isCartExpanded, setIsCartExpanded] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<GroceryItem | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [substitutingGrocery, setSubstitutingGrocery] = useState<GroceryItem | null>(null);

  const quickInputRef = useRef<HTMLInputElement | null>(null);

  const weekRange = useMemo(() => getWeekStartEnd(activeWeekStart), [activeWeekStart]);
  const naturalWeekLabel = useMemo(
    () => formatSpanishWeekRange(weekRange.weekStart, weekRange.weekEnd),
    [weekRange.weekStart, weekRange.weekEnd]
  );

  const grocerySubstitutionSource = useMemo((): SubstitutionSourceItem | null => {
    if (!substitutingGrocery) return null;
    const rawQty = Number(substitutingGrocery.quantity) || 100;
    const unitLower = (substitutingGrocery.unit || '').toLowerCase();
    const grams = unitLower === 'kg' ? rawQty * 1000 : unitLower === 'g' ? rawQty : 100;
    const catalogFood =
      (substitutingGrocery.foodId ? getFoodById(substitutingGrocery.foodId) : undefined) ||
      hybridFoods.find(
        f =>
          f.name.toLowerCase().includes(substitutingGrocery.name.toLowerCase()) ||
          substitutingGrocery.name.toLowerCase().includes(f.name.toLowerCase().split(',')[0])
      );
    const factor = grams / 100;
    return {
      foodId: catalogFood?.id,
      name: substitutingGrocery.name,
      grams,
      calories: catalogFood ? Math.round(catalogFood.caloriesPer100g * factor) : 200,
      protein: catalogFood ? Math.round(catalogFood.proteinPer100g * factor * 10) / 10 : 20,
      carbs: catalogFood ? Math.round(catalogFood.carbsPer100g * factor * 10) / 10 : 15,
      fats: catalogFood ? Math.round(catalogFood.fatsPer100g * factor * 10) / 10 : 5,
    };
  }, [substitutingGrocery, hybridFoods]);

  const handleApplyGrocerySubstitution = async (sub: RecipeSubstitutePayload) => {
    if (!substitutingGrocery) return;
    await editGrocery(
      substitutingGrocery.id,
      sub.foodName,
      sub.grams,
      'g',
      substitutingGrocery.department,
      `Sustitución de ${substitutingGrocery.name}`
    );
    showToast(`Producto actualizado: ${sub.grams} g de ${sub.foodName}`, 'info');
    setSubstitutingGrocery(null);
  };

  const totalCount = groceries.length;
  const completedAll = useMemo(
    () => groceries.filter(item => item.status === 'completed'),
    [groceries]
  );
  const completedCount = completedAll.length;
  const pendingCount = totalCount - completedCount;
  const completionPercentage = totalCount ? Math.round((completedCount / totalCount) * 100) : 0;

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const visiblePendingItems = useMemo(() => {
    return groceries.filter(item => {
      if (item.status !== 'pending') return false;
      if (!normalizedQuery) return true;
      return (
        item.name.toLowerCase().includes(normalizedQuery) ||
        (item.notes && item.notes.toLowerCase().includes(normalizedQuery))
      );
    });
  }, [groceries, normalizedQuery]);

  const visibleCompletedItems = useMemo(() => {
    return completedAll.filter(item => {
      if (!normalizedQuery) return true;
      return (
        item.name.toLowerCase().includes(normalizedQuery) ||
        (item.notes && item.notes.toLowerCase().includes(normalizedQuery))
      );
    });
  }, [completedAll, normalizedQuery]);

  const aisleGroups = useMemo(() => {
    return SUPERMARKET_AISLES.map(aisle => ({
      ...aisle,
      items: visiblePendingItems.filter(item => aisle.departments.includes(item.department)),
    })).filter(group => group.items.length > 0);
  }, [visiblePendingItems]);

  const handleQuickAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = quickName.trim();
    if (!trimmedName) {
      quickInputRef.current?.focus();
      return;
    }

    const parsedQty = Number(quickQuantity.replace(',', '.'));
    const quantity = Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 1;
    const aisleConfig =
      SUPERMARKET_AISLES.find(a => a.id === quickAisle) ?? SUPERMARKET_AISLES[0];

    addGrocery({
      name: trimmedName,
      quantity,
      unit: quickUnit,
      department: aisleConfig.defaultDepartment,
      origin: 'manual',
    });

    setQuickName('');
    setQuickQuantity('');
    quickInputRef.current?.focus();
  };

  const handleOpenEditModal = (item: GroceryItem) => {
    setEditingItem(item);
    setIsModalOpen(true);
  };

  const handleSaveModal = (
    name: string,
    quantity: number,
    unit: string,
    department: GroceryDepartment,
    notes?: string
  ) => {
    if (editingItem) {
      editGrocery(editingItem.id, name, quantity, unit, department, notes);
    } else {
      addGrocery({
        name,
        quantity,
        unit,
        department,
        notes,
        origin: 'manual',
      });
    }
  };

  const handleSyncMenu = async () => {
    setIsSyncing(true);
    try {
      await syncMealPlanToGroceries(currentMealPlan);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleToggleGrocery = (item: GroceryItem) => {
    triggerHaptic(item.status === 'pending' ? 'light' : 8);
    toggleGroceryStatus(item.id);
  };

  const handleShare = () => {
    let text = `Lista de Compras — ${naturalWeekLabel}\n\n`;
    SUPERMARKET_AISLES.forEach(aisle => {
      const items = groceries.filter(g => aisle.departments.includes(g.department));
      if (items.length > 0) {
        text += `${aisle.label}:\n`;
        items.forEach(item => {
          const mark = item.status === 'completed' ? '[x]' : '[ ]';
          text += `${mark} ${item.name} — ${formatQuantityDisplay(item.quantity, item.unit)}\n`;
        });
        text += '\n';
      }
    });

    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
      showToast('Lista copiada al portapapeles', 'success');
    } else {
      showToast('No fue posible copiar la lista en este navegador', 'warning');
    }
  };

  return (
    <div className="p-3.5 sm:p-6 flex flex-col gap-3.5 sm:gap-5 max-w-5xl mx-auto w-full pb-28 md:pb-14 overflow-x-hidden animate-in fade-in duration-150">
      {/* Clean Human Header + Visual Progress */}
      <section className="bg-surface-container-lowest rounded-2xl border border-surface-container/80 shadow-xs p-3.5 sm:p-6 flex flex-col gap-3.5 sm:gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-[28px] font-semibold tracking-tight text-on-surface leading-tight">
              Lista de Compras
            </h1>
            <p className="text-sm text-on-surface-variant mt-1 capitalize">
              {naturalWeekLabel}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleSyncMenu}
              disabled={isSyncing}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-11 sm:min-h-[40px] px-4 py-2 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-medium transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <span
                className={`material-symbols-outlined text-[18px] ${isSyncing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              >
                sync
              </span>
              <span>{isSyncing ? 'Sincronizando...' : 'Sincronizar menú'}</span>
            </button>

            <MobileActionMenu
              className="sm:hidden"
              ariaLabel="Más acciones de lista de compras"
              items={[
                {
                  id: 'clear-completed',
                  label: 'Limpiar marcados',
                  icon: 'cleaning_services',
                  disabled: completedCount === 0,
                  onClick: clearCompletedGroceries,
                },
                ...(totalCount > 0
                  ? [
                      {
                        id: 'copy-list',
                        label: 'Copiar lista',
                        icon: 'content_copy',
                        onClick: handleShare,
                      },
                    ]
                  : []),
              ]}
            />

            <button
              type="button"
              onClick={clearCompletedGroceries}
              disabled={completedCount === 0}
              className="hidden sm:inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface text-sm font-medium border border-surface-container transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            >
              <span className="material-symbols-outlined text-[18px] text-on-surface-variant" aria-hidden="true">
                cleaning_services
              </span>
              <span>Limpiar marcados</span>
            </button>

            {totalCount > 0 && (
              <button
                type="button"
                onClick={handleShare}
                className="hidden sm:inline-flex items-center justify-center min-h-[40px] min-w-[40px] px-2.5 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface-variant hover:text-on-surface border border-surface-container transition-colors cursor-pointer shrink-0"
                title="Copiar lista"
                aria-label="Copiar lista al portapapeles"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  content_copy
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Progress Bar */}
        <div className="flex flex-col gap-2 pt-1">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="font-medium text-on-surface tabular-nums">
              {totalCount === 0
                ? '0 de 0 productos completados'
                : `${completedCount} de ${totalCount} ${totalCount === 1 ? 'producto completado' : 'productos completados'}`}
            </span>
            <span className="text-xs font-semibold text-primary tabular-nums">
              {completionPercentage}%
            </span>
          </div>
          <div
            className="w-full h-2.5 rounded-full bg-surface-container-high overflow-hidden"
            role="progressbar"
            aria-valuenow={completionPercentage}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Progreso de compra"
          >
            <div
              className="h-full rounded-full bg-primary transition-all duration-300"
              style={{ width: `${completionPercentage}%` }}
            />
          </div>
        </div>
      </section>

      {/* One-Tap Quick Add Bar */}
      <section className="bg-surface-container-lowest rounded-2xl border border-surface-container/80 shadow-xs p-3.5 sm:p-4 flex flex-col gap-3">
        <form onSubmit={handleQuickAddSubmit} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <span
              className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-[20px] text-outline pointer-events-none"
              aria-hidden="true"
            >
              add_shopping_cart
            </span>
            <input
              ref={quickInputRef}
              type="text"
              value={quickName}
              onChange={e => setQuickName(e.target.value)}
              placeholder="Añadir producto (ej. Pechuga de pollo, Fresas...)"
              aria-label="Nombre del producto"
              className="w-full h-11 pl-11 pr-3.5 rounded-xl bg-surface-container-low text-on-surface text-sm placeholder:text-on-surface-variant/70 border border-surface-container focus:outline-none focus:bg-surface-container-lowest focus:border-primary transition-colors"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center h-11 rounded-xl bg-surface-container-low border border-surface-container overflow-hidden focus-within:border-primary focus-within:bg-surface-container-lowest transition-colors flex-1 sm:flex-initial">
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                value={quickQuantity}
                onChange={e => setQuickQuantity(e.target.value)}
                placeholder="Cant."
                aria-label="Cantidad opcional"
                className="w-20 sm:w-20 h-full px-3 bg-transparent text-on-surface text-sm tabular-nums placeholder:text-on-surface-variant/70 focus:outline-none"
              />
              <div className="h-5 w-px bg-outline-variant/50 shrink-0" />
              <select
                value={quickUnit}
                onChange={e =>
                  setQuickUnit(e.target.value as 'und' | 'g' | 'ml' | 'kg' | 'paq')
                }
                aria-label="Unidad"
                className="h-full px-2.5 bg-transparent text-on-surface text-sm font-medium focus:outline-none cursor-pointer"
              >
                <option value="und">und</option>
                <option value="g">g</option>
                <option value="ml">ml</option>
                <option value="kg">kg</option>
                <option value="paq">paq</option>
              </select>
            </div>

            <button
              type="submit"
              aria-label="Añadir producto a la lista"
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-4 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-semibold transition-colors cursor-pointer shrink-0 active:scale-[0.98]"
            >
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                add
              </span>
              <span className="hidden sm:inline">Añadir</span>
            </button>
          </div>
        </form>

        {/* Tactile Category Chips */}
        <div
          className="flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar pb-0.5"
          role="group"
          aria-label="Categoría del producto"
        >
          {SUPERMARKET_AISLES.map(aisle => {
            const isSelected = quickAisle === aisle.id;
            return (
              <button
                key={aisle.id}
                type="button"
                onClick={() => setQuickAisle(aisle.id)}
                aria-pressed={isSelected}
                className={`inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isSelected
                    ? 'bg-primary-fixed text-on-primary-fixed border border-primary/25 font-semibold'
                    : 'bg-surface-container-low text-on-surface-variant hover:text-on-surface hover:bg-surface-container border border-transparent'
                }`}
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  {aisle.icon}
                </span>
                <span>{aisle.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Search bar (shown only when list has enough items to benefit from quick lookup) */}
      {totalCount > 5 && (
        <div className="relative">
          <span
            className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-[18px] text-outline pointer-events-none"
            aria-hidden="true"
          >
            search
          </span>
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Buscar en tu lista..."
            aria-label="Buscar producto en tu lista"
            className="w-full h-10 pl-10 pr-9 rounded-xl bg-surface-container-lowest text-on-surface text-sm border border-surface-container/80 focus:outline-none focus:border-primary transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Limpiar búsqueda"
              className="absolute right-2 top-1/2 -translate-y-1/2 min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-on-surface-variant hover:text-on-surface cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          )}
        </div>
      )}

      {/* Empty State when list has 0 items */}
      {totalCount === 0 ? (
        <section className="bg-surface-container-lowest rounded-2xl border border-surface-container/80 shadow-xs px-6 py-12 sm:py-14 flex flex-col items-center text-center gap-4">
          <div className="w-16 h-16 rounded-2xl bg-primary-fixed/50 text-primary flex items-center justify-center">
            <span className="material-symbols-outlined text-[34px]" aria-hidden="true">
              shopping_basket
            </span>
          </div>
          <div className="max-w-md flex flex-col gap-1.5">
            <h2 className="text-lg sm:text-xl font-semibold text-on-surface tracking-tight">
              Tu lista está vacía por ahora
            </h2>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              Trae automáticamente los ingredientes de tu menú semanal o añade tu primer producto en la barra superior.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 mt-1 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleSyncMenu}
              disabled={isSyncing}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-sm font-medium transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <span
                className={`material-symbols-outlined text-[18px] ${isSyncing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              >
                sync
              </span>
              <span>{isSyncing ? 'Sincronizando...' : 'Sincronizar menú semanal'}</span>
            </button>
            <button
              type="button"
              onClick={() => quickInputRef.current?.focus()}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface text-sm font-medium border border-surface-container transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[18px] text-primary" aria-hidden="true">
                add
              </span>
              <span>Añadir primer producto</span>
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Completion Banner when all items are in the cart */}
          {pendingCount === 0 && !normalizedQuery && (
            <div className="bg-primary-fixed/35 border border-primary/20 rounded-2xl p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-primary text-on-primary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
                    task_alt
                  </span>
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-on-surface">
                    ¡Compra completada!
                  </p>
                  <p className="text-xs text-on-surface-variant">
                    Ya tienes todos los productos de esta semana en el carrito.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={clearCompletedGroceries}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-surface-container-lowest hover:bg-surface-container text-on-surface text-xs font-semibold border border-surface-container transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Limpiar marcados
              </button>
            </div>
          )}

          {/* No search matches */}
          {normalizedQuery && visiblePendingItems.length === 0 && visibleCompletedItems.length === 0 && (
            <div className="bg-surface-container-lowest rounded-2xl border border-surface-container/80 p-8 text-center flex flex-col items-center gap-2">
              <span className="material-symbols-outlined text-[28px] text-outline" aria-hidden="true">
                search_off
              </span>
              <p className="text-sm font-medium text-on-surface">
                No encontramos "{searchQuery}" en tu lista
              </p>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-xs font-semibold text-primary hover:underline cursor-pointer mt-1"
              >
                Ver todos los productos
              </button>
            </div>
          )}

          {/* Pending Aisles (Supermarket Mode) */}
          {aisleGroups.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
              {aisleGroups.map(group => (
                <section key={group.id} className="flex flex-col gap-2">
                  <div className="flex items-center justify-between px-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="material-symbols-outlined text-[19px] text-primary shrink-0"
                        aria-hidden="true"
                      >
                        {group.icon}
                      </span>
                      <h2 className="text-sm font-semibold text-on-surface tracking-tight truncate">
                        {group.label}
                      </h2>
                    </div>
                    <span className="text-xs font-medium text-on-surface-variant tabular-nums shrink-0">
                      {group.items.length} {group.items.length === 1 ? 'producto' : 'productos'}
                    </span>
                  </div>

                  <ul className="bg-surface-container-lowest rounded-2xl border border-surface-container/80 shadow-xs overflow-hidden divide-y divide-surface-container/50">
                    {group.items.map(item => (
                      <li
                        key={item.id}
                        className="min-h-12 flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-surface-container-low/60 transition-colors group"
                      >
                        {/* Tap area for toggling item */}
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={false}
                            aria-label={`Marcar ${item.name} como comprado`}
                            onClick={() => handleToggleGrocery(item)}
                            className="min-w-[44px] min-h-[44px] -ml-1.5 flex items-center justify-center rounded-xl cursor-pointer shrink-0 active:scale-95 transition-transform"
                          >
                            <span className="w-6 h-6 rounded-lg border-2 border-outline/60 bg-surface-container-lowest group-hover:border-primary flex items-center justify-center transition-colors" />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleToggleGrocery(item)}
                            className="flex flex-col items-start text-left min-w-0 flex-1 py-1 cursor-pointer"
                          >
                            <div className="flex items-center gap-2 flex-wrap w-full">
                              <span className="text-[15px] font-medium text-on-surface leading-snug break-words">
                                {item.name}
                              </span>
                            </div>

                            <div className="flex items-center gap-2 flex-wrap mt-0.5 text-[11px] text-on-surface-variant">
                              <span className="font-medium">
                                {item.origin === 'manual' ? 'Manual' : 'Menú'}
                              </span>
                              {item.notes && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="truncate max-w-[200px]">{item.notes}</span>
                                </>
                              )}
                              {item.warning && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-amber-700 font-medium">{item.warning}</span>
                                </>
                              )}
                            </div>
                          </button>
                        </div>

                        {/* Quantity highlight + quick row actions */}
                        <div className="flex items-center gap-1 shrink-0">
                          {item.isCustomized && item.calculatedQuantity !== undefined && (
                            <button
                              type="button"
                              onClick={() => resetGroceryToPlan(item.id)}
                              title="Volver a la cantidad original del menú"
                              className="hidden sm:inline-flex items-center px-2 py-1 rounded-lg text-[11px] font-medium text-primary hover:bg-primary-fixed/30 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              Restaurar
                            </button>
                          )}

                          <span className="px-2.5 py-1 rounded-lg bg-primary-fixed/60 text-on-primary-fixed text-xs font-semibold tabular-nums whitespace-nowrap">
                            {formatQuantityDisplay(item.quantity, item.unit)}
                          </span>

                          <div className="flex items-center">
                            <button
                              type="button"
                              onClick={() => setSubstitutingGrocery(item)}
                              title="Sustituir producto"
                              aria-label={`Sustituir ${item.name}`}
                              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-on-surface-variant/80 hover:text-primary hover:bg-surface-container transition-colors cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                                swap_horiz
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenEditModal(item)}
                              title="Editar producto"
                              aria-label={`Editar ${item.name}`}
                              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-on-surface-variant/80 hover:text-on-surface hover:bg-surface-container transition-colors cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                                edit
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteGrocery(item.id)}
                              title="Eliminar producto"
                              aria-label={`Eliminar ${item.name}`}
                              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-on-surface-variant/80 hover:text-error hover:bg-error-container/40 transition-colors cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                                delete_outline
                              </span>
                            </button>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}

          {/* Collapsible Bottom Block: "En el carrito (X)" */}
          {visibleCompletedItems.length > 0 && (
            <section className="bg-surface-container-low/80 rounded-2xl border border-surface-container/80 overflow-hidden mt-1">
              <div className="flex items-center justify-between px-4 py-3">
                <button
                  type="button"
                  onClick={() => setIsCartExpanded(prev => !prev)}
                  aria-expanded={isCartExpanded}
                  className="flex items-center gap-2 text-left min-h-[36px] cursor-pointer flex-1"
                >
                  <span
                    className="material-symbols-outlined text-[19px] text-primary"
                    aria-hidden="true"
                  >
                    shopping_cart
                  </span>
                  <span className="text-sm font-semibold text-on-surface tabular-nums">
                    En el carrito ({visibleCompletedItems.length})
                  </span>
                  <span
                    className="material-symbols-outlined text-[20px] text-on-surface-variant ml-auto"
                    aria-hidden="true"
                  >
                    {isCartExpanded ? 'expand_less' : 'expand_more'}
                  </span>
                </button>
              </div>

              {isCartExpanded && (
                <ul className="divide-y divide-surface-container/60 border-t border-surface-container/70 bg-surface-container-lowest/60">
                  {visibleCompletedItems.map(item => (
                    <li
                      key={item.id}
                      className="min-h-12 flex items-center justify-between gap-2 px-3 py-2 opacity-75 hover:opacity-95 transition-opacity"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={true}
                          aria-label={`Desmarcar ${item.name}`}
                          onClick={() => handleToggleGrocery(item)}
                          className="min-w-[44px] min-h-[44px] -ml-1.5 flex items-center justify-center rounded-xl cursor-pointer shrink-0 active:scale-95 transition-transform"
                        >
                          <span className="w-6 h-6 rounded-lg bg-primary text-on-primary flex items-center justify-center">
                            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                              check
                            </span>
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleToggleGrocery(item)}
                          className="flex flex-col items-start text-left min-w-0 flex-1 py-1 cursor-pointer"
                        >
                          <span className="text-[15px] font-medium text-on-surface-variant line-through decoration-outline/60 leading-snug break-words">
                            {item.name}
                          </span>
                          <span className="text-[11px] text-on-surface-variant/75">
                            {item.origin === 'manual' ? 'Manual' : 'Menú'}
                          </span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="px-2.5 py-1 rounded-lg bg-surface-container text-on-surface-variant text-xs font-medium tabular-nums whitespace-nowrap">
                          {formatQuantityDisplay(item.quantity, item.unit)}
                        </span>
                        <button
                          type="button"
                          onClick={() => deleteGrocery(item.id)}
                          title="Eliminar producto"
                          aria-label={`Eliminar ${item.name}`}
                          className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-on-surface-variant/70 hover:text-error hover:bg-error-container/40 transition-colors cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                            delete_outline
                          </span>
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}

      {/* Edit / Add Modal */}
      <EditGroceryModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSave={handleSaveModal}
        initialItem={editingItem}
      />

      {/* Substitution Modal */}
      <FoodSubstitutionModal
        isOpen={Boolean(substitutingGrocery)}
        onClose={() => setSubstitutingGrocery(null)}
        initialSource={grocerySubstitutionSource}
        onCustomApply={handleApplyGrocerySubstitution}
        customApplyLabel="Reemplazar en lista"
      />
    </div>
  );
};
