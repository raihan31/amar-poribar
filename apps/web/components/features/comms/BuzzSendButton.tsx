"use client";

import { useI18n } from "@/lib/i18n/provider";
import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";
import { possessive } from "@/lib/comms/nudges";
import { Button } from "@/components/ui/Button";

export interface BuzzSendButtonProps {
  /** Names of the chosen recipients, in the order they appear. */
  recipients: string[];
  /** Text of the chosen phrase, for the helper line. */
  phrase: string | null;
  pending?: boolean;
  onSend: () => void;
}

/** Sticky amber 72 px button "আম্মুকে কম্পন পাঠান" with the helper line under it. */
export function BuzzSendButton({ recipients, phrase, pending = false, onSend }: BuzzSendButtonProps) {
  const t = useT();
  const { locale } = useI18n();
  const { num } = useFormat();
  const [first] = recipients;
  const label =
    recipients.length === 0
      ? t("buzz.pickWho")
      : recipients.length === 1
        ? t("buzz.send", { name: first! })
        : t("buzz.sendMany", { n: num(recipients.length) });
  const helper =
    phrase && first
      ? recipients.length === 1
        ? t("buzz.helper", { whose: possessive(first, locale), phrase })
        : t("buzz.helperMany", { phrase })
      : null;
  return (
    <div className="buzz-footer">
      <Button
        variant="buzz"
        size="xl"
        className="buzz-send"
        disabled={recipients.length === 0 || !phrase || pending}
        aria-busy={pending || undefined}
        aria-describedby={helper ? "buzz-helper" : undefined}
        onClick={onSend}
      >
        <svg
          width="30"
          height="30"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          <rect x="8" y="3" width="8" height="18" rx="2" />
          <path d="M4 8v8M20 8v8" />
        </svg>
        {label}
      </Button>
      {helper && (
        <p id="buzz-helper" className="buzz-helper">
          {helper}
        </p>
      )}
    </div>
  );
}
