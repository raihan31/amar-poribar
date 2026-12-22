"use client";

import { useFormat } from "@/lib/i18n/format";

export interface BarRow {
  key: string;
  name: string;
  totalPaisa: number;
}

/** Horizontal bars as plain divs: name, 16 px bar, amount (no chart library). */
export function BarList({ rows, label }: { rows: BarRow[]; label: string }) {
  const { money } = useFormat();
  const max = Math.max(0, ...rows.map((r) => r.totalPaisa));
  return (
    <ul className="rep-bars" aria-label={label}>
      {rows.map((r) => (
        <li key={r.key} className="rep-bar">
          <b>{r.name}</b>
          <div className="rep-bar__track" aria-hidden="true">
            <i style={{ width: `${max > 0 ? Math.round((r.totalPaisa / max) * 100) : 0}%` }} />
          </div>
          <b>{money(r.totalPaisa)}</b>
        </li>
      ))}
    </ul>
  );
}
