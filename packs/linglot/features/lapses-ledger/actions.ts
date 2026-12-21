import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, foldVi, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { notDone, saidBy, staffTool } from "../../src/coping.js";
import { vnDay } from "../../src/domain/calendar.js";
import type { LapseEntry } from "../../src/domain/lapse-decisions.js";
import { LAPSE_KINDS } from "../../src/domain/lapses.js";
import { readDate } from "../../src/domain/when.js";
import { almostNamed, resolveName } from "../../src/matching.js";
import { bareName } from "../../src/staff-person.js";
import {
  FEATURE_ID,
  KIND_TEXT,
  ddmmOfDate,
  factsFor,
  groupedLines,
  lastList,
  peopleNames,
  periodRange,
  PERIODS,
  rankPeople,
  recordList,
  weekMessage,
  weekRange,
  type Ctx,
} from "./engine.js";
import type { LapsesLedgerSettings } from "./settings.js";

export const DECIDE_APPLY = "lapse.decide.apply";

const nonce = z.string().min(1).default(() => randomUUID());
/** Lapses are for BQL only (feature design §1.7). Reach `system`: a GV or TA is refused, and a family place is answered by DM. */
const BQL_ONLY = ["role:bql", "role:admin"] as const;
const TRIAL: Bi = { vi: "(Chế độ thử) ", en: "(Trial mode) " };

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
async function findPerson(ctx: Ctx, typed: string, factPeople: string[]): Promise<{ ok: true; id: string; name: string } | { ok: false; reply: Bi; options: string[] }> {
  const names = await peopleNames(ctx);
  const ids = [...new Set([...names.keys(), ...factPeople])];
  const roster = ids.map((id) => ({ id, name: bareName(names.get(id) ?? id) || (names.get(id) ?? id) }));
  const wanted = bareName(typed) || typed;
  const r = resolveName(wanted, roster);
  const slip = r.ok || r.options.length > 0 ? [] : almostNamed(wanted, roster);
  const only = r.ok ? r.student : slip.length === 1 ? slip[0] : undefined;
  if (only) return { ok: true, id: only.id, name: names.get(only.id) ?? only.name };
  const options = (r.ok ? [] : r.options.length > 0 ? r.options : slip).map((o) => names.get(o.id) ?? o.name);
  if (options.length > 0) return { ok: false, options, reply: { vi: `“${typed}” là ai ạ: ${options.join(", ")}?`, en: `Which “${typed}”: ${options.join(", ")}?` } };
  return { ok: false, options, reply: { vi: `{{Me}} chưa thấy ai tên “${typed}” ạ. Tên Zalo của người đó là gì ạ?`, en: `I see nobody called “${typed}”. What is their name on Zalo?` } };
}

export const listAction = staffTool(defineAction({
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
      if (!f.ok) return notDone(f.reply, { why: "chưa rõ là ai", need: "tên người", keep: false, facts: { candidates: f.options } });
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
      return biMessage(ctx.templates.both("list", { head, lines: ranked, more: { vi: "", en: "" }, hint: { vi: "Cần xem từng việc của ai thì {{you}} hỏi {{me}} tên người đó nhé.", en: "Ask me about a person to see each item." } }));
    }
    const set = ctx.settings.get<LapsesLedgerSettings>();
    const shown = entries.slice(0, set.maxItems).map((entry) => ({ entry }));
    const { lines, factIds } = groupedLines(shown, names);
    if (actx.mode !== "shadow") recordList(ctx, { owner: byOf(actx), factIds, at: now });
    const left = entries.length - shown.length;
    const head: Bi = { vi: `${trial.vi}Việc chưa làm đúng quy chế${what.vi}${who.vi} trong ${range.label.vi}: ${total.vi}.`, en: `${trial.en}Lapses${what.en}${who.en} in ${range.label.en}: ${total.en}.` };
    const more: Bi = left > 0 ? { vi: `Còn ${left} việc nữa chưa hiện; hỏi theo người hoặc theo loại để xem.`, en: `${left} more not shown; ask by person or by type to see them.` } : { vi: "", en: "" };
    const hint: Bi = { vi: "Việc nào đúng, việc nào bỏ thì {{you}} nói số giúp {{me}} nhé. {{Me}} chỉ ghi sự việc, không tính tiền.", en: "Tell me by number which ones stand and which to drop. I only record what happened, never an amount." };
    return biMessage(ctx.templates.both("list", { head, lines, more, hint }));
  },
}));

