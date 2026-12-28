import { describe, expect, it } from "vitest";
import { readWeek, weekIn } from "./when.js";

/** Monday 28/12/2026, and the Monday after. */
const TODAY = "2026-12-28";
const NEXT = "2027-01-04";

describe("the week somebody names", () => {
  it("in words or by its days, also inside a sentence", () => {
    for (const said of ["tuần trước", "bảng tuần rồi của lớp mình", "tuần vừa qua", "tuần 21/12", "tuần 21-27/12", "tuần từ 21/12 đến 27/12", "cho cô bảng 21/12 - 27/12", "20/12-26/12"]) expect(weekIn(said, TODAY), said).toBe("2026-12-21");
    for (const said of ["tuần này", "tuần mới", "tuần 28/12 - 3/1", "28/12/2026 - 03/01/2027"]) expect(weekIn(said, TODAY), said).toBe(TODAY);
    expect([weekIn("tuần trước nữa", TODAY), weekIn("tuần sau", TODAY)]).toEqual(["2026-12-14", NEXT]);
  });

  it("a day without a year is the nearest one, also in the new year", () => {
    for (const said of ["tuần 28/12", "28/12 - 3/1", "28/12-03/01/2027"]) expect(weekIn(said, NEXT), said).toBe(TODAY);
    expect(readWeek("7/12", NEXT)).toBe("2026-12-07");
  });

  it("other figures are no days of a week", () => {
    for (const said of ["Hà 9/12, An 8/10", "được 8-9/10", "lớp B2. 10", "tuần 15", "bảng để đăng thứ 2", "mỗi tuần một lần"]) expect(weekIn(said, TODAY), said).toBeUndefined();
  });
});
