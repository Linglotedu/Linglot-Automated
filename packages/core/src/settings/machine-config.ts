import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

const schema = z.object({
  host: z.enum(["windows-service", "linux-docker", "dev"]).default("dev"),
  adminPort: z.number().int().min(1).max(65535).default(47800),
  /** Where the dashboard listens (127.0.0.1 when absent). Anything but loopback needs a dashboard password (the page refuses otherwise). */
  adminHost: z.string().min(1).optional(),
  /** On a server: the host names the dashboard answers to (empty: any). */
  adminHosts: z.array(z.string()).optional(),
  /** Reverse proxies whose X-Forwarded-For is believed (none by default). */
  trustedProxies: z.array(z.string()).optional(),
  testMode: z.boolean().default(false),
  testAllowList: z.array(z.string()).default([]),
  backupCopyDir: z.string().optional(),
  releaseRepo: z.string().default("linglotedu/Linglot-Automated"),
  controlGroupId: z.string().optional(),
  testGroupId: z.string().optional(),
  admins: z.array(z.string()).default([]),
  productionAccountId: z.string().optional(),
});

/** Settings that belong to this machine, read from `<dataDir>/config/machine.yaml`. */
export type MachineConfig = z.infer<typeof schema> & { dataDir: string };

const list = (v: string): string[] => v.split(",").map((x) => x.trim()).filter((x) => x !== "");

/**
 * Environment overrides, for a server or container where machine.yaml is not edited by hand: `LINGLOT_HOST`,
 * `LINGLOT_ADMIN_HOST`, `LINGLOT_ADMIN_PORT`, `LINGLOT_ADMIN_HOSTS` and `LINGLOT_TRUSTED_PROXIES` (comma lists).
 * A value set here wins over the file; an empty one is ignored.
 */
export function machineEnvOverrides(env: Record<string, string | undefined>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (env.LINGLOT_HOST) out.host = env.LINGLOT_HOST;
  if (env.LINGLOT_ADMIN_HOST) out.adminHost = env.LINGLOT_ADMIN_HOST;
  if (env.LINGLOT_ADMIN_PORT) out.adminPort = Number(env.LINGLOT_ADMIN_PORT);
  if (env.LINGLOT_ADMIN_HOSTS) out.adminHosts = list(env.LINGLOT_ADMIN_HOSTS);
  if (env.LINGLOT_TRUSTED_PROXIES) out.trustedProxies = list(env.LINGLOT_TRUSTED_PROXIES);
  return out;
}

/** Loads and validates the machine config; a missing file gives the defaults. Throws a readable error when invalid. */
export function loadMachineConfig(dataDir: string, env: Record<string, string | undefined> = process.env): MachineConfig {
  const file = join(dataDir, "config", "machine.yaml");
  const fromFile: unknown = existsSync(file) ? (parse(readFileSync(file, "utf8")) ?? {}) : {};
  const raw = typeof fromFile === "object" && fromFile !== null && !Array.isArray(fromFile) ? { ...(fromFile as Record<string, unknown>), ...machineEnvOverrides(env) } : fromFile;
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    throw new Error(`Invalid machine config ${file}: ${issues}`);
  }
  return { ...result.data, dataDir };
}
