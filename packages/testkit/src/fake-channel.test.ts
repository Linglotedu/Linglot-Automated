import { describe, expect, it } from "vitest";
import { ChannelSendError, NOT_PINNED, noteOf, TAKEOVER_REASON, type IncomingEvent, type OutgoingMessage } from "@linglot/core";
import { FakeChannel } from "./fake-channel.js";
import { FakeClock } from "./fake-clock.js";
import { runChannelContract } from "./channel-contract.js";

runChannelContract("fake", () => {
  const channel = new FakeChannel();
  channel.groups.push({ id: "g1", name: "Lớp thử", memberCount: 3 });
  return Promise.resolve({ channel, deliver: (e) => channel.deliver(e), canSend: true, testThreadId: "test-group" });
});

runChannelContract("fake without sending", () => Promise.resolve({ channel: new FakeChannel(), canSend: false }));

describe("FakeChannel", () => {
  it("fills in a complete event with unique ids and the clock's time", async () => {
    const clock = new FakeClock(new Date("2026-12-18T03:00:00Z"));
    const channel = new FakeChannel({ clock });
    const got: IncomingEvent[] = [];
    await channel.start((e) => got.push(e));
    channel.deliver({ text: "xin chào", threadId: "g1" });
    channel.deliver({ text: "hai" });
    expect(got[0]?.at.toISOString()).toBe("2026-12-18T03:00:00.000Z");
    expect(got[0]?.ref).toMatchObject({ msgId: got[0]?.msgId, threadId: "g1", threadKind: "group" });
    expect(got[0]?.msgId).not.toBe(got[1]?.msgId);
    expect(got[0]?.kind).toBe("message");
  });

  it("ignores explicit undefined parts instead of overriding defaults", async () => {
    const channel = new FakeChannel();
    const got: IncomingEvent[] = [];
    await channel.start((e) => got.push(e));
    channel.deliver({ mentions: undefined, senderId: undefined } as never);
    expect(got[0]?.mentions).toEqual([]);
    expect(got[0]?.senderId).toBe("user-1");
  });

  it("returns a cliMsgId from send", async () => {
    const sent = await new FakeChannel().send({ threadId: "g", threadKind: "group", text: "x" });
    expect(sent.cliMsgId).toBeTruthy();
  });

  it("refuses to deliver before start", () => {
    expect(() => new FakeChannel().deliver({})).toThrow(/start/);
  });

  it("records sends and reactions, and fails only the next send", async () => {
    const channel = new FakeChannel();
    const a = await channel.send({ threadId: "g1", threadKind: "group", text: "một" });
    channel.failNextSend(new Error("mạng đứt"));
    await expect(channel.send({ threadId: "g1", threadKind: "group", text: "hai" })).rejects.toThrow("mạng đứt");
    const b = await channel.send({ threadId: "g1", threadKind: "group", text: "ba" });
    expect(channel.sent.map((m) => m.text)).toEqual(["một", "ba"]);
    expect(a.msgId).not.toBe(b.msgId);
    await channel.react({ msgId: "m", cliMsgId: "c", threadId: "g1", threadKind: "group" }, "👍");
    expect(channel.reactions).toEqual([{ ref: { msgId: "m", cliMsgId: "c", threadId: "g1", threadKind: "group" }, emoji: "👍" }]);
  });

  it("keeps what is pinned apart from what is sent; where he may not pin, the message goes, or nothing when there is none", async () => {
    const channel = new FakeChannel();
    const send = (o: Partial<OutgoingMessage>) => channel.send({ threadId: "g1", threadKind: "group", text: "tin", pin: {}, ...o });
    const first = await send({ pin: { text: "ghi chú" } });
    expect([first.pinned, channel.notes.map((n) => [n.threadId, n.text]), channel.sent]).toEqual([true, [["g1", "ghi chú"]], []]);
    const note = noteOf(first.msgId) as string;
    expect((await send({ pin: { text: "mới", note } })).msgId).toBe(first.msgId);
    await send({ threadId: "g2", pin: { note } }); // a note of another group is none of this one
    expect(channel.notes.map((n) => n.text)).toEqual(["mới", "tin"]);
    channel.pinsNot.add("g1");
    expect(await send({})).toMatchObject({ msgId: "sent-3", pinned: false });
    expect(await channel.send({ threadId: "g1", threadKind: "group", pin: { text: "x" } })).toMatchObject({ msgId: NOT_PINNED, pinned: false });
    expect(channel.sent).toEqual([{ threadId: "g1", threadKind: "group", text: "tin" }]);
    await channel.unsend({ msgId: first.msgId, cliMsgId: "", threadId: "g1", threadKind: "group" });
    expect(channel.notes.map((n) => n.threadId)).toEqual(["g2"]);
  });

  it("announces a disconnect and a reconnect", () => {
    const channel = new FakeChannel();
    const seen: boolean[] = [];
    channel.onStatus((s) => seen.push(s.connected));
    channel.disconnect(1000);
    expect(channel.status()).toMatchObject({ connected: false, reason: "disconnected (1000)" });
    channel.reconnect();
    expect(seen).toEqual([false, true]);
  });

  it("logs each send with the clock's time", async () => {
    const clock = new FakeClock(new Date("2026-12-18T03:00:00Z"));
    const channel = new FakeChannel({ clock });
    await channel.send({ threadId: "g1", threadKind: "group", text: "một" });
    await clock.advance(5_000);
    await channel.send({ threadId: "g2", threadKind: "group", text: "hai" });
    expect(channel.sentLog.map((l) => [l.at.toISOString(), l.message.text])).toEqual([
      ["2026-12-18T03:00:00.000Z", "một"],
      ["2026-12-18T03:00:05.000Z", "hai"],
    ]);
  });

  it("refuses to send while disconnected, as a real channel does, with an error that is safe to retry", async () => {
    const channel = new FakeChannel();
    channel.disconnect();
    const err = await channel.send({ threadId: "g1", threadKind: "group", text: "x" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ChannelSendError);
    expect((err as ChannelSendError).maybeSent).toBe(false);
    expect(channel.sent).toEqual([]);
  });

  it("follows the takeover rule: the first takeover reconnects after 5 s, a second within 10 minutes stops it until start()", async () => {
    const clock = new FakeClock(new Date("2026-12-18T03:00:00Z"));
    const channel = new FakeChannel({ clock });
    await channel.start(() => {});
    channel.takeover();
    expect(channel.status()).toMatchObject({ connected: false, reason: "reconnecting" });
    await clock.advance(5_000);
    expect(channel.status().connected).toBe(true);
    await clock.advance(6 * 60_000);
    channel.takeover();
    expect(channel.status()).toMatchObject({ connected: false, reason: TAKEOVER_REASON });
    await clock.advance(60 * 60_000);
    expect(channel.status()).toMatchObject({ connected: false, reason: TAKEOVER_REASON });
    await channel.start(() => {});
    expect(channel.status().connected).toBe(true);
  });

  it("signs in again on start() after a plain disconnect, like the real channel", async () => {
    const channel = new FakeChannel();
    await channel.start(() => {});
    channel.disconnect(1006);
    await channel.start(() => {});
    expect(channel.status().connected).toBe(true);
  });

  it("returns group members from the map", async () => {
    const channel = new FakeChannel();
    channel.members.set("g1", [{ id: "u1", displayName: "Mai", isSelf: false }]);
    expect(await channel.groupMembers("g1")).toHaveLength(1);
    expect(await channel.groupMembers("none")).toEqual([]);
  });
});
