import { z } from "zod";
import { biMessage, biText, foldVi, vnParts, type ActionCtx, type ActionResult, type Bi, type TemplatesPort } from "@linglot/core";
import type { SessionRecord, SessionReport } from "../../src/domain/calendar.js";
import { DEFAULT_THRESHOLDS, matchStudent } from "../../src/matching.js";
import { ROW_MARK, type WriteOutcome } from "../../src/sheets/class-sheets.js";
import { ddmm, FEATURE_ID, modeOf, msgOf, type Ctx } from "./engine.js";

/**
 * GV-7 is the GV's own step (Quy trình giáo viên 7): the GV writes the lesson's block in GV CHÍNH and the attendance in
 * the lesson's date column of DANH SÁCH. Each morning the bot checks the lessons of the day before that have a report,
 * and when something is missing offers the GV to fill it from the report; it writes only after the GV's "ok", only into
 * a column that exists, and never a second block (feature design §3.5, decision 12).
 */

export const FILL_ACTION = "watch.fillSheet";
const GV_TAB = "gv chinh";
const LIST_TAB = "danh sach";
const DAY_MS = 86_400_000;
const NAME_HEADERS = new Set(["ho ten", "ho va ten"]);

/** What the GV is asked to approve, computed by the morning check. The approval text and the run read only this. */
const planSchema = z.object({
  /** The lesson number, "?" when the calendar has none. */
  n: z.string(),
  /** The lesson's date, dd/mm. */
  date: z.string(),
  /** What is missing from the sheet, in both languages. */
  missing: z.array(z.object({ vi: z.string(), en: z.string() })),
  /** The GV CHÍNH block to append (absent when the block is there, or the tab is missing). */
  block: z.object({ header: z.string(), rows: z.array(z.array(z.string())) }).optional(),
  /** The attendance to write into the existing date column of DANH SÁCH (absent when it cannot be written). */
  column: z.object({ header: z.string(), tab: z.string(), values: z.array(z.object({ name: z.string(), value: z.enum(["ok", "no"]), row: z.number().int().positive().optional() })) }).optional(),
  /** Why something is not offered (no column, no class list, no tab), in both languages. */
  notes: z.array(z.object({ vi: z.string(), en: z.string() })),
  /** Absentees named in the report that match no student of the class: named to the GV, never written. */
  unmatched: z.array(z.string()),
});

export const fillSheetArgs = z.object({ classId: z.string().min(1), sessionId: z.string().min(1), gvId: z.string().min(1), plan: planSchema });
export type FillSheetArgs = z.infer<typeof fillSheetArgs>;
export type SheetPlan = z.infer<typeof planSchema>;

const pad = (n: number): string => String(n).padStart(2, "0");

/** "21/12", "21/12/2026", "21-12" and "21.12.26" are the date with day `d` and month `m`; a longer number is not. */
const datePattern = (d: number, m: number): RegExp => new RegExp(`(?<!\\d)0?${d}[/.-]0?${m}(?![\\d])`, "u");
const isDateCell = (cell: string, d: number, m: number): boolean => new RegExp(`^\\s*0?${d}[/.-]0?${m}(?:[/.-]\\d{2}(?:\\d{2})?)?\\s*$`, "u").test(cell);

/** A block of GV CHÍNH for the lesson: a cell of column A holding the lesson's date. */
export function hasDateBlock(rows: string[][], d: number, m: number): boolean {
  const re = datePattern(d, m);
  return rows.some((r) => re.test(r[0] ?? ""));
}

/**
 * The lesson's date column of DANH SÁCH: in the header row (the row with "Họ tên", else the first row), the cell that is
 * the date; `filled` when a cell below it holds anything.
 */
export function dateColumn(rows: string[][], d: number, m: number): { header: string; filled: boolean } | undefined {
  let headRow = rows.findIndex((r) => r.some((c) => NAME_HEADERS.has(foldVi(c).trim())));
  if (headRow < 0) headRow = 0;
  const head = rows[headRow] ?? [];
  const col = head.findIndex((c) => isDateCell(c, d, m));
  if (col < 0) return undefined;
  return { header: head[col] as string, filled: rows.slice(headRow + 1).some((r) => (r[col] ?? "").trim() !== "") };
}

