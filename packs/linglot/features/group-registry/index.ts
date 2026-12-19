import { defineFeature, type SettingsRegistry } from "@linglot/core";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { registryActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { registryIntents } from "./intents.js";
import { registryJobs } from "./jobs.js";
import { registryMigrations } from "./migrations.js";
import { registryObservers } from "./observers.js";
import { REGISTRY_DEFAULTS, registrySettingsSchema, type RegistrySettings } from "./settings.js";

export { REGISTRY_DEFAULTS, registrySettingsSchema, type RegistrySettings } from "./settings.js";

/** The class sheets as set now, or none when the feature is not loaded. */
export function registrySheets(settings: Pick<SettingsRegistry, "effective">): Record<string, string> {
  try {
    return Object.fromEntries(settings.effective<RegistrySettings>(FEATURE_ID).sheets.map((x) => [x.classId, x.sheetId]));
  } catch {
    return {};
  }
}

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
    vi: "Nhận biết các nhóm Zalo (nhóm lớp, nhóm riêng, nhóm nội bộ) và hỏi xác nhận trong nhóm điều hành khi chưa chắc.",
    en: "Recognises the Zalo groups (class groups, private groups, internal groups) and asks for confirmation in the control group when unsure.",
  },
  source: [],
  defaultMode: "auto",
  managementOnly: true,
  secrets: ["GOOGLE_SA_JSON"],
  hosts: ["oauth2.googleapis.com", "sheets.googleapis.com"],
  settings: {
    schema: registrySettingsSchema, defaults: REGISTRY_DEFAULTS,
    fields: {
      confirmAt: { labelVi: "Giờ gửi tin hỏi xác nhận nhóm mỗi ngày", labelEn: "Time of the daily group-confirmation message", edit: "page" },
      maxConfirmPerDay: { labelVi: "Số mục hỏi xác nhận tối đa mỗi ngày", labelEn: "Most items asked for confirmation per day", edit: "page" },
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
