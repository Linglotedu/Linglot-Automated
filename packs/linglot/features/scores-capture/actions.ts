import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, foldVi, isoWeekVn, type ActionCtx, type ActionResult, type AnyActionDef, type Bi, type Requester } from "@linglot/core";
import { zClassId, zSaidClass } from "../../src/class-id.js";
import { notDone, saidBy, saidLately, staffTool } from "../../src/coping.js";
import { addDays } from "../../src/domain/calendar.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { studentAmong } from "../../src/student-person.js";
import { FEATURE_ID, previousIsoWeek, type Ctx } from "./engine.js";
import { appearsIn, ENTER_KINDS, parseEntries, scoreFor, typedScoresSchema, type EnterKind, type Entry } from "./parse.js";

export const PARSE_PROMPT = "scores-parse";
export const SAVE_ACTION = "scores.save";

const nonce = z.string().min(1).default(() => randomUUID());
/** The class's GV or TA, and the management. */
const CLASS_STAFF = ["role:bql", "role:admin", "role:gv(own-class)", "role:ta(own-class)"] as const;
const zKind = z.enum(ENTER_KINDS);

/** How each kind is named to people. */
export const KIND_NAMES: Record<EnterKind, Bi> = {
  workbook: { vi: "Workbook", en: "Workbook" },
  k12: { vi: "TAK12", en: "TAK12" },
  shadowing: { vi: "Shadowing", en: "Shadowing" },
  summary: { vi: "Bài viết", en: "Writing" },
  test: { vi: "Bài kiểm tra", en: "Test" },
};
/** How a score of each kind is written to people. */
const HOW: Record<EnterKind, Bi> = {
  workbook: { vi: "điểm trên 10, ví dụ “An 8”", en: "a mark out of 10, e.g. “An 8”" },
  k12: { vi: "số câu đúng trên số câu giao, ví dụ “An 18/20”", en: "right answers over questions set, e.g. “An 18/20”" },
  shadowing: { vi: "điểm trên 100, ví dụ “An 80”", en: "a score out of 100, e.g. “An 80”" },
  summary: { vi: "điểm trên 10, ví dụ “An 8,5”", en: "a mark out of 10, e.g. “An 8.5”" },
  test: { vi: "điểm trên 10, ví dụ “An 7,5”", en: "a mark out of 10, e.g. “An 7.5”" },
};

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("scores-capture actions need their feature context");
  return ctx;
}

const byOf = (r: Requester): string => (r.kind === "person" ? r.zaloId : r.kind);
const ddmmOf = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const weekText = (isoWeek: string): Bi => {
  const monday = mondayOfIsoWeek(isoWeek);
  const span = `${ddmmOf(monday)}–${ddmmOf(addDays(monday, 6))}`;
  return { vi: `tuần ${span}`, en: `the week ${span}` };
};
const TRIAL: Bi = { vi: "(Chế độ thử) ", en: "(Trial mode) " };

// --- the matched list, as read back and saved ------------------------------------------------------------------------------

const savedEntry = z.object({
  studentId: z.string().min(1),
  name: z.string().min(1),
  value: z.number().optional(),
  correct: z.number().int().optional(),
  assigned: z.number().int().optional(),
});
type SavedEntry = z.infer<typeof savedEntry>;

const shown = (e: SavedEntry): string => `${e.name} ${e.correct !== undefined ? `${e.correct}/${e.assigned ?? ""}` : String(e.value ?? "")}`;

/** The read-back: the full names found on the class list with their scores. */
function readBack(a: { classId: string; isoWeek: string; kind: EnterKind; entries: SavedEntry[] }): Bi {
  const list = a.entries.map(shown).join(", ");
  const w = weekText(a.isoWeek);
  return {
    vi: `Ghi điểm ${KIND_NAMES[a.kind].vi} lớp ${a.classId} (${w.vi}): ${list}`,
    en: `Record ${KIND_NAMES[a.kind].en} scores for ${a.classId} (${w.en}): ${list}`,
  };
}

// --- scores.save (step two, after the person confirms the read-back) -------------------------------------------------------

