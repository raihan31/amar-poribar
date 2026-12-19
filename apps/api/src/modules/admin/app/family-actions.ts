// Staff actions on a family: plan, quota, suspend, unsuspend, transfer, delete (FR-ADM-04, FR-ADM-06, AC-30).
// Every success appends one audit entry with the reason; details hold only non-private values.
import type { z } from "zod";
import {
  DestructiveActionSchema,
  PlanActionSchema,
  QuotaActionSchema,
  ReasonOnlyActionSchema,
  TransferActionSchema,
} from "@amar-poribar/shared";
import type { Db } from "../../../platform/db.js";
import { HttpError } from "../../../platform/errors.js";
import { appendAudit } from "./audit.js";
import type { AdminFamilyDetail, AdminOk } from "./facade-contract.js";

export interface FamilyActionsDeps {
  db: Db;
  clock: () => Date;
  families: {
    getFamilyForAdmin(familyId: string): Promise<AdminFamilyDetail | null>;
    adminSuspend(familyId: string, reason: string, staffId: string): Promise<AdminOk>;
    adminUnsuspend(familyId: string, staffId: string): Promise<AdminOk>;
    adminTransferOwnership(familyId: string, toUserId: string, staffId: string): Promise<AdminOk>;
    adminScheduleDeletion(familyId: string): Promise<AdminOk>;
  };
  billing: {
    adminChangePlan(familyId: string, planId: string, interval?: "month" | "year"): Promise<AdminOk>;
    adminSetQuotaOverride(familyId: string, extraEntries: number, reason: string, staffId?: string): Promise<AdminOk>;
  };
}

export interface ActionCtx {
  staffId: string;
  requestId?: string | undefined;
}

const mask = (id: string) => `•••${id.slice(-4)}`;

/** Maps a failed body parse to the documented codes: `reason_required` and `confirm_mismatch` (both 400). */
function parse<S extends z.ZodType>(schema: S, body: unknown): z.infer<S> {
  const r = schema.safeParse(body ?? {});
  if (r.success) return r.data;
  const paths = r.error.issues.map((i) => i.path[0]);
  if (paths.includes("reason"))
    throw new HttpError(400, "reason_required", "A reason of 10 to 500 characters is required");
  if (paths.includes("confirmFamilyName"))
    throw new HttpError(400, "confirm_mismatch", "Type the family name exactly to confirm");
  throw new HttpError(400, "validation_error", "Invalid request body", {
    fields: r.error.issues.map((i) => i.path.join(".")),
  });
}

export function createFamilyActions(deps: FamilyActionsDeps) {
  async function load(familyId: string): Promise<AdminFamilyDetail> {
    const f = await deps.families.getFamilyForAdmin(familyId);
    if (!f) throw new HttpError(404, "not_found", "Family not found");
    return f;
  }
  const audit = (
    ctx: ActionCtx,
    action: string,
    familyId: string,
    reason: string,
    details: Record<string, unknown> = {},
  ) =>
    deps.db.transaction((tx) =>
      appendAudit(tx, {
        at: deps.clock(),
        staffId: ctx.staffId,
        action,
        targetType: "family",
        targetId: familyId,
        familyId,
        reason,
        requestId: ctx.requestId ?? null,
        details,
      }),
    );
  const confirm = (family: AdminFamilyDetail, typed: string) => {
    if (typed !== family.name) throw new HttpError(400, "confirm_mismatch", "The typed name does not match the family");
  };

  return {
    async changePlan(familyId: string, body: unknown, ctx: ActionCtx): Promise<AdminOk> {
      const b = parse(PlanActionSchema, body);
      await load(familyId);
      await deps.billing.adminChangePlan(familyId, b.planId, b.interval);
      await audit(ctx, "family.change_plan", familyId, b.reason, {
        planId: b.planId,
        ...(b.interval ? { interval: b.interval } : {}),
      });
      return { ok: true };
    },

    async adjustQuota(familyId: string, body: unknown, ctx: ActionCtx): Promise<AdminOk> {
      const b = parse(QuotaActionSchema, body);
      await load(familyId);
      await deps.billing.adminSetQuotaOverride(familyId, b.extraEntries, b.reason, ctx.staffId);
      await audit(ctx, "family.adjust_quota", familyId, b.reason, { extraEntries: b.extraEntries });
      return { ok: true };
    },

    async suspend(familyId: string, body: unknown, ctx: ActionCtx): Promise<AdminOk> {
      const b = parse(DestructiveActionSchema, body);
      const family = await load(familyId);
      confirm(family, b.confirmFamilyName);
      if (family.status === "suspended") throw new HttpError(409, "invalid_state", "The family is already suspended");
      await deps.families.adminSuspend(familyId, b.reason, ctx.staffId);
      await audit(ctx, "family.suspend", familyId, b.reason);
      return { ok: true };
    },

    async unsuspend(familyId: string, body: unknown, ctx: ActionCtx): Promise<AdminOk> {
      const b = parse(ReasonOnlyActionSchema, body);
      const family = await load(familyId);
      if (family.status !== "suspended") throw new HttpError(409, "invalid_state", "The family is not suspended");
      await deps.families.adminUnsuspend(familyId, ctx.staffId);
      await audit(ctx, "family.unsuspend", familyId, b.reason);
      return { ok: true };
    },

    async transferOwnership(familyId: string, body: unknown, ctx: ActionCtx): Promise<AdminOk> {
      const b = parse(TransferActionSchema, body);
      const family = await load(familyId);
      if (!family.members.some((m) => m.userId === b.toUserId))
        throw new HttpError(404, "not_found", "Member not found");
      await deps.families.adminTransferOwnership(familyId, b.toUserId, ctx.staffId);
      await audit(ctx, "family.transfer_ownership", familyId, b.reason, { toUserMasked: mask(b.toUserId) });
      return { ok: true };
    },

    async scheduleDeletion(familyId: string, body: unknown, ctx: ActionCtx): Promise<AdminOk> {
      const b = parse(DestructiveActionSchema, body);
      const family = await load(familyId);
      confirm(family, b.confirmFamilyName);
      await deps.families.adminScheduleDeletion(familyId);
      await audit(ctx, "family.delete", familyId, b.reason);
      return { ok: true };
    },
  };
}

export type FamilyActions = ReturnType<typeof createFamilyActions>;
