"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api/client";

/**
 * Playback of voice notes and video messages (T-WEB-34 step 7, FR-VNOTE-03). The media URL is a
 * short-lived signed link from `GET /v1/media/:id` (valid 5 minutes, SRS §8.4); it is cached for at
 * most 4 minutes and fetched again after that. Only one player plays at a time.
 */
export const URL_TTL_MS = 4 * 60_000;
export const SPEEDS = [1, 1.5] as const;
export type Speed = (typeof SPEEDS)[number];

export interface MediaInfo {
  url: string;
  expiresAt?: string;
  contentType?: string;
  bytes?: number;
  durationMs?: number;
}

const urls = new Map<string, { url: string; until: number }>();

/** Signed URL of a media object, from the cache while it is younger than 4 minutes. */
export async function mediaUrl(
  mediaId: string,
  fetcher: (id: string) => Promise<MediaInfo> = (id) => api<MediaInfo>(`/v1/media/${encodeURIComponent(id)}`),
): Promise<string> {
  const now = Date.now();
  const hit = urls.get(mediaId);
  if (hit && hit.until > now) return hit.url;
  const info = await fetcher(mediaId);
  let until = now + URL_TTL_MS;
  const expires = info.expiresAt ? Date.parse(info.expiresAt) : NaN;
  // Leave a margin before the server's own expiry.
  if (Number.isFinite(expires)) until = Math.min(until, expires - 30_000);
  urls.set(mediaId, { url: info.url, until });
  return info.url;
}

export function forgetMediaUrl(mediaId?: string): void {
  if (mediaId) urls.delete(mediaId);
  else urls.clear();
}

/** `blob:` URL for a local recording; `null` where the browser (or jsdom) cannot make one. */
export function blobUrl(blob: Blob): string | null {
  return typeof URL.createObjectURL === "function" ? URL.createObjectURL(blob) : null;
}

export function revokeBlobUrl(url: string | null): void {
  if (url && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
}

let active: HTMLMediaElement | null = null;

/** Pauses whatever else is playing; the given element becomes the one player (FR-VNOTE-03). */
export function claimPlayback(el: HTMLMediaElement): void {
  if (active && active !== el) active.pause();
  active = el;
}

export interface MediaPlayerSource {
  mediaId?: string | null;
  /** A recording not uploaded yet (outbox, preview). */
  localBlob?: Blob | null;
  /** Length known from the message, before metadata loads. */
  durationMs?: number | null;
}

export interface MediaPlayer {
  playing: boolean;
  loading: boolean;
  error: boolean;
  positionMs: number;
  durationMs: number;
  /** 0..1 */
  progress: number;
  speed: Speed;
  toggle: () => Promise<void>;
  seek: (fraction: number) => void;
  toggleSpeed: () => void;
}

export function useMediaPlayer({ mediaId, localBlob, durationMs }: MediaPlayerSource): MediaPlayer {
  const el = useRef<HTMLAudioElement | null>(null);
  const objectUrl = useRef<string | null>(null);
  const loadedSrc = useRef<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [loadedMs, setLoadedMs] = useState<number | null>(null);
  const [speed, setSpeed] = useState<Speed>(1);
  const total = loadedMs ?? durationMs ?? 0;

  const audio = useCallback((): HTMLAudioElement => {
    if (el.current) return el.current;
    const a = new Audio();
    a.preload = "none";
    a.addEventListener("play", () => setPlaying(true));
    a.addEventListener("pause", () => setPlaying(false));
    a.addEventListener("ended", () => {
      setPlaying(false);
      setPositionMs(0);
    });
    a.addEventListener("timeupdate", () => setPositionMs(a.currentTime * 1000));
    a.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(a.duration) && a.duration > 0) setLoadedMs(a.duration * 1000);
    });
    a.addEventListener("error", () => {
      // An expired link fails here; the next tap fetches a fresh one.
      if (mediaId) forgetMediaUrl(mediaId);
      loadedSrc.current = null;
      setPlaying(false);
      setLoading(false);
      setError(true);
    });
    el.current = a;
    return a;
  }, [mediaId]);

  useEffect(
    () => () => {
      if (el.current && !el.current.paused) el.current.pause();
      if (active === el.current) active = null;
      revokeBlobUrl(objectUrl.current);
    },
    [],
  );

  const source = useCallback(async (): Promise<string | null> => {
    if (localBlob) {
      objectUrl.current ??= blobUrl(localBlob);
      return objectUrl.current;
    }
    return mediaId ? mediaUrl(mediaId) : null;
  }, [localBlob, mediaId]);

  const toggle = useCallback(async () => {
    const a = audio();
    if (playing) {
      a.pause();
      setPlaying(false);
      return;
    }
    setLoading(true);
    setError(false);
    try {
      const src = await source();
      if (!src) throw new Error("no source");
      if (loadedSrc.current !== src) {
        const at = positionMs / 1000;
        loadedSrc.current = src;
        a.src = src;
        if (at > 0) a.currentTime = at;
      }
      a.playbackRate = speed;
      claimPlayback(a);
      await Promise.resolve(a.play());
      setPlaying(true);
    } catch {
      setError(true);
      setPlaying(false);
    } finally {
      setLoading(false);
    }
  }, [audio, playing, positionMs, source, speed]);

  const seek = useCallback(
    (fraction: number) => {
      const f = Math.min(1, Math.max(0, fraction));
      const ms = f * total;
      setPositionMs(ms);
      const a = el.current;
      if (a && loadedSrc.current) a.currentTime = ms / 1000;
    },
    [total],
  );

  const toggleSpeed = useCallback(() => {
    setSpeed((s) => {
      const next: Speed = s === 1 ? 1.5 : 1;
      if (el.current) el.current.playbackRate = next;
      return next;
    });
  }, []);

  return {
    playing,
    loading,
    error,
    positionMs,
    durationMs: total,
    progress: total > 0 ? Math.min(1, positionMs / total) : 0,
    speed,
    toggle,
    seek,
    toggleSpeed,
  };
}
