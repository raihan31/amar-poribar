"use client";

import { EmptyState } from "@/components/ui/EmptyState";
import type { InboxItem as Item } from "@/lib/api/hooks/useInbox";
import { useT } from "@/lib/i18n/useT";
import { InboxItem } from "./InboxItem";

/** Unread first, then read; each group keeps the server's newest-first order (stable sort). */
export function orderInbox(items: Item[]): Item[] {
  return [...items.filter((i) => i.readAt === null), ...items.filter((i) => i.readAt !== null)];
}

export interface InboxListProps {
  items: Item[];
  onListen: (item: Item) => void;
  onAccept?: (item: Item) => void;
  onDecline?: (item: Item) => void;
  /** Id of the invite whose action is in flight. */
  busyId?: string | null;
}

/** The F3 list, or "কোনো নতুন খবর নেই।" when there is nothing. */
export function InboxList({ items, onListen, onAccept, onDecline, busyId }: InboxListProps) {
  const t = useT();
  if (items.length === 0) return <EmptyState icon="info" title={t("inbox.empty")} />;
  return (
    <ul className="inbox-list" aria-label={t("inbox.title")}>
      {orderInbox(items).map((item) => (
        <InboxItem
          key={item.id}
          item={item}
          onListen={onListen}
          onAccept={onAccept}
          onDecline={onDecline}
          busy={busyId === item.id}
        />
      ))}
    </ul>
  );
}
