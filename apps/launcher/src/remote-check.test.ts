import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { healthyForPing, PING_INTERVAL_MS, RemoteCheck } from "./remote-check.js";
import type { Timers } from "./supervisor.js";

const NOW = Date.parse("2026-12-18T03:00:00.000Z");
const iso = (msAgo: number): string => new Date(NOW - msAgo).toISOString();
const MIN = 60_000;

describe("healthyForPing (the one rule)", () => {
  const running = { at: iso(10_000), phase: "running", channel: { connected: true } };
  it("is healthy when running, fresh and connected", () => {
    expect(healthyForPing(running, NOW)).toBe(true);
  });
  it("is not healthy for a stale heartbeat, another phase, a send hold, or a missing file", () => {
    expect(healthyForPing({ ...running, at: iso(4 * MIN) }, NOW)).toBe(false);
    expect(healthyForPing({ ...running, phase: "failed" }, NOW)).toBe(false);
    expect(healthyForPing({ ...running, phase: "needs-qr" }, NOW)).toBe(false);
    expect(healthyForPing({ ...running, sendHold: { vi: "x", en: "x" } }, NOW)).toBe(false);
    expect(healthyForPing(undefined, NOW)).toBe(false);
  });
  it("tolerates Zalo down for less than 20 minutes, not longer", () => {
    expect(healthyForPing({ ...running, channel: { connected: false, since: iso(19 * MIN) } }, NOW)).toBe(true);
    expect(healthyForPing({ ...running, channel: { connected: false, since: iso(21 * MIN) } }, NOW)).toBe(false);
  });
});

/** Timers run by hand: `fire()` runs the pending one. */
function manualTimers(): Timers & { fire(check?: RemoteCheck): Promise<void>; pendingMs: () => number | undefined; advance(ms: number): void } {
  let now = NOW;
  let pending: { fn: () => void; ms: number } | undefined;
  return {
    now: () => now,
    setTimeout: (fn, ms) => (pending = { fn, ms }),
    clearTimeout: () => (pending = undefined),
    pendingMs: () => pending?.ms,
    advance: (ms) => void (now += ms),
    fire: async (check) => {
      const p = pending;
      pending = undefined;
      if (!p) return;
      now += p.ms;
      p.fn();
      await check?.current;
    },
  };
}

let server: Server;
let hits: string[];
let status: number;
let base: string;
beforeEach(async () => {
  hits = [];
  status = 200;
  server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    res.statusCode = status;
    res.end("OK");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterEach(() => new Promise<void>((r) => server.close(() => r())));

describe("RemoteCheck", () => {
  it("GETs the secret URL every 5 minutes while healthy, stops while not, and never logs the URL", async () => {
    const t = manualTimers();
    const logs: string[] = [];
    let healthy = true;
    const check = new RemoteCheck({
      getUrl: () => Promise.resolve(`${base}/0f3a2b1c-uuid`), log: (l) => logs.push(l), timers: t,
      health: () => (healthy ? { at: new Date(t.now()).toISOString(), phase: "running", channel: { connected: true } } : { phase: "failed" }),
    });
    check.start();
    expect(t.pendingMs()).toBe(PING_INTERVAL_MS);
    await t.fire(check);
    await t.fire(check);
    expect(hits).toEqual(["GET /0f3a2b1c-uuid", "GET /0f3a2b1c-uuid"]);
    healthy = false;
    await t.fire(check);
    expect(hits).toHaveLength(2);
    check.stop();
    expect(logs.join("\n")).not.toContain("uuid");
  });

  it("a failed ping is only logged, with a growing wait, and never with the URL", async () => {
    const t = manualTimers();
    const logs: string[] = [];
    status = 500;
    const check = new RemoteCheck({
      getUrl: () => Promise.resolve(`${base}/secret-uuid`), log: (l) => logs.push(l), timers: t,
      health: () => ({ at: new Date(t.now()).toISOString(), phase: "running", channel: { connected: true } }),
    });
    check.start();
    await t.fire(check);
    expect(t.pendingMs()).toBe(10 * 60_000);
    await t.fire(check);
    expect(t.pendingMs()).toBe(20 * 60_000);
    await t.fire(check);
    expect(t.pendingMs()).toBe(30 * 60_000);
    status = 200;
    await t.fire(check);
    expect(t.pendingMs()).toBe(PING_INTERVAL_MS);
    expect(logs).toContain("remote check: ping answered HTTP 500");
    expect(logs.join("\n")).not.toContain("secret");
    check.stop();
  });

  it("sends nothing when no URL is set", async () => {
    const t = manualTimers();
    const check = new RemoteCheck({ getUrl: () => Promise.resolve(undefined), log: () => {}, timers: t, health: () => ({ at: new Date(t.now()).toISOString(), phase: "running", channel: { connected: true } }) });
    check.start();
    await t.fire(check);
    expect(hits).toEqual([]);
    expect(t.pendingMs()).toBe(PING_INTERVAL_MS);
    check.stop();
  });
});
