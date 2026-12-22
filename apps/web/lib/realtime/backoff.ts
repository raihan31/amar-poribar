export const BACKOFF_MIN_MS = 1_000;
export const BACKOFF_MAX_MS = 30_000;
export const BACKOFF_JITTER = 0.2;

/**
 * Reconnect delay for the n-th consecutive failure (0-based): 1 s, 2 s, 4 s … capped at 30 s,
 * each scaled by a random factor in [0.8, 1.2] so a whole family does not reconnect in step (SRS §8.5).
 */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** Math.max(0, attempt));
  const factor = 1 + (random() * 2 - 1) * BACKOFF_JITTER;
  return Math.round(base * factor);
}
