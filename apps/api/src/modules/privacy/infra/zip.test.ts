import { describe, expect, it } from "vitest";
import { buildZip, readZip } from "./zip.js";

describe("zip", () => {
  it("round-trips entries with utf-8 content", () => {
    const entries = [
      { path: "README.txt", data: Buffer.from("আমার পরিবার export\n") },
      { path: "ledger/transactions.csv", data: Buffer.from("a,b\n1,2\n".repeat(100)) },
      { path: "empty.json", data: Buffer.alloc(0) },
    ];
    const zip = buildZip(entries);
    expect(zip.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    const read = readZip(zip);
    expect([...read.keys()]).toEqual(entries.map((e) => e.path));
    for (const e of entries) expect(read.get(e.path)).toEqual(e.data);
  });

  it("detects corruption", () => {
    const zip = buildZip([{ path: "a.txt", data: Buffer.from("hello hello hello") }]);
    zip.writeUInt32LE(0, zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 16);
    expect(() => readZip(zip)).toThrow(/crc/);
  });
});
