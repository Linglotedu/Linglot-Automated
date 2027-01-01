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

/** The control room: status, what was sent today, broadcasts with a preview and an approval. */
export const controlRoom = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Phòng điều khiển", en: "Control room" },
  description: {
    vi: "Nhận lệnh trong nhóm điều hành (trạng thái, đã gửi gì, gửi thông báo) và chỉ gửi thông báo sau khi ban quản lý duyệt. Thông báo không kịp gửi hết trước giờ nghỉ đêm thì giữ đến sáng; gửi được một nửa và gửi xong thì báo lại. Tin ai nhờ gửi mà không tới nơi thì Vinh báo cho người đó.",
    en: "Takes commands in the control group (status, what was sent, announcements) and sends an announcement only after the management has approved it. One that cannot all go out before the night is held until the morning; he reports when half of it is out and at the end. When a message somebody asked for does not arrive, he tells them.",
  },
  source: [],
  defaultMode: "auto",
  managementOnly: true,
  settings: {
    schema: controlRoomSettingsSchema, defaults: CONTROL_ROOM_DEFAULTS,
    fields: {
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
