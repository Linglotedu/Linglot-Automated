import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { vnDate } from "../time/vn-time.js";
import { outboxFixture } from "./fixture.test-helper.js";
import { Limiter } from "./limiter.js";

const clock = { now: () => new Date("2026-12-18T03:00:00Z") };
let fx: ReturnType<typeof outboxFixture>;
let incoming: Date | undefined;
let limiter: Limiter;
const at = (hh: number, mm: number, ss = 0) => new Date(vnDate(2026, 12, 18, hh, mm).getTime() + ss * 1000);

beforeEach(() => {
  fx = outboxFixture(clock);
  incoming = undefined;
  limiter = new Limiter(fx.db, { settings: fx.settings, lastIncomingAt: () => incoming });
});
afterEach(() => fx.cleanup());

describe("Limiter", () => {
  it("allows at most 6 sends in any minute across threads", () => {
    for (let i = 0; i < 6; i++) {
      const t = at(10, 0, i * 5);
      expect(limiter.canSend(`t${i}`, "staff", t)).toEqual({ ok: true });
      limiter.recordSend(`t${i}`, t);
    }
    const v = limiter.canSend("t9", "staff", at(10, 0, 30));
    expect(v).toMatchObject({ ok: false, reason: "global per-minute limit" });
    expect(v.ok ? undefined : v.retryAt).toEqual(at(10, 1, 0));
  });

  it("keeps 20 seconds between sends to one thread and 3 per 10 minutes", () => {
    limiter.recordSend("t", at(10, 0));
    const early = limiter.canSend("t", "staff", at(10, 0, 10));
    expect(early).toMatchObject({ ok: false, reason: "thread spacing" });
    expect(early.ok ? undefined : early.retryAt).toEqual(at(10, 0, 20));
    expect(limiter.canSend("t", "staff", at(10, 0, 20))).toEqual({ ok: true });
    limiter.recordSend("t", at(10, 0, 20));
    limiter.recordSend("t", at(10, 1));
    const fourth = limiter.canSend("t", "staff", at(10, 2));
    expect(fourth).toMatchObject({ ok: false, reason: "thread 10-minute limit" });
    expect(fourth.ok ? undefined : fourth.retryAt).toEqual(at(10, 10));
  });

  it("stops at 400 sends a day and resumes at Vietnam midnight", () => {
    const stmt = fx.db.prepare("INSERT INTO outbox_sends (thread_id, purpose, at) VALUES (?, 'message', ?)");
    for (let i = 0; i < 400; i++) stmt.run(`t${i}`, at(8, 0, i % 50).toISOString());
    const v = limiter.canSend("fresh", "staff", at(12, 0));
    expect(v).toMatchObject({ ok: false, reason: "global daily limit" });
    expect(v.ok ? undefined : v.retryAt).toEqual(vnDate(2026, 12, 19));
  });

  it("holds family sends in quiet hours until 07:00 (the fixture pins 21:30-07:00), unless the family wrote in the last 10 minutes", () => {
    const v = limiter.canSend("fam", "family", at(23, 40));
    expect(v).toMatchObject({ ok: false, reason: "quiet hours" });
    expect(v.ok ? undefined : v.retryAt).toEqual(vnDate(2026, 12, 19, 7, 0));
    incoming = at(23, 35);
    expect(limiter.canSend("fam", "family", at(23, 40), "message", 1)).toEqual({ ok: true });
    expect(limiter.canSend("fam", "family", at(23, 40), "message", 0)).toEqual({ ok: true });
    expect(limiter.canSend("fam", "family", at(23, 40), "message", 2)).toMatchObject({ ok: false, reason: "quiet hours" });
    expect(limiter.canSend("fam", "family", at(23, 40))).toMatchObject({ ok: false, reason: "quiet hours" });
    expect(limiter.canSend("fam", "family", at(23, 46), "message", 1)).toMatchObject({ ok: false });
    expect(limiter.canSend("boss", "staff", at(23, 46))).toEqual({ ok: true });
    expect(limiter.canSend("ctl", "control", at(23, 50))).toEqual({ ok: true });
  });

  it("holds early-morning family sends until 07:00 the same day", () => {
    const v = limiter.canSend("fam", "family", at(5, 0));
    expect(v.ok ? undefined : v.retryAt).toEqual(at(7, 0));
  });

  it("gives reactions their own budget: 30 a minute and 1500 a day", () => {
    for (let i = 0; i < 30; i++) limiter.recordSend("t", at(10, 0, i), "reaction");
    expect(limiter.canSend("t", "staff", at(10, 0, 31), "reaction")).toMatchObject({ ok: false, reason: "reaction per-minute limit" });
    expect(limiter.canSend("t", "staff", at(10, 0, 31), "message")).toEqual({ ok: true });
    expect(limiter.canSend("t", "staff", at(10, 1, 0), "reaction")).toEqual({ ok: true });
    const stmt = fx.db.prepare("INSERT INTO outbox_sends (thread_id, purpose, at) VALUES ('x', 'reaction', ?)");
    for (let i = 0; i < 1470; i++) stmt.run(at(8, 0).toISOString());
    expect(limiter.canSend("t", "staff", at(12, 0), "reaction")).toMatchObject({ ok: false, reason: "reaction daily limit" });
  });

  it("caps returns at 350 a day and counts them in the message limits", () => {
    const stmt = fx.db.prepare("INSERT INTO outbox_sends (thread_id, purpose, at) VALUES (?, 'return', ?)");
    for (let i = 0; i < 350; i++) stmt.run(`t${i}`, at(8, 0).toISOString());
    expect(limiter.canSend("n", "staff", at(12, 0), "return")).toMatchObject({ ok: false, reason: "return daily limit" });
    expect(limiter.canSend("n", "staff", at(12, 0), "message")).toEqual({ ok: true });
    limiter.recordSend("rt", at(12, 0), "return");
    expect(limiter.canSend("rt", "staff", at(12, 0, 5), "message")).toMatchObject({ ok: false, reason: "thread spacing" });
  });

  it("reports the latest clearing time when several limits apply", () => {
    limiter.recordSend("fam", at(6, 59, 50));
    const v = limiter.canSend("fam", "family", at(6, 59, 55));
    expect(v.ok ? undefined : v.retryAt).toEqual(at(7, 0, 10));
  });
});

