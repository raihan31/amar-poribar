import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { qk } from "@/lib/api/queryKeys";
import { applyFrame, catchUp, type ConversationRow } from "./bridge";
import { parseServerFrame, type ServerFrame } from "./protocol";

const FID = "fam-1";
const keys = qk.family(FID);
const opts = { familyId: FID, meId: "me" };

function frame(raw: object): ServerFrame {
  const f = parseServerFrame(JSON.stringify(raw));
  if (!f) throw new Error(`invalid frame ${JSON.stringify(raw)}`);
  return f;
}

const msg = (id: string, conversationId: string, senderId: string) => ({
  id,
  conversationId,
  senderId,
  kind: "text",
  body: `body ${id}`,
  createdAt: "2026-12-05T10:00:00Z",
});

describe("bridge", () => {
  it("msg prepends and increments unread", () => {
    const qc = new QueryClient();
    qc.setQueryData(keys.messages("c1"), [msg("m1", "c1", "u2")]);
    qc.setQueryData<ConversationRow[]>(keys.conversations(), [
      { id: "c0", unread: 0 },
      { id: "c1", unread: 2 },
    ]);

    applyFrame(qc, opts, frame({ t: "msg", id: "e1", message: msg("m2", "c1", "u2") }));

    expect((qc.getQueryData(keys.messages("c1")) as Array<{ id: string }>).map((m) => m.id)).toEqual(["m2", "m1"]);
    const list = qc.getQueryData<ConversationRow[]>(keys.conversations())!;
    expect(list.map((c) => c.id)).toEqual(["c1", "c0"]);
    expect(list[0]).toMatchObject({ unread: 3, lastMessage: { id: "m2" } });

    // Same message again (own REST send echoed back) is not duplicated.
    applyFrame(qc, opts, frame({ t: "msg", id: "e2", message: msg("m2", "c1", "u2") }));
    expect(qc.getQueryData<unknown[]>(keys.messages("c1"))).toHaveLength(2);

    // My own message moves the row but leaves unread alone.
    applyFrame(qc, opts, frame({ t: "msg", id: "e3", message: msg("m3", "c0", "me") }));
    expect(qc.getQueryData<ConversationRow[]>(keys.conversations())![0]).toMatchObject({ id: "c0", unread: 0 });
  });

  it("msg prepends into the first page of an infinite query", () => {
    const qc = new QueryClient();
    qc.setQueryData(keys.messages("c1"), {
      pages: [{ items: [msg("m2", "c1", "u2")], nextCursor: "x" }, { items: [msg("m1", "c1", "u2")] }],
      pageParams: [null, "x"],
    });
    applyFrame(qc, opts, frame({ t: "msg", message: msg("m3", "c1", "u2") }));
    const d = qc.getQueryData<{ pages: Array<{ items: Array<{ id: string }>; nextCursor?: string }> }>(
      keys.messages("c1"),
    )!;
    expect(d.pages[0]!.items.map((m) => m.id)).toEqual(["m3", "m2"]);
    expect(d.pages[0]!.nextCursor).toBe("x");
    expect(d.pages[1]!.items.map((m) => m.id)).toEqual(["m1"]);
  });

  it("msg for an unknown conversation refetches the list", () => {
    const qc = new QueryClient();
    qc.setQueryData<ConversationRow[]>(keys.conversations(), [{ id: "c0", unread: 0 }]);
    const spy = vi.spyOn(qc, "invalidateQueries");
    applyFrame(qc, opts, frame({ t: "msg", message: msg("m1", "c9", "u2") }));
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ queryKey: keys.conversations() }));
  });

  it("presence updates query", () => {
    const qc = new QueryClient();
    qc.setQueryData(keys.presence(), [
      { userId: "u1", online: true, lastSeenAt: null },
      { userId: "u2", online: false, lastSeenAt: "2026-12-05T06:00:00Z" },
    ]);
    applyFrame(qc, opts, frame({ t: "presence", userId: "u2", online: true }));
    applyFrame(qc, opts, frame({ t: "presence", ts: "2026-12-05T10:00:00Z", userId: "u1", online: false }));
    applyFrame(qc, opts, frame({ t: "presence", userId: "u3", online: true }));
    expect(qc.getQueryData(keys.presence())).toEqual([
      { userId: "u1", online: false, lastSeenAt: "2026-12-05T10:00:00Z" },
      { userId: "u2", online: true, lastSeenAt: null },
      { userId: "u3", online: true, lastSeenAt: null },
    ]);
  });

  it("msg.receipt marks read and clears my unread", () => {
    const qc = new QueryClient();
    qc.setQueryData(keys.messages("c1"), [msg("0003", "c1", "me"), msg("0002", "c1", "me"), msg("0001", "c1", "u2")]);
    qc.setQueryData<ConversationRow[]>(keys.conversations(), [{ id: "c1", unread: 4 }]);
    applyFrame(qc, opts, frame({ t: "msg.receipt", conversationId: "c1", userId: "u2", upTo: "0002" }));
    const ms = qc.getQueryData<Array<{ id: string; readBy?: string[] }>>(keys.messages("c1"))!;
    expect(ms.map((m) => m.readBy ?? [])).toEqual([[], ["u2"], []]);
    applyFrame(qc, opts, frame({ t: "msg.receipt", conversationId: "c1", userId: "me", upTo: "0003" }));
    expect(qc.getQueryData<ConversationRow[]>(keys.conversations())![0]!.unread).toBe(0);
  });

  it("msg.deleted tombstones the message", () => {
    const qc = new QueryClient();
    qc.setQueryData(keys.messages("c1"), [msg("m1", "c1", "u2"), msg("m2", "c1", "u2")]);
    applyFrame(qc, opts, frame({ t: "msg.deleted", ts: "2026-12-05T11:00:00Z", messageId: "m1" }));
    const ms = qc.getQueryData<Array<{ id: string; body: string | null; deletedAt?: string }>>(keys.messages("c1"))!;
    expect(ms[0]).toMatchObject({ id: "m1", body: null, deletedAt: "2026-12-05T11:00:00Z" });
    expect(ms[1]).toMatchObject({ id: "m2", body: "body m2" });
  });

  it("inbox prepends and bumps the badge", () => {
    const qc = new QueryClient();
    qc.setQueryData(keys.inbox(), { pages: [{ items: [{ id: "n1" }], unread: 1 }], pageParams: [null] });
    applyFrame(qc, opts, frame({ t: "inbox", item: { id: "n2", kind: "budget" } }));
    const d = qc.getQueryData<{ pages: Array<{ items: Array<{ id: string }>; unread: number }> }>(keys.inbox())!;
    expect(d.pages[0]!.items.map((i) => i.id)).toEqual(["n2", "n1"]);
    expect(d.pages[0]!.unread).toBe(2);
  });

  it("shopping.item patches in place with last write wins", () => {
    const qc = new QueryClient();
    qc.setQueryData(keys.shopping(), {
      id: "L1",
      items: [{ id: "i1", name: "চাল", checked: false, updatedAt: "2026-12-05T10:00:00Z" }],
    });
    applyFrame(
      qc,
      opts,
      frame({ t: "shopping.item", item: { id: "i1", checked: true, updatedAt: "2026-12-05T10:01:00Z" } }),
    );
    applyFrame(
      qc,
      opts,
      frame({ t: "shopping.item", item: { id: "i1", checked: false, updatedAt: "2026-12-05T09:00:00Z" } }),
    );
    applyFrame(qc, opts, frame({ t: "shopping.item", item: { id: "i2", listId: "L1", name: "ডাল" } }));
    const d = qc.getQueryData<{ items: Array<{ id: string; checked?: boolean; name: string }> }>(keys.shopping())!;
    expect(d.items).toEqual([
      expect.objectContaining({ id: "i1", name: "চাল", checked: true }),
      expect.objectContaining({ id: "i2", name: "ডাল" }),
    ]);
  });

  it("nudge and call.invite open their overlays", () => {
    const qc = new QueryClient();
    const onNudge = vi.fn();
    const onCallInvite = vi.fn();
    const o = { ...opts, onNudge, onCallInvite };
    applyFrame(
      qc,
      o,
      frame({ t: "nudge", nudgeId: "n1", from: "u2", phraseId: "p1", phrase: "খেতে আসুন", intensity: "medium" }),
    );
    applyFrame(qc, o, frame({ t: "call.invite", callId: "k1", from: "u2" }));
    expect(onNudge).toHaveBeenCalledWith(expect.objectContaining({ nudgeId: "n1" }));
    expect(onCallInvite).toHaveBeenCalledWith(expect.objectContaining({ callId: "k1" }));
  });

  it("catch-up refetches conversations, inbox and presence", async () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, "invalidateQueries");
    await catchUp(qc, FID);
    expect(spy.mock.calls.map((c) => c[0]?.queryKey)).toEqual([keys.conversations(), keys.inbox(), keys.presence()]);
  });
});
