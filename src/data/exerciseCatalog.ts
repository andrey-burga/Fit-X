import {
  EquipmentRequired,
  ExerciseItem,
  ExerciseTrackingMode,
  HybridExerciseRecord,
  MovementPattern,
  MuscleGroup,
  MUSCLE_SUBGROUP_LABELS,
  matchesMuscleFilter,
  normalizeMuscleSubgroup,
} from '../types/workout';

export const EXERCISE_CATALOG: ExerciseItem[] = [
  // ========================================================
  // 1. PECTORAL & EMPUJE HORIZONTAL
  // ========================================================
  {
    id: 'barbell_bench_press',
    name: 'Press de Banca Plano con Barra',
    muscleGroup: 'pectoral',
    secondaryMuscles: ['triceps', 'deltoide_anterior'],
    movementPattern: 'empuje_horizontal',
    equipment: 'barra',
    instructions: [
      'Apoya los pies firmes en el suelo y genera retracción escapular activa en el banco.',
      'Baja la barra de forma controlada (fase excéntrica de 2-3 s) hasta rozar el tercio inferior del esternón.',
      'Empuja con fuerza explosiva siguiendo una trayectoria suave en J invertida sin perder la estabilidad escapular.',
    ],
    variants: ['dumbbell_bench_press', 'machine_chest_press', 'weighted_dips'],
  },
  {
    id: 'dumbbell_bench_press',
    name: 'Press Plano con Mancuernas',
    muscleGroup: 'pectoral',
    secondaryMuscles: ['triceps', 'deltoide_anterior'],
    movementPattern: 'empuje_horizontal',
    equipment: 'mancuerna',
    instructions: [
      'Permite mayor libertad en la articulación del hombro y convergencia natural en el punto álgido.',
      'Controla el descenso profundo asegurando una buena apertura torácica sin hiperextensión articular.',
    ],
    variants: ['barbell_bench_press', 'machine_chest_press'],
  },
  {
    id: 'incline_dumbbell_press',
    name: 'Press Inclinado con Mancuernas (30°)',
    muscleGroup: 'pectoral',
    secondaryMuscles: ['deltoide_anterior', 'triceps'],
    movementPattern: 'empuje_horizontal',
    equipment: 'mancuerna',
    instructions: [
      'Ajusta el banco entre 30° y 45° para enfatizar el haz clavicular del pectoral mayor.',
      'Mantén los codos a unos 45°-60° respecto al torso durante todo el recorrido.',
    ],
    variants: ['incline_barbell_press', 'machine_chest_press'],
  },
  {
    id: 'incline_barbell_press',
    name: 'Press de Banca Inclinado con Barra',
    muscleGroup: 'pectoral',
    secondaryMuscles: ['deltoide_anterior', 'triceps'],
    movementPattern: 'empuje_horizontal',
    equipment: 'barra',
    instructions: [
      'Mantén tensión constante en el haz clavicular y una base plantar estable.',
    ],
    variants: ['incline_dumbbell_press'],
  },
  {
    id: 'weighted_dips',
    name: 'Fondos en Paralelas (Enfoque Pectoral)',
    muscleGroup: 'pectoral',
    secondaryMuscles: ['triceps', 'deltoide_anterior'],
    movementPattern: 'empuje_horizontal',
    equipment: 'peso_corporal',
    instructions: [
      'Inclina el torso ligeramente hacia adelante y separa levemente los codos para solicitar el pectoral inferior.',
      'Desciende hasta alcanzar al menos los 90° de flexión en el codo de forma controlada.',
    ],
    variants: ['barbell_bench_press', 'machine_chest_press'],
  },
  {
    id: 'machine_chest_press',
    name: 'Press de Pecho en Máquina Convergente',
    muscleGroup: 'pectoral',
    secondaryMuscles: ['triceps', 'deltoide_anterior'],
    movementPattern: 'empuje_horizontal',
    equipment: 'maquina',
    instructions: [
      'Excelente estabilidad para reclutamiento mecánico estricto hasta el fallo muscular seguro.',
    ],
    variants: ['barbell_bench_press', 'dumbbell_bench_press'],
  },
  {
    id: 'cable_chest_flyes',
    name: 'Cruces de Pecho en Polea Media',
    muscleGroup: 'pectoral',
    secondaryMuscles: ['deltoide_anterior'],
    movementPattern: 'aislamiento',
    equipment: 'polea',
    instructions: [
      'Tensión constante en aducción horizontal del brazo; aprieta 1 segundo en contracción máxima.',
    ],
    variants: ['machine_pec_deck'],
  },
  {
    id: 'machine_pec_deck',
    name: 'Aperturas en Máquina Contractora (Pec Deck)',
    muscleGroup: 'pectoral',
    secondaryMuscles: ['deltoide_anterior'],
    movementPattern: 'aislamiento',
    equipment: 'maquina',
    instructions: [
      'Ajusta la altura del sillín para que los brazos queden paralelos al suelo en la trayectoria media.',
    ],
    variants: ['cable_chest_flyes'],
  },

  // ========================================================
  // 2. DORSAL ANCHO & ESPALDA ALTA / TRAPECIO
  // ========================================================
  {
    id: 'pendlay_barbell_row',
    name: 'Remo con Barra Pendlay (90°)',
    muscleGroup: 'espalda_alta_trapecio',
    secondaryMuscles: ['dorsal_ancho', 'biceps', 'core_abdomen'],
    movementPattern: 'traccion_horizontal',
    equipment: 'barra',
    instructions: [
      'Torso estrictamente paralelo al suelo, cada repetición parte de parada muerta en el piso.',
      'Tracciona con romboides, trapecio medio y dorsales sin balanceo lumbar compensatorio.',
    ],
    variants: ['chest_supported_tbar_row', 'single_arm_dumbbell_row'],
  },
  {
    id: 'single_arm_dumbbell_row',
    name: 'Remo con Mancuerna Unilateral',
    muscleGroup: 'dorsal_ancho',
    secondaryMuscles: ['espalda_alta_trapecio', 'biceps', 'deltoide_posterior'],
    movementPattern: 'traccion_horizontal',
    equipment: 'mancuerna',
    instructions: [
      'Permite corregir asimetrías y maximizar el rango de recorrido llevando el codo hacia la cadera.',
    ],
    variants: ['pendlay_barbell_row', 'cable_seated_row'],
  },
  {
    id: 'cable_seated_row',
    name: 'Remo en Polea Baja Sentado (Agarre Neutro)',
    muscleGroup: 'dorsal_ancho',
    secondaryMuscles: ['espalda_alta_trapecio', 'biceps'],
    movementPattern: 'traccion_horizontal',
    equipment: 'polea',
    instructions: [
      'Mantén el pecho erguido, proyecta los codos hacia atrás y retrae las escápulas en la contracción.',
    ],
    variants: ['pendlay_barbell_row', 'chest_supported_tbar_row'],
  },
  {
    id: 'chest_supported_tbar_row',
    name: 'Remo en Barra T con Pecho Apoyado',
    muscleGroup: 'espalda_alta_trapecio',
    secondaryMuscles: ['dorsal_ancho', 'biceps', 'deltoide_posterior'],
    movementPattern: 'traccion_horizontal',
    equipment: 'maquina',
    instructions: [
      'Elimina la fatiga de los erectores espinales, permitiendo máxima sobrecarga en espalda alta, romboides y trapecio medio.',
    ],
    variants: ['pendlay_barbell_row', 'cable_seated_row'],
  },
  {
    id: 'barbell_shrugs',
    name: 'Encogimientos de Trapecio con Barra o Mancuernas',
    muscleGroup: 'espalda_alta_trapecio',
    secondaryMuscles: ['antebrazos'],
    movementPattern: 'aislamiento',
    equipment: 'barra',
    instructions: [
      'Eleva los hombros hacia las orejas con ligera retracción escapular y sostén 1 segundo arriba sin rotar.',
    ],
    variants: ['chest_supported_tbar_row'],
  },
  {
    id: 'pull_ups_neutral',
    name: 'Dominadas con Agarre Neutro / Prono',
    muscleGroup: 'dorsal_ancho',
    secondaryMuscles: ['biceps', 'core_abdomen'],
    movementPattern: 'traccion_vertical',
    equipment: 'peso_corporal',
    instructions: [
      'Extiende por completo los brazos al inicio para estiramiento dorsal completo.',
      'Tracciona liderando con el pecho hacia la barra hasta superar la barbilla.',
    ],
    variants: ['lat_pulldown_wide'],
  },
  {
    id: 'lat_pulldown_wide',
    name: 'Jalón al Pecho en Polea Alta',
    muscleGroup: 'dorsal_ancho',
    secondaryMuscles: ['espalda_alta_trapecio', 'biceps'],
    movementPattern: 'traccion_vertical',
    equipment: 'polea',
    instructions: [
      'Torso levemente inclinado hacia atrás (10-15°); tracciona hacia las clavículas con codos apuntando al suelo.',
    ],
    variants: ['pull_ups_neutral'],
  },
  {
    id: 'close_grip_lat_pulldown',
    name: 'Jalón en Polea Alta con Agarre Cerrado Neutro',
    muscleGroup: 'dorsal_ancho',
    secondaryMuscles: ['biceps'],
    movementPattern: 'traccion_vertical',
    equipment: 'polea',
    instructions: [
      'Enfocado en las fibras iliocostales del dorsal ancho con trayectoria cerrada pegada al cuerpo.',
    ],
    variants: ['lat_pulldown_wide'],
  },

  // ========================================================
  // 3. DELTOIDES (ANTERIOR, LATERAL, POSTERIOR)
  // ========================================================
  {
    id: 'standing_overhead_press',
    name: 'Press Militar de Pie con Barra (OHP)',
    muscleGroup: 'deltoide_anterior',
    secondaryMuscles: ['triceps', 'deltoide_lateral', 'core_abdomen'],
    movementPattern: 'empuje_vertical',
    equipment: 'barra',
    instructions: [
      'Glúteos y abdomen fuertemente contraídos para proteger la zona lumbar.',
      'Empuja la barra verticalmente pasando justo frente al rostro y bloquea sobre la cabeza alineado a la columna.',
    ],
    variants: ['seated_dumbbell_shoulder_press'],
  },
  {
    id: 'seated_dumbbell_shoulder_press',
    name: 'Press de Hombros Sentado con Mancuernas',
    muscleGroup: 'deltoide_anterior',
    secondaryMuscles: ['triceps', 'deltoide_lateral'],
    movementPattern: 'empuje_vertical',
    equipment: 'mancuerna',
    instructions: [
      'Respaldo a unos 75-80°; desciende las mancuernas hasta el nivel de las orejas con control estricto.',
    ],
    variants: ['standing_overhead_press'],
  },
  {
    id: 'cable_lateral_raises',
    name: 'Elevaciones Laterales en Polea (Aislamiento)',
    muscleGroup: 'deltoide_lateral',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'polea',
    instructions: [
      'Polea fijada a la altura de la muñeca o rodilla; perfil de resistencia continuo en el deltoides lateral.',
    ],
    variants: ['dumbbell_lateral_raises'],
  },
  {
    id: 'dumbbell_lateral_raises',
    name: 'Elevaciones Laterales con Mancuernas',
    muscleGroup: 'deltoide_lateral',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'mancuerna',
    instructions: [
      'Eleva en el plano escapular (30° hacia adelante respecto al plano frontal) sin balanceo de cadera.',
    ],
    variants: ['cable_lateral_raises'],
  },
  {
    id: 'rear_delt_reverse_flyes_cable',
    name: 'Pájaros para Deltoides Posterior en Polea',
    muscleGroup: 'deltoide_posterior',
    secondaryMuscles: ['espalda_alta_trapecio'],
    movementPattern: 'aislamiento',
    equipment: 'polea',
    instructions: [
      'Abre los brazos en horizontal manteniendo una ligera flexión de codo constante; aísla el deltoides posterior.',
    ],
    variants: ['face_pull_cable'],
  },
  {
    id: 'face_pull_cable',
    name: 'Face Pull en Polea con Cuerda',
    muscleGroup: 'deltoide_posterior',
    secondaryMuscles: ['espalda_alta_trapecio'],
    movementPattern: 'traccion_horizontal',
    equipment: 'polea',
    instructions: [
      'Tira de la cuerda hacia la frente/ojos con rotación externa final de hombros.',
    ],
    variants: ['rear_delt_reverse_flyes_cable'],
  },

  // ========================================================
  // 4. BRAZOS (BÍCEPS, TRÍCEPS Y ANTEBRAZOS)
  // ========================================================
  {
    id: 'ez_bar_bicep_curl',
    name: 'Curl de Bíceps con Barra EZ de Pie',
    muscleGroup: 'biceps',
    secondaryMuscles: ['antebrazos'],
    movementPattern: 'aislamiento',
    equipment: 'barra',
    instructions: [
      'Codos pegados a los costados sin adelantamiento temprano ni inercia lumbar.',
    ],
    variants: ['dumbbell_incline_curl', 'cable_bayesian_curl'],
  },
  {
    id: 'dumbbell_incline_curl',
    name: 'Curl Inclinado en Banco con Mancuernas',
    muscleGroup: 'biceps',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'mancuerna',
    instructions: [
      'Banco a 45-60°; estiramiento pasivo profundo de la cabeza larga del bíceps.',
    ],
    variants: ['cable_bayesian_curl', 'ez_bar_bicep_curl'],
  },
  {
    id: 'cable_bayesian_curl',
    name: 'Curl Bayesiano en Polea Trasera',
    muscleGroup: 'biceps',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'polea',
    instructions: [
      'De espaldas a la polea baja; máxima tensión en posición de máximo alargamiento muscular.',
    ],
    variants: ['dumbbell_incline_curl'],
  },
  {
    id: 'hammer_curl_dumbbells',
    name: 'Curl Martillo con Mancuernas',
    muscleGroup: 'biceps',
    secondaryMuscles: ['antebrazos'],
    movementPattern: 'aislamiento',
    equipment: 'mancuerna',
    instructions: [
      'Agarre neutro; recluta braquial anterior y braquiorradial para grosor del brazo y antebrazo.',
    ],
    variants: ['ez_bar_bicep_curl'],
  },
  {
    id: 'triceps_rope_pushdown',
    name: 'Extensiones de Tríceps en Polea Alta con Cuerda',
    muscleGroup: 'triceps',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'polea',
    instructions: [
      'Abre la cuerda al final del recorrido para contraer la cabeza lateral y medial.',
    ],
    variants: ['overhead_cable_triceps_extension', 'skull_crushers_ez_bar'],
  },
  {
    id: 'overhead_cable_triceps_extension',
    name: 'Extensiones de Tríceps sobre la Cabeza en Polea',
    muscleGroup: 'triceps',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'polea',
    instructions: [
      'Énfasis directo en la cabeza larga del tríceps en posición estirada.',
    ],
    variants: ['triceps_rope_pushdown', 'skull_crushers_ez_bar'],
  },
  {
    id: 'skull_crushers_ez_bar',
    name: 'Press Francés con Barra EZ en Banco Plano',
    muscleGroup: 'triceps',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'barra',
    instructions: [
      'Desciende la barra hacia la coronilla o detrás de la cabeza para proteger los codos.',
    ],
    variants: ['overhead_cable_triceps_extension'],
  },
  {
    id: 'wrist_curl_barbell',
    name: 'Curl de Muñeca con Barra o Mancuernas (Antebrazos)',
    muscleGroup: 'antebrazos',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'barra',
    instructions: [
      'Apoya los antebrazos sobre un banco con muñecas libres y flexiona de manera controlada sin rebote.',
    ],
    variants: ['farmers_walk_dumbbells', 'hammer_curl_dumbbells'],
  },
  {
    id: 'farmers_walk_dumbbells',
    name: 'Paseo del Granjero (Agarre y Antebrazos)',
    muscleGroup: 'antebrazos',
    secondaryMuscles: ['espalda_alta_trapecio', 'core_abdomen'],
    movementPattern: 'transporte',
    equipment: 'mancuerna',
    instructions: [
      'Camina con postura erguida, hombros deprimidos y agarre firme manteniendo el brace abdominal.',
    ],
    variants: ['wrist_curl_barbell'],
  },

  // ========================================================
  // 5. TREN INFERIOR (CUÁDRICEPS, ISQUIOSURALES, GLÚTEOS, PANTORRILLAS, ADUCTORES/ABDUCTORES)
  // ========================================================
  {
    id: 'barbell_back_squat',
    name: 'Sentadilla Trasera con Barra (Barra Alta)',
    muscleGroup: 'cuadriceps',
    secondaryMuscles: ['gluteos', 'core_abdomen'],
    movementPattern: 'sentadilla',
    equipment: 'barra',
    instructions: [
      'Pies al ancho de hombros, rompe en cadera y rodillas de forma coordinada.',
      'Desciende hasta que la cadera baje de la línea de las rodillas (profundidad válida).',
    ],
    variants: ['front_squat_barbell', 'leg_press_45', 'hack_squat_machine'],
  },
  {
    id: 'front_squat_barbell',
    name: 'Sentadilla Frontal con Barra',
    muscleGroup: 'cuadriceps',
    secondaryMuscles: ['core_abdomen', 'gluteos'],
    movementPattern: 'sentadilla',
    equipment: 'barra',
    instructions: [
      'Barra apoyada en deltoides anteriores; torso completamente erguido.',
    ],
    variants: ['barbell_back_squat', 'hack_squat_machine'],
  },
  {
    id: 'hack_squat_machine',
    name: 'Sentadilla Hack en Máquina',
    muscleGroup: 'cuadriceps',
    secondaryMuscles: ['gluteos'],
    movementPattern: 'sentadilla',
    equipment: 'maquina',
    instructions: [
      'Permite recorrido profundo y sobrecarga sin límite de estabilidad del core.',
    ],
    variants: ['barbell_back_squat', 'leg_press_45'],
  },
  {
    id: 'leg_press_45',
    name: 'Prensa de Piernas Inclinada 45°',
    muscleGroup: 'cuadriceps',
    secondaryMuscles: ['gluteos'],
    movementPattern: 'sentadilla',
    equipment: 'maquina',
    instructions: [
      'Pies a media altura de la plataforma; no despegar el sacro del respaldo en la profundidad.',
    ],
    variants: ['hack_squat_machine', 'barbell_back_squat'],
  },
  {
    id: 'bulgarian_split_squat',
    name: 'Sentadilla Búlgara con Mancuernas',
    muscleGroup: 'cuadriceps',
    secondaryMuscles: ['gluteos', 'isquiosurales'],
    movementPattern: 'zancada',
    equipment: 'mancuerna',
    instructions: [
      'Pie trasero elevado en banco; baja en vertical cargando el 85% del peso en la pierna delantera.',
    ],
    variants: ['leg_press_45'],
  },
  {
    id: 'leg_extension_machine',
    name: 'Extensiones de Cuádriceps en Máquina',
    muscleGroup: 'cuadriceps',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'maquina',
    instructions: [
      'Alinea el eje de la rodilla con el pivote de la máquina; pausa de 1s en extensión completa.',
    ],
    variants: ['barbell_back_squat'],
  },
  {
    id: 'romanian_deadlift_barbell',
    name: 'Peso Muerto Rumano con Barra (RDL)',
    muscleGroup: 'isquiosurales',
    secondaryMuscles: ['gluteos', 'espalda_alta_trapecio'],
    movementPattern: 'bisagra_cadera',
    equipment: 'barra',
    instructions: [
      'Rodillas con ligera semiflexión fija; proyecta la cadera hacia atrás sintiendo tensión en isquiosurales.',
      'Mantén la barra pegada a las espinillas sin redondear la columna lumbar.',
    ],
    variants: ['romanian_deadlift_dumbbells', 'seated_leg_curl_machine'],
  },
  {
    id: 'romanian_deadlift_dumbbells',
    name: 'Peso Muerto Rumano con Mancuernas',
    muscleGroup: 'isquiosurales',
    secondaryMuscles: ['gluteos'],
    movementPattern: 'bisagra_cadera',
    equipment: 'mancuerna',
    instructions: [
      'Excelente libertad para orientar las muñecas y focalizar el estiramiento de isquiosurales.',
    ],
    variants: ['romanian_deadlift_barbell'],
  },
  {
    id: 'seated_leg_curl_machine',
    name: 'Curl Femoral Sentado en Máquina',
    muscleGroup: 'isquiosurales',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'maquina',
    instructions: [
      'La flexión de cadera sentada optimiza el estiramiento previo de los isquiosurales.',
    ],
    variants: ['lying_leg_curl_machine', 'romanian_deadlift_barbell'],
  },
  {
    id: 'lying_leg_curl_machine',
    name: 'Curl Femoral Tumbado en Máquina',
    muscleGroup: 'isquiosurales',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'maquina',
    instructions: [
      'Mantén la pelvis pegada al banco para evitar hiperextensión lumbar al flexionar las rodillas.',
    ],
    variants: ['seated_leg_curl_machine'],
  },
  {
    id: 'conventional_deadlift_barbell',
    name: 'Peso Muerto Convencional con Barra',
    muscleGroup: 'isquiosurales',
    secondaryMuscles: ['gluteos', 'espalda_alta_trapecio', 'cuadriceps', 'antebrazos', 'core_abdomen'],
    movementPattern: 'bisagra_cadera',
    equipment: 'barra',
    instructions: [
      'Barra sobre el mediopié, escápulas sobre la barra, caderas entre las rodillas y los hombros.',
      'Tensa la barra eliminando la holgura antes de empujar el suelo con las piernas.',
    ],
    variants: ['romanian_deadlift_barbell', 'barbell_back_squat'],
  },
  {
    id: 'barbell_hip_thrust',
    name: 'Hip Thrust con Barra en Banco',
    muscleGroup: 'gluteos',
    secondaryMuscles: ['isquiosurales'],
    movementPattern: 'bisagra_cadera',
    equipment: 'barra',
    instructions: [
      'Espalda apoyada justo debajo de las escápulas; empuja con los talones y retroversión pélvica arriba.',
      'Pausa de 1 segundo en máxima contracción con la tibia perpendicular al suelo.',
    ],
    variants: ['glute_cable_kickback', 'romanian_deadlift_barbell'],
  },
  {
    id: 'glute_cable_kickback',
    name: 'Patada de Glúteo en Polea Baja',
    muscleGroup: 'gluteos',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'polea',
    instructions: [
      'Extiende la cadera manteniendo la pierna alineada con la trayectoria de la fibra glútea.',
    ],
    variants: ['barbell_hip_thrust'],
  },
  {
    id: 'kettlebell_swing_two_handed',
    name: 'Kettlebell Swing a Dos Manos (Hardstyle)',
    muscleGroup: 'gluteos',
    secondaryMuscles: ['isquiosurales', 'core_abdomen'],
    movementPattern: 'bisagra_cadera',
    equipment: 'kettlebell',
    instructions: [
      'Potencia balística pura de cadera; bloquea rodillas y glúteos de forma sincrónica sin tirar con los hombros.',
    ],
    variants: ['conventional_deadlift_barbell', 'barbell_hip_thrust'],
  },
  {
    id: 'standing_calf_raise_machine',
    name: 'Elevación de Talones de Pie en Máquina',
    muscleGroup: 'pantorrillas',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'maquina',
    instructions: [
      'Rodillas casi bloqueadas para reclutar el gastrocnemio; pausa abajo de 2s en máximo estiramiento.',
    ],
    variants: ['seated_calf_raise_machine'],
  },
  {
    id: 'seated_calf_raise_machine',
    name: 'Elevación de Talones Sentado en Máquina',
    muscleGroup: 'pantorrillas',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'maquina',
    instructions: [
      'Rodilla flexionada a 90°; aísla el sóleo eliminando la acción del gastrocnemio.',
    ],
    variants: ['standing_calf_raise_machine'],
  },
  {
    id: 'hip_adduction_machine',
    name: 'Aductores de Cadera en Máquina',
    muscleGroup: 'aductores_abductores',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'maquina',
    instructions: [
      'Controla la apertura excéntrica hasta el límite cómodo y cierra con contracción sostenida sin golpear las placas.',
    ],
    variants: ['hip_abduction_machine'],
  },
  {
    id: 'hip_abduction_machine',
    name: 'Abductores de Cadera en Máquina',
    muscleGroup: 'aductores_abductores',
    secondaryMuscles: ['gluteos'],
    movementPattern: 'aislamiento',
    equipment: 'maquina',
    instructions: [
      'Mantén el torso estable o ligeramente inclinado para maximizar el reclutamiento del glúteo medio y abductores.',
    ],
    variants: ['hip_adduction_machine', 'glute_cable_kickback'],
  },

  // ========================================================
  // 6. CORE / ABDOMEN
  // ========================================================
  {
    id: 'ab_wheel_rollout',
    name: 'Rueda Abdominal (Ab Wheel Rollout)',
    muscleGroup: 'core_abdomen',
    secondaryMuscles: ['dorsal_ancho', 'pectoral'],
    movementPattern: 'aislamiento',
    equipment: 'peso_corporal',
    instructions: [
      'Anti-extensión espinal pura; rueda hacia adelante contrayendo glúteos y transverso sin que caiga la pelvis.',
    ],
    variants: ['hanging_leg_raises', 'cable_kneeling_crunch'],
  },
  {
    id: 'hanging_leg_raises',
    name: 'Elevaciones de Piernas Colgado en Barra',
    muscleGroup: 'core_abdomen',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'peso_corporal',
    instructions: [
      'Flexiona la pelvis hacia las costillas en lugar de solo levantar las piernas con los flexores de cadera.',
    ],
    variants: ['ab_wheel_rollout', 'cable_kneeling_crunch'],
  },
  {
    id: 'cable_kneeling_crunch',
    name: 'Crunch Abdominal en Polea Alta de Rodillas',
    muscleGroup: 'core_abdomen',
    secondaryMuscles: [],
    movementPattern: 'aislamiento',
    equipment: 'polea',
    instructions: [
      'Enrolla la columna acercando el esternón a la pelvis con carga progresiva dosificada.',
    ],
    variants: ['hanging_leg_raises', 'ab_wheel_rollout'],
  },
];

