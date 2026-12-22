import type { Role } from "@amar-poribar/shared";
import type { EventBus } from "../../../platform/events/bus.js";
import type { InvitePorts } from "../../families/index.js";
import { NOTIFICATION_HANDLERS as H, type BillDueEvent } from "../events.js";
import type { Profile } from "./notifier.js";
import type { NotifyInput, NotifyResult } from "./notify-types.js";

/** What the event handlers need; wired from the facades in `index.ts` (names via facades only, step 2). */
export interface HandlerDeps {
  notify(input: NotifyInput): Promise<NotifyResult>;
  /** `families.getMemberRoles`: an unknown family is an empty map. */
  getMemberRoles(familyId: string): Promise<Map<string, Role>>;
  /** `identity.getUser`: null for a missing or erased user. */
  getProfile(userId: string): Promise<Pick<Profile, "locale"> | null>;
  clock: () => Date;
  warn(msg: string, details?: Record<string, unknown>): void;
}

type Locale = "bn" | "en";

const DAY_MS = 86_400_000;

/** Display names of the seeded plans (billing.plans); unknown keys fall back to the key itself. */
const PLAN_LABELS: Record<string, Record<Locale, string>> = {
  free: { bn: "ফ্রি", en: "Free" },
  plus: { bn: "পরিবার প্লাস", en: "Poribar Plus" },
  probashi: { bn: "প্রবাসী", en: "Probashi" },
};

const dhakaDate = (d: Date): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(d);

