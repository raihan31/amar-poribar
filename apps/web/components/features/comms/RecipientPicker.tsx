"use client";

import { useT } from "@/lib/i18n/useT";
import { Avatar } from "@/components/ui/Avatar";
import { cx } from "@/components/ui/cx";

export interface BuzzRecipient {
  id: string;
  name: string;
  /** Recipient's quiet hours are on now (`GET …/members` `quiet: true`, FR-NUDGE-06). */
  quiet?: boolean;
}

export interface RecipientPickerProps {
  members: BuzzRecipient[];
  selected: string[];
  onToggle: (id: string) => void;
}

/** "কাকে?": avatar row, several may be chosen; a chosen one gets a green ring and "✓ name". */
export function RecipientPicker({ members, selected, onToggle }: RecipientPickerProps) {
  const t = useT();
  return (
    <section className="buzz-section">
      <h2 id="buzz-who" className="buzz-label">
        {t("buzz.who")}
      </h2>
      <div role="group" aria-labelledby="buzz-who" className="buzz-people">
        {members.map((m) => {
          const on = selected.includes(m.id);
          return (
            <button
              key={m.id}
              type="button"
              aria-pressed={on}
              aria-label={m.name}
              className={cx("buzz-person", on && "buzz-person--on")}
              onClick={() => onToggle(m.id)}
            >
              <span className="buzz-person-ring" aria-hidden="true">
                <Avatar name={m.name} size={64} />
              </span>
              <span className="buzz-person-name" aria-hidden="true">
                {on ? t("buzz.selected", { name: m.name }) : m.name}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
