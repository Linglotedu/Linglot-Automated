import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Db } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { coreMigrations } from "../settings/core-migrations.js";
import type { IncomingEvent } from "../channel/channel.js";
import { Archive } from "./archive.js";

let dir: string;
let db: Db;
let now = new Date("2026-12-18T10:00:00Z");
const clock = { now: () => now };

beforeEach(() => {
  now = new Date("2026-12-18T10:00:00Z");
  dir = mkdtempSync(join(tmpdir(), "linglot-arc-"));
  db = openDatabase(join(dir, "a.db"));
  migrate(db, coreMigrations(), { clock, ownerOrder: ["core"] });
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const ev = (msgId: string, over: Partial<IncomingEvent> = {}): IncomingEvent => ({
  kind: "message", msgId, ref: { msgId, cliMsgId: "c" + msgId, threadId: "T1", threadKind: "group" },
  threadId: "T1", threadKind: "group", senderId: "u1", senderName: "Lan Test", text: "xin chào",
  mentions: [], attachments: [{ kind: "photo", refId: "r1" }, { kind: "file", refId: "r2" }],
  at: new Date("2026-12-18T09:00:00Z"), ...over,
});

const sent = (text: string, msgId: string, at: Date) => ({
  threadId: "T1", threadKind: "group" as const, text, attachmentCount: 0, sentRef: { msgId, at }, outboxId: "ob1",
});

describe("Archive", () => {
  it("archives a replayed message once", () => {
    const a = new Archive(db, clock);
    expect(a.record(ev("m1"), { storeText: true })).toBe(true);
    expect(a.record(ev("m1"), { storeText: true })).toBe(false);
    expect(db.prepare("SELECT COUNT(*) c FROM messages").get()).toEqual({ c: 1 });
  });

  it("stores no text and only an attachment count when storeText is false", () => {
    const a = new Archive(db, clock);
    a.record(ev("m1"), { storeText: false });
    const [m] = a.listThread("T1", new Date(0));
    expect(m).toMatchObject({ text: null, attachmentCount: 2, senderId: "u1", kind: "message", threadId: "T1" });
    expect(JSON.stringify(db.prepare("SELECT * FROM messages").all())).not.toContain("xin");
  });

  it("stores text when allowed, and sent messages with their outbox id", () => {
    const a = new Archive(db, clock);
    a.record(ev("m1"), { storeText: true });
    a.recordSent(sent("trả lời", "s1", new Date("2026-12-18T09:30:00Z")), { storeText: true });
    const list = a.listThread("T1", new Date("2026-12-18T00:00:00Z"));
    expect(list.map((m) => [m.direction, m.text, m.outboxId])).toEqual([["in", "xin chào", null], ["out", "trả lời", "ob1"]]);
    expect(a.listThread("T1", new Date("2026-12-18T09:15:00Z"))).toHaveLength(1);
  });

  it("echo after recordSent is not archived twice and stays 'out'", () => {
    const a = new Archive(db, clock);
    a.recordSent(sent("x", "s1", now), { storeText: true });
    expect(a.record(ev("s1", { fromSelf: true }), { storeText: true })).toBe(false);
    expect(a.listThread("T1", new Date(0))[0]).toMatchObject({ direction: "out", outboxId: "ob1" });
  });

  it("recordSent after the echo upgrades the row to 'out' with the outbox link", () => {
    const a = new Archive(db, clock);
    a.record(ev("s1", { fromSelf: true }), { storeText: false });
    a.recordSent(sent("x", "s1", now), { storeText: true });
    const rows = a.listThread("T1", new Date(0));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ direction: "out", outboxId: "ob1", text: "x" });
    expect(a.lastIncomingAt("T1")).toBeUndefined();
  });

  it("recordSent stores no text and keeps the thread kind when storeText is false", () => {
    const a = new Archive(db, clock);
    a.recordSent({ ...sent("bí mật", "s2", now), threadKind: "user", attachmentCount: 2 }, { storeText: false });
    expect(a.listThread("T1", new Date(0))[0]).toMatchObject({ text: null, threadKind: "user", attachmentCount: 2 });
  });

  it("lastIncomingAt ignores sent and account-human messages", () => {
    const a = new Archive(db, clock);
    expect(a.lastIncomingAt("T1")).toBeUndefined();
    a.record(ev("m1", { at: new Date("2026-12-18T08:00:00Z") }), { storeText: false });
    a.record(ev("m2", { at: new Date("2026-12-18T09:00:00Z"), fromSelf: true }), { storeText: false });
    a.recordSent(sent("x", "s1", new Date("2026-12-18T09:30:00Z")), { storeText: true });
    expect(a.lastIncomingAt("T1")).toEqual(new Date("2026-12-18T08:00:00Z"));
  });

  it("purgeOlderThan deletes only older rows, using the injected clock", () => {
    const a = new Archive(db, clock);
    a.record(ev("old", { at: new Date("2025-12-01T00:00:00Z") }), { storeText: true });
    a.record(ev("new", { at: new Date("2026-06-01T00:00:00Z") }), { storeText: true });
    expect(a.purgeOlderThan(365)).toBe(1);
    expect(a.listThread("T1", new Date(0)).map((m) => m.msgId)).toEqual(["new"]);
  });

  it("memberActivity gives a person's stored texts (none where text was not kept) and attachment count", () => {
    const a = new Archive(db, clock);
    a.record(ev("m1", { text: "một" }), { storeText: true });
    now = new Date("2026-12-18T10:01:00Z");
    a.record(ev("m2", { text: "hai", at: now }), { storeText: true });
    a.record(ev("m3", { text: "ba" }), { storeText: false });
    a.record(ev("m4", { senderId: "u2", text: "khác" }), { storeText: true });
    const r = a.memberActivity("T1", "u1", 10);
    expect(r.texts.sort()).toEqual(["hai", "một"]);
    expect(r.attachments).toBe(6);
    expect(a.memberActivity("T1", "u1", 1).texts).toHaveLength(1);
    expect(a.memberActivity("T1", "nobody")).toEqual({ texts: [], attachments: 0 });
  });
});
