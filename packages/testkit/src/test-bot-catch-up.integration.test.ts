import { afterEach, describe, expect, it } from "vitest";
import { vnDate } from "@linglot/core";
import { createTestBot, type TestBot } from "./test-bot.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
let t: TestBot;
let seen: string[];
afterEach(() => t.close());

/** Monday 21:00; three groups of a class, and what the features hear. */
async function start(): Promise<void> {
  t = await createTestBot({ start: vnDate(2026, 12, 21, 21, 0), heartbeatMs: HOUR });
  for (const id of ["g1", "g2", "g3"]) t.bot.services.directory.upsertGroup({ zaloId: id, name: id, memberCount: 3 });
  listen();
}
function listen(): void {
  seen = [];
  t.bot.services.events.on("message.received", (e) => void seen.push(e.msgId));
}
const wrote = (threadId: string, msgId: string, at: Date): void => t.channel.wrote({ threadId, msgId, at, text: "xin chào" });
/** The PC is switched off now and on again after `ms`. */
async function off(ms: number): Promise<void> {
  await t.bot.stop();
  await t.clock.set(new Date(t.clock.now().getTime() + ms));
  await t.restart();
  listen();
}

describe("messages written while the bot was away", () => {
  it("reads nothing on a first install or while the connection holds", async () => {
    await start();
    await t.run(2 * HOUR);
    expect([t.channel.historyReads, t.channel.recentReads]).toEqual([[], []]);
  });

  it("asks at once for the newest of all chats, direct ones and hearts too, and takes nothing twice when the groups are read", async () => {
    await start();
    t.bot.services.directory.grantRole("boss", "bql");
    t.ai.reply(/mai lớp mình có học/u, { reply: "Dạ có ạ." });
    await t.run(HOUR);
    wrote("g1", "a", vnDate(2026, 12, 21, 22, 5));
    t.channel.wrote({ threadId: "g2", msgId: "heart", kind: "reaction", reaction: { emoji: "❤️", targetMsgId: "x" }, at: vnDate(2026, 12, 21, 22, 6) });
    t.channel.wrote({ threadId: "boss", threadKind: "user", senderId: "boss", msgId: "direct", text: "mai lớp mình có học không em", at: vnDate(2026, 12, 21, 22, 7) });
    await off(20 * MIN);
    await t.run(20_000);
    expect(t.channel.recentReads).toHaveLength(1);
    expect(t.channel.historyReads).toEqual([]);
    expect(seen).toEqual(["a", "heart", "direct"]);
    await t.run(10 * MIN);
    expect(t.channel.historyReads).toHaveLength(5);
    expect(t.channel.recentReads).toHaveLength(1);
    expect(seen).toEqual(["a", "heart", "direct"]);
    expect(t.channel.sent.map((m) => [m.threadId, m.text])).toEqual([["boss", "Dạ có ạ."]]);
  });

  it("hands on what was missed since the last connection, once, oldest first, one group at a time with a pause", async () => {
    await start();
    t.channel.recentMax = 0;
    await t.run(HOUR);
    wrote("g1", "before", vnDate(2026, 12, 21, 20, 0));
    wrote("g1", "a", vnDate(2026, 12, 21, 23, 0));
    wrote("g1", "b", vnDate(2026, 12, 22, 1, 0));
    wrote("g3", "c", vnDate(2026, 12, 21, 22, 30));
    await off(9 * HOUR);
    await t.run(5 * MIN);
    expect(seen).toEqual(["a", "b", "c"]);
    expect(t.bot.services.db.prepare("SELECT at FROM messages WHERE msg_id = 'a'").get()).toEqual({ at: vnDate(2026, 12, 21, 23, 0).toISOString() });
    const reads = t.channel.historyReads.map((r) => r.at.getTime());
    expect(reads).toHaveLength(5); // with the control and the test group
    for (const [i, at] of reads.entries()) if (i > 0) expect(at - (reads[i - 1] as number)).toBeGreaterThanOrEqual(3_000);

    await t.run(HOUR);
    expect(t.channel.historyReads).toHaveLength(5);
    t.channel.disconnect(1006);
    await t.run(10 * MIN);
    t.channel.reconnect();
    await t.run(5 * MIN);
    expect(t.channel.historyReads).toHaveLength(10);
    expect(seen).toEqual(["a", "b", "c"]);
  });

  it("goes back three days at most", async () => {
    await start();
    await t.run(MIN);
    wrote("g1", "old", vnDate(2026, 12, 23, 9, 0));
    wrote("g1", "new", vnDate(2026, 12, 27, 9, 0));
    await off(7 * 24 * HOUR);
    await t.run(5 * MIN);
    expect(seen).toEqual(["new"]);
  });

  it("stops at the first refusal, and goes on without that group half an hour later", async () => {
    await start();
    await t.run(MIN);
    for (const g of ["g1", "g2", "g3"]) wrote(g, `m-${g}`, vnDate(2026, 12, 21, 23, 0));
    t.channel.recentMax = 0;
    t.channel.historyRefused.add("g2");
    await off(9 * HOUR);
    await t.run(20 * MIN);
    expect(t.channel.historyReads.at(-1)?.groupId).toBe("g2");
    const before = t.channel.historyReads.length;
    await t.run(20 * MIN);
    expect(t.channel.historyReads.slice(before).map((r) => r.groupId)).not.toContain("g2");
    expect([...seen].sort()).toEqual(["m-g1", "m-g3"]);
  });
});
