import { defineFeature } from "@linglot/core";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { registryActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { registryIntents } from "./intents.js";
import { registryJobs } from "./jobs.js";
import { registryMigrations } from "./migrations.js";
import { registryObservers } from "./observers.js";
import { REGISTRY_DEFAULTS, registrySettingsSchema } from "./settings.js";

export { REGISTRY_DEFAULTS, registrySettingsSchema, type RegistrySettings } from "./settings.js";

export { registrySheets } from "./sheets.js";

/**
 * Templates sit in the pack's `templates/` folder. In the repository that is found beside the sources; a release bundle
 * carries them in `assets/templates`, which a relative path reaches through the platform's assets root.
 */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", "group-registry"), join(here, "..", "..", "..", "templates", "group-registry")].find((p) => existsSync(join(p, "vi", "registry-confirm.md")));

export const groupRegistry = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Sổ nhóm Zalo", en: "Group registry" },
  description: {
    vi: "Nhận ra các nhóm Zalo theo tên (nhóm lớp, nhóm riêng, nhóm giáo viên), tên rõ thì không cần ai xác nhận. Nhóm Vinh đoán được mà chưa chắc thì ban ngày hỏi một câu ngắn ở nhóm điều hành, không tự hỏi lại; những gì thật sự chưa rõ thì hỏi gộp trong một tin lúc 18:00, nhiều nhất mỗi tuần một lần. 06:00 mỗi sáng đọc lại danh sách học viên trong file của từng lớp.",
    en: "Recognises the Zalo groups by their names (class, private and teachers' groups); a plain name needs nobody's confirmation. A group he can guess but is not sure of is asked about by day in one short question to the control group, which he never repeats by himself; what is really unclear goes into one message at 18:00, at most once a week. Every morning at 06:00 he reads the student list in each class's file again.",
  },
  source: [],
  defaultMode: "auto",
  managementOnly: true,
  secrets: ["GOOGLE_SA_JSON"],
  hosts: ["oauth2.googleapis.com", "sheets.googleapis.com"],
  settings: {
    schema: registrySettingsSchema, defaults: REGISTRY_DEFAULTS,
    fields: {
      confirmAt: { labelVi: "Giờ gửi tin hỏi về các nhóm chưa rõ (nhiều nhất mỗi tuần một tin)", labelEn: "Time of the question about unclear groups (at most one message a week)", edit: "page" },
      maxConfirmPerDay: { labelVi: "Số nhóm tối đa trong một tin hỏi", labelEn: "Most groups in one such question", edit: "page" },
      rosterImportAt: { labelVi: "Giờ đọc danh sách lớp mỗi ngày", labelEn: "Time the class lists are read each day", edit: "page" },
      sheets: { labelVi: "Bảng tính danh sách của từng lớp", labelEn: "Each class's list spreadsheet", edit: "readonly" },
    },
  },
  actions: registryActions,
  observers: registryObservers,
  jobs: registryJobs,
  intents: registryIntents,
  templatesDir: devTemplates ?? "templates/group-registry",
  migrations: registryMigrations,
});
