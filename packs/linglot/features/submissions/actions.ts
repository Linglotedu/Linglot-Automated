import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, biText, defineAction, foldVi, isoWeekVn, vnDate, type ActionCtx, type ActionResult, type AnyActionDef, type Bi, type Requester } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { addDays, vnDay, weekdayOf } from "../../src/domain/calendar.js";
import type { AssignmentKind } from "../../src/domain/events.js";
import { missingFor, SITE_KINDS, weekClosesAt, type MissingItem } from "../../src/domain/submissions.js";
import { mondayOfIsoWeek, type Assignment } from "../../src/domain/weeks.js";
import { matchStudent, DEFAULT_THRESHOLDS } from "../../src/matching.js";
import type { StudentRecord } from "../../src/students.js";
import { FEATURE_ID, kindsIn, type Ctx } from "./engine.js";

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
  summary: { vi: "Tóm tắt", en: "Summary" },
  notebook: { vi: "Vở ghi", en: "Notebook" },
  workbook_fix: { vi: "vở chữa Workbook", en: "Workbook corrections" },
  writing_fix: { vi: "vở chữa bài viết", en: "writing corrections" },
  supplementary: { vi: "bài bổ trợ", en: "supplementary work" },
  test: { vi: "bài kiểm tra", en: "test" },
};

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("submissions actions need their feature context");
  return ctx;
}

const byOf = (r: Requester): string => (r.kind === "person" ? r.zaloId : r.kind);

/** dd/mm of a calendar day (yyyy-mm-dd). */
const ddmmOf = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
/** dd/mm of a Vietnam instant. */
const ddmmAt = (d: Date): string => ddmmOf(vnDay(d));

/** The ISO week asked for: this calendar week (Monday to Sunday) or the one before. */
function weekOf(ctx: Ctx, which: "this" | "last" | undefined): string {
  const now = isoWeekVn(ctx.clock.now());
  if (which !== "last") return now;
  const [y, m, d] = addDays(mondayOfIsoWeek(now), -7).split("-").map(Number) as [number, number, number];
  return isoWeekVn(vnDate(y, m, d, 12));
}

const weekText = (isoWeek: string): Bi => {
  const monday = mondayOfIsoWeek(isoWeek);
  const span = `${ddmmOf(monday)}–${ddmmOf(addDays(monday, 6))}`;
  return { vi: `tuần ${span}`, en: `the week ${span}` };
};

const UNKNOWN_CLASS = (classId: string): Bi => ({
  vi: `{{Me}} không thấy lớp ${classId} đang học. {{You}} kiểm tra lại mã lớp giúp {{me}} nhé.`,
  en: `I cannot find an active class ${classId}. Please check the class code.`,
});

/** The student of the class a name means; a name that is unknown or fits several students is asked, never guessed. */
function studentIn(ctx: Ctx, classId: string, name: string): { ok: true; student: StudentRecord } | { ok: false; reply: Bi } {
  const roster = ctx.pack.students.list(classId);
  const m = matchStudent(name, roster.map((s) => ({ id: s.id, name: s.name })));
  const found = m.id === undefined ? undefined : roster.find((s) => s.id === m.id);
  if (found && m.score >= DEFAULT_THRESHOLDS.apply) return { ok: true, student: found };
  const close = [m.id, ...m.alternatives.map((a) => a.id)].flatMap((id) => roster.filter((s) => s.id === id).map((s) => s.name));
  if (close.length > 0) {
    const names = close.join(", ");
    return {
      ok: false,
      reply: {
        vi: `“${name}” trong lớp ${classId} có thể là: ${names}. {{You}} ghi rõ họ tên giúp {{me}} nhé.`,
        en: `“${name}” in class ${classId} could be: ${names}. Please write the full name.`,
      },
    };
  }
  return {
    ok: false,
    reply: { vi: `{{Me}} không thấy bạn nào tên “${name}” trong danh sách lớp ${classId}.`, en: `I cannot find anyone called “${name}” on the class list of ${classId}.` },
  };
}

