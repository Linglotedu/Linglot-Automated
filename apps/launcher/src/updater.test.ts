import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { githubReleaseSource } from "./github.js";
import { readPointer, writePointer } from "./pointer.js";
import { Supervisor } from "./supervisor.js";
import { checkSqliteCopy, tarExtract, Updater, type Extract, type SupervisorPort, type UpdaterOptions } from "./updater.js";
import { AutoUpdater } from "./auto-update.js";
import type { UpdateStatus } from "./ipc.js";

const NODE = process.versions.node;
const TOKEN = "ghp_secretTestToken123";
const SLOW = 30_000;

/** What a fake bundle's bot.mjs does: exit codes per command, how long it beats, what it answers. */
type Behavior = {
  version: string;
  codes?: Record<string, number>;
  /** Stop writing health.json this long after start (the process stays alive). */
  beatForMs?: number;
  phase?: string;
  failedFeatures?: { id: string; reasonVi: string }[];
  overrides?: unknown[];
  badCopy?: boolean;
};
type Bundle = { version: string; build: number; node?: string; minLauncher?: string; behavior?: Partial<Behavior>; defaults?: unknown };

/** A tiny stand-in for the real bot: logs each call to data/calls.log and acts out its behavior.json. */
const FAKE_BOT = `import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const b = JSON.parse(readFileSync(join(here, "behavior.json"), "utf8"));
const args = process.argv.slice(2);
const di = args.indexOf("--data");
const data = di >= 0 ? args[di + 1] : process.env.LINGLOT_DATA;
const cmd = args[0] + (args.includes("--dry-run") ? " --dry-run" : "");
mkdirSync(data, { recursive: true });
appendFileSync(join(data, "calls.log"), b.version + " " + cmd + "\\n");
const db = join(data, "db", "linglot.sqlite");
const codes = b.codes ?? {};
if (cmd === "start") {
  const t0 = Date.now();
  const beat = () => {
    if (b.beatForMs !== undefined && Date.now() - t0 > b.beatForMs) return;
    writeFileSync(join(data, "health.json"), JSON.stringify({ at: new Date().toISOString(), phase: b.phase ?? "running", version: b.version, features: { loaded: [], failed: b.failedFeatures ?? [] } }));
  };
  beat();
  setInterval(beat, 200);
  process.on("message", (m) => {
    if (m.type === "stop") process.exit(0);
    if (m.type === "overrides-request") process.send({ type: "overrides", items: b.overrides ?? [] });
  });
} else {
  if (cmd === "migrate" && existsSync(db)) {
    mkdirSync(join(data, "backups"), { recursive: true });
    const copy = join(data, "backups", "pre-migrate-" + Date.now() + ".sqlite");
    // Exit 4 = its own copy failed half way (nothing migrated); badCopy = a broken copy, then a failed migration.
    if (codes.migrate === 4 || b.badCopy) writeFileSync(copy, "SQLite format 3\\0 but cut off");
    else copyFileSync(db, copy);
    if (codes.migrate !== 4) {
      const d = new DatabaseSync(db);
      d.prepare("INSERT INTO marks VALUES (?)").run(codes.migrate ? "half-migrated" : "migrated-" + b.version);
      d.close();
    }
  }
  if (cmd === "backup") {
    mkdirSync(join(data, "backups"), { recursive: true });
    writeFileSync(join(data, "backups", "linglot-manual-" + Date.now() + ".tar.gz"), "x");
  }
  process.exit(codes[cmd] ?? 0);
}
`;

function bundleFiles(b: Bundle): Record<string, string> {
  const files: Record<string, string> = {
    "bot.mjs": FAKE_BOT,
    "behavior.json": JSON.stringify({ version: b.version, ...b.behavior }),
    "launcher.mjs": `// launcher of ${b.version}\n`,
    "manifest.json": JSON.stringify({ version: b.version, build: b.build, commit: "abc", node: b.node ?? NODE, minLauncher: b.minLauncher ?? "1", createdAt: "2026-12-18T00:00:00Z" }),
  };
  if (b.defaults !== undefined) files["assets/defaults.json"] = JSON.stringify(b.defaults);
  return files;
}

/** The fake "zip": the files as JSON; `fakeExtract` writes them out. tar.exe is tested on its own (Windows only). */
const fakeExtract: Extract = (zip, dest) => {
  const files = JSON.parse(readFileSync(zip, "utf8")) as Record<string, string>;
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dest, name)), { recursive: true });
    writeFileSync(join(dest, name), body);
  }
  return Promise.resolve();
};

type Published = { bundle: Bundle; body: string; zip: Buffer; sha?: string };

let root: string;
let data: string;
let api: Server;
let files: Server;
let apiUrl: string;
let filesUrl: string;
let published: Published[];
let seen: { host: string; path: string; auth: string | undefined }[];
let logs: string[];
let exitCodes: number[];
let supervisors: Supervisor[];
let offsetMs: number;

const listen = (s: Server, host?: string): Promise<number> => new Promise((r) => s.listen(0, host, () => r((s.address() as { port: number }).port)));

function publish(b: Bundle, body = `Ghi chú ${b.version}`, o: { badSha?: boolean } = {}): void {
  const zip = Buffer.from(JSON.stringify(bundleFiles(b)));
  const sha = o.badSha ? "0".repeat(64) : createHash("sha256").update(zip).digest("hex");
  published.push({ bundle: b, body, zip, sha });
}

function install(b: Bundle): void {
  for (const [name, body] of Object.entries(bundleFiles(b))) {
    const f = join(root, "versions", b.version, name);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, body);
  }
}

const calls = (): string[] => (existsSync(join(data, "calls.log")) ? readFileSync(join(data, "calls.log"), "utf8").trim().split("\n") : []);
const dbText = (): string => {
  const d = new DatabaseSync(join(data, "db", "linglot.sqlite"));
  try {
    return (d.prepare("SELECT v FROM marks ORDER BY rowid").all() as { v: string }[]).map((r) => r.v).join(" ");
  } finally {
    d.close();
  }
};
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await wait(50);
  }
}

function makeSupervisor(): Supervisor {
  const s = new Supervisor({ root, dataDir: data, nodeExe: process.execPath, log: (l) => logs.push(`supervisor: ${l}`) });
  supervisors.push(s);
  return s;
}

