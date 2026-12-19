"use client";

import { useT } from "@/lib/i18n/useT";

/** What erasure removes and what stays (FR-PRIV-04). */
export function DeleteSummary() {
  const t = useT();
  return (
    <section className="del-card">
      <h2 className="del-card__title del-card__title--gone">{t("del.goneTitle")}</h2>
      <ul>
        <li>{t("del.gone1")}</li>
        <li>{t("del.gone2")}</li>
      </ul>
      <h2 className="del-card__title del-card__title--keep">{t("del.keepTitle")}</h2>
      <ul>
        <li>{t("del.keep1")}</li>
      </ul>
    </section>
  );
}
