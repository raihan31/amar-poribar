import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { InboxItem } from "@/lib/api/hooks/useInbox";
import { InboxList } from "./InboxList";

const item = (n: number, readAt: string | null): InboxItem => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  kind: "daily_reminder",
  title: `খবর ${n}`,
  body: "",
  speechText: `খবর ${n}`,
  data: {},
  familyId: "f1",
  readAt,
  seq: n,
  createdAt: `2026-12-0${n}T10:00:00.000Z`,
});

describe("InboxList", () => {
  it("unread first, read after", () => {
    // Server order is newest first: 4 (read), 3 (unread), 2 (read), 1 (unread).
    const items = [item(4, "2026-12-04T11:00:00Z"), item(3, null), item(2, "2026-12-02T11:00:00Z"), item(1, null)];
    render(<InboxList items={items} onListen={vi.fn()} />);
    const rows = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(rows.map((r) => within(r).getByText(/^খবর \d/).textContent)).toEqual(["খবর 3", "খবর 1", "খবর 4", "খবর 2"]);
    expect(rows.map((r) => r.getAttribute("data-unread"))).toEqual(["1", "1", null, null]);
  });

  it("empty list says so", () => {
    render(<InboxList items={[]} onListen={vi.fn()} />);
    expect(screen.getByText("কোনো নতুন খবর নেই।")).toBeInTheDocument();
  });
});
