import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, biText, defineAction, isoWeekVn, vnDate, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { byOf, needCtx, talksWithFamilies } from "../../src/common.js";
import { zSaidClass } from "../../src/class-id.js";
import { notDone, staffTool } from "../../src/coping.js";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import type { AssignmentKind } from "../../src/domain/events.js";
import { namesOf, type StatKind } from "../../src/domain/stats-table.js";
import { isToldOnly, missingFor, sawWeek, SITE_KINDS, weekClosesAt, type MissingItem, type Submission } from "../../src/domain/submissions.js";
import { mondayOfIsoWeek, workName, type Assignment } from "../../src/domain/weeks.js";
import { readDate } from "../../src/domain/when.js";
import { headingsOf } from "../../src/sheets/stats-tab.js";
import { ddmmOf, redIn, shownAt, spanOf } from "../../src/stats.js";
import { findStudent, namesIn } from "../../src/student-person.js";
import { weekMeant, weekNamed } from "../../src/week-meant.js";
import { ddmmAt, FEATURE_ID, hhmm, kindsIn, linksOf, objects, weekBefore, type Ctx } from "./engine.js";

const nonce = z.string().min(1).default(() => randomUUID());
/** The class's GV or TA, and the management. */
const CLASS_STAFF = ["role:bql", "role:admin", "role:gv(own-class)", "role:ta(own-class)"] as const;
const KINDS = ["workbook", "k12", "shadowing", "summary", "notebook", "workbook_fix", "writing_fix", "supplementary", "test"] as const satisfies readonly AssignmentKind[];
const zKind = z.enum(KINDS);
const zWeek = z.enum(["this", "last"]);

/** How each kind is named to people. */
export const KIND_NAMES: Record<AssignmentKind, Bi> = {
  workbook: { vi: "Workbook", en: "Workbook" },
  k12: { vi: "K12", en: "K12" },
  shadowing: { vi: "Shadowing", en: "Shadowing" },
  summary: { vi: "Bài viết", en: "Writing" },
  notebook: { vi: "Vở ghi", en: "Notebook" },
  workbook_fix: { vi: "vở chữa Workbook", en: "Workbook corrections" },
  writing_fix: { vi: "vở chữa bài viết", en: "writing corrections" },
  supplementary: { vi: "bài bổ trợ", en: "supplementary work" },
  test: { vi: "bài kiểm tra", en: "test" },
};

/** The ISO week asked for: this calendar week (Monday to Sunday) or the one before. */
const weekOf = (ctx: Ctx, which: "this" | "last" | undefined): string => (which === "last" ? weekBefore(ctx.clock.now()) : isoWeekVn(ctx.clock.now()));

const weekText = (isoWeek: string): Bi => {
  const { from, to } = spanOf(isoWeek);
  const span = `${from}–${to}`;
  return { vi: `tuần ${span}`, en: `the week ${span}` };
};

/** The week's assignments of a kind (every kind when none is named). */
const assignmentsOf = (ctx: Ctx, classId: string, isoWeek: string, kind: AssignmentKind | undefined): Assignment[] =>
  ctx.pack.weeks.assignments(classId, isoWeek).filter((a) => kind === undefined || a.kind === kind);

const capital = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

const noWork = (classId: string, isoWeek: string, kind: AssignmentKind | undefined): ActionResult => {
  const w = weekText(isoWeek);
  const k = kind === undefined ? undefined : KIND_NAMES[kind];
  return notDone(
    { vi: `${capital(w.vi)} lớp ${classId} {{me}} chưa thấy giao bài ${k?.vi ?? "nào"} nên chưa đánh dấu được ạ.`, en: `I see no ${k?.en ?? "homework"} set for ${classId} in ${w.en}, so I could not tick it off.` },
    { why: `${w.vi} lớp chưa có bài ${k?.vi ?? "nào"} được giao`, need: "bài được giao trong tuần (kế hoạch tuần)", facts: { classId } },
  );
};

const listOf = (list: Assignment[]): Bi => ({
  vi: list.map((a) => `${KIND_NAMES[a.kind].vi} (${a.title})`).join(", "),
  en: list.map((a) => `${KIND_NAMES[a.kind].en} (${a.title})`).join(", "),
});

const TRIAL: Bi = { vi: "(Chế độ thử) ", en: "(Trial mode) " };
const withTrial = (shadow: boolean, b: Bi): Bi => (shadow ? { vi: TRIAL.vi + b.vi, en: TRIAL.en + b.en } : b);

// --- submission.mark ---------------------------------------------------------------------------------------------------------

const markArgs = z.object({
  classId: zSaidClass,
  student: z.string().min(1).max(400),
  kind: zKind.optional(),
  /** "last", or a day of the week they mean ("28/12"). "this" is what stands there when nobody named a week: then the chat decides. */
  week: z.string().trim().max(40).optional(),
  onTime: z.boolean().optional(),
  notYet: z.boolean().optional(),
  nonce,
});
type MarkArgs = z.infer<typeof markArgs>;

const FIX_KINDS: readonly AssignmentKind[] = ["workbook_fix", "writing_fix"];
/** Two calls this close together come from one message: the second puts the first right. */
const SAME_BREATH_MS = 3 * 60_000;

/**
 * "Bài chép chữa" alone does not say of what. The week's homework tells, where it has one of the two books; else the class's own statistics
 * ("Chép lại bài chữa viết").
 */
