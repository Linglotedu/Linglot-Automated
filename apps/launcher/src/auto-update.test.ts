import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AutoUpdater, nextVnTime, type AutoUpdatePort } from "./auto-update.js";
import type { UpdateStatus } from "./ipc.js";
import type { Timers } from "./supervisor.js";

class FakeTimers implements Timers {
  // 10:00 in Vietnam
  t = Date.parse("2026-12-18T03:00:00Z");
  private seq = 0;
  private pending = new Map<number, { at: number; fn: () => void }>();
  now = (): number => this.t;
  setTimeout = (fn: () => void, ms: number): unknown => {
    const id = ++this.seq;
    this.pending.set(id, { at: this.t + ms, fn });
    return id;
  };
  clearTimeout = (h: unknown): void => void this.pending.delete(h as number);
  get count(): number {
    return this.pending.size;
  }
  /** The clock jumps (the PC slept): nothing fires on the way. */
  jump(ms: number): void {
    this.t += ms;
  }
  advanceTo(iso: string): void {
    const end = Date.parse(iso);
    for (;;) {
      const next = [...this.pending.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      this.pending.delete(next[0]);
      this.t = Math.max(this.t, next[1].at);
      next[1].fn();
    }
    this.t = end;
  }
}

class StubUpdater implements AutoUpdatePort {
  running = false;
  runs: string[] = [];
  /** Acts out a launcher swap: the updater calls back before the launcher exits 75. */
  onRun: (() => Promise<void>) | undefined;
  result: UpdateStatus = { state: "idle", messageVi: "Đang dùng bản mới nhất (1).", at: "" };
  constructor(private readonly timers: FakeTimers) {}
  runUpdate(): Promise<UpdateStatus> {
    this.runs.push(new Date(this.timers.now()).toISOString());
    return (this.onRun ?? (() => Promise.resolve()))().then(() => this.result);
  }
}

let dir: string;
let timers: FakeTimers;
let updater: StubUpdater;
let sent: string[];
let logs: string[];
let auto: AutoUpdater;

const health = (extra: Record<string, unknown>): void => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "health.json"), JSON.stringify({ at: new Date(timers.now()).toISOString(), phase: "running", ...extra }));
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "Linglot tự cập nhật "));
  timers = new FakeTimers();
  updater = new StubUpdater(timers);
  sent = [];
  logs = [];
  auto = new AutoUpdater({ dataDir: dir, updater, timers, notify: (t) => (sent.push(t), Promise.resolve()), log: (l) => logs.push(l) });
});
afterEach(() => {
  auto.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("nextVnTime", () => {
  it("is the next HH:MM in Vietnam (UTC+7), today or tomorrow, whatever the machine's time zone", () => {
    expect(new Date(nextVnTime("03:00", Date.parse("2026-12-18T03:00:00Z"))).toISOString()).toBe("2026-12-18T20:00:00.000Z");
    expect(new Date(nextVnTime("11:30", Date.parse("2026-12-18T03:00:00Z"))).toISOString()).toBe("2026-12-18T04:30:00.000Z");
    expect(new Date(nextVnTime("10:00", Date.parse("2026-12-18T03:00:00Z"))).toISOString()).toBe("2026-12-19T03:00:00.000Z");
    expect(new Date(nextVnTime("06:59", Date.parse("2026-12-18T23:59:00Z"))).toISOString()).toBe("2026-12-19T23:59:00.000Z");
  });
});

describe("daily automatic update", () => {
  it("runs the updater every day at 03:00 Vietnam time by default", async () => {
    auto.start();
    timers.advanceTo("2026-12-18T19:59:00Z");
    expect(updater.runs).toEqual([]);
    timers.advanceTo("2026-12-18T20:00:00Z");
    await auto.idle();
    expect(updater.runs).toEqual(["2026-12-18T20:00:00.000Z"]);
    timers.advanceTo("2026-12-19T20:00:00Z");
    await auto.idle();
    expect(updater.runs).toEqual(["2026-12-18T20:00:00.000Z", "2026-12-19T20:00:00.000Z"]);
    expect(sent).toEqual([]); // already the newest: nothing to say
  });

  it("follows the time set on the machine, also when it changes later", async () => {
    health({ updates: { auto: true, at: "04:15" } });
    auto.start();
    timers.advanceTo("2026-12-18T21:15:00Z");
    await auto.idle();
    expect(updater.runs).toEqual(["2026-12-18T21:15:00.000Z"]);
    health({ updates: { auto: true, at: "02:00" } });
    timers.advanceTo("2026-12-19T19:00:00Z");
    await auto.idle();
    expect(updater.runs).toEqual(["2026-12-18T21:15:00.000Z", "2026-12-19T19:00:00.000Z"]);
  });

  it("does nothing while paused on the admin page", async () => {
    health({ updates: { auto: false, at: "03:00" } });
    auto.start();
    timers.advanceTo("2026-12-20T21:00:00Z");
    await auto.idle();
    expect(updater.runs).toEqual([]);
    expect(logs.some((l) => l.includes("paused"))).toBe(true);
  });

  it("stays paused while the bot is down and its heartbeat no longer carries the setting", async () => {
    health({ updates: { auto: false, at: "03:00" } });
    auto.start();
    health({ phase: "failed", reasonVi: "Bot không khởi động được" });
    timers.advanceTo("2026-12-18T20:00:00Z");
    await auto.idle();
    expect(updater.runs).toEqual([]);
  });

  it("keeps a pause across a restart of the launcher while the bot is down", async () => {
    health({ updates: { auto: false, at: "03:00" } });
    auto.start();
    auto.stop();
    health({ phase: "failed", reasonVi: "Bot không khởi động được" });
    auto = new AutoUpdater({ dataDir: dir, updater, timers, notify: (t) => (sent.push(t), Promise.resolve()), log: (l) => logs.push(l) });
    auto.start();
    timers.advanceTo("2026-12-19T20:00:00Z");
    await auto.idle();
    expect(updater.runs).toEqual([]);
  });

  it("skips a day when a broadcast is going out or a manual update runs, and tries again the next day", async () => {
    health({ updates: { auto: true, at: "03:00" }, broadcasting: true });
    auto.start();
    timers.advanceTo("2026-12-18T20:00:00Z");
    await auto.idle();
    expect(updater.runs).toEqual([]);
    health({ updates: { auto: true, at: "03:00" }, broadcasting: false });
    updater.running = true;
    timers.advanceTo("2026-12-19T20:00:00Z");
    await auto.idle();
    expect(updater.runs).toEqual([]);
    updater.running = false;
    timers.advanceTo("2026-12-20T20:00:00Z");
    await auto.idle();
    expect(updater.runs).toEqual(["2026-12-20T20:00:00.000Z"]);
    expect(logs.filter((l) => l.includes("skipped"))).toHaveLength(2);
  });

  it("does not update a machine whose data was moved away", async () => {
    writeFileSync(join(dir, "MOVED.txt"), "đã chuyển");
    auto.start();
    timers.advanceTo("2026-12-18T20:00:00Z");
    await auto.idle();
    expect(updater.runs).toEqual([]);
  });

  it("sends one Telegram info line after a successful update and a warning after a rollback", async () => {
    updater.result = { state: "done", messageVi: "Đã cập nhật lên bản 2026.12.19-2.", at: "", from: "2026.12.18-1", to: "2026.12.19-2" };
    auto.start();
    timers.advanceTo("2026-12-18T20:00:00Z");
    await auto.idle();
    expect(sent).toEqual(["[Thông tin] Linglot đã tự cập nhật lên bản 2026.12.19-2 (từ bản 2026.12.18-1).\n\n[Information] Linglot updated itself to version 2026.12.19-2 (from version 2026.12.18-1)."]);
    updater.result = { state: "rolled_back", messageVi: "Bản 2026.12.20-3 chạy không ổn (bot không còn báo nhịp); đã quay lại bản 2026.12.19-2. Dữ liệu được giữ nguyên.", messageEn: "Version 2026.12.20-3 did not run well (the bot stopped sending its heartbeat); back on version 2026.12.19-2. The data is kept.", at: "", from: "2026.12.19-2", to: "2026.12.20-3" };
    timers.advanceTo("2026-12-19T20:00:00Z");
    await auto.idle();
    expect(sent[1]).toBe("[Chú ý] Tự cập nhật không thành công: Bản 2026.12.20-3 chạy không ổn (bot không còn báo nhịp); đã quay lại bản 2026.12.19-2. Dữ liệu được giữ nguyên.\n\n[Attention] The automatic update did not succeed: Version 2026.12.20-3 did not run well (the bot stopped sending its heartbeat); back on version 2026.12.19-2. The data is kept.");
    expect(sent).toHaveLength(2);
  });

  it("never sends a half twice or empty: no English, no version", async () => {
    updater.result = { state: "done", messageVi: "Đã cập nhật.", at: "" };
    auto.start();
    timers.advanceTo("2026-12-18T20:00:00Z");
    await auto.idle();
    expect(sent).toEqual(["[Thông tin] Linglot đã tự cập nhật lên bản mới.\n\n[Information] Linglot updated itself to a new version."]);
    updater.result = { state: "failed", messageVi: "Không tải được bản mới.", at: "" };
    timers.advanceTo("2026-12-19T20:00:00Z");
    await auto.idle();
    expect(sent[1]).toBe("[Chú ý] Tự cập nhật không thành công: Không tải được bản mới.");
  });

  it("skips a day when the PC slept through the time and woke up more than 30 minutes late", async () => {
    auto.start();
    timers.advanceTo("2026-12-18T19:00:00Z");
    timers.jump(120 * 60_000); // asleep from 02:00 to 04:00
    timers.advanceTo("2026-12-18T21:01:00Z");
    await auto.idle();
    expect(updater.runs).toEqual([]);
    expect(logs.some((l) => l.includes("woke up"))).toBe(true);
    timers.advanceTo("2026-12-19T20:00:00Z");
    await auto.idle();
    expect(updater.runs).toEqual(["2026-12-19T20:00:00.000Z"]);
  });

  it("sends a line before the launcher restarts to swap itself during an automatic run, and never for a manual one", async () => {
    await auto.onLauncherRestart({ state: "switching", messageVi: "", at: "", to: "2026.12.19-2" });
    expect(sent).toEqual([]);
    updater.onRun = () => auto.onLauncherRestart({ state: "switching", messageVi: "", at: "", to: "2026.12.19-2" });
    updater.result = { state: "switching", messageVi: "Đang cập nhật trình khởi chạy…", at: "", to: "2026.12.19-2" };
    auto.start();
    timers.advanceTo("2026-12-18T20:00:00Z");
    await auto.idle();
    expect(sent).toEqual(["[Thông tin] Tự cập nhật: đang thay trình khởi chạy để cài bản 2026.12.19-2; việc cập nhật tự tiếp tục sau khi khởi động lại.\n\n[Information] Automatic update: replacing the launcher to install version 2026.12.19-2; the update carries on by itself after the restart."]);
  });

  it("stop() leaves no timer behind", () => {
    auto.start();
    expect(timers.count).toBeGreaterThan(0);
    auto.stop();
    expect(timers.count).toBe(0);
  });
});
