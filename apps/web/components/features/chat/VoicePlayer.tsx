"use client";

import { useMemo } from "react";
import type { ChatMessage } from "@/lib/api/hooks/useMessages";
import { duration, durationMsOf, possessive } from "@/lib/chat/format";
import { useFormat } from "@/lib/i18n/format";
import { useI18n } from "@/lib/i18n/provider";
import { useT } from "@/lib/i18n/useT";
import { useMediaPlayer } from "@/lib/media/useMediaPlayer";
import { Icon } from "../../ui/icons";
import { Waveform, seededLevels } from "./Waveform";

export interface VoicePlayerProps {
  message: ChatMessage;
  mine: boolean;
  /** Sender's name for "দাদির ভয়েস"; empty on own messages. */
  senderName: string;
}

/**
 * Voice note bubble content (design `Chat`, FR-VNOTE-03): 52 px green play button, waveform that
 * seeks when clicked, "দাদির ভয়েস · ০:১৮" and a 1× / 1.5× speed toggle. The signed URL is fetched
 * on first play.
 */
export function VoicePlayer({ message, mine, senderName }: VoicePlayerProps) {
  const t = useT();
  const { num } = useFormat();
  const { locale } = useI18n();
  const known = durationMsOf(message);
  const player = useMediaPlayer({
    mediaId: message.media?.id ?? null,
    localBlob: message.localBlob ?? null,
    durationMs: known,
  });
  const levels = useMemo(() => seededLevels(message.media?.id ?? message.id), [message.media?.id, message.id]);

  const who = mine || !senderName ? t("media.yours") : possessive(senderName, locale);
  const shown = player.playing || player.positionMs > 0 ? player.positionMs : player.durationMs;
  const label = t("media.voiceOf", { name: who });
  const speed = player.speed === 1 ? `${num(1)}×` : `${num(1)}.${num(5)}×`;

  return (
    <div className="voice-player">
      <button
        type="button"
        className="voice-play"
        aria-label={player.playing ? t("media.pause") : t("chat.listen")}
        aria-busy={player.loading || undefined}
        onClick={() => void player.toggle()}
      >
        <Icon name={player.playing ? "pause" : "play"} size={24} />
      </button>
      <div className="voice-info">
        <Waveform
          levels={levels}
          size="sm"
          progress={player.progress}
          onSeek={player.seek}
          label={t("media.seek")}
          valueText={duration(player.positionMs, num)}
        />
        <div className="voice-label">
          {shown > 0 ? t("chat.withDuration", { label, d: duration(shown, num) }) : label}
        </div>
        {player.error && (
          <div className="voice-error" role="alert">
            {t("media.playFailed")}
          </div>
        )}
      </div>
      <button
        type="button"
        className="voice-speed"
        aria-label={`${t("media.speed")} ${speed}`}
        aria-pressed={player.speed !== 1}
        onClick={player.toggleSpeed}
      >
        {speed}
      </button>
    </div>
  );
}
