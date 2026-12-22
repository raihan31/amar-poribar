"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/icons";
import { useT } from "@/lib/i18n/useT";
import { readPushConfig, refreshPushToken, registerPush, type PushConfig } from "@/lib/push/messaging";
import { dismissPushPrompt, requestPushPermission, shouldShowPushPrompt } from "@/lib/push/permission";

/**
 * Home card asking for notification permission (FR-NOT-01) once the family has done something (`ready`);
 * "পরে" hides it for 14 days, a denial for good. Without push keys it renders nothing. With permission
 * already granted it only keeps the device token fresh (checked once a day).
 */
export function PushPrompt({ ready, config: given }: { ready: boolean; config?: PushConfig | null }) {
  const t = useT();
  const [config] = useState(() => (given === undefined ? readPushConfig() : given));
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!config) return;
    void refreshPushToken({ config });
  }, [config]);

  useEffect(() => {
    // Reads localStorage and Notification.permission, so it runs after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShow(Boolean(config) && ready && shouldShowPushPrompt());
  }, [config, ready]);

  if (!show || !config) return null;

  const allow = async () => {
    setBusy(true);
    const answer = await requestPushPermission();
    if (answer === "granted") await registerPush({ config });
    setBusy(false);
    setShow(false);
  };
  const later = () => {
    dismissPushPrompt();
    setShow(false);
  };

  return (
    <section className="push-prompt" aria-labelledby="push-prompt-title">
      <Icon name="alert" size={24} />
      <div className="push-prompt-text">
        <h2 id="push-prompt-title" className="push-prompt-title">
          {t("push.title")}
        </h2>
        <p className="push-prompt-body">{t("push.body")}</p>
      </div>
      <div className="push-prompt-actions">
        <button type="button" className="push-prompt-allow" onClick={allow} disabled={busy}>
          {t("push.allow")}
        </button>
        <button type="button" className="push-prompt-later" onClick={later}>
          {t("push.later")}
        </button>
      </div>
    </section>
  );
}