const saveArgs = z.object({ classId: zClassId, isoWeek: z.string().regex(/^\d{4}-W\d{2}$/), kind: zKind, entries: z.array(savedEntry).min(1).max(60), by: z.string().min(1), nonce });
type SaveArgs = z.infer<typeof saveArgs>;

/**
 * Step two, reached only through `scores.enter`: the read-back (the names found on the class list) goes to the person who
 * typed the scores; their "ok" saves them. A person's score replaces the bot's reading of a screenshot of the same work
 * (the store matches a score without an assignment to the reading's row of the same week).
 */
export const saveAction = defineAction({
  id: SAVE_ACTION,
  feature: FEATURE_ID,
  args: saveArgs,
  permission: [...CLASS_STAFF],
  scope: (a) => a.classId,
  internal: true,
  idempotencyKey: (a) => a.nonce,
  requiresApproval: (a) => ({ zaloIds: [a.by] }),
  describeVi: (a) => `${readBack(a).vi}?`,
  describeEn: (a) => `${readBack(a).en}?`,
  run(actx, a: SaveArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (actx.mode === "shadow") return Promise.resolve(biMessage({ vi: `${TRIAL.vi}${readBack(a).vi}.`, en: `${TRIAL.en}${readBack(a).en}.` }));
    const source = ctx.directory.hasRole(a.by, "ta", a.classId) && !ctx.directory.hasRole(a.by, "gv", a.classId) ? "ta" : "gv";
    const assignments = ctx.pack.weeks.assignments(a.classId, a.isoWeek).filter((x) => x.kind === a.kind);
    // The week's only assignment of the kind is the one the score is for (a screenshot's score sits there too).
    const assignmentId = assignments.length === 1 ? assignments[0]?.id : undefined;
    for (const e of a.entries) {
      ctx.pack.scores.record({
        classId: a.classId,
        isoWeek: a.isoWeek,
        studentId: e.studentId,
        kind: a.kind,
        ...(assignmentId === undefined ? {} : { assignmentId }),
        ...(e.correct !== undefined && e.assigned !== undefined ? { correct: e.correct, assigned: e.assigned } : {}),
        ...(e.value !== undefined ? { value: e.value } : {}),
        source,
        reviewedBy: a.by,
      });
    }
    const rb = readBack(a);
    return Promise.resolve(
      biMessage({
        vi: `Đã ghi: ${rb.vi.replace(/^Ghi điểm/u, "điểm")}. Sai điểm nào thầy cô nói {{me}} sửa.`,
        en: `Recorded: ${rb.en.replace(/^Record /u, "")}. Tell me if one is wrong and I will change it.`,
      }),
    );
  },
});

// --- scores.enter (step one) -----------------------------------------------------------------------------------------------

const enterArgs = z.object({ classId: zSaidClass, kind: zKind, scores: z.string().min(1).max(2000), week: z.enum(["this", "last"]).optional(), nonce });
type EnterArgs = z.infer<typeof enterArgs>;

/** The typed scores as entries: the rules first; pieces they cannot split go to the fast tier, whose names and numbers must be the person's own. */
async function entriesOf(ctx: Ctx, text: string): Promise<{ ok: true; entries: Entry[] } | { ok: false; bad: string[] }> {
  const ruled = parseEntries(text);
  if (ruled.bad.length === 0 && ruled.entries.length > 0) return { ok: true, entries: ruled.entries };
  try {
    const got = await ctx.ai.extract(typedScoresSchema, { text }, { tier: "fast", feature: FEATURE_ID, prompt: PARSE_PROMPT });
    const nums = new Set((foldVi(text).match(/\d+(?:[.,]\d+)?/gu) ?? []).map((n) => Number(n.replace(",", "."))));
    const own = (n: number | undefined): boolean => n === undefined || nums.has(n);
    const entries: Entry[] = got.entries.map((e) => ({
      name: e.name,
      ...(e.score !== undefined ? { value: e.score } : {}),
      ...(e.correct !== undefined ? { correct: e.correct } : {}),
      ...(e.assigned !== undefined ? { assigned: e.assigned } : {}),
    }));
    if (entries.length > 0 && entries.every((e) => appearsIn(e.name, text) && own(e.value) && own(e.correct) && own(e.assigned))) return { ok: true, entries };
  } catch (err) {
    ctx.log.warn({ err: err instanceof Error ? err.message : String(err) }, "typed scores not read by the fast tier");
  }
  return { ok: false, bad: ruled.bad.length > 0 ? ruled.bad : [text] };
}

