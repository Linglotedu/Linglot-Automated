import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, isoWeekVn, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { addDays, assertDate, vnDay } from "../../src/domain/calendar.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { DEFAULT_THRESHOLDS, matchStudent } from "../../src/matching.js";
import {
  atTime,
  claimClassReminder,
  classReminderOf,
  dayText,
  FEATURE_ID,
  hhmm,
  itemText,
  joinBi,
  KIND_NAMES,
  missingWork,
  nudgedRecently,
  openAssignments,
  reminderDay,
  ROUND_ACTION,
  select,
  sendNudge,
  sendTimeOf,
  whenOf,
  type Ctx,
  type MissingWork,
} from "./engine.js";
import type { NudgesSettings } from "./settings.js";

export const REMIND_CLASS_ACTION = "homework.remindClass";
export const REMIND_CLASS_SEND_ACTION = "homework.remindClass.send";

const nonce = z.string().min(1).default(() => randomUUID());
const ISO_WEEK = /^\d{4}-W\d{2}$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const DAY = 86_400_000;
/** The class's GV or TA, and the management. */
const CLASS_STAFF = ["role:bql", "role:admin", "role:gv(own-class)", "role:ta(own-class)"] as const;
const MANAGEMENT_ROLES = new Set(["admin", "bql", "chuyen_mon"]);
const KINDS = ["workbook", "k12", "shadowing", "summary", "notebook", "supplementary"] as const;
const zKind = z.enum(KINDS);
const TRIAL: Bi = { vi: "(Chế độ thử: chưa gửi gì, chỉ lưu bản nháp.) ", en: "(Trial mode: nothing was sent, only drafts were kept.) " };

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("nudges actions need their feature context");
  return ctx;
}

const names = (list: { name: string }[]): string => list.map((m) => m.name).join(", ");
const withTrial = (actx: ActionCtx, b: Bi): ActionResult => biMessage(actx.mode === "shadow" ? { vi: `${TRIAL.vi}${b.vi}`, en: `${TRIAL.en}${b.en}` } : b);

// --- nudges.round (started by the tick) --------------------------------------------------------------------------------------

const entry = z.object({ studentId: z.string().min(1), name: z.string().min(1), assignmentIds: z.array(z.string().min(1)).min(1).max(20) });
type Entry = z.infer<typeof entry>;
const roundArgs = z.object({ classId: zClassId, isoWeek: z.string().regex(ISO_WEEK), weekday: z.number().int().min(1).max(7), entries: z.array(entry).min(1).max(80) });
type RoundArgs = z.infer<typeof roundArgs>;

/**
 * The entries of a round or a class reminder, checked again when they run (an approval may come later): only items still
 * missing and open, not named to the student within `repeatHours`, and never a student paused in the meantime.
 */
function stillDue(ctx: Ctx, classId: string, entries: Entry[], o: { kind?: (typeof KINDS)[number]; withinMs?: number; shadow: boolean }): MissingWork[] {
  const now = ctx.clock.now();
  const at = sendTimeOf(ctx, now) ?? now;
  const fresh = new Map(missingWork(ctx, classId, now, { ...(o.kind ? { kind: o.kind } : {}), ...(o.withinMs !== undefined ? { withinMs: o.withinMs } : {}) }).map((m) => [m.studentId, m]));
  return entries.flatMap((e) => {
    const m = fresh.get(e.studentId);
    if (!m || ctx.pack.families.pausedUntil(e.studentId) !== undefined) return [];
    const items = m.items.filter((i) => e.assignmentIds.includes(i.assignment.id) && !nudgedRecently(ctx, classId, e.studentId, i.assignment.id, at, o.shadow));
    return items.length > 0 ? [{ ...m, items }] : [];
  });
}

