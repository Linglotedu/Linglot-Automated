import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type ActionResult, type Bi, type RuleIntent } from "@linglot/core";
import { lacksText, pictureOf, pictureText, type Guess } from "../../src/class-picture.js";
import { needCtx } from "../../src/common.js";
import { zSaidClass } from "../../src/class-id.js";
import { isPossibleClass } from "../../src/domain/classes.js";
import { notDone, staffTool, unknownClass } from "../../src/coping.js";
import { FEATURE_ID, getState, setState, type Ctx } from "./engine.js";

/*
 * The one start switch (core `commands/start.ts`): "Vinh bắt đầu đi", for every class or for the ones named. It is asked back
 * once, with exactly what will start and how many groups will hear from him; after that no reminder, chasing or table needs a yes.
 */

const nonce = z.string().min(1).default(() => randomUUID());
const PERMISSION = ["role:bql", "role:admin"] as const;

const startArgs = z.object({
  /** Said before he asks for a yes: a yes to a class he cannot work in is worth nothing. */
  classes: z.array(zSaidClass.refine(isPossibleClass, { error: (i) => `không có lớp “${String(i.input)}”: lớp nhóm ghi mã như B1.7, lớp kèm 1-1 ghi tên học viên như “Minh Anh 1-1”. Nói thẳng như vậy, đừng hỏi có bắt đầu không` })).max(40).optional(),
  nonce,
});
type StartArgs = z.infer<typeof startArgs>;

const titles = (list: { title: Bi }[]): Bi => ({ vi: list.map((f) => f.title.vi).join(", "), en: list.map((f) => f.title.en).join(", ") });
const onlyFor = (classes: string[]): Bi => (classes.length === 0 ? { vi: "tất cả các lớp", en: "every class" } : { vi: `riêng lớp ${classes.join(", ")}`, en: `${classes.join(", ")} only` });

/** The classes a person named, each as the one that is meant ("minh anh" is "Minh Ánh 1-1"). */
const classesOf = (ctx: Ctx, a: StartArgs): string[] => [...new Set((a.classes ?? []).map((c) => ctx.pack.classes.named(c)))];

/** What he does by himself, in people's words: a list of twenty feature names is read by nobody. `one`: the same for classes of one learner. */
const WORK: { features: string[]; vi: string; en: string; one?: Bi }[] = [
  { features: ["reminders", "late-students", "teacher-watch", "weekly-plan"], vi: "nhắc lịch học, link Zoom và báo cáo", en: "lesson, Zoom link and report reminders" },
  { features: ["submissions", "nudges", "scores-capture", "results-import"], vi: "nhận và nhắc bài tập", en: "taking in and chasing homework" },
  { features: ["grading", "answer-keys", "hand-marked"], vi: "chấm bài (thầy cô xem trước khi trả)", en: "marking (teachers look before it goes back)" },
  { features: ["friday-progress", "weekly-stats"], vi: "bảng thống kê thứ 6 và thứ 2", en: "the Friday and Monday tables", one: { vi: "bảng thống kê thứ 2", en: "the Monday table" } },
  { features: ["risk-flags", "make-up", "test-cycles"], vi: "theo dõi bạn vắng, kèm bù, lịch thi và học phí", en: "absences, make-up lessons, exams and fees" },
  { features: ["family-qa", "handoff"], vi: "chuyển lời gia đình cho thầy cô", en: "passing on what families write to the teachers" },
];

/** The groups he named with his guess in the last question: a yes is for exactly these. */
const SHOWN = "start_guesses";
const sameGuess = (a: Guess, b: Guess): boolean => a.id === b.id && a.name === b.name && a.kind === b.kind && a.student === b.student;

/** The classes a start is about: those he does not work in yet, when the ones he does are named with them. */
function joining(ctx: Ctx, classes: string[]): string[] {
  const s = ctx.pack.start.state();
  const left = s.running.length > 0 ? classes.filter((c) => !s.classes.includes(c)) : classes;
  return left.length > 0 ? left : classes;
}

/** Only classes of one learner: they have no main group, and their table comes on Monday only. */
const allOne = (ctx: Ctx, classes: string[]): boolean => classes.length > 0 && !classes.some((c) => ctx.pack.classes.isGroup(c));

