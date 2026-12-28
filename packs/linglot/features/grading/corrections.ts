import { foldVi, type Bi, type Mode } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { levelOf } from "../../src/domain/classes.js";
import type { GradedPage, Grading, ItemCorrection } from "../../src/domain/gradings.js";
import { formatScore, normalizeLabel, scoreOf } from "../../src/domain/scoring.js";
import { missingFor, sawWeek, type Submission } from "../../src/domain/submissions.js";
import { resolveName } from "../../src/matching.js";
import { AFTER_MARKED, FEATURE_ID, marksOf, openAgain, photosGone, reopen, stillMarking, type Ctx } from "./engine.js";
import { askedToPassOn, markedData, noteReturned, noteSent, sendMarked, takeBackUndelivered, toTeachers } from "./flow.js";
import { learnFrom, solvedKeysOf } from "./solve.js";
import { markingNow, unmarkedHomework, want } from "./unmarked.js";
import { exerciseName, itemsAt, itemsLine, kindName, labelOf, nameOf, weekWords, workOf, type Located } from "./work.js";

/**
 * What a teacher changes on marked work: an item right, wrong or not counted, a score of their own, the comment; holding work to
 * mark by hand; marking it again. Their words are the decision, so the change is made at once and the redrawn pages go to the
 * teacher group with what changed; saying the opposite undoes it. A message with one unclear part changes nothing.
 */

/** How long a reply to a page image binds the command written in it to that page's student. */
const QUOTE_MS = 5 * 60_000;
/** Work older than this is not corrected by name (a reply to its page still binds it). */
const RECENT_MS = 21 * 86_400_000;

/** What to say. `not`: nothing was changed, why, and what is missing. */
/** `again`: the handed-in work he now reads and marks again. */
export type Said = Bi & { not?: { why: string; need?: string; facts?: Record<string, unknown> }; again?: string };
const unclear = (b: Bi, why: string, need: string, facts?: Record<string, unknown>): Said => ({ ...b, not: { why, need, ...(facts ? { facts } : {}) } });

type Op = ({ gradingId: string } & ItemCorrection) | { gradingId: string; kind: "score"; score: number };

/** The person and the thread a request came from. */
export type Who = { by: string; threadId: string };

// --- who and where ------------------------------------------------------------------------------------------------------------

/** A group families read, or one not known: the review commands say nothing there (the GV's own words to a class are not commands). */
export function quietPlace(ctx: Ctx, who: Who): boolean {
  if (who.threadId === who.by) return false;
  const pin = ctx.pack.pinned();
  if (who.threadId === pin.controlGroupId || who.threadId === pin.testGroupId) return false;
  const g = ctx.directory.group(who.threadId);
  return !(g?.kind === "staff" || (g?.kind === "teachers" && g.confirmed));
}

/** The class whose confirmed teacher group this is. */
const groupClass = (ctx: Ctx, threadId: string): string | undefined => {
  const g = ctx.directory.group(threadId);
  return g?.kind === "teachers" && g.confirmed ? g.classId : undefined;
};

const coversClass = (ctx: Ctx, by: string, role: "bql" | "admin" | "gv" | "ta" | "chuyen_mon", classId: string): boolean =>
  ctx.directory.hasRole(by, role, classId) || ctx.directory.rolesOf(by).some((r) => r.role === role && r.classId !== undefined && r.classId === levelOf(classId));

/** The class's GV or TA, or the management (of every class, or of the class or its level). */
export function mayAct(ctx: Ctx, by: string, classId: string): boolean {
  return (["admin", "bql", "gv", "ta"] as const).some((r) => coversClass(ctx, by, r, classId));
}

/** Who may act, and a chuyên môn of the class (read only). */
export const maySee = (ctx: Ctx, by: string, classId: string): boolean => mayAct(ctx, by, classId) || coversClass(ctx, by, "chuyen_mon", classId);

/** The active classes the person may act on (or see). */
export function classesFor(ctx: Ctx, by: string, see = false): string[] {
  return ctx.pack.classes
    .list({ status: "active" })
    .filter((c) => (see ? maySee(ctx, by, c.id) : mayAct(ctx, by, c.id)))
    .map((c) => c.id);
}

const NOT_YOURS = (classId: string): Said => ({
  not: { why: "không phải lớp của người này" },
  vi: `{{Me}} chỉ sửa bài chấm của lớp {{you}} dạy hoặc quản lý; lớp ${classId} thì {{me}} chưa làm theo lời {{you}} được ạ.`,
  en: `I only change graded work of classes you teach or manage, so I cannot do this for ${classId}.`,
});

/** Classes with work marked in the last three weeks. */
function active(ctx: Ctx, classId: string): boolean {
  const since = new Date(ctx.clock.now().getTime() - RECENT_MS).toISOString();
  return ctx.db.prepare("SELECT 1 FROM p_linglot_gradings WHERE class_id = ? AND created_at >= ? LIMIT 1").get(classId, since) !== undefined;
}

/**
 * The class a request is about: the one it names, the class of the page it replies to, or the person's only class with
 * graded work in play (or the only one where every name it gives is a student, or one of two). Else what to ask.
 */
