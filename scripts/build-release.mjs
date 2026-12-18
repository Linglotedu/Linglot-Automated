// Builds a release bundle: `node scripts/build-release.mjs [--out <dir>] [--build <n>] [--commit <sha>] [--skip-tsc]`.
// Writes <out>/stage/ (what the updater extracts into versions/<v>/), <out>/linglot-<v>-win-x64.zip, its .sha256 and
// manifest.json. A plain .mjs on purpose: it runs with the repo's Node and esbuild, with no compile step of its own.
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = resolve(fileURLToPath(import.meta.url), "..", "..");
export const NODE_VERSION = "24.24.0";

/**
 * Packages that stay outside the bundles and are installed into `node_modules/` beside `bot.mjs`:
 * - better-sqlite3: a native addon (a .node file loaded by path).
 * - zca-js: the Zalo client; kept separate so the Zalo library can be patched or inspected without touching our code
 *   and so a Zalo-only break is visible in `npm ls`.
 * - nodemailer: loads its own optional modules by path at run time.
 * Everything else (pino, croner, zod, yaml, tar) bundles cleanly and is proven by the self-test run on the staged bundle.
 */
export const EXTERNALS = ["better-sqlite3", "zca-js", "nodemailer"];

const BANNER = 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);';

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: false, ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed with exit code ${r.status}`);
}

const json = (file) => JSON.parse(readFileSync(file, "utf8"));

/** `YYYY.M.D-<build>` (UTC date). */
export function versionFor(now, buildNumber) {
  return `${now.getUTCFullYear()}.${now.getUTCMonth() + 1}.${now.getUTCDate()}-${buildNumber}`;
}

function gitCommit() {
  const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "unknown";
}

function npmCli() {
  return join(resolve(process.execPath, ".."), "node_modules", "npm", "bin", "npm-cli.js");
}

/** Installs the externals at the exact versions the root lock holds, then proves it with `npm ls`. */
function installExternals(stage) {
  const lock = json(join(repo, "package-lock.json"));
  const dependencies = {};
  for (const name of EXTERNALS) {
    const entry = lock.packages?.[`node_modules/${name}`];
    if (!entry?.version) throw new Error(`${name} is not in package-lock.json`);
    dependencies[name] = entry.version;
  }
  writeFileSync(join(stage, "package.json"), `${JSON.stringify({ name: "linglot-release", version: "0.0.0", private: true, type: "module", dependencies }, null, 2)}\n`);
  const npm = existsSync(npmCli()) ? [process.execPath, [npmCli()]] : ["npm", []];
  const args = (...a) => [...npm[1], ...a];
  run(npm[0], args("install", "--omit=dev", "--no-audit", "--no-fund", "--no-package-lock", "--ignore-scripts=false"), { cwd: stage });
  run(npm[0], args("ls", "--omit=dev", "--all", ...EXTERNALS), { cwd: stage });
  rmSync(join(stage, "package.json"));
  rmSync(join(stage, "package-lock.json"), { force: true });
  // The native addon's compile sources and caches are not needed at run time.
  rmSync(join(stage, "node_modules", "better-sqlite3", "deps"), { recursive: true, force: true });
  rmSync(join(stage, "node_modules", "better-sqlite3", "src"), { recursive: true, force: true });
  rmSync(join(stage, "node_modules", ".package-lock.json"), { force: true });
}

function copyAssets(stage) {
  const assets = join(stage, "assets");
  mkdirSync(join(assets, "migrations", "ai"), { recursive: true });
  const copyIf = (from, to) => existsSync(from) && cpSync(from, to, { recursive: true });
  copyIf(join(repo, "packages", "core", "migrations"), join(assets, "migrations"));
  copyIf(join(repo, "packages", "ai", "migrations"), join(assets, "migrations", "ai"));
  copyIf(join(repo, "packages", "core", "templates"), join(assets, "templates"));
  mkdirSync(join(assets, "prompts"), { recursive: true });
  copyIf(join(repo, "packages", "ai", "prompts"), join(assets, "prompts"));
  for (const p of existsSync(join(repo, "packs")) ? readdirSync(join(repo, "packs")) : []) {
    copyIf(join(repo, "packs", p, "templates"), join(assets, "templates"));
    copyIf(join(repo, "packs", p, "prompts"), join(assets, "prompts"));
  }
  return assets;
}

/** Writes `assets/defaults.json` (`{ [scope]: defaults }`) by loading every feature the way self-test does, against the staged assets. */
async function writeDefaults(assets, tmpDir) {
  const entry = `
    import { writeFileSync } from "node:fs";
    import { migrateDatabase, openDatabase, systemClock } from "@linglot/core";
    import { aiMigrations, registerAiSettings } from "@linglot/ai";
    import { pack } from "@linglot/pack-linglot";
    const assetsRoot = process.argv[2];
    const quiet = { info() {}, warn() {}, error() {} };
    const ai = { extract: () => Promise.reject(new Error("offline")), write: () => Promise.reject(new Error("offline")), classify: () => Promise.reject(new Error("offline")) };
    const db = openDatabase(":memory:");
    const run = migrateDatabase(db, { pack, clock: systemClock, log: quiet, ai, assetsRoot, extraMigrations: aiMigrations({ assetsRoot }), registerSettings: registerAiSettings });
    writeFileSync(process.argv[3], JSON.stringify(run.settings.allDefaults(), null, 2) + "\\n");
    db.close();
  `;
  mkdirSync(tmpDir, { recursive: true });
  const file = join(tmpDir, "defaults-entry.mjs");
  await build({
    stdin: { contents: entry, resolveDir: repo, sourcefile: "defaults-entry.mjs", loader: "js" },
    bundle: true, platform: "node", format: "esm", target: "node24", outfile: file, external: EXTERNALS, banner: { js: BANNER }, logLevel: "warning",
  });
  const out = join(assets, "defaults.json");
  // Run from the repo so the external native module resolves; the entry sits in the repo's release folder for the same reason.
  run(process.execPath, [file, assets, out], { cwd: repo });
  rmSync(tmpDir, { recursive: true, force: true });
}

function zip(stage, zipFile) {
  rmSync(zipFile, { force: true });
  if (process.platform === "win32") {
    const tar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
    run(tar, ["-a", "-c", "-f", zipFile, "-C", stage, "."]);
  } else {
    run("zip", ["-q", "-r", zipFile, "."], { cwd: stage });
  }
}

export async function buildRelease(o = {}) {
  const outDir = resolve(o.outDir ?? join(repo, "release"));
  const buildNumber = o.build ?? Number(process.env.GITHUB_RUN_NUMBER ?? 0);
  const now = o.now ?? new Date();
  const version = o.version ?? versionFor(now, buildNumber);
  const stage = join(outDir, "stage");
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });

  if (!o.skipTsc) run(process.execPath, [join(repo, "node_modules", "typescript", "bin", "tsc"), "-b"], { cwd: repo });

  const common = { bundle: true, platform: "node", format: "esm", target: "node24", banner: { js: BANNER }, legalComments: "none", logLevel: "warning" };
  await build({ ...common, entryPoints: [join(repo, "apps", "bot", "src", "main.ts")], outfile: join(stage, "bot.mjs"), external: EXTERNALS });
  await build({ ...common, entryPoints: [join(repo, "apps", "launcher", "src", "main.ts")], outfile: join(stage, "launcher.mjs") });
  await build({ ...common, entryPoints: [join(repo, "apps", "launcher", "src", "boot.ts")], outfile: join(stage, "boot.mjs") });

  installExternals(stage);
  const assets = copyAssets(stage);
  await writeDefaults(assets, join(repo, "release", `.defaults-${process.pid}`)); // inside the repo so better-sqlite3 resolves

  const manifest = {
    version,
    build: buildNumber,
    commit: o.commit ?? process.env.GITHUB_SHA ?? gitCommit(),
    node: NODE_VERSION,
    minLauncher: json(join(repo, "apps", "launcher", "package.json")).version,
    createdAt: now.toISOString(),
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  writeFileSync(join(stage, "manifest.json"), manifestText);

  const zipName = `linglot-${version}-win-x64.zip`;
  const zipFile = join(outDir, zipName);
  zip(stage, zipFile);
  const digest = createHash("sha256").update(readFileSync(zipFile)).digest("hex");
  writeFileSync(`${zipFile}.sha256`, `${digest}  ${zipName}\n`);
  writeFileSync(join(outDir, "manifest.json"), manifestText);
  return { version, build: buildNumber, stage, zipFile, sha256: digest, manifest };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const flag = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
  const result = await buildRelease({
    ...(flag("out") !== undefined ? { outDir: flag("out") } : {}),
    ...(flag("build") !== undefined ? { build: Number(flag("build")) } : {}),
    ...(flag("commit") !== undefined ? { commit: flag("commit") } : {}),
    skipTsc: args.includes("--skip-tsc"),
  });
  console.log(`version=${result.version}`);
  console.log(`zip=${result.zipFile}`);
}
