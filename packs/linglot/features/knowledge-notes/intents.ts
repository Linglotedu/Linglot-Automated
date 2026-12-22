
import type { RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

export const knowledgeNotesIntents: RuleIntent[] = [
  {
    // "Ghi nhớ: lớp B2 nghỉ Tết từ 25/1 đến 5/2", "Vinh nhớ giúp chị: …", "remember: …". Read back before anything is stored.
    action: "knowledge.remember",
    feature: FEATURE_ID,
    label: { vi: "Ghi nhớ một điều", en: "Remember something" },
    example: { vi: "ghi nhớ: <nội dung>", en: "remember: <what>" },
    command: (a) => ({ vi: `ghi nhớ: ${str(a.text)}`, en: `remember: ${str(a.text)}` }),
  },
  {
    // "Vinh đang ghi nhớ những gì?", "danh sách ghi nhớ", "what do you remember?"
    action: "knowledge.list",
    feature: FEATURE_ID,
    label: { vi: "Những điều đang ghi nhớ", en: "What I remember" },
    example: { vi: "Vinh đang ghi nhớ những gì", en: "what do you remember" },
    command: () => ({ vi: "Vinh đang ghi nhớ những gì", en: "what do you remember" }),
  },
  {
    // "bỏ ghi nhớ số 3", "xóa ghi nhớ 3", "forget note 3": read back before it is dropped.
    action: "knowledge.forget",
    feature: FEATURE_ID,
    label: { vi: "Bỏ một điều ghi nhớ", en: "Forget a note" },
    example: { vi: "bỏ ghi nhớ số <số>", en: "forget note <number>" },
    command: (a) => ({ vi: `bỏ ghi nhớ số ${str(a.id)}`, en: `forget note ${str(a.id)}` }),
  },
];