const CUSTOM_EXERCISES_STORAGE_KEY = 'vigor_custom_exercises';

export const getCustomExercises = (): ExerciseItem[] => {
  try {
    const raw = localStorage.getItem(CUSTOM_EXERCISES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item: ExerciseItem) => ({
      ...item,
      muscleGroup: normalizeMuscleSubgroup(item.muscleGroup, item.name),
    }));
  } catch {
    return [];
  }
};

export const saveCustomExercises = (items: ExerciseItem[]): void => {
  try {
    localStorage.setItem(CUSTOM_EXERCISES_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
};

export const createCustomCatalogExercise = (input: {
  name: string;
  muscleGroup: MuscleGroup;
  equipment?: EquipmentRequired;
  movementPattern?: MovementPattern;
}): ExerciseItem => {
  const cleanName = input.name.trim().slice(0, 120);
  const slug = cleanName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);

  const id = `custom_${slug || 'ejercicio'}_${Date.now().toString(36)}`;
  const normalizedGroup = normalizeMuscleSubgroup(input.muscleGroup, cleanName);
  const newExercise: ExerciseItem = {
    id,
    name: cleanName,
    muscleGroup: normalizedGroup,
    movementPattern: input.movementPattern || 'aislamiento',
    equipment: input.equipment || 'maquina',
    instructions: ['Ejecución controlada manteniendo tensión continua sobre el grupo muscular objetivo.'],
    isCustom: true,
  };

  const existing = getCustomExercises();
  saveCustomExercises([newExercise, ...existing]);
  return newExercise;
};

const EQUIPMENT_LABEL_TO_REQUIRED: Record<string, EquipmentRequired> = {
  barra: 'barra',
  mancuernas: 'mancuerna',
  mancuerna: 'mancuerna',
  polea: 'polea',
  máquina: 'maquina',
  maquina: 'maquina',
  'peso corporal': 'peso_corporal',
  peso_corporal: 'peso_corporal',
  'kettlebell / otro': 'kettlebell',
  kettlebell: 'kettlebell',
  bandas: 'bandas',
};

const EQUIPMENT_REQUIRED_TO_LABEL: Record<EquipmentRequired, string> = {
  barra: 'Barra',
  mancuerna: 'Mancuernas',
  polea: 'Polea',
  maquina: 'Máquina',
  peso_corporal: 'Peso Corporal',
  kettlebell: 'Kettlebell / Otro',
  bandas: 'Kettlebell / Otro',
};

export const GLOBAL_EXERCISE_EQUIPMENT_OPTIONS = [
  'Barra',
  'Mancuernas',
  'Polea',
  'Máquina',
  'Peso Corporal',
  'Kettlebell / Otro',
] as const;

export function toEquipmentRequired(raw?: string): EquipmentRequired {
  const key = (raw || '').trim().toLowerCase();
  if (EQUIPMENT_LABEL_TO_REQUIRED[key]) return EQUIPMENT_LABEL_TO_REQUIRED[key];
  if (key.includes('mancuerna')) return 'mancuerna';
  if (key.includes('polea') || key.includes('cable')) return 'polea';
  if (key.includes('maquina') || key.includes('máquina')) return 'maquina';
  if (key.includes('corporal') || key.includes('calisten')) return 'peso_corporal';
  if (key.includes('kettlebell')) return 'kettlebell';
  if (key.includes('banda')) return 'bandas';
  return 'barra';
}

export function toEquipmentLabel(raw?: string): string {
  if (!raw) return 'Barra';
  const trimmed = raw.trim();
  const req = toEquipmentRequired(trimmed);
  if (GLOBAL_EXERCISE_EQUIPMENT_OPTIONS.includes(trimmed as (typeof GLOBAL_EXERCISE_EQUIPMENT_OPTIONS)[number])) {
    return trimmed;
  }
  return EQUIPMENT_REQUIRED_TO_LABEL[req] || 'Barra';
}

function inferMovementPatternFromName(name: string, equipment: EquipmentRequired): MovementPattern {
  const n = name.toLowerCase();
  if (n.includes('sentadilla') || n.includes('prensa') || n.includes('hack')) return 'sentadilla';
  if (n.includes('zancada') || n.includes('búlgara') || n.includes('bulgara')) return 'zancada';
  if (n.includes('peso muerto') || n.includes('hip thrust') || n.includes('rumano') || n.includes('buenos días')) {
    return 'bisagra_cadera';
  }
  if (n.includes('press militar') || n.includes('press de hombro')) return 'empuje_vertical';
  if (n.includes('press') || n.includes('fondo') || n.includes('flexion')) return 'empuje_horizontal';
  if (n.includes('dominada') || n.includes('jalón') || n.includes('jalon')) return 'traccion_vertical';
  if (n.includes('remo')) return 'traccion_horizontal';
  if (n.includes('paseo') || n.includes('transporte') || n.includes('granjero')) return 'transporte';
  if (equipment === 'peso_corporal' && n.includes('dominada')) return 'traccion_vertical';
  return 'aislamiento';
}

export function toExerciseItemFromHybridRecord(record: HybridExerciseRecord): ExerciseItem {
  const staticMatch = EXERCISE_CATALOG.find(item => item.id === record.id);
  const equipment = toEquipmentRequired(record.equipment);
  const normalizedGroup = normalizeMuscleSubgroup(record.muscleSubgroup, record.name);
  const trackingMode: ExerciseTrackingMode =
    record.trackingMode === 'bodyweight_reps' || record.trackingMode === 'distance_time'
      ? record.trackingMode
      : 'weight_reps';
  const notes = record.technicalNotes?.trim();

  return {
    id: record.id,
    name: record.name,
    muscleGroup: normalizedGroup,
    secondaryMuscles: staticMatch?.secondaryMuscles,
    movementPattern: staticMatch?.movementPattern || inferMovementPatternFromName(record.name, equipment),
    equipment,
    trackingMode,
    defaultRestSeconds: Number.isFinite(record.defaultRestSeconds) ? record.defaultRestSeconds : 90,
    technicalNotes: notes || staticMatch?.instructions?.join(' ') || '',
    scope: record.scope,
    instructions: notes
      ? [notes]
      : staticMatch?.instructions || ['Ejecución controlada manteniendo tensión y técnica estricta.'],
    variants: staticMatch?.variants,
    isCustom: record.scope === 'personal',
  };
}

let runtimeHybridExercisesCatalog: ExerciseItem[] = [];

export const setRuntimeExercisesCatalog = (records: HybridExerciseRecord[]): void => {
  runtimeHybridExercisesCatalog = records.map(toExerciseItemFromHybridRecord);
};

export const getRuntimeExercisesCatalog = (): ExerciseItem[] => {
  return runtimeHybridExercisesCatalog;
};

export const getAllExercises = (): ExerciseItem[] => {
  const localCustom = getCustomExercises();
  if (runtimeHybridExercisesCatalog.length > 0) {
    const knownIds = new Set(runtimeHybridExercisesCatalog.map(ex => ex.id));
    const knownNames = new Set(runtimeHybridExercisesCatalog.map(ex => ex.name.trim().toLowerCase()));
    const extraLocalCustom = localCustom.filter(
      ex => !knownIds.has(ex.id) && !knownNames.has(ex.name.trim().toLowerCase())
    );
    return [...extraLocalCustom, ...runtimeHybridExercisesCatalog];
  }
  return [...localCustom, ...EXERCISE_CATALOG];
};

/**
 * Búsqueda y utilidades del catálogo
 */
export const getExerciseById = (id: string): ExerciseItem | undefined => {
  return getAllExercises().find(ex => ex.id === id);
};

export const getExercisesByMuscleGroup = (group: MuscleGroup | string): ExerciseItem[] => {
  return getAllExercises().filter(ex => matchesMuscleFilter(ex.muscleGroup, ex.name, group));
};

export const searchExercises = (
  query: string,
  filterMuscle?: MuscleGroup | string | 'todos',
  filterPattern?: MovementPattern | 'todos',
  filterMacro?: string | 'todos'
): ExerciseItem[] => {
  const q = query.trim().toLowerCase();
  return getAllExercises().filter(ex => {
    const subgroup = normalizeMuscleSubgroup(ex.muscleGroup, ex.name);
    const subgroupLabel = MUSCLE_SUBGROUP_LABELS[subgroup].toLowerCase();
    const matchesQuery =
      !q ||
      ex.name.toLowerCase().includes(q) ||
      ex.muscleGroup.toLowerCase().includes(q) ||
      subgroupLabel.includes(q) ||
      ex.equipment.toLowerCase().includes(q);

    const matchesMuscle =
      !filterMuscle ||
      filterMuscle === 'todos' ||
      filterMuscle === 'all' ||
      matchesMuscleFilter(ex.muscleGroup, ex.name, filterMuscle);

    const matchesMacro =
      !filterMacro ||
      filterMacro === 'todos' ||
      filterMacro === 'all' ||
      matchesMuscleFilter(ex.muscleGroup, ex.name, filterMacro);

    const matchesPattern =
      !filterPattern || filterPattern === 'todos' || ex.movementPattern === filterPattern;

    return matchesQuery && matchesMuscle && matchesMacro && matchesPattern;
  });
};