function roundRun(actx: ActionCtx, a: RoundArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const shadow = actx.mode === "shadow";
  const set = ctx.settings.get<NudgesSettings>(a.classId);
  const sent: MissingWork[] = [];
  for (const m of stillDue(ctx, a.classId, a.entries, { withinMs: set.withinDays * DAY, shadow })) {
    const out = sendNudge(ctx, { studentId: m.studentId, name: m.name, classId: a.classId, items: m.items, key: `${FEATURE_ID}:round-${a.weekday}:${a.classId}:${a.isoWeek}:${m.studentId}`, shadow, source: "round", by: "scheduler" });
    if (out.ok) sent.push(m);
  }
  return Promise.resolve(withTrial(actx, { vi: `Đã nhắc riêng ${sent.length} bạn lớp ${a.classId}${sent.length > 0 ? `: ${names(sent)}` : ""}.`, en: `Nudged ${sent.length} students of ${a.classId}${sent.length > 0 ? `: ${names(sent)}` : ""}.` }));
}

/**
 * A round of nudges (Tuesday and Thursday 19:00, Saturday 17:00): one message in each listed student's family group naming
 * exactly what is missing. Started only by the tick. In shadow the messages are drafts; in confirm the class's GV approves
 * the list first; in auto they go out.
 */
export const roundAction = defineAction({
  id: ROUND_ACTION,
  feature: FEATURE_ID,
  args: roundArgs,
  permission: ["scheduler"],
  internal: true,
  scope: (a) => a.classId,
  approver: () => ({ role: "gv", ownClass: true }),
  idempotencyKey: (a) => `${a.classId}:${a.isoWeek}:${a.weekday}`,
  describeVi: (a) => `Nhắc riêng ${a.entries.length} bạn lớp ${a.classId} còn thiếu bài sắp đến hạn, mỗi bạn một tin trong nhóm riêng của gia đình: ${names(a.entries)}?`,
  describeEn: (a) => `Nudge ${a.entries.length} students of ${a.classId} with homework due soon still missing, one message each in the family's private group: ${names(a.entries)}?`,
  run: roundRun,
});

// --- homework.remindClass (two steps) ----------------------------------------------------------------------------------------

const zBi = z.object({ vi: z.string().min(1).max(300), en: z.string().min(1).max(300) });
const sendArgs = z.object({
  classId: zClassId,
  kind: zKind.optional(),
  /** What the class group is reminded of (empty: the class has no single main group, so only the families are nudged). */
  items: z.array(zBi).max(20),
  students: z.array(entry).max(80),
  paused: z.array(z.string().min(1)).max(80),
  recent: z.array(z.string().min(1)).max(80),
  noGroup: z.array(z.string().min(1)).max(80),
  /** When it goes, as read back ("07:00 23/12"); empty: at once. */
  later: z.string().max(20),
  by: z.string().min(1),
  nonce,
});
type SendArgs = z.infer<typeof sendArgs>;

/** The read-back: what the class group is told, who is nudged by name, who is not and why, and when it goes. */
function readBack(a: SendArgs): Bi {
  const parts: Bi[] = [];
  if (a.items.length > 0) parts.push({ vi: `Nhắn nhóm lớp ${a.classId} nhắc hạn nộp: ${joinBi(a.items).vi} (không nêu tên ai)`, en: `Post in ${a.classId}'s class group a reminder of what is due: ${joinBi(a.items).en} (no names)` });
  else parts.push({ vi: `Lớp ${a.classId} không có đúng một nhóm chính nên {{me}} không nhắn nhóm lớp`, en: `${a.classId} has no single main group, so I will not post in the class group` });
  if (a.students.length > 0) parts.push({ vi: `nhắc riêng ${a.students.length} bạn chưa nộp: ${names(a.students)}`, en: `nudge the ${a.students.length} students who have not handed in, one by one: ${names(a.students)}` });
  const skip: Bi[] = [];
  if (a.paused.length > 0) skip.push({ vi: `${a.paused.join(", ")} (đang tạm dừng nhắc)`, en: `${a.paused.join(", ")} (nudges paused)` });
  if (a.recent.length > 0) skip.push({ vi: `${a.recent.join(", ")} (đã được nhắc trong 48 giờ qua)`, en: `${a.recent.join(", ")} (nudged in the last 48 hours)` });
  if (a.noGroup.length > 0) skip.push({ vi: `${a.noGroup.join(", ")} (chưa có nhóm riêng được xác nhận)`, en: `${a.noGroup.join(", ")} (no confirmed private group)` });
  if (skip.length > 0) parts.push({ vi: `không nhắc ${joinBi(skip, "; ").vi}`, en: `not nudging ${joinBi(skip, "; ").en}` });
  const when: Bi = a.later === "" ? { vi: "", en: "" } : { vi: ` Đang giờ im lặng nên tin đi lúc ${a.later}.`, en: ` It is quiet hours, so the messages go at ${a.later}.` };
  return { vi: `${joinBi(parts, "; ").vi}.${when.vi}`, en: `${joinBi(parts, "; ").en}.${when.en}` };
}

