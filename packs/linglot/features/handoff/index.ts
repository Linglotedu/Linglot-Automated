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
 * Handing families' messages to people (scenarios §0.6, §1, §7, §8.A, §8.E; feature architecture §4.6–§4.7). What a family
 * tells Vinh (an absence, an excuse, a request for more time, "she did hand it in", a question no tool answers) is recorded
 * and passed to the class's TA and GV by direct message; a question gets a holding line and a code (#H3), and the answer is
 * relayed to the family in the person's own words. A family's question with no reply from staff or Vinh for 2 hours of
 * working time is handed to the TA and GV the same way; nobody answering for another 2 hours brings in the management.
 * Teachers send their own words to one family; staff see what is still waiting.
 */
export const handoff = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Chuyển tin gia đình cho thầy cô", en: "Family messages to the teachers" },
  description: {
    vi: "Gia đình báo con nghỉ, xin gia hạn, nói con đã nộp bài, hay hỏi điều Vinh không có dữ liệu để trả lời: Vinh ghi lại, nhắn riêng TA và GV của lớp, trả lời gia đình một câu (không bao giờ tự cho phép hay hứa). Câu hỏi được chuyển kèm mã (#H3); thầy cô trả lời bằng “#H3 …” thì Vinh gửi nguyên văn vào nhóm của gia đình (trong giờ im lặng, mặc định 23:30–06:00, thì chờ đến hết giờ im lặng). Tin phụ huynh hỏi trong nhóm riêng hay nhóm lớp mà 2 giờ làm việc chưa ai trả lời thì Vinh chuyển cho TA, GV; thêm 2 giờ nữa chưa ai trả lời thì hỏi ban quản lý. Báo nghỉ, báo lý do thì tạm dừng nhắc bài cho con 48 giờ. Tin buổi sáng ghi số tin phụ huynh chờ quá lâu theo từng lớp.",
    en: "When a family reports an absence, asks for more time, says the work was handed in, or asks something Vinh has no records for, Vinh records it, tells the class's TA and GV by direct message and replies one line to the family (never granting or promising anything). A question is passed on with a code (#H3); when the teacher answers “#H3 …”, Vinh sends the answer word for word to the family's group (during quiet hours, 23:30–06:00 by default, it waits until they end). A parent's question in a private or class group that nobody answered for 2 working hours goes to the TA and GV; 2 more hours without an answer and the management is asked. An absence or an excuse pauses the child's homework nudges for 48 hours. The morning message counts the parent messages that waited too long, per class.",
  },
  source: ["Điều 3.3", "Điều 9.3", "Điều 12.4"],
  defaultMode: "shadow",
  settings: {
    schema: handoffSettingsSchema,
    defaults: HANDOFF_DEFAULTS,
    fields: {
      watchAfterMinutes: { labelVi: "Tin phụ huynh chưa ai trả lời sau bao nhiêu phút làm việc thì chuyển cho TA, GV", labelEn: "Working minutes without a reply before a parent's message goes to the TA and GV", edit: "page" },
      escalateAfterMinutes: { labelVi: "Câu hỏi đã chuyển mà chưa ai trả lời sau bao nhiêu phút làm việc thì hỏi ban quản lý", labelEn: "Working minutes without an answer before a passed-on question goes to the management", edit: "page" },
      pauseHours: { labelVi: "Gia đình báo nghỉ, báo lý do: tạm dừng nhắc bài cho con bao nhiêu giờ", labelEn: "Hours an absence or excuse pauses the child's homework nudges", edit: "page" },
      contextMessages: { labelVi: "Số tin trước đó gửi kèm khi chuyển câu hỏi cho thầy cô", labelEn: "Earlier messages sent along with a passed-on question", edit: "page" },
      leads: { labelVi: "Người lạ nhắn riêng: trả lời một câu và báo ban quản lý (bật khi đã chốt câu trả lời)", labelEn: "Strangers' direct messages: one line and an alert to the management (switch on once the line is agreed)", edit: "page" },
    },
  },
  actions: handoffActions,
  observers: handoffObservers,
  jobs: handoffJobs,
  intents: handoffIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: handoffMigrations,
});
