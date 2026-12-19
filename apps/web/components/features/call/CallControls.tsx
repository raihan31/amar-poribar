"use client";

import { useT } from "@/lib/i18n/useT";
import { Icon } from "@/components/ui/icons";
import { cx } from "@/components/ui/cx";

export interface CallControlsProps {
  micOn: boolean;
  camOn: boolean;
  canCamera?: boolean;
  onMic: () => void;
  onCamera: () => void;
  onEnd: () => void;
}

/** Mic (72 px), end call (88 px red) and camera (72 px), each with a word under it (FR-VIDEO-05). */
export function CallControls({ micOn, camOn, canCamera = true, onMic, onCamera, onEnd }: CallControlsProps) {
  const t = useT();
  return (
    <div className="call-controls">
      <div className="call-control">
        <button
          type="button"
          className={cx("call-btn", !micOn && "call-btn--off")}
          style={{ width: 72, height: 72 }}
          aria-label={micOn ? t("call.mic") : t("call.micOff")}
          aria-pressed={!micOn}
          onClick={onMic}
        >
          <Icon name="mic" size={32} />
        </button>
        <span className="call-label">{micOn ? t("call.mic") : t("call.micOff")}</span>
      </div>
      <div className="call-control">
        <button
          type="button"
          className="call-btn call-btn--end"
          style={{ width: 88, height: 88 }}
          aria-label={t("call.endAria")}
          onClick={onEnd}
        >
          <svg
            width="38"
            height="38"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 15c5-5 13-5 18 0l-3 3-3-2v-2a10 10 0 0 0-6 0v2l-3 2z" />
          </svg>
        </button>
        <span className="call-label call-label--end">{t("call.end")}</span>
      </div>
      <div className="call-control">
        <button
          type="button"
          className={cx("call-btn", !camOn && "call-btn--off")}
          style={{ width: 72, height: 72 }}
          aria-label={camOn ? t("call.camera") : t("call.cameraOff")}
          aria-pressed={!camOn}
          disabled={!canCamera}
          onClick={onCamera}
        >
          <Icon name="video" size={32} />
        </button>
        <span className="call-label">{camOn ? t("call.camera") : t("call.cameraOff")}</span>
      </div>
    </div>
  );
}
