import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createBackup, vnDate, type Channel, type Clock, type IncomingEvent } from "@linglot/core";
import { bridgeSocket, RemoteZaloChannel, ZaloBridge } from "@linglot/channel-zalo";
import { createHost } from "@linglot/host";
import { FakeAi, FakeChannel, type FakeClock } from "@linglot/testkit";
import { createTestBot, echoPack, type TestBot } from "@linglot/testkit/test-bot";
import { startAdminForBot, createQrHolder } from "../src/cli/admin.js";
import { FakeAdminClient } from "../src/cli/admin-client.js";
import { devCoreFolder, type CliEnv } from "../src/cli/env.js";
import { runCli } from "../src/cli/run.js";
import { ACCOUNT_HELD_VI, DRY_RUN_REFUSED_VI } from "../src/cli/start.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
const nothing = (): void => {};
const quiet = { info: nothing, warn: nothing, error: nothing };

/** A connection lives in real time; its dates are those of the bot's clock. */
const wire = (clock: FakeClock): Clock => ({
  now: () => clock.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  setTimer: (at, fn) => {
    const timer = setTimeout(fn, Math.max(0, at.getTime() - clock.now().getTime()));
    return () => clearTimeout(timer);
  },
});
async function until(what: () => boolean): Promise<void> {
  for (let i = 0; !what(); i++) {
    if (i > 1000) throw new Error("it never came");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

let closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.reverse()) await close();
  closing = [];
});

