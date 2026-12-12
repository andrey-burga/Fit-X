export type HapticPreset = 'light' | 'medium' | 'success' | 'warning';
export type HapticPattern = HapticPreset | number | number[];

const HAPTIC_PRESETS: Record<HapticPreset, number | number[]> = {
  light: 12,
  medium: 24,
  success: [18, 45, 28],
  warning: [30, 50, 30],
};

function resolvePattern(pattern: HapticPattern): number | number[] | null {
  if (typeof pattern === 'string') {
    return HAPTIC_PRESETS[pattern] ?? HAPTIC_PRESETS.light;
  }
  if (typeof pattern === 'number') {
    return Number.isFinite(pattern) && pattern > 0 ? Math.round(pattern) : null;
  }
  if (Array.isArray(pattern)) {
    const cleaned = pattern
      .filter(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)
      .map(v => Math.round(v));
    return cleaned.length > 0 ? cleaned : null;
  }
  return null;
}

/**
 * Triggers subtle native vibration feedback when supported by the browser/device.
 * Silently no-ops on unsupported platforms (e.g. iOS Safari or desktop browsers).
 */
export function triggerHaptic(pattern: HapticPattern = 'light'): boolean {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
      return false;
    }
    const resolved = resolvePattern(pattern);
    if (resolved === null) {
      return false;
    }
    return navigator.vibrate(resolved);
  } catch {
    return false;
  }
}
