/**
 * Text for the installer's console window. A legacy Windows console (cmd.exe, Windows PowerShell 5.1) cannot draw most
 * Vietnamese letters, so everything the installer prints goes through `consoleText`: Vietnamese without tone marks
 * (đ → d), typographic quotes, dashes and the ellipsis as plain ASCII. Anything else non-ASCII (a folder name the user
 * chose) is left as it is apart from losing its accents.
 */
export function consoleText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .normalize("NFC");
}

/** Longest "vi / en" that stays on one line; a longer pair is printed as two lines. */
const ONE_LINE = 78;

/** The lines to print for a Vietnamese text and its English twin: one " / " line when short, else two lines with the same indent. */
export function bilingual(vi: string, en: string): string[] {
  const joined = `${vi} / ${en}`;
  if (joined.length <= ONE_LINE) return [joined];
  const indent = /^\s*/.exec(vi)?.[0] ?? "";
  return [vi, `${indent}${en.trimStart()}`];
}
