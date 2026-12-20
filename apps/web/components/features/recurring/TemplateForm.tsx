"use client";

import { useState } from "react";
import { api } from "@/lib/api/client";
import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";
import type { Account, Category } from "@/lib/types";
import { AmountInput } from "@/components/ui/AmountInput";
import { Banner } from "@/components/ui/Banner";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";

export interface TemplateFormProps {
  familyId: string;
  categories: Category[];
  accounts: Account[];
  today: string;
  onSaved: () => void;
}

/** New monthly bill. The day is limited to 1..28 so every month has it (FR-REC-03). */
export function TemplateForm({ familyId, categories, accounts, today, onSaved }: TemplateFormProps) {
  const t = useT();
  const { name: catName } = useFormat();
  const [name, setName] = useState("");
  const [amountPaisa, setAmountPaisa] = useState(0);
  const [categoryId, setCategoryId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [day, setDay] = useState("");
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState("");
  const [remind, setRemind] = useState("2");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const dayNum = Number(day);
  const dayOk = Number.isInteger(dayNum) && dayNum >= 1 && dayNum <= 28;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!dayOk) {
      setError(t("rec.dayError"));
      return;
    }
    if (!name.trim() || amountPaisa <= 0 || !startsOn || (endsOn && endsOn < startsOn)) {
      setError(t("rec.fieldError"));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await api(`/v1/families/${familyId}/recurring`, {
        method: "POST",
        body: {
          name: name.trim(),
          type: "expense",
          amountPaisa,
          categoryId: categoryId || null,
          accountId: accountId || null,
          dayOfMonth: dayNum,
          startsOn,
          endsOn: endsOn || null,
          remindDaysBefore: Math.min(14, Math.max(0, Number(remind) || 0)),
        },
      });
      onSaved();
    } catch {
      setError(t("rec.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="rec-form" noValidate>
      <Field label={t("rec.fName")} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      <AmountInput label={t("rec.fAmount")} valuePaisa={amountPaisa} onChange={setAmountPaisa} />
      <div className="ui-field">
        <label htmlFor="rec-cat">{t("rec.fCategory")}</label>
        <select id="rec-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">{t("rec.none")}</option>
          {categories
            .filter((c) => c.kind === "expense" && !c.isHidden)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {catName(c)}
              </option>
            ))}
        </select>
      </div>
      <div className="ui-field">
        <label htmlFor="rec-acc">{t("rec.fAccount")}</label>
        <select id="rec-acc" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          <option value="">{t("rec.none")}</option>
          {accounts
            .filter((a) => !a.archivedAt)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
        </select>
      </div>
      <Field
        label={t("rec.fDay")}
        type="number"
        inputMode="numeric"
        min={1}
        max={28}
        value={day}
        onChange={(e) => setDay(e.target.value)}
        error={day !== "" && !dayOk ? t("rec.dayError") : undefined}
      />
      <Field label={t("rec.fStart")} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
      <Field label={t("rec.fEnd")} type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
      <Field
        label={t("rec.fRemind")}
        type="number"
        inputMode="numeric"
        min={0}
        max={14}
        value={remind}
        onChange={(e) => setRemind(e.target.value)}
      />
      {error && <Banner tone="danger">{error}</Banner>}
      <Button type="submit" size="lg" disabled={busy}>
        {t("rec.save")}
      </Button>
    </form>
  );
}