function bookMeant(ctx: Ctx, classId: string, isoWeek: string, kind: AssignmentKind | undefined): AssignmentKind | undefined {
  if (kind === undefined || !FIX_KINDS.includes(kind)) return kind;
  const set = FIX_KINDS.filter((k) => assignmentsOf(ctx, classId, isoWeek, k).length > 0);
  const heads = headingsOf(ctx.db, classId);
  const kept = set.length > 0 ? set : FIX_KINDS.filter((k) => heads.has(k as "workbook_fix" | "writing_fix"));
  return kept.length === 1 ? kept[0] : kind;
}

function markRun(actx: ActionCtx, a: MarkArgs): ActionResult {
  const ctx = needCtx(actx);
  const found = namesIn(a.student).map((n) => findStudent(ctx, a.classId, n));
  const students = found.flatMap((f) => (f.ok ? [f.student] : []));
  const unknown = found.flatMap((f) => (f.ok ? [] : [f.result]));
  const [st] = students;
  if (st === undefined) return unknown[0] ?? notDone({ vi: "Bài của bạn nào ạ?", en: "Whose work is it?" }, { why: "chưa rõ bạn nào", need: "tên học viên" });
  const now = isoWeekVn(ctx.clock.now());
  // The week the person names; "tuần trước" of the conversation; else the week this chat is about.
  const inWords = weekNamed(ctx, actx.words);
  const named = inWords ?? (a.week === "last" ? weekOf(ctx, "last") : a.week === undefined || a.week === "this" ? undefined : weekNamed(ctx, `tuần ${a.week}`));
  const meant = named ?? weekMeant(ctx, actx.requester, { classId: a.classId, kind: a.kind, students: new Set(students.map((s) => s.id)) });
  // What is taken back is where it was recorded.
  const recorded = (w: string): boolean => {
    const work = assignmentsOf(ctx, a.classId, w, bookMeant(ctx, a.classId, w, a.kind)).map((x) => x.id);
    return ctx.pack.submissions.forWeek(a.classId, w, { closed: true }).some((s) => isToldOnly(s) && s.assignmentId !== undefined && work.includes(s.assignmentId) && students.some((x) => x.id === s.studentId));
  };
  const isoWeek = (a.notYet === true && named === undefined ? [meant, now, weekOf(ctx, "last")].find(recorded) : undefined) ?? meant;
  const shadow = actx.mode === "shadow";
  const kind = bookMeant(ctx, a.classId, isoWeek, a.kind);
  let list = assignmentsOf(ctx, a.classId, isoWeek, kind);
  if (list.length === 0) {
    // Of a week that is over a colleague's word is enough, whether its plan named the work or not. In the week that runs it would be homework set for everybody.
    if (kind === undefined || isoWeek >= now || a.notYet === true || shadow) return noWork(a.classId, isoWeek, kind);
    ctx.pack.weeks.addAssignment({ classId: a.classId, isoWeek, kind, title: capital(KIND_NAMES[kind].vi), dueAt: new Date(`${addDays(mondayOfIsoWeek(isoWeek), 6)}T19:59:00+07:00`), said: true });
    list = assignmentsOf(ctx, a.classId, isoWeek, kind);
  }
  const what = listOf(list);
  const w = weekText(isoWeek);
  const names = students.map((s) => s.name).join(", ");
  // Without a kind, a week with several assignments is not guessed: a mark with no assignment would still show the student
  // as missing in homework.missing, so the bot asks which one instead.
  if (a.kind === undefined && list.length > 1) {
    return notDone(
      { vi: `${capital(w.vi)} lớp ${a.classId} có ${what.vi}. ${names} nộp bài nào rồi ạ?`, en: `${a.classId} has ${what.en} for ${w.en}. Which one did ${names} hand in?` },
      { why: "tuần này có nhiều bài", need: "bài nào", facts: { student: names, assignments: list.map((x) => ({ kind: x.kind, title: x.title })) } },
    );
  }
  const rest: Bi = { vi: unknown.map((x) => ` ${x.messageVi ?? ""}`).join(""), en: unknown.map((x) => ` ${x.messageEn ?? ""}`).join("") };
  if (a.notYet === true) {
    const gone = shadow ? students : students.filter((s) => list.map((x) => ctx.pack.submissions.unmark({ studentId: s.id, assignmentId: x.id })).includes(true));
    if (gone.length === 0) {
      return notDone(
        { vi: `${capital(w.vi)} {{me}} không ghi theo lời thầy cô là ${names} đã nộp ${what.vi}, nên không có gì để gỡ ạ.`, en: `For ${w.en} I have no word of a teacher that ${names} handed in ${what.en}, so there is nothing to take back.` },
        { why: "không có lời ghi nào như vậy", keep: false },
      );
    }
    // The word is gone; a photo of it still says that it was handed in.
    const photos = ctx.pack.submissions.forWeek(a.classId, isoWeek, { closed: true }).filter((s) => s.counts && list.some((x) => x.id === s.assignmentId));
    const shown = gone.filter((s) => photos.some((x) => x.studentId === s.id)).map((s) => s.name).join(", ");
    const bare = gone.filter((s) => !photos.some((x) => x.studentId === s.id)).map((s) => s.name).join(", ");
    return biMessage(withTrial(shadow, {
      vi: `${bare === "" ? `Đã gỡ lời ghi ${what.vi} (${w.vi}).` : `Đã gỡ: ${bare} chưa nộp ${what.vi} (${w.vi}).`}${shown === "" ? "" : ` ${shown} có gửi ảnh bài này nên vẫn là đã nộp.`}${rest.vi}`,
      en: `${bare === "" ? `Taken back what was noted of ${what.en} (${w.en}).` : `Taken back: ${bare} did not hand in ${what.en} (${w.en}).`}${shown === "" ? "" : ` ${shown} sent a photo of it, so it stays handed in.`}${rest.en}`,
    }));
  }
  // Called once more with the week it belongs to: what the same words put into the other week a moment ago is taken out of there.
  const moved = shadow || inWords !== undefined || named === undefined ? [] : [now, weekOf(ctx, "last")].filter((x) => x !== isoWeek).flatMap((other) => {
    const work = assignmentsOf(ctx, a.classId, other, kind).map((x) => x.id);
    return ctx.pack.submissions.forWeek(a.classId, other, { closed: true })
      .filter((s) => isToldOnly(s) && s.assignmentId !== undefined && work.includes(s.assignmentId) && students.some((x) => x.id === s.studentId) && ctx.clock.now().getTime() - s.receivedAt.getTime() < SAME_BREATH_MS)
      .filter((s) => ctx.pack.submissions.unmark({ studentId: s.studentId, assignmentId: s.assignmentId! })).map(() => weekText(other));
  });
  if (moved[0] !== undefined) {
    rest.vi += ` Lời ghi lúc nãy ở ${moved[0].vi} {{me}} gỡ rồi.`;
    rest.en += ` What I had just put into ${moved[0].en} is taken out again.`;
  }
  const handed = ctx.pack.submissions.forWeek(a.classId, isoWeek, { closed: true }).filter((s) => s.counts);
  const isNew = a.onTime === true || students.some((s) => list.some((x) => !handed.some((h) => h.studentId === s.id && h.assignmentId === x.id)));
  const red = isNew ? new Map<string, StatKind[]>() : redIn(ctx, a.classId, isoWeek);
  /** What they named is right already and the work it is mixed up with is in red: they mean that one, and this is no word about the other. */
  const meansOther = (s: { id: string }): boolean => list.some((x) => (red.get(s.id) ?? []).some((k) => k !== x.kind && KIN.some((kin) => kin.includes(k) && kin.includes(x.kind))));
  if (!shadow) {
    const by = byOf(actx.requester);
    for (const s of students.filter((x) => !meansOther(x))) for (const x of list) ctx.pack.submissions.mark({ studentId: s.id, classId: a.classId, isoWeek, assignmentId: x.id, ...(a.onTime ? { onTime: true } : {}), by });
  }
  // Nobody said which week, and this week has such work too: he says which one it went to, so that they can put it right.
  const weekTaken = named !== undefined || isoWeek === now || assignmentsOf(ctx, a.classId, now, kind).length === 0 ? {}
    : { weekTaken: `Họ không nói tuần nào nên em ghi vào ${w.vi}: nói rõ tuần đó trong câu trả lời. Thấy rõ là họ nói về tuần này thì gọi lại với week “${ddmmOf(mondayOfIsoWeek(now))}”, lời ghi chuyển sang tuần đó.` };
  // This cell was right already: whoever has the table before them means another one, still in red.
  if (!isNew) {
    const still = students.map((s) => ({ student: s.name, kinds: red.get(s.id) ?? [] })).filter((s) => s.kinds.length > 0);
    const left = still.map((s) => ({ student: s.student, ...namesOf(s.kinds) }));
    return {
      ...biMessage({
        vi: `${capital(what.vi)} của ${names} (${w.vi}) {{me}} đã ghi là đã nộp từ trước rồi ạ, lần này không có gì đổi.${left.map((x) => ` ${x.student} còn “Chưa nộp”: ${x.vi}.`).join("")}${rest.vi}`,
        en: `${what.en} of ${names} (${w.en}) was recorded as handed in before; nothing changed.${left.map((x) => ` ${x.student} still has “not handed in”: ${x.en}.`).join("")}${rest.en}`,
      }),
      data: {
        ok: true, nothingChanged: true, ...weekTaken,
        ...(still.length === 0 ? {} : { stillRed: still, next: "Ô họ vừa nói vốn đã đúng, vậy họ đang nói về ô còn đỏ. Ô đỏ hợp với lời họ (họ nói “bài viết” mà ô đỏ là vở chữa bài viết) thì gọi lại submission.mark với kind đó. Không hợp thì nói thật là ô này đã ghi từ trước và hỏi họ muốn sửa ô nào; đừng nói là vừa ghi." }),
      },
    };
  }
  const shown = actx.requester.kind === "person" ? shownAt(ctx, actx.requester.threadId, a.classId, isoWeek) : undefined;
  return {
    ...biMessage(
      withTrial(shadow, {
        vi: `Đã ghi: ${names} đã nộp ${what.vi} (${w.vi})${a.onTime ? ", tính đúng hạn" : ""}. Không gửi gì cho gia đình.${rest.vi}`,
        en: `Recorded: ${names} handed in ${what.en} (${w.en})${a.onTime ? ", counted on time" : ""}. Nothing was sent to the family.${rest.en}`,
      }),
    ),
    ...(!shadow && shown === undefined && rest.vi === "" && !("weekTaken" in weekTaken) ? { quiet: true as const } : {}),
    ...(shadow || shown === undefined ? ("weekTaken" in weekTaken ? { data: { ok: true, ...weekTaken } } : {}) : { data: { ok: true, ...weekTaken, next: `Bảng ${w.vi} đã gửi vào đây lúc ${hhmm(shown)} nay cũ rồi: ghi xong mọi ô họ nói thì gọi stats.file (classId ${a.classId}, week “${w.vi}”) đúng một lần để gửi bảng mới, không đợi họ nhắc.` } }),
  };
}

