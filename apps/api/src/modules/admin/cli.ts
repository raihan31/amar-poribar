import { parseArgs } from "node:util";
import { z } from "zod";
import type { StaffAuth } from "./app/staff-auth.js";

export interface AdminCliDeps {
  auth: StaffAuth;
  /** Public base URL of the admin console, for invite links. */
  adminUrl: string;
  /** Revokes every family session through `identity.revokeAllSessions` (wired in `composition/admin-cli.ts`). */
  revokeFamilySessions: () => Promise<number>;
  /** Present once T-ADM-04 lands; the CLI reports it as unavailable until then. */
  verifyAudit?: () => Promise<{ ok: boolean; checked: number; firstBadId?: number }>;
}

export interface CliIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

const USAGE = `Usage: pnpm admin:cli <command>
  create-owner --email <email> --name <name> [--print-link]
  revoke-all-sessions
  verify-audit
  unlock --email <email>`;

const Email = z.string().trim().toLowerCase().email();

/** Runs a command and returns the process exit code. */
export async function runAdminCli(argv: readonly string[], deps: AdminCliDeps, io: CliIo): Promise<number> {
  const [command, ...rest] = argv;
  let values: { email?: string; name?: string; "print-link"?: boolean };
  try {
    ({ values } = parseArgs({
      args: [...rest],
      options: { email: { type: "string" }, name: { type: "string" }, "print-link": { type: "boolean" } },
      strict: true,
    }));
  } catch (e) {
    io.err((e as Error).message);
    io.err(USAGE);
    return 2;
  }

  switch (command) {
    case "create-owner": {
      const email = Email.safeParse(values.email);
      if (!email.success || !values.name?.trim()) {
        io.err("create-owner needs a valid --email and a --name");
        return 2;
      }
      const { token, expiresAt } = await deps.auth.createInvite({
        email: email.data,
        name: values.name.trim(),
        role: "staff_owner",
      });
      io.out(`Invite created for ${email.data} (Staff Owner), valid until ${expiresAt.toISOString()}`);
      if (values["print-link"]) io.out(`${deps.adminUrl}/accept-invite?token=${token}`);
      return 0;
    }
    case "unlock": {
      const email = Email.safeParse(values.email);
      if (!email.success) {
        io.err("unlock needs a valid --email");
        return 2;
      }
      if (!(await deps.auth.unlock(email.data))) {
        io.err(`No staff account for ${email.data}`);
        return 1;
      }
      io.out(`Unlocked ${email.data}`);
      return 0;
    }
    case "revoke-all-sessions": {
      const staff = await deps.auth.revokeAllStaffSessions();
      const family = await deps.revokeFamilySessions();
      io.out(`Revoked ${staff} staff sessions and ${family} family sessions`);
      return 0;
    }
    case "verify-audit": {
      if (!deps.verifyAudit) {
        io.err("verify-audit is not available yet (T-ADM-04)");
        return 2;
      }
      const r = await deps.verifyAudit();
      io.out(r.ok ? `Audit chain ok (${r.checked} entries)` : `Audit chain broken at entry ${r.firstBadId ?? "?"}`);
      return r.ok ? 0 : 1;
    }
    default:
      io.err(USAGE);
      return 2;
  }
}
