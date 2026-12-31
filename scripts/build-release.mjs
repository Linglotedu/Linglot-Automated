// Builds a release bundle: `node scripts/build-release.mjs [--out <dir>] [--build <n>] [--commit <sha>] [--skip-tsc] [--no-zip]`.
// `--no-zip` stops after the stage folder (the Docker image copies it; no zip tool is needed).
// Writes <out>/stage/ (what the updater extracts into versions/<v>/), <out>/linglot-<v>-win-x64.zip, its .sha256 and
// manifest.json. A plain .mjs on purpose: it runs with the repo's Node and esbuild, with no compile step of its own.
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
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
 * - @napi-rs/canvas: the image library for photos, pages and tables (Skia, a native addon; npm picks the prebuilt package for the
 *   platform, win32-x64-msvc or linux-x64-gnu, from the lock's optional dependencies).
 * - pdfjs-dist: renders PDF pages onto that canvas; it loads its worker, fonts and decoders by path at run time.
 * - @jsquash/jxl: opens the JPEG XL photos Zalo gives for a quoted message; it loads its WebAssembly file by path.
 * - heic-decode: opens iPhone photos (WebAssembly in libheif-js); word-extractor: reads old .doc files. Both are CommonJS.
 * Everything else (pino, croner, zod, yaml, tar) bundles cleanly and is proven by the self-test run on the staged bundle.
 */
export const EXTERNALS = ["better-sqlite3", "zca-js", "nodemailer", "@napi-rs/canvas", "pdfjs-dist", "@jsquash/jxl", "heic-decode", "word-extractor"];

const MARKER = ".linglot-release-out";
const BANNER = 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);';
const BUNDLE = { bundle: true, platform: "node", format: "esm", target: "node24", banner: { js: BANNER }, legalComments: "none", logLevel: "warning" };

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: false, ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed with exit code ${r.status}`);
}

const json = (file) => JSON.parse(readFileSync(file, "utf8"));

/** `YYYY.M.D-<build>` with the date in Vietnam (UTC+7), the days the center works in; the build number alone orders releases. */
export function versionFor(now, buildNumber) {
  const vn = new Date(now.getTime() + 7 * 3600_000);
  return `${vn.getUTCFullYear()}.${vn.getUTCMonth() + 1}.${vn.getUTCDate()}-${buildNumber}`;
}

function gitCommit() {
  const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "unknown";
}

function npmCli() {
  return join(resolve(process.execPath, ".."), "node_modules", "npm", "bin", "npm-cli.js");
}

/**
 * A package-lock.json for the externals only: the closure of EXTERNALS (dependencies, optional and peer dependencies)
 * taken from the root lock with the same paths, versions, `resolved` URLs and integrity hashes. Nothing is resolved
 * afresh, so what ships is exactly what the repository tested.
 */
function lockSubset(rootLock, externals) {
  const all = rootLock.packages ?? {};
  const keep = new Map();
  const find = (from, name) => {
    for (let p = from; ; ) {
      const key = p === "" ? `node_modules/${name}` : `${p}/node_modules/${name}`;
      if (all[key]) return key;
      if (p === "") return undefined;
      const i = p.lastIndexOf("/node_modules/");
      p = i === -1 ? "" : p.slice(0, i);
    }
  };
  const visit = (key) => {
    if (keep.has(key)) return;
    const entry = all[key];
    keep.set(key, entry);
    const optional = Object.keys(entry.optionalDependencies ?? {});
    for (const dep of [...Object.keys(entry.dependencies ?? {}), ...optional, ...Object.keys(entry.peerDependencies ?? {})]) {
      const found = find(key, dep);
      if (found) visit(found);
      else if (!optional.includes(dep) && !(entry.peerDependenciesMeta?.[dep]?.optional)) throw new Error(`${dep} (needed by ${key}) is not in package-lock.json`);
    }
  };
  for (const name of externals) {
    const key = `node_modules/${name}`;
    if (!all[key]) throw new Error(`${name} is not in package-lock.json`);
    visit(key);
  }
  const packages = {
    "": { name: "linglot-release", version: "0.0.0", dependencies: Object.fromEntries(externals.map((n) => [n, all[`node_modules/${n}`].version])) },
  };
  for (const key of [...keep.keys()].sort()) {
    const { dev, devOptional, peer, ...entry } = keep.get(key);
    packages[key] = entry;
  }
  return { name: "linglot-release", version: "0.0.0", lockfileVersion: 3, requires: true, packages };
}

/** Installs the externals from that lock (`npm ci`, no install scripts: better-sqlite3 ships its prebuilt addon), then proves it with `npm ls`. */
function installExternals(stage) {
  const lock = lockSubset(json(join(repo, "package-lock.json")), EXTERNALS);
  const dependencies = lock.packages[""].dependencies;
  writeFileSync(join(stage, "package.json"), `${JSON.stringify({ name: "linglot-release", version: "0.0.0", private: true, type: "module", dependencies }, null, 2)}\n`);
  writeFileSync(join(stage, "package-lock.json"), `${JSON.stringify(lock, null, 2)}\n`);
  const npm = existsSync(npmCli()) ? [process.execPath, [npmCli()]] : ["npm", []];
  const args = (...a) => [...npm[1], ...a];
  run(npm[0], args("ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"), { cwd: stage });
  run(npm[0], args("ls", "--omit=dev", "--all", ...EXTERNALS), { cwd: stage });
  rmSync(join(stage, "package.json"));
  rmSync(join(stage, "package-lock.json"), { force: true });
  // The native addon's compile sources and caches are not needed at run time.
  rmSync(join(stage, "node_modules", "better-sqlite3", "deps"), { recursive: true, force: true });
  rmSync(join(stage, "node_modules", "better-sqlite3", "src"), { recursive: true, force: true });
  // pdfjs-dist: only the legacy build (the one for Node) and its data folders run; the browser viewer, the modern
  // build, the type files and the source maps are not needed.
  const pdfjs = join(stage, "node_modules", "pdfjs-dist");
  for (const dir of ["web", "build", "types", "image_decoders"]) rmSync(join(pdfjs, dir), { recursive: true, force: true });
  for (const file of readdirSync(join(pdfjs, "legacy", "build"))) if (file.endsWith(".map")) rmSync(join(pdfjs, "legacy", "build", file));
  // @jsquash/jxl: photos are only opened, never written in that format.
  rmSync(join(stage, "node_modules", "@jsquash", "jxl", "codec", "enc"), { recursive: true, force: true });
  // libheif-js: the build without WebAssembly and the browser module are not used.
  rmSync(join(stage, "node_modules", "libheif-js", "libheif", "libheif.js"), { force: true });
  rmSync(join(stage, "node_modules", "libheif-js", "libheif-wasm", "libheif-bundle.mjs"), { force: true });
  rmSync(join(stage, "node_modules", ".package-lock.json"), { force: true });
}

/**
 * `zalo-bridge.mjs`, the program that holds the Zalo connection (`linglot-zalo`), and `zalo.hash`, which names it: its code, the Zalo client
 * as locked, and Node. The server replaces that program only when the hash is another one (deploy/server/update.sh), so it carries no
 * version, and the build fails when more than the Zalo client comes in from outside: then it would change with things it does not need.
 */
export async function buildZaloBridge(stage) {
  const outfile = join(stage, "zalo-bridge.mjs");
  const { metafile } = await build({ ...BUNDLE, absWorkingDir: repo, entryPoints: [join(repo, "apps", "bot", "src", "zalo-bridge.ts")], outfile, external: EXTERNALS, metafile: true });
  const outside = Object.values(metafile.outputs).flatMap((o) => o.imports).filter((i) => i.external && !isBuiltin(i.path)).map((i) => i.path);
  const extra = outside.filter((path) => path !== "zca-js");
  if (extra.length > 0) throw new Error(`zalo-bridge.mjs must need nothing but zca-js, but it loads ${extra.join(", ")}`);
  const hash = createHash("sha256").update(readFileSync(outfile)).update(JSON.stringify(lockSubset(json(join(repo, "package-lock.json")), ["zca-js"]))).update(NODE_VERSION).digest("hex");
  writeFileSync(join(stage, "zalo.hash"), `${hash}\n`);
  return { hash, metafile };
}

/** Copies a folder tree and fails the build when a file would replace one already there (two features sharing a template name). */
function copyNoOverwrite(from, to) {
  if (!existsSync(from)) return;
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const src = join(from, entry.name);
    const dest = join(to, entry.name);
    if (entry.isDirectory()) {
      mkdirSync(dest, { recursive: true });
      copyNoOverwrite(src, dest);
    } else {
      if (existsSync(dest)) throw new Error(`Template collision: ${src} would replace ${dest}. Template names must be unique; keep each feature's templates in templates/<feature>/.`);
      cpSync(src, dest);
    }
  }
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
    copyNoOverwrite(join(repo, "packs", p, "templates"), join(assets, "templates"));
    copyIf(join(repo, "packs", p, "prompts"), join(assets, "prompts"));
    // Fonts a pack draws with (tables and documents): `assets/fonts`, where the pack looks for them in a bundle.
    copyIf(join(repo, "packs", p, "assets", "fonts"), join(assets, "fonts"));
    // The pack's defaults file: the host reads `assets/config/<pack id>.yaml` when the pack names no path.
    copyIf(join(repo, "packs", p, "config", "defaults.yaml"), join(assets, "config", `${p}.yaml`));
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

