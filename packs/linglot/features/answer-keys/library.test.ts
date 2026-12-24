import { afterEach, describe, expect, it } from "vitest";
import type { AiInput } from "@linglot/core";
import { BOOK, CLASS, GV, markingBot, TEACHERS, type Marking } from "../../test/fixtures/marking-bot.js";
import { askMissing, fromBooks, onMissing } from "./ask.js";
import type { Ctx } from "./engine.js";

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
});

const isCopy = (i: AiInput): boolean => (i.system ?? "").includes("copy the printed answers");

describe("the book library", () => {
  it("copies the key of a page from the kept book instead of asking the teachers, and asks when no book prints it", async () => {
    w = await markingBot({ modes: { "answer-keys": "auto" }, noKey: true });
    const { t } = w;
    const ctx = t.bot.services.plugins.ctxOf("answer-keys") as unknown as Ctx;
    const lib = ctx.pack.library;
    lib.put(lib.idFor(BOOK, "Workbook Prepare 5"), { bookId: BOOK, title: "Workbook Prepare 5", by: GV, sheets: [{ pages: [24], unit: "4" }, { pages: [25], unit: "5" }, { pages: [90], answers: "workbook", answerUnits: ["4"] }] });
    t.ai.reply(isCopy, { exercises: [{ exercise: "1", items: [{ item: "1", answers: ["went"] }] }] });
    for (const page of [24, 25]) onMissing(ctx, { classId: CLASS, bookId: BOOK, page });
    askMissing(ctx, await fromBooks(ctx));
    await t.flush();
    expect(ctx.pack.keys.forPage(BOOK, 24)?.items).toEqual([{ exercise: "1", item: "1", answers: ["went"] }]);
    const asked = t.channel.sent.filter((m) => m.threadId === TEACHERS).map((m) => m.text ?? "");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("25");
    expect(asked[0]).not.toContain("24");
  }, 60_000);

  it("says which books he has, and that a new one goes to Trí", async () => {
    w = await markingBot({ modes: { "answer-keys": "shadow" }, noKey: true });
    const { t, ctx } = w;
    const ask = async (): Promise<string> => (await t.bot.services.commands.run({ action: "book.list", args: {}, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "test" })).messageVi ?? "";
    expect(await ask()).toMatch(/chưa có quyển nào.*gửi cho Trí/u);
    ctx.pack.library.put(ctx.pack.library.idFor(BOOK, "Workbook Prepare 5"), { bookId: BOOK, title: "Workbook Prepare 5", by: "library", sheets: [{ pages: [24] }, { pages: [25] }] });
    expect(await ask()).toMatch(/Workbook Prepare 5 \(2 trang\).*gửi cho Trí/u);
  });
});
