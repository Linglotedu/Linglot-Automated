
import type { RuleIntent } from "@linglot/core";
import { KIND_NAMES } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import type { EnterKind } from "./parse.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

export const scoresCaptureIntents: RuleIntent[] = [
  {
    // "Shadowing B2.2: Minh 95, An 80", "K12 lớp B1.7 tuần trước: Hà 18/20". Typed exactly, the first step runs at once:
    // its read-back of the names found is the one question the person answers.
    action: "scores.enter",
    feature: FEATURE_ID,
    label: { vi: "Ghi điểm do thầy cô gõ", en: "Record typed scores" },
    example: { vi: "Shadowing B2.2: Minh 95, An 80", en: "Shadowing B2.2: Minh 95, An 80" },
    command: (a) => {
      const k = KIND_NAMES[a.kind as EnterKind] ?? { vi: str(a.kind), en: str(a.kind) };
      const last = a.week === "last" ? { vi: " tuần trước", en: " last week" } : { vi: "", en: "" };
      return { vi: `${k.vi} ${str(a.classId)}${last.vi}: ${str(a.scores)}`, en: `${k.en} ${str(a.classId)}${last.en}: ${str(a.scores)}` };
    },
  },
];
