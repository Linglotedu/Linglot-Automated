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

/** The two questions about the notebook that work without the AI too. */
const intents: RuleIntent[] = [
  {
    action: "notebook.list",
    feature: FEATURE_ID,
    patterns: [
      /^\s*(?:vinh\s+(?:oi\s+)?)?(?:em\s+)?dang\s+(?:vuong|ket)\s+(?:nhung\s+)?(?:gi|cho nao|viec gi)(?:\s+(?:vay|the|a|nhi|khong))*[\s?.!]*$/,
      /^\s*(?:vinh\s+(?:oi\s+)?)?co\s+ai\s+gop\s+y\s+gi\s+(?:cho\s+em\s+)?(?:khong|ko)[\s?.!]*$/,
      /^\s*what\s+are\s+you\s+stuck\s+on[\s?.!]*$/,
    ],
    args: () => ({}),
    label: { vi: "Những việc đang vướng", en: "What I am stuck on" },
    example: { vi: "em đang vướng những gì", en: "what are you stuck on" },
    triggers: ["dang vuong nhung gi", "co ai gop y gi khong", "what are you stuck on"],
    guess: () => ({}),
    command: () => ({ vi: "em đang vướng những gì", en: "what are you stuck on" }),
  },
  {
    action: "notebook.recall",
    feature: FEATURE_ID,
    patterns: [/^\s*(?:vinh\s+(?:oi\s+)?)?(?:em\s+)?(?:dang\s+)?nho\s+(?:nhung\s+)?gi\s+ve\s+(?:lop\s+)?(?<cls>(?:[abc][12]\.\d+|ie\d+))(?:\s+(?:vay|the|a|nhi))*[\s?.!]*$/, /^\s*what\s+do\s+you\s+remember\s+about\s+(?:class\s+)?(?<cls>(?:[abc][12]\.\d+|ie\d+))[\s?.!]*$/],
    args: (m) => ({ about: "class", classId: (m.groups?.cls ?? "").toUpperCase() }),
    label: { vi: "Vinh nhớ gì về một lớp", en: "What I remember about a class" },
    example: { vi: "em nhớ gì về lớp <mã lớp>", en: "what do you remember about <class>" },
    triggers: ["nho gi ve lop", "what do you remember about"],
    command: (a) => ({ vi: `em nhớ gì về lớp ${typeof a.classId === "string" ? a.classId : ""}`, en: `what do you remember about ${typeof a.classId === "string" ? a.classId : ""}` }),
  },
];

/**
 * Vinh's notebook: he asks and follows up, follows what staff tell him about his work, remembers what helps him with
 * people, and writes down what he could not do. The store is `pack.notebook` (engine.ts), open to every feature.
 */
export const notebook = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Sổ tay của Vinh", en: "Vinh's notebook" },
  description: {
    vi: "Vinh hỏi thầy cô và ban quản lý khi chưa rõ, nhắc lại trong giờ làm việc rồi mới báo nhóm vận hành; nghe lời dặn về cách làm việc (của từng lớp, từng người) và làm theo, bỏ đi được; nhớ biệt danh, cách xưng hô và những lần bị sửa; việc chưa làm được thì ghi lại để Trí xem. Xem và sửa tất cả ở trang Sổ tay.",
    en: "Vinh asks the teachers and the management when something is unclear, follows up in working hours and only then tells the operations group; takes instructions about how he works (per class, per person), follows them and can drop them; remembers nicknames, forms of address and corrections; and writes down what he cannot do yet for Tri. See and change it all on the Notebook page.",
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
      summaries: { labelVi: "Tóm tắt ngắn mỗi nhóm đang nói chuyện (mỗi nhóm nhiều nhất một lần AI một ngày)", labelEn: "Keep a short summary of each active group (at most one AI call per group a day)", edit: "page" },
    },
  },
  actions: notebookActions,
  observers: notebookObservers,
  jobs: notebookJobs,
  intents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: notebookMigrations,
});
