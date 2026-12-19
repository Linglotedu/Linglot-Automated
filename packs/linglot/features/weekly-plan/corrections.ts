import { z } from "zod";
import { biText, foldVi, vnDate, vnParts, type Bi, type IncomingEvent } from "@linglot/core";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { planPostArgs, type PlanPostArgs } from "./args.js";
import { ddmmOf } from "./draft.js";
import { comingWeek, deadlineOf, FEATURE_ID, isAnswerToAsk, markAsked, modeOf, msgOf, NONE, POST_ACTION, roundOf, type Ctx, type Round, type Step } from "./engine.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import type { WeeklyPlanSettings } from "./settings.js";

export const EDIT_PROMPT = "plan-correct";

/** The first draft is round 1; the GV may correct it three times (rounds 2 to 4), then BQL is told. */
export const MAX_ROUNDS = 4;

/**
 * What the fast tier reads out of a GV's words: edits to the days of the draft. `day` is 1 = Thứ 2 … 7 = CN. `add` puts
 * `text` in `day`; `remove` takes out the task that contains `match`; `replace` swaps the task that contains `match` for
 * `text`; `move` takes the task that contains `match` to `day`.
 */
export const planEditSchema = z.object({
  edits: z.array(
    z.object({
      op: z.enum(["add", "remove", "replace", "move"]),
      day: z.number().int().min(1).max(7).optional(),
      match: z.string().optional(),
      text: z.string().optional(),
    }),
  ),
});
export type PlanEdit = z.infer<typeof planEditSchema>["edits"][number];

type Days = PlanPostArgs["plan"]["days"];

// --- applying an edit -----------------------------------------------------------------------------------------------------------

const DAY_NAMES: [RegExp, number][] = [
  [/^thu\s*([2-7])$/u, 0],
  [/^(?:cn|chu nhat|sun|sunday)$/u, 7],
  [/^(?:mon|monday)$/u, 1],
  [/^(?:tue|tues|tuesday)$/u, 2],
  [/^(?:wed|wednesday)$/u, 3],
  [/^(?:thu|thur|thurs|thursday)$/u, 4],
  [/^(?:fri|friday)$/u, 5],
  [/^(?:sat|saturday)$/u, 6],
];

/** "Thứ 5", "thu 5", "CN", "Thursday": the day of the week (1 = Monday … 7 = Sunday) a label names. */
export function dayOfLabel(label: string): number | undefined {
  const f = foldVi(label).replace(/\s+/gu, " ").trim();
  for (const [re, fixed] of DAY_NAMES) {
    const m = re.exec(f);
    if (m) return fixed === 0 ? Number(m[1]) - 1 : fixed;
  }
  return undefined;
}

const hasText = (task: string, match: string | undefined): boolean => match !== undefined && match.trim() !== "" && foldVi(task).includes(foldVi(match.trim()));

/** The day and index of the first task that contains `match`, looking in `only` when it is given. */
function find(days: Days, match: string | undefined, only?: number): { d: number; i: number } | undefined {
  for (let d = 0; d < days.length; d++) {
    if (only !== undefined && d !== only - 1) continue;
    const i = (days[d]?.tasks ?? []).findIndex((t) => hasText(t, match));
    if (i >= 0) return { d, i };
  }
  return undefined;
}

function applyEdit(days: Days, e: PlanEdit): boolean {
  const text = e.text?.trim() ?? "";
  if (e.op === "add") {
    const day = e.day === undefined ? undefined : days[e.day - 1];
    if (!day || text === "" || day.tasks.includes(text)) return false;
    day.tasks.push(text);
    return true;
  }
  const at = find(days, e.match, e.op === "move" ? undefined : e.day);
  const from = at && days[at.d];
  if (!at || !from) return false;
  const task = from.tasks[at.i] as string;
  if (e.op === "remove") {
    from.tasks.splice(at.i, 1);
    return true;
  }
  if (e.op === "replace") {
    if (text === "" || text === task) return false;
    from.tasks[at.i] = text;
    return true;
  }
  const to = e.day === undefined ? undefined : days[e.day - 1];
  if (!to || to === from) return false;
  from.tasks.splice(at.i, 1);
  if (!to.tasks.includes(task)) to.tasks.push(task);
  return true;
}

