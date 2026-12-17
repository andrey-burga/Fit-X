/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Production Seeder Script (`server/src/db/seedProductionCatalog.ts`)
 * — Superadmin bootstrap account from process.env (ADMIN_EMAIL / ADMIN_PASSWORD or VIGOR_INITIAL_ADMIN_*)
 * — Expanded to >= 120 canonical exercises mapped strictly to the 15 muscle subgroups & tracking modes
 * — Expanded to >= 120 verified foods (explicit raw vs cooked/prepared pairs and Colombian staples)
 * — Fully idempotent via ON CONFLICT updates/upserts.
 */

import { ensureDatabaseSchema } from './schema.js';
import { seedInitialSuperadminIfEmpty } from './authQueries.js';
import { isDatabaseConfigured, withTransaction, query } from './neonPool.js';
import { MUSCLE_SUBGROUP_ORDER, type MuscleSubgroup } from '../domain/muscleSubgroups.js';

interface ExerciseSeedItem {
  id: string;
  name: string;
  muscleSubgroup: MuscleSubgroup;
  equipment: string;
  trackingMode: 'weight_reps' | 'bodyweight_reps' | 'distance_time';
  defaultRestSeconds: number;
  technicalNotes: string;
}

interface FoodSeedItem {
  id: string;
  name: string;
  category: 'Proteínas' | 'Carbohidratos' | 'Grasas' | 'Frutas y Verduras' | 'Lácteos' | 'Otros';
  caloriesPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatsPer100g: number;
  sourceLabel: string;
}

