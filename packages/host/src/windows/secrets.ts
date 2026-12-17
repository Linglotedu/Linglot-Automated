import type { RunCommand } from "../command.js";
import type { Codec } from "../files.js";

const PS_ARGS = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "-"];
const PREAMBLE = "$ErrorActionPreference = 'Stop'\nAdd-Type -AssemblyName System.Security\n$scope = [System.Security.Cryptography.DataProtectionScope]::LocalMachine\n";

async function powershell(run: RunCommand, script: string): Promise<string> {
  // The script, including the base64 value, goes to stdin: nothing secret is ever on a command line.
  const r = await run("powershell", PS_ARGS, { input: script, timeoutMs: 30_000 });
  if (r.code !== 0) throw new Error(`DPAPI call failed (code ${r.code}): ${r.stderr.trim().split("\n")[0] ?? ""}`);
  return r.stdout.trim();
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
