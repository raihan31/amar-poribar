"use client";

import "@/styles/notifications.css";
import Link from "next/link";
import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { InboxList } from "@/components/features/notifications/InboxList";
import { ListenAllButton } from "@/components/features/notifications/ListenAllButton";
import { BackHeader } from "@/components/shell/BackHeader";
import { useFamily } from "@/components/shell/useFamily";
import { Icon } from "@/components/ui/icons";
import { Spinner } from "@/components/ui/Spinner";
import { Toast } from "@/components/ui/Toast";
import { api } from "@/lib/api/client";
import { useInbox, type InboxItem } from "@/lib/api/hooks/useInbox";
import { useNotificationPrefs } from "@/lib/api/hooks/useNotificationPrefs";
import { qk } from "@/lib/api/queryKeys";
import { formatClock } from "@/lib/format/clock";
import { useFormat } from "@/lib/i18n/format";
import { useI18n } from "@/lib/i18n/provider";
import { useT } from "@/lib/i18n/useT";
import { useSpeak } from "@/lib/speech/useSpeak";

const inviteToken = (item: InboxItem): string | null =>
  typeof item.data.token === "string" && item.data.token !== "" ? item.data.token : null;

/** F3: every alert, invite and reminder in one list that can be heard (FR-NOTIF-04, FR-NOT-01..03, FR-BUD-02). */
export default function NotificationsPage() {
  const t = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const { locale } = useI18n();
  const { num } = useFormat();
  const { family, switchFamily } = useFamily();
  const { prefs } = useNotificationPrefs();
  const { speak } = useSpeak();
  const inbox = useInbox(family.id);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const clearFailed = useCallback(() => setFailed(false), []);

  const accept = async (item: InboxItem) => {
    const token = inviteToken(item);
    if (!token) return;
    setBusyId(item.id);
    setFailed(false);
    try {
      const res = await api<{ familyId: string }>(`/v1/invites/${encodeURIComponent(token)}/accept`, {
        method: "POST",
        body: {},
      });
      await inbox.remove(item.id).catch(() => undefined);
      await qc.invalidateQueries({ queryKey: qk.me() });
      switchFamily(res.familyId);
      router.push("/");
    } catch {
      setFailed(true);
    } finally {
      setBusyId(null);
    }
  };

  const decline = async (item: InboxItem) => {
    setBusyId(item.id);
    setFailed(false);
    try {
      await inbox.remove(item.id);
    } catch {
      setFailed(true);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <BackHeader title={t("inbox.title")} />
      <main className="inbox">
        <ListenAllButton items={inbox.items} />
        {inbox.isLoading ? (
          <Spinner label={t("common.loading")} />
        ) : (
          <InboxList
            items={inbox.items}
            onListen={(item) => speak(item.speechText, { interrupt: true })}
            onAccept={accept}
            onDecline={decline}
            busyId={busyId}
          />
        )}
        {inbox.hasMore && (
          <button
            type="button"
            className="inbox-more"
            disabled={inbox.loadingMore}
            onClick={() => void inbox.loadMore()}
          >
            {t("inbox.more")}
          </button>
        )}
        <Link href="/settings" className="inbox-reminder">
          <Icon name="clock" size={26} />
          {t("inbox.reminderAt", { time: formatClock(prefs.dailyReminderTime, locale, num) })}
        </Link>
      </main>
      {failed && <Toast message={t("inbox.failed")} onDone={clearFailed} />}
    </>
  );
}
