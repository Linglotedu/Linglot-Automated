import { randomUUID } from "node:crypto";
import { cutOriginal, type RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const END = String.raw`(?:\s+(?:vay|the|a|nhi|nhe|vinh))*[\s?.!]*$`;
const PERIOD = String.raw`(?<period>tuan nay|tuan truoc|tuan qua|thang nay|thang truoc|thang qua|thang\s+(?<month>\d{1,2}))`;
const PERIOD_EN = String.raw`(?<period>this week|last week|this month|last month|(?:in\s+)?month\s+(?<month>\d{1,2}))`;
const KIND = String.raw`(?<kind>bao cao|link zoom|zoom|ke hoach|thong ke|cham bai|duyet bai|cham tay|hop)`;
const KIND_EN = String.raw`(?<kind>reports?|zoom links?|zoom|plans?|stats|grading|hand-?graded|meetings?)`;
/** Numbers of a list: "1", "1, 3", "1 va 3", "1 and 3". */
const NUMS = String.raw`\d{1,2}(?:(?:\s*,\s*|\s+va\s+|\s+and\s+)\d{1,2})*`;
const WHY = String.raw`(?:\s+(?:vi|do|boi vi|because|as)\s+(.+?))?`;
/** A person's name on folded text, without the title (one to four words). */
const NAME = String.raw`([a-z]+(?:\s+[a-z]+){0,3}?)`;
const TITLE = String.raw`(?:(?:co|thay|anh|chi|ban)\s+)?`;
const DATE = String.raw`(\d{1,2}\s*[/.]\s*\d{1,2})`;

const PERIOD_OF: Record<string, string> = {
  "tuan nay": "week",
  "tuan truoc": "last-week",
  "tuan qua": "last-week",
  "thang nay": "month",
  "thang truoc": "last-month",
  "thang qua": "last-month",
  "this week": "week",
  "last week": "last-week",
  "this month": "month",
  "last month": "last-month",
};
const KIND_OF: [RegExp, string][] = [
  [/zoom/u, "zoom-link-late"],
  [/bao cao|report/u, "report-late"],
  [/ke hoach|plan/u, "plan-late"],
  [/thong ke|stats/u, "stats-late"],
  [/cham bai|duyet bai|grading/u, "grading-late"],
  [/cham tay|hand/u, "rotation-missed"],
  [/hop|meeting/u, "meeting"],
];

/** The period, the month and the kind a pattern read, as the action's arguments. */
function whenArgs(m: RegExpMatchArray): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const p = m.groups?.period?.replace(/^in\s+/u, "");
  if (m.groups?.month !== undefined) out.month = Number(m.groups.month);
  else if (p !== undefined && PERIOD_OF[p] !== undefined) out.period = PERIOD_OF[p];
  const kind = m.groups?.kind;
  if (kind !== undefined) {
    const k = KIND_OF.find(([re]) => re.test(kind))?.[1];
    if (k !== undefined) out.kind = k;
  }
  return out;
}

const numbersOf = (s: string | undefined): number[] => (s === undefined ? [] : (s.match(/\d+/gu) ?? []).map(Number));
const reasonOf = (m: RegExpMatchArray, original: string, group: number): string => (m[group] === undefined ? "" : cutOriginal(m, original, group));

