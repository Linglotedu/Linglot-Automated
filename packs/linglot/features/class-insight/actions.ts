import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, biText, defineAction, isoWeekVn, vnDate, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { LEVELS, levelOf, type ClassRecord } from "../../src/domain/classes.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import {
  briefOf,
  classFacts,
  classWeekText,
  FEATURE_ID,
  hhmm,
  isBehind,
  joinBi,
  nextSessionOf,
  pct,
  reasonsOf,
  recordReminder,
  remindedAt,
  reminderKey,
  renderBrief,
  waitingSteps,
  weekText,
  type ClassFacts,
  type Ctx,
} from "./engine.js";

export const REMIND_SEND_ACTION = "staff.remind.send";

const nonce = z.string().min(1).default(() => randomUUID());
/** The class's GV or TA, the management and chuyên môn. */
const CLASS_READERS = ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)", "role:ta(own-class)"] as const;
/**
 * Every class at once (`progress.overview`, `week.summary`): the management and chuyên môn. Their reach "multi" is above the
 * ceiling of a GV or TA, so in a family's group they get silence. GV and TA are listed so a question elsewhere gets a polite
 * answer instead of "Did you mean…?": the access table lets a read-only reply through, and `run` says it is not theirs.
 */
const ALL_CLASS_READERS = ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)"] as const;
const OVERSEERS = new Set(["admin", "bql", "chuyen_mon"]);

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("class-insight actions need their feature context");
  return ctx;
}

const NOT_YOURS: Bi = {
  vi: "Phần này chỉ ban quản lý và chuyên môn xem được. Lớp của {{you}} thì {{you}} hỏi “lớp <mã lớp> tuần này thế nào” nhé.",
  en: "Only the management and chuyên môn can see this. For your own class, ask “how is <class> this week”.",
};
const NO_CLASS: Bi = { vi: "Chưa có lớp nào đang học.", en: "There is no active class." };
const UNKNOWN_CLASS = (classId: string): Bi => ({
  vi: `{{Me}} không thấy lớp ${classId} đang học. {{You}} kiểm tra lại mã lớp giúp {{me}} nhé.`,
  en: `I cannot find an active class ${classId}. Please check the class code.`,
});

/**
 * True when the person asking may see what they ask for: an unscoped management or chuyên môn grant sees every class; a
 * grant scoped to a level or class sees only that level or class (and only when the request names it). The admin page
 * always may.
 */
function oversees(actx: ActionCtx, ctx: Ctx, want: { level?: string; classId?: string } = {}): boolean {
  const r = actx.requester;
  if (r.kind === "admin-page") return true;
  if (r.kind !== "person") return false;
  const roles = ctx.directory.rolesOf(r.zaloId).filter((x) => OVERSEERS.has(x.role));
  if (roles.some((x) => x.classId === undefined)) return true;
  const level = want.classId !== undefined ? levelOf(want.classId) : want.level;
  return roles.some((x) => x.classId !== undefined && (x.classId === want.classId || (level !== undefined && x.classId === level)));
}

// --- progress.overview ----------------------------------------------------------------------------------------------------

const overviewArgs = z.object({
  level: z.enum(LEVELS as [string, ...string[]]).optional(),
  classId: zClassId.optional(),
  behindOnly: z.boolean().optional(),
  nonce,
});
type OverviewArgs = z.infer<typeof overviewArgs>;

const classesFor = (ctx: Ctx, a: { level?: string | undefined; classId?: string | undefined }): ClassRecord[] =>
  ctx.pack.classes.list({ status: "active" }).filter((c) => (a.classId === undefined || c.id === a.classId) && (a.level === undefined || c.level === a.level));

const line = (f: ClassFacts, reasons: Bi[]): Bi => ({ vi: `- ${f.classId}: ${joinBi(reasons).vi}`, en: `- ${f.classId}: ${joinBi(reasons).en}` });

