import { describe, expect, it } from "vitest";
import { pack } from "../src/index.js";

describe("feature titles and descriptions for the admin page", () => {
  it("gives every pack feature a one-line Vietnamese description", () => {
    expect(pack.features.map((f) => f.id)).toEqual(["group-registry", "control-room", "staff", "teacher-watch", "weekly-plan", "reminders", "late-students", "zoom-attendance", "submissions", "scores-capture", "nudges", "friday-progress", "weekly-stats", "results-import", "homework-site", "answer-keys", "grading", "hand-marked", "risk-flags", "test-cycles", "make-up", "lapses-ledger", "notebook", "monthly-report", "handoff", "family-qa", "class-insight", "post-check", "classes-timetable"]);
    for (const f of pack.features) {
      const d = f.description?.vi ?? "";
      expect(d.length, f.id).toBeGreaterThan(20);
      expect(d).not.toContain("\n");
      expect(d.normalize("NFC")).toBe(d);
    }
  });
});
