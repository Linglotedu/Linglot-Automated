
import type { RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

export const classInsightIntents: RuleIntent[] = [
  {
    // "Lớp nào đang chậm?": the classes behind, with why.
    action: "progress.overview",
    feature: FEATURE_ID,
    label: { vi: "Lớp nào đang chậm", en: "Which classes are behind" },
    example: { vi: "lớp nào đang chậm", en: "which classes are behind" },
    command: (a) => (a.level === undefined ? { vi: "lớp nào đang chậm", en: "which classes are behind" } : { vi: `lớp ${str(a.level)} nào đang chậm`, en: `which ${str(a.level)} classes are behind` }),
  },
  {
    // "Các lớp B2 tuần này nộp bài thế nào?", "tiến độ các lớp": one line per class.
    action: "progress.overview",
    feature: FEATURE_ID,
    label: { vi: "Tiến độ các lớp", en: "Progress of the classes" },
    example: { vi: "tiến độ các lớp B2", en: "progress of the B2 classes" },
    command: (a) => (a.level === undefined ? { vi: "tiến độ các lớp", en: "progress of the classes" } : { vi: `tiến độ các lớp ${str(a.level)}`, en: `progress of the ${str(a.level)} classes` }),
  },
  {
    action: "class.week",
    feature: FEATURE_ID,
    label: { vi: "Tuần này của một lớp", en: "A class's week" },
    example: { vi: "lớp B2.2 tuần này thế nào", en: "how is B2.2 this week" },
    command: (a) => ({ vi: `lớp ${str(a.classId)} tuần này thế nào`, en: `how is ${str(a.classId)} this week` }),
  },
  {
    action: "week.summary",
    feature: FEATURE_ID,
    label: { vi: "Tóm tắt tuần này", en: "Summary of this week" },
    example: { vi: "tuần này ổn không", en: "how's the week going" },
    command: () => ({ vi: "tóm tắt tuần này", en: "summary of this week" }),
  },
  {
    // "Nhắc cô lớp C1.2": reads back what waits before anything reaches the GV.
    action: "staff.remind",
    feature: FEATURE_ID,
    label: { vi: "Nhắc giáo viên việc đang chờ", en: "Remind a teacher of what waits" },
    example: { vi: "nhắc giáo viên lớp B2.2", en: "remind the teacher of B2.2" },
    command: (a) => ({ vi: `nhắc giáo viên lớp ${str(a.classId)}`, en: `remind the teacher of ${str(a.classId)}` }),
  },
];
