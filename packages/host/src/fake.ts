import type { CommandOptions, CommandResult, RunCommand } from "./command.js";

export type Call = { cmd: string; args: string[]; o?: CommandOptions };

/** A fake process launcher for tests: records calls, answers from `handler`. */
export function fakeRun(handler: (cmd: string, args: string[], o?: CommandOptions) => Partial<CommandResult> | Promise<Partial<CommandResult>>): RunCommand & { calls: Call[] } {
  const calls: Call[] = [];
  const fn = (async (cmd: string, args: string[], o?: CommandOptions): Promise<CommandResult> => {
    calls.push({ cmd, args, ...(o ? { o } : {}) });
    return { code: 0, stdout: "", stderr: "", ...(await handler(cmd, args, o)) };
  }) as RunCommand & { calls: Call[] };
  fn.calls = calls;
  return fn;
}

/** Pretends to be DPAPI: "protects" by prefixing the base64 payload found in the script on stdin. */
export const fakeDpapi = (): ReturnType<typeof fakeRun> =>
  fakeRun((_cmd, _args, o) => {
    const script = o?.input ?? "";
    const m = /FromBase64String\('([^']*)'\)/.exec(script);
    const payload = m?.[1] ?? "";
    if (script.includes("::Protect(")) return { stdout: Buffer.from(`ENC:${payload}`).toString("base64") };
    const plain = Buffer.from(payload, "base64").toString("utf8").replace(/^ENC:/, "");
    return { stdout: plain };
  });
