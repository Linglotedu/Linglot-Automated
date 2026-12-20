import { foldVi, normalizeVi } from "@linglot/core";
import { matchStudent } from "./matching.js";

export type MemberRole = "hs" | "ph" | "unknown";

export type MemberInfoInput = {
  /** Display name in the group. */
  name: string;
  /** What the person wrote. Only text the archive holds under the consent rules: empty when none is stored. */
  messages: string[];
  /** Photos or files the person sent (homework). */
  homeworkPhotos?: number;
};

/** "Gv - Lan", "GV Lan": a name that says "teacher". It proves nothing, so it only keeps the person from being taken for family. */
const STAFF_NAME = /^\s*gv\s*[-–—.:]?\s+\p{L}/iu;
export const looksLikeStaffName = (name: string): boolean => STAFF_NAME.test(normalizeVi(name)) || /^\s*gv\s*[-–—.:]/iu.test(normalizeVi(name));
/** "Gv - Lan" → "Lan". */
export const staffNameOf = (name: string): string => normalizeVi(name).replace(/^\s*gv\s*[-–—.:]*\s*/iu, "").trim();

/** "Me Minh - Lan", "Mẹ Minh - chị Lan", "Bố Minh - Hùng": the parent of the student named first. */
const PARENT_NAME = /^\s*(?:mẹ|me|bố|bo|ba|phụ huynh|ph)\s+(?:của\s+|bạn\s+|em\s+)?(.+?)(?:\s*[-–—]\s*(.+))?$/iu;

export type InferredRole = { role: MemberRole; confidence: number; evidence: string };

/** Below this, the role stays unknown until staff confirm (M26). */
export const ROLE_MIN_CONFIDENCE = 0.7;

const DISPLAY_NAME_HS = 0.8;
const DISPLAY_NAME_PH = 0.95;
const PARENT_ONE_CUE = 0.75;
const PARENT_MANY_CUES = 0.85;
const CHILD_WEAK = 0.5;
const CHILD_MANY_CUES = 0.7;
const PHOTO_BONUS = 0.1;
const CLOSE = 0.1;

/** Third-person cues of a parent: "cháu", "bé", "con nhà em", "phụ huynh", "mẹ/bố/má <Tên>", "ba của …" ("ba" alone is also the number three). Diacritics matter. */
const PARENT_CUES: RegExp[] = [/(?:^|[^\p{L}])(?:cháu|bé)(?![\p{L}])/iu, /con nhà em/iu, /phụ huynh/iu, /(?:^|[^\p{L}])(?:mẹ|bố|má)\s+\p{Lu}\p{Ll}+/u, /(?:^|[^\p{L}])ba\s+(?:của|nhà|bé|cháu|con)(?![\p{L}])/iu];
/** A child calls themselves "con" when writing to the teacher ("em" alone is not evidence: staff and parents say it too). */
const CHILD_CUE = /(?:^|[^\p{L}])con(?![\p{L}])/iu;
const TEACHER_WORD = /(?:^|[^\p{L}])(?:cô|thầy)(?![\p{L}])/iu;

/**
 * The guess can never be a staff role, whatever the name or the words say: those come from the management only.
 * Guesses whether someone in a student's private group is the student (`hs`) or a parent (`ph`), from the display name,
 * the way they write and whether they send homework photos. Below 0.7 the answer is `unknown`. Rules only; no AI.
 */
export function inferMemberRole(member: MemberInfoInput, studentName: string): InferredRole {
  if (looksLikeStaffName(member.name)) return { role: "unknown", confidence: 0, evidence: "tên hiển thị dạng “Gv - Tên”: chờ ban quản lý xác nhận" };
  const parentOf = PARENT_NAME.exec(normalizeVi(member.name))?.[1];
  if (parentOf !== undefined) {
    const same = matchStudent(parentOf, [{ id: "s", name: studentName }]).score >= 0.6;
    if (same) return { role: "ph", confidence: DISPLAY_NAME_PH, evidence: "tên hiển thị dạng “Me + tên học sinh”" };
  }
  const messages = member.messages.map((m) => normalizeVi(m));
  const parentMessages = messages.filter((m) => PARENT_CUES.some((re) => re.test(m))).length;
  const childMessages = messages.filter((m) => CHILD_CUE.test(m) && TEACHER_WORD.test(m)).length;
  const nameMatches = foldVi(member.name) !== "" && matchStudent(member.name, [{ id: "s", name: studentName }]).score >= 0.9;

  const evidence: string[] = [];
  let hs = 0;
  let ph = 0;
  if (nameMatches) {
    hs = DISPLAY_NAME_HS;
    evidence.push("tên hiển thị trùng tên học sinh");
  }
  if (childMessages > 0) {
    const w = childMessages >= 2 ? CHILD_MANY_CUES : CHILD_WEAK;
    if (w > hs) hs = w;
    evidence.push(`xưng "con" với cô (${childMessages} tin)`);
  }
  if (parentMessages > 0) {
    ph = parentMessages >= 3 ? PARENT_MANY_CUES : PARENT_ONE_CUE;
    evidence.push(`nhắc đến học sinh ở ngôi thứ ba (${parentMessages} tin)`);
  }
  if ((member.homeworkPhotos ?? 0) > 0 && hs > 0) {
    hs = Math.min(1, hs + PHOTO_BONUS);
    evidence.push("gửi ảnh bài tập");
  }

  const note = evidence.join("; ");
  if (hs >= ROLE_MIN_CONFIDENCE && ph >= ROLE_MIN_CONFIDENCE && Math.abs(hs - ph) < CLOSE) return { role: "unknown", confidence: Math.max(hs, ph), evidence: `bằng chứng mâu thuẫn: ${note}` };
  if (hs >= ph && hs >= ROLE_MIN_CONFIDENCE) return { role: "hs", confidence: hs, evidence: note };
  if (ph > hs && ph >= ROLE_MIN_CONFIDENCE) return { role: "ph", confidence: ph, evidence: note };
  return { role: "unknown", confidence: Math.max(hs, ph), evidence: note === "" ? "chưa đủ bằng chứng" : note };
}
