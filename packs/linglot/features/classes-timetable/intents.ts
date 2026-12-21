import { randomUUID } from "node:crypto";
import type { Bi, RuleIntent } from "@linglot/core";
import { EXAMPLES, FEATURE_ID, type Op } from "./engine.js";

/** A class code on folded text ("b1.7", "ie 9"), as a named group. */
const CLS = String.raw`(?<cls>[abc][12]\.\d+|ie\s?\d+)`;
const clsOf = (m: RegExpMatchArray): string | undefined => m.groups?.cls?.toUpperCase().replace(/\s+/g, "");

/**
 * Patterns run on folded text (no diacritics, lower case). They only recognise which change is asked and for which class;
 * the whole text goes to `class.command`, which reads the days and times with the clock, checks the data and asks for the
 * approval. A change never runs on a guess: the triggers only lead to "type this".
 */
function change(op: Op, patterns: RegExp[], label: Bi, triggers: string[]): RuleIntent {
  return {
    action: "class.command",
    feature: FEATURE_ID,
    patterns,
    args: (m, original) => ({ op, classId: clsOf(m), text: original, nonce: randomUUID() }),
    label,
    example: EXAMPLES[op],
    triggers,
    command: commandOf,
  };
}

/**
 * The read-back of a request written in free words: the class and the words after it, which is exactly what the rules read
 * (the preview with the real dates comes after the 'đúng', from the change itself).
 */
export function commandOf(a: Record<string, unknown>): Bi {
  const text = typeof a.text === "string" ? a.text : "";
  const cls = typeof a.classId === "string" ? a.classId : "";
  const at = /(?:[abc][12]\.\d+|ie\s?\d+)/i.exec(text);
  const tail = (at ? text.slice(at.index + at[0].length) : text).trim();
  const line = `${cls} ${tail}`.trim();
  return { vi: line, en: line };
}

/** The command's name in the guide and for the AI: one entry for every change, before the per-change rules. */
const summary: RuleIntent = {
  action: "class.request",
  feature: FEATURE_ID,
  patterns: [],
  args: () => ({}),
  label: { vi: "Thay đổi lớp hoặc lịch học", en: "Change a class or its timetable" },
  example: EXAMPLES.cancel,
  triggers: [],
  command: commandOf,
};

