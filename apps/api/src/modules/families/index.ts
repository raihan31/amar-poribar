import type { Role } from "@amar-poribar/shared";
import { registerProcessing, RETENTION_LIFE_OF_ACCOUNT, RETENTION_TEXT } from "../../platform/processing-registry.js";
import { HttpError } from "../../platform/errors.js";
import type { ModuleDefinition } from "../../platform/module.js";
import { createAggregates } from "./app/aggregates.js";
import type {
  FamilyAggregate,
  FamilyOverviewStats,
  FamilySummaryPage,
  FamilySummaryRow,
  ListFamilySummariesInput,
} from "./app/aggregates.js";
import {
  createAdminFacade,
  type AdminFamilyDetail,
  type AdminFamilyFilter,
  type AdminFamilyRow,
  type AdminFamilyStatus,
  type AdminOk,
} from "./app/admin-facade.js";
import { onSubscriptionChanged } from "./app/on-subscription-changed.js";
import { registerFamiliesEraseHook } from "./app/privacy-hooks.js";
import { onInviteCreated } from "./app/on-invite-created.js";
import type { InvitePorts } from "./app/ports.js";
import { requireRole } from "./app/require-role.js";
import { suspendFamily, unsuspendFamily } from "./app/suspension.js";
import { transferOwnership, type TransferActor } from "./app/transfer-ownership.js";
import { canAssignRole, canEditAll, canManageMember } from "./domain/roles.js";
import { familiesRoutes } from "./http/families.routes.js";
import { invitesRoutes } from "./http/invite-routes.js";
import { onUserErased } from "./app/on-user-erased.js";
import { deleteScheduledJob, purgeInvitesJob } from "./jobs.js";
import { transferRoutes } from "./http/transfer-routes.js";
import { membersRoutes } from "./http/members.routes.js";
import { familiesRepo } from "./infra/families.repo.js";
import { memberRepo, type FamilySummary, type MembershipSummary } from "./infra/member-repo.js";
export * from "./events.js";

export type { FamilyAggregate, FamilyOverviewStats, FamilySummaryPage, FamilySummaryRow, ListFamilySummariesInput };
export type { AdminFamilyDetail, AdminFamilyFilter, AdminFamilyRow, AdminFamilyStatus, AdminOk };
export type { FamilySummary, MembershipSummary, InvitePorts, TransferActor };
export { canAssignRole, canEditAll, canManageMember };
export { SUSPENDED_MESSAGE_BN, SUSPENDED_MESSAGE_EN } from "./app/require-role.js";

