"use client";

import "@/styles/recurring.css";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { dhakaDay } from "@/lib/format/month";
import { useT } from "@/lib/i18n/useT";
import { FestivalForm } from "@/components/features/budget/FestivalForm";
import { useFamily } from "@/components/shell/useFamily";
import { Icon } from "@/components/ui/icons";

/** E4: festival budget (FR-BUD-04). */
export default function FestivalNewPage() {
  const t = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const { family } = useFamily();
  return (
    <main className="fest-page">
      <button type="button" className="fest-back" onClick={() => router.back()}>
        <Icon name="back" /> {t("nav.back")}
      </button>
      <h1 className="fest-title">{t("fest.title")}</h1>
      <FestivalForm
        familyId={family.id}
        today={dhakaDay()}
        onSaved={() => {
          void qc.invalidateQueries({ queryKey: ["family", family.id] });
          router.push("/budget");
        }}
      />
    </main>
  );
}
