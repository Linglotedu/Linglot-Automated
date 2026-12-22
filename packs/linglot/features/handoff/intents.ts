
import type { RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

export const handoffIntents: RuleIntent[] = [
  {
    // "#H3 Có, thứ 6 20h": the answer to a question Vinh passed on. Typed, it runs at once; the words go to the family as written.
    action: "handoff.answer",
    feature: FEATURE_ID,
    label: { vi: "Trả lời câu hỏi của gia đình", en: "Answer a family's question" },
    example: { vi: "#H3 <câu trả lời>", en: "#H3 <the answer>" },
    command: (a) => ({ vi: `#H${str(a.code)} ${str(a.text)}`, en: `#H${str(a.code)} ${str(a.text)}` }),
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
    // Typed: the hidden twin, whose run checks the role and the classes itself (a GV's role names a class, the command may not).
    action: "watch.unanswered.typed",
    feature: FEATURE_ID,
    label: { vi: "Tin phụ huynh chưa được trả lời", en: "Unanswered parent messages" },
    example: { vi: "tin phụ huynh nào chưa được trả lời", en: "unanswered messages" },
    command: (a) => (a.classId === undefined ? { vi: "tin phụ huynh nào chưa được trả lời", en: "unanswered messages" } : { vi: `${str(a.classId)} có tin nào chưa trả lời`, en: `unanswered messages ${str(a.classId)}` }),
  },
  {
    // Suggestions for staff who mistype it (patterns are the twin's).
    action: "watch.unanswered",
    feature: FEATURE_ID,
    label: { vi: "Tin phụ huynh chưa được trả lời", en: "Unanswered parent messages" },
    example: { vi: "tin phụ huynh nào chưa được trả lời", en: "unanswered messages" },
    command: (a) => (a.classId === undefined ? { vi: "tin phụ huynh nào chưa được trả lời", en: "unanswered messages" } : { vi: `${str(a.classId)} có tin nào chưa trả lời`, en: `unanswered messages ${str(a.classId)}` }),
  },
];
