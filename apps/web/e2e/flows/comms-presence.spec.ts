import { test, expect, checkA11y } from "../fixtures/test";
import { stackOnce } from "../helpers/stackData";
import { twoUsers } from "../helpers/twoUsers";

test("online dot and word flip within 3 seconds, hidden when opted out @stack", async ({
  browser,
  baseURL,
}, testInfo) => {
  stackOnce(testInfo);
  const t = await twoUsers(browser, baseURL!);
  try {
    const a = t.abbu.page;
    await a.goto("/");
    const row = (status: string) => a.getByRole("listitem", { name: `আম্মু, ${status}` });
    await expect(row("অফলাইন")).toBeVisible();
    await expect(row("অফলাইন").locator(".home-dot--off")).toBeVisible();

    // আম্মু opens the app: dot and word flip to online within 3 s of the page loading.
    const start = Date.now();
    await t.ammu.page.goto("/");
    await expect(row("অনলাইন")).toBeVisible({ timeout: 3000 });
    expect(Date.now() - start).toBeLessThan(3000 + 1500);
    await expect(row("অনলাইন").locator(".home-dot--on")).toBeVisible();
    await expect(row("অনলাইন")).toContainText("অনলাইন");
    await checkA11y(a);

    // She leaves: back to offline within 3 s.
    const left = Date.now();
    await t.ammu.page.close();
    await expect(row("অফলাইন")).toBeVisible({ timeout: 3000 });
    expect(Date.now() - left).toBeLessThan(3000 + 500);

    // She opts out of presence: reconnecting does not show her online.
    const prefs = await t.call(t.ammu, "PUT", "/v1/me/notification-preferences", { hidePresence: true });
    expect(prefs.status).toBe(200);
    const back = await t.ammu.context.newPage();
    await back.goto("/");
    await expect(back.getByRole("main")).toBeVisible();
    // Her socket connects; the server must stay silent about it for longer than the 3 s window.
    await back.waitForLoadState("networkidle");
    await back.waitForTimeout(3500);
    const pres = await t.call<{ items: Array<{ userId: string; online: boolean }> }>(
      t.abbu,
      "GET",
      `/v1/families/${t.familyId}/presence`,
    );
    expect(pres.body.items.find((p) => p.userId === t.ammu.id)?.online).not.toBe(true);
    await expect(row("অফলাইন")).toBeVisible();
    await expect(row("অনলাইন")).toHaveCount(0);
  } finally {
    await t.close();
  }
});
