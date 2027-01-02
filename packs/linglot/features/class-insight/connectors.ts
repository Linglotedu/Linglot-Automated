import { randomUUID } from "node:crypto";
import { z } from "zod";
import { defineAction, foldVi, noteOf, vnParts, type ActionCtx, type ActionResult, type AnyActionDef, type GroupRecord, type OutgoingMessage, type Seen } from "@linglot/core";
import { msgOf, needCtx } from "../../src/common.js";
import { zSaidClass } from "../../src/class-id.js";
import { hearClass, noClasses, notDone, staffTool, unknownClass } from "../../src/coping.js";
import { readClock } from "../../src/domain/when.js";
import { givenIn, namedIn } from "../../src/matching.js";
import { columnLetters } from "../../src/sheets/client.js";
import { troubleOf } from "../../src/sheets/errors.js";
import { classRecord, siteLine, studentRecord } from "../../src/records.js";
import { studentAmong, whichStudent } from "../../src/student-person.js";
import type { StudentRecord } from "../../src/students.js";
import { maySeeClass, seesAllClasses, visibleClasses } from "../../src/visible-classes.js";
import { FEATURE_ID, type Ctx } from "./engine.js";

/*
 * Vinh's connectors: he reads the centre's own sources as they are (what is on file, the class's Google Sheet, the homework site, Zalo) and works
 * the answer out himself. There is one per source, not one per question; the Google Sheet he may also change when told to (`sheet.edit`). The management reads everything, a teacher their own
 * classes; the family's side of the same record is family-qa's `child.open`.
 */

export const nonce = z.string().min(1).default(() => randomUUID());
export const READERS = ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)"] as const;
const READ = { feature: FEATURE_ID, readOnly: true, noConfirm: true, reach: "read" as const, permission: [...READERS] };

const say = (vi: string): ActionResult => notDone({ vi, en: vi }, { why: vi, keep: false });
const CODE = /(?<![\p{L}\d])(?:[ABC][12]\s?[.,]\s?\d{1,2}|IE(?:LTS)?\s?\d{1,2})(?!\d)/giu;
/** The class codes written in a text, first one first. */
const codesIn = (text: string): string[] => [...new Set([...text.matchAll(CODE)].map((m) => zSaidClass.parse(m[0])))];

/** More names than this in one message is a list of the class: the class's own record tells it. */
const MOST_STUDENTS = 3;

/**
 * Which classes and students a message is about: those named in it (a student stands for their class too), else what the group is about, else those
 * named last before it. Without this he answers about a child from the record of whichever class came up before.
 */
function spokenOf(seen: Seen, feature: unknown): { classes: string[]; students: StudentRecord[] } {
  const { students: store, classes: known } = needCtx({ feature }).pack;
  const everyone = store.classes().flatMap((c) => store.list(c));
  const read = (line: string): { classes: string[]; students: StudentRecord[] } => {
    const codes = [...codesIn(line), ...known.oneToOnesIn(line)];
    const all = namedIn(line, everyone);
    const here = all.filter((s) => (codes.length > 0 ? codes.includes(s.classId) : s.classId === seen.classId));
    const students = here.length > 0 || codes.length > 0 ? here : all;
    return { classes: [...new Set([...codes, ...students.map((s) => s.classId)])], students };
  };
  const said = read(seen.text);
  const before = [...seen.before].reverse().map(read);
  const last = seen.classId ?? before.find((x) => x.classes.length > 0)?.classes[0];
  const classes = said.classes.length > 0 ? said.classes.slice(0, 2) : last !== undefined ? [last] : [];
  const named = said.students.length > 0 ? said.students : givenIn(seen.text, classes.flatMap((c) => store.list(c)));
  const own = seen.subjectId === undefined ? null : store.get(seen.subjectId);
  // No name in it: "bạn ấy" is the group's own child, else who the question and answer just before were about.
  const students = named.length > 0 || said.classes.length > 0 ? named : own !== null ? [own] : (before.slice(0, 2).find((x) => x.students.length > 0)?.students ?? []);
  return { classes, students: students.length > MOST_STUDENTS ? [] : students };
}

/** The class, when this person may read it; else what to tell them. */
function readable(actx: ActionCtx, ctx: Ctx, classId: string): ActionResult | undefined {
  if (!ctx.pack.classes.possible(classId)) return unknownClass(ctx, classId);
  hearClass(ctx, actx, classId);
  return maySeeClass(ctx, actx.requester, classId) ? undefined : say(`Lớp ${classId} không phải lớp của người này nên không xem được.`);
}

/** The student somebody means, out of the classes this person may read; else what to tell them. */
function meant(actx: ActionCtx, ctx: Ctx, a: { student: string; classId?: string | undefined }): { student: StudentRecord } | { no: ActionResult } {
  const no = a.classId === undefined ? undefined : readable(actx, ctx, a.classId);
  if (no) return { no };
  const roster = (a.classId !== undefined ? [a.classId] : visibleClasses(ctx, actx.requester)).flatMap((c) => ctx.pack.students.list(c));
  const found = studentAmong(ctx, roster, a.student);
  return found.ok ? { student: found.student } : { no: whichStudent(a.student, found.options, a.classId !== undefined ? `lớp ${a.classId}` : "các lớp", a.classId ?? "the classes", a.classId === undefined) };
}

// --- what is on file ----------------------------------------------------------------------------------------------------------

