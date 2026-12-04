import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BuzzStateLine } from "./BuzzStateLine";

describe("BuzzStateLine", () => {
  it("states are words", () => {
    const { rerender } = render(<BuzzStateLine state="sent" />);
    expect(screen.getByText("পাঠানো হয়েছে")).toBeInTheDocument();
    rerender(<BuzzStateLine state="delivered" />);
    expect(screen.getByText("পৌঁছেছে")).toBeInTheDocument();
    rerender(<BuzzStateLine state="seen" />);
    expect(screen.getByText("দেখেছে")).toBeInTheDocument();
    rerender(<BuzzStateLine state="replied" reply="coming" />);
    expect(screen.getByText("আসছি")).toBeInTheDocument();
    rerender(<BuzzStateLine state="replied" reply="later" name="আম্মু" />);
    expect(screen.getByText("আম্মু · পরে বলছি")).toBeInTheDocument();
  });
});
