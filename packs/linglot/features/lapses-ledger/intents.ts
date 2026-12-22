
import type { Bi, RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const numbers = (v: unknown): string => (Array.isArray(v) ? (v as number[]).join(", ") : "");
const because = (reason: unknown): Bi => (reason !== undefined ? { vi: ` vì ${str(reason)}`, en: ` because ${str(reason)}` } : { vi: "", en: "" });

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
    command: (a) => {
      const when: Bi =
        a.month !== undefined
          ? { vi: ` tháng ${str(a.month)}`, en: ` in month ${str(a.month)}` }
          : a.period === "week"
            ? { vi: " tuần này", en: " this week" }
            : a.period === "last-month"
              ? { vi: " tháng trước", en: " last month" }
              : { vi: " tháng này", en: " this month" };
      return { vi: `${a.rank === true ? "GV nào trễ nhiều" : "danh sách lỗi"}${when.vi}`, en: `${a.rank === true ? "who was late the most" : "lapses"}${when.en}` };
    },
  },
  {
    // "Xác nhận 1, 3; bỏ 2 vì mất điện" (one read-back for all), "xác nhận 1, 3", "xác nhận cô Lan 22/12".
    action: "lapse.confirm",
    feature: FEATURE_ID,
    label: { vi: "Xác nhận việc chưa làm đúng quy chế", en: "Confirm lapses" },
    example: { vi: "xác nhận 1, 3; bỏ 2 vì mất điện", en: "confirm 1, 3; dismiss 2 because of a power cut" },
    command: (a) => {
      if (a.person !== undefined) return { vi: `xác nhận ${str(a.person)} ${str(a.date)}`, en: `confirm ${str(a.person)} ${str(a.date)}` };
      const yes = numbers(a.numbers);
      const no = numbers(a.dismissNumbers);
      const why = because(a.dismissReason);
      return { vi: `xác nhận ${yes}${no !== "" ? `; bỏ ${no}${why.vi}` : ""}`, en: `confirm ${yes}${no !== "" ? `; dismiss ${no}${why.en}` : ""}` };
    },
  },
  {
    // "Bỏ 2 vì mất điện", "bỏ cô Lan 22/12 vì ốm".
    action: "lapse.dismiss",
    feature: FEATURE_ID,
    label: { vi: "Bỏ việc chưa làm đúng quy chế", en: "Dismiss lapses" },
    example: { vi: "bỏ 2 vì mất điện", en: "dismiss 2 because of a power cut" },
    command: (a) => {
      const what = a.person !== undefined ? `${str(a.person)} ${str(a.date)}` : numbers(a.numbers);
      const why = because(a.reason);
      return { vi: `bỏ ${what}${why.vi}`, en: `dismiss ${what}${why.en}` };
    },
  },
];
