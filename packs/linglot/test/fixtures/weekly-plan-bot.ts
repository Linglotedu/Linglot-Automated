import { vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, SessionCalendar, type Slot } from "../../src/index.js";
import { FakeSheets } from "./fake-sheets.js";
import { sandboxSheet } from "./sandbox-sheet.js";

export const FEATURE = "weekly-plan";
export const GV = "gv-thay-son";
export const GV2 = "gv-co-lan";
export const MAIN = "g-chinh-b2-2";
export const MAIN2 = "g-chinh-b1-7";
/** The coming week of the tests: Monday 28/12/2026 to Sunday 3/1/2027. */
export const WEEK = "2026-W53";

export const classes = (t: TestBot) => new ClassStore({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
export const calendar = (t: TestBot) => new SessionCalendar({ db: t.bot.services.db, clock: t.clock, classes: classes(t), emit: () => {} });

export function group(t: TestBot, zaloId: string, name: string, classId: string): void {
  const d = t.bot.services.directory;
  d.upsertGroup({ zaloId, name, memberCount: 20 });
  d.classifyGroup(zaloId, { kind: "main", classId, confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
}

export type Options = { mode?: Mode; start?: Date; noGv?: boolean; sunday?: boolean; twoClassesOfGv?: boolean; noMain?: boolean; sheet?: boolean };

/** The made-up class spreadsheet of B2.2 (with `sheet: true`). */
export const SHEET = "sheet-b2-2";
const sheets = new WeakMap<TestBot, FakeSheets>();
export const fakeSheets = (t: TestBot): FakeSheets => {
  const f = sheets.get(t);
  if (!f) throw new Error("start the bot with sheet: true");
  return f;
};

/**
 * B2.2 on Monday 20:00 for 105 minutes (GV "thầy Sơn"); with `sunday`, B1.7 on Sunday 19:00 for 90 minutes (GV "cô Lan",
 * or the same GV as B2.2 with `twoClassesOfGv`). The clock starts on Thursday 24/12/2026 at 19:00.
 */
export async function startWeeklyPlan(o: Options = {}): Promise<TestBot> {
  const fake = o.sheet ? new FakeSheets({ [SHEET]: sandboxSheet("B2.2") }) : undefined;
  const t = await createTestBot({
    bilingual: true,
    approveMainPosts: true,
    pack: createLinglotPack(fake ? { sheets: fake } : {}),
    start: o.start ?? vnDate(2026, 12, 24, 19, 0),
    enabled: [FEATURE, "classes-timetable"],
    modes: { [FEATURE]: o.mode ?? "confirm" },
    heartbeatMs: 3_600_000,
  });
  t.bot.services.settings.setOverride("classes-timetable", "writePeopleTabs", true, "test", "test");
  if (fake) sheets.set(t, fake);
  const c = classes(t);
  const slots: Slot[] = [{ weekday: 1, start: "20:00", durationMin: 105 }];
  c.upsert("B2.2", { ...(o.noGv ? {} : { gvId: GV }), ...(o.sheet ? { sheetId: SHEET } : {}), startDate: "2026-12-01" }, "test");
  c.setSlots("B2.2", slots, "2026-11-02", "test");
  calendar(t).generate("B2.2", "2026-12-21", 14);
  if (!o.noMain) group(t, MAIN, "Lớp B2.2 - Thầy Sơn", "B2.2");
  if (o.sunday) {
    c.upsert("B1.7", { gvId: o.twoClassesOfGv ? GV : GV2, startDate: "2026-12-01" }, "test");
    c.setSlots("B1.7", [{ weekday: 7, start: "19:00", durationMin: 90 }], "2026-11-02", "test");
    calendar(t).generate("B1.7", "2026-12-21", 14);
    group(t, MAIN2, "Lớp B1.7 - Cô Lan", "B1.7");
  }
  return t;
}

export const db = (t: TestBot): TestBot["bot"]["services"]["db"] => t.bot.services.db;
export const sentTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
export const toGv = (t: TestBot, text: string, gv = GV): string[] => sentTo(t, gv).filter((x) => x.includes(text));
export const asking = (t: TestBot): string[] => toGv(t, "có bài bổ trợ không");
export const approvals = (t: TestBot, gv = GV): string[] => toGv(t, "soạn kế hoạch tuần 28/12", gv);
/** The material stored, in order: "text:…" / "photo:ref" / "file:ref". */
export const material = (t: TestBot, classId = "B2.2"): string[] =>
  (db(t).prepare("SELECT kind, text, media_ref FROM f_weekly_plan_material WHERE class_id = ? AND iso_week = ? ORDER BY seq").all(classId, WEEK) as { kind: string; text: string | null; media_ref: string | null }[]).map(
    (r) => `${r.kind}:${r.media_ref ?? r.text ?? ""}`,
  );
export const draftsTo = (t: TestBot, thread: string): string[] =>
  (db(t).prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND thread_id = ? ORDER BY rowid").all(thread) as { message_json: string }[]).map((r) => (JSON.parse(r.message_json) as { text?: string }).text ?? "");
export const askRows = (t: TestBot): number => (db(t).prepare("SELECT COUNT(*) AS n FROM asks").get() as { n: number }).n;

/** A person writes to the bot in a direct message. */
export const dm = (t: TestBot, from: string, text: string, attachments: { kind: "photo" | "file"; refId: string; name?: string }[] = []) => t.say(from, from, text, { threadKind: "user", attachments });
export const photo = (n: number) => ({ kind: "photo" as const, refId: `photo-${n}` });

/** Moves the clock to a Vietnam time (day and month of 2026 or, for January, 2027), sending what falls due. */
export async function until(t: TestBot, d: number, h: number, m: number, mo = 12): Promise<void> {
  const target = vnDate(mo === 12 ? 2026 : 2027, mo, d, h, m).getTime();
  await t.run(target - t.clock.now().getTime());
  await t.flush();
}
