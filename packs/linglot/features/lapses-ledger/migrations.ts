import type { Migration } from "@linglot/core";

/**
 * The feature's tables (prefix f_lapses_ledger_). The facts and BQL's decisions live in the pack's `p_linglot_lapses` and
 * `p_linglot_lapse_decisions`; these tables only remember which numbered lists BQL was shown, so "xác nhận 1, 3" means the
 * facts of that list. Kept in code so the single-file release bundle carries them.
 */
export const lapsesLedgerMigrations: Migration[] = [
  {
    owner: "lapses-ledger",
    id: "001_init",
    sql: `
-- The step ledger (StepLedger): one weekly list per ISO week.
CREATE TABLE f_lapses_ledger_steps (
  "key"    TEXT PRIMARY KEY,
  due_at   TEXT,
  until_at TEXT,
  state    TEXT NOT NULL,
  "by"     TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);

-- A numbered list shown to BQL: the Monday list (owner '' and weekly 1) or an answer to "lapses.list" (owner = the asker).
CREATE TABLE f_lapses_ledger_lists (
  id     TEXT PRIMARY KEY,
  owner  TEXT NOT NULL,
  weekly INTEGER NOT NULL,
  at     TEXT NOT NULL
);

-- The facts of a list by their number.
CREATE TABLE f_lapses_ledger_items (
  list_id TEXT NOT NULL,
  n       INTEGER NOT NULL,
  fact_id TEXT NOT NULL,
  PRIMARY KEY (list_id, n)
);
CREATE INDEX f_lapses_ledger_items_fact ON f_lapses_ledger_items (fact_id);
`,
  },
];