function sendRun(actx: ActionCtx, a: SendArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const shadow = actx.mode === "shadow";
  const now = ctx.clock.now();
  const at = sendTimeOf(ctx, now);
  const day = reminderDay(ctx, now);
  if (!claimClassReminder(ctx, a.classId, day, shadow, a.by, at ?? now)) {
    const done = classReminderOf(ctx, a.classId, day, shadow);
    return Promise.resolve(biMessage({ vi: `{{Me}} đã nhắc lớp ${a.classId} lúc ${done ? hhmm(done.at) : ""} rồi ạ (mỗi lớp một lần một ngày).`, en: `I already reminded ${a.classId} at ${done ? hhmm(done.at) : ""} (once per class per day).` }));
  }
  const week = isoWeekVn(now);
  let posted = false;
  const open = openAssignments(ctx, a.classId, now, a.kind);
  const main = ctx.pack.classes.mainGroupOf(a.classId);
  if (a.items.length > 0 && open.length > 0 && main.ok) {
    const list = open.map((x) => ({ assignment: x, dueAt: x.dueAt, extended: false }));
    const lines = joinBi(list.map((i) => itemText(i, list)).map((b) => ({ vi: `- ${b.vi}`, en: `- ${b.en}` })), "\n");
    const b = ctx.templates.both("class-reminder", { classId: a.classId, list: lines });
    ctx.send({ threadId: main.groupId, threadKind: "group", text: b.vi, textEn: b.en }, { idempotencyKey: `${FEATURE_ID}:class:${a.classId}:${week}:${day}`, priority: 2, ...(at ? { notBefore: at } : {}) });
    posted = true;
  }
  const sent: MissingWork[] = [];
  for (const m of stillDue(ctx, a.classId, a.students, { ...(a.kind ? { kind: a.kind } : {}), shadow })) {
    const out = sendNudge(ctx, { studentId: m.studentId, name: m.name, classId: a.classId, items: m.items, key: `${FEATURE_ID}:class:${a.classId}:${week}:${day}:${m.studentId}`, shadow, source: "class", by: a.by });
    if (out.ok) sent.push(m);
  }
  const what: Bi = posted
    ? sent.length > 0
      ? { vi: `Đã nhắn nhóm lớp ${a.classId} và nhắc riêng ${sent.length} bạn: ${names(sent)}.`, en: `Posted the reminder in ${a.classId}'s class group and nudged ${sent.length} students: ${names(sent)}.` }
      : { vi: `Đã nhắn nhóm lớp ${a.classId}; không còn bạn nào cần nhắc riêng.`, en: `Posted the reminder in ${a.classId}'s class group; no student needed a nudge any more.` }
    : sent.length > 0
      ? { vi: `Đã nhắc riêng ${sent.length} bạn lớp ${a.classId}: ${names(sent)}.`, en: `Nudged ${sent.length} students of ${a.classId}: ${names(sent)}.` }
      : { vi: `Lớp ${a.classId} không còn bài nào cần nhắc nên {{me}} chưa gửi gì.`, en: `Nothing of ${a.classId} needs a reminder any more, so I sent nothing.` };
  const when: Bi = at ? { vi: ` Đang giờ im lặng nên tin đi lúc ${whenOf(at)}.`, en: ` It is quiet hours, so the messages go at ${whenOf(at)}.` } : { vi: "", en: "" };
  const result = withTrial(actx, { vi: `${what.vi}${when.vi}`, en: `${what.en}${when.en}` });
  // After the person's "ok" nobody reads the run's reply: the outcome goes to them by direct message.
  if (actx.approvedBy !== undefined && result.messageVi !== undefined) {
    ctx.send({ threadId: a.by, threadKind: "user", text: result.messageVi, ...(result.messageEn !== undefined ? { textEn: result.messageEn } : {}) }, { idempotencyKey: `${FEATURE_ID}:class-done:${a.classId}:${week}:${a.nonce}`, priority: 1 });
  }
  return Promise.resolve(result);
}