/** What a start will do, as the question it is asked back with; none for a class that is not there: the tool says so. */
function startQuestion(ctx: Ctx, classes: string[]): Bi | undefined {
  if (!classes.every((c) => ctx.pack.classes.possible(c))) return undefined;
  const p = ctx.pack.start.preview(classes);
  const on = new Set(p.running.map((f) => f.feature));
  const one = allOne(ctx, p.classes);
  const work = WORK.filter((w) => w.features.some((f) => on.has(f))).map((w) => (one ? (w.one ?? w) : w));
  const what = { vi: work.map((w) => w.vi).join("; "), en: work.map((w) => w.en).join("; ") };
  const who = onlyFor(p.classes);
  const off = titles(p.state.off);
  const held = titles(p.state.drafting.filter((f) => !on.has(f.feature)));
  // What he read of each of these by himself, and what nothing told him.
  const pictures = joining(ctx, classes).map((c) => pictureOf(ctx, c));
  // The yes to the start is a yes to what he takes these groups for, so they count.
  const guesses = pictures.flatMap((x) => x.groups.guesses);
  setState(ctx, SHOWN, JSON.stringify(guesses));
  const main = p.reach.main + guesses.filter((g) => g.kind === "main").length;
  const teachers = p.reach.teachers + guesses.filter((g) => g.kind === "teachers").length;
  const families = p.reach.families + guesses.filter((g) => g.kind === "private").length;
  const nobody = main + teachers + families === 0;
  const where = nobody
    ? { vi: "Nhưng {{me}} chưa nhận ra nhóm Zalo nào ở đó nên chưa nhắn được ai; nhận ra nhóm nào thì {{me}} nhắn nhóm đó.", en: "But I recognise no Zalo group there yet, so I can write to nobody; I write in each group as soon as I recognise it." }
    : { vi: `Từ lúc đó {{me}} tự nhắn trong ${one ? "" : `${main} nhóm chính, `}${teachers} nhóm giáo viên và ${families} nhóm riêng.`, en: `From then on I write by myself in ${one ? "" : `${main} main group(s), `}${teachers} teacher group(s) and ${families} private group(s).` };
  const known = pictures.map((x) => pictureText(x, true)).filter((x) => x.vi !== "");
  const seen: Bi = known.length === 0 ? { vi: "", en: "" } : { vi: `${known.map((x) => x.vi).join(" ")} `, en: `${known.map((x) => x.en).join(" ")} ` };
  const unsure = pictures.some((x) => x.groups.unsure.length > 0);
  // One class named, and he is not in its teachers' or its families' groups: said plainly, so somebody adds him. A group he is in but cannot place may be the very one.
  const absent = !nobody && !unsure && p.classes.length > 0 ? [...(teachers === 0 ? [{ vi: "nhóm giáo viên", en: "teacher group" }] : []), ...(families === 0 ? [{ vi: "nhóm riêng", en: "private group" }] : [])] : [];
  const missing = absent.length === 0 ? { vi: "", en: "" } : { vi: ` {{Me}} chưa ở ${absent.map((a) => a.vi).join(" hay ")} nào của lớp, {{you}} thêm {{me}} vào là {{me}} làm luôn ở đó.`, en: ` I am in no ${absent.map((a) => a.en).join(" or ")} of the class; add me and I work there at once.` };
  const place = unsure ? { vi: " {{You}} nói giúp {{me}} mấy nhóm chưa chắc là của ai là {{me}} làm luôn ở đó.", en: " Tell me whose the unsure groups are and I work there at once." } : missing;
  return {
    vi: `${seen.vi}{{Me}} bắt đầu làm thật cho ${who.vi} nhé: ${what.vi}. ${where.vi}${place.vi}${held.vi === "" ? "" : ` Đang để nháp thì vẫn để nháp: ${held.vi}.`}${off.vi === "" ? "" : ` Đang tắt nên {{me}} để yên: ${off.vi}.`} {{You}} đồng ý thì {{me}} bắt đầu ạ?`,
    en: `${seen.en}Shall I start for real, for ${who.en}: ${what.en}? ${where.en}${place.en}${held.en === "" ? "" : ` Kept as drafts, and so they stay: ${held.en}.`}${off.en === "" ? "" : ` Switched off, so I leave alone: ${off.en}.`} Is that right?`,
  };
}