/** The week's assignments of a kind (every kind when none is named). */
const assignmentsOf = (ctx: Ctx, classId: string, isoWeek: string, kind: AssignmentKind | undefined): Assignment[] =>
  ctx.pack.weeks.assignments(classId, isoWeek).filter((a) => kind === undefined || a.kind === kind);

const NO_WORK = (classId: string, isoWeek: string, kind: AssignmentKind | undefined): Bi => {
  const w = weekText(isoWeek);
  const k = kind === undefined ? undefined : KIND_NAMES[kind];
  return {
    vi: `${w.vi[0]?.toUpperCase() ?? ""}${w.vi.slice(1)} lớp ${classId} chưa có bài ${k?.vi ?? "nào"} được giao trong hệ thống, nên {{me}} chưa ghi được.`,
    en: `${classId} has no ${k?.en ?? "homework"} on record for ${w.en}, so I have not recorded anything.`,
  };
};

const listOf = (list: Assignment[]): Bi => ({
  vi: list.map((a) => `${KIND_NAMES[a.kind].vi} (${a.title})`).join(", "),
  en: list.map((a) => `${KIND_NAMES[a.kind].en} (${a.title})`).join(", "),
});

const TRIAL: Bi = { vi: "(Chế độ thử: chưa ghi gì.) ", en: "(Trial mode: nothing was recorded.) " };
const withTrial = (shadow: boolean, b: Bi): Bi => (shadow ? { vi: TRIAL.vi + b.vi, en: TRIAL.en + b.en } : b);

// --- submission.mark ---------------------------------------------------------------------------------------------------------

const markArgs = z.object({ classId: zClassId, student: z.string().min(1).max(100), kind: zKind.optional(), week: zWeek.optional(), onTime: z.boolean().optional(), nonce });
type MarkArgs = z.infer<typeof markArgs>;

export function markRun(actx: ActionCtx, a: MarkArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  if (ctx.pack.classes.get(a.classId)?.status !== "active") return Promise.resolve(biMessage(UNKNOWN_CLASS(a.classId)));
  const st = studentIn(ctx, a.classId, a.student);
  if (!st.ok) return Promise.resolve(biMessage(st.reply));
  const isoWeek = weekOf(ctx, a.week);
  const list = assignmentsOf(ctx, a.classId, isoWeek, a.kind);
  if (list.length === 0) return Promise.resolve(biMessage(NO_WORK(a.classId, isoWeek, a.kind)));
  // Without a kind, a week with several assignments is not guessed: a mark with no assignment would still show the student
  // as missing in homework.missing, so the bot asks which one instead.
  if (a.kind === undefined && list.length > 1) {
    const which = listOf(list);
    return Promise.resolve(
      biMessage({
        vi: `${weekText(isoWeek).vi[0]?.toUpperCase() ?? ""}${weekText(isoWeek).vi.slice(1)} lớp ${a.classId} có nhiều bài: ${which.vi}. Thầy cô cho {{me}} biết ${st.student.name} đã nộp bài nào nhé; {{me}} chưa ghi gì.`,
        en: `${a.classId} has several assignments for ${weekText(isoWeek).en}: ${which.en}. Tell me which one ${st.student.name} handed in; I have not recorded anything.`,
      }),
    );
  }
  const shadow = actx.mode === "shadow";
  if (!shadow) {
    const by = byOf(actx.requester);
    for (const x of list) ctx.pack.submissions.mark({ studentId: st.student.id, classId: a.classId, isoWeek, assignmentId: x.id, ...(a.onTime ? { onTime: true } : {}), by });
  }
  const what = listOf(list);
  const w = weekText(isoWeek);
  return Promise.resolve(
    biMessage(
      withTrial(shadow, {
        vi: `Đã ghi: ${st.student.name} đã nộp ${what.vi} (${w.vi})${a.onTime ? ", tính đúng hạn" : ""}. Không gửi gì cho gia đình.`,
        en: `Recorded: ${st.student.name} handed in ${what.en} (${w.en})${a.onTime ? ", counted on time" : ""}. Nothing was sent to the family.`,
      }),
    ),
  );
}

