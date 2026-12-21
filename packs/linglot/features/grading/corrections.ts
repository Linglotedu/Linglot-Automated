import { foldVi, type Bi, type Mode } from "@linglot/core";
import { levelOf } from "../../src/domain/classes.js";
import type { GradedPage, Grading, ItemCorrection } from "../../src/domain/gradings.js";
import { formatScore, normalizeLabel, scoreOf, type Graded } from "../../src/domain/scoring.js";
import { resolveName } from "../../src/matching.js";
import { AFTER_MARKED, FEATURE_ID, msgOf, reopen, type Ctx } from "./engine.js";
import { markedData, noteSent, sendMarked } from "./flow.js";
import { parseCorrections, type Change } from "./parse.js";
import { learnFrom, solvedKeysOf } from "./solve.js";
import { itemsLine, labelOf, nameOf } from "./work.js";

/**
 * What a teacher changes on marked work: an item right, wrong or not counted, a score of their own, the comment; holding work to
 * mark by hand; marking it again. Their words are the decision, so the change is made at once and the redrawn pages go to the
 * teacher group with what changed; saying the opposite undoes it. A message with one unclear part changes nothing.
 */

/** How long a reply to a page image binds the command written in it to that page's student. */
const QUOTE_MS = 5 * 60_000;
/** Work older than this is not corrected by name (a reply to its page still binds it). */
const RECENT_MS = 21 * 86_400_000;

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

