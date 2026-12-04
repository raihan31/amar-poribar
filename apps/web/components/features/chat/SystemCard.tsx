"use client";

import Link from "next/link";
import type { ChatMessage } from "@/lib/api/hooks/useMessages";
import { cardText, type MemberNames } from "@/lib/chat/format";
import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";
import { Icon, type IconName } from "../../ui/icons";

const ICON: Record<string, IconName> = {
  nudge: "buzz",
  nudge_reply: "buzz",
  expense: "receipt",
  call: "video",
  member_joined: "family",
};

/**
 * Centred pill for a system message (FR-CHAT-05, FR-NUDGE-07). The server decides which cards exist
 * (none for private expenses, AC-19); this renders whatever arrives. Expense cards open the transaction.
 */
export function SystemCard({ message, name }: { message: ChatMessage; name: MemberNames }) {
  const t = useT();
  const f = useFormat();
  const meta = message.meta ?? {};
  const card = typeof meta.card === "string" ? meta.card : "other";
  const text = cardText(meta, name, f, t) ?? message.body ?? "";
  const content = (
    <>
      <Icon name={ICON[card] ?? "info"} size={22} aria-hidden="true" />
      <span>{text}</span>
    </>
  );
  const className = `chat-card chat-card--${card}`;
  const txnId = card === "expense" && typeof meta.transactionId === "string" ? meta.transactionId : null;
  if (txnId)
    return (
      <Link href={`/txn/${encodeURIComponent(txnId)}`} className={className}>
        {content}
      </Link>
    );
  return <div className={className}>{content}</div>;
}
