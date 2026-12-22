
import type { RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

export const riskFlagsIntents: RuleIntent[] = [
  {
    // "Lớp chị có bạn nào đáng lo không?", "bạn nào đuối nhất khối B2?", "các bạn đang theo dõi lớp B2.2".
    action: "flags.list",
    feature: FEATURE_ID,
    label: { vi: "Học viên đang theo dõi", en: "Students to watch" },
    example: { vi: "lớp B2.2 có bạn nào đáng lo không", en: "flagged students in B2.2" },
    command: (a) =>
      a.classId !== undefined
        ? { vi: `lớp ${str(a.classId)} có bạn nào đáng lo không`, en: `flagged students in ${str(a.classId)}` }
        : a.level !== undefined
          ? { vi: `học viên đang theo dõi khối ${str(a.level)}`, en: `flagged students in ${str(a.level)}` }
          : { vi: "học viên đang theo dõi", en: "flagged students" },
  },
  {
    // "Minh dạo này thế nào?", "how is Minh doing?"
    action: "student.overview",
    feature: FEATURE_ID,
    label: { vi: "Tình hình một học viên", en: "How a student is doing" },
    example: { vi: "<tên> dạo này thế nào", en: "how is <name> doing" },
    command: (a) => ({ vi: `${str(a.student)} dạo này thế nào`, en: `how is ${str(a.student)} doing` }),
  },
  {
    // "Chị nhắc Minh rồi", "đã nhắc bạn An rồi": read back before the flag changes.
    action: "flag.reminded",
    feature: FEATURE_ID,
    label: { vi: "Báo đã nhắc học viên", en: "Say a student was reminded" },
    example: { vi: "đã nhắc <tên> rồi", en: "I reminded <name>" },
    command: (a) => ({ vi: `đã nhắc ${str(a.student)} rồi`, en: `I reminded ${str(a.student)}` }),
  },
  {
    // "Minh ổn rồi, bỏ theo dõi", "bỏ theo dõi Minh": read back before the flags close.
    action: "flag.close",
    feature: FEATURE_ID,
    label: { vi: "Bỏ theo dõi học viên", en: "Stop watching a student" },
    example: { vi: "bỏ theo dõi <tên>", en: "stop watching <name>" },
    command: (a) => ({ vi: `bỏ theo dõi ${str(a.student)}`, en: `stop watching ${str(a.student)}` }),
  },
];
