import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { server } from "@/mocks/server";
import type { ChatMessage } from "@/lib/api/hooks/useMessages";
import { forgetMediaUrl } from "@/lib/media/useMediaPlayer";
import { VoicePlayer } from "./VoicePlayer";

const voice: ChatMessage = {
  id: "m1",
  conversationId: "c1",
  senderId: "u4",
  kind: "voice",
  body: null,
  media: { id: "md1", durationMs: 18_000 },
  createdAt: "2026-12-05T12:05:00Z",
};

let played: string[] = [];
let paused = 0;

describe("VoicePlayer", () => {
  beforeEach(() => {
    forgetMediaUrl();
    played = [];
    paused = 0;
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
      played.push(this.src);
      return Promise.resolve();
    });
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {
      paused += 1;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows owner, length and the 52 px play button", () => {
    render(<VoicePlayer message={voice} mine={false} senderName="দাদি" />);
    expect(screen.getByText("দাদির ভয়েস · ০:১৮")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "শুনুন" })).toHaveClass("voice-play");
    expect(screen.getByRole("slider", { name: "কোথা থেকে শুনবেন" })).toBeInTheDocument();
  });

  it("refetches signed url after expiry", async () => {
    let n = 0;
    server.use(
      http.get("*/api/proxy/v1/media/md1", () => {
        n += 1;
        return HttpResponse.json({
          url: `https://storage.test/md1?sig=${n}`,
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
        });
      }),
    );
    const t0 = Date.now();
    const now = vi.spyOn(Date, "now").mockReturnValue(t0);
    render(<VoicePlayer message={voice} mine={false} senderName="দাদি" />);

    await userEvent.click(screen.getByRole("button", { name: "শুনুন" }));
    await waitFor(() => expect(played).toEqual(["https://storage.test/md1?sig=1"]));
    await userEvent.click(screen.getByRole("button", { name: "থামান" }));
    expect(paused).toBeGreaterThan(0);

    // Within 4 minutes the cached link is reused.
    now.mockReturnValue(t0 + 3 * 60_000);
    await userEvent.click(screen.getByRole("button", { name: "শুনুন" }));
    await waitFor(() => expect(played).toHaveLength(2));
    expect(n).toBe(1);
    await userEvent.click(screen.getByRole("button", { name: "থামান" }));

    // After expiry a new signed link is fetched and played.
    now.mockReturnValue(t0 + 5 * 60_000);
    await userEvent.click(screen.getByRole("button", { name: "শুনুন" }));
    await waitFor(() => expect(n).toBe(2));
    await waitFor(() => expect(played[2]).toBe("https://storage.test/md1?sig=2"));
  });

  it("speed toggles 1× and 1.5×", async () => {
    render(<VoicePlayer message={voice} mine senderName="" />);
    expect(screen.getByText("আপনার ভয়েস · ০:১৮")).toBeInTheDocument();
    const speed = screen.getByRole("button", { name: "গতি ১×" });
    await userEvent.click(speed);
    expect(screen.getByRole("button", { name: "গতি ১.৫×" })).toHaveAttribute("aria-pressed", "true");
  });

  it("one player at a time", async () => {
    server.use(
      http.get("*/api/proxy/v1/media/:id", ({ params }) => HttpResponse.json({ url: `https://s/${params.id}` })),
    );
    render(
      <>
        <VoicePlayer message={voice} mine={false} senderName="দাদি" />
        <VoicePlayer
          message={{ ...voice, id: "m2", media: { id: "md2", durationMs: 5000 } }}
          mine={false}
          senderName="আম্মু"
        />
      </>,
    );
    const [a, b] = screen.getAllByRole("button", { name: "শুনুন" });
    await userEvent.click(a!);
    await waitFor(() => expect(played).toHaveLength(1));
    await userEvent.click(b!);
    await waitFor(() => expect(played).toHaveLength(2));
    expect(paused).toBe(1); // the first one was paused
  });

  it("clicking the bar seeks", async () => {
    render(<VoicePlayer message={voice} mine={false} senderName="দাদি" />);
    const bar = screen.getByRole("slider");
    vi.spyOn(bar, "getBoundingClientRect").mockReturnValue({ left: 0, width: 100 } as DOMRect);
    await userEvent.pointer({ keys: "[MouseLeft]", target: bar, coords: { clientX: 50 } });
    expect(bar).toHaveAttribute("aria-valuenow", "50");
    expect(screen.getByText("দাদির ভয়েস · ০:০৯")).toBeInTheDocument();
  });
});
