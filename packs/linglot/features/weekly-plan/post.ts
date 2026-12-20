import { biText, foldVi, type IncomingEvent, type Mode } from "@linglot/core";
import { addDays, vnDay, weekdayOf } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import type { SheetBlock } from "../../src/sheets/class-sheets.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { ddmmOf, renderPlan, withoutSupplementary } from "./draft.js";
import { approvedOf, atLeast, atTime, comingWeek, dayTimeText, deadlineOf, FEATURE_ID, hasLessons, ledgerOf, modeOf, msgOf, POST_WITHOUT_SUPPLEMENTARY_ACTION, roundOf, runSteps, whenOf, type Ctx, type Step } from "./engine.js";
import type { WeeklyPlanSettings } from "./settings.js";

/** The rule a GV breaks by not having the week's plan posted by Sunday 10:00. */
export const PLAN_RULE = "Điều 19 b";

export const postKey = (classId: string, week: string): string => `post:${classId}:${week}`;
const postDraftKey = (classId: string, week: string): string => `post-draft:${classId}:${week}`;
export const gvReminderKey = (classId: string, week: string): string => `gv-reminder:${classId}:${week}`;
export const bqlKey = (classId: string, week: string): string => `bql-decision:${classId}:${week}`;
export const deadlineKey = (classId: string, week: string): string => `deadline:${classId}:${week}`;

/** What the post sends carries these keys: the plan text, then each supplementary item by its number. */
export const POST_KEY_PREFIX = `${FEATURE_ID}:plan:`;
export const planSendKey = (classId: string, week: string, seq?: number): string => `${POST_KEY_PREFIX}${classId}:${week}${seq === undefined ? "" : `:${seq}`}`;

const HALF_DAY = 12 * 3_600_000;
const SHEET_TAB = "KẾ HOẠCH";

// --- the post -------------------------------------------------------------------------------------------------------------

