
import type { RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";
import { startIntents } from "./start.js";

/** The names of the actions, for read-backs and the guide. */
const commands: RuleIntent[] = [
  {
    action: "control.status",
    feature: FEATURE_ID,
    label: { vi: "Trạng thái", en: "Status" },
    example: { vi: "trạng thái", en: "status" },
  },
  {
    action: "control.sentToday",
    feature: FEATURE_ID,
    label: { vi: "Đã gửi gì hôm nay", en: "What was sent today" },
    example: { vi: "đã gửi gì hôm nay lớp B1.7", en: "what was sent today class B1.7" },
    command: (a) => (typeof a.classId === "string" ? { vi: `đã gửi gì hôm nay lớp ${a.classId}`, en: `what was sent today class ${a.classId}` } : { vi: "đã gửi gì hôm nay", en: "what was sent today" }),
  },
  {
    action: "ai.spend",
    feature: FEATURE_ID,
    label: { vi: "Chi phí AI tháng này", en: "AI spending this month" },
    example: { vi: "chi phí AI tháng này", en: "AI spending this month" },
  },
  {
    action: "control.broadcast",
    feature: FEATURE_ID,
    label: { vi: "Gửi thông báo tới các nhóm", en: "Send to groups" },
    example: { vi: "gửi các nhóm B1.7, B2.2: <nội dung>", en: "send to groups B1.7, B2.2: <message>" },
    command: (a) => ({ vi: `gửi các nhóm ${String(a.targets)}: ${String(a.text)}`, en: `send to groups ${String(a.targets)}: ${String(a.text)}` }),
  },
  {
    action: "control.cancelHeld",
    feature: FEATURE_ID,
    label: { vi: "Hủy tin giữ", en: "Cancel held" },
    example: { vi: "hủy tin giữ", en: "cancel held" },
  },
  {
    action: "control.stopSending",
    feature: FEATURE_ID,
    label: { vi: "Dừng gửi", en: "Stop sending" },
    example: { vi: "dừng gửi", en: "stop sending" },
  },
  {
    action: "control.resumeSending",
    feature: FEATURE_ID,
    label: { vi: "Tiếp tục gửi", en: "Resume sending" },
    example: { vi: "tiếp tục gửi", en: "resume sending" },
  },
  {
    action: "control.help",
    feature: FEATURE_ID,
    label: { vi: "Hướng dẫn", en: "Help" },
    example: { vi: "hướng dẫn", en: "help" },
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
  .map((i) => ({ action: "control.refuse", feature: FEATURE_ID, }));

export const controlRoomIntents: RuleIntent[] = [...commands, ...refusals];