async function readClasses(ctx: Ctx, classes: string[]): Promise<void> {
  for (const classId of classes.filter((c) => ctx.pack.classes.possible(c))) await ctx.pack.run({ action: "class.read", args: { classId, groups: true }, requester: { kind: "scheduler" }, reason: "about to start with the class" });
}

export const startAction = staffTool(defineAction<StartArgs>({
  id: "vinh.start",
  feature: FEATURE_ID,
  reach: "system",
  description: {
    vi: "Cho {{me}} bắt đầu làm thật: mọi việc tự nhắn (nhắc lịch, nhắc bài, bảng thống kê, chấm bài) chuyển từ soạn nháp sang tự gửi, cùng một lúc. Đây là lần duyệt duy nhất, không cần bật từng tính năng hay báo từng nhà. classes: chỉ điền khi người ta nói bắt đầu với lớp nào trước, ví dụ [\"B1.9\"]; bỏ trống = mọi lớp.",
    en: "Lets me start for real: everything I send by myself (lesson and homework reminders, tables, marking) goes from drafts to sending, all at once. This is the only approval; no feature or family has to be switched on one by one. classes: only when they name the classes to start with, e.g. [\"B1.9\"]; empty = every class.",
  },
  examples: [{ vi: "Vinh bắt đầu đi", en: "Vinh, start" }, { vi: "em bắt đầu với lớp B1.9 trước nhé", en: "start with class B1.9 first" }],
  args: startArgs,
  permission: [...PERMISSION],
  requiresApproval: { role: "bql" },
  // He looks before he asks: the groups, the file and the teachers of the classes named, as they are now.
  prepare: (a, feature) => readClasses(feature as Ctx, classesOf(feature as Ctx, a)),
  readBack: (a, feature) => startQuestion(feature as Ctx, classesOf(feature as Ctx, a)),
  idempotencyKey: (a) => a.nonce,
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const classes = classesOf(ctx, a);
    const unknown = classes.find((c) => !ctx.pack.classes.possible(c));
    if (unknown !== undefined) return unknownClass(ctx, unknown);
    if (actx.mode === "shadow") return notDone({ vi: "Phòng điều khiển đang ở mức nháp nên {{me}} chưa bắt đầu được ạ. Trên Bảng điều khiển, mục Tính năng, có nút “Bắt đầu”.", en: "The control room itself only drafts, so I cannot start from here. The dashboard has a “Start” button under Features." }, { why: "phòng điều khiển đang ở mức nháp", need: "nút Bắt đầu trên Bảng điều khiển" });
    // Read once more before anything goes out: the groups, the students and the plan as they are now.
    for (const classId of classes) await ctx.pack.run({ action: "class.read", args: { classId }, requester: actx.requester, reason: "starting with the class" });
    // He named what he takes the unsure groups for in the question: the yes settles them.
    const shown = JSON.parse(getState(ctx, SHOWN) ?? "[]") as Guess[];
    setState(ctx, SHOWN, "[]");
    for (const classId of classes) {
      for (const g of pictureOf(ctx, classId).groups.guesses.filter((x) => shown.some((y) => sameGuess(x, y)))) await ctx.pack.run({ action: "registry.setGroup", args: { name: g.name, kind: g.kind, classId, ...(g.student !== undefined ? { student: g.student } : {}) }, requester: actx.requester, reason: "agreed with the start" });
    }
    const joined = joining(ctx, classes);
    const s = ctx.pack.start.run(classes, actx.requester);
    const { reach } = ctx.pack.start.preview(s.classes);
    const who = onlyFor(s.classes);
    const none = reach.main + reach.teachers + reach.families === 0;
    // Said again after the yes: without the class's file he can remind and mark nothing there.
    const lacks = joined.map((c) => lacksText(pictureOf(ctx, c), true)).filter((x) => x.vi !== "");
    return {
      ...biMessage({
        vi: `Dạ {{me}} bắt đầu rồi ạ, cho ${who.vi}${none ? "; {{me}} chưa nhận ra nhóm Zalo nào ở đó nên chưa nhắn ai" : `: ${allOne(ctx, s.classes) ? "" : `${reach.main} nhóm chính, `}${reach.teachers} nhóm giáo viên, ${reach.families} nhóm riêng`}.${lacks.map((x) => ` ${x.vi}`).join("")} Cần dừng thì {{you}} nhắn “Vinh tạm nghỉ”, {{me}} quay về soạn nháp.`,
        en: `Started, for ${who.en}${none ? "; I recognise no Zalo group there yet, so I write to nobody so far" : `: ${allOne(ctx, s.classes) ? "" : `${reach.main} main group(s), `}${reach.teachers} teacher group(s), ${reach.families} private group(s)`}.${lacks.map((x) => ` ${x.en}`).join("")} To stop, say “Vinh pause” and I go back to drafting.`,
      }),
      data: { started: true, classes: s.classes, ...reach },
    };
  },
}));