/** The week's number in the class: the week of its start date is week 1 (the ISO week number when the class has no start date). */
export function weekNumberOf(cls: ClassRecord, isoWeek: string): number {
  const monday = mondayOfIsoWeek(isoWeek);
  if (cls.startDate === undefined) return Number(isoWeek.slice(6));
  const first = addDays(cls.startDate, 1 - weekdayOf(cls.startDate));
  const days = Math.round((Date.parse(`${monday}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000);
  return Math.max(1, Math.floor(days / 7) + 1);
}

/** The KẾ HOẠCH block of the week: a header, the column names, then one row for each day with tasks. */
export function planBlock(cls: ClassRecord, isoWeek: string, plan: { days: { label: { vi: string; en: string }; tasks: string[] }[] }): SheetBlock {
  const monday = mondayOfIsoWeek(isoWeek);
  return {
    tab: SHEET_TAB,
    header: `KẾ HOẠCH TUẦN ${weekNumberOf(cls, isoWeek)} LỚP ${cls.id} (${ddmmOf(monday)}–${ddmmOf(addDays(monday, 6))})`,
    rows: [["Ngày", "Việc của học sinh"], ...plan.days.filter((d) => d.tasks.length > 0).map((d) => [d.label.vi, d.tasks.join("; ")])],
  };
}

async function writeSheet(ctx: Ctx, cls: ClassRecord, isoWeek: string, plan: Parameters<typeof planBlock>[2], mode: Mode): Promise<void> {
  try {
    const out = await ctx.pack.sheets.writeBlock(cls.id, planBlock(cls, isoWeek, plan), { feature: FEATURE_ID, mode });
    if (out.state === "skipped") ctx.log.warn({ classId: cls.id, week: isoWeek, reason: out.reasonEn }, "the KẾ HOẠCH block was not written");
  } catch (err) {
    ctx.log.warn({ classId: cls.id, week: isoWeek, err: msgOf(err) }, "the KẾ HOẠCH block was not written");
  }
}

function alertNotPosted(ctx: Ctx, cls: ClassRecord, week: string, why: { vi: string; en: string }): void {
  const monday = ddmmOf(mondayOfIsoWeek(week));
  ctx.pack.alert({
    level: "warn",
    key: `plan-not-posted:${cls.id}:${week}`,
    titleVi: `Kế hoạch tuần ${monday} của lớp ${cls.id} chưa được đăng`,
    detailVi: `${why.vi} Nhờ trợ giảng hoặc ban quản lý đăng kế hoạch lên nhóm chính của lớp ${cls.id} bằng tay.`,
    titleEn: `The plan for the week of ${monday} of class ${cls.id} was not posted`,
    detailEn: `${why.en} Ask the TA or the management to post the plan in the main group of class ${cls.id} by hand.`,
  });
}

/**
 * Posts the week's plan once it is approved, inside the window from `postAt` to the deadline: the plan, then each
 * supplementary item in order, then the week's homework and the KẾ HOẠCH block. The step claim makes it run once, so the
 * tick and an approval that arrives inside the window can both call it. Nothing is posted outside shadow-free modes or
 * after the deadline; a class without exactly one main group gets an alert and no post.
 */
export async function postWeek(ctx: Ctx, cls: ClassRecord, week: string, mode: Mode): Promise<void> {
  if (mode === "off" || mode === "shadow") return;
  const set = ctx.settings.get<WeeklyPlanSettings>(cls.id);
  const monday = mondayOfIsoWeek(week);
  const now = ctx.clock.now();
  const dueAt = whenOf(monday, set.postAt);
  const until = deadlineOf(set, week);
  if (now.getTime() < dueAt.getTime() || now.getTime() >= until.getTime()) return;
  const row = ctx.pack.weeks.get(cls.id, week);
  if (row?.status !== "approved") return;
  const ledger = ledgerOf(ctx);
  const key = postKey(cls.id, week);
  if (ledger.claim(key, { dueAt, until: atLeast(until, dueAt), now }) !== "run") return;
  let plan: { vi: string; en: string } = { vi: row.planText ?? "", en: row.planText ?? "" };
  // The exact plan that was approved (stored with the approval), never a later edit of the round. A week approved before
  // approvals were stored falls back to the current round.
  const approved = approvedOf(ctx, cls.id, week);
  const found = approved ? { args: approved } : roundOf(ctx, cls.id, week);
  // Approved without supplementary work (BQL's decision): the plan must not announce or schedule any.
  const round = found && row.supplementary.length === 0 ? { ...found, args: { ...found.args, plan: withoutSupplementary(found.args.plan) } } : found;
  if (round) plan = { vi: renderPlan(round.args.plan, "vi"), en: renderPlan(round.args.plan, "en") };
  try {
    const main = ctx.pack.classes.mainGroupOf(cls.id);
    if (!main.ok) {
      ledger.finish(key, "failed", main.reason.en);
      alertNotPosted(ctx, cls, week, main.reason);
      return;
    }
    const b = ctx.templates.both("plan-post", { plan });
    ctx.send({ threadId: main.groupId, threadKind: "group", ...biText(b) }, { priority: 0, idempotencyKey: planSendKey(cls.id, week), deadline: until });
    row.supplementary.forEach((item, i) => {
      // A file's stored text is its name, which Zalo shows on the file itself: no separate message for it.
      const text = item.text === undefined || item.text === "" || item.kind === "file" ? {} : { text: item.text };
      const media = item.kind === "photo" ? { images: [item.mediaRef ?? ""] } : item.kind === "file" ? { files: [item.mediaRef ?? ""] } : {};
      ctx.send({ threadId: main.groupId, threadKind: "group", ...text, ...media }, { priority: 0, idempotencyKey: planSendKey(cls.id, week, i + 1), deadline: until });
    });
    ctx.pack.weeks.upsert(cls.id, week, { status: "posted", planPostedAt: now.toISOString() }, FEATURE_ID);
    ctx.pack.emit("week.posted", { classId: cls.id, isoWeek: week, by: "bot", at: now });
    for (const a of round?.args.plan.assignments ?? []) {
      ctx.pack.weeks.addAssignment({ classId: cls.id, isoWeek: week, kind: a.kind, title: a.title, dueAt: new Date(a.dueAt), ...(a.sessionId === undefined ? {} : { sessionId: a.sessionId }) });
    }
    ledger.finish(key, "done");
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
  if (round) await writeSheet(ctx, cls, week, round.args.plan, mode);
}

// --- the tick: post, GV reminder, BQL decision, deadline ---------------------------------------------------------------------

/** Shadow: at the posting time the KẾ HOẠCH block is stored as a draft, once; nothing else is done. */
async function shadowSheet(ctx: Ctx, cls: ClassRecord, s: Step): Promise<void> {
  const dueAt = whenOf(s.monday, s.set.postAt);
  const until = deadlineOf(s.set, s.week);
  const round = roundOf(ctx, cls.id, s.week);
  if (!round || s.now.getTime() >= until.getTime() || s.now.getTime() < dueAt.getTime()) return;
  const ledger = ledgerOf(ctx);
  const key = postDraftKey(cls.id, s.week);
  if (ledger.claim(key, { dueAt, until: atLeast(until, dueAt), now: s.now }) !== "run") return;
  await writeSheet(ctx, cls, s.week, round.args.plan, "shadow");
  ledger.finish(key, "done", "shadow: the sheet block was drafted");
}

function gvReminder(ctx: Ctx, cls: ClassRecord, s: Step): void {
  const ledger = ledgerOf(ctx);
  const key = gvReminderKey(cls.id, s.week);
  const dueAt = whenOf(s.monday, s.set.gvReminderAt);
  const until = deadlineOf(s.set, s.week);
  if (s.now.getTime() >= until.getTime()) return;
  if (ledger.claim(key, { dueAt, until: atLeast(until, dueAt), now: s.now }) !== "run") return;
  // A GV first asked after the reminder time (the feature was switched on late) has the fresh ask itself: no reminder too.
  const askedAt = roundOf(ctx, cls.id, s.week)?.askedAt;
  if (askedAt === undefined || askedAt.getTime() >= dueAt.getTime() || ctx.pack.weeks.get(cls.id, s.week)?.status !== "drafting") {
    ledger.finish(key, "done", "no reminder needed: the plan was approved, posted, or the GV was never asked");
    return;
  }
  const gv = ctx.pack.people.gvOf(cls.id);
  if (gv === undefined) {
    ledger.finish(key, "failed", "the class has no GV");
    return;
  }
  try {
    const b = ctx.templates.both("plan-reminder", {
      classId: cls.id,
      from: ddmmOf(s.monday),
      to: ddmmOf(addDays(s.monday, 6)),
      deadline: dayTimeText(s.set.deadline),
      deadlineDate: ddmmOf(vnDay(deadlineOf(s.set, s.week))),
    });
    ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:${key}`, priority: 1, deadline: until });
    ledger.finish(key, "done");
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

async function bqlDecision(ctx: Ctx, cls: ClassRecord, s: Step): Promise<void> {
  const ledger = ledgerOf(ctx);
  const key = bqlKey(cls.id, s.week);
  const dueAt = whenOf(s.monday, s.set.bqlDecisionAt);
  const until = deadlineOf(s.set, s.week);
  if (s.now.getTime() >= until.getTime()) return;
  if (ledger.claim(key, { dueAt, until: atLeast(until, dueAt), now: s.now }) !== "run") return;
  const round = roundOf(ctx, cls.id, s.week);
  if (!round || round.askedAt === undefined || round.askedAt.getTime() >= dueAt.getTime() || ctx.pack.weeks.get(cls.id, s.week)?.status !== "drafting") {
    ledger.finish(key, "done", "no decision needed: the plan was approved, posted, or the GV was never asked");
    return;
  }
  try {
    const out = await ctx.pack.run({
      action: POST_WITHOUT_SUPPLEMENTARY_ACTION,
      args: { classId: cls.id, isoWeek: s.week, nonce: round.nonce, plan: { vi: renderPlan(round.args.plan, "vi"), en: renderPlan(round.args.plan, "en") } },
      requester: { kind: "scheduler" },
      reason: `weekly plan ${cls.id} ${s.week}: the GV did not approve`,
    });
    if (out.status === "awaiting_confirmation" || out.status === "done" || out.status === "duplicate") ledger.finish(key, "done", out.status);
    else {
      ledger.finish(key, "failed", out.messageEn ?? out.status);
      ctx.log.warn({ classId: cls.id, week: s.week, status: out.status, message: out.messageEn }, "weekly plan: BQL was not asked");
    }
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/** 10:00: a plan still not posted is skipped, BQL is warned and, when the GV was asked and never approved, a fact is recorded. */
function deadlineStep(ctx: Ctx, cls: ClassRecord, s: Step): void {
  const ledger = ledgerOf(ctx);
  const key = deadlineKey(cls.id, s.week);
  const dueAt = deadlineOf(s.set, s.week);
  if (ledger.claim(key, { dueAt, until: new Date(dueAt.getTime() + HALF_DAY), now: s.now }) !== "run") return;
  const week = ctx.pack.weeks.get(cls.id, s.week);
  if (week?.status === "posted" || week?.status === "closed" || week?.status === "skipped" || week?.postedByPerson !== undefined) {
    ledger.finish(key, "done", week.status === "skipped" ? "already skipped (dropped late)" : "posted");
    return;
  }
  const approved = week?.status === "approved";
  const round = roundOf(ctx, cls.id, s.week);
  // Drafted while the feature was in shadow and never really asked: nobody is at fault, BQL is told to post by hand.
  const neverAsked = round !== undefined && round.askedAt === undefined;
  // A GV asked only on Sunday morning (the feature was switched on late) had no fair chance: no fact.
  const askedInTime = round?.askedAt !== undefined && round.askedAt.getTime() <= whenOf(s.monday, s.set.postAt).getTime();
  const asked = round !== undefined && !neverAsked;
  // The post step already told BQL why it could not post (no main group): the same alert is not raised twice.
  const told = (ctx.db.prepare("SELECT state FROM f_weekly_plan_steps WHERE \"key\" = ?").get(postKey(cls.id, s.week)) as { state: string } | undefined)?.state === "failed";
  ctx.pack.weeks.upsert(cls.id, s.week, { status: "skipped" }, FEATURE_ID);
  if (told) {
    // nothing more to say
  } else if (approved) {
    alertNotPosted(ctx, cls, s.week, { vi: "Giáo viên đã duyệt nhưng Linglot không đăng được trước 10:00.", en: "The GV approved it but Linglot could not post it before 10:00." });
  } else if (neverAsked) {
    ctx.pack.alert({
      level: "info",
      key: `plan-not-posted:${cls.id}:${s.week}`,
      titleVi: `Kế hoạch tuần ${ddmmOf(s.monday)} của lớp ${cls.id} chưa được đăng`,
      detailVi: `Kế hoạch tuần này được soạn khi tính năng còn ở chế độ thử, nên giáo viên chưa được hỏi duyệt và không có lỗi gì. Nhờ trợ giảng hoặc ban quản lý đăng kế hoạch lên nhóm chính của lớp ${cls.id} bằng tay.`,
      titleEn: `The plan for the week of ${ddmmOf(s.monday)} of class ${cls.id} was not posted`,
      detailEn: `This week's plan was drafted while the feature was in trial mode, so the GV was never asked to approve it and is not at fault. Ask the TA or the management to post the plan in the main group of class ${cls.id} by hand.`,
    });
  } else if (asked) {
    alertNotPosted(ctx, cls, s.week, { vi: "Giáo viên chưa duyệt và ban quản lý chưa quyết định, nên Linglot không đăng.", en: "The GV did not approve it and the management did not decide, so Linglot did not post it." });
    const gv = cls.gvId ?? ctx.pack.people.gvOf(cls.id);
    if (gv !== undefined && askedInTime) {
      ctx.pack.lapses.observe({
        personId: gv,
        classId: cls.id,
        rule: PLAN_RULE,
        subjectKey: `${cls.id}:${s.week}`,
        evidence: `Kế hoạch tuần ${ddmmOf(s.monday)} không được duyệt và đăng trước 10:00 Chủ nhật / The plan for the week of ${ddmmOf(s.monday)} was not approved and posted by 10:00 on Sunday`,
        coveredByBot: false,
        shadow: false,
      });
    }
  } else {
    alertNotPosted(ctx, cls, s.week, { vi: "Linglot chưa soạn được kế hoạch tuần này (bot không chạy lúc soạn, hoặc lớp chưa có giáo viên).", en: "Linglot could not draft this week's plan (the bot was not running at the drafting time, or the class has no GV)." });
  }
  ledger.finish(key, "done", approved ? "approved but not posted" : neverAsked ? "drafted in shadow, never asked" : asked ? "not approved" : "never drafted");
}

/** The steps of the week from Sunday morning on: the post, the GV's reminder, BQL's decision and the 10:00 check. */
export async function sundaySteps(ctx: Ctx, cls: ClassRecord, s: Step): Promise<void> {
  if (s.mode === "off") return;
  if (s.mode === "shadow") {
    await runSteps(ctx, cls, s.week, [["post-draft", () => shadowSheet(ctx, cls, s)]]);
    return;
  }
  await runSteps(ctx, cls, s.week, [
    ["post", () => postWeek(ctx, cls, s.week, s.mode)],
    ["gv-reminder", () => gvReminder(ctx, cls, s)],
    ["bql-decision", () => bqlDecision(ctx, cls, s)],
    ["deadline", () => deadlineStep(ctx, cls, s)],
  ]);
}

// --- a person posted the plan first -------------------------------------------------------------------------------------------

/**
 * A staff member of the class writes the week's plan in its main group (its heading "KẾ HOẠCH TUẦN", with or without
 * diacritics, in any Unicode form) from Saturday 18:00 on: the bot does not post its own, and no fact is recorded (parent §6.12).
 */
export function onGroupText(ctx: Ctx, e: IncomingEvent): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  if (e.kind !== "message" || e.threadKind !== "group" || e.fromSelf === true || !e.text) return;
  if (!foldVi(e.text).includes("ke hoach tuan")) return;
  const g = ctx.directory.group(e.threadId);
  if (!g?.active || g.classId === undefined) return;
  const cls = ctx.pack.classes.get(g.classId);
  if (!cls || cls.status !== "active" || g.kind !== (cls.kind === "one_to_one" ? "one_to_one" : "main")) return;
  if (!ctx.pack.people.isStaffOf(e.senderId, cls.id)) return;
  const { week, monday } = comingWeek(e.at);
  const set = ctx.settings.get<WeeklyPlanSettings>(cls.id);
  if (e.at.getTime() < whenOf(monday, set.draftAt).getTime() || e.at.getTime() >= atTime(monday, "00:00").getTime()) return;
  if (!hasLessons(ctx, cls.id, monday)) return;
  const row = ctx.pack.weeks.get(cls.id, week);
  if (row?.status === "posted" || row?.postedByPerson !== undefined) return;
  ledgerOf(ctx).markByPerson(postKey(cls.id, week), e.senderId, e.at);
  ctx.pack.weeks.upsert(cls.id, week, { postedByPerson: { by: e.senderId, at: e.at.toISOString() }, ...(mode === "shadow" ? {} : { status: "posted" as const }) }, FEATURE_ID);
  ctx.pack.emit("week.posted", { classId: cls.id, isoWeek: week, by: e.senderId, at: e.at });
}

// --- a post that missed its deadline ----------------------------------------------------------------------------------------------

/**
 * The outbox flags a message past its deadline as late but still sends it. A plan that waited in the queue past Sunday 10:00
 * (the bot or the channel was down) is dropped here, before it is sent, and BQL is told (Review Focus 1).
 */
export function onSendLate(ctx: Ctx, e: { outboxId: string }): void {
  const row = ctx.db.prepare("SELECT feature, idempotency_key AS key, state FROM outbox WHERE id = ?").get(e.outboxId) as { feature: string; key: string; state: string } | undefined;
  if (row?.feature !== FEATURE_ID || row.state !== "queued" || !row.key.startsWith(POST_KEY_PREFIX)) return;
  if (!ctx.pack.cancelQueued(e.outboxId, FEATURE_ID, "past the Sunday deadline: not posted")) return;
  const [classId, week, seq] = row.key.slice(POST_KEY_PREFIX.length).replace(/#\d+$/u, "").split(":") as [string, string, string | undefined];
  if (seq === undefined) ctx.pack.weeks.upsert(classId, week, { status: "skipped" }, FEATURE_ID);
  ctx.pack.alert({
    level: "warn",
    key: `plan-late:${classId}:${week}`,
    titleVi: `Kế hoạch tuần ${ddmmOf(mondayOfIsoWeek(week))} của lớp ${classId} quá hạn đăng nên bị huỷ`,
    detailVi: `Tin đăng kế hoạch (hoặc bài bổ trợ) của lớp ${classId} còn nằm trong hàng đợi sau 10:00 Chủ nhật (bot hoặc kết nối Zalo bị gián đoạn), nên Linglot không gửi nữa. Nhờ trợ giảng hoặc ban quản lý đăng bằng tay.`,
    titleEn: `The plan for the week of ${ddmmOf(mondayOfIsoWeek(week))} of class ${classId} missed its deadline and was dropped`,
    detailEn: `The plan post (or the supplementary work) of class ${classId} was still queued after 10:00 on Sunday (the bot or the Zalo connection was down), so Linglot did not send it. Ask the TA or the management to post it by hand.`,
  });
}