// --- lapses.week ------------------------------------------------------------------------------------------------------------

const weekArgs = z.object({ when: z.string().max(60).optional(), nonce });
type WeekArgs = z.infer<typeof weekArgs>;

export const weekAction = staffTool(defineAction({
  id: "lapses.week",
  feature: FEATURE_ID,
  description: {
    vi: "Tóm tắt ngắn một tuần: mỗi giáo viên mấy việc chưa làm đúng quy chế ({{me}} đã ghi: link Zoom muộn, báo cáo muộn hoặc thiếu, chưa chấm bài, chưa chấm tay theo lượt…), không liệt kê từng việc và không bao giờ tính tiền. Chỉ đọc, chỉ ban quản lý. when: tuần nào: để trống là tuần trước, “tuần này”, hoặc một ngày trong tuần đó như “7/12”. Muốn xem từng việc thì dùng lapses.list.",
    en: "A short summary of one week: how many items each teacher has that were not done as the rules require (as I recorded them: Zoom link late, report late or missing, work not marked, hand-marked turn missed…), not each item, and never an amount of money. Read-only, management only. when: which week: empty is last week, “this week”, or a day in that week such as “7/12”. For each item use lapses.list.",
  },
  examples: [
    { vi: "Tuần trước ai trễ gì?", en: "who was late with what last week?" },
    { vi: "tổng kết việc trễ tuần 7/12", en: "lapse summary for the week of 7/12" },
  ],
  readOnly: true,
  verbatim: ["when"],
  reach: "system",
  args: weekArgs,
  permission: [...BQL_ONLY],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a: WeekArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const range = weekRange(ctx.clock.now(), a.when);
    if (range === undefined) {
      return notDone({ vi: `{{Me}} chưa hiểu “${a.when ?? ""}” là tuần nào ạ. {{You}} nói “tuần trước”, “tuần này” hoặc một ngày trong tuần đó giúp {{me}} nhé.`, en: `I did not understand which week “${a.when ?? ""}” is. Say “last week”, “this week” or a day in that week.` }, { why: "chưa rõ là tuần nào", need: "tuần nào", keep: false });
    }
    const b = await weekMessage(ctx, range);
    const trial = actx.mode === "shadow" ? TRIAL : { vi: "", en: "" };
    if (b === undefined) return biMessage({ vi: `${trial.vi}Tuần ${range.label.vi} không có việc nào chưa làm đúng quy chế ạ.`, en: `${trial.en}No lapse was recorded for the week ${range.label.en}.` });
    return biMessage({ vi: `${trial.vi}${b.vi}`, en: `${trial.en}${b.en}` });
  },
}));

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

/** The day a lapse was: the last such day, today included ("thứ 3" is the one just gone, "22/12" never next year's). */
function pastDay(text: string, today: string): string | undefined {
  const d = readDate(text, today);
  if (d === undefined || d <= today) return d;
  const back = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)) - 7)).toISOString().slice(0, 10);
  // A weekday reads as the coming one: a week earlier it was.
  return /\d\s*[/.-]\s*\d|thang/iu.test(foldVi(text)) ? `${Number(d.slice(0, 4)) - 1}${d.slice(4)}` : back;
}

type Want = { decision: Decision; numbers: number[]; reason: string };

