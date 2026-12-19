"use client";

import type { Quality } from "@/lib/rtc/stats";
import { useT } from "@/lib/i18n/useT";
import { Icon } from "@/components/ui/icons";

const ICON = { good: "check", weak: "warning", none: "close" } as const;
const LABEL = { good: "call.quality.good", weak: "call.quality.weak", none: "call.quality.none" } as const;

/** Connection quality as a word and an icon, never colour alone (FR-VIDEO-05). */
export function QualityLabel({ quality }: { quality: Quality }) {
  const t = useT();
  return (
    <span className={`call-quality call-quality--${quality}`} role="status">
      <Icon name={ICON[quality]} size={16} />
      {t(LABEL[quality])}
    </span>
  );
}
