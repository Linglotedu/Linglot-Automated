import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { vnDay } from "../../src/domain/calendar.js";
import type { LapseEntry } from "../../src/domain/lapse-decisions.js";
import { LAPSE_KINDS } from "../../src/domain/lapses.js";
import { resolveName } from "../../src/matching.js";
import {
  FEATURE_ID,
  KIND_TEXT,
  ddmmOfDate,
  factsFor,
  groupedLines,
  lastList,
  normalDdmm,
  peopleNames,
  periodRange,
  PERIODS,
  rankPeople,
  recordList,
  type Ctx,
} from "./engine.js";
import type { LapsesLedgerSettings } from "./settings.js";

export const DECIDE_APPLY = "lapse.decide.apply";

const nonce = z.string().min(1).default(() => randomUUID());
/** Lapses are for BQL only (feature design §1.7). Reach `system`: a GV or TA is refused, and a family place is answered by DM. */
const BQL_ONLY = ["role:bql", "role:admin"] as const;
const TRIAL: Bi = { vi: "(Chế độ thử: {{me}} chưa ghi quyết định nào.) ", en: "(Trial mode: no decision is stored yet.) " };

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("lapses-ledger actions need their feature context");
  return ctx;
}

const byOf = (actx: ActionCtx): string => (actx.requester.kind === "person" ? actx.requester.zaloId : actx.requester.kind);
const kindEnum = z.enum(LAPSE_KINDS);

// --- lapses.list ------------------------------------------------------------------------------------------------------------

const listArgs = z.object({
  period: z.enum(PERIODS).optional(),
  month: z.number().int().min(1).max(12).optional(),
  kind: kindEnum.optional(),
  person: z.string().max(80).optional(),
  rank: z.boolean().optional(),
  nonce,
});
type ListArgs = z.infer<typeof listArgs>;

/** A person's id by the name typed: among the control group's members and the people with facts; undefined with a reply when not sure. */
async function findPerson(ctx: Ctx, typed: string, factPeople: string[]): Promise<{ ok: true; id: string; name: string } | { ok: false; reply: Bi }> {
  const names = await peopleNames(ctx);
  const ids = [...new Set([...names.keys(), ...factPeople])];
  const roster = ids.map((id) => ({ id, name: names.get(id) ?? id }));
  const r = resolveName(typed, roster);
  if (r.ok) return { ok: true, id: r.student.id, name: r.student.name };
  if (r.options.length > 0) {
    const opts = r.options.map((o) => o.name).join(", ");
    return { ok: false, reply: { vi: `“${typed}” là ai: ${opts}? {{You}} ghi họ tên đầy đủ giúp {{me}} nhé.`, en: `Which “${typed}”: ${opts}? Please write the full name.` } };
  }
  return { ok: false, reply: { vi: `{{Me}} không thấy ai tên “${typed}”. {{You}} ghi họ tên đầy đủ giúp {{me}} nhé.`, en: `I cannot find anyone called “${typed}”. Please write the full name.` } };
}

