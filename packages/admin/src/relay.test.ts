import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pauseAll, startAll, type StartDeps } from "@linglot/core";
import type { SecretMeta, SecretStore } from "@linglot/host";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { createQrHolder, startAdmin, type AdminServer } from "./index.js";

const KEY = "khoa-thu-nghiem-0123456789";
const TEXT = "B2.11 vắng Minh Anh, Bảo Châu ạ\n(chưa thấy vào lớp)";

class OneSecret implements SecretStore {
  constructor(private value: string | undefined) {}
  get(name: string): Promise<string | undefined> {
    return Promise.resolve(name === "STAFF_RELAY_KEY" ? this.value : undefined);
  }
  set(name: string, value: string): Promise<void> {
    if (name === "STAFF_RELAY_KEY") this.value = value;
    return Promise.resolve();
  }
  list(): Promise<string[]> {
    return Promise.resolve([]);
  }
  meta(): Promise<SecretMeta | undefined> {
    return Promise.resolve(undefined);
  }
}

let tb: TestBot;
let srv: AdminServer;
let secrets: OneSecret;

async function begin(key: string | undefined = KEY): Promise<void> {
  secrets = new OneSecret(key);
  srv = await startAdmin({
    port: 0, tokenFile: join(tb.dir, "config", "admin-token"), clock: tb.clock, log: { info() {}, warn() {}, error() {} },
    deps: {
      bot: tb.bot, channel: tb.channel, secrets, qr: createQrHolder(tb.clock), dataDir: tb.dir, version: "9.9.9-test",
      doctor: () => Promise.resolve([]), backupNow: () => Promise.resolve({ file: "x", bytes: 1 }),
    },
  });
}

const at = (minutes: number): string => new Date(tb.clock.now().getTime() + minutes * 60_000).toISOString();
const message = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  schema: "linglot.staff-message/1", id: "B2.11-2026-12-21-2000:attendance", kind: "attendance", classId: "B2.11", createdAt: at(0), expiresAt: at(30), text: TEXT, ...over,
});
async function post(body: unknown, o: { key?: string; method?: string } = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const r = await fetch(`http://127.0.0.1:${srv.port}/relay/staff-message`, {
    method: o.method ?? "POST", headers: { "content-type": "application/json", authorization: `Bearer ${o.key ?? KEY}` },
    ...(o.method === "GET" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}
const rows = (): { state: string; thread_id: string; text: string; deadline: string }[] =>
  tb.bot.services.db.prepare("SELECT state, thread_id, json_extract(message_json, '$.text') AS text, deadline FROM outbox WHERE feature = 'zoom-attendance' ORDER BY seq").all() as never;
const mode = (m: "off" | "shadow" | "auto"): void => tb.bot.services.modes.set("zoom-attendance", m, { kind: "admin-page" } as never, "test");

beforeEach(async () => {
  tb = await createTestBot();
  tb.bot.services.modes.declare("zoom-attendance", { defaultMode: "shadow", ownSwitch: true });
  const d = tb.bot.services.directory;
  d.upsertGroup({ zaloId: "online", name: "GV LINGLOT ONLINE", memberCount: 23 });
  d.classifyGroup("online", { kind: "staff", confidence: 1, evidence: { source: "person", detail: "test", at: tb.clock.now() } });
});
afterEach(async () => {
  await (srv as AdminServer | undefined)?.close();
  srv = undefined as unknown as AdminServer;
  await tb.close();
});

describe("the attendance relay", () => {
  it("only drafts at first, word for word, and queues once it is switched on; a repeat is a duplicate", async () => {
    await begin();
    expect(await post(message())).toEqual({ status: 200, body: { ok: true, status: "shadow" } });
    expect(rows()).toMatchObject([{ state: "draft", thread_id: "online", text: TEXT, deadline: at(30) }]);
    mode("auto");
    expect((await post(message())).body).toEqual({ ok: true, status: "queued" });
    expect((await post(message({ text: "khác" }))).body).toEqual({ ok: true, status: "duplicate" });
    expect(rows().filter((r) => r.state !== "draft")).toMatchObject([{ thread_id: "online", text: TEXT }]);
  });

  it("sends a queued message to the staff group exactly as it was written, and drops one that waited too long", async () => {
    await begin();
    mode("auto");
    await post(message());
    await tb.flush();
    expect(tb.channel.sent.filter((m) => m.threadId === "online")).toMatchObject([{ text: TEXT }]);
    tb.channel.sent.length = 0;
    tb.bot.services.settings.setOverride("outbox", "paused", true, "test", "test");
    await post(message({ id: "B2.11:joined:s1", kind: "joined", text: "Minh Anh vào rồi ạ" }));
    await tb.run(31 * 60_000);
    tb.bot.services.settings.setOverride("outbox", "paused", false, "test", "test");
    await tb.flush();
    expect(tb.channel.sent.filter((m) => m.threadId === "online")).toEqual([]);
    expect(rows().map((r) => r.state)).toEqual(["sent", "skipped"]);
  });

  it("is not switched on by the start of everything else, but a pause does switch it off", () => {
    const d = tb.bot.services as unknown as StartDeps;
    const by = { kind: "admin-page" } as never;
    startAll(d, [], by);
    expect(tb.bot.services.modes.get("zoom-attendance")).toBe("shadow");
    mode("auto");
    pauseAll(d, by);
    expect(tb.bot.services.modes.get("zoom-attendance")).toBe("shadow");
  });

  it("answers a wrong key, a bad body, a late message and an oversized one so that nobody retries", async () => {
    await begin();
    expect((await post(message(), { key: "sai" })).status).toBe(401);
    for (const bad of ["{", {}, message({ id: "có dấu" }), message({ text: " " }), message({ text: "x".repeat(1501) }), message({ expiresAt: at(-1) }), message({ expiresAt: at(121) }), message({ kind: "recording" })]) expect((await post(bad)).status).toBe(400);
    expect((await post(message({ createdAt: at(-60), expiresAt: at(-1) }))).body).toEqual({ ok: true, status: "expired" });
    expect((await post("x".repeat(70_000))).status).toBe(413);
    expect((await post("", { method: "GET" })).status).toBe(405);
    expect(rows()).toEqual([]);
  });

  it("asks to try again while it is off, has no key, knows no staff group or Zalo is away", async () => {
    await begin();
    mode("off");
    expect((await post(message())).status).toBe(503);
    mode("auto");
    tb.channel.disconnect();
    expect((await post(message())).status).toBe(503);
    tb.channel.reconnect();
    tb.bot.services.directory.classifyGroup("online", { kind: "unknown", confidence: 1, evidence: { source: "person", detail: "test", at: tb.clock.now() } } as never);
    expect((await post(message())).status).toBe(503);
    await srv.close();
    await begin("");
    expect((await post(message())).status).toBe(503);
    expect(rows()).toEqual([]);
  });
});
