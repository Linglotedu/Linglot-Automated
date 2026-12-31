import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, isoWeekVn, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { byOf, needCtx } from "../../src/common.js";
import { zClassId, zSaidClass } from "../../src/class-id.js";
import { notDone, saidBy, staffTool } from "../../src/coping.js";
import { familySendAt } from "../../src/conversation/handoff.js";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import { NO_END } from "../../src/domain/families.js";
import { openWeekAt, sawWeek, type Missing } from "../../src/domain/submissions.js";
import { readDate } from "../../src/domain/when.js";
import { findStudent } from "../../src/student-person.js";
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
  reachable,
  remindedOn,
  reminderDay,
  select,
  sendNudge,
  STEP_ACTION,
  STEPS,
  whenOf,
  type Ctx,
  type Step,
} from "./engine.js";

const REMIND_CLASS_ACTION = "homework.remindClass";
const REMIND_CLASS_SEND_ACTION = "homework.remindClass.send";

const nonce = z.string().min(1).default(() => randomUUID());
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
/** The class's GV or TA, and the management. */
const CLASS_STAFF = ["role:bql", "role:admin", "role:gv(own-class)", "role:ta(own-class)"] as const;
const MANAGEMENT_ROLES = new Set(["admin", "bql", "chuyen_mon"]);
const KINDS = ["workbook", "k12", "shadowing", "summary", "notebook", "workbook_fix", "writing_fix", "supplementary"] as const;
const zKind = z.enum(KINDS);
const TRIAL: Bi = { vi: "(Chế độ thử: chưa gửi gì, chỉ lưu bản nháp.) ", en: "(Trial mode: nothing was sent, only drafts were kept.) " };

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
  excused: { vi: "tối thứ 7, các bạn đã xin nộp muộn", en: "Saturday evening, for those excused until then" },
};

/** Written again from the plan and what has come in by now: whoever handed in or fell ill meanwhile gets nothing. */
function stepRun(actx: ActionCtx, a: StepArgs): ActionResult {
  const ctx = needCtx(actx);
  const now = ctx.clock.now();
  const until = new Date(a.until);
  if (now.getTime() >= until.getTime()) return biMessage({ vi: `Đã quá giờ gửi (${hhmm(until)}) nên {{me}} không nhắn nữa.`, en: `It is past the time for it (${hhmm(until)}), so I sent nothing.` });
  const listed = new Set(a.students.map((x) => x.id));
  const sent: { name: string }[] = [];
  for (const m of messagesOf(ctx, a.step, a.classId, now, actx.mode === "shadow")) {
    if (!listed.has(m.studentId)) continue;
    const out = ctx.send({ threadId: m.threadId, threadKind: "group", text: m.text, textEn: m.textEn }, { idempotencyKey: `${FEATURE_ID}:${a.step}:${a.classId}:${a.date}:${m.studentId}`, priority: 2, deadline: until });
    if (!out.dropped && !out.duplicate) sent.push(m);
  }
  const who = sent.length > 0 ? `: ${names(sent)}` : "";
  return withTrial(actx, { vi: `Đã nhắn riêng ${sent.length} bạn lớp ${a.classId} (${STEP_NAMES[a.step].vi})${who}.`, en: `Wrote to ${sent.length} students of ${a.classId} (${STEP_NAMES[a.step].en})${who}.` });
}

/**
 * One of the week's homework messages: one message per listed student in their private group. In shadow they
 * are drafts; in confirm the class's GV approves the list first; in auto they go out.
 */
const stepAction = defineAction({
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
  run: (actx, a: StepArgs) => Promise.resolve(stepRun(actx, a)),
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
  /** Only the students named, not the whole class: the class's one reminder a day stays free. */
  named: z.boolean().default(false),
  by: z.string().min(1),
  nonce,
});
type SendArgs = z.infer<typeof sendArgs>;

