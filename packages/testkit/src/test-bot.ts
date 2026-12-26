import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadMachineConfig, vnDate, type Channel, type IncomingEvent, type MachineConfig, type Mode, type PackDef } from "@linglot/core";
import { createHost } from "@linglot/host";
import { compose, type Bot } from "@linglot/runtime";
import { echoPack } from "./echo-pack.js";

export { echoFeature, echoPack } from "./echo-pack.js";
export * from "./turns.js";
import { FakeAi } from "./fake-ai.js";
import { FakeChannel } from "./fake-channel.js";
import { FakeClock } from "./fake-clock.js";

export type TestBotOptions = {
  /** Default: Monday 2026-12-21 00:00, Vietnam time. */
  start?: Date;
  /** Default: the echo pack. */
  pack?: PackDef<unknown>;
  /** Pack features to load; default all. */
  enabled?: string[];
  /** Feature modes, set as the admin page would. Features not named keep their default. */
  modes?: Record<string, Mode>;
  /** Over the defaults: host "dev", control group "control", test group "test", test mode off. */
  machine?: Partial<MachineConfig>;
  /** Setting overrides applied after the first start, as "<scope>.<path>" (e.g. "outbox.dailyCap") to a value. */
  settings?: Record<string, unknown>;
  /** Internal threads read both languages (settings `language.control` and `language.staff`), for tests that check both texts. */
  bilingual?: boolean;
  /** Secrets stored on the (development) host before the bot starts, e.g. a made-up AI key so the hourly AI check runs. */
  secrets?: Record<string, string>;
  /** A secret read when it is needed and never written to the data folder (the command `talk`); undefined: the folder's own. */
  readSecret?: (name: string) => Promise<string | undefined>;
  /** What the bot's own web requests get. Default: an empty answer with the fake clock's date. */
  fetchImpl?: typeof fetch;
  /** Heartbeat interval. Default: the bot's own (30 s). A simulated week sets it longer: every beat writes a file. */
  heartbeatMs?: number;
  /** Folder with the core's `migrations/` and `templates/`. Default: packages/core of this checkout. */
  assetsRoot?: string;
  /** Posts to a class's main group go out as if the management had said "duyệt" at once: for tests about when a post is made. */
  approveMainPosts?: boolean;
  /** What each start of the bot gets in place of the pretended channel itself: a line to a program that holds it. */
  lineTo?: (channel: FakeChannel, clock: FakeClock) => Channel;
  /** Called with the new data folder before the bot is built (the command `talk` copies a database into it). */
  prepare?: (dir: string) => Promise<void>;
};

export type TestBot = {
  channel: FakeChannel;
  clock: FakeClock;
  ai: FakeAi;
  /** The running bot; a new one after `restart()`. */
  readonly bot: Bot;
  /** The data folder (its name has Vietnamese letters and spaces on purpose). */
  dir: string;
  /** Stops the bot and composes a new one on the same folder, channel and clock. */
  restart(): Promise<void>;
  /** Delivers a message and settles the pipeline. Replies are queued, not sent: call `flush()` or `run(ms)` to send them. */
  say(threadId: string, fromId: string, text: string, opts?: Partial<IncomingEvent>): Promise<void>;
  /** Moves the clock forward, running everything that falls due. */
  run(ms: number): Promise<void>;
  /**
   * Sends what is due: advances the clock by the longest single-send delay (jitter maximum plus thread spacing, as set)
   * until no queued message is due, then settles. Messages with a later `notBefore` stay queued.
   */
  flush(): Promise<void>;
  /** A person confirms every class group found by its name so far (kind and class as recognised), as "thêm nhóm lớp …" does. */
  confirmGroups(): void;
  /** Switches Vinh on again in every private and 1-1 group confirmed so far (they are on from the start), as groups he has read for long. */
  familiesOn(): void;
  /** Stops the bot and deletes the data folder. */
  close(): Promise<void>;
};

/** packages/core of this checkout. Resolved only when needed: a release bundle passes `assetsRoot` instead. */
const coreAssets = (): string => dirname(dirname(fileURLToPath(import.meta.resolve("@linglot/core"))));

