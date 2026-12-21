import { biText, foldVi, mayAnswerIn, threadClassOf, vnParts, type Bi, type FeatureCtx, type IncomingEvent, type JobDef, type Observer, type PipelineSettings } from "@linglot/core";
import { inWorkingHours, workingMinutesBetween } from "../../src/conversation/handoff.js";
import { tellTeachers } from "../../src/teachers.js";
import { passOn, type Ctx } from "./actions.js";
import { remindDue } from "./reminders.js";
import { dayMonth, FEATURE_ID, MIN, startOfDay, type Question } from "./engine.js";
import type { NotebookSettings } from "./settings.js";
import { isPrivate } from "./text.js";

const set = (ctx: Ctx): NotebookSettings => ctx.settings.get<NotebookSettings>();
const nightOf = (s: NotebookSettings): { from: string; to: string } => ({ from: s.nightFrom, to: s.nightTo });

/** One question as a line: the question, what it is for, the choices, and what Vinh does meanwhile. */
function lineOf(q: Question): Bi {
  const t = q.text;
  const one = (l: "vi" | "en"): string =>
    [
      t.question[l].trim(), t.why ? `(${t.why[l].trim()})` : "", t.options ? `${l === "vi" ? "Chọn" : "Options"}: ${t.options.join(" / ")}.` : "",
      t.meanwhile ? `${l === "vi" ? "Trong lúc chờ," : "Meanwhile,"} ${t.meanwhile[l].trim().replace(/[.]?$/u, ".")}` : "",
    ].filter((x) => x !== "").join(" ");
  return { vi: one("vi"), en: one("en") };
}

/** "Chị Hoa" when the person told Vinh how to call them; else the usual form of address. */
function callOf(ctx: Ctx, personId: string | undefined): Bi {
  const title = personId === undefined ? undefined : ctx.pack.settings.effective<{ titles: Record<string, string> }>("persona").titles[personId];
  return title === undefined ? { vi: "{{You}}", en: "Hello" } : { vi: title.charAt(0).toLocaleUpperCase("vi") + title.slice(1), en: "Hello" };
}

/** One message about several questions that go to the same person in the same place, the person tagged in a group. */
function send(ctx: Ctx, qs: Question[], template: "ask" | "follow-up", key: string): void {
  const q = qs[0] as Question;
  const lines = qs.map(lineOf);
  const t = ctx.templates.both(template, { call: callOf(ctx, q.personId), one: lines.length === 1, many: lines.length > 1, line: lines[0], lines });
  const text: Bi = { vi: t.vi.trim(), en: t.en.trim() };
  const send = `${FEATURE_ID}:${key}:${qs.map((x) => x.id).join("-")}`;
  const teachers = q.classId === undefined ? undefined : ctx.pack.classes.teacherGroupOf(q.classId);
  if (q.classId !== undefined && teachers?.ok && teachers.groupId === q.threadId) tellTeachers(ctx, { key: send, classId: q.classId, text, tag: q.personId ?? "gv" });
  else ctx.send({ threadId: q.threadId, threadKind: q.threadKind, ...biText(text), ...(q.threadKind === "group" && q.personId !== undefined ? { mentionIds: [q.personId] } : {}) }, { idempotencyKey: send });
}

/** Questions grouped by where they go and who is tagged. */
function byTarget(qs: Question[]): Question[][] {
  const out = new Map<string, Question[]>();
  for (const q of qs) out.set(`${q.threadId}|${q.personId ?? ""}`, [...(out.get(`${q.threadId}|${q.personId ?? ""}`) ?? []), q]);
  return [...out.values()];
}

function askDue(ctx: Ctx, s: NotebookSettings, now: Date): void {
  for (const qs of byTarget(ctx.pack.notebook.questions("queued").map((q) => ctx.pack.notebook.follow(q)))) {
    const first = qs[0] as Question;
    if (now.getTime() - first.createdAt.getTime() < s.batchMinutes * MIN || !inWorkingHours(now, ctx.pack.notebook.hoursOf(first.personId, nightOf(s)))) continue;
    // Marked first: a failure while sending never asks twice (loss over a duplicate).
    ctx.pack.notebook.markAsked(qs.map((q) => q.id), ctx.pack.modeOf(FEATURE_ID) === "shadow" ? "draft" : "open");
    send(ctx, qs, "ask", "ask");
  }
}

/** The follow-up a question is due for now: after some hours, the next day, then the operations group once. */
export function stepDue(q: Question, s: Pick<NotebookSettings, "followUpAfterMinutes" | "nextDayAt" | "escalateAfterMinutes">, hours: { from: string; to: string }, now: Date): 1 | 2 | "escalated" | undefined {
  if (q.escalatedAt !== undefined || q.lastAt === undefined || !inWorkingHours(now, hours)) return undefined;
  const waited = workingMinutesBetween(q.lastAt, now, hours);
  if (q.followUps === 0) return waited >= s.followUpAfterMinutes ? 1 : undefined;
  if (q.followUps === 1) {
    const p = vnParts(now);
    return q.lastAt < startOfDay(now) && `${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}` >= s.nextDayAt ? 2 : undefined;
  }
  return waited >= s.escalateAfterMinutes ? "escalated" : undefined;
}