export const lapsesLedgerIntents: RuleIntent[] = [
  {
    // "Tổng kết việc trễ tuần trước", "tóm tắt lỗi tuần 7/12", "lapse summary last week".
    action: "lapses.week",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:tong ket|tom tat)\s+(?:cac\s+)?(?:loi|viec tre|vi pham|viec chua lam dung quy che)(?:\s+(?:cua\s+)?(?:tuan\s+)?(?<when>tuan truoc|tuan nay|tuan qua|\d{1,2}\s*[/.]\s*\d{1,2}))?${END}`),
      new RegExp(String.raw`^\s*lapses?\s+summary(?:\s+(?:for\s+)?(?<when>last week|this week))?${END}`),
    ],
    args: (m) => ({ ...(m.groups?.when !== undefined ? { when: m.groups.when } : {}), nonce: randomUUID() }),
    label: { vi: "Tóm tắt việc chưa làm đúng quy chế của một tuần", en: "Lapse summary of a week" },
    example: { vi: "tổng kết việc trễ tuần trước", en: "lapse summary last week" },
    triggers: ["tong ket viec tre", "lapse summary"],
    guess: () => ({ nonce: randomUUID() }),
    command: (a) => ({ vi: `tổng kết việc trễ${a.when !== undefined ? ` ${str(a.when)}` : " tuần trước"}`, en: `lapse summary${a.when !== undefined ? ` ${str(a.when)}` : " last week"}` }),
  },
  {
    // "Tháng này GV nào trễ báo cáo nhiều?", "danh sách lỗi tháng 11", "việc trễ link Zoom tuần này".
    action: "lapses.list",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*${PERIOD}\s+(?:gv|giao vien|ta|tro giang|ai|nguoi nao)(?:\s+nao)?\s+tre(?:\s+${KIND})?\s+nhieu(?:\s+nhat)?${END}`),
      new RegExp(String.raw`^\s*(?:gv|giao vien|ta|tro giang|ai|nguoi nao)(?:\s+nao)?\s+tre(?:\s+${KIND})?\s+nhieu(?:\s+nhat)?(?:\s+${PERIOD})?${END}`),
      new RegExp(String.raw`^\s*(?:danh sach\s+)?(?:cac\s+)?(?:loi|viec tre|vi pham|viec chua lam dung quy che)(?:\s+(?:cua\s+)?(?:tre\s+)?${KIND})?(?:\s+(?:trong\s+)?${PERIOD})?${END}`),
      new RegExp(String.raw`^\s*(?:who\s+(?:was\s+)?late(?:\s+with\s+${KIND_EN})?\s+(?:the\s+)?most|lapses)(?:\s+${PERIOD_EN})?${END}`),
    ],
    args: (m) => ({ ...whenArgs(m), ...(/nhieu|most/u.test(m[0]) ? { rank: true } : {}), nonce: randomUUID() }),
    label: { vi: "Việc chưa làm đúng quy chế", en: "Lapses" },
    example: { vi: "tháng này GV nào trễ báo cáo nhiều", en: "who was late the most this month" },
    triggers: ["gv nao tre nhieu", "danh sach loi", "lapses"],
    guess: () => ({ nonce: randomUUID() }),
    command: (a) => ({
      vi: `${a.rank === true ? "GV nào trễ nhiều" : "danh sách lỗi"}${a.month !== undefined ? ` tháng ${str(a.month)}` : a.period === "week" ? " tuần này" : a.period === "last-month" ? " tháng trước" : " tháng này"}`,
      en: `${a.rank === true ? "who was late the most" : "lapses"}${a.month !== undefined ? ` in month ${str(a.month)}` : a.period === "week" ? " this week" : a.period === "last-month" ? " last month" : " this month"}`,
    }),
  },
  {
    // "Xác nhận 1, 3; bỏ 2 vì mất điện" (one read-back for all), "xác nhận 1, 3", "xác nhận cô Lan 22/12".
    action: "lapse.confirm",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:xac nhan|confirm)\s+(${NUMS})\s*[;,.]\s*(?:bo|huy|dismiss)\s+(${NUMS})${WHY}${END}`),
      new RegExp(String.raw`^\s*(?:xac nhan|confirm)\s+(?:viec\s+)?(${NUMS})${WHY}${END}`),
      new RegExp(String.raw`^\s*(?:xac nhan|confirm)\s+(?:viec\s+cua\s+)?${TITLE}${NAME}\s+(?:ngay\s+)?${DATE}${WHY}${END}`),
    ],
    args: (m, original) => {
      const base = { nonce: randomUUID() };
      // By person and date: group 1 is a name (letters), 2 the date, 3 the reason.
      if (!/^\d/u.test(m[1] ?? "")) {
        const why = reasonOf(m, original, 3);
        return { person: cutOriginal(m, original, 1), date: (m[2] ?? "").replace(/\s+/gu, ""), ...(why !== "" ? { reason: why } : {}), ...base };
      }
      // The combined message names two lists of numbers; the reason belongs to the dismissed ones.
      if (/[;,.]\s*(?:bo|huy|dismiss)\s+\d/u.test(m[0])) {
        const why = reasonOf(m, original, 3);
        return { numbers: numbersOf(m[1]), dismissNumbers: numbersOf(m[2]), ...(why !== "" ? { dismissReason: why } : {}), ...base };
      }
      const why = reasonOf(m, original, 2);
      return { numbers: numbersOf(m[1]), ...(why !== "" ? { reason: why } : {}), ...base };
    },
    label: { vi: "Xác nhận việc chưa làm đúng quy chế", en: "Confirm lapses" },
    example: { vi: "xác nhận 1, 3; bỏ 2 vì mất điện", en: "confirm 1, 3; dismiss 2 because of a power cut" },
    triggers: ["xac nhan", "confirm"],
    command: (a) => {
      const yes = Array.isArray(a.numbers) ? (a.numbers as number[]).join(", ") : "";
      const no = Array.isArray(a.dismissNumbers) ? (a.dismissNumbers as number[]).join(", ") : "";
      if (a.person !== undefined) return { vi: `xác nhận ${str(a.person)} ${str(a.date)}`, en: `confirm ${str(a.person)} ${str(a.date)}` };
      const whyVi = a.dismissReason !== undefined ? ` vì ${str(a.dismissReason)}` : "";
      const whyEn = a.dismissReason !== undefined ? ` because ${str(a.dismissReason)}` : "";
      return { vi: `xác nhận ${yes}${no !== "" ? `; bỏ ${no}${whyVi}` : ""}`, en: `confirm ${yes}${no !== "" ? `; dismiss ${no}${whyEn}` : ""}` };
    },
  },
  {
    // "Bỏ 2 vì mất điện", "bỏ cô Lan 22/12 vì ốm".
    action: "lapse.dismiss",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:bo|huy|dismiss)\s+(?:viec\s+)?(${NUMS})${WHY}${END}`),
      new RegExp(String.raw`^\s*(?:bo|huy|dismiss)\s+(?:viec\s+cua\s+)?${TITLE}${NAME}\s+(?:ngay\s+)?${DATE}${WHY}${END}`),
    ],
    args: (m, original) => {
      const base = { nonce: randomUUID() };
      if (!/^\d/u.test(m[1] ?? "")) {
        const why = reasonOf(m, original, 3);
        return { person: cutOriginal(m, original, 1), date: (m[2] ?? "").replace(/\s+/gu, ""), ...(why !== "" ? { reason: why } : {}), ...base };
      }
      const why = reasonOf(m, original, 2);
      return { numbers: numbersOf(m[1]), ...(why !== "" ? { reason: why } : {}), ...base };
    },
    label: { vi: "Bỏ việc chưa làm đúng quy chế", en: "Dismiss lapses" },
    example: { vi: "bỏ 2 vì mất điện", en: "dismiss 2 because of a power cut" },
    triggers: ["bo viec", "dismiss"],
    command: (a) => {
      if (a.person !== undefined) return { vi: `bỏ ${str(a.person)} ${str(a.date)}${a.reason !== undefined ? ` vì ${str(a.reason)}` : ""}`, en: `dismiss ${str(a.person)} ${str(a.date)}${a.reason !== undefined ? ` because ${str(a.reason)}` : ""}` };
      const no = Array.isArray(a.numbers) ? (a.numbers as number[]).join(", ") : "";
      return { vi: `bỏ ${no}${a.reason !== undefined ? ` vì ${str(a.reason)}` : ""}`, en: `dismiss ${no}${a.reason !== undefined ? ` because ${str(a.reason)}` : ""}` };
    },
  },
];
