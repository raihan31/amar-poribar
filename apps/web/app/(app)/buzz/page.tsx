"use client";

import "@/styles/buzz.css";
import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { ApiProblem } from "@/lib/api/errors";
import { qk } from "@/lib/api/queryKeys";
import { resolvePhraseId, sendNudge, useNudgePhrases, useNudgeStates, type SentNudge } from "@/lib/comms/nudges";
import type { Intensity } from "@/lib/comms/vibration";
import { useT } from "@/lib/i18n/useT";
import type { Member } from "@/lib/types";
import { BuzzSendButton } from "@/components/features/comms/BuzzSendButton";
import { BuzzStateLine } from "@/components/features/comms/BuzzStateLine";
import { IntensityPicker } from "@/components/features/comms/IntensityPicker";
import { PhrasePicker } from "@/components/features/comms/PhrasePicker";
import { RecipientPicker, type BuzzRecipient } from "@/components/features/comms/RecipientPicker";
import { BackHeader } from "@/components/shell/BackHeader";
import { useFamily } from "@/components/shell/useFamily";
import { Banner } from "@/components/ui/Banner";

type MemberRow = Member & { quiet?: boolean; displayName?: string | null };

/** Screen 2: send a buzz (FR-NUDGE-01, -05, -06). `?to=<userId>&phrase=<phraseId>` preselect. */
function Buzz() {
  const t = useT();
  const params = useSearchParams();
  const { family, me } = useFamily();
  const meId = typeof me?.id === "string" ? me.id : null;

  const members = useQuery({
    queryKey: qk.family(family.id).members(),
    queryFn: () => api<MemberRow[]>(`/v1/families/${family.id}/members`),
  });
  const phrases = useNudgePhrases();

  const people = useMemo<BuzzRecipient[]>(
    () =>
      ((members.data ?? []) as MemberRow[])
        .filter((m) => m.userId !== meId)
        .map((m) => ({ id: m.userId, name: m.name ?? m.displayName ?? m.phone, quiet: m.quiet === true })),
    [members.data, meId],
  );
  const catalogue = useMemo(() => phrases.data ?? [], [phrases.data]);

  // `null` until the user chooses; until then `?to=` / `?phrase=` (or the first phrase) preselect.
  const [picked, setPicked] = useState<string[] | null>(null);
  const [pickedPhrase, setPickedPhrase] = useState<string | null>(null);
  const [intensity, setIntensity] = useState<Intensity>("medium");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<SentNudge[]>([]);
  const states = useNudgeStates();

  const to = params.get("to");
  const selected = picked ?? (to && people.some((p) => p.id === to) ? [to] : []);
  const phraseId = pickedPhrase ?? resolvePhraseId(params.get("phrase"), catalogue) ?? catalogue[0]?.id ?? null;

  const chosen = people.filter((p) => selected.includes(p.id));
  const phrase = catalogue.find((p) => p.id === phraseId) ?? null;
  const quiet = chosen.filter((p) => p.quiet);
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? "";

  function toggle(id: string) {
    setError(null);
    setPicked(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  }

  async function send() {
    if (!phrase || chosen.length === 0 || pending) return;
    setPending(true);
    setError(null);
    try {
      const items = await sendNudge(family.id, {
        recipientIds: chosen.map((p) => p.id),
        phraseId: phrase.id,
        intensity,
      });
      setSent(items);
    } catch (e) {
      setError(e instanceof ApiProblem && e.code === "nudge_rate_limited" ? t("buzz.rateLimited") : t("buzz.failed"));
    } finally {
      setPending(false);
    }
  }

  const sentQuiet = sent.filter((s) => s.quietNow).map((s) => nameOf(s.recipientId));

  return (
    <main className="buzz-page">
      <BackHeader title={t("buzz.title")} />
      <p className="buzz-sub">{t("buzz.sub")}</p>
      {members.isSuccess && people.length === 0 && <Banner>{t("buzz.noMembers")}</Banner>}
      <RecipientPicker members={people} selected={selected} onToggle={toggle} />
      <PhrasePicker phrases={catalogue} selected={phraseId} onSelect={setPickedPhrase} />
      {phrases.isError && <Banner tone="danger">{t("buzz.failed")}</Banner>}
      <IntensityPicker value={intensity} onChange={setIntensity} />
      <div className="buzz-grow" />
      <div className="buzz-status" aria-live="polite">
        {quiet.length > 0 && sent.length === 0 && (
          <Banner tone="warn">{t("buzz.quiet", { names: quiet.map((p) => p.name).join(", ") })}</Banner>
        )}
        {sentQuiet.length > 0 && <Banner tone="warn">{t("buzz.quiet", { names: sentQuiet.join(", ") })}</Banner>}
        {error && <Banner tone="danger">{error}</Banner>}
        {sent.map((s) => {
          const st = states[s.nudgeId] ?? { state: s.state };
          return (
            <BuzzStateLine
              key={s.nudgeId}
              name={sent.length > 1 ? nameOf(s.recipientId) : undefined}
              state={st.state}
              reply={st.reply}
            />
          );
        })}
      </div>
      <BuzzSendButton
        recipients={chosen.map((p) => p.name)}
        phrase={phrase?.text ?? null}
        pending={pending}
        onSend={send}
      />
    </main>
  );
}

export default function BuzzPage() {
  return (
    <Suspense>
      <Buzz />
    </Suspense>
  );
}
