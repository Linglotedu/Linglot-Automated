import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, foldVi, type ActionCtx, type ActionDef, type ActionResult, type Bi } from "@linglot/core";
import { byOf, needCtx } from "../../src/common.js";
import { EVERY_CLASS, saysEveryClass, zClassId, zSaidClass } from "../../src/class-id.js";
import { noClasses, notDone, staffTool } from "../../src/coping.js";
import { zoomUrlIn } from "../../src/domain/text.js";
import { notStarted } from "../../src/records.js";
import { setDaysOff, spanText } from "./days-off.js";
import { alsoSaid, asRecorded, askFor, dateText, dropName, FEATURE_ID, findStaff, fromGiven, keepName, lessonsOn, mayAsk, OPS, prepare, previewOf, readWithAi, regenerate, sayDays, sessionsOn, setTeacher, settingsOf, showText, submit, tellApplied, todayOf, upsertClass, zDate, zSlot, type ChangeAction, type Ctx, type Op } from "./engine.js";
import { foundText, readClassAction, readWholeClass } from "./read-class.js";

const nonce = z.string().min(1).default(() => randomUUID());
const PERMISSION = ["role:bql", "role:admin"] as const;
const BQL_APPROVES = { role: "bql" } as const;

/** Who may change one lesson with nobody asked: the management, and the class's own teacher. */
const ONE_LESSON = [...PERMISSION, "role:gv(own-class)"] as ActionDef<unknown>["permission"];

/** The class a change is about; none for the whole centre. */
const scopeOf = (a: { classId: string }): string | undefined => (saysEveryClass(a.classId) ? undefined : a.classId);

/** What a change says of itself, with facts for whoever ran it, or why it was not made. */
type Applied = Bi[] | { lines: Bi[]; facts: Record<string, unknown> } | { refused: Bi; why: string };

/**
 * A change to a class. The management's own word is enough; anybody else's is approved by BQL in the control room (`oneLesson`:
 * the class's teacher needs no approval either). The approval text is the preview, built from the very arguments that will run. In shadow mode the reply is the same preview marked
 * "(Chế độ thử)" and nothing changes.
 */
function changeAction<A extends { classId: string; nonce: string }>(o: {
  id: ChangeAction;
  args: z.ZodType<A>;
  permission?: ActionDef<A>["permission"];
  oneLesson?: boolean;
  apply: (ctx: Ctx, actx: ActionCtx, a: A) => Applied | Promise<Applied>;
}): ActionDef<A> {
  return defineAction<A>({
    id: o.id,
    feature: FEATURE_ID,
    args: o.args,
    permission: o.permission ?? [...PERMISSION],
    scope: scopeOf,
    internal: true,
    idempotencyKey: (a) => a.nonce,
    ...(o.oneLesson ? { noConfirm: true } : { requiresApproval: BQL_APPROVES }),
    describeVi: (a, view) => previewOf(view.templates, o.id, a, "ask").vi,
    describeEn: (a, view) => previewOf(view.templates, o.id, a, "ask").en,
    async run(actx, a): Promise<ActionResult> {
      const ctx = needCtx(actx);
      if (actx.mode === "shadow") return biMessage(previewOf(ctx.templates, o.id, a, "trial"));
      const done = await o.apply(ctx, actx, a);
      if ("refused" in done) return notDone(done.refused, { why: done.why, keep: false });
      if ("lines" in done) return { ...tellApplied(ctx, actx, o.id, a, done.lines), data: done.facts };
      return tellApplied(ctx, actx, o.id, a, done);
    },
  });
}

const sessionsLine = (r: { added: number; superseded: number }): Bi => ({
  vi: `Lịch các buổi đã cập nhật: thêm ${r.added} buổi, thay ${r.superseded} buổi theo lịch cũ.`,
  en: `Sessions updated: ${r.added} added, ${r.superseded} replaced from the old timetable.`,
});

