
import type { RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const inClass = (a: Record<string, unknown>, lang: "vi" | "en"): string => (a.classId === undefined ? "" : lang === "vi" ? ` lớp ${str(a.classId)}` : ` in ${str(a.classId)}`);

export const gradingIntents: RuleIntent[] = [
  {
    // "Minh câu 3 đúng, câu 5 sai; An 8,5", "An câu 5 sai, đáp án là went", "cho An 8,5". It runs at once, so it is never read back.
    action: "grading.correct",
    feature: FEATURE_ID,
    label: { vi: "Sửa bài đã chấm", en: "Correct graded work" },
    example: { vi: "<tên> bài <số> câu <số> đúng/sai; <tên> <điểm>", en: "<name> exercise <n> item <n> right/wrong; <name> <score>" },
  },
  {
    // "Nhận xét của Minh: chữ đẹp hơn rồi, cố lên"; "nhận xét: …" replying to a page.
    action: "grading.comment",
    feature: FEATURE_ID,
    label: { vi: "Thay nhận xét trên bài chấm", en: "Replace the comment on graded work" },
    example: { vi: "nhận xét của <tên>: <lời nhận xét>", en: "comment for <name>: <your words>" },
    command: (a) => ({ vi: `nhận xét của ${str(a.student)}${inClass(a, "vi")}: ${str(a.text)}`, en: `comment for ${str(a.student)}${inClass(a, "en")}: ${str(a.text)}` }),
  },
  {
    // "Cho chị xem bài của Hà", "xem bài chấm của Minh lớp B2.2", "show me Ha's work".
    action: "grading.show",
    feature: FEATURE_ID,
    label: { vi: "Xem bài đã chấm của một bạn", en: "See a student's graded work" },
    example: { vi: "cho chị xem bài của <tên>", en: "show me <name>'s work" },
    command: (a) => ({ vi: `cho xem bài của ${str(a.student)}${inClass(a, "vi")}`, en: `show me ${str(a.student)}'s work${inClass(a, "en")}` }),
  },
  {
    // "chấm lại bài của Hà".
    action: "grading.regrade",
    feature: FEATURE_ID,
    label: { vi: "Chấm lại bài của một bạn", en: "Grade a student's work again" },
    example: { vi: "chấm lại bài của <tên>", en: "regrade <name>" },
    command: (a) => ({ vi: `chấm lại bài của ${str(a.student)}${inClass(a, "vi")}`, en: `regrade ${str(a.student)}${inClass(a, "en")}` }),
  },
  {
    // "Bài Minh để chị chấm tay", "chuyển bài cho Minh rồi nhé", "Minh không làm bài đâu".
    action: "grading.hold",
    feature: FEATURE_ID,
    label: { vi: "Khỏi nhắc chuyển bài của một bạn: đã chuyển, để chấm tay, bạn ấy không làm", en: "Ask no more about a student's work: passed on, marked by hand, not done" },
    example: { vi: "bài <tên> để chị chấm tay", en: "hold <name>'s work" },
    command: (a) => {
      const whose = `${str(a.student)}${inClass(a, "vi")}`;
      if (a.why === "passed-on") return { vi: `bài ${whose} đã chuyển rồi`, en: `${str(a.student)}'s work${inClass(a, "en")} is passed on` };
      return a.why === "not-this-work" ? { vi: `bỏ bài đã chấm của ${whose}`, en: `drop ${str(a.student)}'s marked work${inClass(a, "en")}` } : { vi: `bài ${whose} để chấm tay`, en: `hold ${str(a.student)}'s work${inClass(a, "en")}` };
    },
  },
  {
    // "B2.2 chấm xong chưa?", "tuần này chấm bài đến đâu rồi?", "grading status".
    action: "grading.status",
    feature: FEATURE_ID,
    label: { vi: "Chấm bài đến đâu rồi", en: "Where grading stands" },
    example: { vi: "<lớp> chấm xong chưa", en: "grading status <class>" },
    command: (a) => (a.classId === undefined ? { vi: "chấm bài đến đâu rồi", en: "grading status" } : { vi: `${str(a.classId)} chấm xong chưa`, en: `grading status ${str(a.classId)}` }),
  },
  {
    // "Chấm bài có chính xác không?", "độ chính xác chấm bài B2", "grading accuracy".
    action: "grading.accuracy",
    feature: FEATURE_ID,
    label: { vi: "Độ chính xác chấm bài", en: "Grading accuracy" },
    example: { vi: "chấm bài có chính xác không", en: "grading accuracy" },
    command: (a) => (a.level === undefined ? { vi: "độ chính xác chấm bài", en: "grading accuracy" } : { vi: `độ chính xác chấm bài ${str(a.level)}`, en: `grading accuracy ${str(a.level)}` }),
  },
];