type Held = { bridge: ZaloBridge; signIns: () => number; left: string[] };
/** The program that holds Zalo, on the pretended account. `left`: the saved session at each moment it left the account. */
async function hold(dir: string, account: FakeChannel, clock: Clock): Promise<Held> {
  let signIns = 0;
  const left: string[] = [];
  const session = join(dir, "zalo", "session.json");
  const bridge = new ZaloBridge({
    socketPath: bridgeSocket(dir), clock, log: quiet, moved: () => false, onStuck: nothing,
    channel: () => new Proxy(account as FakeChannel & { stop(): void }, {
      get(target, key) {
        if (key === "start") return (fn: (e: IncomingEvent) => void) => (signIns++, target.retrying(), target.start(fn)); // a connection of its own
        if (key === "stop") return () => void left.push(readFileSync(session, "utf8"));
        const value: unknown = Reflect.get(target, key);
        return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    }),
  });
  await bridge.listen();
  closing.push(() => bridge.close());
  return { bridge, signIns: () => signIns, left };
}

/** Monday 21:00: a bot on a line of its own, three groups and one person of the management. */
async function startBridged(): Promise<{ t: TestBot; held: Held; seen: string[] }> {
  let folder = "";
  const t = await createTestBot({
    start: vnDate(2026, 12, 21, 21, 0), heartbeatMs: HOUR,
    prepare: (dir) => {
      folder = dir;
      mkdirSync(join(dir, "zalo"), { recursive: true });
      writeFileSync(join(dir, "zalo", "session.json"), "this evening's");
      return Promise.resolve();
    },
    lineTo: (_account, clock) => new RemoteZaloChannel({ socketPath: bridgeSocket(folder), clock: wire(clock), log: quiet, onQr: nothing }),
  });
  closing.push(() => t.close());
  expect(t.bot.status().channel.connected).toBe(false); // it starts without the other program, too
  const held = await hold(t.dir, t.channel, wire(t.clock));
  await connected(t);
  for (const id of ["g1", "g2", "g3"]) t.bot.services.directory.upsertGroup({ zaloId: id, name: id, memberCount: 3 });
  t.bot.services.directory.grantRole("boss", "bql");
  t.ai.reply(/mai lớp mình có học/u, { reply: "Dạ có ạ." });
  return { t, held, seen: listen(t) };
}
function listen(t: TestBot): string[] {
  const seen: string[] = [];
  t.bot.services.events.on("message.received", (e) => void seen.push(e.msgId));
  return seen;
}
const connected = (t: TestBot): Promise<void> => until(() => t.bot.status().channel.connected);

describe("a whole bot whose connection is held by the other program", () => {
  it("is updated without a new sign-in: what people write meanwhile is answered once, and Zalo is asked for nothing", async () => {
    const { t, held } = await startBridged();
    await t.run(10 * MIN);
    const before = held.signIns();
    await t.bot.stop();
    expect(t.bot.status().phase).toBe("stopped");
    t.channel.deliver({ msgId: "a", threadId: "g1", text: "xin chào" });
    t.channel.deliver({ msgId: "heart", kind: "reaction", threadId: "g2", reaction: { emoji: "❤️", targetMsgId: "x" } });
    t.channel.deliver({ msgId: "direct", threadId: "boss", threadKind: "user", senderId: "boss", text: "mai lớp mình có học không em" });
    await t.clock.set(new Date(t.clock.now().getTime() + 20_000));
    await t.restart();
    const seen = listen(t);
    await connected(t);
    await t.run(6_000);
    await until(() => seen.length === 3);
    await t.run(MIN);
    expect(seen).toEqual(["a", "heart", "direct"]);
    expect(t.channel.sent.map((m) => [m.threadId, m.text])).toEqual([["boss", "Dạ có ạ."]]);
    await t.run(2 * HOUR);
    expect([t.channel.recentReads, t.channel.historyReads, seen.length, held.signIns() - before]).toEqual([[], [], 3, 0]);
  });

  it("outlives the other program: a message waits for its return without using a try, and Zalo is asked for what was missed", async () => {
    const { t, held, seen } = await startBridged();
    await t.run(10 * MIN);
    await held.bridge.close();
    await until(() => !t.bot.status().channel.connected);
    t.channel.wrote({ msgId: "missed", threadId: "g1", text: "xin chào", at: t.clock.now() });
    t.bot.services.outbox.enqueue({ threadId: "control", threadKind: "group", text: "một lần thôi" }, { priority: 0, idempotencyKey: "once", feature: "core-pipeline", correlationId: "c" });
    await t.run(MIN);
    expect(t.bot.services.db.prepare("SELECT state, attempts FROM outbox").all()).toEqual([{ state: "queued", attempts: 0 }]);
    const again = await hold(t.dir, t.channel, wire(t.clock));
    await connected(t);
    await t.run(6_000);
    await until(() => seen.length === 1);
    await t.run(MIN);
    await until(() => t.channel.sent.length === 1);
    await t.run(10 * MIN);
    expect([seen, t.channel.sent.map((m) => m.text), again.signIns()]).toEqual([["missed"], ["một lần thôi"], 1]);
    expect(t.channel.recentReads).toHaveLength(1);
    expect(t.channel.historyReads.length).toBeGreaterThan(0);
  });

  it("gives the account back before a restore replaces the saved session, and before a move is reported done", async () => {
    for (const what of ["khoi-phuc", "chuyen-may"]) {
      const { t, held } = await startBridged();
      const { bot } = t;
      let restarts = 0;
      const admin = await startAdminForBot({
        bot, channel: t.channel, host: createHost(bot.services.machine, { warn: nothing }), machine: bot.services.machine, dataDir: t.dir, clock: t.clock, version: "0", fetchImpl: fetch,
        pack: echoPack, qr: createQrHolder(t.clock), loadOptions: () => ({ pack: echoPack, assetsRoot: devCoreFolder(), clock: t.clock, log: quiet, ai: new FakeAi() }), port: 0, requestRestart: () => restarts++,
      });
      closing.push(() => admin.close());
      const file = "earlier.tar.gz";
      await createBackup({ dataDir: t.dir, outFile: join(t.dir, "backups", file), includeMedia: false, db: bot.services.db, clock: t.clock });
      writeFileSync(join(t.dir, "zalo", "session.json"), "written since");
      const base = `http://127.0.0.1:${admin.port}`;
      const login = await fetch(`${base}/?t=${readFileSync(join(t.dir, "config", "admin-token"), "utf8").trim()}`, { redirect: "manual" });
      const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const _csrf = /lgl_csrf=([0-9a-f]+)/.exec(cookie)?.[1] ?? "";
      const fields: Record<string, string> = what === "khoi-phuc" ? { file, typed: "KHOI PHUC" } : { passphrase: "matkhau-dai-123", passphrase2: "matkhau-dai-123", typed: "CHUYEN MAY" };
      const res = await fetch(`${base}/bao-tri/${what}`, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf, ...fields }).toString() });
      expect([what, res.status]).toEqual([what, what === "khoi-phuc" ? 200 : 303]);
      expect(held.left).toEqual(["written since"]);
      expect(held.bridge.health()).toMatchObject({ signedIn: false, bot: false });
      expect(readFileSync(join(t.dir, "zalo", "session.json"), "utf8")).toBe(what === "khoi-phuc" ? "this evening's" : "written since");
      expect(restarts).toBe(what === "khoi-phuc" ? 1 : 0);
    }
  });
});