const classOpen = defineAction({
  ...READ,
  id: "class.open",
  description: {
    vi: "Mở hồ sơ một lớp: lịch và các buổi, kế hoạch và bài tập từng tuần, ai nộp ai thiếu, giáo viên, học viên, nhóm Zalo, link file và link phòng. Bỏ trống classId: danh sách các lớp. Lớp đang nói tới thường đã mở sẵn ở HỒ SƠ ĐANG MỞ.",
    en: "Opens a class's record: lessons, plan and homework by week, who handed in, teachers, students, Zalo groups, the links of file and room. Without classId: the list of classes.",
  },
  examples: [{ vi: "lớp B1.7 học ngày nào, ai dạy, còn ai thiếu bài", en: "when does B1.7 meet, who teaches, who is missing work" },
    { vi: "lớp mình tuần này thế nào", en: "how is my class this week" }],
  args: z.object({ classId: zSaidClass.optional(), nonce }),
  idempotencyKey: (a) => a.nonce,
  opens: (seen, feature) => spokenOf(seen, feature).classes.map((classId) => ({ classId })),
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (a.classId === undefined) {
      const mine = visibleClasses(ctx, actx.requester);
      if (mine.length === 0) return noClasses(ctx, actx.requester);
      return { data: { classes: mine.map((id) => ({ classId: id, students: ctx.pack.students.list(id).length, workbookOnSite: siteLine(ctx, id) })) } };
    }
    const no = readable(actx, ctx, a.classId);
    if (no) return no;
    await ctx.pack.site.glance(a.classId);
    return { data: classRecord(ctx, a.classId) };
  },
});

const studentOpen = defineAction({
  ...READ,
  id: "student.open",
  description: {
    vi: "Mở hồ sơ một học viên: bốn tuần gần nhất nộp gì, lúc nào, thiếu gì, điểm, buổi vắng, gia đình đã báo gì, nhóm Zalo riêng. Bạn được nhắc tên thường đã mở sẵn ở HỒ SƠ ĐANG MỞ. Mạnh yếu phần nào, hay sai gì, lên hay xuống: site.open.",
    en: "Opens a student's record: the last four weeks of homework with times, what is missing, marks, absences, what the family told us, the Zalo group. Strong and weak topics, mistakes and direction: site.open.",
  },
  examples: [{ vi: "Minh dạo này thế nào, tuần trước thiếu gì", en: "how is Minh doing, what was missing last week" },
    { vi: "Khôi nộp bài lúc mấy giờ, được mấy điểm", en: "when did Khôi hand in, what is the mark" }],
  args: z.object({ student: z.string().min(1).max(100), classId: zSaidClass.optional(), nonce }),
  idempotencyKey: (a) => a.nonce,
  opens: (seen, feature) => spokenOf(seen, feature).students.map((s) => ({ student: s.name, classId: s.classId })),
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const who = meant(actx, ctx, a);
    if ("no" in who) return who.no;
    await ctx.pack.site.glance(who.student.classId);
    return { data: studentRecord(ctx, who.student.classId, who.student.id, { forFamily: false }) };
  },
});

// --- the homework site ----------------------------------------------------------------------------------------------------------

const siteOpen = defineAction({
  ...READ,
  id: "site.open",
  description: {
    vi: "Mở trang bài tập (study.linglot.vn): một bạn hay cả lớp làm bài trên đó thế nào. Điểm từng bài, lên hay xuống, so với lớp, mạnh yếu phần nào, hay sai gì, bài vừa nộp sai câu nào, Sổ câu sai, bài kiểm tra. Bỏ trống student: cả lớp, mỗi bạn một dòng. weeks: chỉ tính mấy tuần gần đây. Vở, K12, buổi vắng, gia đình: student.open.",
    en: "Opens the homework site (study.linglot.vn): how a student or a whole class does there. Scores, direction, beside the class, strong and weak topics, what was wrong in the last homework, the notebook of mistakes, tests. Without student: the class, one line each. weeks: only the last so many. Notebook, K12, absences, family: student.open.",
  },
  examples: [{ vi: "Minh yếu phần nào, làm bài trên trang đang lên hay xuống", en: "what is Minh weak at, going up or down on the site" },
    { vi: "lớp B1.7 hay sai phần nào nhất", en: "what does B1.7 get wrong most" }],
  args: z.object({ classId: zSaidClass.optional(), student: z.string().min(1).max(100).optional(), weeks: z.number().int().min(1).max(52).optional(), nonce }),
  idempotencyKey: (a) => a.nonce,
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const who = a.student === undefined ? undefined : meant(actx, ctx, { student: a.student, classId: a.classId });
    if (who !== undefined && "no" in who) return who.no;
    const student = who?.student;
    const mine = student === undefined && a.classId === undefined ? visibleClasses(ctx, actx.requester) : [];
    const classId = student?.classId ?? a.classId ?? (mine.length === 1 ? mine[0] : undefined);
    if (classId === undefined) return mine.length === 0 ? noClasses(ctx, actx.requester) : say("Chưa rõ lớp nào. Mỗi lần mở được một lớp: ghi classId.");
    const no = readable(actx, ctx, classId);
    if (no) return no;
    const from = ctx.pack.site.host();
    const said = await ctx.pack.site.progress(classId, a.weeks);
    if (said.state === "none") return say(`Lớp ${classId} chưa có trên ${from}.`);
    if (said.state === "silent") return say(`${from} đang không trả lời nên chưa xem được. Bài bốn tuần gần đây vẫn có ở hồ sơ học viên (student.open).`);
    const head = { classId, from, ...(a.weeks === undefined ? {} : { period: `${a.weeks} tuần gần đây` }) };
    if (student === undefined) {
      const roster = ctx.pack.students.list(classId);
      return { data: { ...head, class: said.class, students: roster.map((s) => `${s.name}: ${said.students.get(s.id)?.brief ?? "chưa có tên trên trang"}`), ...(said.strangers.length > 0 ? { onlyOnTheSite: said.strangers } : {}) } };
    }
    const his = said.students.get(student.id);
    if (his === undefined) return say(`${student.name} chưa có tên trong lớp ${classId} trên ${from}.`);
    const { last, before } = (await ctx.pack.site.apart(classId, his.there)) ?? { last: undefined, before: [] };
    return {
      data: {
        student: student.name, ...head, ...(Object.keys(his.told).length > 0 ? his.told : { homework: his.brief }),
        ...(last ? { lastHandedIn: { homework: last.homework, firstTry: `đúng ${last.right}/${last.total}`, wrong: last.wrong, ...(last.more > 0 ? { more: `còn ${last.more} câu sai nữa không ghi ở đây, chưa biết là câu nào: xem bài của bạn này ở teach.linglot.vn` } : {}) } } : last === undefined ? { lastHandedIn: "trang không trả lời nên chưa xem được sai câu nào" } : {}),
        ...(before.length > 0 ? { classesBefore: before } : {}),
      },
    };
  },
});

