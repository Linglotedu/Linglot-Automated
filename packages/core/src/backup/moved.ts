import { existsSync } from "node:fs";
import { join } from "node:path";

/** In a data folder whose data was taken to another computer. In a file of its own: the program that holds the Zalo connection reads it too. */
export const MOVED_FILE = "MOVED.txt";

/** True while `data/MOVED.txt` exists: the bot must not start. */
export function isMoved(dataDir: string): boolean {
  return existsSync(join(dataDir, MOVED_FILE));
}
