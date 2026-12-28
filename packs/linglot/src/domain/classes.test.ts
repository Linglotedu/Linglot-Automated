import { lintAdditive } from "@linglot/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { packMigrations } from "../migrations.js";
import { ClassStore } from "./classes.js";

let t: DomainDb;
let classes: ClassStore;

beforeEach(() => {
  t = domainDb();
  classes = new ClassStore({ db: t.db, clock: t.clock, directory: t.directory, emit: t.emit });
});
afterEach(() => t.close());

const ev = () => ({ source: "person" as const, detail: "test", at: t.clock.now() });

function mainGroup(zaloId: string, classId: string, kind: "main" | "one_to_one" = "main", name = `Lớp ${classId} - Cô Lan`): void {
  t.directory.upsertGroup({ zaloId, name, memberCount: 12 });
  t.directory.classifyGroup(zaloId, { kind, classId, confidence: 1, evidence: ev() });
}

describe("pack migrations", () => {
  it("are additive", () => {
    for (const m of packMigrations) expect(lintAdditive(m.sql)).toEqual([]);
  });
});

describe("ClassStore", () => {
  it("creates a class with its defaults and the level read from the id", () => {
    const c = classes.upsert("B2.2", {}, "bql-1");
    expect(c).toEqual({ id: "B2.2", level: "B2", kind: "group", ta: "bot", status: "active", cycleLength: 24, cycleOffset: 0 });
    expect(classes.get("B2.2")).toEqual(c);
    expect(classes.get("B9.9")).toBeUndefined();
    expect(classes.upsert("IE4", {}, "bql-1").level).toBe("IELTS");
  });

  it("lists classes, filtered by status", () => {
    classes.upsert("B2.2", {}, "bql-1");
    classes.upsert("B1.7", { status: "paused" }, "bql-1");
    expect(classes.list().map((c) => c.id)).toEqual(["B1.7", "B2.2"]);
    expect(classes.list({ status: "active" }).map((c) => c.id)).toEqual(["B2.2"]);
  });

  it("mirrors the GV as the class-scoped gv role and revokes it from the previous GV", () => {
    classes.upsert("B2.2", { gvId: "gv-lan" }, "bql-1");
    expect(t.directory.hasRole("gv-lan", "gv", "B2.2")).toBe(true);
    expect(t.directory.hasRole("gv-lan", "gv", "B1.7")).toBe(false);
    classes.upsert("B2.2", { gvId: "gv-anh" }, "bql-1");
    expect(t.directory.hasRole("gv-anh", "gv", "B2.2")).toBe(true);
    expect(t.directory.hasRole("gv-lan", "gv", "B2.2")).toBe(false);
    expect(classes.get("B2.2")?.gvId).toBe("gv-anh");
  });

  it("mirrors a human TA as the ta role, and the bot as TA holds no role", () => {
    classes.upsert("B2.2", { ta: "ta-minh" }, "bql-1");
    expect(t.directory.hasRole("ta-minh", "ta", "B2.2")).toBe(true);
    classes.upsert("B2.2", { ta: "bot" }, "bql-1");
    expect(t.directory.hasRole("ta-minh", "ta", "B2.2")).toBe(false);
    expect(t.directory.rolesOf("bot")).toEqual([]);
  });

  it("emits class.changed for every change and nothing for a repeat", () => {
    classes.upsert("B2.2", { gvId: "gv-lan" }, "bql-1");
    classes.upsert("B2.2", { gvId: "gv-lan" }, "bql-1");
    classes.setSlots("B2.2", [{ weekday: 1, start: "20:00", durationMin: 105 }], "2026-12-21", "bql-1");
    classes.addBreak("B2.2", "2026-12-24", "2026-12-31", "Nghỉ Tết", "bql-1");
    classes.addBreak("B2.2", "2026-12-24", "2026-12-31", "Nghỉ Tết", "bql-1");
    expect(t.emitted.filter((e) => e.name === "class.changed").map((e) => e.payload)).toEqual([
      { classId: "B2.2", fields: ["created", "gvId"], by: "bql-1" },
      { classId: "B2.2", fields: ["slots"], by: "bql-1" },
      { classId: "B2.2", fields: ["breaks"], by: "bql-1" },
    ]);
    expect(classes.breaksOf("B2.2")).toEqual([{ from: "2026-12-24", to: "2026-12-31", reason: "Nghỉ Tết" }]);
  });

  it("keeps one break for days that meet: the first or last day said again gives it new dates, one day in it changes nothing", () => {
    classes.upsert("B2.2", {}, "bql-1");
    const after = (from: string, to: string, reason = ""): unknown => {
      classes.addBreak("B2.2", from, to, reason, "bql-1");
      return classes.breaksOf("B2.2");
    };
    expect(after("2026-12-31", "2027-01-03", "Tết Dương lịch")).toEqual([{ from: "2026-12-31", to: "2027-01-03", reason: "Tết Dương lịch" }]);
    // "chỉ nghỉ đến hết 2/1 thôi"
    expect(after("2026-12-31", "2027-01-02")).toEqual([{ from: "2026-12-31", to: "2027-01-02", reason: "Tết Dương lịch" }]);
    // "thứ 6 này lớp nghỉ", said within it
    expect(after("2027-01-01", "2027-01-01", "GV ốm")).toEqual([{ from: "2026-12-31", to: "2027-01-02", reason: "Tết Dương lịch" }]);
    // Days that reach out of it on one side
    expect(after("2027-01-01", "2027-01-05")).toEqual([{ from: "2026-12-31", to: "2027-01-05", reason: "Tết Dương lịch" }]);
    // Days that touch none
    expect(after("2027-02-14", "2027-02-20", "Tết")).toEqual([{ from: "2026-12-31", to: "2027-01-05", reason: "Tết Dương lịch" }, { from: "2027-02-14", to: "2027-02-20", reason: "Tết" }]);
    expect(() => classes.addBreak("B2.2", "2027-03-02", "2027-03-01", "", "bql-1")).toThrow();
  });

  it("takes days out of a break: at its end, in its middle, or all of it", () => {
    classes.upsert("B2.2", {}, "bql-1");
    classes.addBreak("B2.2", "2026-12-24", "2026-12-31", "Nghỉ lễ", "bql-1");
    classes.endBreak("B2.2", "2026-12-28", "2026-12-28", "bql-1");
    expect(classes.breaksOf("B2.2")).toEqual([{ from: "2026-12-24", to: "2026-12-27", reason: "Nghỉ lễ" }, { from: "2026-12-29", to: "2026-12-31", reason: "Nghỉ lễ" }]);
    expect(["2026-12-23", "2026-12-24", "2026-12-28", "2026-12-31", "2027-01-01"].map((d) => classes.offOn("B2.2", d))).toEqual([false, true, false, true, false]);
    classes.endBreak("B2.2", "2026-12-30", "2027-01-02", "bql-1");
    expect(classes.breaksOf("B2.2").at(-1)).toEqual({ from: "2026-12-29", to: "2026-12-29", reason: "Nghỉ lễ" });
    const told = t.emitted.length;
    classes.endBreak("B2.2", "2027-02-01", "2027-02-02", "bql-1");
    expect(t.emitted).toHaveLength(told);
    classes.endBreak("B2.2", "2026-12-01", "2026-12-31", "bql-1");
    expect(classes.breaksOf("B2.2")).toEqual([]);
  });

  it("gives the slots in force on a date, and a new timetable from its first day", () => {
    classes.upsert("B2.2", {}, "bql-1");
    classes.setSlots("B2.2", [{ weekday: 1, start: "20:00", durationMin: 105 }, { weekday: 4, start: "20:00", durationMin: 105 }], "2026-12-01", "bql-1");
    classes.setSlots("B2.2", [{ weekday: 4, start: "19:30", durationMin: 90 }], "2026-12-31", "bql-1");
    expect(classes.slotsOn("B2.2", "2026-12-21")).toEqual([{ weekday: 1, start: "20:00", durationMin: 105 }]);
    expect(classes.slotsOn("B2.2", "2026-12-24")).toEqual([{ weekday: 4, start: "20:00", durationMin: 105 }]);
    expect(classes.slotsOn("B2.2", "2026-12-31")).toEqual([{ weekday: 4, start: "19:30", durationMin: 90 }]);
    expect(classes.slotsOn("B2.2", "2027-01-04")).toEqual([]);
  });

  it("refuses a slot with an impossible time", () => {
    classes.upsert("B2.2", {}, "bql-1");
    expect(() => classes.setSlots("B2.2", [{ weekday: 1, start: "25:00", durationMin: 105 }], "2026-12-21", "bql-1")).toThrow();
  });
});