/**
 * The week typed scores are for. Without "this" or "last", the week whose assignment of the kind they score: this week's
 * when it has one, else last week's (scores typed on Monday for the week just closed). The read-back names the week.
 */
function weekFor(ctx: Ctx, classId: string, kind: EnterKind, which: "this" | "last" | undefined): string {
  const now = isoWeekVn(ctx.clock.now());
  const last = previousIsoWeek(now);
  if (which === "this") return now;
  if (which === "last") return last;
  const has = (w: string): boolean => ctx.pack.weeks.assignments(classId, w).some((x) => x.kind === kind);
  return !has(now) && has(last) ? last : now;
}

export async function enterRun(actx: ActionCtx, a: EnterArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const roster = ctx.pack.students.list(a.classId);
  if (roster.length === 0) {
    return notDone(
      { vi: `Lớp ${a.classId} {{me}} chưa có danh sách học viên nên chưa ghi vào từng bạn được ạ.`, en: `I have no student list for ${a.classId} yet, so I cannot put these with each student.` },
      { why: `lớp ${a.classId} chưa có danh sách học viên`, need: "danh sách học viên hoặc bảng tính của lớp", facts: { classId: a.classId, kind: a.kind } },
    );
  }
  const isoWeek = weekFor(ctx, a.classId, a.kind, a.week);
  const parsed = await entriesOf(ctx, a.scores);
  if (!parsed.ok) {
    return notDone(
      { vi: `Chỗ này {{me}} chưa đọc ra ạ: “${parsed.bad.join("”, “")}”. Bạn nào được bao nhiêu ạ (${HOW[a.kind].vi})?`, en: `I could not read “${parsed.bad.join("”, “")}”. Who got what (${HOW[a.kind].en})?` },
      { why: "chưa đọc ra tên và điểm ở một chỗ", need: "tên và điểm của chỗ đó", facts: { unread: parsed.bad } },
    );
  }
  // A mark must be one the person said, here and lately: the conversation may put the list together, never a number.
  const heard = saidLately(ctx, actx.requester);
  const numbers = new Set((foldVi(heard).match(/\d+(?:[.,]\d+)?/gu) ?? []).map((n) => Number(n.replace(",", "."))));
  const invented = heard === "" ? [] : parsed.entries.filter((e) => [e.value, e.correct, e.assigned].some((n) => n !== undefined && !numbers.has(n)));
  if (invented.length > 0) return notDone({ vi: `${invented.map((e) => e.name).join(", ")} được mấy điểm ạ?`, en: `What did ${invented.map((e) => e.name).join(", ")} get?` }, { why: "điểm này không có trong tin của người nhắn", need: "điểm của các bạn đó", keep: false });
  const found: SavedEntry[] = [];
  const asks: Bi[] = [];
  for (const e of parsed.entries) {
    const s = scoreFor(a.kind, e);
    if (!s.ok) {
      asks.push({ vi: `“${e.name}”: ${KIND_NAMES[a.kind].vi} ghi bằng ${HOW[a.kind].vi}`, en: `“${e.name}”: ${KIND_NAMES[a.kind].en} is written as ${HOW[a.kind].en}` });
      continue;
    }
    const who = studentAmong(ctx, roster, e.name);
    if (!who.ok) {
      const names = who.options.map((o) => o.name).join(", ");
      asks.push(
        who.options.length > 0
          ? { vi: `“${e.name}” là bạn nào: ${names}?`, en: `which “${e.name}”: ${names}?` }
          : { vi: `không thấy bạn “${e.name}” trong danh sách lớp`, en: `no “${e.name}” on the class list` },
      );
      continue;
    }
    if (found.some((f) => f.studentId === who.student.id)) {
      asks.push({ vi: `${who.student.name} có hai điểm`, en: `${who.student.name} has two scores` });
      continue;
    }
    found.push({ studentId: who.student.id, name: who.student.name, ...(s.value !== undefined ? { value: s.value } : {}), ...(s.correct !== undefined ? { correct: s.correct, assigned: s.assigned } : {}) });
  }
  // All or nothing: one unclear line holds the whole list, so a list is never half saved. What was read is given back, so only
  // the unclear names have to be said.
  if (asks.length > 0) {
    return notDone(
      { vi: `${KIND_NAMES[a.kind].vi} lớp ${a.classId}: ${asks.map((x) => x.vi).join("; ")} ạ?`.replace("? ạ?", "?"), en: `${KIND_NAMES[a.kind].en} for ${a.classId}: ${asks.map((x) => x.en).join("; ")}` },
      { why: "có tên hoặc điểm chưa rõ", need: "chỉ những chỗ chưa rõ", facts: { clear: found.map(shown), unclear: asks.map((x) => x.vi) } },
    );
  }
  const save = { classId: a.classId, isoWeek, kind: a.kind, entries: found };
  if (actx.mode === "shadow") return biMessage({ vi: `${TRIAL.vi}${readBack(save).vi}.`, en: `${TRIAL.en}${readBack(save).en}.` });
  const out = await ctx.pack.run({ action: SAVE_ACTION, args: { ...save, by: byOf(actx.requester), nonce: a.nonce }, requester: actx.requester, agreed: true, reason: actx.reason });
  if (out.status === "awaiting_confirmation") {
    const code = out.askCode ?? "#A";
    return {
      ...biMessage({
        vi: `{{Me}} đã gửi bản đọc lại qua tin nhắn riêng (${code}): thầy cô trả lời “ok” ở đó thì {{me}} ghi.`,
        en: `I sent the read-back by direct message (${code}): reply “ok” there and I will record it.`,
      }),
      data: { askCode: out.askCode },
    };
  }
  if (out.messageVi !== undefined) return saidBy(out);
  return notDone({ vi: "{{Me}} chưa ghi được điểm này ạ.", en: "I could not record these scores." }, { why: `lệnh không chạy (${out.status})` });
}

