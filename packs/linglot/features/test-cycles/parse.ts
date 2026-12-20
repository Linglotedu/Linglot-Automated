import { foldVi } from "@linglot/core";
import type { ExamKind } from "../../src/domain/exams.js";

/**
 * What a teacher's answer about an exam says. `clear`: the words are about an exam by themselves ("thi luôn em", "dời sang buổi
 * 14"); without it they mean something only as an answer to Vinh's question ("buổi 14", "chưa biết").
 */
export type ExamAnswer = { kind?: ExamKind; clear: boolean; says: ExamSays };
export type ExamSays =
  | { what: "keep" }
  /** "ok", "đúng rồi ạ": an answer only to "giữ lịch này ạ?". */
  | { what: "yes" }
  | { what: "unknown" }
  | { what: "session"; n: number }
  | { what: "date"; d: number; m: number }
  /** The week after this one (1), the one after that (2), this one (0), counted from the day it is said. `moved`: "dời sang". */
  | { what: "week"; ahead: number; moved: boolean }
  /** "dời lại 1 tuần": counted from the date that was asked about. */
  | { what: "later"; weeks: number }
  | { what: "move" }
  | { what: "paper" };

const HEAD = new Set(["da", "vang", "a", "em", "vinh", "oi", "co", "thay", "chi", "anh", "u", "uh", "uhm", "um", "ok", "oke", "okay", "dung", "roi", "chuan", "dong", "y", "de", "thi"]);
const YES = /\b(?:vang|dung|ok|oke|okay|chuan|dong y|u|uh|uhm|um)\b/u;
const TAIL = /(?:\s+(?:a|nhe|nha|nhi|em|vinh|oi|day|do|ban|luon a))+$/u;
const MOVE = String.raw`(?:doi|lui|chuyen|hoan)`;
const TO = String.raw`(?:\s+(?:lai|lich))?(?:\s+(?:sang|qua|den|vao|toi|o))?`;
const WEEKS: Record<string, number> = { mot: 1, hai: 2, ba: 3 };

