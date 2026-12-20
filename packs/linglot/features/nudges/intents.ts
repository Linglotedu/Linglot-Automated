import { randomUUID } from "node:crypto";
import { cutOriginal, type RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** A class code on folded text, as a named group. */
const CLS = String.raw`(?<cls>[abc][12]\.\d+|ie\s?\d+)`;
const classOf = (m: RegExpMatchArray): string => (m.groups?.cls ?? "").toUpperCase().replace(/\s+/g, "");
/** A kind of homework, folded. */
const KIND = String.raw`(?<kind>workbook|wb|(?:ta\s?)?k\s?12|shadowing|shadow|tom tat|summary|vo ghi|notebook|vo chua workbook|vo chua bai viet|bai bo tro)`;
const kindOf = (m: RegExpMatchArray): string | undefined => {
  const k = m.groups?.kind;
  if (k === undefined) return undefined;
  if (k.startsWith("vo chua")) return k.endsWith("workbook") ? "workbook_fix" : "writing_fix";
  if (/k\s?12/u.test(k)) return "k12";
  if (k.startsWith("shadow")) return "shadowing";
  if (k === "tom tat" || k === "summary") return "summary";
  if (k === "vo ghi" || k === "notebook") return "notebook";
  if (k === "bai bo tro") return "supplementary";
  return "workbook";
};
const KIND_WORDS: Record<string, { vi: string; en: string }> = {
  workbook: { vi: "Workbook", en: "Workbook" },
  k12: { vi: "K12", en: "K12" },
  shadowing: { vi: "Shadowing", en: "Shadowing" },
  summary: { vi: "tóm tắt", en: "summary" },
  notebook: { vi: "vở ghi", en: "notebook" },
  workbook_fix: { vi: "vở chữa Workbook", en: "Workbook corrections" },
  writing_fix: { vi: "vở chữa bài viết", en: "writing corrections" },
  supplementary: { vi: "bài bổ trợ", en: "supplementary work" },
};
const POLITE = String.raw`(?:\s+(?:giup|ho)\s+\S+)?(?:\s+(?:nhe|nha|nhe a|a|voi|di))*[\s.!]*$`;

export const nudgesIntents: RuleIntent[] = [
  {
    // "nhắc lớp B2.2 nộp bài", "nhắc B1.7 nộp K12 giúp chị": each student still missing work.
    action: "homework.remindClass",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*nhac\s+(?:ca\s+)?(?:lop\s+)?${CLS}\s+nop(?:\s+bai)?(?:\s+${KIND})?${POLITE}`),
      new RegExp(String.raw`^\s*remind\s+(?:class\s+)?${CLS}(?:\s+(?:to\s+hand\s+in|about))?(?:\s+(?:their\s+|the\s+)?homework)?(?:\s+${KIND})?[\s.!]*$`),
    ],
    args: (m) => {
      const kind = kindOf(m);
      return { classId: classOf(m), ...(kind === undefined ? {} : { kind }), nonce: randomUUID() };
    },
    label: { vi: "Nhắc cả lớp nộp bài", en: "Remind a class to hand in homework" },
    example: { vi: "nhắc lớp <lớp> nộp bài", en: "remind <class> to hand in" },
    triggers: ["nhac lop nop bai", "remind class homework"],
    command: (a) => {
      const k = a.kind === undefined ? undefined : KIND_WORDS[str(a.kind)];
      return { vi: `nhắc lớp ${str(a.classId)} nộp bài${k ? ` ${k.vi}` : ""}`, en: `remind ${str(a.classId)} to hand in${k ? ` ${k.en}` : ""}` };
    },
  },
  {
    // In a student's family group: "Vinh nhắc bạn nộp bài nhé".
    action: "homework.remindStudent",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*nhac\s+(?:ban|em|con|chau|be)(?:\s+\S+)?\s+nop\s+bai${POLITE}`),
      /^\s*remind\s+(?:him|her|them|the student)\s+(?:to\s+hand\s+in|about)(?:\s+(?:his|her|their|the)\s+homework)?[\s.!]*$/,
    ],
    args: () => ({ nonce: randomUUID() }),
    label: { vi: "Nhắc học viên của nhóm này nộp bài", en: "Nudge this group's student" },
    example: { vi: "nhắc bạn nộp bài", en: "remind him to hand in" },
    triggers: [],
    command: () => ({ vi: "nhắc bạn nộp bài", en: "remind him to hand in" }),
  },
  {
    // "tạm dừng nhắc Minh lớp B2.2 đến 27/12".
    action: "student.pause",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:tam dung|dung)\s+nhac(?:\s+bai)?(?:\s+cho)?\s+(?:ban\s+|em\s+)?(.+?)\s+lop\s+${CLS}(?:\s+(?:den(?:\s+het)?|toi)\s+(?<until>\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{4})?))?[\s.!]*$`),
      new RegExp(String.raw`^\s*pause\s+(?:nudges|reminders)\s+for\s+(.+?)\s+in\s+(?:class\s+)?${CLS}(?:\s+until\s+(?<until>\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{4})?))?[\s.!]*$`),
    ],
    args: (m, original) => ({ classId: classOf(m), student: cutOriginal(m, original, 1), ...(m.groups?.until === undefined ? {} : { until: m.groups.until }), nonce: randomUUID() }),
    label: { vi: "Tạm dừng nhắc bài một học viên", en: "Pause a student's nudges" },
    example: { vi: "tạm dừng nhắc <tên> lớp <lớp> đến <ngày/tháng>", en: "pause nudges for <name> in <class> until <day/month>" },
    triggers: [],
    command: (a) => ({
      vi: `tạm dừng nhắc ${str(a.student)} lớp ${str(a.classId)}${a.until === undefined ? "" : ` đến ${str(a.until)}`}`,
      en: `pause nudges for ${str(a.student)} in ${str(a.classId)}${a.until === undefined ? "" : ` until ${str(a.until)}`}`,
    }),
  },
  {
    // "Minh lớp B2.2 đi học lại rồi", "bỏ tạm dừng nhắc Minh lớp B2.2".
    action: "student.resume",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:bo tam dung|thoi tam dung|tiep tuc)\s+nhac(?:\s+bai)?(?:\s+cho)?\s+(?:ban\s+|em\s+)?(.+?)\s+lop\s+${CLS}[\s.!]*$`),
      new RegExp(String.raw`^\s*(?:ban\s+|em\s+)?(.+?)\s+lop\s+${CLS}\s+(?:da\s+)?(?:di hoc lai|quay lai (?:hoc|lop)|khoe lai|khoi om)(?:\s+roi)?(?:\s+(?:a|nhe|nha))*[\s.!]*$`),
      new RegExp(String.raw`^\s*(.+?)\s+in\s+(?:class\s+)?${CLS}\s+is\s+(?:back|well again)[\s.!]*$`),
      new RegExp(String.raw`^\s*resume\s+(?:nudges|reminders)\s+for\s+(.+?)\s+in\s+(?:class\s+)?${CLS}[\s.!]*$`),
    ],
    args: (m, original) => ({ classId: classOf(m), student: cutOriginal(m, original, 1), nonce: randomUUID() }),
    label: { vi: "Học viên đi học lại, nhắc bài tiếp", en: "A student is back: remind them again" },
    example: { vi: "<tên> lớp <lớp> đi học lại rồi", en: "<name> in <class> is back" },
    triggers: [],
    command: (a) => ({ vi: `${str(a.student)} lớp ${str(a.classId)} đi học lại rồi`, en: `${str(a.student)} in ${str(a.classId)} is back` }),
  },
];
