import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { handoffActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { handoffIntents } from "./intents.js";
import { handoffJobs } from "./jobs.js";
import { handoffMigrations } from "./migrations.js";
import { handoffObservers } from "./observers.js";
import { HANDOFF_DEFAULTS, handoffSettingsSchema } from "./settings.js";

export { HANDOFF_DEFAULTS, handoffSettingsSchema, type HandoffSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "holding.md")));

/**
 * Handing families' messages to people. What a family
 * tells Vinh (an absence, an excuse, a request for more time, "she did hand it in", a question no tool answers) is recorded
 * and passed to the class's TA and GV by direct message; a question gets a holding line and a code (#H3), and the answer is
 * relayed to the family in the person's own words. A family's question with no reply from staff or Vinh for 2 hours of
 * working time is handed to the TA and GV the same way; nobody answering for another 3 hours, the class's main teacher is
 * reminded once, and 2 hours after that the management is asked.
 * Teachers send their own words to one family; staff see what is still waiting.
 */
export const handoff = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Chuyển tin gia đình cho thầy cô", en: "Family messages to the teachers" },
  description: {
    vi: "Gia đình báo con nghỉ, xin gia hạn, nói con đã nộp bài, hay hỏi điều Vinh không có dữ liệu để trả lời: Vinh ghi lại, thả like, báo nhóm giáo viên của lớp (không bao giờ tự cho phép hay hứa). Thầy cô trả lời ngay dưới tin đó thì Vinh gửi nguyên văn vào nhóm của gia đình. Tin phụ huynh hỏi trong nhóm riêng hay nhóm lớp mà 2 giờ làm việc chưa ai trả lời thì Vinh chuyển cho TA, GV; thêm 3 giờ nữa chưa ai trả lời thì nhắc giáo viên chính một lần, nhắc rồi thêm 2 giờ vẫn chưa thì hỏi ban quản lý. Con ốm thì thôi nhắc bài đến khi đi học lại. Tin buổi sáng ghi số tin phụ huynh chờ quá lâu theo từng lớp.",
    en: "When a family reports an absence, asks for more time, says the work was handed in, or asks something Vinh has no records for, Vinh records it, likes it and tells the class's teacher group (never granting or promising anything). When a teacher replies to that message, Vinh sends the answer word for word to the family's group. A parent's question in a private or class group that nobody answered for 2 working hours goes to the TA and GV; 3 more hours without an answer and the main teacher is reminded once, 2 hours after that the management is asked. A sick child gets no homework nudges until they are back. The morning message counts the parent messages that waited too long, per class.",
  },
  source: ["Điều 3.3", "Điều 9.3", "Điều 12.4"],
  defaultMode: "shadow",
  settings: {
    schema: handoffSettingsSchema,
    defaults: HANDOFF_DEFAULTS,
    fields: {
      watchAfterMinutes: { labelVi: "Tin phụ huynh chưa ai trả lời sau bao nhiêu phút làm việc thì chuyển cho TA, GV", labelEn: "Working minutes without a reply before a parent's message goes to the TA and GV", edit: "page" },
      escalateAfterMinutes: { labelVi: "Nhắc giáo viên chính rồi mà vẫn chưa ai trả lời: sau bao nhiêu phút làm việc nữa thì hỏi ban quản lý", labelEn: "Working minutes after the main teacher was reminded before a question still without an answer goes to the management", edit: "page" },
      remindAfterMinutes: { labelVi: "Câu hỏi đã chuyển mà chưa ai trả lời sau bao nhiêu phút làm việc thì nhắc giáo viên chính một lần, gộp các câu của lớp", labelEn: "Working minutes without an answer before the class's main teacher is reminded once of the passed-on questions, all in one message", edit: "page" },
      contextMessages: { labelVi: "Số tin trước đó gửi kèm khi chuyển câu hỏi cho thầy cô", labelEn: "Earlier messages sent along with a passed-on question", edit: "page" },
    },
  },
  actions: handoffActions,
  observers: handoffObservers,
  jobs: handoffJobs,
  intents: handoffIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: handoffMigrations,
});
