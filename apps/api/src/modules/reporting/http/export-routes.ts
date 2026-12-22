import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { MonthSchema } from "@amar-poribar/shared";
import { HttpError, parseOr400 } from "../../../platform/errors.js";
import { docs } from "../../../platform/http/responses.js";
import type { Flags } from "../../../platform/flags/flags.js";
import type { ReportingDeps } from "../app/deps.js";
import { exportCsv } from "../app/export-csv.js";

type FamilyParams = { Params: { familyId: string } };

export function exportRoutes(app: FastifyInstance, deps: ReportingDeps, flags: Flags) {
  const opts = { preHandler: app.authenticate };

  app.get<FamilyParams>(
    "/v1/families/:familyId/reports/export.csv",
    { ...opts, schema: docs.text },
    async (req, reply) => {
      const { familyId } = req.params;
      // Viewers (for example expatriate members) see summaries only, not individual entries (FR-FAM-05).
      await deps.families.requireRole(familyId, req.user.sub, "member");
      const q = parseOr400(
        z.object({ from: MonthSchema.optional(), to: MonthSchema.optional(), month: MonthSchema.optional() }),
        req.query,
      );
      const { filename, stream } = await exportCsv(deps, familyId, req.user.sub, q);
      return reply
        .header("content-type", "text/csv; charset=utf-8")
        .header("content-disposition", `attachment; filename="${filename}"`)
        .send(stream);
    },
  );

  // FR-REP-04 phase 3: registered behind `export_office` (off by default); nothing is implemented yet, so the
  // response is 501 either way. The flag lets the real handler replace this one without a route change.
  for (const ext of ["xlsx", "pdf"] as const) {
    app.get<FamilyParams>(
      `/v1/families/:familyId/reports/export.${ext}`,
      { ...opts, schema: docs.object },
      async (req) => {
        await deps.families.requireRole(req.params.familyId, req.user.sub, "member");
        await flags.isOn("export_office", { familyId: req.params.familyId, userId: req.user.sub });
        throw new HttpError(501, "not_implemented", "Excel and PDF export arrive in phase 3");
      },
    );
  }
}