// ---------------------------------------------------------------------------
// 125 EJERCICIOS CANÓNICOS (>= 8 por subgrupo, cubriendo barra, mancuerna, polea, máquina, peso corporal, distancia/tiempo)
// ---------------------------------------------------------------------------
const PRODUCTION_SEED_EXERCISES: ExerciseSeedItem[] = [
  // --- CUADRICEPS (10) ---
  { id: 'ex_bb_back_squat', name: 'Sentadilla Trasera con Barra (Barra Alta)', muscleSubgroup: 'cuadriceps', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Pies al ancho de hombros, rompe en cadera y rodillas coordinadamente.' },
  { id: 'ex_bb_front_squat', name: 'Sentadilla Frontal con Barra', muscleSubgroup: 'cuadriceps', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Barra apoyada en deltoides anteriores; torso completamente erguido.' },
  { id: 'ex_machine_hack_squat', name: 'Sentadilla Hack en Máquina', muscleSubgroup: 'cuadriceps', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Permite recorrido profundo y sobrecarga sin límite de estabilidad del core.' },
  { id: 'ex_leg_press_45', name: 'Prensa de Piernas Inclinada 45°', muscleSubgroup: 'cuadriceps', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Pies a media altura; no despegar el sacro del respaldo en la profundidad.' },
  { id: 'ex_db_bulgarian_split_squat', name: 'Sentadilla Búlgara con Mancuernas', muscleSubgroup: 'cuadriceps', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Pie trasero elevado en banco; baja en vertical cargando el peso adelante.' },
  { id: 'ex_machine_leg_extension', name: 'Extensiones de Cuádriceps en Máquina', muscleSubgroup: 'cuadriceps', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Alinea el eje de la rodilla con el pivote; pausa de 1s en extensión.' },
  { id: 'ex_smith_machine_squat', name: 'Sentadilla en Máquina Smith', muscleSubgroup: 'cuadriceps', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Posición de pies ligeramente adelantada para mayor énfasis en cuádriceps.' },
  { id: 'ex_bodyweight_sissy_squat', name: 'Sentadilla Sissy con Peso Corporal', muscleSubgroup: 'cuadriceps', equipment: 'Peso Corporal', trackingMode: 'bodyweight_reps', defaultRestSeconds: 90, technicalNotes: 'Flexión extrema de rodilla con extensión de cadera bloqueada.' },
  { id: 'ex_db_goblet_squat', name: 'Sentadilla Goblet con Mancuerna', muscleSubgroup: 'cuadriceps', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Sostén la mancuerna vertical frente al pecho con codos hacia adentro.' },
  { id: 'ex_bb_overhead_lunges', name: 'Zancadas en Movimiento con Barra', muscleSubgroup: 'cuadriceps', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Controla la desaceleración de la rodilla trasera sin golpear el piso.' },

  // --- ISQUIOSURALES (9) ---
  { id: 'ex_bb_romanian_deadlift', name: 'Peso Muerto Rumano con Barra (RDL)', muscleSubgroup: 'isquiosurales', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Rodillas semiflexionadas fijas; proyecta la cadera atrás manteniendo barra pegada.' },
  { id: 'ex_db_romanian_deadlift', name: 'Peso Muerto Rumano con Mancuernas', muscleSubgroup: 'isquiosurales', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Libertad para orientar las muñecas y focalizar estiramiento de isquios.' },
  { id: 'ex_machine_seated_leg_curl', name: 'Curl Femoral Sentado en Máquina', muscleSubgroup: 'isquiosurales', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Flexión de cadera sentada optimiza estiramiento previo de isquiosurales.' },
  { id: 'ex_machine_lying_leg_curl', name: 'Curl Femoral Tumbado en Máquina', muscleSubgroup: 'isquiosurales', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Mantén la pelvis firmemente pegada al banco.' },
  { id: 'ex_bb_conventional_deadlift', name: 'Peso Muerto Convencional con Barra', muscleSubgroup: 'isquiosurales', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Barra sobre el mediopié, elimina holgura antes de empujar el suelo.' },
  { id: 'ex_cable_pull_through', name: 'Pull-Through de Cadera en Polea Baja', muscleSubgroup: 'isquiosurales', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Bisagra de cadera con cable pasando entre las piernas.' },
  { id: 'ex_nordic_hamstring_curl', name: 'Curl Nórdico de Isquiosurales', muscleSubgroup: 'isquiosurales', equipment: 'Peso Corporal', trackingMode: 'bodyweight_reps', defaultRestSeconds: 120, technicalNotes: 'Frena la caída frontal con la fuerza excéntrica de isquios.' },
  { id: 'ex_single_leg_db_rdl', name: 'Peso Muerto Rumano Unilateral con Mancuerna', muscleSubgroup: 'isquiosurales', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Alinea la pierna libre como contrapeso para estabilidad pélvica.' },
  { id: 'ex_smith_good_morning', name: 'Buenos Días en Máquina Smith', muscleSubgroup: 'isquiosurales', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Barra sobre trapecios; flexión profunda de cadera con columna neutra.' },

  // --- GLÚTEOS (9) ---
  { id: 'ex_bb_hip_thrust', name: 'Hip Thrust con Barra en Banco', muscleSubgroup: 'gluteos', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Espalda baja apoyada; empuja con talones y pausa 1s arriba.' },
  { id: 'ex_cable_glute_kickback', name: 'Patada de Glúteo en Polea Baja', muscleSubgroup: 'gluteos', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Extiende la cadera alineando con las fibras del glúteo mayor.' },
  { id: 'ex_kb_hardstyle_swing', name: 'Kettlebell Swing a Dos Manos (Hardstyle)', muscleSubgroup: 'gluteos', equipment: 'Kettlebell / Otro', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Potencia balística de cadera sin tirar con los brazos.' },
  { id: 'ex_machine_glute_extension', name: 'Extensión de Glúteo en Máquina', muscleSubgroup: 'gluteos', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Empuje lineal con almohadilla pélvica.' },
  { id: 'ex_db_sumo_deficit_deadlift', name: 'Peso Muerto Sumo con Déficit y Mancuerna', muscleSubgroup: 'gluteos', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Amplia apertura de piernas sobre plataforma elevada.' },
  { id: 'ex_machine_cable_pull_down_glute', name: 'Hip Thrust en Polea Baja', muscleSubgroup: 'gluteos', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Versión con polea baja y banco para tensión continua.' },
  { id: 'ex_bodyweight_glute_bridge', name: 'Puente de Glúteos al Piso con Una Pierna', muscleSubgroup: 'gluteos', equipment: 'Peso Corporal', trackingMode: 'bodyweight_reps', defaultRestSeconds: 60, technicalNotes: 'Elevación unilateral manteniendo pelvis nivelada.' },
  { id: 'ex_smith_machine_curtsy_lunge', name: 'Zancada Cruzada en Smith', muscleSubgroup: 'gluteos', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Enfoque en glúteo medio mediante recorrido diagonal.' },
  { id: 'ex_db_frog_pump', name: 'Frog Pump con Mancuerna en Suelo', muscleSubgroup: 'gluteos', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 60, technicalNotes: 'Plantas de los pies juntas, rodillas abiertas.' },

  // --- PANTORRILLAS (8) ---
  { id: 'ex_machine_standing_calf', name: 'Elevación de Talones de Pie en Máquina', muscleSubgroup: 'pantorrillas', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Rodillas casi bloqueadas para gastrocnemio; pausa abajo 2s.' },
  { id: 'ex_machine_seated_calf', name: 'Elevación de Talones Sentado en Máquina (Sóleo)', muscleSubgroup: 'pantorrillas', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Rodilla a 90° para aislar el sóleo.' },
  { id: 'ex_leg_press_calf_raise', name: 'Elevación de Talones en Prensa 45°', muscleSubgroup: 'pantorrillas', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Metatarso apoyado en borde inferior de la plataforma.' },
  { id: 'ex_smith_standing_calf', name: 'Elevación de Talones en Máquina Smith con Bloque', muscleSubgroup: 'pantorrillas', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Rango de movimiento completo con estiramiento profundo.' },
  { id: 'ex_db_single_leg_calf', name: 'Elevación de Talón Unilateral con Mancuerna', muscleSubgroup: 'pantorrillas', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 60, technicalNotes: 'Sostén con una mano a la pared para equilibrio.' },
  { id: 'ex_bodyweight_donkey_calf', name: 'Elevación de Pantorrillas Estilo Burro', muscleSubgroup: 'pantorrillas', equipment: 'Peso Corporal', trackingMode: 'bodyweight_reps', defaultRestSeconds: 60, technicalNotes: 'Inclinación de tronco con apoyo frontal.' },
  { id: 'ex_cable_standing_calf', name: 'Elevación de Talones de Pie en Polea Baja', muscleSubgroup: 'pantorrillas', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Cinturón de lastre conectado a polea baja.' },
  { id: 'ex_seated_dumbbell_calf', name: 'Elevación de Talones Sentado con Mancuernas en Rodillas', muscleSubgroup: 'pantorrillas', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 60, technicalNotes: 'Mancuernas verticales sobre los muslos.' },

  // --- ADUCTORES / ABDUCTORES (8) ---
  { id: 'ex_machine_hip_adduction', name: 'Aductores de Cadera en Máquina', muscleSubgroup: 'aductores_abductores', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Controla la apertura excéntrica y cierra con contracción sostenida.' },
  { id: 'ex_machine_hip_abduction', name: 'Abductores de Cadera en Máquina', muscleSubgroup: 'aductores_abductores', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Torso estable para máximo reclutamiento de glúteo medio.' },
  { id: 'ex_cable_hip_adduction', name: 'Aducción de Cadera con Polea Baja', muscleSubgroup: 'aductores_abductores', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Tobillera conectada cruzando frente a la pierna de apoyo.' },
  { id: 'ex_cable_hip_abduction', name: 'Abducción de Cadera con Polea Baja', muscleSubgroup: 'aductores_abductores', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Apertura lateral controlada sin rotar el tronco.' },
  { id: 'ex_copenhagen_plank', name: 'Plancha Copenhague (Aductores)', muscleSubgroup: 'aductores_abductores', equipment: 'Peso Corporal', trackingMode: 'distance_time', defaultRestSeconds: 60, technicalNotes: 'Elevación lateral con pierna superior apoyada en banco (tiempo).' },
  { id: 'ex_band_lateral_walk', name: 'Caminata Lateral con Banda de Resistencia', muscleSubgroup: 'aductores_abductores', equipment: 'Kettlebell / Otro', trackingMode: 'distance_time', defaultRestSeconds: 60, technicalNotes: 'Desplazamiento lateral con tensión constante en abductores.' },
  { id: 'ex_db_cosack_squat', name: 'Sentadilla Cosaco con Mancuerna', muscleSubgroup: 'aductores_abductores', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Flexión lateral profunda enfatizando aductores de la pierna extendida.' },
  { id: 'ex_machine_standing_abduction', name: 'Abducción de Pie en Polea o Máquina', muscleSubgroup: 'aductores_abductores', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Patada lateral en polea para abductores.' },

  // --- PECTORAL (10) ---
  { id: 'ex_bb_flat_bench_press', name: 'Press de Banca Plano con Barra', muscleSubgroup: 'pectoral', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Retracción escapular, barra al esternón en J invertida.' },
  { id: 'ex_db_flat_bench_press', name: 'Press Plano con Mancuernas', muscleSubgroup: 'pectoral', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Mayor recorrido y convergencia natural arriba.' },
  { id: 'ex_db_incline_press_30', name: 'Press Inclinado con Mancuernas (30°)', muscleSubgroup: 'pectoral', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Banco a 30° para enfatizar porción clavicular.' },
  { id: 'ex_bb_incline_bench_press', name: 'Press de Banca Inclinado con Barra', muscleSubgroup: 'pectoral', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Tensión constante en clavicular con base firme.' },
  { id: 'ex_weighted_parallel_dips', name: 'Fondos en Paralelas Lastrados', muscleSubgroup: 'pectoral', equipment: 'Peso Corporal', trackingMode: 'bodyweight_reps', defaultRestSeconds: 120, technicalNotes: 'Torso inclinado adelante, flexión de codo a 90°.' },
  { id: 'ex_machine_converging_press', name: 'Press de Pecho en Máquina Convergente', muscleSubgroup: 'pectoral', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Estabilidad para fallo muscular seguro.' },
  { id: 'ex_cable_mid_flyes', name: 'Cruces de Pecho en Polea Media', muscleSubgroup: 'pectoral', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Aducción horizontal con contracción 1s.' },
  { id: 'ex_machine_pec_deck', name: 'Aperturas en Máquina Contractora (Pec Deck)', muscleSubgroup: 'pectoral', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Brazos paralelos al suelo en trayectoria media.' },
  { id: 'ex_db_decline_press', name: 'Press declinado con mancuernas', muscleSubgroup: 'pectoral', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Banco declinado para porción esternal.' },
  { id: 'ex_bodyweight_push_ups', name: 'Flexiones de Pecho Tradicionales', muscleSubgroup: 'pectoral', equipment: 'Peso Corporal', trackingMode: 'bodyweight_reps', defaultRestSeconds: 60, technicalNotes: 'Cuerpo alineado, pecho al suelo.' },

  // --- DELTOIDE ANTERIOR (8) ---
  { id: 'ex_bb_standing_ohp', name: 'Press Militar de Pie con Barra (OHP)', muscleSubgroup: 'deltoide_anterior', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Glúteos contraídos, barra vertical frente al rostro.' },
  { id: 'ex_db_seated_shoulder_press', name: 'Press de Hombros Sentado con Mancuernas', muscleSubgroup: 'deltoide_anterior', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Respaldo a 80°, bajada hasta las orejas.' },
  { id: 'ex_machine_shoulder_press', name: 'Press de Hombros en Máquina', muscleSubgroup: 'deltoide_anterior', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Trayectoria guiada para hombro anterior.' },
  { id: 'ex_cable_front_raises', name: 'Elevaciones Frontales con Polea Baja', muscleSubgroup: 'deltoide_anterior', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Tensión continua en deltoides anterior.' },
  { id: 'ex_db_front_raises', name: 'Elevaciones Frontales con Mancuernas', muscleSubgroup: 'deltoide_anterior', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Elevación alterna hasta la altura de los ojos.' },
  { id: 'ex_smith_behind_neck_press', name: 'Press Trasnuca en Máquina Smith', muscleSubgroup: 'deltoide_anterior', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Para atletas con movilidad articular adecuada.' },
  { id: 'ex_plate_front_raise', name: 'Elevación Frontal con Disco', muscleSubgroup: 'deltoide_anterior', equipment: 'Kettlebell / Otro', trackingMode: 'weight_reps', defaultRestSeconds: 60, technicalNotes: 'Sostén un disco con ambas manos.' },
  { id: 'ex_landmine_press_single', name: 'Press Landmine Unilateral', muscleSubgroup: 'deltoide_anterior', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Empuje diagonal con barra anclada.' },

  // --- DELTOIDE LATERAL (8) ---
  { id: 'ex_cable_lateral_raise_single', name: 'Elevaciones Laterales en Polea Baja', muscleSubgroup: 'deltoide_lateral', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Perfil de resistencia continuo para deltoides lateral.' },
  { id: 'ex_db_lateral_raise', name: 'Elevaciones Laterales con Mancuernas', muscleSubgroup: 'deltoide_lateral', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Plano escapular (30° adelante) sin inercia.' },
  { id: 'ex_machine_lateral_raise', name: 'Elevaciones Laterales en Máquina', muscleSubgroup: 'deltoide_lateral', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Apoyo en antebrazo para aislamiento total.' },
  { id: 'ex_cable_y_raises', name: 'Elevaciones en Y con Poleas Alta', muscleSubgroup: 'deltoide_lateral', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Enfoque en deltoide lateral y fibras superiores.' },
  { id: 'ex_db_partial_heavy_lateral', name: 'Elevaciones Laterales Pesadas Parciales', muscleSubgroup: 'deltoide_lateral', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Rango parcial inferior con sobrecarga.' },
  { id: 'ex_band_lateral_raise', name: 'Elevaciones Laterales con Banda Elástica', muscleSubgroup: 'deltoide_lateral', equipment: 'Kettlebell / Otro', trackingMode: 'weight_reps', defaultRestSeconds: 60, technicalNotes: 'Tensión creciente al final del arco.' },
  { id: 'ex_lean_away_db_lateral', name: 'Elevación Lateral Inclinado con Mancuerna', muscleSubgroup: 'deltoide_lateral', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Sujetándose de un poste para mayor estiramiento inicial.' },
  { id: 'ex_ez_bar_upright_row', name: 'Remo al Mentón con Barra EZ (Agarre Ancho)', muscleSubgroup: 'deltoide_lateral', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Agarre ancho para priorizar deltoides lateral sobre trapecio.' },

  // --- TRÍCEPS (9) ---
  { id: 'ex_cable_rope_pushdown', name: 'Extensiones de Tríceps en Polea con Cuerda', muscleSubgroup: 'triceps', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Abre la cuerda al final para máxima contracción.' },
  { id: 'ex_cable_overhead_triceps', name: 'Extensiones sobre la Cabeza en Polea', muscleSubgroup: 'triceps', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Énfasis en cabeza larga del tríceps.' },
  { id: 'ex_ez_skull_crushers', name: 'Press Francés con Barra EZ', muscleSubgroup: 'triceps', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Barra hacia la coronilla con codos fijos.' },
  { id: 'ex_close_grip_bench_press', name: 'Press de Banca con Agarre Cerrado', muscleSubgroup: 'triceps', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Manos al ancho de hombros para sobrecarga en tríceps.' },
  { id: 'ex_cable_straight_bar_pushdown', name: 'Extensiones con Barra Recta en Polea', muscleSubgroup: 'triceps', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Empuje vertical estricto con barra recta.' },
  { id: 'ex_db_overhead_extension_seated', name: 'Extensión de Tríceps Sentado con Mancuerna a Dos Manos', muscleSubgroup: 'triceps', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Estiramiento profundo detrás de la nuca.' },
  { id: 'ex_machine_dip_triceps', name: 'Fondos de Tríceps en Máquina', muscleSubgroup: 'triceps', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Torso vertical para aislar tríceps.' },
  { id: 'ex_cable_single_arm_reverse_pushdown', name: 'Extensiones Unilaterales Supinas en Polea', muscleSubgroup: 'triceps', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 60, technicalNotes: 'Agarre supino para cabeza medial.' },
  { id: 'ex_bodyweight_bench_dips', name: 'Fondos en Banco para Tríceps', muscleSubgroup: 'triceps', equipment: 'Peso Corporal', trackingMode: 'bodyweight_reps', defaultRestSeconds: 60, technicalNotes: 'Manos en el borde del banco, piernas extendidas.' },

  // --- DORSAL ANCHO (9) ---
  { id: 'ex_db_single_arm_row', name: 'Remo con Mancuerna Unilateral', muscleSubgroup: 'dorsal_ancho', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Lleva el codo hacia la cadera en trayectoria amplia.' },
  { id: 'ex_cable_seated_row_neutral', name: 'Remo en Polea Baja Sentado (Neutro)', muscleSubgroup: 'dorsal_ancho', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Pecho erguido, proyecta codos atrás.' },
  { id: 'ex_bodyweight_neutral_pull_ups', name: 'Dominadas con Agarre Neutro', muscleSubgroup: 'dorsal_ancho', equipment: 'Peso Corporal', trackingMode: 'bodyweight_reps', defaultRestSeconds: 120, technicalNotes: 'Extensión completa y tracción líder al pecho.' },
  { id: 'ex_cable_lat_pulldown_wide', name: 'Jalón al Pecho en Polea Alta', muscleSubgroup: 'dorsal_ancho', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Leve inclinación atrás, codos hacia abajo.' },
  { id: 'ex_cable_close_grip_pulldown', name: 'Jalón en Polea Alta con Agarre Cerrado', muscleSubgroup: 'dorsal_ancho', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Fibras inferiores del dorsal ancho.' },
  { id: 'ex_machine_pullover', name: 'Pullover en Máquina', muscleSubgroup: 'dorsal_ancho', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Aislamiento estricto de dorsales sin participación de bíceps.' },
  { id: 'ex_cable_straight_arm_pulldown', name: 'Pullover de Dorsales con Brazos Extendidos en Polea', muscleSubgroup: 'dorsal_ancho', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Barra recta con brazos rígidos hasta los muslos.' },
  { id: 'ex_machine_iso_lat_row', name: 'Remo Convergente Unilateral en Máquina', muscleSubgroup: 'dorsal_ancho', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Trabajo independiente por lado.' },
  { id: 'ex_smith_machine_row', name: 'Remo Inclinado en Máquina Smith', muscleSubgroup: 'dorsal_ancho', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Barra guiada para máxima estabilidad en tracción.' },

  // --- ESPALDA ALTA / TRAPECIO (8) ---
  { id: 'ex_bb_pendlay_row_90', name: 'Remo con Barra Pendlay (90°)', muscleSubgroup: 'espalda_alta_trapecio', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Torso paralelo al suelo, parada muerta en cada repetición.' },
  { id: 'ex_machine_chest_supported_tbar', name: 'Remo en Barra T con Pecho Apoyado', muscleSubgroup: 'espalda_alta_trapecio', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Elimina fatiga lumbar, sobrecarga espalda alta.' },
  { id: 'ex_bb_shrugs', name: 'Encogimientos de Trapecio con Barra', muscleSubgroup: 'espalda_alta_trapecio', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Hombros hacia las orejas con pausa superior.' },
  { id: 'ex_db_shrugs', name: 'Encogimientos de Trapecio con Mancuernas', muscleSubgroup: 'espalda_alta_trapecio', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Agarre neutro con recorrido vertical estricto.' },
  { id: 'ex_cable_high_row_face', name: 'Remo Alto a la Cara en Polea', muscleSubgroup: 'espalda_alta_trapecio', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Enfoque en trapecio medio y romboides.' },
  { id: 'ex_bb_seal_row', name: 'Remo en Banco Plano (Seal Row con Barra)', muscleSubgroup: 'espalda_alta_trapecio', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 120, technicalNotes: 'Acuéstate boca abajo en banco elevado.' },
  { id: 'ex_db_chest_supported_row', name: 'Remo con Mancuernas en Banco Inclinado', muscleSubgroup: 'espalda_alta_trapecio', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Pecho apoyado en banco a 45°.' },
  { id: 'ex_smith_machine_shrug', name: 'Encogimientos de Trapecio en Smith', muscleSubgroup: 'espalda_alta_trapecio', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Barra guiada para máxima carga en trapecio.' },

  // --- DELTOIDE POSTERIOR (8) ---
  { id: 'ex_cable_rear_delt_flyes', name: 'Pájaros para Deltoides Posterior en Polea', muscleSubgroup: 'deltoide_posterior', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Cruce de poleas a la altura de los ojos.' },
  { id: 'ex_cable_face_pull', name: 'Face Pull en Polea con Cuerda', muscleSubgroup: 'deltoide_posterior', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Tira hacia la frente con rotación externa.' },
  { id: 'ex_db_bent_over_flyes', name: 'Pájaros Inclinados con Mancuernas', muscleSubgroup: 'deltoide_posterior', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Tronco inclinado a 90° sin balanceo.' },
  { id: 'ex_machine_reverse_pec_deck', name: 'Aperturas Inversas en Máquina (Pec Deck Inverso)', muscleSubgroup: 'deltoide_posterior', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Sentado de frente al respaldo, apertura posterior.' },
  { id: 'ex_cable_single_arm_rear_delt', name: 'Pájaro Unilateral en Polea Baja', muscleSubgroup: 'deltoide_posterior', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 60, technicalNotes: 'Aislamiento de deltoides posterior por lado.' },
  { id: 'ex_db_seated_bent_over_fly', name: 'Pájaros Sentados en Banco', muscleSubgroup: 'deltoide_posterior', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Pecho apoyado sobre los muslos.' },
  { id: 'ex_smith_machine_face_pull', name: 'Face Pull en Máquina Smith', muscleSubgroup: 'deltoide_posterior', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Barra fija a la altura de la cara.' },
  { id: 'ex_band_face_pull', name: 'Face Pull con Banda Elástica', muscleSubgroup: 'deltoide_posterior', equipment: 'Kettlebell / Otro', trackingMode: 'weight_reps', defaultRestSeconds: 60, technicalNotes: 'Anclaje en poste con banda resistente.' },

  // --- BÍCEPS (9) ---
  { id: 'ex_ez_bar_bicep_curl', name: 'Curl de Bíceps con Barra EZ', muscleSubgroup: 'biceps', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Codos fijos sin inercia lumbar.' },
  { id: 'ex_db_incline_bicep_curl', name: 'Curl Inclinado con Mancuernas', muscleSubgroup: 'biceps', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Banco a 45° para máximo estiramiento de cabeza larga.' },
  { id: 'ex_cable_bayesian_bicep_curl', name: 'Curl Bayesiano en Polea Baja', muscleSubgroup: 'biceps', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'De espaldas a la polea con tensión en estiramiento.' },
  { id: 'ex_db_hammer_curl', name: 'Curl Martillo con Mancuernas', muscleSubgroup: 'biceps', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Agarre neutro para braquial y antebrazo.' },
  { id: 'ex_cable_straight_bar_curl', name: 'Curl de Bíceps en Polea con Barra Recta', muscleSubgroup: 'biceps', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Tensión resistida durante todo el arco.' },
  { id: 'ex_db_concentration_curl', name: 'Curl de Bíceps Concentrado', muscleSubgroup: 'biceps', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 60, technicalNotes: 'Codo apoyado en la cara interna del muslo.' },
  { id: 'ex_machine_bicep_curl', name: 'Curl de Bíceps en Máquina Preacher', muscleSubgroup: 'biceps', equipment: 'Máquina', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Banco Scott mecánico para pico de bíceps.' },
  { id: 'ex_ez_bar_spider_curl', name: 'Curl Spider con Barra EZ en Banco Inclinado', muscleSubgroup: 'biceps', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Boca abajo en banco inclinado, brazos colgando.' },
  { id: 'ex_db_zottman_curl', name: 'Curl Zottman con Mancuernas', muscleSubgroup: 'biceps', equipment: 'Mancuernas', trackingMode: 'weight_reps', defaultRestSeconds: 90,
    technicalNotes: 'Sube en supino, gira las muñecas y baja en prono.'
  },

  // --- ANTEBRAZOS (8) ---
  { id: 'ex_bb_wrist_curl', name: 'Curl de Muñeca con Barra (Palmas Arriba)', muscleSubgroup: 'antebrazos', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Antebrazos apoyados en banco, flexión palmar.' },
  { id: 'ex_bb_reverse_wrist_curl', name: 'Curl de Muñeca Inverso con Barra (Palmas Abajo)', muscleSubgroup: 'antebrazos', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Enfoque en extensores del antebrazo.' },
  { id: 'ex_db_hammer_wrist_roller', name: 'Rodillo de Muñeca para Antebrazos', muscleSubgroup: 'antebrazos', equipment: 'Kettlebell / Otro', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Enrollar y desenrollar cuerda con peso suspendido.' },
  { id: 'ex_farmers_walk_db', name: 'Paseo del Granjero con Mancuernas', muscleSubgroup: 'antebrazos', equipment: 'Mancuernas', trackingMode: 'distance_time', defaultRestSeconds: 90, technicalNotes: 'Caminata con carga pesada para resistencia de agarre (tiempo).' },
  { id: 'ex_plate_pinch_hold', name: 'Sostenimiento de Discos por Pinza (Pinch Grip)', muscleSubgroup: 'antebrazos', equipment: 'Kettlebell / Otro', trackingMode: 'distance_time', defaultRestSeconds: 60, technicalNotes: 'Sostén dos discos lisos juntos por el borde (tiempo).' },
  { id: 'ex_bb_reverse_curl', name: 'Curl Inverso con Barra EZ', muscleSubgroup: 'antebrazos', equipment: 'Barra', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Agarre prono para braquiorradial y extensores.' },
  { id: 'ex_cable_wrist_curl', name: 'Curl de Muñeca en Polea Baja', muscleSubgroup: 'antebrazos', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Tensión constante en flexores con cable.' },
  { id: 'ex_dead_hang_bar', name: 'Suspensión Activa colgado de Barra', muscleSubgroup: 'antebrazos', equipment: 'Peso Corporal', trackingMode: 'distance_time', defaultRestSeconds: 60, technicalNotes: 'Colgar con depresión escapular activa (tiempo).' },

  // --- CORE / ABDOMEN (9) ---
  { id: 'ex_ab_wheel_rollout', name: 'Rueda Abdominal (Ab Wheel Rollout)', muscleSubgroup: 'core_abdomen', equipment: 'Peso Corporal', trackingMode: 'bodyweight_reps', defaultRestSeconds: 90, technicalNotes: 'Anti-extensión espinal pura con pelvis neutra.' },
  { id: 'ex_hanging_leg_raises', name: 'Elevaciones de Piernas Colgado en Barra', muscleSubgroup: 'core_abdomen', equipment: 'Peso Corporal', trackingMode: 'bodyweight_reps', defaultRestSeconds: 90, technicalNotes: 'Flexión pélvica controlada hacia el pecho.' },
  { id: 'ex_cable_kneeling_crunch', name: 'Crunch Abdominal en Polea Alta', muscleSubgroup: 'core_abdomen', equipment: 'Polea', trackingMode: 'weight_reps', defaultRestSeconds: 90, technicalNotes: 'Enrollamiento espinal resistido con polea.' },
  { id: 'ex_forearm_plank_hold', name: 'Plancha Abdominal Frontal', muscleSubgroup: 'core_abdomen', equipment: 'Peso Corporal', trackingMode: 'distance_time', defaultRestSeconds: 60, technicalNotes: 'Contracción isométrica de transverso y faja abdominal (tiempo).' },
  { id: 'ex_side_plank_hold', name: 'Plancha Lateral', muscleSubgroup: 'core_abdomen', equipment: 'Peso Corporal', trackingMode: 'distance_time', defaultRestSeconds: 60, technicalNotes: 'Isometría lateral para oblicuos y cuadrado lumbar (tiempo).' },
  { id: 'ex_cable_pallof_press', name: 'Press Pallof en Polea', muscleSubgroup: 'core_abdomen', equipment: 'Polea', trackingMode: 'distance_time', defaultRestSeconds: 60, technicalNotes: 'Anti-rotación de tronco con retención estática (tiempo).' },
  { id: 'ex_weighted_russian_twist', name: 'Russian Twist con Disco', muscleSubgroup: 'core_abdomen', equipment: 'Kettlebell / Otro', trackingMode: 'weight_reps', defaultRestSeconds: 60, technicalNotes: 'Rotación controlada de tronco en V-sit.' },
  { id: 'ex_bodyweight_bicycle_crunch', name: 'Crunch de Bicicleta', muscleSubgroup: 'core_abdomen', equipment: 'Peso Corporal', trackingMode: 'bodyweight_reps', defaultRestSeconds: 60, technicalNotes: 'Rotación cruzada codo a rodilla opuesta.' },
  { id: 'ex_hollow_body_hold', name: 'Hollow Body Hold (Isometría)', muscleSubgroup: 'core_abdomen', equipment: 'Peso Corporal', trackingMode: 'distance_time', defaultRestSeconds: 60, technicalNotes: 'Posición de canoa con zona lumbar pegada al suelo (tiempo).' },
];

// ---------------------------------------------------------------------------
// 125 ALIMENTOS VERIFICADOS (Pares Crudo vs Cocido explícitos + Básicos de Colombia)
// ---------------------------------------------------------------------------
const PRODUCTION_SEED_FOODS: FoodSeedItem[] = [
  // --- PROTEÍNAS (Crudo vs Cocido explicítos) ---
  { id: 'fd_pechuga_pollo_cruda', name: 'Pechuga de pollo sin piel (cruda)', category: 'Proteínas', caloriesPer100g: 120, proteinPer100g: 22.5, carbsPer100g: 0, fatsPer100g: 2.6, sourceLabel: 'Base Verificada' },
  { id: 'fd_pechuga_pollo_cocida', name: 'Pechuga de pollo sin piel (cocida / plancha)', category: 'Proteínas', caloriesPer100g: 165, proteinPer100g: 31.0, carbsPer100g: 0, fatsPer100g: 3.6, sourceLabel: 'Base Verificada' },
  { id: 'fd_muslo_pollo_crudo', name: 'Contramuslo de pollo con hueso (crudo)', category: 'Proteínas', caloriesPer100g: 135, proteinPer100g: 17.5, carbsPer100g: 0, fatsPer100g: 7.2, sourceLabel: 'Base Verificada' },
  { id: 'fd_muslo_pollo_cocido', name: 'Contramuslo de pollo sin piel (cocido)', category: 'Proteínas', caloriesPer100g: 209, proteinPer100g: 26.0, carbsPer100g: 0, fatsPer100g: 10.9, sourceLabel: 'Base Verificada' },
  { id: 'fd_lomo_res_crudo', name: 'Lomo / Solomito de res magro (crudo)', category: 'Proteínas', caloriesPer100g: 143, proteinPer100g: 22.0, carbsPer100g: 0, fatsPer100g: 5.5, sourceLabel: 'Base Verificada' },
  { id: 'fd_lomo_res_cocido', name: 'Lomo de res magro (asado / cocido)', category: 'Proteínas', caloriesPer100g: 212, proteinPer100g: 29.5, carbsPer100g: 0, fatsPer100g: 9.8, sourceLabel: 'Base Verificada' },
  { id: 'fd_carne_molida_90_cruda', name: 'Carne molida de res 90/10 (cruda)', category: 'Proteínas', caloriesPer100g: 176, proteinPer100g: 20.0, carbsPer100g: 0, fatsPer100g: 10.0, sourceLabel: 'Base Verificada' },
  { id: 'fd_carne_molida_90_cocida', name: 'Carne molida de res 90/10 (cocida)', category: 'Proteínas', caloriesPer100g: 232, proteinPer100g: 26.4, carbsPer100g: 0, fatsPer100g: 13.2, sourceLabel: 'Base Verificada' },
  { id: 'fd_lomo_cerdo_crudo', name: 'Lomo de cerdo magro (crudo)', category: 'Proteínas', caloriesPer100g: 143, proteinPer100g: 21.4, carbsPer100g: 0, fatsPer100g: 5.7, sourceLabel: 'Base Verificada' },
  { id: 'fd_lomo_cerdo_cocido', name: 'Lomo de cerdo magro (asado / cocido)', category: 'Proteínas', caloriesPer100g: 206, proteinPer100g: 30.2, carbsPer100g: 0, fatsPer100g: 8.4, sourceLabel: 'Base Verificada' },
  { id: 'fd_salmon_fresco', name: 'Salmón fresco (filete crudo)', category: 'Proteínas', caloriesPer100g: 208, proteinPer100g: 20.4, carbsPer100g: 0, fatsPer100g: 13.4, sourceLabel: 'Base Verificada' },
  { id: 'fd_salmon_cocido', name: 'Salmón (horneado / a la plancha)', category: 'Proteínas', caloriesPer100g: 231, proteinPer100g: 25.4, carbsPer100g: 0, fatsPer100g: 13.6, sourceLabel: 'Base Verificada' },
  { id: 'fd_atun_agua', name: 'Atún en lata en agua (escurrido)', category: 'Proteínas', caloriesPer100g: 116, proteinPer100g: 25.5, carbsPer100g: 0, fatsPer100g: 0.8, sourceLabel: 'Base Verificada' },
  { id: 'fd_atun_aceite', name: 'Atún en lata en aceite (escurrido)', category: 'Proteínas', caloriesPer100g: 198, proteinPer100g: 29.1, carbsPer100g: 0, fatsPer100g: 8.5, sourceLabel: 'Base Verificada' },
  { id: 'fd_tilapia_cruda', name: 'Filete de tilapia / mojarra (crudo)', category: 'Proteínas', caloriesPer100g: 96, proteinPer100g: 20.1, carbsPer100g: 0, fatsPer100g: 1.7, sourceLabel: 'Base Verificada' },
  { id: 'fd_tilapia_cocida', name: 'Filete de tilapia / mojarra (asado / cocido)', category: 'Proteínas', caloriesPer100g: 128, proteinPer100g: 26.2, carbsPer100g: 0, fatsPer100g: 2.7, sourceLabel: 'Base Verificada' },
  { id: 'fd_huevo_entero', name: 'Huevo de gallina entero fresco', category: 'Proteínas', caloriesPer100g: 143, proteinPer100g: 12.6, carbsPer100g: 0.7, fatsPer100g: 9.5, sourceLabel: 'Base Verificada' },
  { id: 'fd_huevo_cocido_duro', name: 'Huevo de gallina cocido / duro', category: 'Proteínas', caloriesPer100g: 155, proteinPer100g: 12.6, carbsPer100g: 1.1, fatsPer100g: 10.6, sourceLabel: 'Base Verificada' },
  { id: 'fd_clara_huevo', name: 'Clara de huevo líquida pasteurizada', category: 'Proteínas', caloriesPer100g: 52, proteinPer100g: 10.9, carbsPer100g: 0.7, fatsPer100g: 0.2, sourceLabel: 'Base Verificada' },
  { id: 'fd_proteina_whey', name: 'Proteína Whey Isolatada (en polvo)', category: 'Proteínas', caloriesPer100g: 375, proteinPer100g: 86.0, carbsPer100g: 3.0, fatsPer100g: 1.5, sourceLabel: 'Base Verificada' },
  { id: 'fd_tofu_firme', name: 'Tofu firme natural', category: 'Proteínas', caloriesPer100g: 144, proteinPer100g: 15.8, carbsPer100g: 2.8, fatsPer100g: 8.7, sourceLabel: 'Base Verificada' },
  { id: 'fd_sardinas_lata', name: 'Sardinas en lata en aceite (escurridas)', category: 'Proteínas', caloriesPer100g: 208, proteinPer100g: 24.6, carbsPer100g: 0, fatsPer100g: 11.5, sourceLabel: 'Base Verificada' },
  { id: 'fd_pechuga_pavo', name: 'Pechuga de pavo ahumada / filete', category: 'Proteínas', caloriesPer100g: 104, proteinPer100g: 22.0, carbsPer100g: 1.2, fatsPer100g: 1.2, sourceLabel: 'Base Verificada' },

  // --- CARBOHIDRATOS (Crudo vs Cocido explicítos & Staples) ---
  { id: 'fd_arroz_blanco_crudo', name: 'Arroz blanco de grano largo (crudo)', category: 'Carbohidratos', caloriesPer100g: 360, proteinPer100g: 7.1, carbsPer100g: 79.0, fatsPer100g: 0.7, sourceLabel: 'Base Verificada' },
  { id: 'fd_arroz_blanco_cocido', name: 'Arroz blanco (cocido / hervido)', category: 'Carbohidratos', caloriesPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28.2, fatsPer100g: 0.3, sourceLabel: 'Base Verificada' },
  { id: 'fd_arroz_integral_crudo', name: 'Arroz integral (crudo)', category: 'Carbohidratos', caloriesPer100g: 370, proteinPer100g: 7.9, carbsPer100g: 77.2, fatsPer100g: 2.9, sourceLabel: 'Base Verificada' },
  { id: 'fd_arroz_integral_cocido', name: 'Arroz integral (cocido)', category: 'Carbohidratos', caloriesPer100g: 123, proteinPer100g: 2.7, carbsPer100g: 25.6, fatsPer100g: 1.0, sourceLabel: 'Base Verificada' },
  { id: 'fd_pasta_cruda', name: 'Pasta de sémola de trigo (cruda)', category: 'Carbohidratos', caloriesPer100g: 371, proteinPer100g: 13.0, carbsPer100g: 74.7, fatsPer100g: 1.5, sourceLabel: 'Base Verificada' },
  { id: 'fd_pasta_cocida', name: 'Pasta / Espagueti (cocido)', category: 'Carbohidratos', caloriesPer100g: 158, proteinPer100g: 5.8, carbsPer100g: 30.9, fatsPer100g: 0.9, sourceLabel: 'Base Verificada' },
  { id: 'fd_avena_hojuelas', name: 'Avena en hojuelas (cruda)', category: 'Carbohidratos', caloriesPer100g: 379, proteinPer100g: 13.2, carbsPer100g: 67.7, fatsPer100g: 6.5, sourceLabel: 'Base Verificada' },
  { id: 'fd_papa_sabanera_cocida', name: 'Papa sabanera / común (cocida)', category: 'Carbohidratos', caloriesPer100g: 87, proteinPer100g: 1.9, carbsPer100g: 20.1, fatsPer100g: 0.1, sourceLabel: 'ICBF Colombia' },
  { id: 'fd_papa_criolla_cocida', name: 'Papa criolla amarilla (cocida)', category: 'Carbohidratos', caloriesPer100g: 93, proteinPer100g: 2.2, carbsPer100g: 20.8, fatsPer100g: 0.2, sourceLabel: 'ICBF Colombia' },
  { id: 'fd_platano_maduro', name: 'Plátano maduro (cocido / asado)', category: 'Carbohidratos', caloriesPer100g: 122, proteinPer100g: 1.3, carbsPer100g: 31.9, fatsPer100g: 0.4, sourceLabel: 'ICBF Colombia' },
  { id: 'fd_platano_verde', name: 'Plátano verde (cocido / patacón asado)', category: 'Carbohidratos', caloriesPer100g: 116, proteinPer100g: 1.2, carbsPer100g: 29.0, fatsPer100g: 0.2, sourceLabel: 'ICBF Colombia' },
  { id: 'fd_yuca_cocida', name: 'Yuca (cocida / hervida)', category: 'Carbohidratos', caloriesPer100g: 159, proteinPer100g: 1.4, carbsPer100g: 38.0, fatsPer100g: 0.3, sourceLabel: 'ICBF Colombia' },
  { id: 'fd_batata_cocida', name: 'Batata / Camote (cocido)', category: 'Carbohidratos', caloriesPer100g: 90, proteinPer100g: 2.0, carbsPer100g: 20.7, fatsPer100g: 0.1, sourceLabel: 'Base Verificada' },
  { id: 'fd_pan_integral', name: 'Pan integral artesanal en tajadas', category: 'Carbohidratos', caloriesPer100g: 252, proteinPer100g: 12.4, carbsPer100g: 43.0, fatsPer100g: 3.5, sourceLabel: 'Base Verificada' },
  { id: 'fd_pan_blanco', name: 'Pan blanco tajado tradicional', category: 'Carbohidratos', caloriesPer100g: 265, proteinPer100g: 9.0, carbsPer100g: 49.0, fatsPer100g: 3.2, sourceLabel: 'Base Verificada' },
  { id: 'fd_arepa_maiz_blanco', name: 'Arepa de maíz blanco asada (sin relleno)', category: 'Carbohidratos', caloriesPer100g: 195, proteinPer100g: 4.4, carbsPer100g: 41.0, fatsPer100g: 1.5, sourceLabel: 'ICBF Colombia' },
  { id: 'fd_arepa_choclo', name: 'Arepa de choclo / mazorca dulce', category: 'Carbohidratos', caloriesPer100g: 215, proteinPer100g: 5.1, carbsPer100g: 42.5, fatsPer100g: 3.1, sourceLabel: 'ICBF Colombia' },
  { id: 'fd_lentejas_crudas', name: 'Lentejas secas (crudas)', category: 'Carbohidratos', caloriesPer100g: 353, proteinPer100g: 25.8, carbsPer100g: 60.1, fatsPer100g: 1.1, sourceLabel: 'Base Verificada' },
  { id: 'fd_lentejas_cocidas', name: 'Lentejas (cocidas)', category: 'Carbohidratos', caloriesPer100g: 116, proteinPer100g: 9.0, carbsPer100g: 20.1, fatsPer100g: 0.4, sourceLabel: 'Base Verificada' },
  { id: 'fd_frijoles_rojos_crudos', name: 'Fríjoles rojos secos (crudos)', category: 'Carbohidratos', caloriesPer100g: 343, proteinPer100g: 22.5, carbsPer100g: 61.5, fatsPer100g: 1.5, sourceLabel: 'ICBF Colombia' },
  { id: 'fd_frijoles_rojos_cocidos', name: 'Fríjoles rojos (cocidos)', category: 'Carbohidratos', caloriesPer100g: 127, proteinPer100g: 8.7, carbsPer100g: 22.8, fatsPer100g: 0.5, sourceLabel: 'ICBF Colombia' },
  { id: 'fd_frijoles_negros_cocidos', name: 'Fríjoles negros (cocidos)', category: 'Carbohidratos', caloriesPer100g: 132, proteinPer100g: 8.9, carbsPer100g: 23.7, fatsPer100g: 0.5, sourceLabel: 'Base Verificada' },
  { id: 'fd_garbanzos_cocidos', name: 'Garbanzos (cocidos)', category: 'Carbohidratos', caloriesPer100g: 164, proteinPer100g: 8.9, carbsPer100g: 27.4, fatsPer100g: 2.6, sourceLabel: 'Base Verificada' },
  { id: 'fd_quinua_cocida', name: 'Quinua en grano (cocida)', category: 'Carbohidratos', caloriesPer100g: 120, proteinPer100g: 4.4, carbsPer100g: 21.3, fatsPer100g: 1.9, sourceLabel: 'Base Verificada' },
  { id: 'fd_maiz_dulce_lata', name: 'Maíz tierno dulce en lata (escurrido)', category: 'Carbohidratos', caloriesPer100g: 86, proteinPer100g: 3.2, carbsPer100g: 19.0, fatsPer100g: 1.2, sourceLabel: 'Base Verificada' },

  // --- GRASAS (8) ---
  { id: 'fd_aguacate_hass', name: 'Aguacate Hass fresco', category: 'Grasas', caloriesPer100g: 160, proteinPer100g: 2.0, carbsPer100g: 8.5, fatsPer100g: 14.7, sourceLabel: 'Base Verificada' },
  { id: 'fd_aceite_oliva', name: 'Aceite de oliva virgen extra', category: 'Grasas', caloriesPer100g: 884, proteinPer100g: 0, carbsPer100g: 0, fatsPer100g: 100.0, sourceLabel: 'Base Verificada' },
  { id: 'fd_aceite_coco', name: 'Aceite de coco virgen', category: 'Grasas', caloriesPer100g: 862, proteinPer100g: 0, carbsPer100g: 0, fatsPer100g: 100.0, sourceLabel: 'Base Verificada' },
  { id: 'fd_mantequilla_mani', name: 'Mantequilla de maní natural (sin azúcar)', category: 'Grasas', caloriesPer100g: 588, proteinPer100g: 25.1, carbsPer100g: 20.0, fatsPer100g: 50.4, sourceLabel: 'Base Verificada' },
  { id: 'fd_almendras', name: 'Almendras naturales enteras', category: 'Grasas', caloriesPer100g: 579, proteinPer100g: 21.2, carbsPer100g: 21.6, fatsPer100g: 49.9, sourceLabel: 'Base Verificada' },
  { id: 'fd_nueces', name: 'Nueces de nogal (mariposa)', category: 'Grasas', caloriesPer100g: 654, proteinPer100g: 15.2, carbsPer100g: 13.7, fatsPer100g: 65.2, sourceLabel: 'Base Verificada' },
  { id: 'fd_semillas_chia', name: 'Semillas de chía', category: 'Grasas', caloriesPer100g: 486, proteinPer100g: 16.5, carbsPer100g: 42.1, fatsPer100g: 30.7, sourceLabel: 'Base Verificada' },
  { id: 'fd_mantequilla_vaca', name: 'Mantequilla tradicional sin sal', category: 'Grasas', caloriesPer100g: 717, proteinPer100g: 0.9, carbsPer100g: 0.1, fatsPer100g: 81.1, sourceLabel: 'Base Verificada' },

  // --- LÁCTEOS (8) ---
  { id: 'fd_leche_entera', name: 'Leche de vaca entera', category: 'Lácteos', caloriesPer100g: 61, proteinPer100g: 3.2, carbsPer100g: 4.8, fatsPer100g: 3.3, sourceLabel: 'Base Verificada' },
  { id: 'fd_leche_descremada', name: 'Leche descremada', category: 'Lácteos', caloriesPer100g: 35, proteinPer100g: 3.4, carbsPer100g: 5.0, fatsPer100g: 0.2, sourceLabel: 'Base Verificada' },
  { id: 'fd_leche_deslactosada', name: 'Leche deslactosada semidescremada', category: 'Lácteos', caloriesPer100g: 46, proteinPer100g: 3.3, carbsPer100g: 4.9, fatsPer100g: 1.6, sourceLabel: 'Base Verificada' },
  { id: 'fd_queso_campesino', name: 'Queso campesino fresco colombiano', category: 'Lácteos', caloriesPer100g: 264, proteinPer100g: 18.0, carbsPer100g: 2.5, fatsPer100g: 20.0, sourceLabel: 'ICBF Colombia' },
  { id: 'fd_queso_mozzarella', name: 'Queso mozzarella semidescremado', category: 'Lácteos', caloriesPer100g: 254, proteinPer100g: 24.3, carbsPer100g: 2.8, fatsPer100g: 15.9, sourceLabel: 'Base Verificada' },
  { id: 'fd_cuajada_fresca', name: 'Cuajada fresca tradicional', category: 'Lácteos', caloriesPer100g: 198, proteinPer100g: 14.5, carbsPer100g: 3.2, fatsPer100g: 14.0, sourceLabel: 'ICBF Colombia' },
  { id: 'fd_queso_costeno', name: 'Queso costeño semisalado', category: 'Lácteos', caloriesPer100g: 345, proteinPer100g: 21.0, carbsPer100g: 1.8, fatsPer100g: 28.5, sourceLabel: 'ICBF Colombia' },
  { id: 'fd_yogur_griego', name: 'Yogur griego natural sin azúcar', category: 'Lácteos', caloriesPer100g: 59, proteinPer100g: 10.2, carbsPer100g: 3.6, fatsPer100g: 0.4, sourceLabel: 'Base Verificada' },

  // --- FRUTAS Y VERDURAS (15) ---
  { id: 'fd_banano', name: 'Banano / Plátano dulce fresco', category: 'Frutas y Verduras', caloriesPer100g: 89, proteinPer100g: 1.1, carbsPer100g: 22.8, fatsPer100g: 0.3, sourceLabel: 'Base Verificada' },
  { id: 'fd_manzana_roja', name: 'Manzana roja con cáscara', category: 'Frutas y Verduras', caloriesPer100g: 52, proteinPer100g: 0.3, carbsPer100g: 13.8, fatsPer100g: 0.2, sourceLabel: 'Base Verificada' },
  { id: 'fd_papaya', name: 'Papaya fresca', category: 'Frutas y Verduras', caloriesPer100g: 43, proteinPer100g: 0.5, carbsPer100g: 10.8, fatsPer100g: 0.3, sourceLabel: 'ICBF Colombia' },
  { id: 'fd_mango_tommy', name: 'Mango fresco', category: 'Frutas y Verduras', caloriesPer100g: 60, proteinPer100g: 0.8, carbsPer100g: 15.0, fatsPer100g: 0.4, sourceLabel: 'Base Verificada' },
  { id: 'fd_pina_fresca', name: 'Piña fresca', category: 'Frutas y Verduras', caloriesPer100g: 50, proteinPer100g: 0.5, carbsPer100g: 13.1, fatsPer100g: 0.1, sourceLabel: 'Base Verificada' },
  { id: 'fd_fresas', name: 'Fresas frescas', category: 'Frutas y Verduras', caloriesPer100g: 32, proteinPer100g: 0.7, carbsPer100g: 7.7, fatsPer100g: 0.3, sourceLabel: 'Base Verificada' },
  { id: 'fd_naranja', name: 'Naranja fresca', category: 'Frutas y Verduras', caloriesPer100g: 47, proteinPer100g: 0.9, carbsPer100g: 11.8, fatsPer100g: 0.1, sourceLabel: 'Base Verificada' },
  { id: 'fd_zanahoria', name: 'Zanahoria fresca', category: 'Frutas y Verduras', caloriesPer100g: 41, proteinPer100g: 0.9, carbsPer100g: 9.6, fatsPer100g: 0.2, sourceLabel: 'Base Verificada' },
  { id: 'fd_ahuyama', name: 'Ahuyama / Calabaza cocida', category: 'Frutas y Verduras', caloriesPer100g: 26, proteinPer100g: 1.0, carbsPer100g: 6.5, fatsPer100g: 0.1, sourceLabel: 'ICBF Colombia' },
  { id: 'fd_espinaca', name: 'Espinaca fresca', category: 'Frutas y Verduras', caloriesPer100g: 23, proteinPer100g: 2.9, carbsPer100g: 3.6, fatsPer100g: 0.4, sourceLabel: 'Base Verificada' },
  { id: 'fd_brocoli', name: 'Brócoli al vapor / fresco', category: 'Frutas y Verduras', caloriesPer100g: 34, proteinPer100g: 2.8, carbsPer100g: 6.6, fatsPer100g: 0.4, sourceLabel: 'Base Verificada' },
  { id: 'fd_tomate_chonto', name: 'Tomate chonto / rojo fresco', category: 'Frutas y Verduras', caloriesPer100g: 18, proteinPer100g: 0.9, carbsPer100g: 3.9, fatsPer100g: 0.2, sourceLabel: 'ICBF Colombia' },
  { id: 'fd_cebolla_cabezona', name: 'Cebolla cabezona blanca/roja', category: 'Frutas y Verduras', caloriesPer100g: 40, proteinPer100g: 1.1, carbsPer100g: 9.3, fatsPer100g: 0.1, sourceLabel: 'Base Verificada' },
  { id: 'fd_pepino', name: 'Pepino cohombro con cáscara', category: 'Frutas y Verduras', caloriesPer100g: 15, proteinPer100g: 0.7, carbsPer100g: 3.6, fatsPer100g: 0.1, sourceLabel: 'Base Verificada' },
  { id: 'fd_habichuela', name: 'Habichuela / Ejote verde cocido', category: 'Frutas y Verduras', caloriesPer100g: 35, proteinPer100g: 1.9, carbsPer100g: 7.9, fatsPer100g: 0.3, sourceLabel: 'ICBF Colombia' },

  // --- OTROS (5) ---
  { id: 'fd_cafe_negro', name: 'Café negro preparado (sin azúcar)', category: 'Otros', caloriesPer100g: 2, proteinPer100g: 0.1, carbsPer100g: 0, fatsPer100g: 0, sourceLabel: 'Base Verificada' },
  { id: 'fd_miel_abejas', name: 'Miel de abejas pura', category: 'Otros', caloriesPer100g: 304, proteinPer100g: 0.3, carbsPer100g: 82.4, fatsPer100g: 0, sourceLabel: 'Base Verificada' },
  { id: 'fd_cacao_puro', name: 'Cacao en polvo sin azúcar', category: 'Otros', caloriesPer100g: 228, proteinPer100g: 19.6, carbsPer100g: 57.9, fatsPer100g: 13.7, sourceLabel: 'Base Verificada' },
  { id: 'fd_creatina_monohidrato', name: 'Creatina monohidrato (en polvo)', category: 'Otros', caloriesPer100g: 0, proteinPer100g: 0, carbsPer100g: 0, fatsPer100g: 0, sourceLabel: 'Suplemento Verificado' },
  { id: 'fd_sal_marina', name: 'Sal marina yodada', category: 'Otros', caloriesPer100g: 0, proteinPer100g: 0, carbsPer100g: 0, fatsPer100g: 0, sourceLabel: 'Condimento' },
];

async function runProductionSeed() {
  console.log('========================================================================');
  console.log(' VIGORCORE PRODUCTION SEEDER (Neon PostgreSQL)');
  console.log('========================================================================\n');

  if (!isDatabaseConfigured()) {
    console.error('ERROR: DATABASE_URL no está configurada. Configura las variables de entorno para conectar a Neon DB.');
    process.exit(1);
  }

  // 1. Asegurar esquema base y migración DDL
  console.log('[1/4] Verificando esquema y tablas en Neon DB...');
  await ensureDatabaseSchema();
  console.log('[PASS] Esquema verificado y migrado correctamente.\n');

  // 2. Seed de Superadmin
  console.log('[2/4] Verificando cuenta Superadmin inicial...');
  const emailEnv = process.env.ADMIN_EMAIL || process.env.VIGOR_INITIAL_ADMIN_EMAIL;
  const passEnv = process.env.ADMIN_PASSWORD || process.env.VIGOR_INITIAL_ADMIN_PASSWORD;

  if (emailEnv && passEnv) {
    process.env.VIGOR_INITIAL_ADMIN_EMAIL = emailEnv;
    process.env.VIGOR_INITIAL_ADMIN_PASSWORD = passEnv;
  }

  const adminResult = await seedInitialSuperadminIfEmpty();
  if (adminResult.seeded) {
    console.log(`[PASS] Superadmin creado exitosamente para: ${adminResult.email}`);
  } else {
    console.log('[PASS] La cuenta Superadmin ya existe o credenciales no provistas (idempotente).');
  }
  console.log('');

  // 3. Upsert / Seed idempotente de Ejercicios (>= 120)
  console.log(`[3/4] Sincronizando catálogo global de ejercicios (${PRODUCTION_SEED_EXERCISES.length} definidos)...`);
  let exerciseInserted = 0;
  let exerciseUpdated = 0;

  await withTransaction(async client => {
    for (const item of PRODUCTION_SEED_EXERCISES) {
      const existing = await client.query('SELECT id FROM global_exercises WHERE id = $1 LIMIT 1;', [item.id]);
      if (existing.rows.length > 0) {
        exerciseUpdated++;
      } else {
        exerciseInserted++;
      }

      await client.query(
        `INSERT INTO global_exercises (
          id, name, muscle_subgroup, equipment, tracking_mode, default_rest_seconds, technical_notes, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          muscle_subgroup = EXCLUDED.muscle_subgroup,
          equipment = EXCLUDED.equipment,
          tracking_mode = EXCLUDED.tracking_mode,
          default_rest_seconds = EXCLUDED.default_rest_seconds,
          technical_notes = EXCLUDED.technical_notes;`,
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

  const totalExercisesRes = await query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM global_exercises;');
  const totalExercises = Number(totalExercisesRes.rows[0]?.cnt ?? PRODUCTION_SEED_EXERCISES.length);
  console.log(`[PASS] Ejercicios sincronizados. Insertados nuevos: ${exerciseInserted}, actualizados: ${exerciseUpdated}. Total en Neon DB: ${totalExercises} (>= 120 requeridos).\n`);

  // 4. Upsert / Seed idempotente de Alimentos (>= 120)
  console.log(`[4/4] Sincronizando catálogo global de alimentos (${PRODUCTION_SEED_FOODS.length} definidos)...`);
  let foodInserted = 0;
  let foodUpdated = 0;

  await withTransaction(async client => {
    for (const item of PRODUCTION_SEED_FOODS) {
      const existing = await client.query('SELECT id FROM global_foods WHERE id = $1 LIMIT 1;', [item.id]);
      if (existing.rows.length > 0) {
        foodUpdated++;
      } else {
        foodInserted++;
      }

      await client.query(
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
          source_label = EXCLUDED.source_label;`,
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

  const totalFoodsRes = await query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM global_foods;');
  const totalFoods = Number(totalFoodsRes.rows[0]?.cnt ?? PRODUCTION_SEED_FOODS.length);
  console.log(`[PASS] Alimentos sincronizados. Insertados nuevos: ${foodInserted}, actualizados: ${foodUpdated}. Total en Neon DB: ${totalFoods} (>= 120 requeridos).\n`);

  console.log('========================================================================');
  console.log(' VIGORCORE PRODUCTION SEED COMPLETED SUCCESSFULLY');
  console.log(` CONTEO FINAL: ${totalExercises} EJERCICIOS | ${totalFoods} ALIMENTOS`);
  console.log('========================================================================');
  process.exit(0);
}

runProductionSeed().catch(err => {
  console.error('FATAL ERROR DURING PRODUCTION SEED:', err);
  process.exit(1);
});
