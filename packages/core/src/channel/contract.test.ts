import { describe, expect, it } from "vitest";
import { noteId, NOT_PINNED, type Channel, type IncomingEvent } from "./channel.js";
import { channelContractChecks, type CheckResult } from "./contract.js";

function okChannel(overrides: Partial<Channel> = {}): { channel: Channel; deliver: (e: Partial<IncomingEvent>) => void } {
  let on: (e: IncomingEvent) => void = () => {};
  const channel: Channel = {
    start: (fn) => {
      on = fn;
      return Promise.resolve();
    },
    send: () => Promise.resolve({ msgId: "m1", cliMsgId: "c1", at: new Date(0) }),
    react: () => Promise.resolve(),
    listGroups: () => Promise.resolve([]),
    groupMembers: () => Promise.resolve([]),
    downloadMedia: () => Promise.resolve({ bytes: new Uint8Array(0), mime: "x" }),
    status: () => ({ connected: true }),
    ...overrides,
  };
  const deliver = (e: Partial<IncomingEvent>): void =>
    on({
      kind: "message",
      msgId: "i1",
      ref: { msgId: "i1", cliMsgId: "c1", threadId: "t", threadKind: "group" },
      threadId: "t",
      threadKind: "group",
      senderId: "u",
      senderName: "Mai",
      mentions: [],
      attachments: [],
      at: new Date(0),
      ...e,
    });
  return { channel, deliver };
}

const byId = (rs: CheckResult[], id: string) => rs.find((r) => r.id === id);

describe("channelContractChecks", () => {
  it("passes a good channel and skips what it cannot do", async () => {
    const { channel } = okChannel();
    const results = await channelContractChecks(channel, { canSend: false });
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.filter((r) => r.skipped).map((r) => r.id)).toEqual(["event-shape", "send-shape", "react", "typing", "pin"]);
  });

  it("leaves a channel that runs to whoever listens to it", async () => {
    const heard: string[] = [];
    const { channel, deliver } = okChannel();
    await channel.start((e) => heard.push(e.msgId));
    const results = await channelContractChecks(channel, { canSend: false, running: true });
    deliver({ msgId: "after" });
    expect([results.every((r) => r.ok), heard]).toEqual([true, ["after"]]);
  });

  it("runs every check when allowed to send and given a way to deliver", async () => {
    const { channel, deliver } = okChannel();
    const results = await channelContractChecks(channel, { canSend: true, testThreadId: "t", deliver });
    expect(results.map((r) => [r.id, r.ok, r.skipped ?? false])).toEqual([
      ["start-status", true, false],
      ["list-groups", true, false],
      ["event-shape", true, false],
      ["send-shape", true, false],
      ["react", true, false],
      ["typing", true, true], // this channel has no typing bubble
      ["pin", true, true], // it says nothing about the pin: an older program, which sent a message
    ]);
  });

  it("wants the number of the note, or of the message that went in its place", async () => {
    const pin = async (msgId: string, pinned: boolean): Promise<boolean | undefined> => {
      const { channel } = okChannel({ send: (m) => Promise.resolve({ msgId: m.pin ? msgId : "m1", cliMsgId: "c1", at: new Date(0), ...(m.pin ? { pinned } : {}) }) });
      return byId(await channelContractChecks(channel, { canSend: true, testThreadId: "t" }), "pin")?.ok;
    };
    expect([await pin(noteId("7"), true), await pin("m2", false)]).toEqual([true, true]);
    expect([await pin("m2", true), await pin(noteId("7"), false), await pin(NOT_PINNED, false)]).toEqual([false, false, false]);
  });

  it("shows the typing bubble in the test thread when the channel has one and may send", async () => {
    const typed: string[] = [];
    const { channel, deliver } = okChannel({
      typing: (threadId: string) => {
        typed.push(threadId);
        return Promise.resolve();
      },
    });
    const results = await channelContractChecks(channel, { canSend: true, testThreadId: "t", deliver });
    expect(byId(results, "typing")).toMatchObject({ ok: true });
    expect(byId(results, "typing")?.skipped).toBeUndefined();
    expect(typed).toEqual(["t"]);
    const refused = await channelContractChecks(okChannel({ typing: () => Promise.reject(new Error("refused")) }).channel, { canSend: true, testThreadId: "t", deliver });
    expect(byId(refused, "typing")).toMatchObject({ ok: false });
  });

  it("fails the send and react checks when told it may send but given no test thread, without sending", async () => {
    const { channel } = okChannel({ send: () => Promise.reject(new Error("must not send")) });
    const results = await channelContractChecks(channel, { canSend: true });
    expect(byId(results, "send-shape")).toMatchObject({ ok: false, detailVi: "Thiếu nhóm thử nghiệm để kiểm tra gửi tin" });
    expect(byId(results, "react")?.ok).toBe(false);
  });

  it("fails react when the channel returns no cliMsgId, and never calls react", async () => {
    let reacted = false;
    const { channel } = okChannel({
      send: () => Promise.resolve({ msgId: "m1", at: new Date(0) }),
      react: () => {
        reacted = true;
        return Promise.resolve();
      },
    });
    const results = await channelContractChecks(channel, { canSend: true, testThreadId: "t" });
    expect(byId(results, "send-shape")?.ok).toBe(true);
    expect(byId(results, "react")).toMatchObject({ ok: false, detailVi: "Kênh không trả về cliMsgId" });
    expect(reacted).toBe(false);
  });

  it("passes the real message ids to react", async () => {
    const seen: string[] = [];
    const { channel } = okChannel({
      react: (ref) => {
        seen.push(`${ref.msgId}/${ref.cliMsgId}`);
        return Promise.resolve();
      },
    });
    await channelContractChecks(channel, { canSend: true, testThreadId: "t" });
    expect(seen).toEqual(["m1/c1"]);
  });

  it("reports an event with a missing ref, a bad send result and a throwing react", async () => {
    const { channel, deliver } = okChannel({
      send: () => Promise.resolve({ msgId: "", at: new Date(0) }),
    });
    const bad = (e: Partial<IncomingEvent>): void => deliver({ ...e, mentions: undefined as never });
    const r1 = await channelContractChecks(channel, { canSend: true, testThreadId: "t", deliver: bad });
    expect(byId(r1, "event-shape")?.ok).toBe(false);
    expect(byId(r1, "send-shape")?.ok).toBe(false);
    expect(byId(r1, "react")?.ok).toBe(false);

    const { channel: c2 } = okChannel({ react: () => Promise.reject(new Error("không thả được")) });
    const r2 = await channelContractChecks(c2, { canSend: true, testThreadId: "t" });
    expect(byId(r2, "react")).toMatchObject({ ok: false, detailVi: "không thả được" });
  });

  it("fails start and list-groups cleanly, and times out when no event arrives", async () => {
    const { channel } = okChannel({
      start: () => Promise.reject(new Error("không vào được")),
      listGroups: () => Promise.resolve([{ id: "", name: "x", memberCount: 1 }]),
    });
    const r = await channelContractChecks(channel, { canSend: false, deliver: () => {}, timeoutMs: 20 });
    expect(byId(r, "start-status")).toMatchObject({ ok: false, detailVi: "không vào được" });
    expect(byId(r, "list-groups")?.ok).toBe(false);
    expect(byId(r, "event-shape")?.ok).toBe(false);
  });
});
