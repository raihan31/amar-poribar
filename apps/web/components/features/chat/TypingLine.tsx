"use client";

import { useT } from "@/lib/i18n/useT";

/** "আম্মু লিখছেন…" while someone is typing; nothing when presence is hidden (DEC-15). */
export function TypingLine({ names, hidden = false }: { names: string[]; hidden?: boolean }) {
  const t = useT();
  const show = !hidden && names.length > 0;
  return (
    <p className="chat-typing" aria-live="polite">
      {show ? t("chat.typing", { name: names.join(", ") }) : ""}
    </p>
  );
}
