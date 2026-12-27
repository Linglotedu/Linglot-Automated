import { biText, type Bi } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { addDays } from "../../src/domain/calendar.js";
import { claimDay, FEATURE_ID, ledgerOf, type Ctx } from "./engine.js";
import { lengthOf } from "./exams.js";
import type { TestCyclesSettings } from "./settings.js";

/*
 * The fees of the next course: from the last session but one, or the one they said, the management is reminded every five days until it
 * says they are in: in the operations group, or the one of them it named, alone. Nothing about fees is written to a family or a teacher.
 */

type Row = { class_id: string; cycle: number; first_on: string; last_on: string; done_at: string | null; done_by: string | null };

/** The newest course of the class whose fees were reminded about. */
const latest = (ctx: Ctx, classId: string): Row | undefined =>
  ctx.db.prepare("SELECT * FROM f_test_cycles_fees WHERE class_id = ? ORDER BY cycle DESC LIMIT 1").get(classId) as Row | undefined;

/** The session of the course that was held last or is held today. */
function reached(ctx: Ctx, classId: string, cycle: number, today: string): number {
  const r = ctx.db
    .prepare("SELECT MAX(n) AS n FROM p_linglot_sessions WHERE class_id = ? AND cycle = ? AND date <= ? AND status IN ('planned', 'held')")
    .get(classId, cycle, today) as { n: number | null } | undefined;
  return r?.n ?? 0;
}

const feesFrom = (ctx: Ctx, classId: string): number => {
  const { feesAt } = ctx.settings.get<TestCyclesSettings>(classId);
  const length = lengthOf(ctx, classId);
  return feesAt >= 1 && feesAt <= length ? feesAt : Math.max(1, length - 1);
};

type Due = { classId: string; cycle: number; n: number; length: number; first: boolean };

/** Whether the class's fees are to be reminded about today. A new course starts afresh: an older one is not reminded about beside it. */
function dueOf(ctx: Ctx, classId: string, today: string): Due | undefined {
  const cycle = ctx.pack.tests.currentCycle(classId);
  if (cycle === undefined) return undefined;
  const row = latest(ctx, classId);
  const length = lengthOf(ctx, classId);
  const n = reached(ctx, classId, cycle, today);
  if (n >= feesFrom(ctx, classId) && (row === undefined || row.cycle < cycle)) return { classId, cycle, n, length, first: true };
  if (row === undefined || row.done_at !== null) return undefined;
  const every = ctx.settings.get<TestCyclesSettings>(classId).feesEveryDays;
  return today >= addDays(row.last_on, every) ? { classId, cycle: row.cycle, n, length, first: false } : undefined;
}

/** Once a minute in the daytime, for the classes whose hour it is: those due today, together in one message. */
export function feesTick(ctx: Ctx, classIds: string[], today: string): void {
  const due = classIds.flatMap((id) => dueOf(ctx, id, today) ?? []).filter((d) => claimDay(ctx, feeKey(d, today), today, ctx.settings.get<TestCyclesSettings>(d.classId).askAt));
  if (due.length === 0) return;
  // Whoever no longer belongs to the management hears nothing about money.
  const whose = (d: Due): string => {
    const id = ctx.settings.get<TestCyclesSettings>(d.classId).feesTo;
    return ctx.pack.notebook.isManagement(id) ? id : "";
  };
  for (const to of new Set(due.map(whose))) remind(ctx, due.filter((d) => whose(d) === to), to, today);
}

/** `to`: one of the management, or "" for the operations group. */
function remind(ctx: Ctx, due: Due[], to: string, today: string): void {
  const ledger = ledgerOf(ctx);
  try {
    const items: Bi[] = due.map((d) =>
      d.first
        ? { vi: `lớp ${d.classId} (tới buổi ${d.n}/${d.length} rồi)`, en: `${d.classId} (session ${d.n} of ${d.length})` }
        : { vi: `lớp ${d.classId} ({{me}} chưa thấy báo thu xong)`, en: `${d.classId} (not reported as collected yet)` },
    );
    const one = due.length === 1;
    const text = ctx.templates.both("fees", { one, many: !one, items, classId: (due[0] as Due).classId, ...(to === "" ? { call: "Cô Hà", you: "cô" } : { call: "{{You}}", you: "{{you}}" }) });
    const key = `${FEATURE_ID}:${feeKey(due[0] as Due, today)}`;
    if (to !== "") ctx.send({ threadId: to, threadKind: "user", ...biText(text) }, { idempotencyKey: key });
    else ctx.pack.askOperations({ key, feature: FEATURE_ID, text, ...(one ? { classId: (due[0] as Due).classId } : {}) });
    for (const d of due) {
      ctx.db
        .prepare("INSERT INTO f_test_cycles_fees (class_id, cycle, first_on, last_on) VALUES (?, ?, ?, ?) ON CONFLICT (class_id, cycle) DO UPDATE SET last_on = excluded.last_on")
        .run(d.classId, d.cycle, today, today);
      ledger.finish(feeKey(d, today), "done");
    }
  } catch (err) {
    for (const d of due) ledger.finish(feeKey(d, today), "failed", msgOf(err));
    throw err;
  }
}

const feeKey = (d: Due, today: string): string => `fees:${d.classId}:${d.cycle}:${today}`;

/** The classes whose fees are still being reminded about. */
export const feesOpen = (ctx: Ctx): string[] =>
  ctx.pack.classes.list({ status: "active" }).map((c) => c.id).filter((id) => {
    const r = latest(ctx, id);
    return r !== undefined && r.done_at === null;
  });

/** "B1.9 đã thu xong": no more reminders for this course. Said twice it changes nothing. */
export function feesCollected(ctx: Ctx, classId: string, by: string): { done: boolean; text: Bi } {
  const r = latest(ctx, classId);
  if (r === undefined || (r.done_at !== null && r.cycle !== ctx.pack.tests.currentCycle(classId))) {
    const n = feesFrom(ctx, classId);
    return { done: false, text: { vi: `Dạ lớp ${classId} chưa tới buổi ${n} nên {{me}} chưa nhắc thu đợt tiếp theo ạ. Tới lúc đó {{me}} mới nhắc.`, en: `${classId} has not reached session ${n}, so I have not started to remind about its next fees. I will then.` } };
  }
  if (r.done_at === null) ctx.db.prepare("UPDATE f_test_cycles_fees SET done_at = ?, done_by = ? WHERE class_id = ? AND cycle = ?").run(ctx.clock.now().toISOString(), by, classId, r.cycle);
  return { done: true, text: { vi: `Dạ {{me}} ghi lớp ${classId} thu xong rồi, {{me}} không nhắc nữa ạ.`, en: `Noted: the fees of ${classId} are in. I will not remind about them again.` } };
}
