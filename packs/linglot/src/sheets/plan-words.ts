import { foldVi } from "@linglot/core";
import { readCell } from "./plan-tab.js";

/*
 * The plan's cells after a change said in the chat: only the lesson lines of the days concerned are touched, the homework
 * beside them stays word for word. Pure: texts in, texts out.
 */

/** A time as people write it in the plan: "20h", "19h30", "8h tối", "20:00". */
const TIME = /(?<![\d/.])\d{1,2}\s*(?:h|g(?:iờ)?|:)\s*(?:[0-5]\d)?(?:\s*(?:sáng|chiều|tối))?(?![\d\p{L}])/iu;

/** "20:00" → "20h", "19:30" → "19h30". */
export const spoken = (start: string): string => `${Number(start.slice(0, 2))}h${start.slice(3) === "00" ? "" : start.slice(3)}`;

/** The hours of the lessons a cell names; a lesson without an hour is "". */
const startsIn = (text: string): string[] => readCell(text).lessons.map((l) => l.start ?? "");

/** The cell names lessons at exactly these hours. */
export const saysHours = (text: string, starts: readonly string[]): boolean => {
  const now = startsIn(text);
  return now.length === starts.length && now.every((s, i) => s === starts[i]);
};

/** The homework a cell names. */
const work = (text: string): string => readCell(text).work.map((w) => foldVi(w.title)).sort().join("|");

const isLesson = (line: string): boolean => readCell(line).lessons.length > 0;
const isOff = (line: string): boolean => readCell(line).off;

/** The lesson of a line that also names homework ("Học buổi 15 lúc 20h, nộp Workbook 14"), and what is left without it. */
function cut(line: string): { lesson: string; rest: string } {
  const at = /[,;+]/u.exec(line);
  const [head, rest] = at ? [line.slice(0, at.index), line.slice(at.index + 1).trim()] : [line, ""];
  return rest !== "" && isLesson(head) && !isLesson(rest) ? { lesson: head.trim(), rest } : { lesson: line.trim(), rest: "" };
}

const withTime = (line: string, start: string): string => (TIME.test(line) ? line.replace(TIME, spoken(start)) : `${line.trimEnd()} lúc ${spoken(start)}`);

/**
 * The new texts of the days whose lessons should be other than their cells say. `want`: the hours of each day ([] for none);
 * `why`: what stands in a day that is off now ("Nghỉ học (ốm)"). A lesson moved to another day keeps its own line ("Học buổi
 * 15"), with the new hour. `was`: what the cell said before; when it gave these very hours it is put back word for word. A day
 * that cannot be written so that it reads right is left out: its cell stays as it is.
 */
export function changedDays(
  days: readonly { date: string; text: string }[], want: ReadonlyMap<string, readonly string[]>, why: ReadonlyMap<string, string> = new Map(), was: ReadonlyMap<string, readonly string[]> = new Map(),
): Map<string, string> {
  const out = new Map<string, string>();
  const taken: string[] = [];
  const open: { date: string; starts: readonly string[]; lines: string[] }[] = [];
  for (const d of days) {
    const starts = want.get(d.date);
    if (starts === undefined) continue;
    if (saysHours(d.text, starts)) continue;
    const former = starts.length === 0 ? undefined : was.get(d.date)?.find((t) => saysHours(t, starts) && work(t) === work(d.text));
    if (former !== undefined) {
      out.set(d.date, former);
      continue;
    }
    const now = startsIn(d.text);
    const lines = d.text.split("\n");
    if (now.length === 1 && starts.length === 1) {
      out.set(d.date, lines.map((l) => (isLesson(l) ? withTime(l, starts[0] as string) : l)).join("\n"));
      continue;
    }
    const kept: string[] = [];
    for (const l of lines) {
      if (isLesson(l)) {
        const c = cut(l);
        taken.push(c.lesson);
        if (c.rest !== "") kept.push(c.rest);
      } else if (!(starts.length > 0 && isOff(l)) && l.trim() !== "") kept.push(l);
    }
    if (starts.length === 0) out.set(d.date, [...(why.has(d.date) ? [why.get(d.date) as string] : []), ...kept].join("\n"));
    else open.push({ date: d.date, starts, lines: kept });
  }
  for (const d of open) out.set(d.date, [...d.starts.map((s) => withTime(taken.shift() ?? "Học", s)), ...d.lines].join("\n"));
  for (const [date, text] of [...out]) {
    const starts = want.get(date) as readonly string[];
    const before = days.find((d) => d.date === date)?.text ?? "";
    if (!saysHours(text, starts) || work(text) !== work(before)) out.delete(date);
  }
  return out;
}

/** "Nghỉ học" with the reason, as the plan writes a day off. */
export const offLine = (reason: string): string => (reason.trim() === "" ? "Nghỉ học" : `Nghỉ học (${reason.trim()})`);
