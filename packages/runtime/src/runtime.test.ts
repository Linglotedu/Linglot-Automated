import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLauncherLink, FakeLauncherLink, type IpcProcess } from "./launcher-link.js";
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

describe("launcher link", () => {
  const fakeProc = () => {
    const sent: unknown[] = [];
    let handler: ((m: unknown) => void) | undefined;
    const proc: IpcProcess = {
      send: (m) => (sent.push(m), true),
      connected: true,
      on: (_e, fn) => (handler = fn),
      off: () => (handler = undefined),
    };
    return { proc, sent, deliver: (m: unknown) => handler?.(m) };
  };

  it("sends requests and receives update status over IPC", () => {
    const { proc, sent, deliver } = fakeProc();
    const link = createLauncherLink(proc);
    const seen: string[] = [];
    link.onStatus((s) => void seen.push(s.state));
    expect(link.connected).toBe(true);
    expect([link.requestUpdate(), link.requestRollback(), link.requestStatus()]).toEqual([true, true, true]);
    expect(sent).toEqual([{ type: "update-request" }, { type: "rollback-request" }, { type: "status-request" }]);
    deliver({ type: "something-else" });
    deliver({ type: "update-status", status: { state: "downloading", messageVi: "Đang tải bản mới", at: "t" } });
    expect(seen).toEqual(["downloading"]);
    expect(link.lastStatus()?.messageVi).toBe("Đang tải bản mới");
    link.close();
    deliver({ type: "update-status", status: { state: "done", messageVi: "x", at: "t" } });
    expect(seen).toEqual(["downloading"]);
  });

  it("tells the bot to stop when the launcher sends stop", () => {
    const { proc, deliver } = fakeProc();
    const link = createLauncherLink(proc);
    let stops = 0;
    link.onStop(() => void stops++);
    deliver({ type: "stop" });
    deliver({ type: "update-status", status: { state: "idle", messageVi: "x", at: "t" } });
    expect(stops).toBe(1);
    const fake = new FakeLauncherLink();
    fake.onStop(() => void stops++);
    fake.emitStop();
    expect(stops).toBe(2);
  });

  it("reports job errors, answers the launcher's overrides request and passes on an alerts nudge", () => {
    const { proc, sent, deliver } = fakeProc();
    const link = createLauncherLink(proc);
    expect(link.reportJobError("hw:daily", new Date("2026-12-18T01:00:00Z"))).toBe(true);
    deliver({ type: "overrides-request" });
    link.setOverridesProvider(() => [{ scope: "hw", path: "postAt", classId: "", default: "20:00" }]);
    deliver({ type: "overrides-request" });
    let nudges = 0;
    link.onAlertsPending(() => void nudges++);
    deliver({ type: "alerts-pending" });
    expect(nudges).toBe(1);
    expect(sent).toEqual([
      { type: "job-error", job: "hw:daily", at: "2026-12-18T01:00:00.000Z" },
      { type: "overrides", items: [] },
      { type: "overrides", items: [{ scope: "hw", path: "postAt", classId: "", default: "20:00" }] },
    ]);
    const fake = new FakeLauncherLink();
    fake.reportJobError("x:y", new Date("2026-12-18T01:00:00Z"));
    fake.onAlertsPending(() => void nudges++);
    fake.emitAlertsPending();
    expect(nudges).toBe(2);
    expect(fake.sent).toEqual([{ type: "job-error", job: "x:y", at: "2026-12-18T01:00:00.000Z" }]);
  });

  it("does nothing when the bot was not started by the launcher", () => {
    const link = createLauncherLink({ on: () => undefined, off: () => undefined });
    expect(link.connected).toBe(false);
    expect(link.requestUpdate()).toBe(false);
  });

  it("has a fake that records requests and lets a test push a status", () => {
    const fake = new FakeLauncherLink();
    fake.requestRollback();
    let got = "";
    fake.onStatus((s) => (got = s.state));
    fake.emitStatus({ state: "rolled_back", messageVi: "Đã quay lại bản trước", at: "t" });
    expect(fake.sent).toEqual([{ type: "rollback-request" }]);
    expect(got).toBe("rolled_back");
    expect(new FakeLauncherLink(false).requestUpdate()).toBe(false);
  });
});
