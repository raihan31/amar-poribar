import { test, expect, checkA11y } from "../fixtures/test";
import { stackOnce } from "../helpers/stackData";
import { sharedTwoUsers } from "../helpers/twoUsers";

// Chromium's fake microphone, so the real MediaRecorder records real (silent-tone) audio.
test.use({
  launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] },
});

const MEDIA = { permissions: ["microphone" as const] };

interface Row {
  id: string;
  kind: string;
  media?: { id?: string; durationMs?: number | null } | null;
}

test.describe("voice note flow", () => {
  const users = sharedTwoUsers({ contextOptions: MEDIA });

  test("record, upload to MinIO, play for member, not for outsider @stack", async ({}, testInfo) => {
    stackOnce(testInfo);
    const t = users();
    const a = t.abbu.page;
    await a.goto(`/voice-note?cid=${t.conversationId}`);
    // First use: the storage notice, then the recorder.
    await a.getByRole("button", { name: "বুঝেছি" }).click();
    // The microphone permission is already granted, so the recorder may start by itself (useAutoStart) and take the
    // start button away mid-click; either way recording must be running afterwards.
    const startButton = a.getByRole("button", { name: "রেকর্ড শুরু করুন" });
    const recording = a.getByText("রেকর্ড হচ্ছে");
    await expect(startButton.or(recording)).toBeVisible();
    if (!(await recording.isVisible())) await startButton.click({ timeout: 3000 }).catch(() => {});
    await expect(recording).toBeVisible();
    await expect(a.getByRole("timer")).toHaveText(/[১-৯1-9]/, { timeout: 10_000 });
    await checkA11y(a);
    await a.getByRole("button", { name: "থামুন, শুনুন" }).click();
    await expect(a.locator("audio")).toBeVisible();
    await a.getByRole("button", { name: "পাঠান", exact: true }).click();
    await expect(a).toHaveURL(new RegExp(`/chat/${t.conversationId}$`));

    // The note is stored: the member's playback link works, an outsider's does not, and it expires in 5 minutes.
    const list = await t.call<{ items: Row[] }>(
      t.abbu,
      "GET",
      `/v1/conversations/${t.conversationId}/messages?limit=50`,
    );
    const note = list.body.items.find((m) => m.kind === "voice");
    expect(note?.media?.id, "a voice message with media").toBeTruthy();
    const mediaId = note!.media!.id!;
    const asMember = await t.call<{ url: string; expiresAt: string }>(t.ammu, "GET", `/v1/media/${mediaId}`);
    expect(asMember.status).toBe(200);
    expect(Date.parse(asMember.body.expiresAt) - Date.now()).toBeLessThanOrEqual(5 * 60_000);
    const outsider = await t.outsider();
    expect((await t.call(outsider, "GET", `/v1/media/${mediaId}`)).status).toBe(404);

    // The member opens the chat and the voice bubble plays.
    const b = t.ammu.page;
    await b.goto(`/chat/${t.conversationId}`);
    const play = b.getByRole("button", { name: /শুনুন/ }).first();
    await expect(play).toBeVisible({ timeout: 10_000 });
    await play.click();
    await expect(b.getByRole("button", { name: "থামান" })).toBeVisible();
    await expect(b.getByText("চালানো যায়নি। আবার চাপুন।")).toHaveCount(0);
    await checkA11y(b);
  });

  test("over 60 seconds is blocked before upload @stack", async ({}, testInfo) => {
    stackOnce(testInfo);
    const t = users();
    const a = t.abbu.page;
    const uploads: number[] = [];
    await a.route(/\/api\/proxy\/v1\/conversations\/[^/]+\/voice-notes$/, (route) => {
      uploads.push((route.request().postDataJSON() as { durationMs: number }).durationMs);
      return route.continue();
    });
    await a.clock.install();
    await a.goto(`/voice-note?cid=${t.conversationId}`);
    // The storage notice was accepted in the first flow and is remembered for the session.
    const notice = a.getByRole("button", { name: "বুঝেছি" });
    if (await notice.isVisible({ timeout: 2000 }).catch(() => false)) await notice.click({ force: true });
    // The microphone permission is granted, so the recorder may auto-start and remove the start button.
    const startButton = a.getByRole("button", { name: "রেকর্ড শুরু করুন" });
    const recording = a.getByText("রেকর্ড হচ্ছে");
    await expect(startButton.or(recording)).toBeVisible();
    if (!(await recording.isVisible())) await startButton.click({ timeout: 3000 }).catch(() => {});
    await expect(recording).toBeVisible();

    // The recorder stops itself at one minute and shows the finished note; it never records past it.
    await a.clock.fastForward(61_000);
    await expect(a.locator("audio")).toBeVisible({ timeout: 10_000 });
    await expect(a.getByText("রেকর্ড হচ্ছে")).toHaveCount(0);
    await expect(a.getByRole("timer")).toHaveText(/^[০0]?[১1][:：][০0]{2}$/);
    await checkA11y(a);

    // Anything longer than 60 s never reaches the server.
    await a.getByRole("button", { name: "পাঠান", exact: true }).click({ force: true });
    await a.clock.resume();
    await expect
      .poll(async () => uploads.length > 0 || (await a.getByText("অনেক বড়, ছোট করে রেকর্ড করুন।").isVisible()), {
        timeout: 10_000,
      })
      .toBe(true);
    for (const ms of uploads) expect(ms).toBeLessThanOrEqual(60_000);
  });
});
