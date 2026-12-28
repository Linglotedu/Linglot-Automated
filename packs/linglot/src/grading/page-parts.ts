import type { Box } from "../domain/scoring.js";

/**
 * Where the pages lie on a photo, put right by where its lines of text are (`textOn`). A model that looks for the page stops above its last
 * exercise, or takes one of its columns for the page, or its two columns for the two pages of an open book; what is cut off then is never
 * read, and would count as not done.
 */

/** Width over height: a page is wider than this, one of its columns is not. */
const NARROW = 0.52;
/** So much of the text may lie outside: a page number, a scanner's stamp. */
const STRAY = 0.08;

function joined(boxes: readonly Box[]): Box {
  const [x, y] = [Math.min(...boxes.map((b) => b.x)), Math.min(...boxes.map((b) => b.y))];
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

/** The part made as high as the text above and below it; with `sides` also as wide as the text beside it. */
function grown(part: Box, text: readonly Box[], sides: boolean): Box {
  const beside = (t: Box): boolean => t.x + t.w / 2 < part.x || t.x + t.w / 2 > part.x + part.w;
  const beyond = (t: Box): boolean => t.y + t.h / 2 < part.y || t.y + t.h / 2 > part.y + part.h;
  const own = sides ? text : text.filter((t) => !beside(t));
  if (own.filter((t) => beside(t) || beyond(t)).length <= STRAY * own.length) return part;
  const all = joined([part, ...own]);
  return sides ? all : { ...all, x: part.x, w: part.w };
}

/**
 * The parts of the photo that are its pages, one or two. `boxes`: where the model says they lie, undefined when it does not. `text`: small
 * squares with lines of text. Text beside a part that is as wide as a page is the neighbour page, and stays out.
 */
export function pageParts(photo: { width: number; height: number }, boxes: readonly (Box | undefined)[], text: readonly Box[]): (Box | undefined)[] {
  const wide = (b: Box): number => (b.w * photo.width) / (b.h * photo.height);
  const alone = (part: Box): Box => {
    const high = grown(part, text, false);
    return wide(high) < NARROW ? grown(high, text, true) : high;
  };
  const [a, b] = boxes;
  if (boxes.length < 2) return [a && alone(a)];
  const known = a !== undefined && b !== undefined;
  const both = alone(known ? joined([a, b]) : text.length > 0 ? joined(text) : { x: 0, y: 0, w: 1, h: 1 });
  // An open book is wider than high; what is not is one page, whose columns were taken for two.
  if (wide(both) < 1) return [both];
  const apart = known && Math.abs(b.x + b.w / 2 - (a.x + a.w / 2)) >= 0.25;
  // Halves that are not told apart are cut in the middle.
  return (apart ? [a, b] : [{ ...both, w: both.w / 2 }, { ...both, x: both.x + both.w / 2, w: both.w / 2 }]).map((p) => grown(p, text, false));
}
