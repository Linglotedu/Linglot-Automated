import { z } from "zod";
import { biMessage, biText, defineAction, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { doneByPerson, FEATURE_ID, renderTable, rowsOf, TABLE_ACTION, tableKey, tableWindow, type Ctx, type Table } from "./engine.js";
import type { FridayProgressSettings } from "./settings.js";

const ISO_WEEK = /^\d{4}-W\d{2}$/u;
const zMark = z.enum(["done", "missing", "excused", "unsure"]);
const tableArgs = z.object({
  classId: zClassId,
  isoWeek: z.string().regex(ISO_WEEK),
  /** The class's GV when the table was made: the person who approves it in confirm. */
  gvId: z.string().min(1).optional(),
  columns: z.array(z.object({ assignmentId: z.string().min(1), vi: z.string().min(1).max(200), en: z.string().min(1).max(200) })).min(1).max(20),
  rows: z.array(z.object({ studentId: z.string().min(1), name: z.string().min(1).max(200), marks: z.array(zMark).max(20) })).min(1).max(80),
});
type TableArgs = z.infer<typeof tableArgs>;

const TOO_LATE: Bi = {
  vi: "Đã quá giờ đăng bảng tiến độ nên {{me}} không đăng nữa (đăng muộn không còn ích gì).",
  en: "The time for the progress table has passed, so I am not posting it (a late table helps nobody).",
};
const BY_PERSON: Bi = {
  vi: "Một người trong ban của lớp đã tự đăng bảng tiến độ trong nhóm chính nên {{me}} không đăng nữa.",
  en: "A staff member of the class already posted the progress table in the main group, so I am not posting it.",
};
const NOT_NEEDED: Bi = { vi: "Lớp không còn hoạt động nên {{me}} không đăng bảng tiến độ.", en: "The class is no longer active, so I am not posting the progress table." };
const SENT: Bi = { vi: "Đã đăng bảng tiến độ vào nhóm chính của lớp.", en: "The progress table was posted in the class's main group." };

/**
 * `progress.fridayTable`: the Friday post (Quy trình trợ giảng 4, Điều 14.1). The marks are read again when it runs (an
 * approval may come later), for the approved columns and students only, so a table never shows ❌ for work received while
 * it waited. Nothing is posted after the window, when a person posted a table first, or to a class without exactly one
 * main group.
 */
export function tableRun(actx: ActionCtx, a: TableArgs): Promise<ActionResult> {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("progress.fridayTable needs its feature context");
  const cls = ctx.pack.classes.get(a.classId);
  if (!cls || cls.status !== "active") return Promise.resolve(biMessage(NOT_NEEDED));
  const set = ctx.settings.get<FridayProgressSettings>(a.classId);
  const { until } = tableWindow(set, a.isoWeek);
  if (ctx.clock.now().getTime() >= until.getTime()) return Promise.resolve(biMessage(TOO_LATE));
  const key = tableKey(a.classId, a.isoWeek);
  if (doneByPerson(ctx, key)) return Promise.resolve(biMessage(BY_PERSON));
  const main = ctx.pack.classes.mainGroupOf(a.classId);
  if (!main.ok) return Promise.resolve(biMessage(main.reason));
  const rows = rowsOf(ctx, a.classId, a.isoWeek, a.columns, a.rows.map((r) => r.studentId));
  if (rows.length === 0) return Promise.resolve(biMessage(NOT_NEEDED));
  const b = renderTable(ctx.templates, a.classId, a.isoWeek, { columns: a.columns, rows });
  // Due before the window closes: a post still queued after it (quiet hours, "dừng gửi", an outage) is dropped by `send.late`.
  actx.send({ threadId: main.groupId, threadKind: "group", ...biText(b) }, { priority: 0, idempotencyKey: `${FEATURE_ID}:${key}`, deadline: until, cleared: "friday-table" });
  return Promise.resolve(biMessage(SENT));
}

/** What the GV approves: the table as it will read, in the class group. */
function approvalText(a: TableArgs, templates: Parameters<typeof renderTable>[0]): Bi {
  const t: Table = { columns: a.columns, rows: a.rows };
  const table = renderTable(templates, a.classId, a.isoWeek, t);
  return {
    vi: `Đăng bảng tiến độ nộp bài tuần này (không có điểm) vào nhóm chính lớp ${a.classId}?\n\n${table.vi}`,
    en: `Post this week's homework progress table (no scores) in ${a.classId}'s main group?\n\n${table.en}`,
  };
}

/**
 * Started only by the tick (permission `scheduler`). In shadow the post is a draft; in confirm the class's GV approves it
 * first, by direct message (Quy trình trợ giảng 4 makes it the TA's post; the GV checks what the bot posts as TA); in auto it goes out. The
 * feature never runs above confirm until F-13 is answered (`maxMode`).
 */
export const tableAction = defineAction({
  id: TABLE_ACTION,
  feature: FEATURE_ID,
  args: tableArgs,
  permission: ["scheduler"],
  internal: true,
  scope: (a) => a.classId,
  // The GV by direct message; a class with no GV on record is decided by the management in the control room.
  approver: (a) => (a.gvId !== undefined ? { zaloIds: [a.gvId] } : { role: "bql" }),
  idempotencyKey: (a) => `${a.classId}:${a.isoWeek}`,
  describeVi: (a, view) => approvalText(a, view.templates).vi,
  describeEn: (a, view) => approvalText(a, view.templates).en,
  run: tableRun,
});

export const fridayProgressActions: AnyActionDef[] = [tableAction];
