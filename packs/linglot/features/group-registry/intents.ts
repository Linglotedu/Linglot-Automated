import { randomUUID } from "node:crypto";
import type { RuleIntent } from "@linglot/core";
import { CLASS_ID_PATTERN } from "../../src/class-id.js";
import { FEATURE_ID } from "./engine.js";

/** Patterns run on folded text (no diacritics, lower case). */
export const registryIntents: RuleIntent[] = [
  { action: "registry.sync", feature: FEATURE_ID, patterns: [/\bdong bo nhom\b/], args: () => ({ nonce: randomUUID() }) },
  { action: "registry.listUnmatched", feature: FEATURE_ID, patterns: [/\bnhom chua khop\b/], args: () => ({ nonce: randomUUID() }) },
  {
    action: "registry.importRoster",
    feature: FEATURE_ID,
    patterns: [new RegExp(String.raw`\bnhap danh sach\s+(?:lop\s+)?(${CLASS_ID_PATTERN.source.slice(1, -1)})\b`, "i")],
    args: (m) => ({ classId: (m[1] as string).toUpperCase(), nonce: randomUUID() }),
  },
];
