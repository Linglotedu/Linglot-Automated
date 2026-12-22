import { foldVi } from "@linglot/core";
import { cutOriginal } from "../../src/words.js";

/*
 * The words people use about make-up lessons, on folded text. The same patterns serve the commands (intents.ts) and the answers a
 * teacher gives in the teacher group without a tag (the observer).
 */

const CLS = String.raw`(?<cls>[abc][12]\.\d+|ie\s?\d+)`;
const END = String.raw`(?:\s+(?:a|nhe|nha|nhi|em|vinh|day|do|dau|giup\s+em))*[\s.!]*$`;
const START = String.raw`^\s*(?:(?:da|vang|u|uh)\s*,?\s+)?`;
const KID = String.raw`(?:(?:ban|em|be|chau|hoc vien|hs)\s+)?`;
/** A student's name: one to four words of letters, as few as fit. */
const NAME = String.raw`(?<name>[a-z]+(?:\s+[a-z]+){0,3}?)`;
const IN = String.raw`(?:\s+lop\s+${CLS})?`;
const KEM = String.raw`(?:day\s+)?kem(?:\s+bu)?`;
const OK = String.raw`(?:(?:dong\s+y|duyet|ok|oke|chot|cho)\s*,?\s+)*`;

/** The management's order: so many lessons, or none. */
export const ORDER = [
  // "kèm 1 buổi", "duyệt kèm bù 2 buổi cho Khôi lớp B1.9"
  new RegExp(String.raw`${START}${OK}${KEM}\s+(?<count>\d{1,2})\s+buoi(?:\s+(?:cho\s+)?${KID}${NAME}${IN})?${END}`),
  // "kèm Khôi 1 buổi", "kèm bù cho Khôi lớp B1.9 1 buổi"
  new RegExp(String.raw`${START}${OK}${KEM}\s+(?:cho\s+)?${KID}${NAME}${IN}\s+(?<count>\d{1,2})\s+buoi${END}`),
  // "Khôi kèm 1 buổi", "Khôi lớp B1.9 kèm bù 1 buổi"
  new RegExp(String.raw`${START}${KID}${NAME}${IN}\s+${KEM}\s+(?<count>\d{1,2})\s+buoi${END}`),
  new RegExp(String.raw`^\s*${NAME}(?:\s+in\s+(?:class\s+)?${CLS})?\s+gets\s+(?<count>\d{1,2})\s+make-?\s?up\s+lessons?${END}`),
];
export const DECLINE = [
  new RegExp(String.raw`${START}khong\s+(?:can\s+|phai\s+)?${KEM}(?:\s+(?:cho\s+)?${KID}${NAME}${IN})?${END}`),
  new RegExp(String.raw`${START}${KID}${NAME}${IN}\s+khong\s+(?:can\s+|phai\s+)?${KEM}${END}`),
  new RegExp(String.raw`^\s*no\s+make-?\s?up\s+lessons?\s+for\s+${NAME}(?:\s+in\s+(?:class\s+)?${CLS})?${END}`),
];
/** A number by itself: an answer only while one student waits for it. */
export const COUNT_ONLY = [new RegExp(String.raw`${START}${OK}(?<count>\d{1,2})\s+buoi(?:\s+thoi)?${END}`)];