const setSlotsAction = changeAction({
  id: "class.setSlots",
  args: z.object({ classId: zClassId, slots: z.array(zSlot).min(1).max(14), fromDate: zDate, before: z.array(zSlot).max(50).default([]), nonce }),
  async apply(ctx, actx, a) {
    const by = byOf(actx.requester);
    ctx.pack.classes.ensure(a.classId, by);
    ctx.pack.classes.setSlots(a.classId, a.slots.map((s) => ({ ...s, weekday: s.weekday as 1 | 2 | 3 | 4 | 5 | 6 | 7 })), a.fromDate, by);
    const made = regenerate(ctx, a.classId);
    // The weeks the class's file already has follow the new timetable too; a day that is off stays off.
    const days = ctx.pack.calendar.plannedDays(a.classId, a.fromDate).filter((d) => !ctx.pack.classes.offOn(a.classId, d) && !ctx.pack.calendar.calledOff(a.classId, d));
    const file = await sayDays(ctx, actx, a.classId, days, (d) => ctx.pack.classes.slotsOn(a.classId, d).map((s) => ({ start: s.start })));
    return [sessionsLine(made), ...file];
  },
});

const cancelSessionAction = changeAction({
  id: "class.cancelSession",
  args: z.object({ classId: zClassId, date: zDate, reason: z.string().max(200).default(""), nonce }),
  permission: ONE_LESSON,
  oneLesson: true,
  async apply(ctx, actx, a) {
    // A day beyond the generated horizon gets its session first, so it can be cancelled now.
    if (sessionsOn(ctx, a.classId, a.date).length === 0) ctx.pack.calendar.generate(a.classId, a.date, 1);
    const there = sessionsOn(ctx, a.classId, a.date).filter((s) => s.status !== "superseded");
    const planned = there.filter((s) => s.status === "planned");
    // With no lesson made yet (nobody knows the timetable, or the plan of that week is still to come) the day is kept as it was said.
    if (planned.length === 0 && (there.length > 0 || ctx.pack.calendar.words(a.classId, a.date).some((w) => w.date === a.date && w.lessons.length === 0))) {
      return { refused: { vi: `Buổi ${dateText(a.date).vi} của lớp ${a.classId} đã nghỉ từ trước rồi ạ.`, en: `${a.classId} was already off on ${dateText(a.date).en}.` }, why: "buổi đó đã hủy từ trước" };
    }
    for (const s of planned) ctx.pack.calendar.cancel(s.id, a.reason, byOf(actx.requester));
    const file = await sayDays(ctx, actx, a.classId, [a.date], () => [], () => a.reason);
    return [...(planned.length > 0 ? [{ vi: `Đã hủy ${planned.length} buổi.`, en: `${planned.length} session(s) cancelled.` }] : []), ...file];
  },
});

/** "B1.9 buổi thứ 3 tuần này chuyển sang thứ 4 lúc 19h30": one lesson on another day or at another hour, with its own number. */
const moveSessionAction = changeAction({
  id: "class.moveSession",
  args: z.object({ classId: zClassId, date: zDate, to: zDate, start: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/), was: z.string(), nonce }),
  permission: ONE_LESSON,
  oneLesson: true,
  async apply(ctx, actx, a) {
    if (sessionsOn(ctx, a.classId, a.date).length === 0) ctx.pack.calendar.generate(a.classId, a.date, 1);
    if (!lessonsOn(ctx, a.classId, a.date).includes(a.was)) {
      return { refused: { vi: `Buổi ${dateText(a.date).vi} lúc ${a.was} của lớp ${a.classId} không còn trong lịch ạ.`, en: `The ${a.was} lesson of ${a.classId} on ${dateText(a.date).en} is not in the timetable any more.` }, why: "buổi đó không còn trong lịch" };
    }
    const n = sessionsOn(ctx, a.classId, a.date).find((s) => s.id.endsWith(a.was.replace(":", "")))?.n;
    const moved = { start: a.start, ...(n === undefined ? {} : { n }) };
    const left = lessonsOn(ctx, a.classId, a.date).filter((s) => s !== a.was).map((start) => ({ start }));
    const there = a.to === a.date ? left : lessonsOn(ctx, a.classId, a.to).filter((s) => s !== a.start).map((start) => ({ start }));
    const day = new Map([...(a.to === a.date ? [] : [[a.date, left] as const]), [a.to, [...there, moved].sort((x, y) => x.start.localeCompare(y.start))] as const]);
    return sayDays(ctx, actx, a.classId, [...day.keys()], (d) => day.get(d) ?? [], (d) => (d === a.date ? `học vào ${dateText(a.to).vi}` : ""));
  },
});