function makeUpdater(sup: SupervisorPort, over: Partial<UpdaterOptions> = {}): Updater {
  return new Updater({
    root, dataDir: data, nodeExe: process.execPath, launcherVersion: "1", supervisor: sup,
    ...githubReleaseSource({ repo: "linglot/app", apiBase: apiUrl, origins: [filesUrl], getToken: () => Promise.resolve(TOKEN) }),
    extract: fakeExtract, log: (l) => logs.push(l), exit: (c) => void exitCodes.push(c),
    now: () => Date.now() + offsetMs,
    watchMs: 3_000, checkMs: 100, staleMs: 1_500, overridesTimeoutMs: 2_000,
    ...over,
  });
}

/** Installs `running` (and `others`), points at it, starts it and waits for its first heartbeat. */
async function startWith(running: Bundle, others: Bundle[] = []): Promise<Supervisor> {
  for (const b of [...others, running]) install(b);
  writePointer(root, running.version);
  mkdirSync(join(data, "db"), { recursive: true });
  const d = new DatabaseSync(join(data, "db", "linglot.sqlite"));
  d.exec("CREATE TABLE marks (v TEXT); INSERT INTO marks VALUES ('original')");
  d.close();
  const sup = makeSupervisor();
  sup.start();
  await until(() => existsSync(join(data, "health.json")));
  return sup;
}

const statusFile = (): UpdateStatus => JSON.parse(readFileSync(join(data, "update-status.json"), "utf8")) as UpdateStatus;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "Linglot Test dữ liệu thử nghiệm "));
  data = join(root, "data");
  published = [];
  seen = [];
  logs = [];
  exitCodes = [];
  supervisors = [];
  offsetMs = 0;
  api = createServer((req, res) => {
    const url = req.url ?? "";
    seen.push({ host: "api", path: url, auth: req.headers.authorization });
    if (url === "/repos/linglot/app/releases?per_page=30") {
      const list = [...published].reverse().map((p) => {
        const asset = (name: string) => ({ name, url: `${apiUrl}/repos/linglot/app/releases/assets/${encodeURIComponent(`${p.bundle.version}/${name}`)}` });
        return { tag_name: `v${p.bundle.version}`, body: p.body, draft: false, prerelease: false, assets: [asset(`linglot-${p.bundle.version}-win-x64.zip`), asset(`linglot-${p.bundle.version}-win-x64.zip.sha256`), asset("manifest.json")] };
      });
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(list));
      return;
    }
    const m = /^\/repos\/linglot\/app\/releases\/assets\/(.+)$/.exec(url);
    if (m) return void res.writeHead(302, { location: `${filesUrl}/dl/${m[1]}` }).end();
    res.writeHead(404).end();
  });
  files = createServer((req, res) => {
    seen.push({ host: "files", path: req.url ?? "", auth: req.headers.authorization });
    const [version, name] = decodeURIComponent((req.url ?? "").replace(/^\/dl\//, "")).split("/");
    const p = published.find((x) => x.bundle.version === version);
    if (!p) return void res.writeHead(404).end();
    if (name === "manifest.json") return void res.writeHead(200).end(bundleFiles(p.bundle)["manifest.json"]);
    if (name!.endsWith(".sha256")) return void res.writeHead(200).end(`${p.sha}  linglot-${version}-win-x64.zip\n`);
    res.writeHead(200).end(p.zip);
  });
  apiUrl = `http://127.0.0.1:${await listen(api, "127.0.0.1")}`;
  filesUrl = `http://localhost:${await listen(files)}`;
});

afterEach(async () => {
  for (const s of supervisors) await s.stop();
  await new Promise((r) => api.close(r));
  await new Promise((r) => files.close(r));
  rmSync(root, { recursive: true, force: true });
});

const v = (n: number): Bundle => ({ version: `2026.12.${10 + n}-${n}`, build: n });