/** "Bài của An cô nhận qua tin riêng rồi", "tính đúng hạn cho Minh": the GV or TA counts work the bot did not see, or counts it on time. */
export const markAction = defineAction({
  id: "submission.mark",
  feature: FEATURE_ID,
  description: {
    vi: "Ghi nhận bài của một học viên mà {{me}} không thấy (cô nhận qua tin riêng), hoặc tính một bài nộp muộn là đúng hạn. classId: mã lớp như B2.2; student: tên học viên, nguyên văn như trong câu; kind: workbook, k12, shadowing, summary, notebook (vở ghi), workbook_fix (vở chữa Workbook), writing_fix (vở chữa bài viết), supplementary hoặc test (bỏ trống nếu không nói; tuần có nhiều bài thì {{me}} hỏi lại); week: this (tuần này, mặc định) hoặc last (tuần trước); onTime: true khi người hỏi muốn tính đúng hạn.",
    en: "Records a student's homework the bot did not see (the teacher got it privately), or counts late work as on time. classId: a class code such as B2.2; student: the student's name, word for word as written; kind: workbook, k12, shadowing, summary, notebook, workbook_fix, writing_fix, supplementary or test (empty when not said; when the week has several the bot asks which); week: this (default) or last; onTime: true when the person wants it counted on time.",
  },
  examples: [
    { vi: "Bài workbook của An lớp B2.2 cô nhận qua tin riêng rồi", en: "I got An's workbook for B2.2 privately" },
    { vi: "Tính đúng hạn K12 cho Minh lớp B2.2 nhé", en: "count Minh's K12 in B2.2 as on time" },
  ],
  verbatim: ["student"],
  grounded: ["classId"],
  reach: "class",
  args: markArgs,
  permission: [...CLASS_STAFF],
  scope: (a) => a.classId,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `ghi nhận bài ${a.kind === undefined ? "" : `${KIND_NAMES[a.kind].vi} `}của ${a.student} lớp ${a.classId}${a.onTime ? " (tính đúng hạn)" : ""}`,
  describeEn: (a) => `record ${a.kind === undefined ? "the homework" : KIND_NAMES[a.kind].en} of ${a.student} in ${a.classId}${a.onTime ? " (on time)" : ""}`,
  run: markRun,
});

// --- submission.extend -------------------------------------------------------------------------------------------------------

const WEEKDAYS: [RegExp, number][] = [
  [/^(?:thu\s*(?:2|hai)|t2|mon(?:day)?)$/u, 1],
  [/^(?:thu\s*(?:3|ba)|t3|tue(?:sday)?)$/u, 2],
  [/^(?:thu\s*(?:4|tu)|t4|wed(?:nesday)?)$/u, 3],
  [/^(?:thu\s*(?:5|nam)|t5|thu(?:rsday)?)$/u, 4],
  [/^(?:thu\s*(?:6|sau)|t6|fri(?:day)?)$/u, 5],
  [/^(?:thu\s*(?:7|bay)|t7|sat(?:urday)?)$/u, 6],
  [/^(?:chu\s*nhat|cn|sun(?:day)?)$/u, 7],
];

/**
 * The day an extension ends (yyyy-mm-dd): "27/12", "27/12/2026", "2026-12-27", or a weekday ("chủ nhật", "thứ 7",
 * "sunday": the next such day, today included). Undefined when it cannot be read.
 */
export function parseUntil(text: string, today: string): string | undefined {
  const t = foldVi(text).trim().replace(/^(?:het\s+|den\s+(?:het\s+)?|until\s+)/u, "").trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(t);
  const dmy = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}))?$/u.exec(t);
  let date: string | undefined;
  if (iso) date = `${iso[1] as string}-${iso[2] as string}-${iso[3] as string}`;
  else if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    let y = dmy[3] === undefined ? Number(today.slice(0, 4)) : Number(dmy[3]);
    const pad = (n: number): string => String(n).padStart(2, "0");
    // A day more than half a year back means next year ("5/1" written in December).
    if (dmy[3] === undefined && `${y}-${pad(m)}-${pad(d)}` < addDays(today, -183)) y += 1;
    date = `${y}-${pad(m)}-${pad(d)}`;
  } else {
    const wd = WEEKDAYS.find(([re]) => re.test(t))?.[1];
    if (wd !== undefined) date = addDays(today, (wd - weekdayOf(today) + 7) % 7);
  }
  if (date === undefined) return undefined;
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const back = new Date(Date.UTC(y, m - 1, d));
  return back.getUTCFullYear() === y && back.getUTCMonth() === m - 1 && back.getUTCDate() === d ? date : undefined;
}

