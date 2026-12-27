import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate } from "@linglot/core";
import { calls, createTestBot, isTurn, messageOf, type TestBot } from "@linglot/testkit/test-bot";
import { createLinglotPack } from "../../src/index.js";
import { lapsesLedgerMigrations } from "./migrations.js";

/**
 * Lapses ledger: on Monday at 08:30 one short message to the control group counts last week's facts per teacher, once, and any week can be asked for; BQL's "tháng này GV nào trễ báo cáo nhiều" ranks by report-late facts and a GV asking
 * gets none of it; "xác nhận 1, 3; bỏ 2 vì mất điện" makes three decisions after one read-back. Invented names and ids.
 */

const FEATURE = "lapses-ledger";
const CONTROL = "control";
const GV = "gv-co-lan";
const GV2 = "gv-thay-nam";
const BQL = "bql-co-ha";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

const db = (t: TestBot) => t.bot.services.db;
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const dm = (t: TestBot, from: string, text: string) => t.say(from, from, text, { threadKind: "user" });
/** Says `text` in `thread`; the scripted AI picks `action` with `args`, as the real one would. */
async function told(t: TestBot, thread: string, who: string, text: string, action: string, args: Record<string, unknown> = {}): Promise<void> {
  t.ai.reply((i) => isTurn(i) && messageOf(i).includes(text), calls(action, args));
  if (thread === who) await dm(t, who, text);
  else await t.say(thread, who, text);
  await t.flush();
}
async function until(t: TestBot, d: number, h: number, m: number, s = 0): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() + s * 1000 - t.clock.now().getTime());
  await t.flush();
}

async function start(at: Date): Promise<TestBot> {
  tb = await createTestBot({ pack: createLinglotPack(), start: at, modes: { [FEATURE]: "auto" }, heartbeatMs: 3_600_000 });
  tb.bot.services.directory.grantRole(BQL, "bql");
  tb.bot.services.directory.grantRole(GV, "gv");
  return tb;
}

/** A lapse fact as the other features record it (the rule's words decide its kind). */
function fact(t: TestBot, id: string, o: { person: string; rule: string; subject: string; at: Date; evidence?: string; covered?: boolean; shadow?: boolean }): string {
  db(t)
    .prepare("INSERT INTO p_linglot_lapses (id, person_id, class_id, rule, subject_key, evidence, covered_by_bot, shadow, observed_at, kind) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, NULL)")
    .run(id, o.person, o.rule, o.subject, o.evidence ?? "Báo cáo nhận lúc 09:10", o.covered ? 1 : 0, o.shadow ? 1 : 0, o.at.toISOString());
  return id;
}
const REPORT = "Điều 22: Gửi báo cáo buổi học muộn";
const ZOOM = "Điều 22: Gửi link Zoom muộn";

const SUMMARY_HEAD = "việc giáo viên chưa làm đúng quy chế";
type PackOf = { pack: { people: { setName(id: string, name: string, title: string | undefined, by: string): void }; lapseDecisions: { decide(id: string, d: string, by: string, why: string): void } } };
const packOf = (t: TestBot): PackOf["pack"] => (t.bot.services.plugins.ctxOf(FEATURE) as unknown as PackOf).pack;
const named = (t: TestBot): void => {
  packOf(t).people.setName(GV, "Lan", "cô", "test");
  packOf(t).people.setName(GV2, "Nam", "thầy", "test");
};

