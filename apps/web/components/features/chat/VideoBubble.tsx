"use client";

import { useEffect, useRef, useState } from "react";
import type { ChatMessage } from "@/lib/api/hooks/useMessages";
import { duration, durationMsOf, possessive } from "@/lib/chat/format";
import { useFormat } from "@/lib/i18n/format";
import { useI18n } from "@/lib/i18n/provider";
import { useT } from "@/lib/i18n/useT";
import { blobUrl, claimPlayback, forgetMediaUrl, mediaUrl, revokeBlobUrl } from "@/lib/media/useMediaPlayer";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/icons";

export interface VideoBubbleProps {
  message: ChatMessage;
  mine: boolean;
  senderName: string;
}

/**
 * Video message bubble (design `Chat`, FR-VMSG-01): a 190×124 poster with a play icon and
 * "তানভীরের ভিডিও · ০:২৪"; opens a full-screen `<video controls playsinline>`.
 */
export function VideoBubble({ message, mine, senderName }: VideoBubbleProps) {
  const t = useT();
  const { num } = useFormat();
  const { locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [src, setSrc] = useState<string | null>(null);
  const [poster, setPoster] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const mediaId = message.media?.id ?? null;
  const thumbId = typeof message.meta?.thumbMediaId === "string" ? message.meta.thumbMediaId : null;
  const ms = durationMsOf(message);

  // Poster from the thumbnail object, when the message has one.
  useEffect(() => {
    if (!thumbId) return;
    let live = true;
    mediaUrl(thumbId)
      .then((u) => live && setPoster(u))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [thumbId]);

  // A local recording (still uploading) plays from memory.
  const local = useRef<string | null>(null);
  useEffect(
    () => () => {
      revokeBlobUrl(local.current);
    },
    [],
  );

  const play = async () => {
    setError(false);
    try {
      let url: string | null = null;
      if (message.localBlob) url = local.current ??= blobUrl(message.localBlob);
      else if (mediaId) url = await mediaUrl(mediaId);
      if (!url) throw new Error("no source");
      setSrc(url);
      setOpen(true);
    } catch {
      setError(true);
    }
  };

  useEffect(() => {
    if (open && video.current) claimPlayback(video.current);
  }, [open, src]);

  const who = mine || !senderName ? t("media.yours") : possessive(senderName, locale);
  const label = t("media.videoOf", { name: who });
  const text = ms === null ? label : t("chat.withDuration", { label, d: duration(ms, num) });

  return (
    <>
      <button
        type="button"
        className="video-bubble"
        onClick={() => void play()}
        style={poster ? { backgroundImage: `url(${JSON.stringify(poster)})` } : undefined}
      >
        <span className="video-bubble-play" aria-hidden="true">
          <Icon name="play" size={26} />
        </span>
        <span className="video-bubble-label">{text}</span>
      </button>
      {error && (
        <div className="voice-error" role="alert">
          {t("media.playFailed")}
        </div>
      )}
      <Dialog
        open={open}
        onClose={() => {
          video.current?.pause();
          setOpen(false);
        }}
        title={text}
        closeLabel={t("media.close")}
        className="video-dialog"
      >
        {open && src && (
          // Family video messages carry no caption track.
          // eslint-disable-next-line jsx-a11y/media-has-caption
          <video
            ref={video}
            src={src}
            controls
            playsInline
            autoPlay
            onError={() => {
              if (mediaId) forgetMediaUrl(mediaId);
              setError(true);
            }}
          />
        )}
      </Dialog>
    </>
  );
}
