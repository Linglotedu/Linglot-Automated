import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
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

/** Every templates folder: the core's, and each feature's under packs/<pack>/templates/<feature>. */
function templateRoots(): string[] {
  const roots = [join(repo, "packages", "core", "templates")];
  for (const pack of readdirSync(join(repo, "packs"))) {
    const dir = join(repo, "packs", pack, "templates");
    if (!existsSync(dir)) continue;
    for (const feature of readdirSync(dir)) roots.push(join(dir, feature));
  }
  return roots;
}

/**
 * The data names a template reads at its top level (a variable's first path part, `#each` lists, `#if` flags); names
 * inside an `#each` body belong to the items. The same rule as `templateVariables` in the core, kept import-free here.
 */
function topLevelNames(source: string): string[] {
  const names = new Set<string>();
  const reserved = new Set(["me", "Me", "myName", "you", "You"]); // the persona tokens: the outbox fills them in, they need no data
  const stack: ("each" | "if")[] = [];
  for (const m of source.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)) {
    const tag = m[1]!;
    const open = /^#(each|if)\s+(\S+)$/.exec(tag);
    const inEach = stack.includes("each");
    if (open) {
      if (!inEach) names.add(open[2]!.split(".")[0]!);
      stack.push(open[1] as "each" | "if");
    } else if (/^\/(each|if)$/.test(tag)) stack.pop();
    else if (!inEach && tag !== "this" && !reserved.has(tag)) names.add(tag.split(".")[0]!);
  }
  return [...names].sort();
}

/**
 * Every data name a template reads, with the lists it sits in (`items[].code`, `items[].#if confirmed`), so a branch
 * or a field dropped inside an `#each` body is caught too.
 */
function allNames(source: string): string[] {
  const names = new Set<string>();
  const stack: { kind: "each" | "if"; name: string }[] = [];
  const scope = (): string => stack.filter((s) => s.kind === "each").map((s) => `${s.name}[].`).join("");
  for (const m of source.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)) {
    const tag = m[1]!;
    const open = /^#(each|if)\s+(\S+)$/.exec(tag);
    if (open) {
      names.add(`${scope()}#${open[1]} ${open[2]}`);
      stack.push({ kind: open[1] as "each" | "if", name: open[2]! });
    } else if (/^\/(each|if)$/.test(tag)) stack.pop();
    else if (!["me", "Me", "myName", "you", "You"].includes(tag)) names.add(`${scope()}${tag}`);
  }
  return [...names].sort();
}

const mdNames = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3)).sort() : []);

describe("templates in both languages", () => {
  const roots = templateRoots();

  it("finds the core's and every feature's templates", () => {
    expect(roots.length).toBeGreaterThanOrEqual(3);
  });

  it.each(roots.map((r) => [relative(repo, r).replaceAll("\\", "/"), r]))("%s has every template in vi and en, reading the same data", (_, root) => {
    const vi = mdNames(join(root, "vi"));
    const en = mdNames(join(root, "en"));
    expect(vi.length, "no Vietnamese templates").toBeGreaterThan(0);
    expect(en, "a template exists in one language only").toEqual(vi);
    for (const name of vi) {
      const a = allNames(readFileSync(join(root, "vi", `${name}.md`), "utf8"));
      const b = allNames(readFileSync(join(root, "en", `${name}.md`), "utf8"));
      // The top-level names too (the same rule as the core's templateVariables).
      expect(topLevelNames(readFileSync(join(root, "en", `${name}.md`), "utf8"))).toEqual(topLevelNames(readFileSync(join(root, "vi", `${name}.md`), "utf8")));
      expect(b, `vi/${name}.md and en/${name}.md read different data`).toEqual(a);
    }
    // One sample serves both languages: it lives beside the Vietnamese file only.
    expect(readdirSync(join(root, "en")).filter((f) => f.endsWith(".sample.json")), "samples are shared and live in vi/").toEqual([]);
    for (const name of vi) expect(existsSync(join(root, "vi", `${name}.sample.json`)), `vi/${name}.sample.json is missing`).toBe(true);
  });

  it("finds a template that reads other data in its English version", () => {
    expect(topLevelNames("{{a}} {{#each xs}}{{y}}{{/each}}")).toEqual(["a", "xs"]);
    expect(topLevelNames("{{a}} {{#if f}}{{b.c}}{{/if}}")).toEqual(["a", "b", "f"]);
    // A branch dropped inside a list is a difference too.
    expect(allNames("{{#each items}}{{#if x}}{{code}}{{/if}}{{/each}}")).not.toEqual(allNames("{{#each items}}{{code}}{{/each}}"));
  });
});
