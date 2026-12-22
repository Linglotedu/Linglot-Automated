import { randomUUID } from "node:crypto";
import { z } from "zod";
import { defineAction } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { needCtx } from "../../src/common.js";
import { FEATURE_ID } from "./engine.js";
import { dropFile } from "./follow.js";
import { forgetReading, readNow } from "./read.js";

/** The class's file is read at once instead of at its next turn: a step of reading the whole class (`class.read`). `replaced`: it is another file than before. */
const readFileAction = defineAction({
  id: "plan.readFile",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ classId: zClassId, replaced: z.boolean().default(false), nonce: z.string().min(1).default(() => randomUUID()) }),
  permission: ["scheduler", "role:bql", "role:admin"],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a) {
    const ctx = needCtx(actx);
    if (a.replaced) {
      dropFile(ctx, a.classId);
      forgetReading(ctx, a.classId);
    }
    return { data: { read: await readNow(ctx, a.classId) } };
  },
});

export const weeklyPlanActions = [readFileAction];