/** The read-back: who is reminded by name, who is not and why, and when it goes. */
function readBack(a: SendArgs): Bi {
  const parts: Bi[] = [{ vi: `Nhắc riêng ${a.students.length} bạn lớp ${a.classId} còn thiếu bài: ${names(a.students)}`, en: `Remind the ${a.students.length} students of ${a.classId} with work missing, each in their private group: ${names(a.students)}` }];
  const skip: Bi[] = [];
  if (a.paused.length > 0) skip.push({ vi: `${a.paused.join(", ")} (đang tạm dừng nhắc)`, en: `${a.paused.join(", ")} (reminders paused)` });
  if (a.noGroup.length > 0) skip.push({ vi: `${a.noGroup.join(", ")} (nhóm riêng chưa rõ hoặc đã tắt)`, en: `${a.noGroup.join(", ")} (private group unclear or switched off)` });
  if (skip.length > 0) parts.push({ vi: `không nhắc ${joinBi(skip, "; ").vi}`, en: `not reminding ${joinBi(skip, "; ").en}` });
  const when: Bi = a.later === "" ? { vi: "", en: "" } : { vi: ` Đang giờ im lặng nên tin đi lúc ${a.later}.`, en: ` It is quiet hours, so the messages go at ${a.later}.` };
  return { vi: `${joinBi(parts, "; ").vi}.${when.vi}`, en: `${joinBi(parts, "; ").en}.${when.en}` };
}

function sendRun(actx: ActionCtx, a: SendArgs): ActionResult {
  const ctx = needCtx(actx);
  const shadow = actx.mode === "shadow";
  const now = ctx.clock.now();
  const at = familySendAt(ctx, now);
  const day = reminderDay(ctx, now);
  if (!a.named && !claimClassReminder(ctx, a.classId, day, shadow, a.by, at ?? now)) {
    const done = classReminderOf(ctx, a.classId, day, shadow);
    return biMessage({ vi: `{{Me}} đã nhắc lớp ${a.classId} lúc ${done ? hhmm(done.at) : ""} rồi ạ (mỗi lớp một lần một ngày).`, en: `I already reminded ${a.classId} at ${done ? hhmm(done.at) : ""} (once per class per day).` });
  }
  // Checked again: the approval may come later than the read-back.
  const listed = new Map(a.students.map((x) => [x.studentId, x.assignmentIds]));
  const sent: Missing[] = [];
  const today = a.named ? new Map<string, Date>() : remindedOn(ctx, day, shadow);
  for (const m of select(ctx, openMissing(ctx, a.classId, now, a.kind ? { kind: a.kind } : {}), shadow).nudge) {
    const items = m.items.filter((i) => listed.get(m.studentId)?.includes(i.assignment.id) === true);
    if (items.length === 0 || today.has(reachable(ctx, m.studentId, shadow) ?? "")) continue;
    const out = sendNudge(ctx, { studentId: m.studentId, name: m.name, classId: a.classId, items, key: `${FEATURE_ID}:class:${a.classId}:${day}:${m.studentId}`, shadow, source: "class", by: a.by });
    if (out.ok) sent.push(m);
  }
  const what: Bi = sent.length > 0
    ? { vi: `Đã nhắc riêng ${sent.length} bạn lớp ${a.classId}: ${names(sent)}.`, en: `Reminded ${sent.length} students of ${a.classId}: ${names(sent)}.` }
    : { vi: `Lớp ${a.classId} không còn bạn nào cần nhắc nên {{me}} chưa gửi gì.`, en: `Nobody in ${a.classId} needs a reminder any more, so I sent nothing.` };
  const when: Bi = at && sent.length > 0 ? { vi: ` Đang giờ im lặng nên tin đi lúc ${whenOf(at)}.`, en: ` It is quiet hours, so the messages go at ${whenOf(at)}.` } : { vi: "", en: "" };
  // After the person's "ok" the core sends them this reply in the thread they approved in.
  return withTrial(actx, { vi: `${what.vi}${when.vi}`, en: `${what.en}${when.en}` });
}

/** Step two, reached only through `homework.remindClass`: the person who asked confirms the read-back, then it is sent. */
const remindClassSendAction = defineAction({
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
  run: (actx, a: SendArgs) => Promise.resolve(sendRun(actx, a)),
});

const remindArgs = z.object({ classId: zSaidClass, kind: zKind.optional(), students: z.array(z.string().min(1).max(100)).max(40).default([]), nonce });
type RemindArgs = z.infer<typeof remindArgs>;

type Picked = { sel: ReturnType<typeof select>; /** Named, and nothing of theirs is missing. */ fine: string[]; /** Reminded today already, and when that was. */ had: { studentId: string; name: string; at: Date }[]; unclear?: ActionResult };

