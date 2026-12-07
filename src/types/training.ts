/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Taxonomía Oficial de Subgrupos Musculares y Normalización Retrocompatible
 */

export type MuscleSubgroup =
  // Tren Inferior
  | 'cuadriceps'
  | 'isquiosurales'
  | 'gluteos'
  | 'pantorrillas'
  | 'aductores_abductores'
  // Empuje Superior
  | 'pectoral'
  | 'deltoide_anterior'
  | 'deltoide_lateral'
  | 'triceps'
  // Tracción Superior
  | 'dorsal_ancho'
  | 'espalda_alta_trapecio'
  | 'deltoide_posterior'
  | 'biceps'
  | 'antebrazos'
  // Zona Media
  | 'core_abdomen';

export type LegacyMuscleGroup =
  | 'pecho'
  | 'espalda'
  | 'hombros'
  | 'isquios'
  | 'gemelos'
  | 'core'
  | 'cuerpo_completo';

export type MuscleGroup = MuscleSubgroup | LegacyMuscleGroup;

export type MuscleMacroRegion =
  | 'tren_inferior'
  | 'empuje_superior'
  | 'traccion_superior'
  | 'zona_media';

export type MuscleFilterCategory =
  | 'tren_inferior'
  | 'pecho'
  | 'espalda'
  | 'hombros'
  | 'brazos'
  | 'core';

export interface MuscleSubgroupMeta {
  id: MuscleSubgroup;
  label: string;
  shortLabel: string;
  macroRegion: MuscleMacroRegion;
  macroRegionLabel: string;
  macroFilter: MuscleFilterCategory;
  macroFilterLabel: string;
  isLowerBody: boolean;
  /** Referencia orientativa semanal para volumen hipertrófico (series efectivas/semana) */
  recommendedMinWeeklySets: number;
  recommendedMaxWeeklySets: number;
}

export const MUSCLE_SUBGROUP_ORDER: readonly MuscleSubgroup[] = [
  'cuadriceps',
  'isquiosurales',
  'gluteos',
  'pantorrillas',
  'aductores_abductores',
  'pectoral',
  'deltoide_anterior',
  'deltoide_lateral',
  'triceps',
  'dorsal_ancho',
  'espalda_alta_trapecio',
  'deltoide_posterior',
  'biceps',
  'antebrazos',
  'core_abdomen',
] as const;

