import { copyFile, mkdir } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { biText, foldVi, isoWeekVn, vnDate, vnParts, APPROVE_WORDS, REJECT_WORDS, type Bi, type FeatureCtx, type FeatureDb, type IncomingEvent, type Mode } from "@linglot/core";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { StepLedger } from "../../src/domain/steps.js";
import { parseHm } from "../../src/domain/text.js";
import { mondayOfIsoWeek, type SupplementaryItem } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import { planPostArgs, type PlanPostArgs } from "./args.js";
import { buildPlan, ddmmOf, type Plan } from "./draft.js";
import type { WeeklyPlanSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "weekly-plan";
export const POST_ACTION = "plan.post";
export const POST_WITHOUT_SUPPLEMENTARY_ACTION = "plan.postWithoutSupplementary";

const MIN = 60_000;
/** The reminder stays possible this long after it is due. */
const REMINDER_OPEN_MS = 12 * 3_600_000;

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_weekly_plan_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

export const askKey = (classId: string, week: string): string => `ask:${classId}:${week}`;
export const reminderKey = (classId: string, week: string): string => `ask-reminder:${classId}:${week}`;
export const draftKey = (classId: string, week: string): string => `draft:${classId}:${week}`;
export const lateAskKey = (classId: string, week: string): string => `late-ask:${classId}:${week}`;

// --- time ----------------------------------------------------------------------------------------------------------------

/** The Vietnam instant of `hhmm` on `date` (yyyy-mm-dd). */
export function atTime(date: string, hhmm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hhmm);
  return vnDate(y, m, d, h, min);
}

/**
 * The coming week at `now`: the ISO week of the next Monday (tomorrow on a Sunday, six days ahead on a Tuesday), and
 * that Monday. On a Monday it is the week after this one.
 */
export function comingWeek(now: Date): { week: string; monday: string } {
  const monday = addDays(vnDay(now), 8 - vnParts(now).weekday);
  return { week: isoWeekVn(atTime(monday, "12:00")), monday };
}

/** A step's day and time of the week before `monday`: weekday 4 is the Thursday before it, weekday 7 the Sunday before it. */
export function whenOf(monday: string, dt: { weekday: number; at: string }): Date {
  return atTime(addDays(monday, dt.weekday - 8), dt.at);
}

/** The Sunday deadline of the week's approval (setting `deadline`): nothing is posted after it. */
export function deadlineOf(set: WeeklyPlanSettings, isoWeek: string): Date {
  return whenOf(mondayOfIsoWeek(isoWeek), set.deadline);
}

export const atLeast = (until: Date, dueAt: Date): Date => (until.getTime() > dueAt.getTime() ? until : new Date(dueAt.getTime() + MIN));

const VI_DAY: Record<number, string> = { 1: "thứ 2", 2: "thứ 3", 3: "thứ 4", 4: "thứ 5", 5: "thứ 6", 6: "thứ 7", 7: "Chủ nhật" };
const EN_DAY: Record<number, string> = { 1: "Monday", 2: "Tuesday", 3: "Wednesday", 4: "Thursday", 5: "Friday", 6: "Saturday", 7: "Sunday" };
/** "thứ 7 18:00" / "Saturday 18:00". */
export const dayTimeText = (dt: { weekday: number; at: string }): Bi => ({ vi: `${VI_DAY[dt.weekday] ?? ""} ${dt.at}`, en: `${EN_DAY[dt.weekday] ?? ""} ${dt.at}` });

// --- material ------------------------------------------------------------------------------------------------------------

type MaterialRow = { seq: number; kind: string; text: string | null; media_ref: string | null; at: string };

/** What the GV sent as supplementary work for the class's week, in the order it arrived. */
export function materialOf(ctx: Pick<Ctx, "db">, classId: string, week: string): SupplementaryItem[] {
  const rows = ctx.db.prepare("SELECT seq, kind, text, media_ref, at FROM f_weekly_plan_material WHERE class_id = ? AND iso_week = ? ORDER BY seq").all(classId, week) as MaterialRow[];
  return rows.map((r) => ({ kind: r.kind as SupplementaryItem["kind"], at: r.at, ...(r.text === null ? {} : { text: r.text }), ...(r.media_ref === null ? {} : { mediaRef: r.media_ref }) }));
}

