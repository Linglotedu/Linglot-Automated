import type { MachineConfig } from "@linglot/core";
import { createDevHost } from "./dev.js";
import { createLinuxHost } from "./linux.js";
import type { Host, HostDeps } from "./types.js";

/** The host is the swappable machine layer: pick it from `machine.yaml`. */
export function createHost(cfg: MachineConfig, deps: HostDeps = {}): Host {
  switch (cfg.host) {
    case "linux-docker":
      return createLinuxHost(cfg, deps);
    case "dev":
      return createDevHost(cfg, deps);
  }
}
