import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { knowledgeNotesActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { knowledgeNotesIntents } from "./intents.js";
import { KNOWLEDGE_NOTES_DEFAULTS, knowledgeNotesSettingsSchema } from "./settings.js";

export { KNOWLEDGE_NOTES_DEFAULTS, knowledgeNotesSettingsSchema, type KnowledgeNotesSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "list.md")));

/**
 * Knowledge notes (feature architecture §6.6; Phase 4 plan, Task 6): the management teaches Vinh answers to reuse
 * ("ghi nhớ: …"), each with a scope (a class, a level, every class), an audience (families, or staff only: fees, refunds,
 * staff and complaints always) and an end date read from the words; Vinh reads all three back before storing. Staff list,
 * ask and drop notes in chat. The answers to families are given by `family-qa` and `handoff` through
 * `src/conversation/notes.ts`, under their own modes; after a person answered a family's question through Vinh, Vinh offers
 * to keep that answer for the class. This feature itself writes only to the person who asked (management-only).
 */
export const knowledgeNotes = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Ghi nhớ của Vinh", en: "Vinh's notes" },
  description: {
    vi: "Ban quản lý dặn Vinh một điều để trả lời các lần sau, ví dụ “ghi nhớ: khối B2 nghỉ Tết từ 25/1 đến 5/2”. Vinh lưu ngay và nói lại đã ghi gì: phạm vi (một lớp, một khối hay mọi lớp), ai được nghe và thời hạn. Điều về học phí, hoàn tiền, nhân sự, khiếu nại chỉ dùng nội bộ, không bao giờ nói với gia đình. Khi phụ huynh hỏi đúng điều đã dặn, Vinh trả lời từ đó (theo chế độ của “Trả lời gia đình” và “Chuyển tin gia đình cho thầy cô”); hết hạn thì không dùng nữa. Thầy cô trả lời một câu hỏi qua Vinh xong, Vinh hỏi có lưu câu đó cho lớp không. Hỏi “Vinh đang ghi nhớ những gì”, bỏ bằng “bỏ ghi nhớ số 3”.",
    en: "The management tells Vinh something to answer next time, e.g. “remember: B2 classes are off for Tết from 25/1 to 5/2”. Vinh saves it at once and says what was kept: the scope (one class, one level or every class), who may hear it and the end date. Anything about fees, refunds, staff or complaints is staff only and never told to families. When a parent asks exactly that, Vinh answers from the note (under the modes of “Answers to families” and “Family messages to the teachers”); after the end date it is not used. After a teacher answers a family's question through Vinh, Vinh asks whether to keep that answer for the class. Ask “what do you remember”; drop one with “forget note 3”.",
  },
  source: ["Điều 9.3", "Điều 12.4"],
  // Writes only to the person who asked (read-backs, lists); what families hear goes through family-qa and handoff.
  managementOnly: true,
  defaultMode: "auto",
  settings: {
    schema: knowledgeNotesSettingsSchema,
    defaults: KNOWLEDGE_NOTES_DEFAULTS,
    fields: {
      offerAfterRelay: { labelVi: "Sau khi thầy cô trả lời phụ huynh qua Vinh, hỏi có lưu câu trả lời cho lớp không", labelEn: "After a teacher answers a parent through Vinh, offer to keep the answer for the class", edit: "page" },
      keepDays: { labelVi: "Câu trả lời được lưu như vậy dùng trong bấy nhiêu ngày", labelEn: "Days an answer kept that way is used", edit: "page" },
    },
  },
  actions: knowledgeNotesActions,
  observers: [],
  jobs: [],
  intents: knowledgeNotesIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: [],
});
