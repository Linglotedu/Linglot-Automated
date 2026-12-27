import { biMessage, biText, foldVi, type ActionResult, type Bi, type IncomingEvent, type Requester } from "@linglot/core";
import { notDone } from "../../src/coping.js";
import { askedPages, closeAsks } from "./ask.js";
import { bookProblem, classesOf, FEATURE_ID, mayAddKeys, mayKeyBook, modeOf, notYourBook, pickSaid, withTrial, type Ctx } from "./engine.js";

/**
 * "Không có đáp án", "em tự chấm đi": a teacher or the management answers Vinh's question. The pages asked for are written down as
 * having no key; marking then solves them himself (`grading/solve.ts`). A real key that comes later still counts.
 */
export const NO_KEY_ACTION = "key.none";

// On folded text (no diacritics, lower case). "Chưa có" is no answer: the key may still come.
const THIS = String.raw`(?:nay|do|\d{1,4})`;
const NONE = String.raw`(?:(?:(?:bai|trang|phan|cai)\s+${THIS}|co|chi|thay|anh|ben (?:co|chi|thay|anh))\s+)*(?:khong|ko|k|kg|hong)\s+co\s+(?:san\s+)?(?:dap an|key)(?:\s+(?:cho\s+)?(?:trang|bai)\s+${THIS}|\s+(?:dau|nao|het|ca|em|a|oi|nhe|nha))*`;
const YOURSELF = String.raw`(?:(?:em|vinh|thi|vay|nen)\s+)*(?:(?:cu|tu)\s+)+(?:(?:lam|giai)\s+)?(?:(?:roi|va)\s+)?(?:(?:cu|tu)\s+)*cham(?:\s+(?:di|luon|giup|ho|em|a|co|chi|thay|nhe|nha|bai|${THIS}))*`;
const ENGLISH = String.raw`(?:(?:there is|there's|we have|i have)\s+)?no\s+(?:answer\s+)?key(?:\s+for\s+(?:this|page \d{1,4}))?|(?:please\s+)?(?:just\s+)?(?:mark|solve)\s+it\s+yourself|just\s+mark\s+it`;
const ONE = `(?:${NONE}|${YOURSELF}|${ENGLISH})`;
/** The whole message says there is no key, or that Vinh should do without one. */
export const NO_KEY = new RegExp(String.raw`^(?=[\s\S]{0,160}$)(?:(?:da|vang|uh?|em|oi|a)[\s,]+)*${ONE}(?:(?:\s*[,.;]\s*|\s+)${ONE})*[\s.!]*$`, "u");
/** The page named in such a message. */
export const pageIn = (text: string): number | undefined => {
  const m = /(?:trang|page)\s*(\d{1,4})/u.exec(foldVi(text));
  return m ? Number(m[1]) : undefined;
};

type NoKeyArgs = { page?: number | undefined; book?: string | undefined; classId?: string | undefined };

/** The class whose pages are meant: the one named, the teacher group's, else the person's only class still waiting for an answer. */
function classFor(ctx: Ctx, by: string, threadId: string, named: string | undefined): string | undefined {
  if (named !== undefined) return named;
  const g = ctx.directory.group(threadId);
  if (g?.kind === "teachers" && g.confirmed) return g.classId;
  const own = classesOf(ctx, by);
  const all = own.length > 0 ? own : ctx.pack.classes.list({ status: "active" }).map((c) => c.id);
  const open = all.filter((c) => askedPages(ctx, c, { open: true }).length > 0);
  return open.length === 1 ? open[0] : undefined;
}

