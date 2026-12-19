import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { weeklyStatsActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { weeklyStatsIntents } from "./intents.js";
import { weeklyStatsJobs } from "./jobs.js";
import { weeklyStatsMigrations } from "./migrations.js";
import { weeklyStatsObservers } from "./observers.js";
import { WEEKLY_STATS_DEFAULTS, weeklyStatsSettingsSchema } from "./settings.js";

export { WEEKLY_STATS_DEFAULTS, weeklyStatsSettingsSchema, type WeeklyStatsSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "post.md")));

const KIND_FIELD = (vi: string, en: string) => ({ labelVi: `Cột ${vi} trong thống kê bài tập tuần`, labelEn: `${en} column in the weekly homework stats`, edit: "page" as const });

/**
 * The Monday stats (TA-7, TA-8; Điều 14.4, Điều 16; feature architecture §4.5). On Sunday at 21:00 the week closes. On
 * Monday at 08:00 the THỐNG KÊ table (Điều 16 levels, praise, reminders, proposed notebook remarks) goes to the class's GV
 * for approval; the GV may correct it (`stats.correct`, three times). Approved → posted in the main group, praise in each
 * K12 "Rất tốt" student's family group, the THỐNG KÊ block in the class sheet. 11:00 reminder, 11:45 BQL decides, nothing
 * after 12:00 (a fact for the GV who was asked and never approved).
 */
export const weeklyStats = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Thống kê bài tập tuần", en: "Weekly homework stats" },
  description: {
    vi: "Tối Chủ nhật (21:00) Vinh khoá tuần: bài nộp sau đó tính cho tuần sau. Sáng thứ 2 (08:00) Vinh soạn bảng thống kê bài tập của tuần (Workbook, K12 theo mức của Điều 16, Shadowing, Tóm tắt, Vở ghi), dòng tuyên dương các bạn đạt Rất tốt, dòng nhắc nhở các bạn còn thiếu bài, và đề xuất nhận xét vở ghi, rồi gửi giáo viên của lớp duyệt. Giáo viên muốn sửa thì gõ “sửa <bài> của <tên> lớp <lớp> thành <điểm hoặc mức>”, Vinh gửi bản mới để duyệt lại (tối đa 3 lần). Duyệt xong Vinh đăng vào nhóm chính, nhắn khen riêng từng bạn đạt K12 Rất tốt trong nhóm của gia đình, và ghi vào tab THỐNG KÊ của bảng tính lớp. 11:00 chưa duyệt thì nhắc giáo viên, 11:45 hỏi ban quản lý; quá 12:00 thì không đăng nữa và báo ban quản lý. Tính năng này không bao giờ chạy cao hơn mức “cần duyệt”.",
    en: "On Sunday evening (21:00) Vinh closes the week: work received after that counts for the next week. On Monday morning (08:00) Vinh drafts the week's homework stats table (Workbook, K12 with its Điều 16 level, Shadowing, Summary, Notebook), praise lines for the students who did excellently, reminder lines for those with work missing, and proposed notebook remarks, and sends it to the class's GV for approval. To correct it the GV types “sửa <homework> của <name> lớp <class> thành <score or level>” and Vinh sends a new version for approval (three times at most). Once approved, Vinh posts it in the main group, sends a praise message to each student with a K12 “Rất tốt” in the family's group, and writes it into the THỐNG KÊ tab of the class sheet. Not approved by 11:00: the GV is reminded; 11:45: the management is asked; after 12:00 nothing is posted and the management is told. This feature never runs above the “needs approval” mode.",
  },
  source: ["Quy trình trợ giảng 7", "Quy trình trợ giảng 8", "Điều 14.4", "Điều 16", "Điều 19 b"],
  secrets: ["GOOGLE_SA_JSON"],
  hosts: ["oauth2.googleapis.com", "sheets.googleapis.com"],
  defaultMode: "shadow",
  // F-13: the GV approves the stats every week until the question is answered and four clean weeks have passed.
  maxMode: "confirm",
  settings: {
    schema: weeklyStatsSettingsSchema,
    defaults: WEEKLY_STATS_DEFAULTS,
    fields: {
      weekClosesAt: { labelVi: "Giờ khoá tuần tối Chủ nhật (bài nộp sau giờ này tính cho tuần sau)", labelEn: "Time the week closes on Sunday evening (later work counts for the next week)", edit: "page" },
      draftAt: { labelVi: "Giờ gửi giáo viên bản thống kê sáng thứ 2", labelEn: "Time the stats draft goes to the GV on Monday", edit: "page" },
      reminderAt: { labelVi: "Giờ nhắc giáo viên duyệt thống kê", labelEn: "Time the GV is reminded to approve the stats", edit: "page" },
      bqlAt: { labelVi: "Giờ hỏi ban quản lý khi giáo viên chưa duyệt thống kê", labelEn: "Time the management is asked when the GV has not approved", edit: "page" },
      deadline: { labelVi: "Giờ hết hạn đăng thống kê thứ 2 (sau giờ này không đăng nữa)", labelEn: "Time the stats close on Monday (nothing is posted after it)", edit: "page" },
      "kinds.workbook": KIND_FIELD("Workbook", "Workbook"),
      "kinds.k12": KIND_FIELD("K12", "K12"),
      "kinds.shadowing": KIND_FIELD("Shadowing", "Shadowing"),
      "kinds.summary": KIND_FIELD("Tóm tắt", "Summary"),
      "kinds.notebook": KIND_FIELD("Vở ghi", "Notebook"),
      praise: { labelVi: "Nhắn khen riêng bạn đạt K12 Rất tốt trong nhóm của gia đình", labelEn: "Send a praise message to each K12 “Rất tốt” student in the family's group", edit: "page" },
    },
  },
  actions: weeklyStatsActions,
  observers: weeklyStatsObservers,
  jobs: weeklyStatsJobs,
  intents: weeklyStatsIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: weeklyStatsMigrations,
});
