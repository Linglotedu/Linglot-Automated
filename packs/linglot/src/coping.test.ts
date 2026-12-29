import { describe, expect, it } from "vitest";
import { together } from "./coping.js";

describe("several results as one", () => {
  it("keeps the words, pictures and files of all, says once how to undo it, and is not done when one was not", () => {
    const undo = "\nCần đổi lại thì nhắn em nhé.";
    expect(together([{ messageVi: `An xong.${undo}`, messageEn: "An done.", images: ["a.png"], data: { ok: true } }, { messageVi: `Bình chưa có bài.${undo}`, messageEn: "Bình: nothing yet.", images: ["b.png"], files: ["b.docx"], data: { ok: false } }])).toEqual({
      messageVi: `An xong.\nBình chưa có bài.${undo}`, messageEn: "An done.\nBình: nothing yet.", images: ["a.png", "b.png"], files: ["b.docx"], data: { ok: false },
    });
  });
});
