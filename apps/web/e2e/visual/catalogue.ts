import type { Page } from "@playwright/test";
import { fid } from "../../mocks/fixtures";
import { demo, draft, problem, stub } from "../helpers/mockApi";
import { installFakeMedia } from "../helpers/fakeMedia";
import { installFakeSpeech } from "../helpers/fakeSpeech";

/**
 * Every W (web) row of the SRS §5.1.3 screen catalogue, with how the screen is reached in mock mode and the copy
 * it must show (taken from the T-WEB task text and `docs/design/strings.json`). `conformance.coverage.test.ts`
 * compares this table to the SRS table, so a new W screen cannot be forgotten.
 */
export interface ScreenSpec {
  /** First column of the SRS table, e.g. "A1" or "Main (1)". */
  code: string;
  /** Snapshot file name, without extension. */
  name: string;
  /** Route to open. `null` while the screen's task is not merged (see `pending`). */
  route: string | null;
  /** Extra preparation after the clock is frozen and before navigation (stubs, fakes). */
  before?: (page: Page) => Promise<void>;
  /** Interaction after navigation to reach the state (e.g. the wrong-code state). */
  after?: (page: Page) => Promise<void>;
  /** Copy that must be visible; the first one is also what the screenshot waits for. */
  strings: string[];
  /** Task that delivers the screen when it is not on the web app yet. Such a row is listed but not run. */
  pending?: string;
  /** Screens that have a dark variant snapshot (Home, B1, B3). */
  dark?: boolean;
  /** Signed-out screens do not need the mock session cookies. */
  guest?: boolean;
}

const chatId = fid("v", 1);
const txnId = demo.transactions[2]!.id;

async function stubWrongOtp(page: Page): Promise<void> {
  await stub(page, "POST", "/api/auth/otp/request", { body: { sent: true } });
  await stub(page, "POST", "/api/auth/otp/verify", problem(401, "otp_invalid", { attemptsLeft: 4 }));
}

async function typeWrongCode(page: Page): Promise<void> {
  await page.locator("input[type=tel]").fill("01712345678");
  await page.getByRole("button", { name: "কোড পাঠান" }).click();
  const boxes = page.getByRole("textbox", { name: /^কোডের/ });
  for (let i = 0; i < 6; i++) await boxes.nth(i).fill("0");
}

