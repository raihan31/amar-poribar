import type { Page } from "@playwright/test";
import { test, expect, checkA11y } from "../fixtures/test";
import { stackOnce } from "../helpers/stackData";
import { sharedTwoUsers, waitOnline, type TwoUsers } from "../helpers/twoUsers";

// Chromium's fake camera and microphone (no prompts), so both ends send real video frames.
test.use({
  launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] },
});

const MEDIA = { permissions: ["camera" as const, "microphone" as const] };

const videoWidths = (page: Page, tile: "remote-tile" | "self-tile") =>
  page.evaluate(
    (id) =>
      Array.from(document.querySelectorAll<HTMLVideoElement>(`[data-testid="${id}"] video`)).map((v) => v.videoWidth),
    tile,
  );

/** Same as the env switch `FAKE_TURN_BAD=1`: the ICE answer carries a wrong TURN credential. */
const turnBad = (): boolean => process.env.FAKE_TURN_BAD === "1";

/** Serves the ICE servers with a bad TURN credential and forces relay-only, so only TURN could connect. */
async function breakTurn(page: Page): Promise<void> {
  await page.route(/\/api\/proxy\/v1\/rtc\/ice$/, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { iceServers: Array<{ urls: string | string[]; credential?: string }> };
    for (const s of body.iceServers) if (s.credential) s.credential = "wrong-credential";
    await route.fulfill({ response: res, json: body });
  });
  await page.addInitScript(() => {
    const Native = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Native {
      constructor(cfg?: RTCConfiguration) {
        super({ ...cfg, iceTransportPolicy: "relay" });
      }
    } as typeof RTCPeerConnection;
  });
}

test.describe("call flow", () => {
  const users = sharedTwoUsers({ contextOptions: MEDIA, connect: true });

  /**
   * Calls (signalling and the ICE endpoint) arrive with T-COMM-16..19 in M6. Until the API serves them these flows
   * cannot run against the real stack, so they skip with that reason instead of failing on a missing route.
   */
  async function requireCallApi(t: TwoUsers): Promise<void> {
    const ice = await t.call(t.abbu, "GET", "/v1/rtc/ice");
    test.skip(ice.status === 404, "GET /v1/rtc/ice is not served yet (T-COMM-16..19, M6)");
  }

  test("two contexts complete a call over fake TURN @stack", async ({}, testInfo) => {
    stackOnce(testInfo);
    test.skip(turnBad(), "FAKE_TURN_BAD=1 runs the failure case only");
    const t = users();
    await requireCallApi(t);
    const ice = await t.call<{ iceServers: Array<{ urls: string | string[]; credential?: string }> }>(
      t.abbu,
      "GET",
      "/v1/rtc/ice",
    );
    expect(ice.status).toBe(200);
    expect(JSON.stringify(ice.body.iceServers)).toContain("turn:");

    const a = t.abbu.page;
    const b = t.ammu.page;
    await a.goto(`/call/new?to=${t.ammu.id}`);
    await b.getByRole("button", { name: "ধরুন" }).click({ timeout: 15_000 });

    for (const page of [a, b]) {
      await expect
        .poll(async () => (await videoWidths(page, "remote-tile"))[0] ?? 0, { timeout: 30_000 })
        .toBeGreaterThan(0);
      await expect
        .poll(async () => (await videoWidths(page, "self-tile"))[0] ?? 0, { timeout: 10_000 })
        .toBeGreaterThan(0);
      await expect(page.locator(".call-quality")).toContainText("ভালো সংযোগ", { timeout: 15_000 });
    }
    await checkA11y(a);
    await a.getByRole("button", { name: "কল শেষ" }).click();
    await waitOnline(t.abbu, t.familyId, t.ammu.id);
  });

  test("invalid TURN credentials end without a connection @stack", async ({}, testInfo) => {
    stackOnce(testInfo);
    test.setTimeout(120_000);
    const t = users();
    await requireCallApi(t);
    const a = t.abbu.page;
    const b = t.ammu.page;
    await breakTurn(a);
    await breakTurn(b);
    // The pages are already open; reload them so the patched RTCPeerConnection is in place.
    await b.goto("/");
    await waitOnline(t.abbu, t.familyId, t.ammu.id);
    await a.goto(`/call/new?to=${t.ammu.id}`);
    await b.getByRole("button", { name: "ধরুন" }).click({ timeout: 15_000 });

    // It never connects: no remote video, no running timer, and the screen says "no connection".
    await expect(a.locator(".call-quality")).toContainText("সংযোগ নেই");
    await a.waitForTimeout(15_000);
    expect((await videoWidths(a, "remote-tile")).every((w) => w === 0)).toBe(true);
    await expect(a.locator(".call-time")).toHaveText("যুক্ত হচ্ছে…");
    await expect(a.locator(".call-quality")).toContainText("সংযোগ নেই");
    await checkA11y(a);
  });
});
