import { describe, expect, it } from "vitest";
import { confirmTransactionId, NAMESPACE_RECURRING, uuidv5 } from "./confirm-id.js";

describe("confirm id", () => {
  it("uuidv5 matches the RFC vector", () => {
    expect(uuidv5("python.org", "6ba7b810-9dad-11d1-80b4-00c04fd430c8")).toBe("886313e1-3b8a-5372-9b90-0c9aee199e5d");
  });
  it("is stable per template and month and differs across months", () => {
    const t = "11111111-1111-4111-8111-111111111111";
    expect(confirmTransactionId(t, "2026-03")).toBe(uuidv5(`recurring:${t}:2026-03`, NAMESPACE_RECURRING));
    expect(confirmTransactionId(t, "2026-03")).not.toBe(confirmTransactionId(t, "2026-04"));
  });
});
