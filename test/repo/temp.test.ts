import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { sweepRuns } from "../temp.js";

const base = mkdtempSync(join(tmpdir(), "linglot-sweep-"));
afterEach(() => rmSync(base, { recursive: true, force: true }));

it("removes the folders of ended test runs, and nothing else", () => {
  // Process ids are multiples of four on Windows and far smaller elsewhere: this one never runs.
  const [ended, going, other] = ["run-2147483647", `run-${process.pid}`, "notes"].map((n) => join(base, n)) as [string, string, string];
  for (const d of [ended, going, other]) mkdirSync(join(d, "deep"), { recursive: true });
  sweepRuns(base);
  expect([ended, going, other].map((d) => existsSync(d))).toEqual([false, true, true]);
  sweepRuns(base, Date.now() + 2 * 24 * 60 * 60_000);
  expect([going, other].map((d) => existsSync(d))).toEqual([false, true]);
});
