import type { CreateTransactionInput, Role, SyncTransaction } from "@amar-poribar/shared";
import { registerProcessing, RETENTION_TEXT } from "../../platform/processing-registry.js";
import type { Tx } from "../../platform/events/bus.js";
import type { ModuleContext, ModuleDefinition } from "../../platform/module.js";
import { createTransaction } from "./app/create-transaction.js";
import type { LedgerDeps } from "./app/deps.js";
import { applyRemoteChange, type ApplyResult } from "./app/apply-remote-change.js";
import { checkClockDrift } from "./app/check-clock-drift.js";
import {
  assertRefs,
  countTransactions,
  getCategoriesByKeys,
  getLastActivity,
  hasLoggedToday,
  listAccounts,
  listCategories,
  listVisibleTransactions,
  countActiveFamilies,
  countActiveFamiliesBetween,
} from "./app/queries.js";
import { getLedgerCounts, type LedgerCounts } from "./infra/staff-counts.js";
import { registerLedgerEraseHook } from "./app/privacy-hooks.js";
import { onFamilyDeleted } from "./app/on-family-deleted.js";
import type { Viewer } from "./domain/viewer.js";
import type { VisibleFilter } from "./infra/query-repo.js";
import { listChangesSince, type ChangesPage } from "./app/list-changes.js";
import { askQueries, type AskQueries } from "./app/ask-queries.js";
import { getMonthTotals, getRangeTotals, type MonthTotals, type RangeTotals } from "./app/month-totals.js";
import { remittanceByMonth, type RemittanceByMonth } from "./app/remittance.js";
import { getMonthlySeries, type MonthlyPoint } from "./app/series.js";
import { seedDefaults } from "./app/seed-defaults.js";
import { currentDhakaMonth, dayRange, monthRange, monthsBetween, previousMonth } from "../../platform/time/month.js";
import { nextHlc } from "../../platform/hlc.js";
import { purgeDeletedBefore, purgeDeletedJob } from "./jobs.js";
import { listAccountsWithBalance, type AccountDto as AccountWithBalance } from "./app/list-accounts.js";
import { accountsRoutes } from "./http/accounts.routes.js";
import { categoriesRoutes } from "./http/categories.routes.js";
import { attachmentRoutes } from "./http/attachment-routes.js";
import { transactionsRoutes } from "./http/transactions.routes.js";
import { merchantRuleRoutes } from "./http/merchant-rule-routes.js";
import { matchMerchantRule, type MerchantMatch } from "./app/merchant-rules.js";
import { splitRoutes } from "./http/split-routes.js";
import type { Account, Category } from "./infra/catalog.repo.js";
import { totalsRepo, type ExportRow } from "./infra/totals.repo.js";
import { transactionsRepo, type Transaction } from "./infra/transactions.repo.js";
import { queryRepo } from "./infra/query-repo.js";
export * from "./events.js";

export type { LedgerCounts };
export type {
  Account,
  Account as AccountDto,
  Category as CategoryDto,
  Transaction as TransactionDto,
  ApplyResult,
  AccountWithBalance,
  MerchantMatch,
  AskQueries,
  Category,
  ChangesPage,
  ExportRow,
  MonthlyPoint,
  MonthTotals,
  RangeTotals,
  RemittanceByMonth,
  Transaction,
  Viewer,
  VisibleFilter,
};
export { currentDhakaMonth, dayRange, monthRange, monthsBetween, previousMonth, nextHlc };

