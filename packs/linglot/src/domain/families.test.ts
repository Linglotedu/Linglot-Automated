import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { Families } from "./families.js";

let t: DomainDb;
let families: Families;
const at = new Date("2026-12-20T03:00:00Z");

beforeEach(() => {
  t = domainDb(at);
  families = new Families({ db: t.db, clock: t.clock, directory: t.directory });
});
afterEach(() => t.close());

function pg(zaloId: string, studentId: string, source: "sheet" | "person", kind: "private" | "one_to_one" = "private"): void {
  t.directory.upsertGroup({ zaloId, name: zaloId, memberCount: 3 });
  t.directory.classifyGroup(zaloId, { kind, classId: "B2.2", subjectId: studentId, confidence: source === "person" ? 1 : 0.95, evidence: { source, detail: "test", at } });
}

describe("Families", () => {
  it("knows the child of a family thread only when a person confirmed the mapping (M23)", () => {
    pg("g-pg-b2-2-minh", "st-minh", "sheet");
    expect(families.childOf("g-pg-b2-2-minh")).toBeUndefined();
    expect(families.familyOf("st-minh")).toBeUndefined();
    t.directory.confirmGroup("g-pg-b2-2-minh", "bql-ha");
    expect(families.childOf("g-pg-b2-2-minh")).toEqual({ studentId: "st-minh", classId: "B2.2" });
    expect(families.familyOf("st-minh")).toEqual({ threadId: "g-pg-b2-2-minh", classId: "B2.2" });
    pg("g-1-1-an", "st-an", "person", "one_to_one");
    expect(families.childOf("g-1-1-an")).toEqual({ studentId: "st-an", classId: "B2.2" });
    expect(families.childOf("g-unknown")).toBeUndefined();
  });

  it("guesses nothing for an inactive group or a student with two confirmed threads", () => {
    pg("g-pg-b2-2-minh", "st-minh", "person");
    pg("g-pg-b2-2-minh-2", "st-minh", "person");
    expect(families.familyOf("st-minh")).toBeUndefined();
    t.directory.setGroupActive("g-pg-b2-2-minh-2", false);
    expect(families.childOf("g-pg-b2-2-minh-2")).toBeUndefined();
    expect(families.familyOf("st-minh")).toEqual({ threadId: "g-pg-b2-2-minh", classId: "B2.2" });
  });

  it("pauses until a time, keeps a longer pause, and resumes", () => {
    const in48h = new Date(at.getTime() + 48 * 3_600_000);
    const week = new Date(at.getTime() + 7 * 86_400_000);
    families.pause("st-minh", week, "gv-lan", "ốm cả tuần");
    families.pause("st-minh", in48h, "family-notice", "absence");
    expect(families.pauseOf("st-minh")).toEqual({ studentId: "st-minh", until: week, by: "gv-lan", reason: "ốm cả tuần", at });
    expect(families.resume("st-minh", "gv-lan")).toBe(true);
    expect(families.pausedUntil("st-minh")).toBeUndefined();
    expect(families.resume("st-minh", "gv-lan")).toBe(false);
    families.pause("st-minh", in48h, "family-notice", "absence");
    expect(families.pausedUntil("st-minh")).toEqual(in48h);
    t.clock.set(in48h);
    expect(families.pausedUntil("st-minh")).toBeUndefined();
  });
});
