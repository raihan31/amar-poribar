"use client";

import "@/styles/chat.css";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Composer } from "@/components/features/chat/Composer";
import { conversationTitle } from "@/components/features/chat/ConversationRow";
import { MessageBubble } from "@/components/features/chat/MessageBubble";
import { SystemCard } from "@/components/features/chat/SystemCard";
import { TypingLine } from "@/components/features/chat/TypingLine";
import { useFamily } from "@/components/shell/useFamily";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { Icon } from "@/components/ui/icons";
import { Spinner } from "@/components/ui/Spinner";
import { Toast } from "@/components/ui/Toast";
import { useMembers } from "@/lib/api/hooks/useFamilyData";
import {
  canDelete,
  useChatOutboxSync,
  useChatSender,
  useConversations,
  useDeleteMessage,
  useMarkRead,
  useMessages,
} from "@/lib/api/hooks/useMessages";
import { useNotificationPrefs } from "@/lib/api/hooks/useNotificationPrefs";
import { dayKey, dividerLabel, memberNames, messageTime, toChatMembers } from "@/lib/chat/format";
import { useFormat } from "@/lib/i18n/format";
import { useI18n } from "@/lib/i18n/provider";
import { useT } from "@/lib/i18n/useT";
import { useRealtime } from "@/lib/realtime/useRealtime";
import { useSpeak } from "@/lib/speech/useSpeak";

/** Someone stops "typing" this long after their last `typing` frame. */
const TYPING_TTL_MS = 5000;