/** Public surface of the ledger module. Other modules may import only this file (SRS R1). */
export interface LedgerFacade {
  readonly name: "ledger";
  /** Income, expense and breakdowns for a month, as visible to `viewer` (FR-TXN-05). */
  getMonthTotals(familyId: string, viewer: Viewer, month: string): Promise<MonthTotals>;
  /** Income, expense and per-category expense in `[from, to)` as visible to `viewer` (festival budgets). */
  getRangeTotals(familyId: string, viewer: Viewer, from: Date, to: Date): Promise<RangeTotals>;
  /** Zero-filled monthly income and expense (with per-category-key split) from `fromMonth` to `toMonth` inclusive. */
  getMonthlySeries(familyId: string, viewer: Viewer, fromMonth: string, toMonth: string): Promise<MonthlyPoint[]>;
  /** Newest first unless `order: "asc"`, keyset-paged with `after`; other members' private entries are excluded (FR-TXN-05). */
  listVisibleTransactions(familyId: string, viewer: Viewer, filter: VisibleFilter): Promise<Transaction[]>;
  /** Read-only queries for the Ask feature; other members' private entries are never read (FR-TXN-05). */
  askQueries(familyId: string, userId: string): AskQueries;
  listCategories(familyId: string, opts: { includeHidden: boolean }): Promise<Category[]>;
  listAccounts(familyId: string, opts: { includeArchived: boolean }): Promise<Account[]>;
  /** Accounts as E1 shows them: balance is null where `role` and `userId` may not see it (T-LED-08). */
  listAccountsWithBalance(
    familyId: string,
    viewer: { userId: string; role: Role },
    opts: { includeArchived: boolean },
  ): Promise<AccountWithBalance[]>;
  getCategoriesByKeys(familyId: string, keys: readonly string[]): Promise<Category[]>;
  /** `max(updated_at)` over the family's transactions, or null when it has none. */
  getLastActivity(familyId: string): Promise<Date | null>;
  countTransactions(familyId: string): Promise<number>;
  /** Transaction count of the last 30 days and nothing else (FR-ADM-04). @staff-safe */
  getLedgerCounts(familyId: string): Promise<LedgerCounts>;
  /** @staff-safe Families with at least one transaction in `month` (YYYY-MM, Dhaka); a count only. */
  countActiveFamilies(month: string): Promise<number>;
  /** @staff-safe Families with at least one transaction in `[from, to)`; a count only (FR-ADM-02). */
  countActiveFamiliesBetween(from: Date, to: Date): Promise<number>;
  /** Read public expense fields while locking concurrent transaction edits until the card commits. */
  lockPublicExpenseForChat(
    tx: Tx,
    familyId: string,
    transactionId: string,
  ): Promise<{
    by: string;
    amountPaisa: number;
    category: string;
    categoryEn: string;
  } | null>;
  /** True when a live (not deleted) transaction `id` belongs to the family; reveals no content (FR-LEND-04). */
  transactionExists(familyId: string, id: string): Promise<boolean>;
  /** FR-NOT-02: the user created a transaction (any family) on this Asia/Dhaka date, YYYY-MM-DD. */
  hasLoggedToday(userId: string, dhakaDate: string): Promise<boolean>;
  /** Same rules as POST: member role, refs, HLC stamp and event. A retry with the same client id returns the row. */
  createTransaction(familyId: string, actor: { userId: string }, input: CreateTransactionInput): Promise<Transaction>;
  /** 400 `invalid_category` / `invalid_account` unless the category and account belong to this family. */
  assertRefs(
    familyId: string,
    refs: { categoryId?: string | null | undefined; accountId?: string | null | undefined },
  ): Promise<void>;
  /** Oldest first; other members' private entries are excluded (FR-TXN-05). */
  listForExport(familyId: string, userId: string, range: { start: Date; end: Date }): AsyncIterable<ExportRow>;
  /** Remittance received vs. spending for each month from `from` to `to` (YYYY-MM, inclusive). */
  remittanceByMonth(familyId: string, userId: string, from: string, to: string): Promise<RemittanceByMonth>;
  /** Sync download: tombstones included, other members' private rows excluded; `lastSeq` is the next cursor. */
  /** Highest `sync_seq` the purge job removed for the family; 0 when nothing was ever purged (T-SYNC-03). */
  purgedThroughSeq(familyId: string): Promise<number>;
  /** Hard-deletes transactions soft-deleted before `before` with their receipts; returns the count (FR-PRIV-06). */
  purgeDeletedTransactions(before: Date): Promise<number>;
  listChangesSince(familyId: string, viewerUserId: string, cursorSeq: number, limit?: number): Promise<ChangesPage>;
  /** Merge one device row (greater HLC wins). Publishes the matching ledger event only when `applied`. */
  applyRemoteChange(
    familyId: string,
    actor: { userId: string; role: Role },
    change: SyncTransaction,
  ): Promise<ApplyResult>;
  /** Throws `ClockDriftError` when any HLC is more than 24h ahead of `nowMs`. */
  checkClockDrift(hlcs: string[], nowMs: number): void;
  /** Family correction rule for a merchant text: longest pattern at token boundaries, newest on a tie (T-LED-11). */
  matchMerchantRule(familyId: string, text: string): Promise<MerchantMatch | null>;
  /** Runs inside the caller's transaction; also registered for `families.FamilyCreated.v1`. */
  seedDefaults(tx: Tx, familyId: string, ownerUserId?: string | null): Promise<void>;
}

declare module "../../platform/module.js" {
  interface Facades {
    ledger: LedgerFacade;
  }
}

