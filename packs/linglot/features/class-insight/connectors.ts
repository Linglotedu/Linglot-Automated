import { randomUUID } from "node:crypto";
import { z } from "zod";
import { defineAction, foldVi, vnParts, type ActionCtx, type ActionResult, type AnyActionDef, type GroupRecord, type IncomingEvent } from "@linglot/core";
import { msgOf, needCtx } from "../../src/common.js";
import { zSaidClass } from "../../src/class-id.js";
import { hearClass, noClasses, notDone, staffTool, unknownClass } from "../../src/coping.js";
import { isPossibleClass } from "../../src/domain/classes.js";
import { columnLetters } from "../../src/sheets/client.js";
import { troubleOf } from "../../src/sheets/errors.js";
import { classRecord, studentRecord } from "../../src/records.js";
import { studentAmong, whichStudent } from "../../src/student-person.js";
import { maySeeClass, seesAllClasses, visibleClasses } from "../../src/visible-classes.js";
import { FEATURE_ID, type Ctx } from "./engine.js";

/*
 * Vinh's connectors: he reads the centre's own sources as they are (what is on file, the class's Google Sheet, Zalo) and works
 * the answer out himself. There is one per source, not one per question; the Google Sheet he may also change when told to (`sheet.edit`). The management reads everything, a teacher their own
 * classes; the family's side of the same record is family-qa's `child.open`.
 */

const nonce = z.string().min(1).default(() => randomUUID());
const READERS = ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)"] as const;
const READ = { feature: FEATURE_ID, readOnly: true, noConfirm: true, reach: "read" as const, permission: [...READERS] };

const say = (vi: string): ActionResult => notDone({ vi, en: vi }, { why: vi, keep: false });
const CODE = /(?<![\p{L}\d])(?:[ABC][12]\s?[.,]\s?\d{1,2}|IE(?:LTS)?\s?\d{1,2})(?!\d)/giu;
/** The class codes written in a text, first one first. */
const codesIn = (text: string): string[] => [...new Set([...text.matchAll(CODE)].map((m) => zSaidClass.parse(m[0])))];

/** The class, when this person may read it; else what to tell them. */
function readable(actx: ActionCtx, ctx: Ctx, classId: string): ActionResult | undefined {
  if (!isPossibleClass(classId) && !ctx.pack.classes.get(classId)) return unknownClass(ctx, classId);
  hearClass(ctx, actx, classId);
  return maySeeClass(ctx, actx.requester, classId) ? undefined : say(`Lớp ${classId} không phải lớp của người này nên không xem được.`);
}

// --- what is on file ----------------------------------------------------------------------------------------------------------

const classOpen = defineAction({
  ...READ,
  id: "class.open",
  description: {
    vi: "Mở hồ sơ một lớp: mọi thứ em đang có về lớp đó (lịch và các buổi, kế hoạch và bài tập từng tuần, ai nộp ai thiếu, giáo viên, danh sách học viên, nhóm Zalo của từng bạn, link file và link phòng). Bỏ trống classId: danh sách các lớp. Lớp đang nói tới thường đã mở sẵn ở HỒ SƠ ĐANG MỞ.",
    en: "Opens a class's record: everything on file about it (lessons, plan and homework by week, who handed in, teachers, students, each student's Zalo group, file and room links). Without classId: the list of classes.",
  },
  examples: [{ vi: "lớp B1.7 học ngày nào, ai dạy, còn ai thiếu bài", en: "when does B1.7 meet, who teaches, who is missing work" },
    { vi: "lớp mình tuần này thế nào", en: "how is my class this week" }],
  args: z.object({ classId: zSaidClass.optional(), nonce }),
  idempotencyKey: (a) => a.nonce,
  // The class people are talking about: named in the message, else the group's own, else the last one named before.
  opens: (seen) => {
    const named = codesIn(seen.text);
    const last = seen.classId ?? codesIn([...seen.before].reverse().join("\n"))[0];
    return (named.length > 0 ? named.slice(0, 2) : last !== undefined ? [last] : []).map((classId) => ({ classId }));
  },
  run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (a.classId === undefined) {
      const mine = visibleClasses(ctx, actx.requester);
      if (mine.length === 0) return Promise.resolve(noClasses(ctx, actx.requester));
      return Promise.resolve({ data: { classes: mine.map((id) => ({ classId: id, students: ctx.pack.students.list(id).length })) } });
    }
    return Promise.resolve(readable(actx, ctx, a.classId) ?? { data: classRecord(ctx, a.classId) });
  },
});

