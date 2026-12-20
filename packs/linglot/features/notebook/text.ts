import { foldVi, type Bi } from "@linglot/core";

/** Pure text helpers of the notebook: telling two wishes apart, taking names out, and what may not be changed or kept. */

const FILLER = new Set(
  ("a ah oi da vang em anh chi co thay ban minh vinh nhe nha voi giup cho la thi ma va cua o the nay kia do di roi duoc khong ko chua " +
    "co cac nhung mot cai viec lam xin muon can phai cung se dang da neu khi tu gio luon the please you your the a an to for of and is it can i me my vinh").split(" "),
);

/** The words of a text that carry its meaning, folded. */
export const contentWords = (text: string): string[] => [...new Set(foldVi(text).split(/[^\p{L}\p{N}.:]+/u).filter((w) => w !== "" && !FILLER.has(w)))];

/** How much two texts say the same, 0 to 1 (shared words over all words). */
export function likeness(a: string, b: string): number {
  const x = contentWords(a);
  const y = new Set(contentWords(b));
  if (x.length === 0 || y.size === 0) return foldVi(a).trim() === foldVi(b).trim() ? 1 : 0;
  return (2 * x.filter((w) => y.has(w)).length) / (x.length + y.size);
}
/** From here two wishes are one entry. */
export const SAME = 0.65;

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const HONORIFIC = "(?:cô|thầy|anh|chị|em|bạn|bé|con|cháu|mẹ|bố|ba|phụ huynh|học sinh|học viên|gv|ta|teacher|student|parent|mr|mrs|ms)";
const NAME = "\\p{Lu}[\\p{L}\\p{M}]*(?:\\s+\\p{Lu}[\\p{L}\\p{M}]*)*";

/**
 * The text without anything that points at a person or a place: links, mail addresses, long numbers (Zalo ids, phones),
 * codes (#H3), class codes (only the level stays), the names given and any name after a form of address. Over-cautious on
 * purpose: a plain word lost is better than a name kept.
 */
