"use client";

import "@/styles/entry.css";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ReceiptCapture, type ReceiptRead } from "@/components/features/entry/ReceiptCapture";
import { ReceiptResult } from "@/components/features/entry/ReceiptResult";
import { BackHeader } from "@/components/shell/BackHeader";
import { useFamily } from "@/components/shell/useFamily";
import { useAccounts, useCategories } from "@/lib/api/hooks/useFamilyData";
import { useT } from "@/lib/i18n/useT";
import type { Account, Category } from "@/lib/types";

const NONE: never[] = [];

/** D6 memo photo to split drafts (FR-TXN-07, FR-TXN-08). Viewers get the read-only message. */
export default function ReceiptEntryPage() {
  const t = useT();
  const router = useRouter();
  const { family, role } = useFamily();
  const cats = useCategories(family.id);
  const accts = useAccounts(family.id);
  const [read, setRead] = useState<ReceiptRead | null>(null);

  return (
    <>
      <BackHeader title={t("receipt.title")} />
      <main className="entry">
        {role === "viewer" ? (
          <p>{t("role.readOnly")}</p>
        ) : read ? (
          <ReceiptResult
            familyId={family.id}
            response={read.response}
            image={read.image}
            categories={(cats.data ?? NONE) as unknown as Category[]}
            accounts={(accts.data ?? NONE) as unknown as Account[]}
            onSaved={() => router.push("/")}
            onDiscard={() => setRead(null)}
          />
        ) : (
          <ReceiptCapture familyId={family.id} onRead={setRead} />
        )}
      </main>
    </>
  );
}
