
import type { RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

export const lapsesLedgerIntents: RuleIntent[] = [
  {
    // "Tổng kết việc trễ tuần trước", "tóm tắt lỗi tuần 7/12", "lapse summary last week".
    action: "lapses.week",
    feature: FEATURE_ID,
    label: { vi: "Tóm tắt việc chưa làm đúng quy chế của một tuần", en: "Lapse summary of a week" },
    example: { vi: "tổng kết việc trễ tuần trước", en: "lapse summary last week" },
    command: (a) => ({ vi: `tổng kết việc trễ${a.when !== undefined ? ` ${str(a.when)}` : " tuần trước"}`, en: `lapse summary${a.when !== undefined ? ` ${str(a.when)}` : " last week"}` }),
  },
  {
    // "Tháng này GV nào trễ báo cáo nhiều?", "danh sách lỗi tháng 11", "việc trễ link Zoom tuần này".
    action: "lapses.list",
    feature: FEATURE_ID,
    label: { vi: "Việc chưa làm đúng quy chế", en: "Lapses" },
    example: { vi: "tháng này GV nào trễ báo cáo nhiều", en: "who was late the most this month" },
    command: (a) => ({
      vi: `${a.rank === true ? "GV nào trễ nhiều" : "danh sách lỗi"}${a.month !== undefined ? ` tháng ${str(a.month)}` : a.period === "week" ? " tuần này" : a.period === "last-month" ? " tháng trước" : " tháng này"}`,
      en: `${a.rank === true ? "who was late the most" : "lapses"}${a.month !== undefined ? ` in month ${str(a.month)}` : a.period === "week" ? " this week" : a.period === "last-month" ? " last month" : " this month"}`,
    }),
  },
  {
    // "Xác nhận 1, 3; bỏ 2 vì mất điện" (one read-back for all), "xác nhận 1, 3", "xác nhận cô Lan 22/12".
    action: "lapse.confirm",
    feature: FEATURE_ID,
    label: { vi: "Xác nhận việc chưa làm đúng quy chế", en: "Confirm lapses" },
    example: { vi: "xác nhận 1, 3; bỏ 2 vì mất điện", en: "confirm 1, 3; dismiss 2 because of a power cut" },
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
    label: { vi: "Bỏ việc chưa làm đúng quy chế", en: "Dismiss lapses" },
    example: { vi: "bỏ 2 vì mất điện", en: "dismiss 2 because of a power cut" },
    command: (a) => {
      if (a.person !== undefined) return { vi: `bỏ ${str(a.person)} ${str(a.date)}${a.reason !== undefined ? ` vì ${str(a.reason)}` : ""}`, en: `dismiss ${str(a.person)} ${str(a.date)}${a.reason !== undefined ? ` because ${str(a.reason)}` : ""}` };
      const no = Array.isArray(a.numbers) ? (a.numbers as number[]).join(", ") : "";
      return { vi: `bỏ ${no}${a.reason !== undefined ? ` vì ${str(a.reason)}` : ""}`, en: `dismiss ${no}${a.reason !== undefined ? ` because ${str(a.reason)}` : ""}` };
    },
  },
];
