import type { Db } from "../db/database.js";

/** A feature tried to write where it may not. */
export class DbAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DbAccessError";
  }
}

/** The database as a feature sees it: reads anywhere, writes only to its own `f_<id>_` tables. */
export type FeatureDb = Pick<Db, "prepare" | "exec" | "transaction">;

/** Comments become spaces and string literals empty quotes, so words inside them never count. */
function blank(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const c = sql[i]!;
    const n = sql[i + 1];
    if (c === "-" && n === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
      out += " ";
    } else if (c === "/" && n === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 2;
      out += " ";
    } else if (c === "'") {
      i++;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") i += 2;
        else if (sql[i] === "'") break;
        else i++;
      }
      i++;
      out += "''";
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const NAME = String.raw`((?:["\`[]?\w+["\`\]]?\.)?["\`[]?\w+["\`\]]?)`;
const TARGETS: RegExp[] = [
  new RegExp(String.raw`\bINTO\s+${NAME}`, "gi"), // INSERT INTO, REPLACE INTO
  new RegExp(String.raw`\bUPDATE\s+(?:OR\s+\w+\s+)?(?!SET\b)${NAME}`, "gi"),
  new RegExp(String.raw`\bDELETE\s+FROM\s+${NAME}`, "gi"),
  new RegExp(String.raw`\bCREATE\s+(?:UNIQUE\s+)?(?:TEMP(?:ORARY)?\s+)?(?:VIRTUAL\s+)?(?:TABLE|INDEX|VIEW|TRIGGER)\s+(?:IF\s+NOT\s+EXISTS\s+)?${NAME}`, "gi"),
  new RegExp(String.raw`\bON\s+(?!CONFLICT\b)${NAME}\s*\(`, "gi"), // CREATE INDEX ... ON table (...)
  new RegExp(String.raw`\bALTER\s+TABLE\s+${NAME}`, "gi"),
  new RegExp(String.raw`\bDROP\s+(?:TABLE|INDEX|VIEW|TRIGGER)\s+(?:IF\s+EXISTS\s+)?${NAME}`, "gi"),
];
const WRITE_VERB = /\b(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP)\b/i;
const READ_START = /^(?:SELECT|WITH|EXPLAIN|VALUES)\b/i;

const clean = (name: string): string => name.split(".").pop()!.replace(/["`[\]]/g, "").toLowerCase();

/** Throws `DbAccessError` unless `sql` only reads, or writes only to tables whose name starts with `prefix`. */
export function checkFeatureSql(sql: string, prefix: string, packPrefixes: string[]): void {
  for (const raw of blank(sql).split(";")) {
    const st = raw.replace(/\s+/g, " ").trim();
    if (st === "") continue;
    const writes = WRITE_VERB.test(st);
    if (!writes) {
      if (READ_START.test(st)) continue;
      throw new DbAccessError(`A feature may only read or write its own tables; this statement is not allowed: ${st.slice(0, 60)}`);
    }
    if (/^(?:WITH|SELECT|EXPLAIN)\b/i.test(st) && !/\b(?:INSERT|UPDATE|DELETE|REPLACE)\b/i.test(st)) continue;
    let found = false;
    for (const re of TARGETS) {
      for (const m of st.matchAll(re)) {
        found = true;
        const table = clean(m[1]!);
        if (packPrefixes.some((p) => table.startsWith(p))) throw new DbAccessError(`"${table}" belongs to the pack: write to it through the pack's services`);
        if (!table.startsWith(prefix)) throw new DbAccessError(`A feature may only write to tables starting with ${prefix}; "${table}" is not one of them`);
      }
    }
    if (!found) throw new DbAccessError(`Cannot tell which table this statement writes to: ${st.slice(0, 60)}`);
  }
}

/** Wraps the database for one feature (M9): `f_<id with - as _>_` is the only prefix it may write to. */
export function guardDb(db: Db, featureId: string, packId: string): FeatureDb {
  const prefix = `f_${featureId.replace(/-/g, "_")}_`.toLowerCase();
  const packPrefixes = [`p_${packId.replace(/-/g, "_")}_`.toLowerCase()];
  return {
    prepare: ((sql: string) => {
      checkFeatureSql(sql, prefix, packPrefixes);
      return db.prepare(sql);
    }),
    exec: (sql: string) => {
      checkFeatureSql(sql, prefix, packPrefixes);
      return db.exec(sql);
    },
    transaction: ((fn: never) => db.transaction(fn)) as Db["transaction"],
  };
}