export const listAction = defineAction({
  id: "lapses.list",
  feature: FEATURE_ID,
  description: {
    vi: "Những việc giáo viên, trợ giảng chưa làm đúng quy chế (Chương VI) mà {{me}} đã ghi nhận: trễ báo cáo buổi học, trễ link Zoom, trễ kế hoạch tuần, trễ thống kê, trễ duyệt bài chấm, chưa chấm tay theo lượt, vắng họp. Mỗi việc có ngày, điều quy chế, sự việc, đã xác nhận hay còn chờ; không bao giờ tính tiền. Chỉ đọc, chỉ ban quản lý. period: week (tuần này), last-week, month (tháng này, mặc định), last-month; month: số tháng nếu người hỏi nói “tháng 11”; kind: loại việc (report-late, zoom-link-late, plan-late, stats-late, grading-late, rotation-missed, meeting); person: tên người nguyên văn nếu hỏi về một người; rank: true khi hỏi “ai nhiều nhất” (xếp người theo số việc).",
    en: "The things teachers and assistants did not do as the rules (Chương VI) require, as I recorded them: lesson reports late, Zoom link late, weekly plan late, stats late, graded work approved late, hand-graded turn missed, meeting missed. Each has the date, the article, what happened, and whether it is confirmed or pending; never an amount of money. Read-only, management only. period: week (this week), last-week, month (this month, the default), last-month; month: the month number when “month 11” is said; kind: the type (report-late, zoom-link-late, plan-late, stats-late, grading-late, rotation-missed, meeting); person: the name word for word when asking about one person; rank: true for “who most” (people ranked by count).",
  },
  examples: [
    { vi: "Tháng này GV nào trễ báo cáo nhiều?", en: "which teacher was late with reports most this month?" },
    { vi: "Danh sách lỗi tháng 11", en: "lapses in month 11" },
  ],
  readOnly: true,
  verbatim: ["person"],
  reach: "system",
  args: listArgs,
  permission: [...BQL_ONLY],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a: ListArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const now = ctx.clock.now();
    const range = periodRange(now, a.period ?? "month", a.month);
    let personId: string | undefined;
    let personName = "";
    if (a.person !== undefined && a.person.trim() !== "") {
      const all = factsFor(ctx, { since: range.since, until: range.until });
      const f = await findPerson(ctx, a.person, all.map((e) => e.personId));
      if (!f.ok) return biMessage(f.reply);
      personId = f.id;
      personName = f.name;
    }
    const entries = factsFor(ctx, { since: range.since, until: range.until, ...(personId !== undefined ? { personId } : {}), ...(a.kind !== undefined ? { kind: a.kind } : {}) });
    const what: Bi = a.kind !== undefined ? { vi: ` (${KIND_TEXT[a.kind].vi})`, en: ` (${KIND_TEXT[a.kind].en})` } : { vi: "", en: "" };
    const who: Bi = personId !== undefined ? { vi: ` của ${personName}`, en: ` of ${personName}` } : { vi: "", en: "" };
    if (entries.length === 0) {
      return biMessage({ vi: `Không có việc nào chưa làm đúng quy chế${what.vi}${who.vi} trong ${range.label.vi}.`, en: `No lapse${what.en}${who.en} was recorded in ${range.label.en}.` });
    }
    const n = (s: string): number => entries.filter((e) => e.state === s).length;
    const total: Bi = {
      vi: `${entries.length} việc (đã xác nhận ${n("confirmed")}, chờ ${n("pending")}, đã bỏ ${n("dismissed")})`,
      en: `${entries.length} item${entries.length === 1 ? "" : "s"} (confirmed ${n("confirmed")}, pending ${n("pending")}, dismissed ${n("dismissed")})`,
    };
    const names = await peopleNames(ctx);
    const trial = actx.mode === "shadow" ? TRIAL : { vi: "", en: "" };
    if (a.rank === true) {
      const ranked = rankPeople(entries, names);
      const head: Bi = { vi: `${trial.vi}Việc chưa làm đúng quy chế${what.vi} trong ${range.label.vi}, xếp theo số việc: ${total.vi}.`, en: `${trial.en}Lapses${what.en} in ${range.label.en}, ranked by count: ${total.en}.` };
      return biMessage(ctx.templates.both("list", { head, lines: ranked, more: { vi: "", en: "" }, hint: { vi: "Muốn xem từng việc thì hỏi theo tên người, ví dụ “tháng này cô Lan trễ gì”.", en: "For each item, ask by name, e.g. “what was Lan late with this month”." } }));
    }
    const set = ctx.settings.get<LapsesLedgerSettings>();
    const shown = entries.slice(0, set.maxItems).map((entry) => ({ entry }));
    const { lines, factIds } = groupedLines(shown, names);
    if (actx.mode !== "shadow") recordList(ctx, { owner: byOf(actx), weekly: false, factIds, at: now });
    const left = entries.length - shown.length;
    const head: Bi = { vi: `${trial.vi}Việc chưa làm đúng quy chế${what.vi}${who.vi} trong ${range.label.vi}: ${total.vi}.`, en: `${trial.en}Lapses${what.en}${who.en} in ${range.label.en}: ${total.en}.` };
    const more: Bi = left > 0 ? { vi: `Còn ${left} việc nữa chưa hiện; hỏi theo người hoặc theo loại để xem.`, en: `${left} more not shown; ask by person or by type to see them.` } : { vi: "", en: "" };
    const hint: Bi = { vi: "Trả lời “xác nhận 1, 3; bỏ 2 vì <lý do>” để ghi lại. {{Me}} chỉ ghi sự việc, không tính tiền.", en: "Reply “confirm 1, 3; dismiss 2 because <reason>” to record. I only record what happened, never an amount." };
    return biMessage(ctx.templates.both("list", { head, lines, more, hint }));
  },
});

