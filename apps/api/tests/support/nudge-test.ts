import { randomUUID } from "node:crypto";
import {
  fetchClient,
  FIXTURE_PHONES,
  injectClient,
  inviteAndJoin,
  makeFamily,
  makeUser,
  ok,
  type FixtureUser,
} from "@amar-poribar/fixtures";
import type { NudgeStateResponse, SendNudgeResponse } from "@amar-poribar/shared";
import { expect } from "vitest";
import WebSocket from "ws";
import { buildTestApp } from "./app-test.js";
import { withTestDb } from "./db-test.js";

type Frame = { t: string; id?: string } & Record<string, unknown>;

/** A real API on a loopback port with two members, real sockets and the memory push provider. */
export function withNudgeApp<T>(run: (world: Awaited<ReturnType<typeof nudgeWorld>>) => Promise<T>): Promise<T> {
  return withTestDb(async ({ db, sql }) => {
    const testApp = await buildTestApp({ db, sql });
    const sockets: WebSocket[] = [];
    try {
      return await run(await nudgeWorld(testApp, sql, sockets));
    } finally {
      for (const socket of sockets) socket.terminate();
      await testApp.close();
    }
  });
}

async function nudgeWorld(
  testApp: Awaited<ReturnType<typeof buildTestApp>>,
  sql: Parameters<Parameters<typeof withTestDb>[0]>[0]["sql"],
  sockets: WebSocket[],
) {
  const fixtures = injectClient(testApp.app);
  const sender = await makeUser(fixtures, { phone: FIXTURE_PHONES.abbu });
  const recipient = await makeUser(fixtures, { phone: FIXTURE_PHONES.ammu });
  const family = await makeFamily(fixtures, sender, { name: "রহিম পরিবার" });
  await inviteAndJoin(fixtures, sender, recipient, "member", family.id);
  const address = await testApp.app.listen({ port: 0, host: "127.0.0.1" });
  const api = fetchClient(address);

  async function connect(user: FixtureUser) {
    const socket = new WebSocket(`${address.replace("http:", "ws:")}/v1/ws`);
    sockets.push(socket);
    const frames: Frame[] = [];
    socket.on("message", (data) => frames.push(JSON.parse((data as Buffer).toString()) as Frame));
    await new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    const id = randomUUID();
    socket.send(
      JSON.stringify({
        t: "auth",
        id,
        ts: new Date().toISOString(),
        token: user.accessToken,
        deviceId: randomUUID(),
        familyId: family.id,
      }),
    );
    await expect.poll(() => frames.find((f) => f.id === id)?.t).toBe("ack");
    return frames;
  }

  async function send() {
    const result = await api.post<SendNudgeResponse>(
      `/v1/families/${family.id}/nudges`,
      { phraseId: "come_eat", recipientIds: [recipient.userId] },
      { token: sender.accessToken },
    );
    expect(result.status).toBe(201);
    return ok(result, "send buzz").items[0]!;
  }

  function transition(user: FixtureUser, id: string, action: "delivered" | "seen" | "reply", body?: unknown) {
    return api.post<NudgeStateResponse>(`/v1/nudges/${id}/${action}`, body, { token: user.accessToken });
  }

  async function device(user: FixtureUser, token: string) {
    ok(
      await api.put(
        `/v1/me/devices/dev-${token}`,
        { platform: "android", fcmToken: token, appVersion: "1.0.0", locale: "bn" },
        { token: user.accessToken },
      ),
      "register push device",
    );
  }

  return {
    api,
    sql,
    sender,
    recipient,
    connect,
    send,
    transition,
    device,
    pushes: async () => {
      return ok(await api.get<Array<{ token: string; data: Record<string, string> }>>("/test/push-sink"), "push sink");
    },
  };
}
