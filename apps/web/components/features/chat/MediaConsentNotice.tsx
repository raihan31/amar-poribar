"use client";

import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { fetchPolicy } from "@/lib/api/policy";
import { useI18n } from "@/lib/i18n/provider";
import { useT } from "@/lib/i18n/useT";
import { Banner } from "../../ui/Banner";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons";
import { Spinner } from "../../ui/Spinner";

/** Remembered for the browser session once accepted (T-WEB-34 step 5). */
export const CONSENT_SESSION_KEY = "ap_voice_consent";

interface ConsentState {
  privacyPolicy?: { current?: string };
  voiceNotes?: { accepted?: boolean };
}

function remembered(): boolean {
  try {
    return typeof sessionStorage !== "undefined" && sessionStorage.getItem(CONSENT_SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * First-use notice for voice and video messages (FR-VNOTE-04): "ভয়েস মেসেজ আমাদের সার্ভারে থাকবে,
 * ১৮০ দিন পর মুছে যাবে।" with "বুঝেছি". Acceptance is stored with `POST /v1/me/consents
 * {kind:"voice_notes", version}` and remembered in the session; until then the children (the
 * recorder) are not shown.
 */
export function MediaConsentNotice({ children }: { children: ReactNode }) {
  const t = useT();
  const { locale } = useI18n();
  const [accepted, setAccepted] = useState(remembered);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const state = useQuery({
    queryKey: ["me", "consents"],
    queryFn: () => api<ConsentState>("/v1/me/consents"),
    enabled: !accepted,
    retry: false,
  });

  if (accepted || state.data?.voiceNotes?.accepted === true) return <>{children}</>;
  if (state.isPending) return <Spinner label={t("common.loading")} />;

  const accept = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const version = state.data?.privacyPolicy?.current ?? (await fetchPolicy(locale)).version;
      await api("/v1/me/consents", { body: { kind: "voice_notes", version, locale } });
      try {
        sessionStorage.setItem(CONSENT_SESSION_KEY, "1");
      } catch {
        /* private mode: the server copy is enough */
      }
      setAccepted(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="media-consent" aria-labelledby="media-consent-text">
      <Icon name="lock" size={32} />
      <p id="media-consent-text">{t("media.consent")}</p>
      {failed && <Banner tone="danger">{t("media.consentFailed")}</Banner>}
      <Button size="xl" onClick={() => void accept()} disabled={busy}>
        {t("media.consentOk")}
      </Button>
    </section>
  );
}