describe("daily automatic update", () => {
  /** Only the daily timer is faked; the updater itself runs on the real clock, as in the tests above. */
  function fakeTimers(startIso: string) {
    let t = Date.parse(startIso);
    const pending = new Map<number, { at: number; fn: () => void }>();
    let seq = 0;
    return {
      now: () => t,
      setTimeout: (fn: () => void, ms: number): unknown => (pending.set(++seq, { at: t + ms, fn }), seq),
      clearTimeout: (h: unknown): void => void pending.delete(h as number),
      advanceTo(iso: string): void {
        const end = Date.parse(iso);
        for (;;) {
          const next = [...pending.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
          if (!next) break;
          pending.delete(next[0]);
          t = next[1].at;
          next[1].fn();
        }
        t = end;
      },
    };
  }

  it("installs the new release at 03:00 Vietnam time through the full update path and sends one info line", async () => {
    const sup = await startWith(v(1));
    publish(v(2), "Sửa lỗi nhỏ");
    const up = makeUpdater(sup);
    const timers = fakeTimers("2026-12-18T10:00:00Z");
    const sent: string[] = [];
    const auto = new AutoUpdater({ dataDir: data, updater: up, timers, notify: (t) => (sent.push(t), Promise.resolve()), log: (l) => logs.push(l) });
    auto.start();
    try {
      timers.advanceTo("2026-12-18T19:59:00Z");
      expect(calls()).toEqual([`${v(1).version} start`]);
      timers.advanceTo("2026-12-18T20:00:00Z");
      await auto.idle();
      expect(readPointer(root)).toBe(v(2).version);
      expect(calls()).toEqual([`${v(1).version} start`, `${v(2).version} self-test`, `${v(2).version} migrate --dry-run`, `${v(1).version} backup`, `${v(2).version} migrate`, `${v(2).version} start`]);
      expect(statusFile()).toMatchObject({ state: "done", to: v(2).version });
      expect(sent).toEqual([`[Thông tin] Linglot đã tự cập nhật lên bản ${v(2).version} (từ bản ${v(1).version}).\n\n[Information] Linglot updated itself to version ${v(2).version} (from version ${v(1).version}).`]);
      expect(new Date(auto.nextAt ?? 0).toISOString()).toBe("2026-12-19T20:00:00.000Z");
    } finally {
      auto.stop();
    }
  }, SLOW);

  it("warns on Telegram when the new release is rolled back", async () => {
    const sup = await startWith(v(1));
    // A feature that fails to load fails the watch at its first heartbeat, whatever the machine's load.
    publish({ ...v(2), behavior: { failedFeatures: [{ id: "x", reasonVi: "lỗi" }] } });
    const up = makeUpdater(sup);
    const timers = fakeTimers("2026-12-18T10:00:00Z");
    const sent: string[] = [];
    const auto = new AutoUpdater({ dataDir: data, updater: up, timers, notify: (t) => (sent.push(t), Promise.resolve()) });
    auto.start();
    try {
      timers.advanceTo("2026-12-18T20:00:00Z");
      await auto.idle();
      expect(statusFile().state).toBe("rolled_back");
      expect(readPointer(root)).toBe(v(1).version);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatch(/^\[Chú ý\] Tự cập nhật không thành công: Bản .* chạy không ổn/);
    } finally {
      auto.stop();
    }
  }, SLOW);
});

describe("runUpdate", () => {
  it("installs a newer release: tests it, stops, backs up, migrates, switches, watches, keeps the old version and prunes beyond 3", async () => {
    const sup = await startWith({ ...v(3), behavior: { overrides: [{ scope: "outbox", path: "perMinute", classId: "", default: 20 }, { scope: "alerts", path: "emailTo", classId: "", default: [] }] } }, [v(1), v(2)]);
    publish(v(4), "Sửa lỗi nhắc bài");
    publish({ ...v(5), defaults: { outbox: { perMinute: 30 }, alerts: { emailTo: [] } } }, "Thêm nhắc học phí");
    const up = makeUpdater(sup);
    const status = await up.runUpdate();
    expect(status).toMatchObject({ state: "done", from: v(3).version, to: v(5).version });
    expect(status.notesVi).toEqual([
      `Bản ${v(4).version}: Sửa lỗi nhắc bài`,
      `Bản ${v(5).version}: Thêm nhắc học phí`,
      "<!-- vi -->\nThay đổi mặc định đang bị ghi đè trên máy này: outbox.perMinute\n<!-- en -->\nChanged defaults that this computer overrides: outbox.perMinute",
    ]);
    expect(status.messageEn).toBe(`Updated to version ${v(5).version}.`);
    expect(readPointer(root)).toBe(v(5).version);
    const zip = published.find((p) => p.bundle.version === v(5).version)!.zip;
    expect(readFileSync(join(root, "versions", v(5).version, "VERIFIED"), "utf8").trim()).toBe(createHash("sha256").update(zip).digest("hex"));
    expect(calls()).toEqual([
      `${v(3).version} start`,
      `${v(5).version} self-test`,
      `${v(5).version} migrate --dry-run`,
      `${v(3).version} backup`,
      `${v(5).version} migrate`,
      `${v(5).version} start`,
    ]);
    expect(dbText()).toBe(`original migrated-${v(5).version}`);
    expect(readdirSync(join(root, "versions")).sort()).toEqual([v(2).version, v(3).version, v(5).version].sort());
    expect(sup.state).toBe("running");
    expect(statusFile()).toMatchObject({ state: "done", lastUpdate: { version: v(5).version, build: 5, from: v(3).version } });
  }, SLOW);

  it("fails on a checksum mismatch: pointer unchanged, staging removed, the old bot never stopped", async () => {
    const sup = await startWith(v(1));
    publish(v(2), "x", { badSha: true });
    const status = await makeUpdater(sup).runUpdate();
    expect(status.state).toBe("failed");
    expect(status.messageVi).toContain("SHA-256");
    expect(readPointer(root)).toBe(v(1).version);
    expect(readdirSync(join(root, "versions"))).toEqual([v(1).version]);
    expect(sup.exits).toBe(0);
    expect(calls()).toEqual([`${v(1).version} start`]);
  }, SLOW);

  it("fails when the new version's self-test fails: nothing is stopped or migrated", async () => {
    const sup = await startWith(v(1));
    publish({ ...v(2), behavior: { codes: { "self-test": 1 } } });
    const status = await makeUpdater(sup).runUpdate();
    expect(status.state).toBe("failed");
    expect(readPointer(root)).toBe(v(1).version);
    expect(calls()).toEqual([`${v(1).version} start`, `${v(2).version} self-test`]);
    expect(sup.exits).toBe(0);
    expect(dbText()).toBe("original");
  }, SLOW);

  it("rolls back when the new bot stops beating during the watch: old pointer, old bot, database left migrated", async () => {
    const sup = await startWith(v(1));
    publish({ ...v(2), behavior: { beatForMs: 300 } });
    // A long watch: a bot process that starts slowly (a loaded machine) still stops beating well inside it.
    const status = await makeUpdater(sup, { watchMs: 15_000 }).runUpdate();
    expect(status.state).toBe("rolled_back");
    expect(status.messageVi).toContain(v(1).version);
    expect(readPointer(root)).toBe(v(1).version);
    await until(() => calls().length === 7);
    expect(calls().slice(-2)).toEqual([`${v(2).version} start`, `${v(1).version} start`]);
    expect(dbText()).toBe(`original migrated-${v(2).version}`);
    expect(sup.state).toBe("running");
    expect(readdirSync(join(root, "versions")).sort()).toEqual([v(1).version, v(2).version]);
    const alerts = readdirSync(join(data, "alerts", "pending"));
    expect(alerts.some((a) => a.includes("update-rolled-back"))).toBe(true);
  }, SLOW);

  it("rolls back when a feature of the new bot fails to load", async () => {
    const sup = await startWith(v(1));
    publish({ ...v(2), behavior: { failedFeatures: [{ id: "homework", reasonVi: "lỗi" }] } });
    const status = await makeUpdater(sup).runUpdate();
    expect(status.state).toBe("rolled_back");
    expect(status.messageVi).toContain("homework");
    expect(readPointer(root)).toBe(v(1).version);
  }, SLOW);

  it("restores the database and restarts the old version when the migration fails", async () => {
    const sup = await startWith(v(1));
    publish({ ...v(2), behavior: { codes: { migrate: 1 } } });
    const status = await makeUpdater(sup).runUpdate();
    expect(status.state).toBe("failed");
    expect(dbText()).toBe("original");
    expect(readPointer(root)).toBe(v(1).version);
    await until(() => calls().length === 6);
    expect(calls().slice(-3)).toEqual([`${v(1).version} backup`, `${v(2).version} migrate`, `${v(1).version} start`]);
    expect(sup.state).toBe("running");
  }, SLOW);

  it("refuses a release that needs another Node version, before downloading it", async () => {
    const sup = await startWith(v(1));
    publish({ ...v(2), node: "26.1.0" });
    const status = await makeUpdater(sup).runUpdate();
    expect(status).toMatchObject({ state: "failed", messageVi: "Bản cập nhật cần Node 26.1.0; hãy chạy lại trình cài đặt để nâng cấp" });
    expect(seen.some((s) => s.path.includes(".zip"))).toBe(false);
    expect(readPointer(root)).toBe(v(1).version);
  }, SLOW);

  it("says so when the running version is the newest", async () => {
    const sup = await startWith(v(2));
    publish(v(1));
    publish(v(2));
    const status = await makeUpdater(sup).runUpdate();
    expect(status.state).toBe("idle");
    expect(calls()).toEqual([`${v(2).version} start`]);
  }, SLOW);

  it("sends the token only to the API and never writes it to the log or the status", async () => {
    const sup = await startWith(v(1));
    publish(v(2));
    await makeUpdater(sup).runUpdate();
    expect(seen.filter((s) => s.host === "api").every((s) => s.auth === `Bearer ${TOKEN}`)).toBe(true);
    expect(seen.filter((s) => s.host === "files").length).toBeGreaterThan(0);
    expect(seen.filter((s) => s.host === "files").every((s) => s.auth === undefined)).toBe(true);
    expect(logs.join("\n")).not.toContain(TOKEN);
    expect(readFileSync(join(data, "update-status.json"), "utf8")).not.toContain(TOKEN);
    const logDir = join(data, "logs");
    if (existsSync(logDir)) for (const f of readdirSync(logDir)) expect(readFileSync(join(logDir, f), "utf8")).not.toContain(TOKEN);
  }, SLOW);
});

describe("runUpdate on a fresh machine and alongside a check", () => {
  it("skips the backup when there is no database yet", async () => {
    const sup = await startWith(v(1));
    rmSync(join(data, "db"), { recursive: true, force: true });
    publish(v(2));
    expect((await makeUpdater(sup).runUpdate()).state).toBe("done");
    expect(calls()).not.toContain(`${v(1).version} backup`);
  }, SLOW);

  it("runs an update requested while a background check is still going", async () => {
    const sup = await startWith(v(1));
    publish(v(2));
    const up = makeUpdater(sup);
    up.handle({ type: "status-request" });
    up.handle({ type: "update-request" });
    await until(() => up.status.state === "done", 15_000);
    expect(readPointer(root)).toBe(v(2).version);
  }, SLOW);
});

describe("a launcher that is too old for the release", () => {
  it("stages the bundle's launcher, leaves a marker, exits 75, and the next launcher finishes the update without downloading again", async () => {
    const sup = await startWith(v(1));
    publish({ ...v(2), minLauncher: "2026.12.12-2" });
    const before: string[] = [];
    const status = await makeUpdater(sup, { beforeRestart: (s) => (before.push(`${s.state} ${s.to} exits=${exitCodes.length}`), Promise.resolve()) }).runUpdate();
    expect(status.state).toBe("switching");
    expect(before).toEqual([`switching ${v(2).version} exits=0`]); // told before the exit, so a Telegram line can still go out
    expect(exitCodes).toEqual([75]);
    expect(readPointer(root)).toBe(v(1).version);
    const bin = join(root, "bin", "launcher");
    expect(readFileSync(join(bin, "current.txt"), "utf8").trim()).toBe("2026.12.12-2");
    expect(readFileSync(join(bin, "2026.12.12-2", "launcher.mjs"), "utf8")).toBe(`// launcher of ${v(2).version}\n`);
    expect(JSON.parse(readFileSync(join(data, "update-pending.json"), "utf8"))).toEqual({ version: v(2).version, stage: "after-launcher-swap" });
    expect(sup.state).toBe("stopped");
    // The launcher is staged only for a bundle that passed its tests.
    expect(calls()).toEqual([`${v(1).version} start`, `${v(2).version} self-test`, `${v(2).version} migrate --dry-run`]);

    // The boot shim starts the new launcher: it starts the bot and resumes.
    const zipDownloads = seen.filter((s) => s.host === "files" && s.path.includes(".zip")).length;
    const sup2 = makeSupervisor();
    sup2.start();
    await until(() => calls().length > 3); // the old bot has started again before the update resumes (no race with self-test)
    const up2 = makeUpdater(sup2, { launcherVersion: "2026.12.12-2" });
    const resumed = await up2.resumePending();
    expect(resumed?.state).toBe("done");
    expect(readPointer(root)).toBe(v(2).version);
    expect(existsSync(join(data, "update-pending.json"))).toBe(false);
    expect(seen.filter((s) => s.host === "files" && s.path.includes(".zip")).length).toBe(zipDownloads);
    expect(calls().slice(3)).toEqual([`${v(1).version} start`, `${v(2).version} self-test`, `${v(2).version} migrate --dry-run`, `${v(1).version} backup`, `${v(2).version} migrate`, `${v(2).version} start`]);
  }, SLOW);

  it("never swaps from a development launcher whose version is not a release number", async () => {
    const sup = await startWith(v(1));
    publish({ ...v(2), minLauncher: "2026.12.12-2" });
    const status = await makeUpdater(sup, { launcherVersion: "dist" }).runUpdate();
    expect(status.state).toBe("done");
    expect(exitCodes).toEqual([]);
    expect(existsSync(join(root, "bin"))).toBe(false);
  }, SLOW);

  it("does not swap again when the resumed launcher is still too old", async () => {
    const sup = await startWith(v(1));
    install({ ...v(2), minLauncher: "9" });
    writeFileSync(join(data, "update-pending.json"), JSON.stringify({ version: v(2).version, stage: "after-launcher-swap" }));
    const status = await makeUpdater(sup).resumePending();
    expect(status?.state).toBe("failed");
    expect(exitCodes).toEqual([]);
    expect(readPointer(root)).toBe(v(1).version);
  }, SLOW);
});

describe("fix round 1: failures that must leave the old bot safe", () => {
  it("does not restore when migrate failed during its own backup (exit 4): live database untouched, old bot running", async () => {
    const sup = await startWith(v(1));
    publish({ ...v(2), behavior: { codes: { migrate: 4 } } });
    const status = await makeUpdater(sup).runUpdate();
    expect(status.state).toBe("failed");
    expect(status.messageVi).toContain("chưa bị thay đổi");
    expect(dbText()).toBe("original");
    expect(readPointer(root)).toBe(v(1).version);
    await until(() => calls().length === 6);
    expect(sup.state).toBe("running");
    expect(existsSync(join(root, "versions", v(2).version, "BAD"))).toBe(false);
  }, SLOW);

  it("treats migrate's lost-database refusal (exit 5) as untouched: old bot restarted, version not marked bad, the reason named", async () => {
    const sup = await startWith(v(1));
    publish({ ...v(2), behavior: { codes: { migrate: 5 } } });
    const status = await makeUpdater(sup).runUpdate();
    expect(status.state).toBe("failed");
    expect(status.messageVi).toContain("Cơ sở dữ liệu của bot bị mất");
    expect(status.messageEn).toContain("The bot's database is missing");
    expect(readPointer(root)).toBe(v(1).version);
    await until(() => calls().length === 6);
    expect(sup.state).toBe("running");
    expect(existsSync(join(root, "versions", v(2).version, "BAD"))).toBe(false);
  }, SLOW);

  it("refuses to restore a broken pre-migrate copy: keeps the live database and raises a critical alert", async () => {
    const sup = await startWith(v(1));
    publish({ ...v(2), behavior: { codes: { migrate: 1 }, badCopy: true } });
    const status = await makeUpdater(sup).runUpdate();
    expect(status.state).toBe("failed");
    expect(status.messageVi).toContain("CHƯA khôi phục");
    expect(dbText()).toBe("original half-migrated");
    const alerts = readdirSync(join(data, "alerts", "pending")).map((f) => JSON.parse(readFileSync(join(data, "alerts", "pending", f), "utf8")) as { key: string; level: string });
    expect(alerts).toContainEqual(expect.objectContaining({ key: "update-restore-refused", level: "critical" }));
    expect(readdirSync(join(data, "db")).filter((n) => n.includes("restore-tmp"))).toEqual([]);
    expect(readPointer(root)).toBe(v(1).version);
  }, SLOW);

  it("checkSqliteCopy accepts a sound copy and names what is wrong with an empty, foreign or damaged one", () => {
    const ok = join(root, "ok.sqlite");
    const d = new DatabaseSync(ok);
    d.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('x')");
    d.close();
    expect(checkSqliteCopy(ok)).toBeUndefined();
    writeFileSync(join(root, "empty.sqlite"), "");
    expect(checkSqliteCopy(join(root, "empty.sqlite"))).toEqual({ vi: "tệp rỗng", en: "empty file" });
    writeFileSync(join(root, "text.sqlite"), "hello, not a database at all");
    expect(checkSqliteCopy(join(root, "text.sqlite"))?.vi).toBe("không phải tệp SQLite");
    const cut = readFileSync(ok).subarray(0, 100);
    writeFileSync(join(root, "cut.sqlite"), cut);
    expect(checkSqliteCopy(join(root, "cut.sqlite"))).toBeDefined();
    expect(checkSqliteCopy(join(root, "missing.sqlite"))?.en).toBe("the file cannot be read");
  });

  it("keeps the old bot running when the pre-update backup fails", async () => {
    const sup = await startWith({ ...v(1), behavior: { codes: { backup: 1 } } });
    publish(v(2));
    const status = await makeUpdater(sup).runUpdate();
    expect(status.state).toBe("failed");
    await until(() => calls().length === 5);
    expect(calls().slice(-2)).toEqual([`${v(1).version} backup`, `${v(1).version} start`]);
    expect(readPointer(root)).toBe(v(1).version);
    expect(sup.state).toBe("running");
  }, SLOW);

  it("aborts before the backup when the old bot cannot be stopped, with a critical alert", async () => {
    const sup = await startWith(v(1));
    publish(v(2));
    const stuck: SupervisorPort = {
      get state() { return sup.state; }, get exits() { return sup.exits; },
      start: () => sup.start(), stop: () => Promise.resolve(false),
      pushStatus: (st) => sup.pushStatus(st), requestOverrides: (t) => sup.requestOverrides(t), nudgeAlerts: () => sup.nudgeAlerts(),
    };
    const status = await makeUpdater(stuck).runUpdate();
    expect(status.state).toBe("failed");
    expect(status.messageVi).toContain("Không dừng được bot cũ");
    expect(calls()).not.toContain(`${v(1).version} backup`);
    const keys = readdirSync(join(data, "alerts", "pending")).map((f) => (JSON.parse(readFileSync(join(data, "alerts", "pending", f), "utf8")) as { key: string; titleVi: string }).titleVi);
    expect(keys).toContain("Không dừng được bot cũ");
    expect(readPointer(root)).toBe(v(1).version);
  }, SLOW);

  it("reports the truth when current.txt cannot be pointed back: the launcher refuses the BAD version, runs the old one, and that is a rollback", async () => {
    const sup = await startWith(v(1));
    publish({ ...v(2), behavior: { failedFeatures: [{ id: "x", reasonVi: "lỗi" }] } });
    let tries = 0;
    const status = await makeUpdater(sup, {
      writePointer: (ver) => {
        if (ver === v(1).version) {
          tries++;
          throw new Error("disk says no");
        }
        writePointer(root, ver);
      },
    }).runUpdate();
    expect(tries).toBe(3);
    expect(status.state).toBe("rolled_back");
    expect(status.messageVi).toContain(`đã quay lại bản ${v(1).version} (con trỏ được sửa khi khởi động)`);
    expect(readPointer(root)).toBe(v(1).version); // repaired by the launcher (it prefers the version the update came from)
    await until(() => calls().at(-1) === `${v(1).version} start`);
    const titles = readdirSync(join(data, "alerts", "pending")).map((f) => (JSON.parse(readFileSync(join(data, "alerts", "pending", f), "utf8")) as { titleVi: string }).titleVi);
    expect(titles).toContain(`Không chạy bản lỗi ${v(2).version}`);
    expect(titles).toContain("Cập nhật không thành công, đã quay lại bản cũ");
    expect(titles).not.toContain("Không có bản tốt nào đang chạy");
  }, SLOW);

  it("says failed, with the critical alert, only when nothing good can run after the pointer could not be written", async () => {
    const sup = await startWith(v(1));
    writeFileSync(join(root, "versions", v(1).version, "BAD"), "marked by hand for this test");
    publish({ ...v(2), behavior: { failedFeatures: [{ id: "x", reasonVi: "lỗi" }] } });
    const status = await makeUpdater(sup, {
      writePointer: (ver) => {
        if (ver === v(1).version) throw new Error("disk says no");
        writePointer(root, ver);
      },
    }).runUpdate();
    expect(status.state).toBe("failed");
    expect(status.messageVi).toContain("không có bản tốt nào đang chạy");
    const titles = readdirSync(join(data, "alerts", "pending")).map((f) => (JSON.parse(readFileSync(join(data, "alerts", "pending", f), "utf8")) as { titleVi: string }).titleVi);
    expect(titles).toContain("Không có bản tốt nào đang chạy");
    expect(sup.state).not.toBe("running");
  }, SLOW);

  it("reports the version the launcher really started, even when it could not repair current.txt either", async () => {
    const sup = await startWith(v(1));
    publish({ ...v(2), behavior: { failedFeatures: [{ id: "x", reasonVi: "lỗi" }] } });
    // The launcher's own pointer repair fails too: current.txt keeps naming the bad version.
    const port: SupervisorPort = {
      get state() { return sup.state; },
      get exits() { return sup.exits; },
      get runningVersion() { return sup.runningVersion; },
      start: () => {
        sup.start();
        if (sup.runningVersion === v(1).version) writePointer(root, v(2).version);
      },
      stop: () => sup.stop(),
      pushStatus: (st) => sup.pushStatus(st),
      requestOverrides: (ms) => sup.requestOverrides(ms),
      nudgeAlerts: () => sup.nudgeAlerts(),
    };
    const status = await makeUpdater(port, {
      writePointer: (ver) => {
        if (ver === v(1).version) throw new Error("disk says no");
        writePointer(root, ver);
      },
    }).runUpdate();
    expect(status.state).toBe("rolled_back");
    expect(status.messageVi).toContain(`đã quay lại bản ${v(1).version} (con trỏ sẽ được sửa ở lần khởi động sau)`);
    expect(sup.runningVersion).toBe(v(1).version);
  }, SLOW);

  it("does not claim a rollback when the bad bot cannot be stopped: failed, with the 'Không dừng được bot cũ' alert", async () => {
    const sup = await startWith(v(1));
    publish({ ...v(2), behavior: { failedFeatures: [{ id: "x", reasonVi: "lỗi" }] } });
    let stops = 0;
    const port: SupervisorPort = {
      get state() { return sup.state; },
      get exits() { return sup.exits; },
      get runningVersion() { return sup.runningVersion; },
      start: () => sup.start(),
      // the first stop (before the switch) works; the bad version then refuses to die
      stop: async () => (++stops === 1 ? sup.stop() : false),
      pushStatus: (st) => sup.pushStatus(st),
      requestOverrides: (ms) => sup.requestOverrides(ms),
      nudgeAlerts: () => sup.nudgeAlerts(),
    };
    const status = await makeUpdater(port).runUpdate();
    expect(status.state).toBe("failed");
    expect(status.messageVi).toContain("không dừng được nó");
    const titles = readdirSync(join(data, "alerts", "pending")).map((f) => (JSON.parse(readFileSync(join(data, "alerts", "pending", f), "utf8")) as { titleVi: string }).titleVi);
    expect(titles).toContain("Không dừng được bot cũ");
  }, SLOW);

  it("retries a pointer write that Windows refuses for a moment (EPERM, EBUSY), and the update goes through", async () => {
    const sup = await startWith(v(1));
    publish(v(2));
    const refused: string[] = [];
    const status = await makeUpdater(sup, {
      pointerRetryDelaysMs: [5, 5, 5, 5, 5, 5, 5, 5, 5, 5],
      writePointer: (ver) => {
        if (refused.length < 5) {
          const code = refused.length % 2 === 0 ? "EPERM" : "EBUSY";
          refused.push(code);
          throw Object.assign(new Error(`${code}: operation not permitted, rename`), { code });
        }
        writePointer(root, ver);
      },
    }).runUpdate();
    expect(refused).toEqual(["EPERM", "EBUSY", "EPERM", "EBUSY", "EPERM"]);
    expect(status.state).toBe("done");
    expect(readPointer(root)).toBe(v(2).version);
  }, SLOW);

  it("retries the rename of the new version's folder while antivirus holds its files, and the update goes through", async () => {
    const sup = await startWith(v(1));
    publish(v(2));
    const refused: string[] = [];
    const status = await makeUpdater(sup, {
      pointerRetryDelaysMs: [5, 5, 5, 5, 5, 5, 5, 5, 5, 5],
      rename: (from, to) => {
        if (from.endsWith(".partial") && refused.length < 4) {
          const code = ["EPERM", "EBUSY", "EACCES", "EPERM"][refused.length]!;
          refused.push(code);
          throw Object.assign(new Error(`${code}: operation not permitted, rename '${from}'`), { code });
        }
        renameSync(from, to);
      },
    }).runUpdate();
    expect(refused).toEqual(["EPERM", "EBUSY", "EACCES", "EPERM"]);
    expect(status.state).toBe("done");
    expect(readPointer(root)).toBe(v(2).version);
  }, SLOW);

  it("says in both languages that antivirus is the likely cause when the folder rename stays refused", async () => {
    const sup = await startWith(v(1));
    publish(v(2));
    const status = await makeUpdater(sup, {
      pointerRetryDelaysMs: [5, 5],
      rename: (from, to) => {
        if (from.endsWith(".partial")) throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" });
        renameSync(from, to);
      },
    }).runUpdate();
    expect(status.state).toBe("failed");
    expect(status.messageVi).toContain("diệt virus");
    expect(status.messageEn).toContain("antivirus");
    expect(readPointer(root)).toBe(v(1).version);
    expect(existsSync(join(root, "versions", `${v(2).version}.partial`))).toBe(false);
  }, SLOW);

  it("gives up on a pointer write refused for the whole retry time", async () => {
    const sup = await startWith(v(1));
    publish(v(2));
    let tries = 0;
    const status = await makeUpdater(sup, {
      pointerRetryDelaysMs: [5, 5, 5],
      writePointer: () => {
        tries++;
        throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      },
    }).runUpdate();
    expect(tries).toBe(4);
    expect(status.state).toBe("failed");
    expect(readPointer(root)).toBe(v(1).version);
  }, SLOW);

  it("marks a version that failed as BAD and does not try it again", async () => {
    const sup = await startWith(v(1));
    publish({ ...v(2), behavior: { codes: { "self-test": 1 } } });
    const up = makeUpdater(sup);
    expect((await up.runUpdate()).state).toBe("failed");
    expect(existsSync(join(root, "versions", v(2).version, "BAD"))).toBe(true);
    const again = await up.runUpdate();
    expect(again.messageVi).toContain("đã được thử");
    expect(calls().filter((c) => c.endsWith("self-test"))).toHaveLength(1);
  }, SLOW);

  it("gives a bot that is still starting up to startingMs before judging it", async () => {
    const sup = await startWith(v(1));
    publish({ ...v(2), behavior: { phase: "starting" } });
    const t0 = Date.now();
    const status = await makeUpdater(sup, { watchMs: 500, startingMs: 2_500 }).runUpdate();
    expect(status.state).toBe("rolled_back");
    expect(status.messageVi).toContain("khởi động");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(2_500);
  }, SLOW);

  it("cleans the staging files when extraction is refused", async () => {
    const sup = await startWith(v(1));
    publish(v(2));
    const status = await makeUpdater(sup, { extract: () => Promise.reject(new Error("tar.exe exited with code 1")) }).runUpdate();
    expect(status.state).toBe("failed");
    expect(readdirSync(join(root, "versions"))).toEqual([v(1).version]);
    expect(readPointer(root)).toBe(v(1).version);
  }, SLOW);
});

describe("a launcher restarted in the middle of a switch", () => {
  const interruptedAt = (state: string, to: Bundle): void => {
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, "update-status.json"), JSON.stringify({ state, messageVi: "x", at: new Date().toISOString(), from: v(1).version, to: to.version, lastUpdate: { at: new Date().toISOString(), version: to.version, build: to.build, from: v(1).version } }));
  };

  it("watches the new version the pointer already names, and finishes the update when it is healthy", async () => {
    interruptedAt("watching", v(2));
    const sup = await startWith(v(2), [v(1)]);
    const status = await makeUpdater(sup).resume();
    expect(status?.state).toBe("done");
    expect(readPointer(root)).toBe(v(2).version);
  }, SLOW);

  it("rolls back when the watched version is unhealthy", async () => {
    interruptedAt("switching", { ...v(2), behavior: { beatForMs: 300 } });
    const sup = await startWith({ ...v(2), behavior: { beatForMs: 300 } }, [v(1)]);
    const status = await makeUpdater(sup).resume();
    expect(status?.state).toBe("rolled_back");
    expect(readPointer(root)).toBe(v(1).version);
  }, SLOW);

  it("only reports the interruption when the pointer still names the old version", async () => {
    interruptedAt("switching", v(2));
    const sup = await startWith(v(1), [v(2)]);
    const up = makeUpdater(sup);
    expect(await up.resume()).toBeUndefined();
    expect(up.status.state).toBe("failed");
    expect(up.status.messageVi).toContain("gián đoạn");
    expect(readPointer(root)).toBe(v(1).version);
  }, SLOW);
});