/**
 * The facts BQL means: numbers of the latest list they asked for, or a person and a date. Nothing is decided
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
      return { ok: false, reply: { vi: "{{Me}} chưa gửi {{you}} danh sách nào có số ạ. Việc của ai, hôm nào ạ?", en: "I have not sent you a numbered list yet. Whose item is it, and of which day?" } };
    }
    const missing = [...new Set(numbered.filter((n) => !list.has(n)))];
    if (missing.length > 0) {
      return { ok: false, reply: { vi: `Danh sách gần nhất không có số ${missing.join(", ")} ạ, chỉ có 1 đến ${list.size}. {{You}} nói số nào ạ?`, en: `The latest list has no number ${missing.join(", ")}; it runs 1 to ${list.size}. Which numbers do you mean?` } };
    }
    const twice = numbered.filter((n, i) => numbered.indexOf(n) !== i);
    if (wants.length > 1 && twice.length > 0) {
      return { ok: false, reply: { vi: `Số ${[...new Set(twice)].join(", ")} vừa xác nhận vừa bỏ, {{you}} chốt cái nào ạ?`, en: `Number ${[...new Set(twice)].join(", ")} is both confirmed and dismissed. Which is it?` } };
    }
    const all = ctx.pack.lapseDecisions.list({ since: new Date(0) });
    for (const w of wants) {
      for (const n of w.numbers) {
        const e = all.find((x) => x.id === list.get(n));
        if (!e) return { ok: false, reply: { vi: `Việc số ${n} không còn trong sổ ạ.`, en: `Item ${n} is no longer on record.` } };
        add(e, w.decision, w.reason, names, n);
      }
    }
  }
  if (byName) {
    const all = ctx.pack.lapseDecisions.list({ since: new Date(0) });
    const f = await findPerson(ctx, byName.person, all.map((e) => e.personId));
    if (!f.ok) return { ok: false, reply: f.reply };
    const said = pastDay(byName.date, vnDay(ctx.clock.now()));
    if (said === undefined) return { ok: false, reply: { vi: `Việc của ${f.name} hôm nào ạ?`, en: `Which day was the item of ${f.name}?` } };
    const day = ddmmOfDate(said);
    const hits = all.filter((e) => e.personId === f.id && ddmmOfDate(vnDay(e.observedAt)) === day);
    if (hits.length === 0) return { ok: false, reply: { vi: `Ngày ${day} {{me}} không ghi việc nào của ${f.name} ạ.`, en: `I have no item of ${f.name} on ${day}.` } };
    if (hits.length > 1) {
      const opts = hits.map((e) => `${KIND_TEXT[e.kind].vi} / ${KIND_TEXT[e.kind].en}`).join("; ");
      return { ok: false, reply: { vi: `${f.name} có ${hits.length} việc ngày ${day} : ${opts}. Việc nào ạ?`, en: `${f.name} has ${hits.length} items on ${day}: ${opts}. Which one?` } };
    }
    add(hits[0] as LapseEntry, byName.decision, byName.reason, names);
  }
  if (items.length === 0) return { ok: false, reply: { vi: "Việc nào ạ? {{You}} nói số trong danh sách, hoặc tên người và ngày.", en: "Which item? Say its number, or the person and the day." } };
  return { ok: true, items };
}

async function decide(actx: ActionCtx, p: Promise<Plan>): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const planned = await p;
  if (!planned.ok) return notDone(planned.reply, { why: "chưa rõ việc nào", need: "số của việc, hoặc tên người và ngày" });
  const out = await ctx.pack.run({ action: DECIDE_APPLY, args: { items: planned.items, by: byOf(actx), nonce: randomUUID() }, requester: actx.requester, agreed: true, reason: "lapse.decide" });
  return saidBy(out);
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
    if (actx.mode === "shadow") return Promise.resolve(biMessage({ vi: `${TRIAL.vi}{{Me}} hiểu rồi, bật tính năng này lên thì {{me}} mới ghi ạ.`, en: `${TRIAL.en}Understood; I record it once this feature is switched on.` }));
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
    const vi = [`{{Me}} đã ghi: xác nhận ${confirmed} việc, bỏ ${dismissed} việc. Việc đã xác nhận vào báo cáo tháng; cần đổi lại thì {{you}} bảo {{me}}.`];
    const en = [`Recorded: ${confirmed} confirmed, ${dismissed} dismissed. Confirmed items go into the monthly report; tell me to change one.`];
    if (failed.length > 0) {
      vi.push(`Không ghi được ${failed.length} việc (${listOf(failed, "vi")}). Danh sách vừa thay đổi ạ.`);
      en.push(`${failed.length} could not be recorded (${listOf(failed, "en")}). The list has just changed.`);
    }
    return Promise.resolve(biMessage({ vi: vi.join("\n"), en: en.join("\n") }));
  },
});

const numbersSchema = z.array(z.number().int().min(1).max(100)).max(40);
const confirmArgs = z.object({
  numbers: numbersSchema.optional(),
  dismissNumbers: numbersSchema.optional(),
  person: z.string().max(80).optional(),
  date: z.string().max(40).optional(),
  reason: z.string().max(300).optional(),
  dismissReason: z.string().max(300).optional(),
  nonce,
});
type ConfirmArgs = z.infer<typeof confirmArgs>;

const dismissArgs = z.object({
  numbers: numbersSchema.optional(),
  person: z.string().max(80).optional(),
  date: z.string().max(40).optional(),
  reason: z.string().max(300).optional(),
  nonce,
});
type DismissArgs = z.infer<typeof dismissArgs>;

const byNameOf = (decision: Decision, a: { person?: string | undefined; date?: string | undefined; reason?: string | undefined }) =>
  a.person !== undefined && a.person.trim() !== "" && a.date !== undefined && a.date.trim() !== "" ? { decision, person: a.person, date: a.date, reason: (a.reason ?? "").trim() } : undefined;

export const confirmAction = staffTool(defineAction({
  id: "lapse.confirm",
  feature: FEATURE_ID,
  description: {
    vi: "Ban quản lý xác nhận một hay nhiều việc chưa làm đúng quy chế trong danh sách {{me}} vừa gửi (“xác nhận 1, 3”), có thể bỏ vài việc khác trong cùng một tin (“xác nhận 1, 3; bỏ 2 vì mất điện”): {{me}} ghi ngay. numbers: số các việc xác nhận; dismissNumbers: số các việc bỏ; dismissReason: lý do bỏ nguyên văn; reason: lý do xác nhận nếu có; hoặc person (tên người nguyên văn) và date (ngày, bằng lời của họ: 22/12, hôm qua, thứ 3) khi không dùng số.",
    en: "The management confirms one or more lapses from the list I just sent (“confirm 1, 3”), and may dismiss others in the same message (“confirm 1, 3; dismiss 2 because of a power cut”): I record it at once. numbers: the numbers to confirm; dismissNumbers: the numbers to dismiss; dismissReason: the reason word for word; reason: a reason for the confirmation if given; or person (the name word for word) and date (the day in their words: 22/12, hôm qua) instead of numbers.",
  },
  examples: [
    { vi: "Xác nhận 1, 3; bỏ 2 vì mất điện", en: "confirm 1, 3; dismiss 2 because of a power cut" },
    { vi: "Xác nhận việc của cô Lan ngày 22/12", en: "confirm Lan's item of 22/12" },
  ],
  reach: "system",
  args: confirmArgs,
  permission: [...BQL_ONLY],
  noConfirm: true,
  bookkeeping: true,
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
}));

export const dismissAction = staffTool(defineAction({
  id: "lapse.dismiss",
  feature: FEATURE_ID,
  description: {
    vi: "Ban quản lý bỏ một hay nhiều việc trong danh sách {{me}} vừa gửi vì có lý do chính đáng (“bỏ 2 vì mất điện”): {{me}} ghi ngay cùng lý do. numbers: số các việc bỏ; reason: lý do nguyên văn; hoặc person (tên người nguyên văn) và date (ngày, bằng lời của họ: 22/12, hôm qua, thứ 3) khi không dùng số.",
    en: "The management dismisses one or more lapses from the list I just sent for a good reason (“dismiss 2 because of a power cut”): I record it at once with the reason. numbers: the numbers to dismiss; reason: the reason word for word; or person (the name word for word) and date (the day in their words: 22/12, hôm qua) instead of numbers.",
  },
  examples: [
    { vi: "Bỏ 2 vì mất điện", en: "dismiss 2 because of a power cut" },
    { vi: "Bỏ việc của cô Lan ngày 22/12 vì ốm", en: "dismiss Lan's item of 22/12 because she was ill" },
  ],
  reach: "system",
  args: dismissArgs,
  permission: [...BQL_ONLY],
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: () => "bỏ các việc chưa làm đúng quy chế",
  describeEn: () => "dismiss lapses",
  run(actx, a: DismissArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const wants: Want[] = [{ decision: "dismissed", numbers: a.numbers ?? [], reason: (a.reason ?? "").trim() }];
    return decide(actx, plan(ctx, byOf(actx), wants, byNameOf("dismissed", a)));
  },
}));

export const lapsesLedgerActions: AnyActionDef[] = [listAction, weekAction, confirmAction, dismissAction, decideApplyAction];