/** Writes the pages down and says what happens next. Nothing asked and no page named: no words, so the conversation answers. */
export function sayNoKey(ctx: Ctx, r: Requester, a: NoKeyArgs, mode: string): ActionResult {
  const [by, threadId] = r.kind === "person" ? [r.zaloId, r.threadId] : [r.kind, r.kind];
  const classId = classFor(ctx, by, threadId, a.classId);
  const nothing: ActionResult = { data: { ok: false, why: "Chưa có gì được chấm: không có trang sách nào đang chờ đáp án. Họ bảo tự chấm bài của một bạn đã nộp thì gọi grading.here với student, classId và sentByFamily: true để chấm ngay. Đừng hứa sẽ chấm khi chưa gọi." } };
  let bookId: string | undefined;
  let pages: number[];
  if (a.page !== undefined) {
    bookId = a.book === undefined && classId !== undefined ? ctx.pack.books.of(classId) : undefined;
    if (bookId === undefined) {
      const pick = pickSaid(ctx, a.book, by);
      if (!pick.ok) return bookProblem(pick);
      bookId = pick.bookId;
    }
    pages = [a.page];
  } else {
    if (classId === undefined) return nothing;
    bookId = ctx.pack.books.of(classId);
    pages = askedPages(ctx, classId, { open: true });
    if (bookId === undefined || pages.length === 0) return nothing;
  }
  const book = bookId;
  if (!mayKeyBook(ctx, by, book)) return notYourBook(ctx, by, book);
  // `book`: a constant, so that the type holds inside the callbacks.
  const have = pages.filter((p) => ctx.pack.keys.forPage(book, p) !== undefined);
  const none = pages.filter((p) => !have.includes(p));
  if (none.length === 0) {
    return notDone(
      { vi: `Trang ${have.join(", ")} {{me}} có đáp án rồi ạ, {{me}} chấm theo đáp án đó.`, en: `I already have the key of page ${have.join(", ")} and mark with it.` },
      { why: "chưa ghi hay chấm gì: trang này đã có đáp án", need: "họ bảo tự chấm, tự quyết bài của một bạn em đã chấm thì gọi grading.regrade với bạn đó", keep: false },
    );
  }
  const list = none.join(", ");
  const said: Bi = {
    vi: `Dạ vâng, vậy trang ${list} {{me}} tự giải rồi chấm. Câu nào {{me}} chưa chắc thì {{me}} báo thầy cô. Sau này có đáp án, {{you}} cứ gửi, {{me}} chấm lại theo đáp án đó ạ.`,
    en: `All right, I will solve page ${list} myself and mark with that. I tell the teachers which answers I am not sure of. If a key turns up later, send it and I will mark again with it.`,
  };
  if (mode === "shadow") return biMessage(withTrial(said));
  for (const p of none) ctx.pack.solved.sayNone(book, p, by);
  closeAsks(ctx);
  return { ...biMessage(said), data: { ok: true, pages: none } };
}

/** The same words in a teacher group that is being asked, without a tag or a reply: kept for the next minute (`answerNoKey`). */
export function noteNoKey(ctx: Ctx, e: IncomingEvent): void {
  if (modeOf(ctx) === "off" || e.fromSelf === true || e.text === undefined || !mayAddKeys(ctx, e.senderId) || !NO_KEY.test(foldVi(e.text).trim())) return;
  const g = ctx.directory.group(e.threadId);
  if (g?.kind !== "teachers" || !g.confirmed || g.classId === undefined || askedPages(ctx, g.classId, { open: true }).length === 0) return;
  ctx.db.prepare("INSERT OR IGNORE INTO f_answer_keys_no_key (msg_id, thread_id, by, page, at) VALUES (?, ?, ?, ?, ?)").run(e.msgId, e.threadId, e.senderId, pageIn(e.text) ?? null, e.at.toISOString());
}

/** Once a minute: such a message that was not answered as one written to Vinh (the pages are still open) is answered now. */
export async function answerNoKey(ctx: Ctx): Promise<void> {
  const rows = ctx.db.prepare("SELECT msg_id, thread_id, by, page, at FROM f_answer_keys_no_key WHERE done_at IS NULL ORDER BY at").all() as { msg_id: string; thread_id: string; by: string; page: number | null; at: string }[];
  const now = ctx.clock.now();
  for (const r of rows) {
    if (now.getTime() - Date.parse(r.at) < 20_000) continue;
    ctx.db.prepare("UPDATE f_answer_keys_no_key SET done_at = ? WHERE msg_id = ?").run(now.toISOString(), r.msg_id);
    const classId = ctx.directory.group(r.thread_id)?.classId;
    const open = classId === undefined ? [] : askedPages(ctx, classId, { open: true });
    if (r.page === null ? open.length === 0 : !open.includes(r.page)) continue;
    const out = await ctx.pack.run({ action: NO_KEY_ACTION, args: { ...(r.page !== null ? { page: r.page } : {}), nonce: r.msg_id }, requester: { kind: "person", zaloId: r.by, threadId: r.thread_id }, reason: `message ${r.msg_id}` });
    if (out.messageVi === undefined) continue;
    ctx.send({ threadId: r.thread_id, threadKind: "group", ...biText({ vi: out.messageVi, en: out.messageEn ?? out.messageVi }) }, { idempotencyKey: `${FEATURE_ID}:no-key:${r.msg_id}`, priority: 1 });
  }
}
