"use client";

import { useRef, useState } from "react";
import { api } from "@/lib/api/client";
import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";
import { Banner } from "@/components/ui/Banner";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import type { RecurringDraft } from "./types";

export interface DraftCardProps {
  familyId: string;
  draft: RecurringDraft;
  accountName?: string | null;
  month?: string;
  /** Called once the draft was confirmed or skipped, so the list can refetch. */
  onDone?: () => void;
}

/** "এ মাসের খসড়া": one tap to record or skip this month's bill (FR-REC-01, -02). */
export function DraftCard({ familyId, draft, accountName, month, onDone }: DraftCardProps) {
  const t = useT();
  const { money, num } = useFormat();
  const [gone, setGone] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);

  async function act(action: "confirm" | "skip") {
    if (busy.current) return;
    busy.current = true;
    setFailed(false);
    try {
      const q = month ? `?month=${month}` : "";
      await api(`/v1/families/${familyId}/recurring/${draft.id}/${action}${q}`, { method: "POST", body: {} });
      setGone(true);
      onDone?.();
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
    }
  }

  if (gone) return null;
  const day = num(Number(draft.dueOn.slice(8, 10)));
  return (
    <Card className="rec-draft" data-testid="draft-card">
      <h2 className="rec-draft__title">{t("rec.draftTitle")}</h2>
      <p className="rec-draft__q">{t("rec.draftQ", { name: draft.name, amount: money(draft.amountPaisa) })}</p>
      <p className="rec-draft__meta">
        {accountName ? t("rec.draftMeta", { day, account: accountName }) : t("rec.draftMetaNoAcc", { day })}
      </p>
      {failed && <Banner tone="danger">{t("rec.error")}</Banner>}
      <div className="rec-draft__actions">
        <Button variant="secondary" size="lg" onClick={() => act("skip")}>
          {t("rec.no")}
        </Button>
        <Button size="lg" onClick={() => act("confirm")}>
          {t("rec.yes")}
        </Button>
      </div>
    </Card>
  );
}
