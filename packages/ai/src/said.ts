/** So much is kept: the reason stands in the first words. */
const KEPT = 300;
/** More is not looked at: an error page, a picture that was sent back to us. */
const LOOKED_AT = 4_000;
const GONE = "…";

const WORD = /[\p{L}\p{M}]+/gu;
/** Vietnamese letters: no host writes them by itself. */
const ACCENTED = /[\u00C0-\u024F\u0300-\u036F\u1E00-\u1EFF]/u;
/** Keys, ids, pictures: what follows "Bearer", long hexadecimal runs, long runs with capitals and figures. The name of a model is none of them. */
const SECRET = /(?<=\b[Bb]earer\s+)\S+|\b[\da-fA-F]{8}-[\da-fA-F]{4}-[\w-]+|\b[\da-fA-F]{24,}\b|(?=[\w+/=-]*\d)(?=[\w+/=-]*[A-Z])[\w+/=-]{20,}/gu;
/** Fields of the trade: their value is nobody's words. */
const TERMS = new Set(["provider", "provider_name", "model", "object", "role", "type", "code", "status", "finish_reason", "native_finish_reason"]);
/** Where a host puts its own words in a reply that holds no answer. */
const NOTICES = new Set(["error", "message", "detail", "reason", "msg", "title"]);

type Sent = { system?: unknown; messages?: unknown };

/** What we sent, line by line, without pictures. Of the instructions only the Vietnamese lines: the others are no child's words, and hosts write such English too. */
function linesOf(v: unknown, instructions = false): string[] {
  if (typeof v === "string") return v.startsWith("data:") ? [] : v.split("\n").filter((l) => !instructions || ACCENTED.test(l));
  if (Array.isArray(v)) return v.flatMap((x) => linesOf(x, instructions));
  if (typeof v !== "object" || v === null) return [];
  return Object.entries(v).flatMap(([k, x]) => (k === "data" ? [] : linesOf(x, instructions || k === "system" || (v as { role?: unknown }).role === "system")));
}

const lower = (text: string): string[] => (text.match(WORD) ?? []).map((w) => w.toLowerCase());
const threes = (words: readonly string[]): string[] => words.slice(2).map((w, i) => `${words[i]} ${words[i + 1]} ${w}`);

/**
 * The beginning of what a host sent back, for the log. Never a key, and nothing that could be a child's: an error may bring back what we sent, so
 * words of ours go. `what`: "error" is the host's own message; "reply" one that is no use to us, where a model's words may stand in quotes: only its
 * shape stays; "answer" those words alone, in place of the form asked for: again only the shape.
 */
export function hostSaid(raw: string, what: "error" | "reply" | "answer", sent: Sent, key?: string): string {
  if (raw.trim() === "") return raw === "" ? "(nothing)" : `(${raw.length} blanks)`;
  const lines = linesOf({ system: sent.system, messages: sent.messages }).map(lower);
  const ours = new Set(lines.flat());
  const runs = new Set(lines.flatMap(threes));
  const words = (text: string): string => {
    const low = lower(text);
    const echoed = new Set(threes(low).flatMap((run, i) => (runs.has(run) ? [i, i + 1, i + 2] : [])));
    let n = -1;
    return text.replace(WORD, (w) => {
      n++;
      const name = /^\p{Lu}/u.test(w) && (what === "answer" || ours.has(low[n] as string));
      return ACCENTED.test(w) || name || echoed.has(n) ? GONE : w;
    });
  };
  let text = raw.length > LOOKED_AT ? raw.slice(0, LOOKED_AT).replace(/[\w+/=-]*$/u, "") : raw;
  if (key) text = text.replaceAll(key, GONE);
  text = text
    .replace(/\\+u([\da-fA-F]{4})/gu, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\+[nrt]/gu, " ")
    .normalize("NFC")
    .replace(/(https?:\/\/[^\s"'?#]*)[?#][^\s"']*/gu, "$1")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/gu, GONE)
    .replace(SECRET, GONE)
    .replace(/\d{9,}/gu, GONE);
  let field = "";
  const out = text.replace(/"((?:[^"\\]|\\.)*)(?:"(\s*:)?|$)|[^"]+/gsu, (all: string, inside: string | undefined, colon: string | undefined) => {
    if (inside === undefined) return what === "answer" ? words(all).replace(/\d/gu, "0") : words(all);
    if (colon !== undefined) {
      field = inside;
      return `"${words(inside)}"${colon}`;
    }
    // Nothing in quotes is worth knowing: the answer was empty.
    if (inside.trim() === "") return '""';
    if (what !== "answer" && TERMS.has(field) && /^[\w./: -]{1,60}$/u.test(inside)) return `"${inside}"`;
    return `"${what === "error" || (what === "reply" && NOTICES.has(field)) ? words(inside) : GONE}"`;
  });
  const short = out.replace(/\s+/gu, " ").replace(/…(?:[\s,.;:]*…)+/gu, GONE).trim();
  return short.length > KEPT ? `${short.slice(0, KEPT)}${GONE}` : short;
}
