import { randomUUID } from "node:crypto";
import { cutOriginal, type RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** A class code on folded text, as a named group so a guess takes it again from the typed words. */
const CLS = String.raw`(?<cls>[abc][12]\.\d+|ie\s?\d+)`;
const LEVEL = String.raw`(?<level>a2|b1|b2|c1|ielts)`;
/** Words that may close a sentence ("nhé", "ạ", "Vinh"); never a given name, so a name is not cut short. */
const END = String.raw`(?:\s+(?:vay|the|a|nhi|nhe|vinh))*[\s?.!]*$`;
/** A student's name on folded text: one to four words of letters (no digits, so a class code is never a name), as few as fit. Group 1. */
const NAME = String.raw`([a-z]+(?:\s+[a-z]+){0,3}?)`;
const PRONOUN = String.raw`(?:(?:chi|anh|em|co|thay|minh|toi)\s+)?`;
const KID = String.raw`(?:(?:ban|em|be|chau|hoc vien|hs)\s+)?`;
const WHERE = String.raw`(?:\s+(?:o\s+|cua\s+|trong\s+)?(?:khoi\s+${LEVEL}|lop\s+${CLS}))?`;
const WHERE_EN = String.raw`(?:\s+(?:in|of)\s+(?:${LEVEL}|(?:class\s+)?${CLS}))?`;

const classOf = (m: RegExpMatchArray): string | undefined => (m.groups?.cls === undefined ? undefined : m.groups.cls.toUpperCase().replace(/\s+/g, ""));
const levelOf = (m: RegExpMatchArray): string | undefined => (m.groups?.level === undefined ? undefined : m.groups.level.toUpperCase());
const whereArgs = (m: RegExpMatchArray): Record<string, string> => {
  const c = classOf(m);
  const l = levelOf(m);
  return { ...(c !== undefined ? { classId: c } : {}), ...(l !== undefined ? { level: l } : {}) };
};

export const riskFlagsIntents: RuleIntent[] = [
  {
    // "Lớp chị có bạn nào đáng lo không?", "bạn nào đuối nhất khối B2?", "các bạn đang theo dõi lớp B2.2".
    action: "flags.list",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*lop\s+(?:cua\s+)?(?:chi|anh|em|co|thay|minh|toi)\s+co\s+(?:ban|em|hoc vien|hs)\s+nao\s+(?:dang lo|dang\s+lo|can lo|dang chu y|can chu y|can theo doi)(?:\s+khong)?${END}`),
      new RegExp(String.raw`^\s*(?:lop\s+${CLS}\s+)?co\s+(?:ban|em|hoc vien|hs)\s+nao\s+(?:dang lo|can lo|can chu y|can theo doi)(?:\s+khong)?${END}`),
      new RegExp(String.raw`^\s*(?:ban|em|hoc vien|hs)\s+nao\s+(?:dang lo|can lo|can chu y|can theo doi|duoi nhat|yeu nhat|dang theo doi|dang bi theo doi)${WHERE}${END}`),
      new RegExp(String.raw`^\s*(?:danh sach\s+)?(?:cac\s+)?(?:ban|hoc vien|hs)\s+(?:dang\s+)?(?:bi\s+)?theo doi${WHERE}${END}`),
      new RegExp(String.raw`^\s*(?:which|any)\s+students?\s+(?:should\s+i\s+worry\s+about|(?:are\s+)?flagged|to\s+watch)${WHERE_EN}${END}`),
      new RegExp(String.raw`^\s*flagged\s+students${WHERE_EN}${END}`),
    ],
    args: (m) => ({ ...whereArgs(m), nonce: randomUUID() }),
    label: { vi: "Học viên đang theo dõi", en: "Students to watch" },
    example: { vi: "lớp B2.2 có bạn nào đáng lo không", en: "flagged students in B2.2" },
    triggers: ["ban nao dang lo", "hoc vien dang theo doi", "flagged students"],
    guess: () => ({ nonce: randomUUID() }),
    command: (a) =>
      a.classId !== undefined
        ? { vi: `lớp ${str(a.classId)} có bạn nào đáng lo không`, en: `flagged students in ${str(a.classId)}` }
        : a.level !== undefined
          ? { vi: `học viên đang theo dõi khối ${str(a.level)}`, en: `flagged students in ${str(a.level)}` }
          : { vi: "học viên đang theo dõi", en: "flagged students" },
  },
  {
    // "Minh dạo này thế nào?", "how is Minh doing?"
    action: "student.overview",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*${KID}${NAME}\s+(?:dao nay|gan day|thoi gian nay|dao gan day)\s+(?:the nao|ra sao|sao roi|hoc the nao|hoc hanh the nao|on khong)${END}`),
      new RegExp(String.raw`^\s*how(?:'s|\s+is)\s+${NAME}\s+doing(?:\s+(?:lately|recently|these\s+days))?${END}`),
    ],
    args: (m, original) => ({ student: cutOriginal(m, original, 1), nonce: randomUUID() }),
    label: { vi: "Tình hình một học viên", en: "How a student is doing" },
    example: { vi: "<tên> dạo này thế nào", en: "how is <name> doing" },
    triggers: ["dao nay the nao", "how is doing"],
    command: (a) => ({ vi: `${str(a.student)} dạo này thế nào`, en: `how is ${str(a.student)} doing` }),
  },
  {
    // "Chị nhắc Minh rồi", "đã nhắc bạn An rồi": read back before the flag changes.
    action: "flag.reminded",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*${PRONOUN}(?:da\s+)?nhac\s+${KID}${NAME}\s+(?:roi|xong roi)${END}`),
      new RegExp(String.raw`^\s*${PRONOUN}da\s+nhac\s+${KID}${NAME}${END}`),
      new RegExp(String.raw`^\s*i(?:'ve|\s+have)?\s+reminded\s+${NAME}${END}`),
    ],
    args: (m, original) => ({ student: cutOriginal(m, original, 1), nonce: randomUUID() }),
    label: { vi: "Báo đã nhắc học viên", en: "Say a student was reminded" },
    example: { vi: "đã nhắc <tên> rồi", en: "I reminded <name>" },
    triggers: ["da nhac roi", "i reminded"],
    command: (a) => ({ vi: `đã nhắc ${str(a.student)} rồi`, en: `I reminded ${str(a.student)}` }),
  },
  {
    // "Minh ổn rồi, bỏ theo dõi", "bỏ theo dõi Minh": read back before the flags close.
    action: "flag.close",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*${KID}${NAME}\s+(?:da\s+)?on\s+roi\s*[,.;-]?\s*bo\s+theo doi${END}`),
      new RegExp(String.raw`^\s*bo\s+theo doi\s+${KID}${NAME}${END}`),
      new RegExp(String.raw`^\s*(?:stop\s+watching|unflag)\s+${NAME}${END}`),
    ],
    args: (m, original) => ({ student: cutOriginal(m, original, 1), nonce: randomUUID() }),
    label: { vi: "Bỏ theo dõi học viên", en: "Stop watching a student" },
    example: { vi: "bỏ theo dõi <tên>", en: "stop watching <name>" },
    triggers: ["bo theo doi", "stop watching"],
    command: (a) => ({ vi: `bỏ theo dõi ${str(a.student)}`, en: `stop watching ${str(a.student)}` }),
  },
];
