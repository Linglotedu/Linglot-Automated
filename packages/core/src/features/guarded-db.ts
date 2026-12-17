import type { Db } from "../db/database.js";

/** A feature tried to write where it may not. */
export class DbAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DbAccessError";
  }
}

/** A prepared statement as a feature sees it: it can run, but it cannot reach the database behind it. */
export type FeatureStatement = {
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  iterate(...params: unknown[]): IterableIterator<unknown>;
  pluck(toggle?: boolean): FeatureStatement;
  raw(toggle?: boolean): FeatureStatement;
};

/** The database as a feature sees it: `prepare` (one statement at a time) and `transaction`. Nothing else. */
export type FeatureDb = {
  prepare(sql: string): FeatureStatement;
  transaction<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R;
};

type ExplainRow = { opcode: string; p1: number; p2: number; p3: number };

/** Opcodes that change settings, the schema or the file itself; a feature never needs them. */
const FORBIDDEN_OPCODES = new Set([
  "Pragma", "JournalMode", "Checkpoint", "Vacuum", "IncrVacuum", "SetCookie", "SqlExec", "ParseSchema",
  "VUpdate", "VCreate", "VDestroy", "CreateBtree", "Destroy",
]);

/** Names of @x, :x and $x parameters, leaving out string literals, quoted names and comments. */
export function namedParameters(sql: string): string[] {
  const names = new Set<string>();
  let i = 0;
  while (i < sql.length) {
    const c = sql[i]!;
    if (c === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
    } else if (c === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 2;
    } else if (c === "'" || c === '"' || c === "`" || c === "[") {
      const close = c === "[" ? "]" : c;
      i++;
      while (i < sql.length && !(sql[i] === close && (close === "]" || sql[i + 1] !== close))) i += sql[i] === close ? 2 : 1;
      i++;
    } else if (c === "@" || c === ":" || c === "$") {
      const m = /^\w+/.exec(sql.slice(i + 1));
      if (m) names.add(m[0]);
      i += 1 + (m?.[0].length ?? 0);
    } else i++;
  }
  return [...names];
}

/** EXPLAIN needs a value for every parameter; the values do not change the plan's writes. */
function explain(db: Db, sql: string): ExplainRow[] {
  const stmt = db.prepare(`EXPLAIN ${sql}`);
  const named = namedParameters(sql);
  const extra = named.length > 0 ? [Object.fromEntries(named.map((k) => [k, null]))] : [];
  for (let n = 0; n <= 64; n++) {
    try {
      return stmt.all(...new Array<null>(n).fill(null), ...extra) as ExplainRow[];
    } catch (e) {
      if (!(e instanceof RangeError) || !/too few parameter/i.test(e.message)) throw e;
    }
  }
  throw new DbAccessError("Too many parameters to check");
}

export type GuardOptions = {
  /** Tables the feature owns: the ones its own migrations create. Exact names, lower case. */
  owned: ReadonlySet<string>;
  /** Prefix of the pack's tables, for a clearer message. */
  packPrefix?: string;
};

/**
 * Wraps the database for one feature (M9). Reads are allowed anywhere. For every statement the guard asks SQLite what it
 * would write (`EXPLAIN`: the root pages behind each OpenWrite opcode, mapped to table names) and refuses the statement
 * unless every written table is owned by the feature. Statements that write nothing yet are not reads (PRAGMA, ATTACH,
 * VACUUM, transaction control) are refused. `prepare` itself refuses SQL with more than one statement.
 */
export function guardDb(db: Db, o: GuardOptions): FeatureDb {
  const verdicts = new Map<string, string | undefined>();
  const tableOfRoot = db.prepare("SELECT type, name, tbl_name FROM sqlite_schema WHERE rootpage = ?");

  const verify = (sql: string, reader: boolean): string | undefined => {
    const rows = explain(db, sql);
    const written = new Set<string>();
    for (const r of rows) {
      if (FORBIDDEN_OPCODES.has(r.opcode)) return `The statement uses ${r.opcode}, which a feature may not`;
      // OpenWrite: P2 is the root page, P3 the database. Clear (DELETE without WHERE): P1 is the root page, P2 the database.
      const [root, dbNo] = r.opcode === "OpenWrite" ? [r.p2, r.p3] : r.opcode === "Clear" ? [r.p1, r.p2] : [undefined, 0];
      if (root === undefined) continue;
      if (dbNo !== 0) return "A feature may only write to the main database";
      const t = tableOfRoot.get(root) as { tbl_name: string } | undefined;
      written.add((t?.tbl_name ?? `(root page ${root})`).toLowerCase());
    }
    // An AUTOINCREMENT table also bumps sqlite_sequence; that only counts when the statement writes a table of the feature.
    if (written.size > 1) written.delete("sqlite_sequence");
    if (!reader && written.size === 0) return "This statement is not a read or a write to the feature's own tables";
    for (const table of written) {
      if (o.packPrefix && table.startsWith(o.packPrefix)) return `"${table}" belongs to the pack: write to it through the pack's services`;
      if (!o.owned.has(table)) return `A feature may only write to its own tables; "${table}" is not one of them`;
    }
    return undefined;
  };

  const wrap = (raw: ReturnType<Db["prepare"]>): FeatureStatement => {
    const stmt = raw as unknown as FeatureStatement;
    const w: FeatureStatement = {
      run: (...p) => stmt.run(...p),
      get: (...p) => stmt.get(...p),
      all: (...p) => stmt.all(...p),
      iterate: (...p) => stmt.iterate(...p),
      pluck: (t) => (t === undefined ? stmt.pluck() : stmt.pluck(t), w),
      raw: (t) => (t === undefined ? stmt.raw() : stmt.raw(t), w),
    };
    return w;
  };

  return {
    prepare(sql) {
      const stmt = db.prepare(sql); // throws for several statements and for SQL errors
      if (!verdicts.has(sql)) verdicts.set(sql, verify(sql, stmt.reader));
      const problem = verdicts.get(sql);
      if (problem !== undefined) throw new DbAccessError(problem);
      return wrap(stmt);
    },
    transaction: (fn) => {
      const t = db.transaction(fn);
      return (...args) => t(...args);
    },
  };
}
