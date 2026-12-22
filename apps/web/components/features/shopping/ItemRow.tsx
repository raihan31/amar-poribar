"use client";

import type { ShoppingItem } from "@/lib/api/hooks/useShopping";
import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";

export interface ItemRowProps {
  item: ShoppingItem;
  /** Display name of who wrote the item. */
  author: string;
  onToggle: (item: ShoppingItem) => void;
}

/** One bazaar line: a 48 px check box, "name · qty", who wrote it, the price (F5). */
export function ItemRow({ item, author, onToggle }: ItemRowProps) {
  const t = useT();
  const { money } = useFormat();
  const bought = item.checkedAt != null;
  const label = item.qtyText ? `${item.name} · ${item.qtyText}` : item.name;
  return (
    <li className="shop-row" data-bought={bought ? "1" : undefined}>
      <input
        type="checkbox"
        className="shop-check"
        checked={bought}
        onChange={() => onToggle(item)}
        aria-label={t(bought ? "shop.boughtLabel" : "shop.todoLabel")}
      />
      <div className="shop-main">
        <div className="shop-name">{label}</div>
        <div className="shop-sub">
          {t("shop.writtenBy", { name: author })} · {t(bought ? "shop.statusBought" : "shop.statusTodo")}
        </div>
      </div>
      {item.estPricePaisa != null && <div className="shop-price">{money(item.estPricePaisa)}</div>}
    </li>
  );
}