/** "Bài của An cô nhận qua tin riêng rồi", "tính đúng hạn cho Minh": the GV or TA counts work the bot did not see, or counts it on time. */
const markAction = staffTool(defineAction({
  id: "submission.mark",
  feature: FEATURE_ID,
  description: {
    vi: "Thầy cô báo học viên đã nộp bài mà {{me}} không thấy (nhận qua tin riêng), hay muốn tính một bài nộp muộn là đúng hạn. student: tên một hay nhiều bạn cùng nộp loại bài đó, cách nhau bằng dấu phẩy; kind: workbook, k12, shadowing, summary (bài viết), notebook (vở ghi), workbook_fix (vở chữa Workbook), writing_fix (vở chữa bài viết, chép lại bài chữa), supplementary hoặc test, bỏ trống khi họ không nói; week: last, hay một ngày của tuần họ nói (28/12), bỏ trống khi họ không nói; onTime: true khi muốn tính đúng hạn; notYet: true khi họ bảo {{me}} ghi nhầm, các bạn đó chưa nộp.",
    en: "A teacher says that a student handed in work I did not see (a private message), or wants late work counted on time. student: one name or several with commas; kind: workbook, k12, shadowing, summary (writing), notebook, workbook_fix or writing_fix (corrections), supplementary or test; week: last, or a day of the week they mean (28/12), left out when they say none; onTime: count it on time; notYet: my record was wrong, they have not handed it in.",
  },
  examples: [
    { vi: "Bài workbook của An lớp B2.2 cô nhận qua tin riêng rồi", en: "I got An's workbook for B2.2 privately" },
    { vi: "Tính đúng hạn K12 cho Minh lớp B2.2 nhé", en: "count Minh's K12 in B2.2 as on time" },
  ],
  reach: "class",
  args: markArgs,
  permission: [...CLASS_STAFF],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `${a.notYet === true ? "gỡ lời ghi đã nộp" : "ghi nhận"} bài ${a.kind === undefined ? "" : `${KIND_NAMES[a.kind].vi} `}của ${a.student} lớp ${a.classId}${a.onTime ? " (tính đúng hạn)" : ""}`,
  describeEn: (a) => `${a.notYet === true ? "take back" : "record"} ${a.kind === undefined ? "the homework" : KIND_NAMES[a.kind].en} of ${a.student} in ${a.classId}${a.onTime ? " (on time)" : ""}`,
  run: (actx, a) => Promise.resolve(markRun(actx, a)),
}));

