"use client";

import type { ChatMessage } from "@/lib/api/hooks/useMessages";
import { useT } from "@/lib/i18n/useT";

export type ReceiptState = "sending" | "failed" | "sent" | "delivered" | "read";

/** State of an own message: outbox first, then server receipts (FR-CHAT-03, FR-CHAT-06). */
export function receiptState(m: ChatMessage & { delivered?: boolean }): ReceiptState {
  if (m.status) return m.status;
  if ((m.receipts?.length ?? 0) > 0 || (m.readBy?.length ?? 0) > 0) return "read";
  return m.delivered === false ? "sent" : "delivered";
}

const WORD = {
  sending: "chat.sending",
  failed: "chat.failed",
  sent: "chat.sent",
  delivered: "chat.delivered",
  read: "chat.read",
} as const;

const TICKS: Record<ReceiptState, string> = { sending: "", failed: "", sent: "✓", delivered: "✓✓", read: "✓✓" };

/** Receipt words with ticks ("পৌঁছেছে ✓✓", "পড়েছে ✓✓"); a failed send is a retry button. */
export function ReceiptTicks({ state, onRetry }: { state: ReceiptState; onRetry?: () => void }) {
  const t = useT();
  if (state === "failed")
    return (
      <button type="button" className="chat-retry" onClick={onRetry}>
        {t(WORD.failed)}
      </button>
    );
  return (
    <span className={`chat-receipt chat-receipt--${state}`}>
      {t(WORD[state])}
      {TICKS[state] && <span aria-hidden="true"> {TICKS[state]}</span>}
    </span>
  );
}