/** "Shadowing B2.2: Minh 95, An 80": the GV or TA types scores; names are matched to the class list and read back before saving. */
export const enterAction = staffTool(defineAction({
  id: "scores.enter",
  feature: FEATURE_ID,
  description: {
    vi: "Ghi điểm giáo viên, trợ giảng nói ra, một hay nhiều học viên của một lớp (Workbook, TAK12, Shadowing, bài viết). {{Me}} tìm từng tên trong danh sách lớp, ghi ngay rồi nói lại họ tên kèm điểm; tên không rõ thì hỏi lại. classId: mã lớp như B2.2; kind: workbook, k12 (TAK12), shadowing, summary (bài viết, tóm tắt, điểm trên 10) hoặc test (bài kiểm tra giữa kỳ, cuối kỳ, điểm trên 10); scores: danh sách tên và điểm, nguyên văn như người gõ; week: this (tuần này) hoặc last (tuần trước); bỏ trống thì {{me}} lấy tuần có bài loại đó (tuần này, chưa có thì tuần trước).",
    en: "Records scores a teacher or TA gives, for one or several students of a class (Workbook, TAK12, Shadowing, writing). Each name is found on the class list, recorded at once and said back with the full name; an unclear name is asked. classId: a class code such as B2.2; kind: workbook, k12 (TAK12), shadowing, summary (writing, out of 10) or test (a midterm or final test, out of 10); scores: the names and scores, word for word as typed; week: this or last; when empty, the week that has an assignment of the kind (this week, else last week).",
  },
  examples: [
    { vi: "Shadowing B2.2: Minh 95, An 80", en: "Shadowing B2.2: Minh 95, An 80" },
    { vi: "K12 lớp B1.7 tuần trước: Hà 18/20, Lan 15/20", en: "K12 for B1.7 last week: Ha 18/20, Lan 15/20" },
  ],
  grounded: ["classId"],
  reach: "class",
  args: enterArgs,
  permission: [...CLASS_STAFF],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `ghi điểm ${KIND_NAMES[a.kind].vi} lớp ${a.classId}: ${a.scores}`,
  describeEn: (a) => `record ${KIND_NAMES[a.kind].en} scores for ${a.classId}: ${a.scores}`,
  run: enterRun,
}));

export const scoresCaptureActions: AnyActionDef[] = [enterAction, saveAction];

