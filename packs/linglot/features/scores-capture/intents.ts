import { randomUUID } from "node:crypto";
import { cutOriginal, type RuleIntent } from "@linglot/core";
import { KIND_NAMES } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import type { EnterKind } from "./parse.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The kind on folded text. */
const FOLDED_KIND: Record<string, EnterKind> = {
  shadowing: "shadowing",
  k12: "k12",
  tak12: "k12",
  "ta k12": "k12",
  workbook: "workbook",
  wb: "workbook",
  "tom tat": "summary",
  summary: "summary",
  "bai viet": "summary",
  writing: "summary",
  "kiem tra": "test",
  "bai kiem tra": "test",
  test: "test",
};

export const scoresCaptureIntents: RuleIntent[] = [
  {
    // "Shadowing B2.2: Minh 95, An 80", "K12 lớp B1.7 tuần trước: Hà 18/20". Typed exactly, the first step runs at once:
    // its read-back of the names found is the one question the person answers.
    action: "scores.enter",
    feature: FEATURE_ID,
    patterns: [
      /^\s*(?:diem\s+)?(shadowing|k12|tak12|ta k12|workbook|wb|tom tat|summary|bai viet|writing|bai kiem tra|kiem tra|test)\s+(?:lop\s+|class\s+)?([abc][12]\.\d+|ie\s?\d+)(\s+(?:tuan truoc|last week))?\s*:\s*(\S.*)$/u,
    ],
    args: (m, original) => ({
      kind: FOLDED_KIND[m[1] as string],
      classId: (m[2] as string).toUpperCase().replace(/\s+/g, ""),
      ...(m[3] !== undefined ? { week: "last" } : {}),
      scores: cutOriginal(m, original, 4),
      nonce: randomUUID(),
    }),
    label: { vi: "Ghi điểm do thầy cô gõ", en: "Record typed scores" },
    example: { vi: "Shadowing B2.2: Minh 95, An 80", en: "Shadowing B2.2: Minh 95, An 80" },
    triggers: [],
    command: (a) => {
      const k = KIND_NAMES[a.kind as EnterKind] ?? { vi: str(a.kind), en: str(a.kind) };
      const last = a.week === "last" ? { vi: " tuần trước", en: " last week" } : { vi: "", en: "" };
      return { vi: `${k.vi} ${str(a.classId)}${last.vi}: ${str(a.scores)}`, en: `${k.en} ${str(a.classId)}${last.en}: ${str(a.scores)}` };
    },
  },
];