/** The overview: every class (or a level, or one class) with its facts; with `behindOnly`, only the classes behind and why. */
export function overviewText(ctx: Ctx, a: { level?: string | undefined; classId?: string | undefined; behindOnly?: boolean | undefined }): Bi {
  const now = ctx.clock.now();
  const classes = classesFor(ctx, a);
  if (classes.length === 0) {
    if (a.classId !== undefined) return UNKNOWN_CLASS(a.classId);
    return a.level !== undefined ? { vi: `Không có lớp ${a.level} nào đang học.`, en: `There is no active ${a.level} class.` } : NO_CLASS;
  }
  const facts = classes.map((c) => classFacts(ctx, c, now));
  const w = weekText(isoWeekVn(now));
  const where: Bi = a.level !== undefined ? { vi: ` khối ${a.level}`, en: ` ${a.level}` } : { vi: "", en: "" };
  const line70 = (f: ClassFacts): string => pct(ctx.settings.get<{ progress: { behindBelow: number } }>(f.classId).progress.behindBelow);
  if (a.behindOnly === true) {
    const behind = facts.filter((f) => isBehind(ctx, f));
    if (behind.length === 0) return { vi: `${cap(w.vi)}, các lớp${where.vi} đều ổn: không lớp nào dưới mức ${line70(facts[0] as ClassFacts)} bài đã nộp và lớp nào cũng có kế hoạch tuần.`, en: `For ${w.en}, every${where.en} class is fine: none is below ${line70(facts[0] as ClassFacts)} of the homework handed in, and each has its weekly plan.` };
    const others = facts.length - behind.length;
    const lines = behind.map((f) => line(f, reasonsOf(ctx, f, { all: false })));
    return {
      vi: [`${cap(w.vi)} có ${behind.length} lớp${where.vi} đang chậm:`, ...lines.map((l) => l.vi), others > 0 ? `Các lớp khác (${others}) ổn.` : ""].filter((x) => x !== "").join("\n"),
      en: [`${cap(w.en)}: ${behind.length}${where.en} class${behind.length === 1 ? " is" : "es are"} behind:`, ...lines.map((l) => l.en), others > 0 ? `The other ${others} ${others === 1 ? "is" : "are"} fine.` : ""].filter((x) => x !== "").join("\n"),
    };
  }
  const lines = facts.map((f) => line(f, reasonsOf(ctx, f, { all: true })));
  return {
    vi: [`Tiến độ các lớp${where.vi}, ${w.vi}:`, ...lines.map((l) => l.vi)].join("\n"),
    en: [`Progress of the${where.en} classes, ${w.en}:`, ...lines.map((l) => l.en)].join("\n"),
  };
}

const cap = (s: string): string => `${s[0]?.toUpperCase() ?? ""}${s.slice(1)}`;

/** "Lớp nào đang chậm?", "các lớp B2 tuần này nộp bài thế nào?": the management's and chuyên môn's view of every class. */
export const overviewAction = defineAction({
  id: "progress.overview",
  feature: FEATURE_ID,
  description: {
    vi: "Tiến độ tuần này của mọi lớp (hoặc một khối, một lớp): phần trăm bài đã nộp (các bài đã đến hạn hoặc sắp đến hạn), kế hoạch tuần, thống kê tuần trước, việc làm muộn, tin phụ huynh đang chờ. Chỉ đọc; chỉ ban quản lý và chuyên môn. level: A2, B1, B2, C1 hoặc IELTS khi hỏi một khối; classId: mã lớp như B2.2 khi hỏi một lớp; behindOnly: true khi hỏi lớp nào đang chậm (dưới mức bài đã nộp, hoặc chưa có kế hoạch tuần).",
    en: "This week's progress of every class (or one level, or one class): the share of homework handed in (work due or due soon), the weekly plan, last week's stats, steps done late, parent messages waiting. Read-only; the management and chuyên môn only. level: A2, B1, B2, C1 or IELTS for one level; classId: a class code such as B2.2 for one class; behindOnly: true when asked which classes are behind (below the line of work handed in, or no weekly plan).",
  },
  examples: [
    { vi: "Lớp nào đang chậm?", en: "which classes are behind?" },
    { vi: "Các lớp B2 tuần này nộp bài thế nào?", en: "how are the B2 classes doing with homework this week?" },
  ],
  readOnly: true,
  grounded: ["classId"],
  // Every class at once: above the ceiling of a GV or TA, so the access table refuses them anywhere.
  reach: "multi",
  args: overviewArgs,
  permission: [...ALL_CLASS_READERS],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: OverviewArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (!oversees(actx, ctx, { ...(a.level !== undefined ? { level: a.level } : {}), ...(a.classId !== undefined ? { classId: a.classId } : {}) })) return Promise.resolve(biMessage(NOT_YOURS));
    return Promise.resolve(biMessage(overviewText(ctx, a)));
  },
});