/** A whole bot on fakes and a throwaway data folder, started and ready for `say()`. */
export async function createTestBot(o: TestBotOptions = {}): Promise<TestBot> {
  const dir = mkdtempSync(join(tmpdir(), "dữ liệu thử nghiệm-"));
  const clock = new FakeClock(o.start ?? vnDate(2026, 12, 21));
  const channel = new FakeChannel({ clock });
  const ai = new FakeAi();
  const pack = o.pack ?? echoPack;
  const machine = { host: "dev", controlGroupId: "control", testGroupId: "test", testMode: false, ...o.machine };
  mkdirSync(join(dir, "config"), { recursive: true });
  // JSON is YAML: no YAML writer is needed.
  writeFileSync(join(dir, "config", "machine.yaml"), JSON.stringify(machine));
  const fakeFetch = (() => Promise.resolve(new Response(null, { headers: { date: clock.now().toUTCString() } }))) as unknown as typeof fetch;

  const assetsRoot = o.assetsRoot ?? coreAssets();
  const hostOf = () => {
    const host = createHost(loadMachineConfig(dir), { warn: () => {} });
    const own = host.secrets.get.bind(host.secrets);
    if (o.readSecret) host.secrets.get = async (name) => (await o.readSecret?.(name)) ?? own(name);
    return host;
  };

  const build = async (): Promise<Bot> => {
    const bot = await compose({
      dataDir: dir, host: hostOf(), channel: o.lineTo?.(channel, clock) ?? channel, ai, clock, dryRun: false, pack,
      ...(o.enabled ? { enabled: o.enabled } : {}), assetsRoot, fetchImpl: o.fetchImpl ?? fakeFetch, random: () => 0.5,
      ...(o.heartbeatMs !== undefined ? { heartbeatMs: o.heartbeatMs } : {}),
      ...(o.settings?.["pipeline.burstWaitMs"] === undefined ? { burstWaitMs: 0 } : {}),
    });
    const { outbox, db } = bot.services;
    // A test's database need not survive a power cut: without waiting for the disk a simulated day runs several times faster.
    db.pragma("synchronous = OFF");
    if (o.approveMainPosts === true) outbox.onMainPost((m, opts) => !outbox.enqueue(m, { ...opts, cleared: "ask:test" }).dropped);
    return bot;
  };

  try {
    await o.prepare?.(dir);
    for (const [name, value] of Object.entries(o.secrets ?? {})) await hostOf().secrets.set(name, value);
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
  let current = await build();
  let closed = false;
  try {
    const s = current.services;
    for (const g of [machine.controlGroupId, machine.testGroupId]) {
      if (g !== undefined && s.directory.group(g) === null) s.directory.upsertGroup({ zaloId: g, name: g === machine.controlGroupId ? "Điều hành thử" : "Nhóm thử", memberCount: 2 });
    }
    for (const [feature, mode] of Object.entries(o.modes ?? {})) s.modes.set(feature, mode, { kind: "admin-page" }, "test bot");
    await current.start();
    for (const [key, value] of Object.entries({ ...(o.bilingual ? { "language.control": "vi+en", "language.staff": "vi+en" } : {}), ...o.settings })) {
      const dot = key.indexOf(".");
      if (dot < 1) throw new Error(`settings key "${key}" must be "<scope>.<path>"`);
      s.settings.setOverride(key.slice(0, dot), key.slice(dot + 1), value, "test bot", "test bot");
    }
  } catch (err) {
    await current.stop();
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }

  const settle = async (): Promise<void> => {
    await current.services.pipeline.idle();
    await clock.advance(0);
  };
  return {
    channel, clock, ai, dir,
    get bot() {
      return current;
    },
    async restart() {
      await current.stop();
      current = await build();
      await current.start();
    },
    async say(threadId, fromId, text, opts = {}) {
      channel.deliver({ threadId, senderId: fromId, text, ...opts });
      await settle();
    },
    async run(ms) {
      await settle();
      await clock.advance(ms);
    },
    async flush() {
      await settle();
      for (let i = 0; i < 200; i++) {
        const now = clock.now().toISOString();
        const due = current.services.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE state = 'queued' AND (not_before IS NULL OR not_before <= ?)").get(now) as { n: number };
        if (due.n === 0) break;
        const s = current.services.settings.effective<{ jitterMaxSeconds: number; threadSpacingSeconds: number }>("outbox");
        await clock.advance((s.jitterMaxSeconds + s.threadSpacingSeconds) * 1000);
      }
      await settle();
    },
    confirmGroups() {
      const d = current.services.directory;
      for (const g of d.activeGroups()) {
        if (g.confirmed || g.kind === "unknown" || g.kind === "control" || g.kind === "test") continue;
        d.classifyGroup(g.zaloId, { kind: g.kind, ...(g.classId !== undefined ? { classId: g.classId } : {}), ...(g.subjectId !== undefined ? { subjectId: g.subjectId } : {}), confidence: 1, evidence: { source: "person", detail: "test", at: clock.now() } });
      }
    },
    familiesOn() {
      const d = current.services.directory;
      current.services.db.prepare("UPDATE dir_groups SET created_at = ?").run(new Date(clock.now().getTime() - 60 * 86_400_000).toISOString());
      for (const g of d.activeGroups()) if ((g.kind === "private" || g.kind === "one_to_one") && g.confirmed) d.setVoice(g.zaloId, true, "test");
    },
    async close() {
      if (closed) return;
      closed = true;
      await current.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