// --- the class's Google Sheet ---------------------------------------------------------------------------------------------------

const ROWS = 120;
/** Why the file could not be used, as it really is: Google not answering is no reason to ask for the file to be shared. */
const closed = (ctx: Ctx, classId: string, err: unknown): ActionResult =>
  say(troubleOf(err) === "failing"
    ? `Google Sheets đang không phản hồi nên chưa mở hay sửa được file của lớp ${classId}, chưa có gì thay đổi. Lát nữa thử lại, không cần chia sẻ lại file.`
    : `Chưa mở hay sửa được file của lớp ${classId}, chưa có gì thay đổi. Cần chia sẻ file cho ${ctx.pack.google.email() ?? "tài khoản Google của em"} với quyền chỉnh sửa.`);

const sheetOpen = defineAction({
  ...READ,
  id: "sheet.open",
  description: {
    vi: "Mở thẳng file Google Sheets của lớp (link sheet, link docs), khi hồ sơ lớp chưa có điều cần tìm hay họ bảo xem trong file. Không ghi tab: tên các tab; ghi tab: nội dung tab đó, mỗi ô kèm tên cột (dòng 12: B=Khôi là ô B12). find: chỉ lấy những dòng có chữ này và các dòng quanh nó. Muốn sửa thì sheet.edit.",
    en: "Opens the class's Google Sheet itself, for what the class record does not have or when told to look in the file. Without tab: the names of its tabs; with tab: what it holds, each cell with its column (row 12: B=Khôi is B12). find: only the rows with these words and those around them. To change it: sheet.edit.",
  },
  examples: [{ vi: "xem trong file lớp B1.7 tab kế hoạch tuần này ghi gì", en: "look in the B1.7 sheet, what does the plan tab say this week" },
    { vi: "file lớp IE9 có những tab gì", en: "which tabs does the IE9 file have" }],
  args: z.object({ classId: zSaidClass, tab: z.string().max(100).optional(), find: z.string().max(100).optional(), nonce }),
  idempotencyKey: (a) => a.nonce,
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const no = readable(actx, ctx, a.classId);
    if (no) return no;
    try {
      const tabs = await ctx.pack.sheets.tabTitles(a.classId);
      if (tabs === undefined) return say(`Lớp ${a.classId} chưa có link file. Xin link rồi lưu cho lớp.`);
      if (a.tab === undefined) return { data: { classId: a.classId, tabs } };
      const name = foldVi(a.tab).trim();
      const title = tabs.find((x) => foldVi(x).trim() === name) ?? tabs.find((x) => foldVi(x).includes(name));
      const tab = title === undefined ? undefined : await ctx.pack.sheets.readTab(a.classId, title);
      if (!tab) return { data: { classId: a.classId, noSuchTab: a.tab, tabs } };
      const rows = tab.rows.map((r, i) => ({ row: i + 1, text: r.map((c, j) => (c.trim() === "" ? "" : `${columnLetters(j + 1)}=${c.trim()}`)).filter((c) => c !== "").join(" | ") })).filter((r) => r.text !== "");
      const want = foldVi(a.find ?? "").trim();
      const near = want === "" ? rows : rows.filter((_, i) => rows.slice(Math.max(0, i - 2), i + 9).some((x) => foldVi(x.text).includes(want)));
      const shown = near.slice(0, ROWS);
      return { data: { classId: a.classId, tab: tab.title, rows: shown.map((r) => `${r.row}: ${r.text}`), ...(near.length > shown.length ? { more: `còn ${near.length - shown.length} dòng, dùng find để tìm` } : {}) } };
    } catch (err) {
      ctx.log.info({ classId: a.classId, err: err instanceof Error ? err.message : "error" }, "the class's file could not be opened for a question");
      return closed(ctx, a.classId, err);
    }
  },
});

