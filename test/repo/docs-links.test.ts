import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The agent guide and the Vietnamese guides must only tell people to run commands that exist and link to files that
 * exist. Paths are built with node:path from the repository root, so this works on Linux CI and in folders with spaces.
 *
 * Scope:
 * - Commands: every `node …` and `npm run …` in inline code or fenced blocks of AGENTS.md and docs/huong-dan/*.md.
 *   `npm run x` must be a root package.json script; `node <path>` must be a file in the repo, or for a `dist/` output
 *   its TypeScript source; for the bot entry (apps/bot/dist/main.js) the command and every `--option` must appear in
 *   the bot's usage text (apps/bot/src/cli/run.ts). Other commands (npx, gh, .cmd files) are not checked.
 * - Links: every relative markdown link in README.md, AGENTS.md, docs/ and changes/README.md must resolve
 *   to an existing file or folder (anchors are ignored, not checked). Web and mail links are not checked.
 */
const repo = resolve(import.meta.dirname, "..", "..");

/** The guides people follow step by step: every command and every relative link in them is checked. */
const GUIDES = ["su-dung", "bat-dau-chay-that", "su-co", "yeu-cau-tinh-nang", "may-windows"].map((n) => `docs/huong-dan/${n}.md`);
/** Each Vietnamese guide (primary) and its English twin in docs/guides/. */
const TWINS: [string, string][] = [
  ["su-dung", "daily-use"], ["bat-dau-chay-that", "going-live"], ["su-co", "troubleshooting"], ["yeu-cau-tinh-nang", "feature-requests"],
  ["may-windows", "windows-pc"],
].map(([vi, en]) => [`docs/huong-dan/${vi}.md`, `docs/guides/${en}.md`]);

function markdownFiles(dir: string): string[] {
  const abs = join(repo, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs)
    .filter((n) => n.endsWith(".md") && statSync(join(abs, n)).isFile())
    .map((n) => `${dir}/${n}`);
}

/** Files whose commands are checked (AGENTS.md and the guides) and whose links are checked (also the feature docs). */
const commandFiles = (): string[] => ["AGENTS.md", ...markdownFiles("docs/huong-dan"), ...markdownFiles("docs/guides")];
const linkFiles = (): string[] => [...commandFiles(), "README.md", ...markdownFiles("docs"), ...markdownFiles("docs/features"), "changes/README.md"];

