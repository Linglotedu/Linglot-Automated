import { defineFeature, type FeatureCtx } from "@linglot/core";
import type { LinglotServices } from "../../src/services.js";
import { HOMEWORK_SITE_DEFAULTS, homeworkSiteSettingsSchema } from "./settings.js";

export { HOMEWORK_SITE_DEFAULTS, homeworkSiteSettingsSchema, type HomeworkSiteSettings } from "./settings.js";

const FEATURE_ID = "homework-site";

/**
 * Asks the homework site every ten minutes what was given and who handed in (`HomeworkSite`). It writes to nobody: reminders, tables and
 * answers find the Workbook of such a class where they look for homework and scores anyway, and look again right before they speak.
 */
export const homeworkSite = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Workbook làm trên study.linglot.vn", en: "Workbook on study.linglot.vn" },
  description: {
    vi: "Lớp làm Workbook trên trang bài tập (study.linglot.vn) thì mười phút một lần Vinh hỏi trang đó: thầy cô đã giao bài nào, bạn nào nộp rồi, điểm lần đầu bao nhiêu. Nhắc bài, bảng thống kê và câu trả lời của Vinh lấy theo đó; bạn chưa nộp ảnh mà đã làm trên trang thì không bị nhắc. Trang không trả lời quá nửa giờ thì Vinh không nói ai còn thiếu Workbook. Tính năng này không nhắn cho ai.",
    en: "For a class that does its Workbook on the homework site (study.linglot.vn) Vinh asks that site every ten minutes what the teacher gave, who handed in and the score of the first try. His reminders, tables and answers follow it. When the site has not answered for half an hour he tells nobody that a Workbook is missing. The feature writes to nobody.",
  },
  source: ["BS-2"],
  defaultMode: "shadow",
  settings: { schema: homeworkSiteSettingsSchema, defaults: HOMEWORK_SITE_DEFAULTS, fields: { url: { labelVi: "Địa chỉ trang bài tập", labelEn: "Address of the homework site", edit: "readonly" } } },
  secrets: ["HOMEWORK_SITE_KEY"],
  hosts: ["study.linglot.vn"],
  jobs: [
    {
      id: "ask",
      schedule: () => ({ cron: "*/10 * * * *" }),
      catchUpMinutes: 5,
      async run(c: FeatureCtx<unknown>) {
        const ctx = c as FeatureCtx<LinglotServices>;
        if (ctx.pack.modeOf(FEATURE_ID) !== "off") await ctx.pack.site.refresh();
      },
    },
  ],
});
