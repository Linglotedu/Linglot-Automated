import { randomUUID } from "node:crypto";
import { cutOriginal, type Bi, type RuleIntent } from "@linglot/core";
import { EXAMPLES, FEATURE_ID, type Op, type StaffRole } from "./engine.js";

/** A level or a class on folded text ("b2", "b2.2", "ie9", "ielts"). The engine checks that it is a real one. */
const SCOPE = String.raw`([abc][12](?:\.\d+)?|ie\s?\d+|ielts)`;
/** A class code for the staff list, as a named group so a guess takes it again from the typed words. */
const CLS = String.raw`(?<cls>[abc][12]\.\d+|ie\s?\d+)`;
/** A time of day: "8h", "21h30", "8:00", "9am", "7h tối". */
const TIME = String.raw`\d{1,2}(?:\s*(?:h|g|:)\s*\d{0,2})?(?:\s*(?:am|pm|sang|chieu|toi))?`;
const TO = String.raw`(?:-|–|—|den|toi|to|until|till)`;
const END = String.raw`[\s.!]*$`;

/**
 * Patterns run on folded text (no diacritics, lower case); the name is cut from the original so it keeps its diacritics.
 * They only recognise which change is asked; `staff.command` finds the person, checks the data and asks for approval. A
 * change never runs on a guess: its triggers only lead to "type this".
 */
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The exact command for a request written in free words, read back for the person's 'đúng'. */
export function commandOf(a: Record<string, unknown>): Bi {
  const name = str(a.name);
  const scope = str(a.scope);
  if (a.op === "hours") return { vi: `giờ làm ${name} ${str(a.from)}-${str(a.to)}`, en: `working hours of ${name} ${str(a.from)}-${str(a.to)}` };
  const add = a.op === "assign";
  if (a.role === "staff") return add ? { vi: `thêm nhân viên ${name}`, en: `add staff ${name}` } : { vi: `bỏ nhân viên ${name}`, en: `remove staff ${name}` };
  return add ? { vi: `chuyên môn ${scope} là ${name}`, en: `head of ${scope} is ${name}` } : { vi: `bỏ chuyên môn ${scope} ${name}`, en: `remove head of ${scope} ${name}` };
}

function change(op: Op, role: StaffRole | undefined, patterns: RegExp[], groups: { scope?: number; name: number; from?: number; to?: number }, label: Bi, example: Bi, triggers: string[]): RuleIntent {
  return {
    action: "staff.command",
    feature: FEATURE_ID,
    patterns,
    args: (m, original) => ({
      op,
      ...(role !== undefined ? { role } : {}),
      ...(groups.scope !== undefined && m[groups.scope] !== undefined ? { scope: m[groups.scope] } : {}),
      name: cutOriginal(m, original, groups.name),
      ...(groups.from !== undefined ? { from: m[groups.from] } : {}),
      ...(groups.to !== undefined ? { to: m[groups.to] } : {}),
      nonce: randomUUID(),
    }),
    label,
    example,
    triggers,
    command: commandOf,
  };
}

const PLACE = String.raw`(?:(?:cua\s+)?(?:lop|trinh do)\s+)?`;
const PLACE_EN = String.raw`(?:class\s+|level\s+)?`;