/** The GV CHÍNH block built from the parsed report: the five sections, the absentees and the ratings, each as label | value. */
export function blockFromReport(s: SessionRecord, r: SessionReport): { header: string; rows: string[][] } {
  const p = vnParts(s.startAt);
  const date = `${pad(p.d)}/${pad(p.m)}/${p.y}`;
  const header = s.n === undefined ? `BÁO CÁO BUỔI HỌC – ${date}` : `BÁO CÁO BUỔI ${s.n} – ${date}`;
  const f = r.fields as { headcount?: { present: number; total: number }; content?: string; homework?: string; passcode?: string; nextLesson?: string };
  const rows: string[][] = [];
  if (f.headcount) rows.push(["Sĩ số", `${f.headcount.present}/${f.headcount.total}`]);
  if (r.absentees.length > 0) rows.push(["Vắng", r.absentees.join(", ")]);
  if (f.content) rows.push(["Nội dung", f.content]);
  if (f.homework) rows.push(["Bài tập", f.homework]);
  if (r.recordingUrl) rows.push(["Link record", f.passcode ? `${r.recordingUrl} Passcode: ${f.passcode}` : r.recordingUrl]);
  if (f.nextLesson) rows.push(["Buổi sau", f.nextLesson]);
  for (const x of r.ratings) rows.push([x.name, [x.stars === undefined ? "" : "⭐".repeat(x.stars), x.comment ?? ""].filter((v) => v !== "").join(" ")]);
  return { header, rows };
}

type Attendance = { values: { name: string; value: "ok" | "no"; row?: number }[]; unmatched: string[]; refused?: Bi };

/**
 * The class's students with "ok", and "no" for each one an absentee of the report surely names. A whole column is written
 * only when every absentee was matched and the report's headcount agrees: an "ok" for a child who was absent is worse
 * than an empty cell. Two students whose names read the same are never told apart by name, so the column is refused then.
 * Each value carries the student's sheet row, so it lands on that row and not on whoever else has the name.
 */
function attendance(ctx: Ctx, classId: string, absentees: string[], headcount: { present: number; total: number } | undefined): Attendance {
  const students = ctx.pack.students.list(classId);
  const roster = students.map((x) => ({ id: x.id, name: x.name }));
  const absent = new Set<string>();
  const unmatched: string[] = [];
  for (const name of absentees) {
    const m = matchStudent(name, roster, DEFAULT_THRESHOLDS);
    // A "no" for the wrong child is worse than none: only a sure match is written.
    if (m.id !== undefined && m.score >= DEFAULT_THRESHOLDS.apply) absent.add(m.id);
    else unmatched.push(name);
  }
  const values = students.map((x) => ({ name: x.name, value: absent.has(x.id) ? ("no" as const) : ("ok" as const), ...(x.row !== null ? { row: x.row } : {}) }));
  const folded = students.map((x) => foldVi(x.name).replace(/\s+/gu, " ").trim());
  const twins = [...new Set(folded.filter((n, i) => folded.indexOf(n) !== i))];
  if (twins.length > 0) {
    const names = students.filter((_, i) => twins.includes(folded[i] as string)).map((x) => x.name).join(", ");
    return { values, unmatched, refused: { vi: `Lớp có học sinh trùng tên (${names}), nên {{me}} không điền cột điểm danh; {{you}} điền tay giúp nhé.`, en: `The class has students with the same name (${names}), so I am not filling in the attendance column; please fill it in by hand.` } };
  }
  if (unmatched.length > 0) {
    return { values, unmatched, refused: { vi: `Có tên vắng {{me}} chưa nhận ra, nên {{me}} không điền cột điểm danh (để không ghi “có mặt” cho bạn vắng); {{you}} điền tay giúp nhé.`, en: `Some absentees could not be matched, so I am not filling in the attendance column (so no absent child is marked present); please fill it in by hand.` } };
  }
  if (headcount !== undefined && (headcount.present !== students.length - absent.size || headcount.total !== students.length)) {
    return {
      values,
      unmatched,
      refused: {
        vi: `Sĩ số trong báo cáo (${headcount.present}/${headcount.total}) không khớp danh sách lớp (${students.length - absent.size}/${students.length}), nên {{me}} không điền cột điểm danh; {{you}} điền tay giúp nhé.`,
        en: `The report's headcount (${headcount.present}/${headcount.total}) does not match the class list (${students.length - absent.size}/${students.length}), so I am not filling in the attendance column; please fill it in by hand.`,
      },
    };
  }
  return { values, unmatched };
}