/** K12 and Workbook homework follows the day its task was moved to (same time of day), so the stored deadline matches the plan. */
function syncAssignments(args: PlanPostArgs): void {
  const monday = mondayOfIsoWeek(args.isoWeek);
  for (const a of args.plan.assignments) {
    if (a.kind !== "k12" && a.kind !== "workbook") continue;
    const word = a.kind === "k12" ? "k12" : "workbook";
    const n = /buoi (\d+)/u.exec(foldVi(a.title))?.[1];
    const day = args.plan.days.findIndex((d) => d.tasks.some((t) => foldVi(t).includes(word) && (n === undefined || foldVi(t).includes(`buoi ${n}`))));
    if (day < 0) continue;
    const old = new Date(a.dueAt);
    const target = addDays(monday, day);
    if (vnDay(old) === target) continue;
    const p = vnParts(old);
    const [y, m, d] = target.split("-").map(Number) as [number, number, number];
    a.dueAt = vnDate(y, m, d, p.hh, p.mm).toISOString();
  }
}

const linesOf = (days: Days, which: number[], lang: "vi" | "en"): string =>
  which.map((d) => `${days[d]?.label[lang] ?? ""}: ${(days[d]?.tasks ?? []).join("; ") || (lang === "vi" ? "(không có việc)" : "(no tasks)")}`).join("\n");

/** The corrected args when something changed, with the changed days named; undefined when the edit changed nothing. */
function finish(before: PlanPostArgs, after: PlanPostArgs): { args: PlanPostArgs; changes: { vi: string; en: string } } | undefined {
  const changed = after.plan.days.map((d, i) => i).filter((i) => JSON.stringify(after.plan.days[i]?.tasks) !== JSON.stringify(before.plan.days[i]?.tasks));
  if (changed.length === 0) return undefined;
  syncAssignments(after);
  return { args: after, changes: { vi: linesOf(after.plan.days, changed, "vi"), en: linesOf(after.plan.days, changed, "en") } };
}

/**
 * The GV wrote the whole corrected line(s), one per day ("Thứ 5: Nộp bài K12 buổi 12 (hạn 23:59)"): each line replaces that
 * day's tasks (the tasks are separated by ";"). Undefined when any line is not of that form.
 */
export function applyDayLines(args: PlanPostArgs, text: string): { args: PlanPostArgs; changes: { vi: string; en: string } } | undefined {
  const lines = text.split(/\r?\n/u).map((l) => l.trim()).filter((l) => l !== "");
  if (lines.length === 0) return undefined;
  const next = structuredClone(args);
  for (const line of lines) {
    const m = /^([^:：]{1,12})\s*[:：]\s*(.+)$/u.exec(line);
    const day = m?.[1] === undefined ? undefined : dayOfLabel(m[1]);
    const target = day === undefined ? undefined : next.plan.days[day - 1];
    if (!m || !target) return undefined;
    target.tasks = (m[2] ?? "").split(";").map((t) => t.trim()).filter((t) => t !== "");
  }
  return finish(args, next);
}

/** The edits the fast tier read, applied to a copy of the draft; undefined when none of them changed anything. */
export function applyEdits(args: PlanPostArgs, edits: PlanEdit[]): { args: PlanPostArgs; changes: { vi: string; en: string } } | undefined {
  const next = structuredClone(args);
  for (const e of edits) applyEdit(next.plan.days, e);
  return finish(args, next);
}

async function viaAi(ctx: Ctx, args: PlanPostArgs, text: string): Promise<{ args: PlanPostArgs; changes: { vi: string; en: string } } | undefined> {
  const numbered = args.plan.days.map((d, i) => `${i + 1} ${d.label.vi}: ${d.tasks.join("; ")}`).join("\n");
  try {
    const out = await ctx.ai.extract(planEditSchema, { text, system: `Kế hoạch / plan:\n${numbered}` }, { tier: "fast", feature: FEATURE_ID, prompt: EDIT_PROMPT });
    return applyEdits(args, out.edits);
  } catch (err) {
    ctx.log.warn({ err: msgOf(err) }, "the GV's correction was not read by the AI; the GV is asked for the whole line");
    return undefined;
  }
}

// --- reading what the GV wrote -----------------------------------------------------------------------------------------------------

const same = (a: string, b: string): boolean => a.normalize("NFC").trim() === b.normalize("NFC").trim();

