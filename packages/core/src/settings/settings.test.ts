import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { openDatabase, type Db } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { coreMigrations } from "./core-migrations.js";
import { SettingsError, SettingsRegistry, loadDefaultsYaml, zTime, zWeekday } from "./settings.js";

let dir: string;
let db: Db;
const clock = { now: () => new Date("2026-12-18T00:00:00Z") };
const schema = z.object({ postAt: zTime, weekday: zWeekday, nested: z.object({ n: z.number() }) });
const defaults = { postAt: "20:00", weekday: 3, nested: { n: 1 } };
type S = z.infer<typeof schema>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "linglot-set-"));
  db = openDatabase(join(dir, "a.db"));
  migrate(db, coreMigrations(), { clock, ownerOrder: ["core"] });
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const make = (warn = vi.fn()) => {
  const r = new SettingsRegistry(db, { now: clock.now, logger: { warn } });
  r.register("hw", schema, defaults);
  return { r, warn };
};

describe("SettingsRegistry fields (the admin page's editor)", () => {
  const kinds = z
    .object({
      at: zTime,
      name: z.string(),
      short: z.string().max(20),
      n: z.number().int().min(1),
      on: z.boolean(),
      mode: z.enum(["a", "b"]),
      other: z.enum(["x", "y"]),
      list: z.array(z.string()),
      later: z.number().optional(),
      deep: z.object({ k: z.boolean(), more: z.object({ x: z.number() }) }),
    })
    .refine((v) => v.n < 100, { message: "n too big" });
  const defaults = { at: "07:30", name: "x", short: "s", n: 3, on: false, mode: "a", other: "x", list: ["p"], deep: { k: true, more: { x: 1 } } };

  it("lists every leaf with its kind, value, default, override and what the page may do (an allowlist)", () => {
    const r = new SettingsRegistry(db, { now: clock.now, logger: { warn: vi.fn() } });
    r.register("kinds", kinds, defaults, {
      fields: {
        at: { labelVi: "Giờ", labelEn: "Time", edit: "page" },
        name: { labelVi: "Tên", labelEn: "Name", edit: "page" },
        short: { labelVi: "Tên ngắn", labelEn: "Short name", edit: "page" },
        n: { labelVi: "Số", labelEn: "Number", edit: "confirm" },
        mode: { labelVi: "Chế độ", labelEn: "Mode", edit: "page", optionsVi: { a: "kiểu A", b: "kiểu B" }, optionsEn: { a: "type A", b: "type B" } },
        other: { labelVi: "Khác", labelEn: "Other", edit: "page", optionsVi: { x: "chỉ x" }, optionsEn: { x: "only x" } },
        list: { labelVi: "Danh sách", labelEn: "List", edit: "readonly" },
      },
    });
    r.setOverride("kinds", "n", 5, "admin-page", "test");
    expect(r.scopeNames()).toEqual(["kinds"]);
    const f = Object.fromEntries(r.fields("kinds").map((x) => [x.path, x]));
    expect(Object.keys(f)).toEqual(["at", "name", "short", "n", "on", "mode", "other", "list", "later", "deep.k", "deep.more.x"]);
    expect(f.at).toEqual({ scope: "kinds", path: "at", kind: "time", value: "07:30", default: "07:30", overridden: false, edit: "page", labelVi: "Giờ", labelEn: "Time" });
    expect(f.name).toMatchObject({ kind: "string", maxLength: 500 });
    expect(f.short).toMatchObject({ kind: "string", maxLength: 20 });
    expect(f.n).toMatchObject({ kind: "number", value: 5, default: 3, overridden: true, edit: "confirm" });
    expect(f.on).toMatchObject({ kind: "boolean", edit: "hidden" });
    expect(f.on?.labelVi).toBeUndefined();
    expect(f.mode).toMatchObject({ kind: "enum", options: ["a", "b"], edit: "page", optionsVi: { a: "kiểu A", b: "kiểu B" } });
    expect(f.other).toMatchObject({ kind: "enum", edit: "readonly" }); // "y" has no Vietnamese name
    expect(f.list).toMatchObject({ kind: "json", edit: "readonly" });
    expect(f["deep.more.x"]).toMatchObject({ kind: "number", edit: "hidden" });
    r.setOverride("kinds", "deep", { k: false, more: { x: 2 } }, "admin-page", "test");
    expect(r.fields("kinds").filter((x) => x.overridden).map((x) => x.path)).toEqual(["n", "deep.k", "deep.more.x"]);
  });
});

