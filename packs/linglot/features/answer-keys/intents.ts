import { randomUUID } from "node:crypto";
import { cutOriginal, type Bi, type RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";
import { NO_KEY, NO_KEY_ACTION, pageIn } from "./no-key.js";
import { bookName } from "./parse.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (s: string | undefined): number | undefined => (s === undefined ? undefined : Number(s));
const pageOf = (v: unknown): string => (typeof v === "number" ? String(v) : str(v));
/** A book cut from the typed words, without the particles after it; absent when nothing is left. */
const bookOf = (m: RegExpMatchArray, original: string, group: number): { book?: string } => {
  if (m[group] === undefined) return {};
  const b = bookName(cutOriginal(m, original, group));
  return b === "" ? {} : { book: b };
};

// Pieces of the patterns, on folded text (no diacritics, lower case).
/** "trang 24 sách B2" before an item: groups (page) (book). */
const PAGE = String.raw`(?:(?:trang|page)\s*(\d{1,4})(?:\s*,?\s*(?:sach|book)\s+(.+?))?\s*,?\s*)?`;
/** "sửa đáp án trang 24 …": groups (page) (book). */
const PRE = String.raw`^(?:(?:sua|doi|fix)\s+)?(?:(?:dap an|answer key|key)\s+)?${PAGE}`;
/** "bài 2 câu 3": groups (exercise) (item). */
const ITEM = String.raw`(?:(?:bai|exercise|ex\.?)\s*([0-9]{1,3}[a-z]?)\s*,?\s*)?(?:cau|item|question|q\.?)\s*([0-9]{1,3}[a-h]?)`;
/**
 * Politeness after a command ("…, không tính nhé"). Each word is led by either a comma (with any spaces around it) or
 * spaces alone, never both ways, so a long run of "nhé nhé …" is read once, without backtracking.
 */
const TAIL = String.raw`(?:(?:\s*,\s*|\s+)(?:khong tinh(?: diem)?|not scored|nhe|nha|a|di|please))*\s*[.!]*$`;

/** The longest typed key read (some 300 items), and the longest of any other command here. */
const MAX_TYPED_KEY = 6_000;
const MAX_COMMAND = 300;
/**
 * A pattern that only looks at a message of at most `max` characters: rule intents run on every message, so a longer
 * one is turned away by the look-ahead before any group is tried.
 */
const capped = (max: number, re: RegExp): RegExp => new RegExp(`^(?=[\\s\\S]{0,${max}}$)(?:${re.source.replace(/^\^/u, "")})`, re.flags);

const VARIANT = capped(MAX_COMMAND, new RegExp(`${PRE}${ITEM}\\s*,?\\s*(?:chap nhan ca|chap nhan them|nhan ca|cho ca|tinh ca|cung dung|also accept|accept)\\s*:?\\s*(\\S.*)$`, "u"));
const ANSWERS = capped(MAX_COMMAND, new RegExp(`${PRE}${ITEM}\\s*(?:(?:la|is|should be|doi thanh|sua thanh)\\s+|(?:=|:|->)\\s*)(\\S.*)$`, "u"));
const EXCLUDE_FIRST = capped(MAX_COMMAND, new RegExp(`^${PAGE}(?:bo|khong tinh|drop|exclude|skip)\\s+${ITEM}${TAIL}`, "u"));
const EXCLUDE_AFTER = capped(MAX_COMMAND, new RegExp(`${PRE}${ITEM}\\s*,?\\s*(?:khong tinh(?: diem)?|not scored|exclude|bo di)${TAIL}`, "u"));

const OPEN = capped(MAX_COMMAND, new RegExp(`${PRE}${ITEM}\\s*(?:(?:la|is)\\s+)?(?:cau (?:hoi )?mo|an open question|open)${TAIL}`, "u"));

const fixCommand = (a: Record<string, unknown>): Bi => {
  const where = {
    vi: `${a.page === undefined ? "" : `trang ${pageOf(a.page)} `}${a.book === undefined ? "" : `sách ${str(a.book)} `}${a.exercise === undefined ? "" : `bài ${str(a.exercise)} `}câu ${str(a.item)}`,
    en: `${a.page === undefined ? "" : `page ${pageOf(a.page)} `}${a.book === undefined ? "" : `book ${str(a.book)} `}${a.exercise === undefined ? "" : `exercise ${str(a.exercise)} `}item ${str(a.item)}`,
  };
  if (a.change === "exclude") return { vi: `${where.vi} không tính`, en: `${where.en} not scored` };
  if (a.change === "open") return { vi: `${where.vi} là câu mở`, en: `${where.en} is an open question` };
  if (a.change === "variant") return { vi: `${where.vi} chấp nhận cả ${str(a.answer)}`, en: `${where.en} also accept ${str(a.answer)}` };
  return { vi: `${where.vi} là ${str(a.answer)}`, en: `${where.en} is ${str(a.answer)}` };
};

/** The args of a fix from a match whose groups are (page) (book) (exercise) (item) [(answer)]. */
const fixArgs = (change: "answers" | "variant" | "exclude" | "open") => (m: RegExpMatchArray, original: string) => ({
  ...(m[1] !== undefined ? { page: num(m[1]) } : {}),
  ...bookOf(m, original, 2),
  ...(m[3] !== undefined ? { exercise: m[3] } : {}),
  item: m[4] as string,
  change,
  ...(change === "exclude" || change === "open" ? {} : { answer: cutOriginal(m, original, 5) }),
  nonce: randomUUID(),
});

export const answerKeysIntents: RuleIntent[] = [
  {
    // "Không có đáp án đâu em", "em tự chấm đi": the answer to his question about a page's key.
    action: NO_KEY_ACTION,
    feature: FEATURE_ID,
    patterns: [NO_KEY],
    args: (_m, original) => ({ ...(pageIn(original) !== undefined ? { page: pageIn(original) } : {}), nonce: randomUUID() }),
    label: { vi: "Trang không có đáp án, Vinh tự giải rồi chấm", en: "No key for a page: Vinh solves it and marks" },
    example: { vi: "không có đáp án, em tự chấm đi", en: "no key, just mark it yourself" },
    triggers: [],
    command: (a) => ({ vi: `${a.page === undefined ? "" : `trang ${pageOf(a.page)} `}không có đáp án`, en: `no key${a.page === undefined ? "" : ` for page ${pageOf(a.page)}`}` }),
  },
  {
    // "đáp án trang 24 bài 1: 1 went, 2 saw/seen" (typed), "đáp án trang 24 sách B2: bài 1: 1 went; bài 2: 1 a".
    action: "key.add",
    feature: FEATURE_ID,
    patterns: [capped(MAX_TYPED_KEY, /^(?:dap an|answer key|key)\s+(?:trang|page|p\.?)\s*(\d{1,4})(?:\s*,?\s*(?:sach|book)\s+(.+?))?(?:\s*,?\s*(?:bai|exercise|ex\.?)\s*([0-9]{1,3}[a-z]?))?\s*:\s*(\S.*)$/u)],
    args: (m, original) => ({
      page: num(m[1]),
      ...bookOf(m, original, 2),
      ...(m[3] !== undefined ? { exercise: m[3] } : {}),
      items: cutOriginal(m, original, 4),
      nonce: randomUUID(),
    }),
    label: { vi: "Thêm đáp án gõ tay", en: "Add a typed answer key" },
    example: { vi: "đáp án trang 24 bài 1: 1 went, 2 saw", en: "answer key page 24 exercise 1: 1 went, 2 saw" },
    triggers: [],
    command: (a) => ({
      vi: `đáp án trang ${pageOf(a.page)}${a.book === undefined ? "" : ` sách ${str(a.book)}`}${a.exercise === undefined ? "" : ` bài ${str(a.exercise)}`}: ${str(a.items)}`,
      en: `answer key page ${pageOf(a.page)}${a.book === undefined ? "" : ` book ${str(a.book)}`}${a.exercise === undefined ? "" : ` exercise ${str(a.exercise)}`}: ${str(a.items)}`,
    }),
  },
  {
    // "Đáp án trang 24 sách B2 nhé" with (or right after) a photo of the teacher's page; "đáp án cả sách B2" with a file. Without a photo it shows the
    // stored key of that page.
    action: "key.add",
    feature: FEATURE_ID,
    patterns: [capped(MAX_COMMAND, /^(?:dap an|answer key)(?:\s+(?:ca|toan bo|day du|cua))?(?:\s+(?:trang|page)\s*(\d{1,4}))?(?:\s*,?\s*(?:sach|book)\s+([^:?]+?))?(?:\s+(?:nhe|nha|nhen|a|ha|em nhe|nha em|please))*\s*[.!]*$/u)],
    args: (m, original) => ({ ...(m[1] !== undefined ? { page: num(m[1]) } : {}), ...bookOf(m, original, 2), nonce: randomUUID() }),
    label: { vi: "Thêm đáp án từ ảnh", en: "Add an answer key from a photo" },
    example: { vi: "đáp án trang 24 sách B2 (kèm ảnh)", en: "answer key page 24 book B2 (with a photo)" },
    triggers: [],
    command: (a) => ({
      vi: `đáp án${a.page === undefined ? "" : ` trang ${pageOf(a.page)}`}${a.book === undefined ? "" : ` sách ${str(a.book)}`}`,
      en: `answer key${a.page === undefined ? "" : ` page ${pageOf(a.page)}`}${a.book === undefined ? "" : ` book ${str(a.book)}`}`,
    }),
  },
  {
    // "Bài 3 câu 2 chấp nhận cả 'has gone'".
    action: "key.fix",
    feature: FEATURE_ID,
    patterns: [VARIANT],
    args: fixArgs("variant"),
    label: { vi: "Chấp nhận thêm một đáp án", en: "Accept one more answer" },
    example: { vi: "bài 3 câu 2 chấp nhận cả has gone", en: "exercise 3 item 2 also accept has gone" },
    triggers: [],
    command: fixCommand,
  },
  {
    // "bỏ câu 4, không tính", "câu 4 không tính".
    action: "key.fix",
    feature: FEATURE_ID,
    patterns: [EXCLUDE_FIRST, EXCLUDE_AFTER],
    args: fixArgs("exclude"),
    label: { vi: "Bỏ một câu không tính điểm", en: "Leave an item out of the score" },
    example: { vi: "bỏ câu 4, không tính", en: "drop item 4, not scored" },
    triggers: [],
    command: fixCommand,
  },
  {
    // "bài 3 câu 2 là câu mở": its answers are only samples.
    action: "key.fix",
    feature: FEATURE_ID,
    patterns: [OPEN],
    args: fixArgs("open"),
    label: { vi: "Ghi một câu là câu mở", en: "Mark an item as an open question" },
    example: { vi: "bài 3 câu 2 là câu mở", en: "exercise 3 item 2 is an open question" },
    triggers: [],
    command: fixCommand,
  },
  {
    // "bài 2 câu 3 là has gone", "trang 24 sách B2 bài 2 câu 3 là went".
    action: "key.fix",
    feature: FEATURE_ID,
    patterns: [ANSWERS],
    args: fixArgs("answers"),
    label: { vi: "Sửa đáp án một câu", en: "Change one item's answer" },
    example: { vi: "bài 2 câu 3 là has gone", en: "exercise 2 item 3 is has gone" },
    triggers: [],
    command: fixCommand,
  },
  {
    // "xem đáp án trang 24 sách B2", "cho chị xem đáp án trang 24".
    action: "key.show",
    feature: FEATURE_ID,
    patterns: [
      capped(MAX_COMMAND, /^(?:xem|cho (?:em|chi|anh|minh|co|thay|toi) xem|gui (?:em|chi|anh|minh|co|thay|toi)\s+|gui lai|show(?: me)?|send me)\s*(?:lai\s+)?(?:dap an|the answer key|answer key|key)\s+(?:trang|page|for page)\s*(\d{1,4})(?:\s*,?\s*(?:sach|book|of book)\s+(.+?))?(?:\s+(?:nhe|nha|a|voi|di|please))*\s*[.!?]*$/u),
    ],
    args: (m, original) => ({ page: num(m[1]), ...bookOf(m, original, 2), nonce: randomUUID() }),
    label: { vi: "Xem đáp án đã lưu", en: "Show a stored answer key" },
    example: { vi: "xem đáp án trang 24 sách B2", en: "show answer key page 24 book B2" },
    triggers: [],
    command: (a) => ({
      vi: `xem đáp án trang ${pageOf(a.page)}${a.book === undefined ? "" : ` sách ${str(a.book)}`}`,
      en: `show answer key page ${pageOf(a.page)}${a.book === undefined ? "" : ` book ${str(a.book)}`}`,
    }),
  },
  {
    // "Lớp B2.2 dùng sách Prepare 6": the answer to the daily question about a class's book.
    action: "key.book",
    feature: FEATURE_ID,
    patterns: [capped(MAX_COMMAND, /^(?:lop|class)\s+([abc][12]\.\d+|ie\s?\d+)\s+(?:dung|hoc|uses?|is using|works from)\s+(?:sach|book|giao trinh)\s+(\S.*)$/u)],
    args: (m, original) => ({ classId: (m[1] as string).toUpperCase().replace(/\s+/gu, ""), book: bookName(cutOriginal(m, original, 2)), nonce: randomUUID() }),
    label: { vi: "Ghi sách của lớp", en: "Record a class's book" },
    example: { vi: "lớp B2.2 dùng sách Prepare 6", en: "class B2.2 uses book Prepare 6" },
    triggers: [],
    command: (a) => ({ vi: `lớp ${str(a.classId)} dùng sách ${str(a.book)}`, en: `class ${str(a.classId)} uses book ${str(a.book)}` }),
  },
];
