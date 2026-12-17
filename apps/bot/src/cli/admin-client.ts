import { readFileSync } from "node:fs";
import type { CheckResult } from "@linglot/core";

export type AdminCheck = { reachable: false } | { reachable: true; results: CheckResult[] };

/** How the command line talks to the running bot's admin API (Task 24 serves it on 127.0.0.1). */
export interface AdminClient {
  /** `GET /api/check`: the running bot runs the read-only channel contract and returns it. */
  check(): Promise<AdminCheck>;
}

/**
 * The admin API over HTTP. The token is read from `data/config/admin-token` and sent as `Authorization: Bearer`.
 * Anything other than a JSON answer (no server, no token, refused) counts as "not reachable".
 */
export function httpAdminClient(o: { port: number; tokenFile: string; fetchImpl: typeof fetch; timeoutMs?: number }): AdminClient {
  return {
    async check() {
      let token: string;
      try {
        token = readFileSync(o.tokenFile, "utf8").trim();
      } catch {
        return { reachable: false };
      }
      try {
        const res = await o.fetchImpl(`http://127.0.0.1:${o.port}/api/check`, {
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(o.timeoutMs ?? 60_000),
        });
        if (!res.ok) return { reachable: false };
        const body = (await res.json()) as { results?: CheckResult[] };
        return Array.isArray(body.results) ? { reachable: true, results: body.results } : { reachable: false };
      } catch {
        return { reachable: false };
      }
    },
  };
}

/** For tests: answers with what it was given. */
export class FakeAdminClient implements AdminClient {
  calls = 0;
  constructor(private readonly answer: AdminCheck = { reachable: false }) {}
  check(): Promise<AdminCheck> {
    this.calls++;
    return Promise.resolve(this.answer);
  }
}
