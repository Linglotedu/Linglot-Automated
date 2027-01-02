import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/database.js";
import { purgeDrafts } from "./drafts.js";
import { outboxFixture } from "./fixture.test-helper.js";
import { Outbox, UNSEEN, type EnqueueOptions } from "./outbox.js";

let now = new Date("2026-12-18T03:00:00Z");
const clock = { now: () => now };
let fx: ReturnType<typeof outboxFixture>;
let db: Db;
let outbox: Outbox;

beforeEach(() => {
  now = new Date("2026-12-18T03:00:00Z");
  fx = outboxFixture(clock);
  db = fx.db;
  outbox = new Outbox(db, { clock, settings: fx.settings });
});
afterEach(() => fx.cleanup());

const msg = (text: string, threadId = "g1") => ({ threadId, threadKind: "group" as const, text });
const opts = (key: string, over: Partial<EnqueueOptions> = {}): EnqueueOptions => ({
  priority: 1, idempotencyKey: key, feature: "t", correlationId: "c1", ...over,
});

describe("Outbox", () => {
  it("stores one row for the same idempotency key and reports the duplicate", () => {
    const a = outbox.enqueue(msg("a"), opts("k1"));
    const b = outbox.enqueue(msg("a"), opts("k1"));
    expect(a).toMatchObject({ duplicate: false, dropped: false });
    expect(b).toEqual({ id: a.id, duplicate: true, dropped: false });
    expect(outbox.pending()).toHaveLength(1);
  });

  it("lists what people sent as him from the dashboard: sent ones only, for as long as asked", () => {
    outbox.enqueue(msg("từ trang quản lý"), opts("p1", { feature: "core-admin" }));
    outbox.enqueue(msg("còn chờ"), opts("p2", { feature: "core-admin" }));
    outbox.enqueue(msg("của một tính năng"), opts("p3"));
    db.prepare("UPDATE outbox SET state = 'sent', sent_at = ? WHERE idempotency_key IN ('p1', 'p3')").run(now.toISOString());
    expect(outbox.sentFromDashboard(now)).toEqual([{ threadId: "g1", at: now, text: "từ trang quản lý" }]);
    expect(outbox.sentFromDashboard(new Date(now.getTime() + 1))).toEqual([]);
  });

  it("tells what went into a group lately, also what Zalo showed to nobody", () => {
    for (const [i, text] of ["cũ", "một", "hai", "ba"].entries()) outbox.enqueue(msg(text), opts(`s${i}`));
    db.prepare("UPDATE outbox SET state = 'sent', updated_at = ?").run(now.toISOString());
    db.prepare("UPDATE outbox SET state = 'skipped', reason = ? WHERE idempotency_key = 's2'").run(UNSEEN);
    outbox.enqueue(msg("còn chờ"), opts("s4"));
    expect(outbox.sentInto(["g1"], now).map((m) => [m.text, m.unseen])).toEqual([["một", false], ["hai", true], ["ba", false]]);
    expect(outbox.sentInto(["g1"], new Date(now.getTime() + 1))).toEqual([]);
    expect(outbox.sentInto(["g2"], now)).toEqual([]);
  });

  it("treats a cancelled key as used", () => {
    const a = outbox.enqueue(msg("a"), opts("k1"));
    outbox.cancel(a.id, "no longer needed");
    expect(outbox.get(a.id)).toMatchObject({ state: "cancelled", reason: "no longer needed" });
    expect(outbox.enqueue(msg("a"), opts("k1")).duplicate).toBe(true);
  });

  it("lets a draft row share a key with a real one (partial unique index)", () => {
    db.prepare(
      `INSERT INTO outbox (id, thread_id, thread_kind, message_json, priority, idempotency_key, part_group, feature, correlation_id, state, created_at, updated_at)
       VALUES ('d1', 'g1', 'group', '{}', 1, 'kd', 'kd', 't', 'c', 'draft', 'x', 'x')`,
    ).run();
    expect(outbox.enqueue(msg("a"), opts("kd")).duplicate).toBe(false);
  });

  it("lets old drafts go and nothing else", () => {
    outbox.enqueue(msg("nháp cũ"), opts("d1", { forceDraft: true }));
    outbox.enqueue(msg("tin thật"), opts("k1"));
    now = new Date(now.getTime() + 25 * 3_600_000);
    outbox.enqueue(msg("nháp mới"), opts("d2", { forceDraft: true }));
    expect(purgeDrafts(db, new Date(now.getTime() - 24 * 3_600_000))).toBe(1);
    expect(db.prepare("SELECT idempotency_key AS k, state FROM outbox ORDER BY seq").all()).toEqual([{ k: "k1", state: "queued" }, { k: "d2", state: "draft" }]);
  });

  it("splits long text into ordered parts keyed <key>#<n>", () => {
    const line = "a".repeat(1000);
    const r = outbox.enqueue(msg([line, line, line].join("\n")), opts("k2", { priority: 3 }));
    const parts = outbox.pending();
    expect(parts.map((p) => p.idempotencyKey)).toEqual(["k2#1", "k2#2", "k2#3"]);
    expect(parts.map((p) => p.partIndex)).toEqual([0, 1, 2]);
    expect(parts[0]?.id).toBe(r.id);
    expect(outbox.enqueue(msg([line, line, line].join("\n")), opts("k2", { priority: 3 })).duplicate).toBe(true);
    expect(outbox.pending()).toHaveLength(3);
  });

  it("keeps images and the quote on the first part only", () => {
    const quote = { msgId: "m", cliMsgId: "c", threadId: "g1", threadKind: "group" as const };
    outbox.enqueue({ ...msg("a".repeat(1000) + "\n" + "b".repeat(1000)), images: ["p.png"], quote }, opts("k3"));
    const [first, second] = outbox.pending();
    expect(first?.message).toMatchObject({ images: ["p.png"], quote });
    expect(second?.message.images).toBeUndefined();
    expect(second?.message.quote).toBeUndefined();
  });

  it("requires a reaction payload for the reaction purpose", () => {
    expect(() => outbox.enqueue(msg(""), opts("r1", { purpose: "reaction" }))).toThrow();
  });

  it("marks a sending row uncertain (never queued) unless a SentRef was recorded", () => {
    const a = outbox.enqueue(msg("a"), opts("k1"));
    const b = outbox.enqueue(msg("b"), opts("k2"));
    outbox.update(a.id, { state: "sending" });
    outbox.update(b.id, { state: "sending" });
    db.prepare("UPDATE outbox SET sent_msg_id = 'z1', sent_at = ? WHERE id = ?").run(now.toISOString(), b.id);
    expect(outbox.recoverInterrupted()).toEqual([a.id]);
    expect(outbox.get(a.id)).toMatchObject({ state: "failed", reason: "uncertain delivery" });
    expect(outbox.get(b.id)?.state).toBe("sent");
  });
});
