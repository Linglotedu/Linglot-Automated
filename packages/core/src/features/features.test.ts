import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { defineAction } from "../commands/action.js";
import { CommandBus } from "../commands/bus.js";
import { ActionNames } from "../commands/intent.js";
import { ModeRegistry } from "../commands/modes.js";
import { openDatabase, type Db } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { Directory } from "../directory/directory.js";
import { EventBus } from "../events/bus.js";
import { coreMigrations } from "../settings/core-migrations.js";
import { SettingsRegistry } from "../settings/settings.js";
import { defineFeature, defineObserver, definePack, type FeatureDef, type Platform, type SchedulePort } from "./feature.js";
import { lintFeatureTables } from "../db/additive-lint.js";
import { DbAccessError, guardDb, namedParameters, type FeatureDb } from "./guarded-db.js";
import { PluginHost } from "./plugin-host.js";
import { renderTemplate, TemplateError } from "./templates.js";

describe("renderTemplate", () => {
  it("fills variables, dotted paths, lists and conditions", () => {
    const src = "Chào {{name}} ({{class.id}})\n{{#each items}}- {{this}}\n{{/each}}{{#if late}}Trễ {{days}} ngày{{/if}}";
    expect(renderTemplate(src, { name: "Mai", class: { id: "B1.7" }, items: ["a", "b"], late: true, days: 2 })).toBe("Chào Mai (B1.7)\n- a\n- b\nTrễ 2 ngày");
    expect(renderTemplate("{{#if late}}x{{/if}}ok", { late: false })).toBe("ok");
    expect(renderTemplate("{{#each rows}}{{n}}:{{who}};{{/each}}", { who: "A", rows: [{ n: 1 }, { n: 2, who: "B" }] })).toBe("1:A;2:B;");
  });

  it("throws a TemplateError naming the missing variable", () => {
    expect(() => renderTemplate("Xin chào {{ten}}", {})).toThrow(TemplateError);
    try {
      renderTemplate("{{#each xs}}{{y}}{{/each}}", { xs: [{}] });
      expect.unreachable();
    } catch (e) {
      expect((e as TemplateError).variable).toBe("y");
      expect((e as Error).message).toContain('"y"');
    }
    expect(renderTemplate("a{{#if flag}}x{{/if}}b", {})).toBe("ab");
    expect(renderTemplate("a{{#if flag}}x{{/if}}b", { flag: null })).toBe("ab");
    expect(renderTemplate("{{v}}", { v: "{{y}}" })).toBe("{{y}}");
    expect(() => renderTemplate("{{a}}", { a: null })).toThrow(/a/);
  });

  it("rejects broken blocks and returns NFC text", () => {
    expect(() => renderTemplate("{{#each a}}x", { a: [] })).toThrow(TemplateError);
    expect(() => renderTemplate("{{/if}}", {})).toThrow(TemplateError);
    const out = renderTemplate("{{v}}", { v: "Việt" });
    expect(out).toBe("Việt".normalize("NFC"));
  });
});

describe("lintFeatureTables", () => {
  const lint = (sql: string, others: string[] = []) => lintFeatureTables(sql, "my-feat", others);
  it("accepts a feature's own objects and writes", () => {
    expect(lint(`CREATE TABLE f_my_feat_t (a); CREATE INDEX f_my_feat_i ON f_my_feat_t (a);
      INSERT INTO f_my_feat_t (a) VALUES ('x') ON CONFLICT(a) DO UPDATE SET a = 'y'; UPDATE f_my_feat_t SET a = 'z';
      CREATE VIEW f_my_feat_v AS SELECT * FROM people;
      CREATE TRIGGER f_my_feat_g AFTER UPDATE OF a ON f_my_feat_t BEGIN UPDATE f_my_feat_t SET a = 'q'; DELETE FROM f_my_feat_t WHERE a = 'r'; END`)).toEqual([]);
  });
  it("accepts plain UPDATE and DELETE triggers on an owned table", () => {
    expect(lint("CREATE TRIGGER f_my_feat_g AFTER UPDATE ON f_my_feat_t BEGIN SELECT 1; END")).toEqual([]);
    expect(lint("CREATE TRIGGER f_my_feat_g BEFORE DELETE ON f_my_feat_t BEGIN SELECT 1; END")).toEqual([]);
  });
  it("refuses writes, views and triggers outside the feature's namespace", () => {
    for (const sql of [
      "INSERT INTO p_demo_students VALUES (1)",
      "INSERT OR IGNORE INTO people VALUES (1)",
      "UPDATE p_demo_students SET a = 1",
      "ALTER TABLE p_demo_students ADD COLUMN z",
      "CREATE VIEW people_v AS SELECT 1",
      "CREATE TRIGGER f_my_feat_g AFTER INSERT ON people BEGIN SELECT 1; END",
      "CREATE TRIGGER other_g AFTER INSERT ON f_my_feat_t BEGIN SELECT 1; END",
      "CREATE TRIGGER f_my_feat_g AFTER INSERT ON f_my_feat_t BEGIN DELETE FROM people; END",
      "CREATE TRIGGER f_my_feat_g AFTER INSERT ON f_my_feat_t BEGIN INSERT INTO p_demo_students VALUES (1); END",
    ]) {
      expect(lint(sql).length, sql).toBeGreaterThan(0);
    }
    expect(lint("INSERT INTO f_my_feat_x_t VALUES (1)", ["my-feat-x"])).toHaveLength(1);
  });
});

