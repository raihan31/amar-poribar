import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BREACH_HEADINGS, checkRunbook, collectScripts } from "./check-runbooks.ts";

const root = new URL("..", import.meta.url).pathname;
const good = readFileSync(new URL("../docs/runbooks/breach.md", import.meta.url), "utf8");
const envExample = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
const scripts = collectScripts(root);

test("the real runbook passes", () => {
  assert.deepEqual(checkRunbook({ markdown: good, envExample, scripts }), []);
});

test("fails when a heading is missing", () => {
  const md = good.replace("## Assess", "## Something else");
  const problems = checkRunbook({ markdown: md, envExample, scripts });
  assert.ok(problems.some((p) => p.includes('missing heading "## Assess"')));
});

test("fails when headings are out of order", () => {
  const md = BREACH_HEADINGS.slice()
    .reverse()
    .map((h) => `## ${h}\n`)
    .join("\n");
  assert.ok(checkRunbook({ markdown: md, envExample, scripts }).some((p) => p.includes("order")));
});

test("fails when env var unknown", () => {
  const md = good + "\nRotate `NOT_A_REAL_SECRET` too.\n";
  const problems = checkRunbook({ markdown: md, envExample, scripts });
  assert.ok(problems.some((p) => p.includes("NOT_A_REAL_SECRET")));
});

test("fails when command unknown", () => {
  const md = good + "\nRun `pnpm no-such-script`.\n";
  assert.ok(checkRunbook({ markdown: md, envExample, scripts }).some((p) => p.includes("no-such-script")));
});
