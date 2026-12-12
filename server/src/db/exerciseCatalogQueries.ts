/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Hybrid Exercise Catalog Queries (Neon PostgreSQL `global_exercises` + In-Memory Fallback)
 *
 * Security & Consistency:
 * - Strictly parameterized SQL queries (`$1, $2, ...`) via `neonPool`.
 * - Idempotent startup seeding (~52 base catalog exercises) when `global_exercises` is empty.
 * - Strict canonical validation against the 15 muscle subgroups & tracking modes.
 * - Transparent in-memory fallback when `DATABASE_URL` is absent (for unit tests & local sandboxes).
 */

import crypto from 'node:crypto';
import { isDatabaseConfigured, query, withTransaction } from './neonPool.js';
import {
  MUSCLE_SUBGROUP_ORDER,
  normalizeMuscleSubgroup,
  type MuscleSubgroup,
} from '../domain/muscleSubgroups.js';

export const VALID_TRACKING_MODES = [
  'weight_reps',
  'bodyweight_reps',
  'distance_time',
] as const;

export type ExerciseTrackingMode = (typeof VALID_TRACKING_MODES)[number];

export const VALID_EQUIPMENT_LABELS = [
  'Barra',
  'Mancuernas',
  'Polea',
  'Máquina',
  'Peso Corporal',
  'Kettlebell / Otro',
] as const;

export type ExerciseEquipmentLabel = (typeof VALID_EQUIPMENT_LABELS)[number];

export interface GlobalExerciseRecord {
  id: string;
  name: string;
  muscleSubgroup: MuscleSubgroup;
  equipment: string;
  trackingMode: ExerciseTrackingMode;
  defaultRestSeconds: number;
  technicalNotes: string;
  createdAt: string;
}

export interface GlobalExerciseWriteInput {
  id?: string;
  name: string;
  muscleSubgroup: MuscleSubgroup;
  equipment?: string;
  trackingMode?: ExerciseTrackingMode;
  defaultRestSeconds?: number;
  technicalNotes?: string;
}

const CANONICAL_SUBGROUP_SET = new Set<string>(MUSCLE_SUBGROUP_ORDER);
const VALID_TRACKING_MODE_SET = new Set<string>(VALID_TRACKING_MODES);

export function normalizeExerciseEquipmentLabel(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return 'Barra';
  const cleaned = raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (cleaned === 'barra' || cleaned === 'barbell' || cleaned === 'barra ez') return 'Barra';
  if (cleaned === 'mancuerna' || cleaned === 'mancuernas' || cleaned === 'dumbbell' || cleaned === 'dumbbells') {
    return 'Mancuernas';
  }
  if (cleaned === 'polea' || cleaned === 'poleas' || cleaned === 'cable') return 'Polea';
  if (cleaned === 'maquina' || cleaned === 'machine' || cleaned === 'smith' || cleaned === 'multipower') {
    return 'Máquina';
  }
  if (
    cleaned === 'peso_corporal' ||
    cleaned === 'peso corporal' ||
    cleaned === 'bodyweight' ||
    cleaned === 'calistenia'
  ) {
    return 'Peso Corporal';
  }
  if (
    cleaned === 'kettlebell' ||
    cleaned === 'bandas' ||
    cleaned === 'kettlebell / otro' ||
    cleaned === 'kettlebell/otro' ||
    cleaned === 'otro'
  ) {
    return 'Kettlebell / Otro';
  }
  return raw.trim().slice(0, 60);
}

export function normalizeTrackingModeValue(raw: unknown): ExerciseTrackingMode {
  if (typeof raw === 'string' && VALID_TRACKING_MODE_SET.has(raw.trim())) {
    return raw.trim() as ExerciseTrackingMode;
  }
  return 'weight_reps';
}

export function normalizeCanonicalSubgroupValue(raw: unknown, name?: string): MuscleSubgroup {
  if (typeof raw === 'string' && CANONICAL_SUBGROUP_SET.has(raw.trim())) {
    return raw.trim() as MuscleSubgroup;
  }
  return normalizeMuscleSubgroup(typeof raw === 'string' ? raw : '', name);
}