/** Who gets it: everybody with work missing who had no reminder today, or the ones among the students named. */
function pick(ctx: Ctx, a: RemindArgs, now: Date, shadow: boolean): Picked {
  const missing = openMissing(ctx, a.classId, now, a.kind ? { kind: a.kind } : {});
  const today = remindedOn(ctx, reminderDay(ctx, now), shadow);
  const hadToday = (list: Missing[]): Picked["had"] => list.flatMap((m) => {
    const at = today.get(reachable(ctx, m.studentId, shadow) ?? "");
    return at === undefined ? [] : [{ studentId: m.studentId, name: m.name, at }];
  });
  if (a.students.length === 0) {
    const sel = select(ctx, missing, shadow);
    const had = hadToday(sel.nudge);
    return { sel: { ...sel, nudge: sel.nudge.filter((m) => !had.some((h) => h.studentId === m.studentId)) }, fine: [], had };
  }
  const named = new Map<string, string>();
  for (const name of a.students) {
    const f = findStudent(ctx, a.classId, name);
    if (!f.ok) return { sel: select(ctx, [], shadow), fine: [], had: [], unclear: f.result };
    named.set(f.student.id, f.student.name);
  }
  const sel = select(ctx, missing.filter((m) => named.has(m.studentId)), shadow);
  return { sel, had: hadToday(sel.nudge), fine: [...named].filter(([id]) => !missing.some((m) => m.studentId === id)).map(([, name]) => name) };
}

/** The question before it goes, with the very students who get it; undefined when nobody does. */
function remindQuestion(ctx: Ctx, a: RemindArgs): Bi | undefined {
  const now = ctx.clock.now();
  const { sel, fine, had, unclear } = pick(ctx, a, now, false);
  if (unclear !== undefined || sel.nudge.length === 0) return undefined;
  if (a.students.length === 0 && classReminderOf(ctx, a.classId, reminderDay(ctx, now), false)) return undefined;
  const what: Bi = a.kind ? { vi: `nộp ${KIND_NAMES[a.kind].vi}`, en: `to hand in ${KIND_NAMES[a.kind].en}` } : { vi: "nộp bài còn thiếu", en: "about the missing homework" };
  const at = familySendAt(ctx, now);
  const week = openWeekAt(now, ctx.pack.submissions.weekTimes(a.classId));
  const unsure = sel.nudge.filter((m) => !sawWeek(ctx.pack, a.classId, week, m.studentId));
  const whom: Bi = unsure.length === sel.nudge.length ? { vi: "các bạn", en: "they" } : { vi: names(unsure), en: names(unsure) };
  const not = (list: string[], vi: string, en: string): Bi[] => (list.length > 0 ? [{ vi: ` ${list.join(", ")} ${vi}.`, en: ` ${list.join(", ")} ${en}.` }] : []);
  const rest = [
    ...not(sel.noGroup.map((m) => m.name), "cũng thiếu mà {{me}} chưa nhắn được vì chưa có nhóm riêng hoặc nhóm đang tắt", "also missing it, but I have no private group to write in"),
    ...not(sel.paused.map((m) => m.name), "đang tạm dừng nhắc nên {{me}} bỏ qua", "paused, so left out"),
    ...not(fine, "thì {{me}} không thấy thiếu", "not missing it as far as I see"),
    ...(a.students.length > 0 ? not(had.map((m) => `${m.name} (${hhmm(m.at)})`), "hôm nay {{me}} nhắc rồi, thêm lần này là lần thứ hai", "had a reminder today already, this would be the second") : not(had.map((m) => m.name), "hôm nay {{me}} nhắc rồi nên {{me}} bỏ qua", "had a reminder today already, so left out")),
    ...(unsure.length === 0 ? [] : [{ vi: ` {{Me}} mới vào giữa tuần này nên chưa biết ${whom.vi} đã nộp gì trước đó, {{me}} chỉ nhắn “em còn bài nào chưa nộp thì gửi”.`, en: ` I came in the middle of this week and cannot know what ${whom.en} handed in before, so I ask for what is still open instead of saying it is missing.` }]),
  ];
  return {
    vi: `{{Me}} nhắn nhóm riêng của ${names(sel.nudge)} (lớp ${a.classId}) nhắc ${what.vi}${at ? ` lúc ${whenOf(at)}` : ""} nhé ạ?${rest.map((x) => x.vi).join("")}`,
    en: `Shall I write in the private groups of ${names(sel.nudge)} (${a.classId}) ${what.en}${at ? ` at ${whenOf(at)}` : ""}?${rest.map((x) => x.en).join("")}`,
  };
}

