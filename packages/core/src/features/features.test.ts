import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { defineAction } from "../commands/action.js";
import { CommandBus } from "../commands/bus.js";
import { RuleIntentResolver } from "../commands/intent.js";
import { ModeRegistry } from "../commands/modes.js";
import { openDatabase, type Db } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { Directory } from "../directory/directory.js";
import { EventBus } from "../events/bus.js";
import { coreMigrations } from "../settings/core-migrations.js";
import { SettingsRegistry } from "../settings/settings.js";
import { defineFeature, defineObserver, definePack, type FeatureDef, type Platform, type SchedulePort } from "./feature.js";
import { checkFeatureSql, DbAccessError } from "./guarded-db.js";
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
    expect(() => renderTemplate("{{#if flag}}x{{/if}}", {})).toThrow(/flag/);
    expect(() => renderTemplate("{{a}}", { a: null })).toThrow(/a/);
  });

  it("rejects broken blocks and returns NFC text", () => {
    expect(() => renderTemplate("{{#each a}}x", { a: [] })).toThrow(TemplateError);
    expect(() => renderTemplate("{{/if}}", {})).toThrow(TemplateError);
    const out = renderTemplate("{{v}}", { v: "Việt" });
    expect(out).toBe("Việt".normalize("NFC"));
  });
});

describe("checkFeatureSql", () => {
  const check = (sql: string) => checkFeatureSql(sql, "f_my_feat_", ["p_linglot_"]);
  it("allows reads anywhere and writes to the feature's own tables", () => {
    expect(() => check("SELECT * FROM people JOIN f_other_x ON 1")).not.toThrow();
    expect(() => check("WITH a AS (SELECT 1) SELECT * FROM a")).not.toThrow();
    expect(() => check("INSERT INTO f_my_feat_t (a) VALUES ('update x')")).not.toThrow();
    expect(() => check("INSERT INTO f_my_feat_t (a) VALUES (1) ON CONFLICT(a) DO UPDATE SET a = 2")).not.toThrow();
    expect(() => check("UPDATE f_my_feat_t SET a = 1 WHERE b IN (SELECT id FROM people)")).not.toThrow();
    expect(() => check("DELETE FROM f_my_feat_t")).not.toThrow();
    expect(() => check("CREATE INDEX IF NOT EXISTS f_my_feat_i ON f_my_feat_t (a)")).not.toThrow();
    expect(() => check("INSERT OR REPLACE INTO main.[f_my_feat_t] VALUES (1)")).not.toThrow();
  });
  it("blocks every write verb outside the prefix", () => {
    for (const sql of [
      "INSERT INTO f_other_x VALUES (1)",
      "INSERT OR IGNORE INTO outbox VALUES (1)",
      "REPLACE INTO f_other_x VALUES (1)",
      "UPDATE f_other_x SET a = 1",
      "UPDATE OR FAIL people SET a = 1",
      "DELETE FROM audit",
      "CREATE TABLE f_other_x (a)",
      "CREATE INDEX i ON f_my_feat_t (a)",
      "CREATE INDEX f_my_feat_i ON people (a)",
      "ALTER TABLE people ADD COLUMN z",
      "DROP TABLE f_other_x",
      "SELECT 1; DELETE FROM people",
      "WITH x AS (SELECT 1) INSERT INTO f_other_x SELECT * FROM x",
      "/* f_my_feat_ */ DELETE FROM people",
      "PRAGMA foreign_keys = OFF",
      "ATTACH DATABASE 'x' AS y",
    ]) {
      expect(() => check(sql), sql).toThrow(DbAccessError);
    }
  });
  it("tells pack tables apart", () => {
    expect(() => check("INSERT INTO p_linglot_students VALUES (1)")).toThrow(/pack/);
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
    intents: new RuleIntentResolver(),
    ai: {} as never, ask: {} as never, schedule,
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
      feat("breaks", { migrations: [{ owner: "x", id: "001", sql: "CREATE TABLE f_breaks_t (a TEXT); INSERT INTO nonexistent VALUES (1)" }] }),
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

  it("registers intents and collects jobs and workflows", () => {
    const job = { id: "tick", cron: "0 8 * * *", run: async () => {} };
    const f = feat("rich", {
      jobs: [job], workflows: [{ id: "wf" }],
      actions: [defineAction({ id: "rich/hi", feature: "rich", args: z.object({}), permission: ["scheduler"], idempotencyKey: () => "k", run: () => Promise.resolve({}) })],
      intents: [{ action: "rich/hi", feature: "rich", patterns: [/\bchao\b/], args: () => ({}) }],
    });
    const host = new PluginHost(platform);
    host.load(pack([f]), ["rich"]);
    expect(host.report().jobs).toEqual([{ feature: "rich", job }]);
    expect(host.report().workflows).toEqual([{ feature: "rich", workflow: { id: "wf" } }]);
    return platform.intents.resolve({ text: "Chào", allowed: [{ id: "rich/hi", feature: "rich" }] }).then((i) => {
      expect(i?.action).toBe("rich/hi");
    });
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
      host.load(pack([f]), ["my-feat"]);
      const ctx = host.ctxOf("my-feat")!;
      ctx.db.prepare("INSERT INTO f_my_feat_t (a) VALUES (?)").run("x");
      expect(ctx.db.prepare("SELECT a FROM f_my_feat_t").all()).toEqual([{ a: "x" }]);
      expect(ctx.db.prepare("SELECT count(*) AS n FROM audit").get()).toEqual({ n: 0 });
      expect(() => ctx.db.exec("INSERT INTO f_other_x VALUES (1)")).toThrow(DbAccessError);
      expect(() => ctx.db.prepare("DELETE FROM people")).toThrow(DbAccessError);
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

  it("can only load once", () => {
    const host = new PluginHost(platform);
    host.load(pack([]), []);
    expect(() => host.load(pack([]), [])).toThrow();
  });
});
