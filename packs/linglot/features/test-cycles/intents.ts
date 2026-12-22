
import type { RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

export const testCyclesIntents: RuleIntent[] = [
  {
    // "B2.2 khi nào thi giữa kỳ?", "lịch thi giữa kỳ lớp B2.2", "when is the midterm for B2.2"
    action: "tests.status",
    feature: FEATURE_ID,
    label: { vi: "Khi nào thi giữa kỳ, cuối kỳ", en: "When the midterm and final are" },
    example: { vi: "B2.2 khi nào thi giữa kỳ", en: "when is the midterm for B2.2" },
    command: (a) => (a.classId !== undefined ? { vi: `${str(a.classId)} khi nào thi giữa kỳ`, en: `when is the midterm for ${str(a.classId)}` } : { vi: "khi nào thi giữa kỳ", en: "when is the midterm" }),
  },
  {
    // "Lớp nào chưa nhập điểm thi?"
    action: "tests.status",
    feature: FEATURE_ID,
    label: { vi: "Lớp chưa nhập điểm thi", en: "Classes missing test scores" },
    example: { vi: "lớp nào chưa nhập điểm thi", en: "which classes have not entered test scores" },
    command: () => ({ vi: "lớp nào chưa nhập điểm thi", en: "which classes have not entered test scores" }),
  },
  {
    // "B1.9 thi giữa kỳ buổi 14", "lớp B1.9 thi cuối kỳ ngày 5/1", "B1.9 dời thi giữa kỳ sang buổi 14".
    action: "exam.schedule",
    feature: FEATURE_ID,
    label: { vi: "Báo lịch thi của lớp", en: "Say when a class sits its exam" },
    example: { vi: "<lớp> thi giữa kỳ buổi 14", en: "the <class> midterm is in session 14" },
    command: (a) => {
      const which = a.kind === "final" ? { vi: "cuối kỳ", en: "final" } : { vi: "giữa kỳ", en: "midterm" };
      const when = a.session !== undefined ? { vi: `buổi ${String(Number(a.session))}`, en: `in session ${String(Number(a.session))}` } : { vi: `ngày ${String(a.day)}/${String(a.month)}`, en: `on ${String(a.day)}/${String(a.month)}` };
      return { vi: `${str(a.classId)} thi ${which.vi} ${when.vi}`.trim(), en: `the ${str(a.classId)} ${which.en} is ${when.en}` };
    },
  },
  {
    // "B1.9 đã thu xong", "thu xong học phí lớp B1.9 rồi"
    action: "fees.collected",
    feature: FEATURE_ID,
    label: { vi: "Báo đã thu xong học phí của lớp", en: "Say a class's fees are in" },
    example: { vi: "<lớp> đã thu xong", en: "the fees of <class> are in" },
    command: (a) => (a.classId !== undefined ? { vi: `${str(a.classId)} đã thu xong`, en: `the fees of ${str(a.classId)} are in` } : { vi: "đã thu xong học phí", en: "the fees are in" }),
  },
];