// --- class.week -----------------------------------------------------------------------------------------------------------

const classArgs = z.object({ classId: zClassId, nonce });
type ClassArgs = z.infer<typeof classArgs>;

/** "Lớp mình tuần này thế nào?", "sao C1.2 chưa có kế hoạch?": one class's week for its staff. */
export const classWeekAction = defineAction({
  id: "class.week",
  feature: FEATURE_ID,
  description: {
    vi: "Tuần này của một lớp: kế hoạch tuần (đã đăng, chờ duyệt hay chưa có), từng bài đã nộp bao nhiêu và ai chưa nộp, thống kê tuần trước, tin phụ huynh đang chờ, việc làm muộn. Chỉ đọc. classId: mã lớp như B2.2.",
    en: "One class's week: the weekly plan (posted, waiting or not made), how many handed in each assignment and who has not, last week's stats, parent messages waiting, steps done late. Read-only. classId: a class code such as B2.2.",
  },
  examples: [
    { vi: "Lớp B2.2 tuần này thế nào?", en: "how is B2.2 doing this week?" },
    { vi: "Sao C1.2 chưa có kế hoạch?", en: "why does C1.2 have no plan yet?" },
  ],
  readOnly: true,
  grounded: ["classId"],
  reach: "read",
  args: classArgs,
  permission: [...CLASS_READERS],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: ClassArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const cls = ctx.pack.classes.get(a.classId);
    if (cls?.status !== "active") return Promise.resolve(biMessage(UNKNOWN_CLASS(a.classId)));
    return Promise.resolve(biMessage(classWeekText(ctx, cls, ctx.clock.now())));
  },
});

// --- week.summary ---------------------------------------------------------------------------------------------------------

const summaryArgs = z.object({ nonce });

