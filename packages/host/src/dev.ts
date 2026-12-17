import { join } from "node:path";
import type { MachineConfig } from "@linglot/core";
import { FileSecretStore } from "./files.js";
import { hostPaths, NotSupportedError, type Host, type HostDeps, type ServiceControl } from "./types.js";

const unsupported = (): Promise<never> => Promise.reject(new NotSupportedError("service control on the dev host"));

export const devService: ServiceControl = {
  install: unsupported,
  uninstall: unsupported,
  start: unsupported,
  stop: unsupported,
  status: unsupported,
  disable: unsupported,
};

/** Development machine: plain-text secrets in `config/secrets.dev.json`, no service. */
export function createDevHost(cfg: MachineConfig, root: string, deps: HostDeps): Host {
  const warn = deps.warn ?? ((m: string): void => process.emitWarning(m));
  warn("Dev host: secrets are stored in plain text in config/secrets.dev.json. Never use this on the real machine.");
  const plain = { encode: (s: string): Promise<string> => Promise.resolve(s), decode: (s: string): Promise<string> => Promise.resolve(s) };
  const nowIso = deps.nowIso ?? ((): string => new Date().toISOString());
  return {
    kind: "dev",
    paths: hostPaths(cfg, root),
    secrets: new FileSecretStore(join(cfg.dataDir, "config", "secrets.dev.json"), plain, nowIso, { onProblem: (p) => warn(p.message) }),
    service: devService,
    checks: () => Promise.resolve([]),
  };
}
