import { existsSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTestBot, echoPack, type TestBot } from "./test-bot.js";
import { calls, hears } from "./turns.js";

const CONTROL = "control";
const BQL = "bql-lan";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

async function readyBot(): Promise<TestBot> {
  tb = await createTestBot({ modes: { echo: "auto" } });
  tb.bot.services.directory.grantRole(BQL, "bql");
  return tb;
}

describe("createTestBot", () => {
  it("exports the echo pack next to createTestBot", () => {
    expect(echoPack.features.map((f) => f.id)).toEqual(["echo"]);
  });

  it("answers 'bot ping' with one pong in the control group", async () => {
    const t = await readyBot();
    t.ai.reply(hears(/ping/), calls("echo.ping"));
    await t.say(CONTROL, BQL, "bot ping");
    expect(t.channel.sent).toEqual([]);
    await t.flush();
    await t.say(CONTROL, BQL, "ok");
    await t.flush();
    expect(t.channel.sent.map((m) => [m.threadId, m.text]).at(-1)).toEqual([CONTROL, "pong"]);
  });

  it("starts on Monday 21 December 2026 in a data folder with Vietnamese letters, and close() frees the lock and the folder", async () => {
    const t = await readyBot();
    expect(basename(t.dir)).toMatch(/^dữ liệu thử nghiệm-/);
    expect(t.clock.now().toISOString()).toBe("2026-12-20T17:00:00.000Z");
    expect(existsSync(join(t.dir, "bot.lock"))).toBe(true);
    const dir = t.dir;
    await t.close();
    expect(existsSync(dir)).toBe(false);
    expect(t.bot.status().phase).toBe("stopped");
    await t.close(); // twice is harmless
  });

  it("keeps a pending outbox row and an open ask over restart()", async () => {
    const t = await readyBot();
    const before = t.bot;
    const s = t.bot.services;
    const later = new Date(t.clock.now().getTime() + 3_600_000);
    s.outbox.enqueue(
      { threadId: CONTROL, threadKind: "group", text: "sau một giờ" },
      { priority: 2, idempotencyKey: "later", notBefore: later, feature: "echo", correlationId: "c1" },
    );
    const handle = s.asks.ask({
      to: { threadId: CONTROL }, textVi: "Tối nay họp lúc mấy giờ?", kind: "question", onResolved: { action: "echo.ping", args: {} },
      context: { continuation: { requester: { kind: "person", zaloId: BQL, threadId: CONTROL }, reason: "test" } },
    });
    await t.flush();

    await t.restart();
    expect(t.bot).not.toBe(before);
    const rows = t.bot.services.db.prepare("SELECT idempotency_key, state FROM outbox WHERE idempotency_key = 'later'").all();
    expect(rows).toEqual([{ idempotency_key: "later", state: "queued" }]);
    expect(t.bot.services.db.prepare("SELECT id, state FROM asks WHERE id = ?").all(handle.id)).toEqual([{ id: handle.id, state: "open" }]);
    expect(existsSync(join(t.dir, "bot.lock"))).toBe(true);

    // the open ask still takes its answer, and its continuation runs
    await t.say(CONTROL, BQL, `${handle.code} 19 giờ`);
    await t.flush();
    const ask = t.bot.services.asks.result(handle.id);
    expect(ask).toMatchObject({ outcome: "answered", text: expect.stringContaining("19") as unknown });
    expect(t.bot.services.db.prepare("SELECT continuation FROM asks WHERE id = ?").get(handle.id)).toEqual({ continuation: "done" });

    await t.run(3_700_000);
    expect(t.channel.sent.map((m) => m.text)).toContain("sau một giờ");
  });

  it("applies setting overrides after the start and loads only the enabled features", async () => {
    tb = await createTestBot({ enabled: [], settings: { "commands.approvalHours": 2 } });
    expect(tb.bot.status().features.loaded).toEqual(["core-maintenance"]);
    expect(tb.bot.services.settings.effective<{ approvalHours: number }>("commands").approvalHours).toBe(2);
    expect(readdirSync(tb.dir)).toContain("config");
  });
});

describe("the bot around its channel and its AI", () => {
  const alertRows = (t: TestBot, key: string) =>
    t.bot.services.db.prepare("SELECT level, repeat_count AS n FROM alerts WHERE key = ? ORDER BY id").all(key) as { level: string; n: number }[];

  it("raises one critical alert when the channel stops because another session took the account, and sends nothing more", async () => {
    const t = await readyBot();
    t.channel.takeover();
    await t.run(5_000);
    expect(alertRows(t, "channel.takeover")).toEqual([]);
    await t.run(4 * 60_000);
    t.channel.takeover();
    await t.run(60_000);
    expect(t.channel.status()).toMatchObject({ connected: false, reason: "another session" });
    expect(alertRows(t, "channel.takeover")).toEqual([{ level: "critical", n: 1 }]);
    await t.say(CONTROL, BQL, "bot ping");
    await t.run(30 * 60_000);
    expect(t.channel.sent).toEqual([]);
    expect(alertRows(t, "channel.takeover")).toEqual([{ level: "critical", n: 1 }]);
  });

  it("runs the daily AI check on an injected client that has one, once a key is stored", async () => {
    tb = await createTestBot({ secrets: { AI_GEMINI_KEY: "khoa-thu" } });
    tb.ai.failWith(new Error("503"));
    await tb.run(25 * 3_600_000);
    expect(alertRows(tb, "ai.probe")).toEqual([{ level: "warn", n: 1 }]);
    expect(tb.ai.calls).toEqual([]);
  });
});