const extendArgs = z.object({
  classId: zClassId,
  student: z.string().min(1).max(100),
  until: z.string().min(1).max(40),
  kind: zKind.optional(),
  week: zWeek.optional(),
  nonce,
});
type ExtendArgs = z.infer<typeof extendArgs>;

/** The given name, for the line to the family ("Phạm Minh Hiền" → "Hiền"). */
const givenName = (full: string): string => full.trim().split(/\s+/u).at(-1) ?? full;

export function extendRun(actx: ActionCtx, a: ExtendArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  if (ctx.pack.classes.get(a.classId)?.status !== "active") return Promise.resolve(biMessage(UNKNOWN_CLASS(a.classId)));
  const st = studentIn(ctx, a.classId, a.student);
  if (!st.ok) return Promise.resolve(biMessage(st.reply));
  const today = vnDay(ctx.clock.now());
  const day = parseUntil(a.until, today);
  if (day === undefined) {
    return Promise.resolve(
      biMessage({
        vi: `{{Me}} chưa đọc được ngày “${a.until}”. {{You}} ghi ngày dạng 27/12 hoặc “chủ nhật” giúp {{me}} nhé.`,
        en: `I could not read the date “${a.until}”. Please write it as 27/12 or “Sunday”.`,
      }),
    );
  }
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const dueAt = vnDate(y, m, d, 23, 59);
  if (dueAt.getTime() <= ctx.clock.now().getTime()) {
    return Promise.resolve(biMessage({ vi: `Ngày ${ddmmOf(day)} đã qua, nên {{me}} chưa gia hạn.`, en: `${ddmmOf(day)} has passed, so I have not extended anything.` }));
  }
  const isoWeek = weekOf(ctx, a.week);
  const list = assignmentsOf(ctx, a.classId, isoWeek, a.kind);
  if (list.length === 0) return Promise.resolve(biMessage(NO_WORK(a.classId, isoWeek, a.kind)));
  const shadow = actx.mode === "shadow";
  const by = byOf(actx.requester);
  if (!shadow) for (const x of list) ctx.pack.submissions.extend(st.student.id, x.id, dueAt, by);
  const what = listOf(list);
  const family = ctx.pack.families.familyOf(st.student.id);
  if (family) {
    const kinds = [...new Set(list.map((x) => x.kind))];
    const b = ctx.templates.both("extended", {
      name: givenName(st.student.name),
      what: { vi: kinds.map((k) => KIND_NAMES[k].vi).join(", "), en: kinds.map((k) => KIND_NAMES[k].en).join(", ") },
      until: `${ddmmOf(day)}`,
    });
    // In shadow mode this is a draft; at night the outbox holds it until the morning.
    actx.send({ threadId: family.threadId, threadKind: "group", ...biText(b) }, { priority: 2, idempotencyKey: `${FEATURE_ID}:extend:${a.classId}:${isoWeek}:${st.student.id}:${day}` });
  }
  const told: Bi = family
    ? { vi: " {{Me}} nhắn nhóm riêng của gia đình bạn ấy.", en: " I am telling the family in their private group." }
    : { vi: " Bạn ấy chưa có nhóm riêng được xác nhận nên {{me}} không nhắn gia đình.", en: " There is no confirmed private group for this student, so the family is not told." };
  return Promise.resolve(
    biMessage(
      withTrial(shadow, {
        vi: `Đã gia hạn cho ${st.student.name} lớp ${a.classId} đến hết ${ddmmOf(day)}: ${what.vi}.${told.vi}`,
        en: `${st.student.name} of ${a.classId} has until the end of ${ddmmOf(day)} for: ${what.en}.${told.en}`,
      }),
    ),
  );
}

