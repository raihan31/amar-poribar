import { createHash } from "node:crypto";
import type { ExportFile, ExportHook, ExportSection, PrivacyHooks } from "../../../platform/privacy-hooks.js";

export type {
  EraseContext,
  EraseHook,
  EraseReport,
  ExportFile,
  ExportHook,
  ExportSection,
  PrivacyHooks,
} from "../../../platform/privacy-hooks.js";

/** FR-PRIV-03: one slow module must not hold the whole export. */
export const EXPORT_HOOK_TIMEOUT_MS = 60_000;

/** Files the export job writes itself; hooks may not use these paths. */
export const RESERVED_PATHS = ["README.txt", "manifest.json"] as const;

export type SectionResult =
  | { module: string; status: "ok"; section: ExportSection }
  | { module: string; status: "failed"; reason: "timeout" | "error" | "invalid" };

const PATH_RE = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*(\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/;

function validPath(p: string): boolean {
  return PATH_RE.test(p) && !p.split("/").includes("..");
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new HookTimeout()), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

class HookTimeout extends Error {}

/**
 * Calls every registered export hook for `userId`, each with its own timeout. A throwing,
 * slow or malformed hook becomes a `failed` result; the others are unaffected. Paths must be unique across
 * sections and must not escape the archive.
 */
export async function collectSections(
  hooks: PrivacyHooks,
  userId: string,
  opts: { timeoutMs?: number } = {},
): Promise<SectionResult[]> {
  const timeoutMs = opts.timeoutMs ?? EXPORT_HOOK_TIMEOUT_MS;
  const results = await Promise.all(hooks.exportHooks().map((h) => runOne(h.module, h.fn, userId, timeoutMs)));
  const used = new Set<string>(RESERVED_PATHS);
  return results.map((r) => {
    if (r.status !== "ok") return r;
    const paths = r.section.files.map((f) => f.path);
    if (paths.some((p) => !validPath(p) || used.has(p)) || new Set(paths).size !== paths.length) {
      return { module: r.module, status: "failed", reason: "invalid" };
    }
    for (const p of paths) used.add(p);
    return r;
  });
}

async function runOne(module: string, fn: ExportHook, userId: string, timeoutMs: number): Promise<SectionResult> {
  try {
    const section = await withTimeout(
      Promise.resolve().then(() => fn(userId)),
      timeoutMs,
    );
    if (!section || !Array.isArray(section.files)) return { module, status: "failed", reason: "invalid" };
    return { module, status: "ok", section };
  } catch (e) {
    return { module, status: "failed", reason: e instanceof HookTimeout ? "timeout" : "error" };
  }
}

export const README_TEXT = `আমার পরিবার — আপনার তথ্যের কপি
================================

এই ZIP ফাইলে আপনার অ্যাকাউন্টের তথ্য আছে: প্রোফাইল, আপনার নিজের লেনদেন, আপনার পাঠানো বার্তা, সম্মতির রেকর্ড
এবং অন্যান্য অংশ। প্রতিটি অংশ আলাদা ফোল্ডারে JSON বা CSV ফাইল হিসেবে রাখা আছে। অন্য সদস্যদের তথ্য এখানে নেই।
manifest.json-এ প্রতিটি ফাইলের তালিকা, তৈরির সময় এবং sha256 হ্যাশ আছে। কোনো অংশ তৈরি করা না গেলে manifest.json-এ
সেটি "failed" হিসেবে দেখানো হয়। ডাউনলোড লিংক ৭ দিন পর্যন্ত কাজ করে।

Amar Poribar — a copy of your data
==================================

This ZIP holds the data of your account: profile, your own transactions, messages you sent, consent records and
other parts. Each part is a folder of JSON or CSV files. It contains nothing that belongs to other members.
manifest.json lists every file with its sha256 hash and the time the archive was generated. A part that could not
be produced is marked "failed" in manifest.json. The download link works for 7 days.
`;

export interface ManifestFile {
  path: string;
  bytes: number;
  sha256: string;
}

export interface Manifest {
  requestId: string;
  generatedAt: string;
  sections: {
    module: string;
    name: string | null;
    status: "ok" | "failed";
    reason?: string;
    fileCount: number;
    files: string[];
  }[];
  files: ManifestFile[];
}

export interface ArchiveContent {
  entries: { path: string; data: Buffer }[];
  manifest: Manifest;
  failedModules: string[];
}

const toBuffer = (f: ExportFile) => (typeof f.body === "string" ? Buffer.from(f.body, "utf8") : f.body);
const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** Lays out README.txt, every section's files and manifest.json (sha256 of every other file). */
export function layoutArchive(requestId: string, generatedAt: Date, results: readonly SectionResult[]): ArchiveContent {
  const entries: { path: string; data: Buffer }[] = [{ path: "README.txt", data: Buffer.from(README_TEXT, "utf8") }];
  const sections: Manifest["sections"] = [];
  for (const r of results) {
    if (r.status === "ok") {
      for (const f of r.section.files) entries.push({ path: f.path, data: toBuffer(f) });
      const files = r.section.files.map((f) => f.path);
      sections.push({ module: r.module, name: r.section.name, status: "ok", fileCount: files.length, files });
    } else {
      sections.push({ module: r.module, name: null, status: "failed", reason: r.reason, fileCount: 0, files: [] });
    }
  }
  const manifest: Manifest = {
    requestId,
    generatedAt: generatedAt.toISOString(),
    sections,
    files: entries.map((e) => ({ path: e.path, bytes: e.data.length, sha256: sha256(e.data) })),
  };
  entries.push({ path: "manifest.json", data: Buffer.from(JSON.stringify(manifest, null, 2), "utf8") });
  return { entries, manifest, failedModules: results.filter((r) => r.status === "failed").map((r) => r.module) };
}
