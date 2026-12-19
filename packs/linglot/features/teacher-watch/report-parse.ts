import { zoomUrlIn } from "../../src/domain/text.js";

/** What a lesson report says, as far as the rules can read it (feature architecture §3.5, GV-7 parsing). */
export type ParsedReport = {
  headcount?: { present: number; total: number };
  absentees: string[];
  content?: string;
  homework?: string;
  recordingUrl?: string;
  passcode?: string;
  nextLesson?: string;
  ratings: { name: string; stars: number; comment?: string }[];
  /** The text names the Workbook ("workbook", "WB", "sách bài tập"). */
  workbookNamed: boolean;
  /** Lines the rules could not place, as written (NFC). */
  unparsed: string[];
};

type Field = "heading" | "next" | "headcount" | "absent" | "homework" | "recording" | "passcode" | "content" | "ratings";

/**
 * Section labels on folded text, in the order they are tried ("nội dung buổi sau" is the next lesson, not the content).
 * Each label must be followed by a separator (":", "-" and a space) or a space, or end the line.
 */
const LABELS: { field: Field; pattern: string }[] = ([
  { field: "next", pattern: "(?:noi dung\\s+)?(?:buoi (?:hoc )?(?:sau|tiep theo|toi)|next (?:lesson|class))" },
  { field: "headcount", pattern: "si so|attendance|headcount|diem danh|co mat|present" },
  { field: "absent", pattern: "vang(?: mat)?|absent(?:ees)?|nghi hoc" },
  { field: "homework", pattern: "bai tap(?: ve nha)?(?:\\s*\\(btvn\\))?|btvn|dan do|homework" },
  { field: "recording", pattern: "(?:link\\s+)?(?:record(?:ing)?|ghi hinh|video)(?: buoi hoc)?" },
  { field: "passcode", pattern: "passcode|pass|mat khau|mk" },
  { field: "content", pattern: "noi dung(?: bai hoc| buoi hoc)?(?: hom nay)?|lesson content|content" },
  { field: "ratings", pattern: "nhan xet(?: hoc vien| hoc sinh)?|danh gia|ratings?|comments?|feedback" },
] satisfies { field: Field; pattern: string }[]).map((l) => ({ field: l.field, pattern: `^(?:${l.pattern})(?![\\p{L}\\p{N}])\\s*(?:[:：]|[-–](?=\\s)|(?=\\s)|$)\\s*` }));
const LABEL_RES = LABELS.map((l) => ({ field: l.field, re: new RegExp(l.pattern, "u") }));

const HEADING = /\b(?:bao cao buoi (?:hoc|day)|lesson report)\b/u;
/** Numbering, bullets and a leading emoji before a section label: "1.", "2)", "3/", "-", "•", "📌". */
const LEAD = /^\s*(?:(?:\d{1,2}|[a-e])\s*[.)/]\s+|\d{1,2}\s*[.)]|[-+•*–]\s*|\p{Extended_Pictographic}️?\s*)*/u;
const BULLET = /^\s*[-+•*–]/u;
const URL = /https?:\/\/[^\s<>"'()]+/u;
const THANKS = /^(?:cam on|thank)/u;
const NONE = new Set(["khong", "khong co", "khong ai", "none", "no one", "nobody", "0", "-", "du", "full"]);
const WORKBOOK = /(?<![\p{L}\p{N}])(?:workbook|wb|sach bai tap)(?![\p{L}\p{N}])/u;
const STAR_CHARS = "⭐★🌟";

/**
 * Lower case without diacritics, `đ` → `d`, keeping every index: each code point folds to a string of its own length
 * (or stays as it is), so a match on the folded text cuts the same span from the original.
 */
function fold(s: string): string {
  let out = "";
  for (const ch of s) {
    const f = ch.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gu, "d");
    out += f.length === ch.length ? f : ch.toLowerCase().length === ch.length ? ch.toLowerCase() : ch;
  }
  return out;
}

const trimSeps = (s: string): string => s.replace(/^[\s:：,.;–-]+/u, "").replace(/[\s:：,;–-]+$/u, "");

/** Names in a list: "A, B và C", "A and B"; "không", "none" give none. */
function names(original: string): string[] {
  const v = original.replace(/^[\s(]+/u, "").replace(/[\s).]+$/u, "");
  if (NONE.has(fold(v).trim())) return [];
  return v
    .split(/\s*(?:[,;+]|\s(?:và|and)\s)\s*/iu)
    .map((x) => x.replace(/^[\s(]+/u, "").replace(/[\s).]+$/u, ""))
    .filter((x) => x !== "" && !NONE.has(fold(x)));
}