export const MUSCLE_SUBGROUP_META: Record<MuscleSubgroup, MuscleSubgroupMeta> = {
  cuadriceps: {
    id: 'cuadriceps',
    label: 'Cuádriceps',
    shortLabel: 'Cuádriceps',
    macroRegion: 'tren_inferior',
    macroRegionLabel: 'Tren Inferior',
    macroFilter: 'tren_inferior',
    macroFilterLabel: 'Tren Inferior',
    isLowerBody: true,
    recommendedMinWeeklySets: 8,
    recommendedMaxWeeklySets: 18,
  },
  isquiosurales: {
    id: 'isquiosurales',
    label: 'Isquiosurales',
    shortLabel: 'Isquiosurales',
    macroRegion: 'tren_inferior',
    macroRegionLabel: 'Tren Inferior',
    macroFilter: 'tren_inferior',
    macroFilterLabel: 'Tren Inferior',
    isLowerBody: true,
    recommendedMinWeeklySets: 6,
    recommendedMaxWeeklySets: 14,
  },
  gluteos: {
    id: 'gluteos',
    label: 'Glúteos',
    shortLabel: 'Glúteos',
    macroRegion: 'tren_inferior',
    macroRegionLabel: 'Tren Inferior',
    macroFilter: 'tren_inferior',
    macroFilterLabel: 'Tren Inferior',
    isLowerBody: true,
    recommendedMinWeeklySets: 6,
    recommendedMaxWeeklySets: 16,
  },
  pantorrillas: {
    id: 'pantorrillas',
    label: 'Pantorrillas',
    shortLabel: 'Pantorrillas',
    macroRegion: 'tren_inferior',
    macroRegionLabel: 'Tren Inferior',
    macroFilter: 'tren_inferior',
    macroFilterLabel: 'Tren Inferior',
    isLowerBody: true,
    recommendedMinWeeklySets: 6,
    recommendedMaxWeeklySets: 14,
  },
  aductores_abductores: {
    id: 'aductores_abductores',
    label: 'Aductores / Abductores',
    shortLabel: 'Aductores / Abd.',
    macroRegion: 'tren_inferior',
    macroRegionLabel: 'Tren Inferior',
    macroFilter: 'tren_inferior',
    macroFilterLabel: 'Tren Inferior',
    isLowerBody: true,
    recommendedMinWeeklySets: 4,
    recommendedMaxWeeklySets: 10,
  },
  pectoral: {
    id: 'pectoral',
    label: 'Pectoral',
    shortLabel: 'Pectoral',
    macroRegion: 'empuje_superior',
    macroRegionLabel: 'Empuje Superior',
    macroFilter: 'pecho',
    macroFilterLabel: 'Pecho',
    isLowerBody: false,
    recommendedMinWeeklySets: 8,
    recommendedMaxWeeklySets: 18,
  },
  deltoide_anterior: {
    id: 'deltoide_anterior',
    label: 'Deltoide Anterior',
    shortLabel: 'Delt. Anterior',
    macroRegion: 'empuje_superior',
    macroRegionLabel: 'Empuje Superior',
    macroFilter: 'hombros',
    macroFilterLabel: 'Hombros',
    isLowerBody: false,
    recommendedMinWeeklySets: 4,
    recommendedMaxWeeklySets: 12,
  },
  deltoide_lateral: {
    id: 'deltoide_lateral',
    label: 'Deltoide Lateral',
    shortLabel: 'Delt. Lateral',
    macroRegion: 'empuje_superior',
    macroRegionLabel: 'Empuje Superior',
    macroFilter: 'hombros',
    macroFilterLabel: 'Hombros',
    isLowerBody: false,
    recommendedMinWeeklySets: 8,
    recommendedMaxWeeklySets: 18,
  },
  triceps: {
    id: 'triceps',
    label: 'Tríceps',
    shortLabel: 'Tríceps',
    macroRegion: 'empuje_superior',
    macroRegionLabel: 'Empuje Superior',
    macroFilter: 'brazos',
    macroFilterLabel: 'Brazos',
    isLowerBody: false,
    recommendedMinWeeklySets: 6,
    recommendedMaxWeeklySets: 14,
  },
  dorsal_ancho: {
    id: 'dorsal_ancho',
    label: 'Dorsal Ancho',
    shortLabel: 'Dorsal Ancho',
    macroRegion: 'traccion_superior',
    macroRegionLabel: 'Tracción Superior',
    macroFilter: 'espalda',
    macroFilterLabel: 'Espalda',
    isLowerBody: false,
    recommendedMinWeeklySets: 8,
    recommendedMaxWeeklySets: 18,
  },
  espalda_alta_trapecio: {
    id: 'espalda_alta_trapecio',
    label: 'Espalda Alta / Trapecio',
    shortLabel: 'Espalda Alta',
    macroRegion: 'traccion_superior',
    macroRegionLabel: 'Tracción Superior',
    macroFilter: 'espalda',
    macroFilterLabel: 'Espalda',
    isLowerBody: false,
    recommendedMinWeeklySets: 6,
    recommendedMaxWeeklySets: 14,
  },
  deltoide_posterior: {
    id: 'deltoide_posterior',
    label: 'Deltoide Posterior',
    shortLabel: 'Delt. Posterior',
    macroRegion: 'traccion_superior',
    macroRegionLabel: 'Tracción Superior',
    macroFilter: 'hombros',
    macroFilterLabel: 'Hombros',
    isLowerBody: false,
    recommendedMinWeeklySets: 6,
    recommendedMaxWeeklySets: 14,
  },
  biceps: {
    id: 'biceps',
    label: 'Bíceps',
    shortLabel: 'Bíceps',
    macroRegion: 'traccion_superior',
    macroRegionLabel: 'Tracción Superior',
    macroFilter: 'brazos',
    macroFilterLabel: 'Brazos',
    isLowerBody: false,
    recommendedMinWeeklySets: 6,
    recommendedMaxWeeklySets: 14,
  },
  antebrazos: {
    id: 'antebrazos',
    label: 'Antebrazos',
    shortLabel: 'Antebrazos',
    macroRegion: 'traccion_superior',
    macroRegionLabel: 'Tracción Superior',
    macroFilter: 'brazos',
    macroFilterLabel: 'Brazos',
    isLowerBody: false,
    recommendedMinWeeklySets: 4,
    recommendedMaxWeeklySets: 10,
  },
  core_abdomen: {
    id: 'core_abdomen',
    label: 'Core / Abdomen',
    shortLabel: 'Core',
    macroRegion: 'zona_media',
    macroRegionLabel: 'Zona Media',
    macroFilter: 'core',
    macroFilterLabel: 'Core',
    isLowerBody: false,
    recommendedMinWeeklySets: 4,
    recommendedMaxWeeklySets: 12,
  },
};

