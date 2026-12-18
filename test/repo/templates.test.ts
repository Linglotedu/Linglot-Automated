import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const repo = join(import.meta.dirname, "..", "..");

/** Every file under a folder, as paths relative to it. */
function files(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n), base) : [join(dir, n).slice(base.length + 1).replaceAll("\\", "/")]));
}

describe("pack templates", () => {
  it("sit under templates/<feature>/<lang>/, so no two features (or the core) can share a template name", () => {
    const core = new Set(files(join(repo, "packages", "core", "templates")));
    for (const pack of readdirSync(join(repo, "packs"))) {
      const dir = join(repo, "packs", pack, "templates");
      if (!existsSync(dir)) continue;
      for (const f of files(dir)) {
        expect(f.split("/").length, `${pack}/${f} must be templates/<feature>/<lang>/<name>`).toBe(3);
        expect(core.has(f), `${pack}/${f} collides with a core template`).toBe(false);
      }
    }
  });
});
