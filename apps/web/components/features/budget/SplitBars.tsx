"use client";

import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";
import { Icon } from "@/components/ui/icons";

/** One stepper moves ৳ 500 (in paisa). */
export const SPLIT_STEP = 50_000;

export interface SplitPart {
  key: string;
  label: string;
  paisa: number;
}

export const splitSum = (parts: SplitPart[]) => parts.reduce((s, p) => s + p.paisa, 0);

/** Default shares for a total: remainder goes to the first part so the sum is exact. */
export function defaultSplit(total: number, shares: { key: string; label: string; pct: number }[]): SplitPart[] {
  const parts = shares.map((s) => ({ key: s.key, label: s.label, paisa: Math.floor((total * s.pct) / 100) }));
  if (parts[0]) parts[0].paisa += total - splitSum(parts);
  return parts;
}

/** Move one step into `index` from the next part that can spare it (or out of it into the next one). Sum is kept. */
export function stepSplit(parts: SplitPart[], index: number, dir: 1 | -1): SplitPart[] {
  const next = parts.map((p) => ({ ...p }));
  const n = next.length;
  if (dir === -1) {
    if (next[index]!.paisa < SPLIT_STEP) return parts;
    const to = (index + 1) % n;
    next[index]!.paisa -= SPLIT_STEP;
    next[to]!.paisa += SPLIT_STEP;
    return next;
  }
  for (let k = 1; k < n; k++) {
    const from = (index + k) % n;
    if (next[from]!.paisa >= SPLIT_STEP) {
      next[from]!.paisa -= SPLIT_STEP;
      next[index]!.paisa += SPLIT_STEP;
      return next;
    }
  }
  return parts;
}

export interface SplitBarsProps {
  total: number;
  parts: SplitPart[];
  onChange: (parts: SplitPart[]) => void;
}

/** Where the festival money goes: bars with 48 px −/+ steppers and a status in words (FR-BUD-04). */
export function SplitBars({ total, parts, onChange }: SplitBarsProps) {
  const t = useT();
  const { money } = useFormat();
  const rest = total - splitSum(parts);
  const ok = rest === 0 && total > 0;
  return (
    <div className="fest-split">
      <ul className="fest-split__list">
        {parts.map((p, i) => (
          <li key={p.key} className="fest-split__row">
            <span className="fest-split__label">{p.label}</span>
            <button
              type="button"
              className="fest-split__step"
              aria-label={t("fest.dec", { label: p.label })}
              onClick={() => onChange(stepSplit(parts, i, -1))}
            >
              −
            </button>
            <span className="fest-split__bar" aria-hidden="true">
              <span style={{ width: `${total > 0 ? Math.min(100, (p.paisa / total) * 100) : 0}%` }} />
            </span>
            <span className="fest-split__amount">{money(p.paisa)}</span>
            <button
              type="button"
              className="fest-split__step"
              aria-label={t("fest.inc", { label: p.label })}
              onClick={() => onChange(stepSplit(parts, i, 1))}
            >
              +
            </button>
          </li>
        ))}
      </ul>
      <p role="status" className={ok ? "fest-split__status" : "fest-split__status fest-split__status--bad"}>
        <Icon name={ok ? "check" : "alert"} />
        {t(ok ? "fest.matched" : "fest.mismatch", { rest: money(Math.abs(rest)) })}
      </p>
    </div>
  );
}
