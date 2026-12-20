import type { LightMyRequestResponse } from "fastify";
import type { ShoppingItem, ShoppingList, ShoppingListWithItems } from "@amar-poribar/shared";
import { expect, it, vi } from "vitest";
import { buildTestApp, FIXED_NOW, type Tokens } from "../../../../tests/support/app-test.js";
import { addMember, connect, createFamily } from "../../../../tests/support/comms-test.js";
import { withTestDb } from "../../../../tests/support/db-test.js";

type Sock = Awaited<ReturnType<typeof connect>>;

async function withShopping(
  test: (c: {
    call: (
      who: Tokens,
      method: "GET" | "POST" | "PATCH" | "DELETE",
      url: string,
      payload?: object,
    ) => Promise<LightMyRequestResponse>;
    owner: Tokens;
    member: Tokens;
    viewer: Tokens;
    familyId: string;
    base: string;
    listId: string;
    item: (name: string) => Promise<ShoppingItem>;
    open: (who: Tokens) => Promise<Sock>;
    setNow: (iso: string) => void;
  }) => Promise<void>,
) {
  await withTestDb(async (fixture) => {
    let now = FIXED_NOW;
    const t = await buildTestApp({ ...fixture, clock: () => now });
    const socks: Sock[] = [];
    try {
      const owner = await t.login("01711111111");
      const member = await t.login("01722222222");
      const viewer = await t.login("01733333333");
      const familyId = await createFamily(t, owner);
      await addMember(t, owner, member, familyId, "member");
      await addMember(t, owner, viewer, familyId, "viewer");
      const address = await t.app.listen({ port: 0, host: "127.0.0.1" });
      const call = (who: Tokens, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) =>
        t.app.inject({ method, url, headers: t.as(who), ...(payload ? { payload } : {}) });
      const url = `/v1/families/${familyId}/shopping-lists`;
      const [list] = (await call(owner, "GET", url)).json<{ items: ShoppingList[] }>().items;
      const base = `${url}/${list!.id}`;
      await test({
        call,
        owner,
        member,
        viewer,
        familyId,
        base,
        listId: list!.id,
        item: async (name) => (await call(owner, "POST", `${base}/items`, { name })).json<ShoppingItem>(),
        open: async (who) => {
          const s = await connect(address, who, familyId);
          socks.push(s);
          return s;
        },
        setNow: (iso) => {
          now = new Date(iso);
        },
      });
    } finally {
      for (const s of socks) s.socket.terminate();
      await t.close();
    }
  });
}

const itemFrames = (s: Sock) => s.frames.filter((f) => f.t === "shopping.item");
const later = (ms: number) => new Date(FIXED_NOW.getTime() + ms).toISOString();

it("second client receives frame within 1000 ms", async () => {
  await withShopping(async (c) => {
    const other = await c.open(c.member);
    const writer = await c.open(c.owner);
    const started = Date.now();
    const created = await c.item("চাল");
    await vi.waitFor(() => expect(itemFrames(other)).toHaveLength(1), { timeout: 1000 });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(itemFrames(other)[0]).toMatchObject({
      t: "shopping.item",
      listId: c.listId,
      op: "upsert",
      item: { id: created.id, name: "চাল" },
    });
    c.setNow(later(1000));
    await c.call(c.member, "PATCH", `${c.base}/items/${created.id}`, { checked: true });
    await vi.waitFor(() => expect(itemFrames(writer)).toHaveLength(1));
    expect(itemFrames(writer)[0]).toMatchObject({
      op: "upsert",
      item: { id: created.id, checkedBy: expect.any(String) },
    });
    expect(itemFrames(other)).toHaveLength(1); // the writer is not echoed
  });
});

it("delete sends op delete", async () => {
  await withShopping(async (c) => {
    const other = await c.open(c.member);
    const created = await c.item("ডাল");
    c.setNow(later(1000));
    const res = await c.call(c.owner, "DELETE", `${c.base}/items/${created.id}`);
    expect(res.statusCode).toBe(204);
    await vi.waitFor(() => expect(itemFrames(other)).toHaveLength(2));
    expect(itemFrames(other)[1]).toMatchObject({ op: "delete", listId: c.listId, item: { id: created.id } });
  });
});

it("viewer receives frames", async () => {
  await withShopping(async (c) => {
    const viewer = await c.open(c.viewer);
    await c.item("তেল");
    await vi.waitFor(() => expect(itemFrames(viewer)).toHaveLength(1), { timeout: 1000 });
  });
});

it("older client edit does not overwrite newer check", async () => {
  await withShopping(async (c) => {
    const created = await c.item("ইলিশ");
    const url = `${c.base}/items/${created.id}`;
    c.setNow(later(5000));
    const checked = await c.call(c.owner, "PATCH", url, { checked: true });
    expect(checked.json().checkedAt).not.toBeNull();
    // Offline replay of an older edit: ignored for the field, never a 409.
    const replay = await c.call(c.member, "PATCH", url, { checked: false, clientUpdatedAt: later(2000) });
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json().checkedAt).not.toBeNull();
    // `ifUpdatedAt` older than the stored update: unchanged fields merge, the checked field keeps the later value.
    const merged = await c.call(c.member, "PATCH", url, { checked: false, name: "বড় ইলিশ", ifUpdatedAt: later(1000) });
    expect(merged.statusCode, merged.body).toBe(200);
    expect(merged.json()).toMatchObject({ name: "বড় ইলিশ" });
    expect(merged.json().checkedAt).not.toBeNull();
    // A newer edit still wins.
    c.setNow(later(9000));
    const newer = await c.call(c.member, "PATCH", url, { checked: false, clientUpdatedAt: later(8000) });
    expect(newer.json().checkedAt).toBeNull();
  });
});

it("since returns tombstones", async () => {
  await withShopping(async (c) => {
    const a = await c.item("আলু");
    const b = await c.item("পেঁয়াজ");
    c.setNow(later(10_000));
    await c.call(c.owner, "DELETE", `${c.base}/items/${a.id}`);
    await c.call(c.owner, "PATCH", `${c.base}/items/${b.id}`, { qtyText: "২ কেজি" });
    const res = await c.call(c.member, "GET", `${c.base}?since=${later(5000)}`);
    const got = res.json<ShoppingListWithItems>().items;
    expect(got.map((i) => i.id).sort()).toEqual([a.id, b.id].sort());
    expect(got.find((i) => i.id === a.id)?.deletedAt).toBe(later(10_000));
    expect(got.find((i) => i.id === b.id)).toMatchObject({ qtyText: "২ কেজি" });
    const none = await c.call(c.member, "GET", `${c.base}?since=${later(20_000)}`);
    expect(none.json<ShoppingListWithItems>().items).toEqual([]);
    const bad = await c.call(c.member, "GET", `${c.base}?since=nope`);
    expect(bad.statusCode).toBe(400);
  });
});