/** Step two, reached only through `homework.remindClass`: the person who asked confirms the read-back, then it is sent. */
export const remindClassSendAction = defineAction({
  id: REMIND_CLASS_SEND_ACTION,
  feature: FEATURE_ID,
  args: sendArgs,
  permission: [...CLASS_STAFF, "role:chuyen_mon"],
  scope: (a) => a.classId,
  internal: true,
  idempotencyKey: (a) => a.nonce,
  requiresApproval: (a) => ({ zaloIds: [a.by] }),
  describeVi: (a) => `${readBack(a).vi} Đúng không ạ?`,
  describeEn: (a) => `${readBack(a).en} Is that right?`,
  run: sendRun,
});

const remindArgs = z.object({ classId: zClassId, kind: zKind.optional(), nonce });
type RemindArgs = z.infer<typeof remindArgs>;

async function remindRun(actx: ActionCtx, a: RemindArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return {};
  if (ctx.pack.classes.get(a.classId)?.status !== "active") {
    return biMessage({ vi: `{{Me}} không thấy lớp ${a.classId} đang học. {{You}} kiểm tra lại mã lớp giúp {{me}} nhé.`, en: `I cannot find an active class ${a.classId}. Please check the class code.` });
  }
  const shadow = actx.mode === "shadow";
  const now = ctx.clock.now();
  const at = sendTimeOf(ctx, now);
  const done = classReminderOf(ctx, a.classId, reminderDay(ctx, now), shadow);
  if (done) {
    return biMessage({ vi: `{{Me}} nhắc lớp ${a.classId} lúc ${hhmm(done.at)} rồi ạ (mỗi lớp một lần một ngày).`, en: `I reminded ${a.classId} at ${hhmm(done.at)} already (once per class per day).` });
  }
  const open = openAssignments(ctx, a.classId, now, a.kind);
  if (open.length === 0) {
    return biMessage({
      vi: `Lớp ${a.classId} hiện không có bài${a.kind ? ` ${KIND_NAMES[a.kind].vi}` : ""} nào còn hạn nộp mà {{me}} theo dõi được, nên {{me}} chưa nhắn gì.`,
      en: `${a.classId} has no ${a.kind ? `${KIND_NAMES[a.kind].en} ` : ""}homework still open that I can track, so I sent nothing.`,
    });
  }
  const sel = select(ctx, a.classId, missingWork(ctx, a.classId, now, a.kind ? { kind: a.kind } : {}), at ?? now, shadow);
  const main = ctx.pack.classes.mainGroupOf(a.classId);
  if (!main.ok && sel.nudge.length === 0) {
    return biMessage({
      vi: `Lớp ${a.classId} không có đúng một nhóm chính và không có bạn nào cần nhắc riêng, nên {{me}} chưa gửi gì. ${main.reason.vi}`,
      en: `${a.classId} has no single main group and no student needs a nudge, so I sent nothing. ${main.reason.en}`,
    });
  }
  const list = open.map((x) => ({ assignment: x, dueAt: x.dueAt, extended: false }));
  const args: SendArgs = {
    classId: a.classId,
    ...(a.kind ? { kind: a.kind } : {}),
    items: main.ok ? list.map((i) => itemText(i, list)) : [],
    students: sel.nudge.map((m) => ({ studentId: m.studentId, name: m.name, assignmentIds: m.items.map((i) => i.assignment.id) })),
    paused: sel.paused.map((m) => m.name),
    recent: sel.recent.map((m) => m.name),
    noGroup: sel.noGroup.map((m) => m.name),
    later: at ? whenOf(at) : "",
    by: r.zaloId,
    nonce: a.nonce,
  };
  const out = await ctx.pack.run({ action: REMIND_CLASS_SEND_ACTION, args, requester: r, reason: actx.reason });
  if (out.status === "awaiting_confirmation") {
    const code = out.askCode ?? "#A";
    return {
      ...biMessage({
        vi: `{{Me}} đã gửi bản đọc lại qua tin nhắn riêng (${code}): ${readBack(args).vi} {{You}} trả lời “đúng” ở đó thì {{me}} gửi.`,
        en: `I sent the read-back by direct message (${code}): ${readBack(args).en} Reply “ok” there and I will send it.`,
      }),
      data: { askCode: out.askCode },
    };
  }
  if (out.messageVi !== undefined) return { messageVi: out.messageVi, ...(out.messageEn !== undefined ? { messageEn: out.messageEn } : {}) };
  return biMessage({ vi: "{{Me}} chưa nhắc được lớp này.", en: "I could not remind this class." });
}

