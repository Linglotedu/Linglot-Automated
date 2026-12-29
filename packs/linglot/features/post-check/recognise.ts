import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { aiIsAway, foldVi, MediaError, vnParts } from "@linglot/core";
import { msgOf, oneLine } from "../../src/common.js";
import { addDays, atTime, vnDay } from "../../src/domain/calendar.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { isPage, pagesOf } from "../../src/media/pages.js";
import { datedRows, dayName, readCell } from "../../src/sheets/plan-tab.js";
import { weekOfPost } from "./check.js";
import { FEATURE_ID, MIN, modeOf, watched, type Ctx } from "./engine.js";
import { dateIn, joinsLesson, keep, plannedDay, takeAgain, takeOwn, tried, type Found, type Kept } from "./take.js";

export const PROMPT = "post-kind";
/** So many questions a minute, and so many pictures in one of them. */
const QUESTIONS = 12;
const PICTURES = 6;
/** Zalo sends an album as one message per picture: what one person posts without a longer pause is looked at together. */
const PAUSE_MS = 3 * MIN;
/** The first pages of a file show what it is, and at this size a table can be read. */
const FILE_PAGES = 2;
const SIDE = 1200;
/** How much of a person's other words around the posts is told. */
const AROUND_CHARS = 200;

/**
 * `date`: “28/12”, or the days of a week as they are written. `heading`: what stands above a plan. `days`: every row of a plan, its day by
 * the name written there: a model that has to pick rows leaves some out, and one that has to count the days is often one off.
 */
const postKindSchema = z.object({
  posts: z.array(z.object({
    message: z.number().int(),
    kind: z.enum(["plan", "homework", "report", "recording", "results", "no-plan", "no-homework", "other"]),
    date: z.string().nullish(),
    lesson: z.number().int().nullish(),
    heading: z.string().nullish(),
    days: z.array(z.object({ day: z.string(), text: z.string() })).nullish(),
  })),
});
type Answer = z.infer<typeof postKindSchema>["posts"][number];

type Row = { msg_id: string; group_id: string; sender_id: string; at: string; event_json: string };
type Shown = { row: Row; kept: Kept; pictures: string[] };

const keptOf = (r: Row): Kept => JSON.parse(r.event_json) as Kept;
const hhmm = (at: Date): string => `${vnParts(at).hh}:${String(vnParts(at).mm).padStart(2, "0")}`;

/** What one person posted in one group without a longer pause. `rows`: by group, person and time. */
function bursts(rows: Row[]): Row[][] {
  const out: Row[][] = [];
  for (const r of rows) {
    const burst = out.at(-1);
    const last = burst?.at(-1);
    if (burst && last?.group_id === r.group_id && last.sender_id === r.sender_id && Date.parse(r.at) - Date.parse(last.at) <= PAUSE_MS) burst.push(r);
    else out.push([r]);
  }
  return out;
}

/** A burst as questions with so many pictures each. */
function questions(burst: Row[]): Row[][] {
  const out: Row[][] = [];
  let room = 0;
  for (const r of burst) {
    const most = keptOf(r).attachments.reduce((n, a) => n + (a.kind === "photo" ? 1 : a.kind === "file" ? FILE_PAGES : 0), 0);
    if (out.length === 0 || most > room) {
      out.push([]);
      room = PICTURES;
    }
    out.at(-1)?.push(r);
    room -= most;
  }
  return out;
}

/** Every minute: the posts that wait, oldest first, once their sender has paused. While the AI is away they all wait on. */
export async function lookAtPosts(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off") return;
  takeAgain(ctx);
  await takeOwn(ctx);
  const now = ctx.clock.now().getTime();
  const rows = ctx.db.prepare("SELECT msg_id, group_id, sender_id, at, event_json FROM f_post_check_waiting WHERE state = 'waiting' AND event_json IS NOT NULL ORDER BY group_id, sender_id, at, rowid").all() as Row[];
  const ready = bursts(rows)
    .filter((b) => now - Date.parse((b.at(-1) as Row).at) >= PAUSE_MS)
    .sort((a, b) => (a[0] as Row).at.localeCompare((b[0] as Row).at))
    .flatMap(questions);
  for (const q of ready.slice(0, QUESTIONS)) if (!(await ask(ctx, q))) return;
}

/** The pictures of a post and the first pages of its files; undefined when one of them did not come. A file nobody can draw is known by its name. */
async function picturesOf(ctx: Ctx, kept: Kept, made: string[]): Promise<string[] | undefined> {
  const out: string[] = [];
  for (const a of kept.attachments.filter((x) => x.kind === "photo" || x.kind === "file")) {
    if (out.length >= PICTURES) break;
    try {
      const f = await ctx.media.get(a);
      const pages = (await pagesOf([f], { outDir: join(dirname(f.path), "posts"), maxPdfPages: FILE_PAGES, maxSide: SIDE })).filter(isPage).map((p) => p.path);
      made.push(...pages);
      out.push(...(pages.length > 0 ? pages : f.mime.startsWith("image/") ? [f.path] : []));
    } catch (err) {
      if (a.kind === "file" && err instanceof MediaError && (err.reason === "too-large" || err.reason === "unsupported")) continue;
      ctx.log.warn({ kind: a.kind, err: msgOf(err) }, "a picture or a file posted in a main group did not come");
      return undefined;
    }
  }
  return out.slice(0, PICTURES);
}

