import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biText, foldVi, type Bi, type Mode } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { levelOf } from "../../src/domain/classes.js";
import type { Grading, GradedPage } from "../../src/domain/gradings.js";
import { normalizeLabel, scoreOf, type Graded } from "../../src/domain/scoring.js";
import { resolveName } from "../../src/matching.js";
import { FEATURE_ID, modeOf, msgOf, type Ctx } from "./engine.js";
import { parseCorrections, type Change } from "./parse.js";
import { reReturn, returnRowOf } from "./returns.js";
import { approveNow, markNotesRead, nameOf, openRounds, roundsOf, scoreText, sendPages } from "./review.js";

/**
 * The GV's decisions on graded work (Phase 3 plan, Task 7): item verdicts, a score of their own, the comment, holding work
 * to grade by hand, grading again. Each request is read back first (`grading.apply`, approved by the person who asked) and
 * applied on their "ok"; several corrections in one message get one read-back with the new scores. After it the pages are
 * drawn again and sent to them, and the batch stays open for its own approval.
 */

export const APPLY_ACTION = "grading.apply";
/** How long a reply to a page image binds the command written in it to that page's student. */
const QUOTE_MS = 5 * 60_000;
/** Approved or returned work older than this is not corrected by name (a reply to its page still binds it). */
const RECENT_MS = 21 * 86_400_000;

const nonce = z
  .string()
  .min(1)
  .default(() => randomUUID());
const zBi = z.object({ vi: z.string().max(6000), en: z.string().max(6000) });
const zGid = z.string().min(1).max(80);

/** One decision, as read back and then applied. */
export const zOp = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("item"),
    gradingId: zGid,
    page: z.number().int().optional(),
    exercise: z.string().max(20),
    item: z.string().min(1).max(20),
    verdict: z.enum(["right", "wrong"]),
    key: z.string().max(60).optional(),
  }),
  z.object({
    kind: z.literal("score"),
    gradingId: zGid,
    score: z.number().min(0).max(10),
  }),
  z.object({
    kind: z.literal("comment"),
    gradingId: zGid,
    comment: z.string().min(1).max(600),
  }),
  z.object({ kind: z.literal("hold"), gradingId: zGid }),
  z.object({ kind: z.literal("regrade"), gradingId: zGid }),
]);
export type Op = z.infer<typeof zOp>;

export const applyArgs = z.object({
  classId: zClassId,
  by: z.string().min(1),
  ops: z.array(zOp).min(1).max(60),
  readBack: zBi,
  /** "thêm vào đáp án?": the exact `key.fix` commands that would make an answer the GV accepted count next time. */
  offers: z.array(zBi).max(20).default([]),
  nonce,
});
export type ApplyArgs = z.infer<typeof applyArgs>;

/** The person and the thread a request came from. */
export type Who = { by: string; threadId: string };

// --- who and where ------------------------------------------------------------------------------------------------------------

/** A group families read, or one not known: the review commands say nothing there (the GV's own words to a class are not commands). */
export function quietPlace(ctx: Ctx, who: Who): boolean {
  if (who.threadId === who.by) return false;
  const pin = ctx.pack.pinned();
  if (who.threadId === pin.controlGroupId || who.threadId === pin.testGroupId) return false;
  const kind = ctx.directory.group(who.threadId)?.kind;
  return kind !== "control" && kind !== "test" && kind !== "staff";
}

const coversClass = (ctx: Ctx, by: string, role: "bql" | "admin" | "gv" | "ta" | "chuyen_mon", classId: string): boolean =>
  ctx.directory.hasRole(by, role, classId) || ctx.directory.rolesOf(by).some((r) => r.role === role && r.classId !== undefined && r.classId === levelOf(classId));

/** The class's GV or TA, or the management (of every class, or of the class or its level). */
export function mayAct(ctx: Ctx, by: string, classId: string): boolean {
  return (["admin", "bql", "gv", "ta"] as const).some((r) => coversClass(ctx, by, r, classId));
}