// --- submission.extend -------------------------------------------------------------------------------------------------------

/** The day an extension ends (yyyy-mm-dd), as people say it: "27/12", "chủ nhật", "hết tuần sau", "mai". Undefined when it cannot be read. */
export const parseUntil = (text: string, today: string): string | undefined => readDate(text, today, { end: true, past: 183 });

const extendArgs = z.object({
  classId: zSaidClass,
  student: z.string().min(1).max(100),
  until: z.string().min(1).max(40),
  kind: zKind.optional(),
  week: zWeek.optional(),
  nonce,
});
type ExtendArgs = z.infer<typeof extendArgs>;

function extendRun(actx: ActionCtx, a: ExtendArgs): ActionResult {
  const ctx = needCtx(actx);
  const st = findStudent(ctx, a.classId, a.student);
  if (!st.ok) return st.result;
  const day = parseUntil(a.until, vnDay(ctx.clock.now()));
  if (day === undefined) {
    return notDone({ vi: `Cho ${st.student.name} nộp đến hôm nào ạ?`, en: `Until which day may ${st.student.name} hand it in?` }, { why: `chưa rõ ngày “${a.until}”`, need: "hạn nộp mới" });
  }
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const dueAt = vnDate(y, m, d, 23, 59);
  if (dueAt.getTime() <= ctx.clock.now().getTime()) {
    return notDone({ vi: `Ngày ${ddmmOf(day)} đã qua rồi ạ. Cho ${st.student.name} nộp đến hôm nào ạ?`, en: `${ddmmOf(day)} has passed. Until which day may ${st.student.name} hand it in?` }, { why: "ngày này đã qua", need: "hạn nộp mới" });
  }
  const isoWeek = weekOf(ctx, a.week);
  const list = assignmentsOf(ctx, a.classId, isoWeek, a.kind);
  if (list.length === 0) return noWork(a.classId, isoWeek, a.kind);
  const shadow = actx.mode === "shadow";
  const by = byOf(actx.requester);
  if (!shadow) for (const x of list) ctx.pack.submissions.extend(st.student.id, x.id, dueAt, by);
  const what = listOf(list);
  const family = ctx.pack.families.familyOf(st.student.id);
  if (family) {
    const kinds = [...new Set(list.map((x) => x.kind))];
    const b = ctx.templates.both("extended", {
      // The given name: "Phạm Minh Hiền" → "Hiền".
      name: st.student.name.trim().split(/\s+/u).at(-1) ?? st.student.name,
      what: { vi: kinds.map((k) => KIND_NAMES[k].vi).join(", "), en: kinds.map((k) => KIND_NAMES[k].en).join(", ") },
      until: ddmmOf(day),
    });
    // In shadow mode this is a draft; at night the outbox holds it until the morning.
    actx.send({ threadId: family.threadId, threadKind: "group", ...biText(b) }, { priority: 2, idempotencyKey: `${FEATURE_ID}:extend:${a.classId}:${isoWeek}:${st.student.id}:${day}` });
  }
  const told: Bi = family
    ? { vi: " {{Me}} nhắn nhóm riêng của gia đình bạn ấy.", en: " I am telling the family in their private group." }
    : { vi: " Bạn ấy chưa có nhóm riêng được xác nhận nên {{me}} không nhắn gia đình.", en: " There is no confirmed private group for this student, so the family is not told." };
  return biMessage(
    withTrial(shadow, {
      vi: `Đã gia hạn cho ${st.student.name} lớp ${a.classId} đến hết ${ddmmOf(day)}: ${what.vi}.${told.vi}`,
      en: `${st.student.name} of ${a.classId} has until the end of ${ddmmOf(day)} for: ${what.en}.${told.en}`,
    }),
  );
}

