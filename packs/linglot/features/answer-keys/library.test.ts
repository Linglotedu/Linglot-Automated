import { existsSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import type { AiInput } from "@linglot/core";
import { samplePdf } from "../../src/media/pages.js";
import { BOOK, CLASS, GV, markingBot, TEACHERS, type Marking } from "../../test/fixtures/marking-bot.js";
import { askMissing, fromBooks, onMissing } from "./ask.js";
import { libraryTick } from "./library.js";
import type { Ctx } from "./engine.js";

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
});

const isAbout = (i: AiInput): boolean => (i.system ?? "").includes("what each of these");
const isCopy = (i: AiInput): boolean => (i.system ?? "").includes("copy the printed answers");
const isNumbers = (i: AiInput): boolean => (i.system ?? "").includes("page numbers printed on");

describe("the book library", () => {
  it("keeps a big book sent once, tells when it is read, and a new copy takes its place", async () => {
    w = await markingBot({ modes: { "answer-keys": "shadow" }, noKey: true });
    const { t } = w;
    const ctx = t.bot.services.plugins.ctxOf("answer-keys") as unknown as Ctx;
    const send = async (ref: string): Promise<string> => {
      t.channel.addMedia(ref, samplePdf(3), "application/pdf");
      const out = await t.bot.services.commands.run({
        action: "book.keep", args: { book: "Workbook Prepare 5" }, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "test",
        attachments: [{ kind: "file", refId: ref, url: `https://file.example.test/${ref}`, name: "wb.pdf", size: 80 * 1024 * 1024 }],
      });
      await libraryTick(ctx);
      await t.flush();
      return JSON.stringify(out);
    };
    t.ai.reply(isAbout, { pages: [] }).reply(isNumbers, { pages: [{ image: 1, numbers: [] }, { image: 2, numbers: [36] }, { image: 3, numbers: [37] }] });
    expect(await send("sach-1")).toContain("nhận sách Workbook Prepare 5");
    expect(t.channel.sent.filter((m) => m.threadId === TEACHERS).at(-1)?.text).toContain("3 trang (35–37)");
    const [first] = ctx.pack.library.ready(BOOK);
    expect(ctx.pack.library.pages(BOOK, [36]).map((p) => existsSync(p.path))).toEqual([true]);
    expect(ctx.pack.books.of(CLASS)).toBe(BOOK);

    t.ai.reply(isNumbers, { pages: [{ image: 1, numbers: [35] }, { image: 2, numbers: [36] }, { image: 3, numbers: [37] }] });
    await send("sach-2");
    expect(ctx.pack.library.ready(BOOK)).toHaveLength(1);
    expect(existsSync(ctx.pack.library.folderOf(first?.id ?? ""))).toBe(false);
  }, 60_000);

  it("copies the key of a page from the kept book instead of asking the teachers, and asks when no book prints it", async () => {
    w = await markingBot({ modes: { "answer-keys": "auto" }, noKey: true });
    const { t } = w;
    const ctx = t.bot.services.plugins.ctxOf("answer-keys") as unknown as Ctx;
    const lib = ctx.pack.library;
    const { id } = lib.add({ bookId: BOOK, title: "Workbook Prepare 5", by: GV, threadId: "", file: { kind: "file", refId: "x" } });
    lib.keepSheets(id, 3);
    [24, 25, 90].forEach((n, i) => lib.readNumbers(id, i, [n]));
    lib.finish(id);
    t.ai.reply(isAbout, { pages: [{ image: 1, unit: "4" }, { image: 2, unit: "5" }, { image: 3, unit: null, answers: "workbook", answerUnits: ["4"] }] })
      .reply(isCopy, { exercises: [{ exercise: "1", items: [{ item: "1", answers: ["went"] }] }] });
    for (const page of [24, 25]) onMissing(ctx, { classId: CLASS, bookId: BOOK, page });
    // The book is not looked through yet: nobody is asked.
    expect(await fromBooks(ctx)).toEqual(new Set([`${BOOK}|24`, `${BOOK}|25`]));
    await libraryTick(ctx);
    askMissing(ctx, await fromBooks(ctx));
    await t.flush();
    expect(ctx.pack.keys.forPage(BOOK, 24)?.items).toEqual([{ exercise: "1", item: "1", answers: ["went"] }]);
    const asked = t.channel.sent.filter((m) => m.threadId === TEACHERS).map((m) => m.text ?? "");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("25");
    expect(asked[0]).not.toContain("24");
  }, 60_000);

  it("keeps every book of several sent at once, each by the name of its file", async () => {
    w = await markingBot({ modes: { "answer-keys": "shadow" }, noKey: true });
    const { t } = w;
    const names = ["PREPARE 5 WORKBOOK (1).pdf", "PREPARE 5 STUDENT BOOK.pdf", "PREPARE 5 TEACHER_S BOOK.pdf"];
    const out = await t.bot.services.commands.run({
      action: "book.keep", args: {}, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "test",
      attachments: names.map((name, i) => ({ kind: "file" as const, refId: `b-${i}`, url: `https://file.example.test/b-${i}`, name, size: 80 * 1024 * 1024 })),
    });
    for (const x of ["PREPARE 5 WORKBOOK", "PREPARE 5 STUDENT BOOK", "PREPARE 5 TEACHER'S BOOK"]) expect(out.messageVi).toContain(`nhận sách ${x} rồi`);
    const kept = (out.result?.data as { books: { book: string }[] }).books;
    expect(new Set(kept.map((b) => b.book)).size).toBe(1);
  }, 60_000);
});
