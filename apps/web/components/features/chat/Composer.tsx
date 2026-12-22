"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useT } from "@/lib/i18n/useT";
import { Icon } from "../../ui/icons";

export const MAX_BODY = 2000;
/** A `typing` frame goes out at most this often while composing (T-WEB-33 step 5). */
export const TYPING_EVERY_MS = 3000;

export interface ComposerProps {
  conversationId: string;
  /** The other member of a 1:1 conversation; preselects the buzz recipient. */
  buzzTo?: string | null;
  onSend: (body: string) => void;
  onTyping?: () => void;
  disabled?: boolean;
}

/**
 * Bottom bar of the thread: amber buzz (56 px), text field "এখানে লিখুন…" (2,000 chars), and the
 * 64 px green mic, which becomes a send button once there is text.
 */
export function Composer({ conversationId, buzzTo, onSend, onTyping, disabled = false }: ComposerProps) {
  const t = useT();
  const [text, setText] = useState("");
  const lastTyping = useRef(0);
  const hasText = text.trim().length > 0;

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body || disabled) return;
    onSend(body.slice(0, MAX_BODY));
    setText("");
    lastTyping.current = 0;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
  };

  const change = (value: string) => {
    setText(value.slice(0, MAX_BODY));
    const now = Date.now();
    if (value.trim() && onTyping && now - lastTyping.current >= TYPING_EVERY_MS) {
      lastTyping.current = now;
      onTyping();
    }
  };

  const buzzHref = buzzTo ? `/buzz?to=${encodeURIComponent(buzzTo)}` : "/buzz";

  return (
    <form className="chat-composer" onSubmit={submit}>
      <Link href={buzzHref} className="chat-composer-buzz" aria-label={t("chat.buzz")}>
        <Icon name="buzz" size={28} />
      </Link>
      <textarea
        aria-label={t("chat.placeholder")}
        placeholder={t("chat.placeholder")}
        value={text}
        rows={1}
        maxLength={MAX_BODY}
        disabled={disabled}
        onChange={(e) => change(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {hasText ? (
        <button type="submit" className="chat-composer-send" aria-label={t("chat.send")} disabled={disabled}>
          <Icon name="play" size={30} />
        </button>
      ) : (
        <Link
          href={`/voice-note?cid=${encodeURIComponent(conversationId)}`}
          className="chat-composer-mic"
          aria-label={t("chat.voiceRecord")}
        >
          <Icon name="mic" size={30} />
        </Link>
      )}
    </form>
  );
}