/** "Cho Minh nộp đến chủ nhật": the GV or TA gives a student more time; after 'đúng' the family's group is told. */
const extendAction = staffTool(defineAction({
  id: "submission.extend",
  feature: FEATURE_ID,
  description: {
    vi: "Gia hạn nộp bài cho một học viên (chỉ giáo viên, trợ giảng của lớp hoặc ban quản lý quyết định), rồi nhắn nhóm riêng của gia đình. classId: mã lớp như B2.2; student: tên học viên, nguyên văn; until: hạn mới, bằng lời của họ (27/12, chủ nhật, hết tuần sau); kind: workbook, k12, shadowing, summary, notebook (vở ghi), workbook_fix (vở chữa Workbook), writing_fix (vở chữa bài viết), supplementary hoặc test (bỏ trống = mọi bài của tuần); week: this (mặc định) hoặc last.",
    en: "Gives one student more time for homework (only the class's teacher or TA, or the management, decide), then tells the family in their private group. classId: a class code such as B2.2; student: the student's name, word for word; until: the new last day in their words (27/12, chủ nhật, Sunday); kind: workbook, k12, shadowing, summary, notebook, workbook_fix, writing_fix, supplementary or test (empty = all of the week's work); week: this (default) or last.",
  },
  examples: [
    { vi: "Cho Minh lớp B2.2 nộp K12 đến chủ nhật", en: "let Minh in B2.2 hand in K12 by Sunday" },
    { vi: "Gia hạn workbook cho An B2.2 đến 27/12", en: "extend An's workbook in B2.2 to 27/12" },
  ],
  verbatim: ["student"],
  reach: "class",
  args: extendArgs,
  permission: [...CLASS_STAFF],
  scope: (a) => a.classId,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `gia hạn ${a.kind === undefined ? "bài" : KIND_NAMES[a.kind].vi} cho ${a.student} lớp ${a.classId} đến ${a.until} và nhắn nhóm riêng của gia đình`,
  describeEn: (a) => `give ${a.student} of ${a.classId} until ${a.until} for ${a.kind === undefined ? "the homework" : KIND_NAMES[a.kind].en} and tell the family's private group`,
  run: (actx, a) => Promise.resolve(extendRun(actx, a)),
}));

// --- homework.missing --------------------------------------------------------------------------------------------------------

const missingArgs = z.object({ classId: zSaidClass, kind: zKind.optional(), week: zWeek.optional(), nonce });
type MissingArgs = z.infer<typeof missingArgs>;

type MissingWork = {
  kind: AssignmentKind;
  title: string;
  due: string;
  /** Nothing received, no result, no more time given. */
  missing: string[];
  late: string[];
  /** Handed in after the week closed, where that does not count. */
  afterClose: string[];
  /** Not in yet, and the teacher gave more time. */
  extended: { name: string; until: string }[];
  /** They say it is done on its site; no result list has shown it yet. */
  claimed: string[];
};
type MissingReport = {
  classId: string;
  week: string;
  students: number;
  work: MissingWork[];
  /** Work received that nobody could put under an assignment. */
  unplaced: string[];
  /** The students whose group, or class, he came into in the middle of this week: what they handed in before that he never saw. */
  sawOnlyPartOf?: string[];
  /** Work handed in as a link, which only a person can open. */
  links: { name: string; kind?: AssignmentKind; url: string }[];
};

/** Who has not handed in each of the week's assignments, by name, as every other answer about missing work counts it (`missingFor`). */
function missingReport(ctx: Ctx, classId: string, isoWeek: string, kind: AssignmentKind | undefined): MissingReport {
  const now = ctx.clock.now();
  const roster = ctx.pack.students.list(classId);
  const left = missingFor(ctx.pack, classId, isoWeek, now, { upcoming: true });
  const subs = ctx.pack.submissions.forWeek(classId, isoWeek, { closed: true });
  const namesOf = (list: Submission[]): string[] => roster.filter((st) => list.some((s) => s.studentId === st.id)).map((st) => st.name);
  const all = ctx.pack.weeks.assignments(classId, isoWeek);
  const partly = roster.filter((st) => !sawWeek(ctx.pack, classId, isoWeek, st.id)).map((st) => st.name);
  return {
    ...(partly.length > 0 ? { sawOnlyPartOf: partly } : {}),
    classId,
    week: weekText(isoWeek).vi,
    students: roster.length,
    work: all.filter((a) => kind === undefined || a.kind === kind).map((a) => {
      const open = left.flatMap((m) => m.items.filter((i) => i.assignment.id === a.id).map((i) => ({ name: m.name, until: ddmmAt(i.dueAt), more: i.extended && i.dueAt.getTime() > now.getTime() })));
      return {
        kind: a.kind, title: a.title, due: ddmmAt(a.dueAt),
        missing: open.filter((o) => !o.more).map((o) => o.name),
        late: namesOf(subs.filter((s) => s.assignmentId === a.id && s.late && s.counts)),
        afterClose: namesOf(subs.filter((s) => s.assignmentId === a.id && !s.counts)),
        extended: open.filter((o) => o.more).map(({ name, until }) => ({ name, until })),
        claimed: left.filter((m) => m.claimed.some((i) => i.assignment.id === a.id)).map((m) => m.name),
      };
    }),
    unplaced: namesOf(subs.filter((s) => s.assignmentId === undefined)),
    links: subs.flatMap((s) => {
      const name = roster.find((st) => st.id === s.studentId)?.name;
      const of = all.find((a) => a.id === s.assignmentId)?.kind;
      return name === undefined || (kind !== undefined && of !== undefined && of !== kind) ? [] : linksOf(ctx, s.id).map((url) => ({ name, ...(of !== undefined ? { kind: of } : {}), url }));
    }),
  };
}

