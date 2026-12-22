import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { useNudgePhrases } from "@/lib/comms/nudges";
import { PhrasePicker } from "./PhrasePicker";

function Harness() {
  const { data = [] } = useNudgePhrases();
  const [selected, setSelected] = useState<string | null>("come_eat");
  return <PhrasePicker phrases={data} selected={selected} onSelect={setSelected} />;
}

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Harness />
    </QueryClientProvider>,
  );
}

describe("PhrasePicker", () => {
  it("seven phrases from the catalogue", async () => {
    setup();
    const group = await screen.findByRole("group", { name: "কী বলবেন?" });
    await waitFor(() => expect(within(group).getAllByRole("button")).toHaveLength(7));
    expect(
      within(group)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["খেতে আসুন", "ফোন করুন", "বাড়ি আসুন", "খরচ লিখুন", "ওষুধ খান", "শুধু ডাকছি", "বাজেট শেষ"]);
  });

  it("one phrase is chosen at a time", async () => {
    setup();
    const home = await screen.findByRole("button", { name: "বাড়ি আসুন" });
    expect(screen.getByRole("button", { name: "খেতে আসুন" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(home);
    expect(home).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "খেতে আসুন" })).toHaveAttribute("aria-pressed", "false");
  });
});