// --- lapse.confirm / lapse.dismiss (two steps: find the facts, then read back and decide) ---------------------------------

type Decision = "confirmed" | "dismissed";
type Item = { factId: string; decision: Decision; reason: string; vi: string; en: string };
type Plan = { ok: true; items: Item[] } | { ok: false; reply: Bi };

const itemSchema = z.object({ factId: z.string().min(1), decision: z.enum(["confirmed", "dismissed"]), reason: z.string().max(300), vi: z.string().max(300), en: z.string().max(300) });
const applyArgs = z.object({ items: z.array(itemSchema).min(1).max(100), by: z.string().min(1), nonce });
type ApplyArgs = z.infer<typeof applyArgs>;

const labelOf = (e: LapseEntry, name: string, n?: number): Pick<Item, "vi" | "en"> => ({
  vi: `${n !== undefined ? `${n}. ` : ""}${name}, ${ddmmOfDate(vnDay(e.observedAt))}, ${KIND_TEXT[e.kind].vi}`,
  en: `${n !== undefined ? `${n}. ` : ""}${name}, ${ddmmOfDate(vnDay(e.observedAt))}, ${KIND_TEXT[e.kind].en}`,
});

type Want = { decision: Decision; numbers: number[]; reason: string };

/**
 * The facts BQL means: numbers of their latest list (their own, or the Monday one), or a person and a date. Nothing is decided
 * here: a number not on the list, a person nobody knows, or a day with two facts is asked about, and nothing is changed.
 */
