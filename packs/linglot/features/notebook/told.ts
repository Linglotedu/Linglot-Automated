import { z } from "zod";
import { foldVi, vnParts, type AiClient, type Duty } from "@linglot/core";
import { ADJUSTABLE, PAUSE_STUDENT } from "./adjustable.js";
import { DAY, FEATURE_ID } from "./model.js";

/**
 * What a person told him, read by one small call (`prompts/told.v1.md`): what it is, whom and which class it is about, until when, and which of the
 * things he keeps it replaces. The kinds, the settings and what is kept are read here, when something is told, and not with every message. The call
 * only sorts: the words kept are his own sentence, less what he added to it (`saidOnly`), and what it left out of the person's (`wordsOf`), never the call's.
 */
export const TOLD_KINDS = ["forget", "setting", "address", "nickname", "parent", "away", "about", "elsewhere", "mistake", "change", "fact", "nothing"] as const;

const zTold = z.object({
  /** What is wanted, in a few words, before anything is decided: without it the same sentence was a setting one time and nothing the next (26 sentences, 01/01/2027). */
  gist: z.string(),
  /** First what his sentence leaves out of what the person wrote: asked for one good sentence instead, the exceptions got lost. */
  missed: z.string(),
  /** Said again, it keeps the rest on this matter when the message holds two; and without what he added (`saidOnly`). */
  told: z.string(),
  /** They say that he was wrong; `kind` is what is right instead. */
  wrong: z.boolean(),
  kind: z.enum(TOLD_KINDS), tool: z.string(), setting: z.string(), value: z.string(), left: z.string(), who: z.string(), scope: z.string(), until: z.string(),
  internal: z.boolean(), ids: z.array(z.string()),
});
export type Told = z.infer<typeof zTold>;

const SETTINGS = [...Object.entries(ADJUSTABLE).map(([id, s]) => `${id}: ${s.label.en}; value: ${s.takes}`), `${PAUSE_STUDENT}: no homework reminders for one student, named in who; value: off`].join("\n");
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export type ToldInput = {
  /** His own sentence for it, and the person's message behind it. */
  told: string;
  message?: string | undefined;
  who: string;
  where: string;
  now: Date;
  /** The next lesson of the class they speak in. */
  nextLesson?: Date | undefined;
  /** What is kept already that this person may hear, one line each, its number first. */
  kept: readonly string[];
};

const dayOf = (d: Date): string => {
  const p = vnParts(d);
  return `${DAYS[p.weekday - 1]} ${p.d}/${p.m}/${p.y}`;
};

export function readTold(ai: Pick<AiClient, "extract">, i: ToldInput): Promise<Told> {
  const text = [
    `SETTINGS:\n${SETTINGS}`,
    `KEPT:\n${i.kept.join("\n") || "(nothing)"}`,
    `TODAY: ${dayOf(i.now)}; this week ends on ${dayOf(new Date(i.now.getTime() + (7 - vnParts(i.now).weekday) * DAY))}${i.nextLesson ? `; the next lesson here is on ${dayOf(i.nextLesson)}` : ""}\nWHO: ${i.who}\nWHERE: ${i.where}`,
    `MESSAGE:\n${(i.message ?? i.told).trim().slice(0, 1500)}`,
    `TOLD:\n${i.told.trim()}`,
  ].join("\n\n");
  return ai.extract(zTold, { text }, { tier: "fast", feature: FEATURE_ID, prompt: "told", effort: "none", maxTokens: 640, timeoutMs: 12_000 });
}

/** The two questions below are weighed by the talk's own model: they come up a few times a week, and a wrong answer changes something or loses a wish. */
const WEIGH = { tier: "writer", feature: FEATURE_ID, effort: "low", maxTokens: 2048, timeoutMs: 15_000 } as const;

/**
 * Whether a setting that is about to change is what they spoke of (`prompts/setting-meant.v1.md`). “Đừng nhắc cái này nữa”, said of one matter, once switched another
 * reminder off for the whole class.
 */
export async function settingMeant(ai: Pick<AiClient, "extract">, i: { message: string; text: string; told: Pick<Told, "setting" | "value" | "who"> }): Promise<boolean> {
  const item = ADJUSTABLE[i.told.setting];
  const change = item === undefined ? `no homework reminders for one student (${i.told.who})` : `${item.label.en} (${item.takes}); it becomes: ${i.told.value}`;
  return (await ai.extract(z.object({ why: z.string(), fits: z.boolean() }), { text: `CHANGE:\n${change}\n\nMESSAGE:\n${i.message.trim().slice(0, 1500)}\n\nTOLD:\n${i.text.trim()}` }, { ...WEIGH, prompt: "setting-meant" })).fits;
}

const zMet = z.object({ why: z.string(), id: z.string(), left: z.string() });

/**
 * A wish he meets already (`prompts/does-already.v1.md`): the job of his that does it, and what of the wish it does not do. Asked only for a wish, and by itself: with
 * all his jobs in front of it the call above lost the settings, and the small model missed every fourth.
 */
export async function metBy(ai: Pick<AiClient, "extract">, i: { wish: string; message?: string | undefined; does: readonly Duty[] }): Promise<{ duty: Duty; left: string } | undefined> {
  if (i.does.length === 0) return undefined;
  const text = `DOES:\n${i.does.map((d) => `${d.id}: ${d.description.vi}`).join("\n")}\n\nMESSAGE:\n${(i.message ?? i.wish).trim().slice(0, 1500)}\n\nWISH:\n${i.wish.trim()}`;
  const met = await ai.extract(zMet, { text }, { ...WEIGH, prompt: "does-already" });
  const duty = i.does.find((d) => d.id === met.id.trim());
  return duty && { duty, left: met.left.trim() };
}

const wordsIn = (s: string): string[] => s.normalize("NFC").toLowerCase().split(/\s+/u).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")).filter((w) => w !== "");

/**
 * His sentence without the words he added ("trước 10/1 hằng năm"), as the call gives it back. Words may only be left out, never changed; each piece left out
 * holds a word that nobody wrote in `talk`, and at least half of the sentence stays. Otherwise it is kept as he said it.
 */
export function saidOnly(told: string, back: string, talk: string): string {
  const [whole, kept, heard] = [wordsIn(told), wordsIn(back), new Set(wordsIn(foldVi(talk)))];
  if (heard.size === 0 || kept.length >= whole.length || kept.length * 2 < whole.length) return told;
  let next = 0;
  let out: string[] = [];
  const added = (): boolean => out.length === 0 || out.some((w) => !heard.has(foldVi(w)));
  for (const w of whole) {
    if (w !== kept[next]) {
      out.push(w);
      continue;
    }
    if (!added()) return told;
    out = [];
    next++;
  }
  return next === kept.length && added() ? back.trim() : told;
}

/** The words that are kept: his sentence, and what it left out. */
export function wordsOf(told: string, missed: string): string {
  const base = told.trim().replace(/[.;,\s]+$/u, "");
  const more = missed.trim().replace(/^(?:nhưng|và|,|;)\s*/iu, "").replace(/[.;,\s]+$/u, "");
  return more === "" || foldVi(base).includes(foldVi(more)) ? base : `${base}; ${more}`;
}
