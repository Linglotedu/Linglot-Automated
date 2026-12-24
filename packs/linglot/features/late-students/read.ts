import { z } from "zod";
import { foldVi } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { FEATURE_ID, given, type Ctx } from "./engine.js";

/** What the model makes of a teacher's message and of a family's reply: it judges the meaning; who the child is, the roster decides afterwards. */

/** A longer message is a report or an announcement; its beginning is enough. */
const MAX_LENGTH = 1500;

const attendanceSchema = z.object({
  students: z.array(z.object({ name: z.string(), class: z.string().nullish(), status: z.enum(["missing", "excused", "joined"]) })),
  answer: z.string().nullish(),
});

export type AttendanceEntry = { name: string; classId?: string; status: "missing" | "excused" | "joined" };
type Read = { entries: AttendanceEntry[]; answer?: string };

type Question = { classes: { id: string; students: string[] }[]; waiting: string[]; asked?: { classId: string; options: string[] } | undefined };

const words = (s: string): string => ` ${foldVi(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

/** Undefined when the model cannot be asked: then nothing is known, and nobody is written to. */
export async function readAttendance(ctx: Ctx, text: string, q: Question): Promise<Read | undefined> {
  const input = [
    ...q.classes.map((c) => `CLASS ${c.id}, being taught now. Students: ${c.students.join(", ") || "(no list)"}`),
    ...(q.waiting.length > 0 ? [`STILL WAITED FOR: ${q.waiting.join(", ")}`] : []),
    ...(q.asked ? [`QUESTION Vinh asked this group: which student of ${q.asked.classId} was meant? ${q.asked.options.length > 0 ? `Choices: ${q.asked.options.join(", ")}` : "The name given was on no list."}`] : []),
    `MESSAGE:\n${text.normalize("NFC").slice(0, MAX_LENGTH)}`,
  ].join("\n\n");
  let said: z.infer<typeof attendanceSchema>;
  try {
    said = await ctx.ai.extract(attendanceSchema, { text: input }, { tier: "fast", feature: FEATURE_ID, prompt: "attendance-read", effort: "none", maxTokens: 512 });
  } catch (err) {
    ctx.log.warn({ err: msgOf(err) }, "late-students: a teacher's message could not be read");
    return undefined;
  }
  const source = words(text);
  const entries = said.students.flatMap((s): AttendanceEntry[] => {
    const name = s.name.trim();
    if (name === "") return [];
    // A name made longer than it was written would hide that two students share it: then only its last word counts.
    const known = source.includes(words(name)) || (s.status === "joined" && q.waiting.includes(name));
    const classId = s.class?.trim().toUpperCase();
    return [{ name: known ? name : given(name), status: s.status, ...(classId ? { classId } : {}) }];
  });
  const answer = said.answer?.trim();
  return { entries, ...(answer ? { answer } : {}) };
}

/** What a family's reply says; what cannot be read goes on to the teachers. */
export async function readReply(ctx: Ctx, text: string): Promise<"coming" | "noted" | "tell"> {
  try {
    return (await ctx.ai.classify(["coming", "noted", "tell"], { text: text.slice(0, MAX_LENGTH) }, { tier: "fast", feature: FEATURE_ID, prompt: "late-reply", effort: "none", maxTokens: 128 })).choice;
  } catch (err) {
    ctx.log.warn({ err: msgOf(err) }, "late-students: a family's reply could not be read");
    return "tell";
  }
}