describe("the commands beside the program that holds Zalo", () => {
  let dir: string;
  let err: string[];
  let out: string[];
  let shutdown: () => void;
  let account: FakeChannel;
  const clock: Clock = { now: () => new Date(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)), setTimer: (at, fn) => { const timer = setTimeout(fn, Math.max(0, at.getTime() - Date.now())); return () => clearTimeout(timer); } };
  const env = (over: Partial<CliEnv> = {}): CliEnv => ({
    out: (l) => void out.push(l), err: (l) => void err.push(l), root: dir, dataDir: dir, assetsRoot: devCoreFolder(), version: "0", clock, pack: echoPack, ai: new FakeAi(),
    fetchImpl: () => Promise.resolve(new Response(null, { headers: { date: new Date().toUTCString() } })),
    createHost: (m) => createHost(m, { warn: nothing }), createChannel: () => new FakeChannel({ clock }), adminClient: () => new FakeAdminClient(), adminPort: false,
    confirm: () => Promise.resolve(false), askSecret: () => Promise.resolve("matkhau-dai-123"), waitForShutdown: () => new Promise<void>((resolve) => (shutdown = resolve)), ...over,
  });
  const line = (): Channel & { stop(): void } => new RemoteZaloChannel({ socketPath: bridgeSocket(dir), clock, log: quiet, onQr: nothing });
  async function begin(): Promise<Held> {
    dir = mkdtempSync(join(tmpdir(), "z-"));
    closing.push(() => rmSync(dir, { recursive: true, force: true }));
    [err, out] = [[], []];
    account = new FakeChannel({ clock });
    for (const sub of ["zalo", "config"]) mkdirSync(join(dir, sub), { recursive: true });
    writeFileSync(join(dir, "zalo", "session.json"), "the saved one");
    writeFileSync(join(dir, "config", "machine.yaml"), "host: dev\n");
    writeFileSync(join(dir, "config", "admin-token"), "a".repeat(64)); // the computer's own mark: a backup made here brings the session back
    return hold(dir, account, clock);
  }
  const running = (): Promise<void> => until(() => out.some((l) => l.includes("đang chạy")));

  it("a bot that signs in itself has it leave the account first, and never starts beside a bot that is connected through it", async () => {
    const held = await begin();
    const other = line();
    await other.start(nothing);
    expect(await runCli(["start"], env())).toBe(3);
    expect(err).toEqual([ACCOUNT_HELD_VI]);
    expect(JSON.parse(readFileSync(join(dir, "health.json"), "utf8"))).toMatchObject({ phase: "failed", reasonVi: ACCOUNT_HELD_VI });
    expect(held.left).toEqual([]);
    other.stop();
    await until(() => !held.bridge.health().bot);
    const run = runCli(["start"], env());
    await running();
    expect(held.bridge.health().signedIn).toBe(false);
    shutdown();
    expect(await run).toBe(0);
  });

  it("no dry run signs in beside it", async () => {
    const held = await begin();
    const other = line();
    await other.start(nothing);
    other.stop();
    await until(() => !held.bridge.health().bot);
    expect(await runCli(["start", "--dry-run"], env())).toBe(3);
    await held.bridge.close();
    expect(await runCli(["start", "--dry-run"], env({ bridged: true }))).toBe(3);
    expect(err).toEqual([DRY_RUN_REFUSED_VI, DRY_RUN_REFUSED_VI]);
  });

  it("restore and the move have it leave the account", async () => {
    const held = await begin();
    const first = runCli(["start"], env({ bridged: true, createChannel: line }));
    await running();
    await until(() => held.signIns() === 1);
    shutdown();
    expect(await first).toBe(0);
    await until(() => !held.bridge.health().bot);
    expect(held.bridge.health().signedIn).toBe(true);
    expect(await runCli(["backup"], env())).toBe(0);
    const file = join(dir, "backups", readdirSync(join(dir, "backups"))[0] as string);
    expect(held.left).toEqual([]);
    writeFileSync(join(dir, "zalo", "session.json"), "written since");
    expect(await runCli(["restore", file, "--force"], env())).toBe(0);
    expect([held.left, readFileSync(join(dir, "zalo", "session.json"), "utf8")]).toEqual([["written since"], "the saved one"]);
    const again = line();
    await again.start(nothing);
    again.stop();
    await until(() => !held.bridge.health().bot && held.bridge.health().signedIn);
    expect(await runCli(["backup", "--for-move"], env())).toBe(0);
    expect([err, held.left.length, held.bridge.health().signedIn]).toEqual([[], 2, false]);
  });
});
