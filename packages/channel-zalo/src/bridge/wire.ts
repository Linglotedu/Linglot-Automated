import { join } from "node:path";
import { ChannelSendError, SignInRefusedError, type ChannelStatus, type IncomingEvent, type SignInRefusal, type SignInState } from "@linglot/core";

/**
 * What the program that holds the Zalo connection and the bot say to each other: HTTP over a socket file in the data folder
 * they share. `POST /call/<method>` is one call of the channel, `GET /events` the open line (one JSON object a line), `GET /health`
 * who holds what.
 */

/** Windows has no socket files that Node can use; tests there meet on a pipe of the same name. */
export function bridgeSocket(dataDir: string): string {
  const file = join(dataDir, "run", "zalo.sock");
  return process.platform === "win32" ? `\\\\.\\pipe\\${file.replace(/[\\/:]/g, "-")}` : file;
}

export type BridgeState = { status: ChannelStatus; signInAgain: SignInState; qrSignIn: SignInState };
/** One line of `GET /events`. The state comes on every change and as a sign of life. */
export type Line = { state: BridgeState } | { event: IncomingEvent } | { qr: string };
/** `signedIn`: it uses the account (or is trying to); `bot`: a bot's line stands. */
export type BridgeHealth = { signedIn: boolean; bot: boolean; status: ChannelStatus };

export const METHODS = ["send", "react", "unsend", "typing", "listGroups", "groupMembers", "oldMessages", "recent", "signInAgain", "startQrSignIn", "signOut"] as const;
export type Method = (typeof METHODS)[number];

/** How often the open line shows a sign of life, and after how long without one the bot takes it for dead. */
export const ALIVE_EVERY_MS = 5_000;
export const SILENT_AFTER_MS = 20_000;

type WireError = { kind: "send"; message: string; maybeSent: boolean; refused: boolean } | { kind: "sign-in"; why: SignInRefusal } | { kind: "other"; message: string };
export type Answer = { value?: unknown; error?: WireError };

export function errorOut(err: unknown): WireError {
  if (err instanceof ChannelSendError) return { kind: "send", message: err.message, maybeSent: err.maybeSent, refused: err.refused };
  if (err instanceof SignInRefusedError) return { kind: "sign-in", why: err.why };
  return { kind: "other", message: err instanceof Error ? err.message : String(err) };
}

export function errorIn(e: WireError): Error {
  if (e.kind === "send") return new ChannelSendError(e.message, e.maybeSent, { refused: e.refused });
  if (e.kind === "sign-in") return new SignInRefusedError(e.why);
  return new Error(e.message);
}

/** JSON in which dates stay dates. */
export function encode(value: unknown): string {
  return JSON.stringify(value, function (this: Record<string, unknown>, key: string, plain: unknown) {
    const raw = this[key]; // `plain` is already the text a date turns itself into
    return raw instanceof Date ? { $date: Number.isNaN(raw.getTime()) ? null : raw.getTime() } : plain;
  });
}

export function decode(text: string): unknown {
  return JSON.parse(text, (_key, value: unknown) => {
    if (typeof value !== "object" || value === null || !("$date" in value)) return value;
    return new Date(typeof value.$date === "number" ? value.$date : Number.NaN);
  });
}