/** Who may act, and a chuyên môn of the class (read only). */
export const maySee = (ctx: Ctx, by: string, classId: string): boolean => mayAct(ctx, by, classId) || coversClass(ctx, by, "chuyen_mon", classId);

/** The active classes the bot grades (its TA is the bot) that the person may act on (or see). */
export function classesFor(ctx: Ctx, by: string, see = false): string[] {
  return ctx.pack.classes
    .list({ status: "active" })
    .filter((c) => c.ta === "bot" && (see ? maySee(ctx, by, c.id) : mayAct(ctx, by, c.id)))
    .map((c) => c.id);
}

const NOT_YOURS = (classId: string): Bi => ({
  vi: `{{Me}} chỉ sửa bài chấm của lớp {{you}} dạy hoặc quản lý; lớp ${classId} thì {{me}} chưa làm theo lời {{you}} được ạ.`,
  en: `I only change graded work of classes you teach or manage, so I cannot do this for ${classId}.`,
});

/** Classes that have graded work in play: an open batch, or work graded in the last three weeks. */
function active(ctx: Ctx, classId: string): boolean {
  if (ctx.pack.gradings.openBatches(classId).length > 0) return true;
  const since = new Date(ctx.clock.now().getTime() - RECENT_MS).toISOString();
  return ctx.db.prepare("SELECT 1 FROM p_linglot_gradings WHERE class_id = ? AND created_at >= ? LIMIT 1").get(classId, since) !== undefined;
}

/**
 * The class a request is about: the one it names, the class of the page it replies to, or the person's only class with
 * graded work in play (or the only one where every name it gives is a student, or one of two). Else what to ask.
 */