describe("runRollback", () => {
  it("switches to the newest older installed version and watches it, without touching the database", async () => {
    const sup = await startWith(v(3), [v(1), v(2)]);
    const status = await makeUpdater(sup).runRollback();
    expect(status).toMatchObject({ state: "rolled_back", from: v(3).version, to: v(2).version });
    expect(readPointer(root)).toBe(v(2).version);
    expect(dbText()).toBe("original");
    expect(calls()).toEqual([`${v(3).version} start`, `${v(2).version} start`]);
  }, SLOW);

  it("goes back to where it was when the chosen version does not run", async () => {
    const sup = await startWith(v(3), [{ ...v(2), behavior: { beatForMs: 200 } }]);
    const status = await makeUpdater(sup).runRollback({ version: v(2).version });
    expect(status.state).toBe("failed");
    expect(readPointer(root)).toBe(v(3).version);
  }, SLOW);

  it("fails when there is no older version", async () => {
    const sup = await startWith(v(1));
    expect((await makeUpdater(sup).runRollback()).state).toBe("failed");
  }, SLOW);

  it("names where a rollback goes in every status, and none when there is nothing older", async () => {
    const sup = await startWith(v(3), [v(1), v(2)]);
    const up = makeUpdater(sup);
    expect(up.handle({ type: "status-request" }).rollbackTo).toBe(v(2).version);
    await up.runRollback();
    expect(up.status.rollbackTo).toBe(v(1).version);
  }, SLOW);

  it("a second request carrying the version it left does nothing once that rollback is done", async () => {
    const sup = await startWith(v(3), [v(1), v(2)]);
    const up = makeUpdater(sup);
    up.handle({ type: "rollback-request", from: v(3).version, to: v(2).version });
    await until(() => up.status.state === "rolled_back");
    up.handle({ type: "rollback-request", from: v(3).version, to: v(2).version });
    await wait(300);
    expect(readPointer(root)).toBe(v(2).version);
    expect(up.status.state).toBe("rolled_back");
    expect(calls()).toEqual([`${v(3).version} start`, `${v(2).version} start`]);
  }, SLOW);
});