/** "Cho Minh nộp đến chủ nhật": the GV or TA gives a student more time; after 'đúng' the family's group is told. */
export const extendAction = defineAction({
  id: "submission.extend",
  feature: FEATURE_ID,
  description: {
    vi: "Gia hạn nộp bài cho một học viên (chỉ giáo viên, trợ giảng của lớp hoặc ban quản lý quyết định), rồi nhắn nhóm riêng của gia đình. classId: mã lớp như B2.2; student: tên học viên, nguyên văn; until: ngày hết hạn mới như 27/12 hoặc chủ nhật; kind: workbook, k12, shadowing, summary, notebook (vở ghi), workbook_fix (vở chữa Workbook), writing_fix (vở chữa bài viết), supplementary hoặc test (bỏ trống = mọi bài của tuần); week: this (mặc định) hoặc last.",
    en: "Gives one student more time for homework (only the class's teacher or TA, or the management, decide), then tells the family in their private group. classId: a class code such as B2.2; student: the student's name, word for word; until: the new last day such as 27/12 or Sunday; kind: workbook, k12, shadowing, summary, notebook, workbook_fix, writing_fix, supplementary or test (empty = all of the week's work); week: this (default) or last.",
  },
  examples: [
    { vi: "Cho Minh lớp B2.2 nộp K12 đến chủ nhật", en: "let Minh in B2.2 hand in K12 by Sunday" },
    { vi: "Gia hạn workbook cho An B2.2 đến 27/12", en: "extend An's workbook in B2.2 to 27/12" },
  ],
  verbatim: ["student"],
  grounded: ["classId"],
  reach: "class",
  args: extendArgs,
  permission: [...CLASS_STAFF],
  scope: (a) => a.classId,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `gia hạn ${a.kind === undefined ? "bài" : KIND_NAMES[a.kind].vi} cho ${a.student} lớp ${a.classId} đến ${a.until} và nhắn nhóm riêng của gia đình`,
  describeEn: (a) => `give ${a.student} of ${a.classId} until ${a.until} for ${a.kind === undefined ? "the homework" : KIND_NAMES[a.kind].en} and tell the family's private group`,
  run: extendRun,
});

// --- homework.missing --------------------------------------------------------------------------------------------------------

const missingArgs = z.object({ classId: zClassId, kind: zKind.optional(), week: zWeek.optional(), nonce });
type MissingArgs = z.infer<typeof missingArgs>;

/** Who has not handed in each of the week's assignments: the class list against what was received or marked. */
export function missingText(ctx: Ctx, classId: string, isoWeek: string, kind: AssignmentKind | undefined): Bi {
  const list = assignmentsOf(ctx, classId, isoWeek, kind);
  const w = weekText(isoWeek);
  if (list.length === 0) {
    const k = kind === undefined ? undefined : KIND_NAMES[kind];
    return { vi: `Lớp ${classId} chưa có bài ${k?.vi ?? "nào"} được giao trong ${w.vi}.`, en: `${classId} has no ${k?.en ?? "homework"} on record for ${w.en}.` };
  }
  const roster = ctx.pack.students.list(classId);
  const subs = ctx.pack.submissions.forWeek(classId, isoWeek).filter((s) => s.assignmentId !== undefined);
  const claimed = missingFor(ctx.pack, classId, isoWeek, ctx.clock.now(), { upcoming: true });
  const vi: string[] = [`Lớp ${classId}, ${w.vi} (${roster.length} học viên):`];
  const en: string[] = [`${classId}, ${w.en} (${roster.length} students):`];
  for (const a of list) {
    const got = subs.filter((s) => s.assignmentId === a.id);
    const missing = roster.filter((st) => !got.some((s) => s.studentId === st.id)).map((st) => st.name);
    const late = new Set(got.filter((s) => s.late).map((s) => s.studentId)).size;
    const head = `${KIND_NAMES[a.kind].vi} (${a.title}, hạn ${ddmmAt(a.dueAt)})`;
    const headEn = `${KIND_NAMES[a.kind].en} (${a.title}, due ${ddmmAt(a.dueAt)})`;
    const lateVi = late > 0 ? `; ${late} bạn nộp muộn` : "";
    const lateEn = late > 0 ? `; ${late} late` : "";
    if (missing.length === 0) {
      vi.push(`- ${head}: đủ cả lớp${lateVi}`);
      en.push(`- ${headEn}: everyone${lateEn}`);
    } else {
      // Work on a site is not seen arriving: whoever said it is done is named apart.
      const said = claimed.filter((m) => m.claimed.some((i) => i.assignment.id === a.id)).map((m) => m.name);
      vi.push(`- ${head}: thiếu ${missing.length}/${roster.length}: ${missing.join(", ")}${said.length > 0 ? ` (báo đã làm xong: ${said.join(", ")})` : ""}${lateVi}`);
      en.push(`- ${headEn}: missing ${missing.length}/${roster.length}: ${missing.join(", ")}${said.length > 0 ? ` (say it is done: ${said.join(", ")})` : ""}${lateEn}`);
    }
  }
  const unplaced = new Set(
    [...ctx.pack.submissions.forWeek(classId, isoWeek)].filter((s) => s.assignmentId === undefined).map((s) => s.studentId),
  ).size;
  if (unplaced > 0) {
    vi.push(`(${unplaced} bạn gửi ảnh mà {{me}} chưa xếp được vào bài nào.)`);
    en.push(`(${unplaced} students sent photos I could not place under an assignment.)`);
  }
  return { vi: vi.join("\n"), en: en.join("\n") };
}