/** "Vinh nhắc lớp B2.2 nộp bài giúp chị": the class group gets a reminder without names, each student still missing work a nudge. */
export const remindClassAction = defineAction({
  id: REMIND_CLASS_ACTION,
  feature: FEATURE_ID,
  description: {
    vi: "Nhắc cả lớp nộp bài: nhóm chính của lớp nhận một tin nhắc hạn (không nêu tên ai), mỗi bạn còn thiếu bài nhận một tin riêng trong nhóm của gia đình. {{Me}} đọc lại số bạn và tên các bạn sẽ được nhắc, chờ “đúng” rồi mới gửi; bạn đang tạm dừng nhắc hay vừa được nhắc trong 48 giờ thì bỏ qua. Mỗi lớp một lần một ngày; trong giờ im lặng (mặc định 23:30–06:00) thì tin chờ đến hết giờ im lặng. classId: mã lớp như B2.2; kind (không bắt buộc): workbook, k12, shadowing, summary, notebook hoặc supplementary khi chỉ nhắc một loại bài.",
    en: "Reminds a whole class to hand in homework: the class's main group gets one reminder of what is due (no names), and each student still missing work gets a message in the family's private group. I read back how many students and who will be nudged and wait for “ok”; students whose nudges are paused or who were nudged in the last 48 hours are skipped. Once per class per day; during quiet hours (23:30–06:00 by default) the messages wait until they end. classId: a class code such as B2.2; kind (optional): workbook, k12, shadowing, summary, notebook or supplementary to remind of one kind only.",
  },
  examples: [
    { vi: "Vinh nhắc lớp B2.2 nộp bài giúp chị", en: "remind B2.2 to hand in their homework" },
    { vi: "nhắc B1.7 nộp K12", en: "remind B1.7 about K12" },
  ],
  grounded: ["classId"],
  reach: "class",
  args: remindArgs,
  permission: [...CLASS_STAFF, "role:chuyen_mon"],
  scope: (a) => a.classId,
  // The first step only finds who is missing what; the read-back of step two is the one question the person answers.
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `nhắc lớp ${a.classId} nộp bài${a.kind ? ` (${a.kind})` : ""}`,
  describeEn: (a) => `remind ${a.classId} to hand in homework${a.kind ? ` (${a.kind})` : ""}`,
  run: remindRun,
});

// --- homework.remindStudent --------------------------------------------------------------------------------------------------

const studentArgs = z.object({ nonce });

