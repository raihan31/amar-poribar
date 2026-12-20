import { useQuery } from "@tanstack/react-query";
import type { MonthSummary } from "@amar-poribar/shared";
import { api } from "../client";
import { qk } from "../queryKeys";

export interface TrendResponse {
  from: string;
  to: string;
  months: Array<{ month: string; incomePaisa: number; expensePaisa: number }>;
}

/** Remittance report as the viewer sees it: totals by month only, never entries (BR-13). */
export interface RemittanceReport {
  months: Array<{ month: string; remittancePaisa: number; expensePaisa: number }>;
  latestMonthByCategory: Array<{ categoryId: string | null; nameBn: string; nameEn: string; totalPaisa: number }>;
}

export function useReportSummary(familyId: string, month: string) {
  return useQuery({
    queryKey: qk.family(familyId).summary(month),
    queryFn: () => api<MonthSummary>(`/v1/families/${familyId}/reports/summary?month=${month}`),
  });
}

export function useTrend(familyId: string, months: 6 | 12, categoryId?: string) {
  return useQuery({
    queryKey: [...qk.family(familyId).all, "trend", months, categoryId ?? null],
    queryFn: () => {
      const q = new URLSearchParams({ months: String(months) });
      if (categoryId) q.set("categoryId", categoryId);
      return api<TrendResponse>(`/v1/families/${familyId}/reports/trend?${q}`);
    },
  });
}

/** `GET …/reports/remittances`; tolerates the older shape that has no per-category split yet (T-REP-03). */
export function useRemittances(familyId: string) {
  return useQuery({
    queryKey: [...qk.family(familyId).all, "remittances"],
    queryFn: async (): Promise<RemittanceReport> => {
      const r = await api<Partial<RemittanceReport>>(`/v1/families/${familyId}/reports/remittances`);
      return { months: r.months ?? [], latestMonthByCategory: r.latestMonthByCategory ?? [] };
    },
  });
}
