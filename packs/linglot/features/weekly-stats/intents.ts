import { randomUUID } from "node:crypto";
import type { RuleIntent } from "@linglot/core";
import { STAT_NAMES, type StatKind } from "../../src/domain/stats-table.js";
import { classOf, CLS, cutNamed, KIND, kindOf } from "./edits.js";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

const CLASS = String.raw`(?<cls>${CLS})`;
const cls = (m: RegExpMatchArray): string => classOf(m.groups?.cls ?? "");

export const weeklyStatsIntents: RuleIntent[] = [
  {
    // "sửa TAK12 của An lớp B2.2 thành Tốt", "sửa workbook Minh lớp B2.2 thành 9.5".
    action: "stats.correct",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*sua\s+(?:diem\s+|cot\s+)?${KIND}\s+(?:cua\s+)?(?:ban\s+|em\s+)?(?<student>.+?)\s+lop\s+${CLASS}\s+(?:thanh|la|=)\s+(?<value>.+?)[\s.!]*$`),
      new RegExp(String.raw`^\s*(?:correct|change|set)\s+(?<student>.+?)'s\s+${KIND}(?:\s+score)?\s+in\s+(?:class\s+)?${CLASS}\s+to\s+(?<value>.+?)[\s.!]*$`),
    ],
    args: (m, original) => ({ classId: cls(m), kind: kindOf(m.groups?.kind ?? ""), student: cutNamed(m, original, "student"), value: cutNamed(m, original, "value"), nonce: randomUUID() }),
    label: { vi: "Sửa bảng thống kê đang chờ duyệt", en: "Correct the stats waiting for approval" },
    example: { vi: "sửa <bài> của <tên> lớp <lớp> thành <điểm hoặc mức>", en: "change <name>'s <homework> in <class> to <score or level>" },
    triggers: ["sua thong ke", "correct stats"],
    command: (a) => {
      const k = STAT_NAMES[str(a.kind) as StatKind] as { vi: string; en: string } | undefined;
      return {
        vi: `sửa ${k?.vi ?? "bài"} của ${str(a.student)} lớp ${str(a.classId)} thành ${str(a.value)}`,
        en: `change ${str(a.student)}'s ${k?.en ?? "homework"} in ${str(a.classId)} to ${str(a.value)}`,
      };
    },
  },
  {
    // "thống kê B2.2 đăng rồi", "đã đăng thống kê lớp B2.2 rồi ạ".
    action: "stats.seen",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:(?:co|thay|em|chi|anh)\s+)?(?:da\s+)?(?:dang\s+)?thong ke(?:\s+tuan)?\s+(?:lop\s+)?${CLASS}\s+(?:da\s+)?(?:dang\s+)?(?:xong\s+)?roi(?:\s+(?:nhe|a|em|nha))*[\s.!]*$`),
      new RegExp(String.raw`^\s*(?:the\s+)?${CLASS}\s+stats\s+(?:are|were|have been)\s+(?:already\s+)?posted[\s.!]*$`),
    ],
    args: (m) => ({ classId: cls(m), nonce: randomUUID() }),
    label: { vi: "Báo thống kê tuần của lớp đã đăng rồi", en: "Say that a class's weekly stats are posted" },
    example: { vi: "thống kê <lớp> đăng rồi", en: "the <class> stats are posted" },
    triggers: ["thong ke dang roi", "stats are posted"],
    command: (a) => ({ vi: `thống kê ${str(a.classId)} đăng rồi`, en: `the ${str(a.classId)} stats are posted` }),
  },
  {
    // "thống kê B2.2 đăng chưa", "thống kê tuần này duyệt chưa".
    action: "stats.status",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*thong ke(?:\s+bai tap)?(?:\s+(?:lop\s+)?${CLASS})?(?:\s+tuan nay)?\s+(?:da\s+)?(?:dang|duyet)\s+chua[\s.?!]*$`),
      new RegExp(String.raw`^\s*(?:were|are|have)\s+(?:the\s+)?(?:${CLASS}\s+)?stats\s+(?:been\s+)?(?:posted|approved)(?:\s+yet)?[\s.?!]*$`),
    ],
    args: (m) => ({ ...(m.groups?.cls !== undefined ? { classId: cls(m) } : {}), nonce: randomUUID() }),
    guess: () => ({ nonce: randomUUID() }),
    label: { vi: "Thống kê tuần đã duyệt, đã đăng chưa", en: "Whether the weekly stats were approved and posted" },
    example: { vi: "thống kê <lớp> đăng chưa", en: "were the <class> stats posted" },
    triggers: ["thong ke dang chua", "stats posted"],
    command: (a) => (a.classId === undefined ? { vi: "thống kê đăng chưa", en: "were the stats posted" } : { vi: `thống kê ${str(a.classId)} đăng chưa`, en: `were the ${str(a.classId)} stats posted` }),
  },
];
