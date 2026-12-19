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

  it("gives the class's GV", () => {
    expect(people.gvOf("B2.2")).toBe("gv-lan");
    classes.upsert("B1.7", {}, "bql-1");
    expect(people.gvOf("B1.7")).toBeUndefined();
    expect(people.gvOf("B9.9")).toBeUndefined();
  });
});

describe("People.hours", () => {
  it("defaults to 08:00-21:30 and keeps what is set", () => {
    expect(people.hours("gv-lan")).toEqual({ from: "08:00", to: "21:30" });
    people.setHours("gv-lan", "13:00", "22:00", "bql-ha");
    people.setHours("gv-lan", "14:00", "22:00", "bql-ha");
    expect(people.hours("gv-lan")).toEqual({ from: "14:00", to: "22:00" });
    expect(people.hours("ta-minh")).toEqual({ from: "08:00", to: "21:30" });
  });

  it("refuses a time that is not HH:mm and an end before the start", () => {
    expect(() => people.setHours("gv-lan", "8h", "21:30", "bql-ha")).toThrow();
    expect(() => people.setHours("gv-lan", "22:00", "08:00", "bql-ha")).toThrow(/before/);
    expect(people.hours("gv-lan")).toEqual({ from: "08:00", to: "21:30" });
  });
});
