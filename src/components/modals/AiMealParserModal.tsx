/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Modal de Registro Nutricional con IA (Gemini 2.5 Flash)
 *
 * Permite describir o dictar una comida en lenguaje natural (optimizado para
 * porciones cotidianas de Latinoamérica/Colombia), revisar/editar la tabla
 * estructurada de alimentos y macros devuelta por el backend, elegir el momento
 * del día y guardar cada ítem en Neon DB vía `addMealLog`.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { athleteRepo, type AiParsedMealItem } from '../../services/catalystClient';
import { MealMoment } from '../../types';

interface AiMealParserModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedDate: string;
  defaultMoment: MealMoment;
}

const MEAL_MOMENTS: Array<{ id: MealMoment; label: string; defaultTime: string }> = [
  { id: 'desayuno', label: 'Desayuno', defaultTime: '08:00' },
  { id: 'almuerzo', label: 'Almuerzo', defaultTime: '13:00' },
  { id: 'merienda', label: 'Merienda', defaultTime: '17:00' },
  { id: 'cena', label: 'Cena', defaultTime: '20:30' },
  { id: 'snack', label: 'Snacks', defaultTime: '11:00' },
];

const QUICK_EXAMPLES = [
  '2 huevos pericos, 1 arepa mediana con queso y 1 taza de café con leche',
  '180g de pechuga a la plancha, 1 pocillo de arroz blanco, lentejas y aguacate',
  '60g de avena en hojuelas, 1 banano, 1 scoop de proteína whey y 15g de maní',
];

