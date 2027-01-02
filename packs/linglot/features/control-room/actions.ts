import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, biText, defineAction, vnDate, vnParts, type ActionCtx, type ActionResult, type Bi, type OutboxSettings } from "@linglot/core";
import { needCtx } from "../../src/common.js";
import { zSaidClass } from "../../src/class-id.js";
import { notDone, saidBy, staffTool } from "../../src/coping.js";
import { contentWords } from "../../src/words.js";
import { postAction } from "./posts.js";
import { dropRequestAction, pauseAction, startAction } from "./start.js";
import { aiSpendText, alreadyStarted, answer, cancelHeld, dropAllHeld, FEATURE_ID, holdIfLate, placeAllowed, preview, render, RESUME_IN_SHADOW, resolveTargets, sentTodayText, startBroadcast, statusText, STOPPED_REFUSAL, stopSendingText, targetsAllowed, threadKindOf, TRIAL_REFUSAL, viewOf, wentOutToday, WRONG_PLACE, type Ctx, type ReplyTo } from "./engine.js";

const nonce = z.string().min(1).default(() => randomUUID());
const PERMISSION = ["role:bql", "role:admin"] as const;

/** The same answer, as something not done: what was asked is kept. In trial mode it is a draft, like every answer here. */
const refusedAs = (r: ActionResult, why: string, need?: string): ActionResult => ({ ...r, data: { ok: false, why, ...(need !== undefined ? { need } : {}) } });

/** A read that is answered only where commands may be given. */
const readHere = <A>(text: (ctx: Ctx, a: A) => Bi) => (actx: ActionCtx, a: A): Promise<ActionResult> => {
  const ctx = needCtx(actx);
  return Promise.resolve(answer(actx, placeAllowed(ctx, actx.requester) ? text(ctx, a) : WRONG_PLACE));
};

export const statusAction = staffTool(defineAction({
  id: "control.status",
  examples: [{ vi: "Vinh ơi mọi thứ ổn không em", en: "how is everything running?" }, { vi: "Zalo có đang chạy không em", en: "is Zalo connected?" }],
  feature: FEATURE_ID,
  description: { vi: "Cho biết tình hình của Linglot: kết nối Zalo, tin đang chờ, tin đã gửi, có đang dừng gửi không.", en: "Shows how Linglot is doing: Zalo connection, messages waiting, messages sent, whether sending is stopped." },
  readOnly: true,
  args: z.object({ nonce }),
  permission: [...PERMISSION],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: readHere(statusText),
}));

const sentTodayAction = staffTool(defineAction({
  id: "control.sentToday",
  examples: [{ vi: "hôm nay gửi mấy tin rồi em", en: "how many messages went out today?" }, { vi: "nay em nhắn gì cho lớp B2.2 rồi", en: "what did you send B2.2 today?" }],
  feature: FEATURE_ID,
  description: { vi: "Liệt kê những tin Linglot đã gửi hôm nay (bao nhiêu tin, gửi đi đâu), cho tất cả hoặc cho một lớp.", en: "Lists what Linglot sent today (how many messages, where), for all classes or one class." },
  readOnly: true,
  args: z.object({ classId: zSaidClass.optional(), nonce }),
  permission: [...PERMISSION],
  noConfirm: true,
  idempotencyKey: (a) => `${a.classId ?? "all"}:${a.nonce}`,
  run: readHere((ctx, a: { classId?: string | undefined }) => sentTodayText(ctx, a.classId)),
}));

/** "Chi phí AI tháng này?": a read of the AI gateway's ledger, never a call to a provider. */
const aiSpendAction = staffTool(defineAction({
  id: "ai.spend",
  examples: [{ vi: "chi phí AI tháng này bao nhiêu rồi em?", en: "how much has AI cost this month?" }, { vi: "tháng này hết bao nhiêu tiền AI", en: "this month's AI bill?" }],
  feature: FEATURE_ID,
  description: { vi: "Cho biết chi phí AI tháng này so với giới hạn tháng, hôm nay, và của từng tính năng.", en: "Shows this month's AI spending against the monthly limit, today's, and each feature's." },
  readOnly: true,
  args: z.object({ nonce }),
  permission: [...PERMISSION],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: readHere(aiSpendText),
}));

