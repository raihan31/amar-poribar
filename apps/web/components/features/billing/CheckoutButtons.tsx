"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n/useT";
import { useCheckout, type PayProvider } from "@/lib/api/hooks/useBilling";

/** bKash / Nagad buttons: create a payment and send the browser to the hosted page (FR-BILL-02). */
export function CheckoutButtons({
  familyId,
  planId,
  isOwner,
  onFailed,
  redirect = (url: string) => window.location.assign(url),
}: {
  familyId: string;
  planId: string;
  isOwner: boolean;
  onFailed?: () => void;
  redirect?: (url: string) => void;
}) {
  const t = useT();
  const checkout = useCheckout(familyId);
  const [busy, setBusy] = useState(false);
  const go = async (provider: PayProvider) => {
    setBusy(true);
    try {
      const res = await checkout.mutateAsync({ plan: planId, provider });
      redirect(res.checkoutUrl);
    } catch {
      setBusy(false);
      onFailed?.();
    }
  };
  const disabled = !isOwner || busy;
  return (
    <div className="plan-pay">
      <button type="button" className="plan-pay-btn plan-bkash" disabled={disabled} onClick={() => void go("bkash")}>
        {t("plans.payBkash")}
      </button>
      <button type="button" className="plan-pay-btn plan-nagad" disabled={disabled} onClick={() => void go("nagad")}>
        {t("plans.payNagad")}
      </button>
    </div>
  );
}
