import { DEFAULT_CATEGORIES } from "@amar-poribar/shared";

export const FESTIVAL_PRESETS = ["eid_adha", "eid_fitr", "puja", "custom"] as const;
export type FestivalPreset = (typeof FESTIVAL_PRESETS)[number];

export interface PresetWeight {
  key: string;
  weightPercent: number;
}

/** Suggested category weights per festival (FR-BUD-04); each preset sums to 100. */
export const PRESET_WEIGHTS: Record<FestivalPreset, readonly PresetWeight[]> = {
  eid_adha: [
    { key: "festival", weightPercent: 40 },
    { key: "bazaar", weightPercent: 25 },
    { key: "clothing", weightPercent: 20 },
    { key: "charity", weightPercent: 15 },
  ],
  eid_fitr: [
    { key: "clothing", weightPercent: 35 },
    { key: "bazaar", weightPercent: 30 },
    { key: "festival", weightPercent: 20 },
    { key: "charity", weightPercent: 15 },
  ],
  puja: [
    { key: "festival", weightPercent: 35 },
    { key: "bazaar", weightPercent: 25 },
    { key: "clothing", weightPercent: 25 },
    { key: "gifts", weightPercent: 15 },
  ],
  custom: [
    { key: "bazaar", weightPercent: 50 },
    { key: "festival", weightPercent: 50 },
  ],
};

/** Preset keys that are not default categories (guards typos; checked by tests). */
export function unknownPresetKeys(): string[] {
  const known = new Set(DEFAULT_CATEGORIES.map((c) => c.key));
  return Object.values(PRESET_WEIGHTS).flatMap((ws) => ws.filter((w) => !known.has(w.key)).map((w) => w.key));
}

/**
 * Splits `limitPaisa` by `weights` with the largest-remainder method so the parts add up exactly.
 * Weights are relative: when some categories are missing the caller passes only the present ones
 * and the shares are redistributed proportionally. Ties go to the earlier line.
 */
export function splitByLargestRemainder(limitPaisa: number, weights: readonly number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0);
  if (weights.length === 0 || total <= 0) return weights.map(() => 0);
  const base = weights.map((w) => Math.floor((limitPaisa * w) / total));
  const rest = weights.map((w, i) => ({ i, rem: (limitPaisa * w) % total }));
  let left = limitPaisa - base.reduce((a, b) => a + b, 0);
  rest.sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (const r of rest) {
    if (left <= 0) break;
    base[r.i]! += 1;
    left -= 1;
  }
  return base;
}
