"use client";

import "@/styles/call.css";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { qk } from "@/lib/api/queryKeys";
import { useT } from "@/lib/i18n/useT";
import { senderId, senderName, signalSender, type CallSignal } from "@/lib/rtc/signalling";
import { useRealtime } from "@/lib/realtime/useRealtime";
import type { Member } from "@/lib/types";
import { useFamily } from "@/components/shell/useFamily";
import { Avatar } from "@/components/ui/Avatar";
import { Icon } from "@/components/ui/icons";

export const RING_MS = 45_000;
export const RING_VIBRATION = [500, 300];
const RING_SOUND = "/sounds/ring.mp3";

type Phase = { kind: "ringing" | "missed"; frame: CallSignal };

/** Full-screen overlay on `call.invite`: 45 s ring, vibration `[500,300]` repeating, "ধরুন" / "রাখুন". */
export function IncomingCall() {
  const rt = useRealtime();
  const [phase, setPhase] = useState<Phase | null>(null);
  // A call already answered or ended elsewhere must not ring afterwards.
  const live = useRef<string | null>(null);

  useEffect(() => {
    const offInvite = rt.on("call.invite", (f) => {
      if (live.current) return; // busy: the server answers the caller
      live.current = f.callId;
      setPhase({ kind: "ringing", frame: f as CallSignal });
    });
    const dismiss = (f: { callId: string }) => {
      if (live.current === f.callId) {
        live.current = null;
        setPhase(null);
      }
    };
    const offCancel = rt.on("call.cancel", dismiss);
    const offEnd = rt.on("call.end", dismiss);
    return () => {
      offInvite();
      offCancel();
      offEnd();
    };
  }, [rt]);

  if (!phase) return null;
  return (
    <IncomingCallCard
      key={phase.frame.callId}
      frame={phase.frame}
      missed={phase.kind === "missed"}
      onMissed={() => setPhase((p) => (p ? { ...p, kind: "missed" } : p))}
      onDone={() => {
        live.current = null;
        setPhase(null);
      }}
    />
  );
}

interface CardProps {
  frame: CallSignal;
  missed: boolean;
  onMissed: () => void;
  onDone: () => void;
}

function IncomingCallCard({ frame, missed, onMissed, onDone }: CardProps) {
  const t = useT();
  const router = useRouter();
  const rt = useRealtime();
  const { family } = useFamily();
  const callerId = senderId(frame);
  const members = useQuery({
    queryKey: qk.family(family.id).members(),
    queryFn: () => api<Member[]>(`/v1/families/${family.id}/members`),
    enabled: !senderName(frame),
  });
  const name = senderName(frame) ?? members.data?.find((m) => m.userId === callerId)?.name ?? t("call.someone");

  // Ring: sound + repeating vibration until answered, declined or 45 s pass.
  useEffect(() => {
    if (missed) return;
    const audio = typeof Audio !== "undefined" ? new Audio(RING_SOUND) : null;
    if (audio) {
      audio.loop = true;
      void Promise.resolve(audio.play()).catch(() => {});
    }
    const buzz = () => navigator.vibrate?.(RING_VIBRATION);
    buzz();
    const vib = setInterval(buzz, RING_VIBRATION[0]! + RING_VIBRATION[1]!);
    const timeout = setTimeout(onMissed, RING_MS);
    return () => {
      clearInterval(vib);
      clearTimeout(timeout);
      navigator.vibrate?.(0);
      audio?.pause();
    };
    // Once per card; the card is keyed by call id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missed]);

  const signals = signalSender(rt);
  const accept = () => {
    onDone();
    router.push(`/call/${frame.callId}?from=${encodeURIComponent(callerId ?? "")}`);
  };
  const decline = () => {
    void signals.reject(frame.callId, callerId ?? undefined).catch(() => {});
    onDone();
  };

  return (
    <div role="alertdialog" aria-modal="true" aria-labelledby="call-in-title" className="call-in">
      <span className="call-in-avatar">
        <Avatar name={name} size={128} />
      </span>
      <h2 id="call-in-title" className="call-in-title">
        {missed ? t("call.missed") : t("call.incoming", { name })}
      </h2>
      {missed && <p className="call-in-sub">{name}</p>}
      <div className="call-in-spacer" />
      {missed ? (
        <button type="button" className="call-in-btn call-in-btn--decline" onClick={onDone}>
          {t("call.back")}
        </button>
      ) : (
        <div className="call-in-actions">
          <button type="button" className="call-in-btn call-in-btn--accept" onClick={accept}>
            <Icon name="video" size={34} />
            {t("call.accept")}
          </button>
          <button type="button" className="call-in-btn call-in-btn--decline" onClick={decline}>
            <Icon name="close" size={30} />
            {t("call.decline")}
          </button>
        </div>
      )}
    </div>
  );
}