async function plan(ctx: Ctx, by: string, wants: Want[], byName: { decision: Decision; person: string; date: string; reason: string } | undefined): Promise<Plan> {
  const items: Item[] = [];
  const seen = new Set<string>();
  const add = (e: LapseEntry, decision: Decision, reason: string, names: Map<string, string>, n?: number): void => {
    if (seen.has(e.id)) return;
    seen.add(e.id);
    items.push({ factId: e.id, decision, reason, ...labelOf(e, names.get(e.personId) ?? e.personId, n) });
  };
  const names = await peopleNames(ctx);
  const numbered = wants.flatMap((w) => w.numbers);
  if (numbered.length > 0) {
    const list = lastList(ctx, by);
    if (list.size === 0) {
      return { ok: false, reply: { vi: "{{Me}} chưa gửi {{you}} danh sách nào để theo số. {{You}} chờ danh sách sáng thứ 2, hoặc hỏi “tháng này GV nào trễ báo cáo” để {{me}} liệt kê, rồi trả lời theo số.", en: "I have not sent you a numbered list yet. Wait for Monday's list, or ask “which teacher was late with reports this month” and then reply by number." } };
    }
    const missing = [...new Set(numbered.filter((n) => !list.has(n)))];
    if (missing.length > 0) {
      return { ok: false, reply: { vi: `Danh sách gần nhất không có số ${missing.join(", ")} (có 1 đến ${list.size}). {{Me}} chưa ghi gì; {{you}} xem lại số giúp {{me}} nhé.`, en: `The latest list has no number ${missing.join(", ")} (it runs 1 to ${list.size}). Nothing was recorded; please check the numbers.` } };
    }
    const twice = numbered.filter((n, i) => numbered.indexOf(n) !== i);
    if (wants.length > 1 && twice.length > 0) {
      return { ok: false, reply: { vi: `Số ${[...new Set(twice)].join(", ")} vừa xác nhận vừa bỏ. {{Me}} chưa ghi gì; {{you}} nói lại giúp {{me}} nhé.`, en: `Number ${[...new Set(twice)].join(", ")} is both confirmed and dismissed. Nothing was recorded; please say it again.` } };
    }
    const all = ctx.pack.lapseDecisions.list({ since: new Date(0) });
    for (const w of wants) {
      for (const n of w.numbers) {
        const e = all.find((x) => x.id === list.get(n));
        if (!e) return { ok: false, reply: { vi: `Việc số ${n} không còn trong sổ. {{Me}} chưa ghi gì.`, en: `Item ${n} is no longer on record. Nothing was recorded.` } };
        add(e, w.decision, w.reason, names, n);
      }
    }
  }
  if (byName) {
    const all = ctx.pack.lapseDecisions.list({ since: new Date(0) });
    const f = await findPerson(ctx, byName.person, all.map((e) => e.personId));
    if (!f.ok) return { ok: false, reply: f.reply };
    const day = normalDdmm(byName.date);
    if (day === undefined) return { ok: false, reply: { vi: `{{Me}} không đọc được ngày “${byName.date}”. {{You}} ghi dạng 22/12 giúp {{me}} nhé.`, en: `I cannot read the date “${byName.date}”. Please write it like 22/12.` } };
    const hits = all.filter((e) => e.personId === f.id && ddmmOfDate(vnDay(e.observedAt)) === day);
    if (hits.length === 0) return { ok: false, reply: { vi: `{{Me}} không thấy việc nào của ${f.name} ngày ${day}. {{Me}} chưa ghi gì.`, en: `I cannot find an item of ${f.name} on ${day}. Nothing was recorded.` } };
    if (hits.length > 1) {
      const opts = hits.map((e) => `${KIND_TEXT[e.kind].vi} / ${KIND_TEXT[e.kind].en}`).join("; ");
      return { ok: false, reply: { vi: `${f.name} có ${hits.length} việc ngày ${day} (${opts}). {{You}} hỏi danh sách rồi trả lời theo số giúp {{me}} nhé.`, en: `${f.name} has ${hits.length} items on ${day} (${opts}). Please ask for the list and reply by number.` } };
    }
    add(hits[0] as LapseEntry, byName.decision, byName.reason, names);
  }
  if (items.length === 0) return { ok: false, reply: { vi: "{{Me}} không thấy việc nào để ghi. {{You}} nói số trong danh sách, ví dụ “xác nhận 1, 3; bỏ 2 vì mất điện”.", en: "I found nothing to record. Say the numbers of the list, e.g. “confirm 1, 3; dismiss 2 because of a power cut”." } };
  return { ok: true, items };
}

async function decide(actx: ActionCtx, p: Promise<Plan>): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const planned = await p;
  if (!planned.ok) return biMessage(planned.reply);
  const out = await ctx.pack.run({ action: DECIDE_APPLY, args: { items: planned.items, by: byOf(actx), nonce: randomUUID() }, requester: actx.requester, reason: "lapse.decide" });
  return out.messageVi !== undefined ? { messageVi: out.messageVi, ...(out.messageEn !== undefined ? { messageEn: out.messageEn } : {}) } : {};
}

const listOf = (items: Item[], key: "vi" | "en"): string => items.map((i) => i[key]).join("; ");