describe("a version a person rolled back from", () => {
  it("is not installed again by the daily run, a newer one is, and Update now reinstalls it", async () => {
    const sup = await startWith(v(2), [v(1)]);
    publish(v(2));
    const up = makeUpdater(sup);
    expect((await up.runRollback()).state).toBe("rolled_back");
    expect(up.status.messageVi).toContain(`bỏ qua bản ${v(2).version}`);
    // The nightly run: v2 is the newest release and is held.
    const held = await up.runUpdate({ auto: true });
    expect(held.state).toBe("idle");
    expect(held.messageVi).toContain(`bỏ qua bản ${v(2).version}`);
    expect(readPointer(root)).toBe(v(1).version);
    // A newer release is installed by the nightly run and clears the hold.
    publish(v(3));
    expect((await up.runUpdate({ auto: true })).state).toBe("done");
    expect(readPointer(root)).toBe(v(3).version);
    expect(existsSync(join(data, "update-hold.json"))).toBe(false);
  }, SLOW);

  it("two rollbacks in a row keep the first version left held: the daily run does not reinstall it", async () => {
    const sup = await startWith(v(3), [v(1), v(2)]);
    publish(v(3));
    const up = makeUpdater(sup);
    expect((await up.runRollback()).state).toBe("rolled_back");
    expect(readPointer(root)).toBe(v(2).version);
    expect((await up.runRollback()).state).toBe("rolled_back");
    expect(readPointer(root)).toBe(v(1).version);
    const held = await up.runUpdate({ auto: true });
    expect(held.state).toBe("idle");
    expect(held.messageVi).toContain(`bỏ qua bản ${v(3).version}`);
    expect(readPointer(root)).toBe(v(1).version);
  }, SLOW);

  it("Update now installs the held version and clears the hold", async () => {
    const sup = await startWith(v(2), [v(1)]);
    publish(v(2));
    const up = makeUpdater(sup);
    await up.runRollback();
    expect(existsSync(join(data, "update-hold.json"))).toBe(true);
    expect((await up.runUpdate()).state).toBe("done");
    expect(readPointer(root)).toBe(v(2).version);
    expect(existsSync(join(data, "update-hold.json"))).toBe(false);
  }, SLOW);
});

