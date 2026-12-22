import { createHash } from "node:crypto";
import { z } from "zod";
import { foldVi, normalizeVi, type GroupRecord } from "@linglot/core";
import { msgOf, oneLine } from "../../src/common.js";
import type { StudentRecord } from "../../src/students.js";
import { classifyAll, isPlain, keepReading, readMembers } from "./classify.js";
import { FEATURE_ID, storeOf, type Ctx } from "./engine.js";

/** So many names are read in one call. */
const AT_ONCE = 60;
/** Groups whose members' names are read from Zalo per look, and how many of the names the model gets. */
const NAMES_PER_LOOK = 2;
const NAMES_SHOWN = 6;

/** The one student the answer names: written exactly so, else without accents when only one student fits ("Hà" and "Hạ" read alike then). */
function named(roster: StudentRecord[], said: string): StudentRecord | undefined {
  const exact = roster.filter((s) => normalizeVi(s.name) === normalizeVi(said));
  const hits = exact.length > 0 ? exact : roster.filter((s) => foldVi(s.name) === foldVi(said));
  return hits.length === 1 ? hits[0] : undefined;
}

/** Reads who is in a few groups nobody can place yet, once each: a teacher's or a parent's name there often says whose it is. */
async function learnNames(ctx: Ctx, groups: GroupRecord[]): Promise<void> {
  if (!ctx.pack.channel.status().connected) return;
  const store = storeOf(ctx);
  const key = (g: GroupRecord): string => `members_named:${g.zaloId}`;
  for (const g of groups.filter((x) => store.getState(key(x)) === undefined).slice(0, NAMES_PER_LOOK)) {
    store.setState(key(g), "1");
    try {
      await readMembers(ctx, g.zaloId);
    } catch (err) {
      ctx.log.info({ err: msgOf(err) }, "members of an unplaced group not readable");
    }
  }
}

const answerSchema = z.object({
  groups: z.array(z.object({ n: z.number().int(), kind: z.enum(["private", "main", "teachers", "none"]), classId: z.string().nullish(), student: z.string().nullish(), sure: z.boolean() })),
});

/**
 * The groups whose names the plain rules cannot place are read by the model next to the class lists, as a colleague would:
 * "Sơn mẹ Lan", "c13 tung". What it is sure of counts like a plain name (`classify.ts`); the rest is his guess, which he asks about. Asked again only when a group,
 * its name or a list changed.
 */
export async function readUnplaced(ctx: Ctx): Promise<void> {
  const store = storeOf(ctx);
  const pin = ctx.pack.pinned();
  const open = ctx.directory.activeGroups().filter((g) => g.zaloId !== pin.controlGroupId && g.zaloId !== pin.testGroupId && g.evidence?.source !== "person" && !isPlain(ctx, g)).slice(0, AT_ONCE);
  const classes = ctx.pack.classes.list({ status: "active" }).map((c) => c.id).sort();
  if (open.length === 0 || classes.length === 0) return;
  await learnNames(ctx, open);
  const groupOfStudent = (id: string): string | undefined => ctx.directory.groupsOfSubject(id).find((g) => g.confirmed)?.name;
  const lists = classes.map((classId) => {
    const names = ctx.pack.students.list(classId).map((s) => { const has = groupOfStudent(s.id); return `${oneLine(s.name)}${has === undefined ? "" : ` (đã có nhóm “${oneLine(has)}”)`}`; });
    return `${classId}: ${names.length > 0 ? names.join("; ") : "(chưa có danh sách)"}`;
  });
  const membersLine = (g: GroupRecord): string => {
    const names = ctx.pack.people.membersOf(g.zaloId).map((m) => oneLine(m.name)).filter((n) => n !== "").slice(0, NAMES_SHOWN);
    return names.length === 0 ? "" : `\n   người trong nhóm: ${names.join("; ")}`;
  };
  const text = `CÁC LỚP:\n${lists.join("\n")}\n\nCÁC NHÓM:\n${open.map((g, i) => `${i + 1}. ${oneLine(g.name)}${membersLine(g)}`).join("\n")}`;
  const key = createHash("sha256").update(text).digest("hex");
  if (store.getState("names_read") === key) return;
  try {
    const { groups } = await ctx.ai.extract(answerSchema, { text }, { tier: "fast", feature: FEATURE_ID, prompt: "group-read" });
    const read = new Set<string>();
    for (const a of groups) {
      const g: GroupRecord | undefined = open[a.n - 1];
      const classId = classes.find((c) => foldVi(c) === foldVi(a.classId ?? "").replace(/\s+/gu, ""));
      if (g === undefined || a.kind === "none" || classId === undefined) continue;
      const roster = ctx.pack.students.list(classId);
      const student = a.kind === "private" ? named(roster, a.student ?? "") : undefined;
      if (a.kind === "private" && student === undefined) continue;
      keepReading(ctx, g, { kind: a.kind, classId, ...(student ? { subjectId: student.id } : {}), ...(a.sure ? {} : { doubt: true as const }) });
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
