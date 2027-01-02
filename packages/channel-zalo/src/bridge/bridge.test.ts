import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CHANNEL_REASONS, ChannelSendError, noteOf, SignInRefusedError, type ChannelStatus, type IncomingEvent, type OutgoingMessage, type SentRef } from "@linglot/core";
import { FakeChannel, FakeClock, runChannelContract } from "@linglot/testkit";
import { fixture } from "../fixtures.js";
import { StubZca } from "../stub-zca.js";
import { ZaloChannel } from "../zalo-channel.js";
import { bridgeHealth, signOutBridge, takeAccount } from "./client.js";
import { RemoteZaloChannel } from "./remote-channel.js";
import { ZaloBridge } from "./server.js";
import { ALIVE_EVERY_MS, bridgeSocket, decode, encode, SILENT_AFTER_MS } from "./wire.js";

const MIN = 60_000;
const nothing = (): void => {};
const quiet = { info: nothing, warn: nothing, error: nothing };

/** The account behind the program: counts how often it was signed in to and left. Every start is a connection of its own. */
class Account extends FakeChannel {
  starts = 0;
  stops = 0;
  override start(onEvent: (e: IncomingEvent) => void): Promise<void> {
    this.starts++;
    this.retrying();
    return super.start(onEvent);
  }
  stop(): void {
    this.stops++;
  }
}

let clock: FakeClock;
let dir: string;
let socketPath: string;
let moved: boolean;
let codes: string[];
let open: (() => unknown)[];

function begin(): void {
  clock = new FakeClock(new Date("2026-12-21T03:00:00Z"));
  dir = mkdtempSync(join(tmpdir(), "z-")); // short: a socket's path has at most about 100 characters
  socketPath = bridgeSocket(dir);
  moved = false;
  codes = [];
  open = [];
}
async function end(): Promise<void> {
  for (const close of open.reverse()) await close();
  rmSync(dir, { recursive: true, force: true });
}
beforeEach(begin);
afterEach(end);

