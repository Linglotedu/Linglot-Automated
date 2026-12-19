import { join } from "node:path";
import type { MachineConfig } from "@linglot/core";
import { diskCheck, defaultStatfs } from "./checks.js";
import { FileSecretStore } from "./files.js";
import { aesCodec, loadSecretsKey, SECRETS_KEY_FILE } from "./linux-secrets.js";
import { hostPaths, NotSupportedError, type Host, type HostDeps, type ServiceControl } from "./types.js";

const unsupported = (what: string): (() => Promise<never>) => () => Promise.reject(new NotSupportedError(`${what} (Docker restarts the container)`));

/**
 * Inside Docker the container runtime owns the process: install/start/stop/disable are not ours to do.
 * `status` reports "running" because only a running process can ask.
 */
export const linuxService: ServiceControl = {
  install: unsupported("install"),
  uninstall: unsupported("uninstall"),
  start: unsupported("start"),
  stop: unsupported("stop"),
  disable: unsupported("disable"),
  status: () => Promise.resolve("running"),
};

/**
 * Linux in Docker: secrets encrypted with AES-256-GCM in a file readable by the owner only (mode 0600). The key comes
 * from `LINGLOT_SECRETS_KEY` or `config/secrets.key` (see `loadSecretsKey` for the trade-off).
 */
export function createLinuxHost(cfg: MachineConfig, root: string, deps: HostDeps): Host {
  const warn = deps.warn ?? ((m: string): void => process.emitWarning(m));
  let key: Promise<Buffer> | undefined;
  const getKey = (): Promise<Buffer> => {
    key ??= loadSecretsKey({ keyFile: join(cfg.dataDir, "config", SECRETS_KEY_FILE), env: deps.env ?? process.env, warn }).catch((e: unknown) => {
      key = undefined;
      throw e;
    });
    return key;
  };
  const plain = aesCodec(getKey);
  const nowIso = deps.nowIso ?? ((): string => new Date().toISOString());
  const statfs = deps.statfs ?? defaultStatfs;
  return {
    kind: "linux-docker",
    paths: hostPaths(cfg, root),
    secrets: new FileSecretStore(join(cfg.dataDir, "config", "secrets.json"), plain, nowIso, { mode: 0o600, ...(deps.warn ? { onProblem: (p) => deps.warn?.(p.message) } : {}) }),
    service: linuxService,
    checks: async () => [await diskCheck(cfg.dataDir, statfs)],
  };
}