describe("the 24-hour watch after an update", () => {
  it("turns a job error in the first 24 h into a warn alert keyed update-watch:<build>, and ignores later ones", async () => {
    const sup = await startWith(v(1));
    publish(v(2));
    const up = makeUpdater(sup);
    expect((await up.runUpdate()).state).toBe("done");
    up.onJobError("hw:daily", new Date().toISOString());
    up.onJobError("hw:daily", new Date().toISOString());
    const pending = (): { key: string; level: string; detailVi: string }[] =>
      readdirSync(join(data, "alerts", "pending")).map((f) => JSON.parse(readFileSync(join(data, "alerts", "pending", f), "utf8")) as { key: string; level: string; detailVi: string });
    expect(pending()).toEqual([expect.objectContaining({ key: "update-watch:2", level: "warn" })]);
    expect(pending()[0]!.detailVi).toContain("hw:daily");
    offsetMs = 25 * 3_600_000;
    up.onJobError("hw:other", new Date().toISOString());
    expect(pending()).toHaveLength(1);
    // A launcher started later remembers the update time from update-status.json.
    offsetMs = 0;
    makeUpdater(sup).onJobError("hw:third", new Date().toISOString());
    expect(pending()).toHaveLength(2);
  }, SLOW);
});

describe("a crash loop after the watch", () => {
  const pending = (): { key: string; level: string }[] =>
    existsSync(join(data, "alerts", "pending")) ? readdirSync(join(data, "alerts", "pending")).map((f) => JSON.parse(readFileSync(join(data, "alerts", "pending", f), "utf8")) as { key: string; level: string }) : [];

  it("within 24 h of an update goes back to the last good version once, marks the new one BAD and raises the alert", async () => {
    const sup = await startWith(v(1));
    publish(v(2));
    const up = makeUpdater(sup);
    expect((await up.runUpdate()).state).toBe("done");
    offsetMs = 2 * 3_600_000;
    expect(up.onCrashLoop()).toBe(true);
    await until(() => up.status.state === "rolled_back");
    expect(readPointer(root)).toBe(v(1).version);
    expect(existsSync(join(root, "versions", v(2).version, "BAD"))).toBe(true);
    expect(pending()).toEqual([expect.objectContaining({ key: "update-rolled-back", level: "critical" })]);
    // A crash loop on the version it went back to does not switch again.
    expect(up.onCrashLoop()).toBe(false);
  }, SLOW);

  it("with no recent update only leaves the alert to the supervisor", async () => {
    const sup = await startWith(v(1));
    publish(v(2));
    const up = makeUpdater(sup);
    expect((await up.runUpdate()).state).toBe("done");
    offsetMs = 25 * 3_600_000;
    expect(up.onCrashLoop()).toBe(false);
    expect(readPointer(root)).toBe(v(2).version);
  }, SLOW);
});

