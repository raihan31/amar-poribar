import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/mocks/server";
import { translate } from "@/lib/i18n/useT";
import { ExportButton } from "./ExportButton";

const T = (k: Parameters<typeof translate>[1]) => translate("bn", k);

describe("ExportButton", () => {
  it("polls until ready", async () => {
    let polls = 0;
    server.use(
      http.post("*/api/proxy/v1/me/export", () => HttpResponse.json({ requestId: "r1", status: "open" })),
      http.get("*/api/proxy/v1/me/export/r1", () => {
        polls += 1;
        return HttpResponse.json(
          polls < 3 ? { status: "open" } : { status: "done", downloadUrl: "https://files.test/export.zip" },
        );
      }),
    );
    render(<ExportButton intervalMs={20} />);
    await userEvent.click(screen.getByRole("button", { name: T("del.export") }));
    expect(await screen.findByText(T("del.exportPending"))).toBeInTheDocument();
    const link = await screen.findByRole("link", { name: T("del.exportDownload") }, { timeout: 2000 });
    expect(link).toHaveAttribute("href", "https://files.test/export.zip");
    expect(screen.getByText(T("del.exportReady"))).toBeInTheDocument();
    expect(polls).toBeGreaterThanOrEqual(3);
    const settled = polls;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });
    expect(polls).toBe(settled);
  });
});
