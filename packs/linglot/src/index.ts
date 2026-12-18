import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { definePack, type PackDef } from "@linglot/core";
import { controlRoom } from "../features/control-room/index.js";
import { groupRegistry, registrySheets } from "../features/group-registry/index.js";
import { packMigrations } from "./migrations.js";
import { buildServices, type LinglotPackOptions, type LinglotServices } from "./services.js";

export { recognizeGroup, type Recognition, type RecognitionConfig } from "./recognition.js";
export { zClassId, type ClassId } from "./class-id.js";
export { matchStudent, type Match, type MatchThresholds, type RosterName } from "./matching.js";
export { inferMemberRole, type InferredRole, type MemberInfoInput } from "./member-roles.js";
export { parseDanhSach, type RosterEntry } from "./roster/danh-sach.js";
export { CsvRoster, GoogleSheetRoster, RosterNotConfigured, parseCsv, type RosterSource } from "./roster/sheet-source.js";
export { StudentStore, diffRoster, type RosterDiff, type StudentRecord } from "./students.js";
export type { LinglotServices, LinglotPackOptions } from "./services.js";

/** `config/defaults.yaml` beside the sources (development). In a release bundle the pack names no file and the host reads the copy that scripts/build-release.mjs puts in `assets/config/linglot.yaml`. */
const here = dirname(fileURLToPath(import.meta.url));
const YAML_CANDIDATE = join(here, "..", "..", "config", "defaults.yaml");
const defaultsYaml = [YAML_CANDIDATE, join(here, "..", "config", "defaults.yaml")].find((p) => existsSync(p));

/** The Linglot pack: roles, the students table and its features. */
export function createLinglotPack(o: LinglotPackOptions = {}): PackDef<LinglotServices> {
  return definePack({
    id: "linglot",
    migrations: packMigrations,
    services: (platform) => buildServices(platform, o, () => registrySheets(platform.settings)),
    features: [groupRegistry, controlRoom],
    ...(defaultsYaml ? { defaultsYaml } : {}),
  });
}

export const pack = createLinglotPack();

export default pack;