/** The week of every class in a few lines: work handed in, classes behind, stats, skipped steps, families waiting, late steps. */
export function summaryText(ctx: Ctx): Bi {
  const now = ctx.clock.now();
  const classes = ctx.pack.classes.list({ status: "active" });
  if (classes.length === 0) return NO_CLASS;
  const facts = classes.map((c) => classFacts(ctx, c, now));
  const week = isoWeekVn(now);
  const w = weekText(week);
  const expected = facts.reduce((n, f) => n + f.counted.reduce((m, x) => m + x.expected, 0), 0);
  const received = facts.reduce((n, f) => n + f.counted.reduce((m, x) => m + x.received, 0), 0);
  const behind = facts.filter((f) => isBehind(ctx, f)).map((f) => f.classId);
  const stats = { posted: [] as string[], waiting: [] as string[], skipped: [] as string[] };
  for (const f of facts) {
    if (f.lastStats === "posted" || f.lastStats === "by-person") stats.posted.push(f.classId);
    else if (f.lastStats === "waiting") stats.waiting.push(f.classId);
    else if (f.lastStats === "skipped") stats.skipped.push(f.classId);
  }
  const [y, m, d] = mondayOfIsoWeek(week).split("-").map(Number) as [number, number, number];
  const skipped = ctx.pack.steps.skippedSince(vnDate(y, m, d, 0, 0)).length;
  const waiting = facts.reduce((n, f) => n + f.waiting + f.openCases, 0);
  const lapses = facts.reduce((n, f) => n + f.lapses.length, 0);
  const vi = [`${cap(w.vi)}, ${facts.length} lớp đang học:`];
  const en = [`${cap(w.en)}, ${facts.length} active class${facts.length === 1 ? "" : "es"}:`];
  if (expected > 0) {
    vi.push(`- Bài đã nộp: ${pct(received / expected)} (${received}/${expected} lượt bài đã hoặc sắp đến hạn)`);
    en.push(`- Homework handed in: ${pct(received / expected)} (${received}/${expected} pieces due or due soon)`);
  } else {
    vi.push("- Bài đã nộp: chưa có bài nào đến hạn");
    en.push("- Homework handed in: nothing due yet");
  }
  vi.push(behind.length > 0 ? `- Lớp đang chậm: ${behind.join(", ")} (hỏi “lớp nào đang chậm” để xem lý do)` : "- Không lớp nào đang chậm");
  en.push(behind.length > 0 ? `- Classes behind: ${behind.join(", ")} (ask “which classes are behind” for the reasons)` : "- No class is behind");
  const part = (vi: string, en: string, list: string[]): Bi | undefined => (list.length > 0 ? { vi: `${list.length} ${vi} (${list.join(", ")})`, en: `${list.length} ${en} (${list.join(", ")})` } : undefined);
  const s = [part("đã đăng", "posted", stats.posted), part("chờ duyệt", "waiting", stats.waiting), part("không đăng", "not posted", stats.skipped)].filter((x): x is Bi => x !== undefined);
  vi.push(`- Thống kê tuần trước: ${s.length > 0 ? s.map((x) => x.vi).join("; ") : "chưa có"}`);
  en.push(`- Last week's stats: ${s.length > 0 ? s.map((x) => x.en).join("; ") : "none yet"}`);
  vi.push(`- Việc bị bỏ qua khi máy tắt: ${skipped}`);
  en.push(`- Steps skipped while the computer was off: ${skipped}`);
  vi.push(`- Tin phụ huynh đang chờ người trả lời: ${waiting}`);
  en.push(`- Parent messages waiting for a person: ${waiting}`);
  vi.push(`- Việc làm muộn: ${lapses}`);
  en.push(`- Steps done late: ${lapses}`);
  return { vi: vi.join("\n"), en: en.join("\n") };
}

/** "Tuần này ổn không Vinh?": every feature's facts of the week in a few lines. */
export const summaryAction = defineAction({
  id: "week.summary",
  feature: FEATURE_ID,
  description: {
    vi: "Tóm tắt tuần này của cả trung tâm: phần trăm bài đã nộp, lớp đang chậm, thống kê tuần trước đã đăng hay đang chờ, việc bị bỏ qua khi máy tắt, tin phụ huynh đang chờ, việc làm muộn. Chỉ đọc; chỉ ban quản lý và chuyên môn.",
    en: "A summary of the whole centre's week: the share of homework handed in, classes behind, last week's stats posted or waiting, steps skipped while the computer was off, parent messages waiting, steps done late. Read-only; the management and chuyên môn only.",
  },
  examples: [
    { vi: "Tuần này ổn không Vinh?", en: "how's the week going?" },
    { vi: "tóm tắt tuần này", en: "summary of this week" },
  ],
  readOnly: true,
  reach: "multi",
  args: summaryArgs,
  permission: [...ALL_CLASS_READERS],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (!oversees(actx, ctx)) return Promise.resolve(biMessage(NOT_YOURS));
    return Promise.resolve(biMessage(summaryText(ctx)));
  },
});

// --- brief.show -----------------------------------------------------------------------------------------------------------

