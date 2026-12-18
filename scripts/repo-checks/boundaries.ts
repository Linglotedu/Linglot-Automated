import { posix } from "node:path";

export type Violation = { path: string; rule: string; detail: string };

export type SourceFile = { path: string; source: string };

// CommonJS require() is intentionally not checked: the repository is ESM only.
const IMPORT_PATTERNS = [
  /\bfrom\s*["']([^"']+)["']/g, // import x from "…", export … from "…"
  /\bimport\s*\(\s*["']([^"']+)["']/g, // import("…"), with or without an options argument
  /\bimport\s+["']([^"']+)["']/g, // import "…"
];

const RAW_CLOCK = /\bDate\.now\(|\bnew Date\(\s*\)|\bperformance\.now\(/;
const CHANNEL_SEND = /\bchannel\.send\(/;
const AI_NAME = /(claude|gpt|codex|gemini|openai|anthropic)/i;

export function importSpecifiers(source: string): string[] {
  const found: string[] = [];
  for (const pattern of IMPORT_PATTERNS) {
    for (const match of source.matchAll(pattern)) {
      if (match[1] !== undefined) found.push(match[1]);
    }
  }
  return found;
}

/** Repo-relative path an import resolves to, or the bare specifier when it is not relative. */
function resolveSpecifier(path: string, specifier: string): string {
  if (!specifier.startsWith(".")) return specifier;
  return posix.normalize(posix.join(posix.dirname(path), specifier));
}

const isTypeScript = (path: string): boolean => /\.m?ts$/.test(path);
const isTest = (path: string): boolean => /\.test\.m?ts$/.test(path);

export function findBoundaryViolations(files: SourceFile[]): Violation[] {
  const violations: Violation[] = [];

  for (const { path, source } of files) {
    const add = (rule: string, detail: string): void => {
      violations.push({ path, rule, detail });
    };

    const nameMatch = AI_NAME.exec(path);
    if (nameMatch && path !== "CLAUDE.md") {
      add("no-ai-names", `path contains "${nameMatch[0]}"`);
    }

    if (!isTypeScript(path)) continue;

    for (const specifier of importSpecifiers(source)) {
      const resolved = resolveSpecifier(path, specifier);

      if ((specifier === "zca-js" || specifier.startsWith("zca-js/")) && !path.startsWith("packages/channel-zalo/")) {
        add("no-zca-outside-channel", `imports ${specifier}`);
      }

      if (path.startsWith("packages/") && (specifier.startsWith("@linglot/pack-") || resolved.startsWith("packs/"))) {
        add("core-not-pack", `imports ${specifier}`);
      }

      const feature = /^packs\/linglot\/features\/([^/]+)\//.exec(path)?.[1];
      if (feature !== undefined) {
        const other = /(?:^|\/)features\/([^/]+)/.exec(resolved)?.[1];
        if (other !== undefined && other !== feature) {
          add("feature-isolation", `feature "${feature}" imports feature "${other}" (${specifier})`);
        }
      }

      if (path.startsWith("apps/launcher/src/") && !isTest(path) && !specifier.startsWith("node:") && !specifier.startsWith(".")) {
        add("launcher-no-deps", `imports ${specifier}`);
      }
    }

    const clockScope = path.startsWith("packs/") || path.startsWith("packages/core/src/");
    if (clockScope && path !== "packages/core/src/time/clock.ts" && !isTest(path) && RAW_CLOCK.test(source)) {
      add("no-raw-clock", "reads the system clock directly; use the injected Clock");
    }

    const sendExempt = path.startsWith("packages/core/src/outbox/") || path === "packages/core/src/channel/contract.ts" || path.startsWith("packages/testkit/") || isTest(path);
    if (!sendExempt && CHANNEL_SEND.test(source)) {
      add("send-only-in-outbox", "calls channel.send outside the outbox");
    }
  }

  return violations;
}