const sheetEdit = defineAction({
  feature: FEATURE_ID,
  id: "sheet.edit",
  description: {
    vi: "Sửa thẳng trong file Google Sheets của lớp khi quản lý nhờ: ghi, đổi hay xoá ô ở bất kỳ tab nào. Phải biết đúng ô: chưa thấy thì sheet.open tab đó trước. cells: từng ô (cell như \"C14\") và nội dung mới (value, rỗng là xoá). Thêm dòng thì ghi vào các ô trống dưới bảng. undo: true để trả lần sửa gần nhất về như cũ. Bạn nghỉ, bạn mới vào lớp thì dùng registry.changeStudents.",
    en: "Changes the class's Google Sheet itself when the management asks: writes, changes or clears cells in any tab. The exact cells must be known: sheet.open the tab first. cells: each cell (\"C14\") with its new content (value, empty clears it). A new row: write in the empty cells under the table. undo: true puts the latest change back. Students leaving or joining: registry.changeStudents.",
  },
  examples: [{ vi: "sửa trong file lớp B1.9 điểm workbook tuần này của An thành 8.5", en: "in the B1.9 sheet change An's workbook mark this week to 8.5" }, { vi: "trả lại như cũ đi em", en: "put it back" }],
  args: z.object({
    classId: zSaidClass, tab: z.string().max(100).optional(), undo: z.boolean().optional(), nonce,
    cells: z.array(z.object({ cell: z.string().trim().toUpperCase().regex(/^[A-Z]{1,3}[1-9]\d{0,4}$/u), value: z.string().max(5000) })).max(200).default([]),
  }),
  permission: ["role:bql", "role:admin"],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => (a.undo === true ? `Trả lại lần sửa gần nhất trong file lớp ${a.classId}` : `Sửa ${a.cells.length} ô ở tab ${a.tab ?? ""} trong file lớp ${a.classId}`),
  describeEn: (a) => (a.undo === true ? `Undo the latest change in the file of ${a.classId}` : `Change ${a.cells.length} cells in the tab ${a.tab ?? ""} of the file of ${a.classId}`),
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const no = readable(actx, ctx, a.classId);
    if (no) return no;
    if (a.undo !== true && (a.tab === undefined || a.cells.length === 0)) return say("Cần tab và các ô phải sửa. Mở tab đó bằng sheet.open để biết đúng ô.");
    try {
      if ((await ctx.pack.sheets.tabTitles(a.classId)) === undefined) return say(`Lớp ${a.classId} chưa có link file. Xin link rồi lưu cho lớp.`);
      const out = await (a.undo === true ? ctx.pack.sheets.undoEdit(a.classId, FEATURE_ID) : ctx.pack.sheets.edit(a.classId, a.tab ?? "", a.cells.map((c) => ({ a1: c.cell, value: c.value })), FEATURE_ID));
      if (out === undefined) return say("Em chưa sửa gì trong file này nên không có gì để trả lại.");
      if (out.state === "no-tab") return { data: { ok: false, noSuchTab: a.tab, tabs: await ctx.pack.sheets.tabTitles(a.classId) } };
      if (out.state === "not-allowed") return say("Cài đặt đang chỉ cho em ghi vào tab riêng của em trong file này.");
      return { data: { classId: a.classId, tab: out.tab, changed: out.changed, ...(out.formulas.length > 0 ? { leftAlone: `các ô ${out.formulas.join(", ")} là công thức nên em không ghi đè` } : {}) } };
    } catch (err) {
      ctx.log.info({ classId: a.classId, err: err instanceof Error ? err.message : "error" }, "the class's file could not be changed");
      return closed(ctx, a.classId, err);
    }
  },
});

// --- Zalo ---------------------------------------------------------------------------------------------------------------------

const MESSAGES = 40;
const KIND_VI: Record<string, string> = { main: "nhóm chính", teachers: "nhóm giáo viên", private: "nhóm riêng", one_to_one: "nhóm 1-1", staff: "nhóm nhân viên", control: "nhóm vận hành", test: "nhóm thử", unknown: "chưa rõ nhóm gì" };

/** The groups this person may read, and those a name fits: exactly, else by its words. */
function groupsFor(ctx: Ctx, r: ActionCtx["requester"], classId: string | undefined, name: string | undefined): { open: GroupRecord[]; near: GroupRecord[] } {
  const all = seesAllClasses(ctx, r);
  const mine = new Set(visibleClasses(ctx, r));
  const open = ctx.directory.activeGroups().filter((g) => (all || (g.classId !== undefined && mine.has(g.classId))) && (classId === undefined || g.classId === classId || g.classId === undefined));
  if (name === undefined) return { open, near: [] };
  const want = foldVi(name).trim();
  const hits = open.filter((g) => foldVi(g.name) === want);
  return { open, near: hits.length > 0 ? hits : open.filter((g) => want.split(/\s+/u).every((w) => foldVi(g.name).includes(w))) };
}
/** Each kind with its number and names: he counted a long list himself, and named five of eight. */
function byKind(groups: readonly GroupRecord[]): Record<string, { count: number; names: string[] }> {
  const out: Record<string, { count: number; names: string[] }> = {};
  for (const g of groups) (out[KIND_VI[g.kind] ?? g.kind] ??= { count: 0, names: [] }).names.push(`${g.name}${g.confirmed || g.kind === "unknown" ? "" : " (chưa chắc)"}`);
  for (const k of Object.values(out)) k.count = k.names.length;
  return out;
}
const groupLine = (g: GroupRecord): string => `${g.name}: ${KIND_VI[g.kind] ?? g.kind}${g.classId !== undefined ? ` lớp ${g.classId}` : ""}${g.confirmed || g.kind === "unknown" ? "" : " (chưa chắc)"}`;

