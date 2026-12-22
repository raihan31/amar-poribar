import { randomUUID } from "node:crypto";
import { expect, vi } from "vitest";
import WebSocket from "ws";
import type { Frame } from "../../src/platform/realtime/protocol.js";
import { buildTestApp, FIXED_NOW, type BuildTestAppOptions, type TestApp, type Tokens } from "./app-test.js";
import { withTestDb, type TestDb } from "./db-test.js";

export async function createFamily(t: TestApp, who: Tokens) {
  const response = await t.app.inject({
    method: "POST",
    url: "/v1/families",
    headers: t.as(who),
    payload: { name: "রহিম পরিবার" },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ id: string }>().id;
}

export async function addMember(t: TestApp, owner: Tokens, member: Tokens, familyId: string, role = "member") {
  const invite = await t.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/invites`,
    headers: t.as(owner),
    payload: { role },
  });
  expect(invite.statusCode).toBe(201);
  const token = invite.json<{ token: string }>().token;
  const accepted = await t.app.inject({
    method: "POST",
    url: `/v1/invites/${token}/accept`,
    headers: t.as(member),
  });
  expect(accepted.statusCode).toBe(200);
}

export async function memberId(t: TestApp, who: Tokens) {
  const res = await t.app.inject({ method: "GET", url: "/v1/me", headers: t.as(who) });
  return res.json<{ user: { id: string } }>().user.id;
}

export async function send(t: TestApp, who: Tokens, url: string, body: string, id: string = randomUUID()) {
  return t.app.inject({ method: "POST", url, headers: t.as(who), payload: { body, id } });
}

export type ChatFixture = TestDb & {
  t: TestApp;
  owner: Tokens;
  ownerId: string;
  familyId: string;
  conversationId: string;
  url: string;
};

export async function withChat(
  test: (fixture: ChatFixture) => Promise<void>,
  opts: Pick<BuildTestAppOptions, "clock" | "storage" | "privacyHooks"> = {},
) {
  await withTestDb(async (fixture) => {
    const t = await buildTestApp({ ...fixture, ...opts });
    try {
      const owner = await t.login("01711111111");
      const ownerId = await memberId(t, owner);
      const familyId = await createFamily(t, owner);
      await t.drain();
      const [conversation] = await fixture.sql<{ id: string }[]>`
        select id from comms.conversations where family_id = ${familyId} and kind = 'group'
      `;
      const conversationId = conversation!.id;
      await test({
        ...fixture,
        t,
        owner,
        ownerId,
        familyId,
        conversationId,
        url: `/v1/conversations/${conversationId}/messages`,
      });
    } finally {
      await t.close();
    }
  });
}

export async function connect(address: string, who: Tokens, familyId: string) {
  const socket = new WebSocket(`${address.replace("http:", "ws:")}/v1/ws`);
  const frames: Frame[] = [];
  socket.on("message", (data) => frames.push(JSON.parse((data as Buffer).toString()) as Frame));
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    const id = randomUUID();
    socket.send(
      JSON.stringify({
        t: "auth",
        id,
        ts: FIXED_NOW.toISOString(),
        token: who.accessToken,
        deviceId: randomUUID(),
        familyId,
      }),
    );
    await vi.waitFor(() => expect(frames).toContainEqual(expect.objectContaining({ t: "ack", id })));
    return { socket, frames };
  } catch (err) {
    socket.terminate();
    throw err;
  }
}
