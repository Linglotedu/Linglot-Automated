import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Loads a hand-written, anonymised zca-js payload from packages/channel-zalo/fixtures. Test helper only. */
export function fixture<T = unknown>(name: string): T {
  const path = fileURLToPath(new URL(`../fixtures/${name}.json`, import.meta.url));
  return JSON.parse(readFileSync(path, "utf8")) as T;
}
