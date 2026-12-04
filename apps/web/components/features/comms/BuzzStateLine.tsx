"use client";

import { useT, type TKey } from "@/lib/i18n/useT";
import type { NudgeState } from "@/lib/comms/nudges";

const STATE_KEY: Record<Exclude<NudgeState, "replied">, TKey> = {
  sent: "buzz.state.sent",
  delivered: "buzz.state.delivered",
  seen: "buzz.state.seen",
};
const REPLY_KEY: Record<string, TKey> = {
  coming: "buzz.reply.coming",
  later: "buzz.reply.later",
  call: "buzz.state.call",
};

/** The word for a buzz state: "পাঠানো হয়েছে", "পৌঁছেছে", "দেখেছে", or the reply ("আসছি"…). */
export function buzzStateWord(t: (k: TKey) => string, state: NudgeState, reply?: string | null): string {
  if (state === "replied") return reply && REPLY_KEY[reply] ? t(REPLY_KEY[reply]) : t("buzz.state.seen");
  return t(STATE_KEY[state]);
}

export interface BuzzStateLineProps {
  state: NudgeState;
  reply?: string | null;
  /** Recipient name; shown before the word when the card is about several people. */
  name?: string;
}

/** Delivery line under the sender's buzz card (FR-NUDGE-04), always a word, never only ticks. */
export function BuzzStateLine({ state, reply, name }: BuzzStateLineProps) {
  const t = useT();
  const word = buzzStateWord(t, state, reply);
  return (
    <p className={`buzz-state buzz-state--${state}`} data-state={state}>
      {name ? t("buzz.stateLine", { name, state: word }) : word}
    </p>
  );
}
