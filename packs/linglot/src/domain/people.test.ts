import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { ClassStore } from "./classes.js";
import { People } from "./people.js";

let t: DomainDb;
let classes: ClassStore;
let people: People;

beforeEach(() => {
  t = domainDb();
  classes = new ClassStore({ db: t.db, clock: t.clock, directory: t.directory, emit: t.emit });
  people = new People({ db: t.db, clock: t.clock, directory: t.directory, classes });
  classes.upsert("B2.2", { gvId: "gv-lan" }, "bql-1");
  t.directory.grantRole("bql-ha", "bql");
  t.directory.grantRole("bql-thu", "bql");
});
afterEach(() => t.close());

describe("People.route", () => {
  it("sends homework and grades to the GV when the bot is the TA", () => {
    expect(people.route("homework", "B2.2")).toEqual(["gv-lan"]);
    expect(people.route("grades", "B2.2")).toEqual(["gv-lan"]);
  });

  it("sends homework to a human TA first, then the GV", () => {
    classes.upsert("B2.2", { ta: "ta-minh" }, "bql-1");
    expect(people.route("homework", "B2.2")).toEqual(["ta-minh", "gv-lan"]);
  });

  it("sends fees, complaints, policy and anything else to BQL", () => {
    for (const topic of ["fees", "complaints", "policy", "other"] as const) expect(people.route(topic, "B2.2")).toEqual(["bql-ha", "bql-thu"]);
  });

  it("sends teaching to the GV then BQL when the class has no chuyên môn (F-3)", () => {
    expect(people.route("teaching", "B2.2")).toEqual(["gv-lan", "bql-ha", "bql-thu"]);
    expect(people.route("progress", "B2.2")).toEqual(["gv-lan", "bql-ha", "bql-thu"]);
  });

  it("sends teaching to the GV then the class's chuyên môn when there is one", () => {
    classes.upsert("B2.2", { chuyenMonId: "cm-hoa" }, "bql-1");
    expect(people.route("teaching", "B2.2")).toEqual(["gv-lan", "cm-hoa"]);
    classes.upsert("B1.7", {}, "bql-1");
    t.directory.grantRole("cm-son", "chuyen_mon", { classId: "B1.7" });
    expect(people.route("progress", "B1.7")).toEqual(["cm-son"]);
  });

  it("skips empty entries, names nobody twice and gives BQL for an unknown class", () => {
    classes.upsert("B1.7", {}, "bql-1");
    expect(people.route("homework", "B1.7")).toEqual([]);
    classes.upsert("B1.7", { gvId: "bql-ha" }, "bql-1");
    expect(people.route("teaching", "B1.7")).toEqual(["bql-ha", "bql-thu"]);
    expect(people.route("fees", "B9.9")).toEqual(["bql-ha", "bql-thu"]);
    expect(people.route("homework", "B9.9")).toEqual([]);
  });

  it("does not count a class-scoped BQL grant as BQL for routing", () => {
    t.directory.grantRole("bql-lop", "bql", { classId: "B2.2" });
    expect(people.route("fees", "B2.2")).toEqual(["bql-ha", "bql-thu"]);
  });
});

