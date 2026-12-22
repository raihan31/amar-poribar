"use client";

import { useQuery } from "@tanstack/react-query";
import { conversationsQuery } from "@/lib/api/hooks/useMessages";

/** Sum of `unread` over `GET /v1/families/:id/conversations`; 0 while loading or on error. */
export function useUnreadCount(familyId: string): number {
  const { data } = useQuery({ ...conversationsQuery(familyId), refetchInterval: 60_000 });
  return Array.isArray(data) ? data.reduce((sum, c) => sum + (c.unread ?? 0), 0) : 0;
}