/** One class, or the whole centre. */
const zWho = z.union([zClassId, z.literal(EVERY_CLASS)]);

/** "lớp B2.2 nghỉ từ 24/1 đến 2/2", "trung tâm nghỉ lễ đến hết 3/5". */
const addBreakAction = changeAction({
  id: "class.addBreak",
  args: z.object({ classId: zWho, from: zDate, to: zDate, reason: z.string().max(200).default(""), nonce }),
  async apply(ctx, actx, a) {
    if (a.to < a.from) return { refused: { vi: "Ngày cuối của đợt nghỉ đứng trước ngày đầu ạ.", en: "The break ends before it starts." }, why: "ngày cuối đứng trước ngày đầu" };
    return (await setDaysOff(ctx, actx, a, true)) ?? [];
  },
});

/** "B2.2 hôm 1/2 vẫn học nhé": a break or a lesson called off is taken back for these days. */
const endBreakAction = changeAction({
  id: "class.endBreak",
  args: z.object({ classId: zWho, from: zDate, to: zDate, nonce }),
  permission: ONE_LESSON,
  oneLesson: true,
  async apply(ctx, actx, a) {
    const done = await setDaysOff(ctx, actx, { ...a, reason: "" }, false);
    if (done) return done;
    const when = spanText(a);
    return { refused: { vi: `{{Me}} có ghi nghỉ ${when.vi} đâu ạ, lịch vẫn như thường.`, en: `I have nothing off ${when.en}; the lessons go as usual.` }, why: "những ngày đó không ghi nghỉ" };
  },
});

const setStartDateAction = changeAction({
  id: "class.setStartDate",
  args: z.object({ classId: zClassId, startDate: zDate, cycleOffset: z.number().int().min(0).max(199).optional(), cycleLength: z.number().int().min(1).max(200).optional(), nonce }),
  apply(ctx, actx, a) {
    upsertClass(ctx, a.classId, { startDate: a.startDate, ...(a.cycleOffset !== undefined ? { cycleOffset: a.cycleOffset } : {}), ...(a.cycleLength !== undefined ? { cycleLength: a.cycleLength } : {}) }, byOf(actx.requester));
    return [sessionsLine(regenerate(ctx, a.classId))];
  },
});

/** "IE8 có 28 buổi": how many sessions a course has; no start date is needed for it. */
const setCourseAction = changeAction({
  id: "class.setCourse",
  args: z.object({ classId: zClassId, cycleLength: z.number().int().min(1).max(200), nonce }),
  apply(ctx, actx, a) {
    upsertClass(ctx, a.classId, { cycleLength: a.cycleLength }, byOf(actx.requester));
    regenerate(ctx, a.classId);
    return [];
  },
});

/**
 * "Lớp B1.7: GV chính cô A, trợ giảng cô B", from cô Hà or cô Hiền: carried out at once and read back, with
 * the Zalo account each name was matched to, and it wins over any guess. Saying it again with other names changes it. A name
 * that fits two people is asked about; one nobody on Zalo has yet is kept as said and matched once that person is in a group.
 */
