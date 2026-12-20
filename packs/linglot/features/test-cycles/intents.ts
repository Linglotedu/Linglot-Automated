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
];
