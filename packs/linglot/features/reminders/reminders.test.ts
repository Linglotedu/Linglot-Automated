import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, loadDefaultsYaml, vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, SessionCalendar } from "../../src/index.js";
import { remindersMigrations } from "./migrations.js";
import { REMINDERS_DEFAULTS } from "./settings.js";

const FEATURE = "reminders";
const CONTROL = "control";
const BQL = "bql-co-ha";
const MAIN = "g-chinh-b1-9";
const LINE = "Các em nhớ lịch học hôm nay nhé!";
const TUE = "B1.9-2026-12-22-2000";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

const classes = (t: TestBot) => new ClassStore({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
const calendar = (t: TestBot) => new SessionCalendar({ db: t.bot.services.db, clock: t.clock, classes: classes(t), emit: () => {} });

/** B1.9, a class long under way, with lessons on Tuesday and Friday at 20:00; nobody approves anything in the main group. */
async function start(o: { mode?: Mode; start?: Date; groups?: number } = {}): Promise<TestBot> {
  const t = (tb = await createTestBot({ pack: createLinglotPack(), start: o.start ?? vnDate(2026, 12, 22, 12, 0), enabled: [FEATURE, "control-room"], modes: { [FEATURE]: o.mode ?? "auto" }, heartbeatMs: 3_600_000 }));
  const d = t.bot.services.directory;
  d.grantRole(BQL, "bql");
  for (let i = 0; i < (o.groups ?? 1); i++) {
    const id = i === 0 ? MAIN : `${MAIN}-${i}`;
    d.upsertGroup({ zaloId: id, name: "B1.9 NHÓM CHÍNH", memberCount: 12 });
    d.classifyGroup(id, { kind: "main", classId: "B1.9", confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
  }
  classes(t).upsert("B1.9", { gvId: "gv-lan", startDate: "2026-09-01" }, "test");
  classes(t).setSlots("B1.9", [{ weekday: 2, start: "20:00", durationMin: 105 }, { weekday: 5, start: "20:00", durationMin: 105 }], "2026-09-01", "test");
  calendar(t).generate("B1.9", "2026-12-21", 14);
  return t;
}

const posts = (t: TestBot): string[] => t.channel.sentLog.filter((l) => l.message.threadId.startsWith(MAIN)).map((l) => l.message.text ?? "");
const state = (t: TestBot, sessionId: string): string | undefined =>
  (t.bot.services.db.prepare('SELECT state FROM f_reminders_steps WHERE "key" = ?').get(`soon:${sessionId}`) as { state: string } | undefined)?.state;
async function until(t: TestBot, d: number, h: number, m: number): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() - t.clock.now().getTime());
}

describe("the line before a lesson", () => {
  it("goes out 30 minutes before every lesson, unapproved, in the fixed words, once across a restart; nothing else all week", async () => {
    const t = await start();
    await until(t, 22, 19, 29);
    expect(posts(t)).toEqual([]);
    await until(t, 22, 19, 31);
    expect(posts(t)).toEqual([LINE]);
    await t.restart();
    await until(t, 28, 12, 0);
    expect(posts(t)).toEqual([LINE, LINE]);
    expect(t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM asks").get()).toEqual({ n: 0 });
  }, 60_000);

  it("a cancelled lesson and one in a break get none; a moved one is reminded at its new time", async () => {
    const t = await start();
    calendar(t).cancel(TUE, "nghỉ", "test");
    classes(t).setSlots("B1.9", [{ weekday: 5, start: "18:00", durationMin: 105 }], "2026-12-23", "test");
    calendar(t).generate("B1.9", "2026-12-22", 14);
    await until(t, 25, 17, 29);
    expect(posts(t)).toEqual([]);
    await until(t, 25, 22, 0);
    expect(posts(t)).toEqual([LINE]);
  }, 60_000);

  it("the bot was off until the lesson began: skipped, not sent late", async () => {
    const t = await start({ start: vnDate(2026, 12, 22, 19, 0) });
    await t.bot.stop();
    await t.clock.advance(65 * 60_000);
    await t.restart();
    await until(t, 22, 21, 0);
    expect(posts(t)).toEqual([]);
    expect(state(t, TUE)).toBe("skipped");
  });

  it("still queued when the lesson begins (sending was stopped): dropped", async () => {
    const t = await start({ start: vnDate(2026, 12, 22, 19, 0) });
    t.bot.services.settings.setOverride("outbox", "paused", true, "test", "test");
    await until(t, 22, 20, 5);
    t.bot.services.settings.clearOverride("outbox", "paused");
    await until(t, 22, 21, 0);
    expect(posts(t)).toEqual([]);
    expect(state(t, TUE)).toBe("skipped");
  });

  it("(shadow) a draft only; (confirm) the management is asked first", async () => {
    const t = await start({ mode: "shadow" });
    await until(t, 22, 21, 0);
    expect(posts(t)).toEqual([]);
    expect(t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE state = 'draft' AND thread_id = ?").get(MAIN)).toEqual({ n: 1 });
    await t.close();
    const t2 = await start({ mode: "confirm" });
    await until(t2, 22, 19, 32);
    expect(posts(t2)).toEqual([]);
    expect(t2.channel.sent.some((m) => m.threadId === CONTROL && (m.text ?? "").includes(LINE))).toBe(true);
    await t2.say(CONTROL, BQL, "duyệt");
    await t2.flush();
    expect(posts(t2)).toEqual([LINE]);
  }, 60_000);

  it("two main groups: nothing is posted and the management is alerted once", async () => {
    const t = await start({ groups: 2 });
    await until(t, 22, 21, 0);
    expect(posts(t)).toEqual([]);
    expect(t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM alerts WHERE key LIKE 'reminders-no-main:B1.9:%'").get()).toEqual({ n: 1 });
  });
});

describe("shape", () => {
  it("has its defaults in defaults.yaml and additive migrations on its own tables", () => {
    expect(loadDefaultsYaml(fileURLToPath(new URL("../../config/defaults.yaml", import.meta.url))).values[FEATURE]).toEqual(REMINDERS_DEFAULTS);
    for (const m of remindersMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});
