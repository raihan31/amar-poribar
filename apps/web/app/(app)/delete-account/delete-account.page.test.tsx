import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { vi } from "vitest";
import { server } from "@/mocks/server";
import { FamilyContext, type FamilyValue } from "@/components/shell/useFamily";
import { translate } from "@/lib/i18n/useT";
import type { RoleName } from "@/lib/types";
import DeleteAccountPage from "./page";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace, back: vi.fn() }),
}));

const T = (k: Parameters<typeof translate>[1]) => translate("bn", k);

function setup(role: RoleName, memberCount: number) {
  const calls: string[] = [];
  let erasureBody: unknown = null;
  server.use(
    http.get("*/api/proxy/v1/families/f1/members", () =>
      HttpResponse.json(
        Array.from({ length: memberCount }, (_, i) => ({
          userId: `u${i + 1}`,
          role: i === 0 ? "owner" : "admin",
          name: `M${i + 1}`,
          displayName: `M${i + 1}`,
          phone: "0",
        })),
      ),
    ),
    http.post("*/api/proxy/v1/me/erasure", async ({ request }) => {
      calls.push("erasure");
      erasureBody = await request.json();
      return HttpResponse.json({ requestId: "e1" });
    }),
    http.post("*/api/auth/logout", () => {
      calls.push("logout");
      return HttpResponse.json({ ok: true });
    }),
  );
  const family = { id: "f1", name: "রহিম পরিবার", role };
  const value: FamilyValue = {
    family,
    families: [family],
    role,
    switchFamily: () => {},
    me: { id: "u1", phone: "+8801712345678" },
  };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <FamilyContext.Provider value={value}>
        <DeleteAccountPage />
      </FamilyContext.Provider>
    </QueryClientProvider>,
  );
  return { calls, body: () => erasureBody };
}

describe("delete-account page", () => {
  it("logout after erasure request", async () => {
    const { calls, body } = setup("member", 3);
    const boxes = screen.getAllByRole("textbox");
    await userEvent.type(boxes[0]!, "678");
    await userEvent.click(screen.getByRole("button", { name: T("del.submit") }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/welcome?deleted=1"));
    expect(calls).toEqual(["erasure", "logout"]);
    expect(body()).toEqual({ confirmLast3: "678" });
  });

  it("keeps the button disabled for an owner with other members", async () => {
    setup("owner", 2);
    await screen.findByText(/রহিম পরিবার-এর মালিক/);
    await userEvent.type(screen.getAllByRole("textbox")[0]!, "678");
    expect(screen.getByRole("button", { name: T("del.submit") })).toHaveAttribute("aria-disabled", "true");
  });
});