/** Waits for what comes over a real connection (the pretended clock stands still meanwhile). */
async function until(what: () => boolean): Promise<void> {
  for (let i = 0; !what(); i++) {
    if (i > 1000) throw new Error("it never came");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

type Held = { bridge: ZaloBridge; account: Account; showCode: (text: string) => void; stuck: () => number };
async function hold(o: { keep?: number } = {}): Promise<Held> {
  const account = new Account({ clock });
  let onQr: (png: Buffer) => void = nothing;
  let stuck = 0;
  const bridge = new ZaloBridge({
    socketPath, clock, log: quiet, moved: () => moved, onStuck: () => void stuck++, ...o,
    channel: (show) => {
      onQr = show;
      return account;
    },
  });
  await bridge.listen();
  open.push(() => bridge.close());
  return { bridge, account, showCode: (text) => onQr(Buffer.from(text)), stuck: () => stuck };
}

type Bot = { channel: RemoteZaloChannel; heard: IncomingEvent[]; states: ChannelStatus[] };
async function bot(): Promise<Bot> {
  const channel = new RemoteZaloChannel({ socketPath, clock, log: quiet, onQr: (png) => void codes.push(png.toString()) });
  const heard: IncomingEvent[] = [];
  const states: ChannelStatus[] = [];
  channel.onStatus((s) => void states.push(s));
  open.push(() => channel.stop());
  await channel.start((e) => void heard.push(e));
  return { channel, heard, states };
}
const text = (msgId: string): Partial<IncomingEvent> => ({ msgId, threadId: "g1", text: msgId });
const failure = async (p: Promise<unknown>): Promise<ChannelSendError> => p.then(() => { throw new Error("it went through"); }, (err: unknown) => err as ChannelSendError);

/** A program that answers, but not as it should. */
async function broken(answer: (path: string, res: ServerResponse) => void): Promise<Server> {
  if (process.platform !== "win32") mkdirSync(dirname(socketPath), { recursive: true });
  const server = createServer((req, res) => answer(req.url ?? "", res));
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  open.push(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return server;
}

describe("the channel through the program that holds Zalo", () => {
  runChannelContract("a bot and the Zalo program", async () => {
    begin();
    const { account } = await hold();
    return { channel: (await bot()).channel, canSend: true, testThreadId: "g1", deliver: (e) => account.deliver(e) };
  });

  it("carries every call, its answer and its dates", async () => {
    const { account } = await hold();
    const { channel } = await bot();
    const at = new Date("2026-12-20T14:03:02.123Z");
    account.groups = [{ id: "g1", name: "Lớp A1 “thử”\nhai dòng", memberCount: 2 }];
    account.members.set("g1", [{ id: "u1", displayName: "Hồ Thảo Vy", isSelf: false }]);
    account.wrote({ ...text("old"), threadId: "g1", at, quote: { msgId: "q", senderId: "u1", at } });
    expect(await channel.listGroups()).toEqual([{ id: "g1", name: "Lớp A1 “thử”\nhai dòng", memberCount: 2, memberIds: ["u1"] }]);
    expect(await channel.groupMembers("g1")).toEqual(account.members.get("g1"));
    expect((await channel.oldMessages("g1")).messages).toMatchObject([{ msgId: "old", at, quote: { at } }]);
    const sent = await channel.send({ threadId: "g1", threadKind: "group", text: "Chào cả lớp", images: ["/data/a.png", "/data/b.png"] });
    expect(sent.at).toEqual(clock.now());
    expect(sent.also).toHaveLength(2);
    const ref = { msgId: sent.msgId, cliMsgId: sent.cliMsgId as string, threadId: "g1", threadKind: "group" as const };
    await channel.react(ref, "❤️");
    await channel.unsend(ref);
    await channel.typing("g1", "group");
    expect([account.sent.map((m) => m.text), account.reactions, account.unsent, account.typings.length]).toEqual([["Chào cả lớp"], [{ ref, emoji: "❤️" }], [ref], 1]);
  });

  it("carries what is to be pinned, and what became of it", async () => {
    const { account } = await hold();
    const { channel } = await bot();
    const pin = (o: Partial<OutgoingMessage>): Promise<SentRef> => channel.send({ threadId: "g1", threadKind: "group", text: "tin", ...o });
    const { msgId, pinned } = await pin({ pin: { text: "ghi chú" } });
    await pin({ pin: { text: "mới", note: noteOf(msgId) as string } });
    expect([pinned, account.notes.map((n) => n.text), account.sent]).toEqual([true, ["mới"], []]);
    account.pinsNot.add("g1");
    expect([(await pin({ pin: {} })).pinned, account.sent.map((m) => m.text)]).toEqual([false, ["tin"]]);
  });

  it("brings an error back as it was", async () => {
    const { account } = await hold();
    const { channel } = await bot();
    const send = (): Promise<SentRef> => channel.send({ threadId: "g1", threadKind: "group", text: "x" });
    for (const [maybeSent, refused] of [[false, true], [true, false]] as const) {
      account.failNextSend(new ChannelSendError("Zalo said no", maybeSent, { refused }));
      const err = await failure(send());
      expect(err).toBeInstanceOf(ChannelSendError);
      expect([err.message, err.maybeSent, err.refused]).toEqual(["Zalo said no", maybeSent, refused]);
    }
    account.historyRefused.add("g9");
    await expect(channel.oldMessages("g9")).rejects.toThrow("refused");
    await expect(channel.signInAgain()).rejects.toEqual(new SignInRefusedError("connected"));
  });

  it("keeps a date a date, also one that is none, and leaves the words of a message alone", () => {
    const value = { at: new Date(5), none: new Date(Number.NaN), text: '{"$date":1}', list: [new Date(7), null] };
    expect(decode(encode(value))).toEqual(value);
  });
});

describe("who uses the account", () => {
  it("signs in when a bot first opens its line, once, and stays signed in when the bot goes", async () => {
    const { account } = await hold();
    await clock.advance(MIN);
    expect([account.starts, await bridgeHealth({ socketPath, clock })]).toMatchObject([0, { signedIn: false, bot: false, status: { connected: false } }]);
    const first = await bot();
    expect(first.channel.status()).toMatchObject({ connected: true, account: { id: "fake-account" } });
    first.channel.stop();
    await until(() => account.starts === 1);
    const second = await bot();
    expect(second.channel.status().connected).toBe(true);
    expect([account.starts, account.stops]).toEqual([1, 0]);
  });

  it("lets one bot in at a time; the next one gets the line when the first has gone", async () => {
    const { account } = await hold();
    const first = await bot();
    const second = await bot();
    account.deliver(text("a"));
    await until(() => first.heard.length === 1);
    expect(second.channel.status()).toEqual({ connected: false, reason: CHANNEL_REASONS.reconnecting });
    expect(second.heard).toEqual([]);
    first.channel.stop();
    await until(() => second.states.length > 0);
    await clock.advance(1_000);
    await until(() => second.channel.status().connected);
    account.deliver(text("b"));
    await until(() => second.heard.length === 1);
    expect(account.starts).toBe(1);
  });

  it("leaves it when told to and sends nothing more; the next line signs in again", async () => {
    const { account } = await hold();
    const { channel } = await bot();
    await signOutBridge({ socketPath, clock });
    await until(() => !channel.status().connected);
    expect(account.stops).toBe(1);
    const err = await failure(channel.send({ threadId: "g1", threadKind: "group", text: "x" }));
    expect([err.maybeSent, account.sent]).toEqual([false, []]);
    await expect(channel.startQrSignIn()).rejects.toEqual(new SignInRefusedError("not-started"));
    channel.stop();
    expect((await bot()).channel.status().connected).toBe(true);
    expect(account.starts).toBe(2);
  });

  it("leaves it for good when the data has moved to another computer", async () => {
    const { account } = await hold();
    const { channel } = await bot();
    moved = true;
    await clock.advance(ALIVE_EVERY_MS);
    await until(() => !channel.status().connected);
    expect(account.stops).toBe(1);
    channel.stop();
    expect((await bot()).channel.status().connected).toBe(false);
    expect(account.starts).toBe(1);
  });

  it("does not start beside another one, and takes the place of one that was killed", async () => {
    await hold();
    await expect(hold()).rejects.toThrow("Another Zalo program");
    if (process.platform === "win32") return; // a pipe goes with its program
    await end();
    begin();
    mkdirSync(dirname(socketPath), { recursive: true });
    writeFileSync(socketPath, "");
    await hold();
    expect((await bot()).channel.status().connected).toBe(true);
  });

  it("gives it up to a bot that signs in itself, unless another bot is connected or nobody can tell", async () => {
    expect(await takeAccount({ socketPath, clock })).toBe(true);
    const { bridge, account } = await hold();
    const { channel } = await bot();
    expect([await takeAccount({ socketPath, clock }), account.stops, channel.status().connected]).toEqual([false, 0, true]);
    channel.stop();
    await until(() => !bridge.health().bot);
    expect(await takeAccount({ socketPath, clock })).toBe(true);
    expect([account.stops, bridge.health().signedIn]).toEqual([1, false]);
    await bridge.close();
    await broken(nothing);
    const asked = takeAccount({ socketPath, clock });
    const refused = expect(asked).rejects.toThrow("no answer within 30 s");
    await new Promise((resolve) => setTimeout(resolve, 50));
    await clock.advance(30_000);
    await refused;
  });

  it("asks for a fresh process when a sign-in hangs", async () => {
    const { account, stuck } = await hold();
    const { channel } = await bot();
    (account as unknown as { setStatus(s: ChannelStatus): void }).setStatus({ connected: false, reason: CHANNEL_REASONS.loginStuck });
    await until(() => channel.status().reason === CHANNEL_REASONS.loginStuck);
    expect(stuck()).toBe(1);
  });
});

describe("with the real channel, on a stand-in for Zalo's library", () => {
  it("gets a message out of a program from before there were notes, and never the same words a second time", async () => {
    /** It passes over what it does not know. */
    class Older extends ZaloChannel {
      override send(msg: OutgoingMessage): Promise<SentRef> {
        const known = { ...msg };
        delete known.pin;
        return super.send(known);
      }
    }
    const stub = new StubZca();
    const sessionFile = join(dir, "session.json");
    writeFileSync(sessionFile, JSON.stringify({ imei: "i", userAgent: "u", cookie: [] }));
    const bridge = new ZaloBridge({
      socketPath, clock, log: quiet, moved: () => false, onStuck: nothing,
      channel: (onQr) => new Older({ sessionFile, selfNames: [], onQr, clock, log: quiet, host: "linux-docker", zcaFactory: stub.factory, isZaloReachable: () => Promise.resolve(false) }),
    });
    await bridge.listen();
    open.push(() => bridge.close());
    const { channel } = await bot();
    await until(() => channel.status().connected);
    const to = { threadId: "5500100", threadKind: "group" } as const;
    const sent = await channel.send({ ...to, text: "tin", pin: { text: "ghi chú" } });
    expect([sent.pinned, noteOf(sent.msgId), stub.posted, stub.notes]).toEqual([undefined, undefined, ["tin"], []]);
    // They have the message already: with nothing but a note to write it sends nothing, and says so.
    expect((await failure(channel.send({ ...to, pin: { text: "ghi chú" } }))).maybeSent).toBe(false);
    expect(stub.posted).toEqual(["tin"]);
  });

  it("signs in once for one bot after the other, and with the session it finds then after it was told to leave", async () => {
    const stub = new StubZca();
    const with_: string[] = [];
    const sessionFile = join(dir, "session.json");
    const save = (imei: string): void => writeFileSync(sessionFile, JSON.stringify({ imei, userAgent: "u", cookie: [] }));
    save("first");
    const bridge = new ZaloBridge({
      socketPath, clock, log: quiet, moved: () => false, onStuck: nothing,
      channel: (onQr) => new ZaloChannel({
        sessionFile, selfNames: [], onQr, clock, log: quiet, host: "linux-docker", isZaloReachable: () => Promise.resolve(false),
        zcaFactory: () => {
          const zalo = stub.factory();
          return { ...zalo, login: (saved) => (with_.push(saved.imei), zalo.login(saved)) };
        },
      }),
    });
    await bridge.listen();
    open.push(() => bridge.close());
    const first = await bot();
    await until(() => first.channel.status().connected);
    await clock.advance(MIN);
    first.channel.stop();
    await until(() => !bridge.health().bot);
    const away = clock.now();
    stub.emit("message", fixture("user-text"));
    const second = await bot();
    await until(() => second.channel.status().connected);
    expect(await second.channel.recent(away)).toMatchObject({ whole: true, events: [{ kind: "message" }] });
    expect([with_, stub.calls.recent, stub.calls.listenerStart]).toEqual([["first"], [], 1]);

    second.channel.stop();
    await signOutBridge({ socketPath, clock });
    save("restored");
    const third = await bot();
    await until(() => third.channel.status().connected);
    expect([with_, stub.calls.listenerStart]).toEqual([["first", "restored"], 2]);
  });
});

describe("what came while no bot was there", () => {
  it("is all there when the connection and the memory reach back, and Zalo is not asked", async () => {
    const { account, bridge } = await hold();
    const first = await bot();
    await clock.advance(10 * MIN);
    first.channel.stop();
    await until(() => !bridge.health().bot);
    const since = clock.now();
    await clock.advance(MIN);
    account.deliver(text("a"));
    account.deliver({ kind: "reaction", msgId: "h", threadId: "g1", reaction: { emoji: "❤️", targetMsgId: "x" } });
    account.deliver({ kind: "group", msgId: "j", threadId: "g1", groupEvent: { type: "member_joined", memberIds: ["u2"] } });
    const second = await bot();
    const got = await second.channel.recent(since);
    expect([got.whole, got.events.map((e) => e.msgId), account.recentReads]).toEqual([true, ["a", "h", "j"], []]);
    expect(second.heard).toEqual([]);
    // A line of its own is a connection of its own: the bot asks once for each.
    expect(second.channel.status().since).toEqual(clock.now());
  });

  it("is not all when Zalo itself was away since, or more came than is kept: then Zalo is asked as well", async () => {
    const { account } = await hold({ keep: 2 });
    const { channel } = await bot();
    await clock.advance(10 * MIN);
    const quietSince = clock.now();
    await clock.advance(MIN);
    for (const id of ["a", "b", "c"]) account.deliver(text(id));
    account.wrote({ ...text("c"), threadId: "g1", at: clock.now() });
    account.wrote({ ...text("z"), threadId: "g1", at: clock.now() });
    const full = await channel.recent(quietSince);
    expect([full.whole, full.events.map((e) => e.msgId).sort(), account.recentReads.length]).toEqual([false, ["b", "c", "z"], 1]);
    await clock.advance(MIN);
    expect((await channel.recent(clock.now())).whole).toBe(true);

    const before = clock.now();
    account.disconnect(1006);
    await clock.advance(MIN);
    account.reconnect();
    expect((await channel.recent(before)).whole).toBe(false);
    expect((await channel.recent(clock.now())).whole).toBe(true);
  });
});

describe("a line or a call that breaks", () => {
  const message: OutgoingMessage = { threadId: "g1", threadKind: "group", text: "x" };

  it("says that a message was surely not sent when nobody was there, and that it may have been when the answer never came", async () => {
    const alone = new RemoteZaloChannel({ socketPath, clock, log: quiet, onQr: nothing });
    expect((await failure(alone.send(message))).maybeSent).toBe(false);
    await broken((_path, res) => void res.socket?.destroy());
    expect((await failure(alone.send(message))).maybeSent).toBe(true);
  });

  it("gives up a call without an answer after two and a half minutes", async () => {
    await broken(nothing);
    const { channel } = { channel: new RemoteZaloChannel({ socketPath, clock, log: quiet, onQr: nothing }) };
    const sending = failure(channel.send(message));
    await new Promise((resolve) => setTimeout(resolve, 50));
    await clock.advance(150_000);
    expect((await sending).maybeSent).toBe(true);
  });

  it("starts without the program and connects when it comes, later and later", async () => {
    const { channel, states } = await bot();
    expect(channel.status()).toEqual({ connected: false, reason: CHANNEL_REASONS.reconnecting });
    await hold();
    await clock.advance(1_000);
    await until(() => channel.status().connected);
    expect(states.map((s) => s.reason ?? "connected")).toEqual([CHANNEL_REASONS.connecting, CHANNEL_REASONS.reconnecting, CHANNEL_REASONS.connecting, "connected"]);
  });

  it("knows at once that the program has gone, and still who the account is", async () => {
    const { bridge } = await hold();
    const { channel } = await bot();
    await bridge.close();
    await until(() => !channel.status().connected);
    expect(channel.status()).toEqual({ connected: false, account: { id: "fake-account", name: "Tài khoản thử" }, reason: CHANNEL_REASONS.reconnecting });
    expect(channel.signInAgainState()).toBe("reconnecting");
    await hold();
    await clock.advance(1_000);
    await until(() => channel.status().connected);
  });

  const says = (status: ChannelStatus): string => `${encode({ state: { status, signInAgain: "connected", qrSignIn: "connected" } })}\n`;
  const standing = (): string => says({ connected: true, since: clock.now() });

  it("still knows who the account is while the program stops or signs in afresh; only a QR sign-in can bring another one", async () => {
    let line: ServerResponse | undefined;
    await broken((path, res) => void (path === "/events" && (line = res).write(says({ connected: true, account: { id: "me", name: "Vinh" } }))));
    const { channel } = await bot();
    const accountAfter = async (status: ChannelStatus): Promise<string | undefined> => {
      line?.write(says(status));
      await until(() => channel.status().reason === status.reason);
      return channel.status().account?.id;
    };
    expect(await accountAfter({ connected: false, reason: CHANNEL_REASONS.disconnected })).toBe("me");
    expect(await accountAfter({ connected: false, reason: CHANNEL_REASONS.connecting })).toBe("me");
    expect(await accountAfter({ connected: false, needsQr: true, reason: CHANNEL_REASONS.waitingQr })).toBeUndefined();
  });

  it("takes the line for lost as well when a call finds nobody there", async () => {
    await broken((path, res) => void (path === "/events" && res.write(standing())));
    const where = { socketPath, clock, log: quiet, onQr: nothing };
    const channel = new RemoteZaloChannel(where);
    open.push(() => channel.stop());
    await channel.start(nothing);
    await until(() => channel.status().connected);
    where.socketPath = bridgeSocket(join(dir, "gone")); // it was killed, and nothing has said so on the line yet
    expect((await failure(channel.send(message))).maybeSent).toBe(false);
    expect(channel.status().connected).toBe(false);
  });

  it("opens the line anew when something unreadable comes over it", async () => {
    let lines = 0;
    await broken((path, res) => void (path === "/events" && res.write(lines++ === 0 ? `${standing()}{"state":\n` : standing())));
    const { channel, states } = await bot();
    await until(() => channel.status().reason === CHANNEL_REASONS.reconnecting);
    await clock.advance(1_000);
    await until(() => channel.status().connected);
    expect(states.map((s) => s.reason ?? "connected")).toEqual([CHANNEL_REASONS.connecting, "connected", CHANNEL_REASONS.reconnecting, "connected"]);
  });

  it("takes a line without a sign of life for dead and opens another; a living one stays", async () => {
    let lines = 0;
    await broken((path, res) => {
      if (path !== "/events") return;
      lines++;
      res.write(standing());
    });
    const { channel } = await bot();
    await until(() => channel.status().connected);
    await clock.advance(SILENT_AFTER_MS);
    expect(channel.status().connected).toBe(false);
    await clock.advance(1_000);
    await until(() => lines === 2 && channel.status().connected);
  });

  it("lets a message that is being sent end, with its answer, before the program stops, and takes no new one", async () => {
    const { bridge, account } = await hold();
    const { channel } = await bot();
    let arrive: (ref: SentRef) => void = nothing;
    account.send = () => new Promise((resolve) => (arrive = resolve));
    const sending = channel.send(message);
    await until(() => arrive !== nothing);
    const closed = bridge.close();
    await until(() => !channel.status().connected); // so that the sender keeps the next one
    expect((await failure(channel.send(message))).maybeSent).toBe(false);
    expect(account.stops).toBe(0);
    arrive({ msgId: "m1", at: clock.now() });
    expect((await sending).msgId).toBe("m1");
    await closed;
    expect(account.stops).toBe(1);
    if (process.platform !== "win32") expect(existsSync(socketPath)).toBe(false);
  });
});

describe("signing in by hand", () => {
  it("shows a code to the bot, also to one that comes later, and the new state is known when the call is done", async () => {
    const { account, showCode } = await hold();
    const { channel } = await bot();
    account.disconnect();
    await until(() => channel.signInAgainState() === "allowed");
    await channel.signInAgain();
    expect(channel.status()).toMatchObject({ connected: false, needsQr: true });
    expect(channel.signInAgainState()).toBe("qr-live");
    showCode("code 1");
    await until(() => codes.length === 1);
    channel.stop();
    await until(() => codes.length === 1);
    const later = await bot();
    await until(() => codes.length === 2);
    expect(codes).toEqual(["code 1", "code 1"]);
    account.reconnect();
    await until(() => later.channel.status().connected);
  });
});
