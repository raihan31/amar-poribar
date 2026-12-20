"use client";

import { useMemo, useState } from "react";
import { api } from "@/lib/api/client";
import { useT, type TKey } from "@/lib/i18n/useT";
import { AmountInput } from "@/components/ui/AmountInput";
import { Banner } from "@/components/ui/Banner";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { defaultSplit, splitSum, SplitBars, type SplitPart } from "./SplitBars";

const FESTIVALS: TKey[] = ["fest.eidFitr", "fest.eidAdha", "fest.puja", "fest.boishakh", "fest.other"];
const SHARES: { key: string; label: TKey; pct: number }[] = [
  { key: "animal", label: "fest.animal", pct: 50 },
  { key: "market", label: "fest.market", pct: 25 },
  { key: "cloth", label: "fest.cloth", pct: 16 },
  { key: "charity", label: "fest.charity", pct: 9 },
];

export interface FestivalFormProps {
  familyId: string;
  today: string;
  onSaved: () => void;
}

/** E4: plan a festival budget; Save stays off until the split adds up to the total (FR-BUD-04). */
export function FestivalForm({ familyId, today, onSaved }: FestivalFormProps) {
  const t = useT();
  const [festival, setFestival] = useState<TKey>("fest.eidAdha");
  const [otherName, setOtherName] = useState("");
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState(today);
  const [total, setTotal] = useState(0);
  const [edited, setEdited] = useState<SplitPart[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const shares = useMemo(() => SHARES.map((s) => ({ ...s, label: t(s.label) })), [t]);
  // Until a stepper is used the split follows the total; afterwards it stays put so a mismatch is visible.
  const parts = edited ?? defaultSplit(total, shares);
  const name = festival === "fest.other" ? otherName.trim() : t(festival);
  const valid =
    total > 0 && splitSum(parts) === total && name !== "" && startsOn !== "" && endsOn !== "" && endsOn >= startsOn;

  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await api(`/v1/families/${familyId}/festival-budgets`, {
        method: "POST",
        body: { name, startsOn, endsOn, limitPaisa: total },
      });
      onSaved();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fest-form">
      <div className="ui-field">
        <label htmlFor="fest-which">{t("fest.which")}</label>
        <select id="fest-which" value={festival} onChange={(e) => setFestival(e.target.value as TKey)}>
          {FESTIVALS.map((k) => (
            <option key={k} value={k}>
              {t(k)}
            </option>
          ))}
        </select>
      </div>
      {festival === "fest.other" && (
        <Field label={t("fest.otherName")} value={otherName} onChange={(e) => setOtherName(e.target.value)} />
      )}
      <div className="fest-form__dates">
        <Field label={t("fest.start")} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
        <Field label={t("fest.end")} type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
      </div>
      <AmountInput label={t("fest.total")} valuePaisa={total} onChange={setTotal} />
      <h2 className="fest-form__where">{t("fest.where")}</h2>
      <SplitBars total={total} parts={parts} onChange={setEdited} />
      {failed && <Banner tone="danger">{t("fest.error")}</Banner>}
      <Button size="lg" disabled={!valid || busy} onClick={save}>
        {t("fest.save")}
      </Button>
    </div>
  );
}
