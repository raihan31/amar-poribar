import { render, screen } from "@testing-library/react";
import { memberNames } from "@/lib/chat/format";
import type { Conversation } from "@/lib/api/hooks/useMessages";
import { ConversationRow } from "./ConversationRow";

const name = memberNames([
  { userId: "u1", displayName: "আব্বু" },
  { userId: "u2", displayName: "আম্মু" },
  { userId: "u4", displayName: "দাদি" },
]);
const NOW = Date.parse("2026-12-05T12:30:00Z"); // 18:30 in Dhaka

function row(c: Conversation) {
  return render(
    <ul>
      <ConversationRow conversation={c} meId="u1" name={name} now={NOW} />
    </ul>,
  );
}

describe("ConversationRow", () => {
  it("unread badge Bangla aria-label", () => {
    row({
      id: "g",
      kind: "group",
      title: "সবাই",
      unread: 2,
      last: { id: "m1", kind: "text", preview: "ইলিশ নেবেন?", senderId: "u1", createdAt: "2026-12-05T12:05:00Z" },
      members: [],
    });
    expect(screen.getByRole("img", { name: "২টি নতুন" })).toBeInTheDocument();
    expect(screen.getByRole("link")).toHaveAttribute("href", "/chat/g");
    expect(screen.getByText("আপনি: ইলিশ নেবেন?")).toBeInTheDocument();
    expect(screen.getByText("সন্ধ্যা ৬:০৫")).toBeInTheDocument();
  });

  it("direct row shows the other member, typed preview and yesterday", () => {
    row({
      id: "d",
      kind: "direct",
      unread: 0,
      last: {
        id: "m2",
        kind: "system",
        createdAt: "2026-12-04T09:00:00Z",
        meta: { card: "nudge", phrase: "খেতে আসুন" },
      },
      members: [
        { userId: "u1", displayName: "আব্বু" },
        { userId: "u4", displayName: "দাদি" },
      ],
    });
    expect(screen.getByText("দাদি", { selector: ".chat-row-name" })).toBeInTheDocument();
    expect(screen.getByText("কম্পন: খেতে আসুন")).toBeInTheDocument();
    expect(screen.getByText("গতকাল")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /নতুন/ })).toBeNull();
  });

  it("voice preview carries its length", () => {
    row({
      id: "v",
      kind: "direct",
      last: { id: "m3", kind: "voice", createdAt: "2026-12-05T12:25:00Z", media: { durationMs: 12_000 } },
      members: [{ userId: "u2", displayName: "আম্মু" }],
    });
    expect(screen.getByText("ভয়েস · ০:১২")).toBeInTheDocument();
  });
});
