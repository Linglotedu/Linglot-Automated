import type { MachineConfig } from "@linglot/core";
import { createDevHost } from "./dev.js";
import { createLinuxHost } from "./linux.js";
import type { Host, HostDeps } from "./types.js";
import { createWindowsHost } from "./windows/index.js";

/** The host is the swappable machine layer: pick it from `machine.yaml`. */
export function createHost(cfg: MachineConfig, root: string, deps: HostDeps = {}): Host {
  switch (cfg.host) {
    case "windows-service":
      return createWindowsHost(cfg, root, deps);
    case "linux-docker":
      return createLinuxHost(cfg, root, deps);
    case "dev":
      return createDevHost(cfg, root, deps);
  }
}