export const assignAction = defineAction({
  id: "class.assign",
  feature: FEATURE_ID,
  internal: true,
  reach: "class",
  args: z.object({ classId: zClassId, gv: z.string().min(1).max(100).optional(), ta: z.string().min(1).max(100).optional(), nonce }),
  permission: [...PERMISSION],
  scope: (a) => a.classId,
  // The management's own word, undone by saying it again: nobody else is asked to approve it.
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (actx.mode === "shadow") {
      return biMessage({ vi: `(Chế độ thử) {{Me}} chưa ghi phân công lớp ${a.classId}; bật tính năng “Lịch học các lớp” rồi {{you}} nhắn lại nhé.`, en: `(Trial mode) I did not record who teaches ${a.classId}; switch on “Class timetables”, then say it again.` });
    }
    const by = byOf(actx.requester);
    const said: Bi[] = [];
    const problems: { reply: Bi; typed: string; candidates: string[] }[] = [];
    /** Names nobody on Zalo has yet. */
    const later: string[] = [];
    const before = ctx.pack.classes.get(a.classId);
    for (const [role, typed] of [["gv", a.gv], ["ta", a.ta]] as const) {
      if (typed === undefined) continue;
      const label: Bi = role === "gv" ? { vi: "GV chính", en: "main teacher" } : { vi: "trợ giảng", en: "assistant" };
      if (role === "ta" && ["bot", "vinh"].includes(foldVi(typed))) {
        upsertClass(ctx, a.classId, { ta: "bot" }, by);
        dropName(ctx, a.classId, "ta");
        said.push({ vi: `${label.vi} là {{me}}`, en: `${label.en}: me` });
        continue;
      }
      const who = await findStaff(ctx, a.classId, typed);
      if (!who.ok && who.options.length === 0) {
        keepName(ctx, a.classId, role, typed, by);
        later.push(typed);
        said.push({ vi: `${label.vi} là ${typed}`, en: `${label.en}: ${typed}` });
        continue;
      }
      if (!who.ok) {
        problems.push({ reply: who.reply, typed, candidates: who.options.map((o) => o.name) });
        continue;
      }
      setTeacher(ctx, a.classId, role, who.id, typed, by);
      const was = role === "gv" ? before?.gvId : before?.ta;
      const changed = was !== undefined && was !== "bot" && was !== who.id;
      said.push({ vi: `${label.vi} là ${typed} (Zalo “${who.name}”)${changed ? ", thay người cũ" : ""}`, en: `${label.en}: ${typed} (Zalo “${who.name}”)${changed ? ", replacing the previous one" : ""}` });
    }
    const unseen: Bi = { vi: `${later.join(", ")} {{me}} chưa thấy trên Zalo, vào nhóm giáo viên là {{me}} nhận ra ạ.`, en: `I have not seen ${later.join(", ")} on Zalo yet; I will recognise them once they are in a teacher group.` };
    const vi = [...(said.length > 0 ? [`Dạ {{me}} ghi lớp ${a.classId}: ${said.map((s) => s.vi).join("; ")} ạ.`] : []), ...(later.length > 0 ? [unseen.vi] : []), ...problems.map((p) => p.reply.vi)];
    const en = [...(said.length > 0 ? [`Noted for ${a.classId}: ${said.map((s) => s.en).join("; ")}.`] : []), ...(later.length > 0 ? [unseen.en] : []), ...problems.map((p) => p.reply.en)];
    const text: Bi = { vi: vi.join(" "), en: en.join(" ") };
    return problems.length === 0
      ? { ...biMessage(text), data: { recorded: said.map((s) => s.vi), ...(later.length > 0 ? { notOnZaloYet: later } : {}) } }
      : notDone(text, { why: `chưa tìm ra ai là ${problems.map((p) => p.typed).join(", ")}`, need: "đúng tên Zalo của người đó", facts: { recorded: said.map((s) => s.vi), candidates: problems.flatMap((p) => p.candidates) } });
  },
});

const setZoomLinkAction = changeAction({
  id: "class.setZoomLink",
  args: z.object({ classId: zClassId, url: z.string().min(1).max(500).refine((u) => zoomUrlIn(u) === u, "not a Zoom or Google Meet link"), nonce }),
  permission: [...PERMISSION, "role:gv(own-class)"],
  apply(ctx, actx, a) {
    upsertClass(ctx, a.classId, { zoomLink: a.url }, byOf(actx.requester));
    return [];
  },
});

const setSheetAction = changeAction({
  id: "class.setSheet",
  args: z.object({ classId: zClassId, sheetId: z.string().regex(/^[A-Za-z0-9_-]{3,200}$/), nonce }),
  async apply(ctx, actx, a) {
    const old = ctx.pack.classes.get(a.classId)?.sheetId ?? "";
    upsertClass(ctx, a.classId, { sheetId: a.sheetId }, byOf(actx.requester));
    const trouble = await readWholeClass(ctx, a.classId, actx.requester, { replaced: old !== "" && old !== a.sheetId });
    return { lines: [await foundText(ctx, a.classId, trouble)], facts: { fileRead: trouble === undefined } };
  },
});

