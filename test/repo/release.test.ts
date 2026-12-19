import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repo = resolve(import.meta.dirname, "../..");
const fixture = join(repo, "test", "fixtures", "sample-data");
const BUILD = 4242;

let work: string;
let out: string;
let extracted: string;
let version: string;

/** Unpacks a zip with the platform's own tool (bsdtar on Windows, unzip elsewhere). */
function unzip(zip: string, dest: string): void {
  mkdirSync(dest, { recursive: true });
  if (process.platform === "win32") execFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-xf", zip, "-C", dest]);
  else execFileSync("unzip", ["-q", zip, "-d", dest]);
}

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "linglot-release-"));
  out = join(work, "out");
  // dist/ is built by `npm run typecheck` (tsc -b), which `npm run check` runs first.
  const stdout = execFileSync(process.execPath, [join(repo, "scripts", "build-release.mjs"), "--out", out, "--build", String(BUILD), "--commit", "abc1234", "--skip-tsc"], { encoding: "utf8", cwd: repo });
  version = /^version=(.+)$/m.exec(stdout)?.[1] ?? "";
  extracted = join(work, "extracted");
  unzip(join(out, `linglot-${version}-win-x64.zip`), extracted);
}, 240_000);

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

describe("release bundle", () => {
  it("names the version YYYY.M.D-<build> and lists the three release files", () => {
    expect(version).toMatch(/^\d{4}\.\d{1,2}\.\d{1,2}-4242$/);
    expect(readdirSync(out).sort()).toEqual([".linglot-release-out", "manifest.json", `linglot-${version}-win-x64.zip`, `linglot-${version}-win-x64.zip.sha256`, "stage"].sort());
  });

  it("has a complete manifest inside the zip, identical to the manifest asset", () => {
    const inside = JSON.parse(readFileSync(join(extracted, "manifest.json"), "utf8")) as Record<string, unknown>;
    const launcherSha256 = createHash("sha256").update(readFileSync(join(extracted, "launcher.mjs"))).digest("hex");
    // No previous release given: the launcher follows this release, so an installed older launcher is swapped.
    expect(inside).toEqual({ version, build: BUILD, commit: "abc1234", node: "24.24.0", minLauncher: version, launcherSha256, createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) as unknown });
    expect(readFileSync(join(out, "manifest.json"), "utf8")).toBe(readFileSync(join(extracted, "manifest.json"), "utf8"));
  });

  it("asks for a new launcher exactly when the launcher changed since the previous release", async () => {
    const { minLauncherFor } = (await import(pathToFileURL(join(repo, "scripts", "build-release.mjs")).href)) as { minLauncherFor: (v: string, h: string, p?: Record<string, unknown>) => string };
    expect(minLauncherFor("2026.12.20-9", "aaa", { minLauncher: "2026.12.1-3", launcherSha256: "aaa" })).toBe("2026.12.1-3");
    expect(minLauncherFor("2026.12.20-9", "bbb", { minLauncher: "2026.12.1-3", launcherSha256: "aaa" })).toBe("2026.12.20-9");
    expect(minLauncherFor("2026.12.20-9", "aaa", { minLauncher: "0.0.0" })).toBe("2026.12.20-9"); // a release from before the hash
    expect(minLauncherFor("2026.12.20-9", "aaa", undefined)).toBe("2026.12.20-9");
  });

  it("writes the zip's SHA-256 as hex followed by the file name", () => {
    const zip = `linglot-${version}-win-x64.zip`;
    const digest = createHash("sha256").update(readFileSync(join(out, zip))).digest("hex");
    expect(readFileSync(join(out, `${zip}.sha256`), "utf8").trim()).toBe(`${digest}  ${zip}`);
  });

  it("keeps zca-js outside bot.mjs but installs it", () => {
    const bot = readFileSync(join(extracted, "bot.mjs"), "utf8");
    expect(bot).toContain(`from "${"zca"}-js"`); // still imported by name, not inlined
    expect(bot).not.toContain("zpw_ver"); // a string from zca-js's own source
    for (const name of ["better-sqlite3", "zca-js", "nodemailer"]) expect(existsSync(join(extracted, "node_modules", name, "package.json"))).toBe(true);
  });

  it("installs exactly the versions of the root lock, for every package including nested ones", () => {
    const rootLock = (JSON.parse(readFileSync(join(repo, "package-lock.json"), "utf8")) as { packages: Record<string, { version: string }> }).packages;
    const seen: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name === ".bin") continue;
        const sub = join(dir, entry.name);
        if (entry.name.startsWith("@")) {
          walk(sub);
          continue;
        }
        const pkgFile = join(sub, "package.json");
        if (existsSync(pkgFile)) {
          const key = relative(extracted, sub).replace(/\\/g, "/");
          const have = (JSON.parse(readFileSync(pkgFile, "utf8")) as { version: string }).version;
          expect(have, key).toBe(rootLock[key]?.version);
          seen.push(key);
        }
        if (existsSync(join(sub, "node_modules"))) walk(join(sub, "node_modules"));
      }
    };
    walk(join(extracted, "node_modules"));
    expect(seen.length).toBeGreaterThan(10);
  });

  it("ships the help template where compose looks for it", () => {
    expect(readFileSync(join(extracted, "assets", "templates", "vi", "help.md"), "utf8")).toContain("Linglot");
  });

  it("dates versions by the day in Vietnam", async () => {
    const { versionFor } = (await import(pathToFileURL(join(repo, "scripts", "build-release.mjs")).href)) as { versionFor: (d: Date, n: number) => string };
    expect(versionFor(new Date("2026-12-18T18:30:00Z"), 7)).toBe("2026.12.19-7"); // 01:30 on the 19th in Vietnam
    expect(versionFor(new Date("2026-12-18T10:00:00Z"), 8)).toBe("2026.12.18-8");
  });

  it("refuses to wipe a folder it did not make", () => {
    const other = join(work, "other");
    mkdirSync(other);
    cpSync(fixture, join(other, "keep"), { recursive: true });
    expect(() => execFileSync(process.execPath, [join(repo, "scripts", "build-release.mjs"), "--out", other, "--skip-tsc"], { stdio: "pipe", cwd: repo })).toThrow();
    expect(existsSync(join(other, "keep"))).toBe(true);
  });

  it("makes launcher.mjs and boot.mjs self-contained", () => {
    const builtin = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);
    for (const file of ["launcher.mjs", "boot.mjs"]) {
      const text = readFileSync(join(extracted, file), "utf8");
      for (const m of text.matchAll(/\brequire\(["']([^"']+)["']\)/g)) expect(builtin.has(m[1] ?? ""), `${file} requires ${m[1]}`).toBe(true);
      for (const m of text.matchAll(/^import .*? from "([^"]+)"/gm)) expect(builtin.has(m[1] ?? ""), `${file} imports ${m[1]}`).toBe(true);
    }
  });

  it("carries the assets the bot loads by path", () => {
    expect(readdirSync(join(extracted, "assets", "migrations")).filter((f) => f.endsWith(".sql")).length).toBeGreaterThan(0);
    expect(readdirSync(join(extracted, "assets", "migrations", "ai")).some((f) => f.endsWith(".sql"))).toBe(true);
    expect(existsSync(join(extracted, "assets", "prompts"))).toBe(true);
    expect(existsSync(join(extracted, "assets", "templates"))).toBe(true);
    const defaults = JSON.parse(readFileSync(join(extracted, "assets", "defaults.json"), "utf8")) as Record<string, Record<string, unknown>>;
    expect(defaults.outbox?.quietStart).toBe("23:30");
  });

  it("runs self-test from a copy outside the repository", () => {
    const copy = join(work, "elsewhere", "bundle");
    cpSync(extracted, copy, { recursive: true });
    const data = join(work, "data");
    cpSync(fixture, data, { recursive: true });
    const run = (...args: string[]): string => execFileSync(process.execPath, [join(copy, "bot.mjs"), ...args, "--data", data], { encoding: "utf8", cwd: join(work, "elsewhere") });
    expect(run("self-test")).toContain("ĐẠT");
    run("migrate");
    expect(run("self-test")).toContain("Cập nhật cơ sở dữ liệu chạy được");
  }, 120_000);

  it("draws grading pages with the image and PDF libraries it ships, from a copy outside the repository", async () => {
    // Until the grading feature runs pagesSelfTest in self-test, a probe bundled like bot.mjs proves the shipped natives.
    const copy = join(work, "elsewhere-pages", "bundle");
    cpSync(extracted, copy, { recursive: true });
    const { build } = await import("esbuild");
    const { EXTERNALS } = (await import(pathToFileURL(join(repo, "scripts", "build-release.mjs")).href)) as { EXTERNALS: string[] };
    await build({
      stdin: { contents: 'import { pagesSelfTest } from "./packs/linglot/src/media/pages.ts"; await pagesSelfTest(); console.log("pages ok");', resolveDir: repo, loader: "js" },
      bundle: true, platform: "node", format: "esm", target: "node24", outfile: join(copy, "pages-probe.mjs"), external: EXTERNALS,
      banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' }, logLevel: "warning",
    });
    expect(execFileSync(process.execPath, [join(copy, "pages-probe.mjs")], { encoding: "utf8", cwd: join(work, "elsewhere-pages") })).toContain("pages ok");
  }, 120_000);

  it("stays compatible: a database with a stored row, created and seeded by one bundle, migrates and checks with another", () => {
    const prev = join(work, "prev-bundle");
    cpSync(extracted, prev, { recursive: true }); // stands in for the previous release
    const data = join(work, "compat");
    cpSync(fixture, data, { recursive: true });
    const node = (...args: string[]): string => execFileSync(process.execPath, args, { encoding: "utf8", cwd: work });
    node(join(prev, "bot.mjs"), "migrate", "--data", data);
    node(join(repo, "scripts", "seed-compat-db.mjs"), prev, data);
    node(join(out, "stage", "bot.mjs"), "migrate", "--data", data);
    expect(node(join(prev, "bot.mjs"), "self-test", "--data", data)).toContain("ĐẠT");
  }, 120_000);
});
