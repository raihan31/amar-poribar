import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { server } from "@/mocks/server";
import { FamilyContext, type FamilyValue } from "@/components/shell/useFamily";
import BuzzPage from "./page";

let search = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => search,
}));

const members = [
  { userId: "u1", role: "owner", name: "আব্বু", phone: "01700000001" },
  { userId: "u2", role: "admin", name: "আম্মু", phone: "01700000002" },
  { userId: "u4", role: "member", name: "দাদি", phone: "01700000004", quiet: true },
  { userId: "u5", role: "viewer", name: "তানভীর", phone: "01700000005" },
];

function setup(query = "") {
  search = new URLSearchParams(query);
  const sent: unknown[] = [];
  server.use(
    http.get("*/api/proxy/v1/families/f1/members", () => HttpResponse.json(members)),
    http.post("*/api/proxy/v1/families/f1/nudges", async ({ request }) => {
      const body = (await request.json()) as { recipientIds: string[] };
      sent.push(body);
      return HttpResponse.json(
        { items: body.recipientIds.map((r, i) => ({ nudgeId: `n${i}`, recipientId: r, state: "sent" })) },
        { status: 201 },
      );
    }),
  );
  const family = { id: "f1", name: "রহিম পরিবার", role: "owner" as const };
  const value: FamilyValue = { family, families: [family], role: "owner", switchFamily: () => {}, me: { id: "u1" } };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <FamilyContext.Provider value={value}>
        <BuzzPage />
      </FamilyContext.Provider>
    </QueryClientProvider>,
  );
  return { sent };
}

describe("buzz page", () => {
  it("query params preselect and the buzz is sent", async () => {
    const { sent } = setup("to=u2&phrase=budget");
    expect(screen.getByRole("heading", { name: "কম্পন পাঠান" })).toBeInTheDocument();
    const send = await screen.findByRole("button", { name: /আম্মুকে কম্পন পাঠান/ });
    expect(screen.queryByRole("button", { name: "আব্বু" })).not.toBeInTheDocument(); // never oneself
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "বাজেট শেষ" })).toHaveAttribute("aria-pressed", "true"),
    );
    expect(screen.getByRole("button", { name: "মাঝারি" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "জোরে" }));
    await userEvent.click(send);
    await waitFor(() =>
      expect(sent).toEqual([{ recipientIds: ["u2"], phraseId: "budget_over", intensity: "strong", source: "manual" }]),
    );
    expect(await screen.findByText("পাঠানো হয়েছে")).toBeInTheDocument();
  });

  it("quiet recipient shows the quiet-hours note before sending", async () => {
    setup();
    await userEvent.click(await screen.findByRole("button", { name: "দাদি" }));
    expect(screen.getByText("দাদি: চুপ সময়, পরে দেখবেন")).toBeInTheDocument();
  });

  it("rate limit shows the wait message", async () => {
    setup("to=u2");
    server.use(
      http.post("*/api/proxy/v1/families/f1/nudges", () =>
        HttpResponse.json(
          { error: { code: "nudge_rate_limited", message: "Too many", details: { retryAfterSeconds: 40 } } },
          { status: 429 },
        ),
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "খেতে আসুন" })).toHaveAttribute("aria-pressed", "true"),
    );
    await userEvent.click(await screen.findByRole("button", { name: /আম্মুকে কম্পন পাঠান/ }));
    expect(await screen.findByText("একটু পরে আবার পাঠান।")).toBeInTheDocument();
  });
});
