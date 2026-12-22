import { createHash } from "node:crypto";
import { z } from "zod";
import { normalizeVi } from "@linglot/core";
import { msgOf, oneLine } from "../../src/common.js";
import type { RosterEntry } from "../../src/roster/danh-sach.js";
import { FEATURE_ID, storeOf, type Ctx } from "./engine.js";

const answerSchema = z.object({ notStudents: z.array(z.object({ n: z.number().int(), text: z.string() })) });

/**
 * The name column of a class list also holds cells that are no student ("Vắng", "Tổng", the teacher): the model says which, as anyone
 * reading the sheet would see. Asked again only when the cells changed; while it cannot be asked, what it said of the same cells holds
 * and every other cell counts as a student. `left`: the cells left out.
 */
export async function studentsOnly(ctx: Ctx, classId: string, rows: RosterEntry[]): Promise<{ rows: RosterEntry[]; left: string[] }> {
  const store = storeOf(ctx);
  const stateKey = `not_students:${classId}`;
  const known = JSON.parse(store.getState(stateKey) ?? "{}") as { key?: string; cells?: string[] };
  const teachers = ctx.directory.groupsOfClass(classId).filter((g) => g.confirmed && g.kind === "teachers").flatMap((g) => ctx.pack.people.membersOf(g.zaloId).map((m) => oneLine(m.name))).filter((n) => n !== "");
  const text = `Ô:\n${rows.map((r, i) => `${i + 1}. ${oneLine(r.name)}`).join("\n")}${teachers.length > 0 ? `\n\nTRONG NHÓM GIÁO VIÊN CỦA LỚP: ${teachers.join("; ")}` : ""}`;
  const key = createHash("sha256").update(text).digest("hex");
  let cells = known.cells ?? [];
  if (known.key !== key && rows.length > 0) {
    try {
      const { notStudents } = await ctx.ai.extract(answerSchema, { text }, { tier: "fast", feature: FEATURE_ID, prompt: "roster-read" });
      // Only a cell it copied as it stands counts, and never all of them.
      const said = notStudents.flatMap((x) => { const r = rows[x.n - 1]; return r !== undefined && normalizeVi(oneLine(r.name)) === normalizeVi(x.text) ? [normalizeVi(r.name)] : []; });
      cells = rows.every((r) => said.includes(normalizeVi(r.name))) ? [] : [...new Set(said)];
      store.setState(stateKey, JSON.stringify({ key, cells }));
    } catch (err) {
      ctx.log.info({ classId, err: msgOf(err) }, "the cells of a class list could not be read yet");
    }
  }
  const out = (r: RosterEntry): boolean => cells.includes(normalizeVi(r.name));
  return { rows: rows.filter((r) => !out(r)), left: rows.filter(out).map((r) => r.name) };
}
