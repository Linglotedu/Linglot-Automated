import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type AiInput } from "@linglot/core";
import { calls, createTestBot, isTurn, messageOf, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, StudentStore } from "../../src/index.js";
import { endOf } from "./engine.js";

/**
 * Knowledge notes (Phase 4 plan, Task 6): "ghi nhớ: …" is read back with its scope, audience and end before it is stored;
 * a stored note answers a family of its scope instead of a handoff; a fee note is staff-only and never reaches a family;
 * a GV lists only the notes of their classes; forgetting is read back. Invented names and ids.
 */

const CLASS = "B2.2";
const GV = "gv-co-lan";
const GV_OTHER = "gv-thay-nam";
const BQL = "bql-co-ha";
const PARENT = "ph-me-hien";
const PG = "g-pg-b2-2-hien";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

/** Sunday 20/12/2026 10:00. B2.2 (cô Lan) and B1.7 (thầy Nam), one BQL, Hiền's confirmed private group in B2.2. */
async function start(): Promise<TestBot> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: vnDate(2026, 12, 20, 10, 0),
    modes: { "knowledge-notes": "auto", handoff: "auto" },
    settings: { "qa.answers": true },
    heartbeatMs: 3_600_000,
  });
  const t = tb;
  const db = t.bot.services.db;
  const d = t.bot.services.directory;
  const classes = new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} });
  classes.upsert(CLASS, { gvId: GV, startDate: "2026-09-07" }, "test");
  classes.upsert("B1.7", { gvId: GV_OTHER, startDate: "2026-09-07" }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  d.grantRole(GV_OTHER, "gv", { classId: "B1.7" });
  d.grantRole(BQL, "bql");
  const [hien] = new StudentStore(db, t.clock).addMany(CLASS, [{ name: "Phạm Minh Hiền", row: 1 }]).map((s) => s.id) as [string];
  const person = { source: "person" as const, detail: "test", at: t.clock.now() };
  d.upsertGroup({ zaloId: PG, name: PG, memberCount: 4 });
  d.classifyGroup(PG, { kind: "private", classId: CLASS, subjectId: hien, confidence: 1, evidence: person });
  d.setMemberRole(PG, PARENT, { role: "ph", confidence: 1, evidence: person });
  t.familiesOn();
  return t;
}

const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const dm = async (t: TestBot, from: string, text: string): Promise<void> => {
  await t.say(from, from, text, { threadKind: "user" });
  await t.flush();
};
/** Says `text` in a direct message; the scripted AI picks `action` with `args`, as the real one would. */
const told = (t: TestBot, from: string, text: string, action: string, args: Record<string, unknown> = {}): Promise<void> => {
  t.ai.reply((i) => isTurn(i) && messageOf(i).includes(text), calls(action, args));
  return dm(t, from, text);
};
const remember = (t: TestBot, from: string, said: string): Promise<void> => told(t, from, `ghi nhớ: ${said}`, "knowledge.remember", { text: said });
const listNotes = (t: TestBot, from: string): Promise<void> => told(t, from, "Vinh đang ghi nhớ những gì?", "knowledge.list");
const familyQuestion = (t: TestBot, text: string) =>
  t.bot.services.commands.run({ action: "family.notice", args: { kind: "question", text }, requester: { kind: "person", zaloId: PARENT, threadId: PG }, reason: "test" });
const isNoteMatch = (i: AiInput): boolean => (i.text ?? "").startsWith("NOTES:");
type NoteRow = { id: number; text: string; class_id: string | null; level: string | null; audience: string; expires_at: string | null; forgotten_at: string | null };
const notesOf = (t: TestBot): NoteRow[] => t.bot.services.db.prepare("SELECT id, text, class_id, level, audience, expires_at, forgotten_at FROM p_linglot_notes ORDER BY id").all() as NoteRow[];

