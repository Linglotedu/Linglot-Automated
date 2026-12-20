import type { AiClient, Bi, FeatureCtx, ToneAudience } from "@linglot/core";
import { audienceFor, type Note } from "../domain/notes.js";
import type { LinglotServices } from "../services.js";

/**
 * Answers from the notes the management taught Vinh (Phase 4 plan, Task 6; feature architecture §6.6). The notes that may
 * answer (scope, audience, not expired, not forgotten: `NoteStore.inScope`) go to the fast tier as numbered options plus
 * "none" (`prompts/note-match.v1.md`); only a pick of `NOTE_MIN_CONFIDENCE` or more is used. The model only picks: the
 * answer is the note's own text, phrased for a family by the composer and checked against it.
 */

/** The prompt file (`prompts/note-match.v1.md`) the fast tier reads. */
export const NOTE_MATCH_PROMPT = "note-match";
/** A pick below this is no answer: the question goes to a person as before. */
export const NOTE_MIN_CONFIDENCE = 0.8;
/** At most this many notes are offered to the model at once. */
export const MAX_NOTE_OPTIONS = 30;
const NONE = "none";
/** The feature that keeps the notes; while it is off, no note answers anyone. */
const NOTES_FEATURE = "knowledge-notes";

/**
 * The notes offered to the matcher: the class's own first, then its level's, then the whole centre's; the newest first
 * within each; at most `MAX_NOTE_OPTIONS`.
 */
export function noteCandidates(notes: Note[]): Note[] {
  const rank = (n: Note): number => (n.scope.classId !== undefined ? 0 : n.scope.level !== undefined ? 1 : 2);
  return [...notes].sort((a, b) => rank(a) - rank(b) || b.id - a.id).slice(0, MAX_NOTE_OPTIONS);
}

/**
 * The note that answers `question`, or undefined: no notes, an empty question, "none", a pick below
 * `NOTE_MIN_CONFIDENCE`, or the AI off, over budget or failing (a person answers then, never a guess).
 */
export async function matchNote(
  ai: Pick<AiClient, "classify">,
  question: string,
  notes: Note[],
  feature: string,
  log?: { warn(obj: Record<string, unknown>, msg?: string): void },
): Promise<Note | undefined> {
  const q = question.replace(/\s+/gu, " ").trim();
  const list = noteCandidates(notes);
  if (q === "" || list.length === 0) return undefined;
  const options = [...list.map((_, i) => String(i + 1)), NONE];
  const text = ["NOTES:", ...list.map((n, i) => `${i + 1}. ${n.text.replace(/\s+/gu, " ")}`), "", `QUESTION:\n${q.slice(0, 500)}`].join("\n");
  try {
    const r = await ai.classify(options, { text }, { tier: "fast", feature, prompt: NOTE_MATCH_PROMPT });
    if (r.choice === NONE || r.confidence < NOTE_MIN_CONFIDENCE) return undefined;
    return list[Number(r.choice) - 1];
  } catch (err) {
    log?.warn({ feature, err: err instanceof Error ? err.message : String(err) }, "note match: AI unavailable, no note used");
    return undefined;
  }
}

/** The notes a family of `classId` may be told at `at`: family notes in scope, and never one about fees, refunds, staff or complaints. */
export function familyNotes(ctx: FeatureCtx<LinglotServices>, classId: string, at: Date): Note[] {
  // Checked again on the text, whatever audience is stored: such a note is never told to a family (plan decision 5).
  return ctx.pack.notes.inScope({ classId, audience: "family", at }).filter((n) => n.audience === "family" && audienceFor(n.text) === "family");
}

/**
 * A family's question answered from a note of its class (scope, audience, expiry), written by the composer from the note's
 * text and checked against it (the template quoting the note otherwise). Undefined when no note answers: the caller hands
 * the question to a person, as before.
 */
export async function familyAnswerFromNotes(
  ctx: FeatureCtx<LinglotServices>,
  o: { question: string; classId: string; audience: ToneAudience; zaloId?: string; feature: string },
): Promise<{ note: Note; reply: Bi } | undefined> {
  // Switching knowledge-notes off stops every answer from a note at once.
  if (ctx.pack.modeOf(NOTES_FEATURE) === "off") return undefined;
  const notes = familyNotes(ctx, o.classId, ctx.clock.now());
  if (notes.length === 0) return undefined;
  const note = await matchNote(ctx.ai, o.question, notes, o.feature, ctx.log);
  if (!note) return undefined;
  const template: Bi = {
    vi: `Dạ {{me}} gửi {{you}} thông tin của trung tâm: “${note.text}” ạ.`,
    en: `Here is what the centre has told us: “${note.text}”.`,
  };
  const reply = await ctx.pack.conversation.compose({
    facts: { classId: o.classId, centreNote: note.text },
    audience: o.audience,
    template,
    feature: o.feature,
    question: o.question,
    ...(o.zaloId !== undefined ? { zaloId: o.zaloId } : {}),
  });
  return { note, reply };
}