function followUp(ctx: Ctx, s: NotebookSettings, now: Date): void {
  const book = ctx.pack.notebook;
  const ops = ctx.pack.pinned().controlGroupId;
  for (const all of byTarget(book.questions("open").map((q) => book.follow(q)))) {
    const hours = book.hoursOf(all[0]?.personId, nightOf(s));
    for (const step of [1, 2, "escalated"] as const) {
      const qs = all.filter((q) => stepDue(q, s, hours, now) === step);
      const q = qs[0];
      if (!q) continue;
      book.markFollowedUp(qs.map((x) => x.id), step);
      if (step !== "escalated") {
        send(ctx, qs, "follow-up", `follow-up-${step}`);
        continue;
      }
      if (ops === undefined || q.threadId === ops) continue;
      const who: Bi = q.personId !== undefined ? book.called(q.personId, "gv") : { vi: `giáo viên lớp ${q.classId ?? ""}`, en: `the teachers of ${q.classId ?? ""}` };
      const b = ctx.templates.both("escalate", { who, since: dayMonth(q.askedAt ?? q.createdAt), lines: qs.map(lineOf) });
      ctx.send({ threadId: ops, threadKind: "group", ...biText({ vi: b.vi.trim(), en: b.en.trim() }) }, { idempotencyKey: `${FEATURE_ID}:escalate:${qs.map((x) => x.id).join("-")}`, priority: 2 });
    }
  }
}

/** "Cái hôm trước cô nhờ giờ em làm được rồi ạ": once to each person who asked, by day, only after the admin ticked it. */
function tellDone(ctx: Ctx, s: NotebookSettings, now: Date): void {
  const book = ctx.pack.notebook;
  for (const t of book.dueToTell()) {
    if (!inWorkingHours(now, book.hoursOf(t.personId, nightOf(s)))) continue;
    book.markTold(t.noteId, t.personId);
    const b = ctx.templates.both("done", { call: callOf(ctx, t.personId), what: t.what });
    const dm = t.threadId === t.personId;
    ctx.send({ threadId: t.threadId, threadKind: dm ? "user" : "group", ...biText({ vi: b.vi.trim(), en: b.en.trim() }), ...(dm ? {} : { mentionIds: [t.personId] }) }, { idempotencyKey: `${FEATURE_ID}:done:${t.noteId}:${t.personId}`, priority: 2 });
  }
}

// --- thread summaries ---------------------------------------------------------------------------------------------------------------

export const SUMMARY_PROMPT = "thread-summary";
const HOUR = 60 * MIN;
/** A thread with fewer new messages than this since its last summary is quiet. */
const ENOUGH = 8;
/** So many new messages that the visible history no longer reaches back to the last summary. */
const OVERFLOW = 40;
const PER_RUN = 10;

/** Refreshes the summary of threads that were active: at most once a day each, sooner only when a lot was said. One cheap call each. */
export async function summarize(ctx: Ctx): Promise<number> {
  const mode = ctx.pack.modeOf(FEATURE_ID);
  if (!set(ctx).summaries || mode === "off" || mode === "shadow") return 0;
  const book = ctx.pack.notebook;
  const now = ctx.clock.now();
  const last = new Map(book.memories("thread").map((m) => [m.threadId, m]));
  const threads = ctx.db
    .prepare("SELECT thread_id AS id, thread_kind AS kind, MAX(at) AS at FROM messages WHERE kind = 'message' AND text IS NOT NULL AND at > ? GROUP BY thread_id ORDER BY at DESC")
    .all(new Date(now.getTime() - 48 * HOUR).toISOString()) as { id: string; kind: string }[];
  let made = 0;
  for (const t of threads) {
    if (made >= PER_RUN) break;
    const before = last.get(t.id);
    const age = before === undefined ? Infinity : now.getTime() - before.at.getTime();
    const since = before?.at.toISOString() ?? "";
    const fresh = (ctx.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE thread_id = ? AND kind = 'message' AND text IS NOT NULL AND at > ?").get(t.id, since) as { n: number }).n;
    if (!(fresh >= ENOUGH && age >= 24 * HOUR) && !(fresh >= OVERFLOW && age >= 2 * HOUR)) continue;
    const rows = ctx.db
      .prepare("SELECT direction, sender_id, text, at FROM messages WHERE thread_id = ? AND kind = 'message' AND text IS NOT NULL AND at > ? ORDER BY at DESC, id DESC LIMIT 60")
      .all(t.id, since) as { direction: string; sender_id: string; text: string; at: string }[];
    const lines = rows.reverse().map((r) => `${dayMonth(new Date(r.at))} ${r.direction !== "in" ? "Vinh" : book.isManagement(r.sender_id) ? "management" : book.isStaff(r.sender_id) ? "teacher" : "family"}: ${r.text.replace(/\s+/gu, " ").slice(0, 300)}`);
    made++;
    try {
      const out = await ctx.ai.write({ text: `${before ? `BEFORE:\n${before.text}\n\n` : ""}MESSAGES:\n${lines.join("\n")}` }, { tier: "fast", feature: FEATURE_ID, prompt: SUMMARY_PROMPT });
      // Whatever the model wrote, money, health and opinions are not kept.
      const kept = out.normalize("NFC").split("\n").map((l) => l.trim()).filter((l) => l !== "" && !isPrivate(l)).join(" ");
      book.summarize(t.id, kept === "" ? "Không có việc gì đang chờ." : kept);
    } catch (err) {
      ctx.log.warn({ err: err instanceof Error ? err.name : "Error" }, "thread summaries: AI unavailable, the older summary stays");
      break;
    }
  }
  return made;
}

export const notebookJobs: JobDef[] = [
  {
    // Every minute: questions waiting to go out, follow-ups, "it works now", reminders people asked for, and instructions that ran out.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      const ctx = c as Ctx;
      const s = set(ctx);
      const now = ctx.clock.now();
      ctx.pack.notebook.expire();
      askDue(ctx, s, now);
      followUp(ctx, s, now);
      tellDone(ctx, s, now);
      remindDue(ctx, (id) => callOf(ctx, id));
      return Promise.resolve();
    },
  },
  {
    id: "summaries",
    schedule: () => ({ cron: "40 * * * *" }),
    catchUpMinutes: 30,
    async run(c: FeatureCtx<unknown>) {
      await summarize(c as Ctx);
    },
  },
];

