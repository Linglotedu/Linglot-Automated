import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writePointer } from "./pointer.js";
import { Supervisor, type ChildLike, type ForkFn, type Timers } from "./supervisor.js";

class FakeTimers implements Timers {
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
  advance(ms: number): void {
    const end = this.t + ms;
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

class FakeChild extends EventEmitter implements ChildLike {
  pid = 1000;
  sent: unknown[] = [];
  killed = false;
  send(m: unknown): boolean {
    this.sent.push(m);
    return true;
  }
  kill(): boolean {
    this.killed = true;
    this.emit("exit", null, "SIGTERM");
    return true;
  }
  exit(code: number): void {
    this.emit("exit", code, null);
  }
}

let root: string;
let timers: FakeTimers;
let children: FakeChild[];
let forks: { file: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; execPath: string }[];
let logs: string[];
let notified: string[];

const fork: ForkFn = (file, args, o) => {
  const c = new FakeChild();
  c.pid = 1000 + children.length;
  children.push(c);
  forks.push({ file, args, ...o });
  return c;
};
const last = (): FakeChild => children[children.length - 1]!;
const data = (...p: string[]): string => join(root, "data", ...p);
const heartbeat = (ageMs: number, phase = "running"): void => {
  mkdirSync(data(), { recursive: true });
  writeFileSync(data("health.json"), JSON.stringify({ at: new Date(timers.t - ageMs).toISOString(), phase }));
};

let jobErrors: { job: string; at: string }[];

function make(): Supervisor {
  return new Supervisor({
    root, nodeExe: "node-test.exe", timers, fork, log: (l) => logs.push(l), notify: (t) => (notified.push(t), Promise.resolve()),
    onJobError: (job, at) => void jobErrors.push({ job, at }),
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "Linglot Test dữ liệu thử nghiệm "));
  mkdirSync(join(root, "versions", "1.0.0"), { recursive: true });
  writeFileSync(join(root, "versions", "1.0.0", "bot.mjs"), "");
  writePointer(root, "1.0.0");
  timers = new FakeTimers();
  children = [];
  forks = [];
  logs = [];
  notified = [];
  jobErrors = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("starting the bot", () => {
  it("forks versions/<current>/bot.mjs start with the version folder as cwd and the data paths in the environment", () => {
    make().start();
    expect(forks).toHaveLength(1);
    expect(forks[0]).toMatchObject({ file: join(root, "versions", "1.0.0", "bot.mjs"), args: ["start"], cwd: join(root, "versions", "1.0.0"), execPath: "node-test.exe" });
    expect(forks[0]!.env.LINGLOT_ROOT).toBe(root);
    expect(forks[0]!.env.LINGLOT_DATA).toBe(join(root, "data"));
  });

  it("waits and retries when current.txt does not exist yet", () => {
    rmSync(join(root, "current.txt"));
    const s = make();
    s.start();
    expect(forks).toHaveLength(0);
    writePointer(root, "1.0.0");
    timers.advance(60_000);
    expect(forks).toHaveLength(1);
  });
});

describe("exit handling", () => {
  it("restarts after a crash with back-off 5 s, 30 s, 2 min, 10 min", () => {
    make().start();
    for (const wait of [5_000, 30_000, 120_000, 600_000]) {
      const n = children.length;
      last().exit(1);
      timers.advance(wait - 1);
      expect(children).toHaveLength(n);
      timers.advance(1);
      expect(children).toHaveLength(n + 1);
    }
  });

  it("resets the back-off after an hour up", () => {
    make().start();
    last().exit(1);
    timers.advance(5_000);
    last().exit(1);
    timers.advance(30_000);
    for (let i = 0; i < 121; i++) {
      heartbeat(0);
      timers.advance(30_000);
    }
    last().exit(1);
    timers.advance(5_000);
    expect(children).toHaveLength(4);
  });

  it("restarts at once after exit code 0 (page restore or graceful restart)", () => {
    make().start();
    last().exit(0);
    expect(children).toHaveLength(2);
  });

  it("treats a bot that keeps exiting 0 straight away as crashing", () => {
    make().start();
    last().exit(0);
    last().exit(0);
    last().exit(0);
    expect(children).toHaveLength(3);
    timers.advance(5_000);
    expect(children).toHaveLength(4);
  });

  it("idles after exit code 2, with no restart and no alert, until MOVED.txt is removed", () => {
    const s = make();
    s.start();
    mkdirSync(data(), { recursive: true });
    writeFileSync(data("MOVED.txt"), "moved");
    last().exit(2);
    timers.advance(10 * 60_000);
    expect(children).toHaveLength(1);
    expect(s.state).toBe("moved");
    expect(existsSync(data("alerts"))).toBe(false);
    rmSync(data("MOVED.txt"));
    timers.advance(59_999);
    expect(children).toHaveLength(1);
    timers.advance(1);
    expect(children).toHaveLength(2);
  });

  it("with MOVED.txt, starts the bot once (it only serves the move page), idles after it exits, and starts normally once MOVED.txt is gone", () => {
    mkdirSync(data(), { recursive: true });
    writeFileSync(data("MOVED.txt"), "moved");
    const s = make();
    s.start();
    expect(children).toHaveLength(1);
    expect(logs.some((l) => l.includes("serve the move page"))).toBe(true);
    last().exit(2);
    timers.advance(30 * 60_000);
    expect(children).toHaveLength(1);
    expect(s.state).toBe("moved");
    rmSync(data("MOVED.txt"));
    timers.advance(60_000);
    expect(children).toHaveLength(2);
  });

  it("does not start the move page again after it crashed", () => {
    mkdirSync(data(), { recursive: true });
    writeFileSync(data("MOVED.txt"), "moved");
    make().start();
    last().exit(1);
    timers.advance(60 * 60_000);
    expect(children).toHaveLength(1);
  });

  it("retries after exit code 3 with back-off 30 s, 2 min, 10 min and raises no alert", () => {
    make().start();
    for (const wait of [30_000, 120_000, 600_000, 600_000]) {
      const n = children.length;
      last().exit(3);
      timers.advance(wait - 1);
      expect(children).toHaveLength(n);
      timers.advance(1);
      expect(children).toHaveLength(n + 1);
    }
    expect(existsSync(data("alerts"))).toBe(false);
  });

  it("tells Telegram once when the start has been refused for half an hour (a lock left behind), and again only after 6 hours", () => {
    make().start();
    const refuse = (): void => {
      last().exit(3);
      timers.advance(600_000);
    };
    for (let i = 0; i < 3; i++) refuse(); // 30 s, 2 min, 10 min: about 12 minutes
    expect(notified).toEqual([]);
    for (let i = 0; i < 3; i++) refuse();
    expect(notified).toHaveLength(1);
    expect(notified[0]).toContain("bot.lock");
    expect(notified[0]).toContain("khởi động lại máy tính");
    expect(notified[0]).toContain("restart the computer");
    for (let i = 0; i < 6; i++) refuse();
    expect(notified).toHaveLength(1);
    for (let i = 0; i < 36; i++) refuse();
    expect(notified).toHaveLength(2);
  });

  it("never starts a version marked BAD: falls back to the newest good one, repairs the pointer and raises a critical alert", () => {
    for (const [v, build] of [["1.0.0", 1], ["1.1.0", 2], ["1.2.0", 3]] as const) {
      mkdirSync(join(root, "versions", v), { recursive: true });
      writeFileSync(join(root, "versions", v, "bot.mjs"), "");
      writeFileSync(join(root, "versions", v, "manifest.json"), JSON.stringify({ version: v, build, commit: "x", node: "24.24.0", minLauncher: "1", createdAt: "2026-12-18T00:00:00Z" }));
      writeFileSync(join(root, "versions", v, "VERIFIED"), "sha\n");
    }
    writeFileSync(join(root, "versions", "1.2.0", "BAD"), "failed its watch");
    writePointer(root, "1.2.0");
    make().start();
    expect(forks[0]?.file).toBe(join(root, "versions", "1.1.0", "bot.mjs"));
    expect(readFileSync(join(root, "current.txt"), "utf8").trim()).toBe("1.1.0");
    const alerts = readdirSync(data("alerts", "pending")).map((f) => JSON.parse(readFileSync(data("alerts", "pending", f), "utf8")) as { level: string; key: string; detailVi: string });
    expect(alerts).toEqual([expect.objectContaining({ level: "critical", key: "launcher.pointer-bad" })]);
    expect(alerts[0]?.detailVi).toContain("dùng bản 1.1.0");
  });

  it("treats a pointer at a version without bot.mjs as broken, and retries a minute later", () => {
    rmSync(join(root, "versions", "1.0.0", "bot.mjs"));
    make().start();
    expect(children).toHaveLength(0);
    expect(readdirSync(data("alerts", "pending"))).toHaveLength(1);
    writeFileSync(join(root, "versions", "1.0.0", "bot.mjs"), "");
    timers.advance(60_000);
    expect(children).toHaveLength(1);
  });
});

describe("crash loop", () => {
  it("writes a critical pending alert (tmp, then rename) and tells Telegram after 5 crashes in 30 min, then keeps retrying every 10 min", async () => {
    make().start();
    for (let i = 0; i < 5; i++) {
      last().exit(1);
      timers.advance(i === 0 ? 5_000 : i === 1 ? 30_000 : i === 2 ? 120_000 : 600_000);
    }
    const files = readdirSync(data("alerts", "pending"));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/\.json$/);
    const alert = JSON.parse(readFileSync(data("alerts", "pending", files[0]!), "utf8")) as { titleVi: unknown; detailVi: unknown; at: string };
    expect(alert).toMatchObject({ level: "critical", key: "launcher.crash-loop" });
    expect(typeof alert.titleVi).toBe("string");
    expect(typeof alert.detailVi).toBe("string");
    expect(Number.isNaN(Date.parse(alert.at))).toBe(false);
    await Promise.resolve();
    expect(notified).toHaveLength(1);
    const n = children.length;
    last().exit(1);
    timers.advance(600_000);
    expect(children).toHaveLength(n + 1);
    expect(readdirSync(data("alerts", "pending"))).toHaveLength(1);
  });

  it("tells the owner to message Tri at once in the crash-loop alert", () => {
    make().start();
    for (let i = 0; i < 5; i++) {
      last().exit(1);
      timers.advance(i === 0 ? 5_000 : i === 1 ? 30_000 : i === 2 ? 120_000 : 600_000);
    }
    const [file] = readdirSync(data("alerts", "pending"));
    const alert = JSON.parse(readFileSync(data("alerts", "pending", file!), "utf8")) as { detailVi: string; detailEn: string };
    expect(alert.detailVi).toContain("Báo Tri ngay");
    expect(alert.detailEn).toContain("Tell Tri now");
  });

  it("hands a crash loop to the updater, and writes no crash-loop alert of its own when it takes over", () => {
    let asked = 0;
    const s = new Supervisor({ root, nodeExe: "node-test.exe", timers, fork, log: (l) => logs.push(l), notify: (t) => (notified.push(t), Promise.resolve()), onCrashLoop: () => (asked++, true) });
    s.start();
    for (let i = 0; i < 5; i++) {
      last().exit(1);
      timers.advance(i === 0 ? 5_000 : i === 1 ? 30_000 : i === 2 ? 120_000 : 600_000);
    }
    expect(asked).toBe(1);
    expect(existsSync(data("alerts"))).toBe(false);
  });

  it("does not alert for crashes spread over more than 30 min", () => {
    make().start();
    for (let i = 0; i < 6; i++) {
      last().exit(1);
      timers.advance(31 * 60_000);
    }
    expect(existsSync(data("alerts"))).toBe(false);
  });
});

describe("heartbeat watch", () => {
  const beat = (phase = "running"): void => heartbeat(0, phase);

  it("asks the bot to stop over IPC, then kills it after 30 s, then starts it again", () => {
    make().start();
    const first = last();
    beat();
    timers.advance(3 * 60_000);
    expect(first.sent).toEqual([]);
    timers.advance(30_000);
    expect(first.sent).toContainEqual({ type: "stop" });
    expect(first.killed).toBe(false);
    timers.advance(30_000);
    expect(first.killed).toBe(true);
    timers.advance(5_000);
    expect(children).toHaveLength(2);
  });

  it("restarts after the bot obeys the IPC stop", () => {
    make().start();
    const first = last();
    beat();
    timers.advance(3.5 * 60_000);
    first.exit(0);
    timers.advance(5_000);
    expect(children).toHaveLength(2);
  });

  it("leaves a bot alone that has written MOVED.txt (it is handing the move file over), and idles once it exits", () => {
    make().start();
    const first = last();
    beat("stopping");
    writeFileSync(data("MOVED.txt"), "đã chuyển");
    timers.advance(60 * 60_000);
    expect(first.sent).toEqual([]);
    expect(first.killed).toBe(false);
    first.exit(2); // after a move the bot exits 2
    timers.advance(60 * 60_000);
    expect(children).toHaveLength(1);
  });

  it("leaves a fresh heartbeat alone", () => {
    make().start();
    for (let i = 0; i < 10; i++) {
      beat();
      timers.advance(30_000);
    }
    expect(last().sent).toEqual([]);
  });

  it("allows 10 min while the phase is starting or needs-qr", () => {
    make().start();
    beat("starting");
    timers.advance(5 * 60_000);
    expect(last().sent).toEqual([]);
    beat("needs-qr");
    timers.advance(10 * 60_000);
    expect(last().sent).toEqual([]);
    timers.advance(30_000);
    expect(last().sent).toContainEqual({ type: "stop" });
  });

  it("gives a new process time: an old heartbeat file from before the start is not held against it", () => {
    heartbeat(60 * 60_000);
    make().start();
    timers.advance(30_000);
    expect(last().sent).toEqual([]);
    timers.advance(9 * 60_000);
    expect(last().sent).toEqual([]);
    timers.advance(60_000);
    expect(last().sent).toContainEqual({ type: "stop" });
  });
});

describe("stop", () => {
  it("asks the bot to stop over IPC and does not restart it after it exits", async () => {
    const s = make();
    s.start();
    const child = last();
    const done = s.stop();
    expect(child.sent).toContainEqual({ type: "stop" });
    child.exit(0);
    await done;
    timers.advance(60 * 60_000);
    expect(children).toHaveLength(1);
    expect(s.state).toBe("stopped");
  });

  it("kills a bot that has not exited after 30 s", async () => {
    const s = make();
    s.start();
    const child = last();
    const done = s.stop();
    timers.advance(30_000);
    await done;
    expect(child.killed).toBe(true);
    timers.advance(60 * 60_000);
    expect(children).toHaveLength(1);
  });
});

describe("requests from the bot", () => {
  it.each(["update-request", "rollback-request", "status-request"])("answers %s with the idle status and writes update-status.json", async (type) => {
    make().start();
    last().emit("message", { type });
    await new Promise((r) => setTimeout(r, 0));
    const reply = last().sent[0] as { type: string; status: { state: string; messageVi: string } };
    expect(reply.type).toBe("update-status");
    expect(reply.status).toMatchObject({ state: "idle", messageVi: "Chưa có thông tin cập nhật" });
    expect((JSON.parse(readFileSync(data("update-status.json"), "utf8")) as { state: string }).state).toBe("idle");
  });

  it("passes job errors to onJobError and counts exits for the updater's watch", () => {
    const s = make();
    s.start();
    last().emit("message", { type: "job-error", job: "hw:daily", at: "2026-12-18T03:00:00.000Z" });
    last().emit("message", { type: "job-error", job: 5 });
    expect(jobErrors).toEqual([{ job: "hw:daily", at: "2026-12-18T03:00:00.000Z" }]);
    expect(last().sent).toEqual([]);
    expect(s.exits).toBe(0);
    last().exit(1);
    expect(s.exits).toBe(1);
  });

  it("asks the bot for its setting overrides and resolves with the answer, or undefined after the timeout", async () => {
    const s = make();
    s.start();
    const asked = s.requestOverrides(5_000);
    expect(last().sent).toEqual([{ type: "overrides-request" }]);
    last().emit("message", { type: "overrides", items: [{ scope: "hw", path: "postAt", classId: "", default: "20:00" }, { bad: 1 }] });
    expect(await asked).toEqual([{ scope: "hw", path: "postAt", classId: "", default: "20:00" }]);
    const late = s.requestOverrides(5_000);
    timers.advance(5_000);
    expect(await late).toBeUndefined();
    const pending = s.requestOverrides(5_000);
    last().exit(1);
    expect(await pending).toBeUndefined();
    expect(await s.requestOverrides(5_000)).toBeUndefined();
  });

  it("pushes a status to the bot and the file, and nudges the bot to read pending alerts", () => {
    const s = make();
    s.start();
    s.pushStatus({ state: "downloading", messageVi: "Đang tải bản 2", at: "2026-12-18T03:00:00.000Z" });
    s.nudgeAlerts();
    expect(last().sent).toEqual([{ type: "update-status", status: { state: "downloading", messageVi: "Đang tải bản 2", at: "2026-12-18T03:00:00.000Z" } }, { type: "alerts-pending" }]);
    expect((JSON.parse(readFileSync(data("update-status.json"), "utf8")) as { state: string }).state).toBe("downloading");
  });

  it("ignores unknown messages", async () => {
    make().start();
    last().emit("message", { type: "nope" });
    last().emit("message", "text");
    await new Promise((r) => setTimeout(r, 0));
    expect(last().sent).toEqual([]);
  });
});

describe("a broken pointer", () => {
  const manifest = (v: string, build: number): void => {
    mkdirSync(join(root, "versions", v), { recursive: true });
    writeFileSync(join(root, "versions", v, "bot.mjs"), "");
    writeFileSync(join(root, "versions", v, "manifest.json"), JSON.stringify({ version: v, build, commit: "c", node: "24.24.0", minLauncher: "1.0.0", createdAt: "2026-12-18T00:00:00Z" }));
    writeFileSync(join(root, "versions", v, "VERIFIED"), "sha\n");
  };

  it("prefers the version the updater came from, and never an unverified one", () => {
    manifest("1.0.0", 5);
    manifest("1.1.0", 9);
    manifest("1.2.0", 12);
    rmSync(join(root, "versions", "1.2.0", "VERIFIED"));
    writeFileSync(join(root, "current.txt"), "");
    make().start();
    expect(forks[0]!.file).toBe(join(root, "versions", "1.1.0", "bot.mjs")); // the newest verified one
    mkdirSync(data(), { recursive: true });
    writeFileSync(data("update-status.json"), JSON.stringify({ state: "watching", messageVi: "", at: "", from: "1.0.0", to: "1.2.0" }));
    writeFileSync(join(root, "current.txt"), "");
    last().exit(1);
    timers.advance(5_000);
    expect(forks.at(-1)!.file).toBe(join(root, "versions", "1.0.0", "bot.mjs"));
  });

  it("uses the version an old, finished update came from only while that update is recent or failed", () => {
    manifest("1.0.0", 5);
    manifest("1.1.0", 9);
    mkdirSync(data(), { recursive: true });
    writeFileSync(data("update-status.json"), JSON.stringify({ state: "done", messageVi: "", at: new Date(timers.now()).toISOString(), from: "1.0.0", to: "1.1.0" }));
    writeFileSync(join(root, "current.txt"), "");
    make().start();
    expect(forks[0]!.file).toBe(join(root, "versions", "1.1.0", "bot.mjs")); // done: the newest verified one
    writeFileSync(data("update-status.json"), JSON.stringify({ state: "rolled_back", messageVi: "", at: new Date(timers.now() - 25 * 3_600_000).toISOString(), from: "1.0.0" }));
    writeFileSync(join(root, "current.txt"), "");
    last().exit(1);
    timers.advance(5_000);
    expect(forks.at(-1)!.file).toBe(join(root, "versions", "1.1.0", "bot.mjs")); // a rollback older than 24 h: same
    writeFileSync(data("update-status.json"), JSON.stringify({ state: "failed", messageVi: "", at: new Date(timers.now() - 3_600_000).toISOString(), from: "1.0.0" }));
    writeFileSync(join(root, "current.txt"), "");
    last().exit(1);
    timers.advance(30_000);
    expect(forks.at(-1)!.file).toBe(join(root, "versions", "1.0.0", "bot.mjs")); // a failure an hour ago: its from
  });

  it("knows which version it started, and forgets it when the bot exits", () => {
    const s = make();
    s.start();
    expect(s.runningVersion).toBe("1.0.0");
    last().exit(1);
    expect(s.runningVersion).toBeUndefined();
  });

  it("retries the no-good-version Telegram line after 5 minutes when it could not be sent", async () => {
    writeFileSync(join(root, "current.txt"), "");
    rmSync(join(root, "versions", "1.0.0"), { recursive: true, force: true });
    let ok = false;
    const sent: string[] = [];
    const s = new Supervisor({ root, nodeExe: "node-test.exe", timers, fork, log: (l) => logs.push(l), notify: (t) => (sent.push(t), Promise.resolve(ok)) });
    s.start();
    await Promise.resolve();
    expect(sent).toHaveLength(1);
    timers.advance(4 * 60_000);
    expect(sent).toHaveLength(1);
    ok = true;
    timers.advance(60_000);
    await Promise.resolve();
    expect(sent).toHaveLength(2);
    await Promise.resolve();
    timers.advance(30 * 60_000);
    expect(sent).toHaveLength(2); // sent: an hour's rest
  });

  it("with no version that can run: tells Telegram directly at most once an hour and writes the reason into health.json", async () => {
    writeFileSync(join(root, "current.txt"), "");
    rmSync(join(root, "versions", "1.0.0"), { recursive: true, force: true });
    make().start();
    await Promise.resolve(); // the send is confirmed: an hour's rest
    expect(children).toHaveLength(0);
    expect(notified).toHaveLength(1);
    expect(notified[0]).toContain("Bot Linglot không chạy được");
    const health = JSON.parse(readFileSync(data("health.json"), "utf8")) as { phase: string; state: string; reasonVi: string };
    expect(health).toMatchObject({ phase: "failed", state: "no-good-version" });
    expect(health.reasonVi).toContain("Không có bản Linglot nào chạy được");
    for (let i = 0; i < 59; i++) {
      timers.advance(60_000);
      await Promise.resolve();
    }
    expect(notified).toHaveLength(1);
    timers.advance(2 * 60_000);
    expect(notified).toHaveLength(2);
  });

  it("starts the installed version with the highest build, repairs current.txt and leaves a warn alert", () => {
    manifest("1.0.0", 5);
    manifest("1.1.0", 9);
    writeFileSync(join(root, "current.txt"), "");
    make().start();
    expect(forks[0]!.file).toBe(join(root, "versions", "1.1.0", "bot.mjs"));
    expect(readFileSync(join(root, "current.txt"), "utf8").trim()).toBe("1.1.0");
    const f = readdirSync(data("alerts", "pending"));
    expect(f).toHaveLength(1);
    const alert = JSON.parse(readFileSync(data("alerts", "pending", f[0]!), "utf8")) as { level: string; detailVi: string };
    expect(alert.level).toBe("warn");
    expect(alert.detailVi).toContain("1.1.0");
  });

  it("never recovers to a version marked BAD by the updater or a half-extracted .partial folder", () => {
    manifest("1.1.0", 9);
    manifest("1.2.0", 12);
    writeFileSync(join(root, "versions", "1.2.0", "BAD"), "self-test failed");
    manifest("1.3.0.partial", 13);
    writeFileSync(join(root, "current.txt"), "");
    make().start();
    expect(forks[0]!.file).toBe(join(root, "versions", "1.1.0", "bot.mjs"));
  });

  it("treats a pointer at a version folder that is gone as broken and starts the newest installed version", () => {
    manifest("1.1.0", 9);
    writePointer(root, "2.0.0");
    make().start();
    expect(forks[0]!.file).toBe(join(root, "versions", "1.1.0", "bot.mjs"));
    expect(readFileSync(join(root, "current.txt"), "utf8").trim()).toBe("1.1.0");
  });

  it("warns and keeps retrying when no installed version is usable", () => {
    writeFileSync(join(root, "current.txt"), "");
    make().start();
    expect(children).toHaveLength(0);
    expect(readdirSync(data("alerts", "pending"))).toHaveLength(1);
    timers.advance(60_000);
    expect(readdirSync(data("alerts", "pending"))).toHaveLength(1);
  });
});

describe("stop and recycle limits", () => {
  it("stop() resolves false 10 s after the kill when the process never exits, and true when it does", async () => {
    const s = make();
    s.start();
    last().kill = () => true;
    const done = s.stop();
    timers.advance(30_000);
    timers.advance(10_000);
    expect(await done).toBe(false);
    expect(s.state).toBe("stopped");
  });

  it("restarts the bot once a child that survived stop() finally exits after start() was asked for", async () => {
    const s = make();
    s.start();
    const stuck = last();
    stuck.kill = () => true;
    const done = s.stop();
    timers.advance(40_000);
    expect(await done).toBe(false);
    s.start();
    expect(children).toHaveLength(1);
    stuck.exit(1);
    timers.advance(5_000);
    expect(children).toHaveLength(2);
    expect(s.state).toBe("running");
    const s2 = make();
    s2.start();
    const ok = s2.stop();
    last().exit(0);
    expect(await ok).toBe(true);
  });

  it("goes idle on exit code 2 even while the bot is being recycled", () => {
    const s = make();
    s.start();
    heartbeat(0);
    timers.advance(3.5 * 60_000);
    mkdirSync(data(), { recursive: true });
    writeFileSync(data("MOVED.txt"), "x");
    last().exit(2);
    timers.advance(10 * 60_000);
    expect(children).toHaveLength(1);
    expect(s.state).toBe("moved");
  });
});