describe("People.isStaffOf and gvOf", () => {
  it("counts the class's GV and TA, and BQL, admin, staff or chuyên môn anywhere", () => {
    classes.upsert("B2.2", { ta: "ta-minh" }, "bql-1");
    classes.upsert("B1.7", { gvId: "gv-anh" }, "bql-1");
    t.directory.grantRole("adm", "admin");
    t.directory.grantRole("st-1", "staff");
    t.directory.grantRole("cm-son", "chuyen_mon", { classId: "B1.7" });
    for (const id of ["gv-lan", "ta-minh", "bql-ha", "adm", "st-1", "cm-son"]) expect(people.isStaffOf(id, "B2.2")).toBe(true);
    expect(people.isStaffOf("gv-anh", "B2.2")).toBe(false);
    expect(people.isStaffOf("hs-1", "B2.2")).toBe(false);
    t.directory.grantRole("hs-1", "hs", { classId: "B2.2" });
    expect(people.isStaffOf("hs-1", "B2.2")).toBe(false);
  });

  it("counts who is in the class's confirmed teacher group, except family", () => {
    const at = t.clock.now();
    const settle = (id: string, source: "person" | "rule"): void => {
      t.directory.upsertGroup({ zaloId: id, name: id, memberCount: 3 });
      t.directory.classifyGroup(id, { kind: "teachers", classId: "B2.2", confidence: source === "person" ? 1 : 0.5, evidence: { source, detail: "test", at } });
      people.keepMembers(id, [{ id: `${id}-co`, name: "Gv - Mai" }, { id: `${id}-me`, name: "Mẹ An" }]);
    };
    settle("sure", "person");
    settle("unsure", "rule");
    t.directory.grantRole("sure-me", "ph", { classId: "B2.2" });
    expect(["sure-co", "sure-me", "unsure-co"].map((id) => people.isStaffOf(id, "B2.2"))).toEqual([true, false, false]);
    expect(people.isStaffOf("sure-co", "B1.7")).toBe(false);
    // They hold the teacher's role for that class as long as they are in the group.
    t.directory.implyRoles((id, granted) => people.impliedRoles(id, granted));
    expect(["sure-co", "sure-me", "unsure-co"].map((id) => t.directory.rolesOf(id))).toEqual([[{ role: "gv", classId: "B2.2" }], [{ role: "ph", classId: "B2.2" }, { role: "gv", classId: "B2.2" }], []]);
    people.keepMembers("sure", []);
    expect(t.directory.rolesOf("sure-co")).toEqual([]);
  });

  it("knows the centre's people whichever the class: by a role, or in a group of theirs", () => {
    for (const [id, kind] of [["g-staff", "staff"], ["g-gv", "teachers"], ["g-main", "main"]] as const) {
      t.directory.upsertGroup({ zaloId: id, name: id, memberCount: 2 });
      t.directory.classifyGroup(id, { kind, confidence: 0.5, evidence: { source: "rule", detail: "test", at: t.clock.now() } });
      people.keepMembers(id, [{ id: `${id}-1` }]);
    }
    t.directory.grantRole("ph-1", "ph", { classId: "B2.2" });
    expect(["gv-lan", "bql-ha", "g-staff-1", "g-gv-1"].map((id) => people.isStaff(id))).toEqual([true, true, true, true]);
    expect(["g-main-1", "ph-1", "nobody"].map((id) => people.isStaff(id))).toEqual([false, false, false]);
  });

  it("gives the class's GV", () => {
    expect(people.gvOf("B2.2")).toBe("gv-lan");
    classes.upsert("B1.7", {}, "bql-1");
    expect(people.gvOf("B1.7")).toBeUndefined();
    expect(people.gvOf("B9.9")).toBeUndefined();
  });
});

