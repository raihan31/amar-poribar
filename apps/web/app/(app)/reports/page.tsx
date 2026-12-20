"use client";

import "@/styles/reports.css";
import { BackHeader } from "@/components/shell/BackHeader";
import { useFamily } from "@/components/shell/useFamily";
import { SegmentedReport } from "@/components/features/reports/SegmentedReport";
import { TrendPanel } from "@/components/features/reports/TrendPanel";
import { Banner } from "@/components/ui/Banner";
import { Spinner } from "@/components/ui/Spinner";
import { useReportSummary } from "@/lib/api/hooks/useReports";
import { currentMonth } from "@/lib/format/month";
import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";

/** E5: income, spending, who/what/where, 6/12 month trend and CSV (FR-REP-02, -03, -06). */
export default function ReportsPage() {
  const t = useT();
  const { money } = useFormat();
  const { family } = useFamily();
  const month = currentMonth();
  const q = useReportSummary(family.id, month);
  const s = q.data;
  const diff = s ? s.expensePaisa - s.previous.expensePaisa : 0;

  return (
    <main className="rep-page">
      <BackHeader title={t("rep.title")} />
      {q.isPending && <Spinner label={t("common.loading")} />}
      {q.isError && <Banner tone="danger">{t("rep.failed")}</Banner>}
      {s && (
        <>
          <div className="rep-tiles">
            <div className="rep-tile">
              <div>{t("rep.income")}</div>
              <strong className="rep-tile--income">{money(s.incomePaisa)}</strong>
            </div>
            <div className="rep-tile">
              <div>{t("rep.expense")}</div>
              <strong className="rep-tile--expense">{money(s.expensePaisa)}</strong>
            </div>
            <div className="rep-tile">
              <div>{t("rep.left")}</div>
              <strong>{money(s.incomePaisa - s.expensePaisa)}</strong>
            </div>
          </div>
          <p className={diff > 0 ? "rep-delta rep-delta--up" : "rep-delta"}>
            {diff !== 0 && <span aria-hidden="true">{diff > 0 ? "▲" : "▼"}</span>}
            {diff > 0
              ? t("rep.more", { amount: money(diff) })
              : diff < 0
                ? t("rep.less", { amount: money(-diff) })
                : t("rep.same")}
          </p>
          <SegmentedReport summary={s} />
        </>
      )}
      <TrendPanel familyId={family.id} />
      <div className="rep-grow" />
      <a className="rep-csv" href={`/api/proxy/v1/families/${family.id}/reports/export.csv?month=${month}`} download>
        <span aria-hidden="true">⬇</span>
        {t("rep.csv")}
      </a>
    </main>
  );
}
