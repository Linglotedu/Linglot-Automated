import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { controlRoomActions } from "./actions.js";
import { dropDueHeldAfterRestore, FEATURE_ID, type Ctx } from "./engine.js";
import { controlRoomIntents } from "./intents.js";
import { controlRoomJobs } from "./jobs.js";
import { controlRoomMigrations } from "./migrations.js";
import { controlRoomObservers } from "./observers.js";
import { CONTROL_ROOM_DEFAULTS, controlRoomSettingsSchema } from "./settings.js";

export { CONTROL_ROOM_DEFAULTS, controlRoomSettingsSchema, type ControlRoomSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", "control-room"), join(here, "..", "..", "..", "templates", "control-room")].find((p) => existsSync(join(p, "vi", "broadcast-preview.md")));

/** The control room: status, what was sent today, broadcasts with a preview and an approval, and the morning message. */
export const controlRoom = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Phòng điều khiển", en: "Control room" },
  description: {
    vi: "Nhận lệnh trong nhóm điều hành (trạng thái, đã gửi gì, gửi thông báo) và chỉ gửi thông báo sau khi ban quản lý duyệt.",
    en: "Takes commands in the control group (status, what was sent, announcements) and sends an announcement only after the management approves it.",
  },
  source: [],
  defaultMode: "auto",
  managementOnly: true,
  settings: {
    schema: controlRoomSettingsSchema, defaults: CONTROL_ROOM_DEFAULTS,
    fields: {
      digestAt: { labelVi: "Giờ gửi tin buổi sáng vào nhóm điều hành", labelEn: "Time of the morning message to the control group", edit: "page" },
      broadcastTargets: {
        labelVi: "Thông báo được gửi tới", labelEn: "Announcements may go to", edit: "readonly",
        optionsVi: { "test-only": "chỉ nhóm thử nghiệm", "main-groups": "cả nhóm chính của các lớp" },
        optionsEn: { "test-only": "the test group only", "main-groups": "the classes' main groups too" },
      },
    },
  },
  actions: controlRoomActions,
  observers: controlRoomObservers,
  jobs: controlRoomJobs,
  afterRestore: (ctx, now) => dropDueHeldAfterRestore(ctx as Ctx, now),
  intents: controlRoomIntents,
  templatesDir: devTemplates ?? "templates/control-room",
  migrations: controlRoomMigrations,
});
