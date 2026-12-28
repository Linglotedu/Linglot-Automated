import type { IncomingEvent } from "@linglot/core";
import { looksLikeReport, zoomUrlIn } from "./text.js";

/** What a lesson report says, as far as the rules can read it. */
export type ParsedReport = {
  headcount?: { present: number; total: number };
  absentees: string[];
  content?: string;
  homework?: string;
  recordingUrl?: string;
  passcode?: string;
  nextLesson?: string;
  /**
   * Star ratings and per-student comments. Under a "Nhận xét" / "Comments" label the stars are optional: "- An: tiến bộ"
   * is `{ name: "An", comment: "tiến bộ" }`, and a remark that names nobody ("Cả lớp chăm") has the name "".
   */
  ratings: { name: string; stars?: number; comment?: string }[];
  /** Students are rated together ("⭐⭐⭐⭐: An, Bình – nhận xét chung", a table pasted as text): `ratings` is not the whole of it. */
  grouped?: true;
  /** The text names the Workbook ("workbook", "WB", "sách bài tập"). */
  workbookNamed: boolean;
  /** Lines the rules could not place, as written (NFC). */
  unparsed: string[];
};

type Field = "next" | "headcount" | "absent" | "homework" | "recording" | "passcode" | "content" | "ratings";

/**
 * Section labels on folded text, in the order they are tried ("nội dung buổi sau" is the next lesson, not the content).
 * Each label must be followed by a separator (":", "-" and a space) or a space, or end the line.
 */
const LABELS = ([
  { field: "next", pattern: "(?:noi dung\\s+)?(?:buoi (?:hoc )?(?:sau|tiep theo|toi)|next (?:lesson|class))|noi dung du kien|du kien" },
  { field: "headcount", pattern: "si so|attendance|headcount|diem danh|co mat|present" },
  { field: "absent", pattern: "vang(?: mat)?|absent(?:ees)?|nghi hoc" },
  { field: "homework", pattern: "bai tap(?: ve nha)?(?:\\s*\\(btvn\\))?|btvn|dan do(?: ve nha)?|homework" },
  { field: "recording", pattern: "(?:link\\s+)?(?:record(?:ing)?|ghi hinh|video)(?: buoi hoc)?" },
  { field: "passcode", pattern: "passcode|pass|mat khau|mk" },
  { field: "content", pattern: "noi dung(?: bai hoc| buoi hoc| hoc)?(?: hom nay)?|lesson content|content" },
  { field: "ratings", pattern: "nhan xet(?: hoc vien| hoc sinh)?|danh gia(?: hoc vien| hoc sinh)?|ratings?|comments?|feedback" },
] satisfies { field: Field; pattern: string }[]).map((l) => ({ field: l.field, re: new RegExp(`^(?:${l.pattern})(?![\\p{L}\\p{N}])\\s*(?:[:：]|[-–](?=\\s)|(?=\\s)|$)\\s*`, "u") }));

