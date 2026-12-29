
import type { RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

export const handoffIntents: RuleIntent[] = [
  {
    // The answer to a question Vinh passed on, mostly a reply to his message; the words go to the family as written.
    action: "handoff.answer",
    feature: FEATURE_ID,
    label: { vi: "Trả lời câu hỏi của gia đình", en: "Answer a family's question" },
    example: { vi: "trả lời <tên>: <câu trả lời>", en: "answer <name>: <the answer>" },
    command: (a) => ({ vi: `trả lời ${str(a.student) || "gia đình"}: ${str(a.text)}`, en: `answer ${str(a.student) || "the family"}: ${str(a.text)}` }),
  },
  {
    action: "handoff.settled",
    feature: FEATURE_ID,
    label: { vi: "Việc gia đình hỏi đã xong", en: "A family's question is settled" },
    example: { vi: "<tên> nộp rồi nhé, khỏi trả lời", en: "<name> has sent it, no answer needed" },
    command: (a) => ({ vi: `câu hỏi của ${str(a.student) || "gia đình"} xong rồi`, en: `the question of ${str(a.student) || "the family"} is settled` }),
  },
  {
    // "nhắn gia đình Minh lớp B2.2: …": the teacher's words to one family's private group.
    action: "family.relay",
    feature: FEATURE_ID,
    label: { vi: "Nhắn gia đình một học viên", en: "Message a student's family" },
    example: { vi: "nhắn gia đình <tên> lớp <lớp>: <lời nhắn>", en: "tell the family of <name> in <class>: <message>" },
    command: (a) => ({
      vi: `nhắn gia đình ${str(a.student)} lớp ${str(a.classId)}: ${str(a.text)}`,
      en: `tell the family of ${str(a.student)} in ${str(a.classId)}: ${str(a.text)}`,
    }),
  },
  {
    action: "watch.unanswered",
    feature: FEATURE_ID,
    label: { vi: "Tin phụ huynh chưa được trả lời", en: "Unanswered parent messages" },
    example: { vi: "tin phụ huynh nào chưa được trả lời", en: "unanswered messages" },
    command: (a) => (a.classId === undefined ? { vi: "tin phụ huynh nào chưa được trả lời", en: "unanswered messages" } : { vi: `${str(a.classId)} có tin nào chưa trả lời`, en: `unanswered messages ${str(a.classId)}` }),
  },
];
