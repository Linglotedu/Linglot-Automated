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
 * The weekly stats. On Sunday at 20:00 the week closes, and until its table is in the main group the teachers are asked for it
 * every two hours (BS-12). On Monday at 09:00 each class's table is put together
 * from the marks Vinh has and what the teachers wrote in the class's file: complete, its picture is shown to the class's teachers and
 * the operations group, and is posted at 11:00 with a comment, the best students and the best notebook; the children
 * who lack something get a gentle private note. Work left unmarked is asked for at 09:00, and from 11:00 every hour until
 * the table is seen in the main group. Hand-ins and marks go into Vinh's own tab of the class's file as they come
 * (`writeOwnTab`), also while the posts are drafts; he makes each new week there himself.
 */
export const weeklyStats = defineFeature({
  id: FEATURE_ID,
  version: "2.0.0",
  title: { vi: "Thống kê bài tập tuần", en: "Weekly homework stats" },
  description: {
    vi: "20:00 Chủ nhật Vinh chốt tuần, nhờ giáo viên chấm bài viết và đăng thống kê lên nhóm chính, 2 giờ nhắc một lần đến khi thấy. 09:00 thứ 2 Vinh lập bảng thống kê từng lớp từ điểm đã có và file của lớp, bài chưa nộp in chữ đỏ: đủ rồi thì gửi ảnh bảng kèm lời nhận xét vào nhóm giáo viên và nhóm vận hành cho mọi người xem, 11:00 tự đăng lên nhóm chính cùng quyển vở đẹp nhất (ai nhắn “không” thì chưa đăng) và nhắn riêng nhẹ nhàng các em còn thiếu bài. Còn bài chưa chấm thì nhắc giáo viên lúc 09:00, từ 11:00 cứ một giờ nhắc lại đến khi thấy thống kê trên nhóm chính; còn thiếu kết quả K12, web thì chờ, và 11:00 báo nhóm vận hành. Điểm có đến đâu Vinh ghi vào file của lớp đến đó.",
    en: "On Sunday at 20:00 Vinh closes the week and asks the teachers to mark the writing and to post the statistics in the main group, again every 2 hours until he sees them. On Monday at 09:00 he makes each class's table from the marks there are and the class's file, with what was not handed in in red: when it is complete, its picture and a comment go to the teachers' group and the operations group for everybody to see, and at 11:00 he posts it in the main group with the best notebook (a “không” holds it back) and writes gently to each student who still lacks something. Unmarked work is asked for at 09:00 and from 11:00 every hour until the statistics are seen in the main group; while K12 or web results are missing the table waits, and the operations group hears of it at 11:00. Marks go into the class's file as they come.",
  },
  source: ["BS-1", "BS-12", "Quy trình trợ giảng 7", "Quy trình trợ giảng 8", "Điều 14.4", "Điều 19 b"],
  secrets: ["GOOGLE_SA_JSON"],
  hosts: ["oauth2.googleapis.com", "sheets.googleapis.com"],
  defaultMode: "shadow",
  settings: {
    schema: weeklyStatsSettingsSchema,
    defaults: WEEKLY_STATS_DEFAULTS,
    fields: {
      weekClosesAt: { labelVi: "Giờ chốt tuần tối Chủ nhật (bài nộp sau giờ này coi như không làm)", labelEn: "Time the week closes on Sunday evening (later work counts as not done)", edit: "page" },
      lateCounts: { labelVi: "Bài nộp sau giờ chốt tuần vẫn tính là đã nộp", labelEn: "Work handed in after the week closed counts as handed in", edit: "page" },
      draftAt: { labelVi: "Giờ lập thống kê sáng thứ 2 và nhắc bài chưa chấm", labelEn: "Time the stats are made on Monday and unmarked work is asked for", edit: "page" },
      postAt: { labelVi: "Giờ đăng thống kê thứ 2 lên nhóm chính", labelEn: "Time the Monday stats are posted in the main group", edit: "page" },
      until: { labelVi: "Sau giờ này thứ 2 không đăng nữa", labelEn: "After this time on Monday the stats are no longer posted", edit: "page" },
      hourlyMinutes: { labelVi: "Từ giờ đăng, mấy phút nhắc giáo viên một lần khi còn bài chưa chấm", labelEn: "From the posting time, minutes between reminders while work is unmarked", edit: "page" },
      askForPost: { labelVi: "Từ giờ chốt tuần, nhờ giáo viên chấm bài viết và gửi thống kê lên nhóm chính, nhắc đến khi có", labelEn: "From the close of the week, ask the teachers to mark the writing and post the stats in the main group, until they are there", edit: "page" },
      askEveryMinutes: { labelVi: "Chưa có thống kê trên nhóm chính thì mấy phút nhắc lại một lần (tính từ lời nhắc gần nhất về bảng này)", labelEn: "Minutes between those reminders, from the last word about the table", edit: "page" },
      "kinds.workbook": KIND_FIELD("Workbook", "Workbook"),
      "kinds.k12": KIND_FIELD("TAK12", "TAK12"),
      "kinds.shadowing": KIND_FIELD("Shadowing", "Shadowing"),
      "kinds.summary": KIND_FIELD("Bài viết", "Writing"),
      "kinds.notebook": KIND_FIELD("Vở ghi", "Notebook"),
      "kinds.workbook_fix": KIND_FIELD("Vở chữa Workbook", "Workbook corrections"),
      "kinds.writing_fix": KIND_FIELD("Vở chữa bài viết", "Writing corrections"),
      writeOwnTab: { labelVi: "Ghi thống kê vào tab riêng của Vinh trong file lớp, tự thêm tuần mới (kể cả khi bài đăng thứ 2 còn là bản nháp)", labelEn: "Write the stats into Vinh's own tab of the class's file, adding each new week (also while the Monday post is a draft)", edit: "page" },
      notes: { labelVi: "Khi đăng thống kê, nhắn riêng nhẹ nhàng các em còn thiếu bài", labelEn: "When the stats are posted, send a gentle private note to each child who lacks something", edit: "page" },
      bestNotebook: { labelVi: "Khen quyển vở đẹp nhất tuần kèm ảnh (thầy cô xem ảnh trước)", labelEn: "Praise the week's best notebook with its picture (the teachers see it first)", edit: "page" },
      notebookReads: { labelVi: "Số quyển vở tối đa AI xem mỗi tuần để chọn quyển đẹp nhất", labelEn: "Most notebooks the AI looks at each week to choose the best", edit: "page" },
      notebookRestWeeks: { labelVi: "Số tuần nghỉ trước khi khen lại vở của cùng một em", labelEn: "Weeks before the same child's notebook may be chosen again", edit: "page" },
      pictureReads: { labelVi: "Số ảnh thầy cô đăng trên nhóm chính AI xem mỗi tuần để biết đã có thống kê chưa", labelEn: "Most pictures of teachers in the main group the AI looks at each week to see whether one is the table", edit: "page" },
    },
  },
  actions: weeklyStatsActions,
  observers: weeklyStatsObservers,
  jobs: weeklyStatsJobs,
  intents: weeklyStatsIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: weeklyStatsMigrations,
});
