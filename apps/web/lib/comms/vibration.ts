/** Buzz vibration and quiet hours (FR-NUDGE-02, -06, -08). */

export type Intensity = "soft" | "medium" | "strong";

export const INTENSITIES: readonly Intensity[] = ["soft", "medium", "strong"];

/**
 * SRS FR-NUDGE-02 gives Android patterns with a leading `0` delay (`[0,300,150,300]`); the Web
 * Vibration API starts with a vibration, so the delay is dropped.
 */
export const VIBRATION_PATTERNS: Record<Intensity, number[]> = {
  soft: [200],
  medium: [300, 150, 300],
  strong: [500, 200, 500, 200, 500],
};

function canVibrate(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
}

/** Vibrates with the pattern for `intensity`; returns false (and does nothing) on desktop and iOS. */
export function vibrate(intensity: Intensity): boolean {
  if (!canVibrate()) return false;
  try {
    return navigator.vibrate(VIBRATION_PATTERNS[intensity]);
  } catch {
    return false;
  }
}

export function stopVibration(): void {
  if (!canVibrate()) return;
  try {
    navigator.vibrate(0);
  } catch {
    // Some browsers throw when the page has no user activation; nothing to stop then.
  }
}

function minutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** True when local time is inside `[quietStart, quietEnd)`; the window may wrap midnight (22:00–06:00). */
export function isQuietNow(prefs: { quietStart?: string | null; quietEnd?: string | null }, now = new Date()): boolean {
  const start = prefs.quietStart ? minutes(prefs.quietStart) : null;
  const end = prefs.quietEnd ? minutes(prefs.quietEnd) : null;
  if (start === null || end === null || start === end) return false;
  const t = now.getHours() * 60 + now.getMinutes();
  return start < end ? t >= start && t < end : t >= start || t < end;
}
