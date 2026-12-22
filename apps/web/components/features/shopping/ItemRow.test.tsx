import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ShoppingItem } from "@/lib/api/hooks/useShopping";
import { ItemRow } from "./ItemRow";

const base: ShoppingItem = {
  id: "i1",
  name: "চাল",
  qtyText: "৫ কেজি",
  addedBy: "u2",
  checkedAt: null,
  checkedBy: null,
  estPricePaisa: 35000,
  position: 1,
  updatedAt: "2026-12-05T10:00:00.000Z",
};

describe("ItemRow", () => {
  it("checking marks bought by me", () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <ul>
        <ItemRow item={base} author="আম্মু" onToggle={onToggle} />
      </ul>,
    );
    const box = screen.getByRole("checkbox", { name: "কিনতে বাকি" });
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    expect(onToggle).toHaveBeenCalledWith(base);
    rerender(
      <ul>
        <ItemRow
          item={{ ...base, checkedAt: "2026-12-05T10:01:00Z", checkedBy: "me" }}
          author="আম্মু"
          onToggle={onToggle}
        />
      </ul>,
    );
    expect(screen.getByRole("checkbox", { name: "কেনা হয়েছে" })).toBeChecked();
  });

  it("shows name, qty, author and price", () => {
    render(
      <ul>
        <ItemRow item={base} author="আম্মু" onToggle={vi.fn()} />
      </ul>,
    );
    expect(screen.getByText("চাল · ৫ কেজি")).toBeInTheDocument();
    expect(screen.getByText("আম্মু লিখেছেন · বাকি")).toBeInTheDocument();
    expect(screen.getByText(/৩৫০/)).toBeInTheDocument();
  });
});