async function remindRun(actx: ActionCtx, a: RemindArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return {};
  const shadow = actx.mode === "shadow";
  const now = ctx.clock.now();
  const at = familySendAt(ctx, now);
  const done = a.students.length > 0 ? undefined : classReminderOf(ctx, a.classId, reminderDay(ctx, now), shadow);
  if (done) {
    return notDone({ vi: `{{Me}} nhắc lớp ${a.classId} lúc ${hhmm(done.at)} rồi ạ (mỗi lớp một lần một ngày).`, en: `I reminded ${a.classId} at ${hhmm(done.at)} already (once per class per day).` }, { why: "hôm nay đã nhắc lớp này rồi", keep: false, facts: { at: hhmm(done.at) } });
  }
  await ctx.pack.site.refresh();
  const { sel, had, unclear } = pick(ctx, a, now, shadow);
  if (unclear !== undefined) return unclear;
  const last = had.map((m) => m.at).sort((x, y) => x.getTime() - y.getTime()).at(-1);
  if (sel.nudge.length === 0 && last !== undefined) {
    return notDone(
      { vi: `{{Me}} nhắc các bạn lớp ${a.classId} còn thiếu bài lúc ${hhmm(last)} hôm nay rồi ạ (mỗi bạn một tin một ngày).`, en: `I reminded the students of ${a.classId} with work missing at ${hhmm(last)} today already (one message a day for each).` },
      { why: "hôm nay các bạn còn thiếu bài đều đã được nhắc rồi", keep: false, facts: { at: hhmm(last), students: had.map((m) => m.name) } },
    );
  }
  if (sel.nudge.length === 0) {
    const skipped = [...sel.paused, ...sel.noGroup];
    const left: Bi = skipped.length === 0 ? { vi: "", en: "" } : { vi: ` (còn ${names(skipped)} đang tạm dừng nhắc, hoặc nhóm riêng chưa rõ, đã tắt)`, en: ` (${names(skipped)} paused, or with a private group unclear or switched off)` };
    const roster = ctx.pack.students.list(a.classId).length;
    const work = roster === 0 || ctx.pack.weeks.assignments(a.classId, isoWeekVn(now)).length > 0;
    if (roster === 0 || !work) {
      const lack: Bi = roster === 0 ? { vi: "danh sách học viên", en: "student list" } : { vi: "bài nào được giao tuần này", en: "homework set this week" };
      return notDone({ vi: `Lớp ${a.classId} {{me}} chưa có ${lack.vi} nên chưa biết nhắc ai ạ.`, en: `I have no ${lack.en} for ${a.classId}, so I do not know whom to remind.` }, { why: `lớp chưa có ${lack.vi}`, need: roster === 0 ? "danh sách học viên của lớp" : "bài giao trong tuần" });
    }
    if (sel.paused.length === 0 && sel.noGroup.length > 0) {
      const who = names(sel.noGroup);
      return notDone(
        { vi: `{{Me}} chưa nhắc được ${who} (lớp ${a.classId}): {{me}} chưa ở nhóm riêng của các bạn, hoặc nhóm đang tắt. Thầy cô thêm {{me}} vào nhóm riêng của từng bạn là {{me}} nhắc được ạ.`, en: `I could not remind ${who} (${a.classId}): I am not in their private groups, or those are switched off. Once I am added to them I can.` },
        { why: "em chưa ở nhóm riêng nào của các bạn còn thiếu bài", need: "thầy cô thêm em vào nhóm riêng của từng bạn (nhóm mới do thầy cô lập, em không tự lập được)", keep: false },
      );
    }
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
    named: a.students.length > 0,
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
  if (out.messageVi !== undefined) return saidBy(out);
  return notDone({ vi: "{{Me}} chưa nhắc được lớp này ạ.", en: "I could not remind this class." }, { why: `lệnh không chạy (${out.status})` });
}

/** "Vinh nhắc lớp B2.2 nộp bài giúp chị": each student still missing work gets a message in their private group; nothing is posted in the class group. */
const remindClassAction = staffTool(defineAction({
  id: REMIND_CLASS_ACTION,
  feature: FEATURE_ID,
  description: {
    vi: "Nhắc cả lớp nộp bài: mỗi bạn còn thiếu bài nhận một tin trong nhóm riêng, không đăng gì ở nhóm chính. {{Me}} đọc lại số bạn và tên các bạn sẽ được nhắc, chờ “đúng” rồi mới gửi; bạn đang tạm dừng nhắc thì bỏ qua. Mỗi lớp một lần một ngày. classId: mã lớp như B2.2; kind (không bắt buộc): workbook, k12, shadowing, summary, notebook (vở ghi), workbook_fix (vở chữa Workbook), writing_fix (vở chữa bài viết) hoặc supplementary khi chỉ nhắc một loại bài; students (không bắt buộc): tên các bạn khi chỉ nhắc mấy bạn đó, bỏ trống là mọi bạn còn thiếu.",
    en: "Reminds a whole class to hand in homework: each student still missing work gets a message in their private group; nothing is posted in the main group. I read back how many students and who, and wait for “ok”; students whose reminders are paused are skipped. Once per class per day. classId: a class code such as B2.2; kind (optional): workbook, k12, shadowing, summary, notebook, workbook_fix, writing_fix or supplementary to remind of one kind only; students (optional): names, to remind only those; empty means everybody with work missing.",
  },
  examples: [
    { vi: "Vinh nhắc lớp B2.2 nộp bài giúp chị", en: "remind B2.2 to hand in their homework" },
    { vi: "nhắc B1.7 nộp K12", en: "remind B1.7 about K12" },
  ],
  reach: "class",
  args: remindArgs,
  permission: [...CLASS_STAFF, "role:chuyen_mon"],
  scope: (a) => a.classId,
  readBack: (a, feature) => remindQuestion(feature as Ctx, a),
  // The first step only finds who is missing what; the read-back of step two is the one question the person answers.
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `nhắc lớp ${a.classId} nộp bài${a.kind ? ` (${a.kind})` : ""}`,
  describeEn: (a) => `remind ${a.classId} to hand in homework${a.kind ? ` (${a.kind})` : ""}`,
  run: remindRun,
}));

// --- homework.remindStudent --------------------------------------------------------------------------------------------------

const studentArgs = z.object({ nonce });

function remindStudent(actx: ActionCtx): ActionResult {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return {};
  const child = ctx.pack.families.childOf(r.threadId);
  const staff = (classId: string): boolean => ctx.pack.people.isStaffOf(r.zaloId, classId);
  if (!child) {
    // Anyone but staff gets nothing; staff are told where it works.
    if (!ctx.directory.rolesOf(r.zaloId).some((x) => MANAGEMENT_ROLES.has(x.role) || x.role === "gv" || x.role === "ta")) return {};
    return biMessage({
        vi: "{{You}} muốn {{me}} nhắc bạn nào, lớp nào ạ? Trong nhóm riêng của gia đình thì {{me}} nhắc đúng bạn của nhóm đó.",
        en: "Whom shall I remind, in which class? In a family's own group I remind the student of that group.",
      });
  }
  if (!staff(child.classId)) return {};
  const now = ctx.clock.now();
  const shadow = actx.mode === "shadow";
  const m = openMissing(ctx, child.classId, now, { studentId: child.studentId })[0];
  const name = ctx.pack.students.get(child.studentId)?.name ?? "";
  if (!m) return biMessage({ vi: `Dạ ${name} không còn thiếu bài nào trong tuần ạ.`, en: `${name} has nothing missing this week.` });
  // Asked by the class's staff in the family's own group: the teacher's request is the decision, so a pause or an earlier
  // nudge does not hold it back; the same student is nudged this way once a day.
  const day = vnDay(familySendAt(ctx, now) ?? now);
  const out = sendNudge(ctx, { studentId: m.studentId, name: m.name, classId: child.classId, items: m.items, key: `${FEATURE_ID}:student:${child.classId}:${isoWeekVn(now)}:${m.studentId}:${day}`, shadow, source: "student", by: r.zaloId });
  if (out.ok && out.duplicate) return biMessage({ vi: `Dạ hôm nay {{me}} đã nhắc ${name} rồi ạ.`, en: `I already nudged ${name} today.` });
  if (!out.ok) {
    return biMessage({ vi: `{{Me}} chưa gửi được: nhóm riêng của ${name} chưa rõ là nhóm nào hoặc đã tắt.`, en: `I could not send it: ${name}'s private group is unclear or switched off.` });
  }
  if (out.at) return biMessage({ vi: `Dạ, ${whenOf(out.at)} {{me}} nhắc bạn ạ (đang giờ im lặng).`, en: `I will nudge them at ${whenOf(out.at)} (quiet hours now).` });
  // The nudge itself is the answer in the thread.
  return {};
}

/** "(in Minh's family group) Vinh nhắc bạn nộp bài nhé": the student of that group gets the nudge there, at once. */
const remindStudentAction = defineAction({
  id: "homework.remindStudent",
  feature: FEATURE_ID,
  description: {
    vi: "Trong nhóm riêng của gia đình một học viên: nhắc bạn đó các bài còn thiếu, kèm hạn nộp. Chỉ thầy cô của lớp và ban quản lý; không nêu tên bạn nào khác. Không cần tham số.",
    en: "In one student's family group: nudge that student about the homework still missing, with due days. The class's teachers and the management only; never names anyone else. No arguments.",
  },
  examples: [
    { vi: "Vinh nhắc bạn nộp bài nhé", en: "please remind him to hand in his homework" },
    { vi: "nhắc con làm nốt bài còn thiếu giúp cô", en: "nudge her about the missing homework please" },
  ],
  reach: "thread",
  quietInThread: true,
  // The run checks the person against the group's class (anyone else gets nothing); the only effect is the nudge in this thread.
  permission: ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)"],
  noConfirm: true,
  addressedOnly: true,
  args: studentArgs,
  idempotencyKey: (a: z.infer<typeof studentArgs>) => a.nonce,
  async run(actx: ActionCtx) {
    await needCtx(actx).pack.site.refresh();
    return remindStudent(actx);
  },
});