/** "Cho anh brief lớp tối nay": the brief of the class's next lesson (the same one the GV gets 30 minutes before). */
export const briefAction = defineAction({
  id: "brief.show",
  feature: FEATURE_ID,
  description: {
    vi: "Ghi chú trước buổi học của một lớp (cùng nội dung {{me}} gửi giáo viên 30 phút trước buổi học): thống kê tuần trước, bạn cần khen, bạn còn thiếu bài, bạn có bài về nhà cao hơn hẳn bài kiểm tra (để hỏi thêm), học viên mới. Chỉ đọc. classId: mã lớp như B2.2.",
    en: "The pre-class brief of one class (the same one I send the GV 30 minutes before a lesson): last week's stats, who to praise, who is missing work, students whose homework is far above their latest test (to ask about), new students. Read-only. classId: a class code such as B2.2.",
  },
  examples: [
    { vi: "Cho anh brief lớp B2.2 tối nay", en: "brief for B2.2 tonight" },
    { vi: "brief lớp B1.7", en: "brief B1.7" },
  ],
  readOnly: true,
  grounded: ["classId"],
  reach: "read",
  args: classArgs,
  permission: [...CLASS_READERS],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: ClassArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const cls = ctx.pack.classes.get(a.classId);
    if (cls?.status !== "active") return Promise.resolve(biMessage(UNKNOWN_CLASS(a.classId)));
    const now = ctx.clock.now();
    return Promise.resolve(biMessage(renderBrief(ctx, briefOf(ctx, cls.id, now, nextSessionOf(ctx, cls.id, now)))));
  },
});

// --- staff.remind (two steps) -----------------------------------------------------------------------------------------------

const zBi = z.object({ vi: z.string().min(1).max(300), en: z.string().min(1).max(300) });
const sendArgs = z.object({
  classId: zClassId,
  gvId: z.string().min(1),
  steps: z.array(z.object({ key: z.string().min(1).max(60), what: zBi })).min(1).max(10),
  key: z.string().min(1).max(400),
  by: z.string().min(1),
  nonce,
});
type SendArgs = z.infer<typeof sendArgs>;

const whatOf = (a: Pick<SendArgs, "steps">): Bi => joinBi(a.steps.map((s) => s.what), ", ");

/** Step two: after the management's 'đúng', one direct message to the GV naming what waits. */
function sendRun(actx: ActionCtx, a: SendArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const now = ctx.clock.now();
  const done = remindedAt(ctx, a.key);
  if (done) return Promise.resolve(biMessage({ vi: `{{Me}} đã nhắc giáo viên lớp ${a.classId} việc này lúc ${hhmm(done)} hôm nay rồi ạ.`, en: `I reminded ${a.classId}'s GV of this at ${hhmm(done)} today already.` }));
  const b = ctx.templates.both("staff-remind", { classId: a.classId, what: whatOf(a) });
  actx.send({ threadId: a.gvId, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:staff-remind:${a.key}`, priority: 1 });
  const shadow = actx.mode === "shadow";
  if (!shadow) recordReminder(ctx, a.key, a.classId, a.gvId, a.by, now);
  return Promise.resolve(
    biMessage({
      vi: `${shadow ? "(Chế độ thử: chỉ là bản nháp.) " : ""}{{Me}} đã nhắn riêng giáo viên lớp ${a.classId}: ${whatOf(a).vi}.`,
      en: `${shadow ? "(Trial mode: a draft only.) " : ""}I messaged ${a.classId}'s GV privately: ${whatOf(a).en}.`,
    }),
  );
}

export const remindSendAction = defineAction({
  id: REMIND_SEND_ACTION,
  feature: FEATURE_ID,
  args: sendArgs,
  permission: ["role:bql", "role:admin"],
  scope: (a) => a.classId,
  internal: true,
  idempotencyKey: (a) => a.nonce,
  // The read-back: the person who asked answers 'đúng' (or the code) before anything reaches the GV.
  requiresApproval: (a) => ({ zaloIds: [a.by] }),
  describeVi: (a) => `{{Me}} nhắn riêng giáo viên lớp ${a.classId} nhắc: ${whatOf(a).vi}. Đúng không ạ?`,
  describeEn: (a) => `I will message ${a.classId}'s GV privately about: ${whatOf(a).en}. Is that right?`,
  run: sendRun,
});