export const MACRO_REGION_ORDER: readonly MuscleMacroRegion[] = [
  'tren_inferior',
  'empuje_superior',
  'traccion_superior',
  'zona_media',
] as const;

export const MACRO_REGION_META: Record<
  MuscleMacroRegion,
  { id: MuscleMacroRegion; label: string; subgroups: MuscleSubgroup[] }
> = {
  tren_inferior: {
    id: 'tren_inferior',
    label: 'Tren Inferior',
    subgroups: ['cuadriceps', 'isquiosurales', 'gluteos', 'pantorrillas', 'aductores_abductores'],
  },
  empuje_superior: {
    id: 'empuje_superior',
    label: 'Empuje Superior',
    subgroups: ['pectoral', 'deltoide_anterior', 'deltoide_lateral', 'triceps'],
  },
  traccion_superior: {
    id: 'traccion_superior',
    label: 'Tracción Superior',
    subgroups: ['dorsal_ancho', 'espalda_alta_trapecio', 'deltoide_posterior', 'biceps', 'antebrazos'],
  },
  zona_media: {
    id: 'zona_media',
    label: 'Zona Media',
    subgroups: ['core_abdomen'],
  },
};

export const MACRO_FILTER_ORDER: readonly MuscleFilterCategory[] = [
  'tren_inferior',
  'pecho',
  'espalda',
  'hombros',
  'brazos',
  'core',
] as const;

export const MACRO_FILTER_META: Record<
  MuscleFilterCategory,
  { id: MuscleFilterCategory; label: string; subgroups: MuscleSubgroup[] }
> = {
  tren_inferior: {
    id: 'tren_inferior',
    label: 'Tren Inferior',
    subgroups: ['cuadriceps', 'isquiosurales', 'gluteos', 'pantorrillas', 'aductores_abductores'],
  },
  pecho: {
    id: 'pecho',
    label: 'Pecho',
    subgroups: ['pectoral'],
  },
  espalda: {
    id: 'espalda',
    label: 'Espalda',
    subgroups: ['dorsal_ancho', 'espalda_alta_trapecio'],
  },
  hombros: {
    id: 'hombros',
    label: 'Hombros',
    subgroups: ['deltoide_anterior', 'deltoide_lateral', 'deltoide_posterior'],
  },
  brazos: {
    id: 'brazos',
    label: 'Brazos',
    subgroups: ['biceps', 'triceps', 'antebrazos'],
  },
  core: {
    id: 'core',
    label: 'Core',
    subgroups: ['core_abdomen'],
  },
};

export const MUSCLE_SUBGROUP_LABELS: Record<MuscleSubgroup, string> = {
  cuadriceps: MUSCLE_SUBGROUP_META.cuadriceps.label,
  isquiosurales: MUSCLE_SUBGROUP_META.isquiosurales.label,
  gluteos: MUSCLE_SUBGROUP_META.gluteos.label,
  pantorrillas: MUSCLE_SUBGROUP_META.pantorrillas.label,
  aductores_abductores: MUSCLE_SUBGROUP_META.aductores_abductores.label,
  pectoral: MUSCLE_SUBGROUP_META.pectoral.label,
  deltoide_anterior: MUSCLE_SUBGROUP_META.deltoide_anterior.label,
  deltoide_lateral: MUSCLE_SUBGROUP_META.deltoide_lateral.label,
  triceps: MUSCLE_SUBGROUP_META.triceps.label,
  dorsal_ancho: MUSCLE_SUBGROUP_META.dorsal_ancho.label,
  espalda_alta_trapecio: MUSCLE_SUBGROUP_META.espalda_alta_trapecio.label,
  deltoide_posterior: MUSCLE_SUBGROUP_META.deltoide_posterior.label,
  biceps: MUSCLE_SUBGROUP_META.biceps.label,
  antebrazos: MUSCLE_SUBGROUP_META.antebrazos.label,
  core_abdomen: MUSCLE_SUBGROUP_META.core_abdomen.label,
};

export const MUSCLE_GROUP_LABELS: Record<MuscleGroup, string> = {
  ...MUSCLE_SUBGROUP_LABELS,
  pecho: 'Pectoral',
  espalda: 'Dorsal Ancho',
  hombros: 'Deltoide Lateral',
  isquios: 'Isquiosurales',
  gemelos: 'Pantorrillas',
  core: 'Core / Abdomen',
  cuerpo_completo: 'Cuerpo Completo',
};