const zaloOpen = defineAction({
  ...READ,
  id: "zalo.open",
  description: {
    vi: "Xem Zalo của em: không ghi group thì ra các nhóm em đang ở (lọc được theo classId); ghi group (tên nhóm, gần đúng cũng được) thì ra thành viên và những tin gần đây trong nhóm đó.",
    en: "Looks at my Zalo: without group, the groups I am in (classId narrows it); with group (its name, roughly is fine), its members and the recent messages there.",
  },
  examples: [{ vi: "em vào nhóm giáo viên B1.7 chưa, trong đó có ai", en: "are you in the B1.7 teachers' group, who is in it" },
    { vi: "trong nhóm đó sáng nay nói gì", en: "what was said in that group this morning" }],
  args: z.object({ group: z.string().max(150).optional(), classId: zSaidClass.optional(), nonce }),
  idempotencyKey: (a) => a.nonce,
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const { open, near } = groupsFor(ctx, actx.requester, a.classId, a.group);
    if (a.group === undefined) {
      const none = open.filter((g) => g.classId === undefined);
      return { data: { ...(a.classId !== undefined ? { classId: a.classId } : {}), groups: byKind(open.filter((g) => g.classId !== undefined)), ...(none.length > 0 ? { ofNoClass: byKind(none) } : {}) } };
    }
    const g = near[0];
    if (g === undefined || near.length > 1) return { data: { whichGroup: (near.length > 0 ? near : open).slice(0, 60).map(groupLine) } };
    let members: string[] | undefined;
    try {
      members = (await ctx.pack.channel.groupMembers(g.zaloId)).filter((m) => !m.isSelf).map((m) => m.displayName);
    } catch {
      members = undefined; // Zalo did not answer: the rest still helps.
    }
    const since = new Date(ctx.clock.now().getTime() - 14 * 86_400_000);
    const at = (d: Date): string => { const p = vnParts(d); return `${p.d}/${p.m} ${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}`; };
    const messages = ctx.pack.archive.recent(g.zaloId, MESSAGES, since).map((m) => `[${at(m.at)}] ${m.direction === "out" ? "em" : (m.senderName ?? "?")}: ${m.text?.slice(0, 300) ?? "(không lưu lời)"}${m.attachmentCount > 0 ? ` [${m.attachmentCount} ảnh/tệp]` : ""}`);
    return { data: { group: groupLine(g), members: members ?? "Zalo chưa trả lời", messages } };
  },
});

/** What only Zalo's history shows (typed or sent on the account by hand) went out as one when it is this close together: the words and the pictures under them. */
const ONE_SENDING_MS = 60_000;
const MAX_UNSENT = 30;
const SENT_LINES = 80;
const SENT_DAYS = 14;

/** One message Vinh sent: from the outbox (which knows what he said and Zalo's ids for it), else from Zalo's own history. `unsure`: it was cut off, so nobody knows its ids or whether it came. `one`: what he sent as one, words, pictures and files. */
type Sent = { id?: number; one?: string; msgId: string; cliMsgId: string; threadId: string; threadKind: "group"; at: Date; text: string; images: number; gone?: string; unsure?: true };

function sentIn(ctx: Ctx, groups: readonly GroupRecord[]): Sent[] {
  const rows = ctx.db
    .prepare(
      `SELECT o.seq, o.part_group, o.thread_id, o.message_json, o.sent_msg_id, o.sent_cli_msg_id, COALESCE(o.sent_at, o.created_at) AS sent_at, t.at AS gone FROM outbox o
       LEFT JOIN f_class_insight_taken_back t ON t.msg_id = o.sent_msg_id
       WHERE (o.state = 'sent' AND o.sent_msg_id IS NOT NULL OR o.state = 'failed' AND o.reason = 'uncertain delivery') AND o.purpose = 'message' AND o.thread_kind = 'group'
         AND COALESCE(o.sent_at, o.created_at) > ? AND o.thread_id IN (SELECT value FROM json_each(?)) ORDER BY COALESCE(o.sent_at, o.created_at) DESC, o.seq DESC`,
    )
    .all(new Date(ctx.clock.now().getTime() - SENT_DAYS * 86_400_000).toISOString(), JSON.stringify(groups.map((g) => g.zaloId))) as
    { seq: number; part_group: string; thread_id: string; message_json: string; sent_msg_id: string | null; sent_cli_msg_id: string | null; sent_at: string; gone: string | null }[];
  return rows.map((r) => {
    const m = JSON.parse(r.message_json) as Pick<OutgoingMessage, "text" | "images" | "pin">;
    // Pinned, the words of the note stand there, not those of the message.
    const text = (noteOf(r.sent_msg_id ?? "") !== undefined ? m.pin?.text : undefined) ?? m.text ?? m.pin?.text ?? "";
    const sent = { one: r.part_group, cliMsgId: r.sent_cli_msg_id ?? "", threadId: r.thread_id, threadKind: "group" as const, at: new Date(r.sent_at), text, images: m.images?.length ?? 0, ...(r.gone !== null ? { gone: r.gone } : {}) };
    return r.sent_msg_id === null ? { ...sent, msgId: "", unsure: true } : { ...sent, id: r.seq, msgId: r.sent_msg_id };
  });
}
/** What can be taken back by the ids the outbox kept. */
const withIds = (ctx: Ctx, groups: readonly GroupRecord[]): Sent[] => sentIn(ctx, groups).filter((m) => m.unsure !== true);

