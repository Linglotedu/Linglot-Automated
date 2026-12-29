import { expect, vi } from "vitest";
import type { AiInput } from "@linglot/core";
import { resultsOf } from "@linglot/testkit/test-bot";
import { CLASS, GV, MINH, sendPhoto, sentTo, WEEK, type Marking } from "./marking-bot.js";

/* What the tests of a marked page's way to the teachers and on to the family share. */

/** Asks for the tool and then only nods: these tools answer in the teachers' group themselves. */
export const NOD = "Dạ ạ.";
export const does = (action: string, args: Record<string, unknown>) => (i: AiInput): unknown => (resultsOf(i).some((r) => r.action === action) ? { reply: NOD } : { tools: [{ action, args }] });

export const gradings = (m: Marking) => m.ctx.pack.gradings;
export const latest = (m: Marking, studentId: string) => gradings(m).ofStudent(CLASS, studentId)[0];
export const scores = (m: Marking) => m.ctx.pack.scores.forWeek(CLASS, WEEK).filter((s) => s.kind === "workbook");
export const pictures = (m: Marking, thread: string) => sentTo(m.t, thread).filter((x) => (x.images?.length ?? 0) > 0);
export async function ask(m: Marking, thread: string, who: string, question: string): Promise<string> {
  const out = await m.t.bot.services.commands.run({ action: "grading.mine", args: { question }, requester: { kind: "person", zaloId: who, threadId: thread }, reason: "test" });
  return out.messageVi ?? "";
}

/** A teacher sends a picture to the student's group; it is looked at in real time. */
export async function passOn(m: Marking, to: typeof MINH, seed: number, text = ""): Promise<void> {
  await sendPhoto(m.t, to.group, GV, seed, text);
  const id = to === MINH ? m.minh : m.an;
  await vi.waitFor(() => expect(gradings(m).waiting(CLASS).filter((g) => g.studentId === id)).toEqual([]), { timeout: 15_000 });
}
