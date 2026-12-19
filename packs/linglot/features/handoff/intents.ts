import { randomUUID } from "node:crypto";
import { cutOriginal, type RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** A class code on folded text, as a named group so a guess takes it again from the typed words. */
const CLS = String.raw`(?<cls>[abc][12]\.\d+|ie\s?\d+)`;
const classOf = (m: RegExpMatchArray): string | undefined => (m.groups?.cls === undefined ? undefined : m.groups.cls.toUpperCase().replace(/\s+/g, ""));

export const handoffIntents: RuleIntent[] = [
  {
    // "#H3 Có, thứ 6 20h": the answer to a question Vinh passed on. Typed, it runs at once; the words go to the family as written.
    action: "handoff.answer",
    feature: FEATURE_ID,
    patterns: [/^\s*(?:tra loi\s+|answer\s+)?#h(\d+)\s*[:,.\-–]?\s+(\S[\s\S]*)$/],
    args: (m, original) => ({ code: Number(m[1]), text: cutOriginal(m, original, 2), nonce: randomUUID() }),
    label: { vi: "Trả lời câu hỏi của gia đình", en: "Answer a family's question" },
    example: { vi: "#H3 <câu trả lời>", en: "#H3 <the answer>" },
    triggers: [],
    command: (a) => ({ vi: `#H${str(a.code)} ${str(a.text)}`, en: `#H${str(a.code)} ${str(a.text)}` }),
  },
  {
    // "nhắn gia đình Minh lớp B2.2: …": the teacher's words to one family's private group.
    action: "family.relay",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*nhan\s+(?:gia dinh|nhom rieng(?:\s+cua)?|phu huynh)\s+(?:ban\s+|em\s+|be\s+)?(.+?)\s+lop\s+${CLS}\s*[:\-–]\s*(\S[\s\S]*)$`),
      new RegExp(String.raw`^\s*tell\s+(?:the\s+)?(?:family|parents?)\s+of\s+(.+?)\s+(?:in\s+)?(?:class\s+)?${CLS}\s*[:\-–]\s*(\S[\s\S]*)$`),
    ],
    args: (m, original) => ({ classId: classOf(m) ?? "", student: cutOriginal(m, original, 1), text: cutOriginal(m, original, 3), nonce: randomUUID() }),
    label: { vi: "Nhắn gia đình một học viên", en: "Message a student's family" },
    example: { vi: "nhắn gia đình <tên> lớp <lớp>: <lời nhắn>", en: "tell the family of <name> in <class>: <message>" },
    triggers: [],
    command: (a) => ({
      vi: `nhắn gia đình ${str(a.student)} lớp ${str(a.classId)}: ${str(a.text)}`,
      en: `tell the family of ${str(a.student)} in ${str(a.classId)}: ${str(a.text)}`,
    }),
  },
  {
    // Typed: the hidden twin, whose run checks the role and the classes itself (a GV's role names a class, the command may not).
    action: "watch.unanswered.typed",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:lop\s+)?(?:${CLS}\s+)?(?:co\s+)?(?:tin\s+)?(?:phu huynh\s+)?(?:nao\s+)?(?:dang\s+)?(?:cho|chua\s+(?:duoc\s+|ai\s+)?)tra loi(?:\s+(?:khong|chua))?[\s?.!]*$`),
      new RegExp(String.raw`^\s*(?:which\s+|any\s+)?(?:parent\s+|family\s+)?(?:messages?\s+|questions?\s+)?(?:are\s+)?(?:still\s+)?unanswered(?:\s+(?:messages|questions))?(?:\s+(?:in\s+)?${CLS})?[\s?.!]*$`),
    ],
    args: (m) => {
      const classId = classOf(m);
      return { ...(classId === undefined ? {} : { classId }), nonce: randomUUID() };
    },
    label: { vi: "Tin phụ huynh chưa được trả lời", en: "Unanswered parent messages" },
    example: { vi: "tin phụ huynh nào chưa được trả lời", en: "unanswered messages" },
    triggers: ["tin chua tra loi", "chua duoc tra loi", "unanswered messages"],
    guess: () => ({ nonce: randomUUID() }),
    command: (a) => (a.classId === undefined ? { vi: "tin phụ huynh nào chưa được trả lời", en: "unanswered messages" } : { vi: `${str(a.classId)} có tin nào chưa trả lời`, en: `unanswered messages ${str(a.classId)}` }),
  },
  {
    // Suggestions for staff who mistype it (patterns are the twin's).
    action: "watch.unanswered",
    feature: FEATURE_ID,
    patterns: [],
    args: () => ({ nonce: randomUUID() }),
    label: { vi: "Tin phụ huynh chưa được trả lời", en: "Unanswered parent messages" },
    example: { vi: "tin phụ huynh nào chưa được trả lời", en: "unanswered messages" },
    triggers: ["tin chua tra loi", "chua duoc tra loi", "unanswered messages"],
    command: (a) => (a.classId === undefined ? { vi: "tin phụ huynh nào chưa được trả lời", en: "unanswered messages" } : { vi: `${str(a.classId)} có tin nào chưa trả lời`, en: `unanswered messages ${str(a.classId)}` }),
  },
];