const TIMES = 8;
/** So much of a job's description tells what it is about. */
const JOB_BEGINS = 160;
/** The times of what he sends by himself, as they are set now, nearest to the question first: he looked here for one, did not find it and guessed. */
function timesFor(ctx: Ctx, topic: string): string[] {
  const s = ctx.pack.settings;
  const asked = contentWords(topic);
  return s.scopeNames()
    .flatMap((scope) => s.fields(scope).filter((f) => f.kind === "time" && f.labelVi !== undefined).map((f) => {
      const own = s.overrides(scope).filter((o) => o.path === f.path && o.classId !== "").map((o) => `; riêng lớp ${o.classId}: ${String(o.value)}`);
      return { line: `${f.labelVi ?? ""}: ${String(f.value)}${own.join("")}`, near: contentWords(f.labelVi ?? "").filter((w) => asked.includes(w)).length };
    }))
    .filter((x) => x.near > 0)
    .sort((a, b) => b.near - a.near)
    .slice(0, TIMES)
    .map((x) => x.line);
}

/**
 * The guide ("hướng dẫn", "Vinh ơi em làm được gì?", "làm sao để gửi thông báo cho cả lớp?"): built from the action
 * registry for this person here (core `guide`), so every feature's commands appear as soon as they are declared. Open to
 * every staff role; each sees only what they may use.
 */
const helpAction = staffTool(defineAction({
  id: "control.help",
  feature: FEATURE_ID,
  description: {
    vi: "Hướng dẫn: việc {{me}} tự làm (nhắc ai, gửi gì, lúc nào), và việc người hỏi nhờ được (cách nói, ví dụ, ai duyệt, dùng ở đâu). topic: việc họ muốn biết, bằng lời của họ (bỏ trống để xem tổng quát).",
    en: "The guide: what I do by myself (whom I remind, what I send, when), and what the asker can have me do (how to say it, an example, who approves, where it works). topic: what they want to know about, in their words (empty for the overview).",
  },
  examples: [{ vi: "Vinh ơi em làm được gì?", en: "what can you do?" }, { vi: "có học sinh mới thì em làm gì?", en: "what do you do when a new student comes?" }, { vi: "làm sao để gửi thông báo cho cả lớp?", en: "how do I send a notice to a class?" }],
  readOnly: true,
  args: z.object({ topic: z.string().max(200).optional(), nonce }),
  // The guide is for every staff member, whatever class or level their role names.
  permission: ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)", "role:staff(any-class)"],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a) {
    const ctx = needCtx(actx);
    const topic = a.topic?.trim() ?? "";
    const times = timesFor(ctx, topic);
    const all = ctx.duties(actx.requester);
    const asked = topic === "" ? [] : ctx.duties(actx.requester, topic);
    return Promise.resolve(answer(actx, ctx.guide(actx.requester, { ...(topic !== "" ? { topic } : {}), self: "control.help" }), {
      ...(times.length > 0 ? { timesSetNow: times } : {}),
      // Without this he guessed what he does by himself, and told a manager that he could not do what he had been doing for days.
      ...(asked.length > 0 ? { iDoByMyself: asked.map((d) => `${d.title.vi}: ${d.description.vi}`) } : {}),
      // How each of the others begins: found by words alone, “sắp thi em có báo không” missed the job that does it.
      myOtherJobs: all.filter((d) => !asked.some((x) => x.id === d.id)).map((d) => `${d.title.vi}: ${oneLine(d.description.vi, JOB_BEGINS)}`),
      toReadOneInFull: "gọi lại control.help, topic là tên việc đó",
    }));
  },
}));

