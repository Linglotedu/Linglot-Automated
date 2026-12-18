// Builds the Windows installer kit: `node dist/scripts/scripts/build-installer.js [--out <dir>] [--skip-if-unpinned]` from
// the repository root (after `tsc -b`). Writes <out>/Linglot-CaiDat.zip with `Cai dat Linglot.cmd`, `install.mjs`
// (installer/windows/install.ts bundled), `node/node.exe` (official Node win-x64) and `WinSW-x64.exe`. Both downloads are
// checked against the SHA-256 pinned below; a wrong pin fails the build. A pin still empty fails it too, except with
// --skip-if-unpinned, which prints a GitHub ::warning:: and exits 0 without a kit.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

export type Pin = { url: string; sha256: string };

export const NODE_VERSION = "24.24.0";
/** From https://nodejs.org/dist/v24.24.0/SHASUMS256.txt (node-v24.24.0-win-x64.zip). */
export const NODE_PIN: Pin = {
  url: `https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-win-x64.zip`,
  sha256: "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc",
};
/**
 * WinSW 2.12.0 x64. TODO(Tri): set `sha256`. GitHub publishes no asset digest for this release (it predates digests), so
 * the value must come from a checked copy: download WinSW-x64.exe from the release page on a trusted machine, run
 * `certutil -hashfile WinSW-x64.exe SHA256` (or `Get-FileHash`), compare with a second source, and paste it here.
 * Until then the installer build fails on purpose.
 */
export const WINSW_PIN: Pin = {
  url: "https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe",
  sha256: "",
};

const MARKER = ".linglot-installer-out";
const CMD = "Cai dat Linglot.cmd";

/** A pin that was never filled in (a known pending state, unlike a malformed or mismatching one). */
export class PinMissingError extends Error {}

/** Throws unless every pin is a 64-hex SHA-256: `PinMissingError` for an empty one, a plain error for anything else. */
export function checkPins(pins: { node: Pin; winsw: Pin }): void {
  for (const [name, pin] of Object.entries(pins)) {
    if (pin.sha256 === "") throw new PinMissingError(`The SHA-256 pin for ${name} (${pin.url}) is not set; refusing to build the installer. Set it in scripts/build-installer.ts.`);
    if (!/^[0-9a-f]{64}$/.test(pin.sha256)) throw new Error(`The SHA-256 pin for ${name} is not 64 lowercase hex characters; refusing to build the installer.`);
  }
}

function run(cmd: string, args: string[], cwd?: string): void {
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: false, ...(cwd ? { cwd } : {}) });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed with exit code ${r.status}`);
}

const sha256Of = (file: string): string => createHash("sha256").update(readFileSync(file)).digest("hex");

async function fetchToFile(url: string, dest: string): Promise<void> {
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(10 * 60_000) });
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}): ${url}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
}

const systemTar = (): string => join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");

/** Takes only `node-v<v>-win-x64/node.exe` out of the official zip into `destDir/node.exe`. */
function extractNodeExe(zipFile: string, destDir: string): Promise<void> {
  const member = `node-v${NODE_VERSION}-win-x64/node.exe`;
  const tmp = join(destDir, ".unzip");
  mkdirSync(tmp, { recursive: true });
  if (process.platform === "win32") run(systemTar(), ["-xf", zipFile, "-C", tmp, member]);
  else run("unzip", ["-q", zipFile, member, "-d", tmp]);
  copyFileSync(join(tmp, member), join(destDir, "node.exe"));
  rmSync(tmp, { recursive: true, force: true });
  return Promise.resolve();
}

function zip(stage: string, zipFile: string): void {
  rmSync(zipFile, { force: true });
  if (process.platform === "win32") run(systemTar(), ["-a", "-c", "-f", zipFile, "-C", stage, "."]);
  else run("zip", ["-q", "-r", zipFile, "."], stage);
}

export type BuildInstallerOptions = {
  repo: string;
  outDir?: string;
  pins?: { node: Pin; winsw: Pin };
  /** Test seams: production downloads over HTTPS and unzips with the system tool. */
  download?: (url: string, dest: string) => Promise<void>;
  extractNode?: (zipFile: string, destDir: string) => Promise<void>;
};

export async function buildInstaller(o: BuildInstallerOptions): Promise<{ zipFile: string; stage: string }> {
  const pins = o.pins ?? { node: NODE_PIN, winsw: WINSW_PIN };
  checkPins(pins);
  const outDir = resolve(o.outDir ?? join(o.repo, "release", "installer"));
  if (existsSync(outDir) && readdirSync(outDir).length > 0 && !existsSync(join(outDir, MARKER))) {
    throw new Error(`${outDir} is not empty and was not made by build-installer; refusing to delete it`);
  }
  rmSync(outDir, { recursive: true, force: true });
  const stage = join(outDir, "stage");
  const downloads = join(outDir, "downloads");
  mkdirSync(join(stage, "node"), { recursive: true });
  mkdirSync(downloads, { recursive: true });
  writeFileSync(join(outDir, MARKER), "made by scripts/build-installer.ts\n");

  // The .cmd must stay ASCII with CRLF line ends: cmd.exe reads it in the console code page.
  const cmd = readFileSync(join(o.repo, "installer", "windows", CMD));
  if (cmd.some((b) => b > 0x7f)) throw new Error(`${CMD} must be ASCII only`);
  if (cmd.some((b, i) => b === 0x0a && cmd[i - 1] !== 0x0d)) throw new Error(`${CMD} must use CRLF line ends`);
  writeFileSync(join(stage, CMD), cmd);

  await build({
    entryPoints: [join(o.repo, "installer", "windows", "install.ts")], outfile: join(stage, "install.mjs"),
    bundle: true, platform: "node", format: "esm", target: "node24", legalComments: "none", logLevel: "warning",
  });

  const download = o.download ?? fetchToFile;
  const fetchPinned = async (pin: Pin, dest: string): Promise<void> => {
    await download(pin.url, dest);
    const actual = sha256Of(dest);
    if (actual !== pin.sha256) throw new Error(`SHA-256 of ${pin.url} is ${actual}, expected ${pin.sha256}; refusing to build the installer`);
  };
  const nodeZip = join(downloads, "node.zip");
  await fetchPinned(pins.node, nodeZip);
  await (o.extractNode ?? extractNodeExe)(nodeZip, join(stage, "node"));
  if (!existsSync(join(stage, "node", "node.exe"))) throw new Error("node.exe was not found in the Node zip");
  await fetchPinned(pins.winsw, join(stage, "WinSW-x64.exe"));
  rmSync(downloads, { recursive: true, force: true });

  const zipFile = join(outDir, "Linglot-CaiDat.zip");
  zip(stage, zipFile);
  return { zipFile, stage };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : undefined;
  const repo = process.cwd();
  if ((JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { name?: string }).name !== "linglot-assistant") {
    throw new Error("Run build-installer from the repository root");
  }
  try {
    const r = await buildInstaller({ repo, ...(out !== undefined ? { outDir: out } : {}) });
    console.log(`installer=${r.zipFile}`);
  } catch (err) {
    if (!(err instanceof PinMissingError && args.includes("--skip-if-unpinned"))) throw err;
    console.log(`::warning::Installer not built: ${err.message}`);
  }
}
