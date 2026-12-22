"use client";

import { useState } from "react";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Banner } from "@/components/ui/Banner";
import { useTrend } from "@/lib/api/hooks/useReports";
import { useT } from "@/lib/i18n/useT";
import { ColumnChart } from "./ColumnChart";

type Range = "6" | "12";

/** "মাসে মাসে খরচ" with a 6/12 month switch (FR-REP-03). */
export function TrendPanel({ familyId }: { familyId: string }) {
  const t = useT();
  const [range, setRange] = useState<Range>("6");
  const q = useTrend(familyId, range === "6" ? 6 : 12);
  return (
    <section className="rep-trend">
      <div className="rep-trend__head">
        <h2>{t("rep.trend")}</h2>
        <SegmentedControl<Range>
          label={t("rep.range")}
          value={range}
          onChange={setRange}
          options={[
            { value: "6", label: t("rep.m6") },
            { value: "12", label: t("rep.m12") },
          ]}
        />
      </div>
      {q.isError && <Banner tone="danger">{t("rep.failed")}</Banner>}
      {q.data && <ColumnChart points={q.data.months.map((m) => ({ month: m.month, totalPaisa: m.expensePaisa }))} />}
    </section>
  );
}
