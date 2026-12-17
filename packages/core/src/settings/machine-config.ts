import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

const schema = z.object({
  host: z.enum(["windows-service", "linux-docker", "dev"]).default("dev"),
  adminPort: z.number().int().min(1).max(65535).default(47800),
  testMode: z.boolean().default(false),
  testAllowList: z.array(z.string()).default([]),
  backupCopyDir: z.string().optional(),
  releaseRepo: z.string().default("thaitri2005/Linglot-Automated"),
  controlGroupId: z.string().optional(),
  testGroupId: z.string().optional(),
  admins: z.array(z.string()).default([]),
  productionAccountId: z.string().optional(),
});

/** Settings that belong to this machine, read from `<dataDir>/config/machine.yaml`. */
export type MachineConfig = z.infer<typeof schema> & { dataDir: string };

/** Loads and validates the machine config; a missing file gives the defaults. Throws a readable error when invalid. */
export function loadMachineConfig(dataDir: string): MachineConfig {
  const file = join(dataDir, "config", "machine.yaml");
  const raw: unknown = existsSync(file) ? (parse(readFileSync(file, "utf8")) ?? {}) : {};
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    throw new Error(`Invalid machine config ${file}: ${issues}`);
  }
  return { ...result.data, dataDir };
}
