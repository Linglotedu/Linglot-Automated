import { randomUUID } from "node:crypto";
import type { RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** A class code on folded text, as a named group so a guess takes it again from the typed words. */
const CLS = String.raw`(?<cls>[abc][12]\.\d+|ie\s?\d+)`;
const END = String.raw`(?:\s+(?:vay|the|a|nhi|nhe|vinh))*[\s?.!]*$`;
const IN_CLASS = String.raw`(?:\s+(?:o\s+|cua\s+)?lop\s+${CLS})?`;
const IN_CLASS_EN = String.raw`(?:\s+(?:in|for)\s+(?:class\s+)?${CLS})?`;
const TEST = String.raw`(?:thi|kiem tra)\s+(?:giua|cuoi)\s+ky`;

const classArgs = (m: RegExpMatchArray): Record<string, string> => (m.groups?.cls === undefined ? {} : { classId: m.groups.cls.toUpperCase().replace(/\s+/g, "") });

export const testCyclesIntents: RuleIntent[] = [
  {
    // "B2.2 khi nào thi giữa kỳ?", "lịch thi giữa kỳ lớp B2.2", "when is the midterm for B2.2"
    action: "tests.status",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:lop\s+)?${CLS}\s+khi nao\s+${TEST}${END}`),
      new RegExp(String.raw`^\s*khi nao\s+${TEST}${IN_CLASS}${END}`),
      new RegExp(String.raw`^\s*lich\s+${TEST}${IN_CLASS}${END}`),
      new RegExp(String.raw`^\s*when\s+is\s+the\s+(?:mid-?term|final)(?:\s+test)?${IN_CLASS_EN}${END}`),
    ],
    args: (m) => ({ ...classArgs(m), nonce: randomUUID() }),
    label: { vi: "Khi nào thi giữa kỳ, cuối kỳ", en: "When the midterm and final are" },
    example: { vi: "B2.2 khi nào thi giữa kỳ", en: "when is the midterm for B2.2" },
    triggers: ["khi nao thi giua ky", "lich thi giua ky", "khi nao thi cuoi ky", "when is the midterm"],
    guess: () => ({ nonce: randomUUID() }),
    command: (a) => (a.classId !== undefined ? { vi: `${str(a.classId)} khi nào thi giữa kỳ`, en: `when is the midterm for ${str(a.classId)}` } : { vi: "khi nào thi giữa kỳ", en: "when is the midterm" }),
  },
  {
    // "Lớp nào chưa nhập điểm thi?"
    action: "tests.status",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*lop\s+nao\s+chua\s+nhap\s+diem\s+(?:thi|kiem tra)${END}`),
      new RegExp(String.raw`^\s*which\s+classes\s+(?:have\s+not|havent|haven't|have\s+not\s+yet)\s+entered\s+(?:the\s+)?test\s+scores${END}`),
      new RegExp(String.raw`^\s*(?:classes\s+)?missing\s+test\s+scores${END}`),
    ],
    args: () => ({ onlyMissing: true, nonce: randomUUID() }),
    label: { vi: "Lớp chưa nhập điểm thi", en: "Classes missing test scores" },
    example: { vi: "lớp nào chưa nhập điểm thi", en: "which classes have not entered test scores" },
    triggers: ["lop nao chua nhap diem thi", "missing test scores"],
    guess: () => ({ onlyMissing: true, nonce: randomUUID() }),
    command: () => ({ vi: "lớp nào chưa nhập điểm thi", en: "which classes have not entered test scores" }),
  },
  {
    // "B1.9 thi giữa kỳ buổi 14", "lớp B1.9 thi cuối kỳ ngày 5/1", "B1.9 dời thi giữa kỳ sang buổi 14".
    action: "exam.schedule",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:lop\s+)?${CLS}\s+(?:doi\s+|lui\s+)?(?:lich\s+)?(?:thi|kiem tra)\s+(?<kind>giua|cuoi)\s+ky\s+(?:sang\s+|vao\s+|o\s+)?(?:buoi\s+(?<n>\d{1,3})|(?:ngay\s+)?(?<d>\d{1,2})[/.-](?<m>\d{1,2}))${END}`),
      new RegExp(String.raw`^\s*(?:the\s+)?${CLS}\s+(?<kind>mid-?term|final)(?:\s+(?:test|exam))?\s+is\s+(?:in\s+session\s+(?<n>\d{1,3})|on\s+(?<d>\d{1,2})[/.-](?<m>\d{1,2}))${END}`),
    ],
    args: (m) => ({
      ...classArgs(m),
      kind: /^(?:giua|mid)/u.test(m.groups?.kind ?? "") ? "midterm" : "final",
      ...(m.groups?.n !== undefined ? { when: "session", session: Number(m.groups.n) } : { when: "date", day: Number(m.groups?.d), month: Number(m.groups?.m) }),
      nonce: randomUUID(),
    }),
    label: { vi: "Báo lịch thi của lớp", en: "Say when a class sits its exam" },
    example: { vi: "<lớp> thi giữa kỳ buổi 14", en: "the <class> midterm is in session 14" },
    triggers: [],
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
    patterns: [
      new RegExp(String.raw`^\s*(?:lop\s+)?${CLS}\s+(?:da\s+)?(?:thu|dong)\s+(?:xong|du)(?:\s+(?:hoc phi|tien|roi))*${END}`),
      new RegExp(String.raw`^\s*(?:da\s+)?thu\s+(?:xong|du)(?:\s+(?:hoc phi|tien))?(?:\s+(?:cua\s+)?lop\s+${CLS})?(?:\s+roi)?${END}`),
      new RegExp(String.raw`^\s*(?:the\s+)?fees\s+(?:of|for)\s+(?:class\s+)?${CLS}\s+are\s+(?:in|collected)${END}`),
    ],
    args: (m) => ({ ...classArgs(m), nonce: randomUUID() }),
    label: { vi: "Báo đã thu xong học phí của lớp", en: "Say a class's fees are in" },
    example: { vi: "<lớp> đã thu xong", en: "the fees of <class> are in" },
    triggers: [],
    command: (a) => (a.classId !== undefined ? { vi: `${str(a.classId)} đã thu xong`, en: `the fees of ${str(a.classId)} are in` } : { vi: "đã thu xong học phí", en: "the fees are in" }),
  },
];
