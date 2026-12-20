import { randomUUID } from "node:crypto";
import { type RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const END = String.raw`(?:\s+(?:vay|the|a|nhi|nhe|vinh|di|giup))*[\s?.!]*$`;
const MONTH = String.raw`(?<m>1[0-2]|0?[1-9])`;
const YEAR = String.raw`(?:\s*(?:nam|/)\s*(?<y>20\d{2}))?`;
const EN_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const EN_MONTH = String.raw`(?<mon>${EN_MONTHS.map((n) => (n === "may" ? n : `${n.slice(0, 3)}(?:${n.slice(3)})?`)).join("|")})`;

const monthNumber = (word: string): number => EN_MONTHS.findIndex((n) => n.startsWith(word.slice(0, 3))) + 1;

export const monthlyReportIntents: RuleIntent[] = [
  {
    // "Báo cáo tháng 11", "báo cáo tháng này đến hôm nay", "monthly report for November"
    action: "report.monthly",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:gui\s+)?bao cao\s+thang\s+${MONTH}${YEAR}${END}`),
      new RegExp(String.raw`^\s*(?:gui\s+)?bao cao\s+thang\s+(?<w>nay|truoc|vua roi|qua)(?:\s+den\s+(?:hom nay|gio|nay))?${END}`),
      new RegExp(String.raw`^\s*(?:the\s+)?(?:monthly\s+report|report\s+for)\s+(?:for\s+)?${EN_MONTH}(?:\s+(?<y>20\d{2}))?${END}`),
      new RegExp(String.raw`^\s*(?:the\s+)?(?:monthly\s+report|report\s+for)\s+(?:for\s+)?(?<w>this|last)\s+month(?:\s+so\s+far)?${END}`),
      new RegExp(String.raw`^\s*(?:the\s+)?monthly\s+report${END}`),
    ],
    args: (m) => {
      const g = m.groups ?? {};
      const month = g.m !== undefined ? Number(g.m) : g.mon !== undefined ? monthNumber(g.mon) : undefined;
      const which = g.w === "nay" || g.w === "this" ? "this" : g.w !== undefined ? "last" : undefined;
      return {
        ...(month !== undefined && month > 0 ? { month } : {}),
        ...(g.y !== undefined ? { year: Number(g.y) } : {}),
        ...(which !== undefined ? { which } : {}),
        nonce: randomUUID(),
      };
    },
    label: { vi: "Báo cáo tháng", en: "Monthly report" },
    example: { vi: "báo cáo tháng 11", en: "monthly report for November" },
    triggers: ["bao cao thang", "monthly report"],
    command: (a) =>
      typeof a.month === "number"
        ? { vi: `báo cáo tháng ${a.month}${typeof a.year === "number" ? ` năm ${a.year}` : ""}`, en: `monthly report for month ${a.month}${typeof a.year === "number" ? ` ${a.year}` : ""}` }
        : a.which === "this"
          ? { vi: "báo cáo tháng này đến hôm nay", en: "monthly report for this month so far" }
          : { vi: "báo cáo tháng trước", en: "monthly report for last month" },
  },
];
