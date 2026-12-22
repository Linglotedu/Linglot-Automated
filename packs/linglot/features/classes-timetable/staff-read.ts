import { createHash } from "node:crypto";
import { z } from "zod";
import { compactVi, normalizeVi } from "@linglot/core";
import { msgOf, oneLine } from "../../src/common.js";
import { bareName, pickStaff } from "../../src/staff-person.js";
import { FEATURE_ID, keepName, keptNames, setTeacher, type Ctx } from "./engine.js";

const TOP_ROWS = 15;
const answerSchema = z.object({ teacher: z.string().nullish(), assistant: z.string().nullish() });

const stateKey = (classId: string): string => `staff_read:${classId}`;

/** The class has another file: who teaches, as he worked it out from the old one, is open again. */
export function forgetStaffRead(ctx: Ctx, classId: string): void {
  ctx.db.prepare("DELETE FROM f_classes_timetable_state WHERE key = ?").run(stateKey(classId));
  ctx.db.prepare("DELETE FROM f_classes_timetable_names WHERE class_id = ? AND by_id = ?").run(classId, FEATURE_ID);
}

/** Who is in the class's confirmed teacher group, with the names shown there; read from Zalo only while no name is known. */
async function inTeacherGroup(ctx: Ctx, classId: string): Promise<{ id: string; name: string; foundIn: string }[]> {
  const g = ctx.directory.groupsOfClass(classId).find((x) => x.active && x.confirmed && x.kind === "teachers");
  if (g === undefined) return [];
  const known = (): { id: string; name: string; foundIn: string }[] => ctx.pack.people.membersOf(g.zaloId).filter((m) => m.name !== "" && !ctx.pack.people.isFamily(m.id)).map((m) => ({ ...m, foundIn: g.name }));
  if (known().length === 0 && ctx.pack.channel.status().connected) {
    try {
      ctx.pack.people.keepMembers(g.zaloId, (await ctx.pack.channel.groupMembers(g.zaloId)).filter((m) => !m.isSelf).map((m) => ({ id: m.id, name: m.displayName })));
    } catch (err) {
      ctx.log.info({ classId, err: msgOf(err) }, "members of the teacher group not readable");
    }
  }
  return known();
}

/**
 * Who teaches and who assists, as the class's file and its teacher group show it: the model reads both, and a name counts only when it
 * stands in one of them. Never where a person has said it, and asked again only when what it reads changed.
 */
export async function readStaff(ctx: Ctx, classId: string, tabs: ReadonlyMap<string, { title: string; rows: string[][] }>): Promise<void> {
  const byPerson = keptNames(ctx, classId).filter((k) => k.by !== FEATURE_ID).map((k) => k.role);
  const open = ([["gv", "gvId"], ["ta", "ta"]] as const).filter(([role, field]) => !byPerson.includes(role) && ctx.pack.classes.mayWorkOut(classId, field));
  if (open.length === 0) return;
  const members = await inTeacherGroup(ctx, classId);
  // A phone number is nobody's name: it stays here.
  const cell = (c: string): string => oneLine(c.replace(/\+?\d[\d .-]{7,}\d/gu, " "));
  const sheet = [...tabs.values()].flatMap((t) => {
    const rows = t.rows.slice(0, TOP_ROWS).map((r) => r.map(cell).filter((c) => c !== "").join(" | ")).filter((r) => r !== "");
    return rows.length === 0 ? [] : [`TAB ${oneLine(t.title)}:\n${rows.join("\n")}`];
  });
  if (sheet.length === 0 && members.length === 0) return;
  const text = [`LỚP ${classId}`, ...sheet, ...(members.length > 0 ? [`TRONG NHÓM GIÁO VIÊN CỦA LỚP: ${members.map((m) => oneLine(m.name)).join("; ")}`] : [])].join("\n\n");
  const key = createHash("sha256").update(text).digest("hex");
  if ((ctx.db.prepare("SELECT value FROM f_classes_timetable_state WHERE key = ?").get(stateKey(classId)) as { value: string } | undefined)?.value === key) return;
  let said: z.infer<typeof answerSchema>;
  try {
    said = await ctx.ai.extract(answerSchema, { text }, { tier: "fast", feature: FEATURE_ID, prompt: "class-staff" });
  } catch (err) {
    ctx.log.info({ classId, err: msgOf(err) }, "who teaches could not be read yet");
    return;
  }
  const words = (s: string): string => ` ${normalizeVi(s).toLocaleLowerCase("vi").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const source = words([...sheet, ...members.map((m) => m.name)].join(" . "));
  const everyone = new Map(members.map((m) => [m.id, m]));
  const taken = new Set<string>();
  for (const [role] of open) {
    const name = oneLine((role === "gv" ? said.teacher : said.assistant) ?? "");
    if (compactVi(bareName(name)) === "" || !source.includes(words(bareName(name)))) continue;
    const who = pickStaff(everyone, name, { vi: "nhóm giáo viên", en: "the teacher group" });
    const id = who.ok ? who.id : compactVi(bareName(name));
    // One person is not both; two people of that name are not told apart by guessing.
    if (taken.has(id) || (!who.ok && who.options.length > 0)) continue;
    taken.add(id);
    if (who.ok) setTeacher(ctx, classId, role, who.id, name, FEATURE_ID);
    else keepName(ctx, classId, role, name, FEATURE_ID);
  }
  ctx.db.prepare("INSERT INTO f_classes_timetable_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(stateKey(classId), key);
}
