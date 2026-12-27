import { randomUUID } from "node:crypto";
import { biText, foldVi, isoWeekVn, vnDate, vnParts, type Bi, type FeatureCtx, type FeatureDb, type Mode } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import type { LapseEntry, LapseState } from "../../src/domain/lapse-decisions.js";
import { evidenceOf, type LapseKind } from "../../src/domain/lapses.js";
import { StepLedger } from "../../src/domain/steps.js";
import { parseHm } from "../../src/domain/text.js";
import { readDate } from "../../src/domain/when.js";
import { bareName } from "../../src/staff-person.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import type { LapsesLedgerSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "lapses-ledger";

const MIN = 60_000;
const DAY = 86_400_000;

const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const ddmmOfDate = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const ddmmOf = (d: Date): string => ddmmOfDate(vnDay(d));

/** The Vietnam instant of `hm` on `date` (yyyy-mm-dd). */
function atTime(date: string, hm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}

// --- words for kinds and states ----------------------------------------------------------------------------------------------

/** What a fact is about, in words BQL uses (Chương VI). */
export const KIND_TEXT: Record<LapseKind, Bi> = {
  "zoom-link-late": { vi: "link Zoom muộn", en: "Zoom link late" },
  "report-late": { vi: "báo cáo muộn", en: "report late" },
  "plan-late": { vi: "kế hoạch muộn", en: "plan late" },
  "stats-late": { vi: "thống kê muộn", en: "stats late" },
  "grading-late": { vi: "duyệt bài chấm muộn", en: "grading approval late" },
  "rotation-missed": { vi: "chưa chấm tay theo lượt", en: "hand-graded turn missed" },
  meeting: { vi: "họp", en: "meeting" },
  other: { vi: "việc khác", en: "other" },
};

/** "Điều 22" from "Điều 22: Gửi link Zoom muộn": the English line cites the article and keeps the Vietnamese title out. */
const articleOf = (rule: string): string => /^[^:]+/u.exec(rule)?.[0].trim() ?? rule;

// --- people's names -------------------------------------------------------------------------------------------------------------

/** Display names of the control group's members by Zalo id; empty when they cannot be read (logged). A person with no name shows by id. */
export async function peopleNames(ctx: Ctx): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const control = ctx.pack.pinned().controlGroupId;
  if (control === undefined) return names;
  try {
    for (const m of await ctx.pack.channel.groupMembers(control)) if (!m.isSelf && m.displayName.trim() !== "") names.set(m.id, m.displayName.trim());
  } catch (err) {
    ctx.log.warn({ err: msgOf(err) }, "the control group's members are not readable; people show by id");
  }
  return names;
}

// --- stored lists -------------------------------------------------------------------------------------------------------------

/** Remembers a numbered list: number n is `factIds[n - 1]`. (`weekly` and owner "" belong to the Monday lists of earlier versions.) */
export function recordList(ctx: Ctx, o: { owner: string; factIds: string[]; at: Date }): void {
  const id = randomUUID();
  ctx.db.prepare("INSERT INTO f_lapses_ledger_lists (id, owner, weekly, at) VALUES (?, ?, 0, ?)").run(id, o.owner, o.at.toISOString());
  const ins = ctx.db.prepare("INSERT INTO f_lapses_ledger_items (list_id, n, fact_id) VALUES (?, ?, ?)");
  o.factIds.forEach((fid, i) => ins.run(id, i + 1, fid));
}

/** The fact each number of the person's latest list means (an old Monday list, owner "", counts for anyone). */
export function lastList(ctx: Ctx, owner: string): Map<number, string> {
  const l = ctx.db.prepare("SELECT id FROM f_lapses_ledger_lists WHERE owner IN (?, '') ORDER BY at DESC, rowid DESC LIMIT 1").get(owner) as { id: string } | undefined;
  if (!l) return new Map();
  const rows = ctx.db.prepare("SELECT n, fact_id FROM f_lapses_ledger_items WHERE list_id = ?").all(l.id) as { n: number; fact_id: string }[];
  return new Map(rows.map((r) => [r.n, r.fact_id]));
}

// --- the lines of a list ------------------------------------------------------------------------------------------------------

export const itemsEn = (n: number): string => `${n} item${n === 1 ? "" : "s"}`;

/** How many are confirmed, pending and dismissed. */
export function decisionCounts(entries: LapseEntry[]): Bi {
  const n = (s: LapseState): number => entries.filter((e) => e.state === s).length;
  return {
    vi: `đã xác nhận ${n("confirmed")}, chờ ${n("pending")}, đã bỏ ${n("dismissed")}`,
    en: `confirmed ${n("confirmed")}, pending ${n("pending")}, dismissed ${n("dismissed")}`,
  };
}

const stateText = (e: LapseEntry): Bi => {
  const why = e.reason !== undefined ? `: ${e.reason}` : "";
  if (e.state === "confirmed") return { vi: " [đã xác nhận]", en: " [confirmed]" };
  if (e.state === "dismissed") return { vi: ` [đã bỏ${why}]`, en: ` [dismissed${why}]` };
  return { vi: "", en: "" };
};

