import { expect, type BrowserContext, type Page } from "@playwright/test";
import { mockSession } from "../fixtures/auth";
import type { ScreenSpec } from "./catalogue";

/** The moment the design's demo data is set at (Wednesday evening, Dhaka). */
export const FROZEN_NOW = "2026-11-11T17:10:00+06:00";

export interface OpenOptions {
  dark?: boolean;
  simple?: boolean;
}

/** Opens a catalogue screen in mock mode with the clock frozen; resolves when its first string is visible. */
export async function openScreen(
  page: Page,
  context: BrowserContext,
  baseURL: string,
  spec: ScreenSpec,
  opts: OpenOptions = {},
): Promise<void> {
  if (spec.route === null) throw new Error(`${spec.code} has no route yet`);
  await page.clock.setFixedTime(FROZEN_NOW);
  await mockSession(context, baseURL);
  if (opts.simple) await context.addCookies([{ name: "ap_simple", value: "1", url: baseURL }]);
  await page.emulateMedia({ colorScheme: opts.dark ? "dark" : "light", reducedMotion: "reduce" });
  // Link prefetches (`?_rsc=`) to screens that are not merged yet never finish and would keep the page from going idle.
  await page.route(
    (url) => url.searchParams.has("_rsc"),
    (route) => route.abort(),
  );
  await spec.before?.(page);
  await page.goto(spec.route);
  await spec.after?.(page);
  // Simple mode swaps some screens for pictures-only variants, so only the plain run waits for the copy.
  if (!opts.simple && spec.strings[0]) await expect(page.getByText(spec.strings[0]).first()).toBeVisible();
}
