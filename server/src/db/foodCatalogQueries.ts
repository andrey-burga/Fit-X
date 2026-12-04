/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Hybrid Food Catalog Queries (Neon PostgreSQL `global_foods` + In-Memory Fallback)
 *
 * Security & Consistency:
 * - Strictly parameterized SQL queries (`$1, $2, ...`) via `neonPool`.
 * - Idempotent startup seeding (~60 everyday + Colombian/Latin American base foods) when table is empty.
 * - Transparent in-memory fallback when `DATABASE_URL` is absent (for unit tests & local sandboxes).
 */

import crypto from 'node:crypto';
import { isDatabaseConfigured, query, withTransaction } from './neonPool.js';

export const VALID_HYBRID_FOOD_CATEGORIES = [
  'Proteínas',
  'Carbohidratos',
  'Grasas',
  'Frutas y Verduras',
  'Lácteos',
  'Otros',
] as const;

export type HybridFoodCategory = (typeof VALID_HYBRID_FOOD_CATEGORIES)[number];

export interface GlobalFoodRecord {
  id: string;
  name: string;
  category: HybridFoodCategory;
  caloriesPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatsPer100g: number;
  sourceLabel: string;
  createdAt: string;
}

export interface GlobalFoodWriteInput {
  id?: string;
  name: string;
  category: HybridFoodCategory;
  caloriesPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatsPer100g: number;
  sourceLabel?: string;
}

const VALID_CATEGORY_SET = new Set<string>(VALID_HYBRID_FOOD_CATEGORIES);

function roundMacro(val: number, decimals = 1): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

function normalizeCategoryValue(raw: unknown): HybridFoodCategory {
  if (typeof raw === 'string' && VALID_CATEGORY_SET.has(raw.trim())) {
    return raw.trim() as HybridFoodCategory;
  }
  return 'Otros';
}

