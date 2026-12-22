import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const BREACH_HEADINGS = [
  "Detect",
  "Contain",
  "Assess",
  "Notify regulator (72 hours)",
  "Notify users",
  "Recover",
  "Review",
] as const;

const PNPM_BUILTINS = new Set(["install", "i", "exec", "dlx", "run", "add", "remove", "update"]);

export function checkHeadings(markdown: string, expected: readonly string[]): string[] {
  const found = markdown
    .split("\n")
    .filter((l) => /^## (?!#)/.test(l))
    .map((l) => l.slice(3).trim());
  const problems: string[] = [];
  for (const h of expected) {
    if (!found.includes(h)) problems.push(`missing heading "## ${h}"`);
  }
  if (problems.length === 0) {
    const order = found.filter((h) => expected.includes(h));
    if (order.join("|") !== expected.join("|")) {
      problems.push(`headings out of order: expected ${expected.join(", ")}`);
    }
  }
  return problems;
}

export function envVarRefs(markdown: string): string[] {
  const refs = new Set<string>();
  for (const m of markdown.matchAll(/`([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)`/g)) refs.add(m[1]!);
  return [...refs];
}

export function envVarsDefined(envExample: string): Set<string> {
  const out = new Set<string>();
  for (const line of envExample.split("\n")) {
    const m = /^\s*#?\s*([A-Z][A-Z0-9_]*)=/.exec(line);
    if (m) out.add(m[1]!);
  }
  return out;
}

export function pnpmScriptRefs(markdown: string): string[] {
  const refs = new Set<string>();
  for (const m of markdown.matchAll(/`pnpm\s+([^`\s]+)[^`]*`/g)) {
    const name = m[1]!;
    if (name.startsWith("-") || PNPM_BUILTINS.has(name)) continue;
    refs.add(name);
  }
  return [...refs];
}

export interface RunbookInputs {
  markdown: string;
  envExample: string;
  scripts: Set<string>;
  headings?: readonly string[];
}

export function checkRunbook(i: RunbookInputs): string[] {
  const problems = checkHeadings(i.markdown, i.headings ?? BREACH_HEADINGS);
  const defined = envVarsDefined(i.envExample);
  for (const v of envVarRefs(i.markdown)) {
    if (!defined.has(v)) problems.push(`env var ${v} is not in .env.example`);
  }
  for (const s of pnpmScriptRefs(i.markdown)) {
    if (!i.scripts.has(s)) problems.push(`command "pnpm ${s}" is not a script in any package.json`);
  }
  return problems;
}

export function collectScripts(root: string): Set<string> {
  const files = [join(root, "package.json")];
  for (const dir of ["apps", "packages", "tools"]) {
    const base = join(root, dir);
    if (!existsSync(base)) continue;
    for (const e of readdirSync(base, { withFileTypes: true })) {
      const p = join(base, e.name, "package.json");
      if (e.isDirectory() && existsSync(p)) files.push(p);
    }
  }
  const out = new Set<string>();
  for (const f of files) {
    const pkg = JSON.parse(readFileSync(f, "utf8")) as { scripts?: Record<string, string> };
    for (const k of Object.keys(pkg.scripts ?? {})) out.add(k);
  }
  return out;
}

export function main(root: string): number {
  const problems = checkRunbook({
    markdown: readFileSync(join(root, "docs/runbooks/breach.md"), "utf8"),
    envExample: readFileSync(join(root, ".env.example"), "utf8"),
    scripts: collectScripts(root),
  });
  if (problems.length > 0) {
    for (const p of problems) console.error(`docs/runbooks/breach.md: ${p}`);
    return 1;
  }
  console.log("check:runbooks ok");
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(resolve(fileURLToPath(import.meta.url), "../..")));
}
