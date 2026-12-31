import { z } from "zod";

/** The site where classes do their Workbook on the screen. */
export const homeworkSiteSettingsSchema = z.object({
  /** Its address; it has to be one of the hosts the feature may call. */
  url: z.url().startsWith("https://"),
});
export type HomeworkSiteSettings = z.infer<typeof homeworkSiteSettingsSchema>;

export const HOMEWORK_SITE_DEFAULTS: HomeworkSiteSettings = { url: "https://study.linglot.vn" };
