"use client";

import "@/styles/call.css";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { qk } from "@/lib/api/queryKeys";
import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";
import { useCall } from "@/lib/rtc/useCall";
import type { Member } from "@/lib/types";
import { useFamily } from "@/components/shell/useFamily";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { CallControls } from "./CallControls";
import { ParticipantTile } from "./ParticipantTile";
import { PermissionHelp } from "./PermissionHelp";
import { QualityLabel } from "./QualityLabel";

export interface CallScreenProps {
  callId: string;
  invite?: string[];
  from?: string;
  audioOnly?: boolean;
  onAudioOnly: () => void;
  onRetry: () => void;
}

/** Screen 5, dark `#14110D`: header, 430 px remote tile with a 96×128 self view, joiner chips, controls. */
export function CallScreen({ callId, invite, from, audioOnly = false, onAudioOnly, onRetry }: CallScreenProps) {
  const t = useT();
  const router = useRouter();
  const { num } = useFormat();
  const { family, me } = useFamily();
  const call = useCall({ callId, myId: typeof me?.id === "string" ? me.id : "me", invite, from, audioOnly });
  const members = useQuery({
    queryKey: qk.family(family.id).members(),
    queryFn: () => api<Member[]>(`/v1/families/${family.id}/members`),
  });
  const nameOf = (id: string) => members.data?.find((m) => m.userId === id)?.name ?? t("call.someone");
  const leave = () => router.push("/chat");

  if (call.status === "denied") return <PermissionHelp onAudioOnly={onAudioOnly} onRetry={onRetry} />;

  if (call.status === "busy" || call.status === "full" || call.status === "failed" || call.status === "ended") {
    const buzzTo = call.busyUser ?? invite?.[0] ?? from;
    const title =
      call.status === "busy"
        ? t("call.busy")
        : call.status === "full"
          ? t("call.full")
          : call.status === "failed"
            ? t("call.failed")
            : t("call.ended");
    return (
      <main className="call call--done">
        <h1 role="status">{title}</h1>
        {call.status === "busy" && buzzTo && (
          <Link className="ui-btn ui-btn--buzz call-done-btn" href={`/buzz?to=${encodeURIComponent(buzzTo)}`}>
            {t("call.buzzInstead")}
          </Link>
        )}
        <Button variant="secondary" size="xl" onClick={leave}>
          {t("call.back")}
        </Button>
      </main>
    );
  }

  const [firstId] = Object.keys(call.remotes).length ? Object.keys(call.remotes) : [from ?? invite?.[0] ?? ""];
  const remoteIds = Object.keys(call.remotes);
  const title = firstId ? nameOf(firstId) : t("call.connecting");
  const mm = String(Math.floor(call.elapsedSec / 60)).padStart(2, "0");
  const ss = String(call.elapsedSec % 60).padStart(2, "0");
  const elapsed =
    call.status === "connected"
      ? `${num(Number(mm)).padStart(2, num(0))}:${num(Number(ss)).padStart(2, num(0))}`
      : t("call.connecting");
  const hasCamera = (call.localStream?.getVideoTracks().length ?? 0) > 0;

  return (
    <main className="call" aria-label={t("chat.videoCall")}>
      <header className="call-header">
        <div>
          <h1 className="call-name">{title}</h1>
          <p className="call-time">{elapsed}</p>
        </div>
        <QualityLabel quality={call.quality} />
      </header>

      <div className="call-stage">
        {remoteIds.length === 0 ? (
          <ParticipantTile name={title} />
        ) : (
          <div className={`call-grid call-grid--${Math.min(remoteIds.length, 3)}`}>
            {remoteIds.map((id) => (
              <ParticipantTile key={id} name={nameOf(id)} stream={call.remotes[id]} videoOn={call.mode !== "audio"} />
            ))}
          </div>
        )}
        <ParticipantTile self name={t("call.you")} stream={call.localStream} videoOn={call.camOn} />
        {call.mode === "audio" && (
          <p className="call-audio-only" role="status">
            {t("call.audioOnly")}
          </p>
        )}
      </div>

      <ul className="call-chips">
        {call.joiners.map((j) => (
          <li key={j.id} className="call-chip">
            <Avatar name={nameOf(j.id)} size={36} />
            <span>
              {j.status === "joined"
                ? t("call.joined", { name: nameOf(j.id) })
                : t("call.joining", { name: nameOf(j.id) })}
            </span>
          </li>
        ))}
      </ul>

      <CallControls
        micOn={call.micOn}
        camOn={call.camOn}
        canCamera={hasCamera}
        onMic={call.toggleMic}
        onCamera={call.toggleCam}
        onEnd={call.end}
      />
    </main>
  );
}