/** Public surface of the families module. Other modules may import only this file (SRS R1). */
export interface FamiliesFacade {
  readonly name: "families";
  /** Deletes unaccepted invites that expired or were revoked before `before`; returns the count (FR-PRIV-06). */
  purgeExpiredInvites(before: Date): Promise<number>;
  /** 404 for non-members, 403 for an insufficient role. */
  requireRole(
    familyId: string,
    userId: string,
    minRole: Role,
    opts?: { write?: boolean },
  ): Promise<{ role: Role; family: FamilySummary }>;
  /** The user's families with role, status, member limit and member count (family switcher, F2). */
  listMemberships(userId: string): Promise<MembershipSummary[]>;
  listMemberIds(familyId: string): Promise<string[]>;
  /** Every user who belongs to at least one family, ascending by id, ids greater than `after` (daily reminder). */
  listMemberUserIds(after: string | null, limit: number): Promise<string[]>;
  isMember(familyId: string, userId: string): Promise<boolean>;
  isSuspended(familyId: string): Promise<boolean>;
  /** Current members with their display names, visible only to a family member. */
  listMemberDisplayNames(familyId: string, actorId: string): Promise<Map<string, string>>;
  getMemberRoles(familyId: string): Promise<Map<string, Role>>;
  /** Display name (else phone) per user id; ids without a user are absent. Ledger uses it for member breakdowns. */
  getUserLabels(userIds: readonly string[]): Promise<Map<string, string>>;
  /** Temporary home; moves to billing in T-BILL. */
  getAiQuota(familyId: string): Promise<{ quotaMonth: number; plan: string }>;
  canEditAll(role: Role): boolean;
  canAssignRole(actor: Role, target: Role): boolean;
  canManageMember(actor: Role, current: Role): boolean;
  /**
   * FR-PRIV-04 precondition: owned families split into `blocking` (other members, no other owner) and `solo`
   * (no other member; scheduled for deletion with the user).
   */
  ownedFamiliesForErasure(userId: string): Promise<{
    blocking: { id: string; name: string }[];
    solo: { id: string; name: string }[];
  }>;
  /** FR-FAM-07. Users must be the owner and pick an admin; staff may pick any member (`by: "staff"`). */
  transferOwnership(
    familyId: string,
    toUserId: string,
    actor: TransferActor,
  ): Promise<{ familyId: string; owner: string }>;
  /** FR-FAM-09. Marks the family read-only and publishes `families.FamilySuspended.v1`. @staff-safe */
  suspendFamily(familyId: string, reason: string, actor: TransferActor): Promise<void>;
  /** Lifts the suspension and publishes `families.FamilyUnsuspended.v1`. @staff-safe */
  unsuspendFamily(familyId: string, actor: TransferActor): Promise<void>;
  /** FR-ADM-02. Newest first; `cursor` is the `nextCursor` of the previous page. @staff-safe */
  listFamilySummaries(input: ListFamilySummariesInput): Promise<FamilySummaryPage>;
  /** FR-ADM-03. Members with masked phones only; null when the family does not exist. @staff-safe */
  getFamilyAggregate(familyId: string): Promise<FamilyAggregate | null>;
  /** @staff-safe */
  countFamilies(): Promise<number>;
  /** FR-ADM-02. Totals plus new families per Dhaka week (Monday start), oldest first, `weeks` items. @staff-safe */
  getOverviewStats(opts: { now: Date; weeks: number }): Promise<FamilyOverviewStats>;
  /** FR-ADM-04. Families with no member holding the owner role. @staff-safe */
  listFamiliesWithoutOwner(): Promise<FamilySummaryRow[]>;
  /** FR-ADM-02. Rows carry counts, masked phone, plan and status only. @staff-safe */
  listFamiliesForAdmin(filter: AdminFamilyFilter): Promise<{ items: AdminFamilyRow[]; nextCursor: string | null }>;
  /** FR-ADM-03. Members as initials and masked phones; null when the family does not exist. @staff-safe */
  getFamilyForAdmin(familyId: string): Promise<AdminFamilyDetail | null>;
  /** @staff-safe */
  adminSuspend(familyId: string, reason: string, staffId: string): Promise<AdminOk>;
  /** @staff-safe */
  adminUnsuspend(familyId: string, staffId: string): Promise<AdminOk>;
  /** @staff-safe */
  adminTransferOwnership(familyId: string, toUserId: string, staffId: string): Promise<AdminOk>;
  /** Stub until the erasure timer lands (T-PRIV). @staff-safe */
  adminScheduleDeletion(familyId: string): Promise<AdminOk>;
  /** Called by ledger at registration to supply `ledger.getLastActivity` (families does not import ledger). */
  bindActivityPort(port: { getLastActivity(familyId: string): Promise<Date | null> }): void;
  /** Called by notifications at registration to supply `notify` for invite delivery (families imports neither). */
  bindInvitePorts(ports: Pick<InvitePorts, "notify">): void;
}

declare module "../../platform/module.js" {
  interface Facades {
    families: FamiliesFacade;
  }
}