// --- an answer nobody addressed to Vinh ------------------------------------------------------------------------------------------------

export const MATCH_PROMPT = "question-answer";
const SURE = 0.8;

/**
 * In a group people answer without tagging. A message there from someone who may answer an open question goes to the fast
 * tier with the numbered questions; a sure pick closes that one, and Vinh says thanks. Messages to Vinh himself (a tag, a
 * quote, his name, a direct message) are the conversation step's, which has the same questions as context; once that step
 * reads the notebook (`Notebook.port`) it hears the untagged answers too, and this observer works only in groups where the
 * account does not speak (`pipeline.replyKinds`), where that step hears nothing.
 */
async function readAnswer(ctx: Ctx, e: IncomingEvent): Promise<void> {
  const book = ctx.pack.notebook;
  const text = (e.text ?? "").trim();
  // Where the account does not speak, the conversation step reads nothing, tagged or not.
  const cls = threadClassOf(e, ctx.directory.group(e.threadId), ctx.pack.pinned());
  const voiced = mayAnswerIn(cls, e.threadId, ctx.pack.settings.effective<PipelineSettings>("pipeline"), ctx.directory);
  const open = text === "" || (book.conversationReads && voiced) || ctx.pack.modeOf(FEATURE_ID) === "shadow" ? [] : book.openQuestionsFor(e.threadId, e.senderId);
  if (open.length === 0) return;
  const me = ctx.pack.channel.status().account?.id;
  const name = foldVi(ctx.pack.settings.effective<{ name: string }>("persona").name);
  if (voiced && ((me !== undefined && (e.mentions.includes(me) || e.quote?.senderId === me)) || foldVi(text).split(/[^\p{L}]+/u).includes(name))) return;
  const asked = [...open.map((q, i) => `${i + 1}. ${q.question}${q.options ? ` (${q.options.join(" / ")})` : ""}`), "", `MESSAGE:\n${text.slice(0, 500)}`].join("\n");
  const pick = await ctx.ai.classify([...open.map((_, i) => String(i + 1)), "none"], { text: `QUESTIONS:\n${asked}` }, { tier: "fast", feature: FEATURE_ID, prompt: MATCH_PROMPT });
  const q = pick.choice === "none" || pick.confidence < SURE ? undefined : open[Number(pick.choice) - 1];
  if (!q) return;
  const got = await book.answer(q.id, { kind: "person", zaloId: e.senderId, threadId: e.threadId }, text);
  if (!got) return;
  const b = got.reply ?? ctx.templates.both("thanks", {});
  ctx.send({ threadId: e.threadId, threadKind: e.threadKind, text: b.vi.trim(), textEn: b.en.trim() }, { idempotencyKey: `${FEATURE_ID}:thanks:${q.id}`, priority: 1 });
  passOn(ctx, got.question, text, e.senderId);
}

export const notebookObservers: Observer[] = [
  {
    id: "answer",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group" && e.fromSelf !== true,
    handle(c, e: IncomingEvent) {
      const ctx = c as Ctx;
      // Not awaited: the AI's answer must not hold up the messages behind this one. A lost one is only asked again.
      readAnswer(ctx, e).catch((err: unknown) => ctx.log.warn({ err: err instanceof Error ? err.name : "Error" }, "an answer to an open question could not be read"));
      return Promise.resolve();
    },
  },
];
