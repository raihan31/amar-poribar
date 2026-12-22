import { formatClock } from "@/lib/format/clock";
import type { Formatters } from "@/lib/i18n/format";
import type { TKey, TVars } from "@/lib/i18n/useT";
import type { ChatMember, LastMessage } from "@/lib/api/hooks/useMessages";

const TZ = "Asia/Dhaka";
type T = (key: TKey, vars?: TVars) => string;

/** `YYYY-MM-DD` of an instant in Dhaka. */
export function dayKey(iso: string | number | Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(iso),
  );
}

function hhmm(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("hour")}:${get("minute")}`;
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Clock time of a message: "সন্ধ্যা ৬:০৫". */
export function messageTime(iso: string, locale: "bn" | "en", f: Pick<Formatters, "num">): string {
  return formatClock(hhmm(iso), locale, f.num);
}

/** Right-hand time of a conversation row: clock today, "গতকাল", weekday within a week, else the date. */
export function rowTime(
  iso: string,
  locale: "bn" | "en",
  f: Pick<Formatters, "num" | "date" | "tag">,
  t: T,
  now = Date.now(),
): string {
  const days = daysBetween(dayKey(iso), dayKey(now));
  if (days <= 0) return messageTime(iso, locale, f);
  if (days === 1) return t("entry.yesterday");
  if (days < 7) return new Intl.DateTimeFormat(f.tag, { weekday: "long", timeZone: TZ }).format(new Date(iso));
  return f.date(iso);
}

/** Date divider in a thread: "আজ", "গতকাল" or the long date. */
export function dividerLabel(iso: string, f: Pick<Formatters, "date">, t: T, now = Date.now()): string {
  const days = daysBetween(dayKey(iso), dayKey(now));
  if (days <= 0) return t("entry.today");
  if (days === 1) return t("entry.yesterday");
  return f.date(iso, "long");
}

/** "০:১২" from milliseconds. */
export function duration(ms: number, num: (n: number) => string): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const s = total % 60;
  return `${num(Math.floor(total / 60))}:${s < 10 ? num(0) : ""}${num(s)}`;
}

export type MemberNames = (userId: string | null | undefined) => string;

/** Looks up a display name among the conversation's and the family's members. */
export function memberNames(...lists: Array<ReadonlyArray<ChatMember> | undefined>): MemberNames {
  const map = new Map<string, string>();
  for (const list of lists)
    for (const m of list ?? []) {
      const name = m.displayName ?? m.name;
      if (name && !map.has(m.userId)) map.set(m.userId, name);
    }
  return (id) => (id ? (map.get(id) ?? "") : "");
}

/** Family member rows (`GET …/members`) as chat members. */
export function toChatMembers(rows: ReadonlyArray<Record<string, unknown>> | undefined): ChatMember[] {
  return (rows ?? []).map((m) => ({
    userId: String(m.userId),
    name: typeof m.name === "string" ? m.name : null,
    displayName: typeof m.displayName === "string" ? m.displayName : null,
  }));
}

/** Owner form of a name: "দাদি" → "দাদির", "তানভীর" → "তানভীরের"; English "Dadi's". */
export function possessive(name: string, locale: "bn" | "en"): string {
  const n = name.trim();
  if (!n) return n;
  if (locale === "en") return /s$/i.test(n) ? `${n}'` : `${n}'s`;
  const last = n.charCodeAt(n.length - 1);
  // Ends in a vowel sign (া … ৌ) or an independent vowel (অ … ঔ): add "র"; after a consonant "ের".
  const vowel = (last >= 0x09be && last <= 0x09cc) || (last >= 0x0985 && last <= 0x0994);
  return `${n}${vowel ? "র" : "ের"}`;
}

export function durationMsOf(m: Pick<LastMessage, "media" | "meta">): number | null {
  const v = m.media?.durationMs ?? (m.meta as { durationMs?: unknown } | null | undefined)?.durationMs;
  return typeof v === "number" ? v : null;
}

function localizedFact(meta: Record<string, unknown> | null | undefined, key: string, f: Pick<Formatters, "name">) {
  const value = meta?.[key];
  const english = meta?.[key + "En"];
  const nameBn = typeof value === "string" ? value : "";
  return f.name({ nameBn, nameEn: typeof english === "string" ? english : nameBn });
}

/** What a system card says (FR-CHAT-05, FR-NUDGE-07); `null` when the card kind is unknown. */
export function cardText(
  meta: Record<string, unknown> | null | undefined,
  name: MemberNames,
  f: Pick<Formatters, "money" | "num" | "name">,
  t: T,
): string | null {
  const card = meta?.card;
  const s = (k: string) => (typeof meta?.[k] === "string" ? (meta[k] as string) : "");
  switch (card) {
    case "expense":
      return t("chat.cardExpense", {
        name: name(s("by")),
        category: localizedFact(meta, "category", f),
        amount: f.money(Number(meta?.amountPaisa ?? 0)),
      });
    case "nudge":
      return t("chat.cardBuzz", { from: name(s("from")), to: name(s("to")), phrase: localizedFact(meta, "phrase", f) });
    case "nudge_reply": {
      const reply = s("reply");
      const label = reply === "coming" || reply === "later" || reply === "call" ? t(`buzz.reply.${reply}`) : reply;
      return t("chat.cardReply", { name: name(s("from")), reply: label });
    }
    case "member_joined":
      return t("chat.cardJoined", { name: name(s("userId")) });
    case "call": {
      if (meta?.outcome === "completed")
        return t("chat.cardCallEnded", { d: duration(Number(meta.durationSec ?? 0) * 1000, f.num) });
      return t("chat.cardCallMissed");
    }
    default:
      return null;
  }
}

/** Preview line of a conversation row with its type (FR-CHAT-04). */
export function previewOf(
  last: LastMessage,
  opts: { group: boolean; meId: string | null; name: MemberNames },
  f: Pick<Formatters, "money" | "num" | "name">,
  t: T,
): { icon: "chat" | "mic" | "video" | "buzz" | "receipt"; text: string } {
  if (last.deletedAt) return { icon: "chat", text: t("chat.deleted") };
  const ms = durationMsOf(last);
  if (last.kind === "voice") {
    const label = t("chat.voice");
    return { icon: "mic", text: ms === null ? label : t("chat.withDuration", { label, d: duration(ms, f.num) }) };
  }
  if (last.kind === "video") {
    const label = t("chat.video");
    return { icon: "video", text: ms === null ? label : t("chat.withDuration", { label, d: duration(ms, f.num) }) };
  }
  if (last.kind === "system") {
    const meta = last.meta ?? {};
    if (meta.card === "nudge")
      return { icon: "buzz", text: t("chat.prevBuzz", { phrase: localizedFact(meta, "phrase", f) }) };
    if (meta.card === "expense")
      return {
        icon: "receipt",
        text: t("chat.prevExpense", {
          category: localizedFact(meta, "category", f),
          amount: f.money(Number(meta.amountPaisa ?? 0)),
        }),
      };
    const icon =
      meta.card === "nudge" || meta.card === "nudge_reply" ? "buzz" : meta.card === "call" ? "video" : "chat";
    return { icon, text: last.preview ?? last.body ?? cardText(meta, opts.name, f, t) ?? "" };
  }
  const text = last.preview ?? last.body ?? "";
  if (!opts.group || !last.senderId) return { icon: "chat", text };
  const who = last.senderId === opts.meId ? t("chat.you") : opts.name(last.senderId);
  return { icon: "chat", text: who ? t("chat.senderPreview", { name: who, text }) : text };
}
