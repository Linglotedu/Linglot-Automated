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
 * Answer keys (feature design §5.1; Phase 3 plan, Task 4). A GV sends a photo of the teacher's page ("Đáp án trang 24
 * sách B2 nhé") or types the key; the vision tier reads it, Vinh reads it back as a numbered list by direct message and
 * stores it on "ok", by book and page, for every class on that book. One item can be changed, accepted in another form or
 * left out of the score (a stored key gets a new version; grading scores its drafts again). Pages grading met without a
 * key, and classes whose book nobody named, are asked of the class's GV in one message a day, once each.
 */
export const answerKeys = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Đáp án để chấm bài", en: "Answer keys for grading" },
  description: {
    vi: "Giáo viên gửi ảnh trang đáp án trong sách giáo viên kèm câu “Đáp án trang 24 sách B2 nhé” (hoặc gõ “đáp án trang 24 bài 1: 1 went, 2 saw”); Vinh đọc ảnh, gửi lại danh sách đáp án đánh số qua tin nhắn riêng và chỉ lưu khi giáo viên trả lời “ok”. Đáp án lưu theo sách và trang, mọi lớp học cùng sách dùng chung. Sửa một câu (“bài 3 câu 2 chấp nhận cả has gone”, “bỏ câu 4, không tính”) thì Vinh đọc lại trước khi sửa, và bài đang chờ duyệt được chấm lại. Trang nào chưa có đáp án, lớp nào chưa biết dùng sách nào thì Vinh hỏi giáo viên của lớp mỗi ngày một tin, mỗi trang chỉ hỏi một lần.",
    en: "A teacher sends a photo of the answer page of the teacher's book with “Đáp án trang 24 sách B2 nhé” (or types “answer key page 24 exercise 1: 1 went, 2 saw”); Vinh reads it, sends the numbered key back by direct message and stores it only after the teacher replies “ok”. Keys are stored by book and page and shared by every class on that book. Changing one item (“exercise 3 item 2 also accept has gone”, “drop item 4, not scored”) is read back first, and work waiting for review is graded again. Pages with no key yet, and classes whose book nobody named, are asked of the class's teacher in one message a day, each page once.",
  },
  source: ["Điều 11.3", "Điều 14.3"],
  defaultMode: "shadow",
  settings: {
    schema: answerKeysSettingsSchema,
    defaults: ANSWER_KEYS_DEFAULTS,
    fields: {
      askAt: { labelVi: "Giờ hỏi giáo viên các trang còn thiếu đáp án (mỗi ngày một tin)", labelEn: "Time of the daily question to teachers about pages with no key", edit: "page" },
      photoMinutes: { labelVi: "Sau khi gửi ảnh bao nhiêu phút thì câu “đáp án trang …” vẫn đọc ảnh đó", labelEn: "Minutes after a photo that “answer key page …” still reads it", edit: "page" },
      books: { labelVi: "Sách của từng lớp hoặc trình độ (mã lớp hoặc trình độ → tên sách)", labelEn: "Book of each class or level (class or level code → book name)", edit: "readonly" },
    },
  },
  actions: answerKeysActions,
  observers: answerKeysObservers,
  jobs: answerKeysJobs,
  intents: answerKeysIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: answerKeysMigrations,
});
