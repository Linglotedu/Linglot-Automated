import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, isoWeekVn, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { addDays, assertDate, vnDay } from "../../src/domain/calendar.js";
import { NO_END } from "../../src/domain/families.js";
import type { Missing } from "../../src/domain/submissions.js";
import { DEFAULT_THRESHOLDS, matchStudent } from "../../src/matching.js";
import {
  atTime,
  claimClassReminder,
  classReminderOf,
  dayText,
  FEATURE_ID,
  hhmm,
  joinBi,
  KIND_NAMES,
  messagesOf,
  openMissing,
  reminderDay,
  select,
  sendNudge,
  sendTimeOf,
  STEP_ACTION,
  STEPS,
  whenOf,
  type Ctx,
  type Step,
} from "./engine.js";

export const REMIND_CLASS_ACTION = "homework.remindClass";
export const REMIND_CLASS_SEND_ACTION = "homework.remindClass.send";

const nonce = z.string().min(1).default(() => randomUUID());
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
/** The class's GV or TA, and the management. */
const CLASS_STAFF = ["role:bql", "role:admin", "role:gv(own-class)", "role:ta(own-class)"] as const;
const MANAGEMENT_ROLES = new Set(["admin", "bql", "chuyen_mon"]);
const KINDS = ["workbook", "k12", "shadowing", "summary", "notebook", "workbook_fix", "writing_fix", "supplementary"] as const;
const zKind = z.enum(KINDS);
const TRIAL: Bi = { vi: "(Chế độ thử: chưa gửi gì, chỉ lưu bản nháp.) ", en: "(Trial mode: nothing was sent, only drafts were kept.) " };

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("nudges actions need their feature context");
  return ctx;
}

const names = (list: { name: string }[]): string => list.map((m) => m.name).join(", ");
const withTrial = (actx: ActionCtx, b: Bi): ActionResult => biMessage(actx.mode === "shadow" ? { vi: `${TRIAL.vi}${b.vi}`, en: `${TRIAL.en}${b.en}` } : b);

// --- nudges.step (started by the tick, the Friday table or Saturday's lesson) -------------------------------------------------

const stepArgs = z.object({
  classId: zClassId,
  step: z.enum(STEPS),
  /** The day it is for. */
  date: z.string().regex(DATE),
  /** Too late from here on (an approval may come hours later). */
  until: z.iso.datetime(),
  students: z.array(z.object({ id: z.string().min(1), name: z.string().min(1) })).min(1).max(80),
});
type StepArgs = z.infer<typeof stepArgs>;

const STEP_NAMES: Record<Step, Bi> = {
  daily: { vi: "nhắc bài trong ngày", en: "the day's homework" },
  again: { vi: "hỏi lại TAK12, bài trên web", en: "asking again about TAK12 and web work" },
  friday: { vi: "bài còn thiếu sau bảng thứ 6", en: "what is missing after the Friday table" },
  saturday: { vi: "tin chung sáng thứ 7", en: "the Saturday morning message" },
  sunday: { vi: "bài còn thiếu sáng chủ nhật", en: "what is missing on Sunday morning" },
  "saturday-class": { vi: "Workbook của buổi học tối thứ 7", en: "the Workbook of Saturday evening's lesson" },
};

