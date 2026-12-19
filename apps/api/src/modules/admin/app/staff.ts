import type { Db } from "../../../platform/db.js";
import { HttpError } from "../../../platform/errors.js";
import type { Mailer } from "../../../platform/mailer.js";
import { PERMISSIONS, type StaffRole } from "../domain/permissions.js";
import { appendAudit } from "../infra/audit-writer.js";
import { createStaffAdminRepo, type StaffAdminRow } from "../infra/staff-admin-repo.js";
import type { StaffAuth } from "./staff-auth.js";

export const STAFF_INVITE_DAYS = 7;

export type StaffStatus = "active" | "invited" | "disabled" | "locked";

export interface StaffItem {
  id: string;
  name: string;
  email: string;
  role: string;
  totpEnabled: boolean;
  lastLoginAt: string | null;
  status: StaffStatus;
}

export interface StaffDeps {
  db: Db;
  clock: () => Date;
  auth: StaffAuth;
  mailer: Mailer;
  /** Base URL of the admin console, used for the invite link. */
  adminUrl: string;
}

/** Permission table for display: every permission with the roles that hold it (T-ADM-03). */
export function permissionMatrix(): { permission: string; roles: string[] }[] {
  return Object.entries(PERMISSIONS).map(([permission, roles]) => ({ permission, roles: [...roles] }));
}

export function createStaffAdmin(deps: StaffDeps) {
  const repo = createStaffAdminRepo(deps.db);
  const audit = (
    staffId: string,
    action: string,
    targetId: string,
    reason: string,
    requestId: string | undefined,
    details: Record<string, unknown>,
  ) =>
    appendAudit(
      deps.db,
      { staffId, action, targetType: "staff", targetId, reason, requestId: requestId ?? null, details },
      deps.clock(),
    );
  const notFound = () => new HttpError(404, "not_found", "Staff member not found");
  const view = (r: StaffAdminRow) => ({ id: r.id, email: r.email, role: r.role, disabled: r.disabledAt !== null });

  return {
    async list(): Promise<{ items: StaffItem[]; matrix: ReturnType<typeof permissionMatrix> }> {
      const now = deps.clock();
      const [staff, invites] = await Promise.all([repo.listStaff(), repo.listOpenInvites(now)]);
      const items: StaffItem[] = staff.map((s) => ({
        id: s.id,
        name: s.name,
        email: s.email,
        role: s.role,
        totpEnabled: s.totpEnabled,
        lastLoginAt: s.lastLoginAt?.toISOString() ?? null,
        status: s.disabledAt ? "disabled" : s.lockedUntil && s.lockedUntil > now ? "locked" : "active",
      }));
      for (const i of invites)
        items.push({
          id: i.id,
          name: i.name || i.email,
          email: i.email,
          role: i.role,
          totpEnabled: false,
          lastLoginAt: null,
          status: "invited",
        });
      return { items, matrix: permissionMatrix() };
    },

    /** Creates a 7 day invite and emails the link; the token is never returned. */
    async invite(
      actorId: string,
      input: { email: string; role: StaffRole; reason: string },
      requestId?: string,
    ): Promise<{ inviteId: string; expiresAt: string }> {
      const { token, expiresAt, inviteId } = await deps.auth.createInvite({
        email: input.email,
        name: "",
        role: input.role,
        createdBy: actorId,
        ttlHours: STAFF_INVITE_DAYS * 24,
      });
      try {
        await deps.mailer.send({
          to: input.email,
          subject: "You are invited to the Amar Poribar staff console",
          text:
            `You have been invited as ${input.role.replace("_", " ")}.\n\n` +
            `Set your password and authenticator here (valid ${STAFF_INVITE_DAYS} days):\n` +
            `${deps.adminUrl}/accept-invite?token=${token}\n`,
        });
      } catch {
        throw new HttpError(502, "mail_failed", "The invite email could not be sent");
      }
      await audit(actorId, "staff.invite", inviteId, input.reason, requestId, {
        email: input.email,
        role: input.role,
        expiresAt: expiresAt.toISOString(),
      });
      return { inviteId, expiresAt: expiresAt.toISOString() };
    },

    async update(
      actorId: string,
      id: string,
      change: { role?: StaffRole | undefined; disabled?: boolean | undefined; reason: string },
      requestId?: string,
    ) {
      if (id === actorId) throw new HttpError(409, "self_change", "You cannot change or disable your own account");
      const { reason, ...rest } = change;
      const res = await repo.update(
        id,
        {
          ...(rest.role !== undefined ? { role: rest.role } : {}),
          ...(rest.disabled !== undefined ? { disabled: rest.disabled } : {}),
        },
        deps.clock(),
      );
      if (!res.ok) {
        if (res.reason === "not_found") throw notFound();
        throw new HttpError(409, "last_owner", "At least one active Staff Owner must remain");
      }
      await audit(actorId, "staff.update", id, reason, requestId, { before: view(res.before), after: view(res.after) });
      return { id, role: res.after.role, status: res.after.disabledAt ? "disabled" : "active" };
    },

    async resetTotp(actorId: string, id: string, reason: string, requestId?: string): Promise<void> {
      await deps.auth.resetTotp(id);
      await audit(actorId, "staff.reset_totp", id, reason, requestId, {});
    },

    async unlock(actorId: string, id: string, reason: string, requestId?: string): Promise<void> {
      if (!(await repo.unlock(id))) throw notFound();
      await audit(actorId, "staff.unlock", id, reason, requestId, {});
    },
  };
}

export type StaffAdmin = ReturnType<typeof createStaffAdmin>;