describe("People.askedOf", () => {
  it("is the main teacher, or the person named in their place while they are in the class's teacher group", () => {
    const p = new People({ db: t.db, clock: t.clock, directory: t.directory, classes, asked: (id) => (id === "B2.2" ? "co-mai" : "") });
    t.directory.upsertGroup({ zaloId: "g-gv", name: "GV B2.2", memberCount: 3 });
    t.directory.classifyGroup("g-gv", { kind: "teachers", classId: "B2.2", confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    classes.upsert("B1.7", { gvId: "gv-anh" }, "bql-1");
    expect(p.askedOf("B2.2")).toBe("gv-lan");
    p.keepMembers("g-gv", [{ id: "co-mai", name: "Mai" }]);
    expect([p.askedOf("B2.2"), p.askedOf("B1.7"), p.gvOf("B2.2")]).toEqual(["co-mai", "gv-anh", "gv-lan"]);
    // The main teacher may still answer, after them; what goes to the management is not theirs.
    classes.upsert("B2.2", { ta: "ta-minh" }, "bql-1");
    expect(p.route("homework", "B2.2")).toEqual(["co-mai", "ta-minh", "gv-lan"]);
    expect(p.route("teaching", "B2.2")).toEqual(["co-mai", "gv-lan", "bql-ha", "bql-thu"]);
    expect(p.route("fees", "B2.2")).toEqual(["bql-ha", "bql-thu"]);
    p.keepMembers("g-gv", []);
    expect(p.askedOf("B2.2")).toBe("gv-lan");
  });
});

describe("People.hours", () => {
  it("defaults to 06:00-23:30 and keeps what is set", () => {
    expect(people.hours("gv-lan")).toEqual({ from: "06:00", to: "23:30" });
    people.setHours("gv-lan", "13:00", "22:00", "bql-ha");
    people.setHours("gv-lan", "14:00", "22:00", "bql-ha");
    expect(people.hours("gv-lan")).toEqual({ from: "14:00", to: "22:00" });
    expect(people.hours("ta-minh")).toEqual({ from: "06:00", to: "23:30" });
  });

  it("refuses a time that is not HH:mm and an end before the start", () => {
    expect(() => people.setHours("gv-lan", "8h", "21:30", "bql-ha")).toThrow();
    expect(() => people.setHours("gv-lan", "22:00", "08:00", "bql-ha")).toThrow(/before/);
    expect(people.hours("gv-lan")).toEqual({ from: "06:00", to: "23:30" });
  });
});

describe("People.route with a chuyên môn per level or for every class", () => {
  it("takes a chuyên môn of the class's level when the class has none of its own", () => {
    t.directory.grantRole("cm-hanh", "chuyen_mon", { classId: "B2" });
    expect(people.route("teaching", "B2.2")).toEqual(["gv-lan", "cm-hanh"]);
    // A class of another level does not reach the B2 chuyên môn.
    classes.upsert("B1.7", { gvId: "gv-anh" }, "bql-1");
    expect(people.route("teaching", "B1.7")).toEqual(["gv-anh", "bql-ha", "bql-thu"]);
  });

  it("prefers the class's own chuyên môn to the level's, and the level's to one for every class", () => {
    t.directory.grantRole("cm-all", "chuyen_mon");
    expect(people.route("progress", "B2.2")).toEqual(["gv-lan", "cm-all"]);
    t.directory.grantRole("cm-hanh", "chuyen_mon", { classId: "B2" });
    expect(people.route("progress", "B2.2")).toEqual(["gv-lan", "cm-hanh"]);
    t.directory.grantRole("cm-son", "chuyen_mon", { classId: "B2.2" });
    expect(people.route("progress", "B2.2")).toEqual(["gv-lan", "cm-son"]);
  });

  it("reads the level from the class code when the class is not in the class table", () => {
    t.directory.grantRole("cm-ie", "chuyen_mon", { classId: "IELTS" });
    expect(people.route("teaching", "IE9")).toEqual(["cm-ie"]);
  });
});

describe("People default hours and DM reachability", () => {
  it("takes the default hours from the given source", () => {
    const p = new People({ db: t.db, clock: t.clock, directory: t.directory, classes, defaultHours: () => ({ from: "07:00", to: "22:00" }) });
    expect(p.hours("gv-lan")).toEqual({ from: "07:00", to: "22:00" });
    p.setHours("gv-lan", "13:00", "21:00", "bql-ha");
    expect(p.hours("gv-lan")).toEqual({ from: "13:00", to: "21:00" });
  });

  it("keeps the list of staff the bot cannot reach by DM, replaced as a whole on each check", () => {
    expect(people.unreachable()).toEqual([]);
    const since = new Date("2026-12-20T02:00:00Z");
    people.setUnreachable([{ personId: "gv-lan", since }, { personId: "ta-minh", since }]);
    expect(people.unreachable()).toEqual([{ personId: "gv-lan", since }, { personId: "ta-minh", since }]);
    people.setUnreachable([{ personId: "ta-minh", since }]);
    expect(people.unreachable()).toEqual([{ personId: "ta-minh", since }]);
    people.setUnreachable([]);
    expect(people.unreachable()).toEqual([]);
  });
});
