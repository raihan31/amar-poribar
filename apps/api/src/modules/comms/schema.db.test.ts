import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type OwnedTestDb } from "../../../tests/support/db-test.js";

let t: OwnedTestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.drop();
});

const FAMILY = "11111111-1111-4111-8111-111111111111";
const FAMILY_2 = "22222222-2222-4222-8222-222222222222";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function uuid(n: number): string {
  return `00000000-0000-7000-8000-${n.toString(16).padStart(12, "0")}`;
}

async function groupConversation(familyId: string): Promise<string> {
  const [row] = await t.sql<{ id: string }[]>`
    insert into comms.conversations (family_id, kind) values (${familyId}, 'group') returning id`;
  return row!.id;
}

describe("comms schema", () => {
  it("creates tables", async () => {
    const rows = await t.sql<{ tablename: string }[]>`
      select tablename from pg_tables where schemaname = 'comms' order by tablename`;
    expect(rows.map((r) => r.tablename)).toEqual([
      "call_participants",
      "call_sessions",
      "conversation_members",
      "conversations",
      "job_state",
      "media",
      "message_delivery",
      "messages",
      "nudge_phrases",
      "nudges",
      "presence_seen",
    ]);
  });

  it("one group conversation per family", async () => {
    await groupConversation(FAMILY);
    await expect(groupConversation(FAMILY)).rejects.toThrow();
    await groupConversation(FAMILY_2);
  });

  it("direct key unique", async () => {
    const key = [USER_A, USER_B].sort().join(":");
    const insertDirect = (familyId: string) =>
      t.sql`insert into comms.conversations (family_id, kind, direct_key) values (${familyId}, 'direct', ${key})`;
    await insertDirect(FAMILY);
    await expect(insertDirect(FAMILY)).rejects.toThrow();
    await insertDirect(FAMILY_2);
    // Several direct conversations with different keys in one family are fine.
    await t.sql`insert into comms.conversations (family_id, kind, direct_key)
                values (${FAMILY}, 'direct', ${`${USER_A}:${FAMILY}`})`;
  });

  it("unique client id per conversation", async () => {
    const [c1] = await t.sql<{ id: string }[]>`
      insert into comms.conversations (family_id, kind, direct_key) values (${FAMILY}, 'direct', 'k-client-1') returning id`;
    const [c2] = await t.sql<{ id: string }[]>`
      insert into comms.conversations (family_id, kind, direct_key) values (${FAMILY}, 'direct', 'k-client-2') returning id`;
    const clientId = uuid(999);
    const send = (id: number, conversationId: string) =>
      t.sql`insert into comms.messages (id, conversation_id, client_id, sender_id, kind, body)
            values (${uuid(id)}, ${conversationId}, ${clientId}, ${USER_A}, 'text', 'hi')`;
    await send(1, c1!.id);
    await expect(send(2, c1!.id)).rejects.toThrow();
    await send(3, c2!.id);
    const [row] = await t.sql`select meta, deleted_at from comms.messages where id = ${uuid(1)}`;
    expect(row?.meta).toEqual({});
    expect(row?.deleted_at).toBeNull();
  });

  it("text length check rejects 2001 chars", async () => {
    const [c] = await t.sql<{ id: string }[]>`
      insert into comms.conversations (family_id, kind, direct_key) values (${FAMILY}, 'direct', 'k-len') returning id`;
    const insert = (id: number, kind: string, body: string | null) =>
      t.sql`insert into comms.messages (id, conversation_id, client_id, kind, body)
            values (${uuid(id)}, ${c!.id}, ${uuid(id + 5000)}, ${kind}, ${body})`;
    await insert(10, "text", "ক".repeat(2000));
    await expect(insert(11, "text", "ক".repeat(2001))).rejects.toThrow(/messages_text_body_check/);
    await expect(insert(12, "text", null)).rejects.toThrow(/messages_text_body_check/);
    await insert(13, "voice", null);
    await expect(insert(14, "sticker", "x")).rejects.toThrow(/messages_kind_check/);
  });

  it("nudge state check", async () => {
    await t.sql`insert into comms.nudge_phrases (id, text_bn, text_en, sort)
                values ('come_eat', 'খেতে আসুন', 'Come and eat', 1)
                on conflict do nothing`; // seeded by 0024_comms_seed_phrases (T-COMM-08)
    const insert = (id: number, state: string | undefined, extra: { intensity?: string; reply?: string } = {}) =>
      t.sql`insert into comms.nudges (id, family_id, sender_id, recipient_id, phrase_id, intensity, state, reply)
            values (${uuid(id)}, ${FAMILY}, ${USER_A}, ${USER_B}, 'come_eat', ${extra.intensity ?? "soft"},
                    ${state ?? "sent"}, ${extra.reply ?? null})`;
    for (const [i, s] of ["sent", "delivered", "seen", "replied"].entries()) await insert(100 + i, s);
    await expect(insert(110, "read")).rejects.toThrow(/nudges_state_check/);
    await expect(insert(111, "sent", { intensity: "loud" })).rejects.toThrow(/nudges_intensity_check/);
    await expect(insert(112, "replied", { reply: "maybe" })).rejects.toThrow(/nudges_reply_check/);
    await insert(113, "replied", { reply: "coming" });

    const [row] = await t.sql<{ state: string; source: string }[]>`
      insert into comms.nudges (id, family_id, sender_id, recipient_id, phrase_id, intensity)
      values (${uuid(120)}, ${FAMILY}, ${USER_A}, ${USER_B}, 'come_eat', 'strong') returning state, source`;
    expect(row).toEqual({ state: "sent", source: "manual" });
  });

  it("media and call checks", async () => {
    const insertMedia = (id: number, kind: string, status = "pending") =>
      t.sql`insert into comms.media (id, family_id, kind, storage_key, content_type, bytes, owner_id, status, expires_at)
            values (${uuid(id)}, ${FAMILY}, ${kind}, ${`k/${id}`}, 'audio/mp4', 1000, ${USER_A}, ${status}, now())`;
    await insertMedia(200, "voice");
    await expect(insertMedia(201, "photo")).rejects.toThrow(/media_kind_check/);
    await expect(insertMedia(202, "voice", "uploaded")).rejects.toThrow(/media_status_check/);

    await t.sql`insert into comms.call_sessions (id, family_id, initiator_id) values (${uuid(300)}, ${FAMILY}, ${USER_A})`;
    await expect(
      t.sql`insert into comms.call_sessions (id, family_id, initiator_id, outcome)
            values (${uuid(301)}, ${FAMILY}, ${USER_A}, 'dropped')`,
    ).rejects.toThrow(/call_sessions_outcome_check/);
    await t.sql`insert into comms.call_participants (call_id, user_id, state) values (${uuid(300)}, ${USER_B}, 'ringing')`;
    await expect(
      t.sql`insert into comms.call_participants (call_id, user_id, state) values (${uuid(300)}, ${USER_A}, 'busy')`,
    ).rejects.toThrow(/call_participants_state_check/);
  });
});
