/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore Backend — Taxonomía Oficial de Subgrupos Musculares y Normalización Retrocompatible
 * Mantiene paridad 1:1 con src/types/training.ts sin cruzar rootDir de server/tsconfig.json.
 */

export type MuscleSubgroup =
  | 'cuadriceps'
  | 'isquiosurales'
  | 'gluteos'
  | 'pantorrillas'
  | 'aductores_abductores'
  | 'pectoral'
  | 'deltoide_anterior'
  | 'deltoide_lateral'
  | 'triceps'
  | 'dorsal_ancho'
  | 'espalda_alta_trapecio'
  | 'deltoide_posterior'
  | 'biceps'
  | 'antebrazos'
  | 'core_abdomen';

export type MuscleMacroRegion =
  | 'tren_inferior'
  | 'empuje_superior'
  | 'traccion_superior'
  | 'zona_media';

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

export const MUSCLE_SUBGROUP_LABELS: Record<MuscleSubgroup, string> = {
  cuadriceps: 'Cuádriceps',
  isquiosurales: 'Isquiosurales',
  gluteos: 'Glúteos',
  pantorrillas: 'Pantorrillas',
  aductores_abductores: 'Aductores / Abductores',
  pectoral: 'Pectoral',
  deltoide_anterior: 'Deltoide Anterior',
  deltoide_lateral: 'Deltoide Lateral',
  triceps: 'Tríceps',
  dorsal_ancho: 'Dorsal Ancho',
  espalda_alta_trapecio: 'Espalda Alta / Trapecio',
  deltoide_posterior: 'Deltoide Posterior',
  biceps: 'Bíceps',
  antebrazos: 'Antebrazos',
  core_abdomen: 'Core / Abdomen',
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

export function normalizeMuscleSubgroup(
  rawGroup?: string | null,
  exerciseName?: string | null
): MuscleSubgroup {
  const cleaned = cleanAscii(rawGroup);

  if (CANONICAL_SET.has(cleaned)) {
    return cleaned as MuscleSubgroup;
  }

  const directAlias = DIRECT_SUBGROUP_ALIASES[cleaned];
  if (directAlias) {
    return directAlias;
  }

  const inferred = inferSubgroupFromExerciseName(exerciseName);
  if (inferred) {
    return inferred;
  }

  if (
    cleaned === 'pierna' ||
    cleaned === 'piernas' ||
    cleaned === 'tren inferior' ||
    cleaned === 'legs' ||
    cleaned === 'cuerpo_completo' ||
    cleaned === 'full body'
  ) {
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
