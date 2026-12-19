import { z } from "zod";
import { sql } from "drizzle-orm";
import type { Db } from "../../platform/db.js";
import { defineJob, type JobDefinition } from "../../platform/jobs/define.js";
import { verifyAuditChain } from "./app/audit.js";

export const jobs: readonly never[] = [];

/** `admin.audit-verify`, daily at 21:15 UTC. Records the result in `platform.health_checks` for the health page (T-ADM-12). */
export function auditVerifyJob(deps: { db: Db; logger?: { error(o: object, m?: string): void } }): JobDefinition {
  return defineJob({
    name: "admin.audit-verify",
    schema: z.object({}).passthrough(),
    cron: "15 21 * * *",
    handler: async () => {
      const r = await verifyAuditChain(deps.db);
      if (!r.ok) deps.logger?.error({ firstBadId: r.firstBadId }, "admin audit chain verification failed");
      await deps.db.execute(
        sql`insert into platform.health_checks (name, status, details)
            values ('audit_verify', ${r.ok ? "ok" : "fail"}, ${JSON.stringify(r)}::jsonb)`,
      );
    },
  });
}
