import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type ActionResult, type Bi, type RuleIntent } from "@linglot/core";
import { CLASS_ID_PATTERN, zSaidClass } from "../../src/class-id.js";
import { isPossibleClass } from "../../src/domain/classes.js";
import { notDone, staffTool } from "../../src/coping.js";
import { FEATURE_ID, type Ctx } from "./engine.js";

/*
 * The one start switch (core `commands/start.ts`): "Vinh bắt đầu đi", for every class or for the ones named. It is asked back
 * once, with exactly what will start and how many groups will hear from him; after that no reminder, chasing or table needs a yes.
 */

const nonce = z.string().min(1).default(() => randomUUID());
const PERMISSION = ["role:bql", "role:admin"] as const;

const needCtx = (c: { feature?: unknown }): Ctx => {
  if (!c.feature) throw new Error("The action ran without its feature context");
  return c.feature as Ctx;
};

const startArgs = z.object({ classes: z.array(zSaidClass).max(40).optional(), nonce });
type StartArgs = z.infer<typeof startArgs>;

const titles = (list: { title: Bi }[]): Bi => ({ vi: list.map((f) => f.title.vi).join(", "), en: list.map((f) => f.title.en).join(", ") });
const onlyFor = (classes: string[]): Bi => (classes.length === 0 ? { vi: "tất cả các lớp", en: "every class" } : { vi: `riêng lớp ${classes.join(", ")}`, en: `${classes.join(", ")} only` });

/** What he does by himself, in people's words: a list of twenty feature names is read by nobody. */
const WORK: { features: string[]; vi: string; en: string }[] = [
  { features: ["reminders", "late-students", "teacher-watch", "weekly-plan"], vi: "nhắc lịch học, link Zoom và báo cáo", en: "lesson, Zoom link and report reminders" },
  { features: ["submissions", "nudges", "scores-capture"], vi: "nhận và nhắc bài tập", en: "taking in and chasing homework" },
  { features: ["grading", "answer-keys", "hand-marked"], vi: "chấm bài (thầy cô xem trước khi trả)", en: "marking (teachers look before it goes back)" },
  { features: ["friday-progress", "weekly-stats", "results-import"], vi: "bảng thống kê thứ 6 và thứ 2", en: "the Friday and Monday tables" },
  { features: ["risk-flags", "make-up", "test-cycles"], vi: "theo dõi bạn vắng, kèm bù, lịch thi và học phí", en: "absences, make-up lessons, exams and fees" },
  { features: ["family-qa", "handoff"], vi: "trả lời phụ huynh", en: "answers to families" },
];

/** What a start will do, as the question it is asked back with. */
export function startQuestion(ctx: Ctx, classes: string[]): Bi {
  const p = ctx.pack.start.preview(classes);
  const on = new Set([...p.state.drafting, ...p.state.running].map((f) => f.feature));
  const work = WORK.filter((w) => w.features.some((f) => on.has(f)));
  const what = { vi: work.map((w) => w.vi).join("; "), en: work.map((w) => w.en).join("; ") };
  const who = onlyFor(p.classes);
  const off = titles(p.state.off);
  const { main, teachers, families } = p.reach;
  const nobody = main + teachers + families === 0;
  const where = nobody
    ? { vi: "Nhưng {{me}} chưa nhận ra nhóm Zalo nào ở đó nên chưa nhắn được ai; nhận ra nhóm nào thì {{me}} nhắn nhóm đó.", en: "But I recognise no Zalo group there yet, so I can write to nobody; I write in each group as soon as I recognise it." }
    : { vi: `Từ lúc đó {{me}} tự nhắn trong ${main} nhóm chính, ${teachers} nhóm giáo viên và ${families} nhóm riêng.`, en: `From then on I write by myself in ${main} main group(s), ${teachers} teacher group(s) and ${families} private group(s).` };
  // One class named, and he is not in its teachers' or its families' groups: said plainly, so somebody adds him.
  const absent = !nobody && p.classes.length > 0 ? [...(teachers === 0 ? [{ vi: "nhóm giáo viên", en: "teacher group" }] : []), ...(families === 0 ? [{ vi: "nhóm riêng", en: "private group" }] : [])] : [];
  const missing = absent.length === 0 ? { vi: "", en: "" } : { vi: ` {{Me}} chưa ở ${absent.map((a) => a.vi).join(" hay ")} nào của lớp, {{you}} thêm {{me}} vào là {{me}} làm luôn ở đó.`, en: ` I am in no ${absent.map((a) => a.en).join(" or ")} of the class; add me and I work there at once.` };
  return {
    vi: `{{Me}} bắt đầu làm thật cho ${who.vi} nhé: ${what.vi}. ${where.vi}${missing.vi}${off.vi === "" ? "" : ` Đang tắt nên {{me}} để yên: ${off.vi}.`} {{You}} đồng ý thì {{me}} bắt đầu ạ?`,
    en: `Shall I start for real, for ${who.en}: ${what.en}? ${where.en}${missing.en}${off.en === "" ? "" : ` Switched off, so I leave alone: ${off.en}.`} Is that right?`,
  };
}