const studentOpen = defineAction({
  ...READ,
  id: "student.open",
  description: {
    vi: "Mở hồ sơ một học viên: bốn tuần gần nhất nộp gì, lúc nào, thiếu gì, điểm, bài đã chấm và đã trả chưa, buổi vắng, gia đình đã báo gì, nhóm Zalo riêng. student: tên như người ta gọi; classId nếu biết.",
    en: "Opens a student's record: the last four weeks of homework with times, what is missing, marks, marked work and whether it was given back, absences, what the family told us, the Zalo group. student: the name as people say it; classId when known.",
  },
  examples: [{ vi: "Minh dạo này thế nào, tuần trước thiếu gì", en: "how is Minh doing, what was missing last week" },
    { vi: "Khôi nộp bài lúc mấy giờ, chấm chưa", en: "when did Khôi hand in, is it marked" }],
  args: z.object({ student: z.string().min(1).max(100), classId: zSaidClass.optional(), nonce }),
  idempotencyKey: (a) => a.nonce,
  run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const no = a.classId === undefined ? undefined : readable(actx, ctx, a.classId);
    if (no) return Promise.resolve(no);
    const roster = (a.classId !== undefined ? [a.classId] : visibleClasses(ctx, actx.requester)).flatMap((c) => ctx.pack.students.list(c));
    const found = studentAmong(ctx, roster, a.student);
    if (!found.ok) return Promise.resolve(whichStudent(a.student, found.options, a.classId !== undefined ? `lớp ${a.classId}` : "các lớp", a.classId ?? "the classes", a.classId === undefined));
    return Promise.resolve({ data: studentRecord(ctx, found.student.classId, found.student.id, { forFamily: false }) });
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
    vi: "Mở thẳng file Google Sheets của lớp (link sheet, link docs): không ghi tab thì ra tên các tab, ghi tab thì ra nội dung tab đó, mỗi ô kèm tên cột (dòng 12: B=Khôi là ô B12). find: chỉ lấy những dòng có chữ này và các dòng quanh nó. Dùng khi hồ sơ lớp chưa có điều cần tìm hoặc người ta bảo xem trong file. Muốn sửa thì sheet.edit.",
    en: "Opens the class's Google Sheet itself: without tab, the names of its tabs; with tab, what it holds, each cell with its column (row 12: B=Khôi is B12). find: only the rows with these words and those around them. For what the class record does not have, or when told to look in the file. To change it: sheet.edit.",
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
const KIND_VI: Record<string, string> = { main: "nhóm chính", teachers: "nhóm giáo viên", private: "nhóm riêng", one_to_one: "nhóm 1-1", staff: "nhóm nhân viên", unknown: "chưa rõ nhóm gì" };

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
const groupLine = (g: GroupRecord): string => `${g.name}: ${KIND_VI[g.kind] ?? g.kind}${g.classId !== undefined ? ` lớp ${g.classId}` : ""}${g.confirmed || g.kind === "unknown" ? "" : " (chưa chắc)"}`;

const zaloOpen = defineAction({
  ...READ,
  id: "zalo.open",
  description: {
    vi: "Xem Zalo của em: không ghi group thì ra các nhóm em đang ở (có thể lọc theo classId); ghi group (tên nhóm, gần đúng cũng được) thì ra thành viên và những tin gần đây em còn giữ trong nhóm đó. Dùng khi hỏi em đã vào nhóm nào, nhóm có ai, trong nhóm vừa nói gì. Chỉ đọc.",
    en: "Looks at my Zalo: without group, the groups I am in (classId narrows it); with group (its name, roughly is fine), its members and the recent messages I kept there. For which groups I am in, who is in one, what was said there. Read-only.",
  },
  examples: [{ vi: "em vào nhóm giáo viên B1.7 chưa, trong đó có ai", en: "are you in the B1.7 teachers' group, who is in it" },
    { vi: "trong nhóm đó sáng nay nói gì", en: "what was said in that group this morning" }],
  args: z.object({ group: z.string().max(150).optional(), classId: zSaidClass.optional(), nonce }),
  idempotencyKey: (a) => a.nonce,
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const { open, near } = groupsFor(ctx, actx.requester, a.classId, a.group);
    if (a.group === undefined) return { data: { groups: open.map(groupLine) } };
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

/** Messages this close together went out as one: the words and the pictures under them. */
const ONE_SENDING_MS = 60_000;
const MAX_UNSENT = 12;

const zaloUnsend = defineAction({
  feature: FEATURE_ID,
  id: "zalo.unsend",
  description: {
    vi: "Thu hồi tin em đã gửi trong một nhóm Zalo, cả chữ lẫn ảnh gửi cùng lúc, khi nhân viên bảo thu hồi, gỡ, xoá tin em gửi nhầm. group: tên nhóm (gần đúng cũng được), bỏ trống là nhóm đang nói; text: vài chữ trong tin đó, bỏ trống là lần gửi gần nhất của em trong nhóm. Chỉ thu hồi được tin của chính em.",
    en: "Takes back what I sent in a Zalo group, the words and the pictures sent with them, when staff ask me to unsend or remove it. group: its name (roughly is fine), empty for this group; text: some words of that message, empty for the last thing I sent there. Only my own messages.",
  },
  examples: [{ vi: "thu hồi tin em vừa gửi trong nhóm B1.7 Minh đi", en: "unsend what you just sent in the B1.7 Minh group" }, { vi: "gỡ mấy ảnh chấm sai đó xuống giúp cô", en: "take those wrongly marked pictures down" }],
  args: z.object({ group: z.string().max(150).optional(), classId: zSaidClass.optional(), text: z.string().max(200).optional(), nonce }),
  permission: [...READERS],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `Thu hồi tin đã gửi trong nhóm ${a.group ?? "này"}`,
  describeEn: (a) => `Take back what was sent in ${a.group ?? "this group"}`,
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const r = actx.requester;
    const { open, near } = groupsFor(ctx, r, a.classId, a.group);
    const fit = a.group === undefined ? open.filter((g) => r.kind === "person" && g.zaloId === r.threadId) : near;
    const g = fit[0];
    if (g === undefined || fit.length > 1) return { data: { ok: false, why: "chưa rõ tin ở nhóm nào", whichGroup: (fit.length > 0 ? fit : open).slice(0, 60).map(groupLine) } };
    const { oldMessages, unsend } = ctx.pack.channel;
    if (!oldMessages || !unsend) return say("Kênh này không thu hồi được tin.");
    let mine: IncomingEvent[];
    try {
      mine = (await oldMessages(g.zaloId)).messages.filter((m) => m.fromSelf === true).sort((x, y) => y.at.getTime() - x.at.getTime());
    } catch (err) {
      ctx.log.warn({ err: msgOf(err) }, "a group's messages not read, nothing taken back");
      return say(`Zalo chưa cho em đọc lại tin trong nhóm “${g.name}” nên chưa thu hồi được.`);
    }
    const words = foldVi(a.text ?? "").trim();
    const from = words === "" ? 0 : mine.findIndex((m) => foldVi(m.text ?? "").includes(words));
    const meant = mine[from];
    if (meant === undefined) return say(`Em không thấy tin nào của em${words === "" ? "" : " có những chữ đó"} trong nhóm “${g.name}”.`);
    const together = mine.filter((m) => Math.abs(m.at.getTime() - meant.at.getTime()) <= ONE_SENDING_MS).slice(0, MAX_UNSENT);
    let gone = 0;
    for (const m of together) {
      try {
        await unsend(m.ref);
        gone++;
      } catch (err) {
        ctx.log.warn({ err: msgOf(err) }, "a message not taken back");
      }
    }
    if (gone === 0) return say(`Zalo không cho thu hồi tin này nữa (thường là gửi lâu quá rồi). Tin vẫn còn trong nhóm “${g.name}”.`);
    return { data: { ok: true, group: g.name, takenBack: gone, ...(meant.text !== undefined && meant.text !== "" ? { text: meant.text.slice(0, 120) } : {}), ...(gone < together.length ? { stillThere: together.length - gone } : {}) } };
  },
});

export const connectors: AnyActionDef[] = [staffTool(classOpen), staffTool(studentOpen), staffTool(sheetOpen), staffTool(sheetEdit), staffTool(zaloOpen), staffTool(zaloUnsend)];
