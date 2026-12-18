import { describe, expect, it } from "vitest";
import { editDistance, residueForm, residueText, similarity } from "./fuzzy.js";
import { RuleIntentResolver, type RuleIntent } from "./intent.js";
import type { ActionSummary } from "./types.js";

describe("typing residue and typos", () => {
  it("removes Telex and VNI residue: a tone letter or digit left in the word, Telex vowel marks, doubled letters", () => {
    expect(residueForm("trangj thais")).toBe("trang thai");
    expect(residueForm("tra5ng tha1i")).toBe("trang thai");
    expect(residueForm("ddax guwir gif hoom nay")).toBe("da gui gi hom nay");
    expect(residueForm("Trạng   thái!!")).toBe("trang thai");
  });

  it("keeps a class code and the punctuation a pattern needs", () => {
    expect(residueText("đã gửi gì lớp B1.7?")).toBe("da gui gi lop b1.7?");
    expect(residueText("guwir cacs nhoms thuwr nghieemj: Mai")).toBe("gui cac nhom thu nghiem: mai");
  });

  it("counts a swapped pair of letters as one edit", () => {
    expect(editDistance("status", "staus")).toBe(1);
    expect(editDistance("thai", "thia")).toBe(1);
  });

  it("scores missing diacritics, residue, swapped words and English typos as close", () => {
    expect(similarity("trang thai", "trạng thái")).toBe(1);
    expect(similarity("trangj thais", "trang thai")).toBe(1);
    expect(similarity("thái trạng", "trang thai")).toBe(1);
    expect(similarity("staus", "status")).toBeGreaterThanOrEqual(0.8);
    expect(similarity("tinh hinh", "tinh hinh bot")).toBeLessThan(0.8);
    expect(similarity("tinh hinh", "tinh hinh bot")).toBeGreaterThanOrEqual(0.6);
    expect(similarity("hôm nay trời đẹp quá", "nhom chua khop")).toBeLessThan(0.6);
    expect(similarity("đúng rồi", "huong dan")).toBeLessThan(0.6);
  });
});

const intents: RuleIntent[] = [
  {
    action: "a/status", feature: "a", patterns: [/^status$|^trang thai$/], args: () => ({ via: "pattern" }),
    label: { vi: "Trạng thái", en: "Status" }, example: { vi: "trạng thái", en: "status" }, triggers: ["trang thai", "status"], guess: () => ({ via: "guess" }),
  },
  {
    action: "a/broadcast", feature: "a", patterns: [/^gui (cac )?nhom (.+?):\s*([\s\S]+)$/], args: (m) => ({ text: m[3] }),
    label: { vi: "Gửi thông báo", en: "Send to groups" }, example: { vi: "gửi các nhóm B1.7: <nội dung>", en: "send to groups B1.7: <message>" }, triggers: ["gui cac nhom", "send to groups"],
  },
  {
    action: "a/cancel", feature: "a", patterns: [/^huy tin giu$/], args: () => ({}),
    label: { vi: "Hủy tin giữ", en: "Cancel held" }, triggers: ["huy tin giu", "cancel held"],
    // It has a guess, but its action is not noConfirm (see `allowed`), so the guess never runs.
    guess: () => ({}),
  },
  { action: "a/sync", feature: "a", patterns: [/^dong bo nhom$/], args: () => ({}), label: { vi: "Đồng bộ nhóm", en: "Sync groups" }, triggers: ["dong bo nhom", "sync groups"] },
];
const allowed: ActionSummary[] = [
  { id: "a/status", feature: "a", noConfirm: true },
  { id: "a/broadcast", feature: "a", noConfirm: true },
  // cancel changes something: no noConfirm, so its guess never runs
  { id: "a/cancel", feature: "a" },
  { id: "a/sync", feature: "a" },
];

describe("RuleIntentResolver guesses", () => {
  const r = new RuleIntentResolver(intents);
  const resolve = (text: string) => r.resolve({ text, allowed });

  it("runs a confident guess only for a read-only noConfirm command with a guess", async () => {
    expect(await resolve("trangj thais")).toMatchObject({ action: "a/status", args: { via: "pattern" }, confidence: 1 });
    expect(await resolve("staus")).toMatchObject({ action: "a/status", args: { via: "guess" } });
    expect(await resolve("huy tin giuu")).toBeNull();
    expect(r.suggest({ text: "huy tin giuu", allowed })[0]).toMatchObject({ action: "a/cancel", score: 1, runnable: false });
  });

  it("never runs a command with side effects on a guess, and never alters its payload: it only suggests the exact command", async () => {
    expect(await resolve("guwir cacs nhoms B1.7: Mai nghỉ")).toBeNull();
    const [top] = r.suggest({ text: "guwir cacs nhoms B1.7: Mai nghỉ", allowed });
    expect(top).toEqual({ action: "a/broadcast", label: intents[1]!.label, example: intents[1]!.example, score: 0.95, runnable: false });
  });

  it("leaves an unsure match to a suggestion, and a tie between two commands unresolved", async () => {
    expect(await resolve("trang")).toBeNull();
    const tie = r.suggest({ text: "send group", allowed });
    expect(tie.slice(0, 2).map((s) => s.action).sort()).toEqual(["a/broadcast", "a/sync"]);
    expect(Math.abs((tie[0]?.score ?? 0) - (tie[1]?.score ?? 0))).toBeLessThan(0.06);
  });

  it("follows the thresholds it is given, and offers only commands the person may attempt", async () => {
    const strict = new RuleIntentResolver(intents, () => ({ confident: 0.9, suggest: 0.6 }));
    expect(await strict.resolve({ text: "staus", allowed })).toBeNull();
    expect(r.suggest({ text: "trang thai", allowed: allowed.filter((a) => a.id !== "a/status") }).map((s) => s.action)).not.toContain("a/status");
  });
});