/** A stranger's words as one line: no line breaks or quote marks that could pass for someone else's message. */
const oneLine = (s: string, max: number): string => {
  const flat = s.normalize("NFC").replace(/[\p{C}\s]+/gu, " ").replace(/["“”„«»]/gu, "'").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
};
/** At most this many messages of one stranger are posted in a day; later ones are only counted. */
const PASSED_A_DAY = 3;

/**
 * Someone nobody knows writes by direct message about something real (a course, a fee, a child): their words go to the
 * control group and, as an alert, to whoever reads those. Vinh may then say he passed them on.
 */
const passOnAction = defineAction({
  id: "outsider.passOn",
  feature: FEATURE_ID,
  outsider: true,
  bookkeeping: true,
  reach: "thread",
  permission: ["everyone"],
  hiddenFromHelp: true,
  noConfirm: true,
  description: {
    vi: "Chuyển lời người ngoài nhắn riêng tới ban quản lý trong nhóm điều hành. text: lời của họ, nguyên văn. Dùng khi họ hỏi việc thật (khoá học, học phí, lịch, chuyện một bạn học viên).",
    en: "Passes an outsider's direct message on to the management in the control group. text: their words, word for word. For anything real they ask (a course, a fee, a timetable, a student).",
  },
  verbatim: ["text"],
  args: z.object({ text: z.string().min(1).max(1000), nonce }),
  idempotencyKey: (a) => a.nonce,
  run(actx, a) {
    const ctx = needCtx(actx);
    const r = actx.requester;
    const control = ctx.pack.pinned().controlGroupId;
    if (r.kind !== "person" || r.threadId !== r.zaloId || ctx.directory.rolesOf(r.zaloId).length > 0) return Promise.resolve({});
    const p = vnParts(ctx.clock.now());
    const before = (ctx.db.prepare("SELECT COUNT(*) AS n FROM p_linglot_notices WHERE kind = 'lead' AND sender_id = ? AND at >= ?").get(r.zaloId, vnDate(p.y, p.m, p.d).toISOString()) as { n: number }).n;
    const name = oneLine((ctx.db.prepare("SELECT sender_name FROM messages WHERE sender_id = ? AND sender_name <> '' ORDER BY at DESC LIMIT 1").get(r.zaloId) as { sender_name: string } | undefined)?.sender_name ?? "", 40);
    const words = oneLine(a.text, 300);
    ctx.pack.notices.add({ kind: "lead", threadId: r.threadId, senderId: r.zaloId, text: a.text, at: ctx.clock.now() });
    if (before >= PASSED_A_DAY) {
      return Promise.resolve(biMessage({ vi: "Mấy tin trước em đã chuyển cho ban quản lý rồi ạ, hôm nay em không chuyển thêm được nữa; sẽ có người nhắn lại.", en: "I have already passed on your earlier messages and cannot pass on more today; someone will get back to you." }));
    }
    const told: Bi = {
      vi: `Có người lạ, chưa xác minh, nhắn riêng cho {{me}}${name ? ` (tên Zalo: ${name})` : ""}:\n“${words}”\n{{Me}} nói đã chuyển lời; ai tư vấn được thì nhắn lại giúp {{me}} nhé.`,
      en: `A stranger, not verified, wrote to me${name ? ` (Zalo name: ${name})` : ""}:\n“${words}”\nI said I passed it on; please get back to them.`,
    };
    if (control !== undefined && actx.mode !== "shadow") actx.send({ threadId: control, threadKind: "group", ...biText(told) });
    else {
      // No control group yet, or a trial that only drafts: the alert still reaches a person.
      ctx.pack.alert({ level: "warn", key: `outsider:${r.zaloId}`, titleVi: "Có người lạ, chưa xác minh, nhắn riêng", detailVi: `${name || "Không rõ tên"}: “${words}”. Nhờ anh chị nhắn lại.`, titleEn: "A stranger, not verified, wrote", detailEn: `${name || "No name"}: “${words}”. Please get back to them.` });
    }
    return Promise.resolve(biMessage({ vi: "Dạ em đã chuyển lời cho ban quản lý của trung tâm rồi ạ, sẽ có người nhắn lại.", en: "I have passed your message on to the centre's management; someone will get back to you." }));
  },
});

const cancelHeldAction = staffTool(defineAction({
  id: "control.cancelHeld",
  reach: "system",
  examples: [{ vi: "bỏ hết mấy tin đang giữ đi em", en: "drop the held messages" }, { vi: "mấy tin chờ gửi thôi đừng gửi nữa", en: "do not send the waiting messages" }],
  feature: FEATURE_ID,
  description: { vi: "Hủy mọi tin đang được giữ lại (chờ giờ yên lặng qua hoặc chờ gửi sau), để chúng không bao giờ được gửi.", en: "Cancels every message being held back (waiting for quiet hours to end or for later), so they are never sent." },
  args: z.object({ nonce }),
  permission: [...PERMISSION],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx) {
    const ctx = needCtx(actx);
    if (!placeAllowed(ctx, actx.requester)) return Promise.resolve(answer(actx, WRONG_PLACE));
    // In shadow nothing may change: the answer only says how many there are.
    const n = cancelHeld(ctx, actx.mode !== "shadow");
    const text: Bi = n === 0 ? { vi: "Không có tin nào đang được giữ.", en: "No message is being held." }
      : actx.mode === "shadow" ? { vi: `(Chế độ thử) Đang giữ ${n} tin; chưa hủy gì.`, en: `(Trial mode) ${n} message(s) held; nothing cancelled.` }
      : { vi: `Đã hủy ${n} tin đang giữ.`, en: `Cancelled ${n} held message(s).` };
    const gone = n === 0 ? wentOutToday(ctx, actx.requester.kind === "person" ? actx.requester.threadId : "") : [];
    return Promise.resolve(answer(actx, text, gone.length === 0 ? undefined : {
      wentOut: gone,
      next: "Việc họ muốn dừng nằm trong các tin này thì đã đi rồi: nói rõ lúc mấy giờ, nhóm nào, và hỏi có thu hồi không (zalo.unsend, chỉ khi họ nói rõ). Không phải thì nói không còn gì đang giữ.",
    }));
  },
}));

/**
 * Step one of a broadcast: works out the groups and shows the preview. Nothing is queued. The preview goes to the control
 * room as an approval (`#A`); `control.broadcastSend` is what runs once it is approved.
 */
const broadcastAction = staffTool(defineAction({
  id: "control.broadcast",
  reach: "multi",
  examples: [{ vi: "nhắn lớp B1.7 là mai cả lớp nghỉ học nhé", en: "tell class B1.7 there is no class tomorrow" }, { vi: "thông báo tất cả các lớp thứ 7 trung tâm nghỉ", en: "tell every class the centre is closed on Saturday" }],
  feature: FEATURE_ID,
  description: {
    vi: "Gửi một thông báo của người quản lý vào nhóm chính của một hay nhiều lớp; nhắn riêng một gia đình thì family.relay, hỏi hay nhắn giáo viên thì notebook.ask (bản xem trước vào nhóm điều hành chờ duyệt trước khi gửi). targets: các lớp, cách nhau bằng dấu phẩy, hoặc “tất cả nhóm chính”; text: đúng nguyên văn lời cần gửi.",
    en: "Sends a manager's announcement to the main group of one or more classes; for one family use family.relay, for a teacher notebook.ask (a preview goes to the control group for approval first). targets: the classes, comma-separated, or “all main groups”; text: the exact words to send.",
  },
  verbatim: ["text"],
  args: z.object({ targets: z.string().min(1).max(300), text: z.string().min(1).max(4000), nonce }),
  permission: [...PERMISSION],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a) {
    const ctx = needCtx(actx);
    if (!placeAllowed(ctx, actx.requester)) return answer(actx, WRONG_PLACE);
    if (ctx.pack.sendingStopped()) return refusedAs(answer(actx, STOPPED_REFUSAL), "đang dừng gửi", "cho gửi trở lại (control.resumeSending)");
    const found = resolveTargets(ctx, a.targets);
    if (!found.ok) return refusedAs(answer(actx, found.reason), "chưa rõ hoặc chưa ở trong nhóm nhận tin", "nhóm nhận tin");
    // In shadow the preview is only shown as a draft: no approval is opened and nothing can be sent.
    if (actx.mode === "shadow") {
      const p = preview(viewOf(ctx), found.threadIds, a.text);
      return answer(actx, { vi: `${p.vi}\n(Chế độ thử: đây chỉ là bản nháp.)`, en: `${p.en}\n(Trial mode: this is only a draft.)` });
    }
    const out = await ctx.pack.run({
      action: "control.broadcastSend", args: { threadIds: found.threadIds, text: a.text, nonce: a.nonce }, requester: actx.requester, reason: actx.reason,
    });
    if (out.status === "awaiting_confirmation") {
      const code = out.askCode ?? "#A";
      return { ...biMessage({ vi: `{{Me}} đã đưa bản xem trước vào nhóm điều hành, chờ duyệt (${code}).`, en: `I have put the preview in the control group, waiting for approval (${code}).` }), data: { askCode: out.askCode } };
    }
    if (out.messageVi !== undefined) return saidBy(out);
    return notDone({ vi: "{{Me}} chưa gửi được tin này ạ.", en: "This message could not be sent." }, { why: `lệnh không chạy (${out.status})` });
  },
}));

