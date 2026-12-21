import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import type { Db } from "../db/database.js";

/** `HH:mm`, 00:00 to 23:59. */
export const zTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "HH:mm");
/** ISO weekday: 1 = Monday ... 7 = Sunday. */
export const zWeekday = z.number().int().min(1).max(7);

/** A setting was rejected. `messageVi` and `messageEn` are for people (the admin page shows the reader's language) and the log. */
export class SettingsError extends Error {
  constructor(
    readonly scope: string,
    readonly path: string,
    readonly value: unknown,
    readonly messageVi: string,
    readonly messageEn: string,
  ) {
    super(messageEn);
    this.name = "SettingsError";
  }
}

export type Override = {
  scope: string;
  path: string;
  /** "" for a global override. */
  classId: string;
  value: unknown;
  setBy: string;
  reason: string;
  setAt: string;
};

export type OverrideProblem = {
  scope: string;
  path: string;
  /** "" for a global override. */
  classId: string;
  problem: "unknown-scope" | "unknown-path" | "invalid" | "unreadable";
  messageVi: string;
  messageEn: string;
};

/** How a setting is edited: a plain value of one of these kinds, or JSON for lists and objects. */
export type SettingKind = "string" | "time" | "number" | "boolean" | "enum" | "json";

/**
 * How the admin page may change a field: `page` freely, `confirm` only with a typed confirmation word, `readonly`
 * never (shown, Tri changes it). A field the scope gives no `labelVi` is `hidden`: not shown, never editable.
 */
export type SettingEdit = "page" | "confirm" | "readonly";

/** What a scope says about one of its fields for people, in both languages. Enum values need `optionsVi` and `optionsEn` to be editable. */
export type FieldMeta = { labelVi: string; labelEn: string; edit: SettingEdit; optionsVi?: Record<string, string>; optionsEn?: Record<string, string> };

export type RegisterOptions = { fields?: Record<string, FieldMeta> };

/** One leaf of a scope (global value, not a class's), with what the admin page may do with it. */
export type SettingField = {
  scope: string;
  path: string;
  kind: SettingKind;
  options?: string[];
  value: unknown;
  default: unknown;
  overridden: boolean;
  edit: SettingEdit | "hidden";
  labelVi?: string;
  labelEn?: string;
  optionsVi?: Record<string, string>;
  optionsEn?: Record<string, string>;
  /** Longest string the field takes (its schema's own limit, else 500). */
  maxLength?: number;
};

/** A string setting without its own limit takes at most this many characters on the admin page. */
export const DEFAULT_MAX_STRING = 500;

/** Optional, nullable and default wrappers say nothing about how a value is edited. */
function unwrap(schema: z.ZodType): z.ZodType {
  let s = schema;
  while (s instanceof z.ZodOptional || s instanceof z.ZodNullable || s instanceof z.ZodDefault) s = s.unwrap() as z.ZodType;
  return s;
}

type Leaf = { path: string; kind: SettingKind; options?: string[]; maxLength?: number };

function leaves(schema: z.ZodType, prefix: string, out: Leaf[]): void {
  const s = unwrap(schema);
  if (s instanceof z.ZodObject) {
    for (const [k, sub] of Object.entries(s.shape as Record<string, z.ZodType>)) leaves(sub, prefix === "" ? k : `${prefix}.${k}`, out);
    return;
  }
  // zTime is one shared schema, so a time setting is recognised by identity.
  if (s === zTime) out.push({ path: prefix, kind: "time" });
  else if (s instanceof z.ZodString) out.push({ path: prefix, kind: "string", ...(typeof s.maxLength === "number" ? { maxLength: s.maxLength } : {}) });
  else if (s instanceof z.ZodNumber) out.push({ path: prefix, kind: "number" });
  else if (s instanceof z.ZodBoolean) out.push({ path: prefix, kind: "boolean" });
  else if (s instanceof z.ZodEnum) out.push({ path: prefix, kind: "enum", options: (s.options as unknown[]).map(String) });
  else out.push({ path: prefix, kind: "json" });
}

export type HiddenDefault = { scope: string; path: string; classId: string; default: unknown; override: unknown };

type Row = { scope: string; path: string; class_id: string; value_json: string; set_by: string; reason: string; set_at: string };
type Obj = Record<string, unknown>;
type Warner = { warn(obj: object, msg?: string): void };

const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);
const safePath = (path: string): boolean => path.split(".").every((k) => k !== "" && !FORBIDDEN.has(k));

const getPath = (obj: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (o !== null && typeof o === "object" && Object.hasOwn(o, k) ? (o as Obj)[k] : undefined), obj);

