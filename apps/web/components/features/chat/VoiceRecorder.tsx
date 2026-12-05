"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { duration } from "@/lib/chat/format";
import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";
import {
  NoteRecorder,
  RecorderError,
  WAVE_BARS,
  canRecord,
  type MediaKind,
  type RecordedMedia,
  type RecorderEnv,
} from "@/lib/media/recorder";
import { blobUrl, revokeBlobUrl } from "@/lib/media/useMediaPlayer";
import { Banner } from "../../ui/Banner";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons";
import { Waveform } from "./Waveform";

export type RecorderPhase = "ask" | "recording" | "preview" | "denied" | "unsupported" | "no_device" | "failed";

/** Recording state shared by the voice and video recorders. */
export function useNoteRecorder(kind: MediaKind, env?: RecorderEnv) {
  const supported = useMemo(() => canRecord(env), [env]);
  const [phase, setPhase] = useState<RecorderPhase>(supported ? "ask" : "unsupported");
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => new Array<number>(WAVE_BARS).fill(0));
  const [media, setMedia] = useState<RecordedMedia | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const rec = useRef<NoteRecorder | null>(null);

  const finish = useCallback((m: RecordedMedia) => {
    setMedia(m);
    setStream(null);
    setPhase("preview");
  }, []);

  const start = useCallback(async () => {
    rec.current?.cancel();
    const r = new NoteRecorder(kind, {
      env,
      onTick: (ms) => {
        setElapsed(ms);
        setLevels(r.levels());
      },
      onAutoStop: finish,
    });
    rec.current = r;
    setMedia(null);
    setElapsed(0);
    try {
      await r.start();
      setStream(r.stream);
      setPhase("recording");
    } catch (e) {
      const reason = e instanceof RecorderError ? e.reason : "failed";
      setPhase(reason);
    }
  }, [env, finish, kind]);

  const stop = useCallback(async () => {
    const r = rec.current;
    if (!r || r.state !== "recording") return;
    finish(await r.stop());
  }, [finish]);

  const cancel = useCallback(() => {
    rec.current?.cancel();
    rec.current = null;
    setMedia(null);
    setStream(null);
  }, []);

  useEffect(() => () => rec.current?.cancel(), []);

  return { phase, elapsed, levels, media, stream, start, stop, cancel };
}

/** Starts at once when the browser already allows the microphone; otherwise the explanation shows first. */
export function useAutoStart(phase: RecorderPhase, start: () => Promise<void>, name: "microphone" | "camera") {
  const tried = useRef(false);
  useEffect(() => {
    if (tried.current || phase !== "ask") return;
    tried.current = true;
    const perms = typeof navigator !== "undefined" ? navigator.permissions : undefined;
    if (!perms?.query) return;
    perms
      .query({ name: name as PermissionName })
      .then((s) => {
        if (s.state === "granted") void start();
      })
      .catch(() => {});
  }, [phase, start, name]);
}

/** Explanation before asking, denial steps, or "cannot record here" (T-WEB-34 step 4). */
export function RecorderGate({ phase, kind, onStart }: { phase: RecorderPhase; kind: MediaKind; onStart: () => void }) {
  const t = useT();
  if (phase === "unsupported") return <Banner tone="warn">{t("media.unsupported")}</Banner>;
  if (phase === "denied")
    return (
      <section className="media-denied" role="alert">
        <h2>{t("media.deniedTitle")}</h2>
        <ol>
          <li>{t("media.deniedStep1")}</li>
          <li>{t("media.deniedStep2")}</li>
          <li>{t("media.deniedStep3")}</li>
        </ol>
        <Button size="xl" onClick={onStart}>
          {t("net.retry")}
        </Button>
      </section>
    );
  return (
    <section className="media-ask">
      {(phase === "no_device" || phase === "failed") && (
        <Banner tone="danger">{t(phase === "no_device" ? "media.noDevice" : "media.recordFailed")}</Banner>
      )}
      <Icon name={kind === "video" ? "camera" : "mic"} size={40} />
      <p>{t(kind === "video" ? "media.camAsk" : "media.micAsk")}</p>
      <Button size="xl" onClick={onStart}>
        {t("media.start")}
      </Button>
    </section>
  );
}

