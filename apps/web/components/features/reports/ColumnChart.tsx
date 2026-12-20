"use client";

import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";

export interface ColumnPoint {
  /** "YYYY-MM" */
  month: string;
  totalPaisa: number;
}

const MONTH_KEYS = [
  "rep.mon.1",
  "rep.mon.2",
  "rep.mon.3",
  "rep.mon.4",
  "rep.mon.5",
  "rep.mon.6",
  "rep.mon.7",
  "rep.mon.8",
  "rep.mon.9",
  "rep.mon.10",
  "rep.mon.11",
  "rep.mon.12",
] as const;

/** Flex columns whose heights are a percent of the largest month; a `<table>` in `<details>` is the accessible twin. */
export function ColumnChart({ points }: { points: ColumnPoint[] }) {
  const t = useT();
  const { money } = useFormat();
  const max = Math.max(0, ...points.map((p) => p.totalPaisa));
  const name = (m: string) => t(MONTH_KEYS[Number(m.slice(5, 7)) - 1] ?? MONTH_KEYS[0]);
  const last = points.length - 1;
  return (
    <figure className="rep-chart">
      <div className="rep-cols" aria-hidden="true">
        {points.map((p, i) => (
          <div key={p.month} className="rep-col" data-empty={p.totalPaisa === 0 ? "true" : "false"}>
            <i
              data-testid="rep-col"
              data-current={i === last ? "true" : undefined}
              style={{ height: `${max > 0 ? (p.totalPaisa / max) * 100 : 0}%` }}
            />
          </div>
        ))}
      </div>
      <div className="rep-months" aria-hidden="true">
        {points.map((p, i) => (
          <span key={p.month} data-current={i === last ? "true" : undefined}>
            {name(p.month)}
          </span>
        ))}
      </div>
      <figcaption className="rep-caption">{t("rep.trendCaption")}</figcaption>
      <details className="rep-table">
        <summary>{t("rep.trendCaption")}</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">{t("rep.colMonth")}</th>
              <th scope="col">{t("rep.colAmount")}</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.month}>
                <th scope="row">{name(p.month)}</th>
                <td>{money(p.totalPaisa)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