/** Copy of `obj` with `value` at `path`. The path must have passed `safePath`. */
function withPath(obj: Obj, path: string, value: unknown): Obj {
  const copy = structuredClone(obj);
  const keys = path.split(".");
  let cur = copy;
  for (const k of keys.slice(0, -1)) {
    const next = Object.hasOwn(cur, k) ? cur[k] : undefined;
    if (next === null || typeof next !== "object" || Array.isArray(next)) cur[k] = {};
    cur = cur[k] as Obj;
  }
  cur[keys[keys.length - 1]!] = value;
  return copy;
}

const show = (v: unknown): string => JSON.stringify(v) ?? String(v);

export class SettingsRegistry {
  private readonly scopes = new Map<string, { schema: z.ZodType; defaults: Obj; fields: Record<string, FieldMeta> }>();
  private readonly warned = new Set<string>();

  constructor(
    private readonly db: Db,
    private readonly deps: { now: () => Date; logger: Warner },
  ) {}

  /** `opts.fields` labels the fields people may see on the admin page, and how they may change them (an allowlist). */
  register<T>(scope: string, schema: z.ZodType<T>, defaults: unknown, opts: RegisterOptions = {}): void {
    const parsed = schema.parse(defaults);
    this.scopes.set(scope, { schema, defaults: parsed as Obj, fields: opts.fields ?? {} });
  }

  /** The default values of every registered scope (`{ [scope]: defaults }`), for the release bundle's `assets/defaults.json`. */
  allDefaults(): Record<string, unknown> {
    return Object.fromEntries([...this.scopes].map(([scope, s]) => [scope, structuredClone(s.defaults)]));
  }

  /** The registered scopes, in registration order. */
  scopeNames(): string[] {
    return [...this.scopes.keys()];
  }

  /**
   * Every leaf of `scope` with how it is edited, its global value and default, and whether a global override covers
   * it (an override of the leaf itself or of an object above it). Lists, records and anything unusual are `json`.
   * `edit` comes from the scope's field labels: unlabelled fields are `hidden`, and an enum without Vietnamese
   * names for its values is at most `readonly`.
   */
  fields(scope: string): SettingField[] {
    const s = this.need(scope);
    const value = this.effective<Obj>(scope);
    const overridden = this.rows(scope).filter((r) => r.class_id === "").map((r) => r.path);
    const out: Leaf[] = [];
    leaves(s.schema, "", out);
    return out.map((f) => {
      const meta = s.fields[f.path];
      let edit: SettingField["edit"] = meta ? meta.edit : "hidden";
      if (edit !== "hidden" && f.kind === "enum" && (f.options ?? []).some((o) => meta?.optionsVi?.[o] === undefined || meta.optionsEn?.[o] === undefined)) edit = "readonly";
      return {
        scope, path: f.path, kind: f.kind, ...(f.options ? { options: f.options } : {}),
        value: getPath(value, f.path), default: getPath(s.defaults, f.path),
        overridden: overridden.some((o) => o === f.path || f.path.startsWith(`${o}.`)),
        edit,
        ...(meta ? { labelVi: meta.labelVi, labelEn: meta.labelEn } : {}),
        ...(meta?.optionsVi ? { optionsVi: meta.optionsVi } : {}),
        ...(meta?.optionsEn ? { optionsEn: meta.optionsEn } : {}),
        ...(f.kind === "string" ? { maxLength: f.maxLength ?? DEFAULT_MAX_STRING } : {}),
      };
    });
  }

  /** Defaults, then global overrides, then the class's overrides. Overrides the current schema cannot take are ignored with one warning. */
  effective<T>(scope: string, classId?: string): T {
    const s = this.need(scope);
    const rows = this.rows(scope);
    let current = this.applyLayer(scope, s.schema, s.defaults, rows.filter((r) => r.class_id === ""));
    if (classId) current = this.applyLayer(scope, s.schema, current, rows.filter((r) => r.class_id === classId));
    return current as T;
  }

  setOverride(scope: string, path: string, value: unknown, by: string, reason: string, classId?: string): void {
    const s = this.need(scope);
    if (!safePath(path)) {
      throw new SettingsError(scope, path, value, `Tên cài đặt "${scope}.${path}" không hợp lệ.`, `Invalid setting path "${scope}.${path}".`);
    }
    const base = this.effective<Obj>(scope, classId);
    const attempt = this.apply(s.schema, base, path, value);
    if (!attempt.ok) {
      throw new SettingsError(
        scope,
        path,
        value,
        `Giá trị ${show(value)} không hợp lệ cho cài đặt "${scope}.${path}"${attempt.vi ? ` (${attempt.vi})` : ""}.`,
        `Invalid value ${show(value)} for setting "${scope}.${path}"${attempt.en ? `: ${attempt.en}` : ""}.`,
      );
    }
    this.db
      .prepare(
        `INSERT INTO settings_override (scope, path, class_id, value_json, set_by, reason, set_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (scope, path, class_id) DO UPDATE SET value_json = excluded.value_json, set_by = excluded.set_by, reason = excluded.reason, set_at = excluded.set_at`,
      )
      .run(scope, path, classId ?? "", JSON.stringify(value), by, reason, this.deps.now().toISOString());
  }

