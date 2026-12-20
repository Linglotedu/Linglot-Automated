import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, loadDefaultsYaml, vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, SessionCalendar, type Slot } from "../../src/index.js";
import { teacherWatchMigrations } from "./migrations.js";
import { WATCH_DEFAULTS } from "./settings.js";

const FEATURE = "teacher-watch";
const GV = "gv-thay-son";
const TA = "ta-chi-vy";
const PARENT = "ph-nguyen-an";
const MAIN = "g-chinh-b2-2";
const OLD_MAIN = "g-chinh-b2-2-cu";
const SESSION = "B2.2-2026-12-21-1800";
const LINK = "https://us02web.zoom.us/j/81234567890?pwd=abcDEF";
const FIXED = "https://zoom.us/j/1112223334";
const MIN = 60_000;

/** Monday 21 December 2026, 17:00 in Vietnam: one hour before B2.2's 18:00 lesson. */
const FIVE_PM = vnDate(2026, 12, 21, 17, 0);

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type Options = { mode?: Mode; ta?: string; twoMainGroups?: boolean; fixedLink?: boolean; start?: Date };

const classes = (t: TestBot) => new ClassStore({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
const calendar = (t: TestBot) => new SessionCalendar({ db: t.bot.services.db, clock: t.clock, classes: classes(t), emit: () => {} });

function group(t: TestBot, zaloId: string, name: string, classId: string): void {
  const d = t.bot.services.directory;
  d.upsertGroup({ zaloId, name, memberCount: 20 });
  d.classifyGroup(zaloId, { kind: "main", classId, confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
}

/** B2.2 on Monday and Wednesday at 18:00 for 90 minutes, GV "thầy Sơn"; B1.7 on Monday 20:00 with no link in this file. */
async function start(o: Options = {}): Promise<TestBot> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: o.start ?? FIVE_PM,
    enabled: [FEATURE],
    approveMainPosts: true,
    modes: { [FEATURE]: o.mode ?? "auto" },
    heartbeatMs: 3_600_000,
  });
  const t = tb;
  const c = classes(t);
  const slots: Slot[] = [{ weekday: 1, start: "18:00", durationMin: 90 }, { weekday: 3, start: "18:00", durationMin: 90 }];
  c.upsert("B2.2", { gvId: GV, startDate: "2026-12-01", ...(o.ta ? { ta: o.ta } : {}), ...(o.fixedLink ? { zoomLink: FIXED } : {}) }, "test");
  c.setSlots("B2.2", slots, "2026-11-02", "test");
  calendar(t).generate("B2.2", "2026-12-21", 14);
  group(t, MAIN, "Lớp B2.2 - Thầy Sơn", "B2.2");
  if (o.twoMainGroups) group(t, OLD_MAIN, "Lớp B2.2 (cũ)", "B2.2");
  if (o.fixedLink) t.bot.services.settings.setOverride(FEATURE, "postFixedLinkAtT5", true, "test", "test", "B2.2");
  return t;
}

const db = (t: TestBot) => t.bot.services.db;
const sentTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const nudges = (t: TestBot): string[] => sentTo(t, GV).filter((x) => x.includes("link phòng học"));
const alertCount = (t: TestBot, sessionId = SESSION): number =>
  (db(t).prepare("SELECT COALESCE(SUM(repeat_count), 0) AS n FROM alerts WHERE key = ?").get(`link-missing:${sessionId}`) as { n: number }).n;
const alertDetail = (t: TestBot, sessionId = SESSION): string =>
  (db(t).prepare("SELECT detail_vi FROM alerts WHERE key = ?").get(`link-missing:${sessionId}`) as { detail_vi: string } | undefined)?.detail_vi ?? "";
type LapseRow = { person_id: string; rule: string; subject_key: string; covered_by_bot: number; shadow: number; evidence: string };
const lapses = (t: TestBot): LapseRow[] => db(t).prepare("SELECT person_id, rule, subject_key, covered_by_bot, shadow, evidence FROM p_linglot_lapses ORDER BY observed_at").all() as LapseRow[];
const RULE = "Điều 22: Gửi link Zoom muộn; Quy trình giáo viên 1";

/** Moves the clock to a Vietnam time on 21/12, sending what falls due. */
async function until(t: TestBot, h: number, m: number): Promise<void> {
  const target = vnDate(2026, 12, 21, h, m).getTime();
  await t.run(target - t.clock.now().getTime());
  await t.flush();
}

describe("teacher-watch: the Zoom link (GV-1)", () => {
  it("a link from the GV at T−20 means no DM, no alert and no lapse, and records when it was seen", async () => {
    const t = await start();
    const seen: unknown[] = [];
    (t.bot.services.events as unknown as { on(n: string, f: (e: unknown) => void): void }).on("zoom.link.seen", (e) => void seen.push(e));
    await until(t, 17, 40);
    await t.say(MAIN, GV, `Link Zoom buổi tối nay: ${LINK}`);
    await until(t, 18, 40);
    expect(nudges(t)).toEqual([]);
    expect(alertCount(t)).toBe(0);
    expect(lapses(t)).toEqual([]);
    expect(calendar(t).get(SESSION)?.zoomLinkAt).toEqual(vnDate(2026, 12, 21, 17, 40));
    expect(db(t).prepare('SELECT session_id, "by" FROM f_teacher_watch_links').all()).toEqual([{ session_id: SESSION, by: GV }]);
    expect(seen).toEqual([{ sessionId: SESSION, classId: "B2.2", by: GV, at: vnDate(2026, 12, 21, 17, 40), groupId: MAIN }]);
  });

  it("a Google Meet room counts like a Zoom link: no DM, no alert", async () => {
    const t = await start();
    await until(t, 17, 40);
    await t.say(MAIN, GV, "Link phòng học tối nay: https://meet.google.com/abc-defg-hij");
    await until(t, 18, 40);
    expect(nudges(t)).toEqual([]);
    expect(alertCount(t)).toBe(0);
    expect(calendar(t).get(SESSION)?.zoomLinkAt).toEqual(vnDate(2026, 12, 21, 17, 40));
  });

  it("a link from the class's human TA at T−10 counts: the T−15 DM went out, no alert at T−5", async () => {
    const t = await start({ ta: TA });
    await until(t, 17, 50);
    await t.say(MAIN, TA, `Các em vào lớp nhé ${LINK}`);
    await until(t, 18, 40);
    expect(nudges(t)).toHaveLength(1);
    expect(alertCount(t)).toBe(0);
    expect(lapses(t)).toEqual([]);
  });

  for (const mode of ["auto", "confirm"] as const) {
    it(`(${mode}) no link: one DM at T−15 and one alert at T−5, each once across a restart at T−14 (RF-1)`, async () => {
      const t = await start({ mode });
      await until(t, 17, 44);
      expect(nudges(t)).toEqual([]);
      await until(t, 17, 45);
      expect(nudges(t)).toHaveLength(1);
      expect(nudges(t)[0]).toContain("B2.2");
      expect(nudges(t)[0]).toContain("18:00");
      await until(t, 17, 46);
      await t.restart();
      await until(t, 17, 54);
      expect(alertCount(t)).toBe(0);
      await until(t, 17, 55);
      expect(alertCount(t)).toBe(1);
      expect(alertDetail(t)).toContain("B2.2");
      await t.restart();
      await until(t, 18, 40);
      expect(nudges(t)).toHaveLength(1);
      expect(alertCount(t)).toBe(1);
      expect(sentTo(t, MAIN)).toEqual([]);
      expect(lapses(t)).toEqual([]);
    });
  }

  it("a session cancelled at T−16 gets nothing at all (RF-2)", async () => {
    const t = await start();
    await until(t, 17, 44);
    expect(calendar(t).cancel(SESSION, "GV ốm", "bql-lan")).toBe(true);
    await until(t, 18, 40);
    expect(nudges(t)).toEqual([]);
    expect(alertCount(t)).toBe(0);
    expect(lapses(t)).toEqual([]);
    expect(db(t).prepare("SELECT COUNT(*) AS n FROM f_teacher_watch_steps").get()).toEqual({ n: 0 });
  });

  it("a session moved after its old T−15 passed: the new time is watched, the old time gets nothing more (RF-2)", async () => {
    const t = await start();
    await until(t, 17, 46);
    expect(nudges(t)).toHaveLength(1);
    classes(t).setSlots("B2.2", [{ weekday: 1, start: "19:00", durationMin: 90 }, { weekday: 3, start: "18:00", durationMin: 90 }], "2026-12-21", "test");
    calendar(t).generate("B2.2", "2026-12-21", 14);
    expect(calendar(t).get(SESSION)?.status).toBe("superseded");
    await until(t, 18, 40);
    expect(alertCount(t)).toBe(0);
    expect(nudges(t)).toHaveLength(1);
    await until(t, 18, 45);
    expect(nudges(t)).toHaveLength(2);
    expect(nudges(t)[1]).toContain("19:00");
    await until(t, 18, 55);
    expect(alertCount(t, "B2.2-2026-12-21-1900")).toBe(1);
    expect(alertCount(t)).toBe(0);
  });

  it("ignores a Zoom link from a parent", async () => {
    const t = await start();
    await until(t, 17, 40);
    await t.say(MAIN, PARENT, `Con vào bằng link này được không ạ ${LINK}`);
    await until(t, 18, 0);
    expect(calendar(t).get(SESSION)?.zoomLinkAt).toBeUndefined();
    expect(nudges(t)).toHaveLength(1);
    expect(alertCount(t)).toBe(1);
  });

  it("(shadow) a link at T−3 is a lapse fact marked shadow; the DM is only a draft and no alert is raised", async () => {
    const t = await start({ mode: "shadow" });
    await until(t, 17, 57);
    await t.say(MAIN, GV, LINK);
    await until(t, 18, 40);
    expect(nudges(t)).toEqual([]);
    const drafts = db(t).prepare("SELECT thread_id, message_json FROM outbox WHERE state = 'draft' AND feature = ?").all(FEATURE) as { thread_id: string; message_json: string }[];
    expect(drafts.map((d) => d.thread_id)).toEqual([GV]);
    expect(drafts[0]?.message_json).toContain("link phòng học");
    expect(alertCount(t)).toBe(0);
    expect(lapses(t)).toEqual([{ person_id: GV, rule: RULE, subject_key: SESSION, covered_by_bot: 0, shadow: 1, evidence: expect.stringContaining("17:57") as string }]);
  });

  it("(auto) a link at T−3 is a lapse fact for the GV, not marked shadow", async () => {
    const t = await start();
    await until(t, 17, 57);
    await t.say(MAIN, GV, LINK);
    await until(t, 18, 40);
    expect(lapses(t).map((l) => [l.person_id, l.shadow, l.covered_by_bot])).toEqual([[GV, 0, 0]]);
  });

  it("with postFixedLinkAtT5 and a class link, posts the link once at T−5 and records the fact as covered by the bot", async () => {
    const t = await start({ fixedLink: true });
    await until(t, 17, 55);
    await t.restart();
    await until(t, 18, 40);
    const posts = sentTo(t, MAIN).filter((x) => x.includes(FIXED));
    expect(posts).toHaveLength(1);
    expect(alertCount(t)).toBe(1);
    expect(alertDetail(t)).toContain("link cố định");
    expect(lapses(t).map((l) => [l.person_id, l.rule, l.covered_by_bot, l.shadow])).toEqual([[GV, RULE, 1, 0]]);
    // The GV's link coming later adds no second fact.
    await t.say(MAIN, GV, LINK);
    expect(lapses(t)).toHaveLength(1);
  });

  it("a class with two main groups: the alert says so and nothing is posted (RF-3)", async () => {
    const t = await start({ fixedLink: true, twoMainGroups: true });
    await until(t, 18, 40);
    expect(sentTo(t, MAIN)).toEqual([]);
    expect(sentTo(t, OLD_MAIN)).toEqual([]);
    expect(alertCount(t)).toBe(1);
    expect(alertDetail(t)).toContain("2 nhóm chính");
    expect(lapses(t)).toEqual([]);
  });

  it("(off) does nothing", async () => {
    const t = await start({ mode: "off" });
    await until(t, 17, 57);
    await t.say(MAIN, GV, LINK);
    await until(t, 18, 40);
    expect(nudges(t)).toEqual([]);
    expect(alertCount(t)).toBe(0);
    expect(lapses(t)).toEqual([]);
  });

  it("a simulated week: one DM and one alert per lesson without a link, none for lessons with one", async () => {
    const t = await start({ start: vnDate(2026, 12, 21, 12, 0) });
    // Monday's lesson gets its link on time; Wednesday's does not.
    await until(t, 17, 30);
    await t.say(MAIN, GV, LINK);
    await t.run(7 * 24 * 60 * MIN - (t.clock.now().getTime() - vnDate(2026, 12, 21, 12, 0).getTime()));
    await t.flush();
    expect(nudges(t)).toHaveLength(1);
    expect(alertCount(t)).toBe(0);
    expect(alertCount(t, "B2.2-2026-12-23-1800")).toBe(1);
    // No lesson report came either: those facts are report.test.ts's; no link fact.
    expect(lapses(t).filter((l) => l.rule === RULE)).toEqual([]);
  }, 120_000);
});

describe("teacher-watch: shape", () => {
  it("has its defaults in defaults.yaml", () => {
    const yaml = loadDefaultsYaml(fileURLToPath(new URL("../../config/defaults.yaml", import.meta.url)));
    expect(yaml.values[FEATURE]).toEqual(WATCH_DEFAULTS);
    expect(WATCH_DEFAULTS).toEqual({ linkNudgeBeforeMin: 15, linkAlertBeforeMin: 5, postFixedLinkAtT5: false, reportNudgeAfterMin: 120, reportLateAfterMin: 180, sheetCheckAt: "08:00" });
  });

  it("has additive migrations on its own tables", () => {
    for (const m of teacherWatchMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});
