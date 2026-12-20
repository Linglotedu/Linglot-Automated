import { z } from "zod";
import { biMessage, biText, defineAction, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { drawTable, loadTable, spanOf } from "../../src/stats.js";
import { doneByPerson, FEATURE_ID, TABLE_ACTION, tableDone, tableKey, tableWindow, type Ctx } from "./engine.js";
import type { FridayProgressSettings } from "./settings.js";

const tableArgs = z.object({ classId: zClassId, isoWeek: z.string().regex(/^\d{4}-W\d{2}$/u) });
type TableArgs = z.infer<typeof tableArgs>;

const TOO_LATE: Bi = {
  vi: "Đã quá giờ đăng bảng thống kê tạm thời nên {{me}} không đăng nữa ạ.",
  en: "The time for the provisional table has passed, so I am not posting it.",
};
const BY_PERSON: Bi = { vi: "Thầy cô của lớp đã đăng bảng thống kê trên nhóm chính rồi nên {{me}} không đăng nữa ạ.", en: "The class's teachers already posted a table in the main group, so I am not posting one." };
const NOT_NEEDED: Bi = { vi: "Tuần này lớp không có bài nào để thống kê nên {{me}} không đăng bảng ạ.", en: "The class has no homework to show this week, so I am not posting a table." };
const SENT: Bi = { vi: "{{Me}} đăng bảng thống kê tạm thời lên nhóm chính rồi ạ.", en: "I posted the provisional table in the main group." };

/**
 * `progress.fridayTable`: the provisional table (BS-1 §10), drawn from what is known at that moment: results so far, "Chưa nộp"
 * for what was due and is surely not in, blanks for the rest. Nothing after the window, when a person posted a table first, or
 * to a class without exactly one main group. Each child's own list follows once the table has really gone out.
 */
async function tableRun(actx: ActionCtx, a: TableArgs): Promise<ActionResult> {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("progress.fridayTable needs its feature context");
  const cls = ctx.pack.classes.get(a.classId);
  if (!cls || cls.status !== "active") return biMessage(NOT_NEEDED);
  const set = ctx.settings.get<FridayProgressSettings>(a.classId);
  const { until } = tableWindow(set, a.isoWeek);
  if (ctx.clock.now().getTime() >= until.getTime()) return biMessage(TOO_LATE);
  const key = tableKey(a.classId, a.isoWeek);
  if (doneByPerson(ctx, key)) return biMessage(BY_PERSON);
  const main = ctx.pack.classes.mainGroupOf(a.classId);
  if (!main.ok) return biMessage(main.reason);
  const table = await loadTable(ctx, a.classId, a.isoWeek, { final: false, kinds: set.kinds });
  if (!table) {
    tableDone(ctx, a.classId, a.isoWeek);
    return biMessage(NOT_NEEDED);
  }
  const span = spanOf(a.isoWeek);
  const image = await drawTable(ctx, table, {
    classId: a.classId, week: a.isoWeek, name: "tam-thoi",
    title: `Thống kê tạm thời lớp ${a.classId}`, subtitle: `Tuần ${span.from} - ${span.to}. Ô trống: chưa có kết quả.`,
  });
  // Still queued when the window closes (quiet hours, "dừng gửi", an outage): dropped by `send.late`.
  actx.send(
    { threadId: main.groupId, threadKind: "group", ...biText(ctx.templates.both("table", { classId: a.classId, ...span })), images: [image] },
    { priority: 0, idempotencyKey: `${FEATURE_ID}:${key}`, deadline: until, cleared: "friday-table" },
  );
  return biMessage(SENT);
}

/**
 * Started only by the tick. The Friday table needs no approval (BS-1 §4, §10): in auto it goes out by itself, in shadow it is a
 * draft. In confirm the management is asked first.
 */
export const tableAction = defineAction({
  id: TABLE_ACTION,
  feature: FEATURE_ID,
  args: tableArgs,
  permission: ["scheduler"],
  internal: true,
  scope: (a) => a.classId,
  approver: () => ({ role: "bql" }),
  idempotencyKey: (a) => `${a.classId}:${a.isoWeek}`,
  describeVi: (a) => `Đăng bảng thống kê tạm thời tuần ${spanOf(a.isoWeek).from} - ${spanOf(a.isoWeek).to} lên nhóm chính lớp ${a.classId} được không ạ? Bảng lấy kết quả {{me}} có lúc đăng.`,
  describeEn: (a) => `May I post the provisional table for ${spanOf(a.isoWeek).from} - ${spanOf(a.isoWeek).to} in ${a.classId}'s main group? It shows the results I have when it goes out.`,
  run: tableRun,
});

export const fridayProgressActions: AnyActionDef[] = [tableAction];
