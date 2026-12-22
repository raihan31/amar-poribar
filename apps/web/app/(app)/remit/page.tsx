"use client";

import "@/styles/reports.css";
import Link from "next/link";
import { useFamily } from "@/components/shell/useFamily";
import { BarList } from "@/components/features/reports/BarList";
import { RemitCard } from "@/components/features/reports/RemitCard";
import { Banner } from "@/components/ui/Banner";
import { Icon } from "@/components/ui/icons";
import { Spinner } from "@/components/ui/Spinner";
import { useAccounts } from "@/lib/api/hooks/useFamilyData";
import { useRemittances } from "@/lib/api/hooks/useReports";
import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";

/** E6: the viewer's home. Remittance against spending, summary only, never individual entries (BR-13, FR-FAM-05). */
export default function RemitPage() {
  const t = useT();
  const { money, name } = useFormat();
  const { family, me } = useFamily();
  const q = useRemittances(family.id);
  const accounts = useAccounts(family.id);
  const latest = q.data?.months[q.data.months.length - 1];
  const myName = typeof me?.name === "string" ? me.name : "";
  const rows = (accounts.data ?? []) as Array<{ id: string; name: string; balancePaisa?: number }>;

  return (
    <main className="rep-page rem-page">
      <header className="rem-head">
        <div>
          <div className="rem-head__who">{myName}</div>
          <h1>{t("rem.title")}</h1>
        </div>
        <span className="rem-pill">
          <Icon name="info" size={18} />
          {t("rem.viewer")}
        </span>
      </header>
      <Banner tone="warn">{t("rem.banner")}</Banner>
      {q.isPending && <Spinner label={t("common.loading")} />}
      {q.isError && <Banner tone="danger">{t("rem.failed")}</Banner>}
      {latest && (
        <>
          <RemitCard sentPaisa={latest.remittancePaisa} spentPaisa={latest.expensePaisa} />
          <h2 className="rem-h">{t("rem.where")}</h2>
          <BarList
            label={t("rem.where")}
            rows={(q.data?.latestMonthByCategory ?? []).map((c) => ({
              key: c.categoryId ?? c.nameBn,
              name: name(c),
              totalPaisa: c.totalPaisa,
            }))}
          />
        </>
      )}
      {rows.length > 0 && (
        <ul className="rem-accounts" aria-label={t("rem.accounts")}>
          {rows.map((a) => (
            <li key={a.id}>
              <span>{a.name}</span>
              <b>{money(a.balancePaisa ?? 0)}</b>
            </li>
          ))}
        </ul>
      )}
      <p className="rem-note">{t("rem.private")}</p>
      <div className="rep-grow" />
      <div className="rem-actions">
        <Link href="/buzz" className="rem-buzz">
          {t("rem.buzz")}
        </Link>
        <Link href="/call" className="rem-call" aria-label={t("chat.videoCall")}>
          <Icon name="video" size={30} />
        </Link>
      </div>
    </main>
  );
}
