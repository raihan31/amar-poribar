"use client";

import { ProgressBar } from "@/components/ui/ProgressBar";
import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";

/** What was sent this month and how much of it was spent (BR-13). */
export function RemitCard({ sentPaisa, spentPaisa }: { sentPaisa: number; spentPaisa: number }) {
  const t = useT();
  const { money, num } = useFormat();
  const pct = sentPaisa > 0 ? Math.round((spentPaisa / sentPaisa) * 100) : 0;
  return (
    <section className="rem-card">
      <div className="rem-card__label">{t("rem.sent")}</div>
      <div className="rem-card__amount">{money(sentPaisa)}</div>
      <ProgressBar label={t("rem.pct")} percent={pct} tone="warn" />
      <p className="rem-card__spent">{t("rem.spent", { amount: money(spentPaisa), pct: num(pct) })}</p>
    </section>
  );
}
