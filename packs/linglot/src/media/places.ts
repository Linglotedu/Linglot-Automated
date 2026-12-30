/**
 * Where the exercises and questions of a page of the book stand, prepared by hand with the book: a file beside the page's picture (`0040.jpg`,
 * `0040.places.json`). A photo pulled flat shows every line where the book has it, so a mark goes to its question's own line, and no model has to
 * say where that is. Shares of the page, x of its width and y of its height. What is not sure is left out of the file.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { normalizeLabel } from "../domain/scoring.js";

const share = z.number().min(-0.05).max(1.05);
const zQuestion = z.strictObject({
  /** Its printed lines: left, top, right, bottom. */
  lines: z.array(z.tuple([share, share, share, share])).max(60),
  /** The lines to write on: left, height, right. */
  gaps: z.array(z.tuple([share, share, share])).max(40),
  /** How far down it goes, with the empty lines below it. */
  end: share,
  /** Its printed words: the word, left, right, and which of its lines it stands on. */
  words: z.array(z.tuple([z.string().max(80), share, share, z.number().int().min(0).max(59)])).max(600),
});
const zPlaces = z.record(z.string().min(1).max(60), z.strictObject({ box: z.tuple([share, share, share, share]), items: z.record(z.string().min(1).max(20), zQuestion) }));

export type Question = z.infer<typeof zQuestion>;
/** By exercise and question, under the labels of the key. */
export type Places = ReadonlyMap<string, { box: readonly [number, number, number, number]; items: ReadonlyMap<string, Question> }>;

export const placesFile = (picture: string): string => picture.replace(/\.\w+$/u, ".places.json");

export function parsePlaces(text: string): Places {
  const parsed = zPlaces.parse(JSON.parse(text));
  return new Map(Object.entries(parsed).map(([exercise, e]) => [normalizeLabel(exercise), { box: e.box, items: new Map(Object.entries(e.items).map(([item, q]) => [normalizeLabel(item), q])) }]));
}

/** The places of the page with this picture; undefined when none were prepared. */
export async function placesOf(picture: string): Promise<Places | undefined> {
  const file = placesFile(picture);
  return existsSync(file) ? parsePlaces(await readFile(file, "utf8")) : undefined;
}

/** A question of an exercise; "1a" and "1b" are two gaps of question 1. */
export const questionOf = (places: Places | undefined, exercise: string, item: string): Question | undefined => {
  const items = places?.get(normalizeLabel(exercise))?.items;
  return items?.get(normalizeLabel(item)) ?? items?.get(/^(\d+)\s*[a-z]$/u.exec(normalizeLabel(item))?.[1] ?? "");
};

/** The part of the page an exercise has: left, top, right, bottom. */
export const exerciseBox = (places: Places | undefined, exercise: string): readonly [number, number, number, number] | undefined => places?.get(normalizeLabel(exercise))?.box;
