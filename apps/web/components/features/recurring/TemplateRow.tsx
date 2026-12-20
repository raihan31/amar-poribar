"use client";

import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";
import { Chip } from "@/components/ui/Chip";
import type { RecurringTemplate } from "./types";

/** One row of "সব নিয়মিত খরচ". */
export function TemplateRow({ template }: { template: RecurringTemplate }) {
  const t = useT();
  const { money, num } = useFormat();
  return (
    <li className="rec-row">
      <span className="rec-row__text">
        {t("rec.rowMeta", {
          name: template.name,
          day: num(template.dayOfMonth),
          amount: money(template.amountPaisa),
        })}
      </span>
      {template.remindDaysBefore > 0 && (
        <Chip selected disabled>
          {t("rec.remind", { n: num(template.remindDaysBefore) })}
        </Chip>
      )}
    </li>
  );
}