/** Every `node …` and `npm run …` command in inline code spans and fenced code blocks, one per line. */
function extractCommands(markdown: string): string[] {
  const out: string[] = [];
  const fenced = /^(```|~~~)[^\n]*\n([\s\S]*?)^\1/gmu;
  for (const m of markdown.matchAll(fenced)) {
    for (const line of (m[2] ?? "").split(/\r?\n/u)) {
      const t = line.trim().replace(/^\$\s+/u, "");
      if (/^(node|npm run)\s/u.test(t)) out.push(t);
    }
  }
  const withoutFences = markdown.replace(fenced, "");
  for (const m of withoutFences.matchAll(/`([^`\n]+)`/gu)) {
    const t = (m[1] ?? "").trim();
    if (/^(node|npm run)\s/u.test(t)) out.push(t);
  }
  return out;
}

/** Relative link targets of `[text](target)` (also `<target with spaces>`), without the `#anchor`. Web and mail links are left out. */
function extractLinks(markdown: string): string[] {
  const text = markdown.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1/gmu, "").replace(/`[^`\n]*`/gu, "");
  const out: string[] = [];
  for (const m of text.matchAll(/\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/gu)) {
    let target = (m[1] ?? "").replace(/^<|>$/gu, "");
    if (/^[a-z][a-z0-9+.-]*:/iu.test(target) || target.startsWith("#")) continue;
    target = target.split("#")[0] ?? "";
    if (target === "") continue;
    out.push(decodeURIComponent(target));
  }
  return out;
}

type Cli = { commands: Set<string>; flags: Set<string> };

/** The bot's commands and flags, read from the usage text in apps/bot/src/cli/run.ts (the source, so no build is needed). */
function botCli(runTs: string): Cli {
  const usage = /export const USAGE_VI = `([\s\S]*?)`;/u.exec(runTs)?.[1];
  if (usage === undefined) throw new Error("USAGE_VI not found in run.ts");
  const commands = new Set<string>();
  for (const line of usage.split("\n").slice(1)) {
    const m = /^ {2}([a-z][a-z-]*)\b/u.exec(line);
    if (m?.[1]) commands.add(m[1]);
  }
  const flags = new Set([...usage.matchAll(/--[a-z][a-z-]*/gu)].map((m) => m[0]));
  flags.add("--help");
  return { commands, flags };
}

/** Where the compiled file `p` (under some `dist/`) comes from: the TypeScript source must exist. */
function sourceOf(p: string): string[] {
  const i = p.indexOf("dist/");
  if (i < 0) return [p];
  const base = p.slice(0, i);
  const rest = p.slice(i + "dist/".length).replace(/\.js$/u, ".ts");
  const parts = rest.split("/");
  // `dist/scripts/scripts/x.js` comes from `scripts/x.ts` (the outDir adds one folder).
  return [`${base}src/${rest}`, `${base}${rest}`, ...(parts.length > 1 ? [`${base}${parts.slice(1).join("/")}`] : [])];
}

/** Why a command is wrong, or undefined when it exists. */
function commandProblem(command: string, o: { scripts: Record<string, string>; exists: (p: string) => boolean; cli: Cli }): string | undefined {
  const words = command.split(/\s+/u);
  if (words[0] === "npm") {
    const name = words[2] ?? "";
    return name in o.scripts ? undefined : `npm script "${name}" is not in package.json`;
  }
  const script = (words[1] ?? "").replace(/^["']|["']$/gu, "");
  if (script === "" || script.startsWith("-")) return "node without a script";
  if (!sourceOf(script).some((p) => o.exists(p))) return `no file ${script} (nor its TypeScript source)`;
  if (!/apps\/bot\/dist\/main\.js$/u.test(script)) return undefined;
  const rest = words.slice(2);
  const sub = rest[0];
  if (sub !== undefined && !sub.startsWith("-") && !sub.startsWith("<") && !o.cli.commands.has(sub)) return `the bot has no command "${sub}"`;
  for (const w of rest) {
    const flag = /^--[a-z][a-z-]*/u.exec(w)?.[0];
    if (flag !== undefined && !o.cli.flags.has(flag)) return `the bot has no option ${flag}`;
  }
  return undefined;
}

/**
 * The relative links of `markdown` (the text of `file`, a repo path with "/") that do not resolve. `exists` gets a
 * repo path with "/"; a link that climbs out of the repository counts as broken.
 */
function brokenLinks(file: string, markdown: string, exists: (repoPath: string) => boolean): string[] {
  const dir = file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "";
  return extractLinks(markdown).filter((target) => {
    const parts = dir === "" ? [] : dir.split("/");
    for (const p of target.split("/")) {
      if (p === "" || p === ".") continue;
      if (p === "..") {
        if (parts.length === 0) return true;
        parts.pop();
      } else parts.push(p);
    }
    return !exists(parts.join("/"));
  });
}

const scripts = (JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
const cli = botCli(readFileSync(join(repo, "apps", "bot", "src", "cli", "run.ts"), "utf8"));
const inRepo = (p: string): boolean => {
  const abs = join(repo, ...p.split("/"));
  return existsSync(abs) && statSync(abs).isFile();
};
/** A file or a folder: links may point at either. */
const linkTargetExists = (p: string): boolean => existsSync(join(repo, ...p.split("/")));

describe("the checker itself", () => {
  it("finds commands in code spans and fenced blocks, and links with spaces and anchors", () => {
    const md = [
      "Run `npm run check` then `node apps/bot/dist/main.js simulate --days 2`.",
      "```",
      "$ node apps/bot/dist/main.js self-test",
      "echo hi",
      "```",
      "See [the guide](may-windows.md#buoc-1), [space](<docs/a b.md>), [enc](docs/a%20b.md), [web](https://example.com) and [here](#top).",
    ].join("\n");
    expect(extractCommands(md).sort()).toEqual(["node apps/bot/dist/main.js self-test", "node apps/bot/dist/main.js simulate --days 2", "npm run check"]);
    expect(extractLinks(md)).toEqual(["may-windows.md", "docs/a b.md", "docs/a b.md"]);
  });

  it("refuses scripts, files, bot commands and options that do not exist", () => {
    const o = { scripts, exists: inRepo, cli };
    expect(commandProblem("npm run check", o)).toBeUndefined();
    expect(commandProblem("npm run deploy", o)).toMatch(/deploy/u);
    expect(commandProblem("node apps/bot/dist/main.js simulate --pilot", o)).toBeUndefined();
    expect(commandProblem("node apps/bot/dist/main.js fly", o)).toMatch(/fly/u);
    expect(commandProblem("node apps/bot/dist/main.js start --turbo", o)).toMatch(/--turbo/u);
    expect(commandProblem("node apps/bot/dist/nothing.js", o)).toMatch(/nothing/u);
    expect(commandProblem("node dist/scripts/scripts/repo-checks/changes-cli.js", o)).toBeUndefined();
  });

  it("catches a link that does not resolve, relative to the file, with spaces and ..", () => {
    const md = "[ok](su-co.md), [up](../features/_template.md), [gone](khong-co.md), [space](<thu muc/la.md>), [out](../../../x.md)";
    expect(brokenLinks("docs/huong-dan/may-windows.md", md, linkTargetExists)).toEqual(["khong-co.md", "thu muc/la.md", "../../../x.md"]);
    expect(brokenLinks("AGENTS.md", "[g](docs/huong-dan/su-co.md#muc-2)", linkTargetExists)).toEqual([]);
  });

  it("reads the bot's real commands from its usage text", () => {
    for (const c of ["start", "self-test", "check", "doctor", "migrate", "backup", "restore", "features", "simulate"]) expect(cli.commands.has(c), c).toBe(true);
    expect(cli.flags.has("--pilot")).toBe(true);
  });
});

