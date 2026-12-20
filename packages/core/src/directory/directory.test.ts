import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Db } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { coreMigrations } from "../settings/core-migrations.js";
import { CORE_ROLES, Directory, DirectoryError, type Evidence } from "./directory.js";

let dir: string;
let db: Db;
let now = new Date("2026-12-18T10:00:00Z");
const clock = { now: () => now };
const warnings: Record<string, unknown>[] = [];
let d: Directory;

beforeEach(() => {
  now = new Date("2026-12-18T10:00:00Z");
  warnings.length = 0;
  dir = mkdtempSync(join(tmpdir(), "linglot-dir-"));
  db = openDatabase(join(dir, "d.db"));
  migrate(db, coreMigrations(), { clock, ownerOrder: ["core"] });
  d = new Directory(db, clock, { warn: (o) => warnings.push(o) });
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const ev = (source: Evidence["source"], detail = "x"): Evidence => ({ source, detail, at: now });

describe("groups", () => {
  it("creates, then reports a rename with the previous name", () => {
    expect(d.upsertGroup({ zaloId: "G1", name: "Lớp A - Lan Test", memberCount: 3 })).toEqual({ created: true });
    expect(d.upsertGroup({ zaloId: "G1", name: "Lớp A - Lan Test", memberCount: 4 })).toEqual({ created: false });
    expect(d.group("G1")?.memberCount).toBe(4);
    expect(d.upsertGroup({ zaloId: "G1", name: "Lớp B - Lan Test", memberCount: 4 })).toEqual({
      created: false,
      renamedFrom: "Lớp A - Lan Test",
    });
    expect(d.group("G1")?.name).toBe("Lớp B - Lan Test");
  });

  it("does not treat NFD and NFC spellings of the same name as a rename", () => {
    d.upsertGroup({ zaloId: "G1", name: "Ngọc Hân".normalize("NFC"), memberCount: 1 });
    expect(d.upsertGroup({ zaloId: "G1", name: "Ngọc Hân".normalize("NFD"), memberCount: 1 }).renamedFrom).toBeUndefined();
  });

  it("returns null for an unknown group and defaults the classification to unknown", () => {
    expect(d.group("nope")).toBeNull();
    d.upsertGroup({ zaloId: "G1", name: "n", memberCount: 1 });
    const g = d.group("G1")!;
    expect(g.kind).toBe("unknown");
    expect(g.confirmed).toBe(false);
    expect(g.active).toBe(true);
  });

  it("classifies and groups by class, hiding inactive groups", () => {
    d.upsertGroup({ zaloId: "G1", name: "a", memberCount: 1 });
    d.upsertGroup({ zaloId: "G2", name: "b", memberCount: 1 });
    d.classifyGroup("G1", { kind: "private", classId: "C1", subjectId: "S1", confidence: 0.8, evidence: ev("rule") });
    d.classifyGroup("G2", { kind: "main", classId: "C1", confidence: 0.9, evidence: ev("sheet") });
    expect(d.groupsOfClass("C1").map((g) => g.zaloId).sort()).toEqual(["G1", "G2"]);
    expect(d.group("G1")).toMatchObject({ kind: "private", classId: "C1", subjectId: "S1", confidence: 0.8 });
    d.setGroupActive("G1", false);
    expect(d.groupsOfClass("C1").map((g) => g.zaloId)).toEqual(["G2"]);
    expect(d.group("G1")?.active).toBe(false);
    d.setGroupActive("G1", true);
    expect(d.groupsOfClass("C1")).toHaveLength(2);
  });

  it("keeps a person-confirmed classification against a later rule", () => {
    d.upsertGroup({ zaloId: "G1", name: "a", memberCount: 1 });
    d.classifyGroup("G1", { kind: "private", classId: "C1", confidence: 0.6, evidence: ev("rule") });
    d.classifyGroup("G1", { kind: "main", classId: "C2", confidence: 1, evidence: ev("person", "chị Hoa") });
    expect(d.group("G1")?.confirmed).toBe(true);
    d.classifyGroup("G1", { kind: "private", classId: "C9", confidence: 0.99, evidence: ev("rule") });
    expect(d.group("G1")).toMatchObject({ kind: "main", classId: "C2", confirmed: true });
    expect(warnings).toHaveLength(1);
    d.classifyGroup("G1", { kind: "main", classId: "C3", confidence: 1, evidence: ev("person") });
    expect(d.group("G1")?.classId).toBe("C3");
  });

  it("confirmGroup confirms the current classification and removes it from unconfirmed()", () => {
    d.upsertGroup({ zaloId: "G1", name: "a", memberCount: 1 });
    d.upsertGroup({ zaloId: "G2", name: "b", memberCount: 1 });
    d.upsertGroup({ zaloId: "G3", name: "c", memberCount: 1 });
    d.classifyGroup("G1", { kind: "private", classId: "C1", confidence: 0.6, evidence: ev("ai") });
    d.setGroupActive("G3", false);
    expect(d.unconfirmed().map((g) => g.zaloId).sort()).toEqual(["G1", "G2"]);
    now = new Date("2026-12-18T11:00:00Z");
    d.confirmGroup("G1", "Hoa Test");
    const g = d.group("G1")!;
    expect(g).toMatchObject({ confirmed: true, kind: "private", classId: "C1", confidence: 1 });
    expect(g.evidence).toMatchObject({ source: "person" });
    expect(g.evidence?.detail).toContain("Hoa Test");
    expect(g.evidence?.at).toEqual(now);
    expect(d.unconfirmed().map((x) => x.zaloId)).toEqual(["G2"]);
    expect(() => d.confirmGroup("missing", "x")).toThrow();
  });

  it("lists active groups and the active groups of one subject", () => {
    d.upsertGroup({ zaloId: "G1", name: "a", memberCount: 1 });
    d.upsertGroup({ zaloId: "G2", name: "b", memberCount: 1 });
    d.upsertGroup({ zaloId: "G3", name: "c", memberCount: 1 });
    d.classifyGroup("G1", { kind: "private", classId: "C1", subjectId: "S1", confidence: 0.6, evidence: ev("rule") });
    d.classifyGroup("G3", { kind: "private", classId: "C1", subjectId: "S1", confidence: 0.6, evidence: ev("rule") });
    d.setGroupActive("G3", false);
    expect(d.activeGroups().map((g) => g.zaloId)).toEqual(["G1", "G2"]);
    expect(d.groupsOfSubject("S1").map((g) => g.zaloId)).toEqual(["G1"]);
    expect(d.groupsOfSubject("none")).toEqual([]);
  });

  it("refuses to confirm an unclassified group, so it stays unconfirmed and classifiable", () => {
    d.upsertGroup({ zaloId: "G1", name: "a", memberCount: 1 });
    expect(() => d.confirmGroup("G1", "Hoa Test")).toThrow(DirectoryError);
    expect(() => d.confirmGroup("G1", "Hoa Test")).toThrow(/no classification/);
    expect(d.group("G1")?.confirmed).toBe(false);
    d.classifyGroup("G1", { kind: "main", classId: "C1", confidence: 0.5, evidence: ev("rule") });
    expect(d.group("G1")?.kind).toBe("main");
  });

  it("throws when classifying an unknown group and warns when deactivating one", () => {
    expect(() => d.classifyGroup("nope", { kind: "main", confidence: 1, evidence: ev("rule") })).toThrow(DirectoryError);
    d.setGroupActive("nope", false);
    expect(warnings).toHaveLength(1);
  });
});

describe("roles", () => {
  it("exposes the core roles and rejects unregistered ones until a pack registers them", () => {
    expect(CORE_ROLES).toEqual(["admin", "bql", "owner", "staff"]);
    expect(() => d.grantRole("U1", "gv")).toThrow(/gv/);
    d.registerRoles(["gv", "ta"]);
    d.grantRole("U1", "gv", { classId: "C1" });
    d.grantRole("U1", "gv", { classId: "C1" });
    d.grantRole("U1", "staff");
    expect(d.rolesOf("U1")).toEqual(expect.arrayContaining([{ role: "gv", classId: "C1" }, { role: "staff" }]));
    expect(d.rolesOf("U1")).toHaveLength(2);
    d.revokeRole("U1", "gv", { classId: "C1" });
    expect(d.rolesOf("U1")).toEqual([{ role: "staff" }]);
    expect(d.rolesOf("nobody")).toEqual([]);
  });

  it("hasRole honours class scope", () => {
    d.registerRoles(["gv"]);
    d.grantRole("U1", "gv", { classId: "C1" });
    d.grantRole("U2", "admin");
    expect(d.hasRole("U1", "gv", "C1")).toBe(true);
    expect(d.hasRole("U1", "gv", "C2")).toBe(false);
    expect(d.hasRole("U1", "gv")).toBe(false);
    expect(d.hasRole("U2", "admin", "C2")).toBe(true);
    expect(d.hasRole("U2", "admin")).toBe(true);
    expect(d.hasRole("U2", "bql")).toBe(false);
  });

  it("sets member roles and never lets another source replace a person-confirmed one", () => {
    d.registerRoles(["hs", "ph"]);
    d.upsertGroup({ zaloId: "G1", name: "a", memberCount: 2 });
    expect(() => d.setMemberRole("G1", "U1", { role: "zzz", confidence: 1, evidence: ev("rule") })).toThrow(/zzz/);
    d.setMemberRole("G1", "U1", { role: "hs", subjectId: "S1", confidence: 0.6, evidence: ev("ai") });
    expect(d.memberRole("G1", "U1")).toMatchObject({ role: "hs", subjectId: "S1" });
    d.setMemberRole("G1", "U1", { role: "ph", subjectId: "S1", confidence: 1, evidence: ev("person") });
    d.setMemberRole("G1", "U1", { role: "hs", confidence: 0.99, evidence: ev("rule") });
    expect(d.memberRole("G1", "U1")).toMatchObject({ role: "ph", confirmed: true });
    expect(warnings).toHaveLength(1);
    expect(d.membersOf("G1")).toHaveLength(1);
  });
});
