import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/test";
import { mockSession } from "../fixtures/auth";
import { runnable } from "./catalogue";
import { openScreen, FROZEN_NOW } from "./open";

const CONTROLS = "button, a[role=button], input, select";

interface Small {
  el: string;
  w: number;
  h: number;
}

/** Visible controls smaller than `min` px in either direction. Visually hidden helpers (clipped to 1 px) are skipped. */
async function smallControls(page: Page, min: number): Promise<Small[]> {
  return page.evaluate(
    ({ sel, min }) =>
      [...document.querySelectorAll<HTMLElement>(sel)]
        .map((e) => ({ e, r: e.getBoundingClientRect(), cs: getComputedStyle(e) }))
        .filter(({ e, r, cs }) => {
          if (r.width <= 1 || r.height <= 1 || cs.visibility === "hidden" || cs.display === "none") return false;
          if ((e as HTMLInputElement).type === "hidden") return false;
          return r.width < min || r.height < min;
        })
        .map(({ e, r }) => ({
          el: `${e.tagName.toLowerCase()}.${e.className}[${(e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 24)}]`,
          w: Math.round(r.width),
          h: Math.round(r.height),
        })),
    { sel: CONTROLS, min },
  );
}

async function visibleText(page: Page): Promise<string> {
  return page.evaluate(() => document.body.innerText.replace(/\s+/g, " "));
}

for (const spec of runnable()) {
  test.describe(`${spec.code} ${spec.name}`, () => {
    test(`controls are at least 48x48, no sideways scroll, copy and status present @conformance @mock`, async ({
      page,
      context,
      baseURL,
    }) => {
      await openScreen(page, context, baseURL!, spec);
      await settle(page);

      expect(await smallControls(page, 48), "controls under 48x48").toEqual([]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
        "horizontal overflow (px)",
      ).toBeLessThanOrEqual(0);

      const text = await visibleText(page);
      expect(
        spec.strings.filter((s) => !text.includes(s)),
        "required copy missing",
      ).toEqual([]);

      const bad = await page.evaluate(() =>
        [...document.querySelectorAll("[data-status]")]
          .filter((e) => !e.querySelector("svg") || !(e.textContent ?? "").trim())
          .map((e) => e.outerHTML.slice(0, 80)),
      );
      expect(bad, "[data-status] needs an icon and a word").toEqual([]);
      await expectPrimaryHeight(page, 56);
    });

    test(`Simple mode: primary actions are at least 72 px high @conformance @mock`, async ({
      page,
      context,
      baseURL,
    }) => {
      await openScreen(page, context, baseURL!, spec, { simple: true });
      await settle(page);
      await expectPrimaryHeight(page, 72);
      expect(await smallControls(page, 48), "controls under 48x48").toEqual([]);
    });
  });
}

async function settle(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState("networkidle");
}

async function expectPrimaryHeight(page: Page, min: number): Promise<void> {
  const short = await page.evaluate(
    (min) =>
      [...document.querySelectorAll<HTMLElement>(".ui-btn--primary, [data-primary]")]
        .filter((e) => e.getBoundingClientRect().width > 1)
        .map((e) => ({ t: (e.textContent ?? "").trim().slice(0, 24), h: Math.round(e.getBoundingClientRect().height) }))
        .filter((b) => b.h < min),
    min,
  );
  expect(short, `primary actions under ${min} px`).toEqual([]);
}

/** Design tokens (T-WEB-06): the CSS custom properties the whole UI reads. */
const LIGHT: Record<string, string> = {
  "--bg": "#fff8ee",
  "--ink": "#2a2118",
  "--muted": "#5a4b3b",
  "--green-700": "#1b5e20",
  "--green-100": "#e6f2e3",
  "--amber": "#f2a33a",
  "--danger": "#b3261e",
  "--border": "#e8dcc8",
  "--card": "#ffffff",
  "--r-card": "22px",
  "--r-pill": "999px",
};
const DARK: Record<string, string> = {
  "--bg": "#151614",
  "--card": "#1f201d",
  "--ink": "#ecebe6",
  "--muted": "#b7b6ae",
  "--green-700": "#4caf50",
  "--green-100": "#1e3a21",
  "--amber": "#f2a33a",
  "--danger": "#f2827a",
  "--border": "#33342f",
};

async function tokens(page: Page, names: string[]): Promise<Record<string, string>> {
  return page.evaluate(
    (names) =>
      Object.fromEntries(
        names.map((n) => {
          const v = getComputedStyle(document.documentElement).getPropertyValue(n).trim().toLowerCase();
          // #abc is #aabbcc
          return [n, /^#[0-9a-f]{3}$/.test(v) ? `#${[...v.slice(1)].map((c) => c + c).join("")}` : v];
        }),
      ),
    names,
  );
}

test("design tokens equal the design values, light and dark @conformance @mock", async ({ page, context, baseURL }) => {
  await page.clock.setFixedTime(FROZEN_NOW);
  await mockSession(context, baseURL!);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/login");
  expect(await tokens(page, Object.keys(LIGHT))).toEqual(LIGHT);

  await page.emulateMedia({ colorScheme: "dark" });
  expect(await tokens(page, Object.keys(DARK))).toEqual(DARK);

  // The explicit switch wins over the system setting.
  await page.emulateMedia({ colorScheme: "light" });
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  expect(await tokens(page, Object.keys(DARK))).toEqual(DARK);
});
