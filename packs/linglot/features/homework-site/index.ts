import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature, type FeatureCtx } from "@linglot/core";
import type { LinglotServices } from "../../src/services.js";
import { homeworkSiteActions } from "./actions.js";
import { homeworkSiteIntents } from "./intents.js";
import { FEATURE_ID, linkObservers, settle } from "./links.js";
import { homeworkSiteMigrations } from "./migrations.js";
import { HOMEWORK_SITE_DEFAULTS, homeworkSiteSettingsSchema } from "./settings.js";

export { HOMEWORK_SITE_DEFAULTS, homeworkSiteSettingsSchema, type HomeworkSiteSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "link.md")));

/**
 * Asks the homework site every ten minutes what was given and who handed in (`HomeworkSite`). It writes to nobody by itself: reminders, tables and
 * answers find the Workbook of such a class where they look for homework and scores anyway, and look again right before they speak. A teacher who
 * says so has each family sent its child's own link, pinned to the top of its group.
 */
export const homeworkSite = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Workbook làm trên study.linglot.vn", en: "Workbook on study.linglot.vn" },
  description: {
    vi: "Lớp làm Workbook trên trang bài tập (study.linglot.vn) thì mười phút một lần Vinh hỏi trang đó: thầy cô đã giao bài nào, bạn nào nộp rồi, điểm lần đầu bao nhiêu. Nhắc bài, bảng thống kê và câu trả lời của Vinh lấy theo đó; bạn chưa nộp ảnh mà đã làm trên trang thì không bị nhắc. Trang không trả lời quá nửa giờ thì Vinh không nói ai còn thiếu Workbook. Thầy cô hỏi một bạn hay cả lớp làm bài trên đó thế nào, mạnh yếu phần nào, sai câu nào thì Vinh mở trang ra xem rồi trả lời. Tự nó không nhắn cho ai; thầy cô bảo gửi link thì mỗi nhà nhận link riêng của con mình, ghim ở đầu nhóm riêng; nhóm không cho ghim thì link vào tin, và Vinh báo lại thầy cô.",
    en: "For a class that does its Workbook on the homework site (study.linglot.vn) Vinh asks that site every ten minutes what the teacher gave, who handed in and the score of the first try. His reminders, tables and answers follow it. When the site has not answered for half an hour he tells nobody that a Workbook is missing. Asked how a student or a class does there, what they are weak at or got wrong, he looks it up and answers. It writes to nobody by itself; when a teacher says so, each family gets its child's own link, pinned to the top of its group; where the group does not let him pin it goes as a message, and he tells the teacher.",
  },
  source: ["BS-2"],
  defaultMode: "auto",
  onRequest: true,
  settings: { schema: homeworkSiteSettingsSchema, defaults: HOMEWORK_SITE_DEFAULTS, fields: { url: { labelVi: "Địa chỉ trang bài tập", labelEn: "Address of the homework site", edit: "readonly" } } },
  secrets: ["HOMEWORK_SITE_KEY"],
  hosts: ["study.linglot.vn"],
  actions: homeworkSiteActions,
  intents: homeworkSiteIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: homeworkSiteMigrations,
  observers: linkObservers,
  jobs: [
    {
      id: "ask",
      schedule: () => ({ cron: "*/10 * * * *" }),
      catchUpMinutes: 5,
      async run(c: FeatureCtx<unknown>) {
        const ctx = c as FeatureCtx<LinglotServices>;
        settle(ctx);
        if (ctx.pack.modeOf(FEATURE_ID) !== "off") await ctx.pack.site.refresh();
      },
    },
  ],
});
