import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeHeartbeat } from "@linglot/core";
import { acquireBotLock, BotLockedError, LOCK_FILE, lockHolder } from "./lock.js";

const T1 = "2026-12-18T03:00:00.000Z";
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dữ liệu thử nghiệm-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("bot lock", () => {
  it("refuses a second bot on the same data folder in this process, and allows one after release", () => {
    const a = acquireBotLock(dir, { startedAt: T1 });
    expect(JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8"))).toEqual({ pid: process.pid, startedAt: T1 });
    expect(() => acquireBotLock(dir, { startedAt: T1 })).toThrow(BotLockedError);
    a.release();
    const b = acquireBotLock(dir, { startedAt: T1 });
    b.release();
    expect(lockHolder(dir)).toBeUndefined();
  });

  it("refuses when another live process holds it and names it in Vietnamese", () => {
    writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: 999_999, startedAt: "hôm qua" }));
    let err: unknown;
    try {
      acquireBotLock(dir, { startedAt: T1, alive: () => true });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(BotLockedError);
    expect((err as BotLockedError).messageVi).toContain("999999");
    expect(lockHolder(dir, { now: new Date(T1), alive: () => true })?.pid).toBe(999_999);
  });

  it("takes over a lock left by a process that no longer exists", () => {
    writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: 999_999, startedAt: "hôm qua" }));
    const lock = acquireBotLock(dir, { startedAt: T1, alive: () => false });
    expect(JSON.parse(readFileSync(lock.file, "utf8"))).toMatchObject({ pid: process.pid, startedAt: T1 });
    lock.release();
  });
});

describe("bot lock and reused PIDs", () => {
  const hb = (pid: number, at: string): void =>
    writeHeartbeat(join(dir, "health.json"), { at, version: "1", pid, phase: "running", channel: { connected: true }, queue: { queued: 0, drafts: 0 }, features: { loaded: [], failed: [] } });

  it("takes over when the PID is alive but its own heartbeat stopped more than 3 minutes ago (PID reused)", () => {
    writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: 999_999, startedAt: "hôm qua" }));
    hb(999_999, "2026-12-18T02:50:00.000Z");
    const lock = acquireBotLock(dir, { startedAt: T1, alive: () => true });
    expect(JSON.parse(readFileSync(lock.file, "utf8"))).toEqual({ pid: process.pid, startedAt: T1 });
    expect(existsSync(`${lock.file}.${process.pid}.tmp`)).toBe(false);
    lock.release();
  });

  it("gives a bot that is still starting 15 minutes before its old heartbeat counts as stale", () => {
    writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: 999_999, startedAt: "lúc nãy" }));
    writeHeartbeat(join(dir, "health.json"), { at: "2026-12-18T02:50:00.000Z", version: "1", pid: 999_999, phase: "starting", channel: { connected: false }, queue: { queued: 0, drafts: 0 }, features: { loaded: [], failed: [] } });
    expect(() => acquireBotLock(dir, { startedAt: T1, alive: () => true })).toThrow(BotLockedError);
    writeHeartbeat(join(dir, "health.json"), { at: "2026-12-18T02:40:00.000Z", version: "1", pid: 999_999, phase: "starting", channel: { connected: false }, queue: { queued: 0, drafts: 0 }, features: { loaded: [], failed: [] } });
    acquireBotLock(dir, { startedAt: T1, alive: () => true }).release();
    expect(() => acquireBotLock(dir, { startedAt: T1, alive: () => false })).not.toThrow();
  });

  it("takes over a lock taken before this computer last started, by a command that never beats (killed migrate, power cut)", () => {
    writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: 999_999, startedAt: "2026-12-18T02:00:00.000Z" }));
    hb(123, "2026-12-17T20:00:00.000Z"); // the old bot's heartbeat: another PID
    const bootedAt = Date.parse("2026-12-18T02:30:00.000Z");
    expect(lockHolder(dir, { now: new Date(T1), alive: () => true, bootedAt })).toBeUndefined();
    const lock = acquireBotLock(dir, { startedAt: T1, alive: () => true, bootedAt });
    expect(JSON.parse(readFileSync(lock.file, "utf8"))).toEqual({ pid: process.pid, startedAt: T1 });
    lock.release();
    // Taken after the boot: still a live holder.
    writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: 999_999, startedAt: "2026-12-18T02:40:00.000Z" }));
    expect(() => acquireBotLock(dir, { startedAt: T1, alive: () => true, bootedAt })).toThrow(BotLockedError);
  });

  it("still refuses when that PID's heartbeat is fresh, or the heartbeat belongs to another PID", () => {
    writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: 999_999, startedAt: "hôm qua" }));
    hb(999_999, "2026-12-18T02:58:30.000Z");
    expect(() => acquireBotLock(dir, { startedAt: T1, alive: () => true })).toThrow(BotLockedError);
    hb(123, "2026-12-18T01:00:00.000Z");
    expect(() => acquireBotLock(dir, { startedAt: T1, alive: () => true })).toThrow(BotLockedError);
  });
});
