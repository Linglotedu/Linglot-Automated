import { describe, expect, it } from "vitest";
import { FakeAi } from "@linglot/testkit";
import type { Note } from "../domain/notes.js";
import { matchNote } from "./notes.js";

const note = (id: number, text: string): Note => ({ id, text, scope: {}, audience: "family", by: "bql-co-ha", createdAt: new Date("2026-12-21T03:00:00Z") });

describe("answers from what the centre said", () => {
  it("offers what a family may hear in the order given; a weak pick or a failing AI is no answer", async () => {
    const tet = note(1, "Khối B2 nghỉ Tết từ 25/1 đến 5/2");
    const all = [tet, note(2, "Trung tâm nghỉ ngày 1/1")];
    const ai = new FakeAi().reply(() => true, { choice: "1", confidence: 0.9 });
    const picked = await matchNote(ai, "Tết các con nghỉ đến bao giờ ạ?", all, "family-qa");
    expect(picked?.id).toBe(tet.id);
    const offered = ai.calls[0]?.input.text ?? "";
    expect(offered).toContain("1. Khối B2 nghỉ Tết");
    expect(offered).toContain("2. Trung tâm nghỉ");

    expect(await matchNote(new FakeAi().reply(() => true, { choice: "1", confidence: 0.6 }), "Tết nghỉ khi nào?", [tet], "family-qa")).toBeUndefined();
    expect(await matchNote(new FakeAi().reply(() => true, { choice: "none", confidence: 0.99 }), "Tết nghỉ khi nào?", [tet], "family-qa")).toBeUndefined();
    expect(await matchNote(new FakeAi().failWith(new Error("down")), "Tết nghỉ khi nào?", [tet], "family-qa")).toBeUndefined();
    // No notes: the AI is not even asked.
    const idle = new FakeAi();
    expect(await matchNote(idle, "Tết nghỉ khi nào?", [], "family-qa")).toBeUndefined();
    expect(idle.calls).toEqual([]);
  });
});
