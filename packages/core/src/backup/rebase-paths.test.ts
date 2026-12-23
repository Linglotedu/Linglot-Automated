import { describe, expect, it } from "vitest";
import { rebasePath } from "./rebase-paths.js";

const WIN = "C:\\Linglot\\data";

describe("rebasePath", () => {
  it("turns a Windows path into a Linux one, alone and inside JSON", () => {
    expect(rebasePath("C:\\Linglot\\data\\media\\zalo\\pages\\a b.png", WIN, "/data")).toBe("/data/media/zalo/pages/a b.png");
    const json = JSON.stringify({ pages: [{ path: "C:\\Linglot\\data\\media\\1.png", note: "x\\y" }, { path: "c:\\linglot\\data\\media\\2.png" }] });
    expect(JSON.parse(rebasePath(json, WIN, "/data"))).toEqual({ pages: [{ path: "/data/media/1.png", note: "x\\y" }, { path: "/data/media/2.png" }] });
  });

  it("goes back to Windows, and leaves everything else alone", () => {
    expect(rebasePath("/data/media/1.png", "/data", WIN)).toBe("C:\\Linglot\\data\\media\\1.png");
    expect(JSON.parse(rebasePath(JSON.stringify(["/data/media/1.png"]), "/data", WIN))).toEqual(["C:\\Linglot\\data\\media\\1.png"]);
    for (const s of ["C:\\Linglot\\database\\x", "xin chào", "/database/x"]) {
      expect(rebasePath(s, WIN, "/data")).toBe(s);
      expect(rebasePath(s, "/data", WIN)).toBe(s);
    }
  });
});