/** Reads the two tabs and works out what is missing and what the bot can offer; "complete" when nothing is missing. */
export async function planFor(ctx: Ctx, s: SessionRecord, r: SessionReport): Promise<SheetPlan | "complete"> {
  const p = vnParts(s.startAt);
  const date = ddmm(s.startAt);
  const gvTab = await ctx.pack.sheets.readTab(s.classId, GV_TAB);
  const listTab = await ctx.pack.sheets.readTab(s.classId, LIST_TAB);
  const blockThere = gvTab !== undefined && hasDateBlock(gvTab.rows, p.d, p.m);
  const col = listTab === undefined ? undefined : dateColumn(listTab.rows, p.d, p.m);
  if (blockThere && col?.filled === true) return "complete";

  const plan: SheetPlan = { n: s.n === undefined ? "?" : String(s.n), date, missing: [], notes: [], unmatched: [] };
  if (!blockThere) {
    plan.missing.push({ vi: `Khối báo cáo buổi ${date} trong tab GV CHÍNH`, en: `The report block of ${date} in the GV CHÍNH tab` });
    if (gvTab === undefined) plan.notes.push({ vi: "Bảng tính không có tab GV CHÍNH, nên Linglot không ghi được báo cáo.", en: "The sheet has no GV CHÍNH tab, so Linglot cannot write the report." });
    else plan.block = blockFromReport(s, r);
  }
  if (col?.filled !== true) {
    const tab = listTab?.title ?? "DANH SÁCH";
    plan.missing.push({ vi: `Điểm danh buổi ${date} trong tab ${tab}`, en: `The attendance of ${date} in the ${tab} tab` });
    if (listTab === undefined) {
      plan.notes.push({ vi: "Bảng tính không có tab DANH SÁCH, nên Linglot không điền được điểm danh.", en: "The sheet has no DANH SÁCH tab, so Linglot cannot fill in the attendance." });
    } else if (col === undefined) {
      plan.notes.push({
        vi: `Tab ${tab} chưa có cột ${date}. Linglot không tự tạo cột: thầy/cô thêm cột ${date} rồi điền điểm danh giúp nhé.`,
        en: `The ${tab} tab has no column ${date} yet. Linglot never creates a column: please add the column ${date} and fill in the attendance.`,
      });
    } else {
      const a = attendance(ctx, s.classId, r.absentees, (r.fields as { headcount?: { present: number; total: number } }).headcount);
      if (a.values.length === 0) {
        plan.notes.push({ vi: `Linglot chưa có danh sách học sinh của lớp ${s.classId}, nên chưa điền được điểm danh.`, en: `Linglot has no student list for class ${s.classId} yet, so it cannot fill in the attendance.` });
      } else if (a.refused) {
        plan.notes.push(a.refused);
        plan.unmatched = a.unmatched;
      } else {
        plan.column = { header: col.header, tab: listTab.title, values: a.values };
        plan.unmatched = a.unmatched;
      }
    }
  }
  return plan;
}

/** The offer's template data: what is missing, exactly what will be written, and what will not. */
function offerData(classId: string, plan: SheetPlan): Record<string, unknown> {
  const writes: Bi[] = [];
  if (plan.block) {
    const lines = [plan.block.header, ...plan.block.rows.map((r) => r.join(" | "))].join("\n   ");
    writes.push({ vi: `Thêm khối mới ở cuối tab GV CHÍNH:\n   ${lines}`, en: `A new block at the end of the GV CHÍNH tab:\n   ${lines}` });
  }
  if (plan.column) {
    const values = plan.column.values.map((v) => `${v.name}: ${v.value}`).join("; ");
    writes.push({ vi: `Cột ${plan.column.header} của tab ${plan.column.tab} (điểm danh, chỉ ô còn trống): ${values}`, en: `Column ${plan.column.header} of the ${plan.column.tab} tab (attendance, empty cells only): ${values}` });
  }
  const notes: Bi[] = [...plan.notes];
  if (plan.unmatched.length > 0) {
    const names = plan.unmatched.join(", ");
    notes.push({ vi: `Tên vắng trong báo cáo không khớp học sinh nào của lớp, Linglot không ghi: ${names}`, en: `Absentees in the report that match no student of the class, not written: ${names}` });
  }
  const ask = writes.length > 0;
  return { classId, n: plan.n, date: plan.date, missing: plan.missing, writes, notes, ask, manual: !ask };
}

export const offerOf = (templates: TemplatesPort, classId: string, plan: SheetPlan): Bi => templates.both("watch-sheet-offer", offerData(classId, plan));

const offerKey = (classId: string, sessionId: string): string => `${FEATURE_ID}:sheet-offer:${classId}:${sessionId}`;

