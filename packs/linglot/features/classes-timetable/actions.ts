import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, foldVi, type ActionCtx, type ActionDef, type ActionResult, type Bi } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { zoomUrlIn } from "../../src/domain/text.js";
import {
  byOf, dateText, ensureClass, FEATURE_ID, findStaff, mayAsk, needCtx, OPS, prepare, previewOf, readRule, readWithAi, regenerate, sessionsBetweenDays, sessionsOn, settingsOf, showText, submit, tellApplied, todayOf,
  typeThis, wasAddressed, zDate, zSlot, type ChangeAction, type Ctx, type Op,
} from "./engine.js";

const nonce = z.string().min(1).default(() => randomUUID());
const PERMISSION = ["role:bql", "role:admin"] as const;
const BQL_APPROVES = { role: "bql" } as const;

/**
 * A change to a class. Every change is approved by BQL in the control room, in confirm and in auto mode; the approval
 * text is the preview, built from the very arguments that will run. In shadow mode the reply is the same preview marked
 * "(Chế độ thử)" and nothing changes.
 */
function changeAction<A extends { classId: string; nonce: string }>(o: {
  id: ChangeAction;
  args: z.ZodType<A>;
  permission?: ActionDef<A>["permission"];
  apply: (ctx: Ctx, actx: ActionCtx, a: A) => Bi[] | { refused: Bi };
}): ActionDef<A> {
  return defineAction<A>({
    id: o.id,
    feature: FEATURE_ID,
    args: o.args,
    permission: o.permission ?? [...PERMISSION],
    scope: (a) => a.classId,
    internal: true,
    idempotencyKey: (a) => a.nonce,
    requiresApproval: BQL_APPROVES,
    describeVi: (a, view) => previewOf(view.templates, o.id, a, "ask").vi,
    describeEn: (a, view) => previewOf(view.templates, o.id, a, "ask").en,
    run(actx, a): Promise<ActionResult> {
      const ctx = needCtx(actx);
      if (actx.mode === "shadow") return Promise.resolve(biMessage(previewOf(ctx.templates, o.id, a, "trial")));
      const done = o.apply(ctx, actx, a);
      if ("refused" in done) return Promise.resolve(biMessage(done.refused));
      return Promise.resolve(tellApplied(ctx, actx, o.id, a, done));
    },
  });
}

const sessionsLine = (r: { added: number; superseded: number }): Bi => ({
  vi: `Lịch các buổi đã cập nhật: thêm ${r.added} buổi, thay ${r.superseded} buổi theo lịch cũ.`,
  en: `Sessions updated: ${r.added} added, ${r.superseded} replaced from the old timetable.`,
});

export const setSlotsAction = changeAction({
  id: "class.setSlots",
  args: z.object({ classId: zClassId, slots: z.array(zSlot).min(1).max(14), fromDate: zDate, before: z.array(zSlot).max(50).default([]), nonce }),
  apply(ctx, actx, a) {
    const by = byOf(actx.requester);
    ensureClass(ctx, a.classId, by);
    ctx.pack.classes.setSlots(a.classId, a.slots.map((s) => ({ ...s, weekday: s.weekday as 1 | 2 | 3 | 4 | 5 | 6 | 7 })), a.fromDate, by);
    return [sessionsLine(regenerate(ctx, a.classId))];
  },
});

export const cancelSessionAction = changeAction({
  id: "class.cancelSession",
  args: z.object({ classId: zClassId, date: zDate, reason: z.string().max(200).default(""), nonce }),
  apply(ctx, actx, a) {
    // A day beyond the generated horizon gets its session first, so it can be cancelled now.
    if (sessionsOn(ctx, a.classId, a.date).length === 0) ctx.pack.calendar.generate(a.classId, a.date, 1);
    const planned = sessionsOn(ctx, a.classId, a.date).filter((s) => s.status === "planned");
    if (planned.length === 0) {
      return { refused: { vi: `Lớp ${a.classId} không còn buổi nào chưa hủy ngày ${dateText(a.date).vi}; không có gì thay đổi.`, en: `Class ${a.classId} has no session left to cancel on ${dateText(a.date).en}; nothing changed.` } };
    }
    for (const s of planned) ctx.pack.calendar.cancel(s.id, a.reason, byOf(actx.requester));
    return [{ vi: `Đã hủy ${planned.length} buổi.`, en: `${planned.length} session(s) cancelled.` }];
  },
});