export const SCREENS: ScreenSpec[] = [
  { code: "Main (1)", name: "main", route: "/", strings: ["বলে খরচ লিখুন", "বাজারের বাজেট ৮০% শেষ"], dark: true },
  { code: "2", name: "buzz", route: "/buzz", strings: ["কম্পন পাঠান", "বাজেট শেষ"] },
  { code: "3 / Chat", name: "chat-thread", route: `/chat/${chatId}`, strings: ["সবাই"] },
  { code: "4", name: "voice-note", route: "/voice-note", strings: ["ভয়েস পাঠান"] },
  {
    code: "5",
    name: "video-call",
    route: `/call/new?to=${demo.members[1]!.userId}`,
    before: (page) => installFakeMedia(page),
    // Mock mode has no call signalling, so the screen settles in its "could not start" state (design Video call, error card).
    strings: ["কল চালু করা যায়নি", "ফিরে যান"],
  },
  { code: "A1", name: "login", route: "/login", guest: true, strings: ["আপনার মোবাইল নম্বর দিন", "আমার পরিবার"] },
  {
    code: "A2",
    name: "consent",
    route: "/consent",
    before: (page) => stub(page, "GET", "/v1/me", { body: { user: demo.me, families: [] } }),
    strings: ["আমি রাজি আছি", "আপনার পরিবার তৈরি করুন"],
  },
  {
    code: "A3",
    name: "voice-entry",
    route: "/add/voice",
    before: async (page) => {
      await installFakeSpeech(page, ["বাজারে আটশো পঞ্চাশ টাকা দিলাম"]);
      await stub(page, "POST", "/v1/families/*/ai/parse", { body: { drafts: [draft()], usedAi: false } });
    },
    after: (page) => page.getByRole("button", { name: "চাপ দিয়ে বলুন" }).click(),
    strings: ["বাজার"],
  },
  {
    code: "A4",
    name: "category-picker",
    route: "/add/voice",
    before: async (page) => {
      await installFakeSpeech(page, ["পাঁচশো টাকা দিলাম"]);
      await stub(page, "POST", "/v1/families/*/ai/parse", {
        body: { drafts: [draft({ amountPaisa: 50_000, categoryKey: null, accountType: null })], usedAi: false },
      });
    },
    after: (page) => page.getByRole("button", { name: "চাপ দিয়ে বলুন" }).click(),
    strings: ["খাত বাছুন", "কিসের জন্য?"],
  },
  { code: "A5", name: "sms", route: "/add/sms", strings: ["এসএমএস থেকে লিখুন", "পেস্ট করুন"] },
  { code: "A6", name: "join", route: "/join/abc", guest: true, strings: ["আব্বু আপনাকে ডেকেছেন", "যোগ দিন"] },
  {
    code: "A7",
    name: "wrong-otp",
    route: "/login",
    guest: true,
    before: stubWrongOtp,
    after: typeWrongCode,
    strings: ["কোডটি মেলেনি"],
  },
  { code: "B1", name: "list", route: "/list", strings: ["তালিকা"], dark: true },
  { code: "B2", name: "summary", route: "/summary", strings: ["এ মাস কেমন গেল?", "শুনুন"] },
  {
    code: "B3",
    name: "budget",
    route: "/budget",
    // One row over its limit so all three statuses (ok, warning, exceeded) show their icon + word.
    before: (page) =>
      stub(page, "GET", "/v1/families/*/budgets", {
        body: {
          budgets: demo.budgets.map((b, i) =>
            i === 1 ? { ...b, spentPaisa: b.limitPaisa + 50_000, level: "exceeded" } : b,
          ),
        },
      }),
    strings: ["মাসের বাজেট", "বাজেট শেষ", "+ বাজেট দিন"],
    dark: true,
  },
  { code: "B4", name: "family", route: "/family", strings: ["রহিম পরিবার", "মালিক বদলান"] },
  { code: "B5", name: "ask", route: "/ask", strings: ["আমার পরিবারকে জিজ্ঞেস করুন", "চেপে ধরে বলুন"] },
  { code: "B6", name: "settings", route: "/settings", strings: ["সেটিং", "সহজ মোড"] },
  { code: "D1", name: "welcome", route: "/welcome", guest: true, strings: ["স্বাগতম", "এগিয়ে চলুন"] },
  { code: "D4", name: "add", route: "/add", strings: ["নতুন খরচ", "কত টাকা?"] },
  { code: "D5", name: "txn-detail", route: `/txn/${txnId}`, strings: ["খরচের বিস্তারিত", "মুছুন"] },
  {
    code: "D6",
    name: "receipt",
    route: null,
    pending: "T-WEB-18",
    strings: [],
  },
  {
    code: "D7",
    name: "rule-learn",
    route: null,
    pending: "T-WEB-17 (RuleLearnPrompt exists but no screen mounts it yet)",
    strings: [],
  },
  {
    code: "D8",
    name: "voice-fallback",
    route: "/add/voice",
    before: async (page) => {
      await page.addInitScript(() => {
        const w = window as unknown as Record<string, unknown>;
        delete w.SpeechRecognition;
        delete w.webkitSpeechRecognition;
      });
    },
    strings: ["বলে খরচ লিখুন"],
  },
  { code: "E1", name: "accounts", route: "/accounts", strings: ["টাকা কোথায় কোথায় আছে", "অ্যাকাউন্ট যোগ করুন"] },
  { code: "E2", name: "categories", route: "/categories", strings: ["খাত", "নতুন খাত"] },
  { code: "E3", name: "recurring", route: null, pending: "T-WEB-25", strings: [] },
  { code: "E4", name: "festival-budget", route: null, pending: "T-WEB-25", strings: [] },
  { code: "E5", name: "reports", route: null, pending: "T-WEB-26", strings: [] },
  { code: "E6", name: "remittance", route: null, pending: "T-WEB-26", strings: [] },
  { code: "E7", name: "plans", route: null, pending: "T-WEB-27", strings: [] },
  { code: "F1", name: "chat-list", route: "/chat", strings: ["কথা", "সবাই"] },
  { code: "F2", name: "switch-family", route: "/switch-family", strings: ["কোন পরিবার?", "নতুন পরিবার"] },
  { code: "F3", name: "notifications", route: "/notifications", strings: ["খবর", "সব শুনুন"] },
  { code: "F5", name: "bazaar", route: null, pending: "T-WEB-29", strings: [] },
  {
    code: "F6",
    name: "session-expired",
    route: "/session-expired",
    guest: true,
    strings: ["আবার ঢুকুন", "নম্বর দিয়ে ঢুকুন"],
  },
  { code: "F7", name: "delete-my-data", route: null, pending: "T-WEB-30", strings: [] },
  { code: "F8", name: "profile", route: "/profile", strings: ["আমার প্রোফাইল", "মোবাইল নম্বর"] },
];

export function runnable(): ScreenSpec[] {
  return SCREENS.filter((s) => s.route !== null);
}