function normalizeRestSeconds(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 90;
  return Math.max(15, Math.min(600, Math.round(num)));
}

export const SEED_GLOBAL_EXERCISES: ReadonlyArray<Omit<GlobalExerciseRecord, 'createdAt'>> = [
  // === 1. PECTORAL ===
  {
    id: 'barbell_bench_press',
    name: 'Press de Banca Plano con Barra',
    muscleSubgroup: 'pectoral',
    equipment: 'Barra',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 120,
    technicalNotes:
      'Apoya los pies firmes en el suelo y genera retracción escapular activa en el banco. Baja la barra controlada (2-3 s) hasta rozar el esternón y empuja en J invertida.',
  },
  {
    id: 'dumbbell_bench_press',
    name: 'Press Plano con Mancuernas',
    muscleSubgroup: 'pectoral',
    equipment: 'Mancuernas',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 120,
    technicalNotes:
      'Permite mayor libertad escapular y convergencia natural en el punto álgido. Controla el descenso profundo asegurando apertura torácica.',
  },
  {
    id: 'incline_dumbbell_press',
    name: 'Press Inclinado con Mancuernas (30°)',
    muscleSubgroup: 'pectoral',
    equipment: 'Mancuernas',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 120,
    technicalNotes:
      'Ajusta el banco entre 30° y 45° para enfatizar el haz clavicular. Mantén los codos a 45°-60° respecto al torso.',
  },
  {
    id: 'incline_barbell_press',
    name: 'Press de Banca Inclinado con Barra',
    muscleSubgroup: 'pectoral',
    equipment: 'Barra',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 120,
    technicalNotes: 'Mantén tensión constante en el haz clavicular y base plantar estable.',
  },
  {
    id: 'weighted_dips',
    name: 'Fondos en Paralelas (Enfoque Pectoral)',
    muscleSubgroup: 'pectoral',
    equipment: 'Peso Corporal',
    trackingMode: 'bodyweight_reps',
    defaultRestSeconds: 120,
    technicalNotes:
      'Inclina el torso ligeramente hacia adelante y desciende hasta alcanzar al menos 90° de flexión en el codo de forma controlada.',
  },
  {
    id: 'machine_chest_press',
    name: 'Press de Pecho en Máquina Convergente',
    muscleSubgroup: 'pectoral',
    equipment: 'Máquina',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Excelente estabilidad para reclutamiento mecánico estricto hasta el fallo muscular seguro.',
  },
  {
    id: 'cable_chest_flyes',
    name: 'Cruces de Pecho en Polea Media',
    muscleSubgroup: 'pectoral',
    equipment: 'Polea',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Tensión constante en aducción horizontal del brazo; aprieta 1 segundo en contracción máxima.',
  },
  {
    id: 'machine_pec_deck',
    name: 'Aperturas en Máquina Contractora (Pec Deck)',
    muscleSubgroup: 'pectoral',
    equipment: 'Máquina',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Ajusta la altura del sillín para que los brazos queden paralelos al suelo en la trayectoria media.',
  },

  // === 2. DORSAL ANCHO & ESPALDA ALTA / TRAPECIO ===
  {
    id: 'pendlay_barbell_row',
    name: 'Remo con Barra Pendlay (90°)',
    muscleSubgroup: 'espalda_alta_trapecio',
    equipment: 'Barra',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 120,
    technicalNotes:
      'Torso paralelo al suelo, cada repetición parte de parada muerta en el piso. Tracciona con romboides, trapecio medio y dorsales sin balanceo lumbar.',
  },
  {
    id: 'single_arm_dumbbell_row',
    name: 'Remo con Mancuerna Unilateral',
    muscleSubgroup: 'dorsal_ancho',
    equipment: 'Mancuernas',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Permite corregir asimetrías y maximizar el recorrido llevando el codo hacia la cadera.',
  },
  {
    id: 'cable_seated_row',
    name: 'Remo en Polea Baja Sentado (Agarre Neutro)',
    muscleSubgroup: 'dorsal_ancho',
    equipment: 'Polea',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Mantén el pecho erguido, proyecta los codos hacia atrás y retrae las escápulas en la contracción.',
  },
  {
    id: 'chest_supported_tbar_row',
    name: 'Remo en Barra T con Pecho Apoyado',
    muscleSubgroup: 'espalda_alta_trapecio',
    equipment: 'Máquina',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes:
      'Elimina fatiga lumbar, permitiendo máxima sobrecarga en espalda alta, romboides y trapecio medio.',
  },
  {
    id: 'barbell_shrugs',
    name: 'Encogimientos de Trapecio con Barra o Mancuernas',
    muscleSubgroup: 'espalda_alta_trapecio',
    equipment: 'Barra',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Eleva los hombros hacia las orejas con ligera retracción escapular y sostén 1 segundo arriba sin rotar.',
  },
  {
    id: 'pull_ups_neutral',
    name: 'Dominadas con Agarre Neutro / Prono',
    muscleSubgroup: 'dorsal_ancho',
    equipment: 'Peso Corporal',
    trackingMode: 'bodyweight_reps',
    defaultRestSeconds: 120,
    technicalNotes: 'Extiende por completo los brazos al inicio y tracciona liderando con el pecho hacia la barra.',
  },
  {
    id: 'lat_pulldown_wide',
    name: 'Jalón al Pecho en Polea Alta',
    muscleSubgroup: 'dorsal_ancho',
    equipment: 'Polea',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Torso levemente inclinado atrás (10-15°); tracciona hacia las clavículas con codos apuntando al suelo.',
  },
  {
    id: 'close_grip_lat_pulldown',
    name: 'Jalón en Polea Alta con Agarre Cerrado Neutro',
    muscleSubgroup: 'dorsal_ancho',
    equipment: 'Polea',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Enfocado en las fibras iliocostales del dorsal ancho con trayectoria cerrada pegada al cuerpo.',
  },

  // === 3. DELTOIDES ===
  {
    id: 'standing_overhead_press',
    name: 'Press Militar de Pie con Barra (OHP)',
    muscleSubgroup: 'deltoide_anterior',
    equipment: 'Barra',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 120,
    technicalNotes:
      'Glúteos y abdomen contraídos. Empuja la barra verticalmente pasando frente al rostro y bloquea alineado a la columna.',
  },
  {
    id: 'seated_dumbbell_shoulder_press',
    name: 'Press de Hombros Sentado con Mancuernas',
    muscleSubgroup: 'deltoide_anterior',
    equipment: 'Mancuernas',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Respaldo a 75-80°; desciende las mancuernas hasta el nivel de las orejas con control estricto.',
  },
  {
    id: 'cable_lateral_raises',
    name: 'Elevaciones Laterales en Polea (Aislamiento)',
    muscleSubgroup: 'deltoide_lateral',
    equipment: 'Polea',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Polea a la altura de la muñeca o rodilla; perfil de resistencia continuo en el deltoides lateral.',
  },
  {
    id: 'dumbbell_lateral_raises',
    name: 'Elevaciones Laterales con Mancuernas',
    muscleSubgroup: 'deltoide_lateral',
    equipment: 'Mancuernas',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Eleva en el plano escapular (30° hacia adelante) sin balanceo de cadera.',
  },
  {
    id: 'rear_delt_reverse_flyes_cable',
    name: 'Pájaros para Deltoides Posterior en Polea',
    muscleSubgroup: 'deltoide_posterior',
    equipment: 'Polea',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Abre los brazos en horizontal manteniendo ligera flexión de codo constante.',
  },
  {
    id: 'face_pull_cable',
    name: 'Face Pull en Polea con Cuerda',
    muscleSubgroup: 'deltoide_posterior',
    equipment: 'Polea',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Tira de la cuerda hacia la frente con rotación externa final de hombros.',
  },

  // === 4. BRAZOS ===
  {
    id: 'ez_bar_bicep_curl',
    name: 'Curl de Bíceps con Barra EZ de Pie',
    muscleSubgroup: 'biceps',
    equipment: 'Barra',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Codos pegados a los costados sin adelantamiento temprano ni inercia lumbar.',
  },
  {
    id: 'dumbbell_incline_curl',
    name: 'Curl Inclinado en Banco con Mancuernas',
    muscleSubgroup: 'biceps',
    equipment: 'Mancuernas',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Banco a 45-60°; estiramiento pasivo profundo de la cabeza larga del bíceps.',
  },
  {
    id: 'cable_bayesian_curl',
    name: 'Curl Bayesiano en Polea Trasera',
    muscleSubgroup: 'biceps',
    equipment: 'Polea',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'De espaldas a la polea baja; máxima tensión en posición de máximo alargamiento muscular.',
  },
  {
    id: 'hammer_curl_dumbbells',
    name: 'Curl Martillo con Mancuernas',
    muscleSubgroup: 'biceps',
    equipment: 'Mancuernas',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Agarre neutro; recluta braquial anterior y braquiorradial para grosor del brazo y antebrazo.',
  },
  {
    id: 'triceps_rope_pushdown',
    name: 'Extensiones de Tríceps en Polea Alta con Cuerda',
    muscleSubgroup: 'triceps',
    equipment: 'Polea',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Abre la cuerda al final del recorrido para contraer cabeza lateral y medial.',
  },
  {
    id: 'overhead_cable_triceps_extension',
    name: 'Extensiones de Tríceps sobre la Cabeza en Polea',
    muscleSubgroup: 'triceps',
    equipment: 'Polea',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Énfasis directo en la cabeza larga del tríceps en posición estirada.',
  },
  {
    id: 'skull_crushers_ez_bar',
    name: 'Press Francés con Barra EZ en Banco Plano',
    muscleSubgroup: 'triceps',
    equipment: 'Barra',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Desciende la barra hacia la coronilla o detrás de la cabeza para proteger los codos.',
  },
  {
    id: 'wrist_curl_barbell',
    name: 'Curl de Muñeca con Barra o Mancuernas (Antebrazos)',
    muscleSubgroup: 'antebrazos',
    equipment: 'Barra',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Apoya los antebrazos sobre un banco con muñecas libres y flexiona de manera controlada.',
  },
  {
    id: 'farmers_walk_dumbbells',
    name: 'Paseo del Granjero (Agarre y Antebrazos)',
    muscleSubgroup: 'antebrazos',
    equipment: 'Mancuernas',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Camina con postura erguida, hombros deprimidos y agarre firme manteniendo el brace abdominal.',
  },

  // === 5. TREN INFERIOR ===
  {
    id: 'barbell_back_squat',
    name: 'Sentadilla Trasera con Barra (Barra Alta)',
    muscleSubgroup: 'cuadriceps',
    equipment: 'Barra',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 120,
    technicalNotes:
      'Pies al ancho de hombros, rompe en cadera y rodillas coordinadamente hasta que la cadera baje de la línea de las rodillas.',
  },
  {
    id: 'front_squat_barbell',
    name: 'Sentadilla Frontal con Barra',
    muscleSubgroup: 'cuadriceps',
    equipment: 'Barra',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 120,
    technicalNotes: 'Barra apoyada en deltoides anteriores; torso completamente erguido.',
  },
  {
    id: 'hack_squat_machine',
    name: 'Sentadilla Hack en Máquina',
    muscleSubgroup: 'cuadriceps',
    equipment: 'Máquina',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 120,
    technicalNotes: 'Permite recorrido profundo y sobrecarga sin límite de estabilidad del core.',
  },
  {
    id: 'leg_press_45',
    name: 'Prensa de Piernas Inclinada 45°',
    muscleSubgroup: 'cuadriceps',
    equipment: 'Máquina',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 120,
    technicalNotes: 'Pies a media altura de la plataforma; no despegar el sacro del respaldo en la profundidad.',
  },
  {
    id: 'bulgarian_split_squat',
    name: 'Sentadilla Búlgara con Mancuernas',
    muscleSubgroup: 'cuadriceps',
    equipment: 'Mancuernas',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Pie trasero elevado en banco; baja en vertical cargando el peso en la pierna delantera.',
  },
  {
    id: 'leg_extension_machine',
    name: 'Extensiones de Cuádriceps en Máquina',
    muscleSubgroup: 'cuadriceps',
    equipment: 'Máquina',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Alinea el eje de la rodilla con el pivote de la máquina; pausa de 1s en extensión completa.',
  },
  {
    id: 'romanian_deadlift_barbell',
    name: 'Peso Muerto Rumano con Barra (RDL)',
    muscleSubgroup: 'isquiosurales',
    equipment: 'Barra',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 120,
    technicalNotes:
      'Rodillas con semiflexión fija; proyecta la cadera atrás manteniendo la barra pegada a las piernas sin redondear la zona lumbar.',
  },
  {
    id: 'romanian_deadlift_dumbbells',
    name: 'Peso Muerto Rumano con Mancuernas',
    muscleSubgroup: 'isquiosurales',
    equipment: 'Mancuernas',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Excelente libertad para orientar las muñecas y focalizar el estiramiento de isquiosurales.',
  },
  {
    id: 'seated_leg_curl_machine',
    name: 'Curl Femoral Sentado en Máquina',
    muscleSubgroup: 'isquiosurales',
    equipment: 'Máquina',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'La flexión de cadera sentada optimiza el estiramiento previo de los isquiosurales.',
  },
  {
    id: 'lying_leg_curl_machine',
    name: 'Curl Femoral Tumbado en Máquina',
    muscleSubgroup: 'isquiosurales',
    equipment: 'Máquina',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Mantén la pelvis pegada al banco para evitar hiperextensión lumbar.',
  },
  {
    id: 'conventional_deadlift_barbell',
    name: 'Peso Muerto Convencional con Barra',
    muscleSubgroup: 'isquiosurales',
    equipment: 'Barra',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 120,
    technicalNotes: 'Barra sobre el mediopié, elimina holgura antes de empujar el suelo con las piernas.',
  },
  {
    id: 'barbell_hip_thrust',
    name: 'Hip Thrust con Barra en Banco',
    muscleSubgroup: 'gluteos',
    equipment: 'Barra',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 120,
    technicalNotes:
      'Espalda apoyada debajo de escápulas; empuja con talones y pausa 1 segundo arriba con tibia perpendicular al suelo.',
  },
  {
    id: 'glute_cable_kickback',
    name: 'Patada de Glúteo en Polea Baja',
    muscleSubgroup: 'gluteos',
    equipment: 'Polea',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Extiende la cadera manteniendo la pierna alineada con las fibras del glúteo.',
  },
  {
    id: 'kettlebell_swing_two_handed',
    name: 'Kettlebell Swing a Dos Manos (Hardstyle)',
    muscleSubgroup: 'gluteos',
    equipment: 'Kettlebell / Otro',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Potencia balística de cadera; bloquea rodillas y glúteos sin tirar con los hombros.',
  },
  {
    id: 'standing_calf_raise_machine',
    name: 'Elevación de Talones de Pie en Máquina',
    muscleSubgroup: 'pantorrillas',
    equipment: 'Máquina',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Rodillas casi bloqueadas para reclutar gastrocnemio; pausa abajo de 2s en estiramiento.',
  },
  {
    id: 'seated_calf_raise_machine',
    name: 'Elevación de Talones Sentado en Máquina',
    muscleSubgroup: 'pantorrillas',
    equipment: 'Máquina',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Rodilla flexionada a 90°; aísla el sóleo eliminando acción del gastrocnemio.',
  },
  {
    id: 'hip_adduction_machine',
    name: 'Aductores de Cadera en Máquina',
    muscleSubgroup: 'aductores_abductores',
    equipment: 'Máquina',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Controla la apertura excéntrica y cierra con contracción sostenida sin golpear placas.',
  },
  {
    id: 'hip_abduction_machine',
    name: 'Abductores de Cadera en Máquina',
    muscleSubgroup: 'aductores_abductores',
    equipment: 'Máquina',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Mantén el torso estable para maximizar el reclutamiento del glúteo medio y abductores.',
  },

  // === 6. CORE / ABDOMEN ===
  {
    id: 'ab_wheel_rollout',
    name: 'Rueda Abdominal (Ab Wheel Rollout)',
    muscleSubgroup: 'core_abdomen',
    equipment: 'Peso Corporal',
    trackingMode: 'bodyweight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Anti-extensión espinal pura; contrae glúteos y transverso sin que caiga la pelvis.',
  },
  {
    id: 'hanging_leg_raises',
    name: 'Elevaciones de Piernas Colgado en Barra',
    muscleSubgroup: 'core_abdomen',
    equipment: 'Peso Corporal',
    trackingMode: 'bodyweight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Flexiona la pelvis hacia las costillas en lugar de solo balancear las piernas.',
  },
  {
    id: 'cable_kneeling_crunch',
    name: 'Crunch Abdominal en Polea Alta de Rodillas',
    muscleSubgroup: 'core_abdomen',
    equipment: 'Polea',
    trackingMode: 'weight_reps',
    defaultRestSeconds: 90,
    technicalNotes: 'Enrolla la columna acercando el esternón a la pelvis con carga progresiva dosificada.',
  },
];