/** Buttons under a finished recording: "আবার করুন" and "পাঠান". */
export function PreviewActions({ onRedo, onSend, busy }: { onRedo: () => void; onSend: () => void; busy: boolean }) {
  const t = useT();
  return (
    <div className="media-actions">
      <Button variant="secondary" size="xl" onClick={onRedo} disabled={busy}>
        {t("media.redo")}
      </Button>
      <Button size="xl" onClick={onSend} disabled={busy} aria-busy={busy || undefined}>
        {busy ? t("chat.sending") : t("chat.send")}
      </Button>
    </div>
  );
}

export interface VoiceRecorderProps {
  /** Uploads the recording; the screen shows `error` if it fails. */
  onSend: (media: RecordedMedia) => void;
  /** "বাদ": leave without sending. */
  onDiscard: () => void;
  busy?: boolean;
  error?: string | null;
  /** Browser seams for tests. */
  env?: RecorderEnv;
}

/**
 * Screen 4 body (design `VoiceNote`, FR-VNOTE-01): red dot "রেকর্ড হচ্ছে", 56 px timer, live
 * waveform, hint; "বাদ" and "থামুন, শুনুন" (96 px). After stopping: `<audio controls>` to listen,
 * then "আবার করুন" or "পাঠান". Stops by itself at one minute.
 */
export function VoiceRecorder({ onSend, onDiscard, busy = false, error = null, env }: VoiceRecorderProps) {
  const t = useT();
  const { num } = useFormat();
  const r = useNoteRecorder("voice", env);
  useAutoStart(r.phase, r.start, "microphone");

  const previewUrl = useMemo(() => (r.media ? blobUrl(r.media.blob) : null), [r.media]);
  useEffect(
    () => () => {
      revokeBlobUrl(previewUrl);
    },
    [previewUrl],
  );

  const discard = () => {
    r.cancel();
    onDiscard();
  };

  if (r.phase !== "recording" && r.phase !== "preview")
    return <RecorderGate phase={r.phase} kind="voice" onStart={() => void r.start()} />;

  const recording = r.phase === "recording";
  return (
    <div className="media-recorder">
      <section className="media-card" aria-live="polite">
        {recording ? (
          <div className="media-rec">
            <span className="media-rec-dot" aria-hidden="true" />
            {t("media.recording")}
          </div>
        ) : null}
        <div className="media-timer" role="timer">
          {duration(recording ? r.elapsed : (r.media?.durationMs ?? 0), num)}
        </div>
        {recording ? (
          <>
            <Waveform levels={r.levels} />
            <p className="media-hint">{t("media.hint")}</p>
          </>
        ) : (
          // The user's own recording; nothing to caption.
          // eslint-disable-next-line jsx-a11y/media-has-caption
          previewUrl && <audio controls src={previewUrl} aria-label={t("media.preview")} className="media-audio" />
        )}
      </section>

      <div className="media-info">
        <Icon name="speaker" size={28} />
        <p>{t("media.previewInfo")}</p>
      </div>
      {error && <Banner tone="danger">{error}</Banner>}

      <div className="media-grow" />
      {recording ? (
        <div className="media-controls">
          <button type="button" className="media-discard" onClick={discard}>
            <Icon name="close" size={28} />
            {t("media.discard")}
          </button>
          <button type="button" className="media-stop" onClick={() => void r.stop()}>
            <Icon name="check" size={34} />
            {t("media.stopListen")}
          </button>
        </div>
      ) : (
        <PreviewActions onRedo={() => void r.start()} onSend={() => r.media && onSend(r.media)} busy={busy} />
      )}
    </div>
  );
}
