import { z } from "zod";
import type { AiClient } from "@linglot/core";
import { FEATURE_ID, type Ctx } from "./engine.js";

const PROMPT = "handed-on";
const schema = z.object({ handed: z.array(z.object({ task: z.number().int(), to: z.number().int() })) });

/** The last lines of the talk, and the start of each, are enough. */
const LINES = 20;
const LINE_LENGTH = 300;

const numbered = (list: readonly string[]): string => list.map((x, i) => `${i + 1}. ${x}`).join("\n");

/** Who has which of the things asked by now, as places in the two lists; the model judges what the talk means. */
export async function readHanded(ai: Pick<AiClient, "extract">, o: { asked: readonly string[]; people: readonly string[]; said: readonly string[] }): Promise<{ task: number; to: number }[]> {
  const text = `ASKED:\n${numbered(o.asked)}\n\nPEOPLE:\n${numbered(o.people)}\n\nSAID:\n${o.said.join("\n")}`;
  const { handed } = await ai.extract(schema, { text }, { tier: "fast", feature: FEATURE_ID, prompt: PROMPT, effort: "none", maxTokens: 256 });
  return handed.flatMap((h) => (o.asked[h.task - 1] === undefined || o.people[h.to - 1] === undefined ? [] : [{ task: h.task - 1, to: h.to - 1 }]));
}

/** What people wrote in the class's teacher group after `since`, oldest first, with who is there to do the work; undefined when nobody wrote, or nobody is known there. */
export function talkSince(ctx: Ctx, classId: string, since: Date): { people: { id: string; name: string }[]; said: string[] } | undefined {
  const to = ctx.pack.classes.teacherGroupOf(classId);
  if (!to.ok || to.threadKind !== "group") return undefined;
  const lines = ctx.db
    .prepare("SELECT sender_id AS id, sender_name AS name, text FROM messages WHERE thread_id = ? AND direction = 'in' AND kind = 'message' AND trim(coalesce(text, '')) <> '' AND at > ? ORDER BY at DESC, id DESC LIMIT ?")
    .all(to.groupId, since.toISOString(), LINES) as { id: string; name: string; text: string }[];
  // Zalo's name is what a tag shows; the management's own word for them ("cô Lan") may be all that a line says.
  const people = ctx.pack.people.membersOf(to.groupId).map((m) => {
    const called = ctx.pack.people.nameOf(m.id);
    return { id: m.id, name: called === "" || called === m.name ? m.name : `${m.name} (${called})` };
  });
  if (lines.length === 0 || people.length === 0) return undefined;
  return { people, said: lines.reverse().map((l) => `${people.find((p) => p.id === l.id)?.name ?? l.name}: ${l.text.replace(/\s+/gu, " ").trim().slice(0, LINE_LENGTH)}`) };
}