/** Written again from the plan and what has come in by now: whoever handed in or fell ill meanwhile gets nothing. */
function stepRun(actx: ActionCtx, a: StepArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const now = ctx.clock.now();
  const until = new Date(a.until);
  if (now.getTime() >= until.getTime()) return Promise.resolve(biMessage({ vi: `Đã quá giờ gửi (${hhmm(until)}) nên {{me}} không nhắn nữa.`, en: `It is past the time for it (${hhmm(until)}), so I sent nothing.` }));
  const listed = new Set(a.students.map((x) => x.id));
  const sent: { name: string }[] = [];
  for (const m of messagesOf(ctx, a.step, a.classId, now, actx.mode === "shadow")) {
    if (!listed.has(m.studentId)) continue;
    const out = ctx.send({ threadId: m.threadId, threadKind: "group", text: m.text, textEn: m.textEn }, { idempotencyKey: `${FEATURE_ID}:${a.step}:${a.classId}:${a.date}:${m.studentId}`, priority: 2, deadline: until });
    if (!out.dropped && !out.duplicate) sent.push(m);
  }
  const who = sent.length > 0 ? `: ${names(sent)}` : "";
  return Promise.resolve(withTrial(actx, { vi: `Đã nhắn riêng ${sent.length} bạn lớp ${a.classId} (${STEP_NAMES[a.step].vi})${who}.`, en: `Wrote to ${sent.length} students of ${a.classId} (${STEP_NAMES[a.step].en})${who}.` }));
}

/**
 * One of the week's homework messages (BS-1 §6, §7): one message per listed student in their private group. In shadow they
 * are drafts; in confirm the class's GV approves the list first; in auto they go out.
 */
export const stepAction = defineAction({
  id: STEP_ACTION,
  feature: FEATURE_ID,
  args: stepArgs,
  permission: ["scheduler"],
  internal: true,
  scope: (a) => a.classId,
  approver: () => ({ role: "gv", ownClass: true }),
  idempotencyKey: (a) => `${a.classId}:${a.date}:${a.step}`,
  describeVi: (a) => `Nhắn riêng ${a.students.length} bạn lớp ${a.classId}, mỗi bạn một tin trong nhóm riêng (${STEP_NAMES[a.step].vi}): ${names(a.students)}?`,
  describeEn: (a) => `Write to ${a.students.length} students of ${a.classId}, one message each in the private group (${STEP_NAMES[a.step].en}): ${names(a.students)}?`,
  run: stepRun,
});

// --- homework.remindClass (two steps) ----------------------------------------------------------------------------------------

const sendArgs = z.object({
  classId: zClassId,
  kind: zKind.optional(),
  students: z.array(z.object({ studentId: z.string().min(1), name: z.string().min(1), assignmentIds: z.array(z.string().min(1)).min(1).max(40) })).min(1).max(80),
  paused: z.array(z.string().min(1)).max(80),
  noGroup: z.array(z.string().min(1)).max(80),
  /** When it goes, as read back ("06:00 23/12"); empty: at once. */
  later: z.string().max(20),
  by: z.string().min(1),
  nonce,
});
type SendArgs = z.infer<typeof sendArgs>;

