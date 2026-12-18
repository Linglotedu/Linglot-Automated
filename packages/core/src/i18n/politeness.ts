/**
 * Words that wrap a short Vietnamese answer without changing it. Compared with their diacritics (lower case, NFC), so
 * "cô" is never "có" and "ạ" is never the question word "à". Shared by the "Did you mean…?" answer and the approval
 * matcher.
 */

/** Politeness particles around a short answer ("dạ đúng ạ", "ok nhé"). */
export const PARTICLES: ReadonlySet<string> = new Set(["dạ", "vâng", "ạ", "ơi", "nhé", "nha", "đó", "đấy", "thế", "ừ", "rồi"]);

/** Forms of address before and after the answer ("cô ơi, đúng", "ok cô"). */
export const VOCATIVES: ReadonlySet<string> = new Set(["cô", "em", "chị", "anh", "thầy"]);