// In-memory store fallback when DATABASE_URL is absent (unit tests / offline sandboxes)
let inMemorySeeded = false;
const inMemoryGlobalExercises = new Map<string, GlobalExerciseRecord>();

function ensureInMemorySeeded(): void {
  if (inMemorySeeded) return;
  const nowIso = new Date().toISOString();
  for (const item of SEED_GLOBAL_EXERCISES) {
    inMemoryGlobalExercises.set(item.id, { ...item, createdAt: nowIso });
  }
  inMemorySeeded = true;
}

export function resetGlobalExercisesMemoryForTests(): void {
  inMemoryGlobalExercises.clear();
  inMemorySeeded = false;
}

function mapPgRowToGlobalExercise(row: Record<string, any>): GlobalExerciseRecord {
  const name = String(row.name || '');
  return {
    id: String(row.id),
    name,
    muscleSubgroup: normalizeCanonicalSubgroupValue(row.muscle_subgroup, name),
    equipment: normalizeExerciseEquipmentLabel(row.equipment),
    trackingMode: normalizeTrackingModeValue(row.tracking_mode),
    defaultRestSeconds: normalizeRestSeconds(row.default_rest_seconds),
    technicalNotes: typeof row.technical_notes === 'string' ? row.technical_notes.trim() : '',
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : typeof row.created_at === 'string'
          ? row.created_at
          : new Date().toISOString(),
  };
}

