import { type Bi, type RuleIntent } from "@linglot/core";
import { EXAMPLES, FEATURE_ID } from "./engine.js";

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

export const staffIntents: RuleIntent[] = [
  // The command's name in the guide and for the AI: one entry for every change, before the per-change rules.
  {
    action: "staff.request",
    feature: FEATURE_ID,
    label: { vi: "Vai trò và giờ làm của nhân viên", en: "Staff roles and working hours" },
    example: EXAMPLES.assign,
    command: commandOf,
  },
  {
    action: "staff.list",
    feature: FEATURE_ID,
    label: { vi: "Danh sách nhân viên", en: "Staff list" },
    example: EXAMPLES.list,
  },
  { action: "staff.command", feature: FEATURE_ID, label: { vi: "Vai trò và giờ làm của nhân viên", en: "Staff roles and working hours" }, example: EXAMPLES.assign, command: commandOf },
];
