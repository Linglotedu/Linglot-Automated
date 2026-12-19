import { describe, expect, it } from "vitest";
import { createLinglotPack } from "@linglot/pack-linglot";
import { loadCases } from "./intent-eval.js";

/** The labelled phrasings of the natural-language eval, checked offline (the eval itself runs only by hand). */
describe("natural-language eval cases", () => {
  const cases = loadCases();
  const actions = createLinglotPack().features.flatMap((f) => (f.actions ?? []).filter((a) => a.internal !== true));
  const ids = new Set([...actions.map((a) => a.id), "none", "ask-human"]);
  const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gu, "d").toLowerCase();

  it("has at least 60 phrasings, each labelled with a real command, none or ask-human", () => {
    expect(cases.length).toBeGreaterThanOrEqual(60);
    for (const c of cases) {
      expect(ids.has(c.expect), `${c.text}: ${c.expect}`).toBe(true);
      for (const a of c.acceptable ?? []) expect(ids.has(a), a).toBe(true);
      expect(["control", "dm"]).toContain(c.thread);
    }
  });

  it("covers every command people use, out-of-scope requests and Vinh the city", () => {
    for (const id of ["control.status", "control.sentToday", "control.broadcast", "control.cancelHeld", "control.stopSending", "control.resumeSending", "control.help", "registry.sync", "registry.listUnmatched", "registry.importRoster"]) {
      expect(cases.filter((c) => c.expect === id).length, id).toBeGreaterThanOrEqual(3);
    }
    expect(cases.filter((c) => c.expect === "none").length).toBeGreaterThanOrEqual(15);
    expect(cases.filter((c) => c.expect === "ask-human").length).toBeGreaterThanOrEqual(3);
    expect(cases.filter((c) => /\bvinh\b/.test(fold(c.text)) && c.expect === "none").length).toBeGreaterThanOrEqual(5);
    expect(cases.some((c) => c.text === fold(c.text))).toBe(true); // without accents
    expect(cases.some((c) => /[a-z]+[fsrxj]\b/.test(c.text) && c.note?.includes("telex"))).toBe(true);
    expect(cases.filter((c) => /^[\x20-\x7e]+$/.test(c.text) && /\b(the|you|what|is)\b/i.test(c.text)).length).toBeGreaterThanOrEqual(8); // English
  });

  it("keeps every message to send inside the phrasing, word for word", () => {
    for (const c of cases.filter((x) => x.args?.text !== undefined)) expect(c.text, c.text).toContain(c.args!.text);
  });

  it("uses no real names: invented classes only", () => {
    for (const c of cases) for (const cls of c.text.match(/\b[A-Za-z]\d\.\d+\b/g) ?? []) expect(cls).toMatch(/^[Bb][12]\.\d$/);
  });
});