export const decideApplyAction = defineAction({
  id: DECIDE_APPLY,
  feature: FEATURE_ID,
  args: applyArgs,
  permission: [...BQL_ONLY],
  internal: true,
  idempotencyKey: (a) => a.nonce,
  requiresApproval: (a) => ({ zaloIds: [a.by] }),
  describeVi: (a) => {
    const yes = a.items.filter((i) => i.decision === "confirmed");
    const no = a.items.filter((i) => i.decision === "dismissed");
    const reasons = [...new Set(no.map((i) => i.reason).filter((r) => r !== ""))];
    const parts = [
      ...(yes.length > 0 ? [`xác nhận ${yes.length} việc (${listOf(yes, "vi")})`] : []),
      ...(no.length > 0 ? [`bỏ ${no.length} việc (${listOf(no, "vi")})${reasons.length > 0 ? `, lý do: ${reasons.join("; ")}` : ", không ghi lý do"}`] : []),
    ];
    return `{{Me}} ghi: ${parts.join("; ")}. Đúng không ạ?`;
  },
  describeEn: (a) => {
    const yes = a.items.filter((i) => i.decision === "confirmed");
    const no = a.items.filter((i) => i.decision === "dismissed");
    const reasons = [...new Set(no.map((i) => i.reason).filter((r) => r !== ""))];
    const parts = [
      ...(yes.length > 0 ? [`confirm ${yes.length} item${yes.length === 1 ? "" : "s"} (${listOf(yes, "en")})`] : []),
      ...(no.length > 0 ? [`dismiss ${no.length} item${no.length === 1 ? "" : "s"} (${listOf(no, "en")})${reasons.length > 0 ? `, reason: ${reasons.join("; ")}` : ", no reason given"}`] : []),
    ];
    return `I will record: ${parts.join("; ")}. Is that right?`;
  },
  run(actx, a: ApplyArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (actx.mode === "shadow") return Promise.resolve(biMessage({ vi: `${TRIAL.vi}Chưa ghi gì.`, en: `${TRIAL.en}Nothing was recorded.` }));
    let confirmed = 0;
    let dismissed = 0;
    const failed: Item[] = [];
    for (const i of a.items) {
      try {
        ctx.pack.lapseDecisions.decide(i.factId, i.decision, a.by, i.reason);
        if (i.decision === "confirmed") confirmed++;
        else dismissed++;
      } catch (err) {
        ctx.log.warn({ factId: i.factId, err: err instanceof Error ? err.message : String(err) }, "a lapse decision was refused");
        failed.push(i);
      }
    }
    const vi = [`{{Me}} đã ghi: xác nhận ${confirmed} việc, bỏ ${dismissed} việc. Việc đã xác nhận vào báo cáo tháng.`];
    const en = [`Recorded: ${confirmed} confirmed, ${dismissed} dismissed. Confirmed items go into the monthly report.`];
    if (failed.length > 0) {
      vi.push(`Không ghi được ${failed.length} việc (${listOf(failed, "vi")}). {{You}} hỏi lại danh sách giúp {{me}} nhé.`);
      en.push(`${failed.length} could not be recorded (${listOf(failed, "en")}). Please ask for the list again.`);
    }
    return Promise.resolve(biMessage({ vi: vi.join("\n"), en: en.join("\n") }));
  },
});

const numbersSchema = z.array(z.number().int().min(1).max(100)).max(40);
const confirmArgs = z.object({
  numbers: numbersSchema.optional(),
  dismissNumbers: numbersSchema.optional(),
  person: z.string().max(80).optional(),
  date: z.string().max(10).optional(),
  reason: z.string().max(300).optional(),
  dismissReason: z.string().max(300).optional(),
  nonce,
});
type ConfirmArgs = z.infer<typeof confirmArgs>;

const dismissArgs = z.object({
  numbers: numbersSchema.optional(),
  person: z.string().max(80).optional(),
  date: z.string().max(10).optional(),
  reason: z.string().max(300).optional(),
  nonce,
});
type DismissArgs = z.infer<typeof dismissArgs>;

const byNameOf = (decision: Decision, a: { person?: string | undefined; date?: string | undefined; reason?: string | undefined }) =>
  a.person !== undefined && a.person.trim() !== "" && a.date !== undefined && a.date.trim() !== "" ? { decision, person: a.person, date: a.date, reason: (a.reason ?? "").trim() } : undefined;

