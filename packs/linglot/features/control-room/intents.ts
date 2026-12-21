import { randomUUID } from "node:crypto";
import { cutOriginal, type RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";
import { startIntents } from "./start.js";

/**
 * Patterns run on folded text (no diacritics, lower case); values are cut from the original so they keep their diacritics
 * (M21). Every command has its Vietnamese and English phrasings, a label and an example for "Did you mean…?", and
 * trigger phrases for typos. Only the read-only ones (status, what was sent, help) have `guess`, so only they may run on a
 * guess; a broadcast or a cancel is only ever suggested with the exact command to type.
 */
const commands: RuleIntent[] = [
  {
    action: "control.status",
    feature: FEATURE_ID,
    patterns: [/^\s*(trang thai|tinh hinh bot|(bot )?status)\b/],
    args: () => ({ nonce: randomUUID() }),
    label: { vi: "Trạng thái", en: "Status" },
    example: { vi: "trạng thái", en: "status" },
    triggers: ["trang thai", "tinh hinh bot", "status", "bot status"],
    guess: () => ({ nonce: randomUUID() }),
  },
  {
    action: "control.sentToday",
    feature: FEATURE_ID,
    patterns: [
      /^\s*(bot )?da gui gi( hom nay)?( lop (?<cls>\S+?))?[\s.?!]*$/,
      /^\s*what (?:was|has been|did the bot|has the bot) sent( today)?( (?:for )?class (?<cls>\S+?))?[\s.?!]*$/,
      /^\s*sent today( (?:for )?class (?<cls>\S+?))?[\s.?!]*$/,
    ],
    args: (m) => ({ ...(m.groups?.cls ? { classId: m.groups.cls.toUpperCase() } : {}), nonce: randomUUID() }),
    label: { vi: "Đã gửi gì hôm nay", en: "What was sent today" },
    example: { vi: "đã gửi gì hôm nay lớp B1.7", en: "what was sent today class B1.7" },
    triggers: ["da gui gi hom nay", "bot da gui gi", "what was sent today", "sent today"],
    command: (a) => (typeof a.classId === "string" ? { vi: `đã gửi gì hôm nay lớp ${a.classId}`, en: `what was sent today class ${a.classId}` } : { vi: "đã gửi gì hôm nay", en: "what was sent today" }),
    guess: () => ({ nonce: randomUUID() }),
  },
  {
    action: "ai.spend",
    feature: FEATURE_ID,
    patterns: [
      /^\s*(chi phi|tien) ai( thang nay)?( (la )?bao nhieu( roi)?)?( (em|vinh) oi| a| em| nhi)?[\s.?!]*$/,
      /^\s*(how much (has|did) (the )?ai cost( this month)?|ai (spending|spend|cost)( this month)?)[\s.?!]*$/,
    ],
    args: () => ({ nonce: randomUUID() }),
    label: { vi: "Chi phí AI tháng này", en: "AI spending this month" },
    example: { vi: "chi phí AI tháng này", en: "AI spending this month" },
    triggers: ["chi phi ai thang nay", "chi phi ai", "ai spending", "ai cost this month"],
    guess: () => ({ nonce: randomUUID() }),
  },
  {
    action: "control.broadcast",
    feature: FEATURE_ID,
    patterns: [/^\s*gui (cac )?nhom (.+?):\s*([\s\S]+)$/, /^\s*send to (the )?groups? (.+?):\s*([\s\S]+)$/],
    args: (m, original) => ({ targets: (m[2] as string).trim(), text: cutOriginal(m, original, 3), nonce: randomUUID() }),
    label: { vi: "Gửi thông báo tới các nhóm", en: "Send to groups" },
    example: { vi: "gửi các nhóm B1.7, B2.2: <nội dung>", en: "send to groups B1.7, B2.2: <message>" },
    triggers: ["gui cac nhom", "send to groups"],
    command: (a) => ({ vi: `gửi các nhóm ${String(a.targets)}: ${String(a.text)}`, en: `send to groups ${String(a.targets)}: ${String(a.text)}` }),
  },
  {
    action: "control.cancelHeld",
    feature: FEATURE_ID,
    patterns: [/^\s*(huy tin giu|cancel (the )?held( messages?)?)[\s.!?]*$/],
    args: () => ({ nonce: randomUUID() }),
    label: { vi: "Hủy tin giữ", en: "Cancel held" },
    example: { vi: "hủy tin giữ", en: "cancel held" },
    triggers: ["huy tin giu", "cancel held"],
  },
  {
    action: "control.stopSending",
    feature: FEATURE_ID,
    patterns: [/^\s*(dung gui|stop sending)[\s.!]*$/],
    args: () => ({ nonce: randomUUID() }),
    label: { vi: "Dừng gửi", en: "Stop sending" },
    example: { vi: "dừng gửi", en: "stop sending" },
    triggers: ["dung gui", "stop sending"],
  },
  {
    action: "control.resumeSending",
    feature: FEATURE_ID,
    patterns: [/^\s*(tiep tuc gui|resume sending)[\s.!]*$/],
    args: () => ({ nonce: randomUUID() }),
    label: { vi: "Tiếp tục gửi", en: "Resume sending" },
    example: { vi: "tiếp tục gửi", en: "resume sending" },
    triggers: ["tiep tuc gui", "resume sending"],
  },
  {
    action: "control.help",
    feature: FEATURE_ID,
    patterns: [/^\s*(huong dan|giup|help)[\s.?!]*$/, /^\s*(?:huong dan|help)\s+(?<topic>.+?)[\s.?!]*$/],
    args: (m, text) => ({ ...(m.groups?.topic ? { topic: cutOriginal(m, text, 1) } : {}), nonce: randomUUID() }),
    label: { vi: "Hướng dẫn", en: "Help" },
    example: { vi: "hướng dẫn", en: "help" },
    triggers: ["huong dan", "giup", "help"],
    guess: () => ({ nonce: randomUUID() }),
  },
  ...startIntents,
];

/**
 * The same commands from someone who may not give them: the rules are tried in order and the first whose action the person
 * may attempt wins, so these only catch people without the role. "help" is left out: anyone may ask for the generic help.
 * A refusal is never suggested or guessed (it has no label or triggers).
 */
const refusals: RuleIntent[] = commands
  .filter((i) => i.action !== "control.help")
  .map((i) => ({ action: "control.refuse", feature: FEATURE_ID, patterns: i.patterns, args: () => ({ nonce: randomUUID() }) }));

export const controlRoomIntents: RuleIntent[] = [...commands, ...refusals];
