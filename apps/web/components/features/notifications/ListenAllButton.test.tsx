import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxItem } from "@/lib/api/hooks/useInbox";
import { ListenAllButton } from "./ListenAllButton";

const item = (n: number, readAt: string | null): InboxItem => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  kind: "budget_threshold",
  title: `খবর ${n}`,
  body: "",
  speechText: `কথা ${n}`,
  data: {},
  familyId: "f1",
  readAt,
  seq: n,
  createdAt: `2026-12-0${n}T10:00:00.000Z`,
});

type Utterance = { text: string; onend?: () => void };

beforeEach(() => {
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      onend?: () => void;
      constructor(public text: string) {}
    },
  );
  // Each utterance "finishes" on the next tick so the queue moves on.
  vi.spyOn(window.speechSynthesis, "speak").mockImplementation((u) => {
    const utt = u as unknown as Utterance;
    globalThis.__spoken.push(utt.text);
    setTimeout(() => utt.onend?.(), 0);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ListenAllButton", () => {
  it("speaks items in order", async () => {
    const items = [item(4, "2026-12-04T11:00:00Z"), item(3, null), item(2, null), item(1, "2026-12-01T11:00:00Z")];
    render(<ListenAllButton items={items} />);
    fireEvent.click(screen.getByRole("button", { name: "সব শুনুন" }));
    await waitFor(() => expect(globalThis.__spoken).toEqual(["কথা 3", "কথা 2"]));
  });

  it("with nothing unread it reads everything", async () => {
    const items = [item(2, "2026-12-02T11:00:00Z"), item(1, "2026-12-01T11:00:00Z")];
    render(<ListenAllButton items={items} />);
    fireEvent.click(screen.getByRole("button", { name: "সব শুনুন" }));
    await waitFor(() => expect(globalThis.__spoken).toEqual(["কথা 2", "কথা 1"]));
  });

  it("disabled with no items", () => {
    render(<ListenAllButton items={[]} />);
    expect(screen.getByRole("button", { name: "সব শুনুন" })).toBeDisabled();
  });
});