/** The posts as the question names them: numbered, with their pictures, files and links, in the order they were posted. */
function describe(ctx: Ctx, shown: Shown[]): string {
  const [first, last] = [shown[0] as Shown, shown.at(-1) as Shown];
  let n = 0;
  const lines = shown.map(({ row, kept, pictures }, i) => {
    const has = [
      ...pictures.map(() => `picture ${++n}`),
      ...kept.attachments.flatMap((a) => (a.kind === "file" || a.kind === "video" ? [`${a.kind} “${a.name ?? ""}”`] : a.kind === "link" ? [`link “${a.name ?? ""}” ${a.url ?? ""}`] : [])),
    ];
    return { at: row.at, line: `Message ${i + 1}, ${[hhmm(new Date(row.at)), ...has].join(", ")}: ${kept.text ?? ""}` };
  });
  // “Thầy cô giao bài tập tuần này nhé” is no post to judge, and says what the pictures after it are.
  const around = ctx.db
    .prepare("SELECT msg_id, at, json_extract(event_json, '$.text') AS text FROM f_post_check_waiting WHERE group_id = ? AND sender_id = ? AND at >= ? AND at <= ? AND text <> ''")
    .all(first.row.group_id, first.row.sender_id, new Date(Date.parse(first.row.at) - PAUSE_MS).toISOString(), new Date(Date.parse(last.row.at) + PAUSE_MS).toISOString()) as { msg_id: string; at: string; text: string }[];
  for (const m of around) if (!shown.some((s) => s.row.msg_id === m.msg_id)) lines.push({ at: m.at, line: `(the same person, ${hhmm(new Date(m.at))}: ${oneLine(m.text, AROUND_CHARS)})` });
  return [`Posted on ${dayName(vnDay(new Date(first.row.at))).en}:`, ...lines.sort((a, b) => a.at.localeCompare(b.at)).map((l) => l.line)].join("\n");
}

/** One question about a few posts. False while the AI is away: nobody looked, and nothing is counted. */
async function ask(ctx: Ctx, rows: Row[]): Promise<boolean> {
  const made: string[] = [];
  try {
    const shown: Shown[] = [];
    for (const row of rows) {
      const kept = keptOf(row);
      const pictures = await picturesOf(ctx, kept, made);
      if (pictures) shown.push({ row, kept, pictures });
      else tried(ctx, [row.msg_id]);
    }
    if (shown.length === 0) return true;
    try {
      const images = shown.flatMap((s) => s.pictures);
      const { posts } = await ctx.ai.extract(postKindSchema, { text: describe(ctx, shown), ...(images.length > 0 ? { images } : {}) }, {
        tier: images.length > 0 ? "look" : "fast", feature: FEATURE_ID, prompt: PROMPT, background: true, effort: "none", maxTokens: 2048,
      });
      ctx.db.transaction(() => {
        for (const [i, { row }] of shown.entries()) {
          for (const p of posts) if (p.message === i + 1) note(ctx, row, keptOf(row), p);
          ctx.db.prepare("UPDATE f_post_check_waiting SET state = 'done', looked_at = ? WHERE msg_id = ?").run(ctx.clock.now().toISOString(), row.msg_id);
        }
      })();
    } catch (err) {
      if (aiIsAway(err)) return false;
      ctx.log.warn({ groupId: rows[0]?.group_id, posts: shown.length, err: msgOf(err) }, "posts in a main group could not be read");
      tried(ctx, shown.map((s) => s.row.msg_id));
    }
    return true;
  } finally {
    for (const path of made) await rm(path, { force: true }).catch(() => undefined);
  }
}

/** The hour of a class's lessons, where a line above its plan names it: “Lớp học 20h tối thứ 3 hằng tuần”. */
const hourAbove = (heading: string): string | undefined =>
  readCell(heading.normalize("NFC").replace(/^.*?(?=(?<!\p{L})học(?!\p{L}))/gimu, "")).lessons.find((l) => l.start !== undefined)?.start;

/** Who practises speaking when has rows of days as well, and is not the class's plan. */
const SPEAKING_TURNS = /\bke\s*hoach?\s+(?:luyen\s+)?(?:speaking|noi)\b/u;

/** Keeps what the answer says a message is, with its dates worked out. */
function note(ctx: Ctx, row: Row, kept: Kept, p: Answer): void {
  const heading = p.heading ?? "";
  if (p.kind === "other" || (p.kind === "recording" && joinsLesson(kept)) || (p.kind === "plan" && SPEAKING_TURNS.test(foldVi(heading)))) return;
  const at = new Date(row.at);
  const none = p.kind === "no-plan" || p.kind === "no-homework";
  const kind = p.kind === "no-plan" ? "plan" : p.kind === "no-homework" ? "homework" : p.kind;
  const found: Found = { kind, date: dateIn(p.date ?? "", at) ?? dateIn(heading, at), lesson: p.lesson ?? undefined, ...(none ? { none } : {}) };
  if (p.kind === "plan" && p.days) {
    const usual = hourAbove(heading);
    found.days = datedRows(p.days, mondayOfIsoWeek(weekOfPost("plan", at, found.date)))
      .flatMap((d) => plannedDay(d.date, d.text, heading))
      .map((d) => (d.off || d.start !== undefined || usual === undefined ? d : { ...d, start: usual }));
  }
  keep(ctx, { msgId: row.msg_id, threadId: row.group_id, senderId: row.sender_id, at }, found);
  if (kind === "results") tellResults(ctx, row, at, found.date);
}

/** Who waits for a class's table hears that it is there. What is posted before Saturday is no more than Friday's provisional one. */
function tellResults(ctx: Ctx, row: Row, at: Date, date: string | undefined): void {
  const classId = watched(ctx).find((w) => w.groupIds.includes(row.group_id))?.classId;
  const isoWeek = weekOfPost("results", at, date);
  if (classId !== undefined && at >= atTime(addDays(mondayOfIsoWeek(isoWeek), 5), "00:00")) ctx.pack.emit("results.seen", { classId, isoWeek, by: row.sender_id, at });
}