// --- student.pause / student.resume ------------------------------------------------------------------------------------------

const pauseArgs = z.object({
  classId: zSaidClass,
  /** The student's name, word for word. */
  student: z.string().min(1).max(100),
  /** The last day of the pause: dd/mm, dd/mm/yyyy or yyyy-mm-dd; empty: until a teacher says the student is back. */
  until: z.string().max(20).optional(),
  nonce,
});
type PauseArgs = z.infer<typeof pauseArgs>;
const resumeArgs = z.object({ classId: zSaidClass, student: z.string().min(1).max(100), nonce });
type ResumeArgs = z.infer<typeof resumeArgs>;

/** The last day (yyyy-mm-dd) a person names ("27/12", "chủ nhật", "hết tuần"), or undefined. A day and month earlier than today is next year's. */
export const lastDayOf = (text: string, today: string): string | undefined => readDate(text, today, { end: true, past: 0 });

function pauseRun(actx: ActionCtx, a: PauseArgs): ActionResult {
  const ctx = needCtx(actx);
  const who = findStudent(ctx, a.classId, a.student);
  if (!who.ok) return who.result;
  const { id, name } = who.student;
  const by = byOf(actx);
  const again: Bi = { vi: "Bạn đi học lại thì {{you}} báo {{me}} một câu, {{me}} nhắc bài tiếp.", en: "Tell me when they are back and I will remind them again." };
  if (a.until === undefined || a.until.trim() === "") {
    // Sick: nobody knows until when. Only a teacher's word ends it.
    const said: Bi = { vi: `tạm dừng nhắc bài cho ${name} (lớp ${a.classId}) cho đến khi bạn đi học lại`, en: `paused homework reminders for ${name} (${a.classId}) until they are back` };
    if (actx.mode === "shadow") return withTrial(actx, { vi: `Chưa ${said.vi}.`, en: `Not ${said.en}.` });
    ctx.pack.families.pauseUntilBack(id, by, "student.pause");
    return biMessage({ vi: `Đã ${said.vi}. ${again.vi}`, en: `Done: ${said.en}. ${again.en}` });
  }
  const today = vnDay(ctx.clock.now());
  const last = lastDayOf(a.until, today);
  if (last === undefined || last < today || last > addDays(today, 60)) {
    return notDone({ vi: `Dừng nhắc ${name} đến hôm nào ạ?`, en: `Until which day shall I stop reminding ${name}?` }, { why: `chưa rõ ngày “${a.until}”, hoặc xa hơn 60 ngày`, need: "ngày cuối (trong 60 ngày tới), hoặc để đến khi bạn đi học lại" });
  }
  const until = atTime(addDays(last, 1), "00:00");
  const d = dayText(new Date(until.getTime() - 60_000));
  const said: Bi = { vi: `tạm dừng nhắc bài cho ${name} (lớp ${a.classId}) đến hết ${d.vi}`, en: `paused homework reminders for ${name} (${a.classId}) to the end of ${d.en}` };
  if (actx.mode === "shadow") return withTrial(actx, { vi: `Chưa ${said.vi}.`, en: `Not ${said.en}.` });
  // A day a teacher names replaces a pause that had no end.
  if (ctx.pack.families.pausedUntil(id)?.getTime() === NO_END.getTime()) ctx.pack.families.resume(id, by);
  ctx.pack.families.pause(id, until, by, "student.pause");
  const kept = ctx.pack.families.pausedUntil(id);
  const longer = kept !== undefined && kept.getTime() > until.getTime();
  return biMessage({
      vi: `Đã ${said.vi}${longer ? ` (bạn đang được tạm dừng lâu hơn, đến ${whenOf(kept)}, nên giữ nguyên)` : ""}. ${again.vi}`,
      en: `Done: ${said.en}${longer ? ` (a longer pause, to ${whenOf(kept)}, was already running and is kept)` : ""}. ${again.en}`,
    });
}

