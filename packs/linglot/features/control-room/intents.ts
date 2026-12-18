import { randomUUID } from "node:crypto";
import { cutOriginal, type RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

/** Patterns run on folded text (no diacritics, lower case); values are cut from the original so they keep their diacritics (M21). */
export const controlRoomIntents: RuleIntent[] = [
  { action: "control.status", feature: FEATURE_ID, patterns: [/^\s*(trang thai|tinh hinh bot)\b/], args: () => ({ nonce: randomUUID() }) },
  {
    action: "control.sentToday",
    feature: FEATURE_ID,
    patterns: [/^\s*(bot )?da gui gi( hom nay)?( lop (\S+?))?[\s.?!]*$/],
    args: (m) => ({ ...(m[4] ? { classId: m[4].toUpperCase() } : {}), nonce: randomUUID() }),
  },
  {
    action: "control.broadcast",
    feature: FEATURE_ID,
    patterns: [/^\s*gui (cac )?nhom (.+?):\s*([\s\S]+)$/],
    args: (m, original) => ({ targets: (m[2] as string).trim(), text: cutOriginal(m, original, 3), nonce: randomUUID() }),
  },
  { action: "control.help", feature: FEATURE_ID, patterns: [/^\s*(huong dan|giup|help)[\s.?!]*$/], args: () => ({ nonce: randomUUID() }) },
];
