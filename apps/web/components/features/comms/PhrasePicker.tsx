"use client";

import type { ReactNode } from "react";
import { useT } from "@/lib/i18n/useT";
import type { NudgePhrase } from "@/lib/comms/nudges";
import { cx } from "@/components/ui/cx";

/** Icons from Buzz.dc.html, by catalogue id; a phrase added later on the server gets the bell. */
const PHRASE_ICONS: Record<string, ReactNode> = {
  come_eat: <path d="M3 11h18M5 11a7 7 0 0 1 14 0M8 16h8M10 20h4" />,
  call_me: <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" />,
  come_home: <path d="M3 12l9-8 9 8M5 10v10h14V10" />,
  log_expense: (
    <>
      <rect x="3" y="6" width="18" height="14" rx="3" />
      <path d="M3 10h18" />
    </>
  ),
  take_medicine: <path d="M9 3h6l1 3h3v14H5V6h3zM9 13l2 2 4-4" />,
  just_calling: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  budget_over: <path d="M4 20V10m6 10V4m6 16v-7m4 7H2" />,
};
const FALLBACK_ICON = <path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4l2-2ZM10 21h4" />;

export function PhraseIcon({ id, size = 26 }: { id: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PHRASE_ICONS[id] ?? FALLBACK_ICON}
    </svg>
  );
}

export interface PhrasePickerProps {
  phrases: NudgePhrase[];
  selected: string | null;
  onSelect: (id: string) => void;
}

/** "কী বলবেন?": 2-column grid of 72 px phrase buttons from the server catalogue (FR-NUDGE-01). */
export function PhrasePicker({ phrases, selected, onSelect }: PhrasePickerProps) {
  const t = useT();
  return (
    <section className="buzz-section">
      <h2 id="buzz-what" className="buzz-label">
        {t("buzz.what")}
      </h2>
      <div role="group" aria-labelledby="buzz-what" className="buzz-phrases">
        {phrases.map((p) => {
          const on = p.id === selected;
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={on}
              className={cx("buzz-choice", "buzz-phrase", on && "buzz-choice--on")}
              onClick={() => onSelect(p.id)}
            >
              <PhraseIcon id={p.id} />
              {p.text}
            </button>
          );
        })}
      </div>
    </section>
  );
}
