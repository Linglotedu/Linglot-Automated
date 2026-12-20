import { randomUUID } from "node:crypto";
import type { Bi, RuleIntent } from "@linglot/core";
import type { AssignmentKind } from "../../src/domain/events.js";
import { KIND_NAMES } from "./actions.js";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const kindOf = (v: unknown): Bi | undefined => (typeof v === "string" && v in KIND_NAMES ? KIND_NAMES[v as AssignmentKind] : undefined);
const lastWeek = (a: Record<string, unknown>): Bi => (a.week === "last" ? { vi: " tuần trước", en: " last week" } : { vi: "", en: "" });

/** A class code on folded text, as a named group so a guess takes it again from the typed words. */
const CLS = String.raw`(?<cls>[abc][12]\.\d+|ie\s?\d+)`;
/** What kind of homework, on folded text. */
const KIND = String.raw`(?:\s+(?:bai\s+)?(?<kind>workbook|k12|shadowing|tom tat|vo ghi))?`;
/** A kind in a child's own words, on folded text. */
const CLAIM_KIND = String.raw`(?:(?:bai\s+)?(?:ta\s?)?k\s?12|(?:bai\s+)?shadowing|(?:bai\s+)?tom tat|(?:bai\s+)?workbook|vo ghi|vo chua workbook|vo chua bai viet)`;
const FOLDED_KIND: Record<string, AssignmentKind> = { workbook: "workbook", k12: "k12", shadowing: "shadowing", "tom tat": "summary", "vo ghi": "notebook" };

export const submissionsIntents: RuleIntent[] = [
  {
    action: "homework.missing",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:lop\s+)?${CLS}\s+(?:con\s+)?ai\s+chua\s+nop(?:\s+bai)?${KIND}[\s.?!]*$`),
      new RegExp(String.raw`^\s*who\s+(?:has\s*n['o]?t|hasn't|did\s*n['o]?t)\s+(?:handed\s+in|submitted)${KIND}\s+(?:in\s+)?(?:class\s+)?${CLS}[\s.?!]*$`),
    ],
    args: (m) => ({
      classId: (m.groups?.cls ?? "").toUpperCase().replace(/\s+/g, ""),
      ...(m.groups?.kind !== undefined ? { kind: FOLDED_KIND[m.groups.kind] } : {}),
      nonce: randomUUID(),
    }),
    label: { vi: "Ai chưa nộp bài", en: "Who has not handed in homework" },
    example: { vi: "B2.2 ai chưa nộp workbook", en: "who hasn't submitted workbook B2.2" },
    triggers: ["ai chua nop", "who hasn't submitted"],
    command: (a) => {
      const k = kindOf(a.kind);
      return { vi: `${str(a.classId)} ai chưa nộp${k ? ` ${k.vi}` : ""}${lastWeek(a).vi}`, en: `who hasn't submitted${k ? ` ${k.en}` : ""} ${str(a.classId)}${lastWeek(a).en}` };
    },
  },
  {
    // Written in free words only: the natural-language step reads it back and waits for 'đúng'.
    action: "submission.mark",
    feature: FEATURE_ID,
    patterns: [],
    args: () => ({}),
    label: { vi: "Ghi nhận bài đã nộp", en: "Record handed-in work" },
    example: { vi: "bài K12 của An lớp B2.2 cô nhận qua tin riêng rồi", en: "I got An's K12 for B2.2 privately" },
    triggers: [],
    command: (a) => {
      const k = kindOf(a.kind);
      return {
        vi: `ghi nhận ${str(a.student)} lớp ${str(a.classId)} đã nộp ${k?.vi ?? "bài"}${lastWeek(a).vi}${a.onTime === true ? ", tính đúng hạn" : ""}`,
        en: `record that ${str(a.student)} of ${str(a.classId)} handed in ${k?.en ?? "the homework"}${lastWeek(a).en}${a.onTime === true ? ", on time" : ""}`,
      };
    },
  },
  {
    action: "submission.extend",
    feature: FEATURE_ID,
    patterns: [],
    args: () => ({}),
    label: { vi: "Gia hạn nộp bài", en: "Give more time for homework" },
    example: { vi: "cho Minh lớp B2.2 nộp K12 đến chủ nhật", en: "let Minh in B2.2 hand in K12 by Sunday" },
    triggers: [],
    command: (a) => {
      const k = kindOf(a.kind);
      return {
        vi: `gia hạn ${k?.vi ?? "bài"}${lastWeek(a).vi} cho ${str(a.student)} lớp ${str(a.classId)} đến ${str(a.until)}, rồi nhắn nhóm riêng của gia đình`,
        en: `give ${str(a.student)} of ${str(a.classId)} until ${str(a.until)} for ${k?.en ?? "the homework"}${lastWeek(a).en}, then tell the family's private group`,
      };
    },
  },
  {
    // In a family's group, the whole message: "em làm xong TAK12 rồi ạ", "con nộp bài rồi nhé thầy". Anything longer goes to the conversation.
    action: "homework.claim",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(
        String.raw`^\s*(?:(?:da|vang|thay oi|co oi|thay a|co a)[\s,]+)*(?:em|con|chau|be)\s+(?:da\s+)?(?:nop|lam|hoan thanh)(?:\s+xong)?(?:\s+(?:het\s+)?bai(?:\s+tap)?)?(?:\s+${CLAIM_KIND}(?:(?:\s*,\s*|\s+va\s+|\s+voi\s+)${CLAIM_KIND})*)?\s+(?:xong\s+)?roi(?:\s+(?:a|nhe|nha|do|thay|co))*[\s.!]*$`,
      ),
      /^\s*i(?:'ve| have)?\s+(?:already\s+)?(?:finished|done|handed\s+(?:it\s+)?in|submitted)(?:\s+(?:it|my homework|tak12|k12|shadowing|the summary))?(?:\s+already)?[\s.!]*$/,
    ],
    args: (_, original) => ({ text: original.trim(), nonce: randomUUID() }),
    label: { vi: "Báo đã làm xong bài", en: "Say homework is done" },
    example: { vi: "em làm xong TAK12 rồi ạ", en: "I have finished TAK12" },
    triggers: [],
    command: () => ({ vi: "báo đã làm xong bài", en: "say the homework is done" }),
  },
];