export const startAction = staffTool(defineAction<StartArgs>({
  id: "vinh.start",
  feature: FEATURE_ID,
  reach: "system",
  description: {
    vi: "Cho {{me}} bắt đầu làm thật: mọi việc tự nhắn (nhắc lịch, nhắc bài, bảng thống kê, chấm bài, trả lời gia đình) chuyển từ soạn nháp sang tự gửi, cùng một lúc. Đây là lần duyệt duy nhất, không cần bật từng tính năng hay báo từng nhà. classes: chỉ điền khi người ta nói bắt đầu với lớp nào trước, ví dụ [\"B1.9\"]; bỏ trống = mọi lớp.",
    en: "Lets me start for real: everything I send by myself (lesson and homework reminders, tables, marking, answers to families) goes from drafts to sending, all at once. This is the only approval; no feature or family has to be switched on one by one. classes: only when they name the classes to start with, e.g. [\"B1.9\"]; empty = every class.",
  },
  examples: [{ vi: "Vinh bắt đầu đi", en: "Vinh, start" }, { vi: "em bắt đầu với lớp B1.9 trước nhé", en: "start with class B1.9 first" }],
  args: startArgs,
  permission: [...PERMISSION],
  requiresApproval: { role: "bql" },
  readBack: (a, feature) => startQuestion(feature as Ctx, a.classes ?? []),
  idempotencyKey: (a) => a.nonce,
  run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const classes = a.classes ?? [];
    const unknown = classes.filter((c) => !isPossibleClass(c));
    if (unknown.length > 0) return Promise.resolve(notDone({ vi: `Trung tâm không có lớp ${unknown.join(", ")} ạ. {{Me}} chưa bắt đầu gì.`, en: `There is no class ${unknown.join(", ")}. I have not started anything.` }, { why: "không có lớp này", need: "mã lớp đúng" }));
    if (actx.mode === "shadow") return Promise.resolve(notDone({ vi: "Phòng điều khiển đang ở mức nháp nên {{me}} chưa bắt đầu được ạ. Trên Bảng điều khiển, mục Tính năng, có nút “Bắt đầu”.", en: "The control room itself only drafts, so I cannot start from here. The dashboard has a “Start” button under Features." }, { why: "phòng điều khiển đang ở mức nháp", need: "nút Bắt đầu trên Bảng điều khiển" }));
    const s = ctx.pack.start.run(classes, actx.requester);
    const { reach } = ctx.pack.start.preview(s.classes);
    const who = onlyFor(s.classes);
    const none = reach.main + reach.teachers + reach.families === 0;
    return Promise.resolve({
      ...biMessage({
        vi: `Dạ {{me}} bắt đầu rồi ạ, cho ${who.vi}${none ? "; {{me}} chưa nhận ra nhóm Zalo nào ở đó nên chưa nhắn ai" : `: ${reach.main} nhóm chính, ${reach.teachers} nhóm giáo viên, ${reach.families} nhóm riêng`}. Cần dừng thì {{you}} nhắn “Vinh tạm nghỉ”, {{me}} quay về soạn nháp.`,
        en: `Started, for ${who.en}${none ? "; I recognise no Zalo group there yet, so I write to nobody so far" : `: ${reach.main} main group(s), ${reach.teachers} teacher group(s), ${reach.families} private group(s)`}. To stop, say “Vinh pause” and I go back to drafting.`,
      }),
      data: { started: true, classes: s.classes, ...reach },
    });
  },
}));

