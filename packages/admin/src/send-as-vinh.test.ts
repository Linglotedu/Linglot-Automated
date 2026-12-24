import { readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SecretMeta, SecretStore } from "@linglot/host";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { createQrHolder, startAdmin, type AdminDeps, type AdminServer } from "./index.js";

class MemorySecrets implements SecretStore {
  values = new Map<string, string>();
  metas = new Map<string, SecretMeta>();
  get(name: string): Promise<string | undefined> {
    return Promise.resolve(this.values.get(name));
  }
  set(name: string, value: string, opts?: { expiresAt?: string }): Promise<void> {
    this.values.set(name, value);
    this.metas.set(name, { setAt: "2026-12-18T03:00:00.000Z", ...(opts?.expiresAt ? { expiresAt: opts.expiresAt } : {}) });
    return Promise.resolve();
  }
  list(): Promise<string[]> {
    return Promise.resolve([...this.values.keys()]);
  }
  meta(name: string): Promise<SecretMeta | undefined> {
    return Promise.resolve(this.metas.get(name));
  }
}

type Res = { status: number; headers: Record<string, string | string[] | undefined>; body: string };

function send(srv: AdminServer, o: { method?: string; path: string; headers?: Record<string, string>; body?: string; host?: string }): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: srv.port, method: o.method ?? "GET", path: o.path, headers: { host: o.host ?? `127.0.0.1:${srv.port}`, ...o.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(o.body);
  });
}

let tb: TestBot;
let srv: AdminServer;
let cookie: string;
let csrf: string;

async function boot(): Promise<void> {
  const deps: AdminDeps = {
    bot: tb.bot, channel: tb.channel, secrets: new MemorySecrets(), qr: createQrHolder(tb.clock), dataDir: tb.dir, version: "9.9.9-test",
    doctor: () => Promise.resolve([{ status: "ok" as const, textVi: "ổn" }]),
    backupNow: () => Promise.resolve({ file: join(tb.dir, "x.tar.gz"), bytes: 1 }),
  };
  srv = await startAdmin({ port: 0, host: "127.0.0.1", tokenFile: join(tb.dir, "config", "admin-token"), deps, clock: tb.clock, log: { info() {}, warn() {}, error() {} } });
  const token = readFileSync(join(tb.dir, "config", "admin-token"), "utf8").trim();
  const r = await send(srv, { path: `/?t=${token}` });
  const set = (r.headers["set-cookie"] as string[]).map((c) => c.split(";")[0] ?? "");
  cookie = `${set.join("; ")}; lgl_lang=vi`;
  csrf = (set.find((c) => c.startsWith("lgl_csrf=")) ?? "").slice("lgl_csrf=".length);
}
const post = (fields: Record<string, string>): Promise<Res> =>
  send(srv, { method: "POST", path: "/zalo/gui-tin", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: csrf, ...fields }).toString() });

beforeEach(async () => {
  tb = await createTestBot();
  tb.bot.services.directory.grantRole("bql-1", "bql");
  await boot();
});
afterEach(async () => {
  await srv.close();
  await tb.close();
});

describe("send one message as Vinh", () => {
  it("reviews first, queues once however many times it is sent, and audits it", async () => {
    const page = await send(srv, { path: "/zalo", headers: { cookie } });
    expect(page.body).toContain("Gửi một tin với tên Vinh");
    const review = await post({ nonce: "n1", to: "test", text: "Chào nhóm thử", step: "review" });
    expect(review.status).toBe(200);
    expect(review.body).toContain("Chào nhóm thử");
    const count = (): number => (tb.bot.services.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE idempotency_key = 'admin-send:n1'").get() as { n: number }).n;
    expect(count()).toBe(0);
    expect((await post({ nonce: "n1", to: "test", text: "Chào nhóm thử", step: "send" })).status).toBe(303);
    await post({ nonce: "n1", to: "test", text: "Chào nhóm thử", step: "send" });
    expect(count()).toBe(1);
    expect(tb.bot.services.db.prepare("SELECT thread_id FROM outbox WHERE idempotency_key = 'admin-send:n1'").get()).toEqual({ thread_id: "test" });
    expect(tb.bot.services.db.prepare("SELECT actor FROM audit WHERE action = 'admin.sendMessage'").all()).toEqual([{ actor: "admin-page" }]);
  });

  it("reaches the teachers' shared group once it is confirmed, and really sends there", async () => {
    const { directory, db } = tb.bot.services;
    for (const [id, source] of [["gv-online", "person"], ["gv-la", "rule"]] as const) {
      directory.upsertGroup({ zaloId: id, name: id.toUpperCase(), memberCount: 9 });
      directory.classifyGroup(id, { kind: "staff", confidence: 1, evidence: { source, detail: "test", at: tb.clock.now() } });
    }
    const page = (await send(srv, { path: "/zalo", headers: { cookie } })).body;
    expect(page).toContain("Nhóm chung của giáo viên: GV-ONLINE");
    expect(page).not.toContain("GV-LA");
    await post({ nonce: "n4", to: "staff:gv-la", text: "x", step: "send" });
    await post({ nonce: "n5", to: "staff:gv-online", text: "Thầy cô ơi", step: "send" });
    await tb.run(120_000);
    expect(tb.channel.sent.map((m) => [m.threadId, m.text])).toEqual([["gv-online", "Thầy cô ơi"]]);
    expect(db.prepare("SELECT state FROM outbox WHERE idempotency_key LIKE 'admin-send:%'").all()).toEqual([{ state: "sent" }]);
  });

  it("sends only to the control group, the test group or the management", async () => {
    await post({ nonce: "n2", to: "user:someone-else", text: "x", step: "send" });
    await post({ nonce: "n3", to: "user:bql-1", text: "Chào cô", step: "send" });
    const rows = tb.bot.services.db.prepare("SELECT thread_id FROM outbox WHERE idempotency_key LIKE 'admin-send:%'").all();
    expect(rows).toEqual([{ thread_id: "bql-1" }]);
  });
});
