import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExecutedWorkout, Mesocycle } from '../../types/workout';
import { MESOCYCLE_GOAL_LABELS, MesocycleBlockProgress } from '../../services/mesocycleService';
import { calculateEpley1RM } from '../../utils/workoutCalculations';
import { getLocalDateString } from '../../services/dateUtils';

interface ShareWorkoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  workout: ExecutedWorkout | null;
  activeMesocycle?: Mesocycle | null;
  mesocycleProgress?: MesocycleBlockProgress | null;
  onShowToast?: (text: string, type?: 'success' | 'info' | 'warning') => void;
}

type CardTheme = 'light' | 'dark';

interface ExerciseSummaryRow {
  name: string;
  effectiveSets: number;
  topWeightKg: number;
  topReps: number;
  topRir: number | null;
  estimated1RM: number;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function fitTextTruncated(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  const clean = String(text || '').trim();
  if (!clean || ctx.measureText(clean).width <= maxWidth) return clean;
  let end = clean.length;
  while (end > 1 && ctx.measureText(`${clean.slice(0, end)}…`).width > maxWidth) {
    end -= 1;
  }
  return `${clean.slice(0, end).trimEnd()}…`;
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }

  if (lines.length < maxLines && current) {
    lines.push(current);
  }

  if (lines.length === maxLines) {
    const consumedWords = lines.join(' ').split(/\s+/).length;
    if (consumedWords < words.length) {
      lines[maxLines - 1] = fitTextTruncated(ctx, `${lines[maxLines - 1]} …`, maxWidth);
    } else {
      lines[maxLines - 1] = fitTextTruncated(ctx, lines[maxLines - 1], maxWidth);
    }
  }

  return lines;
}