const commands: RuleIntent[] = [
  summary,
  {
    action: "class.show",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:xem\s+)?lich(?:\s+hoc)?(?:\s+(?:cua\s+)?lop)?(?:\s+${CLS})?[\s.?!]*$`),
      new RegExp(String.raw`^\s*(?:show\s+)?(?:the\s+)?(?:timetable|schedule)(?:\s+(?:of|for))?(?:\s+class)?(?:\s+${CLS})?[\s.?!]*$`),
    ],
    args: (m) => {
      const classId = clsOf(m);
      return { ...(classId !== undefined ? { classId } : {}), nonce: randomUUID() };
    },
    label: { vi: "Xem lịch lớp", en: "Show a class timetable" },
    example: EXAMPLES.show,
    triggers: ["lich lop", "lich hoc", "xem lich", "timetable", "schedule"],
    guess: () => ({ nonce: randomUUID() }),
  },
  change(
    "break",
    [
      new RegExp(String.raw`^\s*(?:lop\s+)?${CLS}\s+nghi\b.*\btu\s+(?:ngay\s+)?\d{1,2}\/\d{1,2}.*\b(?:den|toi)\b`),
      new RegExp(String.raw`^\s*(?:class\s+)?${CLS}\s+(?:has\s+)?(?:a\s+)?(?:break|holiday|is off|off)\b.*\bfrom\b.*\b(?:to|until)\b`),
    ],
    { vi: "Đợt nghỉ của lớp", en: "A class break" },
    ["nghi tu den", "break from to", "holiday from to"],
  ),
  change(
    "cancel",
    [
      new RegExp(String.raw`^\s*(?:lop\s+)?${CLS}\s+nghi\b`),
      new RegExp(String.raw`^\s*(?:class\s+)?${CLS}\s+(?:has\s+)?(?:no class|no lesson|cancel(?:s|led)?)\b`),
    ],
    { vi: "Hủy một buổi học", en: "Cancel a lesson" },
    ["nghi thu", "nghi tuan nay", "no class this", "cancel lesson"],
  ),
  change(
    "gv",
    [new RegExp(String.raw`^\s*(?:lop\s+)?${CLS}\s*[:,-]?\s+(?:gv|giao vien)\b`), new RegExp(String.raw`^\s*(?:class\s+)?${CLS}(?:'s)?\s*:?\s+(?:main\s+)?teacher\b`)],
    { vi: "Giáo viên chính, trợ giảng của lớp", en: "A class's teacher and assistant" },
    ["gv chinh", "gv la", "giao vien la", "teacher is"],
  ),
  change(
    "ta",
    [new RegExp(String.raw`^\s*(?:lop\s+)?${CLS}\s*[:,-]?\s+(?:ta|tro giang)\b`), new RegExp(String.raw`^\s*(?:class\s+)?${CLS}(?:'s)?\s*:?\s+(?:ta|assistant)\b`)],
    { vi: "Trợ giảng của lớp", en: "A class's assistant" },
    ["ta la", "tro giang la", "ta is"],
  ),
  change(
    "zoom",
    [new RegExp(String.raw`^\s*(?:lop\s+|class\s+)?${CLS}(?:'s)?\s+(?:(?:link\s+)?(?:phong hoc|zoom|(?:google\s+)?meet)|(?:lesson|class)\s+link)\b`)],
    { vi: "Đặt link phòng học của lớp", en: "Set a class's lesson link (Zoom or Meet)" },
    ["link phong hoc", "link zoom", "link meet", "zoom link", "meet link", "lesson link"],
  ),
  change(
    "sheet",
    [new RegExp(String.raw`^\s*(?:lop\s+|class\s+)?${CLS}(?:'s)?\s+(?:bang tinh|trang tinh|sheet|spreadsheet)\b`)],
    { vi: "Đặt bảng tính của lớp", en: "Set a class's spreadsheet" },
    ["bang tinh lop", "class sheet", "spreadsheet"],
  ),
  change(
    "start",
    [new RegExp(String.raw`^\s*(?:lop\s+)?${CLS}\s+(?:bat dau|khai giang)\b`), new RegExp(String.raw`^\s*(?:class\s+)?${CLS}\s+(?:starts?|started|begins?)\b`)],
    { vi: "Ngày bắt đầu của lớp", en: "A class's start date" },
    ["bat dau tu", "khai giang", "starts on"],
  ),
  change(
    "length",
    [
      new RegExp(String.raw`^\s*(?:lop\s+)?${CLS}\s+(?:co|gom|hoc|moi khoa|khoa|moi dot)\s+(?:tong (?:cong )?)?(?:co\s+)?\d{1,3}\s*buoi\b`),
      new RegExp(String.raw`^\s*(?:class\s+)?${CLS}\s+(?:has|runs for)\s+\d{1,3}\s*(?:sessions|lessons)\b`),
    ],
    { vi: "Số buổi một khóa", en: "Sessions per course" },
    ["moi khoa buoi", "sessions per course"],
  ),
  change(
    "move",
    [
      new RegExp(String.raw`^\s*(?:lop\s+)?${CLS}\s+(?:buoi|hom)\s+(?!.*\bnghi\b).*\b(?:chuyen|doi|don|lui)\b`),
      new RegExp(String.raw`^\s*(?:class\s+)?${CLS}:?\s+(?:the\s+|this\s+)?(?:\w+\s+)?lesson\b.*\bmoves?\b`),
    ],
    { vi: "Dời một buổi học", en: "Move one lesson" },
    ["buoi chuyen sang", "doi buoi", "lesson moves to"],
  ),
  change(
    "slots",
    [
      new RegExp(String.raw`^\s*(?:lop\s+)?${CLS}\s+(?:chuyen|doi|hoc|lich hoc|lich moi)\b`),
      new RegExp(String.raw`^\s*(?:class\s+)?${CLS}\s+(?:moves?|changes?|now|classes|lessons|is on|on)\b`),
    ],
    { vi: "Đổi lịch học", en: "Change a timetable" },
    ["chuyen sang", "doi lich", "moves to", "new timetable"],
  ),
];

/**
 * Anything else that starts with a class code and names a day, a time or a timetable word: read by the AI, for an addressed
 * message from the management only (the action checks). It has no label, so it is never suggested. The words are kept to
 * the timetable's own ("học phí", "học viên", "bài học", "môn" and a bare "thu", which folds like "thư"/"thử", do not count)
 * so a later feature's command that starts with a class code is not taken here; the pack also registers this feature last.
 * A question ("lớp B1.7 học mấy giờ?", "when does B1.7 have class") is never a change: it is left to the read-only
 * timetable, through the natural-language resolver.
 */
const QUESTION = String.raw`(?!.*(?:\?|\bmay gio\b|\bkhi nao\b|\bluc nao\b|\bbao gio\b|\bthu may\b|\bngay nao\b|\bhom nao\b|\bwhen\b|\bwhat time\b))`;
const DAY = String.raw`thu\s*[2-7]|chu nhat|cn|t[2-7]|tues?|wed|fri|thurs|monday|tuesday|wednesday|thursday|friday|saturday|sunday`;
const TIME = String.raw`\d{1,2}\s*(?:h|g|gio)\d{0,2}|\d{1,2}:\d{2}|\d{1,2}\s*(?:am|pm)`;
const WORD = String.raw`lich(?:\s+hoc)?|nghi|(?<!bai\s)hoc(?!\s+(?:phi|vien|sinh|lieu|bai))|break|lessons?|timetable|schedule`;
const freeform: RuleIntent = {
  action: "class.freeform",
  feature: FEATURE_ID,
  patterns: [new RegExp(String.raw`^${QUESTION}\s*(?:lop\s+|class\s+)?${CLS}\b.*\b(?:${DAY}|${TIME}|${WORD})\b`)],
  args: (_m, original) => ({ text: original, nonce: randomUUID() }),
};

export const timetableIntents: RuleIntent[] = [...commands, freeform];