describe("guardDb", () => {
  let gdir: string;
  let gdb: Db;
  let fdb: FeatureDb;
  beforeEach(() => {
    gdir = mkdtempSync(join(tmpdir(), "linglot-guard-"));
    gdb = openDatabase(join(gdir, "g.db"));
    gdb.exec(`CREATE TABLE people (id TEXT, name TEXT); INSERT INTO people VALUES ('1', 'a');
      CREATE TABLE f_a_t (x TEXT); CREATE INDEX f_a_i ON f_a_t (x);
      CREATE TABLE f_a_b_t (x TEXT); CREATE TABLE p_demo_students (id TEXT);
      CREATE TABLE f_a_seq (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT)`);
    fdb = guardDb(gdb, { owned: new Set(["f_a_t", "f_a_seq"]), packPrefix: "p_demo_" });
  });
  afterEach(() => {
    gdb.close();
    rmSync(gdir, { recursive: true, force: true });
  });

  it("lets a feature read anywhere and change its own tables", () => {
    expect(fdb.prepare("SELECT * FROM people JOIN f_a_b_t ON 1").all()).toEqual([]);
    expect(fdb.prepare("SELECT replace(name, 'a', 'b') AS r FROM people").get()).toEqual({ r: "b" });
    expect(fdb.prepare("SELECT 'update people' AS s").get()).toEqual({ s: "update people" });
    fdb.prepare("INSERT INTO f_a_t (x) VALUES (?)").run("1");
    fdb.prepare("INSERT INTO f_a_t (x) VALUES (?) RETURNING x").get("2");
    fdb.prepare("UPDATE f_a_t SET x = ? WHERE x = ?").run("3", "1");
    expect(fdb.prepare("SELECT x FROM f_a_t ORDER BY x").pluck().all()).toEqual(["2", "3"]);
    fdb.prepare("DELETE FROM f_a_t WHERE x = ?").run("3");
    fdb.prepare("INSERT INTO f_a_t (x) SELECT name FROM people").run();
    expect(fdb.transaction(() => fdb.prepare("DELETE FROM f_a_t").run().changes)()).toBe(2);
  });

  it("refuses writes to other tables, including the sibling whose name starts with the feature prefix", () => {
    for (const sql of [
      "INSERT INTO f_a_b_t VALUES ('x')",
      "UPDATE f_a_b_t SET x = 'y'",
      "DELETE FROM people",
      "UPDATE OR FAIL people SET name = 'z'",
      "INSERT INTO people SELECT * FROM people",
      "WITH x AS (SELECT 1) INSERT INTO f_a_b_t SELECT * FROM x",
      "CREATE TABLE f_a_new (a)",
      "ALTER TABLE f_a_t RENAME TO p_demo_stolen",
      "ALTER TABLE f_a_t ADD COLUMN z",
      "DROP TABLE f_a_t",
      "PRAGMA foreign_keys = OFF",
      "PRAGMA journal_mode = DELETE",
      "ATTACH DATABASE ':memory:' AS other",
      "VACUUM",
      "BEGIN",
    ]) {
      expect(() => fdb.prepare(sql), sql).toThrow(DbAccessError);
    }
    expect(() => fdb.prepare("INSERT INTO p_demo_students VALUES ('1')")).toThrow(/pack/);
  });

  it("allows AUTOINCREMENT inserts but never a write that only touches sqlite_sequence", () => {
    expect(fdb.prepare("INSERT INTO f_a_seq (v) VALUES (?)").run("x").changes).toBe(1);
    expect(fdb.prepare("SELECT id FROM f_a_seq").pluck().get()).toBe(1);
    expect(() => fdb.prepare("UPDATE sqlite_sequence SET seq = 0")).toThrow(DbAccessError);
    expect(() => fdb.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('f_a_b_t', 99)")).toThrow(DbAccessError);
    expect(() => fdb.prepare("DELETE FROM sqlite_sequence")).toThrow(DbAccessError);
  });

  it("checks statements with named and numbered parameters", () => {
    fdb.prepare("INSERT INTO f_a_t (x) VALUES (@v)").run({ v: "1" });
    expect(fdb.prepare("UPDATE f_a_t SET x = :new WHERE x = $old AND x <> '@ignored' AND x <> ?").run("9", { new: "2", old: "1" }).changes).toBe(1);
    expect(() => fdb.prepare("UPDATE f_a_b_t SET x = @v")).toThrow(DbAccessError);
    expect(namedParameters("SELECT '@a', \"@b\", @c -- @d\n, :e /* $f */ , $g")).toEqual(["c", "e", "g"]);
  });

  it("does not leak the raw database and takes one statement at a time", () => {
    const raw = fdb as unknown as Record<string, unknown>;
    expect(raw["exec"]).toBeUndefined();
    const st = fdb.prepare("SELECT 1") as unknown as Record<string, unknown>;
    expect(st["database"]).toBeUndefined();
    expect((st["pluck"] as () => unknown)()).toBe(st);
    expect(Object.keys(st).sort()).toEqual(["all", "get", "iterate", "pluck", "raw", "run"]);
    // quotes and comments cannot hide a second statement: SQLite itself refuses it
    expect(() => fdb.prepare(`SELECT '"'; DELETE FROM people; SELECT '"'`)).toThrow();
    expect(() => fdb.prepare(`SELECT "a'b" ; DELETE FROM people -- '`)).toThrow();
    expect(() => fdb.prepare("SELECT [x; DELETE FROM people")).toThrow();
    expect(() => fdb.prepare("SELECT 1; DELETE FROM people")).toThrow();
    expect(gdb.prepare("SELECT count(*) AS n FROM people").get()).toEqual({ n: 1 });
  });
});

let dir: string;
let db: Db;
let platform: Platform;
let logs: { level: string; obj: Record<string, unknown> }[];
let handlers: Map<string, unknown>;
const clock = { now: () => new Date("2026-12-18T10:00:00Z"), sleep: async () => {}, setTimer: () => () => {} };

const cfg = z.object({ limit: z.number().int().positive(), nested: z.object({ a: z.string() }) });
const feat = (id: string, over: Partial<FeatureDef> = {}): FeatureDef =>
  defineFeature({
    id, version: "1.0.0", title: { vi: id, en: id }, source: [], defaultMode: "shadow",
    settings: { schema: cfg, defaults: { limit: 3, nested: { a: "x" } } },
    ...over,
  });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "linglot-host-"));
  db = openDatabase(join(dir, "h.db"));
  migrate(db, coreMigrations(), { clock, ownerOrder: ["core"] });
  logs = [];
  handlers = new Map();
  const log = {
    info: (obj: Record<string, unknown>) => void logs.push({ level: "info", obj }),
    warn: (obj: Record<string, unknown>) => void logs.push({ level: "warn", obj }),
    error: (obj: Record<string, unknown>) => void logs.push({ level: "error", obj }),
  };
  const directory = new Directory(db, clock);
  const modes = new ModeRegistry(db, { clock, directory });
  const events = new EventBus<Record<string, any>>(log); // eslint-disable-line @typescript-eslint/no-explicit-any
  const outbox = { enqueue: () => ({ id: "o1", duplicate: false, dropped: false }) };
  const schedule: SchedulePort = {
    once: (key) => void handlers.set(`once:${key}`, true),
    cancel: (key) => void handlers.set(`cancel:${key}`, true),
    registerHandler: (id) => void handlers.set(`handler:${id}`, true),
  };
  platform = {
    db, clock, log,
    settings: new SettingsRegistry(db, { now: clock.now, logger: log }),
    events, directory, modes,
    outbox: outbox as never, broadcasts: {} as never, drafts: {} as never,
    commands: new CommandBus({ db, clock, directory, modes, outbox: outbox, events: events as never, log }),
    intents: new ActionNames(),
    ai: {} as never, ask: {} as never, schedule,
    archive: {} as never, channel: {} as never, media: {} as never, pinned: () => ({}), admins: () => [], sendHold: { reason: () => undefined, lift: () => false }, alerts: { since: () => [] }, health: () => ({ phase: "test", version: "test", dryRun: false, channel: { connected: false }, queue: { queued: 0, drafts: 0 } }), secrets: { get: () => Promise.resolve(undefined) }, fetch: (() => Promise.reject(new Error("offline"))),
    assetsRoot: dir,
  };
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const pack = (features: FeatureDef[], over: Partial<Parameters<typeof definePack>[0]> = {}) =>
  definePack({ id: "demo", migrations: [], services: () => ({ made: true }), features, ...over });

