import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { createLinglotPack } from "../../src/index.js";
import { recordList, weeklyFacts, type Ctx } from "./engine.js";
import { lapsesLedgerMigrations } from "./migrations.js";
import { LAPSES_LEDGER_DEFAULTS } from "./settings.js";

/**
 * Lapses ledger (Phase 4 plan, Task 5): Monday 09:00 one numbered list for BQL in the control group, once even across a restart,
 * grouped by person, the bot-covered step marked, a shadow fact never listed, nothing on a week with none; a fact left pending is
 * listed once more after four weeks and then no more; BQL's "tháng này GV nào trễ báo cáo nhiều" ranks by report-late facts and a
 * GV asking gets none of it; "xác nhận 1, 3; bỏ 2 vì mất điện" makes three decisions after one read-back. Invented names and ids.
 */

const FEATURE = "lapses-ledger";
const CONTROL = "control";
const GV = "gv-co-lan";
const GV2 = "gv-thay-nam";
const BQL = "bql-co-ha";
const LIST_HEAD = "Danh sách việc chưa làm đúng quy chế";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

const db = (t: TestBot) => t.bot.services.db;
const ctxOf = (t: TestBot): Ctx => t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx;
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const dm = (t: TestBot, from: string, text: string) => t.say(from, from, text, { threadKind: "user" });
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

describe("lapses-ledger: the Monday list", () => {
  it("one numbered list at 09:00, once after a restart; the covered step is marked and a shadow fact is never listed", async () => {
    const t = await start(vnDate(2026, 12, 21, 8, 58));
    fact(t, "f-report", { person: GV, rule: REPORT, subject: "s-1", at: vnDate(2026, 12, 17, 22, 0) });
    fact(t, "f-zoom", { person: GV, rule: ZOOM, subject: "s-2", at: vnDate(2026, 12, 18, 19, 50), covered: true });
    fact(t, "f-nam", { person: GV2, rule: REPORT, subject: "s-3", at: vnDate(2026, 12, 16, 22, 0) });
    fact(t, "f-shadow", { person: GV, rule: REPORT, subject: "s-4", at: vnDate(2026, 12, 19, 22, 0), evidence: "SHADOW-EVIDENCE", shadow: true });
    await until(t, 21, 9, 0, 30);
    await t.restart();
    await until(t, 21, 9, 30);
    const lists = textsTo(t, CONTROL).filter((x) => x.includes(LIST_HEAD));
    expect(lists).toHaveLength(1);
    const text = lists[0] as string;
    expect(text).toContain("3 việc");
    expect(text).toMatch(/\n {2}1\. .*\n {2}2\. .*\n.*\(1 việc\):\n {2}3\. /u);
    expect(text).not.toContain("  4. ");
    expect(text).not.toContain("SHADOW-EVIDENCE");
    expect(text).toContain("đã làm thay");
    expect(text).toContain("link Zoom muộn");
    expect(text).not.toMatch(/đồng|VND|tiền phạt/u);
    expect((db(t).prepare("SELECT COUNT(*) AS n FROM f_lapses_ledger_items").get() as { n: number }).n).toBe(3);
  }, 120_000);

  it("nothing on a week with no facts; a pending fact is listed once more after four weeks, then left", async () => {
    const t = await start(vnDate(2026, 12, 21, 8, 58));
    await until(t, 21, 9, 30);
    expect(textsTo(t, CONTROL).filter((x) => x.includes(LIST_HEAD))).toEqual([]);

    const ctx = ctxOf(t);
    const id = fact(t, "f-old", { person: GV, rule: REPORT, subject: "s-9", at: vnDate(2026, 11, 20, 22, 0) });
    const at = (m: number, d: number) => vnDate(2026 + (m < 12 ? 1 : 0), m, d, 9, 0);
    expect(weeklyFacts(ctx, at(12, 21), LAPSES_LEDGER_DEFAULTS).map((s) => s.entry.id)).toEqual([id]);
    recordList(ctx, { owner: "", weekly: true, factIds: [id], at: at(12, 21) });
    expect(weeklyFacts(ctx, at(12, 28), LAPSES_LEDGER_DEFAULTS)).toEqual([]);
    expect(weeklyFacts(ctx, at(1, 11), LAPSES_LEDGER_DEFAULTS)).toEqual([]);
    const again = weeklyFacts(ctx, at(1, 18), LAPSES_LEDGER_DEFAULTS);
    expect(again.map((s) => [s.entry.id, s.stale])).toEqual([[id, true]]);
    recordList(ctx, { owner: "", weekly: true, factIds: [id], at: at(1, 18) });
    expect(weeklyFacts(ctx, at(1, 25), LAPSES_LEDGER_DEFAULTS)).toEqual([]);
    expect(weeklyFacts(ctx, at(2, 22), LAPSES_LEDGER_DEFAULTS)).toEqual([]);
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
    await t.say(CONTROL, BQL, "tháng này GV nào trễ báo cáo nhiều?");
    await t.flush();
    const reply = textsTo(t, CONTROL).at(-1) ?? "";
    expect(reply).toMatch(/1\. .*: 2 việc \(báo cáo muộn 2\)/u);
    expect(reply).toMatch(/2\. .*: 1 việc \(báo cáo muộn 1\)/u);
    expect(reply).not.toContain("link Zoom");

    await dm(t, GV, "tháng này GV nào trễ báo cáo nhiều?");
    await t.flush();
    const toGv = textsTo(t, GV).join("\n");
    expect(toGv).not.toContain("báo cáo muộn");
    expect(toGv).not.toContain("Điều 22");
  }, 120_000);
});

describe("lapses-ledger: deciding", () => {
  it("'xác nhận 1, 3; bỏ 2 vì mất điện' is read back once and then makes three decisions", async () => {
    const t = await start(vnDate(2026, 12, 21, 8, 58));
    fact(t, "f-a", { person: GV, rule: REPORT, subject: "s-1", at: vnDate(2026, 12, 17, 22, 0) });
    fact(t, "f-b", { person: GV, rule: ZOOM, subject: "s-2", at: vnDate(2026, 12, 18, 19, 50) });
    fact(t, "f-c", { person: GV2, rule: REPORT, subject: "s-3", at: vnDate(2026, 12, 16, 22, 0) });
    await until(t, 21, 9, 10);
    const n = (factId: string): number => (db(t).prepare("SELECT n FROM f_lapses_ledger_items WHERE fact_id = ?").get(factId) as { n: number }).n;
    await t.say(CONTROL, BQL, `xác nhận ${n("f-a")}, ${n("f-c")}; bỏ ${n("f-b")} vì mất điện`);
    await t.flush();
    const decisions = () => db(t).prepare("SELECT fact_id, decision, reason FROM p_linglot_lapse_decisions ORDER BY fact_id").all() as { fact_id: string; decision: string; reason: string }[];
    expect(decisions()).toEqual([]);
    const asked = [...textsTo(t, BQL), ...textsTo(t, CONTROL)].filter((x) => x.includes("Đúng không ạ?"));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("xác nhận 2 việc");
    expect(asked[0]).toContain("bỏ 1 việc");
    expect(asked[0]).toContain("lý do: mất điện");

    await dm(t, BQL, "ok");
    await t.flush();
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
