"use client";

import { useEffect, useRef } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { cx } from "@/components/ui/cx";

export interface ParticipantTileProps {
  name: string;
  stream?: MediaStream | null;
  /** Self view: small, mirrored and muted. */
  self?: boolean;
  videoOn?: boolean;
}

/** One video tile; the initial avatar shows when there is no video (design: VideoCall, 5). */
export function ParticipantTile({ name, stream, self = false, videoOn = true }: ParticipantTileProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const hasVideo = videoOn && !!stream && stream.getVideoTracks().length > 0;
  useEffect(() => {
    const el = ref.current;
    if (el && el.srcObject !== (stream ?? null)) el.srcObject = stream ?? null;
  }, [stream, hasVideo]);
  return (
    <div
      className={cx("call-tile", self ? "call-tile--self" : "call-tile--remote")}
      data-testid={self ? "self-tile" : "remote-tile"}
    >
      {/* Live call media has no captions to offer. */}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      {stream && <video ref={ref} autoPlay playsInline muted={self} className={cx(!hasVideo && "call-tile-hidden")} />}
      {!hasVideo && (
        <span className="call-tile-avatar">
          <Avatar name={name} size={self ? 48 : 120} />
        </span>
      )}
      {self && <span className="call-tile-name">{name}</span>}
    </div>
  );
}
