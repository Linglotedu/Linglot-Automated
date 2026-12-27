import { afterEach, describe, expect, it } from "vitest";
import { BOOK, CLASS, GV, markingBot, TEACHERS, type Marking } from "../../test/fixtures/marking-bot.js";

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
});

describe("the book library", () => {
  it("says which books he has, which class uses which, and that a new one goes to Trí", async () => {
    w = await markingBot({ modes: { "answer-keys": "shadow" }, noKey: true });
    const { t, ctx } = w;
    ctx.pack.classes.ensure("C1.2", "test");
    ctx.pack.classes.ensure("IE8", "test");
    const ask = () => t.bot.services.commands.run({ action: "book.list", args: {}, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "test" });
    expect((await ask()).messageVi).toMatch(/chưa có quyển nào.*gửi cho Trí/u);
    ctx.pack.library.put(ctx.pack.library.idFor(BOOK, "Workbook Prepare 5"), { bookId: BOOK, title: "Workbook Prepare 5", by: "library", sheets: [{ pages: [24] }, { pages: [25] }] });
    const said = await ask();
    expect(said.messageVi).toMatch(/Workbook Prepare 5 \(2 trang\).*gửi cho Trí/u);
    expect(said.result?.data).toMatchObject({ classes: { [CLASS]: `${BOOK}: em có rồi, không cần ai gửi`, "C1.2": "Prepare 8: em chưa có, gửi cho Trí", IE8: "chưa biết dùng sách nào" } });
  });
});
