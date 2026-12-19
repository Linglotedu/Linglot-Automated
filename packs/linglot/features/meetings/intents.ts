import { randomUUID } from "node:crypto";
import { cutOriginal, type Bi, type RuleIntent } from "@linglot/core";
import { COMMAND_ACTION, EXAMPLES, REQUEST_ACTION, FEATURE_ID } from "./engine.js";

const END = String.raw`[\s.!]*$`;
const DAY = String.raw`(thu\s+\S+|chu\s+nhat)`;

/**
 * Patterns run on folded text (no diacritics, lower case). They only recognise which command is asked; `meeting.command` finds the
 * date and the people, and the approved action changes the data. A command never runs on a guess: its triggers only lead to "type this".
 */
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The exact command for a request written in free words, read back for the person's 'đúng'. */
export function commandOf(a: Record<string, unknown>): Bi {
  if (a.op === "cancel") return EXAMPLES.cancel;
  if (a.op === "attendance") return { vi: `họp: ${str(a.text)}`, en: `meeting: ${str(a.text)}` };
  const day = str(a.day);
  return day === "" ? { vi: "triệu tập họp", en: "call the meeting" } : { vi: `triệu tập họp ${day}`, en: `call the meeting ${day}` };
}

function command(op: "call" | "cancel" | "attendance", patterns: RegExp[], args: (m: RegExpMatchArray, original: string) => Record<string, unknown>, label: Bi, example: Bi, triggers: string[]): RuleIntent {
  return {
    action: COMMAND_ACTION,
    feature: FEATURE_ID,
    patterns,
    args: (m, original) => ({ op, ...args(m, original), nonce: randomUUID() }),
    label,
    example,
    triggers,
    command: commandOf,
  };
}

export const meetingsIntents: RuleIntent[] = [
  // The command's name in the guide and for the AI: one entry for every meeting command, before the per-command rules.
  {
    action: REQUEST_ACTION,
    feature: FEATURE_ID,
    patterns: [],
    args: () => ({}),
    label: { vi: "Họp chuyên môn: triệu tập, hủy, ghi vắng và muộn", en: "Staff meeting: call, cancel, record absences and lateness" },
    example: EXAMPLES.call,
    triggers: [],
    command: commandOf,
  },
  command(
    "call",
    [
      new RegExp(String.raw`^\s*(?:trieu tap|to chuc|tap hop)\s+(?:cuoc\s+)?hop(?:\s+chuyen mon)?(?:\s+(?:vao\s+)?${DAY})?${END}`),
      new RegExp(String.raw`^\s*(?:call|convene|hold|schedule)\s+(?:the\s+)?(?:(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s+)?(?:staff\s+)?meeting${END}`),
    ],
    (m) => {
      const day = m[1];
      return day !== undefined ? { day } : {};
    },
    { vi: "Triệu tập họp", en: "Call the meeting" },
    EXAMPLES.call,
    ["trieu tap hop", "call meeting"],
  ),
  command(
    "cancel",
    [new RegExp(String.raw`^\s*(?:huy|bo)\s+(?:cuoc\s+)?hop(?:\s+chuyen mon)?${END}`), new RegExp(String.raw`^\s*cancel\s+(?:the\s+)?(?:staff\s+)?meeting${END}`)],
    () => ({}),
    { vi: "Hủy họp", en: "Cancel the meeting" },
    EXAMPLES.cancel,
    ["huy hop", "cancel meeting"],
  ),
  command(
    "attendance",
    [new RegExp(String.raw`^\s*hop\s*:\s*(.+?)${END}`), new RegExp(String.raw`^\s*meeting\s*:\s*(.+?)${END}`)],
    (m, original) => ({ text: cutOriginal(m, original, 1) }),
    { vi: "Ghi ai vắng, ai muộn họp", en: "Record who was absent or late" },
    EXAMPLES.attendance,
    ["hop vang muon", "meeting absent late"],
  ),
];