export const pauseAction = staffTool(defineAction({
  id: "vinh.pause",
  feature: FEATURE_ID,
  reach: "system",
  description: {
    vi: "Đưa việc {{me}} tự nhắn về lại chỉ soạn nháp, bỏ những tin tự động đang chờ gửi. {{Me}} vẫn trả lời đồng nghiệp. classes: chỉ điền khi người ta nói tạm nghỉ ở lớp nào, ví dụ [\"B1.9\"], các lớp khác vẫn làm; bỏ trống = nghỉ hết. Dừng khẩn cấp mọi tin thì dùng control.stopSending.",
    en: "Puts what I send by myself back to drafts and drops the automatic messages still waiting. I still answer colleagues. classes: only when they name the classes to pause, e.g. [\"B1.9\"], the others go on; empty = everything. For an emergency stop of every message use control.stopSending.",
  },
  examples: [{ vi: "Vinh tạm nghỉ", en: "Vinh, pause" }, { vi: "em tạm nghỉ lớp B1.9 đã nhé", en: "pause class B1.9 for now" }],
  args: startArgs,
  permission: [...PERMISSION],
  noConfirm: true,
  // The safe direction, and undone by starting again.
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a) {
    const ctx = needCtx(actx);
    const s = ctx.pack.start.state();
    if (s.running.length === 0) return Promise.resolve(biMessage({ vi: "{{Me}} đang chỉ soạn nháp rồi ạ, chưa tự nhắn gì.", en: "I am only drafting already; I send nothing by myself." }));
    const named = classesOf(ctx, a);
    const classes = named.filter((c) => s.classes.length === 0 || s.classes.includes(c));
    if (named.length > 0 && classes.length === 0) return Promise.resolve(biMessage({ vi: `{{Me}} chưa bắt đầu ở lớp ${named.join(", ")}, ở đó {{me}} vốn chỉ soạn nháp ạ.`, en: `I have not started in ${named.join(", ")}; there I only draft.` }));
    const { state, withdrawn } = ctx.pack.start.pause(actx.requester, classes);
    if (state.running.length > 0) return Promise.resolve(biMessage({
      vi: `Dạ {{me}} tạm nghỉ lớp ${classes.join(", ")} rồi ạ, ở đó {{me}} chỉ còn soạn nháp${withdrawn > 0 ? `, bỏ ${withdrawn} tin đang chờ gửi` : ""}. Lớp ${state.classes.join(", ")} {{me}} vẫn làm. Khi nào làm tiếp thì {{you}} nhắn “Vinh bắt đầu với lớp ${classes.join(", ")}”.`,
      en: `I have paused class ${classes.join(", ")} and only draft there${withdrawn > 0 ? `; ${withdrawn} waiting message(s) dropped` : ""}. I go on in ${state.classes.join(", ")}. Say “Vinh start with ${classes.join(", ")}” when I should go on there.`,
    }));
    return Promise.resolve(biMessage({
      vi: `Dạ {{me}} quay về soạn nháp rồi ạ${withdrawn > 0 ? `, bỏ ${withdrawn} tin đang chờ gửi` : ""}. Khi nào làm tiếp thì {{you}} nhắn “Vinh bắt đầu đi”.`,
      en: `I am back to drafting${withdrawn > 0 ? ` and dropped ${withdrawn} waiting message(s)` : ""}. Say “Vinh start” when I should go on.`,
    }));
  },
}));

