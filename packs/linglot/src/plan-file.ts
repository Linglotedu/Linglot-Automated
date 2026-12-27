import type { FeatureCtx } from "@linglot/core";
import { vnDay } from "./domain/calendar.js";
import type { LinglotServices } from "./services.js";
import type { ReadTab } from "./sheets/class-sheets.js";
import { a1Of } from "./sheets/client.js";
import { parsePlanTab, type PlanDay } from "./sheets/plan-tab.js";
import { changedDays, offLine, saysHours } from "./sheets/plan-words.js";

/*
 * A change to the timetable said in the chat always counts, also when the week is in the class's file; Vinh then corrects the
 * plan himself so that both agree. A person's later change of the same cell counts over it (`calendar.says`, weekly-plan's
 * `followWords`).
 */

type Ctx = Pick<FeatureCtx<LinglotServices>, "pack" | "clock" | "log">;

/** The folded title of the teachers' plan tab. */
export const PLAN_TAB = "ke hoach";

/** The feature named in the write queue. */
const WRITER = "classes-timetable";

type Tabs = ReadonlyMap<string, ReadTab>;
type Placed = { day: PlanDay; title: string; own: boolean; raw: string | undefined; a1: string | undefined };

/** Every day of the plan from today on, with its cell: the teachers' tab first, Vinh's own copy for a week they have not written. */
function daysIn(ctx: Ctx, classId: string, tabs: Tabs): Map<string, Placed> {
  const today = vnDay(ctx.clock.now());
  const out = new Map<string, Placed>();
  const weeks = new Set<string>();
  for (const [key, own] of [[PLAN_TAB, false], [ctx.pack.sheets.ownTab(classId), true]] as const) {
    const tab = tabs.get(key);
    if (!tab) continue;
    for (const w of parsePlanTab(tab.rows, today, { joined: tab.joined }).weeks) {
      if (own && weeks.has(w.monday)) continue;
      if (!own) weeks.add(w.monday);
      for (const day of w.days) {
        if (day.date < today) continue;
        const at = day.at;
        out.set(day.date, { day, title: tab.title, own, raw: at && (tab.rows[at.row]?.[at.col] ?? ""), a1: at && a1Of(at.row + 1, at.col + 1) });
      }
    }
  }
  return out;
}

const readBoth = (ctx: Ctx, classId: string): Promise<Tabs | undefined> => ctx.pack.sheets.readTabs(classId, [PLAN_TAB, ctx.pack.sheets.ownTab(classId)]);

/** What the plan's cells say now, by day, for `calendar.says`; empty when the file cannot be read. */
export async function planTexts(ctx: Ctx, classId: string): Promise<Map<string, string>> {
  try {
    const tabs = await readBoth(ctx, classId);
    return new Map(tabs ? [...daysIn(ctx, classId, tabs)].map(([date, p]) => [date, p.day.text]) : []);
  } catch (err) {
    ctx.log.info({ classId, err: err instanceof Error ? err.message : String(err) }, "the plan could not be read now; it is corrected at the next reading");
    return new Map();
  }
}

/**
 * `days`: whose cells were corrected; `person`: those of them a person had typed; `waiting`: whose cells still say something else
 * (he only drafts now, Google did not answer, or the cell cannot be written). `unread`: the file could not be read.
 */
export type Corrected = { days: string[]; person: string[]; waiting: string[]; unread?: true; tab: string };

/**
 * Corrects the cells whose lessons are not what was said in the chat: only the lesson lines of those very days, and only while
 * the cell still says what it said then. A cell a person changed since is theirs. While he only drafts (not started for this
 * class, or paused) nothing is written: what was said counts meanwhile, and the next reading after the start corrects the file, if
 * it still holds. Switched off, the file is left as it is for good. Never throws.
 */
export async function correctPlan(ctx: Ctx, classId: string, given?: Tabs): Promise<Corrected> {
  const out: Corrected = { days: [], person: [], waiting: [], tab: "KẾ HOẠCH" };
  const mode = ctx.pack.modeOf(WRITER, classId);
  if (mode === "off") {
    ctx.pack.calendar.keepFile(classId);
    return out;
  }
  const words = ctx.pack.calendar.words(classId, vnDay(ctx.clock.now())).filter((w) => w.by !== "file" && w.keepFile !== true);
  if (words.length === 0) return out;
  let tabs: Tabs | undefined = given;
  try {
    tabs ??= await readBoth(ctx, classId);
  } catch {
    return { ...out, unread: true };
  }
  if (!tabs) return out;
  const placed = daysIn(ctx, classId, tabs);
  const open = words.filter((w) => {
    const p = placed.get(w.date);
    return p !== undefined && (w.texts.length === 0 || w.texts.includes(p.day.text));
  });
  // A day without a cell of its own (one cell over the whole holiday) cannot be corrected: writing there would change the other days.
  const mine = open.filter((w) => placed.get(w.date)?.a1 !== undefined);
  const texts = changedDays(
    [...placed.values()].map((p) => ({ date: p.day.date, text: p.day.text })),
    new Map(mine.map((w) => [w.date, w.lessons.map((l) => l.start)])),
    new Map(mine.filter((w) => w.lessons.length === 0).map((w) => [w.date, offLine(w.reason)])),
    new Map(mine.map((w) => [w.date, w.texts])),
  );
  out.waiting = open.filter((w) => !saysHours(placed.get(w.date)?.day.text ?? "", w.lessons.map((l) => l.start))).map((w) => w.date);
  if (mode === "shadow") return out;
  for (const own of [false, true]) {
    const here = [...texts].flatMap(([date, text]) => {
      const p = placed.get(date) as Placed;
      return p.own === own ? [{ date, text, p, a1: p.a1 as string, raw: p.raw as string }] : [];
    });
    const first = here[0];
    if (!first || !ctx.pack.sheets.mayWrite(classId, first.p.title)) continue;
    // What it says after the change is accepted before it is written: the next reading must not take it for a person's.
    for (const h of here) ctx.pack.calendar.acceptText(classId, h.date, [h.p.day.text, h.text]);
    const typed = here.filter((h) => h.raw !== "" && !ctx.pack.sheets.isOwn(classId, h.p.title, h.a1, h.raw)).map((h) => h.date);
    const done = await ctx.pack.sheets.writeCells(classId, first.p.title, here.map((h) => ({ a1: h.a1, value: h.text })), {
      feature: WRITER, mode, label: `lịch ${here.map((h) => h.date).join(",")}`, told: Object.fromEntries(here.map((h) => [h.a1, h.raw])),
    });
    if (done.state !== "done") continue;
    const kept = new Set((done.personChanged ?? []).map((c) => c.cell));
    out.tab = first.p.title;
    const written = here.filter((h) => !kept.has(h.a1)).map((h) => h.date);
    out.days.push(...written);
    out.person.push(...typed.filter((d) => written.includes(d)));
    out.waiting = out.waiting.filter((d) => !written.includes(d));
  }
  return out;
}