interface EditableFoodRow extends AiParsedMealItem {
  rowId: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionInstance) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function getCurrentTimeHHmm(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

export const AiMealParserModal: React.FC<AiMealParserModalProps> = ({
  isOpen,
  onClose,
  selectedDate,
  defaultMoment,
}) => {
  const { addMealLog, isDemoMode, showToast } = useApp();
  const { isOffline } = useNetworkStatus();

  const [moment, setMoment] = useState<MealMoment>(defaultMoment);
  const [description, setDescription] = useState('');
  const [summary, setSummary] = useState('');
  const [rows, setRows] = useState<EditableFoodRow[]>([]);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const speechSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);

  useEffect(() => {
    if (isOpen) {
      setMoment(defaultMoment);
      setErrorMessage(null);
    } else if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore cleanup error
      }
      setIsListening(false);
    }
  }, [isOpen, defaultMoment]);

  const totals = useMemo(() => {
    return rows.reduce(
      (acc, item) => ({
        grams: acc.grams + (Number(item.grams) || 0),
        calories: acc.calories + (Number(item.calories) || 0),
        proteinG: Math.round((acc.proteinG + (Number(item.proteinG) || 0)) * 10) / 10,
        carbsG: Math.round((acc.carbsG + (Number(item.carbsG) || 0)) * 10) / 10,
        fatsG: Math.round((acc.fatsG + (Number(item.fatsG) || 0)) * 10) / 10,
      }),
      { grams: 0, calories: 0, proteinG: 0, carbsG: 0, fatsG: 0 }
    );
  }, [rows]);

  if (!isOpen) return null;

  const handleToggleVoice = () => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
      return;
    }

    try {
      const rec = new Ctor();
      rec.lang = 'es-CO';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = event => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setDescription(prev => (prev.trim() ? `${prev.trim()}, ${transcript}` : transcript));
        }
      };
      rec.onerror = () => {
        setIsListening(false);
      };
      rec.onend = () => {
        setIsListening(false);
      };
      recognitionRef.current = rec;
      setIsListening(true);
      rec.start();
    } catch {
      setIsListening(false);
    }
  };

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (isOffline) {
      setErrorMessage('Requiere conexión a internet para analizar comidas con IA.');
      return;
    }

    if (isDemoMode) {
      setErrorMessage('Inicia sesión con tu cuenta para utilizar el asistente nutricional IA del servidor.');
      return;
    }

    const clean = description.trim();
    if (clean.length < 3) {
      setErrorMessage('Describe qué comiste con al menos 3 caracteres.');
      return;
    }

    setIsAnalyzing(true);
    try {
      const result = await athleteRepo.parseMealWithAi(clean, moment);
      setSummary(result.summary);
      setRows(
        result.items.map((item, idx) => ({
          ...item,
          rowId: `ai_row_${Date.now()}_${idx}`,
        }))
      );
    } catch (err: any) {
      setErrorMessage(
        err?.message || 'No se pudo analizar tu comida en este momento. Intenta de nuevo.'
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const updateRowField = (
    rowId: string,
    field: keyof Omit<EditableFoodRow, 'rowId' | 'confidenceNote'>,
    value: string
  ) => {
    setRows(prev =>
      prev.map(row => {
        if (row.rowId !== rowId) return row;
        if (field === 'name') {
          return { ...row, name: value };
        }
        const numeric = Number(value);
        return {
          ...row,
          [field]: Number.isFinite(numeric) && numeric >= 0 ? numeric : 0,
        };
      })
    );
  };

  const removeRow = (rowId: string) => {
    setRows(prev => prev.filter(r => r.rowId !== rowId));
  };

  const handleConfirmAndSave = async () => {
    const validRows = rows.filter(r => r.name.trim().length > 0);
    if (validRows.length === 0) {
      setErrorMessage('Agrega o analiza al menos un alimento válido antes de guardar.');
      return;
    }

    setIsSaving(true);
    setErrorMessage(null);

    const timePart =
      getCurrentTimeHHmm() || MEAL_MOMENTS.find(m => m.id === moment)?.defaultTime || '12:00';
    let savedCount = 0;

    try {
      for (const item of validRows) {
        const gramsRounded = Math.max(1, Math.round(item.grams || 0));
        const saved = await addMealLog({
          moment,
          dateTime: `${selectedDate}T${timePart}`,
          title: item.name.trim(),
          description: item.confidenceNote?.trim() || `${gramsRounded} g`,
          portion: `${gramsRounded} g`,
          grams: gramsRounded,
          calories: Math.max(0, Math.round(item.calories || 0)),
          protein: Math.max(0, Math.round((item.proteinG || 0) * 10) / 10),
          carbs: Math.max(0, Math.round((item.carbsG || 0) * 10) / 10),
          fats: Math.max(0, Math.round((item.fatsG || 0) * 10) / 10),
          source: 'Manual',
          verified: true,
        });
        if (saved) savedCount++;
      }

      if (savedCount > 0) {
        showToast(`${savedCount} ${savedCount === 1 ? 'alimento guardado' : 'alimentos guardados'} en tu día.`);
        setDescription('');
        setSummary('');
        setRows([]);
        onClose();
      } else {
        setErrorMessage('No se pudieron guardar los alimentos en el servidor.');
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-3 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-meal-modal-title"
    >
      <div className="w-full max-w-3xl bg-surface-container-lowest border border-surface-container rounded-2xl shadow-xl flex flex-col max-h-[calc(100dvh-1.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] sm:max-h-[92vh] overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-surface-container flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="ai-meal-modal-title"
              className="font-headline-sm text-lg font-bold text-on-surface truncate"
            >
              Registrar comida con IA
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Describe lo que comiste en lenguaje natural · Fecha {selectedDate}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar asistente nutricional"
            className="min-h-[40px] min-w-[40px] rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface-variant hover:text-on-surface flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-xl">close</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 overflow-y-auto flex flex-col gap-5">
          {/* Moment Selector */}
          <div className="flex flex-col gap-2">
            <span className="text-xs font-semibold text-on-surface-variant">
              Momento del día
            </span>
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-surface-container-low rounded-xl border border-surface-container self-start">
              {MEAL_MOMENTS.map(m => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMoment(m.id)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    moment === m.id
                      ? 'bg-primary text-on-primary font-semibold'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* Input Form */}
          <form onSubmit={handleAnalyze} className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="ai-meal-description"
                className="text-xs font-semibold text-on-surface-variant"
              >
                ¿Qué comiste?
              </label>
              {speechSupported && (
                <button
                  type="button"
                  onClick={handleToggleVoice}
                  className={`min-h-[34px] px-3 py-1 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    isListening
                      ? 'bg-red-600 text-white border-red-600'
                      : 'bg-surface-container-low border-surface-container text-on-surface hover:bg-surface-container'
                  }`}
                >
                  <span className="material-symbols-outlined text-base">
                    {isListening ? 'mic_off' : 'mic'}
                  </span>
                  <span>{isListening ? 'Detener dictado' : 'Dictar por voz'}</span>
                </button>
              )}
            </div>

            <textarea
              id="ai-meal-description"
              rows={3}
              maxLength={1000}
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Ej. Almorcé 180g de pechuga a la plancha, una taza de arroz blanco, 3 cucharadas de frijoles, 1 tajada madura y medio aguacate."
              className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-low border border-surface-container text-sm text-on-surface placeholder:text-on-surface-variant/70 focus:outline-none focus:ring-2 focus:ring-primary/25 resize-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {QUICK_EXAMPLES.map((example, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setDescription(example)}
                    className="px-2.5 py-1 rounded-lg bg-surface-container-low hover:bg-surface-container border border-surface-container text-[11px] text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer text-left"
                  >
                    Ejemplo {idx + 1}
                  </button>
                ))}
              </div>

              <button
                type="submit"
                disabled={isOffline || isAnalyzing || description.trim().length < 3}
                title={isOffline ? 'Requiere conexión a internet' : undefined}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold inline-flex flex-col items-center justify-center leading-tight transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
              >
                <span className="inline-flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-base">
                    {isAnalyzing ? 'hourglass_top' : 'auto_awesome'}
                  </span>
                  <span>{isAnalyzing ? 'Analizando porciones...' : 'Analizar con IA'}</span>
                </span>
                {isOffline && (
                  <span className="text-[10px] font-medium opacity-90">
                    Requiere conexión
                  </span>
                )}
              </button>
            </div>
          </form>

          {/* Controlled Error Banner */}
          {errorMessage && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-700 dark:text-red-300 flex items-start gap-2.5"
            >
              <span className="material-symbols-outlined text-base shrink-0 mt-0.5">error</span>
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Parsed Structured Table */}
          {rows.length > 0 && (
            <div className="flex flex-col gap-3 pt-2 border-t border-surface-container">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <h3 className="text-sm font-bold text-on-surface">
                  Vista previa editable ({rows.length} {rows.length === 1 ? 'alimento' : 'alimentos'})
                </h3>
                {summary && (
                  <span className="text-xs text-on-surface-variant">{summary}</span>
                )}
              </div>

              <div className="overflow-x-auto rounded-xl border border-surface-container bg-surface-container-low/40">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-surface-container-low text-on-surface-variant font-semibold border-b border-surface-container">
                      <th className="py-2.5 px-3 min-w-[180px]">Alimento</th>
                      <th className="py-2.5 px-2 text-right w-20">Gramos</th>
                      <th className="py-2.5 px-2 text-right w-20">Kcal</th>
                      <th className="py-2.5 px-2 text-right w-20">Prot (g)</th>
                      <th className="py-2.5 px-2 text-right w-20">Carbs (g)</th>
                      <th className="py-2.5 px-2 text-right w-20">Grasa (g)</th>
                      <th className="py-2.5 px-2 w-10" aria-label="Quitar" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container tabular-nums">
                    {rows.map(row => (
                      <tr key={row.rowId} className="hover:bg-surface-container-low/60">
                        <td className="py-2 px-3 align-top">
                          <input
                            type="text"
                            value={row.name}
                            onChange={e => updateRowField(row.rowId, 'name', e.target.value)}
                            aria-label="Nombre del alimento"
                            className="w-full px-2 py-1 rounded-md bg-surface-container-lowest border border-surface-container text-xs font-medium text-on-surface"
                          />
                          {row.confidenceNote && (
                            <p className="text-[11px] text-on-surface-variant mt-1 leading-snug">
                              {row.confidenceNote}
                            </p>
                          )}
                        </td>
                        <td className="py-2 px-2 align-top">
                          <input
                            type="number"
                            min={1}
                            max={5000}
                            value={row.grams}
                            onChange={e => updateRowField(row.rowId, 'grams', e.target.value)}
                            aria-label="Gramos"
                            className="w-full px-2 py-1 rounded-md bg-surface-container-lowest border border-surface-container text-right font-mono text-on-surface"
                          />
                        </td>
                        <td className="py-2 px-2 align-top">
                          <input
                            type="number"
                            min={0}
                            max={8000}
                            value={row.calories}
                            onChange={e => updateRowField(row.rowId, 'calories', e.target.value)}
                            aria-label="Calorías"
                            className="w-full px-2 py-1 rounded-md bg-surface-container-lowest border border-surface-container text-right font-mono font-semibold text-on-surface"
                          />
                        </td>
                        <td className="py-2 px-2 align-top">
                          <input
                            type="number"
                            min={0}
                            max={500}
                            step="0.1"
                            value={row.proteinG}
                            onChange={e => updateRowField(row.rowId, 'proteinG', e.target.value)}
                            aria-label="Proteína"
                            className="w-full px-2 py-1 rounded-md bg-surface-container-lowest border border-surface-container text-right font-mono text-primary font-semibold"
                          />
                        </td>
                        <td className="py-2 px-2 align-top">
                          <input
                            type="number"
                            min={0}
                            max={1000}
                            step="0.1"
                            value={row.carbsG}
                            onChange={e => updateRowField(row.rowId, 'carbsG', e.target.value)}
                            aria-label="Carbohidratos"
                            className="w-full px-2 py-1 rounded-md bg-surface-container-lowest border border-surface-container text-right font-mono text-on-surface"
                          />
                        </td>
                        <td className="py-2 px-2 align-top">
                          <input
                            type="number"
                            min={0}
                            max={500}
                            step="0.1"
                            value={row.fatsG}
                            onChange={e => updateRowField(row.rowId, 'fatsG', e.target.value)}
                            aria-label="Grasas"
                            className="w-full px-2 py-1 rounded-md bg-surface-container-lowest border border-surface-container text-right font-mono text-on-surface"
                          />
                        </td>
                        <td className="py-2 px-2 align-top text-center">
                          <button
                            type="button"
                            onClick={() => removeRow(row.rowId)}
                            title="Quitar fila"
                            aria-label={`Quitar ${row.name}`}
                            className="p-1.5 rounded-md text-on-surface-variant hover:text-red-600 hover:bg-red-500/10 transition-colors cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-base">delete</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-surface-container-low font-semibold border-t border-surface-container tabular-nums">
                      <td className="py-2.5 px-3 text-on-surface">Total estimado</td>
                      <td className="py-2.5 px-2 text-right font-mono">{Math.round(totals.grams)}g</td>
                      <td className="py-2.5 px-2 text-right font-mono text-on-surface">
                        {Math.round(totals.calories)} kcal
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono text-primary">
                        {totals.proteinG}g
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">{totals.carbsG}g</td>
                      <td className="py-2.5 px-2 text-right font-mono">{totals.fatsG}g</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-5 pt-3.5 pb-[max(1rem,env(safe-area-inset-bottom))] sm:py-3.5 border-t border-surface-container bg-surface-container-low/50 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-on-surface-variant">
            Puedes editar cualquier gramo o macro antes de guardar.
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-surface-container-lowest border border-surface-container text-xs font-medium text-on-surface hover:bg-surface-container transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={isSaving || rows.length === 0}
              onClick={handleConfirmAndSave}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-base">check_circle</span>
              <span>
                {isSaving ? 'Guardando en tu día...' : 'Confirmar y guardar en mi día'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
