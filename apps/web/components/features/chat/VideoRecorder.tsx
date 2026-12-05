"use client";

import { useEffect, useMemo, useRef } from "react";
import { duration } from "@/lib/chat/format";
import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";
import type { RecordedMedia, RecorderEnv } from "@/lib/media/recorder";
import { THUMB_MAX_BYTES } from "@/lib/media/upload";
import { blobUrl, revokeBlobUrl } from "@/lib/media/useMediaPlayer";
import { Banner } from "../../ui/Banner";
import { Icon } from "../../ui/icons";
import { PreviewActions, RecorderGate, useAutoStart, useNoteRecorder } from "./VoiceRecorder";

/** JPEG poster (≤ 60 KB) from the live camera picture, or `null` where canvas is unavailable. */
export async function captureThumb(video: HTMLVideoElement | null): Promise<Blob | null> {
  if (!video || !video.videoWidth) return null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = Math.round((320 * video.videoHeight) / video.videoWidth) || 180;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    for (const q of [0.7, 0.5, 0.3]) {
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
      if (blob && blob.size <= THUMB_MAX_BYTES) return blob;
    }
  } catch {
    /* no poster */
  }
  return null;
}

export interface VideoRecorderProps {
  onSend: (media: RecordedMedia, thumb: Blob | null) => void;
  onDiscard: () => void;
  busy?: boolean;
  error?: string | null;
  env?: RecorderEnv;
}

/**
 * Video message recorder (FR-VMSG-01): live camera picture, timer, 30 s cap, then a preview with
 * `<video controls playsinline>` and "আবার করুন" / "পাঠান". Same layout as the voice screen.
 */
export function VideoRecorder({ onSend, onDiscard, busy = false, error = null, env }: VideoRecorderProps) {
  const t = useT();
  const { num } = useFormat();
  const r = useNoteRecorder("video", env);
  useAutoStart(r.phase, r.start, "camera");
  const live = useRef<HTMLVideoElement>(null);
  const thumb = useRef<Blob | null>(null);

  useEffect(() => {
    const el = live.current;
    if (!el) return;
    try {
      el.srcObject = r.stream;
    } catch {
      /* jsdom */
    }
  }, [r.stream]);

  // Take the poster a second in, while the camera is live.
  useEffect(() => {
    if (r.phase === "recording" && r.elapsed >= 1000 && !thumb.current)
      void captureThumb(live.current).then((b) => {
        thumb.current ??= b;
      });
  }, [r.phase, r.elapsed]);

  const previewUrl = useMemo(() => (r.media ? blobUrl(r.media.blob) : null), [r.media]);
  useEffect(
    () => () => {
      revokeBlobUrl(previewUrl);
    },
    [previewUrl],
  );

  if (r.phase !== "recording" && r.phase !== "preview")
    return <RecorderGate phase={r.phase} kind="video" onStart={() => void r.start()} />;

  const recording = r.phase === "recording";
  const redo = () => {
    thumb.current = null;
    void r.start();
  };
  return (
    <div className="media-recorder">
      <section className="media-card" aria-live="polite">
        {recording && (
          <div className="media-rec">
            <span className="media-rec-dot" aria-hidden="true" />
            {t("media.recording")}
          </div>
        )}
        <div className="media-timer" role="timer">
          {duration(recording ? r.elapsed : (r.media?.durationMs ?? 0), num)}
        </div>
        {recording ? (
          <>
            <video ref={live} className="media-video" autoPlay muted playsInline aria-hidden="true" />
            <p className="media-hint">{t("media.hintVideo")}</p>
          </>
        ) : (
          previewUrl && (
            // The user's own recording; nothing to caption.
            // eslint-disable-next-line jsx-a11y/media-has-caption
            <video className="media-video" src={previewUrl} controls playsInline aria-label={t("media.preview")} />
          )
        )}
      </section>
      <div className="media-info">
        <Icon name="video" size={28} />
        <p>{t("media.previewInfoVideo")}</p>
      </div>
      {error && <Banner tone="danger">{error}</Banner>}
      <div className="media-grow" />
      {recording ? (
        <div className="media-controls">
          <button
            type="button"
            className="media-discard"
            onClick={() => {
              r.cancel();
              onDiscard();
            }}
          >
            <Icon name="close" size={28} />
            {t("media.discard")}
          </button>
          <button type="button" className="media-stop" onClick={() => void r.stop()}>
            <Icon name="check" size={34} />
            {t("media.stopWatch")}
          </button>
        </div>
      ) : (
        <PreviewActions onRedo={redo} onSend={() => r.media && onSend(r.media, thumb.current)} busy={busy} />
      )}
    </div>
  );
}
