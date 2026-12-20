"use client";

import "@/styles/plans.css";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { CheckoutButtons } from "@/components/features/billing/CheckoutButtons";
import { InvoiceList } from "@/components/features/billing/InvoiceList";
import { PlanCard } from "@/components/features/billing/PlanCard";
import { QuotaCard } from "@/components/features/billing/QuotaCard";
import { BackHeader } from "@/components/shell/BackHeader";
import { useFamily } from "@/components/shell/useFamily";
import { Spinner } from "@/components/ui/Spinner";
import { Toast } from "@/components/ui/Toast";
import { useBilling } from "@/lib/api/hooks/useBilling";
import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";

const DAY_MS = 86_400_000;

/** E7 plans, payment and AI quota (FR-BILL-01, -02, -04, -06, FR-AI-12, FR-FAM-10). */
export default function PlansPage() {
  const t = useT();
  const { num } = useFormat();
  const { family, role } = useFamily();
  const params = useSearchParams();
  const status = params.get("status");
  const reason = params.get("reason");
  const { plans, usage, subscription, invoices } = useBilling(family.id);
  const [checkoutFailed, setCheckoutFailed] = useState(false);
  const [now] = useState(() => Date.now());
  const isOwner = role === "owner";

  const items = plans.data?.items ?? [];
  const sub = subscription.data;
  const currentId =
    sub && sub.state !== "expired" && sub.planId
      ? sub.planId
      : (items.find((p) => p.priceMonthPaisa === 0)?.id ?? null);
  const exhausted = reason === "quota" || (usage.data != null && usage.data.limit > 0 && usage.data.remaining <= 0);

  let stateNote: string | null = null;
  if (sub?.state === "past_due") {
    const left = sub.graceEndsAt ? Math.max(0, Math.ceil((Date.parse(sub.graceEndsAt) - now) / DAY_MS)) : 3;
    stateNote = t("plans.pastDue", { days: num(left) });
  } else if (sub?.state === "canceled_at_period_end") stateNote = t("plans.canceling");
  else if (sub?.state === "expired") stateNote = t("plans.expired");

  return (
    <>
      <BackHeader title={t("plans.title")} />
      <main className="plans">
        {status === "success" && (
          <div className="plan-banner plan-banner-ok" role="status">
            {t("plans.success")}
          </div>
        )}
        {status === "failed" && (
          <div className="plan-banner plan-banner-bad" role="alert">
            {t("plans.failed")}
          </div>
        )}
        {exhausted && <QuotaCard />}
        {stateNote && (
          <div className="plan-banner plan-banner-warn" role="status">
            {stateNote}
          </div>
        )}
        {plans.isLoading ? (
          <Spinner label={t("common.loading")} />
        ) : (
          <div className="plan-cards">
            {items.map((p) => (
              <PlanCard key={p.id} plan={p} current={p.id === currentId}>
                {p.priceMonthPaisa > 0 && p.id !== currentId && (
                  <CheckoutButtons
                    familyId={family.id}
                    planId={p.id}
                    isOwner={isOwner}
                    onFailed={() => setCheckoutFailed(true)}
                  />
                )}
              </PlanCard>
            ))}
          </div>
        )}
        <p className="plan-nopin">{t("plans.noPin")}</p>
        {!isOwner && <p className="plan-owner-only">{t("plans.ownerOnly")}</p>}
        <InvoiceList invoices={invoices.data?.items ?? []} />
      </main>
      {checkoutFailed && <Toast message={t("plans.checkoutFailed")} onDone={() => setCheckoutFailed(false)} />}
    </>
  );
}
