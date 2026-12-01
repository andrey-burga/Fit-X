/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Locale-Safe Numeric Input & Payload Sanitization Helpers
 * Handles iOS / Android Spanish decimal comma keyboards (`"12,5" -> 12.5`)
 * and prevents `NaN` / empty values from corrupting JSON payloads.
 */

export interface SanitizeNumberOptions {
  min?: number;
  max?: number;
  roundTo?: number;
  integer?: boolean;
}

/**
 * Parses a numeric value from number or locale string (replacing `,` with `.`).
 * Returns `null` for empty, nullish, `NaN`, or non-finite values.
 */
export function parseLocaleNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/\s+/g, '').replace(/,/g, '.');
    if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === '-.') {
      return null;
    }
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Sanitizes any numeric input to a guaranteed finite number within optional bounds.
 */
export function sanitizeNumber(
  value: unknown,
  fallback = 0,
  options: SanitizeNumberOptions = {}
): number {
  const parsed = parseLocaleNumber(value);
  let num = parsed !== null ? parsed : fallback;
  if (!Number.isFinite(num)) {
    num = 0;
  }
  if (typeof options.min === 'number' && num < options.min) {
    num = options.min;
  }
  if (typeof options.max === 'number' && num > options.max) {
    num = options.max;
  }
  if (options.integer) {
    num = Math.round(num);
  } else if (typeof options.roundTo === 'number' && options.roundTo >= 0) {
    const factor = Math.pow(10, options.roundTo);
    num = Math.round(num * factor) / factor;
  }
  return num;
}

/**
 * Sanitizes nullable numeric inputs (returns `null` when empty/unparseable).
 */
export function sanitizeNullableNumber(
  value: unknown,
  options: SanitizeNumberOptions = {}
): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const parsed = parseLocaleNumber(value);
  if (parsed === null) return null;
  return sanitizeNumber(parsed, 0, options);
}

/**
 * Guarantees workout duration is always a positive integer (>= 1, <= 86400).
 */
export function sanitizeDurationSeconds(value: unknown, min = 1, max = 86400): number {
  const safeMin = Math.max(1, Math.floor(min));
  const safeMax = Math.max(safeMin, Math.floor(max));
  return sanitizeNumber(value, safeMin, { min: safeMin, max: safeMax, integer: true });
}

/**
 * Filters an interactive text input draft to valid decimal characters while
 * preserving a trailing comma or dot so mobile users can type `12,5` fluidly.
 */
export function normalizeDecimalDraft(raw: string, allowDecimal = true): string {
  const stripped = allowDecimal
    ? raw.replace(/[^0-9.,]/g, '')
    : raw.replace(/[^0-9]/g, '');

  if (!allowDecimal) return stripped;

  let seenSeparator = false;
  let result = '';
  for (const ch of stripped) {
    if (ch === ',' || ch === '.') {
      if (!seenSeparator) {
        seenSeparator = true;
        result += ch;
      }
    } else {
      result += ch;
    }
  }
  return result;
}
