import { defineAction, type AnyActionDef } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";
import { FILL_ACTION, fillSheet, fillSheetArgs, offerOf } from "./sheet-check.js";

/**
 * `watch.fillSheet`: started only by the morning sheet check, which puts the class's GV and the exact plan in the args.
 * The GV approves it in every mode ("ok" in the DM); the approval text is the offer, listing exactly what will be written.
 */
export const fillSheetAction = defineAction({
  id: FILL_ACTION,
  feature: FEATURE_ID,
  args: fillSheetArgs,
  permission: ["scheduler"],
  internal: true,
  idempotencyKey: (a) => `${a.classId}:${a.sessionId}`,
  requiresApproval: (a) => ({ zaloIds: [a.gvId] }),
  describeVi: (a, view) => offerOf(view.templates, a.classId, a.plan).vi,
  describeEn: (a, view) => offerOf(view.templates, a.classId, a.plan).en,
  run: (actx, a) => fillSheet(actx, a),
});

export const teacherWatchActions: AnyActionDef[] = [fillSheetAction];
