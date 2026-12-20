import { foldVi } from "@linglot/core";
import { CLASS_ID_PATTERN } from "../../src/class-id.js";

/**
 * What a teacher's line in GV LINGLOT ONLINE says about children, read on folded text so a missing mark or a different Unicode
 * form changes nothing. Only an attendance line gives an entry: a sentence about anything else, "đủ ạ" and "không ai vắng" give
 * none. Names are cut with their own spelling and are never matched here (the roster does that).
 *
 * - `notify`: absent or late, and the child should be told ("B2.11 vắng Minh ạ", "An, Bình vào muộn", "Hùng chưa vào").
 * - `excused`: absent with a reason or leave ("Minh vắng có phép", "Lan nghỉ vì ốm"): nobody is written to.
 * - `joined`: the child arrived ("Minh vào rồi", "Minh đã vào lớp").
 */
export type AttendanceEntry = { status: "notify" | "excused" | "joined"; names: string[]; classCode?: string };

type Tok = { raw: string; f: string };

const TOKEN = /[\p{L}\p{N}]+(?:\.[\p{L}\p{N}]+)*|[,/&+]/gu;
const GROUP_BREAK = new Set([",", "/", "&", "+"]);
const MAX_LENGTH = 400;
const MAX_NAME_TOKENS = 4;

/** Words that are never part of a child's name in an attendance line. */
const FILLER = new Set(["be", "ban", "em", "hs", "bn", "a", "ah", "nhe", "nha", "nhi", "ne", "di", "cac", "lop", "hom", "nay", "buoi", "nua", "va", "voi", "cho", "biet", "len", "lai", "con", "roi", "da", "chua", "vao", "vang", "nghi", "muon", "tre", "khong", "ko", "online", "mat", "phep", "xin", "ca", "ai", "du"]);
/** A word that makes the line about the teacher or the lesson, not about a child. */
const TEACHER_WORD = new Set(["gv", "toi", "tui", "thay", "co"]);

const tokenise = (segment: string): Tok[] => (segment.match(TOKEN) ?? []).map((raw) => ({ raw, f: foldVi(raw) }));

const phrase = (toks: Tok[]): string => ` ${toks.map((t) => t.f).join(" ")} `;

const EXCUSE = /\b(?:co phep|xin phep|nghi phep|bao nghi|da bao|xin nghi|om|benh|sot|viec nha|viec rieng|di vang|ly do)\b/u;
const NO_PERMISSION = /\bkhong phep\b|\bko phep\b/u;
const NEGATED = /\b(?:khong|ko|chua co)\s+(?:co\s+)?(?:ai\s+|ban\s+nao\s+|em\s+nao\s+|hs\s+nao\s+)?(?:bi\s+)?(?:vang|muon|tre|nghi)\b/u;
const LATE_NOT_YET = /\bchua\s+(?:vao|thay|online|len|co mat|dang nhap)\b/u;
const ABSENT_OR_LATE = /\b(?:vang|nghi|muon|tre)\b/u;
const JOINED = /\b(?:da vao|vao roi|vao lop roi|vao duoc roi|co mat|online roi|da online|da co mat|da len|len roi|vao lop|vao lai)\b/u;

/** "vì", "do", "bị", "nên" typed in lower case: a reason is being given (the capitalised "Đỗ", "Vi", "Bi" are names). */
const REASON_RAW = new Set(["vì", "vi", "do", "bởi", "nên", "nen", "bị", "bi", "tại"]);

const isClassCode = (s: string): boolean => CLASS_ID_PATTERN.test(s.toUpperCase());

type Group = { toks: Tok[]; status?: AttendanceEntry["status"] | undefined };

function statusOf(toks: Tok[]): AttendanceEntry["status"] | "none" {
  const p = phrase(toks);
  if (NO_PERMISSION.test(p)) return ABSENT_OR_LATE.test(p) ? "notify" : "none";
  if (NEGATED.test(p)) return "none";
  const reason = toks.some((t) => REASON_RAW.has(t.raw) && t.raw === t.raw.toLowerCase());
  const absentOrLate = ABSENT_OR_LATE.test(p) || LATE_NOT_YET.test(p);
  if (EXCUSE.test(p) || (reason && absentOrLate)) return absentOrLate || EXCUSE.test(p) ? "excused" : "none";
  if (LATE_NOT_YET.test(p)) return "notify";
  if (JOINED.test(p)) return "joined";
  if (ABSENT_OR_LATE.test(p)) return "notify";
  return "none";
}