describe("AGENTS.md and the guides in both languages", () => {
  it("has every guide the brief lists", () => {
    for (const g of GUIDES) expect(inRepo(g), g).toBe(true);
    expect(inRepo("docs/features/_template.md")).toBe(true);
  });

  it("has an English twin for every Vietnamese guide, each linking to the other, with the same sections", () => {
    expect(markdownFiles("docs/guides").sort()).toEqual(TWINS.map(([, en]) => en).sort());
    expect(markdownFiles("docs/huong-dan").sort()).toEqual(TWINS.map(([vi]) => vi).sort());
    const headings = (f: string): number => readFileSync(join(repo, f), "utf8").split("\n").filter((l) => /^#{1,3} /u.test(l)).length;
    for (const [vi, en] of TWINS) {
      const viText = readFileSync(join(repo, vi), "utf8");
      const enText = readFileSync(join(repo, en), "utf8");
      const name = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
      expect(extractLinks(viText), `${vi} links to its English twin`).toContain(`../guides/${name(en)}`);
      expect(extractLinks(enText), `${en} links to its Vietnamese twin`).toContain(`../huong-dan/${name(vi)}`);
      expect(headings(en), `${en} has the sections of ${vi}`).toBe(headings(vi));
    }
  });

  it("names the commands an agent needs", () => {
    const agents = readFileSync(join(repo, "AGENTS.md"), "utf8");
    const cmds = extractCommands(agents);
    for (const c of ["npm run check", "node apps/bot/dist/main.js self-test", "node apps/bot/dist/main.js simulate"]) {
      expect(cmds.some((x) => x.startsWith(c)), c).toBe(true);
    }
  });

  it.each(commandFiles())("%s only gives commands that exist", (file) => {
    const problems = extractCommands(readFileSync(join(repo, file), "utf8"))
      .map((c) => [c, commandProblem(c, { scripts, exists: inRepo, cli })])
      .filter(([, p]) => p !== undefined);
    expect(problems).toEqual([]);
  });

  it.each(linkFiles())("%s only links to files that exist", (file) => {
    expect(brokenLinks(file, readFileSync(join(repo, file), "utf8"), linkTargetExists)).toEqual([]);
  });

  it("the index docs/README.md lists every document", () => {
    const linked = extractLinks(readFileSync(join(repo, "docs", "README.md"), "utf8")).map((l) => join("docs", l).replaceAll("\\", "/"));
    const pages = ["docs", "docs/features", "docs/guides", "docs/huong-dan", "docs/reference"].flatMap(markdownFiles).filter((p) => p !== "docs/README.md");
    expect(pages.filter((p) => !linked.includes(p))).toEqual([]);
  });
});
