"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { OtpBoxes } from "@/components/ui/OtpBoxes";
import { useT } from "@/lib/i18n/useT";

export interface ConfirmPhoneProps {
  /** The user's own phone number; only its last 3 digits are compared. */
  phone: string;
  /** Extra reason to keep the button off (owner blocker, request in flight). */
  disabled?: boolean;
  onConfirm: (last3: string) => void;
}

/** Type the last 3 digits of your phone to enable the red delete button (FR-PRIV-04). */
export function ConfirmPhone({ phone, disabled, onConfirm }: ConfirmPhoneProps) {
  const t = useT();
  const [typed, setTyped] = useState("");
  const expected = phone.replace(/\D/g, "").slice(-3);
  const matches = expected.length === 3 && typed === expected;
  return (
    <>
      <p className="del-label">{t("del.confirmLabel")}</p>
      <OtpBoxes length={3} boxLabel={(n) => t("del.digit", { n })} onChange={setTyped} />
      <Button variant="danger" size="xl" disabled={!matches || disabled} onClick={() => onConfirm(typed)}>
        {t("del.submit")}
      </Button>
      <p className="del-note">{t("del.note")}</p>
    </>
  );
}