/**
 * Step two, reached only through `control.broadcast`: runs after the preview was approved (in every mode). The approval
 * text is built from these very groups; the place and the groups are checked again here.
 */
const broadcastSendAction = defineAction({
  id: "control.broadcastSend",
  feature: FEATURE_ID,
  args: z.object({ threadIds: z.array(z.string().min(1)).min(1).max(300), text: z.string().min(1).max(4000), nonce }),
  permission: [...PERMISSION],
  internal: true,
  idempotencyKey: (a) => a.nonce,
  requiresApproval: { role: "bql" },
  describeVi: (a, view) => preview(view, a.threadIds, a.text).vi,
  describeEn: (a, view) => preview(view, a.threadIds, a.text).en,
  run(actx, a) {
    const ctx = needCtx(actx);
    const r = actx.requester;
    const pin = ctx.pack.pinned();
    // The people who should hear how it went: the control room and wherever the command was given (a DM stays a DM).
    const where: ReplyTo[] = [
      ...(pin.controlGroupId !== undefined ? [{ threadId: pin.controlGroupId, threadKind: "group" as const }] : []),
      ...(r.kind === "person" && r.threadId !== pin.controlGroupId ? [{ threadId: r.threadId, threadKind: threadKindOf(r) }] : []),
    ];
    const tell = (text: Bi): void => {
      for (const w of where) actx.send({ ...w, ...biText(text) });
    };
    if (actx.mode === "shadow") return Promise.resolve(biMessage({ vi: "(Chế độ thử) Chưa gửi gì.", en: "(Trial mode) Nothing sent." }));
    if (!placeAllowed(ctx, r)) return Promise.resolve(biMessage(WRONG_PLACE));
    const refusal = !targetsAllowed(ctx, a.threadIds) ? TRIAL_REFUSAL : ctx.pack.sendingStopped() ? STOPPED_REFUSAL : undefined;
    if (refusal) {
      tell(refusal);
      return Promise.resolve({ ...biMessage(refusal), data: { refused: true } });
    }
    // Safe to run twice: the same command never makes a second broadcast.
    if (alreadyStarted(ctx, a.nonce)) return Promise.resolve(biMessage({ vi: "Tin này đã được gửi đi rồi.", en: "This message has already been sent." }));
    const by = r.kind === "person" ? r.zaloId : r.kind;
    const approver = actx.approvedBy ?? by;
    const job = { threadIds: a.threadIds, text: a.text, nonce: a.nonce, by, approver, where };
    // The estimate is made now, at approval time, not when the preview was shown.
    const releaseAt = holdIfLate(ctx, job);
    if (releaseAt) {
      const quiet = ctx.pack.settings.effective<OutboxSettings>("outbox");
      tell(render(ctx, "broadcast-held", { quietStart: quiet.quietStart, quietEnd: quiet.quietEnd }));
      return Promise.resolve({ ...biMessage({ vi: "Tin được giữ tới sáng mai.", en: "The message is held until tomorrow morning." }), data: { heldUntil: releaseAt.toISOString() } });
    }
    const id = startBroadcast(ctx, job);
    return Promise.resolve({ ...biMessage({ vi: `Đang gửi tin tới ${a.threadIds.length} nhóm.`, en: `Sending the message to ${a.threadIds.length} group(s).` }), data: { broadcastId: id } });
  },
});

