import { biText, isoWeekVn, UNSEEN, vnDate, vnParts, type Bi, type FeatureCtx, type FeatureDb, type Mode } from "@linglot/core";
import { z } from "zod";
import { givenName, listBi, msgOf } from "../../src/common.js";
import { zClassId } from "../../src/class-id.js";
import { addDays } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { bestOf, blanksOf, changesOf, childOf, completeCount, namesOf, stillFrom, zTable, type StatKind, type StatsTable } from "../../src/domain/stats-table.js";
import { StepLedger } from "../../src/domain/steps.js";
import { parseHm } from "../../src/domain/text.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import { statsLabel, type StatsWritten } from "../../src/sheets/stats-tab.js";
import { drawTable, keepWord, loadTable, modelOf, SHOWN, spanOf, writeTable } from "../../src/stats.js";
import type { TableModel } from "../../src/media/table-image.js";
import { addressOf, calmNow, teachersOff, teachersQuiet, tellTeachers, type TellTeachers } from "../../src/teachers.js";
import { pickBest } from "./notebook.js";
import type { WeeklyStatsSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "weekly-stats";
export const POST_ACTION = "stats.post";
/** The rule a teacher breaks with work left unmarked when the table is due. */
const STATS_RULE = "Điều 19 b";

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A step missed in the last day and a half is still recorded as skipped; older ones are not looked at. */
const SKIP_LOOKBACK_MS = 36 * HOUR;
/** While a table waits for marks, its data is put together again this often; a new mark is seen at once. */
const LOOK_MS = 5 * MIN;

export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
export const settingsOf = (ctx: Ctx, classId: string): WeeklyStatsSettings => ctx.settings.get<WeeklyStatsSettings>(classId);
/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_weekly_stats_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

/** The idempotency key of a main-group post begins with this: then the class, the week and the version. */
export const POST_KEY_PREFIX = `${FEATURE_ID}:stats:`;

// --- time ----------------------------------------------------------------------------------------------------------------

const pad = (n: number): string => String(n).padStart(2, "0");

/** The Vietnam instant of `hm` on `date` (yyyy-mm-dd). */
export function atTime(date: string, hm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}
export const hhmm = (d: Date): string => `${pad(vnParts(d).hh)}:${pad(vnParts(d).mm)}`;

/** The week whose stats are made in the week of `now`: the one before it. */
export const statsWeekAt = (now: Date): string => isoWeekVn(new Date(now.getTime() - 7 * DAY));
/** The week whose table people post, or say is posted, at `at`: from Sunday noon on the one that ends that evening. */
export const weekPostedAt = (at: Date): string => (vnParts(at).weekday === 7 && vnParts(at).hh >= 12 ? isoWeekVn(at) : statsWeekAt(at));
/** The Monday (yyyy-mm-dd) after the ISO week `week`: the day its stats are made, approved and posted. */
export const statsDay = (week: string): string => addDays(mondayOfIsoWeek(week), 7);

/**
 * The Monday times of the stats of `week`. `until`: an approval no longer posts them. `end`: the teachers are not asked for the
 * table any more, because the next provisional one is due that day (Friday).
 */
export function statsTimes(set: WeeklyStatsSettings, week: string): { draftAt: Date; postAt: Date; until: Date; end: Date } {
  const day = statsDay(week);
  const draftAt = atTime(day, set.draftAt);
  const postAt = new Date(Math.max(atTime(day, set.postAt).getTime(), draftAt.getTime() + MIN));
  const until = new Date(Math.max(atTime(day, set.until).getTime(), postAt.getTime() + MIN));
  return { draftAt, postAt, until, end: atTime(addDays(day, 4), "00:00") };
}

/** The Sunday instant the week closes (setting `weekClosesAt`). */
export const closesAt = (set: WeeklyStatsSettings, week: string): Date => atTime(addDays(mondayOfIsoWeek(week), 6), set.weekClosesAt);

// --- versions of a table ---------------------------------------------------------------------------------------------------

/** One version of a class's table as it is put to the approvers: what they see is what is posted. */
const statsArgs = z.object({
  classId: zClassId,
  isoWeek: z.string().regex(/^\d{4}-W\d{2}$/u),
  table: zTable,
  /** The notebook shown to the class, with its picture on this machine. */
  best: z.object({ studentId: z.string(), name: z.string(), kind: z.enum(["notebook", "workbook_fix", "writing_fix"]), path: z.string() }).optional(),
  /** Students an approver asked not to praise by name. */
  mute: z.array(z.string()).default([]),
});
export type StatsArgs = z.infer<typeof statsArgs>;

/** `unseen`: he posted it and Zalo showed it to nobody, so it is the teachers' to post. */
type RoundStatus = "drafting" | "approved" | "posted" | "unseen" | "skipped";
export type Round = { round: number; askId?: string; askCode?: string; askedAt?: Date; /** When this version was shown. */ at: Date; args: StatsArgs; status: RoundStatus; approvedBy?: string; postedAt?: Date };

type RoundRow = { round: number; ask_id: string | null; ask_code: string | null; asked_at: string | null; at: string; args_json: string; status: string; approved_by: string | null; posted_at: string | null };

/** Whether Zalo showed the table he posted last for this week to nobody. */
function wentUnseen(ctx: Pick<Ctx, "db">, classId: string, week: string): boolean {
  const key = `${POST_KEY_PREFIX}${classId}:${week}`;
  const last = ctx.db.prepare("SELECT reason FROM outbox WHERE feature = ? AND (part_group = ? OR part_group LIKE ?) AND part_index = 0 AND state <> 'draft' ORDER BY seq DESC LIMIT 1").get(FEATURE_ID, key, `${key}:%`) as { reason: string | null } | undefined;
  return last?.reason === UNSEEN;
}

/** The class's table of the week as it stands; undefined when none was made (or it was made by a version that kept it another way). */
export function roundOf(ctx: Pick<Ctx, "db">, classId: string, week: string): Round | undefined {
  const r = ctx.db.prepare("SELECT * FROM f_weekly_stats_rounds WHERE class_id = ? AND iso_week = ?").get(classId, week) as RoundRow | undefined;
  const args = r ? statsArgs.safeParse(JSON.parse(r.args_json)) : undefined;
  if (!r || args?.success !== true) return undefined;
  return {
    round: r.round,
    ...(r.ask_id === null ? {} : { askId: r.ask_id }),
    ...(r.ask_code === null ? {} : { askCode: r.ask_code }),
    ...(r.asked_at === null ? {} : { askedAt: new Date(r.asked_at) }),
    at: new Date(r.at),
    args: args.data,
    status: r.status === "posted" && wentUnseen(ctx, classId, week) ? "unseen" : (r.status as RoundStatus),
    ...(r.approved_by === null ? {} : { approvedBy: r.approved_by }),
    ...(r.posted_at === null ? {} : { postedAt: new Date(r.posted_at) }),
  };
}

/** A staff member of the class posted the week's stats in the main group themselves: who, else undefined. */
export function byPersonOf(ctx: Pick<Ctx, "db">, classId: string, week: string): string | undefined {
  const r = ctx.db.prepare('SELECT "by" FROM f_weekly_stats_by_person WHERE class_id = ? AND iso_week = ?').get(classId, week) as { by: string } | undefined;
  return r?.by;
}

/**
 * A person posted the week's table: Vinh posts none, asks the teachers for nothing more, and families may hear of the marks. The
 * management is told when a table of his own was waiting, so a post misread as the table never loses the week silently.
 */
export function markByPerson(ctx: Ctx, classId: string, week: string, by: string, at: Date, name: string): void {
  const added = ctx.db.prepare('INSERT INTO f_weekly_stats_by_person (class_id, iso_week, "by", at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING').run(classId, week, by, at.toISOString()).changes;
  if (added === 0) return;
  closeTasks(ctx, classId, week);
  if (modeOf(ctx, classId) !== "shadow") ctx.pack.emit("stats.posted", { classId, isoWeek: week, by, at });
  const round = roundOf(ctx, classId, week);
  if (round?.askedAt === undefined || (round.status !== "drafting" && round.status !== "approved")) return;
  ctx.pack.alert({
    level: "warn",
    key: `stats-by-person:${classId}:${week}`,
    titleVi: `Thống kê tuần của lớp ${classId} được coi là ${name} đã đăng`,
    detailVi: `${name} đăng một bảng thống kê trên nhóm chính lớp ${classId}, nên Vinh không đăng bản của mình. Nếu đó không phải bảng thống kê tuần, nhờ thầy cô đăng bảng giúp.`,
    titleEn: `The weekly stats of class ${classId} are treated as posted by ${name}`,
    detailEn: `${name} posted a results table in the main group of class ${classId}, so Vinh does not post his own. If it was not the week's table, please ask the teachers to post it.`,
  });
}

// --- what is written ----------------------------------------------------------------------------------------------------------

/** The words under the table in the main group: how the class did, the best students, the best notebook. Nothing critical about a child. */
export function commentOf(ctx: Pick<Ctx, "templates" | "pack">, a: StatsArgs): Bi {
  const group = ctx.pack.classes.isGroup(a.classId);
  const full = completeCount(a.table);
  const total = a.table.rows.length;
  const best = bestOf(a.table, a.mute).map((b) => `${b.name} (${b.what})`).join(", ");
  return ctx.templates.both("post", {
    classId: a.classId, ...spanOf(a.isoWeek),
    all: group && full === total, some: group && full > 0 && full < total, full, total,
    many: group,
    hasBest: group && best !== "", best,
    hasBook: group && a.best !== undefined, bookOf: a.best?.name ?? "", book: a.best === undefined ? "" : namesOf([a.best.kind]),
  });
}

const headingOf = (classId: string, week: string): { title: string; subtitle: string } => {
  const { from, to } = spanOf(week);
  return { title: `Thống kê bài tập lớp ${classId}`, subtitle: `Tuần ${from} - ${to}` };
};
const drawn = (ctx: Ctx, classId: string, week: string, table: StatsTable, name: string): Promise<string> => drawTable(ctx, table, { classId, week, name, ...headingOf(classId, week) });

/** The pictures of a version: the drawn table, then the best notebook's. */
const imagesOf = async (ctx: Ctx, a: StatsArgs): Promise<string[]> => [await drawn(ctx, a.classId, a.isoWeek, a.table, "tuan"), ...(a.best ? [a.best.path] : [])];

/** The table as a Word file: it goes with the picture to teachers and management. The families get the picture alone. */
const wordOf = (ctx: Ctx, classId: string, week: string, table: StatsTable): Promise<string> => keepWord(ctx, `Thong-ke-bai-tap-${classId}`, week, [modelOf(table, headingOf(classId, week))]);

/** A class's table for the staff who ask for it, what was corrected in the one shown before on top: drawn, and as a page of a Word file. */
export function shownNow(ctx: Ctx, classId: string, week: string, figures: StatsTable): { table: StatsTable; picture: () => Promise<string>; page: TableModel } {
  const round = roundOf(ctx, classId, week);
  const table = round ? withCorrections(figures, round.args.table) : figures;
  return { table, picture: () => drawn(ctx, classId, week, table, SHOWN), page: modelOf(table, headingOf(classId, week)) };
}

/** Writes to the class's teachers; with nobody to write to, the operations group is told once. */
function tell(ctx: Ctx, week: string, o: TellTeachers): boolean {
  const told = tellTeachers(ctx, o);
  if (!told.ok) {
    ctx.pack.askOperations({
      key: `${FEATURE_ID}:nobody:${o.classId}:${week}`, feature: FEATURE_ID, classId: o.classId,
      text: { vi: `Lớp ${o.classId} có việc thống kê cần nhắc giáo viên mà {{me}} chưa biết nhắn ai ạ. ${told.reason.vi}`, en: `I need to write to the teachers of ${o.classId} about its stats and do not know whom. ${told.reason.en}` },
    });
  }
  return told.ok;
}

// --- tasks of the teachers ------------------------------------------------------------------------------------------------------

type TaskKind = "unmarked" | "hourly" | "approve" | "post";
const taskKey = (what: TaskKind, classId: string, week: string): string => `${FEATURE_ID}:${what}:${classId}:${week}`;

/** The requests about a class's table of the week are done (all of them, or of some kinds). */
export function closeTasks(ctx: Ctx, classId: string, week: string, kinds: TaskKind[] = ["unmarked", "hourly", "approve", "post"]): void {
  for (const t of ctx.pack.teacherTasks.openTasks(classId)) {
    if (kinds.some((k) => t.key.startsWith(taskKey(k, classId, week)))) ctx.pack.teacherTasks.done(t.key);
  }
}

// --- showing a table before it is posted --------------------------------------------------------------------------------------------

/** Whether the question a table was shown with is still open, or was answered "không". */
const askIs = (ctx: Ctx, askId: string | undefined, state: "open" | "rejected"): boolean => askId !== undefined && ctx.db.prepare("SELECT 1 FROM asks WHERE id = ? AND state = ?").get(askId, state) !== undefined;

/**
 * Shows a version of the table in the class's teacher group and the operations group before it is posted: the picture and the Word file, then
 * the question with the words that go under it. One question stays open per class and week; a later version is shown under the same
 * code, and an approval is for the version shown last. In shadow everything is a draft and nobody is asked.
 */
export async function propose(ctx: Ctx, a: StatsArgs, changes: Bi[] = []): Promise<void> {
  const now = ctx.clock.now();
  const mode = modeOf(ctx, a.classId);
  const before = roundOf(ctx, a.classId, a.isoWeek);
  const round = (before?.round ?? 0) + 1;
  const images = await imagesOf(ctx, a);
  const files = [await wordOf(ctx, a.classId, a.isoWeek, a.table)];
  ctx.db
    .prepare(
      `INSERT INTO f_weekly_stats_rounds (class_id, iso_week, round, nonce, args_json, at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (class_id, iso_week) DO UPDATE SET round = excluded.round, nonce = excluded.nonce, args_json = excluded.args_json, at = excluded.at, status = 'drafting', approved_by = NULL`,
    )
    .run(a.classId, a.isoWeek, round, String(round), JSON.stringify(a), now.toISOString());

  const cls = ctx.pack.classes.get(a.classId);
  const teachers = ctx.pack.classes.teacherGroupOf(a.classId);
  const control = ctx.pack.pinned().controlGroupId;
  const span = { classId: a.classId, ...spanOf(a.isoWeek) };
  const open = askIs(ctx, before?.askId, "open");
  const set = settingsOf(ctx, a.classId);
  const times = statsTimes(set, a.isoWeek);
  const postAt = hhmm(postFrom(now, times.postAt));
  const version = open && before ? { code: before.askCode ?? "", changes: list(changes), comment: commentOf(ctx, a), postAt, ...span } : undefined;
  const key = `${FEATURE_ID}:picture:${a.classId}:${a.isoWeek}:${round}`;
  /** The table on its own: a new version of one that is asked about already, and drafts. */
  const show = (): void => {
    const caption = version ? ctx.templates.both("version", version) : ctx.templates.both("picture", span);
    if (teachers.ok) tellTeachers(ctx, { key, classId: a.classId, text: caption, tag: false, images, files });
    if (control !== undefined) ctx.send({ threadId: control, threadKind: "group", ...biText(caption), images, files }, { idempotencyKey: `${key}:operations`, priority: 1 });
  };
  // A class he has not started with: the picture is only drafted, and nobody is asked.
  if (open || (mode === "shadow" && modeOf(ctx) !== "shadow")) return show();

  const text = ctx.templates.both("approval", { ...span, comment: commentOf(ctx, a), hasNotes: a.table.notes.length > 0, notes: lines(a.table.notes), postAt, until: set.until });
  const out = await ctx.pack.run({
    action: POST_ACTION,
    args: {
      classId: a.classId, isoWeek: a.isoWeek, nonce: String(round), text, images, files,
      threadIds: [...(teachers.ok && teachers.threadKind === "group" ? [teachers.groupId] : []), ...(control === undefined ? [] : [control])],
      // Everybody in the class's teacher group may answer there, on record as its teacher or not.
      zaloIds: [...new Set([ctx.pack.people.askedOf(a.classId), cls?.gvId, cls?.ta, ...(teachers.ok && teachers.threadKind === "group" ? ctx.pack.people.membersOf(teachers.groupId).map((m) => m.id) : [])])]
        .filter((x): x is string => x !== undefined && x !== "bot"),
    },
    requester: { kind: "scheduler" },
    reason: `weekly stats ${a.classId} ${a.isoWeek}, version ${round}`,
  });
  if (out.status !== "awaiting_confirmation") {
    show();
    if (mode !== "shadow") ctx.log.warn({ classId: a.classId, week: a.isoWeek, status: out.status, message: out.messageEn }, "weekly stats: the approval did not start");
    return;
  }
  ctx.db
    .prepare("UPDATE f_weekly_stats_rounds SET ask_id = ?, ask_code = ?, asked_at = COALESCE(asked_at, ?), notes_read = 0 WHERE class_id = ? AND iso_week = ?")
    .run(out.askId ?? null, out.askCode ?? null, now.toISOString(), a.classId, a.isoWeek);
  // No teacher group yet: the main teacher alone is told how to answer, since the question itself went to the operations group.
  if (teachers.ok && teachers.threadKind === "user" && control !== undefined) {
    tellTeachers(ctx, { key, classId: a.classId, text: ctx.templates.both("approve-alone", { ...span, code: out.askCode ?? "", comment: commentOf(ctx, a) }), tag: false, images, files });
  }
}

const lines = (list: Bi[]): Bi => ({ vi: list.map((n) => `- ${n.vi}`).join("\n"), en: list.map((n) => `- ${n.en}`).join("\n") });
/** The first few changes in one line: a whole new column is not read out cell by cell. */
const list = (changes: Bi[]): Bi => {
  const more = changes.length - 5;
  const of = (lang: "vi" | "en"): string => changes.slice(0, 5).map((c) => c[lang]).join("; ") + (more > 0 ? (lang === "vi" ? `; và ${more} ô nữa` : `; and ${more} more`) : "");
  return { vi: of("vi"), en: of("en") };
};

/** The new table with the approvers' own corrections kept on top. */
function withCorrections(next: StatsTable, old: StatsTable): StatsTable {
  const t = structuredClone(next);
  for (const r of old.rows) {
    r.cells.forEach((c, i) => {
      if (c.corrected !== true) return;
      const row = t.rows.find((x) => x.studentId === r.studentId);
      const col = t.columns.indexOf(old.columns[i] as StatKind);
      if (row && col >= 0) row.cells[col] = c;
    });
  }
  return t;
}

// --- the post -------------------------------------------------------------------------------------------------------------

/**
 * Posts the approved table: the picture (and the best notebook's) with the comment in the main group, dropped by `send.late`
 * when still queued after `until`; the approvers' corrections kept as the teacher's marks; the week written into the file. The
 * private notes and `stats.posted` wait for the outbox to confirm it went out (`onPostSent`); in shadow they are drafted now.
 */
export async function postRound(ctx: Ctx, round: Round): Promise<{ ok: true } | { ok: false; reason: Bi }> {
  const a = round.args;
  const main = ctx.pack.classes.mainGroupOf(a.classId);
  if (!main.ok) return { ok: false, reason: main.reason };
  const { until } = statsTimes(settingsOf(ctx, a.classId), a.isoWeek);
  const images = await imagesOf(ctx, a);
  if (modeOf(ctx, a.classId) !== "shadow") {
    const changed = ctx.db.prepare("UPDATE f_weekly_stats_rounds SET status = 'posted', posted_at = ? WHERE class_id = ? AND iso_week = ? AND status = 'approved'").run(ctx.clock.now().toISOString(), a.classId, a.isoWeek).changes;
    if (changed === 0) return { ok: true };
  }
  ctx.send({ threadId: main.groupId, threadKind: "group", ...biText(commentOf(ctx, a)), images }, { priority: 0, idempotencyKey: `${POST_KEY_PREFIX}${a.classId}:${a.isoWeek}:${round.round}`, deadline: until, cleared: "monday-table" });
  if (modeOf(ctx, a.classId) === "shadow") sendNotes(ctx, a);
  else keepCorrections(ctx, a, round.approvedBy);
  closeTasks(ctx, a.classId, a.isoWeek);
  const cls = ctx.pack.classes.get(a.classId);
  if (cls) await writeOrAgain(ctx, cls, a.isoWeek, a.table, true);
  return { ok: true };
}

/** What the approvers corrected is the teacher's mark from now on. */
function keepCorrections(ctx: Ctx, a: StatsArgs, by: string | undefined): void {
  a.table.columns.forEach((kind, i) => {
    for (const r of a.table.rows) {
      const c = r.cells[i];
      if (c?.corrected !== true || c.state !== "mark") continue;
      const level = kind === "k12" ? c.text.replace(/,.*$/u, "") : undefined;
      ctx.pack.scores.record({
        classId: a.classId, isoWeek: a.isoWeek, studentId: r.studentId, kind, source: "gv",
        ...(c.value === undefined ? {} : { value: c.value }), ...(level === undefined ? {} : { level }),
        ...(c.lacks === undefined ? {} : { remark: `thiếu ${c.lacks} bài` }), ...(by === undefined ? {} : { reviewedBy: by }),
      });
    }
  });
}

/**
 * One gentle private message to each child who still lacks something, with a kind word first where the figures give one
 *. Only where the family switched Vinh on and the child is not ill.
 */
function sendNotes(ctx: Ctx, a: Pick<StatsArgs, "classId" | "isoWeek" | "table">): void {
  // One learner has just been shown the table, in the same chat.
  if (!settingsOf(ctx, a.classId).notes || !ctx.pack.classes.isGroup(a.classId)) return;
  const shadow = modeOf(ctx, a.classId) === "shadow";
  const deadline = atTime(statsDay(a.isoWeek), "21:00");
  if (!shadow && ctx.clock.now().getTime() >= deadline.getTime()) return;
  for (const r of a.table.rows) {
    const child = childOf(a.table, r.studentId);
    const family = child.missing.length + child.part.length === 0 ? undefined : ctx.pack.families.familyOf(r.studentId);
    if (!family || (!shadow && !ctx.pack.families.isOn(r.studentId)) || ctx.pack.families.pausedUntil(r.studentId) !== undefined) continue;
    const b = ctx.templates.both("note", {
      name: givenName(r.name), hasGood: child.good !== undefined, good: child.good ?? "", plain: child.good === undefined,
      lacks: listBi([
        ...(child.missing.length === 0 ? [] : [{ vi: `còn thiếu ${child.missing.map((m) => m.vi).join(", ")}`, en: `did not hand in ${child.missing.map((m) => m.en).join(", ")}` }]),
        ...(child.part.length === 0 ? [] : [{ vi: `làm chưa đủ ${child.part.map((m) => m.vi).join(", ")}`, en: `did only a part of ${child.part.map((m) => m.en).join(", ")}` }]),
      ]),
    });
    ctx.send({ threadId: family.threadId, threadKind: "group", ...biText(b) }, { priority: 2, deadline, idempotencyKey: `${FEATURE_ID}:note:${a.classId}:${a.isoWeek}:${r.studentId}` });
  }
}

/**
 * The outbox confirmed the table was sent (`send.done`): once per week, the private notes go and `stats.posted` records it. A
 * table dropped by `send.late` is never sent, so nothing follows it: families hear only what the class really saw.
 */
export function onPostSent(ctx: Ctx, outboxId: string): boolean {
  const row = ctx.db.prepare("SELECT feature, part_group AS grp FROM outbox WHERE id = ?").get(outboxId) as { feature: string; grp: string | null } | undefined;
  if (row?.feature !== FEATURE_ID || row.grp === null || !row.grp.startsWith(POST_KEY_PREFIX)) return false;
  const pending = ctx.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE part_group = ? AND feature = ? AND state NOT IN ('sent', 'sent_unrecorded', 'draft')").get(row.grp, FEATURE_ID) as { n: number };
  if (pending.n > 0) return false;
  const [classId, week] = row.grp.slice(POST_KEY_PREFIX.length).split(":") as [string, string];
  const round = roundOf(ctx, classId, week);
  if (round?.status !== "posted") return false;
  const now = ctx.clock.now();
  // Marked first: a failure later never writes twice (loss over a duplicate).
  if (ctx.db.prepare("UPDATE f_weekly_stats_rounds SET sent_at = ? WHERE class_id = ? AND iso_week = ? AND status = 'posted' AND sent_at IS NULL").run(now.toISOString(), classId, week).changes === 0) return false;
  sendNotes(ctx, round.args);
  ctx.pack.emit("stats.posted", { classId, isoWeek: week, by: round.approvedBy ?? "bql", at: now });
  return true;
}

/** Zalo showed his table to nobody (`send.skipped`): its teachers get it with its words and are asked to post it. The notes and `stats.posted` follow their post. */
export async function onPostUnseen(ctx: Ctx, e: { outboxId: string; reason: string }): Promise<void> {
  if (e.reason !== UNSEEN) return;
  const row = ctx.db.prepare("SELECT feature, part_group AS grp FROM outbox WHERE id = ?").get(e.outboxId) as { feature: string; grp: string | null } | undefined;
  if (row?.feature !== FEATURE_ID || row.grp?.startsWith(POST_KEY_PREFIX) !== true) return;
  const [classId, week] = row.grp.slice(POST_KEY_PREFIX.length).split(":") as [string, string];
  const round = roundOf(ctx, classId, week);
  if (round?.status !== "unseen") return;
  const a = round.args;
  const text = ctx.templates.both("by-hand", { ...addressOf(ctx, ctx.pack.people.askedOf(classId)), classId, ...spanOf(week), comment: commentOf(ctx, a) });
  tell(ctx, week, { key: `${byHandKey(classId, week)}${round.round}`, classId, text, images: await imagesOf(ctx, a), files: [await wordOf(ctx, classId, week, a.table)] });
}

/** The teachers have his table, to post it themselves. */
const byHandKey = (classId: string, week: string): string => `${taskKey("post", classId, week)}:`;
const gaveIt = (ctx: Ctx, classId: string, week: string): boolean =>
  ctx.db.prepare("SELECT 1 FROM outbox WHERE feature = ? AND substr(idempotency_key, 1, ?) = ? LIMIT 1").get(FEATURE_ID, byHandKey(classId, week).length, byHandKey(classId, week)) !== undefined;

// --- asking for the table in the main group ---------------------------------------------------------------------------------------------

/** The last word about the week's stats in the place where a class's teachers are written to, whatever it asked for, a follow-up of teacher-watch too. */
function lastWord(ctx: Ctx, threadId: string, since: Date): Date | undefined {
  const r = ctx.db
    .prepare(
      `SELECT MAX(COALESCE(sent_at, created_at)) AS at FROM outbox
       WHERE thread_id = ? AND created_at >= ? AND state IN ('queued', 'sending', 'sent', 'sent_unrecorded') AND (feature = ? OR idempotency_key LIKE ?)`,
    )
    .get(threadId, since.toISOString(), FEATURE_ID, `teacher-watch:%:${FEATURE_ID}:%`) as { at: string | null };
  return r.at === null ? undefined : new Date(r.at);
}

/** Whether that week has anything to count for the class: homework in its plan, or at least a lesson. */
const hadWork = (ctx: Ctx, classId: string, week: string): boolean =>
  ctx.pack.weeks.assignments(classId, week).length > 0 || ctx.pack.calendar.lessonsIn(classId, atTime(mondayOfIsoWeek(week), "00:00"), new Date(atTime(statsDay(week), "00:00").getTime() - 1)).length > 0;

/** Whether the table may be in the main group without his knowing, from Sunday noon on: nobody is asked for what may be there. */
function mayBeThere(ctx: Ctx, classId: string, week: string): boolean {
  const main = ctx.pack.classes.mainGroupOf(classId);
  return main.ok && ctx.pack.postsUnknown(main.groupId, atTime(addDays(statsDay(week), -1), "12:00"));
}

/**
 * BS-12: from the close of the week on the teachers are asked to mark the writing and to post the week's stats in the main group, and again
 * `askEveryMinutes` after the last word about them until they are there: the marks still missing on Monday, or a table given to them to
 * post, was such a word, so no two reminders run side by side. Not while it waits for him (Workbooks he is marking, a table he is about to
 * post), nor in the hour before Monday's own step, which says more, nor in a class of one learner, which has no main group. With the manners
 * of BS-8.
 */
function askForPost(ctx: Ctx, cls: ClassRecord, week: string, set: WeeklyStatsSettings, now: Date): void {
  const [from, { draftAt, end }] = [closesAt(set, week), statsTimes(set, week)];
  if (!set.askForPost || !ctx.pack.classes.isGroup(cls.id) || now.getTime() < from.getTime() || now.getTime() >= end.getTime() || byPersonOf(ctx, cls.id, week) !== undefined) return;
  if (now.getTime() >= draftAt.getTime() - HOUR && now.getTime() < draftAt.getTime()) return;
  const to = ctx.pack.classes.teacherGroupOf(cls.id);
  if (!to.ok) return;
  const round = roundOf(ctx, cls.id, week);
  const his = round?.status === "drafting" && round.askedAt !== undefined && !askIs(ctx, round.askId, "rejected");
  if (his || memoryOf(ctx, cls.id, week).marking === true || round?.status === "approved" || round?.status === "posted" || !calmNow(ctx, cls.id) || !hadWork(ctx, cls.id, week) || mayBeThere(ctx, cls.id, week)) return;
  const [step, key] = [`ask-post:${cls.id}:${week}`, `${FEATURE_ID}:ask-post:${cls.id}:${week}`];
  const first = ledgerOf(ctx).claim(step, { dueAt: from, until: end, now }) === "run";
  const last = Math.max((lastWord(ctx, to.groupId, from) ?? from).getTime(), round?.askedAt?.getTime() ?? 0);
  if (first) ledgerOf(ctx).finish(step, "done");
  // In trial mode, and in a class he has not started with, one draft shows what he would say.
  else if (now.getTime() - last < set.askEveryMinutes * MIN || ctx.db.prepare("SELECT 1 FROM outbox WHERE idempotency_key = ? AND state = 'draft'").get(key) !== undefined) return;
  const who = ctx.pack.people.route("homework", cls.id)[0];
  const work = ctx.pack.weeks.assignments(cls.id, week);
  const text = ctx.templates.both(first ? "ask-post" : "ask-post-again", {
    ...addressOf(ctx, who), classId: cls.id, ...spanOf(week), writing: work.length === 0 || work.some((a) => a.kind === "summary"),
  });
  tell(ctx, week, { key: first ? key : `${key}:${now.toISOString()}`, classId: cls.id, tag: who ?? false, text, deadline: new Date(now.getTime() + HOUR) });
}

// --- the tick -------------------------------------------------------------------------------------------------------------

/** Sunday `weekClosesAt`: the class's week closes (`week.closed`); work received from then on counts as not done. */
function closeStep(ctx: Ctx, cls: ClassRecord, set: WeeklyStatsSettings, now: Date): void {
  const ledger = ledgerOf(ctx);
  for (const week of new Set([isoWeekVn(now), statsWeekAt(now)])) {
    const dueAt = closesAt(set, week);
    const until = new Date(Math.max(statsTimes(set, week).draftAt.getTime(), dueAt.getTime() + MIN));
    if (now.getTime() < dueAt.getTime() || now.getTime() >= until.getTime() + SKIP_LOOKBACK_MS) continue;
    const row = ctx.pack.weeks.get(cls.id, week);
    if (!row) continue;
    const key = `week-close:${cls.id}:${week}`;
    if (ledger.claim(key, { dueAt, until, now }) !== "run") continue;
    try {
      if (row.status === "posted") ctx.pack.weeks.upsert(cls.id, week, { status: "closed" }, FEATURE_ID);
      // Now what was not handed in is certain, and is written too.
      writeSoon(ctx, cls.id, week);
      ctx.pack.emit("week.closed", { classId: cls.id, isoWeek: week, at: now });
      ledger.finish(key, "done");
    } catch (err) {
      ledger.finish(key, "failed", msgOf(err));
      throw err;
    }
  }
}

/** What this run of the bot remembers of a class's Monday between two looks. Lost at a restart, which only means one more look. */
type Memory = { lookedAt: number; changed?: string; /** The table waits for Workbooks he is marking himself. */ marking?: boolean };
const memories = new WeakMap<FeatureDb, Map<string, Memory>>();
function memoryOf(ctx: Ctx, classId: string, week: string): Memory {
  const all = memories.get(ctx.db) ?? new Map<string, Memory>();
  memories.set(ctx.db, all);
  const key = `${classId}:${week}`;
  const m = all.get(key) ?? { lookedAt: 0 };
  all.set(key, m);
  return m;
}
/** A mark came in: the table is put together again at the next tick. */
export const lookAgain = (ctx: Ctx, classId: string, week: string): void => void (memoryOf(ctx, classId, week).lookedAt = 0);

const shownOf = (t: StatsTable): string => JSON.stringify([t.columns, t.rows.map((r) => [r.studentId, r.cells.map((c) => c.text)])]);

/** Why a class's table is not posted at the time it was due, for the operations group. `made`: it is ready, and not his to post. */
type Late = { classId: string; why: Bi; made?: true };

/**
 * One class's Monday, from 09:00 until its table is in the main group. Complete: the table is shown to the teachers and the
 * operations group, and posted at 11:00 (half an hour after it was shown, when it was ready later), until 22:00, unless somebody
 * said "không". A "duyệt" after 11:00 posts it at once. Work the teacher has not marked: asked for at 09:00 with
 * the note about pay, and from 11:00 every hour until somebody's table is seen in the main group. Results nobody has sent yet
 * from K12 or the web page are no teacher's fault: the table waits for them and the operations group hears of it at 11:00.
 */
async function mondayStep(ctx: Ctx, cls: ClassRecord, week: string, set: WeeklyStatsSettings, now: Date): Promise<Late | undefined> {
  const t = statsTimes(set, week);
  const mode = modeOf(ctx, cls.id);
  if (byPersonOf(ctx, cls.id, week) !== undefined) {
    await notesAfterPerson(ctx, cls.id, week, set, now);
    return undefined;
  }
  let round = roundOf(ctx, cls.id, week);
  if (round?.status === "posted") return undefined;
  if (round?.status === "unseen") {
    return gaveIt(ctx, cls.id, week) ? { classId: cls.id, why: { vi: "{{me}} đăng mà Zalo không hiện lên nhóm chính, {{me}} nhờ thầy cô đăng rồi", en: "Zalo did not show my post in the main group, so I asked the teachers to post it" }, made: true } : undefined;
  }
  if (now.getTime() >= t.until.getTime() && (round?.status === "drafting" || round?.status === "approved")) {
    ctx.db.prepare("UPDATE f_weekly_stats_rounds SET status = 'skipped' WHERE class_id = ? AND iso_week = ? AND status IN ('drafting', 'approved')").run(cls.id, week);
    closeTasks(ctx, cls.id, week, ["approve"]);
    return undefined;
  }
  if (round?.status === "skipped") return undefined;
  if (round?.status === "approved") {
    if (now.getTime() < t.postAt.getTime()) return undefined;
    const out = await postRound(ctx, round);
    return out.ok ? undefined : { classId: cls.id, why: out.reason };
  }

  const memory = memoryOf(ctx, cls.id, week);
  // Drafted while the feature was on trial: now the approvers are really asked.
  if (round && round.askedAt === undefined && mode !== "shadow") round = undefined;
  const onTime = now.getTime() >= t.postAt.getTime() && now.getTime() < t.postAt.getTime() + MIN;
  // After Monday only a class still waiting for marks is looked at, less often, and not in the hours the teachers are left alone.
  if (now.getTime() >= t.until.getTime() && teachersQuiet(ctx, cls.id)) return undefined;
  if (now.getTime() - memory.lookedAt >= (now.getTime() < t.until.getTime() ? LOOK_MS : 6 * LOOK_MS) || onTime) {
    memory.lookedAt = now.getTime();
    memory.marking = false;
    const table = await loadTable(ctx, cls.id, week, { final: true, kinds: set.kinds });
    if (!table) return undefined;
    const blanks = blanksOf(table);
    const complete = blanks.teacher.length === 0 && !blanks.k12 && !blanks.web;
    if (round) {
      await followChanges(ctx, round, table, memory);
      // A new version may have been shown just now: it is the one that is posted, at its own time.
      round = roundOf(ctx, cls.id, week);
    } else if (!complete) return waiting(ctx, cls, week, set, now, table);
    else {
      closeTasks(ctx, cls.id, week, ["unmarked", "hourly"]);
      if (now.getTime() >= t.until.getTime()) {
        tell(ctx, week, { key: taskKey("post", cls.id, week), classId: cls.id, text: ctx.templates.both("post-it", { ...addressOf(ctx, ctx.pack.people.askedOf(cls.id)), classId: cls.id, ...spanOf(week) }) });
        return undefined;
      }
      const best = set.bestNotebook ? await pickBest(ctx, cls.id, week, set, table) : undefined;
      await propose(ctx, { classId: cls.id, isoWeek: week, table, mute: [], ...(best ? { best } : {}) });
      round = roundOf(ctx, cls.id, week);
    }
  }
  if (mode === "shadow" || now.getTime() < t.postAt.getTime()) return undefined;
  if (round?.status !== "drafting" || round.askedAt === undefined || now.getTime() < postFrom(round.at, t.postAt).getTime()) return undefined;
  if (askIs(ctx, round.askId, "rejected")) return { classId: cls.id, why: { vi: "có người bảo chưa đăng bảng này", en: "somebody said not to post this table yet" } };
  // The start covers the table: whoever saw a mistake had time to say so. The question it was shown with is closed.
  if (ctx.db.prepare("UPDATE f_weekly_stats_rounds SET status = 'approved', approved_by = 'start' WHERE class_id = ? AND iso_week = ? AND status = 'drafting'").run(cls.id, week).changes === 0) return undefined;
  const out = await postRound(ctx, { ...round, status: "approved" });
  if (!out.ok) return { classId: cls.id, why: out.reason };
  if (round.askId !== undefined) ctx.pack.closeAsk(round.askId);
  return undefined;
}

/** A table shown before the time is posted at the time, but never before they had some minutes for it; one shown later, half an hour after it was shown. */
const LOOK_OVER_MS = 30 * MIN;
const LEAST_LOOK_MS = 10 * MIN;
export const postFrom = (shownAt: Date, postAt: Date): Date =>
  new Date(shownAt.getTime() < postAt.getTime() ? Math.max(postAt.getTime(), shownAt.getTime() + LEAST_LOOK_MS) : shownAt.getTime() + LOOK_OVER_MS);

/** The file or a mark changed while the table waits for a yes: once two looks in a row agree, the new version is shown. */
async function followChanges(ctx: Ctx, round: Round, table: StatsTable, memory: Memory): Promise<void> {
  const next = withCorrections(table, round.args.table);
  const shown = shownOf(next);
  if (shown === shownOf(round.args.table) || modeOf(ctx, round.args.classId) === "shadow") {
    delete memory.changed;
    return;
  }
  if (memory.changed !== shown) {
    memory.changed = shown;
    return;
  }
  delete memory.changed;
  await propose(ctx, { ...round.args, table: next }, changesOf(round.args.table, next));
}

/**
 * The students whose Workbook is his to mark (BS-2), not the teachers': nobody marked it although he has its photos (handed in before he
 * was in their group, for one), or his marking is on its way. He is told once; after an hour what he is not at is the teachers' again.
 */
function mineToMark(ctx: Ctx, cls: ClassRecord, week: string, set: WeeklyStatsSettings, now: Date, table: StatsTable): string[] {
  if (ctx.pack.modeOf("grading", cls.id) !== "auto") return [];
  const t = statsTimes(set, week);
  const col = table.columns.indexOf("workbook");
  const asked = new Set(table.rows.filter((r) => r.cells[col]?.owner === "teacher" && !ctx.pack.handMarked.holds(cls.id, week, r.studentId)).map((r) => r.studentId));
  const came = ctx.pack.submissions.forWeek(cls.id, week).filter((s) => asked.has(s.studentId));
  const unmarked = new Set(ctx.pack.gradings.unmarked(cls.id, { isoWeek: week }));
  const left = came.filter((s) => unmarked.has(s.id));
  const key = `mine-to-mark:${cls.id}:${week}`;
  if (left.length > 0 && ledgerOf(ctx).claim(key, { dueAt: t.draftAt, until: t.until, now }) === "run") {
    ctx.pack.emit("work.unmarked", { classId: cls.id, submissionIds: left.map((s) => s.id) });
    ledgerOf(ctx).finish(key, "done");
  }
  const inHand = ctx.pack.gradings.inHand(cls.id, week);
  const his = now.getTime() >= t.draftAt.getTime() + HOUR ? left.filter((s) => inHand.includes(s.id)) : [...left, ...came.filter((s) => ctx.pack.gradings.forSubmission(s.id)?.state === "draft")];
  return his.map((s) => s.studentId);
}

/** Blanks are left: the teachers are asked for the marks that are theirs to give. Says what the operations group should know at 11:00. */
function waiting(ctx: Ctx, cls: ClassRecord, week: string, set: WeeklyStatsSettings, now: Date, table: StatsTable): Late {
  const t = statsTimes(set, week);
  const mine = mineToMark(ctx, cls, week, set, now, table);
  memoryOf(ctx, cls.id, week).marking = mine.length > 0;
  const theirs = { ...table, rows: table.rows.map((r) => (mine.includes(r.studentId) ? { ...r, cells: r.cells.map((c, i) => (table.columns[i] === "workbook" ? { ...c, owner: undefined } : c)) } : r)) };
  const work = stillFrom(theirs, "teacher");
  const due = now.getTime() >= t.postAt.getTime();
  const data = { ...addressOf(ctx, ctx.pack.people.askedOf(cls.id)), classId: cls.id, work, postAt: set.postAt };
  if (work.vi === "") closeTasks(ctx, cls.id, week, ["unmarked", "hourly"]);
  else {
    if (!due) {
      tell(ctx, week, { key: taskKey("unmarked", cls.id, week), classId: cls.id, text: ctx.templates.both("unmarked", data), deadline: t.postAt, task: { text: { vi: `chấm và nhập điểm ${work.vi}, lớp ${cls.id}`, en: `mark and enter ${work.en} of class ${cls.id}` } } });
    } else {
      closeTasks(ctx, cls.id, week, ["unmarked"]);
      const [key, text] = [taskKey("hourly", cls.id, week), ctx.templates.both("hourly", data)];
      tell(ctx, week, { key, classId: cls.id, text, task: { every: set.hourlyMinutes } });
      // Marks come in one by one: the next hour names who is left then.
      ctx.pack.teacherTasks.reword(key, text);
      observeLate(ctx, cls, week, set, work);
    }
  }
  const pages = listBi([stillFrom(table, "k12"), stillFrom(table, "web")].filter((x) => x.vi !== ""));
  const why = [
    ...(work.vi !== "" ? [{ vi: `còn ${work.vi} chưa chấm`, en: `${work.en} not marked yet` }] : []),
    ...(pages.vi !== "" ? [{ vi: `{{me}} chưa nhận được ${pages.vi}`, en: `I have not received ${pages.en}` }] : []),
  ];
  return { classId: cls.id, why: { vi: why.map((w) => w.vi).join(", "), en: why.map((w) => w.en).join(", ") } };
}

/** Work still unmarked at 11:00, after it was asked for at 09:00: a fact for the management, never an amount. */
function observeLate(ctx: Ctx, cls: ClassRecord, week: string, set: WeeklyStatsSettings, work: Bi): void {
  const asked = ctx.pack.teacherTasks.get(taskKey("unmarked", cls.id, week));
  if (cls.gvId === undefined || asked === undefined || modeOf(ctx, cls.id) === "shadow") return;
  const { from } = spanOf(week);
  ctx.pack.lapses.observe({
    personId: cls.gvId, classId: cls.id, rule: STATS_RULE, subjectKey: `stats:${cls.id}:${week}`,
    evidence: `Tuần ${from}: ${set.postAt} thứ 2 còn ${work.vi} chưa chấm nên chưa đăng được thống kê / Week of ${from}: ${work.en} not marked by Monday ${set.postAt}, so the stats could not be posted`,
    coveredByBot: false, shadow: false,
  });
}

/** A teacher posted the table: the children who surely lack something get their private note at the same hour, once. */
async function notesAfterPerson(ctx: Ctx, classId: string, week: string, set: WeeklyStatsSettings, now: Date): Promise<void> {
  const { postAt } = statsTimes(set, week);
  const until = atTime(statsDay(week), "21:00");
  const key = `stats-notes:${classId}:${week}`;
  if (now.getTime() < postAt.getTime() || now.getTime() >= until.getTime() || ledgerOf(ctx).claim(key, { dueAt: postAt, until, now }) !== "run") return;
  const table = roundOf(ctx, classId, week)?.args.table ?? (await loadTable(ctx, classId, week, { final: true, kinds: set.kinds }));
  if (table) sendNotes(ctx, { classId, isoWeek: week, table });
  ledgerOf(ctx).finish(key, "done");
}

/** The operations group hears once, at the hour the tables are due, of every class whose table is not posted, in one message. */
function tellOperations(ctx: Ctx, week: string, late: Late[]): void {
  const ledger = ledgerOf(ctx);
  const now = ctx.clock.now();
  const mine = late.filter((l) => {
    const t = statsTimes(settingsOf(ctx, l.classId), week);
    const key = `stats-late:${l.classId}:${week}`;
    if (now.getTime() < t.postAt.getTime() || ledger.claim(key, { dueAt: t.postAt, until: t.until, now }) !== "run") return false;
    ledger.finish(key, "done");
    return true;
  });
  const first = mine[0];
  if (!first) return;
  const text = ctx.templates.both("operations", { at: hhmm(now), ...spanOf(week), lines: mine.map((l) => ({ classId: l.classId, why: l.why })), waiting: mine.some((l) => l.made !== true) });
  ctx.pack.askOperations({ key: `${FEATURE_ID}:late:${week}:${first.classId}`, feature: FEATURE_ID, text: { vi: text.vi.trimEnd(), en: text.en.trimEnd() } });
}

// --- the class's file ---------------------------------------------------------------------------------------------------------

/** Google was busy, or the file is not shared with him yet: the week goes again so much later, for the next change may never come. */
const WRITE_AGAIN_MS = 10 * 60_000;

/** Something about this week changed: it is written into the class's file at the next tick, or `later`. */
export const writeSoon = (ctx: Ctx, classId: string, week: string, later = 0): void =>
  void ctx.db
    .prepare("INSERT INTO f_weekly_stats_dirty (class_id, iso_week, at) VALUES (?, ?, ?) ON CONFLICT (class_id, iso_week) DO UPDATE SET at = MIN(at, excluded.at)")
    .run(classId, week, new Date(ctx.clock.now().getTime() + later).toISOString());
/** Writes the week's table into the class's file; what Google did not take goes again by itself. */
async function writeOrAgain(ctx: Ctx, cls: ClassRecord, week: string, table: StatsTable, final: boolean): Promise<StatsWritten | undefined> {
  const written = await writeTable(ctx, cls, week, table, final);
  if (written === undefined || written.state === "queued") writeSoon(ctx, cls.id, week, WRITE_AGAIN_MS);
  return written;
}

/** He writes this class's statistics into its file: it has one, and he takes in the class's homework. */
const keepsFile = (ctx: Ctx, cls: ClassRecord): boolean => (cls.sheetId ?? "") !== "" && !["off", "shadow"].includes(ctx.pack.sheets.mode(FEATURE_ID, cls.id));

/** The steps of `newWeekStep` this run of the program has looked back at. */
const lookedBack = new WeakMap<LinglotServices, Set<string>>();

/**
 * From Monday morning the new week stands in the file, ready to be filled: once per class and week. Last week's work goes in
 * before it where it is not there yet (a class he has just begun with): an older week is never put behind a newer one. After a start
 * the weeks the record does not show as written go once more: nothing else may still wait for them.
 */
function newWeekStep(ctx: Ctx, cls: ClassRecord, set: WeeklyStatsSettings, now: Date): void {
  const week = isoWeekVn(now);
  const window = { dueAt: atTime(mondayOfIsoWeek(week), set.draftAt), until: closesAt(set, week), now };
  const key = `file-week:${cls.id}:${week}`;
  if (now.getTime() >= window.until.getTime() || !keepsFile(ctx, cls)) return;
  const claim = ledgerOf(ctx).claim(key, window);
  const seen = lookedBack.get(ctx.pack) ?? new Set<string>();
  lookedBack.set(ctx.pack, seen);
  if (claim !== "run" && (claim !== "done" || seen.has(key))) return;
  seen.add(key);
  const isIn = (w: string): boolean => claim === "done" && ctx.pack.sheets.writtenAt(cls.id, [statsLabel(w)]) !== undefined;
  const last = statsWeekAt(now);
  if (ctx.pack.weeks.assignments(cls.id, last).length > 0 && !isIn(last)) writeSoon(ctx, cls.id, last);
  if (!isIn(week)) writeSoon(ctx, cls.id, week);
  if (claim === "run") ledgerOf(ctx).finish(key, "done");
}

const weekClosed = (ctx: Ctx, classId: string, week: string): boolean => ctx.clock.now().getTime() >= closesAt(settingsOf(ctx, classId), week).getTime();

/** A class's week for its teachers as it stands now: marks not passed on yet count, and "not handed in" is said only once the week is closed. */
export const figuresFor = (ctx: Ctx, classId: string, week: string): Promise<StatsTable | undefined> =>
  loadTable(ctx, classId, week, { final: weekClosed(ctx, classId, week), kinds: settingsOf(ctx, classId).kinds, staffOnly: true });

/**
 * Writes a class's week into Vinh's tab of its file as it stands now. "Not handed in" is written only once the week is closed, and
 * only when he took in the class's homework from the start of that week: what came before he never saw.
 */
export async function writeWeek(ctx: Ctx, cls: ClassRecord, week: string): Promise<{ table?: StatsTable; written?: StatsWritten | undefined }> {
  const first = ctx.pack.submissions.firstOf(cls.id);
  const sawAll = first !== undefined && first.getTime() < atTime(addDays(mondayOfIsoWeek(week), 1), "00:00").getTime();
  const table = await figuresFor(ctx, cls.id, week);
  return table ? { table, written: await writeOrAgain(ctx, cls, week, table, weekClosed(ctx, cls.id, week) && sawAll) } : {};
}

/** What came in since: each class's week is written into its file again, a few classes a minute. */
async function writeFiles(ctx: Ctx): Promise<void> {
  const now = ctx.clock.now();
  const rows = ctx.db.prepare("SELECT class_id, iso_week FROM f_weekly_stats_dirty WHERE at <= ? ORDER BY iso_week, at LIMIT 4").all(now.toISOString()) as { class_id: string; iso_week: string }[];
  for (const r of rows) {
    // The weeks go in by their order: an older one is never put behind a newer, so the newer waits for it.
    const older = ctx.db.prepare("SELECT 1 FROM f_weekly_stats_dirty WHERE class_id = ? AND iso_week < ? LIMIT 1").get(r.class_id, r.iso_week);
    ctx.db.prepare("DELETE FROM f_weekly_stats_dirty WHERE class_id = ? AND iso_week = ?").run(r.class_id, r.iso_week);
    if (older !== undefined) {
      writeSoon(ctx, r.class_id, r.iso_week, WRITE_AGAIN_MS);
      continue;
    }
    const cls = ctx.pack.classes.get(r.class_id);
    if (cls?.status !== "active" || !keepsFile(ctx, cls) || r.iso_week < statsWeekAt(now)) continue;
    await writeWeek(ctx, cls, r.iso_week);
  }
}

/**
 * Once a minute, class by class: the Sunday close, then last week's table from Monday 09:00 on, and what came in into the files. On a
 * day the class is off nobody hears of the table: neither its teachers nor its families.
 */
export async function tick(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off") return;
  const now = ctx.clock.now();
  const week = statsWeekAt(now);
  const late: Late[] = [];
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    const set = settingsOf(ctx, cls.id);
    const t = statsTimes(set, week);
    try {
      closeStep(ctx, cls, set, now);
      newWeekStep(ctx, cls, set, now);
      if (now.getTime() >= t.end.getTime()) closeTasks(ctx, cls.id, week);
      else if (now.getTime() >= t.draftAt.getTime() && !teachersOff(ctx, cls.id)) {
        const l = await mondayStep(ctx, cls, week, set, now);
        // Off on that Monday: there was no hour to be late for.
        if (l && !ctx.pack.classes.offOn(cls.id, statsDay(week)) && (modeOf(ctx) === "shadow" || modeOf(ctx, cls.id) !== "shadow")) late.push(l);
      }
      // After what Monday asks for in this minute: that is a word about the table too.
      for (const w of [week, isoWeekVn(now)]) askForPost(ctx, cls, w, set, now);
    } catch (err) {
      ctx.log.error({ classId: cls.id, week, err: msgOf(err) }, "weekly-stats step failed");
    }
  }
  tellOperations(ctx, week, late);
  await writeFiles(ctx);
}
