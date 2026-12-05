"use client";

import { useState, type ReactNode } from "react";
import type { ChatMessage } from "@/lib/api/hooks/useMessages";
import { duration, durationMsOf } from "@/lib/chat/format";
import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";
import { Avatar } from "../../ui/Avatar";
import { IconButton } from "../../ui/IconButton";
import { ReceiptTicks, receiptState } from "./ReceiptTicks";
import { VideoBubble } from "./VideoBubble";
import { VoicePlayer } from "./VoicePlayer";

export interface MessageBubbleProps {
  message: ChatMessage;
  mine: boolean;
  /** Sender's name; shown with an avatar on other people's messages. */
  senderName: string;
  /** Clock time, e.g. "সন্ধ্যা ৬:০৫". */
  time: string;
  onSpeak?: (text: string) => void;
  /** Present when the message may still be deleted (own, within 24 h). */
  onDelete?: () => void;
  onRetry?: () => void;
}

/**
 * One chat message (design `Chat`): others white on the left with avatar and name, mine green on the
 * right with receipt words. Text messages have "শুনুন"; voice notes play in place (`VoicePlayer`),
 * video messages open full screen (`VideoBubble`); deleted ones show "মুছে ফেলা হয়েছে".
 */
export function MessageBubble({ message, mine, senderName, time, onSpeak, onDelete, onRetry }: MessageBubbleProps) {
  const t = useT();
  const { num } = useFormat();
  const [menu, setMenu] = useState(false);
  const deleted = !!message.deletedAt;
  const text = message.body ?? "";
  const ms = durationMsOf(message);

  let body: ReactNode;
  if (deleted) body = <p className="chat-body chat-body--deleted">{t("chat.deleted")}</p>;
  else if (message.kind === "voice" && (message.media?.id || message.localBlob))
    body = <VoicePlayer message={message} mine={mine} senderName={senderName} />;
  else if (message.kind === "video" && (message.media?.id || message.localBlob))
    body = <VideoBubble message={message} mine={mine} senderName={senderName} />;
  else if (message.kind === "voice" || message.kind === "video") {
    // No media object (e.g. expired): only the kind and length.
    const label = t(message.kind === "voice" ? "chat.voice" : "chat.video");
    body = <p className="chat-body">{ms === null ? label : t("chat.withDuration", { label, d: duration(ms, num) })}</p>;
  } else body = <p className="chat-body">{text}</p>;

  const canSpeak = !deleted && message.kind === "text" && text.length > 0 && !!onSpeak;

  return (
    <div className={mine ? "chat-msg chat-msg--mine" : "chat-msg"} data-testid="chat-message">
      {!mine && <Avatar name={senderName || "?"} size={36} />}
      <div className={message.kind === "video" && !deleted ? "chat-bubble chat-bubble--video" : "chat-bubble"}>
        {!mine && senderName && <div className="chat-sender">{senderName}</div>}
        {body}
        <div className="chat-meta">
          <span>{time}</span>
          {mine && !deleted && (
            <>
              <span aria-hidden="true">·</span>
              <ReceiptTicks state={receiptState(message)} onRetry={onRetry} />
            </>
          )}
          {canSpeak && <IconButton icon="speaker" label={t("chat.listen")} onClick={() => onSpeak(text)} />}
          {onDelete && !deleted && (
            <IconButton icon="list" label={t("chat.more")} aria-expanded={menu} onClick={() => setMenu((v) => !v)} />
          )}
        </div>
      </div>
      {menu && onDelete && !deleted && (
        <div className="chat-menu">
          <button
            type="button"
            onClick={() => {
              setMenu(false);
              onDelete();
            }}
          >
            {t("chat.delete")}
          </button>
        </div>
      )}
    </div>
  );
}
