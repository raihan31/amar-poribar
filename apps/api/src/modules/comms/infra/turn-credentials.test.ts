import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { generateIceServers } from "./turn-credentials.js";

const NOW = new Date("2026-01-15T06:00:00.000Z");
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const cfg = {
  urls: [
    "stun:turn.example.com:3478",
    "turn:turn.example.com:3478?transport=udp",
    "turns:turn.example.com:5349?transport=tcp",
  ],
  secret: "s3cret",
  ttlSeconds: 3600,
};

describe("generateIceServers", () => {
  it("username format", () => {
    const turn = generateIceServers(cfg, USER, NOW).iceServers[1]!;
    expect(turn.username).toMatch(/^\d+:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa$/);
    expect(turn.urls).toEqual([cfg.urls[1], cfg.urls[2]]);
  });

  it("credential equals HMAC-SHA1 vector", () => {
    const turn = generateIceServers(cfg, USER, NOW).iceServers[1]!;
    expect(turn.credential).toBe(createHmac("sha1", "s3cret").update(turn.username!).digest("base64"));
    // Fixed vector (openssl dgst -sha1 -hmac key) for username "3600:x".
    const v = generateIceServers({ ...cfg, secret: "key" }, "x", new Date(0)).iceServers[1]!;
    expect(v.username).toBe("3600:x");
    expect(v.credential).toBe("tUwzZLGt9lS5Har9MhBZpj8hrW8=");
  });

  it("expiry in future by ttl", () => {
    const res = generateIceServers(cfg, USER, NOW);
    const expiry = Number(res.iceServers[1]!.username!.split(":")[0]);
    expect(expiry).toBe(NOW.getTime() / 1000 + 3600);
    expect(res.ttlSeconds).toBe(3600);
  });

  it("no turn urls leaves stun only", () => {
    const res = generateIceServers({ ...cfg, urls: ["stun:turn.example.com:3478"] }, USER, NOW);
    expect(res.iceServers).toEqual([{ urls: ["stun:turn.example.com:3478"] }]);
    expect(generateIceServers({ ...cfg, secret: undefined }, USER, NOW).iceServers).toHaveLength(1);
  });
});