describe("mainGroupOf", () => {
  beforeEach(() => {
    classes.upsert("B2.2", {}, "bql-1");
  });

  it("is ok for one active main group", () => {
    mainGroup("g-chinh-b2-2", "B2.2");
    t.directory.upsertGroup({ zaloId: "g-rieng-b2-2", name: "B2.2 riêng", memberCount: 3 });
    t.directory.classifyGroup("g-rieng-b2-2", { kind: "private", classId: "B2.2", confidence: 1, evidence: ev() });
    expect(classes.mainGroupOf("B2.2")).toEqual({ ok: true, groupId: "g-chinh-b2-2" });
  });

  it("refuses, in Vietnamese and English, when the class has no main group", () => {
    const r = classes.mainGroupOf("B2.2");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason.vi).toContain("B2.2");
    expect(r.reason.vi).toContain("chưa có nhóm chính");
    expect(r.reason.en).toContain("no active main group");
  });

  it("refuses when the class has two main groups, and names them", () => {
    mainGroup("g-chinh-b2-2", "B2.2", "main", "Lớp B2.2 - Cô Lan");
    mainGroup("g-chinh-b2-2-cu", "B2.2", "main", "Lớp B2.2 (cũ)");
    const r = classes.mainGroupOf("B2.2");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason.vi).toContain("2 nhóm chính");
    expect(r.reason.vi).toContain("Lớp B2.2 (cũ)");
    expect(r.reason.en).toContain("2 main groups");
  });

  it("refuses when the only main group is inactive", () => {
    mainGroup("g-chinh-b2-2", "B2.2");
    t.directory.setGroupActive("g-chinh-b2-2", false);
    const r = classes.mainGroupOf("B2.2");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason.vi).toContain("chưa có nhóm chính");
    expect(r.reason.en).toContain("no active main group");
  });

  it("takes the 1-1 group of a one_to_one class as its main group", () => {
    classes.upsert("B1.9", { kind: "one_to_one" }, "bql-1");
    mainGroup("g-11-b1-9", "B1.9", "one_to_one");
    expect(classes.mainGroupOf("B1.9")).toEqual({ ok: true, groupId: "g-11-b1-9" });
    mainGroup("g-chinh-b1-9", "B1.9", "main");
    expect(classes.mainGroupOf("B1.9")).toEqual({ ok: true, groupId: "g-11-b1-9" });
  });

  describe("a class of one learner", () => {
    const chat = (name: string): unknown => t.directory.upsertGroup({ zaloId: `g ${name}`, name, memberCount: 3 });

    it("is there once a 1-1 group is named after the learner, and is found however it is said", () => {
      expect(classes.possible("Minh Anh 1-1")).toBe(false);
      chat("GV- MINH ÁNH 1-1");
      chat("IELTS- Minh Ánh 1-1");
      chat("B2 QUOC HUY 1-1");
      chat("GV Quốc Huy 1-1");
      chat("IELTS online 1-1");
      for (const said of ["Minh Ánh 1-1", "Minh Anh 1-1", "MINH ANH", "Ánh 1-1", "Nguyễn Minh Ánh 1-1"]) expect(classes.named(said), said).toBe("Minh Ánh 1-1");
      // The fuller spelling of the two groups is the learner's name.
      expect(classes.named("Quoc Huy 1-1")).toBe("Quốc Huy 1-1");
      // Two learners, or nobody: it stays as it was said.
      for (const said of ["1-1", "Bảo Châu 1-1", "B2.2", "Z9.9"]) expect(classes.named(said), said).toBe(said);
      expect(["Minh Ánh 1-1", "Bảo Châu 1-1", "Online 1-1", "B2.2", "Z9.9"].map((id) => classes.possible(id))).toEqual([true, false, false, true, false]);
      expect(classes.oneToOnesIn("lớp minh anh tuần này nghỉ")).toEqual(["Minh Ánh 1-1"]);
      expect(classes.oneToOnesIn("cô Minh Ánh nghỉ")).toEqual([]);
    });

    it("is made with one learner's kind and the level its group's name says, else IELTS", () => {
      chat("IELTS- MINH ANH 1-1");
      chat("B2 Quốc Huy 1-1");
      expect(classes.ensure("Minh Anh 1-1", "bql-1")).toMatchObject({ kind: "one_to_one", level: "IELTS", status: "active" });
      expect(classes.ensure("Quốc Huy 1-1", "bql-1")).toMatchObject({ kind: "one_to_one", level: "B2" });
      expect(classes.isGroup("Minh Anh 1-1")).toBe(false);
      expect(classes.isGroup("B1.9")).toBe(true);
    });

    it("keeps two learners apart whose names differ in accents only", () => {
      chat("IELTS- MINH ANH 1-1");
      chat("IELTS- MINH ÁNH 1-1");
      const apart = (): void => {
        expect(classes.named("Minh Ánh 1-1")).toBe("Minh Ánh 1-1");
        expect(classes.named("Minh Anh 1-1")).toBe("Minh Anh 1-1");
      };
      apart();
      classes.ensure("Minh Anh 1-1", "bql-1");
      apart();
      // One whose chat is spelt otherwise than the class is still one learner.
      chat("IELTS- QUOC HUY 1-1");
      chat("GV Quốc Huy 1-1");
      classes.ensure("Quốc Huy 1-1", "bql-1");
      expect(classes.named("Quoc Huy 1-1")).toBe("Quốc Huy 1-1");
    });
  });
});