const remindArgs = z.object({ classId: zClassId, nonce });
type RemindArgs = z.infer<typeof remindArgs>;

/** Step one: finds what the class's GV is waited on for and reads it back; nothing is sent here. */
async function remindRun(actx: ActionCtx, a: RemindArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  const by = r.kind === "person" ? r.zaloId : r.kind;
  const cls = ctx.pack.classes.get(a.classId);
  if (cls?.status !== "active") return biMessage(UNKNOWN_CLASS(a.classId));
  const gvId = ctx.pack.people.gvOf(a.classId);
  if (gvId === undefined) return biMessage({ vi: `Lớp ${a.classId} chưa có giáo viên trong hệ thống nên {{me}} chưa nhắn được ai.`, en: `${a.classId} has no GV on record, so there is nobody to message.` });
  const now = ctx.clock.now();
  const steps = waitingSteps(ctx, a.classId, now);
  if (steps.length === 0) {
    return biMessage({ vi: `Lớp ${a.classId} hiện không có việc nào đang chờ giáo viên, nên {{me}} không nhắn gì.`, en: `Nothing is waiting on ${a.classId}'s GV right now, so I sent nothing.` });
  }
  const key = reminderKey(a.classId, now, steps);
  const done = remindedAt(ctx, key);
  if (done) return biMessage({ vi: `{{Me}} đã nhắc giáo viên lớp ${a.classId} việc này lúc ${hhmm(done)} hôm nay rồi ạ.`, en: `I reminded ${a.classId}'s GV of this at ${hhmm(done)} today already.` });
  const out = await ctx.pack.run({
    action: REMIND_SEND_ACTION,
    args: { classId: a.classId, gvId, steps, key, by, nonce: a.nonce },
    requester: r,
    reason: `staff.remind ${a.classId}`,
  });
  return out.messageVi !== undefined ? { messageVi: out.messageVi, ...(out.messageEn !== undefined ? { messageEn: out.messageEn } : {}) } : {};
}

/** "Nhắc cô lớp C1.2 duyệt kế hoạch": the management nudges a GV about what waits; read back before it goes. */
export const remindAction = defineAction({
  id: "staff.remind",
  feature: FEATURE_ID,
  description: {
    vi: "Nhắn riêng giáo viên của một lớp nhắc những việc đang chờ họ (duyệt kế hoạch tuần, duyệt thống kê, trả lời phụ huynh). {{Me}} đọc lại việc sẽ nhắc và chờ “đúng” rồi mới gửi; mỗi việc một lần một ngày. Chỉ ban quản lý. classId: mã lớp như B2.2.",
    en: "Messages a class's GV privately about what is waiting on them (approving the weekly plan or the stats, answering parents). I read back what I will remind them of and wait for “ok”; once a day for the same steps. The management only. classId: a class code such as B2.2.",
  },
  examples: [
    { vi: "Nhắc cô lớp C1.2 duyệt kế hoạch giúp chị", en: "remind the C1.2 teacher to approve the plan" },
    { vi: "nhắc giáo viên lớp B2.2", en: "remind the teacher of B2.2" },
  ],
  grounded: ["classId"],
  reach: "class",
  args: remindArgs,
  permission: ["role:bql", "role:admin"],
  scope: (a) => a.classId,
  // The first step only finds what waits; the read-back of step two is the one question the person answers.
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `nhắc giáo viên lớp ${a.classId} việc đang chờ`,
  describeEn: (a) => `remind ${a.classId}'s GV of what is waiting`,
  run: remindRun,
});

export const classInsightActions: AnyActionDef[] = [overviewAction, classWeekAction, summaryAction, briefAction, remindAction, remindSendAction];