/** The child's name in a group of words, original spelling; undefined when what is left is not a short name. */
function nameOf(toks: Tok[]): string | undefined {
  // "có phép", "có mặt" and the like are words of the line, not the pronoun "cô".
  const cleaned = toks.filter((t, i) => {
    const next = toks[i + 1]?.f;
    if (t.f === "co" && (next === "phep" || next === "mat")) return false;
    if (t.f === "hoc" && next === "sinh") return false;
    if (t.f === "sinh" && toks[i - 1]?.f === "hoc") return false;
    return true;
  });
  if (cleaned.some((t) => TEACHER_WORD.has(t.f))) return undefined;
  const left = cleaned.filter((t) => !FILLER.has(t.f) && !REASON_RAW.has(t.raw));
  if (left.length === 0 || left.length > MAX_NAME_TOKENS) return undefined;
  if (left.some((t) => !/^\p{L}+$/u.test(t.raw))) return undefined;
  return left.map((t) => t.raw).join(" ");
}

/** A short answer that is only a name ("Minh Khôi ạ"), as a teacher answers "which Minh?"; undefined for anything longer or with a keyword. */
export function bareName(text: string): string | undefined {
  if (text.length > 60) return undefined;
  const toks = tokenise(text.normalize("NFC")).filter((t) => !GROUP_BREAK.has(t.raw));
  if (toks.length === 0 || toks.some((t) => isClassCode(t.raw))) return undefined;
  if (statusOf(toks) !== "none") return undefined;
  return nameOf(toks);
}

/** Reads a teacher's message; an empty list when it says nothing about a child's attendance. */
export function parseAttendance(text: string): AttendanceEntry[] {
  const nfc = text.normalize("NFC");
  if (nfc.length > MAX_LENGTH) return [];
  const out: AttendanceEntry[] = [];
  let code: string | undefined;
  for (const segment of nfc.split(/[\n;]+/u)) {
    const all = tokenise(segment);
    const own = all.find((t) => isClassCode(t.raw));
    if (own) code = own.raw.toUpperCase();
    const toks = all.filter((t) => !isClassCode(t.raw));
    // Cut at the commas, the "và" and the "với": one group per child or per thing said.
    const groups: Group[] = [{ toks: [] }];
    for (const t of toks) {
      if (GROUP_BREAK.has(t.raw) || t.f === "va" || t.f === "voi") groups.push({ toks: [] });
      else groups[groups.length - 1]?.toks.push(t);
    }
    const live = groups.filter((g) => g.toks.length > 0);
    for (const g of live) {
      const s = statusOf(g.toks);
      if (s !== "none") g.status = s;
    }
    // A group without a word of its own takes the status of the group before it, else of the one after ("Minh, An vắng").
    for (let i = 0; i < live.length; i++) {
      const g = live[i] as Group;
      if (g.status === undefined) g.status = live.slice(0, i).reverse().find((x) => x.status !== undefined)?.status ?? live.slice(i + 1).find((x) => x.status !== undefined)?.status;
    }
    // A group that only gives the reason ("có phép", "vì ốm") makes the group before it excused too ("Minh vắng, có phép").
    for (let i = 1; i < live.length; i++) {
      const g = live[i] as Group;
      if (g.status === "excused" && nameOf(g.toks) === undefined && live[i - 1]?.status === "notify") (live[i - 1] as Group).status = "excused";
    }
    // A line whose words say nothing (no keyword in any group) is not about attendance.
    const keyworded = live.some((g) => statusOf(g.toks) !== "none");
    if (!keyworded) continue;
    const bySeg = new Map<AttendanceEntry["status"], string[]>();
    for (const g of live) {
      if (g.status === undefined) continue;
      const n = nameOf(g.toks);
      if (n !== undefined) bySeg.set(g.status, [...(bySeg.get(g.status) ?? []), n]);
    }
    // "B2.11 vào rồi" or "đủ": a keyword, a class, no name.
    if (bySeg.size === 0 && live.some((g) => g.status === "joined")) bySeg.set("joined", []);
    for (const [status, names] of bySeg) out.push({ status, names, ...(code !== undefined ? { classCode: code } : {}) });
  }
  return out;
}

/** What a family's reply in a private group says: the child is joining (stop waiting), only thanks (nothing), or something to pass on. */
export function replyKind(text: string): "joined" | "ack" | "other" {
  const p = ` ${foldVi(text)} `;
  if (/\b(?:vao roi|da vao|dang vao|vao ngay|vao lien|vao day|vao ngay day|vao nhe|vao lop ngay|dang online|da online|online roi|vao a|vao ne)\b/u.test(p) && !/\bchua vao\b|\bkhong vao\b/u.test(p)) return "joined";
  const words = p.trim().split(/[^\p{L}\p{N}]+/u).filter((w) => w !== "");
  const ACK = new Set(["da", "vang", "a", "ah", "ok", "oke", "okay", "cam", "on", "co", "thay", "nhe", "nha", "em", "con", "biet", "roi", "di", "hi", "thanks", "thank", "you", "yes", "ya", "uh", "u"]);
  return words.length <= 4 && words.every((w) => ACK.has(w)) ? "ack" : "other";
}
