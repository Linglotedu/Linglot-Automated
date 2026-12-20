import { randomUUID } from "node:crypto";
import { cutOriginal, type RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** Words that may close a sentence ("nhé", "ạ", "Vinh"). */
const END = String.raw`(?:\s+(?:vay|the|a|nhi|nhe|vinh))*[\s?.!]*$`;
/** "những gì", "gì", "điều gì": a question about the notes, never a note's text. */
const WHAT = String.raw`(?:nhung\s+)?(?:gi|cai gi|dieu gi|nhung dieu gi|nhung gi)`;

export const knowledgeNotesIntents: RuleIntent[] = [
  {
    // "Ghi nhớ: lớp B2 nghỉ Tết từ 25/1 đến 5/2", "Vinh nhớ giúp chị: …", "remember: …". Read back before anything is stored.
    action: "knowledge.remember",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:vinh\s+)?(?:ghi nho|nho giup(?:\s+(?:chi|anh|co|thay|em|toi|minh))?|hay nho|luu lai)\s*[:\-–,]?\s+(?!${WHAT}${END})(\S[\s\S]*)$`),
      new RegExp(String.raw`^\s*(?:please\s+)?remember(?:\s+that)?\s*[:\-–,]?\s+(?!what\b)(\S[\s\S]*)$`),
    ],
    args: (m, original) => ({ text: cutOriginal(m, original, 1), nonce: randomUUID() }),
    label: { vi: "Ghi nhớ một điều", en: "Remember something" },
    example: { vi: "ghi nhớ: <nội dung>", en: "remember: <what>" },
    triggers: ["ghi nho", "remember"],
    command: (a) => ({ vi: `ghi nhớ: ${str(a.text)}`, en: `remember: ${str(a.text)}` }),
  },
  {
    // "Vinh đang ghi nhớ những gì?", "danh sách ghi nhớ", "what do you remember?"
    action: "knowledge.list",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:vinh\s+)?(?:dang\s+)?(?:ghi nho|nho)\s+${WHAT}${END}`),
      new RegExp(String.raw`^\s*(?:danh sach|xem)\s+(?:cac\s+)?(?:dieu\s+)?ghi nho${END}`),
      new RegExp(String.raw`^\s*what\s+do\s+you\s+remember${END}`),
      new RegExp(String.raw`^\s*(?:list|show)\s+(?:the\s+)?notes${END}`),
    ],
    args: () => ({ nonce: randomUUID() }),
    label: { vi: "Những điều đang ghi nhớ", en: "What I remember" },
    example: { vi: "Vinh đang ghi nhớ những gì", en: "what do you remember" },
    triggers: ["dang ghi nho nhung gi", "danh sach ghi nho", "what do you remember"],
    guess: () => ({ nonce: randomUUID() }),
    command: () => ({ vi: "Vinh đang ghi nhớ những gì", en: "what do you remember" }),
  },
  {
    // "bỏ ghi nhớ số 3", "xóa ghi nhớ 3", "forget note 3": read back before it is dropped.
    action: "knowledge.forget",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:vinh\s+)?(?:bo|xoa|quen)\s+(?:dieu\s+)?ghi nho\s+(?:so\s+)?(\d{1,6})${END}`),
      new RegExp(String.raw`^\s*(?:forget|delete|drop)\s+(?:note\s+)?(?:number\s+|no\.?\s*|#)?(\d{1,6})${END}`),
    ],
    args: (m) => ({ id: Number(m[1]), nonce: randomUUID() }),
    label: { vi: "Bỏ một điều ghi nhớ", en: "Forget a note" },
    example: { vi: "bỏ ghi nhớ số <số>", en: "forget note <number>" },
    triggers: ["bo ghi nho", "forget note"],
    command: (a) => ({ vi: `bỏ ghi nhớ số ${str(a.id)}`, en: `forget note ${str(a.id)}` }),
  },
];
