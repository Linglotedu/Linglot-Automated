import { randomUUID } from "node:crypto";
import { cutOriginal, type RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

/** Patterns run on folded text (no diacritics, lower case); values are cut from the original so they keep their diacritics (M21). */
const commands: RuleIntent[] = [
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
  { action: "control.cancelHeld", feature: FEATURE_ID, patterns: [/^\s*huy tin giu[\s.!?]*$/], args: () => ({ nonce: randomUUID() }) },
  { action: "control.help", feature: FEATURE_ID, patterns: [/^\s*(huong dan|giup|help)[\s.?!]*$/], args: () => ({ nonce: randomUUID() }) },
];

/**
 * The same commands from someone who may not give them: the rules are tried in order and the first whose action the person
 * may attempt wins, so these only catch people without the role. "help" is left out: anyone may ask for the generic help.
 */
const refusals: RuleIntent[] = commands
  .filter((i) => i.action !== "control.help")
  .map((i) => ({ action: "control.refuse", feature: FEATURE_ID, patterns: i.patterns, args: () => ({ nonce: randomUUID() }) }));

export const controlRoomIntents: RuleIntent[] = [...commands, ...refusals];
