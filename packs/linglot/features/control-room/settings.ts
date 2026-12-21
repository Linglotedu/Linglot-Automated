import { z } from "zod";
import { zTime } from "@linglot/core";

export const controlRoomSettingsSchema = z.object({
  /** When the one morning message goes to the control room. */
  digestAt: zTime,
  /**
   * Where a broadcast may go. `test-only` (Phase 0): only the pinned test group; anything else is shown in the preview and
   * then refused at approval. `main-groups` lets the main groups of classes through.
   */
  broadcastTargets: z.enum(["test-only", "main-groups"]),
});

export type ControlRoomSettings = z.infer<typeof controlRoomSettingsSchema>;

export const CONTROL_ROOM_DEFAULTS: ControlRoomSettings = {
  digestAt: "07:30",
  broadcastTargets: "main-groups",
};