function missingText(r: MissingReport, isoWeek: string, kind: AssignmentKind | undefined): Bi {
  const w = weekText(isoWeek);
  const vi: string[] = [];
  const en: string[] = [];
  if (r.work.length === 0) {
    const k = kind === undefined ? undefined : KIND_NAMES[kind];
    vi.push(`Lớp ${r.classId} chưa có bài ${k?.vi ?? "nào"} được giao trong ${w.vi}.`);
    en.push(`${r.classId} has no ${k?.en ?? "homework"} on record for ${w.en}.`);
  } else {
    vi.push(`Lớp ${r.classId}, ${w.vi} (${r.students} học viên):`);
    en.push(`${r.classId}, ${w.en} (${r.students} students):`);
  }
  for (const a of r.work) {
    const parts: Bi[] = [
      ...(a.missing.length > 0 ? [{ vi: `thiếu ${a.missing.length}/${r.students}: ${a.missing.join(", ")}`, en: `missing ${a.missing.length}/${r.students}: ${a.missing.join(", ")}` }] : []),
      ...(a.extended.length > 0 ? [{ vi: `được gia hạn: ${a.extended.map((x) => `${x.name} (đến ${x.until})`).join(", ")}`, en: `given more time: ${a.extended.map((x) => `${x.name} (until ${x.until})`).join(", ")}` }] : []),
      ...(a.claimed.length > 0 ? [{ vi: `báo đã làm xong, chưa thấy kết quả: ${a.claimed.join(", ")}`, en: `say it is done, no result seen yet: ${a.claimed.join(", ")}` }] : []),
    ];
    if (parts.length === 0) parts.push({ vi: "đủ cả lớp", en: "everyone" });
    if (a.late.length > 0) parts.push({ vi: `nộp muộn: ${a.late.join(", ")}`, en: `late: ${a.late.join(", ")}` });
    if (a.afterClose.length > 0) parts.push({ vi: `nộp sau giờ chốt tuần nên tính là chưa làm: ${a.afterClose.join(", ")}`, en: `sent after the week closed, so counted as not done: ${a.afterClose.join(", ")}` });
    vi.push(`- ${KIND_NAMES[a.kind].vi} (${a.title}, hạn ${a.due}): ${parts.map((p) => p.vi).join("; ")}`);
    en.push(`- ${KIND_NAMES[a.kind].en} (${a.title}, due ${a.due}): ${parts.map((p) => p.en).join("; ")}`);
  }
  if (r.sawOnlyPartOf !== undefined && r.work.length > 0) {
    const all = r.sawOnlyPartOf.length === r.students;
    vi.push(`{{Me}} mới vào giữa tuần này nên không thấy bài ${all ? "cả lớp" : r.sawOnlyPartOf.join(", ")} nộp trước đó: “thiếu” ${all ? "ở đây" : "với các bạn này"} là {{me}} chưa nhận được, có thể đã nộp rồi.`);
    en.push(`I came in the middle of this week and did not see what ${all ? "the class" : r.sawOnlyPartOf.join(", ")} handed in before: “missing” ${all ? "here" : "for them"} means I have not received it; it may have been handed in.`);
  }
  if (r.unplaced.length > 0) {
    vi.push(`Đã gửi bài mà {{me}} chưa xếp được vào bài nào: ${r.unplaced.join(", ")}.`);
    en.push(`Sent work I could not place under an assignment: ${r.unplaced.join(", ")}.`);
  }
  if (r.links.length > 0) {
    vi.push("Gửi bằng link, {{me}} không mở được, nhờ thầy cô xem:", ...r.links.map((l) => `- ${l.name}${l.kind ? ` (${KIND_NAMES[l.kind].vi})` : ""}: ${l.url}`));
    en.push("Sent as a link, which I cannot open; please have a look:", ...r.links.map((l) => `- ${l.name}${l.kind ? ` (${KIND_NAMES[l.kind].en})` : ""}: ${l.url}`));
  }
  return { vi: vi.join("\n"), en: en.join("\n") };
}

