/** Replaces comments with spaces and string literals with empty quotes, so keywords inside them are never matched. */
function blank(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const c = sql[i]!;
    const next = sql[i + 1];
    if (c === "-" && next === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
      out += " ";
    } else if (c === "/" && next === "*") {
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

function statements(sql: string): string[] {
  const pieces = blank(sql)
    .split(";")
    .map((s) => s.replace(/\s+/g, " ").trim());
  const out: string[] = [];
  let trigger: string[] | undefined;
  for (const piece of pieces) {
    if (trigger) {
      trigger.push(piece);
      if (/^END$/i.test(piece)) {
        out.push(trigger.join("; "));
        trigger = undefined;
      }
    } else if (/^CREATE\s+(?:TEMP(?:ORARY)?\s+)?TRIGGER\b/i.test(piece) && /\bBEGIN\b/i.test(piece)) {
      // A trigger body holds its own `;` and END; keep it as one statement.
      trigger = [piece];
    } else if (piece.length > 0) {
      out.push(piece);
    }
  }
  if (trigger) out.push(trigger.join("; "));
  return out;
}

/**
 * Problems that make a migration non-additive. An empty list means the migration is allowed.
 * Policy: migrations may CREATE, ALTER ... ADD, INSERT and UPDATE (seed and backfill). They may not DROP,
 * RENAME, DELETE, REPLACE, use PRAGMA, VACUUM, ATTACH or DETACH, or control transactions (migrate wraps each
 * migration in its own transaction). Trigger bodies are kept as one statement and only checked as a whole.
 * This file must stay import-free: test/repo/migrations.test.ts compiles it directly.
 */
export function lintAdditive(sql: string): string[] {
  const problems: string[] = [];
  for (const st of statements(sql)) {
    const short = st.length > 80 ? `${st.slice(0, 80)}...` : st;
    if (/^DROP\b/i.test(st) || (/^ALTER\s+TABLE\b/i.test(st) && /\bDROP\b/i.test(st))) problems.push(`DROP is not allowed: ${short}`);
    else if (/^ALTER\s+TABLE\b.*\bRENAME\b/i.test(st)) problems.push(`RENAME is not allowed: ${short}`);
    else if (/^ALTER\s+TABLE\b.*\bADD\b/i.test(st) && /\bNOT\s+NULL\b/i.test(st) && !/\bDEFAULT\b/i.test(st)) {
      problems.push(`ADD COLUMN ... NOT NULL needs a DEFAULT: ${short}`);
    } else if (/^(?:BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE)\b/i.test(st)) problems.push(`Transaction control is not allowed: ${short}`);
    else if (/^(?:DELETE|REPLACE|PRAGMA|VACUUM|ATTACH|DETACH)\b/i.test(st)) problems.push(`Statement is not allowed in a migration: ${short}`);
    else if (/^(?:INSERT|UPDATE)\s+OR\s+REPLACE\b/i.test(st)) problems.push(`OR REPLACE is not allowed: ${short}`);
  }
  return problems;
}

const CREATE_TARGET = /^CREATE\s+(?:VIRTUAL\s+TABLE|(?:UNIQUE\s+)?INDEX|TABLE)\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:[\w"`[\]]+\.)?[\w"`[\]]+)/i;

const N = String.raw`((?:[\w"\`[\]]+\.)?[\w"\`[\]]+)`;
const WRITE_TARGETS = [
  new RegExp(String.raw`\bINTO\s+${N}`, "gi"),
  new RegExp(String.raw`\bUPDATE\s+(?:OR\s+\w+\s+)?(?!SET\b|OF\b|ON\b)${N}`, "gi"),
  new RegExp(String.raw`\bDELETE\s+FROM\s+${N}`, "gi"),
  new RegExp(String.raw`\bALTER\s+TABLE\s+${N}`, "gi"),
];
const CREATE_NAMED = new RegExp(String.raw`^CREATE\s+(?:TEMP(?:ORARY)?\s+)?(?:TRIGGER|VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?${N}`, "i");
const TRIGGER_ON = new RegExp(String.raw`^CREATE\s+(?:TEMP(?:ORARY)?\s+)?TRIGGER\b[\s\S]*?\bON\s+${N}`, "i");

const bare = (n: string): string => n.split(".").pop()!.replace(/^["`[]|["`\]]$/g, "").toLowerCase();

/**
 * A feature migration may only create, and write to, its own objects: tables, indexes, views and triggers it creates
 * carry the feature's prefix `f_<id>_`, INSERT/UPDATE/DELETE/ALTER targets (also inside trigger bodies) must be its own,
 * and a trigger must sit on one of its own tables. A name in the namespace of a longer feature id (`a` vs `a-b`) is not its own.
 */
export function lintFeatureTables(sql: string, featureId: string, otherFeatureIds: string[] = []): string[] {
  const prefix = `f_${featureId.replace(/-/g, "_")}_`;
  const longer = otherFeatureIds.filter((o) => o.startsWith(`${featureId}-`)).map((o) => `f_${o.replace(/-/g, "_")}_`);
  const problems: string[] = [];
  const check = (raw: string, what: string): void => {
    const name = bare(raw);
    if (!name.startsWith(prefix)) problems.push(`"${name}" must start with ${prefix} (${what})`);
    else if (longer.some((p) => name.startsWith(p))) problems.push(`"${name}" belongs to another feature's namespace (${what})`);
  };
  for (const st of statements(sql)) {
    const created = CREATE_TARGET.exec(st) ?? CREATE_NAMED.exec(st);
    if (created) check(created[1]!, "created");
    const on = TRIGGER_ON.exec(st);
    if (on) check(on[1]!, "trigger table");
    for (const re of WRITE_TARGETS) for (const m of st.matchAll(re)) check(m[1]!, "written");
  }
  return problems;
}

const CREATE_TABLE = /^CREATE\s+(?:TEMP(?:ORARY)?\s+)?(?:VIRTUAL\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:[\w"`[\]]+\.)?[\w"`[\]]+)/i;

/** Names of the tables (not indexes) a migration creates, lower-cased and unquoted. */
export function createdTables(sql: string): string[] {
  const out: string[] = [];
  for (const st of statements(sql)) {
    const match = CREATE_TABLE.exec(st);
    if (match) out.push(match[1]!.split(".").pop()!.replace(/^["`[]|["`\]]$/g, "").toLowerCase());
  }
  return out;
}
