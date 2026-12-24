import { join } from "node:path";
import type { MachineConfig } from "@linglot/core";
import { FileSecretStore } from "./files.js";
import type { Host, HostDeps } from "./types.js";

/** Development machine: plain-text secrets in `config/secrets.dev.json`. */
export function createDevHost(cfg: MachineConfig, deps: HostDeps): Host {
  const warn = deps.warn ?? ((m: string): void => process.emitWarning(m));
  warn("Dev host: secrets are stored in plain text in config/secrets.dev.json. Never use this on the real machine.");
  const plain = { encode: (s: string): Promise<string> => Promise.resolve(s), decode: (s: string): Promise<string> => Promise.resolve(s) };
  const nowIso = deps.nowIso ?? ((): string => new Date().toISOString());
  return {
    kind: "dev",
    secrets: new FileSecretStore(join(cfg.dataDir, "config", "secrets.dev.json"), plain, nowIso, { onProblem: (p) => warn(p.message) }),
    checks: () => Promise.resolve([]),
  };
}
