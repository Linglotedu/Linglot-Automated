import { formatDoctor, loadMachineConfig, runDoctor, runSelfTest, type MachineConfig } from "@linglot/core";
import { loadOptions, type Command } from "./common.js";

/** `doctor`: every health check, ✓ / ! / ✗ in Vietnamese. Exit 1 when any check fails. */
export const doctor: Command = async (env, { dataDir }) => {
  let machine: MachineConfig | undefined;
  try {
    machine = loadMachineConfig(dataDir);
  } catch (err) {
    env.out(`✗ Cấu hình máy (machine.yaml) lỗi: ${err instanceof Error ? err.message : String(err)}`);
  }
  const host = machine ? env.createHost(machine) : undefined;
  const lines = await runDoctor({
    dataDir, clock: env.clock, fetchImpl: env.fetchImpl,
    ...(host ? { hostChecks: () => host.checks(), secrets: host.secrets } : {}),
    settingsProblems: async () => (await runSelfTest({ ...loadOptions(env), dataDir })).overrides,
    ...(machine?.backupCopyDir ? { backupCopyDir: machine.backupCopyDir } : {}),
  });
  env.out(formatDoctor(lines));
  return machine && lines.every((l) => l.status !== "fail") ? 0 : 1;
};
