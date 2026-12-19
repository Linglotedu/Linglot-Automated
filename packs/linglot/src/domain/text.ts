import { foldVi } from "@linglot/core";

/** Reads "HH:mm" (or "H:mm"); throws on anything else. */
export function parseHm(hhmm: string): { h: number; m: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  const h = match ? Number(match[1]) : NaN;
  const m = match ? Number(match[2]) : NaN;
  if (!match || h > 23 || m > 59) throw new Error(`Invalid time "${hhmm}", expected HH:mm`);
  return { h, m };
}

/** A daily cron expression at that time (jobs run their cron in Vietnam time). */
export function cronAt(hhmm: string): string {
  const { h, m } = parseHm(hhmm);
  return `${m} ${h} * * *`;
}

/** zoom.us or a subdomain of it, then a path. Look-alike hosts (notzoom.us, zoom.us.example.com) do not match. */
const ZOOM_URL = /(?<![\w.-])(?:https?:\/\/)?(?:[a-z0-9-]+\.)*zoom\.us\/[^\s<>"'()]+/iu;

/** The first Zoom meeting or recording link in a message, without punctuation that ends the sentence. */
export function zoomUrlIn(text: string): string | undefined {
  const found = ZOOM_URL.exec(text.normalize("NFC"))?.[0];
  return found?.replace(/[.,;:!?…]+$/u, "");
}

/**
 * The five sections of the GV CHÍNH lesson report, matched on folded text (no diacritics, lower case) in Vietnamese
 * and English, plus the report's heading.
 */
const REPORT_SECTIONS: { name: string; pattern: RegExp }[] = [
  { name: "headcount", pattern: /\b(?:si so|diem danh|attendance|headcount)\b/u },
  { name: "content", pattern: /\b(?:noi dung|content)\b/u },
  { name: "homework", pattern: /\b(?:bai tap|dan do|homework)\b/u },
  { name: "recording", pattern: /\b(?:record|recording|ghi hinh|ghi lai|passcode)\b/u },
  { name: "next", pattern: /\b(?:buoi sau|buoi hoc sau|buoi tiep theo|next lesson|next class)\b/u },
];
const REPORT_HEADING = /\b(?:bao cao buoi hoc|bao cao buoi day|lesson report)\b/u;

/**
 * How much a message looks like a lesson report: `score` is how many of the five GV CHÍNH sections it has (0–5);
 * `sections` names them, with "heading" first when it carries the report heading ("BÁO CÁO BUỔI HỌC").
 */
export function looksLikeReport(text: string): { score: number; sections: string[] } {
  const folded = foldVi(text);
  const found = REPORT_SECTIONS.filter((s) => s.pattern.test(folded)).map((s) => s.name);
  return { score: found.length, sections: [...(REPORT_HEADING.test(folded) ? ["heading"] : []), ...found] };
}
