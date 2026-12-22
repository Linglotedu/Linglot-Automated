
import { type Bi, type RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";
import { NO_KEY_ACTION, } from "./no-key.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const pageOf = (v: unknown): string => (typeof v === "number" ? String(v) : str(v));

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

export const answerKeysIntents: RuleIntent[] = [
  {
    // "Không có đáp án đâu em", "em tự chấm đi": the answer to his question about a page's key.
    action: NO_KEY_ACTION,
    feature: FEATURE_ID,
    label: { vi: "Trang không có đáp án, Vinh tự giải rồi chấm", en: "No key for a page: Vinh solves it and marks" },
    example: { vi: "không có đáp án, em tự chấm đi", en: "no key, just mark it yourself" },
    command: (a) => ({ vi: `${a.page === undefined ? "" : `trang ${pageOf(a.page)} `}không có đáp án`, en: `no key${a.page === undefined ? "" : ` for page ${pageOf(a.page)}`}` }),
  },
  {
    // "đáp án trang 24 bài 1: 1 went, 2 saw/seen" (typed), "đáp án trang 24 sách B2: bài 1: 1 went; bài 2: 1 a".
    action: "key.add",
    feature: FEATURE_ID,
    label: { vi: "Thêm đáp án gõ tay", en: "Add a typed answer key" },
    example: { vi: "đáp án trang 24 bài 1: 1 went, 2 saw", en: "answer key page 24 exercise 1: 1 went, 2 saw" },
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
    label: { vi: "Thêm đáp án từ ảnh", en: "Add an answer key from a photo" },
    example: { vi: "đáp án trang 24 sách B2 (kèm ảnh)", en: "answer key page 24 book B2 (with a photo)" },
    command: (a) => ({
      vi: `đáp án${a.page === undefined ? "" : ` trang ${pageOf(a.page)}`}${a.book === undefined ? "" : ` sách ${str(a.book)}`}`,
      en: `answer key${a.page === undefined ? "" : ` page ${pageOf(a.page)}`}${a.book === undefined ? "" : ` book ${str(a.book)}`}`,
    }),
  },
  {
    // "Bài 3 câu 2 chấp nhận cả 'has gone'".
    action: "key.fix",
    feature: FEATURE_ID,
    label: { vi: "Chấp nhận thêm một đáp án", en: "Accept one more answer" },
    example: { vi: "bài 3 câu 2 chấp nhận cả has gone", en: "exercise 3 item 2 also accept has gone" },
    command: fixCommand,
  },
  {
    // "bỏ câu 4, không tính", "câu 4 không tính".
    action: "key.fix",
    feature: FEATURE_ID,
    label: { vi: "Bỏ một câu không tính điểm", en: "Leave an item out of the score" },
    example: { vi: "bỏ câu 4, không tính", en: "drop item 4, not scored" },
    command: fixCommand,
  },
  {
    // "bài 3 câu 2 là câu mở": its answers are only samples.
    action: "key.fix",
    feature: FEATURE_ID,
    label: { vi: "Ghi một câu là câu mở", en: "Mark an item as an open question" },
    example: { vi: "bài 3 câu 2 là câu mở", en: "exercise 3 item 2 is an open question" },
    command: fixCommand,
  },
  {
    // "bài 2 câu 3 là has gone", "trang 24 sách B2 bài 2 câu 3 là went".
    action: "key.fix",
    feature: FEATURE_ID,
    label: { vi: "Sửa đáp án một câu", en: "Change one item's answer" },
    example: { vi: "bài 2 câu 3 là has gone", en: "exercise 2 item 3 is has gone" },
    command: fixCommand,
  },
  {
    // "xem đáp án trang 24 sách B2", "cho chị xem đáp án trang 24".
    action: "key.show",
    feature: FEATURE_ID,
    label: { vi: "Xem đáp án đã lưu", en: "Show a stored answer key" },
    example: { vi: "xem đáp án trang 24 sách B2", en: "show answer key page 24 book B2" },
    command: (a) => ({
      vi: `xem đáp án trang ${pageOf(a.page)}${a.book === undefined ? "" : ` sách ${str(a.book)}`}`,
      en: `show answer key page ${pageOf(a.page)}${a.book === undefined ? "" : ` book ${str(a.book)}`}`,
    }),
  },
  {
    // "Lớp B2.2 dùng sách Prepare 6": the answer to the daily question about a class's book.
    action: "key.book",
    feature: FEATURE_ID,
    label: { vi: "Ghi sách của lớp", en: "Record a class's book" },
    example: { vi: "lớp B2.2 dùng sách Prepare 6", en: "class B2.2 uses book Prepare 6" },
    command: (a) => ({ vi: `lớp ${str(a.classId)} dùng sách ${str(a.book)}`, en: `class ${str(a.classId)} uses book ${str(a.book)}` }),
  },
];