describe("SettingsRegistry", () => {
  it("returns defaults when no override exists", () => {
    expect(make().r.effective<S>("hw")).toEqual(defaults);
  });

  it("allDefaults lists every scope with its defaults, unaffected by overrides", () => {
    const { r } = make();
    r.setOverride("hw", "weekday", 5, "tri", "test");
    expect(r.allDefaults()).toEqual({ hw: defaults });
  });

  it("class override beats global beats default, without touching other classes", () => {
    const { r } = make();
    r.setOverride("hw", "postAt", "21:00", "tri", "why");
    r.setOverride("hw", "postAt", "19:30", "tri", "why", "A1.1");
    r.setOverride("hw", "nested.n", 5, "tri", "why");
    expect(r.effective<S>("hw").postAt).toBe("21:00");
    expect(r.effective<S>("hw", "A1.1")).toMatchObject({ postAt: "19:30", nested: { n: 5 } });
    expect(r.effective<S>("hw", "B1.1").postAt).toBe("21:00");
    expect(r.overrides("hw")).toHaveLength(3);
    expect(r.overrides("other")).toEqual([]);
  });

  it("rejects an invalid value with a Vietnamese message and stores nothing", () => {
    const { r } = make();
    let err: unknown;
    try {
      r.setOverride("hw", "postAt", "25:00", "tri", "why");
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(SettingsError);
    const e = err as SettingsError;
    expect(e.messageVi).toContain("25:00");
    expect(e.messageVi).toContain("postAt");
    expect(e.messageEn).toContain("postAt");
    expect(r.overrides()).toEqual([]);
    expect(r.effective<S>("hw").postAt).toBe("20:00");
  });

  it("rejects unknown scopes and paths not in the schema", () => {
    const { r } = make();
    expect(() => r.setOverride("nope", "x", 1, "tri", "r")).toThrow(SettingsError);
    expect(() => r.setOverride("hw", "bogus", 1, "tri", "r")).toThrow(SettingsError);
    expect(r.overrides()).toEqual([]);
  });

  it("clearOverride removes only the matching row", () => {
    const { r } = make();
    r.setOverride("hw", "postAt", "21:00", "tri", "r");
    r.setOverride("hw", "postAt", "19:30", "tri", "r", "A1.1");
    r.clearOverride("hw", "postAt", "A1.1");
    expect(r.effective<S>("hw", "A1.1").postAt).toBe("21:00");
    r.clearOverride("hw", "postAt");
    expect(r.effective<S>("hw").postAt).toBe("20:00");
  });

  it("overrides persist across registry instances", () => {
    make().r.setOverride("hw", "weekday", 5, "tri", "r");
    expect(make().r.effective<S>("hw").weekday).toBe(5);
  });

  it("keeps its answer until something is written: a change shows at once, and one taken back with its transaction leaves nothing", () => {
    const { r } = make();
    expect(r.effective<S>("hw", "B2.2").postAt).toBe(defaults.postAt);
    r.setOverride("hw", "postAt", "21:00", "tri", "r");
    expect([r.effective<S>("hw").postAt, r.effective<S>("hw", "B2.2").postAt]).toEqual(["21:00", "21:00"]);
    const takenBack = db.transaction(() => {
      r.setOverride("hw", "postAt", "22:00", "tri", "r");
      expect(r.effective<S>("hw").postAt).toBe("22:00");
      throw new Error("back");
    });
    expect(takenBack).toThrow("back");
    expect(r.effective<S>("hw").postAt).toBe("21:00");
    // Written past the registry: seen once it is told.
    db.prepare("DELETE FROM settings_override").run();
    r.reread();
    expect(r.effective<S>("hw").postAt).toBe(defaults.postAt);
  });

  it("hiddenDefaults lists an override whose default later changed", () => {
    make().r.setOverride("hw", "postAt", "21:00", "tri", "r");
    const r2 = new SettingsRegistry(db, { now: clock.now, logger: { warn: vi.fn() } });
    r2.register("hw", schema, { ...defaults, postAt: "18:00" });
    expect(r2.hiddenDefaults()).toEqual([{ scope: "hw", path: "postAt", classId: "", default: "18:00", override: "21:00" }]);
    const r3 = new SettingsRegistry(db, { now: clock.now, logger: { warn: vi.fn() } });
    r3.register("hw", schema, { ...defaults, postAt: "21:00" });
    expect(r3.hiddenDefaults()).toEqual([]);
  });

  it("ignores overrides whose path the schema no longer knows, warning once", () => {
    db.prepare("INSERT INTO settings_override VALUES ('hw','removedKey','','1','tri','r','t')").run();
    const { r, warn } = make();
    expect(r.effective<S>("hw")).toEqual(defaults);
    expect(r.effective<S>("hw", "A1.1")).toEqual(defaults);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("ignores a stored override that no longer validates, warning once", () => {
    db.prepare("INSERT INTO settings_override VALUES ('hw','postAt','','\"99:99\"','tri','r','t')").run();
    const { r, warn } = make();
    expect(r.effective<S>("hw").postAt).toBe("20:00");
    r.effective<S>("hw");
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("rejects defaults that do not satisfy the schema", () => {
    const r = new SettingsRegistry(db, { now: clock.now, logger: { warn: vi.fn() } });
    expect(() => r.register("bad", schema, { postAt: "x" })).toThrow();
  });
});

describe("SettingsRegistry hardening", () => {
  it("rejects prototype-polluting paths and leaves Object.prototype alone", () => {
    const { r } = make();
    for (const path of ["__proto__.polluted", "constructor.prototype.x", "nested.__proto__.y", "prototype", "a..b"]) {
      expect(() => r.setOverride("hw", path, 1, "tri", "r")).toThrow(SettingsError);
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(r.overrides()).toEqual([]);
  });

  it("ignores a stored row with an unsafe path, warning", () => {
    db.prepare("INSERT INTO settings_override VALUES ('hw','__proto__.polluted','','1','tri','r','t')").run();
    const { r, warn } = make();
    expect(r.effective<S>("hw")).toEqual(defaults);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("skips a row with corrupt JSON in effective() and overrides()", () => {
    db.prepare("INSERT INTO settings_override VALUES ('hw','postAt','','{oops','tri','r','t')").run();
    db.prepare("INSERT INTO settings_override VALUES ('hw','weekday','','5','tri','r','t')").run();
    const { r, warn } = make();
    expect(r.effective<S>("hw")).toMatchObject({ postAt: "20:00", weekday: 5 });
    expect(r.overrides("hw").map((o) => o.path)).toEqual(["weekday"]);
    expect(r.overrides().map((o) => o.path)).toEqual(["weekday"]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("applies a layer together so cross-field rules do not depend on row order", () => {
    const s2 = z.object({ start: zTime, end: zTime }).refine((v) => v.start < v.end, "start must be before end");
    for (const order of [["start", "end"], ["end", "start"]]) {
      const d = openDatabase(join(dir, `o-${order[0]}.db`));
      migrate(d, coreMigrations(), { clock, ownerOrder: ["core"] });
      const rows: Record<string, string> = { start: '"10:00"', end: '"11:00"' };
      for (const k of order) d.prepare("INSERT INTO settings_override VALUES ('t',?,'',?,'tri','r','t')").run(k, rows[k]);
      const warn = vi.fn();
      const reg = new SettingsRegistry(d, { now: clock.now, logger: { warn } });
      reg.register("t", s2, { start: "08:00", end: "09:00" });
      expect(reg.effective("t")).toEqual({ start: "10:00", end: "11:00" });
      expect(warn).not.toHaveBeenCalled();
      d.close();
    }
  });

  it("keeps sibling keys of a nested override and replaces arrays", () => {
    const s3 = z.object({ nested: z.object({ a: z.number(), b: z.number() }), list: z.array(z.number()) });
    const reg = new SettingsRegistry(db, { now: clock.now, logger: { warn: vi.fn() } });
    reg.register("n", s3, { nested: { a: 1, b: 2 }, list: [1, 2, 3] });
    reg.setOverride("n", "nested.a", 9, "tri", "r");
    reg.setOverride("n", "list", [4], "tri", "r");
    expect(reg.effective("n")).toEqual({ nested: { a: 9, b: 2 }, list: [4] });
  });

  it("gives English text for an unknown setting", () => {
    const { r } = make();
    try {
      r.setOverride("hw", "bogus", 1, "tri", "r");
      expect.unreachable();
    } catch (e) {
      expect((e as SettingsError).messageEn).toContain("no such setting");
    }
  });
});

describe("zod helpers", () => {
  it("zTime accepts 00:00 to 23:59 only", () => {
    expect(zTime.safeParse("00:00").success).toBe(true);
    expect(zTime.safeParse("23:59").success).toBe(true);
    for (const bad of ["24:00", "25:00", "9:00", "12:60", "ab"]) expect(zTime.safeParse(bad).success).toBe(false);
  });
  it("zWeekday accepts 1 to 7", () => {
    expect(zWeekday.safeParse(1).success && zWeekday.safeParse(7).success).toBe(true);
    for (const bad of [0, 8, 1.5]) expect(zWeekday.safeParse(bad).success).toBe(false);
  });
});

describe("loadDefaultsYaml", () => {
  it("splits values from _source documentation", () => {
    const f = join(dir, "d.yaml");
    writeFileSync(f, "hw:\n  postAt: '20:00'\n  _source:\n    postAt: 'Điều 14.4'\nother:\n  a: 1\n");
    expect(loadDefaultsYaml(f)).toEqual({
      values: { hw: { postAt: "20:00" }, other: { a: 1 } },
      sources: { hw: { postAt: "Điều 14.4" }, other: {} },
    });
  });
  it("rejects a non-mapping file", () => {
    const f = join(dir, "d.yaml");
    writeFileSync(f, "- a\n");
    expect(() => loadDefaultsYaml(f)).toThrow();
  });
});

describe("coreMigrations", () => {
  it("reads the core migrations from the module-relative folder and from assetsRoot", () => {
    const m = coreMigrations();
    expect(m.map((x) => [x.owner, x.id])).toEqual([["core", "001_core"], ["core", "002_archive"], ["core", "003_directory"], ["core", "004_outbox"], ["core", "005_drafts_broadcasts"], ["core", "006_commands"], ["core", "007_jobs"], ["core", "008_workflows"], ["core", "009_alerts"], ["core", "010_bilingual"], ["core", "011_intent_log"], ["core", "012_group_voice"], ["core", "013_connection"], ["core", "014_turns"], ["core", "015_unseen_sends"]]);
    const root = join(dir, "assets");
    require_mkdir(join(root, "migrations"));
    writeFileSync(join(root, "migrations", "002_x.sql"), "CREATE TABLE x (a TEXT);");
    expect(coreMigrations({ assetsRoot: root }).map((x) => x.id)).toEqual(["002_x"]);
  });
});

import { mkdirSync } from "node:fs";
function require_mkdir(p: string): void {
  mkdirSync(p, { recursive: true });
}

describe("validateOverrides", () => {
  const put = (scope: string, path: string, value: unknown, classId = ""): void => {
    db.prepare("INSERT INTO settings_override (scope, path, class_id, value_json, set_by, reason, set_at) VALUES (?, ?, ?, ?, 'x', 'x', 'x')").run(scope, path, classId, JSON.stringify(value));
  };

  it("finds nothing when every stored override still fits", () => {
    const { r } = make();
    r.setOverride("hw", "postAt", "19:00", "a", "b");
    r.setOverride("hw", "weekday", 5, "a", "b", "c1");
    expect(r.validateOverrides()).toEqual([]);
  });

  it("names an override the schema no longer accepts, an unknown setting, an unknown scope and unreadable JSON", () => {
    const { r } = make();
    put("hw", "postAt", "25:99");
    put("hw", "gone", 1, "c1");
    put("old-feature", "x", 1);
    db.prepare("INSERT INTO settings_override (scope, path, class_id, value_json, set_by, reason, set_at) VALUES ('hw', 'nested.n', '', '{bad', 'x', 'x', 'x')").run();
    const problems = r.validateOverrides();
    expect(problems.map((p) => [p.scope, p.path, p.classId, p.problem])).toEqual([
      ["hw", "gone", "c1", "unknown-path"],
      ["hw", "nested.n", "", "unreadable"],
      ["hw", "postAt", "", "invalid"],
      ["old-feature", "x", "", "unknown-scope"],
    ]);
    expect(problems.find((p) => p.path === "postAt")?.messageVi).toContain("hw.postAt");
  });
});