/** One fact as a numbered line: kind, date, article, the evidence as recorded (facts only, never an amount). */
function factLine(n: number, e: LapseEntry, nameOf: (id: string) => string): Bi {
  const kind = KIND_TEXT[e.kind];
  const covered: Bi = e.coveredByBot ? { vi: " ({{Me}} đã làm thay bước này)", en: " (I covered this step)" } : { vi: "", en: "" };
  const st = stateText(e);
  const said = evidenceOf(e, nameOf);
  return {
    vi: `  ${n}. ${kind.vi}, ${ddmmOf(e.observedAt)}: ${e.rule}. ${said.vi}${covered.vi}${st.vi}`,
    en: `  ${n}. ${kind.en}, ${ddmmOf(e.observedAt)} (${articleOf(e.rule)}): ${said.en}${covered.en}${st.en}`,
  };
}

/** Facts grouped by person (by name), numbered 1… in the order shown; returns the lines and the fact ids by number. */
export function groupedLines(ctx: Ctx, shown: LapseEntry[], names: Map<string, string>): { lines: Bi[]; factIds: string[] } {
  const nameOf = (id: string): string => names.get(id) ?? (ctx.pack.people.nameOf(id) || id);
  const people = [...Map.groupBy(shown, (e) => e.personId)].sort(([a], [b]) => nameOf(a).localeCompare(nameOf(b), "vi"));
  const lines: Bi[] = [];
  const factIds: string[] = [];
  for (const [p, mine] of people) {
    lines.push({ vi: `${nameOf(p)} (${mine.length} việc):`, en: `${nameOf(p)} (${itemsEn(mine.length)}):` });
    for (const e of mine) {
      factIds.push(e.id);
      lines.push(factLine(factIds.length, e, nameOf));
    }
  }
  return { lines, factIds };
}

// --- asking: periods, kinds, people -------------------------------------------------------------------------------------------

export const PERIODS = ["week", "last-week", "month", "last-month"] as const;
export type Period = (typeof PERIODS)[number];

type Range = { since: Date; until: Date; label: Bi };

/** A calendar month, `m` 1–12. */
const monthRange = (y: number, m: number): Range => ({ since: vnDate(y, m, 1), until: vnDate(y, m + 1, 1), label: { vi: `tháng ${m}/${y}`, en: `month ${m}/${y}` } });

/** [since, until) of a period (or of the numbered month, in the latest such month not in the future) and its words. */
export function periodRange(now: Date, period: Period | undefined, month: number | undefined): Range {
  const p = vnParts(now);
  if (month !== undefined) return monthRange(month > p.m ? p.y - 1 : p.y, month);
  if (period === "week" || period === "last-week") {
    const thisMonday = atTime(mondayOfIsoWeek(isoWeekVn(now)), "00:00");
    if (period === "last-week") return { since: new Date(thisMonday.getTime() - 7 * DAY), until: thisMonday, label: { vi: "tuần trước", en: "last week" } };
    return { since: thisMonday, until: new Date(Math.max(now.getTime() + MIN, thisMonday.getTime() + 7 * DAY)), label: { vi: "tuần này", en: "this week" } };
  }
  if (period === "last-month") return p.m === 1 ? monthRange(p.y - 1, 12) : monthRange(p.y, p.m - 1);
  return monthRange(p.y, p.m);
}

/** The count of each kind in words, e.g. "báo cáo muộn 3, link Zoom muộn 2". */
function kindCounts(entries: LapseEntry[]): Bi {
  const parts = [...Map.groupBy(entries, (e) => e.kind)].map(([k, list]) => [k, list.length] as const).sort((a, b) => b[1] - a[1]);
  return { vi: parts.map(([k, n]) => `${KIND_TEXT[k].vi} ${n}`).join(", "), en: parts.map(([k, n]) => `${KIND_TEXT[k].en} ${n}`).join(", ") };
}

/** Each person's facts, the most first; by name when equal. */
const mostFirst = (entries: LapseEntry[], nameOf: (id: string) => string): [string, LapseEntry[]][] =>
  [...Map.groupBy(entries, (e) => e.personId)].sort(([a, x], [b, y]) => y.length - x.length || nameOf(a).localeCompare(nameOf(b), "vi"));

/** People ranked by their number of facts, with the split by decision. */
export function rankPeople(entries: LapseEntry[], names: Map<string, string>): Bi[] {
  const nameOf = (id: string): string => names.get(id) ?? id;
  return mostFirst(entries, nameOf).map(([id, list], i) => {
    const kinds = kindCounts(list);
    const counts = decisionCounts(list);
    return {
      vi: `${i + 1}. ${nameOf(id)}: ${list.length} việc (${kinds.vi}); ${counts.vi}`,
      en: `${i + 1}. ${nameOf(id)}: ${itemsEn(list.length)} (${kinds.en}); ${counts.en}`,
    };
  });
}

