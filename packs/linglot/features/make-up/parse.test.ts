import { describe, expect, it } from "vitest";
import { BACK, COUNT_ONLY, DECLINE, DONE, match, ORDER } from "./parse.js";

describe("words about make-up lessons", () => {
  it.each([
    ["kèm 1 buổi", { count: 1 }],
    ["duyệt kèm bù 2 buổi cho Khôi lớp B1.9 nhé", { count: 2, name: "Khôi", classId: "B1.9" }],
    ["Khôi kèm 1 buổi em nhé", { count: 1, name: "Khôi" }],
    ["bạn Minh Khôi lớp B1.9 kèm bù 1 buổi", { count: 1, name: "Minh Khôi", classId: "B1.9" }],
    ["kèm bù cho Khôi 1 buổi", { count: 1, name: "Khôi" }],
  ])("order: %s", (t, want) => expect(match(ORDER, t)).toEqual(want));

  it("a refusal, and a number by itself", () => {
    expect(match(DECLINE, "Khôi không kèm")).toEqual({ name: "Khôi" });
    expect(match(DECLINE, "không cần kèm Khôi đâu")).toEqual({ name: "Khôi" });
    expect(match(COUNT_ONLY, "1 buổi em nhé")).toEqual({ count: 1 });
    expect(match(COUNT_ONLY, "còn 1 buổi nữa là thi")).toBeUndefined();
  });

  it.each([
    ["đã kèm buổi 12", { n: 12 }],
    ["cô kèm Khôi buổi 12 rồi", { n: 12, name: "Khôi" }],
    ["Khôi đã kèm xong buổi 12 ạ", { n: 12, name: "Khôi" }],
    ["đã kèm Khôi", { name: "Khôi" }],
    ["kèm bù xong rồi em", {}],
    ["đã kèm đủ rồi ạ", { all: true }],
    ["đã kèm 2 buổi cho Khôi", { count: 2, name: "Khôi" }],
  ])("given: %s", (t, want) => expect(match(DONE, t)).toEqual(want));

  it.each(["mai cô kèm Khôi nhé", "chưa kèm buổi 12", "Khôi kèm 1 buổi", "đã gửi báo cáo"])("not given yet: %s", (t) => expect(match(DONE, t)).toBeUndefined());

  it("back in class", () => {
    expect(match(BACK, "Hân đi học lại rồi em")).toEqual({ name: "Hân" });
    expect(match(BACK, "bạn đi học rồi ạ")).toEqual({});
    expect(match(BACK, "rồi em, đi học lại rồi")).toEqual({});
    expect(match(BACK, "chưa đi học lại em ạ")).toBeUndefined();
  });
});
