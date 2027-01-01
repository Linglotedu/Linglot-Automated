import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature, type RuleIntent } from "@linglot/core";
import { notebookActions } from "./actions.js";
import { FEATURE_ID } from "./model.js";
import { notebookJobs, notebookObservers } from "./jobs.js";
import { notebookMigrations } from "./migrations.js";
import { NOTEBOOK_DEFAULTS, notebookSettingsSchema } from "./settings.js";

export { NOTEBOOK_DEFAULTS, notebookSettingsSchema, type NotebookSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "ask.md")));

/** What he can be asked about his notebook, as the help says it. */
const intents: RuleIntent[] = [
  {
    action: "notebook.list",
    feature: FEATURE_ID,
    label: { vi: "Những việc đang vướng", en: "What I am stuck on" },
    example: { vi: "em đang vướng những gì", en: "what are you stuck on" },
    command: () => ({ vi: "em đang vướng những gì", en: "what are you stuck on" }),
  },
  {
    action: "memory.update",
    feature: FEATURE_ID,
    label: { vi: "Dặn Vinh nhớ, sửa hay bỏ một điều", en: "Tell me to remember, change or drop something" },
    example: { vi: "ghi nhớ: <nội dung>", en: "remember: <what>" },
    command: (a) => ({ vi: `ghi nhớ: ${typeof a.text === "string" ? a.text : ""}`, en: `remember: ${typeof a.text === "string" ? a.text : ""}` }),
  },
  {
    action: "memory.list",
    feature: FEATURE_ID,
    label: { vi: "Những điều Vinh đang nhớ", en: "What I remember" },
    example: { vi: "em đang nhớ những gì", en: "what do you remember" },
    command: () => ({ vi: "em đang nhớ những gì", en: "what do you remember" }),
  },
];

/**
 * Vinh's notebook: he asks and follows up, remembers what he is told (the centre and its classes, people, how to work), and keeps the list of
 * problems and wishes a person decides on. The store is `pack.notebook` (engine.ts), open to every feature.
 */
export const notebook = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Sổ tay của Vinh", en: "Vinh's notebook" },
  description: {
    vi: "Vinh nhớ điều được dặn để trả lời các lần sau (“khối B2 nghỉ Tết từ 25/1 đến 5/2”), kèm phạm vi, ai được nghe và thời hạn; nhớ biệt danh, cách xưng hô; đổi vài cài đặt theo lời dặn, bỏ đi được. Nhân viên nhờ nhắc việc gì, một lần hay lặp lại, thì đến giờ Vinh nhắc. Lời dặn khác về cách làm, lần bị sửa và việc chưa làm được thì ghi vào danh sách để Trí xem, duyệt rồi mới làm theo. Chưa rõ thì Vinh hỏi thầy cô và ban quản lý, nhắc lại trong giờ làm việc rồi mới báo nhóm vận hành. Xem và sửa tất cả ở trang Sổ tay.",
    en: "Vinh remembers what he is told, to answer from it later (“B2 classes are off for Tết from 25/1 to 5/2”), with where it holds, who may hear it and until when; remembers nicknames and how to address people; changes a few settings when told to, and drops them again. What a colleague asks to be reminded of, once or again and again, he reminds of when it is time. Other wishes about how he works, corrections and what he cannot do yet go on a list for Tri and are followed once he has approved them. When something is unclear he asks the teachers and the management, asks again in working hours and only then tells the operations group. All of it can be seen and changed on the Notebook page.",
  },
  source: ["Điều 9.3", "Điều 12.4"],
  // It writes only to colleagues, and only because one of them asked him to ask or to remind; groups nobody confirmed stay
  // closed to it (the send gate). A promise to remind somebody must be kept from the first day, so it starts switched on.
  defaultMode: "auto",
  managementOnly: true,
  settings: {
    schema: notebookSettingsSchema,
    defaults: NOTEBOOK_DEFAULTS,
    fields: {
      followUpAfterMinutes: { labelVi: "Hỏi mà chưa ai trả lời: nhắc lại sau bao nhiêu phút (tính giờ làm việc)", labelEn: "No answer to a question: first reminder after this many minutes (working time)", edit: "page" },
      nextDayAt: { labelVi: "Giờ nhắc lại lần hai vào hôm sau", labelEn: "Time of the second reminder, the next day", edit: "page" },
      escalateAfterMinutes: { labelVi: "Sau lần nhắc thứ hai bao nhiêu phút thì báo nhóm vận hành", labelEn: "Minutes after the second reminder before the operations group is told", edit: "page" },
      nightFrom: { labelVi: "Không hỏi ai từ lúc", labelEn: "Ask nobody from", edit: "confirm" },
      nightTo: { labelVi: "Không hỏi ai đến lúc", labelEn: "Ask nobody until", edit: "confirm" },
      offerAfterRelay: { labelVi: "Sau khi thầy cô trả lời phụ huynh qua Vinh, hỏi có lưu câu trả lời cho lớp không", labelEn: "After a teacher answers a parent through Vinh, offer to keep the answer for the class", edit: "page" },
      keepDays: { labelVi: "Câu trả lời được lưu như vậy dùng trong bấy nhiêu ngày", labelEn: "Days an answer kept that way is used", edit: "page" },
    },
  },
  actions: notebookActions,
  observers: notebookObservers,
  jobs: notebookJobs,
  intents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: notebookMigrations,
});
