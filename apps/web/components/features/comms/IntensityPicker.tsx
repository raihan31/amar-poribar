"use client";

import { useT } from "@/lib/i18n/useT";
import { INTENSITIES, type Intensity } from "@/lib/comms/vibration";
import { cx } from "@/components/ui/cx";

const KEY = { soft: "buzz.int.soft", medium: "buzz.int.medium", strong: "buzz.int.strong" } as const;

export interface IntensityPickerProps {
  value: Intensity;
  onChange: (v: Intensity) => void;
}

/** "কত জোরে?": three 56 px choices; the dots are decoration, so the accessible name is the word. */
export function IntensityPicker({ value, onChange }: IntensityPickerProps) {
  const t = useT();
  return (
    <section className="buzz-section">
      <h2 id="buzz-how" className="buzz-label">
        {t("buzz.how")}
      </h2>
      <div role="group" aria-labelledby="buzz-how" className="buzz-intensity">
        {INTENSITIES.map((i) => {
          const text = t(KEY[i]);
          const on = i === value;
          return (
            <button
              key={i}
              type="button"
              aria-pressed={on}
              aria-label={text.replace(/\s*·+\s*$/, "")}
              className={cx("buzz-choice", "buzz-level", on && "buzz-choice--on")}
              onClick={() => onChange(i)}
            >
              {text}
            </button>
          );
        })}
      </div>
    </section>
  );
}
