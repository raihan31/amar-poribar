import { useQuery } from "@tanstack/react-query";
import type { MonthlyAiSummary, MonthSummary } from "@amar-poribar/shared";
import { api } from "@/lib/api/client";
import { withMemberLabels } from "@/lib/api/hooks/useFamilyData";
import { qk } from "@/lib/api/queryKeys";
import type { BudgetRow, Member } from "@/lib/types";

export interface PresenceRow {
  userId: string;
  online: boolean;
  /** Set from a live `presence` frame's `ts`; the server list never sends exact times (DEC-15). */
  lastSeenAt?: string | null;
  /** From `GET /v1/families/:id/presence` (T-COMM-12). */
  lastSeenBucket?: "now" | "today_morning" | "today_noon" | "today_evening" | "yesterday" | "earlier";
  quietNow?: boolean;
}

export interface ActivityItem {
  id: string;
  kind: "voice_note" | "expense";
  byName: string;
  durationSec?: number;
  audioUrl?: string;
  amountPaisa?: number;
  text?: string;
  txnId?: string;
}

export function useMonthSummary(familyId: string) {
  return useQuery({
    queryKey: qk.family(familyId).summary(),
    queryFn: () => api<MonthSummary>(`/v1/families/${familyId}/reports/summary`),
  });
}

export function useAiSummary(familyId: string, locale: string) {
  return useQuery({
    queryKey: [...qk.family(familyId).all, "ai-summary", locale],
    queryFn: () => api<MonthlyAiSummary>(`/v1/families/${familyId}/ai/summary?locale=${locale}`),
  });
}

export function useBudgetRows(familyId: string) {
  return useQuery({
    queryKey: qk.family(familyId).budgets(),
    queryFn: async () => (await api<{ budgets: BudgetRow[] }>(`/v1/families/${familyId}/budgets`)).budgets,
  });
}

export function useFamilyMembers(familyId: string) {
  return useQuery({
    queryKey: qk.family(familyId).members(),
    queryFn: () => api<Member[]>(`/v1/families/${familyId}/members`),
    select: withMemberLabels,
  });
}

/** Presence refreshes every 30 s until live updates arrive (T-WEB-31). */
export function usePresence(familyId: string) {
  return useQuery({
    queryKey: qk.family(familyId).presence(),
    // The server answers `{items}` (T-COMM-12); a bare list is accepted too.
    queryFn: async () => {
      const r = await api<{ items: PresenceRow[] } | PresenceRow[]>(`/v1/families/${familyId}/presence`);
      return Array.isArray(r) ? r : r.items;
    },
    refetchInterval: 30_000,
  });
}

export function useActivity(familyId: string) {
  return useQuery({
    queryKey: [...qk.family(familyId).all, "activity"],
    queryFn: () => api<ActivityItem[]>(`/v1/families/${familyId}/activity?limit=2`),
  });
}