function remindStudentRun(actx: ActionCtx): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return Promise.resolve({});
  const child = ctx.pack.families.childOf(r.threadId);
  const staff = (classId: string): boolean => ctx.pack.people.isStaffOf(r.zaloId, classId);
  if (!child) {
    // Anyone but staff gets nothing; staff are told where it works.
    if (!ctx.directory.rolesOf(r.zaloId).some((x) => MANAGEMENT_ROLES.has(x.role) || x.role === "gv" || x.role === "ta")) return Promise.resolve({});
    return Promise.resolve(
      biMessage({
        vi: "Lệnh này dùng trong nhóm riêng của gia đình học viên: {{me}} nhắc đúng bạn của nhóm đó. Để nhắc cả lớp, {{you}} gõ “nhắc lớp <mã lớp> nộp bài”.",
        en: "This works in the student's family group: I nudge the student of that group. To remind a whole class, type “remind <class> to hand in”.",
      }),
    );
  }
  if (!staff(child.classId)) return Promise.resolve({});
  const now = ctx.clock.now();
  const shadow = actx.mode === "shadow";
  const m = missingWork(ctx, child.classId, now, { studentId: child.studentId })[0];
  const name = ctx.pack.students.get(child.studentId)?.name ?? "";
  if (!m) return Promise.resolve(biMessage({ vi: `Dạ ${name} không còn bài nào thiếu trong các bài còn hạn {{me}} theo dõi được ạ.`, en: `${name} has nothing missing among the homework still open that I can track.` }));
  // Asked by the class's staff in the family's own group: the teacher's request is the decision, so a pause or an earlier
  // nudge does not hold it back; the same student is nudged this way once a day.
  const day = vnDay(sendTimeOf(ctx, now) ?? now);
  const out = sendNudge(ctx, { studentId: m.studentId, name: m.name, classId: child.classId, items: m.items, key: `${FEATURE_ID}:student:${child.classId}:${isoWeekVn(now)}:${m.studentId}:${day}`, shadow, source: "student", by: r.zaloId });
  if (out.ok && out.duplicate) return Promise.resolve(biMessage({ vi: `Dạ hôm nay {{me}} đã nhắc ${name} rồi ạ.`, en: `I already nudged ${name} today.` }));
  if (!out.ok) {
    return Promise.resolve(biMessage({ vi: `{{Me}} chưa gửi được: nhóm riêng của ${name} chưa được xác nhận duy nhất.`, en: `I could not send it: ${name}'s private group is not the one confirmed group.` }));
  }
  if (out.at) return Promise.resolve(biMessage({ vi: `Dạ, ${whenOf(out.at)} {{me}} nhắc bạn ạ (đang giờ im lặng).`, en: `I will nudge them at ${whenOf(out.at)} (quiet hours now).` }));
  // The nudge itself is the answer in the thread.
  return Promise.resolve({});
}

/** "(in Minh's family group) Vinh nhắc bạn nộp bài nhé": the student of that group gets the nudge there, at once. */
export const remindStudentAction = defineAction({
  id: "homework.remindStudent",
  feature: FEATURE_ID,
  description: {
    vi: "Trong nhóm riêng của gia đình một học viên: nhắc bạn đó các bài còn thiếu, kèm hạn nộp. Chỉ thầy cô của lớp và ban quản lý; không nêu tên bạn nào khác. Không cần tham số.",
    en: "In one student's family group: nudge that student about the homework still missing, with due days. The class's teachers and the management only; never names anyone else. No arguments.",
  },
  examples: [{ vi: "Vinh nhắc bạn nộp bài nhé", en: "please remind him to hand in his homework" }],
  reach: "thread",
  quietInThread: true,
  // A teacher's role is held per class and the request names none, so no role rule can pass it: anyone may attempt it
  // and the run checks the person against the group's class (anyone else gets nothing); the only effect is the nudge in
  // the thread it was asked in. Typed only ("nhắc bạn nộp bài"): an "everyone" action is kept out of the guide and the
  // AI's choices, so strangers are never offered it.
  permission: ["everyone"],
  noConfirm: true,
  addressedOnly: true,
  hiddenFromHelp: true,
  args: studentArgs,
  idempotencyKey: (a: z.infer<typeof studentArgs>) => a.nonce,
  run: (actx: ActionCtx) => remindStudentRun(actx),
});

// --- student.pause / student.resume ------------------------------------------------------------------------------------------

const pauseArgs = z.object({
  classId: zClassId,
  /** The student's name, word for word. */
  student: z.string().min(1).max(100),
  /** The last day of the pause: dd/mm, dd/mm/yyyy or yyyy-mm-dd; empty: to the end of this week (Sunday). */
  until: z.string().max(20).optional(),
  nonce,
});
type PauseArgs = z.infer<typeof pauseArgs>;
const resumeArgs = z.object({ classId: zClassId, student: z.string().min(1).max(100), nonce });
type ResumeArgs = z.infer<typeof resumeArgs>;

/** The last day (yyyy-mm-dd) named by `text`, or undefined when it cannot be read. A dd/mm earlier than today is next year's. */
export function lastDayOf(text: string, today: string): string | undefined {
  const t = text.trim();
  if (DATE.test(t)) return realDay(t);
  const m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}))?$/u.exec(t);
  if (!m) return undefined;
  const d = Number(m[1]);
  const mo = Number(m[2]);
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return undefined;
  const y = m[3] !== undefined ? Number(m[3]) : Number(today.slice(0, 4));
  let date = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  if (m[3] === undefined && date < today) date = `${y + 1}${date.slice(4)}`;
  return realDay(date);
}