/** The read-back: who is reminded by name, who is not and why, and when it goes. */
function readBack(a: SendArgs): Bi {
  const parts: Bi[] = [{ vi: `Nhắc riêng ${a.students.length} bạn lớp ${a.classId} còn thiếu bài: ${names(a.students)}`, en: `Remind the ${a.students.length} students of ${a.classId} with work missing, each in their private group: ${names(a.students)}` }];
  const skip: Bi[] = [];
  if (a.paused.length > 0) skip.push({ vi: `${a.paused.join(", ")} (đang tạm dừng nhắc)`, en: `${a.paused.join(", ")} (reminders paused)` });
  if (a.noGroup.length > 0) skip.push({ vi: `${a.noGroup.join(", ")} (nhóm riêng chưa được xác nhận hoặc chưa bật)`, en: `${a.noGroup.join(", ")} (private group not confirmed or not switched on)` });
  if (skip.length > 0) parts.push({ vi: `không nhắc ${joinBi(skip, "; ").vi}`, en: `not reminding ${joinBi(skip, "; ").en}` });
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
  // Checked again: the approval may come later than the read-back.
  const listed = new Map(a.students.map((x) => [x.studentId, x.assignmentIds]));
  const sent: Missing[] = [];
  for (const m of select(ctx, openMissing(ctx, a.classId, now, a.kind ? { kind: a.kind } : {}), shadow).nudge) {
    const items = m.items.filter((i) => listed.get(m.studentId)?.includes(i.assignment.id) === true);
    if (items.length === 0) continue;
    const out = sendNudge(ctx, { studentId: m.studentId, name: m.name, classId: a.classId, items, key: `${FEATURE_ID}:class:${a.classId}:${day}:${m.studentId}`, shadow, source: "class", by: a.by });
    if (out.ok) sent.push(m);
  }
  const what: Bi = sent.length > 0
    ? { vi: `Đã nhắc riêng ${sent.length} bạn lớp ${a.classId}: ${names(sent)}.`, en: `Reminded ${sent.length} students of ${a.classId}: ${names(sent)}.` }
    : { vi: `Lớp ${a.classId} không còn bạn nào cần nhắc nên {{me}} chưa gửi gì.`, en: `Nobody in ${a.classId} needs a reminder any more, so I sent nothing.` };
  const when: Bi = at && sent.length > 0 ? { vi: ` Đang giờ im lặng nên tin đi lúc ${whenOf(at)}.`, en: ` It is quiet hours, so the messages go at ${whenOf(at)}.` } : { vi: "", en: "" };
  // After the person's "ok" the core sends them this reply in the thread they approved in.
  return Promise.resolve(withTrial(actx, { vi: `${what.vi}${when.vi}`, en: `${what.en}${when.en}` }));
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
  const sel = select(ctx, openMissing(ctx, a.classId, now, a.kind ? { kind: a.kind } : {}), shadow);
  if (sel.nudge.length === 0) {
    const skipped = [...sel.paused, ...sel.noGroup];
    const left: Bi = skipped.length === 0 ? { vi: "", en: "" } : { vi: ` (còn ${names(skipped)} đang tạm dừng nhắc, hoặc nhóm riêng chưa xác nhận, chưa bật)`, en: ` (${names(skipped)} paused, or with a private group not confirmed or not switched on)` };
    return biMessage({
      vi: `Lớp ${a.classId} không có bạn nào cần nhắc${a.kind ? ` về ${KIND_NAMES[a.kind].vi}` : ""}${left.vi}, nên {{me}} chưa nhắn gì.`,
      en: `Nobody in ${a.classId} needs a reminder${a.kind ? ` about ${KIND_NAMES[a.kind].en}` : ""}${left.en}, so I sent nothing.`,
    });
  }
  const args: SendArgs = {
    classId: a.classId,
    ...(a.kind ? { kind: a.kind } : {}),
    students: sel.nudge.map((m) => ({ studentId: m.studentId, name: m.name, assignmentIds: m.items.map((i) => i.assignment.id) })),
    paused: sel.paused.map((m) => m.name),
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

/** "Vinh nhắc lớp B2.2 nộp bài giúp chị": each student still missing work gets a message in their private group; nothing is posted in the class group. */
export const remindClassAction = defineAction({
  id: REMIND_CLASS_ACTION,
  feature: FEATURE_ID,
  description: {
    vi: "Nhắc cả lớp nộp bài: mỗi bạn còn thiếu bài nhận một tin trong nhóm riêng, không đăng gì ở nhóm chính. {{Me}} đọc lại số bạn và tên các bạn sẽ được nhắc, chờ “đúng” rồi mới gửi; bạn đang tạm dừng nhắc thì bỏ qua. Mỗi lớp một lần một ngày; trong giờ im lặng (mặc định 23:30–06:00) thì tin chờ đến hết giờ im lặng. classId: mã lớp như B2.2; kind (không bắt buộc): workbook, k12, shadowing, summary, notebook (vở ghi), workbook_fix (vở chữa Workbook), writing_fix (vở chữa bài viết) hoặc supplementary khi chỉ nhắc một loại bài.",
    en: "Reminds a whole class to hand in homework: each student still missing work gets a message in their private group; nothing is posted in the main group. I read back how many students and who, and wait for “ok”; students whose reminders are paused are skipped. Once per class per day; during quiet hours (23:30–06:00 by default) the messages wait until they end. classId: a class code such as B2.2; kind (optional): workbook, k12, shadowing, summary, notebook, workbook_fix, writing_fix or supplementary to remind of one kind only.",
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
  const m = openMissing(ctx, child.classId, now, { studentId: child.studentId })[0];
  const name = ctx.pack.students.get(child.studentId)?.name ?? "";
  if (!m) return Promise.resolve(biMessage({ vi: `Dạ ${name} không còn thiếu bài nào trong tuần ạ.`, en: `${name} has nothing missing this week.` }));
  // Asked by the class's staff in the family's own group: the teacher's request is the decision, so a pause or an earlier
  // nudge does not hold it back; the same student is nudged this way once a day.
  const day = vnDay(sendTimeOf(ctx, now) ?? now);
  const out = sendNudge(ctx, { studentId: m.studentId, name: m.name, classId: child.classId, items: m.items, key: `${FEATURE_ID}:student:${child.classId}:${isoWeekVn(now)}:${m.studentId}:${day}`, shadow, source: "student", by: r.zaloId });
  if (out.ok && out.duplicate) return Promise.resolve(biMessage({ vi: `Dạ hôm nay {{me}} đã nhắc ${name} rồi ạ.`, en: `I already nudged ${name} today.` }));
  if (!out.ok) {
    return Promise.resolve(biMessage({ vi: `{{Me}} chưa gửi được: nhóm riêng của ${name} chưa được xác nhận hoặc chưa bật.`, en: `I could not send it: ${name}'s private group is not confirmed or not switched on.` }));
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
  /** The last day of the pause: dd/mm, dd/mm/yyyy or yyyy-mm-dd; empty: until a teacher says the student is back. */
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
  const by = r.kind === "person" ? r.zaloId : r.kind;
  const again: Bi = { vi: `Bạn đi học lại thì {{you}} nhắn “${found.name} lớp ${a.classId} đi học lại rồi”, {{me}} nhắc bài tiếp.`, en: `When they are back, write “${found.name} in ${a.classId} is back” and I will remind them again.` };
  if (a.until === undefined || a.until.trim() === "") {
    // Sick: nobody knows until when. Only a teacher's word ends it.
    const said: Bi = { vi: `tạm dừng nhắc bài cho ${found.name} (lớp ${a.classId}) cho đến khi bạn đi học lại`, en: `paused homework reminders for ${found.name} (${a.classId}) until they are back` };
    if (actx.mode === "shadow") return Promise.resolve(withTrial(actx, { vi: `Chưa ${said.vi}.`, en: `Not ${said.en}.` }));
    ctx.pack.families.pauseUntilBack(found.studentId, by, "student.pause");
    return Promise.resolve(biMessage({ vi: `Đã ${said.vi}. ${again.vi}`, en: `Done: ${said.en}. ${again.en}` }));
  }
  const today = vnDay(ctx.clock.now());
  const last = lastDayOf(a.until, today);
  if (last === undefined || last < today || last > addDays(today, 60)) {
    return Promise.resolve(
      biMessage({
        vi: `{{Me}} chưa hiểu ngày “${a.until}”. {{You}} ghi ngày cuối cùng tạm dừng dạng ngày/tháng (ví dụ 27/12), trong vòng 60 ngày tới; {{me}} chưa đổi gì.`,
        en: `I could not read the day “${a.until}”. Write the last day of the pause as day/month (e.g. 27/12), within the next 60 days; nothing was changed.`,
      }),
    );
  }
  const until = atTime(addDays(last, 1), "00:00");
  const d = dayText(new Date(until.getTime() - 60_000));
  const said: Bi = { vi: `tạm dừng nhắc bài cho ${found.name} (lớp ${a.classId}) đến hết ${d.vi}`, en: `paused homework reminders for ${found.name} (${a.classId}) to the end of ${d.en}` };
  if (actx.mode === "shadow") return Promise.resolve(withTrial(actx, { vi: `Chưa ${said.vi}.`, en: `Not ${said.en}.` }));
  // A day a teacher names replaces a pause that had no end.
  if (ctx.pack.families.pausedUntil(found.studentId)?.getTime() === NO_END.getTime()) ctx.pack.families.resume(found.studentId, by);
  ctx.pack.families.pause(found.studentId, until, by, "student.pause");
  const kept = ctx.pack.families.pausedUntil(found.studentId);
  const longer = kept !== undefined && kept.getTime() > until.getTime();
  return Promise.resolve(
    biMessage({
      vi: `Đã ${said.vi}${longer ? ` (bạn đang được tạm dừng lâu hơn, đến ${whenOf(kept)}, nên giữ nguyên)` : ""}. ${again.vi}`,
      en: `Done: ${said.en}${longer ? ` (a longer pause, to ${whenOf(kept)}, was already running and is kept)` : ""}. ${again.en}`,
    }),
  );
}

function resumeRun(actx: ActionCtx, a: ResumeArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  const found = findStudent(ctx, a.classId, a.student);
  if (!found.ok) return Promise.resolve(found.answer);
  if (ctx.pack.families.pausedUntil(found.studentId) === undefined) {
    return Promise.resolve(biMessage({ vi: `{{Me}} vẫn đang nhắc bài cho ${found.name} (lớp ${a.classId}) như thường ạ.`, en: `Reminders for ${found.name} (${a.classId}) are not paused.` }));
  }
  if (actx.mode === "shadow") return Promise.resolve(withTrial(actx, { vi: `Chưa nhắc bài lại cho ${found.name} (lớp ${a.classId}).`, en: `Reminders for ${found.name} (${a.classId}) were not resumed.` }));
  ctx.pack.families.back(found.studentId, a.classId, r.kind === "person" ? r.zaloId : r.kind);
  return Promise.resolve(biMessage({ vi: `Dạ {{me}} nhắc bài lại cho ${found.name} (lớp ${a.classId}) từ lần tới ạ.`, en: `Thank you. I will remind ${found.name} (${a.classId}) again from the next time.` }));
}

export const pauseAction = defineAction({
  id: "student.pause",
  feature: FEATURE_ID,
  description: {
    vi: "Tạm dừng nhắc bài cho một học viên (ốm, đi xa…). classId: mã lớp như B2.2; student: tên học viên, nguyên văn; until (không bắt buộc): ngày cuối cùng, dạng 27/12, chỉ khi người nói nêu ngày; bỏ trống thì dừng đến khi thầy cô báo bạn đi học lại (student.resume).",
    en: "Pause homework reminders for one student (ill, away…). classId: a class code such as B2.2; student: the student's name, word for word; until (optional): the last day, as 27/12, only when a day was named; empty: until a teacher says the student is back (student.resume).",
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
  describeVi: (a) => `Tạm dừng nhắc bài cho ${a.student} (lớp ${a.classId})${a.until ? ` đến hết ${a.until}` : " cho đến khi bạn đi học lại"}`,
  describeEn: (a) => `Pause homework nudges for ${a.student} (${a.classId})${a.until ? ` to the end of ${a.until}` : " until they are back"}`,
  run: pauseRun,
});

export const resumeAction = defineAction({
  id: "student.resume",
  feature: FEATURE_ID,
  description: {
    vi: "Học viên đã đi học lại, khỏi ốm, hoặc thầy cô muốn bỏ tạm dừng: {{me}} nhắc bài lại như thường. classId: mã lớp như B2.2; student: tên học viên, nguyên văn.",
    en: "A student is back in class or well again, or a teacher wants the pause ended: I remind them of homework as usual again. classId: a class code such as B2.2; student: the student's name, word for word.",
  },
  examples: [
    { vi: "Minh lớp B2.2 đi học lại rồi", en: "Minh in B2.2 is back" },
    { vi: "bỏ tạm dừng nhắc Minh lớp B2.2", en: "resume nudges for Minh in B2.2" },
  ],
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

export const nudgesActions: AnyActionDef[] = [stepAction, remindClassAction, remindClassSendAction, remindStudentAction, pauseAction, resumeAction];
