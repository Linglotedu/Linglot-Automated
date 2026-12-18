import { describe, expect, it } from "vitest";
import { parseDanhSach } from "../../src/roster/danh-sach.js";

const names = ["Nguyễn Na Uy", "Phạm Minh Hiền", "Lê Bảo An", "Vũ Minh Trí", "Trần Mai Anh", "Đỗ Gia Huy", "Hoàng Tú Anh", "Bùi Khánh Linh", "Đặng Quốc Bảo", "Lý Thanh Tâm", "Ngô Hải Đăng"];

const sample: string[][] = [
  ["DANH SÁCH LỚP B2.2"],
  [],
  ["STT", "Họ tên", "Ngày sinh", "Phụ huynh"],
  ...names.slice(0, 5).map((n, i) => [String(i + 1), n, "", ""]),
  ["", "Vào từ 8/10", "", ""],
  ...names.slice(5).map((n, i) => [String(i + 6), n, "", ""]),
  [],
  ["", "12"],
  [],
  [],
  ["", "Ghi chú sau hai dòng trống"],
];

describe("parseDanhSach", () => {
  it("reads the Họ tên column below its header, skipping joining notes and numbers", () => {
    const out = parseDanhSach(sample);
    expect(out).toHaveLength(11);
    expect(out.map((r) => r.name)).toEqual(names);
  });

  it("gives 1-based sheet rows", () => {
    const out = parseDanhSach(sample);
    expect(out[0]).toEqual({ name: "Nguyễn Na Uy", row: 4 });
    expect(out[5]).toEqual({ name: "Đỗ Gia Huy", row: 10 });
  });

  it("stops after two empty rows in a row, and not after one", () => {
    const rows = [["Họ và tên"], ["A B"], [""], ["C D"], [""], [""], ["E F"]];
    expect(parseDanhSach(rows).map((r) => r.name)).toEqual(["A B", "C D"]);
  });

  it("finds the header by folded text and returns nothing without one", () => {
    expect(parseDanhSach([["x", "HỌ  TÊN".normalize("NFD")], ["", "Na Uy"]])).toEqual([{ name: "Na Uy", row: 2 }]);
    expect(parseDanhSach([["STT", "Tên"], ["1", "Na Uy"]])).toEqual([]);
  });
});
