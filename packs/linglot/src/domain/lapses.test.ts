import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { LapseLog } from "./lapses.js";

let t: DomainDb;
let lapses: LapseLog;

beforeEach(() => {
  t = domainDb(new Date("2026-12-21T13:00:00Z"));
  lapses = new LapseLog({ db: t.db, clock: t.clock, emit: t.emit });
});
afterEach(() => t.close());

const fact = (o: Partial<Parameters<LapseLog["observe"]>[0]> = {}) => ({
  personId: "gv-lan",
  classId: "B2.2",
  rule: "Điều 22: Gửi link Zoom muộn",
  subjectKey: "B2.2-2026-12-21-2000",
  evidence: "Link gửi lúc 19:58",
  coveredByBot: false,
  shadow: false,
  ...o,
});

describe("LapseLog", () => {
  it("records a fact once per rule, person and subject, and emits it once", () => {
    expect(lapses.observe(fact())).toBe(true);
    expect(lapses.observe(fact({ evidence: "lần hai" }))).toBe(false);
    expect(lapses.observe(fact({ subjectKey: "B2.2-2026-12-28-2000" }))).toBe(true);
    expect(lapses.observe(fact({ personId: "gv-anh" }))).toBe(true);
    expect(t.emitted.filter((e) => e.name === "lapse.observed")).toHaveLength(3);
    expect(t.emitted[0]?.payload).toEqual({ personId: "gv-lan", classId: "B2.2", rule: "Điều 22: Gửi link Zoom muộn", subjectKey: "B2.2-2026-12-21-2000", coveredByBot: false, shadow: false });
  });

  it("lists facts since a time, leaving out shadow facts unless asked", () => {
    lapses.observe(fact());
    t.clock.set(new Date("2026-12-22T13:00:00Z"));
    const noClass: Parameters<LapseLog["observe"]>[0] = fact({ subjectKey: "s2", shadow: true, coveredByBot: true });
    delete noClass.classId;
    lapses.observe(noClass);
    const all = lapses.since(new Date("2026-12-21T00:00:00Z"), { includeShadow: true });
    expect(all.map((f) => f.subjectKey)).toEqual(["B2.2-2026-12-21-2000", "s2"]);
    expect(all[1]).toMatchObject({ personId: "gv-lan", rule: "Điều 22: Gửi link Zoom muộn", coveredByBot: true, shadow: true, observedAt: new Date("2026-12-22T13:00:00Z") });
    expect(all[1]?.classId).toBeUndefined();
    expect(lapses.since(new Date("2026-12-21T00:00:00Z")).map((f) => f.subjectKey)).toEqual(["B2.2-2026-12-21-2000"]);
    expect(lapses.since(new Date("2026-12-22T00:00:00Z"), { includeShadow: true }).map((f) => f.subjectKey)).toEqual(["s2"]);
  });

  it("adds to the evidence of a fact already recorded", () => {
    lapses.observe(fact());
    expect(lapses.addEvidence({ rule: fact().rule, personId: "gv-lan", subjectKey: fact().subjectKey }, "Báo cáo nhận lúc 23:10")).toBe(true);
    expect(lapses.addEvidence({ rule: fact().rule, personId: "gv-anh", subjectKey: fact().subjectKey }, "x")).toBe(false);
    expect(lapses.since(new Date(0), { includeShadow: true })[0]?.evidence).toBe("Link gửi lúc 19:58. Báo cáo nhận lúc 23:10");
  });

  it("never stores an amount", () => {
    lapses.observe(fact());
    const cols = (t.db.prepare("SELECT name FROM pragma_table_info('p_linglot_lapses')").all() as { name: string }[]).map((c) => c.name);
    expect(cols.filter((c) => /amount|fine|money|vnd/i.test(c))).toEqual([]);
    expect(Object.keys(lapses.since(new Date(0))[0] ?? {}).filter((k) => /amount|fine/i.test(k))).toEqual([]);
  });
});
