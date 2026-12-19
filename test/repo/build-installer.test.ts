import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildInstaller, checkPins, NODE_PIN, PinMissingError, WINSW_PIN, type Pin } from "../../scripts/build-installer.js";

const repo = resolve(import.meta.dirname, "../..");
const NODE_ZIP = Buffer.from("fake node zip");
const WINSW = Buffer.from("fake winsw exe");
const sha = (b: Buffer): string => createHash("sha256").update(b).digest("hex");
const pins = (o: { winsw?: string } = {}): { node: Pin; winsw: Pin } => ({
  node: { url: "https://nodejs.org/node.zip", sha256: sha(NODE_ZIP) },
  winsw: { url: "https://github.com/WinSW-x64.exe", sha256: o.winsw ?? sha(WINSW) },
});
// Fake downloads: no binary is fetched in tests.
const download = (url: string, dest: string): Promise<void> => {
  writeFileSync(dest, url.endsWith(".zip") ? NODE_ZIP : WINSW);
  return Promise.resolve();
};
const extractNode = (_zip: string, dir: string): Promise<void> => {
  writeFileSync(join(dir, "node.exe"), "node");
  return Promise.resolve();
};

function unzip(zip: string, dest: string): void {
  mkdirSync(dest, { recursive: true });
  if (process.platform === "win32") execFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-xf", zip, "-C", dest]);
  else execFileSync("unzip", ["-q", zip, "-d", dest]);
}

let work: string;
let extracted: string;

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "linglot-bộ cài-"));
  // dist/ is built by `npm run typecheck` (tsc -b), which `npm run check` runs first.
  const r = await buildInstaller({ repo, outDir: join(work, "out"), pins: pins(), download, extractNode });
  extracted = join(work, "kit");
  unzip(r.zipFile, extracted);
}, 120_000);
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe("installer kit", () => {
  it("holds the .cmd, the bundled installer, node.exe and WinSW, and nothing else", () => {
    const files = (dir: string, prefix = ""): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]));
    expect(files(extracted).sort()).toEqual(["Cai dat Linglot.cmd", "WinSW-x64.exe", "install.mjs", "node/node.exe"]);
    expect(readFileSync(join(extracted, "WinSW-x64.exe"))).toEqual(WINSW);
  });

  it("keeps the .cmd ASCII with CRLF, self-elevating once and running install.mjs with the kit's Node", () => {
    const cmd = readFileSync(join(extracted, "Cai dat Linglot.cmd"));
    expect(cmd.every((b) => b <= 0x7f)).toBe(true);
    expect(cmd.some((b, i) => b === 0x0a && cmd[i - 1] !== 0x0d)).toBe(false);
    const text = cmd.toString("ascii");
    expect(text).toContain("chcp 65001 >nul");
    expect(text).toContain('powershell -NoProfile -ExecutionPolicy Bypass -Command "try { ');
    expect(text).toContain("Start-Process -Verb RunAs");
    expect(text).toContain('"%~dp0node\\node.exe" "%~dp0install.mjs" %*');
  });

  it("bundles the installer so it runs on its own (no node_modules beside it)", () => {
    const r = spawnSync(process.execPath, [join(extracted, "install.mjs"), "--elevation-refused"], { encoding: "utf8", cwd: extracted });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("quyen quan tri");
    expect(r.stderr).toBe("");
  });
});

describe("pins", () => {
  it("pins the official Node 24.24.0 win-x64 zip", () => {
    expect(NODE_PIN.url).toBe("https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip");
    expect(NODE_PIN.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses to build while a pin is not set (a known pending state) or is malformed (an error)", () => {
    expect(() => checkPins(pins({ winsw: "" }))).toThrow(PinMissingError);
    expect(() => checkPins(pins({ winsw: "" }))).toThrow(/winsw/);
    let err: unknown;
    try {
      checkPins(pins({ winsw: "ABC" }));
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(PinMissingError);
  });

  // Only while the WinSW pin is still empty: the command line then stops before any download.
  it.runIf(WINSW_PIN.sha256 === "")("with --skip-if-unpinned, an empty pin is a ::warning:: and exit 0 with no kit; without it the build fails", () => {
    const out = join(work, "unpinned");
    const cli = join(repo, "dist", "scripts", "scripts", "build-installer.js");
    const skipped = spawnSync(process.execPath, [cli, "--out", out, "--skip-if-unpinned"], { encoding: "utf8", cwd: repo });
    expect(skipped.status).toBe(0);
    expect(skipped.stdout).toContain("::warning::Installer not built");
    expect(existsSync(join(out, "Linglot-CaiDat.zip"))).toBe(false);
    const failed = spawnSync(process.execPath, [cli, "--out", out], { encoding: "utf8", cwd: repo });
    expect(failed.status).not.toBe(0);
  });

  it("fails on a download whose SHA-256 differs from the pin, and leaves no kit", async () => {
    const out = join(work, "bad");
    await expect(buildInstaller({ repo, outDir: out, pins: pins({ winsw: "0".repeat(64) }), download, extractNode })).rejects.toThrow(/SHA-256/);
    expect(existsSync(join(out, "Linglot-CaiDat.zip"))).toBe(false);
  });

  it("refuses to wipe an output folder it did not make", async () => {
    const out = join(work, "theirs");
    mkdirSync(out);
    writeFileSync(join(out, "keep.txt"), "x");
    await expect(buildInstaller({ repo, outDir: out, pins: pins(), download, extractNode })).rejects.toThrow(/refusing/);
    expect(readFileSync(join(out, "keep.txt"), "utf8")).toBe("x");
  });
});