const CANONICAL_SET = new Set<string>(MUSCLE_SUBGROUP_ORDER);

function cleanAscii(value?: string | null): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const DIRECT_SUBGROUP_ALIASES: Record<string, MuscleSubgroup> = {
  cuadriceps: 'cuadriceps',
  'cuadriceps / pierna': 'cuadriceps',
  'cuadriceps/pierna': 'cuadriceps',
  quads: 'cuadriceps',
  quadriceps: 'cuadriceps',
  isquiosurales: 'isquiosurales',
  isquios: 'isquiosurales',
  isquiotibiales: 'isquiosurales',
  femorales: 'isquiosurales',
  femoral: 'isquiosurales',
  hamstrings: 'isquiosurales',
  gluteos: 'gluteos',
  gluteo: 'gluteos',
  glutes: 'gluteos',
  pantorrillas: 'pantorrillas',
  pantorrilla: 'pantorrillas',
  gemelos: 'pantorrillas',
  gemelo: 'pantorrillas',
  soleo: 'pantorrillas',
  calves: 'pantorrillas',
  aductores_abductores: 'aductores_abductores',
  'aductores / abductores': 'aductores_abductores',
  'aductores/abductores': 'aductores_abductores',
  aductores: 'aductores_abductores',
  abductores: 'aductores_abductores',
  pectoral: 'pectoral',
  pectorales: 'pectoral',
  pecho: 'pectoral',
  chest: 'pectoral',
  deltoide_anterior: 'deltoide_anterior',
  'deltoide anterior': 'deltoide_anterior',
  'hombro anterior': 'deltoide_anterior',
  'front delt': 'deltoide_anterior',
  deltoide_lateral: 'deltoide_lateral',
  'deltoide lateral': 'deltoide_lateral',
  'deltoide medio': 'deltoide_lateral',
  'hombro lateral': 'deltoide_lateral',
  'lateral delt': 'deltoide_lateral',
  triceps: 'triceps',
  dorsal_ancho: 'dorsal_ancho',
  'dorsal ancho': 'dorsal_ancho',
  dorsal: 'dorsal_ancho',
  dorsales: 'dorsal_ancho',
  lats: 'dorsal_ancho',
  espalda_alta_trapecio: 'espalda_alta_trapecio',
  'espalda alta / trapecio': 'espalda_alta_trapecio',
  'espalda alta': 'espalda_alta_trapecio',
  trapecio: 'espalda_alta_trapecio',
  romboides: 'espalda_alta_trapecio',
  'upper back': 'espalda_alta_trapecio',
  deltoide_posterior: 'deltoide_posterior',
  'deltoide posterior': 'deltoide_posterior',
  'deltoide trasero': 'deltoide_posterior',
  'hombro posterior': 'deltoide_posterior',
  'rear delt': 'deltoide_posterior',
  biceps: 'biceps',
  antebrazos: 'antebrazos',
  antebrazo: 'antebrazos',
  forearms: 'antebrazos',
  core_abdomen: 'core_abdomen',
  'core / abdomen': 'core_abdomen',
  core: 'core_abdomen',
  abdomen: 'core_abdomen',
  abdominales: 'core_abdomen',
  abs: 'core_abdomen',
};

