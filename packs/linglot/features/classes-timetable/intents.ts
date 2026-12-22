
import type { Bi, RuleIntent } from "@linglot/core";
import { EXAMPLES, FEATURE_ID } from "./engine.js";

/**
 * The read-back of a request written in free words: the class and the words after it, which is exactly what the rules read
 * (the preview with the real dates comes after the 'đúng', from the change itself).
 */
export function commandOf(a: Record<string, unknown>): Bi {
  const text = typeof a.text === "string" ? a.text : "";
  const cls = typeof a.classId === "string" ? a.classId : "";
  const at = /(?:[abc][12]\.\d+|ie\s?\d+)/i.exec(text);
  const tail = (at ? text.slice(at.index + at[0].length) : text).trim();
  const line = `${cls} ${tail}`.trim();
  return { vi: line, en: line };
}

/** The command's name in the guide and for the AI: one entry for every change, before the per-change rules. */
const summary: RuleIntent = {
  action: "class.request",
  feature: FEATURE_ID,
  label: { vi: "Thay đổi lớp hoặc lịch học", en: "Change a class or its timetable" },
  example: EXAMPLES.cancel,
  command: commandOf,
};

const commands: RuleIntent[] = [
  summary,
  {
    action: "class.show",
    feature: FEATURE_ID,
    label: { vi: "Xem lịch lớp", en: "Show a class timetable" },
    example: EXAMPLES.show,
  },
  { action: "class.command", feature: FEATURE_ID, label: { vi: "Thay đổi lớp hoặc lịch học", en: "Change a class or its timetable" }, example: EXAMPLES.cancel, command: commandOf },
];
export const timetableIntents: RuleIntent[] = commands;
