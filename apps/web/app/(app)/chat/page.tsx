"use client";

import "@/styles/chat.css";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef } from "react";
import { ConversationRow } from "@/components/features/chat/ConversationRow";
import { PageHeader } from "@/components/shell/PageHeader";
import { useFamily } from "@/components/shell/useFamily";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/icons";
import { Spinner } from "@/components/ui/Spinner";
import { useMembers } from "@/lib/api/hooks/useFamilyData";
import { useChatOutboxSync, useConversations, useOpenDirect } from "@/lib/api/hooks/useMessages";
import { memberNames, toChatMembers } from "@/lib/chat/format";
import { useT } from "@/lib/i18n/useT";

/** F1, the কথা tab: buzz and video buttons, then the group "সবাই" and the 1:1 conversations. */
export default function ChatListPage() {
  const t = useT();
  const router = useRouter();
  const { family, me } = useFamily();
  const meId = typeof me?.id === "string" ? me.id : null;
  const conversations = useConversations(family.id);
  const members = useMembers(family.id);
  const openDirect = useOpenDirect(family.id);
  useChatOutboxSync(family.id);

  const name = useMemo(
    () => memberNames(...(conversations.data ?? []).map((c) => c.members), toChatMembers(members.data)),
    [members.data, conversations.data],
  );

  // `/chat?to=<userId>` (e.g. from the family tab) opens or creates the 1:1 conversation.
  const opened = useRef(false);
  const { mutate } = openDirect;
  useEffect(() => {
    const to = new URLSearchParams(window.location.search).get("to");
    if (!to || opened.current) return;
    opened.current = true;
    mutate(to, { onSuccess: (r) => router.replace(`/chat/${encodeURIComponent(r.id)}`) });
  }, [mutate, router]);

  return (
    <main className="chat-list">
      <PageHeader title={t("nav.chat")} />
      <div className="chat-actions">
        <Link href="/buzz" className="chat-action chat-action--buzz">
          <Icon name="buzz" size={28} />
          {t("chat.buzz")}
        </Link>
        <Link href="/call/new" className="chat-action">
          <Icon name="video" size={28} />
          {t("chat.video")}
        </Link>
      </div>
      {conversations.isPending ? (
        <div className="chat-note">
          <Spinner label={t("common.loading")} />
        </div>
      ) : conversations.isError ? (
        <EmptyState icon="warning" title={t("chat.loadFailed")}>
          <Button onClick={() => void conversations.refetch()}>{t("net.retry")}</Button>
        </EmptyState>
      ) : conversations.data.length === 0 ? (
        <p className="chat-note">{t("chat.listEmpty")}</p>
      ) : (
        <ul className="chat-rows">
          {conversations.data.map((c) => (
            <ConversationRow key={c.id} conversation={c} meId={meId} name={name} />
          ))}
        </ul>
      )}
    </main>
  );
}