function pickClass(ctx: Ctx, by: string, o: { named?: string; bound?: Grading; names: string[] }): { ok: true; classId: string } | { ok: false; why: Bi } {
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

/** A reply to a page image sent by the grading feature: which grading it shows (recorded for the command in that message). */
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
  if (!row) return;
  const key = row.k.replace(/#\d+$/u, "");
  const page = ctx.db.prepare("SELECT grading_id FROM f_grading_page_msgs WHERE send_key = ?").get(key) as { grading_id: string } | undefined;
  if (!page) return;
  ctx.db
    .prepare("INSERT OR IGNORE INTO f_grading_quotes (msg_id, sender_id, thread_id, grading_id, at) VALUES (?, ?, ?, ?, ?)")
    .run(e.msgId, e.senderId, e.threadId, page.grading_id, e.at.toISOString());
}

// --- which grading and which item ---------------------------------------------------------------------------------------------

const recent = (ctx: Ctx, g: Grading): boolean => g.createdAt.getTime() >= ctx.clock.now().getTime() - RECENT_MS;

/** The student's gradings a correction may change, the open drafts first, then approved or returned work of the last weeks. */
function candidates(ctx: Ctx, classId: string, studentId: string): Grading[] {
  const all = ctx.pack.gradings.ofStudent(classId, studentId);
  return [...all.filter((g) => g.state === "draft"), ...all.filter((g) => (g.state === "approved" || g.state === "returned") && recent(ctx, g))];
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

const label = (x: { exercise: string; item: string }, lang: "vi" | "en"): string =>
  x.exercise === "" ? (lang === "vi" ? `câu ${x.item}` : `item ${x.item}`) : lang === "vi" ? `bài ${x.exercise} câu ${x.item}` : `exercise ${x.exercise} item ${x.item}`;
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

// --- step one: read back -----------------------------------------------------------------------------------------------------

type Proposal = { ok: true; classId: string; ops: Op[]; readBack: Bi; offers: Bi[] } | { ok: false; why: Bi };

const changed = (g: Grading): boolean => g.state === "approved" || g.state === "returned";
const RERETURN: Bi = {
  vi: " (bài đã duyệt: {{me}} sẽ gửi lại bài đã sửa cho bạn)",
  en: " (already approved: I will send the corrected work to the student again)",
};
const SCORE_ONLY: Bi = {
  vi: " (bài đã duyệt nhưng chưa có nhóm gia đình đã xác nhận: {{me}} chỉ ghi điểm mới, không gửi bài)",
  en: " (already approved, but there is no confirmed family group: I only record the new score and send nothing)",
};

/** What happens to approved or returned work after the change: sent to the family again, or only the new score recorded. */
function afterNote(ctx: Ctx, g: Grading, name: string): Bi {
  if (!changed(g)) return { vi: "", en: "" };
  const family = ctx.pack.families.familyOf(g.studentId) !== undefined;
  if (g.state === "returned") return family ? { vi: `, và gửi lại bài cho ${name}`, en: `, and send the work to ${name} again` } : SCORE_ONLY;
  const row = returnRowOf(ctx, g.id);
  return row?.state === "no-family" || row?.state === "failed" || !family ? SCORE_ONLY : RERETURN;
}

/** The ops and the read-back of a GV's typed corrections; refused as a whole when any part is unclear (never half applied). */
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
  const cls = pickClass(ctx, who.by, {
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
  const lines: Bi[] = [];
  const offers: Bi[] = [];
  const book = ctx.pack.books.of(cls.classId);
  for (const [studentId, changes] of byStudent) {
    const name = nameOf(ctx, studentId);
    const pool = bound && bound.studentId === studentId && bound.classId === cls.classId ? [bound] : candidates(ctx, cls.classId, studentId);
    if (pool.length === 0) {
      asks.push({
        vi: `${name} chưa có bài nào {{me}} chấm đang chờ hay vừa duyệt`,
        en: `${name} has no graded work waiting or just approved`,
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
      const g = pool.find((x) => locate(x, c.exercise, c.item).length > 0);
      const hits = g ? locate(g, c.exercise, c.item) : [];
      const want = { exercise: c.exercise ?? "", item: c.item };
      if (!g || hits.length === 0) {
        asks.push({
          vi: `bài của ${name} không có ${label(want, "vi")}`,
          en: `${name}'s work has no ${label(want, "en")}`,
        });
        continue;
      }
      if (hits.length > 1) {
        const opts = hits.map((h) => `${h.page !== undefined ? `trang ${h.page} ` : ""}${label(h.item, "vi")}`).join(" hay ");
        const optsEn = hits.map((h) => `${h.page !== undefined ? `page ${h.page} ` : ""}${label(h.item, "en")}`).join(" or ");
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
      if (c.verdict === "right" && h.item.verdict !== "right" && ans !== "" && h.page !== undefined && foldVi(ans) !== foldVi(h.item.key ?? "")) {
        const where = {
          vi: `trang ${h.page}${book !== undefined ? ` sách ${book}` : ""} ${label(h.item, "vi")}`,
          en: `page ${h.page}${book !== undefined ? ` book ${book}` : ""} ${label(h.item, "en")}`,
        };
        offers.push({
          vi: `${where.vi} chấp nhận cả ${ans}`,
          en: `${where.en} also accept ${ans}`,
        });
      }
    }
    for (const [gid, gops] of target) {
      const g = pool.find((x) => x.id === gid) as Grading;
      const after = preview(g, gops);
      const parts = (lang: "vi" | "en"): string[] =>
        gops.flatMap((op) => {
          if (op.kind !== "item") return [];
          const k = op.key !== undefined ? (lang === "vi" ? ` (đáp án: ${op.key})` : ` (answer: ${op.key})`) : "";
          return [`${label(op, lang)} → ${verdictText(op.verdict, lang)}${k}`];
        });
      const own = gops.some((op) => op.kind === "score");
      const score = (lang: "vi" | "en"): string =>
        `${lang === "vi" ? "điểm" : "score"} ${scoreText(g.score, lang)} → ${scoreText(after.score, lang)}${own ? (lang === "vi" ? " (điểm của {{you}})" : " (your score)") : ""}`;
      const note = afterNote(ctx, g, name);
      lines.push({
        vi: `${name}: ${[...parts("vi"), score("vi")].join(", ")}${note.vi}`,
        en: `${name}: ${[...parts("en"), score("en")].join(", ")}${note.en}`,
      });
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
  if (ops.length === 0)
    return {
      ok: false,
      why: {
        vi: "{{Me}} không thấy gì cần sửa.",
        en: "I found nothing to change.",
      },
    };
  return {
    ok: true,
    classId: cls.classId,
    ops,
    readBack: {
      vi: lines.map((l) => l.vi).join("\n"),
      en: lines.map((l) => l.en).join("\n"),
    },
    offers,
  };
}

/** The ops and read-back of one student's comment, hold or regrade. */
function proposeOne(ctx: Ctx, who: Who, kind: "comment" | "hold" | "regrade", o: { student?: string; classId?: string; comment?: string }): Proposal {
  const bound = o.student === undefined || o.student.trim() === "" ? boundGrading(ctx, who) : undefined;
  if (!bound && (o.student === undefined || o.student.trim() === "")) {
    return {
      ok: false,
      why: {
        vi: "{{You}} nói bài của bạn nào ạ? {{You}} ghi tên hoặc trả lời vào ảnh bài của bạn đó.",
        en: "Whose work? Write the name or reply to that student's page.",
      },
    };
  }
  const names = o.student !== undefined && o.student.trim() !== "" ? [o.student] : [];
  const cls = pickClass(ctx, who.by, {
    ...(o.classId !== undefined ? { named: o.classId } : {}),
    ...(bound ? { bound } : {}),
    names,
  });
  if (!cls.ok) return cls;
  let studentId = bound?.studentId;
  if (names.length > 0) {
    const r = resolveName(names[0] as string, ctx.pack.students.list(cls.classId));
    if (!r.ok) {
      return r.options.length > 1
        ? {
            ok: false,
            why: {
              vi: `“${names[0]}” là bạn nào: ${r.options.map((s) => s.name).join(" hay ")}? {{You}} ghi rõ họ tên giúp {{me}}; {{me}} chưa làm gì.`,
              en: `Which “${names[0]}”: ${r.options.map((s) => s.name).join(" or ")}? Please write the full name; nothing was done.`,
            },
          }
        : {
            ok: false,
            why: {
              vi: `{{Me}} không thấy bạn “${names[0]}” trong lớp ${cls.classId}; {{me}} chưa làm gì.`,
              en: `I cannot find “${names[0]}” in ${cls.classId}; nothing was done.`,
            },
          };
    }
    studentId = r.student.id;
  }
  if (studentId === undefined)
    return {
      ok: false,
      why: {
        vi: "{{Me}} chưa rõ bài của bạn nào.",
        en: "I cannot tell whose work it is.",
      },
    };
  const name = nameOf(ctx, studentId);
  const pool = bound && bound.studentId === studentId ? [bound] : candidates(ctx, cls.classId, studentId);
  const g = kind === "comment" ? pool[0] : pool.find((x) => x.state === "draft");
  if (!g) {
    return kind === "comment"
      ? {
          ok: false,
          why: {
            vi: `${name} chưa có bài nào {{me}} chấm đang chờ hay vừa duyệt.`,
            en: `${name} has no graded work waiting or just approved.`,
          },
        }
      : {
          ok: false,
          why: {
            vi: `Bài của ${name} không còn chờ duyệt (đã duyệt, đã gửi hoặc chưa chấm) nên {{me}} chưa làm gì.`,
            en: `${name}'s work is not waiting for approval (approved, returned or not graded yet), so nothing was done.`,
          },
        };
  }
  if (kind === "comment") {
    const text = (o.comment ?? "").trim();
    const note = afterNote(ctx, g, name);
    return {
      ok: true,
      classId: cls.classId,
      ops: [{ kind: "comment", gradingId: g.id, comment: text }],
      readBack: {
        vi: `Nhận xét trên bài của ${name}: “${text}”${note.vi}`,
        en: `Comment on ${name}'s work: “${text}”${note.en}`,
      },
      offers: [],
    };
  }
  if (kind === "hold") {
    return {
      ok: true,
      classId: cls.classId,
      ops: [{ kind: "hold", gradingId: g.id }],
      readBack: {
        vi: `Bài của ${name} để {{you}} chấm tay: {{me}} bỏ khỏi lượt duyệt và không gửi lại bài {{me}} chấm; điểm {{you}} nhập sau (ví dụ “Workbook B2.2: ${name} 8”)`,
        en: `${name}'s work is graded by hand: I take it out of the batch and never return my grading; enter your score later (e.g. “Workbook B2.2: ${name} 8”)`,
      },
      offers: [],
    };
  }
  return {
    ok: true,
    classId: cls.classId,
    ops: [{ kind: "regrade", gradingId: g.id }],
    readBack: {
      vi: `Chấm lại bài của ${name} từ đầu (đọc lại ảnh, tốn thêm chi phí AI); bài chấm cũ bỏ đi`,
      en: `Grade ${name}'s work again from the start (the photos are read again, at an AI cost); the old grading is dropped`,
    },
    offers: [],
  };
}

/**
 * Step one of every review command: the read-back goes to the person as an approval (`grading.apply`); in trial mode it is
 * only shown. Returns what to say where they asked (nothing in their direct message: the read-back itself is there).
 */
async function readBack(ctx: Ctx, who: Who, p: Proposal, mode: Mode, nonceValue: string): Promise<Bi | undefined> {
  if (!p.ok) return p.why;
  if (mode === "shadow")
    return {
      vi: `(Chế độ thử: chưa sửa gì.) ${p.readBack.vi}`,
      en: `(Trial mode: nothing was changed.) ${p.readBack.en}`,
    };
  const args: ApplyArgs = {
    classId: p.classId,
    by: who.by,
    ops: p.ops,
    readBack: p.readBack,
    offers: p.offers,
    nonce: nonceValue,
  };
  const out = await ctx.pack.run({
    action: APPLY_ACTION,
    args,
    requester: { kind: "person", zaloId: who.by, threadId: who.threadId },
    reason: "grading review read-back",
  });
  if (out.status === "awaiting_confirmation") {
    if (who.threadId === who.by) return undefined;
    return {
      vi: `{{Me}} đã gửi bản đọc lại qua tin nhắn riêng (${out.askCode ?? "#A"}): {{you}} trả lời “ok” ở đó thì {{me}} làm.`,
      en: `I sent the read-back by direct message (${out.askCode ?? "#A"}): reply “ok” there and I will do it.`,
    };
  }
  if (out.messageVi !== undefined) return { vi: out.messageVi, en: out.messageEn ?? out.messageVi };
  return { vi: "{{Me}} chưa làm được việc này.", en: "I could not do this." };
}

export async function correctRequest(ctx: Ctx, who: Who, a: { text: string; classId?: string | undefined; nonce: string }, mode: Mode): Promise<Bi | undefined> {
  if (quietPlace(ctx, who)) return undefined;
  return readBack(ctx, who, proposeCorrections(ctx, who, a.text, a.classId), mode, a.nonce);
}

export async function oneRequest(
  ctx: Ctx,
  who: Who,
  kind: "comment" | "hold" | "regrade",
  a: { student?: string; classId?: string; comment?: string; nonce: string },
  mode: Mode,
): Promise<Bi | undefined> {
  if (quietPlace(ctx, who)) return undefined;
  return readBack(ctx, who, proposeOne(ctx, who, kind, a), mode, a.nonce);
}

/** The read-back as the approval shows it. */
export const applyText = (a: Pick<ApplyArgs, "readBack">): Bi => ({
  vi: `{{Me}} sẽ sửa:\n${a.readBack.vi}\nĐúng không ạ? {{You}} trả lời “ok” (kèm mã bên dưới nếu còn lượt bài đang chờ duyệt).`,
  en: `I will change:\n${a.readBack.en}\nIs that right? Reply “ok” (with the code below if a batch is also waiting for approval).`,
});

// --- step two: apply --------------------------------------------------------------------------------------------------------

/** Work graded again: its stored readings are dropped and it is queued, so the next tick reads its pages again. */
function requeue(ctx: Ctx, submissionId: string): void {
  const at = ctx.clock.now().toISOString();
  ctx.db.prepare("UPDATE f_grading_pages SET extraction_json = NULL, read_page = NULL WHERE submission_id = ?").run(submissionId);
  ctx.db.prepare("UPDATE f_grading_queue SET state = 'pending', reason = NULL, detail_json = NULL, attempts = 0, grading_id = NULL, updated_at = ? WHERE submission_id = ?").run(at, submissionId);
}

/**
 * Applies the approved ops for `by`: each is recorded (a verdict or score of the GV's own as a disagreement), the changed
 * pages are drawn again and sent to them, and the batch stays open. Returns what to tell them.
 */
export async function applyOps(ctx: Ctx, a: ApplyArgs, by: string): Promise<Bi> {
  const done: string[] = [];
  const failed: Bi[] = [];
  const touched = new Set<string>();
  /** Per grading changed: the items named (for "Cô đã chấm lại câu 5") and whether the comment changed. */
  const what = new Map<string, { items: Bi[]; comment: boolean }>();
  for (const op of a.ops) {
    const g = ctx.pack.gradings.get(op.gradingId);
    const name = g ? nameOf(ctx, g.studentId) : "";
    try {
      if (!g || g.state === "superseded") throw new RangeError("superseded");
      if (op.kind === "item")
        ctx.pack.gradings.correct(
          g.id,
          {
            kind: "item",
            ...(op.page !== undefined ? { page: op.page } : {}),
            exercise: op.exercise,
            item: op.item,
            verdict: op.verdict,
            ...(op.key !== undefined ? { key: op.key } : {}),
          },
          by,
        );
      else if (op.kind === "score") ctx.pack.gradings.correct(g.id, { kind: "score", score: op.score }, by);
      else if (op.kind === "comment") ctx.pack.gradings.correct(g.id, { kind: "comment", comment: { vi: op.comment, en: op.comment } }, by);
      else if (op.kind === "hold") ctx.pack.gradings.hold(g.id);
      else {
        ctx.pack.gradings.discard(g.id);
        requeue(ctx, g.submissionId);
      }
      if (op.kind === "item" || op.kind === "score" || op.kind === "comment") {
        touched.add(g.id);
        const w = what.get(g.id) ?? { items: [], comment: false };
        if (op.kind === "item") w.items.push({ vi: label(op, "vi"), en: label(op, "en") });
        if (op.kind === "comment") w.comment = true;
        what.set(g.id, w);
      }
      done.push(g.id);
    } catch (err) {
      ctx.log.warn({ grading: op.gradingId, op: op.kind, err: msgOf(err) }, "a review change was not applied");
      failed.push({
        vi: `${name || "một bài"} (bài đã thay đổi sau khi {{me}} đọc lại)`,
        en: `${name || "one piece of work"} (it changed after the read-back)`,
      });
    }
  }
  const again: Bi[] = [];
  for (const id of touched) {
    const g = ctx.pack.gradings.get(id);
    if (!g || g.state === "superseded") continue;
    await sendPages(ctx, g, by, `${FEATURE_ID}:redrawn:${g.id}:${a.nonce}`);
    // Approved or returned work: the family gets the corrected work again (once per correction), or the new score is recorded.
    const note = await reReturn(ctx, g, what.get(id) ?? { items: [], comment: false }, a.nonce);
    if (note) again.push(note);
  }
  const open = ctx.pack.gradings.openBatches(a.classId).flatMap((b) =>
    roundsOf(ctx, b.id)
      .filter((r) => r.askId !== undefined)
      .slice(-1),
  );
  const still =
    open.length > 0
      ? {
          vi: ` Lượt bài vẫn chờ {{you}} duyệt (${open.map((r) => r.askCode ?? "#A").join(", ")}).`,
          en: ` The batch is still waiting for your approval (${open.map((r) => r.askCode ?? "#A").join(", ")}).`,
        }
      : { vi: "", en: "" };
  const offer =
    a.offers.length > 0
      ? {
          vi: `\nThêm vào đáp án để bạn sau được tính đúng? {{You}} gõ: ${a.offers.map((o) => `“${o.vi}”`).join("; ")}.`,
          en: `\nAdd it to the answer key so the next student gets it right? Type: ${a.offers.map((o) => `“${o.en}”`).join("; ")}.`,
        }
      : { vi: "", en: "" };
  const head =
    failed.length === 0
      ? { vi: "Đã làm xong:", en: "Done:" }
      : {
          vi: `Đã làm phần còn lại; chưa làm được: ${failed.map((f) => f.vi).join(", ")}. Phần đã làm:`,
          en: `Done except: ${failed.map((f) => f.en).join(", ")}. Done:`,
        };
  const sentAgain = again.length > 0 ? { vi: `\n${again.map((x) => x.vi).join("\n")}`, en: `\n${again.map((x) => x.en).join("\n")}` } : { vi: "", en: "" };
  return {
    vi: `${head.vi}\n${a.readBack.vi}${sentAgain.vi}${still.vi}${offer.vi}`,
    en: `${head.en}\n${a.readBack.en}${sentAgain.en}${still.en}${offer.en}`,
  };
}

// --- what the GV writes to the batch's approval -------------------------------------------------------------------------

/** "ok hết", "duyệt hết", "approve all": the batch with its unsure answers counted as the bot read them. Folded. */
export const ALL_WORDS = /^(?:#a\d+\s*)?(?:ok|oke|okay|duyet|dong y|approve)\s+(?:het|tat ca|all)(?:\s+(?:nhe|nha|a|em|nhe em))*[\s.!]*$/u;

/**
 * Once a minute: what the GV wrote to the batch's approval with its code or as a reply to it ("#A4 ok hết", "Minh câu 3
 * đúng"): the approval keeps such text as a note (it is not a plain yes or no). Each new note is read once: "ok hết"
 * approves with the unsure answers as read; a correction is read back as if typed alone.
 */
export async function readNotes(ctx: Ctx): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off" || mode === "shadow") return;
  for (const r of openRounds(ctx)) {
    const ask = ctx.db.prepare("SELECT notes_json FROM asks WHERE id = ?").get(r.askId) as { notes_json: string } | undefined;
    const notes = ask
      ? (JSON.parse(ask.notes_json) as {
          at: string;
          by: string;
          text: string;
        }[])
      : [];
    if (notes.length <= r.notesRead) continue;
    // Read once: marked before they are acted on, so a failing note is never acted on twice.
    markNotesRead(ctx, r, notes.length);
    for (let i = r.notesRead; i < notes.length; i++) {
      const n = notes[i];
      if (!n || typeof n.text !== "string" || !mayAct(ctx, n.by, r.classId)) continue;
      const reply = (b: Bi | undefined): void => {
        if (b)
          ctx.send(
            { threadId: n.by, threadKind: "user", ...biText(b) },
            {
              priority: 1,
              idempotencyKey: `${FEATURE_ID}:note:${r.askId ?? ""}:${i}`,
            },
          );
      };
      try {
        if (ALL_WORDS.test(foldVi(n.text).trim())) reply(await approveNow(ctx, r.batchId, n.by, { acceptUnsure: true }));
        else if (parseCorrections(n.text).ok)
          reply(
            await correctRequest(
              ctx,
              { by: n.by, threadId: n.by },
              {
                text: n.text,
                classId: r.classId,
                nonce: `note:${r.askId ?? ""}:${i}`,
              },
              mode,
            ),
          );
      } catch (err) {
        ctx.log.warn({ classId: r.classId, err: msgOf(err) }, "a note on the grading batch was not handled");
      }
    }
  }
}