  clearOverride(scope: string, path: string, classId?: string): void {
    this.db.prepare("DELETE FROM settings_override WHERE scope = ? AND path = ? AND class_id = ?").run(scope, path, classId ?? "");
  }

  overrides(scope?: string): Override[] {
    const rows = (scope === undefined
      ? this.db.prepare("SELECT * FROM settings_override ORDER BY scope, class_id, path, set_at").all()
      : this.db.prepare("SELECT * FROM settings_override WHERE scope = ? ORDER BY class_id, path, set_at").all(scope)) as Row[];
    const out: Override[] = [];
    for (const r of rows) {
      const v = this.parseValue(r);
      if (v.ok) out.push({ scope: r.scope, path: r.path, classId: r.class_id, value: v.value, setBy: r.set_by, reason: r.reason, setAt: r.set_at });
    }
    return out;
  }

  /** Overrides that currently mask a different default (for example after the default changed in a release). */
  hiddenDefaults(): HiddenDefault[] {
    const out: HiddenDefault[] = [];
    for (const o of this.overrides()) {
      const s = this.scopes.get(o.scope);
      if (!s) continue;
      const def = getPath(s.defaults, o.path);
      if (def !== undefined && show(def) !== show(o.value)) out.push({ scope: o.scope, path: o.path, classId: o.classId, default: def, override: o.value });
    }
    return out;
  }

  /** Every stored override with the default it masks (none for an unknown scope or path), for the updater's notes. */
  overrideDefaults(): { scope: string; path: string; classId: string; default?: unknown }[] {
    const rows = this.db.prepare("SELECT scope, path, class_id FROM settings_override ORDER BY scope, path, class_id").all() as Pick<Row, "scope" | "path" | "class_id">[];
    return rows.map((r) => {
      const s = this.scopes.get(r.scope);
      const def = s ? getPath(s.defaults, r.path) : undefined;
      return { scope: r.scope, path: r.path, classId: r.class_id, ...(def !== undefined ? { default: def } : {}) };
    });
  }

  /**
   * Checks every stored override against the registered schemas without changing anything (self-test, doctor,
   * update checks). `unknown-scope` (a removed feature) and `unknown-path` (a removed setting) are only warnings; the others mean the override
   * is being ignored. Ordered by scope, path, class.
   */
  validateOverrides(): OverrideProblem[] {
    const rows = this.db.prepare("SELECT * FROM settings_override ORDER BY scope, path, class_id").all() as Row[];
    const out: OverrideProblem[] = [];
    for (const r of rows) {
      const where = { scope: r.scope, path: r.path, classId: r.class_id };
      const name = `${r.scope}.${r.path}${r.class_id ? ` (lớp ${r.class_id})` : ""}`;
      const s = this.scopes.get(r.scope);
      if (!s) {
        out.push({ ...where, problem: "unknown-scope", messageVi: `Cài đặt "${name}" thuộc nhóm không còn tồn tại; bị bỏ qua.`, messageEn: `Setting "${name}" belongs to a group that no longer exists; it is ignored.` });
        continue;
      }
      let value: unknown;
      try {
        value = JSON.parse(r.value_json) as unknown;
      } catch {
        out.push({ ...where, problem: "unreadable", messageVi: `Cài đặt "${name}" có giá trị không đọc được.`, messageEn: `Setting "${name}" has a value that cannot be read.` });
        continue;
      }
      if (!safePath(r.path)) {
        out.push({ ...where, problem: "invalid", messageVi: `Tên cài đặt "${name}" không hợp lệ.`, messageEn: `The setting name "${name}" is not valid.` });
        continue;
      }
      const base = r.class_id === "" ? s.defaults : this.effective<Obj>(r.scope);
      const attempt = this.apply(s.schema, base, r.path, value);
      if (!attempt.ok && attempt.gone === true) {
        out.push({ ...where, problem: "unknown-path", messageVi: `Cài đặt "${name}" không còn dùng nữa; bị bỏ qua.`, messageEn: `Setting "${name}" is no longer used; it is ignored.` });
      } else if (!attempt.ok) {
        out.push({ ...where, problem: "invalid", messageVi: `Giá trị ${show(value)} của cài đặt "${name}" không còn hợp lệ${attempt.vi ? ` (${attempt.vi})` : ""}.`, messageEn: `The value ${show(value)} of setting "${name}" is no longer valid${attempt.en ? ` (${attempt.en})` : ""}.` });
      }
    }
    return out;
  }

