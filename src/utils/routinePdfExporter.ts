import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { getAllExercises } from '../data/exerciseCatalog';
import { WorkoutSessionRecord } from '../types';
import { ExecutedWorkout, ExerciseItem, MuscleGroup, WorkoutRoutine } from '../types/workout';
import {
  formatRoutineGoalLabel,
  getLastExerciseLift,
  MUSCLE_GROUP_LABELS,
  resolvePlannedExerciseDisplay,
} from './workoutHistoryHelpers';

export interface RoutinePdfExportOptions {
  exercisesCatalog?: ExerciseItem[];
  executedWorkoutsHistory?: ExecutedWorkout[];
  workoutHistory?: WorkoutSessionRecord[];
  lastLiftsByExerciseId?: Record<string, string>;
}

function sanitizePdfFilenamePart(raw: string): string {
  const normalized = (raw || 'Rutina')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return normalized || 'Rutina';
}

export function exportRoutineToPdf(
  routine: WorkoutRoutine,
  options: RoutinePdfExportOptions = {}
): string {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2; // 182mm on A4

  const catalog = options.exercisesCatalog ?? getAllExercises();
  const catalogById = new Map<string, ExerciseItem>(catalog.map(item => [item.id, item]));
  const executedHistory = options.executedWorkoutsHistory ?? [];
  const legacyHistory = options.workoutHistory ?? [];

  const totalWeeklySets = routine.days.reduce(
    (sum, day) => sum + day.exercises.reduce((dSum, ex) => dSum + ex.sets, 0),
    0
  );
  const totalExercisesCount = routine.days.reduce((sum, day) => sum + day.exercises.length, 0);
  const generatedDate = new Date().toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  // --- CABECERA PRINCIPAL ---
  doc.setFillColor(0, 105, 72); // VigorCore primary emerald #006948
  doc.rect(0, 0, pageWidth, 24, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('VIGORCORE — PLAN DE ENTRENAMIENTO', marginX, 11);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Generado: ${generatedDate}`, pageWidth - marginX, 11, { align: 'right' });

  doc.setFontSize(9);
  doc.text(
    `Objetivo: ${formatRoutineGoalLabel(routine.goal)}   |   Frecuencia: ${routine.frequencyDays} días/semana   |   ${totalExercisesCount} ejercicios · ${totalWeeklySets} series/sem`,
    marginX,
    18.5
  );

  // Nombre de la rutina y descripción
  let cursorY = 33;
  doc.setTextColor(11, 28, 48);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  const titleLines = doc.splitTextToSize(routine.name || 'Rutina Personalizada', contentWidth) as string[];
  doc.text(titleLines, marginX, cursorY);
  cursorY += titleLines.length * 6.5;

  if (routine.description && routine.description.trim()) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    const descLines = doc.splitTextToSize(routine.description.trim(), contentWidth) as string[];
    doc.text(descLines, marginX, cursorY);
    cursorY += descLines.length * 4.5 + 3;
  } else {
    cursorY += 2;
  }

  // Línea separadora
  doc.setDrawColor(214, 224, 235);
  doc.setLineWidth(0.4);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 7;

  // --- SECCIONES POR CADA DÍA ---
  routine.days.forEach((day, dayIdx) => {
    // Asegurar espacio suficiente para el bloque de cabecera del día
    if (cursorY > pageHeight - 48) {
      doc.addPage();
      cursorY = 18;
    }

    const dayLabel = `Día ${dayIdx + 1} · ${day.name || day.shortName || `Sesión ${dayIdx + 1}`}`;
    const weekdaySuffix = day.dayOfWeek ? ` (${day.dayOfWeek})` : '';
    const restBadge = day.isRestDay ? '  [DÍA DE DESCANSO]' : '';
    const daySets = day.exercises.reduce((acc, ex) => acc + ex.sets, 0);
    const focusLine =
      day.focusDescription?.trim() ||
      (day.isRestDay ? 'Recuperación activa, movilidad articular y caminata suave' : 'Entrenamiento estructurado');

    // Tarjeta de título del día
    doc.setFillColor(239, 244, 255);
    doc.roundedRect(marginX, cursorY, contentWidth, 14, 1.5, 1.5, 'F');
    doc.setFillColor(day.isRestDay ? 100 : 0, day.isRestDay ? 116 : 105, day.isRestDay ? 139 : 72);
    doc.rect(marginX, cursorY, 2.2, 14, 'F');

    doc.setTextColor(11, 28, 48);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text(`${dayLabel}${weekdaySuffix}${restBadge}`, marginX + 5, cursorY + 5.5);

    doc.setTextColor(71, 85, 105);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(
      `Enfoque: ${focusLine}   •   ${day.exercises.length} ejercicios · ${daySets} series`,
      marginX + 5,
      cursorY + 11
    );

    cursorY += 17;

    if (day.exercises.length === 0) {
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(marginX, cursorY, contentWidth, 10, 1.5, 1.5, 'FD');
      doc.setTextColor(100, 116, 139);
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8.5);
      doc.text(
        day.isRestDay
          ? 'Jornada dedicada a descanso y recuperación neuromuscular.'
          : 'No hay ejercicios configurados para este día.',
        marginX + 4,
        cursorY + 6.3
      );
      cursorY += 15;
      return;
    }

    const tableRows = day.exercises.map((cfg, exIdx) => {
      const catalogMatch = catalogById.get(cfg.exerciseId);
      const resolved = resolvePlannedExerciseDisplay(cfg);
      const exerciseName = catalogMatch?.name || resolved.name;
      const muscleLabel =
        MUSCLE_GROUP_LABELS[
          (catalogMatch?.muscleGroup || resolved.muscleGroup) as MuscleGroup
        ] ||
        String(catalogMatch?.muscleGroup || resolved.muscleGroup || '');

      const repsLabel =
        cfg.repsMax && cfg.repsMax !== cfg.repsMin
          ? `${cfg.repsMin}-${cfg.repsMax}`
          : `${cfg.repsMin}`;
      const rirLabel = `RIR ${cfg.targetRir ?? 2}`;

      const explicitLastLift = options.lastLiftsByExerciseId?.[cfg.exerciseId];
      const computedLastLift = !explicitLastLift
        ? getLastExerciseLift(cfg.exerciseId, exerciseName, executedHistory, legacyHistory)
        : null;
      const lastLiftText = explicitLastLift || (computedLastLift ? `${computedLastLift.weightKg} kg × ${computedLastLift.reps}` : '');

      let weightRefLabel = '—';
      if (cfg.targetWeightKg && cfg.targetWeightKg > 0 && lastLiftText) {
        weightRefLabel = `Meta ${cfg.targetWeightKg} kg\nÚlt: ${lastLiftText}`;
      } else if (cfg.targetWeightKg && cfg.targetWeightKg > 0) {
        weightRefLabel = `${cfg.targetWeightKg} kg (Meta)`;
      } else if (lastLiftText) {
        weightRefLabel = `${lastLiftText} (Últ.)`;
      }

      const notesParts: string[] = [];
      if (cfg.tempo) notesParts.push(`Tempo ${cfg.tempo}`);
      if (cfg.notes && cfg.notes.trim()) notesParts.push(cfg.notes.trim());

      return [
        String(cfg.orderIndex || exIdx + 1),
        exerciseName,
        muscleLabel,
        String(cfg.sets),
        repsLabel,
        rirLabel,
        weightRefLabel,
        `${cfg.restSeconds}s`,
        notesParts.join(' · ') || '—',
      ];
    });

    autoTable(doc, {
      startY: cursorY,
      margin: { left: marginX, right: marginX, top: 16, bottom: 20 },
      head: [['#', 'Ejercicio', 'Grupo Muscular', 'Series', 'Reps', 'RIR', 'Peso Ref.', 'Descanso', 'Notas']],
      body: tableRows,
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 8,
        textColor: [11, 28, 48],
        lineColor: [226, 232, 240],
        lineWidth: 0.2,
        cellPadding: 2.3,
        valign: 'middle',
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: [0, 105, 72],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8,
        halign: 'left',
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles: {
        0: { cellWidth: 8, halign: 'center', fontStyle: 'bold' },
        1: { cellWidth: 40, fontStyle: 'bold' },
        2: { cellWidth: 23 },
        3: { cellWidth: 12, halign: 'center' },
        4: { cellWidth: 14, halign: 'center' },
        5: { cellWidth: 13, halign: 'center' },
        6: { cellWidth: 25 },
        7: { cellWidth: 16, halign: 'center' },
        8: { cellWidth: 31 },
      },
    });

    const docWithTable = doc as unknown as { lastAutoTable?: { finalY?: number } };
    cursorY = (docWithTable.lastAutoTable?.finalY ?? cursorY + 20) + 8;
  });

  // --- PIE DE PÁGINA EN TODAS LAS PÁGINAS ---
  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page++) {
    doc.setPage(page);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.line(marginX, pageHeight - 14, pageWidth - marginX, pageHeight - 14);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `VigorCore · Plan de Entrenamiento (${routine.name})`,
      marginX,
      pageHeight - 9
    );
    doc.text(
      `Página ${page} de ${totalPages}`,
      pageWidth - marginX,
      pageHeight - 9,
      { align: 'right' }
    );
  }

  const filename = `VigorCore_${sanitizePdfFilenamePart(routine.name)}.pdf`;
  doc.save(filename);
  return filename;
}