/** Whole days from `today` to `dueOn` (both YYYY-MM-DD); never negative. */
export function daysUntil(dueOn: string, today: string): number {
  const diff = Math.round((Date.parse(`${dueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
  return Number.isFinite(diff) ? Math.max(0, diff) : 0;
}

/** "14 ফেব্রুয়ারি" / "14 February" for an ISO instant, in Asia/Dhaka. */
export function dateLabel(iso: string, locale: Locale): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
    timeZone: "Asia/Dhaka",
    day: "numeric",
    month: "long",
  }).format(d);
}

export const isAdmin = (role: Role) => role === "owner" || role === "admin";

/** The facts of one bill reminder (from `recurring.BillDue.v1` or the bill reminder sweep). */
export interface BillDueFacts {
  familyId: string;
  templateId: string;
  name: string;
  amountPaisa: number;
  dueOn: string;
  days: number;
}

/** Prefix shared by every `bill_due` dedupe key of one bill occurrence, whatever the day count. */
export const billDuePrefix = (templateId: string, dueOn: string) => `bill:${templateId}:${dueOn}:`;

/** One `bill_due` notification (FR-NOT-03, FR-REC-03); the event handler and the safety-net sweep share it. */
export function billDueNotification(p: BillDueFacts): Omit<NotifyInput, "userIds"> {
  return {
    familyId: p.familyId,
    kind: "bill_due",
    params: { name: p.name, days: p.days, amount: p.amountPaisa },
    data: {
      familyId: p.familyId,
      templateId: p.templateId,
      dueOn: p.dueOn,
      daysBefore: p.days,
      amountPaisa: p.amountPaisa,
    },
    dedupeKey: `${billDuePrefix(p.templateId, p.dueOn)}${p.days}`,
    push: { priority: "normal", channel: "reminders" },
  };
}

/**
 * Event handlers that turn other modules' facts into notifications (T-NOTIF-07, FR-BUD-02, FR-NOT-01, FR-NOT-03).
 * Handlers are idempotent through each notification's `dedupeKey`, and never throw for missing users or families
 * (they log `warn` and return) so the outbox does not retry forever.
 */
export function registerNotificationHandlers(bus: EventBus, deps: HandlerDeps): void {
  /** Recipients grouped by their locale, so copy that comes from the payload can be localised. */
  async function byLocale(userIds: readonly string[], what: string): Promise<Map<Locale, string[]>> {
    const groups = new Map<Locale, string[]>();
    for (const id of new Set(userIds)) {
      const profile = await deps.getProfile(id);
      if (!profile) {
        deps.warn(`notifications: ${what}: user not found`, { userId: id });
        continue;
      }
      const locale: Locale = profile.locale === "en" ? "en" : "bn";
      groups.set(locale, [...(groups.get(locale) ?? []), id]);
    }
    return groups;
  }

  async function familyAdmins(familyId: string, what: string, ownerOnly = false): Promise<string[]> {
    const roles = await deps.getMemberRoles(familyId);
    const ids = [...roles].filter(([, r]) => (ownerOnly ? r === "owner" : isAdmin(r))).map(([id]) => id);
    if (ids.length === 0) deps.warn(`notifications: ${what}: no recipients in family`, { familyId });
    return ids;
  }

  async function send(
    userIds: readonly string[],
    what: string,
    build: (locale: Locale) => Omit<NotifyInput, "userIds">,
  ): Promise<void> {
    for (const [locale, ids] of await byLocale(userIds, what)) {
      await deps.notify({ ...build(locale), userIds: ids });
    }
  }

  bus.on("budgeting.BudgetThresholdCrossed.v1", H.budget, async (e) => {
    const p = e.payload;
    const admins = await familyAdmins(p.familyId, "budget threshold");
    await send(admins, "budget threshold", (locale) => ({
      familyId: p.familyId,
      kind: "budget_threshold",
      params: {
        category: locale === "en" ? p.categoryNameEn : p.categoryNameBn,
        threshold: p.threshold,
        over: Math.max(0, p.spentPaisa - p.limitPaisa),
      },
      data: {
        familyId: p.familyId,
        budgetId: p.budgetId ?? p.budgetKey,
        categoryId: p.categoryId,
        month: p.month,
        threshold: p.threshold,
        level: p.level,
        spentPaisa: p.spentPaisa,
        limitPaisa: p.limitPaisa,
        // FR-BUD-06: the app offers "tell someone" with this phrase, addressed to the family's admins.
        suggestNudge: {
          phraseId: "budget_over",
          recipients: admins,
          ...(p.budgetId ? { source: "budget_alert", sourceRef: p.budgetId } : {}),
        },
      },
      dedupeKey: `budget:${p.budgetKey}:${p.month}:${p.threshold}`,
      push: { priority: "normal", channel: "alerts" },
    }));
  });

  bus.on("recurring.BillDue.v1", H.bill, async (e) => {
    const p: BillDueEvent = e.payload;
    const dueOn = p.dueOn ?? p.dueDate;
    const days = p.daysUntil ?? p.daysBefore ?? daysUntil(dueOn, dhakaDate(deps.clock()));
    const admins = await familyAdmins(p.familyId, "bill due");
    await send(admins, "bill due", () =>
      billDueNotification({
        familyId: p.familyId,
        templateId: p.templateId,
        name: p.name,
        amountPaisa: p.amountPaisa,
        dueOn,
        days,
      }),
    );
  });

  bus.on("billing.SubscriptionChanged.v1", H.plan, async (e) => {
    const p = e.payload;
    const owners = await familyAdmins(p.familyId, "plan changed", true);
    await send(owners, "plan changed", (locale) => ({
      familyId: p.familyId,
      kind: "plan_changed",
      params: { plan: PLAN_LABELS[p.planKey]?.[locale] ?? p.planKey },
      data: { familyId: p.familyId, planKey: p.planKey },
      dedupeKey: `plan:${e.id}`,
      push: { priority: "normal", channel: "alerts" },
    }));
  });

  bus.on("billing.RenewalDue.v1", H.plan, async (e) => {
    const p = e.payload;
    const owners = await familyAdmins(p.familyId, "renewal reminder", true);
    await send(owners, "renewal reminder", (locale) => ({
      familyId: p.familyId,
      kind: "plan_changed",
      params: { plan: PLAN_LABELS[p.planKey]?.[locale] ?? p.planKey, reason: p.reason },
      data: { familyId: p.familyId, planKey: p.planKey, reason: p.reason, periodEnd: p.periodEnd },
      dedupeKey: `renewal:${e.id}`,
      push: { priority: "normal", channel: "alerts" },
    }));
  });

  bus.on("privacy.ErasureRequested.v1", H.privacy, async (e) => {
    const p = e.payload;
    await send([p.userId], "erasure scheduled", (locale) => ({
      kind: "erasure_scheduled",
      params: { date: dateLabel(p.graceUntil, locale) },
      data: { requestId: p.requestId, graceUntil: p.graceUntil },
      dedupeKey: `erasure:${p.requestId}`,
      push: { priority: "normal", channel: "alerts" },
    }));
  });

  bus.on("privacy.ExportReady.v1", H.privacy, async (e) => {
    const p = e.payload;
    await send([p.userId], "export ready", () => ({
      kind: "export_ready",
      params: {},
      // The app opens this path (authenticated) to get a fresh presigned URL while the file exists (7 days).
      data: { requestId: p.requestId, link: `/v1/me/export/${p.requestId}`, expiresAt: p.downloadAvailableUntil },
      dedupeKey: `export:${p.requestId}`,
      push: { priority: "normal", channel: "alerts" },
    }));
  });

  bus.on("lending.DharDue.v1", H.dhar, async (e) => {
    const p = e.payload;
    await send([p.createdBy], "dhar due", () => ({
      familyId: p.familyId,
      kind: "dhar_due",
      params: { name: p.personName, amount: p.remainingPaisa },
      data: { familyId: p.familyId, dharId: p.dharId, dueOn: p.dueOn, daysBefore: p.daysBefore },
      dedupeKey: `dhar:${p.dharId}:${p.daysBefore}`,
      push: { priority: "normal", channel: "reminders" },
    }));
  });
}

/**
 * Invite to an existing account (FR-FAM-06, `notif.invite`). `families` owns the `families.InviteCreated.v1`
 * subscription (T-FAM-05: delivery claim, account lookup, SMS for unknown phones) and calls this through its
 * invite port, so a phone invite is delivered exactly once.
 */
export async function deliverInvite(
  deps: Pick<HandlerDeps, "notify">,
  args: Parameters<InvitePorts["notify"]>[0],
): Promise<void> {
  const { token, inviteId, familyId, role } = args.data;
  await deps.notify({
    userIds: [args.userId],
    ...(familyId ? { familyId } : {}),
    kind: "invite",
    params: args.params,
    data: { token, familyId, role },
    dedupeKey: `invite:${inviteId ?? token}`,
    push: { priority: "high", channel: "alerts" },
  });
}