export const ledgerModule: ModuleDefinition<LedgerFacade> = {
  name: "ledger",
  dependsOn: ["families"],
  register(app, ctx) {
    const families = ctx.facades.families;
    if (!families) throw new Error("ledger: families must be registered first");
    const deps: LedgerDeps = { db: ctx.db, clock: ctx.clock, bus: ctx.bus, families, storage: ctx.storage };
    // Some unit fixtures build a partial context without the registry.
    if ((ctx as Partial<ModuleContext>).privacyHooks) {
      registerLedgerEraseHook({ db: ctx.db, storage: ctx.storage }, ctx.privacyHooks);
    }
    ctx.jobs.register(
      purgeDeletedJob({
        db: ctx.db,
        storage: ctx.storage,
        clock: ctx.clock,
        logger: ctx.logger,
        onPurged: (ctx.config as { metrics?: { ledgerPurged?: (n: number) => void } }).metrics?.ledgerPurged,
      }),
    );
    families.bindActivityPort({ getLastActivity: (familyId) => getLastActivity(deps, familyId) });
    accountsRoutes(app, deps);
    categoriesRoutes(app, deps);
    // Registered first: `/transactions/split` must not be read as a transaction id.
    splitRoutes(app, deps);
    transactionsRoutes(app, deps);
    attachmentRoutes(app, deps);
    merchantRuleRoutes(app, deps);
    // Invariant, not a notification: a family without categories must not exist (SRS §3.5).
    ctx.bus.onInTx("families.FamilyCreated.v1", (event, tx) =>
      seedDefaults(tx, event.payload.familyId, event.payload.ownerUserId),
    );
    // The event is declared by families (T-FAM); the payload is read defensively until its type exists.
    ctx.bus.on("families.FamilyDeleted.v1", "ledger.delete-family-data", async (event, hctx) => {
      const { familyId } = event.payload;
      await onFamilyDeleted(hctx.db, ctx.storage, familyId);
    });
    return {
      name: "ledger",
      getMonthTotals: (familyId, viewer, month) => getMonthTotals(deps, familyId, viewer, month),
      getRangeTotals: (familyId, viewer, from, to) => getRangeTotals(deps, familyId, viewer, from, to),
      getMonthlySeries: (familyId, viewer, from, to) => getMonthlySeries(deps, familyId, viewer, from, to),
      listVisibleTransactions: (familyId, viewer, filter) => listVisibleTransactions(deps, familyId, viewer, filter),
      askQueries: (familyId, userId) => askQueries(deps, familyId, userId),
      listCategories: (familyId, opts) => listCategories(deps, familyId, opts),
      listAccounts: (familyId, opts) => listAccounts(deps, familyId, opts),
      listAccountsWithBalance: (familyId, viewer, opts) =>
        listAccountsWithBalance(deps, { familyId, userId: viewer.userId, role: viewer.role, ...opts }),
      getCategoriesByKeys: (familyId, keys) => getCategoriesByKeys(deps, familyId, keys),
      getLastActivity: (familyId) => getLastActivity(deps, familyId),
      countTransactions: (familyId) => countTransactions(deps, familyId),
      getLedgerCounts: (familyId) => getLedgerCounts(ctx.db, familyId, ctx.clock()),
      countActiveFamilies: (month) => countActiveFamilies(deps, month),
      countActiveFamiliesBetween: (from, to) => countActiveFamiliesBetween(deps, from, to),
      lockPublicExpenseForChat: async (tx, familyId, transactionId) => {
        const row = await transactionsRepo.lockById(tx, transactionId);
        if (!row || row.familyId !== familyId || row.type !== "expense" || row.isPrivate || row.deletedAt) return null;
        const category = row.categoryId
          ? (await queryRepo.categoryNames(tx, [row.categoryId])).get(row.categoryId)
          : null;
        return {
          by: row.createdBy,
          amountPaisa: row.amountPaisa,
          category: category?.nameBn ?? "",
          categoryEn: category?.nameEn ?? "",
        };
      },
      transactionExists: async (familyId, id) => {
        const row = await transactionsRepo.findById(ctx.db, id);
        return Boolean(row && row.familyId === familyId && !row.deletedAt);
      },
      hasLoggedToday: (userId, dhakaDate) => hasLoggedToday(deps, userId, dhakaDate),
      createTransaction: async (familyId, actor, data) => {
        const { role } = await deps.families.requireRole(familyId, actor.userId, "member", { write: true });
        return (await createTransaction(deps, { familyId, actor: { userId: actor.userId, role }, data })).row;
      },
      assertRefs: (familyId, refs) => assertRefs(ctx.db, familyId, refs),
      listForExport: (familyId, userId, range) => totalsRepo.exportRows(ctx.db, familyId, { userId }, range),
      remittanceByMonth: (familyId, userId, from, to) => remittanceByMonth(deps, familyId, userId, from, to),
      purgedThroughSeq: (familyId) => transactionsRepo.purgedThroughSeq(ctx.db, familyId),
      purgeDeletedTransactions: (before) =>
        purgeDeletedBefore({ db: ctx.db, storage: ctx.storage }, before, ctx.clock()),
      listChangesSince: (familyId, viewerUserId, cursorSeq, limit) =>
        listChangesSince(deps, familyId, viewerUserId, cursorSeq, limit),
      applyRemoteChange: (familyId, actor, change) => applyRemoteChange(deps, familyId, actor, change),
      matchMerchantRule: (familyId, text) => matchMerchantRule(deps, familyId, text),
      checkClockDrift,
      seedDefaults: (tx, familyId, ownerUserId = null) => seedDefaults(tx, familyId, ownerUserId),
    };
  },
};

registerProcessing({
  module: "ledger",
  dataTypes: ["transactions", "amounts", "categories", "notes", "receipt photos"],
  purpose: "Family income and expense records",
  legalBasis: "Contract",
  retention: `${RETENTION_TEXT.softDeletedTransactions} after soft delete, receipts ${RETENTION_TEXT.media}`,
  processors: ["storage", "hosting"],
  crossBorder: false,
});