/** Screen 3: one conversation with bubbles, system cards, receipts, typing and the composer. */
export default function ChatThreadPage() {
  const t = useT();
  const f = useFormat();
  const router = useRouter();
  const { locale, simple } = useI18n();
  const { conversationId: cid } = useParams<{ conversationId: string }>();
  const { family, me } = useFamily();
  const meId = typeof me?.id === "string" ? me.id : null;
  const realtime = useRealtime();
  const { speak } = useSpeak();

  const conversations = useConversations(family.id);
  const members = useMembers(family.id);
  const thread = useMessages(family.id, cid);
  const prefs = useNotificationPrefs();
  const del = useDeleteMessage(family.id, cid);
  const [toast, setToast] = useState<string | null>(null);
  useChatOutboxSync(family.id);
  useMarkRead(family.id, cid, thread.messages, meId);

  const conversation = conversations.data?.find((c) => c.id === cid);
  const name = useMemo(
    () => memberNames(conversation?.members, toChatMembers(members.data)),
    [members.data, conversation],
  );
  const title = conversation ? conversationTitle(conversation, meId, name, t("chat.everyone")) : "";
  const others = (conversation?.members ?? []).filter((m) => m.userId !== meId);
  const membersLine = others
    .map((m) => name(m.userId))
    .filter(Boolean)
    .join(", ");
  const direct = conversation?.kind === "direct" ? (others[0]?.userId ?? null) : null;
  const presenceHidden = prefs.prefs.hidePresence === true;

  // Typing frames from others in this conversation (FR-CHAT-09).
  const [typing, setTyping] = useState<Record<string, number>>({});
  useEffect(
    () =>
      realtime.on("typing", (frame) => {
        if (frame.conversationId !== cid || frame.userId === meId) return;
        setTyping((prev) => ({ ...prev, [frame.userId]: Date.now() + TYPING_TTL_MS }));
      }),
    [realtime, cid, meId],
  );
  useEffect(() => {
    const ids = Object.keys(typing);
    if (ids.length === 0) return;
    const next = Math.min(...Object.values(typing)) - Date.now();
    const timer = setTimeout(
      () => setTyping((prev) => Object.fromEntries(Object.entries(prev).filter(([, until]) => until > Date.now()))),
      Math.max(0, next),
    );
    return () => clearTimeout(timer);
  }, [typing]);
  const typingNames = Object.keys(typing).map(name).filter(Boolean);

  const sendTyping = useCallback(() => {
    if (presenceHidden) return;
    realtime.send({ t: "typing", conversationId: cid }).catch(() => {});
  }, [realtime, cid, presenceHidden]);

  const sender = useChatSender(family.id);
  const send = useCallback((body: string) => void sender.send(cid, body, meId), [sender, cid, meId]);

  // Simple mode reads new incoming text aloud (FR-CHAT-08); history already on screen is not read.
  const heard = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (thread.isPending) return;
    if (!heard.current) {
      heard.current = new Set(thread.messages.map((m) => m.id));
      return;
    }
    for (const m of thread.messages) {
      if (heard.current.has(m.id)) continue;
      heard.current.add(m.id);
      if (simple && m.senderId !== meId && m.kind === "text" && m.body && !m.deletedAt) speak(m.body);
    }
  }, [thread.messages, thread.isPending, simple, meId, speak]);

  // Keep the newest message in view.
  const end = useRef<HTMLDivElement>(null);
  const count = thread.messages.length;
  const newestId = thread.messages[count - 1]?.id;
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [newestId]);

  // Scrolling to the top loads older messages ("আগের কথা দেখুন" does the same).
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = thread;
  useEffect(() => {
    const onScroll = () => {
      if (window.scrollY <= 0 && hasNextPage && !isFetchingNextPage) void fetchNextPage();
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  // "Now" for date dividers and the 24 h delete window; refreshed every minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const rows = useMemo(
    () =>
      thread.messages.map((m, i) => {
        const prev = thread.messages[i - 1];
        const fresh = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
        return { m, divider: fresh ? dividerLabel(m.createdAt, f, t, now) : null };
      }),
    [thread.messages, f, t, now],
  );

  return (
    <main className="chat-thread">
      <header className="chat-head">
        <IconButton icon="back" label={t("nav.back")} onClick={() => router.back()} />
        <div className="chat-head-text">
          <h1>{title}</h1>
          {membersLine && <div className="chat-head-members">{membersLine}</div>}
        </div>
        <Link
          href={direct ? `/call/new?to=${encodeURIComponent(direct)}` : `/call/new?cid=${encodeURIComponent(cid)}`}
          className="chat-video"
          aria-label={t("chat.videoCall")}
        >
          <Icon name="video" size={28} />
        </Link>
      </header>

      {thread.isPending ? (
        <div className="chat-note">
          <Spinner label={t("common.loading")} />
        </div>
      ) : thread.isError ? (
        <EmptyState icon="warning" title={t("chat.loadFailed")}>
          <Button onClick={() => void thread.refetch()}>{t("net.retry")}</Button>
        </EmptyState>
      ) : (
        <ol className="chat-messages" aria-label={title}>
          {hasNextPage && (
            <li className="chat-older-item">
              <button
                type="button"
                className="chat-older"
                disabled={isFetchingNextPage}
                onClick={() => void fetchNextPage()}
              >
                {t("chat.older")}
              </button>
            </li>
          )}
          {count === 0 && <li className="chat-note">{t("chat.empty")}</li>}
          {rows.map(({ m, divider }) => {
            const mine = !!meId && m.senderId === meId;
            return (
              <Fragment key={m.clientId ?? m.id}>
                {divider && (
                  <li className="chat-divider">
                    <span role="separator">{divider}</span>
                  </li>
                )}
                <li className={m.kind === "system" ? "chat-card-item" : "chat-item"}>
                  {m.kind === "system" ? (
                    <SystemCard message={m} name={name} />
                  ) : (
                    <MessageBubble
                      message={m}
                      mine={mine}
                      senderName={mine ? "" : name(m.senderId)}
                      time={messageTime(m.createdAt, locale, f)}
                      onSpeak={(text) => speak(text, { interrupt: true })}
                      onRetry={() => sender.retry(m.id)}
                      onDelete={
                        canDelete(m, meId, now)
                          ? () => del.mutate(m.id, { onError: () => setToast(t("chat.deleteFailed")) })
                          : undefined
                      }
                    />
                  )}
                </li>
              </Fragment>
            );
          })}
        </ol>
      )}
      <div ref={end} />
      <TypingLine names={typingNames} hidden={presenceHidden} />
      <Composer conversationId={cid} buzzTo={direct} onSend={send} onTyping={sendTyping} />
      {toast && <Toast message={toast} onDone={() => setToast(null)} />}
    </main>
  );
}
