"use client";

import { useT } from "@/lib/i18n/useT";

/** Amber card shown when the monthly AI quota is used up (FR-AI-12). */
export function QuotaCard() {
  const t = useT();
  return (
    <div className="plan-quota" role="alert">
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 3l10 18H2zM12 10v5M12 18v.5" />
      </svg>
      <div>{t("plans.quotaExhausted")}</div>
    </div>
  );
}
