import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readPointer, writePointer } from "./pointer.js";

/**
 * The boot shim (`bin/launcher/boot.mjs`): the Windows service runs `node boot.mjs`. It starts the launcher version named
 * by `bin/launcher/current.txt`. A launcher that was just switched to and exits within 60 s twice in a row is rolled
 * back: the previous version is written to `current.txt` and started. The shim itself is never updated.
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
    mkdirSync(binDir, { recursive: true });
    writeFileSync(`${stateFile}.tmp`, JSON.stringify(s));
    renameSync(`${stateFile}.tmp`, stateFile);
  };
  const state = load();
  const first = readPointer(binDir, pointer);
  if (first === null) {
    deps.log("bin/launcher/current.txt is missing or unreadable");
    return 1;
  }
  if (state.lastSeen !== first) {
    state.previous = state.lastSeen; // the pointer moved since the last run: this launcher is new
    state.lastSeen = first;
    save(state);
  }
  let quick = 0;
  for (;;) {
    const version = readPointer(binDir, pointer);
    if (version === null) return 1;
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
    writePointer(binDir, state.previous, undefined, pointer);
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
