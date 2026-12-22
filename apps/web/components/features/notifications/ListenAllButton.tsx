"use client";

import { Icon } from "@/components/ui/icons";
import type { InboxItem } from "@/lib/api/hooks/useInbox";
import { useT } from "@/lib/i18n/useT";
import { useSpeak } from "@/lib/speech/useSpeak";
import { orderInbox } from "./InboxList";

/** Texts "সব শুনুন" reads: the unread items in list order; with nothing unread, every item. */
export function listenAllTexts(items: InboxItem[]): string[] {
  const unread = items.filter((i) => i.readAt === null);
  return orderInbox(unread.length > 0 ? unread : items)
    .map((i) => i.speechText)
    .filter((s) => s.trim() !== "");
}

/** Green 60 px pill: queues every item's `speechText` on the shared speech queue, one after another. */
export function ListenAllButton({ items }: { items: InboxItem[] }) {
  const t = useT();
  const { speak, stop } = useSpeak();
  const texts = listenAllTexts(items);
  return (
    <button
      type="button"
      className="inbox-listen-all"
      disabled={texts.length === 0}
      onClick={() => {
        stop();
        texts.forEach((text) => speak(text));
      }}
    >
      <Icon name="speaker" size={28} />
      {t("inbox.listenAll")}
    </button>
  );
}