  private need(scope: string) {
    const s = this.scopes.get(scope);
    if (!s) throw new SettingsError(scope, "", undefined, `Không có nhóm cài đặt "${scope}".`, `Unknown settings scope "${scope}".`);
    return s;
  }

  private rows(scope: string): Row[] {
    return this.db.prepare("SELECT * FROM settings_override WHERE scope = ? ORDER BY class_id, path, set_at").all(scope) as Row[];
  }

  private parseValue(r: Row): { ok: true; value: unknown } | { ok: false } {
    try {
      return { ok: true, value: JSON.parse(r.value_json) as unknown };
    } catch {
      this.warnOnce(`${r.scope}|${r.path}|${r.class_id}|json`, { scope: r.scope, path: r.path, classId: r.class_id }, "Ignoring a stored setting override with unreadable JSON");
      return { ok: false };
    }
  }

  /** Applies one layer (all global rows, or all rows of one class) together; falls back to row by row when the whole does not validate. */
  private applyLayer(scope: string, schema: z.ZodType, base: Obj, rows: Row[]): Obj {
    const items: { row: Row; path: string; value: unknown }[] = [];
    for (const row of rows) {
      if (!safePath(row.path)) {
        this.warnOnce(`${scope}|${row.path}|${row.class_id}`, { scope, path: row.path, classId: row.class_id }, "Ignoring a stored setting override with an unsafe path");
        continue;
      }
      const v = this.parseValue(row);
      if (v.ok) items.push({ row, path: row.path, value: v.value });
    }
    if (items.length === 0) return base;
    const all = this.applyAll(schema, base, items);
    if (all.ok) return all.data;
    let current = base;
    for (const it of items) {
      const one = this.applyAll(schema, current, [it]);
      if (one.ok) current = one.data;
      else this.warnOnce(`${scope}|${it.path}|${it.row.class_id}`, { scope, path: it.path, classId: it.row.class_id }, "Ignoring a stored setting override the current schema does not accept");
    }
    return current;
  }

  private apply(schema: z.ZodType, base: Obj, path: string, value: unknown) {
    return this.applyAll(schema, base, [{ path, value }]);
  }

  private applyAll(schema: z.ZodType, base: Obj, items: { path: string; value: unknown }[]): { ok: true; data: Obj } | { ok: false; vi?: string; en?: string; gone?: boolean } {
    let merged = base;
    for (const it of items) merged = withPath(merged, it.path, it.value);
    const result = schema.safeParse(merged);
    if (!result.success) {
      // A rule may give its message in both languages as `params: { vi, en }` (see persona.name).
      const said = (lang: "vi" | "en"): string =>
        result.error.issues.map((i) => (i as { params?: { vi?: string; en?: string } }).params?.[lang] ?? i.message).join("; ");
      return { ok: false, vi: said("vi"), en: said("en") };
    }
    // zod strips keys it does not know, so a path missing from the parsed result is not in the schema.
    for (const it of items) {
      if (getPath(result.data, it.path) === undefined) return { ok: false, vi: "cài đặt không tồn tại", en: "no such setting", gone: true };
    }
    return { ok: true, data: result.data as Obj };
  }

  private warnOnce(key: string, obj: object, msg: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.deps.logger.warn(obj, msg);
  }
}

/**
 * Reads a defaults file. Top-level keys are scopes; inside a scope an optional `_source` map names where each
 * value comes from (for example `postAt: "Điều 14.4"`). Returns the values without `_source`, and the sources apart.
 */
export function loadDefaultsYaml(file: string): { values: Record<string, Obj>; sources: Record<string, Record<string, string>> } {
  const raw: unknown = parse(readFileSync(file, "utf8")) ?? {};
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`Defaults file ${file} must be a mapping of scopes`);
  const values: Record<string, Obj> = {};
  const sources: Record<string, Record<string, string>> = {};
  for (const [scope, body] of Object.entries(raw as Obj)) {
    if (body === null || typeof body !== "object" || Array.isArray(body)) throw new Error(`Scope "${scope}" in ${file} must be a mapping`);
    const { _source, ...rest } = body as Obj;
    values[scope] = rest;
    sources[scope] = (_source ?? {}) as Record<string, string>;
  }
  return { values, sources };
}
