"use client";

import type { KeyboardEvent, MouseEvent } from "react";
import { cx } from "../../ui/cx";

export interface WaveformProps {
  /** Loudness per bar, 0..1. */
  levels: number[];
  /** Played part, 0..1; bars after it are drawn light. Recording: everything is "played". */
  progress?: number;
  size?: "lg" | "sm";
  /** Makes the bar a slider: clicking it seeks (FR-VNOTE-03). */
  onSeek?: (fraction: number) => void;
  /** Slider name, e.g. "কোথা থেকে শুনবেন". */
  label?: string;
  /** Slider value text, e.g. "০:০৬". */
  valueText?: string;
}

/** Waveform as rounded bars (divs), like the design's `VoiceNote` and the chat voice bubble. */
export function Waveform({ levels, progress = 1, size = "lg", onSeek, label, valueText }: WaveformProps) {
  const playedBars = Math.round(progress * levels.length);
  const bars = levels.map((l, i) => (
    <span
      key={i}
      className={cx("wave-bar", i >= playedBars && "wave-bar--rest")}
      style={{ height: `${Math.round(12 + Math.min(1, Math.max(0, l)) * 88)}%` }}
    />
  ));
  if (!onSeek) {
    return (
      <div className={cx("wave", `wave--${size}`)} aria-hidden="true" data-testid="waveform">
        {bars}
      </div>
    );
  }
  const pct = Math.round(progress * 100);
  const click = (e: MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (r.width > 0) onSeek((e.clientX - r.left) / r.width);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step =
      e.key === "ArrowRight" || e.key === "ArrowUp" ? 0.1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -0.1 : 0;
    if (e.key === "Home") onSeek(0);
    else if (e.key === "End") onSeek(1);
    else if (step) onSeek(Math.min(1, Math.max(0, progress + step)));
    else return;
    e.preventDefault();
  };
  return (
    <div
      className={cx("wave", `wave--${size}`, "wave--seek")}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-valuetext={valueText}
      onClick={click}
      onKeyDown={key}
      data-testid="waveform"
    >
      {bars}
    </div>
  );
}

/** Stable pseudo-levels for a stored note (the server keeps no waveform): same id, same picture. */
export function seededLevels(seed: string, count = 12): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return Array.from({ length: count }, () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return 0.2 + (((h ^= h >>> 16) >>> 0) % 1000) / 1250;
  });
}
