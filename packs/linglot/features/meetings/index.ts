import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { meetingsActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { meetingsIntents } from "./intents.js";
import { meetingsJobs } from "./jobs.js";
import { meetingsMigrations } from "./migrations.js";
import { meetingsObservers } from "./observers.js";
import { MEETINGS_DEFAULTS, meetingsSettingsSchema } from "./settings.js";

export { MEETINGS_DEFAULTS, meetingsSettingsSchema, type MeetingsSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "meeting-notice.md")));

/**
 * The Tuesday staff meeting (Điều 5): BQL calls it in the control room and approves the notice; Linglot posts it in the staff group,
 * reminds twice, collects the requests for permission sent by direct message and lists them in the control room before the meeting,
 * and afterwards turns BQL's "who was absent or late" into facts for Điều 22 (never an amount).
 */
export const meetings = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Họp chuyên môn thứ 3", en: "Tuesday staff meeting" },
  description: {
    vi: "Ban quản lý gõ “triệu tập họp thứ 3” ở phòng điều khiển, duyệt thông báo rồi Linglot đăng vào nhóm giáo viên, nhắc lúc 20:30 và 21:20. Giáo viên nhắn riêng “xin phép vắng/muộn” trước 21:30 thì Linglot ghi nhận, và 21:25 báo danh sách ở phòng điều khiển. Sau họp ban quản lý gõ “họp: vắng A, B; muộn C” và duyệt thì Linglot ghi sự việc theo Điều 22 (không ghi số tiền). Hủy họp bằng “hủy họp”.",
    en: "The management types “call the Tuesday meeting” in the control group and approves the notice, then Linglot posts it in the staff group and reminds at 20:30 and 21:20. A teacher who sends “xin phép vắng/muộn” by direct message before 21:30 is noted, and at 21:25 the list goes to the control group. After the meeting the management types “meeting: absent A, B; late C” and approves, and Linglot records the facts for Article 22 (never an amount). “Cancel the meeting” cancels it.",
  },
  source: ["Điều 5", "Điều 12.5", "Điều 22"],
  defaultMode: "shadow",
  settings: {
    schema: meetingsSettingsSchema,
    defaults: MEETINGS_DEFAULTS,
    fields: {
      weekday: { labelVi: "Thứ họp chuyên môn (1 = thứ 2 … 7 = Chủ nhật)", labelEn: "Weekday of the staff meeting (1 = Monday … 7 = Sunday)", edit: "page" },
      at: { labelVi: "Giờ họp chuyên môn", labelEn: "Time of the staff meeting", edit: "page" },
      excusesAt: { labelVi: "Giờ báo danh sách xin phép ở phòng điều khiển", labelEn: "Time the list of excuses goes to the control group", edit: "page" },
    },
  },
  actions: meetingsActions,
  observers: meetingsObservers,
  jobs: meetingsJobs,
  intents: meetingsIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: meetingsMigrations,
});