// --- the week's short message -------------------------------------------------------------------------------------------------

/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_lapses_ledger_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

/** The week starting on `monday`; the running week ends now. */
function weekFrom(now: Date, monday: string): Range {
  const nextMonday = atTime(addDays(monday, 7), "00:00");
  const sunday = addDays(monday, 6);
  return {
    since: atTime(monday, "00:00"),
    until: nextMonday.getTime() > now.getTime() ? new Date(now.getTime() + MIN) : nextMonday,
    label: { vi: `${ddmmOfDate(monday)} đến ${ddmmOfDate(sunday)}`, en: `${ddmmOfDate(monday)} to ${ddmmOfDate(sunday)}` },
  };
}

const lastWeek = (now: Date): Range => weekFrom(now, addDays(mondayOfIsoWeek(isoWeekVn(now)), -7));

/** What a person says to name a week: nothing or “tuần trước” (last week), “tuần này”, or a day of it (“7/12”); undefined when it is neither. */
export function weekRange(now: Date, when: string | undefined): Range | undefined {
  const text = (when ?? "").trim();
  const words = foldVi(text);
  if (/^(?:|tuan truoc|tuan roi|tuan qua|last week)$/u.test(words)) return lastWeek(now);
  if (/^(?:tuan nay|this week)$/u.test(words)) return weekFrom(now, mondayOfIsoWeek(isoWeekVn(now)));
  const day = readDate(text, vnDay(now), { past: 400 });
  return day === undefined ? undefined : weekFrom(now, mondayOfIsoWeek(isoWeekVn(atTime(day, "12:00"))));
}

/** How a teacher is named in the short message: the Zalo name from the control group, else the name the management used, else the id. */
function shownName(ctx: Ctx, id: string, names: Map<string, string>): string {
  const zalo = names.get(id);
  if (zalo !== undefined && bareName(zalo) !== "") return bareName(zalo);
  return ctx.pack.people.nameOf(id) || id;
}

/**
 * The short message about a week: one line per teacher ("Cô Lan: báo cáo muộn 2, link Zoom muộn 1", dismissed facts left
 * out); undefined when there was nothing to say.
 */
export async function weekMessage(ctx: Ctx, range: Range): Promise<Bi | undefined> {
  const names = await peopleNames(ctx);
  const live = ctx.pack.lapseDecisions.list(range).filter((e) => e.state !== "dismissed");
  const total = live.length;
  if (total === 0) return undefined;
  const label = (id: string): string => shownName(ctx, id, names);
  const lines = mostFirst(live, label).map(([id, list]) => {
    const k = kindCounts(list);
    return { vi: `- ${label(id)}: ${k.vi}`, en: `- ${label(id)}: ${k.en}` };
  });
  return ctx.templates.both("week", {
    head: { vi: `Tuần ${range.label.vi}, việc giáo viên chưa làm đúng quy chế: ${total} việc.`, en: `Week ${range.label.en}, what teachers did not do as the rules require: ${itemsEn(total)}.` },
    lines,
    hint: { vi: "Cần xem từng việc thì {{you}} nhắn “danh sách lỗi tuần trước”. {{Me}} chỉ ghi sự việc, không tính tiền.", en: "To see each item, ask for “lapses last week”. I only record what happened, never an amount." },
  });
}

/**
 * Monday 08:30 (setting `weekly`): one short message for the management in the control group about last week, counted from the
 * facts recorded; nothing on a week with none. Never sent late.
 */
async function weeklyStep(ctx: Ctx, now: Date): Promise<void> {
  const set = ctx.settings.get<LapsesLedgerSettings>();
  const week = isoWeekVn(now);
  const day = addDays(mondayOfIsoWeek(week), set.weekly.weekday - 1);
  const dueAt = atTime(day, set.weekly.at);
  const end = atTime(day, set.weekly.until);
  const until = end.getTime() > dueAt.getTime() ? end : new Date(dueAt.getTime() + MIN);
  if (now.getTime() < dueAt.getTime() || now.getTime() >= until.getTime() + 36 * 3_600_000) return;
  const control = ctx.pack.pinned().controlGroupId;
  if (control === undefined) return;
  const ledger = ledgerOf(ctx);
  // Also the send's idempotency key, after the feature id.
  const key = `lapses:week:${week}`;
  if (ledger.claim(key, { dueAt, until, now }) !== "run") return;
  try {
    const b = await weekMessage(ctx, lastWeek(now));
    if (b === undefined) {
      ledger.finish(key, "done", "no lapses last week");
      return;
    }
    ctx.send({ threadId: control, threadKind: "group", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:${key}`, priority: 3, deadline: until });
    ledger.finish(key, "done");
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/** Once a minute: the Monday message. */
export async function tick(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off") return;
  try {
    await weeklyStep(ctx, ctx.clock.now());
  } catch (err) {
    ctx.log.error({ err: msgOf(err) }, "the weekly lapse message failed");
  }
}