export const addBreakAction = changeAction({
  id: "class.addBreak",
  args: z.object({ classId: zClassId, from: zDate, to: zDate, reason: z.string().max(200).default(""), nonce }),
  apply(ctx, actx, a) {
    if (a.to < a.from) return { refused: { vi: "Ngày kết thúc đợt nghỉ đứng trước ngày bắt đầu; không có gì thay đổi.", en: "The break ends before it starts; nothing changed." } };
    ensureClass(ctx, a.classId, byOf(actx.requester));
    ctx.pack.classes.addBreak(a.classId, a.from, a.to, a.reason, byOf(actx.requester));
    const cancelled = (): number => sessionsBetweenDays(ctx, a.classId, a.from, a.to).filter((s) => s.status === "cancelled").length;
    const before = cancelled();
    regenerate(ctx, a.classId);
    const after = cancelled();
    return [{ vi: `Đã hủy ${after - before} buổi trong đợt nghỉ.`, en: `${after - before} session(s) in the break cancelled.` }];
  },
});

export const setStartDateAction = changeAction({
  id: "class.setStartDate",
  args: z.object({ classId: zClassId, startDate: zDate, cycleOffset: z.number().int().min(0).max(199).optional(), cycleLength: z.number().int().min(1).max(200).optional(), nonce }),
  apply(ctx, actx, a) {
    ensureClass(ctx, a.classId, byOf(actx.requester));
    ctx.pack.classes.upsert(
      a.classId,
      { startDate: a.startDate, ...(a.cycleOffset !== undefined ? { cycleOffset: a.cycleOffset } : {}), ...(a.cycleLength !== undefined ? { cycleLength: a.cycleLength } : {}) },
      byOf(actx.requester),
    );
    return [sessionsLine(regenerate(ctx, a.classId))];
  },
});

/** "cô Lan" → the title and the name; "Lan" → no title. */
const TITLE = /^(cô|thầy|anh|chị)\s+(.+)$/iu;

/**
 * "Lớp B1.7: GV chính cô A, trợ giảng cô B", from cô Hà or cô Hiền (requirements §3): carried out at once and read back, with
 * the Zalo account each name was matched to, and it wins over any guess. Saying it again with other names changes it. A name
 * that fits nobody, or two people, changes nothing for that role.
 */
export const assignAction = defineAction({
  id: "class.assign",
  feature: FEATURE_ID,
  internal: true,
  reach: "class",
  args: z.object({ classId: zClassId, gv: z.string().min(1).max(100).optional(), ta: z.string().min(1).max(100).optional(), nonce }),
  permission: [...PERMISSION],
  scope: (a) => a.classId,
  // The management's own word, undone by saying it again: nobody else is asked to approve it.
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (actx.mode === "shadow") {
      return biMessage({ vi: `(Chế độ thử) {{Me}} chưa ghi phân công lớp ${a.classId}; bật tính năng “Lịch học các lớp” rồi {{you}} nhắn lại nhé.`, en: `(Trial mode) I did not record who teaches ${a.classId}; switch on “Class timetables”, then say it again.` });
    }
    const by = byOf(actx.requester);
    const said: Bi[] = [];
    const problems: Bi[] = [];
    const before = ctx.pack.classes.get(a.classId);
    for (const [role, typed] of [["gv", a.gv], ["ta", a.ta]] as const) {
      if (typed === undefined) continue;
      const label: Bi = role === "gv" ? { vi: "GV chính", en: "main teacher" } : { vi: "trợ giảng", en: "assistant" };
      if (role === "ta" && ["bot", "vinh"].includes(foldVi(typed))) {
        ensureClass(ctx, a.classId, by);
        ctx.pack.classes.upsert(a.classId, { ta: "bot" }, by);
        said.push({ vi: `${label.vi} là {{me}}`, en: `${label.en}: me` });
        continue;
      }
      const t = TITLE.exec(typed.normalize("NFC"));
      const who = await findStaff(ctx, a.classId, typed);
      if (!who.ok) {
        problems.push(who.reply);
        continue;
      }
      ensureClass(ctx, a.classId, by);
      ctx.pack.classes.upsert(a.classId, role === "gv" ? { gvId: who.id } : { ta: who.id }, by);
      ctx.pack.people.setName(who.id, t?.[2] ?? typed, t?.[1]?.toLocaleLowerCase("vi"), by);
      const was = role === "gv" ? before?.gvId : before?.ta;
      const changed = was !== undefined && was !== "bot" && was !== who.id;
      said.push({ vi: `${label.vi} là ${typed} (Zalo “${who.name}”)${changed ? ", thay người cũ" : ""}`, en: `${label.en}: ${typed} (Zalo “${who.name}”)${changed ? ", replacing the previous one" : ""}` });
    }
    const vi = [...(said.length > 0 ? [`Dạ {{me}} ghi lớp ${a.classId}: ${said.map((s) => s.vi).join("; ")} ạ.`] : []), ...problems.map((p) => p.vi)];
    const en = [...(said.length > 0 ? [`Noted for ${a.classId}: ${said.map((s) => s.en).join("; ")}.`] : []), ...problems.map((p) => p.en)];
    return biMessage({ vi: vi.join(" "), en: en.join(" ") });
  },
});

