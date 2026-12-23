import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const RUN = /^run-(\d+)$/u;
const DAY = 24 * 60 * 60_000;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

const remove = (dir: string): void => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // A file another program still holds: the next run removes it.
  }
};

/** Removes the folders of test runs that have ended (stopped ones never clean up after themselves); a run that is going on keeps its own. */
export function sweepRuns(base: string, now = Date.now()): void {
  for (const name of readdirSync(base)) {
    const pid = RUN.exec(name)?.[1];
    if (pid === undefined) continue;
    const dir = join(base, name);
    const made = statSync(dir, { throwIfNoEntry: false })?.birthtimeMs;
    if (made !== undefined && (!alive(Number(pid)) || now - made > DAY)) remove(dir);
  }
}

/**
 * On a Windows development machine the temporary folders of the tests go to `test-tmp` beside the repository, not to the
 * system drive: one folder per run, removed when the run ends. Outside the repository, so that nothing there can lean on its
 * `node_modules`. Everywhere else the system's temporary folder is used.
 */
export function useTempBesideRepo(): void {
  if (process.platform !== "win32" || process.env.CI || process.env.LINGLOT_TEST_TMP) return;
  // The main checkout, also from a worktree.
  const git = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: import.meta.dirname, encoding: "utf8" }).trim();
  const base = join(dirname(dirname(resolve(git))), "test-tmp");
  mkdirSync(base, { recursive: true });
  sweepRuns(base);
  const dir = join(base, `run-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  process.env.LINGLOT_TEST_TMP = process.env.TEMP = process.env.TMP = dir;
  process.once("exit", () => remove(dir));
}