/** The day when it exists in the calendar (31/02 does not): never pause to a day nobody named. */
function realDay(date: string): string | undefined {
  try {
    assertDate(date);
    return date;
  } catch {
    return undefined;
  }
}

type Found = { ok: true; studentId: string; name: string } | { ok: false; answer: ActionResult };

function findStudent(ctx: Ctx, classId: string, typed: string): Found {
  if (!ctx.pack.classes.get(classId)) return { ok: false, answer: biMessage({ vi: `{{Me}} không thấy lớp ${classId}. {{You}} kiểm tra lại mã lớp giúp {{me}} nhé.`, en: `I cannot find class ${classId}. Please check the class code.` }) };
  const roster = ctx.pack.students.list(classId);
  const m = matchStudent(typed, roster.map((s) => ({ id: s.id, name: s.name })));
  const student = m.id !== undefined && m.score >= DEFAULT_THRESHOLDS.apply ? roster.find((s) => s.id === m.id) : undefined;
  if (student) return { ok: true, studentId: student.id, name: student.name };
  const close = [m.id, ...m.alternatives.map((x) => x.id)].flatMap((id) => roster.filter((s) => s.id === id).map((s) => s.name));
  return {
    ok: false,
    answer: biMessage(
      close.length > 0
        ? { vi: `“${typed}” trong lớp ${classId} có thể là: ${close.join(", ")}. {{You}} ghi rõ họ tên rồi gõ lại nhé; {{me}} chưa đổi gì.`, en: `“${typed}” in ${classId} could be: ${close.join(", ")}. Please type it again with the full name; nothing was changed.` }
        : { vi: `{{Me}} không thấy bạn nào tên “${typed}” trong danh sách lớp ${classId}; {{me}} chưa đổi gì.`, en: `I cannot find anyone called “${typed}” on the class list of ${classId}; nothing was changed.` },
    ),
  };
}

function pauseRun(actx: ActionCtx, a: PauseArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  const found = findStudent(ctx, a.classId, a.student);
  if (!found.ok) return Promise.resolve(found.answer);
  const now = ctx.clock.now();
  const today = vnDay(now);
  const last = a.until === undefined || a.until.trim() === "" ? addDays(mondayOfIsoWeek(isoWeekVn(now)), 6) : lastDayOf(a.until, today);
  if (last === undefined || last < today || last > addDays(today, 60)) {
    return Promise.resolve(
      biMessage({
        vi: `{{Me}} chưa hiểu ngày “${a.until ?? ""}”. {{You}} ghi ngày cuối cùng tạm dừng dạng ngày/tháng (ví dụ 27/12), trong vòng 60 ngày tới; {{me}} chưa đổi gì.`,
        en: `I could not read the day “${a.until ?? ""}”. Write the last day of the pause as day/month (e.g. 27/12), within the next 60 days; nothing was changed.`,
      }),
    );
  }
  const until = atTime(addDays(last, 1), "00:00");
  const d = dayText(new Date(until.getTime() - 60_000));
  const said: Bi = { vi: `tạm dừng nhắc bài cho ${found.name} (lớp ${a.classId}) đến hết ${d.vi}`, en: `paused homework nudges for ${found.name} (${a.classId}) to the end of ${d.en}` };
  if (actx.mode === "shadow") return Promise.resolve(withTrial(actx, { vi: `Chưa ${said.vi}.`, en: `Not ${said.en}.` }));
  ctx.pack.families.pause(found.studentId, until, r.kind === "person" ? r.zaloId : r.kind, "student.pause");
  const kept = ctx.pack.families.pausedUntil(found.studentId);
  const longer = kept !== undefined && kept.getTime() > until.getTime();
  return Promise.resolve(
    biMessage({
      vi: `Đã ${said.vi}${longer ? ` (bạn đang được tạm dừng lâu hơn, đến ${whenOf(kept)}, nên giữ nguyên)` : ""}. Muốn nhắc lại sớm hơn, {{you}} gõ “bỏ tạm dừng nhắc ${found.name} lớp ${a.classId}”.`,
      en: `Done: ${said.en}${longer ? ` (a longer pause, to ${whenOf(kept)}, was already running and is kept)` : ""}. To start nudging again sooner, type “resume nudges for ${found.name} in ${a.classId}”.`,
    }),
  );
}

