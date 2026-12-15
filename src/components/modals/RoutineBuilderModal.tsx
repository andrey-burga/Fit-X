import React, { useEffect, useMemo, useState } from 'react';
import {
  createCustomCatalogExercise,
  getAllExercises,
  searchExercises,
  toEquipmentLabel,
  toExerciseItemFromHybridRecord,
} from '../../data/exerciseCatalog';
import {
  EquipmentRequired,
  ExerciseItem,
  MACRO_FILTER_META,
  MACRO_FILTER_ORDER,
  MACRO_REGION_META,
  MACRO_REGION_ORDER,
  MUSCLE_SUBGROUP_LABELS,
  MUSCLE_SUBGROUP_META,
  MuscleFilterCategory,
  MuscleGroup,
  MuscleSubgroup,
  PlannedExerciseConfig,
  RoutineDay,
  WorkoutRoutine,
  formatMuscleSubgroupLabel,
  normalizeMuscleSubgroup,
} from '../../types/workout';
import { resolvePlannedExerciseDisplay } from '../../utils/workoutHistoryHelpers';
import { useApp } from '../../context/AppContext';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { athleteRepo, type AiGenerateRoutineInput } from '../../services/catalystClient';

interface RoutineBuilderModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: 'create' | 'edit';
  initialRoutine?: WorkoutRoutine | null;
  onCreateRoutine: (
    routine: Omit<WorkoutRoutine, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
  ) => Promise<string>;
  onUpdateRoutine: (id: string, updates: Partial<WorkoutRoutine>) => Promise<void>;
  onSaved?: (routineId: string) => void;
}

const GOAL_OPTIONS: Array<{ value: WorkoutRoutine['goal']; label: string }> = [
  { value: 'hipertrofia', label: 'Hipertrofia' },
  { value: 'fuerza', label: 'Fuerza' },
  { value: 'recomposicion', label: 'Híbrido (Recomposición)' },
  { value: 'resistencia', label: 'Definición / Resistencia' },
];

const WEEKDAY_OPTIONS = [
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
  'Domingo',
  'Flexible',
];

const EQUIPMENT_OPTIONS: Array<{ value: EquipmentRequired; label: string }> = [
  { value: 'barra', label: 'Barra' },
  { value: 'mancuerna', label: 'Mancuernas' },
  { value: 'polea', label: 'Polea' },
  { value: 'maquina', label: 'Máquina' },
  { value: 'peso_corporal', label: 'Peso corporal' },
  { value: 'kettlebell', label: 'Kettlebell' },
  { value: 'bandas', label: 'Bandas' },
];

function createEmptyDay(index: number): RoutineDay {
  const defaultWeekday = WEEKDAY_OPTIONS[index % 7] || 'Flexible';
  const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
  return {
    id: `day_${index + 1}_${suffix}`,
    name: `Día ${index + 1} • Entrenamiento ${index + 1}`,
    shortName: `Sesión ${index + 1}`,
    dayOfWeek: defaultWeekday,
    focusDescription: 'Fuerza e Hipertrofia',
    isRestDay: false,
    exercises: [],
  };
}

