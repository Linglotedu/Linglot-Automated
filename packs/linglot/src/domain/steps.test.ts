import { DbAccessError, guardDb, type FeatureDb } from "@linglot/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { STEPS_TABLE_SQL, StepLedger } from "./steps.js";

let t: DomainDb;
let db: FeatureDb;
let logged: { obj: Record<string, unknown>; msg?: string }[];

const T = (iso: string) => new Date(iso);
const KEY = "reminders:saturday:B2.2:2026-W52";
const DUE = T("2026-12-26T10:00:00Z"); // Saturday 17:00 Vietnam time
const UNTIL = T("2026-12-26T13:00:00Z"); // Saturday 20:00
const win = (now: Date) => ({ dueAt: DUE, until: UNTIL, now });

const opts = () => ({ clock: t.clock, log: { warn: (obj: Record<string, unknown>, msg?: string) => void logged.push({ obj, ...(msg === undefined ? {} : { msg }) }) } });
const ledger = () => new StepLedger(db, "f_test_steps", opts());

beforeEach(() => {
  t = domainDb();
  t.db.exec(STEPS_TABLE_SQL("f_test_steps"));
  t.db.exec(STEPS_TABLE_SQL("f_other_steps"));
  db = guardDb(t.db, { owned: new Set(["f_test_steps"]), packPrefix: "p_linglot_" });
  logged = [];
});
afterEach(() => t.close());

describe("StepLedger", () => {
  it("is not yet due before dueAt and records nothing", () => {
    const l = ledger();
    expect(l.claim(KEY, win(T("2026-12-26T09:59:00Z")))).toBe("not-yet");
    expect(t.db.prepare("SELECT COUNT(*) AS n FROM f_test_steps").get()).toEqual({ n: 0 });
  });

  it("runs once inside its window, then answers done", () => {
    const l = ledger();
    expect(l.claim(KEY, win(DUE))).toBe("run");
    expect(l.claim(KEY, win(T("2026-12-26T10:01:00Z")))).toBe("done");
    l.finish(KEY, "done");
    expect(l.claim(KEY, win(T("2026-12-26T10:02:00Z")))).toBe("done");
    expect(l.claim(KEY, win(T("2026-12-27T10:02:00Z")))).toBe("done");
    expect(t.db.prepare("SELECT key, state FROM f_test_steps").all()).toEqual([{ key: KEY, state: "done" }]);
    expect(logged).toEqual([]);
  });

  it("never retries a failed step", () => {
    const l = ledger();
    expect(l.claim(KEY, win(DUE))).toBe("run");
    l.finish(KEY, "failed", "no main group");
    expect(l.claim(KEY, win(T("2026-12-26T10:05:00Z")))).toBe("done");
    expect(t.db.prepare("SELECT state, note FROM f_test_steps").get()).toEqual({ state: "failed", note: "no main group" });
  });

  it("skips a step whose window closed before it ran, and lists it", () => {
    const l = ledger();
    expect(l.claim(KEY, win(UNTIL))).toBe("skipped");
    expect(l.claim(KEY, win(T("2026-12-26T14:00:00Z")))).toBe("skipped");
    expect(l.claim("reminders:saturday:B1.7:2026-W52", win(T("2026-12-26T11:00:00Z")))).toBe("run");
    expect(l.skippedSince(T("2026-12-26T00:00:00Z"))).toEqual([{ key: KEY, dueAt: DUE }]);
    expect(l.skippedSince(T("2026-12-27T00:00:00Z"))).toEqual([]);
  });

  it("never runs again a step left running by a crash (RF-1), and says so in the log once", () => {
    expect(ledger().claim(KEY, win(DUE))).toBe("run");
    // The bot stops here, before finish(); a new process opens a new ledger.
    const after = ledger();
    expect(after.claim(KEY, win(T("2026-12-26T10:03:00Z")))).toBe("done");
    expect(after.claim(KEY, win(T("2026-12-26T10:04:00Z")))).toBe("done");
    expect(logged).toHaveLength(1);
    expect(logged[0]?.obj).toMatchObject({ key: KEY });
    expect(t.db.prepare("SELECT state FROM f_test_steps").get()).toEqual({ state: "interrupted" });
    // Not listed as skipped: it may have reached the group before the bot stopped.
    expect(after.skippedSince(T("2026-12-26T00:00:00Z"))).toEqual([]);
  });

  it("records a step a person did, with who and when, and the bot does not run it", () => {
    const l = ledger();
    l.markByPerson(KEY, "ta-minh", T("2026-12-26T09:30:00Z"));
    expect(l.claim(KEY, win(DUE))).toBe("done");
    expect(t.db.prepare("SELECT state, \"by\", at FROM f_test_steps").get()).toEqual({ state: "by-person", by: "ta-minh", at: "2026-12-26T09:30:00.000Z" });
  });

  it("keeps a step the bot already did when a person does it too", () => {
    const l = ledger();
    l.claim(KEY, win(DUE));
    l.finish(KEY, "done");
    l.markByPerson(KEY, "ta-minh", T("2026-12-26T10:30:00Z"));
    expect(t.db.prepare("SELECT state FROM f_test_steps").get()).toEqual({ state: "done" });
  });

  it("refuses a window that ends before it starts", () => {
    expect(() => ledger().claim(KEY, { dueAt: UNTIL, until: DUE, now: DUE })).toThrow(/window/);
  });

  it("writes only the feature's own table", () => {
    expect(() => new StepLedger(db, "f_other_steps", opts()).claim(KEY, win(DUE))).toThrow(DbAccessError);
    expect(() => new StepLedger(db, "f_test_steps; DROP TABLE x", opts())).toThrow(/table/);
  });
});
