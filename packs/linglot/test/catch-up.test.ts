import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type AiInput, type AttachmentRef } from "@linglot/core";
import { createTestBot, isTurn, messageOf, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, StudentStore, SubmissionStore } from "../src/index.js";

/** A night with the PC off, 22:00 to 07:00: what people wrote is recorded, and nobody gets a stale answer in the morning. */

const CLASS = "B2.2";
const GV = "gv-co-lan";
const BQL = "bql-co-ha";
const PARENT = "ph-me-hien";
const PG = "g-pg-b2-2-hien";
const HOUR = 3_600_000;
const MIN = 60_000;
const night = (hh: number, mm = 0): Date => vnDate(2026, 12, hh > 12 ? 22 : 23, hh, mm);
const photo: AttachmentRef = { kind: "photo", refId: "p1", url: "https://photo.example.test/p1.jpg" };

let t: TestBot;
afterEach(() => t.close());

async function start(): Promise<void> {
  t = await createTestBot({
    pack: createLinglotPack(), start: vnDate(2026, 12, 22, 21, 50), enabled: ["submissions", "handoff"], modes: { submissions: "auto", handoff: "auto" }, heartbeatMs: HOUR,
  });
  const { db, directory: d } = t.bot.services;
  new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} }).upsert(CLASS, { gvId: GV, startDate: "2026-09-07" }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  d.grantRole(BQL, "bql");
  const [hien] = new StudentStore(db, t.clock).addMany(CLASS, [{ name: "Phạm Minh Hiền", row: 1 }]);
  const person = { source: "person" as const, detail: "test", at: t.clock.now() };
  d.upsertGroup({ zaloId: PG, name: PG, memberCount: 4 });
  d.classifyGroup(PG, { kind: "private", classId: CLASS, subjectId: hien?.id ?? "", confidence: 1, evidence: person });
  d.setMemberRole(PG, PARENT, { role: "ph", confidence: 1, evidence: person });
  t.familiesOn();
  t.ai.reply(isTurn, (i: AiInput) => ({ reply: `Dạ em nghe: ${messageOf(i).includes("sáng nay") ? "sáng nay" : "tối qua"}` }));
  await t.run(10 * MIN);
}
async function nightOff(): Promise<void> {
  await t.bot.stop();
  await t.clock.set(night(7));
  await t.restart();
  await t.run(5 * MIN);
}
const textsTo = (thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const waiting = (): unknown[] => t.bot.services.db.prepare("SELECT msg_id, state FROM f_handoff_waiting ORDER BY at").all();

describe("a night with the PC off", () => {
  it("records homework and questions of families, and answers none of them", async () => {
    await start();
    t.channel.wrote({ threadId: PG, senderId: PARENT, msgId: "hw", text: "workbook ạ", attachments: [photo], at: night(22, 30) });
    t.channel.wrote({ threadId: PG, senderId: PARENT, msgId: "q", text: "Mai con học mấy giờ ạ?", at: night(22, 40) });
    await nightOff();
    const stored = new SubmissionStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).bySource("hw");
    expect(stored).toMatchObject({ receivedAt: night(22, 30) });
    expect(waiting()).toEqual([{ msg_id: "q", state: "waiting" }]);
    expect(t.channel.reactions).toEqual([]);
    expect(textsTo(PG)).toEqual([]);
  });

  it("puts a fee question to a person, unless a person answered it that night", async () => {
    await start();
    t.channel.wrote({ threadId: PG, senderId: PARENT, msgId: "f1", text: "Học phí tháng này bao nhiêu ạ?", at: night(22, 30) });
    t.channel.wrote({ threadId: PG, senderId: GV, msgId: "a1", text: "Dạ cô nhắn riêng chị nhé.", at: night(22, 35) });
    t.channel.wrote({ threadId: PG, senderId: PARENT, msgId: "f2", text: "Cho chị xin hoàn học phí buổi nghỉ với ạ?", at: night(23) });
    await nightOff();
    const cases = t.bot.services.db.prepare("SELECT source_key FROM f_handoff_cases").all();
    expect(cases).toEqual([{ source_key: "watch:f2" }]);
    expect(textsTo(PG)).toEqual([]);
  });

  it("answers a colleague who tagged him, or wrote to him alone, within the last two hours, once, and nobody from the evening before", async () => {
    await start();
    const tag = { threadId: "control", senderId: BQL, mentions: ["fake-account"] };
    t.channel.wrote({ ...tag, msgId: "t1", text: "@Linglot tối qua lớp nào nghỉ?", at: night(22, 30) });
    t.channel.wrote({ ...tag, msgId: "t2", text: "@Linglot sáng nay có lớp nào không?", at: night(6, 15) });
    const alone = { threadId: GV, threadKind: "user" as const, senderId: GV };
    t.channel.wrote({ ...alone, msgId: "d1", text: "tối qua ai chưa nộp bài em?", at: night(22, 40) });
    t.channel.wrote({ ...alone, msgId: "d2", text: "sáng nay cô có lớp không em?", at: night(6, 20) });
    await nightOff();
    expect(textsTo(GV)).toEqual(["Dạ em nghe: sáng nay"]);
    expect(textsTo("control").filter((x) => x.startsWith("Dạ em nghe"))).toEqual(["Dạ em nghe: sáng nay"]);
    await t.restart();
    await t.run(5 * MIN);
    expect(textsTo("control").filter((x) => x.startsWith("Dạ em nghe"))).toHaveLength(1);
  });
});