export const SEED_GLOBAL_FOODS: ReadonlyArray<Omit<GlobalFoodRecord, 'createdAt'>> = [
  // === PROTEÍNAS (12) ===
  { id: 'gf_pechuga_pollo', name: 'Pechuga de pollo sin piel (cruda)', category: 'Proteínas', caloriesPer100g: 120, proteinPer100g: 22.5, carbsPer100g: 0, fatsPer100g: 2.6, sourceLabel: 'Base Verificada' },
  { id: 'gf_muslo_pollo', name: 'Contramuslo de pollo sin piel', category: 'Proteínas', caloriesPer100g: 144, proteinPer100g: 19.7, carbsPer100g: 0, fatsPer100g: 7.0, sourceLabel: 'Base Verificada' },
  { id: 'gf_carne_res_magra', name: 'Lomo / Solomito de res magro', category: 'Proteínas', caloriesPer100g: 143, proteinPer100g: 22.0, carbsPer100g: 0, fatsPer100g: 5.5, sourceLabel: 'Base Verificada' },
  { id: 'gf_carne_molida_magra', name: 'Carne molida de res 90/10', category: 'Proteínas', caloriesPer100g: 176, proteinPer100g: 20.0, carbsPer100g: 0, fatsPer100g: 10.0, sourceLabel: 'Base Verificada' },
  { id: 'gf_lomo_cerdo', name: 'Lomo de cerdo magro', category: 'Proteínas', caloriesPer100g: 143, proteinPer100g: 21.4, carbsPer100g: 0, fatsPer100g: 5.7, sourceLabel: 'Base Verificada' },
  { id: 'gf_salmon_fresco', name: 'Salmón fresco (filete)', category: 'Proteínas', caloriesPer100g: 208, proteinPer100g: 20.4, carbsPer100g: 0, fatsPer100g: 13.4, sourceLabel: 'Base Verificada' },
  { id: 'gf_atun_agua', name: 'Atún en agua (escurrido)', category: 'Proteínas', caloriesPer100g: 116, proteinPer100g: 25.5, carbsPer100g: 0, fatsPer100g: 0.8, sourceLabel: 'Base Verificada' },
  { id: 'gf_tilapia_filete', name: 'Filete de tilapia / mojarra', category: 'Proteínas', caloriesPer100g: 96, proteinPer100g: 20.1, carbsPer100g: 0, fatsPer100g: 1.7, sourceLabel: 'Base Verificada' },
  { id: 'gf_huevo_entero', name: 'Huevo de gallina entero', category: 'Proteínas', caloriesPer100g: 143, proteinPer100g: 12.6, carbsPer100g: 0.7, fatsPer100g: 9.5, sourceLabel: 'Base Verificada' },
  { id: 'gf_clara_huevo', name: 'Clara de huevo líquida', category: 'Proteínas', caloriesPer100g: 52, proteinPer100g: 10.9, carbsPer100g: 0.7, fatsPer100g: 0.2, sourceLabel: 'Base Verificada' },
  { id: 'gf_proteina_whey', name: 'Proteína Whey Isolatada (en polvo)', category: 'Proteínas', caloriesPer100g: 375, proteinPer100g: 86.0, carbsPer100g: 3.0, fatsPer100g: 1.5, sourceLabel: 'Base Verificada' },
  { id: 'gf_tofu_firme', name: 'Tofu firme natural', category: 'Proteínas', caloriesPer100g: 144, proteinPer100g: 15.8, carbsPer100g: 2.8, fatsPer100g: 8.7, sourceLabel: 'Base Verificada' },

  // === CARBOHIDRATOS (17) ===
  { id: 'gf_arroz_blanco_cocido', name: 'Arroz blanco cocido', category: 'Carbohidratos', caloriesPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28.2, fatsPer100g: 0.3, sourceLabel: 'Base Verificada' },
  { id: 'gf_arroz_integral_cocido', name: 'Arroz integral cocido', category: 'Carbohidratos', caloriesPer100g: 123, proteinPer100g: 2.7, carbsPer100g: 25.6, fatsPer100g: 1.0, sourceLabel: 'Base Verificada' },
  { id: 'gf_papa_sabanera', name: 'Papa sabanera / común cocida', category: 'Carbohidratos', caloriesPer100g: 87, proteinPer100g: 1.9, carbsPer100g: 20.1, fatsPer100g: 0.1, sourceLabel: 'ICBF Colombia' },
  { id: 'gf_papa_criolla', name: 'Papa criolla amarilla cocida', category: 'Carbohidratos', caloriesPer100g: 93, proteinPer100g: 2.2, carbsPer100g: 20.8, fatsPer100g: 0.2, sourceLabel: 'ICBF Colombia' },
  { id: 'gf_platano_maduro', name: 'Plátano maduro (cocido / asado)', category: 'Carbohidratos', caloriesPer100g: 122, proteinPer100g: 1.3, carbsPer100g: 31.9, fatsPer100g: 0.4, sourceLabel: 'ICBF Colombia' },
  { id: 'gf_platano_verde', name: 'Plátano verde cocido', category: 'Carbohidratos', caloriesPer100g: 116, proteinPer100g: 1.2, carbsPer100g: 29.0, fatsPer100g: 0.2, sourceLabel: 'ICBF Colombia' },
  { id: 'gf_yuca_cocida', name: 'Yuca cocida', category: 'Carbohidratos', caloriesPer100g: 159, proteinPer100g: 1.4, carbsPer100g: 38.0, fatsPer100g: 0.3, sourceLabel: 'ICBF Colombia' },
  { id: 'gf_batata_cocida', name: 'Batata / Camote cocido', category: 'Carbohidratos', caloriesPer100g: 90, proteinPer100g: 2.0, carbsPer100g: 20.7, fatsPer100g: 0.1, sourceLabel: 'Base Verificada' },
  { id: 'gf_avena_hojuelas', name: 'Avena en hojuelas (cruda)', category: 'Carbohidratos', caloriesPer100g: 379, proteinPer100g: 13.2, carbsPer100g: 67.7, fatsPer100g: 6.5, sourceLabel: 'Base Verificada' },
  { id: 'gf_pasta_cocida', name: 'Pasta / Espagueti cocido', category: 'Carbohidratos', caloriesPer100g: 158, proteinPer100g: 5.8, carbsPer100g: 30.9, fatsPer100g: 0.9, sourceLabel: 'Base Verificada' },
  { id: 'gf_pan_integral', name: 'Pan integral artesanal', category: 'Carbohidratos', caloriesPer100g: 252, proteinPer100g: 12.4, carbsPer100g: 43.0, fatsPer100g: 3.5, sourceLabel: 'Base Verificada' },
  { id: 'gf_arepa_maiz', name: 'Arepa de maíz blanco asada (sin relleno)', category: 'Carbohidratos', caloriesPer100g: 195, proteinPer100g: 4.4, carbsPer100g: 41.0, fatsPer100g: 1.5, sourceLabel: 'ICBF Colombia' },
  { id: 'gf_lentejas_cocidas', name: 'Lentejas cocidas', category: 'Carbohidratos', caloriesPer100g: 116, proteinPer100g: 9.0, carbsPer100g: 20.1, fatsPer100g: 0.4, sourceLabel: 'Base Verificada' },
  { id: 'gf_frijoles_rojos', name: 'Fríjoles rojos cocidos', category: 'Carbohidratos', caloriesPer100g: 127, proteinPer100g: 8.7, carbsPer100g: 22.8, fatsPer100g: 0.5, sourceLabel: 'ICBF Colombia' },
  { id: 'gf_frijoles_negros', name: 'Fríjoles negros cocidos', category: 'Carbohidratos', caloriesPer100g: 132, proteinPer100g: 8.9, carbsPer100g: 23.7, fatsPer100g: 0.5, sourceLabel: 'Base Verificada' },
  { id: 'gf_garbanzos_cocidos', name: 'Garbanzos cocidos', category: 'Carbohidratos', caloriesPer100g: 164, proteinPer100g: 8.9, carbsPer100g: 27.4, fatsPer100g: 2.6, sourceLabel: 'Base Verificada' },
  { id: 'gf_quinua_cocida', name: 'Quinua cocida', category: 'Carbohidratos', caloriesPer100g: 120, proteinPer100g: 4.4, carbsPer100g: 21.3, fatsPer100g: 1.9, sourceLabel: 'Base Verificada' },

  // === GRASAS (7) ===
  { id: 'gf_aguacate_hass', name: 'Aguacate Hass fresco', category: 'Grasas', caloriesPer100g: 160, proteinPer100g: 2.0, carbsPer100g: 8.5, fatsPer100g: 14.7, sourceLabel: 'Base Verificada' },
  { id: 'gf_aceite_oliva', name: 'Aceite de oliva virgen extra', category: 'Grasas', caloriesPer100g: 884, proteinPer100g: 0, carbsPer100g: 0, fatsPer100g: 100.0, sourceLabel: 'Base Verificada' },
  { id: 'gf_mantequilla_mani', name: 'Mantequilla de maní natural (sin azúcar)', category: 'Grasas', caloriesPer100g: 588, proteinPer100g: 25.1, carbsPer100g: 20.0, fatsPer100g: 50.4, sourceLabel: 'Base Verificada' },
  { id: 'gf_almendras', name: 'Almendras naturales', category: 'Grasas', caloriesPer100g: 579, proteinPer100g: 21.2, carbsPer100g: 21.6, fatsPer100g: 49.9, sourceLabel: 'Base Verificada' },
  { id: 'gf_nueces', name: 'Nueces de nogal', category: 'Grasas', caloriesPer100g: 654, proteinPer100g: 15.2, carbsPer100g: 13.7, fatsPer100g: 65.2, sourceLabel: 'Base Verificada' },
  { id: 'gf_semillas_chia', name: 'Semillas de chía', category: 'Grasas', caloriesPer100g: 486, proteinPer100g: 16.5, carbsPer100g: 42.1, fatsPer100g: 30.7, sourceLabel: 'Base Verificada' },
  { id: 'gf_mantequilla_vaca', name: 'Mantequilla tradicional sin sal', category: 'Grasas', caloriesPer100g: 717, proteinPer100g: 0.9, carbsPer100g: 0.1, fatsPer100g: 81.1, sourceLabel: 'Base Verificada' },

  // === LÁCTEOS (6) ===
  { id: 'gf_leche_entera', name: 'Leche de vaca entera', category: 'Lácteos', caloriesPer100g: 61, proteinPer100g: 3.2, carbsPer100g: 4.8, fatsPer100g: 3.3, sourceLabel: 'Base Verificada' },
  { id: 'gf_leche_descremada', name: 'Leche descremada', category: 'Lácteos', caloriesPer100g: 35, proteinPer100g: 3.4, carbsPer100g: 5.0, fatsPer100g: 0.2, sourceLabel: 'Base Verificada' },
  { id: 'gf_queso_campesino', name: 'Queso campesino fresco colombiano', category: 'Lácteos', caloriesPer100g: 264, proteinPer100g: 18.0, carbsPer100g: 2.5, fatsPer100g: 20.0, sourceLabel: 'ICBF Colombia' },
  { id: 'gf_queso_mozzarella', name: 'Queso mozzarella semidescremado', category: 'Lácteos', caloriesPer100g: 254, proteinPer100g: 24.3, carbsPer100g: 2.8, fatsPer100g: 15.9, sourceLabel: 'Base Verificada' },
  { id: 'gf_cuajada_fresca', name: 'Cuajada fresca', category: 'Lácteos', caloriesPer100g: 198, proteinPer100g: 14.5, carbsPer100g: 3.2, fatsPer100g: 14.0, sourceLabel: 'ICBF Colombia' },
  { id: 'gf_yogur_griego', name: 'Yogur griego natural sin azúcar', category: 'Lácteos', caloriesPer100g: 59, proteinPer100g: 10.2, carbsPer100g: 3.6, fatsPer100g: 0.4, sourceLabel: 'Base Verificada' },

  // === FRUTAS Y VERDURAS (15) ===
  { id: 'gf_banano', name: 'Banano / Plátano dulce fresco', category: 'Frutas y Verduras', caloriesPer100g: 89, proteinPer100g: 1.1, carbsPer100g: 22.8, fatsPer100g: 0.3, sourceLabel: 'Base Verificada' },
  { id: 'gf_manzana_roja', name: 'Manzana roja con cáscara', category: 'Frutas y Verduras', caloriesPer100g: 52, proteinPer100g: 0.3, carbsPer100g: 13.8, fatsPer100g: 0.2, sourceLabel: 'Base Verificada' },
  { id: 'gf_papaya', name: 'Papaya fresca', category: 'Frutas y Verduras', caloriesPer100g: 43, proteinPer100g: 0.5, carbsPer100g: 10.8, fatsPer100g: 0.3, sourceLabel: 'ICBF Colombia' },
  { id: 'gf_mango_tommy', name: 'Mango fresco', category: 'Frutas y Verduras', caloriesPer100g: 60, proteinPer100g: 0.8, carbsPer100g: 15.0, fatsPer100g: 0.4, sourceLabel: 'Base Verificada' },
  { id: 'gf_pina_fresca', name: 'Piña fresca', category: 'Frutas y Verduras', caloriesPer100g: 50, proteinPer100g: 0.5, carbsPer100g: 13.1, fatsPer100g: 0.1, sourceLabel: 'Base Verificada' },
  { id: 'gf_fresas', name: 'Fresas frescas', category: 'Frutas y Verduras', caloriesPer100g: 32, proteinPer100g: 0.7, carbsPer100g: 7.7, fatsPer100g: 0.3, sourceLabel: 'Base Verificada' },
  { id: 'gf_naranja', name: 'Naranja fresca', category: 'Frutas y Verduras', caloriesPer100g: 47, proteinPer100g: 0.9, carbsPer100g: 11.8, fatsPer100g: 0.1, sourceLabel: 'Base Verificada' },
  { id: 'gf_zanahoria', name: 'Zanahoria fresca', category: 'Frutas y Verduras', caloriesPer100g: 41, proteinPer100g: 0.9, carbsPer100g: 9.6, fatsPer100g: 0.2, sourceLabel: 'Base Verificada' },
  { id: 'gf_ahuyama', name: 'Ahuyama / Calabaza cocida', category: 'Frutas y Verduras', caloriesPer100g: 26, proteinPer100g: 1.0, carbsPer100g: 6.5, fatsPer100g: 0.1, sourceLabel: 'ICBF Colombia' },
  { id: 'gf_espinaca', name: 'Espinaca fresca', category: 'Frutas y Verduras', caloriesPer100g: 23, proteinPer100g: 2.9, carbsPer100g: 3.6, fatsPer100g: 0.4, sourceLabel: 'Base Verificada' },
  { id: 'gf_brocoli', name: 'Brócoli al vapor / fresco', category: 'Frutas y Verduras', caloriesPer100g: 34, proteinPer100g: 2.8, carbsPer100g: 6.6, fatsPer100g: 0.4, sourceLabel: 'Base Verificada' },
  { id: 'gf_tomate_chonto', name: 'Tomate chonto / rojo fresco', category: 'Frutas y Verduras', caloriesPer100g: 18, proteinPer100g: 0.9, carbsPer100g: 3.9, fatsPer100g: 0.2, sourceLabel: 'ICBF Colombia' },
  { id: 'gf_cebolla_cabezona', name: 'Cebolla cabezona blanca/roja', category: 'Frutas y Verduras', caloriesPer100g: 40, proteinPer100g: 1.1, carbsPer100g: 9.3, fatsPer100g: 0.1, sourceLabel: 'Base Verificada' },
  { id: 'gf_pepino', name: 'Pepino cohombro con cáscara', category: 'Frutas y Verduras', caloriesPer100g: 15, proteinPer100g: 0.7, carbsPer100g: 3.6, fatsPer100g: 0.1, sourceLabel: 'Base Verificada' },
  { id: 'gf_habichuela', name: 'Habichuela / Ejote verde cocido', category: 'Frutas y Verduras', caloriesPer100g: 35, proteinPer100g: 1.9, carbsPer100g: 7.9, fatsPer100g: 0.3, sourceLabel: 'ICBF Colombia' },

  // === OTROS (3) ===
  { id: 'gf_cafe_negro', name: 'Café negro preparado (sin azúcar)', category: 'Otros', caloriesPer100g: 2, proteinPer100g: 0.1, carbsPer100g: 0, fatsPer100g: 0, sourceLabel: 'Base Verificada' },
  { id: 'gf_miel_abejas', name: 'Miel de abejas pura', category: 'Otros', caloriesPer100g: 304, proteinPer100g: 0.3, carbsPer100g: 82.4, fatsPer100g: 0, sourceLabel: 'Base Verificada' },
  { id: 'gf_cacao_puro', name: 'Cacao en polvo sin azúcar', category: 'Otros', caloriesPer100g: 228, proteinPer100g: 19.6, carbsPer100g: 57.9, fatsPer100g: 13.7, sourceLabel: 'Base Verificada' },
];

