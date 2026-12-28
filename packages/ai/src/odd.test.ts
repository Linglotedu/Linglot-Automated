import { describe, expect, it } from "vitest";
import { type Call, findings } from "./odd.js";

const NOW = Date.parse("2026-12-18T03:00:00Z");
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** One good try of the first choice (model "a"), `ago` before now. */
const call = (ago: number, extra: Partial<Call> = {}): Call => ({ at: NOW - ago, provider: "one", model: "a", promptId: "t", ok: true, error: null, ms: 2000, costUsd: 0.001, inputTokens: 100, outputTokens: 10, ...extra });
const failed = (ago: number, error = "one: HTTP 500"): Call => call(ago, { ok: false, error, costUsd: 0 });
const backup = (ago: number): Call => call(ago, { provider: "two", model: "b" });
/** `n` calls, one a minute, the newest `ago` before now; oldest first. */
const run = (n: number, ago: number, make: (ago: number) => Call = call): Call[] => Array.from({ length: n }, (_, i) => make(ago + (n - 1 - i) * MIN));
const found = (calls: Call[], price = (): number => 0.001) => findings(calls, "a", NOW, price);

describe("down", () => {
  it("is half an hour and three calls without a good answer, counted also on what the backup answered", () => {
    const since = (ago: number): Call[] => [call(ago + MIN), failed(ago), backup(ago), backup(ago - MIN), backup(ago - 2 * MIN)];
    expect(found(since(30 * MIN))).toEqual([{ kind: "down", since: NOW - 30 * MIN, cover: { name: "two", times: 3 } }]);
    expect(found(since(29 * MIN))).toEqual([]);
    // Two calls, each with a row of both models, are two calls.
    expect(found([failed(40 * MIN), backup(40 * MIN), failed(MIN), backup(MIN)])).toEqual([]);
    expect(found([failed(40 * MIN), failed(20 * MIN), failed(MIN)])).toMatchObject([{ kind: "down", cover: undefined }]);
  });
});

describe("odd", () => {
  const good = (): Call[] => run(16, 10 * MIN);
  const bad = (n: number, make: (ago: number) => Call = failed): Call[] => [...good(), ...Array.from({ length: n }, (_, i) => [make((2 * (n - i) - 1) * MIN), call((2 * (n - i) - 2) * MIN)]).flat().slice(0, -1)];

  it("is four bad answers of the last twenty, the newest one of them", () => {
    expect(found(bad(4))).toMatchObject([{ kind: "odd", bad: 4, of: 20 }]);
    expect(found(bad(3))).toEqual([]);
    expect(found([...bad(4), call(0)])).toEqual([]);
  });

  it("counts no refusal and no busy model, and leaves four failures in a row to `down`", () => {
    for (const status of [401, 402, 403, 404, 429]) expect(found(bad(4, (ago) => failed(ago, `one: HTTP ${status}`)))).toEqual([]);
    expect(found([...good(), ...run(4, 0, failed)])).toEqual([]);
  });

  it("counts an answer far slower than that prompt took before", () => {
    const before = run(5, 2 * DAY);
    const slow = (ms: number): Call[] => [...before, ...bad(4, (ago) => call(ago, { ms }))];
    expect(found(slow(15_000))).toMatchObject([{ kind: "odd", bad: 4 }]);
    expect(found(slow(14_000))).toEqual([]);
    // Nothing is known of how long this prompt takes.
    expect(found(bad(4, (ago) => call(ago, { ms: 90_000 })))).toEqual([]);
  });
});

describe("dear", () => {
  const today = (costUsd: number, n = 20): Call[] => run(n, 0, (ago) => call(ago, { costUsd }));

  it("is twice the mean of that prompt before, over twenty calls of the last day", () => {
    const before = run(30, 2 * DAY, (ago) => call(ago, { costUsd: 0.002 }));
    expect(found([...before, ...today(0.0041)])).toEqual([{ kind: "dear", was: expect.closeTo(0.2) as number, is: expect.closeTo(0.41) as number }]);
    expect(found([...before, ...today(0.0039)])).toEqual([]);
    expect(found([...before, ...today(0.0041, 19)])).toEqual([]);
  });

  it("goes by the price in the settings for a prompt with too little before", () => {
    const before = run(29, 2 * DAY, (ago) => call(ago, { costUsd: 0.002 }));
    expect(found([...before, ...today(0.0021)])).toMatchObject([{ kind: "dear" }]);
    expect(found([...before, ...today(0.0021)], () => 0.0011)).toEqual([]);
  });

  it("does not read another model's price as this one's", () => {
    expect(found([...run(30, 2 * DAY, (ago) => call(ago, { model: "old", costUsd: 0.0001 })), ...today(0.001)])).toEqual([]);
  });
});