/** "B2.2 ai chưa nộp workbook?": staff read; in a family place the access table sends the answer by DM. */
export const missingAction = defineAction({
  id: "homework.missing",
  feature: FEATURE_ID,
  description: {
    vi: "Danh sách học viên chưa nộp bài của một lớp trong tuần, theo từng bài. Chỉ đọc. classId: mã lớp như B2.2; kind: workbook, k12, shadowing, summary, notebook (vở ghi), workbook_fix (vở chữa Workbook), writing_fix (vở chữa bài viết), supplementary hoặc test (bỏ trống = mọi bài); week: this (tuần này, mặc định) hoặc last (tuần trước).",
    en: "Lists who has not handed in each of a class's assignments for a week. Read-only. classId: a class code such as B2.2; kind: workbook, k12, shadowing, summary, notebook, workbook_fix, writing_fix, supplementary or test (empty = all); week: this (default) or last.",
  },
  examples: [
    { vi: "B2.2 ai chưa nộp workbook?", en: "who hasn't handed in the B2.2 workbook?" },
    { vi: "lớp B1.7 tuần trước còn ai thiếu bài", en: "who in B1.7 was missing work last week" },
  ],
  readOnly: true,
  grounded: ["classId"],
  reach: "read",
  args: missingArgs,
  permission: [...CLASS_STAFF, "role:chuyen_mon"],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  run(actx, a: MissingArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (!ctx.pack.classes.get(a.classId)) return Promise.resolve(biMessage(UNKNOWN_CLASS(a.classId)));
    return Promise.resolve(biMessage(missingText(ctx, a.classId, weekOf(ctx, a.week), a.kind)));
  },
});

// --- homework.claim ----------------------------------------------------------------------------------------------------------

const claimArgs = z.object({
  /** The kinds said to be done; empty when the words name none. */
  kinds: z.array(zKind).max(9).optional(),
  /** The family member's own words, unchanged. */
  text: z.string().min(1).max(500),
  nonce,
});
type ClaimArgs = z.infer<typeof claimArgs>;

const DAY_MS = 86_400_000;
const namesOf = (items: MissingItem[]): Bi => {
  const kinds = [...new Set(items.map((i) => i.assignment.kind))];
  return { vi: kinds.map((k) => (k === "k12" ? "TAK12" : KIND_NAMES[k].vi)).join(", "), en: kinds.map((k) => KIND_NAMES[k].en).join(", ") };
};

/**
 * "Em làm xong rồi ạ": what is done on a site (TAK12, Shadowing, the written summary) is noted as the child's word, so
 * nobody asks again; it is never a mark, and the site's real list decides. Work on paper is not settled by words: Vinh says
 * which photo he has not seen. Noted in trial mode too, like the photos: nothing is sent because of it.
 */