// In-memory store fallback when DATABASE_URL is absent (unit tests / offline sandboxes)
let inMemorySeeded = false;
const inMemoryGlobalFoods = new Map<string, GlobalFoodRecord>();

function ensureInMemorySeeded(): void {
  if (inMemorySeeded) return;
  const nowIso = new Date().toISOString();
  for (const item of SEED_GLOBAL_FOODS) {
    inMemoryGlobalFoods.set(item.id, { ...item, createdAt: nowIso });
  }
  inMemorySeeded = true;
}

export function resetGlobalFoodsMemoryForTests(): void {
  inMemoryGlobalFoods.clear();
  inMemorySeeded = false;
}

function mapPgRowToGlobalFood(row: Record<string, any>): GlobalFoodRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    category: normalizeCategoryValue(row.category),
    caloriesPer100g: roundMacro(Number(row.calories_per_100g) || 0, 1),
    proteinPer100g: roundMacro(Number(row.protein_per_100g) || 0, 1),
    carbsPer100g: roundMacro(Number(row.carbs_per_100g) || 0, 1),
    fatsPer100g: roundMacro(Number(row.fats_per_100g) || 0, 1),
    sourceLabel:
      typeof row.source_label === 'string' && row.source_label.trim()
        ? row.source_label.trim()
        : 'Base Verificada',
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : typeof row.created_at === 'string'
          ? row.created_at
          : new Date().toISOString(),
  };
}

