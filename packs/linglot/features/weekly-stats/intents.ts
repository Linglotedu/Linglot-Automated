import { randomUUID } from "node:crypto";
import { cutOriginal, type RuleIntent } from "@linglot/core";
import { FEATURE_ID, KIND_NAMES, type StatKind } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** A class code on folded text, as a named group. */
const CLS = String.raw`(?<cls>[abc][12]\.\d+|ie\s?\d+)`;
const classOf = (m: RegExpMatchArray): string => (m.groups?.cls ?? "").toUpperCase().replace(/\s+/g, "");
/** A THỐNG KÊ column, folded. */
const KIND = String.raw`(?<kind>workbook|wb|(?:ta\s?)?k\s?12|shadowing|shadow|tom tat|summary|vo ghi|vo|notebook)`;
function kindOf(m: RegExpMatchArray): StatKind {
  const k = m.groups?.kind ?? "";
  if (/k\s?12/u.test(k)) return "k12";
  if (k.startsWith("shadow")) return "shadowing";
  if (k === "tom tat" || k === "summary") return "summary";
  if (k === "vo ghi" || k === "vo" || k === "notebook") return "notebook";
  return "workbook";
}

export const weeklyStatsIntents: RuleIntent[] = [
  {
    // "sửa K12 của An lớp B2.2 thành Hoàn thành", "sửa workbook Minh lớp B2.2 thành 9.5".
    action: "stats.correct",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*sua\s+(?:diem\s+|cot\s+)?${KIND}\s+(?:cua\s+)?(?:ban\s+|em\s+)?(?<student>.+?)\s+lop\s+${CLS}\s+(?:thanh|la|=)\s+(?<value>.+?)[\s.!]*$`),
      new RegExp(String.raw`^\s*(?:correct|change|set)\s+(?<student>.+?)'s\s+${KIND}(?:\s+score)?\s+in\s+(?:class\s+)?${CLS}\s+to\s+(?<value>.+?)[\s.!]*$`),
    ],
    args: (m, original) => ({ classId: classOf(m), kind: kindOf(m), student: cutNamed(m, original, "student"), value: cutNamed(m, original, "value"), nonce: randomUUID() }),
    label: { vi: "Sửa bảng thống kê đang chờ duyệt", en: "Correct the stats waiting for approval" },
    example: { vi: "sửa <bài> của <tên> lớp <lớp> thành <điểm hoặc mức>", en: "change <name>'s <homework> in <class> to <score or level>" },
    triggers: ["sua thong ke", "correct stats"],
    command: (a) => {
      const k = KIND_NAMES[str(a.kind) as StatKind] as { vi: string; en: string } | undefined;
      return {
        vi: `sửa ${k?.vi ?? "bài"} của ${str(a.student)} lớp ${str(a.classId)} thành ${str(a.value)}`,
        en: `change ${str(a.student)}'s ${k?.en ?? "homework"} in ${str(a.classId)} to ${str(a.value)}`,
      };
    },
  },
  {
    // "thống kê B2.2 đăng chưa", "thống kê tuần này duyệt chưa".
    action: "stats.status",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*thong ke(?:\s+bai tap)?(?:\s+(?:lop\s+)?${CLS})?(?:\s+tuan nay)?\s+(?:da\s+)?(?:dang|duyet)\s+chua[\s.?!]*$`),
      new RegExp(String.raw`^\s*(?:were|are|have)\s+(?:the\s+)?(?:${CLS}\s+)?stats\s+(?:been\s+)?(?:posted|approved)(?:\s+yet)?[\s.?!]*$`),
    ],
    args: (m) => ({ ...(m.groups?.cls !== undefined ? { classId: classOf(m) } : {}), nonce: randomUUID() }),
    guess: () => ({ nonce: randomUUID() }),
    label: { vi: "Thống kê tuần đã duyệt, đã đăng chưa", en: "Whether the weekly stats were approved and posted" },
    example: { vi: "thống kê <lớp> đăng chưa", en: "were the <class> stats posted" },
    triggers: ["thong ke dang chua", "stats posted"],
    command: (a) => (a.classId === undefined ? { vi: "thống kê đăng chưa", en: "were the stats posted" } : { vi: `thống kê ${str(a.classId)} đăng chưa`, en: `were the ${str(a.classId)} stats posted` }),
  },
];

/** The text of a named group, cut from the original words (diacritics kept); "" when the match carries no indices. */
function cutNamed(m: RegExpMatchArray, original: string, name: string): string {
  const idx = (m as RegExpMatchArray & { indices?: ([number, number] | undefined)[] & { groups?: Record<string, [number, number] | undefined> } }).indices;
  const span = idx?.groups?.[name];
  if (!idx || !span) return "";
  const i = idx.findIndex((s, k) => k > 0 && s !== undefined && s[0] === span[0] && s[1] === span[1]);
  return i > 0 ? cutOriginal(m, original, i) : "";
}
