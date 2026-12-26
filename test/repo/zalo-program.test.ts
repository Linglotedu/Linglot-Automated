import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it } from "vitest";

type Built = { hash: string; metafile: { outputs: Record<string, { inputs: Record<string, { bytesInOutput: number }> }> } };

const out = mkdtempSync(join(tmpdir(), "linglot-zalo-"));
afterEach(() => rmSync(out, { recursive: true, force: true }));

it("the program that holds Zalo comes out the same from the same code and carries nothing of the bot, so an update leaves it running", async () => {
  const script = pathToFileURL(join(import.meta.dirname, "..", "..", "scripts", "build-release.mjs")).href;
  const { buildZaloBridge } = (await import(script)) as { buildZaloBridge: (stage: string) => Promise<Built> };
  const first = await buildZaloBridge(out);
  const inside = Object.values(first.metafile.outputs).flatMap((o) => Object.entries(o.inputs)).filter(([, i]) => i.bytesInOutput > 0).map(([file]) => file);
  expect(inside).toContain("apps/bot/src/zalo-bridge.ts");
  // Its own code, the Zalo channel, the few things it takes from the core, and what writes the log.
  expect(inside.filter((f) => !/^(?:apps\/bot\/src\/zalo|packages\/channel-zalo\/|packages\/core\/dist\/(?:backup\/moved|channel|log|time)\b|node_modules\/(?:pino|@pinojs|sonic-boom|thread-stream|safe-stable-stringify|quick-format-unescaped|on-exit-leak-free|atomic-sleep)\b)/.test(f))).toEqual([]);
  expect((await buildZaloBridge(out)).hash).toBe(first.hash);
});