/** Several changes of one sentence as one answer: what each said, the facts of all, not done when any was not. */
function together(all: ActionResult[]): ActionResult {
  if (all.length === 1) return all[0] as ActionResult;
  const UNDO = /\n(?:Cần đổi lại thì|Tell me to change it back).*$/u;
  const data = all.map((r) => r.data).filter((d): d is Record<string, unknown> => d !== null && typeof d === "object");
  // How to undo it is said once, at the end.
  const text = (l: "messageVi" | "messageEn"): string => {
    const said = all.map((r) => r[l] ?? "").filter((x) => x !== "");
    return `${said.map((x) => x.replace(UNDO, "")).join("\n")}${said.map((x) => UNDO.exec(x)?.[0]).find((x) => x !== undefined) ?? ""}`;
  };
  return { messageVi: text("messageVi"), messageEn: text("messageEn"), ...(data.length > 0 ? { data: { ...(Object.assign({}, ...data) as Record<string, unknown>), ...(data.some((d) => d.ok === false) ? { ok: false } : {}) } } : {}) };
}

const commandArgs = z.object({
  op: z.enum(OPS as [Op, ...Op[]]),
  classId: zSaidClass,
  text: z.string().min(1).max(1000),
  days: z.array(z.string().min(1).max(60)).max(14).optional(),
  date: z.string().min(1).max(60).optional(),
  to: z.string().min(1).max(60).optional(),
  sessions: z.number().int().min(1).max(200).optional(),
  session: z.number().int().min(1).max(200).optional(),
  time: z.string().min(1).max(60).optional(),
  teacher: z.string().min(1).max(100).optional(),
  assistant: z.string().min(1).max(100).optional(),
  reason: z.string().max(200).optional(),
  link: z.string().min(1).max(500).optional(),
  remove: z.boolean().optional(),
  nonce,
});
const NOT_THEIRS = { why: "người này không đổi được việc này của lớp", keep: false };

/**
 * Step one of every typed change: reads what the conversation gave (and the clock: "thứ 5 tuần này"), checks who asks and
 * the data, then runs the change action, which asks BQL for approval. Anyone may reach it so that a person without the
 * right gets a polite answer instead of silence; the change action checks the permission again.
 */