function inferSubgroupFromExerciseName(exerciseName?: string | null): MuscleSubgroup | null {
  const n = cleanAscii(exerciseName);
  if (!n) return null;

  // Tren inferior específico primero
  if (n.includes('gemelo') || n.includes('pantorrilla') || n.includes('soleo') || n.includes('talon') || n.includes('calf')) {
    return 'pantorrillas';
  }
  if (n.includes('aductor') || n.includes('abductor')) {
    return 'aductores_abductores';
  }
  if (
    n.includes('hip thrust') ||
    n.includes('empuje de cadera') ||
    n.includes('gluteo') ||
    n.includes('glute') ||
    n.includes('puente') ||
    n.includes('patada en polea') ||
    n.includes('kettlebell swing') ||
    n.includes('swing')
  ) {
    return 'gluteos';
  }
  if (
    n.includes('rumano') ||
    n.includes('isquio') ||
    n.includes('femoral') ||
    n.includes('curl de pierna') ||
    n.includes('leg curl') ||
    n.includes('peso muerto') ||
    n.includes('deadlift') ||
    n.includes('buenos dias') ||
    n.includes('good morning') ||
    n.includes('nordic')
  ) {
    return 'isquiosurales';
  }
  if (
    n.includes('sentadilla') ||
    n.includes('squat') ||
    n.includes('prensa') ||
    n.includes('leg press') ||
    n.includes('bulgara') ||
    n.includes('zancada') ||
    n.includes('lunge') ||
    n.includes('extension de cuadriceps') ||
    n.includes('leg extension') ||
    n.includes('cuadriceps') ||
    n.includes('hack')
  ) {
    return 'cuadriceps';
  }

  // Tracción superior (hombro posterior / espalda alta / dorsal / antebrazo / bíceps)
  if (
    n.includes('face pull') ||
    n.includes('pajaro') ||
    n.includes('deltoide posterior') ||
    n.includes('rear delt') ||
    n.includes('reverse fly')
  ) {
    return 'deltoide_posterior';
  }
  if (
    n.includes('encogimiento') ||
    n.includes('trapecio') ||
    n.includes('shrug') ||
    n.includes('pendlay') ||
    n.includes('barra t') ||
    n.includes('t-bar') ||
    n.includes('romboide') ||
    n.includes('espalda alta')
  ) {
    return 'espalda_alta_trapecio';
  }
  if (
    n.includes('jalon') ||
    n.includes('dominada') ||
    n.includes('pull-up') ||
    n.includes('pull up') ||
    n.includes('chin up') ||
    n.includes('lat pulldown') ||
    n.includes('pullover') ||
    n.includes('remo')
  ) {
    return 'dorsal_ancho';
  }
  if (n.includes('antebrazo') || n.includes('muneca') || n.includes('wrist') || n.includes('granjero') || n.includes('farmer') || n.includes('agarre')) {
    return 'antebrazos';
  }
  if (n.includes('biceps') || n.includes('curl')) {
    return 'biceps';
  }

  // Empuje superior
  if (n.includes('lateral') || n.includes('elevaciones laterales') || n.includes('elevacion lateral')) {
    return 'deltoide_lateral';
  }
  if (
    n.includes('press militar') ||
    n.includes('press de hombro') ||
    n.includes('press de hombros') ||
    n.includes('overhead press') ||
    n.includes('shoulder press') ||
    n.includes('press arnold') ||
    n.includes('elevaciones frontales') ||
    n.includes('front raise')
  ) {
    return 'deltoide_anterior';
  }
  if (
    n.includes('triceps') ||
    n.includes('press frances') ||
    n.includes('rompecraneos') ||
    n.includes('skullcrusher') ||
    n.includes('extension en polea') ||
    n.includes('extension de triceps') ||
    n.includes('pushdown') ||
    n.includes('copa')
  ) {
    return 'triceps';
  }
  if (
    n.includes('pecho') ||
    n.includes('pectoral') ||
    n.includes('banca') ||
    n.includes('bench') ||
    n.includes('aperturas') ||
    n.includes('cruce en polea') ||
    n.includes('cruce de polea') ||
    n.includes('pec deck') ||
    n.includes('fondos') ||
    n.includes('flexiones') ||
    n.includes('push up')
  ) {
    return 'pectoral';
  }

  // Core / Abdomen
  if (
    n.includes('plancha') ||
    n.includes('plank') ||
    n.includes('crunch') ||
    n.includes('rueda abdominal') ||
    n.includes('ab wheel') ||
    n.includes('elevacion de piernas') ||
    n.includes('leg raise') ||
    n.includes('pallof') ||
    n.includes('abdomen') ||
    n.includes('abdominal') ||
    n.includes('core')
  ) {
    return 'core_abdomen';
  }

  return null;
}

/**
 * Normaliza cualquier grupo muscular histórico o genérico ("Pierna", "Espalda", "Hombros",
 * "Brazos", "pecho", "isquios", "gemelos", "cuerpo_completo") hacia el subgrupo oficial
 * específico de VigorCore, combinando alias directos y heurística sobre el nombre del ejercicio.
 */
