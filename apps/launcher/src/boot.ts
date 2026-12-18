import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { writePendingAlert } from "./alerts.js";
import { newestVersion, readPointer, writeFileSynced, writePointer } from "./pointer.js";

/**
 * The boot shim (`bin/launcher/boot.mjs`): the Windows service runs `node boot.mjs`. It starts the launcher version named
 * by `bin/launcher/current.txt`. A launcher that was just switched to and exits within 60 s twice in a row is rolled
 * back: the previous version is written to `current.txt` and started. The shim itself is never updated.
 * Limit: only an exit within 60 s counts. A launcher that starts, runs longer, and then fails is not reverted (the
 * service restarts it and the bot keeps running under the supervisor either way).
 * If `current.txt` is missing, empty or invalid, it falls back to the last launcher it ran, the one before, or the newest
 * folder on disk, repairs the pointer and leaves a warning for the bot to raise.
 */
export type BootDeps = { run(launcherFile: string): Promise<number>; now(): number; log(line: string): void };
type BootState = { lastSeen: string | null; previous: string | null };

const QUICK_MS = 60_000;

export async function runBoot(binDir: string, deps: BootDeps): Promise<number> {
  const pointer = join(binDir, "current.txt");
  const stateFile = join(binDir, "boot-state.json");
  const load = (): BootState => {
    try {
      return { lastSeen: null, previous: null, ...(JSON.parse(readFileSync(stateFile, "utf8")) as Partial<BootState>) };
    } catch {
      return { lastSeen: null, previous: null };
    }
  };
  const save = (s: BootState): void => {
    try {
      mkdirSync(binDir, { recursive: true });
      writeFileSynced(`${stateFile}.tmp`, JSON.stringify(s));
      renameSync(`${stateFile}.tmp`, stateFile);
    } catch (err) {
      deps.log(`could not save boot-state.json (${err instanceof Error ? err.name : "error"}); continuing without revert protection`);
    }
  };
  const state = load();
  const usable = (v: string | null): v is string => v !== null && existsSync(join(binDir, v, "launcher.mjs"));
  const first = (() => {
    const v = readPointer(binDir, pointer);
    if (v !== null) return v;
    const fallback = [state.lastSeen, state.previous].find(usable) ?? newestVersion(binDir, "launcher.mjs");
    if (fallback == null) return null;
    deps.log(`current.txt is unreadable; using launcher ${fallback}`);
    try {
      writePointer(binDir, fallback, undefined, pointer);
    } catch {
      // the loop below reads the pointer again; the fallback is used there too
    }
    writePendingAlert(join(binDir, "..", "..", "data"), { level: "warn", key: "boot.pointer-broken", titleVi: "Tệp con trỏ phiên bản bị hỏng", detailVi: `Tệp con trỏ phiên bản bị hỏng, đã dùng bản ${fallback}`, titleEn: "The version pointer file is broken", detailEn: `The version pointer file is broken; version ${fallback} was used` }, deps.now());
    return fallback;
  })();
  if (first === null) {
    deps.log("no launcher version found in bin/launcher");
    return 1;
  }
  let active: string = first;
  let forced: string | undefined;
  if (state.lastSeen !== first) {
    state.previous = state.lastSeen; // the pointer moved since the last run: this launcher is new
    state.lastSeen = first;
    save(state);
  }
  let quick = 0;
  for (;;) {
    const version = forced ?? readPointer(binDir, pointer) ?? active;
    active = version;
    const startedAt = deps.now();
    const code = await deps.run(join(binDir, version, "launcher.mjs"));
    if (deps.now() - startedAt >= QUICK_MS) {
      if (state.previous !== null) {
        state.previous = null; // it ran long enough: no longer "just switched"
        save(state);
      }
      return code;
    }
    if (state.previous === null) return code; // not newly switched: leave it to the service to restart
    if (++quick < 2) continue;
    deps.log(`launcher ${version} exited twice within 60 s; going back to ${state.previous}`);
    try {
      writePointer(binDir, state.previous, undefined, pointer);
    } catch {
      // the old version still runs below; the pointer is fixed on the next switch
    }
    active = forced = state.previous;
    state.lastSeen = state.previous;
    state.previous = null;
    save(state);
    quick = 0;
  }
}

const realRun = (file: string): Promise<number> =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [file], { stdio: "inherit", windowsHide: true });
    child.on("error", () => resolve(1));
    child.on("exit", (code) => resolve(code ?? 1));
  });

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await runBoot(dirname(fileURLToPath(import.meta.url)), { run: realRun, now: Date.now, log: (l) => console.error(l) }));
}
