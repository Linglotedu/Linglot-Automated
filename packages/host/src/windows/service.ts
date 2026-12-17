import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { existsSync } from "node:fs";
import type { RunCommand } from "../command.js";
import type { ServiceControl, ServiceInstall } from "../types.js";

const xmlEscape = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** One argument quoted by the CommandLineToArgvW rules: backslashes double up before a quote and before the closing quote. */
export function quoteArg(a: string): string {
  if (a !== "" && !/[ \t\n\v"]/.test(a)) return a;
  let out = '"';
  let slashes = 0;
  for (const ch of a) {
    if (ch === "\\") {
      slashes++;
    } else if (ch === '"') {
      out += "\\".repeat(slashes * 2 + 1) + '"';
      slashes = 0;
    } else {
      out += "\\".repeat(slashes) + ch;
      slashes = 0;
    }
  }
  return out + "\\".repeat(slashes * 2) + '"';
}

/** WinSW 2.12.0 configuration: restart after 10 s, 30 s, 60 s; forget failures after an hour; start at boot. */
export function winswXml(o: ServiceInstall): string {
  return `<service>
  <id>${xmlEscape(o.name)}</id>
  <name>${xmlEscape(o.display)}</name>
  <description>Linglot Assistant: Zalo housekeeping bot</description>
  <executable>${xmlEscape(o.exe)}</executable>
  <arguments>${xmlEscape(o.args.map(quoteArg).join(" "))}</arguments>
  <startmode>Automatic</startmode>
  <onfailure action="restart" delay="10 sec"/>
  <onfailure action="restart" delay="30 sec"/>
  <onfailure action="restart" delay="60 sec"/>
  <resetfailure>1 hour</resetfailure>
  <logpath>%BASE%\\logs</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>10240</sizeThreshold>
    <keepFiles>8</keepFiles>
  </log>
</service>
`;
}

export const SERVICE_NAME = "LinglotAssistant";

/** Service control through WinSW (`<exe> install|uninstall|start|stop|status`); `sc.exe` for what WinSW lacks. */
export class WinswService implements ServiceControl {
  /** @param winswExe the WinSW executable renamed to the service id, e.g. `bin/service/LinglotAssistant.exe`; its XML sits beside it. */
  constructor(private readonly winswExe: string, private readonly run: RunCommand) {}

  private async winsw(verb: string): Promise<string> {
    const r = await this.run(this.winswExe, [verb], { timeoutMs: 60_000 });
    if (r.code !== 0) throw new Error(`WinSW ${verb} failed (code ${r.code}): ${(r.stderr || r.stdout).trim()}`);
    return r.stdout;
  }

  async install(o: ServiceInstall): Promise<void> {
    const xml = join(dirname(this.winswExe), `${SERVICE_NAME}.xml`);
    await mkdir(dirname(xml), { recursive: true });
    await writeFile(xml, winswXml(o), "utf8");
    await this.winsw("install");
  }

  async uninstall(): Promise<void> {
    await this.winsw("uninstall");
  }
  async start(): Promise<void> {
    await this.winsw("start");
  }
  async stop(): Promise<void> {
    await this.winsw("stop");
  }

  async disable(): Promise<void> {
    const r = await this.run("sc.exe", ["config", SERVICE_NAME, "start=", "disabled"], { timeoutMs: 30_000 });
    if (r.code !== 0) throw new Error(`sc config failed (code ${r.code})`);
  }

  async status(): Promise<"running" | "stopped" | "stopping" | "missing" | "unknown"> {
    if (existsSync(this.winswExe)) {
      const r = await this.run(this.winswExe, ["status"], { timeoutMs: 30_000 });
      const text = `${r.stdout}\n${r.stderr}`;
      if (/NonExistent/i.test(text)) return "missing";
      if (/Started/i.test(text)) return "running";
      if (/Stopped/i.test(text)) return "stopped";
    }
    const q = await this.run("sc.exe", ["query", SERVICE_NAME], { timeoutMs: 30_000 });
    const state = /STATE\s*:\s*(\d+)/.exec(q.stdout)?.[1];
    if (state === undefined) {
      if (q.code === 1060) return "missing"; // ERROR_SERVICE_DOES_NOT_EXIST
      return "unknown"; // access denied (5) or anything we cannot read: never claim the service is gone
    }
    if (state === "1") return "stopped";
    return state === "3" ? "stopping" : "running";
  }
}