export function scrub(text: string, names: readonly string[]): string {
  let t = text.normalize("NFC");
  t = t.replace(/\b(?:https?:\/\/|www\.)\S+/giu, "[link]").replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:us|com|vn|net|org|io)\/\S*/giu, "[link]");
  t = t.replace(/\S+@\S+\.\S+/gu, "[email]").replace(/\{\{\w+\}\}/gu, "em");
  t = t.replace(/(?<![\p{L}\p{N}])([ABC][12])\.\d+/giu, "[lớp $1]").replace(/(?<![\p{L}\p{N}])IE\s?\d+/giu, "[lớp IELTS]");
  t = t.replace(/#[A-Z]\w*/gu, "[mã]").replace(/\+?\d[\d .-]{6,}\d/gu, "[số]").replace(/(?<!\p{L})[\p{L}_-]*\d{6,}[\p{L}\d_-]*/gu, "[số]");
  const full = [...new Set(names.map((n) => n.normalize("NFC").trim()).filter((n) => n.length >= 2 && foldVi(n) !== "vinh"))].sort((a, b) => b.length - a.length);
  for (const n of full) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])@?${esc(n)}(?![\\p{L}\\p{N}])`, "giu"), "[tên]");
  // The given name alone ("Hiền" of "Phạm Minh Hiền"): capitalised, or after a form of address however it is written.
  for (const g of new Set(full.map((n) => n.split(/\s+/u).at(-1) as string))) {
    if (g.length < 2 || foldVi(g) === "vinh") continue;
    const cap = g.charAt(0).toLocaleUpperCase("vi") + g.slice(1);
    t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc(cap)}(?![\\p{L}\\p{N}])`, "gu"), "[tên]");
    t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])(${HONORIFIC})\\s+${esc(g)}(?![\\p{L}\\p{N}])`, "giu"), "$1 [tên]");
  }
  t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])(${HONORIFIC}|${HONORIFIC.toUpperCase()})\\s+(?!Vinh(?!\\p{L}))${NAME}`, "gu"), "$1 [tên]");
  t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])(Cô|Thầy|Anh|Chị|Em|Bạn|Mẹ|Bố|Gv|GV)\\s+(?!Vinh(?!\\p{L}))${NAME}`, "gu"), "$1 [tên]");
  return t.replace(/(?:\[tên\]\s*){2,}/gu, "[tên] ").trim();
}

/** Who may change what this way cannot: told to the person who asked. */
export type Forbidden = { topic: string; who: Bi };
const PAGE: Bi = { vi: "ban quản lý đổi trên Bảng điều khiển", en: "the management changes it on the dashboard" };
const BUILDER: Bi = { vi: "Trí đổi", en: "Tri changes it" };

/** Costs money, takes a safety away, or gives rights: never changed by talking to Vinh, whoever asks (folded text). */
const FORBIDDEN: { topic: string; re: RegExp; who: Bi }[] = [
  { topic: "budget", re: /\b(?:ngan sach|chi phi ai|tien ai|han muc (?:tien|ai)|budget|monthly cap)\b/u, who: BUILDER },
  { topic: "keys", re: /\b(?:api|khoa api|ma khoa|mat khau|password|token)\b/u, who: BUILDER },
  { topic: "roles", re: /\b(?:cap quyen|phan quyen|quyen (?:quan ly|quan tri|admin)|vai tro|lam (?:quan ly|quan tri|admin|bql)|make \w+ (?:an? )?(?:admin|manager)|grant)\b/u, who: PAGE },
  { topic: "approvals", re: /\b(?:(?:khoi|khong can|bo|dung|tu|ko can|khong phai) (?:\S+ ){0,3}(?:duyet|xin phep|hoi lai|xac nhan)|without (?:asking|approval)|no approval|skip (?:the )?approval)\b/u, who: PAGE },
  { topic: "trial", re: /\b(?:giai doan thu|che do thu|che do (?:nhap|tu dong)|nhom thu(?: nghiem)?|trial|test mode|shadow|auto mode)\b/u, who: PAGE },
  { topic: "stop-sending", re: /\b(?:ngung gui|tiep tuc gui|gioi han gui|stop sending|resume sending|send limit)\b/u, who: { vi: "ban quản lý gõ “dừng gửi” hoặc “tiếp tục gửi” trong nhóm vận hành", en: "the management types “stop sending” or “resume sending” in the operations group" } },
  { topic: "quiet-hours", re: /\b(?:gio im lang|gio yen tinh|(?:nhan|gui|nhac) (?:\S+ ){0,4}(?:ban dem|nua dem|sau 23h|24\/7)|quiet hours?|at night)\b/u, who: PAGE },
];

/** What a request may not change this way, or undefined when it may be looked at. */
export function forbiddenIn(text: string): Forbidden | undefined {
  const t = foldVi(text);
  // "dừng gửi" stops everything; "đừng gửi bài cho An" folds to the same letters and is an ordinary request.
  const stop = /(?<!\p{L})dừng gửi(?!\p{L})/iu.test(text.normalize("NFC"));
  const hit = FORBIDDEN.find((f) => f.re.test(t) || (stop && f.topic === "stop-sending"));
  return hit === undefined ? undefined : { topic: hit.topic, who: hit.who };
}

/** Money, health details, family matters and opinions about a child are never remembered about a person. Read with its accents ("yếu" is not "yêu"). */
const PRIVATE = new RegExp(
  "(?<!\\p{L})(?:học phí|nợ|tiền|lương|bệnh|thuốc|bác sĩ|phẫu thuật|trầm cảm|tự kỷ|rối loạn|ly hôn|ly dị|ly thân|cãi nhau|hoàn cảnh|khó khăn|lười|kém|dốt|hư|láo|chậm hiểu|ngu|tệ|yếu|" +
    "hoc phi|benh vien|bac si|tram cam|ly hon|ly di|luoi|money|debts?|fees?|illness|disease|medicine|divorced?|lazy|stupid|weak)(?!\\p{L})",
  "iu",
);
export const isPrivate = (text: string): boolean => PRIVATE.test(text.normalize("NFC"));
