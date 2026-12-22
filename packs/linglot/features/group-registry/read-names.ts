import { createHash } from "node:crypto";
import { z } from "zod";
import { foldVi, type GroupRecord } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { classifyAll, isPlain, keepReading } from "./classify.js";
import { FEATURE_ID, storeOf, type Ctx } from "./engine.js";

/** So many names are read in one call. */
const AT_ONCE = 60;

const answerSchema = z.object({
  groups: z.array(z.object({ n: z.number().int(), kind: z.enum(["private", "main", "teachers", "none"]), classId: z.string().nullish(), student: z.string().nullish(), sure: z.boolean() })),
});

/**
 * The groups whose names the plain rules cannot place are read by the model next to the class lists, as a colleague would:
 * "Sơn mẹ Lan", "c13 tung". What it is sure of counts like a plain name (`classify.ts`). Asked again only when a group,
 * its name or a list changed.
 */
export async function readUnplaced(ctx: Ctx): Promise<void> {
  const store = storeOf(ctx);
  const pin = ctx.pack.pinned();
  const open = ctx.directory.activeGroups().filter((g) => g.zaloId !== pin.controlGroupId && g.zaloId !== pin.testGroupId && g.evidence?.source !== "person" && !isPlain(ctx, g)).slice(0, AT_ONCE);
  const classes = ctx.pack.classes.list({ status: "active" }).map((c) => c.id).sort();
  if (open.length === 0 || classes.length === 0) return;
  const groupOfStudent = (id: string): string | undefined => ctx.directory.groupsOfSubject(id).find((g) => g.confirmed)?.name;
  const lists = classes.map((classId) => {
    const names = ctx.pack.students.list(classId).map((s) => { const has = groupOfStudent(s.id); return has === undefined ? s.name : `${s.name} (đã có nhóm “${has}”)`; });
    return `${classId}: ${names.length > 0 ? names.join("; ") : "(chưa có danh sách)"}`;
  });
  const text = `CÁC LỚP:\n${lists.join("\n")}\n\nCÁC NHÓM:\n${open.map((g, i) => `${i + 1}. ${g.name}`).join("\n")}`;
  const key = createHash("sha256").update(text).digest("hex");
  if (store.getState("names_read") === key) return;
  try {
    const { groups } = await ctx.ai.extract(answerSchema, { text }, { tier: "fast", feature: FEATURE_ID, prompt: "group-read" });
    const read = new Set<string>();
    for (const a of groups) {
      const g: GroupRecord | undefined = open[a.n - 1];
      const classId = classes.find((c) => foldVi(c) === foldVi(a.classId ?? "").replace(/\s+/gu, ""));
      if (g === undefined || !a.sure || a.kind === "none" || classId === undefined) continue;
      const roster = ctx.pack.students.list(classId);
      const student = a.kind === "private" ? roster.find((s) => foldVi(s.name) === foldVi(a.student ?? "")) : undefined;
      if (a.kind === "private" && student === undefined) continue;
      keepReading(ctx, g, { kind: a.kind, classId, ...(student ? { subjectId: student.id } : {}) });
      read.add(g.zaloId);
    }
    store.setState("names_read", key);
    if (read.size > 0) classifyAll(ctx, (g) => read.has(g.zaloId));
    ctx.log.info({ asked: open.length, placed: read.size }, "group names read");
  } catch (err) {
    // The next look tries again; until then these groups stay unplaced.
    ctx.log.info({ err: msgOf(err) }, "group names could not be read yet");
  }
}
