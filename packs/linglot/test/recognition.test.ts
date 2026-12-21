import { describe, expect, it } from "vitest";
import { zClassId } from "../src/class-id.js";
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
    expect(recognizeGroup("IELTS- NGỌC ÁNH 1-1", cfg).kind).toBe("one_to_one");
    expect(recognizeGroup("XÂY ZALO LÀM VIÊC".normalize("NFD"), cfg).kind).toBe("control");
    expect(recognizeGroup("Linglot - Thu nghiem", cfg).kind).toBe("test");
    expect(recognizeGroup("Testing ground", cfg).kind).toBe("test");
    expect(recognizeGroup("gv linglot online", cfg).kind).toBe("staff");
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
  });
});
