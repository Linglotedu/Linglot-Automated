import { describe, expect, it } from "vitest";
import { z } from "zod";
import { aiTools, askedOf, FIND_ACTION, foundTools, guidesFor, OPEN_SKILL, openSkill, resultsStep, skillsOf, toolsFor, type SkillSet } from "./agent.js";
import type { Tool } from "./tools.js";

const tool = (id: string, vi: string, over: Partial<Tool["info"]> = {}): Tool => ({ info: { id, args: z.object({ classId: z.string() }), description: { vi, en: id }, ...over }, summary: { id, feature: "f" }, where: "run" });
const record = tool("class.open", "hồ sơ một lớp", { readOnly: true, noConfirm: true, opens: () => [] });
const many = [
  record, tool("pages.mark", "chấm bài trong ảnh"), tool("class.message", "gửi một tin nhắn vào nhóm chính của lớp"),
  ...Array.from({ length: 30 }, (_, k) => tool(`other.${k}`, `việc khác số ${k} về báo cáo tháng`)),
];

describe("which tools he is handed", () => {
  it("always has the records, and of the rest only what fits the talk", () => {
    const shown = toolsFor(many, ["chấm giúp cô bài này", ""]).map((t) => t.info.id);
    expect(shown[0]).toBe("class.open");
    expect(shown).toContain("pages.mark");
    expect(shown.length).toBeLessThanOrEqual(13);
  });

  it("with parts: returns only the static fixed list in stable order (for prompt caching), and opens the rest one part at a time", () => {
    const set: SkillSet = { always: ["class.open"], skills: [{ id: "marking", what: "chấm bài", guide: "Chấm theo sách.", tools: ["pages.mark"] }, { id: "none", what: "không ai dùng được", tools: ["zz.zz"] }] };
    const shown = toolsFor(many, ["gửi tin nhắn vào nhóm", ""], set);
    expect(shown.map((t) => t.info.id)).toEqual(["class.open"]);
    // What takes the answer to something he wrote here stands behind the fixed ones, once.
    expect(toolsFor(many, ["", ""], set, ["pages.mark", "class.open", "zz.zz"]).map((t) => t.info.id)).toEqual(["class.open", "pages.mark"]);
    const [open] = aiTools(shown, { all: many.length, maySilent: false, offered: false, skills: skillsOf(many, set) });
    expect(open!.name).toBe(OPEN_SKILL);
    expect(JSON.stringify(open!.parameters)).not.toContain("none");
    const got = openSkill(many, set, "marking");
    expect(got.found.map((t) => t.info.id)).toEqual(["pages.mark"]);
    expect(got.text).toContain("Chấm theo sách.");
    expect(guidesFor(got.found, set)).toEqual(["Chấm theo sách."]);
    expect(openSkill(many, set, "nope").found).toEqual([]);
  });

  it("finds any other one by saying what is needed, typed without accents too", () => {
    expect(foundTools(many, "nhan tin vao nhom chinh").found[0]!.info.id).toBe("class.message");
    expect(foundTools(many, "zzz").found).toEqual([]);
  });

  it("asks for his question with a change, and takes it out of the arguments", () => {
    const [read, change, find] = aiTools([record, many[2]!], { all: many.length, maySilent: false, offered: false });
    expect(JSON.stringify(read!.parameters)).not.toContain('"ask"');
    expect(change!.parameters.required).toEqual(["classId", "ask"]);
    expect(find!.name).toBe(FIND_ACTION);
    expect(askedOf({ id: "1", name: "class.message", args: { classId: "C1.3", ask: "Em gửi nhé?" } })).toEqual({ id: "1", action: "class.message", args: { classId: "C1.3" }, ask: "Em gửi nhé?" });
  });

  it("answers every call, also one that was put off", () => {
    const step = resultsStep([{ id: "1", name: "a", args: {} }, { id: "2", name: "b", args: {} }], new Map([["1", "x"]]));
    expect(step).toMatchObject({ kind: "results", results: [{ id: "1", text: "x" }, { id: "2" }] });
  });
});
