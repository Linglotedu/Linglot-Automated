import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, it } from "vitest";

it("loading the start command does not load the test runner", () => {
  const startUrl = pathToFileURL(fileURLToPath(new URL("../dist/cli/start.js", import.meta.url))).href;
  const code = [
    "import { registerHooks } from 'node:module';",
    "const seen = [];",
    "registerHooks({ resolve(s, c, next) { const r = next(s, c); seen.push(r.url); return r; } });",
    `await import(${JSON.stringify(startUrl)});`,
    "console.log(JSON.stringify({ n: seen.length, vitest: seen.filter((u) => /vitest/.test(u)) }));",
  ].join("\n");
  const result = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" })) as { n: number; vitest: string[] };
  expect(result.n).toBeGreaterThan(10);
  expect(result.vitest).toEqual([]);
});
