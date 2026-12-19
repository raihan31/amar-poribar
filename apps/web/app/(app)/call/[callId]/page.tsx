"use client";

import { Suspense, use, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CallScreen } from "@/components/features/call/CallScreen";

/**
 * `/call/new?to=<id>[,<id>]` starts a call; `/call/<callId>?from=<id>` joins one I accepted from the incoming overlay.
 */
function Call({ callId }: { callId: string }) {
  const params = useSearchParams();
  const [audioOnly, setAudioOnly] = useState(params.get("audio") === "1");
  const [attempt, setAttempt] = useState(0);
  const id = useMemo(() => (callId === "new" ? crypto.randomUUID() : callId), [callId]);
  const from = params.get("from") ?? undefined;
  const invite = useMemo(
    () => (from ? undefined : (params.get("to") ?? "").split(",").filter(Boolean)),
    [from, params],
  );
  return (
    <CallScreen
      key={`${id}:${attempt}:${audioOnly}`}
      callId={id}
      from={from}
      invite={invite}
      audioOnly={audioOnly}
      onAudioOnly={() => setAudioOnly(true)}
      onRetry={() => setAttempt((n) => n + 1)}
    />
  );
}

export default function CallPage({ params }: { params: Promise<{ callId: string }> }) {
  const { callId } = use(params);
  return (
    <Suspense fallback={null}>
      <Call callId={callId} />
    </Suspense>
  );
}