describe("requests from the bot", () => {
  it("answers a status request at once and checks for a release in the background, with the notes", async () => {
    const sup = await startWith(v(1));
    publish(v(2), "Bản sửa lỗi");
    const up = makeUpdater(sup);
    const first = up.handle({ type: "status-request" });
    expect(first.state).toBe("idle");
    await until(() => up.status.to === v(2).version);
    expect(up.status.notesVi).toEqual([`Bản ${v(2).version}: Bản sửa lỗi`]);
    expect(statusFile().to).toBe(v(2).version);
  }, SLOW);
});

describe.runIf(process.platform === "win32")("tarExtract (Windows tar.exe)", () => {
  it("extracts a real zip into a folder whose path has spaces and Vietnamese letters", async () => {
    const src = join(root, "nguồn bản");
    mkdirSync(join(src, "assets"), { recursive: true });
    writeFileSync(join(src, "bot.mjs"), "console.log('xin chào')\n");
    writeFileSync(join(src, "assets", "defaults.json"), "{}");
    const zip = join(root, "gói thử.zip");
    const { execFileSync } = await import("node:child_process");
    execFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-a", "-c", "-f", zip, "-C", src, "bot.mjs", "assets"]);
    const dest = join(root, "versions", "2026.12.20-57.partial");
    await tarExtract(zip, dest);
    expect(readFileSync(join(dest, "bot.mjs"), "utf8")).toBe("console.log('xin chào')\n");
    expect(readFileSync(join(dest, "assets", "defaults.json"), "utf8")).toBe("{}");
    await expect(tarExtract(join(root, "missing.zip"), join(root, "x"))).rejects.toThrow(/tar/);
  });

  it("refuses a hostile zip whose entry climbs out with ../ (nothing is written outside the folder)", async () => {
    const work = join(root, "work", "inner");
    mkdirSync(work, { recursive: true });
    writeFileSync(join(work, "ok.txt"), "ok");
    writeFileSync(join(root, "work", "evil.txt"), "evil");
    const zip = join(root, "evil.zip");
    const { execFileSync } = await import("node:child_process");
    execFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-a", "-c", "-P", "-f", zip, "ok.txt", "../evil.txt"], { cwd: work });
    rmSync(join(root, "work"), { recursive: true });
    const dest = join(root, "versions", "x.partial");
    await expect(tarExtract(zip, dest)).rejects.toThrow(/tar/);
    expect(existsSync(join(root, "versions", "evil.txt"))).toBe(false);
  });
});
