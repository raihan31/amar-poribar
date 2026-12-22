"use client";

import "@/styles/buzz.css";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationPreferences } from "@amar-poribar/shared";
import { api } from "@/lib/api/client";
import { DEFAULT_NOTIFICATION_PREFS } from "@/lib/api/hooks/useNotificationPrefs";
import { qk } from "@/lib/api/queryKeys";
import { markNudgeSeen, replyNudge, type NudgeReply } from "@/lib/comms/nudges";
import { VIBRATION_PATTERNS, isQuietNow, stopVibration, vibrate } from "@/lib/comms/vibration";
import { useT } from "@/lib/i18n/useT";
import type { FrameOf } from "@/lib/realtime/protocol";
import { useRealtime } from "@/lib/realtime/useRealtime";
import { useSpeak } from "@/lib/speech/useSpeak";
import type { Member } from "@/lib/types";
import { useFamily } from "@/components/shell/useFamily";
import { Avatar } from "@/components/ui/Avatar";
import { Banner } from "@/components/ui/Banner";
import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icons";

export type NudgeFrame = FrameOf<"nudge">;

function senderOf(frame: NudgeFrame): { id: string; name: string | null } {
  return typeof frame.from === "string"
    ? { id: frame.from, name: null }
    : { id: frame.from.id, name: frame.from.name ?? null };
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** Local quiet-hours check (FR-NUDGE-06): the server flag wins; else the user's own preferences. */
async function quietNow(frame: NudgeFrame, loadPrefs: () => Promise<NotificationPreferences>): Promise<boolean> {
  if (frame.quiet) return true;
  const prefs = await loadPrefs().catch(() => DEFAULT_NOTIFICATION_PREFS);
  return isQuietNow(prefs);
}

/** Tab in the background: a persistent vibrating system notification (web push covers closed tabs, T-WEB-36). */
function notifyHidden(frame: NudgeFrame, body: string, quiet: boolean): void {
  if (typeof document === "undefined" || document.visibilityState !== "hidden") return;
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    const options: NotificationOptions & { vibrate?: number[] } = {
      body,
      tag: frame.nudgeId,
      requireInteraction: true,
      silent: quiet,
      ...(quiet ? {} : { vibrate: VIBRATION_PATTERNS[frame.intensity] }),
    };
    new Notification(frame.phrase, options);
  } catch {
    // Some browsers only allow notifications from a service worker; the overlay still waits in the tab.
  }
}

interface CardProps {
  frame: NudgeFrame;
  onDone: () => void;
}

function IncomingBuzzCard({ frame, onDone }: CardProps) {
  const t = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const { family } = useFamily();
  const { speak, stop } = useSpeak();
  const ref = useRef<HTMLDialogElement>(null);
  const [quiet, setQuiet] = useState(!!frame.quiet);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [still] = useState(prefersReducedMotion);
  const sender = senderOf(frame);

  const members = useQuery({
    queryKey: qk.family(family.id).members(),
    queryFn: () => api<Member[]>(`/v1/families/${family.id}/members`),
    enabled: !sender.name,
  });
  const member = members.data?.find((m) => m.userId === sender.id);
  const name = sender.name ?? member?.name ?? t("buzz.in.someone");
  const title = t("buzz.in.title", { name });

  // Vibrate and speak once per buzz, unless quiet hours apply.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const loadPrefs = () =>
      qc.fetchQuery({
        queryKey: qk.notificationPrefs(),
        queryFn: () => api<NotificationPreferences>("/v1/me/notification-preferences"),
        staleTime: 60_000,
      });
    void quietNow(frame, loadPrefs).then((q) => {
      setQuiet(q);
      notifyHidden(frame, title, q);
      if (q) return;
      vibrate(frame.intensity);
      speak(frame.phrase, { interrupt: true });
    });
    // Runs once per card; the card is keyed by nudge id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "seen" when the card is actually on screen (FR-NUDGE-04).
  useEffect(() => {
    let sent = false;
    const markSeen = () => {
      if (sent || document.visibilityState === "hidden") return;
      sent = true;
      void markNudgeSeen(frame.nudgeId).catch(() => {});
    };
    markSeen();
    document.addEventListener("visibilitychange", markSeen);
    return () => document.removeEventListener("visibilitychange", markSeen);
  }, [frame.nudgeId]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!el.open) {
      if (typeof el.showModal === "function") el.showModal();
      else el.setAttribute("open", "");
    }
    el.querySelector<HTMLElement>("button")?.focus();
    return () => {
      if (el.open && typeof el.close === "function") el.close();
    };
  }, []);

  const close = () => {
    stop();
    stopVibration();
    onDone();
  };

  async function reply(r: NudgeReply) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await replyNudge(frame.nudgeId, r);
      close();
      if (r === "call") router.push(`/call/new?to=${encodeURIComponent(sender.id)}`);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="buzz-in-title"
      aria-describedby="buzz-in-phrase"
      className="buzz-in"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className={cx("buzz-in-rings", !still && "buzz-in-rings--animate")} data-testid="buzz-rings">
        <span className="buzz-in-ring buzz-in-ring--outer" aria-hidden="true" />
        <span className="buzz-in-ring buzz-in-ring--inner" aria-hidden="true" />
        <span className="buzz-in-avatar">
          <Avatar name={name} size={128} />
        </span>
      </div>
      <h2 id="buzz-in-title" className="buzz-in-title">
        {title}
      </h2>
      <p id="buzz-in-phrase" className="buzz-in-phrase">
        {frame.phrase}
      </p>
      <p className="buzz-in-pill">
        <Icon name="speaker" size={24} />
        {quiet ? t("buzz.in.quiet") : t("buzz.in.speaking", { phrase: frame.phrase })}
      </p>
      <div className="buzz-in-spacer" />
      {failed && <Banner tone="danger">{t("buzz.failed")}</Banner>}
      <div className="buzz-in-actions">
        <button
          type="button"
          className="buzz-in-btn buzz-in-btn--coming"
          aria-busy={busy || undefined}
          onClick={() => void reply("coming")}
        >
          <Icon name="check" size={34} />
          {t("buzz.reply.coming")}
        </button>
        <div className="buzz-in-row">
          <button type="button" className="buzz-in-btn buzz-in-btn--outline" onClick={() => void reply("later")}>
            {t("buzz.reply.later")}
          </button>
          <button type="button" className="buzz-in-btn buzz-in-btn--outline" onClick={() => void reply("call")}>
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" />
            </svg>
            {t("buzz.reply.call")}
          </button>
        </div>
      </div>
    </dialog>
  );
}

/**
 * Screen 6: full-screen incoming buzz on every `nudge` frame (FR-NUDGE-02, -03). Mounted once in the
 * signed-in shell; several buzzes queue and show one after another.
 */
export function IncomingBuzz() {
  const { on } = useRealtime();
  const [queue, setQueue] = useState<NudgeFrame[]>([]);
  useEffect(() => on("nudge", (f) => setQueue((q) => (q.some((x) => x.nudgeId === f.nudgeId) ? q : [...q, f]))), [on]);
  const current = queue[0];
  if (!current) return null;
  return (
    <IncomingBuzzCard
      key={current.nudgeId}
      frame={current}
      onDone={() => setQueue((q) => q.filter((x) => x.nudgeId !== current.nudgeId))}
    />
  );
}
