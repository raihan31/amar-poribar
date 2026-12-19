// Entry point of `pnpm admin:cli`. Lives outside the admin module because it wires the identity facade
// function that revokes family sessions (the admin module may not import identity).
import { createStaffAuth, runAdminCli, staffAuthConfig, verifyAuditChain } from "../modules/admin/index.js";
import { revokeAllSessions } from "../modules/identity/index.js";
import { loadConfig } from "../platform/config.js";
import { createDb } from "../platform/db.js";
import { runMigrations } from "../platform/migrate.js";

const config = loadConfig();
const { db, sql, close } = createDb({ ...config, dbPoolMax: 2 });
let code = 1;
try {
  await runMigrations(sql);
  const clock = () => new Date();
  code = await runAdminCli(
    process.argv.slice(2),
    {
      auth: createStaffAuth({ db, clock, ...staffAuthConfig(config) }),
      adminUrl: config.adminUrl,
      verifyAudit: () => verifyAuditChain(db),
      revokeFamilySessions: () => revokeAllSessions(db, clock()),
    },
    { out: (l) => process.stdout.write(`${l}\n`), err: (l) => console.error(l) },
  );
} finally {
  await close();
}
process.exit(code);