function resumeRun(actx: ActionCtx, a: ResumeArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  const found = findStudent(ctx, a.classId, a.student);
  if (!found.ok) return Promise.resolve(found.answer);
  if (ctx.pack.families.pausedUntil(found.studentId) === undefined) {
    return Promise.resolve(biMessage({ vi: `${found.name} (lớp ${a.classId}) không đang tạm dừng nhắc bài.`, en: `Nudges for ${found.name} (${a.classId}) are not paused.` }));
  }
  if (actx.mode === "shadow") return Promise.resolve(withTrial(actx, { vi: `Chưa bỏ tạm dừng nhắc bài cho ${found.name} (lớp ${a.classId}).`, en: `Nudges for ${found.name} (${a.classId}) were not resumed.` }));
  ctx.pack.families.resume(found.studentId, r.kind === "person" ? r.zaloId : r.kind);
  return Promise.resolve(biMessage({ vi: `Đã bỏ tạm dừng: {{me}} lại nhắc bài cho ${found.name} (lớp ${a.classId}) như thường.`, en: `Resumed: I will nudge ${found.name} (${a.classId}) as usual again.` }));
}

export const pauseAction = defineAction({
  id: "student.pause",
  feature: FEATURE_ID,
  description: {
    vi: "Tạm dừng nhắc bài cho một học viên (ốm, đi xa…) đến hết một ngày; bảng tiến độ thứ 6 ghi “–” thay vì ❌. classId: mã lớp như B2.2; student: tên học viên, nguyên văn; until (không bắt buộc): ngày cuối cùng, dạng 27/12; bỏ trống thì đến hết chủ nhật tuần này.",
    en: "Pause homework nudges for one student (ill, away…) to the end of a day; Friday's progress table shows “–” instead of ❌. classId: a class code such as B2.2; student: the student's name, word for word; until (optional): the last day, as 27/12; empty: to the end of this Sunday.",
  },
  examples: [
    { vi: "Tuần này Minh lớp B2.2 ốm, đừng nhắc bạn", en: "Minh in B2.2 is ill this week, don't nudge him" },
    { vi: "tạm dừng nhắc An lớp B1.7 đến 3/1", en: "pause nudges for An in B1.7 until 3/1" },
  ],
  verbatim: ["student"],
  grounded: ["classId"],
  reach: "class",
  args: pauseArgs,
  permission: [...CLASS_STAFF],
  scope: (a) => a.classId,
  approver: () => ({ role: "gv", ownClass: true }),
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  describeVi: (a) => `Tạm dừng nhắc bài cho ${a.student} (lớp ${a.classId})${a.until ? ` đến hết ${a.until}` : " đến hết chủ nhật tuần này"}`,
  describeEn: (a) => `Pause homework nudges for ${a.student} (${a.classId})${a.until ? ` to the end of ${a.until}` : " to the end of this Sunday"}`,
  run: pauseRun,
});

export const resumeAction = defineAction({
  id: "student.resume",
  feature: FEATURE_ID,
  description: {
    vi: "Bỏ tạm dừng nhắc bài cho một học viên: {{me}} lại nhắc như thường. classId: mã lớp như B2.2; student: tên học viên, nguyên văn.",
    en: "End the pause of a student's homework nudges: I nudge them as usual again. classId: a class code such as B2.2; student: the student's name, word for word.",
  },
  examples: [{ vi: "bỏ tạm dừng nhắc Minh lớp B2.2", en: "resume nudges for Minh in B2.2" }],
  verbatim: ["student"],
  grounded: ["classId"],
  reach: "class",
  args: resumeArgs,
  permission: [...CLASS_STAFF],
  scope: (a) => a.classId,
  approver: () => ({ role: "gv", ownClass: true }),
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  describeVi: (a) => `Bỏ tạm dừng nhắc bài cho ${a.student} (lớp ${a.classId})`,
  describeEn: (a) => `Resume homework nudges for ${a.student} (${a.classId})`,
  run: resumeRun,
});

export const nudgesActions: AnyActionDef[] = [roundAction, remindClassAction, remindClassSendAction, remindStudentAction, pauseAction, resumeAction];