export const setZoomLinkAction = changeAction({
  id: "class.setZoomLink",
  args: z.object({ classId: zClassId, url: z.string().min(1).max(500).refine((u) => zoomUrlIn(u) === u, "not a Zoom or Google Meet link"), nonce }),
  permission: [...PERMISSION, "role:gv(own-class)"],
  apply(ctx, actx, a) {
    ensureClass(ctx, a.classId, byOf(actx.requester));
    ctx.pack.classes.upsert(a.classId, { zoomLink: a.url }, byOf(actx.requester));
    return [];
  },
});

export const setSheetAction = changeAction({
  id: "class.setSheet",
  args: z.object({ classId: zClassId, sheetId: z.string().regex(/^[A-Za-z0-9_-]{3,200}$/), nonce }),
  apply(ctx, actx, a) {
    ensureClass(ctx, a.classId, byOf(actx.requester));
    ctx.pack.classes.upsert(a.classId, { sheetId: a.sheetId }, byOf(actx.requester));
    return [];
  },
});

/**
 * Step one of every typed change: reads the words with the rules (and the clock: "thứ 5 tuần này"), checks who asks and
 * the data, then runs the change action, which asks BQL for approval. Anyone may reach it so that a person without the
 * right gets a polite answer instead of silence; the change action checks the permission again.
 */
export const commandAction = defineAction({
  id: "class.command",
  feature: FEATURE_ID,
  description: {
    vi: "Thay đổi một lớp. Ai là giáo viên chính, ai là trợ giảng của lớp (op gv): ghi ngay và đọc lại. Các việc khác ban quản lý duyệt trước khi ghi: đổi lịch học (op slots), hủy một buổi (cancel), đợt nghỉ (break), ngày bắt đầu (start), link phòng học Zoom hoặc Google Meet (zoom), bảng tính (sheet). classId: mã lớp như B1.7; text: câu của người hỏi, nguyên văn, có mã lớp.",
    en: "Changes a class. Who is its main teacher and who its assistant (op gv): recorded at once and read back. The management approves the rest before it is written: new timetable (op slots), cancel one lesson (cancel), a break (break), start date (start), class room link on Zoom or Google Meet (zoom), spreadsheet (sheet). classId: a class code such as B1.7; text: the person's own sentence, word for word, with the class code.",
  },
  examples: [
    { vi: "Vinh ơi tuần này lớp B2.2 nghỉ thứ 4 nhé", en: "B2.2 has no class this Wednesday" },
    { vi: "lớp B1.7 từ tuần sau học thứ 3, 5 lúc 19h30", en: "B1.7 moves to Tue and Thu at 19:30 from next week" },
    { vi: "lớp B2.2 nghỉ Tết từ 24/1 đến 2/2", en: "B2.2 has a break from 24/1 to 2/2" },
    { vi: "Lớp B1.7: GV chính cô Lan, trợ giảng cô Mai", en: "B1.7 teacher is Ms Lan, assistant is Ms Mai" },
  ],
  verbatim: ["text"],
  grounded: ["classId"],
  reach: "class",
  args: z.object({ op: z.enum(OPS as [Op, ...Op[]]), classId: zClassId, text: z.string().min(1).max(1000), nonce }),
  permission: ["everyone"],
  addressedOnly: true,
  hiddenFromHelp: true,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a) {
    const ctx = needCtx(actx);
    const refused = mayAsk(ctx, actx.requester, a);
    if (refused) return biMessage(refused);
    const s = settingsOf(ctx);
    let req = readRule(a.op, a.classId, a.text, todayOf(ctx), s.defaultDurationMin);
    if (!req) {
      // The rules could not read it: the AI may, for an addressed message from the management only.
      if (a.op === "zoom" || !wasAddressed(ctx, actx)) return biMessage(typeThis(a.op, { vi: "{{Me}} chưa đọc được yêu cầu này.", en: "I could not read this request." }));
      const read = await readWithAi(ctx, a.text);
      if (!read.ok) return biMessage(read.reply);
      req = read.req;
      const again = mayAsk(ctx, actx.requester, req);
      if (again) return biMessage(again);
    }
    const p = prepare(ctx, req);
    if (!p.ok) return biMessage(p.reply);
    return submit(ctx, actx, p, a.nonce);
  },
});