const HEADING = /\b(?:bao cao buoi (?:hoc|day|\d{1,3})|lesson report)\b/u;
/** Numbering, bullets and a leading emoji before a section label: "1.", "2)", "3/", "-", "•", "📌". */
const LEAD = /^\s*(?:(?:\d{1,2}|[a-e])\s*[.)/]\s+|\d{1,2}\s*[.)]|[-+•*–]\s*|\p{Extended_Pictographic}️?\s*)*/u;
const BULLET = /^\s*[-+•*–]/u;
const URL = /https?:\/\/[^\s<>"'()]+/u;
const THANKS = /^(?:cam on|thank)/u;
const NONE = new Set(["khong", "khong co", "khong ai", "none", "no one", "nobody", "0", "-", "du", "full"]);
const WORKBOOK = /(?<![\p{L}\p{N}])(?:workbook|wb|sach bai tap)(?![\p{L}\p{N}])/u;
const STAR_CHARS = "⭐★🌟";
/** The title of the ratings, starred itself ("5. ĐÁNH GIÁ HỌC SINH ⭐ - theo 3 tiêu chí"), and a line that begins with the stars. */
const RATINGS_TITLE = /^(?:nhan xet|danh gia|ratings?|comments?|feedback)(?: hoc vien| hoc sinh)?$/u;
const STARS_FIRST = /^\s*(?:[⭐★🌟]|[1-5]\s*(?:sao|stars?)(?![\p{L}]))/u;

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

/** A comment without stars: "Tên: nhận xét" or "Tên – nhận xét" names the student; any other line names nobody (""). */
function commentOf(line: string): { name: string; comment: string } {
  const text = line.trim();
  const m = /^([^:：–\-\d]{1,40}?)\s*(?:[:：]|\s[–-])\s+(.+)$/u.exec(text);
  if (m && /\p{L}/u.test(m[1] as string) && (m[1] as string).trim().split(/\s+/u).length <= 5 && !URL.test(m[1] as string)) {
    return { name: (m[1] as string).trim(), comment: (m[2] as string).trim() };
  }
  return { name: "", comment: text };
}

/** A lesson report the rules are sure of: the heading, or at least four of the five sections. */
export function surelyReport(text: string): boolean {
  const r = looksLikeReport(text);
  return r.score >= 4 || r.sections[0] === "heading";
}

/** The message's text with the address and title of a link sent as a card, which Zalo puts in an attachment. */
export const textWithLinks = (e: Pick<IncomingEvent, "text" | "attachments">): string =>
  [e.text ?? "", ...e.attachments.filter((a) => a.kind === "link").map((a) => `${a.name ?? ""} ${a.url ?? ""}`)].join("\n").trim();

/** What the heading of a report names: the day and month ("21/12"), and the lesson number ("buổi học 5"). */
export type ReportHeading = { day?: number; month?: number; n?: number };

/** Reads the first heading line of a report; empty when there is none or it names neither date nor number. Pure. */
export function reportHeadingOf(text: string): ReportHeading {
  const line = text.normalize("NFC").split(/\r?\n/u).map((l) => fold(l.trim())).find((l) => HEADING.test(l));
  if (line === undefined) return {};
  const out: ReportHeading = {};
  const d = /(?<![\p{N}./])(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*\d{2,4})?(?![\p{N}])/u.exec(line);
  if (d) {
    const day = Number(d[1]);
    const month = Number(d[2]);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) Object.assign(out, { day, month });
  }
  const n = /(?:bao cao buoi (?:hoc|day)|lesson report|buoi(?: hoc)?|lesson|session)\s*(?:so\s*|#\s*)?(\d{1,3})(?![\p{N}./])/u.exec(line);
  if (n) out.n = Number(n[1]);
  return out;
}

/** The first URL of a value, a Zoom link first. */
const urlIn = (s: string): string | undefined => zoomUrlIn(s) ?? URL.exec(s)?.[0]?.replace(/[.,;:!?…]+$/u, "");

/** Where recordings are kept when they are not on Zoom. */
const STORAGE = /^https?:\/\/(?:[\w-]+\.)*(?:drive\.google\.com|youtu\.be|youtube\.com|1drv\.ms|sharepoint\.com|onedrive\.live\.com|dropbox\.com|fshare\.vn)\//iu;
const RECORD_WORDS = /\b(?:record(?:ing)?|rec|ghi hinh|ghi lai|xem lai|video buoi)\b/u;
/** What may stand beside a link that is sent with nothing to say about it. */
const PASSCODE_PART = /\b(?:passcode|pass|mat khau|mk)\b\s*[:：-]?\s*\S+/u;

/**
 * The recording link of a lesson in a message or a few lines of one: a Zoom recording, or a link to a storage or video site that
 * comes with words for a recording or with nothing else than a passcode. Any other link is not one.
 */
export function recordingUrlIn(text: string): string | undefined {
  const nfc = text.normalize("NFC");
  const urls = [...nfc.matchAll(/https?:\/\/[^\s<>"'()]+/gu)].map((m) => m[0].replace(/[.,;:!?…]+$/u, ""));
  const zoom = urls.find((u) => /zoom\.us\/rec\//iu.test(u));
  if (zoom !== undefined) return zoom;
  const stored = urls.find((u) => STORAGE.test(u));
  if (stored === undefined) return undefined;
  const rest = fold(urls.reduce((t, u) => t.replace(u, " "), nfc));
  return RECORD_WORDS.test(rest) || !/\p{L}/u.test(rest.replace(PASSCODE_PART, "")) ? stored : undefined;
}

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
  let last: "content" | "homework" | "nextLesson" | "ratings" | undefined;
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
    if (rating && RATINGS_TITLE.test(fold(rating.name))) {
      last = "ratings";
      continue;
    }
    if (rating) {
      for (const name of rating.name.includes(",") ? names(rating.name) : [rating.name]) out.ratings.push({ ...rating, name });
      if (last !== "ratings") last = undefined;
      continue;
    }
    if (STARS_FIRST.test(folded)) {
      out.grouped = true;
      last = "ratings";
    }
    if (HEADING.test(folded)) {
      last = undefined;
      continue;
    }
    const lead = LEAD.exec(line)?.[0].length ?? 0;
    const body = line.slice(lead);
    const label = LABELS.map((l) => ({ field: l.field, m: l.re.exec(fold(body)) })).find((l) => l.m !== null);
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
          last = "ratings";
          if (value !== "") out.ratings.push(commentOf(value));
          break;
      }
      continue;
    }
    const zoom = zoomUrlIn(line);
    if (zoom !== undefined && fold(zoom).includes("/rec/") && line.replace(zoom, "").trim() === "") {
      out.recordingUrl ??= zoom;
      continue;
    }
    if (THANKS.test(folded)) continue;
    if (last === "ratings") {
      // Under "Nhận xét": every line is a comment on a student (or on the class), with or without stars.
      out.ratings.push(commentOf(line.slice(lead)));
      continue;
    }
    if (last !== undefined && BULLET.test(line)) {
      out[last] = `${out[last] ?? ""}\n${line}`;
      continue;
    }
    out.unparsed.push(line);
  }
  return out;
}
