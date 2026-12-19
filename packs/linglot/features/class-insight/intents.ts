import { randomUUID } from "node:crypto";
import type { RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** A class code on folded text, as a named group so a guess takes it again from the typed words. */
const CLS = String.raw`(?<cls>[abc][12]\.\d+|ie\s?\d+)`;
/** A level on folded text. */
const LEVEL = String.raw`(?<level>a2|b1|b2|c1|ielts)`;
const END = String.raw`(?:\s+(?:vay|the|a|nhi|nhe|vinh))*[\s?.!]*$`;
const classOf = (m: RegExpMatchArray): string => (m.groups?.cls ?? "").toUpperCase().replace(/\s+/g, "");
const levelOf = (m: RegExpMatchArray): string | undefined => (m.groups?.level === undefined ? undefined : m.groups.level.toUpperCase());

export const classInsightIntents: RuleIntent[] = [
  {
    // "Lớp nào đang chậm?": the classes behind, with why.
    action: "progress.overview",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:cac\s+)?lop\s+(?:${LEVEL}\s+)?nao\s+(?:dang\s+)?(?:bi\s+)?cham(?:\s+tien do)?(?:\s+(?:nhat|nhieu nhat))?${END}`),
      new RegExp(String.raw`^\s*which\s+(?:${LEVEL}\s+)?class(?:es)?\s+(?:are|is)\s+(?:falling\s+)?behind${END}`),
    ],
    args: (m) => ({ ...(levelOf(m) === undefined ? {} : { level: levelOf(m) }), behindOnly: true, nonce: randomUUID() }),
    label: { vi: "Lớp nào đang chậm", en: "Which classes are behind" },
    example: { vi: "lớp nào đang chậm", en: "which classes are behind" },
    triggers: ["lop nao dang cham", "which classes are behind"],
    guess: () => ({ behindOnly: true, nonce: randomUUID() }),
    command: (a) => (a.level === undefined ? { vi: "lớp nào đang chậm", en: "which classes are behind" } : { vi: `lớp ${str(a.level)} nào đang chậm`, en: `which ${str(a.level)} classes are behind` }),
  },
  {
    // "Các lớp B2 tuần này nộp bài thế nào?", "tiến độ các lớp": one line per class.
    action: "progress.overview",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:cac\s+)?lop\s+${LEVEL}\s+(?:tuan nay\s+)?(?:nop bai\s+)?(?:the nao|ra sao|sao roi)${END}`),
      new RegExp(String.raw`^\s*tien do\s+(?:nop bai\s+)?(?:cua\s+)?(?:cac\s+)?lop(?:\s+${LEVEL})?(?:\s+tuan nay)?${END}`),
      new RegExp(String.raw`^\s*(?:homework\s+)?progress\s+(?:of\s+)?(?:the\s+)?(?:${LEVEL}\s+)?classes(?:\s+this\s+week)?${END}`),
    ],
    args: (m) => ({ ...(levelOf(m) === undefined ? {} : { level: levelOf(m) }), nonce: randomUUID() }),
    label: { vi: "Tiến độ các lớp", en: "Progress of the classes" },
    example: { vi: "tiến độ các lớp B2", en: "progress of the B2 classes" },
    triggers: ["tien do cac lop", "progress of the classes"],
    command: (a) => (a.level === undefined ? { vi: "tiến độ các lớp", en: "progress of the classes" } : { vi: `tiến độ các lớp ${str(a.level)}`, en: `progress of the ${str(a.level)} classes` }),
  },
  {
    action: "class.week",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:lop\s+)?${CLS}\s+tuan nay\s+(?:the nao|ra sao|sao roi|on khong)${END}`),
      new RegExp(String.raw`^\s*how(?:'s|\s+is)\s+(?:class\s+)?${CLS}(?:\s+doing)?\s+this\s+week${END}`),
    ],
    args: (m) => ({ classId: classOf(m), nonce: randomUUID() }),
    label: { vi: "Tuần này của một lớp", en: "A class's week" },
    example: { vi: "lớp B2.2 tuần này thế nào", en: "how is B2.2 this week" },
    triggers: ["lop tuan nay the nao", "how is the class this week"],
    guess: () => ({ nonce: randomUUID() }),
    command: (a) => ({ vi: `lớp ${str(a.classId)} tuần này thế nào`, en: `how is ${str(a.classId)} this week` }),
  },
  {
    action: "week.summary",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*tuan nay(?:\s+(?:cac lop|ca trung tam))?\s+(?:on|the nao|ra sao|sao roi)(?:\s+khong)?${END}`),
      new RegExp(String.raw`^\s*tom tat\s+tuan(?:\s+nay)?${END}`),
      new RegExp(String.raw`^\s*(?:how(?:'s|\s+is)\s+the\s+week(?:\s+going)?|(?:a\s+)?summary\s+of\s+(?:the|this)\s+week|week(?:ly)?\s+summary)${END}`),
    ],
    args: () => ({ nonce: randomUUID() }),
    label: { vi: "Tóm tắt tuần này", en: "Summary of this week" },
    example: { vi: "tuần này ổn không", en: "how's the week going" },
    triggers: ["tom tat tuan nay", "weekly summary"],
    guess: () => ({ nonce: randomUUID() }),
    command: () => ({ vi: "tóm tắt tuần này", en: "summary of this week" }),
  },
  {
    action: "brief.show",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:cho\s+(?:anh|chi|em|co|thay|minh)\s+(?:xin\s+)?)?(?:brief|ghi chu truoc buoi(?:\s+hoc)?)\s+(?:lop\s+)?${CLS}(?:\s+(?:toi nay|hom nay|buoi toi))?${END}`),
      new RegExp(String.raw`^\s*(?:the\s+)?(?:pre-?class\s+)?brief\s+(?:for\s+)?(?:class\s+)?${CLS}(?:\s+(?:tonight|today))?${END}`),
    ],
    args: (m) => ({ classId: classOf(m), nonce: randomUUID() }),
    label: { vi: "Ghi chú trước buổi học", en: "Pre-class brief" },
    example: { vi: "brief lớp B2.2", en: "brief for B2.2" },
    triggers: ["brief lop", "pre-class brief"],
    guess: () => ({ nonce: randomUUID() }),
    command: (a) => ({ vi: `brief lớp ${str(a.classId)}`, en: `brief for ${str(a.classId)}` }),
  },
  {
    // "Nhắc cô lớp C1.2": reads back what waits before anything reaches the GV.
    action: "staff.remind",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*nhac\s+(?:co|thay|giao vien|gv)(?:\s+(?:cua|day))?\s+lop\s+${CLS}${END}`),
      new RegExp(String.raw`^\s*remind\s+(?:the\s+)?(?:teacher|gv)\s+of\s+(?:class\s+)?${CLS}${END}`),
    ],
    args: (m) => ({ classId: classOf(m), nonce: randomUUID() }),
    label: { vi: "Nhắc giáo viên việc đang chờ", en: "Remind a teacher of what waits" },
    example: { vi: "nhắc giáo viên lớp B2.2", en: "remind the teacher of B2.2" },
    triggers: ["nhac giao vien lop", "remind the teacher"],
    command: (a) => ({ vi: `nhắc giáo viên lớp ${str(a.classId)}`, en: `remind the teacher of ${str(a.classId)}` }),
  },
];