export const ShareWorkoutModal: React.FC<ShareWorkoutModalProps> = ({
  isOpen,
  onClose,
  workout,
  activeMesocycle,
  mesocycleProgress,
  onShowToast,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cardTheme, setCardTheme] = useState<CardTheme>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
      ? 'dark'
      : 'light'
  );
  const [isExporting, setIsExporting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setCardTheme(
      typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
        ? 'dark'
        : 'light'
    );
  }, [isOpen]);

  const canNativeShareFiles = useMemo(() => {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
    if (typeof navigator.canShare !== 'function' || typeof File === 'undefined') return false;
    try {
      const probe = new File(['v'], 'vigorcore.png', { type: 'image/png' });
      return navigator.canShare({ files: [probe] });
    } catch {
      return false;
    }
  }, []);

  const computedSummary = useMemo(() => {
    if (!workout) return null;

    const exerciseRows: ExerciseSummaryRow[] = [];
    let effectiveSetsCount = 0;
    let totalTonnageKg = 0;
    let rirSum = 0;
    let rirCount = 0;

    for (const ex of workout.exercisesSnapshot || []) {
      const effectiveSets = (ex.sets || []).filter(
        s => s.completed && s.type !== 'warmup' && s.reps > 0
      );
      if (effectiveSets.length === 0) continue;

      let bestWeight = 0;
      let bestReps = 0;
      let best1Rm = 0;
      let bestScore = -1;
      let bestRir: number | null = null;

      for (const s of effectiveSets) {
        const w = Number(s.weightKg) || 0;
        const r = Number(s.reps) || 0;
        effectiveSetsCount += 1;
        if (w > 0 && r > 0) {
          totalTonnageKg += w * r;
        }
        if (typeof s.rir === 'number' && Number.isFinite(s.rir)) {
          rirSum += s.rir;
          rirCount += 1;
        }
        const e1rm = w > 0 ? calculateEpley1RM(w, r).value : 0;
        const score = w > 0 ? w * (1 + r / 30) : r;
        if (score > bestScore) {
          bestScore = score;
          bestWeight = w;
          bestReps = r;
          best1Rm = e1rm;
          bestRir = typeof s.rir === 'number' && Number.isFinite(s.rir) ? s.rir : null;
        }
      }

      exerciseRows.push({
        name: ex.exerciseName,
        effectiveSets: effectiveSets.length,
        topWeightKg: bestWeight,
        topReps: bestReps,
        topRir: bestRir,
        estimated1RM: Math.round(best1Rm * 10) / 10,
      });
    }

    const finalVolume = Math.round(
      totalTonnageKg > 0 ? totalTonnageKg : workout.totalTonnageKg || 0
    );
    const finalEffectiveSets =
      effectiveSetsCount > 0 ? effectiveSetsCount : workout.totalCompletedSets || 0;
    const durationMinutes = Math.max(1, Math.round((workout.durationSeconds || 0) / 60));
    const avgRir =
      rirCount > 0
        ? Math.round((rirSum / rirCount) * 10) / 10
        : typeof workout.averageRir === 'number'
          ? workout.averageRir
          : null;

    const topHighlight =
      [...exerciseRows].sort((a, b) => {
        if (b.estimated1RM !== a.estimated1RM) return b.estimated1RM - a.estimated1RM;
        return b.topWeightKg * b.topReps - a.topWeightKg * a.topReps;
      })[0] || null;

    const rawDate = workout.completedAt || workout.startedAt;
    const dateObj = new Date(rawDate);
    const formattedDate = Number.isNaN(dateObj.getTime())
      ? getLocalDateString(rawDate)
      : dateObj.toLocaleDateString('es-ES', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        });

    let mesocycleLabel: string | null = null;
    if (activeMesocycle && activeMesocycle.status === 'active') {
      const weekStr = mesocycleProgress ? `Semana ${mesocycleProgress.currentWeek}` : null;
      const goalStr = MESOCYCLE_GOAL_LABELS[activeMesocycle.goal] || activeMesocycle.name;
      mesocycleLabel = weekStr ? `${weekStr} · ${goalStr}` : `${activeMesocycle.name} · ${goalStr}`;
    }

    return {
      title: workout.routineDayName || workout.routineName || 'Entrenamiento',
      subtitle:
        workout.routineName &&
        workout.routineDayName &&
        workout.routineName !== workout.routineDayName
          ? workout.routineName
          : null,
      formattedDate,
      dateIso: getLocalDateString(rawDate) || 'resumen',
      mesocycleLabel,
      finalVolume,
      finalEffectiveSets,
      durationMinutes,
      avgRir,
      sessionRpe: workout.sessionRpe ?? null,
      topHighlight,
      exerciseRows,
    };
  }, [workout, activeMesocycle, mesocycleProgress]);

  const drawCard = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas || !computedSummary) return;

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      try {
        await document.fonts.ready;
      } catch {}
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 1080;
    const H = 1350;
    const PAD = 72;
    const CONTENT_W = W - PAD * 2;
    const isDark = cardTheme === 'dark';

    const palette = isDark
      ? {
          bg: '#09090B',
          surface: '#121215',
          surfaceAlt: '#18181B',
          border: '#27272A',
          text: '#F8FAFC',
          muted: '#94A3B8',
          accent: '#10B981',
          accentSoft: 'rgba(16, 185, 129, 0.12)',
          glow: 'rgba(16, 185, 129, 0.10)',
        }
      : {
          bg: '#F8FAFC',
          surface: '#FFFFFF',
          surfaceAlt: '#F1F5F9',
          border: '#E2E8F0',
          text: '#0F172A',
          muted: '#64748B',
          accent: '#059669',
          accentSoft: 'rgba(5, 150, 105, 0.08)',
          glow: 'rgba(5, 150, 105, 0.07)',
        };

    const sansFont = '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const monoFont = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

    ctx.clearRect(0, 0, W, H);

    // Base background
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle top ambient gradient (minimal Apple Fitness depth)
    const radial = ctx.createRadialGradient(W * 0.82, 90, 40, W * 0.82, 90, 680);
    radial.addColorStop(0, palette.glow);
    radial.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = radial;
    ctx.fillRect(0, 0, W, H);

    // Top Header Bar
    let y = 84;
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 32px ${sansFont}`;
    ctx.fillStyle = palette.text;
    ctx.fillText('VigorCore', PAD, y);

    // Subtle accent bar under brand wordmark
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, PAD, y + 14, 42, 4, 2);
    ctx.fill();

    ctx.font = `500 26px ${sansFont}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'right';
    ctx.fillText(computedSummary.formattedDate, W - PAD, y);
    ctx.textAlign = 'left';

    // Mesocycle / Block kicker (if active)
    y = 172;
    if (computedSummary.mesocycleLabel) {
      ctx.font = `600 24px ${sansFont}`;
      ctx.fillStyle = palette.accent;
      ctx.fillText(fitTextTruncated(ctx, computedSummary.mesocycleLabel, CONTENT_W), PAD, y);
      y += 48;
    } else {
      y += 12;
    }

    // Main Workout Headline
    ctx.font = `700 54px ${sansFont}`;
    ctx.fillStyle = palette.text;
    const titleLines = wrapLines(ctx, computedSummary.title, CONTENT_W, 2);
    for (const line of titleLines) {
      ctx.fillText(line, PAD, y);
      y += 64;
    }

    if (computedSummary.subtitle) {
      ctx.font = `500 27px ${sansFont}`;
      ctx.fillStyle = palette.muted;
      ctx.fillText(fitTextTruncated(ctx, computedSummary.subtitle, CONTENT_W), PAD, y - 4);
      y += 44;
    } else {
      y += 14;
    }

    // 2x2 Protagonist Metrics Grid
    const gridTop = Math.max(y + 12, 340);
    const gap = 22;
    const cardW = (CONTENT_W - gap) / 2;
    const cardH = 162;

    const topPrValue = computedSummary.topHighlight
      ? computedSummary.topHighlight.topWeightKg > 0
        ? `${computedSummary.topHighlight.topWeightKg} kg × ${computedSummary.topHighlight.topReps}`
        : `${computedSummary.topHighlight.topReps} reps`
      : '—';
    const topPrSub = computedSummary.topHighlight
      ? computedSummary.topHighlight.name
      : 'Sin series efectivas';

    const metricCards = [
      {
        label: 'VOLUMEN TOTAL',
        value: `${computedSummary.finalVolume.toLocaleString('es-ES')} kg`,
        sub: 'Series efectivas',
        accent: true,
      },
      {
        label: 'SERIES EFECTIVAS',
        value: String(computedSummary.finalEffectiveSets),
        sub: `${computedSummary.exerciseRows.length} ejercicios`,
        accent: false,
      },
      {
        label: 'DURACIÓN',
        value: `${computedSummary.durationMinutes} min`,
        sub:
          computedSummary.avgRir !== null
            ? `RIR medio ${computedSummary.avgRir}`
            : 'Sesión completada',
        accent: false,
      },
      {
        label: 'TOP PR / DESTACADO',
        value: topPrValue,
        sub: topPrSub,
        accent: false,
      },
    ];

    metricCards.forEach((m, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const cx = PAD + col * (cardW + gap);
      const cy = gridTop + row * (cardH + gap);

      ctx.fillStyle = palette.surface;
      drawRoundedRect(ctx, cx, cy, cardW, cardH, 24);
      ctx.fill();

      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 2;
      drawRoundedRect(ctx, cx, cy, cardW, cardH, 24);
      ctx.stroke();

      ctx.font = `600 20px ${sansFont}`;
      ctx.fillStyle = palette.muted;
      ctx.fillText(m.label, cx + 28, cy + 44);

      ctx.font = `700 44px ${monoFont}`;
      ctx.fillStyle = m.accent ? palette.accent : palette.text;
      ctx.fillText(fitTextTruncated(ctx, m.value, cardW - 56), cx + 28, cy + 104);

      ctx.font = `500 21px ${sansFont}`;
      ctx.fillStyle = palette.muted;
      ctx.fillText(fitTextTruncated(ctx, m.sub, cardW - 56), cx + 28, cy + 138);
    });

    // Main Exercises + Top Set List
    const listContainerTop = gridTop + cardH * 2 + gap + 34;
    const footerReserved = 104;
    const listContainerH = H - listContainerTop - footerReserved;

    ctx.fillStyle = palette.surface;
    drawRoundedRect(ctx, PAD, listContainerTop, CONTENT_W, listContainerH, 26);
    ctx.fill();

    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, PAD, listContainerTop, CONTENT_W, listContainerH, 26);
    ctx.stroke();

    const listHeaderY = listContainerTop + 48;
    ctx.font = `700 25px ${sansFont}`;
    ctx.fillStyle = palette.text;
    ctx.fillText('Ejercicios y Top Set', PAD + 32, listHeaderY);

    ctx.font = `500 22px ${sansFont}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'right';
    ctx.fillText(
      `${computedSummary.exerciseRows.length} ejercicios`,
      W - PAD - 32,
      listHeaderY
    );
    ctx.textAlign = 'left';

    // Hairline under list title
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(PAD + 32, listHeaderY + 22);
    ctx.lineTo(W - PAD - 32, listHeaderY + 22);
    ctx.stroke();

    const availableRowsH = listContainerH - 86;
    const maxRows = Math.min(6, Math.max(1, Math.floor(availableRowsH / 76)));
    const displayedRows = computedSummary.exerciseRows.slice(0, maxRows);
    const remainingCount = Math.max(0, computedSummary.exerciseRows.length - displayedRows.length);

    if (displayedRows.length === 0) {
      ctx.font = `500 24px ${sansFont}`;
      ctx.fillStyle = palette.muted;
      ctx.fillText('Sesión registrada sin series efectivas detalladas.', PAD + 32, listHeaderY + 76);
    } else {
      const rowStep = remainingCount > 0 ? (availableRowsH - 40) / maxRows : availableRowsH / maxRows;
      displayedRows.forEach((row, idx) => {
        const ry = listHeaderY + 66 + idx * rowStep;

        if (idx > 0) {
          ctx.strokeStyle = palette.border;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(PAD + 32, ry - rowStep * 0.52);
          ctx.lineTo(W - PAD - 32, ry - rowStep * 0.52);
          ctx.stroke();
        }

        // Left: index + exercise name + sets count
        ctx.font = `600 25px ${sansFont}`;
        ctx.fillStyle = palette.text;
        const leftText = fitTextTruncated(ctx, row.name, CONTENT_W - 320);
        ctx.fillText(leftText, PAD + 32, ry);

        ctx.font = `500 20px ${sansFont}`;
        ctx.fillStyle = palette.muted;
        ctx.fillText(`${row.effectiveSets} series efectivas`, PAD + 32, ry + 27);

        // Right: Top Set
        const topSetText =
          row.topWeightKg > 0 ? `${row.topWeightKg} kg × ${row.topReps}` : `${row.topReps} reps`;
        ctx.font = `700 26px ${monoFont}`;
        ctx.fillStyle = palette.text;
        ctx.textAlign = 'right';
        ctx.fillText(topSetText, W - PAD - 32, ry);

        const rightSub =
          row.estimated1RM > 0
            ? `1RM est. ${row.estimated1RM} kg`
            : row.topRir !== null
              ? `RIR ${row.topRir}`
              : 'Top Set';
        ctx.font = `500 19px ${sansFont}`;
        ctx.fillStyle = palette.accent;
        ctx.fillText(rightSub, W - PAD - 32, ry + 27);
        ctx.textAlign = 'left';
      });

      if (remainingCount > 0) {
        ctx.font = `500 21px ${sansFont}`;
        ctx.fillStyle = palette.muted;
        ctx.fillText(
          `+ ${remainingCount} ejercicio${remainingCount === 1 ? '' : 's'} adicional${remainingCount === 1 ? '' : 'es'}`,
          PAD + 32,
          listContainerTop + listContainerH - 24
        );
      }
    }

    // Minimal Footer
    const footerY = H - 48;
    ctx.font = `500 22px ${sansFont}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText('VigorCore Performance', PAD, footerY);

    ctx.textAlign = 'right';
    const rightFooterParts: string[] = [];
    if (computedSummary.sessionRpe) {
      rightFooterParts.push(`RPE ${computedSummary.sessionRpe}`);
    }
    if (computedSummary.avgRir !== null) {
      rightFooterParts.push(`RIR ${computedSummary.avgRir}`);
    }
    ctx.fillText(rightFooterParts.join(' · ') || '100% Offline Snapshot', W - PAD, footerY);
    ctx.textAlign = 'left';
  }, [computedSummary, cardTheme]);

  useEffect(() => {
    if (!isOpen) return;
    void drawCard();
  }, [isOpen, drawCard]);

  if (!isOpen || !workout || !computedSummary) return null;

  const getCanvasPngBlob = async (): Promise<Blob | null> => {
    await drawCard();
    const canvas = canvasRef.current;
    if (!canvas) return null;
    return new Promise(resolve => {
      canvas.toBlob(blob => resolve(blob), 'image/png');
    });
  };

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const filename = `vigorcore-${computedSummary.dateIso}.png`;

  const handleDownloadPng = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const blob = await getCanvasPngBlob();
      if (!blob) {
        onShowToast?.('No se pudo renderizar la tarjeta PNG', 'warning');
        return;
      }
      triggerDownload(blob, filename);
      onShowToast?.(`Tarjeta descargada: ${filename}`, 'success');
    } finally {
      setIsExporting(false);
    }
  };

  const handleNativeShare = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const blob = await getCanvasPngBlob();
      if (!blob) {
        onShowToast?.('No se pudo generar la imagen para compartir', 'warning');
        return;
      }

      if (canNativeShareFiles) {
        const file = new File([blob], filename, { type: 'image/png' });
        try {
          await navigator.share({
            title: `${computedSummary.title} — VigorCore`,
            text: `${computedSummary.finalVolume.toLocaleString('es-ES')} kg · ${computedSummary.finalEffectiveSets} series · ${computedSummary.durationMinutes} min`,
            files: [file],
          });
          onShowToast?.('Resumen compartido', 'success');
          return;
        } catch (err: any) {
          if (err?.name === 'AbortError') return;
        }
      }

      triggerDownload(blob, filename);
      onShowToast?.(`Tarjeta descargada: ${filename}`, 'success');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-workout-modal-title"
      className="fixed inset-0 z-50 bg-inverse-surface/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[max(0.75rem,var(--sat))] pb-[var(--sab)] animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[92dvh] rounded-t-2xl sm:rounded-2xl bg-surface-container-lowest border border-outline-variant shadow-2xl overflow-hidden flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-outline-variant/70 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 id="share-workout-modal-title" className="text-base font-semibold text-on-surface">
              Compartir resumen
            </h2>
            <p className="text-xs text-on-surface-variant truncate">
              Tarjeta 1080×1350 (4:5) generada localmente en tu dispositivo
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar compartir resumen"
            className="min-w-11 min-h-11 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container-low cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-xl">close</span>
          </button>
        </div>

        {/* Instant Light / Dark Card Switcher + Canvas Preview */}
        <div className="p-4 sm:p-5 overflow-y-auto flex flex-col items-center gap-4">
          <div
            role="tablist"
            aria-label="Estilo de tarjeta"
            className="flex items-center gap-1 p-1 rounded-xl bg-surface-container-low border border-outline-variant/70"
          >
            <button
              type="button"
              role="tab"
              aria-selected={cardTheme === 'light'}
              onClick={() => setCardTheme('light')}
              className={`min-h-[36px] px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                cardTheme === 'light'
                  ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">light_mode</span>
              <span>Claro</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={cardTheme === 'dark'}
              onClick={() => setCardTheme('dark')}
              className={`min-h-[36px] px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                cardTheme === 'dark'
                  ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">dark_mode</span>
              <span>Oscuro</span>
            </button>
          </div>

          <div className="w-full max-w-[320px] sm:max-w-[340px] aspect-[4/5] rounded-2xl overflow-hidden border border-outline-variant shadow-md bg-surface-container-low">
            <canvas
              ref={canvasRef}
              width={1080}
              height={1350}
              className="w-full h-full block"
              aria-label={`Vista previa de tarjeta compartible: ${computedSummary.title}`}
            />
          </div>
        </div>

        {/* Actions */}
        <div className="px-4 sm:px-5 py-3.5 border-t border-outline-variant/70 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2">
          <button
            type="button"
            disabled={isExporting}
            onClick={handleDownloadPng}
            className="min-h-11 px-4 rounded-xl border border-outline-variant bg-surface-container-low hover:bg-surface-container text-on-surface text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-base">download</span>
            <span>Descargar PNG</span>
          </button>

          {canNativeShareFiles && (
            <button
              type="button"
              disabled={isExporting}
              onClick={handleNativeShare}
              className="min-h-11 px-5 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-base">ios_share</span>
              <span>Compartir</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