describe("lapses-ledger: the Monday message", () => {
  it("one short message at 08:30 with last week's count per teacher, once even across a restart; shadow, dismissed and other weeks left out", async () => {
    const t = await start(vnDate(2026, 12, 21, 8, 20));
    named(t);
    fact(t, "f-r1", { person: GV, rule: REPORT, subject: "s-1", at: vnDate(2026, 12, 17, 22, 0) });
    fact(t, "f-r2", { person: GV, rule: REPORT, subject: "s-2", at: vnDate(2026, 12, 15, 22, 0) });
    fact(t, "f-z", { person: GV, rule: ZOOM, subject: "s-3", at: vnDate(2026, 12, 18, 19, 50), covered: true });
    fact(t, "f-n", { person: GV2, rule: REPORT, subject: "s-4", at: vnDate(2026, 12, 16, 22, 0) });
    fact(t, "f-shadow", { person: GV2, rule: REPORT, subject: "s-5", at: vnDate(2026, 12, 19, 22, 0), shadow: true });
    fact(t, "f-dismissed", { person: GV2, rule: ZOOM, subject: "s-6", at: vnDate(2026, 12, 19, 19, 50) });
    fact(t, "f-older", { person: GV2, rule: REPORT, subject: "s-7", at: vnDate(2026, 12, 10, 22, 0) });
    fact(t, "f-this-week", { person: GV2, rule: REPORT, subject: "s-8", at: vnDate(2026, 12, 21, 7, 0) });
    packOf(t).lapseDecisions.decide("f-dismissed", "dismissed", BQL, "mất điện");
    await until(t, 21, 8, 29);
    expect(textsTo(t, CONTROL).filter((x) => x.includes(SUMMARY_HEAD))).toEqual([]);
    await until(t, 21, 8, 31);
    await t.restart();
    await until(t, 21, 9, 30);
    const sent = textsTo(t, CONTROL).filter((x) => x.includes(SUMMARY_HEAD));
    expect(sent).toHaveLength(1);
    const text = sent[0] as string;
    expect(text).toContain("14/12 đến 20/12");
    expect(text).toContain("4 việc");
    expect(text).toMatch(/- Cô Lan: báo cáo muộn 2, link Zoom muộn 1\n- Thầy Nam: báo cáo muộn 1/u);
    expect(text).not.toMatch(/đồng|VND|tiền phạt/u);
  }, 120_000);

  it("nothing on a week with no facts, and nothing when the bot was off for the whole window", async () => {
    const t = await start(vnDate(2026, 12, 21, 8, 20));
    fact(t, "f-this-week", { person: GV, rule: REPORT, subject: "s-8", at: vnDate(2026, 12, 21, 7, 0) });
    await until(t, 21, 13, 30);
    expect(textsTo(t, CONTROL).filter((x) => x.includes(SUMMARY_HEAD))).toEqual([]);
    await tb?.close();
    const late = await start(vnDate(2026, 12, 22, 12, 30));
    fact(late, "f-r", { person: GV, rule: REPORT, subject: "s-1", at: vnDate(2026, 12, 17, 22, 0) });
    await until(late, 22, 14, 0);
    expect(textsTo(late, CONTROL).filter((x) => x.includes(SUMMARY_HEAD))).toEqual([]);
  }, 120_000);

  it("the management can ask for any week; a teacher cannot", async () => {
    const t = await start(vnDate(2026, 12, 23, 12, 0));
    named(t);
    fact(t, "f-a", { person: GV, rule: REPORT, subject: "s-1", at: vnDate(2026, 12, 17, 22, 0) });
    fact(t, "f-b", { person: GV2, rule: ZOOM, subject: "s-2", at: vnDate(2026, 12, 9, 19, 50) });
    fact(t, "f-c", { person: GV2, rule: REPORT, subject: "s-3", at: vnDate(2026, 12, 22, 22, 0) });
    const ask = async (text: string, when: string): Promise<string> => {
      await told(t, CONTROL, BQL, text, "lapses.week", { when });
      return textsTo(t, CONTROL).at(-1) ?? "";
    };
    expect(await ask("tổng kết việc trễ tuần trước", "tuần trước")).toMatch(/14\/12 đến 20\/12[\s\S]*- Cô Lan: báo cáo muộn 1/u);
    expect(await ask("tổng kết việc trễ tuần 9/12", "9/12")).toMatch(/07\/12 đến 13\/12[\s\S]*- Thầy Nam: link Zoom muộn 1/u);
    expect(await ask("tổng kết việc trễ tuần này", "tuần này")).toMatch(/21\/12 đến 27\/12[\s\S]*- Thầy Nam: báo cáo muộn 1/u);
    expect(await ask("tổng kết việc trễ tuần 30/11", "30/11")).toContain("không có việc nào");
    await told(t, GV, GV, "tổng kết việc trễ tuần trước", "lapses.week", { when: "tuần trước" });
    expect(textsTo(t, GV).join("\n")).not.toContain("báo cáo muộn");
  }, 120_000);
});