/** "bỏ yêu cầu #A1", "thôi không cần duyệt cái đó nữa": an approval still waiting is closed for good, so nobody is asked about it again. */
export const dropRequestAction = staffTool(defineAction({
  id: "control.dropRequest",
  feature: FEATURE_ID,
  reach: "system",
  description: {
    vi: "Bỏ một yêu cầu đang chờ duyệt (mã #A…), khi người ta bảo hủy, không làm nữa. code: mã, ví dụ #A1; bỏ trống khi chỉ có một yêu cầu đang chờ. Phải gọi công cụ này thì yêu cầu mới thật sự được bỏ.",
    en: "Drops a request waiting for approval (code #A…) when somebody says to cancel it. code: the code, e.g. #A1; empty when only one is waiting. A request is dropped only by calling this.",
  },
  examples: [{ vi: "hủy yêu cầu #A1 đi em", en: "cancel request #A1" }, { vi: "thôi cái em xin duyệt lúc nãy bỏ đi", en: "drop what you asked me to approve" }],
  args: z.object({ code: z.string().max(10).optional(), nonce }),
  permission: [...PERMISSION],
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a) {
    const ctx = needCtx(actx);
    const open = ctx.db.prepare("SELECT id, code FROM asks WHERE state = 'open' AND kind = 'approval' ORDER BY created_at").all() as { id: string; code: string }[];
    const n = /\d+/u.exec(a.code ?? "")?.[0];
    const hit = n !== undefined ? open.find((x) => x.code === `#A${n}`) : open.length === 1 ? open[0] : undefined;
    if (hit && ctx.pack.closeAsk(hit.id)) return Promise.resolve(biMessage({ vi: `Dạ {{me}} bỏ yêu cầu ${hit.code} rồi ạ, không gửi hay đổi gì.`, en: `Request ${hit.code} is dropped; nothing was sent or changed.` }));
    if (n === undefined && open.length > 1) {
      const codes = open.map((x) => x.code).join(", ");
      return Promise.resolve(notDone({ vi: `Đang có ${open.length} yêu cầu chờ (${codes}), {{you}} bỏ cái nào ạ?`, en: `${open.length} requests are waiting (${codes}). Which one shall I drop?` }, { why: "nhiều yêu cầu đang chờ", need: "mã yêu cầu", keep: false }));
    }
    return Promise.resolve(biMessage(n === undefined ? { vi: "Không có yêu cầu nào đang chờ duyệt ạ.", en: "No request is waiting." } : { vi: `Yêu cầu #A${n} không còn chờ nữa ạ.`, en: `Request #A${n} is not waiting any more.` }));
  },
}));

export const startIntents: RuleIntent[] = [
  {
    action: "vinh.start",
    feature: FEATURE_ID,
    label: { vi: "Vinh bắt đầu làm thật", en: "Start Vinh" },
    example: { vi: "Vinh bắt đầu đi", en: "Vinh start" },
    command: (a) => {
      const list = Array.isArray(a.classes) ? (a.classes as string[]) : [];
      return list.length > 0 ? { vi: `Vinh bắt đầu với lớp ${list.join(", ")}`, en: `Vinh start with ${list.join(", ")}` } : { vi: "Vinh bắt đầu đi", en: "Vinh start" };
    },
  },
  {
    action: "vinh.pause",
    feature: FEATURE_ID,
    label: { vi: "Vinh tạm nghỉ, chỉ soạn nháp", en: "Pause Vinh, drafts only" },
    example: { vi: "Vinh tạm nghỉ", en: "Vinh pause" },
  },
  {
    action: "control.dropRequest",
    feature: FEATURE_ID,
    label: { vi: "Bỏ một yêu cầu đang chờ duyệt", en: "Drop a request waiting for approval" },
    example: { vi: "hủy yêu cầu #A1", en: "cancel request #A1" },
  },
];