/** A star rating on a line: "Tên: ⭐⭐⭐⭐ nhận xét", "Tên ★★★", "Tên: 4 sao – nhận xét", "Tên: 5⭐ great". */
function ratingOf(line: string): { name: string; stars: number; comment?: string } | undefined {
  const f = fold(line);
  const stars = `[${STAR_CHARS}]\\uFE0F?`;
  const forms: { re: RegExp; count: (m: RegExpExecArray) => number }[] = [
    { re: new RegExp(`(?<![\\p{N}/])([1-5])\\s*(?:${stars}|sao(?![\\p{L}])|stars?(?![\\p{L}]))`, "u"), count: (m) => Number(m[1]) },
    { re: new RegExp(`${stars}\\s*([1-5])(?![\\p{N}])`, "u"), count: (m) => Number(m[1]) },
    { re: new RegExp(`(?:${stars})+`, "u"), count: (m) => [...m[0]].filter((c) => STAR_CHARS.includes(c)).length },
  ];
  for (const form of forms) {
    const m = form.re.exec(f);
    if (!m) continue;
    const n = form.count(m);
    const name = trimSeps(line.slice(0, m.index).replace(LEAD, ""));
    if (name === "" || n < 1 || n > 5) return undefined;
    const comment = trimSeps(line.slice(m.index + m[0].length));
    return { name, stars: n, ...(comment === "" ? {} : { comment }) };
  }
  return undefined;
}

/** The first URL of a value, a Zoom link first. */
const urlIn = (s: string): string | undefined => zoomUrlIn(s) ?? URL.exec(s)?.[0]?.replace(/[.,;:!?…]+$/u, "");

/** "Passcode: X" inside a value. */
function passcodeIn(value: string): string | undefined {
  const m = /(?<![\p{L}\p{N}])(?:passcode|pass|mat khau|mk)\s*[:：-]?\s*(\S+)/u.exec(fold(value));
  if (!m) return undefined;
  const start = m.index + m[0].length - (m[1] as string).length;
  return value.slice(start, m.index + m[0].length);
}

/**
 * Reads a lesson report line by line: the heading, the five GV CHÍNH sections (sĩ số with absentees, nội dung, bài
 * tập / dặn dò, record with passcode, buổi sau) in Vietnamese or English, with or without numbering, and star ratings.
 * Bulleted lines after the content, homework or next lesson continue it. Pure; the text may be NFD.
 */
export function parseReport(text: string): ParsedReport {
  const out: ParsedReport = { absentees: [], ratings: [], workbookNamed: false, unparsed: [] };
  let last: "content" | "homework" | "nextLesson" | undefined;
  const set = (key: "content" | "homework" | "nextLesson", value: string): void => {
    if (value === "") return;
    out[key] = out[key] === undefined ? value : `${out[key]}\n${value}`;
    last = key;
  };

  for (const raw of text.normalize("NFC").split(/\r?\n/u)) {
    const line = raw.trim();
    const folded = fold(line);
    if (!/[\p{L}\p{N}]/u.test(line)) continue;
    if (WORKBOOK.test(folded)) out.workbookNamed = true;

    const rating = ratingOf(line);
    if (rating) {
      out.ratings.push(rating);
      last = undefined;
      continue;
    }
    if (HEADING.test(folded)) {
      last = undefined;
      continue;
    }
    const lead = LEAD.exec(line)?.[0].length ?? 0;
    const body = line.slice(lead);
    const label = LABEL_RES.map((l) => ({ field: l.field, m: l.re.exec(fold(body)) })).find((l) => l.m !== null);
    if (label?.m) {
      const value = body.slice(label.m[0].length).trim();
      last = undefined;
      switch (label.field) {
        case "next":
          set("nextLesson", value);
          break;
        case "content":
          set("content", value);
          break;
        case "homework":
          set("homework", value);
          break;
        case "headcount": {
          const n = /(\d+)\s*\/\s*(\d+)/u.exec(value);
          if (n && out.headcount === undefined) out.headcount = { present: Number(n[1]), total: Number(n[2]) };
          const absent = /(?:^|[\s,;(])(?:vang(?: mat)?|absent)(?![\p{L}])\s*[:：-]?\s*/u.exec(fold(value));
          if (absent) out.absentees.push(...names(value.slice(absent.index + absent[0].length)));
          break;
        }
        case "absent":
          out.absentees.push(...names(value));
          break;
        case "recording": {
          const url = urlIn(value);
          if (url !== undefined) out.recordingUrl ??= url;
          const code = passcodeIn(value);
          if (code !== undefined) out.passcode ??= code;
          break;
        }
        case "passcode": {
          const code = /^\S+/u.exec(value)?.[0];
          if (code !== undefined) out.passcode ??= code;
          break;
        }
        case "ratings":
        case "heading":
          break;
      }
      continue;
    }
    const zoom = zoomUrlIn(line);
    if (zoom !== undefined && fold(zoom).includes("/rec/") && line.replace(zoom, "").trim() === "") {
      out.recordingUrl ??= zoom;
      continue;
    }
    if (last !== undefined && BULLET.test(line)) {
      out[last] = `${out[last] ?? ""}\n${line}`;
      continue;
    }
    if (THANKS.test(folded)) continue;
    out.unparsed.push(line);
  }
  return out;
}
