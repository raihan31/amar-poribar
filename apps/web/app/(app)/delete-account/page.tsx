"use client";

import "@/styles/delete-account.css";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmPhone } from "@/components/features/privacy/ConfirmPhone";
import { DeleteSummary } from "@/components/features/privacy/DeleteSummary";
import { ExportButton } from "@/components/features/privacy/ExportButton";
import { OwnerBlocker } from "@/components/features/privacy/OwnerBlocker";
import type { FamilyMember } from "@/components/features/family/MemberRow";
import { BackHeader } from "@/components/shell/BackHeader";
import { useFamily } from "@/components/shell/useFamily";
import { Banner } from "@/components/ui/Banner";
import { api } from "@/lib/api/client";
import { qk } from "@/lib/api/queryKeys";
import { useT } from "@/lib/i18n/useT";

/** F7: export, then erase (FR-AUTH-05, FR-PRIV-03, -04, FR-FAM-07). */
export default function DeleteAccountPage() {
  const t = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const { family, role, me } = useFamily();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const base = `/v1/families/${family.id}`;

  const members = useQuery({
    queryKey: qk.family(family.id).members(),
    queryFn: () => api<FamilyMember[]>(`${base}/members`),
    enabled: role === "owner",
  });
  const list = members.data ?? [];
  // Until the member list is known an owner stays blocked, so the button is never enabled by accident.
  const blocked = role === "owner" && (members.isPending || list.length > 1);
  const phone = typeof me?.phone === "string" ? me.phone : "";

  async function transfer(toUserId: string) {
    await api(`${base}/transfer-ownership`, { body: { toUserId } });
    await qc.invalidateQueries({ queryKey: qk.me() });
    await qc.invalidateQueries({ queryKey: qk.family(family.id).all });
  }

  async function erase(confirmLast3: string) {
    setFailed(false);
    setBusy(true);
    try {
      await api("/v1/me/erasure", { method: "POST", body: { confirmLast3 } });
    } catch {
      setFailed(true);
      setBusy(false);
      return;
    }
    // The user is disabled now; a failing logout call must not keep them on this page.
    await api("/api/auth/logout", { method: "POST", body: {} }).catch(() => null);
    qc.clear();
    router.replace("/welcome?deleted=1");
  }

  return (
    <>
      <BackHeader title={t("del.title")} />
      <main className="del">
        <DeleteSummary />
        <OwnerBlocker userRole={role} familyName={family.name} members={list} onTransfer={transfer} />
        <ExportButton />
        {failed && <Banner tone="danger">{t("del.failed")}</Banner>}
        <ConfirmPhone phone={phone} disabled={blocked || busy} onConfirm={erase} />
      </main>
    </>
  );
}
