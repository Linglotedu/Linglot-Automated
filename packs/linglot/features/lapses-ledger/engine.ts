import { randomUUID } from "node:crypto";
import { isoWeekVn, vnDate, vnParts, type Bi, type FeatureCtx } from "@linglot/core";
import { vnDay } from "../../src/domain/calendar.js";
import type { LapseEntry } from "../../src/domain/lapse-decisions.js";
import type { LapseKind } from "../../src/domain/lapses.js";
import { parseHm } from "../../src/domain/text.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "lapses-ledger";

const MIN = 60_000;
const DAY = 86_400_000;

export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export const ddmmOfDate = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const ddmmOf = (d: Date): string => ddmmOfDate(vnDay(d));

/** The Vietnam instant of `hm` on `date` (yyyy-mm-dd). */
export function atTime(date: string, hm: string): Date {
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
export function recordList(ctx: Ctx, o: { owner: string; factIds: string[]; at: Date }): string {
  const id = randomUUID();
  ctx.db.prepare("INSERT INTO f_lapses_ledger_lists (id, owner, weekly, at) VALUES (?, ?, 0, ?)").run(id, o.owner, o.at.toISOString());
  const ins = ctx.db.prepare("INSERT INTO f_lapses_ledger_items (list_id, n, fact_id) VALUES (?, ?, ?)");
  o.factIds.forEach((fid, i) => ins.run(id, i + 1, fid));
  return id;
}

/** The fact each number of the person's latest list means (an old Monday list, owner "", counts for anyone). */
export function lastList(ctx: Ctx, owner: string): Map<number, string> {
  const l = ctx.db.prepare("SELECT id FROM f_lapses_ledger_lists WHERE owner IN (?, '') ORDER BY at DESC, rowid DESC LIMIT 1").get(owner) as { id: string } | undefined;
  if (!l) return new Map();
  const rows = ctx.db.prepare("SELECT n, fact_id FROM f_lapses_ledger_items WHERE list_id = ?").all(l.id) as { n: number; fact_id: string }[];
  return new Map(rows.map((r) => [r.n, r.fact_id]));
}

// --- the lines of a list ------------------------------------------------------------------------------------------------------

export type Shown = { entry: LapseEntry };

const stateText = (e: LapseEntry): Bi => {
  if (e.state === "confirmed") return { vi: " [đã xác nhận]", en: " [confirmed]" };
  if (e.state === "dismissed") return { vi: ` [đã bỏ${e.reason !== undefined ? `: ${e.reason}` : ""}]`, en: ` [dismissed${e.reason !== undefined ? `: ${e.reason}` : ""}]` };
  return { vi: "", en: "" };
};

/** One fact as a numbered line: kind, date, article, the evidence as recorded (facts only, never an amount). */
export function factLine(n: number, s: Shown): Bi {
  const e = s.entry;
  const kind = KIND_TEXT[e.kind];
  const covered: Bi = e.coveredByBot ? { vi: " ({{Me}} đã làm thay bước này)", en: " (I covered this step)" } : { vi: "", en: "" };
  const st = stateText(e);
  return {
    vi: `  ${n}. ${kind.vi}, ${ddmmOf(e.observedAt)}: ${e.rule}. ${e.evidence}${covered.vi}${st.vi}`,
    en: `  ${n}. ${kind.en}, ${ddmmOf(e.observedAt)} (${articleOf(e.rule)}): ${e.evidence}${covered.en}${st.en}`,
  };
}

/** Facts grouped by person (by name), numbered 1… in the order shown; returns the lines and the fact ids by number. */
export function groupedLines(shown: Shown[], names: Map<string, string>): { lines: Bi[]; factIds: string[] } {
  const nameOf = (id: string): string => names.get(id) ?? id;
  const people = [...new Set(shown.map((s) => s.entry.personId))].sort((a, b) => nameOf(a).localeCompare(nameOf(b), "vi"));
  const lines: Bi[] = [];
  const factIds: string[] = [];
  for (const p of people) {
    const mine = shown.filter((s) => s.entry.personId === p);
    lines.push({ vi: `${nameOf(p)} (${mine.length} việc):`, en: `${nameOf(p)} (${mine.length} item${mine.length === 1 ? "" : "s"}):` });
    for (const s of mine) {
      factIds.push(s.entry.id);
      lines.push(factLine(factIds.length, s));
    }
  }
  return { lines, factIds };
}

// --- asking: periods, kinds, people -------------------------------------------------------------------------------------------

export const PERIODS = ["week", "last-week", "month", "last-month"] as const;
export type Period = (typeof PERIODS)[number];

/** [since, until) of a period (or of the numbered month, in the latest such month not in the future) and its words. */
export function periodRange(now: Date, period: Period | undefined, month: number | undefined): { since: Date; until: Date; label: Bi } {
  const p = vnParts(now);
  if (month !== undefined) {
    const y = month > p.m ? p.y - 1 : p.y;
    return { since: vnDate(y, month, 1, 0, 0), until: month === 12 ? vnDate(y + 1, 1, 1, 0, 0) : vnDate(y, month + 1, 1, 0, 0), label: { vi: `tháng ${month}/${y}`, en: `month ${month}/${y}` } };
  }
  if (period === "week" || period === "last-week") {
    const thisMonday = atTime(mondayOfIsoWeek(isoWeekVn(now)), "00:00");
    const since = period === "week" ? thisMonday : new Date(thisMonday.getTime() - 7 * DAY);
    const until = period === "week" ? new Date(Math.max(now.getTime() + MIN, thisMonday.getTime() + 7 * DAY)) : thisMonday;
    return { since, until, label: period === "week" ? { vi: "tuần này", en: "this week" } : { vi: "tuần trước", en: "last week" } };
  }
  if (period === "last-month") {
    const y = p.m === 1 ? p.y - 1 : p.y;
    const m = p.m === 1 ? 12 : p.m - 1;
    return { since: vnDate(y, m, 1, 0, 0), until: vnDate(p.y, p.m, 1, 0, 0), label: { vi: `tháng ${m}/${y}`, en: `month ${m}/${y}` } };
  }
  const next = p.m === 12 ? vnDate(p.y + 1, 1, 1, 0, 0) : vnDate(p.y, p.m + 1, 1, 0, 0);
  return { since: vnDate(p.y, p.m, 1, 0, 0), until: next, label: { vi: `tháng ${p.m}/${p.y}`, en: `month ${p.m}/${p.y}` } };
}

/** The count of each kind in words, e.g. "báo cáo muộn 3, link Zoom muộn 2". */
export function kindCounts(entries: LapseEntry[]): Bi {
  const by = new Map<LapseKind, number>();
  for (const e of entries) by.set(e.kind, (by.get(e.kind) ?? 0) + 1);
  const parts = [...by].sort((a, b) => b[1] - a[1]);
  return { vi: parts.map(([k, n]) => `${KIND_TEXT[k].vi} ${n}`).join(", "), en: parts.map(([k, n]) => `${KIND_TEXT[k].en} ${n}`).join(", ") };
}

/** People ranked by their number of facts (most first; by name when equal), with the split by decision. */
export function rankPeople(entries: LapseEntry[], names: Map<string, string>): Bi[] {
  const nameOf = (id: string): string => names.get(id) ?? id;
  const ids = [...new Set(entries.map((e) => e.personId))];
  const mine = (id: string): LapseEntry[] => entries.filter((e) => e.personId === id);
  ids.sort((a, b) => mine(b).length - mine(a).length || nameOf(a).localeCompare(nameOf(b), "vi"));
  return ids.map((id, i) => {
    const list = mine(id);
    const n = (s: string): number => list.filter((e) => e.state === s).length;
    const kinds = kindCounts(list);
    return {
      vi: `${i + 1}. ${nameOf(id)}: ${list.length} việc (${kinds.vi}); đã xác nhận ${n("confirmed")}, chờ ${n("pending")}, đã bỏ ${n("dismissed")}`,
      en: `${i + 1}. ${nameOf(id)}: ${list.length} item${list.length === 1 ? "" : "s"} (${kinds.en}); confirmed ${n("confirmed")}, pending ${n("pending")}, dismissed ${n("dismissed")}`,
    };
  });
}

/** "22/12" or "2/1" as the same day-and-month written with two digits each; undefined when it is not a date. */
export function normalDdmm(text: string): string | undefined {
  const m = /^(\d{1,2})\s*[/.-]\s*(\d{1,2})$/u.exec(text.trim());
  if (!m) return undefined;
  const d = Number(m[1]);
  const mo = Number(m[2]);
  return d >= 1 && d <= 31 && mo >= 1 && mo <= 12 ? `${String(d).padStart(2, "0")}/${String(mo).padStart(2, "0")}` : undefined;
}

/** The facts of a kind in a period, for a person or all, newest decisions included. */
export function factsFor(ctx: Ctx, o: { since: Date; until: Date; personId?: string; kind?: LapseKind }): LapseEntry[] {
  return ctx.pack.lapseDecisions.list({ since: o.since, until: o.until, ...(o.personId !== undefined ? { personId: o.personId } : {}), ...(o.kind !== undefined ? { kind: o.kind } : {}) });
}
