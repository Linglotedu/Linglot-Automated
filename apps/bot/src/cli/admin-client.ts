import { readFileSync } from "node:fs";
import type { CheckResult } from "@linglot/core";

/** `down`: no bot answers. `refused`: a bot answers but rejects us (wrong token). `ok`: the check ran. */
type AdminCheck = { state: "down" } | { state: "refused"; status: number } | { state: "ok"; results: CheckResult[] };

/** The answer of `POST /api/settings/reset`. `missing`: no such override is stored. */
type AdminReset = { state: "down" } | { state: "refused"; status: number } | { state: "missing" } | { state: "moved" } | { state: "ok"; old: unknown };

/** The answer of `POST /api/settings/set`. `invalid`: there is no such setting, or it does not take that value. */
type AdminSet = { state: "down" } | { state: "refused"; status: number } | { state: "moved" } | { state: "invalid"; error: string } | { state: "ok"; old: unknown; value: unknown };

/** The answer of `POST /api/notes`. `missing`: the notebook has no such entry. */
/** What a number of `notes forget` counts; a memory without it. */
export type NoteKind = "fact" | "reminder";
type AdminNote = { state: "down" } | { state: "refused"; status: number } | { state: "missing" } | { state: "moved" } | { state: "ok" };

/** The admin page of a moved folder answers every API call 503 (it only hands out the move file). */
export const MOVED_FOLDER_VI = "Thư mục này đã chuyển máy (có MOVED.txt): bot ở đây không chạy nữa, nên không làm việc này ở đây.";

/** How the command line talks to the running bot's admin API (Task 24 serves it on 127.0.0.1). */
export interface AdminClient {
  /** `GET /api/check`: the running bot runs the read-only channel contract and returns it. */
  check(): Promise<AdminCheck>;
  /** `POST /api/settings/reset`: the running bot removes one stored override (audited, job times recomputed). */
  resetSetting(scope: string, path: string, classId: string): Promise<AdminReset>;
  /** `POST /api/settings/set`: the running bot stores one override, `text` as typed (checked, audited, job times recomputed). */
  setSetting(scope: string, path: string, classId: string, text: string): Promise<AdminSet>;
  /** `POST /api/notes`: the running bot closes an entry of the notebook page (`done`), or drops something he remembers (`forget`); audited. */
  /** `kind`: what `id` numbers; without it an entry of the problem list (done) or a memory (forget). */
  settleNote(does: "done" | "forget", id: number, why: string, kind?: NoteKind): Promise<AdminNote>;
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
  /** Undefined when no bot answers. */
  const post = async (path: string, body: object): Promise<Response | undefined> => {
    const token = tokenOf();
    if (token === undefined) return undefined;
    try {
      return await o.fetchImpl(`http://127.0.0.1:${o.port}${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(o.timeoutMs ?? 60_000),
      });
    } catch {
      return undefined;
    }
  };
  return {
    async setSetting(scope, path, classId, text) {
      const res = await post("/api/settings/set", { scope, path, classId, text });
      if (res === undefined) return { state: "down" };
      if (res.status === 503) return { state: "moved" };
      if (!res.ok && res.status !== 422) return { state: "refused", status: res.status };
      try {
        const body = (await res.json()) as { old?: unknown; value?: unknown; error?: string };
        return res.ok ? { state: "ok", old: body.old, value: body.value } : { state: "invalid", error: body.error ?? "" };
      } catch {
        return { state: "refused", status: res.status };
      }
    },
    async resetSetting(scope, path, classId) {
      const res = await post("/api/settings/reset", { scope, path, classId });
      if (res === undefined) return { state: "down" };
      if (res.status === 404) return { state: "missing" };
      if (res.status === 503) return { state: "moved" };
      if (!res.ok) return { state: "refused", status: res.status };
      try {
        return { state: "ok", old: ((await res.json()) as { old?: unknown }).old };
      } catch {
        return { state: "refused", status: res.status };
      }
    },
    async settleNote(does, id, why, kind) {
      const res = await post("/api/notes", { does, id, why, kind });
      if (res === undefined) return { state: "down" };
      if (res.status === 404) return { state: "missing" };
      if (res.status === 503) return { state: "moved" };
      return res.ok ? { state: "ok" } : { state: "refused", status: res.status };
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
  sets: { scope: string; path: string; classId: string; text: string }[] = [];
  notes: { does: string; id: number; why: string; kind?: NoteKind }[] = [];
  noteAnswer: (id: number) => AdminNote = () => ({ state: "down" });
  constructor(private readonly answer: AdminCheck = { state: "down" }, private readonly resetAnswer: AdminReset = { state: "down" }, private readonly setAnswer: AdminSet = { state: "down" }) {}
  setSetting(scope: string, path: string, classId: string, text: string): Promise<AdminSet> {
    this.sets.push({ scope, path, classId, text });
    return Promise.resolve(this.setAnswer);
  }
  resetSetting(scope: string, path: string, classId: string): Promise<AdminReset> {
    this.resets.push({ scope, path, classId });
    return Promise.resolve(this.resetAnswer);
  }
  settleNote(does: "done" | "forget", id: number, why: string, kind?: NoteKind): Promise<AdminNote> {
    this.notes.push({ does, id, why, ...(kind !== undefined ? { kind } : {}) });
    return Promise.resolve(this.noteAnswer(id));
  }
  check(): Promise<AdminCheck> {
    this.calls++;
    return Promise.resolve(this.answer);
  }
}