/**
 * "Dừng gửi" / "stop sending": the emergency stop. No approval: stopping is the safe direction. Every send except to the
 * control group and staff DMs waits, every running broadcast is cancelled and every broadcast held for the morning is
 * dropped (a resume must never start what someone meant to stop). It works in every mode but off, shadow included
 * (another feature may be live and sending), and its reply is always said aloud.
 */
const stopSendingAction = staffTool(defineAction({
  id: "control.stopSending",
  reach: "system",
  examples: [{ vi: "Vinh tạm dừng hết đi", en: "pause everything" }, { vi: "em ngừng nhắn tin ngay", en: "stop messaging now" }],
  feature: FEATURE_ID,
  description: { vi: "Dừng ngay mọi việc gửi tin của Linglot (dừng khẩn cấp), hủy các đợt gửi đang chạy.", en: "Stops all of Linglot's sending at once (emergency stop) and cancels running broadcasts." },
  args: z.object({ nonce }),
  permission: [...PERMISSION],
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run(actx) {
    const ctx = needCtx(actx);
    if (!placeAllowed(ctx, actx.requester)) return Promise.resolve(answer(actx, WRONG_PLACE));
    const r = actx.requester;
    const results = ctx.pack.stopSending(r.kind === "person" ? r.zaloId : r.kind);
    const held = dropAllHeld(ctx);
    return Promise.resolve(biMessage(stopSendingText(results, held, actx.mode === "shadow")));
  },
}));

