import { spawn } from "node:child_process";

export type CommandOptions = { input?: string; cwd?: string; timeoutMs?: number };
export type CommandResult = { code: number; stdout: string; stderr: string };
export type RunCommand = (cmd: string, args: string[], o?: CommandOptions) => Promise<CommandResult>;

/** The only process launcher in this package. No shell is used, so arguments are never re-parsed. Tests inject a fake. */
export const runCommand: RunCommand = (cmd, args, o = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: o.cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let timedOut = false;
    const timer = o.timeoutMs === undefined ? undefined : setTimeout(() => {
      timedOut = true;
      child.kill();
    }, o.timeoutMs);
    child.stdout.on("data", (c: Buffer) => out.push(c));
    child.stderr.on("data", (c: Buffer) => err.push(c));
    child.on("error", (e) => {
      if (timer) clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      const stderr = Buffer.concat(err).toString("utf8");
      resolve({ code: timedOut ? 124 : (code ?? 1), stdout: Buffer.concat(out).toString("utf8"), stderr: timedOut ? `${stderr}\ntimed out after ${o.timeoutMs}ms` : stderr });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(o.input ?? "");
  });