describe("lapses-ledger: asking", () => {
  it("'tháng này GV nào trễ báo cáo nhiều' ranks by report-late facts of the month; a GV asking gets none of it", async () => {
    const t = await start(vnDate(2026, 12, 20, 12, 0));
    fact(t, "f-1", { person: GV, rule: REPORT, subject: "s-1", at: vnDate(2026, 12, 3, 22, 0) });
    fact(t, "f-2", { person: GV, rule: REPORT, subject: "s-2", at: vnDate(2026, 12, 10, 22, 0) });
    fact(t, "f-3", { person: GV2, rule: REPORT, subject: "s-3", at: vnDate(2026, 12, 5, 22, 0) });
    fact(t, "f-4", { person: GV2, rule: ZOOM, subject: "s-4", at: vnDate(2026, 12, 6, 19, 50) });
    fact(t, "f-5", { person: GV2, rule: REPORT, subject: "s-5", at: vnDate(2026, 11, 28, 22, 0) });
    fact(t, "f-6", { person: GV2, rule: REPORT, subject: "s-6", at: vnDate(2026, 12, 7, 22, 0), shadow: true });
    await told(t, CONTROL, BQL, "tháng này GV nào trễ báo cáo nhiều?", "lapses.list", { period: "month", kind: "report-late", rank: true });
    const reply = textsTo(t, CONTROL).at(-1) ?? "";
    expect(reply).toMatch(/1\. .*: 2 việc \(báo cáo muộn 2\)/u);
    expect(reply).toMatch(/2\. .*: 1 việc \(báo cáo muộn 1\)/u);
    expect(reply).not.toContain("link Zoom");

    await told(t, GV, GV, "tháng này GV nào trễ báo cáo nhiều?", "lapses.list", { period: "month", kind: "report-late", rank: true });
    const toGv = textsTo(t, GV).join("\n");
    expect(toGv).not.toContain("báo cáo muộn");
    expect(toGv).not.toContain("Điều 22");
  }, 120_000);
});

describe("lapses-ledger: deciding", () => {
  it("'xác nhận 1, 3; bỏ 2 vì mất điện' makes three decisions at once and says so", async () => {
    const t = await start(vnDate(2026, 12, 21, 8, 58));
    fact(t, "f-a", { person: GV, rule: REPORT, subject: "s-1", at: vnDate(2026, 12, 17, 22, 0) });
    const by = "9000000000000000017";
    packOf(t).people.setName(by, "Mai", "cô", "test");
    fact(t, "f-b", { person: GV, rule: ZOOM, subject: "s-2", at: vnDate(2026, 12, 18, 19, 50), evidence: `Link gửi lúc 19:50, người gửi ${by} / Link posted at 19:50 by ${by}` });
    fact(t, "f-c", { person: GV2, rule: REPORT, subject: "s-3", at: vnDate(2026, 12, 16, 22, 0) });
    await told(t, CONTROL, BQL, "danh sách lỗi tháng này", "lapses.list", { period: "month" });
    // People are named, and the English half of what was recorded stays out of a Vietnamese answer.
    expect(textsTo(t, CONTROL).at(-1)).toContain("Link gửi lúc 19:50, người gửi cô Mai");
    expect(textsTo(t, CONTROL).at(-1)).not.toMatch(/9000000000000000017|Link posted/u);
    const n = (factId: string): number => (db(t).prepare("SELECT n FROM f_lapses_ledger_items WHERE fact_id = ?").get(factId) as { n: number }).n;
    await told(t, CONTROL, BQL, `xác nhận ${n("f-a")}, ${n("f-c")}; bỏ ${n("f-b")} vì mất điện`, "lapse.confirm", { numbers: [n("f-a"), n("f-c")], dismissNumbers: [n("f-b")], dismissReason: "mất điện" });
    const decisions = () => db(t).prepare("SELECT fact_id, decision, reason FROM p_linglot_lapse_decisions ORDER BY fact_id").all() as { fact_id: string; decision: string; reason: string }[];
    const said = [...textsTo(t, BQL), ...textsTo(t, CONTROL)];
    expect(said.filter((x) => x.includes("Đúng không ạ?"))).toEqual([]);
    expect(said.some((x) => x.includes("xác nhận 2 việc, bỏ 1 việc"))).toBe(true);
    expect(decisions()).toEqual([
      { fact_id: "f-a", decision: "confirmed", reason: "" },
      { fact_id: "f-b", decision: "dismissed", reason: "mất điện" },
      { fact_id: "f-c", decision: "confirmed", reason: "" },
    ]);
  }, 120_000);
});

describe("lapses-ledger: pieces", () => {
  it("migrations are additive and use the feature's own tables", () => {
    for (const m of lapsesLedgerMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});