describe("Limiter defaults", () => {
  it("allows 40 sends a minute and 40 per thread per 10 minutes, 2 s apart, with no overrides", () => {
    fx.settings.clearOverride("outbox", "globalPerMinute");
    for (const k of ["globalPerMinute", "globalPerDay", "threadSpacingSeconds", "threadPer10Minutes"]) fx.settings.clearOverride("outbox", k);
    for (let i = 0; i < 39; i++) limiter.recordSend("t", at(10, 0, i * 5));
    expect(limiter.canSend("t", "staff", at(10, 3, 20))).toEqual({ ok: true });
    limiter.recordSend("t", at(10, 3, 20));
    expect(limiter.canSend("t", "staff", at(10, 5))).toMatchObject({ ok: false, reason: "thread 10-minute limit" });
    // A reply to someone talking to the account is not held by the thread limits, except in a family thread.
    expect(limiter.canSend("t", "staff", at(10, 5), "message", 1)).toEqual({ ok: true });
    expect(limiter.canSend("t", "family", at(10, 5), "message", 1)).toMatchObject({ ok: false });
    expect(limiter.canSend("other", "staff", at(10, 5))).toEqual({ ok: true });
    limiter.recordSend("s", at(10, 6));
    expect(limiter.canSend("s", "staff", at(10, 6, 1))).toMatchObject({ ok: false, reason: "thread spacing" });
    expect(limiter.canSend("s", "staff", at(10, 6, 2))).toEqual({ ok: true });
  });
});
