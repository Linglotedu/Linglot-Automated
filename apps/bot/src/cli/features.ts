import Database from "better-sqlite3";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createCoreMaintenance, DB_FILE, withCoreFeatures, type Mode } from "@linglot/core";
import type { Command } from "./common.js";

const MODE_VI: Record<Mode, string> = { off: "tắt", shadow: "nháp", confirm: "cần duyệt", auto: "tự động" };

/** `features`: every feature with its version, mode and how many overrides this machine has. Reads only. */
export const features: Command = (env, { dataDir }) => {
  const pack = withCoreFeatures(env.pack, [createCoreMaintenance().feature]);
  const modes = new Map<string, Mode>();
  const overrides = new Map<string, number>();
  const dbFile = join(dataDir, DB_FILE);
  if (existsSync(dbFile)) {
    const db = new Database(dbFile, { readonly: true, fileMustExist: true });
    try {
      const has = (t: string): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t) !== undefined;
      if (has("feature_modes")) for (const r of db.prepare("SELECT feature, mode FROM feature_modes").all() as { feature: string; mode: Mode }[]) modes.set(r.feature, r.mode);
      if (has("settings_override")) for (const r of db.prepare("SELECT scope, COUNT(*) AS n FROM settings_override GROUP BY scope").all() as { scope: string; n: number }[]) overrides.set(r.scope, r.n);
    } finally {
      db.close();
    }
  }
  env.out(`Gói ${pack.id}: ${pack.features.length} tính năng.`);
  for (const f of pack.features) {
    const mode = modes.get(f.id) ?? f.defaultMode;
    const n = overrides.get(f.id) ?? 0;
    env.out(`- ${f.id} ${f.version} — ${f.title.vi}: ${MODE_VI[mode]}${f.maxMode ? ` (tối đa ${MODE_VI[f.maxMode]})` : ""}${n > 0 ? `, ${n} cài đặt riêng` : ""}`);
  }
  return Promise.resolve(0);
};

/** `simulate --days N`: the simulation harness arrives with Task 31. */
export const simulate: Command = (env) => {
  env.err("Lệnh simulate chưa có trong bản này (sẽ có cùng bộ mô phỏng tuần Phase 0).");
  return Promise.resolve(2);
};
