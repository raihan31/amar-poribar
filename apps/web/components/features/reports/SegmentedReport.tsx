"use client";

import { useState } from "react";
import type { MonthSummary } from "@amar-poribar/shared";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useT } from "@/lib/i18n/useT";
import { BarList, type BarRow } from "./BarList";

type Segment = "category" | "member" | "account";

/** খাত / সদস্য / অ্যাকাউন্ট: the same month's expense split three ways (FR-REP-02). */
export function SegmentedReport({ summary }: { summary: MonthSummary }) {
  const t = useT();
  const [seg, setSeg] = useState<Segment>("category");
  const rows: BarRow[] =
    seg === "category"
      ? summary.byCategory.map((r) => ({ key: r.categoryId ?? r.name, name: r.name, totalPaisa: r.totalPaisa }))
      : (seg === "member" ? summary.byMember : summary.byAccount).map((r) => ({
          key: r.id ?? r.name,
          name: r.name,
          totalPaisa: r.totalPaisa,
        }));
  const label = t("rep.seg");
  return (
    <section className="rep-seg">
      <SegmentedControl<Segment>
        label={label}
        value={seg}
        onChange={setSeg}
        options={[
          { value: "category", label: t("rep.byCat") },
          { value: "member", label: t("rep.byMember") },
          { value: "account", label: t("rep.byAccount") },
        ]}
      />
      {rows.length === 0 ? <p className="rep-empty">{t("rep.empty")}</p> : <BarList rows={rows} label={label} />}
    </section>
  );
}
