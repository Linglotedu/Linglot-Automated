import type { AiClient, Bi, FeatureCtx } from "@linglot/core";
import { factLine } from "../../features/notebook/facts.js";
import type { Note } from "../domain/notes.js";
import type { LinglotServices } from "../services.js";

/**
 * Answers to families from the facts the management told Vinh. Those a family of the class may hear (`Notebook.factsForFamily`) go to the fast tier
 * as numbered options plus "none" (`prompts/note-match.v1.md`); only a pick of `NOTE_MIN_CONFIDENCE` or more is used. The model only picks: the
 * answer is the fact's own text.
 */

/** The prompt file (`prompts/note-match.v1.md`) the fast tier reads. */
const NOTE_MATCH_PROMPT = "note-match";
/** A pick below this is no answer: the question goes to a person as before. */
const NOTE_MIN_CONFIDENCE = 0.8;
/** At most this many notes are offered to the model at once. */
const MAX_NOTE_OPTIONS = 30;
const NONE = "none";
/** The most characters of facts a family's record carries. */
const CENTRE_SAYS_CHARS = 1200;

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
  const list = notes.slice(0, MAX_NOTE_OPTIONS);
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

/** What the centre says that a family of this class may hear, beside its record: the class's own first, each with when it was said and until when it holds. */
export function centreSays(ctx: FeatureCtx<LinglotServices>, classId: string): string[] {
  let used = 0;
  return ctx.pack.notebook.factsForFamily(classId).map((n) => factLine(n, "báo")).filter((x) => (used += x.length) <= CENTRE_SAYS_CHARS);
}

/**
 * A family's question answered from a note of its class (scope, audience, expiry), quoting the note. Undefined when no note answers: the caller hands
 * the question to a person, as before.
 */
export async function familyAnswerFromNotes(
  ctx: FeatureCtx<LinglotServices>,
  o: { question: string; classId: string; feature: string },
): Promise<{ note: Note; reply: Bi } | undefined> {
  const note = await matchNote(ctx.ai, o.question, ctx.pack.notebook.factsForFamily(o.classId), o.feature, ctx.log);
  if (!note) return undefined;
  const reply: Bi = {
    vi: `Dạ {{me}} gửi {{you}} thông tin của trung tâm: “${note.text}” ạ.`,
    en: `Here is what the centre has told us: “${note.text}”.`,
  };
  return { note, reply };
}
