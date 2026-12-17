import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../..");

function readText(path: string): string {
  return readFileSync(join(root, path), "utf8");
}

type Json = { name?: string; type?: string; workspaces?: string[]; engines?: { node?: string }; dependencies?: Record<string, string> };

function readJson(path: string): Json {
  return JSON.parse(readText(path)) as Json;
}

/** Expands the root package.json `workspaces` globs (only the `dir/*` form is used). */
function listWorkspaces(): string[] {
  const globs = readJson("package.json").workspaces ?? [];
  const dirs: string[] = [];
  for (const glob of globs) {
    expect(glob).toMatch(/^[^*]+\/\*$/);
    const parent = glob.slice(0, -2);
    if (!existsSync(join(root, parent))) continue;
    for (const entry of readdirSync(join(root, parent), { withFileTypes: true })) {
      if (entry.isDirectory()) dirs.push(`${parent}/${entry.name}`);
    }
  }
  return dirs;
}

const expectedWorkspaces = [
  "apps/bot",
  "apps/launcher",
  "packages/admin",
  "packages/ai",
  "packages/channel-zalo",
  "packages/core",
  "packages/host",
  "packages/runtime",
  "packages/testkit",
  "packs/linglot",
];

describe("workspace skeleton", () => {
  it("contains exactly the planned workspaces", () => {
    expect(listWorkspaces().sort()).toEqual(expectedWorkspaces);
  });

  it("every workspace is an ESM package named @linglot/*", () => {
    const rootPkg = readJson("package.json");
    for (const ws of listWorkspaces()) {
      const pkg = readJson(`${ws}/package.json`);
      expect(pkg.name).toMatch(/^@linglot\//);
      expect(pkg.type).toBe("module");
      expect(pkg.engines?.node ?? rootPkg.engines?.node).toBe(">=24.24.0 <25");
      expect(existsSync(join(root, ws, "src/index.ts"))).toBe(true);
      expect(existsSync(join(root, ws, "tsconfig.json"))).toBe(true);
    }
  });

  it("zca-js is pinned exactly", () => {
    expect(readJson("packages/channel-zalo/package.json").dependencies?.["zca-js"]).toBe("2.4.0");
  });

  it(".gitattributes forces CRLF for .cmd and .ps1", () => {
    expect(readText(".gitattributes")).toMatch(/\*\.cmd\s+text eol=crlf[\s\S]*\*\.ps1\s+text eol=crlf/);
  });

  it("pins Node 24.24.0 and refuses other engines", () => {
    expect(readText(".nvmrc").trim()).toBe("24.24.0");
    expect(readText(".npmrc")).toMatch(/^engine-strict=true$/m);
  });

  it("ignores machine-specific and secret files", () => {
    const ignore = readText(".gitignore");
    for (const entry of ["node_modules/", "dist/", ".data/", "release/", "*.sqlite*", ".tools/", ".superpowers/",
      "zalo-bot/credentials.json", "zalo-bot/keys.env", "zalo-bot/qr.png"]) {
      expect(ignore).toContain(entry);
    }
  });
});
