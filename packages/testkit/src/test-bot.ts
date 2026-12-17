import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadMachineConfig, vnDate, type IncomingEvent, type MachineConfig, type Mode, type PackDef } from "@linglot/core";
import { createHost } from "@linglot/host";
import { compose, FakeLauncherLink, type Bot } from "@linglot/runtime";
import { echoPack } from "./echo-pack.js";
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
  /** Delivers a message and waits until the bot has handled it (replies are then queued or sent). */
  say(threadId: string, fromId: string, text: string, opts?: Partial<IncomingEvent>): Promise<void>;
  /** Moves the clock forward, running everything that falls due. */
  run(ms: number): Promise<void>;
  /** Stops the bot and deletes the data folder. */
  close(): Promise<void>;
};

const CORE_ASSETS = dirname(dirname(fileURLToPath(import.meta.resolve("@linglot/core"))));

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

  const build = (): Promise<Bot> =>
    compose({
      dataDir: dir, root: dir, host: createHost(loadMachineConfig(dir), dir, { warn: () => {} }), channel, ai, clock, dryRun: false, pack,
      ...(o.enabled ? { enabled: o.enabled } : {}), assetsRoot: CORE_ASSETS, fetchImpl: fakeFetch, launcher: new FakeLauncherLink(false), random: () => 0.5,
    });

  let current = await build();
  let closed = false;
  try {
    const s = current.services;
    for (const g of [machine.controlGroupId, machine.testGroupId]) {
      if (g !== undefined) s.directory.upsertGroup({ zaloId: g, name: g === machine.controlGroupId ? "Điều hành thử" : "Nhóm thử", memberCount: 2 });
    }
    for (const [feature, mode] of Object.entries(o.modes ?? {})) s.modes.set(feature, mode, { kind: "admin-page" }, "test bot");
    await current.start();
    for (const [key, value] of Object.entries(o.settings ?? {})) {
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
    async close() {
      if (closed) return;
      closed = true;
      await current.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
