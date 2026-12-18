import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
    expect(readdirSync(out).sort()).toEqual(["manifest.json", `linglot-${version}-win-x64.zip`, `linglot-${version}-win-x64.zip.sha256`, "stage"].sort());
  });

  it("has a complete manifest inside the zip, identical to the manifest asset", () => {
    const inside = JSON.parse(readFileSync(join(extracted, "manifest.json"), "utf8")) as Record<string, unknown>;
    expect(inside).toEqual({ version, build: BUILD, commit: "abc1234", node: "24.24.0", minLauncher: "0.0.0", createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) as unknown });
    expect(readFileSync(join(out, "manifest.json"), "utf8")).toBe(readFileSync(join(extracted, "manifest.json"), "utf8"));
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
    expect(defaults.outbox?.quietStart).toBe("21:30");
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
});
