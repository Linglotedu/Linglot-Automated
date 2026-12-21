import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Directory, type GroupKind } from "../directory/directory.js";
import { audienceOf } from "./audience.js";
import { outboxFixture } from "./fixture.test-helper.js";
import { refusalOf } from "./gate.js";
import { Outbox, type EnqueueOptions, type OutboxMode } from "./outbox.js";

const now = new Date("2026-12-18T03:00:00Z");
const clock = { now: () => now };
let fx: ReturnType<typeof outboxFixture>;
let d: Directory;
let outbox: Outbox;
let mode: OutboxMode;
let refused: string[];

const pinned = () => ({ controlGroupId: "control", testGroupId: "test" });
const group = (id: string, kind: GroupKind, o: { confirmed?: boolean; subjectId?: string } = {}): void => {
  d.upsertGroup({ zaloId: id, name: id, memberCount: 3 });
  d.classifyGroup(id, { kind, classId: "B1.9", ...(o.subjectId ? { subjectId: o.subjectId } : {}), confidence: 1, evidence: { source: o.confirmed === false ? "rule" : "person", detail: "test", at: now } });
};
const to = (threadId: string) => ({ threadId, threadKind: "group" as const, text: "xin chào" });
const opts = (over: Partial<EnqueueOptions> = {}): EnqueueOptions => ({ priority: 1, idempotencyKey: `k${Math.random()}`, feature: "t", correlationId: "c1", ...over });

beforeEach(() => {
  fx = outboxFixture(clock);
  d = new Directory(fx.db, clock);
  mode = "auto";
  refused = [];
  outbox = new Outbox(fx.db, { clock, settings: fx.settings, modeOf: () => mode, refusalOf: (m, cleared) => refusalOf(m, cleared, { directory: d, pinned }), onRefused: (r) => refused.push(`${r.threadId} ${r.refused}`) });
});
afterEach(() => fx.cleanup());

describe("where the account may write", () => {
  it("writes in a family's group only once that family was told, and not for another child later", () => {
    group("pg", "private", { subjectId: "st-minh" });
    expect(outbox.enqueue(to("pg"), opts())).toMatchObject({ dropped: true, refused: "family-off" });
    expect(outbox.enqueue(to("pg"), opts({ purpose: "reaction", reaction: { ref: { threadId: "pg", threadKind: "group", msgId: "m", senderId: "p", cliMsgId: "c" }, emoji: "👍" } as never }))).toMatchObject({ refused: "family-off" });
    d.setVoice("pg", true, "co-ha");
    expect(outbox.enqueue(to("pg"), opts()).id).not.toBe("");
    // The group is given to another student: that family was not told.
    d.classifyGroup("pg", { kind: "private", classId: "B1.9", subjectId: "st-an", confidence: 1, evidence: { source: "person", detail: "moved", at: now } });
    expect(d.voiceOn("pg")).toBe(false);
    d.setVoice("pg", true, "co-ha");
    d.setVoice("pg", false, "co-ha");
    expect(outbox.enqueue(to("pg"), opts()).refused).toBe("family-off");
  });

  it("cannot switch on a group no person confirmed", () => {
    group("pg", "private", { confirmed: false, subjectId: "st-minh" });
    expect(() => d.setVoice("pg", true, "co-ha")).toThrow(/not confirmed/);
  });

  it("puts a main-group post to the management unless it is cleared, and never writes in the centre-wide staff group", () => {
    group("main", "main");
    group("online", "staff");
    const asked: string[] = [];
    expect(outbox.enqueue(to("main"), opts())).toMatchObject({ dropped: true, refused: "needs-approval" });
    outbox.onMainPost((m) => asked.push(m.text ?? "") > 0);
    expect(outbox.enqueue(to("main"), opts())).toMatchObject({ dropped: false, held: true, id: "" });
    expect(asked).toEqual(["xin chào"]);
    for (const cleared of ["lesson-reminder", "friday-table", "monday-table", "ask:1"] as const) expect(outbox.enqueue(to("main"), opts({ cleared })).id).not.toBe("");
    expect(outbox.enqueue(to("online"), opts({ cleared: "ask:1" })).refused).toBe("read-only");
    expect(outbox.pending()).toHaveLength(4);
  });

  it("keeps drafts of a feature in trial mode, and leaves the pinned groups and teacher groups open", () => {
    group("pg", "private");
    group("control", "staff");
    group("gv", "teachers");
    expect(outbox.enqueue(to("control"), opts()).id).not.toBe("");
    expect(outbox.enqueue(to("gv"), opts()).id).not.toBe("");
    mode = "shadow";
    expect(outbox.enqueue(to("pg"), opts()).id).not.toBe("");
  });

  it("reads a teacher group as staff, and only once a person confirmed it", () => {
    group("gv", "teachers");
    group("gv2", "teachers", { confirmed: false });
    const a = (id: string) => audienceOf(id, "group", { directory: d, staffRoles: () => [], pinned });
    expect(a("gv")).toBe("staff");
    expect(a("gv2")).toBe("family");
  });

  it("refuses any group nobody confirmed or nobody knows, with the reason kept and somebody told, and sends once that is settled", () => {
    group("gv2", "teachers", { confirmed: false });
    group("main2", "main", { confirmed: false });
    group("gone", "unknown");
    expect(["gv2", "main2", "gone", "never-seen"].map((id) => outbox.enqueue(to(id), opts({ idempotencyKey: `x-${id}`, cleared: "ask:1" })).refused)).toEqual(["not-confirmed", "not-confirmed", "unknown-group", "unknown-group"]);
    expect(refused).toEqual(["gv2 not-confirmed", "main2 not-confirmed", "gone unknown-group", "never-seen unknown-group"]);
    expect(fx.db.prepare("SELECT thread_id, reason FROM outbox WHERE state = 'skipped' ORDER BY seq").all()).toContainEqual({ thread_id: "gone", reason: "group unknown" });
    d.confirmGroup("gv2", "co-ha");
    expect(outbox.enqueue(to("gv2"), opts({ idempotencyKey: "x-gv2" }))).toMatchObject({ duplicate: false, dropped: false });
  });

  it("takes back what one correlation still has waiting", () => {
    group("gv", "teachers");
    const a = outbox.enqueue(to("gv"), opts({ correlationId: "c9" }));
    outbox.enqueue(to("gv"), opts());
    expect(outbox.cancelCorrelation("c9", "t", "taken back")).toBe(1);
    expect(outbox.get(a.id)?.state).toBe("cancelled");
    expect(outbox.pending()).toHaveLength(1);
  });
});