/** "Tiếp tục gửi" / "resume sending", step one: says when nothing is stopped; otherwise asks for the approval of step two. */
const resumeSendingAction = staffTool(defineAction({
  id: "control.resumeSending",
  reach: "system",
  examples: [{ vi: "cho gửi lại đi em", en: "start sending again" }, { vi: "ổn rồi, em nhắn tin bình thường lại nhé", en: "all fine, send as usual again" }],
  feature: FEATURE_ID,
  description: { vi: "Cho Linglot gửi tin trở lại sau khi đã dừng gửi (cần ban quản lý duyệt).", en: "Lets Linglot send again after sending was stopped (needs the management's approval)." },
  args: z.object({ nonce }),
  permission: [...PERMISSION],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a) {
    const ctx = needCtx(actx);
    if (!placeAllowed(ctx, actx.requester)) return answer(actx, WRONG_PLACE);
    if (!ctx.pack.sendingStopped() && !ctx.pack.accountHeld()) return answer(actx, { vi: "{{Me}} không dừng gửi nên không có gì để tiếp tục.", en: "Sending is not stopped, so there is nothing to resume." });
    // A trial feature asks no approval, so sending again cannot be approved from here: say how to do it instead.
    if (actx.mode === "shadow") return biMessage(RESUME_IN_SHADOW);
    const out = await ctx.pack.run({ action: "control.resumeSend", args: { nonce: a.nonce }, requester: actx.requester, reason: actx.reason });
    if (out.status === "awaiting_confirmation") {
      const code = out.askCode ?? "#A";
      return biMessage({ vi: `{{Me}} đã xin ban quản lý duyệt việc gửi lại (${code}).`, en: `I have asked the management to approve sending again (${code}).` });
    }
    if (out.messageVi !== undefined) return saidBy(out);
    return notDone({ vi: "{{Me}} chưa gửi trở lại được ạ.", en: "Sending could not be resumed." }, { why: `lệnh không chạy (${out.status})`, keep: false });
  },
}));

/** Step two, reached only through `control.resumeSending` and only after its approval. */
const resumeSendAction = defineAction({
  id: "control.resumeSend",
  feature: FEATURE_ID,
  args: z.object({ nonce }),
  permission: [...PERMISSION],
  internal: true,
  idempotencyKey: (a) => a.nonce,
  requiresApproval: { role: "bql" },
  describeVi: () => "Cho {{me}} gửi tin trở lại? ({{Me}} đang dừng gửi, vì lệnh “dừng gửi” hoặc vì Zalo đã từ chối gửi tin; tin đang chờ sẽ được gửi đi.)",
  describeEn: () => "Let me send again? (Sending is stopped, by “stop sending” or because Zalo refused my messages; the messages waiting will go out.)",
  run(actx) {
    const ctx = needCtx(actx);
    if (actx.mode === "shadow") return Promise.resolve(biMessage({ vi: "(Chế độ thử) Chưa thay đổi gì.", en: "(Trial mode) Nothing changed." }));
    ctx.pack.resumeSending();
    const control = ctx.pack.pinned().controlGroupId;
    const text: Bi = { vi: "{{Me}} gửi tin trở lại như thường.", en: "I am sending again as usual." };
    if (control !== undefined) actx.send({ threadId: control, threadKind: "group", ...biText(text) });
    return Promise.resolve(biMessage(text));
  },
});

export const controlRoomActions = [
  statusAction, sentTodayAction, aiSpendAction, broadcastAction, broadcastSendAction, helpAction, passOnAction, cancelHeldAction, stopSendingAction, resumeSendingAction,
  resumeSendAction, postAction, startAction, pauseAction, dropRequestAction,
];
