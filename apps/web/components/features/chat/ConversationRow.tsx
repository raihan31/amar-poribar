"use client";

import Link from "next/link";
import { latestOf, type Conversation } from "@/lib/api/hooks/useMessages";
import { previewOf, rowTime, type MemberNames } from "@/lib/chat/format";
import { useFormat } from "@/lib/i18n/format";
import { useI18n } from "@/lib/i18n/provider";
import { useT } from "@/lib/i18n/useT";
import { Avatar } from "../../ui/Avatar";
import { Icon } from "../../ui/icons";

/** Title of a conversation: the server's, else "সবাই" for the group or the other member's name. */
export function conversationTitle(c: Conversation, meId: string | null, name: MemberNames, everyone: string): string {
  if (c.title) return c.title;
  if (c.kind === "group") return everyone;
  const other = c.members?.find((m) => m.userId !== meId);
  return other ? name(other.userId) || other.displayName || "" : "";
}

export interface ConversationRowProps {
  conversation: Conversation;
  meId: string | null;
  name: MemberNames;
  now?: number;
}

/** One row of the কথা tab (F1): 52 px avatar, name, typed preview, time, red unread badge. */
export function ConversationRow({ conversation: c, meId, name, now }: ConversationRowProps) {
  const t = useT();
  const f = useFormat();
  const { locale } = useI18n();
  const title = conversationTitle(c, meId, name, t("chat.everyone"));
  const last = latestOf(c);
  const preview = last ? previewOf(last, { group: c.kind === "group", meId, name }, f, t) : null;
  const unread = c.unread ?? 0;
  return (
    <li>
      <Link href={`/chat/${encodeURIComponent(c.id)}`} className={`chat-row chat-row--${c.kind}`}>
        <Avatar name={title || "?"} size={52} />
        <span className="chat-row-main">
          <span className="chat-row-name">{title}</span>
          {preview && (
            <span className="chat-row-preview">
              <Icon name={preview.icon} size={20} />
              <span>{preview.text}</span>
            </span>
          )}
        </span>
        <span className="chat-row-side">
          {last && <span>{rowTime(last.createdAt, locale, f, t, now)}</span>}
          {unread > 0 && (
            <span className="chat-badge" role="img" aria-label={t("nav.unread", { n: f.num(unread) })}>
              <span aria-hidden="true">{f.num(unread)}</span>
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}
