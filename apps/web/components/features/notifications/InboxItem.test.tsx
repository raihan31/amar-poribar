import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { InboxItem as Item } from "@/lib/api/hooks/useInbox";
import { InboxItem } from "./InboxItem";

const item = (over: Partial<Item> = {}): Item => ({
  id: "00000000-0000-4000-8000-000000000001",
  kind: "budget_threshold",
  title: "বাজেট ৮০% শেষ",
  body: "বাজারের বাজেটের ৮০% খরচ হয়ে গেছে।",
  speechText: "বাজারের বাজেটের আশি শতাংশ খরচ হয়ে গেছে।",
  data: {},
  familyId: "f1",
  readAt: null,
  seq: 1,
  createdAt: new Date().toISOString(),
  ...over,
});

describe("InboxItem", () => {
  it("invite item shows accept/decline", () => {
    const onAccept = vi.fn();
    const onDecline = vi.fn();
    const invite = item({
      kind: "invite",
      title: "পরিবারে আমন্ত্রণ",
      body: "আব্বু আপনাকে রহিম পরিবারে ডাকছেন",
      data: { token: "tok" },
    });
    render(<InboxItem item={invite} onListen={vi.fn()} onAccept={onAccept} onDecline={onDecline} />);
    expect(screen.getByText("আমন্ত্রণ")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "যোগ দিন" }));
    fireEvent.click(screen.getByRole("button", { name: "না" }));
    expect(onAccept).toHaveBeenCalledWith(invite);
    expect(onDecline).toHaveBeenCalledWith(invite);
  });

  it("other kinds have no invite buttons; listen speaks the item", () => {
    const onListen = vi.fn();
    const budget = item();
    render(<InboxItem item={budget} onListen={onListen} />);
    expect(screen.getByText("বাজেট")).toBeInTheDocument();
    expect(screen.getByText("বাজেট ৮০% শেষ")).toBeInTheDocument();
    expect(screen.getByText("এইমাত্র")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "যোগ দিন" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "শুনুন" }));
    expect(onListen).toHaveBeenCalledWith(budget);
  });

  it("kind words follow the design", () => {
    const { rerender } = render(<InboxItem item={item({ kind: "daily_reminder" })} onListen={vi.fn()} />);
    expect(screen.getByText("রোজকার মনে করানো")).toBeInTheDocument();
    rerender(<InboxItem item={item({ kind: "bill_due" })} onListen={vi.fn()} />);
    expect(screen.getByText("বিল মনে করানো")).toBeInTheDocument();
    rerender(<InboxItem item={item({ kind: "nudge" })} onListen={vi.fn()} />);
    expect(screen.getByText("কম্পন")).toBeInTheDocument();
  });
});
