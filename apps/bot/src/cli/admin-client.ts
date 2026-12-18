import { readFileSync } from "node:fs";
import type { CheckResult } from "@linglot/core";

/** `down`: no bot answers. `refused`: a bot answers but rejects us (wrong token). `ok`: the check ran. */
export type AdminCheck = { state: "down" } | { state: "refused"; status: number } | { state: "ok"; results: CheckResult[] };

/** The answer of `POST /api/settings/reset`. `missing`: no such override is stored. */
export type AdminReset = { state: "down" } | { state: "refused"; status: number } | { state: "missing" } | { state: "moved" } | { state: "ok"; old: unknown };

/** The admin page of a moved folder answers every API call 503 (it only hands out the move file). */
export const MOVED_FOLDER_VI = "Thư mục này đã chuyển máy (có MOVED.txt): bot ở đây không chạy nữa, nên không làm việc này ở đây.";

/** How the command line talks to the running bot's admin API (Task 24 serves it on 127.0.0.1). */
export interface AdminClient {
  /** `GET /api/check`: the running bot runs the read-only channel contract and returns it. */
  check(): Promise<AdminCheck>;
  /** `POST /api/settings/reset`: the running bot removes one stored override (audited, job times recomputed). */
  resetSetting(scope: string, path: string, classId: string): Promise<AdminReset>;
}

/**
 * The admin API over HTTP. The token is read from `data/config/admin-token` and sent as `Authorization: Bearer`.
 * No server (or no token file) is `down`; a non-OK answer (401, 403, …) is `refused`.
 */
export function httpAdminClient(o: { port: number; tokenFile: string; fetchImpl: typeof fetch; timeoutMs?: number }): AdminClient {
  const tokenOf = (): string | undefined => {
    try {
      return readFileSync(o.tokenFile, "utf8").trim();
    } catch {
      return undefined;
    }
  };
  return {
    async resetSetting(scope, path, classId) {
      const token = tokenOf();
      if (token === undefined) return { state: "down" };
      let res: Response;
      try {
        res = await o.fetchImpl(`http://127.0.0.1:${o.port}/api/settings/reset`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ scope, path, classId }),
          signal: AbortSignal.timeout(o.timeoutMs ?? 60_000),
        });
      } catch {
        return { state: "down" };
      }
      if (res.status === 404) return { state: "missing" };
      if (res.status === 503) return { state: "moved" };
      if (!res.ok) return { state: "refused", status: res.status };
      try {
        return { state: "ok", old: ((await res.json()) as { old?: unknown }).old };
      } catch {
        return { state: "refused", status: res.status };
      }
    },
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
  resets: { scope: string; path: string; classId: string }[] = [];
  constructor(private readonly answer: AdminCheck = { state: "down" }, private readonly resetAnswer: AdminReset = { state: "down" }) {}
  resetSetting(scope: string, path: string, classId: string): Promise<AdminReset> {
    this.resets.push({ scope, path, classId });
    return Promise.resolve(this.resetAnswer);
  }
  check(): Promise<AdminCheck> {
    this.calls++;
    return Promise.resolve(this.answer);
  }
}
