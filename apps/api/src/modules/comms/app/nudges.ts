import type { SendNudge, SendNudgeResponse, SentNudge } from "@amar-poribar/shared";
import { z } from "zod";
import { HttpError, notFound } from "../../../platform/errors.js";
import { uuid7 } from "../../../platform/events/uuid7.js";
import type { Limiter } from "../../../platform/rate-limit/limiter.js";
import { LIMITS } from "../../../platform/rate-limit/limits.js";
import { insertNudges, type NewNudgeRow } from "../infra/nudges-repo.js";
import type { AssertFamilyWritable } from "./guards.js";
import { changeNudgeState, type NudgeStateDeps } from "./nudge-states.js";
import { phraseText, type Phrase, type PhraseLocale } from "./phrases.js";

export interface SendNudgeDeps extends NudgeStateDeps {
  assertFamilyWritable: AssertFamilyWritable;
  limiter: Limiter;
  getPhrase(id: string): Promise<Phrase | null>;
  /** User ids of the family's current members. */
  getMemberIds(familyId: string): Promise<ReadonlySet<string>>;
  /** Each recipient's app language. */
  getLocales(userIds: readonly string[]): Promise<Map<string, PhraseLocale>>;
  /** notifications.isQuietNow (FR-NOTIF-05). */
  isQuietNow(userId: string): Promise<boolean>;
}

export interface SendNudgeCommand {
  familyId: string;
  senderId: string;
  body: SendNudge;
}

const budgetReference = z.uuid();

const RATE_LIMITED_MESSAGE = "Too many buzzes to this person. Please wait a little.";

/**
 * Sends one buzz to each recipient (FR-NUDGE-01, -02, -05, -06). Checks membership and suspension before validating
 * recipients and the phrase and applying the per sender→recipient rate limits (all-or-nothing). Then the rows and
 * `comms.NudgeSent.v1` events commit together, and each recipient gets a `nudge` frame on a live socket
 * (state `delivered`) or, without one, a push and inbox item through `notifications.notify` (state stays `sent`
 * until the app reports delivery, T-COMM-10).
 */
export async function sendNudges(deps: SendNudgeDeps, cmd: SendNudgeCommand): Promise<SendNudgeResponse> {
  const { familyId, senderId, body } = cmd;
  const members = await deps.getMemberIds(familyId);
  if (!members.has(senderId)) throw notFound("Family not found");
  await deps.assertFamilyWritable(familyId);
  if (
    body.source === "budget_alert" &&
    (body.phraseId !== "budget_over" || !budgetReference.safeParse(body.sourceRef).success)
  ) {
    throw new HttpError(400, "invalid_request", "A budget buzz requires the budget_over phrase and a budget UUID");
  }
  const recipientIds = [...new Set(body.recipientIds)];
  if (recipientIds.includes(senderId)) {
    throw new HttpError(400, "invalid_request", "You cannot buzz yourself");
  }

  const phrase = await deps.getPhrase(body.phraseId);
  if (!phrase) throw new HttpError(400, "invalid_request", "Unknown phrase");

  if (recipientIds.some((r) => !members.has(r))) throw notFound("Recipient is not a member of this family");

  await enforceRateLimits(deps.limiter, senderId, recipientIds);

  const now = deps.clock();
  const rows: NewNudgeRow[] = recipientIds.map((recipientId) => ({
    id: uuid7(),
    familyId,
    senderId,
    recipientId,
    phraseId: phrase.id,
    intensity: body.intensity,
    source: body.source,
    sourceRef: body.sourceRef ?? null,
    createdAt: now,
  }));
  await deps.db.transaction(async (tx) => {
    await insertNudges(tx, rows);
    for (const row of rows) {
      await deps.bus.publish(
        tx,
        "comms.NudgeSent.v1",
        {
          nudgeId: row.id,
          familyId,
          senderId,
          recipientId: row.recipientId,
          phraseId: phrase.id,
          intensity: body.intensity,
          createdAt: now.toISOString(),
        },
        { familyId, occurredAt: now },
      );
    }
  });

  const [senderName, locales] = await Promise.all([deps.getSenderName(senderId), deps.getLocales(recipientIds)]);
  const items = await Promise.all(
    rows.map((row) =>
      deliver(deps, {
        row,
        phrase,
        intensity: body.intensity,
        senderName,
        locale: locales.get(row.recipientId) ?? "bn",
      }),
    ),
  );

  return { items };
}

/** 3 per minute and 20 per hour per sender→recipient; one recipient over the limit rejects the whole send. */
async function enforceRateLimits(limiter: Limiter, senderId: string, recipientIds: string[]): Promise<void> {
  for (const recipientId of recipientIds) {
    const key = `nudge:${senderId}:${recipientId}`;
    const minute = await limiter.hit(`${key}:min`, LIMITS.nudgePerMinute);
    const hour = await limiter.hit(`${key}:hour`, LIMITS.nudgePerHour);
    const denied = [minute, hour].filter((r) => !r.allowed);
    if (denied.length === 0) continue;
    const retryAfterSeconds = Math.max(...denied.map((r) => r.retryAfterSeconds));
    throw new HttpError(
      429,
      "nudge_rate_limited",
      RATE_LIMITED_MESSAGE,
      { recipientId, retryAfterSeconds },
      { "Retry-After": String(retryAfterSeconds) },
    );
  }
}

interface Delivery {
  row: NewNudgeRow;
  phrase: Phrase;
  intensity: SendNudge["intensity"];
  senderName: string;
  locale: PhraseLocale;
}

async function deliver(deps: SendNudgeDeps, d: Delivery): Promise<SentNudge> {
  const { row } = d;
  const recipientId = row.recipientId;
  const onError = deps.onError ?? (() => {});
  const quiet = await deps.isQuietNow(recipientId);
  const phrase = phraseText(d.phrase, d.locale);

  if (deps.hub?.isOnline(recipientId)) {
    try {
      await deps.hub.sendToUser(recipientId, {
        t: "nudge",
        nudgeId: row.id,
        from: { id: row.senderId, name: d.senderName },
        phraseId: d.phrase.id,
        phrase,
        intensity: d.intensity,
        quiet,
      });
    } catch (err) {
      onError(err, "nudge socket send");
      return pushNudge(deps, d, phrase, quiet);
    }
    const { state } = await changeNudgeState(deps, row.id, recipientId, { state: "delivered" });
    return { nudgeId: row.id, recipientId, state, quietNow: quiet };
  }

  return pushNudge(deps, d, phrase, quiet);
}

async function pushNudge(deps: SendNudgeDeps, d: Delivery, phrase: string, quiet: boolean): Promise<SentNudge> {
  const { row } = d;
  const { recipientId } = row;
  try {
    await deps.notify({
      kind: "nudge",
      userIds: [recipientId],
      familyId: row.familyId,
      params: { sender: d.senderName, phrase },
      data: {
        nudgeId: row.id,
        senderId: row.senderId,
        senderName: d.senderName,
        phraseId: d.phrase.id,
        phrase,
        intensity: d.intensity,
        quiet,
      },
      push: { priority: quiet ? "normal" : "high", channel: quiet ? "alerts" : "nudge" },
      skipInbox: false,
    });
  } catch (err) {
    // The buzz is stored and its event published; a failed push leaves it `sent` rather than failing the send.
    deps.onError?.(err, "nudge notify");
  }
  return { nudgeId: row.id, recipientId, state: "sent", quietNow: quiet };
}