/** These sendings with every picture and file of theirs: each is a message of its own on Zalo, and Zalo's history does not always show it. */
function withParts(ctx: Ctx, sent: readonly Sent[]): Sent[] {
  const parts = ctx.db
    .prepare(
      `SELECT o.seq AS id, m.msg_id AS msgId, t.at AS gone FROM outbox o JOIN messages m ON m.outbox_id = o.id AND m.msg_id <> o.sent_msg_id
       LEFT JOIN f_class_insight_taken_back t ON t.msg_id = m.msg_id WHERE o.seq IN (SELECT value FROM json_each(?)) ORDER BY m.id`,
    )
    .all(JSON.stringify(sent.flatMap((m) => m.id ?? []))) as { id: number; msgId: string; gone: string | null }[];
  return sent.flatMap((m) => [
    m,
    ...parts.filter((p) => p.id === m.id).map((p): Sent => ({ ...(m.one === undefined ? {} : { one: m.one }), msgId: p.msgId, cliMsgId: "", threadId: m.threadId, threadKind: m.threadKind, at: m.at, text: "", images: 1, ...(p.gone !== null ? { gone: p.gone } : {}) })),
  ]);
}

/**
 * What these lines of his report: the messages, words and pictures, that the same request sent to other groups and that are still there.
 * “Em gửi vào nhóm riêng rồi ạ” taken back means those too. His answer is kept under the message it answers (`msg:<id>`), what the request
 * did under the command run for that message. The ids Zalo gave them, by group.
 */
function reportedIn(ctx: Ctx, lines: readonly Sent[]): Map<string, Set<string>> {
  const rows = ctx.db
    .prepare(
      `SELECT DISTINCT s.thread_id AS thread, m.msg_id AS id FROM outbox r
       JOIN audit a ON a.status = 'done' AND instr(a.reason, 'message ') > 0 AND substr(a.reason, instr(a.reason, 'message ') + 8) = substr(r.correlation_id, 5)
       JOIN outbox s ON s.correlation_id = a.correlation_id AND s.thread_id <> r.thread_id
       JOIN messages m ON m.outbox_id = s.id LEFT JOIN f_class_insight_taken_back t ON t.msg_id = m.msg_id
       WHERE t.msg_id IS NULL AND r.correlation_id LIKE 'msg:%' AND r.seq IN (SELECT value FROM json_each(?))`,
    )
    .all(JSON.stringify(lines.flatMap((m) => m.id ?? []))) as { thread: string; id: string }[];
  const by = new Map<string, Set<string>>();
  for (const { thread, id } of rows) by.set(thread, (by.get(thread) ?? new Set<string>()).add(id));
  return by;
}
/** Everything he can take back in a group, newest first: what he sent, and from Zalo's own history what a person typed on the account. */
async function writtenIn(ctx: Ctx, g: GroupRecord): Promise<Sent[]> {
  const mine = withParts(ctx, withIds(ctx, [g]));
  try {
    const known = new Map(mine.map((m) => [m.msgId, m]));
    for (const m of (await ctx.pack.channel.oldMessages?.(g.zaloId))?.messages ?? []) {
      const own = known.get(m.msgId);
      if (own !== undefined) own.cliMsgId ||= m.ref.cliMsgId;
      else if (m.fromSelf === true) mine.push({ msgId: m.msgId, cliMsgId: m.ref.cliMsgId, threadId: g.zaloId, threadKind: "group", at: m.at, text: m.text ?? "", images: m.attachments.length });
    }
  } catch (err) {
    ctx.log.warn({ err: msgOf(err) }, "a group's history not read: only what the outbox kept can be taken back");
  }
  return mine.sort((x, y) => y.at.getTime() - x.at.getTime());
}
/**
 * Words and pictures of one sending. Two answers of one minute are two (“gỡ tin vừa rồi” is the last one). Of what the outbox did not keep only
 * the time tells: a picture may be his, words a person typed on the account are not.
 */
const together = (x: Sent, y: Sent): boolean =>
  x.one !== undefined && y.one !== undefined ? x.one === y.one
    : Math.abs(x.at.getTime() - y.at.getTime()) <= ONE_SENDING_MS && (x.one === y.one || (x.one === undefined ? x : y).text === "");
const hms = (d: Date): string => { const p = vnParts(d); return [p.hh, p.mm, d.getUTCSeconds()].map((n) => String(n).padStart(2, "0")).join(":"); };
const hm = (d: Date): string => { const p = vnParts(d); return `${hms(d).slice(0, 5)} ${p.d}/${p.m}`; };

