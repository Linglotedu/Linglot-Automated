import type { GoogleAuth } from "./google-auth.js";
import { RosterNotConfigured } from "./google-auth.js";

/** Whether the class files can be opened: the key is missing, cannot be read, is refused by Google (or Google is out of reach), or works. */
export type GoogleStatus = { state: "missing" | "unreadable" | "failing" | "ok"; /** The address to share a class file with. */ email?: string; detail?: string };

/** An answer is asked of Google at most this often. */
const KEEP_MS = 10 * 60_000;
const FAIL_KEEP_MS = 60_000;

/**
 * The state of the Google key for the Status page and for what Vinh says about himself: only the service account's address is
 * ever given out, never the key.
 */
export class GoogleKey {
  private last: { at: number; status: GoogleStatus } | undefined;
  private known: string | undefined;

  constructor(private readonly o: { auth: GoogleAuth; now: () => number }) {}

  /** Asks Google for a token with the key (kept for ten minutes, a failure for one). Never throws. */
  async status(): Promise<GoogleStatus> {
    const email = await this.refresh();
    if (typeof email !== "string") {
      this.last = undefined;
      return email;
    }
    const now = this.o.now();
    if (this.last && this.last.status.email === email && now - this.last.at < (this.last.status.state === "ok" ? KEEP_MS : FAIL_KEEP_MS)) return this.last.status;
    let status: GoogleStatus;
    try {
      await this.o.auth.token();
      status = { state: "ok", email };
    } catch (err) {
      status = { state: "failing", email, detail: err instanceof Error ? err.message : String(err) };
    }
    this.last = { at: now, status };
    return status;
  }

  /** The address as last read from the key; reads the key again behind the scenes (no network), so a key pasted later is known by the next question. */
  email(): string | undefined {
    void this.refresh().catch(() => undefined);
    return this.known;
  }

  private async refresh(): Promise<string | GoogleStatus> {
    try {
      this.known = await this.o.auth.email();
      return this.known;
    } catch (err) {
      this.known = undefined;
      return { state: err instanceof RosterNotConfigured && !err.unreadable ? "missing" : "unreadable" };
    }
  }
}
