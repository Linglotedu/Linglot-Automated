import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLauncherLink, FakeLauncherLink, type IpcProcess } from "./launcher-link.js";
import { acquireBotLock, BotLockedError, LOCK_FILE, lockHolder } from "./lock.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dữ liệu thử nghiệm-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("bot lock", () => {
  it("refuses a second bot on the same data folder in this process, and allows one after release", () => {
    const a = acquireBotLock(dir, { startedAt: "t1" });
    expect(JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8"))).toEqual({ pid: process.pid, startedAt: "t1" });
    expect(() => acquireBotLock(dir, { startedAt: "t2" })).toThrow(BotLockedError);
    a.release();
    const b = acquireBotLock(dir, { startedAt: "t3" });
    b.release();
    expect(lockHolder(dir)).toBeUndefined();
  });

  it("refuses when another live process holds it and names it in Vietnamese", () => {
    writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: 999_999, startedAt: "hôm qua" }));
    let err: unknown;
    try {
      acquireBotLock(dir, { startedAt: "t", alive: () => true });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(BotLockedError);
    expect((err as BotLockedError).messageVi).toContain("999999");
    expect(lockHolder(dir, () => true)?.pid).toBe(999_999);
  });

  it("takes over a lock left by a process that no longer exists", () => {
    writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: 999_999, startedAt: "hôm qua" }));
    const lock = acquireBotLock(dir, { startedAt: "bây giờ", alive: () => false });
    expect(JSON.parse(readFileSync(lock.file, "utf8"))).toMatchObject({ pid: process.pid, startedAt: "bây giờ" });
    lock.release();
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