describe("knowledge.remember and family answers", () => {
  it("keeps it at once and says scope, audience and end; the note then answers a B2 family instead of a handoff", async () => {
    const t = await start();
    await remember(t, BQL, "lớp B2 nghỉ Tết từ 25/1 đến 5/2");
    const readBack = textsTo(t, BQL).join("\n");
    expect(readBack).toContain("“lớp B2 nghỉ Tết từ 25/1 đến 5/2”");
    expect(readBack).toContain("dùng cho khối B2");
    expect(readBack).toContain("trả lời được cả phụ huynh, học viên");
    expect(readBack).toContain("dùng đến hết 05/02/2027");
    expect(notesOf(t)).toMatchObject([{ class_id: null, level: "B2", audience: "family", expires_at: vnDate(2027, 2, 6, 0, 0).toISOString(), forgotten_at: null }]);

    // A parent of B2.2 asks: the note answers (the writer is not set up, so the template quoting the note is the reply).
    t.ai.reply(isNoteMatch, { choice: "1", confidence: 0.92 });
    const out = await familyQuestion(t, "Tết các con nghỉ đến bao giờ ạ?");
    await t.run(6 * 60_000); // what is passed on reaches the teachers after five minutes
    expect(out.messageVi).toBe("Dạ {{me}} gửi {{you}} thông tin của trung tâm: “lớp B2 nghỉ Tết từ 25/1 đến 5/2” ạ.");
    expect(textsTo(t, GV).join("\n")).not.toContain("trả lời thẳng tin này");
  }, 120_000);

  it("keeps a fee note for the staff whatever was asked: never offered for a family's question, which goes to a person", async () => {
    const t = await start();
    await remember(t, BQL, "học phí kỳ sau đóng trước 10/1");
    expect(textsTo(t, BQL).join("\n")).toContain("chỉ nội bộ (có nhắc đến học phí");
    expect(notesOf(t)).toMatchObject([{ audience: "staff", expires_at: vnDate(2027, 1, 11, 0, 0).toISOString() }]);

    t.ai.reply(isNoteMatch, { choice: "1", confidence: 0.99 });
    await familyQuestion(t, "Học phí kỳ sau đóng đến bao giờ ạ?");
    await t.run(6 * 60_000);
    expect(t.ai.calls.filter((c) => isNoteMatch(c.input))).toEqual([]);
    expect(textsTo(t, PG).join("\n")).not.toContain("10/1");
    expect(textsTo(t, GV).join("\n")).toContain("trả lời thẳng tin này");
  }, 120_000);
});

describe("dates in a note", () => {
  it("a date after “từ” is when it starts, never when it ends", async () => {
    const t = await start();
    await remember(t, BQL, "khóa mới 26 buổi, áp dụng từ 1/12, khóa cũ giữ 24 buổi");
    expect(notesOf(t)).toMatchObject([{ expires_at: null }]);
  }, 120_000);
});

describe("knowledge.list and knowledge.forget", () => {
  it("shows a GV only the notes of their classes; told to forget one, he drops it at once and never uses it", async () => {
    const t = await start();
    await remember(t, BQL, "lớp B2.2 học bù thứ 6 ngày 25/12 lúc 20h");
    expect(notesOf(t)).toMatchObject([{ class_id: CLASS, audience: "family", expires_at: null }]);

    await listNotes(t, GV);
    expect(textsTo(t, GV).join("\n")).toContain("Số 1 (lớp B2.2;");
    await listNotes(t, GV_OTHER);
    expect(textsTo(t, GV_OTHER).at(-1)).toContain("Chưa ai dặn");

    await told(t, BQL, "bỏ ghi nhớ số 1", "knowledge.forget", { id: 1 });
    expect(textsTo(t, BQL).join("\n")).toContain("đã bỏ ghi nhớ số 1: “lớp B2.2 học bù thứ 6 ngày 25/12 lúc 20h”");
    expect(notesOf(t)[0]?.forgotten_at).not.toBeNull();
    await listNotes(t, GV);
    expect(textsTo(t, GV).at(-1)).toContain("Chưa ai dặn");
  }, 120_000);
});

describe("knowledge-notes: reading the words", () => {
  it("keeps what is said about two classes, an unknown class or a day gone by; reads end dates without taking class codes for dates", async () => {
    const t = await start();
    await remember(t, BQL, "lớp B2.2 và B1.7 nghỉ thứ 7 này");
    await remember(t, BQL, "họp phụ huynh ngày 1/12/2026");
    await remember(t, BQL, "lớp IE8 có 28 buổi");
    expect(notesOf(t).map((n) => [n.class_id, n.expires_at])).toEqual([[null, null], [null, null], ["IE8", null]]);
    await remember(t, BQL, "nhận đăng ký đến 1/12/2026");
    expect(textsTo(t, BQL).at(-1)).toContain("đã qua");
    expect(notesOf(t)).toHaveLength(3);

    const now = vnDate(2026, 12, 20, 10, 0);
    expect(endOf("Khối B2 nghỉ Tết từ 25/1 đến 5/2", now)).toEqual({ at: vnDate(2027, 2, 6, 0, 0), past: false });
    expect(endOf("Lớp B2.2 nghỉ một buổi", now)).toEqual({ past: false });
    expect(endOf("Nộp trước 31/2", now)).toEqual({ past: false });
  }, 120_000);
});
