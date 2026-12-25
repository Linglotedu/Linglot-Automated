import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FeatureCtx } from "@linglot/core";
import { FakeAi } from "@linglot/testkit";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { NoteStore } from "../domain/notes.js";
import type { LinglotServices } from "../services.js";
import { StudentStore } from "../students.js";
import { familyNotes, matchNote } from "./notes.js";

let t: DomainDb;
beforeEach(() => {
  // Monday 21/12/2026 10:00 Vietnam time.
  t = domainDb(new Date("2026-12-21T03:00:00Z"));
});
afterEach(() => t.close());

describe("answers from notes", () => {
  it("offers a family only family notes of its class's scope, never a fee note or an expired one; a weak pick or a failing AI is no answer", async () => {
    const notes = new NoteStore({ db: t.db, clock: t.clock, emit: t.emit });
    const students = new StudentStore(t.db, t.clock);
    students.addMany("B1.7", [{ name: "Lê Bảo Châu", row: 1 }]);
    const ctx = { pack: { notes, students } } as unknown as FeatureCtx<LinglotServices>;
    const tet = notes.add({ text: "Khối B2 nghỉ Tết từ 25/1 đến 5/2", scope: { level: "B2" }, audience: "family", by: "bql-co-ha" });
    const centre = notes.add({ text: "Trung tâm nghỉ ngày 1/1", scope: {}, audience: "family", expiresAt: new Date("2027-01-01T17:00:00Z"), by: "bql-co-ha" });
    // A fee note stored as a family note (an older row, an edit by hand): its words alone keep it from families.
    t.db
      .prepare('INSERT INTO p_linglot_notes (text, class_id, level, audience, expires_at, "by", created_at) VALUES (?, NULL, NULL, \'family\', NULL, ?, ?)')
      .run("Học phí kỳ sau đóng trước 10/1", "bql-co-ha", t.clock.now().toISOString());

    // What names a student is not for the other families.
    notes.add({ text: "bảo châu nghỉ hẳn từ hôm nay", scope: { classId: "B1.7" }, audience: "family", by: "bql-co-ha" });

    const now = t.clock.now();
    expect(familyNotes(ctx, "B2.2", now).map((n) => n.id)).toEqual([tet.id, centre.id]);
    // A B1 family is never offered the B2 note.
    expect(familyNotes(ctx, "B1.7", now).map((n) => n.id)).toEqual([centre.id]);
    // After its end the centre's note is gone.
    expect(familyNotes(ctx, "B1.7", new Date("2027-01-02T00:00:00Z"))).toEqual([]);

    const ai = new FakeAi().reply(() => true, { choice: "1", confidence: 0.9 });
    const picked = await matchNote(ai, "Tết các con nghỉ đến bao giờ ạ?", familyNotes(ctx, "B2.2", now), "family-qa");
    expect(picked?.id).toBe(tet.id);
    const offered = ai.calls[0]?.input.text ?? "";
    expect(offered).toContain("1. Khối B2 nghỉ Tết");
    expect(offered).toContain("2. Trung tâm nghỉ");
    expect(offered).not.toContain("Học phí");

    expect(await matchNote(new FakeAi().reply(() => true, { choice: "1", confidence: 0.6 }), "Tết nghỉ khi nào?", [tet], "family-qa")).toBeUndefined();
    expect(await matchNote(new FakeAi().reply(() => true, { choice: "none", confidence: 0.99 }), "Tết nghỉ khi nào?", [tet], "family-qa")).toBeUndefined();
    expect(await matchNote(new FakeAi().failWith(new Error("down")), "Tết nghỉ khi nào?", [tet], "family-qa")).toBeUndefined();
    // No notes: the AI is not even asked.
    const idle = new FakeAi();
    expect(await matchNote(idle, "Tết nghỉ khi nào?", [], "family-qa")).toBeUndefined();
    expect(idle.calls).toEqual([]);
  });
});
