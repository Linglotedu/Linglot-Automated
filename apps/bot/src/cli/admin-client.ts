import { readFileSync } from "node:fs";
import type { CheckResult } from "@linglot/core";

/** `down`: no bot answers. `refused`: a bot answers but rejects us (wrong token). `ok`: the check ran. */
export type AdminCheck = { state: "down" } | { state: "refused"; status: number } | { state: "ok"; results: CheckResult[] };

/** How the command line talks to the running bot's admin API (Task 24 serves it on 127.0.0.1). */
export interface AdminClient {
  /** `GET /api/check`: the running bot runs the read-only channel contract and returns it. */
  check(): Promise<AdminCheck>;
}

/**
 * The admin API over HTTP. The token is read from `data/config/admin-token` and sent as `Authorization: Bearer`.
 * No server (or no token file) is `down`; a non-OK answer (401, 403, …) is `refused`.
 */
export function httpAdminClient(o: { port: number; tokenFile: string; fetchImpl: typeof fetch; timeoutMs?: number }): AdminClient {
  return {
    async check() {
      let token: string;
      try {
        token = readFileSync(o.tokenFile, "utf8").trim();
      } catch {
        return { state: "down" };
      }
      let res: Response;
      try {
        res = await o.fetchImpl(`http://127.0.0.1:${o.port}/api/check`, {
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(o.timeoutMs ?? 60_000),
        });
      } catch {
        return { state: "down" };
      }
      if (!res.ok) return { state: "refused", status: res.status };
      try {
        const body = (await res.json()) as { results?: CheckResult[] };
        return Array.isArray(body.results) ? { state: "ok", results: body.results } : { state: "refused", status: res.status };
      } catch {
        return { state: "refused", status: res.status };
      }
    },
  };
}

/** For tests: answers with what it was given. */
export class FakeAdminClient implements AdminClient {
  calls = 0;
  constructor(private readonly answer: AdminCheck = { state: "down" }) {}
  check(): Promise<AdminCheck> {
    this.calls++;
    return Promise.resolve(this.answer);
  }
}
