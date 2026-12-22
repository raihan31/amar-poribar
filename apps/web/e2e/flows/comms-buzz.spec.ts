import { test, expect, checkA11y, trackVibrations, waitForText } from "../fixtures/test";
import { stackOnce } from "../helpers/stackData";
import { sharedTwoUsers, waitOnline } from "../helpers/twoUsers";

/** "HH:mm" in Dhaka, `shiftMin` minutes from now. */
function dhakaTime(shiftMin: number): string {
  const d = new Date(Date.now() + shiftMin * 60_000 + 6 * 3_600_000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

test.describe("buzz flow", () => {
  const users = sharedTwoUsers();

  test("buzz is delivered in 2 seconds and state reaches replied @stack", async ({}, testInfo) => {
    stackOnce(testInfo);
    const t = users();
    {
      // The default quiet hours (22:00 onwards, Dhaka) would suppress the vibration when CI runs at night, so move the
      // quiet window a few hours away from now.
      const prefs = await t.call(t.ammu, "PUT", "/v1/me/notification-preferences", {
        quietStart: dhakaTime(180),
        quietEnd: dhakaTime(240),
      });
      expect(prefs.status).toBe(200);
      await trackVibrations(t.ammu.page);
      await t.ammu.page.goto("/");
      await t.abbu.page.goto("/buzz");
      await waitOnline(t.abbu, t.familyId, t.ammu.id);

      const a = t.abbu.page;
      await a.getByRole("button", { name: "আম্মু", exact: true }).click();
      await a.getByRole("button", { name: /খেতে আসুন/ }).click();
      await a.getByRole("button", { name: "মাঝারি" }).click();
      await checkA11y(a);
      await a.getByRole("button", { name: /কম্পন পাঠান/ }).click();

      // The overlay reaches the recipient within two seconds of the tap (measured from the click).
      const elapsed = await waitForText(t.ammu.page, /আব্বু আপনাকে কম্পন দিয়েছেন/, 2000);
      expect(elapsed).toBeLessThan(2000);
      await expect(t.ammu.page.getByRole("alertdialog")).toContainText("খেতে আসুন");
      expect(await t.ammu.page.evaluate(() => (window as unknown as { __vibrations: unknown[] }).__vibrations)).toEqual(
        [[300, 150, 300]],
      );
      await checkA11y(t.ammu.page);

      // The sender sees the delivery words move on, ending with the reply.
      await expect(a.locator(".buzz-state")).toHaveAttribute("data-state", /sent|delivered|seen/);
      await t.ammu.page.getByRole("button", { name: "আসছি" }).click();
      await expect(a.locator(".buzz-state")).toHaveText("আসছি");

      // The chat shows the buzz and the reply as cards.
      await a.goto(`/chat/${t.conversationId}`);
      await expect(a.locator(".chat-card--nudge_reply")).toContainText("আসছি");
    }
  });

  test("quiet hours suppress vibration @stack", async ({}, testInfo) => {
    stackOnce(testInfo);
    const t = users();
    {
      const prefs = await t.call(t.ammu, "PUT", "/v1/me/notification-preferences", {
        quietStart: dhakaTime(-60),
        quietEnd: dhakaTime(60),
      });
      expect(prefs.status).toBe(200);
      // A fresh load, so `__vibrations` starts empty and picks up the new quiet-hours preferences.
      await t.ammu.page.reload();
      await t.abbu.page.goto("/");
      await waitOnline(t.abbu, t.familyId, t.ammu.id);

      const phrases = await t.call<{ items: Array<{ id: string }> }>(t.abbu, "GET", "/v1/nudge-phrases?locale=bn");
      const sent = await t.call(t.abbu, "POST", `/v1/families/${t.familyId}/nudges`, {
        recipientIds: [t.ammu.id],
        phraseId: phrases.body.items[0]!.id,
        intensity: "strong",
      });
      expect(sent.status).toBe(201);

      // The overlay still shows (the inbox item is kept) but says it is quiet, and nothing vibrates.
      await expect(t.ammu.page.getByText("চুপ সময় · আওয়াজ বন্ধ")).toBeVisible({ timeout: 5000 });
      expect(await t.ammu.page.evaluate(() => (window as unknown as { __vibrations: unknown[] }).__vibrations)).toEqual(
        [],
      );
      await checkA11y(t.ammu.page);
    }
  });
});

test.describe("buzz rate limit", () => {
  const users = sharedTwoUsers();

  test("fourth buzz in a minute shows the wait message @stack", async ({}, testInfo) => {
    stackOnce(testInfo);
    const t = users();
    {
      const phrases = await t.call<{ items: Array<{ id: string }> }>(t.abbu, "GET", "/v1/nudge-phrases?locale=bn");
      const phraseId = phrases.body.items[0]!.id;
      for (let i = 0; i < 3; i++) {
        const res = await t.call(t.abbu, "POST", `/v1/families/${t.familyId}/nudges`, {
          recipientIds: [t.ammu.id],
          phraseId,
          intensity: "soft",
        });
        expect(res.status).toBe(201);
      }
      const a = t.abbu.page;
      await a.goto("/buzz");
      await a.getByRole("button", { name: "আম্মু", exact: true }).click();
      await a.getByRole("button", { name: /কম্পন পাঠান/ }).click();
      await expect(a.getByText("একটু পরে আবার পাঠান।")).toBeVisible();
      await checkA11y(a);
    }
  });
});