function buildDefaultPlannedConfig(exercise: ExerciseItem, orderIndex: number): PlannedExerciseConfig {
  const isHeavyCompound =
    exercise.movementPattern === 'sentadilla' ||
    exercise.movementPattern === 'bisagra_cadera' ||
    exercise.movementPattern === 'empuje_horizontal' ||
    exercise.movementPattern === 'traccion_horizontal';
  const isIsolation = exercise.movementPattern === 'aislamiento';

  return {
    id: `cfg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    exerciseId: exercise.id,
    exerciseName: exercise.name,
    muscleGroup: exercise.muscleGroup,
    equipment: exercise.equipment,
    ...(exercise.trackingMode ? { trackingMode: exercise.trackingMode } : {}),
    orderIndex,
    sets: isHeavyCompound ? 4 : 3,
    repsMin: isIsolation ? 12 : isHeavyCompound ? 6 : 8,
    repsMax: isIsolation ? 15 : isHeavyCompound ? 8 : 10,
    targetRir: isIsolation ? 1 : 2,
    targetWeightKg: undefined,
    restSeconds: exercise.defaultRestSeconds ?? (isHeavyCompound ? 120 : isIsolation ? 60 : 90),
    tempo: '2-0-1-0',
    notes: exercise.technicalNotes || exercise.instructions?.[0] || '',
  };
}

function normalizeMatchText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function inferEquipmentFromExerciseName(rawName: string): EquipmentRequired {
  const n = normalizeMatchText(rawName);
  if (n.includes('mancuerna')) return 'mancuerna';
  if (n.includes('polea') || n.includes('jalon') || n.includes('cuerda') || n.includes('cable')) return 'polea';
  if (n.includes('maquina') || n.includes('prensa') || n.includes('multipower') || n.includes('hack') || n.includes('extension de cuadriceps') || n.includes('curl femoral') || n.includes('pec deck')) return 'maquina';
  if (n.includes('kettlebell') || n.includes('pesa rusa')) return 'kettlebell';
  if (n.includes('banda')) return 'bandas';
  if (n.includes('dominada') || n.includes('fondo') || n.includes('flexion') || n.includes('plancha') || n.includes('peso corporal') || n.includes('calistenia')) return 'peso_corporal';
  return 'barra';
}

function parseRepRangeString(repRange: string): { repsMin: number; repsMax: number } {
  const nums = repRange.match(/\d+/g);
  if (nums && nums.length >= 2) {
    const min = Math.max(1, Math.min(200, Number(nums[0])));
    const max = Math.max(min, Math.min(200, Number(nums[1])));
    return { repsMin: min, repsMax: max };
  }
  if (nums && nums.length === 1) {
    const v = Math.max(1, Math.min(200, Number(nums[0])));
    return { repsMin: v, repsMax: v };
  }
  return { repsMin: 8, repsMax: 12 };
}

function resolveCatalogOrCreateCustomExercise(
  rawName: string,
  muscleGroup: MuscleGroup
): { exercise: ExerciseItem; createdCustom: boolean } {
  const normalizedGroup = normalizeMuscleSubgroup(muscleGroup, rawName);
  const catalog = getAllExercises();
  const targetNorm = normalizeMatchText(rawName);

  // 1. Exact normalized match
  const exact = catalog.find(item => normalizeMatchText(item.name) === targetNorm);
  if (exact) {
    return { exercise: exact, createdCustom: false };
  }

  // 2. Significant token overlap match (Spanish stopwords removed)
  const stopWords = new Set(['de', 'con', 'en', 'el', 'la', 'los', 'las', 'al', 'a', 'y', 'por']);
  const targetTokens = targetNorm
    .split(' ')
    .filter(t => t.length > 2 && !stopWords.has(t));

  let bestMatch: ExerciseItem | null = null;
  let bestScore = 0;

  if (targetTokens.length > 0) {
    for (const candidate of catalog) {
      const candSubgroup = normalizeMuscleSubgroup(candidate.muscleGroup, candidate.name);
      const candNorm = normalizeMatchText(candidate.name);
      if (candNorm.includes(targetNorm) || targetNorm.includes(candNorm)) {
        const sameMuscleBoost = candSubgroup === normalizedGroup ? 0.15 : 0;
        const score = 0.85 + sameMuscleBoost;
        if (score > bestScore) {
          bestScore = score;
          bestMatch = candidate;
        }
        continue;
      }

      const candTokens = candNorm
        .split(' ')
        .filter(t => t.length > 2 && !stopWords.has(t));
      if (candTokens.length === 0) continue;

      const overlapCount = targetTokens.filter(t => candTokens.includes(t)).length;
      const denominator = Math.max(targetTokens.length, candTokens.length);
      const jaccardish = overlapCount / denominator;
      const score = candSubgroup === normalizedGroup ? jaccardish + 0.12 : jaccardish;
      if (overlapCount >= 2 && jaccardish >= 0.6 && score > bestScore) {
        bestScore = score;
        bestMatch = candidate;
      }
    }
  }

  if (bestMatch && bestScore >= 0.72) {
    return { exercise: bestMatch, createdCustom: false };
  }

  // 3. Create clean custom catalog item so it persists across sessions & live logs
  const created = createCustomCatalogExercise({
    name: rawName,
    muscleGroup: normalizedGroup,
    equipment: inferEquipmentFromExerciseName(rawName),
  });
  return { exercise: created, createdCustom: true };
}

export const RoutineBuilderModal: React.FC<RoutineBuilderModalProps> = ({
  isOpen,
  onClose,
  mode,
  initialRoutine,
  onCreateRoutine,
  onUpdateRoutine,
  onSaved,
}) => {
  const [name, setName] = useState('');
  const [goal, setGoal] = useState<WorkoutRoutine['goal']>('hipertrofia');
  const [description, setDescription] = useState('');
  const [frequencyDays, setFrequencyDays] = useState<number>(4);
  const [activateOnSave, setActivateOnSave] = useState<boolean>(true);
  const [days, setDays] = useState<RoutineDay[]>([createEmptyDay(0)]);
  const [selectedDayIndex, setSelectedDayIndex] = useState<number>(0);

  // Exercise picker drawer/panel inside selected day
  const [isPickerOpen, setIsPickerOpen] = useState<boolean>(false);
  const [exerciseSearch, setExerciseSearch] = useState<string>('');
  const [macroFilter, setMacroFilter] = useState<MuscleFilterCategory | 'todos'>('todos');
  const [muscleFilter, setMuscleFilter] = useState<MuscleSubgroup | 'todos'>('todos');
  const [catalogRevision, setCatalogRevision] = useState<number>(0);

  // Custom exercise inline creator
  const [showCustomForm, setShowCustomForm] = useState<boolean>(false);
  const [customName, setCustomName] = useState<string>('');
  const [customMuscle, setCustomMuscle] = useState<MuscleSubgroup>('pectoral');
  const [customEquipment, setCustomEquipment] = useState<EquipmentRequired>('maquina');
  const [customSavePersonal, setCustomSavePersonal] = useState<boolean>(true);
  const [isCreatingCustom, setIsCreatingCustom] = useState<boolean>(false);

  const { isDemoMode, hybridExercises, createPersonalExercise } = useApp();
  const { isOffline } = useNetworkStatus();

  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Collapsible AI Routine Generator state
  const [isAiPanelOpen, setIsAiPanelOpen] = useState<boolean>(mode === 'create');
  const [aiGoal, setAiGoal] = useState<AiGenerateRoutineInput['goal']>('hipertrofia');
  const [aiDaysPerWeek, setAiDaysPerWeek] = useState<number>(4);
  const [aiExperienceLevel, setAiExperienceLevel] =
    useState<AiGenerateRoutineInput['experienceLevel']>('intermedio');
  const [aiFocusNotes, setAiFocusNotes] = useState<string>('');
  const [isGeneratingAi, setIsGeneratingAi] = useState<boolean>(false);
  const [aiStatusNotice, setAiStatusNotice] = useState<string | null>(null);
  const [aiErrorMessage, setAiErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMessage(null);
    setAiErrorMessage(null);
    setAiStatusNotice(null);
    setIsAiPanelOpen(mode === 'create');
    setIsPickerOpen(false);
    setShowCustomForm(false);
    setExerciseSearch('');
    setMacroFilter('todos');
    setMuscleFilter('todos');
    setCustomName('');

    if (mode === 'edit' && initialRoutine) {
      setName(initialRoutine.name);
      setGoal(initialRoutine.goal || 'hipertrofia');
      setDescription(initialRoutine.description || '');
      setFrequencyDays(initialRoutine.frequencyDays || Math.max(1, initialRoutine.days.filter(d => !d.isRestDay).length));
      setActivateOnSave(Boolean(initialRoutine.isActive ?? initialRoutine.isDefault));
      const clonedDays =
        initialRoutine.days && initialRoutine.days.length > 0
          ? initialRoutine.days.map(d => ({
              ...d,
              exercises: (d.exercises || []).map((ex, i) => ({
                ...ex,
                orderIndex: i + 1,
              })),
            }))
          : [createEmptyDay(0)];
      setDays(clonedDays);
      setSelectedDayIndex(0);
    } else {
      setName('');
      setGoal('hipertrofia');
      setDescription('');
      const initialDays = [createEmptyDay(0), createEmptyDay(1), createEmptyDay(2)];
      setDays(initialDays);
      setFrequencyDays(3);
      setActivateOnSave(true);
      setSelectedDayIndex(0);
    }
  }, [isOpen, mode, initialRoutine]);

  const handleGenerateAiRoutineDraft = async () => {
    setAiErrorMessage(null);
    setAiStatusNotice(null);
    if (isOffline) {
      setAiErrorMessage('Requiere conexión a internet para generar rutinas con IA.');
      return;
    }
    if (isDemoMode) {
      setAiErrorMessage('Inicia sesión con tu cuenta para generar borradores de rutina con IA.');
      return;
    }

    setIsGeneratingAi(true);
    try {
      const draft = await athleteRepo.generateRoutineWithAi({
        goal: aiGoal,
        daysPerWeek: aiDaysPerWeek,
        experienceLevel: aiExperienceLevel,
        focusNotes: aiFocusNotes,
      });

      let matchedCatalogCount = 0;
      let createdCustomCount = 0;

      const mappedDays: RoutineDay[] = draft.days.map((d, idx) => {
        const dayIndex = Math.max(0, (d.dayNumber || idx + 1) - 1);
        const weekday = WEEKDAY_OPTIONS[dayIndex % 7] || 'Flexible';
        const suffix = `${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 5)}`;

        const mappedExercises: PlannedExerciseConfig[] = (d.exercises || []).map((ex, exIdx) => {
          const resolved = resolveCatalogOrCreateCustomExercise(ex.name, ex.muscleGroup);
          if (resolved.createdCustom) createdCustomCount++;
          else matchedCatalogCount++;

          const { repsMin, repsMax } = parseRepRangeString(ex.repRange);
          return {
            id: `cfg_ai_${Date.now().toString(36)}_${idx}_${exIdx}_${Math.random().toString(36).slice(2, 5)}`,
            exerciseId: resolved.exercise.id,
            exerciseName: resolved.exercise.name,
            muscleGroup: resolved.exercise.muscleGroup,
            equipment: resolved.exercise.equipment,
            orderIndex: exIdx + 1,
            sets: Math.max(1, Math.min(10, Math.round(ex.sets || 3))),
            repsMin,
            repsMax,
            targetRir: Math.max(0, Math.min(5, Number(ex.targetRir ?? 2))),
            targetWeightKg: undefined,
            restSeconds: Math.max(30, Math.min(300, Math.round(ex.restSeconds || 90))),
            tempo: '2-0-1-0',
            notes: ex.notes || '',
          };
        });

        const shortName = d.name.slice(0, 100);
        return {
          id: `day_ai_${idx + 1}_${suffix}`,
          name: `Día ${idx + 1} • ${weekday}: ${shortName}`,
          shortName,
          dayOfWeek: weekday,
          focusDescription: d.focusDescription || (d.isRestDay ? 'Recuperación' : 'Fuerza e Hipertrofia'),
          isRestDay: Boolean(d.isRestDay || mappedExercises.length === 0),
          exercises: d.isRestDay ? [] : mappedExercises,
        };
      });

      if (createdCustomCount > 0) {
        setCatalogRevision(r => r + 1);
      }

      setName(draft.name);
      setGoal(draft.goal);
      setFrequencyDays(draft.frequencyDays);
      setDescription(draft.description);
      setDays(mappedDays);
      setSelectedDayIndex(0);
      setIsPickerOpen(false);
      setErrorMessage(null);
      setAiStatusNotice(
        `Borrador cargado (${mappedDays.length} días, ${matchedCatalogCount} del catálogo${
          createdCustomCount > 0 ? ` y ${createdCustomCount} personalizados` : ''
        }). Ajusta lo que necesites antes de guardar.`
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'No se pudo generar el borrador con Gemini en este momento.';
      setAiErrorMessage(msg);
    } finally {
      setIsGeneratingAi(false);
    }
  };

  const filteredCatalog = useMemo(() => {
    void catalogRevision;
    void hybridExercises;
    return searchExercises(exerciseSearch, muscleFilter, undefined, macroFilter);
  }, [exerciseSearch, muscleFilter, macroFilter, catalogRevision, hybridExercises]);

  const availableSubgroupChips = useMemo(() => {
    if (macroFilter === 'todos') {
      return Object.values(MUSCLE_SUBGROUP_META);
    }
    return MACRO_FILTER_META[macroFilter].subgroups.map(id => MUSCLE_SUBGROUP_META[id]);
  }, [macroFilter]);

  const weeklySubgroupVolume = useMemo(() => {
    const counts = new Map<MuscleSubgroup, number>();
    days.forEach(day => {
      if (day.isRestDay && day.exercises.length === 0) return;
      day.exercises.forEach(cfg => {
        const resolved = resolvePlannedExerciseDisplay(cfg);
        const subgroup = normalizeMuscleSubgroup(resolved.muscleGroup, resolved.name);
        counts.set(subgroup, (counts.get(subgroup) || 0) + (Number(cfg.sets) || 0));
      });
    });
    return Array.from(counts.entries())
      .map(([subgroup, sets]) => ({
        subgroup,
        label: MUSCLE_SUBGROUP_LABELS[subgroup],
        sets,
      }))
      .sort((a, b) => b.sets - a.sets);
  }, [days]);

  const activeDay = days[selectedDayIndex] || days[0];

  if (!isOpen) return null;

  const updateDayAt = (idx: number, patch: Partial<RoutineDay>) => {
    setDays(prev =>
      prev.map((d, i) => {
        if (i !== idx) return d;
        const next = { ...d, ...patch };
        if (patch.shortName !== undefined && (!d.name || d.name.startsWith(`Día ${i + 1}`))) {
          const dayLabel = next.dayOfWeek ? ` • ${next.dayOfWeek}` : '';
          next.name = `Día ${i + 1}${dayLabel}: ${patch.shortName || `Sesión ${i + 1}`}`;
        }
        return next;
      })
    );
  };

  const handleAddDay = () => {
    if (days.length >= 14) {
      setErrorMessage('El límite máximo es de 14 días por rutina.');
      return;
    }
    const nextIdx = days.length;
    const newDay = createEmptyDay(nextIdx);
    const nextDays = [...days, newDay];
    setDays(nextDays);
    setSelectedDayIndex(nextIdx);
    const trainingDaysCount = nextDays.filter(d => !d.isRestDay).length;
    if (trainingDaysCount > 0) setFrequencyDays(trainingDaysCount);
    setErrorMessage(null);
  };

  const handleMoveDay = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= days.length) return;
    const next = [...days];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setDays(next);
    if (selectedDayIndex === fromIdx) {
      setSelectedDayIndex(toIdx);
    } else if (selectedDayIndex === toIdx) {
      setSelectedDayIndex(fromIdx);
    }
  };

  const handleRemoveDay = (idx: number) => {
    if (days.length <= 1) {
      setErrorMessage('La rutina debe tener al menos un día configurado.');
      return;
    }
    const next = days.filter((_, i) => i !== idx);
    setDays(next);
    setSelectedDayIndex(prev => Math.max(0, Math.min(prev, next.length - 1)));
    const trainingDaysCount = next.filter(d => !d.isRestDay).length;
    if (trainingDaysCount > 0) setFrequencyDays(trainingDaysCount);
    setErrorMessage(null);
  };

  const handleAddExerciseToSelectedDay = (exercise: ExerciseItem) => {
    if (!activeDay) return;
    if (activeDay.exercises.length >= 40) {
      setErrorMessage('Máximo 40 ejercicios por día.');
      return;
    }
    const newCfg = buildDefaultPlannedConfig(exercise, activeDay.exercises.length + 1);
    setDays(prev =>
      prev.map((d, i) =>
        i === selectedDayIndex
          ? {
              ...d,
              isRestDay: false,
              exercises: [...d.exercises, newCfg],
            }
          : d
      )
    );
    setIsPickerOpen(false);
    setErrorMessage(null);
  };

  const handleCreateAndAddCustomExercise = async () => {
    const trimmed = customName.trim();
    if (!trimmed) {
      setErrorMessage('Escribe el nombre del ejercicio personalizado.');
      return;
    }

    setErrorMessage(null);
    if (customSavePersonal) {
      setIsCreatingCustom(true);
      try {
        const record = await createPersonalExercise({
          name: trimmed,
          muscleSubgroup: customMuscle,
          equipment: toEquipmentLabel(customEquipment),
          trackingMode: customEquipment === 'peso_corporal' ? 'bodyweight_reps' : 'weight_reps',
          defaultRestSeconds: 90,
          technicalNotes: '',
        });
        const createdItem = toExerciseItemFromHybridRecord(record);
        setCatalogRevision(r => r + 1);
        handleAddExerciseToSelectedDay(createdItem);
        setCustomName('');
        setShowCustomForm(false);
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'No se pudo guardar el ejercicio en Mis Ejercicios.'
        );
      } finally {
        setIsCreatingCustom(false);
      }
      return;
    }

    const created = createCustomCatalogExercise({
      name: trimmed,
      muscleGroup: customMuscle,
      equipment: customEquipment,
    });
    setCatalogRevision(r => r + 1);
    handleAddExerciseToSelectedDay(created);
    setCustomName('');
    setShowCustomForm(false);
  };

  const handleUpdateExercise = (
    exIdx: number,
    patch: Partial<PlannedExerciseConfig>
  ) => {
    setDays(prev =>
      prev.map((d, i) => {
        if (i !== selectedDayIndex) return d;
        const updatedExercises = d.exercises.map((ex, j) => {
          if (j !== exIdx) return ex;
          const merged = { ...ex, ...patch };
          if (merged.repsMax < merged.repsMin) {
            merged.repsMax = merged.repsMin;
          }
          return merged;
        });
        return { ...d, exercises: updatedExercises };
      })
    );
  };

  const handleMoveExercise = (fromIdx: number, toIdx: number) => {
    if (!activeDay || toIdx < 0 || toIdx >= activeDay.exercises.length) return;
    setDays(prev =>
      prev.map((d, i) => {
        if (i !== selectedDayIndex) return d;
        const list = [...d.exercises];
        const [moved] = list.splice(fromIdx, 1);
        list.splice(toIdx, 0, moved);
        return {
          ...d,
          exercises: list.map((ex, idx) => ({ ...ex, orderIndex: idx + 1 })),
        };
      })
    );
  };

  const handleRemoveExercise = (exIdx: number) => {
    setDays(prev =>
      prev.map((d, i) => {
        if (i !== selectedDayIndex) return d;
        const filtered = d.exercises.filter((_, j) => j !== exIdx);
        return {
          ...d,
          exercises: filtered.map((ex, idx) => ({ ...ex, orderIndex: idx + 1 })),
        };
      })
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMessage('Ingresa un nombre para la rutina (ej. "Hipertrofia 5 Días").');
      return;
    }
    if (days.length === 0) {
      setErrorMessage('Añade al menos un día de entrenamiento.');
      return;
    }

    const normalizedDays: RoutineDay[] = days.map((day, idx) => {
      const cleanShort = (day.shortName || '').trim() || `Día ${idx + 1}`;
      const cleanName = (day.name || '').trim() || `Día ${idx + 1}: ${cleanShort}`;
      return {
        id: day.id.trim() || `day_${idx + 1}`,
        name: cleanName.slice(0, 200),
        shortName: cleanShort.slice(0, 100),
        dayOfWeek: day.dayOfWeek?.trim() || undefined,
        focusDescription: day.focusDescription?.trim() || '',
        isRestDay: Boolean(day.isRestDay),
        exercises: day.exercises.map((ex, exIdx) => {
          const safeSets = Math.max(1, Math.min(30, Math.round(Number(ex.sets) || 3)));
          const safeRepsMin = Math.max(1, Math.min(200, Math.round(Number(ex.repsMin) || 8)));
          const safeRepsMax = Math.max(safeRepsMin, Math.min(200, Math.round(Number(ex.repsMax) || safeRepsMin)));
          const safeRir = Math.max(0, Math.min(10, Number(ex.targetRir ?? 2)));
          const safeRest = Math.max(0, Math.min(900, Math.round(Number(ex.restSeconds ?? 90))));
          const safeWeight =
            ex.targetWeightKg !== undefined && Number(ex.targetWeightKg) > 0
              ? Math.min(1000, Math.round(Number(ex.targetWeightKg) * 10) / 10)
              : undefined;

          return {
            ...ex,
            orderIndex: exIdx + 1,
            sets: safeSets,
            repsMin: safeRepsMin,
            repsMax: safeRepsMax,
            targetRir: safeRir,
            ...(safeWeight !== undefined ? { targetWeightKg: safeWeight } : { targetWeightKg: undefined }),
            restSeconds: safeRest,
            notes: ex.notes?.trim() || '',
          };
        }),
      };
    });

    const safeFreq = Math.max(1, Math.min(14, Math.round(Number(frequencyDays) || normalizedDays.length)));

    setIsSaving(true);
    try {
      let savedId = initialRoutine?.id || '';
      if (mode === 'edit' && initialRoutine) {
        await onUpdateRoutine(initialRoutine.id, {
          name: trimmedName.slice(0, 200),
          goal,
          description: description.trim().slice(0, 2000),
          frequencyDays: safeFreq,
          days: normalizedDays,
          isActive: activateOnSave,
          isDefault: activateOnSave,
        });
        savedId = initialRoutine.id;
      } else {
        savedId = await onCreateRoutine({
          name: trimmedName.slice(0, 200),
          goal,
          description: description.trim().slice(0, 2000),
          frequencyDays: safeFreq,
          days: normalizedDays,
          isActive: activateOnSave,
          isDefault: activateOnSave,
        });
      }
      onSaved?.(savedId);
      onClose();
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'No se pudo guardar la rutina. Verifica los campos e inténtalo nuevamente.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const totalWeeklySets = days.reduce(
    (sum, d) => sum + d.exercises.reduce((s, ex) => s + (Number(ex.sets) || 0), 0),
    0
  );
  const totalExercises = days.reduce((sum, d) => sum + d.exercises.length, 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-black/55 backdrop-blur-xs animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="routine-builder-title"
    >
      <form
        onSubmit={handleSubmit}
        className="bg-surface-container-lowest rounded-2xl max-w-6xl w-full max-h-[calc(100dvh-1rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] sm:max-h-[92vh] shadow-2xl border border-surface-container flex flex-col overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-surface-container bg-surface-container-low flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-xl">edit_calendar</span>
            </div>
            <div className="min-w-0">
              <h2
                id="routine-builder-title"
                className="font-headline-md text-lg sm:text-xl font-bold text-on-surface truncate"
              >
                {mode === 'edit' ? `Editar Rutina: ${initialRoutine?.name}` : 'Crear Nueva Rutina Personalizada'}
              </h2>
              <p className="text-xs text-on-surface-variant truncate">
                Configura días, ejercicios del catálogo o personalizados, series, repeticiones, RIR y descansos.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar editor de rutina"
            className="w-10 h-10 rounded-xl text-on-surface-variant hover:bg-surface-container hover:text-on-surface flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-xl">close</span>
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 flex flex-col gap-5">
          {errorMessage && (
            <div className="p-3 rounded-xl bg-error-container text-on-error-container border border-error/30 text-xs font-medium flex items-center gap-2">
              <span className="material-symbols-outlined text-base shrink-0">error</span>
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Collapsible AI Routine Generator Block */}
          <section className="rounded-2xl border border-primary/25 bg-primary/[0.04] overflow-hidden">
            <button
              type="button"
              onClick={() => setIsAiPanelOpen(prev => !prev)}
              aria-expanded={isAiPanelOpen}
              className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-primary/[0.04] transition-colors min-h-[48px]"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-lg bg-primary/12 text-primary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-lg">auto_awesome</span>
                </span>
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-bold text-on-surface truncate">
                    Asistente IA: Generar borrador de rutina
                  </div>
                  <div className="text-[11px] text-on-surface-variant truncate">
                    Define tus objetivos y disponibilidad para pre-llenar días, ejercicios, series y RIR.
                  </div>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary shrink-0">
                <span>{isAiPanelOpen ? 'Ocultar' : 'Configurar'}</span>
                <span className="material-symbols-outlined text-base">
                  {isAiPanelOpen ? 'expand_less' : 'expand_more'}
                </span>
              </span>
            </button>

            {isAiPanelOpen && (
              <div className="px-4 pb-4 pt-2 border-t border-primary/15 flex flex-col gap-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="flex flex-col gap-1">
                    <label className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                      Objetivo IA
                    </label>
                    <select
                      value={aiGoal}
                      onChange={e => setAiGoal(e.target.value as AiGenerateRoutineInput['goal'])}
                      className="min-h-[40px] px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container text-xs sm:text-sm font-semibold text-on-surface focus:outline-hidden focus:border-primary"
                    >
                      {GOAL_OPTIONS.map(opt => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                      Días / semana
                    </label>
                    <select
                      value={aiDaysPerWeek}
                      onChange={e => setAiDaysPerWeek(Number(e.target.value))}
                      className="min-h-[40px] px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container text-xs sm:text-sm font-semibold text-on-surface focus:outline-hidden focus:border-primary"
                    >
                      {[2, 3, 4, 5, 6, 7].map(n => (
                        <option key={n} value={n}>
                          {n} días por semana
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                      Nivel
                    </label>
                    <select
                      value={aiExperienceLevel}
                      onChange={e =>
                        setAiExperienceLevel(e.target.value as AiGenerateRoutineInput['experienceLevel'])
                      }
                      className="min-h-[40px] px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container text-xs sm:text-sm font-semibold text-on-surface focus:outline-hidden focus:border-primary"
                    >
                      <option value="principiante">Principiante</option>
                      <option value="intermedio">Intermedio</option>
                      <option value="avanzado">Avanzado</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
                  <div className="flex-1 flex flex-col gap-1">
                    <label className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                      Preferencias, énfasis o compatibilidad con running
                    </label>
                    <input
                      type="text"
                      value={aiFocusNotes}
                      onChange={e => setAiFocusNotes(e.target.value)}
                      maxLength={1000}
                      placeholder='Ej. "5 días hipertrofia, compatibilizar con fondo de running el sábado"'
                      className="min-h-[42px] px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container text-xs sm:text-sm text-on-surface focus:outline-hidden focus:border-primary"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleGenerateAiRoutineDraft}
                    disabled={isOffline || isGeneratingAi}
                    title={isOffline ? 'Requiere conexión a internet' : undefined}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs sm:text-sm font-bold inline-flex flex-col items-center justify-center leading-tight shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    <span className="inline-flex items-center gap-2">
                      <span className={`material-symbols-outlined text-base ${isGeneratingAi ? 'animate-spin' : ''}`}>
                        {isGeneratingAi ? 'progress_activity' : 'auto_awesome'}
                      </span>
                      <span>{isGeneratingAi ? 'Generando...' : 'Generar borrador'}</span>
                    </span>
                    {isOffline && (
                      <span className="text-[10px] font-medium opacity-90">
                        Requiere conexión
                      </span>
                    )}
                  </button>
                </div>

                {aiErrorMessage && (
                  <div className="p-2.5 rounded-xl bg-error-container text-on-error-container border border-error/30 text-xs flex items-center gap-2">
                    <span className="material-symbols-outlined text-base shrink-0">warning</span>
                    <span>{aiErrorMessage}</span>
                  </div>
                )}

                {aiStatusNotice && (
                  <div className="p-2.5 rounded-xl bg-primary/10 text-primary border border-primary/25 text-xs font-medium flex items-center gap-2">
                    <span className="material-symbols-outlined text-base shrink-0">check_circle</span>
                    <span>{aiStatusNotice}</span>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Section 1: Metadata */}
          <section className="bg-surface-container-low rounded-2xl p-4 border border-surface-container grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-5 flex flex-col gap-1">
              <label className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                Nombre de la rutina *
              </label>
              <input
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="Ej. Hipertrofia 5 Días"
                maxLength={200}
                className="px-3 py-2.5 rounded-xl bg-surface-container-lowest border border-surface-container text-sm font-semibold text-on-surface focus:outline-hidden focus:border-primary"
              />
            </div>

            <div className="md:col-span-3 flex flex-col gap-1">
              <label className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                Objetivo principal
              </label>
              <select
                value={goal}
                onChange={e => setGoal(e.target.value as WorkoutRoutine['goal'])}
                className="px-3 py-2.5 rounded-xl bg-surface-container-lowest border border-surface-container text-sm font-semibold text-on-surface focus:outline-hidden focus:border-primary"
              >
                {GOAL_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2 flex flex-col gap-1">
              <label className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                Días / semana
              </label>
              <input
                type="number"
                min={1}
                max={14}
                value={frequencyDays}
                onChange={e => setFrequencyDays(Math.max(1, Math.min(14, parseInt(e.target.value, 10) || 1)))}
                className="px-3 py-2.5 rounded-xl bg-surface-container-lowest border border-surface-container text-sm font-bold text-on-surface tabular-nums text-center focus:outline-hidden focus:border-primary"
              />
            </div>

            <div className="md:col-span-2 flex flex-col justify-end">
              <label className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-surface-container-lowest border border-surface-container cursor-pointer select-none min-h-[42px]">
                <input
                  type="checkbox"
                  checked={activateOnSave}
                  onChange={e => setActivateOnSave(e.target.checked)}
                  className="w-4 h-4 accent-primary rounded"
                />
                <span className="text-xs font-semibold text-on-surface whitespace-nowrap">Activar</span>
              </label>
            </div>

            <div className="md:col-span-12 flex flex-col gap-1">
              <label className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                Descripción / Enfoque del bloque
              </label>
              <input
                type="text"
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="Ej. Bloque de acumulación con prioridad en espalda y pecho..."
                maxLength={2000}
                className="px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container text-xs sm:text-sm text-on-surface focus:outline-hidden focus:border-primary"
              />
            </div>
          </section>

          {/* Section 2: Days & Exercises Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left Column (4 cols): Days List */}
            <aside className="lg:col-span-4 flex flex-col gap-3 bg-surface-container-low rounded-2xl p-3.5 border border-surface-container">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-headline-sm text-sm font-bold text-on-surface">
                    Días de la Rutina ({days.length})
                  </h3>
                  <p className="text-[11px] text-on-surface-variant tabular-nums">
                    {totalExercises} ejercicios • {totalWeeklySets} series totales
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAddDay}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-primary text-on-primary text-xs font-bold hover:bg-primary-container transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-sm">add</span>
                  <span>Añadir día</span>
                </button>
              </div>

              <div className="flex flex-col gap-2">
                {days.map((day, idx) => {
                  const isSelected = idx === selectedDayIndex;
                  const setsCount = day.exercises.reduce((acc, ex) => acc + (Number(ex.sets) || 0), 0);
                  return (
                    <div
                      key={day.id}
                      className={`rounded-xl border transition-all p-2.5 flex items-center justify-between gap-2 ${
                        isSelected
                          ? 'bg-surface-container-lowest border-primary shadow-xs'
                          : 'bg-surface-container-lowest/60 border-surface-container hover:border-primary/40'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDayIndex(idx);
                          setIsPickerOpen(false);
                        }}
                        className="flex-1 text-left min-w-0 cursor-pointer py-1"
                      >
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
                          <span>Día {idx + 1}</span>
                          {day.dayOfWeek && <span className="text-on-surface-variant">• {day.dayOfWeek}</span>}
                          {day.isRestDay && (
                            <span className="text-secondary font-medium">• Descanso</span>
                          )}
                        </div>
                        <div className="font-headline-sm text-sm font-bold text-on-surface truncate">
                          {day.shortName || day.name}
                        </div>
                        <div className="text-[11px] text-on-surface-variant tabular-nums mt-0.5">
                          {day.isRestDay && day.exercises.length === 0
                            ? 'Recuperación activa'
                            : `${day.exercises.length} ejercicios • ${setsCount} series`}
                        </div>
                      </button>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleMoveDay(idx, idx - 1)}
                          disabled={idx === 0}
                          title="Subir día"
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:bg-surface-container disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                        >
                          <span className="material-symbols-outlined text-base">arrow_upward</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveDay(idx, idx + 1)}
                          disabled={idx === days.length - 1}
                          title="Bajar día"
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:bg-surface-container disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                        >
                          <span className="material-symbols-outlined text-base">arrow_downward</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveDay(idx)}
                          disabled={days.length <= 1}
                          title="Eliminar día"
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-error/80 hover:bg-error/10 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                        >
                          <span className="material-symbols-outlined text-base">delete</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Resumen semanal por subgrupo muscular */}
              <div className="mt-1 pt-3 border-t border-surface-container flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
                    Series semanales por subgrupo
                  </span>
                  <span className="text-[11px] font-semibold text-primary tabular-nums">
                    {weeklySubgroupVolume.length} activos
                  </span>
                </div>
                {weeklySubgroupVolume.length === 0 ? (
                  <p className="text-[11px] text-on-surface-variant">
                    Añade ejercicios para ver el reparto semanal de series por subgrupo.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] text-on-surface leading-relaxed tabular-nums">
                    {weeklySubgroupVolume.map((entry, idx) => (
                      <span key={entry.subgroup} className="inline-flex items-center gap-1">
                        <span className="text-on-surface-variant">{entry.label}:</span>
                        <strong className="text-on-surface font-bold">{entry.sets} s</strong>
                        {idx < weeklySubgroupVolume.length - 1 && (
                          <span className="text-outline-variant ml-1" aria-hidden="true">·</span>
                        )}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </aside>

            {/* Right Column (8 cols): Active Day Details + Exercises */}
            {activeDay && (
              <div className="lg:col-span-8 flex flex-col gap-4">
                {/* Day Config Box */}
                <div className="bg-surface-container-low rounded-2xl p-4 border border-surface-container flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-primary">
                      Editando Día {selectedDayIndex + 1}
                    </span>
                    <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-surface-container-lowest border border-surface-container cursor-pointer text-xs font-semibold text-on-surface">
                      <input
                        type="checkbox"
                        checked={Boolean(activeDay.isRestDay)}
                        onChange={e => updateDayAt(selectedDayIndex, { isRestDay: e.target.checked })}
                        className="w-4 h-4 accent-primary rounded"
                      />
                      <span>Día de descanso</span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant">
                        Nombre corto
                      </label>
                      <input
                        type="text"
                        value={activeDay.shortName}
                        onChange={e => updateDayAt(selectedDayIndex, { shortName: e.target.value })}
                        placeholder="Ej. Torso Pesado"
                        className="px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container text-sm font-semibold text-on-surface focus:outline-hidden focus:border-primary"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant">
                        Día de la semana
                      </label>
                      <select
                        value={activeDay.dayOfWeek || 'Flexible'}
                        onChange={e => updateDayAt(selectedDayIndex, { dayOfWeek: e.target.value })}
                        className="px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container text-sm text-on-surface focus:outline-hidden focus:border-primary"
                      >
                        {WEEKDAY_OPTIONS.map(wd => (
                          <option key={wd} value={wd}>
                            {wd}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant">
                        Enfoque del día
                      </label>
                      <input
                        type="text"
                        value={activeDay.focusDescription || ''}
                        onChange={e => updateDayAt(selectedDayIndex, { focusDescription: e.target.value })}
                        placeholder="Ej. Fuerza e hipertrofia"
                        className="px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container text-sm text-on-surface focus:outline-hidden focus:border-primary"
                      />
                    </div>
                  </div>
                </div>

                {/* Add Exercise / Picker Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-headline-sm text-base font-bold text-on-surface">
                      Ejercicios de {activeDay.shortName || activeDay.name} ({activeDay.exercises.length})
                    </h4>
                    <p className="text-xs text-on-surface-variant">
                      Ajusta series, rango de repeticiones, RIR objetivo, peso opcional y descanso.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsPickerOpen(prev => !prev)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-base">
                      {isPickerOpen ? 'close' : 'add_circle'}
                    </span>
                    <span>{isPickerOpen ? 'Cerrar catálogo' : '+ Añadir ejercicio'}</span>
                  </button>
                </div>

                {/* Inline Exercise Catalog + Custom Exercise Creator */}
                {isPickerOpen && (
                  <div className="rounded-2xl border border-primary/40 bg-surface-container-low p-4 flex flex-col gap-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="relative flex-1">
                        <span className="material-symbols-outlined absolute left-3 top-2.5 text-on-surface-variant text-base">
                          search
                        </span>
                        <input
                          type="text"
                          value={exerciseSearch}
                          onChange={e => setExerciseSearch(e.target.value)}
                          placeholder="Buscar ejercicio por nombre, músculo o equipamiento..."
                          className="w-full pl-9 pr-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container text-sm text-on-surface focus:outline-hidden focus:border-primary"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowCustomForm(prev => !prev)}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-surface-container-lowest hover:bg-surface-container border border-primary/40 text-primary text-xs font-bold cursor-pointer whitespace-nowrap"
                      >
                        <span className="material-symbols-outlined text-base">add_box</span>
                        <span>{showCustomForm ? 'Ocultar personalizado' : 'Crear ejercicio personalizado'}</span>
                      </button>
                    </div>

                    {showCustomForm && (
                      <div className="p-3.5 rounded-xl bg-surface-container-lowest border border-primary/30 flex flex-col gap-3">
                        <div className="text-xs font-bold text-primary uppercase tracking-wider">
                          Nuevo ejercicio personalizado
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                          <div className="sm:col-span-5 flex flex-col gap-1">
                            <label className="text-[11px] font-semibold text-on-surface-variant">Nombre *</label>
                            <input
                              type="text"
                              value={customName}
                              onChange={e => setCustomName(e.target.value)}
                              placeholder="Ej. Press inclinado Multipower"
                              className="px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-sm text-on-surface focus:outline-hidden focus:border-primary"
                            />
                          </div>
                          <div className="sm:col-span-4 flex flex-col gap-1">
                            <label className="text-[11px] font-semibold text-on-surface-variant">
                              Subgrupo muscular principal
                            </label>
                            <select
                              value={customMuscle}
                              onChange={e => setCustomMuscle(e.target.value as MuscleSubgroup)}
                              className="px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-sm text-on-surface focus:outline-hidden focus:border-primary"
                            >
                              {MACRO_REGION_ORDER.map(regionId => (
                                <optgroup key={regionId} label={MACRO_REGION_META[regionId].label}>
                                  {MACRO_REGION_META[regionId].subgroups.map(subId => (
                                    <option key={subId} value={subId}>
                                      {MUSCLE_SUBGROUP_LABELS[subId]}
                                    </option>
                                  ))}
                                </optgroup>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-3 flex flex-col gap-1">
                            <label className="text-[11px] font-semibold text-on-surface-variant">
                              Equipamiento
                            </label>
                            <select
                              value={customEquipment}
                              onChange={e => setCustomEquipment(e.target.value as EquipmentRequired)}
                              className="px-3 py-2 rounded-lg bg-surface-container-low border border-surface-container text-sm text-on-surface focus:outline-hidden focus:border-primary"
                            >
                              {EQUIPMENT_OPTIONS.map(eq => (
                                <option key={eq.value} value={eq.value}>
                                  {eq.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
                          <label className="inline-flex items-center gap-2 text-xs text-on-surface cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={customSavePersonal}
                              onChange={e => setCustomSavePersonal(e.target.checked)}
                              className="w-4 h-4 accent-primary rounded"
                            />
                            <span>Guardar en Mis Ejercicios para futuras rutinas</span>
                          </label>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setShowCustomForm(false)}
                              className="px-3 py-1.5 rounded-lg bg-surface-container text-xs font-semibold text-on-surface cursor-pointer"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCreateAndAddCustomExercise()}
                              disabled={isCreatingCustom}
                              className="px-3.5 py-1.5 rounded-lg bg-primary text-on-primary text-xs font-bold cursor-pointer hover:bg-primary-container disabled:opacity-50"
                            >
                              {isCreatingCustom ? 'Guardando...' : 'Crear y añadir al día'}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Filtro superior por Macro-grupo */}
                    <div className="flex flex-col gap-1.5">
                      <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                        <button
                          type="button"
                          onClick={() => {
                            setMacroFilter('todos');
                            setMuscleFilter('todos');
                          }}
                          className={`min-h-[38px] sm:min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold shrink-0 whitespace-nowrap transition-colors cursor-pointer ${
                            macroFilter === 'todos'
                              ? 'bg-on-surface text-surface-container-lowest'
                              : 'bg-surface-container-lowest text-on-surface-variant border border-surface-container hover:bg-surface-container'
                          }`}
                        >
                          Todos
                        </button>
                        {MACRO_FILTER_ORDER.map(macroId => (
                          <button
                            key={macroId}
                            type="button"
                            onClick={() => {
                              setMacroFilter(macroId);
                              if (
                                muscleFilter !== 'todos' &&
                                !MACRO_FILTER_META[macroId].subgroups.includes(muscleFilter)
                              ) {
                                setMuscleFilter('todos');
                              }
                            }}
                            className={`min-h-[38px] sm:min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold shrink-0 whitespace-nowrap transition-colors cursor-pointer ${
                              macroFilter === macroId
                                ? 'bg-on-surface text-surface-container-lowest'
                                : 'bg-surface-container-lowest text-on-surface-variant border border-surface-container hover:bg-surface-container'
                            }`}
                          >
                            {MACRO_FILTER_META[macroId].label}
                          </button>
                        ))}
                      </div>

                      {/* Filtro secundario por Subgrupo específico */}
                      <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                        <button
                          type="button"
                          onClick={() => setMuscleFilter('todos')}
                          className={`min-h-[36px] sm:min-h-[32px] px-2.5 py-1 rounded-md text-[11px] font-semibold shrink-0 whitespace-nowrap transition-colors cursor-pointer ${
                            muscleFilter === 'todos'
                              ? 'bg-primary text-on-primary'
                              : 'bg-surface-container-lowest text-on-surface-variant border border-surface-container hover:bg-surface-container'
                          }`}
                        >
                          {macroFilter === 'todos' ? 'Todos los subgrupos' : `Todo ${MACRO_FILTER_META[macroFilter].label}`}
                        </button>
                        {availableSubgroupChips.map(sub => (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => setMuscleFilter(sub.id)}
                            className={`min-h-[36px] sm:min-h-[32px] px-2.5 py-1 rounded-md text-[11px] font-semibold shrink-0 whitespace-nowrap transition-colors cursor-pointer ${
                              muscleFilter === sub.id
                                ? 'bg-primary text-on-primary'
                                : 'bg-surface-container-lowest text-on-surface-variant border border-surface-container hover:bg-surface-container'
                            }`}
                          >
                            {sub.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Catalog Results */}
                    <div className="max-h-56 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {filteredCatalog.length === 0 ? (
                        <div className="sm:col-span-2 p-4 text-center text-xs text-on-surface-variant bg-surface-container-lowest rounded-xl border border-surface-container">
                          No hay coincidencias en el catálogo. Usa{' '}
                          <button
                            type="button"
                            onClick={() => {
                              setShowCustomForm(true);
                              if (exerciseSearch.trim()) setCustomName(exerciseSearch.trim());
                            }}
                            className="text-primary font-bold underline cursor-pointer"
                          >
                            Crear ejercicio personalizado
                          </button>
                          .
                        </div>
                      ) : (
                        filteredCatalog.map(ex => (
                          <button
                            key={ex.id}
                            type="button"
                            onClick={() => handleAddExerciseToSelectedDay(ex)}
                            className="p-2.5 rounded-xl bg-surface-container-lowest hover:border-primary border border-surface-container text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-bold text-on-surface truncate">
                                  {ex.name}
                                </span>
                                {(ex.scope === 'personal' || ex.isCustom) && (
                                  <span className="px-1.5 py-0.5 rounded bg-primary/12 text-primary text-[10px] font-bold shrink-0">
                                    Personal
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-on-surface-variant truncate">
                                {formatMuscleSubgroupLabel(ex.muscleGroup, ex.name)} •{' '}
                                <span className="capitalize">{ex.equipment.replace('_', ' ')}</span>
                              </div>
                            </div>
                            <span className="material-symbols-outlined text-primary text-lg shrink-0">
                              add_circle
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {/* Exercises List for Selected Day */}
                {activeDay.exercises.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-surface-container bg-surface-container-low/50 p-8 text-center flex flex-col items-center gap-2">
                    <span className="material-symbols-outlined text-3xl text-on-surface-variant">
                      {activeDay.isRestDay ? 'bedtime' : 'fitness_center'}
                    </span>
                    <p className="text-sm font-semibold text-on-surface">
                      {activeDay.isRestDay
                        ? 'Día configurado como Descanso Activo'
                        : 'Este día aún no tiene ejercicios'}
                    </p>
                    <p className="text-xs text-on-surface-variant max-w-md">
                      {activeDay.isRestDay
                        ? 'Puedes dejarlo vacío para recuperación o añadir trabajo ligero si lo necesitas.'
                        : 'Pulsa "+ Añadir ejercicio" para elegir del catálogo o crear un ejercicio personalizado.'}
                    </p>
                    {!isPickerOpen && (
                      <button
                        type="button"
                        onClick={() => setIsPickerOpen(true)}
                        className="mt-1 px-4 py-2 rounded-xl bg-primary text-on-primary text-xs font-bold cursor-pointer hover:bg-primary-container"
                      >
                        Añadir primer ejercicio
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {activeDay.exercises.map((cfg, exIdx) => {
                      const resolved = resolvePlannedExerciseDisplay(cfg);
                      return (
                        <div
                          key={cfg.id}
                          className="rounded-2xl border border-surface-container bg-surface-container-lowest p-3.5 flex flex-col gap-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2.5 min-w-0">
                              <span className="w-7 h-7 rounded-lg bg-primary/10 text-primary font-bold text-xs flex items-center justify-center shrink-0 tabular-nums">
                                {exIdx + 1}
                              </span>
                              <div className="min-w-0">
                                <div className="font-headline-sm text-sm font-bold text-on-surface truncate">
                                  {resolved.name}
                                </div>
                                <div className="text-[11px] text-on-surface-variant">
                                  {formatMuscleSubgroupLabel(resolved.muscleGroup, resolved.name)} •{' '}
                                  <span className="capitalize">{resolved.equipment.replace('_', ' ')}</span>
                                  {resolved.isCustom ? ' • Personalizado' : ''}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleMoveExercise(exIdx, exIdx - 1)}
                                disabled={exIdx === 0}
                                title="Mover arriba"
                                className="w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:bg-surface-container disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                              >
                                <span className="material-symbols-outlined text-base">arrow_upward</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleMoveExercise(exIdx, exIdx + 1)}
                                disabled={exIdx === activeDay.exercises.length - 1}
                                title="Mover abajo"
                                className="w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:bg-surface-container disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                              >
                                <span className="material-symbols-outlined text-base">arrow_downward</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveExercise(exIdx)}
                                title="Quitar ejercicio"
                                className="w-8 h-8 rounded-lg flex items-center justify-center text-error/80 hover:bg-error/10 cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-base">delete</span>
                              </button>
                            </div>
                          </div>

                          {/* Target Config Inputs */}
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                            <div className="flex flex-col gap-1">
                              <label className="text-[10px] font-semibold uppercase tracking-wider text-on-surface-variant">
                                Series
                              </label>
                              <input
                                type="number"
                                min={1}
                                max={30}
                                value={cfg.sets}
                                onChange={e =>
                                  handleUpdateExercise(exIdx, {
                                    sets: Math.max(1, Math.min(30, parseInt(e.target.value, 10) || 1)),
                                  })
                                }
                                className="px-2.5 py-2 rounded-lg bg-surface-container-low border border-surface-container text-sm font-bold text-on-surface text-center tabular-nums focus:outline-hidden focus:border-primary"
                              />
                            </div>

                            <div className="flex flex-col gap-1">
                              <label className="text-[10px] font-semibold uppercase tracking-wider text-on-surface-variant">
                                Reps mín
                              </label>
                              <input
                                type="number"
                                min={1}
                                max={200}
                                value={cfg.repsMin}
                                onChange={e =>
                                  handleUpdateExercise(exIdx, {
                                    repsMin: Math.max(1, Math.min(200, parseInt(e.target.value, 10) || 1)),
                                  })
                                }
                                className="px-2.5 py-2 rounded-lg bg-surface-container-low border border-surface-container text-sm font-bold text-on-surface text-center tabular-nums focus:outline-hidden focus:border-primary"
                              />
                            </div>

                            <div className="flex flex-col gap-1">
                              <label className="text-[10px] font-semibold uppercase tracking-wider text-on-surface-variant">
                                Reps máx
                              </label>
                              <input
                                type="number"
                                min={cfg.repsMin}
                                max={200}
                                value={cfg.repsMax}
                                onChange={e =>
                                  handleUpdateExercise(exIdx, {
                                    repsMax: Math.max(
                                      cfg.repsMin,
                                      Math.min(200, parseInt(e.target.value, 10) || cfg.repsMin)
                                    ),
                                  })
                                }
                                className="px-2.5 py-2 rounded-lg bg-surface-container-low border border-surface-container text-sm font-bold text-on-surface text-center tabular-nums focus:outline-hidden focus:border-primary"
                              />
                            </div>

                            <div className="flex flex-col gap-1">
                              <label className="text-[10px] font-semibold uppercase tracking-wider text-on-surface-variant">
                                RIR obj.
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={10}
                                step={0.5}
                                value={cfg.targetRir ?? 2}
                                onChange={e =>
                                  handleUpdateExercise(exIdx, {
                                    targetRir: Math.max(0, Math.min(10, parseFloat(e.target.value) || 0)),
                                  })
                                }
                                className="px-2.5 py-2 rounded-lg bg-surface-container-low border border-surface-container text-sm font-bold text-primary text-center tabular-nums focus:outline-hidden focus:border-primary"
                              />
                            </div>

                            <div className="flex flex-col gap-1">
                              <label className="text-[10px] font-semibold uppercase tracking-wider text-on-surface-variant">
                                Peso obj. (kg)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={1000}
                                step={0.5}
                                placeholder="Opcional"
                                value={cfg.targetWeightKg && cfg.targetWeightKg > 0 ? cfg.targetWeightKg : ''}
                                onChange={e => {
                                  const raw = e.target.value;
                                  handleUpdateExercise(exIdx, {
                                    targetWeightKg:
                                      raw === ''
                                        ? undefined
                                        : Math.max(0, Math.min(1000, parseFloat(raw) || 0)),
                                  });
                                }}
                                className="px-2.5 py-2 rounded-lg bg-surface-container-low border border-surface-container text-sm font-semibold text-on-surface text-center tabular-nums focus:outline-hidden focus:border-primary"
                              />
                            </div>

                            <div className="flex flex-col gap-1">
                              <label className="text-[10px] font-semibold uppercase tracking-wider text-on-surface-variant">
                                Descanso (s)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={900}
                                step={15}
                                value={cfg.restSeconds}
                                onChange={e =>
                                  handleUpdateExercise(exIdx, {
                                    restSeconds: Math.max(0, Math.min(900, parseInt(e.target.value, 10) || 0)),
                                  })
                                }
                                className="px-2.5 py-2 rounded-lg bg-surface-container-low border border-surface-container text-sm font-bold text-on-surface text-center tabular-nums focus:outline-hidden focus:border-primary"
                              />
                            </div>
                          </div>

                          <div className="flex flex-col gap-1">
                            <input
                              type="text"
                              value={cfg.notes || ''}
                              onChange={e => handleUpdateExercise(exIdx, { notes: e.target.value })}
                              placeholder="Notas técnicas (ej. Pausa de 1s abajo, control excéntrico de 2-3s)"
                              className="px-3 py-1.5 rounded-lg bg-surface-container-low border border-surface-container text-xs text-on-surface focus:outline-hidden focus:border-primary"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="px-4 sm:px-6 pt-3.5 pb-[max(1rem,env(safe-area-inset-bottom))] sm:py-3.5 border-t border-surface-container bg-surface-container-low flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <span className="text-xs text-on-surface-variant">
            Los cambios se guardan directamente en tu cuenta sin alterar el historial de entrenamientos pasados.
          </span>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface text-xs sm:text-sm font-semibold cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-5 py-2.5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs sm:text-sm font-bold shadow-xs flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-base">
                {isSaving ? 'sync' : 'save'}
              </span>
              <span>
                {isSaving
                  ? 'Guardando...'
                  : mode === 'edit'
                  ? 'Guardar Cambios'
                  : 'Crear Rutina'}
              </span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
