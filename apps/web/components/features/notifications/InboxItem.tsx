"use client";

import { Icon, type IconName } from "@/components/ui/icons";
import { cx } from "@/components/ui/cx";
import type { InboxItem as Item } from "@/lib/api/hooks/useInbox";
import { useFormat } from "@/lib/i18n/format";
import { useT, type TKey } from "@/lib/i18n/useT";

type Tone = "amber" | "green" | "blue" | "purple" | "neutral";

interface KindMeta {
  label: TKey;
  icon: IconName;
  tone: Tone;
}

const OTHER: KindMeta = { label: "inbox.kind.other", icon: "info", tone: "neutral" };

/** Tile colour, icon and word per inbox kind (Notifications.dc.html). */
const KINDS: Partial<Record<Item["kind"], KindMeta>> = {
  budget_threshold: { label: "inbox.kind.budget", icon: "warning", tone: "amber" },
  invite: { label: "inbox.kind.invite", icon: "family", tone: "green" },
  daily_reminder: { label: "inbox.kind.daily", icon: "clock", tone: "blue" },
  bill_due: { label: "inbox.kind.bill", icon: "home", tone: "purple" },
  nudge: { label: "inbox.kind.nudge", icon: "buzz", tone: "amber" },
  message: { label: "inbox.kind.message", icon: "chat", tone: "green" },
  call_missed: { label: "inbox.kind.call", icon: "video", tone: "neutral" },
  call_incoming: { label: "inbox.kind.call", icon: "video", tone: "neutral" },
};

export const kindMeta = (kind: Item["kind"]): KindMeta => KINDS[kind] ?? OTHER;

export interface InboxItemProps {
  item: Item;
  onListen: (item: Item) => void;
  onAccept?: (item: Item) => void;
  onDecline?: (item: Item) => void;
  /** An invite action is in flight. */
  busy?: boolean;
}

/** One inbox row: 48 px kind tile, kind word, title and body, time, 48 px listen button; invites get join/decline. */
export function InboxItem({ item, onListen, onAccept, onDecline, busy }: InboxItemProps) {
  const t = useT();
  const { relative } = useFormat();
  const meta = kindMeta(item.kind);
  const unread = item.readAt === null;
  return (
    <li className={cx("inbox-item", unread && "inbox-item--unread")} data-unread={unread ? "1" : undefined}>
      <span className={`inbox-tile inbox-tile--${meta.tone}`}>
        <Icon name={meta.icon} size={28} />
      </span>
      <div className="inbox-item__text">
        <span className={`inbox-kind inbox-kind--${meta.tone}`}>{t(meta.label)}</span>
        <strong className="inbox-title">{item.title}</strong>
        {item.body && item.body !== item.title && <span className="inbox-body">{item.body}</span>}
        <time className="inbox-time" dateTime={item.createdAt}>
          {relative(item.createdAt)}
        </time>
        {item.kind === "invite" && (
          <div className="inbox-actions">
            <button
              type="button"
              className="inbox-join"
              disabled={busy}
              aria-busy={busy || undefined}
              onClick={() => onAccept?.(item)}
            >
              <Icon name="check" size={20} />
              {t("inbox.join")}
            </button>
            <button type="button" className="inbox-decline" disabled={busy} onClick={() => onDecline?.(item)}>
              {t("inbox.decline")}
            </button>
          </div>
        )}
      </div>
      <button type="button" className="inbox-listen" aria-label={t("inbox.listen")} onClick={() => onListen(item)}>
        <Icon name="speaker" size={24} />
      </button>
    </li>
  );
}
