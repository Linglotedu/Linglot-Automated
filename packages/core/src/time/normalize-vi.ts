/** NFC, trimmed, runs of whitespace collapsed to one space. */
export function normalizeVi(s: string): string {
  return s.normalize("NFC").replace(/\s+/gu, " ").trim();
}

/** normalizeVi, lower case, diacritics removed, `đ` → `d`. Use for every comparison of Vietnamese text. */
export function foldVi(s: string): string {
  return normalizeVi(s)
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/gu, "d");
}

/** foldVi without spaces or punctuation: "Na  Uy" and "NaUy" compare equal. */
export function compactVi(s: string): string {
  return foldVi(s).replace(/[^\p{L}\p{N}]/gu, "");
}
