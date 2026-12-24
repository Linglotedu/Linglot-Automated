import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { answerKeysActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { answerKeysIntents } from "./intents.js";
import { answerKeysJobs } from "./jobs.js";
import { answerKeysMigrations } from "./migrations.js";
import { answerKeysObservers } from "./observers.js";
import { ANSWER_KEYS_DEFAULTS, answerKeysSettingsSchema } from "./settings.js";

export { ANSWER_KEYS_DEFAULTS, answerKeysSettingsSchema, type AnswerKeysSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "ask.md")));

/**
 * Answer keys (BS-1 §8). When Workbook pages are set and one has no key, the class's teacher group is asked at once (`ask.ts`). A
 * teacher sends a photo there, or "Đáp án trang 24 sách B2" with one anywhere, a short file (`files.ts`), or types the key; books and
 * whole answer books are prepared by hand and loaded (`src/domain/prepared-book.ts`). The vision tier reads it, Vinh reads it back where it was sent and stores it on the sender's yes, by
 * book and page (the unit kept), for every class on that book. One item can be changed, accepted in another form, left out of the
 * score or marked an open question (a stored key gets a new version; marking scores its work again).
 */
export const answerKeys = defineFeature({
  id: FEATURE_ID,
  version: "2.0.0",
  title: { vi: "Đáp án để chấm bài", en: "Answer keys for grading" },
  description: {
    vi: "Vinh cần đáp án để chấm Workbook. Khi thầy cô giao trang nào mà chưa có đáp án, Vinh hỏi ngay trong nhóm giáo viên của lớp; thầy cô chụp trang đáp án gửi vào đó là được, hoặc gõ “đáp án trang 24 bài 1: 1 went, 2 saw”. Gửi cả tệp đáp án cũng được, tới 10 trang: Vinh đọc hết rồi hỏi một lần. Sách mới và cả quyển đáp án thì gửi cho Tri chuẩn bị, Vinh không nhận. Vinh đọc lại đáp án, người gửi trả lời “duyệt” (tin nhắn riêng thì “ok”) mới lưu. Đáp án lưu theo sách, Unit và trang, mọi lớp học cùng sách dùng chung, không bao giờ gửi cho học sinh hay phụ huynh. Sửa một câu: “bài 3 câu 2 chấp nhận cả has gone”, “bỏ câu 4, không tính”, “bài 3 câu 2 là câu mở”.",
    en: "Vinh needs the answer key to mark the Workbook. When a teacher sets a page that has no key, he asks at once in the class's teacher group; a photo of the answer page sent there is enough, or type “answer key page 24 exercise 1: 1 went, 2 saw”. A file of answers works too, up to 10 pages: he reads all of it and asks once. A new book or a whole answer book goes to Tri, who prepares it; Vinh does not take it. He reads the key back and stores it only after the sender replies “duyệt” (“ok” in a direct message). Keys are stored by book, unit and page, shared by every class on that book, and never sent to students or parents. To change one item: “exercise 3 item 2 also accept has gone”, “drop item 4, not scored”, “exercise 3 item 2 is an open question”.",
  },
  source: ["BS-1", "Điều 11.3", "Điều 14.3"],
  defaultMode: "shadow",
  settings: {
    schema: answerKeysSettingsSchema,
    defaults: ANSWER_KEYS_DEFAULTS,
    fields: {
      photoMinutes: { labelVi: "Sau khi gửi ảnh bao nhiêu phút thì câu “đáp án trang …” vẫn đọc ảnh đó", labelEn: "Minutes after a photo that “answer key page …” still reads it", edit: "page" },
      maxFilePages: { labelVi: "Tệp đáp án dài tới bao nhiêu trang thì Vinh đọc (dài hơn thì không đọc)", labelEn: "Longest key file Vinh reads, in pages (a longer one is not read)", edit: "page" },
      books: { labelVi: "Sách của từng trình độ (lớp dùng sách khác thì chọn ở trang “Sách”)", labelEn: "Book of each level (choose the book of a class on another one on the page “Books”)", edit: "readonly" },
    },
  },
  actions: answerKeysActions,
  observers: answerKeysObservers,
  jobs: answerKeysJobs,
  intents: answerKeysIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: answerKeysMigrations,
});
