import { request } from "node:http";
import { ChannelSendError, type Clock } from "@linglot/core";
import { decode, encode, errorIn, type Answer, type BridgeHealth, type Method } from "./wire.js";

const HEALTH_LIMIT_MS = 5_000;
const SIGN_OUT_LIMIT_MS = 30_000;

/** The Zalo program did not answer. `standing`: the connection to it stood, so it may have done what was asked. */
export class NoAnswerError extends Error {
  constructor(message: string, readonly standing: boolean, readonly code: string | undefined) {
    super(message);
    this.name = "NoAnswerError";
  }

  /** Nobody listens there. Every other failure leaves open that somebody does. */
  get nobody(): boolean {
    return !this.standing && (this.code === "ENOENT" || this.code === "ECONNREFUSED");
  }
}

type Where = { socketPath: string; clock: Clock };

/** One request on a connection of its own: whether that connection stood tells exactly whether the request can have arrived. */
function exchange(o: Where & { path: string; body?: string; limitMs: number }): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let standing = false;
    const req = request({ socketPath: o.socketPath, path: o.path, method: o.body === undefined ? "GET" : "POST", agent: false });
    const cancel = o.clock.setTimer(new Date(o.clock.now().getTime() + o.limitMs), () => req.destroy(new Error(`no answer within ${o.limitMs / 1000} s`)));
    const fail = (err: Error): void => {
      cancel();
      reject(new NoAnswerError(`The Zalo program did not answer: ${err.message}`, standing, (err as NodeJS.ErrnoException).code));
    };
    req.on("socket", (socket) => socket.once("connect", () => (standing = true)));
    req.on("error", fail);
    req.on("response", (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (part: string) => (body += part));
      res.on("error", fail);
      res.on("end", () => {
        cancel();
        try {
          resolve(decode(body));
        } catch (err) {
          fail(err as Error);
        }
      });
    });
    req.end(o.body);
  });
}

/** Asks the Zalo program to do one thing. Its own errors come back as they were; `NoAnswerError` when it did not answer. */
export async function callBridge(o: Where & { method: Method; args: unknown[]; limitMs: number }): Promise<unknown> {
  const answer = (await exchange({ ...o, path: `/call/${o.method}`, body: encode(o.args) })) as Answer;
  if (answer.error !== undefined) throw errorIn(answer.error);
  return answer.value;
}

/** Who holds the account through this socket; undefined when nobody is there. Throws when that cannot be told. */
export async function bridgeHealth(o: Where): Promise<BridgeHealth | undefined> {
  try {
    return (await exchange({ ...o, path: "/health", limitMs: HEALTH_LIMIT_MS })) as BridgeHealth;
  } catch (err) {
    if (err instanceof NoAnswerError && err.nobody) return undefined;
    throw err;
  }
}

/**
 * Has the Zalo program, if there is one, leave the account; it signs in again when a bot opens its line. False: `onlyIfIdle`, and a bot is
 * connected through it. Throws when it does not say what it did.
 */
export async function signOutBridge(o: Where & { onlyIfIdle?: boolean }): Promise<boolean> {
  try {
    return (await callBridge({ ...o, method: "signOut", args: [{ onlyIfIdle: o.onlyIfIdle === true }], limitMs: SIGN_OUT_LIMIT_MS })) === true;
  } catch (err) {
    if (err instanceof NoAnswerError && err.nobody) return true;
    throw err;
  }
}

/** Before a bot signs in to Zalo itself: the Zalo program on the same data must not use the account. False: another bot is connected through it. */
export function takeAccount(o: Where): Promise<boolean> {
  return signOutBridge({ ...o, onlyIfIdle: true });
}

/** What a failed call means for a message: only one that never had a connection has surely not been sent. */
export function asSendError(err: unknown): Error {
  if (err instanceof NoAnswerError) return new ChannelSendError(err.message, err.standing, { cause: err });
  return err instanceof Error ? err : new Error(String(err));
}