function pickClass(ctx: Ctx, who: Who, o: { named?: string | undefined; bound?: Grading | undefined; names: string[] }): { ok: true; classId: string } | { ok: false; why: Said } {
  const by = who.by;
  const given = o.bound?.classId ?? o.named ?? groupClass(ctx, who.threadId);
  if (given !== undefined) return mayAct(ctx, by, given) ? { ok: true, classId: given } : { ok: false, why: NOT_YOURS(given) };
  const mine = classesFor(ctx, by).filter((c) => active(ctx, c));
  if (mine.length === 1) return { ok: true, classId: mine[0] as string };
  // A class where every name is a student (or two students, asked next): "Minh" with two Minhs is still that class.
  const fits =
    o.names.length === 0
      ? []
      : mine.filter((c) =>
          o.names.every((n) => {
            const r = resolveName(n, ctx.pack.students.list(c));
            return r.ok || r.options.length > 1;
          }),
        );
  if (fits.length === 1) return { ok: true, classId: fits[0] as string };
  if (mine.length === 0)
    return {
      ok: false,
      why: unclear({ vi: "Mấy tuần nay {{me}} chưa chấm bài nào của lớp {{you}} ạ.", en: "I have marked no work of your classes these last weeks." }, "chưa có bài nào em chấm để sửa", "bài nào, của bạn nào"),
    };
  const list = (fits.length > 1 ? fits : mine).join(", ");
  return { ok: false, why: unclear({ vi: `Bài của lớp nào ạ: ${list}?`, en: `Work of which class: ${list}?` }, "nhiều lớp có bài chấm", "lớp", { candidates: list }) };
}

/** The grading a reply to a page image in this thread (in the last minutes) binds, if any; its newest grading when it was graded again. */
export function boundGrading(ctx: Ctx, who: Who): Grading | undefined {
  const since = new Date(ctx.clock.now().getTime() - QUOTE_MS).toISOString();
  const r = ctx.db.prepare("SELECT grading_id FROM f_grading_quotes WHERE sender_id = ? AND thread_id = ? AND at >= ? ORDER BY at DESC, rowid DESC LIMIT 1").get(who.by, who.threadId, since) as
    { grading_id: string } | undefined;
  if (!r) return undefined;
  const g = ctx.pack.gradings.get(r.grading_id);
  if (!g || g.state !== "superseded") return g;
  return ctx.pack.gradings.forSubmission(g.submissionId);
}

/** The grading a person's last message in this thread replies to, when that message is a reply to a page he marked; the old one while that work is marked again. */
export function repliedTo(ctx: Ctx, who: Who): Grading | undefined {
  const last = ctx.db.prepare("SELECT msg_id AS id FROM messages WHERE thread_id = ? AND sender_id = ? AND direction = 'in' ORDER BY at DESC, id DESC LIMIT 1").get(who.threadId, who.by) as { id: string } | undefined;
  const quote = last === undefined ? undefined : (ctx.db.prepare("SELECT grading_id AS id FROM f_grading_quotes WHERE msg_id = ?").get(last.id) as { id: string } | undefined);
  const g = quote === undefined ? undefined : ctx.pack.gradings.get(quote.id);
  return g === undefined ? undefined : (boundGrading(ctx, who) ?? ctx.pack.gradings.markedAgain({ submissionId: g.submissionId }));
}

