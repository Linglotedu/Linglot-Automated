import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { pingRemoteCheck, sendTelegramText } from "./remote-check.js";

let server: Server | undefined;
afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

/** A local HTTP server answering `status`; returns its base URL and the requests it saw. */
async function fake(status: number): Promise<{ url: string; seen: { method: string; path: string }[] }> {
  const seen: { method: string; path: string }[] = [];
  server = createServer((req, res) => {
    seen.push({ method: req.method ?? "", path: req.url ?? "" });
    res.statusCode = status;
    res.end("OK");
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", () => r()));
  const addr = server.address();
  return { url: `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`, seen };
}

describe("pingRemoteCheck", () => {
  it("GETs the URL and reports success", async () => {
    const f = await fake(200);
    expect(await pingRemoteCheck(`${f.url}/abc-uuid`)).toEqual({ ok: true });
    expect(f.seen).toEqual([{ method: "GET", path: "/abc-uuid" }]);
  });

  it("reports the HTTP status, and an unreachable host by error class only", async () => {
    const f = await fake(404);
    expect(await pingRemoteCheck(`${f.url}/secret`)).toEqual({ ok: false, detail: "HTTP 404" });
    const r = await pingRemoteCheck("http://127.0.0.1:1/secret");
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("secret");
  });
});

describe("sendTelegramText", () => {
  it("never puts the token in the failure detail", async () => {
    const f = await fake(401);
    const fetchImpl: typeof fetch = (_u, init) => fetch(`${f.url}/send`, init);
    expect(await sendTelegramText({ token: "123:tok", chatId: "1", text: "x", fetchImpl })).toEqual({ ok: false, detail: "HTTP 401" });
    expect(f.seen[0]!.method).toBe("POST");
  });
});
