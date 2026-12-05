import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ChatMessage } from "@/lib/api/hooks/useMessages";
import { MessageBubble } from "./MessageBubble";

const base: ChatMessage = {
  id: "m1",
  conversationId: "c1",
  senderId: "u1",
  kind: "text",
  body: "হ্যাঁ, দুই কেজি নিন।",
  createdAt: "2026-12-05T12:05:00Z",
};

describe("MessageBubble", () => {
  it("own bubble right with receipt words", () => {
    const { container, rerender } = render(<MessageBubble message={base} mine senderName="" time="সন্ধ্যা ৬:০৫" />);
    expect(container.querySelector(".chat-msg--mine")).not.toBeNull();
    expect(screen.queryByRole("img")).toBeNull(); // no avatar on own messages
    expect(screen.getByText("পৌঁছেছে")).toBeInTheDocument();

    rerender(
      <MessageBubble message={{ ...base, receipts: [{ userId: "u2" }] }} mine senderName="" time="সন্ধ্যা ৬:০৫" />,
    );
    expect(screen.getByText("পড়েছে")).toBeInTheDocument();

    rerender(<MessageBubble message={{ ...base, status: "sending" }} mine senderName="" time="সন্ধ্যা ৬:০৫" />);
    expect(screen.getByText("পাঠানো হচ্ছে")).toBeInTheDocument();
  });

  it("other's bubble is left with avatar and name, and can be heard", async () => {
    const onSpeak = vi.fn();
    const { container } = render(
      <MessageBubble
        message={{ ...base, senderId: "u2" }}
        mine={false}
        senderName="আম্মু"
        time="সন্ধ্যা ৬:০২"
        onSpeak={onSpeak}
      />,
    );
    expect(container.querySelector(".chat-msg--mine")).toBeNull();
    expect(screen.getByRole("img", { name: "আম্মু" })).toBeInTheDocument();
    expect(screen.queryByText("পৌঁছেছে")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "শুনুন" }));
    expect(onSpeak).toHaveBeenCalledWith(base.body);
  });

  it("voice and video bubbles are playable", () => {
    const media = { ...base, body: null, senderId: "u2" };
    const { rerender } = render(
      <MessageBubble
        message={{ ...media, kind: "voice", media: { id: "md1", durationMs: 18_000 } }}
        mine={false}
        senderName="দাদি"
        time=""
      />,
    );
    expect(screen.getByRole("button", { name: "শুনুন" })).toBeInTheDocument();
    expect(screen.getByText("দাদির ভয়েস · ০:১৮")).toBeInTheDocument();

    rerender(
      <MessageBubble
        message={{ ...media, kind: "video", media: { id: "md2", durationMs: 24_000 } }}
        mine={false}
        senderName="তানভীর"
        time=""
      />,
    );
    expect(screen.getByRole("button", { name: "তানভীরের ভিডিও · ০:২৪" })).toBeInTheDocument();
  });

  it("failed send offers retry", async () => {
    const onRetry = vi.fn();
    render(<MessageBubble message={{ ...base, status: "failed" }} mine senderName="" time="" onRetry={onRetry} />);
    await userEvent.click(screen.getByRole("button", { name: "পাঠানো যায়নি · আবার চেষ্টা" }));
    expect(onRetry).toHaveBeenCalled();
  });

  it("delete from the menu, tombstone afterwards", async () => {
    const onDelete = vi.fn();
    const { rerender } = render(<MessageBubble message={base} mine senderName="" time="" onDelete={onDelete} />);
    await userEvent.click(screen.getByRole("button", { name: "আরও" }));
    await userEvent.click(screen.getByRole("button", { name: "মুছুন" }));
    expect(onDelete).toHaveBeenCalled();

    rerender(
      <MessageBubble message={{ ...base, body: null, deletedAt: "2026-12-05T12:06:00Z" }} mine senderName="" time="" />,
    );
    expect(screen.getByText("মুছে ফেলা হয়েছে")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "শুনুন" })).toBeNull();
  });
});
