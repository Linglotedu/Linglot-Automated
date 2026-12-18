import type { RunCommand } from "../command.js";
import type { Codec } from "../files.js";
import { PS_ARGS, psInput } from "../powershell.js";
const PREAMBLE = "$ErrorActionPreference = 'Stop'\nAdd-Type -AssemblyName System.Security\n$scope = [System.Security.Cryptography.DataProtectionScope]::LocalMachine\n";

async function powershell(run: RunCommand, script: string): Promise<string> {
  // The script, including the base64 value, goes to stdin: nothing secret is ever on a command line.
  const r = await run("powershell", PS_ARGS, { input: psInput([script]), timeoutMs: 30_000 });
  if (r.code !== 0) throw new Error(`DPAPI call failed (code ${r.code}): ${r.stderr.trim().split("\n")[0] ?? ""}`);
  const out = r.stdout.trim();
  // An empty answer means the script did not run (see psInput), never an empty value: values are never empty.
  if (out === "") throw new Error("DPAPI call gave no answer");
  return out;
}

/** DPAPI with LocalMachine scope: only this computer can decrypt, whichever Windows user runs the bot. */
export function dpapiCodec(run: RunCommand): Codec {
  return {
    async encode(plain) {
      const b64 = Buffer.from(plain, "utf8").toString("base64");
      return powershell(run, `${PREAMBLE}$plain = [Convert]::FromBase64String('${b64}')\n$p = [System.Security.Cryptography.ProtectedData]::Protect($plain, $null, $scope)\n[Console]::Out.Write([Convert]::ToBase64String($p))\n`);
    },
    async decode(blob) {
      if (!/^[A-Za-z0-9+/=]+$/.test(blob)) throw new Error("Corrupt secret blob");
      const out = await powershell(run, `${PREAMBLE}$blob = [Convert]::FromBase64String('${blob}')\n$p = [System.Security.Cryptography.ProtectedData]::Unprotect($blob, $null, $scope)\n[Console]::Out.Write([Convert]::ToBase64String($p))\n`);
      return Buffer.from(out, "base64").toString("utf8");
    },
  };
}

/**
 * LocalMachine DPAPI lets any local user who can read the file decrypt it, so the file itself is
 * limited to SYSTEM and Administrators (by SID, inheritance removed). Throws when icacls fails.
 */
export async function protectSecretsFile(run: RunCommand, path: string): Promise<void> {
  const r = await run("icacls", [path, "/inheritance:r", "/grant:r", "*S-1-5-18:F", "*S-1-5-32-544:F"], { timeoutMs: 30_000 });
  if (r.code !== 0) throw new Error(`Could not restrict ${path} (icacls code ${r.code})`);
}
