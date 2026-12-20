import { randomUUID } from "node:crypto";
import { cutOriginal, type RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

// Pieces of the patterns, on folded text (no diacritics, lower case). Every pattern looks at a bounded message only.
/** A class code, as a named group. */
const CLS = String.raw`(?<cls>[abc][12]\.\d{1,3}|ie\s?\d{1,3})`;
/** A level, as a named group. */
const LEVEL = String.raw`(?<level>a2|b1|b2|c1|ielts)`;
const classOf = (m: RegExpMatchArray): { classId?: string } => (m.groups?.cls === undefined ? {} : { classId: m.groups.cls.toUpperCase().replace(/\s+/gu, "") });
/** Who is speaking, as people write it to Vinh. */
const ME = String.raw`(?:em|chi|anh|co|thay|toi|minh)`;
/** A student's name: no digit, no sentence mark, at most 60 characters. */
const NAME = String.raw`(?<student>[^\d?.!,:;\n]{1,60}?)`;
/** Politeness after a command, each word led by spaces. */
const TAIL = String.raw`(?:\s+(?:nhe|nha|a|di|voi|giup ${ME}|nhe em|em nhe))*\s*[.!?]*$`;
const capped = (max: number, body: string): RegExp => new RegExp(`^(?=[\\s\\S]{0,${max}}$)${body}`, "u");

/** The text of a named group, cut from the original words (diacritics kept); "" when the match carries no indices. */
function cutNamed(m: RegExpMatchArray, original: string, name: string): string {
  const idx = (m as RegExpMatchArray & { indices?: ([number, number] | undefined)[] & { groups?: Record<string, [number, number] | undefined> } }).indices;
  const span = idx?.groups?.[name];
  if (!idx || !span) return "";
  const i = idx.findIndex((s, k) => k > 0 && s !== undefined && s[0] === span[0] && s[1] === span[1]);
  return i > 0 ? cutOriginal(m, original, i) : "";
}
/** A student named as "this one" ("bài này"): the page replied to decides. */
const studentOf = (m: RegExpMatchArray, original: string): string => {
  const s = cutNamed(m, original, "student");
  return /^(?:nay|ban nay|em nay|do|this|this one)$/u.test(m.groups?.student?.trim() ?? "") ? "" : s;
};
const inClass = (a: Record<string, unknown>, lang: "vi" | "en"): string => (a.classId === undefined ? "" : lang === "vi" ? ` lớp ${str(a.classId)}` : ` in ${str(a.classId)}`);

export const gradingIntents: RuleIntent[] = [
  {
    // "ok hết", "duyệt hết lớp B2.2", "approve all": the batch with its unsure answers as Vinh read them.
    action: "grading.approve",
    feature: FEATURE_ID,
    patterns: [
      capped(80, String.raw`(?:ok|oke|okay|duyet|dong y)\s+(?:het|tat ca)(?:\s+(?:bai cham\s+)?(?:lop\s+)?${CLS})?${TAIL}`),
      capped(80, String.raw`approve\s+all(?:\s+(?:for\s+|of\s+)?${CLS})?\s*[.!]*$`),
    ],
    args: (m) => ({ ...classOf(m), all: true, nonce: randomUUID() }),
    label: { vi: "Duyệt hết lượt bài chấm (kể cả câu chưa chắc)", en: "Approve the whole graded batch (unsure answers as read)" },
    example: { vi: "ok hết", en: "approve all" },
    triggers: ["ok het", "duyet het", "approve all"],
    command: (a) => ({ vi: `ok hết${inClass(a, "vi")}`, en: `approve all${a.classId === undefined ? "" : ` ${str(a.classId)}`}` }),
  },
  {
    // "duyệt bài chấm lớp B2.2" (BQL after Monday 11:00, or the GV), "… hết" to count unsure answers as read.
    action: "grading.approve",
    feature: FEATURE_ID,
    patterns: [
      capped(80, String.raw`duyet\s+(?:bai\s+cham|cham bai|bai workbook)\s+(?:lop\s+)?${CLS}(?<all>\s+(?:het|tat ca))?${TAIL}`),
      capped(80, String.raw`approve\s+(?:the\s+)?(?:graded\s+work|grading)\s+(?:of\s+|for\s+)?${CLS}(?<all>\s+all)?\s*[.!]*$`),
    ],
    args: (m) => ({ ...classOf(m), all: m.groups?.all !== undefined, nonce: randomUUID() }),
    label: { vi: "Duyệt lượt bài chấm của một lớp", en: "Approve a class's graded batch" },
    example: { vi: "duyệt bài chấm lớp <lớp>", en: "approve the graded work of <class>" },
    triggers: ["duyet bai cham", "approve grading"],
    command: (a) => ({ vi: `duyệt bài chấm${inClass(a, "vi")}${a.all === true ? " hết" : ""}`, en: `approve the graded work of ${str(a.classId)}${a.all === true ? " all" : ""}` }),
  },
  {
    // "sửa bài chấm lớp B2.2: Minh câu 3 đúng" (any place staff talk to Vinh), and the short forms a GV writes in the direct
    // message: "Minh câu 3 đúng, câu 5 sai; An 8,5", "An câu 5 sai, đáp án là went", "cho An 8,5".
    action: "grading.correct",
    feature: FEATURE_ID,
    patterns: [
      capped(640, String.raw`sua\s+bai\s+cham\s+(?:lop\s+)?${CLS}\s*:\s*(?<text>\S[\s\S]*)$`),
      capped(600, String.raw`(?=[\s\S]*?(?:^|[^a-z])(?:cau|item|q)\.?\s*\d{1,3}[a-h]?\s+(?:dung|sai|right|wrong|correct|incorrect)(?:$|[^a-z]))(?<text>[\s\S]+)$`),
      capped(120, String.raw`(?<text>(?:cho|give)\s+[^\d\s?.!,:;][^\d?.!:;\n]{0,60}?\s\d{1,2}(?:[.,]\d{1,2})?(?:\s*(?:diem|d))?)[\s.!]*$`),
    ],
    args: (m, original) => ({ ...classOf(m), text: cutNamed(m, original, "text"), nonce: randomUUID() }),
    label: { vi: "Sửa bài đã chấm", en: "Correct graded work" },
    example: { vi: "<tên> câu <số> đúng/sai; <tên> <điểm>", en: "<name> câu <n> đúng/sai; <name> <score>" },
    triggers: ["sua bai cham", "correct grading"],
    command: (a) => ({ vi: a.classId === undefined ? str(a.text) : `sửa bài chấm lớp ${str(a.classId)}: ${str(a.text)}`, en: a.classId === undefined ? str(a.text) : `sửa bài chấm lớp ${str(a.classId)}: ${str(a.text)}` }),
  },
  {
    // "Nhận xét của Minh: chữ đẹp hơn rồi, cố lên"; "nhận xét: …" replying to a page.
    action: "grading.comment",
    feature: FEATURE_ID,
    patterns: [
      capped(700, String.raw`(?:nhan xet|loi phe|comment)(?:\s+(?:cua|cho|for|on))?\s+(?:ban\s+|em\s+)?${NAME}(?:\s+(?:lop\s+)?${CLS})?\s*:\s*(?<text>\S[\s\S]*)$`),
      capped(700, String.raw`(?:nhan xet|comment)\s*:\s*(?<text>\S[\s\S]*)$`),
    ],
    args: (m, original) => ({ ...classOf(m), student: m.groups?.student === undefined ? "" : studentOf(m, original), text: cutNamed(m, original, "text"), nonce: randomUUID() }),
    label: { vi: "Thay nhận xét trên bài chấm", en: "Replace the comment on graded work" },
    example: { vi: "nhận xét của <tên>: <lời nhận xét>", en: "comment for <name>: <your words>" },
    triggers: ["nhan xet cua", "comment for"],
    command: (a) => ({ vi: `nhận xét của ${str(a.student)}${inClass(a, "vi")}: ${str(a.text)}`, en: `comment for ${str(a.student)}${inClass(a, "en")}: ${str(a.text)}` }),
  },
  {
    // "Cho chị xem bài của Hà", "xem bài chấm của Minh lớp B2.2", "show me Ha's work".
    action: "grading.show",
    feature: FEATURE_ID,
    patterns: [
      capped(120, String.raw`(?:cho\s+${ME}\s+xem|xem|gui\s+${ME}\s+(?:xem\s+)?)\s+(?:lai\s+)?bai(?:\s+cham)?(?:\s+cua)?\s+(?:ban\s+|em\s+)?${NAME}(?:\s+(?:lop\s+)?${CLS})?${TAIL}`),
      capped(120, String.raw`show(?:\s+me)?\s+${NAME}'?s?\s+(?:graded\s+)?work(?:\s+(?:in\s+)?${CLS})?\s*[.!?]*$`),
    ],
    args: (m, original) => ({ ...classOf(m), student: studentOf(m, original), nonce: randomUUID() }),
    label: { vi: "Xem bài đã chấm của một bạn", en: "See a student's graded work" },
    example: { vi: "cho chị xem bài của <tên>", en: "show me <name>'s work" },
    triggers: ["xem bai cham", "show graded work"],
    command: (a) => ({ vi: `cho xem bài của ${str(a.student)}${inClass(a, "vi")}`, en: `show me ${str(a.student)}'s work${inClass(a, "en")}` }),
  },
  {
    // "chấm lại bài của Hà".
    action: "grading.regrade",
    feature: FEATURE_ID,
    patterns: [
      capped(120, String.raw`(?:cham lai|regrade)\s+(?:bai\s+)?(?:cua\s+)?(?:ban\s+|em\s+)?${NAME}(?:\s+(?:lop\s+)?${CLS})?${TAIL}`),
    ],
    args: (m, original) => ({ ...classOf(m), student: studentOf(m, original), nonce: randomUUID() }),
    label: { vi: "Chấm lại bài của một bạn", en: "Grade a student's work again" },
    example: { vi: "chấm lại bài của <tên>", en: "regrade <name>" },
    triggers: ["cham lai bai", "regrade"],
    command: (a) => ({ vi: `chấm lại bài của ${str(a.student)}${inClass(a, "vi")}`, en: `regrade ${str(a.student)}${inClass(a, "en")}` }),
  },
  {
    // "Bài Minh để chị chấm tay", "để chị chấm tay bài của Minh", "hold Minh's work".
    action: "grading.hold",
    feature: FEATURE_ID,
    patterns: [
      capped(120, String.raw`bai\s+(?:cua\s+)?(?:ban\s+|em\s+)?${NAME}(?:\s+(?:lop\s+)?${CLS})?\s+(?:de\s+)?(?:${ME}\s+)?(?:se\s+)?(?:tu\s+)?cham tay${TAIL}`),
      capped(120, String.raw`(?:de\s+)?(?:${ME}\s+)?(?:se\s+)?(?:tu\s+)?cham tay\s+bai\s+(?:cua\s+)?(?:ban\s+|em\s+)?${NAME}(?:\s+(?:lop\s+)?${CLS})?${TAIL}`),
      capped(120, String.raw`hold\s+${NAME}'?s?\s+work(?:\s+(?:in\s+)?${CLS})?\s*[.!]*$`),
    ],
    args: (m, original) => ({ ...classOf(m), student: studentOf(m, original), nonce: randomUUID() }),
    label: { vi: "Để giáo viên chấm tay bài của một bạn", en: "Grade a student's work by hand" },
    example: { vi: "bài <tên> để chị chấm tay", en: "hold <name>'s work" },
    triggers: ["cham tay", "hold work"],
    command: (a) => ({ vi: `bài ${str(a.student)}${inClass(a, "vi")} để chấm tay`, en: `hold ${str(a.student)}'s work${inClass(a, "en")}` }),
  },
  {
    // "B2.2 chấm xong chưa?", "tuần này chấm bài đến đâu rồi?", "grading status".
    action: "grading.status",
    feature: FEATURE_ID,
    patterns: [
      capped(80, String.raw`(?:lop\s+)?${CLS}\s+(?:da\s+)?cham(?:\s+bai)?\s+xong\s+chua(?:\s+(?:em|a|nhi|vay))*[\s?.!]*$`),
      capped(80, String.raw`(?:tuan nay\s+)?cham bai(?:\s+tuan nay)?(?:\s+(?:lop\s+)?${CLS})?\s+(?:den|toi)\s+dau(?:\s+roi)?(?:\s+(?:em|a|nhi|vay))*[\s?.!]*$`),
      capped(80, String.raw`grading\s+status(?:\s+(?:of\s+|for\s+)?${CLS})?[\s?.!]*$`),
    ],
    args: (m) => ({ ...classOf(m), nonce: randomUUID() }),
    guess: () => ({ nonce: randomUUID() }),
    label: { vi: "Chấm bài đến đâu rồi", en: "Where grading stands" },
    example: { vi: "<lớp> chấm xong chưa", en: "grading status <class>" },
    triggers: ["cham bai den dau", "grading status"],
    command: (a) => (a.classId === undefined ? { vi: "chấm bài đến đâu rồi", en: "grading status" } : { vi: `${str(a.classId)} chấm xong chưa`, en: `grading status ${str(a.classId)}` }),
  },
  {
    // "Chấm bài có chính xác không?", "độ chính xác chấm bài B2", "grading accuracy".
    action: "grading.accuracy",
    feature: FEATURE_ID,
    patterns: [
      capped(80, String.raw`(?:vinh\s+)?cham\s+bai(?:\s+(?:co|da|tuan nay))?\s+chinh\s+xac\s+(?:khong|chua|den dau)(?:\s+(?:em|a|nhi|vay))*[\s?.!]*$`),
      capped(80, String.raw`do\s+chinh\s+xac(?:\s+(?:cua\s+)?(?:cham\s+bai|bai\s+cham))?(?:\s+(?:trinh do\s+)?${LEVEL})?(?:\s+(?:the nao|ra sao))?(?:\s+(?:em|a|nhi|vay))*[\s?.!]*$`),
      capped(80, String.raw`grading\s+accuracy(?:\s+(?:of\s+|for\s+)?${LEVEL})?[\s?.!]*$`),
    ],
    args: (m) => ({ ...(m.groups?.level === undefined ? {} : { level: m.groups.level === "ielts" ? "IELTS" : m.groups.level.toUpperCase() }), nonce: randomUUID() }),
    guess: () => ({ nonce: randomUUID() }),
    label: { vi: "Độ chính xác chấm bài", en: "Grading accuracy" },
    example: { vi: "chấm bài có chính xác không", en: "grading accuracy" },
    triggers: ["do chinh xac cham bai", "grading accuracy"],
    command: (a) => (a.level === undefined ? { vi: "độ chính xác chấm bài", en: "grading accuracy" } : { vi: `độ chính xác chấm bài ${str(a.level)}`, en: `grading accuracy ${str(a.level)}` }),
  },
];
