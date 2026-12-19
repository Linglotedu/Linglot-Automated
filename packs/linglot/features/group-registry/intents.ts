import { randomUUID } from "node:crypto";
import type { RuleIntent } from "@linglot/core";
import { CLASS_ID_PATTERN } from "../../src/class-id.js";
import { FEATURE_ID } from "./engine.js";

const CLASS = CLASS_ID_PATTERN.source.slice(1, -1);

/**
 * Patterns run on folded text (no diacritics, lower case), in Vietnamese and English. Only the read-only list of
 * unmatched groups may run on a guess; a sync or a roster import is only suggested with the exact command.
 */
export const registryIntents: RuleIntent[] = [
  {
    action: "registry.sync",
    feature: FEATURE_ID,
    patterns: [/\bdong bo nhom\b/, /\bsync (?:the )?groups?\b/],
    args: () => ({ nonce: randomUUID() }),
    label: { vi: "Đồng bộ nhóm", en: "Sync groups" },
    example: { vi: "đồng bộ nhóm", en: "sync groups" },
    triggers: ["dong bo nhom", "sync groups", "sync"],
  },
  {
    action: "registry.listUnmatched",
    feature: FEATURE_ID,
    patterns: [/\bnhom chua khop\b/, /\bunmatched(?: groups?)?\b/],
    args: () => ({ nonce: randomUUID() }),
    label: { vi: "Nhóm chưa khớp", en: "Unmatched groups" },
    example: { vi: "nhóm chưa khớp", en: "unmatched groups" },
    triggers: ["nhom chua khop", "unmatched groups", "unmatched"],
    guess: () => ({ nonce: randomUUID() }),
  },
  {
    action: "registry.importRoster",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`\bnhap danh sach\s+(?:lop\s+)?(${CLASS})\b`, "i"),
      new RegExp(String.raw`\bimport (?:the )?(?:class )?(?:list|roster)\s+(?:(?:of|for)\s+)?(?:class\s+)?(${CLASS})\b`, "i"),
    ],
    args: (m) => ({ classId: (m[1] as string).toUpperCase(), nonce: randomUUID() }),
    label: { vi: "Nhập danh sách lớp", en: "Import a class list" },
    example: { vi: "nhập danh sách B2.2", en: "import list B2.2" },
    triggers: ["nhap danh sach", "import list"],
    command: (a) => ({ vi: `nhập danh sách ${String(a.classId)}`, en: `import list ${String(a.classId)}` }),
  },
];