function resumeRun(actx: ActionCtx, a: ResumeArgs): ActionResult {
  const ctx = needCtx(actx);
  const who = findStudent(ctx, a.classId, a.student);
  if (!who.ok) return who.result;
  const { id, name } = who.student;
  if (ctx.pack.families.pausedUntil(id) === undefined) {
    return biMessage({ vi: `{{Me}} vẫn đang nhắc bài cho ${name} (lớp ${a.classId}) như thường ạ.`, en: `Reminders for ${name} (${a.classId}) are not paused.` });
  }
  if (actx.mode === "shadow") return withTrial(actx, { vi: `Chưa nhắc bài lại cho ${name} (lớp ${a.classId}).`, en: `Reminders for ${name} (${a.classId}) were not resumed.` });
  ctx.pack.families.back(id, a.classId, byOf(actx));
  return biMessage({ vi: `Dạ {{me}} nhắc bài lại cho ${name} (lớp ${a.classId}) từ lần tới ạ.`, en: `Thank you. I will remind ${name} (${a.classId}) again from the next time.` });
}

export const pauseAction = staffTool(defineAction({
  id: "student.pause",
  feature: FEATURE_ID,
  description: {
    vi: "Tạm dừng nhắc bài cho một học viên (ốm, đi xa…). classId: mã lớp như B2.2; student: tên học viên, nguyên văn; until (không bắt buộc): ngày cuối cùng, bằng lời của họ (27/12, chủ nhật, hết tuần), chỉ khi người nói nêu ngày; bỏ trống thì dừng đến khi thầy cô báo bạn đi học lại (student.resume).",
    en: "Pause homework reminders for one student (ill, away…). classId: a class code such as B2.2; student: the student's name, word for word; until (optional): the last day in their words (27/12, chủ nhật), only when a day was named; empty: until a teacher says the student is back (student.resume).",
  },
  examples: [
    { vi: "Tuần này Minh lớp B2.2 ốm, đừng nhắc bạn", en: "Minh in B2.2 is ill this week, don't nudge him" },
    { vi: "tạm dừng nhắc An lớp B1.7 đến 3/1", en: "pause nudges for An in B1.7 until 3/1" },
  ],
  reach: "class",
  args: pauseArgs,
  permission: [...CLASS_STAFF],
  scope: (a) => a.classId,
  approver: () => ({ role: "gv", ownClass: true }),
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  describeVi: (a) => `Tạm dừng nhắc bài cho ${a.student} (lớp ${a.classId})${a.until ? ` đến hết ${a.until}` : " cho đến khi bạn đi học lại"}`,
  describeEn: (a) => `Pause homework nudges for ${a.student} (${a.classId})${a.until ? ` to the end of ${a.until}` : " until they are back"}`,
  run: (actx, a: PauseArgs) => Promise.resolve(pauseRun(actx, a)),
}));

const resumeAction = staffTool(defineAction({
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
  reach: "class",
  args: resumeArgs,
  permission: [...CLASS_STAFF],
  scope: (a) => a.classId,
  approver: () => ({ role: "gv", ownClass: true }),
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  describeVi: (a) => `Bỏ tạm dừng nhắc bài cho ${a.student} (lớp ${a.classId})`,
  describeEn: (a) => `Resume homework nudges for ${a.student} (${a.classId})`,
  run: (actx, a: ResumeArgs) => Promise.resolve(resumeRun(actx, a)),
}));

export const nudgesActions: AnyActionDef[] = [stepAction, remindClassAction, remindClassSendAction, remindStudentAction, pauseAction, resumeAction];
