import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { server } from "@/mocks/server";
import { resetChatMock } from "@/mocks/chat";
import { fid } from "@/mocks/fixtures";
import { FamilyContext, type FamilyValue } from "@/components/shell/useFamily";
import type { ChatMessage } from "@/lib/api/hooks/useMessages";
import { FakeMediaRecorder, fakeRecorderEnv } from "@/lib/media/fake-media";
import { mediaOutbox, resetMediaOutbox, type PutFn } from "@/lib/media/upload";
import { forgetMediaUrl } from "@/lib/media/useMediaPlayer";
import { VoiceNoteScreen } from "./VoiceNoteScreen";
import { VoicePlayer } from "./VoicePlayer";
import { CONSENT_SESSION_KEY } from "./MediaConsentNotice";

const CID = fid("v", 1); // mock group "সবাই"
const replace = vi.fn();
let search = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace, back: vi.fn() }),
  useSearchParams: () => search,
}));

/** The presigned PUT, through fetch so MSW's mock bucket receives it. */
const put: PutFn = async (target, body) => {
  const res = await fetch(new URL(target.url, "http://localhost:3000"), {
    method: "PUT",
    headers: target.headers,
    body,
  });
  if (!res.ok) throw new Error(`put ${res.status}`);
};

function setup(env = fakeRecorderEnv()) {
  const family = { id: "f1", name: "রহিম পরিবার", role: "owner" as const };
  const value: FamilyValue = {
    family,
    families: [family],
    role: "owner",
    switchFamily: () => {},
    me: { id: fid("u", 1) },
  };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <FamilyContext.Provider value={value}>
        <VoiceNoteScreen env={env} upload={{ put, retryDelayMs: 0 }} />
      </FamilyContext.Provider>
    </QueryClientProvider>,
  );
  return { env, qc };
}

describe("voice note screen", () => {
  beforeEach(() => {
    resetChatMock();
    resetMediaOutbox();
    forgetMediaUrl();
    FakeMediaRecorder.reset();
    replace.mockReset();
    search = new URLSearchParams({ cid: CID });
    sessionStorage.setItem(CONSENT_SESSION_KEY, "1");
    // jsdom has no blob URLs.
    Object.assign(URL, { createObjectURL: () => "blob:preview", revokeObjectURL: () => {} });
  });
  afterEach(() => {
    sessionStorage.removeItem(CONSENT_SESSION_KEY);
    vi.restoreAllMocks();
  });

  it("record, listen, send: the thread gets a playable voice bubble", async () => {
    setup();
    expect(screen.getByRole("heading", { name: "ভয়েস পাঠান" })).toBeInTheDocument();
    expect(await screen.findByText("সবাইকে পাঠানো হবে · সর্বোচ্চ ১ মিনিট")).toBeInTheDocument();
    expect(screen.getByText("মাইক চালু করতে দিন, নইলে রেকর্ড হবে না।")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "রেকর্ড শুরু করুন" }));
    expect(await screen.findByText("রেকর্ড হচ্ছে")).toBeInTheDocument();
    expect(screen.getByRole("timer")).toHaveTextContent("০:০০");
    expect(screen.getByText("ফোনের কাছে মুখ রেখে বলুন")).toBeInTheDocument();
    expect(screen.getByText("পাঠানোর আগে একবার শুনে নিতে পারবেন।")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "থামুন, শুনুন" }));
    expect(await screen.findByLabelText("রেকর্ড করা কথা")).toBeInTheDocument(); // <audio controls>
    expect(screen.getByRole("button", { name: "আবার করুন" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "পাঠান" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith(`/chat/${CID}`));
    expect(mediaOutbox()).toEqual([]);

    // The stored message carries a media id whose signed URL plays.
    const page = (await (await fetch(`http://localhost:3000/api/proxy/v1/conversations/${CID}/messages`)).json()) as {
      items: ChatMessage[];
    };
    const sent = page.items[0]!;
    expect(sent).toMatchObject({ kind: "voice", media: { id: expect.any(String) } });
    const played: string[] = [];
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
      played.push(this.src);
      return Promise.resolve();
    });
    render(<VoicePlayer message={sent} mine senderName="" />);
    await userEvent.click(screen.getByRole("button", { name: "শুনুন" }));
    await waitFor(() => expect(played[0]).toContain(`/api/proxy/v1/mock-storage/${sent.media!.id}`));
    const audio = await fetch(new URL(played[0]!, "http://localhost:3000"));
    expect(audio.ok).toBe(true);
    expect((await audio.arrayBuffer()).byteLength).toBe(2048);
  });

  it("too large is refused before any upload request", async () => {
    let presigned = 0;
    server.use(
      http.post("*/api/proxy/v1/conversations/:cid/voice-notes", () => {
        presigned += 1;
        return HttpResponse.json({});
      }),
    );
    FakeMediaRecorder.bytes = 700 * 1024;
    setup();
    await userEvent.click(await screen.findByRole("button", { name: "রেকর্ড শুরু করুন" }));
    await userEvent.click(await screen.findByRole("button", { name: "থামুন, শুনুন" }));
    await userEvent.click(await screen.findByRole("button", { name: "পাঠান" }));
    expect(await screen.findByText("অনেক বড়, ছোট করে রেকর্ড করুন।")).toBeInTheDocument();
    expect(presigned).toBe(0);
    expect(replace).not.toHaveBeenCalled();
  });

  it("denied microphone shows the steps, no crash", async () => {
    setup(fakeRecorderEnv({ deny: true }));
    await userEvent.click(await screen.findByRole("button", { name: "রেকর্ড শুরু করুন" }));
    expect(await screen.findByText("মাইক বা ক্যামেরা বন্ধ আছে")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "আবার চেষ্টা" })).toBeInTheDocument();
  });

  it("বাদ discards and goes back", async () => {
    const { env } = setup();
    await userEvent.click(await screen.findByRole("button", { name: "রেকর্ড শুরু করুন" }));
    await userEvent.click(await screen.findByRole("button", { name: "বাদ" }));
    expect(replace).toHaveBeenCalledWith(`/chat/${CID}`);
    expect(env.streams[0]!.tracks[0]!.stopped).toBe(true);
  });

  it("video message records and uploads with the video route", async () => {
    search = new URLSearchParams({ cid: CID, kind: "video" });
    setup();
    expect(screen.getByRole("heading", { name: "ভিডিও পাঠান" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "রেকর্ড শুরু করুন" }));
    await userEvent.click(await screen.findByRole("button", { name: "থামুন, দেখুন" }));
    await userEvent.click(await screen.findByRole("button", { name: "পাঠান" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith(`/chat/${CID}`));
    const page = (await (await fetch(`http://localhost:3000/api/proxy/v1/conversations/${CID}/messages`)).json()) as {
      items: ChatMessage[];
    };
    expect(page.items[0]).toMatchObject({ kind: "video", meta: { thumbMediaId: expect.any(String) } });
  });
});
