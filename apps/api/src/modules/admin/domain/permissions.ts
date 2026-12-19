export type StaffRole = "staff_owner" | "support" | "read_only";

const ALL = ["staff_owner", "support", "read_only"] as const;
const WRITERS = ["staff_owner", "support"] as const;
const OWNER = ["staff_owner"] as const;

/** Permission matrix (SRS FR-ADM-01, T-ADM-03). */
export const PERMISSIONS: Record<string, readonly StaffRole[]> = {
  "families.view": ALL,
  "families.change_plan": WRITERS,
  "families.adjust_quota": WRITERS,
  "families.suspend": WRITERS,
  "families.transfer_ownership": WRITERS,
  "families.delete": OWNER,
  "privacy.handle": WRITERS,
  "audit.view": ALL,
  "staff.manage": OWNER,
  "plans.edit": OWNER,
  "health.view": ALL,
};

export function permissionsFor(role: string): string[] {
  return Object.entries(PERMISSIONS)
    .filter(([, roles]) => (roles as readonly string[]).includes(role))
    .map(([name]) => name);
}
