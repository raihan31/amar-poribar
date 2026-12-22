"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ApiProblem } from "@/lib/api/errors";
import { useMembers } from "@/lib/api/hooks/useFamilyData";
import { mediaRow, storeSentMessage, useConversations } from "@/lib/api/hooks/useMessages";
import { memberNames, toChatMembers } from "@/lib/chat/format";
import { uuidv7 } from "@/lib/chat/outbox";
import { useT } from "@/lib/i18n/useT";
import { uploadMime } from "@/lib/media/mime";
import type { MediaKind, RecordedMedia, RecorderEnv } from "@/lib/media/recorder";
import { MediaTooLargeError, sendMediaNote, type UploadOptions } from "@/lib/media/upload";
import { BackHeader } from "../../shell/BackHeader";
import { useFamily } from "../../shell/useFamily";
import { conversationTitle } from "./ConversationRow";
import { MediaConsentNotice } from "./MediaConsentNotice";
import { VideoRecorder } from "./VideoRecorder";
import { VoiceRecorder } from "./VoiceRecorder";

export interface VoiceNoteScreenProps {
  /** Seams for tests. */
  env?: RecorderEnv;
  upload?: UploadOptions;
}

/**
 * Screen 4 (design `VoiceNote`, FR-VNOTE-01..04): record a voice note for `?cid=`, listen, send.
 * `?kind=video` records a video message instead (FR-VMSG-01). First use shows the storage notice.
 * After sending (or queueing while offline) the thread opens; a queued note shows "পাঠানো হচ্ছে".
 */
export function VoiceNoteScreen({ env, upload }: VoiceNoteScreenProps) {
  const t = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const params = useSearchParams();
  const cid = params.get("cid") ?? "";
  const kind: MediaKind = params.get("kind") === "video" ? "video" : "voice";
  const { family, me } = useFamily();
  const meId = typeof me?.id === "string" ? me.id : null;
  const conversations = useConversations(family.id);
  const members = useMembers(family.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const conversation = conversations.data?.find((c) => c.id === cid);
  const name = useMemo(
    () => memberNames(conversation?.members, toChatMembers(members.data)),
    [conversation, members.data],
  );
  const to = conversation ? conversationTitle(conversation, meId, name, t("chat.everyone")) : t("chat.everyone");
  const back = useCallback(() => router.replace(cid ? `/chat/${encodeURIComponent(cid)}` : "/chat"), [router, cid]);

  const send = async (media: RecordedMedia, thumb: Blob | null = null) => {
    if (!cid) return;
    setBusy(true);
    setError(null);
    const note = {
      id: uuidv7(),
      familyId: family.id,
      conversationId: cid,
      senderId: meId,
      kind,
      blob: media.blob,
      mime: uploadMime(media.mime),
      durationMs: media.durationMs,
      thumb,
    };
    try {
      const res = await sendMediaNote(note, upload);
      if (res.status === "sent") storeSentMessage(qc, family.id, mediaRow(note, res.row));
      back();
    } catch (e) {
      const tooLarge = e instanceof MediaTooLargeError || (e instanceof ApiProblem && e.code === "media_too_large");
      setError(t(tooLarge ? "media.tooLarge" : "media.uploadFailed"));
      setBusy(false);
    }
  };

  return (
    <main className="media-page">
      <BackHeader title={t(kind === "video" ? "media.videoTitle" : "media.voiceTitle")} />
      <p className="media-sub">{t(kind === "video" ? "media.subVideo" : "media.subVoice", { to })}</p>
      <MediaConsentNotice>
        {kind === "video" ? (
          <VideoRecorder
            env={env}
            busy={busy}
            error={error}
            onDiscard={back}
            onSend={(m, thumb) => void send(m, thumb)}
          />
        ) : (
          <VoiceRecorder env={env} busy={busy} error={error} onDiscard={back} onSend={(m) => void send(m)} />
        )}
      </MediaConsentNotice>
    </main>
  );
}