/**
 * The same step for a request written in free words and for the guide: offered only to the people who may change a class
 * (a GV only for the class room link of their own class, which `mayAsk` checks), so nobody else is shown or offered it.
 * The typed command keeps `class.command`, which answers everyone else politely.
 */
export const requestAction = defineAction({ ...commandAction, id: "class.request", permission: [...PERMISSION, "role:gv(own-class)"], scope: (a) => a.classId, hiddenFromHelp: false });

/**
 * A timetable request the rules do not know ("B2.2 từ tháng 1 học tối thứ 4 8h"), from BQL or admin. Only a message
 * addressed to the bot goes to the AI; its reading is shown as the same preview approval. Chat that merely mentions a
 * class gets no answer.
 */
export const freeformAction = defineAction({
  id: "class.freeform",
  talk: true,
  feature: FEATURE_ID,
  args: z.object({ text: z.string().min(1).max(1000), nonce }),
  permission: [...PERMISSION],
  addressedOnly: true,
  hiddenFromHelp: true,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a) {
    const ctx = needCtx(actx);
    if (!wasAddressed(ctx, actx)) return {};
    const read = await readWithAi(ctx, a.text);
    if (!read.ok) return biMessage(read.reply);
    const p = prepare(ctx, read.req);
    if (!p.ok) return biMessage(p.reply);
    return submit(ctx, actx, p, a.nonce);
  },
});

/** "lịch lớp B2.2" / "timetable B2.2": read-only, so it may run on a guess. */
export const showAction = defineAction({
  id: "class.show",
  feature: FEATURE_ID,
  description: {
    vi: "Xem lịch học của một lớp (ngày, giờ, GV, TA, link phòng học) hoặc của mọi lớp. Chỉ đọc. classId: mã lớp như B1.7 (bỏ trống để xem mọi lớp).",
    en: "Shows a class's timetable (days, times, teacher, TA, class room link) or every class's. Read-only. classId: a class code such as B1.7 (empty for every class).",
  },
  examples: [
    { vi: "lớp B1.7 học mấy giờ", en: "when does B1.7 have class?" },
    { vi: "cho xem lịch lớp B2.2", en: "show me the B2.2 timetable" },
  ],
  readOnly: true,
  grounded: ["classId"],
  reach: "read",
  args: z.object({ classId: zClassId.optional(), nonce }),
  permission: [...PERMISSION],
  noConfirm: true,
  idempotencyKey: (a) => `${a.classId ?? "all"}:${a.nonce}`,
  run(actx, a) {
    return Promise.resolve(biMessage(showText(needCtx(actx), a.classId)));
  },
});

export const timetableActions = [
  commandAction, requestAction, freeformAction, showAction, setSlotsAction, cancelSessionAction, addBreakAction, setStartDateAction, assignAction, setZoomLinkAction,
  setSheetAction,
];
