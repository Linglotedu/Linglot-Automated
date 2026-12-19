import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { defineFeature, definePack, selfTest, type FeatureDef } from "@linglot/core";
import { FakeAi } from "./fake-ai.js";
import { FakeClock } from "./fake-clock.js";

const coreRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "core");
const log = { info: () => {}, warn: () => {}, error: () => {} };
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "linglot-selftest-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const feat = (id: string, over: Partial<FeatureDef> = {}): FeatureDef =>
  defineFeature({
    id, version: "1.0.0", title: { vi: id, en: id }, source: [], defaultMode: "shadow",
    settings: { schema: z.object({ n: z.number() }), defaults: { n: 1 } },
    ...over,
  });

const tpl = (name: string, body: string, sample?: object) => {
  const d = join(dir, "t", "vi");
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, `${name}.md`), body);
  if (sample) writeFileSync(join(d, `${name}.sample.json`), JSON.stringify(sample));
};

const opts = () => ({ clock: new FakeClock(new Date("2026-12-18T03:00:00Z")), log, ai: new FakeAi(), assetsRoot: coreRoot });

describe("selfTest", () => {
  it("renders templates with their samples, runs feature self-tests, and sends only drafts", async () => {
    tpl("hello", "Chào {{name}}", { name: "Mai" });
    let drafted: { id: string; duplicate: boolean; dropped: boolean } | undefined;
    const good = feat("good-one", {
      templatesDir: join(dir, "t"),
      migrations: [{ owner: "x", id: "001", sql: "CREATE TABLE f_good_one_t (a TEXT)" }],
      selfTest: (ctx) => {
        ctx.db.prepare("INSERT INTO f_good_one_t (a) VALUES (?)").run(ctx.templates.render("hello", { name: "Lan" }));
        drafted = ctx.send({ threadId: "t1", threadKind: "group", text: "xin chào" }, { idempotencyKey: "k1" });
        return Promise.resolve();
      },
    });
    const report = await selfTest(definePack({ id: "demo", migrations: [], services: () => ({}), features: [good] }), opts());
    expect(report.ok).toBe(true);
    expect(report.features).toEqual([{ id: "good-one", loaded: true, templates: [{ lang: "vi", name: "hello", ok: true }], selfTest: "passed" }]);
    expect(drafted).toMatchObject({ duplicate: false, dropped: false });
  });

  it("renders the one shared sample in both languages, each picking its own words", async () => {
    tpl("state", "Bot {{state}}", { state: { vi: "chạy tốt", en: "is fine" } });
    mkdirSync(join(dir, "t", "en"), { recursive: true });
    writeFileSync(join(dir, "t", "en", "state.md"), "Bot {{state}} and {{missing}}");
    const report = await selfTest(definePack({ id: "demo", migrations: [], services: () => ({}), features: [feat("both", { templatesDir: join(dir, "t") })] }), opts());
    expect(report.features[0]!.templates).toEqual([
      { lang: "en", name: "state", ok: false, errorVi: expect.stringContaining("missing") as string },
      { lang: "vi", name: "state", ok: true },
    ]);
  });

  it("reports failures: broken load, template that does not render, throwing self-test", async () => {
    tpl("bad", "Chào {{missing}}", { name: "Mai" });
    const pack = definePack({
      id: "demo", migrations: [], services: () => ({}),
      features: [
        feat("bad-tpl", { templatesDir: join(dir, "t") }),
        feat("throws", { selfTest: () => Promise.reject(new Error("boom")) }),
        feat("broken", { settings: { schema: z.object({ n: z.number() }), defaults: { n: "x" } } }),
        feat("fine"),
      ],
    });
    const report = await selfTest(pack, opts());
    expect(report.ok).toBe(false);
    const byId = Object.fromEntries(report.features.map((f) => [f.id, f]));
    expect(byId["bad-tpl"]!.templates[0]).toMatchObject({ name: "bad", ok: false });
    expect(byId["bad-tpl"]!.templates[0]!.errorVi).toContain("missing");
    expect(byId["throws"]).toMatchObject({ selfTest: "failed" });
    expect(byId["broken"]).toMatchObject({ loaded: false });
    expect(byId["broken"]!.reasonVi).toMatch(/Cài đặt mặc định/);
    expect(byId["fine"]).toMatchObject({ loaded: true, selfTest: "none" });
  });

  it("runs the pack's own self-test (native libraries the whole pack needs) and fails the run when it throws", async () => {
    let ran = false;
    const good = await selfTest(definePack({ id: "demo", migrations: [], services: () => ({}), features: [feat("fine")], selfTest: () => { ran = true; return Promise.resolve(); } }), opts());
    expect(ran).toBe(true);
    expect(good.ok).toBe(true);
    expect(good.pack).toEqual({ selfTest: "passed" });

    const bad = await selfTest(definePack({ id: "demo", migrations: [], services: () => ({}), features: [feat("fine")], selfTest: () => Promise.reject(new Error("no canvas")) }), opts());
    expect(bad.ok).toBe(false);
    expect(bad.pack.selfTest).toBe("failed");
    expect(bad.pack.errorVi).toContain("no canvas");

    const none = await selfTest(definePack({ id: "demo", migrations: [], services: () => ({}), features: [feat("fine")] }), opts());
    expect(none.pack).toEqual({ selfTest: "none" });
  });
});
