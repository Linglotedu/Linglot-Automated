import { mkdirSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname } from "node:path";
import { CHANNEL_REASONS, ChannelSendError, SignInRefusedError, type Channel, type Clock, type IncomingEvent } from "@linglot/core";
import { bridgeHealth } from "./client.js";
import { ALIVE_EVERY_MS, decode, encode, errorOut, METHODS, type Answer, type BridgeHealth, type BridgeState, type Line, type Method } from "./wire.js";

/** The last events, kept for a bot that was away: some days of all chats (150 to 450 a day, once 1,460). */
const KEEP = 2_000;
/** A stop waits this long for what is being sent. */
const STOP_WAIT_MS = 20_000;

type HeldChannel = Channel & { stop(): void };
type Log = { info(o: Record<string, unknown>, msg: string): void; warn(o: Record<string, unknown>, msg: string): void; error(o: Record<string, unknown>, msg: string): void };

export type ZaloBridgeOptions = {
  socketPath: string;
  /** Builds the channel (called once); `onQr` takes each new QR code. */
  channel: (onQr: (png: Buffer) => void) => HeldChannel;
  clock: Clock;
  log: Log;
  /** The data has moved to another computer: the account is never used from here again. */
  moved: () => boolean;
  /** A sign-in hangs, and only a fresh process ends it. */
  onStuck: () => void;
  keep?: number;
};

/**
 * Holds the Zalo connection for a bot that may come and go: an update restarts the bot, never the sign-in. It signs in when a bot first
 * opens its line, and stays signed in without one until it is told to leave the account or the data has moved. One bot at a time.
 */
export class ZaloBridge {
  private readonly channel: HeldChannel;
  private readonly server: Server;
  private line: ServerResponse | undefined;
  private signedIn = false;
  private qr: string | undefined;
  private readonly kept: { at: number; event: IncomingEvent }[] = [];
  /** The newest moment of anything no longer kept. */
  private forgotten = Number.NEGATIVE_INFINITY;
  /** Calls under way, until their answer has left. */
  private readonly running = new Set<Promise<void>>();
  private closing = false;
  private cancelTick: (() => void) | undefined;

  constructor(private readonly o: ZaloBridgeOptions) {
    this.channel = o.channel((png) => {
      this.qr = png.toString("base64");
      this.push({ qr: this.qr });
    });
    this.channel.onStatus?.((s) => {
      this.push({ state: this.state() });
      if (s.reason === CHANNEL_REASONS.loginStuck) o.onStuck();
    });
    this.server = createServer((req, res) => void this.handle(req, res));
  }

