import { describe, expect, it } from "vitest";
import { createLinglotPack } from "@linglot/pack-linglot";
import { loadConversationCases, runConversationEval, score } from "./conversation-eval.js";

/**
 * The scenario lines (packs/linglot/test/conversation-evals.json) on the whole bot with the fake AI answering each as
 * labelled: at least 95 % must end at the labelled tool, none or a person, and the person must get it there (Phase 2 exit).
 * A miss means the person cannot reach that tool in that place (redirected or refused), its arguments do not pass, or a
 * rule takes the line elsewhere.
 */
describe("conversation eval (fake AI)", () => {
  const cases = loadConversationCases();
  const tools = new Set(createLinglotPack().features.flatMap((f) => (f.actions ?? []).filter((a) => a.internal !== true).map((a) => a.id)));

  it("labels every line with a real tool, none or person, and covers each scenario section", () => {
    expect(cases.length).toBeGreaterThanOrEqual(80);
    for (const c of cases) {
      for (const label of [c.expect, ...(c.acceptable ?? [])]) expect(tools.has(label) || label === "none" || label === "person", `${c.text}: ${label}`).toBe(true);
      if (typeof c.args?.text === "string") expect(c.text, c.text).toContain(c.args.text);
    }
    for (const section of ["1", "2", "3", "4", "5", "6", "7", "8.A", "8.B", "8.C", "8.D", "8.E", "9"]) expect(cases.some((c) => c.section === section), section).toBe(true);
    for (const id of ["homework.status", "schedule.next", "week.plan", "howto", "scores.mine", "family.notice", "homework.missing", "homework.remindClass", "progress.overview", "week.summary", "stats.status", "watch.unanswered", "family.relay"]) {
      expect(cases.some((c) => c.expect === id), id).toBe(true);
    }
    expect(cases.filter((c) => c.expect === "none").length).toBeGreaterThanOrEqual(15);
    expect(cases.filter((c) => c.expect === "person").length).toBeGreaterThanOrEqual(5);
  });

  it(
    "reaches the labelled answer for at least 95 % of the lines",
    async () => {
      const results = await runConversationEval({ cases });
      const misses = results.filter((r) => !r.ok).map((r) => `[${r.c.who}/${r.c.where}] ${r.c.text}: got ${r.got} (${r.how}), expected ${r.c.expect}`);
      expect(score(results), misses.join("\n")).toBeGreaterThanOrEqual(0.95);
      // The teachers' own lines by direct message (scenarios §3) are the ones the access table used to turn away.
      const teachers = results.filter((r) => r.c.who === "gv" && r.c.where === "dm" && r.c.expect !== "none");
      expect(teachers.filter((r) => !r.ok).map((r) => `${r.c.text}: ${r.got} (${r.how})`)).toEqual([]);
    },
    240_000,
  );
});
