import { existsSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import type { AiInput } from "@linglot/core";
import { samplePdf } from "../../src/media/pages.js";
import { BOOK, CLASS, GV, markingBot, TEACHERS, type Marking } from "../../test/fixtures/marking-bot.js";
import { libraryTick } from "./library.js";
import type { Ctx } from "./engine.js";

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
});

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
    t.ai.reply(isNumbers, { pages: [{ image: 1, numbers: [] }, { image: 2, numbers: [36] }, { image: 3, numbers: [37] }] });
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
