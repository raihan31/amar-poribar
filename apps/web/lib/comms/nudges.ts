"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { useI18n } from "@/lib/i18n/provider";
import { useRealtime } from "@/lib/realtime/useRealtime";
import type { Intensity } from "./vibration";

/**
 * Buzz HTTP contract (T-COMM-08/09/10, SRS §5.3):
 * - `GET /v1/nudge-phrases?locale=` → `{ items: [{ id, text, textBn, textEn }] }`
 * - `POST /v1/families/:id/nudges {recipientIds, phraseId, intensity}` → `{ items: [{ nudgeId, recipientId, state, quietNow }] }`
 * - `POST /v1/nudges/:id/seen`, `POST /v1/nudges/:id/reply {reply}` → `{ id, state, reply, startCall? }`
 */
export interface NudgePhrase {
  id: string;
  text: string;
}
export type NudgeState = "sent" | "delivered" | "seen" | "replied";
export type NudgeReply = "coming" | "later" | "call";
export interface SentNudge {
  nudgeId: string;
  recipientId: string;
  state: NudgeState;
  quietNow?: boolean;
}

/** Old links use short ids (`/buzz?phrase=budget` from budget alerts). */
const PHRASE_ALIASES: Record<string, string> = { budget: "budget_over" };

export function resolvePhraseId(raw: string | null, phrases: NudgePhrase[]): string | null {
  if (!raw) return null;
  const id = PHRASE_ALIASES[raw] ?? raw;
  return phrases.find((p) => p.id === id || p.text === raw)?.id ?? null;
}

type RawPhrase = { id?: unknown; text?: unknown; textBn?: unknown; textEn?: unknown };

/** Accepts `{ items }` or a bare array; picks the text for `locale`. */
export function toPhrases(data: unknown, locale: "bn" | "en"): NudgePhrase[] {
  const rows: unknown = Array.isArray(data) ? data : (data as { items?: unknown } | null)?.items;
  if (!Array.isArray(rows)) return [];
  return (rows as RawPhrase[]).flatMap((r) => {
    const own = locale === "en" ? r.textEn : r.textBn;
    const text = typeof own === "string" ? own : typeof r.text === "string" ? r.text : null;
    return typeof r.id === "string" && text ? [{ id: r.id, text }] : [];
  });
}

export function useNudgePhrases() {
  const { locale } = useI18n();
  return useQuery({
    queryKey: ["nudge-phrases", locale],
    queryFn: async () => toPhrases(await api(`/v1/nudge-phrases?locale=${locale}`), locale),
    staleTime: 3_600_000,
  });
}

export async function sendNudge(
  familyId: string,
  body: { recipientIds: string[]; phraseId: string; intensity: Intensity },
): Promise<SentNudge[]> {
  const res = await api<{ items?: SentNudge[] }>(`/v1/families/${familyId}/nudges`, {
    method: "POST",
    body: { ...body, source: "manual" },
    idempotent: true,
  });
  return res?.items ?? [];
}

export function markNudgeSeen(nudgeId: string): Promise<unknown> {
  return api(`/v1/nudges/${encodeURIComponent(nudgeId)}/seen`, { method: "POST", body: {} });
}

export function replyNudge(nudgeId: string, reply: NudgeReply): Promise<{ startCall?: boolean } | undefined> {
  return api(`/v1/nudges/${encodeURIComponent(nudgeId)}/reply`, { method: "POST", body: { reply } });
}

const BN_CONSONANT = /[ক-হৎড়-য়]$/;

/** "আম্মু" → "আম্মুর", "তানভীর" → "তানভীরের", English "Rahim's". */
export function possessive(name: string, locale: "bn" | "en"): string {
  if (locale === "en") return `${name}'s`;
  if (BN_CONSONANT.test(name)) return `${name}ের`; // i18n-allow: Bangla genitive suffix
  return /[ঀ-৿]$/.test(name) ? `${name}র` : `${name}-এর`; // i18n-allow: Bangla genitive suffix
}

export interface NudgeStatus {
  state: NudgeState;
  reply?: string;
}

const ORDER: Record<NudgeState, number> = { sent: 0, delivered: 1, seen: 2, replied: 3 };

/**
 * Delivery states from `nudge.state` frames (FR-NUDGE-04), by nudge id; a buzz with no frame yet
 * keeps the state the send response gave it.
 */
export function useNudgeStates(): Record<string, NudgeStatus> {
  const { on } = useRealtime();
  const [states, setStates] = useState<Record<string, NudgeStatus>>({});
  useEffect(
    () =>
      on("nudge.state", (f) =>
        setStates((prev) => {
          const old = prev[f.nudgeId];
          // States only move forward; a late `delivered` after `seen` is ignored.
          if (old && ORDER[old.state] > ORDER[f.state]) return prev;
          return { ...prev, [f.nudgeId]: { state: f.state, reply: f.reply } };
        }),
      ),
    [on],
  );
  return states;
}
