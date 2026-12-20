"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../client";

export interface PlanLimits {
  membersMax: number | null;
  aiEntriesMonth: number | null;
  historyMonths: number | null;
  receiptVision: boolean;
  ask: boolean;
  exportBeyondCsv: boolean;
  multiCurrency: boolean;
  remittancePlanner: boolean;
}
export interface Plan {
  id: string;
  nameBn: string;
  nameEn: string;
  priceMonthPaisa: number;
  priceYearPaisa: number | null;
  limits: PlanLimits;
}
export interface AiUsage {
  used: number;
  limit: number;
  remaining: number;
}
export type SubscriptionState = "active" | "past_due" | "canceled_at_period_end" | "expired";
export interface Subscription {
  planId: string | null;
  state: SubscriptionState;
  currentPeriodEnd?: string | null;
  graceEndsAt?: string | null;
}
export interface Invoice {
  id: string;
  number: string;
  amountPaisa: number;
  periodStart: string;
  periodEnd: string;
  status: "paid" | "open" | "failed";
  pdfUrl: string | null;
}
export type PayProvider = "bkash" | "nagad";

const fam = (id: string) => `/v1/families/${encodeURIComponent(id)}`;

/**
 * E7 data. The subscription and invoice endpoints belong to T-BILL (checkout); until they exist a failed
 * read falls back to "free, no invoices" so the catalogue and quota card still work.
 */
export function useBilling(familyId: string) {
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<{ items: Plan[] }>("/v1/plans") });
  const usage = useQuery({
    queryKey: ["family", familyId, "ai-usage"],
    queryFn: () => api<AiUsage>(`${fam(familyId)}/ai/usage`),
  });
  const subscription = useQuery({
    queryKey: ["family", familyId, "subscription"],
    queryFn: () =>
      api<Subscription>(`${fam(familyId)}/subscription`).catch((): Subscription => ({ planId: null, state: "active" })),
  });
  const invoices = useQuery({
    queryKey: ["family", familyId, "invoices"],
    queryFn: () => api<{ items: Invoice[] }>(`${fam(familyId)}/invoices`).catch(() => ({ items: [] as Invoice[] })),
  });
  return { plans, usage, subscription, invoices };
}

export function useCheckout(familyId: string) {
  return useMutation({
    mutationFn: (v: { plan: string; provider: PayProvider }) =>
      api<{ checkoutUrl: string }>(`${fam(familyId)}/subscription/checkout`, { method: "POST", body: v }),
  });
}
