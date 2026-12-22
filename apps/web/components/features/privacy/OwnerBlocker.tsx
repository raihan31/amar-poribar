"use client";

import { useState } from "react";
import { TransferOwnershipDialog } from "@/components/features/family/TransferOwnershipDialog";
import type { FamilyMember } from "@/components/features/family/MemberRow";
import { Banner } from "@/components/ui/Banner";
import { Button } from "@/components/ui/Button";
import { useT } from "@/lib/i18n/useT";

export interface OwnerBlockerProps {
  userRole: string;
  familyName: string;
  /** Every member of the family, the owner included. */
  members: FamilyMember[];
  onTransfer: (toUserId: string) => Promise<void>;
}

/** Amber blocker shown while the user owns a family that still has other members (FR-FAM-07). */
export function OwnerBlocker({ userRole, familyName, members, onTransfer }: OwnerBlockerProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (userRole !== "owner" || members.length <= 1) return null;
  return (
    <>
      <Banner tone="warn">{t("del.owner", { family: familyName })}</Banner>
      <Button variant="secondary" size="lg" onClick={() => setOpen(true)}>
        {t("fam.transfer")}
      </Button>
      <TransferOwnershipDialog
        open={open}
        onClose={() => setOpen(false)}
        admins={members.filter((m) => m.role === "admin")}
        onConfirm={async (id) => {
          await onTransfer(id);
          setOpen(false);
        }}
      />
    </>
  );
}
