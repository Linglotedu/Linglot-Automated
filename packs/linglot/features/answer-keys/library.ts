import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { z } from "zod";
import { biMessage, defineAction, type ActionResult } from "@linglot/core";
import { byOf, needCtx } from "../../src/common.js";
import { zSaidClass } from "../../src/class-id.js";
import { staffTool } from "../../src/coping.js";
import { FEATURE_ID, type Ctx } from "./engine.js";

/**
 * The centre's books as people see them: which ones there are, and which class works from which. A book comes in only by hand
 * (`src/domain/prepared-book.ts`); marking opens the page a student's answers belong to instead of asking for a photo of it.
 */
const PEOPLE = ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)", "role:staff"] as const;

const listAction = staffTool(defineAction({
  id: "book.list",
  feature: FEATURE_ID,
  description: {
    vi: "Xem {{me}} đang có những quyển sách nào của trung tâm để chấm bài. Sách mới hay cả quyển đáp án thì {{me}} không nhận: họ gửi cho Trí, Trí chuẩn bị xong là {{me}} có.",
    en: "Which of the centre's books I have for marking. I do not take a new book or a whole answer book: they go to Trí, and I have them once Trí has prepared them.",
  },
  examples: [{ vi: "em đang có sách nào rồi", en: "which books do you have" }, { vi: "sách mới của lớp B1.7 thì gửi cho ai", en: "who do I send the new book of B1.7 to" }],
  readOnly: true,
  reach: "read",
  args: z.object({}),
  permission: [...PEOPLE],
  idempotencyKey: () => randomUUID(),
  run(actx): Promise<ActionResult> {
    const lib = needCtx(actx).pack.library;
    const ready = lib.ready().map((b) => `${b.title} (${lib.pageCount(b.id)} trang)`);
    const have = ready.length === 0 ? { vi: "{{Me}} chưa có quyển nào ạ.", en: "I have no book yet." } : { vi: `{{Me}} đang có: ${ready.join(", ")}.`, en: `I have: ${ready.join(", ")}.` };
    return Promise.resolve({
      ...biMessage({ vi: `${have.vi} Sách mới thì {{you}} gửi cho Trí, chuẩn bị xong là {{me}} có.`, en: `${have.en} A new book goes to Trí; I have it once it is prepared.` }),
      data: { ok: true, ready, newBooks: "gửi cho Trí, em không nhận" },
    });
  },
}));

// --- the dashboard's page of books ---------------------------------------------------------------------------------------------------

const MANAGEMENT = ["role:bql", "role:admin"] as const;
const nonce = z.string().min(1).max(64);
const title = z.string().trim().min(1).max(120);
const classIds = z.array(zSaidClass).max(100);

/** The ticked classes work from this book; one that did and is not ticked any more has none. */
function setClasses(ctx: Ctx, bookId: string, wanted: readonly string[], by: string): void {
  const { books } = ctx.pack;
  for (const { id } of ctx.db.prepare("SELECT id FROM p_linglot_classes").all() as { id: string }[]) {
    if (wanted.includes(id)) {
      if (books.of(id) !== bookId) books.set(id, bookId, by);
    } else if (books.of(id) === bookId) books.clear(id);
  }
}

const changeAction = defineAction({
  id: "book.change",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ id: z.uuid(), title, classIds, nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const book = ctx.pack.library.get(a.id);
    if (book === undefined) return Promise.resolve({ data: { ok: false } });
    ctx.pack.library.rename(a.id, a.title);
    setClasses(ctx, book.bookId, a.classIds, byOf(actx.requester));
    return Promise.resolve({ data: { ok: true } });
  },
});

/** One class's book, picked on the page; empty: none. False when a setting names another book for the class, which wins. */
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
    return Promise.resolve({ data: { ok: (books.of(a.classId) ?? "") === a.bookId } });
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

export const libraryActions = [listAction, changeAction, assignAction, removeAction];