function addCorrection(ctx: Ctx, classId: string, week: string, round: number, key: string, text: string, at: string): void {
  const rows = ctx.db.prepare("SELECT text FROM f_weekly_plan_corrections WHERE class_id = ? AND iso_week = ? AND round = ?").all(classId, week, round) as { text: string }[];
  if (rows.some((r) => same(r.text, text))) return;
  ctx.db.prepare("INSERT INTO f_weekly_plan_corrections (class_id, iso_week, round, \"key\", text, state, at) VALUES (?, ?, ?, ?, ?, 'new', ?) ON CONFLICT DO NOTHING").run(classId, week, round, key, text, at);
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** The classes of the GV that have a draft waiting for approval now. */
function waiting(ctx: Ctx, gv: string, now: Date): { cls: ClassRecord; week: string; round: Round }[] {
  const { week } = comingWeek(now);
  const out: { cls: ClassRecord; week: string; round: Round }[] = [];
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    if (cls.gvId !== gv) continue;
    const round = roundOf(ctx, cls.id, week);
    if (!round || ctx.pack.weeks.get(cls.id, week)?.status !== "drafting") continue;
    if (now.getTime() >= deadlineOf(ctx.settings.get<WeeklyPlanSettings>(cls.id), week).getTime()) continue;
    out.push({ cls, week, round });
  }
  return out;
}

/**
 * A direct message from the GV while a draft of theirs waits for approval, that is not an approval or a rejection, is a
 * correction: it is kept for the tick, which reads it. A GV with two drafts waiting names the class ("B2.2: …").
 */