/** How the GV ended the collection ("none": no supplementary work; "closed": that is all), if they did. */
export function collectState(ctx: Pick<Ctx, "db">, classId: string, week: string): "none" | "closed" | undefined {
  const r = ctx.db.prepare("SELECT state FROM f_weekly_plan_collect WHERE class_id = ? AND iso_week = ?").get(classId, week) as { state: string } | undefined;
  return r?.state as "none" | "closed" | undefined;
}

/** The supplementary work the plan carries: nothing when the GV said there is none. */
export const supplementaryOf = (ctx: Pick<Ctx, "db">, classId: string, week: string): SupplementaryItem[] =>
  collectState(ctx, classId, week) === "none" ? [] : materialOf(ctx, classId, week);

// --- the observer: material from the GV ---------------------------------------------------------------------------------

/** "không có", "none" and the like, as the whole message. */
export const NONE = /^(?:da )?(?:khong co(?: bai bo tro| gi them| gi)?|none|no supplementary(?: work)?)(?: a| nhe)?$/u;

/** The words of an approval answer, and a request code: not material. */
export function isAnswerToAsk(text: string): boolean {
  const folded = foldVi(text).replace(/[.,!;:?"'()]/gu, "").replace(/\s+/gu, " ").trim();
  return /#[ae]\d+/u.test(folded) || APPROVE_WORDS.has(folded) || REJECT_WORDS.has(folded);
}

type Window = { cls: ClassRecord; week: string; monday: string };

/** The classes of the GV whose collection is open now: after the ask, before the draft. */
function openWindows(ctx: Ctx, gv: string, now: Date): Window[] {
  const { week, monday } = comingWeek(now);
  const out: Window[] = [];
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    if (cls.gvId !== gv) continue;
    const set = ctx.settings.get<WeeklyPlanSettings>(cls.id);
    if (now.getTime() < whenOf(monday, set.askAt).getTime() || now.getTime() >= whenOf(monday, set.draftAt).getTime()) continue;
    if (!hasLessons(ctx, cls.id, monday)) continue;
    out.push({ cls, week, monday });
  }
  return out;
}

/** The class has a lesson in the week that starts on `monday`. */
export function hasLessons(ctx: Ctx, classId: string, monday: string): boolean {
  const from = atTime(monday, "00:00");
  const to = new Date(atTime(addDays(monday, 6), "00:00").getTime() + 86_400_000 - 1);
  return ctx.pack.calendar.list(classId, from, to, { status: ["planned", "held"] }).length > 0;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

export function onMessage(ctx: Ctx, e: IncomingEvent): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  if (e.kind !== "message" || e.threadKind !== "user" || e.fromSelf === true) return;
  const attachments = e.attachments.filter((a) => a.kind === "photo" || a.kind === "file" || a.kind === "video");
  const text = (e.text ?? "").normalize("NFC").trim();
  if (text === "" && attachments.length === 0) return;
  if (attachments.length === 0 && isAnswerToAsk(text)) return;
  const open = openWindows(ctx, e.senderId, e.at);
  if (open.length === 0) return;

  // Which class: the only one, or the one the text names ("B2.2: …") when the GV has two.
  let target: Window | undefined;
  let body = text;
  if (open.length === 1) {
    target = open[0];
    const named = target && new RegExp(`^${escapeRe(target.cls.id)}\\s*[:：]\\s*`, "iu").exec(text);
    if (named) body = text.slice(named[0].length).trim();
  } else {
    for (const w of open) {
      const m = new RegExp(`^${escapeRe(w.cls.id)}\\s*[:：]\\s*`, "iu").exec(text);
      if (m) {
        target = w;
        body = text.slice(m[0].length).trim();
        break;
      }
    }
    if (!target) {
      const classes = open.map((w) => w.cls.id).join(", ");
      const b = ctx.templates.both("plan-ask-which", { classes, example: open[0]?.cls.id ?? "" });
      ctx.send({ threadId: e.senderId, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:which:${e.senderId}:${open[0]?.week ?? ""}`, priority: 1 });
      return;
    }
  }
  if (!target) return;
  store(ctx, target, e, body, attachments);
}

/** Saves the photo on this machine now and keeps its path: Zalo's link expires, and only a file can be sent on Sunday. */
function keepPhoto(ctx: Ctx, classId: string, week: string, seq: number, a: IncomingEvent["attachments"][number]): void {
  void ctx.media
    .get(a)
    .then((file) => ctx.db.prepare("UPDATE f_weekly_plan_material SET media_ref = ? WHERE class_id = ? AND iso_week = ? AND seq = ?").run(file.path, classId, week, seq))
    .catch((err: unknown) => ctx.log.warn({ classId, week, err: err instanceof Error ? err.message : String(err) }, "a supplementary photo could not be saved"));
}

/**
 * Saves the file on this machine now, like `keepPhoto`, and keeps its path. The media store names a file by its content,
 * so the file is copied under its original name (what teachers and students see in Zalo) in a folder of its own.
 */
function keepFile(ctx: Ctx, classId: string, week: string, seq: number, a: IncomingEvent["attachments"][number]): void {
  void ctx.media
    .get(a)
    .then(async (file) => {
      const stored = extname(file.path);
      let name = basename((a.name ?? "").replace(/\\/gu, "/")).replace(/[\u0000-\u001f<>:"|?*]/gu, "").trim();
      if (name === "") name = `file${stored}`;
      else if (extname(name) === "" && stored !== "" && stored !== ".bin") name += stored;
      const dir = join(dirname(file.path), "named", file.sha256.slice(0, 16));
      await mkdir(dir, { recursive: true });
      const path = join(dir, name);
      await copyFile(file.path, path);
      ctx.db.prepare("UPDATE f_weekly_plan_material SET media_ref = ? WHERE class_id = ? AND iso_week = ? AND seq = ?").run(path, classId, week, seq);
    })
    .catch((err: unknown) => ctx.log.warn({ classId, week, err: err instanceof Error ? err.message : String(err) }, "a supplementary file could not be saved"));
}

function store(ctx: Ctx, w: Window, e: IncomingEvent, body: string, attachments: IncomingEvent["attachments"]): void {
  const { cls, week } = w;
  // A message already stored (a redelivery after a restart) adds nothing.
  if (ctx.db.prepare("SELECT 1 FROM f_weekly_plan_material WHERE class_id = ? AND iso_week = ? AND msg_id = ?").get(cls.id, week, e.msgId)) return;
  if (ctx.db.prepare("SELECT 1 FROM f_weekly_plan_collect WHERE class_id = ? AND iso_week = ? AND msg_id = ?").get(cls.id, week, e.msgId)) return;
  const at = e.at.toISOString();
  const ended = collectState(ctx, cls.id, week);
  if (ended !== undefined) return;
  const folded = foldVi(body).replace(/[.,!;:?"'()]/gu, "").replace(/\s+/gu, " ").trim();
  if (attachments.length === 0 && NONE.test(folded)) {
    const have = materialOf(ctx, cls.id, week).length;
    ctx.db.prepare("INSERT INTO f_weekly_plan_collect (class_id, iso_week, state, msg_id, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING").run(cls.id, week, have === 0 ? "none" : "closed", e.msgId, at);
    return;
  }
  const next = (): number => (ctx.db.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM f_weekly_plan_material WHERE class_id = ? AND iso_week = ?").get(cls.id, week) as { n: number }).n;
  const insert = ctx.db.prepare("INSERT INTO f_weekly_plan_material (class_id, iso_week, seq, kind, text, media_ref, msg_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  ctx.db.transaction(() => {
    if (body !== "") insert.run(cls.id, week, next(), "text", body, null, e.msgId, at);
    for (const a of attachments) {
      const seq = next();
      const kind = a.kind === "photo" ? "photo" : "file";
      insert.run(cls.id, week, seq, kind, a.name ?? null, a.refId, e.msgId, at);
      if (kind === "photo") keepPhoto(ctx, cls.id, week, seq, a);
      else keepFile(ctx, cls.id, week, seq, a);
    }
  })();
}

// --- the tick: ask, reminder, draft ---------------------------------------------------------------------------------------

/** An active class with a lesson in the coming week whose Thursday ask is due: what the steps of this minute need to know. */
export type OpenClass = { cls: ClassRecord; step: Step };

export type Step = { week: string; monday: string; set: WeeklyPlanSettings; now: Date; mode: Mode };

/**
 * The classes the week's steps work on now. The list comes from the calendar each time, so a class with no lesson that
 * week is never asked; nothing is due before the ask, so most of the week the tick does no database work for a class.
 */
export function openClasses(ctx: Ctx): OpenClass[] {
  const mode = modeOf(ctx);
  if (mode === "off") return [];
  const now = ctx.clock.now();
  const { week, monday } = comingWeek(now);
  const out: OpenClass[] = [];
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    const set = ctx.settings.get<WeeklyPlanSettings>(cls.id);
    if (now.getTime() < whenOf(monday, set.askAt).getTime()) continue;
    if (!hasLessons(ctx, cls.id, monday)) continue;
    out.push({ cls, step: { week, monday, set, now, mode } });
  }
  return out;
}

/** Runs each step of a class; one that fails is logged and the others still run. */
export async function runSteps(ctx: Ctx, cls: ClassRecord, week: string, steps: readonly (readonly [string, () => unknown])[]): Promise<void> {
  for (const [name, run] of steps) {
    try {
      await run();
    } catch (err) {
      ctx.log.error({ classId: cls.id, week, step: name, err: msgOf(err) }, "weekly-plan step failed");
    }
  }
}

/** Once a minute, the first steps: the Thursday ask, the Friday reminder (only when nothing came) and the Saturday draft. */
export async function collectTick(ctx: Ctx): Promise<void> {
  for (const { cls, step } of openClasses(ctx)) {
    await runSteps(ctx, cls, step.week, [["ask", () => ask(ctx, cls, step)], ["reminder", () => reminder(ctx, cls, step)], ["draft", () => draft(ctx, cls, step)]]);
  }
}

function ask(ctx: Ctx, cls: ClassRecord, s: Step): void {
  const ledger = ledgerOf(ctx);
  const key = askKey(cls.id, s.week);
  const dueAt = whenOf(s.monday, s.set.askAt);
  const until = atLeast(whenOf(s.monday, s.set.askReminderAt), dueAt);
  if (ledger.claim(key, { dueAt, until, now: s.now }) !== "run") return;
  const gv = ctx.pack.people.gvOf(cls.id);
  if (gv === undefined) {
    ledger.finish(key, "failed", "the class has no GV");
    return;
  }
  try {
    ctx.send({ threadId: gv, threadKind: "user", ...biText(ctx.templates.both("plan-ask-supplementary", askData(cls, s))) }, { idempotencyKey: `${FEATURE_ID}:${key}`, priority: 1, deadline: until });
    ledger.finish(key, "done");
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

function askData(cls: ClassRecord, s: Step): Record<string, unknown> {
  return {
    classId: cls.id,
    from: ddmmOf(s.monday),
    to: ddmmOf(addDays(s.monday, 6)),
    draftAt: dayTimeText(s.set.draftAt),
  };
}

function reminder(ctx: Ctx, cls: ClassRecord, s: Step): void {
  const ledger = ledgerOf(ctx);
  const key = reminderKey(cls.id, s.week);
  const dueAt = whenOf(s.monday, s.set.askReminderAt);
  // Useful the evening it is due and the morning after; a reminder minutes before the draft would only be noise.
  const until = atLeast(new Date(Math.min(whenOf(s.monday, s.set.draftAt).getTime(), dueAt.getTime() + REMINDER_OPEN_MS)), dueAt);
  if (ledger.claim(key, { dueAt, until, now: s.now }) !== "run") return;
  if (collectState(ctx, cls.id, s.week) !== undefined || materialOf(ctx, cls.id, s.week).length > 0) {
    ledger.finish(key, "done", "no reminder needed: the GV answered");
    return;
  }
  const gv = ctx.pack.people.gvOf(cls.id);
  if (gv === undefined) {
    ledger.finish(key, "failed", "the class has no GV");
    return;
  }
  try {
    ctx.send({ threadId: gv, threadKind: "user", ...biText(ctx.templates.both("plan-ask-reminder", askData(cls, s))) }, { idempotencyKey: `${FEATURE_ID}:${key}`, priority: 1, deadline: until });
    ledger.finish(key, "done");
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/** The plan of the week for the class, from its calendar and what the GV sent. */
export function planFor(ctx: Ctx, cls: ClassRecord, week: string, monday: string, set: WeeklyPlanSettings): { plan: Plan; supplementary: SupplementaryItem[] } {
  const from = atTime(addDays(monday, -7), "00:00");
  const to = new Date(atTime(addDays(monday, 6), "00:00").getTime() + 86_400_000 - 1);
  const sessions = ctx.pack.calendar.list(cls.id, from, to, { status: ["planned", "held"] });
  const supplementary = supplementaryOf(ctx, cls.id, week);
  const plan = buildPlan({ cls, week, sessions, saturdayDeadline: set.saturdayDeadline, supplementary, dueOverrides: set.dueOverrides });
  return { plan, supplementary };
}

async function draft(ctx: Ctx, cls: ClassRecord, s: Step): Promise<void> {
  const ledger = ledgerOf(ctx);
  const key = draftKey(cls.id, s.week);
  const dueAt = whenOf(s.monday, s.set.draftAt);
  const until = atLeast(whenOf(s.monday, s.set.gvReminderAt), dueAt);
  if (ledger.claim(key, { dueAt, until, now: s.now }) !== "run") return;
  const gv = ctx.pack.people.gvOf(cls.id);
  if (gv === undefined) {
    ledger.finish(key, "failed", "the class has no GV");
    if (s.mode !== "shadow") {
      ctx.pack.alert({
        level: "warn",
        key: `plan-no-gv:${cls.id}:${s.week}`,
        titleVi: `Lớp ${cls.id} chưa có giáo viên nên chưa soạn được kế hoạch tuần`,
        detailVi: `Kế hoạch tuần ${ddmmOf(s.monday)} của lớp ${cls.id} cần giáo viên duyệt (Điều 15) mà lớp chưa có giáo viên. Hãy gán giáo viên cho lớp rồi nhờ trợ giảng đăng kế hoạch bằng tay.`,
        titleEn: `Class ${cls.id} has no GV, so the weekly plan was not drafted`,
        detailEn: `The plan for the week of ${ddmmOf(s.monday)} of class ${cls.id} needs the GV's approval (Điều 15) and the class has no GV. Set the class's GV, then ask the TA to post the plan by hand.`,
      });
    }
    return;
  }
  // The week exists from its draft on, `drafting` until the GV approves it.
  ctx.pack.weeks.upsert(cls.id, s.week, { startDate: s.monday }, FEATURE_ID);
  const { plan, supplementary } = planFor(ctx, cls, s.week, s.monday, s.set);
  try {
    const args = planArgs(cls.id, s.week, gv, plan, supplementary, "1");
    // The draft is kept, so a correction edits it and the Sunday post (and its sheet block) renders it.
    ctx.db
      .prepare("INSERT INTO f_weekly_plan_rounds (class_id, iso_week, round, nonce, ask_id, args_json, at) VALUES (?, ?, 1, '1', NULL, ?, ?) ON CONFLICT DO NOTHING")
      .run(cls.id, s.week, JSON.stringify(args), s.now.toISOString());
    const out = await ctx.pack.run({ action: POST_ACTION, args, requester: { kind: "scheduler" }, reason: `weekly plan ${cls.id} ${s.week}` });
    if (out.askId !== undefined) {
      ctx.db.prepare("UPDATE f_weekly_plan_rounds SET ask_id = ? WHERE class_id = ? AND iso_week = ? AND round = 1").run(out.askId, cls.id, s.week);
      markAsked(ctx, cls.id, s.week, s.now);
    }
    if (out.status === "awaiting_confirmation" || out.status === "done" || out.status === "duplicate") {
      ledger.finish(key, "done", out.status);
    } else {
      ledger.finish(key, "failed", out.messageEn ?? out.status);
      ctx.log.warn({ classId: cls.id, week: s.week, status: out.status, message: out.messageEn }, "weekly plan: the approval did not start");
    }
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/**
 * A round drafted while the feature was in shadow (or whose ask never started), now that the feature is live: the GV was
 * never asked. Before the deadline the plan is drafted again and the GV is really asked; the Sunday steps then treat it as
 * any other round. After the deadline nothing is asked (the 10:00 step tells BQL to post by hand).
 */
export async function askIfNeverAsked(ctx: Ctx, cls: ClassRecord, s: Step): Promise<void> {
  if (s.mode === "off" || s.mode === "shadow") return;
  const round = roundOf(ctx, cls.id, s.week);
  if (!round || round.askedAt !== undefined || ctx.pack.weeks.get(cls.id, s.week)?.status !== "drafting") return;
  const dueAt = whenOf(s.monday, s.set.draftAt);
  const until = deadlineOf(s.set, s.week);
  if (s.now.getTime() < dueAt.getTime() || s.now.getTime() >= until.getTime()) return;
  const ledger = ledgerOf(ctx);
  const key = lateAskKey(cls.id, s.week);
  if (ledger.claim(key, { dueAt, until: atLeast(until, dueAt), now: s.now }) !== "run") return;
  const gv = ctx.pack.people.gvOf(cls.id);
  if (gv === undefined) {
    ledger.finish(key, "failed", "the class has no GV");
    return;
  }
  try {
    const { plan, supplementary } = planFor(ctx, cls, s.week, s.monday, s.set);
    const next = round.round + 1;
    const args = planArgs(cls.id, s.week, gv, plan, supplementary, String(next));
    const moved = ctx.db
      .prepare("UPDATE f_weekly_plan_rounds SET round = ?, nonce = ?, ask_id = NULL, args_json = ?, at = ? WHERE class_id = ? AND iso_week = ? AND round = ? AND status = 'drafting'")
      .run(next, String(next), JSON.stringify(args), s.now.toISOString(), cls.id, s.week, round.round).changes;
    if (moved === 0) {
      ledger.finish(key, "done", "the round changed meanwhile");
      return;
    }
    const out = await ctx.pack.run({ action: POST_ACTION, args, requester: { kind: "scheduler" }, reason: `weekly plan ${cls.id} ${s.week}: drafted in shadow, asked for real` });
    if (out.askId !== undefined) {
      ctx.db.prepare("UPDATE f_weekly_plan_rounds SET ask_id = ? WHERE class_id = ? AND iso_week = ? AND round = ?").run(out.askId, cls.id, s.week, next);
      markAsked(ctx, cls.id, s.week, s.now);
    }
    ledger.finish(key, out.askId !== undefined ? "done" : "failed", out.status);
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/** Records the first time the GV was really asked about the class's week (kept across corrections). */
export function markAsked(ctx: Pick<Ctx, "db">, classId: string, week: string, at: Date): void {
  ctx.db.prepare("UPDATE f_weekly_plan_rounds SET asked_at = COALESCE(asked_at, ?) WHERE class_id = ? AND iso_week = ?").run(at.toISOString(), classId, week);
}

/** The draft the GV is asked about: the current round of the class's week. `askedAt`: when the GV was first really asked. */
export type Round = { round: number; nonce: string; askId?: string; askedAt?: Date; args: PlanPostArgs };

export function roundOf(ctx: Pick<Ctx, "db">, classId: string, week: string): Round | undefined {
  const r = ctx.db.prepare("SELECT round, nonce, ask_id, asked_at, args_json FROM f_weekly_plan_rounds WHERE class_id = ? AND iso_week = ?").get(classId, week) as
    | { round: number; nonce: string; ask_id: string | null; asked_at: string | null; args_json: string }
    | undefined;
  if (!r) return undefined;
  return {
    round: r.round,
    nonce: r.nonce,
    ...(r.ask_id === null ? {} : { askId: r.ask_id }),
    ...(r.asked_at === null ? {} : { askedAt: new Date(r.asked_at) }),
    args: planPostArgs.parse(JSON.parse(r.args_json)),
  };
}

/** The plan as it was approved (GV or BQL), when the round holds one. */
export function approvedOf(ctx: Pick<Ctx, "db">, classId: string, week: string): PlanPostArgs | undefined {
  const r = ctx.db.prepare("SELECT approved_json FROM f_weekly_plan_rounds WHERE class_id = ? AND iso_week = ? AND status = 'approved'").get(classId, week) as { approved_json: string | null } | undefined;
  return r?.approved_json ? planPostArgs.parse(JSON.parse(r.approved_json)) : undefined;
}

export function planArgs(classId: string, isoWeek: string, gvId: string, plan: Plan, supplementary: SupplementaryItem[], nonce: string): PlanPostArgs {
  const supplementaryCount = supplementary.length;
  return {
    classId,
    isoWeek,
    gvId,
    withSupplementary: supplementaryCount > 0,
    nonce,
    supplementaryCount,
    supplementaryTexts: supplementary.filter((i) => i.kind === "text").map((i) => i.text ?? ""),
    supplementaryPhotos: supplementary.filter((i) => i.kind === "photo").length,
    supplementaryFiles: supplementary.filter((i) => i.kind === "file").length,
    plan: { header: plan.header, days: plan.days, assignments: plan.assignments.map((a) => ({ ...a, dueAt: a.dueAt.toISOString() })) },
  };
}

