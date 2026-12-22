import type { Page } from "@playwright/test";
import { test, expect, checkA11y, eventually } from "../fixtures/test";
import { stackOnce } from "../helpers/stackData";
import { sharedTwoUsers, type TwoUsers } from "../helpers/twoUsers";

interface Row {
  id: string;
  kind: string;
  body: string | null;
}

/** Text bodies oldest first (the API lists newest first). */
async function storedBodies(t: TwoUsers): Promise<string[]> {
  const res = await t.call<{ items: Row[] }>(t.abbu, "GET", `/v1/conversations/${t.conversationId}/messages?limit=50`);
  return res.body.items
    .filter((m) => m.kind === "text")
    .map((m) => m.body ?? "")
    .reverse();
}

async function sendText(page: Page, text: string): Promise<void> {
  await page.getByRole("textbox", { name: "এখানে লিখুন…" }).fill(text);
  await page.getByRole("button", { name: "পাঠান", exact: true }).click();
}

test.describe("chat flow", () => {
  const users = sharedTwoUsers();

  test("same client id twice stores one message @stack", async ({}, testInfo) => {
    stackOnce(testInfo);
    const t = users();
    const a = t.abbu.page;
    // The network drops the answer to the first attempt: the server stored it, the app thinks it failed.
    const ids: string[] = [];
    let first = true;
    await a.route(/\/api\/proxy\/v1\/conversations\/[^/]+\/messages$/, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      ids.push((route.request().postDataJSON() as { id: string }).id);
      if (first) {
        first = false;
        await route.fetch();
        return route.abort("connectionreset");
      }
      return route.continue();
    });
    await a.goto(`/chat/${t.conversationId}`);
    await sendText(a, "ভাত খেয়েছেন?");

    // Two quick retries (the browser coming back online twice) reuse the same client id.
    await eventually(async () => {
      await a.evaluate(() => {
        window.dispatchEvent(new Event("online"));
        window.dispatchEvent(new Event("online"));
      });
      expect(ids.length).toBeGreaterThanOrEqual(2);
    }, 10_000);
    expect(new Set(ids).size).toBe(1);

    await expect(a.getByText("ভাত খেয়েছেন?")).toHaveCount(1);
    await expect.poll(async () => (await storedBodies(t)).filter((b) => b === "ভাত খেয়েছেন?").length).toBe(1);
    await t.ammu.page.goto(`/chat/${t.conversationId}`);
    await expect(t.ammu.page.getByText("ভাত খেয়েছেন?")).toHaveCount(1);
    await checkA11y(a);
    await a.unroute(/\/api\/proxy\/v1\/conversations\/[^/]+\/messages$/);
  });

  test("offline messages send in order @stack", async ({}, testInfo) => {
    stackOnce(testInfo);
    const t = users();
    const a = t.abbu.page;
    await a.goto(`/chat/${t.conversationId}`);
    await expect(a.getByRole("textbox", { name: "এখানে লিখুন…" })).toBeVisible();

    const wanted = ["এক নম্বর", "দুই নম্বর", "তিন নম্বর"];
    await t.abbu.context.setOffline(true);
    for (const text of wanted) await sendText(a, text);
    await expect(a.getByText("পাঠানো হচ্ছে")).toHaveCount(3);
    await checkA11y(a);

    await t.abbu.context.setOffline(false);
    await a.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect
      .poll(async () => (await storedBodies(t)).filter((b) => wanted.includes(b)), { timeout: 15_000 })
      .toEqual(wanted);

    // The other member sees them in the same order.
    const b = t.ammu.page;
    await b.goto(`/chat/${t.conversationId}`);
    await expect(b.locator(".chat-messages .chat-item").filter({ hasText: /নম্বর/ })).toHaveText(
      [/এক নম্বর/, /দুই নম্বর/, /তিন নম্বর/],
      { timeout: 10_000 },
    );
  });

  test("expense card appears for non-private expense only @stack", async ({}, testInfo) => {
    stackOnce(testInfo);
    const t = users();
    const category = t.categories.find((c) => c.kind === "expense")!;
    const expense = (amountPaisa: number, isPrivate: boolean) =>
      t.call(t.abbu, "POST", `/v1/families/${t.familyId}/transactions`, {
        type: "expense",
        amountPaisa,
        occurredAt: new Date().toISOString(),
        categoryId: category.id,
        accountId: t.accounts[0]!.id,
        note: isPrivate ? "private" : "shared",
        isPrivate,
      });
    // The private entry first: when the shared card has arrived, a private one would have shown by now.
    expect((await expense(45_600, true)).status).toBe(201);
    expect((await expense(12_300, false)).status).toBe(201);

    const b = t.ammu.page;
    await b.goto(`/chat/${t.conversationId}`);
    const cards = b.locator(".chat-card--expense");
    await expect(cards).toHaveCount(1, { timeout: 10_000 });
    await expect(cards.first()).toContainText("খরচ লিখেছেন");
    await expect(cards.first()).toContainText("১২৩");
    await expect(b.getByText("৪৫৬")).toHaveCount(0);
    await checkA11y(b);
  });
});