/** One line for the morning digest when a lesson's sheet could not be checked (info alerts go to the digest only). */
function digestLine(ctx: Ctx, s: SessionRecord, why: Bi): void {
  const date = ddmm(s.startAt);
  ctx.pack.alert({
    level: "info",
    key: `sheet-check:${s.classId}:${s.date}`,
    titleVi: `Chưa kiểm tra được bảng tính lớp ${s.classId} (buổi ${date})`,
    detailVi: why.vi,
    titleEn: `The sheet of class ${s.classId} could not be checked (lesson of ${date})`,
    detailEn: why.en,
  });
}

/**
 * The morning check: every lesson of the day before `scheduledFor` that has a report. A class with no sheet, or a sheet
 * that cannot be read, gets one line in the digest and nothing else. A complete sheet gets nothing. Otherwise the GV gets
 * the offer: an approval through `watch.fillSheet` when there is something to write, a plain message when there is not.
 */
export async function sheetCheck(ctx: Ctx, scheduledFor: Date): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const yesterday = new Date(scheduledFor.getTime() - DAY_MS);
  for (const s of ctx.pack.calendar.today(yesterday)) {
    const report = ctx.pack.calendar.reportOf(s.id);
    if (!report) continue;
    const cls = ctx.pack.classes.get(s.classId);
    if (!cls || cls.status !== "active") continue;
    try {
      await checkSession(ctx, s, report);
    } catch (err) {
      ctx.log.error({ sessionId: s.id, err: msgOf(err) }, "teacher-watch sheet check failed");
    }
  }
}

async function checkSession(ctx: Ctx, s: SessionRecord, report: SessionReport): Promise<void> {
  const sheetId = ctx.pack.classes.get(s.classId)?.sheetId;
  if (sheetId === undefined || sheetId === "") {
    digestLine(ctx, s, {
      vi: `Lớp ${s.classId} chưa có liên kết bảng tính, nên Linglot không xem được GV đã ghi báo cáo và điểm danh chưa.`,
      en: `Class ${s.classId} has no spreadsheet link, so Linglot cannot see whether the GV wrote the report and the attendance.`,
    });
    return;
  }
  const gv = ctx.pack.people.gvOf(s.classId);
  if (gv === undefined) {
    ctx.log.warn({ sessionId: s.id }, "sheet check: the class has no GV to ask");
    return;
  }
  let plan: SheetPlan | "complete";
  try {
    plan = await planFor(ctx, s, report);
  } catch (err) {
    digestLine(ctx, s, {
      vi: `Linglot không đọc được bảng tính của lớp (${msgOf(err)}). Kiểm tra khóa GOOGLE_SA_JSON và bảng tính còn chia sẻ cho tài khoản của bot.`,
      en: `Linglot could not read the class's sheet (${msgOf(err)}). Check the GOOGLE_SA_JSON key and that the sheet is still shared with the bot's account.`,
    });
    return;
  }
  if (plan === "complete") return;
  if (!plan.block && !plan.column) {
    // Nothing the bot may write (no column, no list): tell the GV what is missing, no approval to answer.
    const b = offerOf(ctx.templates, s.classId, plan);
    ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: offerKey(s.classId, s.id), priority: 2 });
    return;
  }
  const out = await ctx.pack.run({
    action: FILL_ACTION,
    args: { classId: s.classId, sessionId: s.id, gvId: gv, plan },
    requester: { kind: "scheduler" },
    reason: `sheet check of lesson ${s.id}`,
  });
  if (out.status !== "awaiting_confirmation" && out.status !== "done" && out.status !== "duplicate") {
    ctx.log.warn({ sessionId: s.id, status: out.status, message: out.messageEn }, "sheet check: the offer to the GV did not start");
  }
}

/** What one write did, for the reply to the GV. */
function outcomeLine(what: Bi, o: WriteOutcome): Bi[] {
  const lines: Bi[] = [];
  if (o.state === "done") lines.push({ vi: `Đã ghi ${what.vi}.`, en: `Wrote ${what.en}.` });
  else if (o.state === "queued") lines.push({ vi: `Chưa ghi được ${what.vi} vì Google chưa trả lời; Linglot sẽ tự thử lại.`, en: `Could not write ${what.en} yet because Google did not answer; Linglot will try again.` });
  else lines.push({ vi: `Không ghi ${what.vi}: ${o.reasonVi ?? ""}`, en: `Did not write ${what.en}: ${o.reasonEn ?? ""}` });
  for (const c of o.personChanged ?? []) {
    lines.push({ vi: `Ô ${c.cell} đã có “${c.person}” do người ghi, Linglot giữ nguyên.`, en: `Cell ${c.cell} already holds “${c.person}” written by a person; Linglot kept it.` });
  }
  if (o.missingRows && o.missingRows.length > 0) {
    const names = o.missingRows.join(", ");
    lines.push({ vi: `Không thấy dòng của: ${names}, nên chưa ghi cho các em này.`, en: `No row found for: ${names}, so nothing was written for them.` });
  }
  return lines;
}