export const requestAction = staffTool(defineAction({
  id: "class.request",
  feature: FEATURE_ID,
  description: {
    vi: "Ghi hoặc đổi một điều về lớp, kể cả lớp chưa ai nhập: học thứ mấy, mấy giờ (op slots), CẢ LỚP nghỉ một hôm (cancel), dời một buổi sang ngày hay giờ khác (move), cả lớp nghỉ một đợt nhiều ngày (break), cả trung tâm nghỉ lễ (break, classId “tất cả”), ngày khai giảng, buổi học đầu tiên của khóa (opening), một khóa mấy buổi (length), ai dạy, ai trợ giảng (gv), link phòng học Zoom hoặc Google Meet (zoom), bảng tính (sheet). Dùng cho mọi câu về lịch, số buổi, người dạy của lớp, không dùng ghi nhớ cho những điều này. Ngày thi thì dùng exam.schedule, một học viên xin nghỉ thì dùng student.absent, không phải cái này. text: câu của người nói, nguyên văn. Điền thêm điều họ đã nói, bằng lời của họ: {{Me}} tự sửa cả tab KẾ HOẠCH cho khớp, không bảo ai vào file sửa. days: từng buổi như “thứ 3 19h30”, “thứ 7 9h”; date: ngày nghỉ, ngày đầu đợt nghỉ, ngày bắt đầu hoặc ngày áp dụng lịch mới (27/12, mai, tuần sau); to: ngày cuối đợt nghỉ, hoặc ngày mới của buổi được dời (cùng ngày thì bỏ trống); time: giờ mới của buổi được dời; sessions: một khóa mấy buổi; session: ngày bắt đầu là buổi thứ mấy; teacher, assistant: tên; reason: lý do nghỉ; remove: true khi những ngày đã báo nghỉ nay lại học (cancel, break); link: link phòng học hoặc link bảng tính, chép nguyên từ tin có link, kể cả tin trước đó hay tin được quote (docs.google.com/spreadsheets là bảng tính). Một câu nói nhiều điều (lịch, người dạy, số buổi) thì gọi một lần, điền hết.",
    en: "Records or changes something about a class, also one nobody has set up yet: its days and times (op slots), one day off for the WHOLE class (cancel), one lesson on another day or at another hour (move), a break of several days (break), the whole centre closed for a holiday (break, classId “tất cả”), the day its course begins (opening), how many sessions a course has (length), who teaches and who assists (gv), its lesson link on Zoom or Google Meet (zoom), its spreadsheet (sheet). For every sentence about a class's timetable, number of sessions or teachers; these are not notes to remember. An exam date is exam.schedule and one student's absence is student.absent, not this. text: the person's own sentence, word for word. Add what they said, in their words: I correct the KẾ HOẠCH tab too; never tell anybody to edit the file. days: each lesson such as “thứ 3 19h30”; date: the day off, the first day of a break, the start date or when a new timetable begins (27/12, mai, tuần sau); to: the last day of a break, or the new day of a moved lesson (empty when only the hour changes); time: a moved lesson's new hour; sessions: sessions per course; session: which session the start date is; teacher, assistant: names; reason: why it is off; remove: true when days said to be off have their lessons after all (cancel, break); link: the lesson link or the spreadsheet link, copied whole from the message that has it, also an earlier or a quoted one (docs.google.com/spreadsheets is a spreadsheet). When one sentence says several things (timetable, teachers, sessions), call once and fill in all of them.",
  },
  examples: [
    { vi: "IE8 có 28 buổi em nhé", en: "IE8 has 28 sessions" },
    { vi: "Vinh ơi tuần này lớp B2.2 nghỉ thứ 4 nhé", en: "B2.2 has no class this Wednesday" },
    { vi: "Lớp B1.9 học thứ 3 với thứ 6 lúc 8h tối, cô Mai dạy, trợ giảng cô Lan", en: "B1.9 meets Tue and Fri at 8 pm, Ms Mai teaches, Ms Lan assists" },
    { vi: "lớp B1.7 từ tuần sau học thứ 3, 5 lúc 19h30", en: "B1.7 moves to Tue and Thu at 19:30 from next week" },
    { vi: "B1.9 buổi thứ 3 tuần này dời sang thứ 4 19h30 nhé", en: "B1.9: this Tuesday's lesson moves to Wednesday 19:30" },
    { vi: "lớp B2.2 nghỉ Tết từ 24/1 đến 2/2", en: "B2.2 has a break from 24/1 to 2/2" },
    { vi: "trung tâm nghỉ lễ từ tối 29/4 đến hết 3/5, em đừng nhắc ai nhé", en: "the centre is closed from the evening of 29/4 to 3/5, remind nobody" },
    { vi: "Lớp B1.7: GV chính cô Lan, trợ giảng cô Mai", en: "B1.7 teacher is Ms Lan, assistant is Ms Mai" },
  ],
  verbatim: ["text", "link"],
  reach: "class",
  args: commandArgs,
  // A GV for the class room link and single lessons of their own class, which `mayAsk` checks.
  permission: [...PERMISSION, "role:gv(own-class)"],
  scope: scopeOf,
  addressedOnly: true,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a) {
    const ctx = needCtx(actx);
    const every = saysEveryClass(a.classId);
    if (every && a.op !== "break" && a.op !== "cancel") return notDone({ vi: "Việc này {{me}} làm theo từng lớp ạ, {{you}} nói lớp nào ạ?", en: "I do this class by class; which class do you mean?" }, { why: "việc này làm theo từng lớp", need: "mã lớp" });
    const classId = every ? EVERY_CLASS : a.classId;
    const same = a.op === "slots" ? asRecorded(ctx, a.classId, a.text, a.days) : undefined;
    if (same) return same;
    const refused = mayAsk(ctx, actx.requester, { op: a.op, classId });
    if (refused) return notDone(refused, NOT_THEIRS);
    if (every && ctx.pack.classes.list({ status: "active" }).length === 0) return noClasses(ctx, actx.requester);
    const { defaultDurationMin } = settingsOf(ctx);
    const today = todayOf(ctx);
    let req = fromGiven(a.op, classId, a.text, a, today, defaultDurationMin);
    if (!req) {
      if (a.op === "zoom" || every || a.remove === true) return askFor(a.op, a.remove === true);
      const read = await readWithAi(ctx, a.link === undefined ? a.text : `${a.text} ${a.link}`, a.op);
      if (!read.ok) return read.result;
      req = { ...read.req, classId: a.classId };
      const again = mayAsk(ctx, actx.requester, req);
      if (again) return notDone(again, NOT_THEIRS);
    }
    // One sentence may say several things: each is done, and one answer tells them all.
    const done: ActionResult[] = [];
    for (const [i, one] of [req, ...(every ? [] : alsoSaid(req, a))].entries()) {
      const no = mayAsk(ctx, actx.requester, one);
      if (no !== undefined && i > 0) continue;
      const p = no === undefined ? prepare(ctx, one) : { ok: false as const, result: notDone(no, NOT_THEIRS) };
      done.push(p.ok ? await submit(ctx, actx, p, i === 0 ? a.nonce : `${a.nonce}:${i}`) : p.result);
    }
    const all = together(done);
    // Whoever gives a file wants to know that he reads it, and whether he reads it right.
    const facts = all.data as { ok?: boolean; fileRead?: boolean } | undefined;
    if (req.op !== "sheet" || facts?.ok === false) return all;
    const next = facts?.fileRead === false
      ? "Nói thật với họ: link thì em ghi rồi, nhưng file em CHƯA đọc được, vì sao, cần họ làm gì; em tự thử lại vài phút một lần."
      : "Kể lại đủ những gì em đọc được trong file và còn thiếu gì, để họ biết đúng hay sai.";
    const waits = notStarted(ctx, a.classId);
    return { ...all, data: { ...facts, next: waits === undefined ? next : `${next} Và nói luôn: ${waits}.` } };
  },
}), { everyClass: true });