export const pauseAction = staffTool(defineAction({
  id: "vinh.pause",
  feature: FEATURE_ID,
  reach: "system",
  description: {
    vi: "Đưa mọi việc {{me}} tự nhắn về lại chỉ soạn nháp, bỏ những tin tự động đang chờ gửi. {{Me}} vẫn trả lời đồng nghiệp. Dừng khẩn cấp mọi tin thì dùng control.stopSending.",
    en: "Puts everything I send by myself back to drafts and drops the automatic messages still waiting. I still answer colleagues. For an emergency stop of every message use control.stopSending.",
  },
  examples: [{ vi: "Vinh tạm nghỉ", en: "Vinh, pause" }, { vi: "em quay về soạn nháp thôi", en: "go back to drafts only" }],
  args: z.object({ nonce }),
  permission: [...PERMISSION],
  noConfirm: true,
  // The safe direction, and undone by starting again.
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run(actx) {
    const ctx = needCtx(actx);
    if (ctx.pack.start.state().running.length === 0) return Promise.resolve(biMessage({ vi: "{{Me}} đang chỉ soạn nháp rồi ạ, chưa tự nhắn gì.", en: "I am only drafting already; I send nothing by myself." }));
    const { withdrawn } = ctx.pack.start.pause(actx.requester);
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

const CLASS = CLASS_ID_PATTERN.source.slice(1, -1);
const CLASSES = String.raw`(?<cls>${CLASS}(?:\s*(?:,|va|and|&)\s*(?:lop\s+)?${CLASS})*)`;
const NAME = String.raw`(?:(?:vinh|em|linglot)\s*(?:oi|a)?[\s,]+)?`;
const TAIL = String.raw`(?:\s+(?:di|luon|thoi|nhe|nha|a|em|vinh|truoc|lam|that|now|please))*[\s.!]*$`;
const classesIn = (m: RegExpMatchArray): string[] => [...(m.groups?.cls ?? "").matchAll(new RegExp(CLASS, "giu"))].map((x) => x[0].toUpperCase().replace(/\s+/gu, ""));

export const startIntents: RuleIntent[] = [
  {
    action: "vinh.start",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*${NAME}(?:cho\s+(?:vinh|em)\s+)?bat dau\s+(?:lam\s+)?(?:voi|cho|o)\s+(?:cac\s+)?lop\s+${CLASSES}${TAIL}`, "i"),
      new RegExp(String.raw`^\s*${NAME}(?:cho\s+(?:vinh|em)\s+)?bat dau${TAIL}`, "i"),
      new RegExp(String.raw`^\s*${NAME}start\s+(?:with|for)\s+(?:class(?:es)?\s+)?${CLASSES}(?:\s+first)?[\s.!]*$`, "i"),
      new RegExp(String.raw`^\s*${NAME}start(?:\s+(?:now|working|please))*[\s.!]*$`, "i"),
    ],
    args: (m) => ({ ...(m.groups?.cls !== undefined ? { classes: classesIn(m) } : {}), nonce: randomUUID() }),
    label: { vi: "Vinh bắt đầu làm thật", en: "Start Vinh" },
    example: { vi: "Vinh bắt đầu đi", en: "Vinh start" },
    triggers: ["vinh bat dau di", "bat dau di", "vinh start"],
    command: (a) => {
      const list = Array.isArray(a.classes) ? (a.classes as string[]) : [];
      return list.length > 0 ? { vi: `Vinh bắt đầu với lớp ${list.join(", ")}`, en: `Vinh start with ${list.join(", ")}` } : { vi: "Vinh bắt đầu đi", en: "Vinh start" };
    },
  },
  {
    action: "vinh.pause",
    feature: FEATURE_ID,
    patterns: [new RegExp(String.raw`^\s*${NAME}(?:tam nghi|tam dung lam viec|quay ve (?:soan )?nhap)${TAIL}`, "i"), new RegExp(String.raw`^\s*${NAME}(?:pause|back to drafts)[\s.!]*$`, "i")],
    args: () => ({ nonce: randomUUID() }),
    label: { vi: "Vinh tạm nghỉ, chỉ soạn nháp", en: "Pause Vinh, drafts only" },
    example: { vi: "Vinh tạm nghỉ", en: "Vinh pause" },
    triggers: ["vinh tam nghi", "vinh pause"],
  },
  {
    action: "control.dropRequest",
    feature: FEATURE_ID,
    patterns: [/^\s*(?:huy|bo|drop|cancel)\s+(?:yeu cau|request)\s+(?<code>#?a\s?\d+)[\s.!]*$/i],
    args: (m) => ({ code: (m.groups?.code ?? "").toUpperCase().replace(/\s+/gu, ""), nonce: randomUUID() }),
    label: { vi: "Bỏ một yêu cầu đang chờ duyệt", en: "Drop a request waiting for approval" },
    example: { vi: "hủy yêu cầu #A1", en: "cancel request #A1" },
    triggers: ["huy yeu cau", "cancel request"],
  },
];