export const staffIntents: RuleIntent[] = [
  // The command's name in the guide and for the AI: one entry for every change, before the per-change rules.
  {
    action: "staff.request",
    feature: FEATURE_ID,
    patterns: [],
    args: () => ({}),
    label: { vi: "Vai trò và giờ làm của nhân viên", en: "Staff roles and working hours" },
    example: EXAMPLES.assign,
    triggers: [],
    command: commandOf,
  },
  {
    action: "staff.list",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:xem\s+)?danh sach nhan (?:vien|su)(?:\s+\(?\s*(?:cua\s+)?(?:lop\s+)?${CLS}\s*\)?)?[\s.?!]*$`),
      new RegExp(String.raw`^\s*(?:show\s+)?(?:the\s+)?(?:staff\s+list|list\s+(?:of\s+)?(?:the\s+)?staff)(?:\s+\(?\s*(?:of\s+|for\s+)?(?:class\s+)?${CLS}\s*\)?)?[\s.?!]*$`),
    ],
    args: (m) => {
      const classId = m.groups?.cls?.toUpperCase().replace(/\s+/g, "");
      return { ...(classId !== undefined ? { classId } : {}), nonce: randomUUID() };
    },
    label: { vi: "Danh sách nhân viên", en: "Staff list" },
    example: EXAMPLES.list,
    triggers: ["danh sach nhan vien", "staff list", "list staff"],
    guess: () => ({ nonce: randomUUID() }),
  },
  change(
    "unassign",
    "chuyen_mon",
    [
      new RegExp(String.raw`^\s*(?:bo|xoa|go)\s+chuyen mon\s+${PLACE}${SCOPE}(?:\s+(?:la\s+|:\s*)?(.+?))?${END}`),
      new RegExp(String.raw`^\s*remove\s+(?:the\s+)?head\s+of\s+${PLACE_EN}${SCOPE}(?:\s+(.+?))?${END}`),
    ],
    { scope: 1, name: 2 },
    { vi: "Bỏ chuyên môn", en: "Remove a head of level" },
    EXAMPLES.unassign,
    ["bo chuyen mon", "remove head of"],
  ),
  change(
    "assign",
    "chuyen_mon",
    [
      new RegExp(String.raw`^\s*(?:dat\s+|giao\s+)?chuyen mon\s+${PLACE}${SCOPE}\s+(?:la\s+|:\s*)(.+?)${END}`),
      new RegExp(String.raw`^\s*(?:the\s+)?head\s+of\s+${PLACE_EN}${SCOPE}\s+is\s+(.+?)${END}`),
    ],
    { scope: 1, name: 2 },
    { vi: "Giao chuyên môn", en: "Set a head of level" },
    EXAMPLES.assign,
    ["chuyen mon la", "head of is"],
  ),
  change(
    "unassign",
    "staff",
    [new RegExp(String.raw`^\s*(?:bo|xoa)\s+nhan vien\s+(.+?)${END}`), new RegExp(String.raw`^\s*remove\s+(?:the\s+)?staff(?:\s+role|\s+member)?\s+(?:of\s+|from\s+)?(.+?)${END}`)],
    { name: 1 },
    { vi: "Bỏ vai trò nhân viên", en: "Remove the staff role" },
    EXAMPLES.removeStaff,
    ["bo nhan vien", "remove staff"],
  ),
  change(
    "assign",
    "staff",
    [new RegExp(String.raw`^\s*them\s+nhan vien\s+(.+?)${END}`), new RegExp(String.raw`^\s*add\s+(?:a\s+)?staff(?:\s+member)?\s+(.+?)${END}`)],
    { name: 1 },
    { vi: "Thêm nhân viên", en: "Add a staff member" },
    EXAMPLES.addStaff,
    ["them nhan vien", "add staff"],
  ),
  change(
    "hours",
    undefined,
    [
      new RegExp(String.raw`^\s*gio\s+lam(?:\s+viec)?\s+(?:cua\s+)?(.+?)\s*:?\s+(?:tu\s+)?(${TIME})\s*${TO}\s*(${TIME})${END}`),
      new RegExp(String.raw`^\s*(?:the\s+)?working\s+hours\s+(?:of\s+|for\s+)?(.+?)\s*:?\s+(?:are\s+|is\s+)?(?:from\s+)?(${TIME})\s*${TO}\s*(${TIME})${END}`),
    ],
    { name: 1, from: 2, to: 3 },
    { vi: "Giờ làm", en: "Working hours" },
    EXAMPLES.hours,
    ["gio lam", "working hours"],
  ),
];
