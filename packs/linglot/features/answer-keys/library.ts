import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { z } from "zod";
import { biMessage, defineAction, type ActionResult } from "@linglot/core";
import { byOf, needCtx } from "../../src/common.js";
import { zSaidClass } from "../../src/class-id.js";
import { staffTool } from "../../src/coping.js";
import { FEATURE_ID } from "./engine.js";

/**
 * The centre's books as people see them: which ones there are, and which class works from which. A book comes in only by hand
 * (`src/domain/prepared-book.ts`); marking opens the page a student's answers belong to instead of asking for a photo of it.
 */
const PEOPLE = ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)", "role:staff"] as const;

const listAction = staffTool(defineAction({
  id: "book.list",
  feature: FEATURE_ID,
  description: {
    vi: "Xem {{me}} đang có những quyển sách nào của trung tâm để chấm bài, và lớp nào dùng sách nào. Sách mới hay cả quyển đáp án thì {{me}} không nhận: họ gửi cho Trí, Trí chuẩn bị xong là {{me}} có.",
    en: "Which of the centre's books I have for marking, and which class uses which. I do not take a new book or a whole answer book: they go to Trí, and I have them once Trí has prepared them.",
  },
  examples: [{ vi: "em đang có sách nào rồi", en: "which books do you have" }, { vi: "sách mới của lớp B1.7 thì gửi cho ai", en: "who do I send the new book of B1.7 to" }],
  readOnly: true,
  reach: "read",
  args: z.object({}),
  permission: [...PEOPLE],
  idempotencyKey: () => randomUUID(),
  run(actx): Promise<ActionResult> {
    const { library: lib, books, classes } = needCtx(actx).pack;
    const ready = lib.ready().map((b) => `${b.title} (${lib.pageCount(b.id)} trang)`);
    // Said class by class: from two lists of names he once asked a teacher for the book he had.
    const need = (bookId: string | undefined): string =>
      bookId === undefined ? "chưa biết dùng sách nào" : lib.ready(bookId).length > 0 ? `${bookId}: em có rồi, không cần ai gửi` : `${bookId}: em chưa có, gửi cho Trí`;
    const have = ready.length === 0 ? { vi: "{{Me}} chưa có quyển nào ạ.", en: "I have no book yet." } : { vi: `{{Me}} đang có: ${ready.join(", ")}.`, en: `I have: ${ready.join(", ")}.` };
    return Promise.resolve({
      ...biMessage({ vi: `${have.vi} Sách mới thì {{you}} gửi cho Trí, chuẩn bị xong là {{me}} có.`, en: `${have.en} A new book goes to Trí; I have it once it is prepared.` }),
      data: { ok: true, ready, classes: Object.fromEntries(classes.list({ status: "active" }).map((c) => [c.id, need(books.of(c.id))])), newBooks: "gửi cho Trí, em không nhận" },
    });
  },
}));

// --- the dashboard's page of books ---------------------------------------------------------------------------------------------------

const MANAGEMENT = ["role:bql", "role:admin"] as const;
const nonce = z.string().min(1).max(64);

const renameAction = defineAction({
  id: "book.rename",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ id: z.uuid(), title: z.string().trim().min(1).max(120), nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a): Promise<ActionResult> {
    const { library } = needCtx(actx).pack;
    if (library.get(a.id) === undefined) return Promise.resolve({ data: { ok: false } });
    library.rename(a.id, a.title);
    return Promise.resolve({ data: { ok: true } });
  },
});

/** One class's book, picked on the page; empty: that of its level. */
const assignAction = defineAction({
  id: "book.assign",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ classId: zSaidClass, bookId: z.string().trim().max(120), nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a): Promise<ActionResult> {
    const { books } = needCtx(actx).pack;
    if (a.bookId === "") books.clear(a.classId);
    else books.set(a.classId, a.bookId, byOf(actx.requester));
    return Promise.resolve({ data: { ok: true } });
  },
});

const removeAction = defineAction({
  id: "book.remove",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ id: z.uuid(), nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a): Promise<ActionResult> {
    const lib = needCtx(actx).pack.library;
    if (lib.get(a.id) === undefined) return { data: { ok: false } };
    lib.remove(a.id);
    await rm(lib.folderOf(a.id), { recursive: true, force: true }).catch(() => undefined);
    return { data: { ok: true } };
  },
});

export const libraryActions = [listAction, renameAction, assignAction, removeAction];
