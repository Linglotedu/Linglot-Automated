import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { staffActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { staffIntents } from "./intents.js";
import { staffJobs } from "./jobs.js";
import { staffMigrations } from "./migrations.js";
import { staffObservers } from "./observers.js";
import { STAFF_DEFAULTS, staffSettingsSchema } from "./settings.js";

export { STAFF_DEFAULTS, staffSettingsSchema, type StaffSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "staff-preview.md")));

/** Who does what: chuyên môn per level or class, the staff role and working hours by approved command; staff the bot cannot reach by DM. */
export const staff = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Nhân viên và chuyên môn", en: "Staff and heads of level" },
  description: {
    vi: "Giao chuyên môn cho từng trình độ hoặc lớp, vai trò nhân viên và giờ làm theo lệnh trong nhóm điều hành, chỉ đổi sau khi ban quản lý duyệt; mỗi sáng ghi lại nhân viên chưa nhận được tin nhắn riêng của bot.",
    en: "Assigns the head of each level or class, the staff role and working hours from commands in the control group, changed only after the management approves; every morning notes the staff who did not get the bot's direct messages.",
  },
  source: ["Thiết kế §3.2"],
  defaultMode: "shadow",
  settings: {
    schema: staffSettingsSchema,
    defaults: STAFF_DEFAULTS,
    fields: {
      reachabilityAt: { labelVi: "Giờ kiểm tra nhân viên chưa nhận được tin nhắn riêng", labelEn: "Time of the daily check of staff not reached by direct message", edit: "page" },
      "defaultHours.from": { labelVi: "Giờ bắt đầu làm mặc định của nhân viên", labelEn: "Default start of staff working hours", edit: "page" },
      "defaultHours.to": { labelVi: "Giờ kết thúc làm mặc định của nhân viên", labelEn: "Default end of staff working hours", edit: "page" },
    },
  },
  actions: staffActions,
  observers: staffObservers,
  jobs: staffJobs,
  intents: staffIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: staffMigrations,
});
