import { describe, expect, it } from "vitest";
import { inferMemberRole } from "../src/member-roles.js";

const STUDENT = "Minh Hiền";

describe("inferMemberRole", () => {
  it("takes a display name equal to the student's as the student (0.8)", () => {
    expect(inferMemberRole({ name: "Minh Hiền", messages: [] }, STUDENT)).toMatchObject({ role: "hs", confidence: 0.8 });
  });

  it("adds 0.1 when the student sends homework photos", () => {
    const r = inferMemberRole({ name: "minh hiền", messages: [], homeworkPhotos: 2 }, STUDENT);
    expect(r.role).toBe("hs");
    expect(r.confidence).toBeCloseTo(0.9);
  });

  it("takes third-person talk about the child as a parent (0.75)", () => {
    expect(inferMemberRole({ name: "Lan", messages: ["Cô ơi hôm nay cháu ốm, xin nghỉ ạ"] }, STUDENT)).toMatchObject({ role: "ph", confidence: 0.75 });
    expect(inferMemberRole({ name: "Lan", messages: ["Mẹ Lan gửi cô bài của bé"] }, STUDENT).role).toBe("ph");
    expect(inferMemberRole({ name: "Nam", messages: ["Con nhà em quên sách ạ"] }, STUDENT).role).toBe("ph");
  });

  it("does not read a child's own 'con' as a parent", () => {
    const r = inferMemberRole({ name: "Hà", messages: ["Con chào cô ạ", "Cô ơi con nộp bài rồi ạ"] }, STUDENT);
    expect(r.role).toBe("hs");
    expect(r.confidence).toBe(0.7);
  });

  it("does not take 'em' alone as a child, nor 'ba' (three) as a parent", () => {
    expect(inferMemberRole({ name: "Hà", messages: ["Em chào cô ạ", "Cô ơi em nộp bài rồi ạ"] }, STUDENT).role).toBe("unknown");
    expect(inferMemberRole({ name: "Hà", messages: ["Cô cho ba bạn nghỉ nhé"] }, STUDENT).role).toBe("unknown");
    expect(inferMemberRole({ name: "Nam", messages: ["Ba của bé đón lúc 5 giờ ạ"] }, STUDENT).role).toBe("ph");
  });

  it("stays unknown below 0.7, and with no text and a different name", () => {
    expect(inferMemberRole({ name: "Hà", messages: ["Con chào cô ạ"] }, STUDENT).role).toBe("unknown");
    expect(inferMemberRole({ name: "Hà", messages: [] }, STUDENT)).toMatchObject({ role: "unknown" });
  });

  it("stays unknown when the evidence conflicts", () => {
    const r = inferMemberRole({ name: "Minh Hiền", messages: ["Cháu xin nghỉ ạ"] }, STUDENT);
    expect(r.role).toBe("unknown");
  });

  it("reads the centre's naming: “Me <học sinh> - <mẹ>” is a parent; a staff-like name is never a family member", () => {
    expect(inferMemberRole({ name: "Me Minh Hiền - Lan", messages: [] }, STUDENT).role).toBe("ph");
    expect(inferMemberRole({ name: "Gv - Minh Hiền", messages: [], homeworkPhotos: 3 }, STUDENT).role).toBe("unknown");
  });
});
