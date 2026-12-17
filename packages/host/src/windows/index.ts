import { join } from "node:path";
import type { MachineConfig } from "@linglot/core";
import { defaultStatfs } from "../checks.js";
import { runCommand } from "../command.js";
import { FileSecretStore } from "../files.js";
import { hostPaths, type Host, type HostDeps } from "../types.js";
import { windowsChecks } from "./checks.js";
import { dpapiCodec, protectSecretsFile } from "./secrets.js";
import { SERVICE_NAME, WinswService } from "./service.js";

/** Windows 11 PC: DPAPI secrets, WinSW service, power/disk/ACL/time checks. */
export function createWindowsHost(cfg: MachineConfig, root: string, deps: HostDeps): Host {
  const run = deps.run ?? runCommand;
  const paths = hostPaths(cfg, root);
  const nowIso = deps.nowIso ?? ((): string => new Date().toISOString());
  const statfs = deps.statfs ?? defaultStatfs;
  return {
    kind: "windows-service",
    paths,
    secrets: new FileSecretStore(join(cfg.dataDir, "config", "secrets.enc"), dpapiCodec(run), nowIso, {
      protect: (p) => protectSecretsFile(run, p),
      ...(deps.warn ? { onProblem: (p) => deps.warn?.(p.message) } : {}),
    }),
    service: new WinswService(join(paths.bin, "service", `${SERVICE_NAME}.exe`), run),
    checks: () => windowsChecks(run, cfg.dataDir, statfs),
  };
}