/** A reply to a page image sent by this feature: which grading it shows (recorded for the command in that message). */
export function noteQuote(
  ctx: Ctx,
  e: {
    msgId: string;
    senderId: string;
    threadId: string;
    quotedMsgId: string;
    at: Date;
  },
): void {
  // A post with several pictures is several messages in Zalo; the archive knows them all.
  const row = ctx.db
    .prepare("SELECT idempotency_key AS k FROM outbox WHERE feature = ? AND (sent_msg_id = ? OR id = (SELECT outbox_id FROM messages WHERE msg_id = ?)) LIMIT 1")
    .get(FEATURE_ID, e.quotedMsgId, e.quotedMsgId) as { k: string } | undefined;
  const page = row && (ctx.db.prepare("SELECT grading_id FROM f_grading_page_msgs WHERE send_key = ?").get(row.k.replace(/#\d+$/u, "")) as { grading_id: string } | undefined);
  if (!page) return;
  ctx.db
    .prepare("INSERT OR IGNORE INTO f_grading_quotes (msg_id, sender_id, thread_id, grading_id, at) VALUES (?, ?, ?, ?, ?)")
    .run(e.msgId, e.senderId, e.threadId, page.grading_id, e.at.toISOString());
}

const whoseWork = (): Said => unclear({ vi: "Bài của bạn nào ạ?", en: "Whose work is it?" }, "chưa rõ bài của bạn nào", "tên học viên");

// --- which grading and which item ---------------------------------------------------------------------------------------------

const recent = (ctx: Ctx, g: Grading): boolean => g.createdAt.getTime() >= ctx.clock.now().getTime() - RECENT_MS;

const handedIn = (ctx: Ctx, g: Grading): number => ctx.pack.submissions.get(g.submissionId)?.receivedAt.getTime() ?? 0;

/** The student's work a correction may change, handed in last first: what is in the teacher group, then what was passed on in the last weeks. */
function candidates(ctx: Ctx, classId: string, studentId: string): Grading[] {
  const all = ctx.pack.gradings.ofStudent(classId, studentId).sort((a, b) => handedIn(ctx, b) - handedIn(ctx, a));
  return [...all.filter((g) => g.state === "sent"), ...all.filter((g) => g.state === "returned" && recent(ctx, g))];
}

const scoreText = (score: number | undefined, lang: "vi" | "en"): string => (score === undefined ? (lang === "vi" ? "chưa có" : "none") : formatScore(score, lang));
const VERDICT_TEXT = { right: { vi: "đúng", en: "right" }, wrong: { vi: "sai", en: "wrong" }, excluded: { vi: "không tính", en: "not scored" } } as const;

/** The pages after the item ops (for the read-back's new score). */
function preview(g: Grading, ops: Op[]): { pages: GradedPage[]; score: number | undefined } {
  let pages = g.pages;
  let override = g.scoreOverride;
  for (const op of ops) {
    if (op.kind === "score") override = op.score;
    if (op.kind !== "item") continue;
    const hit = itemsAt({ pages }, op.exercise === "" ? undefined : op.exercise, op.item).find((l) => op.page === undefined || l.page === op.page);
    if (!hit) continue;
    const changed = { ...hit.item, verdict: op.verdict, ...(op.key !== undefined ? { key: op.key } : {}) };
    pages = pages.map((p, pi) => (pi !== hit.pageIndex ? p : { ...p, items: p.items.map((x, ii) => (ii !== hit.itemIndex ? x : changed)) }));
  }
  return { pages, score: override ?? scoreOf(pages.flatMap((p) => p.items)).score };
}

// --- corrections -------------------------------------------------------------------------------------------------------------

/**
 * One part of what a person changes, as he understood their words: questions of an exercise (all of it when they name none) that are right,
 * wrong, set (what is left blank there is wrong) or not set (not counted); or their own score for the work.
 */
export type Change = {
  student?: string | undefined;
  page?: number | undefined;
  exercise?: string | undefined;
  items?: string[] | undefined;
  is?: "right" | "wrong" | "set" | "not_set" | undefined;
  key?: string | undefined;
  score?: number | undefined;
};
const VERDICT_OF = { right: "right", wrong: "wrong", set: "wrong", not_set: "excluded" } as const;

/** What a message changes, all of it clear; or what to say. `same`: work whose pages and score stay as they are, for he had decided the same. */
type Proposal = { ok: true; ops: Op[]; offers: Map<string, Bi[]>; lines: Map<string, Bi>; same: Set<string> } | { ok: false; why: Said };

const onPage = (page: number | undefined): Bi => (page === undefined ? { vi: "", en: "" } : { vi: `trang ${page} `, en: `page ${page} ` });
/** "bài 2 câu 4, 5" / "bài 2". */
const named = (exercise: string | undefined, items: readonly string[]): Bi => {
  const ex = exercise === undefined ? "" : exerciseName(normalizeLabel(exercise));
  return {
    vi: [...(ex !== "" ? [`bài ${ex}`] : []), ...(items.length > 0 ? [`câu ${items.join(", ")}`] : [])].join(" "),
    en: [...(ex !== "" ? [`exercise ${ex}`] : []), ...(items.length > 0 ? [`item ${items.join(", ")}`] : [])].join(" "),
  };
};
/** "trang 24 bài 1, 2": what of the work was marked, for somebody who names what is not on it. */
const markedOn = (g: Grading): Bi => {
  const all = g.pages.map((p) => [onPage(p.page), [...new Set(p.items.map((i) => exerciseName(i.exercise)))].join(", ")] as const);
  return { vi: all.map(([on, ex]) => `${on.vi}bài ${ex}`).join("; "), en: all.map(([on, ex]) => `${on.en}exercise ${ex}`).join("; ") };
};

/** What a teacher's words change; refused as a whole when any part is unclear (never half applied). */
function proposeCorrections(ctx: Ctx, who: Who, changes: readonly Change[], namedClass: string | undefined): Proposal {
  // A part that names nobody goes on with the student before it; the first one is about the page they reply to.
  const parts: Change[] = [];
  for (const c of changes) {
    const student = c.student?.trim() ?? "";
    parts.push({ ...c, student: student !== "" ? student : parts.at(-1)?.student });
  }
  const names = [...new Set(parts.flatMap((c) => c.student ?? []))];
  const nameless = parts.some((c) => c.student === undefined);
  // The page this message replies to says which work it is, also when it names the student.
  const bound = (nameless ? boundGrading(ctx, who) : undefined) ?? repliedTo(ctx, who);
  if (nameless && !bound) return { ok: false, why: whoseWork() };
  const cls = pickClass(ctx, who, { named: namedClass, bound: names.length === 0 ? bound : undefined, names });
  if (!cls.ok) return cls;
  const asks: Bi[] = [];
  const ids = new Map<string | undefined, string>();
  if (nameless && bound?.classId === cls.classId) ids.set(undefined, bound.studentId);
  else if (nameless) asks.push({ vi: "ảnh {{you}} trả lời không phải bài của lớp này", en: "the page you replied to is not this class's" });
  for (const name of names) {
    const r = resolveName(name, ctx.pack.students.list(cls.classId));
    if (r.ok) ids.set(name, r.student.id);
    else if (r.options.length > 1) asks.push({ vi: `“${name}” là bạn nào: ${r.options.map((s) => s.name).join(" hay ")}?`, en: `which “${name}”: ${r.options.map((s) => s.name).join(" or ")}?` });
    else asks.push({ vi: `không thấy bạn “${name}” trong lớp ${cls.classId}`, en: `no “${name}” in ${cls.classId}` });
  }
  const ops: Op[] = [];
  const lines = new Map<string, Bi>();
  const same = new Set<string>();
  const offers = new Map<string, Bi[]>();
  const book = ctx.pack.books.of(cls.classId);
  for (const studentId of new Set(ids.values())) {
    const name = nameOf(ctx, studentId);
    const quoted = bound?.studentId === studentId && bound.classId === cls.classId ? bound : undefined;
    // The work meant is the one he is at: an older one is not taken for it.
    if ((quoted === undefined || quoted.state === "superseded") && ctx.pack.gradings.markedAgain({ classId: cls.classId, studentId }) !== undefined) return { ok: false, why: stillMarking(name) };
    const pool = quoted !== undefined ? [quoted] : candidates(ctx, cls.classId, studentId);
    const [first] = pool;
    if (first === undefined) {
      asks.push({ vi: `${name} chưa có bài nào {{me}} chấm gần đây`, en: `${name} has no work I marked lately` });
      continue;
    }
    const target = new Map<string, Op[]>();
    const add = (g: Grading, op: Op): void => void target.set(g.id, [...(target.get(g.id) ?? []), op]);
    for (const c of parts.filter((p) => ids.get(p.student) === studentId)) {
      if (c.score !== undefined) add(first, { kind: "score", gradingId: first.id, score: c.score });
      const items = (c.items ?? []).filter((i) => i.trim() !== "");
      const what = named(c.exercise, items);
      if (what.vi === "" && c.score !== undefined) continue;
      if (what.vi === "" || c.is === undefined) {
        asks.push({ vi: `${name}: ${what.vi === "" ? "câu nào, " : `${what.vi} `}đúng hay sai?`, en: `${name}: ${what.en === "" ? "which item, " : `${what.en} `}right or wrong?` });
        continue;
      }
      const { is } = c;
      const at = (g: Grading, i: string | undefined): Located[] => itemsAt(g, c.exercise, i, c.page);
      const wanted = items.length > 0 ? items : [undefined];
      const g = pool.find((x) => wanted.every((i) => at(x, i).length > 0)) ?? first;
      const missing: string[] = [];
      for (const i of wanted) {
        const hits = at(g, i).filter((h) => is !== "set" || (h.item.verdict === "unsure" && h.item.answer.trim() === ""));
        const [h] = hits;
        if (h === undefined) {
          missing.push(i ?? "");
          continue;
        }
        const places = [...new Map(hits.map((x) => [`${x.pageIndex}|${x.item.exercise}`, x])).values()];
        if (places.length > 1) {
          const which = (lang: "vi" | "en"): string => [...new Set(places.map((x) => `${onPage(x.page)[lang]}${named(x.item.exercise, i === undefined ? [] : [i])[lang]}`))].join(lang === "vi" ? " hay " : " or ");
          asks.push({ vi: `${name}: ${which("vi")}?`, en: `${name}: ${which("en")}?` });
          continue;
        }
        for (const x of hits) {
          add(g, { kind: "item", gradingId: g.id, ...(x.page !== undefined ? { page: x.page } : {}), exercise: x.item.exercise, item: x.item.item, verdict: VERDICT_OF[is], ...(c.key !== undefined ? { key: c.key } : {}) });
          // "thêm vào đáp án?": an answer the GV accepts that the key does not list, so the next student gets it right.
          const ans = x.item.answer.trim();
          if (is === "right" && x.item.verdict !== "right" && ans !== "" && x.page !== undefined && foldVi(ans) !== foldVi(x.item.key ?? "") && !solvedKeysOf(ctx, g).some((k) => k.page === x.page)) {
            const where = {
              vi: `trang ${x.page}${book !== undefined ? ` sách ${book}` : ""} ${labelOf(x.item).vi}`,
              en: `page ${x.page}${book !== undefined ? ` book ${book}` : ""} ${labelOf(x.item).en}`,
            };
            offers.set(g.id, [...(offers.get(g.id) ?? []), { vi: `${where.vi} chấp nhận cả ${ans}`, en: `${where.en} also accept ${ans}` }]);
          }
        }
      }
      if (missing.length > 0) {
        const [no, on, has] = [named(c.exercise, missing.filter((i) => i !== "")), onPage(c.page), markedOn(g)];
        if (is === "set") asks.push({ vi: `bài của ${name} không có ${on.vi}${no.vi} nào còn để lại`, en: `${name}'s work has no ${on.en}${no.en} left open` });
        else asks.push({ vi: `bài của ${name} không có ${on.vi}${no.vi} (đã chấm: ${has.vi})`, en: `${name}'s work has no ${on.en}${no.en} (marked: ${has.en})` });
      }
    }
    for (const [gid, gops] of target) {
      const g = pool.find((x) => x.id === gid) as Grading;
      const after = preview(g, gops);
      const items = gops.flatMap((op) => (op.kind === "item" ? [op] : []));
      const parts = (lang: "vi" | "en"): string[] =>
        (["right", "wrong", "excluded"] as const).flatMap((v) => {
          const of = items.filter((op) => op.verdict === v);
          const keys = of.flatMap((op) => (op.key !== undefined ? [op.key] : []));
          return of.length === 0 ? [] : [`${itemsLine(of, 40)[lang]} ${VERDICT_TEXT[v][lang]}${keys.length > 0 ? (lang === "vi" ? ` (đáp án ${keys.join(", ")})` : ` (answer ${keys.join(", ")})`) : ""}`];
        });
      const score = (lang: "vi" | "en"): string => {
        const [was, is] = [scoreText(g.score, lang), scoreText(after.score, lang)];
        return was === is ? (lang === "vi" ? `điểm vẫn ${is}` : `the score stays ${is}`) : lang === "vi" ? `điểm ${was} thành ${is}` : `score ${was} to ${is}`;
      };
      lines.set(gid, { vi: [...parts("vi"), score("vi")].join(", "), en: [...parts("en"), score("en")].join(", ") });
      if (after.score === g.score && marksOf(after.pages) === marksOf(g.pages)) same.add(gid);
      ops.push(...gops);
    }
  }
  if (asks.length > 0) {
    return {
      ok: false,
      why: unclear({ vi: `${asks.map((a) => a.vi).join("; ")}${asks.at(-1)?.vi.endsWith("?") === true ? "" : "."}`, en: `${asks.map((a) => a.en).join("; ")}${asks.at(-1)?.en.endsWith("?") === true ? "" : "."}` }, "có chỗ chưa rõ nên chưa sửa phần nào", "chỉ những chỗ chưa rõ", { unclear: asks.map((a) => a.vi) }),
    };
  }
  if (ops.length === 0) return { ok: false, why: unclear({ vi: "{{You}} muốn sửa gì ở bài này ạ?", en: "What would you like to change?" }, "không thấy gì để sửa", "câu nào, đúng hay sai") };
  return { ok: true, ops, offers, lines, same };
}

const trial = (b: Bi, end = ""): Bi => ({ vi: `(Chế độ thử) ${b.vi}${end}`, en: `(Trial mode) ${b.en}${end}` });

/** The redrawn pages of changed work go to the class's teacher group, and passing them on is waited for again. */
async function sendAgain(ctx: Ctx, gradingId: string, changed: Bi, offers: readonly Bi[], nonce: string, learned = false): Promise<boolean> {
  const g = ctx.pack.gradings.get(gradingId);
  if (!g) return false;
  const text = ctx.templates.both("marked-again", {
    ...markedData(ctx, g),
    changed,
    learned,
    hasOffer: offers.length > 0,
    offer: { vi: offers.map((o) => `“${o.vi}”`).join(", "), en: offers.map((o) => `“${o.en}”`).join(", ") },
  });
  let sent = false;
  try {
    const told = await sendMarked(ctx, g, `${FEATURE_ID}:redrawn:${g.classId}:${g.id}:${nonce}`, text);
    sent = told.ok && !told.send.dropped;
  } catch (err) {
    // The change stands and its mark is recorded; only the picture is missing.
    ctx.log.warn({ grading: g.id, err: msgOf(err) }, "corrected pages not sent");
  }
  noteSent(ctx, g);
  return sent;
}

/** What to say where the teacher asked: nothing in the teacher group, where the new picture says it. */
function answer(ctx: Ctx, who: Who, classIds: readonly string[], done: Bi, sent: boolean): Bi | undefined {
  if (!sent) return { vi: `Dạ {{me}} sửa rồi ạ: ${done.vi}. Ảnh mới {{me}} chưa gửi được, cần xem thì {{you}} bảo {{me}} gửi lại nhé.`, en: `Changed: ${done.en}. I could not send the new picture; ask me for it and I will try again.` };
  if (classIds.every((c) => c === groupClass(ctx, who.threadId))) return undefined;
  return { vi: `Dạ {{me}} sửa rồi ạ: ${done.vi}. Ảnh mới {{me}} gửi cho thầy cô lớp ${classIds.join(", ")} rồi ạ.`, en: `Changed: ${done.en}. The new picture is with the teachers of ${classIds.join(", ")}.` };
}

export async function correctRequest(ctx: Ctx, who: Who, a: { changes: readonly Change[]; classId?: string | undefined; nonce: string }, mode: Mode): Promise<Said | undefined> {
  if (quietPlace(ctx, who)) return undefined;
  const p = proposeCorrections(ctx, who, a.changes, a.classId);
  if (!p.ok) return p.why;
  const line = (id: string, lang: "vi" | "en"): string => `${nameOf(ctx, ctx.pack.gradings.get(id)?.studentId ?? "")}: ${p.lines.get(id)?.[lang] ?? ""}`;
  const said = (ids: readonly string[]): Bi => ({ vi: ids.map((id) => line(id, "vi")).join("; "), en: ids.map((id) => line(id, "en")).join("; ") });
  const [changes, kept] = [[...p.lines.keys()].filter((id) => !p.same.has(id)), [...p.same]];
  if (mode === "shadow") return trial(said([...p.lines.keys()]), ".");
  const learned = new Set<string>();
  for (const { gradingId, ...op } of p.ops) {
    const g = ctx.pack.gradings.get(gradingId);
    // A page with no teacher's key: the correction is about Vinh's own answers too, so the others are marked again with it.
    if (g !== undefined && op.kind === "item" && learnFrom(ctx, g, op, who.by)) learned.add(gradingId);
    ctx.pack.gradings.correct(gradingId, op, who.by);
  }
  let sent = true;
  const classes = new Set<string>();
  for (const id of changes) {
    sent = (await sendAgain(ctx, id, p.lines.get(id) as Bi, p.offers.get(id) ?? [], a.nonce, learned.has(id))) && sent;
    classes.add(ctx.pack.gradings.get(id)?.classId ?? "");
  }
  const done = changes.length === 0 ? undefined : answer(ctx, who, [...classes], said(changes), sent);
  if (kept.length === 0) return done;
  // They say what he had decided himself: nothing on the pages changes, so there is no new picture to pass on.
  const as: Bi = { vi: `Dạ, {{me}} đang tính như vậy rồi ạ, ảnh giữ nguyên: ${said(kept).vi}.`, en: `That is how I counted it, so the picture stays: ${said(kept).en}.` };
  return done === undefined ? as : { vi: `${done.vi} ${as.vi}`, en: `${done.en} ${as.en}` };
}

// --- one student's comment, by hand, again -----------------------------------------------------------------------------------

/** The work a request about one student means, or what to say. */
function findOne(ctx: Ctx, who: Who, kind: "comment" | "hold" | "regrade" | "passed-on", o: { student?: string; classId?: string | undefined }): { ok: true; g: Grading; name: string } | { ok: true; left: Submission[]; name: string } | { ok: false; why: Said } {
  const typed = o.student?.trim() ?? "";
  // The page this message replies to says which work it is, unless they name another student.
  const replied = (typed === "" ? boundGrading(ctx, who) : undefined) ?? repliedTo(ctx, who);
  const bound = replied === undefined || typed === "" || resolveName(typed, ctx.pack.students.list(replied.classId).filter((s) => s.id === replied.studentId)).ok ? replied : undefined;
  if (typed === "" && !bound) return { ok: false, why: whoseWork() };
  const cls = pickClass(ctx, who, { named: o.classId, bound, names: typed === "" ? [] : [typed] });
  if (!cls.ok) return cls;
  if (bound?.state === "superseded") return { ok: false, why: stillMarking(nameOf(ctx, bound.studentId)) };
  if (bound) return kind === "passed-on" && bound.state === "draft" ? { ok: false, why: notSeenYet(nameOf(ctx, bound.studentId)) } : { ok: true, g: bound, name: nameOf(ctx, bound.studentId) };
  const r = resolveName(typed, ctx.pack.students.list(cls.classId));
  if (!r.ok) {
    if (r.options.length > 1) {
      return { ok: false, why: unclear({ vi: `“${typed}” là bạn nào ạ: ${r.options.map((s) => s.name).join(" hay ")}?`, en: `Which “${typed}”: ${r.options.map((s) => s.name).join(" or ")}?` }, "có nhiều bạn cùng tên", "họ tên đầy đủ", { candidates: r.options.map((s) => s.name) }) };
    }
    return { ok: false, why: unclear({ vi: `Danh sách lớp ${cls.classId} chưa có bạn nào tên “${typed}” ạ.`, en: `The list of ${cls.classId} has nobody called “${typed}”.` }, "danh sách lớp không có tên này", "họ tên đúng của bạn") };
  }
  // The work meant is the one he is at: an older one is not taken for it.
  if (ctx.pack.gradings.markedAgain({ classId: cls.classId, studentId: r.student.id }) !== undefined) return { ok: false, why: stillMarking(r.student.name) };
  const all = ctx.pack.gradings.ofStudent(cls.classId, r.student.id);
  // To mark again or by hand is meant of what was handed in last, with them already or not; to mark again, also of what the student has or
  // was to be marked by hand. A comment is meant of pages they have seen, and only those can they have passed on.
  const meant = (x: Grading): boolean => x.state === "sent" || (kind !== "passed-on" && x.state === "draft") || (kind === "regrade" && (x.state === "held" || recent(ctx, x)));
  const last = kind === "comment" ? undefined : all.filter(meant).sort((a, b) => handedIn(ctx, b) - handedIn(ctx, a))[0];
  // Handed in since, and nobody marked it: that is the one.
  const left = kind === "regrade" ? unmarkedHomework(ctx, { classId: cls.classId, studentId: r.student.id }) : [];
  if (left[0] && (last === undefined || left[0].receivedAt.getTime() > handedIn(ctx, last))) return { ok: true, left, name: r.student.name };
  const g = last ?? candidates(ctx, cls.classId, r.student.id)[0] ?? all.find((x) => x.state === "draft");
  if (kind === "passed-on" && g?.state === "draft") return { ok: false, why: notSeenYet(r.student.name) };
  return g ? { ok: true, g, name: r.student.name } : { ok: false, why: unclear({ vi: `${r.student.name} chưa có bài nào {{me}} chấm gần đây ạ.`, en: `${r.student.name} has no work I marked lately.` }, "bạn này chưa có bài nào em chấm gần đây", "bài nào") };
}

/** Marked, and not with the teachers yet: it comes to them first, whatever they passed on. */
const notSeenYet = (name: string): Said => ({
  vi: `Bài của ${name} {{me}} chấm xong mà chưa gửi thầy cô xem, nên {{me}} chưa ghi là đã chuyển ạ. Lát nữa {{me}} gửi vào nhóm giáo viên.`,
  en: `${name}'s work is marked but has not come to the teachers yet, so I have not noted it as passed on. It comes to the teachers' group in a while.`,
  not: { why: "bài mới chấm chưa gửi thầy cô xem nên chưa ghi là đã chuyển" },
});

/**
 * Why nobody is to be asked any more to pass a marked piece on: they did it themselves, they mark it themselves, or it is no work of that
 * homework (never done; the photos are of older work).
 */
export type HoldWhy = "passed-on" | "by-hand" | "not-this-work";

/** “Chuyển rồi nhé”: only they know, when it went another way than through the student's group. Without a name: what he asked them to pass on. */
function passedOn(ctx: Ctx, who: Who, a: { student?: string; classId?: string | undefined }, mode: Mode): Said {
  let pieces: Grading[];
  if ((a.student?.trim() ?? "") !== "" || boundGrading(ctx, who) !== undefined || repliedTo(ctx, who) !== undefined) {
    const found = findOne(ctx, who, "passed-on", a);
    if (!found.ok) return found.why;
    pieces = "g" in found ? [found.g] : [];
  } else {
    const cls = pickClass(ctx, who, { named: a.classId, names: [] });
    if (!cls.ok) return cls.why;
    const waiting = ctx.pack.gradings.waiting(cls.classId);
    const asked = waiting.filter((g) => askedToPassOn(ctx, g));
    pieces = asked.length > 0 ? asked : waiting;
  }
  if (pieces.length === 0) return unclear({ vi: "{{Me}} không chờ thầy cô chuyển bài nào ạ.", en: "I am waiting for no marked work to be passed on." }, "không có bài nào đang chờ chuyển", "bài của bạn nào");
  const names = [...new Set(pieces.map((g) => nameOf(ctx, g.studentId)))].join(", ");
  const b: Bi = { vi: `Dạ, {{me}} ghi là bài của ${names} đã chuyển rồi ạ, {{me}} không nhắc nữa.`, en: `Noted: the work of ${names} is passed on. I will not ask again.` };
  if (mode === "shadow") return trial(b);
  for (const g of pieces) noteReturned(ctx, g.id, ctx.clock.now());
  return b;
}

/** It counts for nothing, nobody is asked to pass it on, and the homework is still to be handed in. */
function notThisWork(ctx: Ctx, g: Grading, name: string, mode: Mode): Said {
  const w = workOf(ctx, g);
  const [kind, week] = [kindName(w.kind), weekWords(ctx, w.week)];
  const b: Bi = { vi: `Dạ, bài này {{me}} không tính là ${kind.vi} ${week.vi} của ${name} nữa, cũng không nhắc chuyển ạ.`, en: `I no longer count this as ${name}'s ${kind.en} ${week.en}, and ask nobody to pass it on.` };
  if (mode === "shadow") return trial(b);
  if (g.state !== "returned") ctx.pack.gradings.hold(g.id);
  const sub = ctx.pack.submissions.get(g.submissionId);
  if (sub?.assignmentId !== undefined) ctx.pack.submissions.reclassify(sub.id, { isoWeek: sub.isoWeek, classifiedBy: "person", confidence: 1 });
  ctx.pack.scores.dropOwn({ classId: g.classId, isoWeek: w.week, studentId: g.studentId, kind: w.kind, ...(w.assignmentId === undefined ? {} : { assignmentId: w.assignmentId }) });
  // Of a week he saw only a part of the table says nothing: the work may have been handed in before he came.
  const missing = sawWeek(ctx.pack, g.classId, w.week, g.studentId) &&
    missingFor(ctx.pack, g.classId, w.week, ctx.clock.now(), { upcoming: true, studentId: g.studentId }).some((m) => m.items.some((i) => i.assignment.id === w.assignmentId));
  return missing ? { vi: `${b.vi} Trong thống kê {{me}} ghi là chưa nộp.`, en: `${b.en} In the statistics it is not handed in.` } : b;
}

export async function oneRequest(ctx: Ctx, who: Who, kind: "comment" | "hold" | "regrade", a: { student?: string; classId?: string | undefined; comment?: string; why?: HoldWhy; nonce: string }, mode: Mode): Promise<Said | undefined> {
  if (quietPlace(ctx, who)) return undefined;
  takeBackUndelivered(ctx);
  if (kind === "hold" && a.why === "passed-on") return passedOn(ctx, who, a, mode);
  const found = findOne(ctx, who, kind, a);
  if (!found.ok) return found.why;
  if ("left" in found) {
    const b = markingNow(found.left, found.name);
    if (mode === "shadow") return trial(b);
    for (const s of found.left) want(ctx, s);
    return { ...b, again: found.left[0]?.id ?? "" };
  }
  const { g, name } = found;
  if (kind === "comment") {
    const text = (a.comment ?? "").trim();
    const changed: Bi = { vi: `nhận xét của ${name} thành “${text}”`, en: `${name}'s comment to “${text}”` };
    if (mode === "shadow") return trial(changed, ".");
    ctx.pack.gradings.correct(g.id, { kind: "comment", comment: { vi: text, en: text } }, who.by);
    // Work not sent yet goes out with the new comment at its time.
    if (g.state === "draft") return { vi: `Dạ {{me}} đổi ${changed.vi} rồi ạ.`, en: `Changed ${changed.en}.` };
    return answer(ctx, who, [g.classId], changed, await sendAgain(ctx, g.id, { vi: "đổi nhận xét theo lời thầy cô", en: "the comment is changed as you said" }, [], a.nonce));
  }
  if (kind === "hold" && a.why === "not-this-work") return notThisWork(ctx, g, name, mode);
  if (kind === "hold" && g.state === "returned") return unclear({ vi: `Bài của ${name} đã chuyển cho bạn ấy rồi ạ. Câu nào cần sửa ạ?`, en: `${name}'s work was already passed on. Which item needs changing?` }, "bài đã chuyển cho học viên", "câu nào đúng, câu nào sai");
  if (kind === "hold") {
    const b: Bi = { vi: `Dạ, bài của ${name} {{me}} để thầy cô chấm ạ. Chấm xong {{you}} cho {{me}} điểm để {{me}} ghi nhé.`, en: `${name}'s work is yours to mark. Tell me the score when it is done.` };
    if (mode === "shadow") return trial(b);
    ctx.pack.gradings.hold(g.id);
    return b;
  }
  const gone = photosGone(ctx, g);
  if (gone) return unclear({ vi: `${gone.vi} Muốn chấm lại thì {{you}} gửi lại ảnh giúp {{me}} nhé.`, en: `${gone.en} To have it marked again, please send the photos once more.` }, "ảnh của bài này không còn nên không đọc lại được", "ảnh bài gửi lại");
  // The student has the old pages: whoever passes the new ones on should know.
  const old: Bi = g.state === "returned" ? { vi: " Bản cũ bạn ấy đã nhận rồi, bản mới thầy cô xem rồi chuyển lại giúp {{me}} nhé.", en: " They have the old pages already, so please pass the new ones on after a look." } : { vi: "", en: "" };
  const b: Bi = { vi: `Dạ, {{me}} đọc và chấm lại bài của ${name} ngay ạ, vài phút nữa xong {{me}} gửi vào nhóm giáo viên.${old.vi}`, en: `I am reading and marking ${name}'s work again now; it comes to the teachers' group in a few minutes.${old.en}` };
  if (mode === "shadow") return trial(b);
  // Marked, and not with them yet: that marking is what they wait for.
  if (g.state === "draft") {
    await toTeachers(ctx, g);
    if (groupClass(ctx, who.threadId) === g.classId) return undefined;
    return { vi: `Dạ, bài ${name} vừa gửi {{me}} chấm xong rồi ạ, {{me}} vừa gửi vào nhóm giáo viên lớp ${g.classId}.`, en: `The work ${name} just handed in is marked; it is in the teachers' group of ${g.classId} now.` };
  }
  const sub = ctx.pack.submissions.get(g.submissionId);
  if (sub) await openAgain(ctx, sub);
  ctx.db.prepare("UPDATE f_grading_pages SET extraction_json = NULL, read_page = NULL, found_json = NULL WHERE submission_id = ?").run(g.submissionId);
  reopen(ctx, g.submissionId, { byTeacher: true });
  // Photos of this homework that came after it was marked are taken in now.
  const of = sub?.assignmentId;
  for (const { id } of ctx.db.prepare("SELECT submission_id AS id FROM f_grading_queue WHERE student_id = ? AND class_id = ? AND state = 'skipped' AND reason = ?").all(g.studentId, g.classId, AFTER_MARKED) as { id: string }[]) {
    if (of !== undefined && ctx.pack.submissions.get(id)?.assignmentId === of) want(ctx, { id, studentId: g.studentId, classId: g.classId });
  }
  want(ctx, { id: g.submissionId, studentId: g.studentId, classId: g.classId });
  return { ...b, again: g.submissionId };
}