const zaloSent = defineAction({
  ...READ,
  id: "zalo.sent",
  description: {
    vi: "Nguyên văn những tin chính em đã gửi trong các nhóm Zalo, mới nhất trước, mỗi tin có số id và ghi rõ tin nào đã thu hồi. Lọc theo classId, group, kind (private: nhóm riêng của học viên). Dùng khi hỏi em đã nhắn gì ở đâu, và trước khi thu hồi mà phải chọn tin (ví dụ mọi tin xưng hô sai): đọc từng tin, chọn đúng id rồi gọi zalo.unsend. Chỉ đọc.",
    en: "Word for word, what I myself sent in the Zalo groups, newest first, each with an id and whether it was taken back. classId, group and kind (private: students' own groups) narrow it. For what I wrote where, and before taking back messages that must be picked out: read each, choose the ids, then call zalo.unsend. Read-only.",
  },
  examples: [{ vi: "nhóm nào em xưng hô sai thì thu hồi hết", en: "take back every message where you addressed them wrongly" }, { vi: "hôm nay em nhắn gì cho các nhà lớp B1.7", en: "what did you write to the B1.7 families today" }],
  args: z.object({ group: z.string().max(150).optional(), classId: zSaidClass.optional(), kind: z.enum(["private", "main", "teachers"]).optional(), nonce }),
  idempotencyKey: (a) => a.nonce,
  run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const { open, near } = groupsFor(ctx, actx.requester, a.classId, a.group);
    const groups = (a.group === undefined ? open : near).filter((g) => a.kind === undefined || g.kind === a.kind);
    const name = new Map(groups.map((g) => [g.zaloId, g.name]));
    const all = sentIn(ctx, groups);
    const shown = all.slice(0, SENT_LINES);
    const parts = withParts(ctx, shown).filter((m) => m.id === undefined && m.msgId !== "" && m.gone === undefined);
    const left = (m: Sent): string => {
      const n = parts.filter((p) => p.threadId === m.threadId && p.at.getTime() === m.at.getTime()).length;
      return n > 0 ? `, còn ${n} ảnh hay file chưa thu hồi` : "";
    };
    const messages = shown.map((m) => `${m.id === undefined ? "" : `id ${m.id} `}[${hm(m.at)}] ${name.get(m.threadId)}: ${m.text.slice(0, 300)}${m.images > 0 ? ` [${m.images} ảnh]` : ""}${m.unsure === true ? " (không chắc đã tới)" : ""}${m.gone !== undefined ? ` (đã thu hồi lúc ${hm(new Date(m.gone))}${left(m)})` : ""}`);
    return Promise.resolve({ data: { messages, ...(all.length > messages.length ? { olderNotShown: all.length - messages.length } : {}) } });
  },
});

