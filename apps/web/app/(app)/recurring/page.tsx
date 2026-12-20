"use client";

import "@/styles/recurring.css";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { qk } from "@/lib/api/queryKeys";
import { currentMonth, dhakaDay } from "@/lib/format/month";
import { useT } from "@/lib/i18n/useT";
import type { Account, Category } from "@/lib/types";
import { DraftCard } from "@/components/features/recurring/DraftCard";
import { TemplateForm } from "@/components/features/recurring/TemplateForm";
import { TemplateRow } from "@/components/features/recurring/TemplateRow";
import type { RecurringDraft, RecurringTemplate } from "@/components/features/recurring/types";
import { useFamily } from "@/components/shell/useFamily";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";

/** E3: monthly bills as one-tap drafts (FR-REC-01..03, FR-NOT-03). */
export default function RecurringPage() {
  const t = useT();
  const qc = useQueryClient();
  const { family, role } = useFamily();
  const [adding, setAdding] = useState(false);
  const month = currentMonth();
  const base = `/v1/families/${family.id}`;
  const key = ["family", family.id, "recurring"] as const;
  const canEdit = role === "owner" || role === "admin";

  const drafts = useQuery({
    queryKey: [...key, "drafts", month],
    queryFn: async () => (await api<{ drafts: RecurringDraft[] }>(`${base}/recurring/drafts?month=${month}`)).drafts,
  });
  const templates = useQuery({
    queryKey: [...key, "templates"],
    queryFn: () => api<RecurringTemplate[]>(`${base}/recurring`),
  });
  const accounts = useQuery({
    queryKey: qk.family(family.id).accounts(),
    queryFn: () => api<Account[]>(`${base}/accounts`),
  });
  const categories = useQuery({
    queryKey: qk.family(family.id).categories(),
    queryFn: () => api<Category[]>(`${base}/categories`),
    enabled: canEdit,
  });
  const accountList = accounts.data ?? [];
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  return (
    <main className="rec-page">
      <h1 className="rec-title">{t("rec.title")}</h1>
      {(drafts.data ?? []).map((d) => (
        <DraftCard
          key={d.id}
          familyId={family.id}
          draft={d}
          month={month}
          accountName={accountList.find((a) => a.id === d.accountId)?.name}
          onDone={refresh}
        />
      ))}
      <h2>{t("rec.all")}</h2>
      {templates.isSuccess && templates.data.length === 0 && <p>{t("rec.empty")}</p>}
      <ul className="rec-list">
        {(templates.data ?? []).map((tpl) => (
          <TemplateRow key={tpl.id} template={tpl} />
        ))}
      </ul>
      {canEdit && (
        <Button size="xl" onClick={() => setAdding(true)}>
          {t("rec.new")}
        </Button>
      )}
      <Sheet open={adding} onClose={() => setAdding(false)} title={t("rec.new")} closeLabel={t("fam.close")}>
        {adding && (
          <TemplateForm
            familyId={family.id}
            categories={categories.data ?? []}
            accounts={accountList}
            today={dhakaDay()}
            onSaved={() => {
              setAdding(false);
              void refresh();
            }}
          />
        )}
      </Sheet>
    </main>
  );
}
