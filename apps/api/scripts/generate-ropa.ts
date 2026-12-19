import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { listProcessing, processorCatalogue, renderRecordOfProcessing } from "../src/platform/processing-registry.js";
import "../src/modules/registry.js"; // loading the registry runs every module's registerProcessing

const out = join(import.meta.dirname, "../../../docs/privacy/record-of-processing.md");
const md = renderRecordOfProcessing(
  listProcessing(),
  processorCatalogue({ HOSTING_REGION: process.env.HOSTING_REGION }),
);
if (process.argv.includes("--check")) {
  if (!existsSync(out) || readFileSync(out, "utf8") !== md) {
    console.error("docs/privacy/record-of-processing.md is stale; run pnpm privacy:ropa");
    process.exit(1);
  }
} else {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, md);
  console.warn(`wrote ${out}`);
}
