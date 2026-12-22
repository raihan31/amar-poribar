import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { server } from "@/mocks/server";
import { CONSENT_SESSION_KEY, MediaConsentNotice } from "./MediaConsentNotice";

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
}

describe("MediaConsentNotice", () => {
  beforeEach(() => sessionStorage.removeItem(CONSENT_SESSION_KEY));

  it("shown once", async () => {
    const posted: unknown[] = [];
    server.use(
      // The server still says "not accepted" (e.g. replica lag); the session remembers it.
      http.get("*/api/proxy/v1/me/consents", () =>
        HttpResponse.json({ privacyPolicy: { current: "2026-01" }, voiceNotes: { accepted: false } }),
      ),
      http.post("*/api/proxy/v1/me/consents", async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json({ ok: true });
      }),
    );
    const first = render(wrap(<MediaConsentNotice>recorder</MediaConsentNotice>));
    expect(await screen.findByText("ভয়েস মেসেজ আমাদের সার্ভারে থাকবে, ১৮০ দিন পর মুছে যাবে।")).toBeInTheDocument();
    expect(screen.queryByText("recorder")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "বুঝেছি" }));
    expect(await screen.findByText("recorder")).toBeInTheDocument();
    expect(posted).toEqual([{ kind: "voice_notes", version: "2026-01", locale: "bn" }]);
    first.unmount();

    render(wrap(<MediaConsentNotice>recorder</MediaConsentNotice>));
    expect(screen.getByText("recorder")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "বুঝেছি" })).toBeNull();
    expect(posted).toHaveLength(1);
  });

  it("not shown when the server already has the consent", async () => {
    server.use(
      http.get("*/api/proxy/v1/me/consents", () =>
        HttpResponse.json({ privacyPolicy: { current: "2026-01" }, voiceNotes: { accepted: true } }),
      ),
    );
    render(wrap(<MediaConsentNotice>recorder</MediaConsentNotice>));
    expect(await screen.findByText("recorder")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "বুঝেছি" })).toBeNull();
  });

  it("save failure keeps the notice with an error", async () => {
    server.use(
      http.post("*/api/proxy/v1/me/consents", () =>
        HttpResponse.json({ error: { code: "internal_error", message: "x" } }, { status: 500 }),
      ),
    );
    render(wrap(<MediaConsentNotice>recorder</MediaConsentNotice>));
    await userEvent.click(await screen.findByRole("button", { name: "বুঝেছি" }));
    expect(await screen.findByText("সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।")).toBeInTheDocument();
    expect(screen.queryByText("recorder")).toBeNull();
  });
});
