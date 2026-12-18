// `node scripts/seed-compat-db.mjs <bundle dir> <data dir>`: stores a real row (a setting override) in the data folder's
// database with the bundle's own better-sqlite3, so the release compatibility check runs on a database with content.
import { createRequire } from "node:module";
import { join } from "node:path";

const [bundle, data] = process.argv.slice(2);
if (!bundle || !data) throw new Error("usage: seed-compat-db.mjs <bundle dir> <data dir>");
const Database = createRequire(join(bundle, "bot.mjs"))("better-sqlite3");
const db = new Database(join(data, "db", "linglot.sqlite"));
db.prepare("INSERT OR REPLACE INTO settings_override (scope, path, class_id, value_json, set_by, reason, set_at) VALUES (?, ?, '', ?, ?, ?, ?)").run("outbox", "globalPerMinute", "10", "compat-check", "release compatibility check", new Date().toISOString());
db.close();