const NOT_YOURS = (classId: string): Bi => ({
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
function pickClass(ctx: Ctx, who: Who, o: { named?: string; bound?: Grading; names: string[] }): { ok: true; classId: string } | { ok: false; why: Bi } {
  const by = who.by;
  if (o.bound) return mayAct(ctx, by, o.bound.classId) ? { ok: true, classId: o.bound.classId } : { ok: false, why: NOT_YOURS(o.bound.classId) };
  if (o.named !== undefined) {
    if (!ctx.pack.classes.get(o.named))
      return {
        ok: false,
        why: {
          vi: `{{Me}} không thấy lớp ${o.named}.`,
          en: `I cannot find class ${o.named}.`,
        },
      };
    return mayAct(ctx, by, o.named) ? { ok: true, classId: o.named } : { ok: false, why: NOT_YOURS(o.named) };
  }
  const here = groupClass(ctx, who.threadId);
  if (here !== undefined) return mayAct(ctx, by, here) ? { ok: true, classId: here } : { ok: false, why: NOT_YOURS(here) };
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
      why: {
        vi: "{{Me}} chưa thấy bài chấm nào của lớp {{you}} đang chờ.",
        en: "I see no graded work of your classes in play.",
      },
    };
  const list = (fits.length > 1 ? fits : mine).join(", ");
  const first = (fits.length > 1 ? fits : mine)[0] ?? "B2.2";
  return {
    ok: false,
    why: {
      vi: `{{You}} đang có bài chấm của các lớp ${list}. {{You}} ghi mã lớp ở đầu tin, ví dụ “${first}: Minh câu 3 đúng”; {{me}} chưa sửa gì.`,
      en: `You have graded work in ${list}. Put the class first, e.g. “${first}: Minh câu 3 đúng”; nothing was changed.`,
    },
  };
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
  const row = ctx.db.prepare("SELECT idempotency_key AS k FROM outbox WHERE sent_msg_id = ? AND feature = ? LIMIT 1").get(e.quotedMsgId, FEATURE_ID) as { k: string } | undefined;
  const page = row && (ctx.db.prepare("SELECT grading_id FROM f_grading_page_msgs WHERE send_key = ?").get(row.k.replace(/#\d+$/u, "")) as { grading_id: string } | undefined);
  if (!page) return;
  ctx.db
    .prepare("INSERT OR IGNORE INTO f_grading_quotes (msg_id, sender_id, thread_id, grading_id, at) VALUES (?, ?, ?, ?, ?)")
    .run(e.msgId, e.senderId, e.threadId, page.grading_id, e.at.toISOString());
}

// --- which grading and which item ---------------------------------------------------------------------------------------------

const recent = (ctx: Ctx, g: Grading): boolean => g.createdAt.getTime() >= ctx.clock.now().getTime() - RECENT_MS;

/** The student's work a correction may change: what is in the teacher group first, then what was passed on in the last weeks. */
function candidates(ctx: Ctx, classId: string, studentId: string): Grading[] {
  const all = ctx.pack.gradings.ofStudent(classId, studentId);
  return [...all.filter((g) => g.state === "sent"), ...all.filter((g) => g.state === "returned" && recent(ctx, g))];
}

type Located = {
  pageIndex: number;
  itemIndex: number;
  page?: number;
  item: Graded;
};

/** The items of a grading a label names ("câu 3", "bài 2 câu 3"). */
function locate(g: Grading, exercise: string | undefined, item: string): Located[] {
  const it = normalizeLabel(item);
  const ex = exercise === undefined ? undefined : normalizeLabel(exercise);
  const out: Located[] = [];
  g.pages.forEach((p: GradedPage, pageIndex) =>
    p.items.forEach((x, itemIndex) => {
      if (normalizeLabel(x.item) === it && (ex === undefined || normalizeLabel(x.exercise) === ex))
        out.push({
          pageIndex,
          itemIndex,
          ...(p.page !== undefined ? { page: p.page } : {}),
          item: x,
        });
    }),
  );
  return out;
}

const scoreText = (score: number | undefined, lang: "vi" | "en"): string => (score === undefined ? (lang === "vi" ? "chưa có" : "none") : formatScore(score, lang));
const verdictText = (v: string, lang: "vi" | "en"): string =>
  lang === "vi"
    ? ((
        {
          right: "đúng",
          wrong: "sai",
          unsure: "chưa chắc",
          excluded: "không tính",
        } as Record<string, string>
      )[v] ?? v)
    : v === "excluded"
      ? "not scored"
      : v;

/** The pages after the item ops (for the read-back's new score). */
function preview(g: Grading, ops: Op[]): { pages: GradedPage[]; score: number | undefined } {
  let pages = g.pages;
  let override = g.scoreOverride;
  for (const op of ops) {
    if (op.kind === "score") override = op.score;
    if (op.kind !== "item") continue;
    const hit = locate({ ...g, pages }, op.exercise === "" ? undefined : op.exercise, op.item).find((l) => op.page === undefined || l.page === op.page);
    if (!hit) continue;
    pages = pages.map((p, pi) =>
      pi !== hit.pageIndex
        ? p
        : {
            ...p,
            items: p.items.map((x, ii) =>
              ii !== hit.itemIndex
                ? x
                : {
                    ...x,
                    verdict: op.verdict,
                    ...(op.key !== undefined ? { key: op.key } : {}),
                  },
            ),
          },
    );
  }
  return {
    pages,
    score: override ?? scoreOf(pages.flatMap((p) => p.items)).score,
  };
}

// --- corrections -------------------------------------------------------------------------------------------------------------

/** What a message changes, all of it clear; or what to say. */
type Proposal = { ok: true; ops: Op[]; offers: Map<string, Bi[]>; lines: Map<string, Bi> } | { ok: false; why: Bi };

/** Reads a teacher's corrections; refused as a whole when any part is unclear (never half applied). */
function proposeCorrections(ctx: Ctx, who: Who, text: string, namedClass: string | undefined): Proposal {
  const parsed = parseCorrections(text);
  if (!parsed.ok) {
    return {
      ok: false,
      why: {
        vi: `{{Me}} chưa hiểu: “${parsed.bad.join("”, “")}”. {{You}} ghi như “Minh câu 3 đúng, câu 5 sai; An 8,5” (hoặc “Minh bài 2 câu 3 sai, đáp án là went”); {{me}} chưa sửa gì.`,
        en: `I could not read: “${parsed.bad.join("”, “")}”. Write it like “Minh câu 3 đúng, câu 5 sai; An 8,5” (item 3 right, item 5 wrong; An 8.5); nothing was changed.`,
      },
    };
  }
  const bound = parsed.entries.some((e) => e.name === undefined) ? boundGrading(ctx, who) : undefined;
  if (parsed.entries.some((e) => e.name === undefined) && !bound) {
    return {
      ok: false,
      why: {
        vi: "{{You}} sửa bài của bạn nào ạ? {{You}} ghi tên (ví dụ “Minh câu 3 đúng”) hoặc trả lời vào ảnh bài của bạn đó; {{me}} chưa sửa gì.",
        en: "Whose work is it? Write the name (e.g. “Minh câu 3 đúng”) or reply to that student's page; nothing was changed.",
      },
    };
  }
  const names = parsed.entries.flatMap((e) => (e.name === undefined ? [] : [e.name]));
  const named = parsed.classId ?? namedClass;
  const cls = pickClass(ctx, who, {
    ...(named !== undefined ? { named } : {}),
    ...(bound && names.length === 0 ? { bound } : {}),
    names,
  });
  if (!cls.ok) return cls;
  const roster = ctx.pack.students.list(cls.classId);
  const asks: Bi[] = [];
  const byStudent = new Map<string, Change[]>();
  for (const e of parsed.entries) {
    let studentId: string | undefined;
    if (e.name === undefined) studentId = bound?.classId === cls.classId ? bound.studentId : undefined;
    else {
      const r = resolveName(e.name, roster);
      if (r.ok) studentId = r.student.id;
      else if (r.options.length > 1)
        asks.push({
          vi: `“${e.name}” là bạn nào: ${r.options.map((s) => s.name).join(" hay ")}?`,
          en: `which “${e.name}”: ${r.options.map((s) => s.name).join(" or ")}?`,
        });
      else
        asks.push({
          vi: `không thấy bạn “${e.name}” trong lớp ${cls.classId}`,
          en: `no “${e.name}” in ${cls.classId}`,
        });
    }
    if (studentId === undefined) {
      if (e.name === undefined)
        asks.push({
          vi: "ảnh {{you}} trả lời không phải bài của lớp này",
          en: "the page you replied to is not this class's",
        });
      continue;
    }
    byStudent.set(studentId, [...(byStudent.get(studentId) ?? []), ...e.changes]);
  }
  const ops: Op[] = [];
  const lines = new Map<string, Bi>();
  const offers = new Map<string, Bi[]>();
  const book = ctx.pack.books.of(cls.classId);
  for (const [studentId, changes] of byStudent) {
    const name = nameOf(ctx, studentId);
    const pool = bound && bound.studentId === studentId && bound.classId === cls.classId ? [bound] : candidates(ctx, cls.classId, studentId);
    if (pool.length === 0) {
      asks.push({
        vi: `${name} chưa có bài nào {{me}} chấm gần đây`,
        en: `${name} has no work I marked lately`,
      });
      continue;
    }
    const target = new Map<string, Op[]>();
    const add = (g: Grading, op: Op): void => void target.set(g.id, [...(target.get(g.id) ?? []), op]);
    for (const c of changes) {
      if (c.kind === "score") {
        add(pool[0] as Grading, {
          kind: "score",
          gradingId: (pool[0] as Grading).id,
          score: c.score,
        });
        continue;
      }
      if (c.kind === "exercise") {
        const g = pool.find((x) => x.pages.some((p) => p.items.some((i) => normalizeLabel(i.exercise) === normalizeLabel(c.exercise))));
        const blanks = (g?.pages ?? []).flatMap((p) => p.items.filter((i) => normalizeLabel(i.exercise) === normalizeLabel(c.exercise) && (c.set ? i.verdict === "unsure" && i.answer.trim() === "" : true)).map((i) => ({ page: p.page, i })));
        if (!g || blanks.length === 0) {
          asks.push({ vi: `bài của ${name} không có bài ${c.exercise} nào còn để lại`, en: `${name}'s work has no exercise ${c.exercise} left open` });
          continue;
        }
        for (const { page, i } of blanks) add(g, { kind: "item", gradingId: g.id, ...(page !== undefined ? { page } : {}), exercise: i.exercise, item: i.item, verdict: c.set ? "wrong" : "excluded" });
        continue;
      }
      const g = pool.find((x) => locate(x, c.exercise, c.item).length > 0);
      const hits = g ? locate(g, c.exercise, c.item) : [];
      const want = { exercise: c.exercise ?? "", item: c.item };
      if (!g || hits.length === 0) {
        asks.push({
          vi: `bài của ${name} không có ${labelOf(want).vi}`,
          en: `${name}'s work has no ${labelOf(want).en}`,
        });
        continue;
      }
      if (hits.length > 1) {
        const opts = hits.map((h) => `${h.page !== undefined ? `trang ${h.page} ` : ""}${labelOf(h.item).vi}`).join(" hay ");
        const optsEn = hits.map((h) => `${h.page !== undefined ? `page ${h.page} ` : ""}${labelOf(h.item).en}`).join(" or ");
        asks.push({ vi: `${name}: ${opts}?`, en: `${name}: ${optsEn}?` });
        continue;
      }
      const h = hits[0] as Located;
      add(g, {
        kind: "item",
        gradingId: g.id,
        ...(h.page !== undefined ? { page: h.page } : {}),
        exercise: h.item.exercise,
        item: h.item.item,
        verdict: c.verdict,
        ...(c.key !== undefined ? { key: c.key } : {}),
      });
      // "thêm vào đáp án?": an answer the GV accepts that the key does not list, so the next student gets it right.
      const ans = h.item.answer.trim();
      if (!solvedKeysOf(ctx, g).some((k) => k.page === h.page) && c.verdict === "right" && h.item.verdict !== "right" && ans !== "" && h.page !== undefined && foldVi(ans) !== foldVi(h.item.key ?? "")) {
        const where = {
          vi: `trang ${h.page}${book !== undefined ? ` sách ${book}` : ""} ${labelOf(h.item).vi}`,
          en: `page ${h.page}${book !== undefined ? ` book ${book}` : ""} ${labelOf(h.item).en}`,
        };
        offers.set(g.id, [...(offers.get(g.id) ?? []), { vi: `${where.vi} chấp nhận cả ${ans}`, en: `${where.en} also accept ${ans}` }]);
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
          return of.length === 0 ? [] : [`${itemsLine(of, 40)[lang]} ${verdictText(v, lang)}${keys.length > 0 ? (lang === "vi" ? ` (đáp án ${keys.join(", ")})` : ` (answer ${keys.join(", ")})`) : ""}`];
        });
      const score = (lang: "vi" | "en"): string => {
        const [was, is] = [scoreText(g.score, lang), scoreText(after.score, lang)];
        return was === is ? (lang === "vi" ? `điểm vẫn ${is}` : `the score stays ${is}`) : lang === "vi" ? `điểm ${was} thành ${is}` : `score ${was} to ${is}`;
      };
      lines.set(gid, { vi: [...parts("vi"), score("vi")].join(", "), en: [...parts("en"), score("en")].join(", ") });
      ops.push(...gops);
    }
  }
  if (asks.length > 0) {
    return {
      ok: false,
      why: {
        vi: `${asks.map((a) => a.vi).join("; ")}. {{You}} gửi lại cả tin giúp {{me}} (ghi rõ họ tên nếu trùng tên); {{me}} chưa sửa gì.`,
        en: `${asks.map((a) => a.en).join("; ")}. Please send the whole message again (with the full name where two share it); nothing was changed.`,
      },
    };
  }
  if (ops.length === 0) return { ok: false, why: { vi: "{{Me}} không thấy gì cần sửa.", en: "I found nothing to change." } };
  return { ok: true, ops, offers, lines };
}

const TRIAL: Bi = { vi: "(Chế độ thử: chưa sửa gì.) ", en: "(Trial mode: nothing was changed.) " };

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
  try {
    const told = await sendMarked(ctx, g, `${FEATURE_ID}:redrawn:${g.classId}:${g.id}:${nonce}`, text);
    noteSent(ctx, g);
    return told.ok && !told.send.dropped;
  } catch (err) {
    // The change stands and its mark is recorded; only the picture is missing.
    ctx.log.warn({ grading: g.id, err: msgOf(err) }, "corrected pages not sent");
    noteSent(ctx, g);
    return false;
  }
}

/** What to say where the teacher asked: nothing in the teacher group, where the new picture says it. */
function answer(ctx: Ctx, who: Who, classIds: readonly string[], done: Bi, sent: boolean): Bi | undefined {
  if (!sent) return { vi: `Dạ {{me}} sửa rồi ạ: ${done.vi}. Ảnh mới {{me}} chưa gửi được, {{you}} nhắn “cho xem bài của …” để {{me}} thử lại nhé.`, en: `Changed: ${done.en}. I could not send the new picture; ask me to show the work and I will try again.` };
  if (classIds.every((c) => c === groupClass(ctx, who.threadId))) return undefined;
  return { vi: `Dạ {{me}} sửa rồi ạ: ${done.vi}. Ảnh mới {{me}} gửi cho thầy cô lớp ${classIds.join(", ")} rồi ạ.`, en: `Changed: ${done.en}. The new picture is with the teachers of ${classIds.join(", ")}.` };
}

export async function correctRequest(ctx: Ctx, who: Who, a: { text: string; classId?: string | undefined; nonce: string }, mode: Mode): Promise<Bi | undefined> {
  if (quietPlace(ctx, who)) return undefined;
  const p = proposeCorrections(ctx, who, a.text, a.classId);
  if (!p.ok) return p.why;
  const line = (id: string, lang: "vi" | "en"): string => `${nameOf(ctx, ctx.pack.gradings.get(id)?.studentId ?? "")}: ${p.lines.get(id)?.[lang] ?? ""}`;
  const all: Bi = { vi: [...p.lines.keys()].map((id) => line(id, "vi")).join("; "), en: [...p.lines.keys()].map((id) => line(id, "en")).join("; ") };
  if (mode === "shadow") return { vi: `${TRIAL.vi}${all.vi}.`, en: `${TRIAL.en}${all.en}.` };
  const learned = new Set<string>();
  for (const { gradingId, ...op } of p.ops) {
    const g = ctx.pack.gradings.get(gradingId);
    // A page with no teacher's key: the correction is about Vinh's own answers too, so the others are marked again with it.
    if (g !== undefined && op.kind === "item" && learnFrom(ctx, g, op, who.by)) learned.add(gradingId);
    ctx.pack.gradings.correct(gradingId, op, who.by);
  }
  let sent = true;
  const classes = new Set<string>();
  for (const [id, changed] of p.lines) {
    sent = (await sendAgain(ctx, id, changed, p.offers.get(id) ?? [], a.nonce, learned.has(id))) && sent;
    classes.add(ctx.pack.gradings.get(id)?.classId ?? "");
  }
  return answer(ctx, who, [...classes], all, sent);
}

// --- one student's comment, by hand, again -----------------------------------------------------------------------------------

/** The work a request about one student means, or what to say. */
function findOne(ctx: Ctx, who: Who, o: { student?: string; classId?: string }): { ok: true; g: Grading; name: string } | { ok: false; why: Bi } {
  const typed = o.student?.trim() ?? "";
  const bound = typed === "" ? boundGrading(ctx, who) : undefined;
  if (typed === "" && !bound) {
    return { ok: false, why: { vi: "{{You}} nói bài của bạn nào ạ? {{You}} ghi tên hoặc trả lời vào ảnh bài của bạn đó.", en: "Whose work? Write the name or reply to that student's page." } };
  }
  const cls = pickClass(ctx, who, { ...(o.classId !== undefined ? { named: o.classId } : {}), ...(bound ? { bound } : {}), names: typed === "" ? [] : [typed] });
  if (!cls.ok) return cls;
  if (bound) return { ok: true, g: bound, name: nameOf(ctx, bound.studentId) };
  const r = resolveName(typed, ctx.pack.students.list(cls.classId));
  if (!r.ok) {
    if (r.options.length > 1) {
      return { ok: false, why: { vi: `“${typed}” là bạn nào: ${r.options.map((s) => s.name).join(" hay ")}? {{You}} ghi rõ họ tên giúp {{me}} nhé.`, en: `Which “${typed}”: ${r.options.map((s) => s.name).join(" or ")}? Please write the full name.` } };
    }
    return { ok: false, why: { vi: `{{Me}} không thấy bạn “${typed}” trong lớp ${cls.classId}.`, en: `I cannot find “${typed}” in ${cls.classId}.` } };
  }
  const g = candidates(ctx, cls.classId, r.student.id)[0] ?? ctx.pack.gradings.ofStudent(cls.classId, r.student.id).find((x) => x.state === "draft");
  return g ? { ok: true, g, name: r.student.name } : { ok: false, why: { vi: `${r.student.name} chưa có bài nào {{me}} chấm gần đây.`, en: `${r.student.name} has no work I marked lately.` } };
}

export async function oneRequest(ctx: Ctx, who: Who, kind: "comment" | "hold" | "regrade", a: { student?: string; classId?: string; comment?: string; nonce: string }, mode: Mode): Promise<Bi | undefined> {
  if (quietPlace(ctx, who)) return undefined;
  const found = findOne(ctx, who, a);
  if (!found.ok) return found.why;
  const { g, name } = found;
  if (kind === "comment") {
    const text = (a.comment ?? "").trim();
    const changed: Bi = { vi: `nhận xét của ${name} thành “${text}”`, en: `${name}'s comment to “${text}”` };
    if (mode === "shadow") return { vi: `${TRIAL.vi}${changed.vi}.`, en: `${TRIAL.en}${changed.en}.` };
    ctx.pack.gradings.correct(g.id, { kind: "comment", comment: { vi: text, en: text } }, who.by);
    // Work not sent yet goes out with the new comment at its time.
    if (g.state === "draft") return { vi: `Dạ {{me}} đổi ${changed.vi} rồi ạ.`, en: `Changed ${changed.en}.` };
    return answer(ctx, who, [g.classId], changed, await sendAgain(ctx, g.id, { vi: "đổi nhận xét theo lời thầy cô", en: "the comment is changed as you said" }, [], a.nonce));
  }
  if (g.state === "returned") return { vi: `Bài của ${name} đã chuyển cho bạn ấy rồi ạ. Cần sửa thì {{you}} nhắn câu nào đúng, câu nào sai giúp {{me}}.`, en: `${name}'s work was already passed on. To change it, tell me which items are right or wrong.` };
  if (kind === "hold") {
    const b: Bi = { vi: `Dạ, bài của ${name} {{me}} để thầy cô chấm ạ. Chấm xong nhắn điểm cho {{me}} ghi nhé, ví dụ “Workbook ${g.classId}: ${name} 8”.`, en: `${name}'s work is yours to mark. Send me the score when done, e.g. “Workbook ${g.classId}: ${name} 8”.` };
    if (mode === "shadow") return { vi: `${TRIAL.vi}${b.vi}`, en: `${TRIAL.en}${b.en}` };
    ctx.pack.gradings.hold(g.id);
    return b;
  }
  const b: Bi = { vi: `Dạ, {{me}} đọc và chấm lại bài của ${name} ngay ạ.`, en: `I am reading and marking ${name}'s work again now.` };
  if (mode === "shadow") return { vi: `${TRIAL.vi}${b.vi}`, en: `${TRIAL.en}${b.en}` };
  ctx.db.prepare("UPDATE f_grading_pages SET extraction_json = NULL, read_page = NULL WHERE submission_id = ?").run(g.submissionId);
  reopen(ctx, g.submissionId, { byTeacher: true });
  // Photos of this homework that came after it was marked are taken in now.
  const of = ctx.pack.submissions.get(g.submissionId)?.assignmentId;
  for (const { id } of ctx.db.prepare("SELECT submission_id AS id FROM f_grading_queue WHERE student_id = ? AND class_id = ? AND state = 'skipped' AND reason = ?").all(g.studentId, g.classId, AFTER_MARKED) as { id: string }[]) {
    if (of !== undefined && ctx.pack.submissions.get(id)?.assignmentId === of) ctx.db.prepare("UPDATE f_grading_queue SET state = 'pending', reason = NULL WHERE submission_id = ?").run(id);
  }
  // The teacher waits for it: no 30 minutes this time.
  ctx.db.prepare("UPDATE f_grading_queue SET clock_at = NULL WHERE submission_id = ?").run(g.submissionId);
  return b;
}