/** Said as done ("đã", "xong", "rồi"), and not as still to come. */
const DONE_WORDS = String.raw`^(?=.*\b(?:da|xong|roi)\b)(?!.*\b(?:chua|khong|sap|se|mai|dinh|dang)\b)\s*(?:(?:vang|da\s+vang)\s*,?\s+)?`;
const PART = String.raw`(?:\s+xong)?(?:\s+(?:het|du)(?<all>(?=\s|$)))?(?:\s+buoi\s+(?:hoc\s+)?(?<n>\d{1,3}))?(?:\s+(?<times>\d{1,2})\s+buoi)?(?:\s+(?:cho\s+)?${KID}${NAME}${IN})?(?:\s+(?:het|du)(?<rest>(?=\s|$)))?(?:\s+(?:xong|roi))*`;
export const DONE = [
  // "đã kèm buổi 12", "kèm bù cho Khôi xong rồi", "kèm đủ rồi ạ"
  new RegExp(String.raw`${DONE_WORDS}(?:(?:co|thay|minh|em)\s+)?(?:da\s+)?${KEM}${PART}${END}`),
  // "đã kèm Khôi buổi 12 rồi"
  new RegExp(String.raw`${DONE_WORDS}(?:(?:co|thay|minh|em)\s+)?(?:da\s+)?${KEM}(?:\s+xong)?\s+(?:cho\s+)?${KID}${NAME}${IN}\s+(?:xong\s+)?buoi\s+(?:hoc\s+)?(?<n>\d{1,3})(?:\s+(?:xong|roi))*${END}`),
  // "Khôi đã kèm xong buổi 12"
  new RegExp(String.raw`${DONE_WORDS}${KID}${NAME}${IN}\s+(?:da\s+)?(?:duoc\s+)?${KEM}(?:\s+xong)?(?:\s+buoi\s+(?:hoc\s+)?(?<n>\d{1,3}))?(?:\s+(?:xong|roi))*${END}`),
  new RegExp(String.raw`^\s*make-?\s?up\s+(?:lesson\s+)?(?:for\s+${NAME}\s+)?(?:is\s+)?done${END}`),
];
/** A child is back in class: "Khôi đi học lại rồi", "bạn đi học rồi ạ". */
export const BACK = [
  new RegExp(String.raw`^(?!.*\b(?:chua|khong|sap|se|mai)\b)${String.raw`\s*(?:(?:da|vang|roi|co|em|a)\s*,?\s+)*`}(?:${KID}(?!(?:di|hoc|quay|khoe|da|khoi\s+om)\b)${NAME}${IN}\s+|${KID})?(?:da\s+)?(?:di\s+hoc(?:\s+lai)?|hoc\s+lai|quay\s+lai(?:\s+(?:hoc|lop))?|khoi\s+om|khoe(?:\s+lai)?)(?:\s+binh\s+thuong)?(?:\s+roi)?${END}`),
];

/** Words the name pattern may take for a name that are only how people speak of the child. */
const NOT_A_NAME = new Set(["ban", "ban ay", "be", "chau", "em", "em ay", "con", "hoc vien", "bu", "xong", "roi", "cho", "da", "co", "thay"]);

export type Words = { name?: string; classId?: string; count?: number; n?: number; all?: boolean };

/** What a match says. `m` needs the `d` flag (the resolver adds it; `match` below too), so the name keeps its accents. */
export function wordsOf(m: RegExpMatchArray, original: string): Words {
  const g = m.groups ?? {};
  const out: Words = {};
  if (g.name !== undefined && !NOT_A_NAME.has(g.name.trim())) {
    const span = m.indices?.groups?.name;
    const at = span === undefined ? -1 : (m.indices ?? []).findIndex((x, i) => i > 0 && x?.[0] === span[0] && x[1] === span[1]);
    out.name = at > 0 ? cutOriginal(m, original, at) : g.name;
  }
  if (g.cls !== undefined) out.classId = g.cls.toUpperCase().replace(/\s+/gu, "");
  const count = g.count ?? g.times;
  if (count !== undefined) out.count = Number(count);
  if (g.n !== undefined) out.n = Number(g.n);
  if (g.all !== undefined || g.rest !== undefined) out.all = true;
  return out;
}

/** The first of the patterns the message fits, read. */
export function match(patterns: RegExp[], text: string): Words | undefined {
  const folded = foldVi(text);
  for (const p of patterns) {
    const m = new RegExp(p.source, `${p.flags}d`).exec(folded);
    if (m) return wordsOf(m, text);
  }
  return undefined;
}
