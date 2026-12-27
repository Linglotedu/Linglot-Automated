import { foldVi, vnParts, type Bi } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import type { SessionRecord } from "../../src/domain/calendar.js";
import { addressOf } from "../../src/teachers.js";
import { DAY_MS, dayWord, ddmm, modeOf, ownKey, tell, type Ctx } from "./engine.js";

/**
 * The teacher writes the lesson's report in GV CHÍNH and the attendance in the lesson's date column of DANH SÁCH. The morning
 * after, Vinh looks and asks for what is missing in the teacher group. He only reads: nothing here writes a cell.
 */

const GV_TAB = "gv chinh";
const LIST_TAB = "danh sach";
const NAME_HEADERS = new Set(["ho ten", "ho va ten"]);

/** "21/12", "21/12/2026", "21-12" and "21.12.26" are the date with day `d` and month `m`; a longer number is not. */
const datePattern = (d: number, m: number): RegExp => new RegExp(`(?<![\\d/.-])0?${d}[/.-]0?${m}(?!\\d)`, "u");
const ANY_DATE = /^\s*\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2}(?:\d{2})?)?\s*$/u;

/** The lesson's date stands anywhere in the tab: files lay their reports out differently, and a wrong "missing" is worse than none. */
export function hasDate(rows: string[][], d: number, m: number): boolean {
  const re = datePattern(d, m);
  return rows.some((r) => r.some((c) => re.test(c)));
}

/**
 * The attendance of a day in DANH SÁCH: "there" when the day's column holds anything below its header, "missing" when it is empty or
 * the tab has columns for other days and none for this one, "unknown" when the tab does not keep attendance by date.
 */
export function attendanceOf(rows: string[][], d: number, m: number): "there" | "missing" | "unknown" {
  const headRow = Math.max(0, rows.findIndex((r) => r.some((c) => NAME_HEADERS.has(foldVi(c).trim()))));
  const head = rows[headRow] ?? [];
  const re = datePattern(d, m);
  const col = head.findIndex((c) => ANY_DATE.test(c) && re.test(c));
  if (col < 0) return head.some((c) => ANY_DATE.test(c)) ? "missing" : "unknown";
  return rows.slice(headRow + 1).some((r) => (r[col] ?? "").trim() !== "") ? "there" : "missing";
}

/** What the class's file lacks about a lesson. Throws when Google cannot be read; a tab that is not there is not judged. */
async function missingIn(ctx: Ctx, s: SessionRecord): Promise<Bi[]> {
  const p = vnParts(s.startAt);
  const gv = await ctx.pack.sheets.readTab(s.classId, GV_TAB);
  const list = await ctx.pack.sheets.readTab(s.classId, LIST_TAB);
  const out: Bi[] = [];
  if (gv !== undefined && !hasDate(gv.rows, p.d, p.m)) out.push({ vi: "báo cáo (tab GV CHÍNH)", en: "the report (tab GV CHÍNH)" });
  if (list !== undefined && attendanceOf(list.rows, p.d, p.m) === "missing") out.push({ vi: "điểm danh (tab DANH SÁCH)", en: "the attendance (tab DANH SÁCH)" });
  return out;
}

export const sheetComplete = async (ctx: Ctx, s: SessionRecord): Promise<boolean> => (await missingIn(ctx, s)).length === 0;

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
 * The morning check: every lesson of the day before `scheduledFor` that has a report on Zalo (one without is already being asked
 * for). A class with no sheet, or a sheet that cannot be read, gets one line in the digest and nothing else.
 */
export async function sheetCheck(ctx: Ctx, scheduledFor: Date): Promise<void> {
  if (modeOf(ctx) === "off") return;
  for (const s of ctx.pack.calendar.today(new Date(scheduledFor.getTime() - DAY_MS))) {
    const cls = ctx.pack.classes.get(s.classId);
    if (!ctx.pack.calendar.reportOf(s.id) || cls?.status !== "active") continue;
    if (cls.sheetId === undefined || cls.sheetId === "") {
      digestLine(ctx, s, {
        vi: `Lớp ${s.classId} chưa có liên kết bảng tính, nên Linglot không xem được GV đã ghi báo cáo và điểm danh chưa.`,
        en: `Class ${s.classId} has no spreadsheet link, so Linglot cannot see whether the GV wrote the report and the attendance.`,
      });
      continue;
    }
    let missing: Bi[];
    try {
      missing = await missingIn(ctx, s);
    } catch (err) {
      digestLine(ctx, s, {
        vi: `Linglot không đọc được bảng tính của lớp (${msgOf(err)}). Kiểm tra khóa GOOGLE_SA_JSON và bảng tính còn chia sẻ cho tài khoản của bot.`,
        en: `Linglot could not read the class's sheet (${msgOf(err)}). Check the GOOGLE_SA_JSON key and that the sheet is still shared with the bot's account.`,
      });
      continue;
    }
    try {
      ask(ctx, s, missing);
    } catch (err) {
      ctx.log.error({ sessionId: s.id, err: msgOf(err) }, "teacher-watch sheet check failed");
    }
  }
}

function ask(ctx: Ctx, s: SessionRecord, missing: Bi[]): void {
  if (missing.length === 0) return;
  const what: Bi = { vi: missing.map((x) => x.vi).join(" và "), en: missing.map((x) => x.en).join(" and ") };
  const date = ddmm(s.startAt);
  tell(ctx, {
    key: ownKey("sheet", s.classId, s.id),
    classId: s.classId,
    text: ctx.templates.both("watch-sheet", { ...addressOf(ctx, ctx.pack.people.askedOf(s.classId)), classId: s.classId, day: dayWord(s.startAt, ctx.clock.now()), missing: what }),
    task: { text: { vi: `điền ${what.vi} buổi ngày ${date} vào file lớp ${s.classId}`, en: `fill in ${what.en} of ${date} in class ${s.classId}'s file` } },
  });
}
