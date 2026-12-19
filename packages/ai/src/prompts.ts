import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AiPromptError } from "./errors.js";

/** This package's own `prompts/` folder (development); a release bundle carries them in `assets/prompts`. */
export const AI_PROMPTS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "prompts");

export type Prompt = { id: string; version: number; text: string };

export interface Prompts {
  /** Reads `<root>/<id>.v<N>.md` with the highest N. */
  get(id: string): Prompt;
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function createPrompts(root: string): Prompts {
  return {
    get(id) {
      if (!ID.test(id)) throw new AiPromptError(`Invalid prompt id "${id}"`);
      let files: string[];
      try {
        files = readdirSync(root);
      } catch {
        throw new AiPromptError(`Prompt folder not readable (looking for "${id}")`);
      }
      let best = 0;
      for (const f of files) {
        if (!f.startsWith(`${id}.v`) || !f.endsWith(".md")) continue;
        const n = /^v(\d+)$/.exec(f.slice(id.length + 1, -3))?.[1];
        if (n !== undefined && Number(n) > best) best = Number(n);
      }
      if (best === 0) throw new AiPromptError(`No prompt file for "${id}"`);
      return { id, version: best, text: readFileSync(join(root, `${id}.v${best}.md`), "utf8").trim() };
    },
  };
}
