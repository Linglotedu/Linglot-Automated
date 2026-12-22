import { describe, expect, it } from "vitest";
import { ownClassOf, placeVerdict, rankOf, reachOf, type Place, type Rank, type Reach, type Verdict } from "./access.js";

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
  // a change to one class by DM runs with its read-back (scenarios §3); wider ones go to the shared group
  ["gv", "dm", "class", "run"],
  ["ta", "dm", "thread", "run"],
  ["chuyen_mon", "dm", "multi", "redirect"],
  ["ta", "main", "thread", "redirect"],
  ["gv", "main", "read", "private"],
  ["chuyen_mon", "control", "multi", "run"],
  // a class's teacher group is a staff place
  ["bql", "teachers", "multi", "run"],
  ["gv", "teachers", "class", "run"],
  ["chuyen_mon", "teachers", "multi", "redirect"],
  ["parent", "teachers", "read", "refuse"],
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

  it("knows a GV's or TA's only class, and none for several classes or a role over every class", () => {
    expect(ownClassOf([{ role: "gv", classId: "B2.2" }])).toBe("B2.2");
    expect(ownClassOf([{ role: "gv", classId: "B2.2" }, { role: "ta", classId: "B2.2" }])).toBe("B2.2");
    expect(ownClassOf([{ role: "gv", classId: "B2.2" }, { role: "gv", classId: "B1.7" }])).toBeUndefined();
    expect(ownClassOf([{ role: "gv", classId: "B2.2" }, { role: "bql" }])).toBeUndefined();
    expect(ownClassOf([{ role: "chuyen_mon", classId: "B2" }])).toBeUndefined();
    expect(ownClassOf([])).toBeUndefined();
  });

  it("runs a chuyên môn's read of several classes in a DM and the staff group (scenarios §5), not in front of families", () => {
    const read = { readOnly: true };
    expect(placeVerdict("chuyen_mon", "dm", "multi", read)).toBe("run");
    expect(placeVerdict("chuyen_mon", "staff", "multi", read)).toBe("run");
    expect(placeVerdict("chuyen_mon", "main", "multi", read)).toBe("redirect");
    // above a GV's ceiling, read-only or not
    expect(placeVerdict("gv", "dm", "multi", read)).toBe("refuse");
  });

  it("lets parents, students and unknown members use family tools in their own confirmed threads only", () => {
    const mapped = { mapped: true };
    const read = { family: "read" as const };
    const wide = { family: "read" as const, classWide: true };
    const notice = { family: "notice" as const };
    for (const rank of ["parent", "student", "unknown"] as Rank[]) {
      // someone nobody has placed yet hears class facts, never a student's, and may tell the centre something
      expect(placeVerdict(rank, "private", "read", read, mapped)).toBe(rank === "unknown" ? "silent" : "run");
      expect(placeVerdict(rank, "private", "read", wide, mapped)).toBe("run");
      expect(placeVerdict(rank, "one_to_one", "thread", notice, mapped)).toBe("run");
      // a class main group: nothing is answered there
      expect(placeVerdict(rank, "main", "read", wide, mapped)).toBe("silent");
      expect(placeVerdict(rank, "main", "read", read, mapped)).toBe("silent");
      expect(placeVerdict(rank, "main", "thread", notice, mapped)).toBe("silent");
      // an unconfirmed group, a DM and the internal groups: as without the layer
      expect(placeVerdict(rank, "private", "read", read)).toBe("silent");
      expect(placeVerdict(rank, "unknown", "read", read, mapped)).toBe("silent");
      expect(placeVerdict(rank, "dm", "read", read, mapped)).toBe("silent");
      expect(placeVerdict(rank, "control", "read", read, mapped)).toBe("refuse");
      // a tool that is not for families stays silent
      expect(placeVerdict(rank, "private", "read", {}, mapped)).toBe("silent");
    }
    // staff keep their own row for family tools (a read in a family group goes by DM)
    expect(placeVerdict("gv", "private", "read", read, mapped)).toBe("private");
  });

  it("runs a staff thread request quietly in their own class's threads, and redirects it elsewhere", () => {
    const quiet = { quietInThread: true };
    const own = { mapped: true, ownClass: true };
    for (const place of ["private", "one_to_one"] as Place[]) {
      expect(placeVerdict("gv", place, "thread", quiet, own)).toBe("run");
      expect(placeVerdict("ta", place, "thread", quiet, own)).toBe("run");
      expect(placeVerdict("gv", place, "thread", quiet, { mapped: true, ownClass: false })).toBe("redirect");
      expect(placeVerdict("gv", place, "thread", quiet, { ownClass: true })).toBe("redirect");
      expect(placeVerdict("gv", place, "class", quiet, own)).toBe("redirect");
      expect(placeVerdict("gv", place, "thread", {}, own)).toBe("redirect");
    }
    expect(placeVerdict("gv", "main", "thread", quiet, own)).toBe("redirect");
    expect(placeVerdict("staff", "private", "thread", quiet, own)).toBe("silent"); // above the read-only ceiling
    expect(placeVerdict("parent", "private", "thread", quiet, own)).toBe("silent");
    expect(placeVerdict("bql", "private", "thread", quiet, { mapped: true })).toBe("run");
    expect(placeVerdict("bql", "private", "thread", quiet, {})).toBe("private");
  });

  it("never refuses or redirects management, wherever they write", () => {
    for (const place of ["dm", "control", "test", "staff", "teachers", "main", "private", "one_to_one", "unknown"] as Place[]) {
      for (const reach of ["read", "thread", "class", "multi", "system"] as Reach[]) {
        expect(["run", "private"]).toContain(placeVerdict("bql", place, reach));
      }
    }
  });

  it("takes the highest role, from roles only (never a display name)", () => {
    expect(rankOf(["ta", "gv"])).toBe("gv");
    expect(rankOf(["ph", "bql"])).toBe("bql");
    expect(rankOf(["owner"])).toBe("bql");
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
