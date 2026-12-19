import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CallControls } from "./CallControls";

describe("CallControls", () => {
  it("end button is 88px with label", async () => {
    const onEnd = vi.fn();
    render(<CallControls micOn camOn onMic={() => {}} onCamera={() => {}} onEnd={onEnd} />);
    const end = screen.getByRole("button", { name: "কল শেষ" });
    expect(end).toHaveStyle({ width: "88px", height: "88px" });
    expect(screen.getByText("শেষ করুন")).toBeInTheDocument();
    await userEvent.click(end);
    expect(onEnd).toHaveBeenCalled();
  });

  it("mic and camera are 72px with labels that follow their state", async () => {
    const onMic = vi.fn();
    const { rerender } = render(<CallControls micOn camOn onMic={onMic} onCamera={() => {}} onEnd={() => {}} />);
    const mic = screen.getByRole("button", { name: "মাইক" });
    expect(mic).toHaveStyle({ width: "72px", height: "72px" });
    await userEvent.click(mic);
    expect(onMic).toHaveBeenCalled();
    rerender(<CallControls micOn={false} camOn={false} onMic={onMic} onCamera={() => {}} onEnd={() => {}} />);
    expect(screen.getByRole("button", { name: "মাইক বন্ধ" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("ক্যামেরা বন্ধ")).toBeInTheDocument();
  });
});