/** "lịch lớp B2.2" / "timetable B2.2": read-only, so it may run on a guess. */
export const showAction = staffTool(defineAction({
  id: "class.show",
  feature: FEATURE_ID,
  description: {
    vi: "Mọi điều đã ghi về một lớp, hoặc về mọi lớp: học thứ mấy, mấy giờ, một khóa mấy buổi, ngày bắt đầu, giáo viên, trợ giảng, link phòng học, đợt nghỉ và các buổi sắp tới. Dùng khi hỏi lớp học lúc nào, có những lớp nào, đã nhập gì cho lớp. Chỉ đọc. classId: mã lớp như B1.7 (bỏ trống để xem mọi lớp).",
    en: "Everything recorded about a class, or about every class: its days and times, sessions per course, start date, teacher, assistant, lesson link, breaks and coming lessons. For when a class meets, which classes there are, or what was entered for one. Read-only. classId: a class code such as B1.7 (empty for every class).",
  },
  examples: [
    { vi: "lớp B1.7 học mấy giờ", en: "when does B1.7 have class?" },
    { vi: "mình có những lớp nào rồi em", en: "which classes do we have?" },
  ],
  readOnly: true,
  reach: "read",
  args: z.object({ classId: zSaidClass.optional(), nonce }),
  permission: [...PERMISSION],
  noConfirm: true,
  idempotencyKey: (a) => `${a.classId ?? "all"}:${a.nonce}`,
  run(actx, a) {
    const ctx = needCtx(actx);
    if (a.classId === undefined && ctx.pack.classes.list({ status: "active" }).length === 0) return Promise.resolve(noClasses(ctx, actx.requester));
    return Promise.resolve(biMessage(showText(ctx, a.classId)));
  },
}));

export const timetableActions = [
  requestAction, showAction, setSlotsAction, cancelSessionAction, moveSessionAction, addBreakAction, endBreakAction, setStartDateAction, setCourseAction, assignAction, setZoomLinkAction,
  setSheetAction, readClassAction,
];
