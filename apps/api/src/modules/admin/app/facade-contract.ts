// The only shapes the admin module may see of other modules (SRS 11.3, DEC-18, FR-ADM-11). Every type here is
// the return type of a function tagged `@staff-safe` in its owner's index.ts; the ESLint rules
// `amar/staff-safe-facade` and `amar/admin-imports-only-staff-safe` keep private fields out of them.
// The admin HTTP layer builds its OpenAPI schemas from these types.
import type { UsageSummary } from "../../ai/index.js";
import type { AdminOk, AdminPlanView, FamilyBillingSummary, PlanStats, PlanUpdateInput } from "../../billing/index.js";
import type { CommsCounts } from "../../comms/index.js";
import type {
  AdminFamilyDetail,
  AdminFamilyFilter,
  AdminFamilyRow,
  AdminFamilyStatus,
  FamiliesFacade,
} from "../../families/index.js";
import type { OtpHealth } from "../../identity/index.js";
import type { LedgerCounts } from "../../ledger/index.js";
import type { LendingCounts } from "../../lending/index.js";
import type { DeliveryHealth } from "../../notifications/index.js";
import type { AdminPrivacyCounts, AdminPrivacyRequest, AdminPrivacyRequestDetail } from "../../privacy/index.js";
import type { ShoppingCounts } from "../../shopping/index.js";
import type { SystemHealth } from "../../../platform/health/system-health.js";

export type {
  AdminFamilyDetail,
  AdminFamilyFilter,
  AdminFamilyRow,
  AdminFamilyStatus,
  AdminOk,
  AdminPrivacyCounts,
  AdminPlanView,
  AdminPrivacyRequest,
  AdminPrivacyRequestDetail,
  CommsCounts,
  DeliveryHealth,
  FamilyBillingSummary,
  LedgerCounts,
  LendingCounts,
  OtpHealth,
  PlanStats,
  PlanUpdateInput,
  ShoppingCounts,
  SystemHealth,
  UsageSummary,
};

export type AdminFamilyPage = Awaited<ReturnType<FamiliesFacade["listFamiliesForAdmin"]>>;