const zaloUnsend = defineAction({
  feature: FEATURE_ID,
  id: "zalo.unsend",
  description: {
    vi: "Thu hồi tin của chính {{me}} trong nhóm Zalo, khi nhân viên bảo thu hồi, gỡ, xoá. Nhiều tin, nhiều nhóm hay phải chọn tin thì xem zalo.sent trước rồi ghi ids. Một tin: group: tên nhóm (gần đúng cũng được), bỏ trống là nhóm đang nói; text: vài chữ trong tin, hoặc time: giờ gửi (“06:50”); bỏ trống cả hai là lần gửi gần nhất trong nhóm, cả chữ lẫn ảnh. Kết quả liệt kê nhiều lần gửi thì chọn đúng lần họ nói rồi gọi lại với time. Kết quả ghi alreadyTakenBack: tin đó đã thu hồi từ trước, nói vậy, đừng thu hồi tin khác thay vào.",
    en: "Takes back messages I sent in a Zalo group when a colleague says so. Several messages or groups: look at zalo.sent first and give ids. One message: the group, and a few of its words (text) or its time; without both, what I sent there last.",
  },
  examples: [{ vi: "thu hồi tin em vừa gửi trong nhóm B1.7 Minh đi", en: "unsend what you just sent in the B1.7 Minh group" }, { vi: "gỡ mấy tin nhắc nhầm đó xuống giúp cô", en: "take those wrong reminders down" }],
  args: z.object({ ids: z.array(z.number().int()).max(MAX_UNSENT).optional(), group: z.string().max(150).optional(), classId: zSaidClass.optional(), text: z.string().max(200).optional(), time: z.string().max(40).optional(), nonce }),
  // Teachers and assistants too: in the groups of their own class (`groupsFor`).
  reach: "class",
  permission: [...READERS],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  onlyWhenTold: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => (a.ids?.length ? `Thu hồi ${a.ids.length} tin đã gửi` : `Thu hồi tin đã gửi trong nhóm ${a.group ?? "này"}`),
  describeEn: (a) => (a.ids?.length ? `Take back ${a.ids.length} messages` : `Take back what was sent in ${a.group ?? "this group"}`),
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const r = actx.requester;
    const { unsend } = ctx.pack.channel;
    if (!unsend) return say("Kênh này không thu hồi được tin.");
    const { open, near } = groupsFor(ctx, r, a.classId, a.group);
    const name = new Map(open.map((g) => [g.zaloId, g.name]));
    let meant: Sent[];
    if (a.ids !== undefined && a.ids.length > 0) {
      const ids = new Set(a.ids);
      meant = withParts(ctx, withIds(ctx, open).filter((m) => m.id !== undefined && ids.has(m.id)));
      if (meant.length === 0) return say("Không có tin nào mang các id đó. Xem lại zalo.sent.");
    } else {
      const fit = a.group === undefined ? open.filter((g) => r.kind === "person" && g.zaloId === r.threadId) : near;
      const g = fit[0];
      if (g === undefined || fit.length > 1) return { data: { ok: false, why: "chưa rõ tin ở nhóm nào", whichGroup: (fit.length > 0 ? fit : open).slice(0, 60).map(groupLine) } };
      const mine = await writtenIn(ctx, g);
      const words = foldVi(a.text ?? "").trim();
      // To the second where the list below gave it so.
      const time = a.time === undefined ? undefined : (/\d{2}:\d{2}:\d{2}/u.exec(a.time)?.[0] ?? readClock(a.time));
      const each = mine.filter((m, k) => m.gone === undefined && !mine.slice(0, k).some((x) => together(x, m)));
      // The day's sendings up to then, for him to pick the one they mean; two of one minute with their seconds.
      const sendings = (until: Date, of = each): string[] => of.filter((m) => until.getTime() - m.at.getTime() < 86_400_000)
        .map((m) => `${each.some((x) => x !== m && hm(x.at) === hm(m.at)) ? `${hms(m.at)}${hm(m.at).slice(5)}` : hm(m.at)}: ${m.text.slice(0, 120)}${mine.some((x) => x.images > 0 && together(x, m)) ? " [kèm ảnh]" : ""}`);
      const first = mine.find((m) => (time === undefined || hms(m.at).startsWith(time)) && foldVi(m.text).includes(words));
      if (first === undefined) {
        const today = sendings(ctx.clock.now());
        if (today.length > 0) return { data: { ok: false, why: `chưa thu hồi tin nào: trong nhóm “${g.name}” không có tin nào của em đúng giờ hay đúng chữ đó, chỉ có các lần gửi dưới đây. Có lần nào là lần họ nói thì gọi lại với time của nó`, sendings: today } };
        return say(`Em không thấy tin nào của em${words === "" && time === undefined ? "" : " như vậy"} trong nhóm “${g.name}”. Xem zalo.sent để biết em đã gửi gì.`);
      }
      meant = mine.filter((m) => together(m, first));
      // “What you sent this morning” need not be the last.
      const that = words === "" && first.gone === undefined ? sendings(first.at, time === undefined ? each : each.filter((m) => hms(m.at).startsWith(time))) : [];
      if (that.length > 1) return { data: { ok: false, why: "chưa thu hồi tin nào: em gửi nhiều lần như dưới đây, mới nhất trước; chọn đúng lần họ nói rồi gọi lại với time ghi y như vậy", sendings: that } };
      for (const [thread, ids] of reportedIn(ctx, meant)) {
        const there = open.find((x) => x.zaloId === thread);
        if (there !== undefined) meant.push(...(await writtenIn(ctx, there)).filter((m) => ids.has(m.msgId)));
      }
    }
    // One line a sending: its words, and how many pictures or files went with them.
    const lines = (list: readonly Sent[]): string[] => {
      const sendings = new Map<string, Sent[]>();
      for (const m of list) sendings.set(`${m.threadId} ${m.at.getTime()}`, [...(sendings.get(`${m.threadId} ${m.at.getTime()}`) ?? []), m]);
      return [...sendings.values()].map((parts) => {
        const [m] = parts as [Sent, ...Sent[]];
        const words = parts.find((p) => p.text !== "")?.text.slice(0, 120);
        const others = parts.length - (words === undefined ? 0 : 1);
        return `${name.get(m.threadId) ?? ""} [${hm(m.at)}]: ${[words, others > 0 ? `[${others} ảnh hay file]` : undefined].filter((x) => x !== undefined).join(" ")}${m.gone === undefined ? "" : ` (thu hồi lúc ${hm(new Date(m.gone))})`}`;
      });
    };
    const takenBack: Sent[] = [];
    const stillThere: Sent[] = [];
    for (const m of meant.filter((x) => x.gone === undefined)) {
      try {
        await unsend({ msgId: m.msgId, cliMsgId: m.cliMsgId, threadId: m.threadId, threadKind: m.threadKind });
        ctx.db.prepare('INSERT OR IGNORE INTO f_class_insight_taken_back (msg_id, "by", at) VALUES (?, ?, ?)').run(m.msgId, r.kind === "person" ? r.zaloId : r.kind, ctx.clock.now().toISOString());
        takenBack.push(m);
      } catch (err) {
        ctx.log.warn({ err: msgOf(err) }, "a message not taken back");
        stillThere.push(m);
      }
    }
    const before = lines(meant.filter((m) => m.gone !== undefined));
    // Gone from the very chat it was asked in: they see it.
    const seen = r.kind === "person" && takenBack.length > 0 && stillThere.length === 0 && takenBack.every((m) => m.threadId === r.threadId);
    return {
      ...(seen ? { quiet: true as const } : {}),
      data: {
        ok: stillThere.length === 0, takenBack: lines(takenBack), ...(takenBack.length > 0 && !seen ? { tellThem: "nói rõ tin nào, gửi lúc mấy giờ" } : {}), ...(before.length > 0 ? { alreadyTakenBack: before } : {}),
        ...(stillThere.length > 0 ? { stillThere: lines(stillThere), why: "Zalo không cho thu hồi những tin này (gửi lâu quá rồi, hoặc Zalo không đưa số của tin): nói vậy, và hỏi có đăng tin đính chính trong nhóm đó không" } : {}),
      },
    };
  },
});

export const connectors: AnyActionDef[] = [staffTool(classOpen), staffTool(studentOpen), staffTool(siteOpen), staffTool(sheetOpen), staffTool(sheetEdit), staffTool(zaloOpen), staffTool(zaloSent), staffTool(zaloUnsend)];
