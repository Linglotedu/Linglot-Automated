import { describe, expect, it } from "vitest";
import { normalClassId, zClassId } from "../src/class-id.js";
import { recognizeGroup, type RecognitionConfig } from "../src/recognition.js";

const cfg: RecognitionConfig = { control: ["XÂY ZALO LÀM VIỆC"], test: ["Linglot – Thử nghiệm", "Testing ground"], staff: ["GV LINGLOT ONLINE"] };

describe("recognizeGroup", () => {
  it("reads main groups, with the class code in any case", () => {
    expect(recognizeGroup("B1.10 NHÓM CHÍNH", cfg)).toMatchObject({ kind: "main", classId: "B1.10" });
    expect(recognizeGroup("IE9- NHÓM CHÍNH- Linglot", cfg)).toMatchObject({ kind: "main", classId: "IE9" });
    expect(recognizeGroup("b1.10 nhóm chính", cfg)).toMatchObject({ kind: "main", classId: "B1.10" });
    expect(recognizeGroup("ie9 nhom chinh", cfg)).toMatchObject({ kind: "main", classId: "IE9" });
  });

  it("reads private groups and keeps the student's name as written", () => {
    expect(recognizeGroup("B2.2. Minh Hiền", cfg)).toMatchObject({ kind: "private", classId: "B2.2", studentName: "Minh Hiền" });
    expect(recognizeGroup("B2.2 - Na Uy", cfg)).toMatchObject({ kind: "private", classId: "B2.2", studentName: "Na Uy" });
    expect(recognizeGroup("IE9 Bảo An", cfg)).toMatchObject({ kind: "private", classId: "IE9", studentName: "Bảo An" });
  });

  it("does not read B1.1 out of B1.10, and needs a separator before a student's name", () => {
    expect(recognizeGroup("B1.10. Bảo An", cfg)).toMatchObject({ classId: "B1.10", studentName: "Bảo An" });
    expect(recognizeGroup("B2.2Minh", cfg).kind).toBe("unknown");
  });

  it("reads one-to-one, control, test and staff groups, in NFD too", () => {
    expect(recognizeGroup("IELTS- BẢO CHÂU 1-1", cfg).kind).toBe("one_to_one");
    expect(recognizeGroup("XÂY ZALO LÀM VIÊC".normalize("NFD"), cfg).kind).toBe("control");
    expect(recognizeGroup("Linglot - Thu nghiem", cfg).kind).toBe("test");
    expect(recognizeGroup("Testing ground", cfg).kind).toBe("test");
    expect(recognizeGroup("gv linglot online", cfg).kind).toBe("staff");
  });

  it("finds the learner of a 1-1 group, and calls the class by the same name however it is said", () => {
    for (const name of ["IELTS- MINH ANH 1-1", "GV- MINH ANH 1-1", "GV Minh Anh 1-1", "Minh Anh 1 - 1", "B2 Minh Anh 1-1"]) {
      expect(recognizeGroup(name, cfg).learnerName?.toLowerCase(), name).toBe("minh anh");
    }
    for (const said of ["Minh Anh 1-1", "IELTS- MINH ANH 1-1", "lớp kèm 1-1 Minh Anh", "lớp kèm 1-1 của bạn Minh Anh", "minh anh 1:1", "Minh Anh 1 kèm 1", "GV Minh Anh 1-1"]) {
      expect(normalClassId(said), said).toBe("Minh Anh 1-1");
    }
    expect(normalClassId("lớp 1-1")).toBe("1-1");
    // "1:1" in a group's own name says nothing: a group of flyers may be called so.
    expect(recognizeGroup("Flyers 1:1 online", cfg).kind).toBe("unknown");
  });

  it("reads a class's teacher group, and never takes the centre-wide one for it", () => {
    expect(recognizeGroup("GV B2.11", cfg)).toMatchObject({ kind: "teachers", classId: "B2.11" });
    expect(recognizeGroup("gv b1.9", cfg)).toMatchObject({ kind: "teachers", classId: "B1.9" });
    expect(recognizeGroup("B1.9 GV", cfg)).toMatchObject({ kind: "teachers", classId: "B1.9" });
    const all = recognizeGroup("GV LINGLOT ONLINE", cfg);
    expect(all.kind).toBe("staff");
    expect(all.classId).toBeUndefined();
  });

  it("returns unknown for anything else, with the reason", () => {
    expect(recognizeGroup("Nhóm bạn bè", cfg)).toMatchObject({ kind: "unknown", confidence: 0 });
    expect(recognizeGroup("B2.2", cfg).kind).toBe("unknown");
  });

  it("accepts only valid class codes", () => {
    expect(zClassId.safeParse("B1.10").success).toBe(true);
    expect(zClassId.safeParse("IE9").success).toBe(true);
    expect(zClassId.safeParse("b1.10").success).toBe(false);
    expect(zClassId.safeParse("D1.1").success).toBe(false);
    expect(zClassId.safeParse("Minh Anh 1-1").success).toBe(true);
    for (const no of ["Minh Anh", "1-1", "Minh Anh 1:1", "Minh Anh, lớp 1-1"]) expect(zClassId.safeParse(no).success, no).toBe(false);
  });
});
