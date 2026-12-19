import { describe, expect, it } from "vitest";
import { placeVerdict, rankOf, reachOf, type Place, type Rank, type Reach, type Verdict } from "./access.js";

/** rank × place × reach → verdict: the access table of docs/design/2026-12-19-vinh-conduct.md, row by row. */
const ROWS: [Rank, Place, Reach, Verdict][] = [
  // management commands anywhere; in front of families only the details move to a DM
  ["bql", "dm", "system", "run"],
  ["bql", "control", "multi", "run"],
  ["admin", "test", "system", "run"],
  ["bql", "staff", "system", "run"],
  ["bql", "main", "multi", "private"],
  ["bql", "main", "read", "private"],
  ["admin", "private", "class", "private"],
  ["bql", "one_to_one", "thread", "private"],
  ["bql", "unknown", "system", "private"],
  // staff: shared groups yes; side effects elsewhere go to the shared group
  ["gv", "control", "class", "run"],
  ["gv", "staff", "class", "run"],
  ["chuyen_mon", "staff", "multi", "redirect"],
  ["gv", "dm", "read", "run"],
  ["gv", "dm", "class", "redirect"],
  ["ta", "main", "thread", "redirect"],
  ["gv", "main", "read", "private"],
  ["chuyen_mon", "control", "multi", "run"],
  // above a staff ceiling
  ["gv", "control", "multi", "refuse"],
  ["ta", "dm", "system", "refuse"],
  ["staff", "staff", "class", "refuse"],
  ["gv", "main", "system", "silent"],
  ["staff", "control", "read", "run"],
  // parents, students, strangers: never commands
  ["parent", "main", "read", "silent"],
  ["student", "one_to_one", "thread", "silent"],
  ["unknown", "dm", "read", "silent"],
  ["parent", "control", "read", "refuse"],
  ["unknown", "staff", "multi", "refuse"],
  ["student", "test", "system", "refuse"],
];

describe("the access table", () => {
  it.each(ROWS)("%s in %s asking for %s → %s", (rank, place, reach, verdict) => {
    expect(placeVerdict(rank, place, reach)).toBe(verdict);
  });

  it("never refuses or redirects management, wherever they write", () => {
    for (const place of ["dm", "control", "test", "staff", "main", "private", "one_to_one", "unknown"] as Place[]) {
      for (const reach of ["read", "thread", "class", "multi", "system"] as Reach[]) {
        expect(["run", "private"]).toContain(placeVerdict("bql", place, reach));
      }
    }
  });

  it("takes the highest role, from roles only (never a display name)", () => {
    expect(rankOf(["ta", "gv"])).toBe("gv");
    expect(rankOf(["ph", "bql"])).toBe("bql");
    expect(rankOf(["hs"])).toBe("student");
    expect(rankOf([])).toBe("unknown");
    expect(rankOf(["Thu Hà"])).toBe("unknown");
  });

  it("derives an action's reach from its flags when it does not declare one", () => {
    expect(reachOf({ readOnly: true, permission: ["role:bql"] })).toBe("read");
    expect(reachOf({ permission: ["role:gv(own-class)"] })).toBe("class");
    expect(reachOf({ permission: ["role:bql"] })).toBe("multi");
    expect(reachOf({ reach: "system", permission: ["role:bql"] })).toBe("system");
  });
});