describe("PluginHost", () => {
  it("loads good features and reports a Vietnamese reason for one with invalid defaults", () => {
    const bad = feat("bad-defaults", { settings: { schema: cfg, defaults: { limit: -1, nested: { a: "x" } } } });
    const report = new PluginHost(platform).load(pack([feat("good-one"), bad, feat("good-two")]), ["good-one", "bad-defaults", "good-two"]);
    expect(report.loaded).toEqual(["good-one", "good-two"]);
    expect(report.failed).toHaveLength(1);
    expect(report.failed[0]).toMatchObject({ id: "bad-defaults" });
    expect(report.failed[0]!.reasonVi).toMatch(/Cài đặt mặc định không hợp lệ/);
    expect(platform.modes.get("good-one")).toBe("shadow");
    expect(platform.modes.get("bad-defaults")).toBe("off");
    expect(logs.some((l) => l.level === "error" && l.obj.feature === "bad-defaults")).toBe(true);
  });

  it("only loads enabled features and ignores unknown ids with a warning", () => {
    const host = new PluginHost(platform);
    const report = host.load(pack([feat("a-one"), feat("b-two")]), ["b-two", "ghost"]);
    expect(report).toEqual({ loaded: ["b-two"], failed: [] });
    expect(logs.some((l) => l.level === "warn" && l.obj.feature === "ghost")).toBe(true);
  });

  it("refuses a bad id, a default mode other than shadow, and a maxMode below shadow", () => {
    const report = new PluginHost(platform).load(
      pack([feat("Bad_ID"), feat("loud", { defaultMode: "auto" }), feat("capped", { maxMode: "off" }), feat("fine")]),
      ["Bad_ID", "loud", "capped", "fine"],
    );
    expect(report.loaded).toEqual(["fine"]);
    expect(report.failed.map((f) => f.id)).toEqual(["Bad_ID", "loud", "capped"]);
  });

  it("lets only a feature for the management, or one that writes when asked, start in auto", () => {
    const report = new PluginHost(platform).load(
      pack([
        feat("inside", { defaultMode: "auto", managementOnly: true }),
        feat("asked", { defaultMode: "auto", onRequest: true }),
        feat("unmarked", { defaultMode: "auto", managementOnly: false }),
        feat("half", { defaultMode: "confirm", managementOnly: true }),
      ]),
      ["inside", "asked", "unmarked", "half"],
    );
    expect(report.loaded).toEqual(["inside", "asked"]);
    expect(report.failed.map((f) => f.id)).toEqual(["unmarked", "half"]);
    expect(platform.modes.get("inside")).toBe("auto");
  });

  it("caps the mode at maxMode", () => {
    new PluginHost(platform).load(pack([feat("capped", { maxMode: "confirm" })]), ["capped"]);
    expect(() => platform.modes.set("capped", "auto", { kind: "admin-page" }, "t")).toThrow();
    platform.modes.set("capped", "confirm", { kind: "admin-page" }, "t");
    expect(platform.modes.get("capped")).toBe("confirm");
  });

  it("applies pack YAML over code defaults (YAML wins, deep merge)", () => {
    const yaml = join(dir, "defaults.yaml");
    writeFileSync(yaml, "yaml-wins:\n  nested:\n    a: from-yaml\n  _source:\n    limit: Điều 14.4\nother-scope:\n  x: 1\n");
    new PluginHost(platform).load(pack([feat("yaml-wins")], { defaultsYaml: yaml }), ["yaml-wins"]);
    expect(platform.settings.effective("yaml-wins")).toEqual({ limit: 3, nested: { a: "from-yaml" } });
  });

  it("fails every feature when the YAML cannot be read", () => {
    const report = new PluginHost(platform).load(pack([feat("a-one")], { defaultsYaml: join(dir, "missing.yaml") }), ["a-one"]);
    expect(report.loaded).toEqual([]);
    expect(report.failed[0]!.id).toBe("a-one");
  });

  it("runs migrations core, pack, then features in load order, and builds services once", () => {
    let built = 0;
    const p = pack(
      [
        feat("second", { migrations: [{ owner: "x", id: "001", sql: "CREATE TABLE f_second_t (a TEXT)" }] }),
        feat("first", { migrations: [{ owner: "x", id: "001", sql: "CREATE TABLE f_first_t (a TEXT)" }] }),
      ],
      { migrations: [{ owner: "ignored", id: "001", sql: "CREATE TABLE p_demo_t (a TEXT)" }], services: () => ({ n: ++built }) },
    );
    const report = new PluginHost(platform).load(p, ["first", "second"]);
    expect(report.failed).toEqual([]);
    expect(built).toBe(1);
    const order = (db.prepare("SELECT owner FROM _migrations WHERE owner <> 'core' ORDER BY rowid").all() as { owner: string }[]).map((r) => r.owner);
    // load order is the order in the pack's feature list
    expect(order).toEqual(["pack:demo", "second", "first"]);
  });

  it("fails only the feature whose migration breaks or violates the prefix or additive rules", () => {
    const p = pack([
      feat("breaks", { migrations: [{ owner: "x", id: "001", sql: "CREATE TABLE f_breaks_t (a TEXT); INSERT INTO f_breaks_missing VALUES (1)" }] }),
      feat("wrong-prefix", { migrations: [{ owner: "x", id: "001", sql: "CREATE TABLE f_other_t (a TEXT)" }] }),
      feat("drops", { migrations: [{ owner: "x", id: "001", sql: "DROP TABLE people" }] }),
      feat("fine", { migrations: [{ owner: "x", id: "001", sql: "CREATE TABLE f_fine_t (a TEXT)" }] }),
    ]);
    const report = new PluginHost(platform).load(p, ["breaks", "wrong-prefix", "drops", "fine"]);
    expect(report.loaded).toEqual(["fine"]);
    expect(report.failed.map((f) => f.id)).toEqual(["wrong-prefix", "drops", "breaks"]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'f_breaks_t'").all()).toEqual([]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'f_fine_t'").all()).toHaveLength(1);
    expect(platform.modes.get("breaks")).toBe("off");
  });

  it("fails a pack whose migration breaks", () => {
    const p = pack([feat("a-one")], { migrations: [{ owner: "x", id: "001", sql: "CREATE TABLE p_demo_t (a TEXT); SELECT * FROM missing_table_zz" }] });
    // a SELECT of a missing table fails at exec
    const report = new PluginHost(platform).load(p, ["a-one"]);
    expect(report.loaded).toEqual([]);
    expect(report.failed).toHaveLength(1);
  });

  it("registers actions and refuses duplicate action ids without stopping other features", () => {
    const act = (id: string, feature: string) =>
      defineAction({ id, feature, args: z.object({}), permission: ["scheduler"], idempotencyKey: () => "k", run: () => Promise.resolve({}) });
    const report = new PluginHost(platform).load(
      pack([feat("one", { actions: [act("shared/do", "one")] }), feat("two", { actions: [act("shared/do", "two")] }), feat("three", { actions: [act("three/do", "other")] }), feat("four", { actions: [act("four/do", "four")] })]),
      ["one", "two", "three", "four"],
    );
    expect(report.loaded).toEqual(["one", "four"]);
    expect(report.failed.map((f) => f.id)).toEqual(["two", "three"]);
    expect(platform.commands.has("shared/do")).toBe(true);
    expect(platform.commands.has("four/do")).toBe(true);
    expect(platform.commands.has("three/do")).toBe(false);
  });

  it("hands an action its own feature's context (pack services included)", async () => {
    let seen: { feature?: string; made?: unknown } = {};
    const a = defineAction({
      id: "ctx/see", feature: "ctx-feature", args: z.object({}), permission: ["scheduler"], idempotencyKey: () => "k",
      run: (c) => {
        seen = { ...(c.feature ? { feature: c.feature.feature } : {}), made: c.feature?.pack };
        return Promise.resolve({});
      },
    });
    new PluginHost(platform).load(pack([feat("ctx-feature", { actions: [a] })]), ["ctx-feature"]);
    platform.modes.set("ctx-feature", "auto", { kind: "admin-page" }, "test");
    await platform.commands.run({ action: "ctx/see", args: {}, requester: { kind: "scheduler" }, reason: "test" });
    expect(seen).toEqual({ feature: "ctx-feature", made: { made: true } });
  });

  it("gives the pack services only the secrets and hosts its features declare", async () => {
    const calls: string[] = [];
    const got: string[] = [];
    platform.secrets = { get: (n) => (got.push(n), Promise.resolve("v")) };
    platform.fetch = ((u: string) => (calls.push(u), Promise.resolve(new Response("ok")))) as never;
    let seen!: Platform;
    new PluginHost(platform).load(
      pack([feat("scoped", { secrets: ["WANTED"], hosts: ["api.example.org"] })], { services: (p) => ((seen = p), {}) }),
      ["scoped"],
    );
    await expect(seen.secrets.get("WANTED")).resolves.toBe("v");
    await expect(seen.secrets.get("OTHER")).rejects.toThrow(/not declared/);
    expect(got).toEqual(["WANTED"]);
    await seen.fetch("https://api.example.org/x");
    await expect(seen.fetch("https://evil.example.com/x")).rejects.toThrow(/not declared/);
    await expect(seen.fetch("http://api.example.org/x")).rejects.toThrow(/not declared/);
    expect(calls).toEqual(["https://api.example.org/x"]);
  });

  it("refuses a redirect from a declared host to an undeclared one, and checks relative URLs, ports and hop count", async () => {
    const seen: string[] = [];
    const redirect = (to: string): Response => new Response(null, { status: 302, headers: { location: to } });
    platform.fetch = ((u: string) => {
      seen.push(u);
      if (u === "https://api.example.org/to-evil") return Promise.resolve(redirect("https://evil.example.com/x"));
      if (u === "https://api.example.org/to-http") return Promise.resolve(redirect("http://api.example.org/x"));
      if (u === "https://api.example.org/to-port") return Promise.resolve(redirect("https://api.example.org:8443/x"));
      if (u === "https://api.example.org/hop") return Promise.resolve(redirect("/final"));
      if (u === "https://api.example.org/loop") return Promise.resolve(redirect("/loop"));
      return Promise.resolve(new Response("ok"));
    }) as never;
    let seenPlatform!: Platform;
    new PluginHost(platform).load(pack([feat("hops", { hosts: ["api.example.org"] })], { services: (p) => ((seenPlatform = p), {}) }), ["hops"]);
    const f = seenPlatform.fetch;
    await expect(f("https://api.example.org/to-evil")).rejects.toThrow(/not declared/);
    await expect(f("https://api.example.org/to-http")).rejects.toThrow(/not declared/);
    await expect(f("https://api.example.org/to-port")).rejects.toThrow(/not declared/);
    expect(seen).not.toContain("https://evil.example.com/x");
    expect(await (await f("https://api.example.org/hop")).text()).toBe("ok");
    expect(seen).toContain("https://api.example.org/final");
    await expect(f("https://api.example.org/loop")).rejects.toThrow(/Too many redirects/);
    await expect(f("/relative")).rejects.toThrow(/absolute/);
    await expect(f("https://api.example.org:8443/x")).rejects.toThrow(/not declared/);
    await expect(f("https://api.example.org:443/x")).resolves.toBeInstanceOf(Response);
  });

  it("drops credentials when a redirect crosses to another declared origin, and refuses Requests, user info and streams", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    platform.fetch = ((u: string, init?: RequestInit) => {
      calls.push({ url: u, ...(init ? { init } : {}) });
      const to = (code: number, loc: string): Promise<Response> => Promise.resolve(new Response("body", { status: code, headers: { location: loc } }));
      if (u === "https://a.example.org/x") return to(302, "https://b.example.org/y");
      if (u === "https://a.example.org/same") return to(302, "/other");
      if (u === "https://a.example.org/head") return to(303, "/h");
      if (u === "https://a.example.org/post") return to(307, "/p");
      return Promise.resolve(new Response("ok"));
    }) as never;
    let seenPlatform!: Platform;
    new PluginHost(platform).load(pack([feat("creds", { hosts: ["a.example.org", "b.example.org"] })], { services: (p) => ((seenPlatform = p), {}) }), ["creds"]);
    const f = seenPlatform.fetch;
    const headers = { Authorization: "Bearer t", Cookie: "s=1", "Proxy-Authorization": "x", "X-Keep": "1" };
    await f("https://a.example.org/x", { headers });
    expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe("Bearer t");
    const hopB = new Headers(calls[1]?.init?.headers);
    expect(calls[1]?.url).toBe("https://b.example.org/y");
    expect([hopB.get("authorization"), hopB.get("cookie"), hopB.get("proxy-authorization"), hopB.get("x-keep")]).toEqual([null, null, null, "1"]);
    // the same origin keeps them
    calls.length = 0;
    await f("https://a.example.org/same", { headers });
    expect(new Headers(calls[1]?.init?.headers).get("authorization")).toBe("Bearer t");
    // HEAD stays HEAD after a 303
    calls.length = 0;
    await f("https://a.example.org/head", { method: "HEAD" });
    expect(calls[1]?.init?.method).toBe("HEAD");
    // a redirect response's body is cancelled, and a replayable body is sent again on 307
    calls.length = 0;
    await f("https://a.example.org/post", { method: "POST", body: "abc" });
    expect(calls[1]?.init).toMatchObject({ method: "POST", body: "abc" });
    // a stream cannot be replayed
    await expect(f("https://a.example.org/post", { method: "POST", body: new ReadableStream() })).rejects.toThrow(/streamed body/);
    // Requests and user info are refused
    await expect(f(new Request("https://a.example.org/x"))).rejects.toThrow(/not a Request/);
    await expect(f("https://user:pw@a.example.org/x")).rejects.toThrow(/user info/);
  });

  it("reads a pack's defaults from assets/config/<pack id>.yaml when the pack names no file", () => {
    mkdirSync(join(dir, "config"), { recursive: true });
    writeFileSync(join(dir, "config", "demo.yaml"), "from-assets:\n  limit: 7\n");
    const f = feat("from-assets", { settings: { schema: cfg, defaults: { limit: 1, nested: { a: "x" } } } });
    new PluginHost(platform).load(pack([f]), ["from-assets"]);
    expect(platform.settings.effective<{ limit: number }>("from-assets").limit).toBe(7);
  });

  it("registers intents and collects jobs", () => {
    const job = { id: "tick", schedule: () => ({ cron: "0 8 * * *" }), catchUpMinutes: 60, run: async () => {} };
    const f = feat("rich", {
      jobs: [job],
      actions: [defineAction({ id: "rich/hi", feature: "rich", args: z.object({}), permission: ["scheduler"], idempotencyKey: () => "k", run: () => Promise.resolve({}) })],
      intents: [{ action: "rich/hi", feature: "rich", label: { vi: "Chào", en: "Hello" } }],
    });
    const host = new PluginHost(platform);
    host.load(pack([f]), ["rich"]);
    expect(host.report().jobs).toEqual([{ feature: "rich", job }]);
    expect(platform.intents.info("rich/hi")?.label.vi).toBe("Chào");
  });

  it("wraps observers: errors are logged with feature and observer id, filters apply, off skips", async () => {
    const seen: string[] = [];
    const f = feat("watch", {
      observers: [
        defineObserver({ id: "boom", on: "send.done", handle: () => Promise.reject(new Error("kaput")) }),
        defineObserver({ id: "ok", on: "send.done", filter: (e) => e.outboxId === "yes", handle: (_c, e) => Promise.resolve(void seen.push(e.outboxId)) }),
        { id: "custom", on: "pack.thing", handle: (_c, e) => Promise.resolve(void seen.push(`pack:${String(e)}`)) },
      ],
    });
    new PluginHost(platform).load(pack([f], { events: ["pack.thing"] }), ["watch"]);
    const sentRef = { msgId: "m", at: new Date() };
    await platform.events.emit("send.done", { outboxId: "no", sentRef });
    await platform.events.emit("send.done", { outboxId: "yes", sentRef });
    await platform.events.emit("pack.thing", "z");
    expect(seen).toEqual(["yes", "pack:z"]);
    const err = logs.find((l) => l.level === "error" && l.obj.observer === "boom");
    expect(err?.obj).toMatchObject({ feature: "watch", observer: "boom" });
    platform.modes.set("watch", "off", { kind: "admin-page" }, "t");
    await platform.events.emit("send.done", { outboxId: "yes", sentRef });
    expect(seen).toEqual(["yes", "pack:z"]);
  });

  it("fails a feature that observes an event nobody declared", () => {
    const f = feat("lost", { observers: [{ id: "o", on: "nope.event", handle: () => Promise.resolve() }] });
    const report = new PluginHost(platform).load(pack([f]), ["lost"]);
    expect(report.failed[0]!.id).toBe("lost");
  });

  describe("ctx", () => {
    it("guards db writes, exposes the pack services and namespaces the scheduler", () => {
      const f = feat("my-feat", { migrations: [{ owner: "x", id: "001", sql: "CREATE TABLE f_my_feat_t (a TEXT)" }] });
      const host = new PluginHost(platform);
      host.load(pack([f], { migrations: [{ owner: "x", id: "001", sql: "CREATE TABLE p_demo_students (id TEXT)" }] }), ["my-feat"]);
      const ctx = host.ctxOf("my-feat")!;
      ctx.db.prepare("INSERT INTO f_my_feat_t (a) VALUES (?)").run("x");
      expect(ctx.db.prepare("SELECT a FROM f_my_feat_t").all()).toEqual([{ a: "x" }]);
      expect(ctx.db.prepare("SELECT count(*) AS n FROM audit").get()).toEqual({ n: 0 });
      expect(() => ctx.db.prepare("DELETE FROM audit")).toThrow(DbAccessError);
      expect(() => ctx.db.prepare("DELETE FROM feature_modes")).toThrow(DbAccessError);
      ctx.db.prepare("UPDATE f_my_feat_t SET a = ?").run("y");
      ctx.db.prepare("DELETE FROM f_my_feat_t").run();
      expect(() => ctx.db.prepare("INSERT INTO p_demo_students VALUES (1)")).toThrow(/pack/);
      expect(ctx.pack).toEqual({ made: true });
      expect(ctx.settings.get<{ limit: number }>().limit).toBe(3);
      ctx.schedule.registerHandler("h", async () => {});
      ctx.schedule.once("k", new Date(), "h", {});
      ctx.schedule.cancel("k");
      expect([...handlers.keys()]).toEqual(["handler:my-feat:h", "once:my-feat:k", "cancel:my-feat:k"]);
      ctx.audit.record({ action: "my-feat/x", status: "done", reason: "t" });
      expect(db.prepare("SELECT actor FROM audit").get()).toEqual({ actor: "feature:my-feat" });
      ctx.log.info({ a: 1 }, "hi");
      expect(logs.at(-1)!.obj).toEqual({ feature: "my-feat", a: 1 });
    });
  });

  it("keeps as a draft what a feature that writes only when asked would send by itself", () => {
    const sent: { text: string | undefined; draft: boolean }[] = [];
    platform.outbox = { enqueue: (m: { text?: string }, o: { forceDraft?: boolean }) => (sent.push({ text: m.text, draft: o.forceDraft === true }), { id: "d1", duplicate: false, dropped: false }) } as never;
    const host = new PluginHost(platform);
    host.load(pack([feat("asked", { defaultMode: "auto", onRequest: true }), feat("other")]), ["asked", "other"]);
    platform.modes.set("other", "auto", { kind: "admin-page" }, "t");
    const say = (id: string, text: string, asked?: true): void => void host.ctxOf(id)!.send({ threadId: "g", threadKind: "group", text }, { idempotencyKey: text, ...(asked ? { asked } : {}) });
    say("asked", "by itself"); say("asked", "on request", true); say("other", "started");
    expect(sent).toEqual([{ text: "by itself", draft: true }, { text: "on request", draft: false }, { text: "started", draft: false }]);
    // a start has nothing to switch on there, and a pause nothing to take back
    expect(platform.modes.list().find((f) => f.feature === "asked")).toMatchObject({ mode: "auto", onRequest: true });
  });

  describe("ctx.ask follows the feature's mode", () => {
    it("drafts the question in shadow, drops it when off, and passes it on in confirm or auto", () => {
      const enqueued: { m: { threadId: string; text?: string }; o: { feature: string; forceDraft?: boolean } }[] = [];
      platform.outbox = { enqueue: (m: never, o: never) => (enqueued.push({ m, o }), { id: "d1", duplicate: false, dropped: false }) } as never;
      const opened: string[] = [];
      platform.ask = { openApproval: (o) => (opened.push(o.textVi), { id: "a1", code: "#A1" }), isApproved: (id) => id === "a1" };
      const host = new PluginHost(platform);
      host.load(pack([feat("asker")]), ["asker"]);
      const ctx = host.ctxOf("asker")!;
      const q = { approver: { threadId: "g-control" }, textVi: "Gửi nhắc lịch cho lớp A1?", continuation: { action: "asker/x", args: {}, requester: { kind: "scheduler" as const }, reason: "t" } };

      const draft = ctx.ask.openApproval(q);
      expect(draft.id).toMatch(/^draft:/);
      expect(ctx.ask.isApproved(draft.id)).toBe(false);
      expect(opened).toEqual([]);
      expect(enqueued).toEqual([{ m: { threadId: "g-control", threadKind: "group", text: "Gửi nhắc lịch cho lớp A1?" }, o: expect.objectContaining({ feature: "asker", forceDraft: true }) as unknown }]);

      platform.modes.set("asker", "off", { kind: "admin-page" }, "t");
      expect(ctx.ask.openApproval(q).code).toBe("");
      expect(enqueued).toHaveLength(1);
      expect(opened).toEqual([]);

      platform.modes.set("asker", "confirm", { kind: "admin-page" }, "t");
      expect(ctx.ask.openApproval(q)).toEqual({ id: "a1", code: "#A1" });
      expect(ctx.ask.isApproved("a1")).toBe(true);
      expect(opened).toEqual(["Gửi nhắc lịch cho lớp A1?"]);
    });
  });

  describe("templates", () => {
    const tpl = (name: string, body: string, sample?: object, lang = "vi") => {
      const d = join(dir, "tpl", lang);
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, `${name}.md`), body);
      if (sample) writeFileSync(join(d, `${name}.sample.json`), JSON.stringify(sample));
    };

    it("renders with ctx.templates.render (default vi) and strict variables", () => {
      tpl("hello", "Chào {{name}}", { name: "Mai" });
      tpl("hello", "Hello {{name}}", { name: "Mai" }, "en");
      const host = new PluginHost(platform);
      host.load(pack([feat("tpl-feat", { templatesDir: join(dir, "tpl") })]), ["tpl-feat"]);
      const ctx = host.ctxOf("tpl-feat")!;
      expect(ctx.templates.render("hello", { name: "Lan" })).toBe("Chào Lan");
      expect(ctx.templates.render("hello", { name: "Lan" }, "en")).toBe("Hello Lan");
      expect(() => ctx.templates.render("hello", {})).toThrow(/name/);
      expect(() => ctx.templates.render("nope", {})).toThrow(TemplateError);
      expect(host.templatesOf("tpl-feat")).toHaveLength(2);
    });

    it("resolves a relative templatesDir against assetsRoot", () => {
      tpl("hello", "Chào {{name}}", { name: "Mai" });
      const host = new PluginHost(platform);
      host.load(pack([feat("rel", { templatesDir: "tpl" })]), ["rel"]);
      expect(host.ctxOf("rel")!.templates.render("hello", { name: "A" })).toBe("Chào A");
    });

    it("fails the feature when a template has no sample, or the folder is missing", () => {
      tpl("nosample", "Chào {{name}}");
      const report = new PluginHost(platform).load(
        pack([feat("no-sample", { templatesDir: join(dir, "tpl") }), feat("no-dir", { templatesDir: join(dir, "absent") }), feat("fine")]),
        ["no-sample", "no-dir", "fine"],
      );
      expect(report.loaded).toEqual(["fine"]);
      expect(report.failed.map((f) => f.id)).toEqual(["no-sample", "no-dir"]);
      expect(report.failed[0]!.reasonVi).toContain("nosample");
    });
  });

  it("refuses a feature whose id is a hyphen-prefix of another feature's id", () => {
    const report = new PluginHost(platform).load(
      pack([feat("a", { migrations: [{ owner: "x", id: "001", sql: "CREATE TABLE f_a_b_t (x TEXT)" }] }), feat("a-b", { migrations: [{ owner: "x", id: "001", sql: "CREATE TABLE f_a_b_t (x TEXT)" }] })]),
      ["a", "a-b"],
    );
    expect(report.loaded).toEqual(["a-b"]);
    expect(report.failed.map((f) => f.id)).toEqual(["a"]);
  });

  it("stops the bot when a core or ai migration fails", () => {
    expect(() => new PluginHost(platform, { coreMigrations: [{ owner: "core", id: "999_bad", sql: "SELECT * FROM no_such_table_zz" }] }).load(pack([]), [])).toThrow(/999_bad/);
    expect(() => new PluginHost(platform, { aiMigrations: [{ owner: "ai", id: "001_bad", sql: "SELECT * FROM no_such_table_zz" }] }).load(pack([]), [])).toThrow(/001_bad/);
  });

  it("undoes a half-registered feature when applying it throws", async () => {
    const act = (id: string) =>
      defineAction({ id, feature: "half", args: z.object({}), permission: ["scheduler"], idempotencyKey: () => "k", run: () => Promise.resolve({}) });
    const real = platform.commands.register.bind(platform.commands);
    let calls = 0;
    platform.commands.register = (a) => {
      if (++calls === 2) throw new Error("forced");
      real(a);
    };
    const seen: string[] = [];
    const f = feat("half", {
      actions: [act("half/one"), act("half/two")],
      intents: [{ action: "half/one", feature: "half", label: { vi: "Chào", en: "Hello" } }],
      observers: [{ id: "o", on: "send.done", handle: () => Promise.resolve(void seen.push("ran")) }],
      jobs: [{ id: "j", schedule: () => ({ cron: "0 8 * * *" }), catchUpMinutes: 60, run: () => Promise.resolve() }],
    });
    const host = new PluginHost(platform);
    const report = host.load(pack([f, feat("other")]), ["half", "other"]);
    expect(report.loaded).toEqual(["other"]);
    expect(report.failed.map((x) => x.id)).toEqual(["half"]);
    expect(platform.commands.has("half/one")).toBe(false);
    expect(host.ctxOf("half")).toBeUndefined();
    expect(host.report().jobs).toEqual([]);
    await platform.events.emit("send.done", { outboxId: "x", sentRef: { msgId: "m", at: new Date() } });
    expect(seen).toEqual([]);
    expect(platform.intents.info("half/one")).toBeUndefined();
  });

  it("can only load once", () => {
    const host = new PluginHost(platform);
    host.load(pack([]), []);
    expect(() => host.load(pack([]), [])).toThrow();
  });
});