/** Reads the rest once the class and the exam's name are out of it. `named`: the message names the exam or the class's exam. */
function says(t: string, named: boolean): Omit<ExamAnswer, "kind"> | undefined {
  const lead = new RegExp(String.raw`^(?:(${MOVE})${TO}|thi|de|giu|hoc)?(?:\s+thi)?(?:\s+(?:vao|o))?\s*`, "u");
  const m = lead.exec(t);
  const moved = m?.[1] !== undefined;
  const clear = named || moved || /\bthi\b/u.test(t);
  const rest = t.slice(m?.[0].length ?? 0).trim();

  if (/^(?:(?:lam|soan|ra|co|chuan bi)\s+)?(?:xong\s+)?de(?:\s+thi)?(?:\s+(?:da|lam|soan|co|ra|chuan bi))*\s*(?:xong|san sang|roi|xong roi|co roi)$/u.test(t) || /^(?:da\s+)?(?:lam|soan|ra|co|chuan bi)\s+(?:xong\s+)?de(?:\s+thi)?(?:\s+(?:xong|roi|xong roi))$/u.test(t) || /^(?:da\s+)?(?:lam|soan|chuan bi)\s+xong\s+de(?:\s+thi)?(?:\s+roi)?$/u.test(t)) {
    return { clear: true, says: { what: "paper" } };
  }
  if (/^(?:(?:da\s+)?(?:lam|soan|chuan bi)\s+)?xong(?:\s+roi)?$/u.test(t) || /^(?:co|san sang)\s+roi$/u.test(t)) return { clear: false, says: { what: "paper" } };
  if (/^(?:(?:minh|co|thay|lop)\s+)?(?:(?:van\s+)?(?:thi|giu|de)\s+)?(?:van\s+)?(?:luon|dung lich|nguyen lich|nguyen|lich (?:nay|cu|do)|nhu (?:ke hoach|lich|cu|vay|the))(?:\s+(?:do|luon))?$/u.test(t) || /^khong\s+(?:doi|lui)(?:\s+(?:dau|lich))?$/u.test(t) || /^cu\s+(?:the|vay)(?:\s+di)?$/u.test(t)) {
    return { clear: /\b(?:thi|lich|doi)\b/u.test(t), says: { what: "keep" } };
  }
  if (/^(?:(?:van\s+|co\s+)?chua\s+(?:biet|chot|ro|quyet|chac|tinh)(?:\s+(?:duoc|nua|lich|khi nao|the nao))*|de\s+(?:co\s+|thay\s+|minh\s+)?(?:xem|tinh)(?:\s+(?:da|sau|lai|lich|them))*|tinh\s+sau)$/u.test(t)) return { clear: named, says: { what: "unknown" } };
  let x = /^buoi\s*(?:hoc\s*)?(\d{1,3})$/u.exec(rest);
  if (x) return { clear, says: { what: "session", n: Number(x[1]) } };
  x = /^(?:(?:vao\s+)?(?:ngay|hom|thu\s+[2-7]|chu nhat|cn)\s+)*(?:ngay\s+)?(\d{1,2})\s*[/.-]\s*(\d{1,2})$/u.exec(rest);
  if (x) return { clear, says: { what: "date", d: Number(x[1]), m: Number(x[2]) } };
  x = /^(?:(\d)|(mot|hai|ba))\s+tuan(?:\s+nua)?$/u.exec(rest);
  if (x && moved) return { clear, says: { what: "later", weeks: x[1] !== undefined ? Number(x[1]) : (WEEKS[x[2] as string] as number) } };
  x = /^tuan\s+(nay|sau nua|sau|toi)(?:\s+(?:thi|thi luon|luon))?$/u.exec(rest);
  if (x) return { clear: clear || /\bthi\b/u.test(rest), says: { what: "week", ahead: x[1] === "nay" ? 0 : x[1] === "sau nua" ? 2 : 1, moved } };
  if (moved && (rest === "" || rest === "di")) return { clear, says: { what: "move" } };
  return undefined;
}

/** Reads a whole message; undefined when it is about anything else. Strict: every word has to fit, so talk is never taken for an answer. */
export function parseExamAnswer(text: string): ExamAnswer | undefined {
  let t = foldVi(text).replace(/[.,!?;:"“”()]+(?=\s|$)/gu, " ").replace(/["“”()]/gu, " ").replace(/\s+/gu, " ").trim();
  if (t === "" || t.length > 120) return undefined;
  const whole = t;
  t = t.replace(/\b(?:lop\s+)?(?:[abc][12]\.\d+|ie\s?\d+)\b/u, " ");
  let kind: ExamKind | undefined;
  t = t.replace(/\b(?:(?:thi|kiem tra|bai|lich)\s+)*(giua|cuoi)\s+(?:ky|ki|khoa)\b|\b(?:(mid-?\s?term)|(final))(?:\s+(?:test|exam))?\b/u, (_x, vi: string | undefined, mid: string | undefined) => {
    kind = vi === "giua" || mid !== undefined ? "midterm" : "final";
    return " ";
  });
  t = ` ${t} `.replace(/\s+/gu, " ").trim();
  for (let before = ""; before !== t; ) {
    before = t;
    t = t.replace(TAIL, "").trim();
  }
  // Courtesy words come off the front one at a time, and the first reading that makes sense counts.
  const words = t.split(" ").filter((w) => w !== "");
  const named = kind !== undefined;
  for (let i = 0; i <= words.length; i++) {
    const r = says(words.slice(i).join(" "), named);
    if (r) return { ...r, ...(kind !== undefined ? { kind } : {}) };
    if (i < words.length && !HEAD.has(words[i] as string)) return undefined;
  }
  return YES.test(whole) ? { clear: false, says: { what: "yes" }, ...(kind !== undefined ? { kind } : {}) } : undefined;
}
