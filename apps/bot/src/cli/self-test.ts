import { runSelfTest } from "@linglot/core";
import { loadOptions, type Command } from "./common.js";

/** `self-test [--data <dir>]`: no network. Exit 0 when everything passes, 1 otherwise, with a Vietnamese summary. */
export const selfTestCommand: Command = async (env, { dataDir }) => {
  const run = await runSelfTest({ ...loadOptions(env), dataDir });
  for (const line of run.linesVi) env.out(line);
  return run.ok ? 0 : 1;
};
