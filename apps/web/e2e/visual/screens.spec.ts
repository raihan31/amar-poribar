import { test, snap } from "../fixtures/test";
import { runnable } from "./catalogue";
import { openScreen } from "./open";

// Phone-sized baselines only (390x844, `mobile` project); the desktop project runs the conformance spec.
// Baselines are rendered on Linux (the Playwright image); other systems anti-alias text differently, so they skip.
// Compare locally with `scripts/snapshots-docker.sh --check`.
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "mobile", "baselines are phone-sized");
  test.skip(process.platform !== "linux", "baselines are Linux renders; use scripts/snapshots-docker.sh --check");
});

for (const spec of runnable()) {
  test(`${spec.code} ${spec.name} matches the design baseline @visual @mock`, async ({ page, context, baseURL }) => {
    await openScreen(page, context, baseURL!, spec);
    await snap(page, spec.name);
  });

  if (spec.dark) {
    test(`${spec.code} ${spec.name} dark theme matches the baseline @visual @mock`, async ({
      page,
      context,
      baseURL,
    }) => {
      await openScreen(page, context, baseURL!, spec, { dark: true });
      await snap(page, `${spec.name}-dark`);
    });
  }
}