export function normalizeMuscleSubgroup(
  rawGroup?: string | null,
  exerciseName?: string | null
): MuscleSubgroup {
  const cleaned = cleanAscii(rawGroup);

  // Si ya es un subgrupo canónico específico exacto, respetarlo (salvo que venga vacío/genérico)
  if (CANONICAL_SET.has(cleaned)) {
    return cleaned as MuscleSubgroup;
  }

  const directAlias = DIRECT_SUBGROUP_ALIASES[cleaned];
  if (directAlias) {
    return directAlias;
  }

  // Para grupos genéricos históricos ("Pierna", "Espalda", "Hombros", "Brazos", "cuerpo_completo", "general", "")
  // intentamos primero desambiguar con el nombre del ejercicio.
  const inferred = inferSubgroupFromExerciseName(exerciseName);
  if (inferred) {
    return inferred;
  }

  if (cleaned === 'pierna' || cleaned === 'piernas' || cleaned === 'tren inferior' || cleaned === 'legs' || cleaned === 'cuerpo_completo' || cleaned === 'full body') {
    return 'cuadriceps';
  }
  if (cleaned === 'espalda' || cleaned === 'back') {
    return 'dorsal_ancho';
  }
  if (cleaned === 'hombros' || cleaned === 'hombro' || cleaned === 'shoulders' || cleaned === 'deltoides') {
    return 'deltoide_lateral';
  }
  if (cleaned === 'brazos' || cleaned === 'brazo' || cleaned === 'arms') {
    return 'biceps';
  }

  return 'core_abdomen';
}

export function isMuscleSubgroup(value?: string | null): value is MuscleSubgroup {
  return Boolean(value && CANONICAL_SET.has(value));
}

export function isLowerBodySubgroup(rawGroup?: string | null, exerciseName?: string | null): boolean {
  const subgroup = normalizeMuscleSubgroup(rawGroup, exerciseName);
  return MUSCLE_SUBGROUP_META[subgroup].isLowerBody;
}

export function getMacroRegionForSubgroup(
  rawGroup?: string | null,
  exerciseName?: string | null
): MuscleMacroRegion {
  const subgroup = normalizeMuscleSubgroup(rawGroup, exerciseName);
  return MUSCLE_SUBGROUP_META[subgroup].macroRegion;
}

export function getMacroFilterForSubgroup(
  rawGroup?: string | null,
  exerciseName?: string | null
): MuscleFilterCategory {
  const subgroup = normalizeMuscleSubgroup(rawGroup, exerciseName);
  return MUSCLE_SUBGROUP_META[subgroup].macroFilter;
}

export function formatMuscleSubgroupLabel(
  rawGroup?: string | null,
  exerciseName?: string | null
): string {
  const subgroup = normalizeMuscleSubgroup(rawGroup, exerciseName);
  return MUSCLE_SUBGROUP_LABELS[subgroup];
}

export function matchesMuscleFilter(
  exerciseMuscleGroup: string | undefined | null,
  exerciseName: string | undefined | null,
  filterValue: string | 'all'
): boolean {
  if (!filterValue || filterValue === 'all') return true;
  const subgroup = normalizeMuscleSubgroup(exerciseMuscleGroup, exerciseName);
  const cleanedFilter = cleanAscii(filterValue);

  if (CANONICAL_SET.has(cleanedFilter)) {
    return subgroup === cleanedFilter;
  }
  if (cleanedFilter in MACRO_FILTER_META) {
    return MUSCLE_SUBGROUP_META[subgroup].macroFilter === (cleanedFilter as MuscleFilterCategory);
  }
  if (cleanedFilter in MACRO_REGION_META) {
    return MUSCLE_SUBGROUP_META[subgroup].macroRegion === (cleanedFilter as MuscleMacroRegion);
  }
  // Retrocompatibilidad si algún caller filtra por 'pecho', 'espalda', 'hombros', 'isquios', 'gemelos', etc.
  if (cleanedFilter === 'pecho') return subgroup === 'pectoral';
  if (cleanedFilter === 'espalda') return subgroup === 'dorsal_ancho' || subgroup === 'espalda_alta_trapecio';
  if (cleanedFilter === 'hombros' || cleanedFilter === 'hombro') {
    return subgroup === 'deltoide_anterior' || subgroup === 'deltoide_lateral' || subgroup === 'deltoide_posterior';
  }
  if (cleanedFilter === 'brazos') {
    return subgroup === 'biceps' || subgroup === 'triceps' || subgroup === 'antebrazos';
  }
  if (cleanedFilter === 'pierna' || cleanedFilter === 'piernas') {
    return MUSCLE_SUBGROUP_META[subgroup].isLowerBody;
  }
  if (cleanedFilter === 'cuerpo_completo') {
    return subgroup === 'isquiosurales' || subgroup === 'gluteos' || subgroup === 'cuadriceps';
  }

  return subgroup === normalizeMuscleSubgroup(filterValue);
}
