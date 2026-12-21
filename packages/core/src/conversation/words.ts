import { PARTICLES, VOCATIVES } from "../i18n/politeness.js";
import { foldVi } from "../time/normalize-vi.js";

/** Small readings of what a person typed, shared by the pipeline and the conversation. Nothing here decides a command. */

/** Vietnamese letters of any tone (a mark on a letter, or đ). */
export const hasVietnamese = (t: string): boolean => /[\p{M}đ]/iu.test(t.normalize("NFD"));
const EN_WORDS = /\b(the|you|your|are|is|what|how|who|why|when|which|can|could|please|thanks|thank|hello|hi|hey|good|morning|doing|have|did|do|does|i|we|it|its|so|not|only|introduce|yourself|today|class|send|stop|status|help|correct|and|to|for|this|that)\b/giu;
/** Vietnamese words without accents that also look like a short English line ("cam on em nhieu"). */
const VI_PLAIN = /\b(khong|ko|nhe|nha|oi|co|em|anh|chi|thay|lop|hom|nay|gi|duoc|dc|roi|vay|cam|chao|vinh oi|giup|voi|di|la|cho|bai)\b/giu;

/** True when the text reads as English: no Vietnamese letters, and more English than unaccented Vietnamese words. */
export function looksEnglish(text: string): boolean {
  if (hasVietnamese(text)) return false;
  // "Hi Vinh", "ok thanks" are everyday words of Vietnamese chats too: alone they do not make it English.
  const en = text.replace(/\b(?:hi|hello|hey|ok|okay|thanks?|thank you|good (?:morning|night))\b/giu, " ").match(EN_WORDS)?.length ?? 0;
  return en > 0 && en > (text.match(VI_PLAIN)?.length ?? 0);
}

/** A greeting or thanks with nothing else. */
export function isSmallTalk(text: string): boolean {
  const t = foldVi(text).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/gu, " ").trim();
  return /^(?:(?:vinh|linglot|em|anh|chi|co|oi|a|nhe|nha|nhieu|qua|lam|minh|ban|da|vang|ha|ne|thay)\s)*(?:cam on|thanks?|thank you|thx|chao|xin chao|hello|hi|hey|good (?:morning|night|evening)|chuc ngu ngon|tam biet|bye)(?:\s(?:vinh|linglot|em|anh|chi|co|oi|a|nhe|nha|nhieu|qua|lam|minh|ban|ne|you|so much|a lot))*$/u.test(t);
}

/** A sincere question whether the messages are automated: "em là bot à?", "có phải người thật không", "is this a bot?". */
export function asksIfAutomated(text: string): boolean {
  const t = foldVi(text);
  return (
    /\b(la|phai|co phai)\s+(bot|robot|chatbot|chat bot|tin tu dong|tra loi tu dong|tri tue nhan tao)\b(?!\s+(gui|cua|nay|kia|dang|da))/u.test(t) ||
    /\b(bot|robot) (ha|a|khong|phai khong)\b/u.test(t) ||
    /\bnguoi that\b/u.test(t) ||
    /\b(are you|is this|am i talking to)\s+(a |an )?(bot|robot|chatbot|real person|human|automated|ai|machine)\b/u.test(t)
  );
}

/** The text says he is automated (so a reply to `asksIfAutomated` is an honest one). */
export const admitsAutomated = (reply: string): boolean => /\b(tu dong|tro ly|bot|automated|automatic|assistant)\b/u.test(foldVi(reply));

// --- answers to a question of his own -------------------------------------------------------------------------------------

/** Yes-words compared with their diacritics: "đừng" and "dùng" fold to the letters of "đúng" and must never count. */
const YES = new Set([
  "đúng", "đúng vậy", "phải", "chính xác", "chuẩn", "được", "được đó", "đồng ý", "correct", "right", "yes", "yes please", "yep", "sure", "ok", "oke", "okê", "okie", "okay", "oki",
  "làm đi", "gửi đi", "làm luôn đi", "gửi luôn đi", "làm luôn", "gửi luôn", "cứ làm đi", "cứ gửi đi", "go ahead", "do it", "send it", "ừm", "ừ", "ờ", "uhm", "uh", "um", "ừa", "ok làm đi", "ok gửi đi", "oke gửi đi", "oke làm đi",
  "bắt đầu", "bắt đầu đi", "bắt đầu luôn đi", "ừ bắt đầu đi", "ok bắt đầu đi", "start",
]);
/** The same typed without accents, only where no other reading says no. */
const YES_FOLDED = new Set(["chuan", "duoc", "lam di", "gui di", "lam luon di", "gui luon di", "dong y", "chinh xac"]);
/** Explicit enough to count even after someone else spoke in between. */
const PLAIN_YES = new Set(["đúng", "correct", "làm đi", "gửi đi", "làm luôn đi", "gửi luôn đi", "go ahead", "send it", "do it"]);
const BARE_YES = new Set(["ừ", "vâng"]);
/**
 * Words typed with a wrong, missing or odd accent, or cut short ("đúng rôi, em gui đi nào", "dc"): each stands for one word only.
 * "dung" is not here: it may be "đúng" or "đừng".
 */
