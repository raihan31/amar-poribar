import { render, screen } from "@testing-library/react";
import { memberNames } from "@/lib/chat/format";
import type { ChatMessage } from "@/lib/api/hooks/useMessages";
import { SystemCard } from "./SystemCard";

const name = memberNames([
  { userId: "u1", displayName: "আব্বু" },
  { userId: "u2", displayName: "আম্মু" },
]);
const card = (meta: Record<string, unknown>): ChatMessage => ({
  id: "s1",
  conversationId: "c1",
  senderId: null,
  kind: "system",
  body: null,
  meta,
  createdAt: "2026-12-05T12:00:00Z",
});

describe("SystemCard", () => {
  it("expense card links to transaction", () => {
    render(
      <SystemCard
        message={card({ card: "expense", by: "u2", category: "বাজার", amountPaisa: 85_000, transactionId: "t9" })}
        name={name}
      />,
    );
    const link = screen.getByRole("link", { name: /আম্মু খরচ লিখেছেন: বাজার ৳\s?৮৫০/ });
    expect(link).toHaveAttribute("href", "/txn/t9");
  });

  it("buzz card names sender and recipient", () => {
    render(<SystemCard message={card({ card: "nudge", from: "u1", to: "u2", phrase: "খেতে আসুন" })} name={name} />);
    expect(screen.getByText("আব্বু আম্মুকে কম্পন দিয়েছেন: খেতে আসুন")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("call cards say missed or ended", () => {
    const { rerender } = render(<SystemCard message={card({ card: "call", outcome: "missed" })} name={name} />);
    expect(screen.getByText("মিসড ভিডিও কল")).toBeInTheDocument();
    rerender(<SystemCard message={card({ card: "call", outcome: "completed", durationSec: 75 })} name={name} />);
    expect(screen.getByText("ভিডিও কল শেষ · ১:১৫")).toBeInTheDocument();
  });

  it("unknown card falls back to the server text", () => {
    render(<SystemCard message={{ ...card({ card: "future_kind" }), body: "নতুন কিছু" }} name={name} />);
    expect(screen.getByText("নতুন কিছু")).toBeInTheDocument();
  });
});