/** "B2.2 ai chưa nộp workbook?": staff read; in a family place the access table sends the answer by DM. */
const missingAction = staffTool(defineAction({
  id: "homework.missing",
  feature: FEATURE_ID,
  description: {
    vi: "Cả lớp ai chưa nộp bài trong tuần, theo từng bài: các bạn thiếu, nộp muộn, được gia hạn, báo đã làm xong, gửi bằng link và bài chưa xếp được (một bạn thì student.open; lớp nói chung thì class.open). kind: workbook, k12, shadowing, summary (bài viết), notebook (vở ghi), workbook_fix (vở chữa Workbook), writing_fix (vở chữa bài viết), supplementary hoặc test, bỏ trống = mọi bài; week: this (mặc định) hoặc last.",
    en: "Who of a class has not handed in this week's homework, by task: missing, late, extended, said to be done, sent as a link, not sorted yet (one student: student.open; the class in general: class.open). kind: workbook, k12, shadowing, summary (writing), notebook, workbook_fix or writing_fix (corrections), supplementary or test, empty for all; week: this (default) or last.",
  },
  examples: [
    { vi: "B2.2 ai chưa nộp workbook?", en: "who hasn't handed in the B2.2 workbook?" },
    { vi: "lớp B1.7 tuần trước còn ai thiếu bài", en: "who in B1.7 was missing work last week" },
  ],
  readOnly: true,
  reach: "read",
  args: missingArgs,
  permission: [...CLASS_STAFF, "role:chuyen_mon"],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  run(actx, a: MissingArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const isoWeek = weekOf(ctx, a.week);
    const report = missingReport(ctx, a.classId, isoWeek, a.kind);
    // The tool for the next step is named here, so that it is at hand when they want the families told.
    const next = report.work.some((w) => w.missing.length > 0) ? { toTellTheFamilies: "muốn báo nhóm riêng của các bạn còn thiếu thì gọi luôn homework.remindClass (students: chỉ mấy bạn được nêu tên), công cụ tự hỏi lại trước khi gửi" } : {};
    return Promise.resolve({ ...biMessage(missingText(report, isoWeek, a.kind)), data: { ...report, ...next } });
  },
}));

// --- homework.claim ----------------------------------------------------------------------------------------------------------

const claimArgs = z.object({
  /** The kinds said to be done; empty when the words name none. */
  kinds: z.array(zKind).max(9).optional(),
  /** They say that the posted table, or last week's result, is wrong to call it missing. */
  table: z.boolean().optional(),
  /** The family member's own words, unchanged. */
  text: z.string().min(1).max(500),
  nonce,
});
type ClaimArgs = z.infer<typeof claimArgs>;

const DAY_MS = 86_400_000;
/** One is called by the name of the other: "bài viết" is the writing, and the book it is copied into once it is corrected. */
const KIN: readonly (readonly AssignmentKind[])[] = [["summary", "writing_fix"], ["workbook", "workbook_fix"]];
/** A photo this fresh is what "em nộp rồi ạ" is about, whatever it was filed as. */
const JUST_SENT_MS = 2 * 3_600_000;
/** "Em nộp vở ghi ạ" is often typed before the photo is up: this long he waits for it before saying it is missing. */
const PHOTO_COMES_MIN = 3;
const workOf = (items: MissingItem[]): Bi => {
  const list = (name: (a: Assignment) => string): string => [...new Set(items.map((i) => name(i.assignment)))].join(", ");
  return { vi: list((a) => (a.kind === "k12" ? "TAK12" : workName(a, KIND_NAMES[a.kind].vi))), en: list((a) => KIND_NAMES[a.kind].en) };
};

/**
 * "Em làm xong rồi ạ", also in answer to a reminder: what is done on a site (TAK12, Shadowing, the written summary) is noted as the child's
 * word, so nobody asks again; it is never a mark, and the site's real list decides. Work on paper is not settled by words: Vinh says
 * which photo he has not seen, except of a week he did not see from its start, or where he answers no family: there their word
 * ends the reminders, and the teachers' table shows the photo that never came. Noted in trial mode too, like the photos: nothing is sent because of it.
 */
