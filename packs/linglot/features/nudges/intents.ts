
import type { RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const KIND_WORDS: Record<string, { vi: string; en: string }> = {
  workbook: { vi: "Workbook", en: "Workbook" },
  k12: { vi: "K12", en: "K12" },
  shadowing: { vi: "Shadowing", en: "Shadowing" },
  summary: { vi: "bài viết", en: "writing" },
  notebook: { vi: "vở ghi", en: "notebook" },
  workbook_fix: { vi: "vở chữa Workbook", en: "Workbook corrections" },
  writing_fix: { vi: "vở chữa bài viết", en: "writing corrections" },
  supplementary: { vi: "bài bổ trợ", en: "supplementary work" },
};

export const nudgesIntents: RuleIntent[] = [
  {
    // "nhắc lớp B2.2 nộp bài", "nhắc B1.7 nộp K12 giúp chị": each student still missing work.
    action: "homework.remindClass",
    feature: FEATURE_ID,
    label: { vi: "Nhắc cả lớp nộp bài", en: "Remind a class to hand in homework" },
    example: { vi: "nhắc lớp <lớp> nộp bài", en: "remind <class> to hand in" },
    command: (a) => {
      const k = a.kind === undefined ? undefined : KIND_WORDS[str(a.kind)];
      return { vi: `nhắc lớp ${str(a.classId)} nộp bài${k ? ` ${k.vi}` : ""}`, en: `remind ${str(a.classId)} to hand in${k ? ` ${k.en}` : ""}` };
    },
  },
  {
    // In a student's family group: "Vinh nhắc bạn nộp bài nhé".
    action: "homework.remindStudent",
    feature: FEATURE_ID,
    label: { vi: "Nhắc học viên của nhóm này nộp bài", en: "Nudge this group's student" },
    example: { vi: "nhắc bạn nộp bài", en: "remind him to hand in" },
    command: () => ({ vi: "nhắc bạn nộp bài", en: "remind him to hand in" }),
  },
  {
    // "tạm dừng nhắc Minh lớp B2.2 đến 27/12".
    action: "student.pause",
    feature: FEATURE_ID,
    label: { vi: "Tạm dừng nhắc bài một học viên", en: "Pause a student's nudges" },
    example: { vi: "tạm dừng nhắc <tên> lớp <lớp> đến <ngày/tháng>", en: "pause nudges for <name> in <class> until <day/month>" },
    command: (a) => ({
      vi: `tạm dừng nhắc ${str(a.student)} lớp ${str(a.classId)}${a.until === undefined ? "" : ` đến ${str(a.until)}`}`,
      en: `pause nudges for ${str(a.student)} in ${str(a.classId)}${a.until === undefined ? "" : ` until ${str(a.until)}`}`,
    }),
  },
  {
    // "Minh lớp B2.2 đi học lại rồi", "bỏ tạm dừng nhắc Minh lớp B2.2".
    action: "student.resume",
    feature: FEATURE_ID,
    label: { vi: "Học viên đi học lại, nhắc bài tiếp", en: "A student is back: remind them again" },
    example: { vi: "<tên> lớp <lớp> đi học lại rồi", en: "<name> in <class> is back" },
    command: (a) => ({ vi: `${str(a.student)} lớp ${str(a.classId)} đi học lại rồi`, en: `${str(a.student)} in ${str(a.classId)} is back` }),
  },
];