  /** Throws when another program answers on the socket (or may): it could be signed in already. */
  async listen(): Promise<void> {
    if ((await bridgeHealth(this.o)) !== undefined) throw new Error("Another Zalo program answers on this data folder already");
    if (process.platform !== "win32") {
      mkdirSync(dirname(this.o.socketPath), { recursive: true });
      rmSync(this.o.socketPath, { force: true }); // left behind by one that was killed
    }
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.o.socketPath, () => resolve());
    });
    this.tick();
  }

  /** Takes nothing new, lets what is being sent end, then leaves the account. */
  async close(): Promise<void> {
    this.closing = true;
    this.cancelTick?.();
    this.push({ state: this.state() }); // the bot keeps what is due for the next program
    await Promise.race([Promise.allSettled([...this.running]), this.o.clock.sleep(STOP_WAIT_MS)]);
    this.leave();
    this.line?.end();
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
      this.server.closeAllConnections();
    });
  }

  health(): BridgeHealth {
    return { signedIn: this.signedIn, bot: this.line !== undefined, status: this.state().status };
  }

  private state(): BridgeState {
    if (!this.signedIn || this.closing) return { status: { connected: false, reason: CHANNEL_REASONS.disconnected }, signInAgain: "not-started", qrSignIn: "not-started" };
    return { status: this.channel.status(), signInAgain: this.channel.signInAgainState?.() ?? "not-started", qrSignIn: this.channel.qrSignInState?.() ?? "not-started" };
  }

  private tick(): void {
    if (this.signedIn && this.o.moved()) {
      this.o.log.warn({}, "the data has moved to another computer");
      this.leave();
    }
    this.push({ state: this.state() });
    this.cancelTick = this.o.clock.setTimer(new Date(this.o.clock.now().getTime() + ALIVE_EVERY_MS), () => this.tick());
  }

  private push(line: Line): void {
    this.line?.write(`${encode(line)}\n`);
  }

  private attach(res: ServerResponse): void {
    if (this.closing || this.line !== undefined) {
      if (!this.closing) this.o.log.warn({}, "a second bot asked for the line while the first one's stands; refused");
      res.writeHead(this.closing ? 503 : 409).end();
      return;
    }
    res.writeHead(200, { "content-type": "application/x-ndjson" });
    res.on("error", () => undefined); // "close" follows
    res.on("close", () => {
      if (this.line !== res) return;
      this.line = undefined;
      this.o.log.info({}, "the bot's line has ended");
    });
    this.line = res;
    this.o.log.info({ signedIn: this.signedIn }, "a bot opened its line");
    this.signIn();
    this.push({ state: this.state() });
    if (this.qr !== undefined && this.channel.status().needsQr) this.push({ qr: this.qr });
  }

  private signIn(): void {
    if (this.signedIn || this.o.moved()) return;
    this.signedIn = true;
    this.channel.start((event) => this.take(event)).catch((err: unknown) => this.o.log.error({ err: errorOut(err) }, "the Zalo channel did not start"));
  }

  private leave(): void {
    if (!this.signedIn) return;
    this.signedIn = false;
    this.qr = undefined;
    this.channel.stop();
    this.o.log.info({}, "the Zalo account is no longer used from here");
    this.push({ state: this.state() });
  }

  private take(event: IncomingEvent): void {
    this.kept.push({ at: this.o.clock.now().getTime(), event });
    if (this.kept.length > (this.o.keep ?? KEEP)) {
      const old = this.kept.shift();
      if (old !== undefined) this.forgotten = Math.max(this.forgotten, old.at, old.event.at.getTime() || 0);
    }
    this.push({ event });
  }

  /**
   * What came since `since`. When this connection and what is kept both reach back to it, that is all there is, and Zalo is not asked;
   * otherwise Zalo's own answer and what is kept together.
   */
  private async recent(since: Date): Promise<{ events: IncomingEvent[]; whole: boolean }> {
    const from = since.getTime();
    const kept = this.kept.filter((k) => k.at >= from || k.event.at.getTime() >= from).map((k) => k.event);
    const { connected, since: connectedSince } = this.channel.status();
    if (connected && connectedSince !== undefined && connectedSince.getTime() <= from && this.forgotten < from) return { events: kept, whole: true };
    const asked = (await this.channel.recent?.(since))?.events ?? [];
    const known = new Set(asked.map((e) => `${e.kind} ${e.msgId}`));
    return { events: [...asked, ...kept.filter((e) => !known.has(`${e.kind} ${e.msgId}`))], whole: false };
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === "GET" && req.url === "/health") return void res.writeHead(200, { "content-type": "application/json" }).end(encode(this.health()));
    if (req.method === "GET" && req.url === "/events") return this.attach(res);
    const method = METHODS.find((m) => req.url === `/call/${m}`);
    if (req.method !== "POST" || method === undefined) return void res.writeHead(404).end("{}");
    const done = this.serve(method, req, res);
    if (method === "signOut") return done; // it waits for the others
    this.running.add(done);
    await done.finally(() => this.running.delete(done));
  }

  private async serve(method: Method, req: IncomingMessage, res: ServerResponse): Promise<void> {
    let answer: Answer;
    try {
      let body = "";
      req.setEncoding("utf8");
      for await (const part of req) body += part as string;
      answer = { value: await this.call(method, decode(body) as unknown[]) };
    } catch (err) {
      answer = { error: errorOut(err) };
    }
    await new Promise<void>((resolve) => {
      res.on("error", () => resolve()); // whoever asked has gone
      res.on("close", () => resolve());
      res.writeHead(200, { "content-type": "application/json" }).end(encode(answer));
    });
  }

  private async call(method: Method, args: unknown[]): Promise<unknown> {
    if (method === "signOut") {
      if ((args[0] as { onlyIfIdle: boolean }).onlyIfIdle && this.line !== undefined) return false;
      this.leave();
      await Promise.allSettled([...this.running]);
      return true;
    }
    if (this.closing) throw new ChannelSendError("The Zalo program is stopping", false);
    if (method === "signInAgain" || method === "startQrSignIn") {
      if (!this.signedIn) throw new SignInRefusedError("not-started");
      await this.channel[method]?.();
      return this.state();
    }
    // A stopped channel still has its session: without this line it would go on sending after a sign-out.
    if (!this.signedIn) throw new ChannelSendError("Zalo is not signed in", false);
    if (method === "recent") return this.recent(args[0] as Date);
    return (this.channel[method] as (...a: unknown[]) => Promise<unknown>).apply(this.channel, args);
  }
}
