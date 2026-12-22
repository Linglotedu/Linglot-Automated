
import { type RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

export const monthlyReportIntents: RuleIntent[] = [
  {
    // "Báo cáo tháng 11", "báo cáo tháng này đến hôm nay", "monthly report for November"
    action: "report.monthly",
    feature: FEATURE_ID,
    label: { vi: "Báo cáo tháng", en: "Monthly report" },
    example: { vi: "báo cáo tháng 11", en: "monthly report for November" },
    command: (a) =>
      typeof a.month === "number"
        ? { vi: `báo cáo tháng ${a.month}${typeof a.year === "number" ? ` năm ${a.year}` : ""}`, en: `monthly report for month ${a.month}${typeof a.year === "number" ? ` ${a.year}` : ""}` }
        : a.which === "this"
          ? { vi: "báo cáo tháng này đến hôm nay", en: "monthly report for this month so far" }
          : { vi: "báo cáo tháng trước", en: "monthly report for last month" },
  },
];
