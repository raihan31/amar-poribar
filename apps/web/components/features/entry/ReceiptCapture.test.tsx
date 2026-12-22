import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/provider";
import { server } from "@/mocks/server";
import { ReceiptCapture } from "./ReceiptCapture";

afterEach(() => vi.unstubAllGlobals());

function setup(onRead = vi.fn()) {
  render(
    <I18nProvider initial={{ locale: "bn", numerals: "bn", simple: false }}>
      <ReceiptCapture familyId="f1" onRead={onRead} />
    </I18nProvider>,
  );
  return onRead;
}

describe("ReceiptCapture", () => {
  it("refuses a picture over 5 MB without calling the server", async () => {
    let called = false;
    server.use(http.post("*/ai/receipt", () => ((called = true), HttpResponse.json({}))));
    setup();
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "a.jpg", { type: "image/jpeg" });
    await userEvent.upload(screen.getByTestId("receipt-file"), big);
    expect(await screen.findByText("ছবি অনেক বড়।")).toBeInTheDocument();
    expect(called).toBe(false);
  });

  it("plan_required links to /plans", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 10, height: 10, close: () => undefined }));
    HTMLCanvasElement.prototype.getContext = (() => ({ drawImage: () => undefined })) as never;
    HTMLCanvasElement.prototype.toBlob = ((cb: (b: Blob) => void) => cb(new Blob([new Uint8Array(500)]))) as never;
    server.use(
      http.post("*/ai/receipt", () =>
        HttpResponse.json({ error: { code: "plan_required", message: "plan" } }, { status: 403 }),
      ),
    );
    setup();
    await userEvent.upload(
      screen.getByTestId("receipt-file"),
      new File([new Uint8Array(1000)], "a.jpg", { type: "image/jpeg" }),
    );
    await waitFor(() => expect(screen.getByRole("link")).toHaveAttribute("href", "/plans"));
  });
});