function claimRun(actx: ActionCtx, a: ClaimArgs): ActionResult {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return {};
  const child = ctx.pack.families.childOf(r.threadId);
  if (!child || ctx.pack.people.isStaffOf(r.zaloId, child.classId)) return {};
  const now = ctx.clock.now();
  const week = isoWeekVn(now);
  const closes = weekClosesAt(week, ctx.pack.submissions.weekTimes(child.classId));
  const student = ctx.directory.memberRole(r.threadId, r.zaloId)?.role === "hs";
  const answer = (o: { done?: Bi; paper?: Bi; closed?: boolean }): ActionResult => ({
    ...biMessage(
      ctx.templates.both("claimed", {
        student, parent: !student, hasDone: o.done !== undefined, done: o.done ?? "", hasPaper: o.paper !== undefined, paper: o.paper ?? "",
        closed: o.closed === true, nothing: o.done === undefined && o.paper === undefined && o.closed !== true,
      }),
    ),
    data: { ...(o.done ? { notedAsDone: o.done.vi } : {}), ...(o.paper ? { photoNotSeenYet: o.paper.vi } : {}), ...(o.closed ? { weekAlreadyClosed: true } : {}), ...(o.paper === undefined && o.closed !== true ? { next: "Đã nhận đủ. Họ không hỏi gì thêm thì chỉ just_like, không viết câu nào, không nhắc bài khác." } : {}) },
    ...(o.paper !== undefined ? { unlessPhotoWithin: PHOTO_COMES_MIN } : {}),
  });
  const kinds = a.kinds !== undefined && a.kinds.length > 0 ? a.kinds : kindsIn(a.text);
  // A photo that just came, or came today and is not placed yet, may be just that page: he does not say it is missing.
  const unplaced = ctx.pack.submissions.forWeek(child.classId, week).some((s) => s.studentId === child.studentId && now.getTime() - s.receivedAt.getTime() < (s.assignmentId === undefined ? DAY_MS : JUST_SENT_MS));
  /** They speak of the week's table: they say so, or no such work is asked for this week and no photo came with it. Undefined when it has nothing in red that they could mean. */
  const ofTable = (asked: AssignmentKind[]): ActionResult | undefined => {
    if (a.table !== true && (unplaced || (kinds.length === 0 ? asked.length > 0 : asked.some((k) => kinds.includes(k))))) return undefined;
    const kin = kinds.flatMap((k) => KIN.find((x) => x.includes(k)) ?? [k]);
    if (!objects(ctx, { ...child, at: now, words: a.text, picture: false, ...(kinds.length === 0 ? {} : { kinds: kin }) })) return undefined;
    return { ...biMessage(ctx.templates.both("table-asked", { student, parent: !student })), data: { toldTheTeachers: true, next: "Đã nhờ thầy cô xem lại bảng thống kê. Chỉ just_like, không viết câu nào." } };
  };
  if (now.getTime() >= closes.getTime()) return ofTable([]) ?? answer({ closed: true });
  const open = missingFor(ctx.pack, child.classId, week, now, { upcoming: true, studentId: child.studentId })[0]?.items ?? [];
  const today = vnDay(now);
  const due = open.filter((i) => vnDay(i.dueAt) <= today);
  const table = ofTable(open.map((i) => i.assignment.kind));
  if (table !== undefined) return table;
  // A named kind means what is due by now, or the next piece of that kind; no kind means everything he has asked about.
  const meant = kinds.length === 0 ? due : kinds.flatMap((k) => (due.some((i) => i.assignment.kind === k) ? due.filter((i) => i.assignment.kind === k) : open.filter((i) => i.assignment.kind === k).slice(0, 1)));
  const seen = sawWeek(ctx.pack, child.classId, week, child.studentId);
  const noted = meant.filter((i) => !seen || !talksWithFamilies(ctx.pack, child.classId) || SITE_KINDS.includes(i.assignment.kind));
  for (const i of noted) {
    ctx.pack.claims.add({ studentId: child.studentId, classId: child.classId, isoWeek: week, kind: i.assignment.kind, day: vnDay(i.assignment.dueAt), sourceMsgId: `claim:${a.nonce}` });
  }
  const paper = unplaced ? [] : meant.filter((i) => !noted.includes(i));
  return answer({ ...(noted.length > 0 ? { done: workOf(noted) } : {}), ...(paper.length > 0 ? { paper: workOf(paper) } : {}) });
}

const claimAction = defineAction({
  id: "homework.claim",
  feature: FEATURE_ID,
  family: "notice",
  noConfirm: true,
  reach: "thread",
  permission: ["everyone"],
  description: {
    vi: "Học viên hoặc phụ huynh báo đã làm xong, đã nộp bài (trong nhóm của gia đình), kể cả khi vừa được nhắc là còn thiếu (“em gửi rồi mà thầy”): ghi lại để Vinh thôi hỏi về TAK12 và bài trên web; bài giấy thì Vinh nói còn chưa thấy ảnh nào. kinds: các loại bài họ nói (k12 = TAK12, shadowing, summary = bài viết, bài tóm tắt, workbook, notebook = vở ghi, workbook_fix = vở chữa Workbook, writing_fix = vở chữa bài viết); bỏ trống nếu không nói loại nào. table: true khi họ nói bảng thống kê đã đăng, hay kết quả tuần trước, ghi sai là thiếu bài: Vinh nhờ thầy cô xem lại. text: lời của họ, nguyên văn. Không phải điểm. Không dùng khi họ hỏi còn thiếu bài gì (child.open), hay Vinh đã nói chưa thấy ảnh mà họ vẫn bảo nộp rồi (family.notice, dispute).",
    en: "A student or parent says the work is done or handed in (in the family's group), also right after a reminder that it is missing (“em gửi rồi mà thầy”): noted, so Vinh stops asking about TAK12 and web work; for paper work he says which photo he has not seen. kinds: the kinds they named (k12 = TAK12, shadowing, summary, workbook, notebook, workbook_fix, writing_fix); empty when none is named. table: true when they say that the posted table, or last week's result, is wrong to call it missing: Vinh asks the teachers to look at it again. text: their words, word for word. Never a mark. Not for asking what is missing (child.open), nor when they insist after Vinh said that he has seen no photo (family.notice, dispute).",
  },
  examples: [
    { vi: "Em làm xong TAK12 rồi ạ", en: "I have finished TAK12" },
    { vi: "em gửi rồi mà thầy", en: "But I already sent it" },
    { vi: "Cháu nộp bài rồi mà sao vẫn báo thiếu?", en: "He did hand it in, why is it still missing?" },
    { vi: "Con làm xong shadowing với tóm tắt rồi nhé thầy", en: "Shadowing and the summary are done" },
    { vi: "Sao bảng tuần trước ghi con thiếu vở ghi ạ, con nộp rồi mà", en: "Why does last week's table say his notebook is missing? He handed it in" },
  ],
  verbatim: ["text"],
  args: claimArgs,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => Promise.resolve(claimRun(actx, a)),
});

export const submissionsActions: AnyActionDef[] = [markAction, extendAction, missingAction, claimAction];
