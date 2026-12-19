import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { modules } from "../../registry.js";
import * as R from "./retention.js";
import {
  listProcessing,
  processorCatalogue,
  renderRecordOfProcessing,
  RETENTION_TEXT,
  type ProcessingDeclaration,
} from "./processing-registry.js";

const modulesDir = join(import.meta.dirname, "../..");

describe("record of processing", () => {
  it("every module registered", () => {
    const folders = readdirSync(modulesDir).filter((n) => statSync(join(modulesDir, n)).isDirectory());
    const registered = listProcessing().map((d) => d.module);
    for (const f of folders) expect(registered, `module ${f} must call registerProcessing`).toContain(f);
    for (const m of modules) expect(registered).toContain(m.name);
    expect(registered).not.toContain("platform");
  });

  it("retention values equal retention constants", () => {
    expect(RETENTION_TEXT.softDeletedTransactions).toBe(`${R.SOFT_DELETED_TRANSACTION_DAYS} days`);
    expect(RETENTION_TEXT.media).toBe(`${R.MEDIA_DAYS} days`);
    expect(RETENTION_TEXT.callLog).toBe(`${R.CALL_LOG_DAYS} days`);
    expect(RETENTION_TEXT.inbox).toBe(`${R.INBOX_DAYS} days`);
    expect(RETENTION_TEXT.invite).toBe(`${R.INVITE_DAYS} days`);
    expect(RETENTION_TEXT.otp).toBe(`${R.OTP_HOURS} hours`);
    expect(RETENTION_TEXT.exportFile).toBe(`${R.EXPORT_FILE_DAYS} days`);
    expect(RETENTION_TEXT.aiLog).toBe(`${R.AI_LOG_DAYS} days`);
    const by = Object.fromEntries(listProcessing().map((d) => [d.module, d.retention]));
    expect(by.ledger).toContain(RETENTION_TEXT.softDeletedTransactions);
    expect(by.comms).toContain(RETENTION_TEXT.callLog);
    expect(by.notifications).toContain(RETENTION_TEXT.inbox);
    expect(by.ai).toContain(RETENTION_TEXT.aiLog);
    expect(by.identity).toContain(RETENTION_TEXT.otp);
  });

  it("AI cross-border flagged", () => {
    const ai = listProcessing().find((d) => d.module === "ai") as ProcessingDeclaration;
    expect(ai.processors).toContain("anthropic");
    expect(ai.crossBorder).toBe(true);
    expect(processorCatalogue({}).anthropic.crossBorder).toBe(true);
    const md = renderRecordOfProcessing(listProcessing(), processorCatalogue({}));
    expect(md).toMatch(/\| ai \|.*Anthropic.*\| Yes \|/);
  });

  it("uses HOSTING_REGION and the committed document is current", () => {
    expect(processorCatalogue({ HOSTING_REGION: "Dhaka" }).hosting.region).toBe("Dhaka");
    const file = join(import.meta.dirname, "../../../../../../docs/privacy/record-of-processing.md");
    if (!existsSync(file)) return;
    expect(readFileSync(file, "utf8")).toBe(renderRecordOfProcessing(listProcessing(), processorCatalogue({})));
  });
});
