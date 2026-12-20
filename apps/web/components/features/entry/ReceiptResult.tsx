"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { ReceiptResponse } from "@amar-poribar/shared";
import { Banner } from "@/components/ui/Banner";
import { Icon } from "@/components/ui/icons";
import { api } from "@/lib/api/client";
import { ApiProblem } from "@/lib/api/errors";
import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";
import { xhrPut } from "@/lib/media/upload";
import { getSpeechQueue } from "@/lib/speech/speechQueue";
import type { Account, Category } from "@/lib/types";

const WORD_KEYS = [
  "receipt.w.2",
  "receipt.w.3",
  "receipt.w.4",
  "receipt.w.5",
  "receipt.w.6",
  "receipt.w.7",
  "receipt.w.8",
  "receipt.w.9",
  "receipt.w.10",
] as const;

interface SplitGroupResponse {
  groupId: string;
  children: { id: string }[];
}
interface Presign {
  uploadUrl: string;
  headers: Record<string, string>;
  key: string;
}

export interface ReceiptResultProps {
  familyId: string;
  response: ReceiptResponse;
  /** The compressed JPEG that was sent. */
  image: Blob;
  categories: Category[];
  accounts: Account[];
  onSaved: () => void;
  onDiscard: () => void;
}

/** D6 step 2: the memo split by category; keep creates one split group and optionally the photo (FR-TXN-08). */
export function ReceiptResult({
  familyId,
  response,
  image,
  categories,
  accounts,
  onSaved,
  onDiscard,
}: ReceiptResultProps) {
  const t = useT();
  const { money, name } = useFormat();
  const [keepPhoto, setKeepPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<"failed" | "plan" | null>(null);
  const [photoFailed, setPhotoFailed] = useState(false);
  const preview = useMemo(
    () => (typeof URL.createObjectURL === "function" ? URL.createObjectURL(image) : null),
    [image],
  );

  const lines = response.split?.lines ?? [];
  const total = lines.reduce((sum, l) => sum + l.amountPaisa, 0);
  const expense = categories.filter((c) => c.kind === "expense");
  const catOf = (key: string | null) =>
    expense.find((c) => c.key === key) ?? expense.find((c) => c.key === "other") ?? expense[0];
  const account = accounts.find((a) => a.type === "cash" && !a.archivedAt) ?? accounts.find((a) => !a.archivedAt);
  const canSave = lines.length >= 2 && Boolean(account) && expense.length > 0;
  const word = lines.length >= 2 && lines.length <= 10 ? t(WORD_KEYS[lines.length - 2]!) : String(lines.length);
  const label = (l: (typeof lines)[number]) => {
    const c = catOf(l.categoryKey);
    return [c ? name(c) : "", l.note].filter(Boolean).join(" ");
  };
  const spoken = lines
    .map((l) => {
      const c = catOf(l.categoryKey);
      return `${c ? name(c) : l.note} ${money(l.amountPaisa)}`;
    })
    .join(", ");

  async function keep() {
    if (!canSave || !account) return;
    setSaving(true);
    setError(null);
    setPhotoFailed(false);
    let group: SplitGroupResponse;
    try {
      group = await api<SplitGroupResponse>(`/v1/families/${familyId}/transactions/split`, {
        idempotent: true,
        body: {
          occurredAt: new Date().toISOString(),
          accountId: account.id,
          source: "receipt",
          lines: lines.map((l) => ({ categoryId: catOf(l.categoryKey)!.id, amountPaisa: l.amountPaisa, note: l.note })),
        },
      });
    } catch (e) {
      setError(e instanceof ApiProblem && (e.code === "plan_required" || e.status === 402) ? "plan" : "failed");
      setSaving(false);
      return;
    }
    if (keepPhoto && group.children[0]) {
      try {
        const base = `/v1/families/${familyId}/transactions/${group.children[0].id}/attachment`;
        const p = await api<Presign>(base, { body: { contentType: "image/jpeg", bytes: image.size } });
        await xhrPut({ url: p.uploadUrl, headers: p.headers }, image);
        await api(`${base}/confirm`, { body: { key: p.key } });
      } catch {
        // The expense is already safe; tell the user only the photo is missing.
        setPhotoFailed(true);
        setSaving(false);
        return;
      }
    }
    setSaving(false);
    onSaved();
  }

  return (
    <div className="sms rcpt">
      <section className="rcpt-photo" aria-label={t("receipt.photo")}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {preview && <img src={preview} alt={t("receipt.photo")} className="rcpt-img" />}
        <div className="rcpt-photo-body">
          <div className="sms-card-title">{t("receipt.title")}</div>
          <ul className="rcpt-lines">
            {response.drafts.map((d, i) => (
              <li key={i}>
                {d.note} {money(d.amountPaisa, { symbol: false })}
              </li>
            ))}
          </ul>
          <strong>{t("receipt.photo")}</strong>
        </div>
      </section>
      <p className="sms-sub">{t("receipt.shrunk")}</p>
      <p className="sms-via">
        <Icon name="check" size={22} />
        {t("receipt.splitDone", { n: word })}
      </p>

      <ul className="rcpt-split" aria-label={t("receipt.splitDone", { n: word })}>
        {lines.map((l, i) => (
          <li key={i} className="rcpt-row" data-testid="split-row">
            <span className="rcpt-tile" aria-hidden>
              <Icon name="receipt" size={24} />
            </span>
            <span className="rcpt-label">{label(l)}</span>
            <strong>{money(l.amountPaisa)}</strong>
          </li>
        ))}
      </ul>
      <p className="rcpt-total" data-testid="split-total">
        {t("receipt.total", { amount: money(total) })}
      </p>
      <button
        type="button"
        className="rcpt-listen"
        onClick={() => getSpeechQueue().enqueue(spoken, { interrupt: true })}
      >
        <Icon name="speaker" size={22} />
        {t("receipt.listen", { text: spoken })}
      </button>

      <label className="rcpt-toggle">
        <input type="checkbox" checked={keepPhoto} onChange={(e) => setKeepPhoto(e.target.checked)} />
        {t("receipt.keepPhoto")}
      </label>

      {!account && <Banner tone="warn">{t("receipt.noAccount")}</Banner>}
      {error === "failed" && <Banner tone="danger">{t("entry.saveFailed")}</Banner>}
      {error === "plan" && (
        <Banner tone="warn">
          {t("receipt.plan")} <Link href="/plans">{t("entry.seePlans")}</Link>
        </Banner>
      )}
      {photoFailed && (
        <Banner tone="warn">
          {t("receipt.photoFailed")}{" "}
          <button type="button" className="rcpt-link" onClick={onSaved}>
            OK
          </button>
        </Banner>
      )}

      <div className="sms-spacer" />
      <div className="sms-answers">
        <button type="button" className="sms-no" onClick={onDiscard}>
          {t("receipt.no")}
        </button>
        <button type="button" className="sms-yes" disabled={!canSave || saving} onClick={keep}>
          ✓ {lines.length === 2 ? t("receipt.keepBoth") : t("receipt.keepAll")}
        </button>
      </div>
    </div>
  );
}
