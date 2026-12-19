import { readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SecretMeta, SecretStore } from "@linglot/host";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { createQrHolder, startAdmin, type AdminDeps, type AdminServer } from "./index.js";

class MemorySecrets implements SecretStore {
  values = new Map<string, string>();
  get(n: string): Promise<string | undefined> {
    return Promise.resolve(this.values.get(n));
  }
  set(n: string, v: string): Promise<void> {
    this.values.set(n, v);
    return Promise.resolve();
  }
  list(): Promise<string[]> {
    return Promise.resolve([...this.values.keys()]);
  }
  meta(n: string): Promise<SecretMeta | undefined> {
    return Promise.resolve(this.values.has(n) ? { setAt: "2026-12-20T00:00:00.000Z" } : undefined);
  }
}

type Res = { status: number; headers: Record<string, string | string[] | undefined>; body: string };
let tb: TestBot;
let srv: AdminServer;
let cookie: string;
let csrf: string;
let secrets: MemorySecrets;

function send(o: { method?: string; path: string; body?: string }): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: srv.port, method: o.method ?? "GET", path: o.path, headers: { host: `127.0.0.1:${srv.port}`, cookie, "content-type": "application/x-www-form-urlencoded" } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(o.body);
  });
}
const post = (path: string, fields: Record<string, string | string[]>): Promise<Res> => {
  const p = new URLSearchParams({ _csrf: csrf });
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) p.append(k, x);
  return send({ method: "POST", path, body: p.toString() });
};

beforeEach(async () => {
  tb = await createTestBot({ machine: { controlGroupId: undefined, testGroupId: undefined } });
  delete tb.bot.services.machine.controlGroupId;
  delete tb.bot.services.machine.testGroupId;
  tb.channel.groups = [
    { id: "g-ctl", name: "Điều hành Linglot", memberCount: 3 },
    { id: "g-test", name: "Testing ground", memberCount: 2 },
  ];
  tb.channel.members.set("g-ctl", [{ id: "u-ha", displayName: "Cô Hà", isSelf: false }, { id: "u-lan", displayName: "Cô Lan", isSelf: false }]);
  secrets = new MemorySecrets();
  const deps: AdminDeps = {
    bot: tb.bot, channel: tb.channel, secrets, qr: createQrHolder(tb.clock), dataDir: tb.dir, version: "9.9.9-test",
    doctor: () => Promise.resolve([]),
    backupNow: () => Promise.resolve({ file: "x", bytes: 1 }),
  };
  srv = await startAdmin({ port: 0, host: "127.0.0.1", tokenFile: join(tb.dir, "config", "admin-token"), deps, clock: tb.clock, log: { info() {}, warn() {}, error() {} } });
  const token = readFileSync(join(tb.dir, "config", "admin-token"), "utf8").trim();
  cookie = "";
  const r = await send({ path: `/?t=${token}` });
  const set = (r.headers["set-cookie"] as string[]).map((c) => c.split(";")[0] ?? "");
  cookie = `${set.join("; ")}; lgl_lang=en`;
  csrf = (set.find((c) => c.startsWith("lgl_csrf=")) ?? "").slice("lgl_csrf=".length);
});
afterEach(async () => {
  await srv.close();
  await tb.close();
});

describe("the first-run setup page", () => {
  it("opens instead of the status page while no control group is chosen, and walks through the four steps", async () => {
    const home = await send({ path: "/" });
    expect(home.status).toBe(303);
    expect(home.headers.location).toBe("/thiet-lap");
    const page = (await send({ path: "/thiet-lap" })).body;
    for (const s of ["Step 1. Sign in to Zalo", "Step 2. Choose the control group", "Step 3. Alerts on Telegram", "Step 4. Finish"]) expect(page).toContain(s);
    expect(page).toContain("The bot is connected to Zalo");
    expect(page).toContain("Điều hành Linglot");
  });

  it("asks for Zalo first: without it the group step waits and the page reloads itself", async () => {
    tb.channel.takeover();
    tb.channel.takeover();
    const page = (await send({ path: "/thiet-lap" })).body;
    expect(page).toContain("Do step 1 first");
    expect(page).toContain('data-refresh="5"');
  });

  it("pins the first control group without the typed word, then the management, and the status page opens again", async () => {
    const r = await post("/thiet-lap/nhom", { controlGroupId: "g-ctl", testGroupId: "g-test" });
    expect(r.headers.location).toBe("/thiet-lap#nhom");
    expect(tb.bot.services.machine.controlGroupId).toBe("g-ctl");
    expect(readFileSync(join(tb.dir, "config", "machine.yaml"), "utf8")).toContain("controlGroupId: g-ctl");
    expect((await send({ path: "/thiet-lap" })).body).toContain("Nobody is management yet");
    await post("/thiet-lap/nguoi", { member: ["u-ha", "u-lan"], bql: ["u-ha"] });
    expect(tb.bot.services.directory.hasRole("u-ha", "bql")).toBe(true);
    expect(tb.bot.services.directory.hasRole("u-lan", "bql")).toBe(false);
    expect((await send({ path: "/thiet-lap" })).body).toContain("Done! The bot is ready.");
    expect((await send({ path: "/" })).status).toBe(200);
    // Choosing again here is refused: a change goes through Settings and its typed word.
    await post("/thiet-lap/nhom", { controlGroupId: "g-test" });
    expect(tb.bot.services.machine.controlGroupId).toBe("g-ctl");
  });

  it("refuses the same group twice and a group Zalo does not list", async () => {
    await post("/thiet-lap/nhom", { controlGroupId: "g-ctl", testGroupId: "g-ctl" });
    expect(tb.bot.services.machine.controlGroupId).toBeUndefined();
    await post("/thiet-lap/nhom", { controlGroupId: "g-nope" });
    expect(tb.bot.services.machine.controlGroupId).toBeUndefined();
  });

  it("lets the optional steps be skipped, and says so; saving the alert keys stores them", async () => {
    await post("/thiet-lap/bo-qua", { step: "alerts" });
    await post("/thiet-lap/bo-qua", { step: "password" });
    expect((await post("/thiet-lap/bo-qua", { step: "zalo" })).status).toBe(303);
    const page = (await send({ path: "/thiet-lap" })).body;
    expect(page).toMatch(/Step 3\. Alerts on Telegram.*Skipped/s);
    expect(JSON.parse(readFileSync(join(tb.dir, "config", "setup.json"), "utf8"))).toEqual({ skipped: ["alerts", "password"] });
    await post("/thiet-lap/bao-dong", { TELEGRAM_BOT_TOKEN: "123456789:AAH-abcdefghijklmnopqrstuvwxyz012345", TELEGRAM_CHAT_ID: "-1001234567890" });
    expect(secrets.values.get("TELEGRAM_CHAT_ID")).toBe("-1001234567890");
    expect((await send({ path: "/thiet-lap" })).body).toContain("The Telegram keys are set.");
  });

  it("is linked from Settings so it can be opened again", async () => {
    tb.bot.services.machine.controlGroupId = "g-ctl";
    expect((await send({ path: "/cai-dat" })).body).toContain('<a href="/thiet-lap">Open “First-time setup” again</a>');
  });
});
