import type { SettingsRegistry } from "@linglot/core";
import type { ClassStore } from "../../src/domain/classes.js";
import { FEATURE_ID } from "./engine.js";
import type { RegistrySettings } from "./settings.js";

/**
 * The spreadsheet of each class: the class table first (`classes-timetable` copies the Phase 0 setting there once and
 * changes it by command), then the setting `group-registry.sheets`, which stays read-only so a rollback to Phase 0 still
 * finds the links. Without the registry loaded only the class table counts.
 */
export function registrySheets(settings: Pick<SettingsRegistry, "effective">, classes?: Pick<ClassStore, "list">): Record<string, string> {
  let fromSetting: Record<string, string> = {};
  try {
    fromSetting = Object.fromEntries(settings.effective<RegistrySettings>(FEATURE_ID).sheets.map((x) => [x.classId, x.sheetId]));
  } catch {
    // The registry is not loaded.
  }
  const fromClasses = Object.fromEntries((classes?.list() ?? []).filter((c) => c.sheetId !== undefined).map((c) => [c.id, c.sheetId as string]));
  return { ...fromSetting, ...fromClasses };
}