export function generateGlobalExerciseId(): string {
  return `ge_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

export async function seedGlobalExercisesIfEmpty(): Promise<{ seeded: boolean; count: number }> {
  if (!isDatabaseConfigured()) {
    ensureInMemorySeeded();
    return { seeded: true, count: inMemoryGlobalExercises.size };
  }

  const countRes = await query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM global_exercises;');
  const existingCount = Number(countRes.rows[0]?.cnt ?? 0);
  if (existingCount > 0) {
    return { seeded: false, count: existingCount };
  }

  await withTransaction(async client => {
    const recheck = await client.query<{ cnt: string }>(
      'SELECT COUNT(*)::text AS cnt FROM global_exercises;'
    );
    if (Number(recheck.rows[0]?.cnt ?? 0) > 0) {
      return;
    }

    for (const item of SEED_GLOBAL_EXERCISES) {
      await client.query(
        `INSERT INTO global_exercises (
          id, name, muscle_subgroup, equipment, tracking_mode, default_rest_seconds, technical_notes, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
        ON CONFLICT (id) DO NOTHING;`,
        [
          item.id,
          item.name,
          item.muscleSubgroup,
          item.equipment,
          item.trackingMode,
          item.defaultRestSeconds,
          item.technicalNotes,
        ]
      );
    }
  });

  console.log(
    JSON.stringify({
      event: 'VIGORCORE_GLOBAL_EXERCISES_SEEDED',
      count: SEED_GLOBAL_EXERCISES.length,
    })
  );

  return { seeded: true, count: SEED_GLOBAL_EXERCISES.length };
}

export async function listGlobalExercises(): Promise<GlobalExerciseRecord[]> {
  if (!isDatabaseConfigured()) {
    ensureInMemorySeeded();
    return Array.from(inMemoryGlobalExercises.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'es')
    );
  }

  const res = await query<Record<string, any>>(
    `SELECT id, name, muscle_subgroup, equipment, tracking_mode, default_rest_seconds, technical_notes, created_at
     FROM global_exercises
     ORDER BY name ASC;`
  );
  return res.rows.map(mapPgRowToGlobalExercise);
}

export async function getGlobalExerciseById(id: string): Promise<GlobalExerciseRecord | null> {
  if (!isDatabaseConfigured()) {
    ensureInMemorySeeded();
    return inMemoryGlobalExercises.get(id) ?? null;
  }

  const res = await query<Record<string, any>>(
    `SELECT id, name, muscle_subgroup, equipment, tracking_mode, default_rest_seconds, technical_notes, created_at
     FROM global_exercises
     WHERE id = $1
     LIMIT 1;`,
    [id]
  );
  if (res.rows.length === 0) return null;
  return mapPgRowToGlobalExercise(res.rows[0]);
}

export async function createGlobalExercise(
  input: GlobalExerciseWriteInput
): Promise<GlobalExerciseRecord> {
  const id = input.id && input.id.trim() ? input.id.trim() : generateGlobalExerciseId();
  const name = input.name.trim();
  const muscleSubgroup = normalizeCanonicalSubgroupValue(input.muscleSubgroup, name);
  const equipment = normalizeExerciseEquipmentLabel(input.equipment);
  const trackingMode = normalizeTrackingModeValue(input.trackingMode);
  const defaultRestSeconds = normalizeRestSeconds(input.defaultRestSeconds ?? 90);
  const technicalNotes = (input.technicalNotes || '').trim().slice(0, 1000);
  const createdAt = new Date().toISOString();

  if (!isDatabaseConfigured()) {
    ensureInMemorySeeded();
    const record: GlobalExerciseRecord = {
      id,
      name,
      muscleSubgroup,
      equipment,
      trackingMode,
      defaultRestSeconds,
      technicalNotes,
      createdAt,
    };
    inMemoryGlobalExercises.set(id, record);
    return record;
  }

  const res = await query<Record<string, any>>(
    `INSERT INTO global_exercises (
      id, name, muscle_subgroup, equipment, tracking_mode, default_rest_seconds, technical_notes, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
    RETURNING id, name, muscle_subgroup, equipment, tracking_mode, default_rest_seconds, technical_notes, created_at;`,
    [id, name, muscleSubgroup, equipment, trackingMode, defaultRestSeconds, technicalNotes]
  );
  return mapPgRowToGlobalExercise(res.rows[0]);
}

export async function updateGlobalExercise(
  id: string,
  input: GlobalExerciseWriteInput
): Promise<GlobalExerciseRecord | null> {
  const name = input.name.trim();
  const muscleSubgroup = normalizeCanonicalSubgroupValue(input.muscleSubgroup, name);
  const equipment = normalizeExerciseEquipmentLabel(input.equipment);
  const trackingMode = normalizeTrackingModeValue(input.trackingMode);
  const defaultRestSeconds = normalizeRestSeconds(input.defaultRestSeconds ?? 90);
  const technicalNotes = (input.technicalNotes || '').trim().slice(0, 1000);

  if (!isDatabaseConfigured()) {
    ensureInMemorySeeded();
    const existing = inMemoryGlobalExercises.get(id);
    if (!existing) return null;
    const updated: GlobalExerciseRecord = {
      ...existing,
      name,
      muscleSubgroup,
      equipment,
      trackingMode,
      defaultRestSeconds,
      technicalNotes,
    };
    inMemoryGlobalExercises.set(id, updated);
    return updated;
  }

  const res = await query<Record<string, any>>(
    `UPDATE global_exercises
     SET name = $2,
         muscle_subgroup = $3,
         equipment = $4,
         tracking_mode = $5,
         default_rest_seconds = $6,
         technical_notes = $7
     WHERE id = $1
     RETURNING id, name, muscle_subgroup, equipment, tracking_mode, default_rest_seconds, technical_notes, created_at;`,
    [id, name, muscleSubgroup, equipment, trackingMode, defaultRestSeconds, technicalNotes]
  );
  if (res.rows.length === 0) return null;
  return mapPgRowToGlobalExercise(res.rows[0]);
}

export async function deleteGlobalExercise(id: string): Promise<boolean> {
  if (!isDatabaseConfigured()) {
    ensureInMemorySeeded();
    return inMemoryGlobalExercises.delete(id);
  }

  const res = await query<{ id: string }>(
    'DELETE FROM global_exercises WHERE id = $1 RETURNING id;',
    [id]
  );
  return res.rows.length > 0;
}

export async function bulkImportGlobalExercises(
  items: GlobalExerciseWriteInput[]
): Promise<{ insertedCount: number; updatedCount: number; items: GlobalExerciseRecord[] }> {
  if (!isDatabaseConfigured()) {
    ensureInMemorySeeded();
    let insertedCount = 0;
    let updatedCount = 0;
    const results: GlobalExerciseRecord[] = [];
    for (const raw of items) {
      const id = raw.id && raw.id.trim() ? raw.id.trim() : generateGlobalExerciseId();
      const existed = inMemoryGlobalExercises.has(id);
      const record = await createGlobalExercise({ ...raw, id });
      if (existed) updatedCount++;
      else insertedCount++;
      results.push(record);
    }
    return { insertedCount, updatedCount, items: results };
  }

  let insertedCount = 0;
  let updatedCount = 0;
  const results: GlobalExerciseRecord[] = [];

  await withTransaction(async client => {
    for (const raw of items) {
      const id = raw.id && raw.id.trim() ? raw.id.trim() : generateGlobalExerciseId();
      const name = raw.name.trim();
      const muscleSubgroup = normalizeCanonicalSubgroupValue(raw.muscleSubgroup, name);
      const equipment = normalizeExerciseEquipmentLabel(raw.equipment);
      const trackingMode = normalizeTrackingModeValue(raw.trackingMode);
      const defaultRestSeconds = normalizeRestSeconds(raw.defaultRestSeconds ?? 90);
      const technicalNotes = (raw.technicalNotes || '').trim().slice(0, 1000);

      const existed = await client.query<{ id: string }>(
        'SELECT id FROM global_exercises WHERE id = $1 LIMIT 1;',
        [id]
      );
      if (existed.rows.length > 0) {
        updatedCount++;
      } else {
        insertedCount++;
      }

      const upserted = await client.query<Record<string, any>>(
        `INSERT INTO global_exercises (
          id, name, muscle_subgroup, equipment, tracking_mode, default_rest_seconds, technical_notes, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          muscle_subgroup = EXCLUDED.muscle_subgroup,
          equipment = EXCLUDED.equipment,
          tracking_mode = EXCLUDED.tracking_mode,
          default_rest_seconds = EXCLUDED.default_rest_seconds,
          technical_notes = EXCLUDED.technical_notes
        RETURNING id, name, muscle_subgroup, equipment, tracking_mode, default_rest_seconds, technical_notes, created_at;`,
        [id, name, muscleSubgroup, equipment, trackingMode, defaultRestSeconds, technicalNotes]
      );
      results.push(mapPgRowToGlobalExercise(upserted.rows[0]));
    }
  });

  return { insertedCount, updatedCount, items: results };
}