export function onCorrectionMessage(ctx: Ctx, e: IncomingEvent): void {
  const mode = modeOf(ctx);
  if (mode === "off" || mode === "shadow") return;
  if (e.kind !== "message" || e.threadKind !== "user" || e.fromSelf === true) return;
  const text = (e.text ?? "").normalize("NFC").trim();
  if (text === "" || isAnswerToAsk(text)) return;
  const folded = foldVi(text).replace(/[.,!;:?"'()]/gu, "").replace(/\s+/gu, " ").trim();
  if (NONE.test(folded)) return;
  const open = waiting(ctx, e.senderId, e.at);
  if (open.length === 0) return;
  let target = open.length === 1 ? open[0] : undefined;
  let body = text;
  for (const w of open) {
    const m = new RegExp(`^${escapeRe(w.cls.id)}\\s*[:：]\\s*`, "iu").exec(text);
    if (m) {
      target = w;
      body = text.slice(m[0].length).trim();
      break;
    }
  }
  if (!target) {
    const classes = open.map((w) => w.cls.id).join(", ");
    const b = ctx.templates.both("plan-correct-which", { classes, example: open[0]?.cls.id ?? "" });
    ctx.send({ threadId: e.senderId, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:correct-which:${e.senderId}:${open[0]?.week ?? ""}:${e.msgId}`, priority: 1 });
    return;
  }
  if (body === "") return;
  addCorrection(ctx, target.cls.id, target.week, target.round.round, `msg:${e.msgId}`, body, e.at.toISOString());
}

type AskRow = { state: string; answer_text: string | null; notes_json: string };

/** What the approval's own ask holds: an answer in words (state `answered`) and the notes kept when the GV wrote "#A3 …" without approving. */
function readAsk(ctx: Ctx, classId: string, week: string, round: Round, gv: string | undefined): void {
  if (round.askId === undefined) return;
  const ask = ctx.db.prepare("SELECT state, answer_text, notes_json FROM asks WHERE id = ?").get(round.askId) as AskRow | undefined;
  if (!ask) return;
  const at = ctx.clock.now().toISOString();
  if (ask.state === "answered" && ask.answer_text !== null && ask.answer_text.trim() !== "") addCorrection(ctx, classId, week, round.round, `ask:${round.askId}`, ask.answer_text.trim(), at);
  const notes = JSON.parse(ask.notes_json) as { at: string; by: string; text: string }[];
  notes.forEach((n, i) => {
    if ((gv === undefined || n.by === gv) && typeof n.text === "string" && n.text.trim() !== "") addCorrection(ctx, classId, week, round.round, `note:${round.askId}:${i}`, n.text.trim(), n.at);
  });
}

// --- the tick ---------------------------------------------------------------------------------------------------------------------------

const dmData = (cls: ClassRecord, s: Step): Record<string, unknown> => ({ classId: cls.id, from: ddmmOf(s.monday), to: ddmmOf(addDays(s.monday, 6)) });

/**
 * Reads what the GV wrote about the draft (the ask's own answer or notes, and the direct messages the observer kept) and,
 * when it can be applied, makes a new draft and asks the GV about it; the old approval then counts for nothing. A correction
 * the AI cannot read (or that changes nothing) is answered with a request for the whole corrected line(s) or "ok". After three
 * corrections the GV is told to wait for BQL and BQL gets an alert.
 */
export async function corrections(ctx: Ctx, cls: ClassRecord, s: Step): Promise<void> {
  if (s.mode === "off" || s.mode === "shadow") return;
  const round = roundOf(ctx, cls.id, s.week);
  if (!round || ctx.pack.weeks.get(cls.id, s.week)?.status !== "drafting") return;
  if (s.now.getTime() >= deadlineOf(s.set, s.week).getTime()) return;
  readAsk(ctx, cls.id, s.week, round, ctx.pack.people.gvOf(cls.id));
  const rows = ctx.db.prepare("SELECT \"key\", text FROM f_weekly_plan_corrections WHERE class_id = ? AND iso_week = ? AND round = ? AND state = 'new' ORDER BY at, \"key\"").all(cls.id, s.week, round.round) as { key: string; text: string }[];
  if (rows.length === 0) return;
  const mark = (state: string): void => {
    for (const r of rows) ctx.db.prepare("UPDATE f_weekly_plan_corrections SET state = ? WHERE class_id = ? AND iso_week = ? AND round = ? AND \"key\" = ?").run(state, cls.id, s.week, round.round, r.key);
  };
  const gv = round.args.gvId;
  const last = rows[rows.length - 1]?.key ?? "";

  if (round.round >= MAX_ROUNDS) {
    mark("refused");
    const b = ctx.templates.both("plan-correct-limit", dmData(cls, s));
    ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:correct-limit:${cls.id}:${s.week}`, priority: 1 });
    ctx.pack.alert({
      level: "warn",
      key: `plan-corrections:${cls.id}:${s.week}`,
      titleVi: `Giáo viên lớp ${cls.id} sửa kế hoạch tuần quá ${MAX_ROUNDS - 1} lần`,
      detailVi: `Giáo viên lớp ${cls.id} đã sửa kế hoạch tuần ${ddmmOf(s.monday)} ${MAX_ROUNDS - 1} lần mà vẫn muốn sửa tiếp, nên Linglot không sửa nữa. Nhờ ban quản lý trao đổi với giáo viên; giáo viên vẫn có thể duyệt bản mới nhất bằng "ok".`,
      titleEn: `The GV of class ${cls.id} corrected the weekly plan more than ${MAX_ROUNDS - 1} times`,
      detailEn: `The GV of class ${cls.id} corrected the plan for the week of ${ddmmOf(s.monday)} ${MAX_ROUNDS - 1} times and still wants changes, so Linglot stops correcting it. Please talk to the GV; the GV can still approve the latest version with "ok".`,
    });
    return;
  }

  const text = rows.map((r) => r.text).join("\n");
  const edited = applyDayLines(round.args, text) ?? (await viaAi(ctx, round.args, text));
  if (!edited) {
    mark("asked");
    const b = ctx.templates.both("plan-correct-retry", dmData(cls, s));
    ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:correct-retry:${cls.id}:${s.week}:${round.round}:${last}`, priority: 1 });
    return;
  }

  const next = round.round + 1;
  const args: PlanPostArgs = planPostArgs.parse({ ...edited.args, nonce: String(next), changes: edited.changes });
  // Only a draft still waiting changes: an approval that landed while the correction was read keeps the approved plan.
  const moved = ctx.db
    .prepare("UPDATE f_weekly_plan_rounds SET round = ?, nonce = ?, ask_id = NULL, args_json = ?, at = ? WHERE class_id = ? AND iso_week = ? AND round = ? AND status = 'drafting'")
    .run(next, String(next), JSON.stringify(args), s.now.toISOString(), cls.id, s.week, round.round).changes;
  if (moved === 0) {
    mark("refused");
    const b: Bi = {
      vi: `Kế hoạch tuần của lớp ${cls.id} đã được duyệt trước khi {{me}} kịp sửa, nên {{me}} giữ bản đã duyệt. Cần đổi gì thêm thì {{you}} nhờ ban quản lý nhé.`,
      en: `The weekly plan of class ${cls.id} was approved before I could make the correction, so I am keeping the approved version. For any further change, please ask the management.`,
    };
    ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:correct-late:${cls.id}:${s.week}:${round.round}`, priority: 1 });
    return;
  }
  mark("applied");
  const out = await ctx.pack.run({ action: POST_ACTION, args, requester: { kind: "scheduler" }, reason: `weekly plan ${cls.id} ${s.week} corrected (${next})` });
  if (out.askId !== undefined) {
    ctx.db.prepare("UPDATE f_weekly_plan_rounds SET ask_id = ? WHERE class_id = ? AND iso_week = ? AND round = ?").run(out.askId, cls.id, s.week, next);
    markAsked(ctx, cls.id, s.week, s.now);
  }
  if (out.status !== "awaiting_confirmation" && out.status !== "done" && out.status !== "duplicate") {
    ctx.log.warn({ classId: cls.id, week: s.week, status: out.status, message: out.messageEn }, "weekly plan: the corrected approval did not start");
  }
}