export const confirmAction = defineAction({
  id: "lapse.confirm",
  feature: FEATURE_ID,
  description: {
    vi: "Ban quản lý xác nhận một hay nhiều việc chưa làm đúng quy chế trong danh sách {{me}} vừa gửi (“xác nhận 1, 3”), có thể bỏ vài việc khác trong cùng một tin (“xác nhận 1, 3; bỏ 2 vì mất điện”): {{me}} đọc lại, chờ “đúng” rồi mới ghi. numbers: số các việc xác nhận; dismissNumbers: số các việc bỏ; dismissReason: lý do bỏ nguyên văn; reason: lý do xác nhận nếu có; hoặc person (tên người nguyên văn) và date (ngày dạng 22/12) khi không dùng số.",
    en: "The management confirms one or more lapses from the list I just sent (“confirm 1, 3”), and may dismiss others in the same message (“confirm 1, 3; dismiss 2 because of a power cut”): I read it back, wait for “ok”, then record. numbers: the numbers to confirm; dismissNumbers: the numbers to dismiss; dismissReason: the reason word for word; reason: a reason for the confirmation if given; or person (the name word for word) and date (like 22/12) instead of numbers.",
  },
  examples: [
    { vi: "Xác nhận 1, 3; bỏ 2 vì mất điện", en: "confirm 1, 3; dismiss 2 because of a power cut" },
    { vi: "Xác nhận việc của cô Lan ngày 22/12", en: "confirm Lan's item of 22/12" },
  ],
  verbatim: ["reason", "dismissReason", "person"],
  reach: "system",
  args: confirmArgs,
  permission: [...BQL_ONLY],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: () => "xác nhận các việc chưa làm đúng quy chế",
  describeEn: () => "confirm lapses",
  run(actx, a: ConfirmArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const wants: Want[] = [
      { decision: "confirmed", numbers: a.numbers ?? [], reason: (a.reason ?? "").trim() },
      { decision: "dismissed", numbers: a.dismissNumbers ?? [], reason: (a.dismissReason ?? "").trim() },
    ];
    return decide(actx, plan(ctx, byOf(actx), wants, byNameOf("confirmed", a)));
  },
});

export const dismissAction = defineAction({
  id: "lapse.dismiss",
  feature: FEATURE_ID,
  description: {
    vi: "Ban quản lý bỏ một hay nhiều việc trong danh sách {{me}} vừa gửi vì có lý do chính đáng (“bỏ 2 vì mất điện”): {{me}} đọc lại, chờ “đúng” rồi ghi cùng lý do. numbers: số các việc bỏ; reason: lý do nguyên văn; hoặc person (tên người nguyên văn) và date (ngày dạng 22/12) khi không dùng số.",
    en: "The management dismisses one or more lapses from the list I just sent for a good reason (“dismiss 2 because of a power cut”): I read it back, wait for “ok”, then record it with the reason. numbers: the numbers to dismiss; reason: the reason word for word; or person (the name word for word) and date (like 22/12) instead of numbers.",
  },
  examples: [
    { vi: "Bỏ 2 vì mất điện", en: "dismiss 2 because of a power cut" },
    { vi: "Bỏ việc của cô Lan ngày 22/12 vì ốm", en: "dismiss Lan's item of 22/12 because she was ill" },
  ],
  verbatim: ["reason", "person"],
  reach: "system",
  args: dismissArgs,
  permission: [...BQL_ONLY],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: () => "bỏ các việc chưa làm đúng quy chế",
  describeEn: () => "dismiss lapses",
  run(actx, a: DismissArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const wants: Want[] = [{ decision: "dismissed", numbers: a.numbers ?? [], reason: (a.reason ?? "").trim() }];
    return decide(actx, plan(ctx, byOf(actx), wants, byNameOf("dismissed", a)));
  },
});

export const lapsesLedgerActions: AnyActionDef[] = [listAction, confirmAction, dismissAction, decideApplyAction];
