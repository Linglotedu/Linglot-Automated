import { randomUUID } from "node:crypto";
import { cutOriginal, type RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** A class code on folded text, as a named group so a guess takes it again from the typed words. */
const CLS = String.raw`(?<cls>[abc][12]\.\d+|ie\s?\d+)`;
const END = String.raw`(?:\s+(?:vay|the|a|nhi|nhe|vinh))*[\s?.!]*$`;
const PRONOUN = String.raw`(?:(?:chi|anh|em|co|thay|minh|toi)\s+)?`;
/** A student's name on folded text (letters only, as few words as fit). Group 1 where it appears. */
const NAME = String.raw`([a-z]+(?:\s+[a-z]+){0,3}?)`;
const IN_CLASS = String.raw`(?:\s+(?:o\s+|cua\s+)?lop\s+${CLS})?`;
const IN_CLASS_EN = String.raw`(?:\s+(?:in|for)\s+(?:class\s+)?${CLS})?`;

const classArgs = (m: RegExpMatchArray): Record<string, string> => (m.groups?.cls === undefined ? {} : { classId: m.groups.cls.toUpperCase().replace(/\s+/g, "") });

export const classWatchIntents: RuleIntent[] = [
  {
    // "Tuần này chị chấm bài bạn nào?"
    action: "rotation.who",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*tuan nay\s+${PRONOUN}(?:phai\s+)?cham(?:\s+tay)?\s+bai\s+(?:cua\s+)?(?:ban|em|hoc vien)\s+nao${IN_CLASS}${END}`),
      new RegExp(String.raw`^\s*(?:luot\s+)?cham tay(?:\s+tuan nay)?${IN_CLASS}${END}`),
      new RegExp(String.raw`^\s*(?:whose\s+work\s+do\s+i\s+grade|who\s+do\s+i\s+grade|hand-?graded\s+turn)(?:\s+this\s+week)?${IN_CLASS_EN}${END}`),
    ],
    args: (m) => ({ ...classArgs(m), nonce: randomUUID() }),
    label: { vi: "Lượt chấm tay tuần này", en: "This week's hand-graded turn" },
    example: { vi: "tuần này chị chấm bài bạn nào", en: "whose work do I grade this week" },
    triggers: ["tuan nay cham bai ban nao", "luot cham tay", "hand-graded turn"],
    guess: () => ({ nonce: randomUUID() }),
    command: (a) => (a.classId !== undefined ? { vi: `lượt chấm tay lớp ${str(a.classId)}`, en: `hand-graded turn for ${str(a.classId)}` } : { vi: "lượt chấm tay tuần này", en: "hand-graded turn this week" }),
  },
  {
    // "Chị chấm Minh rồi", "đã chấm xong bài lượt tuần này": read back before it is noted.
    action: "rotation.done",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*${PRONOUN}(?:da\s+)?cham(?:\s+tay)?(?:\s+xong)?\s+(?:bai\s+(?:cua\s+)?)?(?:(?:ban|em)\s+)?${NAME}\s+(?:roi|xong roi)${END}`),
      new RegExp(String.raw`^\s*${PRONOUN}(?:da\s+)?cham(?:\s+tay)?\s+xong\s+(?:bai\s+)?luot(?:\s+tuan nay)?${END}`),
      new RegExp(String.raw`^\s*i(?:'ve|\s+have)?\s+graded\s+${NAME}(?:\s+by\s+hand)?${END}`),
    ],
    args: (m, original) => {
      const name = m[1] === undefined ? "" : cutOriginal(m, original, 1);
      return { ...(name !== "" ? { student: name } : {}), nonce: randomUUID() };
    },
    label: { vi: "Báo đã chấm tay xong", en: "Say the hand grading is done" },
    example: { vi: "đã chấm <tên> rồi", en: "I graded <name>" },
    triggers: ["da cham roi", "i graded"],
    command: (a) => (a.student !== undefined ? { vi: `đã chấm ${str(a.student)} rồi`, en: `I graded ${str(a.student)}` } : { vi: "đã chấm xong lượt tuần này", en: "done with this week's hand grading" }),
  },
  {
    // "Lớp chị có bạn mới nào không?"
    action: "newstudents.list",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*lop\s+(?:${CLS}|(?:cua\s+)?(?:chi|anh|em|co|thay|minh|toi))\s+co\s+(?:ban|hoc vien|hs)\s+moi(?:\s+nao)?(?:\s+khong)?${END}`),
      new RegExp(String.raw`^\s*(?:cac\s+)?(?:ban|hoc vien|hs)\s+moi${IN_CLASS}${END}`),
      new RegExp(String.raw`^\s*(?:any\s+)?new\s+students${IN_CLASS_EN}${END}`),
    ],
    args: (m) => ({ ...classArgs(m), nonce: randomUUID() }),
    label: { vi: "Học viên mới", en: "New students" },
    example: { vi: "học viên mới lớp B2.2", en: "new students in B2.2" },
    triggers: ["hoc vien moi", "co ban moi nao khong", "new students"],
    guess: () => ({ nonce: randomUUID() }),
    command: (a) => (a.classId !== undefined ? { vi: `học viên mới lớp ${str(a.classId)}`, en: `new students in ${str(a.classId)}` } : { vi: "học viên mới", en: "new students" }),
  },
];