const MEANT: Readonly<Record<string, string>> = {
  roi: "rồi", r: "rồi", nhe: "nhé", nha: "nha", a: "ạ", oi: "ơi", gui: "gửi", lam: "làm", luon: "luôn", di: "đi", duoc: "được", dc: "được", dk: "được", dong: "đồng", y: "ý", uh: "ừ", u: "ừ", vang: "vâng",
  chuan: "chuẩn", cu: "cứ", bat: "bắt", dau: "đầu", co: "cô", thay: "thầy", chi: "chị", nao: "nào", em: "em", anh: "anh", okie: "ok", oke: "ok", okê: "ok",
};
/** Said after a yes to hurry him on; alone it says nothing. */
const HURRY = new Set(["nào", "liền", "ngay", "giúp", "với"]);

/** Do these words fall into yes-phrases, one after the other ("đúng" + "gửi đi")? */
function allYes(words: readonly string[]): boolean {
  if (words.length === 0) return true;
  for (let n = Math.min(4, words.length); n > 0; n--) {
    const part = words.slice(0, n).join(" ");
    if ((YES.has(part) || YES_FOLDED.has(part)) && allYes(words.slice(n))) return true;
  }
  return false;
}

/** A word that turns the answer into a question or a no ("đúng hả", "được không", "đúng chưa"). */
const QUESTION_WORDS = new Set(["hả", "à", "á", "chưa", "không", "ko", "hông", "sao"]);
/** Words that say nothing by themselves. */
const NO_CONTENT = new Set(["ok", "oke", "okay", "uh", "um", "ừm"]);

/** The words of an answer, lower case with their diacritics, without punctuation and the account's names. */
function rawWords(text: string, names: string[]): string[] {
  const own = new Set(names.map((n) => foldVi(n)));
  return text.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/u).filter((w) => w !== "" && !own.has(foldVi(w)));
}

/**
 * True when `text` is a yes to a question of his ("Em gửi lớp B1.7 nhé cô?" → "ừ gửi đi em"): a yes-word or two, around
 * it only particles and forms of address. A question mark or a question word anywhere makes it no yes, and so does any
 * other word ("ừ nhưng sửa lại 8h"). `plainOnly`: after someone else spoke in the thread, an "ok" may be meant for them,
 * so only the explicit words count.
 */
export function isYesAnswer(text: string, names: string[], plainOnly = false): boolean {
  if (text.includes("?")) return false;
  const typed = rawWords(text, names);
  const known = (w: string): boolean => PARTICLES.has(w) || VOCATIVES.has(w) || QUESTION_WORDS.has(w) || HURRY.has(w) || YES.has(w);
  const words = typed.map((w) => (known(w) ? w : (MEANT[foldVi(w)] ?? w)));
  if (words.length === 0 || words.some((w) => QUESTION_WORDS.has(w))) return false;
  const core = words.filter((w) => !PARTICLES.has(w) && !VOCATIVES.has(w) && !HURRY.has(w));
  const said = core.join(" ");
  if (plainOnly) return PLAIN_YES.has(said) || (allYes(core) && core.some((_, i) => PLAIN_YES.has(core.slice(i, i + 2).join(" ")) || PLAIN_YES.has(core[i] ?? "")));
  if (said === "") return words.some((w) => BARE_YES.has(w));
  // "đi" is dropped by nobody; "ok đúng rồi", "ừm chuẩn": every part is a yes of its own.
  return allYes(core);
}

/** True when `text` has a word that says something: not only particles, forms of address, his name, emoji or "ok". */
export function hasContent(text: string, names: string[]): boolean {
  return rawWords(text, names).some((w) => !PARTICLES.has(w) && !VOCATIVES.has(w) && !NO_CONTENT.has(w));
}