/**
 * `watch.fillSheet`: in shadow, only the offer as a draft (the GV is never asked, the sheet is never touched). After the
 * GV's "ok": the block is appended unless a block of the lesson's date is there by now, and the attendance goes into the
 * existing date column (empty cells only). The GV gets one reply naming what was written, kept and left out.
 */
export async function fillSheet(actx: ActionCtx, a: FillSheetArgs): Promise<ActionResult> {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("watch.fillSheet needs its feature context");
  if (actx.mode === "shadow") {
    const b = offerOf(ctx.templates, a.classId, a.plan);
    actx.send({ threadId: a.gvId, threadKind: "user", ...biText(b) }, { priority: 2, idempotencyKey: offerKey(a.classId, a.sessionId) });
    return biMessage(b);
  }
  const s = ctx.pack.calendar.get(a.sessionId);
  const lines: Bi[] = [];
  const write = { feature: FEATURE_ID, mode: actx.mode };
  if (a.plan.block) {
    const what = { vi: `khối “${a.plan.block.header}” vào tab GV CHÍNH`, en: `the block “${a.plan.block.header}” into the GV CHÍNH tab` };
    let there: boolean | undefined;
    try {
      const tab = await ctx.pack.sheets.readTab(a.classId, GV_TAB);
      const p = s ? vnParts(s.startAt) : undefined;
      there = tab !== undefined && p !== undefined && hasDateBlock(tab.rows, p.d, p.m);
    } catch (err) {
      ctx.log.warn({ sessionId: a.sessionId, err: msgOf(err) }, "GV CHÍNH not readable before the append; nothing appended");
    }
    if (there === undefined) {
      lines.push({ vi: `Chưa ghi ${what.vi} vì Linglot không đọc được bảng tính; thầy/cô ghi tay giúp nhé.`, en: `Did not write ${what.en} because Linglot could not read the sheet; please write it by hand.` });
    } else if (there) {
      lines.push({ vi: `Không ghi ${what.vi}: tab GV CHÍNH đã có khối của buổi ${a.plan.date}.`, en: `Did not write ${what.en}: the GV CHÍNH tab already has a block for ${a.plan.date}.` });
    } else {
      lines.push(...outcomeLine(what, await ctx.pack.sheets.writeBlock(a.classId, { tab: GV_TAB, header: a.plan.block.header, rows: a.plan.block.rows }, write)));
    }
  }
  if (a.plan.column) {
    const what = { vi: `điểm danh vào cột ${a.plan.column.header} của tab ${a.plan.column.tab}`, en: `the attendance into column ${a.plan.column.header} of the ${a.plan.column.tab} tab` };
    // Keyed by the student's sheet row when known (the sheet checks the name is on that row), else by name.
    const values = Object.fromEntries(a.plan.column.values.map((v) => [v.row === undefined ? v.name : `${v.name}${ROW_MARK}${v.row}`, v.value]));
    lines.push(...outcomeLine(what, await ctx.pack.sheets.fillColumn(a.classId, LIST_TAB, a.plan.column.header, values, write)));
  }
  for (const n of a.plan.notes) lines.push(n);
  if (a.plan.unmatched.length > 0) {
    const names = a.plan.unmatched.join(", ");
    lines.push({ vi: `Tên vắng không khớp học sinh nào của lớp, Linglot không ghi: ${names}. Thầy/cô điền tay giúp nhé.`, en: `Absentees that match no student of the class, not written: ${names}. Please fill them in by hand.` });
  }
  const b = ctx.templates.both("watch-sheet-filled", { classId: a.classId, n: a.plan.n, date: a.plan.date, lines });
  actx.send({ threadId: a.gvId, threadKind: "user", ...biText(b) }, { priority: 1, idempotencyKey: `${FEATURE_ID}:sheet-filled:${a.classId}:${a.sessionId}` });
  return biMessage(b);
}