async function buildRelease(o = {}) {
  const outDir = resolve(o.outDir ?? join(repo, "release"));
  const buildNumber = o.build ?? Number(process.env.GITHUB_RUN_NUMBER ?? 0);
  const now = o.now ?? new Date();
  const version = o.version ?? versionFor(now, buildNumber);
  const stage = join(outDir, "stage");
  // Only wipe a folder this script made (or an empty one): a mistyped --out must not delete anything else.
  if (existsSync(outDir) && readdirSync(outDir).length > 0 && !existsSync(join(outDir, MARKER))) {
    throw new Error(`${outDir} is not empty and was not made by build-release; refusing to delete it`);
  }
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  writeFileSync(join(outDir, MARKER), "made by scripts/build-release.mjs\n");

  // The same compiler as `npm run typecheck`; the older `typescript` beside it is there for eslint, whose type rules cannot use 7 yet.
  if (!o.skipTsc) run(process.execPath, [join(repo, "node_modules", "typescript-7", "bin", "tsc"), "-b"], { cwd: repo });

  await build({ ...BUNDLE, entryPoints: [join(repo, "apps", "bot", "src", "main.ts")], outfile: join(stage, "bot.mjs"), external: EXTERNALS });
  await buildZaloBridge(stage);

  installExternals(stage);
  const assets = copyAssets(stage);
  await writeDefaults(assets, join(repo, "release", `.defaults-${process.pid}`)); // inside the repo so better-sqlite3 resolves

  const manifest = {
    version,
    build: buildNumber,
    commit: o.commit ?? process.env.GITHUB_SHA ?? gitCommit(),
    node: NODE_VERSION,
    createdAt: now.toISOString(),
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  writeFileSync(join(stage, "manifest.json"), manifestText);
  writeFileSync(join(outDir, "manifest.json"), manifestText);
  return { version, build: buildNumber, stage, manifest };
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
  console.log(`stage=${result.stage}`);
}
