"use client";

import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";
import type { Invoice } from "@/lib/api/hooks/useBilling";

const STATUS = {
  paid: "plans.invoiceStatus.paid",
  open: "plans.invoiceStatus.open",
  failed: "plans.invoiceStatus.failed",
} as const;

export function InvoiceList({ invoices }: { invoices: Invoice[] }) {
  const t = useT();
  const { money, date } = useFormat();
  if (invoices.length === 0) return null;
  return (
    <section className="plan-invoices" aria-label={t("plans.invoices")}>
      <h2 className="plan-inv-title">{t("plans.invoices")}</h2>
      <ul className="plan-list">
        {invoices.map((i) => (
          <li key={i.id} className="plan-inv-row">
            <span>
              {i.number} · {date(i.periodEnd)} · {money(i.amountPaisa)} · {t(STATUS[i.status])}
            </span>
            {i.pdfUrl && (
              <a href={i.pdfUrl} download>
                {t("plans.invoicePdf")}
              </a>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
