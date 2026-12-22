import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { server } from "@/mocks/server";
import { translate } from "@/lib/i18n/useT";
import { DraftCard } from "./DraftCard";

const draft = {
  id: "r1",
  name: "বাসা ভাড়া",
  amountPaisa: 1_200_000,
  categoryId: null,
  accountId: "a1",
  dayOfMonth: 5,
  startsOn: "2026-01-01",
  endsOn: null,
  remindDaysBefore: 2,
  dueOn: "2026-06-05",
};

describe("DraftCard", () => {
  it("confirm creates once and removes card", async () => {
    const hits = vi.fn();
    server.use(
      http.post("*/api/proxy/v1/families/f1/recurring/r1/confirm", () => {
        hits();
        return HttpResponse.json({ id: "t1" }, { status: 201 });
      }),
    );
    const onDone = vi.fn();
    render(<DraftCard familyId="f1" draft={draft} accountName="ক্যাশ" onDone={onDone} />);
    expect(screen.getByText("বাসা ভাড়া ৳ ১২,০০০ দেওয়া হয়েছে?")).toBeInTheDocument();
    expect(screen.getByText("আজ ৫ তারিখ · ক্যাশ থেকে")).toBeInTheDocument();
    const yes = screen.getByRole("button", { name: translate("bn", "rec.yes") });
    await userEvent.dblClick(yes);
    await waitFor(() => expect(screen.queryByTestId("draft-card")).toBeNull());
    expect(hits).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("skip hides for the month", async () => {
    const hits = vi.fn();
    server.use(
      http.post("*/api/proxy/v1/families/f1/recurring/r1/skip", ({ request }) => {
        hits(new URL(request.url).searchParams.get("month"));
        return HttpResponse.json({ skipped: true, month: "2026-06" });
      }),
    );
    render(<DraftCard familyId="f1" draft={draft} month="2026-06" />);
    await userEvent.click(screen.getByRole("button", { name: translate("bn", "rec.no") }));
    await waitFor(() => expect(screen.queryByTestId("draft-card")).toBeNull());
    expect(hits).toHaveBeenCalledWith("2026-06");
  });
});