function claimRun(actx: ActionCtx, a: ClaimArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return Promise.resolve({});
  const child = ctx.pack.families.childOf(r.threadId);
  if (!child || ctx.pack.people.isStaffOf(r.zaloId, child.classId)) return Promise.resolve({});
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
    data: { ...(o.done ? { notedAsDone: o.done.vi } : {}), ...(o.paper ? { photoNotSeenYet: o.paper.vi } : {}), ...(o.closed ? { weekAlreadyClosed: true } : {}) },
  });
  if (now.getTime() >= closes.getTime()) return Promise.resolve(answer({ closed: true }));
  const open = missingFor(ctx.pack, child.classId, week, now, { upcoming: true, studentId: child.studentId })[0]?.items ?? [];
  const today = vnDay(now);
  const due = open.filter((i) => vnDay(i.dueAt) <= today);
  const kinds = a.kinds !== undefined && a.kinds.length > 0 ? a.kinds : kindsIn(a.text);
  // A named kind means what is due by now, or the next piece of that kind; no kind means everything he has asked about.
  const meant = kinds.length === 0 ? due : kinds.flatMap((k) => (due.some((i) => i.assignment.kind === k) ? due.filter((i) => i.assignment.kind === k) : open.filter((i) => i.assignment.kind === k).slice(0, 1)));
  const site = meant.filter((i) => SITE_KINDS.includes(i.assignment.kind));
  for (const i of site) {
    ctx.pack.claims.add({ studentId: child.studentId, classId: child.classId, isoWeek: week, kind: i.assignment.kind, day: vnDay(i.assignment.dueAt), sourceMsgId: `claim:${a.nonce}` });
  }
  // A photo that came today and is not placed yet may be just that page: he does not say it is missing.
  const unplaced = ctx.pack.submissions.forWeek(child.classId, week).some((s) => s.studentId === child.studentId && s.assignmentId === undefined && now.getTime() - s.receivedAt.getTime() < DAY_MS);
  const paper = unplaced ? [] : meant.filter((i) => !SITE_KINDS.includes(i.assignment.kind));
  return Promise.resolve(answer({ ...(site.length > 0 ? { done: namesOf(site) } : {}), ...(paper.length > 0 ? { paper: namesOf(paper) } : {}) }));
}

export const claimAction = defineAction({
  id: "homework.claim",
  feature: FEATURE_ID,
  family: "notice",
  noConfirm: true,
  reach: "thread",
  permission: ["everyone"],
  description: {
    vi: "Học viên hoặc phụ huynh báo đã làm xong, đã nộp bài (trong nhóm của gia đình): ghi lại để Vinh thôi hỏi về TAK12 và bài trên web; bài giấy thì Vinh nói còn chưa thấy ảnh nào. kinds: các loại bài họ nói (k12 = TAK12, shadowing, summary = bài tóm tắt, workbook, notebook = vở ghi, workbook_fix = vở chữa Workbook, writing_fix = vở chữa bài viết); bỏ trống nếu không nói loại nào. text: lời của họ, nguyên văn. Không phải điểm. Không dùng khi họ hỏi còn thiếu bài gì (homework.status), hay cãi là nộp rồi mà vẫn bị ghi thiếu (family.notice, dispute).",
    en: "A student or parent says the work is done or handed in (in the family's group): noted, so Vinh stops asking about TAK12 and web work; for paper work he says which photo he has not seen. kinds: the kinds they named (k12 = TAK12, shadowing, summary, workbook, notebook, workbook_fix, writing_fix); empty when none is named. text: their words, word for word. Never a mark. Not for asking what is missing (homework.status), nor for disputing that handed-in work is marked missing (family.notice, dispute).",
  },
  examples: [
    { vi: "Em làm xong TAK12 rồi ạ", en: "I have finished TAK12" },
    { vi: "Em nộp bài rồi đó", en: "I already handed it in" },
    { vi: "Con làm xong shadowing với tóm tắt rồi nhé thầy", en: "Shadowing and the summary are done" },
  ],
  verbatim: ["text"],
  args: claimArgs,
  idempotencyKey: (a: ClaimArgs) => a.nonce,
  run: (actx: ActionCtx, a: ClaimArgs) => claimRun(actx, a),
});

export const submissionsActions: AnyActionDef[] = [markAction, extendAction, missingAction, claimAction];