export const familiesModule: ModuleDefinition<FamiliesFacade> = {
  name: "families",
  dependsOn: ["identity"],
  register(app, ctx) {
    const identity = ctx.facades.identity;
    if (!identity) throw new Error("families: identity must be registered first");
    const bus = ctx.bus;
    const publicWebUrl = (ctx.config as { publicWebUrl?: string } | undefined)?.publicWebUrl ?? "http://localhost:3000";
    const deps = { db: ctx.db, bus, identity, clock: ctx.clock, publicWebUrl };
    let activity: ((familyId: string) => Promise<Date | null>) | undefined;
    const aggregates = createAggregates({
      db: ctx.db,
      identity,
      lastActivity: async (familyId) => (activity ? activity(familyId) : null),
    });
    ctx.bus.on("billing.SubscriptionChanged.v1", "families.apply-plan", (e) =>
      onSubscriptionChanged({ db: ctx.db, clock: ctx.clock }, e.payload),
    );
    ctx.bus.on("identity.UserErased.v1", "families.on-user-erased", (e) =>
      onUserErased({ db: ctx.db, bus, clock: ctx.clock }, e.payload.userId),
    );
    let notify: InvitePorts["notify"] | undefined;
    const invitePorts = (): InvitePorts | undefined =>
      notify
        ? {
            notify,
            smsSend: async (phone, text) => {
              await ctx.ports.sms.send({ to: phone, text, kind: "invite" });
            },
          }
        : undefined;
    ctx.bus.on("families.InviteCreated.v1", "families.deliver-invite", (e) =>
      onInviteCreated({ db: ctx.db, identity, ports: invitePorts, publicWebUrl }, e),
    );
    registerFamiliesEraseHook({ db: ctx.db, bus, identity }, ctx.privacyHooks);
    ctx.jobs.register(purgeInvitesJob({ db: ctx.db, clock: ctx.clock }));
    const admin = createAdminFacade(deps, aggregates);
    ctx.jobs.register(deleteScheduledJob({ db: ctx.db, bus, clock: ctx.clock }));
    familiesRoutes(app, deps);
    invitesRoutes(app, deps);
    membersRoutes(app, deps);
    transferRoutes(app, deps);
    return {
      name: "families",
      purgeExpiredInvites: (before) => familiesRepo.purgeInvites(ctx.db, before),
      requireRole: (familyId, userId, minRole, opts) => requireRole(ctx.db, familyId, userId, minRole, opts),
      listMemberships: (userId) => memberRepo.listForUser(ctx.db, userId),
      async listMemberIds(familyId) {
        return (await memberRepo.listMembers(ctx.db, familyId)).map((m) => m.userId);
      },
      listMemberUserIds: (after, limit) => memberRepo.listUserIdsPage(ctx.db, after, limit),
      async isSuspended(familyId) {
        return (await familiesRepo.status(ctx.db, familyId)) === "suspended";
      },
      async isMember(familyId, userId) {
        return (await memberRepo.memberRole(ctx.db, familyId, userId)) !== null;
      },
      async listMemberDisplayNames(familyId, actorId) {
        const ids = (await memberRepo.listMembersWithJoined(ctx.db, familyId)).map((member) => member.userId);
        if (!ids.includes(actorId)) throw new HttpError(404, "not_found", "Family not found");
        const names = await identity.getUserDisplayNames(ids);
        return new Map(ids.map((id) => [id, names.get(id) ?? ""]));
      },
      async getMemberRoles(familyId) {
        return new Map((await memberRepo.listMembers(ctx.db, familyId)).map((m) => [m.userId, m.role]));
      },
      async getUserLabels(userIds) {
        const users = await Promise.all([...new Set(userIds)].map((id) => identity.getUserBasics(id)));
        const labels = new Map<string, string>();
        for (const u of users) {
          const label = u?.name ?? u?.phone;
          if (u && label) labels.set(u.id, label);
        }
        return labels;
      },
      async getAiQuota(familyId) {
        const q = await familiesRepo.aiQuota(ctx.db, familyId);
        if (!q) throw new HttpError(404, "not_found", "Family not found");
        return q;
      },
      ownedFamiliesForErasure: (userId) => memberRepo.ownedForErasure(ctx.db, userId),
      transferOwnership: (familyId, toUserId, actor) => transferOwnership(deps, { familyId, toUserId, actor }),
      suspendFamily: (familyId, reason, actor) => suspendFamily(deps, familyId, reason, actor),
      unsuspendFamily: (familyId, actor) => unsuspendFamily(deps, familyId, actor),
      listFamilySummaries: (input) => aggregates.listFamilySummaries(input),
      getFamilyAggregate: (familyId) => aggregates.getFamilyAggregate(familyId),
      countFamilies: () => aggregates.countFamilies(),
      getOverviewStats: (opts) => aggregates.getOverviewStats(opts),
      listFamiliesWithoutOwner: () => aggregates.listFamiliesWithoutOwner(),
      ...admin,
      bindActivityPort: (port) => {
        activity = (familyId) => port.getLastActivity(familyId);
      },
      canEditAll,
      canAssignRole,
      canManageMember,
      bindInvitePorts: (ports) => {
        notify = ports.notify;
      },
    };
  },
};

registerProcessing({
  module: "families",
  dataTypes: ["family name", "member names and roles", "invite codes"],
  purpose: "Family membership and invitations",
  legalBasis: "Contract",
  retention: `${RETENTION_TEXT.invite} for expired invites; otherwise ${RETENTION_LIFE_OF_ACCOUNT}`,
  processors: ["hosting"],
  crossBorder: false,
});
