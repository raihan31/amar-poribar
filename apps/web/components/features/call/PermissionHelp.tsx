"use client";

import { useT } from "@/lib/i18n/useT";
import { Button } from "@/components/ui/Button";

/** Bangla steps when the camera or microphone is blocked, with an audio-only way out (FR-VIDEO-09). */
export function PermissionHelp({ onAudioOnly, onRetry }: { onAudioOnly: () => void; onRetry: () => void }) {
  const t = useT();
  return (
    <section className="call-perm" aria-labelledby="call-perm-title">
      <h1 id="call-perm-title">{t("call.perm.title")}</h1>
      <ol>
        <li>{t("call.perm.step1")}</li>
        <li>{t("call.perm.step2")}</li>
        <li>{t("call.perm.step3")}</li>
      </ol>
      <Button variant="primary" size="xl" onClick={onAudioOnly}>
        {t("call.perm.audio")}
      </Button>
      <Button variant="secondary" size="xl" onClick={onRetry}>
        {t("call.perm.retry")}
      </Button>
    </section>
  );
}