export function generateGlobalFoodId(): string {
  return `gf_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

export async function seedGlobalFoodsIfEmpty(): Promise<{ seeded: boolean; count: number }> {
  if (!isDatabaseConfigured()) {
    ensureInMemorySeeded();
    return { seeded: true, count: inMemoryGlobalFoods.size };
  }

  const countRes = await query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM global_foods;');
  const existingCount = Number(countRes.rows[0]?.cnt ?? 0);
  if (existingCount > 0) {
    return { seeded: false, count: existingCount };
  }

  await withTransaction(async client => {
    const recheck = await client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM global_foods;');
    if (Number(recheck.rows[0]?.cnt ?? 0) > 0) {
      return;
    }

    for (const item of SEED_GLOBAL_FOODS) {
      await client.query(
        `INSERT INTO global_foods (
          id, name, category, calories_per_100g, protein_per_100g, carbs_per_100g, fats_per_100g, source_label, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
        ON CONFLICT (id) DO NOTHING;`,
        [
          item.id,
          item.name,
          item.category,
          item.caloriesPer100g,
          item.proteinPer100g,
          item.carbsPer100g,
          item.fatsPer100g,
          item.sourceLabel,
        ]
      );
    }
  });

  console.log(
    JSON.stringify({
      event: 'VIGORCORE_GLOBAL_FOODS_SEEDED',
      count: SEED_GLOBAL_FOODS.length,
    })
  );

  return { seeded: true, count: SEED_GLOBAL_FOODS.length };
}

export async function listGlobalFoods(): Promise<GlobalFoodRecord[]> {
  if (!isDatabaseConfigured()) {
    ensureInMemorySeeded();
    return Array.from(inMemoryGlobalFoods.values()).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  const res = await query<Record<string, any>>(
    `SELECT id, name, category, calories_per_100g, protein_per_100g, carbs_per_100g, fats_per_100g, source_label, created_at
     FROM global_foods
     ORDER BY name ASC;`
  );
  return res.rows.map(mapPgRowToGlobalFood);
}

export async function getGlobalFoodById(id: string): Promise<GlobalFoodRecord | null> {
  if (!isDatabaseConfigured()) {
    ensureInMemorySeeded();
    return inMemoryGlobalFoods.get(id) ?? null;
  }

  const res = await query<Record<string, any>>(
    `SELECT id, name, category, calories_per_100g, protein_per_100g, carbs_per_100g, fats_per_100g, source_label, created_at
     FROM global_foods
     WHERE id = $1
     LIMIT 1;`,
    [id]
  );
  if (res.rows.length === 0) return null;
  return mapPgRowToGlobalFood(res.rows[0]);
}

export async function createGlobalFood(input: GlobalFoodWriteInput): Promise<GlobalFoodRecord> {
  const id = input.id && input.id.trim() ? input.id.trim() : generateGlobalFoodId();
  const name = input.name.trim();
  const category = normalizeCategoryValue(input.category);
  const caloriesPer100g = roundMacro(input.caloriesPer100g, 1);
  const proteinPer100g = roundMacro(input.proteinPer100g, 1);
  const carbsPer100g = roundMacro(input.carbsPer100g, 1);
  const fatsPer100g = roundMacro(input.fatsPer100g, 1);
  const sourceLabel = (input.sourceLabel || 'Base Verificada').trim().slice(0, 80) || 'Base Verificada';
  const createdAt = new Date().toISOString();

  if (!isDatabaseConfigured()) {
    ensureInMemorySeeded();
    const record: GlobalFoodRecord = {
      id,
      name,
      category,
      caloriesPer100g,
      proteinPer100g,
      carbsPer100g,
      fatsPer100g,
      sourceLabel,
      createdAt,
    };
    inMemoryGlobalFoods.set(id, record);
    return record;
  }

  const res = await query<Record<string, any>>(
    `INSERT INTO global_foods (
      id, name, category, calories_per_100g, protein_per_100g, carbs_per_100g, fats_per_100g, source_label, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
    RETURNING id, name, category, calories_per_100g, protein_per_100g, carbs_per_100g, fats_per_100g, source_label, created_at;`,
    [id, name, category, caloriesPer100g, proteinPer100g, carbsPer100g, fatsPer100g, sourceLabel]
  );
  return mapPgRowToGlobalFood(res.rows[0]);
}

export async function updateGlobalFood(
  id: string,
  input: GlobalFoodWriteInput
): Promise<GlobalFoodRecord | null> {
  const name = input.name.trim();
  const category = normalizeCategoryValue(input.category);
  const caloriesPer100g = roundMacro(input.caloriesPer100g, 1);
  const proteinPer100g = roundMacro(input.proteinPer100g, 1);
  const carbsPer100g = roundMacro(input.carbsPer100g, 1);
  const fatsPer100g = roundMacro(input.fatsPer100g, 1);
  const sourceLabel = (input.sourceLabel || 'Base Verificada').trim().slice(0, 80) || 'Base Verificada';

  if (!isDatabaseConfigured()) {
    ensureInMemorySeeded();
    const existing = inMemoryGlobalFoods.get(id);
    if (!existing) return null;
    const updated: GlobalFoodRecord = {
      ...existing,
      name,
      category,
      caloriesPer100g,
      proteinPer100g,
      carbsPer100g,
      fatsPer100g,
      sourceLabel,
    };
    inMemoryGlobalFoods.set(id, updated);
    return updated;
  }

  const res = await query<Record<string, any>>(
    `UPDATE global_foods
     SET name = $2,
         category = $3,
         calories_per_100g = $4,
         protein_per_100g = $5,
         carbs_per_100g = $6,
         fats_per_100g = $7,
         source_label = $8
     WHERE id = $1
     RETURNING id, name, category, calories_per_100g, protein_per_100g, carbs_per_100g, fats_per_100g, source_label, created_at;`,
    [id, name, category, caloriesPer100g, proteinPer100g, carbsPer100g, fatsPer100g, sourceLabel]
  );
  if (res.rows.length === 0) return null;
  return mapPgRowToGlobalFood(res.rows[0]);
}

export async function deleteGlobalFood(id: string): Promise<boolean> {
  if (!isDatabaseConfigured()) {
    ensureInMemorySeeded();
    return inMemoryGlobalFoods.delete(id);
  }

  const res = await query<{ id: string }>(
    'DELETE FROM global_foods WHERE id = $1 RETURNING id;',
    [id]
  );
  return res.rows.length > 0;
}

export async function bulkImportGlobalFoods(
  items: GlobalFoodWriteInput[]
): Promise<{ insertedCount: number; updatedCount: number; items: GlobalFoodRecord[] }> {
  if (!isDatabaseConfigured()) {
    ensureInMemorySeeded();
    let insertedCount = 0;
    let updatedCount = 0;
    const results: GlobalFoodRecord[] = [];
    for (const raw of items) {
      const id = raw.id && raw.id.trim() ? raw.id.trim() : generateGlobalFoodId();
      const existed = inMemoryGlobalFoods.has(id);
      const record = await createGlobalFood({ ...raw, id });
      if (existed) updatedCount++;
      else insertedCount++;
      results.push(record);
    }
    return { insertedCount, updatedCount, items: results };
  }

  let insertedCount = 0;
  let updatedCount = 0;
  const results: GlobalFoodRecord[] = [];

  await withTransaction(async client => {
    for (const raw of items) {
      const id = raw.id && raw.id.trim() ? raw.id.trim() : generateGlobalFoodId();
      const name = raw.name.trim();
      const category = normalizeCategoryValue(raw.category);
      const caloriesPer100g = roundMacro(raw.caloriesPer100g, 1);
      const proteinPer100g = roundMacro(raw.proteinPer100g, 1);
      const carbsPer100g = roundMacro(raw.carbsPer100g, 1);
      const fatsPer100g = roundMacro(raw.fatsPer100g, 1);
      const sourceLabel =
        (raw.sourceLabel || 'Base Verificada').trim().slice(0, 80) || 'Base Verificada';

      const existed = await client.query<{ id: string }>(
        'SELECT id FROM global_foods WHERE id = $1 LIMIT 1;',
        [id]
      );
      if (existed.rows.length > 0) {
        updatedCount++;
      } else {
        insertedCount++;
      }

      const upserted = await client.query<Record<string, any>>(
        `INSERT INTO global_foods (
          id, name, category, calories_per_100g, protein_per_100g, carbs_per_100g, fats_per_100g, source_label, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          category = EXCLUDED.category,
          calories_per_100g = EXCLUDED.calories_per_100g,
          protein_per_100g = EXCLUDED.protein_per_100g,
          carbs_per_100g = EXCLUDED.carbs_per_100g,
          fats_per_100g = EXCLUDED.fats_per_100g,
          source_label = EXCLUDED.source_label
        RETURNING id, name, category, calories_per_100g, protein_per_100g, carbs_per_100g, fats_per_100g, source_label, created_at;`,
        [id, name, category, caloriesPer100g, proteinPer100g, carbsPer100g, fatsPer100g, sourceLabel]
      );
      results.push(mapPgRowToGlobalFood(upserted.rows[0]));
    }
  });

  return { insertedCount, updatedCount, items: results };
}
